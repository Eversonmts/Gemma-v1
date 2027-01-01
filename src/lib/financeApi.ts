import { supabase } from './supabase';
import { getActiveEmpresaId } from './empresaTenant';
import { extractLocalISODate, formatBRL, getHojeLocalISO } from './format';
import { recordAuditLog } from './auditLog';
import {
  buildOrderPaymentIdempotencyKey,
  calcSaldoPendente,
  EditablePaymentMethod,
  EditablePaymentStatus,
  roundMoney2,
} from './orderPaymentHelpers';
import {
  Cliente,
  DeliveryOwnerType,
  FinancialAccount,
  FinanceiroExtratoItem,
  FinanceiroExtratoRow,
  FinanceiroResultadoEntrega,
  FinanceiroSaldoFiado,
  FinanceiroSaldos,
  FinanceiroValorEstoque,
  MovementType,
  OrderCompletionMode,
  PaymentMethod,
  PaymentStatus,
  Pedido,
  RevendaPagamento,
  UsuarioEquipe,
} from '../types/gema';
import { extractSupabaseError, SupabaseErrorState } from '../components/SupabaseErrorAlert';

export interface FinanceApiResult<T> {
  ok: boolean;
  data?: T;
  error?: SupabaseErrorState;
}

export interface ResumoFiadoRow {
  saldo_devedor: number;
  cliente_id?: string | null;
  cliente_nome?: string | null;
  telefone?: string | null;
  cliente_telefone?: string | null;
  pedido_id?: string | null;
  id?: string | null;
  valor_total?: number | null;
  total_pago?: number | null;
  data_pedido?: string | null;
  data_entrega?: string | null;
  created_at?: string | null;
  data_vencimento_fiado?: string | null;
  obs_cobranca_fiado?: string | null;
  situacao_vencimento?: string | null;
  status_pagamento?: string | null;
  [key: string]: unknown;
}

