import { supabase } from './supabase';
import { resolveRootProductSpec, todayISO } from './format';
import { formatStatusTransitionChange, recordAuditLog } from './auditLog';
import { OrderStatus, Pedido, PedidoItem, Produto, UsuarioEquipe } from '../types/gema';
import { extractSupabaseError, SupabaseErrorState } from '../components/SupabaseErrorAlert';

function aggregateRootUnits(
  items: PedidoItem[],
  allProducts: Produto[]
): Map<string, number> {
  const unitsByRoot = new Map<string, number>();
  for (const item of items) {
    if (!item.produto_id) continue;
    const prod = allProducts.find((p) => p.id === item.produto_id);
    const spec = resolveRootProductSpec(prod, allProducts);
    if (!spec) continue;
    const qty = Number(item.quantidade) || 0;
    if (qty <= 0) continue;
    unitsByRoot.set(
      spec.rootId,
      (unitsByRoot.get(spec.rootId) || 0) + qty * spec.multiplier
    );
  }
  return unitsByRoot;
}

export async function transitionOrderStatus(
  order: Pedido,
  nextStatus: OrderStatus,
  currentUser?: UsuarioEquipe | null
): Promise<{ ok: boolean; error?: SupabaseErrorState }> {
  if (order.status === nextStatus) {
    return { ok: true };
  }

  const isFiado =
    order.status_pagamento === 'fiado' || order.forma_pagamento === 'fiado';
  const wasCanceled = order.status === 'cancelado';
  const willCancel = nextStatus === 'cancelado';

  try {
    // 1. Stock adjustment when canceling or reactivating a canceled order
    if (wasCanceled !== willCancel) {
      const [prodRes, itensRes] = await Promise.all([
        supabase.from('produtos').select('*'),
        supabase.from('pedido_itens').select('*').eq('pedido_id', order.id),
      ]);

      if (prodRes.error) {
        return { ok: false, error: extractSupabaseError(prodRes.error) };
      }
      if (itensRes.error) {
        return { ok: false, error: extractSupabaseError(itensRes.error) };
      }

      const allProducts = (prodRes.data || []) as Produto[];
      const orderItems = (itensRes.data || []) as PedidoItem[];
      const unitsByRoot = aggregateRootUnits(orderItems, allProducts);

      if (!wasCanceled && willCancel) {
        // Return units to Root Product stock
        for (const [rootId, units] of unitsByRoot.entries()) {
          const root = allProducts.find((p) => p.id === rootId);
          if (!root) continue;
          const nextStock = (Number(root.estoque_atual) || 0) + units;
          const { error: stockErr } = await supabase
            .from('produtos')
            .update({ estoque_atual: nextStock })
            .eq('id', rootId);

          if (stockErr) {
            return { ok: false, error: extractSupabaseError(stockErr) };
          }
        }
      } else if (wasCanceled && !willCancel) {
        // Verify stock before reactivating canceled order
        for (const [rootId, units] of unitsByRoot.entries()) {
          const root = allProducts.find((p) => p.id === rootId);
          if (!root) continue;
          const currentStock = Number(root.estoque_atual) || 0;
          if (units > currentStock) {
            return {
              ok: false,
              error: {
                message: `Estoque insuficiente em "${root.nome}" para reativar o pedido.`,
                details: `Necessário: ${units} un · Disponível: ${currentStock} un`,
              },
            };
          }
        }

        // Deduct units from Root Product stock
        for (const [rootId, units] of unitsByRoot.entries()) {
          const root = allProducts.find((p) => p.id === rootId);
          if (!root) continue;
          const nextStock = Math.max(0, (Number(root.estoque_atual) || 0) - units);
          const { error: stockErr } = await supabase
            .from('produtos')
            .update({ estoque_atual: nextStock })
            .eq('id', rootId);

          if (stockErr) {
            return { ok: false, error: extractSupabaseError(stockErr) };
          }
        }
      }
    }

    // 2. Reseller Fiado saldo_devedor & revenda_pagamentos synchronization
    if (isFiado && order.cliente_id) {
      const orderTotal = Number(order.valor_total) || 0;

      if (!wasCanceled && willCancel) {
        // Cancel active Fiado order -> remove charge and subtract from saldo_devedor
        const [cliRes, existingLedRes] = await Promise.all([
          supabase.from('clientes').select('*').eq('id', order.cliente_id).single(),
          supabase
            .from('revenda_pagamentos')
            .select('*')
            .eq('pedido_id', order.id)
            .eq('tipo_lancamento', 'entrega_fiado'),
        ]);

        if (cliRes.error) {
          return { ok: false, error: extractSupabaseError(cliRes.error) };
        }
        if (existingLedRes.error) {
          return { ok: false, error: extractSupabaseError(existingLedRes.error) };
        }

        const recordedRows = existingLedRes.data || [];
        if (recordedRows.length > 0) {
          const { error: delLedErr } = await supabase
            .from('revenda_pagamentos')
            .delete()
            .eq('pedido_id', order.id)
            .eq('tipo_lancamento', 'entrega_fiado');

          if (delLedErr) {
            return { ok: false, error: extractSupabaseError(delLedErr) };
          }
        }

        const amountToSubtract =
          recordedRows.length > 0
            ? recordedRows.reduce((acc: number, row: any) => acc + (Number(row.valor) || 0), 0)
            : orderTotal;

        const currentDebt = Number(cliRes.data?.saldo_devedor) || 0;
        const nextDebt = Math.max(0, Number((currentDebt - amountToSubtract).toFixed(2)));
        const { error: cliUpdateErr } = await supabase
          .from('clientes')
          .update({ saldo_devedor: nextDebt })
          .eq('id', order.cliente_id);

        if (cliUpdateErr) {
          return { ok: false, error: extractSupabaseError(cliUpdateErr) };
        }
      } else if (!willCancel) {
        // Reactivating canceled order OR moving active order (e.g. to Entregue)
        const [cliRes, existingLedRes] = await Promise.all([
          supabase.from('clientes').select('*').eq('id', order.cliente_id).single(),
          supabase
            .from('revenda_pagamentos')
            .select('*')
            .eq('pedido_id', order.id)
            .eq('tipo_lancamento', 'entrega_fiado'),
        ]);

        if (cliRes.error) {
          return { ok: false, error: extractSupabaseError(cliRes.error) };
        }
        if (existingLedRes.error) {
          return { ok: false, error: extractSupabaseError(existingLedRes.error) };
        }

        const alreadyRecorded = (existingLedRes.data || []).length > 0;
        const currentDebt = Number(cliRes.data?.saldo_devedor) || 0;
        let nextDebt = currentDebt;

        if (!alreadyRecorded) {
          const { error: ledInsertErr } = await supabase
            .from('revenda_pagamentos')
            .insert([
              {
                cliente_id: order.cliente_id,
                pedido_id: order.id,
                tipo_lancamento: 'entrega_fiado',
                valor: orderTotal,
              },
            ]);

          if (ledInsertErr) {
            return { ok: false, error: extractSupabaseError(ledInsertErr) };
          }
          nextDebt = Number((currentDebt + orderTotal).toFixed(2));
        }

        if (!alreadyRecorded || nextStatus === 'entregue') {
          const updatePayload: Record<string, any> = { saldo_devedor: nextDebt };
          if (nextStatus === 'entregue') {
            updatePayload.data_ultima_entrega = order.data_entrega || todayISO();
          }
          const { error: cliUpdateErr } = await supabase
            .from('clientes')
            .update(updatePayload)
            .eq('id', order.cliente_id);

          if (cliUpdateErr) {
            return { ok: false, error: extractSupabaseError(cliUpdateErr) };
          }
        }
      }
    }

    // 3. Update order status
    const { error: statusErr } = await supabase
      .from('pedidos')
      .update({ status: nextStatus })
      .eq('id', order.id);

    if (statusErr) {
      return { ok: false, error: extractSupabaseError(statusErr) };
    }

    if (currentUser) {
      const auditRes = await recordAuditLog({
        currentUser,
        entidade: 'pedido',
        registroId: order.id,
        registroReferencia: order.cliente_nome,
        changes: [formatStatusTransitionChange(order.status, nextStatus)],
      });
      if (!auditRes.ok && auditRes.error) {
        return { ok: false, error: auditRes.error };
      }
    }

    return { ok: true };
  } catch (err: any) {
    return {
      ok: false,
      error: extractSupabaseError(err, 'Erro ao atualizar status do pedido'),
    };
  }
}

