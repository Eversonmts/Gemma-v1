/**
 * Centraliza detecção de sessão/JWT expirado e notificação de reautenticação
 * sem criar dependência circular com src/lib/supabase.ts.
 */

export const SESSION_EXPIRED_MESSAGE =
  'Sua sessão expirou por inatividade. Entre novamente.';

type SessionExpiredListener = (message: string) => void;

const listeners = new Set<SessionExpiredListener>();
let lastNotifiedAt = 0;

export function onSessionExpired(listener: SessionExpiredListener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function emitSessionExpired(message: string = SESSION_EXPIRED_MESSAGE): void {
  const now = Date.now();
  // Evita rajada de notificações quando várias queries falham simultaneamente
  if (now - lastNotifiedAt < 2500) return;
  lastNotifiedAt = now;
  for (const listener of listeners) {
    try {
      listener(message);
    } catch {
      // ignora erro em listener isolado
    }
  }
}

export function resetSessionExpiredDebounce(): void {
  lastNotifiedAt = 0;
}

export function isJwtExpiredError(err: unknown): boolean {
  if (!err) return false;
  const obj = typeof err === 'object' ? (err as Record<string, any>) : null;
  const code = String(obj?.code || '').toUpperCase();
  const status = Number(obj?.status || obj?.statusCode || 0);
  const rawMessage =
    typeof err === 'string'
      ? err
      : String(obj?.message || obj?.error_description || obj?.details || '');
  const msg = rawMessage.toLowerCase();

  if (code === 'PGRST301' || code === 'PGRST303' || code === 'BAD_JWT') {
    return true;
  }

  if (
    msg.includes('jwt expired') ||
    msg.includes('jwt is expired') ||
    msg.includes('token is expired') ||
    msg.includes('invalid jwt') ||
    msg.includes('invalid refresh token') ||
    msg.includes('refresh token not found') ||
    msg.includes('session_not_found') ||
    msg.includes('session from session_id claim')
  ) {
    return true;
  }

  if (status === 401 && (msg.includes('jwt') || msg.includes('token') || msg.includes('expired') || msg.includes('unauthorized'))) {
    return true;
  }

  return false;
}

export function isSessionExpiringSoon(
  expiresAtSeconds?: number | null,
  bufferSeconds = 60
): boolean {
  if (!expiresAtSeconds || !Number.isFinite(expiresAtSeconds)) return false;
  const nowSeconds = Math.floor(Date.now() / 1000);
  return expiresAtSeconds - nowSeconds <= bufferSeconds;
}

export function isPermissionDeniedError(err: unknown): boolean {
  if (!err) return false;
  const obj = typeof err === 'object' ? (err as Record<string, any>) : null;
  const code = String(obj?.code || '').toUpperCase();
  const status = Number(obj?.status || obj?.statusCode || 0);
  const rawMessage =
    typeof err === 'string'
      ? err
      : String(obj?.message || obj?.error_description || obj?.details || '');
  const msg = rawMessage.toLowerCase();

  if (code === '42501') return true;
  if (
    msg.includes('permission denied for table') ||
    msg.includes('permission denied for relation') ||
    msg.includes('permission denied for schema') ||
    (status === 403 && msg.includes('permission denied'))
  ) {
    return true;
  }
  return false;
}

export function getJwtExpirationErrorText(err: unknown): string {
  if (isJwtExpiredError(err)) return SESSION_EXPIRED_MESSAGE;
  if (typeof err === 'object' && err && 'message' in err) {
    return String((err as any).message || SESSION_EXPIRED_MESSAGE);
  }
  return SESSION_EXPIRED_MESSAGE;
}
