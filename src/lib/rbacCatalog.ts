import { TeamRole, UsuarioEquipe } from '../types/gema';

export type AccessStatus = 'ativo' | 'inativo' | 'bloqueado';

export type GranularPermissionKey =
  // Dashboard
  | 'dashboard.indicadores'
  | 'dashboard.relatorios'
  // Clientes
  | 'clientes.visualizar'
  | 'clientes.cadastrar'
  | 'clientes.editar'
  | 'clientes.excluir'
  | 'clientes.historico'
  // Pedidos
  | 'pedidos.visualizar'
  | 'pedidos.criar'
  | 'pedidos.editar'
  | 'pedidos.cancelar'
  | 'pedidos.alterar_status'
  | 'pedidos.confirmar_pagamento'
  // Produtos
  | 'produtos.visualizar'
  | 'produtos.cadastrar'
  | 'produtos.editar'
  | 'produtos.alterar_precos'
  | 'produtos.gerenciar_estoque'
  | 'produtos.excluir'
  // Entregas
  | 'entregas.visualizar'
  | 'entregas.criar'
  | 'entregas.atribuir_entregador'
  | 'entregas.alterar_status'
  | 'entregas.confirmar_entrega'
  | 'entregas.ver_dados_execucao'
  // Financeiro
  | 'financeiro.visualizar'
  | 'financeiro.registrar_receitas'
  | 'financeiro.registrar_despesas'
  | 'financeiro.consultar_movimentacoes'
  | 'financeiro.contas_receber'
  | 'financeiro.relatorios'
  | 'financeiro.editar_lancamentos'
  | 'financeiro.estornar_lancamentos'
  // Equipe
  | 'equipe.visualizar'
  | 'equipe.cadastrar'
  | 'equipe.editar'
  | 'equipe.permissoes'
  | 'equipe.bloquear'
  | 'equipe.redefinir_credenciais'
  // Configurações
  | 'configuracoes.visualizar'
  | 'configuracoes.editar_empresa'
  | 'configuracoes.integracoes'
  | 'configuracoes.aparencia';

export interface PermissionDef {
  key: GranularPermissionKey;
  label: string;
  description: string;
}

export interface PermissionModuleDef {
  id: string;
  title: string;
  description: string;
  permissions: PermissionDef[];
}

