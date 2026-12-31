# Backup de Migração / Remoção do Firebase

Data: 2026-12-31
Projeto: **GEMA / LojaKi** (gestão comercial multiempresa)

> **Observação sobre o schema e caminho do Supabase:**
> Este repositório é o **GEMA / LojaKi**, não o projeto **Zenos**.
> - O cliente Supabase deste projeto fica em `src/lib/supabase.ts` (não existe `services/supabase.ts`).
> - As tabelas citadas para o Zenos (`profiles`, `plans`, `subscriptions`, `subcategories`, `accounts`, `goals`, `cards`, `transaction_allocations`, `debts`, `budgets`, `tasks`, `notes`, `journal`, `calendar`, `shopping_list`) não existem neste schema.
> - Toda a camada de dados, autenticação, armazenamento e alertas em tempo real do GEMA / LojaKi já utiliza **exclusivamente Supabase** (`src/lib/supabase.ts` + Supabase Realtime).
> - O único código funcional de Firebase encontrado era o **Firebase Cloud Messaging (FCM)** para Web Push em segundo plano, além de dois arquivos legados não utilizados (`firestore.rules` e `firebase-blueprint.json`).

---

## 1. Índice de ocorrências encontradas

### Arquivos exclusivos do Firebase (removidos após backup)
- `src/lib/firebasePush.ts` (linhas 1, 2, 5, 38, 39, 40, 42, 44, 45, 56, 57, 67, 69, 76, 77, 88, 89, 91, 94, 100, 111, 117, 118, 125, 153, 164, 175, 202, 208, 212, 219, 233, 255, 260, 273, 288)
- `public/firebase-messaging-sw.js` (linhas 3, 4, 5, 72, 74, 75, 78, 86, 87, 88, 89, 91, 92, 93, 101, 105, 121, 122, 124)
- `firestore.rules` (arquivo inteiro — linha 3: `service cloud.firestore`)
- `firebase-blueprint.json` (arquivo inteiro — linha 168: `"firestore": {`)

### Referências em arquivos ativos do projeto
- `src/App.tsx`
  - Linhas 81–87: `import { isFirebasePushConfigured, isIosDevice, isStandalonePwa, registrarTokenPushFCM, subscribeForegroundPushMessages } from './lib/firebasePush';`
  - Linhas 938–950: chamada a `registrarTokenPushFCM(currentUser?.id, { skipPermissionPrompt: true })` e toasts `gema-fcm-registered` / `gema-fcm-info`
  - Linhas 962–967: `useEffect` chamando `subscribeForegroundPushMessages()`
  - Linhas 973–975: chamada a `registrarTokenPushFCM(currentUser.id)` em `handleToggleSound`
  - Linha 3557: prop `pushConfigured={isFirebasePushConfigured()}` passada para `<SettingsView />`
- `src/pages/SettingsView.tsx`
  - Linha 94: prop `pushConfigured?: boolean;`
  - Linha 182: default `pushConfigured = true`
  - Linhas 2406–2410: dica `Dica: configure as chaves Firebase Web Push (incluindo VITE_FIREBASE_VAPID_KEY) para entrega em segundo plano com o app fechado.`
- `.env.example`
  - Linhas 6–10: `VITE_FIREBASE_API_KEY`, `VITE_FIREBASE_APP_ID`, `VITE_FIREBASE_MESSAGING_SENDER_ID`, `VITE_FIREBASE_PROJECT_ID`, `VITE_FIREBASE_VAPID_KEY`
- `package.json`
  - Linha 23: `"firebase": "^13.5.1"`
- `bun.lock`
  - Lockfile legado contendo resoluções transitivas `@firebase/*` e `firebase@13.5.1` (removido para padronizar em npm)

### Falsos positivos descartados (NÃO são Firebase)
- `server.ts` (linhas 768–903): variável `targetAuthId` referente à API Admin do **Supabase Auth** (`${supabaseUrlEnv}/auth/v1/admin/users/...`)
- `server.ts` (linha 2274): `cipher.getAuthTag()` da biblioteca nativa `crypto` do Node.js (AES-256-GCM)

---

## 2. Backup integral dos arquivos removidos

### `src/lib/firebasePush.ts`

