import { supabase } from './supabase';
import {
  extractLocalISODate,
  formatarDataBR,
  getHojeLocalISO,
  resolveRootProductSpec,
} from './format';
import { formatStatusTransitionChange, recordAuditLog } from './auditLog';
import {
  concluirPedidoNoFinanceiro,
  estornarPedidoNoFinanceiro,
  fetchPedidoFinanceiroInfo,
  syncOrderDeliveryDateInSupabase,
} from './financeApi';
import {
  DeliveryOwnerType,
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
  tipoEntregador?: DeliveryOwnerType;
  custoEntrega?: number;
  custoCategoria?: string;
  entregadorId?: string | null;
  dataEntrega?: string | null;
}

export interface OrderCancelTransitionOptions {
  motivoCancelamento?: string | null;
  canceladoPor?: string | null;
  canceladoEm?: string | null;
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
  completionOptions?: OrderCompletionTransitionOptions,
  cancelOptions?: OrderCancelTransitionOptions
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
    // CAMINHO A: TRANSIÇÃO PARA 'ENTREGUE' -> RPC concluir_pedido_entrega
    // ------------------------------------------------------------------------
    if (willBeDelivered) {
      // Se estava cancelado e está sendo reativado direto para entregue, valida estoque antes (a trigger do banco cuida da baixa)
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
      }

      const defaultMode: OrderCompletionMode = isFiado ? 'fiado' : 'total';

      const finRes = await concluirPedidoNoFinanceiro(
        {
          pedidoId: order.id,
          modoPagamento: completionOptions?.modoPagamento ?? defaultMode,
          formaPagamento: completionOptions?.formaPagamento ?? order.forma_pagamento,
          tipoEntregador: completionOptions?.tipoEntregador,
          custoEntrega: completionOptions?.custoEntrega ?? Number(order.custo_entrega) ?? 0,
          custoCategoria: completionOptions?.custoCategoria ?? 'MotoUber',
          entregadorId:
            completionOptions?.entregadorId !== undefined
              ? completionOptions.entregadorId
              : order.entregador_id || null,
          dataEntrega: completionOptions?.dataEntrega ?? null,
        },
        currentUser
      );

      if (!finRes.ok) {
        return { ok: false, error: finRes.error };
      }

