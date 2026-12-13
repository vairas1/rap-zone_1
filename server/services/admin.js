import getDb from '../db/index.js';
import { sanitizeText } from '../lib/security.js';
import { isStaff, isManagerOrOwner, isOwner } from '../lib/permissions.js';
import { NotFoundError, ForbiddenError, ValidationError } from '../lib/errors.js';
import { notify, logAudit } from '../lib/activity.js';
export function getPlatformStats() {
  const db = getDb();

  const totalUsers = db.prepare(`SELECT COUNT(*) as c FROM users WHERE status <> 'deleted'`).get().c;
  const totalArtists = db.prepare(`SELECT COUNT(*) as c FROM artist_profiles`).get().c;
  const totalTracks = db.prepare(`SELECT COUNT(*) as c FROM tracks WHERE status = 'published'`).get().c;
  const totalVideos = db.prepare(`SELECT COUNT(*) as c FROM videos WHERE status = 'published'`).get().c;
  const totalPosts = db.prepare(`SELECT COUNT(*) as c FROM posts WHERE status = 'published'`).get().c;
  const totalComments = db.prepare(`SELECT COUNT(*) as c FROM comments WHERE status = 'visible'`).get().c;
  const totalRatings = db.prepare(`SELECT COUNT(*) as c FROM ratings`).get().c;

  const totalPlays = db.prepare(`SELECT SUM(play_count) as s FROM tracks`).get().s || 0;
  const totalVideoViews = db.prepare(`SELECT SUM(views) as s FROM videos`).get().s || 0;

  const openReports = db.prepare(`SELECT COUNT(*) as c FROM reports WHERE status = 'open'`).get().c;

  // إحصائيات النشاط خلال آخر 7 أيام
  const newUsers7d = db.prepare(`SELECT COUNT(*) as c FROM users WHERE created_at >= datetime('now', '-7 days')`).get().c;
  const newTracks7d = db.prepare(`SELECT COUNT(*) as c FROM tracks WHERE created_at >= datetime('now', '-7 days')`).get().c;
  const plays7d = db.prepare(`SELECT COUNT(*) as c FROM track_plays WHERE created_at >= datetime('now', '-7 days')`).get().c;

  // أحدث 5 فنانين أنشئوا حساباتهم
  const recentArtists = db.prepare(`
    SELECT ap.id, ap.stage_name, ap.slug, ap.total_plays, u.handle, u.created_at, m.path as avatar_path
    FROM artist_profiles ap
    JOIN users u ON ap.user_id = u.id
    LEFT JOIN media m ON ap.avatar_media_id = m.id
    ORDER BY ap.id DESC LIMIT 5
  `).all().map(r => ({
    id: r.id,
    stageName: r.stage_name,
    slug: r.slug,
    handle: r.handle,
    totalPlays: r.total_plays,
    avatarUrl: r.avatar_path ? '/uploads/' + r.avatar_path : null,
    createdAt: r.created_at,
  }));

  // أحدث 5 تراكات
  const recentTracks = db.prepare(`
    SELECT t.id, t.title, t.slug, t.play_count, t.created_at, ap.stage_name, mc.path as cover_path
    FROM tracks t
    JOIN artist_profiles ap ON t.artist_id = ap.user_id
    LEFT JOIN media mc ON t.cover_media_id = mc.id
    WHERE t.status = 'published'
    ORDER BY t.id DESC LIMIT 5
  `).all().map(r => ({
    id: r.id,
    title: r.title,
    slug: r.slug,
    playCount: r.play_count,
    stageName: r.stage_name,
    coverUrl: r.cover_path ? '/uploads/' + r.cover_path : null,
    createdAt: r.created_at,
  }));

  return {
    overview: {
      users: totalUsers,
      artists: totalArtists,
      tracks: totalTracks,
      videos: totalVideos,
      posts: totalPosts,
      comments: totalComments,
      ratings: totalRatings,
      plays: totalPlays,
      videoViews: totalVideoViews,
      openReports,
    },
    weekly: {
      newUsers: newUsers7d,
      newTracks: newTracks7d,
      plays: plays7d,
    },
    recentArtists,
    recentTracks,
  };
}

export function listAdminUsers(options = {}) {
  const db = getDb();
  const limit = Math.min(options.limit || 50, 100);
  const offset = options.offset || 0;
  const search = options.search ? `%${options.search.trim()}%` : null;
  const roleKey = options.role || null;
  const status = options.status || null;

  let query = `
    SELECT u.id, u.handle, u.display_name, u.email, u.phone, u.status, u.is_artist,
           u.discovered_via, u.discovered_other, u.last_login_at, u.created_at,
           r.key as role_key, r.name_ar as role_name_ar, r.level as role_level,
           m.path as avatar_path,
           ap.stage_name, ap.slug as artist_slug
    FROM users u
    JOIN roles r ON u.role_id = r.id
    LEFT JOIN media m ON u.avatar_media_id = m.id
    LEFT JOIN artist_profiles ap ON u.id = ap.user_id
    WHERE 1=1
  `;
  const params = [];

  if (search) {
    query += ` AND (u.handle LIKE ? OR u.display_name LIKE ? OR u.email LIKE ? OR u.phone LIKE ?)`;
    params.push(search, search, search, search);
  }
  if (roleKey) {
    query += ` AND r.key = ?`;
    params.push(roleKey);
  }
  if (status) {
    query += ` AND u.status = ?`;
    params.push(status);
  }

  query += ` ORDER BY u.id DESC LIMIT ? OFFSET ?`;
  params.push(limit, offset);

  const rows = db.prepare(query).all(...params);

  const total = db.prepare(`SELECT COUNT(*) as c FROM users`).get().c;

  return {
    total,
    users: rows.map(r => ({
      id: r.id,
      handle: r.handle,
      displayName: r.display_name,
      email: r.email,
      phone: r.phone,
      status: r.status,
      isArtist: Boolean(r.is_artist),
      roleKey: r.role_key,
      roleNameAr: r.role_name_ar,
      roleLevel: r.role_level,
      discoveredVia: r.discovered_via,
      discoveredOther: r.discovered_other,
      avatarUrl: r.avatar_path ? '/uploads/' + r.avatar_path : null,
      artistStageName: r.stage_name || null,
      artistSlug: r.artist_slug || null,
      lastLoginAt: r.last_login_at,
      createdAt: r.created_at,
    })),
  };
}

