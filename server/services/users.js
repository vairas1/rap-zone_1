import getDb from '../db/index.js';
import { hashPassword, verifyPassword, normalizeEmail, normalizePhone, normalizeHandle, sanitizeText } from '../lib/security.js';
import { createSession } from '../lib/sessions.js';
import { makeUniqueSlug } from '../lib/slug.js';
import { ValidationError, AppError, ConflictError } from '../lib/errors.js';

export function findUserById(id) {
  const db = getDb();
  const row = db.prepare(`
    SELECT u.*, r.key as role_key, r.name_ar as role_name_ar, r.level as role_level,
           m.path as avatar_path,
           cm.path as cover_path,
           ap.id as artist_profile_id, ap.stage_name, ap.slug as artist_slug
    FROM users u
    JOIN roles r ON u.role_id = r.id
    LEFT JOIN media m ON u.avatar_media_id = m.id
    LEFT JOIN media cm ON u.cover_media_id = cm.id
    LEFT JOIN artist_profiles ap ON u.id = ap.user_id
    WHERE u.id = ?
  `).get(id);

  if (!row) return null;
  return formatUserRow(row);
}

export function findUserByIdentifier(identifier) {
  const db = getDb();
  const clean = String(identifier).trim();
  const emailCandidate = normalizeEmail(clean);
  const phoneCandidate = normalizePhone(clean);
  const handleCandidate = normalizeHandle(clean);

  const row = db.prepare(`
    SELECT u.*, r.key as role_key, r.name_ar as role_name_ar, r.level as role_level,
           m.path as avatar_path,
           cm.path as cover_path,
           ap.id as artist_profile_id, ap.stage_name, ap.slug as artist_slug
    FROM users u
    JOIN roles r ON u.role_id = r.id
    LEFT JOIN media m ON u.avatar_media_id = m.id
    LEFT JOIN media cm ON u.cover_media_id = cm.id
    LEFT JOIN artist_profiles ap ON u.id = ap.user_id
    WHERE u.email = ? OR u.phone = ? OR u.handle = ?
  `).get(emailCandidate, phoneCandidate, handleCandidate || clean.toLowerCase());

  if (!row) return null;
  return formatUserRow(row);
}

export async function registerUser(input, reqContext = {}) {
  const db = getDb();

  const email = normalizeEmail(input.email);
  const phone = normalizePhone(input.phone);
  const rawHandle = input.handle || (email ? email.split('@')[0] : 'user_' + Date.now().toString(36));
  const handle = normalizeHandle(rawHandle);
  const displayName = sanitizeText(input.displayName || input.display_name || handle, 60);
  const password = input.password;
  const isArtistRequested = Boolean(input.isArtist || input.is_artist);
  const discoveredVia = input.discoveredVia || input.discovered_via || null;
  const discoveredOther = sanitizeText(input.discoveredOther || input.discovered_other || '', 100);

  if (!email && !phone) {
    throw new ValidationError('يجب توفير إما البريد الإلكتروني أو رقم الهاتف للتسجيل');
  }
  if (!password || password.length < 6) {
    throw new ValidationError('كلمة المرور يجب أن لا تقل عن 6 خانات');
  }
  if (!handle || handle.length < 3) {
    throw new ValidationError('اسم المستخدم غير صالح (يجب أن يحتوي على 3 حروف على الأقل)');
  }

  // فحص التكرار
  if (email) {
    const exists = db.prepare(`SELECT id FROM users WHERE email = ?`).get(email);
    if (exists) throw new ConflictError('البريد الإلكتروني مُسجل بالفعل');
  }
  if (phone) {
    const exists = db.prepare(`SELECT id FROM users WHERE phone = ?`).get(phone);
    if (exists) throw new ConflictError('رقم الهاتف مُسجل بالفعل');
  }
  const handleExists = db.prepare(`SELECT id FROM users WHERE lower(handle) = lower(?)`).get(handle);
  if (handleExists) throw new ConflictError('اسم المستخدم هذا مستخدم بالفعل، اختر اسمًا آخر');

  const passwordHash = await hashPassword(password);
  const roleKey = isArtistRequested ? 'artist' : 'member';
  const roleRow = db.prepare(`SELECT id FROM roles WHERE key = ?`).get(roleKey);
  const roleId = roleRow ? roleRow.id : 1;

  const validDiscovered = ['facebook', 'friend', 'social', 'other'].includes(discoveredVia) ? discoveredVia : null;

  let newUserId = null;
  const tx = db.transaction(() => {
    const res = db.prepare(`
      INSERT INTO users (
        email, phone, password_hash, handle, display_name, role_id, status, is_artist,
        discovered_via, discovered_other
      ) VALUES (?, ?, ?, ?, ?, ?, 'active', ?, ?, ?)
    `).run(
      email,
      phone,
      passwordHash,
      handle,
      displayName,
      roleId,
      isArtistRequested ? 1 : 0,
      validDiscovered,
      discoveredOther || null
    );

    newUserId = res.lastInsertRowid;

    // إن سجل كفنان، أنشئ له ملف فنان تلقائي
    if (isArtistRequested) {
      const slug = makeUniqueSlug(db, 'artist_profiles', displayName);
      db.prepare(`
        INSERT INTO artist_profiles (user_id, stage_name, slug, tagline, visibility)
        VALUES (?, ?, ?, 'فنان راب جديد في Rap Zone', 'public')
      `).run(newUserId, displayName, slug);
    }
  });

  tx();

  const user = findUserById(newUserId);
  const session = createSession(newUserId, reqContext);

  return { user, session };
}

