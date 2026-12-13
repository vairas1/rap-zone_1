import getDb from '../db/index.js';
import { makeUniqueSlug } from '../lib/slug.js';
import { sanitizeText } from '../lib/security.js';
import { NotFoundError, ForbiddenError, ValidationError } from '../lib/errors.js';

export function getArtistBySlug(slug) {
  const db = getDb();
  const row = db.prepare(`
    SELECT ap.*,
           u.handle, u.display_name as user_display_name, u.email as user_email,
           u.status as user_status, u.role_id, u.created_at as user_created_at,
           mc.path as cover_path, ma.path as avatar_path
    FROM artist_profiles ap
    JOIN users u ON ap.user_id = u.id
    LEFT JOIN media mc ON ap.cover_media_id = mc.id
    LEFT JOIN media ma ON ap.avatar_media_id = ma.id
    WHERE ap.slug = ? OR u.handle = ?
  `).get(slug, slug);

  if (!row) return null;
  return formatArtist(row);
}

export function getArtistByUserId(userId) {
  const db = getDb();
  const row = db.prepare(`
    SELECT ap.*,
           u.handle, u.display_name as user_display_name, u.email as user_email,
           u.status as user_status, u.role_id, u.created_at as user_created_at,
           mc.path as cover_path, ma.path as avatar_path
    FROM artist_profiles ap
    JOIN users u ON ap.user_id = u.id
    LEFT JOIN media mc ON ap.cover_media_id = mc.id
    LEFT JOIN media ma ON ap.avatar_media_id = ma.id
    WHERE ap.user_id = ?
  `).get(userId);

  if (!row) return null;
  return formatArtist(row);
}

export function listArtists(options = {}) {
  const db = getDb();
  const limit = Math.min(options.limit || 24, 100);
  const offset = options.offset || 0;
  const featuredOnly = Boolean(options.featured);
  const search = options.search ? `%${options.search.trim()}%` : null;

  let query = `
    SELECT ap.*,
           u.handle, u.display_name as user_display_name,
           mc.path as cover_path, ma.path as avatar_path,
           (SELECT COUNT(*) FROM tracks t WHERE t.artist_id = ap.user_id AND t.status = 'published') as track_count,
           (SELECT COUNT(*) FROM videos v WHERE v.artist_id = ap.user_id AND v.status = 'published') as video_count
    FROM artist_profiles ap
    JOIN users u ON ap.user_id = u.id
    LEFT JOIN media mc ON ap.cover_media_id = mc.id
    LEFT JOIN media ma ON ap.avatar_media_id = ma.id
    WHERE u.status = 'active'
  `;
  const params = [];

  if (featuredOnly) {
    query += ` AND ap.featured = 1`;
  }
  if (search) {
    query += ` AND (ap.stage_name LIKE ? OR ap.about LIKE ? OR u.handle LIKE ?)`;
    params.push(search, search, search);
  }

  query += ` ORDER BY ap.featured DESC, ap.total_plays DESC, ap.follower_count DESC, ap.id DESC LIMIT ? OFFSET ?`;
  params.push(limit, offset);

  const rows = db.prepare(query).all(...params);
  return rows.map(formatArtist);
}