```ts
import { initializeApp, getApps, FirebaseApp } from 'firebase/app';
import { getMessaging, getToken, isSupported, onMessage } from 'firebase/messaging';
import { supabase } from './supabase';

export interface FirebasePushResult {
  ok: boolean;
  configured: boolean;
  permission?: NotificationPermission;
  token?: string;
  platform?: 'ios-pwa' | 'web';
  reason?: string;
}

export function isIosDevice(): boolean {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  return (
    /iPad|iPhone|iPod/.test(ua) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
  );
}

export function isStandalonePwa(): boolean {
  if (typeof window === 'undefined') return false;
  const matchStandalone =
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(display-mode: standalone)').matches;
  const iosStandalone = Boolean(
    (window.navigator as Navigator & { standalone?: boolean }).standalone
  );
  return matchStandalone || iosStandalone;
}

export function getPushPlatform(): 'ios-pwa' | 'web' {
  return isIosDevice() && isStandalonePwa() ? 'ios-pwa' : 'web';
}

function getFirebaseEnvConfig() {
  const apiKey = String(import.meta.env.VITE_FIREBASE_API_KEY || '').trim();
  const projectId = String(import.meta.env.VITE_FIREBASE_PROJECT_ID || '').trim();
  const messagingSenderId = String(
    import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID || ''
  ).trim();
  const appId = String(import.meta.env.VITE_FIREBASE_APP_ID || '').trim();
  const vapidKey = String(import.meta.env.VITE_FIREBASE_VAPID_KEY || '').trim();

  return {
    apiKey,
    projectId,
    messagingSenderId,
    appId,
    vapidKey,
  };
}

export function isFirebasePushConfigured(): boolean {
  const cfg = getFirebaseEnvConfig();
  return Boolean(
    cfg.apiKey &&
      cfg.projectId &&
      cfg.messagingSenderId &&
      cfg.appId &&
      cfg.vapidKey
  );
}

let cachedApp: FirebaseApp | null = null;

function getOrInitFirebaseApp() {
  if (cachedApp) return cachedApp;
  const existing = getApps();
  if (existing.length > 0) {
    cachedApp = existing[0];
    return cachedApp;
  }
  const cfg = getFirebaseEnvConfig();
  cachedApp = initializeApp({
    apiKey: cfg.apiKey,
    projectId: cfg.projectId,
    messagingSenderId: cfg.messagingSenderId,
    appId: cfg.appId,
  });
  return cachedApp;
}

/**
 * Solicita permissão diretamente no clique do usuário (requisito do iOS Safari PWA),
 * registra/ativa o Service Worker do FCM, gera o token Push (VAPID)
 * e faz upsert na tabela `public.push_tokens` vinculado ao usuário logado.
 */
export async function registrarTokenPushFCM(
  usuarioId?: string | null,
  options?: { skipPermissionPrompt?: boolean }
): Promise<FirebasePushResult> {
  const platform = getPushPlatform();

  if (typeof window === 'undefined' || !('Notification' in window)) {
    return {
      ok: false,
      configured: isFirebasePushConfigured(),
      platform,
      reason: isIosDevice() && !isStandalonePwa()
        ? 'No iPhone/iPad, toque em Compartilhar → "Adicionar à Tela de Início" e abra o app por lá para ativar notificações push.'
        : 'Este navegador não suporta notificações push.',
    };
  }

  if (!('serviceWorker' in navigator)) {
    return {
      ok: false,
      configured: isFirebasePushConfigured(),
      platform,
      reason: 'Service Worker indisponível neste navegador.',
    };
  }

  const cfg = getFirebaseEnvConfig();
  if (!isFirebasePushConfigured()) {
    return {
      ok: false,
      configured: false,
      permission: Notification.permission,
      platform,
      reason:
        'Chaves do Firebase Web Push (incluindo VITE_FIREBASE_VAPID_KEY) ainda não foram configuradas.',
    };
  }

  try {
    // Dispara requestPermission ANTES de awaits longos para preservar o gesto do usuário no iOS Safari
    let permission: NotificationPermission = Notification.permission;
    if (permission === 'default' && !options?.skipPermissionPrompt) {
      permission = await Notification.requestPermission();
    }

    if (permission !== 'granted') {
      return {
        ok: false,
        configured: true,
        permission,
        platform,
        reason: 'Permissão de notificação não concedida.',
      };
    }

    const supported = await isSupported();
    if (!supported) {
      return {
        ok: false,
        configured: true,
        permission,
        platform,
        reason: 'Firebase Messaging não é suportado neste dispositivo/navegador.',
      };
    }

    const swParams = new URLSearchParams({
      apiKey: cfg.apiKey,
      projectId: cfg.projectId,
      messagingSenderId: cfg.messagingSenderId,
      appId: cfg.appId,
    });
    const registration = await navigator.serviceWorker.register(
      `/firebase-messaging-sw.js?${swParams.toString()}`
    );

    // Garante que o Service Worker esteja ativo (crítico no primeiro acesso em iOS PWA)
    if (registration.installing || registration.waiting) {
      await Promise.race([
        navigator.serviceWorker.ready,
        new Promise((resolve) => setTimeout(resolve, 4000)),
      ]);
    }

    const app = getOrInitFirebaseApp();
    const messaging = getMessaging(app);

    const token = await getToken(messaging, {
      vapidKey: cfg.vapidKey,
      serviceWorkerRegistration: registration,
    });

    if (!token) {
      return {
        ok: false,
        configured: true,
        permission,
        platform,
        reason: 'Não foi possível obter o token push deste aparelho.',
      };
    }

    if (usuarioId) {
      const payload = {
        usuario_id: usuarioId,
        token,
        plataforma: platform,
        updated_at: new Date().toISOString(),
      };

      const { error } = await supabase
        .from('push_tokens')
        .upsert([payload], { onConflict: 'token' });

      if (error) {
        // Retry mínimo caso a tabela ainda não tenha `plataforma` ou `updated_at`
        const minimalError = await supabase
          .from('push_tokens')
          .upsert([{ usuario_id: usuarioId, token }], { onConflict: 'token' });

        if (minimalError.error) {
          console.warn('[FCM] Falha ao salvar token em public.push_tokens:', minimalError.error);
          return {
            ok: false,
            configured: true,
            permission,
            token,
            platform,
            reason: 'Token obtido, mas não foi possível salvar na tabela push_tokens.',
          };
        }
      }
    }

    return {
      ok: true,
      configured: true,
      permission,
      token,
      platform,
    };
  } catch (err: any) {
    console.warn('[FCM] Erro ao registrar token push:', err);
    return {
      ok: false,
      configured: true,
      permission: Notification.permission,
      platform,
      reason: err?.message || 'Erro ao registrar notificações em segundo plano.',
    };
  }
}

export interface ForegroundPushPayload {
  title: string;
  body: string;
  url?: string;
  tag?: string;
}

/**
 * Escuta mensagens push em primeiro plano (`onMessage`) sem duplicar pop-ups intrusivos
 * quando o app já está aberto (os alertas visuais/sonoros em tempo real vêm do Supabase Realtime).
 */
export function subscribeForegroundPushMessages(
  onForegroundMessage?: (payload: ForegroundPushPayload) => void
): () => void {
  if (
    typeof window === 'undefined' ||
    !isFirebasePushConfigured() ||
    !('Notification' in window) ||
    Notification.permission !== 'granted'
  ) {
    return () => {};
  }

  let unsub: (() => void) | null = null;
  let cancelled = false;

  void isSupported()
    .then((supported) => {
      if (!supported || cancelled) return;
      const app = getOrInitFirebaseApp();
      const messaging = getMessaging(app);
      unsub = onMessage(messaging, (payload) => {
        if (!onForegroundMessage) return;
        const data = payload.data || {};
        const notification = payload.notification || {};
        onForegroundMessage({
          title: notification.title || data.title || 'Gema',
          body: notification.body || data.body || '',
          url: data.url,
          tag: data.tag,
        });
      });
    })
    .catch(() => {
      // Silencioso caso o ambiente não suporte Firebase Messaging
    });

  return () => {
    cancelled = true;
    if (unsub) {
      unsub();
    }
  };
}
```

