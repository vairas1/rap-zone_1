import getDb from '../db/index.js';
import { formatTrack } from './tracks.js';
import { formatArtist } from './artists.js';
import { formatVideo } from './videos.js';

export function searchAll(queryStr, limit = 12) {
  if (!queryStr || queryStr.trim().length < 2) {
    return { users: [], artists: [], tracks: [], videos: [], posts: [] };
  }

  const db = getDb();
  const q = `%${queryStr.trim()}%`;

  const users = db.prepare(`
    SELECT u.id, u.handle, u.display_name, u.is_artist, m.path AS avatar_path,
           ap.stage_name, ap.slug AS artist_slug
    FROM users u
    LEFT JOIN media m ON u.avatar_media_id = m.id
    LEFT JOIN artist_profiles ap ON ap.user_id = u.id
    WHERE u.status = 'active'
      AND (u.handle LIKE ? OR u.display_name LIKE ? OR ap.stage_name LIKE ?)
    ORDER BY u.display_name COLLATE NOCASE LIMIT ?
  `).all(q, q, q, limit).map((u) => ({
    id: u.id, handle: u.handle, displayName: u.display_name,
    isArtist: Boolean(u.is_artist), avatarUrl: u.avatar_path ? '/uploads/' + u.avatar_path : null,
    artistStageName: u.stage_name || null, artistSlug: u.artist_slug || null,
    profileUrl: u.artist_slug ? `/artist.html?slug=${encodeURIComponent(u.artist_slug)}` : `/profile.html?handle=${encodeURIComponent(u.handle)}`
  }));

  // البحث في الفنانين
  const artists = db.prepare(`
    SELECT ap.*, u.handle, mc.path as cover_path, ma.path as avatar_path
    FROM artist_profiles ap
    JOIN users u ON ap.user_id = u.id
    LEFT JOIN media mc ON ap.cover_media_id = mc.id
    LEFT JOIN media ma ON ap.avatar_media_id = ma.id
    WHERE u.status = 'active' AND (ap.stage_name LIKE ? OR ap.about LIKE ? OR u.handle LIKE ?)
    LIMIT ?
  `).all(q, q, q, limit).map(formatArtist);

  // البحث في التراكات
  const tracks = db.prepare(`
    SELECT t.*, ap.stage_name, ap.slug as artist_slug, ap.user_id as artist_user_id, u.handle as artist_handle,
           ma.path as audio_path, ma.duration as audio_duration, mc.path as cover_path
    FROM tracks t
    JOIN artist_profiles ap ON t.artist_id = ap.user_id
    JOIN users u ON ap.user_id = u.id
    JOIN media ma ON t.audio_media_id = ma.id
    LEFT JOIN media mc ON t.cover_media_id = mc.id
    WHERE t.status = 'published' AND t.visibility = 'public'
      AND (t.title LIKE ? OR t.description LIKE ? OR t.genre LIKE ? OR ap.stage_name LIKE ?)
    LIMIT ?
  `).all(q, q, q, q, limit).map(r => formatTrack(r));

  // البحث في الفيديوهات
  const videos = db.prepare(`
    SELECT v.*, ap.stage_name, ap.slug as artist_slug, mv.path as video_path, mt.path as thumb_path
    FROM videos v
    JOIN artist_profiles ap ON v.artist_id = ap.user_id
    LEFT JOIN media mv ON v.video_media_id = mv.id
    LEFT JOIN media mt ON v.thumb_media_id = mt.id
    WHERE v.status = 'published' AND v.visibility = 'public'
      AND (v.title LIKE ? OR v.description LIKE ? OR ap.stage_name LIKE ?)
    LIMIT ?
  `).all(q, q, q, limit).map(r => formatVideo(r));

  return { users, artists, tracks, videos };
}
