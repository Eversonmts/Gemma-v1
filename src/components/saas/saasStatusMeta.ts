import type {
  EmpresaAtiva,
  EmpresaStatusFinanceiro,
  EmpresaStatusOperacional,
} from '../../types/gema';

export const STATUS_OPERACIONAL_META: Record<
  EmpresaStatusOperacional,
  { label: string; shortLabel: string; className: string; description: string }
> = {
  ativa: {
    label: 'Ativa',
    shortLabel: 'Ativa',
    className:
      'bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800/60',
    description: 'Painel e loja operando normalmente.',
  },
  offline: {
    label: 'Offline',
    shortLabel: 'Offline',
    className:
      'bg-slate-100 dark:bg-slate-900/60 text-slate-700 dark:text-slate-300 border-slate-300 dark:border-slate-700',
    description: 'Temporariamente fora do ar sem afetar a situação financeira.',
  },
  suspensa: {
    label: 'Suspensa',
    shortLabel: 'Suspensa',
    className:
      'bg-amber-50 dark:bg-amber-950/50 text-amber-700 dark:text-amber-300 border-amber-200 dark:border-amber-800/60',
    description: 'Operação pausada por decisão administrativa; dados preservados.',
  },
  bloqueada: {
    label: 'Bloqueada',
    shortLabel: 'Bloqueada',
    className:
      'bg-rose-50 dark:bg-rose-950/50 text-rose-700 dark:text-rose-300 border-rose-200 dark:border-rose-800/60',
    description: 'Acesso e pedidos públicos bloqueados; dados preservados.',
  },
  encerrada: {
    label: 'Encerrada',
    shortLabel: 'Encerrada',
    className:
      'bg-zinc-100 dark:bg-zinc-900/70 text-zinc-700 dark:text-zinc-300 border-zinc-300 dark:border-zinc-700',
    description: 'Empresa encerrada ou excluída logicamente.',
  },
};

export const STATUS_FINANCEIRO_META: Record<
  EmpresaStatusFinanceiro,
  { label: string; shortLabel: string; className: string; description: string }
> = {
  em_avaliacao: {
    label: 'Em avaliação',
    shortLabel: 'Avaliação',
    className:
      'bg-blue-50 dark:bg-blue-950/50 text-blue-700 dark:text-blue-300 border-blue-200 dark:border-blue-800/60',
    description: 'Período de teste ativo.',
  },
  em_dia: {
    label: 'Em dia',
    shortLabel: 'Em dia',
    className:
      'bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800/60',
    description: 'Sem mensalidades em atraso.',
  },
  pendente: {
    label: 'Pendente',
    shortLabel: 'Pendente',
    className:
      'bg-amber-50 dark:bg-amber-950/50 text-amber-700 dark:text-amber-300 border-amber-200 dark:border-amber-800/60',
    description: 'Aguardando confirmação de pagamento.',
  },
  inadimplente: {
    label: 'Inadimplente',
    shortLabel: 'Inadimplente',
    className:
      'bg-rose-50 dark:bg-rose-950/50 text-rose-700 dark:text-rose-300 border-rose-200 dark:border-rose-800/60',
    description: 'Possui cobrança vencida em aberto.',
  },
  cancelada: {
    label: 'Cancelada',
    shortLabel: 'Cancelada',
    className:
      'bg-zinc-100 dark:bg-zinc-900/70 text-zinc-700 dark:text-zinc-300 border-zinc-300 dark:border-zinc-700',
    description: 'Assinatura cancelada administrativamente.',
  },
};

export function getOperacionalBadge(status?: string | null) {
  const key = String(status || 'ativa').toLowerCase() as EmpresaStatusOperacional;
  return STATUS_OPERACIONAL_META[key] || STATUS_OPERACIONAL_META.ativa;
}

export function getFinanceiroBadge(status?: string | null) {
  const key = String(status || 'em_dia').toLowerCase() as EmpresaStatusFinanceiro;
  return STATUS_FINANCEIRO_META[key] || STATUS_FINANCEIRO_META.em_dia;
}

export function getFaturaStatusMeta(status?: string | null): {
  label: string;
  className: string;
} {
  switch (String(status || '').toLowerCase()) {
    case 'pago':
      return {
        label: 'Pago',
        className:
          'bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800/60',
      };
    case 'pendente':
      return {
        label: 'Pendente',
        className:
          'bg-amber-50 dark:bg-amber-950/50 text-amber-700 dark:text-amber-300 border-amber-200 dark:border-amber-800/60',
      };
    case 'atrasado':
      return {
        label: 'Atrasado',
        className:
          'bg-rose-50 dark:bg-rose-950/50 text-rose-700 dark:text-rose-300 border-rose-200 dark:border-rose-800/60',
      };
    case 'cancelado':
      return {
        label: 'Cancelado',
        className:
          'bg-zinc-100 dark:bg-zinc-900/70 text-zinc-700 dark:text-zinc-300 border-zinc-300 dark:border-zinc-700',
      };
    default:
      return {
        label: status || '—',
        className: 'bg-surface-2 text-muted border-border',
      };
  }
}

export function getAuditoriaAcaoLabel(acao?: string | null): string {
  switch (String(acao || '').toLowerCase()) {
    case 'edicao_empresa':
      return 'Dados / plano atualizados';
    case 'empresa_bloqueada':
      return 'Empresa bloqueada';
    case 'empresa_desbloqueada':
      return 'Empresa desbloqueada';
    case 'empresa_suspensa':
      return 'Empresa suspensa';
    case 'empresa_offline':
      return 'Empresa colocada offline';
    case 'empresa_reativada':
      return 'Empresa reativada';
    case 'assinatura_cancelada':
      return 'Assinatura cancelada';
    case 'alteracao_situacao':
    case 'alteracao_situacao_completa':
      return 'Situação alterada';
    case 'exclusao_logica':
      return 'Exclusão lógica aplicada';
    case 'empresa_restaurada':
      return 'Empresa restaurada';
    case 'fatura_criada':
      return 'Cobrança gerada';
    case 'pagamento_registrado':
      return 'Pagamento registrado';
    case 'fatura_cancelada':
      return 'Cobrança cancelada';
    default:
      return acao || 'Atividade';
  }
}

export function isEmpresaSoftDeleted(emp?: EmpresaAtiva | null): boolean {
  return Boolean(emp?.excluida_em);
}

export const MODULE_OPTIONS_SAAS = [
  { key: 'pedidos', label: 'Pedidos' },
  { key: 'entregas', label: 'Entregas' },
  { key: 'clientes', label: 'Clientes' },
  { key: 'produtos', label: 'Produtos' },
  { key: 'grade_variacoes', label: 'Grade de Variações' },
  { key: 'etiquetas', label: 'Etiquetas' },
  { key: 'pdv', label: 'PDV' },
  { key: 'financeiro', label: 'Financeiro' },
  { key: 'fiado_revenda', label: 'Fiado / Revenda' },
  { key: 'crediario', label: 'Crediário' },
  { key: 'comissoes', label: 'Comissões' },
  { key: 'crm_remarketing', label: 'CRM / Remarketing' },
  { key: 'loja_virtual', label: 'Loja Virtual' },
] as const;

export const DEFAULT_NEW_MODULES_SAAS = {
  pedidos: true,
  entregas: true,
  clientes: true,
  produtos: true,
  grade_variacoes: true,
  etiquetas: true,
  pdv: true,
  financeiro: true,
  fiado_revenda: true,
  crediario: true,
  comissoes: true,
  crm_remarketing: true,
  loja_virtual: true,
};
