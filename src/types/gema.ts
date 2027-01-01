export type OrderStatus =
  | 'em_analise'
  | 'analise'
  | 'pendente'
  | 'em_rota'
  | 'proxima'
  | 'remarcar'
  | 'entregue'
  | 'cancelado';
export type PaymentMethod =
  | 'pix'
  | 'dinheiro'
  | 'cartao'
  | 'fiado'
  | 'crediario'
  | 'nao_informado'
  | '';
export type PaymentStatus =
  | 'pendente'
  | 'pago'
  | 'parcial'
  | 'fiado'
  | 'estornado'
  | 'crediario'
  | 'aguardando'
  | 'cancelado'
  | 'faturado';
export type OrderOrigin =
  | 'nao_registrada'
  | 'painel'
  | 'loja_virtual'
  | 'chat_ia'
  | 'whatsapp'
  | 'outro';
export type OrderCompletionMode = 'total' | 'fiado';
export type ClientType = 'final' | 'revenda';
export type ProductType = 'raiz' | 'kit';
export type ProductSaleAudience = 'final' | 'revenda' | 'ambos';
export type ResellerLedgerType = 'entrega_fiado' | 'pagamento';
export type MovementType = 'entrada' | 'saida' | 'estorno';
export type FinancialAccount = 'mercadorias' | 'entregas';
export type PeriodFilter = 'hoje' | 'semana' | 'mes';
export type HistoryPeriodFilter = 'todos' | 'hoje' | 'semana' | 'mes' | 'personalizado';
export type HistoryStatusFilter =
  | 'todos'
  | 'em_analise'
  | 'analise'
  | 'pendente'
  | 'em_rota'
  | 'proxima'
  | 'remarcar'
  | 'entregue'
  | 'cancelado'
  | 'fiado';
export type TeamRole = 'admin' | 'vendedor' | 'entregador';
export type DeliveryOwnerType = 'proprio' | 'motouber';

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
  | 'editar_produtos_estoque'
  | 'gerenciar_equipe';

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
  gerenciar_equipe?: boolean;
  // Permissões estendidas (Etapa 2)
  apenas_proprios_pedidos?: boolean;
  excluir_pedido?: boolean;
  excluir_pedido_finalizado?: boolean;
  ver_custo_produto?: boolean;
  ver_lucro?: boolean;
  gerenciar_produtos?: boolean;
  gerenciar_clientes?: boolean;
  gerenciar_pedidos?: boolean;
  alterar_status_pedido?: boolean;
  acessar_configuracoes?: boolean;
  gerenciar_configuracoes?: boolean;
  aplicar_desconto?: boolean;
  telefone?: string | null;
  // Recebimento de Comissões (Pix)
  tipo_chave_pix?: string | null;
  chave_pix?: string | null;
  slug_loja?: string | null;
  empresa_id?: string | null;
  is_super_admin?: boolean | null;
  trocar_senha_primeiro_acesso?: boolean | null;
  // Módulo 2/3 — RBAC granular e controle de acesso
  cargo?: string | null;
  status_acesso?: 'ativo' | 'inativo' | 'bloqueado' | null;
  observacoes_admin?: string | null;
  ultimo_acesso_em?: string | null;
  bloqueado_em?: string | null;
  bloqueado_por?: string | null;
  bloqueado_motivo?: string | null;
  permissoes_granulares?: Record<string, boolean> | null;
  perfil_modelo_id?: string | null;
}

export interface Cliente {
  id: string;
  created_at: string;
  nome: string;
  telefone: string | null;
  endereco: string | null;
  numero?: string | null;
  cidade?: string | null;
  bairro: string | null;
  taxa_entrega_padrao: number;
  observacoes: string | null;
  tipo_cliente?: ClientType | null;
  preco_padrao_revenda?: number | null;
  saldo_devedor?: number | null;
  data_ultima_entrega?: string | null;
  vendedor_id?: string | null;
  eh_revenda?: boolean | null;
  cpf?: string | null;
  limite_crediario?: number | null;
  dia_vencimento_crediario?: number | null;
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
  exibir_loja_virtual?: boolean | null;
  tipo_venda?: ProductSaleAudience | null;
  imagem_url?: string | null;
  usa_grade?: boolean | null;
  codigo_curto?: string | null;
  empresa_id?: string | null;
  preco_promocional?: number | null;
  desconto_percentual?: number | null;
  regras_desconto?: Array<{
    id: string;
    tipo: 'quantidade' | 'segunda_peca';
    qtd_minima?: number;
    modo_desconto: 'percentual' | 'valor_unidade' | 'valor_total';
    valor: number;
    ativo?: boolean;
  }> | null;
}

