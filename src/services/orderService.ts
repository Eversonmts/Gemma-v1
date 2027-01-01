import { supabase } from '../lib/supabase';
import { normalizeBrazilianPhone } from '../lib/format';
import type { SupabaseErrorState } from '../components/SupabaseErrorAlert';

function slugifyMemberName(value: string): string {
  return String(value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

export type CanalOrigemPedido =
  | 'painel_interno'
  | 'vendedor_painel'
  | 'loja_virtual'
  | 'chat_publico'
  | 'portal'
  | 'pdv';

export interface CriarPedidoUnificadoItem {
  produto_id: string;
  quantidade: number;
}

export interface CriarPedidoUnificadoInput {
  p_empresa_id: string | null;
  p_canal_origem: CanalOrigemPedido;
  p_cliente_nome: string;
  p_cliente_telefone: string;
  p_endereco: string;
  p_bairro: string | null;
  p_itens: CriarPedidoUnificadoItem[];
  p_taxa_entrega: number;
  p_forma_pagamento: string;
  p_slug_vendedor: string | null;
  p_vendedor_id: string | null;
  p_observacoes: string | null;
  p_status?: string | null;
  p_canal?: 'portal' | 'loja_virtual' | 'pdv' | null;
}

export interface CriarPedidoUnificadoData {
  pedidoId: string;
  valorProdutos?: number;
  taxaEntrega?: number;
  valorTotal?: number;
  vendedorNome?: string | null;
  telefoneNormalizado?: string | null;
  codigoCurto?: string | null;
  trackingToken?: string | null;
  raw: unknown;
}

export interface CriarPedidoUnificadoResult {
  ok: boolean;
  data?: CriarPedidoUnificadoData;
  error?: SupabaseErrorState;
  errorText?: string;
}

function safeString(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value === 'string') {
    const trimmed = value.trim();
    return trimmed ? trimmed : null;
  }
  if (typeof value === 'number' || typeof value === 'boolean') {
    return String(value);
  }
  try {
    const serialized = JSON.stringify(value);
    return serialized && serialized !== '{}' ? serialized : null;
  } catch {
    return String(value);
  }
}

export function extractDetailedRpcError(
  err: unknown,
  fallback = 'Erro ao criar pedido via criar_pedido_unificado.'
): { state: SupabaseErrorState; text: string } {
  if (!err) {
    return {
      state: { code: null, message: fallback, details: null, hint: null },
      text: fallback,
    };
  }

  if (typeof err === 'string') {
    const msg = err.trim() || fallback;
    return {
      state: { code: null, message: msg, details: null, hint: null },
      text: msg,
    };
  }

  const obj = err as Record<string, unknown>;
  const code = safeString(obj.code);
  const message =
    safeString(obj.message) ||
    safeString(obj.error_description) ||
    safeString(obj.error) ||
    safeString(obj) ||
    fallback;
  const details = safeString(obj.details);
  const hint = safeString(obj.hint);
  const name = safeString(obj.name);
  const status =
    typeof obj.status === 'number' && obj.status > 0
      ? obj.status
      : typeof obj.statusCode === 'number' && obj.statusCode > 0
        ? obj.statusCode
        : null;

  const lines = [
    code ? `code: ${code}` : null,
    `message: ${message}`,
    details ? `details: ${details}` : null,
    hint ? `hint: ${hint}` : null,
  ].filter(Boolean) as string[];

  return {
    state: {
      code,
      message,
      details,
      hint,
      name,
      status,
    },
    text: lines.join(' | '),
  };
}

function normalizeItems(
  items: CriarPedidoUnificadoItem[]
): CriarPedidoUnificadoItem[] {
  return (items || [])
    .filter((item) => Boolean(item && item.produto_id))
    .map((item) => ({
      produto_id: String(item.produto_id).trim(),
      quantidade: Math.max(1, Math.round(Number(item.quantidade) || 1)),
    }));
}

function parseCreatedOrderPayload(raw: unknown): CriarPedidoUnificadoData {
  const obj =
    raw && typeof raw === 'object' && !Array.isArray(raw)
      ? (raw as Record<string, unknown>)
      : Array.isArray(raw) && raw[0] && typeof raw[0] === 'object'
        ? (raw[0] as Record<string, unknown>)
        : null;

  const rawId =
    typeof raw === 'string' || typeof raw === 'number'
      ? String(raw)
      : obj
        ? String(obj.pedido_id ?? obj.id ?? '')
        : '';

  const parseOptionalNum = (val: unknown): number | undefined => {
    if (val === undefined || val === null || val === '') return undefined;
    const n = Number(val);
    return Number.isFinite(n) ? n : undefined;
  };

  return {
    pedidoId: rawId.trim(),
    valorProdutos: parseOptionalNum(obj?.valor_produtos),
    taxaEntrega: parseOptionalNum(obj?.taxa_entrega),
    valorTotal: parseOptionalNum(obj?.valor_total),
    vendedorNome: obj?.vendedor_nome ? String(obj.vendedor_nome) : null,
    telefoneNormalizado: obj?.telefone_normalizado
      ? String(obj.telefone_normalizado)
      : null,
    codigoCurto: obj?.codigo_curto ? String(obj.codigo_curto) : null,
    trackingToken: obj?.tracking_token ? String(obj.tracking_token) : null,
    raw,
  };
}

/**
 * Função única de criação de pedidos para TODOS os canais da aplicação.
 * Sempre chama a RPC `public.criar_pedido_unificado` com o contrato exato do Supabase.
 * Nunca executa INSERT/SELECT/UPDATE direto em `clientes`, `pedidos` ou `pedido_itens`.
 */
export async function criarPedidoUnificado(
  input: CriarPedidoUnificadoInput
): Promise<CriarPedidoUnificadoResult> {
  const itens = normalizeItems(input.p_itens);
  if (itens.length === 0) {
    const emptyErr = extractDetailedRpcError(
      {
        code: 'VALIDATION_ERROR',
        message: 'Adicione pelo menos um produto válido ao pedido.',
        details: 'p_itens está vazio ou sem produto_id.',
        hint: 'Selecione ao menos 1 produto do catálogo antes de enviar.',
      },
      'Adicione pelo menos um produto válido ao pedido.'
    );
    return {
      ok: false,
      error: emptyErr.state,
      errorText: emptyErr.text,
    };
  }

  const rpcParams: CriarPedidoUnificadoInput = {
    p_empresa_id: input.p_empresa_id ? String(input.p_empresa_id).trim() : null,
    p_canal_origem: input.p_canal_origem,
    p_cliente_nome: String(input.p_cliente_nome || '').trim(),
    p_cliente_telefone:
      normalizeBrazilianPhone(input.p_cliente_telefone) ||
      String(input.p_cliente_telefone || '').trim(),
    p_endereco: String(input.p_endereco || '').trim(),
    p_bairro:
      input.p_bairro && String(input.p_bairro).trim()
        ? String(input.p_bairro).trim()
        : null,
    p_itens: itens,
    p_taxa_entrega: Math.max(
      0,
      Number(Number(input.p_taxa_entrega || 0).toFixed(2))
    ),
    p_forma_pagamento: String(input.p_forma_pagamento || 'nao_informado').trim() || 'nao_informado',
    p_slug_vendedor:
      input.p_slug_vendedor && String(input.p_slug_vendedor).trim()
        ? String(input.p_slug_vendedor).trim()
        : null,
    p_vendedor_id:
      input.p_vendedor_id && String(input.p_vendedor_id).trim()
        ? String(input.p_vendedor_id).trim()
        : null,
    p_observacoes:
      input.p_observacoes && String(input.p_observacoes).trim()
        ? String(input.p_observacoes).trim()
        : null,
  };

  try {
    const isOnlineChannel =
      rpcParams.p_canal_origem === 'loja_virtual' ||
      rpcParams.p_canal_origem === 'chat_publico';

    let { data, error } = await supabase.rpc(
      'criar_pedido_unificado',
      isOnlineChannel ? { ...rpcParams, p_status: 'em_analise' } : rpcParams
    );

    // Fallback seguro caso a assinatura atual da RPC ainda não declare p_status
    if (error && isOnlineChannel && String(error.code || '') === 'PGRST202') {
      const retry = await supabase.rpc('criar_pedido_unificado', rpcParams);
      data = retry.data;
      error = retry.error;
    }

    if (error) {
      const formatted = extractDetailedRpcError(error);
      console.error('[orderService] Erro em criar_pedido_unificado:', {
        canal: rpcParams.p_canal_origem,
        code: formatted.state.code,
        message: formatted.state.message,
        details: formatted.state.details,
        hint: formatted.state.hint,
      });
      return {
        ok: false,
        error: formatted.state,
        errorText: formatted.text,
      };
    }

    const parsed = parseCreatedOrderPayload(data);
    if (!parsed.pedidoId) {
      const noIdErr = extractDetailedRpcError({
        code: 'NO_ORDER_ID',
        message: 'A RPC criar_pedido_unificado respondeu sem retornar o identificador do pedido.',
        details: safeString(data),
        hint: 'Verifique o retorno da função public.criar_pedido_unificado no Supabase.',
      });
      return {
        ok: false,
        error: noIdErr.state,
        errorText: noIdErr.text,
      };
    }

    return {
      ok: true,
      data: parsed,
    };
  } catch (err: unknown) {
    const formatted = extractDetailedRpcError(
      err,
      'Exceção inesperada ao chamar criar_pedido_unificado.'
    );
    console.error('[orderService] Exceção em criar_pedido_unificado:', {
      canal: rpcParams.p_canal_origem,
      code: formatted.state.code,
      message: formatted.state.message,
      details: formatted.state.details,
      hint: formatted.state.hint,
    });
    return {
      ok: false,
      error: formatted.state,
      errorText: formatted.text,
    };
  }
}

export function resolveMemberSlug(member: {
  id: string;
  nome?: string | null;
  slug_loja?: string | null;
  slug?: string | null;
}): string {
  const explicit = String(member.slug_loja || member.slug || '').trim();
  if (explicit) return slugifyMemberName(explicit) || explicit;
  return slugifyMemberName(member.nome || '') || member.id;
}

export function resolveAppOrigin(origin?: string): string {
  if (origin && origin.trim()) return origin.trim().replace(/\/+$/, '');
  if (typeof window !== 'undefined' && window.location?.origin) {
    return window.location.origin.replace(/\/+$/, '');
  }
  return '';
}

export function buildStoreOrderChatUrl(origin?: string): string {
  const base = resolveAppOrigin(origin);
  return `${base}/pedido`;
}

export function buildMemberOrderChatUrl(
  member: {
    id: string;
    nome?: string | null;
    slug_loja?: string | null;
    slug?: string | null;
  },
  origin?: string
): string {
  const base = resolveAppOrigin(origin);
  const slug = resolveMemberSlug(member);
  return `${base}/pedido?v=${encodeURIComponent(slug)}`;
}
