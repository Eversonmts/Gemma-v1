import { isSupabaseConfigured, supabase, supabaseConfigError } from './supabase';

export interface ResetSellerPasswordInput {
  email: string;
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

export async function sendSellerPasswordResetEmail(
  input: ResetSellerPasswordInput
): Promise<ResetSellerPasswordResult> {
  if (!isSupabaseConfigured) {
    return {
      ok: false,
      errorKind: 'communication',
      error:
        supabaseConfigError ||
        'Configuração do Supabase ausente para enviar e-mail de redefinição.',
    };
  }

  const cleanEmail = input.email.trim().toLowerCase();
  if (!cleanEmail || !cleanEmail.includes('@')) {
    return {
      ok: false,
      errorKind: 'validation',
      error: 'Informe um endereço de e-mail válido para enviar o link de redefinição.',
    };
  }

  const redirectTo =
    typeof window !== 'undefined' && window.location?.origin
      ? window.location.origin
      : undefined;

  const { error } = await supabase.auth.resetPasswordForEmail(cleanEmail, {
    redirectTo,
  });

  if (error) {
    const msgLower = String(error.message || '').toLowerCase();
    if (msgLower.includes('rate limit') || error.status === 429) {
      return {
        ok: false,
        errorKind: 'password_update',
        error:
          'Limite de envios atingido no momento. Aguarde alguns instantes antes de solicitar outro e-mail.',
      };
    }

    return {
      ok: false,
      errorKind: 'password_update',
      error:
        error.message ||
        'Não foi possível enviar o e-mail de redefinição de senha.',
    };
  }

  return {
    ok: true,
    message: `E-mail de redefinição enviado para ${cleanEmail}.`,
  };
}
