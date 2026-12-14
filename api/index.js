let handlerPromise;

export default async function vercelHandler(req, res) {
  try {
    if (!handlerPromise) {
      handlerPromise = import('../server/app.js').then(({ default: createApp }) => createApp());
    }
    const handler = await handlerPromise;
    return handler(req, res);
  } catch (error) {
    console.error('Rap Zone Vercel function error:', error);
    return res.status(500).json({
      success: false,
      error: {
        code: 'VERCEL_FUNCTION_ERROR',
        message: error?.message || 'تعذر تشغيل الخادم',
        stack: process.env.VERCEL ? error?.stack : undefined,
      },
    });
  }
}
