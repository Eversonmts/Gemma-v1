import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Calendar,
  ChevronLeft,
  ChevronRight,
  Edit2,
  History,
  MapPin,
  MessageCircle,
  Plus,
  Search,
  Trash2,
  Truck,
  X,
} from 'lucide-react';
import toast from 'react-hot-toast';
import { supabase } from '../lib/supabase';
import {
  buildMapsUrl,
  buildOrderInRouteWhatsAppUrl,
  buildWhatsAppUrl,
  formatBRL,
  formatShortDate,
  shiftISO,
  todayISO,
} from '../lib/format';
import { PAYMENT_METHOD_DISPLAY } from '../lib/orderMutations';
import { deleteOrderWithReversal, transitionOrderStatus } from '../lib/orderTransitions';
import { fetchFinanceiroResultadoEntregas } from '../lib/financeApi';
import {
  FinanceiroResultadoEntrega,
  OrderStatus,
  Pedido,
  UsuarioEquipe,
} from '../types/gema';
import {
  extractSupabaseError,
  SupabaseErrorAlert,
  SupabaseErrorState,
} from '../components/SupabaseErrorAlert';
import { DeleteOrderConfirmModal } from '../components/DeleteOrderConfirmModal';
import {
  OrderCompletionModal,
  OrderCompletionSubmission,
} from '../components/OrderCompletionModal';
import { GemaCard } from '../components/ui/Card';
import { Button } from '../components/ui/Button';
import { Badge } from '../components/ui/Badge';
import { EmptyState } from '../components/ui/EmptyState';
import { SkeletonBlock } from '../components/ui/Skeleton';

interface OrdersViewProps {
  refreshTrigger: number;
  currentUser?: UsuarioEquipe | null;
  orderFocus?: { date: string; key: number } | null;
  onOpenNewOrder: () => void;
  onEditOrder: (order: Pedido) => void;
  onOrderUpdated: () => void;
  onOpenHistory: () => void;
}

interface InRouteWhatsAppBanner {
  orderId: string;
  clienteNome: string;
  telefone: string | null;
  enderecoCompleto: string;
  valorTotal: number;
  formaPagamentoLabel: string;
}

const STATUS_LABEL: Record<OrderStatus, string> = {
  pendente: 'Pendente',
  em_rota: 'Em Rota',
  entregue: 'Entregue',
  cancelado: 'Cancelado',
};

