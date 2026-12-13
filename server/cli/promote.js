#!/usr/bin/env node
import readline from 'node:readline';
import { getDb, closeDb } from '../db/index.js';

const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
const ask = (question) => new Promise((resolve) => rl.question(question, resolve));

async function main() {
  const identifier = (await ask('البريد أو اسم المستخدم للحساب: ')).trim();
  const role = ((await ask('الدور (moderator / manager / owner): ')).trim() || 'moderator').toLowerCase();
  if (!['moderator', 'manager', 'owner'].includes(role)) {
    throw new Error('الدور غير صالح');
  }

  const db = getDb();
  const user = db.prepare(`
    SELECT u.id, u.handle, u.display_name, r.name_ar
    FROM users u JOIN roles r ON r.id = u.role_id
    WHERE u.handle = ? OR u.email = ? OR u.phone = ?
  `).get(identifier, identifier, identifier);
  if (!user) throw new Error('لم يتم العثور على الحساب');

  const roleRow = db.prepare(`SELECT id, name_ar FROM roles WHERE key = ?`).get(role);
  db.prepare(`UPDATE users SET role_id = ?, updated_at = datetime('now') WHERE id = ?`).run(roleRow.id, user.id);
  console.log(`✅ تم تحديث ${user.display_name} (@${user.handle}) إلى: ${roleRow.name_ar}`);
  rl.close();
  closeDb();
}

main().catch((error) => {
  console.error('❌', error.message);
  rl.close();
  closeDb();
  process.exitCode = 1;
});
