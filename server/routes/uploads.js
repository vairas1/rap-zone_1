import { Router } from 'express';
import multer from 'multer';
import path from 'node:path';
import fs from 'node:fs';
import crypto from 'node:crypto';
import config, { ensureDirs } from '../config.js';
import { registerMediaFile } from '../lib/uploads.js';
import { requireAuth, requireStaff } from '../middleware/auth.js';
import { writeLimiter } from '../middleware/rateLimit.js';
import { ValidationError, NotFoundError, ForbiddenError } from '../lib/errors.js';
import getDb from '../db/index.js';
import { isStaff } from '../lib/permissions.js';
import { v2 as cloudinary } from 'cloudinary';

ensureDirs();
const router = Router();

const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    let folder = 'tmp';
    if (file.mimetype.startsWith('audio/')) folder = 'audio';
    else if (file.mimetype.startsWith('image/')) folder = 'image';
    else if (file.mimetype.startsWith('video/')) folder = 'video';
    const dir = path.join(config.uploadDir, folder);
    fs.mkdirSync(dir, { recursive: true });
    cb(null, dir);
  },
  filename: (req, file, cb) => {
    const ext = (path.extname(file.originalname) || '').toLowerCase();
    cb(null, `${new Date().toISOString().slice(0, 10)}_${crypto.randomBytes(12).toString('hex')}${ext}`);
  },
});

function maxBytesFor(mimetype) {
  if (mimetype.startsWith('audio/')) return config.uploads.audioMaxMB * 1024 * 1024;
  if (mimetype.startsWith('video/')) return config.uploads.videoMaxMB * 1024 * 1024;
  if (mimetype.startsWith('image/')) return config.uploads.imageMaxMB * 1024 * 1024;
  return 15 * 1024 * 1024;
}

const upload = multer({
  storage,
  limits: { fileSize: Math.max(config.uploads.videoMaxMB, config.uploads.audioMaxMB) * 1024 * 1024, files: 10 },
  fileFilter: (req, file, cb) => {
    const isAudio = file.mimetype.startsWith('audio/');
    const isImage = file.mimetype.startsWith('image/');
    const isVideo = file.mimetype.startsWith('video/');
    if (!isAudio && !isImage && !isVideo) {
      return cb(new ValidationError('يُسمح فقط برفع الصوتيات، الصور، والفيديو'));
    }
    if (file.size > maxBytesFor(file.mimetype)) {
      return cb(new ValidationError('حجم الملف أكبر من الحد المسموح'));
    }
    cb(null, true);
  },
});

const allowedImageFields = new Set(['image', 'cover', 'avatar', 'thumb', 'thumbnail', 'photos', 'gallery']);
const allowedAudioFields = new Set(['audio', 'track', 'file', 'song']);
function isFieldAllowed(fieldName) {
  return allowedImageFields.has(fieldName) || allowedAudioFields.has(fieldName) ||
    ['video', 'videos', 'media'].includes(fieldName) || fieldName.startsWith('image');
}

router.get('/cloudinary-signature', requireAuth, (req, res, next) => {
  try {
    const { CLOUDINARY_CLOUD_NAME: cloudName, CLOUDINARY_API_KEY: apiKey, CLOUDINARY_API_SECRET: apiSecret } = process.env;
    if (!cloudName || !apiKey || !apiSecret) return res.json({ success:true, data:{ enabled:false } });
    const kind = req.query.kind === 'image' ? 'image' : req.query.kind === 'video' ? 'video' : 'audio';
    const resourceType = kind === 'image' ? 'image' : 'video';
    const folder = `rap-zone/${kind}s`;
    const publicId = `${req.user.id}_${Date.now()}_${crypto.randomBytes(6).toString('hex')}`;
    const timestamp = Math.floor(Date.now() / 1000);
    const params = { folder, public_id: publicId, timestamp };
    const signature = cloudinary.utils.api_sign_request(params, apiSecret);
    res.json({ success:true, data:{ enabled:true, cloudName, apiKey, resourceType, params, signature } });
  } catch (err) { next(err); }
});

