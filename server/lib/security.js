import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import config from '../config.js';

export async function hashPassword(plainPassword) {
  return bcrypt.hash(plainPassword, config.password.bcryptCost);
}

export async function verifyPassword(plainPassword, passwordHash) {
  if (!plainPassword || !passwordHash) return false;
  return bcrypt.compare(plainPassword, passwordHash);
}

export function generateToken(bytes = 32) {
  return crypto.randomBytes(bytes).toString('hex');
}

export function hashToken(token) {
  return crypto.createHash('sha256').update(token).digest('hex');
}

export function safeCompare(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

/** تنظيف إدخال النص لمنع XSS عند إعادة التقديم */
export function sanitizeText(str, maxLength = 10000) {
  if (str === null || str === undefined) return '';
  let s = String(str).trim();
  if (s.length > maxLength) s = s.slice(0, maxLength);
  return s;
}

export function normalizeEmail(email) {
  if (!email) return null;
  const cleaned = String(email).trim().toLowerCase();
  const at = cleaned.indexOf('@');
  if (at === -1) return null;
  return cleaned;
}

export function normalizePhone(phone) {
  if (!phone) return null;
  // حفظ الأرقام فقط والـ +
  const cleaned = String(phone).replace(/[^\d+]/g, '');
  if (cleaned.length < 6 || cleaned.length > 20) return null;
  return cleaned;
}

export function normalizeHandle(handle) {
  if (!handle) return null;
  let h = String(handle).trim().toLowerCase();
  if (h.startsWith('@')) h = h.slice(1);
  // السماح بالحروف اللاتينية والعربية والأرقام والرموز الأساسية
  h = h.replace(/[^a-z0-9_.\-\u0600-\u06FF]/g, '');
  if (h.length < 3 || h.length > 30) return null;
  return h;
}
