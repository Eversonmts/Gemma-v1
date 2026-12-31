import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Ban,
  Bike,
  Calendar,
  Car,
  CheckCircle2,
  CreditCard,
  Edit2,
  RotateCcw,
  ShieldAlert,
  SlidersHorizontal,
  Trash2,
  Wallet,
} from 'lucide-react';
import {
  formatarDataBR,
  formatBRL,
  formatScheduleLabel,
  getOrderEffectiveDateISO,
} from '../lib/format';
import {
  calcSaldoPendente,
  computeOrderPaymentSnapshot,
  EDITABLE_PAYMENT_METHODS,
  EDITABLE_PAYMENT_STATUSES,
  EditablePaymentMethod,
  EditablePaymentStatus,
  formatPaymentStatusLabel,
  getPaymentStatusBadgeClass,
  roundMoney2,
} from '../lib/orderPaymentHelpers';
import { fetchOrderPaymentLedgerSummary } from '../lib/financeApi';
import { getActiveEmpresaId } from '../lib/empresaTenant';
import { DeliveryOwnerType, OrderStatus, Pedido } from '../types/gema';
import { ModalShell } from './ui/Modal';
import { Button } from './ui/Button';
import {
  extractSupabaseError,
  SupabaseErrorAlert,
  SupabaseErrorState,
} from './SupabaseErrorAlert';

export interface DriverOption {
  id: string;
  nome: string;
}

export interface DeliveryConfigPayload {
  tipoEntregador: DeliveryOwnerType;
  custoEntrega: number;
  entregadorId: string | null;
}

export interface PaymentAdjustmentPayload {
  formaPagamento: EditablePaymentMethod;
  statusPagamento: EditablePaymentStatus;
  valorPago: number;
  motivo: string;
  confirmarFiadoNaoRevenda: boolean;
}

