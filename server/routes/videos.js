import { Router } from 'express';
import { listVideos, getVideoBySlugOrId, createVideo, incrementVideoViews } from '../services/videos.js';
import { addRating } from '../services/ratings.js';
import { listComments, addComment } from '../services/comments.js';
import { toggleLike } from '../services/likes.js';
import { canEditVideo } from '../lib/permissions.js';
import { requireAuth } from '../middleware/auth.js';
import { writeLimiter } from '../middleware/rateLimit.js';
import { logAudit } from '../lib/activity.js';
import { sanitizeText } from '../lib/security.js';
import { NotFoundError, ForbiddenError, ValidationError } from '../lib/errors.js';
import getDb from '../db/index.js';

const router = Router();

/** GET /api/videos — قائمة الفيديوهات */
router.get('/', (req, res) => {
  const list = listVideos({
    limit: Number(req.query.limit) || 24,
    offset: Number(req.query.offset) || 0,
    kind: req.query.kind,
    artistId: req.query.artistId,
    search: req.query.q,
  });
  res.json({ success: true, data: { items: list, total: list.length } });
});

/** GET /api/videos/:idOrSlug — تفاصيل فيديو */
router.get('/:idOrSlug', (req, res) => {
  const video = getVideoBySlugOrId(req.params.idOrSlug, req.user?.id);
  if (!video) return res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'الفيديو غير موجود' } });
  res.json({ success: true, data: { video } });
});

/** POST /api/videos/:id/view — تسجيل مشاهدة */
router.post('/:id/view', (req, res) => {
  incrementVideoViews(Number(req.params.id));
  res.json({ success: true, data: { viewed: true } });
});

/** POST /api/videos — إنشاء فيديو */
router.post('/', requireAuth, writeLimiter, (req, res, next) => {
  try {
    const video = createVideo(req.user.id, req.body);
    logAudit(req, 'video.create', 'video', video.id);
    res.status(201).json({ success: true, data: { video } });
  } catch (err) { next(err); }
});

/** PATCH /api/videos/:id — تعديل فيديو (صاحبه أو الإدارة) */
router.patch('/:id', requireAuth, (req, res, next) => {
  try {
    const db = getDb();
    const row = db.prepare(`SELECT * FROM videos WHERE id = ?`).get(Number(req.params.id));
    if (!row) throw new NotFoundError('الفيديو غير موجود');
    if (!canEditVideo(req.user, row)) throw new ForbiddenError('لا تملك صلاحية تعديل هذا الفيديو');

    const fields = {};
    if (req.body.title !== undefined) {
      const t = sanitizeText(req.body.title, 140);
      if (!t) throw new ValidationError('عنوان الفيديو مطلوب');
      fields.title = t;
    }
    if (req.body.description !== undefined) fields.description = sanitizeText(req.body.description, 2000);
    if (req.body.kind !== undefined) fields.kind = ['music_video', 'promo', 'advert', 'live', 'lyric'].includes(req.body.kind) ? req.body.kind : null;
    if (req.body.externalUrl !== undefined) fields.external_url = sanitizeText(req.body.externalUrl, 300) || null;
    if (req.body.thumbMediaId !== undefined) fields.thumb_media_id = Number(req.body.thumbMediaId) || null;
    if (Object.keys(fields).length) {
      db.prepare(`UPDATE videos SET ${Object.keys(fields).map(k => `${k} = ?`).join(', ')}, updated_at = datetime('now') WHERE id = ?`)
        .run(...Object.values(fields), row.id);
      logAudit(req, 'video.update', 'video', row.id, { fields: Object.keys(fields) });
    }
    res.json({ success: true, data: { video: getVideoBySlugOrId(row.id, req.user.id) } });
  } catch (err) { next(err); }
});

/** DELETE /api/videos/:id — حذف فيديو (صاحبه أو الإدارة) */
router.delete('/:id', requireAuth, (req, res, next) => {
  try {
    const db = getDb();
    const row = db.prepare(`SELECT * FROM videos WHERE id = ?`).get(Number(req.params.id));
    if (!row) throw new NotFoundError('الفيديو غير موجود');
    if (!canEditVideo(req.user, row)) throw new ForbiddenError('لا تملك صلاحية حذف هذا الفيديو');
    db.prepare(`UPDATE videos SET status = 'removed', updated_at = datetime('now') WHERE id = ?`).run(row.id);
    logAudit(req, 'video.delete', 'video', row.id);
    res.json({ success: true, data: { deleted: true } });
  } catch (err) { next(err); }
});

/** POST /api/videos/:id/like */
router.post('/:id/like', requireAuth, (req, res, next) => {
  try {
    const result = toggleLike(req.user.id, 'video', Number(req.params.id));
    res.json({ success: true, data: result });
  } catch (err) { next(err); }
});

/** POST /api/videos/:id/rate */
router.post('/:id/rate', requireAuth, writeLimiter, (req, res, next) => {
  try {
    const stats = addRating(req.user.id, 'video', Number(req.params.id), req.body);
    res.json({ success: true, data: stats });
  } catch (err) { next(err); }
});

/** GET /api/videos/:id/comments */
router.get('/:id/comments', (req, res) => {
  const list = listComments('video', Number(req.params.id), { limit: Number(req.query.limit) || 50 });
  res.json({ success: true, data: { items: list } });
});

/** POST /api/videos/:id/comments */
router.post('/:id/comments', requireAuth, writeLimiter, (req, res, next) => {
  try {
    const comment = addComment(req.user.id, 'video', Number(req.params.id), req.body.body || req.body.text, req.body.parentId ? Number(req.body.parentId) : null, req.body.kind);
    res.status(201).json({ success: true, data: { comment } });
  } catch (err) { next(err); }
});

export default router;
