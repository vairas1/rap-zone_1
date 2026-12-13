self.addEventListener('push', (event) => {
  let data = {};
  try { data = event.data ? event.data.json() : {}; } catch {}
  const title = data.title || 'Rap Zone';
  const options = {
    body: data.body || 'لديك رسالة جديدة',
    icon: data.icon || '/assets/avatar.svg',
    badge: data.badge || '/assets/avatar.svg',
    tag: data.tag || 'rap-zone-chat',
    data: { url: data.url || '/messages.html' },
    dir: 'rtl',
  };
  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = event.notification.data?.url || '/messages.html';
  event.waitUntil(clients.matchAll({ type:'window', includeUncontrolled:true }).then((windows) => {
    const existing = windows.find((window) => 'focus' in window);
    if (existing) {
      existing.navigate(url);
      return existing.focus();
    }
    return clients.openWindow(url);
  }));
});
