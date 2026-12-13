#!/usr/bin/env node

import readline from 'node:readline';
import { getDb, closeDb } from '../db/index.js';
import config, { ensureDirs } from '../config.js';
import { hashPassword } from '../lib/security.js';

const rl = readline.createInterface({ input: process.stdin, output: process.stdout });

function ask(query) {
  return new Promise(resolve => rl.question(query, ans => resolve(ans)));
}

async function main() {
  console.log('\n=== إعداد Rap Zone ===\n');
  
  ensureDirs();
  const db = getDb();

  console.log('✅ قاعدة البيانات جاهزة.\n');

  console.log('جاري إنشاء الحساب الافتراضي...\n');

  const email = await ask('البريد الإلكتروني لحساب المالك: ');
  const phone = await ask('رقم الهاتف (اختياري): ');
  const handle = await ask('اسم المستخدم (مثال: owner): ');
  const displayName = await ask('الاسم العرضي للأدمن: ');
  const password = await ask('كلمة المرور: ');
  const displayNameActual = displayName || handle;
  const roleId = 5; // owner
  const passwordHash = await hashPassword(password);

  const tx = db.transaction(() => {
    // فحص التكرار
    const exists = db.prepare(`SELECT id FROM users WHERE email = ? OR phone = ? OR handle = ?`).get(email, phone || null, handle);
    if (exists) {
      console.log('❌ هذا الحساب موجود بالفعل.');
      process.exit(1);
    }

    const res = db.prepare(`
      INSERT INTO users (email, phone, password_hash, handle, display_name, role_id, status, is_artist)
      VALUES (?, ?, ?, ?, ?, ?, 'active', 0)
    `).run(email, phone || null, passwordHash, handle, displayNameActual, roleId);

    db.prepare(`UPDATE users SET role_id = 5 WHERE id = ?`).run(res.lastInsertRowid);
  });

  tx();
  console.log('\n✅ تم إنشاء حساب المالك بنجاح!');
  console.log(`   البريد: ${email}`);
  console.log(`   اسم المستخدم: @${handle}`);
  console.log(`   الدور: مالك المنصة (Owner)`);

  rl.close();
  closeDb();
  process.exit(0);
}

main().catch(e => { console.error(e); process.exit(1); });