/* eslint-disable no-undef */
/**
 * Service Worker do Firebase Cloud Messaging (FCM) para Web Push em segundo plano.
 * Suporta tanto FCM (compat v11) quanto payloads diretos de Web Push (iOS Safari PWA fechado).
 * As credenciais públicas do Firebase são passadas via query string no registro.
 */
self.addEventListener('install', (event) => {
  event.waitUntil(self.skipWaiting());
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

const RECENT_TAGS = new Map();
const DEDUPE_WINDOW_MS = 4000;

function wasRecentlyShown(tag) {
  const now = Date.now();
  // Limpa entradas antigas
  for (const [k, ts] of RECENT_TAGS.entries()) {
    if (now - ts > DEDUPE_WINDOW_MS) {
      RECENT_TAGS.delete(k);
    }
  }
  if (!tag) return false;
  const last = RECENT_TAGS.get(tag);
  if (last && now - last <= DEDUPE_WINDOW_MS) {
    return true;
  }
  RECENT_TAGS.set(tag, now);
  return false;
}

function showGemaNotification(payload) {
  const data = (payload && payload.data) || {};
  const notification = (payload && payload.notification) || {};
  const title =
    notification.title ||
    data.title ||
    data.titulo ||
    (payload && (payload.title || payload.titulo)) ||
    'Gema — Novo Alerta!';
  const body =
    notification.body ||
    data.body ||
    data.mensagem ||
    (payload && (payload.body || payload.mensagem)) ||
    'Você recebeu uma atualização de pedido. Toque para abrir.';
  const targetUrl = data.url || (payload && payload.url) || '/pedidos';
  const tag =
    data.tag ||
    (payload && payload.tag) ||
    notification.tag ||
    'gema-pedido-push';

  if (wasRecentlyShown(tag)) {
    return Promise.resolve();
  }

  return self.registration.showNotification(title, {
    body,
    icon: notification.icon || '/pwa-192x192.png',
    badge: '/pwa-192x192.png',
    vibrate: [200, 100, 200],
    tag,
    renotify: true,
    data: { url: targetUrl },
  });
}

let fcmInitialized = false;
try {
  importScripts('https://www.gstatic.com/firebasejs/11.0.2/firebase-app-compat.js');
  importScripts('https://www.gstatic.com/firebasejs/11.0.2/firebase-messaging-compat.js');

  const params = new URLSearchParams(self.location.search);
  const firebaseConfig = {
    apiKey: params.get('apiKey') || '',
    projectId: params.get('projectId') || '',
    messagingSenderId: params.get('messagingSenderId') || '',
    appId: params.get('appId') || '',
  };

  if (
    firebaseConfig.apiKey &&
    firebaseConfig.projectId &&
    firebaseConfig.messagingSenderId &&
    firebaseConfig.appId
  ) {
    firebase.initializeApp(firebaseConfig);
    const messaging = firebase.messaging();
    fcmInitialized = true;

    messaging.onBackgroundMessage((payload) => {
      return showGemaNotification(payload);
    });
  }
} catch {
  // Continua com listener nativo `push` abaixo (essencial no iOS Safari PWA offline/restrito)
  fcmInitialized = false;
}

// Listener nativo `push`: garante wake-up em segundo plano no iOS PWA fechado
// tanto para Web Push padrão quanto para payloads FCM data-only ou se o SDK compat falhar.
self.addEventListener('push', (event) => {
  if (!event.data) return;

  let parsed = null;
  try {
    parsed = event.data.json();
  } catch {
    const text = event.data.text();
    if (text) {
      parsed = { notification: { body: text } };
    }
  }

  if (!parsed) return;

  // Se o FCM compat já está inicializado e o payload tem campo `notification`
  // nativo do FCM, o próprio SDK exibe a notificação em segundo plano;
  // ainda assim `wasRecentlyShown(tag)` evita duplicação.
  const hasFcmNotification = Boolean(parsed.notification && fcmInitialized);
  if (hasFcmNotification) {
    return;
  }

  event.waitUntil(showGemaNotification(parsed));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const targetUrl =
    (event.notification && event.notification.data && event.notification.data.url) ||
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
