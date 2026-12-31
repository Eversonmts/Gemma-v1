import React from 'react';
import { AlertCircle, X } from 'lucide-react';
import { isJwtExpiredError, SESSION_EXPIRED_MESSAGE } from '../lib/authSession';

export interface SupabaseErrorState {
  message: string;
  details?: string | null;
  status?: number | null;
  name?: string | null;
  code?: string | null;
}

export function extractSupabaseError(
  err: any,
  fallback = 'Erro na operação com o Supabase'
): SupabaseErrorState {
  if (!err) return { message: fallback, details: null };

  const status =
    typeof err.status === 'number' && err.status > 0
      ? err.status
      : typeof err.statusCode === 'number' && err.statusCode > 0
        ? err.statusCode
        : null;
  const name = err.name ? String(err.name).trim() || null : null;
  const code = err.code ? String(err.code).trim() || null : null;
  const rawMessage = err.message
    ? String(err.message)
    : err.error_description
      ? String(err.error_description)
      : fallback;
  const detailsParts = [
    err.details ? String(err.details) : null,
    err.hint ? String(err.hint) : null,
  ].filter(Boolean);

  if (isJwtExpiredError(err)) {
    return {
      message: rawMessage || SESSION_EXPIRED_MESSAGE,
      details: detailsParts.length > 0 ? detailsParts.join(' • ') : SESSION_EXPIRED_MESSAGE,
      status,
      name,
      code,
    };
  }

  return {
    message: rawMessage,
    details: detailsParts.length > 0 ? detailsParts.join(' • ') : null,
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
