import React from 'react';
import { Trash2 } from 'lucide-react';
import { formatBRL, formatScheduleLabel } from '../lib/format';
import { Pedido } from '../types/gema';
import { ModalShell } from './ui/Modal';
import { Button } from './ui/Button';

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
    <ModalShell
      open={Boolean(order)}
      onClose={() => {
        if (!deleting) onCancel();
      }}
      maxWidth="md"
      headerTone="danger"
      icon={<Trash2 className="w-5 h-5" />}
      title="Excluir Pedido"
      subtitle="Ação irreversível"
      footer={
        <div className="flex gap-3">
          <Button
            type="button"
            variant="outline"
            disabled={deleting}
            onClick={onCancel}
            className="flex-1"
          >
            Cancelar
          </Button>
          <Button
            type="button"
            variant="danger"
            loading={deleting}
            onClick={onConfirm}
            className="flex-1"
          >
            {deleting ? 'Excluindo...' : 'Sim, Excluir'}
          </Button>
        </div>
      }
    >
      <div className="p-5 sm:p-6 space-y-4">
        <p className="text-sm text-ink leading-relaxed">
          Deseja excluir este pedido? O estoque e o saldo serão estornados automaticamente.
        </p>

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
