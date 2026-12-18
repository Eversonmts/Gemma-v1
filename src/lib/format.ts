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

export function getHojeLocalISO(): string {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function getOntemLocalISO(): string {
  return shiftISO(getHojeLocalISO(), -1);
}

export function extractLocalISODate(raw: string | null | undefined): string {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    return trimmed;
  }
  const d = new Date(trimmed);
  if (!Number.isNaN(d.getTime())) {
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  }
  const prefixMatch = /^(\d{4}-\d{2}-\d{2})/.exec(trimmed);
  return prefixMatch ? prefixMatch[1] : '';
}

export function formatarDataBR(dataStr: string | null | undefined): string {
  if (!dataStr) return '—';
  const trimmed = String(dataStr).trim();
  if (!trimmed) return '—';
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    const [ano, mes, dia] = trimmed.split('-');
    return `${dia}/${mes}/${ano}`;
  }
  const d = new Date(trimmed);
  if (Number.isNaN(d.getTime())) {
    const prefixMatch = /^(\d{4})-(\d{2})-(\d{2})/.exec(trimmed);
    if (prefixMatch) {
      return `${prefixMatch[3]}/${prefixMatch[2]}/${prefixMatch[1]}`;
    }
    return trimmed;
  }
  const dia = String(d.getDate()).padStart(2, '0');
  const mes = String(d.getMonth() + 1).padStart(2, '0');
  const ano = d.getFullYear();
  return `${dia}/${mes}/${ano}`;
}

export function getOrderEffectiveDateISO(order: {
  status?: string | null;
  data_entrega?: string | null;
  entregue_em?: string | null;
  updated_at?: string | null;
  created_at?: string | null;
}): string {
  if (order.status === 'entregue') {
    return (
      extractLocalISODate(order.data_entrega) ||
      extractLocalISODate(order.entregue_em) ||
      extractLocalISODate(order.updated_at) ||
      extractLocalISODate(order.created_at) ||
      getHojeLocalISO()
    );
  }
  return (
    extractLocalISODate(order.data_entrega) ||
    extractLocalISODate(order.created_at) ||
    getHojeLocalISO()
  );
}

export function formatShortDate(dateStr: string | null | undefined): string {
  return formatarDataBR(dateStr);
}

export function formatScheduleLabel(dateStr: string | null | undefined): string {
  if (!dateStr) return 'Fila imediata (hoje)';
  return formatarDataBR(dateStr);
}

export function isFutureScheduledDate(dateStr: string | null | undefined): boolean {
  const iso = extractLocalISODate(dateStr);
  if (!iso) return false;
  return iso > getHojeLocalISO();
}

export function formatScheduledShortBadge(dateStr: string | null | undefined): string | null {
  if (!dateStr) return null;
  const clean = extractLocalISODate(dateStr);
  if (/^\d{4}-\d{2}-\d{2}$/.test(clean)) {
    const [, mes, dia] = clean.split('-');
    return `Agendado: ${dia}/${mes}`;
  }
  return `Agendado: ${formatarDataBR(dateStr)}`;
}

export function todayISO(): string {
  return getHojeLocalISO();
}

export function shiftISO(dateISO: string, deltaDays: number): string {
  const clean = extractLocalISODate(dateISO);
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(clean);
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

export function buildWazeUrl(endereco?: string | null, bairro?: string | null): string | null {
  const parts = [endereco, bairro].filter(Boolean).join(', ').trim();
  if (!parts) return null;
  return `https://waze.com/ul?q=${encodeURIComponent(parts)}&navigate=yes`;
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
