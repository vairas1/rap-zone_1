import getDb from '../db/index.js';

/** إحصائيات الفنان: أداء كل تراك وآخر الأنشطة */
export function getArtistStats(userId) {
  const db = getDb();
  const profile = db.prepare(`
    SELECT ap.* FROM artist_profiles ap WHERE ap.user_id = ?
  `).get(userId);
  if (!profile) return null;

  const tracks = db.prepare(`
    SELECT id, title, slug, play_count, like_count, comment_count, rating_count, rating_avg, created_at
    FROM tracks
    WHERE artist_id = ?
    ORDER BY play_count DESC
  `).all(userId);

  const videos = db.prepare(`
    SELECT id, title, slug, kind, views, like_count, comment_count, created_at
    FROM videos
    WHERE artist_id = ?
    ORDER BY views DESC
  `).all(userId);

  const followerCount = db.prepare(`SELECT COUNT(*) as c FROM follows WHERE target_id = ?`).get(userId).c;

  // آخر 7 أيام مقارنةً بالسابق لها
  const plays7d = db.prepare(`
    SELECT COUNT(*) as c FROM track_plays tp
    JOIN tracks t ON tp.track_id = t.id
    WHERE t.artist_id = ? AND tp.created_at >= datetime('now', '-7 days')
  `).get(userId).c;

  const playsPrev7d = db.prepare(`
    SELECT COUNT(*) as c FROM track_plays tp
    JOIN tracks t ON tp.track_id = t.id
    WHERE t.artist_id = ?
      AND tp.created_at >= datetime('now','-14 days') AND tp.created_at < datetime('now','-7 days')
  `).get(userId).c;

  const growth = playsPrev7d > 0 ? Math.round(((plays7d - playsPrev7d) / playsPrev7d) * 100) : (plays7d > 0 ? 100 : 0);

  // رسم بياني لاستماع آخر 14 يوم
  const daily = db.prepare(`
    SELECT date(tp.created_at) as day, COUNT(*) as plays
    FROM track_plays tp JOIN tracks t ON tp.track_id = t.id
    WHERE t.artist_id = ? AND tp.created_at >= datetime('now', '-14 days')
    GROUP BY day ORDER BY day ASC
  `).all(userId);

  const topTrack = tracks.length ? tracks[0] : null;

  return {
    totals: {
      tracks: tracks.length,
      videos: videos.length,
      plays: profile.total_plays || 0,
      followers: followerCount,
      ratings: profile.rating_count || 0,
      avgRating: profile.rating_avg ? Number(profile.rating_avg.toFixed(1)) : 0,
      comments: db.prepare(`
        SELECT COUNT(*) as c FROM comments c
        JOIN tracks t ON c.target_id = t.id AND c.target_type = 'track'
        WHERE t.artist_id = ?
      `).get(userId).c,
    },
    weekly: { plays: plays7d, previous: playsPrev7d, growth },
    daily,
    topTrack: topTrack ? {
      id: topTrack.id,
      title: topTrack.title,
      slug: topTrack.slug,
      playCount: topTrack.play_count,
    } : null,
    tracks: tracks.map(t => ({
      id: t.id,
      title: t.title,
      slug: t.slug,
      playCount: t.play_count,
      likeCount: t.like_count,
      commentCount: t.comment_count,
      ratingCount: t.rating_count,
      ratingAvg: t.rating_avg ? Number(t.rating_avg.toFixed(1)) : 0,
      createdAt: t.created_at,
    })),
    videos: videos.map(v => ({
      id: v.id,
      title: v.title,
      slug: v.slug,
      kind: v.kind,
      views: v.views,
      likeCount: v.like_count,
      commentCount: v.comment_count,
      createdAt: v.created_at,
    })),
  };
}

/** إحصائيات تراك معين (لصاحبه أو للإدارة) */
export function getTrackStats(trackId) {
  const db = getDb();
  const t = db.prepare(`
    SELECT id, title, play_count, like_count, comment_count, rating_count, rating_avg, created_at
    FROM tracks WHERE id = ?
  `).get(trackId);
  if (!t) return null;

  const daily = db.prepare(`
    SELECT date(created_at) as day, COUNT(*) as plays
    FROM track_plays
    WHERE track_id = ? AND created_at >= datetime('now','-30 days')
    GROUP BY day ORDER BY day ASC
  `).all(trackId);

  const breakdown = db.prepare(`
    SELECT AVG(words) as words, AVG(beat) as beat, AVG(flow) as flow, COUNT(*) as total
    FROM ratings WHERE target_type = 'track' AND target_id = ?
  `).get(trackId);

  const distribution = db.prepare(`
    SELECT stars, COUNT(*) as total FROM ratings WHERE target_type = 'track' AND target_id = ? GROUP BY stars
  `).all(trackId);

  return {
    track: {
      id: t.id,
      title: t.title,
      playCount: t.play_count,
      likeCount: t.like_count,
      commentCount: t.comment_count,
      ratingCount: t.rating_count,
      ratingAvg: t.rating_avg ? Number(t.rating_avg.toFixed(1)) : 0,
      createdAt: t.created_at,
    },
    daily,
    breakdown: {
      words: breakdown?.words ? Number(breakdown.words.toFixed(1)) : null,
      beat: breakdown?.beat ? Number(breakdown.beat.toFixed(1)) : null,
      flow: breakdown?.flow ? Number(breakdown.flow.toFixed(1)) : null,
      total: breakdown?.total || 0,
    },
    distribution: [1, 2, 3, 4, 5].map(n => ({
      stars: n,
      total: distribution.find(d => d.stars === n)?.total || 0,
    })),
  };
}

/** أكثر المنشورات تفاعلًا لصاحب الحساب */
export function getPostsStats(userId) {
  const db = getDb();
  const rows = db.prepare(`
    SELECT id, kind, body, like_count, comment_count, view_count, created_at
    FROM posts WHERE user_id = ? AND status = 'published'
    ORDER BY (like_count + comment_count) DESC LIMIT 12
  `).all(userId);

  return {
    total: rows.length,
    top: rows.map(r => ({
      id: r.id,
      kind: r.kind,
      excerpt: (r.body || '').slice(0, 80),
      likeCount: r.like_count,
      commentCount: r.comment_count,
      viewCount: r.view_count,
      createdAt: r.created_at,
    })),
  };
}
