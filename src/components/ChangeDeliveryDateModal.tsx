import React, { useEffect, useState } from 'react';
import { Calendar } from 'lucide-react';
import {
  extractLocalISODate,
  formatarDataBR,
  formatBRL,
  getHojeLocalISO,
  getOntemLocalISO,
  getOrderEffectiveDateISO,
} from '../lib/format';
import { Pedido } from '../types/gema';
import { ModalShell } from './ui/Modal';
import { Button } from './ui/Button';
import { SupabaseErrorAlert, SupabaseErrorState } from './SupabaseErrorAlert';

interface ChangeDeliveryDateModalProps {
  order: Pedido | null;
  saving: boolean;
  error: SupabaseErrorState | null;
  onDismissError: () => void;
  onCancel: () => void;
  onConfirm: (newDateISO: string) => void;
}

export const ChangeDeliveryDateModal: React.FC<ChangeDeliveryDateModalProps> = ({
  order,
  saving,
  error,
  onDismissError,
  onCancel,
  onConfirm,
}) => {
  const [dataEntrega, setDataEntrega] = useState<string>(() => getHojeLocalISO());
  const [validationError, setValidationError] = useState<string | null>(null);

  useEffect(() => {
    if (!order) return;
    const initial =
      extractLocalISODate(order.data_entrega) ||
      (order.status === 'entregue' ? getOrderEffectiveDateISO(order) : getHojeLocalISO());
    setDataEntrega(initial);
    setValidationError(null);
  }, [order]);

  if (!order) return null;

  const hojeISO = getHojeLocalISO();
  const ontemISO = getOntemLocalISO();
  const isHoje = dataEntrega === hojeISO;
  const isOntem = dataEntrega === ontemISO;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (saving) return;

    const clean = extractLocalISODate(dataEntrega);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(clean)) {
      setValidationError('Selecione uma data de entrega válida.');
      return;
    }

    setValidationError(null);
    onConfirm(clean);
  };

  return (
    <ModalShell
      open={Boolean(order)}
      onClose={() => {
        if (!saving) onCancel();
      }}
      maxWidth="sm"
      headerTone="default"
      icon={<Calendar className="w-5 h-5" />}
      title="Alterar Data da Entrega"
      subtitle={`${order.cliente_nome} · ${formatBRL(order.valor_total)}`}
    >
      <form onSubmit={handleSubmit} className="p-4 sm:p-5 space-y-4 overflow-x-hidden">
        <SupabaseErrorAlert error={error} onDismiss={onDismissError} />

        {validationError && (
          <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800/60 text-xs font-semibold text-rose-700 dark:text-rose-300">
            {validationError}
          </div>
        )}

        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <label
              htmlFor="change-delivery-date-input"
              className="text-xs font-bold text-ink"
            >
              Data da Entrega
            </label>
            <span className="text-xs font-semibold text-primary tabular-nums">
              {formatarDataBR(dataEntrega)}
            </span>
          </div>

          <input
            id="change-delivery-date-input"
            type="date"
            value={dataEntrega}
            disabled={saving}
            onChange={(e) => {
              setValidationError(null);
              setDataEntrega(e.target.value);
            }}
            className="w-full min-w-0 max-w-full min-h-[44px] px-3.5 py-2 bg-surface-2 border border-border rounded-xl text-base sm:text-sm font-medium text-ink outline-none focus:border-primary"
          />

          <div className="grid grid-cols-2 gap-2 pt-0.5">
            <button
              type="button"
              disabled={saving}
              onClick={() => {
                setValidationError(null);
                setDataEntrega(hojeISO);
              }}
              className={`min-h-[38px] px-3 rounded-xl border text-xs font-semibold transition-colors cursor-pointer ${
                isHoje
                  ? 'bg-primary text-white border-primary shadow-xs'
                  : 'bg-surface text-muted border-border hover:text-ink hover:bg-surface-2'
              }`}
            >
              Hoje ({formatarDataBR(hojeISO).slice(0, 5)})
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={() => {
                setValidationError(null);
                setDataEntrega(ontemISO);
              }}
              className={`min-h-[38px] px-3 rounded-xl border text-xs font-semibold transition-colors cursor-pointer ${
                isOntem
                  ? 'bg-primary text-white border-primary shadow-xs'
                  : 'bg-surface text-muted border-border hover:text-ink hover:bg-surface-2'
              }`}
            >
              Ontem ({formatarDataBR(ontemISO).slice(0, 5)})
            </button>
          </div>
        </div>

        {order.status === 'entregue' && (
          <p className="text-[11px] text-muted leading-relaxed bg-surface-2 border border-border rounded-xl px-3 py-2">
            Ao salvar, o Dashboard, o Histórico, o Financeiro e as Comissões do vendedor serão atualizados para esta data.
          </p>
        )}

        <div className="flex gap-2.5 pt-1">
          <Button
            type="button"
            variant="outline"
            disabled={saving}
            onClick={onCancel}
            className="flex-1"
          >
            Cancelar
          </Button>
          <Button
            type="submit"
            variant="gradient"
            loading={saving}
            className="flex-[1.5]"
          >
            {saving ? 'Salvando...' : 'Salvar Data'}
          </Button>
        </div>
      </form>
    </ModalShell>
  );
};