### `public/firebase-messaging-sw.js`

```js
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
```

### `firestore.rules`

```
rules_version = '2';

service cloud.firestore {
  match /databases/{database}/documents {
    // 0. Global Safety Net
    match /{document=**} {
      allow read, write: if false;
    }

    // --- Helper Primitives ---
    function isSignedIn() { return request.auth != null; }
    function isAdmin() { 
      return isSignedIn() && (
        exists(/databases/$(database)/documents/admins/$(request.auth.uid)) || 
        request.auth.token.email == "mattos.mmn@gmail.com"
      ); 
    }
    function isValidId(id) { return id is string && id.size() <= 128; }
    function incoming() { return request.resource.data; }
    function existing() { return resource.data; }

    // --- Validation Blueprints ---

    function isValidClient(data) {
      return data.name is string && data.name.size() > 0 &&
             data.whatsapp is string && data.whatsapp.size() > 0;
    }

    function isValidProduct(data) {
      return data.name is string && data.name.size() > 0 &&
             data.sale_price is number && data.sale_price >= 0;
    }

    function isValidOrder(data) {
      return data.client_id is string &&
             data.status is string && data.status.size() > 0 &&
             data.total is number && data.total >= 0;
    }

    function isValidDriver(data) {
      return data.name is string && data.email is string;
    }

    function isValidSeller(data) {
      return data.name is string && data.email is string;
    }

    function isValidTransaction(data) {
      return data.type in ['income', 'expense', 'forecast'] &&
             data.value is number && data.date is string;
    }

    // --- Collection Rules ---

    match /clients/{clientId} {
      allow read: if isSignedIn();
      allow create: if isSignedIn() && isValidId(clientId) && isValidClient(incoming()) && incoming().created_at == request.time;
      allow update: if isSignedIn() && isValidClient(incoming()) && (
        incoming().updated_at == request.time
      );
      allow delete: if isAdmin();
    }

    match /products/{productId} {
      allow read: if isSignedIn();
      allow create: if isSignedIn() && isValidId(productId) && isValidProduct(incoming()) && incoming().created_at == request.time;
      allow update: if isSignedIn() && isValidProduct(incoming()) && (
        incoming().updated_at == request.time
      );
      allow delete: if isAdmin();
    }

    match /categories/{categoryId} {
      allow read: if isSignedIn();
      allow create, update: if isSignedIn() && isValidId(categoryId);
      allow delete: if isAdmin();
    }

    match /orders/{orderId} {
      allow read: if isSignedIn() && (resource.data.seller_id == request.auth.uid || resource.data.driver_id == request.auth.uid || isAdmin());
      allow list: if isSignedIn() && (resource.data.seller_id == request.auth.uid || resource.data.driver_id == request.auth.uid || isAdmin());
      allow create: if isSignedIn() && isValidId(orderId) && isValidOrder(incoming()) && incoming().created_at == request.time;
      allow update: if isSignedIn() && isValidOrder(incoming()) && (
        incoming().updated_at == request.time
      );
    }

    match /stock_movements/{movementId} {
      allow read: if isSignedIn();
      allow create: if isSignedIn() && isValidId(movementId);
    }

    match /drivers/{driverId} {
      allow read: if isSignedIn();
      allow create: if isAdmin() && isValidDriver(incoming());
      allow update: if (isAdmin() || request.auth.uid == resource.data.auth_uid) && isValidDriver(incoming());
    }

    match /sellers/{sellerId} {
      allow read: if isSignedIn();
      allow create: if isAdmin() && isValidSeller(incoming());
      allow update: if isAdmin() && isValidSeller(incoming());
    }

    match /transactions/{transactionId} {
      allow read: if isSignedIn();
      allow create: if isSignedIn() && isValidTransaction(incoming());
    }

    match /settings/{docId} {
      allow read: if isSignedIn();
      allow write: if isAdmin();
    }

    match /admins/{adminId} {
      allow read: if isSignedIn() && request.auth.uid == adminId;
    }
  }
}
```

