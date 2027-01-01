import { supabase } from './supabase';
import {
  DEMO_PARTNER_STORES,
  PORTAL_CITIES,
  type DemoPartnerStore,
} from './portalDemoData';
import type { CustomerSessionInfo } from './customerAccountApi';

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

export interface PortalParceiro {
  id: string;
  slug: string;
  nome: string;
  tipo_preview: PortalTipoPreview;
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
  ativo_no_portal: boolean;
  /** Quando vindo da listagem contextual do cliente */
  visivel_cliente?: boolean;
  origem: 'rpc' | 'empresa' | 'demo';
  raw?: Record<string, any>;
}

export interface PortalProduto {
  id: string;
  parceiro_id: string;
  nome: string;
  descricao: string;
  categoria: string;
  preco: number;
  unidade: string | null;
  variacao: string | null;
  estoque_disponivel: number | null;
  disponivel: boolean;
  imagem_url: string | null;
  favorito: boolean;
  // Campos opcionais de preview por segmento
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
  cidade_base: string;
  cidades_atendidas: string[];
  descricao_curta: string;
  taxa_entrega_padrao: number;
}

export interface PortalRpcResult<T> {
  ok: boolean;
  data?: T;
  error?: string;
  limitReached?: boolean;
  rawError?: any;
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
    text.includes('frango') ||
    text.includes('kit')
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
    const clean = raw
      .map((c) => String(c || '').trim())
      .filter(Boolean);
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
  if (!id && !slug) return null;

  const tipo = normalizeTipoPreview(
    row.tipo_preview || row.segmento || row.tipo,
    `${nome} ${row.descricao_curta || row.descricao || ''} ${row.categoria || ''}`
  );
  const defaults = getDefaultColorsForType(tipo);
  const cidadeBase = String(row.cidade_base || row.cidade || PORTAL_CITIES[0]).trim();
  const cidades = normalizeCitiesArray(row.cidades_atendidas, cidadeBase);
  const taxa = Number(row.taxa_entrega_padrao ?? row.taxa_entrega ?? 0);
  const tipoMeta = getTipoPreviewMeta(tipo);

  return {
    id: id || `rpc-${slug}`,
    slug,
    nome: nome || slug,
    tipo_preview: tipo,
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
    row.metadata && typeof row.metadata === 'object'
      ? row.metadata
      : row.detalhes && typeof row.detalhes === 'object'
        ? row.detalhes
        : {};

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
    descricao: String(row.descricao || row.descricao_curta || '').trim(),
    categoria: String(row.categoria || 'Itens').trim(),
    preco: Number.isFinite(precoNum) ? Math.max(0, precoNum) : 0,
    unidade: row.unidade ? String(row.unidade) : null,
    variacao: row.variacao ? String(row.variacao) : null,
    estoque_disponivel:
      estoqueNum !== null && Number.isFinite(estoqueNum) ? estoqueNum : null,
    disponivel:
      row.disponivel !== false &&
      row.ativo !== false &&
      (estoqueNum === null || estoqueNum > 0),
    imagem_url: row.imagem_url || null,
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
    msg.includes('favorit') && msg.includes('5')
  ) {
    return true;
  }
  if (code === '23514' || code === 'P0001') {
    if (msg.includes('favorit') || msg.includes('5')) return true;
  }
  return false;
}

function formatRpcErrorMessage(err: any, fallback: string): string {
  const raw = String(err?.message || err?.error_description || '').trim();
  if (!raw) return fallback;
  return raw;
}

