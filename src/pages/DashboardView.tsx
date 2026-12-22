import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Award,
  CheckCircle2,
  ChevronRight,
  Clock,
  DollarSign,
  Package,
  Plus,
  TrendingUp,
  Truck,
  Trophy,
  Users,
  Wallet,
} from 'lucide-react';
import { supabase } from '../lib/supabase';
import {
  extractLocalISODate,
  formatActiveScheduleLabel,
  formatBRL,
  getHojeLocalISO,
  getOrderEffectiveDateISO,
  getOrderQuantitySummary,
  getPeriodRange,
  shiftISO,
} from '../lib/format';
import { SERVER_TIME_TIMEZONE } from '../lib/serverTime';
import {
  EMPTY_FINANCEIRO_SALDOS,
  fetchFinanceiroExtrato,
  fetchFinanceiroSaldos,
  fetchFinanceiroSaldosFiado,
  fetchResumoFiado,
  FinanceApiResult,
  ResumoFiadoResult,
} from '../lib/financeApi';
import {
  fetchComissaoFaixas,
  fetchSellerCommissionPayments,
  fetchSellerWeeklyCommissions,
  matchOrderSeller,
  resolveCommissionOrderDateISO,
} from '../lib/commissionApi';
import {
  computeSellerLevelProgress,
  getPeriodRangeSP,
} from '../lib/sellerFinanceApi';
import {
  fetchPedidosCompletos,
  limparDatasPedidosAtrasados,
} from '../lib/pedidosViewApi';
import {
  ComissaoFaixa,
  ComissaoPagamento,
  FinanceiroComissaoSemanal,
  FinanceiroExtratoItem,
  FinanceiroSaldoFiado,
  FinanceiroSaldos,
  OrderStatus,
  Pedido,
  PeriodFilter,
  UsuarioEquipe,
} from '../types/gema';
import {
  extractSupabaseError,
  SupabaseErrorAlert,
  SupabaseErrorState,
} from '../components/SupabaseErrorAlert';
import { GemaCard, StatCard } from '../components/ui/Card';
import { Button } from '../components/ui/Button';
import { Badge } from '../components/ui/Badge';
import { ModalShell } from '../components/ui/Modal';
import { DashboardSkeleton } from '../components/ui/Skeleton';
import { BarDatum, CapsuleBarChart } from '../components/ui/Charts';
import {
  matchesDispatchDate,
  OrderDispatchModal,
  ProductDispatchSpec,
} from '../components/OrderDispatchModal';
import {
  DASHBOARD_PREFS_EVENT,
  DashboardPrefs,
  loadDashboardPrefs,
} from '../lib/dashboardPrefs';

interface DashboardViewProps {
  refreshTrigger: number;
  currentUser?: UsuarioEquipe | null;
  onOpenNewOrder: () => void;
  onOpenResellers: () => void;
  onOpenFinance?: () => void;
  onOpenOrders?: (status?: OrderStatus) => void;
  onOpenEarnings?: () => void;
}

function getLastNDays(
  n: number
): Array<{ iso: string; shortLabel: string; fullLabel: string }> {
  const days: Array<{ iso: string; shortLabel: string; fullLabel: string }> = [];
  const weekdayFmt = new Intl.DateTimeFormat('pt-BR', {
    timeZone: SERVER_TIME_TIMEZONE,
    weekday: 'short',
  });
  const fullFmt = new Intl.DateTimeFormat('pt-BR', {
    timeZone: SERVER_TIME_TIMEZONE,
    day: '2-digit',
    month: 'short',
  });

  const todayISO = getHojeLocalISO();
  for (let i = n - 1; i >= 0; i--) {
    const iso = shiftISO(todayISO, -i);
    const [yyyy, mm, dd] = iso.split('-').map(Number);
    const d = new Date(Date.UTC(yyyy, mm - 1, dd, 15, 0, 0));
    const wk = weekdayFmt.format(d).replace('.', '');
    days.push({
      iso,
      shortLabel: wk.charAt(0).toUpperCase() + wk.slice(1, 3),
      fullLabel: fullFmt.format(d),
    });
  }
  return days;
}

const PERIOD_LABELS: Record<PeriodFilter, string> = {
  hoje: 'Hoje',
  semana: 'Semana',
  mes: 'Mês',
};

