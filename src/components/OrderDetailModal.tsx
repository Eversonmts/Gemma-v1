import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Ban,
  Bike,
  Calendar,
  CalendarClock,
  Check,
  CheckCircle2,
  Copy,
  CreditCard,
  Edit2,
  ExternalLink,
  Link2,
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
  Wallet,
} from 'lucide-react';
import toast from 'react-hot-toast';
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
  isOrderInAnalysisStatus,
} from '../lib/format';
import { PAYMENT_METHOD_DISPLAY } from '../lib/orderMutations';
import {
  calcSaldoPendente,
  computeOrderPaymentSnapshot,
  EDITABLE_PAYMENT_METHODS,
  EDITABLE_PAYMENT_STATUSES,
  EditablePaymentMethod,
  EditablePaymentStatus,
  formatPaymentStatusLabel,
  getPaymentStatusBadgeClass,
  resolveEffectivePaymentStatus,
  roundMoney2,
} from '../lib/orderPaymentHelpers';
import { fetchOrderPaymentLedgerSummary } from '../lib/financeApi';
import { getActiveEmpresaId } from '../lib/empresaTenant';
import {
  deriveOrderShortCode,
  ensureOrderTrackingToken,
} from '../lib/orderTrackingLink';
import { FinanceiroResultadoEntrega, OrderStatus, Pedido } from '../types/gema';
import { FullScreenDetailOverlay } from './ui/FullScreenDetailOverlay';
import { Button } from './ui/Button';
import { PaymentAdjustmentPayload } from './OrderAdjustSheet';
import {
  extractSupabaseError,
  SupabaseErrorAlert,
  SupabaseErrorState,
} from './SupabaseErrorAlert';

interface OrderDetailModalProps {
  order: Pedido | null;
  isAdmin: boolean;
  isDriver: boolean;
  canEdit: boolean;
  canAdjust: boolean;
  canManagePayment?: boolean;
  canChangeStatus: boolean;
  canCancel?: boolean;
  driverName?: string | null;
  deliveryResult?: FinanceiroResultadoEntrega;
  updating: boolean;
  paymentSaving?: boolean;
  paymentError?: SupabaseErrorState | null;
  onDismissPaymentError?: () => void;
  onSavePaymentAdjustment?: (
    order: Pedido,
    payload: PaymentAdjustmentPayload
  ) => Promise<boolean>;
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
  em_analise: 'Em Análise',
  analise: 'Em Análise',
  pendente: 'Pendente',
  em_rota: 'Em Rota',
  proxima: 'Próxima Entrega',
  remarcar: 'Remarcar',
  entregue: 'Finalizado',
  cancelado: 'Cancelado',
};

const QUICK_METHOD_OPTIONS: Array<{ id: EditablePaymentMethod; label: string }> =
  EDITABLE_PAYMENT_METHODS.map((m) =>
    m.id === 'nao_informado' ? { ...m, label: 'A definir' } : m
  );

