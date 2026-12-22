import { Router } from 'express';
import { listTracks, getTrackBySlugOrId, createTrack, registerTrackPlay } from '../services/tracks.js';
import { addRating, getRatingStats, listRatings } from '../services/ratings.js';
import { listComments, addComment, deleteComment } from '../services/comments.js';
import { toggleLike, toggleBookmark } from '../services/likes.js';
import { canEditTrack } from '../lib/permissions.js';
import { requireAuth } from '../middleware/auth.js';
import { writeLimiter } from '../middleware/rateLimit.js';
import { logAudit } from '../lib/activity.js';
import { sanitizeText } from '../lib/security.js';
import { NotFoundError, ForbiddenError, ValidationError } from '../lib/errors.js';
import getDb from '../db/index.js';
import { notifyStaffPush } from '../lib/push.js';
import { createCloudinaryTrack, getCloudinaryTrack, isCloudinaryTracksEnabled, listCloudinaryTracks, deleteCloudinaryTrack } from '../services/cloudinaryTracks.js';

const router = Router();

/** GET /api/tracks — قائمة التراكات */
router.get('/', async (req, res, next) => {
  try {
    const options = {
      limit: Number(req.query.limit) || 24,
      offset: Number(req.query.offset) || 0,
      artistId: req.query.artistId,
      sort: req.query.sort,
      search: req.query.q,
      genre: req.query.genre,
    };
    let list = listTracks(options);
    if (isCloudinaryTracksEnabled()) {
      try {
        const cloudTracks = await listCloudinaryTracks({ artistId: options.artistId, limit: options.limit, search: options.search });
        const byId = new Map();
        for (const track of [...cloudTracks, ...list]) byId.set(String(track.id), track);
        list = [...byId.values()].sort((a, b) => new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime()).slice(0, options.limit);
      } catch (err) { console.error('Cloudinary track list fallback:', err.message); }
    }
    res.json({ success: true, data: { items: list, total: list.length } });
  } catch (err) { next(err); }
});

/** GET /api/tracks/:idOrSlug — تفاصيل تراك */
router.get('/:idOrSlug', async (req, res, next) => {
  try {
    let track = null;
    if (isCloudinaryTracksEnabled()) {
      try { track = await getCloudinaryTrack(req.params.idOrSlug); } catch (err) { if (err.statusCode !== 404) throw err; }
    }
    if (!track) track = getTrackBySlugOrId(req.params.idOrSlug, req.user?.id);
    if (!track) return res.status(404).json({ success:false, error:{code:'NOT_FOUND', message:'التراك غير موجود'} });
    res.json({ success: true, data: { track } });
  } catch (err) { next(err); }
});

/** POST /api/tracks — إنشاء تراك */
router.post('/', requireAuth, writeLimiter, async (req, res, next) => {
  try {
    const track = isCloudinaryTracksEnabled() && req.body?.audioUrl
      ? await createCloudinaryTrack(req.user, req.body)
      : createTrack(req.user.id, req.body);
    logAudit(req, 'track.create', 'track', track.id);
    notifyStaffPush({
      title: 'تراك جديد على Rap Zone',
      body: `${track.title} — يحتاج إلى مراجعة الإدارة`,
      url: `/admin.html#track-${track.id}`,
      tag: `track-${track.id}`
    }).catch((error) => console.error('Push notification failed:', error.message));
    res.status(201).json({ success: true, data: { track } });
  } catch (err) { next(err); }
});

