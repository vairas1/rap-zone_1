import getDb from '../db/index.js';
import { notify, logAudit } from '../lib/activity.js';
import { ValidationError } from '../lib/errors.js';

export function listNotifications(userId, options = {}) {
  const db = getDb();
  const limit = Math.min(options.limit || 30, 100);
  const onlyUnread = Boolean(options.unread);

  let sql = `
    SELECT n.*, a.display_name as actor_name, a.handle as actor_handle, m.path as actor_avatar
    FROM notifications n
    LEFT JOIN users a ON n.actor_id = a.id
    LEFT JOIN media m ON a.avatar_media_id = m.id
    WHERE n.user_id = ?
  `;
  const params = [userId];
  if (onlyUnread) sql += ` AND n.is_read = 0`;
  sql += ` ORDER BY n.id DESC LIMIT ?`;
  params.push(limit);

  const rows = db.prepare(sql).all(...params);

  return {
    unread: db.prepare(`SELECT COUNT(*) as c FROM notifications WHERE user_id = ? AND is_read = 0`).get(userId).c,
    items: rows.map(r => ({
      id: r.id,
      type: r.type,
      title: r.title,
      body: r.body,
      url: r.url,
      isRead: Boolean(r.is_read),
      createdAt: r.created_at,
      actor: r.actor_id ? {
        id: r.actor_id,
        displayName: r.actor_name,
        handle: r.actor_handle,
        avatarUrl: r.actor_avatar ? '/uploads/' + r.actor_avatar : null,
      } : null,
    })),
  };
}

export function markAllRead(userId) {
  const db = getDb();
  db.prepare(`UPDATE notifications SET is_read = 1 WHERE user_id = ? AND is_read = 0`).run(userId);
  return { success: true };
}

export function markRead(userId, id) {
  const db = getDb();
  db.prepare(`UPDATE notifications SET is_read = 1 WHERE id = ? AND user_id = ?`).run(id, userId);
  return { success: true };
}

export function reportIssue(req, { targetType, targetId, reason, details }) {
  if (!targetType || !targetId) throw new ValidationError('يرجى تحديد الغرض المراد التبليغ عنه');
  const db = getDb();
  const res = db.prepare(`
    INSERT INTO reports (target_type, target_id, reporter_id, reason, details, status)
    VALUES (?, ?, ?, ?, ?, 'open')
  `).run(targetType, targetId, req.user ? req.user.id : null, reason, details || null);

  logAudit(req, 'content.report', targetType, targetId, { reason });

  const staff = db.prepare(`
    SELECT u.id FROM users u JOIN roles r ON u.role_id = r.id
    WHERE r.level >= 3 AND u.status = 'active' LIMIT 20
  `).all();
  for (const s of staff) {
    notify(s.id, req.user ? req.user.id : null, 'report', 'بلاغ جديد بانتظار المراجعة', `${targetType} #${targetId} — ${reason}`, '/admin.html#/reports', targetType, targetId);
  }

  return { id: res.lastInsertRowid };
}