export interface ResumoFiadoResult {
  total_a_receber: number;
  qtd_em_aberto: number;
  qtd_clientes: number;
  rows: ResumoFiadoRow[];
  source: 'vw_resumo_fiado' | 'fallback';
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

export const EMPTY_FINANCEIRO_VALOR_ESTOQUE: FinanceiroValorEstoque = {
  valor_total_venda: 0,
  total_unidades_estoque: 0,
};

const inFlightOrderCompletions = new Set<string>();

export function roundMoney(value: number): number {
  return Number((Number(value) || 0).toFixed(2));
}

export function generateIdempotencyKey(prefix: string): string {
  const uid =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
  return `${prefix}:${uid}`;
}

export async function checkFinanceiroPodeOperar(
  currentUser?: UsuarioEquipe | null
): Promise<FinanceApiResult<boolean>> {
  try {
    if (currentUser) {
      const allowed =
        currentUser.ativo === true &&
        (currentUser.perfil === 'admin' ||
          (Boolean(currentUser.lancar_despesas) &&
            currentUser.perfil !== 'vendedor' &&
            currentUser.perfil !== 'entregador'));
      return { ok: true, data: allowed };
    }

    const { data: sessionData, error: sessionErr } = await supabase.auth.getSession();
    const authUserId = sessionData?.session?.user?.id;
    if (sessionErr || !authUserId) {
      return { ok: true, data: false };
    }

    const { data, error } = await supabase
      .from('usuarios_equipe')
      .select('id, perfil, ativo, lancar_despesas')
      .eq('auth_user_id', authUserId)
      .order('ativo', { ascending: false })
      .limit(1)
      .maybeSingle();

    if (error) {
      return { ok: false, error: extractSupabaseError(error) };
    }

    if (!data || data.ativo !== true) {
      return { ok: true, data: false };
    }

    const allowed =
      data.perfil === 'admin' ||
      (Boolean(data.lancar_despesas) &&
        data.perfil !== 'vendedor' &&
        data.perfil !== 'entregador');

    return { ok: true, data: allowed };
  } catch (err: any) {
    return {
      ok: false,
      error: extractSupabaseError(err, 'Erro ao validar permissão financeira'),
    };
  }
}

export function computeFinanceiroSaldos(
  extratoRows: Array<
    Pick<
      FinanceiroExtratoRow,
      'id' | 'tipo' | 'conta_financeira' | 'descricao' | 'valor' | 'estornado_de_id'
    >
  >,
  revendaClients: Array<{ saldo_devedor?: number | null }>
): FinanceiroSaldos {
  const byId = new Map(extratoRows.map((row) => [row.id, row]));

  let receitasMerc = 0;
  let despesasMerc = 0;
  let receitasEnt = 0;
  let despesasEnt = 0;
  let totalPendente = 0;
  let qtdPendente = 0;

  for (const row of extratoRows) {
    const val = Math.max(0, Number(row.valor) || 0);
    const conta = row.conta_financeira || null;

    const isReversalOfExpense = (() => {
      if (row.tipo !== 'estorno') return false;
      const orig = row.estornado_de_id ? byId.get(row.estornado_de_id) : undefined;
      if (orig) return orig.tipo === 'saida';
      const desc = (row.descricao || '').toLowerCase();
      return desc.includes('custo') || desc.includes('despesa');
    })();

    if (!conta) {
      qtdPendente += 1;
      if (row.tipo === 'entrada') {
        totalPendente = roundMoney(totalPendente + val);
      } else if (row.tipo === 'saida') {
        totalPendente = roundMoney(totalPendente - val);
      } else if (row.tipo === 'estorno') {
        totalPendente = roundMoney(
          isReversalOfExpense ? totalPendente + val : totalPendente - val
        );
      }
      continue;
    }

    if (conta === 'mercadorias') {
      if (row.tipo === 'entrada') {
        receitasMerc = roundMoney(receitasMerc + val);
      } else if (row.tipo === 'saida') {
        despesasMerc = roundMoney(despesasMerc + val);
      } else if (row.tipo === 'estorno') {
        if (isReversalOfExpense) {
          despesasMerc = roundMoney(despesasMerc - val);
        } else {
          receitasMerc = roundMoney(receitasMerc - val);
        }
      }
    } else if (conta === 'entregas') {
      if (row.tipo === 'entrada') {
        receitasEnt = roundMoney(receitasEnt + val);
      } else if (row.tipo === 'saida') {
        despesasEnt = roundMoney(despesasEnt + val);
      } else if (row.tipo === 'estorno') {
        if (isReversalOfExpense) {
          despesasEnt = roundMoney(despesasEnt - val);
        } else {
          receitasEnt = roundMoney(receitasEnt - val);
        }
      }
    }
  }

  const saldoMerc = roundMoney(receitasMerc - despesasMerc);
  const saldoEnt = roundMoney(receitasEnt - despesasEnt);
  const totalAReceber = roundMoney(
    revendaClients.reduce((sum, c) => sum + Math.max(0, Number(c.saldo_devedor) || 0), 0)
  );

  return {
    receitas_mercadorias: receitasMerc,
    despesas_mercadorias: despesasMerc,
    saldo_mercadorias: saldoMerc,
    receitas_entregas: receitasEnt,
    despesas_entregas: despesasEnt,
    saldo_entregas: saldoEnt,
    resultado_total: roundMoney(saldoMerc + saldoEnt),
    total_a_receber: totalAReceber,
    total_pendente_classificacao: totalPendente,
    qtd_pendente_classificacao: qtdPendente,
  };
}

export async function fetchFinanceiroValorEstoque(
  empresaIdOverride?: string | null
): Promise<FinanceApiResult<FinanceiroValorEstoque>> {
  try {
    const activeEmpresaId = empresaIdOverride || getActiveEmpresaId();
    if (!activeEmpresaId) {
      return { ok: true, data: EMPTY_FINANCEIRO_VALOR_ESTOQUE };
    }

    // Regra global multi-tenant: NUNCA usar a view global `financeiro_valor_estoque`
    // sem garantia de escopo por empresa. Calcula direto de `produtos` filtrado por
    // `empresa_id` e considerando APENAS produtos raiz ativos (ignora kits/derivados).
    const { data: prodsData, error: prodsErr } = await supabase
      .from('produtos')
      .select('id, preco_venda, estoque_atual, tipo_produto, produto_raiz_id, ativo')
      .eq('empresa_id', activeEmpresaId);

    if (prodsErr) {
      return { ok: false, error: extractSupabaseError(prodsErr) };
    }

    let valorTotalVenda = 0;
    let totalUnidades = 0;
    for (const p of (prodsData || []) as Array<{
      id?: string;
      preco_venda?: number | null;
      estoque_atual?: number | null;
      tipo_produto?: string | null;
      produto_raiz_id?: string | null;
      ativo?: boolean | null;
    }>) {
      if (p.ativo === false) continue;
      const tipo = String(p.tipo_produto || '').trim().toLowerCase();
      const hasRootRef =
        p.produto_raiz_id !== null &&
        p.produto_raiz_id !== undefined &&
        String(p.produto_raiz_id).trim() !== '';
      // Ignora completamente kits e produtos derivados (estoque virtual)
      if (tipo === 'kit' || hasRootRef) continue;
      // Somente produtos raiz: tipo_produto === 'raiz' ou produto_raiz_id == null
      if (tipo !== 'raiz' && hasRootRef) continue;

      const units = Math.max(0, Number(p.estoque_atual) || 0);
      const price = Math.max(0, Number(p.preco_venda) || 0);
      totalUnidades += units;
      valorTotalVenda = roundMoney(valorTotalVenda + units * price);
    }

    return {
      ok: true,
      data: {
        valor_total_venda: valorTotalVenda,
        total_unidades_estoque: Math.round(totalUnidades),
      },
    };
  } catch (err: any) {
    return {
      ok: false,
      error: extractSupabaseError(err, 'Erro ao consultar valor do estoque'),
    };
  }
}

export async function fetchResumoFiado(
  empresaIdOverride?: string | null
): Promise<FinanceApiResult<ResumoFiadoResult>> {
  try {
    const activeEmpresaId = empresaIdOverride || getActiveEmpresaId();
    if (!activeEmpresaId) {
      return {
        ok: true,
        data: {
          total_a_receber: 0,
          qtd_em_aberto: 0,
          qtd_clientes: 0,
          rows: [],
          source: 'vw_resumo_fiado',
        },
      };
    }

    const { data, error } = await supabase
      .from('vw_resumo_fiado')
      .select('*')
      .eq('empresa_id', activeEmpresaId)
      .gt('saldo_devedor', 0);

    if (!error && Array.isArray(data)) {
      const rows = (data as ResumoFiadoRow[]).filter(
        (r) => (Number(r.saldo_devedor) || 0) > 0
      );
      const totalAReceber = roundMoney(
        rows.reduce((sum, r) => sum + Math.max(0, Number(r.saldo_devedor) || 0), 0)
      );
      const clientSet = new Set<string>();
      for (const r of rows) {
        if (r.cliente_id) clientSet.add(String(r.cliente_id));
      }
      return {
        ok: true,
        data: {
          total_a_receber: totalAReceber,
          qtd_em_aberto: rows.length,
          qtd_clientes: clientSet.size || rows.length,
          rows,
          source: 'vw_resumo_fiado',
        },
      };
    }

    // Fallback caso vw_resumo_fiado não esteja acessível pelo perfil atual
    if (error) {
      console.error('[FinanceApi] Erro em vw_resumo_fiado:', error);
    }
    let fiadoViewQuery = supabase.from('financeiro_saldos_fiado').select('saldo_aberto');
    let clientesQuery = supabase
      .from('clientes')
      .select('saldo_devedor')
      .eq('tipo_cliente', 'revenda');
    if (activeEmpresaId) {
      fiadoViewQuery = fiadoViewQuery.eq('empresa_id', activeEmpresaId);
      clientesQuery = clientesQuery.eq('empresa_id', activeEmpresaId);
    }
    const [fiadoViewRes, clientesRes] = await Promise.all([
      fiadoViewQuery,
      clientesQuery,
    ]);

    if (!fiadoViewRes.error && Array.isArray(fiadoViewRes.data)) {
      const openRows = (
        fiadoViewRes.data as Array<{ saldo_aberto?: number | null }>
      ).filter((r) => (Number(r.saldo_aberto) || 0) > 0);
      const totalAReceber = roundMoney(
        openRows.reduce(
          (sum, r) => sum + Math.max(0, Number(r.saldo_aberto) || 0),
          0
        )
      );
      return {
        ok: true,
        data: {
          total_a_receber: totalAReceber,
          qtd_em_aberto: openRows.length,
          qtd_clientes: openRows.length,
          rows: openRows.map((r) => ({ saldo_devedor: Number(r.saldo_aberto) || 0 })),
          source: 'fallback',
        },
      };
    }

    if (clientesRes.error) {
      return { ok: false, error: extractSupabaseError(clientesRes.error) };
    }

    const openClients = (
      (clientesRes.data || []) as Array<{ saldo_devedor?: number | null }>
    ).filter((c) => (Number(c.saldo_devedor) || 0) > 0);
    const totalAReceber = roundMoney(
      openClients.reduce(
        (sum, c) => sum + Math.max(0, Number(c.saldo_devedor) || 0),
        0
      )
    );
    return {
      ok: true,
      data: {
        total_a_receber: totalAReceber,
        qtd_em_aberto: openClients.length,
        qtd_clientes: openClients.length,
        rows: openClients.map((c) => ({
          saldo_devedor: Number(c.saldo_devedor) || 0,
        })),
        source: 'fallback',
      },
    };
  } catch (err: any) {
    return {
      ok: false,
      error: extractSupabaseError(err, 'Erro ao consultar resumo de fiado'),
    };
  }
}

export async function fetchVwResumoFiadoAll(
  empresaIdOverride?: string | null
): Promise<FinanceApiResult<ResumoFiadoRow[]>> {
  try {
    const activeEmpresaId = empresaIdOverride || getActiveEmpresaId();
    if (!activeEmpresaId) {
      return { ok: true, data: [] };
    }
    const vwQuery = supabase
      .from('vw_resumo_fiado')
      .select('*')
      .eq('empresa_id', activeEmpresaId);
    const clientsQuery = supabase
      .from('clientes')
      .select('id, nome, telefone')
      .eq('empresa_id', activeEmpresaId);
    const [vwRes, clientsRes] = await Promise.all([vwQuery, clientsQuery]);

    if (vwRes.error) {
      console.error('[FinanceApi] Erro em fetchVwResumoFiadoAll (vw_resumo_fiado):', vwRes.error);
      return { ok: false, error: extractSupabaseError(vwRes.error) };
    }
    if (clientsRes.error) {
      console.error('[FinanceApi] Erro em fetchVwResumoFiadoAll (clientes):', clientsRes.error);
    }

    const clientMap = new Map<string, { nome: string; telefone: string | null }>();
    if (!clientsRes.error && Array.isArray(clientsRes.data)) {
      for (const c of clientsRes.data as Array<{
        id: string;
        nome: string;
        telefone?: string | null;
      }>) {
        clientMap.set(c.id, { nome: c.nome, telefone: c.telefone ?? null });
      }
    }

    const rawRows = (vwRes.data || []) as ResumoFiadoRow[];
    const today = getHojeLocalISO();

    const enriched = rawRows.map((row) => {
      const cliId = row.cliente_id ? String(row.cliente_id) : null;
      const cliInfo = cliId ? clientMap.get(cliId) : undefined;
      const saldoDevedor = roundMoney(Math.max(0, Number(row.saldo_devedor) || 0));
      const dueDate = extractLocalISODate(
        typeof row.data_vencimento_fiado === 'string' ? row.data_vencimento_fiado : null
      );

      let situacao =
        typeof row.situacao_vencimento === 'string' && row.situacao_vencimento.trim()
          ? row.situacao_vencimento.trim().toLowerCase()
          : '';

      if (!situacao) {
        if (saldoDevedor <= 0.009) {
          situacao = 'quitado';
        } else if (!dueDate) {
          situacao = 'sem_data';
        } else if (dueDate < today) {
          situacao = 'vencido';
        } else if (dueDate === today) {
          situacao = 'vence_hoje';
        } else {
          situacao = 'no_prazo';
        }
      } else if (saldoDevedor <= 0.009 && situacao !== 'quitado') {
        situacao = 'quitado';
      }

      const rawPhone =
        (typeof row.telefone === 'string' && row.telefone.trim()
          ? row.telefone
          : null) ||
        (typeof row.cliente_telefone === 'string' && row.cliente_telefone.trim()
          ? row.cliente_telefone
          : null) ||
        cliInfo?.telefone ||
        null;

      const rawName =
        (typeof row.cliente_nome === 'string' && row.cliente_nome.trim()
          ? row.cliente_nome
          : null) ||
        cliInfo?.nome ||
        'Cliente';

      return {
        ...row,
        cliente_id: cliId,
        cliente_nome: rawName,
        telefone: rawPhone,
        pedido_id: row.pedido_id ? String(row.pedido_id) : row.id ? String(row.id) : null,
        valor_total: roundMoney(Math.max(0, Number(row.valor_total) || 0)),
        total_pago: roundMoney(Math.max(0, Number(row.total_pago) || 0)),
        saldo_devedor: saldoDevedor,
        data_vencimento_fiado: dueDate || null,
        obs_cobranca_fiado:
          typeof row.obs_cobranca_fiado === 'string' && row.obs_cobranca_fiado.trim()
            ? row.obs_cobranca_fiado.trim()
            : null,
        situacao_vencimento: situacao,
      };
    });

    return { ok: true, data: enriched };
  } catch (err: any) {
    return {
      ok: false,
      error: extractSupabaseError(err, 'Erro ao consultar vw_resumo_fiado'),
    };
  }
}

export async function updateFiadoDueDateAndNote(params: {
  pedidoIds: string[];
  dataVencimentoFiado: string | null;
  obsCobrancaFiado: string | null;
}): Promise<FinanceApiResult<null>> {
  const cleanIds = params.pedidoIds.filter(Boolean);
  if (cleanIds.length === 0) {
    return {
      ok: false,
      error: { message: 'Nenhum pedido selecionado para atualizar o prazo.', details: null },
    };
  }

  const cleanDate = params.dataVencimentoFiado
    ? extractLocalISODate(params.dataVencimentoFiado) || null
    : null;
  const cleanObs = params.obsCobrancaFiado?.trim() || null;

  try {
    const activeEmpresaId = getActiveEmpresaId();
    let updQuery = supabase
      .from('pedidos')
      .update({
        data_vencimento_fiado: cleanDate,
        obs_cobranca_fiado: cleanObs,
      })
      .in('id', cleanIds);
    if (activeEmpresaId) {
      updQuery = updQuery.eq('empresa_id', activeEmpresaId);
    }
    const { error } = await updQuery;

    if (error) {
      return { ok: false, error: extractSupabaseError(error) };
    }

    return { ok: true, data: null };
  } catch (err: any) {
    return {
      ok: false,
      error: extractSupabaseError(err, 'Erro ao atualizar prazo de cobrança do fiado'),
    };
  }
}

export async function fetchFinanceiroSaldos(
  empresaIdOverride?: string | null
): Promise<FinanceApiResult<FinanceiroSaldos>> {
  try {
    const activeEmpresaId = empresaIdOverride || getActiveEmpresaId();
    if (!activeEmpresaId) {
      return { ok: true, data: EMPTY_FINANCEIRO_SALDOS };
    }

    const [resumoFiadoRes, extratoRes, clientesRes] = await Promise.all([
      fetchResumoFiado(activeEmpresaId),
      supabase
        .from('financeiro_extrato')
        .select('id, pedido_id, tipo, conta_financeira, descricao, valor, estornado_de_id')
        .eq('empresa_id', activeEmpresaId),
      supabase
        .from('clientes')
        .select('saldo_devedor')
        .eq('tipo_cliente', 'revenda')
        .eq('empresa_id', activeEmpresaId),
    ]);

    if (extratoRes.error) {
      console.error('[FinanceApi] Erro em financeiro_extrato:', extratoRes.error);
      return { ok: false, error: extractSupabaseError(extratoRes.error) };
    }
    if (clientesRes.error) {
      console.error('[FinanceApi] Erro em clientes (revenda):', clientesRes.error);
      return { ok: false, error: extractSupabaseError(clientesRes.error) };
    }

    const rawExtratoRows = (extratoRes.data || []) as Array<
      FinanceiroExtratoRow & { pedido_id?: string | null }
    >;

    // Valida status real dos pedidos vinculados (mesmo empresa_id) para garantir que
    // "Recebido Real" some apenas pedidos/lançamentos efetivamente pagos/entregues
    // (nunca misturando pendente, remarcar, analise ou cancelado).
    const linkedPedidoIds = Array.from(
      new Set(
        rawExtratoRows
          .map((r) => (r.pedido_id ? String(r.pedido_id) : ''))
          .filter(Boolean)
      )
    );
    const pedidoMetaMap = new Map<
      string,
      { status: string; statusPagamento: string }
    >();
    if (linkedPedidoIds.length > 0) {
      const { data: pedRows, error: pedErr } = await supabase
        .from('pedidos')
        .select('id, status, status_pagamento')
        .eq('empresa_id', activeEmpresaId)
        .in('id', linkedPedidoIds);

      if (!pedErr && Array.isArray(pedRows)) {
        for (const p of pedRows as Array<{
          id: string;
          status?: string | null;
          status_pagamento?: string | null;
        }>) {
          pedidoMetaMap.set(String(p.id), {
            status: String(p.status || '').trim().toLowerCase(),
            statusPagamento: String(p.status_pagamento || '').trim().toLowerCase(),
          });
        }
      }
    }

    const filteredExtratoRows = rawExtratoRows.filter((row) => {
      if (!row.pedido_id) return true;
      const meta = pedidoMetaMap.get(String(row.pedido_id));
      if (!meta) return true;
      if (
        meta.status === 'pendente' ||
        meta.status === 'remarcar' ||
        meta.status === 'em_analise' ||
        meta.status === 'analise' ||
        meta.status === 'cancelado'
      ) {
        return false;
      }
      if (
        row.tipo === 'entrada' &&
        (meta.statusPagamento === 'pendente' ||
          meta.statusPagamento === 'fiado' ||
          meta.statusPagamento === 'estornado' ||
          meta.statusPagamento === 'cancelado')
      ) {
        return false;
      }
      return true;
    });

    const computed = computeFinanceiroSaldos(
      filteredExtratoRows,
      (clientesRes.data || []) as Array<{ saldo_devedor?: number | null }>
    );

    const totalAReceber =
      resumoFiadoRes.ok && resumoFiadoRes.data
        ? resumoFiadoRes.data.total_a_receber
        : computed.total_a_receber;

    return {
      ok: true,
      data: {
        ...computed,
        resultado_total: roundMoney(
          computed.saldo_mercadorias + computed.saldo_entregas
        ),
        total_a_receber: totalAReceber,
      },
    };
  } catch (err: any) {
    return {
      ok: false,
      error: extractSupabaseError(err, 'Erro ao calcular saldos financeiros'),
    };
  }
}

export async function fetchFinanceiroExtrato(options?: {
  pedidoId?: string;
  limit?: number;
  empresaId?: string | null;
}): Promise<FinanceApiResult<FinanceiroExtratoItem[]>> {
  try {
    const activeEmpresaId = options?.empresaId || getActiveEmpresaId();
    if (!activeEmpresaId) {
      return { ok: true, data: [] };
    }

    let query = supabase
      .from('financeiro_extrato')
      .select('*')
      .eq('empresa_id', activeEmpresaId)
      .order('data_movimentacao', { ascending: false })
      .order('created_at', { ascending: false });

    if (options?.pedidoId) {
      query = query.eq('pedido_id', options.pedidoId);
    }
    if (options?.limit && options.limit > 0) {
      query = query.limit(options.limit);
    }

    const [extratoRes, estornosRes] = await Promise.all([
      query,
      supabase
        .from('financeiro_extrato')
        .select('estornado_de_id')
        .eq('empresa_id', activeEmpresaId)
        .eq('tipo', 'estorno')
        .not('estornado_de_id', 'is', null),
    ]);

    if (extratoRes.error) {
      return { ok: false, error: extractSupabaseError(extratoRes.error) };
    }

    const rows = (extratoRes.data || []) as FinanceiroExtratoRow[];
    const reversedIds = new Set<string>();
    for (const r of rows) {
      if (r.estornado_de_id) reversedIds.add(r.estornado_de_id);
    }
    if (!estornosRes.error && estornosRes.data) {
      for (const e of estornosRes.data as Array<{ estornado_de_id?: string | null }>) {
        if (e.estornado_de_id) reversedIds.add(e.estornado_de_id);
      }
    }

    const userIds = Array.from(
      new Set(rows.map((r) => r.usuario_id).filter((id): id is string => Boolean(id)))
    );
    const pedidoIds = Array.from(
      new Set(rows.map((r) => r.pedido_id).filter((id): id is string => Boolean(id)))
    );

    const [usersRes, pedidosRes] = await Promise.all([
      userIds.length > 0
        ? supabase
            .from('usuarios_equipe')
            .select('id, nome')
            .eq('empresa_id', activeEmpresaId)
            .in('id', userIds)
        : Promise.resolve({ data: [], error: null }),
      pedidoIds.length > 0
        ? supabase
            .from('vw_pedidos_completos')
            .select('id, cliente_nome, data_entrega')
            .eq('empresa_id', activeEmpresaId)
            .in('id', pedidoIds)
            .then(async (res) =>
              res.error
                ? supabase
                    .from('pedidos')
                    .select('id, cliente_nome, data_entrega')
                    .eq('empresa_id', activeEmpresaId)
                    .in('id', pedidoIds)
                : res
            )
        : Promise.resolve({ data: [], error: null }),
    ]);

    const userMap = new Map<string, string>();
    if (!usersRes.error && usersRes.data) {
      for (const u of usersRes.data as Array<{ id: string; nome: string }>) {
        if (u.id && u.nome) userMap.set(u.id, u.nome);
      }
    }

    const pedidoMap = new Map<
      string,
      { cliente_nome: string; data_entrega: string | null }
    >();
    if (!pedidosRes.error && pedidosRes.data) {
      for (const p of pedidosRes.data as Array<{
        id: string;
        cliente_nome: string;
        data_entrega: string | null;
      }>) {
        if (p.id) {
          pedidoMap.set(p.id, {
            cliente_nome: p.cliente_nome,
            data_entrega: p.data_entrega ?? null,
          });
        }
      }
    }

    const enriched: FinanceiroExtratoItem[] = rows.map((row) => {
      const ped = row.pedido_id ? pedidoMap.get(row.pedido_id) : undefined;
      return {
        ...row,
        usuario_nome: row.usuario_id ? userMap.get(row.usuario_id) ?? null : null,
        pedido_cliente_nome: ped?.cliente_nome ?? null,
        pedido_data_entrega: ped?.data_entrega ?? null,
        eh_estorno: row.tipo === 'estorno' || Boolean(row.estornado_de_id),
        ja_estornado: reversedIds.has(row.id),
      };
    });

    return { ok: true, data: enriched };
  } catch (err: any) {
    return {
      ok: false,
      error: extractSupabaseError(err, 'Erro ao consultar extrato financeiro'),
    };
  }
}

export function buildResellerFiadoSummary(
  client: Pick<
    Cliente,
    'id' | 'nome' | 'telefone' | 'data_ultima_entrega' | 'saldo_devedor'
  >,
  ledgerRows: RevendaPagamento[],
  fiadoOrders: Array<Pick<Pedido, 'id' | 'status' | 'valor_produtos' | 'taxa_entrega' | 'valor_total'>>
): FinanceiroSaldoFiado {
  const saldoAberto = roundMoney(Math.max(0, Number(client.saldo_devedor) || 0));

  const totalEntregasFiado = roundMoney(
    ledgerRows
      .filter((r) => r.tipo_lancamento === 'entrega_fiado')
      .reduce((sum, r) => sum + (Number(r.valor) || 0), 0)
  );
  const totalPagamentos = roundMoney(
    ledgerRows
      .filter((r) => r.tipo_lancamento === 'pagamento')
      .reduce((sum, r) => sum + (Number(r.valor) || 0), 0)
  );

  const activeFiadoOrders = fiadoOrders.filter((o) => o.status !== 'cancelado');
  const ordersValorProdutos = roundMoney(
    activeFiadoOrders.reduce((s, o) => s + Math.max(0, Number(o.valor_produtos) || 0), 0)
  );
  const ordersTaxaEntrega = roundMoney(
    activeFiadoOrders.reduce((s, o) => s + Math.max(0, Number(o.taxa_entrega) || 0), 0)
  );
  const ordersSum = roundMoney(ordersValorProdutos + ordersTaxaEntrega);

  const valorOriginal =
    totalEntregasFiado > 0
      ? totalEntregasFiado
      : roundMoney(Math.max(saldoAberto + totalPagamentos, ordersSum));

  let mercadoriasAberto = saldoAberto;
  let entregasAberto = 0;

  if (saldoAberto > 0 && ordersSum > 0 && ordersTaxaEntrega > 0) {
    entregasAberto = roundMoney(saldoAberto * (ordersTaxaEntrega / ordersSum));
    mercadoriasAberto = roundMoney(Math.max(0, saldoAberto - entregasAberto));
  }

  return {
    cliente_id: client.id,
    cliente_nome: client.nome,
    telefone: client.telefone ?? null,
    data_ultima_entrega: client.data_ultima_entrega ?? null,
    valor_original: valorOriginal,
    valor_pago: totalPagamentos,
    saldo_aberto: saldoAberto,
    mercadorias_aberto: mercadoriasAberto,
    entregas_aberto: entregasAberto,
  };
}

export async function fetchFinanceiroSaldosFiado(
  empresaIdOverride?: string | null
): Promise<FinanceApiResult<FinanceiroSaldoFiado[]>> {
  try {
    const activeEmpresaId = empresaIdOverride || getActiveEmpresaId();
    if (!activeEmpresaId) {
      return { ok: true, data: [] };
    }

    const [clientsRes, ledgerRes, ordersRes] = await Promise.all([
      supabase
        .from('clientes')
        .select('id, nome, telefone, data_ultima_entrega, saldo_devedor')
        .eq('empresa_id', activeEmpresaId)
        .eq('tipo_cliente', 'revenda')
        .order('saldo_devedor', { ascending: false }),
      supabase
        .from('revenda_pagamentos')
        .select('id, created_at, cliente_id, pedido_id, tipo_lancamento, valor, data_pagamento, observacoes')
        .eq('empresa_id', activeEmpresaId),
      supabase
        .from('vw_pedidos_completos')
        .select('id, cliente_id, status, status_pagamento, forma_pagamento, valor_produtos, taxa_entrega, valor_total')
        .eq('empresa_id', activeEmpresaId)
        .neq('status', 'cancelado')
        .then(async (res) =>
          res.error
            ? supabase
                .from('pedidos')
                .select('id, cliente_id, status, status_pagamento, forma_pagamento, valor_produtos, taxa_entrega, valor_total')
                .eq('empresa_id', activeEmpresaId)
                .neq('status', 'cancelado')
            : res
        ),
    ]);

    if (clientsRes.error) {
      return { ok: false, error: extractSupabaseError(clientsRes.error) };
    }
    if (ledgerRes.error) {
      return { ok: false, error: extractSupabaseError(ledgerRes.error) };
    }
    if (ordersRes.error) {
      return { ok: false, error: extractSupabaseError(ordersRes.error) };
    }

    const clients = (clientsRes.data || []) as Cliente[];
    const ledger = (ledgerRes.data || []) as RevendaPagamento[];
    const orders = (ordersRes.data || []) as Pedido[];

    const ledgerByClient = new Map<string, RevendaPagamento[]>();
    for (const row of ledger) {
      if (!row.cliente_id) continue;
      const list = ledgerByClient.get(row.cliente_id) || [];
      list.push(row);
      ledgerByClient.set(row.cliente_id, list);
    }

    const fiadoOrdersByClient = new Map<string, Pedido[]>();
    for (const o of orders) {
      if (!o.cliente_id) continue;
      if (
        o.status_pagamento !== 'fiado' &&
        o.status_pagamento !== 'parcial' &&
        o.forma_pagamento !== 'fiado'
      ) {
        continue;
      }
      const list = fiadoOrdersByClient.get(o.cliente_id) || [];
      list.push(o);
      fiadoOrdersByClient.set(o.cliente_id, list);
    }

    const result = clients
      .map((c) =>
        buildResellerFiadoSummary(
          c,
          ledgerByClient.get(c.id) || [],
          fiadoOrdersByClient.get(c.id) || []
        )
      )
      .filter(
        (s) => s.saldo_aberto > 0 || s.valor_original > 0 || s.valor_pago > 0
      )
      .sort((a, b) => {
        if (b.saldo_aberto !== a.saldo_aberto) return b.saldo_aberto - a.saldo_aberto;
        return a.cliente_nome.localeCompare(b.cliente_nome, 'pt-BR');
      });

    return { ok: true, data: result };
  } catch (err: any) {
    return {
      ok: false,
      error: extractSupabaseError(err, 'Erro ao consultar saldos de fiado'),
    };
  }
}

export async function fetchFinanceiroSaldoFiadoByCliente(
  clienteId: string,
  empresaIdOverride?: string | null
): Promise<FinanceApiResult<FinanceiroSaldoFiado | null>> {
  try {
    const activeEmpresaId = empresaIdOverride || getActiveEmpresaId();
    if (!activeEmpresaId) {
      return { ok: true, data: null };
    }

    const [cliRes, ledgerRes, ordersRes] = await Promise.all([
      supabase
        .from('clientes')
        .select('id, nome, telefone, data_ultima_entrega, saldo_devedor')
        .eq('empresa_id', activeEmpresaId)
        .eq('id', clienteId)
        .limit(1)
        .maybeSingle(),
      supabase
        .from('revenda_pagamentos')
        .select('id, created_at, cliente_id, pedido_id, tipo_lancamento, valor, data_pagamento, observacoes')
        .eq('empresa_id', activeEmpresaId)
        .eq('cliente_id', clienteId)
        .order('created_at', { ascending: false }),
      supabase
        .from('vw_pedidos_completos')
        .select('id, cliente_id, status, status_pagamento, forma_pagamento, valor_produtos, taxa_entrega, valor_total, data_entrega, created_at')
        .eq('empresa_id', activeEmpresaId)
        .eq('cliente_id', clienteId)
        .neq('status', 'cancelado')
        .then(async (res) =>
          res.error
            ? supabase
                .from('pedidos')
                .select('id, cliente_id, status, status_pagamento, forma_pagamento, valor_produtos, taxa_entrega, valor_total, data_entrega, created_at')
                .eq('empresa_id', activeEmpresaId)
                .eq('cliente_id', clienteId)
                .neq('status', 'cancelado')
            : res
        ),
    ]);

    if (cliRes.error) {
      return { ok: false, error: extractSupabaseError(cliRes.error) };
    }
    if (ledgerRes.error) {
      return { ok: false, error: extractSupabaseError(ledgerRes.error) };
    }
    if (ordersRes.error) {
      return { ok: false, error: extractSupabaseError(ordersRes.error) };
    }

    if (!cliRes.data) {
      return { ok: true, data: null };
    }

    const fiadoOrders = ((ordersRes.data || []) as Pedido[]).filter(
      (o) =>
        o.status_pagamento === 'fiado' ||
        o.status_pagamento === 'parcial' ||
        o.forma_pagamento === 'fiado'
    );

    return {
      ok: true,
      data: buildResellerFiadoSummary(
        cliRes.data as Cliente,
        (ledgerRes.data || []) as RevendaPagamento[],
        fiadoOrders
      ),
    };
  } catch (err: any) {
    return {
      ok: false,
      error: extractSupabaseError(err, 'Erro ao consultar saldo de fiado do cliente'),
    };
  }
}

export async function fetchRevendaPagamentosCliente(
  clienteId: string,
  empresaIdOverride?: string | null
): Promise<FinanceApiResult<RevendaPagamento[]>> {
  try {
    const activeEmpresaId = empresaIdOverride || getActiveEmpresaId();
    if (!activeEmpresaId) {
      return { ok: true, data: [] };
    }

    const { data, error } = await supabase
      .from('revenda_pagamentos')
      .select('id, created_at, cliente_id, pedido_id, tipo_lancamento, valor, data_pagamento, observacoes')
      .eq('empresa_id', activeEmpresaId)
      .eq('cliente_id', clienteId)
      .order('created_at', { ascending: false });

    if (error) {
      return { ok: false, error: extractSupabaseError(error) };
    }
    return { ok: true, data: (data || []) as RevendaPagamento[] };
  } catch (err: any) {
    return {
      ok: false,
      error: extractSupabaseError(err, 'Erro ao consultar movimentações da carteira'),
    };
  }
}

export async function fetchPedidosFiadoCliente(
  clienteId: string,
  empresaIdOverride?: string | null
): Promise<FinanceApiResult<Pedido[]>> {
  try {
    const activeEmpresaId = empresaIdOverride || getActiveEmpresaId();
    if (!activeEmpresaId) {
      return { ok: true, data: [] };
    }

    let { data, error } = await supabase
      .from('vw_pedidos_completos')
      .select(
        'id, created_at, cliente_id, cliente_nome, status, forma_pagamento, status_pagamento, valor_produtos, taxa_entrega, valor_total, data_entrega, observacoes'
      )
      .eq('empresa_id', activeEmpresaId)
      .eq('cliente_id', clienteId)
      .neq('status', 'cancelado')
      .order('data_entrega', { ascending: false })
      .order('created_at', { ascending: false });

    if (error) {
      const fb = await supabase
        .from('pedidos')
        .select(
          'id, created_at, cliente_id, cliente_nome, status, forma_pagamento, status_pagamento, valor_produtos, taxa_entrega, valor_total, data_entrega, observacoes'
        )
        .eq('empresa_id', activeEmpresaId)
        .eq('cliente_id', clienteId)
        .neq('status', 'cancelado')
        .order('data_entrega', { ascending: false })
        .order('created_at', { ascending: false });
      data = fb.data;
      error = fb.error;
    }

    if (error) {
      return { ok: false, error: extractSupabaseError(error) };
    }

    const rows = ((data || []) as Pedido[]).filter(
      (o) =>
        o.status_pagamento === 'fiado' ||
        o.status_pagamento === 'parcial' ||
        o.forma_pagamento === 'fiado'
    );
    return { ok: true, data: rows };
  } catch (err: any) {
    return {
      ok: false,
      error: extractSupabaseError(err, 'Erro ao consultar pedidos no fiado'),
    };
  }
}

export function buildDeliveryResultForOrder(
  order: Pick<
    Pedido,
    | 'id'
    | 'created_at'
    | 'data_entrega'
    | 'cliente_id'
    | 'cliente_nome'
    | 'status'
    | 'forma_pagamento'
    | 'status_pagamento'
    | 'vendedor_id'
    | 'valor_produtos'
    | 'taxa_entrega'
  >,
  extratoRows: FinanceiroExtratoRow[]
): FinanceiroResultadoEntrega {
  const reversedIds = new Set(
    extratoRows
      .map((r) => r.estornado_de_id)
      .filter((id): id is string => Boolean(id))
  );

  const custoReal = roundMoney(
    extratoRows.reduce((sum, m) => {
      if (m.pedido_id !== order.id) return sum;
      if (m.conta_financeira !== 'entregas') return sum;
      if (m.tipo === 'saida' && !reversedIds.has(m.id)) {
        return sum + (Number(m.valor) || 0);
      }
      return sum;
    }, 0)
  );

  const taxaCobrada = roundMoney(Number(order.taxa_entrega) || 0);
  return {
    pedido_id: order.id,
    created_at: order.created_at,
    data_entrega: order.data_entrega,
    cliente_id: order.cliente_id,
    cliente_nome: order.cliente_nome,
    status: order.status,
    forma_pagamento: order.forma_pagamento,
    status_pagamento: order.status_pagamento,
    vendedor_id: order.vendedor_id,
    valor_produtos: roundMoney(Number(order.valor_produtos) || 0),
    taxa_entrega_cobrada: taxaCobrada,
    custo_real_entrega: custoReal,
    resultado_entrega: roundMoney(taxaCobrada - custoReal),
  };
}

export async function fetchFinanceiroResultadoEntregas(options?: {
  pedidoIds?: string[];
  limit?: number;
  empresaId?: string | null;
}): Promise<FinanceApiResult<FinanceiroResultadoEntrega[]>> {
  try {
    const activeEmpresaId = options?.empresaId || getActiveEmpresaId();
    if (!activeEmpresaId) {
      return { ok: true, data: [] };
    }

    const buildPedidosQuery = (source: 'vw_pedidos_completos' | 'pedidos') => {
      let q = supabase
        .from(source)
        .select(
          'id, created_at, data_entrega, cliente_id, cliente_nome, status, forma_pagamento, status_pagamento, vendedor_id, valor_produtos, taxa_entrega'
        )
        .eq('empresa_id', activeEmpresaId)
        .order('data_entrega', { ascending: false })
        .order('created_at', { ascending: false });

      if (options?.pedidoIds && options.pedidoIds.length > 0) {
        q = q.in('id', options.pedidoIds);
      }
      if (options?.limit && options.limit > 0) {
        q = q.limit(options.limit);
      }
      return q;
    };

    let extratoQuery = supabase
      .from('financeiro_extrato')
      .select('*')
      .eq('empresa_id', activeEmpresaId)
      .eq('conta_financeira', 'entregas')
      .not('pedido_id', 'is', null);

    if (options?.pedidoIds && options.pedidoIds.length > 0) {
      extratoQuery = extratoQuery.in('pedido_id', options.pedidoIds);
    }

    const [pedViewRes, extRes] = await Promise.all([
      buildPedidosQuery('vw_pedidos_completos'),
      extratoQuery,
    ]);

    const pedRes = pedViewRes.error
      ? await buildPedidosQuery('pedidos')
      : pedViewRes;

    if (pedRes.error) {
      return { ok: false, error: extractSupabaseError(pedRes.error) };
    }
    if (extRes.error) {
      return { ok: false, error: extractSupabaseError(extRes.error) };
    }

    const pedidos = (pedRes.data || []) as Pedido[];
    const extratoRows = (extRes.data || []) as FinanceiroExtratoRow[];

    const results = pedidos.map((order) =>
      buildDeliveryResultForOrder(order, extratoRows)
    );

    return { ok: true, data: results };
  } catch (err: any) {
    return {
      ok: false,
      error: extractSupabaseError(err, 'Erro ao calcular resultado das entregas'),
    };
  }
}

export async function fetchPedidoFinanceiroInfo(
  pedidoId: string,
  empresaIdOverride?: string | null
): Promise<
  FinanceApiResult<{
    resultado: FinanceiroResultadoEntrega | null;
    lancamentos: FinanceiroExtratoItem[];
  }>
> {
  try {
    const activeEmpresaId = empresaIdOverride || getActiveEmpresaId();
    if (!activeEmpresaId) {
      return { ok: true, data: { resultado: null, lancamentos: [] } };
    }

    const [pedRes, extratoRes] = await Promise.all([
      supabase
        .from('vw_pedidos_completos')
        .select(
          'id, created_at, data_entrega, cliente_id, cliente_nome, status, forma_pagamento, status_pagamento, vendedor_id, valor_produtos, taxa_entrega'
        )
        .eq('empresa_id', activeEmpresaId)
        .eq('id', pedidoId)
        .limit(1)
        .maybeSingle()
        .then(async (res) =>
          res.error
            ? supabase
                .from('pedidos')
                .select(
                  'id, created_at, data_entrega, cliente_id, cliente_nome, status, forma_pagamento, status_pagamento, vendedor_id, valor_produtos, taxa_entrega'
                )
                .eq('empresa_id', activeEmpresaId)
                .eq('id', pedidoId)
                .limit(1)
                .maybeSingle()
            : res
        ),
      fetchFinanceiroExtrato({ pedidoId, empresaId: activeEmpresaId }),
    ]);

    if (pedRes.error) {
      return { ok: false, error: extractSupabaseError(pedRes.error) };
    }
    if (!extratoRes.ok) {
      return { ok: false, error: extratoRes.error };
    }

    const lancamentos = extratoRes.data || [];
    const resultado = pedRes.data
      ? buildDeliveryResultForOrder(pedRes.data as Pedido, lancamentos)
      : null;

    return {
      ok: true,
      data: { resultado, lancamentos },
    };
  } catch (err: any) {
    return {
      ok: false,
      error: extractSupabaseError(err, 'Erro ao carregar dados financeiros do pedido'),
    };
  }
}

export async function lancarMovimentacaoManual(
  params: {
    tipo: Extract<MovementType, 'entrada' | 'saida'>;
    conta: FinancialAccount;
    categoria: string;
    descricao: string;
    observacao?: string | null;
    valor: number;
    data: string;
    pedidoId?: string | null;
  },
  currentUser?: UsuarioEquipe | null
): Promise<FinanceApiResult<FinanceiroExtratoRow | null>> {
  const numericVal = roundMoney(params.valor);
  if (!numericVal || numericVal <= 0) {
    return {
      ok: false,
      error: { message: 'Informe um valor maior que zero.', details: null },
    };
  }

  const desc = params.descricao.trim();
  if (!desc) {
    return {
      ok: false,
      error: { message: 'Informe a descrição do lançamento.', details: null },
    };
  }

  const fullDesc = params.observacao?.trim()
    ? `${desc} — ${params.observacao.trim()}`
    : desc;

  try {
    const componente =
      params.conta === 'mercadorias'
        ? 'mercadorias'
        : params.tipo === 'entrada'
          ? 'taxa_entrega'
          : 'custo_entrega';

    const empId = getActiveEmpresaId();
    const { data, error } = await supabase
      .from('movimentacoes_financeiras')
      .insert([
        {
          ...(empId ? { empresa_id: empId } : {}),
          tipo: params.tipo,
          conta_financeira: params.conta,
          componente,
          categoria: params.categoria?.trim() || null,
          descricao: fullDesc,
          valor: numericVal,
          data_movimentacao: params.data || getHojeLocalISO(),
          pedido_id: params.pedidoId || null,
          origem_lancamento: 'manual',
          estornado_de_id: null,
          usuario_id: currentUser?.id || null,
        },
      ])
      .select('*')
      .single();

    if (error) {
      return { ok: false, error: extractSupabaseError(error) };
    }

    return { ok: true, data: (data as FinanceiroExtratoRow | null) ?? null };
  } catch (err: any) {
    return {
      ok: false,
      error: extractSupabaseError(err, 'Erro ao registrar movimentação financeira'),
    };
  }
}

export interface OrderCompletionParams {
  pedidoId: string;
  empresaId?: string | null;
  modoPagamento?: OrderCompletionMode;
  formaPagamento?: PaymentMethod;
  tipoEntregador?: DeliveryOwnerType;
  custoEntrega?: number;
  custoCategoria?: string;
  entregadorId?: string | null;
  dataEntrega?: string | null;
}

export interface OrderCompletionResult {
  ok: boolean;
  already_reconciled?: boolean;
  pedido_id: string;
  modo: OrderCompletionMode;
  forma_pagamento: PaymentMethod;
  status_pagamento: PaymentStatus;
  valor_total: number;
  valor_pago?: number;
  saldo_pendente?: number;
  data_entrega?: string;
  mercadorias_caixa?: number;
  entregas_caixa?: number;
  custo_entrega?: number;
}

export interface OrderPaymentLedgerSummary {
  totalEntradas: number;
  totalEstornosEntrada: number;
  netPaid: number;
  activeEntryRows: FinanceiroExtratoRow[];
  hasEstornos: boolean;
  existingIdempotencyKeys: string[];
}

export interface AdjustOrderPaymentInput {
  pedidoId: string;
  empresaId?: string | null;
  formaPagamento: EditablePaymentMethod;
  statusPagamento: EditablePaymentStatus;
  valorPago: number;
  motivo?: string | null;
  confirmarFiadoNaoRevenda?: boolean;
  dataMovimentacao?: string | null;
}

export interface AdjustOrderPaymentResult {
  pedidoId: string;
  empresaId: string;
  formaPagamento: EditablePaymentMethod;
  statusPagamento: EditablePaymentStatus;
  valorTotal: number;
  valorPago: number;
  saldoPendente: number;
  deltaFinanceiro: number;
  missingValorPagoColumn?: boolean;
  sanitizedLegacyStatus?: string | null;
}

function splitAmountAcrossAccounts(
  amount: number,
  valorProdutos: number,
  taxaEntrega: number
): { mercadorias: number; entregas: number } {
  const cleanAmount = roundMoney2(Math.max(0, amount));
  const prod = Math.max(0, roundMoney2(valorProdutos));
  const taxa = Math.max(0, roundMoney2(taxaEntrega));
  const total = roundMoney2(prod + taxa);

  if (cleanAmount <= 0) return { mercadorias: 0, entregas: 0 };
  if (taxa <= 0 || total <= 0) return { mercadorias: cleanAmount, entregas: 0 };
  if (prod <= 0) return { mercadorias: 0, entregas: cleanAmount };

  const entregasShare = roundMoney2(
    Math.min(cleanAmount, (cleanAmount * taxa) / total)
  );
  const mercadoriasShare = roundMoney2(Math.max(0, cleanAmount - entregasShare));
  return { mercadorias: mercadoriasShare, entregas: entregasShare };
}

async function insertMovimentacoesIdempotent(
  rows: Array<Record<string, any>>
): Promise<{ ok: boolean; skippedDuplicate?: boolean; error?: SupabaseErrorState }> {
  if (rows.length === 0) return { ok: true };

  let { error } = await supabase.from('movimentacoes_financeiras').insert(rows);

  if (error) {
    const code = String(error.code || '');
    const msg = String(error.message || '').toLowerCase();

    // Conflito de idempotency_key -> já existe lançamento equivalente (não duplica)
    if (code === '23505' && msg.includes('idempotency')) {
      return { ok: true, skippedDuplicate: true };
    }

    // Fallback seguro apenas se a coluna idempotency_key ainda não existir na base
    if (code === '42703' || msg.includes('idempotency_key')) {
      const stripped = rows.map(({ idempotency_key: _ignored, ...rest }) => rest);
      const retry = await supabase.from('movimentacoes_financeiras').insert(stripped);
      error = retry.error;
    }
  }

  if (error) {
    return { ok: false, error: extractSupabaseError(error) };
  }
  return { ok: true };
}

async function updatePedidoScopedWithOptionalValorPago(
  pedidoId: string,
  empresaId: string | null | undefined,
  payload: Record<string, any>
): Promise<{
  ok: boolean;
  missingValorPagoColumn?: boolean;
  error?: SupabaseErrorState;
}> {
  let query = supabase.from('pedidos').update(payload).eq('id', pedidoId);
  if (empresaId) {
    query = query.eq('empresa_id', empresaId);
  }
  let { error } = await query;
  let missingValorPagoColumn = false;

  if (error) {
    const msg = String(error.message || '').toLowerCase();
    const code = String(error.code || '');
    if (
      'valor_pago' in payload &&
      (code === '42703' || msg.includes('valor_pago'))
    ) {
      missingValorPagoColumn = true;
      const { valor_pago: _omit, ...retryPayload } = payload;
      let retryQuery = supabase
        .from('pedidos')
        .update(retryPayload)
        .eq('id', pedidoId);
      if (empresaId) {
        retryQuery = retryQuery.eq('empresa_id', empresaId);
      }
      const retryRes = await retryQuery;
      error = retryRes.error;
    }
  }

  if (error) {
    return { ok: false, missingValorPagoColumn, error: extractSupabaseError(error) };
  }
  return { ok: true, missingValorPagoColumn };
}

export async function fetchOrderPaymentLedgerSummary(
  pedidoId: string,
  empresaId?: string | null
): Promise<FinanceApiResult<OrderPaymentLedgerSummary>> {
  const activeEmpresaId = empresaId || getActiveEmpresaId();
  try {
    let query = supabase
      .from('movimentacoes_financeiras')
      .select('*')
      .eq('pedido_id', pedidoId);
    if (activeEmpresaId) {
      query = query.eq('empresa_id', activeEmpresaId);
    }

    let { data, error } = await query;
    if (
      error &&
      activeEmpresaId &&
      (String(error.code || '') === '42703' ||
        String(error.message || '').toLowerCase().includes('empresa_id'))
    ) {
      const retry = await supabase
        .from('movimentacoes_financeiras')
        .select('*')
        .eq('pedido_id', pedidoId);
      data = retry.data;
      error = retry.error;
    }

    if (error) {
      return { ok: false, error: extractSupabaseError(error) };
    }

    const rows = (data || []) as FinanceiroExtratoRow[];
    const reversedIds = new Set(
      rows
        .map((r) => r.estornado_de_id)
        .filter((id): id is string => Boolean(id))
    );
    const byId = new Map<string, FinanceiroExtratoRow>();
    const existingIdempotencyKeys: string[] = [];

    for (const r of rows) {
      if (r.id) byId.set(String(r.id), r);
      if (r.idempotency_key) existingIdempotencyKeys.push(String(r.idempotency_key));
    }

    let totalEntradas = 0;
    let totalEstornosEntrada = 0;
    let hasEstornos = false;
    const activeEntryRows: FinanceiroExtratoRow[] = [];

    for (const r of rows) {
      const val = Math.max(0, Number(r.valor) || 0);
      if (r.tipo === 'entrada') {
        totalEntradas = roundMoney2(totalEntradas + val);
        if (!reversedIds.has(r.id)) {
          activeEntryRows.push(r);
        }
      } else if (r.tipo === 'estorno') {
        hasEstornos = true;
        const orig = r.estornado_de_id ? byId.get(String(r.estornado_de_id)) : undefined;
        if (orig) {
          if (orig.tipo === 'entrada') {
            totalEstornosEntrada = roundMoney2(totalEstornosEntrada + val);
          }
        } else {
          const desc = String(r.descricao || '').toLowerCase();
          if (!desc.includes('custo') && !desc.includes('despesa')) {
            totalEstornosEntrada = roundMoney2(totalEstornosEntrada + val);
          }
        }
      }
    }

    const netPaid = Math.max(0, roundMoney2(totalEntradas - totalEstornosEntrada));
    return {
      ok: true,
      data: {
        totalEntradas,
        totalEstornosEntrada,
        netPaid,
        activeEntryRows,
        hasEstornos,
        existingIdempotencyKeys,
      },
    };
  } catch (err: any) {
    return {
      ok: false,
      error: extractSupabaseError(err, 'Erro ao consultar ledger financeiro do pedido'),
    };
  }
}

export async function ajustarPagamentoPedido(
  input: AdjustOrderPaymentInput,
  currentUser?: UsuarioEquipe | null
): Promise<FinanceApiResult<AdjustOrderPaymentResult>> {
  const activeEmpresaId = input.empresaId || getActiveEmpresaId();
  if (!activeEmpresaId) {
    return {
      ok: false,
      error: {
        code: 'MISSING_EMPRESA_ID',
        message: 'Empresa ativa não identificada para ajustar o pagamento.',
        details: 'Toda operação financeira exige o empresa_id da loja selecionada.',
        hint: 'Selecione uma empresa ativa e tente novamente.',
      },
    };
  }

  try {
    let orderRes = await supabase
      .from('pedidos')
      .select(
        'id, empresa_id, cliente_id, cliente_nome, status, forma_pagamento, status_pagamento, valor_produtos, taxa_entrega, valor_total, valor_pago, data_entrega'
      )
      .eq('id', input.pedidoId)
      .eq('empresa_id', activeEmpresaId)
      .limit(1)
      .maybeSingle();

    if (
      orderRes.error &&
      (String(orderRes.error.code || '') === '42703' ||
        String(orderRes.error.message || '').toLowerCase().includes('valor_pago'))
    ) {
      orderRes = await supabase
        .from('pedidos')
        .select(
          'id, empresa_id, cliente_id, cliente_nome, status, forma_pagamento, status_pagamento, valor_produtos, taxa_entrega, valor_total, data_entrega'
        )
        .eq('id', input.pedidoId)
        .eq('empresa_id', activeEmpresaId)
        .limit(1)
        .maybeSingle() as any;
    }

    if (orderRes.error) {
      return { ok: false, error: extractSupabaseError(orderRes.error) };
    }
    if (!orderRes.data) {
      return {
        ok: false,
        error: {
          code: 'ORDER_NOT_FOUND',
          message: 'Pedido não encontrado nesta empresa.',
          details: `pedido_id=${input.pedidoId} | empresa_id=${activeEmpresaId}`,
          hint: 'Verifique se o pedido pertence à empresa ativa.',
        },
      };
    }

    const order = orderRes.data as Record<string, any>;
    const valorTotal = Math.max(0, roundMoney2(Number(order.valor_total) || 0));
    const valorProdutos = Math.max(0, roundMoney2(Number(order.valor_produtos) || 0));
    const taxaEntrega = Math.max(0, roundMoney2(Number(order.taxa_entrega) || 0));
    const prevStatusRaw = String(order.status_pagamento || 'pendente').toLowerCase();
    const prevForma = String(order.forma_pagamento || 'nao_informado').toLowerCase();
    const prevValorPagoCol =
      order.valor_pago !== undefined && order.valor_pago !== null
        ? Math.max(0, roundMoney2(Number(order.valor_pago)))
        : null;

    let isReseller = false;
    if (order.cliente_id) {
      const cliRes = await supabase
        .from('clientes')
        .select('tipo_cliente')
        .eq('id', order.cliente_id)
        .eq('empresa_id', activeEmpresaId)
        .limit(1)
        .maybeSingle();
      if (!cliRes.error && cliRes.data?.tipo_cliente === 'revenda') {
        isReseller = true;
      }
    }

    if (
      input.formaPagamento === 'fiado' &&
      !isReseller &&
      !input.confirmarFiadoNaoRevenda
    ) {
      return {
        ok: false,
        error: {
          code: 'FIADO_CONFIRMATION_REQUIRED',
          message: 'Confirmação necessária para definir Fiado em cliente não-revenda.',
          details:
            'Clientes avulsos não devem ser misturados com a carteira de revenda sem confirmação explícita.',
          hint: 'Marque a caixa de confirmação para prosseguir.',
        },
      };
    }

    const requestedPago = roundMoney2(Number(input.valorPago) || 0);
    if (!Number.isFinite(requestedPago) || requestedPago < 0) {
      return {
        ok: false,
        error: {
          code: 'INVALID_PAYMENT_AMOUNT',
          message: 'Informe um valor pago válido (maior ou igual a zero).',
          details: null,
          hint: null,
        },
      };
    }

    let nextValorPago = requestedPago;
    let nextStatusPagamento: EditablePaymentStatus = input.statusPagamento;

    if (nextStatusPagamento === 'pago') {
      nextValorPago = valorTotal;
    } else if (nextStatusPagamento === 'estornado') {
      nextValorPago = 0;
    } else if (nextStatusPagamento === 'pendente' && nextValorPago > 0.009) {
      nextStatusPagamento =
        valorTotal > 0 && nextValorPago + 0.009 >= valorTotal ? 'pago' : 'parcial';
    } else if (nextStatusPagamento === 'parcial' && nextValorPago <= 0.009) {
      nextStatusPagamento = input.formaPagamento === 'fiado' ? 'fiado' : 'pendente';
    } else if (
      nextStatusPagamento === 'parcial' &&
      valorTotal > 0 &&
      nextValorPago + 0.009 >= valorTotal
    ) {
      nextValorPago = valorTotal;
      nextStatusPagamento = 'pago';
    }

    const saldoPendente = calcSaldoPendente(valorTotal, nextValorPago);

    const ledgerRes = await fetchOrderPaymentLedgerSummary(
      input.pedidoId,
      activeEmpresaId
    );
    if (!ledgerRes.ok || !ledgerRes.data) {
      return { ok: false, error: ledgerRes.error };
    }

    const currentNetPaid = ledgerRes.data.netPaid;
    const delta = roundMoney2(nextValorPago - currentNetPaid);
    const movDate =
      extractLocalISODate(input.dataMovimentacao) ||
      extractLocalISODate(order.data_entrega) ||
      getHojeLocalISO();
    const motivoText = String(input.motivo || '').trim();
    const shortId = input.pedidoId.slice(0, 8).toUpperCase();

    if (nextStatusPagamento === 'estornado' && ledgerRes.data.activeEntryRows.length > 0) {
      const estRes = await estornarPedidoNoFinanceiro(
        input.pedidoId,
        motivoText || 'Estorno manual no ajuste do pedido',
        currentUser,
        { onlyEntries: true, empresaId: activeEmpresaId }
      );
      if (!estRes.ok) {
        return { ok: false, error: estRes.error };
      }
    } else if (delta > 0.009) {
      const split = splitAmountAcrossAccounts(delta, valorProdutos, taxaEntrega);
      const kind =
        nextStatusPagamento === 'pago' && currentNetPaid <= 0.009
          ? 'quitacao_total'
          : nextStatusPagamento === 'parcial'
            ? 'pagamento_parcial'
            : 'ajuste';
      const baseKey = buildOrderPaymentIdempotencyKey(
        input.pedidoId,
        kind,
        delta,
        `${Math.round(currentNetPaid * 100)}`
      );

      const newRows: Array<Record<string, any>> = [];
      if (split.mercadorias > 0.009) {
        const keyMerc = `${baseKey}:merc`;
        if (!ledgerRes.data.existingIdempotencyKeys.includes(keyMerc)) {
          newRows.push({
            empresa_id: activeEmpresaId,
            tipo: 'entrada',
            conta_financeira: 'mercadorias',
            componente: 'mercadorias',
            categoria:
              nextStatusPagamento === 'parcial'
                ? 'Pagamento Parcial'
                : 'Recebimento de Pedido',
            descricao: `Pgto Pedido #${shortId} - ${order.cliente_nome}${
              motivoText ? ` (${motivoText})` : ''
            }`,
            valor: split.mercadorias,
            data_movimentacao: movDate,
            pedido_id: input.pedidoId,
            origem_lancamento: 'ajuste_pagamento',
            idempotency_key: keyMerc,
            estornado_de_id: null,
            usuario_id: currentUser?.id || null,
          });
        }
      }
      if (split.entregas > 0.009) {
        const keyEnt = `${baseKey}:ent`;
        if (!ledgerRes.data.existingIdempotencyKeys.includes(keyEnt)) {
          newRows.push({
            empresa_id: activeEmpresaId,
            tipo: 'entrada',
            conta_financeira: 'entregas',
            componente: 'taxa_entrega',
            categoria: 'Taxa de Entrega',
            descricao: `Taxa entrega Pedido #${shortId} - ${order.cliente_nome}${
              motivoText ? ` (${motivoText})` : ''
            }`,
            valor: split.entregas,
            data_movimentacao: movDate,
            pedido_id: input.pedidoId,
            origem_lancamento: 'ajuste_pagamento',
            idempotency_key: keyEnt,
            estornado_de_id: null,
            usuario_id: currentUser?.id || null,
          });
        }
      }

      if (newRows.length > 0) {
        const insRes = await insertMovimentacoesIdempotent(newRows);
        if (!insRes.ok) {
          return { ok: false, error: insRes.error };
        }
      }
    } else if (delta < -0.009) {
      let remainingToReverse = roundMoney2(Math.abs(delta));
      const estornosRows: Array<Record<string, any>> = [];
      const sortedActives = [...ledgerRes.data.activeEntryRows].sort(
        (a, b) => (Number(b.valor) || 0) - (Number(a.valor) || 0)
      );

      for (const orig of sortedActives) {
        if (remainingToReverse <= 0.009) break;
        const origVal = roundMoney2(Math.max(0, Number(orig.valor) || 0));
        if (origVal <= 0.009) continue;
        const reverseAmt = roundMoney2(Math.min(origVal, remainingToReverse));
        const keyEst = buildOrderPaymentIdempotencyKey(
          input.pedidoId,
          'estorno',
          reverseAmt,
          orig.id.slice(0, 8)
        );
        if (ledgerRes.data.existingIdempotencyKeys.includes(keyEst)) {
          remainingToReverse = roundMoney2(remainingToReverse - reverseAmt);
          continue;
        }
        estornosRows.push({
          empresa_id: activeEmpresaId,
          tipo: 'estorno',
          conta_financeira: orig.conta_financeira ?? 'mercadorias',
          componente:
            orig.conta_financeira === 'entregas' ? 'taxa_entrega' : 'mercadorias',
          categoria: 'Estorno / Ajuste',
          descricao: `Estorno/ajuste Pedido #${shortId}: ${orig.descricao}${
            motivoText ? ` — ${motivoText}` : ''
          }`,
          valor: reverseAmt,
          data_movimentacao: getHojeLocalISO(),
          pedido_id: input.pedidoId,
          origem_lancamento: 'estorno_ajuste_pagamento',
          idempotency_key: keyEst,
          estornado_de_id: orig.id,
          usuario_id: currentUser?.id || null,
        });
        remainingToReverse = roundMoney2(remainingToReverse - reverseAmt);
      }

      if (remainingToReverse > 0.009) {
        const keyExtra = buildOrderPaymentIdempotencyKey(
          input.pedidoId,
          'estorno',
          remainingToReverse,
          `comp_${Math.round(currentNetPaid * 100)}`
        );
        estornosRows.push({
          empresa_id: activeEmpresaId,
          tipo: 'estorno',
          conta_financeira: 'mercadorias',
          componente: 'mercadorias',
          categoria: 'Estorno / Ajuste',
          descricao: `Ajuste compensatório Pedido #${shortId} - ${order.cliente_nome}${
            motivoText ? ` — ${motivoText}` : ''
          }`,
          valor: remainingToReverse,
          data_movimentacao: getHojeLocalISO(),
          pedido_id: input.pedidoId,
          origem_lancamento: 'estorno_ajuste_pagamento',
          idempotency_key: keyExtra,
          estornado_de_id: null,
          usuario_id: currentUser?.id || null,
        });
      }

      const estInsRes = await insertMovimentacoesIdempotent(estornosRows);
      if (!estInsRes.ok) {
        return { ok: false, error: estInsRes.error };
      }
    }

    const updRes = await updatePedidoScopedWithOptionalValorPago(
      input.pedidoId,
      activeEmpresaId,
      {
        forma_pagamento: input.formaPagamento,
        status_pagamento: nextStatusPagamento,
        valor_pago: nextValorPago,
      }
    );

    if (!updRes.ok) {
      return { ok: false, error: updRes.error };
    }

    const sanitizedLegacyStatus =
      prevStatusRaw === 'faturado' ? prevStatusRaw : null;

    if (currentUser) {
      const changes: string[] = [];
      if (prevForma !== input.formaPagamento) {
        changes.push(`Forma de pagamento: ${prevForma} -> ${input.formaPagamento}`);
      }
      if (prevStatusRaw !== nextStatusPagamento) {
        changes.push(
          sanitizedLegacyStatus
            ? `Saneamento legado status_pagamento: ${prevStatusRaw} -> ${nextStatusPagamento}`
            : `Status pagamento: ${prevStatusRaw} -> ${nextStatusPagamento}`
        );
      }
      if (
        prevValorPagoCol === null ||
        Math.abs(prevValorPagoCol - nextValorPago) > 0.009
      ) {
        changes.push(
          `Valor pago: ${formatBRL(prevValorPagoCol ?? currentNetPaid)} -> ${formatBRL(
            nextValorPago
          )} (Saldo pendente: ${formatBRL(saldoPendente)})`
        );
      }
      if (Math.abs(delta) > 0.009) {
        changes.push(
          `Conciliação financeira (movimentacoes_financeiras): ${
            delta > 0 ? `+${formatBRL(delta)}` : `-${formatBRL(Math.abs(delta))}`
          }`
        );
      }
      if (motivoText) {
        changes.push(`Motivo do ajuste: ${motivoText}`);
      }
      if (changes.length > 0) {
        await recordAuditLog({
          currentUser,
          entidade: 'pedido',
          registroId: input.pedidoId,
          registroReferencia: String(order.cliente_nome || ''),
          changes,
        });
      }
    }

    return {
      ok: true,
      data: {
        pedidoId: input.pedidoId,
        empresaId: activeEmpresaId,
        formaPagamento: input.formaPagamento,
        statusPagamento: nextStatusPagamento,
        valorTotal,
        valorPago: nextValorPago,
        saldoPendente,
        deltaFinanceiro: delta,
        missingValorPagoColumn: updRes.missingValorPagoColumn,
        sanitizedLegacyStatus,
      },
    };
  } catch (err: any) {
    return {
      ok: false,
      error: extractSupabaseError(err, 'Erro ao ajustar pagamento do pedido'),
    };
  }
}

export async function syncOrderDeliveryDateInSupabase(params: {
  pedidoId: string;
  dataEntrega: string;
  clienteId?: string | null;
  syncFinanceRecords?: boolean;
}): Promise<FinanceApiResult<{ dataEntrega: string }>> {
  const cleanDate = extractLocalISODate(params.dataEntrega);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(cleanDate)) {
    return {
      ok: false,
      error: { message: 'Data de entrega inválida. Use o formato YYYY-MM-DD.', details: null },
    };
  }

