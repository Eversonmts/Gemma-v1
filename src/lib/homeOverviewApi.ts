import { supabase } from './supabase';
import {
  extractLocalISODate,
  formatarDataBR,
  formatBRL,
  getHojeLocalISO,
  shiftISO,
} from './format';
import {
  fetchFinanceiroExtrato,
  fetchFinanceiroSaldos,
  fetchFinanceiroValorEstoque,
  fetchResumoFiado,
  fetchVwResumoFiadoAll,
  roundMoney,
} from './financeApi';
import { UsuarioEquipe } from '../types/gema';

export interface HomeCashflowPoint {
  isoDate: string;
  label: string;
  entradas: number;
  saidas: number;
  saldo: number;
}

export interface HomeMonthlyDayPoint {
  isoDate: string;
  dayNumber: number;
  label: string;
  shortLabel: string;
  valorVendido: number;
  dinheiroRecebido: number;
  qtdProdutosKits: number;
  pedidosQtd: number;
}

export interface HomeMonthlySummary {
  monthLabel: string;
  monthPrefix: string;
  valorVendido: number;
  dinheiroRecebido: number;
  qtdProdutosKits: number;
  pedidosQtd: number;
  days: HomeMonthlyDayPoint[];
}

export interface HomePendingWeekItem {
  id: string;
  clienteNome: string;
  dataEntrega: string | null;
  status: string;
  valorTotal: number;
  qtdItens: number;
}

export interface HomeTaskDonuts {
  conciliacaoBancaria: number;
  caixaDeEntrada: number;
  contasAPagar: number;
  contasAReceber: number;
  atrasados: number;
  total: number;
}

export interface HomeReceivableItem {
  id: string;
  origem: 'crediario' | 'fiado';
  clienteNome: string;
  referencia: string;
  dataVencimento: string | null;
  valorAberto: number;
  atrasado: boolean;
}

export interface HomePayableItem {
  id: string;
  descricao: string;
  referencia: string;
  valor: number;
  status: string;
}

export interface HomeSubscriptionInfo {
  isInTrial: boolean;
  daysRemaining: number | null;
  statusAssinatura: string | null;
  statusFinanceiro: string | null;
}

export interface HomeOverviewData {
  todayISO: string;
  saldos: {
    saldoMercadorias: number;
    saldoEntregas: number;
    resultadoTotal: number;
    totalAReceber: number;
    valorEstoque: number;
    totalUnidadesEstoque: number;
    qtdPendenteClassificacao: number;
  };
  hoje: {
    entradas: number;
    saidas: number;
    saldoLiquido: number;
    pedidosQtd: number;
    pedidosValor: number;
    pedidosEmAnaliseQtd: number;
  };
  semana: {
    entradas: number;
    saidas: number;
    saldoLiquido: number;
    pedidosQtd: number;
    pedidosEntreguesQtd: number;
    pedidosValor: number;
  };
  tarefas: HomeTaskDonuts;
  cashflow30d: HomeCashflowPoint[];
  monthlySummary: HomeMonthlySummary;
  pendentesSemana: HomePendingWeekItem[];
  venceHoje: HomeReceivableItem[];
  atrasados: HomeReceivableItem[];
  aPagar: HomePayableItem[];
  hasFinanceAccess: boolean;
  deliveredError: string | null;
  loadErrors: string[];
}

export interface HomeCommandResultRow {
  label: string;
  sublabel?: string;
  value: string;
  tone?: 'default' | 'primary' | 'warning' | 'danger' | 'success';
}

export interface HomeCommandResult {
  query: string;
  title: string;
  summary: string;
  highlightLabel?: string;
  highlightValue?: string;
  rows: HomeCommandResultRow[];
  actionLabel?: string;
  actionTarget?:
    | 'financeiro'
    | 'financeiro_crediario'
    | 'financeiro_fiado'
    | 'financeiro_vendedores'
    | 'pedidos'
    | 'pedidos_analise'
    | 'clientes'
    | 'produtos'
    | 'painel';
}

function formatDayMonth(iso: string): string {
  const parts = iso.split('-');
  if (parts.length !== 3) return iso;
  return `${parts[2]}/${parts[1]}`;
}

const MONTH_NAMES_PT = [
  'Janeiro',
  'Fevereiro',
  'Março',
  'Abril',
  'Maio',
  'Junho',
  'Julho',
  'Agosto',
  'Setembro',
  'Outubro',
  'Novembro',
  'Dezembro',
];

function formatMonthLabel(year: number, monthIndex: number): string {
  return `${MONTH_NAMES_PT[monthIndex] || ''} de ${year}`.trim();
}

function sumOrderItemQuantities(raw: Record<string, any>): number {
  const items = raw.pedido_itens;
  if (!Array.isArray(items)) return 0;
  let total = 0;
  for (const item of items) {
    const qty = Number(item?.quantidade);
    if (Number.isFinite(qty) && qty > 0) {
      total += qty;
    }
  }
  return total;
}

