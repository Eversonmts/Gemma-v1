import { supabase } from './supabase';
import { cleanPhoneDigits, phonesMatch } from './format';
import { getEmpresaCacheScope } from './empresaTenant';

const STORAGE_PREFIX = 'gema_storefront_phone_';

export const BRAZIL_UFS = [
  'AC', 'AL', 'AP', 'AM', 'BA', 'CE', 'DF', 'ES', 'GO',
  'MA', 'MT', 'MS', 'MG', 'PA', 'PB', 'PR', 'PE', 'PI',
  'RJ', 'RN', 'RS', 'RO', 'RR', 'SC', 'SP', 'SE', 'TO',
] as const;

const PARANA_CITIES_NORMALIZED = new Set([
  'pinhais',
  'curitiba',
  'sao jose dos pinhais',
  'colombo',
  'piraquara',
  'araucaria',
  'fazenda rio grande',
  'almirante tamandare',
  'campo largo',
  'campo magro',
  'campina grande do sul',
  'quatro barras',
  'balsa nova',
  'bocaiuva do sul',
  'contenda',
  'mandirituba',
  'tijucas do sul',
  'agudos do sul',
  'rio branco do sul',
  'itaperucu',
  'londrina',
  'maringa',
  'ponta grossa',
  'cascavel',
  'foz do iguacu',
  'guarapuava',
  'paranagua',
  'toledo',
  'apucarana',
  'campo mourao',
  'arapongas',
  'umuarama',
  'paranavai',
  'pato branco',
  'francisco beltrao',
  'cambe',
  'sarandi',
  'castro',
  'telemaco borba',
  'cianorte',
  'irati',
  'uniao da vitoria',
  'ibipora',
  'rolandia',
  'matinhos',
  'guaratuba',
  'pontal do parana',
  'morretes',
  'antonina',
  'lapa',
  'sao mateus do sul',
  'prudentopolis',
  'marechal candido rondon',
  'medianeira',
  'palotina',
  'assis chateaubriand',
  'cornelio procopio',
  'jacarezinho',
  'santo antonio da platina',
  'jaguariaiva',
  'carambei',
  'palmeira',
  'rio negro',
  'sao miguel do iguacu',
  'paicandu',
  'marialva',
  'goioere',
  'cruzeiro do oeste',
  'dois vizinhos',
  'coronel vivida',
  'palmas',
  'laranjeiras do sul',
  'pitanga',
  'ivaipora',
  'bandeirantes',
  'ibaiti',
  'wenceslau braz',
  'siqueira campos',
  'arapoti',
  'tibagi',
  'guaira',
]);

