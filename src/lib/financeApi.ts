import { supabase } from './supabase';
import { todayISO } from './format';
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

export async function fetchFinanceiroValorEstoque(): Promise<
  FinanceApiResult<FinanceiroValorEstoque>
> {
  try {
    const { data, error } = await supabase
      .from('financeiro_valor_estoque')
      .select('valor_total_venda, total_unidades_estoque')
      .limit(1)
      .maybeSingle();

    if (!error && data) {
      return {
        ok: true,
        data: {
          valor_total_venda: roundMoney(Number((data as any).valor_total_venda) || 0),
          total_unidades_estoque: Math.max(
            0,
            Math.round(Number((data as any).total_unidades_estoque) || 0)
          ),
        },
      };
    }

    const { data: prodsData, error: prodsErr } = await supabase
      .from('produtos')
      .select('preco_venda, estoque_atual, tipo_produto, ativo');

    if (prodsErr) {
      return { ok: false, error: extractSupabaseError(prodsErr) };
    }

    let valorTotalVenda = 0;
    let totalUnidades = 0;
    for (const p of (prodsData || []) as Array<{
      preco_venda?: number | null;
      estoque_atual?: number | null;
      tipo_produto?: string | null;
      ativo?: boolean | null;
    }>) {
      if (p.ativo === false || p.tipo_produto === 'kit') continue;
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

export async function fetchFinanceiroSaldos(): Promise<
  FinanceApiResult<FinanceiroSaldos>
> {
  try {
    const [saldosViewRes, fiadoViewRes, extratoRes, clientesRes] = await Promise.all([
      supabase.from('financeiro_saldos').select('*'),
      supabase.from('financeiro_saldos_fiado').select('saldo_aberto'),
      supabase
        .from('financeiro_extrato')
        .select('id, tipo, conta_financeira, descricao, valor, estornado_de_id'),
      supabase
        .from('clientes')
        .select('saldo_devedor')
        .eq('tipo_cliente', 'revenda'),
    ]);

    if (extratoRes.error) {
      return { ok: false, error: extractSupabaseError(extratoRes.error) };
    }
    if (clientesRes.error) {
      return { ok: false, error: extractSupabaseError(clientesRes.error) };
    }

    const computed = computeFinanceiroSaldos(
      (extratoRes.data || []) as FinanceiroExtratoRow[],
      (clientesRes.data || []) as Array<{ saldo_devedor?: number | null }>
    );

    let saldoMercadorias = computed.saldo_mercadorias;
    let saldoEntregas = computed.saldo_entregas;

    if (!saldosViewRes.error && Array.isArray(saldosViewRes.data) && saldosViewRes.data.length > 0) {
      const rows = saldosViewRes.data as Array<Record<string, any>>;
      const byAccount = new Map<string, Record<string, any>>();
      for (const r of rows) {
        if (r.conta_financeira) {
          byAccount.set(String(r.conta_financeira).trim().toLowerCase(), r);
        }
      }
      const mercRow = byAccount.get('mercadorias');
      const entRow = byAccount.get('entregas');
      if (mercRow && mercRow.saldo_atual !== undefined && mercRow.saldo_atual !== null) {
        saldoMercadorias = roundMoney(Number(mercRow.saldo_atual) || 0);
      }
      if (entRow && entRow.saldo_atual !== undefined && entRow.saldo_atual !== null) {
        saldoEntregas = roundMoney(Number(entRow.saldo_atual) || 0);
      }
    }

    let totalAReceber = computed.total_a_receber;
    if (!fiadoViewRes.error && Array.isArray(fiadoViewRes.data)) {
      const viewSum = roundMoney(
        (fiadoViewRes.data as Array<{ saldo_aberto?: number | null }>).reduce(
          (sum, row) => sum + Math.max(0, Number(row.saldo_aberto) || 0),
          0
        )
      );
      totalAReceber = viewSum;
    }

    return {
      ok: true,
      data: {
        ...computed,
        saldo_mercadorias: saldoMercadorias,
        saldo_entregas: saldoEntregas,
        resultado_total: roundMoney(saldoMercadorias + saldoEntregas),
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

    const [extratoRes, estornosRes] = await Promise.all([
      query,
      supabase
        .from('financeiro_extrato')
        .select('estornado_de_id')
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
        ? supabase.from('usuarios_equipe').select('id, nome').in('id', userIds)
        : Promise.resolve({ data: [], error: null }),
      pedidoIds.length > 0
        ? supabase
            .from('pedidos')
            .select('id, cliente_nome, data_entrega')
            .in('id', pedidoIds)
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

export async function fetchFinanceiroSaldosFiado(): Promise<
  FinanceApiResult<FinanceiroSaldoFiado[]>
> {
  try {
    const [clientsRes, ledgerRes, ordersRes] = await Promise.all([
      supabase
        .from('clientes')
        .select('id, nome, telefone, data_ultima_entrega, saldo_devedor')
        .eq('tipo_cliente', 'revenda')
        .order('saldo_devedor', { ascending: false }),
      supabase
        .from('revenda_pagamentos')
        .select('id, created_at, cliente_id, pedido_id, tipo_lancamento, valor, data_pagamento, observacoes'),
      supabase
        .from('pedidos')
        .select('id, cliente_id, status, status_pagamento, forma_pagamento, valor_produtos, taxa_entrega, valor_total')
        .neq('status', 'cancelado'),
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
      if (o.status_pagamento !== 'fiado' && o.forma_pagamento !== 'fiado') continue;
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
  clienteId: string
): Promise<FinanceApiResult<FinanceiroSaldoFiado | null>> {
  try {
    const [cliRes, ledgerRes, ordersRes] = await Promise.all([
      supabase
        .from('clientes')
        .select('id, nome, telefone, data_ultima_entrega, saldo_devedor')
        .eq('id', clienteId)
        .limit(1)
        .maybeSingle(),
      supabase
        .from('revenda_pagamentos')
        .select('id, created_at, cliente_id, pedido_id, tipo_lancamento, valor, data_pagamento, observacoes')
        .eq('cliente_id', clienteId)
        .order('created_at', { ascending: false }),
      supabase
        .from('pedidos')
        .select('id, cliente_id, status, status_pagamento, forma_pagamento, valor_produtos, taxa_entrega, valor_total, data_entrega, created_at')
        .eq('cliente_id', clienteId)
        .neq('status', 'cancelado'),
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
      (o) => o.status_pagamento === 'fiado' || o.forma_pagamento === 'fiado'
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
  clienteId: string
): Promise<FinanceApiResult<RevendaPagamento[]>> {
  try {
    const { data, error } = await supabase
      .from('revenda_pagamentos')
      .select('id, created_at, cliente_id, pedido_id, tipo_lancamento, valor, data_pagamento, observacoes')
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
  clienteId: string
): Promise<FinanceApiResult<Pedido[]>> {
  try {
    const { data, error } = await supabase
      .from('pedidos')
      .select(
        'id, created_at, cliente_id, cliente_nome, status, forma_pagamento, status_pagamento, valor_produtos, taxa_entrega, valor_total, data_entrega, observacoes'
      )
      .eq('cliente_id', clienteId)
      .neq('status', 'cancelado')
      .order('data_entrega', { ascending: false })
      .order('created_at', { ascending: false });

    if (error) {
      return { ok: false, error: extractSupabaseError(error) };
    }

    const rows = ((data || []) as Pedido[]).filter(
      (o) => o.status_pagamento === 'fiado' || o.forma_pagamento === 'fiado'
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
}): Promise<FinanceApiResult<FinanceiroResultadoEntrega[]>> {
  try {
    let pedidosQuery = supabase
      .from('pedidos')
      .select(
        'id, created_at, data_entrega, cliente_id, cliente_nome, status, forma_pagamento, status_pagamento, vendedor_id, valor_produtos, taxa_entrega'
      )
      .order('data_entrega', { ascending: false })
      .order('created_at', { ascending: false });

    if (options?.pedidoIds && options.pedidoIds.length > 0) {
      pedidosQuery = pedidosQuery.in('id', options.pedidoIds);
    }
    if (options?.limit && options.limit > 0) {
      pedidosQuery = pedidosQuery.limit(options.limit);
    }

    let extratoQuery = supabase
      .from('financeiro_extrato')
      .select('*')
      .eq('conta_financeira', 'entregas')
      .not('pedido_id', 'is', null);

    if (options?.pedidoIds && options.pedidoIds.length > 0) {
      extratoQuery = extratoQuery.in('pedido_id', options.pedidoIds);
    }

    const [pedRes, extRes] = await Promise.all([pedidosQuery, extratoQuery]);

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

export async function fetchPedidoFinanceiroInfo(pedidoId: string): Promise<
  FinanceApiResult<{
    resultado: FinanceiroResultadoEntrega | null;
    lancamentos: FinanceiroExtratoItem[];
  }>
> {
  try {
    const [pedRes, extratoRes] = await Promise.all([
      supabase
        .from('pedidos')
        .select(
          'id, created_at, data_entrega, cliente_id, cliente_nome, status, forma_pagamento, status_pagamento, vendedor_id, valor_produtos, taxa_entrega'
        )
        .eq('id', pedidoId)
        .limit(1)
        .maybeSingle(),
      fetchFinanceiroExtrato({ pedidoId }),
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
    const { data, error } = await supabase
      .from('financeiro_extrato')
      .insert([
        {
          tipo: params.tipo,
          conta_financeira: params.conta,
          categoria: params.categoria?.trim() || null,
          descricao: fullDesc,
          valor: numericVal,
          data_movimentacao: params.data || todayISO(),
          pedido_id: params.pedidoId || null,
          estornado_de_id: null,
          motivo_estorno: null,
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
      error: extractSupabaseError(err, 'Erro ao registrar movimentação em financeiro_extrato'),
    };
  }
}

export interface OrderCompletionParams {
  pedidoId: string;
  modoPagamento?: OrderCompletionMode;
  formaPagamento?: PaymentMethod;
  tipoEntregador?: DeliveryOwnerType;
  custoEntrega?: number;
  custoCategoria?: string;
}

export interface OrderCompletionResult {
  ok: boolean;
  already_reconciled?: boolean;
  pedido_id: string;
  modo: OrderCompletionMode;
  forma_pagamento: PaymentMethod;
  status_pagamento: PaymentStatus;
  valor_total: number;
  mercadorias_caixa?: number;
  entregas_caixa?: number;
  custo_entrega?: number;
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
    const [orderRes, extratoRes, ledgerRes] = await Promise.all([
      supabase
        .from('pedidos')
        .select(
          'id, cliente_id, cliente_nome, status, forma_pagamento, status_pagamento, valor_produtos, taxa_entrega, valor_total, data_entrega'
        )
        .eq('id', params.pedidoId)
        .limit(1)
        .maybeSingle(),
      supabase
        .from('financeiro_extrato')
        .select('*')
        .eq('pedido_id', params.pedidoId),
      supabase
        .from('revenda_pagamentos')
        .select('id, valor, tipo_lancamento')
        .eq('pedido_id', params.pedidoId)
        .eq('tipo_lancamento', 'entrega_fiado'),
    ]);

    if (orderRes.error) {
      return { ok: false, error: extractSupabaseError(orderRes.error) };
    }
    if (!orderRes.data) {
      return {
        ok: false,
        error: { message: 'Pedido não encontrado.', details: null },
      };
    }
    if (extratoRes.error) {
      return { ok: false, error: extractSupabaseError(extratoRes.error) };
    }
    if (ledgerRes.error) {
      return { ok: false, error: extractSupabaseError(ledgerRes.error) };
    }

    const order = orderRes.data as Pedido;
    const existingExtrato = (extratoRes.data || []) as FinanceiroExtratoRow[];
    const existingFiadoRows = (ledgerRes.data || []) as Array<{
      id: string;
      valor: number;
    }>;

    const resolvedModo: OrderCompletionMode =
      params.modoPagamento ??
      (order.status_pagamento === 'fiado' || order.forma_pagamento === 'fiado'
        ? 'fiado'
        : 'total');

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

    const valorProdutos = roundMoney(Math.max(0, Number(order.valor_produtos) || 0));
    const taxaEntrega = roundMoney(Math.max(0, Number(order.taxa_entrega) || 0));
    const valorTotal = roundMoney(Math.max(0, Number(order.valor_total) || valorProdutos + taxaEntrega));
    const movDate = todayISO();

    const reversedIds = new Set(
      existingExtrato
        .map((r) => r.estornado_de_id)
        .filter((id): id is string => Boolean(id))
    );
    const activeEntries = existingExtrato.filter(
      (r) => r.tipo === 'entrada' && !reversedIds.has(r.id)
    );

    let alreadyReconciled = false;
    let mercadoriasCaixa = 0;
    let entregasCaixa = 0;

    if (effectivePayStatus === 'pago') {
      if (activeEntries.length > 0) {
        alreadyReconciled = true;
      } else {
        const rowsToInsert: Array<Record<string, unknown>> = [];

        if (valorProdutos > 0) {
          mercadoriasCaixa = valorProdutos;
          rowsToInsert.push({
            tipo: 'entrada',
            conta_financeira: 'mercadorias',
            categoria: 'Venda de Mercadorias',
            descricao: `Pedido #${order.id.slice(0, 8)} - ${order.cliente_nome} (Mercadorias)`,
            valor: valorProdutos,
            data_movimentacao: movDate,
            pedido_id: order.id,
            estornado_de_id: null,
            motivo_estorno: null,
            usuario_id: currentUser?.id || null,
          });
        }

        if (taxaEntrega > 0) {
          entregasCaixa = taxaEntrega;
          rowsToInsert.push({
            tipo: 'entrada',
            conta_financeira: 'entregas',
            categoria: 'Taxa de Entrega',
            descricao: `Pedido #${order.id.slice(0, 8)} - ${order.cliente_nome} (Taxa Entrega)`,
            valor: taxaEntrega,
            data_movimentacao: movDate,
            pedido_id: order.id,
            estornado_de_id: null,
            motivo_estorno: null,
            usuario_id: currentUser?.id || null,
          });
        }

        if (rowsToInsert.length > 0) {
          const { error: insErr } = await supabase
            .from('financeiro_extrato')
            .insert(rowsToInsert);
          if (insErr) {
            return { ok: false, error: extractSupabaseError(insErr) };
          }
        }
      }

      // Se o pedido havia sido lançado originalmente como fiado e foi pago na entrega, remove a dívida pendente dele
      if (existingFiadoRows.length > 0 && order.cliente_id) {
        const totalFiadoAnterior = roundMoney(
          existingFiadoRows.reduce((s, r) => s + (Number(r.valor) || 0), 0)
        );
        const { error: delLedErr } = await supabase
          .from('revenda_pagamentos')
          .delete()
          .eq('pedido_id', order.id)
          .eq('tipo_lancamento', 'entrega_fiado');

        if (delLedErr) {
          return { ok: false, error: extractSupabaseError(delLedErr) };
        }

        if (totalFiadoAnterior > 0) {
          const { data: cliData, error: cliErr } = await supabase
            .from('clientes')
            .select('id, saldo_devedor')
            .eq('id', order.cliente_id)
            .limit(1)
            .maybeSingle();
          if (cliErr) {
            return { ok: false, error: extractSupabaseError(cliErr) };
          }
          if (cliData) {
            const nextDebt = Math.max(
              0,
              roundMoney((Number(cliData.saldo_devedor) || 0) - totalFiadoAnterior)
            );
            const { error: updDebtErr } = await supabase
              .from('clientes')
              .update({ saldo_devedor: nextDebt })
              .eq('id', order.cliente_id);
            if (updDebtErr) {
              return { ok: false, error: extractSupabaseError(updDebtErr) };
            }
          }
        }
      }
    } else {
      // Pedido entregue em Fiado: nunca gera entrada no caixa
      if (activeEntries.length > 0) {
        const estornoRes = await estornarPedidoNoFinanceiro(
          order.id,
          'Alteração para Fiado na conclusão da entrega',
          currentUser
        );
        if (!estornoRes.ok) {
          return { ok: false, error: estornoRes.error };
        }
      }

      if (existingFiadoRows.length === 0 && order.cliente_id) {
        const { data: cliData, error: cliErr } = await supabase
          .from('clientes')
          .select('id, tipo_cliente, saldo_devedor')
          .eq('id', order.cliente_id)
          .limit(1)
          .maybeSingle();

        if (cliErr) {
          return { ok: false, error: extractSupabaseError(cliErr) };
        }
        if (!cliData || cliData.tipo_cliente !== 'revenda') {
          return {
            ok: false,
            error: {
              message: 'Pagamento em Fiado é exclusivo para clientes Revenda.',
              details: null,
            },
          };
        }

        const { error: ledErr } = await supabase.from('revenda_pagamentos').insert([
          {
            cliente_id: order.cliente_id,
            pedido_id: order.id,
            tipo_lancamento: 'entrega_fiado',
            valor: valorTotal,
            data_pagamento: order.data_entrega || movDate,
            observacoes: `Pedido #${order.id.slice(0, 8)} entregue em fiado`,
          },
        ]);
        if (ledErr) {
          return { ok: false, error: extractSupabaseError(ledErr) };
        }

        const nextDebt = roundMoney((Number(cliData.saldo_devedor) || 0) + valorTotal);
        const { error: updDebtErr } = await supabase
          .from('clientes')
          .update({ saldo_devedor: nextDebt })
          .eq('id', order.cliente_id);
        if (updDebtErr) {
          return { ok: false, error: extractSupabaseError(updDebtErr) };
        }
      }
    }

    const resolvedTipoEntregador: DeliveryOwnerType =
      params.tipoEntregador ??
      ((Number(params.custoEntrega) || 0) > 0 ? 'motouber' : 'proprio');
    const custoEntrega =
      resolvedTipoEntregador === 'proprio'
        ? 0
        : roundMoney(Math.max(0, Number(params.custoEntrega) || 0));

    const activeDeliveryCosts = existingExtrato.filter(
      (r) =>
        r.conta_financeira === 'entregas' &&
        r.tipo === 'saida' &&
        !reversedIds.has(r.id)
    );
    const activeCostSum = roundMoney(
      activeDeliveryCosts.reduce((s, r) => s + (Number(r.valor) || 0), 0)
    );

    if (Math.abs(activeCostSum - custoEntrega) > 0.009) {
      if (activeDeliveryCosts.length > 0) {
        const estornos = activeDeliveryCosts.map((orig) => ({
          tipo: 'estorno' as const,
          conta_financeira: 'entregas' as const,
          categoria: 'Estorno',
          descricao: `Estorno: ${orig.descricao}`,
          valor: roundMoney(Number(orig.valor) || 0),
          data_movimentacao: movDate,
          pedido_id: order.id,
          estornado_de_id: orig.id,
          motivo_estorno: 'Atualização de custo de entrega na conclusão',
          usuario_id: currentUser?.id || null,
        }));
        const { error: estErr } = await supabase
          .from('financeiro_extrato')
          .insert(estornos);
        if (estErr) {
          return { ok: false, error: extractSupabaseError(estErr) };
        }
      }

      if (custoEntrega > 0) {
        const defaultCat =
          resolvedTipoEntregador === 'motouber' ? 'MotoUber' : 'Uber / Frete';
        const { error: custoErr } = await supabase.from('financeiro_extrato').insert([
          {
            tipo: 'saida',
            conta_financeira: 'entregas',
            categoria: params.custoCategoria?.trim() || defaultCat,
            descricao: `${
              resolvedTipoEntregador === 'motouber' ? 'MotoUber' : 'Custo entrega'
            } Pedido #${order.id.slice(0, 8)} - ${order.cliente_nome}`,
            valor: custoEntrega,
            data_movimentacao: movDate,
            pedido_id: order.id,
            estornado_de_id: null,
            motivo_estorno: null,
            usuario_id: currentUser?.id || null,
          },
        ]);
        if (custoErr) {
          return { ok: false, error: extractSupabaseError(custoErr) };
        }
      }
    }

    const { error: orderUpdErr } = await supabase
      .from('pedidos')
      .update({
        status: 'entregue',
        forma_pagamento: effectiveMethod,
        status_pagamento: effectivePayStatus,
        tipo_entregador: resolvedTipoEntregador,
        custo_entrega: custoEntrega,
        ...(resolvedTipoEntregador === 'proprio' ? { entregador_id: null } : {}),
        entregue_em: new Date().toISOString(),
      })
      .eq('id', order.id);

    if (orderUpdErr) {
      return { ok: false, error: extractSupabaseError(orderUpdErr) };
    }

    if (order.cliente_id) {
      await supabase
        .from('clientes')
        .update({ data_ultima_entrega: movDate })
        .eq('id', order.cliente_id);
    }

    return {
      ok: true,
      data: {
        ok: true,
        already_reconciled: alreadyReconciled,
        pedido_id: order.id,
        modo: resolvedModo,
        forma_pagamento: effectiveMethod,
        status_pagamento: effectivePayStatus,
        valor_total: valorTotal,
        mercadorias_caixa: mercadoriasCaixa,
        entregas_caixa: entregasCaixa,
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
  options?: { onlyEntries?: boolean }
): Promise<FinanceApiResult<{ reversedCount: number }>> {
  const cleanMotivo = motivo.trim() || 'Cancelamento ou alteração de pedido';
  try {
    const { data, error } = await supabase
      .from('financeiro_extrato')
      .select('*')
      .eq('pedido_id', pedidoId);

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

    const today = todayISO();
    const estornosPayload = activeMovements.map((orig) => ({
      tipo: 'estorno' as const,
      conta_financeira: orig.conta_financeira ?? null,
      categoria: 'Estorno',
      descricao: `Estorno: ${orig.descricao}`,
      valor: roundMoney(Number(orig.valor) || 0),
      data_movimentacao: today,
      pedido_id: orig.pedido_id || pedidoId,
      estornado_de_id: orig.id,
      motivo_estorno: cleanMotivo,
      usuario_id: currentUser?.id || null,
    }));

    const { error: insErr } = await supabase
      .from('financeiro_extrato')
      .insert(estornosPayload);

    if (insErr) {
      return { ok: false, error: extractSupabaseError(insErr) };
    }

    return { ok: true, data: { reversedCount: estornosPayload.length } };
  } catch (err: any) {
    return {
      ok: false,
      error: extractSupabaseError(err, 'Erro ao estornar pedido no financeiro'),
    };
  }
}

export async function estornarLancamentoFinanceiro(
  lancamento: Pick<
    FinanceiroExtratoRow,
    'id' | 'tipo' | 'conta_financeira' | 'descricao' | 'valor' | 'pedido_id'
  >,
  motivo: string,
  currentUser?: UsuarioEquipe | null
): Promise<FinanceApiResult<FinanceiroExtratoRow | null>> {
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
    const { data: existingEstorno, error: checkErr } = await supabase
      .from('financeiro_extrato')
      .select('id')
      .eq('estornado_de_id', lancamento.id)
      .limit(1)
      .maybeSingle();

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

    const { data, error } = await supabase
      .from('financeiro_extrato')
      .insert([
        {
          tipo: 'estorno',
          conta_financeira: lancamento.conta_financeira ?? null,
          categoria: 'Estorno',
          descricao: `Estorno: ${lancamento.descricao}`,
          valor: roundMoney(Number(lancamento.valor) || 0),
          data_movimentacao: todayISO(),
          pedido_id: lancamento.pedido_id || null,
          estornado_de_id: lancamento.id,
          motivo_estorno: cleanMotivo,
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
      error: extractSupabaseError(err, 'Erro ao registrar estorno compensatório'),
    };
  }
}

export async function registrarPagamentoFiado(
  params: {
    clienteId: string;
    valor: number;
    data: string;
    observacao?: string | null;
  },
  currentUser?: UsuarioEquipe | null
): Promise<FinanceApiResult<{ valorRecebido: number; novoSaldoDevedor: number }>> {
  const valorRecebido = roundMoney(params.valor);
  if (!valorRecebido || valorRecebido <= 0) {
    return {
      ok: false,
      error: { message: 'Informe um valor recebido maior que zero.', details: null },
    };
  }

  const effectiveDate = params.data || todayISO();
  const obs = params.observacao?.trim() || null;

  try {
    const { data: cliData, error: cliErr } = await supabase
      .from('clientes')
      .select('id, nome, saldo_devedor')
      .eq('id', params.clienteId)
      .limit(1)
      .maybeSingle();

    if (cliErr) {
      return { ok: false, error: extractSupabaseError(cliErr) };
    }
    if (!cliData) {
      return {
        ok: false,
        error: { message: 'Cliente revenda não encontrado.', details: null },
      };
    }

    const { error: ledErr } = await supabase.from('revenda_pagamentos').insert([
      {
        cliente_id: params.clienteId,
        pedido_id: null,
        tipo_lancamento: 'pagamento',
        valor: valorRecebido,
        data_pagamento: effectiveDate,
        observacoes: obs,
      },
    ]);

    if (ledErr) {
      return { ok: false, error: extractSupabaseError(ledErr) };
    }

    const currentDebt = Number(cliData.saldo_devedor) || 0;
    const novoSaldoDevedor = Math.max(0, roundMoney(currentDebt - valorRecebido));

    const { error: cliUpdErr } = await supabase
      .from('clientes')
      .update({ saldo_devedor: novoSaldoDevedor })
      .eq('id', params.clienteId);

    if (cliUpdErr) {
      return { ok: false, error: extractSupabaseError(cliUpdErr) };
    }

    const descricao = obs
      ? `Recebimento fiado - ${cliData.nome} (${obs})`
      : `Recebimento fiado - ${cliData.nome}`;

    const { error: extErr } = await supabase.from('financeiro_extrato').insert([
      {
        tipo: 'entrada',
        conta_financeira: 'mercadorias',
        categoria: 'Recebimento Fiado',
        descricao,
        valor: valorRecebido,
        data_movimentacao: effectiveDate,
        pedido_id: null,
        estornado_de_id: null,
        motivo_estorno: null,
        usuario_id: currentUser?.id || null,
      },
    ]);

    if (extErr) {
      return { ok: false, error: extractSupabaseError(extErr) };
    }

    return {
      ok: true,
      data: { valorRecebido, novoSaldoDevedor },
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
    const { error } = await supabase
      .from('financeiro_extrato')
      .update({ conta_financeira: conta })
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
  order: Pick<Pedido, 'id' | 'cliente_nome' | 'status'>;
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

  try {
    const { data, error } = await supabase
      .from('financeiro_extrato')
      .select('*')
      .eq('pedido_id', order.id)
      .eq('conta_financeira', 'entregas');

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

    const movDate = todayISO();

    if (activeCosts.length > 0) {
      const estornos = activeCosts.map((orig) => ({
        tipo: 'estorno' as const,
        conta_financeira: 'entregas' as const,
        categoria: 'Estorno',
        descricao: `Estorno: ${orig.descricao}`,
        valor: roundMoney(Number(orig.valor) || 0),
        data_movimentacao: movDate,
        pedido_id: order.id,
        estornado_de_id: orig.id,
        motivo_estorno: 'Ajuste de entrega (Próprio vs MotoUber)',
        usuario_id: currentUser?.id || null,
      }));

      const { error: estErr } = await supabase
        .from('financeiro_extrato')
        .insert(estornos);
      if (estErr) {
        return { ok: false, error: extractSupabaseError(estErr) };
      }
    }

    if (nextCost > 0) {
      const { error: insErr } = await supabase.from('financeiro_extrato').insert([
        {
          tipo: 'saida',
          conta_financeira: 'entregas',
          categoria: 'MotoUber',
          descricao: `MotoUber Pedido #${order.id.slice(0, 8)} - ${order.cliente_nome}`,
          valor: nextCost,
          data_movimentacao: movDate,
          pedido_id: order.id,
          estornado_de_id: null,
          motivo_estorno: null,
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

