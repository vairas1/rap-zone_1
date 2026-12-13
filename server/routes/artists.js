import { Router } from 'express';
import { listArtists, getArtistBySlug, updateArtistProfile, toggleFollowArtist } from '../services/artists.js';
import { addRating, getRatingStats, listRatings } from '../services/ratings.js';
import { listComments, addComment } from '../services/comments.js';
import { listTracks } from '../services/tracks.js';
import { listVideos } from '../services/videos.js';
import { listPosts } from '../services/posts.js';
import { requireAuth } from '../middleware/auth.js';
import { isStaff } from '../lib/permissions.js';
import { writeLimiter } from '../middleware/rateLimit.js';
import { logAudit } from '../lib/activity.js';
import getDb from '../db/index.js';

const router = Router();

/** GET /artists — قائمة الفنانين */
router.get('/artists', (req, res) => {
  const list = listArtists({
    limit: Math.min(Number(req.query.limit) || 24, 100),
    offset: Number(req.query.offset) || 0,
    featured: req.query.featured === '1' || req.query.featured === 'true',
    search: req.query.q,
  });
  res.json({ success: true, data: { items: list, total: list.length } });
});

/** GET /artists/:slug — تفاصيل فنان */
router.get('/artists/:slug', (req, res) => {
  const artist = getArtistBySlug(req.params.slug);
  if (!artist) {
    return res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'الفنان غير موجود' } });
  }

  let isFollowing = false;
  if (req.user) {
    const db = getDb();
    isFollowing = Boolean(db.prepare('SELECT 1 FROM follows WHERE follower_id = ? AND target_id = ?').get(req.user.id, artist.userId));
  }

  // جلب أحدث تراكات وصور وفيديوهات الفنان
  const topTracks = listTracks({ artistId: artist.userId, limit: 6, sort: 'top_plays' });
  const latestVideos = listVideos({ artistId: artist.userId, limit: 6 });
  const latestPosts = listPosts({ userId: artist.userId, limit: 6 });

  res.json({
    success: true,
    data: {
      artist: { ...artist, isFollowing },
      topTracks,
      latestVideos,
      latestPosts,
    }
  });
});

/** PATCH /artists/profile — تحديث بروفايل الفنان (يملكه الفنان نفسه فقط) */
router.patch('/artists/profile', requireAuth, (req, res, next) => {
  try {
    if (!req.user.isArtist && req.user.roleLevel < 2) {
      return res.status(403).json({ success: false, error: { message: 'يجب أن تكون فنانًا لتحديث البروفايل' } });
    }
    const profile = updateArtistProfile(req.user.id, req.body || {});
    logAudit(req, 'artist.update', 'artist', profile.id);
    res.json({ success: true, data: { artist: profile } });
  } catch (err) { next(err); }
});

/** POST /artists/:id/follow — متابعة أو إلغاء متابعة فنان */
router.post('/artists/:id/follow', requireAuth, (req, res) => {
  const targetUserId = Number(req.params.id);
  const result = toggleFollowArtist(req.user.id, targetUserId);
  res.json({ success: true, data: result });
});

router.post('/users/:id/follow', requireAuth, (req, res) => {
  const targetUserId = Number(req.params.id);
  if (targetUserId === req.user.id) return res.status(400).json({ success:false, error:{message:'لا يمكنك متابعة نفسك'} });
  const db = getDb();
  const target = db.prepare(`SELECT id FROM users WHERE id = ? AND status = 'active'`).get(targetUserId);
  if (!target) return res.status(404).json({success:false,error:{message:'المستخدم غير موجود'}});
  const existing = db.prepare(`SELECT 1 FROM follows WHERE follower_id = ? AND target_id = ?`).get(req.user.id, targetUserId);
  if (existing) {
    db.prepare(`DELETE FROM follows WHERE follower_id = ? AND target_id = ?`).run(req.user.id, targetUserId);
    return res.json({success:true,data:{following:false}});
  }
  db.prepare(`INSERT INTO follows (follower_id, target_id) VALUES (?, ?)`).run(req.user.id, targetUserId);
  return res.json({success:true,data:{following:true}});
});

/** POST /artists/:id/rate — تقييم فنان */
router.post('/artists/:id/rate', requireAuth, writeLimiter, (req, res, next) => {
  try {
    const stats = addRating(req.user.id, 'artist', Number(req.params.id), req.body || {});
    res.json({ success: true, data: stats });
  } catch (err) { next(err); }
});

/** GET /artists/:id/ratings — تقييمات الفنان */
router.get('/artists/:id/ratings', (req, res) => {
  const id = Number(req.params.id);
  const db = getDb();
  const artist = db.prepare('SELECT id FROM artist_profiles WHERE id = ? OR user_id = ?').get(id, id);
  if (!artist) {
    return res.status(404).json({ success: false, error: { message: 'الفنان غير موجود' } });
  }
  const stats = getRatingStats('artist', artist.id);
  const list = listRatings('artist', artist.id, Number(req.query.limit) || 20);
  res.json({ success: true, data: { stats, ratings: list } });
});

/** GET /artists/:id/tracks — تراكات الفنان */
router.get('/artists/:id/tracks', (req, res) => {
  const list = listTracks({
    artistId: Number(req.params.id),
    limit: Math.min(Number(req.query.limit) || 24, 100),
    offset: Number(req.query.offset) || 0,
    sort: req.query.sort,
  });
  res.json({ success: true, data: { items: list } });
});

/** GET /artists/:id/videos — فيديوهات الفنان */
router.get('/artists/:id/videos', (req, res) => {
  const list = listVideos({
    artistId: Number(req.params.id),
    limit: Math.min(Number(req.query.limit) || 24, 100),
    offset: Number(req.query.offset) || 0,
  });
  res.json({ success: true, data: { items: list } });
});

/** GET /artists/:id/followers — متابعو الفنان */
router.get('/artists/:id/followers', (req, res) => {
  const db = getDb();
  const list = db.prepare(`
    SELECT u.id, u.handle, u.display_name, m.path as avatar_path, ap.stage_name, ap.slug
    FROM follows f
    JOIN users u ON f.follower_id = u.id
    LEFT JOIN media m ON u.avatar_media_id = m.id
    LEFT JOIN artist_profiles ap ON u.id = ap.user_id
    WHERE f.target_id = ?
    ORDER BY f.created_at DESC LIMIT 50
  `).all(Number(req.params.id));

  res.json({
    success: true,
    data: {
      items: list.map(r => ({
        id: r.id,
        handle: r.handle,
        displayName: r.display_name,
        avatarUrl: r.avatar_path ? '/uploads/' + r.avatar_path : null,
        artistStageName: r.stage_name || null,
        artistSlug: r.slug || null,
      }))
    }
  });
});

export default router;