function normalizeText(raw: string): string {
  return String(raw || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim()
    .replace(/\s+/g, ' ');
}

export function inferUfFromCity(cidade: string | null | undefined): string {
  const norm = normalizeText(cidade || '');
  if (!norm) return '';
  if (PARANA_CITIES_NORMALIZED.has(norm)) return 'PR';
  return '';
}

/**
 * Normaliza WhatsApp brasileiro para formato limpo de 11 dígitos.
 * - Remove tudo que não é número
 * - Remove DDI 55 quando colado com 12 ou 13 dígitos
 * - Se tiver 10 dígitos (DDD + 8), insere automaticamente o '9' após o DDD
 */
export function normalizeBrazilianWhatsApp(raw: string | null | undefined): string {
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
 * Máscara visual progressiva (41) 99999-9999.
 * Não injeta o 9 no meio da digitação para não atrapalhar o usuário;
 * use normalizeBrazilianWhatsApp no blur/submit.
 */
export function formatBrazilianWhatsAppMask(raw: string | null | undefined): string {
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

function getStorageKey(empresaScope: string): string {
  const scope = getEmpresaCacheScope(empresaScope);
  return `${STORAGE_PREFIX}${scope || 'default'}`;
}

export function loadSavedStorefrontPhone(empresaSlug: string): string {
  if (typeof window === 'undefined') return '';
  try {
    const raw = window.localStorage.getItem(getStorageKey(empresaSlug));
    return raw ? normalizeBrazilianWhatsApp(raw) : '';
  } catch {
    return '';
  }
}

export function saveStorefrontPhone(empresaSlug: string, phone: string): string {
  const normalized = normalizeBrazilianWhatsApp(phone);
  if (typeof window !== 'undefined' && normalized.length >= 10) {
    try {
      window.localStorage.setItem(getStorageKey(empresaSlug), normalized);
    } catch {
      // ignora erro de localStorage
    }
  }
  return normalized;
}

export function clearSavedStorefrontPhone(empresaSlug: string): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(getStorageKey(empresaSlug));
  } catch {
    // ignora erro de localStorage
  }
}

export interface IdentifiedStorefrontClient {
  id?: string | null;
  nome: string;
  telefone: string;
  endereco: string;
  numero: string;
  bairro: string;
  cidade: string;
  estado: string;
  ponto_referencia?: string;
  observacoes?: string;
}

export function parseClientObservacoes(raw?: string | null): {
  pontoReferencia: string;
  observacao: string;
} {
  const text = String(raw || '').trim();
  if (!text) return { pontoReferencia: '', observacao: '' };
  const parts = text
    .split(/\s*•\s*|\s*\|\s*/)
    .map((p) => p.trim())
    .filter(Boolean);
  let pontoReferencia = '';
  const obsParts: string[] = [];
  for (const part of parts) {
    const refMatch = part.match(/^(?:ponto\s+de\s+ref\.?|ref\.?)\s*:\s*(.+)$/i);
    if (refMatch && !pontoReferencia) {
      pontoReferencia = refMatch[1].trim();
    } else {
      obsParts.push(part);
    }
  }
  return {
    pontoReferencia,
    observacao: obsParts.join(' • '),
  };
}

export function composeClientObservacoes(
  pontoReferencia?: string | null,
  observacao?: string | null
): string | null {
  const ref = String(pontoReferencia || '').trim();
  const obs = String(observacao || '').trim();
  const parts = [ref ? `Ref: ${ref}` : null, obs || null].filter(Boolean);
  return parts.length > 0 ? parts.join(' • ') : null;
}

export function formatClientFullAddress(client: {
  endereco?: string | null;
  numero?: string | null;
  bairro?: string | null;
  cidade?: string | null;
  estado?: string | null;
}): string {
  const rua = String(client.endereco || '').trim();
  const numero = String(client.numero || '').trim();
  const bairro = String(client.bairro || '').trim();
  const cidade = String(client.cidade || '').trim();
  const uf = String(client.estado || '').trim().toUpperCase() || inferUfFromCity(cidade);

  const streetPart = [rua, numero].filter(Boolean).join(', ');
  const cityPart = [cidade, uf].filter(Boolean).join('/');
  const localityPart = [bairro, cityPart].filter(Boolean).join(', ');

  if (streetPart && localityPart) return `${streetPart} — ${localityPart}`;
  return streetPart || localityPart || '';
}

export interface TrackedOrderItem {
  nome: string;
  quantidade: number;
  preco_unitario?: number | null;
  subtotal?: number | null;
}

export interface TrackedOrder {
  id: string;
  pedido_id: string;
  codigo_curto: string | null;
  cliente_nome: string;
  cliente_telefone?: string | null;
  status: string;
  criado_em: string | null;
  created_at?: string | null;
  data_entrega?: string | null;
  taxa_entrega: number;
  valor_produtos?: number | null;
  valor_total: number;
  itens_resumo: string | null;
  quantidade_total: number | null;
  itens: TrackedOrderItem[];
  em_rota: boolean;
  lat: number | null;
  lng: number | null;
  precisao_m: number | null;
  posicao_atualizada_em: string | null;
  servidor_agora: string | null;
  idade_segundos: number | null;
  endereco_resumo?: string | null;
  logradouro?: string | null;
  numero?: string | null;
  bairro?: string | null;
  cidade?: string | null;
  uf?: string | null;
  ponto_referencia?: string | null;
  observacao_cliente?: string | null;
  entregador_id?: string | null;
  observacoes?: string | null;
  empresa_id?: string | null;
  forma_pagamento?: string | null;
  status_pagamento?: string | null;
}

function parseTrackedItems(raw: any): TrackedOrderItem[] {
  if (!raw) return [];
  if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw);
      return parseTrackedItems(parsed);
    } catch {
      return [];
    }
  }
  if (!Array.isArray(raw)) return [];
  return raw
    .map((it: any) => {
      const quantidade = Math.max(1, Number(it?.quantidade ?? it?.qtd ?? 1) || 1);
      const rawUnit =
        it?.preco_unitario_venda !== undefined && it?.preco_unitario_venda !== null
          ? Number(it.preco_unitario_venda)
          : it?.preco_unitario !== undefined && it?.preco_unitario !== null
            ? Number(it.preco_unitario)
            : it?.valor_unitario !== undefined && it?.valor_unitario !== null
              ? Number(it.valor_unitario)
              : null;
      const precoUnit = rawUnit !== null && Number.isFinite(rawUnit) ? rawUnit : null;
      const rawSub =
        it?.subtotal !== undefined && it?.subtotal !== null
          ? Number(it.subtotal)
          : it?.valor_total !== undefined && it?.valor_total !== null
            ? Number(it.valor_total)
            : precoUnit !== null
              ? precoUnit * quantidade
              : null;
      const subtotal = rawSub !== null && Number.isFinite(rawSub) ? rawSub : null;
      return {
        nome: String(it?.produto_nome || it?.nome || it?.titulo || 'Produto').trim(),
        quantidade,
        preco_unitario: precoUnit,
        subtotal,
      };
    })
    .filter((it) => Boolean(it.nome));
}

