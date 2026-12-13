import config from '../config.js';

/** عدّاد بسيط على الذاكرة (يكفي لنشر التطبيق على سيرفر Node واحد) */
const buckets = new Map();

setInterval(() => {
  const now = Date.now();
  for (const [key, val] of buckets) {
    if (val.resetAt <= now) buckets.delete(key);
  }
}, 60_000).unref();

function hit(key, limit, windowMs) {
  const now = Date.now();
  let entry = buckets.get(key);
  if (!entry || entry.resetAt <= now) {
    entry = { count: 0, resetAt: now + windowMs };
    buckets.set(key, entry);
  }
  entry.count += 1;
  return { allowed: entry.count <= limit, remaining: Math.max(0, limit - entry.count), resetAt: entry.resetAt };
}

function ip(req) {
  return (req.headers['x-forwarded-for'] || req.ip || req.socket?.remoteAddress || 'unknown').toString().split(',')[0].trim();
}

export function rateLimit({ name, limit, windowMs }) {
  return (req, res, next) => {
    const key = `${name}:${ip(req)}:${req.user ? req.user.id : 'guest'}`;
    const result = hit(key, limit, windowMs);
    res.setHeader('X-RateLimit-Limit', String(limit));
    res.setHeader('X-RateLimit-Remaining', String(result.remaining));

    if (!result.allowed) {
      const retryIn = Math.ceil((result.resetAt - Date.now()) / 1000);
      res.setHeader('Retry-After', String(retryIn));
      return res.status(429).json({
        success: false,
        error: { code: 'RATE_LIMITED', message: `عدد مرات المحاولات كبير جدًا، أعد المحاولة بعد ${retryIn} ثانية` },
      });
    }
    next();
  };
}

export const authLimiter = rateLimit({ name: 'auth', limit: config.rateLimit.authPer15min, windowMs: 15 * 60 * 1000 });
export const apiLimiter = rateLimit({ name: 'api', limit: config.rateLimit.apiPerMin, windowMs: 60 * 1000 });
export const writeLimiter = rateLimit({ name: 'write', limit: config.rateLimit.writePerMin, windowMs: 60 * 1000 });
