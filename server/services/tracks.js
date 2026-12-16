import getDb from '../db/index.js';
import { makeUniqueSlug } from '../lib/slug.js';
import { sanitizeText } from '../lib/security.js';
import { NotFoundError, ForbiddenError, ValidationError } from '../lib/errors.js';

export function getTrackBySlugOrId(identifier) {
  const db = getDb();
  let row = null;
  if (/^\d+$/.test(String(identifier))) {
    row = db.prepare(`SELECT * FROM tracks WHERE id = ?`).get(Number(identifier));
  } else {
    row = db.prepare(`SELECT * FROM tracks WHERE slug = ?`).get(String(identifier));
  }
  if (!row) return null;
  return getTrackFullDetails(row.id);
}

export function getTrackFullDetails(trackId, currentUserId = null) {
  const db = getDb();
  const track = db.prepare(`SELECT * FROM tracks WHERE id = ? OR slug = ?`).get(trackId, String(trackId));
  if (!track) return null;

  const artist = db.prepare(`
    SELECT ap.*, u.handle as artist_handle
    FROM artist_profiles ap
    JOIN users u ON u.id = ap.user_id
    WHERE ap.user_id = ?
  `).get(track.artist_id);
  const audio = db.prepare(`SELECT * FROM media WHERE id = ?`).get(track.audio_media_id);
  const cover = track.cover_media_id ? db.prepare(`SELECT * FROM media WHERE id = ?`).get(track.cover_media_id) : null;
  const row = {
    ...track,
    stage_name: artist?.stage_name || 'فنان Rap Zone',
    slug: track.slug,
    artist_slug: artist?.slug || null,
    artist_user_id: track.artist_id,
    artist_handle: artist?.artist_handle || 'member',
    audio_path: audio?.path || null,
    audio_mime: audio?.mime || null,
    audio_bytes: audio?.bytes || null,
    audio_duration: audio?.duration || null,
    cover_path: cover?.path || null,
  };

  let isLiked = false;
  let isBookmarked = false;
  let userRating = null;

  if (currentUserId) {
    const likeRow = db.prepare(`SELECT 1 FROM likes WHERE target_type = 'track' AND target_id = ? AND user_id = ?`).get(trackId, currentUserId);
    isLiked = Boolean(likeRow);

    const markRow = db.prepare(`SELECT 1 FROM bookmarks WHERE media_type = 'track' AND media_id = ? AND user_id = ?`).get(trackId, currentUserId);
    isBookmarked = Boolean(markRow);

    const rateRow = db.prepare(`SELECT stars, words, beat, flow, review FROM ratings WHERE target_type = 'track' AND target_id = ? AND user_id = ?`).get(trackId, currentUserId);
    if (rateRow) userRating = rateRow;
  }

  return formatTrack(row, { isLiked, isBookmarked, userRating });
}

export function listTracks(options = {}) {
  const db = getDb();
  const limit = Math.min(options.limit || 24, 100);
  const offset = options.offset || 0;
  const sort = options.sort || 'newest'; // newest | top_plays | top_rated | trending
  const artistId = options.artistId ? Number(options.artistId) : null;
  const search = options.search ? `%${options.search.trim()}%` : null;
  const genre = options.genre || null;

  let query = `
    SELECT t.*,
           ap.stage_name, ap.slug as artist_slug, ap.user_id as artist_user_id,
           u.handle as artist_handle,
           ma.path as audio_path, ma.duration as audio_duration,
           mc.path as cover_path
    FROM tracks t
    JOIN artist_profiles ap ON t.artist_id = ap.user_id
    JOIN users u ON ap.user_id = u.id
    JOIN media ma ON t.audio_media_id = ma.id
    LEFT JOIN media mc ON t.cover_media_id = mc.id
    WHERE t.status = 'published' AND t.visibility = 'public'
  `;
  const params = [];

  if (artistId) {
    query += ` AND t.artist_id = ?`;
    params.push(artistId);
  }
  if (genre) {
    query += ` AND t.genre = ?`;
    params.push(genre);
  }
  if (search) {
    query += ` AND (t.title LIKE ? OR t.description LIKE ? OR ap.stage_name LIKE ?)`;
    params.push(search, search, search);
  }

  if (sort === 'top_plays') {
    query += ` ORDER BY t.play_count DESC, t.created_at DESC`;
  } else if (sort === 'top_rated') {
    query += ` ORDER BY t.rating_avg DESC, t.rating_count DESC, t.created_at DESC`;
  } else if (sort === 'trending') {
    query += ` ORDER BY (t.play_count * 2 + t.rating_count * 5 + t.comment_count * 3) DESC, t.created_at DESC`;
  } else {
    query += ` ORDER BY t.created_at DESC`;
  }

  query += ` LIMIT ? OFFSET ?`;
  params.push(limit, offset);

  const rows = db.prepare(query).all(...params);
  return rows.map(r => formatTrack(r));
}