function toFiniteNumber(val: unknown): number | null {
  if (val === null || val === undefined || val === '') return null;
  const n = Number(val);
  return Number.isFinite(n) ? n : null;
}

function normalizeTrackedOrderRow(row: any): TrackedOrder {
  const status = String(row?.status || 'analise').toLowerCase().trim();
  const explicitEmRota = row?.em_rota === true;
  const lat = toFiniteNumber(row?.lat ?? row?.latitude ?? row?.rota_lat);
  const lng = toFiniteNumber(row?.lng ?? row?.longitude ?? row?.rota_lng);
  const pedidoId = String(row?.pedido_id ?? row?.id ?? '');
  const itensResumo =
    typeof row?.itens_resumo === 'string' && row.itens_resumo.trim()
      ? row.itens_resumo.trim()
      : null;
  const parsedItens = parseTrackedItems(row?.itens ?? row?.pedido_itens);
  const qtdTotal = toFiniteNumber(row?.quantidade_total);

  const rawTelefone = row?.cliente_telefone ?? row?.telefone ?? null;
  const rawLogradouro =
    row?.logradouro ?? row?.cliente_endereco ?? row?.endereco ?? null;
  const rawNumero = row?.numero ?? row?.cliente_numero ?? null;
  const rawBairro = row?.bairro ?? row?.cliente_bairro ?? null;
  const rawCidade = row?.cidade ?? row?.cliente_cidade ?? null;
  const rawUf =
    row?.uf ?? row?.estado ?? row?.cliente_uf ?? row?.cliente_estado ?? null;
  const rawEnderecoResumo =
    row?.endereco_resumo ??
    (!rawNumero && !rawBairro && !rawCidade && typeof row?.endereco === 'string'
      ? row.endereco
      : null);
  const cleanLogradouro =
    rawLogradouro && String(rawLogradouro).trim()
      ? String(rawLogradouro).trim()
      : null;
  const cleanNumero =
    rawNumero && String(rawNumero).trim() ? String(rawNumero).trim() : null;
  const cleanBairro =
    rawBairro && String(rawBairro).trim() ? String(rawBairro).trim() : null;
  const cleanCidade =
    rawCidade && String(rawCidade).trim() ? String(rawCidade).trim() : null;
  const cleanUf =
    rawUf && String(rawUf).trim() ? String(rawUf).trim().toUpperCase() : null;
  const isSummaryOnlyAddress =
    !cleanNumero &&
    !cleanBairro &&
    !cleanCidade &&
    !row?.logradouro &&
    !row?.cliente_endereco &&
    typeof row?.endereco === 'string' &&
    Boolean(row?.endereco_resumo == null) &&
    /[—\-]/.test(row.endereco);

  return {
    id: pedidoId,
    pedido_id: pedidoId,
    codigo_curto:
      row?.codigo_curto !== null && row?.codigo_curto !== undefined && String(row.codigo_curto).trim()
        ? String(row.codigo_curto).trim()
        : null,
    cliente_nome: String(row?.cliente_nome ?? row?.nome ?? 'Cliente').trim(),
    cliente_telefone:
      rawTelefone && String(rawTelefone).trim()
        ? String(rawTelefone).trim()
        : null,
    status,
    criado_em: row?.criado_em ?? row?.created_at ?? null,
    created_at: row?.criado_em ?? row?.created_at ?? null,
    data_entrega: row?.data_entrega ?? null,
    taxa_entrega: Math.max(0, Number(row?.taxa_entrega ?? 0) || 0),
    valor_produtos: toFiniteNumber(row?.valor_produtos),
    valor_total: Math.max(0, Number(row?.valor_total ?? row?.total ?? 0) || 0),
    itens_resumo: itensResumo,
    quantidade_total:
      qtdTotal !== null
        ? Math.max(0, qtdTotal)
        : parsedItens.length > 0
          ? parsedItens.reduce((sum, it) => sum + it.quantidade, 0)
          : null,
    itens: parsedItens,
    em_rota: explicitEmRota,
    lat,
    lng,
    precisao_m: toFiniteNumber(
      row?.precisao_m ?? row?.precisao ?? row?.accuracy ?? row?.accuracy_m
    ),
    posicao_atualizada_em:
      row?.posicao_atualizada_em ?? row?.localizacao_atualizada_em ?? row?.updated_at_gps ?? null,
    servidor_agora: row?.servidor_agora ? String(row.servidor_agora) : null,
    idade_segundos: toFiniteNumber(row?.idade_segundos),
    endereco_resumo:
      rawEnderecoResumo && String(rawEnderecoResumo).trim()
        ? String(rawEnderecoResumo).trim()
        : null,
    logradouro: isSummaryOnlyAddress ? null : cleanLogradouro,
    numero: cleanNumero,
    bairro: cleanBairro,
    cidade: cleanCidade,
    uf: cleanUf,
    ponto_referencia: row?.ponto_referencia ? String(row.ponto_referencia).trim() : null,
    observacao_cliente: row?.observacao_cliente ? String(row.observacao_cliente).trim() : null,
    entregador_id: row?.entregador_id ? String(row.entregador_id) : null,
    observacoes: row?.observacoes ?? null,
    empresa_id: row?.empresa_id ? String(row.empresa_id) : null,
    forma_pagamento:
      row?.forma_pagamento !== null && row?.forma_pagamento !== undefined && String(row.forma_pagamento).trim()
        ? String(row.forma_pagamento).trim()
        : null,
    status_pagamento:
      row?.status_pagamento !== null && row?.status_pagamento !== undefined && String(row.status_pagamento).trim()
        ? String(row.status_pagamento).trim()
        : null,
  };
}

