import React, { useEffect, useState } from 'react';
import {
  Ban,
  Bike,
  Edit2,
  SlidersHorizontal,
  Trash2,
} from 'lucide-react';
import { formatBRL, formatScheduleLabel } from '../lib/format';
import { OrderStatus, Pedido } from '../types/gema';
import { ModalShell } from './ui/Modal';
import { Button } from './ui/Button';

export interface DriverOption {
  id: string;
  nome: string;
}

interface OrderAdjustSheetProps {
  order: Pedido | null;
  drivers: DriverOption[];
  isAdmin: boolean;
  canEdit: boolean;
  canDelete: boolean;
  canChangeStatus: boolean;
  saving: boolean;
  onClose: () => void;
  onAssignDriver: (order: Pedido, nextDriverId: string | null) => Promise<void>;
  onEditOrder: (order: Pedido) => void;
  onChangeStatus: (order: Pedido, nextStatus: OrderStatus) => Promise<void>;
  onRequestDelete: (order: Pedido) => void;
}

export const OrderAdjustSheet: React.FC<OrderAdjustSheetProps> = ({
  order,
  drivers,
  isAdmin,
  canEdit,
  canDelete,
  canChangeStatus,
  saving,
  onClose,
  onAssignDriver,
  onEditOrder,
  onChangeStatus,
  onRequestDelete,
}) => {
  const [selectedDriverId, setSelectedDriverId] = useState<string>('');

  useEffect(() => {
    setSelectedDriverId(order?.entregador_id || '');
  }, [order]);

  if (!order) return null;

  const currentDriverId = order.entregador_id || '';
  const driverChanged = selectedDriverId !== currentDriverId;

  return (
    <ModalShell
      open={Boolean(order)}
      onClose={() => {
        if (!saving) onClose();
      }}
      maxWidth="md"
      headerTone="default"
      icon={<SlidersHorizontal className="w-5 h-5" />}
      title="Ajustes do Pedido"
      subtitle={`${order.cliente_nome} · ${formatBRL(order.valor_total)} · ${formatScheduleLabel(order.data_entrega)}`}
    >
      <div className="p-4 sm:p-5 space-y-4 overflow-x-hidden min-w-0">
        {isAdmin && (
          <div className="p-3.5 rounded-2xl bg-surface-2 border border-border space-y-2.5">
            <div className="flex items-center gap-2">
              <Bike className="w-4 h-4 text-primary shrink-0" />
              <label className="text-xs font-bold text-ink">
                Entregador Responsável
              </label>
            </div>

            <select
              aria-label="Entregador Responsável"
              disabled={saving}
              value={selectedDriverId}
              onChange={(e) => setSelectedDriverId(e.target.value)}
              className="w-full min-w-0 max-w-full min-h-[44px] px-3.5 py-2 bg-surface border border-border rounded-xl text-sm font-medium text-ink outline-none focus:border-primary cursor-pointer"
            >
              <option value="">Todos / Eu mesmo</option>
              {drivers.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.nome}
                </option>
              ))}
            </select>

            <Button
              type="button"
              variant="gradient"
              size="md"
              disabled={!driverChanged || saving}
              loading={saving}
              onClick={() => onAssignDriver(order, selectedDriverId || null)}
              className="w-full"
            >
              {driverChanged ? 'Salvar Entregador' : 'Entregador Atual Salvo'}
            </Button>
          </div>
        )}

        {canChangeStatus && (
          <div className="space-y-1.5">
            <label className="block text-xs font-semibold text-muted">
              Alterar Status Diretamente
            </label>
            <div className="grid grid-cols-2 gap-2">
              {(
                [
                  { id: 'pendente', label: 'Pendente' },
                  { id: 'em_rota', label: 'Em Rota' },
                  { id: 'entregue', label: 'Entregue' },
                  { id: 'cancelado', label: 'Cancelado' },
                ] as const
              ).map((st) => {
                const isCurrent = order.status === st.id;
                return (
                  <button
                    key={st.id}
                    type="button"
                    disabled={saving || isCurrent}
                    onClick={async () => {
                      onClose();
                      await onChangeStatus(order, st.id);
                    }}
                    className={`min-h-[42px] px-3 rounded-xl border text-xs font-semibold transition-colors cursor-pointer disabled:cursor-default ${
                      isCurrent
                        ? 'bg-primary text-white border-primary'
                        : 'bg-surface-2 text-ink border-border hover:border-primary/40'
                    }`}
                  >
                    {st.label}
                  </button>
                );
              })}
            </div>
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1 border-t border-border">
          {canEdit && (
            <Button
              type="button"
              variant="outline"
              size="md"
              disabled={saving}
              leftIcon={<Edit2 className="w-4 h-4 text-primary" />}
              onClick={() => {
                onClose();
                onEditOrder(order);
              }}
              className="w-full"
            >
              Editar Pedido
            </Button>
          )}

          {canChangeStatus && order.status !== 'cancelado' && (
            <Button
              type="button"
              variant="outline"
              size="md"
              disabled={saving}
              leftIcon={<Ban className="w-4 h-4 text-amber-600" />}
              onClick={async () => {
                onClose();
                await onChangeStatus(order, 'cancelado');
              }}
              className="w-full"
            >
              Cancelar Pedido
            </Button>
          )}

          {canDelete && (
            <Button
              type="button"
              variant="danger"
              size="md"
              disabled={saving}
              leftIcon={<Trash2 className="w-4 h-4" />}
              onClick={() => {
                onClose();
                onRequestDelete(order);
              }}
              className="w-full sm:col-span-2"
            >
              Excluir Pedido
            </Button>
          )}
        </div>
      </div>
    </ModalShell>
  );
};
