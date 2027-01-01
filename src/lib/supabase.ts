import { createClient, Session, SupabaseClient } from '@supabase/supabase-js';
import {
  emitSessionExpired,
  isJwtExpiredError,
  isPermissionDeniedError,
  isSessionExpiringSoon,
  resetSessionExpiredDebounce,
  SESSION_EXPIRED_MESSAGE,
} from './authSession';

const metaEnv = (import.meta as { env?: Record<string, string | undefined> }).env ?? {};

function sanitizeEnvValue(raw: string | undefined): string {
  return String(raw ?? '')
    .trim()
    .replace(/^['"]+|['"]+$/g, '')
    .trim();
}

function sanitizeSupabaseUrl(raw: string | undefined): string {
  return sanitizeEnvValue(raw)
    .replace(/\s+/g, '')
    .replace(/\/+$/g, '');
}

function isValidHttpUrl(value: string): boolean {
  if (!value) return false;
  try {
    const parsed = new URL(value);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

export const supabaseUrl = sanitizeSupabaseUrl(metaEnv.VITE_SUPABASE_URL);
export const supabaseAnonKey = sanitizeEnvValue(metaEnv.VITE_SUPABASE_ANON_KEY).replace(/\s+/g, '');

const hasValidUrl = isValidHttpUrl(supabaseUrl);
export const isSupabaseConfigured = Boolean(supabaseUrl && supabaseAnonKey && hasValidUrl);

export const supabaseConfigError: string | null = isSupabaseConfigured
  ? null
  : supabaseUrl && !hasValidUrl
    ? `URL do Supabase inválida ("${supabaseUrl}"). Verifique VITE_SUPABASE_URL (deve começar com https:// e não ter espaços, aspas ou barra final extra).`
    : 'Configuração do Supabase ausente. Defina VITE_SUPABASE_URL e VITE_SUPABASE_ANON_KEY nas variáveis de ambiente.';

function createUnconfiguredClient(): SupabaseClient {
  const errObj = {
    message:
      supabaseConfigError ||
      'Supabase não configurado. Verifique VITE_SUPABASE_URL e VITE_SUPABASE_ANON_KEY.',
  };

  const makeQueryBuilder = () => {
    const result = Promise.resolve({ data: null, error: errObj });
    const builder: any = {
      select: () => builder,
      insert: () => builder,
      update: () => builder,
      delete: () => builder,
      eq: () => builder,
      neq: () => builder,
      is: () => builder,
      gt: () => builder,
      lt: () => builder,
      or: () => builder,
      in: () => builder,
      gte: () => builder,
      lte: () => builder,
      order: () => builder,
      limit: () => builder,
      single: () => builder,
      maybeSingle: () => builder,
      then: (onFulfilled: any, onRejected: any) => result.then(onFulfilled, onRejected),
    };
    return builder;
  };

  return {
    from: () => makeQueryBuilder(),
    rpc: async () => ({ data: null, error: errObj }),
    auth: {
      getSession: async () => ({ data: { session: null }, error: errObj }),
      getUser: async () => ({ data: { user: null }, error: errObj }),
      refreshSession: async () => ({ data: { session: null, user: null }, error: errObj }),
      signInWithPassword: async () => ({
        data: { user: null, session: null },
        error: errObj,
      }),
      signInWithOtp: async () => ({
        data: { user: null, session: null, messageId: null },
        error: errObj,
      }),
      verifyOtp: async () => ({
        data: { user: null, session: null },
        error: errObj,
      }),
      signOut: async () => ({ error: null }),
      resetPasswordForEmail: async () => ({ data: {}, error: errObj }),
      updateUser: async () => ({ data: { user: null }, error: errObj }),
      onAuthStateChange: () => ({
        data: {
          subscription: {
            unsubscribe: () => {},
          },
        },
      }),
    },
    storage: {
      from: () => ({
        upload: async () => ({ data: null, error: errObj }),
        remove: async () => ({ data: null, error: errObj }),
        getPublicUrl: () => ({ data: { publicUrl: '' } }),
      }),
    },
    functions: {
      invoke: async () => ({ data: null, error: errObj }),
    },
    channel: () => {
      const ch: any = {
        on: () => ch,
        subscribe: () => ch,
        unsubscribe: async () => 'ok',
      };
      return ch;
    },
    removeChannel: async () => 'ok',
  } as unknown as SupabaseClient;
}

let inFlightRefreshPromise: Promise<{
  ok: boolean;
  expired: boolean;
  session: Session | null;
  error?: unknown;
}> | null = null;

function getHeaderValue(headers: HeadersInit | undefined, name: string): string {
  if (!headers) return '';
  if (headers instanceof Headers) return headers.get(name) || '';
  if (Array.isArray(headers)) {
    const found = headers.find(([k]) => k.toLowerCase() === name.toLowerCase());
    return found ? found[1] : '';
  }
  const lower = name.toLowerCase();
  for (const [k, v] of Object.entries(headers)) {
    if (k.toLowerCase() === lower) return String(v ?? '');
  }
  return '';
}

function withUpdatedAuthHeader(headersInit: HeadersInit | undefined, token: string): Headers {
  const next = new Headers(headersInit);
  next.set('Authorization', `Bearer ${token}`);
  return next;
}

/**
 * Garante uma sessão ativa e renova o JWT no máximo uma vez por rajada
 * quando estiver expirado ou prestes a expirar (< 60s).
 */
export async function ensureFreshSession(options?: {
  forceRefresh?: boolean;
  notifyOnExpire?: boolean;
}): Promise<{
  ok: boolean;
  expired: boolean;
  session: Session | null;
  error?: unknown;
}> {
  if (!isSupabaseConfigured) {
    return { ok: false, expired: false, session: null, error: supabaseConfigError };
  }

  if (inFlightRefreshPromise) {
    return inFlightRefreshPromise;
  }

  const force = Boolean(options?.forceRefresh);
  const notify = options?.notifyOnExpire !== false;

  const task = (async () => {
    try {
      const { data: sessionData, error: sessionErr } = await supabase.auth.getSession();
      const currentSession = sessionData?.session ?? null;

      if (sessionErr) {
        if (isJwtExpiredError(sessionErr) && notify) {
          emitSessionExpired(SESSION_EXPIRED_MESSAGE);
        }
        return {
          ok: false,
          expired: isJwtExpiredError(sessionErr),
          session: null,
          error: sessionErr,
        };
      }

      if (!currentSession || !currentSession.access_token || !currentSession.user?.id) {
        if (notify) {
          emitSessionExpired(SESSION_EXPIRED_MESSAGE);
        }
        return { ok: false, expired: true, session: null };
      }

      const sessionRole = String(currentSession.user?.role || '').toLowerCase();
      if (sessionRole && sessionRole !== 'authenticated') {
        if (notify) {
          emitSessionExpired(SESSION_EXPIRED_MESSAGE);
        }
        return { ok: false, expired: true, session: null };
      }

      if (!force && !isSessionExpiringSoon(currentSession.expires_at, 60)) {
        resetSessionExpiredDebounce();
        return { ok: true, expired: false, session: currentSession };
      }

      const { data: refreshData, error: refreshErr } = await supabase.auth.refreshSession();
      const refreshedSession = refreshData?.session ?? null;
      const refreshedRole = String(refreshedSession?.user?.role || '').toLowerCase();
      if (
        refreshErr ||
        !refreshedSession?.access_token ||
        !refreshedSession?.user?.id ||
        (refreshedRole && refreshedRole !== 'authenticated')
      ) {
        if (notify) {
          emitSessionExpired(SESSION_EXPIRED_MESSAGE);
        }
        return {
          ok: false,
          expired: true,
          session: null,
          error: refreshErr || new Error(SESSION_EXPIRED_MESSAGE),
        };
      }

      resetSessionExpiredDebounce();
      return { ok: true, expired: false, session: refreshedSession };
    } catch (err) {
      const expired = isJwtExpiredError(err);
      if (expired && notify) {
        emitSessionExpired(SESSION_EXPIRED_MESSAGE);
      }
      return { ok: false, expired, session: null, error: err };
    }
  })().finally(() => {
    inFlightRefreshPromise = null;
  });

  inFlightRefreshPromise = task;
  return task;
}

/**
 * Confirma via supabase.auth.getSession() (+ refresh se estiver expirando) que existe
 * uma sessão `authenticated` válida antes de disparar queries em tabelas protegidas.
 */
export async function ensureAuthenticatedSession(options?: {
  notifyOnExpire?: boolean;
}): Promise<Session | null> {
  const result = await ensureFreshSession({
    notifyOnExpire: options?.notifyOnExpire ?? true,
  });
  if (!result.ok || !result.session?.access_token || !result.session?.user?.id) {
    return null;
  }
  const role = String(result.session.user.role || '').toLowerCase();
  if (role && role !== 'authenticated') {
    return null;
  }
  return result.session;
}

function resolveRequestUrl(input: RequestInfo | URL): string {
  if (typeof input === 'string') return input;
  if (input instanceof URL) return input.href;
  return input.url || '';
}

export interface SupabaseFailedFetchInfo {
  method: string;
  url: string;
  name: string;
  message: string;
  at: number;
}

let lastFailedFetchInfo: SupabaseFailedFetchInfo | null = null;

export function getLastSupabaseFailedFetch(): SupabaseFailedFetchInfo | null {
  return lastFailedFetchInfo;
}

export function clearLastSupabaseFailedFetch(): void {
  lastFailedFetchInfo = null;
}

export function isLiteralFailedToFetch(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as { name?: string; message?: string; status?: number };
  const hasHttpStatus = typeof e.status === 'number' && e.status > 0;
  if (hasHttpStatus) return false;
  const msg = String(e.message || '').trim().toLowerCase();
  const name = String(e.name || '').trim();
  return (
    (name === 'TypeError' && msg.includes('failed to fetch')) ||
    (name === 'AuthRetryableFetchError' && msg.includes('failed to fetch')) ||
    msg === 'failed to fetch'
  );
}

const safeSupabaseFetch: typeof fetch = async (input, init) => {
  const url = resolveRequestUrl(input);
  const method = (init?.method || (input instanceof Request ? input.method : 'GET')).toUpperCase();
  try {
    return await fetch(input, init);
  } catch (err) {
    const errName = err instanceof Error ? err.name : typeof err;
    const errMessage = err instanceof Error ? err.message : String(err ?? '');
    if (errName !== 'AbortError') {
      lastFailedFetchInfo = {
        method,
        url,
        name: errName,
        message: errMessage,
        at: Date.now(),
      };
      console.error(`[Supabase] Erro no fetch (${method} ${url}):`, err);
    }
    throw err;
  }
};

async function isResponseJwtExpired(response: Response): Promise<boolean> {
  let bodyText = '';
  try {
    bodyText = await response.clone().text();
  } catch {
    bodyText = '';
  }
  if (isJwtExpiredError({ status: response.status, message: bodyText })) {
    return true;
  }
  if (bodyText) {
    try {
      const parsed = JSON.parse(bodyText);
      if (isJwtExpiredError({ ...parsed, status: response.status })) {
        return true;
      }
    } catch {
      // ignora texto não JSON
    }
  }
  return false;
}

const fetchWithJwtRecovery: typeof fetch = async (input, init) => {
  const replayableRequest = input instanceof Request ? input.clone() : null;
  const response = await safeSupabaseFetch(input, init);
  if (response.status !== 401 && response.status !== 403) {
    return response;
  }

  const url = resolveRequestUrl(input);

  // Só intercepta chamadas autenticadas ao PostgREST (nunca /auth/v1/ ou anon)
  if (!url.includes('/rest/v1/')) {
    return response;
  }

  const authHeader =
    getHeaderValue(init?.headers, 'authorization') ||
    (input instanceof Request ? input.headers.get('authorization') || '' : '');
  const bearer = authHeader.replace(/^Bearer\s+/i, '').trim();
  const isAnonCall = !bearer || bearer === supabaseAnonKey;

  let bodyText = '';
  try {
    bodyText = await response.clone().text();
  } catch {
    bodyText = '';
  }

  let isPermDenied = isPermissionDeniedError({ status: response.status, message: bodyText });
  if (!isPermDenied && bodyText) {
    try {
      const parsed = JSON.parse(bodyText);
      isPermDenied = isPermissionDeniedError({ ...parsed, status: response.status });
    } catch {
      // ignora texto não JSON
    }
  }

  // Se uma tabela protegida retornou "permission denied" em chamada anon ou sem sessão válida,
  // redireciona imediatamente ao login via emitSessionExpired (somente fora de rotas públicas).
  if (isAnonCall) {
    if (isPermDenied && typeof window !== 'undefined') {
      const p = window.location.pathname.replace(/\/+$/, '').toLowerCase();
      const isPublicRoute =
        p === '/portal' ||
        p.startsWith('/portal/') ||
        p === '/loja' ||
        p.startsWith('/loja/') ||
        p === '/lojavirtual' ||
        p.startsWith('/lojavirtual/') ||
        p === '/pedido' ||
        p.startsWith('/pedido/') ||
        p === '/login' ||
        p === '/redefinir-senha';
      if (!isPublicRoute) {
        emitSessionExpired(SESSION_EXPIRED_MESSAGE);
      }
    }
    return response;
  }

  const isExpired = await isResponseJwtExpired(response);
  if (!isExpired && !isPermDenied) {
    return response;
  }

  // Tentativa silenciosa única de renovar o JWT antes de qualquer alerta visual
  const refreshResult = await ensureFreshSession({ forceRefresh: true, notifyOnExpire: false });
  if (!refreshResult.ok || !refreshResult.session?.access_token) {
    emitSessionExpired(SESSION_EXPIRED_MESSAGE);
    return response;
  }

  // Se permission denied em chamada com JWT válido e o token não mudou, não entra em loop de retry
  if (isPermDenied && !isExpired && refreshResult.session.access_token === bearer) {
    return response;
  }

  const canReplayBody = !init?.body || typeof init.body === 'string';
  if (!canReplayBody) {
    return response;
  }

  const retryHeaders = withUpdatedAuthHeader(
    init?.headers || (replayableRequest ? replayableRequest.headers : undefined),
    refreshResult.session.access_token
  );

  const retryResponse = await safeSupabaseFetch(replayableRequest || input, {
    ...init,
    headers: retryHeaders,
  });

  if (
    (retryResponse.status === 401 || retryResponse.status === 403) &&
    (await isResponseJwtExpired(retryResponse))
  ) {
    emitSessionExpired(SESSION_EXPIRED_MESSAGE);
  }

  return retryResponse;
};

export const supabase: SupabaseClient = isSupabaseConfigured
  ? createClient(supabaseUrl, supabaseAnonKey, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true,
      },
      global: {
        fetch: fetchWithJwtRecovery,
      },
    })
  : createUnconfiguredClient();

export const supabasePublic: SupabaseClient = isSupabaseConfigured
  ? createClient(supabaseUrl, supabaseAnonKey, {
      auth: {
        persistSession: false,
        autoRefreshToken: false,
        detectSessionInUrl: false,
      },
      global: {
        fetch: safeSupabaseFetch,
      },
    })
  : createUnconfiguredClient();

// Cliente isolado para área "Minha Conta" da loja virtual (Phone OTP).
// Usa storageKey dedicado para nunca interferir nem ser encerrado pelo login da equipe em App.tsx.
export const supabaseCustomer: SupabaseClient = isSupabaseConfigured
  ? createClient(supabaseUrl, supabaseAnonKey, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: false,
        storageKey: 'lojaki-customer-auth',
      },
      global: {
        fetch: safeSupabaseFetch,
      },
    })
  : createUnconfiguredClient();

export function getSupabaseClient(): SupabaseClient {
  return supabase;
}
