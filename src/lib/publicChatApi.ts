import { extractSupabaseError, SupabaseErrorState } from '../components/SupabaseErrorAlert';
import { PaymentMethod, Pedido, Produto } from '../types/gema';
import {
  formatBRL,
  formatFullAddressForMaps,
  formatScheduleLabel,
  formatShortDate,
  getOrderAddressParts,
  getProductAvailableStock,
} from './format';
import { PAYMENT_METHOD_DISPLAY } from './orderMutations';
import { supabase } from './supabase';
import {
  getActiveEmpresaId,
  getActiveEmpresaSlug,
  getEmpresaCacheScope,
} from './empresaTenant';
import { criarPedidoUnificado } from '../services/orderService';

export type WhatsAppTemplateKey =
  | 'aprovado'
  | 'confirmacao'
  | 'em_rota'
  | 'proxima'
  | 'entregue';

export interface WhatsAppTemplatesConfig {
  msg_whatsapp_aprovado: string;
  msg_whatsapp_confirmacao: string;
  msg_whatsapp_em_rota: string;
  msg_whatsapp_proxima: string;
  msg_whatsapp_entregue: string;
}

export interface ConfiguracaoAtendimentoIA {
  id: number;
  nome_atendente: string;
  titulo_atendimento?: string | null;
  slogan?: string | null;
  foto_perfil_url?: string | null;
  telefone_contato?: string | null;
  usar_ia_google: boolean;
  modelo_ia?: string | null;
  mensagem_boas_vindas: string;
  prompt_instrucoes_vendas: string;
  taxa_entrega_padrao_fallback: number;
  whatsapp_loja?: string | null;
  msg_whatsapp_aprovado?: string;
  msg_whatsapp_confirmacao?: string;
  msg_whatsapp_em_rota?: string;
  msg_whatsapp_proxima?: string;
  msg_whatsapp_entregue?: string;
}

export interface TaxaEntregaBairro {
  id: string;
  cidade: string;
  bairro: string;
  valor: number;
  ativo: boolean;
  /** Alias legado para compatibilidade com componentes antigos */
  bairro_ou_regiao: string;
  /** Alias legado para compatibilidade com componentes antigos */
  valor_taxa: number;
}

export type DeliveryFeeOrigin = 'bairro' | 'cidade' | 'padrao';

export interface CalculatedDeliveryFeeResult {
  valor: number;
  origem: DeliveryFeeOrigin;
  label: string;
  usedRpc: boolean;
}

export interface CatalogoPublicoChatItem {
  id: string;
  nome: string;
  variacao?: string | null;
  preco_venda: number;
  estoque_disponivel: number;
  tipo_produto?: string | null;
  produto_raiz_id?: string | null;
  quantidade_por_kit?: number | null;
  imagem_url?: string | null;
  ativo?: boolean;
  exibir_loja_virtual?: boolean;
  tipo_venda?: string | null;
  descricao?: string | null;
}

export const DEFAULT_SERVED_CITIES = [
  'Pinhais',
  'Colombo',
  'Quatro Barras',
  'Campina Grande do Sul',
  'São José dos Pinhais',
  'Curitiba',
  'Piraquara',
] as const;

export function getServedCitiesFromTaxas(taxas: TaxaEntregaBairro[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const t of taxas) {
    if (t.ativo === false) continue;
    const city = String(t.cidade || '').trim();
    if (!city) continue;
    const key = city
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      result.push(city);
    }
  }
  return result.length > 0 ? result : [...DEFAULT_SERVED_CITIES];
}

export interface SellerChatLinkItem {
  id: string;
  nome: string;
  slug: string;
  telefone?: string | null;
  avatar_url?: string | null;
  titulo_atendimento?: string | null;
  nome_exibicao?: string | null;
}

export interface QuickOrderSellerHeaderOverride {
  nome_exibicao?: string | null;
  titulo_atendimento?: string | null;
  avatar_url?: string | null;
}

