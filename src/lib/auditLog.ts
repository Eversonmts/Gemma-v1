import { supabase } from './supabase';
import { extractLocalISODate, formatarDataBR, formatBRL } from './format';
import {
  AuditEntity,
  Cliente,
  OrderStatus,
  PaymentMethod,
  PaymentStatus,
  Pedido,
  PedidoItem,
  UsuarioEquipe,
} from '../types/gema';
import { extractSupabaseError, SupabaseErrorState } from '../components/SupabaseErrorAlert';

const PAYMENT_LABEL: Record<string, string> = {
  pix: 'PIX',
  dinheiro: 'Dinheiro',
  cartao: 'Cartão',
  fiado: 'Fiado',
  nao_informado: 'Pgto a definir',
  '': 'Pgto a definir',
};

const STATUS_LABEL: Record<OrderStatus, string> = {
  em_analise: 'Em Análise',
  analise: 'Em Análise',
  pendente: 'Pendente',
  em_rota: 'Em Rota',
  proxima: 'Próxima Entrega',
  remarcar: 'Remarcar',
  entregue: 'Entregue',
  cancelado: 'Cancelado',
};

function cleanText(val: string | null | undefined): string {
  const s = (val || '').trim();
  return s || '(vazio)';
}

function moneyChanged(a: number | null | undefined, b: number | null | undefined): boolean {
  return Math.abs((Number(a) || 0) - (Number(b) || 0)) > 0.009;
}

export function diffClientChanges(
  oldClient: Cliente,
  nextValues: {
    nome: string;
    telefone: string | null;
    endereco: string | null;
    numero?: string | null;
    cidade?: string | null;
    bairro: string | null;
    taxa_entrega_padrao: number;
    tipo_cliente: 'final' | 'revenda';
    preco_padrao_revenda: number | null;
    observacoes: string | null;
  }
): string[] {
  const changes: string[] = [];

  if (cleanText(oldClient.nome) !== cleanText(nextValues.nome)) {
    changes.push(`Nome: ${cleanText(oldClient.nome)} -> ${cleanText(nextValues.nome)}`);
  }
  if (cleanText(oldClient.telefone) !== cleanText(nextValues.telefone)) {
    changes.push(
      `Telefone: ${cleanText(oldClient.telefone)} -> ${cleanText(nextValues.telefone)}`
    );
  }
  if (cleanText(oldClient.endereco) !== cleanText(nextValues.endereco)) {
    changes.push(
      `Endereço: ${cleanText(oldClient.endereco)} -> ${cleanText(nextValues.endereco)}`
    );
  }
  if (
    nextValues.numero !== undefined &&
    cleanText(oldClient.numero) !== cleanText(nextValues.numero)
  ) {
    changes.push(
      `Número: ${cleanText(oldClient.numero)} -> ${cleanText(nextValues.numero)}`
    );
  }
  if (
    nextValues.cidade !== undefined &&
    cleanText(oldClient.cidade) !== cleanText(nextValues.cidade)
  ) {
    changes.push(
      `Cidade: ${cleanText(oldClient.cidade)} -> ${cleanText(nextValues.cidade)}`
    );
  }
  if (cleanText(oldClient.bairro) !== cleanText(nextValues.bairro)) {
    changes.push(`Bairro: ${cleanText(oldClient.bairro)} -> ${cleanText(nextValues.bairro)}`);
  }

  const oldType = oldClient.tipo_cliente === 'revenda' ? 'Revenda' : 'Final';
  const nextType = nextValues.tipo_cliente === 'revenda' ? 'Revenda' : 'Final';
  if (oldType !== nextType) {
    changes.push(`Tipo: ${oldType} -> ${nextType}`);
  }

  if (moneyChanged(oldClient.taxa_entrega_padrao, nextValues.taxa_entrega_padrao)) {
    changes.push(
      `Taxa Entrega: ${formatBRL(oldClient.taxa_entrega_padrao)} -> ${formatBRL(nextValues.taxa_entrega_padrao)}`
    );
  }

  if (
    (oldClient.tipo_cliente === 'revenda' || nextValues.tipo_cliente === 'revenda') &&
    moneyChanged(oldClient.preco_padrao_revenda, nextValues.preco_padrao_revenda)
  ) {
    changes.push(
      `Preço Revenda: ${formatBRL(oldClient.preco_padrao_revenda)} -> ${formatBRL(nextValues.preco_padrao_revenda)}`
    );
  }

  if (cleanText(oldClient.observacoes) !== cleanText(nextValues.observacoes)) {
    changes.push(
      `Observações: ${cleanText(oldClient.observacoes)} -> ${cleanText(nextValues.observacoes)}`
    );
  }

  return changes;
}

function summarizeOrderItems(
  items: Array<{ produto_nome: string; quantidade: number; preco_unitario_venda: number }>
): string {
  if (items.length === 0) return '(sem itens)';
  return [...items]
    .sort((a, b) => a.produto_nome.localeCompare(b.produto_nome))
    .map(
      (it) =>
        `${Number(it.quantidade) || 0}x ${it.produto_nome} (${formatBRL(it.preco_unitario_venda)})`
    )
    .join(', ');
}

