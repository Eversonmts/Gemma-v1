import { extractSupabaseError, SupabaseErrorState } from '../components/SupabaseErrorAlert';
import {
  getActiveEmpresaId,
  getActiveEmpresaSlug,
  getEmpresaCacheScope,
} from './empresaTenant';
import { normalizeBrazilianWhatsApp } from './storefrontTracking';
import {
  ProductSaleAudience,
  Produto,
  ProdutoVariacao,
  UsuarioEquipe,
} from '../types/gema';
import { cleanPhoneDigits, getProductAvailableStock } from './format';
import {
  fetchTaxasEntregaBairros,
  normalizeTaxaRow,
  slugifySellerName,
  sortTaxasEntrega,
  TaxaEntregaBairro,
} from './publicChatApi';
import { supabase } from './supabase';
import { criarPedidoUnificado } from '../services/orderService';

export const STOREFRONT_BASE_URL = 'https://www.lojaky.com.br/lojavirtual';
const STORE_SETTINGS_STORAGE_KEY = 'gema_storefront_settings_v2';

export interface StorefrontSettings {
  loja_ativa: boolean;
  nome_loja: string;
  slogan: string;
  banner_url: string;
  logo_url: string;
  chave_pix: string;
  whatsapp_contato: string;
  taxa_entrega_padrao: number;
  regras_entrega: string;
}

function resolveDefaultDeliveryFee(...candidates: Array<unknown>): number {
  for (const raw of candidates) {
    if (raw === null || raw === undefined || raw === '') continue;
    const num = Number(raw);
    if (Number.isFinite(num) && num >= 0) {
      return Number(num.toFixed(2));
    }
  }
  return DEFAULT_STOREFRONT_SETTINGS.taxa_entrega_padrao;
}
export const DEFAULT_STOREFRONT_SETTINGS: StorefrontSettings = {
  loja_ativa: true,
  nome_loja: 'Loja Online',
  slogan: '',
  banner_url: '',
  logo_url: '',
  chave_pix: '',
  whatsapp_contato: '',
  taxa_entrega_padrao: 0,
  regras_entrega:
    'Consulte prazos e valores de entrega para a sua região com nossa equipe.',
};

export interface StorefrontSellerLink {
  id: string;
  nome: string;
  slug: string;
  url: string;
  telefone?: string | null;
}

export interface StorefrontApiResult<T> {
  ok: boolean;
  data?: T;
  error?: SupabaseErrorState;
  usedFallback?: boolean;
}

function isMissingColumnOrSchemaError(err: any): boolean {
  const code = String(err?.code || '');
  const msg = String(err?.message || '').toLowerCase();
  const details = String(err?.details || '').toLowerCase();
  return (
    code === '42703' ||
    code === 'PGRST204' ||
    msg.includes('column') ||
    msg.includes('schema cache') ||
    details.includes('column')
  );
}

function isMissingRpcError(err: any): boolean {
  const code = String(err?.code || '');
  const msg = String(err?.message || '').toLowerCase();
  return (
    code === '42883' ||
    code === 'PGRST202' ||
    (msg.includes('function') && msg.includes('does not exist')) ||
    msg.includes('could not find the function') ||
    msg.includes('schema cache')
  );
}

function getScopedStoreSettingsKey(empresaScope?: string | null): string {
  return `${STORE_SETTINGS_STORAGE_KEY}:${getEmpresaCacheScope(empresaScope)}`;
}

function readLocalSettings(empresaScope?: string | null): Partial<StorefrontSettings> {
  try {
    if (typeof window === 'undefined') return {};
    const raw = window.localStorage.getItem(getScopedStoreSettingsKey(empresaScope));
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function writeLocalSettings(
  patch: Partial<StorefrontSettings>,
  empresaScope?: string | null
): void {
  try {
    if (typeof window === 'undefined') return;
    const key = getScopedStoreSettingsKey(empresaScope);
    const current = readLocalSettings(empresaScope);
    window.localStorage.setItem(key, JSON.stringify({ ...current, ...patch }));
  } catch {
    // ignore storage errors
  }
}

/**
 * Compacta uma imagem escolhida no celular/PC para envio rápido.
 */
export function compressImageFile(
  file: File,
  maxWidth = 960,
  quality = 0.82
): Promise<{ blob: Blob; dataUrl: string }> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Não foi possível ler o arquivo de imagem.'));
    reader.onload = () => {
      const result = String(reader.result || '');
      const img = new Image();
      img.onerror = () => {
        // Fallback: retorna o arquivo original caso o navegador não decodifique no canvas
        resolve({ blob: file, dataUrl: result });
      };
      img.onload = () => {
        try {
          const scale = img.width > maxWidth ? maxWidth / img.width : 1;
          const width = Math.max(1, Math.round(img.width * scale));
          const height = Math.max(1, Math.round(img.height * scale));
          const canvas = document.createElement('canvas');
          canvas.width = width;
          canvas.height = height;
          const ctx = canvas.getContext('2d');
          if (!ctx) {
            resolve({ blob: file, dataUrl: result });
            return;
          }
          ctx.drawImage(img, 0, 0, width, height);
          const dataUrl = canvas.toDataURL('image/jpeg', quality);
          canvas.toBlob(
            (blob) => {
              resolve({ blob: blob || file, dataUrl });
            },
            'image/jpeg',
            quality
          );
        } catch {
          resolve({ blob: file, dataUrl: result });
        }
      };
      img.src = result;
    };
    reader.readAsDataURL(file);
  });
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Não foi possível ler o arquivo de imagem.'));
    reader.onload = () => resolve(String(reader.result || ''));
    reader.readAsDataURL(file);
  });
}

