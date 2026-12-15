import { supabase } from './supabase';
import { resolveRootProductSpec, todayISO } from './format';
import { formatStatusTransitionChange, recordAuditLog } from './auditLog';
import {
  estornarPedidoFinanceiroRPC,
  fetchPedidoFinanceiroInfo,
  registrarPedidoFinanceiroRPC,
} from './financeApi';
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
  const wasDelivered = order.status === 'entregue';
  const willBeDelivered = nextStatus === 'entregue';

  try {
    // 0. If leaving 'entregue' or canceling a reconciled/fiado order, run compensating reversal RPC FIRST
    if ((wasDelivered && !willBeDelivered) || (willCancel && order.financeiro_conciliado)) {
      const estornoRes = await estornarPedidoFinanceiroRPC(
        order.id,
        willCancel
          ? 'Cancelamento de pedido'
          : `Mudança de status (${order.status} -> ${nextStatus})`
      );
      if (!estornoRes.ok) {
        return { ok: false, error: estornoRes.error };
      }
    } else if (willCancel && isFiado) {
      // Also guard pending Fiado orders against partial payments before canceling
      const { data: crRow, error: crErr } = await supabase
        .from('financeiro_contas_receber')
        .select('id, valor_total_pago')
        .eq('pedido_id', order.id)
        .maybeSingle();

      if (!crErr && crRow && Number((crRow as any).valor_total_pago) > 0) {
        return {
          ok: false,
          error: {
            message: 'Este pedido fiado já possui pagamentos abatidos.',
            details:
              'Não é possível cancelar diretamente sem preservar/estornar os recebimentos vinculados.',
          },
        };
      }
    }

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
                valor_produtos: Number(order.valor_produtos) || 0,
                taxa_entrega: Number(order.taxa_entrega) || 0,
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

    // 4. When transitioning to 'entregue', reconcile revenue/fiado via official RPC
    if (willBeDelivered) {
      const regRes = await registrarPedidoFinanceiroRPC(order.id);
      if (!regRes.ok) {
        // Revert order status to preserve consistency if financial RPC fails
        await supabase
          .from('pedidos')
          .update({ status: order.status })
          .eq('id', order.id);
        return { ok: false, error: regRes.error };
      }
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
    // 0. Block physical deletion if order is reconciled or has linked financial movements
    if (order.financeiro_conciliado) {
      return {
        ok: false,
        error: {
          message: 'Este pedido já foi conciliado no financeiro e não pode ser excluído.',
          details:
            'Para preservar o livro-razão e os saldos, altere o status para "Cancelado" para gerar um estorno compensatório.',
        },
      };
    }

    const finInfo = await fetchPedidoFinanceiroInfo(order.id);
    if (finInfo.ok && finInfo.data && finInfo.data.lancamentos.length > 0) {
      return {
        ok: false,
        error: {
          message:
            'Este pedido possui lançamentos financeiros vinculados e não pode ser excluído.',
          details:
            'Altere o status para "Cancelado" ou estorne os lançamentos vinculados antes de prosseguir.',
        },
      };
    }

    const { data: crRow, error: crErr } = await supabase
      .from('financeiro_contas_receber')
      .select('id, valor_total_pago')
      .eq('pedido_id', order.id)
      .maybeSingle();

    if (!crErr && crRow) {
      if (Number((crRow as any).valor_total_pago) > 0) {
        return {
          ok: false,
          error: {
            message: 'Este pedido fiado já possui pagamentos recebidos.',
            details:
              'Não é permitido excluir pedidos com recebimentos registrados na carteira.',
          },
        };
      }
      // Remove unallocated receivable row so FK ON DELETE RESTRICT does not block pending order deletion
      await supabase
        .from('financeiro_contas_receber')
        .delete()
        .eq('id', (crRow as any).id);
    }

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
