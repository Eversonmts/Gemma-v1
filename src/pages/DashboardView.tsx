import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpRight,
  BarChart3,
  CheckCircle2,
  Clock,
  Package,
  Plus,
  ShoppingBag,
  Truck,
  Wallet,
} from 'lucide-react';
import { supabase } from '../lib/supabase';
import { formatBRL, getPeriodRange, todayISO } from '../lib/format';
import {
  EMPTY_FINANCEIRO_SALDOS,
  fetchFinanceiroSaldos,
  fetchFinanceiroSaldosFiado,
  FinanceApiResult,
} from '../lib/financeApi';
import {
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

interface DashboardViewProps {
  refreshTrigger: number;
  currentUser?: UsuarioEquipe | null;
  onOpenNewOrder: () => void;
  onOpenResellers: () => void;
  onOpenFinance?: () => void;
  onOpenOrders?: () => void;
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
  const [loading, setLoading] = useState(true);
  const [supabaseError, setSupabaseError] = useState<SupabaseErrorState | null>(null);

  const isAdmin = currentUser?.perfil === 'admin';
  const canSeeFinance = isAdmin && Boolean(currentUser?.ver_financeiro);
  const canCreateOrder = !currentUser || Boolean(currentUser.criar_pedidos);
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
          return;
        }
        const { data, error } = await supabase
          .from('pedidos')
          .select('id, status, valor_total, data_entrega, created_at, vendedor_id')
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
        return;
      }

      const [ordersRes, saldosRes, fiadoRes] = await Promise.all([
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
    const today = todayISO();
    const monthRange = getPeriodRange('mes');

    const ownOrders = currentUser?.id
      ? orders.filter((o) => o.vendedor_id === currentUser.id)
      : [];

    const todaySalesOrders = ownOrders.filter(
      (o) =>
        o.status !== 'cancelado' &&
        (o.data_entrega || o.created_at || '').slice(0, 10) === today
    );
    const totalVendasHoje = todaySalesOrders.reduce(
      (sum, o) => sum + (Number(o.valor_total) || 0),
      0
    );

    const monthSalesOrders = ownOrders.filter((o) => {
      if (o.status === 'cancelado') return false;
      const d = (o.data_entrega || o.created_at || '').slice(0, 10);
      return d >= monthRange.start && d <= monthRange.end;
    });
    const totalVendasMes = monthSalesOrders.reduce(
      (sum, o) => sum + (Number(o.valor_total) || 0),
      0
    );

    const pendentes = ownOrders.filter((o) => o.status === 'pendente').length;
    const emRota = ownOrders.filter((o) => o.status === 'em_rota').length;
    const entregues = ownOrders.filter((o) => o.status === 'entregue').length;

    return {
      totalVendasHoje,
      todayOrdersCount: todaySalesOrders.length,
      totalVendasMes,
      monthOrdersCount: monthSalesOrders.length,
      pendentes,
      emRota,
      entregues,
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
      (c) => (Number(c.saldo_restante) || 0) > 0
    ).length;

    return {
      totalVendasHoje,
      todayOrdersCount: todaySalesOrders.length,
      resellersWithDebt,
    };
  }, [orders, saldosFiado]);

  const entregasDeficit = saldos.saldo_entregas < 0;

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-ink">
            {isAdmin ? 'Visão de Negócio' : 'Meu Desempenho'}
          </h1>
          <p className="text-sm text-muted mt-0.5">
            {isAdmin
              ? `Olá, ${currentUser?.nome || 'Admin'} · Saldos oficiais separados por conta e recebíveis.`
              : `Olá, ${currentUser?.nome || 'Vendedor'} · Acompanhamento exclusivo das suas vendas e pedidos.`}
          </p>
        </div>

        <div className="flex items-center gap-2 self-start sm:self-auto">
          {canSeeFinance && onOpenFinance && (
            <button
              type="button"
              onClick={onOpenFinance}
              className="min-h-[44px] px-4 py-2 rounded-xl border border-border bg-white text-ink text-sm font-semibold inline-flex items-center gap-2 hover:bg-slate-50 transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <BarChart3 className="w-4 h-4 text-primary" />
              Abrir Financeiro
            </button>
          )}
          {canCreateOrder && (
            <button
              type="button"
              onClick={onOpenNewOrder}
              className="hidden sm:inline-flex min-h-[44px] px-4 py-2.5 rounded-xl bg-primary text-white text-sm font-semibold items-center gap-2 hover:bg-primary-hover transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <Plus className="w-4 h-4" />
              Novo Pedido
            </button>
          )}
        </div>
      </div>

      <SupabaseErrorAlert
        error={supabaseError}
        onDismiss={() => setSupabaseError(null)}
      />

      {isAdmin ? (
        <div className="space-y-4">
          {canSeeFinance && saldos.qtd_pendente_classificacao > 0 && (
            <div className="p-4 rounded-2xl bg-amber-50 border border-amber-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-start gap-2.5">
                <AlertTriangle className="w-5 h-5 text-amber-700 shrink-0 mt-0.5" />
                <div>
                  <p className="text-sm font-bold text-amber-950">
                    {saldos.qtd_pendente_classificacao}{' '}
                    {saldos.qtd_pendente_classificacao === 1
                      ? 'lançamento antigo aguarda classificação'
                      : 'lançamentos antigos aguardam classificação'}
                  </p>
                  <p className="text-xs text-amber-800">
                    Estes lançamentos permanecem separados até definição manual de conta
                    (Mercadorias ou Entregas).
                  </p>
                </div>
              </div>
              {onOpenFinance && (
                <button
                  type="button"
                  onClick={onOpenFinance}
                  className="min-h-[40px] px-3.5 rounded-xl bg-amber-900 text-white text-xs font-semibold hover:bg-amber-950 cursor-pointer whitespace-nowrap shrink-0 self-start sm:self-center"
                >
                  Classificar Agora
                </button>
              )}
            </div>
          )}

          {/* Admin View: Official Separated Financial Balances + Today Sales + Fiado */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="bg-white p-5 rounded-2xl border border-border">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-muted">Saldo de Mercadorias</span>
                <Package className="w-4 h-4 text-primary" />
              </div>
              <p
                className={`font-mono-num text-2xl sm:text-3xl font-bold mt-2 ${
                  saldos.saldo_mercadorias >= 0 ? 'text-primary' : 'text-red-600'
                }`}
              >
                {loading ? '—' : formatBRL(saldos.saldo_mercadorias)}
              </p>
              <p className="text-xs text-muted mt-1.5 tabular-nums">
                +{formatBRL(saldos.receitas_mercadorias)} / -
                {formatBRL(saldos.despesas_mercadorias)}
              </p>
            </div>

            <div
              className={`p-5 rounded-2xl border ${
                entregasDeficit
                  ? 'bg-red-50/60 border-red-200'
                  : 'bg-white border-border'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-muted">Saldo de Entregas</span>
                {entregasDeficit ? (
                  <span className="px-2 py-0.5 rounded-md bg-red-100 text-red-700 text-[10px] font-bold uppercase">
                    Déficit
                  </span>
                ) : (
                  <Truck className="w-4 h-4 text-emerald-600" />
                )}
              </div>
              <p
                className={`font-mono-num text-2xl sm:text-3xl font-bold mt-2 ${
                  entregasDeficit ? 'text-red-600' : 'text-ink'
                }`}
              >
                {loading ? '—' : formatBRL(saldos.saldo_entregas)}
              </p>
              <p
                className={`text-xs mt-1.5 tabular-nums ${
                  entregasDeficit ? 'text-red-700 font-medium' : 'text-muted'
                }`}
              >
                {entregasDeficit
                  ? `Déficit de ${formatBRL(Math.abs(saldos.saldo_entregas))} (conta isolada)`
                  : `+${formatBRL(saldos.receitas_entregas)} / -${formatBRL(saldos.despesas_entregas)}`}
              </p>
            </div>

            <div className="bg-white p-5 rounded-2xl border border-border">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-muted">
                  Resultado Total (Caixa)
                </span>
                <ArrowUpRight className="w-4 h-4 text-ink" />
              </div>
              <p
                className={`font-mono-num text-2xl sm:text-3xl font-bold mt-2 ${
                  saldos.resultado_total >= 0 ? 'text-ink' : 'text-red-600'
                }`}
              >
                {loading ? '—' : formatBRL(saldos.resultado_total)}
              </p>
              <button
                type="button"
                onClick={() => onOpenOrders?.()}
                className="text-xs text-muted mt-1.5 hover:text-primary cursor-pointer text-left tabular-nums"
              >
                Hoje: {formatBRL(adminOperationalSummary.totalVendasHoje)} (
                {adminOperationalSummary.todayOrdersCount}{' '}
                {adminOperationalSummary.todayOrdersCount === 1 ? 'pedido' : 'pedidos'})
              </button>
            </div>

            <button
              type="button"
              onClick={() => {
                if (canOpenClientsOrFiado) onOpenResellers();
              }}
              className={`text-left bg-amber-50/85 border border-amber-200 rounded-2xl p-5 transition-colors ${
                canOpenClientsOrFiado ? 'hover:bg-amber-50 cursor-pointer' : 'cursor-default'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-bold text-amber-900">
                  A Receber (Fiado Revenda)
                </span>
                <Wallet className="w-4 h-4 text-amber-800 shrink-0" />
              </div>
              <p className="font-mono-num text-2xl sm:text-3xl font-bold text-amber-950 mt-2">
                {loading ? '—' : formatBRL(saldos.total_a_receber)}
              </p>
              <p className="text-xs text-amber-800 mt-1.5 flex items-center justify-between gap-1 tabular-nums">
                <span>
                  {adminOperationalSummary.resellersWithDebt}{' '}
                  {adminOperationalSummary.resellersWithDebt === 1
                    ? 'revendedor'
                    : 'revendedores'}
                </span>
                {canOpenClientsOrFiado && (
                  <span className="font-semibold underline">Cobrar →</span>
                )}
              </p>
            </button>
          </div>
        </div>
      ) : (
        /* Seller View: Strictly own sales (Today & Month) + own order counts */
        <div className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <button
              type="button"
              onClick={() => onOpenOrders?.()}
              className="bg-white p-5 rounded-2xl border border-border text-left hover:bg-slate-50/70 transition-colors cursor-pointer"
            >
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-muted">Minhas Vendas (Hoje)</span>
                <ShoppingBag className="w-4 h-4 text-primary" />
              </div>
              <p className="font-mono-num text-2xl sm:text-3xl font-bold text-ink mt-2">
                {loading ? '—' : formatBRL(sellerMetrics.totalVendasHoje)}
              </p>
              <p className="text-xs text-muted mt-1.5 tabular-nums">
                {sellerMetrics.todayOrdersCount}{' '}
                {sellerMetrics.todayOrdersCount === 1
                  ? 'pedido seu hoje'
                  : 'pedidos seus hoje'}
              </p>
            </button>

            <div className="bg-white p-5 rounded-2xl border border-border">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-muted">Minhas Vendas (Mês)</span>
                <ArrowUpRight className="w-4 h-4 text-emerald-600" />
              </div>
              <p className="font-mono-num text-2xl sm:text-3xl font-bold text-primary mt-2">
                {loading ? '—' : formatBRL(sellerMetrics.totalVendasMes)}
              </p>
              <p className="text-xs text-muted mt-1.5 tabular-nums">
                {sellerMetrics.monthOrdersCount}{' '}
                {sellerMetrics.monthOrdersCount === 1
                  ? 'pedido seu no mês'
                  : 'pedidos seus no mês'}
              </p>
            </div>
          </div>

          <div className="grid grid-cols-3 gap-3 sm:gap-4">
            <button
              type="button"
              onClick={() => onOpenOrders?.()}
              className="bg-white p-4 sm:p-5 rounded-2xl border border-border text-left hover:bg-slate-50/70 transition-colors cursor-pointer"
            >
              <div className="flex items-center justify-between gap-1">
                <span className="text-xs font-medium text-muted">Pendentes</span>
                <Clock className="w-4 h-4 text-amber-600 shrink-0" />
              </div>
              <p className="font-mono-num text-2xl sm:text-3xl font-bold text-ink mt-2">
                {loading ? '—' : sellerMetrics.pendentes}
              </p>
              <p className="text-[11px] text-muted mt-1">Aguardando saída</p>
            </button>

            <button
              type="button"
              onClick={() => onOpenOrders?.()}
              className="bg-white p-4 sm:p-5 rounded-2xl border border-border text-left hover:bg-slate-50/70 transition-colors cursor-pointer"
            >
              <div className="flex items-center justify-between gap-1">
                <span className="text-xs font-medium text-muted">Em Rota</span>
                <Truck className="w-4 h-4 text-primary shrink-0" />
              </div>
              <p className="font-mono-num text-2xl sm:text-3xl font-bold text-ink mt-2">
                {loading ? '—' : sellerMetrics.emRota}
              </p>
              <p className="text-[11px] text-muted mt-1">Em entrega</p>
            </button>

            <button
              type="button"
              onClick={() => onOpenOrders?.()}
              className="bg-white p-4 sm:p-5 rounded-2xl border border-border text-left hover:bg-slate-50/70 transition-colors cursor-pointer"
            >
              <div className="flex items-center justify-between gap-1">
                <span className="text-xs font-medium text-muted">Entregues</span>
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
              </div>
              <p className="font-mono-num text-2xl sm:text-3xl font-bold text-emerald-700 mt-2">
                {loading ? '—' : sellerMetrics.entregues}
              </p>
              <p className="text-[11px] text-muted mt-1">Concluídos</p>
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
