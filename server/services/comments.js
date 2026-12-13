import getDb from '../db/index.js';
import { sanitizeText } from '../lib/security.js';
import { notify } from '../lib/activity.js';
import { canDeleteComment } from '../lib/permissions.js';
import { ValidationError, NotFoundError, ForbiddenError } from '../lib/errors.js';
import { getUserBadges } from './badges.js';

export function listComments(targetType, targetId, options = {}) {
  const db = getDb();
  const limit = Math.min(options.limit || 50, 200);
  const parentId = options.parentId !== undefined ? options.parentId : null;

  let query = `
    SELECT c.*,
           u.display_name, u.handle, u.is_artist,
           r.name_ar as role_name_ar,
           m.path as avatar_path,
           ap.slug as artist_slug,
           (SELECT COUNT(*) FROM comments sub WHERE sub.parent_id = c.id AND sub.status = 'visible') as reply_count
    FROM comments c
    JOIN users u ON c.user_id = u.id
    JOIN roles r ON u.role_id = r.id
    LEFT JOIN media m ON u.avatar_media_id = m.id
    LEFT JOIN artist_profiles ap ON u.id = ap.user_id
    WHERE c.target_type = ? AND c.target_id = ? AND c.status = 'visible'
  `;
  const params = [targetType, targetId];

  if (parentId === null) {
    query += ` AND c.parent_id IS NULL`;
  } else {
    query += ` AND c.parent_id = ?`;
    params.push(parentId);
  }

  query += ` ORDER BY c.created_at ASC LIMIT ?`;
  params.push(limit);

  const rows = db.prepare(query).all(...params);
  return rows.map(formatComment);
}

export function addComment(userId, targetType, targetId, body, parentId = null, kind = 'comment') {
  const text = sanitizeText(body, 2000);
  if (!text) throw new ValidationError('التعليق يجب ألا يكون فارغًا');
  if (!['track', 'video', 'post', 'artist'].includes(targetType)) {
    throw new ValidationError('هدف التعليق غير صالح');
  }

  const db = getDb();
  let ownerUserId = null;

  // التأكد من وجود الهدف وجلب مالكه لتوجيه إشعار
  if (targetType === 'track') {
    const tr = db.prepare(`SELECT artist_id FROM tracks WHERE id = ?`).get(targetId);
    if (!tr) throw new NotFoundError('التراك غير موجود');
    ownerUserId = tr.artist_id;
  } else if (targetType === 'video') {
    const vd = db.prepare(`SELECT artist_id FROM videos WHERE id = ?`).get(targetId);
    if (!vd) throw new NotFoundError('الفيديو غير موجود');
    ownerUserId = vd.artist_id;
  } else if (targetType === 'post') {
    const ps = db.prepare(`SELECT user_id FROM posts WHERE id = ?`).get(targetId);
    if (!ps) throw new NotFoundError('المنشور غير موجود');
    ownerUserId = ps.user_id;
  } else if (targetType === 'artist') {
    const ap = db.prepare(`SELECT user_id FROM artist_profiles WHERE id = ? OR user_id = ?`).get(targetId, targetId);
    if (!ap) throw new NotFoundError('الفنان غير موجود');
    ownerUserId = ap.user_id;
  }

  let parentComment = null;
  if (parentId) {
    parentComment = db.prepare(`SELECT id, user_id FROM comments WHERE id = ?`).get(parentId);
    if (!parentComment) throw new NotFoundError('التعليق الرئيسي المراد الرد عليه غير موجود');
  }

  let commentId = null;
  const tx = db.transaction(() => {
    const res = db.prepare(`
      INSERT INTO comments (target_type, target_id, user_id, parent_id, body, kind, status)
      VALUES (?, ?, ?, ?, ?, ?, 'visible')
    `).run(targetType, targetId, userId, parentId, text, kind);

    commentId = res.lastInsertRowid;

    // تحديث عداد الردود بالتعليق الرئيسي إن وجد
    if (parentId) {
      db.prepare(`UPDATE comments SET replies = replies + 1 WHERE id = ?`).run(parentId);
    }

    // تحديث عداد التعليقات في الجدول الهدف
    if (targetType === 'track') {
      db.prepare(`UPDATE tracks SET comment_count = comment_count + 1 WHERE id = ?`).run(targetId);
    } else if (targetType === 'video') {
      db.prepare(`UPDATE videos SET comment_count = comment_count + 1 WHERE id = ?`).run(targetId);
    } else if (targetType === 'post') {
      db.prepare(`UPDATE posts SET comment_count = comment_count + 1 WHERE id = ?`).run(targetId);
    }
  });

  tx();

  // إرسال الإشعارات
  if (parentComment && parentComment.user_id !== userId) {
    notify(
      parentComment.user_id,
      userId,
      'reply',
      'رد جديد على تعليقك',
      text.slice(0, 100),
      getCommentUrl(targetType, targetId),
      targetType,
      targetId
    );
  } else if (ownerUserId && ownerUserId !== userId) {
    notify(
      ownerUserId,
      userId,
      'comment',
      'تعليق جديد على محتواك',
      text.slice(0, 100),
      getCommentUrl(targetType, targetId),
      targetType,
      targetId
    );
  }

  const row = db.prepare(`
    SELECT c.*, u.display_name, u.handle, u.is_artist, r.name_ar as role_name_ar,
           m.path as avatar_path, ap.slug as artist_slug, 0 as reply_count
    FROM comments c
    JOIN users u ON c.user_id = u.id
    JOIN roles r ON u.role_id = r.id
    LEFT JOIN media m ON u.avatar_media_id = m.id
    LEFT JOIN artist_profiles ap ON u.id = ap.user_id
    WHERE c.id = ?
  `).get(commentId);

  return formatComment(row);
}

