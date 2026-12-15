export type OrderStatus = 'pendente' | 'em_rota' | 'entregue' | 'cancelado';
export type PaymentMethod = 'pix' | 'dinheiro' | 'cartao' | 'fiado';
export type PaymentStatus = 'pago' | 'fiado';
export type ClientType = 'final' | 'revenda';
export type ProductType = 'raiz' | 'kit';
export type ResellerLedgerType = 'entrega_fiado' | 'pagamento';
export type MovementType = 'entrada' | 'saida';
export type FinancialAccount = 'mercadorias' | 'entregas';
export type FinancialOrigin =
  | 'manual'
  | 'pedido_mercadoria'
  | 'pedido_taxa_entrega'
  | 'pedido_custo_entrega'
  | 'fiado_mercadoria'
  | 'fiado_taxa_entrega'
  | 'estorno_receita_mercadoria'
  | 'estorno_receita_entrega'
  | 'estorno_custo_entrega'
  | 'estorno_manual';
export type ReceivableStatus = 'aberto' | 'parcial' | 'quitado' | 'cancelado';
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
  vendedor?: {
    id: string;
    nome: string;
  } | null;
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
  financeiro_conciliado?: boolean;
  financeiro_ciclo?: number;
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
  conta_financeira?: FinancialAccount | null;
  categoria: string | null;
  descricao: string;
  observacao?: string | null;
  valor: number;
  data_movimentacao: string;
  origem_lancamento?: FinancialOrigin | null;
  pedido_id?: string | null;
  recebimento_id?: string | null;
  revenda_pagamento_id?: string | null;
  estornado_de_id?: string | null;
  idempotency_key?: string | null;
  usuario_id?: string | null;
}

export interface FinanceiroExtratoItem extends MovimentacaoFinanceira {
  usuario_nome?: string | null;
  pedido_cliente_nome?: string | null;
  pedido_data_entrega?: string | null;
  eh_estorno: boolean;
  ja_estornado: boolean;
}

export interface FinanceiroSaldos {
  receitas_mercadorias: number;
  despesas_mercadorias: number;
  saldo_mercadorias: number;
  receitas_entregas: number;
  despesas_entregas: number;
  saldo_entregas: number;
  resultado_total: number;
  total_a_receber: number;
  total_pendente_classificacao: number;
  qtd_pendente_classificacao: number;
}

export interface FinanceiroSaldoFiado {
  cliente_id: string;
  cliente_nome: string;
  telefone: string | null;
  data_ultima_entrega: string | null;
  qtd_pedidos_abertos: number;
  valor_original: number;
  valor_recebido: number;
  saldo_restante: number;
  mercadorias_restante: number;
  entregas_restante: number;
  data_pedido_mais_antigo: string | null;
}

export interface FinanceiroContaReceber {
  id: string;
  created_at: string;
  pedido_id: string;
  cliente_id: string;
  data_referencia: string;
  valor_mercadorias_original: number;
  valor_entrega_original: number;
  valor_total_original: number;
  valor_mercadorias_pago: number;
  valor_entrega_pago: number;
  valor_total_pago: number;
  saldo_restante: number;
  status: ReceivableStatus;
}

export interface FinanceiroRecebimentoAlocacao {
  pedido_id: string;
  valor_mercadorias: number;
  valor_entrega: number;
  valor_total: number;
}

export interface FinanceiroRecebimento {
  id: string;
  created_at: string;
  cliente_id: string;
  revenda_pagamento_id?: string | null;
  valor: number;
  valor_mercadorias: number;
  valor_entrega: number;
  data_recebimento: string;
  observacao?: string | null;
  alocacoes?: FinanceiroRecebimentoAlocacao[];
  usuario_id?: string | null;
}

export interface FinanceiroResultadoEntrega {
  pedido_id: string;
  created_at: string;
  data_entrega: string;
  cliente_id: string | null;
  cliente_nome: string;
  status: OrderStatus;
  forma_pagamento: PaymentMethod;
  status_pagamento?: PaymentStatus | null;
  vendedor_id?: string | null;
  financeiro_conciliado?: boolean;
  valor_produtos: number;
  taxa_entrega_cobrada: number;
  valor_total_pago: number;
  custo_real_entrega: number;
  resultado_entrega: number;
}

export interface RevendaPagamento {
  id: string;
  created_at: string;
  cliente_id: string;
  pedido_id?: string | null;
  tipo_lancamento: ResellerLedgerType;
  valor: number;
  valor_produtos?: number | null;
  taxa_entrega?: number | null;
  valor_mercadoria_quitado?: number | null;
  valor_entrega_quitado?: number | null;
  descricao?: string | null;
  observacoes?: string | null;
  data_pagamento?: string | null;
  usuario_id?: string | null;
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
