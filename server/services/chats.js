import getDb from '../db/index.js';
import { sanitizeText } from '../lib/security.js';
import { notify } from '../lib/activity.js';
import { notifyUserPush } from '../lib/push.js';
import { ValidationError, NotFoundError, ForbiddenError } from '../lib/errors.js';

export function getOrCreateDirectConversation(userId, targetUserId) {
  if (userId === targetUserId) {
    throw new ValidationError('لا يمكنك إنشاء محادثة مع نفسك');
  }

  const db = getDb();
  const targetUser = db.prepare(`SELECT id, display_name, handle FROM users WHERE id = ? AND status = 'active'`).get(targetUserId);
  if (!targetUser) throw new NotFoundError('المستخدم غير موجود');
  const follows = db.prepare(`
    SELECT 1 FROM follows
    WHERE follower_id = ? AND target_id = ?
  `).get(userId, targetUserId);
  if (!follows) throw new ForbiddenError('يجب متابعة العضو أولًا لبدء المحادثة');

  // إنشاء مفتاح فريد مبني على المعرفات المرتبة (الأصغر_الأكبر)
  const minId = Math.min(userId, targetUserId);
  const maxId = Math.max(userId, targetUserId);
  const directKey = `${minId}_${maxId}`;

  let conv = db.prepare(`SELECT * FROM conversations WHERE direct_key = ?`).get(directKey);

  if (!conv) {
    const tx = db.transaction(() => {
      const res = db.prepare(`
        INSERT INTO conversations (type, direct_key, created_by)
        VALUES ('direct', ?, ?)
      `).run(directKey, userId);

      const convId = res.lastInsertRowid;

      db.prepare(`INSERT INTO conversation_members (conversation_id, user_id, role) VALUES (?, ?, 'owner')`).run(convId, userId);
      db.prepare(`INSERT INTO conversation_members (conversation_id, user_id, role) VALUES (?, ?, 'member')`).run(convId, targetUserId);

      conv = db.prepare(`SELECT * FROM conversations WHERE id = ?`).get(convId);
    });
    tx();
  }

  return getConversationDetails(conv.id, userId);
}

export function listUserConversations(userId) {
  const db = getDb();
  const rows = db.prepare(`
    SELECT c.*,
           cm.last_read_at, cm.muted,
           m.id as last_msg_id, m.body as last_msg_body, m.created_at as last_msg_time,
           m.sender_id as last_msg_sender,
           (SELECT COUNT(*) FROM messages msg
             WHERE msg.conversation_id = c.id
               AND msg.sender_id <> ?
                AND datetime(msg.created_at) > datetime(coalesce(cm.last_read_at, '1970-01-01 00:00:00'))) as unread_count
    FROM conversation_members cm
    JOIN conversations c ON cm.conversation_id = c.id
    LEFT JOIN messages m ON m.id = c.last_message_id
    WHERE cm.user_id = ?
    ORDER BY coalesce(c.last_message_at, c.created_at) DESC
    LIMIT 200
  `).all(userId, userId);

  return rows.map(r => formatConversationSummary(r, userId));
}

export function getConversationDetails(convId, userId) {
  const db = getDb();
  const member = db.prepare(`SELECT * FROM conversation_members WHERE conversation_id = ? AND user_id = ?`).get(convId, userId);
  if (!member) throw new ForbiddenError('غير مسموح لك بعرض هذه المحادثة');

  const conv = db.prepare(`SELECT * FROM conversations WHERE id = ?`).get(convId);

  // جلب الطرف الآخر إن كانت محادثة فردية
  const otherMember = db.prepare(`
    SELECT cm.user_id, u.display_name, u.handle, u.is_artist, m.path as avatar_path, ap.stage_name, ap.slug as artist_slug
    FROM conversation_members cm
    JOIN users u ON cm.user_id = u.id
    LEFT JOIN media m ON u.avatar_media_id = m.id
    LEFT JOIN artist_profiles ap ON u.id = ap.user_id
    WHERE cm.conversation_id = ? AND cm.user_id <> ?
  `).get(convId, userId);

  return {
    id: conv.id,
    type: conv.type,
    title: conv.title || (otherMember ? otherMember.display_name : 'محادثة'),
    otherUser: otherMember ? {
      id: otherMember.user_id,
      displayName: otherMember.display_name,
      handle: otherMember.handle,
      isArtist: Boolean(otherMember.is_artist),
      avatarUrl: otherMember.avatar_path ? '/uploads/' + otherMember.avatar_path : null,
      artistStageName: otherMember.stage_name || null,
      artistSlug: otherMember.artist_slug || null,
    } : null,
    lastMessageAt: conv.last_message_at,
    createdAt: conv.created_at,
  };
}

