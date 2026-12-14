import fs from 'node:fs';
import path from 'node:path';
import bcrypt from 'bcryptjs';
import config, { ensureDirs } from '../config.js';

let dbInstance = null;
let NativeDatabase = null;

// Vercel لا يضمن تشغيل native better-sqlite3 داخل كل Function.
// sql.js يحافظ على نفس واجهة prepare المستخدمة في المشروع أثناء التشغيل المؤقت.
let wasmDb = null;
let wasmSql = null;
if (process.env.VERCEL) {
  const initSqlJs = (await import('sql.js')).default;
  wasmSql = await initSqlJs({
    locateFile: (file) => path.join(config.root, 'node_modules/sql.js/dist', file),
  });
} else {
  NativeDatabase = (await import('better-sqlite3')).default;
}

function makeSqlJsAdapter(db) {
  const paramsOf = (args) => args.length === 1 && Array.isArray(args[0]) ? args[0] : args;
  const statement = (sql) => ({
    get(...args) {
      const stmt = db.prepare(sql);
      try {
        stmt.bind(paramsOf(args));
        return stmt.step() ? stmt.getAsObject() : undefined;
      } finally { stmt.free(); }
    },
    all(...args) {
      const stmt = db.prepare(sql);
      const rows = [];
      try {
        stmt.bind(paramsOf(args));
        while (stmt.step()) rows.push(stmt.getAsObject());
        return rows;
      } finally { stmt.free(); }
    },
    run(...args) {
      db.run(sql, paramsOf(args));
      const changes = db.exec('SELECT changes() AS changes')[0]?.values[0]?.[0] || 0;
      const lastInsertRowid = db.exec('SELECT last_insert_rowid() AS id')[0]?.values[0]?.[0] || 0;
      return { changes, lastInsertRowid };
    },
  });
  return {
    prepare: statement,
    exec: (sql) => db.exec(sql),
    pragma: () => {},
    transaction: (fn) => (...args) => {
      db.exec('BEGIN');
      try {
        const result = fn(...args);
        db.exec('COMMIT');
        return result;
      } catch (error) {
        try { db.exec('ROLLBACK'); } catch {}
        throw error;
      }
    },
    close: () => db.close(),
  };
}

export function getDb() {
  if (dbInstance) return dbInstance;
  ensureDirs();

  if (wasmSql) {
    wasmDb = new wasmSql.Database();
    const schemaPath = path.join(config.root, 'server', 'db', 'schema.sql');
    wasmDb.exec(fs.readFileSync(schemaPath, 'utf8'));
    dbInstance = makeSqlJsAdapter(wasmDb);
    bootstrapRolesAndPermissions(dbInstance);
    return dbInstance;
  }

  const db = new NativeDatabase(config.dbFile);
  db.pragma('journal_mode = WAL');
  db.pragma('synchronous = NORMAL');
  db.pragma('foreign_keys = ON');
  db.pragma('busy_timeout = 5000');

  // تهيئة المخطط إن لم يكن موجودًا
  const schemaPath = path.join(config.root, 'server', 'db', 'schema.sql');
  const schemaSql = fs.readFileSync(schemaPath, 'utf8');
  db.exec(schemaSql);

  const userColumns = db.prepare(`PRAGMA table_info(users)`).all().map((row) => row.name);
  const migrations = {
    cover_media_id: `ALTER TABLE users ADD COLUMN cover_media_id INTEGER REFERENCES media(id) ON DELETE SET NULL`,
    social_youtube: `ALTER TABLE users ADD COLUMN social_youtube TEXT`,
    social_facebook: `ALTER TABLE users ADD COLUMN social_facebook TEXT`,
    social_instagram: `ALTER TABLE users ADD COLUMN social_instagram TEXT`,
    social_anghami: `ALTER TABLE users ADD COLUMN social_anghami TEXT`,
    social_tiktok: `ALTER TABLE users ADD COLUMN social_tiktok TEXT`,
    social_spotify: `ALTER TABLE users ADD COLUMN social_spotify TEXT`,
    social_website: `ALTER TABLE users ADD COLUMN social_website TEXT`,
  };
  for (const [column, sql] of Object.entries(migrations)) {
    if (!userColumns.includes(column)) db.exec(sql);
  }

  // إدخال الأدوار والصلاحيات الأساسية في حال عدم وجودها
  bootstrapRolesAndPermissions(db);

  dbInstance = db;
  return db;
}

