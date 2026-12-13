import { Router } from 'express';
import { getOrCreateDirectConversation, listUserConversations, getConversationDetails, sendMessage, listMessages } from '../services/chats.js';
import { requireAuth } from '../middleware/auth.js';
import { writeLimiter } from '../middleware/rateLimit.js';
import { ValidationError } from '../lib/errors.js';

const router = Router();

/** GET /api/chat/conversations — محادثات المستخدم */
router.get('/conversations', requireAuth, (req, res) => {
  const list = listUserConversations(req.user.id);
  res.json({ success: true, data: { items: list } });
});

/** GET /api/chat/conversations/:id — تفاصيل محادثة */
router.get('/conversations/:id', requireAuth, (req, res) => {
  const conv = getConversationDetails(Number(req.params.id), req.user.id);
  res.json({ success: true, data: { conversation: conv } });
});

/** POST /api/chat/dm/:userId — إنشاء محادثة مباشرة مع مستخدم */
router.post('/dm/:userId', requireAuth, (req, res, next) => {
  try {
    const conv = getOrCreateDirectConversation(req.user.id, Number(req.params.userId));
    res.status(201).json({ success: true, data: { conversation: conv } });
  } catch (err) { next(err); }
});

/** GET /api/chat/messages/:convId — رسائل محادثة */
router.get('/messages/:convId', requireAuth, (req, res) => {
  const limit = Math.min(Number(req.query.limit) || 50, 100);
  const before = req.query.before ? Number(req.query.before) : null;
  const msgs = listMessages(Number(req.params.convId), req.user.id, limit, before);
  res.json({ success: true, data: { items: msgs } });
});

/** POST /api/chat/messages/:convId — إرسال رسالة */
router.post('/messages/:convId', requireAuth, writeLimiter, (req, res, next) => {
  try {
    const { body, mediaId } = req.body || {};
    const msg = sendMessage(req.user.id, Number(req.params.convId), body, mediaId);
    res.status(201).json({ success: true, data: { message: msg } });
  } catch (err) { next(err); }
});

export default router;