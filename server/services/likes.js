import getDb from '../db/index.js';
import { ValidationError } from '../lib/errors.js';

/** إعجاب/إلغاء إعجاب لأي هدف (تراك، فيديو، منشور، تعليق) */
export function toggleLike(userId, targetType, targetId) {
  if (!['track', 'video', 'post', 'comment'].includes(targetType)) {
    throw new ValidationError('نوع الهدف غير صالح');
  }

  const db = getDb();
  const existing = db.prepare(`
    SELECT 1 FROM likes WHERE target_type = ? AND target_id = ? AND user_id = ?
  `).get(targetType, targetId, userId);

  let liked = false;
  const tx = db.transaction(() => {
    if (existing) {
      db.prepare(`DELETE FROM likes WHERE target_type = ? AND target_id = ? AND user_id = ?`)
        .run(targetType, targetId, userId);
      liked = false;
    } else {
      db.prepare(`INSERT INTO likes (target_type, target_id, user_id) VALUES (?, ?, ?)`)
        .run(targetType, targetId, userId);
      liked = true;
    }

    applyLikeDelta(db, targetType, targetId, liked ? 1 : -1);
  });
  tx();

  let count = 0;
  if (targetType === 'track') count = db.prepare(`SELECT like_count FROM tracks WHERE id = ?`).get(targetId)?.like_count || 0;
  else if (targetType === 'video') count = db.prepare(`SELECT like_count FROM videos WHERE id = ?`).get(targetId)?.like_count || 0;
  else if (targetType === 'post') count = db.prepare(`SELECT like_count FROM posts WHERE id = ?`).get(targetId)?.like_count || 0;
  else count = db.prepare(`SELECT likes FROM comments WHERE id = ?`).get(targetId)?.likes || 0;

  return { liked, count };
}

function applyLikeDelta(db, targetType, targetId, delta) {
  if (targetType === 'track') {
    db.prepare(`UPDATE tracks SET like_count = max(0, like_count + ?) WHERE id = ?`).run(delta, targetId);
  } else if (targetType === 'video') {
    db.prepare(`UPDATE videos SET like_count = max(0, like_count + ?) WHERE id = ?`).run(delta, targetId);
  } else if (targetType === 'post') {
    db.prepare(`UPDATE posts SET like_count = max(0, like_count + ?) WHERE id = ?`).run(delta, targetId);
  } else if (targetType === 'comment') {
    db.prepare(`UPDATE comments SET likes = max(0, likes + ?) WHERE id = ?`).run(delta, targetId);
  }
}

/** حفظ/إلغاء حفظ (Bookmark) */
export function toggleBookmark(userId, mediaType, mediaId) {
  if (!['track', 'video', 'post', 'artist'].includes(mediaType)) {
    throw new ValidationError('نوع الحفظ غير صالح');
  }
  const db = getDb();
  const existing = db.prepare(`
    SELECT 1 FROM bookmarks WHERE media_type = ? AND media_id = ? AND user_id = ?
  `).get(mediaType, mediaId, userId);

  if (existing) {
    db.prepare(`DELETE FROM bookmarks WHERE media_type = ? AND media_id = ? AND user_id = ?`)
      .run(mediaType, mediaId, userId);
    return { bookmarked: false };
  }
  db.prepare(`INSERT INTO bookmarks (media_type, media_id, user_id) VALUES (?, ?, ?)`)
    .run(mediaType, mediaId, userId);
  return { bookmarked: true };
}

export function hasLiked(userId, targetType, targetId) {
  if (!userId) return false;
  const db = getDb();
  return Boolean(db.prepare(`SELECT 1 FROM likes WHERE target_type = ? AND target_id = ? AND user_id = ?`)
    .get(targetType, targetId, userId));
}
