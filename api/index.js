let handler;
try {
  const { default: createApp } = await import('../server/app.js');
  // Vercel يستدعي Express كـ Serverless Function.
  handler = createApp();
} catch (error) {
  console.error('Rap Zone Vercel boot error:', error);
  handler = (req, res) => res.status(500).json({
    success: false,
    error: { code: 'VERCEL_BOOT_ERROR', message: error?.message || 'تعذر تشغيل الخادم' },
  });
}

export default handler;
