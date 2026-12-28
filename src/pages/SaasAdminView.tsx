import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowLeftRight,
  Building2,
  CheckCircle2,
  Clock,
  CreditCard,
  Plus,
  Receipt,
  RefreshCw,
  Search,
  Settings2,
  ShieldAlert,
} from 'lucide-react';
import toast from 'react-hot-toast';
import {
  atualizarEmpresaSaas,
  criarEmpresaSaas,
  fetchSaasFaturas,
  fetchTodasEmpresas,
  registrarPagamentoSaas,
} from '../lib/saasAdminApi';
import { formatarDataBR, formatBRL, getHojeLocalISO } from '../lib/format';
import { useEmpresaAtiva } from '../contexts/EmpresaContext';
import type {
  EmpresaAtiva,
  EmpresaStatusAssinatura,
  ModulosAtivos,
  SaasFatura,
} from '../types/gema';
import {
  extractSupabaseError,
  SupabaseErrorAlert,
  SupabaseErrorState,
} from '../components/SupabaseErrorAlert';
import { Button } from '../components/ui/Button';
import { FullScreenDetailOverlay } from '../components/ui/FullScreenDetailOverlay';
import { ModalShell } from '../components/ui/Modal';
import { EmptyState } from '../components/ui/EmptyState';
import { SkeletonBlock } from '../components/ui/Skeleton';

interface SaasAdminViewProps {
  refreshTrigger: number;
  onTenantSwitched?: () => void;
}

const MODULE_OPTIONS: Array<{ key: keyof ModulosAtivos; label: string }> = [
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
];

const DEFAULT_NEW_MODULES: ModulosAtivos = {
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

function slugify(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function getStatusBadge(status?: string | null): {
  label: string;
  className: string;
} {
  switch (String(status || '').toLowerCase()) {
    case 'ativa':
      return {
        label: 'Ativa',
        className:
          'bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800/60',
      };
    case 'teste':
      return {
        label: 'Em Teste',
        className:
          'bg-blue-50 dark:bg-blue-950/50 text-blue-700 dark:text-blue-300 border-blue-200 dark:border-blue-800/60',
      };
    case 'atrasada':
      return {
        label: 'Atrasada',
        className:
          'bg-amber-50 dark:bg-amber-950/50 text-amber-700 dark:text-amber-300 border-amber-200 dark:border-amber-800/60',
      };
    case 'bloqueada':
      return {
        label: 'Bloqueada',
        className:
          'bg-rose-50 dark:bg-rose-950/50 text-rose-700 dark:text-rose-300 border-rose-200 dark:border-rose-800/60',
      };
    default:
      return {
        label: status || '—',
        className: 'bg-surface-2 text-muted border-border',
      };
  }
}

function getFaturaStatusBadge(status?: string | null): {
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
        className: 'bg-surface-2 text-muted border-border',
      };
    default:
      return {
        label: status || '—',
        className: 'bg-surface-2 text-muted border-border',
      };
  }
}