/**
 * Chama a RPC exata `rpc_rastrear_pedido_telefone(p_empresa_slug, p_telefone)`
 * sempre com slug (fallback 'sabor-caipira') e telefone normalizado (11 dígitos).
 */
export async function rastrearPedidosPorTelefone(
  empresaSlug: string,
  rawTelefone: string
): Promise<{
  orders: TrackedOrder[];
  error: any | null;
}> {
  const slug = String(empresaSlug || '').trim().toLowerCase();
  const telefone = normalizeBrazilianWhatsApp(rawTelefone);

  if (!slug) {
    const err = new Error('Loja não identificada para consultar pedidos.');
    console.error('[StorefrontTracking] Slug da empresa ausente em rastrearPedidosPorTelefone.');
    return { orders: [], error: err };
  }

  if (telefone.length < 10) {
    return { orders: [], error: null };
  }

  const { data, error } = await supabase.rpc('rpc_rastrear_pedido_telefone', {
    p_empresa_slug: slug,
    p_telefone: telefone,
  });

  if (error) {
    console.error('[StorefrontTracking] Erro na RPC rpc_rastrear_pedido_telefone:', {
      empresaSlug: slug,
      error,
    });
    return { orders: [], error };
  }

  const rawArray = Array.isArray(data)
    ? data
    : Array.isArray(data?.pedidos)
      ? data.pedidos
      : data && typeof data === 'object' && (data.id || data.pedido_id)
        ? [data]
        : [];

  const orders: TrackedOrder[] = rawArray
    .map(normalizeTrackedOrderRow)
    .filter((o: TrackedOrder) => Boolean(o.pedido_id));

  return { orders, error: null };
}

export type TrackingTokenInvalidReason = 'TOKEN_INVALIDO' | 'TOKEN_EXPIRADO' | null;

/**
 * Valida token individual de acompanhamento + empresa_slug via RPC segura
 * `rpc_rastrear_pedido_por_token`. Retorna APENAS o pedido correspondente.
 * NUNCA realiza SELECT direto em clientes, pedidos ou pedido_itens.
 */
