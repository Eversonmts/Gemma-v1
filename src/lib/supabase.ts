import { createClient, Session, SupabaseClient } from '@supabase/supabase-js';
import {
  emitSessionExpired,
  isJwtExpiredError,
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

      if (!currentSession) {
        return { ok: false, expired: true, session: null };
      }

      if (!force && !isSessionExpiringSoon(currentSession.expires_at, 60)) {
        resetSessionExpiredDebounce();
        return { ok: true, expired: false, session: currentSession };
      }

      const { data: refreshData, error: refreshErr } = await supabase.auth.refreshSession();
      if (refreshErr || !refreshData?.session?.access_token) {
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
      return { ok: true, expired: false, session: refreshData.session };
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

function resolveRequestUrl(input: RequestInfo | URL): string {
  if (typeof input === 'string') return input;
  if (input instanceof URL) return input.href;
  return input.url || '';
}

function isNetworkFetchError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as { name?: string; message?: string };
  if (e.name === 'AbortError') return false;
  const msg = String(e.message || '').toLowerCase();
  return (
    e.name === 'TypeError' ||
    msg.includes('failed to fetch') ||
    msg.includes('networkerror') ||
    msg.includes('load failed') ||
    msg.includes('fetch failed')
  );
}

const NETWORK_ERROR_MESSAGE =
  'Não foi possível conectar ao servidor Supabase. Verifique sua conexão com a internet, CORS e se VITE_SUPABASE_URL está correto.';

function buildNetworkErrorResponse(url: string, err: unknown): Response {
  const detail = err instanceof Error ? err.message : String(err || 'Failed to fetch');
  const payload = {
    code: 'NETWORK_ERROR',
    error: 'network_error',
    error_description: NETWORK_ERROR_MESSAGE,
    msg: NETWORK_ERROR_MESSAGE,
    message: NETWORK_ERROR_MESSAGE,
    details: `Falha ao acessar ${url}: ${detail}`,
    hint: 'Confirme sua conexão de rede e a URL configurada em VITE_SUPABASE_URL.',
  };
  return new Response(JSON.stringify(payload), {
    status: 503,
    statusText: 'Service Unavailable',
    headers: { 'Content-Type': 'application/json' },
  });
}

const safeSupabaseFetch: typeof fetch = async (input, init) => {
  const url = resolveRequestUrl(input);
  const method = init?.method || (input instanceof Request ? input.method : 'GET');
  try {
    return await fetch(input, init);
  } catch (err) {
    if (isNetworkFetchError(err)) {
      console.error(`[Supabase] Falha de rede (${method} ${url}):`, err);
      return buildNetworkErrorResponse(url, err);
    }
    throw err;
  }
};

const fetchWithJwtRecovery: typeof fetch = async (input, init) => {
  const response = await safeSupabaseFetch(input, init);
  if (response.status !== 401) {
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
  if (!bearer || bearer === supabaseAnonKey) {
    return response;
  }

  let bodyText = '';
  try {
    bodyText = await response.clone().text();
  } catch {
    bodyText = '';
  }

  let isExpired = isJwtExpiredError({ status: 401, message: bodyText });
  if (!isExpired && bodyText) {
    try {
      const parsed = JSON.parse(bodyText);
      isExpired = isJwtExpiredError({ ...parsed, status: 401 });
    } catch {
      // ignora texto não JSON
    }
  }

  if (!isExpired) {
    return response;
  }

  const refreshResult = await ensureFreshSession({ forceRefresh: true, notifyOnExpire: false });
  if (!refreshResult.ok || !refreshResult.session?.access_token) {
    emitSessionExpired(SESSION_EXPIRED_MESSAGE);
    return response;
  }

  const canReplayBody = !init?.body || typeof init.body === 'string';
  if (!canReplayBody) {
    return response;
  }

  const retryHeaders = withUpdatedAuthHeader(
    init?.headers || (input instanceof Request ? input.headers : undefined),
    refreshResult.session.access_token
  );

  const retryResponse = await safeSupabaseFetch(input, {
    ...init,
    headers: retryHeaders,
  });

  if (retryResponse.status === 401) {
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
