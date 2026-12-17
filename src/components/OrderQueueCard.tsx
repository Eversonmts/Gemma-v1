import React, { useRef } from 'react';
import {
  Ban,
  BellRing,
  Bike,
  Calendar,
  CheckCircle2,
  Edit2,
  Eye,
  GripVertical,
  MapPin,
  MessageCircle,
  MoreVertical,
  Navigation,
  RotateCcw,
  Trash2,
  Truck,
} from 'lucide-react';
import {
  buildMapsUrl,
  buildWhatsAppUrl,
  extractLocalISODate,
  formatarDataBR,
  formatBRL,
  getOrderEffectiveDateISO,
  isFutureScheduledDate,
} from '../lib/format';
import { FinanceiroResultadoEntrega, OrderStatus, Pedido } from '../types/gema';

interface OrderQueueCardProps {
  order: Pedido;
  driverMode: boolean;
  isAdmin: boolean;
  isDriver: boolean;
  isSeller: boolean;
  canChangeStatus: boolean;
  canAdjust: boolean;
  canEdit: boolean;
  canDelete: boolean;
  canReorder: boolean;
  isDragging: boolean;
  updating: boolean;
  softCompleted?: boolean;
  isMenuOpen: boolean;
  openMenuUpward?: boolean;
  driverName?: string | null;
  deliveryResult?: FinanceiroResultadoEntrega;
  registerCardRef: (id: string, el: HTMLDivElement | null) => void;
  onStartDrag: (orderId: string, clientY: number) => void;
  onAdvanceStatus: (order: Pedido, nextStatus: OrderStatus) => void;
  onOpenDetails: (order: Pedido) => void;
  onOpenWhatsApp?: (order: Pedido) => void;
  onOpenAdjust: (order: Pedido) => void;
  onEditOrder: (order: Pedido) => void;
  onChangeDeliveryDate?: (order: Pedido) => void;
  onRequestDelete: (order: Pedido) => void;
  onToggleMenu: (orderId: string) => void;
  onCloseMenu: () => void;
}

function getPaymentShortCode(order: Pedido): string {
  if (order.status_pagamento === 'fiado' || order.forma_pagamento === 'fiado') {
    return 'FIADO';
  }
  const method = (order.forma_pagamento || '').toLowerCase();
  if (method === 'pix') return 'PIX';
  if (method === 'dinheiro') return 'DIN';
  if (method.startsWith('cartao')) return 'CART';
  return '—';
}

function formatShortDayMonth(dateStr: string | null | undefined): string | null {
  if (!dateStr) return null;
  const clean = extractLocalISODate(dateStr);
  const match = /^\d{4}-(\d{2})-(\d{2})$/.exec(clean);
  if (!match) return null;
  return `${match[2]}/${match[1]}`;
}

function buildCompactItemsSummary(order: Pedido): string {
  const items = order.pedido_itens || [];
  if (items.length === 0) return 'Sem itens';
  const first = items[0];
  const base = `${first.quantidade}x ${first.produto_nome}`;
  return items.length > 1 ? `${base} (+${items.length - 1})` : base;
}

function buildCompactLocation(order: Pedido): string | null {
  const bairro = order.clientes?.bairro?.trim();
  if (bairro) return bairro;
  const endereco = order.clientes?.endereco?.trim();
  if (!endereco) return null;
  return endereco;
}

