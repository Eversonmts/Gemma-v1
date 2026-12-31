import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  ArrowLeftRight,
  Ban,
  Building2,
  Calendar,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  CreditCard,
  ExternalLink,
  History,
  Layers,
  Loader2,
  Lock,
  MessageCircle,
  PauseCircle,
  Plus,
  PowerOff,
  Receipt,
  RefreshCw,
  RotateCcw,
  Search,
  Settings2,
  ShieldAlert,
  SlidersHorizontal,
} from 'lucide-react';
import toast from 'react-hot-toast';
import { checkEhSuperAdmin } from '../lib/authProfile';
import {
  buildWhatsAppAccessMessage,
  fetchResumoSaasEmpresas,
  formatDateDDMMYYYY,
  gerenciarEmpresaSaas,
  getEmpresaPanelUrl,
  getEmpresaStoreUrl,
  isSaasRpcMissingError,
  normalizeStatusAssinatura,
  resolveStatusOperacional,
} from '../lib/saasAdminApi';
import { formatBRL } from '../lib/format';
import { useEmpresaAtiva } from '../contexts/EmpresaContext';
import type { EmpresaAtiva } from '../types/gema';
import {
  extractSupabaseError,
  SupabaseErrorAlert,
  SupabaseErrorState,
} from '../components/SupabaseErrorAlert';
import { Button } from '../components/ui/Button';
import { ModalShell } from '../components/ui/Modal';
import { EmptyState } from '../components/ui/EmptyState';
import { SkeletonBlock } from '../components/ui/Skeleton';
import {
  SaasCompanyDetailOverlay,
  SaasDetailTabId,
} from '../components/saas/SaasCompanyDetailOverlay';
import {
  CreatedAccessSummary,
  SaasCreateCompanyModal,
} from '../components/saas/SaasCreateCompanyModal';
import {
  SaasConfirmActionConfig,
  SaasConfirmActionModal,
} from '../components/saas/SaasConfirmActionModal';
import {
  getAssinaturaBadge,
  getOperacionalBadge,
  isEmpresaSoftDeleted,
} from '../components/saas/saasStatusMeta';

import { SaasPlansManager } from '../components/saas/SaasPlansManager';
import { SaasGatewayConfigPanel } from '../components/saas/SaasGatewayConfigPanel';
import { SaasSubscriptionsPanel } from '../components/saas/SaasSubscriptionsPanel';
import { SaasInvoicesPanel } from '../components/saas/SaasInvoicesPanel';

interface SaasAdminViewProps {
  isSuperAdmin?: boolean;
  currentUserId?: string | null;
  refreshTrigger: number;
  onTenantSwitched?: () => void;
}