// ============================================================================
// 1. CRIAR PARCEIRO ISOLADO
// portal_criar_parceiro(p_nome, p_slug, p_tipo_preview, p_cidade_base,
//   p_cidades_atendidas, p_descricao_curta, p_taxa_entrega_padrao)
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
        : data && typeof data === 'object' && 'id' in data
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
            : {
                id: `rpc-${slug}`,
                nome,
                slug,
                tipo_preview: input.tipo_preview,
                cidade_base: input.cidade_base,
                cidades_atendidas: cidades,
                descricao_curta: input.descricao_curta,
                taxa_entrega_padrao: taxa,
              };

    const normalized = normalizePortalParceiro(rawRow);
    if (!normalized) {
      return {
        ok: false,
        error: 'Resposta inesperada ao criar parceiro.',
        rawError: data,
      };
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
// portal_listar_parceiros(p_cidade)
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
// 3. LISTAR PRODUTOS ISOLADOS DO PARCEIRO
// portal_listar_produtos_parceiro(p_parceiro_id)
// ============================================================================
export async function portalListarProdutosParceiro(
  parceiroId: string
): Promise<PortalRpcResult<PortalProduto[]>> {
  const cleanId = String(parceiroId || '').trim();
  if (!cleanId) return { ok: false, error: 'Parceiro inválido.' };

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
    const rows = extractArray(data, ['produtos', 'itens', 'items', 'data', 'rows']);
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

// ============================================================================
// 4. ALTERNAR VISIBILIDADE DO PARCEIRO NO PAINEL DO CLIENTE
// portal_toggle_parceiro_cliente(p_cliente_id, p_parceiro_id, p_visivel)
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

// ============================================================================
// 5. SEED INICIAL DE FAVORITOS PELAS ÚLTIMAS COMPRAS
// portal_seed_favoritos(p_cliente_id, p_parceiro_id)
// ============================================================================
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
        error: formatRpcErrorMessage(
          error,
          'Não foi possível sugerir favoritos.'
        ),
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

// ============================================================================
// 6. ALTERNAR FAVORITO (LIMITE MÁXIMO DE 5)
// portal_toggle_favorito(p_cliente_id, p_parceiro_id, p_produto_id)
// ============================================================================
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
// DETECÇÃO DE CLIENTE EXISTENTE NA BASE LOJAKY (SEM NOVO CADASTRO)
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
        // ignora chave inválida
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

// ============================================================================
// PREFERÊNCIAS LOCAIS DE VISIBILIDADE E FAVORITOS (ESPELHO/FALLBACK DEMO)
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

// ============================================================================
// BUILDER DE PRODUTOS DEMO ENRIQUECIDOS POR SEGMENTO (PARA LOJAS DEMO)
// ============================================================================
export function buildDemoProdutosForParceiro(
  parceiro: PortalParceiro
): PortalProduto[] {
  const demoStore: DemoPartnerStore | undefined = DEMO_PARTNER_STORES.find(
    (s) => s.id === parceiro.id || s.slug === parceiro.slug
  );

  if (parceiro.tipo_preview === 'pizzaria') {
    const source = demoStore?.produtos || [
      {
        id: `${parceiro.id}-p1`,
        nome: 'Pizza Calabresa Artesanal',
        variacao: 'Grande · 8 fatias',
        categoria: 'Pizzas',
        descricao: 'Molho de tomate pelado, mussarela, calabresa curada e cebola roxa.',
        preco_venda: 55,
        estoque_atual: 30,
      },
      {
        id: `${parceiro.id}-p2`,
        nome: 'Pizza Frango com Catupiry',
        variacao: 'Grande · 8 fatias',
        categoria: 'Pizzas',
        descricao: 'Frango desfiado temperado, Catupiry original e orégano fresco.',
        preco_venda: 62,
        estoque_atual: 25,
      },
      {
        id: `${parceiro.id}-p3`,
        nome: 'Pizza Quatro Queijos',
        variacao: 'Média · 6 fatias',
        categoria: 'Pizzas',
        descricao: 'Mussarela, provolone, parmesão maturado e gorgonzola.',
        preco_venda: 52,
        estoque_atual: 20,
      },
    ];
    return source.map((p: any, idx: number) => ({
      id: p.id,
      parceiro_id: parceiro.id,
      nome: p.nome,
      descricao: p.descricao,
      categoria: p.categoria || 'Pizzas',
      preco: Number(p.preco_venda || 0),
      unidade: 'un',
      variacao: p.variacao || 'Grande · 8 fatias',
      estoque_disponivel: p.estoque_atual ?? 20,
      disponivel: true,
      imagem_url: p.imagem_url || null,
      favorito: false,
      tamanho: idx === 2 ? 'Média (6 fatias)' : 'Grande (8 fatias)',
      tempo_forno: '12–15 min no forno à lenha',
      permite_meio_a_meio: true,
      opcoes_borda: ['Tradicional', 'Catupiry', 'Cheddar', 'Chocolate'],
    }));
  }

  if (parceiro.tipo_preview === 'distribuidora_gas') {
    const source = demoStore?.produtos || [
      {
        id: `${parceiro.id}-g1`,
        nome: 'Botijão P13',
        variacao: '13kg · Lacrado',
        categoria: 'Gás',
        descricao: 'Botijão lacrado de fábrica com verificação e instalação segura.',
        preco_venda: 105,
        estoque_atual: 40,
      },
      {
        id: `${parceiro.id}-g2`,
        nome: 'Galão Água Mineral 20L',
        variacao: '20 litros',
        categoria: 'Água',
        descricao: 'Água mineral natural com lacre higiênico.',
        preco_venda: 14,
        estoque_atual: 60,
      },
      {
        id: `${parceiro.id}-g3`,
        nome: 'Combo P13 + Água 20L',
        variacao: 'Kit econômico',
        categoria: 'Combos',
        descricao: 'Botijão de gás P13 + galão de água mineral 20L.',
        preco_venda: 115,
        estoque_atual: 25,
      },
    ];
    return source.map((p: any, idx: number) => ({
      id: p.id,
      parceiro_id: parceiro.id,
      nome: p.nome,
      descricao: p.descricao,
      categoria: p.categoria || 'Gás & Água',
      preco: Number(p.preco_venda || 0),
      unidade: 'un',
      variacao: p.variacao || null,
      estoque_disponivel: p.estoque_atual ?? 30,
      disponivel: true,
      imagem_url: p.imagem_url || null,
      favorito: false,
      troca_vasilhame: true,
      status_cilindro: idx === 1 ? 'Lacre higienizado · OK' : 'Cheio · Lacrado · Inspecionado',
      previsao_rota: idx === 0 ? 'Rota saindo em 15 min' : 'Rota expressa · 25–40 min',
    }));
  }

  if (parceiro.tipo_preview === 'aviario') {
    const source = demoStore?.produtos || [
      {
        id: `${parceiro.id}-a1`,
        nome: 'Kit Frango Caipira Família',
        variacao: '3 unidades',
        categoria: 'Kits',
        descricao: 'Aves criadas livres, selecionadas e embaladas a vácuo.',
        preco_venda: 135,
        estoque_atual: 18,
      },
      {
        id: `${parceiro.id}-a2`,
        nome: 'Frango Caipira Inteiro Limpo',
        variacao: 'Peça única',
        categoria: 'Aves',
        descricao: 'Pronto para preparo, resfriado e rastreado por lote.',
        preco_venda: 48,
        estoque_atual: 24,
      },
      {
        id: `${parceiro.id}-a3`,
        nome: 'Kit Ovos Caipiras + Frango',
        variacao: '30 ovos + 1 ave',
        categoria: 'Kits',
        descricao: 'Combinação semanal fresca direto da produção.',
        preco_venda: 72,
        estoque_atual: 12,
      },
    ];
    return source.map((p: any, idx: number) => ({
      id: p.id,
      parceiro_id: parceiro.id,
      nome: p.nome,
      descricao: p.descricao,
      categoria: p.categoria || 'Kits',
      preco: Number(p.preco_venda || 0),
      unidade: 'kit',
      variacao: p.variacao || null,
      estoque_disponivel: p.estoque_atual ?? 15,
      disponivel: (p.estoque_atual ?? 15) > 0,
      imagem_url: p.imagem_url || null,
      favorito: false,
      peso_medio: idx === 0 ? '6,6 kg (aprox. 2,2 kg/un)' : idx === 1 ? '2,2 kg' : '2,2 kg + 30 ovos',
      limpeza_preparo: idx === 1 ? 'Eviscerado e sem pés/cabeça' : 'Limpo, picado e embalado a vácuo',
      lote: `LT-2027-0${idx + 4}`,
    }));
  }

  return (demoStore?.produtos || []).map((p) => ({
    id: p.id,
    parceiro_id: parceiro.id,
    nome: p.nome,
    descricao: p.descricao,
    categoria: p.categoria,
    preco: Number(p.preco_venda || 0),
    unidade: 'un',
    variacao: p.variacao,
    estoque_disponivel: p.estoque_atual,
    disponivel: p.estoque_atual > 0,
    imagem_url: p.imagem_url || null,
    favorito: false,
  }));
}
