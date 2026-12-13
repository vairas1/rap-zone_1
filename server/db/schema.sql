-- =============================================================
-- Rap Zone — مخطط قاعدة البيانات (SQLite / better-sqlite3)
-- جداول طبيعية المفاتيح، فهارس على كل مسار بحث، و WAL للنسخ الاحتياطي السريع.
-- كل الجداول تُنشأ بـ IF NOT EXISTS حتى تبقى الترحيلات idempotent.
-- =============================================================

PRAGMA foreign_keys = ON;

-- ----------------------------------------------------------------
-- 1) الأدوار والصلاحيات (RBAC قابل للتوسّع)
-- ----------------------------------------------------------------
CREATE TABLE IF NOT EXISTS roles (
  id          INTEGER PRIMARY KEY,
  key         TEXT NOT NULL UNIQUE,          -- member | artist | moderator | manager | owner
  name_ar     TEXT NOT NULL,
  name_en     TEXT NOT NULL,
  level       INTEGER NOT NULL,              -- كلما زاد زادت الصلاحيات
  is_default  INTEGER NOT NULL DEFAULT 0,
  created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS permissions (
  id          INTEGER PRIMARY KEY,
  key         TEXT NOT NULL UNIQUE,          -- content.moderate | users.manage | ...
  label_ar    TEXT NOT NULL,
  group_name  TEXT NOT NULL DEFAULT 'general'
);

CREATE TABLE IF NOT EXISTS role_permissions (
  role_id       INTEGER NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
  permission_id INTEGER NOT NULL REFERENCES permissions(id) ON DELETE CASCADE,
  PRIMARY KEY (role_id, permission_id)
);

-- ----------------------------------------------------------------
-- 2) المستخدمون والجلسات
-- ----------------------------------------------------------------
CREATE TABLE IF NOT EXISTS users (
  id                 INTEGER PRIMARY KEY,
  email              TEXT UNIQUE,            -- يُخزَّن حرفيًا بعد trim + lower لإتاحة التعويض
  email_verified_at  TEXT,
  phone              TEXT UNIQUE,
  password_hash      TEXT,                   -- bcrypt
  handle             TEXT NOT NULL UNIQUE,   -- @username
  display_name       TEXT NOT NULL,
  avatar_media_id    INTEGER REFERENCES media(id) ON DELETE SET NULL,
  cover_media_id     INTEGER REFERENCES media(id) ON DELETE SET NULL,
  role_id            INTEGER NOT NULL REFERENCES roles(id),
  status             TEXT NOT NULL DEFAULT 'active'
                     CHECK (status IN ('pending','active','suspended','banned','deleted')),
  is_artist          INTEGER NOT NULL DEFAULT 0,
  birth_date         TEXT,
  country            TEXT,
  city               TEXT,
  bio                TEXT,
  social_youtube     TEXT,
  social_facebook    TEXT,
  social_instagram   TEXT,
  social_anghami     TEXT,
  social_tiktok      TEXT,
  social_spotify     TEXT,
  social_website     TEXT,
  discovered_via     TEXT
                     CHECK (discovered_via IN ('facebook','friend','social','other', NULL)),
  discovered_other   TEXT,
  hide_email         INTEGER NOT NULL DEFAULT 0,
  hide_phone         INTEGER NOT NULL DEFAULT 0,
  last_login_at      TEXT,
  created_at         TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at         TEXT,
  CHECK (email IS NOT NULL OR phone IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS idx_users_role   ON users(role_id);
CREATE INDEX IF NOT EXISTS idx_users_status ON users(status);
CREATE INDEX IF NOT EXISTS idx_users_artist ON users(is_artist, status);

CREATE TABLE IF NOT EXISTS badges (
  id          INTEGER PRIMARY KEY,
  slug        TEXT NOT NULL UNIQUE,
  name_ar     TEXT NOT NULL,
  icon        TEXT NOT NULL DEFAULT '🏆',
  color       TEXT NOT NULL DEFAULT '#A78BFA',
  description TEXT,
  created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS user_badges (
  user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  badge_id    INTEGER NOT NULL REFERENCES badges(id) ON DELETE CASCADE,
  assigned_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at  TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (user_id, badge_id)
);
CREATE INDEX IF NOT EXISTS idx_user_badges_user ON user_badges(user_id);

CREATE TABLE IF NOT EXISTS site_settings (
  key        TEXT PRIMARY KEY,
  value      TEXT,
  updated_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS push_subscriptions (
  id         INTEGER PRIMARY KEY,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  endpoint   TEXT NOT NULL UNIQUE,
  p256dh    TEXT NOT NULL,
  auth       TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_push_subscriptions_user ON push_subscriptions(user_id);

CREATE TABLE IF NOT EXISTS sessions (
  id            TEXT PRIMARY KEY,            -- SHA-256 للتوكن
  user_id       INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  ip            TEXT,
  user_agent    TEXT,
  csrf_token    TEXT NOT NULL,
  created_at    TEXT NOT NULL DEFAULT (datetime('now')),
  expires_at    TEXT NOT NULL,
  last_seen_at  TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);
CREATE INDEX IF NOT EXISTS idx_sessions_exp  ON sessions(expires_at);

CREATE TABLE IF NOT EXISTS email_verifications (
  id          INTEGER PRIMARY KEY,
  user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  purpose     TEXT NOT NULL DEFAULT 'signup',   -- signup | reset | change_email
  token_hash  TEXT NOT NULL UNIQUE,
  new_email   TEXT,
  expires_at  TEXT NOT NULL,
  used_at     TEXT,
  created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_ev_user ON email_verifications(user_id);
CREATE INDEX IF NOT EXISTS idx_ev_hash ON email_verifications(token_hash);

CREATE TABLE IF NOT EXISTS login_attempts (
  id          INTEGER PRIMARY KEY,
  identifier  TEXT NOT NULL,
  ip          TEXT,
  success     INTEGER NOT NULL DEFAULT 0,
  created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_la_ident ON login_attempts(identifier, created_at);
CREATE INDEX IF NOT EXISTS idx_la_ip    ON login_attempts(ip, created_at);

-- ----------------------------------------------------------------
-- 3) الوسائط (ملفات مرفوعة فعليًا على القرص)
-- ----------------------------------------------------------------
CREATE TABLE IF NOT EXISTS media (
  id             INTEGER PRIMARY KEY,
  owner_id       INTEGER REFERENCES users(id) ON DELETE SET NULL,
  kind           TEXT NOT NULL CHECK (kind IN ('audio','image','video','document')),
  storage        TEXT NOT NULL DEFAULT 'local',
  path           TEXT NOT NULL,              -- مسار نسبي داخل data/uploads
  original_name  TEXT,
  mime           TEXT,
  bytes          INTEGER NOT NULL DEFAULT 0,
  width          INTEGER,
  height         INTEGER,
  duration       REAL,                        -- بالثواني
  status         TEXT NOT NULL DEFAULT 'ready'
                 CHECK (status IN ('uploading','pending','ready','rejected','removed')),
  checksum       TEXT,
  created_at     TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_media_owner ON media(owner_id, kind);
CREATE INDEX IF NOT EXISTS idx_media_kind  ON media(kind, status);

-- ----------------------------------------------------------------
-- 4) بروفايل الفنان
-- ----------------------------------------------------------------
CREATE TABLE IF NOT EXISTS artist_profiles (
  id              INTEGER PRIMARY KEY,
  user_id         INTEGER NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
  stage_name      TEXT NOT NULL,
  slug            TEXT NOT NULL UNIQUE,
  real_name       TEXT,
  cover_media_id  INTEGER REFERENCES media(id) ON DELETE SET NULL,
  avatar_media_id INTEGER REFERENCES media(id) ON DELETE SET NULL,
  tagline         TEXT,
  about           TEXT,
  city            TEXT,
  country         TEXT,
  genres          TEXT,                       -- CSV: trap, drill, ...
  phone           TEXT,                       -- رقم التواصل/العمل
  phone_public    INTEGER NOT NULL DEFAULT 1,
  social_facebook TEXT,
  social_youtube  TEXT,
  social_instagram TEXT,
  social_tiktok   TEXT,
  social_spotify  TEXT,
  social_anghami  TEXT,
  social_telegram TEXT,
  social_x        TEXT,                        -- Twitter/X
  social_website  TEXT,
  social_whatsapp TEXT,                        -- رقم واتساب
  verified        INTEGER NOT NULL DEFAULT 0,
  featured        INTEGER NOT NULL DEFAULT 0,  -- فنان مميز في الرئيسية
  allow_comments  INTEGER NOT NULL DEFAULT 1,
  total_plays     INTEGER NOT NULL DEFAULT 0,  -- عدّاد مُجمَّع
  follower_count  INTEGER NOT NULL DEFAULT 0,
  rating_count    INTEGER NOT NULL DEFAULT 0,
  rating_avg      REAL NOT NULL DEFAULT 0,
  visibility      TEXT NOT NULL DEFAULT 'public'
                  CHECK (visibility IN ('public','unlisted','private')),
  created_at      TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at      TEXT
);
CREATE INDEX IF NOT EXISTS idx_artists_featured ON artist_profiles(featured, follower_count DESC);
CREATE INDEX IF NOT EXISTS idx_artists_plays    ON artist_profiles(total_plays DESC);
CREATE INDEX IF NOT EXISTS idx_artists_name     ON artist_profiles(stage_name COLLATE NOCASE);

CREATE TABLE IF NOT EXISTS follows (
  id          INTEGER PRIMARY KEY,
  follower_id INTEGER NOT NULL REFERENCES users(id)     ON DELETE CASCADE,
  target_id   INTEGER NOT NULL REFERENCES users(id)     ON DELETE CASCADE,
  created_at  TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (follower_id, target_id),
  CHECK (follower_id <> target_id)
);
CREATE INDEX IF NOT EXISTS idx_follows_target   ON follows(target_id);
CREATE INDEX IF NOT EXISTS idx_follows_follower ON follows(follower_id, created_at DESC);

CREATE TABLE IF NOT EXISTS bookmarks (
  media_type TEXT NOT NULL CHECK (media_type IN ('track','video','post','artist')),
  media_id   INTEGER NOT NULL,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (media_type, media_id, user_id)
);

-- ----------------------------------------------------------------
-- 5) التراكات
-- ----------------------------------------------------------------
CREATE TABLE IF NOT EXISTS tracks (
  id             INTEGER PRIMARY KEY,
  artist_id      INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title          TEXT NOT NULL,
  slug           TEXT NOT NULL UNIQUE,
  description    TEXT,
  audio_media_id INTEGER NOT NULL REFERENCES media(id) ON DELETE CASCADE,
  cover_media_id INTEGER REFERENCES media(id) ON DELETE SET NULL,
  track_number   INTEGER,
  project_name   TEXT,           -- ألبوم/مختصر
  genre          TEXT,
  tags           TEXT,           -- CSV
  language       TEXT,
  explicit       INTEGER NOT NULL DEFAULT 0,
  release_date   TEXT,
  status         TEXT NOT NULL DEFAULT 'published'
                 CHECK (status IN ('draft','pending','published','removed')),
  visibility     TEXT NOT NULL DEFAULT 'public'
                 CHECK (visibility IN ('public','unlisted','private')),
  allow_comments INTEGER NOT NULL DEFAULT 1,
  play_count     INTEGER NOT NULL DEFAULT 0,
  like_count     INTEGER NOT NULL DEFAULT 0,
  comment_count  INTEGER NOT NULL DEFAULT 0,
  rating_count   INTEGER NOT NULL DEFAULT 0,
  rating_avg     REAL NOT NULL DEFAULT 0,
  created_by     INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at     TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at     TEXT
);
CREATE INDEX IF NOT EXISTS idx_tracks_artist   ON tracks(artist_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_tracks_plays    ON tracks(play_count DESC);
CREATE INDEX IF NOT EXISTS idx_tracks_new      ON tracks(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_tracks_rated    ON tracks(rating_avg, rating_count DESC);
CREATE INDEX IF NOT EXISTS idx_tracks_status   ON tracks(status, visibility);

CREATE TABLE IF NOT EXISTS track_plays (
  id          INTEGER PRIMARY KEY,
  track_id    INTEGER NOT NULL REFERENCES tracks(id) ON DELETE CASCADE,
  user_id     INTEGER REFERENCES users(id) ON DELETE SET NULL,
  session_key TEXT,                          -- بصمة الجهاز للزوار
  ip          TEXT,
  source      TEXT NOT NULL DEFAULT 'player',
  completed   INTEGER NOT NULL DEFAULT 0,
  seconds     REAL NOT NULL DEFAULT 0,
  created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_plays_unique ON track_plays(track_id, session_key);
CREATE INDEX IF NOT EXISTS idx_plays_track ON track_plays(track_id, created_at DESC);

-- ----------------------------------------------------------------
-- 6) الفيديوهات والبروموهات
-- ----------------------------------------------------------------
CREATE TABLE IF NOT EXISTS videos (
  id             INTEGER PRIMARY KEY,
  artist_id      INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  track_id       INTEGER REFERENCES tracks(id) ON DELETE SET NULL,
  title          TEXT NOT NULL,
  slug           TEXT NOT NULL UNIQUE,
  description    TEXT,
  kind           TEXT NOT NULL DEFAULT 'music_video'
                 CHECK (kind IN ('music_video','promo','advert','live','lyric')),
  video_media_id INTEGER REFERENCES media(id) ON DELETE SET NULL,
  external_url   TEXT,                       -- رابط YouTube إن وُجد
  thumb_media_id INTEGER REFERENCES media(id) ON DELETE SET NULL,
  duration       REAL,
  published_at   TEXT,
  status         TEXT NOT NULL DEFAULT 'published'
                 CHECK (status IN ('draft','pending','published','removed')),
  visibility     TEXT NOT NULL DEFAULT 'public'
                 CHECK (visibility IN ('public','unlisted','private')),
  views          INTEGER NOT NULL DEFAULT 0,
  like_count     INTEGER NOT NULL DEFAULT 0,
  comment_count  INTEGER NOT NULL DEFAULT 0,
  created_by     INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at     TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at     TEXT
);
CREATE INDEX IF NOT EXISTS idx_videos_artist ON videos(artist_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_videos_new    ON videos(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_videos_kind   ON videos(kind, status);

-- ----------------------------------------------------------------
-- 7) التفاعلات: إعجابات وتقييمات
-- ----------------------------------------------------------------
CREATE TABLE IF NOT EXISTS likes (
  target_type TEXT NOT NULL CHECK (target_type IN ('track','video','post','comment')),
  target_id   INTEGER NOT NULL,
  user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at  TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (target_type, target_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_likes_user ON likes(user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS ratings (
  id           INTEGER PRIMARY KEY,
  target_type  TEXT NOT NULL CHECK (target_type IN ('track','artist','video')),
  target_id    INTEGER NOT NULL,
  user_id      INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  stars        INTEGER NOT NULL CHECK (stars BETWEEN 1 AND 5),
  words        INTEGER CHECK (words BETWEEN 1 AND 5),   -- تقييم الكلمات
  beat         INTEGER CHECK (beat  BETWEEN 1 AND 5),   -- تقييم البيز
  flow         INTEGER CHECK (flow  BETWEEN 1 AND 5),   -- الأداء/الفلو
  review       TEXT,
  created_at   TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at   TEXT,
  UNIQUE (target_type, target_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_ratings_target ON ratings(target_type, target_id);
CREATE INDEX IF NOT EXISTS idx_ratings_user   ON ratings(user_id);

-- ----------------------------------------------------------------
-- 8) التعليقات (بتصميم شجري للردود)
-- ----------------------------------------------------------------
CREATE TABLE IF NOT EXISTS comments (
  id           INTEGER PRIMARY KEY,
  target_type  TEXT NOT NULL CHECK (target_type IN ('track','video','post','artist')),
  target_id    INTEGER NOT NULL,
  user_id      INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  parent_id    INTEGER REFERENCES comments(id) ON DELETE CASCADE,
  body         TEXT NOT NULL,
  kind         TEXT NOT NULL DEFAULT 'comment'
               CHECK (kind IN ('comment','critique')),   -- نقد فنّي مفيد
  likes        INTEGER NOT NULL DEFAULT 0,
  replies      INTEGER NOT NULL DEFAULT 0,
  status       TEXT NOT NULL DEFAULT 'visible'
               CHECK (status IN ('visible','hidden','removed')),
  edited_at    TEXT,
  created_at   TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_comments_target ON comments(target_type, target_id, status, created_at);
CREATE INDEX IF NOT EXISTS idx_comments_parent ON comments(parent_id);
CREATE INDEX IF NOT EXISTS idx_comments_user   ON comments(user_id, created_at DESC);

-- ----------------------------------------------------------------
-- 9) المنشورات (Social Feed)
-- ----------------------------------------------------------------
CREATE TABLE IF NOT EXISTS posts (
  id             INTEGER PRIMARY KEY,
  user_id        INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind           TEXT NOT NULL DEFAULT 'text'
                 CHECK (kind IN ('text','promo','music','video','image','link')),
  body           TEXT,
  link           TEXT,
  visibility     TEXT NOT NULL DEFAULT 'public'
                 CHECK (visibility IN ('public','followers','private')),
  status         TEXT NOT NULL DEFAULT 'published'
                 CHECK (status IN ('draft','published','removed')),
  like_count     INTEGER NOT NULL DEFAULT 0,
  comment_count  INTEGER NOT NULL DEFAULT 0,
  view_count     INTEGER NOT NULL DEFAULT 0,
  edited_at      TEXT,
  created_at     TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_posts_user  ON posts(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_posts_feed  ON posts(status, visibility, created_at DESC);

CREATE TABLE IF NOT EXISTS post_media (
  post_id  INTEGER NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  media_id INTEGER NOT NULL REFERENCES media(id) ON DELETE CASCADE,
  position INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (post_id, media_id)
);

CREATE TABLE IF NOT EXISTS post_reactions (
  post_id    INTEGER NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  reaction   TEXT NOT NULL DEFAULT 'fire',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (post_id, user_id)
);

-- ----------------------------------------------------------------
-- 10) المحادثات الخاصة
-- ----------------------------------------------------------------
CREATE TABLE IF NOT EXISTS conversations (
  id             INTEGER PRIMARY KEY,
  type           TEXT NOT NULL DEFAULT 'direct' CHECK (type IN ('direct','group')),
  title          TEXT,
  -- مفتاح الحوار الفردي (id الأصغر_id الأكبر) لمنع تكرار المحادثة بين نفس شخصين
  direct_key     TEXT UNIQUE,
  created_by     INTEGER REFERENCES users(id) ON DELETE SET NULL,
  last_message_id INTEGER,                    -- يُحدَّث من التطبيق (رسالة آخر نشاط)
  last_message_at TEXT,
  created_at     TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS conversation_members (
  conversation_id INTEGER NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  user_id         INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role            TEXT NOT NULL DEFAULT 'member' CHECK (role IN ('owner','member')),
  muted           INTEGER NOT NULL DEFAULT 0,
  blocked         INTEGER NOT NULL DEFAULT 0,
  last_read_at    TEXT,
  joined_at       TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (conversation_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_cm_user ON conversation_members(user_id, last_read_at);

-- (فهرس المحادثات الجماعية عند الحاجة للتوسّع)
CREATE INDEX IF NOT EXISTS idx_conv_type ON conversations(type, last_message_at DESC);

CREATE TABLE IF NOT EXISTS messages (
  id              INTEGER PRIMARY KEY,
  conversation_id INTEGER NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  sender_id       INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  body            TEXT,
  media_id        INTEGER REFERENCES media(id) ON DELETE SET NULL,
  reply_to        INTEGER REFERENCES messages(id) ON DELETE SET NULL,
  status          TEXT NOT NULL DEFAULT 'sent'
                  CHECK (status IN ('sent','delivered','read','removed')),
  created_at      TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_msg_conv ON messages(conversation_id, id DESC);

CREATE TABLE IF NOT EXISTS message_reads (
  message_id INTEGER NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  read_at    TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (message_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_mr_user ON message_reads(user_id, message_id);

-- ----------------------------------------------------------------
-- 11) الإشعارات
-- ----------------------------------------------------------------
CREATE TABLE IF NOT EXISTS notifications (
  id           INTEGER PRIMARY KEY,
  user_id      INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  actor_id     INTEGER REFERENCES users(id) ON DELETE SET NULL,
  type         TEXT NOT NULL,          -- like | comment | reply | follow | rating | message | mention | report | system
  target_type  TEXT,
  target_id    INTEGER,
  title        TEXT NOT NULL,
  body         TEXT,
  url          TEXT,
  is_read      INTEGER NOT NULL DEFAULT 0,
  created_at   TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_notif_user ON notifications(user_id, is_read, created_at DESC);

-- ----------------------------------------------------------------
-- 12) البلاغات وسجل النشاط والتدقيق
-- ----------------------------------------------------------------
CREATE TABLE IF NOT EXISTS reports (
  id           INTEGER PRIMARY KEY,
  target_type  TEXT NOT NULL CHECK (target_type IN ('user','track','video','post','comment','message','artist')),
  target_id    INTEGER NOT NULL,
  reporter_id  INTEGER REFERENCES users(id) ON DELETE SET NULL,
  reason       TEXT NOT NULL,             -- spam | harassment | copyright | explicit | hate | fake | other
  details      TEXT,
  status       TEXT NOT NULL DEFAULT 'open'
               CHECK (status IN ('open','reviewing','resolved','rejected')),
  resolved_by  INTEGER REFERENCES users(id) ON DELETE SET NULL,
  resolution   TEXT,
  created_at   TEXT NOT NULL DEFAULT (datetime('now')),
  resolved_at  TEXT
);
CREATE INDEX IF NOT EXISTS idx_reports_status ON reports(status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_reports_target ON reports(target_type, target_id);

CREATE TABLE IF NOT EXISTS blocks (
  id          INTEGER PRIMARY KEY,
  user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  blocked_id  INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at  TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (user_id, blocked_id)
);

CREATE TABLE IF NOT EXISTS audit_logs (
  id         INTEGER PRIMARY KEY,
  actor_id   INTEGER REFERENCES users(id) ON DELETE SET NULL,
  action     TEXT NOT NULL,
  target_type TEXT,
  target_id  INTEGER,
  ip         TEXT,
  meta       TEXT,                        -- JSON
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_audit_actor ON audit_logs(actor_id, created_at DESC);

CREATE TABLE IF NOT EXISTS settings (
  key        TEXT PRIMARY KEY,
  value      TEXT,
  type       TEXT NOT NULL DEFAULT 'string',
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
