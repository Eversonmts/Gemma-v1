import { supabase } from './supabase';
import { PORTAL_CITIES } from './portalDemoData';
import type { CustomerSessionInfo } from './customerAccountApi';
import type { EmpresaAtiva, Produto } from '../types/gema';

export type PortalTipoPreview =
  | 'pizzaria'
  | 'distribuidora_gas'
  | 'aviario'
  | 'padrao';

export const PORTAL_TIPO_PREVIEW_OPTIONS: {
  value: PortalTipoPreview;
  label: string;
  categoriaPadrao: string;
  descricaoCurta: string;
}[] = [
  {
    value: 'pizzaria',
    label: 'Pizzaria',
    categoriaPadrao: 'Pizzarias',
    descricaoCurta: 'Cardápio com tamanho, borda recheada, meio a meio e tempo de forno.',
  },
  {
    value: 'distribuidora_gas',
    label: 'Distribuidora de Gás & Água',
    categoriaPadrao: 'Gás & Bebidas',
    descricaoCurta: 'Botijões/galões, troca de vasilhame, previsão de rota e status do cilindro.',
  },
  {
    value: 'aviario',
    label: 'Aviário & Kits',
    categoriaPadrao: 'Aviários & Kits',
    descricaoCurta: 'Kits, peso médio, limpeza/preparo, lote e disponibilidade em estoque.',
  },
  {
    value: 'padrao',
    label: 'Padrão (Catálogo geral)',
    categoriaPadrao: 'Mercado',
    descricaoCurta: 'Visualização limpa com nome, descrição, taxa de entrega e itens.',
  },
];

export const FAVORITOS_MAX_POR_PARCEIRO = 5;

export interface PortalConfigPreview {
  modal?: string;
  permite_borda?: boolean;
  permite_meio_a_meio?: boolean;
  [key: string]: any;
}

export const DEFAULT_PIZZARIA_CONFIG_PREVIEW: PortalConfigPreview = {
  modal: 'pizzaria',
  permite_borda: true,
  permite_meio_a_meio: true,
};

export interface PortalParceiro {
  id: string;
  slug: string;
  nome: string;
  tipo_preview: PortalTipoPreview;
  config_preview?: PortalConfigPreview;
  cidade_base: string;
  cidades_atendidas: string[];
  descricao_curta: string;
  taxa_entrega_padrao: number;
  categoria: string;
  prazo_estimado: string;
  cor_primaria: string;
  cor_secundaria: string;
  logo_url: string | null;
  capa_url: string | null;
  favicon_url: string | null;
  ativo_no_portal: boolean;
  visivel_cliente?: boolean;
  origem: 'rpc' | 'empresa';
  raw?: Record<string, any>;
}

export interface PortalProduto {
  id: string;
  parceiro_id: string;
  nome: string;
  sku: string | null;
  descricao: string;
  categoria: string;
  preco: number;
  unidade: string;
  variacao: string | null;
  estoque_disponivel: number | null;
  disponivel: boolean;
  imagem_url: string | null;
  favorito: boolean;
  tamanho?: string | null;
  tempo_forno?: string | null;
  permite_meio_a_meio?: boolean;
  opcoes_borda?: string[];
  troca_vasilhame?: boolean;
  status_cilindro?: string | null;
  previsao_rota?: string | null;
  peso_medio?: string | null;
  limpeza_preparo?: string | null;
  lote?: string | null;
  raw?: Record<string, any>;
}

export interface CreatePortalParceiroInput {
  nome: string;
  slug: string;
  tipo_preview: PortalTipoPreview;
  config_preview?: PortalConfigPreview;
  cidade_base: string;
  cidades_atendidas: string[];
  descricao_curta: string;
  taxa_entrega_padrao: number;
}

export interface PortalProdutoUpsertInput {
  parceiro_id: string;
  produto_id?: string;
  nome: string;
  sku?: string | null;
  preco: number;
  unidade: string;
  categoria: string;
  estoque?: number | null;
  descricao?: string | null;
  imagem_url?: string | null;
  ativo?: boolean;
}

export interface PortalRpcResult<T> {
  ok: boolean;
  data?: T;
  error?: string;
  limitReached?: boolean;
  rawError?: any;
}

export interface PartnerSimpleCredentials {
  parceiro_id: string;
  slug: string;
  nome: string;
  login: string;
  senha: string;
  updated_at: string;
}

export function isValidUuid(raw?: string | null): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
    String(raw || '').trim()
  );
}

export function slugifyPartnerName(raw: string): string {
  return String(raw || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
}

/**
 * Gera login simplificado: primeiro nome da loja, minúsculo, sem espaços nem acentos.
 * Ex.: "Pinhais Gás" -> "pinhais"
 */
export function deriveDefaultPartnerLogin(storeName: string): string {
  const firstWord = String(storeName || '').trim().split(/\s+/)[0] || '';
  return firstWord
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '')
    .slice(0, 32);
}

export function normalizePartnerLogin(raw: string): string {
  return String(raw || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9._-]/g, '')
    .slice(0, 32);
}

export function isValidSimplePassword(raw: string): boolean {
  const clean = String(raw || '').trim();
  return clean.length >= 4 && clean.length <= 6;
}

export function normalizeTipoPreview(
  raw?: string | null,
  fallbackText?: string | null
): PortalTipoPreview {
  const val = String(raw || '').trim().toLowerCase();
  if (val === 'pizzaria' || val === 'pizza' || val === 'pizzarias') return 'pizzaria';
  if (
    val === 'distribuidora_gas' ||
    val === 'gas' ||
    val === 'distribuidora' ||
    val === 'gas_agua' ||
    val === 'agua'
  ) {
    return 'distribuidora_gas';
  }
  if (val === 'aviario' || val === 'aviarios' || val === 'frango' || val === 'caipira') {
    return 'aviario';
  }
  if (val === 'padrao' || val === 'default' || val === 'geral') return 'padrao';

  const text = String(fallbackText || '').trim().toLowerCase();
  if (text.includes('pizza') || text.includes('forno')) return 'pizzaria';
  if (
    text.includes('gás') ||
    text.includes('gas') ||
    text.includes('botij') ||
    text.includes('água') ||
    text.includes('agua') ||
    text.includes('distribuidora')
  ) {
    return 'distribuidora_gas';
  }
  if (
    text.includes('aviário') ||
    text.includes('aviario') ||
    text.includes('caipira') ||
    text.includes('frango')
  ) {
    return 'aviario';
  }
  return 'padrao';
}

export function getTipoPreviewMeta(tipo: PortalTipoPreview) {
  return (
    PORTAL_TIPO_PREVIEW_OPTIONS.find((o) => o.value === tipo) ??
    PORTAL_TIPO_PREVIEW_OPTIONS[PORTAL_TIPO_PREVIEW_OPTIONS.length - 1]
  );
}

function getDefaultColorsForType(tipo: PortalTipoPreview): {
  cor_primaria: string;
  cor_secundaria: string;
  prazo_estimado: string;
} {
  switch (tipo) {
    case 'pizzaria':
      return { cor_primaria: '#C2410C', cor_secundaria: '#7C2D12', prazo_estimado: '40–55 min' };
    case 'distribuidora_gas':
      return { cor_primaria: '#0369A1', cor_secundaria: '#0C4A6E', prazo_estimado: '25–40 min' };
    case 'aviario':
      return { cor_primaria: '#166534', cor_secundaria: '#0F3F26', prazo_estimado: 'Entrega regional' };
    default:
      return { cor_primaria: '#0052FF', cor_secundaria: '#1E293B', prazo_estimado: 'Entrega local' };
  }
}

