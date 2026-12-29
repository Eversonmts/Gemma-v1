import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowLeftRight,
  Building2,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  CreditCard,
  ExternalLink,
  Eye,
  EyeOff,
  Globe,
  KeyRound,
  Link2,
  Mail,
  MessageCircle,
  Plus,
  Receipt,
  RefreshCw,
  Search,
  Send,
  Settings2,
  ShieldAlert,
  Sparkles,
} from 'lucide-react';
import toast from 'react-hot-toast';
import {
  atualizarEmpresaSaas,
  buildWhatsAppAccessMessage,
  criarEmpresaSaas,
  EmpresaOwnerAdmin,
  fetchEmpresaOwnerAdmin,
  fetchSaasFaturas,
  fetchTodasEmpresas,
  formatDateDDMMYYYY,
  generateProvisionalPassword,
  getEmpresaPanelUrl,
  getEmpresaStoreUrl,
  maskDateDDMMYYYY,
  parseDateDDMMYYYYToISO,
  registrarPagamentoSaas,
  resetOrSetEmpresaOwnerPassword,
  SAAS_BASE_DOMAIN,
  updateEmpresaOwnerEmail,
} from '../lib/saasAdminApi';
import { sendSellerPasswordResetEmail } from '../lib/sellerPasswordResetApi';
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
  isSuperAdmin?: boolean;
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

interface CreatedAccessSummary {
  empresaNome: string;
  slug: string;
  email: string;
  senhaProvisoria: string;
  authStatusMsg?: string;
  authOk: boolean;
}