export interface ProdutoVariacao {
  id: string;
  created_at?: string;
  empresa_id?: string | null;
  produto_id: string;
  codigo_sku: string;
  codigo_barras?: string | null;
  tamanho?: string | null;
  cor?: string | null;
  estoque_qtd: number;
  preco_override?: number | null;
  foto_url?: string | null;
  ativo?: boolean | null;
}

export interface PedidoItem {
  id: string;
  pedido_id: string;
  produto_id: string | null;
  produto_nome: string;
  quantidade: number;
  preco_unitario_venda: number;
  preco_unitario_custo: number;
  variacao_id?: string | null;
  codigo_sku?: string | null;
}

export interface Pedido {
  id: string;
  created_at: string;
  cliente_id: string | null;
  cliente_nome: string;
  cliente_endereco?: string | null;
  cliente_numero?: string | null;
  cliente_bairro?: string | null;
  cliente_cidade?: string | null;
  vendedor_id?: string | null;
  vendedor_nome?: string | null;
  entregador_id?: string | null;
  tipo_entregador?: DeliveryOwnerType | null;
  custo_entrega?: number | null;
  ordem_entrega?: number | null;
  ordem_rota?: number | null;
  is_proxima?: boolean | null;
  entregue_em?: string | null;
  updated_at?: string | null;
  status: OrderStatus;
  motivo_remarcacao?: string | null;
  remarcado_em?: string | null;
  motivo_cancelamento?: string | null;
  cancelado_por?: string | null;
  cancelado_em?: string | null;
  origem?: OrderOrigin | null;
  canal?: 'portal' | 'loja_virtual' | 'pdv' | string | null;
  empresa_id?: string | null;
  codigo_curto?: string | null;
  tracking_token?: string | null;
  tracking_token_expires_at?: string | null;
  forma_pagamento: PaymentMethod;
  status_pagamento?: PaymentStatus | null;
  valor_produtos: number;
  taxa_entrega: number;
  valor_total: number;
  valor_pago?: number | null;
  saldo_pendente?: number | null;
  custo_total_produtos?: number;
  lucro_estimado: number;
  data_entrega: string | null;
  observacoes: string | null;
  total_volumes?: number | null;
  total_unidades_fisicas?: number | null;
  pedido_itens?: PedidoItem[];
  clientes?: Pick<
    Cliente,
    | 'id'
    | 'nome'
    | 'telefone'
    | 'endereco'
    | 'numero'
    | 'cidade'
    | 'bairro'
    | 'tipo_cliente'
    | 'preco_padrao_revenda'
  > | null;
}

export interface FinanceiroExtratoRow {
  id: string;
  created_at: string;
  tipo: MovementType;
  conta_financeira?: FinancialAccount | null;
  categoria: string | null;
  descricao: string;
  valor: number;
  data_movimentacao: string;
  pedido_id?: string | null;
  empresa_id?: string | null;
  idempotency_key?: string | null;
  estornado_de_id?: string | null;
  motivo_estorno?: string | null;
  usuario_id?: string | null;
}