export function diffOrderChanges(
  oldOrder: Pedido,
  oldItems: PedidoItem[],
  nextValues: {
    cliente_nome: string;
    forma_pagamento: PaymentMethod;
    status_pagamento: PaymentStatus;
    taxa_entrega: number;
    valor_total: number;
    data_entrega: string | null;
    observacoes: string | null;
    entregador_id?: string | null;
    entregador_nome_old?: string | null;
    entregador_nome_new?: string | null;
    items: Array<{ produtoNome: string; quantidade: number; precoUnitario: number }>;
  }
): string[] {
  const changes: string[] = [];

  if (cleanText(oldOrder.cliente_nome) !== cleanText(nextValues.cliente_nome)) {
    changes.push(
      `Cliente: ${cleanText(oldOrder.cliente_nome)} -> ${cleanText(nextValues.cliente_nome)}`
    );
  }

  const oldItemsSummary = summarizeOrderItems(
    oldItems.map((it) => ({
      produto_nome: it.produto_nome,
      quantidade: Number(it.quantidade) || 0,
      preco_unitario_venda: Number(it.preco_unitario_venda) || 0,
    }))
  );
  const newItemsSummary = summarizeOrderItems(
    nextValues.items.map((it) => ({
      produto_nome: it.produtoNome,
      quantidade: Number(it.quantidade) || 0,
      preco_unitario_venda: Number(it.precoUnitario) || 0,
    }))
  );
  if (oldItemsSummary !== newItemsSummary) {
    changes.push(`Itens: ${oldItemsSummary} -> ${newItemsSummary}`);
  }

  const oldPay = PAYMENT_LABEL[oldOrder.forma_pagamento] || oldOrder.forma_pagamento;
  const newPay = PAYMENT_LABEL[nextValues.forma_pagamento] || nextValues.forma_pagamento;
  if (oldPay !== newPay) {
    changes.push(`Pagamento: ${oldPay} -> ${newPay}`);
  }

  const oldPayStatus =
    oldOrder.status_pagamento === 'fiado' || oldOrder.forma_pagamento === 'fiado'
      ? 'Fiado'
      : 'Pago';
  const newPayStatus = nextValues.status_pagamento === 'fiado' ? 'Fiado' : 'Pago';
  if (oldPayStatus !== newPayStatus) {
    changes.push(`Status Pagamento: ${oldPayStatus} -> ${newPayStatus}`);
  }

  if (moneyChanged(oldOrder.taxa_entrega, nextValues.taxa_entrega)) {
    changes.push(
      `Taxa Entrega: ${formatBRL(oldOrder.taxa_entrega)} -> ${formatBRL(nextValues.taxa_entrega)}`
    );
  }

  if (moneyChanged(oldOrder.valor_total, nextValues.valor_total)) {
    changes.push(
      `Valor Total: ${formatBRL(oldOrder.valor_total)} -> ${formatBRL(nextValues.valor_total)}`
    );
  }

  const oldDate = extractLocalISODate(oldOrder.data_entrega);
  const newDate = extractLocalISODate(nextValues.data_entrega);
  if (oldDate !== newDate) {
    const oldLabel = oldDate ? formatarDataBR(oldDate) : 'Fila imediata';
    const newLabel = newDate ? formatarDataBR(newDate) : 'Fila imediata';
    changes.push(`Data da entrega: ${oldLabel} -> ${newLabel}`);
  }

  if (
    nextValues.entregador_id !== undefined &&
    (oldOrder.entregador_id || null) !== (nextValues.entregador_id || null)
  ) {
    const oldDriver = nextValues.entregador_nome_old?.trim() || 'Todos / Não atribuído';
    const newDriver = nextValues.entregador_nome_new?.trim() || 'Todos / Não atribuído';
    changes.push(`Entregador: ${oldDriver} -> ${newDriver}`);
  }

  if (cleanText(oldOrder.observacoes) !== cleanText(nextValues.observacoes)) {
    changes.push(
      `Observações: ${cleanText(oldOrder.observacoes)} -> ${cleanText(nextValues.observacoes)}`
    );
  }

  return changes;
}

export function formatStatusTransitionChange(
  oldStatus: OrderStatus,
  nextStatus: OrderStatus
): string {
  return `Status: ${STATUS_LABEL[oldStatus] || oldStatus} -> ${STATUS_LABEL[nextStatus] || nextStatus}`;
}

export async function recordAuditLog(params: {
  currentUser?: UsuarioEquipe | null;
  entidade: AuditEntity;
  registroId: string;
  registroReferencia: string;
  changes: string[];
}): Promise<{ ok: boolean; error?: SupabaseErrorState }> {
  if (params.changes.length === 0) {
    return { ok: true };
  }

  const { error } = await supabase.from('historico_auditoria').insert([
    {
      usuario_id: params.currentUser?.id || null,
      usuario_nome: params.currentUser?.nome || 'Sistema',
      entidade: params.entidade,
      registro_id: params.registroId,
      registro_referencia: params.registroReferencia,
      detalhes_alteracao: params.changes.join(' | '),
    },
  ]);

  if (error) {
    return { ok: false, error: extractSupabaseError(error) };
  }

  return { ok: true };
}
