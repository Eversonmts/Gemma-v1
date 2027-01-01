import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  Calendar,
  Edit2,
  History as HistoryIcon,
  MapPin,
  MessageCircle,
  Search,
  Trash2,
  Truck,
  User,
  X,
} from 'lucide-react';
import toast from 'react-hot-toast';
import { supabase } from '../lib/supabase';
import {
  buildOrderInRouteWhatsAppUrl,
  formatarDataBR,
  formatBRL,
  formatFullAddressForMaps,
  formatOrderMacroAddress,
  formatScheduleLabel,
  getHojeLocalISO,
  getOrderAddressParts,
  getOrderEffectiveDateISO,
  getPeriodRange,
  isOrderInAnalysisStatus,
} from '../lib/format';
import { PAYMENT_METHOD_DISPLAY } from '../lib/orderMutations';
import {
  deleteOrderWithReversal,
  transitionOrderStatus,
  updateOrderDeliveryDate,
} from '../lib/orderTransitions';
import { fetchFinanceiroResultadoEntregas } from '../lib/financeApi';
import { fetchPedidosCompletos } from '../lib/pedidosViewApi';
import {
  FinanceiroResultadoEntrega,
  HistoryPeriodFilter,
  HistoryStatusFilter,
  OrderStatus,
  Pedido,
  UsuarioEquipe,
} from '../types/gema';
import {
  extractSupabaseError,
  SupabaseErrorAlert,
  SupabaseErrorState,
} from '../components/SupabaseErrorAlert';
import { notificarEventoPedido } from '../lib/notifications';
import { CancelOrderModal } from '../components/CancelOrderModal';
import { ChangeDeliveryDateModal } from '../components/ChangeDeliveryDateModal';
import { DeleteOrderConfirmModal } from '../components/DeleteOrderConfirmModal';
import {
  OrderCompletionModal,
  OrderCompletionSubmission,
} from '../components/OrderCompletionModal';
import { GemaCard } from '../components/ui/Card';
import { Button } from '../components/ui/Button';
import { Badge, BadgeTone } from '../components/ui/Badge';
import { EmptyState } from '../components/ui/EmptyState';
import { SkeletonBlock } from '../components/ui/Skeleton';

interface HistoryViewProps {
  refreshTrigger: number;
  currentUser?: UsuarioEquipe | null;
  onEditOrder: (order: Pedido) => void;
  onOrderUpdated: () => void;
  onBackToOrders: () => void;
}

interface InRouteWhatsAppBanner {
  clienteNome: string;
  telefone: string | null;
  enderecoCompleto: string;
  valorTotal: number;
  formaPagamentoLabel: string;
}

const PAYMENT_LABEL: Record<string, string> = {
  pix: 'PIX',
  dinheiro: 'Dinheiro',
  cartao: 'Cartão',
  fiado: 'Fiado / A Prazo',
  nao_informado: 'Pgto a definir',
  '': 'Pgto a definir',
};

const STATUS_LABEL: Record<OrderStatus, string> = {
  em_analise: 'Em Análise',
  analise: 'Em Análise',
  pendente: 'Pendente',
  em_rota: 'Em Rota',
  proxima: 'Próxima',
  remarcar: 'Remarcar',
  entregue: 'Entregue',
  cancelado: 'Cancelado',
};

const STATUS_BADGE_TONE: Record<OrderStatus, BadgeTone> = {
  em_analise: 'warning',
  analise: 'warning',
  pendente: 'warning',
  em_rota: 'info',
  proxima: 'warning',
  remarcar: 'warning',
  entregue: 'success',
  cancelado: 'danger',
};

