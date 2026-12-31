import { PaymentMethod, PaymentStatus, Pedido } from '../types/gema';

export type EditablePaymentMethod =
  | 'pix'
  | 'dinheiro'
  | 'cartao'
  | 'fiado'
  | 'nao_informado';

export type EditablePaymentStatus =
  | 'pendente'
  | 'parcial'
  | 'pago'
  | 'fiado'
  | 'estornado';

export const EDITABLE_PAYMENT_METHODS: Array<{
  id: EditablePaymentMethod;
  label: string;
}> = [
  { id: 'pix', label: 'Pix' },
  { id: 'dinheiro', label: 'Dinheiro' },
  { id: 'cartao', label: 'Cartão' },
  { id: 'fiado', label: 'Fiado' },
  { id: 'nao_informado', label: 'Não informado' },
];

export const EDITABLE_PAYMENT_STATUSES: Array<{
  id: EditablePaymentStatus;
  label: string;
  description: string;
}> = [
  { id: 'pendente', label: 'Pendente', description: 'Aguardando pagamento' },
  { id: 'parcial', label: 'Parcial', description: 'Parte recebida' },
  { id: 'pago', label: 'Pago', description: 'Quitado integralmente' },
  { id: 'fiado', label: 'Fiado', description: 'A prazo / carteira' },
  { id: 'estornado', label: 'Estornado', description: 'Pagamento revertido' },
];

export function roundMoney2(value: number): number {
  const n = Number(value);
  if (!Number.isFinite(n)) return 0;
  return Number(n.toFixed(2));
}

export function calcSaldoPendente(valorTotal: number, valorPago: number): number {
  const total = Math.max(0, roundMoney2(valorTotal));
  const pago = Math.max(0, roundMoney2(valorPago));
  return Math.max(0, roundMoney2(total - pago));
}

export function normalizeEditablePaymentMethod(
  raw?: PaymentMethod | string | null
): EditablePaymentMethod {
  const val = String(raw || '').trim().toLowerCase();
  if (val === 'pix') return 'pix';
  if (val === 'dinheiro') return 'dinheiro';
  if (val.startsWith('cartao') || val === 'credito' || val === 'debito') return 'cartao';
  if (val === 'fiado') return 'fiado';
  return 'nao_informado';
}

export function normalizeEditablePaymentStatus(
  raw?: PaymentStatus | string | null,
  formaPagamento?: PaymentMethod | string | null
): EditablePaymentStatus {
  const val = String(raw || '').trim().toLowerCase();
  if (val === 'pago') return 'pago';
  if (val === 'parcial') return 'parcial';
  if (val === 'fiado') return 'fiado';
  if (val === 'estornado') return 'estornado';
  if (val === 'pendente' || val === 'aguardando' || val === 'faturado') {
    return String(formaPagamento || '').trim().toLowerCase() === 'fiado'
      ? 'fiado'
      : 'pendente';
  }
  if (val === 'cancelado') return 'estornado';
  return String(formaPagamento || '').trim().toLowerCase() === 'fiado'
    ? 'fiado'
    : 'pendente';
}

/**
 * Status real para exibição em badges — NUNCA contraditório com valor_pago/saldo.
 * Ex.: nunca retorna 'pago' quando valor_pago = 0 (para valor_total > 0) ou quando há saldo pendente.
 */
export function resolveEffectivePaymentStatus(
  rawStatus: string | null | undefined,
  valorTotal: number,
  valorPago: number
): string {
  const s = String(rawStatus || '').trim().toLowerCase();
  const total = Math.max(0, roundMoney2(valorTotal));
  const pago = Math.max(0, roundMoney2(valorPago));

  if (s === 'estornado' || s === 'cancelado') return s;
  if (s === 'faturado') return 'faturado';
  if (s === 'fiado') return 'fiado';

  if (total > 0) {
    if (pago <= 0.009) return 'pendente';
    if (pago + 0.009 < total) return 'parcial';
    return 'pago';
  }

  return s || 'pendente';
}

export interface OrderPaymentSnapshot {
  valorTotal: number;
  valorPago: number;
  saldoPendente: number;
  formaPagamento: EditablePaymentMethod;
  statusPagamento: EditablePaymentStatus;
  effectiveStatusPagamento: string;
  rawStatusPagamento: string;
  isLegacyFaturado: boolean;
  isInconsistent: boolean;
  isReseller: boolean;
  isFiado: boolean;
}

