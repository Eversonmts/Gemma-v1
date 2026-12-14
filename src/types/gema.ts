export type OrderStatus = 'pendente' | 'em_rota' | 'entregue' | 'cancelado';
export type PaymentMethod = 'pix' | 'dinheiro' | 'cartao';
export type MovementType = 'entrada' | 'saida';
export type PeriodFilter = 'hoje' | 'semana' | 'mes';

export interface Cliente {
  id: string;
  created_at: string;
  nome: string;
  telefone: string | null;
  endereco: string | null;
  bairro: string | null;
  taxa_entrega_padrao: number;
  observacoes: string | null;
}

export interface Produto {
  id: string;
  created_at: string;
  nome: string;
  variacao: string | null;
  preco_custo: number;
  preco_venda: number;
  estoque_atual: number;
  ativo: boolean;
}

export interface PedidoItem {
  id: string;
  pedido_id: string;
  produto_id: string | null;
  produto_nome: string;
  quantidade: number;
  preco_unitario_venda: number;
  preco_unitario_custo: number;
}

export interface Pedido {
  id: string;
  created_at: string;
  cliente_id: string | null;
  cliente_nome: string;
  status: OrderStatus;
  forma_pagamento: PaymentMethod;
  valor_produtos: number;
  taxa_entrega: number;
  valor_total: number;
  lucro_estimado: number;
  data_entrega: string;
  observacoes: string | null;
  pedido_itens?: PedidoItem[];
  clientes?: Pick<Cliente, 'id' | 'nome' | 'telefone' | 'endereco' | 'bairro'> | null;
}

export interface MovimentacaoFinanceira {
  id: string;
  created_at: string;
  tipo: MovementType;
  categoria: string | null;
  descricao: string;
  valor: number;
  data_movimentacao: string;
}
