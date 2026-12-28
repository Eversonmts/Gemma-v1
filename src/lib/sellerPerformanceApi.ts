import {
  extractSupabaseError,
  SupabaseErrorState,
} from '../components/SupabaseErrorAlert';
import { getHojeLocalISO } from './format';
import { supabase } from './supabase';
import { getActiveEmpresaId } from './empresaTenant';

export interface VendedorAporteAnuncio {
  id: string;
  vendedor_id: string;
  data_aporte: string;
  valor: number;
  descricao: string | null;
  created_at?: string | null;
}

export interface ResumoPerformanceVendedorRow {
  vendedor_id: string;
  vendedor_nome?: string | null;
  pedidos_entregues: number;
  pedidos_ativos: number;
  pedidos_cancelados: number;
  valor_produtos: number;
  taxas_entrega: number;
  faturamento_total: number;
  total_aporte_anuncio: number;
  roi: number | null;
  cpa: number | null;
}

export interface PerformanceApiResult<T> {
  ok: boolean;
  data?: T;
  rpcMissing?: boolean;
  error?: SupabaseErrorState;
}

export function getMonthRangeISO(monthISO?: string): {
  month: string;
  inicio: string;
  fim: string;
  label: string;
} {
  const clean =
    monthISO && /^\d{4}-\d{2}$/.test(monthISO)
      ? monthISO
      : getHojeLocalISO().slice(0, 7);
  const [y, m] = clean.split('-').map(Number);
  const lastDay = new Date(y, m, 0).getDate();
  const inicio = `${y}-${String(m).padStart(2, '0')}-01`;
  const fim = `${y}-${String(m).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`;
  const rawLabel = new Intl.DateTimeFormat('pt-BR', {
    month: 'long',
    year: 'numeric',
  }).format(new Date(y, m - 1, 15));
  const label = rawLabel.charAt(0).toUpperCase() + rawLabel.slice(1);
  return { month: clean, inicio, fim, label };
}

