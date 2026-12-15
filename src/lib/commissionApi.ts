import { extractSupabaseError, SupabaseErrorState } from '../components/SupabaseErrorAlert';
import { ComissaoFaixa, FinanceiroComissaoVendedor } from '../types/gema';
import { todayISO } from './format';
import { supabase } from './supabase';

export interface CommissionApiResult<T> {
  ok: boolean;
  data?: T;
  error?: SupabaseErrorState;
}

export function currentMonthISO(): string {
  return todayISO().slice(0, 7);
}

export function formatMonthLabel(mesRef: string): string {
  const parts = String(mesRef || '').split('-');
  if (parts.length !== 2) return mesRef;
  const year = Number(parts[0]);
  const month = Number(parts[1]);
  if (!year || !month || month < 1 || month > 12) return mesRef;
  const date = new Date(year, month - 1, 1);
  const label = new Intl.DateTimeFormat('pt-BR', {
    month: 'long',
    year: 'numeric',
  }).format(date);
  return label.charAt(0).toUpperCase() + label.slice(1);
}

export function formatTierRangeLabel(faixa: {
  qtd_min?: number | null;
  qtd_max?: number | null;
}): string {
  const min = faixa.qtd_min;
  const max = faixa.qtd_max;
  if (min === null || min === undefined) return 'Sem faixa atingida';
  if (max === null || max === undefined) return `${min} ou mais pedidos`;
  if (min === max) return `${min} ${min === 1 ? 'pedido' : 'pedidos'}`;
  return `${min} a ${max} pedidos`;
}

export interface ResolvedSellerTier {
  currentTier: ComissaoFaixa | null;
  nextTier: ComissaoFaixa | null;
  pedidosFaltantesProximaFaixa: number;
  rangeLabel: string;
}

export function resolveSellerTier(
  pedidosEntregues: number,
  faixas: ComissaoFaixa[],
  row?: Partial<FinanceiroComissaoVendedor> | null
): ResolvedSellerTier {
  const sorted = [...faixas].sort((a, b) => a.qtd_min - b.qtd_min);

  let currentTier: ComissaoFaixa | null = null;
  if (row?.faixa_id) {
    currentTier = sorted.find((f) => f.id === row.faixa_id) || null;
  }
  if (!currentTier) {
    currentTier =
      sorted.find(
        (f) =>
          pedidosEntregues >= f.qtd_min &&
          (f.qtd_max === null || pedidosEntregues <= f.qtd_max)
      ) || null;
  }
  if (!currentTier && row?.qtd_min !== null && row?.qtd_min !== undefined) {
    currentTier = {
      id: row.faixa_id || 'view-tier',
      qtd_min: Number(row.qtd_min),
      qtd_max:
        row.qtd_max === null || row.qtd_max === undefined
          ? null
          : Number(row.qtd_max),
      valor_por_pedido: Number(row.valor_por_pedido) || 0,
    };
  }

  const nextTier = sorted.find((f) => f.qtd_min > pedidosEntregues) || null;
  const pedidosFaltantesProximaFaixa = nextTier
    ? Math.max(0, nextTier.qtd_min - pedidosEntregues)
    : 0;

  return {
    currentTier,
    nextTier,
    pedidosFaltantesProximaFaixa,
    rangeLabel: currentTier ? formatTierRangeLabel(currentTier) : 'Sem faixa atingida',
  };
}

function normalizeFaixa(raw: Record<string, any>): ComissaoFaixa {
  return {
    id: String(raw.id),
    qtd_min: Number(raw.qtd_min ?? 0),
    qtd_max:
      raw.qtd_max === null || raw.qtd_max === undefined
        ? null
        : Number(raw.qtd_max),
    valor_por_pedido: Number(raw.valor_por_pedido ?? 0),
    created_at: raw.created_at ? String(raw.created_at) : undefined,
  };
}

