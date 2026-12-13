import express from 'express';
import cookieParser from 'cookie-parser';
import path from 'node:path';
import config, { ensureDirs } from './config.js';
import { attachAuthSession } from './middleware/auth.js';
import { errorHandler } from './middleware/errors.js';

// المسارات
import authRoutes from './routes/auth.js';
import artistsRoutes from './routes/artists.js';
import tracksRoutes from './routes/tracks.js';
import videosRoutes from './routes/videos.js';
import postsRoutes from './routes/posts.js';
import chatRoutes from './routes/chat.js';
import searchRoutes from './routes/search.js';
import uploadsRoutes from './routes/uploads.js';
import adminRoutes from './routes/admin.js';
import siteRoutes from './routes/site.js';
import pushRoutes from './routes/push.js';

export function createApp() {
  const app = express();

  // Middeware أساسي
  app.use(express.json({ limit: '10mb' }));
  app.use(express.urlencoded({ extended: true, limit: '10mb' }));
  app.use(cookieParser());
  app.use(attachAuthSession);
  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'SAMEORIGIN');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    if (config.isProd) res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method)) {
      const origin = req.headers.origin;
      const fetchSite = req.headers['sec-fetch-site'];
      if (origin) {
        try {
          if (new URL(origin).host !== req.get('host')) {
            return res.status(403).json({ success: false, error: { code: 'CROSS_SITE_REQUEST', message: 'الطلب من مصدر غير مسموح' } });
          }
        } catch {
          return res.status(403).json({ success: false, error: { code: 'INVALID_ORIGIN', message: 'مصدر الطلب غير صالح' } });
        }
      }
      if (fetchSite === 'cross-site') {
        return res.status(403).json({ success: false, error: { code: 'CROSS_SITE_REQUEST', message: 'الطلب من مصدر غير مسموح' } });
      }
    }
    next();
  });

  // Serve uploaded files
  app.use('/uploads', express.static(config.uploadDir, {
    maxAge: '1y',
    setHeaders: (res, filePath) => {
      if (filePath.endsWith('.mp3') || filePath.endsWith('.wav') || filePath.endsWith('.ogg') || filePath.endsWith('.m4a')) {
        res.setHeader('Accept-Ranges', 'bytes');
      }
    }
  }));

  // Serve static assets from public folder, except HTML pages which are handled by express below for SPA fallback
  const publicDir = path.join(config.root, 'public');
  const assetCache = config.isProd ? '1y' : 0;
  const devCache = config.isProd ? '1d' : 0;
  app.use('/assets', express.static(path.join(publicDir, 'assets'), { maxAge: assetCache }));
  app.use('/css', express.static(path.join(publicDir, 'css'), { maxAge: devCache }));
  app.use('/js', express.static(path.join(publicDir, 'js'), { maxAge: devCache }));
  app.use(express.static(publicDir, {
    maxAge: '1h',
    setHeaders: (res, filePath) => {
      if (filePath.endsWith('.html')) {
        res.setHeader('Cache-Control', 'no-cache');
      }
    }
  }));

  // API routes
  app.use('/api/auth', authRoutes);
  app.use('/api', artistsRoutes);
  app.use('/api/tracks', tracksRoutes);
  app.use('/api/videos', videosRoutes);
  app.use('/api', postsRoutes);
  app.use('/api/chat', chatRoutes);
  app.use('/api/search', searchRoutes);
  app.use('/api/uploads', uploadsRoutes);
  app.use('/api/admin', adminRoutes);
  app.use('/api/site', siteRoutes);
  app.use('/api/push', pushRoutes);

  app.get('/health', (req, res) => res.json({ ok: true, service: 'rap-zone' }));

  // SPA fallback for all non-API routes - serve index.html for client-side routing
  app.get(/^\/(?!api\/|uploads\/|assets\/|css\/|js\/)/, (req, res) => {
    res.sendFile(path.join(publicDir, 'index.html'));
  });

  // Error handler
  app.use(errorHandler);

  return app;
}

export default createApp;