export const DashboardView: React.FC<DashboardViewProps> = ({
  refreshTrigger,
  currentUser,
  onOpenNewOrder,
  onOpenResellers,
  onOpenFinance,
  onOpenOrders,
  onOpenEarnings,
}) => {
  const [orders, setOrders] = useState<Pedido[]>([]);
  const [products, setProducts] = useState<ProductDispatchSpec[]>([]);
  const [saldos, setSaldos] = useState<FinanceiroSaldos>(EMPTY_FINANCEIRO_SALDOS);
  const [saldosFiado, setSaldosFiado] = useState<FinanceiroSaldoFiado[]>([]);
  const [resumoFiado, setResumoFiado] = useState<ResumoFiadoResult>({
    total_a_receber: 0,
    qtd_em_aberto: 0,
    qtd_clientes: 0,
    rows: [],
    source: 'vw_resumo_fiado',
  });
  const [extrato, setExtrato] = useState<FinanceiroExtratoItem[]>([]);
  const [sellerCycles, setSellerCycles] = useState<FinanceiroComissaoSemanal[]>([]);
  const [sellerPayments, setSellerPayments] = useState<ComissaoPagamento[]>([]);
  const [commissionFaixas, setCommissionFaixas] = useState<ComissaoFaixa[]>([]);
  const [period, setPeriod] = useState<PeriodFilter>('mes');
  const [sellerDonePeriod, setSellerDonePeriod] = useState<'dia' | 'semana' | 'mes'>('semana');
  const [sellerActivePeriod, setSellerActivePeriod] = useState<'dia' | 'semana' | 'mes'>('dia');
  const [levelsModalOpen, setLevelsModalOpen] = useState(false);
  const [dispatchModalOpen, setDispatchModalOpen] = useState(false);
  const [dashboardPrefs, setDashboardPrefs] = useState<DashboardPrefs>(() =>
    loadDashboardPrefs()
  );
  const [loading, setLoading] = useState(true);
  const [supabaseError, setSupabaseError] = useState<SupabaseErrorState | null>(null);

  useEffect(() => {
    const syncPrefs = () => setDashboardPrefs(loadDashboardPrefs());
    window.addEventListener(DASHBOARD_PREFS_EVENT, syncPrefs);
    window.addEventListener('storage', syncPrefs);
    return () => {
      window.removeEventListener(DASHBOARD_PREFS_EVENT, syncPrefs);
      window.removeEventListener('storage', syncPrefs);
    };
  }, []);

  const isAdmin = currentUser?.perfil === 'admin';
  const isSeller = currentUser?.perfil === 'vendedor';
  const canSeeFinance = isAdmin && Boolean(currentUser?.ver_financeiro);
  const canCreateOrder = !currentUser || isSeller || Boolean(currentUser.criar_pedidos);
  const canOpenClientsOrFiado =
    isAdmin &&
    Boolean(
      currentUser?.gerenciar_fiado_revenda ||
        currentUser?.ver_todos_clientes ||
        currentUser?.cadastrar_clientes ||
        currentUser?.editar_clientes
    );

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      if (!isAdmin) {
        if (!currentUser?.id) {
          setOrders([]);
          setProducts([]);
          setSaldos(EMPTY_FINANCEIRO_SALDOS);
          setSaldosFiado([]);
          setResumoFiado({
            total_a_receber: 0,
            qtd_em_aberto: 0,
            qtd_clientes: 0,
            rows: [],
            source: 'vw_resumo_fiado',
          });
          setExtrato([]);
          setSellerCycles([]);
          setSellerPayments([]);
          setCommissionFaixas([]);
          return;
        }
        await limparDatasPedidosAtrasados();
        const [ordersRes, cyclesRes, paymentsRes, faixasRes] = await Promise.all([
          fetchPedidosCompletos({
            orderBy: 'created_desc',
            limit: 1500,
          }),
          isSeller
            ? fetchSellerWeeklyCommissions(currentUser.id, currentUser.nome)
            : Promise.resolve({ ok: true, data: [] as FinanceiroComissaoSemanal[] }),
          isSeller
            ? fetchSellerCommissionPayments(currentUser.id)
            : Promise.resolve({ ok: true, data: [] as ComissaoPagamento[] }),
          isSeller
            ? fetchComissaoFaixas()
            : Promise.resolve({ ok: true, data: [] as ComissaoFaixa[] }),
        ]);

        if (ordersRes.error) {
          setSupabaseError(extractSupabaseError(ordersRes.error));
          return;
        }

        setSupabaseError(null);
        setOrders((ordersRes.data || []) as Pedido[]);
        setProducts([]);
        setSaldos(EMPTY_FINANCEIRO_SALDOS);
        setSaldosFiado([]);
        setResumoFiado({
          total_a_receber: 0,
          qtd_em_aberto: 0,
          qtd_clientes: 0,
          rows: [],
          source: 'vw_resumo_fiado',
        });
        setExtrato([]);
        setSellerCycles(cyclesRes.ok ? cyclesRes.data ?? [] : []);
        setSellerPayments(paymentsRes.ok ? paymentsRes.data ?? [] : []);
        setCommissionFaixas(faixasRes.ok ? faixasRes.data ?? [] : []);
        return;
      }

      await limparDatasPedidosAtrasados();
      const [ordersRes, productsRes, saldosRes, fiadoRes, resumoFiadoRes, extratoRes] =
        await Promise.all([
          fetchPedidosCompletos({
            orderBy: 'queue',
            limit: 1500,
          }),
          supabase
            .from('produtos')
            .select('id, nome, tipo_produto, produto_raiz_id, quantidade_por_kit')
            .eq('ativo', true),
          canSeeFinance
            ? fetchFinanceiroSaldos()
            : Promise.resolve<FinanceApiResult<FinanceiroSaldos>>({
                ok: true,
                data: EMPTY_FINANCEIRO_SALDOS,
              }),
          canSeeFinance || canOpenClientsOrFiado
            ? fetchFinanceiroSaldosFiado()
            : Promise.resolve<FinanceApiResult<FinanceiroSaldoFiado[]>>({
                ok: true,
                data: [],
              }),
          canSeeFinance || canOpenClientsOrFiado
            ? fetchResumoFiado()
            : Promise.resolve<FinanceApiResult<ResumoFiadoResult>>({
                ok: true,
                data: {
                  total_a_receber: 0,
                  qtd_em_aberto: 0,
                  qtd_clientes: 0,
                  rows: [],
                  source: 'vw_resumo_fiado',
                },
              }),
          canSeeFinance
            ? fetchFinanceiroExtrato({ limit: 1500 })
            : Promise.resolve<FinanceApiResult<FinanceiroExtratoItem[]>>({
                ok: true,
                data: [],
              }),
        ]);

      if (ordersRes.error) {
        setSupabaseError(extractSupabaseError(ordersRes.error));
        return;
      }
      if (!saldosRes.ok && saldosRes.error) {
        setSupabaseError(saldosRes.error);
        return;
      }
      if (!fiadoRes.ok && fiadoRes.error) {
        setSupabaseError(fiadoRes.error);
        return;
      }
      if (!resumoFiadoRes.ok && resumoFiadoRes.error) {
        setSupabaseError(resumoFiadoRes.error);
        return;
      }

      setSupabaseError(null);
      setOrders((ordersRes.data || []) as Pedido[]);
      setProducts((productsRes.data || []) as ProductDispatchSpec[]);
      setSaldos(saldosRes.data || EMPTY_FINANCEIRO_SALDOS);
      setSaldosFiado(fiadoRes.data || []);
      setResumoFiado(
        resumoFiadoRes.data || {
          total_a_receber: 0,
          qtd_em_aberto: 0,
          qtd_clientes: 0,
          rows: [],
          source: 'vw_resumo_fiado',
        }
      );
      setExtrato(extratoRes.ok ? extratoRes.data || [] : []);
      setSellerCycles([]);
      setSellerPayments([]);
      setCommissionFaixas([]);
    } catch (err: any) {
      setSupabaseError(extractSupabaseError(err, 'Erro ao carregar painel.'));
    } finally {
      setLoading(false);
    }
  }, [
    isAdmin,
    isSeller,
    canSeeFinance,
    canOpenClientsOrFiado,
    currentUser?.id,
    currentUser?.nome,
  ]);

  useEffect(() => {
    loadData();
  }, [loadData, refreshTrigger]);



  // Seller & Driver metrics (preserved)
  const sellerMetrics = useMemo(() => {
    const monthRange = getPeriodRange('mes');

    const ownOrders =
      currentUser?.id && currentUser?.nome
        ? orders.filter((o) =>
            Boolean(
              matchOrderSeller(o, [
                { id: currentUser.id, nome: currentUser.nome },
              ])
            )
          )
        : currentUser?.id
          ? orders.filter((o) => o.vendedor_id === currentUser.id)
          : [];

    const pendentes = ownOrders.filter((o) => o.status === 'pendente').length;
    const emRota = ownOrders.filter(
      (o) => o.status === 'em_rota' || o.status === 'proxima'
    ).length;

    const entreguesMes = ownOrders.filter((o) => {
      if (o.status !== 'entregue') return false;
      const d = resolveCommissionOrderDateISO(o);
      return d >= monthRange.start && d <= monthRange.end;
    }).length;

    const entreguesTotal = ownOrders.filter((o) => o.status === 'entregue').length;
    const pedidosMes = ownOrders.filter((o) => {
      if (o.status === 'cancelado') return false;
      const d = resolveCommissionOrderDateISO(o);
      return d >= monthRange.start && d <= monthRange.end;
    }).length;

    const activeTotal = pendentes + emRota + entreguesTotal;
    const deliveryRate =
      activeTotal > 0 ? Math.round((entreguesTotal / activeTotal) * 100) : 0;

    return {
      ownOrders,
      pendentes,
      emRota,
      entreguesMes,
      entreguesTotal,
      pedidosMes,
      deliveryRate,
    };
  }, [orders, currentUser?.id, currentUser?.nome]);

  const sellerDashboardStats = useMemo(() => {
    const todaySP = getHojeLocalISO();
    const doneRange = getPeriodRangeSP(sellerDonePeriod);
    const activeRange = getPeriodRangeSP(sellerActivePeriod);
    const weekRange = getPeriodRangeSP('semana');

    const deliveredInSelectedPeriod = sellerMetrics.ownOrders.filter((o) => {
      if (o.status !== 'entregue') return false;
      const d = resolveCommissionOrderDateISO(o);
      return d >= doneRange.start && d <= doneRange.end;
    }).length;

    const activeOrdersInPeriod = sellerMetrics.ownOrders.filter((o) => {
      if (o.status !== 'pendente' && o.status !== 'em_rota' && o.status !== 'proxima') {
        return false;
      }
      const d =
        extractLocalISODate(o.data_entrega) ||
        extractLocalISODate(o.created_at) ||
        todaySP;
      if (sellerActivePeriod === 'dia') {
        return !extractLocalISODate(o.data_entrega) || d <= todaySP;
      }
      return d >= activeRange.start && d <= activeRange.end;
    });

    const activePendingCount = activeOrdersInPeriod.filter(
      (o) => o.status === 'pendente'
    ).length;
    const activeRouteCount = activeOrdersInPeriod.filter(
      (o) => o.status === 'em_rota' || o.status === 'proxima'
    ).length;

    const analysisCount = sellerMetrics.ownOrders.filter(
      (o) => o.status === 'analise'
    ).length;

    const deliveredInCurrentWeek = sellerMetrics.ownOrders.filter((o) => {
      if (o.status !== 'entregue') return false;
      const d = resolveCommissionOrderDateISO(o);
      return d >= weekRange.start && d <= weekRange.end;
    }).length;

    const levelProgress = computeSellerLevelProgress(
      deliveredInCurrentWeek,
      commissionFaixas
    );

    void sellerCycles;
    void sellerPayments;

    return {
      doneRange,
      activeRange,
      weekRange,
      deliveredInSelectedPeriod,
      activeCount: activeOrdersInPeriod.length,
      activePendingCount,
      activeRouteCount,
      analysisCount,
      deliveredInCurrentWeek,
      levelProgress,
    };
  }, [
    sellerMetrics.ownOrders,
    sellerDonePeriod,
    sellerActivePeriod,
    commissionFaixas,
    sellerCycles,
    sellerPayments,
  ]);

  // Admin lean dashboard KPIs & Today summary
  const adminSummary = useMemo(() => {
    const today = getHojeLocalISO();
    const range = getPeriodRange(period);

    const periodDeliveredOrders = orders.filter((o) => {
      if (o.status !== 'entregue') return false;
      const refDate = getOrderEffectiveDateISO(o);
      return refDate >= range.start && refDate <= range.end;
    });

    const faturamentoPeriodo = periodDeliveredOrders.reduce(
      (sum, o) => sum + (Number(o.valor_total) || 0),
      0
    );
    const faturamentoFiadoPeriodo = periodDeliveredOrders.reduce((sum, o) => {
      const isFiado =
        o.status_pagamento === 'fiado' ||
        o.status_pagamento === 'parcial' ||
        (o.forma_pagamento === 'fiado' && o.status_pagamento !== 'pago');
      return isFiado ? sum + (Number(o.valor_total) || 0) : sum;
    }, 0);
    const faturamentoRecebidoPeriodo = Math.max(
      0,
      faturamentoPeriodo - faturamentoFiadoPeriodo
    );

    const orderStatusById = new Map<string, OrderStatus>();
    for (const o of orders) {
      orderStatusById.set(o.id, o.status);
    }

    const periodExtrato = extrato.filter((item) => {
      if (item.ja_estornado || item.eh_estorno) return false;
      if (item.pedido_id) {
        const linkedStatus = orderStatusById.get(item.pedido_id);
        if (linkedStatus && linkedStatus !== 'entregue') {
          return false;
        }
      }
      const d = extractLocalISODate(item.data_movimentacao || item.created_at);
      return d >= range.start && d <= range.end;
    });

    let entradasPeriodo = 0;
    let saidasPeriodo = 0;
    for (const item of periodExtrato) {
      if (item.tipo === 'entrada') entradasPeriodo += Number(item.valor) || 0;
      else if (item.tipo === 'saida') saidasPeriodo += Number(item.valor) || 0;
    }

    const hasCashEntries = periodExtrato.length > 0;
    const saldoCaixaPeriodo = entradasPeriodo - saidasPeriodo;

    // Active orders across queue (Pendente + Em Rota + Próxima)
    const pendentesAll = orders.filter((o) => o.status === 'pendente');
    const emRotaAll = orders.filter((o) => o.status === 'em_rota');
    const proximaAll = orders.filter((o) => o.status === 'proxima');
    const pedidosAtivosTotal =
      pendentesAll.length + emRotaAll.length + proximaAll.length;

    // Today's operational counts
    const pendentesHoje = pendentesAll.filter((o) =>
      matchesDispatchDate(o, 'hoje', today, today)
    ).length;
    const emRotaHoje = emRotaAll.filter((o) =>
      matchesDispatchDate(o, 'hoje', today, today)
    ).length;
    const proximaHoje = proximaAll.filter((o) =>
      matchesDispatchDate(o, 'hoje', today, today)
    ).length;
    const entreguesHoje = orders.filter(
      (o) => o.status === 'entregue' && getOrderEffectiveDateISO(o) === today
    ).length;

    const todayActiveDispatchOrders = [...pendentesAll, ...emRotaAll, ...proximaAll].filter(
      (o) => matchesDispatchDate(o, 'hoje', today, today)
    );
    const todayActiveDispatchCount = todayActiveDispatchOrders.length;

    const productUnitsById = new Map<string, number>();
    for (const prod of products) {
      const mult =
        prod.tipo_produto === 'kit'
          ? Math.max(1, Number(prod.quantidade_por_kit) || 1)
          : 1;
      productUnitsById.set(prod.id, mult);
    }
    const todayUnitsCount = todayActiveDispatchOrders.reduce((sum, o) => {
      return sum + getOrderQuantitySummary(o, productUnitsById).totalUnidadesFisicas;
    }, 0);

    // Ranking rápido dos vendedores no período selecionado
    const rankingMap = new Map<
      string,
      { id: string; nome: string; entregues: number; total: number }
    >();
    for (const o of periodDeliveredOrders) {
      const key = o.vendedor_id || o.vendedor_nome || 'sem_vendedor';
      const cur = rankingMap.get(key) || {
        id: key,
        nome: o.vendedor_nome || 'Equipe',
        entregues: 0,
        total: 0,
      };
      cur.entregues += 1;
      cur.total += Number(o.valor_total) || 0;
      rankingMap.set(key, cur);
    }
    const sellerRanking = Array.from(rankingMap.values())
      .sort((a, b) => b.total - a.total)
      .slice(0, 6);

    // Next priority orders: 'proxima' first, then 'pendente', then 'em_rota'
    const upcomingQueue = [
      ...proximaAll,
      ...pendentesAll,
      ...emRotaAll,
    ].slice(0, 8);

    const resellersWithDebt =
      resumoFiado.source === 'vw_resumo_fiado'
        ? resumoFiado.qtd_em_aberto
        : resumoFiado.qtd_em_aberto ||
          saldosFiado.filter((c) => (Number(c.saldo_aberto) || 0) > 0).length;
    const totalFiadoAReceber = resumoFiado.total_a_receber;

    return {
      faturamentoPeriodo,
      faturamentoRecebidoPeriodo,
      faturamentoFiadoPeriodo,
      periodOrdersCount: periodDeliveredOrders.length,
      saldoCaixaPeriodo,
      entradasPeriodo,
      saidasPeriodo,
      hasCashEntries,
      pedidosAtivosTotal,
      pendentesCount: pendentesAll.length,
      emRotaCount: emRotaAll.length,
      proximaCount: proximaAll.length,
      pendentesHoje,
      emRotaHoje,
      proximaHoje,
      entreguesHoje,
      todayActiveDispatchCount,
      todayUnitsCount,
      productUnitsById,
      upcomingQueue,
      sellerRanking,
      resellersWithDebt,
      totalFiadoAReceber,
    };
  }, [orders, products, extrato, saldosFiado, resumoFiado, period]);

  const sevenDays = useMemo(() => getLastNDays(7), []);
  const sellerChartData: BarDatum[] = useMemo(() => {
    return sevenDays.map((day) => {
      const count = sellerMetrics.ownOrders.filter(
        (o) =>
          o.status !== 'cancelado' && getOrderEffectiveDateISO(o) === day.iso
      ).length;
      return {
        label: day.shortLabel,
        value: count,
        tooltipTitle: `${day.fullLabel}`,
        tooltipValue: `${count} ${count === 1 ? 'pedido' : 'pedidos'}`,
      };
    });
  }, [sevenDays, sellerMetrics.ownOrders]);

  return (
    <div className="w-full max-w-full overflow-x-hidden space-y-3">
      {/* Compact Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 min-w-0">
        <div className="min-w-0">
          <h1 className="font-display text-base sm:text-lg font-bold text-ink truncate">
            Painel · {currentUser?.nome || (isAdmin ? 'Admin' : 'Equipe')}
          </h1>
          <p className="text-[11px] text-muted truncate">
            {isAdmin
              ? 'Atalhos rápidos, indicadores do período e resumo de hoje'
              : 'Seus pedidos, entregas e comissões'}
          </p>
        </div>

        {isAdmin && (dashboardPrefs.resumo_financeiro || dashboardPrefs.ranking_vendedores) && (
          <div className="inline-flex p-0.5 rounded-xl bg-surface border border-border shrink-0">
            {(['hoje', 'semana', 'mes'] as PeriodFilter[]).map((p) => (
              <button
                key={p}
                type="button"
                onClick={() => setPeriod(p)}
                className={`h-7 px-2.5 rounded-lg text-[11px] font-bold transition-all cursor-pointer ${
                  period === p
                    ? 'gema-gradient text-white shadow-xs'
                    : 'text-muted hover:text-ink'
                }`}
              >
                {PERIOD_LABELS[p]}
              </button>
            ))}
          </div>
        )}
      </div>

      <SupabaseErrorAlert
        error={supabaseError}
        onDismiss={() => setSupabaseError(null)}
      />

      {loading ? (
        <DashboardSkeleton />
      ) : isAdmin ? (
        <div className="space-y-3">
          {/* Ações Rápidas (+ Novo Pedido, Ordem de Saída) */}
          {dashboardPrefs.acoes_rapidas && (
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={onOpenNewOrder}
                disabled={!canCreateOrder}
                className="min-h-[46px] px-3 py-2 rounded-xl gema-gradient text-white font-bold text-xs flex items-center justify-center gap-1.5 shadow-sm hover:opacity-95 active:scale-[0.99] transition-all cursor-pointer disabled:opacity-50"
              >
                <Plus className="w-4 h-4 shrink-0" />
                <span className="truncate">Novo Pedido</span>
              </button>

              <button
                type="button"
                onClick={() => setDispatchModalOpen(true)}
                className="min-h-[46px] px-3 py-2 rounded-xl bg-surface border border-border hover:border-primary/40 text-ink font-bold text-xs flex items-center justify-center gap-1.5 gema-card-shadow active:scale-[0.99] transition-all cursor-pointer"
              >
                <Package className="w-4 h-4 text-primary shrink-0" />
                <span className="truncate">Ordem de Saída</span>
                {adminSummary.todayActiveDispatchCount > 0 && (
                  <span className="px-1.5 py-0.5 rounded-md bg-primary-soft text-primary font-mono-num text-[10px] font-extrabold shrink-0">
                    {adminSummary.todayActiveDispatchCount}
                  </span>
                )}
              </button>
            </div>
          )}

          {/* Volumes e Unidades a Entregar Hoje */}
          {dashboardPrefs.volumes_entregar && (
            <button
              type="button"
              onClick={() => setDispatchModalOpen(true)}
              className="w-full px-3 py-2.5 rounded-xl bg-surface border border-border hover:border-primary/40 flex items-center justify-between gap-2 gema-card-shadow cursor-pointer transition-colors"
            >
              <div className="flex items-center gap-2 min-w-0">
                <div className="w-8 h-8 rounded-lg bg-primary-soft text-primary flex items-center justify-center shrink-0">
                  <Package className="w-4 h-4" />
                </div>
                <div className="text-left min-w-0">
                  <p className="text-xs font-bold text-ink truncate">
                    Volumes para Entregar Hoje
                  </p>
                  <p className="text-[10px] text-muted truncate">
                    Toque para abrir a Ordem de Saída
                  </p>
                </div>
              </div>
              <div className="text-right shrink-0 font-mono-num">
                <p className="text-sm font-extrabold text-primary leading-tight">
                  {adminSummary.todayActiveDispatchCount} ped.
                </p>
                <p className="text-[10px] font-semibold text-muted leading-tight">
                  {adminSummary.todayUnitsCount} unid.
                </p>
              </div>
            </button>
          )}

          {/* Pending Classification Slim Alert (only if financial summary is enabled) */}
          {dashboardPrefs.resumo_financeiro &&
            canSeeFinance &&
            saldos.qtd_pendente_classificacao > 0 && (
              <div className="py-1.5 px-2.5 rounded-lg bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/60 flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
                  <p className="text-xs font-semibold text-amber-950 dark:text-amber-200 truncate">
                    {saldos.qtd_pendente_classificacao} lançamento(s) aguardam classificação
                  </p>
                </div>
                {onOpenFinance && (
                  <button
                    type="button"
                    onClick={onOpenFinance}
                    className="h-7 px-2.5 rounded-md bg-amber-900 hover:bg-amber-950 dark:bg-amber-500 dark:text-slate-950 text-white text-[11px] font-bold cursor-pointer whitespace-nowrap shrink-0"
                  >
                    Classificar
                  </button>
                )}
              </div>
            )}

          {/* Contadores rápidos do dia */}
          {dashboardPrefs.contadores_hoje && (
            <div className="grid grid-cols-4 gap-1.5">
              <button
                type="button"
                onClick={() => onOpenOrders?.('pendente')}
                className="p-2.5 rounded-xl bg-surface border border-border hover:border-amber-400/60 text-center gema-card-shadow cursor-pointer transition-colors min-w-0"
              >
                <span className="block font-mono-num text-base font-extrabold text-amber-600 dark:text-amber-400 leading-tight">
                  {adminSummary.pendentesCount}
                </span>
                <span className="block text-[10px] font-semibold text-muted truncate mt-0.5">
                  Pendentes
                </span>
              </button>

              <button
                type="button"
                onClick={() => onOpenOrders?.('em_rota')}
                className="p-2.5 rounded-xl bg-surface border border-border hover:border-primary/50 text-center gema-card-shadow cursor-pointer transition-colors min-w-0"
              >
                <span className="block font-mono-num text-base font-extrabold text-primary leading-tight">
                  {adminSummary.emRotaCount}
                </span>
                <span className="block text-[10px] font-semibold text-muted truncate mt-0.5">
                  Em Rota
                </span>
              </button>

              <button
                type="button"
                onClick={() => onOpenOrders?.('proxima')}
                className="p-2.5 rounded-xl bg-surface border border-border hover:border-fuchsia-500/60 text-center gema-card-shadow cursor-pointer transition-colors min-w-0"
              >
                <span className="block font-mono-num text-base font-extrabold text-fuchsia-600 dark:text-fuchsia-400 leading-tight">
                  {adminSummary.proximaCount}
                </span>
                <span className="block text-[10px] font-semibold text-muted truncate mt-0.5">
                  Próxima
                </span>
              </button>

              <button
                type="button"
                onClick={() => onOpenOrders?.('entregue')}
                className="p-2.5 rounded-xl bg-surface border border-border hover:border-emerald-500/60 text-center gema-card-shadow cursor-pointer transition-colors min-w-0"
              >
                <span className="block font-mono-num text-base font-extrabold text-emerald-600 dark:text-emerald-400 leading-tight">
                  {adminSummary.entreguesHoje}
                </span>
                <span className="block text-[10px] font-semibold text-muted truncate mt-0.5">
                  Entregues
                </span>
              </button>
            </div>
          )}

          {/* Resumo Financeiro (desligado por padrão) */}
          {dashboardPrefs.resumo_financeiro && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => onOpenOrders?.('entregue')}
                className="p-3 rounded-xl gema-gradient text-white text-left space-y-1 gema-card-shadow cursor-pointer transition-transform active:scale-[0.99] min-w-0"
              >
                <div className="flex items-center justify-between gap-1.5">
                  <span className="text-[11px] font-semibold text-white/90 truncate">
                    Faturamento (Entregues · {PERIOD_LABELS[period]})
                  </span>
                  <DollarSign className="w-4 h-4 text-white/80 shrink-0" />
                </div>
                <p className="font-mono-num text-base font-bold text-white truncate">
                  {formatBRL(adminSummary.faturamentoPeriodo)}
                </p>
                <p className="text-[10px] text-white/85 leading-snug">
                  {formatBRL(adminSummary.faturamentoRecebidoPeriodo)} recebido •{' '}
                  {formatBRL(adminSummary.faturamentoFiadoPeriodo)} em fiado
                </p>
              </button>

              <button
                type="button"
                onClick={() => canSeeFinance && onOpenFinance?.()}
                className="p-3 rounded-xl bg-surface border border-border hover:border-primary/40 text-left space-y-1 gema-card-shadow cursor-pointer transition-colors min-w-0"
              >
                <div className="flex items-center justify-between gap-1.5">
                  <span className="text-[11px] font-semibold text-muted truncate">
                    Saldo de Caixa ({PERIOD_LABELS[period]})
                  </span>
                  <TrendingUp
                    className={`w-4 h-4 shrink-0 ${
                      adminSummary.saldoCaixaPeriodo >= 0
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : 'text-rose-600 dark:text-rose-400'
                    }`}
                  />
                </div>
                <p
                  className={`font-mono-num text-base font-bold truncate ${
                    adminSummary.saldoCaixaPeriodo >= 0
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : 'text-rose-600 dark:text-rose-400'
                  }`}
                >
                  {formatBRL(adminSummary.saldoCaixaPeriodo)}
                </p>
                <p className="text-[10px] text-muted leading-snug font-mono-num">
                  {adminSummary.hasCashEntries
                    ? `+${formatBRL(adminSummary.entradasPeriodo)} recebidas − ${formatBRL(
                        adminSummary.saidasPeriodo
                      )} pagas`
                    : 'Sem entradas/saídas no caixa neste período'}
                </p>
              </button>
            </div>
          )}

          {/* Fiado em Aberto (desligado por padrão) */}
          {dashboardPrefs.fiado_aberto && (
            <button
              type="button"
              onClick={() => {
                if (canOpenClientsOrFiado) onOpenResellers();
                else if (canSeeFinance) onOpenFinance?.();
              }}
              className="w-full p-3 rounded-xl bg-surface border border-amber-500/40 hover:border-amber-400 flex items-center justify-between gap-2 gema-card-shadow cursor-pointer transition-colors min-w-0"
            >
              <div className="flex items-center gap-2 min-w-0">
                <Wallet className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
                <div className="text-left min-w-0">
                  <p className="text-xs font-bold text-ink truncate">
                    Revenda &amp; Saldo Pendente
                  </p>
                  <p className="text-[10px] text-muted leading-snug">
                    {adminSummary.resellersWithDebt} cliente(s)/cobrança(s) em aberto • Incluído no faturamento entregue, mas ainda fora do caixa
                  </p>
                </div>
              </div>
              <span className="font-mono-num text-base font-bold text-amber-600 dark:text-amber-400 shrink-0">
                {formatBRL(adminSummary.totalFiadoAReceber)}
              </span>
            </button>
          )}

          {/* Ranking Rápido de Vendedores (desligado por padrão) */}
          {dashboardPrefs.ranking_vendedores && (
            <GemaCard padding="sm" className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-xs font-bold uppercase tracking-wide text-muted inline-flex items-center gap-1.5">
                  <Users className="w-3.5 h-3.5 text-primary" />
                  <span>Ranking de Vendedores ({PERIOD_LABELS[period]})</span>
                </h2>
              </div>
              {adminSummary.sellerRanking.length === 0 ? (
                <p className="text-xs text-muted py-2 text-center">
                  Sem entregas registradas neste período.
                </p>
              ) : (
                <ul className="divide-y divide-border/70">
                  {adminSummary.sellerRanking.map((s, idx) => (
                    <li
                      key={s.id}
                      className="py-1.5 flex items-center justify-between gap-2 text-xs"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="w-5 h-5 rounded-md bg-primary-soft text-primary font-mono-num text-[10px] font-extrabold inline-flex items-center justify-center shrink-0">
                          {idx + 1}
                        </span>
                        <span className="font-semibold text-ink truncate">
                          {s.nome}
                        </span>
                        <span className="text-[10px] text-muted shrink-0">
                          {s.entregues} entr.
                        </span>
                      </div>
                      <span className="font-mono-num font-bold text-emerald-600 dark:text-emerald-400 shrink-0">
                        {formatBRL(s.total)}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </GemaCard>
          )}

          {/* Lista Compacta de Pedidos Ativos */}
          {dashboardPrefs.lista_pedidos_ativos && (
            <GemaCard padding="none" className="overflow-hidden">
              <div className="px-3 py-2 border-b border-border flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <h2 className="text-sm font-bold text-ink truncate">
                    Pedidos Ativos ({adminSummary.pedidosAtivosTotal})
                  </h2>
                  <p className="text-[10px] text-muted truncate">
                    Vendedor, cliente, bairro, quantidade e status
                  </p>
                </div>
                {onOpenOrders && (
                  <button
                    type="button"
                    onClick={() => onOpenOrders('pendente')}
                    className="text-[11px] font-bold text-primary hover:underline shrink-0 cursor-pointer"
                  >
                    Ver todos →
                  </button>
                )}
              </div>

              {adminSummary.upcomingQueue.length === 0 ? (
                <div className="py-3 px-3 text-xs text-muted text-center">
                  Nenhum pedido pendente, em rota ou na próxima entrega no momento.
                </div>
              ) : (
                <ul className="divide-y divide-border">
                  {adminSummary.upcomingQueue.map((o) => {
                    const statusDot =
                      o.status === 'proxima'
                        ? 'bg-fuchsia-500'
                        : o.status === 'em_rota'
                          ? 'bg-primary'
                          : 'bg-amber-500';
                    const statusLabel =
                      o.status === 'proxima'
                        ? 'Próxima'
                        : o.status === 'em_rota'
                          ? 'Em Rota'
                          : 'Pendente';
                    const qtySummary = getOrderQuantitySummary(
                      o,
                      adminSummary.productUnitsById
                    );
                    const bairroLabel = o.cliente_bairro || o.clientes?.bairro || 'Sem bairro';

                    return (
                      <li
                        key={o.id}
                        onClick={() => onOpenOrders?.(o.status)}
                        className="py-2 px-3 flex items-center justify-between gap-2 text-xs hover:bg-surface-2/60 transition-colors cursor-pointer"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5 min-w-0">
                            <span className={`w-2 h-2 rounded-full shrink-0 ${statusDot}`} />
                            <span className="font-semibold text-ink truncate">
                              {o.cliente_nome}
                            </span>
                            {o.vendedor_nome && (
                              <span className="text-[10px] text-muted truncate">
                                • {o.vendedor_nome}
                              </span>
                            )}
                          </div>
                          <p className="text-[10px] text-muted truncate pl-3.5">
                            {bairroLabel}
                            {qtySummary.label ? ` · ${qtySummary.label}` : ''} ·{' '}
                            {formatActiveScheduleLabel(o.data_entrega)}
                          </p>
                        </div>
                        <div className="flex flex-col items-end gap-0.5 shrink-0">
                          <span className="px-1.5 py-0 rounded bg-surface-2 border border-border text-[10px] font-semibold text-muted">
                            {statusLabel}
                          </span>
                          <span className="font-mono-num font-bold text-emerald-600 dark:text-emerald-400">
                            {formatBRL(o.valor_total)}
                          </span>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
            </GemaCard>
          )}

          {/* Fallback se todos os blocos forem desligados */}
          {!dashboardPrefs.acoes_rapidas &&
            !dashboardPrefs.volumes_entregar &&
            !dashboardPrefs.contadores_hoje &&
            !dashboardPrefs.lista_pedidos_ativos &&
            !dashboardPrefs.resumo_financeiro &&
            !dashboardPrefs.ranking_vendedores &&
            !dashboardPrefs.fiado_aberto && (
              <GemaCard padding="md" className="text-center space-y-2 py-6">
                <p className="text-sm font-bold text-ink">
                  Todos os blocos do Painel estão ocultos
                </p>
                <p className="text-xs text-muted">
                  Ative os módulos desejados em Configurações → Aparência &amp; Painel.
                </p>
              </GemaCard>
            )}

          <OrderDispatchModal
            open={dispatchModalOpen}
            onClose={() => setDispatchModalOpen(false)}
            orders={orders}
            products={products}
          />
        </div>
      ) : (
        /* Seller / Driver View: Strictly own order counts + Progressive Commission Summary */
        <div className="space-y-3">
          {isSeller ? (
            <>
              {/* Quick Alert: Em Análise (Storefront orders awaiting approval) */}
              {sellerDashboardStats.analysisCount > 0 && (
                <button
                  type="button"
                  onClick={() => onOpenOrders?.('analise')}
                  className="w-full px-3.5 py-2.5 rounded-2xl bg-amber-50 dark:bg-amber-950/40 border border-amber-300/80 dark:border-amber-700/60 flex items-center justify-between gap-2 text-left hover:border-amber-400 transition-colors cursor-pointer"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="w-7 h-7 rounded-xl bg-amber-500/20 text-amber-700 dark:text-amber-300 flex items-center justify-center shrink-0">
                      <Clock className="w-4 h-4" />
                    </span>
                    <div className="min-w-0">
                      <p className="text-xs font-bold text-amber-950 dark:text-amber-100 truncate">
                        {sellerDashboardStats.analysisCount}{' '}
                        {sellerDashboardStats.analysisCount === 1
                          ? 'pedido em análise'
                          : 'pedidos em análise'}
                      </p>
                      <p className="text-[11px] text-amber-800/80 dark:text-amber-300/80 truncate">
                        Aguardando aprovação da Loja Virtual
                      </p>
                    </div>
                  </div>
                  <span className="inline-flex items-center gap-0.5 text-[11px] font-bold text-amber-800 dark:text-amber-200 shrink-0">
                    Ver
                    <ChevronRight className="w-3.5 h-3.5" />
                  </span>
                </button>
              )}

              {/* Independent Order KPI Cards (Dia | Semana | Mês inside EACH card) */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {/* Card 1: Pedidos Finalizados (Entregues) */}
                <div className="rounded-2xl bg-surface border border-border p-3.5 gema-card-shadow flex flex-col justify-between gap-3">
                  <div className="flex items-start justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => onOpenOrders?.('entregue')}
                      className="flex items-center gap-2.5 text-left min-w-0 cursor-pointer group"
                    >
                      <span className="w-9 h-9 rounded-xl bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 flex items-center justify-center shrink-0">
                        <CheckCircle2 className="w-5 h-5" />
                      </span>
                      <div className="min-w-0">
                        <p className="text-xs font-bold text-ink group-hover:text-emerald-600 dark:group-hover:text-emerald-400 transition-colors truncate">
                          Pedidos Finalizados
                        </p>
                        <p className="text-[11px] text-muted truncate">
                          Entregues · {sellerDashboardStats.doneRange.label}
                        </p>
                      </div>
                    </button>

                    <div
                      role="group"
                      aria-label="Período de pedidos finalizados"
                      className="inline-flex p-0.5 rounded-lg bg-surface-2 border border-border shrink-0"
                    >
                      {(
                        [
                          { id: 'dia', label: 'Dia' },
                          { id: 'semana', label: 'Sem' },
                          { id: 'mes', label: 'Mês' },
                        ] as const
                      ).map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => setSellerDonePeriod(opt.id)}
                          aria-pressed={sellerDonePeriod === opt.id}
                          className={`h-6 px-2 rounded-md text-[10px] font-bold transition-all cursor-pointer whitespace-nowrap ${
                            sellerDonePeriod === opt.id
                              ? 'gema-gradient text-white shadow-xs'
                              : 'text-muted hover:text-ink'
                          }`}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => onOpenOrders?.('entregue')}
                    className="flex items-end justify-between gap-2 text-left cursor-pointer"
                  >
                    <span className="font-display text-3xl font-extrabold font-mono-num text-emerald-600 dark:text-emerald-400 leading-none">
                      {sellerDashboardStats.deliveredInSelectedPeriod}
                    </span>
                    <span className="text-[11px] font-semibold text-muted inline-flex items-center gap-0.5">
                      Ver entregues
                      <ChevronRight className="w-3.5 h-3.5" />
                    </span>
                  </button>
                </div>

                {/* Card 2: Em Andamento (Pendentes / Em Rota) */}
                <div className="rounded-2xl bg-surface border border-border p-3.5 gema-card-shadow flex flex-col justify-between gap-3">
                  <div className="flex items-start justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => onOpenOrders?.('pendente')}
                      className="flex items-center gap-2.5 text-left min-w-0 cursor-pointer group"
                    >
                      <span className="w-9 h-9 rounded-xl bg-amber-500/15 text-amber-600 dark:text-amber-400 flex items-center justify-center shrink-0">
                        <Truck className="w-5 h-5" />
                      </span>
                      <div className="min-w-0">
                        <p className="text-xs font-bold text-ink group-hover:text-amber-600 dark:group-hover:text-amber-400 transition-colors truncate">
                          Em Andamento
                        </p>
                        <p className="text-[11px] text-muted truncate">
                          Ativos · {sellerDashboardStats.activeRange.label}
                        </p>
                      </div>
                    </button>

                    <div
                      role="group"
                      aria-label="Período de pedidos em andamento"
                      className="inline-flex p-0.5 rounded-lg bg-surface-2 border border-border shrink-0"
                    >
                      {(
                        [
                          { id: 'dia', label: 'Dia' },
                          { id: 'semana', label: 'Sem' },
                          { id: 'mes', label: 'Mês' },
                        ] as const
                      ).map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => setSellerActivePeriod(opt.id)}
                          aria-pressed={sellerActivePeriod === opt.id}
                          className={`h-6 px-2 rounded-md text-[10px] font-bold transition-all cursor-pointer whitespace-nowrap ${
                            sellerActivePeriod === opt.id
                              ? 'gema-gradient text-white shadow-xs'
                              : 'text-muted hover:text-ink'
                          }`}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => onOpenOrders?.('pendente')}
                    className="flex items-end justify-between gap-2 text-left cursor-pointer"
                  >
                    <div className="flex items-baseline gap-2">
                      <span className="font-display text-3xl font-extrabold font-mono-num text-amber-600 dark:text-amber-400 leading-none">
                        {sellerDashboardStats.activeCount}
                      </span>
                      <span className="text-[11px] font-semibold text-muted">
                        {sellerDashboardStats.activePendingCount} pend ·{' '}
                        {sellerDashboardStats.activeRouteCount} rota
                      </span>
                    </div>
                    <span className="text-[11px] font-semibold text-muted inline-flex items-center gap-0.5">
                      Ver fila
                      <ChevronRight className="w-3.5 h-3.5" />
                    </span>
                  </button>
                </div>
              </div>

              {/* Meta Semanal em Formato de Níveis (Clicável) + Seus Pedidos · 7 dias */}
              <div className="grid grid-cols-1 lg:grid-cols-3 gap-2.5">
                <div className="flex flex-col gap-2.5">
                  <button
                    type="button"
                    onClick={() => setLevelsModalOpen(true)}
                    className="w-full text-left rounded-2xl bg-surface border border-border hover:border-primary/50 p-4 gema-card-shadow transition-all cursor-pointer flex flex-col justify-between gap-3 group flex-1"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 text-xs font-bold text-primary">
                        <Trophy className="w-4 h-4 shrink-0" />
                        <span>Níveis da Semana</span>
                      </span>
                      <span className="text-[10px] font-semibold text-muted">
                        Seg → Dom ({sellerDashboardStats.weekRange.label})
                      </span>
                    </div>

                    <div className="space-y-1">
                      <div className="flex items-baseline justify-between gap-2">
                        <p className="font-display text-xl font-extrabold text-ink group-hover:text-primary transition-colors">
                          {sellerDashboardStats.levelProgress.displayLevelLabel}
                        </p>
                        <span className="text-xs font-mono-num font-bold text-emerald-600 dark:text-emerald-400">
                          {sellerDashboardStats.levelProgress.valorPorPedidoAtual > 0
                            ? `${formatBRL(
                                sellerDashboardStats.levelProgress.valorPorPedidoAtual
                              )} / ped`
                            : `${sellerDashboardStats.deliveredInCurrentWeek} entr.`}
                        </span>
                      </div>
                      <p className="text-xs text-muted">
                        {sellerDashboardStats.levelProgress.nextLevel ? (
                          <>
                            Faltam{' '}
                            <strong className="text-ink font-bold">
                              {sellerDashboardStats.levelProgress.pedidosFaltantes}{' '}
                              {sellerDashboardStats.levelProgress.pedidosFaltantes === 1
                                ? 'pedido'
                                : 'pedidos'}
                            </strong>{' '}
                            para o{' '}
                            <strong className="text-primary font-bold">
                              {sellerDashboardStats.levelProgress.nextLevel.label}
                            </strong>
                          </>
                        ) : (
                          <strong className="text-emerald-600 dark:text-emerald-400">
                            Nível máximo atingido nesta semana!
                          </strong>
                        )}
                      </p>
                    </div>

                    <div className="space-y-1.5">
                      <div className="w-full h-2.5 rounded-full bg-surface-2 overflow-hidden border border-border">
                        <div
                          className="h-full rounded-full gema-gradient transition-all duration-500"
                          style={{
                            width: `${sellerDashboardStats.levelProgress.progressPercent}%`,
                          }}
                        />
                      </div>
                      <div className="flex items-center justify-between text-[11px] font-semibold">
                        <span className="text-muted font-mono-num">
                          {sellerDashboardStats.deliveredInCurrentWeek} entregas na semana
                        </span>
                        <span className="text-primary inline-flex items-center gap-0.5">
                          Ver níveis
                          <ChevronRight className="w-3.5 h-3.5" />
                        </span>
                      </div>
                    </div>
                  </button>

                  {onOpenEarnings && (
                    <Button
                      variant="gradient"
                      size="sm"
                      onClick={onOpenEarnings}
                      leftIcon={<Wallet className="w-3.5 h-3.5" />}
                      className="w-full h-9 text-xs rounded-xl"
                    >
                      Abrir Minhas Finanças
                    </Button>
                  )}
                </div>

                <GemaCard padding="sm" className="lg:col-span-2 flex flex-col justify-between gap-2 rounded-2xl">
                  <div className="flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <h2 className="text-sm font-bold text-ink truncate">
                        Seus Pedidos · 7 dias
                      </h2>
                      <p className="text-[11px] text-muted truncate">
                        Volume diário vinculado ao seu perfil
                      </p>
                    </div>
                    <Badge tone="success">Taxa: {sellerMetrics.deliveryRate}%</Badge>
                  </div>
                  <CapsuleBarChart
                    data={sellerChartData}
                    formatValue={(v) => `${v} ${v === 1 ? 'pedido' : 'pedidos'}`}
                    height={145}
                  />
                </GemaCard>
              </div>

              {/* Modal: Níveis Semanais */}
              <ModalShell
                open={levelsModalOpen}
                onClose={() => setLevelsModalOpen(false)}
                title="Níveis da Semana"
                subtitle={`Segunda a Domingo · ${sellerDashboardStats.weekRange.label}`}
                icon={<Trophy className="w-5 h-5" />}
                headerTone="gradient"
                maxWidth="md"
              >
                <div className="p-4 space-y-3">
                  <div className="p-3 rounded-2xl bg-primary-soft/60 border border-primary/25 flex items-center justify-between gap-3">
                    <div>
                      <p className="text-[11px] font-bold uppercase tracking-wide text-primary">
                        Seu progresso atual
                      </p>
                      <p className="text-base font-extrabold text-ink">
                        {sellerDashboardStats.levelProgress.displayLevelLabel} ·{' '}
                        {sellerDashboardStats.deliveredInCurrentWeek}{' '}
                        {sellerDashboardStats.deliveredInCurrentWeek === 1
                          ? 'pedido'
                          : 'pedidos'}
                      </p>
                    </div>
                    <div className="text-right">
                      <p className="text-[10px] font-semibold text-muted">Valor / pedido</p>
                      <p className="font-mono-num text-base font-extrabold text-emerald-600 dark:text-emerald-400">
                        {formatBRL(sellerDashboardStats.levelProgress.valorPorPedidoAtual)}
                      </p>
                    </div>
                  </div>

                  <ul className="space-y-2">
                    {sellerDashboardStats.levelProgress.levels.map((lv) => {
                      const isCurrent =
                        sellerDashboardStats.levelProgress.currentLevel?.level === lv.level;
                      const isCompleted =
                        sellerDashboardStats.deliveredInCurrentWeek >= lv.qtdMin &&
                        !isCurrent;

                      return (
                        <li
                          key={lv.level}
                          className={`p-3 rounded-2xl border flex items-center justify-between gap-3 transition-colors ${
                            isCurrent
                              ? 'bg-primary-soft border-primary/50 shadow-xs'
                              : isCompleted
                                ? 'bg-emerald-50/70 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-800/50'
                                : 'bg-surface-2/60 border-border'
                          }`}
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            <span
                              className={`w-8 h-8 rounded-xl flex items-center justify-center text-xs font-extrabold shrink-0 ${
                                isCurrent
                                  ? 'gema-gradient text-white'
                                  : isCompleted
                                    ? 'bg-emerald-600 text-white'
                                    : 'bg-surface border border-border text-muted'
                              }`}
                            >
                              {isCompleted ? (
                                <CheckCircle2 className="w-4 h-4" />
                              ) : (
                                lv.level
                              )}
                            </span>
                            <div className="min-w-0">
                              <div className="flex items-center gap-1.5 flex-wrap">
                                <span
                                  className={`text-sm font-bold ${
                                    isCurrent ? 'text-primary' : 'text-ink'
                                  }`}
                                >
                                  {lv.label}
                                </span>
                                {isCurrent && (
                                  <span className="px-2 py-0.5 rounded-full bg-primary text-white text-[10px] font-bold">
                                    Atual
                                  </span>
                                )}
                                {isCompleted && (
                                  <span className="px-2 py-0.5 rounded-full bg-emerald-600/15 text-emerald-700 dark:text-emerald-300 text-[10px] font-bold">
                                    Concluído
                                  </span>
                                )}
                              </div>
                              <p className="text-xs text-muted">{lv.rangeLabel}</p>
                            </div>
                          </div>

                          <div className="text-right shrink-0">
                            <p
                              className={`font-mono-num text-sm font-extrabold ${
                                isCurrent
                                  ? 'text-primary'
                                  : isCompleted
                                    ? 'text-emerald-700 dark:text-emerald-300'
                                    : 'text-ink'
                              }`}
                            >
                              {formatBRL(lv.valorPorPedido)}
                            </p>
                            <p className="text-[10px] text-muted">por pedido</p>
                          </div>
                        </li>
                      );
                    })}
                  </ul>

                  <p className="text-[11px] text-muted text-center">
                    Todos os pedidos entregues de segunda a domingo contam para o seu nível da semana.
                  </p>

                  <Button
                    type="button"
                    variant="secondary"
                    onClick={() => setLevelsModalOpen(false)}
                    className="w-full h-9 rounded-xl"
                  >
                    Fechar
                  </Button>
                </div>
              </ModalShell>
            </>
          ) : (
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-2">
              <StatCard
                gradient
                label="Entregues (Mês)"
                value={String(sellerMetrics.entreguesMes)}
                helper={`${sellerMetrics.pedidosMes} no mês`}
                icon={<Award />}
                onClick={() => onOpenOrders?.('entregue')}
              />

              <StatCard
                label="Pendentes"
                value={String(sellerMetrics.pendentes)}
                helper="Aguardando saída"
                icon={<Clock />}
                tone="warning"
                onClick={() => onOpenOrders?.('pendente')}
              />

              <StatCard
                label="Em Rota"
                value={String(sellerMetrics.emRota)}
                helper="Em entrega"
                icon={<Truck />}
                tone="purple"
                onClick={() => onOpenOrders?.('em_rota')}
              />

              <StatCard
                label="Total Entregue"
                value={String(sellerMetrics.entreguesTotal)}
                helper="Histórico"
                icon={<CheckCircle2 />}
                tone="success"
                onClick={() => onOpenOrders?.('entregue')}
              />
            </div>
          )}
        </div>
      )}
    </div>
  );
};
