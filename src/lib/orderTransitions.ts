import { supabase } from './supabase';
import { resolveRootProductSpec, todayISO } from './format';
import { formatStatusTransitionChange, recordAuditLog } from './auditLog';
import {
  concluirPedidoNoFinanceiro,
  estornarPedidoNoFinanceiro,
  fetchPedidoFinanceiroInfo,
} from './financeApi';
import {
  OrderCompletionMode,
  OrderStatus,
  PaymentMethod,
  Pedido,
  PedidoItem,
  Produto,
  UsuarioEquipe,
} from '../types/gema';
import { extractSupabaseError, SupabaseErrorState } from '../components/SupabaseErrorAlert';

export interface OrderCompletionTransitionOptions {
  modoPagamento?: OrderCompletionMode;
  formaPagamento?: PaymentMethod;
  custoEntrega?: number;
  custoCategoria?: string;
}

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
  currentUser?: UsuarioEquipe | null,
  completionOptions?: OrderCompletionTransitionOptions
): Promise<{
  ok: boolean;
  alreadyReconciled?: boolean;
  error?: SupabaseErrorState;
}> {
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
    // ------------------------------------------------------------------------
    // CAMINHO A: TRANSIÇÃO PARA 'ENTREGUE' -> INTEGRAÇÃO COM FINANCEIRO_EXTRATO
    // ------------------------------------------------------------------------
    if (willBeDelivered) {
      const deductedRoots: Array<{ rootId: string; previousStock: number }> = [];

      // Se estava cancelado e está sendo reativado direto para entregue, baixa estoque antes
      if (wasCanceled) {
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
          const currentStock = Number(root.estoque_atual) || 0;
          const nextStock = Math.max(0, currentStock - units);
          const { error: stockErr } = await supabase
            .from('produtos')
            .update({ estoque_atual: nextStock })
            .eq('id', rootId);

          if (stockErr) {
            return { ok: false, error: extractSupabaseError(stockErr) };
          }
          deductedRoots.push({ rootId, previousStock: currentStock });
        }
      }

      const defaultMode: OrderCompletionMode = isFiado ? 'fiado' : 'total';

      const finRes = await concluirPedidoNoFinanceiro(
        {
          pedidoId: order.id,
          modoPagamento: completionOptions?.modoPagamento ?? defaultMode,
          formaPagamento: completionOptions?.formaPagamento ?? order.forma_pagamento,
          custoEntrega: completionOptions?.custoEntrega ?? 0,
          custoCategoria: completionOptions?.custoCategoria ?? 'Uber / Frete',
        },
        currentUser
      );

      if (!finRes.ok) {
        // Restaura estoque caso tenha sido baixado na reativação antes da conclusão falhar
        for (const reverted of deductedRoots) {
          await supabase
            .from('produtos')
            .update({ estoque_atual: reverted.previousStock })
            .eq('id', reverted.rootId);
        }
        return { ok: false, error: finRes.error };
      }

      if (currentUser) {
        const auditRes = await recordAuditLog({
          currentUser,
          entidade: 'pedido',
          registroId: order.id,
          registroReferencia: order.cliente_nome,
          changes: [formatStatusTransitionChange(order.status, 'entregue')],
        });
        if (!auditRes.ok && auditRes.error) {
          return { ok: false, error: auditRes.error };
        }
      }

      return {
        ok: true,
        alreadyReconciled: Boolean(finRes.data?.already_reconciled),
      };
    }

    // ------------------------------------------------------------------------
    // CAMINHO B: DEMAIS TRANSIÇÕES (PENDENTE / EM_ROTA / CANCELADO)
    // Nunca geram receita em caixa e estornam lançamentos ao sair de entregue/cancelar
    // ------------------------------------------------------------------------
    if (wasDelivered || willCancel) {
      const estornoRes = await estornarPedidoNoFinanceiro(
        order.id,
        willCancel
          ? 'Cancelamento de pedido'
          : `Mudança de status (${order.status} -> ${nextStatus})`,
        currentUser
      );
      if (!estornoRes.ok) {
        return { ok: false, error: estornoRes.error };
      }
    }

    // Ajuste de estoque ao cancelar ou reativar pedido cancelado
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

    // Sincronização de dívida pendente para pedidos fiado ao cancelar ou reativar (sem gerar caixa)
    if (isFiado && order.cliente_id) {
      const orderTotal = Number(order.valor_total) || 0;

      if (!wasCanceled && willCancel) {
        const [cliRes, existingLedRes] = await Promise.all([
          supabase
            .from('clientes')
            .select('*')
            .eq('id', order.cliente_id)
            .limit(1)
            .maybeSingle(),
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
      } else if (wasCanceled && !willCancel) {
        const [cliRes, existingLedRes] = await Promise.all([
          supabase
            .from('clientes')
            .select('*')
            .eq('id', order.cliente_id)
            .limit(1)
            .maybeSingle(),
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
        if (!alreadyRecorded) {
          const { error: ledInsertErr } = await supabase
            .from('revenda_pagamentos')
            .insert([
              {
                cliente_id: order.cliente_id,
                pedido_id: order.id,
                tipo_lancamento: 'entrega_fiado',
                valor: orderTotal,
                data_pagamento: order.data_entrega || todayISO(),
                observacoes: `Pedido #${order.id.slice(0, 8)} reativado em fiado`,
              },
            ]);

          if (ledInsertErr) {
            return { ok: false, error: extractSupabaseError(ledInsertErr) };
          }

          const currentDebt = Number(cliRes.data?.saldo_devedor) || 0;
          const nextDebt = Number((currentDebt + orderTotal).toFixed(2));
          const { error: cliUpdateErr } = await supabase
            .from('clientes')
            .update({ saldo_devedor: nextDebt })
            .eq('id', order.cliente_id);

          if (cliUpdateErr) {
            return { ok: false, error: extractSupabaseError(cliUpdateErr) };
          }
        }
      }
    }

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
    const finInfo = await fetchPedidoFinanceiroInfo(order.id);
    if (finInfo.ok && finInfo.data && finInfo.data.lancamentos.length > 0) {
      return {
        ok: false,
        error: {
          message:
            'Este pedido possui lançamentos financeiros vinculados e não pode ser excluído.',
          details:
            'Altere o status para "Cancelado" para registrar o estorno compensatório preservando o histórico.',
        },
      };
    }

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

    if (isFiado && order.cliente_id) {
      const [cliRes, existingLedRes] = await Promise.all([
        supabase
          .from('clientes')
          .select('*')
          .eq('id', order.cliente_id)
          .limit(1)
          .maybeSingle(),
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

    const { error: delItemsErr } = await supabase
      .from('pedido_itens')
      .delete()
      .eq('pedido_id', order.id);

    if (delItemsErr) {
      return { ok: false, error: extractSupabaseError(delItemsErr) };
    }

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
