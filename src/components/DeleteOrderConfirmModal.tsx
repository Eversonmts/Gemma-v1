import React from 'react';
import { Ban, Trash2 } from 'lucide-react';
import { formatBRL, formatScheduleLabel } from '../lib/format';
import { Pedido } from '../types/gema';
import { ModalShell } from './ui/Modal';
import { Button } from './ui/Button';

export type OrderDestructiveMode = 'cancelar' | 'excluir';

interface DeleteOrderConfirmModalProps {
  order: Pedido | null;
  mode?: OrderDestructiveMode;
  deleting: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}

export const DeleteOrderConfirmModal: React.FC<DeleteOrderConfirmModalProps> = ({
  order,
  mode = 'excluir',
  deleting,
  onCancel,
  onConfirm,
}) => {
  if (!order) return null;

  const isCancelMode = mode === 'cancelar';
  const isFinalized = order.status === 'entregue';

  return (
    <ModalShell
      open={Boolean(order)}
      onClose={() => {
        if (!deleting) onCancel();
      }}
      maxWidth="md"
      headerTone={isCancelMode ? 'default' : 'danger'}
      icon={isCancelMode ? <Ban className="w-5 h-5" /> : <Trash2 className="w-5 h-5" />}
      title={
        isCancelMode
          ? 'Cancelar Venda'
          : isFinalized
            ? 'Excluir Pedido (Definitivo)'
            : 'Excluir Pedido'
      }
      subtitle={
        isCancelMode
          ? 'O pedido será marcado como cancelado com estorno seguro'
          : 'Ação irreversível'
      }
      footer={
        <div className="flex gap-3">
          <Button
            type="button"
            variant="outline"
            disabled={deleting}
            onClick={onCancel}
            className="flex-1"
          >
            Voltar
          </Button>
          <Button
            type="button"
            variant="danger"
            loading={deleting}
            onClick={onConfirm}
            className="flex-1"
          >
            {deleting
              ? isCancelMode
                ? 'Cancelando...'
                : 'Excluindo...'
              : isCancelMode
                ? 'Confirmar Cancelamento'
                : 'Excluir Definitivamente'}
          </Button>
        </div>
      }
    >
      <div className="p-5 sm:p-6 space-y-4">
        {isCancelMode ? (
          <p className="text-sm text-ink leading-relaxed">
            Deseja cancelar a venda de <strong>{order.cliente_nome}</strong>? Os
            lançamentos financeiros e de estoque vinculados serão estornados de forma
            segura.
          </p>
        ) : (
          <div className="p-3.5 rounded-xl bg-rose-500/12 border border-rose-500/35 text-sm text-rose-700 dark:text-rose-200 leading-relaxed font-medium">
            Isso removerá o pedido e qualquer lançamento financeiro ligado a ele.
          </div>
        )}

        <div className="p-4 rounded-2xl bg-surface-2 border border-border text-xs space-y-1">
          <p className="font-bold text-ink text-sm">{order.cliente_nome}</p>
          <p className="text-muted tabular-nums">
            {formatScheduleLabel(order.data_entrega)} ·{' '}
            <strong className="font-mono-num text-ink">
              {formatBRL(order.valor_total)}
            </strong>
          </p>
        </div>
      </div>
    </ModalShell>
  );
};
