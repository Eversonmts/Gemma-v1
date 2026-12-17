import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpRight,
  Award,
  BarChart3,
  CheckCircle2,
  Clock,
  Package,
  Plus,
  Truck,
  Wallet,
} from 'lucide-react';
import { supabase } from '../lib/supabase';
import { formatBRL, formatShortDate, getPeriodRange, todayISO } from '../lib/format';
import {
  EMPTY_FINANCEIRO_SALDOS,
  fetchFinanceiroExtrato,
  fetchFinanceiroSaldos,
  fetchFinanceiroSaldosFiado,
  FinanceApiResult,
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
  ComissaoFaixa,
  ComissaoPagamento,
  FinanceiroComissaoSemanal,
  FinanceiroExtratoItem,
  FinanceiroSaldoFiado,
  FinanceiroSaldos,
  Pedido,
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
import {
  BarDatum,
  CapsuleBarChart,
  DonutRingChart,
} from '../components/ui/Charts';

interface DashboardViewProps {
  refreshTrigger: number;
  currentUser?: UsuarioEquipe | null;
  onOpenNewOrder: () => void;
  onOpenResellers: () => void;
  onOpenFinance?: () => void;
  onOpenOrders?: () => void;
  onOpenEarnings?: () => void;
}

function getLastNDays(
  n: number
): Array<{ iso: string; shortLabel: string; fullLabel: string }> {
  const days: Array<{ iso: string; shortLabel: string; fullLabel: string }> = [];
  const weekdayFmt = new Intl.DateTimeFormat('pt-BR', { weekday: 'short' });
  const fullFmt = new Intl.DateTimeFormat('pt-BR', { day: '2-digit', month: 'short' });

  const now = new Date();
  for (let i = n - 1; i >= 0; i--) {
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - i);
    const yyyy = d.getFullYear();
    const mm = String(d.getMonth() + 1).padStart(2, '0');
    const dd = String(d.getDate()).padStart(2, '0');
    const iso = `${yyyy}-${mm}-${dd}`;
    const wk = weekdayFmt.format(d).replace('.', '');
    days.push({
      iso,
      shortLabel: wk.charAt(0).toUpperCase() + wk.slice(1, 3),
      fullLabel: fullFmt.format(d),
    });
  }
  return days;
}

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
  const [saldos, setSaldos] = useState<FinanceiroSaldos>(EMPTY_FINANCEIRO_SALDOS);
  const [saldosFiado, setSaldosFiado] = useState<FinanceiroSaldoFiado[]>([]);
  const [extrato, setExtrato] = useState<FinanceiroExtratoItem[]>([]);
  const [sellerCycles, setSellerCycles] = useState<FinanceiroComissaoSemanal[]>([]);
  const [sellerPayments, setSellerPayments] = useState<ComissaoPagamento[]>([]);
  const [commissionFaixas, setCommissionFaixas] = useState<ComissaoFaixa[]>([]);
  const [chartSource, setChartSource] = useState<'pedidos' | 'caixa'>('pedidos');
  const [loading, setLoading] = useState(true);
  const [supabaseError, setSupabaseError] = useState<SupabaseErrorState | null>(null);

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
          setSaldos(EMPTY_FINANCEIRO_SALDOS);
          setSaldosFiado([]);
          setExtrato([]);
          setSellerCycles([]);
          setSellerPayments([]);
          setCommissionFaixas([]);
          return;
        }
        const [ordersRes, cyclesRes, paymentsRes, faixasRes] = await Promise.all([
          supabase
            .from('pedidos')
            .select('*')
            .order('created_at', { ascending: false })
            .limit(1500),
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
        setSaldos(EMPTY_FINANCEIRO_SALDOS);
        setSaldosFiado([]);
        setExtrato([]);
        setSellerCycles(cyclesRes.ok ? cyclesRes.data ?? [] : []);
        setSellerPayments(paymentsRes.ok ? paymentsRes.data ?? [] : []);
        setCommissionFaixas(faixasRes.ok ? faixasRes.data ?? [] : []);
        return;
      }

      const [ordersRes, saldosRes, fiadoRes, extratoRes] = await Promise.all([
        supabase
          .from('pedidos')
          .select('id, cliente_nome, status, valor_total, data_entrega, created_at')
          .order('data_entrega', { ascending: false }),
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
        canSeeFinance
          ? fetchFinanceiroExtrato({ limit: 150 })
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

      setSupabaseError(null);
      setOrders((ordersRes.data || []) as Pedido[]);
      setSaldos(saldosRes.data || EMPTY_FINANCEIRO_SALDOS);
      setSaldosFiado(fiadoRes.data || []);
      setExtrato(extratoRes.ok ? extratoRes.data || [] : []);
      setSellerCycles([]);
      setSellerPayments([]);
      setCommissionFaixas([]);
    } catch (err: any) {
      setSupabaseError(extractSupabaseError(err, 'Erro ao carregar visão geral.'));
    } finally {
      setLoading(false);
    }
  }, [isAdmin, isSeller, canSeeFinance, canOpenClientsOrFiado, currentUser?.id, currentUser?.nome]);

  useEffect(() => {
    loadData();
  }, [loadData, refreshTrigger]);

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
    const emRota = ownOrders.filter((o) => o.status === 'em_rota').length;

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

  const adminOperationalSummary = useMemo(() => {
    const today = todayISO();
    const todaySalesOrders = orders.filter(
      (o) =>
        o.status !== 'cancelado' &&
        (o.data_entrega || o.created_at || '').slice(0, 10) === today
    );
    const totalVendasHoje = todaySalesOrders.reduce(
      (sum, o) => sum + (Number(o.valor_total) || 0),
      0
    );

    const resellersWithDebt = saldosFiado.filter(
      (c) => (Number(c.saldo_aberto) || 0) > 0
    ).length;

    const pendentesCount = orders.filter((o) => o.status === 'pendente').length;
    const emRotaCount = orders.filter((o) => o.status === 'em_rota').length;
    const entreguesCount = orders.filter((o) => o.status === 'entregue').length;
    const activeCount = pendentesCount + emRotaCount + entreguesCount;
    const deliveryRate =
      activeCount > 0 ? Math.round((entreguesCount / activeCount) * 100) : 0;

    const activeQueueOrders = orders
      .filter((o) => o.status === 'pendente' || o.status === 'em_rota')
      .slice(0, 5);

    return {
      totalVendasHoje,
      todayOrdersCount: todaySalesOrders.length,
      resellersWithDebt,
      pendentesCount,
      emRotaCount,
      entreguesCount,
      deliveryRate,
      activeQueueOrders,
    };
  }, [orders, saldosFiado]);

  const sevenDays = useMemo(() => getLastNDays(7), []);

  const adminChartData: BarDatum[] = useMemo(() => {
    return sevenDays.map((day) => {
      if (chartSource === 'caixa' && canSeeFinance) {
        const dayEntries = extrato.filter(
          (item) =>
            !item.ja_estornado &&
            !item.eh_estorno &&
            item.tipo === 'entrada' &&
            Boolean(item.conta_financeira) &&
            (item.data_movimentacao || item.created_at || '').slice(0, 10) === day.iso
        );
        const total = dayEntries.reduce((s, item) => s + (Number(item.valor) || 0), 0);
        return {
          label: day.shortLabel,
          value: total,
          tooltipTitle: `${day.fullLabel} · ${dayEntries.length} entrada(s)`,
          tooltipValue: formatBRL(total),
        };
      }

      const dayOrders = orders.filter(
        (o) =>
          o.status !== 'cancelado' &&
          (o.data_entrega || o.created_at || '').slice(0, 10) === day.iso
      );
      const total = dayOrders.reduce((s, o) => s + (Number(o.valor_total) || 0), 0);
      return {
        label: day.shortLabel,
        value: total,
        tooltipTitle: `${day.fullLabel} · ${dayOrders.length} ${
          dayOrders.length === 1 ? 'pedido' : 'pedidos'
        }`,
        tooltipValue: formatBRL(total),
      };
    });
  }, [sevenDays, chartSource, canSeeFinance, extrato, orders]);

  const sellerChartData: BarDatum[] = useMemo(() => {
    return sevenDays.map((day) => {
      const count = sellerMetrics.ownOrders.filter(
        (o) =>
          o.status !== 'cancelado' &&
          (o.data_entrega || o.created_at || '').slice(0, 10) === day.iso
      ).length;
      return {
        label: day.shortLabel,
        value: count,
        tooltipTitle: `${day.fullLabel}`,
        tooltipValue: `${count} ${count === 1 ? 'pedido' : 'pedidos'}`,
      };
    });
  }, [sevenDays, sellerMetrics.ownOrders]);

  const entregasDeficit = saldos.saldo_entregas < 0;
  const resultadoTotalCaixa = saldos.saldo_mercadorias + saldos.saldo_entregas;

  return (
    <div className="w-full max-w-full overflow-x-hidden space-y-3">
      {/* Compact Header Row */}
      <div className="flex items-center justify-between gap-2 min-w-0">
        <div className="min-w-0">
          <h1 className="font-display text-sm sm:text-base font-bold text-ink truncate">
            {isAdmin
              ? `Painel · ${currentUser?.nome || 'Admin'}`
              : `Painel · ${currentUser?.nome || 'Vendedor'}`}
          </h1>
          <p className="text-[11px] text-muted truncate">
            {isAdmin
              ? 'Caixa, pedidos de hoje e recebíveis'
              : 'Seus pedidos, entregas e comissões'}
          </p>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {canSeeFinance && onOpenFinance && (
            <Button
              variant="outline"
              size="sm"
              onClick={onOpenFinance}
              leftIcon={<BarChart3 className="w-3.5 h-3.5 text-primary" />}
              className="h-8 px-2.5 text-xs rounded-lg"
            >
              <span className="hidden sm:inline">Financeiro</span>
              <span className="sm:hidden">Caixa</span>
            </Button>
          )}
          {canCreateOrder && (
            <Button
              variant="gradient"
              size="sm"
              onClick={onOpenNewOrder}
              leftIcon={<Plus className="w-3.5 h-3.5" />}
              className="h-8 px-2.5 text-xs rounded-lg"
            >
              Novo Pedido
            </Button>
          )}
        </div>
      </div>

      <SupabaseErrorAlert
        error={supabaseError}
        onDismiss={() => setSupabaseError(null)}
      />

      {loading ? (
        <DashboardSkeleton />
      ) : isAdmin ? (
        <div className="space-y-3">
          {/* Pending Classification Slim Alert */}
          {canSeeFinance && saldos.qtd_pendente_classificacao > 0 && (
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

          {/* Compact 2x2 KPI Grid */}
          <div className="grid grid-cols-2 xl:grid-cols-4 gap-2">
            <StatCard
              gradient
              label="Resultado Caixa"
              value={formatBRL(resultadoTotalCaixa)}
              helper={`Hoje: ${formatBRL(adminOperationalSummary.totalVendasHoje)} (${adminOperationalSummary.todayOrdersCount})`}
              icon={<ArrowUpRight />}
              actionHint={`${adminOperationalSummary.pendentesCount + adminOperationalSummary.emRotaCount} ativos`}
              onClick={() => onOpenOrders?.()}
            />

            <StatCard
              label="Mercadorias"
              value={formatBRL(saldos.saldo_mercadorias)}
              helper={`+${formatBRL(saldos.receitas_mercadorias)} / -${formatBRL(
                saldos.despesas_mercadorias
              )}`}
              icon={<Package />}
              tone={saldos.saldo_mercadorias >= 0 ? 'purple' : 'danger'}
              onClick={canSeeFinance ? onOpenFinance : undefined}
            />

            <StatCard
              label="Entregas"
              value={formatBRL(saldos.saldo_entregas)}
              helper={
                entregasDeficit
                  ? `Déficit ${formatBRL(Math.abs(saldos.saldo_entregas))}`
                  : `+${formatBRL(saldos.receitas_entregas)} / -${formatBRL(
                      saldos.despesas_entregas
                    )}`
              }
              icon={<Truck />}
              tone={entregasDeficit ? 'danger' : 'success'}
              actionHint={entregasDeficit ? 'Déficit' : undefined}
              onClick={canSeeFinance ? onOpenFinance : undefined}
            />

            <StatCard
              label="Fiado Revenda"
              value={formatBRL(saldos.total_a_receber)}
              helper={`${adminOperationalSummary.resellersWithDebt} em aberto`}
              icon={<Wallet />}
              tone="warning"
              actionHint={canOpenClientsOrFiado ? 'Cobrar →' : undefined}
              onClick={() => {
                if (canOpenClientsOrFiado) onOpenResellers();
              }}
            />
          </div>

          {/* Slim Operational Strip + Active Orders Preview */}
          <GemaCard padding="none" className="overflow-hidden">
            <div className="px-2.5 py-2 border-b border-border flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <h2 className="text-sm font-bold text-ink truncate">
                  Resumo Operacional
                </h2>
                <span className="text-[11px] font-mono-num text-muted truncate">
                  {adminOperationalSummary.pendentesCount} pend ·{' '}
                  {adminOperationalSummary.emRotaCount} rota ·{' '}
                  {adminOperationalSummary.entreguesCount} entr
                </span>
              </div>
              {onOpenOrders && (
                <button
                  type="button"
                  onClick={onOpenOrders}
                  className="text-[11px] font-bold text-primary hover:underline shrink-0 cursor-pointer"
                >
                  Ver Fila →
                </button>
              )}
            </div>

            {adminOperationalSummary.activeQueueOrders.length === 0 ? (
              <div className="py-2 px-2.5 text-xs text-muted">
                Nenhum pedido pendente ou em rota no momento.
              </div>
            ) : (
              <ul className="divide-y divide-border">
                {adminOperationalSummary.activeQueueOrders.map((o) => (
                  <li
                    key={o.id}
                    onClick={() => onOpenOrders?.()}
                    className="py-1.5 px-2.5 flex items-center justify-between gap-2 text-xs hover:bg-surface-2/60 transition-colors cursor-pointer"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <span
                        className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                          o.status === 'em_rota' ? 'bg-primary' : 'bg-amber-500'
                        }`}
                      />
                      <span className="font-semibold text-ink truncate">
                        {o.cliente_nome}
                      </span>
                      <span className="text-[11px] text-muted shrink-0">
                        {o.status === 'em_rota' ? 'Em Rota' : 'Pendente'}
                      </span>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <span className="text-[11px] text-muted tabular-nums hidden sm:inline">
                        {o.data_entrega ? formatShortDate(o.data_entrega).slice(0, 5) : 'Hoje'}
                      </span>
                      <span className="font-mono-num font-bold text-emerald-600 dark:text-emerald-400">
                        {formatBRL(o.valor_total)}
                      </span>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </GemaCard>

          {/* Compact Analytics Row */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-2.5">
            <GemaCard padding="sm" className="lg:col-span-2 flex flex-col justify-between gap-2">
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <h2 className="text-sm font-bold text-ink truncate">
                    Movimentação · 7 dias
                  </h2>
                  <p className="text-[11px] text-muted truncate">
                    {chartSource === 'caixa'
                      ? 'Entradas no extrato oficial'
                      : 'Volume de pedidos por data'}
                  </p>
                </div>

                {canSeeFinance && (
                  <div className="inline-flex p-0.5 rounded-lg bg-surface-2 border border-border shrink-0">
                    <button
                      type="button"
                      onClick={() => setChartSource('pedidos')}
                      className={`px-2 py-1 rounded-md text-[11px] font-semibold transition-all cursor-pointer ${
                        chartSource === 'pedidos'
                          ? 'bg-surface text-primary shadow-xs'
                          : 'text-muted hover:text-ink'
                      }`}
                    >
                      Pedidos
                    </button>
                    <button
                      type="button"
                      onClick={() => setChartSource('caixa')}
                      className={`px-2 py-1 rounded-md text-[11px] font-semibold transition-all cursor-pointer ${
                        chartSource === 'caixa'
                          ? 'bg-surface text-primary shadow-xs'
                          : 'text-muted hover:text-ink'
                      }`}
                    >
                      Caixa
                    </button>
                  </div>
                )}
              </div>

              <CapsuleBarChart
                data={adminChartData}
                formatValue={(v) => formatBRL(v)}
                height={145}
              />
            </GemaCard>

            <GemaCard padding="sm" className="flex flex-col justify-between gap-2.5">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-sm font-bold text-ink">Status dos Pedidos</h2>
                <span className="text-[11px] font-semibold text-primary">
                  {adminOperationalSummary.deliveryRate}% entr.
                </span>
              </div>

              <div className="flex items-center justify-around gap-3">
                <DonutRingChart
                  size={112}
                  strokeWidth={11}
                  centerValue={`${adminOperationalSummary.deliveryRate}%`}
                  centerLabel="Entregues"
                  segments={[
                    {
                      label: 'Entregues',
                      value: adminOperationalSummary.entreguesCount,
                      color: 'var(--gema-primary)',
                    },
                    {
                      label: 'Em Rota',
                      value: adminOperationalSummary.emRotaCount,
                      color: 'var(--gema-success)',
                    },
                    {
                      label: 'Pendentes',
                      value: adminOperationalSummary.pendentesCount,
                      color: 'var(--gema-warning)',
                    },
                  ]}
                />

                <div className="space-y-1.5 text-xs min-w-[100px]">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] text-muted">Entregues</span>
                    <span className="font-mono-num font-bold text-primary">
                      {adminOperationalSummary.entreguesCount}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] text-muted">Em Rota</span>
                    <span className="font-mono-num font-bold text-success">
                      {adminOperationalSummary.emRotaCount}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] text-muted">Pendentes</span>
                    <span className="font-mono-num font-bold text-warning">
                      {adminOperationalSummary.pendentesCount}
                    </span>
                  </div>
                </div>
              </div>
            </GemaCard>
          </div>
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
                  onClick={() => onOpenOrders?.()}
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
                  onClick={() => onOpenOrders?.()}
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
                onClick={() => onOpenOrders?.()}
              />

              <StatCard
                label="Pendentes"
                value={String(sellerMetrics.pendentes)}
                helper="Aguardando saída"
                icon={<Clock />}
                tone="warning"
                onClick={() => onOpenOrders?.()}
              />

              <StatCard
                label="Em Rota"
                value={String(sellerMetrics.emRota)}
                helper="Em entrega"
                icon={<Truck />}
                tone="purple"
                onClick={() => onOpenOrders?.()}
              />

              <StatCard
                label="Total Entregue"
                value={String(sellerMetrics.entreguesTotal)}
                helper="Histórico"
                icon={<CheckCircle2 />}
                tone="success"
                onClick={() => onOpenOrders?.()}
              />
            </div>
          )}
        </div>
      )}
    </div>
  );
};
