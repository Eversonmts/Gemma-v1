import { supabase } from './supabase';
import {
  FinancialAccount,
  FinanceiroContaReceber,
  FinanceiroExtratoItem,
  FinanceiroRecebimento,
  FinanceiroResultadoEntrega,
  FinanceiroSaldoFiado,
  FinanceiroSaldos,
} from '../types/gema';
import { extractSupabaseError, SupabaseErrorState } from '../components/SupabaseErrorAlert';

export interface FinanceApiResult<T> {
  ok: boolean;
  data?: T;
  error?: SupabaseErrorState;
}

export function generateIdempotencyKey(prefix: string): string {
  const uid =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
  return `${prefix}:${uid}`;
}

export const EMPTY_FINANCEIRO_SALDOS: FinanceiroSaldos = {
  receitas_mercadorias: 0,
  despesas_mercadorias: 0,
  saldo_mercadorias: 0,
  receitas_entregas: 0,
  despesas_entregas: 0,
  saldo_entregas: 0,
  resultado_total: 0,
  total_a_receber: 0,
  total_pendente_classificacao: 0,
  qtd_pendente_classificacao: 0,
};

export async function checkFinanceiroPodeOperar(): Promise<FinanceApiResult<boolean>> {
  try {
    const { data, error } = await supabase.rpc('financeiro_pode_operar');
    if (error) {
      return { ok: false, error: extractSupabaseError(error) };
    }
    return { ok: true, data: Boolean(data) };
  } catch (err: any) {
    return {
      ok: false,
      error: extractSupabaseError(err, 'Erro ao validar permissão financeira'),
    };
  }
}

export async function fetchFinanceiroSaldos(): Promise<FinanceApiResult<FinanceiroSaldos>> {
  try {
    const { data, error } = await supabase
      .from('financeiro_saldos')
      .select('*')
      .maybeSingle();

    if (error) {
      return { ok: false, error: extractSupabaseError(error) };
    }

    if (!data) {
      return { ok: true, data: { ...EMPTY_FINANCEIRO_SALDOS } };
    }

    const row = data as Record<string, any>;
    return {
      ok: true,
      data: {
        receitas_mercadorias: Number(row.receitas_mercadorias) || 0,
        despesas_mercadorias: Number(row.despesas_mercadorias) || 0,
        saldo_mercadorias: Number(row.saldo_mercadorias) || 0,
        receitas_entregas: Number(row.receitas_entregas) || 0,
        despesas_entregas: Number(row.despesas_entregas) || 0,
        saldo_entregas: Number(row.saldo_entregas) || 0,
        resultado_total: Number(row.resultado_total) || 0,
        total_a_receber: Number(row.total_a_receber) || 0,
        total_pendente_classificacao: Number(row.total_pendente_classificacao) || 0,
        qtd_pendente_classificacao: Number(row.qtd_pendente_classificacao) || 0,
      },
    };
  } catch (err: any) {
    return {
      ok: false,
      error: extractSupabaseError(err, 'Erro ao consultar saldos financeiros'),
    };
  }
}

export async function fetchFinanceiroExtrato(options?: {
  pedidoId?: string;
  limit?: number;
}): Promise<FinanceApiResult<FinanceiroExtratoItem[]>> {
  try {
    let query = supabase
      .from('financeiro_extrato')
      .select('*')
      .order('data_movimentacao', { ascending: false })
      .order('created_at', { ascending: false });

    if (options?.pedidoId) {
      query = query.eq('pedido_id', options.pedidoId);
    }
    if (options?.limit && options.limit > 0) {
      query = query.limit(options.limit);
    }

    const { data, error } = await query;
    if (error) {
      return { ok: false, error: extractSupabaseError(error) };
    }

    return { ok: true, data: (data || []) as FinanceiroExtratoItem[] };
  } catch (err: any) {
    return {
      ok: false,
      error: extractSupabaseError(err, 'Erro ao consultar extrato financeiro'),
    };
  }
}

export async function fetchFinanceiroSaldosFiado(): Promise<
  FinanceApiResult<FinanceiroSaldoFiado[]>
> {
  try {
    const { data, error } = await supabase
      .from('financeiro_saldos_fiado')
      .select('*')
      .order('saldo_restante', { ascending: false })
      .order('cliente_nome', { ascending: true });

    if (error) {
      return { ok: false, error: extractSupabaseError(error) };
    }

    return { ok: true, data: (data || []) as FinanceiroSaldoFiado[] };
  } catch (err: any) {
    return {
      ok: false,
      error: extractSupabaseError(err, 'Erro ao consultar saldos de fiado'),
    };
  }
}

