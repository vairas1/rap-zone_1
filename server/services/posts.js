import getDb from '../db/index.js';
import { sanitizeText } from '../lib/security.js';
import { notify } from '../lib/activity.js';
import { ValidationError, NotFoundError, ForbiddenError } from '../lib/errors.js';
import { getUserBadges } from './badges.js';

export function listPosts(options = {}) {
  const db = getDb();
  const limit = Math.min(options.limit || 20, 50);
  const offset = options.offset || 0;
  const userId = options.userId ? Number(options.userId) : null;
  const currentUserId = options.currentUserId ? Number(options.currentUserId) : null;

  let query = `
    SELECT p.*,
           u.display_name, u.handle, u.is_artist,
           r.name_ar as role_name_ar,
           m.path as avatar_path,
           ap.stage_name, ap.slug as artist_slug
    FROM posts p
    JOIN users u ON p.user_id = u.id
    JOIN roles r ON u.role_id = r.id
    LEFT JOIN media m ON u.avatar_media_id = m.id
    LEFT JOIN artist_profiles ap ON u.id = ap.user_id
    WHERE p.status = 'published' AND p.visibility = 'public'
  `;
  const params = [];

  if (userId) {
    query += ` AND p.user_id = ?`;
    params.push(userId);
  }

  if (currentUserId) {
    query = query.replace(
      `WHERE p.status = 'published' AND p.visibility = 'public'`,
      `WHERE p.status = 'published' AND (p.visibility = 'public' OR (p.visibility = 'private' AND p.user_id = ?))`
    );
    params.unshift(currentUserId);
  }
  query += ` ORDER BY p.created_at DESC LIMIT ? OFFSET ?`;
  params.push(limit, offset);

  const rows = db.prepare(query).all(...params);

  return rows.map(r => {
    let isLiked = false;
    let reaction = null;

    if (currentUserId) {
      const rx = db.prepare(`SELECT reaction FROM post_reactions WHERE post_id = ? AND user_id = ?`).get(r.id, currentUserId);
      if (rx) {
        isLiked = true;
        reaction = rx.reaction;
      }
    }

    // جلب وسائط المنشور إن وجد
    const mediaRows = db.prepare(`
      SELECT m.id, m.kind, m.path, m.original_name, m.width, m.height
      FROM post_media pm
      JOIN media m ON pm.media_id = m.id
      WHERE pm.post_id = ?
      ORDER BY pm.position ASC
    `).all(r.id);

    return formatPost(r, mediaRows, { isLiked, reaction });
  });
}

export function getPostById(postId, currentUserId = null) {
  const db = getDb();
  const row = db.prepare(`
    SELECT p.*,
           u.display_name, u.handle, u.is_artist,
           r.name_ar as role_name_ar,
           m.path as avatar_path,
           ap.stage_name, ap.slug as artist_slug
    FROM posts p
    JOIN users u ON p.user_id = u.id
    JOIN roles r ON u.role_id = r.id
    LEFT JOIN media m ON u.avatar_media_id = m.id
    LEFT JOIN artist_profiles ap ON u.id = ap.user_id
    WHERE p.id = ? AND p.status = 'published'
  `).get(postId);

  if (!row) return null;

  let isLiked = false;
  let reaction = null;
  if (currentUserId) {
    const rx = db.prepare(`SELECT reaction FROM post_reactions WHERE post_id = ? AND user_id = ?`).get(postId, currentUserId);
    if (rx) {
      isLiked = true;
      reaction = rx.reaction;
    }
  }

  const mediaRows = db.prepare(`
    SELECT m.id, m.kind, m.path, m.original_name, m.width, m.height
    FROM post_media pm
    JOIN media m ON pm.media_id = m.id
    WHERE pm.post_id = ?
    ORDER BY pm.position ASC
  `).all(postId);

  return formatPost(row, mediaRows, { isLiked, reaction });
}

export function createPost(userId, input) {
  const body = sanitizeText(input.body || '', 5000);
  const mediaIds = Array.isArray(input.mediaIds) ? input.mediaIds : (input.mediaId ? [input.mediaId] : []);
  const kind = ['text', 'promo', 'music', 'video', 'image', 'link'].includes(input.kind) ? input.kind : 'text';
  const link = sanitizeText(input.link || '', 500);

  if (!body && !mediaIds.length && !link) {
    throw new ValidationError('المنشور يجب أن يحتوي على نص أو صورة/ملف أو رابط');
  }

  const db = getDb();
  let postId = null;

  const tx = db.transaction(() => {
    const res = db.prepare(`
      INSERT INTO posts (user_id, kind, body, link, visibility, status)
      VALUES (?, ?, ?, ?, 'public', 'published')
    `).run(userId, kind, body, link);

    postId = res.lastInsertRowid;

    // ربط الوسائط
    const insertPm = db.prepare(`INSERT INTO post_media (post_id, media_id, position) VALUES (?, ?, ?)`);
    let pos = 0;
    for (const mId of mediaIds) {
      if (mId) {
        insertPm.run(postId, Number(mId), pos);
        pos++;
      }
    }
  });

  tx();
  return getPostById(postId, userId);
}