export const SaasAdminView: React.FC<SaasAdminViewProps> = ({
  refreshTrigger,
  onTenantSwitched,
}) => {
  const { empresa: activeEmpresa, switchEmpresa, refreshEmpresa } = useEmpresaAtiva();

  const [empresas, setEmpresas] = useState<EmpresaAtiva[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('todos');
  const [error, setError] = useState<SupabaseErrorState | null>(null);
  const [switchingSlug, setSwitchingSlug] = useState<string | null>(null);

  // Create modal
  const [isCreateOpen, setIsCreateOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<SupabaseErrorState | null>(null);
  const [newNome, setNewNome] = useState('');
  const [newSlug, setNewSlug] = useState('');
  const [slugTouched, setSlugTouched] = useState(false);
  const [newWhatsapp, setNewWhatsapp] = useState('');
  const [newChavePix, setNewChavePix] = useState('');
  const [newCorPrimaria, setNewCorPrimaria] = useState('#4B0BDB');
  const [newCorSecundaria, setNewCorSecundaria] = useState('#24105F');
  const [newSeoTitulo, setNewSeoTitulo] = useState('');
  const [newSeoDescricao, setNewSeoDescricao] = useState('');
  const [newValorMensalidade, setNewValorMensalidade] = useState('149.90');
  const [newDiasTeste, setNewDiasTeste] = useState('7');
  const [newModulos, setNewModulos] = useState<ModulosAtivos>({ ...DEFAULT_NEW_MODULES });
  const [newDonoNome, setNewDonoNome] = useState('');
  const [newDonoEmail, setNewDonoEmail] = useState('');
  const [newDonoSlug, setNewDonoSlug] = useState('');
  const [donoSlugTouched, setDonoSlugTouched] = useState(false);

  // Company detail overlay (Config + Faturas)
  const [selectedEmpresa, setSelectedEmpresa] = useState<EmpresaAtiva | null>(null);
  const [detailTab, setDetailTab] = useState<'faturas' | 'config'>('faturas');
  const [faturas, setFaturas] = useState<SaasFatura[]>([]);
  const [loadingFaturas, setLoadingFaturas] = useState(false);
  const [detailError, setDetailError] = useState<SupabaseErrorState | null>(null);

  // Edit config fields
  const [editNome, setEditNome] = useState('');
  const [editLogoUrl, setEditLogoUrl] = useState('');
  const [editFaviconUrl, setEditFaviconUrl] = useState('');
  const [editCorPrimaria, setEditCorPrimaria] = useState('#4B0BDB');
  const [editCorSecundaria, setEditCorSecundaria] = useState('#24105F');
  const [editSeoTitulo, setEditSeoTitulo] = useState('');
  const [editSeoDescricao, setEditSeoDescricao] = useState('');
  const [editSeoImagemUrl, setEditSeoImagemUrl] = useState('');
  const [editWhatsapp, setEditWhatsapp] = useState('');
  const [editChavePix, setEditChavePix] = useState('');
  const [editStatus, setEditStatus] = useState<EmpresaStatusAssinatura>('ativa');
  const [editValorMensalidade, setEditValorMensalidade] = useState('0');
  const [editProximoVencimento, setEditProximoVencimento] = useState('');
  const [editModulos, setEditModulos] = useState<ModulosAtivos>({});
  const [savingConfig, setSavingConfig] = useState(false);

  // Pay invoice modal
  const [payingFatura, setPayingFatura] = useState<SaasFatura | null>(null);
  const [payForma, setPayForma] = useState('pix');
  const [payData, setPayData] = useState(getHojeLocalISO());
  const [payingSubmitting, setPayingSubmitting] = useState(false);

  const loadEmpresas = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetchTodasEmpresas();
      if (res.error) {
        setError(extractSupabaseError(res.error, 'Erro ao carregar empresas SaaS'));
        return;
      }
      setError(null);
      setEmpresas(res.data);
      if (selectedEmpresa) {
        const refreshed = res.data.find((e) => e.id === selectedEmpresa.id);
        if (refreshed) setSelectedEmpresa(refreshed);
      }
    } catch (err: any) {
      setError(extractSupabaseError(err, 'Erro ao carregar empresas SaaS'));
    } finally {
      setLoading(false);
    }
  }, [selectedEmpresa]);

  useEffect(() => {
    void loadEmpresas();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refreshTrigger]);

  const loadFaturasFor = useCallback(async (empresaId: string) => {
    setLoadingFaturas(true);
    setDetailError(null);
    try {
      const res = await fetchSaasFaturas(empresaId);
      if (res.error) {
        setDetailError(extractSupabaseError(res.error, 'Erro ao carregar faturas'));
        setFaturas([]);
        return;
      }
      setFaturas(res.data);
    } catch (err: any) {
      setDetailError(extractSupabaseError(err, 'Erro ao carregar faturas'));
    } finally {
      setLoadingFaturas(false);
    }
  }, []);

  const openDetail = (emp: EmpresaAtiva, tab: 'faturas' | 'config' = 'faturas') => {
    setSelectedEmpresa(emp);
    setDetailTab(tab);
    setDetailError(null);
    setEditNome(emp.nome || '');
    setEditLogoUrl(emp.logo_url || '');
    setEditFaviconUrl(emp.favicon_url || '');
    setEditCorPrimaria(emp.cor_primaria || '#4B0BDB');
    setEditCorSecundaria(emp.cor_secundaria || '#24105F');
    setEditSeoTitulo(emp.seo_titulo || '');
    setEditSeoDescricao(emp.seo_descricao || '');
    setEditSeoImagemUrl(emp.seo_imagem_url || '');
    setEditWhatsapp(emp.whatsapp_oficial || '');
    setEditChavePix(emp.chave_pix || '');
    const st = String(emp.status_assinatura || 'ativa').toLowerCase();
    setEditStatus(
      st === 'teste' || st === 'ativa' || st === 'atrasada' || st === 'bloqueada'
        ? st
        : 'ativa'
    );
    setEditValorMensalidade(String(Number(emp.valor_mensalidade) || 0));
    setEditProximoVencimento(emp.proximo_vencimento || '');
    setEditModulos({ ...(emp.modulos_ativos || {}) });
    void loadFaturasFor(emp.id);
  };

  const openCreateModal = () => {
    setNewNome('');
    setNewSlug('');
    setSlugTouched(false);
    setNewWhatsapp('');
    setNewChavePix('');
    setNewCorPrimaria('#4B0BDB');
    setNewCorSecundaria('#24105F');
    setNewSeoTitulo('');
    setNewSeoDescricao('');
    setNewValorMensalidade('149.90');
    setNewDiasTeste('7');
    setNewModulos({ ...DEFAULT_NEW_MODULES });
    setNewDonoNome('');
    setNewDonoEmail('');
    setNewDonoSlug('');
    setDonoSlugTouched(false);
    setCreateError(null);
    setIsCreateOpen(true);
  };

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

  const handleCreateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanSlug = slugify(newSlug || newNome);
    const cleanDonoSlug = slugify(newDonoSlug || newDonoNome);

    if (!newNome.trim() || !cleanSlug) {
      toast.error('Informe o nome e o slug da empresa.');
      return;
    }
    if (!newDonoNome.trim() || !newDonoEmail.trim().includes('@') || !cleanDonoSlug) {
      toast.error('Preencha nome, e-mail válido e slug do dono da empresa.');
      return;
    }

    const mensalidade = Number(String(newValorMensalidade).replace(',', '.'));
    if (Number.isNaN(mensalidade) || mensalidade < 0) {
      toast.error('Informe um valor de mensalidade válido.');
      return;
    }

    setCreating(true);
    setCreateError(null);
    try {
      const res = await criarEmpresaSaas({
        p_nome: newNome.trim(),
        p_slug: cleanSlug,
        p_whatsapp: newWhatsapp.trim() || null,
        p_chave_pix: newChavePix.trim() || null,
        p_cor_primaria: newCorPrimaria.trim() || '#4B0BDB',
        p_cor_secundaria: newCorSecundaria.trim() || '#24105F',
        p_seo_titulo: newSeoTitulo.trim() || newNome.trim(),
        p_seo_descricao: newSeoDescricao.trim() || null,
        p_valor_mensalidade: mensalidade,
        p_dias_teste: Math.max(0, parseInt(newDiasTeste, 10) || 0),
        p_modulos: newModulos,
        p_dono_nome: newDonoNome.trim(),
        p_dono_email: newDonoEmail.trim().toLowerCase(),
        p_dono_slug: cleanDonoSlug,
      });

      if (!res.ok) {
        setCreateError(extractSupabaseError(res.error, 'Erro ao criar empresa SaaS'));
        return;
      }

      toast.success(`Empresa "${newNome.trim()}" criada com sucesso!`);
      setIsCreateOpen(false);
      await loadEmpresas();
    } catch (err: any) {
      setCreateError(extractSupabaseError(err, 'Erro ao criar empresa SaaS'));
    } finally {
      setCreating(false);
    }
  };

  const handleSaveConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedEmpresa) return;

    const mensalidade = Number(String(editValorMensalidade).replace(',', '.'));
    if (Number.isNaN(mensalidade) || mensalidade < 0) {
      toast.error('Valor de mensalidade inválido.');
      return;
    }

    setSavingConfig(true);
    setDetailError(null);
    try {
      const res = await atualizarEmpresaSaas(selectedEmpresa.id, {
        nome: editNome.trim(),
        logo_url: editLogoUrl.trim() || null,
        favicon_url: editFaviconUrl.trim() || null,
        cor_primaria: editCorPrimaria.trim() || '#4B0BDB',
        cor_secundaria: editCorSecundaria.trim() || '#24105F',
        seo_titulo: editSeoTitulo.trim() || null,
        seo_descricao: editSeoDescricao.trim() || null,
        seo_imagem_url: editSeoImagemUrl.trim() || null,
        whatsapp_oficial: editWhatsapp.trim() || null,
        chave_pix: editChavePix.trim() || null,
        status_assinatura: editStatus,
        valor_mensalidade: mensalidade,
        proximo_vencimento: editProximoVencimento || null,
        modulos_ativos: editModulos,
      });

      if (!res.ok) {
        setDetailError(extractSupabaseError(res.error, 'Erro ao salvar configurações'));
        return;
      }

      toast.success('Configurações da empresa salvas!');
      await loadEmpresas();
      if (activeEmpresa?.id === selectedEmpresa.id) {
        await refreshEmpresa();
      }
    } catch (err: any) {
      setDetailError(extractSupabaseError(err, 'Erro ao salvar configurações'));
    } finally {
      setSavingConfig(false);
    }
  };

  const handleConfirmPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!payingFatura || !selectedEmpresa) return;
    if (!payData) {
      toast.error('Informe a data do pagamento.');
      return;
    }

    setPayingSubmitting(true);
    try {
      const res = await registrarPagamentoSaas({
        p_fatura_id: payingFatura.id,
        p_forma_pagamento: payForma,
        p_data_pagamento: payData,
      });

      if (!res.ok) {
        setDetailError(
          extractSupabaseError(res.error, 'Erro ao registrar pagamento da fatura')
        );
        return;
      }

      toast.success('Pagamento registrado com sucesso!');
      setPayingFatura(null);
      await Promise.all([loadFaturasFor(selectedEmpresa.id), loadEmpresas()]);
    } catch (err: any) {
      setDetailError(extractSupabaseError(err, 'Erro ao registrar pagamento'));
    } finally {
      setPayingSubmitting(false);
    }
  };

  const kpis = useMemo(() => {
    let ativas = 0;
    let emTeste = 0;
    let atrasadasOuBloqueadas = 0;
    let mrr = 0;

    for (const emp of empresas) {
      const st = String(emp.status_assinatura || '').toLowerCase();
      if (st === 'ativa') ativas += 1;
      else if (st === 'teste') emTeste += 1;
      else if (st === 'atrasada' || st === 'bloqueada') atrasadasOuBloqueadas += 1;

      if (st !== 'bloqueada') {
        mrr += Number(emp.valor_mensalidade) || 0;
      }
    }

    return {
      total: empresas.length,
      ativas,
      emTeste,
      atrasadasOuBloqueadas,
      mrr,
    };
  }, [empresas]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return empresas.filter((emp) => {
      const st = String(emp.status_assinatura || '').toLowerCase();
      if (statusFilter !== 'todos' && st !== statusFilter) return false;
      if (!q) return true;
      return (
        emp.nome.toLowerCase().includes(q) ||
        emp.slug.toLowerCase().includes(q) ||
        (emp.whatsapp_oficial || '').toLowerCase().includes(q)
      );
    });
  }, [empresas, search, statusFilter]);

  return (
    <div className="w-full max-w-full overflow-x-hidden space-y-3">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 min-w-0">
        <div className="min-w-0">
          <h1 className="font-display text-base sm:text-lg font-bold text-ink truncate">
            Empresas / SaaS
          </h1>
          <p className="text-[11px] text-muted truncate">
            Gestão multi-tenant, planos, white-label e faturas · Ativa:{' '}
            <strong className="text-ink">{activeEmpresa?.nome || 'Sabor Caipira'}</strong>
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
            onClick={openCreateModal}
            leftIcon={<Plus className="w-3.5 h-3.5" />}
            className="h-8 px-3 text-xs rounded-lg"
          >
            Nova Empresa SaaS
          </Button>
        </div>
      </div>

      <SupabaseErrorAlert error={error} onDismiss={() => setError(null)} />

      {/* KPI Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
        <div className="p-3 rounded-xl bg-surface border border-border">
          <p className="text-[10px] font-semibold uppercase tracking-wide text-muted">
            Total Empresas
          </p>
          <p className="mt-1 text-xl font-bold font-mono-num text-ink">{kpis.total}</p>
        </div>
        <div className="p-3 rounded-xl bg-surface border border-emerald-200/70 dark:border-emerald-800/50">
          <div className="flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wide text-emerald-700 dark:text-emerald-400">
            <CheckCircle2 className="w-3 h-3" />
            Ativas
          </div>
          <p className="mt-1 text-xl font-bold font-mono-num text-emerald-600 dark:text-emerald-400">
            {kpis.ativas}
          </p>
        </div>
        <div className="p-3 rounded-xl bg-surface border border-blue-200/70 dark:border-blue-800/50">
          <div className="flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wide text-blue-700 dark:text-blue-400">
            <Clock className="w-3 h-3" />
            Em Teste
          </div>
          <p className="mt-1 text-xl font-bold font-mono-num text-blue-600 dark:text-blue-400">
            {kpis.emTeste}
          </p>
        </div>
        <div className="p-3 rounded-xl bg-surface border border-rose-200/70 dark:border-rose-800/50">
          <div className="flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wide text-rose-700 dark:text-rose-400">
            <ShieldAlert className="w-3 h-3" />
            Atraso / Bloq.
          </div>
          <p className="mt-1 text-xl font-bold font-mono-num text-rose-600 dark:text-rose-400">
            {kpis.atrasadasOuBloqueadas}
          </p>
        </div>
        <div className="col-span-2 sm:col-span-1 p-3 rounded-xl bg-emerald-500/10 border border-emerald-500/30">
          <p className="text-[10px] font-semibold uppercase tracking-wide text-emerald-700 dark:text-emerald-300">
            MRR Estimado
          </p>
          <p className="mt-1 text-lg font-bold font-mono-num text-emerald-700 dark:text-emerald-300 truncate">
            {formatBRL(kpis.mrr)}
          </p>
        </div>
      </div>

      {/* Filters + Search */}
      <div className="flex flex-col sm:flex-row sm:items-center gap-1.5 min-w-0">
        <div className="flex items-center gap-1 overflow-x-auto shrink-0">
          {[
            { id: 'todos', label: `Todas (${empresas.length})` },
            { id: 'ativa', label: `Ativas (${kpis.ativas})` },
            { id: 'teste', label: `Teste (${kpis.emTeste})` },
            { id: 'atrasada', label: 'Atrasadas' },
            { id: 'bloqueada', label: 'Bloqueadas' },
          ].map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setStatusFilter(tab.id)}
              className={`h-7 px-2.5 rounded-lg text-[11px] font-bold transition-colors whitespace-nowrap shrink-0 cursor-pointer border ${
                statusFilter === tab.id
                  ? 'gema-gradient text-white border-transparent'
                  : 'bg-surface text-muted border-border hover:text-ink'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="relative flex-1 min-w-0">
          <Search className="w-3.5 h-3.5 text-muted absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Buscar empresa por nome, slug ou WhatsApp..."
            className="w-full min-w-0 h-9 pl-8 pr-3 bg-surface border border-border rounded-lg text-base sm:text-sm text-ink placeholder:text-muted/70 outline-none focus:border-primary"
          />
        </div>
      </div>

      {/* Companies List */}
      {loading ? (
        <div className="space-y-2">
          {[1, 2, 3].map((i) => (
            <SkeletonBlock key={i} className="h-24 w-full rounded-xl" />
          ))}
        </div>
      ) : filtered.length === 0 ? (
        <EmptyState
          icon={<Building2 className="w-5 h-5" />}
          title="Nenhuma empresa encontrada"
          description='Clique em "Nova Empresa SaaS" para provisionar uma nova conta.'
        />
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-2.5 pb-16">
          {filtered.map((emp) => {
            const stBadge = getStatusBadge(emp.status_assinatura);
            const isCurrent = activeEmpresa?.slug === emp.slug;
            const enabledModulesCount = Object.values(emp.modulos_ativos || {}).filter(
              Boolean
            ).length;

            return (
              <div
                key={emp.id}
                className={`p-3.5 rounded-xl border bg-surface space-y-3 transition-colors ${
                  isCurrent
                    ? 'border-primary ring-1 ring-primary/20'
                    : 'border-border hover:border-primary/40'
                }`}
              >
                <div className="flex items-start justify-between gap-2.5 min-w-0">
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
                        {isCurrent && (
                          <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-primary-soft text-primary">
                            Em Uso
                          </span>
                        )}
                      </div>
                      <div className="flex items-center gap-1.5 text-[11px] text-muted mt-0.5">
                        <span className="font-mono-num">{emp.slug}</span>
                        <span>•</span>
                        <span
                          className="inline-block w-2.5 h-2.5 rounded-full border border-border"
                          style={{ backgroundColor: emp.cor_primaria || '#4B0BDB' }}
                          title={`Cor primária: ${emp.cor_primaria || '#4B0BDB'}`}
                        />
                        <span
                          className="inline-block w-2.5 h-2.5 rounded-full border border-border"
                          style={{ backgroundColor: emp.cor_secundaria || '#24105F' }}
                          title={`Cor secundária: ${emp.cor_secundaria || '#24105F'}`}
                        />
                      </div>
                    </div>
                  </div>

                  <span
                    className={`text-[10px] font-bold px-2 py-0.5 rounded-md border shrink-0 ${stBadge.className}`}
                  >
                    {stBadge.label}
                  </span>
                </div>

                <div className="grid grid-cols-3 gap-2 text-xs">
                  <div className="p-2 rounded-lg bg-surface-2 border border-border/60">
                    <p className="text-[10px] text-muted font-medium">Mensalidade</p>
                    <p className="font-bold font-mono-num text-ink truncate">
                      {formatBRL(Number(emp.valor_mensalidade) || 0)}
                    </p>
                  </div>
                  <div className="p-2 rounded-lg bg-surface-2 border border-border/60">
                    <p className="text-[10px] text-muted font-medium">Próx. Venc.</p>
                    <p className="font-bold font-mono-num text-ink truncate">
                      {emp.proximo_vencimento ? formatarDataBR(emp.proximo_vencimento) : '—'}
                    </p>
                  </div>
                  <div className="p-2 rounded-lg bg-surface-2 border border-border/60">
                    <p className="text-[10px] text-muted font-medium">Módulos</p>
                    <p className="font-bold font-mono-num text-ink">
                      {enabledModulesCount || MODULE_OPTIONS.length} ativos
                    </p>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                  <button
                    type="button"
                    disabled={isCurrent || switchingSlug === emp.slug}
                    onClick={() => void handleSwitchTenant(emp)}
                    className={`flex-1 min-w-[110px] h-8 px-2.5 rounded-lg text-xs font-bold inline-flex items-center justify-center gap-1.5 border transition-colors cursor-pointer disabled:opacity-60 disabled:cursor-default ${
                      isCurrent
                        ? 'bg-primary-soft text-primary border-primary/30'
                        : 'bg-surface-2 text-ink border-border hover:border-primary hover:text-primary'
                    }`}
                  >
                    <ArrowLeftRight className="w-3.5 h-3.5" />
                    {isCurrent
                      ? 'Ativa'
                      : switchingSlug === emp.slug
                        ? 'Alternando...'
                        : 'Alternar'}
                  </button>

                  <button
                    type="button"
                    onClick={() => openDetail(emp, 'faturas')}
                    className="flex-1 min-w-[110px] h-8 px-2.5 rounded-lg text-xs font-bold bg-surface-2 text-ink border border-border hover:border-primary hover:text-primary inline-flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <Receipt className="w-3.5 h-3.5" />
                    Faturas
                  </button>

                  <button
                    type="button"
                    onClick={() => openDetail(emp, 'config')}
                    className="flex-1 min-w-[110px] h-8 px-2.5 rounded-lg text-xs font-bold bg-surface-2 text-ink border border-border hover:border-primary hover:text-primary inline-flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <Settings2 className="w-3.5 h-3.5" />
                    Config.
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Full-Screen Company Detail Overlay (Faturas & Config) */}
      <FullScreenDetailOverlay
        open={Boolean(selectedEmpresa)}
        onClose={() => setSelectedEmpresa(null)}
        backLabel="Voltar"
        maxWidthClass="max-w-4xl"
        headerTone="gradient"
        icon={<Building2 className="w-4 h-4" />}
        title={selectedEmpresa?.nome || 'Empresa'}
        subtitle={
          selectedEmpresa
            ? `Slug: ${selectedEmpresa.slug} · ${getStatusBadge(selectedEmpresa.status_assinatura).label}`
            : undefined
        }
      >
        {selectedEmpresa && (
          <div className="space-y-3">
            <SupabaseErrorAlert
              error={detailError}
              onDismiss={() => setDetailError(null)}
            />

            <div className="flex items-center gap-1.5 p-1 bg-surface border border-border rounded-xl w-fit">
              <button
                type="button"
                onClick={() => setDetailTab('faturas')}
                className={`h-8 px-3 rounded-lg text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer ${
                  detailTab === 'faturas'
                    ? 'gema-gradient text-white'
                    : 'text-muted hover:text-ink'
                }`}
              >
                <CreditCard className="w-3.5 h-3.5" />
                Faturas SaaS ({faturas.length})
              </button>
              <button
                type="button"
                onClick={() => setDetailTab('config')}
                className={`h-8 px-3 rounded-lg text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer ${
                  detailTab === 'config'
                    ? 'gema-gradient text-white'
                    : 'text-muted hover:text-ink'
                }`}
              >
                <Settings2 className="w-3.5 h-3.5" />
                White-Label, SEO & Módulos
              </button>
            </div>

            {detailTab === 'faturas' ? (
              <div className="rounded-2xl bg-surface border border-border overflow-hidden">
                {loadingFaturas ? (
                  <div className="p-4 space-y-2">
                    <SkeletonBlock className="h-12 w-full rounded-lg" />
                    <SkeletonBlock className="h-12 w-full rounded-lg" />
                  </div>
                ) : faturas.length === 0 ? (
                  <div className="p-6 text-center text-sm text-muted">
                    Nenhuma fatura registrada para esta empresa.
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-surface-2 border-b border-border text-[10px] uppercase tracking-wide text-muted">
                        <tr>
                          <th className="px-3 py-2.5">Competência</th>
                          <th className="px-3 py-2.5">Vencimento</th>
                          <th className="px-3 py-2.5">Valor</th>
                          <th className="px-3 py-2.5">Status</th>
                          <th className="px-3 py-2.5">Pagamento</th>
                          <th className="px-3 py-2.5 text-right">Ação</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-border">
                        {faturas.map((fat) => {
                          const fBadge = getFaturaStatusBadge(fat.status);
                          const isPaid = String(fat.status).toLowerCase() === 'pago';
                          const isCancelled =
                            String(fat.status).toLowerCase() === 'cancelado';
                          return (
                            <tr key={fat.id} className="hover:bg-surface-2/50">
                              <td className="px-3 py-2.5 font-semibold text-ink whitespace-nowrap">
                                {fat.competencia || '—'}
                              </td>
                              <td className="px-3 py-2.5 font-mono-num text-ink whitespace-nowrap">
                                {fat.data_vencimento
                                  ? formatarDataBR(fat.data_vencimento)
                                  : '—'}
                              </td>
                              <td className="px-3 py-2.5 font-mono-num font-bold text-ink whitespace-nowrap">
                                {formatBRL(Number(fat.valor) || 0)}
                              </td>
                              <td className="px-3 py-2.5 whitespace-nowrap">
                                <span
                                  className={`text-[10px] font-bold px-2 py-0.5 rounded-md border ${fBadge.className}`}
                                >
                                  {fBadge.label}
                                </span>
                              </td>
                              <td className="px-3 py-2.5 text-muted whitespace-nowrap">
                                {isPaid
                                  ? `${fat.data_pagamento ? formatarDataBR(fat.data_pagamento) : '—'}${fat.forma_pagamento ? ` · ${fat.forma_pagamento.toUpperCase()}` : ''}`
                                  : fat.observacao || '—'}
                              </td>
                              <td className="px-3 py-2.5 text-right whitespace-nowrap">
                                {!isPaid && !isCancelled && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setPayingFatura(fat);
                                      setPayForma('pix');
                                      setPayData(getHojeLocalISO());
                                    }}
                                    className="h-7 px-2.5 rounded-lg bg-emerald-600 text-white text-[11px] font-bold hover:brightness-110 cursor-pointer"
                                  >
                                    Registrar Pagamento
                                  </button>
                                )}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            ) : (
              <form
                onSubmit={handleSaveConfig}
                className="p-4 sm:p-5 rounded-2xl bg-surface border border-border space-y-4"
              >
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <label className="text-[11px] font-semibold text-muted">
                      Nome da Empresa *
                    </label>
                    <input
                      required
                      type="text"
                      value={editNome}
                      onChange={(e) => setEditNome(e.target.value)}
                      className="w-full h-9 px-3 bg-surface-2 border border-border rounded-lg text-sm text-ink outline-none focus:border-primary"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-[11px] font-semibold text-muted">
                      Status da Assinatura
                    </label>
                    <select
                      value={editStatus}
                      onChange={(e) =>
                        setEditStatus(e.target.value as EmpresaStatusAssinatura)
                      }
                      className="w-full h-9 px-3 bg-surface-2 border border-border rounded-lg text-sm text-ink outline-none focus:border-primary"
                    >
                      <option value="teste">Teste</option>
                      <option value="ativa">Ativa</option>
                      <option value="atrasada">Atrasada</option>
                      <option value="bloqueada">Bloqueada</option>
                    </select>
                  </div>

                  <div className="space-y-1">
                    <label className="text-[11px] font-semibold text-muted">
                      Mensalidade (R$)
                    </label>
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      value={editValorMensalidade}
                      onChange={(e) => setEditValorMensalidade(e.target.value)}
                      className="w-full h-9 px-3 bg-surface-2 border border-border rounded-lg text-sm font-mono-num text-ink outline-none focus:border-primary"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-[11px] font-semibold text-muted">
                      Próximo Vencimento
                    </label>
                    <input
                      type="date"
                      value={editProximoVencimento}
                      onChange={(e) => setEditProximoVencimento(e.target.value)}
                      className="w-full h-9 px-3 bg-surface-2 border border-border rounded-lg text-sm font-mono-num text-ink outline-none focus:border-primary"
                    />
                  </div>

                  <div className="space-y-1">
                    <label className="text-[11px] font-semibold text-muted">
                      WhatsApp Oficial
                    </label>
                    <input
                      type="text"
                      value={editWhatsapp}
                      onChange={(e) => setEditWhatsapp(e.target.value)}
                      className="w-full h-9 px-3 bg-surface-2 border border-border rounded-lg text-sm text-ink outline-none focus:border-primary"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-[11px] font-semibold text-muted">
                      Chave PIX
                    </label>
                    <input
                      type="text"
                      value={editChavePix}
                      onChange={(e) => setEditChavePix(e.target.value)}
                      className="w-full h-9 px-3 bg-surface-2 border border-border rounded-lg text-sm text-ink outline-none focus:border-primary"
                    />
                  </div>

                  <div className="space-y-1">
                    <label className="text-[11px] font-semibold text-muted">
                      Cor Primária
                    </label>
                    <div className="flex items-center gap-2">
                      <input
                        type="color"
                        value={editCorPrimaria}
                        onChange={(e) => setEditCorPrimaria(e.target.value)}
                        className="h-9 w-12 rounded-lg border border-border bg-surface-2 cursor-pointer"
                      />
                      <input
                        type="text"
                        value={editCorPrimaria}
                        onChange={(e) => setEditCorPrimaria(e.target.value)}
                        className="flex-1 h-9 px-3 bg-surface-2 border border-border rounded-lg text-sm font-mono-num text-ink outline-none focus:border-primary"
                      />
                    </div>
                  </div>
                  <div className="space-y-1">
                    <label className="text-[11px] font-semibold text-muted">
                      Cor Secundária
                    </label>
                    <div className="flex items-center gap-2">
                      <input
                        type="color"
                        value={editCorSecundaria}
                        onChange={(e) => setEditCorSecundaria(e.target.value)}
                        className="h-9 w-12 rounded-lg border border-border bg-surface-2 cursor-pointer"
                      />
                      <input
                        type="text"
                        value={editCorSecundaria}
                        onChange={(e) => setEditCorSecundaria(e.target.value)}
                        className="flex-1 h-9 px-3 bg-surface-2 border border-border rounded-lg text-sm font-mono-num text-ink outline-none focus:border-primary"
                      />
                    </div>
                  </div>

                  <div className="space-y-1">
                    <label className="text-[11px] font-semibold text-muted">
                      Logo URL
                    </label>
                    <input
                      type="text"
                      value={editLogoUrl}
                      onChange={(e) => setEditLogoUrl(e.target.value)}
                      className="w-full h-9 px-3 bg-surface-2 border border-border rounded-lg text-sm text-ink outline-none focus:border-primary"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-[11px] font-semibold text-muted">
                      Favicon URL
                    </label>
                    <input
                      type="text"
                      value={editFaviconUrl}
                      onChange={(e) => setEditFaviconUrl(e.target.value)}
                      className="w-full h-9 px-3 bg-surface-2 border border-border rounded-lg text-sm text-ink outline-none focus:border-primary"
                    />
                  </div>

                  <div className="space-y-1">
                    <label className="text-[11px] font-semibold text-muted">
                      SEO Título
                    </label>
                    <input
                      type="text"
                      value={editSeoTitulo}
                      onChange={(e) => setEditSeoTitulo(e.target.value)}
                      className="w-full h-9 px-3 bg-surface-2 border border-border rounded-lg text-sm text-ink outline-none focus:border-primary"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-[11px] font-semibold text-muted">
                      SEO Imagem URL
                    </label>
                    <input
                      type="text"
                      value={editSeoImagemUrl}
                      onChange={(e) => setEditSeoImagemUrl(e.target.value)}
                      className="w-full h-9 px-3 bg-surface-2 border border-border rounded-lg text-sm text-ink outline-none focus:border-primary"
                    />
                  </div>

                  <div className="sm:col-span-2 space-y-1">
                    <label className="text-[11px] font-semibold text-muted">
                      SEO Descrição
                    </label>
                    <textarea
                      rows={2}
                      value={editSeoDescricao}
                      onChange={(e) => setEditSeoDescricao(e.target.value)}
                      className="w-full px-3 py-2 bg-surface-2 border border-border rounded-lg text-sm text-ink outline-none focus:border-primary resize-none"
                    />
                  </div>
                </div>

                <div className="space-y-2">
                  <p className="text-xs font-bold text-ink">Módulos Ativos</p>
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                    {MODULE_OPTIONS.map((mod) => (
                      <label
                        key={mod.key}
                        className="flex items-center gap-2 px-2.5 py-2 rounded-lg bg-surface-2 border border-border cursor-pointer text-xs text-ink"
                      >
                        <input
                          type="checkbox"
                          checked={editModulos[mod.key] !== false}
                          onChange={(e) =>
                            setEditModulos((prev) => ({
                              ...prev,
                              [mod.key]: e.target.checked,
                            }))
                          }
                          className="w-4 h-4 accent-primary rounded"
                        />
                        <span className="truncate">{mod.label}</span>
                      </label>
                    ))}
                  </div>
                </div>

                <div className="flex justify-end gap-2 pt-1">
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => setSelectedEmpresa(null)}
                  >
                    Fechar
                  </Button>
                  <Button type="submit" variant="gradient" loading={savingConfig}>
                    Salvar Configurações
                  </Button>
                </div>
              </form>
            )}
          </div>
        )}
      </FullScreenDetailOverlay>

      {/* Modal: Nova Empresa SaaS */}
      <ModalShell
        open={isCreateOpen}
        onClose={() => !creating && setIsCreateOpen(false)}
        title="Nova Empresa SaaS"
        subtitle="Provisiona empresa white-label, módulos e usuário dono"
        icon={<Building2 className="w-5 h-5" />}
        headerTone="gradient"
        maxWidth="lg"
      >
        <form onSubmit={handleCreateSubmit} className="p-4 space-y-3">
          <SupabaseErrorAlert
            error={createError}
            onDismiss={() => setCreateError(null)}
          />

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <div className="space-y-1">
              <label className="text-[11px] font-semibold text-muted">
                Nome da Empresa *
              </label>
              <input
                required
                type="text"
                placeholder="Ex: Moda Bela"
                value={newNome}
                onChange={(e) => {
                  const val = e.target.value;
                  setNewNome(val);
                  if (!slugTouched) setNewSlug(slugify(val));
                  if (!newSeoTitulo) setNewSeoTitulo('');
                }}
                className="w-full h-9 px-3 bg-surface-2 border border-border rounded-lg text-sm text-ink outline-none focus:border-primary"
              />
            </div>
            <div className="space-y-1">
              <label className="text-[11px] font-semibold text-muted">Slug único *</label>
              <input
                required
                type="text"
                placeholder="ex: moda-bela"
                value={newSlug}
                onChange={(e) => {
                  setSlugTouched(true);
                  setNewSlug(slugify(e.target.value));
                }}
                className="w-full h-9 px-3 bg-surface-2 border border-border rounded-lg text-sm font-mono-num text-ink outline-none focus:border-primary"
              />
            </div>

            <div className="space-y-1">
              <label className="text-[11px] font-semibold text-muted">WhatsApp</label>
              <input
                type="text"
                placeholder="(41) 99999-9999"
                value={newWhatsapp}
                onChange={(e) => setNewWhatsapp(e.target.value)}
                className="w-full h-9 px-3 bg-surface-2 border border-border rounded-lg text-sm text-ink outline-none focus:border-primary"
              />
            </div>
            <div className="space-y-1">
              <label className="text-[11px] font-semibold text-muted">Chave PIX</label>
              <input
                type="text"
                placeholder="CNPJ, telefone ou e-mail"
                value={newChavePix}
                onChange={(e) => setNewChavePix(e.target.value)}
                className="w-full h-9 px-3 bg-surface-2 border border-border rounded-lg text-sm text-ink outline-none focus:border-primary"
              />
            </div>

            <div className="space-y-1">
              <label className="text-[11px] font-semibold text-muted">
                Cor Primária
              </label>
              <div className="flex items-center gap-2">
                <input
                  type="color"
                  value={newCorPrimaria}
                  onChange={(e) => setNewCorPrimaria(e.target.value)}
                  className="h-9 w-12 rounded-lg border border-border bg-surface-2 cursor-pointer"
                />
                <input
                  type="text"
                  value={newCorPrimaria}
                  onChange={(e) => setNewCorPrimaria(e.target.value)}
                  className="flex-1 h-9 px-3 bg-surface-2 border border-border rounded-lg text-sm font-mono-num text-ink outline-none focus:border-primary"
                />
              </div>
            </div>
            <div className="space-y-1">
              <label className="text-[11px] font-semibold text-muted">
                Cor Secundária
              </label>
              <div className="flex items-center gap-2">
                <input
                  type="color"
                  value={newCorSecundaria}
                  onChange={(e) => setNewCorSecundaria(e.target.value)}
                  className="h-9 w-12 rounded-lg border border-border bg-surface-2 cursor-pointer"
                />
                <input
                  type="text"
                  value={newCorSecundaria}
                  onChange={(e) => setNewCorSecundaria(e.target.value)}
                  className="flex-1 h-9 px-3 bg-surface-2 border border-border rounded-lg text-sm font-mono-num text-ink outline-none focus:border-primary"
                />
              </div>
            </div>

            <div className="space-y-1">
              <label className="text-[11px] font-semibold text-muted">
                Mensalidade (R$) *
              </label>
              <input
                required
                type="number"
                step="0.01"
                min="0"
                value={newValorMensalidade}
                onChange={(e) => setNewValorMensalidade(e.target.value)}
                className="w-full h-9 px-3 bg-surface-2 border border-border rounded-lg text-sm font-mono-num text-ink outline-none focus:border-primary"
              />
            </div>
            <div className="space-y-1">
              <label className="text-[11px] font-semibold text-muted">
                Dias de Teste *
              </label>
              <input
                required
                type="number"
                min="0"
                step="1"
                value={newDiasTeste}
                onChange={(e) => setNewDiasTeste(e.target.value)}
                className="w-full h-9 px-3 bg-surface-2 border border-border rounded-lg text-sm font-mono-num text-ink outline-none focus:border-primary"
              />
            </div>

            <div className="space-y-1">
              <label className="text-[11px] font-semibold text-muted">SEO Título</label>
              <input
                type="text"
                placeholder="Título exibido no navegador"
                value={newSeoTitulo}
                onChange={(e) => setNewSeoTitulo(e.target.value)}
                className="w-full h-9 px-3 bg-surface-2 border border-border rounded-lg text-sm text-ink outline-none focus:border-primary"
              />
            </div>
            <div className="space-y-1">
              <label className="text-[11px] font-semibold text-muted">
                SEO Descrição
              </label>
              <input
                type="text"
                placeholder="Resumo da loja"
                value={newSeoDescricao}
                onChange={(e) => setNewSeoDescricao(e.target.value)}
                className="w-full h-9 px-3 bg-surface-2 border border-border rounded-lg text-sm text-ink outline-none focus:border-primary"
              />
            </div>
          </div>

          <div className="p-3 rounded-xl bg-surface-2/70 border border-border space-y-2">
            <p className="text-xs font-bold text-ink">Dados do Dono / Administrador</p>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              <input
                required
                type="text"
                placeholder="Nome do dono *"
                value={newDonoNome}
                onChange={(e) => {
                  const val = e.target.value;
                  setNewDonoNome(val);
                  if (!donoSlugTouched) setNewDonoSlug(slugify(val));
                }}
                className="h-9 px-3 bg-surface border border-border rounded-lg text-sm text-ink outline-none focus:border-primary"
              />
              <input
                required
                type="email"
                placeholder="E-mail do dono *"
                value={newDonoEmail}
                onChange={(e) => setNewDonoEmail(e.target.value)}
                className="h-9 px-3 bg-surface border border-border rounded-lg text-sm text-ink outline-none focus:border-primary"
              />
              <input
                required
                type="text"
                placeholder="Slug do dono *"
                value={newDonoSlug}
                onChange={(e) => {
                  setDonoSlugTouched(true);
                  setNewDonoSlug(slugify(e.target.value));
                }}
                className="h-9 px-3 bg-surface border border-border rounded-lg text-sm font-mono-num text-ink outline-none focus:border-primary"
              />
            </div>
          </div>

          <div className="space-y-1.5">
            <p className="text-xs font-bold text-ink">Módulos Liberados</p>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5">
              {MODULE_OPTIONS.map((mod) => (
                <label
                  key={mod.key}
                  className="flex items-center gap-2 px-2 py-1.5 rounded-lg bg-surface-2 border border-border cursor-pointer text-[11px] text-ink"
                >
                  <input
                    type="checkbox"
                    checked={newModulos[mod.key] !== false}
                    onChange={(e) =>
                      setNewModulos((prev) => ({
                        ...prev,
                        [mod.key]: e.target.checked,
                      }))
                    }
                    className="w-3.5 h-3.5 accent-primary rounded"
                  />
                  <span className="truncate">{mod.label}</span>
                </label>
              ))}
            </div>
          </div>

          <div className="flex gap-2 pt-1">
            <Button
              type="button"
              variant="outline"
              disabled={creating}
              onClick={() => setIsCreateOpen(false)}
              className="flex-1"
            >
              Cancelar
            </Button>
            <Button
              type="submit"
              variant="gradient"
              loading={creating}
              className="flex-[2]"
            >
              Criar Empresa SaaS
            </Button>
          </div>
        </form>
      </ModalShell>

      {/* Modal: Registrar Pagamento da Fatura SaaS */}
      <ModalShell
        open={Boolean(payingFatura)}
        onClose={() => !payingSubmitting && setPayingFatura(null)}
        title="Registrar Pagamento"
        subtitle={
          payingFatura
            ? `${payingFatura.competencia} · ${formatBRL(Number(payingFatura.valor) || 0)}`
            : undefined
        }
        icon={<CreditCard className="w-5 h-5" />}
        headerTone="gradient"
        maxWidth="md"
      >
        <form onSubmit={handleConfirmPayment} className="p-4 space-y-3">
          <div className="space-y-1">
            <label className="text-[11px] font-semibold text-muted">
              Forma de Pagamento *
            </label>
            <select
              value={payForma}
              onChange={(e) => setPayForma(e.target.value)}
              className="w-full h-9 px-3 bg-surface-2 border border-border rounded-lg text-sm text-ink outline-none focus:border-primary"
            >
              <option value="pix">PIX</option>
              <option value="transferencia">Transferência</option>
              <option value="cartao">Cartão</option>
              <option value="dinheiro">Dinheiro</option>
              <option value="boleto">Boleto</option>
            </select>
          </div>
          <div className="space-y-1">
            <label className="text-[11px] font-semibold text-muted">
              Data do Pagamento *
            </label>
            <input
              required
              type="date"
              value={payData}
              onChange={(e) => setPayData(e.target.value)}
              className="w-full h-9 px-3 bg-surface-2 border border-border rounded-lg text-sm font-mono-num text-ink outline-none focus:border-primary"
            />
          </div>
          <div className="flex gap-2 pt-1">
            <Button
              type="button"
              variant="outline"
              disabled={payingSubmitting}
              onClick={() => setPayingFatura(null)}
              className="flex-1"
            >
              Cancelar
            </Button>
            <Button
              type="submit"
              variant="gradient"
              loading={payingSubmitting}
              className="flex-[2]"
            >
              Confirmar Baixa
            </Button>
          </div>
        </form>
      </ModalShell>
    </div>
  );
};