export async function loginUser(identifier, password, reqContext = {}) {
  if (!identifier || !password) {
    throw new ValidationError('يرجى كتابة اسم المستخدم/البريد ورقم السر');
  }

  const user = findUserByIdentifier(identifier);
  if (!user) {
    throw new ValidationError('اسم المستخدم أو كلمة المرور غير صحيحة');
  }

  if (user.status === 'banned' || user.status === 'suspended') {
    throw new AppError('تم تعليق أو حظر هذا الحساب. يرجى التواصل مع الإدارة.', 403, 'ACCOUNT_SUSPENDED');
  }

  const valid = await verifyPassword(password, user.password_hash);
  if (!valid) {
    throw new ValidationError('اسم المستخدم أو كلمة المرور غير صحيحة');
  }

  // تحديث وقت آخر دخول
  const db = getDb();
  db.prepare(`UPDATE users SET last_login_at = datetime('now') WHERE id = ?`).run(user.id);

  const session = createSession(user.id, reqContext);
  return { user, session };
}

export function formatUserRow(r) {
  if (!r) return null;
  return {
    id: r.id,
    handle: r.handle,
    displayName: r.display_name,
    email: r.email,
    phone: r.phone,
    roleId: r.role_id,
    roleKey: r.role_key || 'member',
    roleNameAr: r.role_name_ar || 'عضو',
    roleLevel: r.role_level || 1,
    status: r.status,
    isArtist: Boolean(r.is_artist),
    bio: r.bio,
    birthDate: r.birth_date,
    country: r.country,
    city: r.city,
    avatarUrl: r.avatar_path ? '/uploads/' + r.avatar_path : null,
    coverUrl: r.cover_path ? '/uploads/' + r.cover_path : null,
    socialYoutube: r.social_youtube || null,
    socialFacebook: r.social_facebook || null,
    socialInstagram: r.social_instagram || null,
    socialAnghami: r.social_anghami || null,
    socialTiktok: r.social_tiktok || null,
    socialSpotify: r.social_spotify || null,
    socialWebsite: r.social_website || null,
    avatarMediaId: r.avatar_media_id,
    artistProfileId: r.artist_profile_id || null,
    artistStageName: r.stage_name || null,
    artistSlug: r.artist_slug || null,
    createdAt: r.created_at,
    lastLoginAt: r.last_login_at,
    // نحذف كلمة المرور من المخرج الأمني
    password_hash: r.password_hash,
  };
}