export const OrderQueueCard: React.FC<OrderQueueCardProps> = ({
  order,
  driverMode,
  isAdmin,
  isDriver,
  canChangeStatus,
  canAdjust,
  canEdit,
  canDelete,
  canReorder,
  isDragging,
  updating,
  softCompleted = false,
  isMenuOpen,
  openMenuUpward = false,
  driverName = null,
  deliveryResult,
  registerCardRef,
  onStartDrag,
  onAdvanceStatus,
  onOpenDetails,
  onOpenWhatsApp,
  onOpenAdjust,
  onEditOrder,
  onChangeDeliveryDate,
  onRequestDelete,
  onToggleMenu,
  onCloseMenu,
}) => {
  const holdTimerRef = useRef<number | null>(null);
  const startPosRef = useRef<{ x: number; y: number } | null>(null);
  const suppressNextClickRef = useRef(false);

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
    if (target?.closest('button, a, select, input, textarea, [data-order-menu-root]')) {
      return;
    }

    const startX = e.clientX;
    const startY = e.clientY;
    startPosRef.current = { x: startX, y: startY };

    holdTimerRef.current = window.setTimeout(() => {
      holdTimerRef.current = null;
      suppressNextClickRef.current = true;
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

  const handleRowClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (suppressNextClickRef.current) {
      suppressNextClickRef.current = false;
      return;
    }
    const target = e.target as HTMLElement | null;
    if (target?.closest('button, a, select, input, textarea, [data-order-menu-root]')) {
      return;
    }
    onOpenDetails(order);
  };

  const clientPhone = order.clientes?.telefone || null;
  const clientAddr = order.clientes?.endereco || null;
  const clientBairro = order.clientes?.bairro || null;
  const mapsUrl = buildMapsUrl(clientAddr, clientBairro);

  const waMessage =
    order.status === 'proxima'
      ? `Olá ${order.cliente_nome}! Você é a próxima entrega da rota (${formatBRL(order.valor_total)})!`
      : order.status === 'em_rota'
      ? `Olá ${order.cliente_nome}! Seu pedido de ${formatBRL(order.valor_total)} saiu para entrega!`
      : `Olá ${order.cliente_nome}, sobre seu pedido no valor de ${formatBRL(order.valor_total)}.`;
  const waUrl = buildWhatsAppUrl(clientPhone, waMessage);

  const payShortCode = getPaymentShortCode(order);
  const isFiado = payShortCode === 'FIADO';
  const isDelivered = order.status === 'entregue';
  const deliveredDateLabel = isDelivered
    ? formatarDataBR(getOrderEffectiveDateISO(order))
    : null;
  const showScheduleDate = !isDelivered && isFutureScheduledDate(order.data_entrega);
  const scheduleShort = showScheduleDate ? formatShortDayMonth(order.data_entrega) : null;

  const itemsText = buildCompactItemsSummary(order);
  const locationText = buildCompactLocation(order);
  const compactSummary = locationText ? `${itemsText} • ${locationText}` : itemsText;

  const sellerFirstName = order.vendedor_nome
    ? order.vendedor_nome.trim().split(/\s+/)[0]
    : null;

  const motoUberCost = Math.max(
    Number(order.custo_entrega) || 0,
    deliveryResult?.custo_real_entrega || 0
  );
  const isMotoUber = order.tipo_entregador === 'motouber' || motoUberCost > 0;

  const rowSurfaceClass = isDragging
    ? 'ring-2 ring-primary border-primary shadow-lg scale-[1.01] z-30 bg-surface'
    : softCompleted || order.status === 'entregue'
    ? 'bg-surface-2/70 border-border/80'
    : order.status === 'cancelado'
    ? 'bg-surface-2/50 border-border/75 opacity-80'
    : order.status === 'proxima'
    ? 'bg-surface border-amber-500/55 ring-1 ring-amber-500/20 gema-card-shadow'
    : order.status === 'em_rota'
    ? 'bg-surface border-primary/40 gema-card-shadow'
    : 'bg-surface border-border gema-card-shadow';

  const iconBtnSize = driverMode ? 'w-9 h-9' : 'w-7 h-7 sm:w-8 sm:h-8';

  return (
    <div
      ref={(el) => registerCardRef(order.id, el)}
      data-order-card-id={order.id}
      onPointerDown={handleCardPointerDown}
      onPointerMove={handleCardPointerMove}
      onPointerUp={clearHoldTimer}
      onPointerCancel={clearHoldTimer}
      onClick={handleRowClick}
      className={`relative w-full max-w-full rounded-xl border px-2.5 transition-colors duration-150 select-none sm:select-text cursor-pointer hover:border-primary/40 ${
        driverMode ? 'py-2' : 'py-1.5'
      } ${isMenuOpen ? 'z-30' : ''} ${rowSurfaceClass}`}
    >
      <div className="flex items-center gap-1.5 min-w-0">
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
            onClick={(e) => e.stopPropagation()}
            aria-label={`Reordenar pedido de ${order.cliente_nome}`}
            title="Segure e arraste para reordenar"
            className="touch-none select-none w-5 h-10 -ml-1 flex items-center justify-center rounded-lg text-muted/70 hover:text-primary hover:bg-primary-soft cursor-grab active:cursor-grabbing shrink-0"
          >
            <GripVertical className="w-4 h-4" />
          </button>
        )}

        <div className="flex-1 min-w-0 space-y-1">
          {/* Top Micro-line: Client Name + Discreet Seller/Schedule | Value + Payment Code */}
          <div className="flex items-center justify-between gap-2 min-w-0">
            <div className="flex items-center gap-1 min-w-0 flex-1">
              <span className="text-sm font-semibold text-ink truncate leading-tight">
                {order.cliente_nome}
              </span>
              {isAdmin && sellerFirstName && (
                <span className="text-[11px] font-medium text-muted truncate shrink-0 max-w-[80px]">
                  • {sellerFirstName}
                </span>
              )}
              {deliveredDateLabel && (
                <span
                  title={`Entregue em ${deliveredDateLabel}`}
                  className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-400 tabular-nums shrink-0"
                >
                  • {deliveredDateLabel}
                </span>
              )}
              {scheduleShort && (
                <span className="text-[11px] font-semibold text-primary tabular-nums shrink-0">
                  • {scheduleShort}
                </span>
              )}
              {isAdmin && isMotoUber && (
                <span
                  title={`MotoUber (${formatBRL(motoUberCost)})`}
                  className="text-[11px] font-semibold text-amber-600 dark:text-amber-400 shrink-0 hidden sm:inline"
                >
                  • Moto
                </span>
              )}
              {driverName && !isDriver && (
                <span className="text-[11px] text-muted truncate shrink-0 max-w-[76px] hidden sm:inline">
                  • {driverName.split(/\s+/)[0]}
                </span>
              )}
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              <span className="text-sm font-bold font-mono-num text-emerald-600 dark:text-emerald-400 tabular-nums leading-tight">
                {formatBRL(order.valor_total)}
              </span>
              <span
                className={`text-[10px] font-bold tracking-wide uppercase tabular-nums ${
                  isFiado
                    ? 'text-amber-600 dark:text-amber-400'
                    : payShortCode === '—'
                    ? 'text-muted/60'
                    : 'text-muted'
                }`}
              >
                {payShortCode}
              </span>
            </div>
          </div>

          {/* Bottom Micro-line: Compact 1-line Summary + 32x32px Icon-Only Action Row */}
          <div className="flex items-center justify-between gap-2 min-w-0">
            <p className="flex-1 min-w-0 truncate text-xs text-muted leading-tight">
              {compactSummary}
            </p>

            <div
              className="flex items-center gap-1 shrink-0"
              onClick={(e) => e.stopPropagation()}
            >
              {/* 1. GPS */}
              {mapsUrl ? (
                <a
                  href={mapsUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  title="Abrir GPS / Rota"
                  aria-label={`Abrir GPS para ${order.cliente_nome}`}
                  className={`${iconBtnSize} rounded-lg bg-blue-50 dark:bg-blue-950/40 text-blue-600 dark:text-blue-400 hover:bg-blue-600 hover:text-white border border-blue-200/70 dark:border-blue-800/50 inline-flex items-center justify-center transition-colors`}
                >
                  <Navigation className="w-4 h-4" />
                </a>
              ) : (
                <button
                  type="button"
                  disabled
                  title="Sem endereço cadastrado"
                  aria-label="Sem endereço cadastrado"
                  className={`${iconBtnSize} rounded-lg bg-surface-2 text-muted/45 border border-border/60 inline-flex items-center justify-center cursor-not-allowed`}
                >
                  <MapPin className="w-3.5 h-3.5" />
                </button>
              )}

              {/* 2. WhatsApp */}
              {onOpenWhatsApp ? (
                <button
                  type="button"
                  onClick={() => onOpenWhatsApp(order)}
                  title={
                    clientPhone
                      ? 'Pré-visualizar e enviar WhatsApp'
                      : 'Enviar WhatsApp (informar telefone)'
                  }
                  aria-label={`Enviar WhatsApp para ${order.cliente_nome}`}
                  className={`${iconBtnSize} rounded-lg inline-flex items-center justify-center transition-colors cursor-pointer ${
                    clientPhone
                      ? 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-600 dark:text-emerald-400 hover:bg-emerald-600 hover:text-white border border-emerald-200/70 dark:border-emerald-800/50'
                      : 'bg-surface-2 text-muted hover:text-emerald-600 border border-border/80'
                  }`}
                >
                  <MessageCircle className="w-4 h-4" />
                </button>
              ) : waUrl ? (
                <a
                  href={waUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  title="Enviar WhatsApp"
                  aria-label={`Abrir WhatsApp de ${order.cliente_nome}`}
                  className={`${iconBtnSize} rounded-lg bg-emerald-50 dark:bg-emerald-950/40 text-emerald-600 dark:text-emerald-400 hover:bg-emerald-600 hover:text-white border border-emerald-200/70 dark:border-emerald-800/50 inline-flex items-center justify-center transition-colors`}
                >
                  <MessageCircle className="w-4 h-4" />
                </a>
              ) : (
                <button
                  type="button"
                  disabled
                  title="Sem telefone cadastrado"
                  aria-label="Sem telefone cadastrado"
                  className={`${iconBtnSize} rounded-lg bg-surface-2 text-muted/45 border border-border/60 inline-flex items-center justify-center cursor-not-allowed`}
                >
                  <MessageCircle className="w-3.5 h-3.5" />
                </button>
              )}

              {/* 3. Iniciar Rota (when Pendente or Próxima) */}
              {canChangeStatus &&
                (order.status === 'pendente' || order.status === 'proxima') && (
                  <button
                    type="button"
                    disabled={updating}
                    onClick={() => onAdvanceStatus(order, 'em_rota')}
                    title="Iniciar Rota"
                    aria-label={`Iniciar rota para ${order.cliente_nome}`}
                    className={`${iconBtnSize} rounded-lg bg-primary-soft text-primary hover:bg-primary hover:text-white border border-primary/25 inline-flex items-center justify-center transition-colors cursor-pointer disabled:opacity-50`}
                  >
                    <Truck className="w-4 h-4" />
                  </button>
                )}

              {/* 3b. Marcar Próxima (when Pendente or Em Rota) */}
              {canChangeStatus &&
                (order.status === 'pendente' || order.status === 'em_rota') && (
                  <button
                    type="button"
                    disabled={updating}
                    onClick={() => onAdvanceStatus(order, 'proxima')}
                    title="Avisar que é a Próxima entrega"
                    aria-label={`Marcar pedido de ${order.cliente_nome} como próxima entrega`}
                    className={`${
                      driverMode ? 'w-9 h-9' : 'w-7 h-7'
                    } rounded-lg bg-amber-500/15 text-amber-600 dark:text-amber-300 hover:bg-amber-500 hover:text-white border border-amber-500/35 inline-flex items-center justify-center transition-colors cursor-pointer disabled:opacity-50`}
                  >
                    <BellRing className="w-3.5 h-3.5" />
                  </button>
                )}

              {/* 4. Marcar Entregue (Pendente, Em Rota or Próxima) */}
              {canChangeStatus &&
                (order.status === 'pendente' ||
                  order.status === 'em_rota' ||
                  order.status === 'proxima') && (
                  <button
                    type="button"
                    disabled={updating}
                    onClick={() => onAdvanceStatus(order, 'entregue')}
                    title="Marcar Entregue"
                    aria-label={`Marcar pedido de ${order.cliente_nome} como entregue`}
                    className={`${iconBtnSize} rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white inline-flex items-center justify-center transition-colors cursor-pointer disabled:opacity-50`}
                  >
                    <CheckCircle2 className="w-4 h-4" />
                  </button>
                )}

              {/* 5. Mais Opções (⋮) */}
              <div className="relative" data-order-menu-root>
                <button
                  type="button"
                  aria-haspopup="menu"
                  aria-expanded={isMenuOpen}
                  title="Mais opções"
                  aria-label={`Mais opções para ${order.cliente_nome}`}
                  onClick={() => onToggleMenu(order.id)}
                  className={`${iconBtnSize} rounded-lg border inline-flex items-center justify-center transition-colors cursor-pointer ${
                    isMenuOpen
                      ? 'bg-primary text-white border-primary'
                      : 'bg-surface-2 text-ink/80 hover:text-ink hover:border-primary/40 border-border'
                  }`}
                >
                  <MoreVertical className="w-4 h-4" />
                </button>

                {isMenuOpen && (
                  <div
                    role="menu"
                    className={`absolute right-0 z-40 w-52 py-1 rounded-xl bg-surface border border-border shadow-xl text-xs font-semibold text-ink ${
                      openMenuUpward ? 'bottom-full mb-1.5' : 'top-full mt-1.5'
                    }`}
                  >
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        onCloseMenu();
                        onOpenDetails(order);
                      }}
                      className="w-full px-3 py-2 text-left flex items-center gap-2 hover:bg-surface-2 transition-colors cursor-pointer"
                    >
                      <Eye className="w-3.5 h-3.5 text-primary shrink-0" />
                      <span>Ver Detalhes Completos</span>
                    </button>

                    {canAdjust && (
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          onCloseMenu();
                          onOpenAdjust(order);
                        }}
                        className="w-full px-3 py-2 text-left flex items-center gap-2 hover:bg-surface-2 transition-colors cursor-pointer"
                      >
                        <Bike className="w-3.5 h-3.5 text-primary shrink-0" />
                        <span>Atribuir Entregador</span>
                      </button>
                    )}

                    {canEdit && (
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          onCloseMenu();
                          onEditOrder(order);
                        }}
                        className="w-full px-3 py-2 text-left flex items-center gap-2 hover:bg-surface-2 transition-colors cursor-pointer"
                      >
                        <Edit2 className="w-3.5 h-3.5 text-primary shrink-0" />
                        <span>Editar Pedido</span>
                      </button>
                    )}

                    {onChangeDeliveryDate &&
                      (canEdit || (!isDriver && canChangeStatus)) && (
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            onCloseMenu();
                            onChangeDeliveryDate(order);
                          }}
                          className="w-full px-3 py-2 text-left flex items-center gap-2 hover:bg-surface-2 transition-colors cursor-pointer"
                        >
                          <Calendar className="w-3.5 h-3.5 text-primary shrink-0" />
                          <span>📅 Alterar Data da Entrega</span>
                        </button>
                      )}

                    {canChangeStatus &&
                      (order.status === 'pendente' || order.status === 'em_rota') && (
                        <button
                          type="button"
                          role="menuitem"
                          disabled={updating}
                          onClick={() => {
                            onCloseMenu();
                            onAdvanceStatus(order, 'proxima');
                          }}
                          className="w-full px-3 py-2 text-left flex items-center gap-2 hover:bg-surface-2 transition-colors cursor-pointer disabled:opacity-50"
                        >
                          <Navigation className="w-3.5 h-3.5 text-violet-500 shrink-0" />
                          <span>Definir como Próxima</span>
                        </button>
                      )}

                    {!isDriver &&
                      canChangeStatus &&
                      (order.status === 'entregue' || order.status === 'cancelado') && (
                        <button
                          type="button"
                          role="menuitem"
                          disabled={updating}
                          onClick={() => {
                            onCloseMenu();
                            onAdvanceStatus(order, 'pendente');
                          }}
                          className="w-full px-3 py-2 text-left flex items-center gap-2 hover:bg-surface-2 transition-colors cursor-pointer disabled:opacity-50"
                        >
                          <RotateCcw className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                          <span>Reabrir para Pendente</span>
                        </button>
                      )}

                    {!isDriver && canChangeStatus && order.status !== 'cancelado' && (
                      <button
                        type="button"
                        role="menuitem"
                        disabled={updating}
                        onClick={() => {
                          onCloseMenu();
                          onAdvanceStatus(order, 'cancelado');
                        }}
                        className="w-full px-3 py-2 text-left flex items-center gap-2 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30 transition-colors cursor-pointer disabled:opacity-50"
                      >
                        <Ban className="w-3.5 h-3.5 shrink-0" />
                        <span>Cancelar Pedido</span>
                      </button>
                    )}

                    {canDelete && (
                      <button
                        type="button"
                        role="menuitem"
                        disabled={updating}
                        onClick={() => {
                          onCloseMenu();
                          onRequestDelete(order);
                        }}
                        className="w-full px-3 py-2 text-left flex items-center gap-2 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30 border-t border-border mt-1 pt-2 transition-colors cursor-pointer disabled:opacity-50"
                      >
                        <Trash2 className="w-3.5 h-3.5 shrink-0" />
                        <span>Excluir Pedido</span>
                      </button>
                    )}
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
