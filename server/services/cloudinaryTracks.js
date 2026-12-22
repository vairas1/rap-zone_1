import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { v2 as cloudinary } from 'cloudinary';
import { ValidationError, NotFoundError, ForbiddenError } from '../lib/errors.js';
import { isStaff } from '../lib/permissions.js';

const folder = 'rap-zone/track-records';
const configured = () => Boolean(process.env.CLOUDINARY_CLOUD_NAME && process.env.CLOUDINARY_API_KEY && process.env.CLOUDINARY_API_SECRET);

function setupCloudinary() {
  if (!configured()) throw new Error('إعداد Cloudinary غير مكتمل على Vercel');
  cloudinary.config({
    cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
    api_key: process.env.CLOUDINARY_API_KEY,
    api_secret: process.env.CLOUDINARY_API_SECRET,
    secure: true,
  });
}

function assertCloudinaryUrl(url) {
  if (!url) throw new ValidationError('ملف التراك غير موجود؛ أعد رفع الملف الصوتي');
  let parsed;
  try { parsed = new URL(url); } catch { throw new ValidationError('رابط الملف الصوتي غير صالح'); }
  if (parsed.protocol !== 'https:' || parsed.hostname !== 'res.cloudinary.com' || parsed.pathname.split('/')[1] !== process.env.CLOUDINARY_CLOUD_NAME) {
    throw new ValidationError('يجب أن يكون ملف التراك مرفوعًا على Cloudinary الخاص بالموقع');
  }
  return parsed.href;
}

function safeText(value, max = 2000) {
  return String(value || '').trim().slice(0, max);
}

function makeSlug(title, id) {
  const base = safeText(title, 100).toLowerCase().replace(/[^a-z0-9\u0600-\u06ff]+/g, '-').replace(/^-|-$/g, '') || 'track';
  return `${base}-${id.slice(0, 8)}`;
}

async function persistTrack(track) {
  setupCloudinary();
  const tempFile = path.join(os.tmpdir(), `rap-zone-track-${track.id}.json`);
  try {
    await fs.writeFile(tempFile, JSON.stringify(track), 'utf8');
    await cloudinary.uploader.upload(tempFile, {
      resource_type: 'raw',
      type: 'upload',
      folder,
      public_id: `${track.id}.json`,
      overwrite: true,
      invalidate: true,
      tags: ['rap-zone-track-manifest'],
    });
  } finally {
    await fs.unlink(tempFile).catch(() => {});
  }
  return track;
}

async function loadTrackAsset(asset) {
  try {
    const response = await fetch(asset.secure_url, { cache: 'no-store' });
    if (!response.ok) return null;
    const track = await response.json();
    return track && track.id ? track : null;
  } catch { return null; }
}

export async function listCloudinaryTracks({ artistId = null, limit = 24, search = null } = {}) {
  setupCloudinary();
  const response = await cloudinary.api.resources({
    resource_type: 'raw',
    type: 'upload',
    prefix: `${folder}/`,
    max_results: 500,
  });
  let tracks = (await Promise.all((response.resources || []).map(loadTrackAsset))).filter(Boolean);
  if (artistId) tracks = tracks.filter((track) => Number(track.artist?.userId) === Number(artistId));
  if (search) {
    const q = String(search).toLocaleLowerCase();
    tracks = tracks.filter((track) => `${track.title} ${track.description} ${track.artist?.stageName}`.toLocaleLowerCase().includes(q));
  }
  tracks.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  return tracks.slice(0, Math.min(Number(limit) || 24, 100));
}

export async function getCloudinaryTrack(identifier) {
  const tracks = await listCloudinaryTracks({ limit: 500 });
  const track = tracks.find((item) => item.id === String(identifier) || item.slug === String(identifier));
  if (!track) throw new NotFoundError('التراك غير موجود');
  return track;
}

export async function createCloudinaryTrack(user, data) {
  setupCloudinary();
  const title = safeText(data.title, 120);
  if (!title) throw new ValidationError('عنوان التراك مطلوب');
  const audioUrl = assertCloudinaryUrl(data.audioUrl);
  const coverUrl = data.coverUrl ? assertCloudinaryUrl(data.coverUrl) : null;
  const id = crypto.randomUUID();
  const track = {
    id,
    slug: makeSlug(title, id),
    title,
    description: safeText(data.description, 2000),
    genre: safeText(data.genre || 'Rap', 50),
    tags: [],
    playCount: 0,
    likeCount: 0,
    commentCount: 0,
    ratingCount: 0,
    ratingAvg: 0,
    artist: {
      userId: Number(user.id),
      stageName: safeText(user.artistStageName || user.displayName || user.handle, 100),
      slug: user.artistSlug || null,
      handle: user.handle,
    },
    audioUrl,
    audioDuration: null,
    coverUrl,
    audioPublicId: safeText(data.audioPublicId, 240),
    coverPublicId: safeText(data.coverPublicId, 240),
    status: 'published',
    visibility: 'public',
    createdAt: new Date().toISOString(),
  };
  await persistTrack(track);
  return track;
}

export async function deleteCloudinaryTrack(trackId, user) {
  const track = await getCloudinaryTrack(trackId).catch((err) => { if (err.statusCode === 404) return null; throw err; });
  if (!track) throw new NotFoundError('التراك غير موجود');
  const isOwner = track.artist?.userId != null && Number(track.artist.userId) === Number(user?.id);
  if (!isOwner && !isStaff(user)) throw new ForbiddenError('لا تملك صلاحية حذف هذا التراك');

  setupCloudinary();
  const jobs = [cloudinary.api.destroy_asset(`${folder}/${track.id}.json`, { resource_type: 'raw' }).catch(() => {})];
  if (track.audioPublicId) jobs.push(cloudinary.uploader.destroy(track.audioPublicId, { resource_type: 'video' }).catch(() => {}));
  if (track.coverPublicId) jobs.push(cloudinary.uploader.destroy(track.coverPublicId, { resource_type: 'image' }).catch(() => {}));
  await Promise.all(jobs);
  return track;
}

export function isCloudinaryTracksEnabled() { return configured(); }