export function updateArtistProfile(userId, data) {
  const db = getDb();
  const current = getArtistByUserId(userId);
  
  // إن لم يكن لديه بروفايل فنان، أنشئ واحداً له وترقيته
  let profileId = current ? current.id : null;

  const stageName = sanitizeText(data.stageName || data.stage_name || (current ? current.stageName : 'فنان'), 80);
  const tagline = sanitizeText(data.tagline || '', 200);
  const about = sanitizeText(data.about || data.description || '', 4000);
  const city = sanitizeText(data.city || '', 60);
  const country = sanitizeText(data.country || '', 60);
  const genres = sanitizeText(data.genres || '', 200);
  const phone = sanitizeText(data.phone || '', 30);

  const socialFacebook = sanitizeText(data.socialFacebook || data.facebook || '', 250);
  const socialYoutube = sanitizeText(data.socialYoutube || data.youtube || '', 250);
  const socialInstagram = sanitizeText(data.socialInstagram || data.instagram || '', 250);
  const socialTiktok = sanitizeText(data.socialTiktok || data.tiktok || '', 250);
  const socialSpotify = sanitizeText(data.socialSpotify || data.spotify || '', 250);
  const socialAnghami = sanitizeText(data.socialAnghami || data.anghami || '', 250);
  const socialWhatsapp = sanitizeText(data.socialWhatsapp || data.whatsapp || '', 250);

  const coverMediaId = data.coverMediaId || (current ? current.coverMediaId : null);
  const avatarMediaId = data.avatarMediaId || (current ? current.avatarMediaId : null);

  const tx = db.transaction(() => {
    // ترقية دور المستخدم إن لم يكن فنانًا
    db.prepare(`UPDATE users SET is_artist = 1 WHERE id = ?`).run(userId);

    if (current) {
      db.prepare(`
        UPDATE artist_profiles SET
          stage_name = ?, tagline = ?, about = ?, city = ?, country = ?, genres = ?, phone = ?,
          social_facebook = ?, social_youtube = ?, social_instagram = ?, social_tiktok = ?,
          social_spotify = ?, social_anghami = ?, social_whatsapp = ?,
          cover_media_id = coalesce(?, cover_media_id),
          avatar_media_id = coalesce(?, avatar_media_id),
          updated_at = datetime('now')
        WHERE id = ?
      `).run(
        stageName, tagline, about, city, country, genres, phone,
        socialFacebook, socialYoutube, socialInstagram, socialTiktok,
        socialSpotify, socialAnghami, socialWhatsapp,
        coverMediaId, avatarMediaId, current.id
      );
    } else {
      const slug = makeUniqueSlug(db, 'artist_profiles', stageName);
      const res = db.prepare(`
        INSERT INTO artist_profiles (
          user_id, stage_name, slug, tagline, about, city, country, genres, phone,
          social_facebook, social_youtube, social_instagram, social_tiktok,
          social_spotify, social_anghami, social_whatsapp,
          cover_media_id, avatar_media_id
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        userId, stageName, slug, tagline, about, city, country, genres, phone,
        socialFacebook, socialYoutube, socialInstagram, socialTiktok,
        socialSpotify, socialAnghami, socialWhatsapp,
        coverMediaId, avatarMediaId
      );
      profileId = res.lastInsertRowid;
    }

    if (avatarMediaId) {
      db.prepare(`UPDATE users SET avatar_media_id = ? WHERE id = ?`).run(avatarMediaId, userId);
    }
  });

  tx();
  return getArtistByUserId(userId);
}

export function toggleFollowArtist(followerId, targetUserId) {
  if (followerId === targetUserId) throw new ValidationError('لا يمكنك متابعة نفسك');
  const db = getDb();

  const existing = db.prepare(`
    SELECT id FROM follows WHERE follower_id = ? AND target_id = ?
  `).get(followerId, targetUserId);

  let following = false;
  const tx = db.transaction(() => {
    if (existing) {
      db.prepare(`DELETE FROM follows WHERE id = ?`).run(existing.id);
      db.prepare(`UPDATE artist_profiles SET follower_count = max(0, follower_count - 1) WHERE user_id = ?`).run(targetUserId);
      following = false;
    } else {
      db.prepare(`INSERT INTO follows (follower_id, target_id) VALUES (?, ?)`).run(followerId, targetUserId);
      db.prepare(`UPDATE artist_profiles SET follower_count = follower_count + 1 WHERE user_id = ?`).run(targetUserId);
      following = true;
    }
  });

  tx();
  return { following };
}

export function formatArtist(r) {
  if (!r) return null;
  return {
    id: r.id,
    userId: r.user_id,
    handle: r.handle,
    stageName: r.stage_name,
    slug: r.slug,
    realName: r.real_name,
    tagline: r.tagline,
    about: r.about,
    city: r.city,
    country: r.country,
    genres: r.genres ? r.genres.split(',').map(s => s.trim()) : [],
    phone: r.phone,
    verified: Boolean(r.verified),
    featured: Boolean(r.featured),
    totalPlays: r.total_plays || 0,
    followerCount: r.follower_count || 0,
    ratingCount: r.rating_count || 0,
    ratingAvg: r.rating_avg ? Number(r.rating_avg.toFixed(1)) : 0,
    trackCount: r.track_count || 0,
    videoCount: r.video_count || 0,
    coverUrl: r.cover_path ? '/uploads/' + r.cover_path : null,
    avatarUrl: r.avatar_path ? '/uploads/' + r.avatar_path : null,
    coverMediaId: r.cover_media_id,
    avatarMediaId: r.avatar_media_id,
    socials: {
      facebook: r.social_facebook || null,
      youtube: r.social_youtube || null,
      instagram: r.social_instagram || null,
      tiktok: r.social_tiktok || null,
      spotify: r.social_spotify || null,
      anghami: r.social_anghami || null,
      whatsapp: r.social_whatsapp || null,
      telegram: r.social_telegram || null,
      x: r.social_x || null,
      website: r.social_website || null,
    },
    createdAt: r.created_at,
  };
}
