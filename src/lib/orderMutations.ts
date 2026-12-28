import { supabase } from './supabase';
import {
  extractLocalISODate,
  formatBRL,
  formatFullAddressForMaps,
  getHojeLocalISO,
  resolveRootProductSpec,
} from './format';
import { recordAuditLog } from './auditLog';
import { lancarMovimentacaoManual } from './financeApi';
import { abaterEstoqueVariacao } from './variacoesApi';
import { criarContratoCrediario } from './crediarioApi';
import { getActiveEmpresaId } from './empresaTenant';
import {
  Cliente,
  CreatedOrderSummary,
  PaymentMethod,
  PaymentStatus,
  Produto,
  UsuarioEquipe,
} from '../types/gema';
import { extractSupabaseError, SupabaseErrorState } from '../components/SupabaseErrorAlert';

export interface CreateOrderCartItem {
  produtoId: string | null;
  produtoNome: string;
  quantidade: number;
  precoUnitario: number;
  precoCusto: number;
  variacaoId?: string | null;
  codigoSku?: string | null;
}

export interface CreateOrderCrediarioConfig {
  qtdParcelas: number;
  diaVencimento: number;
  motivoOverrideLimite?: string | null;
  aprovadoPor?: string | null;
  empresaId?: string | null;
}

export interface CreateOrderInput {
  client: Cliente | null;
  avulsoNome?: string;
  cartItems: CreateOrderCartItem[];
  taxaEntrega: number;
  custoEntregaReal?: number;
  custoEntregaCategoria?: string;
  custoIdempotencyKey?: string;
  formaPagamento: PaymentMethod;
  statusPagamento: PaymentStatus;
  dataEntrega?: string | null;
  entregadorId?: string | null;
  entregadorNome?: string | null;
  observacoes?: string;
  currentUser?: UsuarioEquipe | null;
  crediario?: CreateOrderCrediarioConfig | null;
}

export const PAYMENT_METHOD_DISPLAY: Record<string, string> = {
  pix: 'PIX',
  dinheiro: 'Dinheiro',
  cartao: 'Cartão',
  fiado: 'Fiado',
  crediario: 'Crediário Próprio',
  nao_informado: 'Pgto a definir',
  '': 'Pgto a definir',
};