function isSafeSvgContent(svgText: string): boolean {
  const lower = svgText.toLowerCase();
  return !(
    lower.includes('<script') ||
    lower.includes('<foreignobject') ||
    lower.includes('javascript:') ||
    /\bon[a-z]+\s*=/.test(lower)
  );
}

/**
 * Faz upload de foto de produto, logo, banner ou favicon da loja.
 * Tenta Supabase Storage (`loja-virtual` -> `produtos` -> `fechamentos-anexos` -> `comprovantes-comissao`)
 * em caminho isolado por empresa_id, com fallback automático em data URL caso nenhum bucket público exista.
 */
export async function uploadStoreImage(
  file: File,
  folder: 'produtos' | 'loja' | 'favicon',
  options?: { maxWidth?: number; quality?: number }
): Promise<StorefrontApiResult<{ url: string; storageUsed: boolean }>> {
  try {
    const extMatch = /\.([a-z0-9]+)$/i.exec(file.name || '');
    const rawExt = (extMatch?.[1] || '').toLowerCase();
    const isIco =
      rawExt === 'ico' ||
      file.type === 'image/x-icon' ||
      file.type === 'image/vnd.microsoft.icon';
    const isSvg = rawExt === 'svg' || file.type === 'image/svg+xml';
    const isPng = rawExt === 'png' || file.type === 'image/png';
    const isWebp = rawExt === 'webp' || file.type === 'image/webp';
    const isAllowedImage =
      file.type.startsWith('image/') ||
      (folder === 'favicon' && (isIco || isSvg || isPng || isWebp));

    if (!isAllowedImage) {
      return {
        ok: false,
        error: {
          message:
            folder === 'favicon'
              ? 'Selecione um favicon válido (PNG, ICO, SVG, WebP ou JPG).'
              : 'Selecione um arquivo de imagem válido (JPG, PNG ou WebP).',
        },
      };
    }

    const maxBytes = folder === 'favicon' ? 2 * 1024 * 1024 : 12 * 1024 * 1024;
    if (file.size > maxBytes) {
      return {
        ok: false,
        error: {
          message:
            folder === 'favicon'
              ? 'O favicon deve ter no máximo 2 MB.'
              : 'A imagem deve ter no máximo 12 MB.',
        },
      };
    }

    let uploadBlob: Blob;
    let dataUrl: string;
    let contentType = 'image/jpeg';
    let ext = 'jpg';

    if (folder === 'favicon' && (isIco || isSvg || isPng || isWebp)) {
      if (isSvg) {
        const svgText = await file.text();
        if (!isSafeSvgContent(svgText)) {
          return {
            ok: false,
            error: {
              message:
                'Este arquivo SVG contém elementos não permitidos. Use um SVG simples ou PNG.',
            },
          };
        }
        uploadBlob = new Blob([svgText], { type: 'image/svg+xml' });
        contentType = 'image/svg+xml';
        ext = 'svg';
      } else if (isIco) {
        uploadBlob = file;
        contentType = 'image/x-icon';
        ext = 'ico';
      } else if (isPng) {
        uploadBlob = file;
        contentType = 'image/png';
        ext = 'png';
      } else {
        uploadBlob = file;
        contentType = 'image/webp';
        ext = 'webp';
      }
      dataUrl = await readFileAsDataUrl(file);
    } else {
      const compressed = await compressImageFile(
        file,
        options?.maxWidth ?? (folder === 'loja' ? 1280 : folder === 'favicon' ? 256 : 800),
        options?.quality ?? 0.82
      );
      uploadBlob = compressed.blob;
      dataUrl = compressed.dataUrl;
    }

    const tenantScope = String(getEmpresaCacheScope() || 'default')
      .toLowerCase()
      .replace(/[^a-z0-9_-]/g, '');
    const path = `${tenantScope}/${folder}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`;
    const buckets = [
      'loja-virtual',
      'produtos',
      'fechamentos-anexos',
      'comprovantes-comissao',
    ];

    for (const bucket of buckets) {
      try {
        const { error: uploadError } = await supabase.storage
          .from(bucket)
          .upload(path, uploadBlob, {
            cacheControl: '3600',
            contentType,
            upsert: false,
          });
        if (!uploadError) {
          const { data: pubData } = supabase.storage.from(bucket).getPublicUrl(path);
          if (pubData?.publicUrl) {
            return {
              ok: true,
              data: { url: pubData.publicUrl, storageUsed: true },
            };
          }
        }
      } catch {
        // tenta próximo bucket ou fallback base64
      }
    }

    return {
      ok: true,
      data: { url: dataUrl, storageUsed: false },
      usedFallback: true,
    };
  } catch (err: any) {
    return {
      ok: false,
      error: extractSupabaseError(err, 'Erro ao processar imagem.'),
    };
  }
}

