import { Router } from 'express';
import { listPosts, getPostById, createPost, updatePost, deletePost, togglePostReaction } from '../services/posts.js';
import { listComments, addComment } from '../services/comments.js';
import { requireAuth } from '../middleware/auth.js';
import { writeLimiter } from '../middleware/rateLimit.js';
import { logAudit } from '../lib/activity.js';
import { toggleLike } from '../services/likes.js';

const router = Router();

/** POST /api/comments/:id/like — إعجاب بتعليق */
router.post('/comments/:id/like', requireAuth, (req, res, next) => {
  try {
    const result = toggleLike(req.user.id, 'comment', Number(req.params.id));
    res.json({ success: true, data: result });
  } catch (err) { next(err); }
});

/** GET /api/posts — خلاصة المنشورات */
router.get('/posts', (req, res) => {
  const list = listPosts({
    limit: Number(req.query.limit) || 20,
    offset: Number(req.query.offset) || 0,
    userId: req.query.userId,
    currentUserId: req.user?.id,
  });
  res.json({ success: true, data: { items: list } });
});

/** GET /api/posts/:id — منشور */
router.get('/posts/:id', (req, res) => {
  const post = getPostById(Number(req.params.id), req.user?.id);
  if (!post) return res.status(404).json({ success: false, error: { message: 'المنشور غير موجود' } });
  res.json({ success: true, data: { post } });
});

/** POST /api/posts — منشور جديد */
router.post('/posts', requireAuth, writeLimiter, (req, res, next) => {
  try {
    const post = createPost(req.user.id, req.body || {});
    logAudit(req, 'post.create', 'post', post.id);
    res.status(201).json({ success: true, data: { post } });
  } catch (err) { next(err); }
});

/** PATCH /api/posts/:id — خصوصية أو إخفاء منشور */
router.patch('/posts/:id', requireAuth, (req, res, next) => {
  try {
    const result = updatePost(req.user.id, Number(req.params.id), req.body || {});
    res.json({ success: true, data: result });
  } catch (err) { next(err); }
});

/** DELETE /api/posts/:id — حذف منشور */
router.delete('/posts/:id', requireAuth, (req, res, next) => {
  try {
    const result = deletePost(req.user.id, Number(req.params.id));
    res.json({ success: true, data: result });
  } catch (err) { next(err); }
});

// مسار بديل للحذف للواجهات التي لا تمرر DELETE بشكل صحيح.
router.post('/posts/:id/delete', requireAuth, (req, res, next) => {
  try {
    const result = deletePost(req.user.id, Number(req.params.id));
    res.json({ success: true, data: result });
  } catch (err) { next(err); }
});

/** POST /api/posts/:id/react — تفاعل */
router.post('/posts/:id/react', requireAuth, (req, res) => {
  const reaction = togglePostReaction(req.user.id, Number(req.params.id), req.body.reaction || 'fire');
  res.json({ success: true, data: reaction });
});

/** GET /api/posts/:id/comments — تعليقات منشور */
router.get('/posts/:id/comments', (req, res) => {
  const list = listComments('post', Number(req.params.id), { limit: Number(req.query.limit) || 50 });
  res.json({ success: true, data: { items: list } });
});

/** POST /api/posts/:id/comments — إضافة تعليق على منشور */
router.post('/posts/:id/comments', requireAuth, writeLimiter, (req, res, next) => {
  try {
    const comment = addComment(req.user.id, 'post', Number(req.params.id), req.body.body || req.body.text);
    res.status(201).json({ success: true, data: { comment } });
  } catch (err) { next(err); }
});

export default router;
