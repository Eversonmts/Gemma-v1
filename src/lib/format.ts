import { Produto } from '../types/gema';
import {
  formatDateToServerISO,
  getAgoraServidor,
  getHojeServidorISO,
  SERVER_TIME_TIMEZONE,
} from './serverTime';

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
  return getHojeServidorISO();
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
    return formatDateToServerISO(d);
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
  const iso = formatDateToServerISO(d);
  const [ano, mes, dia] = iso.split('-');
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

/**
 * Para pedidos ativos (pendente/em_rota/proxima), datas ausentes ou anteriores
 * à data oficial de hoje são exibidas como "Fila imediata (hoje)".
 */
export function formatActiveScheduleLabel(dateStr: string | null | undefined): string {
  const iso = extractLocalISODate(dateStr);
  if (!iso || iso < getHojeLocalISO()) return 'Fila imediata (hoje)';
  return formatarDataBR(iso);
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
  const clean = extractLocalISODate(dateISO) || getHojeServidorISO();
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(clean);
  const base = match
    ? new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]), 15, 0, 0))
    : getAgoraServidor();
  base.setUTCDate(base.getUTCDate() + deltaDays);
  return formatDateToServerISO(base);
}

export function getPeriodRange(period: 'hoje' | 'semana' | 'mes'): { start: string; end: string } {
  const end = getHojeServidorISO();

  if (period === 'hoje') {
    return { start: end, end };
  }

  const [yStr, mStr, dStr] = end.split('-');
  const y = Number(yStr);
  const m = Number(mStr);
  const d = Number(dStr);

  if (period === 'semana') {
    const weekday = new Intl.DateTimeFormat('en-US', {
      timeZone: SERVER_TIME_TIMEZONE,
      weekday: 'short',
    }).format(new Date(Date.UTC(y, m - 1, d, 15, 0, 0)));
    const map: Record<string, number> = {
      Mon: 0,
      Tue: 1,
      Wed: 2,
      Thu: 3,
      Fri: 4,
      Sat: 5,
      Sun: 6,
    };
    const diffToMonday = map[weekday] ?? 0;
    return { start: shiftISO(end, -diffToMonday), end };
  }

  return { start: `${yStr}-${mStr}-01`, end };
}

export function cleanPhoneDigits(phone: string | null | undefined): string {
  if (!phone) return '';
  return phone.replace(/\D/g, '');
}

/**
 * Normalização global de telefone brasileiro (Lojacq):
 * - Remove todos os caracteres não numéricos
 * - Se começar com "55" e tiver 12 ou 13 dígitos, remove o prefixo "55"
 * - Mantém DDD (2 dígitos) + número
 * - Se após o DDD houver 8 dígitos (total 10), adiciona automaticamente o "9" na frente
 */
export function normalizeBrazilianPhone(raw: string | null | undefined): string {
  let digits = cleanPhoneDigits(raw);
  if (!digits) return '';
  if ((digits.length === 12 || digits.length === 13) && digits.startsWith('55')) {
    digits = digits.slice(2);
  }
  if (digits.length === 10) {
    digits = `${digits.slice(0, 2)}9${digits.slice(2)}`;
  }
  if (digits.length > 11) {
    digits = digits.slice(0, 11);
  }
  return digits;
}

/**
 * Máscara visual progressiva (41) 99914-5829.
 * Remove DDI 55 se colado com 12/13 dígitos, sem injetar o "9" no meio da digitação.
 */
export function formatBrazilianPhoneMask(raw: string | null | undefined): string {
  let digits = cleanPhoneDigits(raw);
  if ((digits.length === 12 || digits.length === 13) && digits.startsWith('55')) {
    digits = digits.slice(2);
  }
  digits = digits.slice(0, 11);
  if (digits.length === 0) return '';
  if (digits.length <= 2) return `(${digits}`;
  if (digits.length <= 6) return `(${digits.slice(0, 2)}) ${digits.slice(2)}`;
  if (digits.length <= 10) {
    return `(${digits.slice(0, 2)}) ${digits.slice(2, 6)}-${digits.slice(6)}`;
  }
  return `(${digits.slice(0, 2)}) ${digits.slice(2, 7)}-${digits.slice(7, 11)}`;
}

/**
 * Normaliza (remove 55, adiciona 9 quando necessário) e formata como (41) 99914-5829.
 */
export function formatNormalizedBrazilianPhone(raw: string | null | undefined): string {
  const normalized = normalizeBrazilianPhone(raw);
  if (!normalized) return '';
  return formatBrazilianPhoneMask(normalized);
}

export function phonesMatch(a: string | null | undefined, b: string | null | undefined): boolean {
  const da = normalizeBrazilianPhone(a);
  const db = normalizeBrazilianPhone(b);
  if (!da || !db) return false;
  return da === db;
}

export function buildWhatsAppUrl(phone: string | null | undefined, message?: string): string | null {
  const digits = normalizeBrazilianPhone(phone);
  if (!digits) return null;
  const full = digits.startsWith('55') && digits.length >= 12 ? digits : `55${digits}`;
  const query = message ? `?text=${encodeURIComponent(message)}` : '';
  return `https://wa.me/${full}${query}`;
}

