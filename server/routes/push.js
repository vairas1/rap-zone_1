import { Router } from 'express';
import { requireAuth } from '../middleware/auth.js';
import { getPushPublicKey, savePushSubscription } from '../lib/push.js';

const router = Router();
router.get('/public-key', (req, res) => res.json({ success:true, data:{ publicKey:getPushPublicKey() } }));
router.post('/subscribe', requireAuth, (req, res, next) => {
  try { res.json({ success:true, data:savePushSubscription(req.user.id, req.body) }); }
  catch (err) { next(err); }
});
export default router;