function extractArray(payload: any, keys: string[]): any[] {
  if (Array.isArray(payload)) return payload;
  if (payload && typeof payload === 'object') {
    for (const k of keys) {
      if (Array.isArray(payload[k])) return payload[k];
    }
    if (payload.data && typeof payload.data === 'object') {
      return extractArray(payload.data, keys);
    }
  }
  return [];
}

function normalizeCitiesArray(raw: any, fallbackCity?: string): string[] {
  if (Array.isArray(raw)) {
    const clean = raw.map((c) => String(c || '').trim()).filter(Boolean);
    if (clean.length > 0) return Array.from(new Set(clean));
  }
  if (typeof raw === 'string' && raw.trim()) {
    const clean = raw
      .replace(/^\{|\}$/g, '')
      .split(',')
      .map((c) => c.replace(/^"|"$/g, '').trim())
      .filter(Boolean);
    if (clean.length > 0) return Array.from(new Set(clean));
  }
  if (fallbackCity && fallbackCity.trim()) return [fallbackCity.trim()];
  return ['Pinhais'];
}

export function normalizePortalParceiro(row: any): PortalParceiro | null {
  if (!row || typeof row !== 'object') return null;
  const id = String(row.id || row.parceiro_id || row.empresa_id || '').trim();
  const nome = String(row.nome || row.nome_fantasia || '').trim();
  const slug = String(row.slug || slugifyPartnerName(nome)).trim().toLowerCase();
  if (!id || !slug) return null;

  const tipo = normalizeTipoPreview(
    row.tipo_preview || row.segmento || row.tipo,
    `${nome} ${row.descricao_curta || row.descricao || ''} ${row.categoria || ''}`
  );
  const defaults = getDefaultColorsForType(tipo);
  const cidadeBase = String(row.cidade_base || row.cidade || PORTAL_CITIES[0]).trim();
  const cidades = normalizeCitiesArray(row.cidades_atendidas, cidadeBase);
  const taxa = Number(row.taxa_entrega_padrao ?? row.taxa_entrega ?? 0);
  const tipoMeta = getTipoPreviewMeta(tipo);

  const rawCfgPreview =
    row.config_preview && typeof row.config_preview === 'object'
      ? (row.config_preview as PortalConfigPreview)
      : undefined;
  const resolvedConfigPreview: PortalConfigPreview | undefined =
    tipo === 'pizzaria'
      ? {
          ...DEFAULT_PIZZARIA_CONFIG_PREVIEW,
          ...(rawCfgPreview || {}),
          modal: rawCfgPreview?.modal || 'pizzaria',
          permite_borda: rawCfgPreview?.permite_borda ?? true,
          permite_meio_a_meio: rawCfgPreview?.permite_meio_a_meio ?? true,
        }
      : rawCfgPreview;

  return {
    id,
    slug,
    nome: nome || slug,
    tipo_preview: tipo,
    config_preview: resolvedConfigPreview,
    cidade_base: cidadeBase,
    cidades_atendidas: cidades,
    descricao_curta:
      String(row.descricao_curta || row.descricao || '').trim() ||
      'Loja parceira com entrega na região.',
    taxa_entrega_padrao: Number.isFinite(taxa) ? Math.max(0, taxa) : 0,
    categoria: String(row.categoria || tipoMeta.categoriaPadrao).trim(),
    prazo_estimado: String(row.prazo_estimado || defaults.prazo_estimado).trim(),
    cor_primaria: String(row.cor_primaria || defaults.cor_primaria).trim(),
    cor_secundaria: String(row.cor_secundaria || defaults.cor_secundaria).trim(),
    logo_url: row.logo_url || null,
    capa_url: row.capa_url || row.seo_imagem_url || null,
    favicon_url: row.favicon_url || null,
    ativo_no_portal: row.ativo_no_portal !== false && row.ativo !== false,
    visivel_cliente:
      typeof row.visivel === 'boolean'
        ? row.visivel
        : typeof row.visivel_cliente === 'boolean'
          ? row.visivel_cliente
          : undefined,
    origem: 'rpc',
    raw: row,
  };
}

export function normalizePortalProduto(
  row: any,
  parceiroId: string
): PortalProduto | null {
  if (!row || typeof row !== 'object') return null;
  const id = String(row.id || row.produto_id || '').trim();
  const nome = String(row.nome || row.titulo || '').trim();
  if (!id || !nome) return null;

  const meta =
    row.metadata_segmento && typeof row.metadata_segmento === 'object'
      ? row.metadata_segmento
      : row.metadata && typeof row.metadata === 'object'
        ? row.metadata
        : row.detalhes && typeof row.detalhes === 'object'
          ? row.detalhes
          : {};

  const categoriaResolved = String(
    row.categoria_nome ||
      row.metadata_segmento?.categoria_informada ||
      meta.categoria_informada ||
      row.categoria ||
      'Geral'
  ).trim();

  const precoNum = Number(row.preco ?? row.preco_venda ?? row.valor ?? 0);
  const estoqueRaw =
    row.estoque_atual ?? row.estoque ?? row.quantidade_disponivel ?? null;
  const estoqueNum =
    estoqueRaw === null || estoqueRaw === undefined || estoqueRaw === ''
      ? null
      : Number(estoqueRaw);

  const opcoesBordaRaw = row.opcoes_borda ?? meta.opcoes_borda ?? null;
  const opcoesBorda = Array.isArray(opcoesBordaRaw)
    ? opcoesBordaRaw.map((b) => String(b).trim()).filter(Boolean)
    : undefined;

  return {
    id,
    parceiro_id: String(row.parceiro_id || parceiroId),
    nome,
    sku: row.sku ? String(row.sku).trim() : null,
    descricao: String(row.descricao || row.descricao_curta || '').trim(),
    categoria: categoriaResolved || 'Geral',
    preco: Number.isFinite(precoNum) ? Math.max(0, precoNum) : 0,
    unidade: String(row.unidade || 'un').trim(),
    variacao: row.variacao ? String(row.variacao) : null,
    estoque_disponivel:
      estoqueNum !== null && Number.isFinite(estoqueNum) ? estoqueNum : null,
    disponivel: row.disponivel !== false && row.ativo !== false,
    imagem_url: row.imagem_url || row.foto_url || null,
    favorito: Boolean(row.favorito ?? row.is_favorito ?? row.favoritado ?? false),
    tamanho: row.tamanho || meta.tamanho || row.variacao || null,
    tempo_forno: row.tempo_forno || meta.tempo_forno || null,
    permite_meio_a_meio:
      row.permite_meio_a_meio ?? meta.permite_meio_a_meio ?? undefined,
    opcoes_borda: opcoesBorda,
    troca_vasilhame: row.troca_vasilhame ?? meta.troca_vasilhame ?? undefined,
    status_cilindro: row.status_cilindro || meta.status_cilindro || null,
    previsao_rota: row.previsao_rota || meta.previsao_rota || null,
    peso_medio: row.peso_medio || meta.peso_medio || null,
    limpeza_preparo: row.limpeza_preparo || meta.limpeza_preparo || null,
    lote: row.lote || meta.lote || null,
    raw: row,
  };
}

