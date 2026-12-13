import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import config from '../config.js';
import getDb from '../db/index.js';

const require = createRequire(import.meta.url);
const webpush = require('web-push');

let keys;
function getKeys() {
  if (keys) return keys;
  if (process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY) {
    keys = { publicKey: process.env.VAPID_PUBLIC_KEY, privateKey: process.env.VAPID_PRIVATE_KEY };
  } else {
    const file = path.join(config.dataDir, 'vapid-keys.json');
    if (fs.existsSync(file)) keys = JSON.parse(fs.readFileSync(file, 'utf8'));
    else {
      keys = webpush.generateVAPIDKeys();
      fs.mkdirSync(config.dataDir, { recursive: true });
      fs.writeFileSync(file, JSON.stringify(keys), { mode: 0o600 });
    }
  }
  webpush.setVapidDetails(process.env.VAPID_SUBJECT || 'mailto:admin@rapzone.local', keys.publicKey, keys.privateKey);
  return keys;
}

export function getPushPublicKey() { return getKeys().publicKey; }

export function savePushSubscription(userId, subscription) {
  if (!subscription?.endpoint || !subscription.keys?.p256dh || !subscription.keys?.auth) {
    throw new Error('بيانات الاشتراك في الإشعارات غير صالحة');
  }
  getDb().prepare(`
    INSERT INTO push_subscriptions (user_id, endpoint, p256dh, auth)
    VALUES (?, ?, ?, ?)
    ON CONFLICT(endpoint) DO UPDATE SET user_id=excluded.user_id, p256dh=excluded.p256dh, auth=excluded.auth, updated_at=datetime('now')
  `).run(userId, subscription.endpoint, subscription.keys.p256dh, subscription.keys.auth);
  return { subscribed: true };
}

export async function notifyUserPush(userId, payload) {
  getKeys();
  const rows = getDb().prepare(`
    SELECT ps.* FROM push_subscriptions ps
    JOIN users u ON u.id = ps.user_id
    JOIN roles r ON r.id = u.role_id
    WHERE u.status = 'active' AND u.id = ?
  `).all(userId);
  const message = JSON.stringify(payload);
  await Promise.all(rows.map(async (row) => {
    try {
      await webpush.sendNotification({ endpoint: row.endpoint, keys: { p256dh: row.p256dh, auth: row.auth } }, message);
    } catch (error) {
      if (error.statusCode === 404 || error.statusCode === 410) {
        getDb().prepare(`DELETE FROM push_subscriptions WHERE id = ?`).run(row.id);
      }
    }
  }));
}

export async function notifyStaffPush(payload) {
  getKeys();
  const rows = getDb().prepare(`
    SELECT ps.* FROM push_subscriptions ps
    JOIN users u ON u.id = ps.user_id
    JOIN roles r ON r.id = u.role_id
    WHERE u.status = 'active' AND r.level >= 3
  `).all();
  const message = JSON.stringify(payload);
  await Promise.all(rows.map(async (row) => {
    try {
      await webpush.sendNotification({ endpoint: row.endpoint, keys: { p256dh: row.p256dh, auth: row.auth } }, message);
    } catch (error) {
      if (error.statusCode === 404 || error.statusCode === 410) getDb().prepare(`DELETE FROM push_subscriptions WHERE id = ?`).run(row.id);
    }
  }));
}
