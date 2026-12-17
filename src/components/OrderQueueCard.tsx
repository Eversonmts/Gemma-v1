import React, { useRef } from 'react';
import {
  BellRing,
  Bike,
  Calendar,
  CheckCircle2,
  GripVertical,
  MapPin,
  MessageCircle,
  Navigation,
  RotateCcw,
  SlidersHorizontal,
  Truck,
} from 'lucide-react';
import {
  buildMapsUrl,
  buildWhatsAppUrl,
  formatBRL,
  formatScheduledShortBadge,
  isFutureScheduledDate,
} from '../lib/format';
import { PAYMENT_METHOD_DISPLAY } from '../lib/orderMutations';
import { renderWhatsAppTemplate } from '../lib/whatsappTemplates';
import { FinanceiroResultadoEntrega, OrderStatus, Pedido } from '../types/gema';
import { Badge, BadgeTone } from './ui/Badge';

interface OrderQueueCardProps {
  order: Pedido;
  driverMode: boolean;
  isAdmin: boolean;
  isDriver: boolean;
  isSeller: boolean;
  canChangeStatus: boolean;
  canAdjust: boolean;
  canReorder: boolean;
  isDragging: boolean;
  updating: boolean;
  softCompleted?: boolean;
  driverName?: string | null;
  deliveryResult?: FinanceiroResultadoEntrega;
  proximaTemplate?: string;
  registerCardRef: (id: string, el: HTMLDivElement | null) => void;
  onStartDrag: (orderId: string, clientY: number) => void;
  onAdvanceStatus: (order: Pedido, nextStatus: OrderStatus) => void;
  onMarkAsNext?: (order: Pedido) => void;
  onOpenAdjust: (order: Pedido) => void;
}

const STATUS_BADGE: Record<OrderStatus, { label: string; tone: BadgeTone }> = {
  pendente: { label: 'Pendente', tone: 'warning' },
  em_rota: { label: 'Em Rota', tone: 'info' },
  proxima: { label: 'Próxima', tone: 'warning' },
  entregue: { label: 'Finalizado', tone: 'success' },
  cancelado: { label: 'Cancelado', tone: 'danger' },
};

