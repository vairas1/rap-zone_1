import getDb from '../db/index.js';

export function logAudit(req, action, targetType = null, targetId = null, meta = {}) {
  try {
    const db = getDb();
    const userId = req.user ? req.user.id : null;
    const ip = req.ip || req.headers['x-forwarded-for'] || req.socket.remoteAddress || null;
    const metaStr = Object.keys(meta).length ? JSON.stringify(meta) : null;

    db.prepare(`
      INSERT INTO audit_logs (actor_id, action, target_type, target_id, ip, meta)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(userId, action, targetType, targetId, ip, metaStr);
  } catch (err) {
    console.error('فشل تسجيل audit_log:', err.message);
  }
}

export function notify(userId, actorId, type, title, body = null, url = null, targetType = null, targetId = null) {
  try {
    if (userId === actorId && type !== 'system') return; // لا نرسل إشعارًا للشخص نفسه عن فعله
    const db = getDb();
    db.prepare(`
      INSERT INTO notifications (user_id, actor_id, type, target_type, target_id, title, body, url)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(userId, actorId, type, targetType, targetId, title, body, url);
  } catch (err) {
    console.error('فشل إنشاء إشعار:', err.message);
  }
}
