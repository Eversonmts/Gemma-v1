import React, { useEffect, useMemo, useState } from 'react';
import {
  Ban,
  Bike,
  Calendar,
  Car,
  Edit2,
  SlidersHorizontal,
  Trash2,
} from 'lucide-react';
import {
  formatarDataBR,
  formatBRL,
  formatScheduleLabel,
  getOrderEffectiveDateISO,
} from '../lib/format';
import { DeliveryOwnerType, OrderStatus, Pedido } from '../types/gema';
import { ModalShell } from './ui/Modal';
import { Button } from './ui/Button';

export interface DriverOption {
  id: string;
  nome: string;
}

export interface DeliveryConfigPayload {
  tipoEntregador: DeliveryOwnerType;
  custoEntrega: number;
  entregadorId: string | null;
}

interface OrderAdjustSheetProps {
  order: Pedido | null;
  drivers: DriverOption[];
  isAdmin: boolean;
  canEdit: boolean;
  canDelete: boolean;
  canChangeStatus: boolean;
  canCancel?: boolean;
  saving: boolean;
  onClose: () => void;
  onSaveDeliveryConfig: (order: Pedido, config: DeliveryConfigPayload) => Promise<void>;
  onEditOrder: (order: Pedido) => void;
  onChangeDeliveryDate?: (order: Pedido) => void;
  onChangeStatus: (order: Pedido, nextStatus: OrderStatus) => Promise<void>;
  onRequestCancel?: (order: Pedido) => void;
  onRequestDelete: (order: Pedido) => void;
}

