import getDb from '../db/index.js';
import { ValidationError } from '../lib/errors.js';

const allowedKeys = new Set(['logoUrl', 'heroUrl']);

export function getSiteSettings() {
  const rows = getDb().prepare(`SELECT key, value FROM site_settings`).all();
  return Object.fromEntries(rows.map((row) => [row.key, row.value]));
}

export function updateSiteSettings(input = {}, userId) {
  const db = getDb();
  const values = {};
  for (const key of allowedKeys) {
    if (input[key] === undefined) continue;
    const value = String(input[key] || '').trim();
    if (value && !/^https?:\/\//i.test(value) && !value.startsWith('/uploads/') && !value.startsWith('/assets/')) {
      throw new ValidationError('رابط إعدادات الموقع غير آمن');
    }
    values[key] = value;
  }
  if (!Object.keys(values).length) throw new ValidationError('لا توجد إعدادات لتحديثها');
  const statement = db.prepare(`
    INSERT INTO site_settings (key, value, updated_by, updated_at)
    VALUES (?, ?, ?, datetime('now'))
    ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_by=excluded.updated_by, updated_at=datetime('now')
  `);
  const tx = db.transaction(() => {
    for (const [key, value] of Object.entries(values)) statement.run(key, value, userId);
  });
  tx();
  return getSiteSettings();
}
