import { supabase } from './supabase';
import { getActiveEmpresaId, getActiveEmpresaSlug } from './empresaTenant';
import {
  extractSupabaseError,
  SupabaseErrorState,
} from '../components/SupabaseErrorAlert';
import { Pedido } from '../types/gema';

const empresaSlugCache = new Map<string, string>();
const trackingResultCache = new Map<string, EnsureOrderTrackingResult>();

function sanitizeStoreSlug(raw?: string | null): string {
  return String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-]/g, '')
    .replace(/^-+|-+$/g, '');
}

export function deriveOrderShortCode(
  order: Pick<Pedido, 'id' | 'codigo_curto'>
): string {
  const raw = String(order.codigo_curto || '')
    .trim()
    .replace(/^#+/, '')
    .toUpperCase();
  if (raw) return raw;
  return String(order.id || '')
    .replace(/-/g, '')
    .slice(0, 8)
    .toUpperCase();
}

export function buildOrderTrackingUrl(params: {
  empresaSlug: string;
  pedidoId: string;
  token?: string | null;
  origin?: string;
}): string {
  const slug = sanitizeStoreSlug(params.empresaSlug);
  const baseOrigin =
    params.origin ||
    (typeof window !== 'undefined' ? window.location.origin : '');
  const query = new URLSearchParams();
  query.set('tab', 'acompanhar');
  query.set('pedido', String(params.pedidoId || '').trim());
  const cleanToken = String(params.token || '').trim();
  if (cleanToken) {
    query.set('tk', cleanToken);
  }
  return `${baseOrigin}/loja/${encodeURIComponent(slug)}?${query.toString()}`;
}

export interface EnsureOrderTrackingResult {
  ok: boolean;
  codigoCurto: string;
  trackingToken: string | null;
  trackingUrl: string | null;
  empresaId: string | null;
  empresaSlug: string;
  error: SupabaseErrorState | null;
}

/**
 * Resolve o slug EXATO da loja pertencente ao `empresa_id` do pedido.
 * Evita misturar lojas em cenários multi-empresa e nunca usa slug de vendedor.
 */
export async function resolveEmpresaSlugById(
  empresaId: string | null | undefined
): Promise<{ slug: string; error: SupabaseErrorState | null }> {
  const cleanId = String(empresaId || '').trim();
  if (!cleanId) {
    return {
      slug: '',
      error: {
        code: 'MISSING_EMPRESA_ID',
        message: 'empresa_id ausente para resolver o slug da loja do pedido.',
        details: 'Não é possível montar o link de acompanhamento sem identificar a empresa dona do pedido.',
        hint: 'Verifique se o pedido está vinculado a uma empresa válida.',
      },
    };
  }

  const cached = empresaSlugCache.get(cleanId);
  if (cached) {
    return { slug: cached, error: null };
  }

  try {
    const { data, error } = await supabase
      .from('empresas')
      .select('id, slug')
      .eq('id', cleanId)
      .limit(1)
      .maybeSingle();

    if (error) {
      return { slug: '', error: extractSupabaseError(error) };
    }

    const dbSlug = sanitizeStoreSlug((data as Record<string, any> | null)?.slug);
    if (!dbSlug) {
      return {
        slug: '',
        error: {
          code: 'MISSING_EMPRESA_SLUG',
          message: 'A empresa deste pedido não possui slug de loja configurado.',
          details: `empresa_id=${cleanId}`,
          hint: 'Configure o slug da loja virtual nas Configurações da Empresa.',
        },
      };
    }

    empresaSlugCache.set(cleanId, dbSlug);
    return { slug: dbSlug, error: null };
  } catch (err: any) {
    return {
      slug: '',
      error: extractSupabaseError(err, 'Erro ao consultar o slug da empresa do pedido.'),
    };
  }
}

export function getCachedOrderTrackingLink(
  pedidoId: string,
  empresaId?: string | null
): EnsureOrderTrackingResult | null {
  const cleanId = String(pedidoId || '').trim();
  const cleanEmp = String(empresaId || getActiveEmpresaId() || '').trim();
  if (!cleanId) return null;
  const cached = trackingResultCache.get(`${cleanEmp}:${cleanId}`);
  return cached && cached.ok && cached.trackingUrl ? cached : null;
}

/**
 * Garante que o pedido possua um `tracking_token` individual (gerando via RPC
 * autenticada `rpc_garantir_token_rastreio_pedido` se ainda não existir) e
 * retorna a URL direta de acompanhamento usando EXATAMENTE o slug da loja dona
 * do `empresa_id` do pedido.
 */
export async function ensureOrderTrackingToken(
  order: Pick<Pedido, 'id' | 'empresa_id' | 'codigo_curto' | 'tracking_token'>,
  explicitSlug?: string | null
): Promise<EnsureOrderTrackingResult> {
  const empresaId = String(order.empresa_id || getActiveEmpresaId() || '').trim() || null;
  const fallbackCode = deriveOrderShortCode(order);

  if (!empresaId) {
    return {
      ok: false,
      codigoCurto: fallbackCode,
      trackingToken: null,
      trackingUrl: null,
      empresaId: null,
      empresaSlug: '',
      error: {
        code: 'MISSING_EMPRESA_ID',
        message: 'Empresa não identificada para gerar o link de rastreio deste pedido.',
        details: `pedido_id=${order.id}`,
        hint: 'Selecione uma empresa ativa ou recarregue a lista de pedidos.',
      },
    };
  }

  // Sempre prioriza o slug real vinculado ao empresa_id do pedido
  const explicitClean = sanitizeStoreSlug(explicitSlug);
  let empresaSlug = explicitClean;
  if (!empresaSlug) {
    const slugRes = await resolveEmpresaSlugById(empresaId);
    if (slugRes.slug) {
      empresaSlug = slugRes.slug;
    } else {
      // Fallback apenas se for a mesma empresa ativa no contexto atual
      const activeEmp = getActiveEmpresaId();
      if (activeEmp && activeEmp === empresaId) {
        empresaSlug = sanitizeStoreSlug(getActiveEmpresaSlug());
      }
      if (!empresaSlug) {
        return {
          ok: false,
          codigoCurto: fallbackCode,
          trackingToken: null,
          trackingUrl: null,
          empresaId,
          empresaSlug: '',
          error: slugRes.error || {
            code: 'MISSING_EMPRESA_SLUG',
            message: 'Slug da loja não encontrado para montar o link de acompanhamento.',
            details: `empresa_id=${empresaId}`,
            hint: 'Configure o slug da loja nas Configurações da Empresa.',
          },
        };
      }
    }
  } else {
    empresaSlugCache.set(empresaId, empresaSlug);
  }

  const cacheKey = `${empresaId}:${order.id}`;
  const cached = trackingResultCache.get(cacheKey);
  if (
    cached &&
    cached.ok &&
    cached.trackingToken &&
    cached.empresaSlug === empresaSlug
  ) {
    return cached;
  }

  const existingToken = String(order.tracking_token || '').trim();
  if (existingToken.length >= 16) {
    const ready: EnsureOrderTrackingResult = {
      ok: true,
      codigoCurto: fallbackCode,
      trackingToken: existingToken,
      trackingUrl: buildOrderTrackingUrl({
        empresaSlug,
        pedidoId: order.id,
        token: existingToken,
      }),
      empresaId,
      empresaSlug,
      error: null,
    };
    trackingResultCache.set(cacheKey, ready);
    return ready;
  }

  try {
    const { data, error } = await supabase.rpc('rpc_garantir_token_rastreio_pedido', {
      p_pedido_id: order.id,
      p_empresa_id: empresaId,
    });

    if (error) {
      return {
        ok: false,
        codigoCurto: fallbackCode,
        trackingToken: null,
        trackingUrl: null,
        empresaId,
        empresaSlug,
        error: extractSupabaseError(error),
      };
    }

    const row = (data && typeof data === 'object' ? data : {}) as Record<string, any>;
    const token = String(row.tracking_token || '').trim();
    const codigoCurto =
      String(row.codigo_curto || '')
        .trim()
        .replace(/^#+/, '')
        .toUpperCase() || fallbackCode;

    if (!token) {
      return {
        ok: false,
        codigoCurto,
        trackingToken: null,
        trackingUrl: null,
        empresaId,
        empresaSlug,
        error: {
          code: 'EMPTY_TRACKING_TOKEN',
          message: 'A RPC não retornou um token de acompanhamento válido.',
          details: `pedido_id=${order.id} | empresa_id=${empresaId}`,
          hint: 'Verifique se a migration 20261231_order_tracking_token_rpc.sql foi aplicada no Supabase.',
        },
      };
    }

    const result: EnsureOrderTrackingResult = {
      ok: true,
      codigoCurto,
      trackingToken: token,
      trackingUrl: buildOrderTrackingUrl({
        empresaSlug,
        pedidoId: order.id,
        token,
      }),
      empresaId,
      empresaSlug,
      error: null,
    };
    trackingResultCache.set(cacheKey, result);
    return result;
  } catch (err: any) {
    return {
      ok: false,
      codigoCurto: fallbackCode,
      trackingToken: null,
      trackingUrl: null,
      empresaId,
      empresaSlug,
      error: extractSupabaseError(
        err,
        'Erro ao gerar link individual de acompanhamento.'
      ),
    };
  }
}
