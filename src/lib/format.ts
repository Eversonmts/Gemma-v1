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

export const COMMON_CITIES = [
  'Pinhais',
  'Curitiba',
  'Colombo',
  'São José dos Pinhais',
  'Piraquara',
  'Quatro Barras',
  'Araucária',
  'Fazenda Rio Grande',
] as const;

export interface AddressParts {
  endereco?: string | null;
  numero?: string | null;
  bairro?: string | null;
  cidade?: string | null;
}

export interface OrderAddressLike {
  cliente_endereco?: string | null;
  cliente_numero?: string | null;
  cliente_bairro?: string | null;
  cliente_cidade?: string | null;
  clientes?: AddressParts | null;
}

export function getOrderAddressParts(order: OrderAddressLike | null | undefined): {
  endereco: string;
  numero: string;
  bairro: string;
  cidade: string;
} {
  if (!order) {
    return { endereco: '', numero: '', bairro: '', cidade: '' };
  }
  const endereco = String(order.cliente_endereco ?? order.clientes?.endereco ?? '').trim();
  const numero = String(order.cliente_numero ?? order.clientes?.numero ?? '').trim();
  const bairro = String(order.cliente_bairro ?? order.clientes?.bairro ?? '').trim();
  const cidade = String(order.cliente_cidade ?? order.clientes?.cidade ?? '').trim();
  return { endereco, numero, bairro, cidade };
}

function formatStreetAndNumber(endereco: string, numero: string): string {
  if (!endereco && !numero) return '';
  if (endereco && !numero) return endereco;
  if (!endereco && numero) return `Nº ${numero}`;
  // Avoid duplicating number if user already ended street with it
  const escapedNum = numero.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  if (new RegExp(`(,\\s*|\\s+n[º°]?\\s*|\\s+)${escapedNum}$`, 'i').test(endereco)) {
    return endereco;
  }
  return `${endereco}, ${numero}`;
}

/**
 * Formats client address for Clientes list: "Rua, Número — Bairro • Cidade"
 */
export function formatClientAddress(parts: AddressParts | null | undefined): string {
  if (!parts) return '';
  const rua = String(parts.endereco || '').trim();
  const numero = String(parts.numero || '').trim();
  const bairro = String(parts.bairro || '').trim();
  const cidade = String(parts.cidade || '').trim();

  const streetPart = formatStreetAndNumber(rua, numero);
  const regionPart = [bairro, cidade].filter(Boolean).join(' • ');

  if (streetPart && regionPart) return `${streetPart} — ${regionPart}`;
  return streetPart || regionPart;
}

/**
 * Formats order address with macro location first: "Cidade • Bairro" + "Rua, Número"
 */
export function formatOrderMacroAddress(parts: AddressParts | null | undefined): {
  macro: string;
  street: string;
  full: string;
  hasAddress: boolean;
} {
  if (!parts) {
    return { macro: '', street: '', full: '', hasAddress: false };
  }
  const rua = String(parts.endereco || '').trim();
  const numero = String(parts.numero || '').trim();
  const bairro = String(parts.bairro || '').trim();
  const cidade = String(parts.cidade || '').trim();

  const macro = [cidade, bairro].filter(Boolean).join(' • ');
  const street = formatStreetAndNumber(rua, numero);
  const full = macro && street ? `${macro} — ${street}` : macro || street;

  return {
    macro,
    street,
    full,
    hasAddress: Boolean(full),
  };
}

/**
 * Builds full comma-separated address string for WhatsApp, Google Maps and Waze.
 */
export function formatFullAddressForMaps(parts: AddressParts | null | undefined): string {
  if (!parts) return '';
  const rua = String(parts.endereco || '').trim();
  const numero = String(parts.numero || '').trim();
  const bairro = String(parts.bairro || '').trim();
  const cidade = String(parts.cidade || '').trim();

  const street = formatStreetAndNumber(rua, numero);
  return [street, bairro, cidade].filter(Boolean).join(', ').trim();
}

export function buildMapsUrl(
  endereco?: string | null,
  bairro?: string | null,
  numero?: string | null,
  cidade?: string | null
): string | null {
  const parts = formatFullAddressForMaps({ endereco, numero, bairro, cidade });
  if (!parts) return null;
  return `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(parts)}`;
}

export function buildWazeUrl(
  endereco?: string | null,
  bairro?: string | null,
  numero?: string | null,
  cidade?: string | null
): string | null {
  const parts = formatFullAddressForMaps({ endereco, numero, bairro, cidade });
  if (!parts) return null;
  return `https://waze.com/ul?q=${encodeURIComponent(parts)}&navigate=yes`;
}

export const NO_CITY_LABEL = 'Sem Cidade';
export const NO_BAIRRO_LABEL = 'Sem Bairro';

export function compareOrdersByCityAndBairro(
  a: OrderAddressLike & { ordem_entrega?: number | null; created_at?: string | null },
  b: OrderAddressLike & { ordem_entrega?: number | null; created_at?: string | null }
): number {
  const pa = getOrderAddressParts(a);
  const pb = getOrderAddressParts(b);

  const cityA = pa.cidade;
  const cityB = pb.cidade;
  if (Boolean(cityA) !== Boolean(cityB)) {
    return cityA ? -1 : 1; // Sem Cidade always last
  }
  if (cityA && cityB) {
    const cityCmp = cityA.localeCompare(cityB, 'pt-BR', { sensitivity: 'base' });
    if (cityCmp !== 0) return cityCmp;
  }

  const bairroA = pa.bairro;
  const bairroB = pb.bairro;
  if (Boolean(bairroA) !== Boolean(bairroB)) {
    return bairroA ? -1 : 1; // Sem Bairro always last inside city
  }
  if (bairroA && bairroB) {
    const bairroCmp = bairroA.localeCompare(bairroB, 'pt-BR', { sensitivity: 'base' });
    if (bairroCmp !== 0) return bairroCmp;
  }

  const oa = a.ordem_entrega ?? Number.MAX_SAFE_INTEGER;
  const ob = b.ordem_entrega ?? Number.MAX_SAFE_INTEGER;
  if (oa !== ob) return oa - ob;
  return (a.created_at || '').localeCompare(b.created_at || '');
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