export function deleteComment(currentUser, commentId) {
  const db = getDb();
  const comment = db.prepare(`SELECT * FROM comments WHERE id = ?`).get(commentId);
  if (!comment) throw new NotFoundError('التعليق غير موجود');

  if (!canDeleteComment(currentUser, comment)) {
    throw new ForbiddenError('ليس لديك صلاحية حذف هذا التعليق');
  }

  const tx = db.transaction(() => {
    db.prepare(`UPDATE comments SET status = 'removed' WHERE id = ?`).run(commentId);

    if (comment.parent_id) {
      db.prepare(`UPDATE comments SET replies = max(0, replies - 1) WHERE id = ?`).run(comment.parent_id);
    }

    if (comment.target_type === 'track') {
      db.prepare(`UPDATE tracks SET comment_count = max(0, comment_count - 1) WHERE id = ?`).run(comment.target_id);
    } else if (comment.target_type === 'video') {
      db.prepare(`UPDATE videos SET comment_count = max(0, comment_count - 1) WHERE id = ?`).run(comment.target_id);
    } else if (comment.target_type === 'post') {
      db.prepare(`UPDATE posts SET comment_count = max(0, comment_count - 1) WHERE id = ?`).run(comment.target_id);
    }
  });

  tx();
  return { success: true };
}

function getCommentUrl(targetType, targetId) {
  if (targetType === 'track') return `/track.html?id=${targetId}`;
  if (targetType === 'video') return `/video.html?id=${targetId}`;
  if (targetType === 'post') return `/post.html?id=${targetId}`;
  if (targetType === 'artist') return `/artist.html?id=${targetId}`;
  return '/';
}

function formatComment(r) {
  if (!r) return null;
  return {
    id: r.id,
    targetType: r.target_type,
    targetId: r.target_id,
    userId: r.user_id,
    parentId: r.parent_id,
    body: r.body,
    kind: r.kind || 'comment',
    likes: r.likes || 0,
    replies: r.reply_count || r.replies || 0,
    status: r.status,
    createdAt: r.created_at,
    user: {
      id: r.user_id,
      displayName: r.display_name,
      handle: r.handle,
      isArtist: Boolean(r.is_artist),
      roleNameAr: r.role_name_ar,
      avatarUrl: r.avatar_path ? '/uploads/' + r.avatar_path : null,
      badges: getUserBadges(r.user_id),
      profileUrl: r.is_artist && r.artist_slug
        ? `/artist.html?slug=${encodeURIComponent(r.artist_slug)}`
        : `/profile.html?handle=${encodeURIComponent(r.handle)}`,
    },
  };
}
