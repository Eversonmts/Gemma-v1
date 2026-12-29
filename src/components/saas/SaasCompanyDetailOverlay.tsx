import React, { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  ArrowLeftRight,
  Ban,
  Building2,
  Check,
  CheckCircle2,
  Copy,
  CreditCard,
  Database,
  ExternalLink,
  Eye,
  EyeOff,
  FileText,
  Globe,
  History,
  KeyRound,
  LayoutDashboard,
  Link2,
  Lock,
  Mail,
  MessageCircle,
  PauseCircle,
  PlayCircle,
  Plus,
  PowerOff,
  Receipt,
  RotateCcw,
  Send,
  Settings2,
  ShieldAlert,
  Sparkles,
  Trash2,
  Unlock,
  Users,
  XCircle,
} from 'lucide-react';
import toast from 'react-hot-toast';
import {
  atualizarEmpresaSaas,
  buildWhatsAppAccessMessage,
  cancelarFaturaSaas,
  criarFaturaSaas,
  EmpresaOwnerAdmin,
  fetchEmpresaOwnerAdmin,
  fetchEquipeEmpresaSaas,
  fetchSaasEmpresaEventos,
  fetchSaasFaturas,
  formatCompetenciaLabel,
  formatDateDDMMYYYY,
  generateProvisionalPassword,
  gerenciarEmpresaSaas,
  getCurrentCompetencia,
  getEmpresaPanelUrl,
  getEmpresaStoreUrl,
  maskCpfCnpj,
  maskDateDDMMYYYY,
  normalizeStatusAssinatura,
  parseDateDDMMYYYYToISO,
  registrarPagamentoFaturaSaas,
  resetOrSetEmpresaOwnerPassword,
  resolveStatusOperacional,
  SAAS_PLAN_PRESETS,
  updateEmpresaOwnerEmail,
  verificarDependenciasEmpresaSaas,
} from '../../lib/saasAdminApi';
import { sendSellerPasswordResetEmail } from '../../lib/sellerPasswordResetApi';
import { formatarDataBR, formatBRL, getHojeLocalISO } from '../../lib/format';
import type {
  EmpresaAtiva,
  EmpresaStatusAssinatura,
  GerenciarEmpresaSaasAcao,
  ModulosAtivos,
  SaasEmpresaDependencias,
  SaasEmpresaEquipeItem,
  SaasEmpresaEvento,
  SaasFatura,
} from '../../types/gema';
import { FullScreenDetailOverlay } from '../ui/FullScreenDetailOverlay';
import { ModalShell } from '../ui/Modal';
import { Button } from '../ui/Button';
import { SkeletonBlock } from '../ui/Skeleton';
import {
  extractSupabaseError,
  SupabaseErrorAlert,
  SupabaseErrorState,
} from '../SupabaseErrorAlert';
import {
  SaasConfirmActionConfig,
  SaasConfirmActionModal,
} from './SaasConfirmActionModal';
import {
  getAssinaturaBadge,
  getAuditoriaAcaoLabel,
  getFaturaStatusMeta,
  getGerenciarAcaoLabel,
  getOperacionalBadge,
  isEmpresaSoftDeleted,
  isFaturaVencida,
  MODULE_OPTIONS_SAAS,
} from './saasStatusMeta';

export type SaasDetailTabId =
  | 'visao_geral'
  | 'dados'
  | 'plano'
  | 'pagamentos'
  | 'equipe'
  | 'configuracoes'
  | 'historico';

type FaturaFilterTab = 'todas' | 'pendentes' | 'pagas' | 'vencidas' | 'historico';

const DETAIL_TABS: Array<{
  id: SaasDetailTabId;
  label: string;
  icon: React.ReactNode;
}> = [
  { id: 'visao_geral', label: 'Visão geral', icon: <LayoutDashboard className="w-3.5 h-3.5" /> },
  { id: 'dados', label: 'Cadastro', icon: <FileText className="w-3.5 h-3.5" /> },
  { id: 'plano', label: 'Assinatura', icon: <CreditCard className="w-3.5 h-3.5" /> },
  { id: 'pagamentos', label: 'Faturas e pagamentos', icon: <Receipt className="w-3.5 h-3.5" /> },
  { id: 'equipe', label: 'Equipe', icon: <Users className="w-3.5 h-3.5" /> },
  { id: 'configuracoes', label: 'Configurações', icon: <Settings2 className="w-3.5 h-3.5" /> },
  { id: 'historico', label: 'Histórico administrativo', icon: <History className="w-3.5 h-3.5" /> },
];

function renderSituacaoValue(val: string | Record<string, any> | null | undefined): string {
  if (val === null || val === undefined || val === '') return '—';
  if (typeof val === 'string') return val;
  try {
    return JSON.stringify(val);
  } catch {
    return String(val);
  }
}

