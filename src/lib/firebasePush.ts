import { initializeApp, getApps, FirebaseApp } from 'firebase/app';
import { getMessaging, getToken, isSupported } from 'firebase/messaging';
import { supabase } from './supabase';

export interface FirebasePushResult {
  ok: boolean;
  configured: boolean;
  permission?: NotificationPermission;
  token?: string;
  reason?: string;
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
 * Solicita permissão do navegador, registra o Service Worker do FCM,
 * obtém o token do aparelho e salva/atualiza na tabela `public.push_tokens` do Supabase.
 */
export async function registrarTokenPushFCM(
  usuarioId?: string | null
): Promise<FirebasePushResult> {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return {
      ok: false,
      configured: isFirebasePushConfigured(),
      reason: 'Este navegador não suporta notificações push.',
    };
  }

  if (!('serviceWorker' in navigator)) {
    return {
      ok: false,
      configured: isFirebasePushConfigured(),
      reason: 'Service Worker indisponível neste navegador.',
    };
  }

  const cfg = getFirebaseEnvConfig();
  if (!isFirebasePushConfigured()) {
    return {
      ok: false,
      configured: false,
      permission: Notification.permission,
      reason:
        'Chaves do Firebase FCM ainda não foram configuradas nas variáveis de ambiente.',
    };
  }

  try {
    const supported = await isSupported();
    if (!supported) {
      return {
        ok: false,
        configured: true,
        permission: Notification.permission,
        reason: 'Firebase Messaging não é suportado neste dispositivo/navegador.',
      };
    }

    const permission =
      Notification.permission === 'granted'
        ? 'granted'
        : await Notification.requestPermission();

    if (permission !== 'granted') {
      return {
        ok: false,
        configured: true,
        permission,
        reason: 'Permissão de notificação não concedida.',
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
        reason: 'Não foi possível obter o token FCM deste aparelho.',
      };
    }

    if (usuarioId) {
      const payload = {
        usuario_id: usuarioId,
        token,
        plataforma: 'web',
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
    };
  } catch (err: any) {
    console.warn('[FCM] Erro ao registrar token push:', err);
    return {
      ok: false,
      configured: true,
      permission: Notification.permission,
      reason: err?.message || 'Erro ao registrar notificações em segundo plano.',
    };
  }
}