export async function rastrearPedidoPorToken(
  empresaSlug: string,
  pedidoId: string,
  token: string
): Promise<{
  order: TrackedOrder | null;
  invalidReason: TrackingTokenInvalidReason;
  error: any | null;
}> {
  const slug = String(empresaSlug || '').trim().toLowerCase();
  const cleanId = String(pedidoId || '').trim();
  const cleanToken = String(token || '').trim();

  if (!slug || !cleanId || cleanToken.length < 16) {
    return { order: null, invalidReason: 'TOKEN_INVALIDO', error: null };
  }

  const { data, error } = await supabase.rpc('rpc_rastrear_pedido_por_token', {
    p_empresa_slug: slug,
    p_pedido_id: cleanId,
    p_token: cleanToken,
  });

  if (error) {
    return { order: null, invalidReason: null, error };
  }

  const payload = (data && typeof data === 'object' ? data : {}) as Record<string, any>;
  if (!payload.ok || !payload.pedido) {
    const motivo = String(payload.motivo || '').toUpperCase();
    return {
      order: null,
      invalidReason: motivo === 'TOKEN_EXPIRADO' ? 'TOKEN_EXPIRADO' : 'TOKEN_INVALIDO',
      error: null,
    };
  }

  return {
    order: normalizeTrackedOrderRow(payload.pedido),
    invalidReason: null,
    error: null,
  };
}

/**
 * Consulta manual segura de fallback: código do pedido + últimos dígitos do telefone
 * no escopo da empresa via RPC `rpc_rastrear_pedido_por_codigo_telefone`.
 * NUNCA realiza SELECT direto em clientes, pedidos ou pedido_itens.
 */