function normalizeSearch(raw: string): string {
  return raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

function computeDaysRemaining(dateValue?: string | null): number | null {
  if (!dateValue) return null;
  const iso = extractLocalISODate(dateValue);
  if (!iso) return null;
  const today = getHojeLocalISO();
  const [ty, tm, td] = today.split('-').map(Number);
  const [ey, em, ed] = iso.split('-').map(Number);
  if (!ty || !tm || !td || !ey || !em || !ed) return null;
  const tMs = Date.UTC(ty, tm - 1, td);
  const eMs = Date.UTC(ey, em - 1, ed);
  return Math.max(0, Math.ceil((eMs - tMs) / 86_400_000));
}

/**
 * Consulta segura e isolada por empresa_id para determinar se a empresa ativa está em período de teste.
 * Faz fallback silencioso caso colunas opcionais (status_financeiro / data_fim_avaliacao) não existam no banco.
 */
export async function fetchTenantSubscriptionInfo(
  empresaId: string | null | undefined,
  fallbackStatusAssinatura?: string | null
): Promise<HomeSubscriptionInfo> {
  const fallbackTrial =
    String(fallbackStatusAssinatura || '').toLowerCase() === 'teste' ||
    String(fallbackStatusAssinatura || '').toLowerCase() === 'em_avaliacao';

  if (!empresaId) {
    return {
      isInTrial: fallbackTrial,
      daysRemaining: null,
      statusAssinatura: fallbackStatusAssinatura || null,
      statusFinanceiro: null,
    };
  }

  try {
    const { data, error } = await supabase
      .from('empresas')
      .select('id, status_assinatura, status_financeiro, data_fim_avaliacao, dias_avaliacao, proximo_vencimento')
      .eq('id', empresaId)
      .limit(1)
      .maybeSingle();

    if (error) {
      // Fallback para schemas legados sem status_financeiro/data_fim_avaliacao
      const retry = await supabase
        .from('empresas')
        .select('id, status_assinatura, proximo_vencimento')
        .eq('id', empresaId)
        .limit(1)
        .maybeSingle();

      if (retry.error || !retry.data) {
        return {
          isInTrial: fallbackTrial,
          daysRemaining: null,
          statusAssinatura: fallbackStatusAssinatura || null,
          statusFinanceiro: null,
        };
      }

      const st = String((retry.data as any).status_assinatura || '').toLowerCase();
      const isTrial = st === 'teste' || st === 'em_avaliacao';
      return {
        isInTrial: isTrial,
        daysRemaining: isTrial
          ? computeDaysRemaining((retry.data as any).proximo_vencimento)
          : null,
        statusAssinatura: (retry.data as any).status_assinatura ?? null,
        statusFinanceiro: null,
      };
    }

    if (!data) {
      return {
        isInTrial: fallbackTrial,
        daysRemaining: null,
        statusAssinatura: fallbackStatusAssinatura || null,
        statusFinanceiro: null,
      };
    }

    const row = data as Record<string, any>;
    const stAss = String(row.status_assinatura || '').toLowerCase();
    const stFin = String(row.status_financeiro || '').toLowerCase();
    const isTrial =
      stAss === 'teste' || stAss === 'em_avaliacao' || stFin === 'em_avaliacao';

    const endDate = row.data_fim_avaliacao || row.proximo_vencimento || null;
    const computedDays = computeDaysRemaining(endDate);
    const daysRemaining =
      computedDays !== null
        ? computedDays
        : typeof row.dias_avaliacao === 'number' && row.dias_avaliacao >= 0
          ? row.dias_avaliacao
          : null;

    return {
      isInTrial: isTrial,
      daysRemaining: isTrial ? daysRemaining : null,
      statusAssinatura: row.status_assinatura ?? null,
      statusFinanceiro: row.status_financeiro ?? null,
    };
  } catch {
    return {
      isInTrial: fallbackTrial,
      daysRemaining: null,
      statusAssinatura: fallbackStatusAssinatura || null,
      statusFinanceiro: null,
    };
  }
}

export async function fetchHomeOverviewData(params: {
  empresaId: string | null | undefined;
  currentUser: UsuarioEquipe;
  canSeeFinance: boolean;
  canSeeOrders: boolean;
  targetMonth?: string;
}): Promise<HomeOverviewData> {
  const { empresaId, currentUser, canSeeFinance, canSeeOrders, targetMonth } = params;
  const todayISO = getHojeLocalISO();
  const start30ISO = shiftISO(todayISO, -29);
  const start7ISO = shiftISO(todayISO, -6);
  const endWeekISO = shiftISO(todayISO, 6);

  const validTargetMonth =
    typeof targetMonth === 'string' && /^\d{4}-\d{2}$/.test(targetMonth.trim())
      ? targetMonth.trim()
      : todayISO.slice(0, 7);
  const [yearNum, monthNum] = validTargetMonth.split('-').map(Number);
  const monthIndex = Math.max(0, Math.min(11, (monthNum || 1) - 1));
  const monthPrefix = `${yearNum}-${String(monthIndex + 1).padStart(2, '0')}`;
  const daysInMonth = new Date(yearNum, monthIndex + 1, 0).getDate();
  const monthStartISO = `${monthPrefix}-01`;
  const monthEndISO = `${monthPrefix}-${String(daysInMonth).padStart(2, '0')}`;
  const monthStartTS = `${monthStartISO}T00:00:00`;
  const monthEndTS = `${monthEndISO}T23:59:59.999`;

  const isSellerOnly = currentUser.perfil === 'vendedor';
  const isDriverOnly = currentUser.perfil === 'entregador';
  const hasFinanceAccess = Boolean(canSeeFinance && !isSellerOnly && !isDriverOnly);

  const loadErrors: string[] = [];
  let deliveredError: string | null = null;
  const recordError = (scope: string, err: any, isDelivered = false) => {
    const msg =
      String(err?.message || '').trim() ||
      (typeof err === 'string' ? err : `Erro ao consultar ${scope}`);
    console.error(`[HomeOverview] Falha em ${scope} (empresa_id=${empresaId || 'ausente'}):`, err);
    loadErrors.push(`${scope}: ${msg}`);
    if (isDelivered) {
      deliveredError = msg;
    }
  };

  // Construção base do array de 30 dias
  const dayBuckets = new Map<string, HomeCashflowPoint>();
  for (let i = 29; i >= 0; i--) {
    const iso = shiftISO(todayISO, -i);
    dayBuckets.set(iso, {
      isoDate: iso,
      label: formatDayMonth(iso),
      entradas: 0,
      saidas: 0,
      saldo: 0,
    });
  }

  // Construção base dos dias do mês atual (Dia 1 .. Dia N)
  const monthlyDayBuckets = new Map<string, HomeMonthlyDayPoint>();
  for (let d = 1; d <= daysInMonth; d++) {
    const iso = `${monthPrefix}-${String(d).padStart(2, '0')}`;
    monthlyDayBuckets.set(iso, {
      isoDate: iso,
      dayNumber: d,
      label: `Dia ${d}`,
      shortLabel: String(d),
      valorVendido: 0,
      dinheiroRecebido: 0,
      qtdProdutosKits: 0,
      pedidosQtd: 0,
    });
  }

  let saldoMercadorias = 0;
  let saldoEntregas = 0;
  let resultadoTotal = 0;
  let totalAReceber = 0;
  let valorEstoque = 0;
  let totalUnidadesEstoque = 0;
  let qtdPendenteClassificacao = 0;

  let entradasHoje = 0;
  let saidasHoje = 0;
  let entradasSemana = 0;
  let saidasSemana = 0;

  const venceHoje: HomeReceivableItem[] = [];
  const atrasados: HomeReceivableItem[] = [];
  const aPagar: HomePayableItem[] = [];
  const pendentesSemana: HomePendingWeekItem[] = [];
  let contasAReceberCount = 0;
  let pedidosEmAnaliseQtd = 0;
  let chatsAguardandoQtd = 0;

  let pedidosHojeQtd = 0;
  let pedidosHojeValor = 0;
  let pedidosSemanaQtd = 0;
  let pedidosSemanaEntreguesQtd = 0;
  let pedidosSemanaValor = 0;

  const promises: Array<Promise<void>> = [];

  // 1) Pedidos ENTREGUES da empresa ativa para o mês selecionado (100% Supabase real)
  if (canSeeOrders && !empresaId) {
    recordError('pedidos entregues', 'Empresa ativa não identificada (empresa_id ausente).', true);
  }

  if (canSeeOrders && empresaId) {
    // 1a) Métricas do mês e gráfico diário — EXCLUSIVAMENTE status = 'entregue'
    promises.push(
      (async () => {
        try {
          const buildDeliveredQuery = (selectExpr: string, useEntregueEmFilter: boolean) => {
            let q = supabase
              .from('pedidos')
              .select(selectExpr)
              .eq('empresa_id', empresaId)
              .eq('status', 'entregue')
              .limit(2000);

            if (useEntregueEmFilter) {
              q = q.or(
                `and(entregue_em.gte.${monthStartTS},entregue_em.lte.${monthEndTS}),and(entregue_em.is.null,data_entrega.gte.${monthStartISO},data_entrega.lte.${monthEndISO})`
              );
            } else {
              q = q.gte('data_entrega', monthStartISO).lte('data_entrega', monthEndISO);
            }

            if (isSellerOnly) {
              q = q.eq('vendedor_id', currentUser.id);
            } else if (isDriverOnly) {
              q = q.eq('entregador_id', currentUser.id);
            }
            return q;
          };

          let { data, error } = await buildDeliveredQuery(
            'id, status, status_pagamento, valor_total, data_entrega, entregue_em, pedido_itens(quantidade)',
            true
          );

          if (error) {
            console.error(
              '[HomeOverview] Erro na query principal de pedidos entregues:',
              error
            );
            const retryWithoutItems = await buildDeliveredQuery(
              'id, status, status_pagamento, valor_total, data_entrega, entregue_em',
              true
            );
            if (!retryWithoutItems.error) {
              data = retryWithoutItems.data;
              error = null;
            } else {
              console.error(
                '[HomeOverview] Erro na query de pedidos entregues sem pedido_itens:',
                retryWithoutItems.error
              );
              const errMsg = String(retryWithoutItems.error.message || '').toLowerCase();
              const isMissingEntregueEm =
                String(retryWithoutItems.error.code || '') === '42703' ||
                errMsg.includes('entregue_em');
              if (isMissingEntregueEm) {
                const retryLegacy = await buildDeliveredQuery(
                  'id, status, status_pagamento, valor_total, data_entrega, pedido_itens(quantidade)',
                  false
                );
                data = retryLegacy.data;
                error = retryLegacy.error;
              } else {
                error = retryWithoutItems.error;
              }
            }
          }

          if (error) {
            recordError('pedidos entregues', error, true);
            return;
          }

          if (Array.isArray(data)) {
            for (const raw of data as Array<Record<string, any>>) {
              if (String(raw.status || '').toLowerCase() !== 'entregue') continue;
              const realDeliveryISO =
                extractLocalISODate(raw.entregue_em) ||
                extractLocalISODate(raw.data_entrega) ||
                '';
              if (!realDeliveryISO) {
                console.warn(
                  '[HomeOverview] Pedido entregue sem data real de entrega/conclusão ignorado:',
                  raw.id
                );
                continue;
              }
              if (!realDeliveryISO.startsWith(monthPrefix)) continue;

              const monthlyBucket = monthlyDayBuckets.get(realDeliveryISO);
              if (!monthlyBucket) continue;

              const val = Math.max(0, Number(raw.valor_total) || 0);
              const qtyItens = sumOrderItemQuantities(raw);
              const payStatus = String(raw.status_pagamento || '').toLowerCase();

              monthlyBucket.valorVendido = roundMoney(monthlyBucket.valorVendido + val);
              if (payStatus === 'pago') {
                monthlyBucket.dinheiroRecebido = roundMoney(
                  monthlyBucket.dinheiroRecebido + val
                );
              }
              monthlyBucket.qtdProdutosKits += qtyItens;
              monthlyBucket.pedidosQtd += 1;
            }
          }
        } catch (err) {
          recordError('pedidos entregues', err, true);
        }
      })()
    );

    // 1b) Resumo operacional de hoje / 7 dias e fallback da série 30d para perfis sem financeiro
    promises.push(
      (async () => {
        try {
          let recentQuery = supabase
            .from('pedidos')
            .select('id, status, valor_total, data_entrega, entregue_em, created_at, vendedor_id, entregador_id')
            .eq('empresa_id', empresaId)
            .neq('status', 'cancelado')
            .gte('created_at', `${start30ISO}T00:00:00`)
            .order('created_at', { ascending: false })
            .limit(1000);
          if (isSellerOnly) {
            recentQuery = recentQuery.eq('vendedor_id', currentUser.id);
          } else if (isDriverOnly) {
            recentQuery = recentQuery.eq('entregador_id', currentUser.id);
          }
          const { data, error } = await recentQuery;
          if (error) {
            recordError('resumo recente de pedidos', error);
            return;
          }
          if (Array.isArray(data)) {
            for (const raw of data as Array<Record<string, any>>) {
              const st = String(raw.status || '').toLowerCase();
              const val = Math.max(0, Number(raw.valor_total) || 0);
              const dateISO =
                st === 'entregue'
                  ? extractLocalISODate(raw.entregue_em) || extractLocalISODate(raw.data_entrega) || ''
                  : extractLocalISODate(raw.data_entrega) || '';

              if (st === 'entregue' && dateISO === todayISO) {
                pedidosHojeQtd += 1;
                pedidosHojeValor = roundMoney(pedidosHojeValor + val);
              }
              if (st === 'entregue' && dateISO >= start7ISO && dateISO <= todayISO) {
                pedidosSemanaQtd += 1;
                pedidosSemanaValor = roundMoney(pedidosSemanaValor + val);
                pedidosSemanaEntreguesQtd += 1;
              }
              if (!hasFinanceAccess && dateISO && dayBuckets.has(dateISO) && st === 'entregue') {
                const b = dayBuckets.get(dateISO)!;
                b.entradas = roundMoney(b.entradas + val);
                b.saldo = roundMoney(b.entradas - b.saidas);
              }
            }
          }
        } catch (err) {
          recordError('resumo recente de pedidos', err);
        }
      })()
    );

    // 1c) Pendentes da semana (e atrasados/sem data em aberto)
    promises.push(
      (async () => {
        try {
          const buildPendingQuery = (selectExpr: string) => {
            let q = supabase
              .from('pedidos')
              .select(selectExpr)
              .eq('empresa_id', empresaId)
              .in('status', ['pendente', 'em_rota', 'proxima', 'remarcar', 'em_analise', 'analise'])
              .order('data_entrega', { ascending: true, nullsFirst: false })
              .limit(120);
            if (isSellerOnly) {
              q = q.eq('vendedor_id', currentUser.id);
            } else if (isDriverOnly) {
              q = q.eq('entregador_id', currentUser.id);
            }
            return q;
          };

          let pendingRes = await buildPendingQuery(
            'id, status, valor_total, data_entrega, cliente_nome, clientes(nome), pedido_itens(quantidade)'
          );
          if (pendingRes.error) {
            console.error(
              '[HomeOverview] Erro ao buscar pendentes da semana com pedido_itens:',
              pendingRes.error
            );
            pendingRes = await buildPendingQuery(
              'id, status, valor_total, data_entrega, clientes(nome)'
            );
          }

          if (pendingRes.error) {
            recordError('pendentes da semana', pendingRes.error);
            return;
          }

          if (Array.isArray(pendingRes.data)) {
            for (const raw of pendingRes.data as Array<Record<string, any>>) {
              const dueISO = extractLocalISODate(raw.data_entrega) || null;
              if (dueISO && dueISO > endWeekISO) continue;
              const cliRel = raw.clientes;
              const clienteNome =
                String(raw.cliente_nome || '').trim() ||
                (cliRel && typeof cliRel === 'object' ? String(cliRel.nome || '').trim() : '') ||
                'Cliente';
              pendentesSemana.push({
                id: String(raw.id),
                clienteNome,
                dataEntrega: dueISO,
                status: String(raw.status || 'pendente').toLowerCase(),
                valorTotal: roundMoney(Math.max(0, Number(raw.valor_total) || 0)),
                qtdItens: sumOrderItemQuantities(raw),
              });
            }
          }
        } catch (err) {
          recordError('pendentes da semana', err);
        }
      })()
    );

    // 1d) Contagem real total de pedidos em análise
    promises.push(
      (async () => {
        try {
          let analiseCountQuery = supabase
            .from('pedidos')
            .select('id', { count: 'exact', head: true })
            .eq('empresa_id', empresaId)
            .in('status', ['em_analise', 'analise']);
          if (isSellerOnly) {
            analiseCountQuery = analiseCountQuery.eq('vendedor_id', currentUser.id);
          } else if (isDriverOnly) {
            analiseCountQuery = analiseCountQuery.eq('entregador_id', currentUser.id);
          }
          const { count, error } = await analiseCountQuery;
          if (error) {
            recordError('pedidos em análise', error);
            return;
          }
          if (typeof count === 'number') {
            pedidosEmAnaliseQtd = count;
          }
        } catch (err) {
          recordError('pedidos em análise', err);
        }
      })()
    );
  }

  // 2) Conversas aguardando atendimento humano (Caixa de entrada)
  if (!isDriverOnly && empresaId) {
    promises.push(
      (async () => {
        try {
          const { count, error } = await supabase
            .from('chat_conversas')
            .select('id', { count: 'exact', head: true })
            .eq('empresa_id', empresaId)
            .eq('status', 'aguardando_humano');
          if (error) {
            console.error('[HomeOverview] Erro ao consultar chat_conversas:', error);
            return;
          }
          if (typeof count === 'number') {
            chatsAguardandoQtd = count;
          }
        } catch (err) {
          console.error('[HomeOverview] Falha inesperada em chat_conversas:', err);
        }
      })()
    );
  }

  // 3) Dados financeiros reais (somente para quem possui permissão financeira)
  if (hasFinanceAccess) {
    promises.push(
      (async () => {
        const [saldosRes, fiadoResumoRes, estoqueRes, extratoRes] = await Promise.all([
          fetchFinanceiroSaldos(empresaId),
          fetchResumoFiado(empresaId),
          fetchFinanceiroValorEstoque(empresaId),
          fetchFinanceiroExtrato({ limit: 1000, empresaId }),
        ]);

        if (saldosRes.ok && saldosRes.data) {
          saldoMercadorias = saldosRes.data.saldo_mercadorias;
          saldoEntregas = saldosRes.data.saldo_entregas;
          resultadoTotal = saldosRes.data.resultado_total;
          totalAReceber = saldosRes.data.total_a_receber;
          qtdPendenteClassificacao = saldosRes.data.qtd_pendente_classificacao;
        }
        if (fiadoResumoRes.ok && fiadoResumoRes.data) {
          totalAReceber = fiadoResumoRes.data.total_a_receber;
        }
        if (estoqueRes.ok && estoqueRes.data) {
          valorEstoque = estoqueRes.data.valor_total_venda;
          totalUnidadesEstoque = estoqueRes.data.total_unidades_estoque;
        }

        if (extratoRes.ok && extratoRes.data) {
          const byId = new Map(extratoRes.data.map((r) => [r.id, r]));
          for (const row of extratoRes.data) {
            const iso =
              extractLocalISODate(row.data_movimentacao) ||
              extractLocalISODate(row.created_at) ||
              '';
            if (!iso) continue;
            const val = Math.max(0, Number(row.valor) || 0);
            const orig = row.estornado_de_id ? byId.get(row.estornado_de_id) : undefined;
            const isReversalOfExpense =
              row.tipo === 'estorno' &&
              (orig
                ? orig.tipo === 'saida'
                : /custo|despesa/i.test(row.descricao || ''));

            let deltaIn = 0;
            let deltaOut = 0;
            if (row.tipo === 'entrada') {
              deltaIn = val;
            } else if (row.tipo === 'saida') {
              deltaOut = val;
            } else if (row.tipo === 'estorno') {
              if (isReversalOfExpense) {
                deltaOut = -val;
              } else {
                deltaIn = -val;
              }
            }

            const bucket = dayBuckets.get(iso);
            if (bucket) {
              bucket.entradas = roundMoney(bucket.entradas + deltaIn);
              bucket.saidas = roundMoney(bucket.saidas + deltaOut);
              bucket.saldo = roundMoney(bucket.entradas - bucket.saidas);
            }

            if (iso === todayISO) {
              entradasHoje = roundMoney(entradasHoje + deltaIn);
              saidasHoje = roundMoney(saidasHoje + deltaOut);
            }
            if (iso >= start7ISO && iso <= todayISO) {
              entradasSemana = roundMoney(entradasSemana + deltaIn);
              saidasSemana = roundMoney(saidasSemana + deltaOut);
            }
          }
        }
      })()
    );

    // 4) Fiados abertos / vencidos / vencendo hoje
    promises.push(
      (async () => {
        const vwRes = await fetchVwResumoFiadoAll(empresaId);
        if (!vwRes.ok || !vwRes.data) {
          if (vwRes.error) {
            console.error('[HomeOverview] Erro ao consultar vw_resumo_fiado:', vwRes.error);
          }
          return;
        }
        let idxFiado = 0;
        for (const r of vwRes.data) {
          idxFiado += 1;
          const saldo = Math.max(0, Number(r.saldo_devedor) || 0);
          if (saldo <= 0.009) continue;
          const due = extractLocalISODate(
            typeof r.data_vencimento_fiado === 'string' ? r.data_vencimento_fiado : null
          );
          const isOverdue =
            String(r.situacao_vencimento || '').toLowerCase() === 'vencido' ||
            Boolean(due && due < todayISO);
          const isDueToday = due === todayISO;
          const item: HomeReceivableItem = {
            id: `fiado:${r.pedido_id || r.cliente_id || `idx-${idxFiado}`}`,
            origem: 'fiado',
            clienteNome: String(r.cliente_nome || 'Cliente'),
            referencia: r.pedido_id
              ? `Fiado · Pedido #${String(r.pedido_id).slice(0, 6).toUpperCase()}`
              : 'Fiado revenda',
            dataVencimento: due || null,
            valorAberto: roundMoney(saldo),
            atrasado: isOverdue,
          };
          if (isOverdue) {
            atrasados.push(item);
          } else {
            contasAReceberCount += 1;
            if (isDueToday) venceHoje.push(item);
          }
        }
      })()
    );

    // 5) Crediário parcelas abertas / vencidas / vencendo hoje (isolado por empresa_id)
    if (empresaId) {
      promises.push(
        (async () => {
          try {
            const { data, error } = await supabase
              .from('crediario_parcelas')
              .select('id, cliente_id, numero_parcela, total_parcelas, data_vencimento, valor_parcela, valor_pago, status')
              .eq('empresa_id', empresaId)
              .in('status', ['pendente', 'parcial'])
              .order('data_vencimento', { ascending: true })
              .limit(200);

            if (error || !Array.isArray(data) || data.length === 0) return;

            const clientIds = Array.from(
              new Set(data.map((p: any) => p.cliente_id).filter(Boolean))
            ) as string[];
            const nameMap = new Map<string, string>();
            if (clientIds.length > 0) {
              const { data: cliRows } = await supabase
                .from('clientes')
                .select('id, nome')
                .eq('empresa_id', empresaId)
                .in('id', clientIds);
              for (const c of (cliRows || []) as Array<{ id: string; nome: string }>) {
                nameMap.set(c.id, c.nome);
              }
            }

            for (const p of data as Array<Record<string, any>>) {
              const aberto = roundMoney(
                Math.max(0, (Number(p.valor_parcela) || 0) - (Number(p.valor_pago) || 0))
              );
              if (aberto <= 0.009) continue;
              const due = extractLocalISODate(p.data_vencimento) || null;
              const isOverdue = Boolean(due && due < todayISO);
              const isDueToday = due === todayISO;
              const parcLabel = p.total_parcelas
                ? `Parcela ${p.numero_parcela}/${p.total_parcelas}`
                : `Parcela ${p.numero_parcela}`;
              const item: HomeReceivableItem = {
                id: `cred:${p.id}`,
                origem: 'crediario',
                clienteNome: (p.cliente_id && nameMap.get(p.cliente_id)) || 'Cliente',
                referencia: `Crediário · ${parcLabel}`,
                dataVencimento: due,
                valorAberto: aberto,
                atrasado: isOverdue,
              };
              if (isOverdue) {
                atrasados.push(item);
              } else {
                contasAReceberCount += 1;
                if (isDueToday) venceHoje.push(item);
              }
            }
          } catch {
            // tabela opcional
          }
        })()
      );
    }

    // 6) Fechamentos semanais / comissões pendentes (Contas a pagar)
    if (empresaId) {
      promises.push(
        (async () => {
          try {
            const { data, error } = await supabase
              .from('fechamentos_semanais_vendedor')
              .select('id, vendedor_nome, valor_comissao, status, periodo_inicio, periodo_fim')
              .eq('empresa_id', empresaId)
              .in('status', ['pendente_revisao', 'revisao_solicitada', 'aprovado'])
              .order('created_at', { ascending: false })
              .limit(100);

            if (error || !Array.isArray(data)) return;
            for (const f of data as Array<Record<string, any>>) {
              const val = roundMoney(Math.max(0, Number(f.valor_comissao) || 0));
              const inicio = f.periodo_inicio ? formatarDataBR(f.periodo_inicio) : '';
              const fim = f.periodo_fim ? formatarDataBR(f.periodo_fim) : '';
              aPagar.push({
                id: String(f.id),
                descricao: `Comissão · ${f.vendedor_nome || 'Vendedor'}`,
                referencia: inicio && fim ? `${inicio} a ${fim}` : 'Fechamento semanal',
                valor: val,
                status: String(f.status || 'pendente_revisao'),
              });
            }
          } catch {
            // tabela opcional
          }
        })()
      );
    }
  }

  await Promise.all(promises);

  atrasados.sort((a, b) => (a.dataVencimento || '').localeCompare(b.dataVencimento || ''));
  venceHoje.sort((a, b) => b.valorAberto - a.valorAberto);
  pendentesSemana.sort((a, b) => {
    if (!a.dataEntrega && !b.dataEntrega) return 0;
    if (!a.dataEntrega) return 1;
    if (!b.dataEntrega) return -1;
    return a.dataEntrega.localeCompare(b.dataEntrega);
  });

  const caixaDeEntrada = pedidosEmAnaliseQtd + chatsAguardandoQtd;
  const contasAPagar = aPagar.length;
  const atrasadosCount = atrasados.length;
  const totalTarefas =
    qtdPendenteClassificacao +
    caixaDeEntrada +
    contasAPagar +
    contasAReceberCount +
    atrasadosCount;

  const cashflow30d = Array.from(dayBuckets.values());
  const monthlyDays = Array.from(monthlyDayBuckets.values());
  const monthlySummary: HomeMonthlySummary = {
    monthLabel: formatMonthLabel(yearNum, monthIndex),
    monthPrefix,
    valorVendido: roundMoney(monthlyDays.reduce((s, d) => s + d.valorVendido, 0)),
    dinheiroRecebido: roundMoney(monthlyDays.reduce((s, d) => s + d.dinheiroRecebido, 0)),
    qtdProdutosKits: monthlyDays.reduce((s, d) => s + d.qtdProdutosKits, 0),
    pedidosQtd: monthlyDays.reduce((s, d) => s + d.pedidosQtd, 0),
    days: monthlyDays,
  };

  return {
    todayISO,
    saldos: {
      saldoMercadorias,
      saldoEntregas,
      resultadoTotal,
      totalAReceber,
      valorEstoque,
      totalUnidadesEstoque,
      qtdPendenteClassificacao,
    },
    hoje: {
      entradas: entradasHoje,
      saidas: saidasHoje,
      saldoLiquido: roundMoney(entradasHoje - saidasHoje),
      pedidosQtd: pedidosHojeQtd,
      pedidosValor: pedidosHojeValor,
      pedidosEmAnaliseQtd,
    },
    semana: {
      entradas: entradasSemana,
      saidas: saidasSemana,
      saldoLiquido: roundMoney(entradasSemana - saidasSemana),
      pedidosQtd: pedidosSemanaQtd,
      pedidosEntreguesQtd: pedidosSemanaEntreguesQtd,
      pedidosValor: pedidosSemanaValor,
    },
    tarefas: {
      conciliacaoBancaria: qtdPendenteClassificacao,
      caixaDeEntrada,
      contasAPagar,
      contasAReceber: contasAReceberCount,
      atrasados: atrasadosCount,
      total: totalTarefas,
    },
    cashflow30d,
    monthlySummary,
    pendentesSemana,
    venceHoje,
    atrasados,
    aPagar,
    hasFinanceAccess,
    deliveredError,
    loadErrors,
  };
}

export function runHomeCommand(
  rawQuery: string,
  data: HomeOverviewData
): HomeCommandResult {
  const query = rawQuery.trim();
  const q = normalizeSearch(query);

  // 0. Resumo do dia
  if (q.includes('resumo do dia') || q === 'resumo hoje' || (q.includes('resumo') && q.includes('dia'))) {
    const todayPoint = data.monthlySummary.days.find((d) => d.isoDate === data.todayISO);
    const valorVendidoHoje = todayPoint ? todayPoint.valorVendido : 0;
    const recebidoHoje = todayPoint ? todayPoint.dinheiroRecebido : 0;
    const kitsHoje = todayPoint ? todayPoint.qtdProdutosKits : 0;
    const pedidosHoje = todayPoint ? todayPoint.pedidosQtd : 0;

    return {
      query,
      title: `Resumo do dia (${formatarDataBR(data.todayISO)})`,
      summary: 'Somente pedidos com status entregue na data real de hoje.',
      highlightLabel: 'Valor entregue hoje',
      highlightValue: formatBRL(valorVendidoHoje),
      rows: [
        {
          label: 'Dinheiro recebido hoje (pagos)',
          sublabel: 'Pedidos entregues com pagamento confirmado',
          value: formatBRL(recebidoHoje),
          tone: 'success',
        },
        {
          label: 'Produtos / kits vendidos',
          sublabel: `${pedidosHoje} ${pedidosHoje === 1 ? 'pedido' : 'pedidos'} no dia`,
          value: String(kitsHoje),
          tone: 'primary',
        },
        {
          label: 'Pedidos em análise',
          sublabel: 'Aguardando conferência',
          value: String(data.hoje.pedidosEmAnaliseQtd),
          tone: data.hoje.pedidosEmAnaliseQtd > 0 ? 'warning' : 'default',
        },
      ],
      actionLabel: 'Abrir Pedidos',
      actionTarget: 'pedidos',
    };
  }

  // 0b. Pendentes da semana
  if (q.includes('pendentes da semana') || (q.includes('pendente') && q.includes('semana'))) {
    const totalPendente = roundMoney(
      data.pendentesSemana.reduce((s, item) => s + item.valorTotal, 0)
    );
    return {
      query,
      title: 'Pendentes da semana',
      summary:
        data.pendentesSemana.length > 0
          ? `${data.pendentesSemana.length} ${data.pendentesSemana.length === 1 ? 'pedido em aberto' : 'pedidos em aberto'} previstos para esta semana ou atrasados.`
          : 'Nenhum pedido pendente encontrado para esta semana.',
      highlightLabel: 'Total em pedidos pendentes',
      highlightValue: formatBRL(totalPendente),
      rows: data.pendentesSemana.slice(0, 6).map((item) => ({
        label: item.clienteNome,
        sublabel: `${item.dataEntrega ? formatarDataBR(item.dataEntrega) : 'Sem data'} · ${item.status.replace('_', ' ')}${item.qtdItens > 0 ? ` · ${item.qtdItens} un.` : ''}`,
        value: formatBRL(item.valorTotal),
        tone: item.dataEntrega && item.dataEntrega < data.todayISO ? 'danger' : 'warning',
      })),
      actionLabel: 'Ver todos em Pedidos',
      actionTarget: 'pedidos',
    };
  }

  // 1. O que vence hoje?
  if (q.includes('vence') || q.includes('vencimento') || (q.includes('hoje') && !q.includes('pedido'))) {
    const totalHoje = roundMoney(
      data.venceHoje.reduce((s, i) => s + i.valorAberto, 0)
    );
    return {
      query,
      title: 'O que vence hoje',
      summary:
        data.venceHoje.length > 0
          ? `${data.venceHoje.length} ${data.venceHoje.length === 1 ? 'recebível vence' : 'recebíveis vencem'} hoje (${formatarDataBR(data.todayISO)}).`
          : `Nenhum fiado ou parcela de crediário com vencimento para hoje (${formatarDataBR(data.todayISO)}).`,
      highlightLabel: 'Total com vencimento hoje',
      highlightValue: formatBRL(totalHoje),
      rows: data.venceHoje.slice(0, 6).map((item) => ({
        label: item.clienteNome,
        sublabel: item.referencia,
        value: formatBRL(item.valorAberto),
        tone: 'warning',
      })),
      actionLabel: data.hasFinanceAccess ? 'Abrir Financeiro' : 'Ver Pedidos',
      actionTarget: data.hasFinanceAccess ? 'financeiro_crediario' : 'pedidos',
    };
  }

  // 2. Contas atrasadas
  if (q.includes('atras') || q.includes('vencid') || q.includes('inadimp') || q.includes('devendo')) {
    const totalAtraso = roundMoney(
      data.atrasados.reduce((s, i) => s + i.valorAberto, 0)
    );
    return {
      query,
      title: 'Contas atrasadas',
      summary:
        data.atrasados.length > 0
          ? `${data.atrasados.length} ${data.atrasados.length === 1 ? 'título vencido' : 'títulos vencidos'} aguardando recebimento.`
          : 'Nenhuma conta ou parcela vencida encontrada para esta empresa.',
      highlightLabel: 'Total em atraso',
      highlightValue: formatBRL(totalAtraso),
      rows: data.atrasados.slice(0, 6).map((item) => ({
        label: item.clienteNome,
        sublabel: `${item.referencia}${item.dataVencimento ? ` · Venceu ${formatarDataBR(item.dataVencimento)}` : ''}`,
        value: formatBRL(item.valorAberto),
        tone: 'danger',
      })),
      actionLabel: 'Ver cobranças no Financeiro',
      actionTarget: 'financeiro_fiado',
    };
  }

  // 3. Saldo das contas
  if (q.includes('saldo') || q.includes('conta') || q.includes('caixa') || q.includes('estoque')) {
    if (!data.hasFinanceAccess) {
      return {
        query,
        title: 'Resumo de vendas',
        summary: 'Seu perfil atual não possui permissão para visualizar saldos financeiros.',
        highlightLabel: 'Pedidos hoje',
        highlightValue: formatBRL(data.hoje.pedidosValor),
        rows: [
          {
            label: 'Pedidos registrados hoje',
            value: String(data.hoje.pedidosQtd),
          },
          {
            label: 'Pedidos na semana',
            value: `${data.semana.pedidosQtd} (${formatBRL(data.semana.pedidosValor)})`,
          },
        ],
        actionLabel: 'Abrir Pedidos',
        actionTarget: 'pedidos',
      };
    }

    return {
      query,
      title: 'Saldo das contas',
      summary: 'Posição financeira atual consolidada a partir dos lançamentos reais desta empresa.',
      highlightLabel: 'Resultado total em caixa',
      highlightValue: formatBRL(data.saldos.resultadoTotal),
      rows: [
        {
          label: 'Mercadorias',
          sublabel: 'Saldo operacional de vendas e custos',
          value: formatBRL(data.saldos.saldoMercadorias),
          tone: data.saldos.saldoMercadorias >= 0 ? 'success' : 'danger',
        },
        {
          label: 'Entregas',
          sublabel: 'Taxas recebidas menos custos de entrega',
          value: formatBRL(data.saldos.saldoEntregas),
          tone: data.saldos.saldoEntregas >= 0 ? 'default' : 'danger',
        },
        {
          label: 'A receber (Fiado)',
          sublabel: 'Valores em aberto com clientes',
          value: formatBRL(data.saldos.totalAReceber),
          tone: 'primary',
        },
        {
          label: 'Valor em estoque (venda)',
          sublabel: `${data.saldos.totalUnidadesEstoque} unidades disponíveis`,
          value: formatBRL(data.saldos.valorEstoque),
        },
      ],
      actionLabel: 'Abrir Extrato Financeiro',
      actionTarget: 'financeiro',
    };
  }

  // 4. Pedidos em análise / caixa de entrada
  if (q.includes('analise') || q.includes('aprova') || q.includes('pendente') || q.includes('pedido')) {
    return {
      query,
      title: 'Situação de pedidos',
      summary: `${data.hoje.pedidosEmAnaliseQtd} ${data.hoje.pedidosEmAnaliseQtd === 1 ? 'pedido aguardando aprovação' : 'pedidos aguardando aprovação'} e ${data.hoje.pedidosQtd} registrados hoje.`,
      highlightLabel: 'Movimento de hoje',
      highlightValue: formatBRL(data.hoje.pedidosValor),
      rows: [
        {
          label: 'Em análise',
          sublabel: 'Pedidos vindos da loja ou aguardando conferência',
          value: String(data.hoje.pedidosEmAnaliseQtd),
          tone: data.hoje.pedidosEmAnaliseQtd > 0 ? 'warning' : 'default',
        },
        {
          label: 'Pedidos hoje',
          sublabel: formatarDataBR(data.todayISO),
          value: `${data.hoje.pedidosQtd} · ${formatBRL(data.hoje.pedidosValor)}`,
        },
        {
          label: 'Pedidos na semana (7 dias)',
          sublabel: `${data.semana.pedidosEntreguesQtd} entregues`,
          value: `${data.semana.pedidosQtd} · ${formatBRL(data.semana.pedidosValor)}`,
        },
      ],
      actionLabel: data.hoje.pedidosEmAnaliseQtd > 0 ? 'Revisar pedidos em análise' : 'Abrir Pedidos',
      actionTarget: data.hoje.pedidosEmAnaliseQtd > 0 ? 'pedidos_analise' : 'pedidos',
    };
  }

  // 5. Resumo da semana (default)
  return {
    query: query || 'Resumo da semana',
    title: 'Resumo da semana',
    summary: `Consolidado dos últimos 7 dias para a empresa ativa (${formatarDataBR(shiftISO(data.todayISO, -6))} a ${formatarDataBR(data.todayISO)}).`,
    highlightLabel: data.hasFinanceAccess ? 'Saldo líquido da semana' : 'Valor em pedidos na semana',
    highlightValue: data.hasFinanceAccess
      ? formatBRL(data.semana.saldoLiquido)
      : formatBRL(data.semana.pedidosValor),
    rows: [
      ...(data.hasFinanceAccess
        ? [
            {
              label: 'Entradas',
              sublabel: 'Receitas e recebimentos registrados',
              value: formatBRL(data.semana.entradas),
              tone: 'success' as const,
            },
            {
              label: 'Saídas',
              sublabel: 'Despesas e custos lançados',
              value: formatBRL(data.semana.saidas),
              tone: 'danger' as const,
            },
          ]
        : []),
      {
        label: 'Pedidos na semana',
        sublabel: `${data.semana.pedidosEntreguesQtd} concluídos`,
        value: `${data.semana.pedidosQtd} · ${formatBRL(data.semana.pedidosValor)}`,
      },
      {
        label: 'Tarefas pendentes',
        sublabel: `${data.tarefas.atrasados} atrasados · ${data.tarefas.caixaDeEntrada} na caixa de entrada`,
        value: String(data.tarefas.total),
        tone: data.tarefas.atrasados > 0 ? 'warning' : 'default',
      },
    ],
    actionLabel: 'Abrir Painel de Vendas',
    actionTarget: 'painel',
  };
}
