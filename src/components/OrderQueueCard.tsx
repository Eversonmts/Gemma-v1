import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  Ban,
  BellRing,
  Bike,
  Calendar,
  CalendarClock,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Edit2,
  Eye,
  MapPin,
  MessageCircle,
  MoreVertical,
  Navigation,
  RotateCcw,
  Star,
  Trash2,
  Truck,
} from 'lucide-react';
import {
  buildMapsUrl,
  buildWazeUrl,
  buildWhatsAppUrl,
  extractLocalISODate,
  formatarDataBR,
  formatBRL,
  formatOrderMacroAddress,
  getOrderAddressParts,
  getOrderEffectiveDateISO,
  getOrderQuantitySummary,
  isFutureScheduledDate,
} from '../lib/format';
import { useBodyScrollLock } from '../lib/scrollLock';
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
  canCancel?: boolean;
  canReorder: boolean;
  positionNumber?: number;
  canMoveUp?: boolean;
  canMoveDown?: boolean;
  updating: boolean;
  softCompleted?: boolean;
  isExpanded: boolean;
  isMenuOpen: boolean;
  openMenuUpward?: boolean;
  driverName?: string | null;
  deliveryResult?: FinanceiroResultadoEntrega;
  productUnitsById?: Map<string, number>;
  onMoveUp?: (orderId: string) => void;
  onMoveDown?: (orderId: string) => void;
  onToggleExpand: (orderId: string) => void;
  onAdvanceStatus: (order: Pedido, nextStatus: OrderStatus) => void;
  onToggleProxima?: (order: Pedido) => void;
  onRequestReschedule?: (order: Pedido) => void;
  onRequestCancel?: (order: Pedido) => void;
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
  const payStatus = String(order.status_pagamento || '').toLowerCase();
  if (payStatus === 'estornado') return 'ESTOR';
  if (payStatus === 'faturado') return 'FATUR*';
  if (payStatus === 'parcial') return 'PARC';
  if (payStatus === 'fiado' || order.forma_pagamento === 'fiado') {
    return 'FIADO';
  }
  const method = (order.forma_pagamento || '').toLowerCase();
  if (method === 'pix') return 'PIX';
  if (method === 'dinheiro') return 'DIN';
  if (method.startsWith('cartao')) return 'CART';
  return '—';
}

function getPaymentBadgeClass(code: string): string {
  if (code === 'ESTOR') {
    return 'bg-rose-500/15 text-rose-700 dark:text-rose-300 border-rose-500/35';
  }
  if (code === 'FATUR*') {
    return 'bg-orange-500/15 text-orange-700 dark:text-orange-300 border-orange-500/40';
  }
  if (code === 'PARC') {
    return 'bg-blue-500/15 text-blue-700 dark:text-blue-300 border-blue-500/35';
  }
  if (code === 'FIADO') {
    return 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/35';
  }
  if (code === 'PIX') {
    return 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 border-emerald-500/30';
  }
  if (code === 'CART') {
    return 'bg-blue-500/12 text-blue-700 dark:text-blue-300 border-blue-500/30';
  }
  if (code === 'DIN') {
    return 'bg-surface-2 text-ink/85 border-border';
  }
  return 'bg-surface-2 text-muted/70 border-border/60';
}

function formatShortDayMonth(dateStr: string | null | undefined): string | null {
  if (!dateStr) return null;
  const clean = extractLocalISODate(dateStr);
  const match = /^\d{4}-(\d{2})-(\d{2})$/.exec(clean);
  if (!match) return null;
  return `${match[2]}/${match[1]}`;
}

function buildAddressLine(order: Pedido): {
  street: string;
  bairro: string;
  cidade: string;
  full: string;
  hasAddress: boolean;
} {
  const parts = getOrderAddressParts(order);
  const formatted = formatOrderMacroAddress(parts);
  if (!formatted.hasAddress) {
    return { street: '', bairro: '', cidade: '', full: '', hasAddress: false };
  }
  return {
    street: formatted.street,
    bairro: formatted.bairro,
    cidade: formatted.cidade,
    full: formatted.full,
    hasAddress: true,
  };
}

