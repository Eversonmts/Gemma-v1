export type OrderStatus = 'pendente' | 'em_rota' | 'entregue' | 'cancelado';
export type PaymentMethod = 'pix' | 'dinheiro' | 'cartao' | 'fiado';
export type PaymentStatus = 'pago' | 'fiado';
export type ClientType = 'final' | 'revenda';
export type ProductType = 'raiz' | 'kit';
export type ResellerLedgerType = 'entrega_fiado' | 'pagamento';
export type MovementType = 'entrada' | 'saida';
export type PeriodFilter = 'hoje' | 'semana' | 'mes';
export type HistoryPeriodFilter = 'hoje' | 'semana' | 'mes' | 'personalizado';
export type HistoryStatusFilter = 'todos' | 'entregue' | 'cancelado' | 'fiado';
export type TeamRole = 'admin' | 'vendedor' | 'entregador';

export type EquipePermission =
  | 'ver_dashboard'
  | 'ver_financeiro'
  | 'lancar_despesas'
  | 'ver_todos_clientes'
  | 'cadastrar_clientes'
  | 'editar_clientes'
  | 'excluir_clientes'
  | 'gerenciar_fiado_revenda'
  | 'criar_pedidos'
  | 'editar_pedidos'
  | 'excluir_pedidos'
  | 'mudar_status_entrega'
  | 'ver_historico_geral'
  | 'ver_produtos'
  | 'editar_produtos_estoque';

export interface UsuarioEquipe {
  id: string;
  created_at: string;
  auth_user_id?: string | null;
  nome: string;
  email: string;
  perfil: TeamRole;
  ativo: boolean;
  // Dashboard & Financeiro
  ver_dashboard: boolean;
  ver_financeiro: boolean;
  lancar_despesas: boolean;
  // Clientes & Fiado
  ver_todos_clientes: boolean;
  cadastrar_clientes: boolean;
  editar_clientes: boolean;
  excluir_clientes: boolean;
  gerenciar_fiado_revenda: boolean;
  // Pedidos & Entregas
  criar_pedidos: boolean;
  editar_pedidos: boolean;
  excluir_pedidos: boolean;
  mudar_status_entrega: boolean;
  ver_historico_geral: boolean;
  // Produtos & Estoque
  ver_produtos: boolean;
  editar_produtos_estoque: boolean;
}

export interface Cliente {
  id: string;
  created_at: string;
  nome: string;
  telefone: string | null;
  endereco: string | null;
  bairro: string | null;
  taxa_entrega_padrao: number;
  observacoes: string | null;
  tipo_cliente?: ClientType | null;
  preco_padrao_revenda?: number | null;
  saldo_devedor?: number | null;
  data_ultima_entrega?: string | null;
  vendedor_id?: string | null;
  vendedor_nome?: string | null;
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
  tipo_produto?: ProductType | null;
  produto_raiz_id?: string | null;
  quantidade_por_kit?: number | null;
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
  status_pagamento?: PaymentStatus | null;
  valor_produtos: number;
  taxa_entrega: number;
  valor_total: number;
  lucro_estimado: number;
  data_entrega: string;
  observacoes: string | null;
  vendedor_id?: string | null;
  vendedor_nome?: string | null;
  pedido_itens?: PedidoItem[];
  clientes?: Pick<
    Cliente,
    'id' | 'nome' | 'telefone' | 'endereco' | 'bairro' | 'tipo_cliente' | 'preco_padrao_revenda'
  > | null;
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

export interface RevendaPagamento {
  id: string;
  created_at: string;
  cliente_id: string;
  pedido_id?: string | null;
  tipo_lancamento: ResellerLedgerType;
  valor: number;
  descricao?: string | null;
  observacoes?: string | null;
  data_pagamento?: string | null;
}

export interface CreatedOrderSummary {
  orderId: string;
  clienteNome: string;
  telefone: string | null;
  itensLista: string;
  enderecoCompleto: string;
  valorTotal: number;
  formaPagamentoLabel: string;
  dataEntrega: string;
}

export type AuditEntity = 'pedido' | 'cliente';

export interface HistoricoAuditoria {
  id: string;
  created_at: string;
  usuario_id: string | null;
  usuario_nome: string;
  entidade: AuditEntity;
  registro_id: string;
  registro_referencia: string;
  detalhes_alteracao: string;
}