export const PERMISSION_MODULES: PermissionModuleDef[] = [
  {
    id: 'dashboard',
    title: 'Dashboard',
    description: 'Indicadores operacionais e visão executiva da empresa.',
    permissions: [
      { key: 'dashboard.indicadores', label: 'Visualizar indicadores', description: 'Acessa cards e resumos de vendas e operação.' },
      { key: 'dashboard.relatorios', label: 'Visualizar relatórios gerais', description: 'Consulta gráficos, comparativos e desempenho geral.' },
    ],
  },
  {
    id: 'clientes',
    title: 'Clientes',
    description: 'Base de clientes, cadastro e histórico de compras.',
    permissions: [
      { key: 'clientes.visualizar', label: 'Visualizar clientes', description: 'Lista e consulta fichas de clientes.' },
      { key: 'clientes.cadastrar', label: 'Cadastrar clientes', description: 'Adiciona novos clientes na base da empresa.' },
      { key: 'clientes.editar', label: 'Editar clientes', description: 'Altera dados cadastrais e endereços.' },
      { key: 'clientes.excluir', label: 'Excluir ou arquivar clientes', description: 'Remove ou inativa registros de clientes.' },
      { key: 'clientes.historico', label: 'Consultar histórico de compras', description: 'Visualiza pedidos anteriores do cliente.' },
    ],
  },
  {
    id: 'pedidos',
    title: 'Pedidos',
    description: 'Fluxo comercial, edição, status e pagamentos.',
    permissions: [
      { key: 'pedidos.visualizar', label: 'Visualizar pedidos', description: 'Acessa fila e detalhes de pedidos.' },
      { key: 'pedidos.criar', label: 'Criar pedidos', description: 'Registra novos pedidos e vendas no PDV.' },
      { key: 'pedidos.editar', label: 'Editar pedidos', description: 'Altera itens, taxas e observações.' },
      { key: 'pedidos.cancelar', label: 'Cancelar pedidos', description: 'Cancela ou exclui pedidos quando permitido.' },
      { key: 'pedidos.alterar_status', label: 'Alterar status', description: 'Avança ou retorna etapas do pedido.' },
      { key: 'pedidos.confirmar_pagamento', label: 'Confirmar pagamentos', description: 'Marca pagamentos como recebidos ou parciais.' },
    ],
  },
  {
    id: 'produtos',
    title: 'Produtos',
    description: 'Catálogo, preços de venda e controle de estoque.',
    permissions: [
      { key: 'produtos.visualizar', label: 'Visualizar produtos', description: 'Consulta catálogo e disponibilidade.' },
      { key: 'produtos.cadastrar', label: 'Cadastrar produtos', description: 'Cria novos produtos ou kits.' },
      { key: 'produtos.editar', label: 'Editar produtos', description: 'Atualiza descrição, categoria e variações.' },
      { key: 'produtos.alterar_precos', label: 'Alterar preços', description: 'Modifica preços de venda e promoções.' },
      { key: 'produtos.gerenciar_estoque', label: 'Gerenciar estoque', description: 'Realiza entradas, saídas e ajustes de saldo.' },
      { key: 'produtos.excluir', label: 'Excluir produtos', description: 'Remove produtos do catálogo.' },
    ],
  },
  {
    id: 'entregas',
    title: 'Entregas',
    description: 'Logística, atribuição de rotas e baixa de entregas.',
    permissions: [
      { key: 'entregas.visualizar', label: 'Visualizar entregas', description: 'Acompanha fila de expedição e rotas.' },
      { key: 'entregas.criar', label: 'Criar entregas', description: 'Gera expedições e agendamentos.' },
      { key: 'entregas.atribuir_entregador', label: 'Atribuir entregadores', description: 'Define qual entregador fará cada rota.' },
      { key: 'entregas.alterar_status', label: 'Alterar status da entrega', description: 'Atualiza saída para rota e ocorrências.' },
      { key: 'entregas.confirmar_entrega', label: 'Confirmar entrega', description: 'Finaliza entrega como concluída.' },
      { key: 'entregas.ver_dados_execucao', label: 'Visualizar dados de execução', description: 'Vê endereço, telefone e instruções necessárias para entregar.' },
    ],
  },
  {
    id: 'financeiro',
    title: 'Financeiro',
    description: 'Receitas, despesas, contas a receber e estornos.',
    permissions: [
      { key: 'financeiro.visualizar', label: 'Visualizar financeiro', description: 'Acessa o módulo financeiro.' },
      { key: 'financeiro.registrar_receitas', label: 'Registrar receitas', description: 'Lança entradas financeiras.' },
      { key: 'financeiro.registrar_despesas', label: 'Registrar despesas', description: 'Lança custos e saídas operacionais.' },
      { key: 'financeiro.consultar_movimentacoes', label: 'Consultar movimentações', description: 'Visualiza extrato de lançamentos.' },
      { key: 'financeiro.contas_receber', label: 'Visualizar contas a receber', description: 'Acompanha fiado, crediário e pendências.' },
      { key: 'financeiro.relatorios', label: 'Visualizar relatórios', description: 'Acessa fechamentos e demonstrativos.' },
      { key: 'financeiro.editar_lancamentos', label: 'Editar lançamentos', description: 'Corrige lançamentos registrados.' },
      { key: 'financeiro.estornar_lancamentos', label: 'Estornar lançamentos', description: 'Realiza estornos financeiros auditados.' },
    ],
  },
  {
    id: 'equipe',
    title: 'Equipe',
    description: 'Administração de funcionários, permissões e credenciais.',
    permissions: [
      { key: 'equipe.visualizar', label: 'Visualizar funcionários', description: 'Consulta lista, status e histórico da equipe.' },
      { key: 'equipe.cadastrar', label: 'Cadastrar funcionários', description: 'Adiciona novos colaboradores na empresa.' },
      { key: 'equipe.editar', label: 'Editar funcionários', description: 'Atualiza dados, cargo e observações.' },
      { key: 'equipe.permissoes', label: 'Alterar permissões', description: 'Configura acessos individuais e modelos de cargo.' },
      { key: 'equipe.bloquear', label: 'Bloquear ou reativar acessos', description: 'Ativa, inativa ou bloqueia logins imediatamente.' },
      { key: 'equipe.redefinir_credenciais', label: 'Redefinir credenciais', description: 'Envia redefinição ou gera senha temporária segura.' },
    ],
  },
  {
    id: 'configuracoes',
    title: 'Configurações',
    description: 'Dados da empresa, integrações e aparência da loja.',
    permissions: [
      { key: 'configuracoes.visualizar', label: 'Visualizar configurações', description: 'Acessa a área de configurações da loja.' },
      { key: 'configuracoes.editar_empresa', label: 'Editar informações da empresa', description: 'Atualiza dados gerais, links e taxas.' },
      { key: 'configuracoes.integracoes', label: 'Configurar integrações', description: 'Administra integrações e APIs (ex.: Google Gemini).' },
      { key: 'configuracoes.aparencia', label: 'Gerenciar aparência da loja', description: 'Edita marca, cores e vitrine pública.' },
    ],
  },
];