export const OrderDetailModal: React.FC<OrderDetailModalProps> = ({
  order,
  isAdmin,
  isDriver,
  canEdit,
  canAdjust,
  canManagePayment,
  canChangeStatus,
  canCancel,
  driverName = null,
  deliveryResult,
  updating,
  paymentSaving = false,
  paymentError = null,
  onDismissPaymentError,
  onSavePaymentAdjustment,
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
  const allowPaymentControl = Boolean(
    onSavePaymentAdjustment && !isDriver && (canManagePayment ?? (isAdmin || canAdjust))
  );

  const [formaPagamento, setFormaPagamento] =
    useState<EditablePaymentMethod>('nao_informado');
  const [statusPagamento, setStatusPagamento] =
    useState<EditablePaymentStatus>('pendente');
  const [valorPagoInput, setValorPagoInput] = useState('0.00');
  const [motivoPagamento, setMotivoPagamento] = useState('');
  const [confirmFiadoNonReseller, setConfirmFiadoNonReseller] = useState(false);
  const [ledgerNetPaid, setLedgerNetPaid] = useState<number | null>(null);
  const [activeEntriesCount, setActiveEntriesCount] = useState(0);
  const [ledgerLoading, setLedgerLoading] = useState(false);
  const [ledgerError, setLedgerError] = useState<SupabaseErrorState | null>(null);
  const [localError, setLocalError] = useState<SupabaseErrorState | null>(null);
  const [ledgerReloadKey, setLedgerReloadKey] = useState(0);
  const [trackingLinkUrl, setTrackingLinkUrl] = useState<string | null>(null);
  const [trackingLinkLoading, setTrackingLinkLoading] = useState(false);
  const [trackingLinkCopied, setTrackingLinkCopied] = useState(false);
  const [trackingLinkError, setTrackingLinkError] =
    useState<SupabaseErrorState | null>(null);

  // Hidrata controles a partir do pedido aberto
  useEffect(() => {
    if (!order) return;
    const snap = computeOrderPaymentSnapshot(order);
    setFormaPagamento(snap.formaPagamento);
    setStatusPagamento(
      snap.effectiveStatusPagamento === 'pago' ||
        snap.effectiveStatusPagamento === 'parcial' ||
        snap.effectiveStatusPagamento === 'fiado' ||
        snap.effectiveStatusPagamento === 'estornado' ||
        snap.effectiveStatusPagamento === 'pendente'
        ? snap.effectiveStatusPagamento
        : snap.statusPagamento
    );
    setValorPagoInput(snap.valorPago.toFixed(2));
    setMotivoPagamento('');
    setConfirmFiadoNonReseller(false);
    setLedgerNetPaid(null);
    setActiveEntriesCount(0);
    setLedgerError(null);
    setLocalError(null);
    setTrackingLinkUrl(null);
    setTrackingLinkCopied(false);
    setTrackingLinkError(null);
  }, [order?.id, order?.status_pagamento, order?.forma_pagamento, order?.valor_pago, order?.valor_total]);

  // Garante e preenche imediatamente o link individual de acompanhamento ao abrir o pedido (qualquer status)
  useEffect(() => {
    if (!order) return;
    let active = true;
    setTrackingLinkLoading(true);
    setTrackingLinkError(null);

    ensureOrderTrackingToken(order)
      .then((res) => {
        if (!active) return;
        if (!res.ok || !res.trackingUrl) {
          setTrackingLinkUrl(null);
          if (res.error) setTrackingLinkError(res.error);
          return;
        }
        setTrackingLinkUrl(res.trackingUrl);
      })
      .finally(() => {
        if (active) setTrackingLinkLoading(false);
      });

    return () => {
      active = false;
    };
  }, [order?.id, order?.empresa_id, order?.tracking_token]);

  // Busca valor real conciliado em movimentacoes_financeiras filtrado pelo empresa_id do pedido
  useEffect(() => {
    if (!order) return;
    let active = true;
    const empId = order.empresa_id || getActiveEmpresaId();

    setLedgerLoading(true);
    setLedgerError(null);
    fetchOrderPaymentLedgerSummary(order.id, empId)
      .then((res) => {
        if (!active) return;
        if (!res.ok || !res.data) {
          setLedgerError(
            res.error || {
              code: 'LEDGER_FETCH_FAILED',
              message: 'Não foi possível verificar lançamentos financeiros deste pedido.',
              details: null,
              hint: 'Verifique a conexão e tente novamente.',
            }
          );
          return;
        }
        const net = res.data.netPaid;
        setLedgerNetPaid(net);
        setActiveEntriesCount(res.data.activeEntryRows.length);

        const snap = computeOrderPaymentSnapshot(order, net);
        setValorPagoInput(snap.valorPago.toFixed(2));
        setStatusPagamento(
          snap.effectiveStatusPagamento === 'pago' ||
            snap.effectiveStatusPagamento === 'parcial' ||
            snap.effectiveStatusPagamento === 'fiado' ||
            snap.effectiveStatusPagamento === 'estornado' ||
            snap.effectiveStatusPagamento === 'pendente'
            ? snap.effectiveStatusPagamento
            : snap.statusPagamento
        );
      })
      .catch((err) => {
        if (!active) return;
        setLedgerError(
          extractSupabaseError(err, 'Erro ao consultar lançamentos financeiros')
        );
      })
      .finally(() => {
        if (active) setLedgerLoading(false);
      });

    return () => {
      active = false;
    };
  }, [order?.id, order?.empresa_id, ledgerReloadKey]);

  const parsedValorPago = useMemo(() => {
    const cleaned = String(valorPagoInput || '').replace(',', '.').trim();
    if (cleaned === '') return 0;
    const num = Number(cleaned);
    return Number.isFinite(num) ? roundMoney2(num) : NaN;
  }, [valorPagoInput]);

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

  const paySnap = computeOrderPaymentSnapshot(order, ledgerNetPaid);
  const isReseller = paySnap.isReseller;
  const isFiadoView =
    paySnap.effectiveStatusPagamento === 'fiado' ||
    order.forma_pagamento === 'fiado';
  const payLabel = isFiadoView
    ? isReseller
      ? 'Fiado (Revenda)'
      : 'Fiado'
    : PAYMENT_METHOD_DISPLAY[order.forma_pagamento || 'nao_informado'] || 'Pgto a definir';

  const safeDraftValorPago = Number.isFinite(parsedValorPago)
    ? Math.max(0, roundMoney2(parsedValorPago))
    : 0;
  const draftSaldoPendente = calcSaldoPendente(paySnap.valorTotal, safeDraftValorPago);
  const draftEffectiveBadgeStatus = resolveEffectivePaymentStatus(
    statusPagamento,
    paySnap.valorTotal,
    safeDraftValorPago
  );

  const currentNetForReversal =
    ledgerNetPaid !== null ? ledgerNetPaid : paySnap.valorPago;
  const draftDelta = roundMoney2(safeDraftValorPago - currentNetForReversal);
  const willReverseEntries =
    (statusPagamento === 'estornado' && activeEntriesCount > 0) ||
    (draftDelta < -0.009 && activeEntriesCount > 0);
  const needsFiadoConfirmation = formaPagamento === 'fiado' && !isReseller;
  const hasDraftChanges =
    formaPagamento !== paySnap.formaPagamento ||
    statusPagamento !== paySnap.statusPagamento ||
    Math.abs(safeDraftValorPago - paySnap.valorPago) > 0.009 ||
    paySnap.isInconsistent;

  const isBusy = updating || paymentSaving;

  const motoUberCost = Math.max(
    Number(order.custo_entrega) || 0,
    deliveryResult?.custo_real_entrega || 0
  );
  const taxaEntrega = Number(order.taxa_entrega) || 0;
  const resultadoEntrega = Number((taxaEntrega - motoUberCost).toFixed(2));

  const handleSelectMethod = (method: EditablePaymentMethod) => {
    setLocalError(null);
    setFormaPagamento(method);
    if (method === 'fiado') {
      setStatusPagamento('fiado');
    } else if (statusPagamento === 'fiado') {
      setStatusPagamento(
        safeDraftValorPago + 0.009 >= paySnap.valorTotal && paySnap.valorTotal > 0
          ? 'pago'
          : safeDraftValorPago > 0.009
            ? 'parcial'
            : 'pendente'
      );
    }
    if (method !== 'fiado') setConfirmFiadoNonReseller(false);
  };

  const handleSelectStatus = (nextStatus: EditablePaymentStatus) => {
    setLocalError(null);
    setStatusPagamento(nextStatus);
    if (nextStatus === 'pago') {
      setValorPagoInput(paySnap.valorTotal.toFixed(2));
      if (formaPagamento === 'fiado') {
        setFormaPagamento('pix');
        setConfirmFiadoNonReseller(false);
      }
    } else if (nextStatus === 'pendente' || nextStatus === 'estornado') {
      setValorPagoInput('0.00');
    } else if (nextStatus === 'fiado') {
      setFormaPagamento('fiado');
    } else if (nextStatus === 'parcial') {
      if (
        safeDraftValorPago <= 0.009 ||
        safeDraftValorPago + 0.009 >= paySnap.valorTotal
      ) {
        const half = roundMoney2(paySnap.valorTotal / 2);
        setValorPagoInput(half > 0 ? half.toFixed(2) : '0.00');
      }
    }
  };

  const handleQuickPayFull = () => {
    setLocalError(null);
    setValorPagoInput(paySnap.valorTotal.toFixed(2));
    setStatusPagamento('pago');
    if (formaPagamento === 'nao_informado' || formaPagamento === 'fiado') {
      setFormaPagamento('pix');
      setConfirmFiadoNonReseller(false);
    }
  };

  const handleQuickMarkUnpaid = () => {
    setLocalError(null);
    setValorPagoInput('0.00');
    setStatusPagamento(activeEntriesCount > 0 ? 'estornado' : 'pendente');
  };

  const handleValorPagoChange = (raw: string) => {
    setLocalError(null);
    setValorPagoInput(raw);
    const num = Number(String(raw).replace(',', '.').trim());
    if (!Number.isFinite(num) || num < 0) return;
    if (num <= 0.009) {
      if (statusPagamento === 'pago' || statusPagamento === 'parcial') {
        setStatusPagamento(activeEntriesCount > 0 ? 'estornado' : 'pendente');
      }
    } else if (paySnap.valorTotal > 0 && num + 0.009 >= paySnap.valorTotal) {
      setStatusPagamento('pago');
    } else {
      setStatusPagamento('parcial');
    }
  };

  const handleSavePayment = async () => {
    if (!onSavePaymentAdjustment) return;
    setLocalError(null);
    onDismissPaymentError?.();

    if (!Number.isFinite(parsedValorPago) || parsedValorPago < 0) {
      setLocalError({
        code: 'INVALID_PAYMENT_AMOUNT',
        message: 'Informe um valor pago válido (maior ou igual a R$ 0,00).',
        details: `valor_informado=${valorPagoInput}`,
        hint: 'Use apenas números, exemplo: 115.00 ou 50,00.',
      });
      return;
    }

    if (needsFiadoConfirmation && !confirmFiadoNonReseller) {
      setLocalError({
        code: 'FIADO_CONFIRMATION_REQUIRED',
        message: 'Confirme que deseja marcar Fiado para cliente não-revenda.',
        details: 'Clientes avulsos não devem se misturar à carteira de revenda sem confirmação.',
        hint: 'Marque a caixa de confirmação acima do botão Salvar pagamento.',
      });
      return;
    }

    if (willReverseEntries && motivoPagamento.trim().length < 3) {
      setLocalError({
        code: 'ESTORNO_REASON_REQUIRED',
        message: 'Informe o motivo para estornar/reduzir o valor já lançado no caixa.',
        details: `Existem ${activeEntriesCount} lançamento(s) ativo(s) em movimentacoes_financeiras.`,
        hint: 'Será gerado um lançamento compensatório de estorno (sem apagar histórico).',
      });
      return;
    }

    const ok = await onSavePaymentAdjustment(order, {
      formaPagamento,
      statusPagamento,
      valorPago: safeDraftValorPago,
      motivo: motivoPagamento.trim(),
      confirmarFiadoNaoRevenda: confirmFiadoNonReseller,
    });

    if (ok) {
      setMotivoPagamento('');
      setConfirmFiadoNonReseller(false);
      setLedgerReloadKey((k) => k + 1);
    }
  };

  const shortCode = deriveOrderShortCode(order);

  const handleGenerateAndCopyTrackingLink = async () => {
    setTrackingLinkLoading(true);
    setTrackingLinkError(null);
    try {
      const res = await ensureOrderTrackingToken(order);
      if (!res.ok || !res.trackingUrl) {
        if (res.error) setTrackingLinkError(res.error);
        return;
      }
      setTrackingLinkUrl(res.trackingUrl);
      try {
        await navigator.clipboard.writeText(res.trackingUrl);
        setTrackingLinkCopied(true);
        toast.success('Link individual de acompanhamento copiado!');
        setTimeout(() => setTrackingLinkCopied(false), 2200);
      } catch {
        toast.success('Link gerado! Use o botão Abrir ou copie manualmente.');
      }
    } finally {
      setTrackingLinkLoading(false);
    }
  };

  return (
    <FullScreenDetailOverlay
      open={Boolean(order)}
      onClose={onClose}
      backLabel="Voltar"
      maxWidthClass="max-w-2xl"
      headerTone="gradient"
      icon={<Package className="w-4 h-4" />}
      title={order.cliente_nome}
      subtitle={`#${shortCode} · ${STATUS_LABELS[order.status]} · ${formatBRL(order.valor_total)}`}
    >
      <div className="p-4 sm:p-5 rounded-2xl bg-surface border border-border shadow-sm space-y-4 text-sm text-ink overflow-x-hidden">
        {/* Código curto & Link individual de acompanhamento */}
        <div className="rounded-xl border border-border bg-surface-2/70 p-3 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <Link2 className="w-4 h-4 text-primary shrink-0" />
              <div className="min-w-0">
                <p className="text-[10px] font-bold uppercase tracking-wide text-muted">
                  Código e link de rastreio
                </p>
                <p className="text-xs font-mono font-extrabold text-ink truncate">
                  #{shortCode}
                </p>
              </div>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                disabled={trackingLinkLoading}
                onClick={() => void handleGenerateAndCopyTrackingLink()}
                className="h-8 px-2.5 rounded-lg bg-primary text-white text-[11px] font-bold inline-flex items-center gap-1.5 hover:opacity-90 cursor-pointer disabled:opacity-60"
              >
                {trackingLinkCopied ? (
                  <>
                    <Check className="w-3.5 h-3.5" />
                    <span>Copiado</span>
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5" />
                    <span>
                      {trackingLinkLoading
                        ? 'Gerando...'
                        : trackingLinkUrl
                          ? 'Copiar link'
                          : 'Gerar link'}
                    </span>
                  </>
                )}
              </button>
              {trackingLinkUrl && (
                <a
                  href={trackingLinkUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="h-8 px-2.5 rounded-lg bg-surface border border-border text-ink text-[11px] font-bold inline-flex items-center gap-1 hover:border-primary/40"
                >
                  <ExternalLink className="w-3.5 h-3.5 text-primary" />
                  <span>Abrir</span>
                </a>
              )}
            </div>
          </div>

          {trackingLinkUrl && (
            <p className="text-[10.5px] font-mono text-muted break-all bg-surface border border-border rounded-lg px-2.5 py-1.5">
              {trackingLinkUrl}
            </p>
          )}

          {trackingLinkError && (
            <SupabaseErrorAlert
              error={trackingLinkError}
              onDismiss={() => setTrackingLinkError(null)}
            />
          )}
        </div>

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
                      paySnap.effectiveStatusPagamento
                    )}`}
                  >
                    {formatPaymentStatusLabel(paySnap.effectiveStatusPagamento)}
                  </span>
                </div>
                <p className="text-[10.5px] font-mono-num text-muted mt-0.5">
                  Pago:{' '}
                  <strong className="text-ink">{formatBRL(paySnap.valorPago)}</strong> ·
                  Saldo:{' '}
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

        {/* Bloco interativo "Pagamento e Acerto" — visível direto sem submodal */}
        {allowPaymentControl && (
          <section
            aria-label="Pagamento e Acerto"
            className="rounded-2xl border border-border bg-surface-2/60 p-3.5 space-y-3"
          >
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div className="flex items-center gap-1.5">
                <Wallet className="w-4 h-4 text-primary shrink-0" />
                <h3 className="text-xs font-extrabold uppercase tracking-wide text-ink">
                  Pagamento e Acerto
                </h3>
              </div>
              <span
                className={`px-2 py-0.5 rounded-full text-[10.5px] font-bold border ${getPaymentStatusBadgeClass(
                  draftEffectiveBadgeStatus
                )}`}
              >
                {formatPaymentStatusLabel(draftEffectiveBadgeStatus)}
              </span>
            </div>

            {paySnap.isInconsistent && (
              <div className="p-2.5 rounded-xl bg-amber-500/12 border border-amber-500/35 text-[11px] text-amber-800 dark:text-amber-200 flex items-start gap-2">
                <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                <span>
                  Divergência detectada no banco (status anterior:{' '}
                  <strong>{formatPaymentStatusLabel(paySnap.rawStatusPagamento)}</strong>,
                  recebido: <strong>{formatBRL(paySnap.valorPago)}</strong>). Confira os
                  valores abaixo e clique em <strong>Salvar pagamento</strong> para alinhar.
                </span>
              </div>
            )}

            <SupabaseErrorAlert
              error={localError || paymentError || ledgerError}
              onDismiss={() => {
                setLocalError(null);
                setLedgerError(null);
                onDismissPaymentError?.();
              }}
            />

            {/* Linha calculada ao vivo (nunca contraditória) */}
            <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-xl bg-surface border border-border text-xs font-mono-num tabular-nums">
              <span className="text-muted">
                Total: <strong className="text-ink">{formatBRL(paySnap.valorTotal)}</strong>
              </span>
              <span>
                Pago:{' '}
                <strong className="text-emerald-600 dark:text-emerald-400">
                  {formatBRL(safeDraftValorPago)}
                </strong>{' '}
                · Saldo:{' '}
                <strong
                  className={
                    draftSaldoPendente > 0.009
                      ? 'text-amber-600 dark:text-amber-400'
                      : 'text-emerald-600 dark:text-emerald-400'
                  }
                >
                  {formatBRL(draftSaldoPendente)}
                </strong>
              </span>
            </div>

            {/* Seletor clicável: Forma de pagamento */}
            <div className="space-y-1.5">
              <p className="text-[11px] font-bold text-muted uppercase tracking-wide">
                Forma de pagamento
              </p>
              <div className="flex flex-wrap gap-1.5">
                {QUICK_METHOD_OPTIONS.map((m) => {
                  const active = formaPagamento === m.id;
                  return (
                    <button
                      key={m.id}
                      type="button"
                      disabled={isBusy}
                      aria-pressed={active}
                      onClick={() => handleSelectMethod(m.id)}
                      className={`min-h-[34px] px-2.5 rounded-lg text-xs font-bold border transition-colors cursor-pointer disabled:opacity-50 ${
                        active
                          ? 'bg-primary text-white border-primary shadow-xs'
                          : 'bg-surface text-ink border-border hover:border-primary/50'
                      }`}
                    >
                      {m.label}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Seletor clicável: Status de pagamento */}
            <div className="space-y-1.5">
              <p className="text-[11px] font-bold text-muted uppercase tracking-wide">
                Status de pagamento
              </p>
              <div className="flex flex-wrap gap-1.5">
                {EDITABLE_PAYMENT_STATUSES.map((s) => {
                  const active = statusPagamento === s.id;
                  return (
                    <button
                      key={s.id}
                      type="button"
                      disabled={isBusy}
                      aria-pressed={active}
                      title={s.description}
                      onClick={() => handleSelectStatus(s.id)}
                      className={`min-h-[34px] px-2.5 rounded-lg text-xs font-bold border transition-colors cursor-pointer disabled:opacity-50 ${
                        active
                          ? getPaymentStatusBadgeClass(s.id) + ' ring-1 ring-current'
                          : 'bg-surface text-muted border-border hover:text-ink hover:border-primary/40'
                      }`}
                    >
                      {s.label}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Campo numérico de Valor pago (R$) + atalhos rápidos */}
            <div className="space-y-2">
              <div className="flex flex-col sm:flex-row sm:items-end gap-2">
                <label className="flex-1 min-w-0 space-y-1">
                  <span className="text-[11px] font-bold text-muted uppercase tracking-wide">
                    Valor pago (R$)
                  </span>
                  <input
                    type="number"
                    inputMode="decimal"
                    min="0"
                    step="0.01"
                    disabled={isBusy}
                    value={valorPagoInput}
                    onChange={(e) => handleValorPagoChange(e.target.value)}
                    className="w-full h-10 px-3 rounded-xl bg-surface border border-border text-sm font-mono-num font-bold text-ink outline-none focus:border-primary disabled:opacity-50"
                  />
                </label>

                <div className="flex flex-wrap gap-1.5 shrink-0">
                  <button
                    type="button"
                    disabled={isBusy || paySnap.valorTotal <= 0 || (draftSaldoPendente <= 0.009 && statusPagamento === 'pago')}
                    onClick={handleQuickPayFull}
                    className="h-10 px-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap"
                  >
                    Quitar saldo ({formatBRL(draftSaldoPendente > 0.009 ? draftSaldoPendente : paySnap.valorTotal)})
                  </button>
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={handleQuickMarkUnpaid}
                    className="h-10 px-3 rounded-xl bg-surface border border-border hover:border-rose-500/50 text-rose-600 dark:text-rose-400 text-xs font-bold transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap"
                  >
                    Marcar não pago (R$ 0,00)
                  </button>
                </div>
              </div>

              {ledgerLoading ? (
                <p className="text-[10.5px] text-muted">
                  Verificando lançamentos no caixa...
                </p>
              ) : (
                <p className="text-[10.5px] text-muted">
                  {activeEntriesCount > 0
                    ? `${activeEntriesCount} entrada(s) ativa(s) no caixa · líquido conciliado: ${formatBRL(ledgerNetPaid ?? paySnap.valorPago)}.`
                    : 'Nenhuma entrada ativa no caixa para este pedido ainda.'}
                </p>
              )}
            </div>

            {needsFiadoConfirmation && (
              <label className="flex items-start gap-2 p-2.5 rounded-xl bg-amber-500/12 border border-amber-500/35 text-xs text-amber-900 dark:text-amber-200 cursor-pointer">
                <input
                  type="checkbox"
                  checked={confirmFiadoNonReseller}
                  onChange={(e) => {
                    setConfirmFiadoNonReseller(e.target.checked);
                    setLocalError(null);
                  }}
                  className="mt-0.5 accent-amber-600"
                />
                <span>
                  Este cliente não é revenda. Confirmo marcar <strong>Fiado</strong> sem
                  misturar com a carteira de revendedores.
                </span>
              </label>
            )}

            {willReverseEntries && (
              <div className="p-2.5 rounded-xl bg-rose-500/10 border border-rose-500/35 space-y-1.5 text-xs text-rose-900 dark:text-rose-200">
                <p className="font-semibold">
                  Reduzir o valor pago ou marcar como estornado criará um lançamento
                  compensatório de <strong>estorno</strong> em movimentacoes_financeiras
                  (sem apagar histórico nem duplicar).
                </p>
                <input
                  type="text"
                  value={motivoPagamento}
                  onChange={(e) => {
                    setMotivoPagamento(e.target.value);
                    setLocalError(null);
                  }}
                  placeholder="Motivo obrigatório do estorno/ajuste (ex.: cliente não pagou)"
                  className="w-full h-9 px-3 rounded-lg bg-surface border border-rose-300 dark:border-rose-800 text-xs text-ink placeholder:text-muted/70 outline-none focus:border-rose-500"
                />
              </div>
            )}

            {!willReverseEntries && (
              <input
                type="text"
                value={motivoPagamento}
                onChange={(e) => setMotivoPagamento(e.target.value)}
                placeholder="Observação opcional do acerto (ex.: Pix recebido na entrega)"
                className="w-full h-9 px-3 rounded-lg bg-surface border border-border text-xs text-ink placeholder:text-muted/70 outline-none focus:border-primary"
              />
            )}

            <Button
              type="button"
              variant="gradient"
              size="md"
              disabled={isBusy || !hasDraftChanges}
              onClick={() => void handleSavePayment()}
              leftIcon={<CheckCircle2 className="w-4 h-4" />}
              className="w-full min-h-[42px]"
            >
              {paymentSaving ? 'Salvando pagamento...' : 'Salvar pagamento'}
            </Button>
          </section>
        )}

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
          {canChangeStatus && isOrderInAnalysisStatus(order.status) && (
            <Button
              type="button"
              variant="gradient"
              size="md"
              disabled={isBusy}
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
                    disabled={isBusy}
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
                    disabled={isBusy}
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
                    disabled={isBusy}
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
                    disabled={isBusy}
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
                  disabled={isBusy}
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
              disabled={isBusy}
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
                disabled={isBusy}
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
                disabled={isBusy}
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
                disabled={isBusy}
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
                  disabled={isBusy}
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
                disabled={isBusy}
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
