import getDb from '../db/index.js';
import { makeUniqueSlug } from '../lib/slug.js';
import { sanitizeText } from '../lib/security.js';
import { ValidationError } from '../lib/errors.js';

export function getVideoBySlugOrId(idOrSlug, currentUserId = null) {
  const db = getDb();
  let row = null;
  if (/^\d+$/.test(String(idOrSlug))) {
    row = db.prepare(`SELECT * FROM videos WHERE id = ?`).get(Number(idOrSlug));
  } else {
    row = db.prepare(`SELECT * FROM videos WHERE slug = ?`).get(String(idOrSlug));
  }
  if (!row) return null;
  return getVideoFull(row.id, currentUserId);
}

export function getVideoFull(videoId, currentUserId = null) {
  const db = getDb();
  const row = db.prepare(`
    SELECT v.*,
           ap.stage_name, ap.slug as artist_slug, ap.user_id as artist_user_id,
           mv.path as video_path, mv.mime as video_mime,
           mt.path as thumb_path,
           tr.title as track_title, tr.slug as track_slug
    FROM videos v
    JOIN artist_profiles ap ON v.artist_id = ap.user_id
    LEFT JOIN media mv ON v.video_media_id = mv.id
    LEFT JOIN media mt ON v.thumb_media_id = mt.id
    LEFT JOIN tracks tr ON v.track_id = tr.id
    WHERE v.id = ?
  `).get(videoId);

  if (!row) return null;

  let isLiked = false;
  if (currentUserId) {
    const l = db.prepare(`SELECT 1 FROM likes WHERE target_type = 'video' AND target_id = ? AND user_id = ?`).get(videoId, currentUserId);
    isLiked = Boolean(l);
  }

  return formatVideo(row, { isLiked });
}

export function listVideos(options = {}) {
  const db = getDb();
  const limit = Math.min(options.limit || 24, 100);
  const offset = options.offset || 0;
  const kind = options.kind || null; // music_video | promo | advert
  const artistId = options.artistId ? Number(options.artistId) : null;
  const search = options.search ? `%${options.search.trim()}%` : null;

  let query = `
    SELECT v.*,
           ap.stage_name, ap.slug as artist_slug,
           mv.path as video_path,
           mt.path as thumb_path
    FROM videos v
    JOIN artist_profiles ap ON v.artist_id = ap.user_id
    LEFT JOIN media mv ON v.video_media_id = mv.id
    LEFT JOIN media mt ON v.thumb_media_id = mt.id
    WHERE v.status = 'published' AND v.visibility = 'public'
  `;
  const params = [];

  if (kind) {
    query += ` AND v.kind = ?`;
    params.push(kind);
  }
  if (artistId) {
    query += ` AND v.artist_id = ?`;
    params.push(artistId);
  }
  if (search) {
    query += ` AND (v.title LIKE ? OR v.description LIKE ? OR ap.stage_name LIKE ?)`;
    params.push(search, search, search);
  }

  query += ` ORDER BY v.created_at DESC LIMIT ? OFFSET ?`;
  params.push(limit, offset);

  const rows = db.prepare(query).all(...params);
  return rows.map(r => formatVideo(r));
}

export function createVideo(userId, data) {
  const db = getDb();
  const title = sanitizeText(data.title, 140);
  if (!title) throw new ValidationError('عنوان الفيديو مطلوب');

  const videoMediaId = data.videoMediaId ? Number(data.videoMediaId) : null;
  const externalUrl = sanitizeText(data.externalUrl || data.youtubeUrl || '', 300);

  if (!videoMediaId && !externalUrl) {
    throw new ValidationError('يرجى إما رفع فيديو أو إدخال رابط فيديو خارجي (مثل YouTube)');
  }
  if (videoMediaId && !db.prepare(`SELECT id FROM media WHERE id = ? AND kind = 'video' AND owner_id = ?`).get(videoMediaId, userId)) {
    throw new ValidationError('ملف الفيديو غير موجود أو لا تملك صلاحية استخدامه');
  }

  const thumbMediaId = data.thumbMediaId ? Number(data.thumbMediaId) : null;
  if (thumbMediaId && !db.prepare(`SELECT id FROM media WHERE id = ? AND kind = 'image' AND owner_id = ?`).get(thumbMediaId, userId)) {
    throw new ValidationError('الصورة المصغرة غير موجودة أو لا تملك صلاحية استخدامها');
  }
  const trackId = data.trackId ? Number(data.trackId) : null;
  const kind = ['music_video', 'promo', 'advert', 'live', 'lyric'].includes(data.kind) ? data.kind : 'music_video';
  const description = sanitizeText(data.description || '', 2000);

  const slug = makeUniqueSlug(db, 'videos', title);

  let videoId = null;
  const tx = db.transaction(() => {
    // التأكد من وجود بروفايل فنان
    let artistProfile = db.prepare(`SELECT id FROM artist_profiles WHERE user_id = ?`).get(userId);
    if (!artistProfile) {
      const u = db.prepare(`SELECT display_name FROM users WHERE id = ?`).get(userId);
      const s = makeUniqueSlug(db, 'artist_profiles', u.display_name);
      db.prepare(`INSERT INTO artist_profiles (user_id, stage_name, slug) VALUES (?, ?, ?)`).run(userId, u.display_name, s);
      db.prepare(`UPDATE users SET is_artist = 1 WHERE id = ?`).run(userId);
    }

    const res = db.prepare(`
      INSERT INTO videos (
        artist_id, track_id, title, slug, description, kind,
        video_media_id, external_url, thumb_media_id, status, visibility, created_by
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'published', 'public', ?)
    `).run(userId, trackId, title, slug, description, kind, videoMediaId, externalUrl, thumbMediaId, userId);

    videoId = res.lastInsertRowid;
  });

  tx();
  return getVideoFull(videoId, userId);
}

export function incrementVideoViews(videoId) {
  const db = getDb();
  db.prepare(`UPDATE videos SET views = views + 1 WHERE id = ?`).run(videoId);
}

export function formatVideo(r, extra = {}) {
  if (!r) return null;
  return {
    id: r.id,
    title: r.title,
    slug: r.slug,
    description: r.description,
    kind: r.kind || 'music_video',
    views: r.views || 0,
    likeCount: r.like_count || 0,
    commentCount: r.comment_count || 0,
    videoUrl: r.video_path ? '/uploads/' + r.video_path : null,
    externalUrl: r.external_url || null,
    thumbUrl: r.thumb_path ? '/uploads/' + r.thumb_path : null,
    artist: {
      userId: r.artist_id || r.artist_user_id,
      stageName: r.stage_name,
      slug: r.artist_slug,
    },
    track: r.track_id ? { id: r.track_id, title: r.track_title, slug: r.track_slug } : null,
    createdAt: r.created_at,
    isLiked: Boolean(extra.isLiked),
  };
}