export const OrderAdjustSheet: React.FC<OrderAdjustSheetProps> = ({
  order,
  drivers,
  isAdmin,
  canEdit,
  canDelete,
  canChangeStatus,
  canCancel,
  saving,
  onClose,
  onSaveDeliveryConfig,
  onEditOrder,
  onChangeDeliveryDate,
  onChangeStatus,
  onRequestCancel,
  onRequestDelete,
}) => {
  const [tipoEntregador, setTipoEntregador] = useState<DeliveryOwnerType>('proprio');
  const [custoEntregaInput, setCustoEntregaInput] = useState<string>('');
  const [selectedDriverId, setSelectedDriverId] = useState<string>('');

  useEffect(() => {
    if (!order) return;
    const savedCost = Number(order.custo_entrega) || 0;
    const initialMode: DeliveryOwnerType =
      order.tipo_entregador === 'motouber' || savedCost > 0 ? 'motouber' : 'proprio';
    setTipoEntregador(initialMode);
    setCustoEntregaInput(
      initialMode === 'motouber' && savedCost > 0 ? savedCost.toFixed(2) : ''
    );
    setSelectedDriverId(initialMode === 'proprio' ? '' : order.entregador_id || '');
  }, [order]);

  const parsedCost = useMemo(() => {
    const num = Number(String(custoEntregaInput).replace(',', '.'));
    return Number.isFinite(num) && num > 0 ? Number(num.toFixed(2)) : 0;
  }, [custoEntregaInput]);

  if (!order) return null;

  const taxaEntrega = Number(order.taxa_entrega) || 0;
  const effectiveCusto = tipoEntregador === 'proprio' ? 0 : parsedCost;
  const saldoEntrega = Number((taxaEntrega - effectiveCusto).toFixed(2));
  const saldoPositivo = saldoEntrega >= 0;

  const currentMode: DeliveryOwnerType =
    order.tipo_entregador === 'motouber' || (Number(order.custo_entrega) || 0) > 0
      ? 'motouber'
      : 'proprio';
  const currentCost =
    currentMode === 'proprio' ? 0 : Number((Number(order.custo_entrega) || 0).toFixed(2));
  const currentDriverId = currentMode === 'proprio' ? '' : order.entregador_id || '';
  const nextDriverId = tipoEntregador === 'proprio' ? '' : selectedDriverId;

  const deliveryChanged =
    tipoEntregador !== currentMode ||
    effectiveCusto !== currentCost ||
    nextDriverId !== currentDriverId;

  const handleSelectMode = (mode: DeliveryOwnerType) => {
    setTipoEntregador(mode);
    if (mode === 'proprio') {
      setSelectedDriverId('');
      setCustoEntregaInput('');
    } else if (parsedCost === 0 && (Number(order.custo_entrega) || 0) > 0) {
      setCustoEntregaInput(Number(order.custo_entrega).toFixed(2));
    }
  };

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
      subtitle={`${order.cliente_nome} · ${formatBRL(order.valor_total)} · ${
        order.status === 'entregue'
          ? `Entregue ${formatarDataBR(getOrderEffectiveDateISO(order))}`
          : formatScheduleLabel(order.data_entrega)
      }`}
    >
      <div className="p-4 sm:p-5 space-y-4 overflow-x-hidden min-w-0">
        {isAdmin && (
          <div className="p-3.5 rounded-2xl bg-surface-2 border border-border space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Bike className="w-4 h-4 text-primary shrink-0" />
                <label className="text-xs font-bold text-ink">
                  Modo de Entrega
                </label>
              </div>
              <span className="text-[11px] font-semibold text-muted">
                Taxa cliente: {formatBRL(taxaEntrega)}
              </span>
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                disabled={saving}
                onClick={() => handleSelectMode('proprio')}
                className={`min-h-[54px] px-3 py-2.5 rounded-2xl border text-left transition-all cursor-pointer ${
                  tipoEntregador === 'proprio'
                    ? 'border-primary bg-primary-soft text-ink shadow-xs'
                    : 'border-border bg-surface text-muted hover:text-ink'
                }`}
              >
                <span className="flex items-center gap-1.5 text-xs font-bold text-ink">
                  <Car className="w-4 h-4 text-primary shrink-0" />
                  <span>🚗 Eu mesmo (Próprio)</span>
                </span>
                <span className="block text-[11px] text-muted mt-0.5">
                  Custo R$ 0,00
                </span>
              </button>

              <button
                type="button"
                disabled={saving}
                onClick={() => handleSelectMode('motouber')}
                className={`min-h-[54px] px-3 py-2.5 rounded-2xl border text-left transition-all cursor-pointer ${
                  tipoEntregador === 'motouber'
                    ? 'border-primary bg-primary-soft text-ink shadow-xs'
                    : 'border-border bg-surface text-muted hover:text-ink'
                }`}
              >
                <span className="flex items-center gap-1.5 text-xs font-bold text-ink">
                  <Bike className="w-4 h-4 text-primary shrink-0" />
                  <span>🏍️ MotoUber (Aplicativo)</span>
                </span>
                <span className="block text-[11px] text-muted mt-0.5">
                  Informar valor da corrida
                </span>
              </button>
            </div>

            {tipoEntregador === 'motouber' && (
              <div className="space-y-2.5 pt-1">
                <div className="p-3 rounded-xl bg-amber-50/80 dark:bg-amber-950/35 border border-amber-300/80 dark:border-amber-700/60 space-y-1.5">
                  <label
                    htmlFor="adjust-motouber-cost"
                    className="block text-xs font-bold text-amber-950 dark:text-amber-200"
                  >
                    Valor da Corrida MotoUber (R$)
                  </label>
                  <input
                    id="adjust-motouber-cost"
                    type="number"
                    step="0.01"
                    min="0"
                    inputMode="decimal"
                    disabled={saving}
                    placeholder="Ex: 10,00"
                    value={custoEntregaInput}
                    onChange={(e) => setCustoEntregaInput(e.target.value)}
                    className="w-full min-w-0 min-h-[44px] px-3.5 py-2 bg-surface border border-amber-400/70 dark:border-amber-600 rounded-xl text-base font-mono-num font-bold text-ink outline-none focus:border-primary"
                  />
                </div>

                {drivers.length > 0 && (
                  <div className="space-y-1">
                    <label
                      htmlFor="adjust-team-driver"
                      className="block text-[11px] font-semibold text-muted"
                    >
                      Entregador da Equipe (Opcional)
                    </label>
                    <select
                      id="adjust-team-driver"
                      aria-label="Entregador da Equipe (Opcional)"
                      disabled={saving}
                      value={selectedDriverId}
                      onChange={(e) => setSelectedDriverId(e.target.value)}
                      className="w-full min-w-0 max-w-full min-h-[44px] px-3.5 py-2 bg-surface border border-border rounded-xl text-sm font-medium text-ink outline-none focus:border-primary cursor-pointer"
                    >
                      <option value="">Sem entregador específico / MotoUber</option>
                      {drivers.map((d) => (
                        <option key={d.id} value={d.id}>
                          {d.nome}
                        </option>
                      ))}
                    </select>
                  </div>
                )}
              </div>
            )}

            {/* Instant Delivery Result Simulator */}
            <div className="p-3 rounded-xl bg-surface border border-border space-y-1.5">
              <p className="text-[11px] font-bold uppercase tracking-wider text-muted">
                Simulador Instantâneo da Entrega
              </p>
              <div className="grid grid-cols-3 gap-2 text-center">
                <div className="min-w-0">
                  <span className="block text-[10px] text-muted">Taxa cliente</span>
                  <strong className="font-mono-num text-xs font-bold text-ink block truncate">
                    {formatBRL(taxaEntrega)}
                  </strong>
                </div>
                <div className="min-w-0">
                  <span className="block text-[10px] text-muted">Custo MotoUber</span>
                  <strong className="font-mono-num text-xs font-bold text-rose-600 dark:text-rose-400 block truncate">
                    {formatBRL(effectiveCusto)}
                  </strong>
                </div>
                <div className="min-w-0">
                  <span className="block text-[10px] text-muted">Saldo da Entrega</span>
                  <strong
                    className={`font-mono-num text-xs font-extrabold block truncate ${
                      saldoPositivo
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : 'text-rose-600 dark:text-rose-400'
                    }`}
                  >
                    {formatBRL(saldoEntrega)}
                  </strong>
                </div>
              </div>
            </div>

            <Button
              type="button"
              variant="gradient"
              size="md"
              disabled={!deliveryChanged || saving}
              loading={saving}
              onClick={() =>
                onSaveDeliveryConfig(order, {
                  tipoEntregador,
                  custoEntrega: effectiveCusto,
                  entregadorId: tipoEntregador === 'proprio' ? null : selectedDriverId || null,
                })
              }
              className="w-full min-h-[44px]"
            >
              {deliveryChanged ? 'Salvar Modo de Entrega' : 'Modo de Entrega Atual Salvo'}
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
                  { id: 'proxima', label: 'Próxima' },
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

          {onChangeDeliveryDate && (canEdit || canChangeStatus) && (
            <Button
              type="button"
              variant="outline"
              size="md"
              disabled={saving}
              leftIcon={<Calendar className="w-4 h-4 text-primary" />}
              onClick={() => {
                onClose();
                onChangeDeliveryDate(order);
              }}
              className="w-full"
            >
              Alterar Data da Entrega
            </Button>
          )}

          {(canCancel ?? canChangeStatus) && order.status !== 'cancelado' && (
            <Button
              type="button"
              variant="outline"
              size="md"
              disabled={saving}
              leftIcon={<Ban className="w-4 h-4 text-rose-600 dark:text-rose-400" />}
              onClick={async () => {
                onClose();
                if (onRequestCancel) {
                  onRequestCancel(order);
                } else {
                  await onChangeStatus(order, 'cancelado');
                }
              }}
              className="w-full border-rose-200 dark:border-rose-800/60 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30"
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
