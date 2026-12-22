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