export const SaasAdminView: React.FC<SaasAdminViewProps> = ({
  isSuperAdmin = false,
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
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  // Create modal
  const [isCreateOpen, setIsCreateOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<SupabaseErrorState | null>(null);
  const [newNome, setNewNome] = useState('');
  const [newSlug, setNewSlug] = useState('');
  const [slugTouched, setSlugTouched] = useState(false);
  const [newWhatsapp, setNewWhatsapp] = useState('');
  const [newChavePix, setNewChavePix] = useState('');
  const [newValorMensalidade, setNewValorMensalidade] = useState('149.90');
  const [newDiasTeste, setNewDiasTeste] = useState('7');
  const [newModulos, setNewModulos] = useState<ModulosAtivos>({ ...DEFAULT_NEW_MODULES });
  const [newDonoNome, setNewDonoNome] = useState('');
  const [newDonoEmail, setNewDonoEmail] = useState('');
  const [newDonoSlug, setNewDonoSlug] = useState('');
  const [donoSlugTouched, setDonoSlugTouched] = useState(false);
  const [newDonoSenha, setNewDonoSenha] = useState('');
  const [showNewDonoSenha, setShowNewDonoSenha] = useState(true);

  // Post-create access summary modal
  const [createdAccess, setCreatedAccess] = useState<CreatedAccessSummary | null>(null);

  // Company detail overlay (Config + Faturas)
  const [selectedEmpresa, setSelectedEmpresa] = useState<EmpresaAtiva | null>(null);
  const [detailTab, setDetailTab] = useState<'faturas' | 'config'>('faturas');
  const [faturas, setFaturas] = useState<SaasFatura[]>([]);
  const [loadingFaturas, setLoadingFaturas] = useState(false);
  const [detailError, setDetailError] = useState<SupabaseErrorState | null>(null);

  // Edit config fields (Super Admin scope)
  const [editNome, setEditNome] = useState('');
  const [editWhatsapp, setEditWhatsapp] = useState('');
  const [editChavePix, setEditChavePix] = useState('');
  const [editDominioCustomizado, setEditDominioCustomizado] = useState('');
  const [editStatus, setEditStatus] = useState<EmpresaStatusAssinatura>('ativa');
  const [editValorMensalidade, setEditValorMensalidade] = useState('0');
  const [editProximoVencimentoBR, setEditProximoVencimentoBR] = useState('');
  const [editModulos, setEditModulos] = useState<ModulosAtivos>({});
  const [savingConfig, setSavingConfig] = useState(false);

  // Owner access & password management
  const [ownerAdmin, setOwnerAdmin] = useState<EmpresaOwnerAdmin | null>(null);
  const [loadingOwner, setLoadingOwner] = useState(false);
  const [editOwnerEmail, setEditOwnerEmail] = useState('');
  const [ownerNewPassword, setOwnerNewPassword] = useState('');
  const [showOwnerPassword, setShowOwnerPassword] = useState(false);
  const [savingOwnerEmail, setSavingOwnerEmail] = useState(false);
  const [resettingPassword, setResettingPassword] = useState(false);
  const [sendingResetEmail, setSendingResetEmail] = useState(false);
  const [ownerFeedback, setOwnerFeedback] = useState<{
    tone: 'success' | 'warning' | 'error';
    text: string;
  } | null>(null);

  // Pay invoice modal
  const [payingFatura, setPayingFatura] = useState<SaasFatura | null>(null);
  const [payForma, setPayForma] = useState('pix');
  const [payData, setPayData] = useState(getHojeLocalISO());
  const [payingSubmitting, setPayingSubmitting] = useState(false);

  const copyText = useCallback(async (key: string, text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      toast.success(`${label} copiado!`);
      setTimeout(() => {
        setCopiedKey((curr) => (curr === key ? null : curr));
      }, 2200);
    } catch {
      toast.error('Não foi possível copiar automaticamente.');
    }
  }, []);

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
      setSelectedEmpresa((prev) => {
        if (!prev) return prev;
        const refreshed = res.data.find((e) => e.id === prev.id);
        return refreshed || prev;
      });
    } catch (err: any) {
      setError(extractSupabaseError(err, 'Erro ao carregar empresas SaaS'));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadEmpresas();
  }, [refreshTrigger, loadEmpresas]);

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

  const loadOwnerFor = useCallback(async (empresaId: string) => {
    setLoadingOwner(true);
    setOwnerFeedback(null);
    try {
      const res = await fetchEmpresaOwnerAdmin(empresaId);
      if (res.error) {
        setOwnerAdmin(null);
        setEditOwnerEmail('');
        setOwnerFeedback({
          tone: 'error',
          text: res.error.message || 'Erro ao buscar administrador desta empresa.',
        });
        return;
      }
      setOwnerAdmin(res.data);
      setEditOwnerEmail(res.data?.email || '');
    } catch (err: any) {
      setOwnerAdmin(null);
      setEditOwnerEmail('');
      setOwnerFeedback({
        tone: 'error',
        text: err?.message || 'Erro ao buscar administrador desta empresa.',
      });
    } finally {
      setLoadingOwner(false);
    }
  }, []);

  const openDetail = (emp: EmpresaAtiva, tab: 'faturas' | 'config' = 'faturas') => {
    setSelectedEmpresa(emp);
    setDetailTab(tab);
    setDetailError(null);
    setEditNome(emp.nome || '');
    setEditWhatsapp(emp.whatsapp_oficial || '');
    setEditChavePix(emp.chave_pix || '');
    setEditDominioCustomizado(emp.dominio_customizado || '');
    const st = String(emp.status_assinatura || 'ativa').toLowerCase();
    setEditStatus(
      st === 'teste' || st === 'ativa' || st === 'atrasada' || st === 'bloqueada'
        ? st
        : 'ativa'
    );
    setEditValorMensalidade(String(Number(emp.valor_mensalidade) || 0));
    setEditProximoVencimentoBR(formatDateDDMMYYYY(emp.proximo_vencimento));
    setEditModulos({ ...(emp.modulos_ativos || {}) });
    setOwnerNewPassword('');
    setShowOwnerPassword(false);
    setOwnerFeedback(null);
    void loadFaturasFor(emp.id);
    void loadOwnerFor(emp.id);
  };

  const openCreateModal = () => {
    setNewNome('');
    setNewSlug('');
    setSlugTouched(false);
    setNewWhatsapp('');
    setNewChavePix('');
    setNewValorMensalidade('149.90');
    setNewDiasTeste('7');
    setNewModulos({ ...DEFAULT_NEW_MODULES });
    setNewDonoNome('');
    setNewDonoEmail('');
    setNewDonoSlug('');
    setDonoSlugTouched(false);
    setNewDonoSenha(generateProvisionalPassword(10));
    setShowNewDonoSenha(true);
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
    const cleanNome = newNome.trim();
    const cleanSlug = slugify(newSlug || newNome);
    const cleanDonoNome = (newDonoNome.trim() || cleanNome).trim();
    const cleanDonoEmail = newDonoEmail.trim().toLowerCase();
    const cleanDonoSlug = slugify(newDonoSlug || cleanDonoNome || cleanSlug);
    const cleanSenha = newDonoSenha;

    if (!cleanNome || !cleanSlug) {
      toast.error('Informe o nome e o slug da empresa.');
      return;
    }
    if (!cleanDonoEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanDonoEmail)) {
      toast.error('Informe um e-mail válido para o dono da empresa.');
      return;
    }
    if (cleanSenha.length < 6) {
      toast.error('A senha provisória deve ter pelo menos 6 caracteres.');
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
        p_nome: cleanNome,
        p_slug: cleanSlug,
        p_whatsapp: newWhatsapp.trim() || null,
        p_chave_pix: newChavePix.trim() || null,
        p_cor_primaria: '#4B0BDB',
        p_cor_secundaria: '#24105F',
        p_seo_titulo: cleanNome,
        p_seo_descricao: null,
        p_valor_mensalidade: mensalidade,
        p_dias_teste: Math.max(0, parseInt(newDiasTeste, 10) || 0),
        p_modulos: newModulos,
        p_dono_nome: cleanDonoNome,
        p_dono_email: cleanDonoEmail,
        p_dono_slug: cleanDonoSlug,
      });

      if (!res.ok) {
        setCreateError(extractSupabaseError(res.error, 'Erro ao criar empresa SaaS'));
        return;
      }

      // Buscar empresa recém-criada para vincular Auth + flag de primeiro acesso
      const listRes = await fetchTodasEmpresas();
      const createdEmp = listRes.data.find((emp) => emp.slug === cleanSlug);
      let authOk = false;
      let authStatusMsg: string | undefined;

      const defaultDomain = `${cleanSlug}.${SAAS_BASE_DOMAIN}`;
      if (createdEmp?.id) {
        if (!String(createdEmp.dominio_customizado || '').trim()) {
          await atualizarEmpresaSaas(createdEmp.id, {
            dominio_customizado: defaultDomain,
          });
        }
        const ownerRes = await fetchEmpresaOwnerAdmin(createdEmp.id);
        const pwdRes = await resetOrSetEmpresaOwnerPassword({
          empresaId: createdEmp.id,
          ownerTeamId: ownerRes.data?.id || null,
          ownerAuthUserId: ownerRes.data?.auth_user_id || null,
          ownerName: cleanDonoNome,
          ownerEmail: cleanDonoEmail,
          newPassword: cleanSenha,
          mode: 'create',
        });
        authOk = pwdRes.authUpdated;
        authStatusMsg = pwdRes.warning || pwdRes.error;
      }

      toast.success(`Empresa "${cleanNome}" criada com sucesso!`);
      setIsCreateOpen(false);
      setCreatedAccess({
        empresaNome: cleanNome,
        slug: cleanSlug,
        email: cleanDonoEmail,
        senhaProvisoria: cleanSenha,
        authOk,
        authStatusMsg,
      });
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

    const parsedVencISO = parseDateDDMMYYYYToISO(editProximoVencimentoBR);
    if (parsedVencISO === null) {
      toast.error('Data de próximo vencimento inválida. Use o formato DD/MM/AAAA.');
      return;
    }

    const cleanDomain = editDominioCustomizado
      .trim()
      .replace(/^https?:\/\//i, '')
      .replace(/\/+$/, '');

    setSavingConfig(true);
    setDetailError(null);
    try {
      const res = await atualizarEmpresaSaas(selectedEmpresa.id, {
        nome: editNome.trim(),
        whatsapp_oficial: editWhatsapp.trim() || null,
        chave_pix: editChavePix.trim() || null,
        dominio_customizado: cleanDomain || null,
        status_assinatura: editStatus,
        valor_mensalidade: mensalidade,
        proximo_vencimento: parsedVencISO || null,
        modulos_ativos: editModulos,
      });

      if (!res.ok) {
        setDetailError(extractSupabaseError(res.error, 'Erro ao salvar configurações'));
        return;
      }

      if (res.warning) {
        toast(res.warning, { icon: '⚠️', duration: 6000 });
      } else {
        toast.success('Configurações da empresa salvas!');
      }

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

  const handleSaveOwnerEmailOnly = async () => {
    if (!selectedEmpresa || !ownerAdmin) {
      toast.error('Nenhum usuário administrador encontrado para esta empresa.');
      return;
    }
    const cleanEmail = editOwnerEmail.trim().toLowerCase();
    if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      toast.error('Informe um e-mail válido.');
      return;
    }
    setSavingOwnerEmail(true);
    setOwnerFeedback(null);
    try {
      const res = await updateEmpresaOwnerEmail({
        ownerTeamId: ownerAdmin.id,
        email: cleanEmail,
      });
      if (!res.ok) {
        setOwnerFeedback({
          tone: 'error',
          text: res.error?.message || 'Não foi possível atualizar o e-mail do lojista.',
        });
        return;
      }
      setOwnerAdmin((prev) => (prev ? { ...prev, email: cleanEmail } : prev));
      setOwnerFeedback({
        tone: 'success',
        text: 'E-mail de acesso atualizado em usuarios_equipe.',
      });
      toast.success('E-mail do lojista atualizado!');
    } finally {
      setSavingOwnerEmail(false);
    }
  };

  const handleResetOwnerPassword = async () => {
    if (!selectedEmpresa) return;
    const cleanEmail = editOwnerEmail.trim().toLowerCase();
    if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      toast.error('Informe um e-mail de acesso válido para o lojista.');
      return;
    }
    const passwordToSet = ownerNewPassword.trim();
    if (passwordToSet.length < 6) {
      toast.error('Informe ou gere uma senha provisória com pelo menos 6 caracteres.');
      return;
    }

    setResettingPassword(true);
    setOwnerFeedback(null);
    try {
      const res = await resetOrSetEmpresaOwnerPassword({
        empresaId: selectedEmpresa.id,
        ownerTeamId: ownerAdmin?.id || null,
        ownerAuthUserId: ownerAdmin?.auth_user_id || null,
        ownerName: ownerAdmin?.nome || selectedEmpresa.nome,
        ownerEmail: cleanEmail,
        newPassword: passwordToSet,
        mode: 'reset',
      });

      if (res.ok && res.authUpdated) {
        toast.success('Senha redefinida e troca obrigatória no 1º acesso ativada!');
        setOwnerFeedback({
          tone: res.warning ? 'warning' : 'success',
          text:
            res.warning ||
            'Senha atualizada no Supabase Auth com sucesso e flag trocar_senha_primeiro_acesso = true salva!',
        });
        await loadOwnerFor(selectedEmpresa.id);
      } else {
        setOwnerFeedback({
          tone: res.flagUpdated ? 'warning' : 'error',
          text:
            res.error ||
            'Não foi possível redefinir a senha diretamente no Supabase Auth.',
        });
        if (res.flagUpdated) {
          toast('Flag de troca no 1º acesso ativada.', { icon: '⚠️' });
          await loadOwnerFor(selectedEmpresa.id);
        } else {
          toast.error('Falha ao redefinir senha no Auth.');
        }
      }
    } finally {
      setResettingPassword(false);
    }
  };

  const handleSendResetEmail = async () => {
    const cleanEmail = editOwnerEmail.trim().toLowerCase();
    if (!cleanEmail || !cleanEmail.includes('@')) {
      toast.error('Informe um e-mail válido.');
      return;
    }
    setSendingResetEmail(true);
    try {
      const res = await sendSellerPasswordResetEmail({ email: cleanEmail });
      if (!res.ok) {
        toast.error(res.error || 'Erro ao enviar e-mail de redefinição.');
        return;
      }
      toast.success(res.message || 'E-mail de redefinição enviado!');
    } finally {
      setSendingResetEmail(false);
    }
  };

  const handleCopyWhatsAppAccess = (params: {
    empresaNome: string;
    slug: string;
    email: string;
    senhaProvisoria?: string;
    dominioCustomizado?: string | null;
    key: string;
  }) => {
    const msg = buildWhatsAppAccessMessage(params);
    void copyText(params.key, msg, 'Dados de acesso (WhatsApp)');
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
        (emp.dominio_customizado || '').toLowerCase().includes(q) ||
        (emp.whatsapp_oficial || '').toLowerCase().includes(q)
      );
    });
  }, [empresas, search, statusFilter]);

  const selectedStoreUrl = selectedEmpresa ? getEmpresaStoreUrl(selectedEmpresa.slug) : '';
  const selectedPanelUrl = selectedEmpresa ? getEmpresaPanelUrl(selectedEmpresa.slug) : '';
  const previewNewSlug = slugify(newSlug || newNome) || 'minha-loja';

  if (!isSuperAdmin) {
    return (
      <div className="w-full max-w-xl mx-auto my-8 rounded-2xl border border-rose-200 dark:border-rose-900/50 bg-rose-50/70 dark:bg-rose-950/30 p-6 text-center space-y-2">
        <ShieldAlert className="w-7 h-7 text-rose-600 dark:text-rose-400 mx-auto" />
        <h2 className="font-display text-base font-bold text-ink">
          Acesso restrito ao Super Admin
        </h2>
        <p className="text-xs text-muted">
          O gerenciamento de empresas e planos SaaS é exclusivo da administração geral da plataforma.
        </p>
      </div>
    );
  }

  return (
    <div className="w-full max-w-full overflow-x-hidden space-y-3">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 min-w-0">
        <div className="min-w-0">
          <h1 className="font-display text-base sm:text-lg font-bold text-ink truncate">
            Empresas / SaaS
          </h1>
          <p className="text-[11px] text-muted truncate">
            Gestão multi-tenant, planos, links lojaky.com.br e faturas · Ativa:{' '}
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
            placeholder="Buscar empresa por nome, slug, domínio ou WhatsApp..."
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
            const storeUrl = getEmpresaStoreUrl(emp.slug);
            const vencDisplay = emp.proximo_vencimento
              ? formatDateDDMMYYYY(emp.proximo_vencimento)
              : '—';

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
                      <div className="flex items-center gap-1.5 text-[11px] text-muted mt-0.5 min-w-0">
                        <span className="font-mono-num truncate">
                          {emp.slug}.lojaky.com.br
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
                          title="Abrir loja pública em nova aba"
                          className="text-muted hover:text-primary shrink-0"
                        >
                          <ExternalLink className="w-3 h-3" />
                        </a>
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
                      {vencDisplay}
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
                Configuração & Acesso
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
                                  ? formatDateDDMMYYYY(fat.data_vencimento)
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
                className="space-y-3"
              >
                {/* Bloco 1: Links de Acesso (lojaky.com.br) */}
                <div className="p-4 sm:p-5 rounded-2xl bg-surface border border-border space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <div className="w-8 h-8 rounded-xl bg-primary-soft text-primary flex items-center justify-center shrink-0">
                        <Link2 className="w-4 h-4" />
                      </div>
                      <div>
                        <h3 className="text-sm font-bold text-ink">
                          Links de Acesso Oficial
                        </h3>
                        <p className="text-[11px] text-muted">
                          Domínio oficial lojaky.com.br com o slug da empresa
                        </p>
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() =>
                        handleCopyWhatsAppAccess({
                          empresaNome: editNome.trim() || selectedEmpresa.nome,
                          slug: selectedEmpresa.slug,
                          email: editOwnerEmail.trim(),
                          senhaProvisoria: ownerNewPassword.trim() || undefined,
                          dominioCustomizado: editDominioCustomizado.trim() || null,
                          key: `wa-access-${selectedEmpresa.id}`,
                        })
                      }
                      className="h-8 px-3 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer transition-colors"
                    >
                      {copiedKey === `wa-access-${selectedEmpresa.id}` ? (
                        <Check className="w-3.5 h-3.5" />
                      ) : (
                        <MessageCircle className="w-3.5 h-3.5" />
                      )}
                      <span>Copiar dados de acesso (WhatsApp)</span>
                    </button>
                  </div>

                  <div className="grid grid-cols-1 gap-2.5">
                    <div className="space-y-1">
                      <label className="text-[11px] font-semibold text-muted">
                        Link da Loja Pública
                      </label>
                      <div className="flex items-center gap-1.5">
                        <input
                          type="text"
                          readOnly
                          value={selectedStoreUrl}
                          onFocus={(e) => e.currentTarget.select()}
                          className="flex-1 min-w-0 h-9 px-3 bg-surface-2 border border-border rounded-lg text-xs sm:text-sm font-mono text-ink"
                        />
                        <button
                          type="button"
                          onClick={() =>
                            void copyText(
                              'detail-store-url',
                              selectedStoreUrl,
                              'Link da Loja Pública'
                            )
                          }
                          className="h-9 px-3 rounded-lg border border-border bg-surface-2 hover:border-primary text-xs font-bold text-ink inline-flex items-center gap-1.5 cursor-pointer shrink-0"
                        >
                          {copiedKey === 'detail-store-url' ? (
                            <Check className="w-3.5 h-3.5 text-emerald-500" />
                          ) : (
                            <Copy className="w-3.5 h-3.5" />
                          )}
                          Copiar
                        </button>
                        <a
                          href={selectedStoreUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="h-9 px-3 rounded-lg gema-gradient text-white text-xs font-bold inline-flex items-center gap-1.5 shrink-0 hover:brightness-110"
                        >
                          <ExternalLink className="w-3.5 h-3.5" />
                          Abrir
                        </a>
                      </div>
                    </div>

                    <div className="space-y-1">
                      <label className="text-[11px] font-semibold text-muted">
                        Link do Painel do Lojista
                      </label>
                      <div className="flex items-center gap-1.5">
                        <input
                          type="text"
                          readOnly
                          value={selectedPanelUrl}
                          onFocus={(e) => e.currentTarget.select()}
                          className="flex-1 min-w-0 h-9 px-3 bg-surface-2 border border-border rounded-lg text-xs sm:text-sm font-mono text-ink"
                        />
                        <button
                          type="button"
                          onClick={() =>
                            void copyText(
                              'detail-panel-url',
                              selectedPanelUrl,
                              'Link do Painel do Lojista'
                            )
                          }
                          className="h-9 px-3 rounded-lg border border-border bg-surface-2 hover:border-primary text-xs font-bold text-ink inline-flex items-center gap-1.5 cursor-pointer shrink-0"
                        >
                          {copiedKey === 'detail-panel-url' ? (
                            <Check className="w-3.5 h-3.5 text-emerald-500" />
                          ) : (
                            <Copy className="w-3.5 h-3.5" />
                          )}
                          Copiar
                        </button>
                      </div>
                    </div>

                    <div className="space-y-1">
                      <label className="text-[11px] font-semibold text-muted inline-flex items-center gap-1">
                        <Globe className="w-3 h-3" />
                        Domínio próprio (opcional)
                      </label>
                      <input
                        type="text"
                        placeholder="Ex: loja.suamarca.com.br"
                        value={editDominioCustomizado}
                        onChange={(e) => setEditDominioCustomizado(e.target.value)}
                        className="w-full h-9 px-3 bg-surface-2 border border-border rounded-lg text-sm font-mono text-ink outline-none focus:border-primary"
                      />
                    </div>
                  </div>
                </div>

                {/* Bloco 2: Dados Básicos & Assinatura */}
                <div className="p-4 sm:p-5 rounded-2xl bg-surface border border-border space-y-3">
                  <div>
                    <h3 className="text-sm font-bold text-ink">
                      Dados Básicos e Assinatura
                    </h3>
                    <p className="text-[11px] text-muted">
                      Logo, favicon, cores e SEO são editáveis pelo próprio lojista em
                      Configurações.
                    </p>
                  </div>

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
                        Próximo Vencimento (DD/MM/AAAA)
                      </label>
                      <input
                        type="text"
                        inputMode="numeric"
                        placeholder="DD/MM/AAAA"
                        maxLength={10}
                        value={editProximoVencimentoBR}
                        onChange={(e) =>
                          setEditProximoVencimentoBR(maskDateDDMMYYYY(e.target.value))
                        }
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
                  </div>
                </div>

                {/* Bloco 3: Acesso e Senha do Lojista */}
                <div className="p-4 sm:p-5 rounded-2xl bg-surface border border-border space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <div className="w-8 h-8 rounded-xl bg-amber-50 dark:bg-amber-950/50 text-amber-700 dark:text-amber-300 flex items-center justify-center shrink-0">
                        <KeyRound className="w-4 h-4" />
                      </div>
                      <div>
                        <h3 className="text-sm font-bold text-ink">
                          Acesso e Senha do Lojista
                        </h3>
                        <p className="text-[11px] text-muted">
                          Administrador principal da empresa (perfil admin)
                        </p>
                      </div>
                    </div>

                    {ownerAdmin?.trocar_senha_primeiro_acesso && (
                      <span className="text-[10px] font-bold px-2 py-0.5 rounded-md border bg-amber-50 dark:bg-amber-950/50 text-amber-800 dark:text-amber-300 border-amber-200 dark:border-amber-800/60">
                        Troca pendente no 1º acesso
                      </span>
                    )}
                  </div>

                  {loadingOwner ? (
                    <SkeletonBlock className="h-16 w-full rounded-xl" />
                  ) : (
                    <div className="space-y-3">
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div className="space-y-1">
                          <label className="text-[11px] font-semibold text-muted inline-flex items-center gap-1">
                            <Mail className="w-3 h-3" />
                            E-mail de acesso do dono
                          </label>
                          <div className="flex items-center gap-1.5">
                            <input
                              type="email"
                              value={editOwnerEmail}
                              onChange={(e) => setEditOwnerEmail(e.target.value)}
                              placeholder="dono@empresa.com.br"
                              className="flex-1 min-w-0 h-9 px-3 bg-surface-2 border border-border rounded-lg text-sm text-ink outline-none focus:border-primary"
                            />
                            {ownerAdmin && (
                              <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                loading={savingOwnerEmail}
                                onClick={() => void handleSaveOwnerEmailOnly()}
                                className="h-9 px-2.5 text-xs shrink-0"
                              >
                                Salvar e-mail
                              </Button>
                            )}
                          </div>
                        </div>

                        <div className="space-y-1">
                          <label className="text-[11px] font-semibold text-muted inline-flex items-center gap-1">
                            <KeyRound className="w-3 h-3" />
                            Senha provisória / Nova senha
                          </label>
                          <div className="flex items-center gap-1.5">
                            <div className="relative flex-1 min-w-0">
                              <input
                                type={showOwnerPassword ? 'text' : 'password'}
                                value={ownerNewPassword}
                                onChange={(e) => setOwnerNewPassword(e.target.value)}
                                placeholder="Mín. 6 caracteres"
                                className="w-full h-9 pl-3 pr-9 bg-surface-2 border border-border rounded-lg text-sm font-mono text-ink outline-none focus:border-primary"
                              />
                              <button
                                type="button"
                                onClick={() => setShowOwnerPassword((v) => !v)}
                                aria-label={
                                  showOwnerPassword ? 'Ocultar senha' : 'Mostrar senha'
                                }
                                className="h-8 w-8 absolute right-0.5 top-1/2 -translate-y-1/2 flex items-center justify-center text-muted hover:text-ink cursor-pointer"
                              >
                                {showOwnerPassword ? (
                                  <EyeOff className="w-3.5 h-3.5" />
                                ) : (
                                  <Eye className="w-3.5 h-3.5" />
                                )}
                              </button>
                            </div>
                            <button
                              type="button"
                              onClick={() => {
                                setOwnerNewPassword(generateProvisionalPassword(10));
                                setShowOwnerPassword(true);
                              }}
                              className="h-9 px-2.5 rounded-lg border border-primary/40 bg-primary-soft text-primary text-xs font-bold inline-flex items-center gap-1 cursor-pointer shrink-0 hover:opacity-90"
                            >
                              <Sparkles className="w-3.5 h-3.5" />
                              Gerar senha
                            </button>
                          </div>
                        </div>
                      </div>

                      {!ownerAdmin && (
                        <p className="text-[11px] text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/60 rounded-lg px-3 py-2">
                          Nenhum usuário com perfil <code className="font-mono">admin</code>{' '}
                          foi encontrado em <code className="font-mono">usuarios_equipe</code>{' '}
                          para esta empresa.
                        </p>
                      )}

                      {ownerFeedback && (
                        <p
                          className={`text-[11px] font-semibold rounded-lg px-3 py-2 border leading-relaxed ${
                            ownerFeedback.tone === 'success'
                              ? 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-200 border-emerald-200 dark:border-emerald-800/60'
                              : ownerFeedback.tone === 'warning'
                                ? 'bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-200 border-amber-200 dark:border-amber-800/60'
                                : 'bg-rose-50 dark:bg-rose-950/40 text-rose-800 dark:text-rose-200 border-rose-200 dark:border-rose-800/60'
                          }`}
                        >
                          {ownerFeedback.text}
                        </p>
                      )}

                      <div className="flex flex-wrap items-center gap-2">
                        <Button
                          type="button"
                          variant="primary"
                          size="sm"
                          loading={resettingPassword}
                          onClick={() => void handleResetOwnerPassword()}
                          leftIcon={<KeyRound className="w-3.5 h-3.5" />}
                          className="h-8 px-3 text-xs"
                        >
                          Salvar / Redefinir Senha
                        </Button>

                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          loading={sendingResetEmail}
                          onClick={() => void handleSendResetEmail()}
                          leftIcon={<Send className="w-3.5 h-3.5" />}
                          className="h-8 px-3 text-xs"
                        >
                          Enviar e-mail de redefinição
                        </Button>

                        <button
                          type="button"
                          onClick={() =>
                            handleCopyWhatsAppAccess({
                              empresaNome: editNome.trim() || selectedEmpresa.nome,
                              slug: selectedEmpresa.slug,
                              email: editOwnerEmail.trim(),
                              senhaProvisoria: ownerNewPassword.trim() || undefined,
                              dominioCustomizado: editDominioCustomizado.trim() || null,
                              key: `wa-access-inline-${selectedEmpresa.id}`,
                            })
                          }
                          className="h-8 px-3 rounded-lg bg-emerald-600/10 hover:bg-emerald-600/20 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                        >
                          <MessageCircle className="w-3.5 h-3.5" />
                          Copiar dados de acesso (WhatsApp)
                        </button>
                      </div>
                    </div>
                  )}
                </div>

                {/* Bloco 4: Módulos Ativos */}
                <div className="p-4 sm:p-5 rounded-2xl bg-surface border border-border space-y-3">
                  <p className="text-sm font-bold text-ink">Módulos Ativos</p>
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

                  <div className="flex justify-end gap-2 pt-2">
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
        subtitle="Provisiona empresa, módulos e acesso inicial do dono"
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

            <div className="sm:col-span-2 p-2.5 rounded-lg bg-primary-soft/50 border border-primary/20 text-[11px] text-ink space-y-0.5 font-mono">
              <p className="truncate">
                <span className="font-sans font-semibold text-muted">Loja: </span>
                {getEmpresaStoreUrl(previewNewSlug)}
              </p>
              <p className="truncate">
                <span className="font-sans font-semibold text-muted">Painel: </span>
                {getEmpresaPanelUrl(previewNewSlug)}
              </p>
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
          </div>

          <div className="p-3 rounded-xl bg-surface-2/70 border border-border space-y-2.5">
            <p className="text-xs font-bold text-ink">
              Acesso do Dono / Administrador
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <input
                type="text"
                placeholder="Nome do dono"
                value={newDonoNome}
                onChange={(e) => {
                  const val = e.target.value;
                  setNewDonoNome(val);
                  if (!donoSlugTouched) setNewDonoSlug(slugify(val));
                }}
                className="h-9 px-3 bg-surface border border-border rounded-lg text-sm text-ink outline-none focus:border-primary"
              />
              <input
                type="text"
                placeholder="Slug do dono (auto)"
                value={newDonoSlug}
                onChange={(e) => {
                  setDonoSlugTouched(true);
                  setNewDonoSlug(slugify(e.target.value));
                }}
                className="h-9 px-3 bg-surface border border-border rounded-lg text-sm font-mono-num text-ink outline-none focus:border-primary"
              />
              <input
                required
                type="email"
                placeholder="E-mail do dono *"
                value={newDonoEmail}
                onChange={(e) => setNewDonoEmail(e.target.value)}
                className="h-9 px-3 bg-surface border border-border rounded-lg text-sm text-ink outline-none focus:border-primary"
              />
              <div className="flex items-center gap-1.5">
                <div className="relative flex-1 min-w-0">
                  <input
                    required
                    type={showNewDonoSenha ? 'text' : 'password'}
                    placeholder="Senha provisória *"
                    minLength={6}
                    value={newDonoSenha}
                    onChange={(e) => setNewDonoSenha(e.target.value)}
                    className="w-full h-9 pl-3 pr-8 bg-surface border border-border rounded-lg text-sm font-mono text-ink outline-none focus:border-primary"
                  />
                  <button
                    type="button"
                    onClick={() => setShowNewDonoSenha((v) => !v)}
                    aria-label={showNewDonoSenha ? 'Ocultar senha' : 'Mostrar senha'}
                    className="h-8 w-8 absolute right-0.5 top-1/2 -translate-y-1/2 flex items-center justify-center text-muted hover:text-ink cursor-pointer"
                  >
                    {showNewDonoSenha ? (
                      <EyeOff className="w-3.5 h-3.5" />
                    ) : (
                      <Eye className="w-3.5 h-3.5" />
                    )}
                  </button>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setNewDonoSenha(generateProvisionalPassword(10));
                    setShowNewDonoSenha(true);
                  }}
                  title="Gerar senha"
                  className="h-9 px-2.5 rounded-lg border border-primary/40 bg-primary-soft text-primary text-xs font-bold inline-flex items-center gap-1 cursor-pointer shrink-0"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  Gerar
                </button>
              </div>
            </div>
            <p className="text-[10px] text-muted">
              O lojista será obrigado a definir uma nova senha pessoal no primeiro acesso.
            </p>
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

      {/* Modal: Resumo de Acesso Pós-Criação */}
      <ModalShell
        open={Boolean(createdAccess)}
        onClose={() => setCreatedAccess(null)}
        title="Empresa criada com sucesso!"
        subtitle={createdAccess ? `Dados prontos para enviar ao lojista` : undefined}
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
                onClick={() =>
                  handleCopyWhatsAppAccess({
                    empresaNome: createdAccess.empresaNome,
                    slug: createdAccess.slug,
                    email: createdAccess.email,
                    senhaProvisoria: createdAccess.senhaProvisoria,
                    key: 'created-wa-copy',
                  })
                }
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
