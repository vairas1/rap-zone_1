// public/js/api.js
export async function api(endpoint, options = {}) {
  const csrf = document.cookie.split('; ').find(row => row.startsWith('rz_csrf='))?.split('=')[1];
  const defaults = {
    headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrf || '' }
  };
  const res = await fetch('/api' + endpoint, { ...defaults, ...options, headers: { ...defaults.headers, ...options.headers } });
  const data = await res.json();
  if (!res.ok) throw data.error || { message: 'خطأ في الاتصال' };
  return data;
}