/** POST /api/uploads/media — يرفع ملفًا واحدًا或多个 */
router.post('/media', requireAuth, writeLimiter, (req, res, next) => {
  upload.fields([
    { name: 'file', maxCount: 1 },
    { name: 'image', maxCount: 1 },
    { name: 'photos', maxCount: 6 },
    { name: 'cover', maxCount: 1 },
    { name: 'avatar', maxCount: 1 },
    { name: 'thumb', maxCount: 1 },
    { name: 'audio', maxCount: 1 },
    { name: 'video', maxCount: 1 },
  ])(req, res, async (err) => {
    if (err) return next(err);
    try {
      const filesGrouped = req.files || {};
      const flat = [];
      for (const [field, arr] of Object.entries(filesGrouped)) {
        if (!isFieldAllowed(field)) continue;
        for (const f of arr) flat.push(f);
      }
      if (!flat.length) throw new ValidationError('لم يتم استلام أي ملف صالح');

      const results = [];
      for (const f of flat) {
        if (f.size > maxBytesFor(f.mimetype)) {
          try { fs.unlinkSync(f.path); } catch {}
          throw new ValidationError('حجم الملف أكبر من الحد المسموح');
        }
        const rec = await registerMediaFile(f, req.user.id);
        results.push(rec);
      }
      // ربط صور الحساب مباشرة بالمستخدم بعد نجاح تسجيلها في media.
      const db = getDb();
      for (const [field, arr] of Object.entries(filesGrouped)) {
        if (!arr?.length) continue;
        const uploaded = results.find((item) => item.originalName === arr[0].originalname);
        if (!uploaded) continue;
        if (field === 'avatar') {
          db.prepare(`UPDATE users SET avatar_media_id = ?, updated_at = datetime('now') WHERE id = ?`)
            .run(uploaded.id, req.user.id);
        } else if (field === 'cover') {
          db.prepare(`UPDATE users SET cover_media_id = ?, updated_at = datetime('now') WHERE id = ?`)
            .run(uploaded.id, req.user.id);
        }
      }
      res.status(201).json({ success: true, data: { items: results, count: results.length } });
    } catch (e) {
      next(e);
    }
  });
});

/** DELETE /api/uploads/media/:id — حذف ملف مرفوع من صاحب الملف أو أحد الإداريين */
router.delete('/media/:id', requireAuth, async (req, res, next) => {
  try {
    const db = getDb();
    const mediaId = Number(req.params.id);
    const row = db.prepare(`SELECT * FROM media WHERE id = ?`).get(mediaId);
    if (!row) throw new NotFoundError('الملف غير موجود');
    if (row.owner_id !== req.user.id && !require('../lib/permissions.js').isStaff(req.user)) {
      throw new ForbiddenError('لا تملك صلاحية حذف هذا الملف');
    }

    try {
      const fullPath = path.join(config.uploadDir, row.path);
      if (fs.existsSync(fullPath)) fs.unlinkSync(fullPath);
    } catch (e) {
      console.error('تعذّر حذف الملف من القرص', e);
    }

    db.prepare(`UPDATE media SET status = 'removed' WHERE id = ?`).run(mediaId);
    logAudit(req, 'media.delete', 'media', mediaId, { path: row.path });
    res.json({ success: true, data: { deleted: true } });
  } catch (err) {
    next(err);
  }
});

/** GET /api/uploads/my — ملفات المستخدم الحالي */
router.get('/my', requireAuth, (req, res) => {
  const db = getDb();
  const rows = db.prepare(`
    SELECT id, kind, path, original_name, bytes, mime, width, height, duration, status, created_at
    FROM media WHERE owner_id = ? ORDER BY id DESC LIMIT 200
  `).all(req.user.id);

  res.json({
    success: true,
    data: rows.map(r => ({ ...r, url: '/uploads/' + r.path.replace(/\\/g, '/') })),
  });
});

export default router;
export { upload, registerMediaFile };
