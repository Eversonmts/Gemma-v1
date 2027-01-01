import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  CalendarRange,
  CheckCircle2,
  ClipboardList,
  Clock,
  DollarSign,
  MapPin,
  RefreshCw,
} from 'lucide-react';
import { fetchPedidosCompletos } from '../lib/pedidosViewApi';
import {
  formatBRL,
  formatarDataBR,
  getHojeLocalISO,
} from '../lib/format';
import {
  computeMemberPeriodStats,
  getOrderUnifiedDateISO,
  getUnifiedPeriodRange,
  UnifiedPeriod,
} from '../lib/periodFilter';
import { OrderStatus, Pedido } from '../types/gema';
import { ModalShell } from './ui/Modal';
import { Badge } from './ui/Badge';
import { Button } from './ui/Button';
import { SkeletonBlock } from './ui/Skeleton';
import {
  extractSupabaseError,
  SupabaseErrorAlert,
  SupabaseErrorState,
} from './SupabaseErrorAlert';

export interface SellerOrdersModalProps {
  open: boolean;
  memberId: string | null;
  memberName: string;
  role: 'vendedor' | 'entregador';
  initialPeriod: UnifiedPeriod;
  onClose: () => void;
}

const STATUS_BADGE: Record<
  OrderStatus,
  { label: string; tone: 'success' | 'warning' | 'purple' | 'danger' | 'neutral' }
> = {
  em_analise: { label: 'Análise', tone: 'danger' },
  analise: { label: 'Análise', tone: 'danger' },
  entregue: { label: 'Entregue', tone: 'success' },
  pendente: { label: 'Pendente', tone: 'warning' },
  em_rota: { label: 'Em Rota', tone: 'purple' },
  proxima: { label: 'Próxima', tone: 'warning' },
  remarcar: { label: 'Remarcar', tone: 'warning' },
  cancelado: { label: 'Cancelado', tone: 'danger' },
};

const QUICK_PERIODS: Array<{ key: UnifiedPeriod; label: string }> = [
  { key: 'ciclo', label: 'Ciclo Atual' },
  { key: 'mes', label: 'Mês (01 a 31)' },
  { key: 'todos', label: 'Todos os Pedidos' },
];