function buildItemsAndUnits(
  order: Pedido,
  productUnitsById?: Map<string, number>
): { itemsText: string; unitsLabel: string | null } {
  const items = order.pedido_itens || [];
  if (items.length === 0) {
    return { itemsText: 'Sem itens', unitsLabel: null };
  }

  const itemsText = items
    .map((it) => `${it.quantidade}x ${it.produto_nome}`)
    .join(' + ');

  const { label: unitsLabel } = getOrderQuantitySummary(order, productUnitsById);

  return { itemsText, unitsLabel };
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
  canCancel,
  canReorder,
  positionNumber,
  canMoveUp = false,
  canMoveDown = false,
  updating,
  softCompleted = false,
  isExpanded,
  isMenuOpen,
  openMenuUpward = false,
  driverName = null,
  deliveryResult,
  productUnitsById,
  onMoveUp,
  onMoveDown,
  onToggleExpand,
  onAdvanceStatus,
  onToggleProxima,
  onRequestReschedule,
  onRequestCancel,
  onOpenDetails,
  onOpenWhatsApp,
  onOpenAdjust,
  onEditOrder,
  onChangeDeliveryDate,
  onRequestDelete,
  onToggleMenu,
  onCloseMenu,
}) => {
  const [gpsMenuOpen, setGpsMenuOpen] = useState(false);
  const [gpsPlacement, setGpsPlacement] = useState<{ openUp: boolean; alignRight: boolean }>({
    openUp: true,
    alignRight: false,
  });
  const [menuPlacement, setMenuPlacement] = useState<{ openUp: boolean; alignRight: boolean }>({
    openUp: openMenuUpward,
    alignRight: true,
  });

  const computeFloatingPlacement = (
    el: HTMLElement | null,
    estimatedHeight: number,
    estimatedWidth: number,
    defaultAlignRight: boolean
  ) => {
    if (!el || typeof window === 'undefined') {
      return { openUp: openMenuUpward, alignRight: defaultAlignRight };
    }
    const rect = el.getBoundingClientRect();
    const spaceBelow = window.innerHeight - rect.bottom;
    const spaceAbove = rect.top;
    const openUp = spaceBelow < estimatedHeight && spaceAbove > spaceBelow;

    let alignRight = defaultAlignRight;
    if (alignRight) {
      if (rect.right < estimatedWidth + 8 && window.innerWidth - rect.left >= estimatedWidth + 8) {
        alignRight = false;
      }
    } else if (window.innerWidth - rect.left < estimatedWidth + 8 && rect.right >= estimatedWidth + 8) {
      alignRight = true;
    }
    return { openUp, alignRight };
  };

  useBodyScrollLock(gpsMenuOpen);

  useEffect(() => {
    if (!isExpanded && gpsMenuOpen) {
      setGpsMenuOpen(false);
    }
  }, [isExpanded, gpsMenuOpen]);

  useEffect(() => {
    if (!gpsMenuOpen) return;
    const handlePointerDown = (e: PointerEvent) => {
      const target = e.target as HTMLElement | null;
      if (!target?.closest('[data-order-gps-root]')) {
        setGpsMenuOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setGpsMenuOpen(false);
    };
    document.addEventListener('pointerdown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [gpsMenuOpen]);

  const handleRowClick = (e: React.MouseEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement | null;
    if (
      target?.closest(
        'button, a, select, input, textarea, [data-order-menu-root], [data-order-gps-root]'
      )
    ) {
      return;
    }
    onToggleExpand(order.id);
  };

  const clientPhone = order.clientes?.telefone || null;
  const addrParts = getOrderAddressParts(order);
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
    order.status === 'proxima'
      ? `Olá ${order.cliente_nome}! Sua entrega é a PRÓXIMA da nossa rota! (${formatBRL(order.valor_total)})`
      : order.status === 'em_rota'
      ? `Olá ${order.cliente_nome}! Seu pedido de ${formatBRL(order.valor_total)} saiu para entrega!`
      : `Olá ${order.cliente_nome}, sobre seu pedido no valor de ${formatBRL(order.valor_total)}.`;
  const waUrl = buildWhatsAppUrl(clientPhone, waMessage);

  const payShortCode = getPaymentShortCode(order);
  const payBadgeClass = getPaymentBadgeClass(payShortCode);
  const isDelivered = order.status === 'entregue';
  const deliveredDateLabel = isDelivered
    ? formatarDataBR(getOrderEffectiveDateISO(order))
    : null;
  const showScheduleDate = !isDelivered && isFutureScheduledDate(order.data_entrega);
  const scheduleShort = showScheduleDate ? formatShortDayMonth(order.data_entrega) : null;

  const addressInfo = buildAddressLine(order);
  const { itemsText, unitsLabel } = buildItemsAndUnits(order, productUnitsById);

  const sellerFirstName = order.vendedor_nome
    ? order.vendedor_nome.trim().split(/\s+/)[0]
    : null;
  const showSellerFirstName = Boolean(
    sellerFirstName && !/^(administrador|admin)$/i.test(sellerFirstName)
  );

  const motoUberCost = Math.max(
    Number(order.custo_entrega) || 0,
    deliveryResult?.custo_real_entrega || 0
  );
  const isMotoUber = order.tipo_entregador === 'motouber' || motoUberCost > 0;

  const isProxima = order.status === 'proxima';
  const isReschedule = order.status === 'remarcar';

  const rowSurfaceClass =
    softCompleted || order.status === 'entregue'
      ? 'bg-surface-2/70 border border-border/80'
      : order.status === 'cancelado'
      ? 'bg-surface-2/50 border border-border/75 opacity-80'
      : isProxima
      ? 'bg-orange-500/10 border-2 border-orange-500 ring-2 ring-orange-400/40 shadow-md'
      : isReschedule
      ? 'bg-surface border border-amber-500/50 gema-card-shadow'
      : isExpanded
      ? 'bg-surface border border-primary/50 ring-1 ring-primary/15 gema-card-shadow'
      : order.status === 'em_rota'
      ? 'bg-surface border border-primary/40 gema-card-shadow'
      : 'bg-surface border border-border gema-card-shadow';

  const actionBtnBase =
    'min-w-0 px-1 py-1.5 rounded-lg border flex flex-col items-center justify-center gap-0.5 transition-colors cursor-pointer disabled:opacity-50 text-center';

  return (
    <div
      data-order-card-id={order.id}
      aria-expanded={isExpanded}
      onClick={handleRowClick}
      className={`relative w-full max-w-full rounded-xl px-2.5 transition-all duration-150 cursor-pointer hover:border-primary/40 ${
        driverMode ? 'py-2.5' : 'py-2'
      } ${isMenuOpen || gpsMenuOpen ? 'z-40' : isExpanded ? 'z-20' : ''} ${rowSurfaceClass}`}
    >
      {/* Selo laranja destacado no topo quando for PRÓXIMA ENTREGA */}
      {isProxima && (
        <div className="mb-1.5 flex items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1 rounded-full bg-orange-500 px-2.5 py-0.5 text-[10px] font-extrabold uppercase tracking-wider text-white shadow-xs">
            <Star className="w-3 h-3 fill-white" />
            PRÓXIMA ENTREGA
          </span>
        </div>
      )}

      <div className="flex items-start gap-2 min-w-0">
        {/* Número da posição (#1, #2, ...) + Setas ▲ / ▼ grandes para celular */}
        {positionNumber !== undefined && (
          <div
            className="flex items-center gap-1 shrink-0 pt-0.5"
            onClick={(e) => e.stopPropagation()}
          >
            <span
              className={`min-w-[28px] h-7 px-1.5 rounded-lg text-[11px] font-extrabold font-mono-num tabular-nums inline-flex items-center justify-center border ${
                isProxima
                  ? 'bg-orange-500 text-white border-orange-600'
                  : 'bg-surface-2 text-ink border-border'
              }`}
            >
              #{positionNumber}
            </span>

            {canReorder && (
              <div className="flex flex-col gap-0.5">
                <button
                  type="button"
                  disabled={updating || !canMoveUp}
                  onClick={() => onMoveUp?.(order.id)}
                  aria-label={`Subir posição do pedido de ${order.cliente_nome}`}
                  title="Subir na rota"
                  className="w-8 h-7 rounded-md border border-border bg-surface-2 hover:bg-primary-soft hover:text-primary hover:border-primary/40 text-ink inline-flex items-center justify-center transition-colors cursor-pointer disabled:opacity-30 disabled:cursor-not-allowed"
                >
                  <ChevronUp className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  disabled={updating || !canMoveDown}
                  onClick={() => onMoveDown?.(order.id)}
                  aria-label={`Descer posição do pedido de ${order.cliente_nome}`}
                  title="Descer na rota"
                  className="w-8 h-7 rounded-md border border-border bg-surface-2 hover:bg-primary-soft hover:text-primary hover:border-primary/40 text-ink inline-flex items-center justify-center transition-colors cursor-pointer disabled:opacity-30 disabled:cursor-not-allowed"
                >
                  <ChevronDown className="w-4 h-4" />
                </button>
              </div>
            )}
          </div>
        )}

        <div className="flex-1 min-w-0">
          {/* Linha 1: Nome do Cliente + • Vendedor à esquerda | Valor Total (R$) + badge pagamento à direita */}
          <div className="flex items-center justify-between gap-2 min-w-0">
            <div className="flex items-center gap-1 min-w-0 flex-1">
              <span className="text-sm font-semibold text-ink truncate leading-tight">
                {order.cliente_nome}
              </span>
              {showSellerFirstName && (
                <span className="text-[11px] font-medium text-muted truncate shrink-0 max-w-[84px]">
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
                className={`px-1.5 py-0.5 rounded-md border text-[10px] font-bold tracking-wide uppercase tabular-nums leading-none ${payBadgeClass}`}
              >
                {payShortCode}
              </span>
            </div>
          </div>

          {/* Linha 2 (endereço limpo sem duplicidade): Rua, Número · Bairro — Cidade */}
          <div className="flex items-center gap-1 mt-1 min-w-0">
            <MapPin
              className={`w-3.5 h-3.5 shrink-0 ${
                addressInfo.hasAddress ? 'text-primary/80' : 'text-muted/50'
              }`}
            />
            {addressInfo.hasAddress ? (
              <p
                className={`flex-1 min-w-0 text-xs leading-snug text-muted ${
                  isExpanded ? 'break-words whitespace-normal' : 'truncate'
                }`}
              >
                {addressInfo.street && (
                  <span className="font-semibold text-ink/90">{addressInfo.street}</span>
                )}
                {addressInfo.street && addressInfo.bairro && <span> · </span>}
                {addressInfo.bairro && <span>{addressInfo.bairro}</span>}
                {(addressInfo.street || addressInfo.bairro) && addressInfo.cidade && (
                  <span> — </span>
                )}
                {addressInfo.cidade && <span>{addressInfo.cidade}</span>}
              </p>
            ) : (
              <p className="flex-1 min-w-0 text-xs leading-snug text-muted/60 italic truncate">
                Endereço não informado
              </p>
            )}
          </div>

          {/* Linha 3 (mercadoria + ação rápida inline) */}
          <div className="flex items-center justify-between gap-2 mt-1 min-w-0">
            <div className="flex items-baseline gap-1 min-w-0 flex-1 overflow-hidden">
              <span
                className={`text-xs font-medium text-ink/90 leading-snug ${
                  isExpanded ? 'break-words whitespace-normal' : 'truncate'
                }`}
              >
                {itemsText}
              </span>
              {unitsLabel && (
                <span className="shrink-0 text-[11px] font-semibold font-mono-num text-muted leading-snug">
                  • {unitsLabel}
                </span>
              )}
            </div>

            <div
              className="flex items-center gap-1 shrink-0"
              onClick={(e) => e.stopPropagation()}
            >
              {canChangeStatus && (order.status === 'em_analise' || order.status === 'analise') && (
                <button
                  type="button"
                  disabled={updating}
                  onClick={() => onAdvanceStatus(order, 'pendente')}
                  title="Aprovar pedido e mover para Pendentes"
                  className="h-7 px-2.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[10.5px] font-bold inline-flex items-center gap-1 transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap shadow-xs"
                >
                  <CheckCircle2 className="w-3 h-3 shrink-0" />
                  <span>Aprovar pedido</span>
                </button>
              )}

              {canChangeStatus && order.status === 'pendente' && (
                <button
                  type="button"
                  disabled={updating}
                  onClick={() => onAdvanceStatus(order, 'em_rota')}
                  title="Despachar pedido (mover para Em Rota)"
                  className="h-7 px-2 rounded-lg bg-surface-2 text-ink/90 hover:bg-primary hover:text-white hover:border-primary border border-border text-[10.5px] font-semibold inline-flex items-center gap-1 transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap"
                >
                  <Truck className="w-3 h-3 shrink-0" />
                  <span>Despachar</span>
                </button>
              )}

              {canChangeStatus && (order.status === 'em_rota' || isProxima) && (
                <button
                  type="button"
                  disabled={updating}
                  onClick={() => onAdvanceStatus(order, 'entregue')}
                  title="Marcar como Entregue"
                  className="h-7 px-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[10.5px] font-bold inline-flex items-center gap-1 transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap"
                >
                  <CheckCircle2 className="w-3 h-3 shrink-0" />
                  <span>Entregue</span>
                </button>
              )}

              {canChangeStatus && order.status === 'remarcar' && (
                <button
                  type="button"
                  disabled={updating}
                  onClick={() => onAdvanceStatus(order, 'pendente')}
                  title="Voltar para Pendentes"
                  className="h-7 px-2 rounded-lg bg-primary text-white hover:bg-primary/90 text-[10.5px] font-bold inline-flex items-center gap-1 transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap"
                >
                  <RotateCcw className="w-3 h-3 shrink-0" />
                  <span>Retomar</span>
                </button>
              )}

              <ChevronRight
                className={`w-3.5 h-3.5 shrink-0 text-muted/60 transition-transform ${
                  isExpanded ? 'rotate-90 text-primary' : ''
                }`}
              />
            </div>
          </div>

          {order.status === 'remarcar' && (order.motivo_remarcacao || order.data_entrega) && isExpanded && (
            <div className="mt-1.5 rounded-lg border border-amber-300/80 dark:border-amber-800/60 bg-amber-50/85 dark:bg-amber-950/35 px-2.5 py-1.5 text-[11px] text-amber-900 dark:text-amber-200 leading-snug break-words">
              {order.motivo_remarcacao && (
                <span>
                  <strong className="font-bold">Motivo:</strong> {order.motivo_remarcacao}
                </span>
              )}
              {order.motivo_remarcacao && order.data_entrega ? ' • ' : ''}
              {order.data_entrega && (
                <span className="font-semibold">
                  Data: {formatarDataBR(extractLocalISODate(order.data_entrega))}
                </span>
              )}
            </div>
          )}

          {order.status === 'cancelado' && order.motivo_cancelamento && isExpanded && (
            <div className="mt-1.5 rounded-lg border border-rose-200/80 dark:border-rose-900/60 bg-rose-50/80 dark:bg-rose-950/35 px-2.5 py-1.5 text-[11px] text-rose-800 dark:text-rose-200 leading-snug break-words">
              <strong className="font-bold">Motivo:</strong> {order.motivo_cancelamento}
              {order.cancelado_por ? (
                <span className="text-rose-700/80 dark:text-rose-300/80">
                  {' '}• por {order.cancelado_por}
                </span>
              ) : null}
            </div>
          )}

          {/* Estado Aberto: barra compacta de ações rápidas */}
          <div
            className={`grid transition-all duration-200 ease-out ${
              isExpanded
                ? 'grid-rows-[1fr] opacity-100 mt-2'
                : 'grid-rows-[0fr] opacity-0 mt-0 pointer-events-none'
            }`}
            onClick={(e) => e.stopPropagation()}
          >
            <div className={isExpanded ? 'overflow-visible' : 'overflow-hidden'}>
              <div className="pt-2 border-t border-border/75 grid grid-cols-3 sm:grid-flow-col sm:auto-cols-fr gap-1.5">
                {/* 1. GPS (Google Maps / Waze) */}
                {mapsUrl ? (
                  <div className="relative flex" data-order-gps-root>
                    <button
                      type="button"
                      aria-haspopup="menu"
                      aria-expanded={gpsMenuOpen}
                      onClick={(e) => {
                        onCloseMenu();
                        if (!gpsMenuOpen) {
                          setGpsPlacement(computeFloatingPlacement(e.currentTarget, 110, 176, false));
                        }
                        setGpsMenuOpen((prev) => !prev);
                      }}
                      title="Abrir GPS (Google Maps ou Waze)"
                      aria-label={`Abrir GPS para ${order.cliente_nome}`}
                      className={`${actionBtnBase} w-full bg-blue-50 dark:bg-blue-950/40 text-blue-600 dark:text-blue-400 hover:bg-blue-600 hover:text-white border-blue-200/80 dark:border-blue-800/60`}
                    >
                      <Navigation className="w-4 h-4 shrink-0" />
                      <span className="text-[10px] font-bold leading-tight whitespace-nowrap">
                        GPS
                      </span>
                    </button>

                    {gpsMenuOpen && (
                      <div
                        role="menu"
                        className={`absolute z-50 w-44 max-h-[70vh] overflow-y-auto py-1 rounded-xl bg-surface border border-border shadow-xl text-xs font-semibold text-ink ${
                          gpsPlacement.openUp ? 'bottom-full mb-1.5' : 'top-full mt-1.5'
                        } ${gpsPlacement.alignRight ? 'right-0' : 'left-0'}`}
                      >
                        <a
                          href={mapsUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          role="menuitem"
                          onClick={() => setGpsMenuOpen(false)}
                          className="w-full px-3 py-2 text-left flex items-center gap-2 hover:bg-surface-2 transition-colors"
                        >
                          <MapPin className="w-3.5 h-3.5 text-blue-600 shrink-0" />
                          <span>Google Maps</span>
                        </a>
                        {wazeUrl && (
                          <a
                            href={wazeUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            role="menuitem"
                            onClick={() => setGpsMenuOpen(false)}
                            className="w-full px-3 py-2 text-left flex items-center gap-2 hover:bg-surface-2 transition-colors"
                          >
                            <Navigation className="w-3.5 h-3.5 text-sky-500 shrink-0" />
                            <span>Waze</span>
                          </a>
                        )}
                      </div>
                    )}
                  </div>
                ) : (
                  <button
                    type="button"
                    disabled
                    title="Sem endereço cadastrado"
                    aria-label="Sem endereço cadastrado"
                    className={`${actionBtnBase} bg-surface-2 text-muted/45 border-border/60 cursor-not-allowed`}
                  >
                    <MapPin className="w-4 h-4 shrink-0" />
                    <span className="text-[10px] font-bold leading-tight whitespace-nowrap">
                      GPS
                    </span>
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
                    className={`${actionBtnBase} ${
                      clientPhone
                        ? 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-600 dark:text-emerald-400 hover:bg-emerald-600 hover:text-white border-emerald-200/80 dark:border-emerald-800/60'
                        : 'bg-surface-2 text-muted hover:text-emerald-600 border-border/80'
                    }`}
                  >
                    <MessageCircle className="w-4 h-4 shrink-0" />
                    <span className="text-[10px] font-bold leading-tight whitespace-nowrap">
                      WhatsApp
                    </span>
                  </button>
                ) : waUrl ? (
                  <a
                    href={waUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    title="Enviar WhatsApp"
                    aria-label={`Abrir WhatsApp de ${order.cliente_nome}`}
                    className={`${actionBtnBase} bg-emerald-50 dark:bg-emerald-950/40 text-emerald-600 dark:text-emerald-400 hover:bg-emerald-600 hover:text-white border-emerald-200/80 dark:border-emerald-800/60`}
                  >
                    <MessageCircle className="w-4 h-4 shrink-0" />
                    <span className="text-[10px] font-bold leading-tight whitespace-nowrap">
                      WhatsApp
                    </span>
                  </a>
                ) : (
                  <button
                    type="button"
                    disabled
                    title="Sem telefone cadastrado"
                    aria-label="Sem telefone cadastrado"
                    className={`${actionBtnBase} bg-surface-2 text-muted/45 border-border/60 cursor-not-allowed`}
                  >
                    <MessageCircle className="w-4 h-4 shrink-0" />
                    <span className="text-[10px] font-bold leading-tight whitespace-nowrap">
                      WhatsApp
                    </span>
                  </button>
                )}

                {/* 3. ← Pendente (obrigatório em Em Rota e Próxima) */}
                {canChangeStatus &&
                  (order.status === 'em_rota' || order.status === 'proxima') && (
                    <button
                      type="button"
                      disabled={updating}
                      onClick={() => onAdvanceStatus(order, 'pendente')}
                      title="Voltar para Pendente"
                      aria-label={`Voltar pedido de ${order.cliente_nome} para Pendente`}
                      className={`${actionBtnBase} bg-surface-2 text-ink hover:bg-amber-500/15 hover:text-amber-700 dark:hover:text-amber-300 border-border hover:border-amber-500/40`}
                    >
                      <ArrowLeft className="w-4 h-4 shrink-0" />
                      <span className="text-[10px] font-bold leading-tight whitespace-nowrap">
                        ← Pendente
                      </span>
                    </button>
                  )}

                {/* 4. Despachar / Iniciar rota (apenas de Pendente) */}
                {canChangeStatus && order.status === 'pendente' && (
                  <button
                    type="button"
                    disabled={updating}
                    onClick={() => onAdvanceStatus(order, 'em_rota')}
                    title="Mover para Em Rota"
                    aria-label={`Despachar pedido de ${order.cliente_nome} para Em Rota`}
                    className={`${actionBtnBase} bg-surface-2 text-ink hover:bg-primary hover:text-white border-border hover:border-primary`}
                  >
                    <Truck className="w-4 h-4 shrink-0" />
                    <span className="text-[10px] font-bold leading-tight whitespace-nowrap">
                      Iniciar rota
                    </span>
                  </button>
                )}

                {/* 4b. Aprovar pedido (apenas em Em Análise) */}
                {canChangeStatus && (order.status === 'em_analise' || order.status === 'analise') && (
                  <button
                    type="button"
                    disabled={updating}
                    onClick={() => onAdvanceStatus(order, 'pendente')}
                    title="Aprovar pedido e mover para Pendentes"
                    aria-label={`Aprovar pedido de ${order.cliente_nome}`}
                    className={`${actionBtnBase} bg-emerald-600 hover:bg-emerald-700 text-white border-emerald-600 shadow-xs`}
                  >
                    <CheckCircle2 className="w-4 h-4 shrink-0" />
                    <span className="text-[10px] font-bold leading-tight whitespace-nowrap">
                      Aprovar pedido
                    </span>
                  </button>
                )}

                {/* 5. Remarcar (em Pendente ou Em Rota) */}
                {canChangeStatus &&
                  onRequestReschedule &&
                  (order.status === 'pendente' ||
                    order.status === 'em_rota' ||
                    order.status === 'proxima') && (
                    <button
                      type="button"
                      disabled={updating}
                      onClick={() => onRequestReschedule(order)}
                      title="Remarcar entrega"
                      aria-label={`Remarcar pedido de ${order.cliente_nome}`}
                      className={`${actionBtnBase} bg-amber-500/12 hover:bg-amber-500 text-amber-800 dark:text-amber-300 hover:text-white border-amber-400/50`}
                    >
                      <CalendarClock className="w-4 h-4 shrink-0" />
                      <span className="text-[10px] font-bold leading-tight whitespace-nowrap">
                        Remarcar
                      </span>
                    </button>
                  )}

                {/* 6. Entregue (Pendente, Em Rota ou Próxima) */}
                {canChangeStatus &&
                  (order.status === 'pendente' ||
                    order.status === 'em_rota' ||
                    order.status === 'proxima') && (
                    <button
                      type="button"
                      disabled={updating}
                      onClick={() => onAdvanceStatus(order, 'entregue')}
                      title="Marcar como Entregue"
                      aria-label={`Marcar pedido de ${order.cliente_nome} como entregue`}
                      className={`${actionBtnBase} bg-emerald-600 hover:bg-emerald-700 text-white border-emerald-600 shadow-xs`}
                    >
                      <CheckCircle2 className="w-4 h-4 shrink-0" />
                      <span className="text-[10px] font-bold leading-tight whitespace-nowrap">
                        Entregue
                      </span>
                    </button>
                  )}

                    <div className="relative flex" data-order-menu-root>
                  <button
                    type="button"
                    aria-haspopup="menu"
                    aria-expanded={isMenuOpen}
                    title="Mais opções"
                    aria-label={`Mais opções para ${order.cliente_nome}`}
                    onClick={(e) => {
                      setGpsMenuOpen(false);
                      if (!isMenuOpen) {
                        setMenuPlacement(computeFloatingPlacement(e.currentTarget, 260, 208, true));
                      }
                      onToggleMenu(order.id);
                    }}
                    className={`${actionBtnBase} w-full ${
                      isMenuOpen
                        ? 'bg-primary text-white border-primary'
                        : 'bg-surface-2 text-ink/80 hover:text-ink hover:border-primary/40 border-border'
                    }`}
                  >
                    <MoreVertical className="w-4 h-4 shrink-0" />
                    <span className="text-[10px] font-bold leading-tight whitespace-nowrap">
                      Mais
                    </span>
                  </button>

                  {isMenuOpen && (
                    <div
                      role="menu"
                      className={`absolute z-50 w-52 max-h-[70vh] overflow-y-auto py-1 rounded-xl bg-surface border border-border shadow-xl text-xs font-semibold text-ink ${
                        menuPlacement.openUp ? 'bottom-full mb-1.5' : 'top-full mt-1.5'
                      } ${menuPlacement.alignRight ? 'right-0' : 'left-0'}`}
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
                            <span>Alterar Data da Entrega</span>
                          </button>
                        )}

                      {canChangeStatus &&
                        (order.status === 'em_rota' || order.status === 'proxima') && (
                          <button
                            type="button"
                            role="menuitem"
                            disabled={updating}
                            onClick={() => {
                              onCloseMenu();
                              if (onToggleProxima) {
                                onToggleProxima(order);
                              } else {
                                onAdvanceStatus(order, isProxima ? 'em_rota' : 'proxima');
                              }
                            }}
                            className="w-full px-3 py-2 text-left flex items-center gap-2 hover:bg-surface-2 transition-colors cursor-pointer disabled:opacity-50"
                          >
                            <Star
                              className={`w-3.5 h-3.5 text-orange-500 shrink-0 ${
                                isProxima ? 'fill-orange-500' : ''
                              }`}
                            />
                            <span>
                              {isProxima
                                ? 'Remover destaque Próxima'
                                : 'Marcar como Próxima'}
                            </span>
                          </button>
                        )}

                      {canChangeStatus &&
                        onRequestReschedule &&
                        (order.status === 'pendente' ||
                          order.status === 'em_rota' ||
                          order.status === 'proxima') && (
                          <button
                            type="button"
                            role="menuitem"
                            disabled={updating}
                            onClick={() => {
                              onCloseMenu();
                              onRequestReschedule(order);
                            }}
                            className="w-full px-3 py-2 text-left flex items-center gap-2 hover:bg-surface-2 transition-colors cursor-pointer disabled:opacity-50"
                          >
                            <CalendarClock className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                            <span>Remarcar Entrega</span>
                          </button>
                        )}

                      {!isDriver &&
                        canChangeStatus &&
                        order.status === 'remarcar' && (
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
                            <RotateCcw className="w-3.5 h-3.5 text-primary shrink-0" />
                            <span>Voltar para Pendentes</span>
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

                      {(canCancel ?? (!isDriver && canChangeStatus)) && order.status !== 'cancelado' && (
                        <button
                          type="button"
                          role="menuitem"
                          disabled={updating}
                          onClick={() => {
                            onCloseMenu();
                            if (onRequestCancel) {
                              onRequestCancel(order);
                            } else {
                              onAdvanceStatus(order, 'cancelado');
                            }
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
    </div>
  );
};