export async function createOrderWithInventoryAndFiado(
  input: CreateOrderInput
): Promise<{
  ok: boolean;
  summary?: CreatedOrderSummary;
  financeWarning?: string;
  error?: SupabaseErrorState;
}> {
  const {
    client,
    avulsoNome,
    cartItems,
    taxaEntrega,
    custoEntregaReal = 0,
    custoEntregaCategoria = 'Uber / Frete',
    custoIdempotencyKey,
    formaPagamento,
    statusPagamento,
    dataEntrega,
    entregadorId,
    entregadorNome,
    observacoes,
    currentUser,
  } = input;

  const clienteId = client ? client.id : null;
  const clienteNome = client ? client.nome : (avulsoNome || '').trim();

  if (!clienteNome) {
    return {
      ok: false,
      error: { message: 'Informe o cliente do pedido.', details: null },
    };
  }
  if (cartItems.length === 0) {
    return {
      ok: false,
      error: { message: 'Adicione pelo menos um produto ao pedido.', details: null },
    };
  }

  const isCrediario = formaPagamento === 'crediario' || statusPagamento === 'crediario';
  const effectivePayStatus: PaymentStatus =
    isCrediario
      ? 'crediario'
      : formaPagamento === 'fiado' || statusPagamento === 'fiado'
      ? 'fiado'
      : 'pago';

  if (effectivePayStatus === 'fiado' && client?.tipo_cliente !== 'revenda') {
    return {
      ok: false,
      error: {
        message: 'Pagamento em Fiado é exclusivo para clientes Revenda.',
        details: null,
      },
    };
  }
  if (effectivePayStatus === 'crediario' && !clienteId) {
    return {
      ok: false,
      error: {
        message: 'Selecione um cliente cadastrado para vender no Crediário Próprio.',
        details: null,
      },
    };
  }

  try {
    // 1. Fetch latest products to validate Root Product stock accurately
    const { data: latestProdsData, error: latestProdsErr } = await supabase
      .from('produtos')
      .select('*');

    if (latestProdsErr) {
      return { ok: false, error: extractSupabaseError(latestProdsErr) };
    }

    const latestProducts = (latestProdsData || []) as Produto[];
    const newRootUnits = new Map<string, { root: Produto; units: number }>();

    for (const line of cartItems) {
      if (!line.produtoId || line.variacaoId) continue;
      const freshProd = latestProducts.find((p) => p.id === line.produtoId);
      const spec = resolveRootProductSpec(freshProd, latestProducts);
      if (!spec) {
        return {
          ok: false,
          error: {
            message: `Produto raiz não encontrado para "${line.produtoNome}".`,
            details: 'Verifique o vínculo do kit no módulo de Produtos.',
          },
        };
      }
      const needed = line.quantidade * spec.multiplier;
      const existing = newRootUnits.get(spec.rootId);
      newRootUnits.set(spec.rootId, {
        root: spec.rootProduct,
        units: (existing?.units || 0) + needed,
      });
    }

    for (const [, { root, units }] of newRootUnits.entries()) {
      const available = Math.max(0, Number(root.estoque_atual) || 0);
      if (units > available) {
        return {
          ok: false,
          error: {
            message: `Estoque insuficiente para "${root.nome}".`,
            details: `Solicitado: ${units} un · Disponível: ${available} un`,
          },
        };
      }
    }

    const resolveItemCost = (line: CreateOrderCartItem): number => {
      if (Number(line.precoCusto) > 0) return Number(line.precoCusto);
      if (!line.produtoId) return 0;
      const freshProd = latestProducts.find((p) => p.id === line.produtoId);
      if (!freshProd) return 0;
      const explicitCost = Number(freshProd.preco_custo) || 0;
      if (explicitCost > 0) return explicitCost;
      const spec = resolveRootProductSpec(freshProd, latestProducts);
      if (spec && freshProd.tipo_produto === 'kit') {
        return (Number(spec.rootProduct.preco_custo) || 0) * spec.multiplier;
      }
      return 0;
    };

    const resolvedItems = cartItems.map((line) => ({
      ...line,
      resolvedCost: resolveItemCost(line),
    }));

    const valorProdutos = Number(
      resolvedItems
        .reduce((sum, line) => sum + line.precoUnitario * line.quantidade, 0)
        .toFixed(2)
    );
    const custoTotalProdutos = Number(
      resolvedItems
        .reduce((sum, line) => sum + line.resolvedCost * line.quantidade, 0)
        .toFixed(2)
    );
    const lucroEstimado = Number(
      resolvedItems
        .reduce(
          (sum, line) => sum + (line.precoUnitario - line.resolvedCost) * line.quantidade,
          0
        )
        .toFixed(2)
    );
    const delivery = Math.max(0, Number(taxaEntrega) || 0);
    const valorTotal = Number((valorProdutos + delivery).toFixed(2));
    const scheduledDate = dataEntrega && dataEntrega.trim()
      ? extractLocalISODate(dataEntrega) || null
      : null;
    const ledgerDate = scheduledDate || getHojeLocalISO();

    // 2. Insert pedido and get ID
    const activeEmpresaId = input.crediario?.empresaId || getActiveEmpresaId();
    const { data: orderData, error: orderErr } = await supabase
      .from('pedidos')
      .insert([
        {
          ...(activeEmpresaId ? { empresa_id: activeEmpresaId } : {}),
          cliente_id: clienteId,
          cliente_nome: clienteNome,
          vendedor_id: currentUser?.id || null,
          vendedor_nome: currentUser?.nome || null,
          entregador_id: entregadorId || null,
          status: 'pendente',
          forma_pagamento: formaPagamento || 'nao_informado',
          status_pagamento: effectivePayStatus,
          valor_produtos: valorProdutos,
          taxa_entrega: delivery,
          valor_total: valorTotal,
          custo_total_produtos: custoTotalProdutos,
          lucro_estimado: lucroEstimado,
          data_entrega: scheduledDate,
          observacoes: observacoes?.trim() || null,
        },
      ])
      .select()
      .single();

    if (orderErr) {
      return { ok: false, error: extractSupabaseError(orderErr) };
    }
    if (!orderData?.id) {
      return {
        ok: false,
        error: {
          message: 'Pedido criado sem identificador retornado pelo banco.',
          details: null,
        },
      };
    }

    // 3. Insert pedido_itens
    const itemsPayload: Array<Record<string, any>> = resolvedItems.map((line) => ({
      pedido_id: orderData.id,
      produto_id: line.produtoId,
      produto_nome: line.produtoNome,
      quantidade: line.quantidade,
      preco_unitario_venda: line.precoUnitario,
      preco_unitario_custo: line.resolvedCost,
      ...(line.variacaoId ? { variacao_id: line.variacaoId } : {}),
      ...(line.codigoSku ? { codigo_sku: line.codigoSku } : {}),
    }));

    let { error: itemsErr } = await supabase.from('pedido_itens').insert(itemsPayload);
    if (
      itemsErr &&
      (String(itemsErr.code) === '42703' ||
        String(itemsErr.code) === 'PGRST204' ||
        String(itemsErr.message || '').toLowerCase().includes('variacao_id') ||
        String(itemsErr.message || '').toLowerCase().includes('codigo_sku'))
    ) {
      const cleaned = itemsPayload.map((row) => {
        const copy = { ...row };
        delete copy.variacao_id;
        delete copy.codigo_sku;
        return copy;
      });
      const retryItems = await supabase.from('pedido_itens').insert(cleaned);
      itemsErr = retryItems.error;
    }
    if (itemsErr) {
      return { ok: false, error: extractSupabaseError(itemsErr) };
    }

    // 3b. Abate estoque de variações (produto_variacoes) quando houver SKU/variação no item
    for (const line of resolvedItems) {
      if (line.variacaoId) {
        await abaterEstoqueVariacao(line.variacaoId, line.quantidade);
      }
    }

    // Estoque de produtos simples/kit é abatido automaticamente por trigger no banco ao inserir em pedido_itens

    // 4. If Fiado for reseller, record ledger entry and increment saldo_devedor
    if (effectivePayStatus === 'fiado' && clienteId) {
      const { data: cliFresh, error: cliFetchErr } = await supabase
        .from('clientes')
        .select('*')
        .eq('id', clienteId)
        .limit(1)
        .maybeSingle();

      if (cliFetchErr) {
        return { ok: false, error: extractSupabaseError(cliFetchErr) };
      }

      const { error: ledErr } = await supabase.from('revenda_pagamentos').insert([
        {
          cliente_id: clienteId,
          pedido_id: orderData.id,
          tipo_lancamento: 'entrega_fiado',
          valor: valorTotal,
          data_pagamento: ledgerDate,
          observacoes: `Pedido #${orderData.id.slice(0, 8)} em fiado`,
        },
      ]);

      if (ledErr) {
        return { ok: false, error: extractSupabaseError(ledErr) };
      }

      const currentDebt = Number(cliFresh?.saldo_devedor) || 0;
      const nextDebt = Number((currentDebt + valorTotal).toFixed(2));
      const { error: cliUpdErr } = await supabase
        .from('clientes')
        .update({ saldo_devedor: nextDebt })
        .eq('id', clienteId);

      if (cliUpdErr) {
        return { ok: false, error: extractSupabaseError(cliUpdErr) };
      }
    }

    // 4b. If Crediário Próprio, create new contract + installments (NEVER overwrite existing contracts)
    let financeWarning: string | undefined;
    if (effectivePayStatus === 'crediario' && clienteId) {
      const credRes = await criarContratoCrediario({
        empresaId: input.crediario?.empresaId || null,
        clienteId,
        pedidoId: orderData.id,
        valorTotal,
        qtdParcelas: input.crediario?.qtdParcelas || 1,
        diaVencimento: input.crediario?.diaVencimento || client?.dia_vencimento_crediario || 10,
        observacoes: observacoes?.trim() || null,
        motivoOverrideLimite: input.crediario?.motivoOverrideLimite || null,
        aprovadoPor: input.crediario?.aprovadoPor || null,
        baseDateISO: getHojeLocalISO(),
      });
      if (!credRes.ok) {
        financeWarning =
          extractSupabaseError(
            credRes.error,
            'Pedido salvo, mas não foi possível gerar o contrato de Crediário.'
          ).message;
      }
    }

    // 6. Optional direct delivery cost (Admin / permitted financial operator only)
    const numericDeliveryCost = Number((Number(custoEntregaReal) || 0).toFixed(2));
    const canOperateFinance =
      currentUser?.perfil === 'admin' ||
      (Boolean(currentUser?.lancar_despesas) &&
        currentUser?.perfil !== 'vendedor' &&
        currentUser?.perfil !== 'entregador');

    if (numericDeliveryCost > 0 && canOperateFinance) {
      const costRes = await lancarMovimentacaoManual(
        {
          tipo: 'saida',
          conta: 'entregas',
          categoria: custoEntregaCategoria || 'Uber / Frete',
          descricao: `Custo entrega Pedido #${orderData.id.slice(0, 8)} - ${clienteNome}`,
          valor: numericDeliveryCost,
          data: ledgerDate,
          pedidoId: orderData.id,
        },
        currentUser
      );

      if (!costRes.ok) {
        financeWarning =
          costRes.error?.message ||
          'Pedido salvo, mas não foi possível registrar o custo da entrega no financeiro.';
      }
    }

    const itensDetalhesAudit = resolvedItems
      .map(
        (l) =>
          `${l.quantidade}x ${l.produtoNome} (${formatBRL(l.precoUnitario)})`
      )
      .join(', ');

    const auditChanges = [
      'Novo pedido criado (Status: Pendente)',
      `Itens: ${itensDetalhesAudit}`,
      `Valor Total: ${formatBRL(valorTotal)}`,
      ...(scheduledDate ? [`Agendado para: ${scheduledDate}`] : []),
      ...(entregadorNome ? [`Entregador: ${entregadorNome}`] : []),
    ];

    const auditRes = await recordAuditLog({
      currentUser,
      entidade: 'pedido',
      registroId: orderData.id,
      registroReferencia: clienteNome,
      changes: auditChanges,
    });

    if (!auditRes.ok && auditRes.error && !financeWarning) {
      financeWarning =
        auditRes.error.message ||
        'Pedido salvo, mas não foi possível registrar a criação no histórico de auditoria.';
    }

    const itensLista = cartItems
      .map((l) => `${l.quantidade}x ${l.produtoNome}`)
      .join(', ');
    const enderecoCompleto = client ? formatFullAddressForMaps(client) : '';

    return {
      ok: true,
      financeWarning,
      summary: {
        orderId: orderData.id,
        clienteNome,
        telefone: client?.telefone || null,
        itensLista,
        enderecoCompleto,
        taxaEntrega: delivery,
        valorTotal,
        formaPagamentoLabel:
          effectivePayStatus === 'crediario'
            ? `Crediário Próprio (${input.crediario?.qtdParcelas || 1}x)`
            : effectivePayStatus === 'fiado'
            ? 'Fiado (Revenda)'
            : PAYMENT_METHOD_DISPLAY[formaPagamento || 'nao_informado'] || 'Pgto a definir',
        dataEntrega: scheduledDate,
        observacoes: observacoes?.trim() || null,
      },
    };
  } catch (err: any) {
    return {
      ok: false,
      error: extractSupabaseError(err, 'Erro ao salvar pedido'),
    };
  }
}
