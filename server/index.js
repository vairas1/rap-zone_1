#!/usr/bin/env node

import config, { ensureDirs } from './config.js';
import { getDb, closeDb } from './db/index.js';
import { cleanupExpiredSessions } from './lib/sessions.js';
import createApp from './app.js';

// تهيئة المجلدات وقاعدة البيانات
ensureDirs();
const db = getDb();
console.log(`✅ قاعدة البيانات: ${config.dbFile}`);

// تنظيف الجلسات منتهية الصلاحية كل ساعة
setInterval(cleanupExpiredSessions, 60 * 60 * 1000);

// إنشاء التطبيق وتشغيل السيرفر
const app = createApp();
const server = app.listen(config.port, config.host, () => {
  const url = `http://${config.host === '0.0.0.0' ? 'localhost' : config.host}:${config.port}`;
  console.log(`🚀 Rap Zone شغال على: ${url}`);
  console.log(`   البيئة: ${config.env}`);
  console.log(`   قاعدة البيانات: ${config.dbFile}`);
});

// Graceful shutdown
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);

function shutdown(code = 0) {
  console.log('\n🛑 جاري إيقاف السيرفر...');
  server.close(() => {
    closeDb();
    console.log('✅ تم الإيقاف بنجاح');
    process.exit(code);
  });
}