function bootstrapRolesAndPermissions(db) {
  const insertRole = db.prepare(`
    INSERT OR IGNORE INTO roles (id, key, name_ar, name_en, level, is_default)
    VALUES (?, ?, ?, ?, ?, ?)
  `);

  const rolesData = [
    [1, 'member', 'عضو', 'Member', 1, 1],
    [2, 'artist', 'فنان راب', 'Artist', 2, 0],
    [3, 'moderator', 'مشرف', 'Moderator', 3, 0],
    [4, 'manager', 'مدير عام', 'General Manager', 4, 0],
    [5, 'owner', 'مالك المنصة', 'Platform Owner', 5, 0],
  ];

  const transaction = db.transaction(() => {
    for (const r of rolesData) insertRole.run(...r);

    const permsData = [
      ['tracks.create', 'رفع تراكات صوتية', 'content'],
      ['tracks.delete_own', 'حذف تراكاتهم الخاصة', 'content'],
      ['videos.create', 'رفع فيديوهات وبروموهات', 'content'],
      ['posts.create', 'إنشاء منشورات في الفييد', 'social'],
      ['comments.create', 'التعليق والرد', 'social'],
      ['ratings.create', 'تقييم التراكات والفنانين', 'social'],
      ['chat.send', 'إرسال رسائل في المحادثات', 'chat'],
      ['profile.edit_own', 'تعديل البروفايل الخاص', 'profile'],
      ['content.moderate', 'مراجعة المحتوى وحذفه/إخفاؤه', 'admin'],
      ['users.view', 'عرض قائمة المستخدمين', 'admin'],
      ['users.manage', 'إدارة المستخدمين وحساباتهم', 'admin'],
      ['users.promote', 'ترقية وتغيير الأدوار', 'admin'],
      ['reports.manage', 'إدارة البلاغات والدعم', 'admin'],
      ['stats.view_admin', 'عرض إحصائيات النظام الشاملة', 'admin'],
      ['settings.manage', 'إدارة إعدادات المنصة', 'admin'],
    ];

    const insertPerm = db.prepare(`
      INSERT OR IGNORE INTO permissions (key, label_ar, group_name) VALUES (?, ?, ?)
    `);
    for (const p of permsData) insertPerm.run(...p);
    const defaultBadges = [
      ['rap-champion', 'بطل الراب', '🏆', '#F59E0B', 'أفضل أداء راب'],
      ['top-artist', 'الفنان المتصدر', '🎤', '#A78BFA', 'فنان مميز على المنصة'],
      ['community-star', 'نجم المجتمع', '⭐', '#38BDF8', 'عضو فعال في المجتمع'],
      ['best-lyrics', 'ملك الكلمات', '✍️', '#F472B6', 'أفضل كلمات وأداء كتابي'],
      ['flow-master', 'ماستر الفلو', '🔥', '#FB7185', 'أقوى Flow على المنصة'],
      ['hit-maker', 'صانع hits', '💿', '#C084FC', 'صاحب الأغاني الأكثر استماعًا'],
      ['hiphop-legend', 'أسطورة الهيب هوب', '👑', '#FBBF24', 'لقب شرفي لأبرز أساطير المنصة'],
      ['verified-artist', 'فنان موثّق', '✓', '#22D3EE', 'حساب فنان تم التحقق منه'],
      ['rising-star', 'نجم صاعد', '🚀', '#4ADE80', 'موهبة صاعدة ومميزة'],
      ['top-creator', 'أفضل صانع محتوى', '💎', '#60A5FA', 'أكثر صناع المحتوى تأثيرًا'],
    ];
    const insertBadge = db.prepare(`INSERT OR IGNORE INTO badges (slug, name_ar, icon, color, description) VALUES (?, ?, ?, ?, ?)`);
    for (const badge of defaultBadges) insertBadge.run(...badge);

    // ربط الصلاحيات بالأدوار
    const permMap = Object.fromEntries(
      db.prepare(`SELECT key, id FROM permissions`).all().map(r => [r.key, r.id])
    );

    const link = db.prepare(`INSERT OR IGNORE INTO role_permissions (role_id, permission_id) VALUES (?, ?)`);

    const memberPerms = ['comments.create', 'ratings.create', 'chat.send', 'profile.edit_own', 'posts.create'];
    const artistPerms = [...memberPerms, 'tracks.create', 'tracks.delete_own', 'videos.create'];
    const modPerms = [...artistPerms, 'content.moderate', 'users.view', 'reports.manage'];
    const managerPerms = [...modPerms, 'users.manage', 'users.promote', 'stats.view_admin'];
    const ownerPerms = Object.keys(permMap);

    const apply = (roleId, keys) => {
      for (const k of keys) {
        if (permMap[k]) link.run(roleId, permMap[k]);
      }
    };

    apply(1, memberPerms);
    apply(2, artistPerms);
    apply(3, modPerms);
    apply(4, managerPerms);
    apply(5, ownerPerms);
  });

  transaction();
  ensureConfiguredOwner(db);
  ensureDemoArtist(db);
}

