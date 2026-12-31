import { supabase } from './supabase';
import { getActiveEmpresaId, getActiveEmpresaSlug } from './empresaTenant';
import {
  extractSupabaseError,
  SupabaseErrorState,
} from '../components/SupabaseErrorAlert';
import { Pedido } from '../types/gema';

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
  const slug = String(params.empresaSlug || '').trim().toLowerCase();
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
  empresaSlug: string;
  error: SupabaseErrorState | null;
}

/**
 * Garante que o pedido possua um `tracking_token` individual (gerando via RPC
 * autenticada `rpc_garantir_token_rastreio_pedido` se ainda não existir) e
 * retorna a URL direta de acompanhamento usando o slug dinâmico da loja ativa.
 */
export async function ensureOrderTrackingToken(
  order: Pick<Pedido, 'id' | 'empresa_id' | 'codigo_curto' | 'tracking_token'>,
  explicitSlug?: string | null
): Promise<EnsureOrderTrackingResult> {
  const empresaId = order.empresa_id || getActiveEmpresaId();
  const empresaSlug = String(explicitSlug || getActiveEmpresaSlug() || '')
    .trim()
    .toLowerCase();
  const fallbackCode = deriveOrderShortCode(order);

  if (!empresaSlug) {
    return {
      ok: false,
      codigoCurto: fallbackCode,
      trackingToken: null,
      trackingUrl: null,
      empresaSlug: '',
      error: {
        code: 'MISSING_EMPRESA_SLUG',
        message: 'Slug da loja não encontrado para montar o link de acompanhamento.',
        details: 'Verifique a configuração da loja ativa.',
        hint: 'Configure o slug da loja nas Configurações da Empresa.',
      },
    };
  }

  const existingToken = String(order.tracking_token || '').trim();
  if (existingToken.length >= 16) {
    return {
      ok: true,
      codigoCurto: fallbackCode,
      trackingToken: existingToken,
      trackingUrl: buildOrderTrackingUrl({
        empresaSlug,
        pedidoId: order.id,
        token: existingToken,
      }),
      empresaSlug,
      error: null,
    };
  }

  if (!empresaId) {
    return {
      ok: false,
      codigoCurto: fallbackCode,
      trackingToken: null,
      trackingUrl: null,
      empresaSlug,
      error: {
        code: 'MISSING_EMPRESA_ID',
        message: 'Empresa ativa não identificada para gerar o link de rastreio.',
        details: 'Toda geração de token exige o empresa_id do pedido.',
        hint: 'Selecione uma empresa ativa e tente novamente.',
      },
    };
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
        empresaSlug,
        error: {
          code: 'EMPTY_TRACKING_TOKEN',
          message: 'A RPC não retornou um token de acompanhamento válido.',
          details: `pedido_id=${order.id}`,
          hint: 'Verifique se a migration 20261231_order_tracking_token_rpc.sql foi aplicada no Supabase.',
        },
      };
    }

    return {
      ok: true,
      codigoCurto,
      trackingToken: token,
      trackingUrl: buildOrderTrackingUrl({
        empresaSlug,
        pedidoId: order.id,
        token,
      }),
      empresaSlug,
      error: null,
    };
  } catch (err: any) {
    return {
      ok: false,
      codigoCurto: fallbackCode,
      trackingToken: null,
      trackingUrl: null,
      empresaSlug,
      error: extractSupabaseError(
        err,
        'Erro ao gerar link individual de acompanhamento.'
      ),
    };
  }
}