function normalizeCommissionRow(raw: Record<string, any>): FinanceiroComissaoVendedor {
  const qtdMinRaw = raw.qtd_min ?? raw.faixa_qtd_min;
  const qtdMaxRaw = raw.qtd_max ?? raw.faixa_qtd_max;

  return {
    vendedor_id: String(raw.vendedor_id ?? raw.id ?? ''),
    vendedor_nome: String(raw.vendedor_nome ?? raw.nome ?? 'Vendedor'),
    ativo: raw.ativo !== false,
    mes_ref: String(raw.mes_ref ?? ''),
    pedidos_pendentes: Number(raw.pedidos_pendentes ?? 0),
    pedidos_em_rota: Number(raw.pedidos_em_rota ?? 0),
    pedidos_entregues: Number(raw.pedidos_entregues ?? 0),
    pedidos_cancelados: Number(raw.pedidos_cancelados ?? 0),
    faixa_id: raw.faixa_id ? String(raw.faixa_id) : null,
    qtd_min:
      qtdMinRaw === null || qtdMinRaw === undefined ? null : Number(qtdMinRaw),
    qtd_max:
      qtdMaxRaw === null || qtdMaxRaw === undefined ? null : Number(qtdMaxRaw),
    valor_por_pedido: Number(raw.valor_por_pedido ?? 0),
    valor_comissao_total: Number(raw.valor_comissao_total ?? 0),
  };
}

export async function fetchComissaoFaixas(): Promise<
  CommissionApiResult<ComissaoFaixa[]>
> {
  try {
    const { data, error } = await supabase
      .from('comissao_faixas')
      .select('*')
      .order('qtd_min', { ascending: true });

    if (error) {
      return { ok: false, error: extractSupabaseError(error) };
    }

    return {
      ok: true,
      data: ((data || []) as Record<string, any>[]).map(normalizeFaixa),
    };
  } catch (err: any) {
    return {
      ok: false,
      error: extractSupabaseError(err, 'Erro ao carregar faixas de comissão.'),
    };
  }
}

export async function salvarComissaoFaixa(params: {
  id?: string | null;
  qtdMin: number;
  qtdMax: number | null;
  valorPorPedido: number;
}): Promise<CommissionApiResult<void>> {
  try {
    const { error } = await supabase.rpc('salvar_faixa_comissao', {
      p_id: params.id || null,
      p_qtd_min: params.qtdMin,
      p_qtd_max: params.qtdMax,
      p_valor_por_pedido: params.valorPorPedido,
    });

    if (error) {
      return { ok: false, error: extractSupabaseError(error) };
    }
    return { ok: true };
  } catch (err: any) {
    return {
      ok: false,
      error: extractSupabaseError(err, 'Erro ao salvar faixa de comissão.'),
    };
  }
}

export async function excluirComissaoFaixa(
  id: string
): Promise<CommissionApiResult<void>> {
  try {
    const { error } = await supabase
      .from('comissao_faixas')
      .delete()
      .eq('id', id);

    if (error) {
      return { ok: false, error: extractSupabaseError(error) };
    }
    return { ok: true };
  } catch (err: any) {
    return {
      ok: false,
      error: extractSupabaseError(err, 'Erro ao excluir faixa de comissão.'),
    };
  }
}

export async function fetchFinanceiroComissoesVendedores(
  mesRef: string
): Promise<CommissionApiResult<FinanceiroComissaoVendedor[]>> {
  try {
    const { data, error } = await supabase
      .from('financeiro_comissoes_vendedores')
      .select('*')
      .eq('mes_ref', mesRef);

    if (error) {
      return { ok: false, error: extractSupabaseError(error) };
    }

    const rows = ((data || []) as Record<string, any>[])
      .map(normalizeCommissionRow)
      .sort((a, b) => {
        if (a.ativo !== b.ativo) return a.ativo ? -1 : 1;
        if (b.pedidos_entregues !== a.pedidos_entregues) {
          return b.pedidos_entregues - a.pedidos_entregues;
        }
        return a.vendedor_nome.localeCompare(b.vendedor_nome);
      });

    return { ok: true, data: rows };
  } catch (err: any) {
    return {
      ok: false,
      error: extractSupabaseError(err, 'Erro ao carregar comissões dos vendedores.'),
    };
  }
}

export async function fetchSellerCommissionSummary(
  vendedorId: string,
  mesRef: string
): Promise<CommissionApiResult<FinanceiroComissaoVendedor | null>> {
  try {
    const { data, error } = await supabase
      .from('financeiro_comissoes_vendedores')
      .select('*')
      .eq('vendedor_id', vendedorId)
      .eq('mes_ref', mesRef)
      .limit(1)
      .maybeSingle();

    if (error) {
      return { ok: false, error: extractSupabaseError(error) };
    }

    return {
      ok: true,
      data: data ? normalizeCommissionRow(data as Record<string, any>) : null,
    };
  } catch (err: any) {
    return {
      ok: false,
      error: extractSupabaseError(err, 'Erro ao carregar seu resumo de comissão.'),
    };
  }
}
