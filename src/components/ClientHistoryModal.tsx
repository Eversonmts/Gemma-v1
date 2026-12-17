import React, { useEffect, useState } from 'react';
import { History, ShoppingBag, Wallet } from 'lucide-react';
import { supabase } from '../lib/supabase';
import { formatBRL, formatScheduleLabel } from '../lib/format';
import { Cliente, OrderStatus, Pedido, UsuarioEquipe } from '../types/gema';
import { ModalShell } from './ui/Modal';
import { Button } from './ui/Button';
import { Badge, BadgeTone } from './ui/Badge';
import { SkeletonBlock } from './ui/Skeleton';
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
  proxima: 'Próxima',
  entregue: 'Entregue',
  cancelado: 'Cancelado',
};

const STATUS_TONE: Record<OrderStatus, BadgeTone> = {
  pendente: 'warning',
  em_rota: 'info',
  proxima: 'purple',
  entregue: 'success',
  cancelado: 'danger',
};

const PAYMENT_LABEL: Record<string, string> = {
  pix: 'PIX',
  dinheiro: 'Dinheiro',
  cartao: 'Cartão',
  fiado: 'Fiado',
  nao_informado: 'Pgto a definir',
  '': 'Pgto a definir',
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

  const hasFooter = (canManageFiado && isRevenda && onOpenWallet) || canCreateOrder;

  return (
    <ModalShell
      open={Boolean(client)}
      onClose={onClose}
      maxWidth="lg"
      headerTone="default"
      icon={<History className="w-5 h-5" />}
      title={client.nome}
      subtitle={`${orders.length} ${orders.length === 1 ? 'pedido' : 'pedidos'} · Total: ${formatBRL(totalGasto)}`}
      footer={
        hasFooter ? (
          <div className="flex flex-wrap items-center gap-2">
            {canManageFiado && isRevenda && onOpenWallet && (
              <Button
                type="button"
                variant="secondary"
                leftIcon={<Wallet className="w-4 h-4 text-primary" />}
                onClick={() => {
                  onClose();
                  onOpenWallet(client);
                }}
              >
                Carteira Fiado
              </Button>
            )}
            {canCreateOrder && (
              <Button
                type="button"
                variant="gradient"
                leftIcon={<ShoppingBag className="w-4 h-4" />}
                onClick={() => {
                  onClose();
                  onNewOrder(client);
                }}
                className="ml-auto"
              >
                + Novo Pedido
              </Button>
            )}
          </div>
        ) : undefined
      }
    >
      <div className="p-4 sm:p-5 space-y-3 overflow-x-hidden min-w-0">
        <SupabaseErrorAlert error={error} onDismiss={() => setError(null)} />

        {loading ? (
          <div className="space-y-2.5">
            {[1, 2, 3].map((i) => (
              <SkeletonBlock key={i} className="h-20 w-full rounded-2xl" />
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
                className="p-3.5 rounded-2xl border border-border bg-surface-2/80 space-y-1.5"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-xs font-bold text-ink tabular-nums">
                      {formatScheduleLabel(o.data_entrega)}
                    </span>
                    <Badge tone={STATUS_TONE[o.status]}>{STATUS_LABEL[o.status]}</Badge>
                  </div>
                  <span className="font-mono-num text-sm font-extrabold text-primary">
                    {formatBRL(o.valor_total)}
                  </span>
                </div>
                <p className="text-xs text-ink/90">
                  {o.pedido_itens && o.pedido_itens.length > 0
                    ? o.pedido_itens
                        .map((it) => `${it.quantidade}x ${it.produto_nome}`)
                        .join(' · ')
                    : 'Itens não detalhados'}
                </p>
                <p className="text-[11px] text-muted">
                  Pagamento: {PAYMENT_LABEL[o.forma_pagamento || 'nao_informado'] || 'Pgto a definir'}
                  {o.observacoes ? ` · Obs: ${o.observacoes}` : ''}
                </p>
              </li>
            ))}
          </ul>
        )}
      </div>
    </ModalShell>
  );
};