export function updateUserRole(req, targetUserId, newRoleKey) {
  const currentUser = req.user;
  if (!isManagerOrOwner(currentUser)) {
    throw new ForbiddenError('فقط المدير العام أو مالك المنصة يستطيع تغيير الأدوار');
  }

  const db = getDb();
  const targetUser = db.prepare(`SELECT u.*, r.key as role_key, r.level as role_level FROM users u JOIN roles r ON u.role_id = r.id WHERE u.id = ?`).get(targetUserId);
  if (!targetUser) throw new NotFoundError('المستخدم المستهدف غير موجود');

  // منع تعديل حساب المالك إلا بواسطة المالك نفسه
  if (targetUser.role_key === 'owner' && !isOwner(currentUser)) {
    throw new ForbiddenError('لا يمكن تعديل دور مالك المنصة');
  }

  const roleRow = db.prepare(`SELECT id, level, name_ar FROM roles WHERE key = ?`).get(newRoleKey);
  if (!roleRow) throw new ValidationError('الدور المطلوبة ترقيته غير صالح');

  // لا يمكن ترقية مستخدم لمستوى أعلى أو مساوٍ لمستوى المنفّذ نفسه (إلا إن كان المالك)
  if (!isOwner(currentUser) && roleRow.level >= currentUser.roleLevel) {
    throw new ForbiddenError('لا يمكنك إعطاء دور بمستوى أعلى أو مساوي لمستواك الحقيقي');
  }

  db.prepare(`UPDATE users SET role_id = ? WHERE id = ?`).run(roleRow.id, targetUserId);

  logAudit(req, 'user.change_role', 'user', targetUserId, { oldRole: targetUser.role_key, newRole: newRoleKey });
  notify(targetUserId, currentUser.id, 'system', 'تغيير الدور الشخصي', `تمت ترقية دورك إلى: ${roleRow.name_ar}`);

  return { success: true, newRoleKey, newRoleNameAr: roleRow.name_ar };
}

export function updateUserStatus(req, targetUserId, newStatus) {
  const currentUser = req.user;
  if (!isStaff(currentUser)) {
    throw new ForbiddenError('ليس لديك صلاحية تغيير حالة الحسابات');
  }

  if (!['active', 'suspended', 'banned'].includes(newStatus)) {
    throw new ValidationError('الحالة الجديدة غير صالحة');
  }

  const db = getDb();
  const targetUser = db.prepare(`SELECT u.*, r.key as role_key FROM users u JOIN roles r ON u.role_id = r.id WHERE u.id = ?`).get(targetUserId);
  if (!targetUser) throw new NotFoundError('المستخدم غير موجود');

  if (targetUser.role_key === 'owner') {
    throw new ForbiddenError('لا يمكن إيقاف حساب المالك');
  }

  db.prepare(`UPDATE users SET status = ? WHERE id = ?`).run(newStatus, targetUserId);

  // إذا تم الحظر: إلغاء كل جلساته
  if (newStatus === 'banned' || newStatus === 'suspended') {
    db.prepare(`DELETE FROM sessions WHERE user_id = ?`).run(targetUserId);
  }

  logAudit(req, 'user.change_status', 'user', targetUserId, { oldStatus: targetUser.status, newStatus });
  return { success: true, status: newStatus };
}

export function listAdminReports(options = {}) {
  const db = getDb();
  const limit = Math.min(options.limit || 50, 100);
  const status = options.status || 'open';

  const rows = db.prepare(`
    SELECT r.*,
           u.display_name as reporter_name, u.handle as reporter_handle
    FROM reports r
    LEFT JOIN users u ON r.reporter_id = u.id
    WHERE r.status = ?
    ORDER BY r.created_at DESC LIMIT ?
  `).all(status, limit);

  return rows.map(r => ({
    id: r.id,
    targetType: r.target_type,
    targetId: r.target_id,
    reporterName: r.reporter_name || 'مجهول',
    reporterHandle: r.reporter_handle || null,
    reason: r.reason,
    details: r.details,
    status: r.status,
    createdAt: r.created_at,
  }));
}

export function resolveReport(req, reportId, resolution, actionTaken = 'resolved') {
  const currentUser = req.user;
  if (!isStaff(currentUser)) throw new ForbiddenError('غير مسموح لك بإدارة البلاغات');

  const db = getDb();
  const report = db.prepare(`SELECT * FROM reports WHERE id = ?`).get(reportId);
  if (!report) throw new NotFoundError('البلاغ غير موجود');

  db.prepare(`
    UPDATE reports
    SET status = ?, resolved_by = ?, resolution = ?, resolved_at = datetime('now')
    WHERE id = ?
  `).run(actionTaken === 'rejected' ? 'rejected' : 'resolved', currentUser.id, sanitizeText(resolution, 500), reportId);

  logAudit(req, 'report.resolve', 'report', reportId, { actionTaken });
  return { success: true };
}
