import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Calendar,
  CheckCircle2,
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
} from 'lucide-react';
import toast from 'react-hot-toast';
import { supabase } from '../lib/supabase';
import {
  buildMapsUrl,
  buildWhatsAppUrl,
  formatBRL,
  formatShortDate,
  shiftISO,
  todayISO,
} from '../lib/format';
import { deleteOrderWithReversal, transitionOrderStatus } from '../lib/orderTransitions';
import { OrderStatus, Pedido } from '../types/gema';
import {
  extractSupabaseError,
  SupabaseErrorAlert,
  SupabaseErrorState,
} from '../components/SupabaseErrorAlert';
import { DeleteOrderConfirmModal } from '../components/DeleteOrderConfirmModal';

interface OrdersViewProps {
  refreshTrigger: number;
  onOpenNewOrder: () => void;
  onEditOrder: (order: Pedido) => void;
  onOrderUpdated: () => void;
  onOpenHistory: () => void;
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

export const OrdersView: React.FC<OrdersViewProps> = ({
  refreshTrigger,
  onOpenNewOrder,
  onEditOrder,
  onOrderUpdated,
  onOpenHistory,
}) => {
  const [orders, setOrders] = useState<Pedido[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedDate, setSelectedDate] = useState<string>(todayISO());
  const [statusTab, setStatusTab] = useState<OrderStatus>('pendente');
  const [search, setSearch] = useState('');
  const [updatingId, setUpdatingId] = useState<string | null>(null);
  const [deletingOrder, setDeletingOrder] = useState<Pedido | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [supabaseError, setSupabaseError] = useState<SupabaseErrorState | null>(null);

  const loadOrders = useCallback(async () => {
    setLoading(true);
    try {
      const { data, error } = await supabase
        .from('pedidos')
        .select(
          '*, pedido_itens(*), clientes(id, nome, telefone, endereco, bairro, tipo_cliente, preco_padrao_revenda)'
        )
        .order('created_at', { ascending: false });

      if (error) {
        setSupabaseError(extractSupabaseError(error));
        return;
      }

      setSupabaseError(null);
      setOrders((data || []) as Pedido[]);
    } catch (err: any) {
      setSupabaseError(extractSupabaseError(err, 'Erro ao carregar pedidos'));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadOrders();
  }, [loadOrders, refreshTrigger]);

  const handleStatusChange = async (order: Pedido, nextStatus: OrderStatus) => {
    if (order.status === nextStatus) return;
    setUpdatingId(order.id);
    setSupabaseError(null);

    const res = await transitionOrderStatus(order, nextStatus);
    setUpdatingId(null);

    if (!res.ok) {
      if (res.error) setSupabaseError(res.error);
      return;
    }

    toast.success(`Pedido atualizado para ${STATUS_LABEL[nextStatus]}`);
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

  const ordersForDate = useMemo(() => {
    return orders.filter((o) => (o.data_entrega || '').slice(0, 10) === selectedDate);
  }, [orders, selectedDate]);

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

  return (
    <div className="space-y-5">
      {/* Header & Switch to History */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-ink">
            Pedidos e Entregas
          </h1>
          <p className="text-sm text-muted mt-0.5">
            Rota do dia com edição, exclusão e estorno automático de estoque e fiado.
          </p>
        </div>

        <div className="flex items-center gap-2 self-start sm:self-auto">
          <button
            type="button"
            onClick={onOpenHistory}
            className="min-h-[44px] px-4 py-2 rounded-xl border border-border bg-white text-ink text-sm font-semibold inline-flex items-center gap-2 hover:bg-slate-50 transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            <History className="w-4 h-4 text-primary" />
            Histórico de Pedidos
          </button>

          <button
            type="button"
            onClick={onOpenNewOrder}
            className="hidden sm:inline-flex min-h-[44px] px-4 py-2.5 rounded-xl bg-primary text-white text-sm font-semibold items-center gap-2 hover:bg-primary-hover transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            <Plus className="w-4 h-4" />
            Novo Pedido
          </button>
        </div>
      </div>

      <SupabaseErrorAlert
        error={supabaseError}
        onDismiss={() => setSupabaseError(null)}
      />

      {/* Operational Date Filter (Default: Today) */}
      <div className="bg-white rounded-2xl border border-border p-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <Calendar className="w-4 h-4 text-primary shrink-0" />
          <span className="text-xs font-semibold text-muted">Data da Rota:</span>
        </div>

        <div className="flex items-center gap-1.5 flex-wrap">
          <button
            type="button"
            onClick={() => setSelectedDate((d) => shiftISO(d, -1))}
            className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl border border-border bg-slate-50 text-ink hover:bg-slate-100 cursor-pointer"
            aria-label="Dia anterior"
          >
            <ChevronLeft className="w-4 h-4" />
          </button>

          <input
            type="date"
            value={selectedDate}
            onChange={(e) => {
              if (e.target.value) setSelectedDate(e.target.value);
            }}
            className="min-h-[44px] px-3.5 py-2 bg-slate-50 border border-border rounded-xl text-sm font-semibold text-ink outline-none focus:border-primary tabular-nums"
          />

          <button
            type="button"
            onClick={() => setSelectedDate((d) => shiftISO(d, 1))}
            className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl border border-border bg-slate-50 text-ink hover:bg-slate-100 cursor-pointer"
            aria-label="Próximo dia"
          >
            <ChevronRight className="w-4 h-4" />
          </button>

          {!isToday && (
            <button
              type="button"
              onClick={() => setSelectedDate(todayISO())}
              className="min-h-[44px] px-3.5 rounded-xl bg-primary text-white text-xs font-semibold hover:bg-primary-hover cursor-pointer whitespace-nowrap"
            >
              Ir para Hoje
            </button>
          )}
        </div>
      </div>

      {/* Status Filter Tabs */}
      <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
        {(
          [
            { id: 'pendente', label: 'Pendentes' },
            { id: 'em_rota', label: 'Em Rota' },
            { id: 'entregue', label: 'Entregues' },
            { id: 'cancelado', label: 'Cancelados' },
          ] as const
        ).map((tab) => {
          const active = statusTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setStatusTab(tab.id)}
              className={`min-h-[44px] px-4 py-2 rounded-xl text-sm font-semibold border transition-colors whitespace-nowrap shrink-0 cursor-pointer flex items-center gap-2 ${
                active
                  ? 'bg-ink text-white border-ink'
                  : 'bg-white text-muted border-border hover:text-ink'
              }`}
            >
              <span>{tab.label}</span>
              <span
                className={`tabular-nums text-xs ${
                  active ? 'text-white/80' : 'text-muted'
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
          placeholder="Buscar por cliente, bairro ou endereço nesta data..."
          className="w-full min-h-[44px] pl-10 pr-4 py-2.5 bg-white border border-border rounded-xl text-sm text-ink outline-none focus:border-primary"
        />
      </div>

      {/* Orders Grid */}
      {loading ? (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {[1, 2, 3].map((i) => (
            <div key={i} className="h-44 rounded-2xl bg-white border border-border animate-pulse" />
          ))}
        </div>
      ) : filteredOrders.length === 0 ? (
        <div className="bg-white rounded-2xl border border-border px-6 py-12 text-center">
          <p className="text-sm font-semibold text-ink">
            Nenhum pedido em "{STATUS_LABEL[statusTab]}" para {formatShortDate(selectedDate)}
          </p>
          <p className="text-xs text-muted mt-1">
            Altere a data acima, troque o status ou toque em "+ Novo Pedido".
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {filteredOrders.map((order) => {
            const clientPhone = order.clientes?.telefone || null;
            const clientAddr = order.clientes?.endereco || null;
            const clientBairro = order.clientes?.bairro || null;
            const isRevenda = order.clientes?.tipo_cliente === 'revenda';
            const isFiado =
              order.status_pagamento === 'fiado' || order.forma_pagamento === 'fiado';

            const waUrl = buildWhatsAppUrl(
              clientPhone,
              `Olá ${order.cliente_nome}, sobre seu pedido no valor de ${formatBRL(order.valor_total)}.`
            );
            const mapsUrl = buildMapsUrl(clientAddr, clientBairro);

            const itemsSummary =
              order.pedido_itens && order.pedido_itens.length > 0
                ? order.pedido_itens
                    .map((it) => `${it.quantidade}x ${it.produto_nome}`)
                    .join(' · ')
                : 'Itens não detalhados';

            const addressText = [clientAddr, clientBairro].filter(Boolean).join(' — ');

            return (
              <article
                key={order.id}
                className="bg-white rounded-2xl border border-border p-5 flex flex-col justify-between gap-4"
              >
                <div className="space-y-3">
                  {/* Card Header: Client Name & Total */}
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <h3 className="font-display text-base font-bold text-ink truncate">
                        {order.cliente_nome}
                      </h3>
                      <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted mt-0.5">
                        <span className="tabular-nums">
                          {formatShortDate(order.data_entrega)}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span className={isRevenda ? 'text-primary font-semibold' : ''}>
                          {isRevenda ? 'Revenda' : 'Final'}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span className={isFiado ? 'text-amber-700 font-semibold' : ''}>
                          {PAYMENT_LABEL[order.forma_pagamento] || order.forma_pagamento}
                        </span>
                      </div>
                    </div>
                    <div className="text-right shrink-0">
                      <p className="font-mono-num text-lg font-bold text-ink">
                        {formatBRL(order.valor_total)}
                      </p>
                      {Number(order.taxa_entrega) > 0 && (
                        <p className="text-[11px] text-muted tabular-nums">
                          incl. {formatBRL(order.taxa_entrega)} entrega
                        </p>
                      )}
                    </div>
                  </div>

                  {/* Address */}
                  {addressText && (
                    <p className="text-xs text-ink/80 flex items-start gap-1.5">
                      <MapPin className="w-4 h-4 text-muted shrink-0 mt-0.5" />
                      <span>{addressText}</span>
                    </p>
                  )}

                  {/* Items Summary */}
                  <div className="pt-2.5 border-t border-border">
                    <p className="text-xs text-ink font-medium leading-relaxed">{itemsSummary}</p>
                    {order.observacoes && (
                      <p className="text-xs text-muted mt-1 italic">
                        Obs: {order.observacoes}
                      </p>
                    )}
                  </div>
                </div>

                {/* Action Bar: Edit, Delete, WhatsApp, Map, Status */}
                <div className="space-y-2.5 pt-2.5 border-t border-border">
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => onEditOrder(order)}
                      className="min-h-[44px] px-3 rounded-xl border border-border bg-white text-ink text-xs font-semibold inline-flex items-center gap-1.5 hover:bg-slate-50 transition-colors cursor-pointer whitespace-nowrap shrink-0"
                    >
                      <Edit2 className="w-3.5 h-3.5 text-muted" />
                      Editar
                    </button>

                    <button
                      type="button"
                      onClick={() => setDeletingOrder(order)}
                      className="min-h-[44px] px-3 rounded-xl border border-red-200 bg-red-50/70 text-red-700 text-xs font-semibold inline-flex items-center gap-1.5 hover:bg-red-100 transition-colors cursor-pointer whitespace-nowrap shrink-0"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      Excluir
                    </button>

                    {waUrl && (
                      <a
                        href={waUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="min-h-[44px] px-3 rounded-xl bg-emerald-600 text-white text-xs font-semibold inline-flex items-center gap-1.5 hover:bg-emerald-700 transition-colors whitespace-nowrap shrink-0"
                      >
                        <MessageCircle className="w-4 h-4" />
                        WhatsApp
                      </a>
                    )}

                    {mapsUrl && (
                      <a
                        href={mapsUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="min-h-[44px] px-3 rounded-xl bg-slate-100 text-ink text-xs font-semibold inline-flex items-center gap-1.5 hover:bg-slate-200 transition-colors whitespace-nowrap shrink-0"
                      >
                        <MapPin className="w-4 h-4" />
                        Mapa
                      </a>
                    )}
                  </div>

                  <div className="flex items-center justify-between gap-2">
                    <select
                      aria-label={`Alterar status do pedido de ${order.cliente_nome}`}
                      disabled={updatingId === order.id}
                      value={order.status}
                      onChange={(e) =>
                        handleStatusChange(order, e.target.value as OrderStatus)
                      }
                      className="min-h-[44px] px-3 rounded-xl border border-border bg-slate-50 text-xs font-semibold text-ink outline-none focus:border-primary cursor-pointer disabled:opacity-50 flex-1"
                    >
                      <option value="pendente">Status: Pendente</option>
                      <option value="em_rota">Status: Em Rota</option>
                      <option value="entregue">Status: Entregue</option>
                      <option value="cancelado">Status: Cancelado</option>
                    </select>

                    {order.status === 'pendente' && (
                      <button
                        type="button"
                        disabled={updatingId === order.id}
                        onClick={() => handleStatusChange(order, 'em_rota')}
                        className="min-h-[44px] px-3.5 rounded-xl bg-primary text-white text-xs font-semibold inline-flex items-center gap-1.5 hover:bg-primary-hover transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
                      >
                        <Truck className="w-4 h-4" />
                        Iniciar Rota
                      </button>
                    )}

                    {order.status === 'em_rota' && (
                      <button
                        type="button"
                        disabled={updatingId === order.id}
                        onClick={() => handleStatusChange(order, 'entregue')}
                        className="min-h-[44px] px-3.5 rounded-xl bg-emerald-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 hover:bg-emerald-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
                      >
                        <CheckCircle2 className="w-4 h-4" />
                        Entregue
                      </button>
                    )}
                  </div>
                </div>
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
    </div>
  );
};