export const ALL_GRANULAR_PERMISSION_KEYS: GranularPermissionKey[] = PERMISSION_MODULES.flatMap(
  (m) => m.permissions.map((p) => p.key)
);

export type GranularPermissionMap = Record<GranularPermissionKey, boolean>;

export function buildEmptyPermissions(defaultValue = false): GranularPermissionMap {
  const map = {} as GranularPermissionMap;
  for (const key of ALL_GRANULAR_PERMISSION_KEYS) {
    map[key] = defaultValue;
  }
  return map;
}

export interface RoleTemplateDef {
  id?: string;
  codigo: string;
  nome: string;
  descricao: string;
  perfil_base: TeamRole;
  sistema: boolean;
  permissoes: GranularPermissionMap;
}

function makePerms(enabled: GranularPermissionKey[]): GranularPermissionMap {
  const map = buildEmptyPermissions(false);
  for (const k of enabled) map[k] = true;
  return map;
}

export const DEFAULT_ROLE_TEMPLATES: RoleTemplateDef[] = [
  {
    codigo: 'administrador',
    nome: 'Administrador',
    descricao: 'Acesso administrativo completo à empresa, equipe, financeiro e configurações.',
    perfil_base: 'admin',
    sistema: true,
    permissoes: buildEmptyPermissions(true),
  },
  {
    codigo: 'gestor',
    nome: 'Gestor',
    descricao: 'Gestão operacional, comercial, estoque, entregas e relatórios financeiros.',
    perfil_base: 'admin',
    sistema: true,
    permissoes: makePerms([
      'dashboard.indicadores', 'dashboard.relatorios',
      'clientes.visualizar', 'clientes.cadastrar', 'clientes.editar', 'clientes.historico',
      'pedidos.visualizar', 'pedidos.criar', 'pedidos.editar', 'pedidos.cancelar', 'pedidos.alterar_status', 'pedidos.confirmar_pagamento',
      'produtos.visualizar', 'produtos.cadastrar', 'produtos.editar', 'produtos.alterar_precos', 'produtos.gerenciar_estoque',
      'entregas.visualizar', 'entregas.criar', 'entregas.atribuir_entregador', 'entregas.alterar_status', 'entregas.confirmar_entrega', 'entregas.ver_dados_execucao',
      'financeiro.visualizar', 'financeiro.registrar_receitas', 'financeiro.registrar_despesas', 'financeiro.consultar_movimentacoes', 'financeiro.contas_receber', 'financeiro.relatorios',
      'equipe.visualizar',
      'configuracoes.visualizar', 'configuracoes.aparencia',
    ]),
  },
  {
    codigo: 'administrativo',
    nome: 'Administrativo',
    descricao: 'Cadastros, faturamento, contas a receber e suporte operacional.',
    perfil_base: 'vendedor',
    sistema: true,
    permissoes: makePerms([
      'dashboard.indicadores', 'dashboard.relatorios',
      'clientes.visualizar', 'clientes.cadastrar', 'clientes.editar', 'clientes.historico',
      'pedidos.visualizar', 'pedidos.criar', 'pedidos.editar', 'pedidos.alterar_status', 'pedidos.confirmar_pagamento',
      'produtos.visualizar', 'produtos.cadastrar', 'produtos.editar', 'produtos.gerenciar_estoque',
      'entregas.visualizar', 'entregas.criar', 'entregas.atribuir_entregador', 'entregas.ver_dados_execucao',
      'financeiro.visualizar', 'financeiro.registrar_receitas', 'financeiro.registrar_despesas', 'financeiro.consultar_movimentacoes', 'financeiro.contas_receber', 'financeiro.relatorios',
    ]),
  },
  {
    codigo: 'vendedor',
    nome: 'Vendedor',
    descricao: 'Atendimento comercial, cadastro de clientes e criação de pedidos.',
    perfil_base: 'vendedor',
    sistema: true,
    permissoes: makePerms([
      'dashboard.indicadores',
      'clientes.visualizar', 'clientes.cadastrar', 'clientes.editar', 'clientes.historico',
      'pedidos.visualizar', 'pedidos.criar', 'pedidos.editar',
      'produtos.visualizar',
      'entregas.visualizar',
    ]),
  },
  {
    codigo: 'entregador',
    nome: 'Entregador',
    descricao: 'Foco nas entregas atribuídas, rota e confirmação de entrega.',
    perfil_base: 'entregador',
    sistema: true,
    permissoes: makePerms([
      'pedidos.visualizar',
      'entregas.visualizar', 'entregas.alterar_status', 'entregas.confirmar_entrega', 'entregas.ver_dados_execucao',
    ]),
  },
];

