import { Pedido, PedidoItem } from '../types/gema';
import { supabase } from './supabase';
import { isJwtExpiredError } from './authSession';
import { getActiveEmpresaId } from './empresaTenant';

export interface FetchPedidosCompletosOptions {
  vendedorId?: string | null;
  entregadorId?: string | null;
  empresaId?: string | null;
  excludeCanceled?: boolean;
  limit?: number;
  orderBy?: 'queue' | 'created_desc' | 'delivery_desc';
}

/**
 * Executa a RPC `limpar_datas_pedidos_atrasados` no Supabase antes da leitura
 * da lista de pedidos para que pendentes com data anterior ao dia atual
 * retornem imediatamente para a Fila Imediata (hoje).
 */
export async function limparDatasPedidosAtrasados(): Promise<void> {
  try {
    await supabase.rpc('limpar_datas_pedidos_atrasados');
  } catch {
    // Fallback silencioso: não bloqueia carregamento se a RPC estiver indisponível
  }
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
    empresaId,
    excludeCanceled = false,
    limit = 1500,
    orderBy = 'queue',
  } = options;

  const activeEmpresaId = empresaId || getActiveEmpresaId();

  const applyFiltersAndOrder = (
    q: any,
    sortCol: 'ordem_rota' | 'ordem_entrega' = 'ordem_rota',
    includeEmpresaFilter = false
  ) => {
    let query = q;
    if (includeEmpresaFilter && activeEmpresaId) {
      query = query.eq('empresa_id', activeEmpresaId);
    }
    if (vendedorId) query = query.eq('vendedor_id', vendedorId);
    if (entregadorId) query = query.eq('entregador_id', entregadorId);
    if (excludeCanceled) query = query.neq('status', 'cancelado');

    if (orderBy === 'delivery_desc') {
      query = query.order('data_entrega', { ascending: false });
    } else if (orderBy === 'created_desc') {
      query = query.order('created_at', { ascending: false });
    } else {
      query = query
        .order(sortCol, { ascending: true, nullsFirst: false })
        .order('created_at', { ascending: true });
    }
    return query.limit(limit);
  };

  let viewRes = await applyFiltersAndOrder(
    supabase.from('vw_pedidos_completos').select('*'),
    'ordem_rota',
    Boolean(activeEmpresaId)
  );
  if (
    viewRes.error &&
    activeEmpresaId &&
    (String(viewRes.error.code || '') === '42703' ||
      String(viewRes.error.message || '').toLowerCase().includes('empresa_id'))
  ) {
    viewRes = await applyFiltersAndOrder(
      supabase.from('vw_pedidos_completos').select('*'),
      'ordem_rota',
      false
    );
  }
  if (
    viewRes.error &&
    orderBy === 'queue' &&
    String(viewRes.error.message || '').toLowerCase().includes('ordem_rota')
  ) {
    viewRes = await applyFiltersAndOrder(
      supabase.from('vw_pedidos_completos').select('*'),
      'ordem_entrega',
      false
    );
  }

  // Não mascara erro de sessão expirada com fallback para outra tabela
  if (viewRes.error && isJwtExpiredError(viewRes.error)) {
    return { data: [], error: viewRes.error };
  }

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
        row.cliente_numero !== undefined ||
        row.cliente_bairro !== undefined ||
        row.cliente_cidade !== undefined;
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
              'id, nome, telefone, endereco, numero, cidade, bairro, tipo_cliente, preco_padrao_revenda'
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

      const hasFlatFields =
        row.cliente_telefone !== undefined ||
        row.cliente_endereco !== undefined ||
        row.cliente_numero !== undefined ||
        row.cliente_bairro !== undefined ||
        row.cliente_cidade !== undefined;

      const embeddedClient: Pedido['clientes'] =
        row.clientes && typeof row.clientes === 'object'
          ? {
              ...row.clientes,
              endereco: row.cliente_endereco ?? row.clientes.endereco ?? null,
              numero: row.cliente_numero ?? row.clientes.numero ?? null,
              bairro: row.cliente_bairro ?? row.clientes.bairro ?? null,
              cidade: row.cliente_cidade ?? row.clientes.cidade ?? null,
            }
          : clientId && clientById.has(clientId)
            ? clientById.get(clientId)!
            : hasFlatFields
              ? {
                  id: clientId || '',
                  nome: String(row.cliente_nome || ''),
                  telefone: row.cliente_telefone ?? null,
                  endereco: row.cliente_endereco ?? null,
                  numero: row.cliente_numero ?? null,
                  cidade: row.cliente_cidade ?? null,
                  bairro: row.cliente_bairro ?? null,
                  tipo_cliente: row.cliente_tipo ?? row.tipo_cliente ?? null,
                  preco_padrao_revenda: row.preco_padrao_revenda ?? null,
                }
              : null;

      return {
        ...(row as unknown as Pedido),
        id: orderId,
        cliente_endereco: row.cliente_endereco ?? embeddedClient?.endereco ?? null,
        cliente_numero: row.cliente_numero ?? embeddedClient?.numero ?? null,
        cliente_bairro: row.cliente_bairro ?? embeddedClient?.bairro ?? null,
        cliente_cidade: row.cliente_cidade ?? embeddedClient?.cidade ?? null,
        pedido_itens: rawItems,
        clientes: embeddedClient,
      };
    });

    return { data: normalized, error: null };
  }

  let fallbackBase = supabase
    .from('pedidos')
    .select(
      '*, pedido_itens(*), clientes(id, nome, telefone, endereco, numero, cidade, bairro, tipo_cliente, preco_padrao_revenda)'
    );
  if (activeEmpresaId) {
    fallbackBase = fallbackBase.eq('empresa_id', activeEmpresaId);
  }
  let fallbackRes = await applyFiltersAndOrder(fallbackBase, 'ordem_rota');
  if (
    fallbackRes.error &&
    orderBy === 'queue' &&
    String(fallbackRes.error.message || '').toLowerCase().includes('ordem_rota')
  ) {
    let retryBase = supabase
      .from('pedidos')
      .select(
        '*, pedido_itens(*), clientes(id, nome, telefone, endereco, numero, cidade, bairro, tipo_cliente, preco_padrao_revenda)'
      );
    if (activeEmpresaId) {
      retryBase = retryBase.eq('empresa_id', activeEmpresaId);
    }
    fallbackRes = await applyFiltersAndOrder(retryBase, 'ordem_entrega');
  }

  return {
    data: ((fallbackRes.data || []) as unknown as Pedido[]).map((p) => ({
      ...p,
      cliente_endereco: p.cliente_endereco ?? p.clientes?.endereco ?? null,
      cliente_numero: p.cliente_numero ?? p.clientes?.numero ?? null,
      cliente_bairro: p.cliente_bairro ?? p.clientes?.bairro ?? null,
      cliente_cidade: p.cliente_cidade ?? p.clientes?.cidade ?? null,
    })),
    error: fallbackRes.error,
  };
}
