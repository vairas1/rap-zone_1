import getDb from '../db/index.js';

/**
 * فحص هل يملك المستخدم صلاحية معينة (أو إذا كان مستواه أعلى أو مساويًا للمستوى المطلوبة)
 */
export function hasPermission(user, permissionKey) {
  if (!user || !user.id) return false;
  if (user.roleKey === 'owner') return true; // المالك يملك كل شيء

  const db = getDb();
  const row = db.prepare(`
    SELECT 1
    FROM role_permissions rp
    JOIN permissions p ON rp.permission_id = p.id
    WHERE rp.role_id = ? AND p.key = ?
  `).get(user.roleId, permissionKey);

  return Boolean(row);
}

export function isOwner(user) {
  return user && user.roleKey === 'owner';
}

export function isManagerOrOwner(user) {
  return user && (user.roleKey === 'owner' || user.roleKey === 'manager' || user.roleLevel >= 4);
}

export function isStaff(user) {
  return user && (user.roleLevel >= 3); // مشرف فما فوق
}

export function isArtist(user) {
  return user && (user.isArtist || user.roleKey === 'artist' || user.roleLevel >= 2);
}

export function canEditTrack(user, track) {
  if (!user || !track) return false;
  if (isStaff(user)) return true;
  return track.artist_id === user.id;
}

export function canEditVideo(user, video) {
  if (!user || !video) return false;
  if (isStaff(user)) return true;
  return video.artist_id === user.id;
}

export function canEditPost(user, post) {
  if (!user || !post) return false;
  if (isStaff(user)) return true;
  return post.user_id === user.id;
}

export function canDeleteComment(user, comment) {
  if (!user || !comment) return false;
  if (isStaff(user)) return true;
  return comment.user_id === user.id;
}