  try {
    const { error: pedErr } = await supabase
      .from('pedidos')
      .update({ data_entrega: cleanDate })
      .eq('id', params.pedidoId);

    if (pedErr) {
      return { ok: false, error: extractSupabaseError(pedErr) };
    }

    if (params.syncFinanceRecords !== false) {
      // Sincroniza lançamentos financeiros e datas auxiliares sem bloquear perfis sem escrita financeira direta
      await Promise.allSettled([
        supabase
          .from('movimentacoes_financeiras')
          .update({ data_movimentacao: cleanDate })
          .eq('pedido_id', params.pedidoId)
          .neq('tipo', 'estorno'),
        supabase
          .from('financeiro_contas_receber')
          .update({ data_referencia: cleanDate })
          .eq('pedido_id', params.pedidoId),
        supabase
          .from('revenda_pagamentos')
          .update({ data_pagamento: cleanDate })
          .eq('pedido_id', params.pedidoId)
          .eq('tipo_lancamento', 'entrega_fiado'),
        params.clienteId
          ? supabase
              .from('clientes')
              .update({ data_ultima_entrega: cleanDate })
              .eq('id', params.clienteId)
          : Promise.resolve(),
      ]);
    }

    return { ok: true, data: { dataEntrega: cleanDate } };
  } catch (err: any) {
    return {
      ok: false,
      error: extractSupabaseError(err, 'Erro ao atualizar data da entrega'),
    };
  }
}

