import getDb from '../db/index.js';
import { generateToken, hashToken, safeCompare } from './security.js';
import config from '../config.js';
import crypto from 'node:crypto';

function signStateless(value) {
  return crypto.createHmac('sha256', config.secret).update(value).digest('hex');
}

function makeStatelessSession(userId, csrfToken, expiresAt) {
  const payload = Buffer.from(JSON.stringify({
    userId,
    csrfToken,
    expiresAt: new Date(expiresAt).getTime(),
  })).toString('base64url');
  return `${payload}.${signStateless(payload)}`;
}

function readStatelessSession(rawToken) {
  const [payload, signature] = String(rawToken || '').split('.');
  if (!payload || !signature || !safeCompare(signature, signStateless(payload))) return null;
  try {
    const data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    if (!data.userId || !data.csrfToken || Number(data.expiresAt) <= Date.now()) return null;
    return data;
  } catch { return null; }
}

export function createSession(userId, reqOptions = {}) {
  const rawToken = generateToken(32);
  const csrfToken = generateToken(24);

  const days = reqOptions.remember ? config.session.rememberDays : config.session.ttlDays;
  const expiresAt = new Date(Date.now() + days * 24 * 60 * 60 * 1000).toISOString();

  if (process.env.VERCEL) {
    return { rawToken: makeStatelessSession(userId, csrfToken, expiresAt), csrfToken, expiresAt };
  }

  const db = getDb();
  const sessionHash = hashToken(rawToken);
  db.prepare(`
    INSERT INTO sessions (id, user_id, ip, user_agent, csrf_token, expires_at)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(sessionHash, userId, reqOptions.ip || null, reqOptions.userAgent || null, csrfToken, expiresAt);

  return { rawToken, csrfToken, expiresAt };
}

export function validateSession(rawToken) {
  if (!rawToken) return null;
  const db = getDb();

  if (process.env.VERCEL) {
    const session = readStatelessSession(rawToken);
    if (!session) return null;
    const row = db.prepare(`
      SELECT u.id as u_id, u.handle, u.display_name, u.email, u.phone, u.role_id,
             u.status, u.is_artist, u.avatar_media_id, u.cover_media_id, u.bio, u.city, u.country,
             u.social_youtube, u.social_facebook, u.social_instagram, u.social_anghami,
             u.social_tiktok, u.social_spotify, u.social_website,
             r.key as role_key, r.name_ar as role_name_ar, r.level as role_level,
             m.path as avatar_path, cm.path as cover_path,
             ap.id as artist_profile_id, ap.stage_name, ap.slug as artist_slug
      FROM users u
      JOIN roles r ON u.role_id = r.id
      LEFT JOIN media m ON u.avatar_media_id = m.id
      LEFT JOIN media cm ON u.cover_media_id = cm.id
      LEFT JOIN artist_profiles ap ON u.id = ap.user_id
      WHERE u.id = ? AND u.status = 'active'
    `).get(session.userId);
    if (!row) return null;
    return { sessionId: null, csrfToken: session.csrfToken, user: formatSessionUser(row) };
  }

  const sessionHash = hashToken(rawToken);

  const row = db.prepare(`
    SELECT s.id, s.user_id, s.csrf_token, s.expires_at, s.last_seen_at,
           u.id as u_id, u.handle, u.display_name, u.email, u.phone, u.role_id,
           u.status, u.is_artist, u.avatar_media_id, u.cover_media_id, u.bio, u.city, u.country,
           u.social_youtube, u.social_facebook, u.social_instagram, u.social_anghami,
           u.social_tiktok, u.social_spotify, u.social_website,
           r.key as role_key, r.name_ar as role_name_ar, r.level as role_level,
           m.path as avatar_path,
           cm.path as cover_path,
           ap.id as artist_profile_id, ap.stage_name, ap.slug as artist_slug
    FROM sessions s
    JOIN users u ON s.user_id = u.id
    JOIN roles r ON u.role_id = r.id
    LEFT JOIN media m ON u.avatar_media_id = m.id
    LEFT JOIN media cm ON u.cover_media_id = cm.id
    LEFT JOIN artist_profiles ap ON u.id = ap.user_id
    WHERE s.id = ? AND s.expires_at > datetime('now') AND u.status = 'active'
  `).get(sessionHash);

  if (!row) return null;

  // تحديث آخر تواجد كل 5 دقائق على الأكثر
  const lastSeen = new Date(row.last_seen_at).getTime();
  if (Date.now() - lastSeen > 5 * 60 * 1000) {
    db.prepare(`UPDATE sessions SET last_seen_at = datetime('now') WHERE id = ?`).run(row.id);
  }

  return { sessionId: row.id, csrfToken: row.csrf_token, user: formatSessionUser(row) };
}

function formatSessionUser(row) {
  return {
      id: row.u_id,
      handle: row.handle,
      displayName: row.display_name,
      email: row.email,
      phone: row.phone,
      bio: row.bio || null,
      city: row.city || null,
      country: row.country || null,
      roleId: row.role_id,
      roleKey: row.role_key,
      roleNameAr: row.role_name_ar,
      roleLevel: row.role_level,
      status: row.status,
      isArtist: Boolean(row.is_artist),
      avatarUrl: row.avatar_path ? '/uploads/' + row.avatar_path : null,
      coverUrl: row.cover_path ? '/uploads/' + row.cover_path : null,
      socialYoutube: row.social_youtube || null,
      socialFacebook: row.social_facebook || null,
      socialInstagram: row.social_instagram || null,
      socialAnghami: row.social_anghami || null,
      socialTiktok: row.social_tiktok || null,
      socialSpotify: row.social_spotify || null,
      socialWebsite: row.social_website || null,
      artistProfileId: row.artist_profile_id || null,
      artistStageName: row.stage_name || null,
      artistSlug: row.artist_slug || null,
  };
}

export function destroySession(rawToken) {
  if (!rawToken) return;
  const db = getDb();
  const sessionHash = hashToken(rawToken);
  db.prepare(`DELETE FROM sessions WHERE id = ?`).run(sessionHash);
}

export function destroyAllUserSessions(userId) {
  const db = getDb();
  db.prepare(`DELETE FROM sessions WHERE user_id = ?`).run(userId);
}

export function cleanupExpiredSessions() {
  const db = getDb();
  db.prepare(`DELETE FROM sessions WHERE expires_at <= datetime('now')`).run();
}