export function isFavoritesLimitError(err: any): boolean {
  const msg = String(err?.message || err?.details || err?.hint || err || '')
    .toLowerCase();
  const code = String(err?.code || '').toUpperCase();
  if (
    msg.includes('limite') ||
    msg.includes('limit') ||
    msg.includes('máximo') ||
    msg.includes('maximo') ||
    msg.includes('max ') ||
    msg.includes('até 5') ||
    msg.includes('ate 5') ||
    msg.includes('apenas 5') ||
    (msg.includes('favorit') && msg.includes('5'))
  ) {
    return true;
  }
  if (code === '23514' || code === 'P0001') {
    if (msg.includes('favorit') || msg.includes('5')) return true;
  }
  return false;
}

function formatRpcErrorMessage(err: any, fallback: string): string {
  const raw = String(err?.message || err?.details || err?.hint || '').trim();
  if (!raw) return fallback;
  return raw;
}

// ============================================================================
// 1. CRIAR PARCEIRO ISOLADO
// ============================================================================
export async function portalCriarParceiro(
  input: CreatePortalParceiroInput
): Promise<PortalRpcResult<PortalParceiro>> {
  const nome = input.nome.trim();
  const slug = slugifyPartnerName(input.slug || input.nome);
  if (!nome) return { ok: false, error: 'Informe o nome do parceiro.' };
  if (!slug) return { ok: false, error: 'Informe um slug válido.' };

  const cidades = Array.from(
    new Set(
      [input.cidade_base, ...(input.cidades_atendidas || [])]
        .map((c) => String(c || '').trim())
        .filter(Boolean)
    )
  );
  const taxa = Math.max(0, Number(input.taxa_entrega_padrao) || 0);

  try {
    const { data, error } = await supabase.rpc('portal_criar_parceiro', {
      p_nome: nome,
      p_slug: slug,
      p_tipo_preview: input.tipo_preview,
      p_cidade_base: input.cidade_base.trim() || PORTAL_CITIES[0],
      p_cidades_atendidas: cidades,
      p_descricao_curta: input.descricao_curta.trim(),
      p_taxa_entrega_padrao: taxa,
    });

    if (error) {
      return {
        ok: false,
        error: formatRpcErrorMessage(
          error,
          'Não foi possível criar o parceiro no portal.'
        ),
        rawError: error,
      };
    }

    const rawRow = Array.isArray(data)
      ? data[0]
      : data && typeof data === 'object' && 'parceiro' in data
        ? (data as any).parceiro
        : data && typeof data === 'object' && ('id' in data || 'parceiro_id' in data)
          ? data
          : typeof data === 'string'
            ? {
                id: data,
                nome,
                slug,
                tipo_preview: input.tipo_preview,
                cidade_base: input.cidade_base,
                cidades_atendidas: cidades,
                descricao_curta: input.descricao_curta,
                taxa_entrega_padrao: taxa,
              }
            : null;

    if (!rawRow) {
      return {
        ok: false,
        error: 'O servidor não retornou o parceiro_id criado.',
        rawError: data,
      };
    }

    const normalized = normalizePortalParceiro(rawRow);
    if (!normalized) {
      return {
        ok: false,
        error: 'Resposta inesperada ao criar parceiro.',
        rawError: data,
      };
    }

    if (input.tipo_preview === 'pizzaria') {
      const mergedPreview: PortalConfigPreview = {
        ...DEFAULT_PIZZARIA_CONFIG_PREVIEW,
        ...(input.config_preview || {}),
        modal: 'pizzaria',
        permite_borda: input.config_preview?.permite_borda ?? true,
        permite_meio_a_meio: input.config_preview?.permite_meio_a_meio ?? true,
      };
      normalized.config_preview = mergedPreview;
      if (isValidUuid(normalized.id)) {
        void supabase
          .schema('parceiro_portal')
          .from('parceiros')
          .update({ config_preview: mergedPreview })
          .eq('id', normalized.id)
          .then(() => {});
      }
    }

    return { ok: true, data: normalized };
  } catch (err: any) {
    return {
      ok: false,
      error: formatRpcErrorMessage(err, 'Falha de conexão ao criar parceiro.'),
      rawError: err,
    };
  }
}

// ============================================================================
// 2. LISTAR PARCEIROS POR CIDADE
// ============================================================================
export async function portalListarParceiros(
  cidade?: string | null
): Promise<PortalRpcResult<PortalParceiro[]>> {
  const cleanCity = cidade ? String(cidade).trim() : null;
  try {
    const { data, error } = await supabase.rpc('portal_listar_parceiros', {
      p_cidade: cleanCity,
    });
    if (error) {
      return {
        ok: false,
        error: formatRpcErrorMessage(
          error,
          'Não foi possível listar parceiros da região.'
        ),
        rawError: error,
      };
    }
    const rows = extractArray(data, ['parceiros', 'items', 'data', 'rows']);
    const parsed = rows
      .map(normalizePortalParceiro)
      .filter((p): p is PortalParceiro => Boolean(p));
    return { ok: true, data: parsed };
  } catch (err: any) {
    return {
      ok: false,
      error: formatRpcErrorMessage(err, 'Falha de conexão ao listar parceiros.'),
      rawError: err,
    };
  }
}

// ============================================================================
// 2b. OBTER PARCEIRO POR SLUG (ISOLADO EM parceiro_portal)
// ============================================================================
export async function portalObterParceiroPorSlug(
  slug: string
): Promise<PortalRpcResult<PortalParceiro | null>> {
  const cleanSlug = String(slug || '').trim().toLowerCase();
  if (!cleanSlug) {
    return { ok: false, error: 'Slug do parceiro não informado.' };
  }

  try {
    const { data, error } = await supabase.rpc('portal_obter_parceiro_por_slug', {
      p_slug: cleanSlug,
    });
    if (error) {
      return {
        ok: false,
        error: formatRpcErrorMessage(
          error,
          'Não foi possível consultar o parceiro.'
        ),
        rawError: error,
      };
    }

    const rawRow = Array.isArray(data)
      ? data[0]
      : data && typeof data === 'object' && 'parceiro' in data
        ? (data as any).parceiro
        : data && typeof data === 'object' && 'data' in data && (data as any).data && typeof (data as any).data === 'object'
          ? (data as any).data
          : data && typeof data === 'object'
            ? data
            : null;

    if (!rawRow) {
      return { ok: true, data: null };
    }

    const normalized = normalizePortalParceiro(rawRow);
    return { ok: true, data: normalized || null };
  } catch (err: any) {
    return {
      ok: false,
      error: formatRpcErrorMessage(err, 'Falha de conexão ao buscar parceiro.'),
      rawError: err,
    };
  }
}

export function portalParceiroToEmpresaAtiva(parceiro: PortalParceiro): EmpresaAtiva {
  const rawWhatsapp = String(
    parceiro.raw?.whatsapp ||
      parceiro.raw?.whatsapp_oficial ||
      parceiro.raw?.telefone ||
      ''
  ).trim();
  const rawPix = String(parceiro.raw?.chave_pix || '').trim();
  const rawSlogan = String(parceiro.descricao_curta || '').trim();

  return {
    id: parceiro.id,
    nome: parceiro.nome,
    slug: parceiro.slug,
    logo_url: parceiro.logo_url || null,
    favicon_url: parceiro.favicon_url || parceiro.logo_url || null,
    cor_primaria: parceiro.cor_primaria || '#0052FF',
    cor_secundaria: parceiro.cor_secundaria || '#1E293B',
    seo_titulo: parceiro.nome,
    seo_descricao: rawSlogan || `Confira os produtos de ${parceiro.nome}.`,
    seo_imagem_url: parceiro.capa_url || null,
    whatsapp_oficial: rawWhatsapp || null,
    chave_pix: rawPix || null,
    metodos_pagamento: null,
    modulos_ativos: {
      pedidos: false,
      entregas: false,
      clientes: false,
      produtos: true,
      grade_variacoes: false,
      etiquetas: false,
      pdv: false,
      financeiro: false,
      fiado_revenda: false,
      crediario: false,
      comissoes: false,
      crm_remarketing: false,
      loja_virtual: true,
    },
    status_assinatura: 'ativa',
    valor_mensalidade: null,
    proximo_vencimento: null,
    dominio_customizado: null,
    loja_descricao: rawSlogan || null,
    loja_modalidade: 'regional',
    loja_checkout_config: null,
    loja_frete_config: null,
    loja_aparencia_config: {
      slogan: rawSlogan,
      banner_url: parceiro.capa_url || '',
      mensagem_vazio_titulo: 'Catálogo em atualização',
      mensagem_vazio_descricao:
        'Esta loja parceira ainda não possui produtos disponíveis no catálogo online.',
    },
    loja_personalizacao_ativa: true,
  };
}

