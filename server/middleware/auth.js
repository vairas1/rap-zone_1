import { validateSession } from '../lib/sessions.js';
import { hasPermission } from '../lib/permissions.js';
import { isStaff, isManagerOrOwner, isOwner } from '../lib/permissions.js';
import config from '../config.js';

export function attachAuthSession(req, res, next) {
  req.user = null;
  req.session = null;
  req.sessionToken = null;

  const cookieToken = req.cookies ? req.cookies[config.session.cookie] : undefined;
  const authHeader = req.headers.authorization;
  const headerToken = req.headers['x-session-token'] || (authHeader ? authHeader.replace(/^Bearer\s+/i, '') : '');
  const token = cookieToken || headerToken;

  if (token) {
    const sessionData = validateSession(token);
    if (sessionData) {
      req.user = sessionData.user;
      req.session = sessionData;
      req.sessionToken = token;
    }
  }

  next();
}

export function requireAuth(req, res, next) {
  if (!req.user) {
    return res.status(401).json({
      success: false,
      error: { code: 'UNAUTHORIZED', message: 'يجب تسجيل الدخول أولاً لتنفيذ هذه العملية' },
    });
  }
  if (req.user.status !== 'active') {
    return res.status(403).json({
      success: false,
      error: { code: 'ACCOUNT_INACTIVE', message: 'هذا الحساب غير مفعّل أو موقوف' },
    });
  }
  next();
}

export function requirePermission(permissionKey) {
  return (req, res, next) => {
    if (!req.user) {
      return res.status(401).json({ success: false, error: { code: 'UNAUTHORIZED', message: 'يرجى تسجيل الدخول' } });
    }
    if (!hasPermission(req.user, permissionKey)) {
      return res.status(403).json({ success: false, error: { code: 'FORBIDDEN', message: 'ليس لديك صلاحية تنفيذ هذا الإجراء' } });
    }
    next();
  };
}

/** مطلوب للترقية إلى مدير عام أو مشرف */
export function requireStaff(req, res, next) {
  if (!req.user) return res.status(401).json({ success: false, error: { code: 'UNAUTHORIZED', message: 'يرجى تسجيل الدخول' } });
  if (!isStaff(req.user)) return res.status(403).json({ success: false, error: { code: 'FORBIDDEN', message: 'هذه العملية للمشرفين فما فوق' } });
  next();
}

export function requireManager(req, res, next) {
  if (!req.user) return res.status(401).json({ success: false, error: { code: 'UNAUTHORIZED', message: 'يرجى تسجيل الدخول' } });
  if (!isManagerOrOwner(req.user)) return res.status(403).json({ success: false, error: { code: 'FORBIDDEN', message: 'هذه العملية للمدير العام أو المالك فقط' } });
  next();
}

export function requireOwner(req, res, next) {
  if (!req.user) return res.status(401).json({ success: false, error: { code: 'UNAUTHORIZED', message: 'يرجى تسجيل الدخول' } });
  if (!isOwner(req.user)) return res.status(403).json({ success: false, error: { code: 'FORBIDDEN', message: 'هذه العملية لمالك المنصة فقط' } });
  next();
}

export function verifyCsrf(req, res, next) {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  if (!req.user || !req.session) return next();

  const provided =
    req.headers['x-csrf-token'] ||
    (req.body && req.body._csrf) ||
    (req.query && req.query._csrf);

  if (!provided || provided !== req.session.csrfToken) {
    return res.status(403).json({
      success: false,
      error: { code: 'CSRF_INVALID', message: 'رمز الحماية غير مطابق، أعد تحميل الصفحة وحاول مجددًا' },
    });
  }
  next();
}

export { hasPermission, isStaff, isManagerOrOwner, isOwner };