export function getSellerStoreSlug(
  seller: Pick<UsuarioEquipe, 'id' | 'nome' | 'slug_loja'> & { slug?: string | null }
): string {
  const explicit = String(seller.slug_loja || seller.slug || '').trim();
  if (explicit) return slugifySellerName(explicit) || explicit;
  return slugifySellerName(seller.nome || '') || seller.id;
}

export function buildSellerStoreUrl(
  slug: string,
  options?: { revenda?: boolean; empresaSlug?: string | null; origin?: string }
): string {
  const empSlug = String(options?.empresaSlug || getActiveEmpresaSlug() || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-]/g, '');
  const basePath = empSlug ? `/lojavirtual/${empSlug}` : '/lojavirtual';
  const baseOrigin =
    options?.origin ||
    (typeof window !== 'undefined' && window.location?.origin
      ? window.location.origin
      : 'https://www.lojaky.com.br');
  const params = new URLSearchParams();
  if (slug) params.set('v', slug);
  if (options?.revenda) params.set('tipo', 'revenda');
  const qs = params.toString();
  return `${baseOrigin}${basePath}${qs ? `?${qs}` : ''}`;
}

export function buildRelativeStoreUrl(
  slug?: string | null,
  options?: { revenda?: boolean; empresaSlug?: string | null }
): string {
  const empSlug = String(options?.empresaSlug || getActiveEmpresaSlug() || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-]/g, '');
  const basePath = empSlug ? `/lojavirtual/${empSlug}` : '/lojavirtual';
  const params = new URLSearchParams();
  if (slug) params.set('v', slug);
  if (options?.revenda) params.set('tipo', 'revenda');
  const qs = params.toString();
  return qs ? `${basePath}?${qs}` : basePath;
}

export function normalizeProductAudience(raw?: string | null): ProductSaleAudience {
  const val = String(raw || '').trim().toLowerCase();
  if (val === 'final') return 'final';
  if (val === 'revenda') return 'revenda';
  return 'ambos';
}

export function isProductAllowedForAudience(
  product: Pick<Produto, 'tipo_venda'>,
  isResellerMode: boolean
): boolean {
  const audience = normalizeProductAudience(product.tipo_venda);
  if (audience === 'ambos') return true;
  if (isResellerMode) return audience === 'revenda';
  return audience === 'final';
}

export function isProductVisibleInStorefront(
  product: Produto,
  allProducts: Produto[],
  isResellerMode: boolean
): boolean {
  if (product.ativo === false) return false;
  if (product.exibir_loja_virtual === false) return false;
  if (!isProductAllowedForAudience(product, isResellerMode)) return false;
  return getProductAvailableStock(product, allProducts) > 0;
}

export async function fetchStorefrontSettings(empresaIdOverride?: string | null): Promise<StorefrontSettings> {
  const empId = empresaIdOverride ?? getActiveEmpresaId();
  const local = readLocalSettings(empId);
  if (!empId) {
    return {
      ...DEFAULT_STOREFRONT_SETTINGS,
      ...local,
    };
  }
  try {
    const { data, error } = await supabase
      .from('configuracao_atendimento_ia')
      .select('*')
      .eq('empresa_id', empId)
      .limit(1)
      .maybeSingle();

    if (error || !data) {
      return {
        ...DEFAULT_STOREFRONT_SETTINGS,
        ...local,
      };
    }

    const row = data as Record<string, any>;
    const next: StorefrontSettings = {
      loja_ativa:
        typeof row.loja_ativa === 'boolean'
          ? row.loja_ativa
          : typeof local.loja_ativa === 'boolean'
            ? local.loja_ativa
            : DEFAULT_STOREFRONT_SETTINGS.loja_ativa,
      nome_loja:
        String(row.nome_atendente || local.nome_loja || '').trim() ||
        DEFAULT_STOREFRONT_SETTINGS.nome_loja,
      slogan:
        String(row.slogan || local.slogan || '').trim() ||
        DEFAULT_STOREFRONT_SETTINGS.slogan,
      banner_url: String(
        row.banner_url || row.capa_url || local.banner_url || ''
      ).trim(),
      logo_url: String(
        row.logo_url || row.foto_perfil_url || row.avatar_url || local.logo_url || ''
      ).trim(),
      chave_pix:
        row.chave_pix !== undefined && row.chave_pix !== null
          ? String(row.chave_pix).trim()
          : String(local.chave_pix || '').trim(),
      whatsapp_contato: String(
        row.telefone_contato || row.whatsapp_loja || local.whatsapp_contato || ''
      ).trim(),
      taxa_entrega_padrao: resolveDefaultDeliveryFee(
        row.taxa_entrega_padrao,
        row.taxa_entrega_padrao_fallback,
        local.taxa_entrega_padrao,
        DEFAULT_STOREFRONT_SETTINGS.taxa_entrega_padrao
      ),
      regras_entrega:
        String(row.regras_entrega || local.regras_entrega || '').trim() ||
        DEFAULT_STOREFRONT_SETTINGS.regras_entrega,
    };
    writeLocalSettings(next, empId);
    return next;
  } catch {
    return {
      ...DEFAULT_STOREFRONT_SETTINGS,
      ...local,
    };
  }
}