export function portalProdutoToProduto(item: PortalProduto): Produto {
  const estoqueVal =
    item.estoque_disponivel === null || item.estoque_disponivel === undefined
      ? item.disponivel
        ? 999
        : 0
      : Math.max(0, Number(item.estoque_disponivel) || 0);

  return {
    id: item.id,
    nome: item.nome,
    variacao: item.variacao || item.unidade || null,
    tipo_produto: 'raiz',
    produto_raiz_id: null,
    quantidade_por_kit: 1,
    preco_venda: Math.max(0, Number(item.preco) || 0),
    preco_custo: 0,
    estoque_atual: estoqueVal,
    ativo: item.disponivel !== false,
    exibir_loja_virtual: item.disponivel !== false,
    imagem_url: item.imagem_url || null,
    categoria: item.categoria || null,
    descricao: item.descricao || null,
    created_at: String(item.raw?.created_at || new Date().toISOString()),
  } as Produto;
}

// ============================================================================
// 3. ATUALIZAR MÍDIA DO PARCEIRO (CAPA / LOGO / FAVICON)
// ============================================================================
export async function portalAtualizarMidiaParceiro(params: {
  parceiro_id: string;
  logo_url?: string | null;
  capa_url?: string | null;
  favicon_url?: string | null;
}): Promise<PortalRpcResult<any>> {
  const pId = String(params.parceiro_id || '').trim();
  if (!isValidUuid(pId)) {
    return { ok: false, error: 'parceiro_id inválido (UUID obrigatório).' };
  }

  try {
    const { data, error } = await supabase.rpc('portal_atualizar_midia_parceiro', {
      p_parceiro_id: pId,
      p_logo_url: params.logo_url ?? null,
      p_capa_url: params.capa_url ?? null,
    });

    if (error) {
      // Exibe o erro real retornado pelo Supabase — sem falha silenciosa
      return {
        ok: false,
        error: formatRpcErrorMessage(
          error,
          'Erro ao salvar mídia do parceiro no Supabase.'
        ),
        rawError: error,
      };
    }

    return { ok: true, data };
  } catch (err: any) {
    return {
      ok: false,
      error: formatRpcErrorMessage(err, 'Falha de conexão ao salvar mídia.'),
      rawError: err,
    };
  }
}

// ============================================================================
// 4. CRUD DE PRODUTOS ISOLADOS DO PARCEIRO (EXCLUSIVO POR parceiro_id UUID)
// ============================================================================
export async function portalListarProdutosParceiro(
  parceiroId: string
): Promise<PortalRpcResult<PortalProduto[]>> {
  const cleanId = String(parceiroId || '').trim();
  if (!cleanId) return { ok: false, error: 'Parceiro inválido.' };
  if (!isValidUuid(cleanId)) {
    return { ok: false, error: `parceiro_id inválido para consulta (${cleanId}).` };
  }

  try {
    const { data, error } = await supabase.rpc('portal_listar_produtos_parceiro', {
      p_parceiro_id: cleanId,
    });
    if (error) {
      return {
        ok: false,
        error: formatRpcErrorMessage(
          error,
          'Não foi possível carregar os produtos deste parceiro.'
        ),
        rawError: error,
      };
    }
    const rows = Array.isArray(data)
      ? data
      : extractArray(data, ['produtos', 'itens', 'items', 'data', 'rows']);
    const parsed = rows
      .map((r) => normalizePortalProduto(r, cleanId))
      .filter((p): p is PortalProduto => Boolean(p));
    return { ok: true, data: parsed };
  } catch (err: any) {
    return {
      ok: false,
      error: formatRpcErrorMessage(err, 'Falha de conexão ao listar produtos.'),
      rawError: err,
    };
  }
}

export async function portalCriarProdutoParceiro(
  input: PortalProdutoUpsertInput
): Promise<PortalRpcResult<PortalProduto>> {
  const pId = String(input.parceiro_id || '').trim();
  if (!isValidUuid(pId)) {
    return { ok: false, error: 'parceiro_id inválido (UUID obrigatório).' };
  }
  if (!input.nome.trim()) {
    return { ok: false, error: 'Informe o nome do produto.' };
  }

  try {
    const { data, error } = await supabase.rpc('portal_criar_produto_parceiro', {
      p_parceiro_id: pId,
      p_nome: input.nome.trim(),
      p_sku: input.sku?.trim() || null,
      p_preco: Math.max(0, Number(input.preco) || 0),
      p_unidade: input.unidade.trim() || 'un',
      p_categoria: input.categoria.trim() || 'Geral',
      p_estoque:
        input.estoque === null || input.estoque === undefined
          ? 0
          : Math.max(0, Number(input.estoque) || 0),
      p_descricao: input.descricao?.trim() || null,
      p_imagem_url: input.imagem_url?.trim() || null,
    });

    if (error) {
      return {
        ok: false,
        error: formatRpcErrorMessage(
          error,
          'Erro ao criar produto no Supabase.'
        ),
        rawError: error,
      };
    }

    const rawRow = Array.isArray(data)
      ? data[0]
      : data && typeof data === 'object' && 'produto' in data
        ? (data as any).produto
        : data && typeof data === 'object'
          ? data
          : typeof data === 'string'
            ? {
                id: data,
                parceiro_id: pId,
                nome: input.nome.trim(),
                sku: input.sku?.trim() || null,
                preco: input.preco,
                unidade: input.unidade,
                categoria: input.categoria,
                estoque_atual: input.estoque ?? 0,
                descricao: input.descricao || '',
                imagem_url: input.imagem_url || null,
              }
            : null;

    const normalized = normalizePortalProduto(rawRow, pId);
    if (!normalized) {
      return {
        ok: true,
        data: {
          id: String((rawRow as any)?.id || (rawRow as any)?.produto_id || ''),
          parceiro_id: pId,
          nome: input.nome.trim(),
          sku: input.sku?.trim() || null,
          descricao: input.descricao?.trim() || '',
          categoria: input.categoria.trim() || 'Geral',
          preco: Math.max(0, Number(input.preco) || 0),
          unidade: input.unidade.trim() || 'un',
          variacao: null,
          estoque_disponivel: input.estoque ?? 0,
          disponivel: true,
          imagem_url: input.imagem_url?.trim() || null,
          favorito: false,
        },
      };
    }
    return { ok: true, data: normalized };
  } catch (err: any) {
    return {
      ok: false,
      error: formatRpcErrorMessage(err, 'Falha de conexão ao criar produto.'),
      rawError: err,
    };
  }
}