export function isSafeMediaUrl(url?: string | null): boolean {
  const clean = String(url || '').trim();
  if (!clean) return false;
  if (clean.startsWith('/') && !clean.startsWith('//')) return true;
  try {
    const parsed = new URL(clean);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

export function sanitizeMediaUrl(url?: string | null): string | null {
  const clean = String(url || '').trim();
  return isSafeMediaUrl(clean) ? clean : null;
}

export const KIT_04_GALINHAS_DESCRIPTION =
  'Kit com 04 Galinhas Caipiras abatidas e limpas, prontas para o preparo.';

export function normalizeKitDisplayDescription(input: {
  nome?: string | null;
  variacao?: string | null;
  descricao?: string | null;
  tipo_produto?: string | null;
  quantidade_por_kit?: number | null;
}): string {
  const nomeLower = String(input.nome || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
  const rawDesc =
    String(input.variacao || '').trim() ||
    String(input.descricao || '').trim();
  const descLower = rawDesc
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();

  const isKit4Galinhas =
    (nomeLower.includes('galinha') &&
      nomeLower.includes('caipira') &&
      (/\b0?4\b/.test(nomeLower) || Number(input.quantidade_por_kit) === 4)) ||
    (descLower.includes('galinha') &&
      descLower.includes('caipira') &&
      /\b0?4\b/.test(descLower));

  if (isKit4Galinhas) {
    return KIT_04_GALINHAS_DESCRIPTION;
  }

  if (rawDesc) return rawDesc;
  if (input.tipo_produto === 'kit') {
    const qty = Math.max(1, Number(input.quantidade_por_kit) || 1);
    return `Kit com ${String(qty).padStart(2, '0')} unidades selecionadas.`;
  }
  return '';
}

export interface PublicChatOrderPayload {
  empresa_id?: string | null;
  empresa_slug?: string | null;
  atendimento_slug: string;
  cliente_nome: string;
  cliente_telefone: string;
  endereco: string;
  bairro: string;
  produto_id: string;
  quantidade: number;
  taxa_entrega: number;
  forma_pagamento: PaymentMethod | 'nao_informado';
  observacoes?: string | null;
}

export interface PublicChatCreatedOrderResult {
  pedido_id?: string | null;
  tracking_token?: string | null;
  vendedor_nome?: string | null;
  valor_produtos?: number;
  taxa_entrega?: number;
  valor_total?: number;
  raw?: unknown;
}

export interface PublicChatApiResult<T> {
  ok: boolean;
  data?: T;
  error?: SupabaseErrorState;
}

export const DEFAULT_SALES_PROMPT = `Você é um atendente comercial simpático, ágil e objetivo da nossa loja.
Conduza o cliente passo a passo até o fechamento do pedido:
1. Apresente os kits/produtos disponíveis do catálogo com os preços corretos e ajude o cliente a escolher a melhor opção e a quantidade.
2. Pergunte o nome completo e o telefone/WhatsApp com DDD.
3. Pergunte o bairro e o endereço completo (rua, número, complemento/ponto de referência) e informe o valor exato da taxa de entrega usando a tabela de bairros (ou a taxa padrão quando o bairro não estiver listado).
4. Pergunte a forma de pagamento preferida (Pix, Dinheiro ou Cartão).
5. Antes de finalizar, apresente um resumo claro com produto, quantidade, endereço, taxa de entrega, valor total e pagamento, pedindo a confirmação final do cliente.
Nunca invente produtos, preços ou taxas fora dos dados informados.`;

export const WA_TEMPLATE_VARIABLES: Array<{ token: string; desc: string }> = [
  { token: '{{link_acompanhamento}}', desc: 'Link direto para acompanhar o pedido' },
  { token: '{{pedido_codigo}}', desc: 'Código curto do pedido' },
  { token: '{{status_pedido}}', desc: 'Status atual do pedido' },
  { token: '{{cliente_nome}}', desc: 'Nome do cliente' },
  { token: '{{valor_total}}', desc: 'Valor total em R$' },
  { token: '{nome}', desc: 'Nome do cliente (atalho)' },
  { token: '{itens}', desc: 'Resumo dos itens' },
  { token: '{total}', desc: 'Valor total em R$ (atalho)' },
  { token: '{taxa}', desc: 'Taxa de entrega' },
  { token: '{endereco}', desc: 'Endereço completo' },
  { token: '{pagamento}', desc: 'Forma de pagamento' },
  { token: '{observacoes}', desc: 'Data/horário ou obs' },
];

export const DEFAULT_WA_TEMPLATES: WhatsAppTemplatesConfig = {
  msg_whatsapp_aprovado:
    'Olá {{cliente_nome}}! Seu pedido {{pedido_codigo}} foi aprovado ✅ e já foi inserido na nossa próxima rota de entrega (prazo de até 2 dias via motoboy/Uber Moto).\n*Itens:* {itens}\n*Acompanhe seu pedido:* {{link_acompanhamento}}',
  msg_whatsapp_confirmacao: `Olá {{cliente_nome}}! Seu pedido {{pedido_codigo}} foi confirmado ✅
*Itens:* {itens}
*Endereço:* {endereco}
*Taxa de entrega:* {taxa}
*Total:* {{valor_total}} ({pagamento})
*Entrega / Obs:* {observacoes}
*Acompanhe seu pedido:* {{link_acompanhamento}}`,
  msg_whatsapp_em_rota: `Olá {{cliente_nome}}! Seu pedido {{pedido_codigo}} acabou de sair para entrega 🚚💨
*Itens:* {itens}
*Endereço:* {endereco}
*Valor a pagar:* {{valor_total}} ({pagamento})
*Acompanhe em tempo real:* {{link_acompanhamento}}`,
  msg_whatsapp_proxima:
    'Olá {{cliente_nome}}! Sua entrega {{pedido_codigo}} é a PRÓXIMA da nossa rota! 📍 Endereço: {endereco} | 💰 Total: {{valor_total}} ({pagamento}). Acompanhe aqui: {{link_acompanhamento}}',
  msg_whatsapp_entregue: `Olá {{cliente_nome}}! Seu pedido {{pedido_codigo}} foi entregue com sucesso 🎉
*Itens:* {itens}
*Total:* {{valor_total}} ({pagamento})
Obrigado pela preferência! Qualquer dúvida estamos à disposição.`,
};

export const DEFAULT_CHAT_CONFIG: ConfiguracaoAtendimentoIA = {
  id: 1,
  nome_atendente: 'Atendimento Oficial',
  titulo_atendimento: 'Atendimento Oficial',
  slogan: 'Pedidos rápidos, entrega ágil e atendimento direto',
  foto_perfil_url: null,
  telefone_contato: null,
  usar_ia_google: false,
  modelo_ia: 'gemini-4-hydrogen',
  mensagem_boas_vindas:
    'Olá! Seja bem-vindo(a)! 😊 Estou aqui para te ajudar a fazer seu pedido rapidinho. Qual produto ou kit você gostaria de pedir hoje?',
  prompt_instrucoes_vendas: DEFAULT_SALES_PROMPT,
  taxa_entrega_padrao_fallback: 15,
  whatsapp_loja: null,
  msg_whatsapp_aprovado: DEFAULT_WA_TEMPLATES.msg_whatsapp_aprovado,
  msg_whatsapp_confirmacao: DEFAULT_WA_TEMPLATES.msg_whatsapp_confirmacao,
  msg_whatsapp_em_rota: DEFAULT_WA_TEMPLATES.msg_whatsapp_em_rota,
  msg_whatsapp_proxima: DEFAULT_WA_TEMPLATES.msg_whatsapp_proxima,
  msg_whatsapp_entregue: DEFAULT_WA_TEMPLATES.msg_whatsapp_entregue,
};

const EXT_CHAT_CONFIG_STORAGE_KEY = 'gema_chat_config_ext_v2';

interface ExtendedChatConfigCache {
  titulo_atendimento?: string | null;
  slogan?: string | null;
  modelo_ia?: string | null;
  msg_whatsapp_proxima?: string;
  msg_whatsapp_aprovado?: string;
}

const SELLER_HEADER_OVERRIDE_PREFIX = 'lojacq_quickorder_seller_header:';

function normalizeSellerOverrideKey(key?: string | null): string {
  return String(key || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9_-]/g, '');
}

function getScopedSellerHeaderStorageKey(
  sellerKey: string,
  empresaScope?: string | null
): string {
  return `${SELLER_HEADER_OVERRIDE_PREFIX}${getEmpresaCacheScope(empresaScope)}:${normalizeSellerOverrideKey(sellerKey)}`;
}

export function readSellerHeaderOverride(
  sellerKeys: Array<string | null | undefined>,
  empresaScope?: string | null
): QuickOrderSellerHeaderOverride {
  if (typeof window === 'undefined') return {};
  for (const rawKey of sellerKeys) {
    const cleanKey = normalizeSellerOverrideKey(rawKey);
    if (!cleanKey) continue;
    try {
      const raw = window.localStorage.getItem(
        getScopedSellerHeaderStorageKey(cleanKey, empresaScope)
      );
      if (!raw) continue;
      const parsed = JSON.parse(raw) as QuickOrderSellerHeaderOverride;
      if (parsed && typeof parsed === 'object') {
        return {
          nome_exibicao: parsed.nome_exibicao?.trim() || null,
          titulo_atendimento: parsed.titulo_atendimento?.trim() || null,
          avatar_url: sanitizeMediaUrl(parsed.avatar_url),
        };
      }
    } catch {
      // ignora erro de leitura
    }
  }
  return {};
}

export function writeSellerHeaderOverride(
  sellerKeys: Array<string | null | undefined>,
  override: QuickOrderSellerHeaderOverride,
  empresaScope?: string | null
): void {
  if (typeof window === 'undefined') return;
  const payload: QuickOrderSellerHeaderOverride = {
    nome_exibicao: override.nome_exibicao?.trim() || null,
    titulo_atendimento: override.titulo_atendimento?.trim() || null,
    avatar_url: sanitizeMediaUrl(override.avatar_url),
  };
  for (const rawKey of sellerKeys) {
    const cleanKey = normalizeSellerOverrideKey(rawKey);
    if (!cleanKey) continue;
    try {
      window.localStorage.setItem(
        getScopedSellerHeaderStorageKey(cleanKey, empresaScope),
        JSON.stringify(payload)
      );
    } catch {
      // ignora erro de storage
    }
  }
}

function getScopedChatConfigKey(empresaScope?: string | null): string {
  return `${EXT_CHAT_CONFIG_STORAGE_KEY}:${getEmpresaCacheScope(empresaScope)}`;
}

function readExtendedConfigCache(empresaScope?: string | null): ExtendedChatConfigCache {
  try {
    if (typeof window === 'undefined') return {};
    const raw = window.localStorage.getItem(getScopedChatConfigKey(empresaScope));
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function writeExtendedConfigCache(
  patch: ExtendedChatConfigCache,
  empresaScope?: string | null
): void {
  try {
    if (typeof window === 'undefined') return;
    const current = readExtendedConfigCache(empresaScope);
    window.localStorage.setItem(
      getScopedChatConfigKey(empresaScope),
      JSON.stringify({ ...current, ...patch })
    );
  } catch {
    // ignore storage errors
  }
}

function isMissingColumnError(err: any): boolean {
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

export function slugifySellerName(value: string): string {
  return String(value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function normalizeConfigRow(
  raw: Record<string, any> | null | undefined,
  empresaScope?: string | null
): ConfiguracaoAtendimentoIA {
  const extCache = readExtendedConfigCache(empresaScope);
  if (!raw) {
    return {
      ...DEFAULT_CHAT_CONFIG,
      titulo_atendimento:
        extCache.titulo_atendimento ?? DEFAULT_CHAT_CONFIG.titulo_atendimento,
      slogan: extCache.slogan ?? DEFAULT_CHAT_CONFIG.slogan,
      modelo_ia: extCache.modelo_ia ?? DEFAULT_CHAT_CONFIG.modelo_ia,
      msg_whatsapp_aprovado:
        extCache.msg_whatsapp_aprovado || DEFAULT_WA_TEMPLATES.msg_whatsapp_aprovado,
      msg_whatsapp_proxima:
        extCache.msg_whatsapp_proxima || DEFAULT_WA_TEMPLATES.msg_whatsapp_proxima,
    };
  }
  const phone =
    String(
      raw.telefone_contato || raw.whatsapp_loja || raw.telefone_loja || raw.whatsapp || ''
    ).trim() || null;
  const rawTituloAtendimento =
    raw.titulo_atendimento !== undefined && String(raw.titulo_atendimento || '').trim()
      ? String(raw.titulo_atendimento).trim()
      : extCache.titulo_atendimento !== undefined &&
          String(extCache.titulo_atendimento || '').trim()
        ? String(extCache.titulo_atendimento).trim()
        : DEFAULT_CHAT_CONFIG.titulo_atendimento;
  const rawSlogan =
    raw.slogan !== undefined
      ? String(raw.slogan || '').trim() || null
      : extCache.slogan !== undefined
        ? extCache.slogan
        : DEFAULT_CHAT_CONFIG.slogan;
  const rawModel =
    String(raw.modelo_ia || extCache.modelo_ia || '').trim() ||
    DEFAULT_CHAT_CONFIG.modelo_ia;
  const rawAprovado =
    String(raw.msg_whatsapp_aprovado || extCache.msg_whatsapp_aprovado || '').trim() ||
    DEFAULT_WA_TEMPLATES.msg_whatsapp_aprovado;
  const rawProxima =
    String(raw.msg_whatsapp_proxima || extCache.msg_whatsapp_proxima || '').trim() ||
    DEFAULT_WA_TEMPLATES.msg_whatsapp_proxima;

  return {
    id: Number(raw.id ?? 1) || 1,
    nome_atendente:
      String(raw.nome_atendente || '').trim() || DEFAULT_CHAT_CONFIG.nome_atendente,
    titulo_atendimento: rawTituloAtendimento,
    slogan: rawSlogan,
    foto_perfil_url: sanitizeMediaUrl(
      String(raw.foto_perfil_url || raw.avatar_url || raw.logo_url || '').trim() || null
    ),
    telefone_contato: phone,
    usar_ia_google: Boolean(raw.usar_ia_google),
    modelo_ia: rawModel,
    mensagem_boas_vindas:
      String(raw.mensagem_boas_vindas || '').trim() ||
      DEFAULT_CHAT_CONFIG.mensagem_boas_vindas,
    prompt_instrucoes_vendas:
      String(raw.prompt_instrucoes_vendas || '').trim() ||
      DEFAULT_CHAT_CONFIG.prompt_instrucoes_vendas,
    taxa_entrega_padrao_fallback: Math.max(
      0,
      Number(
        raw.taxa_entrega_padrao ??
          raw.taxa_entrega_padrao_fallback ??
          DEFAULT_CHAT_CONFIG.taxa_entrega_padrao_fallback
      ) || 0
    ),
    whatsapp_loja: phone,
    msg_whatsapp_aprovado: rawAprovado,
    msg_whatsapp_confirmacao:
      String(raw.msg_whatsapp_confirmacao || '').trim() ||
      DEFAULT_WA_TEMPLATES.msg_whatsapp_confirmacao,
    msg_whatsapp_em_rota:
      String(raw.msg_whatsapp_em_rota || '').trim() ||
      DEFAULT_WA_TEMPLATES.msg_whatsapp_em_rota,
    msg_whatsapp_proxima: rawProxima,
    msg_whatsapp_entregue:
      String(raw.msg_whatsapp_entregue || '').trim() ||
      DEFAULT_WA_TEMPLATES.msg_whatsapp_entregue,
  };
}

function isMissingEmpresaIdColumnError(err: any): boolean {
  const msg = String(err?.message || '').toLowerCase();
  const details = String(err?.details || '').toLowerCase();
  return (
    isMissingColumnError(err) &&
    (msg.includes('empresa_id') || details.includes('empresa_id'))
  );
}

export async function fetchAdminChatConfig(
  empresaIdOverride?: string | null
): Promise<PublicChatApiResult<ConfiguracaoAtendimentoIA>> {
  const empresaId = String(empresaIdOverride ?? getActiveEmpresaId() ?? '').trim() || null;
  if (!empresaId) {
    return {
      ok: true,
      data: normalizeConfigRow(null),
    };
  }
  try {
    let { data, error } = await supabase
      .from('configuracao_atendimento_ia')
      .select('*')
      .eq('empresa_id', empresaId)
      .limit(1)
      .maybeSingle();

    if (error && isMissingEmpresaIdColumnError(error)) {
      const legacy = await supabase
        .from('configuracao_atendimento_ia')
        .select('*')
        .eq('id', 1)
        .limit(1)
        .maybeSingle();
      data = legacy.data;
      error = legacy.error;
    }

    if (error) {
      return { ok: false, error: extractSupabaseError(error) };
    }

    return {
      ok: true,
      data: normalizeConfigRow(data as Record<string, any> | null, empresaId),
    };
  } catch (err: any) {
    return {
      ok: false,
      error: extractSupabaseError(err, 'Erro ao carregar configuração de atendimento IA.'),
    };
  }
}

export async function saveAdminChatConfig(
  input: Omit<ConfiguracaoAtendimentoIA, 'id'>,
  empresaIdOverride?: string | null
): Promise<PublicChatApiResult<ConfiguracaoAtendimentoIA>> {
  const empresaId = String(empresaIdOverride ?? getActiveEmpresaId() ?? '').trim() || null;
  if (!empresaId) {
    return {
      ok: false,
      error: {
        code: 'MISSING_EMPRESA_ID',
        message: 'Empresa ativa não identificada para salvar as configurações.',
        details: null,
        hint: 'Selecione uma empresa válida e tente novamente.',
      },
    };
  }
  try {
    const cleanSlogan = input.slogan ? input.slogan.trim() : null;
    const cleanTituloAtendimento =
      input.titulo_atendimento?.trim() || DEFAULT_CHAT_CONFIG.titulo_atendimento || 'Atendimento Oficial';
    const cleanModel = input.modelo_ia?.trim() || DEFAULT_CHAT_CONFIG.modelo_ia || 'gemini-4-hydrogen';

    // Always cache extended fields locally scoped by empresa_id
    writeExtendedConfigCache(
      {
        titulo_atendimento: cleanTituloAtendimento,
        slogan: cleanSlogan,
        modelo_ia: cleanModel,
        ...(input.msg_whatsapp_aprovado !== undefined
          ? {
              msg_whatsapp_aprovado:
                input.msg_whatsapp_aprovado.trim() ||
                DEFAULT_WA_TEMPLATES.msg_whatsapp_aprovado,
            }
          : {}),
        ...(input.msg_whatsapp_proxima !== undefined
          ? {
              msg_whatsapp_proxima:
                input.msg_whatsapp_proxima.trim() ||
                DEFAULT_WA_TEMPLATES.msg_whatsapp_proxima,
            }
          : {}),
      },
      empresaId
    );

    const safeDefaultFee = Math.max(
      0,
      Number(Number(input.taxa_entrega_padrao_fallback || 0).toFixed(2))
    );

    const corePayload = {
      empresa_id: empresaId,
      nome_atendente: input.nome_atendente.trim() || DEFAULT_CHAT_CONFIG.nome_atendente,
      foto_perfil_url: input.foto_perfil_url ? input.foto_perfil_url.trim() : null,
      telefone_contato: input.telefone_contato ? input.telefone_contato.trim() : null,
      usar_ia_google: Boolean(input.usar_ia_google),
      mensagem_boas_vindas:
        input.mensagem_boas_vindas.trim() || DEFAULT_CHAT_CONFIG.mensagem_boas_vindas,
      prompt_instrucoes_vendas:
        input.prompt_instrucoes_vendas.trim() || DEFAULT_SALES_PROMPT,
      taxa_entrega_padrao_fallback: safeDefaultFee,
    };

    const extendedPayload = {
      ...corePayload,
      taxa_entrega_padrao: safeDefaultFee,
      slogan: cleanSlogan,
      modelo_ia: cleanModel,
    };

    const { data: existing, error: fetchErr } = await supabase
      .from('configuracao_atendimento_ia')
      .select('id')
      .eq('empresa_id', empresaId)
      .limit(1)
      .maybeSingle();

    if (fetchErr && !isMissingEmpresaIdColumnError(fetchErr)) {
      return { ok: false, error: extractSupabaseError(fetchErr) };
    }

    const persist = async (payload: Record<string, any>) => {
      if (existing?.id !== undefined && existing?.id !== null) {
        return supabase
          .from('configuracao_atendimento_ia')
          .update(payload)
          .eq('id', existing.id)
          .eq('empresa_id', empresaId)
          .select('*')
          .single();
      }
      return supabase
        .from('configuracao_atendimento_ia')
        .insert([payload])
        .select('*')
        .single();
    };

    let { data, error } = await persist(extendedPayload);

    if (error && isMissingColumnError(error)) {
      const retryWithPadrao = await persist({
        ...corePayload,
        taxa_entrega_padrao: safeDefaultFee,
      });
      if (!retryWithPadrao.error) {
        data = retryWithPadrao.data;
        error = null;
      } else if (isMissingColumnError(retryWithPadrao.error)) {
        const retry = await persist(corePayload);
        data = retry.data;
        error = retry.error;
      } else {
        data = retryWithPadrao.data;
        error = retryWithPadrao.error;
      }
    }

    if (error) {
      return { ok: false, error: extractSupabaseError(error) };
    }

    return {
      ok: true,
      data: normalizeConfigRow(data as Record<string, any>, empresaId),
    };
  } catch (err: any) {
    return {
      ok: false,
      error: extractSupabaseError(err, 'Erro ao salvar configurações do atendente.'),
    };
  }
}

export async function fetchWhatsappTemplates(
  empresaIdOverride?: string | null
): Promise<PublicChatApiResult<WhatsAppTemplatesConfig>> {
  const empresaId = String(empresaIdOverride ?? getActiveEmpresaId() ?? '').trim() || null;
  const extCache = readExtendedConfigCache(empresaId);
  if (!empresaId) {
    return {
      ok: true,
      data: {
        ...DEFAULT_WA_TEMPLATES,
        msg_whatsapp_aprovado:
          extCache.msg_whatsapp_aprovado || DEFAULT_WA_TEMPLATES.msg_whatsapp_aprovado,
        msg_whatsapp_proxima:
          extCache.msg_whatsapp_proxima || DEFAULT_WA_TEMPLATES.msg_whatsapp_proxima,
      },
    };
  }
  try {
    let { data, error } = await supabase
      .from('configuracao_atendimento_ia')
      .select('*')
      .eq('empresa_id', empresaId)
      .limit(1)
      .maybeSingle();

    if (error && isMissingEmpresaIdColumnError(error)) {
      const legacy = await supabase
        .from('configuracao_atendimento_ia')
        .select('*')
        .eq('id', 1)
        .limit(1)
        .maybeSingle();
      data = legacy.data;
      error = legacy.error;
    }

    if (error) {
      return {
        ok: false,
        data: {
          ...DEFAULT_WA_TEMPLATES,
          msg_whatsapp_aprovado:
            extCache.msg_whatsapp_aprovado || DEFAULT_WA_TEMPLATES.msg_whatsapp_aprovado,
          msg_whatsapp_proxima:
            extCache.msg_whatsapp_proxima || DEFAULT_WA_TEMPLATES.msg_whatsapp_proxima,
        },
        error: extractSupabaseError(error),
      };
    }

    const row = (data || {}) as Record<string, any>;
    return {
      ok: true,
      data: {
        msg_whatsapp_aprovado:
          String(row.msg_whatsapp_aprovado || extCache.msg_whatsapp_aprovado || '').trim() ||
          DEFAULT_WA_TEMPLATES.msg_whatsapp_aprovado,
        msg_whatsapp_confirmacao:
          String(row.msg_whatsapp_confirmacao || '').trim() ||
          DEFAULT_WA_TEMPLATES.msg_whatsapp_confirmacao,
        msg_whatsapp_em_rota:
          String(row.msg_whatsapp_em_rota || '').trim() ||
          DEFAULT_WA_TEMPLATES.msg_whatsapp_em_rota,
        msg_whatsapp_proxima:
          String(row.msg_whatsapp_proxima || extCache.msg_whatsapp_proxima || '').trim() ||
          DEFAULT_WA_TEMPLATES.msg_whatsapp_proxima,
        msg_whatsapp_entregue:
          String(row.msg_whatsapp_entregue || '').trim() ||
          DEFAULT_WA_TEMPLATES.msg_whatsapp_entregue,
      },
    };
  } catch (err: any) {
    return {
      ok: false,
      data: { ...DEFAULT_WA_TEMPLATES },
      error: extractSupabaseError(err, 'Erro ao carregar modelos de WhatsApp.'),
    };
  }
}

export async function saveWhatsappTemplates(
  patch: Partial<WhatsAppTemplatesConfig>,
  empresaIdOverride?: string | null
): Promise<PublicChatApiResult<WhatsAppTemplatesConfig>> {
  const empresaId = String(empresaIdOverride ?? getActiveEmpresaId() ?? '').trim() || null;
  if (!empresaId) {
    return {
      ok: false,
      error: {
        code: 'MISSING_EMPRESA_ID',
        message: 'Empresa ativa não identificada para salvar os modelos de WhatsApp.',
        details: null,
        hint: 'Selecione uma empresa válida e tente novamente.',
      },
    };
  }
  try {
    const cleanPatch: Record<string, string> = {};
    if (patch.msg_whatsapp_aprovado !== undefined) {
      const aprovadoVal =
        patch.msg_whatsapp_aprovado.trim() ||
        DEFAULT_WA_TEMPLATES.msg_whatsapp_aprovado;
      cleanPatch.msg_whatsapp_aprovado = aprovadoVal;
      writeExtendedConfigCache({ msg_whatsapp_aprovado: aprovadoVal }, empresaId);
    }
    if (patch.msg_whatsapp_confirmacao !== undefined) {
      cleanPatch.msg_whatsapp_confirmacao =
        patch.msg_whatsapp_confirmacao.trim() ||
        DEFAULT_WA_TEMPLATES.msg_whatsapp_confirmacao;
    }
    if (patch.msg_whatsapp_em_rota !== undefined) {
      cleanPatch.msg_whatsapp_em_rota =
        patch.msg_whatsapp_em_rota.trim() ||
        DEFAULT_WA_TEMPLATES.msg_whatsapp_em_rota;
    }
    if (patch.msg_whatsapp_proxima !== undefined) {
      const proximaVal =
        patch.msg_whatsapp_proxima.trim() ||
        DEFAULT_WA_TEMPLATES.msg_whatsapp_proxima;
      cleanPatch.msg_whatsapp_proxima = proximaVal;
      writeExtendedConfigCache({ msg_whatsapp_proxima: proximaVal }, empresaId);
    }
    if (patch.msg_whatsapp_entregue !== undefined) {
      cleanPatch.msg_whatsapp_entregue =
        patch.msg_whatsapp_entregue.trim() ||
        DEFAULT_WA_TEMPLATES.msg_whatsapp_entregue;
    }

    const { data: existing, error: fetchErr } = await supabase
      .from('configuracao_atendimento_ia')
      .select('id')
      .eq('empresa_id', empresaId)
      .limit(1)
      .maybeSingle();

    if (fetchErr) {
      return { ok: false, error: extractSupabaseError(fetchErr) };
    }

    const coreOnlyPatch = { ...cleanPatch };
    delete coreOnlyPatch.msg_whatsapp_proxima;
    delete coreOnlyPatch.msg_whatsapp_aprovado;

    if (existing?.id !== undefined && existing?.id !== null) {
      let data: any = null;
      let error: any = null;

      if (Object.keys(cleanPatch).length > 0) {
        const res = await supabase
          .from('configuracao_atendimento_ia')
          .update(cleanPatch)
          .eq('id', existing.id)
          .eq('empresa_id', empresaId)
          .select('*')
          .single();
        data = res.data;
        error = res.error;

        if (error && isMissingColumnError(error)) {
          if (Object.keys(coreOnlyPatch).length > 0) {
            const retry = await supabase
              .from('configuracao_atendimento_ia')
              .update(coreOnlyPatch)
              .eq('id', existing.id)
              .eq('empresa_id', empresaId)
              .select('*')
              .single();
            data = retry.data;
            error = retry.error;
          } else {
            const readRes = await supabase
              .from('configuracao_atendimento_ia')
              .select('*')
              .eq('id', existing.id)
              .eq('empresa_id', empresaId)
              .single();
            data = readRes.data;
            error = readRes.error;
          }
        }
      }

      if (error) return { ok: false, error: extractSupabaseError(error) };
      const normalized = normalizeConfigRow(data as Record<string, any>, empresaId);
      return {
        ok: true,
        data: {
          msg_whatsapp_aprovado:
            normalized.msg_whatsapp_aprovado ||
            DEFAULT_WA_TEMPLATES.msg_whatsapp_aprovado,
          msg_whatsapp_confirmacao:
            normalized.msg_whatsapp_confirmacao ||
            DEFAULT_WA_TEMPLATES.msg_whatsapp_confirmacao,
          msg_whatsapp_em_rota:
            normalized.msg_whatsapp_em_rota ||
            DEFAULT_WA_TEMPLATES.msg_whatsapp_em_rota,
          msg_whatsapp_proxima:
            normalized.msg_whatsapp_proxima ||
            DEFAULT_WA_TEMPLATES.msg_whatsapp_proxima,
          msg_whatsapp_entregue:
            normalized.msg_whatsapp_entregue ||
            DEFAULT_WA_TEMPLATES.msg_whatsapp_entregue,
        },
      };
    }

    const baseInsert = {
      empresa_id: empresaId,
      nome_atendente: DEFAULT_CHAT_CONFIG.nome_atendente,
      usar_ia_google: DEFAULT_CHAT_CONFIG.usar_ia_google,
      mensagem_boas_vindas: DEFAULT_CHAT_CONFIG.mensagem_boas_vindas,
      prompt_instrucoes_vendas: DEFAULT_SALES_PROMPT,
      taxa_entrega_padrao_fallback:
        DEFAULT_CHAT_CONFIG.taxa_entrega_padrao_fallback,
      msg_whatsapp_confirmacao:
        cleanPatch.msg_whatsapp_confirmacao ||
        DEFAULT_WA_TEMPLATES.msg_whatsapp_confirmacao,
      msg_whatsapp_em_rota:
        cleanPatch.msg_whatsapp_em_rota ||
        DEFAULT_WA_TEMPLATES.msg_whatsapp_em_rota,
      msg_whatsapp_entregue:
        cleanPatch.msg_whatsapp_entregue ||
        DEFAULT_WA_TEMPLATES.msg_whatsapp_entregue,
    };

    let { data, error } = await supabase
      .from('configuracao_atendimento_ia')
      .insert([
        {
          ...baseInsert,
          msg_whatsapp_aprovado:
            cleanPatch.msg_whatsapp_aprovado ||
            DEFAULT_WA_TEMPLATES.msg_whatsapp_aprovado,
          msg_whatsapp_proxima:
            cleanPatch.msg_whatsapp_proxima ||
            DEFAULT_WA_TEMPLATES.msg_whatsapp_proxima,
        },
      ])
      .select('*')
      .single();

    if (error && isMissingColumnError(error)) {
      const retry = await supabase
        .from('configuracao_atendimento_ia')
        .insert([baseInsert])
        .select('*')
        .single();
      data = retry.data;
      error = retry.error;
    }

    if (error) return { ok: false, error: extractSupabaseError(error) };
    const normalized = normalizeConfigRow(data as Record<string, any>, empresaId);
    return {
      ok: true,
      data: {
        msg_whatsapp_aprovado:
          normalized.msg_whatsapp_aprovado ||
          DEFAULT_WA_TEMPLATES.msg_whatsapp_aprovado,
        msg_whatsapp_confirmacao:
          normalized.msg_whatsapp_confirmacao ||
          DEFAULT_WA_TEMPLATES.msg_whatsapp_confirmacao,
        msg_whatsapp_em_rota:
          normalized.msg_whatsapp_em_rota ||
          DEFAULT_WA_TEMPLATES.msg_whatsapp_em_rota,
        msg_whatsapp_proxima:
          normalized.msg_whatsapp_proxima ||
          DEFAULT_WA_TEMPLATES.msg_whatsapp_proxima,
        msg_whatsapp_entregue:
          normalized.msg_whatsapp_entregue ||
          DEFAULT_WA_TEMPLATES.msg_whatsapp_entregue,
      },
    };
  } catch (err: any) {
    return {
      ok: false,
      error: extractSupabaseError(err, 'Erro ao salvar modelos de WhatsApp.'),
    };
  }
}

const ORDER_STATUS_DISPLAY: Record<string, string> = {
  analise: 'Em Análise',
  pendente: 'Pendente',
  em_rota: 'Em Rota',
  proxima: 'Próxima Entrega',
  remarcar: 'Remarcar',
  entregue: 'Entregue',
  cancelado: 'Cancelado',
};

export interface RenderWhatsAppMessageExtras {
  trackingUrl?: string | null;
  codigoCurto?: string | null;
}

export function renderOrderWhatsAppMessage(
  template: string,
  order: Pedido,
  extras?: RenderWhatsAppMessageExtras
): string {
  const nome = (order.cliente_nome || '').trim() || 'Cliente';
  const itensArr = (order.pedido_itens || []).map(
    (it) => `${it.quantidade}x ${it.produto_nome}`
  );
  const itens = itensArr.length > 0 ? itensArr.join(', ') : 'Itens do pedido';
  const total = formatBRL(Number(order.valor_total) || 0);
  const taxa = formatBRL(Number(order.taxa_entrega) || 0);
  const endereco =
    formatFullAddressForMaps(getOrderAddressParts(order)) || 'A combinar';

  const isFiado =
    order.status_pagamento === 'fiado' || order.forma_pagamento === 'fiado';
  const pagamento = isFiado
    ? 'Fiado (Revenda)'
    : PAYMENT_METHOD_DISPLAY[order.forma_pagamento || 'nao_informado'] ||
      'Combinar na entrega';

  const obsClean = (order.observacoes || '').trim();
  const dateLabel = order.data_entrega
    ? formatShortDate(order.data_entrega)
    : '';
  const observacoes =
    obsClean && dateLabel
      ? `${dateLabel} · ${obsClean}`
      : obsClean || (order.data_entrega ? formatScheduleLabel(order.data_entrega) : 'Entrega imediata');

  const rawCode = String(extras?.codigoCurto || order.codigo_curto || '')
    .trim()
    .replace(/^#+/, '')
    .toUpperCase();
  const shortCode =
    rawCode ||
    String(order.id || '')
      .replace(/-/g, '')
      .slice(0, 8)
      .toUpperCase();
  const pedidoCodigo = shortCode ? `#${shortCode}` : '';
  const statusPedido =
    ORDER_STATUS_DISPLAY[String(order.status || '').toLowerCase()] ||
    String(order.status || 'Pendente');
  const linkAcompanhamento = String(extras?.trackingUrl || '').trim();

  const vars: Record<string, string> = {
    '{{link_acompanhamento}}': linkAcompanhamento,
    '{{pedido_codigo}}': pedidoCodigo,
    '{{status_pedido}}': statusPedido,
    '{{cliente_nome}}': nome,
    '{{valor_total}}': total,
    '{nome}': nome,
    '{itens}': itens,
    '{total}': total,
    '{taxa}': taxa,
    '{endereco}': endereco,
    '{pagamento}': pagamento,
    '{observacoes}': observacoes,
  };

  return Object.entries(vars)
    .reduce((acc, [token, val]) => {
      if (token === '{{link_acompanhamento}}' && !val) {
        return acc;
      }
      return acc.split(token).join(val);
    }, template || '')
    .trim();
}

function normalizeRegionText(value: string): string {
  return String(value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

function isDuplicateTaxaError(err: any): boolean {
  const code = String(err?.code || '');
  const msg = String(err?.message || '').toLowerCase();
  const details = String(err?.details || '').toLowerCase();
  return (
    code === '23505' ||
    msg.includes('idx_taxas_cidade_bairro_unico') ||
    details.includes('idx_taxas_cidade_bairro_unico') ||
    msg.includes('duplicate key')
  );
}

export function normalizeTaxaRow(row: Record<string, any>): TaxaEntregaBairro {
  const cidade = String(row.cidade ?? '').trim();
  const bairro = String(row.bairro ?? '').trim();
  const legacyLabel = String(row.bairro_ou_regiao ?? '').trim();
  const valor = Math.max(
    0,
    Number(row.valor ?? row.valor_taxa ?? row.taxa ?? 0) || 0
  );
  const ativo = typeof row.ativo === 'boolean' ? row.ativo : true;

  let displayLabel = legacyLabel;
  if (!displayLabel) {
    if (cidade && bairro) displayLabel = `${cidade} — ${bairro}`;
    else if (cidade) displayLabel = `${cidade} (Toda a cidade)`;
    else displayLabel = bairro || 'Região';
  }

  return {
    id: String(row.id),
    cidade,
    bairro,
    valor,
    ativo,
    bairro_ou_regiao: displayLabel,
    valor_taxa: valor,
  };
}

export function sortTaxasEntrega(list: TaxaEntregaBairro[]): TaxaEntregaBairro[] {
  return [...list].sort((a, b) => {
    const cityCmp = (a.cidade || a.bairro_ou_regiao).localeCompare(
      b.cidade || b.bairro_ou_regiao,
      'pt-BR'
    );
    if (cityCmp !== 0) return cityCmp;
    if (!a.bairro && b.bairro) return -1;
    if (a.bairro && !b.bairro) return 1;
    return (a.bairro || '').localeCompare(b.bairro || '', 'pt-BR');
  });
}

export async function fetchTaxasEntregaBairros(): Promise<
  PublicChatApiResult<TaxaEntregaBairro[]>
> {
  try {
    const empId = getActiveEmpresaId();
    let q = supabase.from('taxas_entrega_bairros').select('*');
    if (empId) {
      q = q.eq('empresa_id', empId);
    }
    const { data, error } = await q;

    if (error) {
      return { ok: false, error: extractSupabaseError(error) };
    }

    const normalized = sortTaxasEntrega(
      ((data || []) as Record<string, any>[]).map(normalizeTaxaRow)
    );

    return { ok: true, data: normalized };
  } catch (err: any) {
    return {
      ok: false,
      error: extractSupabaseError(err, 'Erro ao carregar taxas de entrega.'),
    };
  }
}

export async function saveTaxaEntregaBairro(input: {
  id?: string;
  cidade?: string;
  bairro?: string;
  valor?: number;
  ativo?: boolean;
  /** Campos legados aceitos para compatibilidade */
  bairro_ou_regiao?: string;
  valor_taxa?: number;
}): Promise<PublicChatApiResult<TaxaEntregaBairro>> {
  const isModernPayload = input.cidade !== undefined || input.valor !== undefined;
  const cleanCidade = String(input.cidade ?? '').trim();
  const cleanBairro = String(
    input.bairro !== undefined ? input.bairro : input.bairro_ou_regiao ?? ''
  ).trim();
  const cleanValor = Math.max(
    0,
    Number(
      Number(
        input.valor !== undefined ? input.valor : input.valor_taxa ?? 0
      ).toFixed(2)
    ) || 0
  );
  const cleanAtivo = typeof input.ativo === 'boolean' ? input.ativo : true;

  if (isModernPayload) {
    if (!cleanCidade) {
      return {
        ok: false,
        error: { message: 'Informe a cidade (campo obrigatório).', details: null },
      };
    }
  } else if (!cleanBairro) {
    return {
      ok: false,
      error: { message: 'Informe o nome do bairro ou região.', details: null },
    };
  }

  const empIdSave = getActiveEmpresaId();
  const modernRecord: Record<string, any> = {
    ...(empIdSave ? { empresa_id: empIdSave } : {}),
    cidade: cleanCidade,
    bairro: cleanBairro,
    valor: cleanValor,
    ativo: cleanAtivo,
  };

  const legacyRecord: Record<string, any> = {
    ...(empIdSave ? { empresa_id: empIdSave } : {}),
    bairro_ou_regiao: cleanBairro || cleanCidade,
    valor_taxa: cleanValor,
  };

  try {
    const runWrite = async (payload: Record<string, any>) => {
      if (input.id) {
        return supabase
          .from('taxas_entrega_bairros')
          .update(payload)
          .eq('id', input.id)
          .select('*')
          .single();
      }
      return supabase
        .from('taxas_entrega_bairros')
        .insert([payload])
        .select('*')
        .single();
    };

    let res = await runWrite(isModernPayload ? modernRecord : legacyRecord);

    if (res.error && isDuplicateTaxaError(res.error)) {
      return {
        ok: false,
        error: {
          message: 'Já existe uma taxa cadastrada para essa cidade e bairro.',
          details: null,
        },
      };
    }

    if (res.error && isModernPayload && isMissingColumnError(res.error)) {
      const retryLegacy = await runWrite(legacyRecord);
      if (retryLegacy.error) {
        if (isDuplicateTaxaError(retryLegacy.error)) {
          return {
            ok: false,
            error: {
              message: 'Já existe uma taxa cadastrada para essa cidade e bairro.',
              details: null,
            },
          };
        }
        return { ok: false, error: extractSupabaseError(retryLegacy.error) };
      }
      res = retryLegacy;
    } else if (res.error) {
      return { ok: false, error: extractSupabaseError(res.error) };
    }

    return {
      ok: true,
      data: normalizeTaxaRow((res.data || {}) as Record<string, any>),
    };
  } catch (err: any) {
    if (isDuplicateTaxaError(err)) {
      return {
        ok: false,
        error: {
          message: 'Já existe uma taxa cadastrada para essa cidade e bairro.',
          details: null,
        },
      };
    }
    return {
      ok: false,
      error: extractSupabaseError(err, 'Erro ao salvar taxa de entrega.'),
    };
  }
}

export async function deleteTaxaEntregaBairro(
  id: string
): Promise<PublicChatApiResult<null>> {
  try {
    const { error } = await supabase
      .from('taxas_entrega_bairros')
      .delete()
      .eq('id', id);

    if (error) return { ok: false, error: extractSupabaseError(error) };
    return { ok: true, data: null };
  } catch (err: any) {
    return {
      ok: false,
      error: extractSupabaseError(err, 'Erro ao remover taxa de bairro.'),
    };
  }
}

export async function fetchSellersForChatLinks(): Promise<
  PublicChatApiResult<SellerChatLinkItem[]>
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

    const items: SellerChatLinkItem[] = ((data || []) as Record<string, any>[]).map(
      (row) => {
        const explicitSlug = String(
          row.slug || row.slug_atendimento || row.codigo_vendedor || ''
        ).trim();
        const id = String(row.id);
        const fallbackSlug = slugifySellerName(String(row.nome || '')) || id;
        const slug = explicitSlug || fallbackSlug;
        const override = readSellerHeaderOverride([id, slug]);
        return {
          id,
          nome: String(row.nome || 'Vendedor'),
          slug,
          telefone: row.telefone ? String(row.telefone).trim() || null : null,
          avatar_url: sanitizeMediaUrl(
            override.avatar_url || row.avatar_url || row.foto_perfil_url || null
          ),
          titulo_atendimento:
            override.titulo_atendimento ||
            (row.titulo_atendimento ? String(row.titulo_atendimento).trim() : null),
          nome_exibicao:
            override.nome_exibicao ||
            (row.nome_exibicao ? String(row.nome_exibicao).trim() : null),
        };
      }
    );

    return { ok: true, data: items };
  } catch (err: any) {
    return {
      ok: false,
      error: extractSupabaseError(err, 'Erro ao carregar links dos vendedores.'),
    };
  }
}

const PUBLIC_CHAT_PRODUCT_COLS =
  'id, nome, variacao, tipo_produto, produto_raiz_id, quantidade_por_kit, preco_venda, estoque_atual, ativo, exibir_loja_virtual, tipo_venda, descricao, categoria, imagem_url, empresa_id, created_at';

function mapRawRowsToProdutos(rawProdutos: any[]): Produto[] {
  return rawProdutos
    .filter((row) => row && row.id)
    .map((p: any) => {
      const { preco_custo: _custoOmitted, foto_url: _fotoOmitted, ...safe } = p || {};
      return {
        ...safe,
        imagem_url: safe.imagem_url ?? p?.foto_url ?? null,
        preco_custo: 0,
        preco_venda: Math.max(0, Number(safe.preco_venda ?? 0) || 0),
        estoque_atual: Math.max(
          0,
          Number(safe.estoque_atual ?? safe.estoque_disponivel ?? 0) || 0
        ),
      } as Produto;
    });
}

function mapProdutosToCatalogoChat(allProducts: Produto[]): CatalogoPublicoChatItem[] {
  // Mesma regra estrita da vitrine principal (isProductVisibleInStorefront):
  // apenas ativos, marcados para Loja Virtual, público final/ambos e com estoque disponível > 0
  const visible = allProducts.filter((item) => {
    if (item.ativo === false) return false;
    if (item.exibir_loja_virtual === false) return false;
    const audience = String(item.tipo_venda || '').trim().toLowerCase();
    if (audience === 'revenda') return false;
    return getProductAvailableStock(item, allProducts) > 0;
  });

  // Ordena kits/produtos mais relevantes preservando ordem de quantidade/nome
  const sorted = [...visible].sort((a, b) => {
    const isKitA = a.tipo_produto === 'kit' ? 0 : 1;
    const isKitB = b.tipo_produto === 'kit' ? 0 : 1;
    if (isKitA !== isKitB) return isKitA - isKitB;
    const qtyA = Number(a.quantidade_por_kit) || 1;
    const qtyB = Number(b.quantidade_por_kit) || 1;
    if (isKitA === 0 && qtyA !== qtyB) return qtyA - qtyB;
    return String(a.nome || '').localeCompare(String(b.nome || ''), 'pt-BR');
  });

  return sorted.map((item) => ({
    id: String(item.id),
    nome: String(item.nome || 'Produto'),
    variacao: item.variacao ? String(item.variacao) : null,
    preco_venda: Math.max(0, Number(item.preco_venda ?? 0) || 0),
    estoque_disponivel: getProductAvailableStock(item, allProducts),
    tipo_produto: item.tipo_produto ? String(item.tipo_produto) : null,
    produto_raiz_id: item.produto_raiz_id ? String(item.produto_raiz_id) : null,
    quantidade_por_kit:
      item.quantidade_por_kit !== null && item.quantidade_por_kit !== undefined
        ? Math.max(1, Number(item.quantidade_por_kit) || 1)
        : null,
    imagem_url: item.imagem_url ? String(item.imagem_url) : null,
    ativo: item.ativo !== false,
    exibir_loja_virtual: item.exibir_loja_virtual !== false,
    tipo_venda: item.tipo_venda ? String(item.tipo_venda) : null,
    descricao: (item as any).descricao ? String((item as any).descricao) : null,
  }));
}

async function fetchDirectProdutosForStore(empresaId: string | null): Promise<{
  produtos: Produto[];
  error: any | null;
}> {
  let prodQuery = supabase
    .from('produtos')
    .select(PUBLIC_CHAT_PRODUCT_COLS)
    .order('nome', { ascending: true });
  if (empresaId) {
    prodQuery = prodQuery.eq('empresa_id', empresaId);
  }

  let prodRes: { data: any[] | null; error: any } = await prodQuery;
  if (prodRes.error) {
    let retryQuery = supabase
      .from('produtos')
      .select(
        'id, nome, variacao, tipo_produto, produto_raiz_id, quantidade_por_kit, preco_venda, estoque_atual, ativo, exibir_loja_virtual, tipo_venda, imagem_url'
      )
      .order('nome', { ascending: true });
    if (empresaId) {
      retryQuery = retryQuery.eq('empresa_id', empresaId);
    }
    prodRes = await retryQuery;
    if (
      prodRes.error &&
      String(prodRes.error.message || '').toLowerCase().includes('empresa_id')
    ) {
      prodRes = await supabase
        .from('produtos')
        .select(
          'id, nome, variacao, tipo_produto, produto_raiz_id, quantidade_por_kit, preco_venda, estoque_atual, ativo, exibir_loja_virtual, tipo_venda, imagem_url'
        )
        .order('nome', { ascending: true });
    }
  }

  if (prodRes.error) {
    console.error('[PublicChat] Erro ao consultar produtos no Supabase:', prodRes.error);
    return { produtos: [], error: prodRes.error };
  }

  return { produtos: mapRawRowsToProdutos(prodRes.data || []), error: null };
}

function matchSellerFromList(
  rawVendedores: any[],
  atendimentoSlug?: string | null,
  empresaScope?: string | null
): SellerChatLinkItem | null {
  const target = slugifySellerName(String(atendimentoSlug || '').trim());
  if (!target || target === 'loja') return null;
  for (const v of rawVendedores) {
    const explicit = slugifySellerName(String(v?.slug_loja || v?.slug || ''));
    const byName = slugifySellerName(String(v?.nome || ''));
    const id = String(v?.id || '');
    if (explicit === target || byName === target || id === target) {
      const slug = explicit || byName || id;
      const rawPhone = v?.telefone ?? v?.whatsapp ?? v?.celular ?? null;
      const override = readSellerHeaderOverride([id, slug, target], empresaScope);
      return {
        id,
        nome: String(v?.nome || 'Vendedor'),
        slug,
        telefone: rawPhone ? String(rawPhone).trim() || null : null,
        avatar_url: sanitizeMediaUrl(
          override.avatar_url || v?.avatar_url || v?.foto_perfil_url || null
        ),
        titulo_atendimento:
          override.titulo_atendimento ||
          (v?.titulo_atendimento ? String(v.titulo_atendimento).trim() : null),
        nome_exibicao:
          override.nome_exibicao ||
          (v?.nome_exibicao ? String(v.nome_exibicao).trim() : null),
      };
    }
  }
  return null;
}

export async function fetchPublicChatContext(
  empresaSlug?: string | null,
  atendimentoSlug?: string | null
): Promise<
  PublicChatApiResult<{
    empresaId: string | null;
    config: ConfiguracaoAtendimentoIA;
    catalogo: CatalogoPublicoChatItem[];
    allProducts: Produto[];
    taxas: TaxaEntregaBairro[];
    seller: SellerChatLinkItem | null;
  }>
> {
  const activeSlug = String(empresaSlug || getActiveEmpresaSlug() || '')
    .trim()
    .toLowerCase();
  let resolvedEmpresaId = getActiveEmpresaId();

  if (!activeSlug) {
    return {
      ok: false,
      error: {
        code: 'MISSING_EMPRESA_SLUG',
        message: 'Loja não identificada para abrir o atendimento.',
        details: 'Informe o subdomínio ou o slug da empresa na URL (ex.: /pedido/<slug>).',
        hint: 'Acesse o link oficial de pedidos da empresa.',
      },
    };
  }

  try {
    // 1. Caminho preferencial e isolado por tenant: RPC `loja_catalogo(p_slug)` (mesma da Vitrine)
    const rpcCat = await supabase.rpc('loja_catalogo', { p_slug: activeSlug });
    if (!rpcCat.error && rpcCat.data && typeof rpcCat.data === 'object') {
      const payload = rpcCat.data as Record<string, any>;
      const empRow = (payload.empresa || {}) as Record<string, any>;
      const cfgRow = (payload.configuracao || {}) as Record<string, any>;
      const rawProdutos = Array.isArray(payload.produtos) ? payload.produtos : [];
      const rawTaxas = Array.isArray(payload.taxas) ? payload.taxas : [];
      const rawVendedores = Array.isArray(payload.vendedores) ? payload.vendedores : [];
      resolvedEmpresaId = empRow?.id ? String(empRow.id) : resolvedEmpresaId;

      let allProducts = mapRawRowsToProdutos(rawProdutos);
      // Se a RPC retornou lista vazia, confirma diretamente na tabela `produtos` filtrada por empresa_id
      if (allProducts.length === 0 && resolvedEmpresaId) {
        const directRes = await fetchDirectProdutosForStore(resolvedEmpresaId);
        if (!directRes.error && directRes.produtos.length > 0) {
          allProducts = directRes.produtos;
        }
      }

      const catalogo = mapProdutosToCatalogoChat(allProducts);
      const seller = matchSellerFromList(
        rawVendedores,
        atendimentoSlug,
        resolvedEmpresaId || activeSlug
      );

      const taxas: TaxaEntregaBairro[] = sortTaxasEntrega(
        rawTaxas.map((t: any) => normalizeTaxaRow(t)).filter((t) => t.ativo !== false)
      );

      const mergedConfig = normalizeConfigRow(
        {
          ...cfgRow,
          nome_atendente:
            cfgRow.nome_atendente ||
            cfgRow.nome_loja ||
            empRow.nome ||
            DEFAULT_CHAT_CONFIG.nome_atendente,
          foto_perfil_url: cfgRow.foto_perfil_url || cfgRow.logo_url || empRow.logo_url || null,
          telefone_contato:
            cfgRow.telefone_contato || cfgRow.whatsapp_contato || empRow.whatsapp_oficial || null,
        },
        resolvedEmpresaId || activeSlug
      );

      return {
        ok: true,
        data: {
          empresaId: resolvedEmpresaId,
          config: mergedConfig,
          catalogo,
          allProducts,
          taxas,
          seller,
        },
      };
    }

    if (rpcCat.error) {
      console.error('[PublicChat] RPC loja_catalogo indisponível/falhou:', rpcCat.error);
    }

    // 2. Fallback direto nas tabelas do Supabase filtradas por empresa_id (mesma query da vitrine)
    if (!resolvedEmpresaId && activeSlug) {
      const empRes = await supabase
        .from('empresas')
        .select('id, nome, logo_url, whatsapp_oficial')
        .eq('slug', activeSlug)
        .limit(1)
        .maybeSingle();
      if (!empRes.error && empRes.data?.id) {
        resolvedEmpresaId = String(empRes.data.id);
      }
    }

    let taxasQuery = supabase.from('taxas_entrega_bairros').select('*');
    if (resolvedEmpresaId) {
      taxasQuery = taxasQuery.eq('empresa_id', resolvedEmpresaId);
    }

    const [configRes, directProdRes, taxasRes] = await Promise.all([
      supabase.from('configuracao_chat_publico').select('*').limit(1).maybeSingle(),
      fetchDirectProdutosForStore(resolvedEmpresaId),
      taxasQuery,
    ]);

    let configRow = configRes.data as Record<string, any> | null;
    if (configRes.error || !configRow) {
      let cfgQuery = supabase.from('configuracao_atendimento_ia').select('*').limit(1);
      if (resolvedEmpresaId) {
        cfgQuery = cfgQuery.eq('empresa_id', resolvedEmpresaId);
        const fallbackRes = await cfgQuery.maybeSingle();
        if (!fallbackRes.error && fallbackRes.data) {
          configRow = fallbackRes.data as Record<string, any>;
        } else if (configRes.error) {
          console.error('[PublicChat] Erro ao carregar configuração:', configRes.error);
        }
      }
    } else if (
      resolvedEmpresaId &&
      (configRow.foto_perfil_url === undefined ||
        configRow.telefone_contato === undefined)
    ) {
      const extraRes = await supabase
        .from('configuracao_atendimento_ia')
        .select('foto_perfil_url, telefone_contato')
        .eq('empresa_id', resolvedEmpresaId)
        .limit(1)
        .maybeSingle();
      if (!extraRes.error && extraRes.data) {
        const extra = extraRes.data as Record<string, any>;
        configRow = {
          ...configRow,
          foto_perfil_url: configRow.foto_perfil_url ?? extra.foto_perfil_url ?? null,
          telefone_contato: configRow.telefone_contato ?? extra.telefone_contato ?? null,
        };
      }
    }

    let allProducts = directProdRes.produtos;
    let prodError = directProdRes.error;

    if (prodError && allProducts.length === 0) {
      return { ok: false, error: extractSupabaseError(prodError) };
    }

    const catalogo = mapProdutosToCatalogoChat(allProducts);

    let seller: SellerChatLinkItem | null = null;
    if (atendimentoSlug && atendimentoSlug !== 'loja') {
      let sellerQuery = supabase
        .from('usuarios_equipe')
        .select('id, nome, slug_loja, telefone, ativo')
        .eq('ativo', true);
      if (resolvedEmpresaId) {
        sellerQuery = sellerQuery.eq('empresa_id', resolvedEmpresaId);
      }
      const sellerRes = await sellerQuery;
      if (!sellerRes.error && Array.isArray(sellerRes.data)) {
        seller = matchSellerFromList(
          sellerRes.data,
          atendimentoSlug,
          resolvedEmpresaId || activeSlug
        );
      }
    }

    let rawTaxas = taxasRes.data || [];
    if (
      taxasRes.error &&
      String(taxasRes.error.message || '').toLowerCase().includes('empresa_id')
    ) {
      const retryTaxas = await supabase.from('taxas_entrega_bairros').select('*');
      rawTaxas = retryTaxas.data || [];
    }

    const taxas: TaxaEntregaBairro[] = sortTaxasEntrega(
      (rawTaxas as Record<string, any>[])
        .map(normalizeTaxaRow)
        .filter((t) => t.ativo !== false)
    );

    return {
      ok: true,
      data: {
        empresaId: resolvedEmpresaId,
        config: normalizeConfigRow(configRow, resolvedEmpresaId || activeSlug),
        catalogo,
        allProducts,
        taxas,
        seller,
      },
    };
  } catch (err: any) {
    console.error('[PublicChat] Erro inesperado ao carregar atendimento:', err);
    return {
      ok: false,
      error: extractSupabaseError(err, 'Erro ao carregar atendimento público.'),
    };
  }
}

export async function fetchServerGeminiStatus(): Promise<boolean> {
  try {
    const res = await fetch('/api/gemini/status', { cache: 'no-store' });
    if (!res.ok) return false;
    const data = await res.json();
    return Boolean(data?.configured);
  } catch {
    return false;
  }
}

export async function callCriarPedidoChatPublico(
  input: PublicChatOrderPayload
): Promise<PublicChatApiResult<PublicChatCreatedOrderResult>> {
  const cleanSlug = String(input.atendimento_slug || '').trim();
  const slugVendedor =
    cleanSlug && cleanSlug.toLowerCase() !== 'loja' ? cleanSlug : null;
  const empresaId = input.empresa_id ?? getActiveEmpresaId();

  const rpcRes = await criarPedidoUnificado({
    p_empresa_id: empresaId || null,
    p_canal_origem: 'chat_publico',
    p_cliente_nome: input.cliente_nome.trim(),
    p_cliente_telefone: input.cliente_telefone.trim(),
    p_endereco: input.endereco.trim(),
    p_bairro: input.bairro.trim() || null,
    p_itens: [
      {
        produto_id: input.produto_id,
        quantidade: Math.max(1, Math.round(Number(input.quantidade) || 1)),
      },
    ],
    p_taxa_entrega: Math.max(0, Number(Number(input.taxa_entrega || 0).toFixed(2))),
    p_forma_pagamento: input.forma_pagamento || 'nao_informado',
    p_slug_vendedor: slugVendedor,
    p_vendedor_id: null,
    p_observacoes: input.observacoes?.trim() || null,
    p_status: 'em_analise',
  });

  if (!rpcRes.ok || !rpcRes.data) {
    return {
      ok: false,
      error:
        rpcRes.error ||
        extractSupabaseError(
          null,
          'Não foi possível registrar o pedido via criar_pedido_unificado.'
        ),
    };
  }

  return {
    ok: true,
    data: {
      pedido_id: rpcRes.data.pedidoId || null,
      tracking_token: rpcRes.data.trackingToken || null,
      vendedor_nome: rpcRes.data.vendedorNome || null,
      valor_produtos: rpcRes.data.valorProdutos,
      taxa_entrega: rpcRes.data.taxaEntrega,
      valor_total: rpcRes.data.valorTotal,
      raw: rpcRes.data.raw,
    },
  };
}

export function resolveDeliveryFeeCascade(
  cidadeInput: string | null | undefined,
  bairroInput: string | null | undefined,
  taxas: TaxaEntregaBairro[],
  fallbackTaxa: number
): CalculatedDeliveryFeeResult {
  const safeFallback = Math.max(0, Number(fallbackTaxa) || 0);
  const targetCidade = normalizeRegionText(cidadeInput || '');
  const targetBairro = normalizeRegionText(bairroInput || '');
  const activeFees = (taxas || []).filter((t) => t.ativo !== false);

  // 1. Cidade + Bairro específicos
  if (targetCidade && targetBairro) {
    const exactBoth = activeFees.find(
      (t) =>
        normalizeRegionText(t.cidade) === targetCidade &&
        normalizeRegionText(t.bairro) === targetBairro
    );
    if (exactBoth) {
      return {
        valor: Math.max(0, Number(exactBoth.valor) || 0),
        origem: 'bairro',
        label: `taxa específica (${exactBoth.bairro})`,
        usedRpc: false,
      };
    }
  }

  // 2. Cidade (bairro vazio = taxa padrão da cidade)
  if (targetCidade) {
    const cityDefault = activeFees.find(
      (t) =>
        normalizeRegionText(t.cidade) === targetCidade &&
        !normalizeRegionText(t.bairro)
    );
    if (cityDefault) {
      return {
        valor: Math.max(0, Number(cityDefault.valor) || 0),
        origem: 'cidade',
        label: `taxa da cidade (${cityDefault.cidade})`,
        usedRpc: false,
      };
    }
  }

  // Fallback legado se houver registro apenas com bairro_ou_regiao sem cidade
  if (targetBairro) {
    const legacyMatch = activeFees.find(
      (t) =>
        !normalizeRegionText(t.cidade) &&
        normalizeRegionText(t.bairro || t.bairro_ou_regiao) === targetBairro
    );
    if (legacyMatch) {
      return {
        valor: Math.max(0, Number(legacyMatch.valor) || 0),
        origem: 'bairro',
        label: 'taxa específica da região',
        usedRpc: false,
      };
    }
  }

  // 3. Taxa padrão da loja
  return {
    valor: safeFallback,
    origem: 'padrao',
    label: 'taxa padrão',
    usedRpc: false,
  };
}

function parseRpcNumericFee(data: unknown): number | null {
  if (typeof data === 'number' && Number.isFinite(data)) return Math.max(0, data);
  if (typeof data === 'string' && data.trim() !== '') {
    const parsed = Number(data.replace(',', '.'));
    if (Number.isFinite(parsed)) return Math.max(0, parsed);
  }
  if (Array.isArray(data) && data.length > 0) {
    return parseRpcNumericFee(data[0]);
  }
  if (data && typeof data === 'object') {
    const obj = data as Record<string, unknown>;
    const candidate =
      obj.calcular_taxa_entrega ?? obj.valor ?? obj.taxa ?? obj.valor_taxa;
    if (candidate !== undefined && candidate !== null) {
      return parseRpcNumericFee(candidate);
    }
  }
  return null;
}

/**
 * Chama a função RPC `calcular_taxa_entrega(p_cidade, p_bairro)` no Supabase
 * com fallback automático para a mesma regra em cascata caso a RPC não responda.
 */
export async function calcularTaxaEntregaRPC(params: {
  p_cidade: string;
  p_bairro?: string | null;
  fallbackFee?: number;
  cachedFees?: TaxaEntregaBairro[];
}): Promise<CalculatedDeliveryFeeResult> {
  const cleanCidade = String(params.p_cidade || '').trim();
  const cleanBairro = String(params.p_bairro || '').trim();
  const fallbackFee = Math.max(0, Number(params.fallbackFee ?? 15) || 0);
  const localCascade = resolveDeliveryFeeCascade(
    cleanCidade,
    cleanBairro,
    params.cachedFees || [],
    fallbackFee
  );

  if (!cleanCidade && !cleanBairro) {
    return {
      valor: fallbackFee,
      origem: 'padrao',
      label: 'taxa padrão',
      usedRpc: false,
    };
  }

  try {
    const { data, error } = await supabase.rpc('calcular_taxa_entrega', {
      p_cidade: cleanCidade,
      p_bairro: cleanBairro,
    });

    if (!error) {
      const rpcValue = parseRpcNumericFee(data);
      if (rpcValue !== null) {
        const rounded = Number(rpcValue.toFixed(2));
        let origem: DeliveryFeeOrigin = localCascade.origem;
        let label = localCascade.label;

        if (!params.cachedFees || params.cachedFees.length === 0) {
          if (Math.abs(rounded - fallbackFee) > 0.009) {
            origem = cleanBairro ? 'bairro' : 'cidade';
            label = cleanBairro
              ? 'taxa específica da região'
              : `taxa da cidade (${cleanCidade})`;
          } else {
            origem = 'padrao';
            label = 'taxa padrão';
          }
        }

        return {
          valor: rounded,
          origem,
          label,
          usedRpc: true,
        };
      }
    }
  } catch {
    // Fallback em cascata abaixo
  }

  return localCascade;
}

export function resolveDeliveryFeeForBairro(
  bairroInput: string,
  taxas: TaxaEntregaBairro[],
  fallbackTaxa: number
): number {
  const target = normalizeRegionText(bairroInput);
  if (!target) return Math.max(0, Number(fallbackTaxa) || 0);

  const active = (taxas || []).filter((t) => t.ativo !== false);
  const exact = active.find(
    (t) => normalizeRegionText(t.bairro || t.bairro_ou_regiao) === target
  );
  if (exact) return Math.max(0, Number(exact.valor_taxa) || 0);

  const partial = active.find((t) => {
    const candidate = normalizeRegionText(t.bairro || t.bairro_ou_regiao);
    return candidate && (target.includes(candidate) || candidate.includes(target));
  });
  if (partial) return Math.max(0, Number(partial.valor_taxa) || 0);

  return Math.max(0, Number(fallbackTaxa) || 0);
}