export function shiftMonthISO(monthISO: string, deltaMonths: number): string {
  const [y, m] = monthISO.split('-').map(Number);
  const d = new Date(y, (m || 1) - 1 + deltaMonths, 15);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

export function formatRoiMultiple(faturamento: number, aporte: number): string {
  if (!Number.isFinite(aporte) || aporte <= 0) return '—';
  const ratio = faturamento / aporte;
  if (!Number.isFinite(ratio)) return '—';
  return `${ratio.toLocaleString('pt-BR', {
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
  })}x`;
}

function toNum(value: unknown): number {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

function isMissingRelationOrFunction(err: any): boolean {
  const code = String(err?.code || '').toUpperCase();
  const msg = String(err?.message || '').toLowerCase();
  return (
    code === '42883' ||
    code === '42P01' ||
    code === 'PGRST202' ||
    code === 'PGRST205' ||
    msg.includes('could not find the function') ||
    msg.includes('does not exist') ||
    msg.includes('schema cache')
  );
}

export async function fetchResumoPerformanceVendedores(params: {
  start: string;
  end: string;
  vendedorId?: string | null;
}): Promise<PerformanceApiResult<ResumoPerformanceVendedorRow[]>> {
  try {
    const rpcPayload: Record<string, unknown> = {
      p_data_inicio: params.start,
      p_data_fim: params.end,
    };
    if (params.vendedorId) {
      rpcPayload.p_vendedor_id = params.vendedorId;
    }

    let { data, error } = await supabase.rpc(
      'resumo_performance_vendedores',
      rpcPayload
    );

    // Retry without optional p_vendedor_id if signature only accepts date range
    if (error && params.vendedorId && isMissingRelationOrFunction(error)) {
      const retry = await supabase.rpc('resumo_performance_vendedores', {
        p_data_inicio: params.start,
        p_data_fim: params.end,
      });
      data = retry.data;
      error = retry.error;
    }

    if (error) {
      return {
        ok: false,
        rpcMissing: isMissingRelationOrFunction(error),
        error: extractSupabaseError(
          error,
          'Não foi possível consultar resumo_performance_vendedores.'
        ),
      };
    }

    const rows = (Array.isArray(data) ? data : data ? [data] : []) as Record<
      string,
      any
    >[];

    const normalized: ResumoPerformanceVendedorRow[] = rows
      .filter((r) => Boolean(r?.vendedor_id))
      .map((r) => {
        const faturamentoTotal = toNum(
          r.faturamento_total ?? r.total_faturado ?? r.valor_total
        );
        const totalAporte = toNum(
          r.total_aporte_anuncio ?? r.total_aportes ?? r.aporte_anuncio
        );
        const entregues = Math.max(
          0,
          Math.round(toNum(r.pedidos_entregues ?? r.qtd_entregues))
        );
        const roiRaw = r.roi ?? r.roi_multiplicador;
        const cpaRaw = r.cpa ?? r.custo_por_pedido;
        return {
          vendedor_id: String(r.vendedor_id),
          vendedor_nome: r.vendedor_nome ? String(r.vendedor_nome) : null,
          pedidos_entregues: entregues,
          pedidos_ativos: Math.max(
            0,
            Math.round(toNum(r.pedidos_ativos ?? r.qtd_ativos))
          ),
          pedidos_cancelados: Math.max(
            0,
            Math.round(toNum(r.pedidos_cancelados ?? r.qtd_cancelados))
          ),
          valor_produtos: toNum(r.valor_produtos ?? r.faturamento_produtos),
          taxas_entrega: toNum(r.taxas_entrega ?? r.total_taxas_entrega),
          faturamento_total: faturamentoTotal,
          total_aporte_anuncio: totalAporte,
          roi:
            roiRaw !== null && roiRaw !== undefined
              ? toNum(roiRaw)
              : totalAporte > 0
                ? faturamentoTotal / totalAporte
                : null,
          cpa:
            cpaRaw !== null && cpaRaw !== undefined
              ? toNum(cpaRaw)
              : totalAporte > 0 && entregues > 0
                ? totalAporte / entregues
                : null,
        };
      });

    return {
      ok: true,
      data: params.vendedorId
        ? normalized.filter((r) => r.vendedor_id === params.vendedorId)
        : normalized,
    };
  } catch (err: any) {
    return {
      ok: false,
      error: extractSupabaseError(
        err,
        'Erro inesperado ao consultar performance dos vendedores.'
      ),
    };
  }
}

export async function fetchVendedorAportes(params: {
  start: string;
  end: string;
  vendedorId?: string | null;
}): Promise<PerformanceApiResult<VendedorAporteAnuncio[]>> {
  try {
    let query = supabase
      .from('vendedor_aportes_anuncio')
      .select('id, vendedor_id, data_aporte, valor, descricao, created_at')
      .gte('data_aporte', params.start)
      .lte('data_aporte', params.end)
      .order('data_aporte', { ascending: false })
      .order('created_at', { ascending: false });

    const empId = getActiveEmpresaId();
    if (empId) {
      query = query.eq('empresa_id', empId);
    }
    if (params.vendedorId) {
      query = query.eq('vendedor_id', params.vendedorId);
    }

    const { data, error } = await query;
    if (error) {
      return {
        ok: false,
        rpcMissing: isMissingRelationOrFunction(error),
        error: extractSupabaseError(
          error,
          'Não foi possível carregar os aportes em anúncio.'
        ),
      };
    }

    const rows: VendedorAporteAnuncio[] = (data || []).map(
      (r: Record<string, any>) => ({
        id: String(r.id),
        vendedor_id: String(r.vendedor_id),
        data_aporte: String(r.data_aporte || '').slice(0, 10),
        valor: toNum(r.valor),
        descricao: r.descricao ? String(r.descricao) : null,
        created_at: r.created_at ? String(r.created_at) : null,
      })
    );

    return { ok: true, data: rows };
  } catch (err: any) {
    return {
      ok: false,
      error: extractSupabaseError(
        err,
        'Erro inesperado ao consultar aportes em anúncio.'
      ),
    };
  }
}

export async function createVendedorAporte(input: {
  vendedor_id: string;
  data_aporte: string;
  valor: number;
  descricao?: string;
}): Promise<PerformanceApiResult<VendedorAporteAnuncio>> {
  try {
    const cleanValor = Number(input.valor);
    if (!input.vendedor_id) {
      return {
        ok: false,
        error: { message: 'Selecione o vendedor para registrar o aporte.' },
      };
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(input.data_aporte)) {
      return {
        ok: false,
        error: { message: 'Informe uma data válida para o aporte.' },
      };
    }
    if (!Number.isFinite(cleanValor) || cleanValor <= 0) {
      return {
        ok: false,
        error: { message: 'Informe um valor de aporte maior que zero.' },
      };
    }

    const empId = getActiveEmpresaId();
    const payload = {
      ...(empId ? { empresa_id: empId } : {}),
      vendedor_id: input.vendedor_id,
      data_aporte: input.data_aporte,
      valor: Number(cleanValor.toFixed(2)),
      descricao: input.descricao?.trim() || null,
    };

    const { data, error } = await supabase
      .from('vendedor_aportes_anuncio')
      .insert([payload])
      .select('id, vendedor_id, data_aporte, valor, descricao, created_at')
      .single();

    if (error) {
      return {
        ok: false,
        error: extractSupabaseError(
          error,
          'Não foi possível salvar o aporte em anúncio.'
        ),
      };
    }

    const r = data as Record<string, any>;
    return {
      ok: true,
      data: {
        id: String(r.id),
        vendedor_id: String(r.vendedor_id),
        data_aporte: String(r.data_aporte || '').slice(0, 10),
        valor: toNum(r.valor),
        descricao: r.descricao ? String(r.descricao) : null,
        created_at: r.created_at ? String(r.created_at) : null,
      },
    };
  } catch (err: any) {
    return {
      ok: false,
      error: extractSupabaseError(
        err,
        'Erro inesperado ao registrar aporte em anúncio.'
      ),
    };
  }
}

export async function deleteVendedorAporte(
  id: string
): Promise<PerformanceApiResult<null>> {
  try {
    const { error } = await supabase
      .from('vendedor_aportes_anuncio')
      .delete()
      .eq('id', id);

    if (error) {
      return {
        ok: false,
        error: extractSupabaseError(error, 'Erro ao remover aporte.'),
      };
    }
    return { ok: true, data: null };
  } catch (err: any) {
    return {
      ok: false,
      error: extractSupabaseError(err, 'Erro inesperado ao remover aporte.'),
    };
  }
}