export const OrdersView: React.FC<OrdersViewProps> = ({
  refreshTrigger,
  currentUser = null,
  orderFocus = null,
  onOpenNewOrder,
  onEditOrder,
  onOrderUpdated,
  onOpenHistory,
}) => {
  const [orders, setOrders] = useState<Pedido[]>([]);
  const [deliveryResultsMap, setDeliveryResultsMap] = useState<
    Record<string, FinanceiroResultadoEntrega>
  >({});
  const [loading, setLoading] = useState(true);
  const [selectedDate, setSelectedDate] = useState<string>(
    () => orderFocus?.date || todayISO()
  );
  const [showAllDates, setShowAllDates] = useState(false);
  const [statusTab, setStatusTab] = useState<OrderStatus>('pendente');
  const [search, setSearch] = useState('');
  const [updatingId, setUpdatingId] = useState<string | null>(null);
  const [deletingOrder, setDeletingOrder] = useState<Pedido | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [completingOrder, setCompletingOrder] = useState<Pedido | null>(null);
  const [completingSaving, setCompletingSaving] = useState(false);
  const [completionError, setCompletionError] = useState<SupabaseErrorState | null>(null);
  const [supabaseError, setSupabaseError] = useState<SupabaseErrorState | null>(null);
  const [inRouteBanner, setInRouteBanner] = useState<InRouteWhatsAppBanner | null>(null);

  const isAdmin = currentUser?.perfil === 'admin';
  const isDriver = currentUser?.perfil === 'entregador';
  const isSeller = currentUser?.perfil === 'vendedor';
  const restrictBySeller =
    isSeller || (Boolean(currentUser) && !currentUser?.ver_todos_clientes && !isDriver);
  const canCreateOrder = !currentUser || isSeller || Boolean(currentUser.criar_pedidos);
  const canEditOrders = !currentUser || isSeller || Boolean(currentUser.editar_pedidos);
  const canDeleteOrders = !currentUser || Boolean(currentUser.excluir_pedidos);
  const canChangeStatus = !currentUser || isSeller || Boolean(currentUser.mudar_status_entrega);
  const canViewHistory = !currentUser || isSeller || Boolean(currentUser.ver_historico_geral);

  const loadOrders = useCallback(async () => {
    setLoading(true);
    try {
      const orderSelect = isAdmin
        ? '*, pedido_itens(*), clientes(id, nome, telefone, endereco, bairro, tipo_cliente, preco_padrao_revenda)'
        : 'id, created_at, cliente_id, cliente_nome, status, forma_pagamento, status_pagamento, valor_produtos, taxa_entrega, valor_total, data_entrega, observacoes, vendedor_id, vendedor_nome, pedido_itens(id, pedido_id, produto_id, produto_nome, quantidade, preco_unitario_venda), clientes(id, nome, telefone, endereco, bairro, tipo_cliente, preco_padrao_revenda)';

      let query = supabase
        .from('pedidos')
        .select(orderSelect)
        .order('created_at', { ascending: false });

      if (restrictBySeller && currentUser?.id) {
        query = query.eq('vendedor_id', currentUser.id);
      }

      const [ordersRes, deliveryRes] = await Promise.all([
        query,
        isAdmin
          ? fetchFinanceiroResultadoEntregas()
          : Promise.resolve({ ok: true, data: [] as FinanceiroResultadoEntrega[] }),
      ]);

      if (ordersRes.error) {
        setSupabaseError(extractSupabaseError(ordersRes.error));
        return;
      }

      setSupabaseError(null);
      setOrders((ordersRes.data || []) as unknown as Pedido[]);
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
      setSupabaseError(extractSupabaseError(err, 'Erro ao carregar pedidos'));
    } finally {
      setLoading(false);
    }
  }, [isAdmin, restrictBySeller, currentUser?.id]);

  useEffect(() => {
    loadOrders();
  }, [loadOrders, refreshTrigger]);

  useEffect(() => {
    if (orderFocus?.date) {
      setSelectedDate(orderFocus.date);
      setShowAllDates(false);
      setStatusTab('pendente');
    }
  }, [orderFocus?.key, orderFocus?.date]);

  const handleStatusChange = async (order: Pedido, nextStatus: OrderStatus) => {
    if (order.status === nextStatus) return;

    if (nextStatus === 'entregue') {
      setCompletionError(null);
      setCompletingOrder(order);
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
      const addr = [order.clientes?.endereco, order.clientes?.bairro]
        .filter(Boolean)
        .join(', ');
      const payLabel =
        order.status_pagamento === 'fiado' || order.forma_pagamento === 'fiado'
          ? 'Fiado (Revenda)'
          : PAYMENT_METHOD_DISPLAY[order.forma_pagamento] || order.forma_pagamento;
      setInRouteBanner({
        orderId: order.id,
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

  const roleScopedOrders = useMemo(() => {
    if (restrictBySeller && currentUser) {
      return orders.filter((o) => o.vendedor_id === currentUser.id);
    }
    return orders;
  }, [orders, restrictBySeller, currentUser]);

  const ordersForDate = useMemo(() => {
    if (showAllDates) return roleScopedOrders;
    return roleScopedOrders.filter(
      (o) => (o.data_entrega || '').slice(0, 10) === selectedDate
    );
  }, [roleScopedOrders, selectedDate, showAllDates]);

  const counts = useMemo(() => {
    return ordersForDate.reduce(
      (acc, o) => {
        if (o.status in acc) acc[o.status] += 1;
        return acc;
      },
      { pendente: 0, em_rota: 0, entregue: 0, cancelado: 0 } as Record<OrderStatus, number>
    );
  }, [ordersForDate]);

  const filteredOrders = useMemo(() => {
    const q = search.trim().toLowerCase();
    return ordersForDate.filter((o) => {
      if (o.status !== statusTab) return false;
      if (!q) return true;
      return (
        o.cliente_nome?.toLowerCase().includes(q) ||
        o.clientes?.bairro?.toLowerCase().includes(q) ||
        o.clientes?.endereco?.toLowerCase().includes(q) ||
        o.observacoes?.toLowerCase().includes(q)
      );
    });
  }, [ordersForDate, statusTab, search]);

  const isToday = selectedDate === todayISO();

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
      {/* Header & Actions */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-ink">
              {isDriver ? 'Rota de Entregas' : 'Pedidos e Entregas'}
            </h1>
            <Badge tone="purple">
              {showAllDates ? 'Todas as datas' : isToday ? 'Hoje' : formatShortDate(selectedDate)}
            </Badge>
          </div>
          <p className="text-sm text-muted mt-0.5">
            {isDriver
              ? 'Lista diária com endereço, rota no mapa, WhatsApp e status de entrega.'
              : 'Lista compacta por rota diária com ações rápidas na mesma linha.'}
          </p>
        </div>

        {(canViewHistory || canCreateOrder) && (
          <div className="flex items-center gap-2 flex-wrap self-start sm:self-auto">
            {canViewHistory && (
              <Button
                variant="outline"
                size="md"
                onClick={onOpenHistory}
                leftIcon={<History className="w-4 h-4 text-primary" />}
              >
                Histórico
              </Button>
            )}

            {canCreateOrder && (
              <Button
                variant="gradient"
                size="md"
                onClick={onOpenNewOrder}
                leftIcon={<Plus className="w-4 h-4" />}
              >
                Novo Pedido
              </Button>
            )}
          </div>
        )}
      </div>

      <SupabaseErrorAlert
        error={supabaseError}
        onDismiss={() => setSupabaseError(null)}
      />

      {/* Automatic "Em Rota" WhatsApp Action Banner */}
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

      {/* Operational Date Filter */}
      <GemaCard padding="sm" className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <div className="w-9 h-9 rounded-xl bg-primary-soft text-primary flex items-center justify-center shrink-0">
            <Calendar className="w-4 h-4" />
          </div>
          <span className="text-xs font-semibold text-muted">
            {showAllDates ? 'Exibindo todas as datas' : 'Data da Rota:'}
          </span>
        </div>

        <div className="flex items-center gap-1.5 flex-wrap">
          <button
            type="button"
            onClick={() => {
              setShowAllDates(false);
              setSelectedDate((d) => shiftISO(d, -1));
            }}
            className="min-h-[42px] min-w-[42px] flex items-center justify-center rounded-xl border border-border bg-surface-2 text-ink hover:bg-primary-soft hover:text-primary transition-colors cursor-pointer"
            aria-label="Dia anterior"
          >
            <ChevronLeft className="w-4 h-4" />
          </button>

          <input
            type="date"
            value={selectedDate}
            onChange={(e) => {
              if (e.target.value) {
                setShowAllDates(false);
                setSelectedDate(e.target.value);
              }
            }}
            className={`min-h-[42px] px-3.5 py-2 bg-surface-2 border border-border rounded-xl text-sm font-semibold text-ink outline-none focus:border-primary tabular-nums ${
              showAllDates ? 'opacity-50' : ''
            }`}
          />

          <button
            type="button"
            onClick={() => {
              setShowAllDates(false);
              setSelectedDate((d) => shiftISO(d, 1));
            }}
            className="min-h-[42px] min-w-[42px] flex items-center justify-center rounded-xl border border-border bg-surface-2 text-ink hover:bg-primary-soft hover:text-primary transition-colors cursor-pointer"
            aria-label="Próximo dia"
          >
            <ChevronRight className="w-4 h-4" />
          </button>

          {(!isToday || showAllDates) && (
            <button
              type="button"
              onClick={() => {
                setShowAllDates(false);
                setSelectedDate(todayISO());
              }}
              className="min-h-[42px] px-3.5 rounded-xl bg-primary text-white text-xs font-semibold hover:bg-primary-hover transition-colors cursor-pointer whitespace-nowrap"
            >
              Ir para Hoje
            </button>
          )}

          <button
            type="button"
            aria-pressed={showAllDates}
            onClick={() => setShowAllDates((prev) => !prev)}
            className={`min-h-[42px] px-3.5 rounded-xl border text-xs font-semibold transition-all cursor-pointer whitespace-nowrap ${
              showAllDates
                ? 'gema-gradient text-white border-transparent shadow-sm'
                : 'bg-surface-2 text-ink border-border hover:border-primary/40'
            }`}
          >
            Exibir Todos
          </button>
        </div>
      </GemaCard>

      {/* Status Filter Tabs */}
      <div className="flex items-center gap-2 overflow-x-auto pb-1">
        {(
          [
            { id: 'pendente', label: 'Pendentes' },
            { id: 'em_rota', label: 'Em Rota' },
            { id: 'entregue', label: 'Entregues' },
            ...(isDriver ? [] : [{ id: 'cancelado' as const, label: 'Cancelados' }]),
          ] as const
        ).map((tab) => {
          const active = statusTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setStatusTab(tab.id)}
              className={`min-h-[40px] px-4 py-1.5 rounded-2xl text-xs font-semibold border transition-all whitespace-nowrap shrink-0 cursor-pointer flex items-center gap-2 ${
                active
                  ? 'gema-gradient text-white border-transparent shadow-sm shadow-[#4B0BDB]/20'
                  : 'bg-surface text-muted border-border hover:text-ink hover:border-primary/30'
              }`}
            >
              <span>{tab.label}</span>
              <span
                className={`px-1.5 py-0.5 rounded-full text-[10px] font-bold tabular-nums ${
                  active ? 'bg-white/20 text-white' : 'bg-surface-2 text-ink'
                }`}
              >
                {counts[tab.id]}
              </span>
            </button>
          );
        })}
      </div>

      {/* Search */}
      <div className="relative">
        <Search className="w-4 h-4 text-muted absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
        <input
          type="text"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder={
            showAllDates
              ? 'Buscar por cliente, bairro ou endereço em todas as datas...'
              : 'Buscar por cliente, bairro ou endereço nesta data...'
          }
          className="w-full min-h-[44px] pl-10 pr-4 py-2 bg-surface border border-border rounded-2xl text-sm text-ink placeholder:text-muted/70 outline-none focus:border-primary gema-card-shadow"
        />
      </div>

      {/* Compact High-Density 1-Line Orders List */}
      {loading ? (
        <GemaCard padding="sm" className="space-y-2.5">
          {[1, 2, 3, 4].map((i) => (
            <SkeletonBlock key={i} className="h-12 w-full rounded-2xl" />
          ))}
        </GemaCard>
      ) : filteredOrders.length === 0 ? (
        <EmptyState
          icon={<Truck className="w-6 h-6" />}
          title={
            showAllDates
              ? `Nenhum pedido em "${STATUS_LABEL[statusTab]}" encontrado`
              : `Nenhum pedido em "${STATUS_LABEL[statusTab]}" para ${formatShortDate(selectedDate)}`
          }
          description={
            showAllDates
              ? 'Troque o filtro de status acima para consultar outros pedidos.'
              : 'Altere a data acima, clique em "Exibir Todos" ou troque o filtro de status.'
          }
        />
      ) : (
        <GemaCard padding="none" className="w-full max-w-full overflow-hidden">
          <div className="w-full max-w-full overflow-x-auto">
            <div className="min-w-[680px] divide-y divide-border">
              {/* Compact Table Header */}
              <div className="px-4 py-2.5 bg-surface-2/80 border-b border-border flex items-center gap-3 text-[11px] font-bold text-muted uppercase tracking-wider">
                <span className="w-48 shrink-0">Cliente</span>
                <span className="flex-1 min-w-[180px]">Endereço / Bairro</span>
                <span className="w-[84px] shrink-0 text-center">Contato</span>
                <span className="w-32 shrink-0">Status</span>
                {(canEditOrders || canDeleteOrders) && (
                  <span className="w-[84px] shrink-0 text-right">Ações</span>
                )}
              </div>

              {filteredOrders.map((order) => {
                const clientPhone = order.clientes?.telefone || null;
                const clientAddr = order.clientes?.endereco || null;
                const clientBairro = order.clientes?.bairro || null;
                const addressText =
                  [clientAddr, clientBairro].filter(Boolean).join(', ') ||
                  'Sem endereço';

                const waUrl = buildWhatsAppUrl(
                  clientPhone,
                  `Olá ${order.cliente_nome}, sobre seu pedido no valor de ${formatBRL(order.valor_total)}.`
                );
                const mapsUrl = buildMapsUrl(clientAddr, clientBairro);

                return (
                  <div
                    key={order.id}
                    className="px-4 py-2.5 flex items-center gap-3 hover:bg-surface-2/50 transition-colors"
                  >
                    {/* 1. Nome do Cliente */}
                    <div className="w-48 shrink-0 min-w-0 space-y-0.5">
                      <p className="text-sm font-semibold text-ink truncate">
                        {order.cliente_nome}
                      </p>
                      <div className="flex flex-wrap items-center gap-1.5">
                        {showAllDates && (
                          <Badge tone="warning" className="px-1.5 py-0 text-[10px] tabular-nums">
                            <Calendar className="w-3 h-3" />
                            {formatShortDate(order.data_entrega)}
                          </Badge>
                        )}
                        <p className="text-[11px] font-mono-num text-muted truncate">
                          {formatBRL(order.valor_total)}
                          {isAdmin &&
                            deliveryResultsMap[order.id] &&
                            deliveryResultsMap[order.id].custo_real_entrega > 0 && (
                              <span
                                className={
                                  deliveryResultsMap[order.id].resultado_entrega >= 0
                                    ? 'text-success'
                                    : 'text-danger'
                                }
                              >
                                {' '}
                                · Ent.:{' '}
                                {formatBRL(deliveryResultsMap[order.id].resultado_entrega)}
                              </span>
                            )}
                        </p>
                      </div>
                    </div>

                    {/* 2. Endereço / Bairro */}
                    <div className="flex-1 min-w-[180px]">
                      <p
                        className="text-xs text-ink/85 truncate"
                        title={addressText}
                      >
                        {addressText}
                      </p>
                    </div>

                    {/* 3 & 4. Botão WhatsApp (verde) + Botão Google Maps (azul) */}
                    <div className="w-[84px] shrink-0 flex items-center justify-center gap-1.5">
                      {waUrl ? (
                        <a
                          href={waUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          title="Abrir WhatsApp"
                          aria-label={`WhatsApp de ${order.cliente_nome}`}
                          className="h-9 w-9 rounded-xl bg-emerald-600 text-white flex items-center justify-center hover:bg-emerald-700 transition-colors shrink-0 shadow-xs"
                        >
                          <MessageCircle className="w-4 h-4" />
                        </a>
                      ) : (
                        <span
                          title="Sem telefone"
                          className="h-9 w-9 rounded-xl bg-emerald-100 dark:bg-emerald-950/50 text-emerald-500 flex items-center justify-center opacity-50 shrink-0"
                        >
                          <MessageCircle className="w-4 h-4" />
                        </span>
                      )}

                      {mapsUrl ? (
                        <a
                          href={mapsUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          title="Abrir no Google Maps"
                          aria-label={`Google Maps de ${order.cliente_nome}`}
                          className="h-9 w-9 rounded-xl bg-blue-600 text-white flex items-center justify-center hover:bg-blue-700 transition-colors shrink-0 shadow-xs"
                        >
                          <MapPin className="w-4 h-4" />
                        </a>
                      ) : (
                        <span
                          title="Sem endereço"
                          className="h-9 w-9 rounded-xl bg-blue-100 dark:bg-blue-950/50 text-blue-500 flex items-center justify-center opacity-50 shrink-0"
                        >
                          <MapPin className="w-4 h-4" />
                        </span>
                      )}
                    </div>

                    {/* 5. Seletor rápido de Status */}
                    <div className="w-32 shrink-0">
                      {canChangeStatus ? (
                        <select
                          aria-label={`Status de ${order.cliente_nome}`}
                          disabled={updatingId === order.id}
                          value={order.status}
                          onChange={(e) =>
                            handleStatusChange(order, e.target.value as OrderStatus)
                          }
                          className="w-full h-9 px-2 rounded-xl border border-border bg-surface-2 text-xs font-semibold text-ink outline-none focus:border-primary cursor-pointer disabled:opacity-50"
                        >
                          <option value="pendente">Pendente</option>
                          <option value="em_rota">Em Rota</option>
                          <option value="entregue">Entregue</option>
                          {!isDriver && <option value="cancelado">Cancelado</option>}
                        </select>
                      ) : (
                        <span className="inline-block text-xs font-semibold text-muted px-2">
                          {STATUS_LABEL[order.status]}
                        </span>
                      )}
                    </div>

                    {/* 6 & 7. Botão Editar (lápis) + Botão Excluir */}
                    {(canEditOrders || canDeleteOrders) && (
                      <div className="w-[84px] shrink-0 flex items-center justify-end gap-1.5">
                        {canEditOrders && (!isSeller || order.vendedor_id === currentUser?.id) && (
                          <button
                            type="button"
                            onClick={() => onEditOrder(order)}
                            title="Editar pedido"
                            aria-label={`Editar pedido de ${order.cliente_nome}`}
                            className="h-9 w-9 rounded-xl border border-border bg-surface text-ink hover:bg-surface-2 flex items-center justify-center cursor-pointer transition-colors"
                          >
                            <Edit2 className="w-3.5 h-3.5" />
                          </button>
                        )}

                        {canDeleteOrders && (!isSeller || order.vendedor_id === currentUser?.id) && (
                          <button
                            type="button"
                            onClick={() => setDeletingOrder(order)}
                            title="Excluir pedido"
                            aria-label={`Excluir pedido de ${order.cliente_nome}`}
                            className="h-9 w-9 rounded-xl border border-rose-200 dark:border-rose-800/60 bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300 hover:bg-rose-100 dark:hover:bg-rose-900/50 flex items-center justify-center cursor-pointer transition-colors"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </GemaCard>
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
    </div>
  );
};