export function normalizePermissionsFromMember(raw: Record<string, any>): GranularPermissionMap {
  const base = buildEmptyPermissions(false);
  const json = raw?.permissoes_granulares;
  const hasJson = json && typeof json === 'object' && Object.keys(json).length > 0;
  const isAdmin = raw?.perfil === 'admin';

  for (const key of ALL_GRANULAR_PERMISSION_KEYS) {
    if (hasJson && typeof json[key] === 'boolean') {
      base[key] = json[key];
    } else if (isAdmin) {
      base[key] = true;
    }
  }

  if (!hasJson && !isAdmin) {
    if (raw?.ver_dashboard) {
      base['dashboard.indicadores'] = true;
      base['dashboard.relatorios'] = true;
    }
    if (raw?.ver_todos_clientes) {
      base['clientes.visualizar'] = true;
      base['clientes.historico'] = true;
    }
    if (raw?.cadastrar_clientes) base['clientes.cadastrar'] = true;
    if (raw?.editar_clientes || raw?.gerenciar_clientes) base['clientes.editar'] = true;
    if (raw?.excluir_clientes) base['clientes.excluir'] = true;
    if (raw?.criar_pedidos) {
      base['pedidos.visualizar'] = true;
      base['pedidos.criar'] = true;
    }
    if (raw?.editar_pedidos || raw?.gerenciar_pedidos) base['pedidos.editar'] = true;
    if (raw?.excluir_pedidos || raw?.excluir_pedido_finalizado) base['pedidos.cancelar'] = true;
    if (raw?.mudar_status_entrega || raw?.alterar_status_pedido) {
      base['pedidos.alterar_status'] = true;
      base['entregas.alterar_status'] = true;
      base['entregas.confirmar_entrega'] = true;
      base['entregas.ver_dados_execucao'] = true;
    }
    if (raw?.ver_produtos) base['produtos.visualizar'] = true;
    if (raw?.editar_produtos_estoque || raw?.gerenciar_produtos) {
      base['produtos.cadastrar'] = true;
      base['produtos.editar'] = true;
      base['produtos.gerenciar_estoque'] = true;
    }
    if (raw?.ver_financeiro) {
      base['financeiro.visualizar'] = true;
      base['financeiro.consultar_movimentacoes'] = true;
      base['financeiro.contas_receber'] = true;
      base['financeiro.relatorios'] = true;
    }
    if (raw?.lancar_despesas) base['financeiro.registrar_despesas'] = true;
    if (raw?.gerenciar_equipe) {
      base['equipe.visualizar'] = true;
      base['equipe.cadastrar'] = true;
      base['equipe.editar'] = true;
      base['equipe.permissoes'] = true;
      base['equipe.bloquear'] = true;
      base['equipe.redefinir_credenciais'] = true;
    }
    if (raw?.acessar_configuracoes) base['configuracoes.visualizar'] = true;
    if (raw?.gerenciar_configuracoes) {
      base['configuracoes.visualizar'] = true;
      base['configuracoes.editar_empresa'] = true;
      base['configuracoes.integracoes'] = true;
      base['configuracoes.aparencia'] = true;
    }
  }

  return base;
}

