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
import { formatBRL, getPeriodRange, todayISO } from '../lib/format';
import {
  EMPTY_FINANCEIRO_SALDOS,
  fetchFinanceiroExtrato,
  fetchFinanceiroSaldos,
  fetchFinanceiroSaldosFiado,
  FinanceApiResult,
} from '../lib/financeApi';
import {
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
}

function getLastNDays(n: number): Array<{ iso: string; shortLabel: string; fullLabel: string }> {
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
}) => {
  const [orders, setOrders] = useState<Pedido[]>([]);
  const [saldos, setSaldos] = useState<FinanceiroSaldos>(EMPTY_FINANCEIRO_SALDOS);
  const [saldosFiado, setSaldosFiado] = useState<FinanceiroSaldoFiado[]>([]);
  const [extrato, setExtrato] = useState<FinanceiroExtratoItem[]>([]);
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
          return;
        }
        const { data, error } = await supabase
          .from('pedidos')
          .select('id, status, data_entrega, created_at, vendedor_id')
          .eq('vendedor_id', currentUser.id)
          .order('data_entrega', { ascending: false });

        if (error) {
          setSupabaseError(extractSupabaseError(error));
          return;
        }

        setSupabaseError(null);
        setOrders((data || []) as Pedido[]);
        setSaldos(EMPTY_FINANCEIRO_SALDOS);
        setSaldosFiado([]);
        setExtrato([]);
        return;
      }

      const [ordersRes, saldosRes, fiadoRes, extratoRes] = await Promise.all([
        supabase
          .from('pedidos')
          .select('id, status, valor_total, data_entrega, created_at')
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
    } catch (err: any) {
      setSupabaseError(extractSupabaseError(err, 'Erro ao carregar visão geral.'));
    } finally {
      setLoading(false);
    }
  }, [isAdmin, canSeeFinance, canOpenClientsOrFiado, currentUser?.id]);

  useEffect(() => {
    loadData();
  }, [loadData, refreshTrigger]);

  const sellerMetrics = useMemo(() => {
    const monthRange = getPeriodRange('mes');

    const ownOrders = currentUser?.id
      ? orders.filter((o) => o.vendedor_id === currentUser.id)
      : [];

    const pendentes = ownOrders.filter((o) => o.status === 'pendente').length;
    const emRota = ownOrders.filter((o) => o.status === 'em_rota').length;

    const entreguesMes = ownOrders.filter((o) => {
      if (o.status !== 'entregue') return false;
      const d = (o.data_entrega || o.created_at || '').slice(0, 10);
      return d >= monthRange.start && d <= monthRange.end;
    }).length;

    const entreguesTotal = ownOrders.filter((o) => o.status === 'entregue').length;
    const pedidosMes = ownOrders.filter((o) => {
      if (o.status === 'cancelado') return false;
      const d = (o.data_entrega || o.created_at || '').slice(0, 10);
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
  }, [orders, currentUser?.id]);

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

    return {
      totalVendasHoje,
      todayOrdersCount: todaySalesOrders.length,
      resellersWithDebt,
      pendentesCount,
      emRotaCount,
      entreguesCount,
      deliveryRate,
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
    <div className="space-y-6">
      {/* Header Row */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <div className="inline-flex items-center gap-2 mb-1">
            <Badge tone="purple">
              {isAdmin ? 'Visão Executiva' : 'Painel Comercial'}
            </Badge>
          </div>
          <h1 className="font-display text-2xl sm:text-3xl font-extrabold tracking-tight text-ink">
            {isAdmin
              ? `Olá, ${currentUser?.nome || 'Admin'}`
              : `Olá, ${currentUser?.nome || 'Vendedor'}`}
          </h1>
          <p className="text-sm text-muted mt-0.5">
            {isAdmin
              ? 'Saldos separados por conta, volume de pedidos e recebíveis em tempo real.'
              : 'Acompanhamento exclusivo dos seus pedidos e entregas realizadas.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 self-start sm:self-auto">
          {canSeeFinance && onOpenFinance && (
            <Button
              variant="outline"
              onClick={onOpenFinance}
              leftIcon={<BarChart3 className="w-4 h-4 text-primary" />}
            >
              Abrir Financeiro
            </Button>
          )}
          {canCreateOrder && (
            <Button
              variant="gradient"
              onClick={onOpenNewOrder}
              leftIcon={<Plus className="w-4 h-4" />}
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
        <div className="space-y-6">
          {/* Pending Classification Alert */}
          {canSeeFinance && saldos.qtd_pendente_classificacao > 0 && (
            <div className="p-4 rounded-2xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/60 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-start gap-3">
                <div className="w-9 h-9 rounded-xl bg-amber-100 dark:bg-amber-900/60 text-amber-700 dark:text-amber-300 flex items-center justify-center shrink-0">
                  <AlertTriangle className="w-5 h-5" />
                </div>
                <div>
                  <p className="text-sm font-bold text-amber-950 dark:text-amber-200">
                    {saldos.qtd_pendente_classificacao}{' '}
                    {saldos.qtd_pendente_classificacao === 1
                      ? 'lançamento antigo aguarda classificação'
                      : 'lançamentos antigos aguardam classificação'}
                  </p>
                  <p className="text-xs text-amber-800 dark:text-amber-300/80">
                    Estes lançamentos permanecem separados até definição manual de conta
                    (Mercadorias ou Entregas).
                  </p>
                </div>
              </div>
              {onOpenFinance && (
                <button
                  type="button"
                  onClick={onOpenFinance}
                  className="min-h-[38px] px-4 rounded-xl bg-amber-900 hover:bg-amber-950 dark:bg-amber-500 dark:text-slate-950 text-white text-xs font-bold cursor-pointer whitespace-nowrap shrink-0 self-start sm:self-center"
                >
                  Classificar Agora
                </button>
              )}
            </div>
          )}

          {/* Top 4 KPI Cards: Resultado Total (Hero Gradient) + Mercadorias + Entregas + Fiado */}
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
            <StatCard
              gradient
              label="Resultado Total de Caixa"
              value={formatBRL(resultadoTotalCaixa)}
              helper={`Mercadorias + Entregas · Hoje: ${formatBRL(
                adminOperationalSummary.totalVendasHoje
              )}`}
              icon={<ArrowUpRight className="w-5 h-5" />}
              actionHint={`${adminOperationalSummary.todayOrdersCount} ${
                adminOperationalSummary.todayOrdersCount === 1 ? 'pedido hoje' : 'pedidos hoje'
              }`}
              onClick={() => onOpenOrders?.()}
            />

            <StatCard
              label="Saldo de Mercadorias"
              value={formatBRL(saldos.saldo_mercadorias)}
              helper={`+${formatBRL(saldos.receitas_mercadorias)} / -${formatBRL(
                saldos.despesas_mercadorias
              )}`}
              icon={<Package className="w-5 h-5" />}
              tone={saldos.saldo_mercadorias >= 0 ? 'purple' : 'danger'}
              onClick={canSeeFinance ? onOpenFinance : undefined}
            />

            <StatCard
              label="Saldo de Entregas"
              value={formatBRL(saldos.saldo_entregas)}
              helper={
                entregasDeficit
                  ? `Déficit de ${formatBRL(Math.abs(saldos.saldo_entregas))} (conta isolada)`
                  : `+${formatBRL(saldos.receitas_entregas)} / -${formatBRL(
                      saldos.despesas_entregas
                    )}`
              }
              icon={<Truck className="w-5 h-5" />}
              tone={entregasDeficit ? 'danger' : 'success'}
              actionHint={entregasDeficit ? 'DÉFICIT' : 'Conta isolada'}
              onClick={canSeeFinance ? onOpenFinance : undefined}
            />

            <StatCard
              label="A Receber (Fiado Revenda)"
              value={formatBRL(saldos.total_a_receber)}
              helper={`${adminOperationalSummary.resellersWithDebt} ${
                adminOperationalSummary.resellersWithDebt === 1
                  ? 'revendedor em aberto'
                  : 'revendedores em aberto'
              }`}
              icon={<Wallet className="w-5 h-5" />}
              tone="warning"
              actionHint={canOpenClientsOrFiado ? 'Cobrar →' : undefined}
              onClick={() => {
                if (canOpenClientsOrFiado) onOpenResellers();
              }}
            />
          </div>

          {/* Analytics Row: 7-day Flow Bar Chart + Real Status Donut Ring */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
            <GemaCard className="lg:col-span-2 flex flex-col justify-between">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-4">
                <div>
                  <h2 className="font-display text-lg font-bold text-ink">
                    Movimentação — Últimos 7 dias
                  </h2>
                  <p className="text-xs text-muted mt-0.5">
                    {chartSource === 'caixa'
                      ? 'Entradas confirmadas no extrato oficial (Mercadorias + Entregas)'
                      : 'Volume financeiro de pedidos programados por data de entrega'}
                  </p>
                </div>

                {canSeeFinance && (
                  <div className="inline-flex p-1 rounded-xl bg-surface-2 border border-border self-start sm:self-auto">
                    <button
                      type="button"
                      onClick={() => setChartSource('pedidos')}
                      className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all cursor-pointer ${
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
                      className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all cursor-pointer ${
                        chartSource === 'caixa'
                          ? 'bg-surface text-primary shadow-xs'
                          : 'text-muted hover:text-ink'
                      }`}
                    >
                      Entradas Caixa
                    </button>
                  </div>
                )}
              </div>

              <CapsuleBarChart
                data={adminChartData}
                formatValue={(v) => formatBRL(v)}
                height={196}
              />
            </GemaCard>

            <GemaCard className="flex flex-col justify-between gap-5">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h2 className="font-display text-lg font-bold text-ink">
                    Status dos Pedidos
                  </h2>
                  <p className="text-xs text-muted mt-0.5">
                    Distribuição operacional real
                  </p>
                </div>
                <Badge tone="purple">Geral</Badge>
              </div>

              <div className="flex justify-center py-1">
                <DonutRingChart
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
              </div>

              <div className="grid grid-cols-3 gap-2 pt-2 border-t border-border">
                <div className="text-center">
                  <p className="text-[11px] font-medium text-muted">Entregues</p>
                  <p className="font-mono-num text-base font-bold text-primary mt-0.5">
                    {adminOperationalSummary.entreguesCount}
                  </p>
                </div>
                <div className="text-center">
                  <p className="text-[11px] font-medium text-muted">Em Rota</p>
                  <p className="font-mono-num text-base font-bold text-success mt-0.5">
                    {adminOperationalSummary.emRotaCount}
                  </p>
                </div>
                <div className="text-center">
                  <p className="text-[11px] font-medium text-muted">Pendentes</p>
                  <p className="font-mono-num text-base font-bold text-warning mt-0.5">
                    {adminOperationalSummary.pendentesCount}
                  </p>
                </div>
              </div>
            </GemaCard>
          </div>
        </div>
      ) : (
        /* Seller / Driver View: Strictly own order counts + Delivered Orders (Goal / Commission base) — ZERO company financials */
        <div className="space-y-6">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <StatCard
              gradient
              label="Pedidos Entregues (Mês)"
              value={String(sellerMetrics.entreguesMes)}
              helper={`${sellerMetrics.pedidosMes} ${
                sellerMetrics.pedidosMes === 1 ? 'pedido no mês' : 'pedidos no mês'
              }`}
              icon={<Award className="w-5 h-5" />}
              actionHint="Meta / Comissão"
              onClick={() => onOpenOrders?.()}
            />

            <StatCard
              label="Pendentes"
              value={String(sellerMetrics.pendentes)}
              helper="Seus pedidos aguardando saída"
              icon={<Clock className="w-5 h-5" />}
              tone="warning"
              onClick={() => onOpenOrders?.()}
            />

            <StatCard
              label="Em Rota"
              value={String(sellerMetrics.emRota)}
              helper="Em entrega no momento"
              icon={<Truck className="w-5 h-5" />}
              tone="purple"
              onClick={() => onOpenOrders?.()}
            />

            <StatCard
              label="Total Histórico Entregue"
              value={String(sellerMetrics.entreguesTotal)}
              helper="Pedidos vinculados a você"
              icon={<CheckCircle2 className="w-5 h-5" />}
              tone="success"
              onClick={() => onOpenOrders?.()}
            />
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
            <GemaCard className="lg:col-span-2">
              <div className="mb-4">
                <h2 className="font-display text-lg font-bold text-ink">
                  Seus Pedidos — Últimos 7 dias
                </h2>
                <p className="text-xs text-muted mt-0.5">
                  Quantidade diária de pedidos vinculados ao seu perfil
                </p>
              </div>
              <CapsuleBarChart
                data={sellerChartData}
                formatValue={(v) => `${v} ${v === 1 ? 'pedido' : 'pedidos'}`}
                height={185}
              />
            </GemaCard>

            <GemaCard className="flex flex-col justify-between gap-4">
              <div>
                <Badge tone="purple">Base de Produtividade</Badge>
                <h2 className="font-display text-lg font-bold text-ink mt-2">
                  Taxa de Conclusão
                </h2>
                <p className="text-xs text-muted mt-0.5">
                  Entregas concluídas sobre pedidos ativos
                </p>
              </div>

              <div className="flex justify-center py-1">
                <DonutRingChart
                  centerValue={`${sellerMetrics.deliveryRate}%`}
                  centerLabel="Concluídos"
                  segments={[
                    {
                      label: 'Entregues',
                      value: sellerMetrics.entreguesTotal,
                      color: 'var(--gema-primary)',
                    },
                    {
                      label: 'Em Rota',
                      value: sellerMetrics.emRota,
                      color: 'var(--gema-success)',
                    },
                    {
                      label: 'Pendentes',
                      value: sellerMetrics.pendentes,
                      color: 'var(--gema-warning)',
                    },
                  ]}
                />
              </div>

              <p className="text-xs text-muted leading-relaxed border-t border-border pt-3">
                A contagem oficial de pedidos com status{' '}
                <strong className="text-ink">Entregue</strong> serve de base para
                acompanhamento de metas e cálculo futuro de comissões.
              </p>
            </GemaCard>
          </div>
        </div>
      )}
    </div>
  );
};