function ensureConfiguredOwner(db) {
  const email = String(process.env.OWNER_EMAIL || '').trim().toLowerCase();
  const password = String(process.env.OWNER_PASSWORD || '');
  if (!email || !password) return;

  const handle = String(process.env.OWNER_HANDLE || 'rapzone_owner').trim().toLowerCase();
  const displayName = String(process.env.OWNER_DISPLAY_NAME || 'Rap Zone Owner').trim();
  const passwordHash = bcrypt.hashSync(password, config.password.bcryptCost);
  const existing = db.prepare(`SELECT id FROM users WHERE email = ?`).get(email);

  if (existing) {
    db.prepare(`
      UPDATE users
      SET password_hash = ?, role_id = 5, status = 'active', updated_at = datetime('now')
      WHERE id = ?
    `).run(passwordHash, existing.id);
    return;
  }

  const handleExists = db.prepare(`SELECT id FROM users WHERE handle = ?`).get(handle);
  if (handleExists) return;
  db.prepare(`
    INSERT INTO users (email, password_hash, handle, display_name, role_id, status, is_artist)
    VALUES (?, ?, ?, ?, 5, 'active', 0)
  `).run(email, passwordHash, handle, displayName);
}

function ensureDemoArtist(db) {
  let artist = db.prepare(`SELECT id FROM users WHERE handle = 'mc-joker'`).get();
  if (!artist) {
    const result = db.prepare(`
      INSERT INTO users (email, password_hash, handle, display_name, role_id, status, is_artist)
      VALUES ('mc-joker@rapzone.local', NULL, 'mc-joker', 'MC Joker', 2, 'active', 1)
    `).run();
    artist = { id: result.lastInsertRowid };
  }
  const profile = db.prepare(`SELECT id FROM artist_profiles WHERE user_id = ?`).get(artist.id);
  if (!profile) {
    db.prepare(`
      INSERT INTO artist_profiles
        (user_id, stage_name, slug, tagline, about, verified, featured, visibility)
      VALUES (?, 'MC Joker', 'mc-joker', 'فنان راب من Rap Zone', 'فنان راب ومنتج موسيقي', 1, 1, 'public')
    `).run(artist.id);
  }
}

export function closeDb() {
  if (dbInstance) {
    dbInstance.close();
    dbInstance = null;
  }
}

export default getDb;