export function sendMessage(userId, convId, body, mediaId = null) {
  const text = sanitizeText(body || '', 4000);
  if (!text && !mediaId) throw new ValidationError('لا يمكن إرسال رسالة فارغة');

  const db = getDb();
  const member = db.prepare(`SELECT * FROM conversation_members WHERE conversation_id = ? AND user_id = ?`).get(convId, userId);
  if (!member) throw new ForbiddenError('غير مسموح لك بالمشاركة في هذه المحادثة');

  let messageId = null;
  const now = new Date().toISOString();

  const tx = db.transaction(() => {
    const res = db.prepare(`
      INSERT INTO messages (conversation_id, sender_id, body, media_id, status, created_at)
      VALUES (?, ?, ?, ?, 'sent', ?)
    `).run(convId, userId, text, mediaId ? Number(mediaId) : null, now);

    messageId = res.lastInsertRowid;

    // تحديث المحادثة
    db.prepare(`
      UPDATE conversations
      SET last_message_id = ?, last_message_at = ?
      WHERE id = ?
    `).run(messageId, now, convId);

    // تحديث وقت القراءة للراسل تلقائيًا
    db.prepare(`UPDATE conversation_members SET last_read_at = ? WHERE conversation_id = ? AND user_id = ?`).run(now, convId, userId);
  });

  tx();

  // إشعار الأعضاء الآخرين
  const otherMembers = db.prepare(`SELECT user_id FROM conversation_members WHERE conversation_id = ? AND user_id <> ?`).all(convId, userId);
  const sender = db.prepare(`SELECT display_name FROM users WHERE id = ?`).get(userId);

  for (const om of otherMembers) {
    notify(
      om.user_id,
      userId,
      'message',
      `رسالة جديدة من ${sender ? sender.display_name : 'مستخدم'}`,
      text ? text.slice(0, 80) : 'أرسل مرفقًا',
      `/messages.html?conv=${convId}`,
      'message',
      messageId
    );
    // Web Push اختياري؛ فشل الاشتراك لا يمنع حفظ الرسالة أو ظهورها داخل الشات.
    notifyUserPush(om.user_id, {
      type: 'chat_message',
      title: `رسالة جديدة من ${sender ? sender.display_name : 'عضو'}`,
      body: text ? text.slice(0, 120) : 'أرسل مرفقًا',
      url: `/messages.html?user=${userId}`,
      conversationId: Number(convId),
    }).catch(() => {});
  }

  return getMessageById(messageId);
}

export function listMessages(convId, userId, limit = 50, beforeId = null) {
  const db = getDb();
  const member = db.prepare(`SELECT * FROM conversation_members WHERE conversation_id = ? AND user_id = ?`).get(convId, userId);
  if (!member) throw new ForbiddenError('غير مسموح لك بعرض رسائل هذه المحادثة');

  let query = `
    SELECT m.*,
           u.display_name as sender_name, u.handle as sender_handle,
           ma.path as avatar_path,
           med.path as media_path, med.kind as media_kind, med.original_name as media_name
    FROM messages m
    JOIN users u ON m.sender_id = u.id
    LEFT JOIN media ma ON u.avatar_media_id = ma.id
    LEFT JOIN media med ON m.media_id = med.id
    WHERE m.conversation_id = ? AND m.status <> 'removed'
  `;
  const params = [convId];

  if (beforeId) {
    query += ` AND m.id < ?`;
    params.push(beforeId);
  }

  query += ` ORDER BY m.id DESC LIMIT ?`;
  params.push(Math.min(limit, 100));

  const rows = db.prepare(query).all(...params);

  // تحديث آخر قراءة للمستخدم
  db.prepare(`UPDATE conversation_members SET last_read_at = datetime('now') WHERE conversation_id = ? AND user_id = ?`).run(convId, userId);

  return rows.reverse().map(formatMessage);
}

function getMessageById(id) {
  const db = getDb();
  const r = db.prepare(`
    SELECT m.*,
           u.display_name as sender_name, u.handle as sender_handle,
           ma.path as avatar_path,
           med.path as media_path, med.kind as media_kind, med.original_name as media_name
    FROM messages m
    JOIN users u ON m.sender_id = u.id
    LEFT JOIN media ma ON ma.id = u.avatar_media_id
    LEFT JOIN media med ON med.id = m.media_id
    WHERE m.id = ?
  `).get(id);

  return formatMessage(r);
}

function formatConversationSummary(r, currentUserId) {
  const db = getDb();
  const otherMember = db.prepare(`
    SELECT cm.user_id, u.display_name, u.handle, u.is_artist, m.path as avatar_path, ap.stage_name, ap.slug as artist_slug
    FROM conversation_members cm
    JOIN users u ON cm.user_id = u.id
    LEFT JOIN media m ON u.avatar_media_id = m.id
    LEFT JOIN artist_profiles ap ON u.id = ap.user_id
    WHERE cm.conversation_id = ? AND cm.user_id <> ?
  `).get(r.id, currentUserId);

  return {
    id: r.id,
    type: r.type,
    title: r.title || (otherMember ? otherMember.display_name : 'محادثة'),
    otherUser: otherMember ? {
      id: otherMember.user_id,
      displayName: otherMember.display_name,
      handle: otherMember.handle,
      isArtist: Boolean(otherMember.is_artist),
      avatarUrl: otherMember.avatar_path ? '/uploads/' + otherMember.avatar_path : null,
      artistStageName: otherMember.stage_name || null,
      artistSlug: otherMember.artist_slug || null,
    } : null,
    lastMessage: r.last_msg_body ? {
      body: r.last_msg_body,
      createdAt: r.last_msg_time,
      isSelf: r.last_msg_sender === currentUserId,
    } : null,
    unreadCount: r.unread_count || 0,
    lastMessageAt: r.last_message_at || r.created_at,
  };
}

function formatMessage(r) {
  if (!r) return null;
  return {
    id: r.id,
    conversationId: r.conversation_id,
    senderId: r.sender_id,
    senderName: r.sender_name,
    senderHandle: r.sender_handle,
    senderAvatar: r.avatar_path ? '/uploads/' + r.avatar_path : null,
    body: r.body,
    media: r.media_path ? {
      url: '/uploads/' + r.media_path,
      kind: r.media_kind,
      name: r.media_name,
    } : null,
    status: r.status,
    createdAt: r.created_at,
  };
}
