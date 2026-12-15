import { Produto } from '../types/gema';

export function formatBRL(value: number | null | undefined): string {
  const num = Number(value) || 0;
  return num.toLocaleString('pt-BR', {
    style: 'currency',
    currency: 'BRL',
    minimumFractionDigits: 2,
  });
}

export function formatMoneyNumber(value: number | null | undefined): string {
  const num = Number(value) || 0;
  return num.toLocaleString('pt-BR', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

export function formatShortDate(dateStr: string | null | undefined): string {
  if (!dateStr) return '—';
  const clean = dateStr.slice(0, 10);
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(clean);
  if (match && dateStr.length === 10) {
    return `${match[3]}/${match[2]}/${match[1]}`;
  }
  const d = new Date(dateStr);
  if (Number.isNaN(d.getTime())) return dateStr;
  return d.toLocaleDateString('pt-BR');
}

export function formatScheduleLabel(dateStr: string | null | undefined): string {
  if (!dateStr) return 'Fila imediata (hoje)';
  return formatShortDate(dateStr);
}

export function isFutureScheduledDate(dateStr: string | null | undefined): boolean {
  if (!dateStr) return false;
  return dateStr.slice(0, 10) > todayISO();
}

export function formatScheduledShortBadge(dateStr: string | null | undefined): string | null {
  if (!dateStr) return null;
  const clean = dateStr.slice(0, 10);
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(clean);
  if (!match) return `Agendado: ${formatShortDate(dateStr)}`;
  return `Agendado: ${match[3]}/${match[2]}`;
}

export function todayISO(): string {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function shiftISO(dateISO: string, deltaDays: number): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateISO);
  const base = match
    ? new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]))
    : new Date();
  base.setDate(base.getDate() + deltaDays);
  const y = base.getFullYear();
  const m = String(base.getMonth() + 1).padStart(2, '0');
  const day = String(base.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function getPeriodRange(period: 'hoje' | 'semana' | 'mes'): { start: string; end: string } {
  const now = new Date();
  const toISO = (d: Date) => {
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  };

  const end = toISO(now);

  if (period === 'hoje') {
    return { start: end, end };
  }

  if (period === 'semana') {
    const d = new Date(now);
    const dayOfWeek = d.getDay();
    const diffToMonday = dayOfWeek === 0 ? 6 : dayOfWeek - 1;
    d.setDate(d.getDate() - diffToMonday);
    return { start: toISO(d), end };
  }

  const firstOfMonth = new Date(now.getFullYear(), now.getMonth(), 1);
  return { start: toISO(firstOfMonth), end };
}

export function cleanPhoneDigits(phone: string | null | undefined): string {
  if (!phone) return '';
  return phone.replace(/\D/g, '');
}

export function phonesMatch(a: string | null | undefined, b: string | null | undefined): boolean {
  const da = cleanPhoneDigits(a);
  const db = cleanPhoneDigits(b);
  if (!da || !db) return false;
  if (da === db) return true;
  const strip55 = (s: string) => (s.startsWith('55') && s.length >= 12 ? s.slice(2) : s);
  return strip55(da) === strip55(db);
}

export function buildWhatsAppUrl(phone: string | null | undefined, message?: string): string | null {
  const digits = cleanPhoneDigits(phone);
  if (!digits) return null;
  const full = digits.startsWith('55') && digits.length >= 12 ? digits : `55${digits}`;
  const query = message ? `?text=${encodeURIComponent(message)}` : '';
  return `https://wa.me/${full}${query}`;
}

export function buildOrderConfirmedWhatsAppUrl(params: {
  telefone: string | null | undefined;
  clienteNome: string;
  itensLista: string;
  enderecoCompleto: string;
  valorTotal: number;
  formaPagamentoLabel: string;
  dataEntrega: string | null | undefined;
}): string | null {
  const scheduleText = params.dataEntrega
    ? formatShortDate(params.dataEntrega)
    : 'Fila imediata (hoje)';
  const text = [
    `Olá ${params.clienteNome}! Seu pedido foi confirmado ✅`,
    `*Itens:* ${params.itensLista}`,
    `*Endereço:* ${params.enderecoCompleto || 'A combinar'}`,
    `*Total:* R$ ${formatMoneyNumber(params.valorTotal)} (${params.formaPagamentoLabel})`,
    `*Previsão de entrega:* ${scheduleText}`,
  ].join('\n');
  return buildWhatsAppUrl(params.telefone, text);
}

export function buildOrderInRouteWhatsAppUrl(params: {
  telefone: string | null | undefined;
  clienteNome: string;
  enderecoCompleto: string;
  valorTotal: number;
  formaPagamentoLabel: string;
}): string | null {
  const text = [
    `Olá ${params.clienteNome}! Seu pedido acabou de sair para entrega 🚚💨`,
    `*Endereço:* ${params.enderecoCompleto || 'A combinar'}`,
    `*Valor a pagar:* R$ ${formatMoneyNumber(params.valorTotal)} (${params.formaPagamentoLabel})`,
  ].join('\n');
  return buildWhatsAppUrl(params.telefone, text);
}

export function buildMapsUrl(endereco?: string | null, bairro?: string | null): string | null {
  const parts = [endereco, bairro].filter(Boolean).join(', ').trim();
  if (!parts) return null;
  return `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(parts)}`;
}

/**
 * Returns the virtual stock for a Kit (Math.floor(rootStock / qtyPerKit))
 * or physical estoque_atual for a Root product.
 */
export function getProductAvailableStock(product: Produto, allProducts: Produto[]): number {
  const isKit = product.tipo_produto === 'kit' && Boolean(product.produto_raiz_id);
  if (!isKit) {
    return Math.max(0, Number(product.estoque_atual) || 0);
  }
  const root = allProducts.find((p) => p.id === product.produto_raiz_id);
  if (!root) return 0;
  const qtyPerKit = Math.max(1, Number(product.quantidade_por_kit) || 1);
  return Math.floor(Math.max(0, Number(root.estoque_atual) || 0) / qtyPerKit);
}

/**
 * Resolves the root product ID and units per sold item for any product (root or kit).
 */
export function resolveRootProductSpec(
  product: Produto | undefined,
  allProducts: Produto[]
): { rootId: string; rootProduct: Produto; multiplier: number } | null {
  if (!product) return null;
  if (product.tipo_produto === 'kit' && product.produto_raiz_id) {
    const root = allProducts.find((p) => p.id === product.produto_raiz_id);
    if (!root) return null;
    return {
      rootId: root.id,
      rootProduct: root,
      multiplier: Math.max(1, Number(product.quantidade_por_kit) || 1),
    };
  }
  return {
    rootId: product.id,
    rootProduct: product,
    multiplier: 1,
  };
}
