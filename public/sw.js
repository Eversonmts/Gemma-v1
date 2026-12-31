const STATIC_CACHE_NAME = 'lojaky-static-assets-v2';

self.addEventListener('install', (event) => {
  event.waitUntil(self.skipWaiting());
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key !== STATIC_CACHE_NAME)
            .map((key) => caches.delete(key))
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  let url;
  try {
    url = new URL(request.url);
  } catch {
    return;
  }

  // Nunca cacheia chamadas cross-origin (Supabase, gateways, etc.)
  if (url.origin !== self.location.origin) return;

  const acceptHeader = request.headers.get('accept') || '';
  const path = url.pathname.toLowerCase();

  // Nunca cacheia HTML, navegações, manifests dinâmicos, /pedido ou APIs — evita vazar outra loja ou HTML antigo no celular
  if (
    request.mode === 'navigate' ||
    acceptHeader.includes('text/html') ||
    path === '/' ||
    path === '/index.html' ||
    path === '/pedido' ||
    path.startsWith('/pedido/') ||
    path.endsWith('.webmanifest') ||
    path === '/manifest.json' ||
    path.startsWith('/api/') ||
    path.startsWith('/loja') ||
    path.startsWith('/lojavirtual')
  ) {
    return;
  }

  // Cache apenas de assets estáticos versionados/imutáveis da própria origem
  const isImmutableAsset =
    path.startsWith('/assets/') ||
    /\.(?:png|jpe?g|webp|svg|ico|woff2?)$/i.test(path);
  if (!isImmutableAsset) return;

  event.respondWith(
    caches.match(request).then((cached) => {
      if (cached) return cached;
      return fetch(request)
        .then((response) => {
          if (response && response.ok && response.type === 'basic') {
            const copy = response.clone();
            void caches.open(STATIC_CACHE_NAME).then((cache) => cache.put(request, copy));
          }
          return response;
        })
        .catch(() => cached || Response.error());
    })
  );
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