### `firebase-blueprint.json`

```json
{
  "entities": {
    "client": {
      "title": "Client",
      "description": "Customer information for the GEMA system.",
      "type": "object",
      "properties": {
        "name": { "type": "string" },
        "phone": { "type": "string" },
        "whatsapp": { "type": "string" },
        "address": { "type": "string" },
        "number": { "type": "string" },
        "district": { "type": "string" },
        "city": { "type": "string" },
        "notes": { "type": "string" },
        "type": { "type": "string", "enum": ["final", "reseller"] },
        "cpf": { "type": "string" },
        "birth_date": { "type": "string" },
        "extra_details": { "type": "string" },
        "lat": { "type": "number" },
        "lng": { "type": "number" },
        "created_at": { "type": "string", "format": "date-time" },
        "updated_at": { "type": "string", "format": "date-time" }
      },
      "required": ["name", "whatsapp", "address"]
    },
    "product": {
      "title": "Product",
      "description": "Product data with stock management.",
      "type": "object",
      "properties": {
        "name": { "type": "string" },
        "category_id": { "type": "string" },
        "type": { "type": "string", "enum": ["simple", "kit", "raw_material"] },
        "cost_price": { "type": "number" },
        "sale_price": { "type": "number" },
        "stock": { "type": "number" },
        "min_stock": { "type": "number" },
        "commission_value": { "type": "number" },
        "active": { "type": "boolean" },
        "image_url": { "type": "string" },
        "is_virtual": { "type": "boolean" },
        "created_at": { "type": "string", "format": "date-time" },
        "updated_at": { "type": "string", "format": "date-time" }
      },
      "required": ["name", "category_id", "sale_price"]
    },
    "category": {
      "title": "Category",
      "description": "Product categories.",
      "type": "object",
      "properties": {
        "name": { "type": "string" },
        "description": { "type": "string" },
        "created_at": { "type": "string", "format": "date-time" }
      },
      "required": ["name"]
    },
    "stock_movement": {
      "title": "Stock Movement",
      "description": "History of stock changes.",
      "type": "object",
      "properties": {
        "product_id": { "type": "string" },
        "type": { "type": "string", "enum": ["in", "out"] },
        "quantity": { "type": "number" },
        "reason": { "type": "string" },
        "created_at": { "type": "string", "format": "date-time" }
      },
      "required": ["product_id", "type", "quantity"]
    },
    "order": {
      "title": "Order",
      "description": "Sales orders and delivery tracking.",
      "type": "object",
      "properties": {
        "client_id": { "type": "string" },
        "seller_id": { "type": "string" },
        "driver_id": { "type": "string" },
        "status": { "type": "string", "enum": ["novo", "confirmado", "em rota", "entregue", "cancelado", "remarcado"] },
        "total": { "type": "number" },
        "subtotal": { "type": "number" },
        "delivery_fee": { "type": "number" },
        "discount": { "type": "number" },
        "payment_method": { "type": "string", "enum": ["dinheiro", "pix", "cartao", "local"] },
        "delivery_address": { "type": "string" },
        "delivery_date_predicted": { "type": "string", "format": "date-time" },
        "notes": { "type": "string" },
        "created_at": { "type": "string", "format": "date-time" },
        "updated_at": { "type": "string", "format": "date-time" }
      },
      "required": ["client_id", "seller_id", "status", "total"]
    },
    "order_item": {
      "title": "Order Item",
      "description": "Individual items within an order.",
      "type": "object",
      "properties": {
        "order_id": { "type": "string" },
        "product_id": { "type": "string" },
        "name": { "type": "string" },
        "quantity": { "type": "number" },
        "price": { "type": "number" },
        "unit_price": { "type": "number" },
        "total_price": { "type": "number" },
        "commission": { "type": "number" }
      },
      "required": ["order_id", "product_id", "quantity", "price"]
    },
    "driver": {
      "title": "Driver",
      "description": "Delivery driver profiles.",
      "type": "object",
      "properties": {
        "name": { "type": "string" },
        "phone": { "type": "string" },
        "email": { "type": "string" },
        "vehicle": { "type": "string" },
        "vehicle_plate": { "type": "string" },
        "payment_type": { "type": "string" },
        "fixed_value": { "type": "number" },
        "active": { "type": "boolean" },
        "auth_uid": { "type": "string" }
      },
      "required": ["name", "email", "auth_uid"]
    },
    "seller": {
      "title": "Seller",
      "description": "Sales staff profiles.",
      "type": "object",
      "properties": {
        "name": { "type": "string" },
        "email": { "type": "string" },
        "auth_uid": { "type": "string" },
        "permissions": { "type": "object" },
        "active": { "type": "boolean" }
      },
      "required": ["name", "email", "auth_uid"]
    },
    "transaction": {
      "title": "Transaction",
      "description": "Financial records.",
      "type": "object",
      "properties": {
        "type": { "type": "string", "enum": ["income", "expense", "forecast"] },
        "value": { "type": "number" },
        "description": { "type": "string" },
        "category": { "type": "string" },
        "order_id": { "type": "string" },
        "date": { "type": "string", "format": "date-time" },
        "created_at": { "type": "string", "format": "date-time" }
      },
      "required": ["type", "value", "date"]
    },
    "settings": {
      "title": "Settings",
      "description": "System and company configuration.",
      "type": "object",
      "properties": {
        "company_name": { "type": "string" },
        "company_address": { "type": "string" },
        "company_phone": { "type": "string" },
        "logo_url": { "type": "string" },
        "updated_at": { "type": "string", "format": "date-time" }
      }
    }
  },
  "firestore": {
    "clients": { "schema": "client", "description": "Collection of clients." },
    "products": { "schema": "product", "description": "Collection of products." },
    "categories": { "schema": "category", "description": "Collection of product categories." },
    "stock_movements": { "schema": "stock_movement", "description": "Collection of stock movements history." },
    "orders": { "schema": "order", "description": "Collection of sales orders." },
    "order_items": { "schema": "order_item", "description": "Collection of order line items." },
    "drivers": { "schema": "driver", "description": "Collection of delivery drivers." },
    "sellers": { "schema": "seller", "description": "Collection of sales staff." },
    "transactions": { "schema": "transaction", "description": "Collection of financial transactions." },
    "settings": { "schema": "settings", "description": "Single document for company settings." }
  }
}
```

