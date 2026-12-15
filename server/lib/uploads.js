import multer from 'multer';
import path from 'node:path';
import fs from 'node:fs';
import crypto from 'node:crypto';
import sharp from 'sharp';
import config, { ensureDirs } from '../config.js';
import getDb from '../db/index.js';
import { v2 as cloudinary } from 'cloudinary';
import { ValidationError, AppError } from './errors.js';

ensureDirs();

const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    let folder = 'tmp';
    if (file.mimetype.startsWith('audio/')) folder = 'audio';
    else if (file.mimetype.startsWith('image/')) folder = 'image';
    else if (file.mimetype.startsWith('video/')) folder = 'video';
    
    const targetDir = path.join(config.uploadDir, folder);
    fs.mkdirSync(targetDir, { recursive: true });
    cb(null, targetDir);
  },
  filename: (req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase() || getExtFromMime(file.mimetype);
    const unique = crypto.randomBytes(16).toString('hex');
    const safeDate = new Date().toISOString().slice(0, 10);
    cb(null, `${safeDate}_${unique}${ext}`);
  },
});

function getExtFromMime(mime) {
  if (mime.includes('mpeg') || mime.includes('mp3')) return '.mp3';
  if (mime.includes('wav')) return '.wav';
  if (mime.includes('ogg')) return '.ogg';
  if (mime.includes('flac')) return '.flac';
  if (mime.includes('jpeg') || mime.includes('jpg')) return '.jpg';
  if (mime.includes('png')) return '.png';
  if (mime.includes('webp')) return '.webp';
  if (mime.includes('mp4')) return '.mp4';
  if (mime.includes('webm')) return '.webm';
  return '.bin';
}

const fileFilter = (req, file, cb) => {
  const allowed = [
    ...config.uploads.audioTypes,
    ...config.uploads.imageTypes,
    ...config.uploads.videoTypes,
  ];

  if (allowed.includes(file.mimetype) || file.mimetype.startsWith('audio/') || file.mimetype.startsWith('image/') || file.mimetype.startsWith('video/')) {
    cb(null, true);
  } else {
    cb(new ValidationError(`نوع الملف غير مدعوم: ${file.mimetype}`));
  }
};

export const uploader = multer({
  storage,
  fileFilter,
  limits: {
    fileSize: config.uploads.videoMaxMB * 1024 * 1024, // الحد الأقصى للملفات الكبيرة
  },
});

/**
 * تسجيل الملف في جدول media وحساب خصائصه
 */
export async function registerMediaFile(file, ownerId, kindOverride = null) {
  if (!file) return null;
  const db = getDb();

  let kind = kindOverride;
  if (!kind) {
    if (file.mimetype.startsWith('audio/')) kind = 'audio';
    else if (file.mimetype.startsWith('image/')) kind = 'image';
    else if (file.mimetype.startsWith('video/')) kind = 'video';
    else kind = 'document';
  }

  let relativePath = path.relative(config.uploadDir, file.path).replace(/\\/g, '/');
  let storage = 'local';

  // عند إعداد Cloudinary، يتم رفع الملف سحابيًا حتى يبقى متاحًا بعد إعادة نشر Vercel.
  if (process.env.CLOUDINARY_CLOUD_NAME && process.env.CLOUDINARY_API_KEY && process.env.CLOUDINARY_API_SECRET) {
    cloudinary.config({
      cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
      api_key: process.env.CLOUDINARY_API_KEY,
      api_secret: process.env.CLOUDINARY_API_SECRET,
      secure: true,
    });
    const uploaded = await cloudinary.uploader.upload(file.path, {
      resource_type: kind === 'video' ? 'video' : kind === 'audio' ? 'video' : 'image',
      folder: `rap-zone/${kind}s`,
      use_filename: true,
      unique_filename: true,
    });
    relativePath = uploaded.secure_url;
    storage = 'cloudinary';
    try { fs.unlinkSync(file.path); } catch {}
  }
  
  let width = null;
  let height = null;

  // معالجة الصور ومصغراتها إن كانت صورة
  if (kind === 'image') {
    try {
      const meta = await sharp(file.path).metadata();
      width = meta.width || null;
      height = meta.height || null;

      // ضبط الحجم إن كانت صورة ضخمة جداً
      if (width && width > 2400) {
        const resizedPath = file.path + '.tmp.webp';
        await sharp(file.path)
          .resize({ width: 2000, withoutEnlargement: true })
          .toFile(resizedPath);
        fs.renameSync(resizedPath, file.path);
      }
    } catch (e) {
      // تجاهل الفشل الموقت في القراءة
    }
  }

  const res = db.prepare(`
    INSERT INTO media (owner_id, kind, storage, path, original_name, mime, bytes, width, height, status)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'ready')
  `).run(ownerId, kind, storage, relativePath, file.originalname, file.mimetype, file.size, width, height);

  return {
    id: res.lastInsertRowid,
    kind,
    path: relativePath,
    url: /^https?:\/\//i.test(relativePath) ? relativePath : '/uploads/' + relativePath,
    originalName: file.originalname,
    bytes: file.size,
    mime: file.mimetype,
    width,
    height,
  };
}

export function formatMediaUrl(relativePath) {
  if (!relativePath) return null;
  if (relativePath.startsWith('http://') || relativePath.startsWith('https://')) return relativePath;
  return '/uploads/' + relativePath.replace(/^\/+/, '');
}
