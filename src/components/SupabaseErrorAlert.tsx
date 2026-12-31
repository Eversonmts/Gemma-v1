import React from 'react';
import { AlertCircle, X } from 'lucide-react';
import { isJwtExpiredError, SESSION_EXPIRED_MESSAGE } from '../lib/authSession';

export interface SupabaseErrorState {
  message: string;
  details?: string | null;
  hint?: string | null;
  status?: number | null;
  name?: string | null;
  code?: string | null;
}

function safeFormatErrorField(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value === 'string') {
    const trimmed = value.trim();
    return trimmed ? trimmed : null;
  }
  if (typeof value === 'number' || typeof value === 'boolean') {
    return String(value);
  }
  try {
    const json = JSON.stringify(value);
    return json && json !== '{}' ? json : null;
  } catch {
    return String(value);
  }
}

export function extractSupabaseError(
  err: any,
  fallback = 'Erro na operação com o Supabase'
): SupabaseErrorState {
  if (!err) return { message: fallback, details: null, hint: null };

  if (typeof err === 'string') {
    return { message: err.trim() || fallback, details: null, hint: null };
  }

  const status =
    typeof err.status === 'number' && err.status > 0
      ? err.status
      : typeof err.statusCode === 'number' && err.statusCode > 0
        ? err.statusCode
        : null;
  const name = safeFormatErrorField(err.name);
  const code = safeFormatErrorField(err.code);
  const rawMessage =
    safeFormatErrorField(err.message) ||
    safeFormatErrorField(err.error_description) ||
    safeFormatErrorField(err.error) ||
    safeFormatErrorField(err) ||
    fallback;
  const details = safeFormatErrorField(err.details);
  const hint = safeFormatErrorField(err.hint);

  if (isJwtExpiredError(err)) {
    return {
      message: rawMessage || SESSION_EXPIRED_MESSAGE,
      details: details || SESSION_EXPIRED_MESSAGE,
      hint,
      status,
      name,
      code,
    };
  }

  return {
    message: rawMessage,
    details,
    hint,
    status,
    name,
    code,
  };
}

interface SupabaseErrorAlertProps {
  error: SupabaseErrorState | null;
  onDismiss?: () => void;
}

export const SupabaseErrorAlert: React.FC<SupabaseErrorAlertProps> = ({ error, onDismiss }) => {
  if (!error) return null;

  // Nunca exibe o banner vermelho técnico para PGRST303 / JWT expired;
  // a renovação silenciosa e eventual redirecionamento amigável cuidam desse fluxo.
  if (isJwtExpiredError(error)) return null;

  const metaParts = [
    error.status ? `HTTP ${error.status}` : null,
    error.name ? `name: ${error.name}` : null,
    error.code ? `code: ${error.code}` : null,
  ].filter(Boolean);

  return (
    <div
      role="alert"
      className="rounded-2xl bg-danger text-white p-4 gema-elevated-shadow border border-rose-700/60 dark:border-rose-500/40 flex items-start gap-3"
    >
      <AlertCircle className="w-5 h-5 shrink-0 mt-0.5 text-white" />
      <div className="flex-1 min-w-0 space-y-1">
        <p className="text-sm font-bold leading-snug">Erro no Supabase</p>
        {metaParts.length > 0 && (
          <p className="text-[11px] font-mono font-semibold text-rose-100 break-words">
            {metaParts.join(' • ')}
          </p>
        )}
        <p className="text-xs font-medium text-rose-50 break-words">
          Mensagem: {error.message}
        </p>
        {error.details && (
          <p className="text-xs text-rose-100 break-words">
            Detalhes: {error.details}
          </p>
        )}
        {error.hint && (
          <p className="text-xs text-rose-100 break-words">
            Dica: {error.hint}
          </p>
        )}
      </div>
      {onDismiss && (
        <button
          type="button"
          onClick={onDismiss}
          className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-xl text-rose-100 hover:bg-rose-700/80 hover:text-white transition-colors shrink-0 cursor-pointer"
          aria-label="Fechar alerta de erro"
        >
          <X className="w-4 h-4" />
        </button>
      )}
    </div>
  );
};