export async function saveStorefrontSettings(
  input: Partial<StorefrontSettings>
): Promise<StorefrontApiResult<StorefrontSettings>> {
  const empId = getActiveEmpresaId();
  const current = await fetchStorefrontSettings();
  const next: StorefrontSettings = {
    ...current,
    ...input,
  };
  writeLocalSettings(next, empId);

  if (!empId) {
    return {
      ok: false,
      data: next,
      error: {
        code: 'MISSING_EMPRESA_ID',
        message: 'Empresa ativa não identificada para salvar as configurações da loja.',
        details: null,
        hint: 'Selecione uma empresa válida e tente novamente.',
      },
    };
  }

  try {
    const safeTaxaPadrao = Math.max(
      0,
      Number(Number(next.taxa_entrega_padrao ?? DEFAULT_STOREFRONT_SETTINGS.taxa_entrega_padrao).toFixed(2))
    );

    const corePayload: Record<string, any> = {
      empresa_id: empId,
      nome_atendente: next.nome_loja.trim() || DEFAULT_STOREFRONT_SETTINGS.nome_loja,
      foto_perfil_url: next.logo_url.trim() || null,
      telefone_contato: next.whatsapp_contato.trim() || null,
      taxa_entrega_padrao_fallback: safeTaxaPadrao,
    };

    const fullPayload: Record<string, any> = {
      ...corePayload,
      taxa_entrega_padrao: safeTaxaPadrao,
      slogan: next.slogan.trim() || null,
      banner_url: next.banner_url.trim() || null,
      loja_ativa: next.loja_ativa,
      chave_pix: next.chave_pix.trim() || null,
      regras_entrega: next.regras_entrega.trim() || null,
    };

    const existing = await supabase
      .from('configuracao_atendimento_ia')
      .select('id')
      .eq('empresa_id', empId)
      .limit(1)
      .maybeSingle();

    const persist = async (payload: Record<string, any>) => {
      if (existing.data?.id !== undefined && existing.data?.id !== null) {
        return supabase
          .from('configuracao_atendimento_ia')
          .update(payload)
          .eq('id', existing.data.id)
          .eq('empresa_id', empId);
      }
      return supabase
        .from('configuracao_atendimento_ia')
        .insert([payload]);
    };

    let { error } = await persist(fullPayload);

    if (error) {
      if (isMissingColumnOrSchemaError(error)) {
        const retryWithPadrao = await persist({
          ...corePayload,
          taxa_entrega_padrao: safeTaxaPadrao,
        });
        if (!retryWithPadrao.error) {
          return { ok: true, data: next };
        }
        const retry = await persist(corePayload);
        if (retry.error && !isMissingColumnOrSchemaError(retry.error)) {
          return { ok: false, error: extractSupabaseError(retry.error) };
        }
        return { ok: true, data: next, usedFallback: true };
      }
      return { ok: false, error: extractSupabaseError(error) };
    }

    return { ok: true, data: next };
  } catch (err: any) {
    return {
      ok: true,
      data: next,
      usedFallback: true,
      error: extractSupabaseError(err, 'Salvo localmente neste dispositivo.'),
    };
  }
}

export async function fetchStorefrontSellers(): Promise<
  StorefrontApiResult<StorefrontSellerLink[]>
> {
  try {
    const { data, error } = await supabase
      .from('usuarios_equipe')
      .select('*')
      .eq('perfil', 'vendedor')
      .eq('ativo', true)
      .order('nome', { ascending: true });

    if (error) {
      return { ok: false, error: extractSupabaseError(error) };
    }

    const items: StorefrontSellerLink[] = ((data || []) as Record<string, any>[]).map(
      (row) => {
        const slug = getSellerStoreSlug({
          id: String(row.id),
          nome: String(row.nome || 'Vendedor'),
          slug_loja: row.slug_loja ?? row.slug_atendimento ?? row.slug ?? null,
        });
        return {
          id: String(row.id),
          nome: String(row.nome || 'Vendedor'),
          slug,
          url: buildSellerStoreUrl(slug),
          telefone: row.telefone ? String(row.telefone) : null,
        };
      }
    );

    return { ok: true, data: items };
  } catch (err: any) {
    return {
      ok: false,
      error: extractSupabaseError(err, 'Erro ao carregar vendedores.'),
    };
  }
}