---

## 3. Backup dos trechos removidos de arquivos ativos

### `src/App.tsx`

Linhas 81–87:
```ts
import {
  isFirebasePushConfigured,
  isIosDevice,
  isStandalonePwa,
  registrarTokenPushFCM,
  subscribeForegroundPushMessages,
} from './lib/firebasePush';
```

Linhas 937–950:
```ts
      if (nextPerm === 'granted') {
        const pushRes = await registrarTokenPushFCM(currentUser?.id, {
          skipPermissionPrompt: true,
        });
        if (pushRes.ok) {
          toast.success('Notificações em segundo plano ativadas neste aparelho!', {
            id: 'gema-fcm-registered',
          });
        } else if (pushRes.reason) {
          toast(pushRes.reason, {
            id: 'gema-fcm-info',
            duration: 5000,
          });
        }
      } else if (isIosDevice() && !isStandalonePwa() && nextPerm === 'unsupported') {
```

Linhas 962–967:
```ts
  // Escuta push em primeiro plano sem duplicar pop-ups intrusivos quando o app está aberto
  // (os avisos em tempo real já são exibidos pelo Supabase Realtime abaixo).
  useEffect(() => {
    if (!currentUser?.id || notifPermission !== 'granted') return;
    return subscribeForegroundPushMessages();
  }, [currentUser?.id, notifPermission]);
```

Linhas 973–975:
```ts
    if (nextSound && currentUser?.id && getNotificationPermissionState() === 'granted') {
      void registrarTokenPushFCM(currentUser.id);
    }
```

Linha 3557:
```tsx
              pushConfigured={isFirebasePushConfigured()}
```

### `src/pages/SettingsView.tsx`

Linha 94:
```ts
  pushConfigured?: boolean;
```

Linha 182:
```ts
  pushConfigured = true,
```

Linhas 2406–2410:
```tsx
                    {!pushConfigured && (
                      <p className="text-[11px] font-medium text-amber-700 dark:text-amber-300">
                        Dica: configure as chaves Firebase Web Push (incluindo VITE_FIREBASE_VAPID_KEY) para entrega em segundo plano com o app fechado.
                      </p>
                    )}
```

### `.env.example`

Linhas 6–10:
```env
VITE_FIREBASE_API_KEY=
VITE_FIREBASE_APP_ID=
VITE_FIREBASE_MESSAGING_SENDER_ID=
VITE_FIREBASE_PROJECT_ID=
VITE_FIREBASE_VAPID_KEY=
```

### `package.json`

Linha 23:
```json
    "firebase": "^13.5.1",
```
