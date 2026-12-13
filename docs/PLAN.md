# Rap Zone — خطة المشروع

منصة اجتماعية متخصصة بموسيقى الراب والهيب هوب: استكشاف فنانيين، تراكات مع مشغّل صوتي، فيديوهات
وبروموهات، تقييمات وتعليقات، منشورات (Social Feed)، محادثات خاصة، إحصائيات، ولوحة تحكم إدارة.

## 1. التقنيات المختارة

| الطبقة | التقنية | السبب |
|---|---|---|
| الخادم | Node.js + Express 5 | بيئة متوفرة، دعم async،/ecosystem واسع |
| قاعدة البيانات | SQLite عبر `better-sqlite3` | ملف واحد بلا خادم خارجي، معاملات سريعة، قابلة للنقل لاحقًا إلى Postgres/MySQL |
| المصادقة | جلساتServer-side (cookie `HttpOnly`) + `bcryptjs` | تسجيل دخول حقيقي وآمن بلا اعتماد على خدمات خارجية |
| رفع الملفات | `multer` | رفع متعدد (صوت/صورة/فيديو) لمجلد `data/uploads` |
| معالجة الصور | `sharp` | توليد مصغّرات الأغلفة والصور الشخصية |
| الواجهة | HTML + CSS + Vanilla JS (ES modules) | سريعة، بدون خطوة بناء، سهولة الصيانة |
| المشغّل الصوتي | Web Audio + `<audio>` مخصص | مشغّل ثابت أسفل الصفحة لكل المنصة |

العملة العربية (RTL) من الأصل في التصميم: `dir="rtl"` وخطوط تناسب العربية مع طابع Hip-Hop.

## 2. بنية المجلدات

```
rap-zone/
├── package.json
├── .env.example
├── README.md
├── docs/
│   └── DATABASE.md          ← توثيق مخطط قاعدة البيانات
├── server/
│   ├── index.js             ← نقطة التشغيل و تركيب كل شيء
│   ├── app.js              ← مصنع تطبيق Express (قابلا للاختبار)
│   ├── config.js           ← إعدادات + تحميل .env
│   ├── db/
│   │   ├── index.js         ← الاتصال + ترحيلات (migrations)
│   │   ├── schema.sql       ← مخطط قاعدة البيانات
│   │   └── seed.js          ← بذور أولية حقيقية (فئات/إعدادات) فقط، لا بيانات وهمية
│   ├── lib/                 ← أدوات مساعدة
│   │   ├── errors.js  validate.js  security.js  sessions.js  uploads.js
│   │   ├── permissions.js  activity.js  slug.js  media.js
│   ├── routes/              ← طبقة HTTP (تتحقق وترد فقط)
│   │   ├── auth.js  artists.js  tracks.js  videos.js  posts.js  comments.js
│   │   ├── ratings.js  chat.js  notifications.js  reports.js  stats.js
│   │   ├── search.js  feed.js  admin.js  pages.js  uploads.js
│   ├── services/            ← منطق العمل والوصول للبيانات
│   │   ├── users.js  artists.js  tracks.js  videos.js  posts.js  comments.js
│   │   ├── ratings.js  chats.js  notifications.js  reports.js  stats.js
│   │   └── search.js  settings.js
│   ├── cli/                 ← أدوات سطر الأوامر
│   │   ├── setup.js  migrate.js  seed.js  whoami.js  reset-password.js
│   ├── data/                ← (يُنشأ) قاعدة البيانات + الرفع
│   └── tests/               ← اختبارات التكامل
└── public/
    ├── index.html               ← الرئيسية
    ├── artists.html  artist.html  tracks.html  track.html  videos.html
    ├── feed.html  post.html  messages.html  discover.html
    ├── login.html  register.html  upload.html  dashboard.html  stats.html
    ├── settings.html  profile.html  about.html  search.html  reports.html(→admin)
    ├── admin.html               ← لوحة تحكم الإدارة
    ├── css/  reset.css tokens.css base.css layout.css components.css pages.css
    ├── js/   api.js dom.js icons.js store.js player.js auth.js ui/*
    │         pages/*            ← منطق كل صفحة
    └── assets/ svg logo / covers placeholders
```