export async function concluirPedidoNoFinanceiro(
  params: OrderCompletionParams,
  currentUser?: UsuarioEquipe | null
): Promise<FinanceApiResult<OrderCompletionResult>> {
  if (inFlightOrderCompletions.has(params.pedidoId)) {
    return {
      ok: false,
      error: {
        message: 'Conclusão financeira deste pedido já está em andamento.',
        details: 'Aguarde a finalização antes de clicar novamente.',
      },
    };
  }

  inFlightOrderCompletions.add(params.pedidoId);

  try {
    const contextEmpresaId = params.empresaId || getActiveEmpresaId();

    let orderQuery = supabase
      .from('pedidos')
      .select(
        'id, empresa_id, cliente_id, cliente_nome, status, data_entrega, forma_pagamento, status_pagamento, valor_produtos, taxa_entrega, valor_total, valor_pago, tipo_entregador, custo_entrega, entregador_id'
      )
      .eq('id', params.pedidoId);
    if (contextEmpresaId) {
      orderQuery = orderQuery.eq('empresa_id', contextEmpresaId);
    }
    let { data: orderData, error: orderErr } = await orderQuery.limit(1).maybeSingle();

    if (
      orderErr &&
      (String(orderErr.code || '') === '42703' ||
        String(orderErr.message || '').toLowerCase().includes('valor_pago'))
    ) {
      let retryOrderQuery = supabase
        .from('pedidos')
        .select(
          'id, empresa_id, cliente_id, cliente_nome, status, data_entrega, forma_pagamento, status_pagamento, valor_produtos, taxa_entrega, valor_total, tipo_entregador, custo_entrega, entregador_id'
        )
        .eq('id', params.pedidoId);
      if (contextEmpresaId) {
        retryOrderQuery = retryOrderQuery.eq('empresa_id', contextEmpresaId);
      }
      const retryRes = await retryOrderQuery.limit(1).maybeSingle();
      orderData = retryRes.data as any;
      orderErr = retryRes.error;
    }

    if (orderErr) {
      return { ok: false, error: extractSupabaseError(orderErr) };
    }
    if (!orderData) {
      return {
        ok: false,
        error: { message: 'Pedido não encontrado na empresa ativa.', details: null },
      };
    }

    const order = orderData as Pick<
      Pedido,
      | 'id'
      | 'empresa_id'
      | 'cliente_id'
      | 'cliente_nome'
      | 'status'
      | 'data_entrega'
      | 'forma_pagamento'
      | 'status_pagamento'
      | 'valor_produtos'
      | 'taxa_entrega'
      | 'valor_total'
      | 'valor_pago'
      | 'tipo_entregador'
      | 'custo_entrega'
      | 'entregador_id'
    >;

    const activeEmpresaId = order.empresa_id || contextEmpresaId || null;

    let isReseller = false;
    if (order.cliente_id) {
      let cliQuery = supabase
        .from('clientes')
        .select('tipo_cliente')
        .eq('id', order.cliente_id);
      if (activeEmpresaId) {
        cliQuery = cliQuery.eq('empresa_id', activeEmpresaId);
      }
      const cliRes = await cliQuery.limit(1).maybeSingle();
      if (!cliRes.error && cliRes.data?.tipo_cliente === 'revenda') {
        isReseller = true;
      }
    }

    const isExplicitFiado =
      params.modoPagamento === 'fiado' ||
      params.formaPagamento === 'fiado' ||
      (!params.formaPagamento && order.forma_pagamento === 'fiado') ||
      (!params.modoPagamento &&
        (order.status_pagamento === 'fiado' || order.forma_pagamento === 'fiado'));

    // Regra global: revenda ou forma_pagamento = 'fiado' permanece fiado;
    // não-revenda e não-fiado quita automaticamente como 'pago' com idempotência.
    const resolvedModo: OrderCompletionMode =
      isReseller || isExplicitFiado ? 'fiado' : 'total';

    const effectivePayStatus: PaymentStatus =
      resolvedModo === 'fiado' ? 'fiado' : 'pago';

    const effectiveMethod: PaymentMethod =
      effectivePayStatus === 'fiado'
        ? 'fiado'
        : params.formaPagamento &&
          params.formaPagamento !== 'fiado' &&
          params.formaPagamento !== 'nao_informado'
        ? params.formaPagamento
        : order.forma_pagamento &&
          order.forma_pagamento !== 'fiado' &&
          order.forma_pagamento !== 'nao_informado'
        ? order.forma_pagamento
        : 'pix';

    if (effectivePayStatus === 'fiado' && !order.cliente_id) {
      return {
        ok: false,
        error: {
          message: 'Pagamento em Fiado exige cliente Revenda vinculado ao pedido.',
          details: null,
        },
      };
    }

    const fallbackCost = Number(order.custo_entrega) || 0;
    const resolvedTipoEntregador: DeliveryOwnerType =
      params.tipoEntregador ??
      (order.tipo_entregador === 'motouber' ||
      (Number(params.custoEntrega) || fallbackCost) > 0
        ? 'motouber'
        : 'proprio');

    const custoEntrega =
      resolvedTipoEntregador === 'proprio'
        ? 0
        : roundMoney(Math.max(0, Number(params.custoEntrega) || 0));

    const resolvedEntregadorId =
      params.entregadorId !== undefined
        ? params.entregadorId
        : order.entregador_id || null;

    const chosenDeliveryDate =
      extractLocalISODate(params.dataEntrega) ||
      extractLocalISODate(order.data_entrega) ||
      getHojeLocalISO();

    // Garante que pedidos.data_entrega reflita a data escolhida antes da RPC
    if (extractLocalISODate(order.data_entrega) !== chosenDeliveryDate) {
      let preDateQuery = supabase
        .from('pedidos')
        .update({ data_entrega: chosenDeliveryDate })
        .eq('id', order.id);
      if (activeEmpresaId) {
        preDateQuery = preDateQuery.eq('empresa_id', activeEmpresaId);
      }
      const { error: preDateErr } = await preDateQuery;
      if (preDateErr) {
        return { ok: false, error: extractSupabaseError(preDateErr) };
      }
    }

    const { data, error } = await supabase.rpc('concluir_pedido_entrega', {
      p_pedido_id: order.id,
      p_forma_pagamento: effectiveMethod,
      p_tipo_entregador: resolvedTipoEntregador,
      p_custo_entrega: Number(custoEntrega) || 0,
      p_entregador_id: resolvedEntregadorId || null,
    });

    if (error) {
      return { ok: false, error: extractSupabaseError(error) };
    }

    const valorTotal = roundMoney(Math.max(0, Number(order.valor_total) || 0));
    const valorProdutos = roundMoney(Math.max(0, Number(order.valor_produtos) || 0));
    const taxaEntrega = roundMoney(Math.max(0, Number(order.taxa_entrega) || 0));
    let finalValorPago = effectivePayStatus === 'pago' ? valorTotal : Math.max(0, roundMoney(Number(order.valor_pago) || 0));

    // Reconciliação global pós-RPC (idempotente): nunca duplica entradas em movimentacoes_financeiras
    const ledgerRes = await fetchOrderPaymentLedgerSummary(order.id, activeEmpresaId);
    if (ledgerRes.ok && ledgerRes.data) {
      if (effectivePayStatus === 'pago') {
        const missingAmount = roundMoney2(valorTotal - ledgerRes.data.netPaid);
        if (missingAmount > 0.009) {
          const split = splitAmountAcrossAccounts(missingAmount, valorProdutos, taxaEntrega);
          const baseKey = buildOrderPaymentIdempotencyKey(
            order.id,
            'entrega_auto_pago',
            missingAmount,
            `${Math.round(ledgerRes.data.netPaid * 100)}`
          );
          const shortId = order.id.slice(0, 8).toUpperCase();
          const autoRows: Array<Record<string, any>> = [];
          if (split.mercadorias > 0.009 && !ledgerRes.data.existingIdempotencyKeys.includes(`${baseKey}:merc`)) {
            autoRows.push({
              ...(activeEmpresaId ? { empresa_id: activeEmpresaId } : {}),
              tipo: 'entrada',
              conta_financeira: 'mercadorias',
              componente: 'mercadorias',
              categoria: 'Recebimento de Pedido',
              descricao: `Quitação entrega Pedido #${shortId} - ${order.cliente_nome}`,
              valor: split.mercadorias,
              data_movimentacao: chosenDeliveryDate,
              pedido_id: order.id,
              origem_lancamento: 'entrega_auto_pago',
              idempotency_key: `${baseKey}:merc`,
              estornado_de_id: null,
              usuario_id: currentUser?.id || null,
            });
          }
          if (split.entregas > 0.009 && !ledgerRes.data.existingIdempotencyKeys.includes(`${baseKey}:ent`)) {
            autoRows.push({
              ...(activeEmpresaId ? { empresa_id: activeEmpresaId } : {}),
              tipo: 'entrada',
              conta_financeira: 'entregas',
              componente: 'taxa_entrega',
              categoria: 'Taxa de Entrega',
              descricao: `Taxa entrega Pedido #${shortId} - ${order.cliente_nome}`,
              valor: split.entregas,
              data_movimentacao: chosenDeliveryDate,
              pedido_id: order.id,
              origem_lancamento: 'entrega_auto_pago',
              idempotency_key: `${baseKey}:ent`,
              estornado_de_id: null,
              usuario_id: currentUser?.id || null,
            });
          }
          if (autoRows.length > 0) {
            const insRes = await insertMovimentacoesIdempotent(autoRows);
            if (!insRes.ok) {
              return { ok: false, error: insRes.error };
            }
          }
        }
        finalValorPago = valorTotal;
      } else {
        finalValorPago = ledgerRes.data.netPaid;
      }
    }

    const alignRes = await updatePedidoScopedWithOptionalValorPago(
      order.id,
      activeEmpresaId,
      {
        status_pagamento: effectivePayStatus,
        forma_pagamento: effectiveMethod,
        valor_pago: finalValorPago,
      }
    );
    if (!alignRes.ok && alignRes.error) {
      return { ok: false, error: alignRes.error };
    }

    // Garante pós-RPC que pedidos.data_entrega e movimentações financeiras fiquem exatamente na data escolhida
    const syncDateRes = await syncOrderDeliveryDateInSupabase({
      pedidoId: order.id,
      dataEntrega: chosenDeliveryDate,
      clienteId: order.cliente_id,
      syncFinanceRecords: true,
    });
    if (!syncDateRes.ok && syncDateRes.error) {
      return { ok: false, error: syncDateRes.error };
    }

    const rpcObj =
      data && typeof data === 'object' ? (data as Record<string, unknown>) : null;

    return {
      ok: true,
      data: {
        ok: true,
        already_reconciled: Boolean(rpcObj?.already_reconciled),
        pedido_id: order.id,
        modo: resolvedModo,
        forma_pagamento: effectiveMethod,
        status_pagamento: effectivePayStatus,
        valor_total: valorTotal,
        valor_pago: finalValorPago,
        saldo_pendente: calcSaldoPendente(valorTotal, finalValorPago),
        data_entrega: chosenDeliveryDate,
        custo_entrega: custoEntrega,
      },
    };
  } catch (err: any) {
    return {
      ok: false,
      error: extractSupabaseError(
        err,
        'Erro ao concluir pedido e integrar ao financeiro'
      ),
    };
  } finally {
    inFlightOrderCompletions.delete(params.pedidoId);
  }
}

