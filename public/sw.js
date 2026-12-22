self.addEventListener('install', (event) => {
  event.waitUntil(self.skipWaiting());
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener('push', (event) => {
  let payload = {
    title: 'Gema — Novo Alerta',
    body: 'Você tem uma atualização de pedido no Gema.',
    tag: 'gema-push',
    url: '/pedidos',
  };

  if (event.data) {
    try {
      const parsed = event.data.json();
      const data = parsed.data || {};
      const notification = parsed.notification || {};
      payload = {
        title:
          notification.title ||
          data.title ||
          parsed.title ||
          parsed.titulo ||
          payload.title,
        body:
          notification.body ||
          data.body ||
          parsed.body ||
          parsed.mensagem ||
          payload.body,
        tag: data.tag || parsed.tag || notification.tag || payload.tag,
        url: data.url || parsed.url || payload.url,
      };
    } catch {
      const text = event.data.text();
      if (text) payload.body = text;
    }
  }

  event.waitUntil(
    self.registration.showNotification(payload.title, {
      body: payload.body,
      icon: '/pwa-192x192.png',
      badge: '/pwa-192x192.png',
      vibrate: [200, 100, 200],
      tag: payload.tag,
      renotify: true,
      data: { url: payload.url },
    })
  );
});

self.addEventListener('message', (event) => {
  const data = event.data;
  if (!data || data.type !== 'SHOW_NOTIFICATION') return;

  const title = data.title || 'Gema — Alerta de Pedido';
  const options = {
    body: data.body || '',
    icon: '/pwa-192x192.png',
    badge: '/pwa-192x192.png',
    vibrate: [200, 100, 200],
    tag: data.tag || 'gema-pedido',
    renotify: true,
    data: { url: data.url || '/pedidos' },
  };

  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();

  const targetUrl =
    (event.notification &&
      event.notification.data &&
      event.notification.data.url) ||
    '/pedidos';

  event.waitUntil(
    self.clients
      .matchAll({ type: 'window', includeUncontrolled: true })
      .then((clientList) => {
        for (const client of clientList) {
          if ('focus' in client) {
            if ('navigate' in client) {
              try {
                client.navigate(targetUrl);
              } catch {
                // ignore navigation error
              }
            }
            return client.focus();
          }
        }
        if (self.clients.openWindow) {
          return self.clients.openWindow(targetUrl);
        }
        return undefined;
      })
  );
});