export interface FinanceiroExtratoItem extends FinanceiroExtratoRow {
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

export interface FinanceiroValorEstoque {
  valor_total_venda: number;
  total_unidades_estoque: number;
}

export interface FinanceiroSaldoFiado {
  cliente_id: string;
  cliente_nome: string;
  telefone: string | null;
  data_ultima_entrega: string | null;
  valor_original: number;
  valor_pago: number;
  saldo_aberto: number;
  mercadorias_aberto: number;
  entregas_aberto: number;
}

export interface FinanceiroResultadoEntrega {
  pedido_id: string;
  created_at: string;
  data_entrega: string | null;
  cliente_id: string | null;
  cliente_nome: string;
  status: OrderStatus;
  forma_pagamento: PaymentMethod;
  status_pagamento?: PaymentStatus | null;
  vendedor_id?: string | null;
  valor_produtos: number;
  taxa_entrega_cobrada: number;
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
  data_pagamento?: string | null;
  observacoes?: string | null;
}

export interface CreatedOrderSummary {
  orderId: string;
  empresaId?: string | null;
  status?: OrderStatus | null;
  codigoCurto?: string | null;
  trackingToken?: string | null;
  clienteNome: string;
  telefone: string | null;
  itensLista: string;
  enderecoCompleto: string;
  taxaEntrega?: number;
  valorTotal: number;
  formaPagamentoLabel: string;
  dataEntrega: string | null;
  observacoes?: string | null;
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

export interface ComissaoFaixa {
  id: string;
  qtd_min: number;
  qtd_max: number | null;
  valor_por_pedido: number;
  created_at?: string;
}

export interface CommissionCountedOrder {
  id: string;
  cliente_nome: string;
  data_referencia: string;
  valor_total: number;
  status: OrderStatus;
  status_pagamento?: PaymentStatus | null;
  forma_pagamento?: PaymentMethod | null;
  vendedor_id?: string | null;
  vendedor_nome?: string | null;
  matched_by?: 'id' | 'nome';
}

export interface FinanceiroComissaoVendedor {
  vendedor_id: string;
  vendedor_nome: string;
  vendedor_ativo: boolean;
  ativo: boolean;
  mes_ref: string;
  total_pedidos: number;
  pedidos_pendentes: number;
  pedidos_em_rota: number;
  pedidos_entregues: number;
  pedidos_cancelados: number;
  volume_total_vendas: number;
  faixa_id?: string | null;
  faixa_descricao?: string | null;
  qtd_min?: number | null;
  qtd_max?: number | null;
  valor_por_pedido: number;
  valor_comissao_total: number;
  pedidos_contabilizados?: CommissionCountedOrder[];
}

export interface FinanceiroComissaoSemanal {
  vendedor_id: string;
  vendedor_nome: string;
  vendedor_ativo: boolean;
  ativo: boolean;
  perfil?: TeamRole | null;
  tipo_chave_pix?: string | null;
  chave_pix?: string | null;
  ciclo_chave: string;
  ciclo_inicio: string;
  ciclo_fim: string;
  ciclo_label: string;
  total_pedidos: number;
  pedidos_pendentes: number;
  pedidos_em_rota: number;
  pedidos_entregues: number;
  pedidos_cancelados: number;
  volume_total_vendas: number;
  faixa_id?: string | null;
  faixa_descricao?: string | null;
  qtd_min?: number | null;
  qtd_max?: number | null;
  valor_por_pedido: number;
  valor_comissao_total: number;
  valor_ja_pago: number;
  saldo_a_receber: number;
  ganho_projetado_total: number;
  pedidos_contabilizados?: CommissionCountedOrder[];
}

export interface ComissaoPagamento {
  id: string;
  created_at: string;
  vendedor_id: string;
  ciclo_chave: string;
  ciclo_inicio?: string | null;
  ciclo_fim?: string | null;
  ciclo_label?: string | null;
  qtd_pedidos_pagos?: number | null;
  valor_pago: number;
  comprovante_url?: string | null;
  comprovante_nome?: string | null;
  observacao?: string | null;
  pago_em?: string | null;
}

export interface VendedorAnuncio {
  id: string;
  created_at: string;
  vendedor_id: string;
  vendedor_nome: string;
  valor: number;
  data_aporte: string;
  plataforma: string;
  observacao?: string | null;
}

export interface FinanceiroRoiVendedor {
  mes_ref: string;
  vendedor_id: string;
  vendedor_nome?: string | null;
  total_investido_anuncios: number;
  qtd_aportes: number;
  pedidos_entregues?: number;
  custo_por_pedido_anuncio: number;
  total_comissao: number;
  faturamento_produtos?: number;
  custo_produtos?: number;
  lucro_liquido_vendedor: number;
}

export type FechamentoSemanalStatus =
  | 'pendente_revisao'
  | 'revisao_solicitada'
  | 'aprovado';

export interface FechamentoPedidoDetalhe {
  id: string;
  cliente_nome: string;
  data_referencia: string;
  hora_referencia: string | null;
  itens_resumo: string;
  qtd_mercadorias: number;
  valor_total: number;
  status_pagamento?: PaymentStatus | null;
  forma_pagamento?: PaymentMethod | null;
}

export interface FechamentoSemanalVendedor {
  id: string;
  created_at: string;
  updated_at?: string | null;
  vendedor_id: string;
  vendedor_nome: string;
  semana_inicio: string;
  semana_fim: string;
  periodo_label: string;
  qtd_pedidos: number;
  qtd_mercadorias: number;
  valor_total_cobrado: number;
  valor_comissao: number;
  status: FechamentoSemanalStatus;
  assinado_por_nome: string | null;
  assinado_em: string | null;
  notificado_admin: boolean;
}

export interface FechamentoMensagem {
  id: string;
  created_at: string;
  fechamento_id: string;
  autor_id: string | null;
  autor_nome: string;
  autor_perfil: TeamRole | 'sistema';
  mensagem: string;
  anexo_url: string | null;
}

export interface ModulosAtivos {
  pedidos?: boolean;
  entregas?: boolean;
  clientes?: boolean;
  produtos?: boolean;
  grade_variacoes?: boolean;
  etiquetas?: boolean;
  pdv?: boolean;
  financeiro?: boolean;
  fiado_revenda?: boolean;
  crediario?: boolean;
  comissoes?: boolean;
  crm_remarketing?: boolean;
  loja_virtual?: boolean;
  [key: string]: boolean | undefined;
}

export type EmpresaStatusAssinatura =
  | 'teste'
  | 'ativa'
  | 'atrasada'
  | 'inadimplente'
  | 'bloqueada'
  | 'cancelada';

export type GerenciarEmpresaSaasAcao =
  | 'ativar'
  | 'offline'
  | 'bloquear'
  | 'suspender'
  | 'encerrar'
  | 'excluir'
  | 'restaurar';

export type EmpresaStatusOperacional =
  | 'ativa'
  | 'offline'
  | 'bloqueada'
  | 'suspensa'
  | 'encerrada';

export type EmpresaStatusFinanceiro =
  | 'em_avaliacao'
  | 'em_dia'
  | 'pendente'
  | 'inadimplente'
  | 'cancelada';

export type LojaModalidade = 'regional' | 'nacional';

export type LojaPagamentoProvedor =
  | 'nenhum'
  | 'mercado_pago'
  | 'asaas'
  | 'pagarme'
  | 'stripe'
  | 'outro';

export interface LojaCheckoutConfig {
  provedor?: LojaPagamentoProvedor | string;
  ambiente?: 'sandbox' | 'producao';
  integracao_status?: 'pendente' | 'configurada';
  metodos?: {
    pix?: boolean;
    cartao_credito?: boolean;
    cartao_debito?: boolean;
    boleto?: boolean;
    dinheiro_entrega?: boolean;
  };
  exigir_cep?: boolean;
  exigir_cpf_cnpj?: boolean;
  permitir_pagamento_na_entrega?: boolean;
  observacao_pagamento?: string;
}

export interface LojaFreteConfig {
  integracao_status?: 'pendente' | 'configurada';
  cep_origem?: string;
  prazo_preparo_dias?: number;
  frete_gratis_acima?: number | null;
  transportadoras?: {
    correios?: boolean;
    melhor_envio?: boolean;
    jadlog?: boolean;
    retirada_local?: boolean;
    motoboy_regional?: boolean;
  };
  regra_prazo_regional?: string;
  permite_retirada?: boolean;
  aviso_frete?: string;
}

export interface LojaAparenciaConfig {
  slogan?: string;
  banner_url?: string;
  estilo_card?: 'editorial' | 'compacto';
  mostrar_busca?: boolean;
  mostrar_categorias?: boolean;
  mostrar_rastreio_whatsapp?: boolean;
  mensagem_vazio_titulo?: string;
  mensagem_vazio_descricao?: string;
  email_contato?: string;
  instagram_url?: string;
  endereco_exibicao?: string;
  horario_atendimento?: string;
}

export interface EmpresaAtiva {
  id: string;
  nome: string;
  slug: string;
  created_at?: string | null;
  updated_at?: string | null;
  logo_url?: string | null;
  favicon_url?: string | null;
  cor_primaria?: string | null;
  cor_secundaria?: string | null;
  seo_titulo?: string | null;
  seo_descricao?: string | null;
  seo_imagem_url?: string | null;
  whatsapp_oficial?: string | null;
  chave_pix?: string | null;
  metodos_pagamento?: Record<string, any> | null;
  modulos_ativos?: ModulosAtivos | null;
  status_assinatura?: EmpresaStatusAssinatura | string | null;
  status_operacional?: EmpresaStatusOperacional | string | null;
  status_financeiro?: EmpresaStatusFinanceiro | string | null;
  valor_mensalidade?: number | null;
  proximo_vencimento?: string | null;
  dominio_customizado?: string | null;
  // Dados cadastrais e fiscais (módulo SaaS)
  nome_fantasia?: string | null;
  razao_social?: string | null;
  documento?: string | null;
  responsavel_nome?: string | null;
  email_contato?: string | null;
  endereco_completo?: string | null;
  observacoes_admin?: string | null;
  // Plano e assinatura
  plano_nome?: string | null;
  data_inicio?: string | null;
  dias_avaliacao?: number | null;
  data_fim_avaliacao?: string | null;
  dia_vencimento?: number | null;
  // Controle de situação e justificativa (public.empresas)
  motivo_bloqueio?: string | null;
  justificativa_status?: string | null;
  status_alterado_em?: string | null;
  status_alterado_por?: string | null;
  // Exclusão lógica (soft delete)
  excluida_em?: string | null;
  excluida_por?: string | null;
  motivo_exclusao?: string | null;
  // Métricas agregadas (retorno de rpc_saas_resumo_empresas)
  total_usuarios?: number | null;
  total_faturas_abertas?: number | null;
  total_faturas_atrasadas?: number | null;
  total_recebido?: number | null;
  total_em_aberto?: number | null;
  // Loja virtual multiempresa
  loja_descricao?: string | null;
  loja_modalidade?: LojaModalidade | string | null;
  loja_checkout_config?: LojaCheckoutConfig | Record<string, any> | null;
  loja_frete_config?: LojaFreteConfig | Record<string, any> | null;
  loja_aparencia_config?: LojaAparenciaConfig | Record<string, any> | null;
  loja_personalizacao_ativa?: boolean | null;
  // Portal local multi-tenant
  ativo_no_portal?: boolean | null;
  portal_categoria?: string | null;
  cidades_atendidas?: string[] | null;
}

export type SaasFaturaStatus = 'pendente' | 'pago' | 'atrasado' | 'cancelado';

export interface SaasFatura {
  id: string;
  empresa_id: string;
  competencia: string;
  valor: number;
  valor_contratado?: number | null;
  desconto?: number | null;
  ajuste?: number | null;
  valor_recebido?: number | null;
  data_vencimento: string;
  data_pagamento?: string | null;
  forma_pagamento?: string | null;
  identificador_transacao?: string | null;
  gateway_provedor?: string | null;
  gateway_cobranca_id?: string | null;
  gateway_status?: string | null;
  status: SaasFaturaStatus | string;
  observacao?: string | null;
  atualizado_em?: string | null;
}

export interface SaasAuditoriaItem {
  id: string;
  empresa_id?: string | null;
  empresa_nome?: string | null;
  admin_auth_uid?: string | null;
  admin_equipe_id?: string | null;
  admin_nome?: string | null;
  admin_email?: string | null;
  acao: string;
  estado_anterior?: Record<string, any> | null;
  estado_posterior?: Record<string, any> | null;
  justificativa?: string | null;
  detalhes?: Record<string, any> | null;
  criado_em: string;
}

export interface SaasEmpresaEvento {
  id: string;
  empresa_id: string;
  acao: string;
  data_hora: string | null;
  responsavel: string | null;
  responsavel_email?: string | null;
  justificativa: string | null;
  situacao_anterior: string | Record<string, any> | null;
  situacao_posterior: string | Record<string, any> | null;
  raw?: Record<string, any>;
}

export interface SaasEmpresaEquipeItem {
  id: string;
  nome: string;
  email: string;
  perfil: TeamRole | string;
  ativo: boolean;
  is_super_admin?: boolean;
  auth_user_id?: string | null;
  trocar_senha_primeiro_acesso?: boolean;
  created_at?: string | null;
}

export interface SaasEmpresaDependencias {
  usuarios_equipe: number;
  clientes: number;
  produtos: number;
  pedidos: number;
  saas_faturas: number;
  movimentacoes_financeiras: number;
  saas_empresas_auditoria: number;
  possui_vinculos_criticos: boolean;
}

export type CrediarioContratoStatus = 'aberto' | 'quitado' | 'cancelado';
export type CrediarioParcelaStatus = 'pendente' | 'parcial' | 'pago' | 'cancelada';

export interface CrediarioContrato {
  id: string;
  created_at?: string;
  empresa_id?: string | null;
  cliente_id: string;
  pedido_id?: string | null;
  descricao?: string | null;
  valor_total: number;
  qtd_parcelas: number;
  dia_vencimento: number;
  status: CrediarioContratoStatus | string;
}

export interface CrediarioParcela {
  id: string;
  created_at?: string;
  empresa_id?: string | null;
  contrato_id: string;
  cliente_id?: string | null;
  numero_parcela: number;
  total_parcelas?: number | null;
  data_vencimento: string;
  valor_parcela: number;
  valor_pago: number;
  data_pagamento?: string | null;
  forma_pagamento?: string | null;
  status: CrediarioParcelaStatus | string;
}

export interface CrediarioResumoVencimento {
  cliente_id: string;
  cliente_nome: string;
  telefone?: string | null;
  cpf?: string | null;
  limite_crediario?: number | null;
  dia_vencimento_crediario?: number | null;
  saldo_aberto: number;
  valor_vencido: number;
  valor_vence_hoje: number;
  valor_a_vencer?: number;
  qtd_contratos_ativos?: number;
  qtd_parcelas_abertas?: number;
  proximo_vencimento?: string | null;
  menor_vencimento?: string | null;
  status_vencimento?: string | null;
}