export async function estornarPedidoNoFinanceiro(
  pedidoId: string,
  motivo = 'Cancelamento ou alteração de pedido',
  currentUser?: UsuarioEquipe | null,
  options?: { onlyEntries?: boolean; empresaId?: string | null }
): Promise<FinanceApiResult<{ reversedCount: number }>> {
  const cleanMotivo = motivo.trim() || 'Cancelamento ou alteração de pedido';
  const activeEmpresaId = options?.empresaId || getActiveEmpresaId();
  try {
    let query = supabase
      .from('financeiro_extrato')
      .select('*')
      .eq('pedido_id', pedidoId);
    if (activeEmpresaId) {
      query = query.eq('empresa_id', activeEmpresaId);
    }

    let { data, error } = await query;
    if (
      error &&
      activeEmpresaId &&
      (String(error.code || '') === '42703' ||
        String(error.message || '').toLowerCase().includes('empresa_id'))
    ) {
      const retry = await supabase
        .from('financeiro_extrato')
        .select('*')
        .eq('pedido_id', pedidoId);
      data = retry.data;
      error = retry.error;
    }

    if (error) {
      return { ok: false, error: extractSupabaseError(error) };
    }

    const rows = (data || []) as FinanceiroExtratoRow[];
    if (rows.length === 0) {
      return { ok: true, data: { reversedCount: 0 } };
    }

    const reversedIds = new Set(
      rows.map((r) => r.estornado_de_id).filter((id): id is string => Boolean(id))
    );

    const activeMovements = rows.filter((r) => {
      if (reversedIds.has(r.id)) return false;
      if (options?.onlyEntries) {
        return r.tipo === 'entrada';
      }
      return r.tipo !== 'estorno';
    });

    if (activeMovements.length === 0) {
      return { ok: true, data: { reversedCount: 0 } };
    }

    const today = getHojeLocalISO();
    const estornosPayload = activeMovements.map((orig) => ({
      ...(activeEmpresaId ? { empresa_id: activeEmpresaId } : {}),
      tipo: 'estorno' as const,
      conta_financeira: orig.conta_financeira ?? null,
      componente:
        orig.conta_financeira === 'entregas'
          ? orig.tipo === 'entrada'
            ? 'taxa_entrega'
            : 'custo_entrega'
          : 'mercadorias',
      categoria: 'Estorno',
      descricao: `Estorno: ${orig.descricao} — ${cleanMotivo}`,
      valor: roundMoney(Number(orig.valor) || 0),
      data_movimentacao: today,
      pedido_id: orig.pedido_id || pedidoId,
      origem_lancamento: 'estorno_manual',
      idempotency_key: buildOrderPaymentIdempotencyKey(
        pedidoId,
        'estorno',
        roundMoney(Number(orig.valor) || 0),
        orig.id.slice(0, 8)
      ),
      estornado_de_id: orig.id,
      usuario_id: currentUser?.id || null,
    }));

    const insRes = await insertMovimentacoesIdempotent(estornosPayload);
    if (!insRes.ok) {
      return { ok: false, error: insRes.error };
    }

    return { ok: true, data: { reversedCount: estornosPayload.length } };
  } catch (err: any) {
    return {
      ok: false,
      error: extractSupabaseError(err, 'Erro ao estornar pedido no financeiro'),
    };
  }
}

