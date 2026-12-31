import React from 'react';
import {
  ArrowLeft,
  Ban,
  BellRing,
  Bike,
  Calendar,
  CalendarClock,
  CheckCircle2,
  CreditCard,
  Edit2,
  MapPin,
  MessageCircle,
  Navigation,
  Package,
  Phone,
  RotateCcw,
  SlidersHorizontal,
  Star,
  Truck,
  User,
} from 'lucide-react';
import {
  buildMapsUrl,
  buildWazeUrl,
  buildWhatsAppUrl,
  formatarDataBR,
  formatBRL,
  formatOrderMacroAddress,
  formatScheduleLabel,
  getOrderAddressParts,
  getOrderEffectiveDateISO,
} from '../lib/format';
import { PAYMENT_METHOD_DISPLAY } from '../lib/orderMutations';
import {
  computeOrderPaymentSnapshot,
  formatPaymentStatusLabel,
  getPaymentStatusBadgeClass,
} from '../lib/orderPaymentHelpers';
import { FinanceiroResultadoEntrega, OrderStatus, Pedido } from '../types/gema';
import { FullScreenDetailOverlay } from './ui/FullScreenDetailOverlay';
import { Button } from './ui/Button';

interface OrderDetailModalProps {
  order: Pedido | null;
  isAdmin: boolean;
  isDriver: boolean;
  canEdit: boolean;
  canAdjust: boolean;
  canChangeStatus: boolean;
  canCancel?: boolean;
  driverName?: string | null;
  deliveryResult?: FinanceiroResultadoEntrega;
  updating: boolean;
  onClose: () => void;
  onEditOrder: (order: Pedido) => void;
  onOpenAdjust: (order: Pedido) => void;
  onChangeDeliveryDate?: (order: Pedido) => void;
  onOpenWhatsApp?: (order: Pedido) => void;
  onAdvanceStatus: (order: Pedido, nextStatus: OrderStatus) => void;
  onRequestCancel?: (order: Pedido) => void;
  onRequestReschedule?: (order: Pedido) => void;
  onToggleProxima?: (order: Pedido) => void;
}

const STATUS_LABELS: Record<OrderStatus, string> = {
  analise: 'Em Análise',
  pendente: 'Pendente',
  em_rota: 'Em Rota',
  proxima: 'Próxima Entrega',
  remarcar: 'Remarcar',
  entregue: 'Finalizado',
  cancelado: 'Cancelado',
};

