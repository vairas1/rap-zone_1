import { Router } from 'express';
import { registerUser, loginUser, findUserByIdentifier } from '../services/users.js';
import { sanitizeText } from '../lib/security.js';
import { hashPassword, verifyPassword } from '../lib/security.js';
import { destroySession } from '../lib/sessions.js';
import { UnauthorizedError, ValidationError } from '../lib/errors.js';
import { requireAuth } from '../middleware/auth.js';
import { authLimiter } from '../middleware/rateLimit.js';
import { logAudit } from '../lib/activity.js';
import getDb from '../db/index.js';
import config from '../config.js';
import { getUserBadges } from '../services/badges.js';

const router = Router();

function setSessionCookies(res, sessionData) {
  const base = {
    httpOnly: true,
    sameSite: 'lax', // تغيير من config للثبات أثناء الاختبار المحلي
    secure: false,   // تغيير لـ false للعمل بدون HTTPS في التطوير
    path: '/',
  };
  const maxAge = new Date(sessionData.expiresAt).getTime() - Date.now();
  res.cookie(config.session.cookie, sessionData.rawToken, { ...base, maxAge });
  // كوكي CSRF غير HttpOnly ليقرأها JavaScript
  res.cookie(config.session.csrfCookie, sessionData.csrfToken, { ...base, httpOnly: false, maxAge });
}

function reqContext(req, options = {}) {
  return {
    ip: req.ip,
    userAgent: req.headers['user-agent'] || null,
    remember: Boolean(options.remember),
  };
}

/** POST /api/auth/register */
router.post('/register', authLimiter, async (req, res, next) => {
  try {
    if (!config.site.openRegistration) {
      throw new ValidationError('التسجيل مغلق حاليًا، يرجى مراجعة الإدارة');
    }
    const { user, session } = await registerUser(req.body || {}, reqContext(req, { remember: true }));
    setSessionCookies(res, session);
    req.user = user;
    logAudit(req, 'auth.register', 'user', user.id, { handle: user.handle });

    res.status(201).json({ success: true, data: { user: publicUser(user), csrfToken: session.csrfToken } });
  } catch (err) {
    next(err);
  }
});

/** POST /api/auth/login */
router.post('/login', authLimiter, async (req, res, next) => {
  try {
    const body = req.body || {};
    const identifier = body.identifier || body.email || body.phone || body.username;
    const password = body.password;
    const remember = Boolean(body.remember);

    const { user, session } = await loginUser(identifier, password, reqContext(req, { remember }));
    setSessionCookies(res, session);
    req.user = user;
    logAudit(req, 'auth.login', 'user', user.id, { identifier });

    res.json({ success: true, data: { user: publicUser(user), csrfToken: session.csrfToken } });
  } catch (err) {
    next(err);
  }
});

/** POST /api/auth/logout */
router.post('/logout', (req, res) => {
  const token = req.cookies?.[config.session.cookie] || req.sessionToken;
  if (token) destroySession(token);
  res.clearCookie(config.session.cookie, { path: '/' });
  res.clearCookie(config.session.csrfCookie, { path: '/' });
  res.json({ success: true, data: { message: 'تم تسجيل الخروج بنجاح' } });
});

/** GET /api/auth/me */
router.get('/me', (req, res) => {
  if (!req.user) return res.json({ success: true, data: { user: null, csrfToken: null, loggedIn: false } });
  res.json({
    success: true,
    data: { user: publicUser(req.user), csrfToken: req.session?.csrfToken || null, loggedIn: true },
  });
});

/** GET /api/auth/public/:handle — بيانات بروفايل عامة */
router.get('/public/:handle', (req, res) => {
  const user = findUserByIdentifier(req.params.handle);
  if (!user || user.status !== 'active') {
    return res.status(404).json({ success: false, error: { message: 'المستخدم غير موجود' } });
  }
  res.json({ success: true, data: { user: publicUser(user) } });
});