export async function resolveSellerByStoreSlug(
  rawSlug: string | null | undefined,
  empresaId?: string | null
): Promise<{ id: string; nome: string; slug: string; telefone: string | null } | null> {
  const target = slugifySellerName(String(rawSlug || '').trim());
  if (!target) return null;

  const pickPhone = (row: Record<string, any>): string | null => {
    const raw = row.telefone ?? row.whatsapp ?? row.celular ?? null;
    const cleaned = raw ? String(raw).trim() : '';
    return cleaned || null;
  };

  try {
    let query = supabase
      .from('usuarios_equipe')
      .select('id, nome, perfil, ativo, slug_loja, telefone')
      .eq('ativo', true);
    if (empresaId) {
      query = query.eq('empresa_id', empresaId);
    }
    const { data, error } = await query;

    if (!error && Array.isArray(data)) {
      for (const row of data as Record<string, any>[]) {
        const explicitSlug = slugifySellerName(String(row.slug_loja || ''));
        const nameSlug = slugifySellerName(String(row.nome || ''));
        if (explicitSlug === target || nameSlug === target || String(row.id) === target) {
          return {
            id: String(row.id),
            nome: String(row.nome || 'Equipe'),
            slug: explicitSlug || nameSlug || target,
            telefone: pickPhone(row),
          };
        }
      }
    }

    if (error && isMissingColumnOrSchemaError(error)) {
      let retryQuery = supabase
        .from('usuarios_equipe')
        .select('id, nome, perfil, ativo, telefone')
        .eq('ativo', true);
      if (empresaId) {
        retryQuery = retryQuery.eq('empresa_id', empresaId);
      }
      const retry = await retryQuery;

      if (!retry.error && Array.isArray(retry.data)) {
        for (const row of retry.data as Record<string, any>[]) {
          const nameSlug = slugifySellerName(String(row.nome || ''));
          if (nameSlug === target || String(row.id) === target) {
            return {
              id: String(row.id),
              nome: String(row.nome || 'Equipe'),
              slug: nameSlug || target,
              telefone: pickPhone(row),
            };
          }
        }
      }

      if (retry.error && isMissingColumnOrSchemaError(retry.error)) {
        let legacyQuery = supabase
          .from('usuarios_equipe')
          .select('id, nome, perfil, ativo')
          .eq('ativo', true);
        if (empresaId) {
          legacyQuery = legacyQuery.eq('empresa_id', empresaId);
        }
        const legacyRetry = await legacyQuery;
        if (!legacyRetry.error && Array.isArray(legacyRetry.data)) {
          for (const row of legacyRetry.data as Record<string, any>[]) {
            const nameSlug = slugifySellerName(String(row.nome || ''));
            if (nameSlug === target || String(row.id) === target) {
              return {
                id: String(row.id),
                nome: String(row.nome || 'Equipe'),
                slug: nameSlug || target,
                telefone: null,
              };
            }
          }
        }
      }
    }
  } catch {
    return null;
  }

  return null;
}

const PUBLIC_PRODUCT_SELECT_COLS =
  'id, nome, variacao, tipo_produto, produto_raiz_id, quantidade_por_kit, preco_venda, estoque_atual, ativo, exibir_loja_virtual, tipo_venda, descricao, categoria, imagem_url, empresa_id, created_at';

export interface LojaCatalogoRpcData {
  empresa: Record<string, any> | null;
  configuracao: Record<string, any> | null;
  produtos: Produto[];
  variacoes: ProdutoVariacao[];
  taxas: TaxaEntregaBairro[];
  vendedores: Array<{ id: string; nome: string; slug: string; telefone?: string | null }>;
}

/**
 * Busca catálogo público via RPC `loja_catalogo(p_slug)` sem expor preco_custo
 * nem colunas financeiras/internas.
 */
export async function fetchLojaCatalogoRPC(
  empresaSlug?: string | null
): Promise<{ ok: boolean; data?: LojaCatalogoRpcData; missingRpc?: boolean; notFound?: boolean; error?: any }> {
  const slug = String(empresaSlug ?? '')
    .trim()
    .toLowerCase();
  if (!slug) {
    return {
      ok: false,
      notFound: true,
      error: { message: 'Slug da loja não informado.' },
    };
  }

  try {
    const { data, error } = await supabase.rpc('loja_catalogo', { p_slug: slug });
    if (error) {
      if (isMissingRpcError(error)) {
        return { ok: false, missingRpc: true, error };
      }
      return { ok: false, error };
    }

    const payload = (data && typeof data === 'object' ? data : {}) as Record<string, any>;
    const rawProdutos = Array.isArray(payload.produtos) ? payload.produtos : [];
    const rawVariacoes = Array.isArray(payload.variacoes) ? payload.variacoes : [];
    const rawTaxas = Array.isArray(payload.taxas) ? payload.taxas : [];
    const rawVendedores = Array.isArray(payload.vendedores) ? payload.vendedores : [];

    // Garante em cliente que preco_custo nunca trafegue nem fique retido na vitrine
    const produtos = rawProdutos.map((p: any) => {
      const { preco_custo: _custoOmitted, foto_url: _fotoOmitted, ...safe } = p || {};
      return {
        ...safe,
        imagem_url: safe.imagem_url ?? null,
        preco_custo: 0,
        preco_venda: Math.max(0, Number(safe.preco_venda ?? 0) || 0),
        estoque_atual: Math.max(
          0,
          Number(safe.estoque_atual ?? safe.estoque_disponivel ?? 0) || 0
        ),
      } as Produto;
    });

    const variacoes = rawVariacoes.map((v: any) => ({
      ...v,
      estoque_qtd: Math.max(0, Number(v?.estoque_qtd) || 0),
      preco_override:
        v?.preco_override !== null && v?.preco_override !== undefined
          ? Number(v.preco_override)
          : null,
    })) as ProdutoVariacao[];

    const taxas = sortTaxasEntrega(
      rawTaxas.map((t: any) => normalizeTaxaRow(t)).filter((t) => t.ativo !== false)
    );

    const vendedores = rawVendedores.map((v: any) => {
      const explicit = String(v?.slug_loja || v?.slug || '').trim();
      const rawPhone = v?.telefone ?? v?.whatsapp ?? v?.celular ?? null;
      return {
        id: String(v?.id || ''),
        nome: String(v?.nome || 'Vendedor'),
        slug: slugifySellerName(explicit || String(v?.nome || '')) || String(v?.id || ''),
        telefone: rawPhone ? String(rawPhone).trim() || null : null,
      };
    });

    return {
      ok: true,
      data: {
        empresa:
          payload.empresa && typeof payload.empresa === 'object'
            ? (payload.empresa as Record<string, any>)
            : null,
        configuracao:
          payload.configuracao && typeof payload.configuracao === 'object'
            ? (payload.configuracao as Record<string, any>)
            : null,
        produtos,
        variacoes,
        taxas,
        vendedores,
      },
    };
  } catch (err: any) {
    return { ok: false, error: err };
  }
}