export const HistoryView: React.FC<HistoryViewProps> = ({
  refreshTrigger,
  currentUser = null,
  onEditOrder,
  onOrderUpdated,
  onBackToOrders,
}) => {
  const [orders, setOrders] = useState<Pedido[]>([]);
  const [sellers, setSellers] = useState<Array<{ id: string; nome: string }>>([]);
  const [deliveryResultsMap, setDeliveryResultsMap] = useState<
    Record<string, FinanceiroResultadoEntrega>
  >({});
  const [loading, setLoading] = useState(true);
  const [period, setPeriod] = useState<HistoryPeriodFilter>('todos');
  const [customStart, setCustomStart] = useState(getHojeLocalISO());
  const [customEnd, setCustomEnd] = useState(getHojeLocalISO());
  const [statusFilter, setStatusFilter] = useState<HistoryStatusFilter>('todos');
  const [sellerFilter, setSellerFilter] = useState<string>('todos');
  const [search, setSearch] = useState('');
  const [updatingId, setUpdatingId] = useState<string | null>(null);
  const [deletingOrder, setDeletingOrder] = useState<Pedido | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [completingOrder, setCompletingOrder] = useState<Pedido | null>(null);
  const [completingSaving, setCompletingSaving] = useState(false);
  const [completionError, setCompletionError] = useState<SupabaseErrorState | null>(null);
  const [cancelingOrder, setCancelingOrder] = useState<Pedido | null>(null);
  const [cancelSaving, setCancelSaving] = useState(false);
  const [cancelError, setCancelError] = useState<SupabaseErrorState | null>(null);
  const [editingDateOrder, setEditingDateOrder] = useState<Pedido | null>(null);
  const [dateSaving, setDateSaving] = useState(false);
  const [dateError, setDateError] = useState<SupabaseErrorState | null>(null);
  const [supabaseError, setSupabaseError] = useState<SupabaseErrorState | null>(null);
  const [inRouteBanner, setInRouteBanner] = useState<InRouteWhatsAppBanner | null>(null);

  const isAdmin = currentUser?.perfil === 'admin';
  const canSeeFinance = isAdmin;
  const isSeller = currentUser?.perfil === 'vendedor';
  const restrictBySeller =
    isSeller ||
    (Boolean(currentUser) &&
      !currentUser?.ver_todos_clientes &&
      currentUser?.perfil !== 'entregador');
  const canEditOrders = !currentUser || isSeller || Boolean(currentUser.editar_pedidos);
  const canDeleteOrders = !currentUser || Boolean(currentUser.excluir_pedidos);
  const canChangeStatus = !currentUser || isSeller || Boolean(currentUser.mudar_status_entrega);

  const loadOrders = useCallback(async () => {
    setLoading(true);
    try {
      const [ordersRes, deliveryRes, sellersRes] = await Promise.all([
        fetchPedidosCompletos({
          vendedorId: restrictBySeller && currentUser?.id ? currentUser.id : null,
          orderBy: 'created_desc',
          limit: 1500,
        }),
        canSeeFinance
          ? fetchFinanceiroResultadoEntregas()
          : Promise.resolve({ ok: true, data: [] as FinanceiroResultadoEntrega[] }),
        !restrictBySeller
          ? supabase
              .from('usuarios_equipe')
              .select('id, nome')
              .order('nome', { ascending: true })
          : Promise.resolve({ data: [], error: null }),
      ]);

      if (ordersRes.error) {
        setSupabaseError(extractSupabaseError(ordersRes.error));
        return;
      }

      setSupabaseError(null);
      setOrders((ordersRes.data || []) as unknown as Pedido[]);

      if (!sellersRes.error && sellersRes.data) {
        setSellers(
          (sellersRes.data as Array<{ id: string; nome: string }>).filter(
            (s) => s.id && s.nome
          )
        );
      }

      if (deliveryRes.ok && deliveryRes.data) {
        const nextMap: Record<string, FinanceiroResultadoEntrega> = {};
        for (const item of deliveryRes.data) {
          nextMap[item.pedido_id] = item;
        }
        setDeliveryResultsMap(nextMap);
      } else {
        setDeliveryResultsMap({});
      }
    } catch (err: any) {
      setSupabaseError(extractSupabaseError(err, 'Erro ao carregar histórico de pedidos'));
    } finally {
      setLoading(false);
    }
  }, [isAdmin, canSeeFinance, restrictBySeller, currentUser?.id]);

  useEffect(() => {
    loadOrders();
  }, [loadOrders, refreshTrigger]);

  const handleStatusChange = async (order: Pedido, nextStatus: OrderStatus) => {
    if (order.status === nextStatus) return;

    if (nextStatus === 'entregue') {
      setCompletionError(null);
      setCompletingOrder(order);
      return;
    }

    if (nextStatus === 'cancelado') {
      setCancelError(null);
      setCancelingOrder(order);
      return;
    }

    setUpdatingId(order.id);
    setSupabaseError(null);

    const res = await transitionOrderStatus(order, nextStatus, currentUser);
    setUpdatingId(null);

    if (!res.ok) {
      if (res.error) setSupabaseError(res.error);
      return;
    }

    toast.success(`Pedido atualizado para ${STATUS_LABEL[nextStatus]}`);

    if (nextStatus === 'em_rota') {
      const addr = formatFullAddressForMaps(getOrderAddressParts(order));
      const payLabel =
        order.status_pagamento === 'fiado' || order.forma_pagamento === 'fiado'
          ? 'Fiado (Revenda)'
          : PAYMENT_METHOD_DISPLAY[order.forma_pagamento || 'nao_informado'] || 'Pgto a definir';
      setInRouteBanner({
        clienteNome: order.cliente_nome,
        telefone: order.clientes?.telefone || null,
        enderecoCompleto: addr,
        valorTotal: Number(order.valor_total) || 0,
        formaPagamentoLabel: payLabel,
      });
    }

    await loadOrders();
    onOrderUpdated();
  };

  const handleConfirmCancel = async (motivo: string) => {
    if (!cancelingOrder || cancelSaving) return;

    const cleanReason = motivo.trim();
    if (cleanReason.length < 3) return;

    const targetOrder = cancelingOrder;
    const canceladoPor =
      currentUser?.perfil === 'admin'
        ? 'Admin'
        : currentUser?.nome || 'Usuário';
    const canceladoEm = new Date().toISOString();

    setCancelSaving(true);
    setCancelError(null);
    setUpdatingId(targetOrder.id);

    const res = await transitionOrderStatus(
      targetOrder,
      'cancelado',
      currentUser,
      undefined,
      {
        motivoCancelamento: cleanReason,
        canceladoPor,
        canceladoEm,
      }
    );

    setCancelSaving(false);
    setUpdatingId(null);

    if (!res.ok) {
      if (res.error) setCancelError(res.error);
      return;
    }

    setCancelingOrder(null);
    const shortId = targetOrder.id.slice(0, 6).toUpperCase();
    toast.success(`Pedido #${shortId} cancelado com sucesso.`);

    if (isAdmin) {
      void notificarEventoPedido({
        titulo: '⚠️ Pedido Cancelado',
        mensagem: `Pedido #${shortId} cancelado por ${canceladoPor} — Motivo: ${cleanReason}`,
        tag: `pedido-cancelado-admin-${targetOrder.id}`,
        tone: 'warning',
      });
    }

    await loadOrders();
    onOrderUpdated();
  };

  const handleConfirmCompletion = async (submission: OrderCompletionSubmission) => {
    if (!completingOrder || completingSaving) return;

    setCompletingSaving(true);
    setCompletionError(null);
    setUpdatingId(completingOrder.id);

    const res = await transitionOrderStatus(
      completingOrder,
      'entregue',
      currentUser,
      submission
    );

    setCompletingSaving(false);
    setUpdatingId(null);

    if (!res.ok) {
      if (res.error) setCompletionError(res.error);
      return;
    }

    setCompletingOrder(null);
    toast.success(
      res.alreadyReconciled
        ? 'Pedido já estava concluído e conciliado no financeiro'
        : 'Pedido concluído e integrado ao financeiro'
    );
    await loadOrders();
    onOrderUpdated();
  };

  const handleConfirmDelete = async () => {
    if (!deletingOrder) return;
    setDeleting(true);
    setSupabaseError(null);

    const res = await deleteOrderWithReversal(deletingOrder);
    setDeleting(false);
    setDeletingOrder(null);

    if (!res.ok) {
      if (res.error) setSupabaseError(res.error);
      return;
    }

    toast.success('Pedido excluído e valores estornados');
    await loadOrders();
    onOrderUpdated();
  };

  const handleConfirmChangeDeliveryDate = async (newDateISO: string) => {
    if (!editingDateOrder || dateSaving) return;
    setDateSaving(true);
    setDateError(null);
    setUpdatingId(editingDateOrder.id);

    const res = await updateOrderDeliveryDate(editingDateOrder, newDateISO, currentUser);

    setDateSaving(false);
    setUpdatingId(null);

    if (!res.ok) {
      if (res.error) setDateError(res.error);
      return;
    }

    setEditingDateOrder(null);
    toast.success(`Data da entrega atualizada para ${formatarDataBR(newDateISO)}`);
    await loadOrders();
    onOrderUpdated();
  };

  const activeRange = useMemo(() => {
    if (period === 'todos') return null;
    if (period === 'personalizado') {
      const start = customStart <= customEnd ? customStart : customEnd;
      const end = customStart <= customEnd ? customEnd : customStart;
      return { start, end };
    }
    return getPeriodRange(period);
  }, [period, customStart, customEnd]);

  const sellerOptions = useMemo(() => {
    const map = new Map<string, string>();
    for (const s of sellers) {
      map.set(s.id, s.nome);
    }
    for (const o of orders) {
      if (o.vendedor_id && o.vendedor_nome && !map.has(o.vendedor_id)) {
        map.set(o.vendedor_id, o.vendedor_nome);
      }
    }
    return Array.from(map.entries())
      .map(([id, nome]) => ({ id, nome }))
      .sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'));
  }, [sellers, orders]);

  const baseScopedOrders = useMemo(() => {
    const q = search.trim().toLowerCase();
    return orders.filter((o) => {
      if (restrictBySeller && currentUser) {
        if (o.vendedor_id !== currentUser.id) return false;
      } else if (sellerFilter !== 'todos') {
        if (o.vendedor_id !== sellerFilter) return false;
      }

      if (activeRange) {
        const d = getOrderEffectiveDateISO(o);
        if (d < activeRange.start || d > activeRange.end) return false;
      }

      if (!q) return true;
      const itemsText = (o.pedido_itens || []).map((it) => it.produto_nome).join(' ');
      return (
        o.cliente_nome?.toLowerCase().includes(q) ||
        o.vendedor_nome?.toLowerCase().includes(q) ||
        o.clientes?.bairro?.toLowerCase().includes(q) ||
        o.clientes?.endereco?.toLowerCase().includes(q) ||
        itemsText.toLowerCase().includes(q)
      );
    });
  }, [orders, activeRange, sellerFilter, search, restrictBySeller, currentUser]);

  const statusCounts = useMemo(() => {
    const counts: Record<HistoryStatusFilter, number> = {
      todos: baseScopedOrders.length,
      em_analise: 0,
      analise: 0,
      pendente: 0,
      em_rota: 0,
      proxima: 0,
      remarcar: 0,
      entregue: 0,
      cancelado: 0,
      fiado: 0,
    };
    for (const o of baseScopedOrders) {
      if (isOrderInAnalysisStatus(o.status)) {
        counts.analise += 1;
        counts.em_analise += 1;
      }
      else if (o.status === 'pendente') counts.pendente += 1;
      else if (o.status === 'em_rota') counts.em_rota += 1;
      else if (o.status === 'proxima') counts.proxima += 1;
      else if (o.status === 'remarcar') counts.remarcar += 1;
      else if (o.status === 'entregue') counts.entregue += 1;
      else if (o.status === 'cancelado') counts.cancelado += 1;
      if (o.status_pagamento === 'fiado' || o.forma_pagamento === 'fiado') {
        counts.fiado += 1;
      }
    }
    return counts;
  }, [baseScopedOrders]);

  const filteredOrders = useMemo(() => {
    return baseScopedOrders.filter((o) => {
      const isFiado =
        o.status_pagamento === 'fiado' || o.forma_pagamento === 'fiado';
      if (isOrderInAnalysisStatus(statusFilter) && !isOrderInAnalysisStatus(o.status)) return false;
      if (statusFilter === 'pendente' && o.status !== 'pendente') return false;
      if (statusFilter === 'em_rota' && o.status !== 'em_rota' && o.status !== 'proxima') return false;
      if (statusFilter === 'proxima' && o.status !== 'proxima') return false;
      if (statusFilter === 'remarcar' && o.status !== 'remarcar') return false;
      if (statusFilter === 'entregue' && o.status !== 'entregue') return false;
      if (statusFilter === 'cancelado' && o.status !== 'cancelado') return false;
      if (statusFilter === 'fiado' && !isFiado) return false;
      return true;
    });
  }, [baseScopedOrders, statusFilter]);

  const totalFilteredValue = useMemo(
    () =>
      filteredOrders
        .filter((o) => o.status !== 'cancelado')
        .reduce((sum, o) => sum + (Number(o.valor_total) || 0), 0),
    [filteredOrders]
  );

  const inRouteWaUrl = inRouteBanner
    ? buildOrderInRouteWhatsAppUrl({
        telefone: inRouteBanner.telefone,
        clienteNome: inRouteBanner.clienteNome,
        enderecoCompleto: inRouteBanner.enderecoCompleto,
        valorTotal: inRouteBanner.valorTotal,
        formaPagamentoLabel: inRouteBanner.formaPagamentoLabel,
      })
    : null;

  return (
    <div className="w-full max-w-full space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-ink">
              Histórico de Pedidos
            </h1>
            <Badge tone="purple">{filteredOrders.length} registros</Badge>
          </div>
          <p className="text-sm text-muted mt-0.5">
            Consulta completa com edição, exclusão e controle de status e pagamentos.
          </p>
        </div>

        <Button
          variant="outline"
          size="md"
          onClick={onBackToOrders}
          leftIcon={<ArrowLeft className="w-4 h-4" />}
          className="self-start sm:self-auto"
        >
          Voltar para Rota do Dia
        </Button>
      </div>

      <SupabaseErrorAlert
        error={supabaseError}
        onDismiss={() => setSupabaseError(null)}
      />

      {inRouteBanner && (
        <div className="p-4 rounded-3xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800/60 flex flex-col sm:flex-row sm:items-center justify-between gap-3 gema-card-shadow">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-2xl bg-emerald-100 dark:bg-emerald-900/60 text-emerald-700 dark:text-emerald-300 flex items-center justify-center shrink-0">
              <Truck className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <p className="text-xs font-bold text-emerald-950 dark:text-emerald-100 truncate">
                {inRouteBanner.clienteNome} saiu para entrega!
              </p>
              <p className="text-[11px] text-emerald-800 dark:text-emerald-300 truncate">
                {inRouteBanner.enderecoCompleto || 'Endereço não cadastrado'} ·{' '}
                {formatBRL(inRouteBanner.valorTotal)} ({inRouteBanner.formaPagamentoLabel})
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {inRouteWaUrl ? (
              <a
                href={inRouteWaUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="min-h-[40px] px-3.5 rounded-xl bg-emerald-600 text-white text-xs font-semibold inline-flex items-center gap-1.5 hover:bg-emerald-700 transition-colors whitespace-nowrap"
              >
                <MessageCircle className="w-4 h-4" />
                Avisar Cliente (Em Rota)
              </a>
            ) : (
              <span className="text-xs font-medium text-emerald-800 dark:text-emerald-300">
                Cliente sem telefone cadastrado
              </span>
            )}
            <button
              type="button"
              onClick={() => setInRouteBanner(null)}
              className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl text-emerald-800 dark:text-emerald-300 hover:bg-emerald-100 dark:hover:bg-emerald-900/50 cursor-pointer"
              aria-label="Fechar aviso"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      <GemaCard padding="sm" className="w-full max-w-full space-y-3">
        <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-3 min-w-0">
          {/* Filtro rápido de Status */}
          <div className="inline-flex p-1 bg-surface-2 rounded-2xl border border-border overflow-x-auto w-full xl:w-auto max-w-full gap-1">
            {(
              [
                { id: 'todos', label: 'Todos' },
                { id: 'pendente', label: 'Pendentes' },
                { id: 'em_rota', label: 'Em Rota' },
                { id: 'remarcar', label: 'Remarcar' },
                { id: 'entregue', label: 'Entregues' },
                { id: 'cancelado', label: 'Cancelados' },
                { id: 'fiado', label: 'Fiado' },
              ] as const
            ).map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => setStatusFilter(item.id)}
                className={`min-h-[38px] px-3 py-1.5 rounded-xl text-xs font-semibold transition-all whitespace-nowrap shrink-0 cursor-pointer inline-flex items-center gap-1.5 ${
                  statusFilter === item.id
                    ? 'gema-gradient text-white shadow-xs'
                    : 'text-muted hover:text-ink'
                }`}
              >
                <span>{item.label}</span>
                <span
                  className={`px-1.5 py-0.5 rounded-full text-[10px] font-bold tabular-nums ${
                    statusFilter === item.id
                      ? 'bg-white/20 text-white'
                      : 'bg-surface text-ink border border-border'
                  }`}
                >
                  {statusCounts[item.id]}
                </span>
              </button>
            ))}
          </div>

          {/* Filtro de Período */}
          <div className="inline-flex p-1 bg-surface-2 rounded-2xl border border-border overflow-x-auto w-full xl:w-auto max-w-full gap-1">
            {(
              [
                { id: 'todos', label: 'Todo Período' },
                { id: 'hoje', label: 'Hoje' },
                { id: 'semana', label: 'Esta Semana' },
                { id: 'mes', label: 'Este Mês' },
                { id: 'personalizado', label: 'Personalizado' },
              ] as const
            ).map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => setPeriod(item.id)}
                className={`min-h-[38px] px-3 py-1.5 rounded-xl text-xs font-semibold transition-all whitespace-nowrap shrink-0 cursor-pointer ${
                  period === item.id
                    ? 'bg-surface text-ink shadow-xs border border-border'
                    : 'text-muted hover:text-ink border border-transparent'
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>
        </div>

        {period === 'personalizado' && (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-border">
            <div className="space-y-1 min-w-0">
              <label className="block text-xs font-semibold text-muted">Data inicial</label>
              <input
                type="date"
                value={customStart}
                onChange={(e) => {
                  if (e.target.value) setCustomStart(e.target.value);
                }}
                className="w-full min-w-0 max-w-full min-h-[44px] px-3.5 py-2 bg-surface-2 border border-border rounded-xl text-sm text-ink outline-none focus:border-primary"
              />
            </div>
            <div className="space-y-1 min-w-0">
              <label className="block text-xs font-semibold text-muted">Data final</label>
              <input
                type="date"
                value={customEnd}
                onChange={(e) => {
                  if (e.target.value) setCustomEnd(e.target.value);
                }}
                className="w-full min-w-0 max-w-full min-h-[44px] px-3.5 py-2 bg-surface-2 border border-border rounded-xl text-sm text-ink outline-none focus:border-primary"
              />
            </div>
          </div>
        )}

        <div className="flex flex-col sm:flex-row sm:items-center gap-3 pt-1 min-w-0">
          <div className="relative flex-1 min-w-0">
            <Search className="w-4 h-4 text-muted absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Buscar por cliente, vendedor, item, endereço ou bairro..."
              className="w-full min-w-0 min-h-[44px] pl-10 pr-4 py-2 bg-surface-2 border border-border rounded-xl text-sm text-ink placeholder:text-muted/70 outline-none focus:border-primary"
            />
          </div>

          {!restrictBySeller && (
            <select
              aria-label="Filtrar por vendedor"
              value={sellerFilter}
              onChange={(e) => setSellerFilter(e.target.value)}
              className="w-full sm:w-auto max-w-full min-w-0 min-h-[44px] px-3.5 py-2 bg-surface-2 border border-border rounded-xl text-xs font-semibold text-ink outline-none focus:border-primary cursor-pointer"
            >
              <option value="todos">Todos os Vendedores</option>
              {sellerOptions.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.nome}
                </option>
              ))}
            </select>
          )}

          <div className="text-xs text-muted tabular-nums whitespace-nowrap shrink-0 px-1">
            <strong className="text-ink">{filteredOrders.length}</strong>{' '}
            {filteredOrders.length === 1 ? 'pedido' : 'pedidos'}
            {!isSeller && (
              <>
                {' '}· Ativos:{' '}
                <strong className="font-mono-num text-primary">
                  {formatBRL(totalFilteredValue)}
                </strong>
              </>
            )}
          </div>
        </div>
      </GemaCard>

      {loading ? (
        <div className="space-y-3">
          {[1, 2, 3].map((i) => (
            <GemaCard key={i} padding="md">
              <SkeletonBlock className="h-24 w-full rounded-2xl" />
            </GemaCard>
          ))}
        </div>
      ) : filteredOrders.length === 0 ? (
        <EmptyState
          icon={<HistoryIcon className="w-6 h-6" />}
          title="Nenhum pedido encontrado neste filtro"
          description="Ajuste o período ou o filtro de status acima para consultar outros registros."
        />
      ) : (
        <div className="space-y-3">
          {filteredOrders.map((order) => {
            const isRevenda = order.clientes?.tipo_cliente === 'revenda';
            const isFiado =
              order.status_pagamento === 'fiado' || order.forma_pagamento === 'fiado';
            const addressLine = formatOrderMacroAddress(getOrderAddressParts(order)).full;

            return (
              <GemaCard
                key={order.id}
                padding="md"
                className="w-full max-w-full overflow-hidden space-y-3"
              >
                <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                  <div className="min-w-0 space-y-1.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="font-display text-base font-bold text-ink">
                        {order.cliente_nome}
                      </h3>
                      <Badge tone={STATUS_BADGE_TONE[order.status] || 'neutral'}>
                        {STATUS_LABEL[order.status] || order.status}
                      </Badge>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted">
                      <span className="tabular-nums font-semibold text-ink">
                        {order.status === 'entregue'
                          ? `Entregue em: ${formatarDataBR(getOrderEffectiveDateISO(order))}`
                          : `Entrega: ${formatScheduleLabel(order.data_entrega)}`}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className={isRevenda ? 'text-primary font-semibold' : ''}>
                        {isRevenda ? 'Cliente Revenda' : 'Cliente Final'}
                      </span>
                      <span aria-hidden="true">·</span>
                      {isFiado || (order.forma_pagamento && order.forma_pagamento !== 'nao_informado') ? (
                        <span
                          className={
                            isFiado ? 'text-warning font-semibold' : 'text-ink'
                          }
                        >
                          {PAYMENT_LABEL[order.forma_pagamento] || order.forma_pagamento} (
                          {isFiado ? 'Em Fiado' : 'Pago'})
                        </span>
                      ) : (
                        <span className="text-muted">Pgto a definir</span>
                      )}
                      <span aria-hidden="true">·</span>
                      <span className="inline-flex items-center gap-1 text-ink font-medium">
                        <User className="w-3.5 h-3.5 text-muted" />
                        Lançado por: {order.vendedor_nome || 'Administrador / Sistema'}
                      </span>
                    </div>

                    {addressLine && (
                      <p className="text-xs text-ink/80 flex items-start gap-1.5 pt-0.5">
                        <MapPin className="w-4 h-4 text-muted shrink-0 mt-0.5" />
                        <span>{addressLine}</span>
                      </p>
                    )}

                    {order.status === 'cancelado' && order.motivo_cancelamento && (
                      <div className="mt-1.5 rounded-lg border border-rose-200 dark:border-rose-800/60 bg-rose-50/85 dark:bg-rose-950/35 px-2.5 py-1.5 text-xs text-rose-800 dark:text-rose-200 break-words">
                        <strong className="font-bold">Motivo do cancelamento:</strong>{' '}
                        {order.motivo_cancelamento}
                        {order.cancelado_por ? (
                          <span className="text-rose-700/80 dark:text-rose-300/80">
                            {' '}• por {order.cancelado_por}
                          </span>
                        ) : null}
                      </div>
                    )}
                  </div>

                  <div className="text-left sm:text-right shrink-0">
                    <p className="font-mono-num text-lg font-bold text-ink">
                      {formatBRL(order.valor_total)}
                    </p>
                    {Number(order.taxa_entrega) > 0 && (
                      <p className="text-[11px] text-muted tabular-nums">
                        Entrega: {formatBRL(order.taxa_entrega)}
                      </p>
                    )}
                  </div>
                </div>

                <div className="pt-2.5 border-t border-border space-y-1">
                  {order.pedido_itens && order.pedido_itens.length > 0 ? (
                    <ul className="space-y-1">
                      {order.pedido_itens.map((it) => (
                        <li
                          key={it.id}
                          className="text-xs text-ink flex items-center justify-between gap-2"
                        >
                          <span className="truncate">
                            <strong className="tabular-nums">{it.quantidade}x</strong>{' '}
                            {it.produto_nome}
                          </span>
                          <span className="font-mono-num text-muted shrink-0">
                            {formatBRL(
                              (Number(it.preco_unitario_venda) || 0) *
                                (Number(it.quantidade) || 0)
                            )}
                          </span>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="text-xs text-muted">Sem itens detalhados</p>
                  )}

                  {order.observacoes && (
                    <p className="text-xs text-muted italic pt-1">
                      Obs: {order.observacoes}
                    </p>
                  )}
                </div>

                {canSeeFinance && (
                  (() => {
                    const finRes = deliveryResultsMap[order.id];
                    const valorProdutos = finRes
                      ? finRes.valor_produtos
                      : Number(order.valor_produtos) || 0;
                    const taxaCobrada = finRes
                      ? finRes.taxa_entrega_cobrada
                      : Number(order.taxa_entrega) || 0;
                    const custoEntrega = finRes ? finRes.custo_real_entrega : 0;
                    const resultadoEntrega = finRes
                      ? finRes.resultado_entrega
                      : taxaCobrada - custoEntrega;

                    return (
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs bg-surface-2/80 border border-border rounded-2xl p-3">
                        <div>
                          <span className="text-[11px] text-muted block">Mercadorias</span>
                          <strong className="font-mono-num text-ink">
                            {formatBRL(valorProdutos)}
                          </strong>
                        </div>
                        <div>
                          <span className="text-[11px] text-muted block">Taxa cobrada</span>
                          <strong className="font-mono-num text-ink">
                            {formatBRL(taxaCobrada)}
                          </strong>
                        </div>
                        <div>
                          <span className="text-[11px] text-muted block">Custo entrega</span>
                          <strong className="font-mono-num text-danger">
                            {formatBRL(custoEntrega)}
                          </strong>
                        </div>
                        <div>
                          <span className="text-[11px] text-muted block">Resultado entrega</span>
                          <strong
                            className={`font-mono-num ${
                              resultadoEntrega >= 0 ? 'text-success' : 'text-danger'
                            }`}
                          >
                            {formatBRL(resultadoEntrega)}
                          </strong>
                        </div>
                      </div>
                    );
                  })()
                )}

                {(canEditOrders || canDeleteOrders || canChangeStatus) && (
                  <div className="flex flex-wrap items-center gap-2 pt-2.5 border-t border-border">
                    {canEditOrders && (!isSeller || order.vendedor_id === currentUser?.id) && (
                      <button
                        type="button"
                        onClick={() => onEditOrder(order)}
                        className="min-h-[42px] px-3.5 rounded-xl border border-border bg-surface text-ink text-xs font-semibold inline-flex items-center gap-1.5 hover:bg-surface-2 transition-colors cursor-pointer whitespace-nowrap shrink-0"
                      >
                        <Edit2 className="w-3.5 h-3.5 text-muted" />
                        Editar Pedido
                      </button>
                    )}

                    {(canChangeStatus ||
                      (canEditOrders && (!isSeller || order.vendedor_id === currentUser?.id))) && (
                      <button
                        type="button"
                        onClick={() => {
                          setDateError(null);
                          setEditingDateOrder(order);
                        }}
                        className="min-h-[42px] px-3.5 rounded-xl border border-border bg-surface text-ink text-xs font-semibold inline-flex items-center gap-1.5 hover:bg-surface-2 transition-colors cursor-pointer whitespace-nowrap shrink-0"
                      >
                        <Calendar className="w-3.5 h-3.5 text-primary" />
                        Alterar Data da Entrega
                      </button>
                    )}

                    {canDeleteOrders && (!isSeller || order.vendedor_id === currentUser?.id) && (
                      <button
                        type="button"
                        onClick={() => setDeletingOrder(order)}
                        className="min-h-[42px] px-3.5 rounded-xl border border-rose-200 dark:border-rose-800/60 bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300 text-xs font-semibold inline-flex items-center gap-1.5 hover:bg-rose-100 dark:hover:bg-rose-900/50 transition-colors cursor-pointer whitespace-nowrap shrink-0"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        Excluir
                      </button>
                    )}

                    {canChangeStatus && (
                      <select
                        aria-label={`Alterar status do pedido de ${order.cliente_nome}`}
                        disabled={updatingId === order.id}
                        value={order.status}
                        onChange={(e) =>
                          handleStatusChange(order, e.target.value as OrderStatus)
                        }
                        className="w-full sm:w-auto max-w-full min-w-0 min-h-[42px] px-3 rounded-xl border border-border bg-surface-2 text-xs font-semibold text-ink outline-none focus:border-primary cursor-pointer disabled:opacity-50 sm:ml-auto"
                      >
                        <option value="pendente">Pendente</option>
                        <option value="em_rota">Em Rota</option>
                        <option value="proxima">Próxima Entrega</option>
                        <option value="remarcar">Remarcar</option>
                        <option value="entregue">Entregue</option>
                        <option value="cancelado">Cancelado</option>
                      </select>
                    )}
                  </div>
                )}
              </GemaCard>
            );
          })}
        </div>
      )}

      <DeleteOrderConfirmModal
        order={deletingOrder}
        deleting={deleting}
        onCancel={() => setDeletingOrder(null)}
        onConfirm={handleConfirmDelete}
      />

      <OrderCompletionModal
        order={completingOrder}
        currentUser={currentUser}
        submitting={completingSaving}
        error={completionError}
        onDismissError={() => setCompletionError(null)}
        onCancel={() => {
          if (completingSaving) return;
          setCompletingOrder(null);
          setCompletionError(null);
        }}
        onConfirm={handleConfirmCompletion}
      />

      <ChangeDeliveryDateModal
        order={editingDateOrder}
        saving={dateSaving}
        error={dateError}
        onDismissError={() => setDateError(null)}
        onCancel={() => {
          if (dateSaving) return;
          setEditingDateOrder(null);
          setDateError(null);
        }}
        onConfirm={handleConfirmChangeDeliveryDate}
      />

      <CancelOrderModal
        order={cancelingOrder}
        submitting={cancelSaving}
        error={cancelError}
        onDismissError={() => setCancelError(null)}
        onCancel={() => {
          if (cancelSaving) return;
          setCancelingOrder(null);
          setCancelError(null);
        }}
        onConfirm={handleConfirmCancel}
      />
    </div>
  );
};
