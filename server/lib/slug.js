export function slugify(text) {
  if (!text) return 'item-' + Date.now();
  let s = String(text).trim().toLowerCase();
  
  // تحويل المسافات والرموز غير الأبجدية النمطية
  s = s
    .replace(/[^\w\u0600-\u06FF\s-]/g, '') // السماح بالحروف العربية والإنجليزية والأرقام
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');

  if (!s || s.length < 2) s = 'rap-' + Math.random().toString(36).substring(2, 8);
  return s;
}

export function makeUniqueSlug(db, table, baseText, existingId = null) {
  const base = slugify(baseText);
  let candidate = base;
  let counter = 1;

  while (true) {
    let query = `SELECT id FROM ${table} WHERE slug = ?`;
    let params = [candidate];
    if (existingId) {
      query += ` AND id <> ?`;
      params.push(existingId);
    }
    const row = db.prepare(query).get(...params);
    if (!row) return candidate;
    candidate = `${base}-${counter}`;
    counter++;
  }
}