export function buildSmsUrl(phone: string | null | undefined, message?: string): string | null {
  const digits = normalizeBrazilianPhone(phone);
  if (!digits) return null;
  const query = message ? `?body=${encodeURIComponent(message)}` : '';
  return `sms:${digits}${query}`;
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

function normalizeAddrToken(value: string): string {
  return String(value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

function escapeRegExpSafe(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function stripTrailingUfToken(text: string): string {
  return text.replace(/(?:\s*[-–—,]\s*|\s+)(?:ac|al|ap|am|ba|ce|df|es|go|ma|mt|ms|mg|pa|pb|pr|pe|pi|rj|rn|rs|ro|rr|sc|sp|se|to)\s*$/i, '').trim();
}

function containsTokenBoundary(haystack: string, needle: string): boolean {
  const h = normalizeAddrToken(haystack);
  const n = normalizeAddrToken(needle);
  if (!h || !n) return false;
  const re = new RegExp(`(^|[^a-z0-9])${escapeRegExpSafe(n)}(?=$|[^a-z0-9])`, 'i');
  return re.test(h);
}

function stripRepeatedLocationPart(raw: string, part: string): string {
  const cleanPart = part.trim();
  if (!raw || !cleanPart) return raw;
  const normPart = normalizeAddrToken(cleanPart);
  if (!normPart) return raw;
  // Build accent-insensitive regex to strip " - Cidade", ", Cidade", " / Cidade" segments
  const escaped = cleanPart
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .split('')
    .map((ch) => {
      if (ch === ' ') return '\\s+';
      if (/[a-z]/i.test(ch)) {
        const map: Record<string, string> = {
          a: '[aáàãâä]',
          e: '[eéèêë]',
          i: '[iíìîï]',
          o: '[oóòõôö]',
          u: '[uúùûü]',
          c: '[cç]',
        };
        return map[ch.toLowerCase()] || escapeRegExpSafe(ch);
      }
      return escapeRegExpSafe(ch);
    })
    .join('');

  return raw
    .replace(new RegExp(`(?:\\s*[-–—,/|]\\s*)+${escaped}(?=\\s*(?:$|[-–—,/|]))`, 'gi'), '')
    .replace(/\s*[-–—,/|]\s*$/, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

function formatStreetAndNumber(
  endereco: string,
  numero: string,
  bairro?: string,
  cidade?: string
): string {
  let cleanRua = String(endereco || '').trim();
  const cleanNum = String(numero || '').trim();
  const cleanBairro = String(bairro || '').trim();
  const cleanCidade = String(cidade || '').trim();

  if (cleanRua) {
    cleanRua = stripTrailingUfToken(cleanRua);
    if (cleanCidade) cleanRua = stripRepeatedLocationPart(cleanRua, cleanCidade);
    if (cleanBairro) cleanRua = stripRepeatedLocationPart(cleanRua, cleanBairro);
    cleanRua = stripTrailingUfToken(cleanRua).replace(/\s*[-–—,/|]\s*$/, '').trim();
  }

  if (!cleanRua && !cleanNum) return '';
  if (cleanRua && !cleanNum) return cleanRua;
  if (!cleanRua && cleanNum) return `Nº ${cleanNum}`;

  // Avoid duplicating number anywhere inside street (e.g. "Rua X, 72 - Pinhais" + "72")
  const escapedNum = escapeRegExpSafe(cleanNum);
  const numPattern = new RegExp(`(,\\s*|\\s+n[º°]?\\.?\\s*|\\s+)${escapedNum}(?=$|\\s*[,\\-–—/])`, 'gi');
  const trailingDupRe = new RegExp(`(?:\\s*[-–—,/|]\\s*)+${escapedNum}\\s*$`, 'i');
  if (trailingDupRe.test(cleanRua)) {
    const withoutTail = cleanRua.replace(trailingDupRe, '').trim();
    const cleanedTail = stripTrailingUfToken(withoutTail).replace(/\s*[-–—,/|]\s*$/, '').trim();
    if (numPattern.test(cleanedTail)) {
      return cleanedTail;
    }
  }
  numPattern.lastIndex = 0;
  if (numPattern.test(cleanRua)) {
    return cleanRua;
  }
  return `${cleanRua}, ${cleanNum}`;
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

  const streetPart = formatStreetAndNumber(rua, numero, bairro, cidade);
  const regionPart = [bairro, cidade].filter(Boolean).join(' • ');

  if (streetPart && regionPart) return `${streetPart} — ${regionPart}`;
  return streetPart || regionPart;
}

/**
 * Formats order address cleanly without duplicate number/city/state:
 * - street: "Rua Waldemar Cador, 72"
 * - macro: "Alto Tarumã — Pinhais"
 * - full: "Rua Waldemar Cador, 72 · Alto Tarumã — Pinhais"
 */
export function formatOrderMacroAddress(parts: AddressParts | null | undefined): {
  macro: string;
  street: string;
  bairro: string;
  cidade: string;
  full: string;
  hasAddress: boolean;
} {
  if (!parts) {
    return { macro: '', street: '', bairro: '', cidade: '', full: '', hasAddress: false };
  }
  const rua = String(parts.endereco || '').trim();
  const numero = String(parts.numero || '').trim();
  const rawBairro = String(parts.bairro || '').trim();
  const rawCidade = stripTrailingUfToken(String(parts.cidade || '').trim());

  const street = formatStreetAndNumber(rua, numero, rawBairro, rawCidade);
  const includeBairro =
    Boolean(rawBairro) && !containsTokenBoundary(street, rawBairro);
  const includeCidade =
    Boolean(rawCidade) &&
    !containsTokenBoundary(street, rawCidade) &&
    normalizeAddrToken(rawCidade) !== normalizeAddrToken(rawBairro);

  const bairro = includeBairro ? rawBairro : '';
  const cidade = includeCidade ? rawCidade : '';

  const macro = [bairro, cidade].filter(Boolean).join(' — ');
  let full = street;
  if (bairro && cidade) {
    full = full ? `${full} · ${bairro} — ${cidade}` : `${bairro} — ${cidade}`;
  } else if (bairro) {
    full = full ? `${full} · ${bairro}` : bairro;
  } else if (cidade) {
    full = full ? `${full} — ${cidade}` : cidade;
  }

  return {
    macro,
    street,
    bairro,
    cidade,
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
  const cidade = stripTrailingUfToken(String(parts.cidade || '').trim());

  const street = formatStreetAndNumber(rua, numero, bairro, cidade);
  const segs: string[] = [];
  if (street) segs.push(street);
  if (bairro && !containsTokenBoundary(street, bairro)) segs.push(bairro);
  if (cidade && !containsTokenBoundary(street, cidade)) segs.push(cidade);
  return segs.join(', ').trim();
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

export interface OrderQuantitySummary {
  totalVolumes: number;
  totalUnidadesFisicas: number;
  hasKit: boolean;
  label: string | null;
}

/**
 * Padroniza a exibição de volumes/kits vs unidades físicas de um pedido,
 * priorizando `total_volumes` e `total_unidades_fisicas` vindos da view
 * `vw_pedidos_completos` e usando `pedido_itens` + catálogo como fallback.
 */
export function getOrderQuantitySummary(
  order: {
    total_volumes?: number | null;
    total_unidades_fisicas?: number | null;
    pedido_itens?: Array<{
      produto_id?: string | null;
      produto_nome?: string | null;
      quantidade?: number | null;
    }> | null;
  },
  productUnitsById?: Map<string, number>
): OrderQuantitySummary {
  const items = order.pedido_itens || [];
  let computedVolumes = 0;
  let computedPhysical = 0;

  for (const it of items) {
    const qty = Math.max(0, Number(it.quantidade) || 0);
    if (qty <= 0) continue;
    computedVolumes += qty;

    let multiplier = 1;
    if (it.produto_id && productUnitsById?.has(it.produto_id)) {
      multiplier = Math.max(1, productUnitsById.get(it.produto_id) || 1);
    } else {
      const kitMatch = /\bkit\b(?:\s+com)?\s+0*(\d+)/i.exec(it.produto_nome || '');
      if (kitMatch) {
        multiplier = Math.max(1, Number(kitMatch[1]) || 1);
      }
    }
    computedPhysical += qty * multiplier;
  }

  const hasViewVolumes =
    order.total_volumes !== null &&
    order.total_volumes !== undefined &&
    Number.isFinite(Number(order.total_volumes)) &&
    Number(order.total_volumes) >= 0;
  const hasViewPhysical =
    order.total_unidades_fisicas !== null &&
    order.total_unidades_fisicas !== undefined &&
    Number.isFinite(Number(order.total_unidades_fisicas)) &&
    Number(order.total_unidades_fisicas) >= 0;

  const totalVolumes = hasViewVolumes
    ? Math.max(0, Math.round(Number(order.total_volumes)))
    : computedVolumes;
  const totalUnidadesFisicas = hasViewPhysical
    ? Math.max(0, Math.round(Number(order.total_unidades_fisicas)))
    : computedPhysical;

  const hasKit = totalVolumes > 0 && totalUnidadesFisicas > totalVolumes;

  let label: string | null = null;
  if (hasKit) {
    const kitWord = totalVolumes === 1 ? 'kit' : 'kits';
    label = `${totalVolumes} ${kitWord} (${totalUnidadesFisicas} unid.)`;
  } else if (totalUnidadesFisicas > 0) {
    label = `${totalUnidadesFisicas} unid.`;
  } else if (totalVolumes > 0) {
    const kitWord = totalVolumes === 1 ? 'kit' : 'kits';
    label = `${totalVolumes} ${kitWord}`;
  }

  return {
    totalVolumes,
    totalUnidadesFisicas,
    hasKit,
    label,
  };
}

export function isOrderInAnalysisStatus(status?: string | null): boolean {
  const s = String(status || '').trim().toLowerCase();
  return s === 'em_analise' || s === 'analise';
}
