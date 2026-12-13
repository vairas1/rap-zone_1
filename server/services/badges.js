import getDb from '../db/index.js';
import { NotFoundError, ValidationError } from '../lib/errors.js';

export function getUserBadges(userId) {
  if (!userId) return [];
  return getDb().prepare(`
    SELECT b.id, b.slug, b.name_ar, b.icon, b.color, b.description
    FROM user_badges ub JOIN badges b ON b.id = ub.badge_id
    WHERE ub.user_id = ? ORDER BY ub.created_at DESC
  `).all(userId).map((b) => ({
    id: b.id, slug: b.slug, name: b.name_ar, icon: b.icon,
    color: b.color, description: b.description || null
  }));
}

export function createBadge(input = {}) {
  const slug = String(input.slug || '').trim().toLowerCase().replace(/[^a-z0-9_-]/g, '-');
  const name = String(input.name || input.nameAr || '').trim();
  if (!slug || !name) throw new ValidationError('اسم اللقب والرمز التعريفي مطلوبان');
  const result = getDb().prepare(`
    INSERT INTO badges (slug, name_ar, icon, color, description)
    VALUES (?, ?, ?, ?, ?)
  `).run(slug, name, String(input.icon || '🏆'), String(input.color || '#A78BFA'), String(input.description || '').trim());
  return getDb().prepare(`SELECT * FROM badges WHERE id = ?`).get(result.lastInsertRowid);
}

export function listBadges() {
  return getDb().prepare(`
    SELECT b.*, COUNT(ub.user_id) AS users_count
    FROM badges b LEFT JOIN user_badges ub ON ub.badge_id = b.id
    GROUP BY b.id ORDER BY b.id DESC
  `).all();
}

export function assignBadge(userId, badgeId, assignedBy) {
  const db = getDb();
  if (!db.prepare(`SELECT id FROM users WHERE id = ?`).get(userId)) throw new NotFoundError('المستخدم غير موجود');
  if (!db.prepare(`SELECT id FROM badges WHERE id = ?`).get(badgeId)) throw new NotFoundError('اللقب غير موجود');
  db.prepare(`INSERT OR IGNORE INTO user_badges (user_id, badge_id, assigned_by) VALUES (?, ?, ?)`)
    .run(userId, badgeId, assignedBy);
  return getUserBadges(userId);
}

export function removeBadge(userId, badgeId) {
  getDb().prepare(`DELETE FROM user_badges WHERE user_id = ? AND badge_id = ?`).run(userId, badgeId);
  return { removed: true };
}
