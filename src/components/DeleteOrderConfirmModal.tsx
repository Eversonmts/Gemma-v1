import React from 'react';
import { X } from 'lucide-react';
import { formatBRL, formatShortDate } from '../lib/format';
import { Pedido } from '../types/gema';

interface DeleteOrderConfirmModalProps {
  order: Pedido | null;
  deleting: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}

export const DeleteOrderConfirmModal: React.FC<DeleteOrderConfirmModalProps> = ({
  order,
  deleting,
  onCancel,
  onConfirm,
}) => {
  if (!order) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/45 backdrop-blur-xs p-0 sm:p-4">
      <div className="w-full sm:max-w-md bg-white rounded-t-3xl sm:rounded-2xl border border-border shadow-2xl overflow-hidden">
        <div className="sm:hidden w-10 h-1.5 bg-slate-300 rounded-full mx-auto mt-3" />
        <div className="px-6 py-4 border-b border-border flex items-center justify-between">
          <h3 className="font-display text-lg font-bold text-ink">Excluir Pedido</h3>
          <button
            type="button"
            disabled={deleting}
            onClick={onCancel}
            className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-muted hover:bg-slate-100 cursor-pointer"
            aria-label="Fechar"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-6 space-y-4">
          <p className="text-sm text-ink leading-relaxed">
            Deseja excluir este pedido? O estoque e o saldo serão estornados.
          </p>

          <div className="p-3.5 rounded-xl bg-slate-50 border border-border text-xs space-y-1">
            <p className="font-semibold text-ink">{order.cliente_nome}</p>
            <p className="text-muted tabular-nums">
              {formatShortDate(order.data_entrega)} ·{' '}
              <strong className="font-mono-num text-ink">
                {formatBRL(order.valor_total)}
              </strong>
            </p>
          </div>

          <div className="flex gap-3 pt-1">
            <button
              type="button"
              disabled={deleting}
              onClick={onCancel}
              className="flex-1 min-h-[44px] rounded-xl border border-border text-sm font-semibold text-muted hover:bg-slate-50 cursor-pointer"
            >
              Cancelar
            </button>
            <button
              type="button"
              disabled={deleting}
              onClick={onConfirm}
              className="flex-1 min-h-[44px] rounded-xl bg-red-600 text-white text-sm font-semibold hover:bg-red-700 disabled:opacity-50 cursor-pointer"
            >
              {deleting ? 'Excluindo...' : 'Sim, Excluir'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