export async function portalAtualizarProdutoParceiro(
  input: PortalProdutoUpsertInput & { produto_id: string }
): Promise<PortalRpcResult<PortalProduto>> {
  const pId = String(input.parceiro_id || '').trim();
  const prodId = String(input.produto_id || '').trim();
  if (!isValidUuid(pId) || !isValidUuid(prodId)) {
    return { ok: false, error: 'parceiro_id ou produto_id inválido (UUID obrigatório).' };
  }

  try {
    const { data, error } = await supabase.rpc('portal_atualizar_produto_parceiro', {
      p_parceiro_id: pId,
      p_produto_id: prodId,
      p_nome: input.nome.trim(),
      p_sku: input.sku?.trim() || null,
      p_preco: Math.max(0, Number(input.preco) || 0),
      p_unidade: input.unidade.trim() || 'un',
      p_categoria: input.categoria.trim() || 'Geral',
      p_estoque:
        input.estoque === null || input.estoque === undefined
          ? 0
          : Math.max(0, Number(input.estoque) || 0),
      p_descricao: input.descricao?.trim() || null,
      p_imagem_url: input.imagem_url?.trim() || null,
      p_ativo: input.ativo !== false,
    });

    if (error) {
      return {
        ok: false,
        error: formatRpcErrorMessage(
          error,
          'Erro ao atualizar produto no Supabase.'
        ),
        rawError: error,
      };
    }

    const rawRow = Array.isArray(data)
      ? data[0]
      : data && typeof data === 'object' && 'produto' in data
        ? (data as any).produto
        : data;
    const normalized = normalizePortalProduto(
      rawRow || {
        id: prodId,
        parceiro_id: pId,
        nome: input.nome,
        sku: input.sku,
        preco: input.preco,
        unidade: input.unidade,
        categoria: input.categoria,
        estoque_atual: input.estoque,
        descricao: input.descricao,
        imagem_url: input.imagem_url,
        ativo: input.ativo !== false,
      },
      pId
    );
    return { ok: true, data: normalized || undefined };
  } catch (err: any) {
    return {
      ok: false,
      error: formatRpcErrorMessage(err, 'Falha de conexão ao atualizar produto.'),
      rawError: err,
    };
  }
}

export async function portalExcluirProdutoParceiro(
  parceiroId: string,
  produtoId: string
): Promise<PortalRpcResult<boolean>> {
  const pId = String(parceiroId || '').trim();
  const prodId = String(produtoId || '').trim();
  if (!isValidUuid(pId) || !isValidUuid(prodId)) {
    return { ok: false, error: 'parceiro_id ou produto_id inválido (UUID obrigatório).' };
  }

  try {
    const { error } = await supabase.rpc('portal_excluir_produto_parceiro', {
      p_parceiro_id: pId,
      p_produto_id: prodId,
    });

    if (error) {
      return {
        ok: false,
        error: formatRpcErrorMessage(
          error,
          'Erro ao excluir produto no Supabase.'
        ),
        rawError: error,
      };
    }
    return { ok: true, data: true };
  } catch (err: any) {
    return {
      ok: false,
      error: formatRpcErrorMessage(err, 'Falha de conexão ao excluir produto.'),
      rawError: err,
    };
  }
}

// ============================================================================
// 4b. CRIAR PEDIDO REAL DO PARCEIRO (ISOLADO EM parceiro_portal, status em_analise)
// ============================================================================
export interface PortalPedidoItemInput {
  produto_id?: string | null;
  nome: string;
  quantidade: number;
  preco_unitario: number;
  subtotal: number;
  detalhes?: Record<string, any> | null;
}

export interface PortalCriarPedidoParceiroInput {
  parceiro_id: string;
  cliente_nome: string;
  cliente_telefone: string;
  endereco_resumo: string;
  itens: PortalPedidoItemInput[];
  forma_pagamento: 'pix' | 'cartao' | 'dinheiro';
  subtotal: number;
  taxa_entrega: number;
  total: number;
}

export interface PortalPedidoCriado {
  id: string;
  codigo_entrega: string;
  codigo_curto: string;
  status: string;
  raw?: any;
}

export async function portalCriarPedidoParceiro(
  input: PortalCriarPedidoParceiroInput
): Promise<PortalRpcResult<PortalPedidoCriado>> {
  const pId = String(input.parceiro_id || '').trim();
  if (!isValidUuid(pId)) {
    return { ok: false, error: 'parceiro_id inválido (UUID obrigatório).' };
  }
  if (!input.cliente_nome.trim()) {
    return { ok: false, error: 'Informe seu nome para enviar o pedido.' };
  }
  if (!Array.isArray(input.itens) || input.itens.length === 0) {
    return { ok: false, error: 'Adicione pelo menos um item ao pedido.' };
  }

  try {
    const { data, error } = await supabase.rpc('portal_criar_pedido_parceiro', {
      p_parceiro_id: pId,
      p_cliente_nome: input.cliente_nome.trim(),
      p_cliente_telefone: input.cliente_telefone.trim(),
      p_endereco_resumo: input.endereco_resumo.trim(),
      p_itens: input.itens,
      p_forma_pagamento: input.forma_pagamento,
      p_subtotal: Number(Math.max(0, Number(input.subtotal) || 0).toFixed(2)),
      p_taxa_entrega: Number(Math.max(0, Number(input.taxa_entrega) || 0).toFixed(2)),
      p_total: Number(Math.max(0, Number(input.total) || 0).toFixed(2)),
    });

    if (error) {
      return {
        ok: false,
        error: formatRpcErrorMessage(
          error,
          'Não foi possível registrar seu pedido na loja parceira.'
        ),
        rawError: error,
      };
    }

    const row = Array.isArray(data)
      ? data[0]
      : data && typeof data === 'object' && 'pedido' in data
        ? (data as any).pedido
        : data && typeof data === 'object'
          ? data
          : typeof data === 'string'
            ? { id: data }
            : {};

    const id = String(row?.id || row?.pedido_id || `ped-${Date.now()}`).trim();
    const codigoEntrega = String(
      row?.codigo_entrega ||
        row?.codigo ||
        row?.codigo_curto ||
        row?.numero_pedido ||
        id.slice(-4).toUpperCase()
    ).trim();
    const codigoCurto = String(row?.codigo_curto || codigoEntrega).trim();
    const status = String(row?.status || 'em_analise').trim();

    return {
      ok: true,
      data: {
        id,
        codigo_entrega: codigoEntrega,
        codigo_curto: codigoCurto,
        status,
        raw: data,
      },
    };
  } catch (err: any) {
    return {
      ok: false,
      error: formatRpcErrorMessage(err, 'Falha de conexão ao enviar o pedido.'),
      rawError: err,
    };
  }
}

// ============================================================================
// 4c. CRM DE CLIENTES DO PARCEIRO (ISOLADO POR parceiro_id)
// ============================================================================
export interface PortalClienteParceiro {
  id: string;
  nome: string;
  telefone: string;
  ultimo_endereco: string;
  total_pedidos: number;
  total_gasto: number;
  ultimo_pedido_em: string | null;
  ultimo_pedido_codigo?: string | null;
  ultimo_pedido_total?: number | null;
  ultimo_pedido_itens?: string | null;
}

