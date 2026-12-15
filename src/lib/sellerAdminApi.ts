import { isSupabaseConfigured, supabase, supabaseConfigError } from './supabase';
import { EquipePermission, UsuarioEquipe } from '../types/gema';

export type SellerPermissionsPayload = Record<EquipePermission, boolean>;

export interface CreateSellerInput {
  nome: string;
  email: string;
  password: string;
  permissions: SellerPermissionsPayload;
}

export interface SetSellerActiveInput {
  memberId: string;
  ativo: boolean;
}

export interface SellerActionResult {
  ok: boolean;
  member?: UsuarioEquipe;
  message?: string;
  error?: string;
}

async function extractEdgeFunctionError(
  error: unknown,
  fallback: string
): Promise<string> {
  if (error && typeof error === 'object') {
    const errObj = error as {
      message?: string;
      name?: string;
      context?: Response;
    };

    if (errObj.context && typeof errObj.context.json === 'function') {
      try {
        const readable =
          typeof errObj.context.clone === 'function'
            ? errObj.context.clone()
            : errObj.context;
        const body = (await readable.json()) as { error?: string; message?: string };
        if (typeof body?.error === 'string' && body.error.trim()) {
          return body.error.trim();
        }
        if (typeof body?.message === 'string' && body.message.trim()) {
          return body.message.trim();
        }
      } catch {
        // ignore invalid JSON body from Edge Function error response
      }
    }

    const msg = String(errObj.message || '').trim();
    if (
      errObj.name === 'FunctionsFetchError' ||
      msg.includes('Failed to send a request to the Edge Function')
    ) {
      return 'Não foi possível alcançar a Edge Function manage-seller no Supabase. Verifique se ela foi implantada.';
    }
    if (msg) return msg;
  }

  return fallback;
}

async function invokeManageSeller(
  payload: Record<string, unknown>,
  fallbackError: string
): Promise<SellerActionResult> {
  if (!isSupabaseConfigured) {
    return {
      ok: false,
      error:
        supabaseConfigError ||
        'Configuração do Supabase ausente para executar esta operação.',
    };
  }

  const { data: sessionData, error: sessionError } =
    await supabase.auth.getSession();
  const accessToken = sessionData?.session?.access_token;

  if (sessionError || !accessToken) {
    return {
      ok: false,
      error: 'Sessão do administrador expirada. Faça login novamente.',
    };
  }

  const { data, error } = await supabase.functions.invoke('manage-seller', {
    body: payload,
    headers: {
      Authorization: `Bearer ${accessToken}`,
    },
  });

  if (error) {
    const message = await extractEdgeFunctionError(error, fallbackError);
    return { ok: false, error: message };
  }

  const responseBody = (data || {}) as {
    ok?: boolean;
    member?: UsuarioEquipe;
    message?: string;
    error?: string;
  };

  if (responseBody.error) {
    return { ok: false, error: responseBody.error };
  }

  return {
    ok: Boolean(responseBody.ok ?? true),
    member: responseBody.member,
    message: responseBody.message,
  };
}

export async function createSellerViaEdgeFunction(
  input: CreateSellerInput
): Promise<SellerActionResult> {
  return invokeManageSeller(
    {
      action: 'create_seller',
      nome: input.nome.trim(),
      email: input.email.trim().toLowerCase(),
      password: input.password,
      permissions: input.permissions,
    },
    'Não foi possível cadastrar o vendedor.'
  );
}

export async function setSellerActiveViaEdgeFunction(
  input: SetSellerActiveInput
): Promise<SellerActionResult> {
  return invokeManageSeller(
    {
      action: 'set_seller_active',
      memberId: input.memberId,
      ativo: input.ativo,
    },
    'Não foi possível alterar o status de acesso do vendedor.'
  );
}