export function createTrack(userId, data) {
  const db = getDb();
  const title = sanitizeText(data.title, 120);
  if (!title) throw new ValidationError('عنوان التراك مطلوب');
  if (!data.audioMediaId) throw new ValidationError('يجب اختيار ملف صوتي للتراك');

  // التأكد من أن الملف موجود وصوتي
  const audioMedia = db.prepare(`SELECT * FROM media WHERE id = ? AND kind = 'audio' AND owner_id = ?`).get(data.audioMediaId, userId);
  if (!audioMedia) throw new ValidationError('الملف الصوتي المرفوع غير موجود أو غير صالح');

  let coverMediaId = data.coverMediaId ? Number(data.coverMediaId) : null;
  if (coverMediaId) {
    const coverMedia = db.prepare(`SELECT id FROM media WHERE id = ? AND kind = 'image' AND owner_id = ?`).get(coverMediaId, userId);
    if (!coverMedia) coverMediaId = null;
  }

  const slug = makeUniqueSlug(db, 'tracks', title);
  const description = sanitizeText(data.description || '', 2000);
  const genre = sanitizeText(data.genre || 'Rap', 50);
  const tags = sanitizeText(data.tags || '', 200);

  let trackId = null;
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
      INSERT INTO tracks (
        artist_id, title, slug, description, audio_media_id, cover_media_id,
        genre, tags, status, visibility, created_by
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'published', 'public', ?)
    `).run(userId, title, slug, description, data.audioMediaId, coverMediaId, genre, tags, userId);

    trackId = res.lastInsertRowid;
  });

  tx();
  return getTrackFullDetails(trackId, userId);
}

export function registerTrackPlay(trackId, userId = null, sessionKey = null, ip = null) {
  const db = getDb();

  // منع تكرار المحتسب في وقت قصير لنفس البصمة
  const recent = db.prepare(`
    SELECT id FROM track_plays
    WHERE track_id = ? AND (session_key = ? OR ip = ?)
      AND created_at > datetime('now', '-3 minutes')
  `).get(trackId, sessionKey, ip);

  if (!recent) {
    const tx = db.transaction(() => {
      db.prepare(`
        INSERT INTO track_plays (track_id, user_id, session_key, ip)
        VALUES (?, ?, ?, ?)
      `).run(trackId, userId, sessionKey, ip);

      db.prepare(`UPDATE tracks SET play_count = play_count + 1 WHERE id = ?`).run(trackId);

      // تحديث عدّاد الفنان
      const tr = db.prepare(`SELECT artist_id FROM tracks WHERE id = ?`).get(trackId);
      if (tr) {
        db.prepare(`UPDATE artist_profiles SET total_plays = total_plays + 1 WHERE user_id = ?`).run(tr.artist_id);
      }
    });
    tx();
  }

  const row = db.prepare(`SELECT play_count FROM tracks WHERE id = ?`).get(trackId);
  return { playCount: row ? row.play_count : 0 };
}

export function formatTrack(r, extra = {}) {
  if (!r) return null;
  return {
    id: r.id,
    title: r.title,
    slug: r.slug,
    description: r.description,
    genre: r.genre || 'Rap',
    tags: r.tags ? r.tags.split(',').map(s => s.trim()) : [],
    playCount: r.play_count || 0,
    likeCount: r.like_count || 0,
    commentCount: r.comment_count || 0,
    ratingCount: r.rating_count || 0,
    ratingAvg: r.rating_avg ? Number(r.rating_avg.toFixed(1)) : 0,
    artist: {
      userId: r.artist_id || r.artist_user_id,
      stageName: r.stage_name,
      slug: r.artist_slug,
      handle: r.artist_handle,
    },
    audioUrl: r.audio_path ? (/^https?:\/\//i.test(r.audio_path) ? r.audio_path : '/uploads/' + r.audio_path) : null,
    audioDuration: r.audio_duration || null,
    coverUrl: r.cover_path ? (/^https?:\/\//i.test(r.cover_path) ? r.cover_path : '/uploads/' + r.cover_path) : null,
    audioMediaId: r.audio_media_id,
    coverMediaId: r.cover_media_id,
    status: r.status,
    createdAt: r.created_at,
    isLiked: Boolean(extra.isLiked),
    isBookmarked: Boolean(extra.isBookmarked),
    userRating: extra.userRating || null,
  };
}