export async function portalListarClientesParceiro(
  parceiroId: string
): Promise<PortalRpcResult<PortalClienteParceiro[]>> {
  const pId = String(parceiroId || '').trim();
  if (!isValidUuid(pId)) {
    return { ok: false, error: 'parceiro_id inválido (UUID obrigatório).' };
  }

  try {
    const { data, error } = await supabase.rpc('portal_listar_clientes_parceiro', {
      p_parceiro_id: pId,
    });
    if (error) {
      return {
        ok: false,
        error: formatRpcErrorMessage(
          error,
          'Não foi possível carregar os clientes deste parceiro.'
        ),
        rawError: error,
      };
    }

    const rows = extractArray(data, ['clientes', 'items', 'data', 'rows']);
    const mapped: PortalClienteParceiro[] = rows.map((r: any, idx: number) => ({
      id: String(r?.id || r?.cliente_id || r?.cliente_telefone || `cli-${idx}`),
      nome: String(r?.nome || r?.cliente_nome || 'Cliente').trim(),
      telefone: String(r?.telefone || r?.cliente_telefone || r?.whatsapp || '').trim(),
      ultimo_endereco: String(
        r?.ultimo_endereco || r?.endereco_resumo || r?.endereco || 'Não informado'
      ).trim(),
      total_pedidos: Math.max(0, Number(r?.total_pedidos ?? r?.qtd_pedidos ?? 0) || 0),
      total_gasto: Math.max(0, Number(r?.total_gasto ?? r?.valor_total_gasto ?? 0) || 0),
      ultimo_pedido_em: r?.ultimo_pedido_em || r?.ultimo_pedido || r?.updated_at || null,
      ultimo_pedido_codigo: r?.ultimo_pedido_codigo || r?.codigo_entrega || null,
      ultimo_pedido_total:
        r?.ultimo_pedido_total !== undefined && r?.ultimo_pedido_total !== null
          ? Number(r.ultimo_pedido_total)
          : null,
      ultimo_pedido_itens: r?.ultimo_pedido_itens || null,
    }));

    return { ok: true, data: mapped };
  } catch (err: any) {
    return {
      ok: false,
      error: formatRpcErrorMessage(err, 'Falha de conexão ao buscar clientes.'),
      rawError: err,
    };
  }
}

export async function portalListarPedidosParceiroReal(
  parceiroId: string
): Promise<PortalRpcResult<any[]>> {
  const pId = String(parceiroId || '').trim();
  if (!isValidUuid(pId)) {
    return { ok: false, error: 'parceiro_id inválido.' };
  }
  try {
    const { data, error } = await supabase
      .schema('parceiro_portal')
      .from('pedidos')
      .select('*')
      .eq('parceiro_id', pId)
      .order('created_at', { ascending: false })
      .limit(100);
    if (error) {
      return {
        ok: false,
        error: formatRpcErrorMessage(error, 'Erro ao consultar pedidos do parceiro.'),
        rawError: error,
      };
    }
    return { ok: true, data: Array.isArray(data) ? data : [] };
  } catch (err: any) {
    return {
      ok: false,
      error: formatRpcErrorMessage(err, 'Falha de conexão ao listar pedidos.'),
      rawError: err,
    };
  }
}

// ============================================================================
// 5. VISIBILIDADE & FAVORITOS DO CLIENTE
// ============================================================================
export async function portalToggleParceiroCliente(
  clienteId: string,
  parceiroId: string,
  visivel: boolean
): Promise<PortalRpcResult<{ visivel: boolean; raw?: any }>> {
  const cId = String(clienteId || '').trim();
  const pId = String(parceiroId || '').trim();
  if (!cId || !pId) {
    return { ok: false, error: 'Cliente ou parceiro inválido.' };
  }

  try {
    const { data, error } = await supabase.rpc('portal_toggle_parceiro_cliente', {
      p_cliente_id: cId,
      p_parceiro_id: pId,
      p_visivel: Boolean(visivel),
    });
    if (error) {
      return {
        ok: false,
        error: formatRpcErrorMessage(
          error,
          'Não foi possível atualizar a visibilidade deste parceiro.'
        ),
        rawError: error,
      };
    }
    const nextVisivel =
      typeof data === 'boolean'
        ? data
        : typeof (data as any)?.visivel === 'boolean'
          ? Boolean((data as any).visivel)
          : Boolean(visivel);
    return { ok: true, data: { visivel: nextVisivel, raw: data } };
  } catch (err: any) {
    return {
      ok: false,
      error: formatRpcErrorMessage(err, 'Falha de conexão ao atualizar painel.'),
      rawError: err,
    };
  }
}

export async function portalSeedFavoritos(
  clienteId: string,
  parceiroId: string
): Promise<PortalRpcResult<string[]>> {
  const cId = String(clienteId || '').trim();
  const pId = String(parceiroId || '').trim();
  if (!cId || !pId) return { ok: false, error: 'Cliente ou parceiro inválido.' };

  try {
    const { data, error } = await supabase.rpc('portal_seed_favoritos', {
      p_cliente_id: cId,
      p_parceiro_id: pId,
    });
    if (error) {
      return {
        ok: false,
        error: formatRpcErrorMessage(error, 'Não foi possível carregar favoritos.'),
        rawError: error,
      };
    }
    const list = extractArray(data, ['favoritos', 'produto_ids', 'produtos', 'data']);
    const ids = list
      .map((item) =>
        typeof item === 'string'
          ? item
          : String(item?.produto_id || item?.id || '').trim()
      )
      .filter(Boolean);
    return { ok: true, data: Array.from(new Set(ids)).slice(0, FAVORITOS_MAX_POR_PARCEIRO) };
  } catch (err: any) {
    return {
      ok: false,
      error: formatRpcErrorMessage(err, 'Falha de conexão ao carregar favoritos.'),
      rawError: err,
    };
  }
}

export async function portalToggleFavorito(
  clienteId: string,
  parceiroId: string,
  produtoId: string
): Promise<PortalRpcResult<{ favorito: boolean; totalFavoritos?: number; raw?: any }>> {
  const cId = String(clienteId || '').trim();
  const pId = String(parceiroId || '').trim();
  const prodId = String(produtoId || '').trim();
  if (!cId || !pId || !prodId) {
    return { ok: false, error: 'Parâmetros inválidos para atualizar favorito.' };
  }

  try {
    const { data, error } = await supabase.rpc('portal_toggle_favorito', {
      p_cliente_id: cId,
      p_parceiro_id: pId,
      p_produto_id: prodId,
    });
    if (error) {
      const limitHit = isFavoritesLimitError(error);
      return {
        ok: false,
        limitReached: limitHit,
        error: limitHit
          ? 'Limite atingido: você pode marcar no máximo 5 produtos favoritos por parceiro. Remova um favorito para adicionar outro.'
          : formatRpcErrorMessage(error, 'Não foi possível atualizar favorito.'),
        rawError: error,
      };
    }

    const payload = data as any;
    const isFav =
      typeof payload === 'boolean'
        ? payload
        : typeof payload?.favorito === 'boolean'
          ? payload.favorito
          : typeof payload?.is_favorito === 'boolean'
            ? payload.is_favorito
            : typeof payload?.added === 'boolean'
              ? payload.added
              : payload?.acao === 'removido' || payload?.action === 'removed'
                ? false
                : true;
    const total =
      typeof payload?.total_favoritos === 'number'
        ? payload.total_favoritos
        : typeof payload?.total === 'number'
          ? payload.total
          : undefined;

    return { ok: true, data: { favorito: isFav, totalFavoritos: total, raw: data } };
  } catch (err: any) {
    const limitHit = isFavoritesLimitError(err);
    return {
      ok: false,
      limitReached: limitHit,
      error: limitHit
        ? 'Limite atingido: você pode marcar no máximo 5 produtos favoritos por parceiro. Remova um favorito para adicionar outro.'
        : formatRpcErrorMessage(err, 'Falha de conexão ao atualizar favorito.'),
      rawError: err,
    };
  }
}