      if (currentUser) {
        const chosenDate = extractLocalISODate(completionOptions?.dataEntrega);
        const prevDate = extractLocalISODate(order.data_entrega);
        const auditChanges = [formatStatusTransitionChange(order.status, 'entregue')];
        if (chosenDate && chosenDate !== prevDate) {
          auditChanges.push(`Data da entrega: ${formatarDataBR(chosenDate)}`);
        }
        const auditRes = await recordAuditLog({
          currentUser,
          entidade: 'pedido',
          registroId: order.id,
          registroReferencia: order.cliente_nome,
          changes: auditChanges,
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
    // CAMINHO B: DEMAIS TRANSIÇÕES (PENDENTE / EM_ROTA / PROXIMA / CANCELADO)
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

    // Validação prévia apenas ao reativar pedido cancelado (a devolução/baixa real é feita por trigger no banco)
    if (wasCanceled && !willCancel) {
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
                data_pagamento: extractLocalISODate(order.data_entrega) || getHojeLocalISO(),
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

    const cleanReason = willCancel
      ? String(cancelOptions?.motivoCancelamento || '').trim() || null
      : null;
    const cancelAuthor = willCancel
      ? String(
          cancelOptions?.canceladoPor ||
            (currentUser?.perfil === 'admin'
              ? 'Admin'
              : currentUser?.nome || 'Usuário')
        ).trim()
      : null;
    const cancelTimestamp = willCancel
      ? cancelOptions?.canceladoEm || new Date().toISOString()
      : null;

    const updatePayload: Record<string, any> = {
      status: nextStatus,
      ...(wasDelivered ? { entregue_em: null } : {}),
    };

    if (willCancel) {
      updatePayload.status_pagamento = 'cancelado';
      if (cleanReason) updatePayload.motivo_cancelamento = cleanReason;
      if (cancelAuthor) updatePayload.cancelado_por = cancelAuthor;
      if (cancelTimestamp) updatePayload.cancelado_em = cancelTimestamp;
    } else if (wasCanceled) {
      // Ao reabrir um pedido cancelado, restaura status_pagamento coerente
      if (order.status_pagamento === 'cancelado') {
        updatePayload.status_pagamento = isFiado ? 'fiado' : 'aguardando';
      }
      updatePayload.motivo_cancelamento = null;
      updatePayload.cancelado_por = null;
      updatePayload.cancelado_em = null;
    }

    let { error: statusErr } = await supabase
      .from('pedidos')
      .update(updatePayload)
      .eq('id', order.id);

    // Fallback seguro caso o constraint de status_pagamento ou colunas extras ainda não existam
    if (statusErr && (willCancel || wasCanceled)) {
      const errMsg = String(statusErr.message || '').toLowerCase();
      const missingCancelCol =
        errMsg.includes('motivo_cancelamento') ||
        errMsg.includes('cancelado_por') ||
        errMsg.includes('cancelado_em');
      const badPayStatus = errMsg.includes('status_pagamento');

      if (missingCancelCol || badPayStatus) {
        const retryPayload: Record<string, any> = { ...updatePayload };
        if (missingCancelCol) {
          delete retryPayload.motivo_cancelamento;
          delete retryPayload.cancelado_por;
          delete retryPayload.cancelado_em;
        }
        if (badPayStatus) {
          delete retryPayload.status_pagamento;
        }
        const retryRes = await supabase
          .from('pedidos')
          .update(retryPayload)
          .eq('id', order.id);
        statusErr = retryRes.error;
      }
    }

    if (statusErr) {
      return { ok: false, error: extractSupabaseError(statusErr) };
    }

    if (currentUser) {
      const auditChanges = [formatStatusTransitionChange(order.status, nextStatus)];
      if (willCancel && cleanReason) {
        auditChanges.push(`Motivo do cancelamento: ${cleanReason}`);
      }
      const auditRes = await recordAuditLog({
        currentUser,
        entidade: 'pedido',
        registroId: order.id,
        registroReferencia: order.cliente_nome,
        changes: auditChanges,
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

    // Estoque é devolvido automaticamente pela trigger do banco ao excluir pedido_itens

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

export async function executarCancelamentoOuExclusaoSegura(
  pedidoId: string,
  modo: 'cancelar' | 'excluir'
): Promise<{ ok: boolean; error?: SupabaseErrorState }> {
  try {
    const { error } = await supabase.rpc('excluir_ou_cancelar_pedido_seguro', {
      p_pedido_id: pedidoId,
      p_modo: modo,
    });

    if (error) {
      return {
        ok: false,
        error: extractSupabaseError(
          error,
          modo === 'cancelar'
            ? 'Erro ao cancelar venda finalizada'
            : 'Erro ao excluir pedido definitivamente'
        ),
      };
    }

    return { ok: true };
  } catch (err: any) {
    return {
      ok: false,
      error: extractSupabaseError(
        err,
        modo === 'cancelar'
          ? 'Erro ao cancelar venda finalizada'
          : 'Erro ao excluir pedido definitivamente'
      ),
    };
  }
}

export async function updateOrderDeliveryDate(
  order: Pedido,
  nextDateISO: string,
  currentUser?: UsuarioEquipe | null
): Promise<{ ok: boolean; dataEntrega?: string; error?: SupabaseErrorState }> {
  const cleanDate = extractLocalISODate(nextDateISO);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(cleanDate)) {
    return {
      ok: false,
      error: {
        message: 'Informe uma data de entrega válida.',
        details: null,
      },
    };
  }

  const res = await syncOrderDeliveryDateInSupabase({
    pedidoId: order.id,
    dataEntrega: cleanDate,
    clienteId: order.cliente_id,
    syncFinanceRecords: order.status === 'entregue',
  });

  if (!res.ok) {
    return { ok: false, error: res.error };
  }

  if (currentUser) {
    const oldDate = extractLocalISODate(order.data_entrega);
    if (oldDate !== cleanDate) {
      const oldLabel = oldDate ? formatarDataBR(oldDate) : 'Sem data definida';
      const newLabel = formatarDataBR(cleanDate);
      await recordAuditLog({
        currentUser,
        entidade: 'pedido',
        registroId: order.id,
        registroReferencia: order.cliente_nome,
        changes: [`Data da entrega: ${oldLabel} -> ${newLabel}`],
      });
    }
  }

  return { ok: true, dataEntrega: cleanDate };
}
