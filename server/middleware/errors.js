import { AppError } from '../lib/errors.js';
import config from '../config.js';

export function errorHandler(err, req, res, next) {
  if (res.headersSent) {
    return next(err);
  }

  const isDev = config.env === 'development' || Boolean(process.env.VERCEL);

  if (err instanceof AppError) {
    return res.status(err.statusCode).json({
      success: false,
      error: {
        code: err.code,
        message: err.message,
        details: err.details || undefined,
      },
    });
  }

  // خطأ رفع ملفات multer
  if (err.name === 'MulterError') {
    let msg = 'خطأ أثناء رفع الملف';
    if (err.code === 'LIMIT_FILE_SIZE') msg = 'حجم الملف أضخم من الحد المسموح به';
    return res.status(400).json({
      success: false,
      error: { code: 'FILE_TOO_LARGE', message: msg, details: err.message },
    });
  }

  console.error('خطأ غير متوقع بالخادم:', err);

  return res.status(500).json({
    success: false,
    error: {
      code: 'INTERNAL_SERVER_ERROR',
      message: 'حدث خطأ داخلي في الخادم، يرجى المحاولة لاحقًا',
      stack: isDev ? err.stack : undefined,
    },
  });
}