export function updatePost(userId, postId, input = {}) {
  const db = getDb();
  const post = db.prepare(`SELECT id, user_id, status FROM posts WHERE id = ?`).get(postId);
  if (!post) throw new NotFoundError('المنشور غير موجود');
  if (post.user_id !== userId) throw new ForbiddenError('لا تملك صلاحية تعديل هذا المنشور');

  if (input.action === 'hide') {
    db.prepare(`UPDATE posts SET status = 'removed', edited_at = datetime('now') WHERE id = ?`).run(postId);
  } else {
    const visibility = input.visibility === 'private' ? 'private' : 'public';
    db.prepare(`UPDATE posts SET visibility = ?, status = 'published', edited_at = datetime('now') WHERE id = ?`)
      .run(visibility, postId);
  }
  return { id: postId, visibility: input.action === 'hide' ? 'hidden' : (input.visibility === 'private' ? 'private' : 'public') };
}

export function deletePost(userId, postId) {
  const db = getDb();
  const post = db.prepare(`SELECT id, user_id FROM posts WHERE id = ?`).get(postId);
  if (!post) throw new NotFoundError('المنشور غير موجود');
  if (post.user_id !== userId) throw new ForbiddenError('لا تملك صلاحية حذف هذا المنشور');
  db.prepare(`UPDATE posts SET status = 'removed', edited_at = datetime('now') WHERE id = ?`).run(postId);
  return { id: postId, deleted: true };
}

export function togglePostReaction(userId, postId, reaction = 'fire') {
  const db = getDb();
  const post = db.prepare(`SELECT user_id FROM posts WHERE id = ? AND status = 'published'`).get(postId);
  if (!post) throw new NotFoundError('المنشور غير موجود');

  const existing = db.prepare(`SELECT reaction FROM post_reactions WHERE post_id = ? AND user_id = ?`).get(postId, userId);

  let active = false;
  const tx = db.transaction(() => {
    if (existing) {
      db.prepare(`DELETE FROM post_reactions WHERE post_id = ? AND user_id = ?`).run(postId, userId);
      db.prepare(`UPDATE posts SET like_count = max(0, like_count - 1) WHERE id = ?`).run(postId);
      active = false;
    } else {
      db.prepare(`INSERT INTO post_reactions (post_id, user_id, reaction) VALUES (?, ?, ?)`).run(postId, userId, reaction);
      db.prepare(`UPDATE posts SET like_count = like_count + 1 WHERE id = ?`).run(postId);
      active = true;
    }
  });

  tx();

  if (active && post.user_id !== userId) {
    notify(post.user_id, userId, 'like', 'تفاعل جديد على منشورك', null, `/post.html?id=${postId}`, 'post', postId);
  }

  const updated = db.prepare(`SELECT like_count FROM posts WHERE id = ?`).get(postId);
  return { active, likeCount: updated ? updated.like_count : 0, reaction };
}

function formatPost(r, mediaRows = [], extra = {}) {
  return {
    id: r.id,
    kind: r.kind || 'text',
    body: r.body,
    link: r.link,
    visibility: r.visibility || 'public',
    status: r.status || 'published',
    likeCount: r.like_count || 0,
    commentCount: r.comment_count || 0,
    viewCount: r.view_count || 0,
    createdAt: r.created_at,
    user: {
      id: r.user_id,
      displayName: r.display_name,
      handle: r.handle,
      isArtist: Boolean(r.is_artist),
      roleNameAr: r.role_name_ar,
      avatarUrl: r.avatar_path ? '/uploads/' + r.avatar_path : null,
      artistStageName: r.stage_name || null,
      artistSlug: r.artist_slug || null,
      badges: getUserBadges(r.user_id),
    },
    media: mediaRows.map(m => ({
      id: m.id,
      kind: m.kind,
      url: '/uploads/' + m.path,
      originalName: m.original_name,
      width: m.width,
      height: m.height,
    })),
    isLiked: Boolean(extra.isLiked),
    reaction: extra.reaction || null,
  };
}