// ============================================================================
// 6. CREDENCIAIS SIMPLIFICADAS DO PARCEIRO (PRIMEIRO NOME + SENHA 4–6 DÍGITOS)
// Vinculadas EXCLUSIVAMENTE ao parceiro_id UUID real.
// ============================================================================
const SIMPLE_CREDENTIALS_KEY = 'lojaky_parceiro_credenciais_v1';

function readAllSimpleCredentials(): Record<string, PartnerSimpleCredentials> {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(SIMPLE_CREDENTIALS_KEY);
    if (!raw) return {};
    return (JSON.parse(raw) as Record<string, PartnerSimpleCredentials>) || {};
  } catch {
    return {};
  }
}

export function getPartnerSimpleCredentials(
  parceiroId: string
): PartnerSimpleCredentials | null {
  const all = readAllSimpleCredentials();
  return all[String(parceiroId || '').trim()] || null;
}

export function savePartnerSimpleCredentials(input: {
  parceiro_id: string;
  slug: string;
  nome: string;
  login: string;
  senha: string;
}): PartnerSimpleCredentials {
  const normalizedLogin = normalizePartnerLogin(input.login) || deriveDefaultPartnerLogin(input.nome);
  const cleanSenha = String(input.senha || '').trim();
  const record: PartnerSimpleCredentials = {
    parceiro_id: input.parceiro_id,
    slug: input.slug,
    nome: input.nome,
    login: normalizedLogin,
    senha: cleanSenha,
    updated_at: new Date().toISOString(),
  };

  if (typeof window !== 'undefined') {
    const all = readAllSimpleCredentials();
    all[input.parceiro_id] = record;
    window.localStorage.setItem(SIMPLE_CREDENTIALS_KEY, JSON.stringify(all));
  }

  return record;
}

export async function authenticatePartnerBySimpleLogin(
  loginRaw: string,
  senhaRaw: string
): Promise<PortalRpcResult<PartnerSimpleCredentials>> {
  const login = normalizePartnerLogin(loginRaw);
  const senha = String(senhaRaw || '').trim();
  if (!login || !senha) {
    return { ok: false, error: 'Informe o login da loja e a senha (4 a 6 dígitos).' };
  }

  // Valida nas credenciais cadastradas no painel (vinculadas ao parceiro_id UUID real)
  const all = readAllSimpleCredentials();
  const found = Object.values(all).find(
    (c) => normalizePartnerLogin(c.login) === login && c.senha === senha && isValidUuid(c.parceiro_id)
  );

  if (found) {
    return { ok: true, data: found };
  }

  return {
    ok: false,
    error: 'Login ou senha inválidos. Verifique as credenciais definidas no Admin Master.',
  };
}

// ============================================================================
// 7. DETECÇÃO DE CLIENTE EXISTENTE NA BASE LOJAKY
// ============================================================================
export function findAnyExistingLojakyCustomerSession(): CustomerSessionInfo | null {
  if (typeof window === 'undefined') return null;
  const prefixes = ['lojacq_store_session:', 'lojaki_customer_session_v1:'];
  let best: CustomerSessionInfo | null = null;
  let bestExpires = 0;

  try {
    for (let i = 0; i < window.localStorage.length; i++) {
      const key = window.localStorage.key(i);
      if (!key || !prefixes.some((p) => key.startsWith(p))) continue;
      const raw = window.localStorage.getItem(key);
      if (!raw) continue;
      try {
        const parsed = JSON.parse(raw) as Partial<CustomerSessionInfo>;
        if (!parsed?.clienteId || !parsed?.expiresAt) continue;
        const exp = Date.parse(parsed.expiresAt);
        if (!Number.isFinite(exp) || exp <= Date.now()) continue;
        if (exp > bestExpires) {
          bestExpires = exp;
          best = parsed as CustomerSessionInfo;
        }
      } catch {
        // ignore
      }
    }
  } catch {
    return null;
  }
  return best;
}

export async function lookupLojakyCustomerByPhone(rawPhone: string): Promise<{
  found: boolean;
  clienteId?: string;
  nome?: string;
  telefone?: string;
  cidade?: string | null;
  enderecoResumo?: string | null;
}> {
  const digits = String(rawPhone || '').replace(/\D/g, '');
  if (digits.length < 10) return { found: false };
  const suffix = digits.slice(-8);

  try {
    const { data, error } = await supabase
      .from('clientes')
      .select('id, nome, telefone, whatsapp, cidade, endereco, numero, bairro')
      .or(`telefone.ilike.%${suffix}%,whatsapp.ilike.%${suffix}%`)
      .limit(1);

    if (error || !Array.isArray(data) || data.length === 0) {
      return { found: false };
    }
    const row = data[0] as any;
    const addrParts = [row.endereco, row.numero].filter(Boolean).join(', ');
    const resumo = [addrParts, [row.bairro, row.cidade].filter(Boolean).join(', ')]
      .filter(Boolean)
      .join(' · ');

    return {
      found: true,
      clienteId: String(row.id),
      nome: String(row.nome || 'Cliente Lojaky'),
      telefone: String(row.telefone || row.whatsapp || digits),
      cidade: row.cidade ? String(row.cidade) : null,
      enderecoResumo: resumo || null,
    };
  } catch {
    return { found: false };
  }
}

export async function listRealPortalCustomers(): Promise<
  PortalRpcResult<
    {
      id: string;
      nome: string;
      telefone: string;
      cidade: string;
      endereco_resumo: string;
    }[]
  >
> {
  try {
    const { data, error } = await supabase
      .from('clientes')
      .select('id, nome, telefone, whatsapp, cidade, endereco, numero, bairro')
      .order('created_at', { ascending: false })
      .limit(50);

    if (error) {
      return {
        ok: false,
        error: formatRpcErrorMessage(error, 'Erro ao listar clientes reais do Supabase.'),
        rawError: error,
      };
    }

    const mapped = (data || []).map((row: any) => {
      const addrParts = [row.endereco, row.numero].filter(Boolean).join(', ');
      const resumo = [addrParts, [row.bairro, row.cidade].filter(Boolean).join(', ')]
        .filter(Boolean)
        .join(' · ');
      return {
        id: String(row.id),
        nome: String(row.nome || 'Cliente'),
        telefone: String(row.telefone || row.whatsapp || ''),
        cidade: String(row.cidade || ''),
        endereco_resumo: resumo || 'Endereço não informado',
      };
    });

    return { ok: true, data: mapped };
  } catch (err: any) {
    return {
      ok: false,
      error: formatRpcErrorMessage(err, 'Falha ao carregar clientes.'),
      rawError: err,
    };
  }
}

// ============================================================================
// PREFERÊNCIAS LOCAIS DE VISIBILIDADE E FAVORITOS (POR UUID REAL)
// ============================================================================
const PORTAL_VISIBILITY_KEY = 'lojaky_portal_cliente_visibilidade_v1';
const PORTAL_FAVS_KEY = 'lojaky_portal_favoritos_v1';

export function readLocalPartnerVisibilityMap(
  clienteId: string
): Record<string, boolean> {
  if (typeof window === 'undefined' || !clienteId) return {};
  try {
    const raw = window.localStorage.getItem(PORTAL_VISIBILITY_KEY);
    if (!raw) return {};
    const all = JSON.parse(raw) as Record<string, Record<string, boolean>>;
    return all?.[clienteId] || {};
  } catch {
    return {};
  }
}