export async function fetchPublicStorefrontContext(params: {
  sellerSlug?: string | null;
  isResellerMode: boolean;
  empresaId?: string | null;
  empresaSlug?: string | null;
}): Promise<{
  settings: StorefrontSettings;
  seller: { id: string; nome: string; slug: string; telefone?: string | null } | null;
  allProducts: Produto[];
  visibleProducts: Produto[];
  variacoes: ProdutoVariacao[];
  deliveryFees: TaxaEntregaBairro[];
  notFound?: boolean;
  error?: SupabaseErrorState | null;
}> {
  const activeSlug = String(
    params.empresaSlug !== undefined ? params.empresaSlug || '' : getActiveEmpresaSlug() || ''
  )
    .trim()
    .toLowerCase();
  const activeEmpresaId =
    params.empresaId !== undefined ? params.empresaId : getActiveEmpresaId();

  if (!activeSlug) {
    return {
      settings: { ...DEFAULT_STOREFRONT_SETTINGS },
      seller: null,
      allProducts: [],
      visibleProducts: [],
      variacoes: [],
      deliveryFees: [],
      notFound: true,
      error: {
        code: 'MISSING_EMPRESA_SLUG',
        message: 'Loja não encontrada.',
        details: 'Nenhum slug de loja foi informado na URL.',
        hint: 'Verifique o endereço acessado.',
      },
    };
  }

  // 1. Caminho preferencial e seguro: RPC `loja_catalogo(p_slug)`
  const rpcCat = await fetchLojaCatalogoRPC(activeSlug);
  if (rpcCat.ok && rpcCat.data) {
    const { empresa: empRow, configuracao: cfgRow, produtos, variacoes, taxas, vendedores } =
      rpcCat.data;

    if (!empRow || !empRow.id) {
      return {
        settings: { ...DEFAULT_STOREFRONT_SETTINGS },
        seller: null,
        allProducts: [],
        visibleProducts: [],
        variacoes: [],
        deliveryFees: [],
        notFound: true,
        error: null,
      };
    }

    const local = readLocalSettings(empRow?.id || activeEmpresaId || activeSlug);
    const empAparencia =
      empRow?.loja_aparencia_config && typeof empRow.loja_aparencia_config === 'object'
        ? (empRow.loja_aparencia_config as Record<string, any>)
        : {};
    const empFrete =
      empRow?.loja_frete_config && typeof empRow.loja_frete_config === 'object'
        ? (empRow.loja_frete_config as Record<string, any>)
        : {};
    let directTaxaPadrao: unknown = cfgRow?.taxa_entrega_padrao;
    const hasValidRpcFee =
      directTaxaPadrao !== null &&
      directTaxaPadrao !== undefined &&
      directTaxaPadrao !== '' &&
      Number.isFinite(Number(directTaxaPadrao)) &&
      Number(directTaxaPadrao) >= 0;
    const cfgEmpId = empRow?.id || activeEmpresaId;
    if (!hasValidRpcFee && cfgEmpId) {
      try {
        const cfgRes = await supabase
          .from('configuracao_atendimento_ia')
          .select('taxa_entrega_padrao')
          .eq('empresa_id', cfgEmpId)
          .limit(1)
          .maybeSingle();
        if (!cfgRes.error && cfgRes.data) {
          directTaxaPadrao = (cfgRes.data as Record<string, any>).taxa_entrega_padrao;
        }
      } catch {
        // Mantém fallback seguro
      }
    }
    const mergedSettings: StorefrontSettings = {
      loja_ativa:
        typeof cfgRow?.loja_ativa === 'boolean'
          ? cfgRow.loja_ativa
          : typeof local.loja_ativa === 'boolean'
            ? local.loja_ativa
            : DEFAULT_STOREFRONT_SETTINGS.loja_ativa,
      nome_loja:
        String(
          empRow?.nome || cfgRow?.nome_loja || cfgRow?.nome_atendente || local.nome_loja || ''
        ).trim() || DEFAULT_STOREFRONT_SETTINGS.nome_loja,
      slogan: String(
        empRow?.loja_descricao || empAparencia.slogan || cfgRow?.slogan || empRow?.seo_descricao || ''
      ).trim(),
      banner_url: String(
        empRow?.seo_imagem_url || empAparencia.banner_url || cfgRow?.banner_url || ''
      ).trim(),
      logo_url: String(
        empRow?.logo_url || cfgRow?.logo_url || cfgRow?.foto_perfil_url || ''
      ).trim(),
      chave_pix: String(
        empRow?.chave_pix ?? cfgRow?.chave_pix ?? local.chave_pix ?? ''
      ).trim(),
      whatsapp_contato: String(
        empRow?.whatsapp_oficial ||
          cfgRow?.whatsapp_contato ||
          cfgRow?.telefone_contato ||
          ''
      ).trim(),
      taxa_entrega_padrao: resolveDefaultDeliveryFee(
        directTaxaPadrao,
        cfgRow?.taxa_entrega_padrao,
        cfgRow?.taxa_entrega_padrao_fallback,
        local.taxa_entrega_padrao,
        DEFAULT_STOREFRONT_SETTINGS.taxa_entrega_padrao
      ),
      regras_entrega:
        String(
          empFrete.regra_prazo_regional || cfgRow?.regras_entrega || ''
        ).trim() || DEFAULT_STOREFRONT_SETTINGS.regras_entrega,
    };

    const targetSellerSlug = slugifySellerName(String(params.sellerSlug || '').trim());
    let matchedSeller: {
      id: string;
      nome: string;
      slug: string;
      telefone?: string | null;
    } | null = targetSellerSlug
      ? vendedores.find(
          (v) =>
            slugifySellerName(v.slug) === targetSellerSlug ||
            slugifySellerName(v.nome) === targetSellerSlug ||
            v.id === targetSellerSlug
        ) || null
      : null;

    if (targetSellerSlug && (!matchedSeller || !matchedSeller.telefone)) {
      const resolvedWithPhone = await resolveSellerByStoreSlug(params.sellerSlug, cfgEmpId);
      if (resolvedWithPhone) {
        matchedSeller = matchedSeller
          ? {
              ...matchedSeller,
              telefone: matchedSeller.telefone || resolvedWithPhone.telefone || null,
            }
          : resolvedWithPhone;
      }
    }

    const visibleProducts = produtos.filter((p) =>
      isProductVisibleInStorefront(p, produtos, params.isResellerMode)
    );

    return {
      settings: mergedSettings,
      seller: matchedSeller,
      allProducts: produtos,
      visibleProducts,
      variacoes,
      deliveryFees: taxas,
      error: null,
    };
  }

  // 2. Fallback de compatibilidade enquanto a RPC loja_catalogo não estiver publicada
  //    ISOLAMENTO ESTRITO: nunca consulta produtos sem empresa_id confirmado.
  if (!activeEmpresaId) {
    return {
      settings: { ...DEFAULT_STOREFRONT_SETTINGS },
      seller: null,
      allProducts: [],
      visibleProducts: [],
      variacoes: [],
      deliveryFees: [],
      notFound: true,
      error: null,
    };
  }

  let prodQuery = supabase
    .from('produtos')
    .select(PUBLIC_PRODUCT_SELECT_COLS)
    .eq('empresa_id', activeEmpresaId)
    .order('nome', { ascending: true });

  const [settings, seller, initialProdRes, feesRes] = await Promise.all([
    fetchStorefrontSettings(activeEmpresaId),
    resolveSellerByStoreSlug(params.sellerSlug, activeEmpresaId),
    prodQuery,
    fetchTaxasEntregaBairros(),
  ]);

  let prodRes: { data: any[] | null; error: any } = initialProdRes;
  if (prodRes.error && isMissingColumnOrSchemaError(prodRes.error)) {
    prodRes = await supabase
      .from('produtos')
      .select('id, nome, variacao, tipo_produto, produto_raiz_id, quantidade_por_kit, preco_venda, estoque_atual, ativo, exibir_loja_virtual, tipo_venda, imagem_url')
      .eq('empresa_id', activeEmpresaId)
      .order('nome', { ascending: true });
  }

  const deliveryFees = feesRes.ok && feesRes.data ? feesRes.data : [];

  if (prodRes.error) {
    return {
      settings,
      seller,
      allProducts: [],
      visibleProducts: [],
      variacoes: [],
      deliveryFees,
      error: extractSupabaseError(prodRes.error, 'Erro ao carregar catálogo de produtos.'),
    };
  }

  const allProducts = ((prodRes.data || []) as any[]).map((row) => ({
    ...row,
    preco_custo: 0,
  })) as Produto[];
  const visibleProducts = allProducts.filter((p) =>
    isProductVisibleInStorefront(p, allProducts, params.isResellerMode)
  );

  return {
    settings,
    seller,
    allProducts,
    visibleProducts,
    variacoes: [],
    deliveryFees,
    error: null,
  };
}