export async function fetchFinanceiroContasReceber(
  clienteId?: string
): Promise<FinanceApiResult<FinanceiroContaReceber[]>> {
  try {
    let query = supabase
      .from('financeiro_contas_receber')
      .select('*')
      .order('data_referencia', { ascending: true })
      .order('created_at', { ascending: true });

    if (clienteId) {
      query = query.eq('cliente_id', clienteId);
    }

    const { data, error } = await query;
    if (error) {
      return { ok: false, error: extractSupabaseError(error) };
    }

    return { ok: true, data: (data || []) as FinanceiroContaReceber[] };
  } catch (err: any) {
    return {
      ok: false,
      error: extractSupabaseError(err, 'Erro ao consultar contas a receber'),
    };
  }
}

export async function fetchFinanceiroRecebimentos(
  clienteId?: string
): Promise<FinanceApiResult<FinanceiroRecebimento[]>> {
  try {
    let query = supabase
      .from('financeiro_recebimentos')
      .select('*')
      .order('data_recebimento', { ascending: false })
      .order('created_at', { ascending: false });

    if (clienteId) {
      query = query.eq('cliente_id', clienteId);
    }

    const { data, error } = await query;
    if (error) {
      return { ok: false, error: extractSupabaseError(error) };
    }

    return { ok: true, data: (data || []) as FinanceiroRecebimento[] };
  } catch (err: any) {
    return {
      ok: false,
      error: extractSupabaseError(err, 'Erro ao consultar recebimentos de fiado'),
    };
  }
}

export async function fetchFinanceiroResultadoEntregas(options?: {
  pedidoIds?: string[];
  limit?: number;
}): Promise<FinanceApiResult<FinanceiroResultadoEntrega[]>> {
  try {
    let query = supabase
      .from('financeiro_resultado_entregas')
      .select('*')
      .order('data_entrega', { ascending: false })
      .order('created_at', { ascending: false });

    if (options?.pedidoIds && options.pedidoIds.length > 0) {
      query = query.in('pedido_id', options.pedidoIds);
    }
    if (options?.limit && options.limit > 0) {
      query = query.limit(options.limit);
    }

    const { data, error } = await query;
    if (error) {
      return { ok: false, error: extractSupabaseError(error) };
    }

    return { ok: true, data: (data || []) as FinanceiroResultadoEntrega[] };
  } catch (err: any) {
    return {
      ok: false,
      error: extractSupabaseError(err, 'Erro ao consultar resultado das entregas'),
    };
  }
}

export async function fetchPedidoFinanceiroInfo(pedidoId: string): Promise<
  FinanceApiResult<{
    resultado: FinanceiroResultadoEntrega | null;
    lancamentos: FinanceiroExtratoItem[];
  }>
> {
  try {
    const [resEntrega, resExtrato] = await Promise.all([
      supabase
        .from('financeiro_resultado_entregas')
        .select('*')
        .eq('pedido_id', pedidoId)
        .maybeSingle(),
      supabase
        .from('financeiro_extrato')
        .select('*')
        .eq('pedido_id', pedidoId)
        .order('created_at', { ascending: false }),
    ]);

    if (resEntrega.error) {
      return { ok: false, error: extractSupabaseError(resEntrega.error) };
    }
    if (resExtrato.error) {
      return { ok: false, error: extractSupabaseError(resExtrato.error) };
    }

    return {
      ok: true,
      data: {
        resultado: (resEntrega.data as FinanceiroResultadoEntrega | null) || null,
        lancamentos: (resExtrato.data || []) as FinanceiroExtratoItem[],
      },
    };
  } catch (err: any) {
    return {
      ok: false,
      error: extractSupabaseError(err, 'Erro ao carregar dados financeiros do pedido'),
    };
  }
}

