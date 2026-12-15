import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  Edit2,
  MapPin,
  MessageCircle,
  Search,
  Trash2,
  Truck,
  X,
} from 'lucide-react';
import toast from 'react-hot-toast';
import { supabase } from '../lib/supabase';
import {
  buildOrderInRouteWhatsAppUrl,
  formatBRL,
  formatShortDate,
  getPeriodRange,
  todayISO,
} from '../lib/format';
import { PAYMENT_METHOD_DISPLAY } from '../lib/orderMutations';
import { deleteOrderWithReversal, transitionOrderStatus } from '../lib/orderTransitions';
import { fetchFinanceiroResultadoEntregas } from '../lib/financeApi';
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
import { DeleteOrderConfirmModal } from '../components/DeleteOrderConfirmModal';
import {
  OrderCompletionModal,
  OrderCompletionSubmission,
} from '../components/OrderCompletionModal';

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
};

const STATUS_LABEL: Record<OrderStatus, string> = {
  pendente: 'Pendente',
  em_rota: 'Em Rota',
  entregue: 'Entregue',
  cancelado: 'Cancelado',
};

export const HistoryView: React.FC<HistoryViewProps> = ({
  refreshTrigger,
  currentUser = null,
  onEditOrder,
  onOrderUpdated,
  onBackToOrders,
}) => {
  const [orders, setOrders] = useState<Pedido[]>([]);
  const [deliveryResultsMap, setDeliveryResultsMap] = useState<
    Record<string, FinanceiroResultadoEntrega>
  >({});
  const [loading, setLoading] = useState(true);
  const [period, setPeriod] = useState<HistoryPeriodFilter>('mes');
  const [customStart, setCustomStart] = useState(todayISO());
  const [customEnd, setCustomEnd] = useState(todayISO());
  const [statusFilter, setStatusFilter] = useState<HistoryStatusFilter>('todos');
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
      const orderSelect = isAdmin
        ? '*, pedido_itens(*), clientes(id, nome, telefone, endereco, bairro, tipo_cliente, preco_padrao_revenda)'
        : 'id, created_at, cliente_id, cliente_nome, status, forma_pagamento, status_pagamento, valor_produtos, taxa_entrega, valor_total, data_entrega, observacoes, vendedor_id, vendedor_nome, pedido_itens(id, pedido_id, produto_id, produto_nome, quantidade, preco_unitario_venda), clientes(id, nome, telefone, endereco, bairro, tipo_cliente, preco_padrao_revenda)';

      let query = supabase
        .from('pedidos')
        .select(orderSelect)
        .order('data_entrega', { ascending: false })
        .order('created_at', { ascending: false });

      if (restrictBySeller && currentUser?.id) {
        query = query.eq('vendedor_id', currentUser.id);
      }

      const [ordersRes, deliveryRes] = await Promise.all([
        query,
        canSeeFinance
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

  const activeRange = useMemo(() => {
    if (period === 'personalizado') {
      const start = customStart <= customEnd ? customStart : customEnd;
      const end = customStart <= customEnd ? customEnd : customStart;
      return { start, end };
    }
    return getPeriodRange(period);
  }, [period, customStart, customEnd]);

  const filteredOrders = useMemo(() => {
    const q = search.trim().toLowerCase();
    return orders.filter((o) => {
      if (restrictBySeller && currentUser) {
        if (o.vendedor_id !== currentUser.id) return false;
      }

      const d = (o.data_entrega || o.created_at || '').slice(0, 10);
      if (d < activeRange.start || d > activeRange.end) return false;

      const isFiado =
        o.status_pagamento === 'fiado' || o.forma_pagamento === 'fiado';
      if (statusFilter === 'entregue' && o.status !== 'entregue') return false;
      if (statusFilter === 'cancelado' && o.status !== 'cancelado') return false;
      if (statusFilter === 'fiado' && !isFiado) return false;

      if (!q) return true;
      const itemsText = (o.pedido_itens || []).map((it) => it.produto_nome).join(' ');
      return (
        o.cliente_nome?.toLowerCase().includes(q) ||
        o.clientes?.bairro?.toLowerCase().includes(q) ||
        o.clientes?.endereco?.toLowerCase().includes(q) ||
        itemsText.toLowerCase().includes(q)
      );
    });
  }, [orders, activeRange, statusFilter, search, restrictBySeller, currentUser]);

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
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-ink">
            Histórico de Pedidos
          </h1>
          <p className="text-sm text-muted mt-0.5">
            Consulta completa com edição, exclusão e controle de status e pagamentos.
          </p>
        </div>

        <button
          type="button"
          onClick={onBackToOrders}
          className="min-h-[44px] px-4 py-2 rounded-xl border border-border bg-white text-ink text-sm font-semibold inline-flex items-center gap-2 hover:bg-slate-50 transition-colors cursor-pointer whitespace-nowrap shrink-0 self-start sm:self-auto"
        >
          <ArrowLeft className="w-4 h-4" />
          Voltar para Rota do Dia
        </button>
      </div>

      <SupabaseErrorAlert
        error={supabaseError}
        onDismiss={() => setSupabaseError(null)}
      />

      {inRouteBanner && (
        <div className="p-3.5 rounded-2xl bg-emerald-50 border border-emerald-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <Truck className="w-5 h-5 text-emerald-700 shrink-0" />
            <div className="min-w-0">
              <p className="text-xs font-bold text-emerald-950 truncate">
                {inRouteBanner.clienteNome} saiu para entrega!
              </p>
              <p className="text-[11px] text-emerald-800 truncate">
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
                Avisar Cliente (Em Rota) via WhatsApp
              </a>
            ) : (
              <span className="text-xs font-medium text-emerald-800">
                Cliente sem telefone cadastrado
              </span>
            )}
            <button
              type="button"
              onClick={() => setInRouteBanner(null)}
              className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl text-emerald-800 hover:bg-emerald-100 cursor-pointer"
              aria-label="Fechar aviso"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      <div className="bg-white rounded-2xl border border-border p-4 space-y-3">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="inline-flex p-1 bg-slate-100 rounded-xl border border-border overflow-x-auto max-w-full">
            {(
              [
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
                className={`min-h-[38px] px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  period === item.id
                    ? 'bg-white text-ink shadow-xs'
                    : 'text-muted hover:text-ink'
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>

          <div className="inline-flex p-1 bg-slate-100 rounded-xl border border-border overflow-x-auto max-w-full">
            {(
              [
                { id: 'todos', label: 'Todos' },
                { id: 'entregue', label: 'Entregues' },
                { id: 'cancelado', label: 'Cancelados' },
                { id: 'fiado', label: 'Fiado' },
              ] as const
            ).map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => setStatusFilter(item.id)}
                className={`min-h-[38px] px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  statusFilter === item.id
                    ? 'bg-ink text-white shadow-xs'
                    : 'text-muted hover:text-ink'
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>
        </div>

        {period === 'personalizado' && (
          <div className="grid grid-cols-2 gap-3 pt-2 border-t border-border">
            <div className="space-y-1">
              <label className="block text-xs font-semibold text-muted">Data inicial</label>
              <input
                type="date"
                value={customStart}
                onChange={(e) => {
                  if (e.target.value) setCustomStart(e.target.value);
                }}
                className="w-full min-h-[44px] px-3.5 py-2 bg-slate-50 border border-border rounded-xl text-sm text-ink outline-none focus:border-primary"
              />
            </div>
            <div className="space-y-1">
              <label className="block text-xs font-semibold text-muted">Data final</label>
              <input
                type="date"
                value={customEnd}
                onChange={(e) => {
                  if (e.target.value) setCustomEnd(e.target.value);
                }}
                className="w-full min-h-[44px] px-3.5 py-2 bg-slate-50 border border-border rounded-xl text-sm text-ink outline-none focus:border-primary"
              />
            </div>
          </div>
        )}

        <div className="flex flex-col sm:flex-row sm:items-center gap-3 pt-1">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-muted absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Buscar por cliente, item, endereço ou bairro..."
              className="w-full min-h-[44px] pl-10 pr-4 py-2 bg-slate-50 border border-border rounded-xl text-sm text-ink outline-none focus:border-primary"
            />
          </div>

          <div className="text-xs text-muted tabular-nums whitespace-nowrap shrink-0">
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
      </div>

      {loading ? (
        <div className="space-y-3">
          {[1, 2, 3].map((i) => (
            <div key={i} className="h-32 rounded-2xl bg-white border border-border animate-pulse" />
          ))}
        </div>
      ) : filteredOrders.length === 0 ? (
        <div className="bg-white rounded-2xl border border-border px-6 py-12 text-center">
          <p className="text-sm font-semibold text-ink">
            Nenhum pedido encontrado neste filtro
          </p>
          <p className="text-xs text-muted mt-1">
            Ajuste o período ou o filtro de status acima para consultar outros registros.
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {filteredOrders.map((order) => {
            const isRevenda = order.clientes?.tipo_cliente === 'revenda';
            const isFiado =
              order.status_pagamento === 'fiado' || order.forma_pagamento === 'fiado';
            const addressLine = [order.clientes?.endereco, order.clientes?.bairro]
              .filter(Boolean)
              .join(' — ');

            const statusColor =
              order.status === 'entregue'
                ? 'text-emerald-700'
                : order.status === 'cancelado'
                ? 'text-red-600'
                : order.status === 'em_rota'
                ? 'text-primary'
                : 'text-amber-700';

            return (
              <article
                key={order.id}
                className="bg-white rounded-2xl border border-border p-5 space-y-3"
              >
                <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                  <div className="min-w-0 space-y-1">
                    <h3 className="font-display text-base font-bold text-ink">
                      {order.cliente_nome}
                    </h3>

                    <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted">
                      <span className="tabular-nums font-semibold text-ink">
                        {formatShortDate(order.data_entrega)}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className={isRevenda ? 'text-primary font-semibold' : ''}>
                        {isRevenda ? 'Cliente Revenda' : 'Cliente Final'}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className={`font-semibold ${statusColor}`}>
                        Entrega: {STATUS_LABEL[order.status]}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span
                        className={
                          isFiado ? 'text-amber-700 font-semibold' : 'text-ink'
                        }
                      >
                        {PAYMENT_LABEL[order.forma_pagamento] || order.forma_pagamento} (
                        {isFiado ? 'Em Fiado' : 'Pago'})
                      </span>
                    </div>

                    {addressLine && (
                      <p className="text-xs text-ink/80 flex items-start gap-1.5 pt-0.5">
                        <MapPin className="w-4 h-4 text-muted shrink-0 mt-0.5" />
                        <span>{addressLine}</span>
                      </p>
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
                      <div className="pt-2.5 border-t border-border grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs bg-slate-50/70 rounded-xl p-2.5">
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
                          <strong className="font-mono-num text-red-600">
                            {formatBRL(custoEntrega)}
                          </strong>
                        </div>
                        <div>
                          <span className="text-[11px] text-muted block">Resultado entrega</span>
                          <strong
                            className={`font-mono-num ${
                              resultadoEntrega >= 0 ? 'text-emerald-700' : 'text-red-600'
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
                        className="min-h-[44px] px-3 rounded-xl border border-border bg-white text-ink text-xs font-semibold inline-flex items-center gap-1.5 hover:bg-slate-50 transition-colors cursor-pointer whitespace-nowrap shrink-0"
                      >
                        <Edit2 className="w-3.5 h-3.5 text-muted" />
                        Editar Pedido
                      </button>
                    )}

                    {canDeleteOrders && (!isSeller || order.vendedor_id === currentUser?.id) && (
                      <button
                        type="button"
                        onClick={() => setDeletingOrder(order)}
                        className="min-h-[44px] px-3 rounded-xl border border-red-200 bg-red-50/70 text-red-700 text-xs font-semibold inline-flex items-center gap-1.5 hover:bg-red-100 transition-colors cursor-pointer whitespace-nowrap shrink-0"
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
                        className="min-h-[44px] px-3 rounded-xl border border-border bg-slate-50 text-xs font-semibold text-ink outline-none focus:border-primary cursor-pointer disabled:opacity-50 ml-auto"
                      >
                        <option value="pendente">Pendente</option>
                        <option value="em_rota">Em Rota</option>
                        <option value="entregue">Entregue</option>
                        <option value="cancelado">Cancelado</option>
                      </select>
                    )}
                  </div>
                )}
              </article>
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
    </div>
  );
};