/** PATCH /api/tracks/:id — تعديل تراك (صاحبه أو الإدارة) */
router.patch('/:id', requireAuth, (req, res, next) => {
  try {
    const db = getDb();
    const row = db.prepare(`SELECT * FROM tracks WHERE id = ?`).get(Number(req.params.id));
    if (!row) throw new NotFoundError('التراك غير موجود');
    if (!canEditTrack(req.user, row)) throw new ForbiddenError('لا تملك صلاحية تعديل هذا التراك');

    const fields = {};
    if (req.body.title !== undefined) {
      const t = sanitizeText(req.body.title, 120);
      if (!t) throw new ValidationError('عنوان التراك مطلوب');
      fields.title = t;
    }
    if (req.body.description !== undefined) fields.description = sanitizeText(req.body.description, 2000);
    if (req.body.genre !== undefined) fields.genre = sanitizeText(req.body.genre, 50) || null;
    if (req.body.tags !== undefined) fields.tags = sanitizeText(req.body.tags, 200) || null;
    if (req.body.explicit !== undefined) fields.explicit = req.body.explicit ? 1 : 0;
    if (req.body.coverMediaId !== undefined) fields.cover_media_id = Number(req.body.coverMediaId) || null;
    if (req.body.projectName !== undefined) fields.project_name = sanitizeText(req.body.projectName, 100) || null;

    if (Object.keys(fields).length) {
      db.prepare(`UPDATE tracks SET ${Object.keys(fields).map(k => `${k} = ?`).join(', ')}, updated_at = datetime('now') WHERE id = ?`)
        .run(...Object.values(fields), row.id);
      logAudit(req, 'track.update', 'track', row.id, { fields: Object.keys(fields) });
    }
    res.json({ success: true, data: { track: getTrackBySlugOrId(row.id, req.user.id) } });
  } catch (err) { next(err); }
});

/** DELETE /api/tracks/:id — حذف تراك (صاحبه أو الإدارة) */
router.delete('/:id', requireAuth, async (req, res, next) => {
  try {
    const db = getDb();
    const row = Number(req.params.id) ? db.prepare(`SELECT * FROM tracks WHERE id = ?`).get(Number(req.params.id)) : null;
    if (row) {
      if (!canEditTrack(req.user, row)) throw new ForbiddenError('لا تملك صلاحية حذف هذا التراك');
      db.prepare(`UPDATE tracks SET status = 'removed', updated_at = datetime('now') WHERE id = ?`).run(row.id);
      logAudit(req, 'track.delete', 'track', row.id);
      res.json({ success: true, data: { deleted: true } });
      return;
    }
    if (isCloudinaryTracksEnabled()) {
      await deleteCloudinaryTrack(req.params.id, req.user);
      logAudit(req, 'track.delete', 'track', req.params.id);
      res.json({ success: true, data: { deleted: true } });
      return;
    }
    throw new NotFoundError('التراك غير موجود');
  } catch (err) { next(err); }
});

/** POST /api/tracks/:id/play — تسجيل استماع */
router.post('/:id/play', (req, res) => {
  const ip = req.ip || (req.headers['x-forwarded-for'] || '').split(',')[0] || null;
  const result = registerTrackPlay(Number(req.params.id), req.user?.id || null, null, ip);
  res.json({ success: true, data: result });
});

/** POST /api/tracks/:id/like */
router.post('/:id/like', requireAuth, (req, res, next) => {
  try {
    const result = toggleLike(req.user.id, 'track', Number(req.params.id));
    res.json({ success: true, data: result });
  } catch (err) { next(err); }
});

/** POST /api/tracks/:id/bookmark */
router.post('/:id/bookmark', requireAuth, (req, res, next) => {
  try {
    const result = toggleBookmark(req.user.id, 'track', Number(req.params.id));
    res.json({ success: true, data: result });
  } catch (err) { next(err); }
});

/** POST /api/tracks/:id/rate */
router.post('/:id/rate', requireAuth, writeLimiter, (req, res, next) => {
  try {
    const stats = addRating(req.user.id, 'track', Number(req.params.id), req.body);
    res.json({ success: true, data: stats });
  } catch (err) { next(err); }
});

/** GET /api/tracks/:id/ratings */
router.get('/:id/ratings', (req, res) => {
  const stats = getRatingStats('track', Number(req.params.id));
  const list = listRatings('track', Number(req.params.id), Number(req.query.limit) || 20);
  res.json({ success: true, data: { stats, ratings: list } });
});

/** GET /api/tracks/:id/comments */
router.get('/:id/comments', (req, res) => {
  const list = listComments('track', Number(req.params.id), { limit: Number(req.query.limit) || 50, parentId: req.query.parentId ? Number(req.query.parentId) : null });
  res.json({ success: true, data: { items: list } });
});

/** POST /api/tracks/:id/comments */
router.post('/:id/comments', requireAuth, writeLimiter, (req, res, next) => {
  try {
    const comment = addComment(req.user.id, 'track', Number(req.params.id), req.body.body || req.body.text, req.body.parentId ? Number(req.body.parentId) : null, req.body.kind);
    res.status(201).json({ success: true, data: { comment } });
  } catch (err) { next(err); }
});

export default router;