export const OrderQueueCard: React.FC<OrderQueueCardProps> = ({
  order,
  driverMode,
  isAdmin,
  isDriver,
  canChangeStatus,
  canAdjust,
  canReorder,
  isDragging,
  updating,
  softCompleted = false,
  driverName = null,
  deliveryResult,
  proximaTemplate,
  registerCardRef,
  onStartDrag,
  onAdvanceStatus,
  onMarkAsNext,
  onOpenAdjust,
}) => {
  const holdTimerRef = useRef<number | null>(null);
  const startPosRef = useRef<{ x: number; y: number } | null>(null);

  const clearHoldTimer = () => {
    if (holdTimerRef.current !== null) {
      window.clearTimeout(holdTimerRef.current);
      holdTimerRef.current = null;
    }
    startPosRef.current = null;
  };

  const handleCardPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!canReorder) return;
    const target = e.target as HTMLElement | null;
    if (target?.closest('button, a, select, input, textarea')) return;

    const startX = e.clientX;
    const startY = e.clientY;
    startPosRef.current = { x: startX, y: startY };

    holdTimerRef.current = window.setTimeout(() => {
      holdTimerRef.current = null;
      if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
        navigator.vibrate(15);
      }
      onStartDrag(order.id, startY);
    }, 260);
  };

  const handleCardPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (holdTimerRef.current === null || !startPosRef.current) return;
    const dx = Math.abs(e.clientX - startPosRef.current.x);
    const dy = Math.abs(e.clientY - startPosRef.current.y);
    if (dx > 8 || dy > 8) {
      clearHoldTimer();
    }
  };

  const clientPhone = order.clientes?.telefone || null;
  const clientAddr = order.clientes?.endereco || null;
  const clientBairro = order.clientes?.bairro || null;
  const addressText =
    [clientAddr, clientBairro].filter(Boolean).join(', ') ||
    'Endereço não informado';

  const itemsSummary =
    order.pedido_itens && order.pedido_itens.length > 0
      ? order.pedido_itens
          .map((it) => `${it.quantidade}x ${it.produto_nome}`)
          .join(' · ')
      : 'Sem itens detalhados';

  const isFiado =
    order.status_pagamento === 'fiado' || order.forma_pagamento === 'fiado';
  const isUnsetPayment =
    !isFiado && (!order.forma_pagamento || order.forma_pagamento === 'nao_informado');
  const payLabel = isFiado
    ? 'Fiado'
    : isUnsetPayment
    ? 'Pgto a definir'
    : PAYMENT_METHOD_DISPLAY[order.forma_pagamento] || order.forma_pagamento;

  const isFutureSchedule = isFutureScheduledDate(order.data_entrega);
  const scheduledBadgeText = isFutureSchedule
    ? formatScheduledShortBadge(order.data_entrega)
    : null;

  const waMessage =
    order.status === 'proxima' && proximaTemplate
      ? renderWhatsAppTemplate(proximaTemplate, order)
      : order.status === 'proxima'
      ? `Olá ${order.cliente_nome}! A sua entrega é a próxima da rota! 🔔🚚`
      : order.status === 'em_rota'
      ? `Olá ${order.cliente_nome}! Seu pedido de ${formatBRL(order.valor_total)} saiu para entrega 🚚`
      : `Olá ${order.cliente_nome}, sobre seu pedido no valor de ${formatBRL(order.valor_total)}.`;

  const waUrl = buildWhatsAppUrl(clientPhone, waMessage);
  const mapsUrl = buildMapsUrl(clientAddr, clientBairro);
  const statusMeta = STATUS_BADGE[order.status];
  const canMarkNext =
    canChangeStatus &&
    Boolean(onMarkAsNext) &&
    (order.status === 'pendente' || order.status === 'em_rota');

  const cardSurfaceClass = isDragging
    ? 'ring-2 ring-primary border-primary shadow-xl scale-[1.01] z-20 bg-surface'
    : softCompleted || order.status === 'entregue'
    ? 'bg-surface-2/75 border-border/80 opacity-90'
    : order.status === 'proxima'
    ? 'bg-amber-50/35 dark:bg-amber-950/20 border-amber-400/80 gema-card-shadow'
    : order.status === 'em_rota'
    ? 'bg-surface border-primary/35 gema-card-shadow'
    : 'bg-surface border-border gema-card-shadow';

  return (
    <div
      ref={(el) => registerCardRef(order.id, el)}
      data-order-card-id={order.id}
      onPointerDown={handleCardPointerDown}
      onPointerMove={handleCardPointerMove}
      onPointerUp={clearHoldTimer}
      onPointerCancel={clearHoldTimer}
      className={`w-full max-w-full rounded-3xl border transition-all duration-150 overflow-hidden select-none sm:select-text ${cardSurfaceClass} ${
        driverMode ? 'p-4 sm:p-5 space-y-4' : 'p-3.5 sm:p-4 space-y-3'
      }`}
    >
      {/* Row 1: Drag Handle + Client Name + Status + Schedule + Driver */}
      <div className="flex items-start justify-between gap-2.5 min-w-0">
        <div className="flex items-start gap-2 min-w-0 flex-1">
          {canReorder && (
            <button
              type="button"
              onPointerDown={(e) => {
                e.preventDefault();
                e.stopPropagation();
                clearHoldTimer();
                if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
                  navigator.vibrate(12);
                }
                onStartDrag(order.id, e.clientY);
              }}
              aria-label={`Reordenar pedido de ${order.cliente_nome}`}
              title="Arraste para reordenar a fila"
              className="touch-none select-none min-h-[36px] min-w-[32px] -ml-1 px-1 rounded-xl text-muted hover:text-primary hover:bg-primary-soft flex items-center justify-center cursor-grab active:cursor-grabbing shrink-0"
            >
              <GripVertical className="w-5 h-5" />
            </button>
          )}

          <div className="min-w-0 flex-1">
            <h3
              className={`font-display font-bold text-ink leading-snug break-words ${
                driverMode ? 'text-lg sm:text-xl' : 'text-base'
              }`}
            >
              {order.cliente_nome}
            </h3>

            <div className="flex flex-wrap items-center gap-1.5 mt-1">
              <Badge tone={statusMeta.tone}>
                {order.status === 'proxima' && <BellRing className="w-3 h-3" />}
                {statusMeta.label}
              </Badge>

              {isAdmin &&
                (() => {
                  const motoUberCost = Math.max(
                    Number(order.custo_entrega) || 0,
                    deliveryResult?.custo_real_entrega || 0
                  );
                  const isMotoUber =
                    order.tipo_entregador === 'motouber' || motoUberCost > 0;
                  return isMotoUber ? (
                    <Badge tone="warning" className="tabular-nums">
                      🏍️ MotoUber ({formatBRL(motoUberCost)})
                    </Badge>
                  ) : (
                    <Badge tone="neutral">Próprio</Badge>
                  );
                })()}

              {scheduledBadgeText && (
                <Badge tone="purple" className="tabular-nums">
                  <Calendar className="w-3 h-3" />
                  {scheduledBadgeText}
                </Badge>
              )}

              {driverName && !isDriver && (
                <Badge tone="neutral">
                  <Bike className="w-3 h-3 text-primary" />
                  {driverName}
                </Badge>
              )}
            </div>
          </div>
        </div>

        <div className="flex flex-col items-end gap-1 shrink-0">
          <div className="text-right">
            <p
              className={`font-mono-num font-extrabold text-ink ${
                driverMode ? 'text-lg sm:text-xl' : 'text-base'
              }`}
            >
              {formatBRL(order.valor_total)}
            </p>
            {isUnsetPayment ? (
              <span className="inline-block px-1.5 py-0.5 rounded-md bg-surface-2 border border-border/80 text-[10px] font-medium text-muted italic">
                Pgto a definir
              </span>
            ) : (
              <span
                className={`inline-block text-[11px] font-bold ${
                  isFiado ? 'text-amber-600 dark:text-amber-400' : 'text-muted'
                }`}
              >
                {payLabel}
              </span>
            )}
          </div>

          {canMarkNext && (
            <button
              type="button"
              disabled={updating}
              onClick={() => onMarkAsNext?.(order)}
              aria-label={`Marcar ${order.cliente_nome} como Próxima entrega`}
              title="Marcar como Próxima entrega e avisar no WhatsApp"
              className="min-h-[32px] px-2.5 rounded-xl bg-amber-100/90 dark:bg-amber-950/60 border border-amber-300 dark:border-amber-700/70 text-amber-800 dark:text-amber-300 hover:bg-amber-200/80 dark:hover:bg-amber-900/60 text-[11px] font-bold inline-flex items-center gap-1 transition-colors cursor-pointer disabled:opacity-50"
            >
              <BellRing className="w-3.5 h-3.5 shrink-0" />
              <span>Próxima</span>
            </button>
          )}
        </div>
      </div>

      {/* Row 2: Full Wrapping Address + Items Summary + Notes / Admin Delivery Metric */}
      <div className="space-y-1.5 min-w-0">
        <div className="flex items-start gap-2 min-w-0">
          <MapPin className="w-4 h-4 text-primary shrink-0 mt-0.5" />
          <p
            className={`text-ink/90 leading-snug break-words min-w-0 ${
              driverMode ? 'text-sm sm:text-base font-medium' : 'text-xs sm:text-sm'
            }`}
          >
            {addressText}
          </p>
        </div>

        <p
          className={`text-muted leading-snug break-words pl-6 ${
            driverMode ? 'text-xs sm:text-sm' : 'text-xs'
          }`}
        >
          {itemsSummary}
        </p>

        {order.observacoes && (
          <p className="text-xs text-amber-700 dark:text-amber-300 font-medium pl-6 break-words">
            Obs: {order.observacoes}
          </p>
        )}

        {isAdmin &&
          !driverMode &&
          (() => {
            const taxa = Number(order.taxa_entrega) || 0;
            const cost = Math.max(
              Number(order.custo_entrega) || 0,
              deliveryResult?.custo_real_entrega || 0
            );
            const resultado = Number((taxa - cost).toFixed(2));
            if (cost <= 0 && (!deliveryResult || taxa <= 0)) return null;
            return (
              <p className="text-[11px] font-mono-num text-muted pl-6">
                Taxa: {formatBRL(taxa)}
                {cost > 0 && (
                  <>
                    {' '}· MotoUber: {formatBRL(cost)} ·{' '}
                    <span
                      className={
                        resultado >= 0
                          ? 'text-success font-semibold'
                          : 'text-danger font-semibold'
                      }
                    >
                      Saldo: {formatBRL(resultado)}
                    </span>
                  </>
                )}
              </p>
            );
          })()}
      </div>

      {/* Row 3: Action Shortcut Bar */}
      {driverMode ? (
        <div className="pt-2 border-t border-border space-y-2">
          <div className="grid grid-cols-2 gap-2.5">
            {mapsUrl ? (
              <a
                href={mapsUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="min-h-[48px] px-3 rounded-2xl bg-blue-600 hover:bg-blue-700 text-white text-sm font-bold inline-flex items-center justify-center gap-2 shadow-sm transition-colors"
              >
                <Navigation className="w-4 h-4 shrink-0" />
                <span>🗺️ Abrir GPS</span>
              </a>
            ) : (
              <span className="min-h-[48px] px-3 rounded-2xl bg-surface-2 border border-border text-muted text-xs font-semibold inline-flex items-center justify-center gap-1.5 opacity-60">
                <MapPin className="w-4 h-4 shrink-0" />
                <span>Sem endereço</span>
              </span>
            )}

            {waUrl ? (
              <a
                href={waUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="min-h-[48px] px-3 rounded-2xl bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-bold inline-flex items-center justify-center gap-2 shadow-sm transition-colors"
              >
                <MessageCircle className="w-4 h-4 shrink-0" />
                <span>💬 WhatsApp</span>
              </a>
            ) : (
              <span className="min-h-[48px] px-3 rounded-2xl bg-surface-2 border border-border text-muted text-xs font-semibold inline-flex items-center justify-center gap-1.5 opacity-60">
                <MessageCircle className="w-4 h-4 shrink-0" />
                <span>Sem telefone</span>
              </span>
            )}
          </div>

          {canChangeStatus &&
            (order.status === 'pendente' ||
              order.status === 'em_rota' ||
              order.status === 'proxima') && (
              <div className="flex flex-col sm:flex-row gap-2">
                {order.status === 'pendente' && (
                  <button
                    type="button"
                    disabled={updating}
                    onClick={() => onAdvanceStatus(order, 'em_rota')}
                    className="min-h-[48px] flex-1 px-4 rounded-2xl bg-primary-soft text-primary border border-primary/25 hover:bg-primary hover:text-white text-sm font-bold inline-flex items-center justify-center gap-2 transition-colors cursor-pointer disabled:opacity-50"
                  >
                    <Truck className="w-4 h-4 shrink-0" />
                    <span>Iniciar Rota</span>
                  </button>
                )}

                <button
                  type="button"
                  disabled={updating}
                  onClick={() => onAdvanceStatus(order, 'entregue')}
                  className="min-h-[48px] flex-[1.4] px-4 rounded-2xl gema-gradient text-white text-sm font-bold inline-flex items-center justify-center gap-2 shadow-md shadow-[#4B0BDB]/20 hover:brightness-105 active:scale-[0.99] transition-all cursor-pointer disabled:opacity-50"
                >
                  <CheckCircle2 className="w-5 h-5 shrink-0" />
                  <span>✅ Marcar Entregue</span>
                </button>
              </div>
            )}

          {canAdjust && (
            <button
              type="button"
              disabled={updating}
              onClick={() => onOpenAdjust(order)}
              className="w-full min-h-[42px] px-3 rounded-xl border border-border bg-surface-2 text-xs font-semibold text-ink hover:border-primary/40 inline-flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <SlidersHorizontal className="w-3.5 h-3.5 text-muted" />
              <span>Ajustes / Atribuir Entregador</span>
            </button>
          )}
        </div>
      ) : (
        <div
          className={`pt-2.5 border-t border-border grid gap-2 ${
            canAdjust ? 'grid-cols-2 sm:grid-cols-4' : 'grid-cols-3'
          }`}
        >
          {waUrl ? (
            <a
              href={waUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="min-h-[42px] px-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-colors shadow-xs"
            >
              <MessageCircle className="w-4 h-4 shrink-0" />
              <span className="truncate">WhatsApp</span>
            </a>
          ) : (
            <span className="min-h-[42px] px-2.5 rounded-xl bg-surface-2 border border-border text-muted text-xs font-semibold inline-flex items-center justify-center gap-1.5 opacity-55">
              <MessageCircle className="w-4 h-4 shrink-0" />
              <span className="truncate">Sem fone</span>
            </span>
          )}

          {mapsUrl ? (
            <a
              href={mapsUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="min-h-[42px] px-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-colors shadow-xs"
            >
              <Navigation className="w-4 h-4 shrink-0" />
              <span className="truncate">Maps / Rota</span>
            </a>
          ) : (
            <span className="min-h-[42px] px-2.5 rounded-xl bg-surface-2 border border-border text-muted text-xs font-semibold inline-flex items-center justify-center gap-1.5 opacity-55">
              <MapPin className="w-4 h-4 shrink-0" />
              <span className="truncate">Sem end.</span>
            </span>
          )}

          {canChangeStatus ? (
            order.status === 'pendente' ? (
              <button
                type="button"
                disabled={updating}
                onClick={() => onAdvanceStatus(order, 'em_rota')}
                className="min-h-[42px] px-2.5 rounded-xl gema-gradient text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 shadow-xs hover:brightness-105 transition-all cursor-pointer disabled:opacity-50"
              >
                <Truck className="w-4 h-4 shrink-0" />
                <span className="truncate">Iniciar Rota</span>
              </button>
            ) : order.status === 'em_rota' || order.status === 'proxima' ? (
              <button
                type="button"
                disabled={updating}
                onClick={() => onAdvanceStatus(order, 'entregue')}
                className="min-h-[42px] px-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 shadow-xs transition-colors cursor-pointer disabled:opacity-50"
              >
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                <span className="truncate">Concluir Entrega</span>
              </button>
            ) : !isDriver ? (
              <button
                type="button"
                disabled={updating}
                onClick={() => onAdvanceStatus(order, 'pendente')}
                className="min-h-[42px] px-2.5 rounded-xl border border-border bg-surface-2 text-ink hover:border-primary/40 text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50"
              >
                <RotateCcw className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate">Reabrir Fila</span>
              </button>
            ) : (
              <span className="min-h-[42px] px-2.5 rounded-xl bg-surface-2 border border-border text-success text-xs font-bold inline-flex items-center justify-center gap-1.5">
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                <span className="truncate">Finalizado</span>
              </span>
            )
          ) : (
            <span className="min-h-[42px] px-2.5 rounded-xl bg-surface-2 border border-border text-muted text-xs font-semibold inline-flex items-center justify-center">
              {statusMeta.label}
            </span>
          )}

          {canAdjust && (
            <button
              type="button"
              disabled={updating}
              onClick={() => onOpenAdjust(order)}
              className="min-h-[42px] px-2.5 rounded-xl border border-border bg-surface text-ink hover:bg-surface-2 text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50"
            >
              <SlidersHorizontal className="w-3.5 h-3.5 text-primary shrink-0" />
              <span className="truncate">Ajustes</span>
            </button>
          )}
        </div>
      )}
    </div>
  );
};