export function mapGranularToLegacyBooleans(perms: Partial<GranularPermissionMap>): Record<string, boolean> {
  return {
    ver_dashboard: Boolean(perms['dashboard.indicadores'] || perms['dashboard.relatorios']),
    ver_financeiro: Boolean(
      perms['financeiro.visualizar'] ||
        perms['financeiro.consultar_movimentacoes'] ||
        perms['financeiro.relatorios']
    ),
    lancar_despesas: Boolean(perms['financeiro.registrar_despesas']),
    ver_todos_clientes: Boolean(perms['clientes.visualizar']),
    cadastrar_clientes: Boolean(perms['clientes.cadastrar']),
    editar_clientes: Boolean(perms['clientes.editar']),
    excluir_clientes: Boolean(perms['clientes.excluir']),
    gerenciar_fiado_revenda: Boolean(perms['financeiro.contas_receber']),
    criar_pedidos: Boolean(perms['pedidos.criar']),
    editar_pedidos: Boolean(perms['pedidos.editar']),
    excluir_pedidos: Boolean(perms['pedidos.cancelar']),
    mudar_status_entrega: Boolean(
      perms['entregas.alterar_status'] || perms['entregas.confirmar_entrega']
    ),
    ver_historico_geral: Boolean(perms['clientes.historico'] || perms['dashboard.relatorios']),
    ver_produtos: Boolean(perms['produtos.visualizar']),
    editar_produtos_estoque: Boolean(
      perms['produtos.editar'] || perms['produtos.gerenciar_estoque']
    ),
    gerenciar_equipe: Boolean(
      perms['equipe.cadastrar'] || perms['equipe.permissoes'] || perms['equipe.bloquear']
    ),
    acessar_configuracoes: Boolean(perms['configuracoes.visualizar']),
    gerenciar_configuracoes: Boolean(
      perms['configuracoes.editar_empresa'] ||
        perms['configuracoes.integracoes'] ||
        perms['configuracoes.aparencia']
    ),
    gerenciar_produtos: Boolean(perms['produtos.cadastrar'] || perms['produtos.editar']),
    gerenciar_clientes: Boolean(perms['clientes.cadastrar'] || perms['clientes.editar']),
    gerenciar_pedidos: Boolean(perms['pedidos.criar'] || perms['pedidos.editar']),
    alterar_status_pedido: Boolean(perms['pedidos.alterar_status']),
    excluir_pedido_finalizado: Boolean(perms['pedidos.cancelar']),
  };
}

export function canUserPermission(
  user: UsuarioEquipe | null | undefined,
  perm: GranularPermissionKey
): boolean {
  if (!user || user.ativo !== true) return false;
  if (user.is_super_admin === true) return true;
  const normalized = normalizePermissionsFromMember(user as unknown as Record<string, any>);
  return Boolean(normalized[perm]);
}