export async function lancarDespesaRPC(params: {
  conta: FinancialAccount;
  categoria: string;
  descricao: string;
  valor: number;
  data: string;
  pedidoId?: string | null;
  idempotencyKey: string;
}): Promise<FinanceApiResult<any>> {
  try {
    const { data, error } = await supabase.rpc('financeiro_lancar_despesa', {
      p_conta: params.conta,
      p_categoria: params.categoria,
      p_descricao: params.descricao,
      p_valor: params.valor,
      p_data: params.data,
      p_pedido_id: params.pedidoId ?? null,
      p_idempotency_key: params.idempotencyKey,
    });

    if (error) {
      return { ok: false, error: extractSupabaseError(error) };
    }
    return { ok: true, data };
  } catch (err: any) {
    return {
      ok: false,
      error: extractSupabaseError(err, 'Erro ao lançar despesa via RPC'),
    };
  }
}

export async function lancarEntradaRPC(params: {
  conta: FinancialAccount;
  categoria: string;
  descricao: string;
  valor: number;
  data: string;
  observacao?: string | null;
  idempotencyKey: string;
}): Promise<FinanceApiResult<any>> {
  try {
    const { data, error } = await supabase.rpc('financeiro_lancar_entrada', {
      p_conta: params.conta,
      p_categoria: params.categoria,
      p_descricao: params.descricao,
      p_valor: params.valor,
      p_data: params.data,
      p_observacao: params.observacao ?? null,
      p_idempotency_key: params.idempotencyKey,
    });

    if (error) {
      return { ok: false, error: extractSupabaseError(error) };
    }
    return { ok: true, data };
  } catch (err: any) {
    return {
      ok: false,
      error: extractSupabaseError(err, 'Erro ao lançar entrada via RPC'),
    };
  }
}

export async function registrarPedidoFinanceiroRPC(
  pedidoId: string
): Promise<FinanceApiResult<any>> {
  try {
    const { data, error } = await supabase.rpc('financeiro_registrar_pedido', {
      p_pedido_id: pedidoId,
    });

    if (error) {
      return { ok: false, error: extractSupabaseError(error) };
    }
    return { ok: true, data };
  } catch (err: any) {
    return {
      ok: false,
      error: extractSupabaseError(err, 'Erro ao registrar pedido no financeiro'),
    };
  }
}

export async function estornarPedidoFinanceiroRPC(
  pedidoId: string,
  motivo = 'Cancelamento ou alteração de pedido'
): Promise<FinanceApiResult<any>> {
  try {
    const { data, error } = await supabase.rpc('financeiro_estornar_pedido', {
      p_pedido_id: pedidoId,
      p_motivo: motivo,
    });

    if (error) {
      return { ok: false, error: extractSupabaseError(error) };
    }
    return { ok: true, data };
  } catch (err: any) {
    return {
      ok: false,
      error: extractSupabaseError(err, 'Erro ao estornar pedido no financeiro'),
    };
  }
}

export async function receberFiadoRPC(params: {
  clienteId: string;
  valor: number;
  data: string;
  observacao?: string | null;
}): Promise<FinanceApiResult<any>> {
  try {
    const { data, error } = await supabase.rpc('financeiro_receber_fiado', {
      p_cliente_id: params.clienteId,
      p_valor: params.valor,
      p_data: params.data,
      p_observacao: params.observacao?.trim() || null,
    });

    if (error) {
      return { ok: false, error: extractSupabaseError(error) };
    }
    return { ok: true, data };
  } catch (err: any) {
    return {
      ok: false,
      error: extractSupabaseError(err, 'Erro ao receber pagamento de fiado'),
    };
  }
}

export async function estornarLancamentoRPC(
  lancamentoId: string,
  motivo: string
): Promise<FinanceApiResult<any>> {
  try {
    const { data, error } = await supabase.rpc('financeiro_estornar_lancamento', {
      p_lancamento_id: lancamentoId,
      p_motivo: motivo,
    });

    if (error) {
      return { ok: false, error: extractSupabaseError(error) };
    }
    return { ok: true, data };
  } catch (err: any) {
    return {
      ok: false,
      error: extractSupabaseError(err, 'Erro ao estornar lançamento financeiro'),
    };
  }
}

export async function classificarLancamentoRPC(
  lancamentoId: string,
  conta: FinancialAccount
): Promise<FinanceApiResult<any>> {
  try {
    const { data, error } = await supabase.rpc('financeiro_classificar_lancamento', {
      p_lancamento_id: lancamentoId,
      p_conta: conta,
    });

    if (error) {
      return { ok: false, error: extractSupabaseError(error) };
    }
    return { ok: true, data };
  } catch (err: any) {
    return {
      ok: false,
      error: extractSupabaseError(err, 'Erro ao classificar lançamento antigo'),
    };
  }
}
