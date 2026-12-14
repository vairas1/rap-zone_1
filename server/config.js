import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');

function loadDotEnv() {
  const file = path.join(root, '.env');
  if (!fs.existsSync(file)) return;
  for (const raw of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq === -1) continue;
    const key = line.slice(0, eq).trim();
    let value = line.slice(eq + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    if (process.env[key] === undefined) process.env[key] = value;
  }
}
loadDotEnv();

const bool = (v, d = false) => (v === undefined ? d : ['1', 'true', 'yes', 'on'].includes(String(v).toLowerCase()));
const int = (v, d) => (v === undefined || v === '' || Number.isNaN(Number(v)) ? d : parseInt(v, 10));

// نظام ملفات Vercel للكتابة مؤقت فقط؛ نستخدم /tmp حتى لا يفشل بدء الـ Function.
const DATA_DIR = process.env.VERCEL
  ? path.resolve(process.env.DATA_DIR || '/tmp/rapzone-data')
  : path.resolve(root, process.env.DATA_DIR || 'data');
const UPLOAD_DIR = path.join(DATA_DIR, 'uploads');

/** سرّ ثابت للتوقيع يُنشأ تلقائيًا ويُحفظ في data/.secret عند أول تشغيل */
function loadSecret() {
  if (process.env.APP_SECRET) return process.env.APP_SECRET;
  // لا يملك Vercel ملفًا دائمًا بين الـ Functions؛ استخدم قيمة ثابتة مؤقتة
  // حتى لا تفقد جلسة المستخدم عند الانتقال بين الصفحات.
  if (process.env.VERCEL) {
    return crypto.createHash('sha256')
      .update(`rap-zone:${process.env.OWNER_PASSWORD || 'set-a-real-app-secret'}`)
      .digest('hex');
  }
  const file = path.join(DATA_DIR, '.secret');
  try {
    if (fs.existsSync(file)) return fs.readFileSync(file, 'utf8').trim();
  } catch { /* نعيد التوليد أدناه */ }
  const secret = crypto.randomBytes(48).toString('hex');
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.writeFileSync(file, secret, { mode: 0o600 });
  } catch { /* بيئة بلا كتابة: نستخدم سرًّا في الذاكرة */ }
  return secret;
}

const MB = 1024 * 1024;

export const config = {
  root,
  publicDir: path.join(root, 'public'),
  dataDir: DATA_DIR,
  uploadDir: UPLOAD_DIR,
  dbFile: process.env.DB_FILE ? path.resolve(root, process.env.DB_FILE) : path.join(DATA_DIR, 'rapzone.db'),

  env: process.env.NODE_ENV || 'development',
  isProd: process.env.NODE_ENV === 'production',
  port: int(process.env.PORT, 3000),
  host: process.env.HOST || '0.0.0.0',
  baseUrl: process.env.BASE_URL || '',

  secret: loadSecret(),
  session: {
    cookie: process.env.SESSION_COOKIE || 'rz_session',
    csrfCookie: process.env.RZ_CSRF || 'rz_csrf',
    ttlDays: int(process.env.SESSION_TTL_DAYS, 30),
    rememberDays: int(process.env.SESSION_REMEMBER_DAYS, 90),
    secure: bool(process.env.COOKIE_SECURE, false),
    sameSite: process.env.COOKIE_SAMESITE || 'lax',
  },

  password: { min: int(process.env.PASSWORD_MIN, 8), bcryptCost: int(process.env.BCRYPT_COST, 12) },

  rateLimit: {
    authPer15min: int(process.env.RL_AUTH, 12),
    apiPerMin: int(process.env.RL_API, 240),
    writePerMin: int(process.env.RL_WRITE, 30),
  },

  uploads: {
    audioMaxMB: int(process.env.UP_audio_MB, 60),
    imageMaxMB: int(process.env.UP_image_MB, 12),
    videoMaxMB: int(process.env.UP_video_MB, 400),
    audioTypes: (process.env.UP_AUDIO_TYPES || 'audio/mpeg,audio/mp3,audio/mp4,audio/aac,audio/ogg,audio/opus,audio/wav,audio/x-wav,audio/webm,audio/m4a,audio/mp4a-latm').split(','),
    imageTypes: (process.env.UP_IMAGE_TYPES || 'image/jpeg,image/png,image/webp,image/gif,image/avif').split(','),
    videoTypes: (process.env.UP_VIDEO_TYPES || 'video/mp4,video/webm,video/quicktime,video/x-matroska,video/x-msvideo').split(','),
  },

  site: {
    name: process.env.SITE_NAME || 'Rap Zone',
    nameAr: process.env.SITE_NAME_AR || 'راب زون',
    tagline: process.env.SITE_TAGLINE || 'منصة فناني الراب والهيب هوب',
    supportEmail: process.env.SUPPORT_EMAIL || '',
    openRegistration: bool(process.env.OPEN_REGISTRATION, true),
    requireApproval: bool(process.env.REQUIRE_APPROVAL, false),
    itemsPerPage: int(process.env.PER_PAGE, 24),
  },
};

export function ensureDirs() {
  for (const dir of [DATA_DIR, UPLOAD_DIR, path.join(UPLOAD_DIR, 'audio'), path.join(UPLOAD_DIR, 'image'), path.join(UPLOAD_DIR, 'video'), path.join(UPLOAD_DIR, 'tmp')]) {
    fs.mkdirSync(dir, { recursive: true });
  }
}

export default config;
