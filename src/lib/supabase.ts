import { createClient, SupabaseClient } from '@supabase/supabase-js';

const metaEnv = (import.meta as { env?: Record<string, string | undefined> }).env ?? {};
export const supabaseUrl = (metaEnv.VITE_SUPABASE_URL || '').trim();
export const supabaseAnonKey = (metaEnv.VITE_SUPABASE_ANON_KEY || '').trim();

const hasValidUrl = /^https?:\/\//i.test(supabaseUrl);
export const isSupabaseConfigured = Boolean(supabaseUrl && supabaseAnonKey && hasValidUrl);

export const supabaseConfigError: string | null = isSupabaseConfigured
  ? null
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
      signInWithPassword: async () => ({
        data: { user: null, session: null },
        error: errObj,
      }),
      signOut: async () => ({ error: null }),
      onAuthStateChange: () => ({
        data: {
          subscription: {
            unsubscribe: () => {},
          },
        },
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

export const supabase: SupabaseClient = isSupabaseConfigured
  ? createClient(supabaseUrl, supabaseAnonKey, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true,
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
    })
  : createUnconfiguredClient();

export function getSupabaseClient(): SupabaseClient {
  return supabase;
}