export function saveLocalPartnerVisibility(
  clienteId: string,
  parceiroId: string,
  visivel: boolean
): void {
  if (typeof window === 'undefined' || !clienteId || !parceiroId) return;
  try {
    const raw = window.localStorage.getItem(PORTAL_VISIBILITY_KEY);
    const all = raw
      ? (JSON.parse(raw) as Record<string, Record<string, boolean>>)
      : {};
    all[clienteId] = {
      ...(all[clienteId] || {}),
      [parceiroId]: visivel,
    };
    window.localStorage.setItem(PORTAL_VISIBILITY_KEY, JSON.stringify(all));
  } catch {
    // ignore
  }
}

export function readLocalFavorites(
  clienteId: string,
  parceiroId: string
): string[] {
  if (typeof window === 'undefined' || !clienteId || !parceiroId) return [];
  try {
    const raw = window.localStorage.getItem(PORTAL_FAVS_KEY);
    if (!raw) return [];
    const all = JSON.parse(raw) as Record<string, string[]>;
    const key = `${clienteId}::${parceiroId}`;
    return Array.isArray(all?.[key]) ? all[key] : [];
  } catch {
    return [];
  }
}

export function saveLocalFavorites(
  clienteId: string,
  parceiroId: string,
  ids: string[]
): void {
  if (typeof window === 'undefined' || !clienteId || !parceiroId) return;
  try {
    const raw = window.localStorage.getItem(PORTAL_FAVS_KEY);
    const all = raw ? (JSON.parse(raw) as Record<string, string[]>) : {};
    const key = `${clienteId}::${parceiroId}`;
    all[key] = Array.from(new Set(ids)).slice(0, FAVORITOS_MAX_POR_PARCEIRO);
    window.localStorage.setItem(PORTAL_FAVS_KEY, JSON.stringify(all));
  } catch {
    // ignore
  }
}

const PORTAL_FAV_STORES_KEY = 'lojaky_favorite_stores_v1';

export function readLocalFavoriteStores(clienteKey: string): string[] {
  if (typeof window === 'undefined' || !clienteKey) return [];
  try {
    const raw = window.localStorage.getItem(PORTAL_FAV_STORES_KEY);
    if (!raw) return [];
    const all = JSON.parse(raw) as Record<string, string[]>;
    return Array.isArray(all?.[clienteKey]) ? all[clienteKey] : [];
  } catch {
    return [];
  }
}

export function toggleLocalFavoriteStore(
  clienteKey: string,
  parceiroId: string
): string[] {
  if (typeof window === 'undefined' || !clienteKey || !parceiroId) return [];
  try {
    const raw = window.localStorage.getItem(PORTAL_FAV_STORES_KEY);
    const all = raw ? (JSON.parse(raw) as Record<string, string[]>) : {};
    const current = new Set(Array.isArray(all[clienteKey]) ? all[clienteKey] : []);
    if (current.has(parceiroId)) {
      current.delete(parceiroId);
    } else {
      current.add(parceiroId);
    }
    const next = Array.from(current);
    all[clienteKey] = next;
    window.localStorage.setItem(PORTAL_FAV_STORES_KEY, JSON.stringify(all));
    return next;
  } catch {
    return [];
  }
}

export interface PortalWhatsappTemplatesInput {
  recebido: string;
  aceito: string;
  em_rota: string;
  concluido: string;
}

/**
 * Atualiza prazo padrão de entrega e mensagens prontas do WhatsApp da loja parceira
 * exclusivamente no `parceiro_portal` (zero impacto em Sabor Caipira ou outros parceiros).
 */
export async function portalAtualizarWhatsappParceiro(params: {
  parceiro_id: string;
  prazo_entrega_padrao: string;
  whatsapp_templates: PortalWhatsappTemplatesInput;
}): Promise<PortalRpcResult<any>> {
  const pId = String(params.parceiro_id || '').trim();
  if (!isValidUuid(pId)) {
    return { ok: false, error: 'parceiro_id inválido.' };
  }
  try {
    const { data, error } = await supabase.rpc('portal_atualizar_whatsapp_parceiro', {
      p_parceiro_id: pId,
      p_prazo_entrega_padrao: params.prazo_entrega_padrao.trim(),
      p_whatsapp_templates: params.whatsapp_templates,
    });
    if (error) {
      return {
        ok: false,
        error: formatRpcErrorMessage(
          error,
          'Não foi possível salvar mensagens de WhatsApp no banco.'
        ),
        rawError: error,
      };
    }
    return { ok: true, data };
  } catch (err: any) {
    return {
      ok: false,
      error: formatRpcErrorMessage(err, 'Falha de conexão ao salvar WhatsApp.'),
      rawError: err,
    };
  }
}

export interface PortalGlobalCustomerOrder {
  id: string;
  parceiro_id: string;
  parceiro_nome: string;
  parceiro_slug: string;
  codigo_entrega: string;
  status: string;
  created_at: string;
  total: number;
  forma_pagamento: string;
  endereco_resumo: string;
  itens: Array<{ nome: string; quantidade: number; subtotal?: number }>;
}

/**
 * Lista pedidos reais do cliente em qualquer loja do `parceiro_portal` pelo telefone normalizado.
 */
export async function portalListarPedidosClienteGlobal(
  telefone: string,
  parceirosMap?: Record<string, { nome: string; slug: string }>
): Promise<PortalRpcResult<PortalGlobalCustomerOrder[]>> {
  const digits = String(telefone || '').replace(/\D/g, '');
  if (digits.length < 10) {
    return { ok: true, data: [] };
  }
  const normalizedVariants = Array.from(
    new Set([digits, digits.startsWith('55') ? digits.slice(2) : `55${digits}`])
  );
  try {
    const { data, error } = await supabase
      .schema('parceiro_portal')
      .from('pedidos')
      .select(
        'id, parceiro_id, codigo_entrega, status, created_at, total, forma_pagamento, endereco_resumo, itens, cliente_telefone'
      )
      .in('cliente_telefone', normalizedVariants)
      .order('created_at', { ascending: false })
      .limit(100);
    if (error) {
      return {
        ok: false,
        error: formatRpcErrorMessage(error, 'Erro ao buscar pedidos da sua conta.'),
        rawError: error,
      };
    }
    const rows = Array.isArray(data) ? data : [];
    const mapped: PortalGlobalCustomerOrder[] = rows.map((row: any) => {
      const pInfo = parceirosMap?.[String(row.parceiro_id || '')];
      const rawItens = Array.isArray(row.itens) ? row.itens : [];
      return {
        id: String(row.id || ''),
        parceiro_id: String(row.parceiro_id || ''),
        parceiro_nome: pInfo?.nome || 'Loja Parceira',
        parceiro_slug: pInfo?.slug || '',
        codigo_entrega: String(
          row.codigo_entrega || String(row.id || '').slice(0, 6).toUpperCase()
        ),
        status: String(row.status || 'em_analise').toLowerCase().trim(),
        created_at: String(row.created_at || new Date().toISOString()),
        total: Number(row.total || 0),
        forma_pagamento: String(row.forma_pagamento || 'pix'),
        endereco_resumo: String(row.endereco_resumo || ''),
        itens: rawItens.map((it: any) => ({
          nome: String(it?.nome || 'Item'),
          quantidade: Math.max(1, Number(it?.quantidade || 1)),
          subtotal: Number(it?.subtotal || 0) || undefined,
        })),
      };
    });
    return { ok: true, data: mapped };
  } catch (err: any) {
    return {
      ok: false,
      error: formatRpcErrorMessage(err, 'Falha ao consultar pedidos.'),
      rawError: err,
    };
  }
}