async function recalculatePedidoPaymentStatus(
  pedidoId: string
): Promise<{
  ok: boolean;
  totalPago: number;
  valorTotal: number;
  nextStatusPagamento: PaymentStatus | null;
  orderFormaPagamento: string | null;
  orderClienteId: string | null;
  error?: SupabaseErrorState;
}> {
  const [{ data: orderData, error: orderErr }, { data: movRows, error: movErr }] =
    await Promise.all([
      supabase
        .from('pedidos')
        .select('id, valor_total, status_pagamento, forma_pagamento, cliente_id')
        .eq('id', pedidoId)
        .limit(1)
        .maybeSingle(),
      supabase
        .from('movimentacoes_financeiras')
        .select('id, tipo, valor, descricao, estornado_de_id')
        .eq('pedido_id', pedidoId),
    ]);

  if (orderErr) {
    return {
      ok: false,
      totalPago: 0,
      valorTotal: 0,
      nextStatusPagamento: null,
      orderFormaPagamento: null,
      orderClienteId: null,
      error: extractSupabaseError(orderErr),
    };
  }
  if (movErr) {
    return {
      ok: false,
      totalPago: 0,
      valorTotal: 0,
      nextStatusPagamento: null,
      orderFormaPagamento: null,
      orderClienteId: null,
      error: extractSupabaseError(movErr),
    };
  }
  if (!orderData) {
    return {
      ok: true,
      totalPago: 0,
      valorTotal: 0,
      nextStatusPagamento: null,
      orderFormaPagamento: null,
      orderClienteId: null,
    };
  }

  const rows = (movRows || []) as Array<{
    id?: string | null;
    tipo?: string | null;
    valor?: number | null;
    descricao?: string | null;
    estornado_de_id?: string | null;
  }>;

  const byId = new Map<string, (typeof rows)[number]>();
  for (const r of rows) {
    if (r.id) byId.set(String(r.id), r);
  }

  let totalEntradas = 0;
  let totalEstornosEntrada = 0;
  for (const r of rows) {
    const val = Math.max(0, Number(r.valor) || 0);
    if (r.tipo === 'entrada') {
      totalEntradas = roundMoney(totalEntradas + val);
    } else if (r.tipo === 'estorno') {
      const orig = r.estornado_de_id ? byId.get(String(r.estornado_de_id)) : undefined;
      if (orig) {
        if (orig.tipo === 'entrada') {
          totalEstornosEntrada = roundMoney(totalEstornosEntrada + val);
        }
      } else {
        const desc = String(r.descricao || '').toLowerCase();
        if (!desc.includes('custo') && !desc.includes('despesa')) {
          totalEstornosEntrada = roundMoney(totalEstornosEntrada + val);
        }
      }
    }
  }

  const totalPago = Math.max(0, roundMoney(totalEntradas - totalEstornosEntrada));
  const valorTotal = roundMoney(Math.max(0, Number(orderData.valor_total) || 0));

  const isFiadoContext =
    String(orderData.forma_pagamento || '').toLowerCase() === 'fiado' ||
    String(orderData.status_pagamento || '').toLowerCase() === 'fiado';

  const nextStatusPagamento: PaymentStatus =
    totalPago <= 0.009
      ? isFiadoContext
        ? 'fiado'
        : totalEstornosEntrada > 0.009
          ? 'estornado'
          : 'pendente'
      : valorTotal > 0 && totalPago + 0.009 < valorTotal
        ? 'parcial'
        : 'pago';

  const updRes = await updatePedidoScopedWithOptionalValorPago(
    pedidoId,
    getActiveEmpresaId(),
    { status_pagamento: nextStatusPagamento, valor_pago: totalPago }
  );

  if (!updRes.ok) {
    return {
      ok: false,
      totalPago,
      valorTotal,
      nextStatusPagamento,
      orderFormaPagamento: orderData.forma_pagamento ?? null,
      orderClienteId: orderData.cliente_id ?? null,
      error: updRes.error,
    };
  }

  return {
    ok: true,
    totalPago,
    valorTotal,
    nextStatusPagamento,
    orderFormaPagamento: orderData.forma_pagamento ?? null,
    orderClienteId: orderData.cliente_id ?? null,
  };
}

