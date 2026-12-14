import React from 'react';
import { AlertCircle, X } from 'lucide-react';

export interface SupabaseErrorState {
  message: string;
  details?: string | null;
}

export function extractSupabaseError(err: any, fallback = 'Erro na operação com o Supabase'): SupabaseErrorState {
  if (!err) return { message: fallback, details: null };
  return {
    message: err.message || fallback,
    details: err.details || err.hint || null,
  };
}

interface SupabaseErrorAlertProps {
  error: SupabaseErrorState | null;
  onDismiss?: () => void;
}

export const SupabaseErrorAlert: React.FC<SupabaseErrorAlertProps> = ({ error, onDismiss }) => {
  if (!error) return null;

  return (
    <div
      role="alert"
      className="rounded-2xl bg-red-600 text-white p-4 shadow-lg border border-red-700 flex items-start gap-3"
    >
      <AlertCircle className="w-5 h-5 shrink-0 mt-0.5 text-white" />
      <div className="flex-1 min-w-0 space-y-1">
        <p className="text-sm font-bold leading-snug">Erro no Supabase</p>
        <p className="text-xs font-medium text-red-50 break-words">
          Mensagem: {error.message}
        </p>
        {error.details && (
          <p className="text-xs text-red-100 break-words">
            Detalhes: {error.details}
          </p>
        )}
      </div>
      {onDismiss && (
        <button
          type="button"
          onClick={onDismiss}
          className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-xl text-red-100 hover:bg-red-700 hover:text-white transition-colors shrink-0 cursor-pointer"
          aria-label="Fechar alerta de erro"
        >
          <X className="w-4 h-4" />
        </button>
      )}
    </div>
  );
};
