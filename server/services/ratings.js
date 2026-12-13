import getDb from '../db/index.js';
import { sanitizeText } from '../lib/security.js';
import { notify } from '../lib/activity.js';
import { ValidationError, NotFoundError } from '../lib/errors.js';

export function addRating(userId, targetType, targetId, input) {
  if (!['track', 'artist', 'video'].includes(targetType)) {
    throw new ValidationError('نوع التقييم غير صائب');
  }

  const stars = Number(input.stars);
  if (!stars || stars < 1 || stars > 5) {
    throw new ValidationError('يجب اختيار عدد النجوم من 1 إلى 5');
  }

  const words = input.words ? Math.max(1, Math.min(5, Number(input.words))) : null;
  const beat = input.beat ? Math.max(1, Math.min(5, Number(input.beat))) : null;
  const flow = input.flow ? Math.max(1, Math.min(5, Number(input.flow))) : null;
  const review = sanitizeText(input.review || '', 1000);

  const db = getDb();

  // فحص الهدف
  let ownerUserId = null;
  if (targetType === 'track') {
    const tr = db.prepare(`SELECT artist_id FROM tracks WHERE id = ?`).get(targetId);
    if (!tr) throw new NotFoundError('التراك المطلوب غير موجود');
    ownerUserId = tr.artist_id;
  } else if (targetType === 'artist') {
    const ap = db.prepare(`SELECT user_id FROM artist_profiles WHERE id = ? OR user_id = ?`).get(targetId, targetId);
    if (!ap) throw new NotFoundError('الفنان المطلوب غير موجود');
    ownerUserId = ap.user_id;
    targetId = ap.id; // ضمان توحيد المعرف
  } else if (targetType === 'video') {
    const vd = db.prepare(`SELECT artist_id FROM videos WHERE id = ?`).get(targetId);
    if (!vd) throw new NotFoundError('الفيديو المطلوب غير موجود');
    ownerUserId = vd.artist_id;
  }

  const existing = db.prepare(`
    SELECT id FROM ratings WHERE target_type = ? AND target_id = ? AND user_id = ?
  `).get(targetType, targetId, userId);

  const tx = db.transaction(() => {
    if (existing) {
      db.prepare(`
        UPDATE ratings SET stars = ?, words = ?, beat = ?, flow = ?, review = ?, updated_at = datetime('now')
        WHERE id = ?
      `).run(stars, words, beat, flow, review, existing.id);
    } else {
      db.prepare(`
        INSERT INTO ratings (target_type, target_id, user_id, stars, words, beat, flow, review)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `).run(targetType, targetId, userId, stars, words, beat, flow, review);
    }

    // إعادة حساب المتوسط وإجمالي التقييمات للهدف
    recalculateRatingStats(targetType, targetId);
  });

  tx();

  if (ownerUserId && ownerUserId !== userId) {
    notify(
      ownerUserId,
      userId,
      'rating',
      `تقييم جديد (${stars} نجوم)`,
      review ? review.slice(0, 100) : 'قام مستخدم بتقييم عملك',
      targetType === 'track' ? `/track.html?id=${targetId}` : `/artist.html?id=${targetId}`,
      targetType,
      targetId
    );
  }

  return getRatingStats(targetType, targetId);
}

export function recalculateRatingStats(targetType, targetId) {
  const db = getDb();
  const stats = db.prepare(`
    SELECT COUNT(*) as count, AVG(stars) as avg_stars
    FROM ratings
    WHERE target_type = ? AND target_id = ?
  `).get(targetType, targetId);

  const count = stats.count || 0;
  const avg = stats.avg_stars ? Number(stats.avg_stars.toFixed(2)) : 0;

  if (targetType === 'track') {
    db.prepare(`UPDATE tracks SET rating_count = ?, rating_avg = ? WHERE id = ?`).run(count, avg, targetId);
  } else if (targetType === 'artist') {
    db.prepare(`UPDATE artist_profiles SET rating_count = ?, rating_avg = ? WHERE id = ?`).run(count, avg, targetId);
  } else if (targetType === 'video') {
    // لا يوجد حقل rating في جدول videos — نحفظه في settings فقط عند الحاجة
  }
}

export function getRatingStats(targetType, targetId) {
  const db = getDb();
  const row = db.prepare(`
    SELECT COUNT(*) as count,
           AVG(stars) as avg_stars,
           AVG(words) as avg_words,
           AVG(beat) as avg_beat,
           AVG(flow) as avg_flow
    FROM ratings
    WHERE target_type = ? AND target_id = ?
  `).get(targetType, targetId);

  return {
    count: row ? row.count : 0,
    avgStars: row && row.avg_stars ? Number(row.avg_stars.toFixed(1)) : 0,
    avgWords: row && row.avg_words ? Number(row.avg_words.toFixed(1)) : null,
    avgBeat: row && row.avg_beat ? Number(row.avg_beat.toFixed(1)) : null,
    avgFlow: row && row.avg_flow ? Number(row.avg_flow.toFixed(1)) : null,
  };
}

export function listRatings(targetType, targetId, limit = 20) {
  const db = getDb();
  const rows = db.prepare(`
    SELECT r.*, u.display_name, u.handle, m.path as avatar_path
    FROM ratings r
    JOIN users u ON r.user_id = u.id
    LEFT JOIN media m ON u.avatar_media_id = m.id
    WHERE r.target_type = ? AND r.target_id = ?
    ORDER BY r.created_at DESC
    LIMIT ?
  `).all(targetType, targetId, limit);

  return rows.map(r => ({
    id: r.id,
    userId: r.user_id,
    userDisplayName: r.display_name,
    userHandle: r.handle,
    userAvatar: r.avatar_path ? '/uploads/' + r.avatar_path : null,
    stars: r.stars,
    words: r.words,
    beat: r.beat,
    flow: r.flow,
    review: r.review,
    createdAt: r.created_at,
  }));
}