export async function deleteOrderWithReversal(
  order: Pedido
): Promise<{ ok: boolean; error?: SupabaseErrorState }> {
  const isFiado =
    order.status_pagamento === 'fiado' || order.forma_pagamento === 'fiado';
  const wasActive = order.status !== 'cancelado';

  try {
    // 1. If not canceled, return item units to Root Product estoque_atual
    if (wasActive) {
      const [prodRes, itensRes] = await Promise.all([
        supabase.from('produtos').select('*'),
        supabase.from('pedido_itens').select('*').eq('pedido_id', order.id),
      ]);

      if (prodRes.error) {
        return { ok: false, error: extractSupabaseError(prodRes.error) };
      }
      if (itensRes.error) {
        return { ok: false, error: extractSupabaseError(itensRes.error) };
      }

      const allProducts = (prodRes.data || []) as Produto[];
      const orderItems = (itensRes.data || []) as PedidoItem[];
      const unitsByRoot = aggregateRootUnits(orderItems, allProducts);

      for (const [rootId, units] of unitsByRoot.entries()) {
        const root = allProducts.find((p) => p.id === rootId);
        if (!root) continue;
        const nextStock = (Number(root.estoque_atual) || 0) + units;
        const { error: stockErr } = await supabase
          .from('produtos')
          .update({ estoque_atual: nextStock })
          .eq('id', rootId);

        if (stockErr) {
          return { ok: false, error: extractSupabaseError(stockErr) };
        }
      }
    }

    // 2. If Fiado, reverse saldo_devedor and remove revenda_pagamentos entry
    if (isFiado && order.cliente_id) {
      const [cliRes, existingLedRes] = await Promise.all([
        supabase.from('clientes').select('*').eq('id', order.cliente_id).single(),
        supabase
          .from('revenda_pagamentos')
          .select('*')
          .eq('pedido_id', order.id)
          .eq('tipo_lancamento', 'entrega_fiado'),
      ]);

      if (cliRes.error) {
        return { ok: false, error: extractSupabaseError(cliRes.error) };
      }
      if (existingLedRes.error) {
        return { ok: false, error: extractSupabaseError(existingLedRes.error) };
      }

      const recordedRows = existingLedRes.data || [];
      if (recordedRows.length > 0) {
        const { error: delLedErr } = await supabase
          .from('revenda_pagamentos')
          .delete()
          .eq('pedido_id', order.id)
          .eq('tipo_lancamento', 'entrega_fiado');

        if (delLedErr) {
          return { ok: false, error: extractSupabaseError(delLedErr) };
        }
      }

      const amountToSubtract =
        recordedRows.length > 0
          ? recordedRows.reduce((acc: number, row: any) => acc + (Number(row.valor) || 0), 0)
          : wasActive
          ? Number(order.valor_total) || 0
          : 0;

      if (amountToSubtract > 0) {
        const currentDebt = Number(cliRes.data?.saldo_devedor) || 0;
        const nextDebt = Math.max(0, Number((currentDebt - amountToSubtract).toFixed(2)));
        const { error: cliUpdateErr } = await supabase
          .from('clientes')
          .update({ saldo_devedor: nextDebt })
          .eq('id', order.cliente_id);

        if (cliUpdateErr) {
          return { ok: false, error: extractSupabaseError(cliUpdateErr) };
        }
      }
    }

    // 3. Remove order items before deleting order
    const { error: delItemsErr } = await supabase
      .from('pedido_itens')
      .delete()
      .eq('pedido_id', order.id);

    if (delItemsErr) {
      return { ok: false, error: extractSupabaseError(delItemsErr) };
    }

    // 4. Delete order row
    const { error: delOrderErr } = await supabase
      .from('pedidos')
      .delete()
      .eq('id', order.id);

    if (delOrderErr) {
      return { ok: false, error: extractSupabaseError(delOrderErr) };
    }

    return { ok: true };
  } catch (err: any) {
    return {
      ok: false,
      error: extractSupabaseError(err, 'Erro ao excluir pedido'),
    };
  }
}
