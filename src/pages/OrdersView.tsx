import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  MapPin,
  MessageCircle,
  Plus,
  Search,
  Truck,
  XCircle,
} from 'lucide-react';
import toast from 'react-hot-toast';
import { supabase } from '../lib/supabase';
import { buildMapsUrl, buildWhatsAppUrl, formatBRL, formatShortDate } from '../lib/format';
import { OrderStatus, Pedido } from '../types/gema';

interface OrdersViewProps {
  refreshTrigger: number;
  onOpenNewOrder: () => void;
  onOrderUpdated: () => void;
}

const PAYMENT_LABEL: Record<string, string> = {
  pix: 'PIX',
  dinheiro: 'Dinheiro',
  cartao: 'Cartão',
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
  onOrderUpdated,
}) => {
  const [orders, setOrders] = useState<Pedido[]>([]);
  const [loading, setLoading] = useState(true);
  const [statusTab, setStatusTab] = useState<OrderStatus>('pendente');
  const [search, setSearch] = useState('');
  const [updatingId, setUpdatingId] = useState<string | null>(null);

  const loadOrders = useCallback(async () => {
    setLoading(true);
    try {
      const { data, error } = await supabase
        .from('pedidos')
        .select('*, pedido_itens(*), clientes(id, nome, telefone, endereco, bairro)')
        .order('created_at', { ascending: false });

      if (error) throw error;
      setOrders((data || []) as Pedido[]);
    } catch (err: any) {
      toast.error(err?.message || 'Erro ao carregar pedidos');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadOrders();
  }, [loadOrders, refreshTrigger]);

  const handleStatusChange = async (orderId: string, nextStatus: OrderStatus) => {
    setUpdatingId(orderId);
    try {
      const { error } = await supabase
        .from('pedidos')
        .update({ status: nextStatus })
        .eq('id', orderId);
      if (error) throw error;

      setOrders((prev) =>
        prev.map((o) => (o.id === orderId ? { ...o, status: nextStatus } : o))
      );
      toast.success(`Pedido marcado como ${STATUS_LABEL[nextStatus]}`);
      onOrderUpdated();
    } catch (err: any) {
      toast.error(err?.message || 'Erro ao atualizar status');
    } finally {
      setUpdatingId(null);
    }
  };

  const counts = useMemo(() => {
    return orders.reduce(
      (acc, o) => {
        if (o.status in acc) acc[o.status] += 1;
        return acc;
      },
      { pendente: 0, em_rota: 0, entregue: 0, cancelado: 0 } as Record<OrderStatus, number>
    );
  }, [orders]);

  const filteredOrders = useMemo(() => {
    const q = search.trim().toLowerCase();
    return orders.filter((o) => {
      if (o.status !== statusTab) return false;
      if (!q) return true;
      return (
        o.cliente_nome?.toLowerCase().includes(q) ||
        o.clientes?.bairro?.toLowerCase().includes(q) ||
        o.clientes?.endereco?.toLowerCase().includes(q) ||
        o.observacoes?.toLowerCase().includes(q)
      );
    });
  }, [orders, statusTab, search]);

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-ink">
            Pedidos e Entregas
          </h1>
          <p className="text-sm text-muted mt-0.5">
            Controle de separação, rota de entrega e cobrança.
          </p>
        </div>

        <button
          type="button"
          onClick={onOpenNewOrder}
          className="hidden sm:inline-flex min-h-[44px] px-4 py-2.5 rounded-xl bg-primary text-white text-sm font-semibold items-center gap-2 hover:bg-primary-hover transition-colors cursor-pointer whitespace-nowrap shrink-0"
        >
          <Plus className="w-4 h-4" />
          Novo Pedido
        </button>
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
          placeholder="Buscar por cliente, bairro ou endereço..."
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
            Nenhum pedido em "{STATUS_LABEL[statusTab]}"
          </p>
          <p className="text-xs text-muted mt-1">
            Toque em "+ Novo Pedido" para registrar uma nova venda.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {filteredOrders.map((order) => {
            const clientPhone = order.clientes?.telefone || null;
            const clientAddr = order.clientes?.endereco || null;
            const clientBairro = order.clientes?.bairro || null;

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
                        <span>{PAYMENT_LABEL[order.forma_pagamento] || order.forma_pagamento}</span>
                        <span aria-hidden="true">·</span>
                        <span>{STATUS_LABEL[order.status]}</span>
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

                {/* 1-Tap Action Bar */}
                <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-border">
                  {waUrl ? (
                    <a
                      href={waUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="min-h-[44px] px-3.5 rounded-xl bg-emerald-600 text-white text-xs font-semibold inline-flex items-center gap-1.5 hover:bg-emerald-700 transition-colors whitespace-nowrap shrink-0"
                    >
                      <MessageCircle className="w-4 h-4" />
                      WhatsApp
                    </a>
                  ) : (
                    <span className="min-h-[44px] px-3 rounded-xl bg-slate-100 text-muted text-xs font-medium inline-flex items-center gap-1.5 opacity-60">
                      <MessageCircle className="w-4 h-4" />
                      Sem fone
                    </span>
                  )}

                  {mapsUrl ? (
                    <a
                      href={mapsUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="min-h-[44px] px-3.5 rounded-xl bg-slate-100 text-ink text-xs font-semibold inline-flex items-center gap-1.5 hover:bg-slate-200 transition-colors whitespace-nowrap shrink-0"
                    >
                      <MapPin className="w-4 h-4" />
                      Mapa
                    </a>
                  ) : null}

                  <div className="flex items-center gap-2 ml-auto">
                    {order.status === 'pendente' && (
                      <>
                        <button
                          type="button"
                          disabled={updatingId === order.id}
                          onClick={() => handleStatusChange(order.id, 'cancelado')}
                          className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-muted hover:text-red-600 hover:bg-red-50 transition-colors cursor-pointer"
                          title="Cancelar pedido"
                          aria-label="Cancelar pedido"
                        >
                          <XCircle className="w-5 h-5" />
                        </button>
                        <button
                          type="button"
                          disabled={updatingId === order.id}
                          onClick={() => handleStatusChange(order.id, 'em_rota')}
                          className="min-h-[44px] px-4 rounded-xl bg-primary text-white text-xs font-semibold inline-flex items-center gap-1.5 hover:bg-primary-hover transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
                        >
                          <Truck className="w-4 h-4" />
                          Iniciar Rota
                        </button>
                      </>
                    )}

                    {order.status === 'em_rota' && (
                      <>
                        <button
                          type="button"
                          disabled={updatingId === order.id}
                          onClick={() => handleStatusChange(order.id, 'cancelado')}
                          className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-muted hover:text-red-600 hover:bg-red-50 transition-colors cursor-pointer"
                          title="Cancelar pedido"
                          aria-label="Cancelar pedido"
                        >
                          <XCircle className="w-5 h-5" />
                        </button>
                        <button
                          type="button"
                          disabled={updatingId === order.id}
                          onClick={() => handleStatusChange(order.id, 'entregue')}
                          className="min-h-[44px] px-4 rounded-xl bg-emerald-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 hover:bg-emerald-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
                        >
                          <CheckCircle2 className="w-4 h-4" />
                          Marcar Entregue
                        </button>
                      </>
                    )}

                    {(order.status === 'entregue' || order.status === 'cancelado') && (
                      <button
                        type="button"
                        disabled={updatingId === order.id}
                        onClick={() => handleStatusChange(order.id, 'pendente')}
                        className="min-h-[44px] px-3.5 rounded-xl border border-border text-xs font-semibold text-ink hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        Reabrir
                      </button>
                    )}
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
};
