import { isSupabaseConfigured, supabase, supabaseConfigError } from './supabase';

export interface ResetSellerPasswordInput {
  memberId: string;
  newPassword: string;
}

export type ResetSellerPasswordErrorKind =
  | 'communication'
  | 'authorization'
  | 'validation'
  | 'password_update';

export interface ResetSellerPasswordResult {
  ok: boolean;
  message?: string;
  error?: string;
  errorKind?: ResetSellerPasswordErrorKind;
}

interface ParsedFunctionError {
  message: string;
  kind: ResetSellerPasswordErrorKind;
}

async function parseResetFunctionError(
  error: unknown
): Promise<ParsedFunctionError> {
  if (error && typeof error === 'object') {
    const errObj = error as {
      message?: string;
      name?: string;
      context?: Response;
    };

    const ctx = errObj.context;
    const status = typeof ctx?.status === 'number' ? ctx.status : undefined;

    let serverMessage = '';
    let serverCode = '';

    if (ctx && typeof ctx.json === 'function') {
      try {
        const readable =
          typeof ctx.clone === 'function' ? ctx.clone() : ctx;
        const body = (await readable.json()) as {
          error?: string;
          message?: string;
          code?: string;
        };
        if (typeof body?.error === 'string' && body.error.trim()) {
          serverMessage = body.error.trim();
        } else if (typeof body?.message === 'string' && body.message.trim()) {
          serverMessage = body.message.trim();
        }
        if (typeof body?.code === 'string') {
          serverCode = body.code.trim();
        }
      } catch {
        // ignore non-JSON body (e.g., gateway 404/502 HTML/text)
      }
    }

    const rawMsg = String(errObj.message || '').trim();
    const isNetworkOrMissingFn =
      errObj.name === 'FunctionsFetchError' ||
      errObj.name === 'FunctionsRelayError' ||
      rawMsg.includes('Failed to send a request to the Edge Function') ||
      (status === 404 && !serverCode) ||
      status === 502 ||
      status === 503 ||
      status === 504;

    if (isNetworkOrMissingFn) {
      return {
        kind: 'communication',
        message:
          'Não foi possível comunicar com a Edge Function "reset-seller-password" no Supabase. Verifique sua conexão e confirme se ela foi implantada no projeto (supabase functions deploy reset-seller-password).',
      };
    }

    if (status === 401 || status === 403) {
      return {
        kind: 'authorization',
        message:
          serverMessage ||
          (status === 401
            ? 'Sessão expirada ou inválida. Faça login novamente como administrador.'
            : 'Acesso negado. Apenas administradores ativos podem redefinir senhas de vendedores.'),
      };
    }

    if (status === 400 || status === 404 || status === 422) {
      return {
        kind: 'password_update',
        message:
          serverMessage ||
          'Não foi possível atualizar a senha do vendedor. Verifique os dados informados.',
      };
    }

    if (serverMessage) {
      return {
        kind: 'password_update',
        message: serverMessage,
      };
    }

    if (rawMsg) {
      return {
        kind: 'communication',
        message: rawMsg,
      };
    }
  }

  return {
    kind: 'password_update',
    message: 'Não foi possível concluir a redefinição de senha do vendedor.',
  };
}

export async function resetSellerPasswordViaEdgeFunction(
  input: ResetSellerPasswordInput
): Promise<ResetSellerPasswordResult> {
  if (!isSupabaseConfigured) {
    return {
      ok: false,
      errorKind: 'communication',
      error:
        supabaseConfigError ||
        'Configuração do Supabase ausente para redefinir a senha.',
    };
  }

  if (!input.memberId.trim()) {
    return {
      ok: false,
      errorKind: 'validation',
      error: 'Vendedor não identificado para redefinição de senha.',
    };
  }

  if (input.newPassword.length < 6) {
    return {
      ok: false,
      errorKind: 'validation',
      error: 'A nova senha deve ter pelo menos 6 caracteres.',
    };
  }

  const { data: sessionData, error: sessionError } =
    await supabase.auth.getSession();
  const accessToken = sessionData?.session?.access_token;

  if (sessionError || !accessToken) {
    return {
      ok: false,
      errorKind: 'authorization',
      error:
        'Sessão do administrador expirada ou não autenticada. Faça login novamente.',
    };
  }

  const { data, error } = await supabase.functions.invoke(
    'reset-seller-password',
    {
      body: {
        memberId: input.memberId.trim(),
        newPassword: input.newPassword,
      },
      headers: {
        Authorization: `Bearer ${accessToken}`,
      },
    }
  );

  if (error) {
    const parsed = await parseResetFunctionError(error);
    return {
      ok: false,
      errorKind: parsed.kind,
      error: parsed.message,
    };
  }

  const responseBody = (data || {}) as {
    ok?: boolean;
    message?: string;
    error?: string;
  };

  if (responseBody.error) {
    return {
      ok: false,
      errorKind: 'password_update',
      error: responseBody.error,
    };
  }

  return {
    ok: Boolean(responseBody.ok ?? true),
    message: responseBody.message || 'Senha do vendedor redefinida com sucesso.',
  };
}
