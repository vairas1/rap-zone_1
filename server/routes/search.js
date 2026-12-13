import { Router } from 'express';
import { searchAll } from '../services/search.js';

const router = Router();

/** GET /api/search?q=... */
router.get('/', (req, res) => {
  const query = String(req.query.q || '').trim();
  if (query.length < 2) {
    return res.json({ success: true, data: { artists: [], tracks: [], videos: [], posts: [] } });
  }
  const results = searchAll(query, 12);
  res.json({ success: true, data: results });
});

export default router;