/** PATCH /api/auth/profile */
router.patch('/profile', requireAuth, (req, res, next) => {
  try {
    const db = getDb();
    const fields = {};
    const map = {
      displayName: ['display_name', 60, true],
      bio: ['bio', 600, false],
      country: ['country', 60, false],
      city: ['city', 60, false],
      phone: ['phone', 20, false],
      socialYoutube: ['social_youtube', 500, false],
      socialFacebook: ['social_facebook', 500, false],
      socialInstagram: ['social_instagram', 500, false],
      socialAnghami: ['social_anghami', 500, false],
      socialTiktok: ['social_tiktok', 500, false],
      socialSpotify: ['social_spotify', 500, false],
      socialWebsite: ['social_website', 500, false],
    };

    for (const [inputKey, [column, max, required]] of Object.entries(map)) {
      if (req.body?.[inputKey] === undefined) continue;
      const value = sanitizeText(req.body[inputKey], max);
      if (required && !value) throw new ValidationError(`الحقل «${inputKey}» مطلوب`);
      fields[column] = value;
    }

    if (!Object.keys(fields).length) throw new ValidationError('لا توجد بيانات لتحديثها');

    const keys = Object.keys(fields);
    db.prepare(
      `UPDATE users SET ${keys.map(k => `${k} = ?`).join(', ')}, updated_at = datetime('now') WHERE id = ?`
    ).run(...keys.map(k => fields[k]), req.user.id);

    const updated = findUserByIdentifier(req.user.handle);
    logAudit(req, 'user.update_profile', 'user', req.user.id, { fields: keys });
    res.json({ success: true, data: { user: publicUser(updated) } });
  } catch (err) {
    next(err);
  }
});

/** POST /api/auth/password */
router.post('/password', requireAuth, async (req, res, next) => {
  try {
    const db = getDb();
    const current = String(req.body?.currentPassword || '');
    const nextPass = String(req.body?.newPassword || '');

    if (nextPass.length < config.password.min) {
      throw new ValidationError(`كلمة المرور الجديدة يجب ألا تقل عن ${config.password.min} خانات`);
    }

    const row = db.prepare(`SELECT password_hash FROM users WHERE id = ?`).get(req.user.id);
    if (!row) throw new UnauthorizedError();
    if (!(await verifyPassword(current, row.password_hash))) {
      throw new ValidationError('كلمة المرور الحالية غير صحيحة');
    }

    db.prepare(`UPDATE users SET password_hash = ?, updated_at = datetime('now') WHERE id = ?`)
      .run(await hashPassword(nextPass), req.user.id);

    logAudit(req, 'auth.password_change', 'user', req.user.id);
    res.json({ success: true, data: { message: 'تم تحديث كلمة المرور بنجاح' } });
  } catch (err) {
    next(err);
  }
});

export function publicUser(u) {
  if (!u) return null;
  return {
    id: u.id,
    handle: u.handle,
    displayName: u.displayName || u.display_name,
    email: u.email || null,
    phone: u.phone || null,
    bio: u.bio || null,
    city: u.city || null,
    country: u.country || null,
    roleKey: u.roleKey,
    roleNameAr: u.roleNameAr,
    roleLevel: u.roleLevel,
    isArtist: Boolean(u.isArtist),
    avatarUrl: u.avatarUrl || null,
    coverUrl: u.coverUrl || null,
    socialYoutube: u.socialYoutube || null,
    socialFacebook: u.socialFacebook || null,
    socialInstagram: u.socialInstagram || null,
    socialAnghami: u.socialAnghami || null,
    socialTiktok: u.socialTiktok || null,
    socialSpotify: u.socialSpotify || null,
    socialWebsite: u.socialWebsite || null,
    artistProfileId: u.artistProfileId || null,
    artistStageName: u.artistStageName || null,
    artistSlug: u.artistSlug || null,
    status: u.status,
    badges: getUserBadges(u.id),
  };
}

export default router;
