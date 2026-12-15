import React, { useEffect, useState } from 'react';
import { History, ShoppingBag, Wallet, X } from 'lucide-react';
import { supabase } from '../lib/supabase';
import { formatBRL, formatShortDate } from '../lib/format';
import { Cliente, OrderStatus, Pedido, UsuarioEquipe } from '../types/gema';
import {
  extractSupabaseError,
  SupabaseErrorAlert,
  SupabaseErrorState,
} from './SupabaseErrorAlert';

interface ClientHistoryModalProps {
  client: Cliente | null;
  currentUser?: UsuarioEquipe | null;
  canCreateOrder?: boolean;
  canManageFiado?: boolean;
  onClose: () => void;
  onNewOrder: (client: Cliente) => void;
  onOpenWallet?: (client: Cliente) => void;
}

const STATUS_LABEL: Record<OrderStatus, string> = {
  pendente: 'Pendente',
  em_rota: 'Em Rota',
  entregue: 'Entregue',
  cancelado: 'Cancelado',
};

const PAYMENT_LABEL: Record<string, string> = {
  pix: 'PIX',
  dinheiro: 'Dinheiro',
  cartao: 'Cartão',
  fiado: 'Fiado',
};

export const ClientHistoryModal: React.FC<ClientHistoryModalProps> = ({
  client,
  currentUser = null,
  canCreateOrder = true,
  canManageFiado = true,
  onClose,
  onNewOrder,
  onOpenWallet,
}) => {
  const [orders, setOrders] = useState<Pedido[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<SupabaseErrorState | null>(null);

  useEffect(() => {
    if (!client) return;
    let active = true;
    const isAdmin = currentUser?.perfil === 'admin';
    const isSeller = currentUser?.perfil === 'vendedor';
    const load = async () => {
      setLoading(true);
      setError(null);
      try {
        const selectCols = isAdmin
          ? '*, pedido_itens(*)'
          : 'id, created_at, cliente_id, cliente_nome, status, forma_pagamento, status_pagamento, valor_produtos, taxa_entrega, valor_total, data_entrega, observacoes, vendedor_id, pedido_itens(id, pedido_id, produto_id, produto_nome, quantidade, preco_unitario_venda)';

        let query = supabase
          .from('pedidos')
          .select(selectCols)
          .eq('cliente_id', client.id)
          .order('data_entrega', { ascending: false })
          .order('created_at', { ascending: false });

        if (isSeller && currentUser?.id) {
          query = query.eq('vendedor_id', currentUser.id);
        }

        const { data, error: fetchErr } = await query;

        if (!active) return;
        if (fetchErr) {
          setError(extractSupabaseError(fetchErr));
          return;
        }
        setOrders((data || []) as unknown as Pedido[]);
      } catch (err: any) {
        if (active) setError(extractSupabaseError(err, 'Erro ao carregar histórico'));
      } finally {
        if (active) setLoading(false);
      }
    };
    load();
    return () => {
      active = false;
    };
  }, [client, currentUser?.perfil, currentUser?.id]);

  if (!client) return null;

  const isRevenda = client.tipo_cliente === 'revenda';
  const totalGasto = orders
    .filter((o) => o.status !== 'cancelado')
    .reduce((sum, o) => sum + (Number(o.valor_total) || 0), 0);

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/45 backdrop-blur-xs p-0 sm:p-4">
      <div className="w-full max-w-full sm:max-w-lg bg-white rounded-t-3xl sm:rounded-2xl border border-border shadow-2xl overflow-hidden max-h-[90vh] flex flex-col">
        <div className="sm:hidden w-10 h-1.5 bg-slate-300 rounded-full mx-auto mt-3 shrink-0" />
        <div className="px-4 sm:px-6 py-4 border-b border-border flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <History className="w-5 h-5 text-primary shrink-0" />
            <div className="min-w-0">
              <h2 className="font-display text-lg font-bold text-ink truncate">
                {client.nome}
              </h2>
              <p className="text-xs text-muted tabular-nums">
                {orders.length} {orders.length === 1 ? 'pedido' : 'pedidos'} · Total:{' '}
                <strong className="font-mono-num text-ink">{formatBRL(totalGasto)}</strong>
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-muted hover:bg-slate-100 cursor-pointer shrink-0"
            aria-label="Fechar"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto overflow-x-hidden min-w-0 p-4 sm:p-5 space-y-3">
          <SupabaseErrorAlert error={error} onDismiss={() => setError(null)} />

          {loading ? (
            <div className="space-y-2.5">
              {[1, 2, 3].map((i) => (
                <div key={i} className="h-20 rounded-xl bg-slate-100 animate-pulse" />
              ))}
            </div>
          ) : orders.length === 0 ? (
            <div className="py-10 text-center">
              <p className="text-sm font-semibold text-ink">
                Nenhum pedido registrado para este cliente
              </p>
              <p className="text-xs text-muted mt-1">
                Toque em "+ Novo Pedido" abaixo para lançar a primeira venda.
              </p>
            </div>
          ) : (
            <ul className="space-y-2.5">
              {orders.map((o) => (
                <li
                  key={o.id}
                  className="p-3.5 rounded-xl border border-border bg-slate-50/70 space-y-1.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-bold text-ink tabular-nums">
                      {formatShortDate(o.data_entrega)} · {STATUS_LABEL[o.status]}
                    </span>
                    <span className="font-mono-num text-sm font-bold text-primary">
                      {formatBRL(o.valor_total)}
                    </span>
                  </div>
                  <p className="text-xs text-ink/85">
                    {o.pedido_itens && o.pedido_itens.length > 0
                      ? o.pedido_itens
                          .map((it) => `${it.quantidade}x ${it.produto_nome}`)
                          .join(' · ')
                      : 'Itens não detalhados'}
                  </p>
                  <p className="text-[11px] text-muted">
                    Pagamento: {PAYMENT_LABEL[o.forma_pagamento] || o.forma_pagamento}
                    {o.observacoes ? ` · Obs: ${o.observacoes}` : ''}
                  </p>
                </li>
              ))}
            </ul>
          )}
        </div>

        {(canManageFiado && isRevenda && onOpenWallet) || canCreateOrder ? (
          <div className="px-6 py-4 border-t border-border bg-slate-50 flex flex-wrap items-center gap-2 shrink-0">
            {canManageFiado && isRevenda && onOpenWallet && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenWallet(client);
                }}
                className="min-h-[44px] px-4 rounded-xl bg-slate-900 text-white text-xs font-semibold inline-flex items-center gap-1.5 hover:opacity-90 cursor-pointer"
              >
                <Wallet className="w-4 h-4" />
                Carteira Fiado
              </button>
            )}
            {canCreateOrder && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onNewOrder(client);
                }}
                className="min-h-[44px] px-4 rounded-xl bg-primary text-white text-xs font-semibold inline-flex items-center gap-1.5 hover:bg-primary-hover cursor-pointer ml-auto"
              >
                <ShoppingBag className="w-4 h-4" />
                + Novo Pedido
              </button>
            )}
          </div>
        ) : null}
      </div>
    </div>
  );
};
