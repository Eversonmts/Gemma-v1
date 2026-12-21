import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Award,
  CheckCircle2,
  Clock,
  DollarSign,
  Package,
  Plus,
  TrendingUp,
  Truck,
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
  formatTierRangeLabel,
  getThursdayCycleRange,
  isCurrentWeeklyCycle,
  matchOrderSeller,
  resolveCommissionOrderDateISO,
  resolveSellerTier,
} from '../lib/commissionApi';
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

  const sellerCommissionSummary = useMemo(() => {
    const fallbackCycle = getThursdayCycleRange();
    const activeCycle =
      sellerCycles.find((c) => isCurrentWeeklyCycle(c.ciclo_inicio, c.ciclo_fim)) ||
      sellerCycles[0] ||
      null;

    const entreguesNoCiclo = activeCycle
      ? activeCycle.pedidos_entregues
      : sellerMetrics.ownOrders.filter((o) => {
          if (o.status !== 'entregue') return false;
          const d = resolveCommissionOrderDateISO(o);
          return d >= fallbackCycle.inicio && d <= fallbackCycle.fim;
        }).length;

    const pendentes = activeCycle
      ? activeCycle.pedidos_pendentes
      : sellerMetrics.pendentes;
    const emRota = activeCycle ? activeCycle.pedidos_em_rota : sellerMetrics.emRota;

    const tierInfo = resolveSellerTier(
      entreguesNoCiclo,
      commissionFaixas,
      activeCycle
    );
    const valorPorPedido = activeCycle
      ? activeCycle.valor_por_pedido
      : tierInfo.currentTier?.valor_por_pedido ?? 0;
    const comissaoTotal = activeCycle
      ? activeCycle.valor_comissao_total
      : Number((entreguesNoCiclo * valorPorPedido).toFixed(2));
    const saldoAReceber = activeCycle
      ? activeCycle.saldo_a_receber
      : comissaoTotal;
    const ganhoProjetado = activeCycle
      ? activeCycle.ganho_projetado_total
      : Math.max(
          comissaoTotal,
          Number(((entreguesNoCiclo + pendentes + emRota) * valorPorPedido).toFixed(2))
        );
    const totalRecebido = sellerPayments.reduce(
      (sum, p) => sum + (Number(p.valor_pago) || 0),
      0
    );

    const progressPercent = tierInfo.nextTier
      ? Math.min(
          100,
          Math.round((entreguesNoCiclo / Math.max(1, tierInfo.nextTier.qtd_min)) * 100)
        )
      : entreguesNoCiclo > 0
        ? 100
        : 0;

    return {
      cicloLabel: activeCycle?.ciclo_label || fallbackCycle.label,
      entreguesNoCiclo,
      pendentes,
      emRota,
      emAndamento: pendentes + emRota,
      valorPorPedido,
      comissaoTotal,
      saldoAReceber,
      ganhoProjetado,
      totalRecebido,
      tierInfo,
      progressPercent,
    };
  }, [sellerCycles, sellerPayments, commissionFaixas, sellerMetrics]);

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
                    Total a Receber (Fiado)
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
              <div className="grid grid-cols-2 xl:grid-cols-4 gap-2">
                <StatCard
                  gradient
                  label="A Receber (Ciclo)"
                  value={formatBRL(sellerCommissionSummary.saldoAReceber)}
                  helper={`${sellerCommissionSummary.entreguesNoCiclo} × ${formatBRL(
                    sellerCommissionSummary.valorPorPedido
                  )}`}
                  icon={<Wallet />}
                  actionHint={sellerCommissionSummary.cicloLabel}
                  onClick={() => (onOpenEarnings || onOpenOrders)?.()}
                />

                <StatCard
                  label="Finalizados"
                  value={String(sellerCommissionSummary.entreguesNoCiclo)}
                  helper={
                    sellerCommissionSummary.tierInfo.nextTier
                      ? `Faltam ${sellerCommissionSummary.tierInfo.pedidosFaltantesProximaFaixa} p/ próx.`
                      : 'Faixa máxima'
                  }
                  icon={<CheckCircle2 />}
                  tone="success"
                  onClick={() => onOpenOrders?.('entregue')}
                />

                <StatCard
                  label="Previsibilidade"
                  value={formatBRL(sellerCommissionSummary.ganhoProjetado)}
                  helper={`${sellerCommissionSummary.tierInfo.rangeLabel} · ${formatBRL(
                    sellerCommissionSummary.valorPorPedido
                  )}/ped`}
                  icon={<Award />}
                  tone="purple"
                  actionHint={onOpenEarnings ? 'Ganhos →' : undefined}
                  onClick={onOpenEarnings}
                />

                <StatCard
                  label="Em Andamento"
                  value={String(sellerCommissionSummary.emAndamento)}
                  helper={`${sellerCommissionSummary.pendentes} pend · ${sellerCommissionSummary.emRota} rota`}
                  icon={<Truck />}
                  tone="warning"
                  onClick={() => onOpenOrders?.('pendente')}
                />
              </div>

              {/* Compact Meta Semanal + 7-day Volume */}
              <div className="grid grid-cols-1 lg:grid-cols-3 gap-2.5">
                <GemaCard padding="sm" className="flex flex-col justify-between gap-2.5">
                  <div className="space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <Badge tone="purple">Meta Semanal</Badge>
                      <span className="text-[11px] font-semibold text-muted">
                        {sellerCommissionSummary.cicloLabel}
                      </span>
                    </div>
                    <h2 className="text-sm font-bold text-ink">
                      {sellerCommissionSummary.tierInfo.nextTier
                        ? `Faltam ${sellerCommissionSummary.tierInfo.pedidosFaltantesProximaFaixa} entrega(s) p/ subir de faixa`
                        : sellerCommissionSummary.tierInfo.currentTier
                          ? 'Faixa máxima atingida!'
                          : 'Ciclo semanal (Qui → Qua)'}
                    </h2>
                    <p className="text-[11px] text-muted">
                      {sellerCommissionSummary.tierInfo.nextTier
                        ? `${sellerCommissionSummary.tierInfo.nextTier.qtd_min} entregas = ${formatBRL(
                            sellerCommissionSummary.tierInfo.nextTier.valor_por_pedido
                          )}/ped`
                        : 'Pagamento via Pix toda sexta-feira.'}
                    </p>
                  </div>

                  <div className="space-y-1">
                    <div className="flex items-center justify-between text-[11px] font-semibold">
                      <span className="text-muted">Progresso</span>
                      <span className="font-mono-num text-primary">
                        {sellerCommissionSummary.tierInfo.nextTier
                          ? `${sellerCommissionSummary.entreguesNoCiclo}/${sellerCommissionSummary.tierInfo.nextTier.qtd_min}`
                          : `${sellerCommissionSummary.entreguesNoCiclo} entregues`}
                      </span>
                    </div>
                    <div className="w-full h-2 rounded-full bg-surface-2 overflow-hidden border border-border">
                      <div
                        className="h-full rounded-full gema-gradient transition-all duration-500"
                        style={{ width: `${sellerCommissionSummary.progressPercent}%` }}
                      />
                    </div>
                  </div>

                  {onOpenEarnings && (
                    <Button
                      variant="gradient"
                      size="sm"
                      onClick={onOpenEarnings}
                      leftIcon={<Wallet className="w-3.5 h-3.5" />}
                      className="w-full h-8 text-xs rounded-lg"
                    >
                      Meus Ganhos &amp; Pix
                    </Button>
                  )}

                  {commissionFaixas.length > 0 && (
                    <div className="pt-2 border-t border-border space-y-1">
                      <p className="text-[11px] font-semibold uppercase tracking-wider text-muted">
                        Faixas Semanais
                      </p>
                      <ul className="space-y-1">
                        {commissionFaixas.map((f) => {
                          const isCurrent =
                            sellerCommissionSummary.tierInfo.currentTier?.id === f.id;
                          return (
                            <li
                              key={f.id}
                              className={`px-2.5 py-1.5 rounded-lg text-xs flex items-center justify-between gap-2 border ${
                                isCurrent
                                  ? 'bg-primary-soft border-primary/40 text-primary font-bold'
                                  : 'bg-surface-2/60 border-border text-ink'
                              }`}
                            >
                              <span>{formatTierRangeLabel(f)}</span>
                              <span className="font-mono-num font-bold">
                                {formatBRL(f.valor_por_pedido)}/ped
                              </span>
                            </li>
                          );
                        })}
                      </ul>
                    </div>
                  )}
                </GemaCard>

                <GemaCard padding="sm" className="lg:col-span-2 flex flex-col justify-between gap-2">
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