export async function rastrearPedidoPorCodigoETelefone(
  empresaSlug: string,
  codigoPedido: string,
  ultimosDigitosTelefone: string
): Promise<{
  order: TrackedOrder | null;
  notFound: boolean;
  error: any | null;
}> {
  const slug = String(empresaSlug || '').trim().toLowerCase();
  const codigo = String(codigoPedido || '').trim().replace(/^#+/, '').toUpperCase();
  const digits = cleanPhoneDigits(ultimosDigitosTelefone);

  if (!slug || codigo.length < 4 || digits.length < 4) {
    return { order: null, notFound: true, error: null };
  }

  const { data, error } = await supabase.rpc(
    'rpc_rastrear_pedido_por_codigo_telefone',
    {
      p_empresa_slug: slug,
      p_codigo: codigo,
      p_ultimos_digitos: digits,
    }
  );

  if (error) {
    return { order: null, notFound: false, error };
  }

  const payload = (data && typeof data === 'object' ? data : {}) as Record<string, any>;
  if (!payload.ok || !payload.pedido) {
    return { order: null, notFound: true, error: null };
  }

  return {
    order: normalizeTrackedOrderRow(payload.pedido),
    notFound: false,
    error: null,
  };
}

/**
 * `public.clientes` permanece bloqueada para `anon`.
 * Dados básicos do cliente são obtidos exclusivamente via RPCs seguras ou sessão autenticada.
 */
export async function buscarClienteBasicoLoja(
  _empresaId: string | null | undefined,
  _rawTelefone: string
): Promise<IdentifiedStorefrontClient | null> {
  return null;
}

export interface UpdateStorefrontClientAddressInput {
  empresaId?: string | null;
  empresaSlug: string;
  clienteId?: string | null;
  clienteNome?: string | null;
  telefone: string;
  endereco: string;
  numero: string;
  bairro: string;
  cidade: string;
  estado: string;
  ponto_referencia?: string;
  observacoes?: string;
}

/**
 * Atualiza o endereço do cliente na Loja Virtual exclusivamente via RPC `rpc_atualizar_endereco_cliente_loja`.
 */
export async function atualizarEnderecoClienteLoja(
  input: UpdateStorefrontClientAddressInput
): Promise<{
  ok: boolean;
  error?: string;
  rawError?: any;
  client?: IdentifiedStorefrontClient;
}> {
  const slug = String(input.empresaSlug || '').trim().toLowerCase();
  const telefone = normalizeBrazilianWhatsApp(input.telefone);
  const endereco = input.endereco.trim();
  const numero = input.numero.trim();
  const bairro = input.bairro.trim();
  const cidade = input.cidade.trim();
  const estado = (input.estado.trim().toUpperCase() || inferUfFromCity(cidade)).slice(0, 2);
  const pontoReferencia = (input.ponto_referencia || '').trim();
  const observacao = (input.observacoes || '').trim();

  if (!slug) {
    console.error('[StorefrontTracking] empresaSlug ausente ao atualizar endereço.');
    return { ok: false, error: 'Loja não identificada para atualizar endereço.' };
  }
  if (telefone.length < 10) {
    return { ok: false, error: 'WhatsApp do cliente inválido.' };
  }
  if (!endereco || !numero || !bairro || !cidade) {
    return {
      ok: false,
      error: 'Preencha Rua/Logradouro, Número, Bairro e Cidade.',
    };
  }

  const updatedClient: IdentifiedStorefrontClient = {
    id: input.clienteId || null,
    nome: String(input.clienteNome || '').trim(),
    telefone,
    endereco,
    numero,
    bairro,
    cidade,
    estado,
    ponto_referencia: pontoReferencia,
    observacoes: observacao,
  };

  try {
    const rpcRes = await supabase.rpc('rpc_atualizar_endereco_cliente_loja', {
      p_empresa_slug: slug,
      p_telefone: telefone,
      p_endereco: endereco,
      p_numero: numero,
      p_bairro: bairro,
      p_cidade: cidade,
      p_estado: estado || null,
      p_ponto_referencia: pontoReferencia || null,
      p_observacao: observacao || null,
    });

    if (!rpcRes.error) {
      return { ok: true, client: updatedClient };
    }

    const rpcDetailParts = [
      rpcRes.error.code ? `code: ${String(rpcRes.error.code)}` : null,
      rpcRes.error.message ? `message: ${String(rpcRes.error.message)}` : null,
      rpcRes.error.details ? `details: ${String(rpcRes.error.details)}` : null,
      rpcRes.error.hint ? `hint: ${String(rpcRes.error.hint)}` : null,
    ].filter(Boolean);

    return {
      ok: false,
      error:
        rpcDetailParts.length > 0
          ? rpcDetailParts.join(' | ')
          : 'Erro ao atualizar endereço via RPC.',
      rawError: rpcRes.error,
    };
  } catch (err: any) {
    return {
      ok: false,
      error: err?.message || 'Erro inesperado ao salvar endereço.',
      rawError: err,
    };
  }
}

export function getTrackedOrderStatusMeta(status: string): {
  label: string;
  badgeClass: string;
  stepIndex: number;
} {
  const s = String(status || '').toLowerCase().trim();
  switch (s) {
    case 'analise':
    case 'em_analise':
      return {
        label: 'Em Análise',
        badgeClass: 'bg-amber-100 text-amber-800 border-amber-300',
        stepIndex: 0,
      };
    case 'pendente':
      return {
        label: 'Pendente',
        badgeClass: 'bg-blue-100 text-blue-800 border-blue-300',
        stepIndex: 1,
      };
    case 'em_rota':
    case 'proxima':
      return {
        label: 'Em Rota',
        badgeClass: 'bg-violet-100 text-violet-800 border-violet-300',
        stepIndex: 2,
      };
    case 'remarcar':
    case 'reagendar':
      return {
        label: 'Remarcar',
        badgeClass: 'bg-orange-100 text-orange-800 border-orange-300',
        stepIndex: 1,
      };
    case 'entregue':
      return {
        label: 'Entregue',
        badgeClass: 'bg-emerald-100 text-emerald-800 border-emerald-300',
        stepIndex: 3,
      };
    case 'cancelado':
      return {
        label: 'Cancelado',
        badgeClass: 'bg-rose-100 text-rose-800 border-rose-300',
        stepIndex: -1,
      };
    default:
      return {
        label: status || 'Em Análise',
        badgeClass: 'bg-stone-100 text-stone-700 border-stone-300',
        stepIndex: 0,
      };
  }
}

export function isPositionRecent(
  raw: string | null | undefined,
  maxAgeMinutes = 30
): boolean {
  if (!raw) return false;
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return false;
  const ageMs = Date.now() - d.getTime();
  return ageMs <= maxAgeMinutes * 60 * 1000 && ageMs >= -5 * 60 * 1000;
}

export function formatSaoPauloDateTime(raw: string | null | undefined): string {
  if (!raw) return 'Aguardando atualização';
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return String(raw);
  return d.toLocaleString('pt-BR', {
    timeZone: 'America/Sao_Paulo',
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

export function formatSaoPauloTime(raw: string | null | undefined): string {
  if (!raw) return '';
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return String(raw);
  return d.toLocaleTimeString('pt-BR', {
    timeZone: 'America/Sao_Paulo',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

export function formatPosicaoAtualizada(raw: string | null | undefined): string {
  if (!raw) return 'Aguardando atualização';
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return String(raw);
  return d.toLocaleString('pt-BR', {
    timeZone: 'America/Sao_Paulo',
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}
