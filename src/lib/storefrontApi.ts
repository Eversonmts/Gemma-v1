import { extractSupabaseError, SupabaseErrorState } from '../components/SupabaseErrorAlert';
import { getActiveEmpresaId } from './empresaTenant';
import { normalizeBrazilianWhatsApp } from './storefrontTracking';
import {
  PaymentMethod,
  ProductSaleAudience,
  Produto,
  UsuarioEquipe,
} from '../types/gema';
import { cleanPhoneDigits, getProductAvailableStock, phonesMatch } from './format';
import {
  fetchTaxasEntregaBairros,
  slugifySellerName,
  TaxaEntregaBairro,
} from './publicChatApi';
import { supabase } from './supabase';

export const STOREFRONT_BASE_URL = 'https://gemma-v1-nu.vercel.app/lojavirtual';
const STORE_SETTINGS_STORAGE_KEY = 'gema_storefront_settings_v1';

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

export const DEFAULT_STOREFRONT_SETTINGS: StorefrontSettings = {
  loja_ativa: true,
  nome_loja: 'GEMA - Galinha Caipira',
  slogan: 'Sítio & Produção Colonial • Direto do Produtor',
  banner_url: '',
  logo_url: '',
  chave_pix: '',
  whatsapp_contato: '',
  taxa_entrega_padrao: 15,
  regras_entrega:
    'Entrega via motoboy ou Uber Moto, conforme a localização. Entrega em até 2 dias (confirmamos o melhor dia e horário pelo WhatsApp). Taxa padrão: R$ 15,00 (caso haja necessidade de alterar o valor conforme a localização, você será informado antes da entrega). Não trabalhamos com retirada no local.',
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

function readLocalSettings(): Partial<StorefrontSettings> {
  try {
    if (typeof window === 'undefined') return {};
    const raw = window.localStorage.getItem(STORE_SETTINGS_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function writeLocalSettings(patch: Partial<StorefrontSettings>): void {
  try {
    if (typeof window === 'undefined') return;
    const current = readLocalSettings();
    window.localStorage.setItem(
      STORE_SETTINGS_STORAGE_KEY,
      JSON.stringify({ ...current, ...patch })
    );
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

/**
 * Faz upload de foto de produto, logo ou banner da loja.
 * Tenta Supabase Storage (`loja-virtual` -> `produtos` -> `fechamentos-anexos` -> `comprovantes-comissao`)
 * e usa fallback automático em data URL comprimido caso nenhum bucket público exista ainda.
 */
export async function uploadStoreImage(
  file: File,
  folder: 'produtos' | 'loja',
  options?: { maxWidth?: number; quality?: number }
): Promise<StorefrontApiResult<{ url: string; storageUsed: boolean }>> {
  try {
    if (!file.type.startsWith('image/')) {
      return {
        ok: false,
        error: { message: 'Selecione um arquivo de imagem válido (JPG, PNG ou WebP).' },
      };
    }
    if (file.size > 12 * 1024 * 1024) {
      return {
        ok: false,
        error: { message: 'A imagem deve ter no máximo 12 MB.' },
      };
    }

    const { blob, dataUrl } = await compressImageFile(
      file,
      options?.maxWidth ?? (folder === 'loja' ? 1280 : 800),
      options?.quality ?? 0.82
    );

    const path = `${folder}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.jpg`;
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
          .upload(path, blob, {
            cacheControl: '3600',
            contentType: 'image/jpeg',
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
  options?: { revenda?: boolean }
): string {
  const params = new URLSearchParams();
  if (slug) params.set('v', slug);
  if (options?.revenda) params.set('tipo', 'revenda');
  const qs = params.toString();
  return qs ? `${STOREFRONT_BASE_URL}?${qs}` : STOREFRONT_BASE_URL;
}

export function buildRelativeStoreUrl(
  slug?: string | null,
  options?: { revenda?: boolean }
): string {
  const params = new URLSearchParams();
  if (slug) params.set('v', slug);
  if (options?.revenda) params.set('tipo', 'revenda');
  const qs = params.toString();
  return qs ? `/lojavirtual?${qs}` : '/lojavirtual';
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

export async function fetchStorefrontSettings(): Promise<StorefrontSettings> {
  const local = readLocalSettings();
  try {
    const { data, error } = await supabase
      .from('configuracao_atendimento_ia')
      .select('*')
      .eq('id', 1)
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
      taxa_entrega_padrao: Math.max(
        0,
        Number(
          row.taxa_entrega_padrao ??
            row.taxa_entrega_padrao_fallback ??
            local.taxa_entrega_padrao ??
            DEFAULT_STOREFRONT_SETTINGS.taxa_entrega_padrao
        ) || 0
      ),
      regras_entrega:
        String(row.regras_entrega || local.regras_entrega || '').trim() ||
        DEFAULT_STOREFRONT_SETTINGS.regras_entrega,
    };
    writeLocalSettings(next);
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
  const current = await fetchStorefrontSettings();
  const next: StorefrontSettings = {
    ...current,
    ...input,
  };
  writeLocalSettings(next);

  try {
    const safeTaxaPadrao = Math.max(
      0,
      Number(Number(next.taxa_entrega_padrao ?? DEFAULT_STOREFRONT_SETTINGS.taxa_entrega_padrao).toFixed(2))
    );

    const corePayload: Record<string, any> = {
      id: 1,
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

    const { error } = await supabase
      .from('configuracao_atendimento_ia')
      .upsert(fullPayload, { onConflict: 'id' });

    if (error) {
      if (isMissingColumnOrSchemaError(error)) {
        const retryWithPadrao = await supabase
          .from('configuracao_atendimento_ia')
          .upsert({ ...corePayload, taxa_entrega_padrao: safeTaxaPadrao }, { onConflict: 'id' });
        if (!retryWithPadrao.error) {
          return { ok: true, data: next };
        }
        const retry = await supabase
          .from('configuracao_atendimento_ia')
          .upsert(corePayload, { onConflict: 'id' });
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
  rawSlug: string | null | undefined
): Promise<{ id: string; nome: string; slug: string } | null> {
  const target = slugifySellerName(String(rawSlug || '').trim());
  if (!target) return null;

  try {
    const { data, error } = await supabase
      .from('usuarios_equipe')
      .select('id, nome, perfil, ativo, slug_loja')
      .eq('ativo', true);

    if (!error && Array.isArray(data)) {
      for (const row of data as Record<string, any>[]) {
        const explicitSlug = slugifySellerName(String(row.slug_loja || ''));
        const nameSlug = slugifySellerName(String(row.nome || ''));
        if (explicitSlug === target || nameSlug === target || String(row.id) === target) {
          return {
            id: String(row.id),
            nome: String(row.nome || 'Equipe'),
            slug: explicitSlug || nameSlug || target,
          };
        }
      }
    }

    if (error && isMissingColumnOrSchemaError(error)) {
      const retry = await supabase
        .from('usuarios_equipe')
        .select('id, nome, perfil, ativo')
        .eq('ativo', true);

      if (!retry.error && Array.isArray(retry.data)) {
        for (const row of retry.data as Record<string, any>[]) {
          const nameSlug = slugifySellerName(String(row.nome || ''));
          if (nameSlug === target || String(row.id) === target) {
            return {
              id: String(row.id),
              nome: String(row.nome || 'Equipe'),
              slug: nameSlug || target,
            };
          }
        }
      }
    }
  } catch {
    return null;
  }

  return null;
}

export async function fetchPublicStorefrontContext(params: {
  sellerSlug?: string | null;
  isResellerMode: boolean;
  empresaId?: string | null;
}): Promise<{
  settings: StorefrontSettings;
  seller: { id: string; nome: string; slug: string } | null;
  allProducts: Produto[];
  visibleProducts: Produto[];
  deliveryFees: TaxaEntregaBairro[];
  error?: SupabaseErrorState | null;
}> {
  const activeEmpresaId = params.empresaId ?? getActiveEmpresaId();
  let prodQuery = supabase.from('produtos').select('*').order('nome', { ascending: true });
  if (activeEmpresaId) {
    prodQuery = prodQuery.eq('empresa_id', activeEmpresaId);
  }

  const [settings, seller, initialProdRes, feesRes] = await Promise.all([
    fetchStorefrontSettings(),
    resolveSellerByStoreSlug(params.sellerSlug),
    prodQuery,
    fetchTaxasEntregaBairros(),
  ]);

  let prodRes = initialProdRes;
  if (
    prodRes.error &&
    (String(prodRes.error.code) === '42703' ||
      String(prodRes.error.message || '').toLowerCase().includes('empresa_id'))
  ) {
    prodRes = await supabase.from('produtos').select('*').order('nome', { ascending: true });
  }

  const deliveryFees = feesRes.ok && feesRes.data ? feesRes.data : [];

  if (prodRes.error) {
    return {
      settings,
      seller,
      allProducts: [],
      visibleProducts: [],
      deliveryFees,
      error: extractSupabaseError(prodRes.error, 'Erro ao carregar catálogo de produtos.'),
    };
  }

  const allProducts = (prodRes.data || []) as Produto[];
  const visibleProducts = allProducts.filter((p) =>
    isProductVisibleInStorefront(p, allProducts, params.isResellerMode)
  );

  return {
    settings,
    seller,
    allProducts,
    visibleProducts,
    deliveryFees,
    error: null,
  };
}

export interface SubmitStorefrontOrderInput {
  nome: string;
  telefone: string;
  endereco: string;
  numero: string;
  cidade: string;
  estado?: string;
  bairro: string;
  pontoReferencia?: string;
  observacaoCliente?: string;
  formaPagamento: 'dinheiro' | 'cartao' | 'pix';
  vendedorId?: string | null;
  vendedorNome?: string | null;
  isResellerMode: boolean;
  items: Array<{ produto: Produto; quantidade: number }>;
  allProducts: Produto[];
  taxaEntrega?: number;
  empresaId?: string | null;
}

export async function submitPublicStorefrontOrder(
  input: SubmitStorefrontOrderInput
): Promise<StorefrontApiResult<{ pedidoId: string; total: number; telefoneNormalizado: string }>> {
  const activeEmpresaId = input.empresaId ?? getActiveEmpresaId();
  const cleanName = input.nome.trim();
  const cleanDigits = normalizeBrazilianWhatsApp(input.telefone);
  const cleanRua = input.endereco.trim();
  const cleanNumero = input.numero.trim();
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

  try {
    // 1. Reaproveita ou cria cliente em `clientes` (respeitando empresa_id)
    let clienteId: string | null = null;
    let existingQuery = supabase
      .from('clientes')
      .select('id, telefone')
      .limit(1000);
    if (activeEmpresaId) {
      existingQuery = existingQuery.eq('empresa_id', activeEmpresaId);
    }
    let existingClientsRes = await existingQuery;
    if (
      existingClientsRes.error &&
      (String(existingClientsRes.error.code) === '42703' ||
        String(existingClientsRes.error.message || '').toLowerCase().includes('empresa_id'))
    ) {
      existingClientsRes = await supabase
        .from('clientes')
        .select('id, telefone')
        .limit(1000);
    }
    const existingClients = existingClientsRes.data;

    if (Array.isArray(existingClients)) {
      const matched = existingClients.find((c: any) =>
        phonesMatch(c.telefone, cleanDigits)
      );
      if (matched?.id) {
        clienteId = String(matched.id);
        const obsClientParts = [
          cleanRef ? `Ref: ${cleanRef}` : null,
          cleanObs || null,
        ].filter(Boolean);
        await supabase
          .from('clientes')
          .update({
            nome: cleanName,
            telefone: cleanDigits,
            ...(cleanRua ? { endereco: cleanRua } : {}),
            ...(cleanNumero ? { numero: cleanNumero } : {}),
            ...(cleanCidade ? { cidade: cleanCidade } : {}),
            ...(cleanBairro ? { bairro: cleanBairro } : {}),
            ...(obsClientParts.length > 0 ? { observacoes: obsClientParts.join(' • ') } : {}),
            ...(input.isResellerMode ? { tipo_cliente: 'revenda', eh_revenda: true } : {}),
          })
          .eq('id', clienteId)
          .then(async (res) => {
            if (res.error && isMissingColumnOrSchemaError(res.error)) {
              await supabase
                .from('clientes')
                .update({
                  nome: cleanName,
                  telefone: cleanDigits,
                  ...(cleanRua ? { endereco: cleanRua } : {}),
                  ...(cleanNumero ? { numero: cleanNumero } : {}),
                  ...(cleanCidade ? { cidade: cleanCidade } : {}),
                  ...(cleanBairro ? { bairro: cleanBairro } : {}),
                })
                .eq('id', clienteId!);
            }
          });
      }
    }

    if (!clienteId) {
      const obsClientParts = [
        cleanRef ? `Ref: ${cleanRef}` : null,
        cleanObs || null,
      ].filter(Boolean);

      const clientPayload: Record<string, any> = {
        nome: cleanName,
        telefone: cleanDigits,
        endereco: cleanRua || null,
        numero: cleanNumero || null,
        cidade: cleanCidade || null,
        bairro: cleanBairro || null,
        observacoes: obsClientParts.length > 0 ? obsClientParts.join(' • ') : null,
        tipo_cliente: input.isResellerMode ? 'revenda' : 'final',
        eh_revenda: input.isResellerMode,
        taxa_entrega_padrao: 0,
        saldo_devedor: 0,
        vendedor_id: input.vendedorId || null,
        ...(activeEmpresaId ? { empresa_id: activeEmpresaId } : {}),
      };

      let insertCli = await supabase
        .from('clientes')
        .insert([clientPayload])
        .select('id')
        .single();

      if (insertCli.error && isMissingColumnOrSchemaError(insertCli.error)) {
        delete clientPayload.eh_revenda;
        delete clientPayload.empresa_id;
        insertCli = await supabase
          .from('clientes')
          .insert([clientPayload])
          .select('id')
          .single();
      }

      if (insertCli.error || !insertCli.data?.id) {
        return {
          ok: false,
          error: extractSupabaseError(
            insertCli.error,
            'Não foi possível registrar seus dados de cliente.'
          ),
        };
      }
      clienteId = String(insertCli.data.id);
    }

    // 2. Calcula totais e custo estimado
    const valorProdutos = Number(
      validItems
        .reduce(
          (sum, it) => sum + (Number(it.produto.preco_venda) || 0) * it.quantidade,
          0
        )
        .toFixed(2)
    );
    const custoTotal = Number(
      validItems
        .reduce((sum, it) => {
          const explicitCost = Number(it.produto.preco_custo) || 0;
          if (explicitCost > 0) return sum + explicitCost * it.quantidade;
          if (it.produto.tipo_produto === 'kit' && it.produto.produto_raiz_id) {
            const root = input.allProducts.find(
              (p) => p.id === it.produto.produto_raiz_id
            );
            const mult = Math.max(1, Number(it.produto.quantidade_por_kit) || 1);
            return sum + (Number(root?.preco_custo) || 0) * mult * it.quantidade;
          }
          return sum;
        }, 0)
        .toFixed(2)
    );
    const taxaEntrega = Math.max(
      0,
      Number(
        (
          input.taxaEntrega !== undefined && Number.isFinite(Number(input.taxaEntrega))
            ? Number(input.taxaEntrega)
            : DEFAULT_STOREFRONT_SETTINGS.taxa_entrega_padrao
        ).toFixed(2)
      )
    );
    const valorTotal = Number((valorProdutos + taxaEntrega).toFixed(2));
    const lucroEstimado = Number((valorProdutos - custoTotal).toFixed(2));

    const payLabel =
      input.formaPagamento === 'pix'
        ? 'Pix'
        : input.formaPagamento === 'cartao'
          ? 'Cartão'
          : 'Dinheiro';

    const obsParts = [
      `Pedido via Loja Virtual (${input.isResellerMode ? 'Revenda' : 'Consumidor Final'})`,
      `Cidade/UF: ${cidadeComUf}`,
      cleanRef ? `Ponto de ref.: ${cleanRef}` : null,
      cleanObs ? `Obs. cliente: ${cleanObs}` : null,
      `Taxa de entrega aplicada: R$ ${taxaEntrega.toFixed(2).replace('.', ',')}`,
      `Pagamento na entrega: ${payLabel}`,
      input.vendedorNome ? `Link vendedor: ${input.vendedorNome}` : null,
    ].filter(Boolean);

    // 3. Insere em `pedidos` com status: 'analise' (aguardando aprovação do gestor)
    const orderPayload: Record<string, any> = {
      cliente_id: clienteId,
      cliente_nome: cleanName,
      vendedor_id: input.vendedorId || null,
      vendedor_nome: input.vendedorNome || null,
      status: 'analise',
      origem: 'loja_virtual',
      forma_pagamento: input.formaPagamento as PaymentMethod,
      status_pagamento: 'aguardando',
      valor_produtos: valorProdutos,
      taxa_entrega: taxaEntrega,
      valor_total: valorTotal,
      custo_total_produtos: custoTotal,
      lucro_estimado: lucroEstimado,
      data_entrega: null,
      observacoes: obsParts.join(' • '),
      ...(activeEmpresaId ? { empresa_id: activeEmpresaId } : {}),
    };

    let orderInsert = await supabase
      .from('pedidos')
      .insert([orderPayload])
      .select('id')
      .single();

    if (orderInsert.error && isMissingColumnOrSchemaError(orderInsert.error)) {
      delete orderPayload.origem;
      delete orderPayload.empresa_id;
      orderInsert = await supabase
        .from('pedidos')
        .insert([orderPayload])
        .select('id')
        .single();
    }

    if (orderInsert.error || !orderInsert.data?.id) {
      return {
        ok: false,
        error: extractSupabaseError(
          orderInsert.error,
          'Não foi possível registrar seu pedido.'
        ),
      };
    }

    const pedidoId = String(orderInsert.data.id);

    // 4. Insere itens em `pedido_itens`
    const itemRows = validItems.map((it) => {
      const explicitCost = Number(it.produto.preco_custo) || 0;
      let unitCost = explicitCost;
      if (
        unitCost <= 0 &&
        it.produto.tipo_produto === 'kit' &&
        it.produto.produto_raiz_id
      ) {
        const root = input.allProducts.find((p) => p.id === it.produto.produto_raiz_id);
        const mult = Math.max(1, Number(it.produto.quantidade_por_kit) || 1);
        unitCost = (Number(root?.preco_custo) || 0) * mult;
      }

      return {
        pedido_id: pedidoId,
        produto_id: it.produto.id,
        produto_nome: it.produto.nome,
        quantidade: it.quantidade,
        preco_unitario_venda: Number(it.produto.preco_venda) || 0,
        preco_unitario_custo: unitCost,
      };
    });

    const { error: itemsErr } = await supabase.from('pedido_itens').insert(itemRows);
    if (itemsErr) {
      return {
        ok: false,
        error: extractSupabaseError(itemsErr, 'Pedido criado, mas erro ao gravar itens.'),
      };
    }

    return { ok: true, data: { pedidoId, total: valorTotal, telefoneNormalizado: cleanDigits } };
  } catch (err: any) {
    return {
      ok: false,
      error: extractSupabaseError(err, 'Erro inesperado ao enviar pedido.'),
    };
  }
}
