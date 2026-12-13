import { Router } from 'express';
import { requireStaff, requireManager } from '../middleware/auth.js';
import { listAdminUsers, updateUserRole, updateUserStatus, resolveReport } from '../services/admin.js';
import { getPlatformStats } from '../services/admin.js';
import { listAdminReports } from '../services/admin.js';
import { reportIssue } from '../services/notifications.js';
import { listBadges, createBadge, assignBadge, removeBadge } from '../services/badges.js';
import { getSiteSettings, updateSiteSettings } from '../services/siteSettings.js';
import getDb from '../db/index.js';
import { logAudit } from '../lib/activity.js';

const router = Router();

router.get('/tracks', requireStaff, (req, res) => {
  const db = getDb();
  const rows = db.prepare(`
    SELECT t.id, t.title, t.status, t.visibility, t.created_at, t.play_count,
           u.id AS user_id, u.display_name, u.handle, ap.stage_name
    FROM tracks t
    JOIN users u ON u.id = t.artist_id
    LEFT JOIN artist_profiles ap ON ap.user_id = t.artist_id
    ORDER BY t.created_at DESC LIMIT 100
  `).all();
  res.json({ success:true, data:{ items:rows.map((r) => ({
    id:r.id, title:r.title, status:r.status, visibility:r.visibility,
    createdAt:r.created_at, playCount:r.play_count,
    artist:{id:r.user_id, displayName:r.display_name, handle:r.handle, stageName:r.stage_name}
  })) }});
});

router.patch('/tracks/:id/moderate', requireStaff, (req, res, next) => {
  try {
    const id = Number(req.params.id);
    const action = req.body?.action;
    const db = getDb();
    const track = db.prepare(`SELECT id FROM tracks WHERE id = ?`).get(id);
    if (!track) return res.status(404).json({success:false,error:{message:'التراك غير موجود'}});
    const changes = action === 'publish'
      ? { status:'published', visibility:'public' }
      : action === 'private'
        ? { status:'published', visibility:'private' }
        : action === 'hide'
          ? { status:'draft', visibility:'private' }
          : action === 'delete'
            ? { status:'removed', visibility:'private' }
            : null;
    if (!changes) return res.status(400).json({success:false,error:{message:'إجراء غير صالح'}});
    db.prepare(`UPDATE tracks SET status = ?, visibility = ?, updated_at = datetime('now') WHERE id = ?`)
      .run(changes.status, changes.visibility, id);
    logAudit(req, 'track.moderate', 'track', id, { action });
    res.json({success:true,data:{id,...changes}});
  } catch (err) { next(err); }
});

router.get('/site-settings', requireStaff, (req, res) => {
  res.json({ success: true, data: getSiteSettings() });
});

router.patch('/site-settings', requireManager, (req, res, next) => {
  try { res.json({ success: true, data: updateSiteSettings(req.body || {}, req.user.id) }); }
  catch (err) { next(err); }
});

router.get('/badges', requireStaff, (req, res) => {
  res.json({ success: true, data: { items: listBadges() } });
});

router.post('/badges', requireManager, (req, res, next) => {
  try { res.status(201).json({ success: true, data: { badge: createBadge(req.body || {}) } }); }
  catch (err) { next(err); }
});

router.post('/users/:id/badges', requireManager, (req, res, next) => {
  try {
    res.json({ success: true, data: { badges: assignBadge(Number(req.params.id), Number(req.body.badgeId), req.user.id) } });
  } catch (err) { next(err); }
});

router.delete('/users/:id/badges/:badgeId', requireManager, (req, res, next) => {
  try {
    res.json({ success: true, data: removeBadge(Number(req.params.id), Number(req.params.badgeId)) });
  } catch (err) { next(err); }
});

/** GET /api/admin/stats — إحصائيات المنصة */
router.get('/stats', requireStaff, (req, res) => {
  const stats = getPlatformStats();
  res.json({ success: true, data: stats });
});

/** GET /api/admin/users — قائمة المستخدمين */
router.get('/users', requireStaff, (req, res) => {
  const result = listAdminUsers({
    limit: Number(req.query.limit) || 50,
    offset: Number(req.query.offset) || 0,
    search: req.query.search,
    role: req.query.role,
    status: req.query.status,
  });
  res.json({ success: true, data: result });
});

/** PATCH /api/admin/users/:id/role */
router.patch('/users/:id/role', requireManager, (req, res, next) => {
  try {
    const { role } = req.body || {};
    const result = updateUserRole(req, Number(req.params.id), role);
    res.json({ success: true, data: result });
  } catch (err) { next(err); }
});

/** PATCH /api/admin/users/:id/status */
router.patch('/users/:id/status', requireManager, (req, res, next) => {
  try {
    const { status } = req.body || {};
    const result = updateUserStatus(req, Number(req.params.id), status);
    res.json({ success: true, data: result });
  } catch (err) { next(err); }
});

/** GET /api/admin/reports — قائمة البلاغات */
router.get('/reports', requireStaff, (req, res) => {
  const list = listAdminReports({ status: req.query.status || 'open' });
  res.json({ success: true, data: { items: list } });
});

/** POST /api/admin/reports/:id/resolve */
router.post('/reports/:id/resolve', requireStaff, (req, res, next) => {
  try {
    const { resolution, action } = req.body || {};
    const result = resolveReport(req, Number(req.params.id), resolution || '', action || 'resolved');
    res.json({ success: true, data: result });
  } catch (err) { next(err); }
});

/** POST /api/reports — إبلاغ عن محتوى (يتطلب تسجيل الدخول) */
import { requireAuth } from '../middleware/auth.js';

router.post('/reports', requireAuth, (req, res, next) => {
  try {
    const result = reportIssue(req, req.body || {});
    res.status(201).json({ success: true, data: result });
  } catch (err) { next(err); }
});

export default router;