export const OrderDetailModal: React.FC<OrderDetailModalProps> = ({
  order,
  isAdmin,
  isDriver,
  canEdit,
  canAdjust,
  canChangeStatus,
  canCancel,
  driverName = null,
  deliveryResult,
  updating,
  onClose,
  onEditOrder,
  onOpenAdjust,
  onChangeDeliveryDate,
  onOpenWhatsApp,
  onAdvanceStatus,
  onRequestCancel,
  onRequestReschedule,
  onToggleProxima,
}) => {
  if (!order) return null;

  const phone = order.clientes?.telefone || null;
  const addrParts = getOrderAddressParts(order);
  const formattedAddr = formatOrderMacroAddress(addrParts);
  const fullAddr = formattedAddr.full || 'Endereço não informado';

  const mapsUrl = buildMapsUrl(
    addrParts.endereco,
    addrParts.bairro,
    addrParts.numero,
    addrParts.cidade
  );
  const wazeUrl = buildWazeUrl(
    addrParts.endereco,
    addrParts.bairro,
    addrParts.numero,
    addrParts.cidade
  );
  const waMessage =
    order.status === 'em_rota'
      ? `Olá ${order.cliente_nome}! Seu pedido de ${formatBRL(order.valor_total)} saiu para entrega!`
      : `Olá ${order.cliente_nome}, sobre seu pedido no valor de ${formatBRL(order.valor_total)}.`;
  const waUrl = buildWhatsAppUrl(phone, waMessage);

  const isFiado =
    order.status_pagamento === 'fiado' || order.forma_pagamento === 'fiado';
  const payLabel = isFiado
    ? 'Fiado (Revenda)'
    : PAYMENT_METHOD_DISPLAY[order.forma_pagamento || 'nao_informado'] || 'Pgto a definir';
  const paySnap = computeOrderPaymentSnapshot(order);

  const motoUberCost = Math.max(
    Number(order.custo_entrega) || 0,
    deliveryResult?.custo_real_entrega || 0
  );
  const taxaEntrega = Number(order.taxa_entrega) || 0;
  const resultadoEntrega = Number((taxaEntrega - motoUberCost).toFixed(2));

  return (
    <FullScreenDetailOverlay
      open={Boolean(order)}
      onClose={onClose}
      backLabel="Voltar"
      maxWidthClass="max-w-2xl"
      headerTone="gradient"
      icon={<Package className="w-4 h-4" />}
      title={order.cliente_nome}
      subtitle={`${STATUS_LABELS[order.status]} · ${formatBRL(order.valor_total)}`}
    >
      <div className="p-4 sm:p-5 rounded-2xl bg-surface border border-border shadow-sm space-y-4 text-sm text-ink overflow-x-hidden">
        {/* Quick GPS & WhatsApp Row */}
        <div className={`grid gap-2.5 ${wazeUrl ? 'grid-cols-3' : 'grid-cols-2'}`}>
          {mapsUrl ? (
            <a
              href={mapsUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="min-h-[44px] px-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-colors"
            >
              <Navigation className="w-4 h-4 shrink-0" />
              <span>Maps</span>
            </a>
          ) : (
            <span className="min-h-[44px] px-2.5 rounded-xl bg-surface-2 border border-border text-muted text-xs font-semibold inline-flex items-center justify-center gap-1.5 opacity-60">
              <MapPin className="w-4 h-4 shrink-0" />
              <span>Sem endereço</span>
            </span>
          )}

          {wazeUrl && (
            <a
              href={wazeUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="min-h-[44px] px-2.5 rounded-xl bg-sky-500 hover:bg-sky-600 text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-colors"
            >
              <Navigation className="w-4 h-4 shrink-0" />
              <span>Waze</span>
            </a>
          )}

          {onOpenWhatsApp ? (
            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenWhatsApp(order);
              }}
              className="min-h-[44px] px-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
            >
              <MessageCircle className="w-4 h-4 shrink-0" />
              <span>WhatsApp</span>
            </button>
          ) : waUrl ? (
            <a
              href={waUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="min-h-[44px] px-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold inline-flex items-center justify-center gap-2 transition-colors"
            >
              <MessageCircle className="w-4 h-4 shrink-0" />
              <span>WhatsApp</span>
            </a>
          ) : (
            <span className="min-h-[44px] px-3 rounded-xl bg-surface-2 border border-border text-muted text-xs font-semibold inline-flex items-center justify-center gap-1.5 opacity-60">
              <Phone className="w-4 h-4 shrink-0" />
              <span>Sem telefone</span>
            </span>
          )}
        </div>

        {/* Client & Delivery Metadata */}
        <div className="space-y-2.5 text-xs sm:text-sm border-t border-border pt-3">
          <div className="flex items-start gap-2">
            <MapPin className="w-4 h-4 text-primary shrink-0 mt-0.5" />
            <div className="min-w-0">
              <p className="text-[11px] font-semibold text-muted">Endereço</p>
              <p className="font-medium text-ink break-words">{fullAddr}</p>
            </div>
          </div>

          {phone && (
            <div className="flex items-start gap-2">
              <Phone className="w-4 h-4 text-primary shrink-0 mt-0.5" />
              <div className="min-w-0">
                <p className="text-[11px] font-semibold text-muted">Telefone</p>
                <p className="font-mono-num font-medium text-ink">{phone}</p>
              </div>
            </div>
          )}

          <div className="grid grid-cols-2 gap-3 pt-1">
            <div className="flex items-start gap-2 min-w-0">
              <Calendar className="w-4 h-4 text-primary shrink-0 mt-0.5" />
              <div className="min-w-0">
                <p className="text-[11px] font-semibold text-muted">
                  {order.status === 'entregue' ? 'Data da Entrega' : 'Previsão'}
                </p>
                <p className="text-xs font-semibold text-ink truncate">
                  {order.status === 'entregue'
                    ? formatarDataBR(getOrderEffectiveDateISO(order))
                    : formatScheduleLabel(order.data_entrega)}
                </p>
              </div>
            </div>

            <div className="flex items-start gap-2 min-w-0">
              <CreditCard className="w-4 h-4 text-primary shrink-0 mt-0.5" />
              <div className="min-w-0">
                <p className="text-[11px] font-semibold text-muted">Pagamento</p>
                <div className="flex items-center gap-1.5 flex-wrap">
                  <p className="text-xs font-semibold text-ink truncate">{payLabel}</p>
                  <span
                    className={`px-1.5 py-0.2 rounded-full text-[10px] font-bold border ${getPaymentStatusBadgeClass(
                      order.status_pagamento
                    )}`}
                  >
                    {formatPaymentStatusLabel(order.status_pagamento)}
                  </span>
                </div>
                <p className="text-[10.5px] font-mono-num text-muted mt-0.5">
                  Pago: <strong className="text-ink">{formatBRL(paySnap.valorPago)}</strong> · Saldo:{' '}
                  <strong
                    className={
                      paySnap.saldoPendente > 0.009
                        ? 'text-amber-600 dark:text-amber-400'
                        : 'text-emerald-600 dark:text-emerald-400'
                    }
                  >
                    {formatBRL(paySnap.saldoPendente)}
                  </strong>
                </p>
              </div>
            </div>

            {isAdmin && order.vendedor_nome && (
              <div className="flex items-start gap-2 min-w-0">
                <User className="w-4 h-4 text-primary shrink-0 mt-0.5" />
                <div className="min-w-0">
                  <p className="text-[11px] font-semibold text-muted">Vendedor</p>
                  <p className="text-xs font-semibold text-ink truncate">
                    {order.vendedor_nome}
                  </p>
                </div>
              </div>
            )}

            {driverName && !isDriver && (
              <div className="flex items-start gap-2 min-w-0">
                <Bike className="w-4 h-4 text-primary shrink-0 mt-0.5" />
                <div className="min-w-0">
                  <p className="text-[11px] font-semibold text-muted">Entregador</p>
                  <p className="text-xs font-semibold text-ink truncate">{driverName}</p>
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Items */}
        <div className="border-t border-border pt-3 space-y-2">
          <p className="text-xs font-bold text-muted uppercase tracking-wide">
            Itens do Pedido
          </p>
          {order.pedido_itens && order.pedido_itens.length > 0 ? (
            <div className="divide-y divide-border rounded-xl border border-border bg-surface-2/60 overflow-hidden">
              {order.pedido_itens.map((it) => (
                <div
                  key={it.id}
                  className="px-3 py-2 flex items-center justify-between gap-2 text-xs"
                >
                  <span className="font-semibold text-ink min-w-0 truncate">
                    {it.quantidade}x {it.produto_nome}
                  </span>
                  <span className="font-mono-num font-bold text-ink shrink-0">
                    {formatBRL(
                      (Number(it.preco_unitario_venda) || 0) * (Number(it.quantidade) || 1)
                    )}
                  </span>
                </div>
              ))}
            </div>
          ) : (
            <p className="text-xs text-muted">Sem itens detalhados.</p>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-xs text-muted">
            <span>
              Produtos:{' '}
              <strong className="font-mono-num text-ink">
                {formatBRL(order.valor_produtos)}
              </strong>{' '}
              · Taxa:{' '}
              <strong className="font-mono-num text-ink">
                {formatBRL(taxaEntrega)}
              </strong>
            </span>
            <span className="font-mono-num text-base font-extrabold text-emerald-600 dark:text-emerald-400">
              Total: {formatBRL(order.valor_total)}
            </span>
          </div>

          {isAdmin && motoUberCost > 0 && (
            <p className="text-[11px] font-mono-num text-muted">
              MotoUber: {formatBRL(motoUberCost)} · Saldo entrega:{' '}
              <span
                className={
                  resultadoEntrega >= 0
                    ? 'text-emerald-600 font-semibold'
                    : 'text-rose-600 font-semibold'
                }
              >
                {formatBRL(resultadoEntrega)}
              </span>
            </p>
          )}
        </div>

        {/* Observações */}
        {order.observacoes && (
          <div className="p-3 rounded-xl bg-amber-50/80 dark:bg-amber-950/35 border border-amber-200 dark:border-amber-800/60 text-xs text-amber-950 dark:text-amber-200 break-words">
            <strong>Observações:</strong> {order.observacoes}
          </div>
        )}

        {/* Informações de Remarcação */}
        {order.status === 'remarcar' &&
          (order.motivo_remarcacao || order.remarcado_em) && (
            <div className="p-3 rounded-xl bg-amber-50/90 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-800/60 text-xs text-amber-950 dark:text-amber-200 space-y-1 break-words">
              <p className="font-bold flex items-center gap-1.5 text-amber-700 dark:text-amber-300">
                <CalendarClock className="w-3.5 h-3.5 shrink-0" />
                Pedido para Remarcar
              </p>
              {order.motivo_remarcacao && (
                <p>
                  <strong>Motivo:</strong> {order.motivo_remarcacao}
                </p>
              )}
              {order.remarcado_em && (
                <p className="text-[11px] text-amber-700/90 dark:text-amber-300/90">
                  Remarcado em:{' '}
                  {new Date(order.remarcado_em).toLocaleString('pt-BR', {
                    dateStyle: 'short',
                    timeStyle: 'short',
                  })}
                </p>
              )}
            </div>
          )}

        {/* Informações de Cancelamento */}
        {order.status === 'cancelado' &&
          (order.motivo_cancelamento || order.cancelado_por || order.cancelado_em) && (
            <div className="p-3 rounded-xl bg-rose-50/90 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800/60 text-xs text-rose-900 dark:text-rose-200 space-y-1 break-words">
              <p className="font-bold flex items-center gap-1.5 text-rose-700 dark:text-rose-300">
                <Ban className="w-3.5 h-3.5 shrink-0" />
                Pedido Cancelado
              </p>
              {order.motivo_cancelamento && (
                <p>
                  <strong>Motivo:</strong> {order.motivo_cancelamento}
                </p>
              )}
              {(order.cancelado_por || order.cancelado_em) && (
                <p className="text-[11px] text-rose-700/90 dark:text-rose-300/90">
                  {order.cancelado_por ? `Cancelado por: ${order.cancelado_por}` : ''}
                  {order.cancelado_por && order.cancelado_em ? ' · ' : ''}
                  {order.cancelado_em
                    ? new Date(order.cancelado_em).toLocaleString('pt-BR', {
                        dateStyle: 'short',
                        timeStyle: 'short',
                      })
                    : ''}
                </p>
              )}
            </div>
          )}

        {/* Primary Status & Edit Actions */}
        <div className="pt-2 border-t border-border space-y-2">
          {canChangeStatus && order.status === 'analise' && (
            <Button
              type="button"
              variant="gradient"
              size="md"
              disabled={updating}
              onClick={() => {
                onClose();
                onAdvanceStatus(order, 'pendente');
              }}
              leftIcon={<CheckCircle2 className="w-4 h-4" />}
              className="w-full min-h-[44px]"
            >
              Aprovar Pedido (Mover para Pendentes)
            </Button>
          )}

          {canChangeStatus &&
            (order.status === 'pendente' ||
              order.status === 'em_rota' ||
              order.status === 'proxima') && (
              <div className="flex flex-wrap gap-2">
                {(order.status === 'em_rota' || order.status === 'proxima') && (
                  <Button
                    type="button"
                    variant="outline"
                    size="md"
                    disabled={updating}
                    onClick={() => {
                      onClose();
                      onAdvanceStatus(order, 'pendente');
                    }}
                    leftIcon={<ArrowLeft className="w-4 h-4 text-amber-600" />}
                    className="flex-1 min-w-[120px] min-h-[44px]"
                  >
                    Pendente
                  </Button>
                )}
                {(order.status === 'pendente' || order.status === 'proxima') && (
                  <Button
                    type="button"
                    variant="outline"
                    size="md"
                    disabled={updating}
                    onClick={() => {
                      onClose();
                      onAdvanceStatus(order, 'em_rota');
                    }}
                    leftIcon={<Truck className="w-4 h-4 text-primary" />}
                    className="flex-1 min-w-[120px] min-h-[44px]"
                  >
                    Em Rota
                  </Button>
                )}
                {(order.status === 'em_rota' || order.status === 'proxima') && (
                  <Button
                    type="button"
                    variant="outline"
                    size="md"
                    disabled={updating}
                    onClick={() => {
                      onClose();
                      if (onToggleProxima) {
                        onToggleProxima(order);
                      } else {
                        onAdvanceStatus(
                          order,
                          order.status === 'proxima' ? 'em_rota' : 'proxima'
                        );
                      }
                    }}
                    leftIcon={
                      <Star
                        className={`w-4 h-4 ${
                          order.status === 'proxima'
                            ? 'text-orange-500 fill-orange-500'
                            : 'text-orange-500'
                        }`}
                      />
                    }
                    className={`flex-1 min-w-[130px] min-h-[44px] ${
                      order.status === 'proxima'
                        ? 'border-orange-500 bg-orange-500/10 text-orange-700 dark:text-orange-300'
                        : 'border-orange-300 dark:border-orange-800/60 text-orange-700 dark:text-orange-300'
                    }`}
                  >
                    {order.status === 'proxima' ? 'Próxima (Ativa)' : 'Próxima'}
                  </Button>
                )}
                {onRequestReschedule && (
                  <Button
                    type="button"
                    variant="outline"
                    size="md"
                    disabled={updating}
                    onClick={() => {
                      onClose();
                      onRequestReschedule(order);
                    }}
                    leftIcon={<CalendarClock className="w-4 h-4 text-amber-600" />}
                    className="flex-1 min-w-[120px] min-h-[44px]"
                  >
                    Remarcar
                  </Button>
                )}
                <Button
                  type="button"
                  variant="gradient"
                  size="md"
                  disabled={updating}
                  onClick={() => {
                    onClose();
                    onAdvanceStatus(order, 'entregue');
                  }}
                  leftIcon={<CheckCircle2 className="w-4 h-4" />}
                  className="flex-1 min-w-[140px] min-h-[44px]"
                >
                  Marcar Entregue
                </Button>
              </div>
            )}

          {canChangeStatus && order.status === 'remarcar' && (
            <Button
              type="button"
              variant="gradient"
              size="md"
              disabled={updating}
              onClick={() => {
                onClose();
                onAdvanceStatus(order, 'pendente');
              }}
              leftIcon={<RotateCcw className="w-4 h-4" />}
              className="w-full min-h-[44px]"
            >
              Voltar para Pendentes
            </Button>
          )}

          {canChangeStatus &&
            (order.status === 'entregue' || order.status === 'cancelado') && (
              <Button
                type="button"
                variant="outline"
                size="md"
                disabled={updating}
                onClick={() => {
                  onClose();
                  onAdvanceStatus(order, 'pendente');
                }}
                leftIcon={<RotateCcw className="w-4 h-4 text-primary" />}
                className="w-full min-h-[44px]"
              >
                Reabrir Pedido (Voltar para Pendente)
              </Button>
            )}

          <div className="grid grid-cols-2 gap-2">
            {canEdit && (
              <Button
                type="button"
                variant="outline"
                size="md"
                disabled={updating}
                onClick={() => {
                  onClose();
                  onEditOrder(order);
                }}
                leftIcon={<Edit2 className="w-4 h-4 text-primary" />}
                className="min-h-[42px]"
              >
                Editar Pedido
              </Button>
            )}
            {canAdjust && (
              <Button
                type="button"
                variant="outline"
                size="md"
                disabled={updating}
                onClick={() => {
                  onClose();
                  onOpenAdjust(order);
                }}
                leftIcon={<SlidersHorizontal className="w-4 h-4 text-muted" />}
                className={canEdit ? 'min-h-[42px]' : 'col-span-2 min-h-[42px]'}
              >
                Ajustes / Entregador
              </Button>
            )}
            {onChangeDeliveryDate &&
              (canEdit || (!isDriver && canChangeStatus)) && (
                <Button
                  type="button"
                  variant="outline"
                  size="md"
                  disabled={updating}
                  onClick={() => {
                    onClose();
                    onChangeDeliveryDate(order);
                  }}
                  leftIcon={<Calendar className="w-4 h-4 text-primary" />}
                  className="col-span-2 min-h-[42px]"
                >
                  Alterar Data da Entrega
                </Button>
              )}
            {(canCancel ?? (!isDriver && canChangeStatus)) && order.status !== 'cancelado' && (
              <Button
                type="button"
                variant="outline"
                size="md"
                disabled={updating}
                onClick={() => {
                  onClose();
                  if (onRequestCancel) {
                    onRequestCancel(order);
                  } else {
                    onAdvanceStatus(order, 'cancelado');
                  }
                }}
                leftIcon={<Ban className="w-4 h-4 text-rose-600 dark:text-rose-400" />}
                className="col-span-2 min-h-[42px] border-rose-200 dark:border-rose-800/60 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30"
              >
                Cancelar Pedido
              </Button>
            )}
          </div>
        </div>
      </div>
    </FullScreenDetailOverlay>
  );
};
