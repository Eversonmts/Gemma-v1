import { Pedido, PedidoItem } from '../types/gema';
import { supabase } from './supabase';

export interface FetchPedidosCompletosOptions {
  vendedorId?: string | null;
  entregadorId?: string | null;
  excludeCanceled?: boolean;
  limit?: number;
  orderBy?: 'queue' | 'created_desc' | 'delivery_desc';
}

/**
 * Fetches orders exclusively from the `vw_pedidos_completos` view (with
 * automatic enrichment of `pedido_itens` / `clientes` if the view exposes
 * flat columns rather than nested JSON arrays, and a graceful fallback to
 * `pedidos` only if the view is not provisioned).
 */
export async function fetchPedidosCompletos(
  options: FetchPedidosCompletosOptions = {}
): Promise<{ data: Pedido[]; error: any }> {
  const {
    vendedorId,
    entregadorId,
    excludeCanceled = false,
    limit = 1500,
    orderBy = 'queue',
  } = options;

  const applyFiltersAndOrder = (q: any) => {
    let query = q;
    if (vendedorId) query = query.eq('vendedor_id', vendedorId);
    if (entregadorId) query = query.eq('entregador_id', entregadorId);
    if (excludeCanceled) query = query.neq('status', 'cancelado');

    if (orderBy === 'delivery_desc') {
      query = query.order('data_entrega', { ascending: false });
    } else if (orderBy === 'created_desc') {
      query = query.order('created_at', { ascending: false });
    } else {
      query = query
        .order('ordem_entrega', { ascending: true, nullsFirst: false })
        .order('created_at', { ascending: true });
    }
    return query.limit(limit);
  };

  const viewRes = await applyFiltersAndOrder(
    supabase.from('vw_pedidos_completos').select('*')
  );

  if (!viewRes.error && viewRes.data) {
    const rawRows = viewRes.data as Record<string, any>[];
    const orderIdsNeedingItems: string[] = [];
    const clientIdsNeedingInfo: string[] = [];

    for (const row of rawRows) {
      const orderId = String(row.id || row.pedido_id || '');
      if (orderId && !Array.isArray(row.pedido_itens) && !Array.isArray(row.itens)) {
        orderIdsNeedingItems.push(orderId);
      }
      const clientId = row.cliente_id ? String(row.cliente_id) : '';
      const hasEmbeddedClient = Boolean(row.clientes && typeof row.clientes === 'object');
      const hasFlatClient =
        row.cliente_telefone !== undefined ||
        row.cliente_endereco !== undefined ||
        row.cliente_bairro !== undefined;
      if (clientId && !hasEmbeddedClient && !hasFlatClient) {
        clientIdsNeedingInfo.push(clientId);
      }
    }

    const uniqueOrderIds = Array.from(new Set(orderIdsNeedingItems));
    const uniqueClientIds = Array.from(new Set(clientIdsNeedingInfo));

    const [itemsRes, clientsRes] = await Promise.all([
      uniqueOrderIds.length > 0
        ? supabase
            .from('pedido_itens')
            .select(
              'id, pedido_id, produto_id, produto_nome, quantidade, preco_unitario_venda, preco_unitario_custo'
            )
            .in('pedido_id', uniqueOrderIds)
        : Promise.resolve({ data: null, error: null }),
      uniqueClientIds.length > 0
        ? supabase
            .from('clientes')
            .select(
              'id, nome, telefone, endereco, bairro, tipo_cliente, preco_padrao_revenda'
            )
            .in('id', uniqueClientIds)
        : Promise.resolve({ data: null, error: null }),
    ]);

    const itemsByOrder = new Map<string, PedidoItem[]>();
    if (!itemsRes.error && itemsRes.data) {
      for (const item of itemsRes.data as PedidoItem[]) {
        const list = itemsByOrder.get(item.pedido_id) || [];
        list.push(item);
        itemsByOrder.set(item.pedido_id, list);
      }
    }

    const clientById = new Map<string, NonNullable<Pedido['clientes']>>();
    if (!clientsRes.error && clientsRes.data) {
      for (const c of clientsRes.data as NonNullable<Pedido['clientes']>[]) {
        clientById.set(c.id, c);
      }
    }

    const normalized: Pedido[] = rawRows.map((row) => {
      const orderId = String(row.id || row.pedido_id || '');
      const clientId = row.cliente_id ? String(row.cliente_id) : null;

      const rawItems = Array.isArray(row.pedido_itens)
        ? row.pedido_itens
        : Array.isArray(row.itens)
          ? row.itens
          : itemsByOrder.get(orderId) || [];

      const embeddedClient: Pedido['clientes'] =
        row.clientes && typeof row.clientes === 'object'
          ? row.clientes
          : clientId && clientById.has(clientId)
            ? clientById.get(clientId)!
            : row.cliente_telefone !== undefined ||
                row.cliente_endereco !== undefined ||
                row.cliente_bairro !== undefined
              ? {
                  id: clientId || '',
                  nome: String(row.cliente_nome || ''),
                  telefone: row.cliente_telefone ?? null,
                  endereco: row.cliente_endereco ?? null,
                  bairro: row.cliente_bairro ?? null,
                  tipo_cliente: row.cliente_tipo ?? row.tipo_cliente ?? null,
                  preco_padrao_revenda: row.preco_padrao_revenda ?? null,
                }
              : null;

      return {
        ...(row as unknown as Pedido),
        id: orderId,
        pedido_itens: rawItems,
        clientes: embeddedClient,
      };
    });

    return { data: normalized, error: null };
  }

  // Fallback only if vw_pedidos_completos is unavailable in this environment
  const fallbackRes = await applyFiltersAndOrder(
    supabase
      .from('pedidos')
      .select(
        '*, pedido_itens(*), clientes(id, nome, telefone, endereco, bairro, tipo_cliente, preco_padrao_revenda)'
      )
  );

  return {
    data: (fallbackRes.data || []) as unknown as Pedido[],
    error: fallbackRes.error,
  };
}