export async function estornarLancamentoFinanceiro(
  lancamento: Pick<
    FinanceiroExtratoRow,
    'id' | 'tipo' | 'conta_financeira' | 'categoria' | 'descricao' | 'valor' | 'pedido_id'
  >,
  motivo: string,
  currentUser?: UsuarioEquipe | null
): Promise<
  FinanceApiResult<{
    estorno: FinanceiroExtratoRow | null;
    updatedOrderStatusPagamento: PaymentStatus | null;
    totalPagoPedido: number | null;
  }>
> {
  const cleanMotivo = motivo.trim();
  if (!cleanMotivo) {
    return {
      ok: false,
      error: { message: 'Informe o motivo obrigatório do estorno.', details: null },
    };
  }

  if (lancamento.tipo === 'estorno') {
    return {
      ok: false,
      error: {
        message: 'Um lançamento de estorno não pode ser estornado novamente.',
        details: null,
      },
    };
  }

  try {
    const empIdEst = getActiveEmpresaId();
    let checkQuery = supabase
      .from('financeiro_extrato')
      .select('id')
      .eq('estornado_de_id', lancamento.id)
      .limit(1);
    if (empIdEst) {
      checkQuery = checkQuery.eq('empresa_id', empIdEst);
    }
    const { data: existingEstorno, error: checkErr } = await checkQuery.maybeSingle();

    if (checkErr) {
      return { ok: false, error: extractSupabaseError(checkErr) };
    }

    if (existingEstorno) {
      return {
        ok: false,
        error: {
          message: 'Este lançamento já possui um estorno compensatório registrado.',
          details: null,
        },
      };
    }

    const valorEstornado = roundMoney(Math.max(0, Number(lancamento.valor) || 0));

    const { data, error } = await supabase
      .from('movimentacoes_financeiras')
      .insert([
        {
          ...(empIdEst ? { empresa_id: empIdEst } : {}),
          tipo: 'estorno',
          conta_financeira: lancamento.conta_financeira ?? null,
          componente:
            lancamento.conta_financeira === 'entregas'
              ? lancamento.tipo === 'entrada'
                ? 'taxa_entrega'
                : 'custo_entrega'
              : 'mercadorias',
          categoria: 'Estorno',
          descricao: `Estorno: ${lancamento.descricao} — ${cleanMotivo}`,
          valor: valorEstornado,
          data_movimentacao: getHojeLocalISO(),
          pedido_id: lancamento.pedido_id || null,
          origem_lancamento: 'estorno_manual',
          estornado_de_id: lancamento.id,
          usuario_id: currentUser?.id || null,
        },
      ])
      .select('*')
      .single();

    if (error) {
      return { ok: false, error: extractSupabaseError(error) };
    }

    let updatedOrderStatusPagamento: PaymentStatus | null = null;
    let totalPagoPedido: number | null = null;

    if (lancamento.pedido_id && lancamento.tipo === 'entrada') {
      const recalc = await recalculatePedidoPaymentStatus(lancamento.pedido_id);
      if (!recalc.ok && recalc.error) {
        return { ok: false, error: recalc.error };
      }

      updatedOrderStatusPagamento = recalc.nextStatusPagamento;
      totalPagoPedido = recalc.totalPago;

      // Se o estorno for de pagamento de fiado, recompõe o saldo_devedor do cliente
      const isFiadoReversal =
        (lancamento.categoria || '').toLowerCase().includes('fiado') ||
        recalc.orderFormaPagamento === 'fiado';

      if (isFiadoReversal && recalc.orderClienteId && valorEstornado > 0) {
        const { data: cliData } = await supabase
          .from('clientes')
          .select('saldo_devedor')
          .eq('id', recalc.orderClienteId)
          .limit(1)
          .maybeSingle();

        if (cliData) {
          const nextDebt = Math.max(
            0,
            roundMoney((Number(cliData.saldo_devedor) || 0) + valorEstornado)
          );
          await supabase
            .from('clientes')
            .update({ saldo_devedor: nextDebt })
            .eq('id', recalc.orderClienteId);
        }
      }
    }

    return {
      ok: true,
      data: {
        estorno: (data as FinanceiroExtratoRow | null) ?? null,
        updatedOrderStatusPagamento,
        totalPagoPedido,
      },
    };
  } catch (err: any) {
    return {
      ok: false,
      error: extractSupabaseError(err, 'Erro ao registrar estorno compensatório'),
    };
  }
}

async function fetchActiveEntradasByPedidoIds(
  pedidoIds: string[]
): Promise<{ ok: boolean; map: Map<string, number>; error?: SupabaseErrorState }> {
  const map = new Map<string, number>();
  if (pedidoIds.length === 0) return { ok: true, map };

  const { data, error } = await supabase
    .from('movimentacoes_financeiras')
    .select('id, pedido_id, tipo, valor, estornado_de_id')
    .in('pedido_id', pedidoIds);

  if (error) {
    return { ok: false, map, error: extractSupabaseError(error) };
  }

  const rows = (data || []) as Array<{
    id?: string | null;
    pedido_id?: string | null;
    tipo?: string | null;
    valor?: number | null;
    estornado_de_id?: string | null;
  }>;

  const reversedIds = new Set<string>();
  for (const row of rows) {
    if (row.estornado_de_id) {
      reversedIds.add(String(row.estornado_de_id));
    }
  }

  for (const row of rows) {
    const pid = row.pedido_id ? String(row.pedido_id) : null;
    if (!pid) continue;
    if (row.tipo !== 'entrada') continue;
    if (row.id && reversedIds.has(String(row.id))) continue;
    map.set(pid, roundMoney((map.get(pid) || 0) + Math.max(0, Number(row.valor) || 0)));
  }

  return { ok: true, map };
}