export const SaasAdminView: React.FC<SaasAdminViewProps> = ({
  isSuperAdmin = false,
  currentUserId = null,
  refreshTrigger,
  onTenantSwitched,
}) => {
  const { empresa: activeEmpresa, switchEmpresa, refreshEmpresa } = useEmpresaAtiva();

  const [empresas, setEmpresas] = useState<EmpresaAtiva[]>([]);
  const [loading, setLoading] = useState(true);
  const [schemaPending, setSchemaPending] = useState(false);
  const [error, setError] = useState<SupabaseErrorState | null>(null);
  const [switchingSlug, setSwitchingSlug] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  // Server-authoritative DB super admin check via public.eh_super_admin()
  const [authChecking, setAuthChecking] = useState(true);
  const [dbAuthorized, setDbAuthorized] = useState(false);
  const [authDenialReason, setAuthDenialReason] = useState<string | null>(null);

  // Super Admin module tabs
  const [saasSection, setSaasSection] = useState<
    'empresas' | 'planos' | 'gateways' | 'assinaturas' | 'faturas'
  >('empresas');

  // View tab: Empresas (excluida_em IS NULL) vs Arquivadas (excluida_em IS NOT NULL)
  const [viewTab, setViewTab] = useState<'empresas' | 'arquivadas'>('empresas');

  // Filters
  const [search, setSearch] = useState('');
  const [opFilter, setOpFilter] = useState<string>('todos');
  const [assFilter, setAssFilter] = useState<string>('todos');
  const [planoFilter, setPlanoFilter] = useState<string>('todos');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [showAdvancedFilters, setShowAdvancedFilters] = useState(false);

  // Modals & Detail Overlay
  const [isCreateOpen, setIsCreateOpen] = useState(false);
  const [createdAccess, setCreatedAccess] = useState<CreatedAccessSummary | null>(null);
  const [selectedEmpresa, setSelectedEmpresa] = useState<EmpresaAtiva | null>(null);
  const [selectedInitialTab, setSelectedInitialTab] = useState<SaasDetailTabId>('visao_geral');

  // Direct restore confirmation for Arquivadas tab
  const [restoreTarget, setRestoreTarget] = useState<EmpresaAtiva | null>(null);
  const [restoring, setRestoring] = useState(false);

  const copyText = useCallback(async (key: string, text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      toast.success(`${label} copiado!`);
      setTimeout(() => setCopiedKey((c) => (c === key ? null : c)), 2200);
    } catch {
      toast.error('Não foi possível copiar automaticamente.');
    }
  }, []);

  const loadEmpresas = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetchResumoSaasEmpresas();
      if (res.error) {
        setError(extractSupabaseError(res.error, 'Erro ao carregar empresas SaaS'));
        return;
      }
      setError(null);
      setSchemaPending(res.schemaPending);
      setEmpresas(res.data);
      setSelectedEmpresa((prev) => {
        if (!prev) return prev;
        return res.data.find((e) => e.id === prev.id) || prev;
      });
    } catch (err: any) {
      setError(extractSupabaseError(err, 'Erro ao carregar empresas SaaS'));
    } finally {
      setLoading(false);
    }
  }, []);

  // Verify authoritative DB authorization via public.eh_super_admin() (fail closed)
  useEffect(() => {
    let active = true;
    const verify = async () => {
      setAuthChecking(true);
      setAuthDenialReason(null);
      try {
        const res = await checkEhSuperAdmin();
        if (!active) return;
        if (res.error) {
          setDbAuthorized(false);
          setAuthDenialReason(
            isSaasRpcMissingError(res.error)
              ? 'A função de autorização public.eh_super_admin() não foi encontrada no banco. Acesso bloqueado por segurança.'
              : 'Não foi possível validar sua permissão de Superadministrador no banco. Acesso bloqueado.'
          );
        } else if (res.data === true) {
          setDbAuthorized(true);
          setAuthDenialReason(null);
        } else {
          setDbAuthorized(false);
          setAuthDenialReason(
            'A função public.eh_super_admin() confirmou que esta conta não possui privilégios de Superadministrador global.'
          );
        }
      } catch {
        if (!active) return;
        setDbAuthorized(false);
        setAuthDenialReason('Falha ao verificar autorização no banco. Acesso bloqueado.');
      } finally {
        if (active) setAuthChecking(false);
      }
    };
    void verify();
    return () => {
      active = false;
    };
  }, [refreshTrigger]);

  useEffect(() => {
    if (isSuperAdmin && dbAuthorized && !authChecking) {
      void loadEmpresas();
    }
  }, [isSuperAdmin, dbAuthorized, authChecking, refreshTrigger, loadEmpresas]);

  const handleSwitchTenant = async (emp: EmpresaAtiva) => {
    if (activeEmpresa?.slug === emp.slug) {
      toast.success(`Você já está operando em ${emp.nome}.`);
      return;
    }
    setSwitchingSlug(emp.slug);
    try {
      await switchEmpresa(emp.slug);
      toast.success(`Empresa ativa alterada para ${emp.nome}`);
      onTenantSwitched?.();
    } catch {
      toast.error('Não foi possível alternar de empresa.');
    } finally {
      setSwitchingSlug(null);
    }
  };

  const handleConfirmDirectRestore = async (justificativa: string) => {
    if (!restoreTarget) return;
    setRestoring(true);
    setError(null);
    try {
      const res = await gerenciarEmpresaSaas({
        empresaId: restoreTarget.id,
        acao: 'restaurar',
        justificativa: justificativa || null,
      });
      if (!res.ok) {
        setError(
          extractSupabaseError(
            res.error || { message: res.message },
            'Erro ao restaurar empresa'
          )
        );
        toast.error(res.message || 'Falha ao restaurar empresa.');
        return;
      }
      toast.success(res.message || 'Empresa restaurada com sucesso.');
      setRestoreTarget(null);
      await loadEmpresas();
    } finally {
      setRestoring(false);
    }
  };

  const openDetail = (emp: EmpresaAtiva, tab: SaasDetailTabId = 'visao_geral') => {
    setSelectedInitialTab(tab);
    setSelectedEmpresa(emp);
  };

  const kpis = useMemo(() => {
    const activeList = empresas.filter((e) => !isEmpresaSoftDeleted(e));
    let ativas = 0;
    let emTeste = 0;
    let offline = 0;
    let bloqueadas = 0;
    let suspensas = 0;
    let inadimplentes = 0;
    let canceladas = 0;
    let mrr = 0;
    let emAberto = 0;

    for (const emp of activeList) {
      const op = resolveStatusOperacional(emp);
      const ass = normalizeStatusAssinatura(emp);

      // Operacional (public.empresas.status_operacional)
      if (op === 'ativa') ativas += 1;
      if (op === 'offline') offline += 1;
      if (op === 'bloqueada') bloqueadas += 1;
      if (op === 'suspensa') suspensas += 1;

      // Assinatura / financeiro (public.empresas.status_assinatura)
      if (ass === 'teste') emTeste += 1;
      if (ass === 'atrasada' || ass === 'inadimplente') inadimplentes += 1;
      if (ass === 'cancelada') canceladas += 1;

      if (op !== 'encerrada' && ass !== 'cancelada') {
        mrr += Number(emp.valor_mensalidade) || 0;
      }
      emAberto += Number(emp.total_em_aberto) || 0;
    }

    const arquivadas = empresas.length - activeList.length;
    return {
      total: activeList.length,
      arquivadas,
      ativas,
      emTeste,
      offline,
      bloqueadas,
      suspensas,
      inadimplentes,
      canceladas,
      mrr,
      emAberto,
    };
  }, [empresas]);

  const availablePlans = useMemo(() => {
    const set = new Set<string>();
    for (const e of empresas) {
      if (e.plano_nome) set.add(e.plano_nome);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [empresas]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return empresas.filter((emp) => {
      const isDel = isEmpresaSoftDeleted(emp);
      if (viewTab === 'empresas' && isDel) return false;
      if (viewTab === 'arquivadas' && !isDel) return false;

      const op = resolveStatusOperacional(emp);
      const ass = normalizeStatusAssinatura(emp);
      if (opFilter !== 'todos' && op !== opFilter) return false;
      if (assFilter !== 'todos') {
        if (assFilter === 'inadimplente') {
          if (ass !== 'atrasada' && ass !== 'inadimplente') return false;
        } else if (ass !== assFilter) {
          return false;
        }
      }
      if (
        planoFilter !== 'todos' &&
        String(emp.plano_nome || 'Essencial').toLowerCase() !== planoFilter.toLowerCase()
      ) {
        return false;
      }

      const regDate = String(emp.created_at || emp.data_inicio || '').slice(0, 10);
      if (dateFrom && (!regDate || regDate < dateFrom)) return false;
      if (dateTo && (!regDate || regDate > dateTo)) return false;

      if (!q) return true;
      return (
        emp.nome.toLowerCase().includes(q) ||
        (emp.nome_fantasia || '').toLowerCase().includes(q) ||
        (emp.razao_social || '').toLowerCase().includes(q) ||
        (emp.documento || '').toLowerCase().includes(q) ||
        emp.slug.toLowerCase().includes(q) ||
        (emp.dominio_customizado || '').toLowerCase().includes(q) ||
        (emp.email_contato || '').toLowerCase().includes(q) ||
        (emp.whatsapp_oficial || '').toLowerCase().includes(q)
      );
    });
  }, [empresas, viewTab, opFilter, assFilter, planoFilter, dateFrom, dateTo, search]);

  const clearFilters = () => {
    setSearch('');
    setOpFilter('todos');
    setAssFilter('todos');
    setPlanoFilter('todos');
    setDateFrom('');
    setDateTo('');
  };

  if (authChecking) {
    return (
      <div className="w-full max-w-md mx-auto my-12 rounded-2xl border border-border bg-surface p-6 text-center space-y-2">
        <Loader2 className="w-6 h-6 text-primary animate-spin mx-auto" />
        <p className="text-xs font-semibold text-muted">
          Validando autorização de Superadministrador no banco...
        </p>
      </div>
    );
  }

  if (!isSuperAdmin || !dbAuthorized) {
    return (
      <div className="w-full max-w-xl mx-auto my-8 rounded-2xl border border-rose-200 dark:border-rose-900/50 bg-rose-50/70 dark:bg-rose-950/30 p-6 text-center space-y-2">
        <ShieldAlert className="w-7 h-7 text-rose-600 dark:text-rose-400 mx-auto" />
        <h2 className="font-display text-base font-bold text-ink">
          Acesso restrito ao Superadministrador
        </h2>
        <p className="text-xs text-muted">
          {authDenialReason ||
            'O gerenciamento global de empresas, assinaturas e histórico administrativo é exclusivo do Superadministrador reconhecido pelo banco via eh_super_admin().'}
        </p>
      </div>
    );
  }

  const restoreModalConfig: SaasConfirmActionConfig | null = restoreTarget
    ? {
        title: 'Restaurar empresa',
        subtitle: `${restoreTarget.nome} (${restoreTarget.slug})`,
        description:
          'A empresa será restaurada pela função gerenciar_empresa_saas e voltará a aparecer na aba Empresas com todos os dados e histórico preservados.',
        tone: 'primary',
        requireJustification: false,
        confirmLabel: 'Restaurar Empresa',
      }
    : null;

  return (
    <div className="w-full max-w-full overflow-x-hidden space-y-3">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 min-w-0">
        <div className="min-w-0">
          <h1 className="font-display text-base sm:text-lg font-bold text-ink truncate">
            Empresas / SaaS
          </h1>
          <p className="text-[11px] text-muted truncate">
            Gestão multiempresa, assinaturas, cobranças e auditoria · Em uso:{' '}
            <strong className="text-ink">{activeEmpresa?.nome || '—'}</strong>
          </p>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => void loadEmpresas()}
            title="Atualizar empresas"
            aria-label="Atualizar empresas"
            className="h-8 w-8 rounded-lg border border-border bg-surface text-muted hover:text-ink inline-flex items-center justify-center cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          </button>
          <Button
            variant="gradient"
            size="sm"
            onClick={() => setIsCreateOpen(true)}
            leftIcon={<Plus className="w-3.5 h-3.5" />}
            className="h-8 px-3 text-xs rounded-lg"
          >
            Nova Empresa SaaS
          </Button>
        </div>
      </div>

      {/* Navegação dos módulos SaaS Admin */}
      <div className="flex items-center gap-1.5 p-1 bg-surface border border-border rounded-xl overflow-x-auto whitespace-nowrap">
        {(
          [
            { id: 'empresas', label: 'Empresas', icon: Building2 },
            { id: 'planos', label: 'Planos', icon: Layers },
            { id: 'gateways', label: 'Pagamentos & Gateways', icon: CreditCard },
            { id: 'assinaturas', label: 'Assinaturas', icon: CheckCircle2 },
            { id: 'faturas', label: 'Faturas & Aprovações', icon: Receipt },
          ] as const
        ).map((tab) => {
          const Icon = tab.icon;
          const active = saasSection === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setSaasSection(tab.id)}
              className={`h-8 px-3 rounded-lg text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer shrink-0 transition-colors ${
                active
                  ? 'gema-gradient text-white'
                  : 'text-muted hover:text-ink hover:bg-surface-2'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>

      {saasSection === 'planos' && <SaasPlansManager />}

      {saasSection === 'gateways' && <SaasGatewayConfigPanel />}

      {saasSection === 'assinaturas' && (
        <SaasSubscriptionsPanel
          empresas={empresas}
          onChanged={() => void loadEmpresas()}
        />
      )}

      {saasSection === 'faturas' && (
        <SaasInvoicesPanel
          empresas={empresas}
          currentUserId={currentUserId}
          onChanged={() => void loadEmpresas()}
        />
      )}

      {saasSection === 'empresas' && (
        <>
          {schemaPending && (
        <div className="p-2.5 rounded-lg border border-amber-300 dark:border-amber-800/60 bg-amber-50 dark:bg-amber-950/40 text-xs text-amber-900 dark:text-amber-200 flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0 text-amber-600 dark:text-amber-400" />
          <p>
            As colunas essenciais <code className="font-mono font-semibold">status_operacional</code> ou{' '}
            <code className="font-mono font-semibold">excluida_em</code> não foram retornadas por{' '}
            <code className="font-mono font-semibold">public.empresas</code>. Confira as permissões de leitura do Superadministrador.
          </p>
        </div>
      )}

      <SupabaseErrorAlert error={error} onDismiss={() => setError(null)} />

      {/* 8 KPIs solicitados (operacional vs assinatura estritamente separados) */}
      <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-2">
        <button
          type="button"
          onClick={() => { setViewTab('empresas'); setOpFilter('todos'); setAssFilter('todos'); }}
          className="text-left p-2.5 rounded-xl bg-surface border border-border hover:border-primary/50 cursor-pointer transition-colors"
        >
          <p className="text-[10px] font-semibold uppercase tracking-wide text-muted truncate">Total</p>
          <p className="mt-1 text-xl font-bold font-mono-num text-ink">{kpis.total}</p>
        </button>

        <button
          type="button"
          onClick={() => { setViewTab('empresas'); setOpFilter('ativa'); setAssFilter('todos'); }}
          className="text-left p-2.5 rounded-xl bg-surface border border-emerald-200/70 dark:border-emerald-800/50 hover:border-emerald-400 cursor-pointer transition-colors"
        >
          <div className="flex items-center gap-1 text-[10px] font-semibold uppercase text-emerald-700 dark:text-emerald-400 truncate">
            <CheckCircle2 className="w-3 h-3 shrink-0" /> Ativas
          </div>
          <p className="mt-1 text-xl font-bold font-mono-num text-emerald-600 dark:text-emerald-400">
            {kpis.ativas}
          </p>
        </button>

        <button
          type="button"
          onClick={() => { setViewTab('empresas'); setOpFilter('todos'); setAssFilter('teste'); }}
          className="text-left p-2.5 rounded-xl bg-surface border border-blue-200/70 dark:border-blue-800/50 hover:border-blue-400 cursor-pointer transition-colors"
        >
          <div className="flex items-center gap-1 text-[10px] font-semibold uppercase text-blue-700 dark:text-blue-400 truncate">
            <Clock className="w-3 h-3 shrink-0" /> Em teste
          </div>
          <p className="mt-1 text-xl font-bold font-mono-num text-blue-600 dark:text-blue-400">
            {kpis.emTeste}
          </p>
        </button>

        <button
          type="button"
          onClick={() => { setViewTab('empresas'); setOpFilter('offline'); setAssFilter('todos'); }}
          className="text-left p-2.5 rounded-xl bg-surface border border-slate-300/70 dark:border-slate-700 hover:border-slate-400 cursor-pointer transition-colors"
        >
          <div className="flex items-center gap-1 text-[10px] font-semibold uppercase text-slate-600 dark:text-slate-300 truncate">
            <PowerOff className="w-3 h-3 shrink-0" /> Offline
          </div>
          <p className="mt-1 text-xl font-bold font-mono-num text-slate-700 dark:text-slate-200">
            {kpis.offline}
          </p>
        </button>

        <button
          type="button"
          onClick={() => { setViewTab('empresas'); setOpFilter('bloqueada'); setAssFilter('todos'); }}
          className="text-left p-2.5 rounded-xl bg-surface border border-rose-200/70 dark:border-rose-800/50 hover:border-rose-400 cursor-pointer transition-colors"
        >
          <div className="flex items-center gap-1 text-[10px] font-semibold uppercase text-rose-700 dark:text-rose-400 truncate">
            <Lock className="w-3 h-3 shrink-0" /> Bloqueadas
          </div>
          <p className="mt-1 text-xl font-bold font-mono-num text-rose-600 dark:text-rose-400">
            {kpis.bloqueadas}
          </p>
        </button>

        <button
          type="button"
          onClick={() => { setViewTab('empresas'); setOpFilter('suspensa'); setAssFilter('todos'); }}
          className="text-left p-2.5 rounded-xl bg-surface border border-amber-200/70 dark:border-amber-800/50 hover:border-amber-400 cursor-pointer transition-colors"
        >
          <div className="flex items-center gap-1 text-[10px] font-semibold uppercase text-amber-700 dark:text-amber-400 truncate">
            <PauseCircle className="w-3 h-3 shrink-0" /> Suspensas
          </div>
          <p className="mt-1 text-xl font-bold font-mono-num text-amber-600 dark:text-amber-400">
            {kpis.suspensas}
          </p>
        </button>

        <button
          type="button"
          onClick={() => { setViewTab('empresas'); setOpFilter('todos'); setAssFilter('inadimplente'); }}
          className="text-left p-2.5 rounded-xl bg-surface border border-rose-200/70 dark:border-rose-800/50 hover:border-rose-400 cursor-pointer transition-colors"
        >
          <div className="flex items-center gap-1 text-[10px] font-semibold uppercase text-rose-700 dark:text-rose-400 truncate">
            <AlertTriangle className="w-3 h-3 shrink-0" /> Inadimpl.
          </div>
          <p className="mt-1 text-xl font-bold font-mono-num text-rose-600 dark:text-rose-400">
            {kpis.inadimplentes}
          </p>
        </button>

        <button
          type="button"
          onClick={() => { setViewTab('empresas'); setOpFilter('todos'); setAssFilter('cancelada'); }}
          className="text-left p-2.5 rounded-xl bg-surface border border-border hover:border-primary/50 cursor-pointer transition-colors"
        >
          <div className="flex items-center gap-1 text-[10px] font-semibold uppercase text-muted truncate">
            <Ban className="w-3 h-3 shrink-0" /> Canceladas
          </div>
          <p className="mt-1 text-xl font-bold font-mono-num text-ink">{kpis.canceladas}</p>
        </button>
      </div>

      {/* Resumo MRR */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
        <div className="px-3.5 py-2.5 rounded-xl bg-emerald-500/10 border border-emerald-500/30 flex items-center justify-between">
          <span className="text-[11px] font-semibold text-emerald-800 dark:text-emerald-200">
            MRR Estimado (não encerradas / não canceladas)
          </span>
          <span className="text-base font-bold font-mono-num text-emerald-700 dark:text-emerald-300">
            {formatBRL(kpis.mrr)}
          </span>
        </div>
        <div className="px-3.5 py-2.5 rounded-xl bg-surface border border-border flex items-center justify-between">
          <span className="text-[11px] font-semibold text-muted">
            Faturas em aberto (saas_faturas)
          </span>
          <span className="text-base font-bold font-mono-num text-amber-600 dark:text-amber-400">
            {formatBRL(kpis.emAberto)}
          </span>
        </div>
      </div>

      {/* Abas Empresas / Arquivadas */}
      <div className="flex items-center gap-1.5 p-1 bg-surface border border-border rounded-xl w-fit">
        <button
          type="button"
          onClick={() => setViewTab('empresas')}
          className={`h-8 px-3.5 rounded-lg text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
            viewTab === 'empresas'
              ? 'gema-gradient text-white'
              : 'text-muted hover:text-ink hover:bg-surface-2'
          }`}
        >
          <Building2 className="w-3.5 h-3.5" />
          <span>Empresas ({kpis.total})</span>
        </button>
        <button
          type="button"
          onClick={() => setViewTab('arquivadas')}
          className={`h-8 px-3.5 rounded-lg text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
            viewTab === 'arquivadas'
              ? 'gema-gradient text-white'
              : 'text-muted hover:text-ink hover:bg-surface-2'
          }`}
        >
          <Archive className="w-3.5 h-3.5" />
          <span>Arquivadas ({kpis.arquivadas})</span>
        </button>
      </div>

      {/* Busca e Filtros */}
      <div className="p-3 rounded-xl bg-surface border border-border space-y-2.5">
        <div className="flex flex-col sm:flex-row gap-2">
          <div className="relative flex-1 min-w-0">
            <Search className="w-3.5 h-3.5 text-muted absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Buscar por nome, slug ou domínio personalizado..."
              className="w-full h-9 pl-8 pr-3 bg-surface-2 border border-border rounded-lg text-sm text-ink placeholder:text-muted/70 outline-none focus:border-primary"
            />
          </div>
          <select
            value={opFilter}
            onChange={(e) => setOpFilter(e.target.value)}
            aria-label="Filtrar por situação operacional"
            className="h-9 px-2.5 bg-surface-2 border border-border rounded-lg text-xs text-ink shrink-0"
          >
            <option value="todos">Operacional: Todas</option>
            <option value="ativa">Ativa</option>
            <option value="offline">Offline</option>
            <option value="bloqueada">Bloqueada</option>
            <option value="suspensa">Suspensa</option>
            <option value="encerrada">Encerrada</option>
          </select>
          <select
            value={assFilter}
            onChange={(e) => setAssFilter(e.target.value)}
            aria-label="Filtrar por situação da assinatura"
            className="h-9 px-2.5 bg-surface-2 border border-border rounded-lg text-xs text-ink shrink-0"
          >
            <option value="todos">Assinatura: Todas</option>
            <option value="teste">Em teste</option>
            <option value="ativa">Ativa</option>
            <option value="atrasada">Atrasada</option>
            <option value="inadimplente">Inadimplente / Atrasada</option>
            <option value="cancelada">Cancelada</option>
          </select>
          <button
            type="button"
            onClick={() => setShowAdvancedFilters((v) => !v)}
            className="h-9 px-3 rounded-lg border border-border bg-surface-2 text-xs font-bold text-ink inline-flex items-center justify-center gap-1.5 cursor-pointer hover:border-primary shrink-0"
          >
            <SlidersHorizontal className="w-3.5 h-3.5" />
            Mais
          </button>
          <button
            type="button"
            onClick={clearFilters}
            className="h-9 px-3 rounded-lg border border-border text-xs font-semibold text-muted hover:text-ink cursor-pointer shrink-0"
          >
            Limpar
          </button>
        </div>

        {(showAdvancedFilters || planoFilter !== 'todos' || dateFrom || dateTo) && (
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 pt-2 border-t border-border">
            <select
              value={planoFilter}
              onChange={(e) => setPlanoFilter(e.target.value)}
              aria-label="Filtrar por plano"
              className="h-9 px-2.5 bg-surface-2 border border-border rounded-lg text-xs text-ink"
            >
              <option value="todos">Plano: Todos</option>
              {availablePlans.map((pl) => (
                <option key={pl} value={pl}>{pl}</option>
              ))}
            </select>

            <input
              type="date"
              value={dateFrom}
              onChange={(e) => setDateFrom(e.target.value)}
              title="Cadastrada a partir de"
              aria-label="Cadastrada a partir de"
              className="h-9 px-2.5 bg-surface-2 border border-border rounded-lg text-xs font-mono text-ink"
            />
            <input
              type="date"
              value={dateTo}
              onChange={(e) => setDateTo(e.target.value)}
              title="Cadastrada até"
              aria-label="Cadastrada até"
              className="h-9 px-2.5 bg-surface-2 border border-border rounded-lg text-xs font-mono text-ink"
            />
          </div>
        )}
      </div>

      {/* Lista de empresas */}
      {loading ? (
        <div className="space-y-2">
          {[1, 2, 3].map((i) => (
            <SkeletonBlock key={i} className="h-28 w-full rounded-xl" />
          ))}
        </div>
      ) : filtered.length === 0 ? (
        <EmptyState
          icon={viewTab === 'arquivadas' ? <Archive className="w-5 h-5" /> : <Building2 className="w-5 h-5" />}
          title={
            viewTab === 'arquivadas'
              ? 'Nenhuma empresa arquivada'
              : 'Nenhuma empresa encontrada'
          }
          description={
            viewTab === 'arquivadas'
              ? 'Empresas excluídas logicamente aparecerão aqui com opção de restauração.'
              : 'Ajuste os filtros ou clique em "Nova Empresa SaaS" para provisionar uma conta.'
          }
        />
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-2.5 pb-16">
          {filtered.map((emp) => {
            const opBadge = getOperacionalBadge(resolveStatusOperacional(emp));
            const assBadge = getAssinaturaBadge(normalizeStatusAssinatura(emp));
            const isCurrent = activeEmpresa?.slug === emp.slug;
            const isDel = isEmpresaSoftDeleted(emp);
            const storeUrl = getEmpresaStoreUrl(emp.slug);
            const vencDisplay = emp.proximo_vencimento
              ? formatDateDDMMYYYY(emp.proximo_vencimento)
              : '—';
            const cadastroDisplay = emp.created_at
              ? formatDateDDMMYYYY(emp.created_at)
              : '—';

            return (
              <div
                key={emp.id}
                className={`p-3.5 rounded-xl border bg-surface space-y-3 transition-colors ${
                  isDel
                    ? 'opacity-85 border-dashed border-rose-300 dark:border-rose-800'
                    : isCurrent
                      ? 'border-primary ring-1 ring-primary/20'
                      : 'border-border hover:border-primary/40'
                }`}
              >
                <div className="flex items-start justify-between gap-2 min-w-0">
                  <div className="flex items-center gap-2.5 min-w-0">
                    {emp.logo_url ? (
                      <img
                        src={emp.logo_url}
                        alt={emp.nome}
                        className="w-11 h-11 rounded-xl object-cover border border-border shrink-0 bg-surface-2"
                      />
                    ) : (
                      <div
                        className="w-11 h-11 rounded-xl border border-border shrink-0 flex items-center justify-center text-white font-bold text-sm"
                        style={{
                          background: `linear-gradient(135deg, ${emp.cor_primaria || '#4B0BDB'}, ${emp.cor_secundaria || '#24105F'})`,
                        }}
                      >
                        {(emp.nome || 'E').slice(0, 2).toUpperCase()}
                      </div>
                    )}

                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <h2 className="text-sm font-bold text-ink truncate">{emp.nome}</h2>
                        <span className="text-[10px] font-mono text-muted px-1.5 py-0.5 rounded bg-surface-2 border border-border/60">
                          {emp.slug}
                        </span>
                        {isCurrent && (
                          <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-primary-soft text-primary">
                            Em Uso
                          </span>
                        )}
                        {isDel && (
                          <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-rose-100 dark:bg-rose-950 text-rose-700 dark:text-rose-300">
                            Arquivada
                          </span>
                        )}
                      </div>
                      <div className="flex items-center gap-1.5 text-[11px] text-muted mt-0.5 min-w-0">
                        <span className="font-mono truncate">
                          {emp.dominio_customizado || `${emp.slug}.lojaky.com.br`}
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            void copyText(`card-store-${emp.id}`, storeUrl, 'Link da loja')
                          }
                          title="Copiar link da loja"
                          className="text-muted hover:text-primary cursor-pointer shrink-0"
                        >
                          {copiedKey === `card-store-${emp.id}` ? (
                            <Check className="w-3 h-3 text-emerald-500" />
                          ) : (
                            <Copy className="w-3 h-3" />
                          )}
                        </button>
                        <a
                          href={storeUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          title="Abrir loja em nova aba"
                          className="text-muted hover:text-primary shrink-0"
                        >
                          <ExternalLink className="w-3 h-3" />
                        </a>
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-col items-end gap-1 shrink-0">
                    <span
                      className={`text-[10px] font-bold px-2 py-0.5 rounded-md border ${opBadge.className}`}
                      title="Situação operacional (status_operacional)"
                    >
                      Op: {opBadge.shortLabel}
                    </span>
                    <span
                      className={`text-[10px] font-bold px-2 py-0.5 rounded-md border ${assBadge.className}`}
                      title="Situação da assinatura (status_assinatura)"
                    >
                      Ass: {assBadge.shortLabel}
                    </span>
                  </div>
                </div>

                <div className="grid grid-cols-3 gap-1.5 text-xs">
                  <div className="p-2 rounded-lg bg-surface-2 border border-border/60">
                    <p className="text-[10px] text-muted font-medium truncate">Valor mensal</p>
                    <p className="font-bold font-mono-num text-ink truncate">
                      {formatBRL(Number(emp.valor_mensalidade) || 0)}
                    </p>
                  </div>
                  <div className="p-2 rounded-lg bg-surface-2 border border-border/60">
                    <p className="text-[10px] text-muted font-medium truncate">Próx. vencimento</p>
                    <p className="font-bold font-mono-num text-ink truncate">{vencDisplay}</p>
                  </div>
                  <div className="p-2 rounded-lg bg-surface-2 border border-border/60">
                    <p className="text-[10px] text-muted font-medium truncate flex items-center gap-1">
                      <Calendar className="w-2.5 h-2.5 shrink-0" /> Cadastro
                    </p>
                    <p className="font-bold font-mono-num text-ink truncate">{cadastroDisplay}</p>
                  </div>
                </div>

                {isDel && emp.motivo_exclusao && (
                  <p className="text-[11px] text-rose-700 dark:text-rose-300 bg-rose-50/70 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-800/60 rounded-lg px-2.5 py-1.5">
                    <strong>Motivo do arquivamento:</strong> {emp.motivo_exclusao}
                  </p>
                )}

                <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                  {isDel ? (
                    <button
                      type="button"
                      onClick={() => setRestoreTarget(emp)}
                      className="flex-1 min-w-[110px] h-8 px-2.5 rounded-lg text-xs font-bold bg-emerald-600/10 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30 hover:bg-emerald-600/20 inline-flex items-center justify-center gap-1 cursor-pointer"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      Restaurar
                    </button>
                  ) : (
                    <button
                      type="button"
                      disabled={isCurrent || switchingSlug === emp.slug}
                      onClick={() => void handleSwitchTenant(emp)}
                      className={`flex-1 min-w-[90px] h-8 px-2 rounded-lg text-xs font-bold inline-flex items-center justify-center gap-1 border transition-colors cursor-pointer disabled:opacity-60 disabled:cursor-default ${
                        isCurrent
                          ? 'bg-primary-soft text-primary border-primary/30'
                          : 'bg-surface-2 text-ink border-border hover:border-primary hover:text-primary'
                      }`}
                    >
                      <ArrowLeftRight className="w-3.5 h-3.5" />
                      {isCurrent ? 'Ativa' : switchingSlug === emp.slug ? '...' : 'Alternar'}
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => openDetail(emp, 'visao_geral')}
                    className="flex-1 min-w-[90px] h-8 px-2 rounded-lg text-xs font-bold bg-surface-2 text-ink border border-border hover:border-primary hover:text-primary inline-flex items-center justify-center gap-1 cursor-pointer"
                  >
                    <Settings2 className="w-3.5 h-3.5" />
                    Gerenciar
                  </button>

                  <button
                    type="button"
                    onClick={() => openDetail(emp, 'pagamentos')}
                    className="flex-1 min-w-[90px] h-8 px-2 rounded-lg text-xs font-bold bg-surface-2 text-ink border border-border hover:border-primary hover:text-primary inline-flex items-center justify-center gap-1 cursor-pointer"
                  >
                    <Receipt className="w-3.5 h-3.5" />
                    Faturas
                  </button>

                  <button
                    type="button"
                    onClick={() => openDetail(emp, 'historico')}
                    className="h-8 w-8 rounded-lg bg-surface-2 text-muted border border-border hover:border-primary hover:text-primary inline-flex items-center justify-center cursor-pointer shrink-0"
                    title="Histórico administrativo"
                    aria-label="Histórico administrativo"
                  >
                    <History className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
        </>
      )}

      {/* Modal: Nova Empresa SaaS */}
      <SaasCreateCompanyModal
        open={isCreateOpen}
        onClose={() => setIsCreateOpen(false)}
        onCreated={async (summary) => {
          setCreatedAccess(summary);
          await loadEmpresas();
        }}
      />

      {/* Modal: Resumo Pós-Criação */}
      <ModalShell
        open={Boolean(createdAccess)}
        onClose={() => setCreatedAccess(null)}
        title="Empresa criada com sucesso!"
        subtitle="Dados prontos para enviar ao administrador da empresa"
        icon={<CheckCircle2 className="w-5 h-5" />}
        headerTone="gradient"
        maxWidth="md"
      >
        {createdAccess && (
          <div className="p-4 space-y-3">
            <div className="p-3 rounded-xl bg-surface-2 border border-border text-xs space-y-1.5 font-mono">
              <p className="font-sans font-bold text-ink text-sm">
                {createdAccess.empresaNome}
              </p>
              <p className="truncate">
                <span className="font-sans text-muted">Loja: </span>
                {getEmpresaStoreUrl(createdAccess.slug)}
              </p>
              <p className="truncate">
                <span className="font-sans text-muted">Painel: </span>
                {getEmpresaPanelUrl(createdAccess.slug)}
              </p>
              <p className="truncate">
                <span className="font-sans text-muted">E-mail: </span>
                {createdAccess.email}
              </p>
              <p>
                <span className="font-sans text-muted">Senha provisória: </span>
                <strong className="text-primary">{createdAccess.senhaProvisoria}</strong>
              </p>
            </div>
            {createdAccess.authStatusMsg && (
              <p
                className={`text-[11px] rounded-lg px-3 py-2 border leading-relaxed ${
                  createdAccess.authOk
                    ? 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-200 border-emerald-200 dark:border-emerald-800/60'
                    : 'bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-200 border-amber-200 dark:border-amber-800/60'
                }`}
              >
                {createdAccess.authStatusMsg}
              </p>
            )}
            <div className="flex flex-col sm:flex-row gap-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => setCreatedAccess(null)}
                className="flex-1"
              >
                Fechar
              </Button>
              <button
                type="button"
                onClick={() => {
                  const msg = buildWhatsAppAccessMessage({
                    empresaNome: createdAccess.empresaNome,
                    slug: createdAccess.slug,
                    email: createdAccess.email,
                    senhaProvisoria: createdAccess.senhaProvisoria,
                    dominioCustomizado: createdAccess.dominioCustomizado || null,
                  });
                  void copyText('created-wa-copy', msg, 'Dados de acesso (WhatsApp)');
                }}
                className="flex-[2] h-10 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold inline-flex items-center justify-center gap-2 cursor-pointer"
              >
                {copiedKey === 'created-wa-copy' ? (
                  <Check className="w-4 h-4" />
                ) : (
                  <MessageCircle className="w-4 h-4" />
                )}
                Copiar dados de acesso (WhatsApp)
              </button>
            </div>
          </div>
        )}
      </ModalShell>

      {/* Tela completa de detalhes com 7 abas */}
      <SaasCompanyDetailOverlay
        empresa={selectedEmpresa}
        initialTab={selectedInitialTab}
        isCurrentActive={Boolean(selectedEmpresa && activeEmpresa?.slug === selectedEmpresa.slug)}
        onClose={() => setSelectedEmpresa(null)}
        onSwitchTenant={handleSwitchTenant}
        onChanged={async () => {
          await loadEmpresas();
          if (selectedEmpresa && activeEmpresa?.id === selectedEmpresa.id) {
            await refreshEmpresa();
          }
        }}
      />

      {/* Modal de confirmação para restaurar empresa direto da aba Arquivadas */}
      <SaasConfirmActionModal
        config={restoreModalConfig}
        loading={restoring}
        onClose={() => !restoring && setRestoreTarget(null)}
        onConfirm={handleConfirmDirectRestore}
      />
    </div>
  );
};
