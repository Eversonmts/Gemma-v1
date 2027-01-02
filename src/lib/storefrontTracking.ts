import { supabase } from './supabase';
import {
  cleanPhoneDigits,
  formatBrazilianPhoneMask,
  normalizeBrazilianPhone,
} from './format';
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

export function normalizeBrazilianWhatsApp(raw: string | null | undefined): string {
  return normalizeBrazilianPhone(raw);
}

export function formatBrazilianWhatsAppMask(raw: string | null | undefined): string {
  return formatBrazilianPhoneMask(raw);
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

export interface ParsedAddressFields {
  endereco: string;
  numero: string;
  bairro: string;
  cidade: string;
  estado: string;
}

/**
 * Faz parse seguro quando `numero` ou `cidade` vêm vazios e `endereco` está concatenado
 * (ex.: "Rua X, 72 - Pinhais - PR" ou "Rua X, 72, Centro - Pinhais / PR").
 * Nunca depende de coluna `uf` em `public.clientes`.
 */
export function parseConcatenatedAddress(input: {
  endereco?: string | null;
  numero?: string | null;
  bairro?: string | null;
  cidade?: string | null;
  estado?: string | null;
}): ParsedAddressFields {
  let rua = String(input.endereco || '').trim();
  let numero = String(input.numero || '').trim();
  let bairro = String(input.bairro || '').trim();
  let cidade = String(input.cidade || '').trim();
  let estado = String(input.estado || '').trim().toUpperCase().replace(/[^A-Z]/g, '').slice(0, 2);

  if (cidade) {
    const cityUfMatch = cidade.match(/^(.+?)\s*(?:[-/]|[(])\s*([A-Za-z]{2})[)]?$/);
    if (cityUfMatch && BRAZIL_UFS.includes(cityUfMatch[2].toUpperCase() as (typeof BRAZIL_UFS)[number])) {
      cidade = cityUfMatch[1].trim();
      if (!estado) estado = cityUfMatch[2].toUpperCase();
    }
  }

  if (rua && (!numero || !cidade)) {
    let working = rua.replace(/\s*[—–]\s*/g, ' - ').trim();

    // Remove sufixo de UF no final (ex.: "- PR", "/ PR", "-PR")
    const trailingUfMatch = working.match(/^(.*?)(?:\s*[-/]\s*|\s+[(])([A-Za-z]{2})[)]?$/);
    if (
      trailingUfMatch &&
      BRAZIL_UFS.includes(trailingUfMatch[2].toUpperCase() as (typeof BRAZIL_UFS)[number])
    ) {
      if (!estado) estado = trailingUfMatch[2].toUpperCase();
      working = trailingUfMatch[1].trim();
    }

    // Divide segmentos por " - "
    const dashParts = working
      .split(/\s+-\s+/)
      .map((p) => p.trim())
      .filter(Boolean);

    if (dashParts.length >= 2) {
      const lastPart = dashParts[dashParts.length - 1];
      const looksLikeCity =
        lastPart.length >= 2 &&
        lastPart.length <= 60 &&
        !/^\d+[A-Za-z]?$/.test(lastPart) &&
        !/^cep[:\s]/i.test(lastPart);

      if (looksLikeCity && !cidade) {
        const cityWithBairro = lastPart.split(',').map((p) => p.trim()).filter(Boolean);
        if (cityWithBairro.length >= 2 && !bairro) {
          bairro = cityWithBairro[0];
          cidade = cityWithBairro.slice(1).join(', ');
        } else {
          cidade = lastPart;
        }
        dashParts.pop();
      }
      working = dashParts.join(' - ').trim();
    }

    // Extrai número e possível bairro do segmento da rua (ex.: "Rua X, 72" ou "Rua X, 72, Centro")
    const commaParts = working
      .split(',')
      .map((p) => p.trim())
      .filter(Boolean);

    if (commaParts.length >= 2) {
      const candidateNumRaw = commaParts[1]
        .replace(/^(?:n[°ºo.]?\s*)/i, '')
        .trim();
      const numMatch = candidateNumRaw.match(/^(\d+[A-Za-z0-9/-]*|s\/?n\.?)(?:\s+.*)?$/i);
      if (numMatch && !numero) {
        numero = numMatch[1].toUpperCase().replace(/^SN\.?$/, 'S/N');
        rua = commaParts[0];
        if (commaParts.length >= 3 && !bairro) {
          bairro = commaParts[2];
        }
      } else if (!numero && /^\d+/.test(commaParts[commaParts.length - 1])) {
        numero = commaParts[commaParts.length - 1].trim();
        rua = commaParts.slice(0, -1).join(', ');
      }
    } else if (working !== rua) {
      rua = working;
    }
  }

  if (!estado && cidade) {
    estado = inferUfFromCity(cidade);
  }

  return {
    endereco: rua,
    numero,
    bairro,
    cidade,
    estado,
  };
}

export function formatClientFullAddress(client: {
  endereco?: string | null;
  numero?: string | null;
  bairro?: string | null;
  cidade?: string | null;
  estado?: string | null;
}): string {
  const parsed = parseConcatenatedAddress(client);
  const rua = parsed.endereco;
  const numero = parsed.numero;
  const bairro = parsed.bairro;
  const cidade = parsed.cidade;
  const uf = parsed.estado || inferUfFromCity(cidade);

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
  data_entrega_prevista?: string | null;
  agendamento?: string | null;
  taxa_entrega: number;
  valor_produtos?: number | null;
  subtotal_produtos?: number | null;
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
  const status = String(row?.status || 'em_analise').toLowerCase().trim();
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
  const parsedAddr = parseConcatenatedAddress({
    endereco: rawLogradouro ? String(rawLogradouro) : '',
    numero: rawNumero ? String(rawNumero) : '',
    bairro: rawBairro ? String(rawBairro) : '',
    cidade: rawCidade ? String(rawCidade) : '',
    estado: rawUf ? String(rawUf) : '',
  });
  const cleanLogradouro = parsedAddr.endereco || null;
  const cleanNumero = parsedAddr.numero || null;
  const cleanBairro = parsedAddr.bairro || null;
  const cleanCidade = parsedAddr.cidade || null;
  const cleanUf = parsedAddr.estado || null;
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
    data_entrega_prevista:
      row?.data_entrega_prevista ?? row?.data_agendada ?? row?.agendamento_data ?? null,
    agendamento: row?.agendamento ? String(row.agendamento).trim() : null,
    taxa_entrega: Math.max(0, Number(row?.taxa_entrega ?? 0) || 0),
    valor_produtos: toFiniteNumber(row?.valor_produtos),
    subtotal_produtos: toFiniteNumber(row?.subtotal_produtos ?? row?.valor_produtos),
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
 * sempre com slug obrigatório da empresa ativa e telefone normalizado (11 dígitos).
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
    const composedObs =
      composeClientObservacoes(pontoReferencia, observacao) || observacao || null;

    let rpcRes = await supabase.rpc('rpc_atualizar_endereco_cliente_loja', {
      p_empresa_slug: slug,
      p_telefone: telefone,
      p_endereco: endereco,
      p_numero: numero,
      p_bairro: bairro,
      p_cidade: cidade,
      p_observacoes: composedObs,
    });

    // Fallback seguro caso o banco ainda utilize a assinatura anterior da RPC
    if (rpcRes.error && String(rpcRes.error.code || '') === 'PGRST202') {
      rpcRes = await supabase.rpc('rpc_atualizar_endereco_cliente_loja', {
        p_empresa_slug: slug,
        p_telefone: telefone,
        p_endereco: endereco,
        p_numero: numero,
        p_bairro: bairro,
        p_cidade: cidade,
        p_estado: null,
        p_ponto_referencia: pontoReferencia || null,
        p_observacao: observacao || null,
      });
    }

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
        label: 'Em análise',
        badgeClass: 'bg-amber-100 text-amber-800 border-amber-300',
        stepIndex: 0,
      };
    case 'em_producao':
    case 'na_cozinha':
    case 'preparando':
      return {
        label: 'Em produção',
        badgeClass: 'bg-orange-100 text-orange-900 border-orange-300',
        stepIndex: 1,
      };
    case 'pronto':
      return {
        label: 'Pronto',
        badgeClass: 'bg-teal-100 text-teal-900 border-teal-300',
        stepIndex: 2,
      };
    case 'pendente':
      return {
        label: 'Pendente',
        badgeClass: 'bg-blue-100 text-blue-800 border-blue-300',
        stepIndex: 1,
      };
    case 'em_rota':
      return {
        label: 'Saiu para entrega',
        badgeClass: 'bg-violet-100 text-violet-800 border-violet-300',
        stepIndex: 3,
      };
    case 'proxima':
      return {
        label: 'Próxima entrega',
        badgeClass: 'bg-indigo-100 text-indigo-800 border-indigo-300',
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
        label: status || 'Em análise',
        badgeClass: 'bg-amber-50 text-amber-800 border-amber-200',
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