export function computeOrderPaymentSnapshot(
  order: Pick<
    Pedido,
    | 'valor_total'
    | 'valor_pago'
    | 'forma_pagamento'
    | 'status_pagamento'
    | 'status'
    | 'clientes'
  >,
  ledgerNetPaid?: number | null
): OrderPaymentSnapshot {
  const valorTotal = Math.max(0, roundMoney2(Number(order.valor_total) || 0));
  const rawStatusPagamento = String(order.status_pagamento || '')
    .trim()
    .toLowerCase();
  const formaPagamento = normalizeEditablePaymentMethod(order.forma_pagamento);
  const statusPagamento = normalizeEditablePaymentStatus(
    order.status_pagamento,
    order.forma_pagamento
  );

  const hasExplicitValorPago =
    order.valor_pago !== null &&
    order.valor_pago !== undefined &&
    Number.isFinite(Number(order.valor_pago));

  const valorPago =
    ledgerNetPaid !== null && ledgerNetPaid !== undefined && Number.isFinite(ledgerNetPaid)
      ? Math.max(0, roundMoney2(ledgerNetPaid))
      : hasExplicitValorPago
        ? Math.max(0, roundMoney2(Number(order.valor_pago)))
        : rawStatusPagamento === 'pago'
          ? valorTotal
          : 0;

  const saldoPendente = calcSaldoPendente(valorTotal, valorPago);
  const effectiveStatusPagamento = resolveEffectivePaymentStatus(
    rawStatusPagamento,
    valorTotal,
    valorPago
  );
  const isLegacyFaturado = rawStatusPagamento === 'faturado';
  const isReseller = order.clientes?.tipo_cliente === 'revenda';
  const isFiado = formaPagamento === 'fiado' || statusPagamento === 'fiado';

  const paidButZero =
    rawStatusPagamento === 'pago' && valorTotal > 0 && valorPago + 0.009 < valorTotal;
  const pendingButPaidFull =
    (rawStatusPagamento === 'pendente' || rawStatusPagamento === 'aguardando') &&
    valorTotal > 0 &&
    valorPago + 0.009 >= valorTotal;
  const partialButUnmatched =
    rawStatusPagamento === 'parcial' &&
    (valorPago <= 0.009 || (valorTotal > 0 && valorPago + 0.009 >= valorTotal));
  const cancelledOrRefundedButPaid =
    (order.status === 'cancelado' || rawStatusPagamento === 'estornado') &&
    (rawStatusPagamento === 'pago' || valorPago > 0.009);

  const isInconsistent =
    isLegacyFaturado ||
    paidButZero ||
    pendingButPaidFull ||
    partialButUnmatched ||
    cancelledOrRefundedButPaid;

  return {
    valorTotal,
    valorPago,
    saldoPendente,
    formaPagamento,
    statusPagamento,
    effectiveStatusPagamento,
    rawStatusPagamento,
    isLegacyFaturado,
    isInconsistent,
    isReseller,
    isFiado,
  };
}

export function formatPaymentStatusLabel(raw?: string | null): string {
  const s = String(raw || '').trim().toLowerCase();
  switch (s) {
    case 'pago':
      return 'Pago';
    case 'parcial':
      return 'Parcial';
    case 'fiado':
      return 'Fiado';
    case 'estornado':
      return 'Estornado';
    case 'crediario':
      return 'Crediário';
    case 'cancelado':
      return 'Cancelado';
    case 'faturado':
      return 'Faturado (legado)';
    case 'aguardando':
    case 'pendente':
    default:
      return 'Pendente';
  }
}

export function getPaymentStatusBadgeClass(raw?: string | null): string {
  const s = String(raw || '').trim().toLowerCase();
  switch (s) {
    case 'pago':
      return 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/35';
    case 'parcial':
      return 'bg-blue-500/15 text-blue-700 dark:text-blue-300 border-blue-500/35';
    case 'fiado':
      return 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/35';
    case 'estornado':
    case 'cancelado':
      return 'bg-rose-500/15 text-rose-700 dark:text-rose-300 border-rose-500/35';
    case 'faturado':
      return 'bg-orange-500/15 text-orange-700 dark:text-orange-300 border-orange-500/40';
    default:
      return 'bg-surface-2 text-muted border-border';
  }
}

export function buildOrderPaymentIdempotencyKey(
  pedidoId: string,
  kind: 'entrega_auto_pago' | 'quitacao_total' | 'pagamento_parcial' | 'ajuste' | 'estorno',
  amount: number,
  suffix?: string | null
): string {
  const cents = Math.round(Math.max(0, Number(amount) || 0) * 100);
  const cleanSuffix = suffix ? `:${String(suffix).trim().replace(/[^a-zA-Z0-9_-]/g, '')}` : '';
  return `pedido:${pedidoId}:${kind}:${cents}${cleanSuffix}`;
}