export const SellerOrdersModal: React.FC<SellerOrdersModalProps> = ({
  open,
  memberId,
  memberName,
  role,
  initialPeriod,
  onClose,
}) => {
  const [selectedPeriod, setSelectedPeriod] = useState<UnifiedPeriod>(initialPeriod);
  const [orders, setOrders] = useState<Pedido[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<SupabaseErrorState | null>(null);

  useEffect(() => {
    if (open) {
      setSelectedPeriod(initialPeriod);
    }
  }, [open, initialPeriod, memberId]);

  const loadMemberOrders = useCallback(async () => {
    if (!open || !memberId) return;
    setLoading(true);
    setError(null);
    try {
      const res = await fetchPedidosCompletos({
        vendedorId: role === 'vendedor' ? memberId : null,
        entregadorId: role === 'entregador' ? memberId : null,
        orderBy: 'created_desc',
        limit: 1500,
      });
      if (res.error) {
        setError(extractSupabaseError(res.error, 'Erro ao carregar pedidos.'));
        return;
      }
      setOrders((res.data || []) as Pedido[]);
    } catch (err: any) {
      setError(extractSupabaseError(err, 'Erro inesperado ao consultar pedidos.'));
    } finally {
      setLoading(false);
    }
  }, [open, memberId, role]);

  useEffect(() => {
    void loadMemberOrders();
  }, [loadMemberOrders]);

  const today = getHojeLocalISO();
  const periodInfo = useMemo(
    () => getUnifiedPeriodRange(selectedPeriod, today),
    [selectedPeriod, today]
  );

  const stats = useMemo(() => {
    if (!memberId) {
      return {
        delivered: 0,
        active: 0,
        canceled: 0,
        totalDeliveredValue: 0,
        totalOrdersInPeriod: 0,
        orders: [] as Pedido[],
      };
    }
    return computeMemberPeriodStats(orders, role, memberId, selectedPeriod, today);
  }, [orders, role, memberId, selectedPeriod, today]);

  const periodOptions = useMemo(() => {
    if (initialPeriod === 'hoje' || selectedPeriod === 'hoje') {
      return [{ key: 'hoje' as UnifiedPeriod, label: 'Hoje' }, ...QUICK_PERIODS];
    }
    return QUICK_PERIODS;
  }, [initialPeriod, selectedPeriod]);

  const sortedOrders = useMemo(() => {
    return [...stats.orders].sort((a, b) => {
      const dateCmp = getOrderUnifiedDateISO(b).localeCompare(
        getOrderUnifiedDateISO(a)
      );
      if (dateCmp !== 0) return dateCmp;
      return (b.created_at || '').localeCompare(a.created_at || '');
    });
  }, [stats.orders]);

  return (
    <ModalShell
      open={open}
      onClose={onClose}
      title={memberName || (role === 'entregador' ? 'Entregador' : 'Vendedor')}
      subtitle={
        role === 'entregador'
          ? 'Pedidos atribuídos ao entregador'
          : 'Ficha de pedidos e faturamento do vendedor'
      }
      icon={<ClipboardList className="w-5 h-5" />}
      headerTone="gradient"
      maxWidth="2xl"
    >
      <div className="p-3.5 sm:p-4 space-y-3">
        {/* Top Period Badge + Quick Switcher */}
        <div className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-primary-soft border border-primary/30 text-primary text-[11px] font-bold">
              <CalendarRange className="w-3.5 h-3.5 shrink-0" />
              <span>{periodInfo.badgeLabel}</span>
            </span>

            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => void loadMemberOrders()}
              disabled={loading}
              leftIcon={
                <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              }
              className="h-7 px-2 text-[11px]"
            >
              Atualizar
            </Button>
          </div>

          <div
            role="tablist"
            aria-label="Alternar período da ficha"
            className="flex items-center gap-1 p-1 rounded-xl bg-surface-2/80 border border-border overflow-x-auto whitespace-nowrap no-scrollbar"
          >
            {periodOptions.map((opt) => {
              const active = selectedPeriod === opt.key;
              return (
                <button
                  key={opt.key}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setSelectedPeriod(opt.key)}
                  className={`flex-1 min-h-[34px] px-2.5 rounded-lg text-[11px] font-bold transition-all cursor-pointer whitespace-nowrap shrink-0 ${
                    active
                      ? 'gema-gradient text-white shadow-xs'
                      : 'text-muted hover:text-ink hover:bg-surface'
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>
        </div>

        <SupabaseErrorAlert error={error} onDismiss={() => setError(null)} />

        {/* Live Recalculated Summary Cards */}
        <div className="grid grid-cols-3 gap-2">
          <div className="p-2.5 rounded-xl bg-emerald-500/10 border border-emerald-500/25 space-y-0.5 min-w-0">
            <div className="flex items-center justify-between gap-1 text-[10px] font-bold text-emerald-700 dark:text-emerald-300">
              <span className="truncate">Entregues</span>
              <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
            </div>
            <p className="font-mono-num text-base sm:text-lg font-extrabold text-emerald-700 dark:text-emerald-300">
              {loading ? '—' : stats.delivered}
            </p>
            <p className="text-[9.5px] text-emerald-700/80 dark:text-emerald-300/75 truncate">
              {periodInfo.shortButtonLabel}
            </p>
          </div>

          <div className="p-2.5 rounded-xl bg-amber-500/10 border border-amber-500/25 space-y-0.5 min-w-0">
            <div className="flex items-center justify-between gap-1 text-[10px] font-bold text-amber-700 dark:text-amber-300">
              <span className="truncate">Ativos / Pend.</span>
              <Clock className="w-3.5 h-3.5 shrink-0" />
            </div>
            <p className="font-mono-num text-base sm:text-lg font-extrabold text-amber-700 dark:text-amber-300">
              {loading ? '—' : stats.active}
            </p>
            <p className="text-[9.5px] text-amber-700/80 dark:text-amber-300/75 truncate">
              {periodInfo.shortButtonLabel}
            </p>
          </div>

          <div className="p-2.5 rounded-xl bg-primary-soft border border-primary/25 space-y-0.5 min-w-0">
            <div className="flex items-center justify-between gap-1 text-[10px] font-bold text-primary">
              <span className="truncate">Valor Total</span>
              <DollarSign className="w-3.5 h-3.5 shrink-0" />
            </div>
            <p className="font-mono-num text-sm sm:text-base font-extrabold text-primary truncate">
              {loading ? '—' : formatBRL(stats.totalDeliveredValue)}
            </p>
            <p className="text-[9.5px] text-primary/80 truncate">
              Entregues no período
            </p>
          </div>
        </div>

        {/* Orders List */}
        {loading ? (
          <div className="space-y-2">
            {[1, 2, 3, 4].map((n) => (
              <SkeletonBlock key={n} className="h-14 w-full rounded-xl" />
            ))}
          </div>
        ) : sortedOrders.length === 0 ? (
          <div className="py-8 px-4 rounded-xl border border-dashed border-border bg-surface-2/40 text-center space-y-1">
            <p className="text-sm font-bold text-ink">
              Nenhum pedido neste período
            </p>
            <p className="text-xs text-muted">
              {periodInfo.label}. Alterne o período acima para ver outros registros.
            </p>
          </div>
        ) : (
          <div className="space-y-1.5 max-h-[48vh] overflow-y-auto pr-0.5">
            {sortedOrders.map((order) => {
              const badge = STATUS_BADGE[order.status] || {
                label: order.status,
                tone: 'neutral' as const,
              };
              const dateISO = getOrderUnifiedDateISO(order);
              const itemsCount = (order.pedido_itens || []).reduce(
                (s, it) => s + (Number(it.quantidade) || 0),
                0
              );
              const bairro = order.clientes?.bairro?.trim();
              const isUnscheduledActive =
                !order.data_entrega &&
                (order.status === 'pendente' ||
                  order.status === 'em_rota' ||
                  order.status === 'proxima');

              return (
                <div
                  key={order.id}
                  className="p-2.5 rounded-xl bg-surface border border-border flex items-center justify-between gap-2.5 min-w-0"
                >
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <div className="flex items-center gap-1.5 min-w-0 flex-wrap">
                      <span className="text-xs font-bold text-ink truncate max-w-[190px] sm:max-w-[260px]">
                        {order.cliente_nome || 'Cliente'}
                      </span>
                      <Badge tone={badge.tone}>{badge.label}</Badge>
                    </div>
                    <div className="flex items-center gap-2 text-[10.5px] text-muted flex-wrap">
                      <span className="font-mono-num">
                        {formatarDataBR(dateISO)}
                        {isUnscheduledActive ? ' (Fila Hoje)' : ''}
                      </span>
                      {bairro && (
                        <span className="inline-flex items-center gap-0.5 truncate max-w-[150px]">
                          <MapPin className="w-3 h-3 shrink-0" />
                          {bairro}
                        </span>
                      )}
                      {itemsCount > 0 && <span>{itemsCount} item(ns)</span>}
                    </div>
                  </div>
                  <div className="text-right shrink-0">
                    <p
                      className={`font-mono-num text-xs font-bold ${
                        order.status === 'entregue'
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : order.status === 'cancelado'
                            ? 'text-rose-500 line-through'
                            : 'text-ink'
                      }`}
                    >
                      {formatBRL(order.valor_total)}
                    </p>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </ModalShell>
  );
};
