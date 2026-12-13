import { Router } from 'express';
import { getSiteSettings } from '../services/siteSettings.js';

const router = Router();
router.get('/settings', (req, res) => res.json({ success: true, data: getSiteSettings() }));
export default router;
