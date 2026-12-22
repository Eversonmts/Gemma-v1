import React, { useEffect, useState } from 'react';
import { Ban } from 'lucide-react';
import { Pedido } from '../types/gema';
import { formatBRL } from '../lib/format';
import { ModalShell } from './ui/Modal';
import { Button } from './ui/Button';
import { SupabaseErrorAlert, SupabaseErrorState } from './SupabaseErrorAlert';

const MIN_REASON_LENGTH = 3;

interface CancelOrderModalProps {
  order: Pedido | null;
  submitting: boolean;
  error?: SupabaseErrorState | null;
  title?: string;
  confirmLabel?: string;
  onDismissError?: () => void;
  onCancel: () => void;
  onConfirm: (motivo: string) => void | Promise<void>;
}

export const CancelOrderModal: React.FC<CancelOrderModalProps> = ({
  order,
  submitting,
  error = null,
  title = 'Cancelar Pedido',
  confirmLabel = 'Confirmar Cancelamento',
  onDismissError,
  onCancel,
  onConfirm,
}) => {
  const [motivo, setMotivo] = useState('');

  useEffect(() => {
    if (order) {
      setMotivo('');
    }
  }, [order?.id]);

  if (!order) return null;

  const trimmed = motivo.trim();
  const isValid = trimmed.length >= MIN_REASON_LENGTH;
  const remaining = Math.max(0, MIN_REASON_LENGTH - trimmed.length);
  const shortId = order.id.slice(0, 6).toUpperCase();

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!isValid || submitting) return;
    void onConfirm(trimmed);
  };

  return (
    <ModalShell
      open={Boolean(order)}
      onClose={() => {
        if (!submitting) onCancel();
      }}
      title={title}
      subtitle={`Pedido #${shortId} · ${order.cliente_nome}`}
      icon={<Ban className="w-4 h-4" />}
      headerTone="danger"
      maxWidthClass="max-w-md"
      footer={
        <div className="flex items-center gap-2 w-full">
          <Button
            type="button"
            variant="outline"
            size="md"
            disabled={submitting}
            onClick={onCancel}
            className="flex-1 min-h-[42px]"
          >
            Voltar
          </Button>
          <Button
            type="submit"
            form="cancel-order-form"
            variant="danger"
            size="md"
            loading={submitting}
            disabled={!isValid || submitting}
            className="flex-1 min-h-[42px]"
          >
            {confirmLabel}
          </Button>
        </div>
      }
    >
      <form id="cancel-order-form" onSubmit={handleSubmit} className="space-y-4">
        <div className="rounded-xl border border-border bg-surface-2 p-3 flex items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="text-xs font-bold text-ink truncate">
              {order.cliente_nome}
            </p>
            <p className="text-[11px] text-muted">
              Pedido #{shortId}
            </p>
          </div>
          <span className="font-mono-num text-sm font-extrabold text-ink shrink-0">
            {formatBRL(order.valor_total)}
          </span>
        </div>

        <p className="text-xs text-muted leading-relaxed">
          O pedido será marcado como <strong className="text-rose-600 dark:text-rose-400">Cancelado</strong>, não entrará em Fiado nem em Comissões e o administrador será notificado imediatamente.
        </p>

        {error && (
          <SupabaseErrorAlert error={error} onDismiss={onDismissError} />
        )}

        <div className="space-y-1.5">
          <label
            htmlFor="motivo-cancelamento-input"
            className="block text-xs font-bold text-ink"
          >
            Motivo do cancelamento <span className="text-rose-600">*</span>
          </label>
          <textarea
            id="motivo-cancelamento-input"
            value={motivo}
            onChange={(e) => setMotivo(e.target.value)}
            disabled={submitting}
            rows={3}
            autoFocus
            placeholder="Descreva o motivo (ex.: cliente desistiu, endereço incorreto, falta de produto...)"
            className="w-full rounded-xl border border-border bg-surface px-3 py-2.5 text-sm text-ink placeholder:text-muted/70 outline-none focus:border-rose-500 focus:ring-2 focus:ring-rose-500/20 resize-none disabled:opacity-60"
          />
          <div className="flex items-center justify-between text-[11px]">
            <span
              className={
                isValid
                  ? 'text-emerald-600 dark:text-emerald-400 font-semibold'
                  : 'text-amber-600 dark:text-amber-400 font-medium'
              }
            >
              {isValid
                ? 'Motivo válido — pronto para confirmar'
                : `Digite pelo menos ${remaining} caractere${remaining === 1 ? '' : 's'} para confirmar`}
            </span>
            <span className="font-mono-num text-muted">
              {trimmed.length} car.
            </span>
          </div>
        </div>
      </form>
    </ModalShell>
  );
};