interface OrderAdjustSheetProps {
  order: Pedido | null;
  drivers: DriverOption[];
  isAdmin: boolean;
  canManagePayment?: boolean;
  canEdit: boolean;
  canDelete: boolean;
  canChangeStatus: boolean;
  canCancel?: boolean;
  saving: boolean;
  paymentSaving?: boolean;
  paymentError?: SupabaseErrorState | null;
  onDismissPaymentError?: () => void;
  onClose: () => void;
  onSaveDeliveryConfig: (order: Pedido, config: DeliveryConfigPayload) => Promise<void>;
  onSavePaymentAdjustment?: (
    order: Pedido,
    payload: PaymentAdjustmentPayload
  ) => Promise<boolean>;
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
  canManagePayment,
  canEdit,
  canDelete,
  canChangeStatus,
  canCancel,
  saving,
  paymentSaving = false,
  paymentError = null,
  onDismissPaymentError,
  onClose,
  onSaveDeliveryConfig,
  onSavePaymentAdjustment,
  onEditOrder,
  onChangeDeliveryDate,
  onChangeStatus,
  onRequestCancel,
  onRequestDelete,
}) => {
  const [tipoEntregador, setTipoEntregador] = useState<DeliveryOwnerType>('proprio');
  const [custoEntregaInput, setCustoEntregaInput] = useState<string>('');
  const [selectedDriverId, setSelectedDriverId] = useState<string>('');

  // Estado da seção Pagamento & Conciliação (global multi-tenant)
  const [ledgerNetPaid, setLedgerNetPaid] = useState<number | null>(null);
  const [ledgerLoading, setLedgerLoading] = useState(false);
  const [ledgerError, setLedgerError] = useState<SupabaseErrorState | null>(null);
  const [formaPagamento, setFormaPagamento] = useState<EditablePaymentMethod>('nao_informado');
  const [statusPagamento, setStatusPagamento] = useState<EditablePaymentStatus>('pendente');
  const [valorPagoInput, setValorPagoInput] = useState<string>('0.00');
  const [motivoAjuste, setMotivoAjuste] = useState<string>('');
  const [confirmFiadoNonReseller, setConfirmFiadoNonReseller] = useState(false);
  const [confirmingPaymentSave, setConfirmingPaymentSave] = useState(false);
  const [localValidationError, setLocalValidationError] = useState<string | null>(null);
  const valorPagoInputRef = useRef<HTMLInputElement | null>(null);

  const allowPaymentControl = Boolean(canManagePayment ?? isAdmin);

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

    const snap = computeOrderPaymentSnapshot(order);
    setFormaPagamento(snap.formaPagamento);
    setStatusPagamento(snap.statusPagamento);
    setValorPagoInput(snap.valorPago.toFixed(2));
    setMotivoAjuste('');
    setConfirmFiadoNonReseller(false);
    setConfirmingPaymentSave(false);
    setLocalValidationError(null);
    setLedgerNetPaid(null);
    setLedgerError(null);
  }, [order]);

  // Busca valor real conciliado em movimentacoes_financeiras filtrado por empresa_id
  useEffect(() => {
    if (!order || !allowPaymentControl) return;
    let active = true;
    const empId = order.empresa_id || getActiveEmpresaId();

    setLedgerLoading(true);
    fetchOrderPaymentLedgerSummary(order.id, empId)
      .then((res) => {
        if (!active) return;
        if (!res.ok || !res.data) {
          setLedgerError(
            res.error || { message: 'Falha ao consultar lançamentos financeiros.', details: null }
          );
          return;
        }
        const net = res.data.netPaid;
        setLedgerNetPaid(net);
        const snap = computeOrderPaymentSnapshot(order, net);
        setValorPagoInput(snap.valorPago.toFixed(2));
        setStatusPagamento(snap.statusPagamento);
      })
      .catch((err) => {
        if (!active) return;
        setLedgerError(extractSupabaseError(err));
      })
      .finally(() => {
        if (active) setLedgerLoading(false);
      });

    return () => {
      active = false;
    };
  }, [order, allowPaymentControl]);

  const parsedCost = useMemo(() => {
    const num = Number(String(custoEntregaInput).replace(',', '.'));
    return Number.isFinite(num) && num > 0 ? Number(num.toFixed(2)) : 0;
  }, [custoEntregaInput]);

  const parsedValorPago = useMemo(() => {
    const raw = String(valorPagoInput).trim().replace(',', '.');
    if (raw === '') return 0;
    const num = Number(raw);
    return Number.isFinite(num) ? roundMoney2(num) : NaN;
  }, [valorPagoInput]);

  if (!order) return null;

  const isBusy = saving || paymentSaving;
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

  const currentPaySnap = computeOrderPaymentSnapshot(order, ledgerNetPaid);
  const safeEditedPago = Number.isFinite(parsedValorPago) && parsedValorPago >= 0
    ? parsedValorPago
    : currentPaySnap.valorPago;
  const previewSaldoPendente = calcSaldoPendente(currentPaySnap.valorTotal, safeEditedPago);
  const ledgerBasePaid = ledgerNetPaid ?? currentPaySnap.valorPago;
  const estimatedDeltaCaixa = roundMoney2(safeEditedPago - ledgerBasePaid);

  const paymentChanged =
    formaPagamento !== currentPaySnap.formaPagamento ||
    statusPagamento !== currentPaySnap.statusPagamento ||
    Math.abs(safeEditedPago - currentPaySnap.valorPago) > 0.009 ||
    currentPaySnap.isLegacyFaturado;

  const fiadoNeedsExplicitConfirm =
    formaPagamento === 'fiado' && !currentPaySnap.isReseller;

  const handleSelectMode = (mode: DeliveryOwnerType) => {
    setTipoEntregador(mode);
    if (mode === 'proprio') {
      setSelectedDriverId('');
      setCustoEntregaInput('');
    } else if (parsedCost === 0 && (Number(order.custo_entrega) || 0) > 0) {
      setCustoEntregaInput(Number(order.custo_entrega).toFixed(2));
    }
  };

  const handleQuickFullPayment = () => {
    setLocalValidationError(null);
    setConfirmingPaymentSave(false);
    setStatusPagamento('pago');
    setValorPagoInput(currentPaySnap.valorTotal.toFixed(2));
    if (formaPagamento === 'nao_informado' || formaPagamento === 'fiado') {
      setFormaPagamento('pix');
    }
  };

  const handleQuickPartialPayment = () => {
    setLocalValidationError(null);
    setConfirmingPaymentSave(false);
    setStatusPagamento('parcial');
    if (safeEditedPago >= currentPaySnap.valorTotal - 0.009) {
      setValorPagoInput('');
    }
    window.setTimeout(() => {
      valorPagoInputRef.current?.focus();
    }, 30);
  };

  const handleQuickSanitizeLegacy = () => {
    setLocalValidationError(null);
    setConfirmingPaymentSave(false);
    const paid = ledgerNetPaid ?? currentPaySnap.valorPago;
    if (paid >= currentPaySnap.valorTotal - 0.009 && currentPaySnap.valorTotal > 0) {
      setStatusPagamento('pago');
      setValorPagoInput(currentPaySnap.valorTotal.toFixed(2));
    } else if (paid > 0.009) {
      setStatusPagamento('parcial');
      setValorPagoInput(paid.toFixed(2));
    } else if (formaPagamento === 'fiado') {
      setStatusPagamento('fiado');
      setValorPagoInput('0.00');
    } else {
      setStatusPagamento('pendente');
      setValorPagoInput('0.00');
    }
    if (!motivoAjuste.trim()) {
      setMotivoAjuste(
        currentPaySnap.isLegacyFaturado
          ? 'Saneamento de registro legado faturado'
          : 'Correção de inconsistência de pagamento'
      );
    }
  };

  const handleStatusSelect = (next: EditablePaymentStatus) => {
    setLocalValidationError(null);
    setConfirmingPaymentSave(false);
    setStatusPagamento(next);
    if (next === 'pago') {
      setValorPagoInput(currentPaySnap.valorTotal.toFixed(2));
    } else if (next === 'estornado') {
      setValorPagoInput('0.00');
    } else if (next === 'fiado') {
      setFormaPagamento('fiado');
      if (safeEditedPago >= currentPaySnap.valorTotal - 0.009) {
        setValorPagoInput('0.00');
      }
    }
  };

  const handleRequestPaymentConfirm = () => {
    setLocalValidationError(null);
    if (!Number.isFinite(parsedValorPago) || parsedValorPago < 0) {
      setLocalValidationError('Informe um valor pago válido (maior ou igual a R$ 0,00).');
      return;
    }
    if (parsedValorPago > currentPaySnap.valorTotal + 0.009) {
      setLocalValidationError(
        `O valor pago (${formatBRL(parsedValorPago)}) não pode ultrapassar o valor total do pedido (${formatBRL(
          currentPaySnap.valorTotal
        )}).`
      );
      return;
    }
    if (fiadoNeedsExplicitConfirm && !confirmFiadoNonReseller) {
      setLocalValidationError(
        'Confirme explicitamente antes de definir Fiado para um cliente não-revenda.'
      );
      return;
    }
    setConfirmingPaymentSave(true);
  };

  const handleExecutePaymentSave = async () => {
    if (!onSavePaymentAdjustment || isBusy) return;
    setLocalValidationError(null);
    const ok = await onSavePaymentAdjustment(order, {
      formaPagamento,
      statusPagamento,
      valorPago: safeEditedPago,
      motivo: motivoAjuste.trim(),
      confirmarFiadoNaoRevenda: confirmFiadoNonReseller,
    });
    if (ok) {
      setConfirmingPaymentSave(false);
    }
  };

  return (
    <ModalShell
      open={Boolean(order)}
      onClose={() => {
        if (!isBusy) onClose();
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
        {/* SEÇÃO GLOBAL DE PAGAMENTO & CONCILIAÇÃO */}
        {allowPaymentControl && onSavePaymentAdjustment && (
          <section className="p-3.5 rounded-2xl bg-surface-2 border border-border space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <CreditCard className="w-4 h-4 text-primary shrink-0" />
                <h3 className="text-xs font-extrabold text-ink uppercase tracking-wide">
                  Pagamento e Conciliação
                </h3>
              </div>
              <span
                className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${getPaymentStatusBadgeClass(
                  currentPaySnap.effectiveStatusPagamento
                )}`}
              >
                {formatPaymentStatusLabel(currentPaySnap.effectiveStatusPagamento)}
              </span>
            </div>

            <SupabaseErrorAlert
              error={paymentError || ledgerError}
              onDismiss={() => {
                onDismissPaymentError?.();
                setLedgerError(null);
              }}
            />

            {/* KPIs somente leitura calculados */}
            <div className="grid grid-cols-3 gap-2">
              <div className="p-2.5 rounded-xl bg-surface border border-border text-center min-w-0">
                <span className="block text-[10px] font-semibold text-muted">
                  Valor Total
                </span>
                <strong className="font-mono-num text-xs sm:text-sm font-extrabold text-ink block truncate">
                  {formatBRL(currentPaySnap.valorTotal)}
                </strong>
              </div>
              <div className="p-2.5 rounded-xl bg-surface border border-border text-center min-w-0">
                <span className="block text-[10px] font-semibold text-muted">
                  Valor Pago
                </span>
                <strong className="font-mono-num text-xs sm:text-sm font-extrabold text-emerald-600 dark:text-emerald-400 block truncate">
                  {ledgerLoading ? '...' : formatBRL(safeEditedPago)}
                </strong>
              </div>
              <div className="p-2.5 rounded-xl bg-surface border border-border text-center min-w-0">
                <span className="block text-[10px] font-semibold text-muted">
                  Saldo Pendente
                </span>
                <strong
                  className={`font-mono-num text-xs sm:text-sm font-extrabold block truncate ${
                    previewSaldoPendente > 0.009
                      ? 'text-amber-600 dark:text-amber-400'
                      : 'text-emerald-600 dark:text-emerald-400'
                  }`}
                >
                  {ledgerLoading ? '...' : formatBRL(previewSaldoPendente)}
                </strong>
              </div>
            </div>

            {/* Alerta de registro legado "faturado" ou divergente */}
            {currentPaySnap.isInconsistent && (
              <div className="p-3 rounded-xl bg-orange-50/90 dark:bg-orange-950/35 border border-orange-300 dark:border-orange-700/60 space-y-2">
                <div className="flex items-start gap-2 text-xs text-orange-950 dark:text-orange-200">
                  <AlertTriangle className="w-4 h-4 text-orange-600 shrink-0 mt-0.5" />
                  <div className="space-y-0.5">
                    <p className="font-bold">
                      {currentPaySnap.isLegacyFaturado
                        ? 'Registro legado com status "faturado"'
                        : 'Divergência entre status de pagamento e valor pago'}
                    </p>
                    <p className="text-[11px] opacity-90">
                      Conciliado no caixa: <strong>{formatBRL(ledgerBasePaid)}</strong> · Status atual:{' '}
                      <strong>{currentPaySnap.rawStatusPagamento || 'vazio'}</strong>. Corrija com registro de auditoria.
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={handleQuickSanitizeLegacy}
                  className="h-8 px-3 rounded-lg bg-orange-600 hover:bg-orange-700 text-white text-[11px] font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  Sanear / alinhar valores
                </button>
              </div>
            )}

            {/* Ações rápidas */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <button
                type="button"
                disabled={isBusy}
                onClick={handleQuickFullPayment}
                className="min-h-[38px] px-3 rounded-xl border border-emerald-500/40 bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-800 dark:text-emerald-200 text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                Registrar pagamento total
              </button>
              <button
                type="button"
                disabled={isBusy}
                onClick={handleQuickPartialPayment}
                className="min-h-[38px] px-3 rounded-xl border border-blue-500/40 bg-blue-500/10 hover:bg-blue-500/20 text-blue-800 dark:text-blue-200 text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                <Wallet className="w-3.5 h-3.5 shrink-0" />
                Registrar pagamento parcial
              </button>
            </div>

            {/* Controles editáveis */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div className="space-y-1">
                <label
                  htmlFor="adjust-forma-pagamento"
                  className="block text-[11px] font-bold text-muted"
                >
                  Forma de pagamento
                </label>
                <select
                  id="adjust-forma-pagamento"
                  disabled={isBusy}
                  value={formaPagamento}
                  onChange={(e) => {
                    setConfirmingPaymentSave(false);
                    setLocalValidationError(null);
                    setFormaPagamento(e.target.value as EditablePaymentMethod);
                  }}
                  className="w-full min-h-[42px] px-3 rounded-xl bg-surface border border-border text-sm font-semibold text-ink outline-none focus:border-primary cursor-pointer"
                >
                  {EDITABLE_PAYMENT_METHODS.map((pm) => (
                    <option key={pm.id} value={pm.id}>
                      {pm.label}
                    </option>
                  ))}
                </select>
              </div>

              <div className="space-y-1">
                <label
                  htmlFor="adjust-status-pagamento"
                  className="block text-[11px] font-bold text-muted"
                >
                  Status do pagamento
                </label>
                <select
                  id="adjust-status-pagamento"
                  disabled={isBusy}
                  value={statusPagamento}
                  onChange={(e) =>
                    handleStatusSelect(e.target.value as EditablePaymentStatus)
                  }
                  className="w-full min-h-[42px] px-3 rounded-xl bg-surface border border-border text-sm font-semibold text-ink outline-none focus:border-primary cursor-pointer"
                >
                  {EDITABLE_PAYMENT_STATUSES.map((st) => (
                    <option key={st.id} value={st.id}>
                      {st.label} — {st.description}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div className="space-y-1">
                <label
                  htmlFor="adjust-valor-pago"
                  className="block text-[11px] font-bold text-muted"
                >
                  Ajustar valor pago (R$)
                </label>
                <input
                  ref={valorPagoInputRef}
                  id="adjust-valor-pago"
                  type="number"
                  step="0.01"
                  min="0"
                  max={currentPaySnap.valorTotal || undefined}
                  inputMode="decimal"
                  disabled={isBusy || statusPagamento === 'estornado'}
                  value={valorPagoInput}
                  onChange={(e) => {
                    setConfirmingPaymentSave(false);
                    setLocalValidationError(null);
                    setValorPagoInput(e.target.value);
                  }}
                  placeholder="0.00"
                  className="w-full min-w-0 min-h-[42px] px-3 bg-surface border border-border rounded-xl text-sm font-mono-num font-bold text-ink outline-none focus:border-primary disabled:opacity-60"
                />
              </div>

              <div className="space-y-1">
                <label
                  htmlFor="adjust-motivo-pagamento"
                  className="block text-[11px] font-bold text-muted"
                >
                  Motivo / observação (auditoria)
                </label>
                <input
                  id="adjust-motivo-pagamento"
                  type="text"
                  disabled={isBusy}
                  value={motivoAjuste}
                  onChange={(e) => setMotivoAjuste(e.target.value)}
                  placeholder="Ex.: Pix recebido, correção legado..."
                  className="w-full min-w-0 min-h-[42px] px-3 bg-surface border border-border rounded-xl text-sm text-ink outline-none focus:border-primary"
                />
              </div>
            </div>

            {/* Trava de confirmação para Fiado em não-revenda */}
            {fiadoNeedsExplicitConfirm && (
              <label className="flex items-start gap-2.5 p-3 rounded-xl bg-amber-50/90 dark:bg-amber-950/35 border border-amber-300 dark:border-amber-700/60 text-xs text-amber-950 dark:text-amber-200 cursor-pointer">
                <input
                  type="checkbox"
                  checked={confirmFiadoNonReseller}
                  onChange={(e) => {
                    setConfirmingPaymentSave(false);
                    setLocalValidationError(null);
                    setConfirmFiadoNonReseller(e.target.checked);
                  }}
                  className="mt-0.5 accent-amber-600"
                />
                <span>
                  <strong className="inline-flex items-center gap-1">
                    <ShieldAlert className="w-3.5 h-3.5 text-amber-600" />
                    Atenção: cliente não está marcado como Revenda.
                  </strong>{' '}
                  Confirmo registrar como <strong>Fiado</strong> sem misturar indevidamente com a carteira de revenda.
                </span>
              </label>
            )}

            {localValidationError && (
              <div className="p-2.5 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800/60 text-xs font-semibold text-rose-700 dark:text-rose-300">
                {localValidationError}
              </div>
            )}

            {/* Passo de confirmação explícita antes de persistir */}
            {confirmingPaymentSave ? (
              <div className="p-3 rounded-xl bg-primary-soft/60 border border-primary/35 space-y-2.5">
                <p className="text-xs font-extrabold text-ink">
                  Confirmar ajuste de pagamento e conciliação financeira?
                </p>
                <div className="text-[11px] text-ink/90 space-y-0.5 font-mono-num">
                  <p>
                    Forma: <strong>{currentPaySnap.formaPagamento}</strong> →{' '}
                    <strong>{formaPagamento}</strong>
                  </p>
                  <p>
                    Status: <strong>{currentPaySnap.rawStatusPagamento || 'pendente'}</strong> →{' '}
                    <strong>{statusPagamento}</strong>
                  </p>
                  <p>
                    Pago: <strong>{formatBRL(currentPaySnap.valorPago)}</strong> →{' '}
                    <strong>{formatBRL(safeEditedPago)}</strong> (Saldo:{' '}
                    <strong>{formatBRL(previewSaldoPendente)}</strong>)
                  </p>
                  <p>
                    Reflexo no caixa (idempotente):{' '}
                    <strong>
                      {Math.abs(estimatedDeltaCaixa) <= 0.009
                        ? 'Sem novo lançamento'
                        : estimatedDeltaCaixa > 0
                          ? `+${formatBRL(estimatedDeltaCaixa)} (entrada)`
                          : `-${formatBRL(Math.abs(estimatedDeltaCaixa))} (estorno compensatório)`}
                    </strong>
                  </p>
                </div>
                <div className="flex gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={isBusy}
                    onClick={() => setConfirmingPaymentSave(false)}
                    className="flex-1"
                  >
                    Voltar
                  </Button>
                  <Button
                    type="button"
                    variant="gradient"
                    size="sm"
                    loading={paymentSaving}
                    disabled={isBusy}
                    onClick={() => void handleExecutePaymentSave()}
                    className="flex-[2]"
                  >
                    {paymentSaving ? 'Salvando ajuste...' : 'Confirmar e Persistir'}
                  </Button>
                </div>
              </div>
            ) : (
              <Button
                type="button"
                variant="gradient"
                size="md"
                disabled={!paymentChanged || isBusy}
                onClick={handleRequestPaymentConfirm}
                className="w-full min-h-[42px]"
              >
                {paymentChanged
                  ? 'Revisar e Salvar Pagamento'
                  : 'Pagamento Atual Conciliado'}
              </Button>
            )}
          </section>
        )}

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
                disabled={isBusy}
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
                disabled={isBusy}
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
                    disabled={isBusy}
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
                      disabled={isBusy}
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
              disabled={!deliveryChanged || isBusy}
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
                    disabled={isBusy || isCurrent}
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
              disabled={isBusy}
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
              disabled={isBusy}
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
              disabled={isBusy}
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
              disabled={isBusy}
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
