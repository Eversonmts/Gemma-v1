import React, { useEffect, useState } from 'react';
import { CalendarClock } from 'lucide-react';
import { Pedido } from '../types/gema';
import { extractLocalISODate, formatBRL } from '../lib/format';
import { ModalShell } from './ui/Modal';
import { Button } from './ui/Button';
import { SupabaseErrorAlert, SupabaseErrorState } from './SupabaseErrorAlert';

const QUICK_REASONS = [
  'Cliente não atendeu',
  'Pediu outra data',
  'Sem troca/pagamento',
];

export interface RescheduleOrderSubmission {
  motivo: string;
  novaDataEntrega: string | null;
}

interface RescheduleOrderModalProps {
  order: Pedido | null;
  submitting: boolean;
  error?: SupabaseErrorState | null;
  onDismissError?: () => void;
  onCancel: () => void;
  onConfirm: (submission: RescheduleOrderSubmission) => void | Promise<void>;
}

export const RescheduleOrderModal: React.FC<RescheduleOrderModalProps> = ({
  order,
  submitting,
  error = null,
  onDismissError,
  onCancel,
  onConfirm,
}) => {
  const [motivo, setMotivo] = useState('');
  const [novaData, setNovaData] = useState('');

  useEffect(() => {
    if (order) {
      setMotivo(order.motivo_remarcacao || '');
      setNovaData(extractLocalISODate(order.data_entrega) || '');
    }
  }, [order?.id]);

  if (!order) return null;

  const shortId = order.id.slice(0, 6).toUpperCase();

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    void onConfirm({
      motivo: motivo.trim(),
      novaDataEntrega: novaData.trim() || null,
    });
  };

  return (
    <ModalShell
      open={Boolean(order)}
      onClose={() => {
        if (!submitting) onCancel();
      }}
      title="Remarcar Entrega"
      subtitle={`Pedido #${shortId} · ${order.cliente_nome}`}
      icon={<CalendarClock className="w-4 h-4" />}
      headerTone="warning"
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
            form="reschedule-order-form"
            variant="gradient"
            size="md"
            loading={submitting}
            disabled={submitting}
            className="flex-1 min-h-[42px]"
          >
            Mover para Remarcar
          </Button>
        </div>
      }
    >
      <form id="reschedule-order-form" onSubmit={handleSubmit} className="space-y-4">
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

        {error && (
          <SupabaseErrorAlert error={error} onDismiss={onDismissError} />
        )}

        <div className="space-y-2">
          <label className="block text-xs font-bold text-ink">
            Motivo rápido <span className="text-muted font-normal">(opcional)</span>
          </label>
          <div className="flex flex-wrap gap-1.5">
            {QUICK_REASONS.map((reason) => {
              const selected = motivo.trim() === reason;
              return (
                <button
                  key={reason}
                  type="button"
                  disabled={submitting}
                  onClick={() => setMotivo(reason)}
                  className={`px-2.5 py-1.5 rounded-lg border text-xs font-semibold transition-colors cursor-pointer ${
                    selected
                      ? 'bg-amber-500 text-white border-amber-500'
                      : 'bg-surface-2 border-border text-ink hover:border-amber-500/50'
                  }`}
                >
                  {reason}
                </button>
              );
            })}
          </div>
          <textarea
            id="motivo-remarcacao-input"
            value={motivo}
            onChange={(e) => setMotivo(e.target.value)}
            disabled={submitting}
            rows={2}
            placeholder="Ou escreva o motivo livremente..."
            className="w-full rounded-xl border border-border bg-surface px-3 py-2 text-sm text-ink placeholder:text-muted/70 outline-none focus:border-amber-500 focus:ring-2 focus:ring-amber-500/20 resize-none disabled:opacity-60"
          />
        </div>

        <div className="space-y-1.5">
          <label
            htmlFor="nova-data-remarcacao-input"
            className="block text-xs font-bold text-ink"
          >
            Nova data de entrega <span className="text-muted font-normal">(se já souber)</span>
          </label>
          <input
            id="nova-data-remarcacao-input"
            type="date"
            value={novaData}
            onChange={(e) => setNovaData(e.target.value)}
            disabled={submitting}
            className="w-full h-11 rounded-xl border border-border bg-surface px-3 text-sm text-ink outline-none focus:border-amber-500 focus:ring-2 focus:ring-amber-500/20 disabled:opacity-60"
          />
        </div>
      </form>
    </ModalShell>
  );
};