export interface SubmitStorefrontOrderInput {
  nome: string;
  telefone: string;
  endereco: string;
  numero: string;
  complemento?: string;
  semNumero?: boolean;
  cidade: string;
  estado?: string;
  bairro: string;
  pontoReferencia?: string;
  observacaoCliente?: string;
  formaPagamento: 'dinheiro' | 'cartao' | 'pix';
  vendedorId?: string | null;
  vendedorNome?: string | null;
  vendedorSlug?: string | null;
  isResellerMode: boolean;
  items: Array<{ produto: Produto; quantidade: number }>;
  allProducts: Produto[];
  taxaEntrega?: number;
  empresaId?: string | null;
  empresaSlug?: string | null;
  canal?: 'portal' | 'loja_virtual' | 'pdv';
}

export async function submitPublicStorefrontOrder(
  input: SubmitStorefrontOrderInput
): Promise<StorefrontApiResult<{ pedidoId: string; total: number; telefoneNormalizado: string }>> {
  const activeEmpresaId = input.empresaId ?? getActiveEmpresaId();
  const cleanName = input.nome.trim();
  const cleanDigits = normalizeBrazilianWhatsApp(input.telefone);
  const cleanRua = input.endereco.trim();
  const semNumero = Boolean(input.semNumero);
  const cleanNumero = semNumero ? 'S/N' : input.numero.trim();
  const cleanComplemento = (input.complemento || '').trim();
  const cleanCidade = input.cidade.trim();
  const cleanEstado = (input.estado || '').trim().toUpperCase().slice(0, 2);
  const cleanBairro = input.bairro.trim();
  const cleanRef = (input.pontoReferencia || '').trim();
  const cleanObs = (input.observacaoCliente || '').trim();
  const cidadeComUf = cleanEstado ? `${cleanCidade} - ${cleanEstado}` : cleanCidade;

  if (!cleanName || cleanDigits.length < 10) {
    return {
      ok: false,
      error: { message: 'Preencha seu nome e WhatsApp válido com DDD.' },
    };
  }
  if (!cleanRua || !cleanCidade || !cleanBairro) {
    return {
      ok: false,
      error: { message: 'Preencha Rua/Logradouro, Bairro e Cidade para a entrega.' },
    };
  }

  const validItems = input.items.filter((it) => it.quantidade > 0);
  if (validItems.length === 0) {
    return {
      ok: false,
      error: { message: 'Adicione pelo menos 1 produto ao seu pedido.' },
    };
  }

  const taxaEntrega =
    input.taxaEntrega !== undefined && Number.isFinite(Number(input.taxaEntrega))
      ? Math.max(0, Number(Number(input.taxaEntrega).toFixed(2)))
      : 0;

  const enderecoCompleto = [
    cleanNumero ? `${cleanRua}, ${cleanNumero}` : cleanRua,
    cleanComplemento || null,
    cidadeComUf || null,
  ]
    .filter(Boolean)
    .join(' - ');

  const observacoes = [
    input.isResellerMode ? 'Revenda' : null,
    semNumero ? 'sem_numero: true (Endereço sem número)' : null,
    cleanComplemento ? `Compl.: ${cleanComplemento}` : null,
    cleanRef ? `Ref: ${cleanRef}` : null,
    cleanObs || null,
  ]
    .filter(Boolean)
    .join(' • ');

  const cleanSlugVendedor =
    input.vendedorSlug && String(input.vendedorSlug).trim()
      ? String(input.vendedorSlug).trim()
      : null;

  const rpcRes = await criarPedidoUnificado({
    p_empresa_id: activeEmpresaId || null,
    p_canal_origem: 'loja_virtual',
    p_cliente_nome: cleanName,
    p_cliente_telefone: cleanDigits,
    p_endereco: enderecoCompleto,
    p_bairro: cleanBairro || null,
    p_itens: validItems.map((it) => ({
      produto_id: it.produto.id,
      quantidade: Math.max(1, Math.round(Number(it.quantidade) || 1)),
    })),
    p_taxa_entrega: taxaEntrega,
    p_forma_pagamento: input.formaPagamento,
    p_slug_vendedor: cleanSlugVendedor,
    p_vendedor_id: null,
    p_observacoes: observacoes || null,
    p_status: 'em_analise',
    p_canal: input.canal || 'loja_virtual',
  });

  if (!rpcRes.ok || !rpcRes.data) {
    return {
      ok: false,
      error:
        rpcRes.error ||
        extractSupabaseError(null, 'Não foi possível registrar seu pedido.'),
    };
  }

  const subtotalFallback = Number(
    validItems
      .reduce(
        (sum, it) => sum + (Number(it.produto.preco_venda) || 0) * it.quantidade,
        0
      )
      .toFixed(2)
  );
  const valorTotal =
    rpcRes.data.valorTotal !== undefined
      ? rpcRes.data.valorTotal
      : Number((subtotalFallback + taxaEntrega).toFixed(2));

  return {
    ok: true,
    data: {
      pedidoId: rpcRes.data.pedidoId,
      total: Number.isFinite(valorTotal) ? valorTotal : 0,
      telefoneNormalizado: rpcRes.data.telefoneNormalizado || cleanDigits,
    },
  };
}