## 3. قاعدة البيانات (ملخّص — التفاصيل في docs/DATABASE.md)

جداول أساسية:

- `users` — كل حساب (زائر مسجّل / فنان / مشرف / مدير عام / مالك).
- `sessions` — جلسات الدخول (توكن مجزّأ، انتهاء، IP/UA).
- `artist_profiles` — بروفايل الفنان (غطاء، نبذة، روابط تواصل، هاتف العمل).
- `tracks` + `track_plays` — التراكات وعدد الاستماع الفعلي.
- `videos` — فيديو كليب / برومو / إعلان.
- `media` — الملفات المرفوعة (صورة/صوت/فيديو) مع الحالة والملكية.
- `posts` + `post_media` + `post_reactions` — المنشوراتSocial Feed.
- `ratings` (نجمة 1..5 مع مكونات: كلمات/بيز/أداء) — للتراكات والفنانين.
- `comments` (بردود شجرية `parent_id`) + `comment_likes`.
- `follows` — المتابعون.
- `conversations` + `conversation_members` + `messages` + `message_reads` — المحادثات.
- `notifications`.
- `reports` — البلاغات على المحتوى.
- `roles` / `permissions` / `role_permissions` — صلاحيات الأدوار.
- `audit_logs` + `activity_log` — سجل إداري/نشاط.
- `settings` — إعدادات المنصة.

ملاحظات الأمان: كلمات المرور bcrypt (cost 12)، توكن الجلسة عشوائي 32B مخزّن SHA-256،
Cookie `HttpOnly + SameSite=Lax + Secure`، حماية CSRF للنماذج POST، حدّ لطلبات الرفع
والمحتوى، تحقق من الصلاحيات على الخادم في كل عملية، تعقيم المخرجات في الواجهة.

## 4. الهوية البصرية

- الألوان: أسود `#08070B` / رمادي فحمي `#121018` / بنفسجي أساسي `#7C3AED` و `#A855F7`
  وتوهج `#C084FC` + لمسات `#22D3EE` للعناصر التفاعلية.
- الخط: `Cairo` / `Tajawal` للعربية (مع بديل نظامي) وعناوين عريضة بطريقة Tag/Graffiti نظيفة.
- العناصر: زجاجية داكنة، توهج بنفسجي، بطاقات ميديا، شريط تقدّم صوتي، Waveform بسيط،
  حركات `transform/opacity` فقط مع احترام `prefers-reduced-motion`.
- Responsive: Mobile-first، قائمة جوّال، شبكة تتكيّف (1/2/3/4 أعمدة)، مشغّل ثابت أسفل.

## 5. المراحل وحالتها

1. ✅تهيئة المشروع + الاعتماديات.
2. ✅قاعدة البيانات: المخطط + الترحيلات + CLI (`setup`, `migrate`).
3. ✅الخادم: الجلسة/المصادقة/الصلاحيات/الرفع.
4. APIs: الفنانون، التراكات، الفيديوهات، التعليقات، التقييمات، المنشورات، المحادثات،
   البلاغات، الإحصائيات، البحث، الإدارة.
5. الواجهات العامة + مشغّل الصوت.
6. لوحة التحكم + الإحصائيات + إدارة المستخدمين والأدوار.
7. الاختبارات النهائية والتشغيل.

> لا تُستخدم بيانات تجريبية كمحتوى حقيقي: قاعدة البيانات تبدأ فارغة، وأداة `seed`
> تُشغَّل يدويًا فقط ولتجربة الواجهة، والفنان الأول يُنشأ عبر `npm run setup`.