function formatDateTimeBR(iso?: string | null): string {
  if (!iso) return '—';
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return iso;
  return dt.toLocaleString('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

interface SaasCompanyDetailOverlayProps {
  empresa: EmpresaAtiva | null;
  initialTab?: SaasDetailTabId;
  isCurrentActive: boolean;
  onClose: () => void;
  onChanged: () => Promise<void>;
  onSwitchTenant: (emp: EmpresaAtiva) => Promise<void>;
}

export const SaasCompanyDetailOverlay: React.FC<SaasCompanyDetailOverlayProps> = ({
  empresa,
  initialTab = 'visao_geral',
  isCurrentActive,
  onClose,
  onChanged,
  onSwitchTenant,
}) => {
  const [activeTab, setActiveTab] = useState<SaasDetailTabId>(initialTab);
  const [detailError, setDetailError] = useState<SupabaseErrorState | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  // Sub-collections
  const [faturas, setFaturas] = useState<SaasFatura[]>([]);
  const [faturaFilterTab, setFaturaFilterTab] = useState<FaturaFilterTab>('todas');
  const [loadingFaturas, setLoadingFaturas] = useState(false);
  const [equipe, setEquipe] = useState<SaasEmpresaEquipeItem[]>([]);
  const [loadingEquipe, setLoadingEquipe] = useState(false);
  const [ownerAdmin, setOwnerAdmin] = useState<EmpresaOwnerAdmin | null>(null);
  const [eventos, setEventos] = useState<SaasEmpresaEvento[]>([]);
  const [loadingEventos, setLoadingEventos] = useState(false);
  const [eventosMissing, setEventosMissing] = useState(false);
  const [deps, setDeps] = useState<SaasEmpresaDependencias | null>(null);
  const [loadingDeps, setLoadingDeps] = useState(false);

  // Dados cadastrais form
  const [editNome, setEditNome] = useState('');
  const [editSlug, setEditSlug] = useState('');
  const [editFantasia, setEditFantasia] = useState('');
  const [editRazao, setEditRazao] = useState('');
  const [editDocumento, setEditDocumento] = useState('');
  const [editResponsavel, setEditResponsavel] = useState('');
  const [editEmailContato, setEditEmailContato] = useState('');
  const [editWhatsapp, setEditWhatsapp] = useState('');
  const [editEndereco, setEditEndereco] = useState('');
  const [editDominio, setEditDominio] = useState('');
  const [editChavePix, setEditChavePix] = useState('');
  const [editObsAdmin, setEditObsAdmin] = useState('');
  const [savingDados, setSavingDados] = useState(false);

  // Plano e assinatura form
  const [editPlano, setEditPlano] = useState('Essencial');
  const [editMensalidade, setEditMensalidade] = useState('0');
  const [editDiaVenc, setEditDiaVenc] = useState('10');
  const [editDataInicio, setEditDataInicio] = useState('');
  const [editDiasAvaliacao, setEditDiasAvaliacao] = useState('0');
  const [editDataFimAval, setEditDataFimAval] = useState('');
  const [editProxVencBR, setEditProxVencBR] = useState('');
  const [editStatusAssinatura, setEditStatusAssinatura] = useState<EmpresaStatusAssinatura>('ativa');
  const [editModulos, setEditModulos] = useState<ModulosAtivos>({});
  const [savingPlano, setSavingPlano] = useState(false);
  const [savingAssinaturaStatus, setSavingAssinaturaStatus] = useState(false);
  const [savingModulos, setSavingModulos] = useState(false);

  // Identidade visual, SEO, pagamentos e loja virtual
  const [editLogoUrl, setEditLogoUrl] = useState('');
  const [editFaviconUrl, setEditFaviconUrl] = useState('');
  const [editCorPrimaria, setEditCorPrimaria] = useState('#4B0BDB');
  const [editCorSecundaria, setEditCorSecundaria] = useState('#24105F');
  const [editSeoTitulo, setEditSeoTitulo] = useState('');
  const [editSeoDescricao, setEditSeoDescricao] = useState('');
  const [editSeoImagemUrl, setEditSeoImagemUrl] = useState('');
  const [editLojaDescricao, setEditLojaDescricao] = useState('');
  const [editLojaModalidade, setEditLojaModalidade] = useState<'regional' | 'nacional'>('regional');
  const [editLojaPersonalizacaoAtiva, setEditLojaPersonalizacaoAtiva] = useState(false);
  const [editMetodosPagamento, setEditMetodosPagamento] = useState<Record<string, any>>({});
  const [savingVisualLoja, setSavingVisualLoja] = useState(false);

  // Acesso do administrador principal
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

  // Nova cobrança modal
  const [isNewInvoiceOpen, setIsNewInvoiceOpen] = useState(false);
  const [invCompetencia, setInvCompetencia] = useState(getCurrentCompetencia());
  const [invValor, setInvValor] = useState('0');
  const [invVencimento, setInvVencimento] = useState(getHojeLocalISO());
  const [invDesconto, setInvDesconto] = useState('0');
  const [invAjuste, setInvAjuste] = useState('0');
  const [invObs, setInvObs] = useState('');
  const [creatingInvoice, setCreatingInvoice] = useState(false);

  // Registrar pagamento modal
  const [payingFatura, setPayingFatura] = useState<SaasFatura | null>(null);
  const [payValorRecebido, setPayValorRecebido] = useState('');
  const [payForma, setPayForma] = useState('pix');
  const [payData, setPayData] = useState(getHojeLocalISO());
  const [payTxId, setPayTxId] = useState('');
  const [payDesconto, setPayDesconto] = useState('0');
  const [payAjuste, setPayAjuste] = useState('0');
  const [payObs, setPayObs] = useState('');
  const [payingSubmitting, setPayingSubmitting] = useState(false);

  // Modal genérico de confirmação para operações críticas
  const [confirmConfig, setConfirmConfig] = useState<SaasConfirmActionConfig | null>(null);
  const [confirmHandler, setConfirmHandler] = useState<
    ((justification: string) => Promise<void>) | null
  >(null);
  const [confirmLoading, setConfirmLoading] = useState(false);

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

  const loadFaturas = useCallback(async (id: string) => {
    setLoadingFaturas(true);
    const res = await fetchSaasFaturas(id);
    if (res.error) {
      setDetailError(extractSupabaseError(res.error, 'Erro ao carregar cobranças'));
      setFaturas([]);
    } else {
      setFaturas(res.data);
    }
    setLoadingFaturas(false);
  }, []);

  const loadEquipe = useCallback(async (id: string) => {
    setLoadingEquipe(true);
    const [eqRes, ownerRes] = await Promise.all([
      fetchEquipeEmpresaSaas(id),
      fetchEmpresaOwnerAdmin(id),
    ]);
    setEquipe(eqRes.data || []);
    setOwnerAdmin(ownerRes.data || null);
    setEditOwnerEmail(ownerRes.data?.email || '');
    setLoadingEquipe(false);
  }, []);

  const loadEventos = useCallback(async (id: string) => {
    setLoadingEventos(true);
    const res = await fetchSaasEmpresaEventos(id, 150);
    setEventosMissing(res.tableMissing);
    if (res.error) {
      setDetailError(
        extractSupabaseError(res.error, 'Erro ao carregar histórico administrativo')
      );
      setEventos([]);
    } else {
      setEventos(res.data);
    }
    setLoadingEventos(false);
  }, []);

  const loadDeps = useCallback(async (id: string) => {
    setLoadingDeps(true);
    const res = await verificarDependenciasEmpresaSaas(id);
    if (res.error) {
      setDeps(null);
      toast.error(res.error.message || 'Não foi possível consultar vínculos desta empresa.');
    } else {
      setDeps(res.data);
    }
    setLoadingDeps(false);
  }, []);

  useEffect(() => {
    if (!empresa) return;
    setActiveTab(initialTab);
    setFaturaFilterTab('todas');
    setDetailError(null);
    setOwnerFeedback(null);
    setOwnerNewPassword('');
    setShowOwnerPassword(false);
    setDeps(null);

    setEditNome(empresa.nome || '');
    setEditSlug(empresa.slug || '');
    setEditFantasia(empresa.nome_fantasia || '');
    setEditRazao(empresa.razao_social || '');
    setEditDocumento(maskCpfCnpj(empresa.documento || ''));
    setEditResponsavel(empresa.responsavel_nome || '');
    setEditEmailContato(empresa.email_contato || '');
    setEditWhatsapp(empresa.whatsapp_oficial || '');
    setEditEndereco(empresa.endereco_completo || '');
    setEditDominio(empresa.dominio_customizado || '');
    setEditChavePix(empresa.chave_pix || '');
    setEditObsAdmin(empresa.observacoes_admin || '');

    setEditPlano(empresa.plano_nome || 'Essencial');
    setEditMensalidade(String(Number(empresa.valor_mensalidade) || 0));
    setEditDiaVenc(empresa.dia_vencimento ? String(empresa.dia_vencimento) : '10');
    setEditDataInicio(empresa.data_inicio || '');
    setEditDiasAvaliacao(String(Number(empresa.dias_avaliacao) || 0));
    setEditDataFimAval(empresa.data_fim_avaliacao || '');
    setEditProxVencBR(formatDateDDMMYYYY(empresa.proximo_vencimento));
    setEditStatusAssinatura(normalizeStatusAssinatura(empresa));
    setEditModulos({ ...(empresa.modulos_ativos || {}) });

    setEditLogoUrl(empresa.logo_url || '');
    setEditFaviconUrl(empresa.favicon_url || '');
    setEditCorPrimaria(empresa.cor_primaria || '#4B0BDB');
    setEditCorSecundaria(empresa.cor_secundaria || '#24105F');
    setEditSeoTitulo(empresa.seo_titulo || '');
    setEditSeoDescricao(empresa.seo_descricao || '');
    setEditSeoImagemUrl(empresa.seo_imagem_url || '');
    setEditLojaDescricao(empresa.loja_descricao || '');
    setEditLojaModalidade(empresa.loja_modalidade === 'nacional' ? 'nacional' : 'regional');
    setEditLojaPersonalizacaoAtiva(Boolean(empresa.loja_personalizacao_ativa));
    setEditMetodosPagamento(
      empresa.metodos_pagamento && typeof empresa.metodos_pagamento === 'object'
        ? { ...empresa.metodos_pagamento }
        : {}
    );

    void loadFaturas(empresa.id);
    void loadEquipe(empresa.id);
    void loadEventos(empresa.id);
  }, [empresa?.id, initialTab, loadEventos, loadEquipe, loadFaturas]);

  // Keep subscription selector synchronized when parent refreshes empresa
  useEffect(() => {
    if (!empresa) return;
    setEditStatusAssinatura(normalizeStatusAssinatura(empresa));
  }, [empresa]);

  const requestCriticalAction = (
    cfg: SaasConfirmActionConfig,
    handler: (justification: string) => Promise<void>
  ) => {
    setConfirmConfig(cfg);
    setConfirmHandler(() => handler);
  };

  const executeConfirmAction = async (justification: string) => {
    if (!confirmHandler) return;
    setConfirmLoading(true);
    try {
      await confirmHandler(justification);
      setConfirmConfig(null);
      setConfirmHandler(null);
    } finally {
      setConfirmLoading(false);
    }
  };

  if (!empresa) return null;

  const todayISO = getHojeLocalISO();
  const currentOp = resolveStatusOperacional(empresa);
  const currentAss = normalizeStatusAssinatura(empresa);
  const opBadge = getOperacionalBadge(currentOp);
  const assBadge = getAssinaturaBadge(currentAss);
  const softDeleted = isEmpresaSoftDeleted(empresa);
  const storeUrl = getEmpresaStoreUrl(empresa.slug);
  const panelUrl = getEmpresaPanelUrl(empresa.slug);

  const faturasPendentes = faturas.filter((f) => {
    const st = String(f.status || '').toLowerCase();
    return st === 'pendente' && !isFaturaVencida(f, todayISO);
  });
  const faturasPagas = faturas.filter(
    (f) => String(f.status || '').toLowerCase() === 'pago'
  );
  const faturasVencidas = faturas.filter((f) => isFaturaVencida(f, todayISO));
  const faturasHistoricoPag = faturas
    .filter(
      (f) =>
        String(f.status || '').toLowerCase() === 'pago' ||
        Boolean(f.data_pagamento)
    )
    .sort((a, b) =>
      String(b.data_pagamento || b.data_vencimento || '').localeCompare(
        String(a.data_pagamento || a.data_vencimento || '')
      )
    );

  const filteredFaturas = (() => {
    switch (faturaFilterTab) {
      case 'pendentes':
        return faturasPendentes;
      case 'pagas':
        return faturasPagas;
      case 'vencidas':
        return faturasVencidas;
      case 'historico':
        return faturasHistoricoPag;
      default:
        return faturas;
    }
  })();

  const totalRecebido = faturasPagas.reduce(
    (acc, f) => acc + (Number(f.valor_recebido ?? f.valor) || 0),
    0
  );
  const totalEmAberto = faturas
    .filter((f) =>
      ['pendente', 'atrasado', 'vencido'].includes(String(f.status || '').toLowerCase())
    )
    .reduce((acc, f) => acc + (Number(f.valor) || 0), 0);

  /**
   * Aciona exclusivamente a RPC oficial public.gerenciar_empresa_saas.
   * Só exibe sucesso e atualiza a tela após receber resposta confirmada do Supabase.
   */
  const handleGerenciarAcao = (
    acao: GerenciarEmpresaSaasAcao,
    opts: {
      title: string;
      description: string;
      tone: 'danger' | 'warning' | 'primary';
      requireJustification: boolean;
      minJustificationLength?: number;
      requireSlugConfirm?: string;
      confirmLabel: string;
    }
  ) => {
    requestCriticalAction(
      {
        title: opts.title,
        subtitle: `${empresa.nome} (${empresa.slug})`,
        description: opts.description,
        tone: opts.tone,
        requireJustification: opts.requireJustification,
        minJustificationLength: opts.requireJustification
          ? opts.minJustificationLength ?? 5
          : 0,
        requireSlugConfirm: opts.requireSlugConfirm,
        confirmLabel: opts.confirmLabel,
      },
      async (just) => {
        setDetailError(null);
        const res = await gerenciarEmpresaSaas({
          empresaId: empresa.id,
          acao,
          justificativa: just || null,
        });
        if (!res.ok) {
          const errObj = res.error || { message: res.message || 'Operação recusada.' };
          setDetailError(
            extractSupabaseError(
              errObj,
              `Erro ao executar "${getGerenciarAcaoLabel(acao)}"`
            )
          );
          toast.error(res.message || `Falha ao executar "${getGerenciarAcaoLabel(acao)}".`);
          return;
        }
        toast.success(
          res.message || `Ação "${getGerenciarAcaoLabel(acao)}" executada com sucesso.`
        );
        await Promise.all([onChanged(), loadEventos(empresa.id)]);
      }
    );
  };

  const handleActionAtivar = () =>
    handleGerenciarAcao('ativar', {
      title: 'Ativar empresa',
      description:
        'A situação operacional será definida como Ativa. A situação da assinatura (financeira) não será alterada automaticamente.',
      tone: 'primary',
      requireJustification: false,
      confirmLabel: 'Ativar Empresa',
    });

  const handleActionOffline = () =>
    handleGerenciarAcao('offline', {
      title: 'Deixar empresa offline',
      description:
        'A empresa ficará temporariamente offline sem afetar o status da assinatura nem marcar como inadimplente.',
      tone: 'warning',
      requireJustification: false,
      confirmLabel: 'Deixar Offline',
    });

  const handleActionSuspender = () =>
    handleGerenciarAcao('suspender', {
      title: 'Suspender empresa',
      description:
        'A operação será suspensa preservando todos os dados. A situação da assinatura permanece independente.',
      tone: 'warning',
      requireJustification: true,
      minJustificationLength: 5,
      confirmLabel: 'Confirmar Suspensão',
    });

  const handleActionBloquear = () =>
    handleGerenciarAcao('bloquear', {
      title: 'Bloquear empresa',
      description:
        'O acesso operacional será bloqueado preservando integralmente os registros. O bloqueio não altera automaticamente status_assinatura.',
      tone: 'danger',
      requireJustification: true,
      minJustificationLength: 5,
      confirmLabel: 'Confirmar Bloqueio',
    });

  const handleActionEncerrar = () =>
    handleGerenciarAcao('encerrar', {
      title: 'Encerrar empresa',
      description:
        'A operação da empresa será encerrada administrativamente sem apagar dados, pedidos, faturas ou histórico.',
      tone: 'danger',
      requireJustification: true,
      minJustificationLength: 5,
      confirmLabel: 'Confirmar Encerramento',
    });

  const handleActionExcluirLogica = () =>
    handleGerenciarAcao('excluir', {
      title: 'Excluir logicamente',
      description:
        'A empresa será arquivada (excluída logicamente) e movida para a aba Arquivadas. Nenhum dado físico será apagado e ela poderá ser restaurada posteriormente.',
      tone: 'danger',
      requireJustification: true,
      minJustificationLength: 10,
      requireSlugConfirm: empresa.slug,
      confirmLabel: 'Confirmar Exclusão Lógica',
    });

  const handleActionRestaurar = () =>
    handleGerenciarAcao('restaurar', {
      title: 'Restaurar empresa',
      description:
        'A empresa sairá da aba Arquivadas e retornará à listagem principal de empresas, preservando todos os dados e histórico.',
      tone: 'primary',
      requireJustification: false,
      confirmLabel: 'Restaurar Empresa',
    });

  const sanitizeSlugInput = (raw: string) =>
    raw
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9-]+/g, '-')
      .replace(/^-+|-+$/g, '');

  const handleSaveDados = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanNome = editNome.trim();
    const cleanSlug = sanitizeSlugInput(editSlug);
    const cleanDomain = editDominio
      .trim()
      .replace(/^https?:\/\//i, '')
      .replace(/\/+$/, '');

    if (!cleanNome) {
      toast.error('Informe o nome da empresa.');
      return;
    }
    if (!cleanSlug) {
      toast.error('Informe um slug válido (apenas letras minúsculas, números e hífens).');
      return;
    }

    const patch: Partial<EmpresaAtiva> = {};
    const addIfChanged = <K extends keyof EmpresaAtiva>(
      key: K,
      nextVal: EmpresaAtiva[K],
      prevVal: unknown
    ) => {
      const normalizedPrev = prevVal === undefined ? null : prevVal;
      const normalizedNext = nextVal === undefined ? null : nextVal;
      if (normalizedNext !== normalizedPrev) {
        patch[key] = nextVal;
      }
    };

    addIfChanged('nome', cleanNome, empresa.nome || '');
    addIfChanged('slug', cleanSlug, empresa.slug || '');
    addIfChanged('nome_fantasia', editFantasia.trim() || null, empresa.nome_fantasia || null);
    addIfChanged('razao_social', editRazao.trim() || null, empresa.razao_social || null);
    addIfChanged(
      'documento',
      editDocumento.replace(/\D/g, '') || null,
      (empresa.documento || '').replace(/\D/g, '') || null
    );
    addIfChanged('responsavel_nome', editResponsavel.trim() || null, empresa.responsavel_nome || null);
    addIfChanged(
      'email_contato',
      editEmailContato.trim().toLowerCase() || null,
      empresa.email_contato ? empresa.email_contato.trim().toLowerCase() : null
    );
    addIfChanged('whatsapp_oficial', editWhatsapp.trim() || null, empresa.whatsapp_oficial || null);
    addIfChanged('endereco_completo', editEndereco.trim() || null, empresa.endereco_completo || null);
    addIfChanged('dominio_customizado', cleanDomain || null, empresa.dominio_customizado || null);
    addIfChanged('chave_pix', editChavePix.trim() || null, empresa.chave_pix || null);
    addIfChanged('observacoes_admin', editObsAdmin.trim() || null, empresa.observacoes_admin || null);

    if (Object.keys(patch).length === 0) {
      toast('Nenhuma alteração cadastral para salvar.', { icon: 'ℹ️' });
      return;
    }

    setSavingDados(true);
    setDetailError(null);
    try {
      const res = await atualizarEmpresaSaas(empresa.id, patch);
      if (!res.ok) {
        setDetailError(extractSupabaseError(res.error, 'Erro ao salvar dados cadastrais'));
        return;
      }
      if (res.warning) toast(res.warning, { icon: '⚠️', duration: 7000 });
      else toast.success('Dados cadastrais salvos!');
      await Promise.all([onChanged(), loadEventos(empresa.id)]);
    } finally {
      setSavingDados(false);
    }
  };

  const handleSavePlano = async (e: React.FormEvent) => {
    e.preventDefault();
    const mensalidade = Number(String(editMensalidade).replace(',', '.'));
    if (Number.isNaN(mensalidade) || mensalidade < 0) {
      toast.error('Valor de mensalidade inválido.');
      return;
    }
    const parsedProxVenc = parseDateDDMMYYYYToISO(editProxVencBR);
    if (parsedProxVenc === null) {
      toast.error('Próximo vencimento inválido. Use DD/MM/AAAA.');
      return;
    }
    const parsedDia = editDiaVenc ? Math.min(31, Math.max(1, parseInt(editDiaVenc, 10) || 10)) : null;
    const parsedDiasAval = Math.max(0, parseInt(editDiasAvaliacao, 10) || 0);

    const patch: Partial<EmpresaAtiva> = {};
    if ((editPlano.trim() || 'Essencial') !== (empresa.plano_nome || 'Essencial')) {
      patch.plano_nome = editPlano.trim() || 'Essencial';
    }
    if (mensalidade !== (Number(empresa.valor_mensalidade) || 0)) {
      patch.valor_mensalidade = mensalidade;
    }
    if (parsedDia !== (empresa.dia_vencimento ?? null)) {
      patch.dia_vencimento = parsedDia;
    }
    if ((editDataInicio || null) !== (empresa.data_inicio || null)) {
      patch.data_inicio = editDataInicio || null;
    }
    if (parsedDiasAval !== (Number(empresa.dias_avaliacao) || 0)) {
      patch.dias_avaliacao = parsedDiasAval;
    }
    if ((editDataFimAval || null) !== (empresa.data_fim_avaliacao || null)) {
      patch.data_fim_avaliacao = editDataFimAval || null;
    }
    if ((parsedProxVenc || null) !== (empresa.proximo_vencimento || null)) {
      patch.proximo_vencimento = parsedProxVenc || null;
    }

    if (Object.keys(patch).length === 0) {
      toast('Nenhuma alteração de assinatura para salvar.', { icon: 'ℹ️' });
      return;
    }

    setSavingPlano(true);
    setDetailError(null);
    try {
      const res = await atualizarEmpresaSaas(empresa.id, patch);
      if (!res.ok) {
        setDetailError(extractSupabaseError(res.error, 'Erro ao salvar plano'));
        return;
      }
      if (res.warning) toast(res.warning, { icon: '⚠️', duration: 7000 });
      else toast.success('Plano e assinatura atualizados!');
      await Promise.all([onChanged(), loadEventos(empresa.id)]);
    } finally {
      setSavingPlano(false);
    }
  };

  const handleSaveAssinaturaStatus = async () => {
    if (editStatusAssinatura === normalizeStatusAssinatura(empresa)) {
      toast('A situação da assinatura já está com este valor.', { icon: 'ℹ️' });
      return;
    }
    setSavingAssinaturaStatus(true);
    setDetailError(null);
    try {
      const res = await atualizarEmpresaSaas(empresa.id, {
        status_assinatura: editStatusAssinatura,
      });
      if (!res.ok) {
        setDetailError(
          extractSupabaseError(res.error, 'Erro ao atualizar status da assinatura')
        );
        return;
      }
      toast.success('Situação da assinatura atualizada!');
      await Promise.all([onChanged(), loadEventos(empresa.id)]);
    } finally {
      setSavingAssinaturaStatus(false);
    }
  };

  const handleSaveModulos = async () => {
    setSavingModulos(true);
    setDetailError(null);
    try {
      const res = await atualizarEmpresaSaas(empresa.id, {
        modulos_ativos: editModulos,
      });
      if (!res.ok) {
        setDetailError(extractSupabaseError(res.error, 'Erro ao salvar módulos'));
        return;
      }
      if (res.warning) toast(res.warning, { icon: '⚠️', duration: 7000 });
      else toast.success('Módulos da empresa atualizados!');
      await Promise.all([onChanged(), loadEventos(empresa.id)]);
    } finally {
      setSavingModulos(false);
    }
  };

  const handleSaveVisualLoja = async (e: React.FormEvent) => {
    e.preventDefault();
    const patch: Partial<EmpresaAtiva> = {};
    const addStr = <K extends keyof EmpresaAtiva>(
      key: K,
      next: string,
      prev?: string | null
    ) => {
      const cleanNext = next.trim() || null;
      const cleanPrev = (prev || '').trim() || null;
      if (cleanNext !== cleanPrev) {
        patch[key] = cleanNext as EmpresaAtiva[K];
      }
    };

    addStr('logo_url', editLogoUrl, empresa.logo_url);
    addStr('favicon_url', editFaviconUrl, empresa.favicon_url);
    addStr('cor_primaria', editCorPrimaria, empresa.cor_primaria);
    addStr('cor_secundaria', editCorSecundaria, empresa.cor_secundaria);
    addStr('seo_titulo', editSeoTitulo, empresa.seo_titulo);
    addStr('seo_descricao', editSeoDescricao, empresa.seo_descricao);
    addStr('seo_imagem_url', editSeoImagemUrl, empresa.seo_imagem_url);
    addStr('loja_descricao', editLojaDescricao, empresa.loja_descricao);

    const prevModalidade = empresa.loja_modalidade === 'nacional' ? 'nacional' : 'regional';
    if (editLojaModalidade !== prevModalidade) {
      patch.loja_modalidade = editLojaModalidade;
    }
    if (editLojaPersonalizacaoAtiva !== Boolean(empresa.loja_personalizacao_ativa)) {
      patch.loja_personalizacao_ativa = editLojaPersonalizacaoAtiva;
    }

    const prevMetodos =
      empresa.metodos_pagamento && typeof empresa.metodos_pagamento === 'object'
        ? empresa.metodos_pagamento
        : {};
    if (JSON.stringify(editMetodosPagamento) !== JSON.stringify(prevMetodos)) {
      patch.metodos_pagamento = editMetodosPagamento;
    }

    if (Object.keys(patch).length === 0) {
      toast('Nenhuma alteração de identidade visual ou loja para salvar.', { icon: 'ℹ️' });
      return;
    }

    setSavingVisualLoja(true);
    setDetailError(null);
    try {
      const res = await atualizarEmpresaSaas(empresa.id, patch);
      if (!res.ok) {
        setDetailError(
          extractSupabaseError(res.error, 'Erro ao salvar identidade visual e configurações da loja')
        );
        return;
      }
      if (res.warning) toast(res.warning, { icon: '⚠️', duration: 7000 });
      else toast.success('Identidade visual e configurações da loja salvas!');
      await Promise.all([onChanged(), loadEventos(empresa.id)]);
    } finally {
      setSavingVisualLoja(false);
    }
  };

  const handleCreateInvoice = async (e: React.FormEvent) => {
    e.preventDefault();
    const val = Number(String(invValor).replace(',', '.'));
    const desc = Number(String(invDesconto).replace(',', '.')) || 0;
    const aj = Number(String(invAjuste).replace(',', '.')) || 0;
    if (Number.isNaN(val) || val < 0) {
      toast.error('Informe um valor válido para a cobrança.');
      return;
    }
    setCreatingInvoice(true);
    try {
      const res = await criarFaturaSaas({
        empresaId: empresa.id,
        competencia: invCompetencia,
        valor: val,
        dataVencimento: invVencimento,
        desconto: desc,
        ajuste: aj,
        observacao: invObs,
      });
      if (!res.ok) {
        setDetailError(extractSupabaseError(res.error, 'Erro ao gerar cobrança'));
        return;
      }
      toast.success('Cobrança gerada com sucesso!');
      setIsNewInvoiceOpen(false);
      await Promise.all([loadFaturas(empresa.id), loadEventos(empresa.id), onChanged()]);
    } finally {
      setCreatingInvoice(false);
    }
  };

  const handleConfirmPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!payingFatura) return;
    const vr = Number(String(payValorRecebido).replace(',', '.'));
    const desc = Number(String(payDesconto).replace(',', '.')) || 0;
    const aj = Number(String(payAjuste).replace(',', '.')) || 0;
    if (Number.isNaN(vr) || vr < 0) {
      toast.error('Informe um valor recebido válido.');
      return;
    }
    setPayingSubmitting(true);
    try {
      const res = await registrarPagamentoFaturaSaas({
        faturaId: payingFatura.id,
        valorRecebido: vr,
        dataPagamento: payData,
        formaPagamento: payForma,
        identificadorTransacao: payTxId,
        desconto: desc,
        ajuste: aj,
        observacao: payObs,
      });
      if (!res.ok) {
        setDetailError(extractSupabaseError(res.error, 'Erro ao registrar pagamento'));
        return;
      }
      toast.success('Pagamento manual registrado!');
      setPayingFatura(null);
      await Promise.all([loadFaturas(empresa.id), loadEventos(empresa.id), onChanged()]);
    } finally {
      setPayingSubmitting(false);
    }
  };

  const handleCancelInvoice = (fat: SaasFatura) => {
    requestCriticalAction(
      {
        title: 'Cancelar cobrança',
        subtitle: `${formatCompetenciaLabel(fat.competencia)} · ${formatBRL(fat.valor)}`,
        description:
          'A cobrança será marcada como cancelada e permanecerá registrada no histórico financeiro.',
        tone: 'warning',
        requireJustification: true,
        minJustificationLength: 5,
        confirmLabel: 'Confirmar Cancelamento',
      },
      async (just) => {
        const res = await cancelarFaturaSaas({ faturaId: fat.id, justificativa: just });
        if (!res.ok) {
          setDetailError(extractSupabaseError(res.error, 'Erro ao cancelar cobrança'));
          toast.error(res.error?.message || 'Erro ao cancelar cobrança.');
          return;
        }
        toast.success('Cobrança cancelada.');
        await Promise.all([loadFaturas(empresa.id), loadEventos(empresa.id), onChanged()]);
      }
    );
  };

  const handleSaveOwnerEmailOnly = async () => {
    if (!ownerAdmin) return;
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
          text: res.error?.message || 'Não foi possível atualizar o e-mail.',
        });
        return;
      }
      setOwnerAdmin((prev) => (prev ? { ...prev, email: cleanEmail } : prev));
      setOwnerFeedback({ tone: 'success', text: 'E-mail atualizado em usuarios_equipe.' });
      toast.success('E-mail atualizado!');
      await loadEquipe(empresa.id);
    } finally {
      setSavingOwnerEmail(false);
    }
  };

  const handleResetOwnerPassword = async () => {
    const cleanEmail = editOwnerEmail.trim().toLowerCase();
    if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      toast.error('Informe um e-mail válido para o administrador.');
      return;
    }
    const pwd = ownerNewPassword.trim();
    if (pwd.length < 6) {
      toast.error('Informe ou gere uma senha provisória com pelo menos 6 caracteres.');
      return;
    }
    setResettingPassword(true);
    setOwnerFeedback(null);
    try {
      const res = await resetOrSetEmpresaOwnerPassword({
        empresaId: empresa.id,
        ownerTeamId: ownerAdmin?.id || null,
        ownerAuthUserId: ownerAdmin?.auth_user_id || null,
        ownerName: ownerAdmin?.nome || empresa.responsavel_nome || empresa.nome,
        ownerEmail: cleanEmail,
        newPassword: pwd,
        mode: 'reset',
      });
      if (res.ok && res.authUpdated) {
        toast.success('Senha redefinida com troca obrigatória no 1º acesso.');
        setOwnerFeedback({
          tone: res.warning ? 'warning' : 'success',
          text:
            res.warning ||
            'Senha atualizada no Supabase Auth com troca obrigatória ativada.',
        });
        await loadEquipe(empresa.id);
      } else {
        setOwnerFeedback({
          tone: res.flagUpdated ? 'warning' : 'error',
          text: res.error || 'Não foi possível redefinir a senha diretamente no Auth.',
        });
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
      if (!res.ok) toast.error(res.error || 'Erro ao enviar e-mail.');
      else toast.success(res.message || 'E-mail de redefinição enviado!');
    } finally {
      setSendingResetEmail(false);
    }
  };

  const copyWhatsAppAccess = (key: string) => {
    const msg = buildWhatsAppAccessMessage({
      empresaNome: editNome.trim() || empresa.nome,
      slug: empresa.slug,
      email: editOwnerEmail.trim(),
      senhaProvisoria: ownerNewPassword.trim() || undefined,
      dominioCustomizado: editDominio.trim() || null,
    });
    void copyText(key, msg, 'Dados de acesso (WhatsApp)');
  };

  return (
    <>
      <FullScreenDetailOverlay
        open={Boolean(empresa)}
        onClose={onClose}
        backLabel="Voltar para Empresas"
        maxWidthClass="max-w-5xl"
        headerTone="gradient"
        icon={<Building2 className="w-4 h-4" />}
        title={empresa.nome}
        subtitle={`Slug: ${empresa.slug} · Operacional: ${opBadge.label} · Assinatura: ${assBadge.label}`}
      >
        <div className="space-y-4">
          <SupabaseErrorAlert
            error={detailError}
            onDismiss={() => setDetailError(null)}
          />

          {softDeleted && (
            <div className="p-3 rounded-xl border border-rose-300 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/40 text-xs text-rose-800 dark:text-rose-200 flex flex-wrap items-center justify-between gap-2">
              <div>
                <strong>Empresa arquivada (exclusão lógica)</strong> em{' '}
                {formatDateTimeBR(empresa.excluida_em)}.
                {empresa.excluida_por && ` Por: ${empresa.excluida_por}.`}
                {empresa.motivo_exclusao && ` Motivo: ${empresa.motivo_exclusao}`}
              </div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                leftIcon={<RotateCcw className="w-3.5 h-3.5" />}
                onClick={handleActionRestaurar}
              >
                Restaurar
              </Button>
            </div>
          )}

          {/* Barra de 7 abas */}
          <div className="flex items-center gap-1 overflow-x-auto p-1 bg-surface border border-border rounded-xl">
            {DETAIL_TABS.map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`h-8 px-3 rounded-lg text-xs font-bold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                  activeTab === tab.id
                    ? 'gema-gradient text-white'
                    : 'text-muted hover:text-ink hover:bg-surface-2'
                }`}
              >
                {tab.icon}
                <span>{tab.label}</span>
              </button>
            ))}
          </div>

          {/* ================= 1. VISÃO GERAL ================= */}
          {activeTab === 'visao_geral' && (
            <div className="space-y-3">
              {/* Situações estritamente separadas */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="p-4 rounded-2xl bg-surface border border-border space-y-1.5">
                  <p className="text-[10px] font-semibold uppercase tracking-wide text-muted">
                    Situação operacional
                  </p>
                  <div className="flex items-center gap-2">
                    <span
                      className={`text-xs font-bold px-2.5 py-1 rounded-lg border ${opBadge.className}`}
                    >
                      {opBadge.label}
                    </span>
                  </div>
                  <p className="text-[11px] text-muted">{opBadge.description}</p>
                  {(empresa.motivo_bloqueio || empresa.justificativa_status || empresa.status_alterado_em) && (
                    <div className="mt-2 pt-2 border-t border-border/70 text-[11px] space-y-0.5 text-muted">
                      {empresa.motivo_bloqueio && (
                        <p>
                          <strong className="text-ink">Motivo do bloqueio:</strong>{' '}
                          {empresa.motivo_bloqueio}
                        </p>
                      )}
                      {empresa.justificativa_status && (
                        <p>
                          <strong className="text-ink">Justificativa:</strong>{' '}
                          {empresa.justificativa_status}
                        </p>
                      )}
                      {empresa.status_alterado_em && (
                        <p>
                          <strong className="text-ink">Alterado em:</strong>{' '}
                          {formatDateTimeBR(empresa.status_alterado_em)}
                          {empresa.status_alterado_por ? ` · por ${empresa.status_alterado_por}` : ''}
                        </p>
                      )}
                    </div>
                  )}
                </div>

                <div className="p-4 rounded-2xl bg-surface border border-border space-y-1.5">
                  <p className="text-[10px] font-semibold uppercase tracking-wide text-muted">
                    Situação da assinatura (financeira)
                  </p>
                  <div className="flex items-center gap-2">
                    <span
                      className={`text-xs font-bold px-2.5 py-1 rounded-lg border ${assBadge.className}`}
                    >
                      {assBadge.label}
                    </span>
                  </div>
                  <p className="text-[11px] text-muted">{assBadge.description}</p>
                  <div className="mt-2 pt-2 border-t border-border/70 text-[11px] space-y-0.5 text-muted">
                    <p>
                      <strong className="text-ink">Cadastrada em:</strong>{' '}
                      {empresa.created_at ? formatDateTimeBR(empresa.created_at) : '—'}
                    </p>
                    <p>
                      <strong className="text-ink">Próximo vencimento:</strong>{' '}
                      {empresa.proximo_vencimento
                        ? formatDateDDMMYYYY(empresa.proximo_vencimento)
                        : '—'}
                    </p>
                  </div>
                </div>
              </div>

              {/* KPIs da empresa */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                <div className="p-3 rounded-xl bg-surface border border-border">
                  <p className="text-[10px] font-semibold uppercase text-muted">Valor mensal</p>
                  <p className="mt-1 text-lg font-bold font-mono-num text-ink">
                    {formatBRL(Number(empresa.valor_mensalidade) || 0)}
                  </p>
                </div>
                <div className="p-3 rounded-xl bg-surface border border-border">
                  <p className="text-[10px] font-semibold uppercase text-muted">Total recebido</p>
                  <p className="mt-1 text-lg font-bold font-mono-num text-emerald-600 dark:text-emerald-400">
                    {formatBRL(totalRecebido)}
                  </p>
                </div>
                <div className="p-3 rounded-xl bg-surface border border-border">
                  <p className="text-[10px] font-semibold uppercase text-muted">Em aberto</p>
                  <p className="mt-1 text-lg font-bold font-mono-num text-amber-600 dark:text-amber-400">
                    {formatBRL(totalEmAberto)}
                  </p>
                </div>
                <div className="p-3 rounded-xl bg-surface border border-border">
                  <p className="text-[10px] font-semibold uppercase text-muted">Equipe / Vencidas</p>
                  <p className="mt-1 text-lg font-bold font-mono-num text-ink">
                    {equipe.length} ·{' '}
                    <span className={faturasVencidas.length > 0 ? 'text-rose-600' : 'text-muted'}>
                      {faturasVencidas.length}
                    </span>
                  </p>
                </div>
              </div>

              {/* Ações administrativas via public.gerenciar_empresa_saas */}
              <div className="p-4 rounded-2xl bg-surface border border-border space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="text-xs font-bold text-ink">Ações administrativas</p>
                    <p className="text-[11px] text-muted">
                      Operações executadas diretamente no banco via{' '}
                      <code className="font-mono">gerenciar_empresa_saas</code> sem alterar{' '}
                      <code className="font-mono">status_assinatura</code> automaticamente.
                    </p>
                  </div>
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button
                    type="button"
                    size="sm"
                    variant={isCurrentActive ? 'outline' : 'gradient'}
                    leftIcon={<ArrowLeftRight className="w-3.5 h-3.5" />}
                    disabled={isCurrentActive}
                    onClick={() => void onSwitchTenant(empresa)}
                  >
                    {isCurrentActive ? 'Em uso agora' : 'Alternar para esta empresa'}
                  </Button>

                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    leftIcon={<FileText className="w-3.5 h-3.5" />}
                    onClick={() => setActiveTab('dados')}
                  >
                    Editar cadastro
                  </Button>

                  {!softDeleted && currentOp !== 'ativa' && (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      leftIcon={
                        currentOp === 'bloqueada' ? (
                          <Unlock className="w-3.5 h-3.5 text-emerald-600" />
                        ) : (
                          <PlayCircle className="w-3.5 h-3.5 text-emerald-600" />
                        )
                      }
                      onClick={handleActionAtivar}
                    >
                      Ativar
                    </Button>
                  )}

                  {!softDeleted && currentOp !== 'offline' && (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      leftIcon={<PowerOff className="w-3.5 h-3.5 text-slate-600" />}
                      onClick={handleActionOffline}
                    >
                      Deixar offline
                    </Button>
                  )}

                  {!softDeleted && currentOp !== 'bloqueada' && (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      leftIcon={<Lock className="w-3.5 h-3.5 text-rose-600" />}
                      onClick={handleActionBloquear}
                    >
                      Bloquear
                    </Button>
                  )}

                  {!softDeleted && currentOp !== 'suspensa' && (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      leftIcon={<PauseCircle className="w-3.5 h-3.5 text-amber-600" />}
                      onClick={handleActionSuspender}
                    >
                      Suspender
                    </Button>
                  )}

                  {!softDeleted && currentOp !== 'encerrada' && (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      leftIcon={<Ban className="w-3.5 h-3.5 text-zinc-600 dark:text-zinc-300" />}
                      onClick={handleActionEncerrar}
                    >
                      Encerrar
                    </Button>
                  )}

                  {softDeleted ? (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      leftIcon={<RotateCcw className="w-3.5 h-3.5 text-emerald-600" />}
                      onClick={handleActionRestaurar}
                    >
                      Restaurar
                    </Button>
                  ) : (
                    <Button
                      type="button"
                      size="sm"
                      variant="danger"
                      leftIcon={<Trash2 className="w-3.5 h-3.5" />}
                      onClick={handleActionExcluirLogica}
                    >
                      Excluir logicamente
                    </Button>
                  )}
                </div>
              </div>

              {/* Links oficiais */}
              <div className="p-4 rounded-2xl bg-surface border border-border space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Link2 className="w-4 h-4 text-primary" />
                    <span className="text-xs font-bold text-ink">Endereços oficiais</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => copyWhatsAppAccess(`wa-overview-${empresa.id}`)}
                    className="h-7 px-2.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <MessageCircle className="w-3.5 h-3.5" />
                    Copiar acesso (WhatsApp)
                  </button>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs font-mono">
                  <div className="flex items-center gap-1.5 p-2 rounded-lg bg-surface-2 border border-border">
                    <span className="truncate flex-1">{storeUrl}</span>
                    <button
                      type="button"
                      onClick={() => void copyText('ov-store', storeUrl, 'Link da loja')}
                      className="text-muted hover:text-primary cursor-pointer"
                    >
                      {copiedKey === 'ov-store' ? <Check className="w-3.5 h-3.5 text-emerald-500" /> : <Copy className="w-3.5 h-3.5" />}
                    </button>
                    <a href={storeUrl} target="_blank" rel="noopener noreferrer" className="text-muted hover:text-primary">
                      <ExternalLink className="w-3.5 h-3.5" />
                    </a>
                  </div>
                  <div className="flex items-center gap-1.5 p-2 rounded-lg bg-surface-2 border border-border">
                    <span className="truncate flex-1">{panelUrl}</span>
                    <button
                      type="button"
                      onClick={() => void copyText('ov-panel', panelUrl, 'Link do painel')}
                      className="text-muted hover:text-primary cursor-pointer"
                    >
                      {copiedKey === 'ov-panel' ? <Check className="w-3.5 h-3.5 text-emerald-500" /> : <Copy className="w-3.5 h-3.5" />}
                    </button>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* ================= 2. DADOS CADASTRAIS ================= */}
          {activeTab === 'dados' && (
            <form
              onSubmit={(e) => void handleSaveDados(e)}
              className="p-4 sm:p-5 rounded-2xl bg-surface border border-border space-y-3"
            >
              <div>
                <h3 className="text-sm font-bold text-ink">Dados cadastrais da empresa</h3>
                <p className="text-[11px] text-muted">
                  Alterações são salvas exclusivamente no registro desta empresa e auditadas.
                </p>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="text-[11px] font-semibold text-muted">Nome da empresa *</label>
                  <input
                    required
                    type="text"
                    value={editNome}
                    onChange={(e) => setEditNome(e.target.value)}
                    className="w-full h-9 px-3 bg-surface-2 border border-border rounded-lg text-sm text-ink outline-none focus:border-primary"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-[11px] font-semibold text-muted">Slug da loja (subdomínio) *</label>
                  <input
                    required
                    type="text"
                    value={editSlug}
                    onChange={(e) => setEditSlug(e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, '-'))}
                    className="w-full h-9 px-3 bg-surface-2 border border-border rounded-lg text-sm font-mono text-ink outline-none focus:border-primary"
                  />
                  <p className="text-[10px] text-amber-600 dark:text-amber-400">
                    Alterar o slug muda o endereço da loja pública e do painel.
                  </p>
                </div>
                <div className="space-y-1">
                  <label className="text-[11px] font-semibold text-muted">Nome fantasia</label>
                  <input
                    type="text"
                    value={editFantasia}
                    onChange={(e) => setEditFantasia(e.target.value)}
                    className="w-full h-9 px-3 bg-surface-2 border border-border rounded-lg text-sm text-ink outline-none focus:border-primary"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-[11px] font-semibold text-muted">Razão social</label>
                  <input
                    type="text"
                    value={editRazao}
                    onChange={(e) => setEditRazao(e.target.value)}
                    className="w-full h-9 px-3 bg-surface-2 border border-border rounded-lg text-sm text-ink outline-none focus:border-primary"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-[11px] font-semibold text-muted">CNPJ ou CPF</label>
                  <input
                    type="text"
                    value={editDocumento}
                    onChange={(e) => setEditDocumento(maskCpfCnpj(e.target.value))}
                    placeholder="00.000.000/0001-00"
                    className="w-full h-9 px-3 bg-surface-2 border border-border rounded-lg text-sm font-mono text-ink outline-none focus:border-primary"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-[11px] font-semibold text-muted">Responsável</label>
                  <input
                    type="text"
                    value={editResponsavel}
                    onChange={(e) => setEditResponsavel(e.target.value)}
                    className="w-full h-9 px-3 bg-surface-2 border border-border rounded-lg text-sm text-ink outline-none focus:border-primary"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-[11px] font-semibold text-muted">E-mail de contato</label>
                  <input
                    type="email"
                    value={editEmailContato}
                    onChange={(e) => setEditEmailContato(e.target.value)}
                    className="w-full h-9 px-3 bg-surface-2 border border-border rounded-lg text-sm text-ink outline-none focus:border-primary"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-[11px] font-semibold text-muted">Telefone / WhatsApp</label>
                  <input
                    type="text"
                    value={editWhatsapp}
                    onChange={(e) => setEditWhatsapp(e.target.value)}
                    className="w-full h-9 px-3 bg-surface-2 border border-border rounded-lg text-sm text-ink outline-none focus:border-primary"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-[11px] font-semibold text-muted">Chave PIX</label>
                  <input
                    type="text"
                    value={editChavePix}
                    onChange={(e) => setEditChavePix(e.target.value)}
                    className="w-full h-9 px-3 bg-surface-2 border border-border rounded-lg text-sm text-ink outline-none focus:border-primary"
                  />
                </div>
                <div className="sm:col-span-2 space-y-1">
                  <label className="text-[11px] font-semibold text-muted">Endereço</label>
                  <input
                    type="text"
                    value={editEndereco}
                    onChange={(e) => setEditEndereco(e.target.value)}
                    className="w-full h-9 px-3 bg-surface-2 border border-border rounded-lg text-sm text-ink outline-none focus:border-primary"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-[11px] font-semibold text-muted">Identificador / Slug (fixo)</label>
                  <input
                    type="text"
                    readOnly
                    value={empresa.slug}
                    className="w-full h-9 px-3 bg-surface-2/60 border border-border rounded-lg text-sm font-mono text-muted cursor-not-allowed"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-[11px] font-semibold text-muted inline-flex items-center gap-1">
                    <Globe className="w-3 h-3" /> Domínio personalizado
                  </label>
                  <input
                    type="text"
                    value={editDominio}
                    onChange={(e) => setEditDominio(e.target.value)}
                    placeholder="Ex: loja.suamarca.com.br"
                    className="w-full h-9 px-3 bg-surface-2 border border-border rounded-lg text-sm font-mono text-ink outline-none focus:border-primary"
                  />
                </div>
                <div className="sm:col-span-2 space-y-1">
                  <label className="text-[11px] font-semibold text-muted">
                    Observações administrativas (visível apenas ao Superadministrador)
                  </label>
                  <textarea
                    rows={3}
                    value={editObsAdmin}
                    onChange={(e) => setEditObsAdmin(e.target.value)}
                    className="w-full p-2.5 bg-surface-2 border border-border rounded-lg text-sm text-ink outline-none focus:border-primary resize-none"
                  />
                </div>
              </div>
              <div className="flex justify-end pt-2">
                <Button type="submit" variant="gradient" loading={savingDados}>
                  Salvar Dados Cadastrais
                </Button>
              </div>
            </form>
          )}

          {/* ================= 3. PLANO E ASSINATURA ================= */}
          {activeTab === 'plano' && (
            <div className="space-y-3">
              <form
                onSubmit={(e) => void handleSavePlano(e)}
                className="p-4 sm:p-5 rounded-2xl bg-surface border border-border space-y-3"
              >
                <h3 className="text-sm font-bold text-ink">Plano contratado e vigência</h3>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div className="space-y-1">
                    <label className="text-[11px] font-semibold text-muted">Plano</label>
                    <select
                      value={editPlano}
                      onChange={(e) => setEditPlano(e.target.value)}
                      className="w-full h-9 px-3 bg-surface-2 border border-border rounded-lg text-sm text-ink outline-none focus:border-primary"
                    >
                      {SAAS_PLAN_PRESETS.map((p) => (
                        <option key={p.nome} value={p.nome}>{p.nome}</option>
                      ))}
                      {!SAAS_PLAN_PRESETS.some((p) => p.nome === editPlano) && (
                        <option value={editPlano}>{editPlano}</option>
                      )}
                    </select>
                  </div>
                  <div className="space-y-1">
                    <label className="text-[11px] font-semibold text-muted">Valor mensalidade (R$)</label>
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      value={editMensalidade}
                      onChange={(e) => setEditMensalidade(e.target.value)}
                      className="w-full h-9 px-3 bg-surface-2 border border-border rounded-lg text-sm font-mono-num text-ink outline-none focus:border-primary"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-[11px] font-semibold text-muted">Dia de vencimento</label>
                    <input
                      type="number"
                      min="1"
                      max="31"
                      value={editDiaVenc}
                      onChange={(e) => setEditDiaVenc(e.target.value)}
                      className="w-full h-9 px-3 bg-surface-2 border border-border rounded-lg text-sm font-mono-num text-ink outline-none focus:border-primary"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-[11px] font-semibold text-muted">Data de início</label>
                    <input
                      type="date"
                      value={editDataInicio}
                      onChange={(e) => setEditDataInicio(e.target.value)}
                      className="w-full h-9 px-3 bg-surface-2 border border-border rounded-lg text-sm font-mono-num text-ink outline-none focus:border-primary"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-[11px] font-semibold text-muted">Dias de avaliação</label>
                    <input
                      type="number"
                      min="0"
                      max="365"
                      value={editDiasAvaliacao}
                      onChange={(e) => setEditDiasAvaliacao(e.target.value)}
                      className="w-full h-9 px-3 bg-surface-2 border border-border rounded-lg text-sm font-mono-num text-ink outline-none focus:border-primary"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-[11px] font-semibold text-muted">Fim da avaliação</label>
                    <input
                      type="date"
                      value={editDataFimAval}
                      onChange={(e) => setEditDataFimAval(e.target.value)}
                      className="w-full h-9 px-3 bg-surface-2 border border-border rounded-lg text-sm font-mono-num text-ink outline-none focus:border-primary"
                    />
                  </div>
                  <div className="space-y-1 sm:col-span-3">
                    <label className="text-[11px] font-semibold text-muted">
                      Próximo vencimento (DD/MM/AAAA)
                    </label>
                    <input
                      type="text"
                      inputMode="numeric"
                      maxLength={10}
                      placeholder="DD/MM/AAAA"
                      value={editProxVencBR}
                      onChange={(e) => setEditProxVencBR(maskDateDDMMYYYY(e.target.value))}
                      className="w-full sm:w-64 h-9 px-3 bg-surface-2 border border-border rounded-lg text-sm font-mono-num text-ink outline-none focus:border-primary"
                    />
                  </div>
                </div>
                <div className="flex justify-end pt-1">
                  <Button type="submit" variant="gradient" loading={savingPlano}>
                    Salvar Plano
                  </Button>
                </div>
              </form>

              <div className="p-4 sm:p-5 rounded-2xl bg-surface border border-border space-y-3">
                <div>
                  <h3 className="text-sm font-bold text-ink">
                    Situação da assinatura (independente do status operacional)
                  </h3>
                  <p className="text-[11px] text-muted">
                    Este campo controla apenas a condição comercial/financeira (
                    <code className="font-mono">status_assinatura</code>). Bloqueios, suspensões e
                    modo offline são geridos na aba <strong>Visão geral</strong> via{' '}
                    <code className="font-mono">gerenciar_empresa_saas</code> sem alterar este campo.
                  </p>
                </div>
                <div className="flex flex-col sm:flex-row sm:items-end gap-3">
                  <div className="space-y-1 flex-1 sm:max-w-xs">
                    <label className="text-[11px] font-semibold text-muted">
                      Situação da assinatura
                    </label>
                    <select
                      value={editStatusAssinatura}
                      onChange={(e) =>
                        setEditStatusAssinatura(e.target.value as EmpresaStatusAssinatura)
                      }
                      className="w-full h-9 px-3 bg-surface-2 border border-border rounded-lg text-sm text-ink outline-none focus:border-primary"
                    >
                      <option value="teste">Em teste</option>
                      <option value="ativa">Ativa</option>
                      <option value="atrasada">Atrasada</option>
                      <option value="inadimplente">Inadimplente</option>
                      <option value="cancelada">Cancelada</option>
                    </select>
                  </div>
                  <Button
                    type="button"
                    variant="primary"
                    loading={savingAssinaturaStatus}
                    disabled={editStatusAssinatura === currentAss}
                    onClick={() => void handleSaveAssinaturaStatus()}
                  >
                    Salvar Assinatura
                  </Button>
                </div>
              </div>
            </div>
          )}

          {/* ================= 4. FATURAS E PAGAMENTOS ================= */}
          {activeTab === 'pagamentos' && (
            <div className="space-y-3">
              <div className="p-3.5 rounded-xl bg-blue-50/70 dark:bg-blue-950/30 border border-blue-200 dark:border-blue-800/50 text-[11px] text-blue-900 dark:text-blue-200 flex flex-wrap items-center justify-between gap-2">
                <span>
                  <strong>Dados reais de <code className="font-mono">public.saas_faturas</code>.</strong>{' '}
                  Sem cobrança paralela: baixa manual registrada diretamente na tabela existente.
                </span>
                <Button
                  type="button"
                  size="sm"
                  variant="gradient"
                  leftIcon={<Plus className="w-3.5 h-3.5" />}
                  onClick={() => {
                    setInvCompetencia(getCurrentCompetencia());
                    setInvValor(String(Number(empresa.valor_mensalidade) || 0));
                    setInvVencimento(empresa.proximo_vencimento || getHojeLocalISO());
                    setInvDesconto('0');
                    setInvAjuste('0');
                    setInvObs('');
                    setIsNewInvoiceOpen(true);
                  }}
                >
                  Nova cobrança
                </Button>
              </div>

              {/* Sub-filtros de faturas */}
              <div className="flex flex-wrap items-center gap-1.5">
                {(
                  [
                    { id: 'todas', label: `Todas (${faturas.length})` },
                    { id: 'pendentes', label: `Faturas pendentes (${faturasPendentes.length})` },
                    { id: 'pagas', label: `Faturas pagas (${faturasPagas.length})` },
                    { id: 'vencidas', label: `Faturas vencidas (${faturasVencidas.length})` },
                    { id: 'historico', label: `Histórico de pagamentos (${faturasHistoricoPag.length})` },
                  ] as Array<{ id: FaturaFilterTab; label: string }>
                ).map((sub) => (
                  <button
                    key={sub.id}
                    type="button"
                    onClick={() => setFaturaFilterTab(sub.id)}
                    className={`h-8 px-3 rounded-lg text-[11px] font-bold border cursor-pointer transition-colors ${
                      faturaFilterTab === sub.id
                        ? 'gema-gradient text-white border-transparent'
                        : 'bg-surface border-border text-muted hover:text-ink hover:border-primary/40'
                    }`}
                  >
                    {sub.label}
                  </button>
                ))}
              </div>

              <div className="rounded-2xl bg-surface border border-border overflow-hidden">
                {loadingFaturas ? (
                  <div className="p-4 space-y-2">
                    <SkeletonBlock className="h-12 w-full rounded-lg" />
                    <SkeletonBlock className="h-12 w-full rounded-lg" />
                  </div>
                ) : filteredFaturas.length === 0 ? (
                  <div className="p-6 text-center text-sm text-muted">
                    Nenhum registro encontrado para este filtro.
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-surface-2 border-b border-border text-[10px] uppercase tracking-wide text-muted">
                        <tr>
                          <th className="px-3 py-2.5">Competência</th>
                          <th className="px-3 py-2.5">Vencimento</th>
                          <th className="px-3 py-2.5">Contratado</th>
                          <th className="px-3 py-2.5">Desc./Ajuste</th>
                          <th className="px-3 py-2.5">Final / Receb.</th>
                          <th className="px-3 py-2.5">Status</th>
                          <th className="px-3 py-2.5">Pagamento / Transação</th>
                          <th className="px-3 py-2.5 text-right">Ações</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-border">
                        {filteredFaturas.map((fat) => {
                          const meta = getFaturaStatusMeta(fat.status);
                          const st = String(fat.status || '').toLowerCase();
                          const isPaid = st === 'pago';
                          const isCancelled = st === 'cancelado';
                          const isLate = isFaturaVencida(fat, todayISO);

                          return (
                            <tr key={fat.id} className="hover:bg-surface-2/40">
                              <td className="px-3 py-2.5 font-semibold text-ink whitespace-nowrap">
                                {formatCompetenciaLabel(fat.competencia)}
                              </td>
                              <td className="px-3 py-2.5 font-mono-num whitespace-nowrap">
                                <span className={isLate ? 'text-rose-600 font-bold' : 'text-ink'}>
                                  {fat.data_vencimento ? formatDateDDMMYYYY(fat.data_vencimento) : '—'}
                                </span>
                              </td>
                              <td className="px-3 py-2.5 font-mono-num text-muted whitespace-nowrap">
                                {formatBRL(Number(fat.valor_contratado ?? fat.valor) || 0)}
                              </td>
                              <td className="px-3 py-2.5 font-mono-num text-muted whitespace-nowrap">
                                {Number(fat.desconto || 0) > 0 ? `-${formatBRL(Number(fat.desconto))}` : '—'}
                                {Number(fat.ajuste || 0) !== 0
                                  ? ` / ${Number(fat.ajuste) > 0 ? '+' : ''}${formatBRL(Number(fat.ajuste))}`
                                  : ''}
                              </td>
                              <td className="px-3 py-2.5 font-mono-num font-bold text-ink whitespace-nowrap">
                                {formatBRL(Number(isPaid ? fat.valor_recebido ?? fat.valor : fat.valor) || 0)}
                              </td>
                              <td className="px-3 py-2.5 whitespace-nowrap">
                                <span className={`text-[10px] font-bold px-2 py-0.5 rounded-md border ${meta.className}`}>
                                  {meta.label}
                                </span>
                              </td>
                              <td className="px-3 py-2.5 text-muted max-w-[200px] truncate">
                                {isPaid ? (
                                  <span>
                                    {fat.data_pagamento ? formatarDataBR(fat.data_pagamento) : '—'}
                                    {fat.forma_pagamento ? ` · ${fat.forma_pagamento.toUpperCase()}` : ''}
                                    {fat.identificador_transacao ? ` · ${fat.identificador_transacao}` : ''}
                                  </span>
                                ) : (
                                  fat.observacao || '—'
                                )}
                              </td>
                              <td className="px-3 py-2.5 text-right whitespace-nowrap space-x-1">
                                {!isPaid && !isCancelled && (
                                  <>
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setPayingFatura(fat);
                                        setPayValorRecebido(String(Number(fat.valor) || 0));
                                        setPayForma('pix');
                                        setPayData(getHojeLocalISO());
                                        setPayTxId('');
                                        setPayDesconto(String(Number(fat.desconto) || 0));
                                        setPayAjuste(String(Number(fat.ajuste) || 0));
                                        setPayObs(fat.observacao || '');
                                      }}
                                      className="h-7 px-2.5 rounded-lg bg-emerald-600 text-white text-[11px] font-bold hover:brightness-110 cursor-pointer"
                                    >
                                      Baixar
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => handleCancelInvoice(fat)}
                                      className="h-7 px-2 rounded-lg border border-border text-muted hover:text-rose-600 hover:border-rose-300 text-[11px] font-bold cursor-pointer inline-flex items-center"
                                      title="Cancelar cobrança"
                                    >
                                      <XCircle className="w-3.5 h-3.5" />
                                    </button>
                                  </>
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
            </div>
          )}

          {/* ================= 5. ACESSOS E EQUIPE ================= */}
          {activeTab === 'equipe' && (
            <div className="space-y-3">
              {/* Administrador principal */}
              <div className="p-4 sm:p-5 rounded-2xl bg-surface border border-border space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <div className="w-8 h-8 rounded-xl bg-amber-50 dark:bg-amber-950/50 text-amber-700 dark:text-amber-300 flex items-center justify-center shrink-0">
                      <KeyRound className="w-4 h-4" />
                    </div>
                    <div>
                      <h3 className="text-sm font-bold text-ink">Administrador principal da empresa</h3>
                      <p className="text-[11px] text-muted">
                        Gerencia e-mail e redefinição segura de senha do lojista.
                      </p>
                    </div>
                  </div>
                  {ownerAdmin?.trocar_senha_primeiro_acesso && (
                    <span className="text-[10px] font-bold px-2 py-0.5 rounded-md border bg-amber-50 dark:bg-amber-950/50 text-amber-800 dark:text-amber-300 border-amber-200 dark:border-amber-800/60">
                      Troca pendente no 1º acesso
                    </span>
                  )}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <label className="text-[11px] font-semibold text-muted inline-flex items-center gap-1">
                      <Mail className="w-3 h-3" /> E-mail de login
                    </label>
                    <div className="flex items-center gap-1.5">
                      <input
                        type="email"
                        value={editOwnerEmail}
                        onChange={(e) => setEditOwnerEmail(e.target.value)}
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
                          Salvar
                        </Button>
                      )}
                    </div>
                  </div>

                  <div className="space-y-1">
                    <label className="text-[11px] font-semibold text-muted inline-flex items-center gap-1">
                      <KeyRound className="w-3 h-3" /> Nova senha provisória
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
                          className="h-8 w-8 absolute right-0.5 top-1/2 -translate-y-1/2 flex items-center justify-center text-muted hover:text-ink cursor-pointer"
                        >
                          {showOwnerPassword ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                        </button>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setOwnerNewPassword(generateProvisionalPassword(10));
                          setShowOwnerPassword(true);
                        }}
                        className="h-9 px-2.5 rounded-lg border border-primary/40 bg-primary-soft text-primary text-xs font-bold inline-flex items-center gap-1 cursor-pointer shrink-0"
                      >
                        <Sparkles className="w-3.5 h-3.5" /> Gerar
                      </button>
                    </div>
                  </div>
                </div>

                {ownerFeedback && (
                  <p
                    className={`text-[11px] font-semibold rounded-lg px-3 py-2 border ${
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
                    size="sm"
                    variant="primary"
                    loading={resettingPassword}
                    leftIcon={<KeyRound className="w-3.5 h-3.5" />}
                    onClick={() => void handleResetOwnerPassword()}
                  >
                    Redefinir senha
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    loading={sendingResetEmail}
                    leftIcon={<Send className="w-3.5 h-3.5" />}
                    onClick={() => void handleSendResetEmail()}
                  >
                    Enviar e-mail de redefinição
                  </Button>
                  <button
                    type="button"
                    onClick={() => copyWhatsAppAccess(`wa-team-${empresa.id}`)}
                    className="h-8 px-3 rounded-lg bg-emerald-600/10 hover:bg-emerald-600/20 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <MessageCircle className="w-3.5 h-3.5" />
                    Copiar acesso (WhatsApp)
                  </button>
                </div>
              </div>

              {/* Lista de equipe */}
              <div className="rounded-2xl bg-surface border border-border overflow-hidden">
                <div className="px-4 py-3 border-b border-border flex items-center justify-between">
                  <h3 className="text-xs font-bold text-ink">
                    Usuários vinculados à empresa ({equipe.length})
                  </h3>
                </div>
                {loadingEquipe ? (
                  <div className="p-4 space-y-2">
                    <SkeletonBlock className="h-10 w-full rounded-lg" />
                  </div>
                ) : equipe.length === 0 ? (
                  <div className="p-6 text-center text-xs text-muted">
                    Nenhum usuário encontrado em usuarios_equipe para esta empresa.
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-surface-2 border-b border-border text-[10px] uppercase text-muted">
                        <tr>
                          <th className="px-3 py-2">Nome</th>
                          <th className="px-3 py-2">E-mail</th>
                          <th className="px-3 py-2">Perfil</th>
                          <th className="px-3 py-2">Status</th>
                          <th className="px-3 py-2">Auth</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-border">
                        {equipe.map((u) => (
                          <tr key={u.id}>
                            <td className="px-3 py-2.5 font-semibold text-ink">
                              {u.nome}
                              {u.is_super_admin && (
                                <span className="ml-1.5 text-[9px] font-bold px-1.5 py-0.5 rounded bg-purple-100 dark:bg-purple-950/60 text-purple-700 dark:text-purple-300">
                                  SUPER ADMIN
                                </span>
                              )}
                            </td>
                            <td className="px-3 py-2.5 text-muted">{u.email}</td>
                            <td className="px-3 py-2.5 capitalize text-ink">{u.perfil}</td>
                            <td className="px-3 py-2.5">
                              <span
                                className={`text-[10px] font-bold px-2 py-0.5 rounded-md border ${
                                  u.ativo
                                    ? 'bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800/60'
                                    : 'bg-zinc-100 dark:bg-zinc-900 text-zinc-600 border-zinc-300 dark:border-zinc-700'
                                }`}
                              >
                                {u.ativo ? 'Ativo' : 'Inativo'}
                              </span>
                            </td>
                            <td className="px-3 py-2.5 text-muted">
                              {u.auth_user_id ? 'Vinculado' : 'Pendente'}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* ================= 6. CONFIGURAÇÕES ================= */}
          {activeTab === 'configuracoes' && (
            <div className="space-y-3">
              <div className="p-4 sm:p-5 rounded-2xl bg-surface border border-border space-y-3">
                <h3 className="text-sm font-bold text-ink">Módulos liberados</h3>
                <p className="text-[11px] text-muted">
                  Apenas o Superadministrador pode ativar ou desativar módulos de uma empresa.
                </p>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                  {MODULE_OPTIONS_SAAS.map((mod) => (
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
                <div className="flex justify-end">
                  <Button
                    type="button"
                    variant="gradient"
                    loading={savingModulos}
                    onClick={() => void handleSaveModulos()}
                  >
                    Salvar Módulos
                  </Button>
                </div>
              </div>

              {/* Identidade visual, SEO, pagamentos e loja virtual */}
              <form
                onSubmit={(e) => void handleSaveVisualLoja(e)}
                className="p-4 sm:p-5 rounded-2xl bg-surface border border-border space-y-4"
              >
                <div>
                  <h3 className="text-sm font-bold text-ink">
                    Identidade visual, SEO, pagamentos e loja virtual
                  </h3>
                  <p className="text-[11px] text-muted">
                    Somente os campos alterados serão enviados para o banco de dados desta empresa.
                  </p>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <label className="text-[11px] font-semibold text-muted">URL do Logo</label>
                    <input
                      type="text"
                      value={editLogoUrl}
                      onChange={(e) => setEditLogoUrl(e.target.value)}
                      placeholder="https://..."
                      className="w-full h-9 px-3 bg-surface-2 border border-border rounded-lg text-xs font-mono text-ink outline-none focus:border-primary"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-[11px] font-semibold text-muted">URL do Favicon</label>
                    <input
                      type="text"
                      value={editFaviconUrl}
                      onChange={(e) => setEditFaviconUrl(e.target.value)}
                      placeholder="https://..."
                      className="w-full h-9 px-3 bg-surface-2 border border-border rounded-lg text-xs font-mono text-ink outline-none focus:border-primary"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-[11px] font-semibold text-muted">Cor primária</label>
                    <div className="flex items-center gap-2">
                      <input
                        type="color"
                        value={/^#[0-9a-fA-F]{6}$/.test(editCorPrimaria) ? editCorPrimaria : '#4B0BDB'}
                        onChange={(e) => setEditCorPrimaria(e.target.value)}
                        className="h-9 w-12 rounded-lg border border-border bg-surface-2 cursor-pointer"
                      />
                      <input
                        type="text"
                        value={editCorPrimaria}
                        onChange={(e) => setEditCorPrimaria(e.target.value)}
                        className="flex-1 h-9 px-3 bg-surface-2 border border-border rounded-lg text-xs font-mono text-ink outline-none focus:border-primary"
                      />
                    </div>
                  </div>
                  <div className="space-y-1">
                    <label className="text-[11px] font-semibold text-muted">Cor secundária</label>
                    <div className="flex items-center gap-2">
                      <input
                        type="color"
                        value={/^#[0-9a-fA-F]{6}$/.test(editCorSecundaria) ? editCorSecundaria : '#24105F'}
                        onChange={(e) => setEditCorSecundaria(e.target.value)}
                        className="h-9 w-12 rounded-lg border border-border bg-surface-2 cursor-pointer"
                      />
                      <input
                        type="text"
                        value={editCorSecundaria}
                        onChange={(e) => setEditCorSecundaria(e.target.value)}
                        className="flex-1 h-9 px-3 bg-surface-2 border border-border rounded-lg text-xs font-mono text-ink outline-none focus:border-primary"
                      />
                    </div>
                  </div>
                  <div className="space-y-1">
                    <label className="text-[11px] font-semibold text-muted">Título SEO</label>
                    <input
                      type="text"
                      value={editSeoTitulo}
                      onChange={(e) => setEditSeoTitulo(e.target.value)}
                      className="w-full h-9 px-3 bg-surface-2 border border-border rounded-lg text-xs text-ink outline-none focus:border-primary"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-[11px] font-semibold text-muted">URL da Imagem de Capa / SEO</label>
                    <input
                      type="text"
                      value={editSeoImagemUrl}
                      onChange={(e) => setEditSeoImagemUrl(e.target.value)}
                      placeholder="https://..."
                      className="w-full h-9 px-3 bg-surface-2 border border-border rounded-lg text-xs font-mono text-ink outline-none focus:border-primary"
                    />
                  </div>
                  <div className="space-y-1 sm:col-span-2">
                    <label className="text-[11px] font-semibold text-muted">Descrição SEO</label>
                    <textarea
                      rows={2}
                      value={editSeoDescricao}
                      onChange={(e) => setEditSeoDescricao(e.target.value)}
                      className="w-full p-2.5 bg-surface-2 border border-border rounded-lg text-xs text-ink resize-none outline-none focus:border-primary"
                    />
                  </div>
                  <div className="space-y-1 sm:col-span-2">
                    <label className="text-[11px] font-semibold text-muted">Descrição da loja virtual</label>
                    <textarea
                      rows={2}
                      value={editLojaDescricao}
                      onChange={(e) => setEditLojaDescricao(e.target.value)}
                      className="w-full p-2.5 bg-surface-2 border border-border rounded-lg text-xs text-ink resize-none outline-none focus:border-primary"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-[11px] font-semibold text-muted">Modalidade da loja</label>
                    <select
                      value={editLojaModalidade}
                      onChange={(e) =>
                        setEditLojaModalidade(e.target.value === 'nacional' ? 'nacional' : 'regional')
                      }
                      className="w-full h-9 px-3 bg-surface-2 border border-border rounded-lg text-xs text-ink outline-none focus:border-primary"
                    >
                      <option value="regional">Regional (bairros / entrega local)</option>
                      <option value="nacional">Nacional (CEP / envio)</option>
                    </select>
                  </div>
                  <div className="flex items-end">
                    <label className="flex items-center gap-2 h-9 px-3 w-full rounded-lg bg-surface-2 border border-border cursor-pointer text-xs text-ink">
                      <input
                        type="checkbox"
                        checked={editLojaPersonalizacaoAtiva}
                        onChange={(e) => setEditLojaPersonalizacaoAtiva(e.target.checked)}
                        className="w-4 h-4 accent-primary rounded"
                      />
                      <span>Personalização da loja ativa</span>
                    </label>
                  </div>
                </div>

                <div className="space-y-2">
                  <label className="text-[11px] font-semibold text-muted block">
                    Métodos de pagamento habilitados
                  </label>
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                    {[
                      { key: 'pix', label: 'PIX' },
                      { key: 'dinheiro', label: 'Dinheiro' },
                      { key: 'cartao_credito', label: 'Cartão Crédito' },
                      { key: 'cartao_debito', label: 'Cartão Débito' },
                      { key: 'crediario', label: 'Crediário / Fiado' },
                    ].map((pm) => (
                      <label
                        key={pm.key}
                        className="flex items-center gap-2 px-2.5 py-2 rounded-lg bg-surface-2 border border-border cursor-pointer text-xs text-ink"
                      >
                        <input
                          type="checkbox"
                          checked={editMetodosPagamento[pm.key] !== false}
                          onChange={(e) =>
                            setEditMetodosPagamento((prev) => ({
                              ...prev,
                              [pm.key]: e.target.checked,
                            }))
                          }
                          className="w-4 h-4 accent-primary rounded"
                        />
                        <span>{pm.label}</span>
                      </label>
                    ))}
                  </div>
                </div>

                <div className="flex justify-end">
                  <Button type="submit" variant="gradient" loading={savingVisualLoja}>
                    Salvar Visual e Loja
                  </Button>
                </div>
              </form>

              {/* Governança de exclusão e verificação de dependências */}
              <div className="p-4 sm:p-5 rounded-2xl bg-surface border border-rose-200 dark:border-rose-900/50 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <ShieldAlert className="w-4 h-4 text-rose-600" />
                    <div>
                      <h3 className="text-sm font-bold text-ink">
                        Dependências e exclusão lógica
                      </h3>
                      <p className="text-[11px] text-muted">
                        A exclusão definitiva só deve ocorrer por processo externo após validação
                        dos vínculos financeiros, fiscais e de auditoria.
                      </p>
                    </div>
                  </div>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    loading={loadingDeps}
                    leftIcon={<Database className="w-3.5 h-3.5" />}
                    onClick={() => void loadDeps(empresa.id)}
                  >
                    Verificar vínculos
                  </Button>
                </div>

                {deps && (
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
                    <div className="p-2.5 rounded-lg bg-surface-2 border border-border">
                      <p className="text-[10px] text-muted">Usuários</p>
                      <p className="font-bold font-mono-num text-ink">{deps.usuarios_equipe}</p>
                    </div>
                    <div className="p-2.5 rounded-lg bg-surface-2 border border-border">
                      <p className="text-[10px] text-muted">Clientes</p>
                      <p className="font-bold font-mono-num text-ink">{deps.clientes}</p>
                    </div>
                    <div className="p-2.5 rounded-lg bg-surface-2 border border-border">
                      <p className="text-[10px] text-muted">Produtos</p>
                      <p className="font-bold font-mono-num text-ink">{deps.produtos}</p>
                    </div>
                    <div className="p-2.5 rounded-lg bg-surface-2 border border-border">
                      <p className="text-[10px] text-muted">Pedidos</p>
                      <p className="font-bold font-mono-num text-ink">{deps.pedidos}</p>
                    </div>
                    <div className="p-2.5 rounded-lg bg-surface-2 border border-border">
                      <p className="text-[10px] text-muted">Faturas SaaS</p>
                      <p className="font-bold font-mono-num text-ink">{deps.saas_faturas}</p>
                    </div>
                    <div className="p-2.5 rounded-lg bg-surface-2 border border-border">
                      <p className="text-[10px] text-muted">Mov. financeiras</p>
                      <p className="font-bold font-mono-num text-ink">{deps.movimentacoes_financeiras}</p>
                    </div>
                    <div className="p-2.5 rounded-lg bg-surface-2 border border-border">
                      <p className="text-[10px] text-muted">Auditorias</p>
                      <p className="font-bold font-mono-num text-ink">{deps.saas_empresas_auditoria}</p>
                    </div>
                    <div
                      className={`p-2.5 rounded-lg border ${
                        deps.possui_vinculos_criticos
                          ? 'bg-amber-50 dark:bg-amber-950/40 border-amber-200 dark:border-amber-800/60 text-amber-800 dark:text-amber-200'
                          : 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800/60 text-emerald-800 dark:text-emerald-200'
                      }`}
                    >
                      <p className="text-[10px] opacity-80">Vínculos críticos</p>
                      <p className="font-bold">
                        {deps.possui_vinculos_criticos ? 'Presentes' : 'Nenhum'}
                      </p>
                    </div>
                  </div>
                )}

                <div className="flex flex-wrap gap-2 pt-1">
                  {softDeleted ? (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      leftIcon={<RotateCcw className="w-3.5 h-3.5" />}
                      onClick={handleActionRestaurar}
                    >
                      Restaurar
                    </Button>
                  ) : (
                    <Button
                      type="button"
                      size="sm"
                      variant="danger"
                      leftIcon={<Trash2 className="w-3.5 h-3.5" />}
                      onClick={handleActionExcluirLogica}
                    >
                      Excluir logicamente
                    </Button>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* ================= 7. HISTÓRICO ADMINISTRATIVO (SOMENTE LEITURA) ================= */}
          {activeTab === 'historico' && (
            <div className="rounded-2xl bg-surface border border-border overflow-hidden">
              <div className="px-4 py-3 border-b border-border flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Activity className="w-4 h-4 text-primary" />
                  <h3 className="text-xs font-bold text-ink">
                    Histórico administrativo imutável ({eventos.length})
                  </h3>
                </div>
                <span className="text-[10px] font-semibold uppercase tracking-wide px-2 py-0.5 rounded bg-surface-2 border border-border text-muted">
                  Somente leitura · public.saas_empresa_eventos
                </span>
              </div>
              {eventosMissing ? (
                <div className="p-6 text-center text-xs text-muted">
                  A tabela <code className="font-mono">public.saas_empresa_eventos</code> não foi
                  encontrada ou não está acessível para este usuário.
                </div>
              ) : loadingEventos ? (
                <div className="p-4 space-y-2">
                  <SkeletonBlock className="h-14 w-full rounded-lg" />
                  <SkeletonBlock className="h-14 w-full rounded-lg" />
                </div>
              ) : eventos.length === 0 ? (
                <div className="p-6 text-center text-xs text-muted">
                  Nenhum evento administrativo registrado ainda para esta empresa.
                </div>
              ) : (
                <div className="divide-y divide-border">
                  {eventos.map((item) => (
                    <div key={item.id} className="p-3.5 space-y-2 text-xs">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-bold text-ink">
                          {getAuditoriaAcaoLabel(item.acao)}
                        </span>
                        <span className="text-[11px] font-mono text-muted">
                          {formatDateTimeBR(item.data_hora)}
                        </span>
                      </div>
                      <p className="text-[11px] text-muted">
                        Usuário responsável:{' '}
                        <strong className="text-ink">{item.responsavel || '—'}</strong>
                        {item.responsavel_email &&
                        item.responsavel_email !== item.responsavel
                          ? ` (${item.responsavel_email})`
                          : ''}
                      </p>
                      {item.justificativa && (
                        <p className="text-[11px] text-ink bg-surface-2 border border-border rounded-lg px-2.5 py-1.5">
                          <strong>Justificativa:</strong> {item.justificativa}
                        </p>
                      )}
                      {(item.situacao_anterior !== null ||
                        item.situacao_posterior !== null) && (
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[10px] font-mono text-muted">
                          <div className="p-2 rounded bg-surface-2 border border-border/60 overflow-x-auto">
                            <span className="font-sans font-semibold block mb-0.5 text-ink/80">
                              Situação anterior
                            </span>
                            {renderSituacaoValue(item.situacao_anterior)}
                          </div>
                          <div className="p-2 rounded bg-surface-2 border border-border/60 overflow-x-auto">
                            <span className="font-sans font-semibold block mb-0.5 text-ink/80">
                              Situação posterior
                            </span>
                            {renderSituacaoValue(item.situacao_posterior)}
                          </div>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      </FullScreenDetailOverlay>

      {/* Modal: Nova Cobrança SaaS */}
      <ModalShell
        open={isNewInvoiceOpen}
        onClose={() => !creatingInvoice && setIsNewInvoiceOpen(false)}
        title="Nova cobrança SaaS"
        subtitle={empresa.nome}
        icon={<Receipt className="w-5 h-5" />}
        headerTone="gradient"
        maxWidth="md"
      >
        <form onSubmit={(e) => void handleCreateInvoice(e)} className="p-4 space-y-3">
          <div className="grid grid-cols-2 gap-2.5">
            <div className="space-y-1">
              <label className="text-[11px] font-semibold text-muted">Competência *</label>
              <input
                required
                type="month"
                value={invCompetencia}
                onChange={(e) => setInvCompetencia(e.target.value)}
                className="w-full h-9 px-3 bg-surface-2 border border-border rounded-lg text-sm font-mono text-ink"
              />
            </div>
            <div className="space-y-1">
              <label className="text-[11px] font-semibold text-muted">Vencimento *</label>
              <input
                required
                type="date"
                value={invVencimento}
                onChange={(e) => setInvVencimento(e.target.value)}
                className="w-full h-9 px-3 bg-surface-2 border border-border rounded-lg text-sm font-mono text-ink"
              />
            </div>
            <div className="space-y-1 col-span-2">
              <label className="text-[11px] font-semibold text-muted">Valor contratado (R$) *</label>
              <input
                required
                type="number"
                step="0.01"
                min="0"
                value={invValor}
                onChange={(e) => setInvValor(e.target.value)}
                className="w-full h-9 px-3 bg-surface-2 border border-border rounded-lg text-sm font-mono-num text-ink"
              />
            </div>
            <div className="space-y-1">
              <label className="text-[11px] font-semibold text-muted">Desconto (R$)</label>
              <input
                type="number"
                step="0.01"
                min="0"
                value={invDesconto}
                onChange={(e) => setInvDesconto(e.target.value)}
                className="w-full h-9 px-3 bg-surface-2 border border-border rounded-lg text-sm font-mono-num text-ink"
              />
            </div>
            <div className="space-y-1">
              <label className="text-[11px] font-semibold text-muted">Ajuste (+/- R$)</label>
              <input
                type="number"
                step="0.01"
                value={invAjuste}
                onChange={(e) => setInvAjuste(e.target.value)}
                className="w-full h-9 px-3 bg-surface-2 border border-border rounded-lg text-sm font-mono-num text-ink"
              />
            </div>
          </div>
          <div className="space-y-1">
            <label className="text-[11px] font-semibold text-muted">Observações</label>
            <textarea
              rows={2}
              value={invObs}
              onChange={(e) => setInvObs(e.target.value)}
              className="w-full p-2.5 bg-surface-2 border border-border rounded-lg text-sm text-ink resize-none"
            />
          </div>
          <div className="flex gap-2 pt-1">
            <Button type="button" variant="outline" onClick={() => setIsNewInvoiceOpen(false)} className="flex-1">
              Cancelar
            </Button>
            <Button type="submit" variant="gradient" loading={creatingInvoice} className="flex-[2]">
              Gerar Cobrança
            </Button>
          </div>
        </form>
      </ModalShell>

      {/* Modal: Registrar Pagamento Manual */}
      <ModalShell
        open={Boolean(payingFatura)}
        onClose={() => !payingSubmitting && setPayingFatura(null)}
        title="Registrar pagamento manual"
        subtitle={
          payingFatura
            ? `${formatCompetenciaLabel(payingFatura.competencia)} · ${formatBRL(Number(payingFatura.valor) || 0)}`
            : undefined
        }
        icon={<CheckCircle2 className="w-5 h-5" />}
        headerTone="gradient"
        maxWidth="md"
      >
        <form onSubmit={(e) => void handleConfirmPayment(e)} className="p-4 space-y-3">
          <div className="grid grid-cols-2 gap-2.5">
            <div className="space-y-1">
              <label className="text-[11px] font-semibold text-muted">Valor recebido (R$) *</label>
              <input
                required
                type="number"
                step="0.01"
                min="0"
                value={payValorRecebido}
                onChange={(e) => setPayValorRecebido(e.target.value)}
                className="w-full h-9 px-3 bg-surface-2 border border-border rounded-lg text-sm font-mono-num text-ink"
              />
            </div>
            <div className="space-y-1">
              <label className="text-[11px] font-semibold text-muted">Data do pagamento *</label>
              <input
                required
                type="date"
                value={payData}
                onChange={(e) => setPayData(e.target.value)}
                className="w-full h-9 px-3 bg-surface-2 border border-border rounded-lg text-sm font-mono-num text-ink"
              />
            </div>
            <div className="space-y-1">
              <label className="text-[11px] font-semibold text-muted">Forma de pagamento *</label>
              <select
                value={payForma}
                onChange={(e) => setPayForma(e.target.value)}
                className="w-full h-9 px-3 bg-surface-2 border border-border rounded-lg text-sm text-ink"
              >
                <option value="pix">PIX</option>
                <option value="transferencia">Transferência</option>
                <option value="cartao">Cartão</option>
                <option value="boleto">Boleto</option>
                <option value="dinheiro">Dinheiro</option>
              </select>
            </div>
            <div className="space-y-1">
              <label className="text-[11px] font-semibold text-muted">ID da transação</label>
              <input
                type="text"
                value={payTxId}
                onChange={(e) => setPayTxId(e.target.value)}
                placeholder="Opcional (E2E / comprovante)"
                className="w-full h-9 px-3 bg-surface-2 border border-border rounded-lg text-sm font-mono text-ink"
              />
            </div>
            <div className="space-y-1">
              <label className="text-[11px] font-semibold text-muted">Desconto (R$)</label>
              <input
                type="number"
                step="0.01"
                min="0"
                value={payDesconto}
                onChange={(e) => setPayDesconto(e.target.value)}
                className="w-full h-9 px-3 bg-surface-2 border border-border rounded-lg text-sm font-mono-num text-ink"
              />
            </div>
            <div className="space-y-1">
              <label className="text-[11px] font-semibold text-muted">Ajuste (+/- R$)</label>
              <input
                type="number"
                step="0.01"
                value={payAjuste}
                onChange={(e) => setPayAjuste(e.target.value)}
                className="w-full h-9 px-3 bg-surface-2 border border-border rounded-lg text-sm font-mono-num text-ink"
              />
            </div>
          </div>
          <div className="space-y-1">
            <label className="text-[11px] font-semibold text-muted">Observações</label>
            <textarea
              rows={2}
              value={payObs}
              onChange={(e) => setPayObs(e.target.value)}
              className="w-full p-2.5 bg-surface-2 border border-border rounded-lg text-sm text-ink resize-none"
            />
          </div>
          <div className="flex gap-2 pt-1">
            <Button type="button" variant="outline" onClick={() => setPayingFatura(null)} className="flex-1">
              Cancelar
            </Button>
            <Button type="submit" variant="gradient" loading={payingSubmitting} className="flex-[2]">
              Confirmar Baixa
            </Button>
          </div>
        </form>
      </ModalShell>

      <SaasConfirmActionModal
        config={confirmConfig}
        loading={confirmLoading}
        onClose={() => {
          setConfirmConfig(null);
          setConfirmHandler(null);
        }}
        onConfirm={executeConfirmAction}
      />
    </>
  );
};