export async function registrarPagamentoFiado(
  params: {
    clienteId: string;
    pedidoId?: string | null;
    valor: number;
    data: string;
    observacao?: string | null;
    formaPagamentoLabel?: string | null;
  },
  currentUser?: UsuarioEquipe | null
): Promise<
  FinanceApiResult<{
    valorRecebido: number;
    saldoAnterior: number;
    novoSaldoDevedor: number;
    pedidosQuitados: string[];
    pedidosParciais: string[];
    formaPagamentoLabel: string;
    dataPagamento: string;
  }>
> {
  const valorRecebido = roundMoney(params.valor);
  if (!valorRecebido || valorRecebido <= 0) {
    return {
      ok: false,
      error: { message: 'Informe um valor recebido maior que zero.', details: null },
    };
  }

  const effectiveDate = params.data || getHojeLocalISO();
  const formaLabel = params.formaPagamentoLabel?.trim() || 'Pix';
  const obsRaw = params.observacao?.trim() || null;
  const obs = obsRaw
    ? obsRaw.toLowerCase().includes(formaLabel.toLowerCase())
      ? obsRaw
      : `${formaLabel} • ${obsRaw}`
    : params.formaPagamentoLabel?.trim() || null;

  try {
    const empIdFiadoCtx = getActiveEmpresaId();
    let cliQuery = supabase
      .from('clientes')
      .select('id, nome, saldo_devedor')
      .eq('id', params.clienteId)
      .limit(1);
    if (empIdFiadoCtx) {
      cliQuery = cliQuery.eq('empresa_id', empIdFiadoCtx);
    }
    const { data: cliData, error: cliErr } = await cliQuery.maybeSingle();

    if (cliErr) {
      return { ok: false, error: extractSupabaseError(cliErr) };
    }
    if (!cliData) {
      return {
        ok: false,
        error: { message: 'Cliente revenda não encontrado.', details: null },
      };
    }

    // Buscar pedidos de fiado em aberto para vincular pedido_id corretamente
    let candidateOrdersQuery = supabase
      .from('pedidos')
      .select('id, valor_total, status, status_pagamento, forma_pagamento, data_entrega, created_at')
      .eq('cliente_id', params.clienteId)
      .neq('status', 'cancelado');
    if (empIdFiadoCtx) {
      candidateOrdersQuery = candidateOrdersQuery.eq('empresa_id', empIdFiadoCtx);
    }

    if (params.pedidoId) {
      candidateOrdersQuery = candidateOrdersQuery.eq('id', params.pedidoId);
    } else {
      candidateOrdersQuery = candidateOrdersQuery
        .order('data_entrega', { ascending: true, nullsFirst: false })
        .order('created_at', { ascending: true });
    }

    const { data: rawOrders, error: ordersErr } = await candidateOrdersQuery;
    if (ordersErr) {
      return { ok: false, error: extractSupabaseError(ordersErr) };
    }

    const fiadoOrders = (
      (rawOrders || []) as Array<{
        id: string;
        valor_total: number | null;
        status: string;
        status_pagamento: string | null;
        forma_pagamento: string | null;
        data_entrega: string | null;
        created_at: string;
      }>
    ).filter((o) => {
      if (params.pedidoId) return o.id === params.pedidoId;
      if (o.status === 'cancelado' || o.status_pagamento === 'cancelado') return false;
      if (o.status_pagamento === 'pago') return false;
      return (
        o.status_pagamento === 'fiado' ||
        o.status_pagamento === 'parcial' ||
        o.forma_pagamento === 'fiado'
      );
    });

    const pedidoIds = fiadoOrders.map((o) => o.id);
    const entradasRes = await fetchActiveEntradasByPedidoIds(pedidoIds);
    if (!entradasRes.ok && entradasRes.error) {
      return { ok: false, error: entradasRes.error };
    }

    const paidMap = entradasRes.map;
    const allocations: Array<{
      pedidoId: string | null;
      valor: number;
      valorTotalPedido: number;
    }> = [];

    let remaining = valorRecebido;

    for (const order of fiadoOrders) {
      if (remaining <= 0) break;
      const valorTotal = roundMoney(Math.max(0, Number(order.valor_total) || 0));
      const jaPago = paidMap.get(order.id) || 0;
      const aberto = roundMoney(Math.max(0, valorTotal - jaPago));

      if (params.pedidoId) {
        // Pagamento explícito vinculado ao pedido escolhido
        const alocado = roundMoney(remaining);
        allocations.push({
          pedidoId: order.id,
          valor: alocado,
          valorTotalPedido: valorTotal,
        });
        remaining = 0;
        break;
      }

      if (aberto <= 0) continue;
      const alocado = roundMoney(Math.min(remaining, aberto));
      if (alocado <= 0) continue;

      allocations.push({
        pedidoId: order.id,
        valor: alocado,
        valorTotalPedido: valorTotal,
      });
      remaining = roundMoney(Math.max(0, remaining - alocado));
    }

    // Saldo residual sem pedido vinculado (ex.: dívida legada ou pagamento excedente)
    if (remaining > 0) {
      allocations.push({
        pedidoId: params.pedidoId || null,
        valor: roundMoney(remaining),
        valorTotalPedido: 0,
      });
    }

    const pedidosQuitados: string[] = [];
    const pedidosParciais: string[] = [];

    for (const alloc of allocations) {
      const descricaoBase = alloc.pedidoId
        ? `Recebimento fiado - ${cliData.nome} (Pedido #${alloc.pedidoId.slice(0, 8)})`
        : `Recebimento fiado - ${cliData.nome}`;
      const descricao = obs ? `${descricaoBase} (${obs})` : descricaoBase;

      const { error: ledErr } = await supabase.from('revenda_pagamentos').insert([
        {
          cliente_id: params.clienteId,
          pedido_id: alloc.pedidoId,
          tipo_lancamento: 'pagamento',
          valor: alloc.valor,
          data_pagamento: effectiveDate,
          observacoes: obs,
        },
      ]);

      if (ledErr) {
        return { ok: false, error: extractSupabaseError(ledErr) };
      }

      const empIdFiado = getActiveEmpresaId();
      const { error: extErr } = await supabase.from('movimentacoes_financeiras').insert([
        {
          ...(empIdFiado ? { empresa_id: empIdFiado } : {}),
          tipo: 'entrada',
          conta_financeira: 'mercadorias',
          componente: 'mercadorias',
          categoria: 'Recebimento Fiado',
          descricao,
          valor: alloc.valor,
          data_movimentacao: effectiveDate,
          pedido_id: alloc.pedidoId,
          origem_lancamento: 'manual',
          estornado_de_id: null,
          usuario_id: currentUser?.id || null,
        },
      ]);

      if (extErr) {
        return { ok: false, error: extractSupabaseError(extErr) };
      }

      if (alloc.pedidoId && alloc.valorTotalPedido > 0) {
        // Recalcula o total real de entradas ativas vinculadas ao pedido_id
        const recheckRes = await fetchActiveEntradasByPedidoIds([alloc.pedidoId]);
        const totalPagoPedido = recheckRes.ok
          ? recheckRes.map.get(alloc.pedidoId) || 0
          : roundMoney((paidMap.get(alloc.pedidoId) || 0) + alloc.valor);

        paidMap.set(alloc.pedidoId, totalPagoPedido);

        const nextStatusPagamento: PaymentStatus =
          totalPagoPedido + 0.009 >= alloc.valorTotalPedido ? 'pago' : 'parcial';

        const { error: pedUpdErr } = await supabase
          .from('pedidos')
          .update({ status_pagamento: nextStatusPagamento })
          .eq('id', alloc.pedidoId);

        if (pedUpdErr) {
          return { ok: false, error: extractSupabaseError(pedUpdErr) };
        }

        if (nextStatusPagamento === 'pago') {
          if (!pedidosQuitados.includes(alloc.pedidoId)) {
            pedidosQuitados.push(alloc.pedidoId);
          }
        } else if (!pedidosParciais.includes(alloc.pedidoId)) {
          pedidosParciais.push(alloc.pedidoId);
        }
      }
    }

    const saldoAnterior = roundMoney(Math.max(0, Number(cliData.saldo_devedor) || 0));
    const novoSaldoDevedor = Math.max(0, roundMoney(saldoAnterior - valorRecebido));

    const { error: cliUpdErr } = await supabase
      .from('clientes')
      .update({ saldo_devedor: novoSaldoDevedor })
      .eq('id', params.clienteId);

    if (cliUpdErr) {
      return { ok: false, error: extractSupabaseError(cliUpdErr) };
    }

    return {
      ok: true,
      data: {
        valorRecebido,
        saldoAnterior,
        novoSaldoDevedor,
        pedidosQuitados,
        pedidosParciais,
        formaPagamentoLabel: formaLabel,
        dataPagamento: effectiveDate,
      },
    };
  } catch (err: any) {
    return {
      ok: false,
      error: extractSupabaseError(err, 'Erro ao registrar recebimento de fiado'),
    };
  }
}

export async function classificarLancamentoExtrato(
  lancamentoId: string,
  conta: FinancialAccount
): Promise<FinanceApiResult<null>> {
  try {
    const { data: movRow } = await supabase
      .from('movimentacoes_financeiras')
      .select('tipo')
      .eq('id', lancamentoId)
      .limit(1)
      .maybeSingle();

    const componente =
      conta === 'mercadorias'
        ? 'mercadorias'
        : movRow?.tipo === 'entrada'
          ? 'taxa_entrega'
          : 'custo_entrega';

    const { error } = await supabase
      .from('movimentacoes_financeiras')
      .update({ conta_financeira: conta, componente })
      .eq('id', lancamentoId);

    if (error) {
      return { ok: false, error: extractSupabaseError(error) };
    }
    return { ok: true, data: null };
  } catch (err: any) {
    return {
      ok: false,
      error: extractSupabaseError(err, 'Erro ao classificar lançamento'),
    };
  }
}

export async function syncDeliveredOrderDeliveryCost(params: {
  order: Pick<Pedido, 'id' | 'cliente_nome' | 'status'> & {
    data_entrega?: string | null;
    empresa_id?: string | null;
  };
  tipoEntregador: DeliveryOwnerType;
  custoEntrega: number;
  currentUser?: UsuarioEquipe | null;
}): Promise<FinanceApiResult<null>> {
  const { order, tipoEntregador, currentUser } = params;
  if (order.status !== 'entregue') {
    return { ok: true, data: null };
  }

  const nextCost =
    tipoEntregador === 'proprio'
      ? 0
      : roundMoney(Math.max(0, Number(params.custoEntrega) || 0));
  const empIdCusto = order.empresa_id || getActiveEmpresaId();

  try {
    let query = supabase
      .from('financeiro_extrato')
      .select('*')
      .eq('pedido_id', order.id)
      .eq('conta_financeira', 'entregas');
    if (empIdCusto) {
      query = query.eq('empresa_id', empIdCusto);
    }

    let { data, error } = await query;
    if (
      error &&
      empIdCusto &&
      (String(error.code || '') === '42703' ||
        String(error.message || '').toLowerCase().includes('empresa_id'))
    ) {
      const retry = await supabase
        .from('financeiro_extrato')
        .select('*')
        .eq('pedido_id', order.id)
        .eq('conta_financeira', 'entregas');
      data = retry.data;
      error = retry.error;
    }

    if (error) {
      return { ok: false, error: extractSupabaseError(error) };
    }

    const rows = (data || []) as FinanceiroExtratoRow[];
    const reversedIds = new Set(
      rows.map((r) => r.estornado_de_id).filter((id): id is string => Boolean(id))
    );
    const activeCosts = rows.filter(
      (r) => r.tipo === 'saida' && !reversedIds.has(r.id)
    );
    const currentSum = roundMoney(
      activeCosts.reduce((s, r) => s + (Number(r.valor) || 0), 0)
    );

    if (Math.abs(currentSum - nextCost) <= 0.009) {
      return { ok: true, data: null };
    }

    const movDate = extractLocalISODate(order.data_entrega) || getHojeLocalISO();

    if (activeCosts.length > 0) {
      const estornos = activeCosts.map((orig) => ({
        ...(empIdCusto ? { empresa_id: empIdCusto } : {}),
        tipo: 'estorno' as const,
        conta_financeira: 'entregas' as const,
        componente: 'custo_entrega' as const,
        categoria: 'Estorno',
        descricao: `Estorno: ${orig.descricao} — Ajuste de entrega (Próprio vs MotoUber)`,
        valor: roundMoney(Number(orig.valor) || 0),
        data_movimentacao: movDate,
        pedido_id: order.id,
        origem_lancamento: 'estorno_manual',
        estornado_de_id: orig.id,
        usuario_id: currentUser?.id || null,
      }));

      const { error: estErr } = await supabase
        .from('movimentacoes_financeiras')
        .insert(estornos);
      if (estErr) {
        return { ok: false, error: extractSupabaseError(estErr) };
      }
    }

    if (nextCost > 0) {
      const { error: insErr } = await supabase.from('movimentacoes_financeiras').insert([
        {
          ...(empIdCusto ? { empresa_id: empIdCusto } : {}),
          tipo: 'saida',
          conta_financeira: 'entregas',
          componente: 'custo_entrega',
          categoria: 'MotoUber',
          descricao: `MotoUber Pedido #${order.id.slice(0, 8)} - ${order.cliente_nome}`,
          valor: nextCost,
          data_movimentacao: movDate,
          pedido_id: order.id,
          origem_lancamento: 'manual',
          estornado_de_id: null,
          usuario_id: currentUser?.id || null,
        },
      ]);
      if (insErr) {
        return { ok: false, error: extractSupabaseError(insErr) };
      }
    }

    return { ok: true, data: null };
  } catch (err: any) {
    return {
      ok: false,
      error: extractSupabaseError(err, 'Erro ao sincronizar custo de entrega no extrato'),
    };
  }
}

