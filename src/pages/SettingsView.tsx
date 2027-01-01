import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Bell,
  BellRing,
  Bot,
  Check,
  Copy,
  ExternalLink,
  FlaskConical,
  Globe,
  ImagePlus,
  KeyRound,
  Link2,
  MapPin,
  MessageCircle,
  Moon,
  Palette,
  Pencil,
  Plus,
  RotateCcw,
  Save,
  Settings,
  ShieldCheck,
  SlidersHorizontal,
  Store,
  Sun,
  Trash2,
  UserCheck,
  X,
} from 'lucide-react';
import toast from 'react-hot-toast';
import {
  ConfiguracaoAtendimentoIA,
  DEFAULT_CHAT_CONFIG,
  DEFAULT_SALES_PROMPT,
  DEFAULT_WA_TEMPLATES,
  WA_TEMPLATE_VARIABLES,
  deleteTaxaEntregaBairro,
  fetchAdminChatConfig,
  fetchSellersForChatLinks,
  fetchServerGeminiStatus,
  fetchTaxasEntregaBairros,
  isSafeMediaUrl,
  saveAdminChatConfig,
  saveTaxaEntregaBairro,
  saveWhatsappTemplates,
  SellerChatLinkItem,
  sortTaxasEntrega,
  TaxaEntregaBairro,
  WhatsAppTemplateKey,
  writeSellerHeaderOverride,
} from '../lib/publicChatApi';
import {
  fetchStorefrontSettings,
  saveStorefrontSettings,
  uploadStoreImage,
} from '../lib/storefrontApi';
import {
  DashboardPrefs,
  loadDashboardPrefs,
  resetDashboardPrefs,
  saveDashboardPrefs,
} from '../lib/dashboardPrefs';
import { COMMON_CITIES, formatBRL } from '../lib/format';
import { atualizarEmpresaSaas } from '../lib/saasAdminApi';
import { useEmpresaAtiva } from '../contexts/EmpresaContext';
import { UsuarioEquipe } from '../types/gema';
import {
  SupabaseErrorAlert,
  SupabaseErrorState,
} from '../components/SupabaseErrorAlert';
import { GemaCard } from '../components/ui/Card';
import { Button } from '../components/ui/Button';
import { Badge } from '../components/ui/Badge';
import { ModalShell } from '../components/ui/Modal';
import { PublicChatOrderView } from './PublicChatOrderView';
import { StorefrontConfigPanel } from '../components/storefront/StorefrontConfigPanel';
import { SystemBrandingCard } from '../components/SystemBrandingCard';
import { StartupPrefsCard } from '../components/StartupPrefsCard';
import { IntegrationsSettingsTab } from '../components/settings/IntegrationsSettingsTab';
import { TeamPermissionsManager } from '../components/settings/TeamPermissionsManager';
import { SelfPasswordCard } from '../components/settings/SelfPasswordCard';
import { canUserPermission } from '../lib/rbacCatalog';

export type SettingsTab = 'loja_virtual' | 'loja' | 'ia' | 'whatsapp' | 'taxas' | 'aparencia' | 'integracoes' | 'equipe';

interface SettingsViewProps {
  currentUser?: UsuarioEquipe | null;
  requestedTab?: { tab: SettingsTab; key: number } | null;
  embeddedTab?: SettingsTab;
  refreshTrigger?: number;
  theme?: 'light' | 'dark';
  onToggleTheme?: () => void;
  onConfigChanged?: () => void;
  notifPermission?: 'default' | 'granted' | 'denied' | 'unsupported';
  requestingNotif?: boolean;
  iosNeedsInstall?: boolean;
  onActivateNotifications?: () => void;
}

const SETTINGS_TABS: Array<{
  key: SettingsTab;
  label: string;
  shortLabel: string;
  icon: React.ReactNode;
}> = [
  {
    key: 'loja_virtual',
    label: 'Loja Virtual',
    shortLabel: 'Virtual',
    icon: <Globe className="w-3.5 h-3.5 shrink-0" />,
  },
  {
    key: 'loja',
    label: 'Loja & Links',
    shortLabel: 'Links',
    icon: <Store className="w-3.5 h-3.5 shrink-0" />,
  },
  {
    key: 'ia',
    label: 'Atendimento IA',
    shortLabel: 'IA',
    icon: <Bot className="w-3.5 h-3.5 shrink-0" />,
  },
  {
    key: 'whatsapp',
    label: 'Mensagens WhatsApp',
    shortLabel: 'WhatsApp',
    icon: <MessageCircle className="w-3.5 h-3.5 shrink-0" />,
  },
  {
    key: 'taxas',
    label: 'Taxas de Entrega',
    shortLabel: 'Taxas',
    icon: <MapPin className="w-3.5 h-3.5 shrink-0" />,
  },
  {
    key: 'aparencia',
    label: 'Aparência & Painel',
    shortLabel: 'Painel',
    icon: <SlidersHorizontal className="w-3.5 h-3.5 shrink-0" />,
  },

  {
    key: 'integracoes',
    label: 'Integrações e APIs',
    shortLabel: 'APIs',
    icon: <KeyRound className="w-3.5 h-3.5 shrink-0" />,
  },
  {
    key: 'equipe',
    label: 'Equipe e Permissões',
    shortLabel: 'Equipe',
    icon: <ShieldCheck className="w-3.5 h-3.5 shrink-0" />,
  },
];

const MODEL_OPTIONS = [
  { value: 'gemini-4-hydrogen', label: 'Gemini 4 Hydrogen (Padrão do Servidor)' },
  { value: 'gemini-2.5-flash', label: 'Gemini 2.5 Flash (Ágil)' },
  { value: 'gemini-2.5-pro', label: 'Gemini 2.5 Pro (Avançado)' },
];

const WA_VARIABLES = WA_TEMPLATE_VARIABLES;

export const SettingsView: React.FC<SettingsViewProps> = ({
  currentUser = null,
  requestedTab = null,
  embeddedTab,
  refreshTrigger = 0,
  theme = 'dark',
  onToggleTheme,
  onConfigChanged = () => {},
  notifPermission = 'default',
  requestingNotif = false,
  iosNeedsInstall = false,
  onActivateNotifications,
}) => {
  const { empresa: activeEmpresa, refreshEmpresa } = useEmpresaAtiva();
  const [activeTab, setActiveTab] = useState<SettingsTab>(
    embeddedTab || requestedTab?.tab || 'aparencia'
  );
  const currentTab = embeddedTab || activeTab;
  const canAccessIntegracoes = Boolean(
    currentUser &&
      (currentUser.is_super_admin ||
        currentUser.perfil === 'admin' ||
        canUserPermission(currentUser, 'configuracoes.integracoes'))
  );
  const canAccessEquipe = Boolean(
    currentUser &&
      (currentUser.is_super_admin ||
        currentUser.perfil === 'admin' ||
        currentUser.gerenciar_equipe ||
        canUserPermission(currentUser, 'equipe.visualizar') ||
        canUserPermission(currentUser, 'equipe.cadastrar') ||
        canUserPermission(currentUser, 'equipe.permissoes') ||
        canUserPermission(currentUser, 'equipe.bloquear') ||
        canUserPermission(currentUser, 'equipe.redefinir_credenciais'))
  );
  const visibleSettingsTabs = SETTINGS_TABS.filter((t) => {
    if (t.key === 'integracoes') return canAccessIntegracoes;
    if (t.key === 'equipe') return canAccessEquipe;
    return true;
  });
  const [loading, setLoading] = useState(true);
  const [savingConfig, setSavingConfig] = useState(false);
  const [errorState, setErrorState] = useState<SupabaseErrorState | null>(null);

  // White-label & SEO da empresa (tabela empresas)
  const [empLogoUrl, setEmpLogoUrl] = useState('');
  const [empFaviconUrl, setEmpFaviconUrl] = useState('');
  const [empCorPrimaria, setEmpCorPrimaria] = useState('#4B0BDB');
  const [empCorSecundaria, setEmpCorSecundaria] = useState('#24105F');
  const [empSeoTitulo, setEmpSeoTitulo] = useState('');
  const [empSeoImagemUrl, setEmpSeoImagemUrl] = useState('');
  const [empSeoDescricao, setEmpSeoDescricao] = useState('');
  const [savingBranding, setSavingBranding] = useState(false);

  // Store & AI config (configuracao_atendimento_ia id = 1)
  const [nomeAtendente, setNomeAtendente] = useState(DEFAULT_CHAT_CONFIG.nome_atendente);
  const [tituloAtendimento, setTituloAtendimento] = useState(
    DEFAULT_CHAT_CONFIG.titulo_atendimento || 'Atendimento Oficial'
  );
  const [slogan, setSlogan] = useState(DEFAULT_CHAT_CONFIG.slogan || '');
  const [fotoPerfilUrl, setFotoPerfilUrl] = useState('');
  const [editingSellerHeaderId, setEditingSellerHeaderId] = useState<string | null>(null);
  const [sellerHeaderNome, setSellerHeaderNome] = useState('');
  const [sellerHeaderTitulo, setSellerHeaderTitulo] = useState('');
  const [sellerHeaderAvatar, setSellerHeaderAvatar] = useState('');
  const [bannerUrl, setBannerUrl] = useState('');
  const [regrasEntrega, setRegrasEntrega] = useState('');
  const [chavePix, setChavePix] = useState('');
  const [telefoneContato, setTelefoneContato] = useState('');
  const [previewAvatarError, setPreviewAvatarError] = useState(false);
  const [previewBannerError, setPreviewBannerError] = useState(false);
  const [uploadingLogo, setUploadingLogo] = useState(false);
  const [uploadingBanner, setUploadingBanner] = useState(false);
  const [uploadingFavicon, setUploadingFavicon] = useState(false);
  const [previewFaviconError, setPreviewFaviconError] = useState(false);

  const [usarIaGoogle, setUsarIaGoogle] = useState(false);
  const [modeloIa, setModeloIa] = useState(
    DEFAULT_CHAT_CONFIG.modelo_ia || 'gemini-4-hydrogen'
  );
  const [geminiConfigured, setGeminiConfigured] = useState<boolean | null>(null);
  const [mensagemBoasVindas, setMensagemBoasVindas] = useState(
    DEFAULT_CHAT_CONFIG.mensagem_boas_vindas
  );
  const [promptInstrucoes, setPromptInstrucoes] = useState(DEFAULT_SALES_PROMPT);
  const [taxaFallbackInput, setTaxaFallbackInput] = useState('15');
  const photoInputRef = useRef<HTMLInputElement | null>(null);
  const bannerInputRef = useRef<HTMLInputElement | null>(null);
  const faviconInputRef = useRef<HTMLInputElement | null>(null);

  // 5 WhatsApp Templates
  const [msgAprovado, setMsgAprovado] = useState(
    DEFAULT_WA_TEMPLATES.msg_whatsapp_aprovado
  );
  const [msgConfirmacao, setMsgConfirmacao] = useState(
    DEFAULT_WA_TEMPLATES.msg_whatsapp_confirmacao
  );
  const [msgEmRota, setMsgEmRota] = useState(
    DEFAULT_WA_TEMPLATES.msg_whatsapp_em_rota
  );
  const [msgProxima, setMsgProxima] = useState(
    DEFAULT_WA_TEMPLATES.msg_whatsapp_proxima
  );
  const [msgEntregue, setMsgEntregue] = useState(
    DEFAULT_WA_TEMPLATES.msg_whatsapp_entregue
  );
  const [activeWaField, setActiveWaField] =
    useState<WhatsAppTemplateKey>('aprovado');
  const [savingWaTemplates, setSavingWaTemplates] = useState(false);
  const [savedWaFeedback, setSavedWaFeedback] = useState(false);
  const waAprovadoRef = useRef<HTMLTextAreaElement | null>(null);
  const waConfirmacaoRef = useRef<HTMLTextAreaElement | null>(null);
  const waEmRotaRef = useRef<HTMLTextAreaElement | null>(null);
  const waProximaRef = useRef<HTMLTextAreaElement | null>(null);
  const waEntregueRef = useRef<HTMLTextAreaElement | null>(null);

  // Delivery fees by city & neighborhood (taxas_entrega_bairros)
  const [taxas, setTaxas] = useState<TaxaEntregaBairro[]>([]);
  const [newCidade, setNewCidade] = useState('');
  const [newBairro, setNewBairro] = useState('');
  const [newTaxaValor, setNewTaxaValor] = useState('');
  const [editingTaxaId, setEditingTaxaId] = useState<string | null>(null);
  const [editingCidadeNome, setEditingCidadeNome] = useState('');
  const [editingBairroNome, setEditingBairroNome] = useState('');
  const [editingBairroValor, setEditingBairroValor] = useState('');
  const [editingTaxaAtivo, setEditingTaxaAtivo] = useState(true);
  const [taxaFormError, setTaxaFormError] = useState<string | null>(null);
  const [savingTaxa, setSavingTaxa] = useState(false);
  const [deletingTaxaId, setDeletingTaxaId] = useState<string | null>(null);

  // Links & Seller slugs
  const [sellers, setSellers] = useState<SellerChatLinkItem[]>([]);
  const [linkParamMode, setLinkParamMode] = useState<'pedido' | 'atendimento'>('pedido');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  // Personalização do Painel Inicial (localStorage: gema_dashboard_prefs)
  const [dashboardPrefs, setDashboardPrefs] = useState<DashboardPrefs>(() =>
    loadDashboardPrefs()
  );

  // Preview simulation modal
  const [previewOpen, setPreviewOpen] = useState(false);
  const [previewSlug, setPreviewSlug] = useState('loja');

  const appOrigin =
    typeof window !== 'undefined' ? window.location.origin : '';

  useEffect(() => {
    if (requestedTab?.tab) {
      setActiveTab(requestedTab.tab);
    }
  }, [requestedTab?.key, requestedTab?.tab]);

  useEffect(() => {
    if (!activeEmpresa) return;
    setEmpLogoUrl(activeEmpresa.logo_url || '');
    setEmpFaviconUrl(activeEmpresa.favicon_url || '');
    setEmpCorPrimaria(activeEmpresa.cor_primaria || '#4B0BDB');
    setEmpCorSecundaria(activeEmpresa.cor_secundaria || '#24105F');
    setEmpSeoTitulo(activeEmpresa.seo_titulo || '');
    setEmpSeoImagemUrl(activeEmpresa.seo_imagem_url || '');
    setEmpSeoDescricao(activeEmpresa.seo_descricao || '');
    if (activeEmpresa.seo_imagem_url) {
      setBannerUrl((prev) => prev || activeEmpresa.seo_imagem_url || '');
      setPreviewBannerError(false);
    }
    if (activeEmpresa.logo_url) {
      setFotoPerfilUrl((prev) => prev || activeEmpresa.logo_url || '');
      setPreviewAvatarError(false);
    }
    setPreviewFaviconError(false);
    setDashboardPrefs(loadDashboardPrefs(activeEmpresa.id));
  }, [activeEmpresa]);

  const handleSaveBrandingSeo = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeEmpresa?.id) {
      toast.error('Empresa ativa não identificada.');
      return;
    }
    setSavingBranding(true);
    setErrorState(null);
    try {
      const nextLogoUrl = empLogoUrl.trim() || null;
      const nextFaviconUrl = empFaviconUrl.trim() || null;
      const nextSeoImagemUrl = empSeoImagemUrl.trim() || null;

      const res = await atualizarEmpresaSaas(activeEmpresa.id, {
        logo_url: nextLogoUrl,
        favicon_url: nextFaviconUrl,
        cor_primaria: empCorPrimaria.trim() || '#4B0BDB',
        cor_secundaria: empCorSecundaria.trim() || '#24105F',
        seo_titulo: empSeoTitulo.trim() || null,
        seo_imagem_url: nextSeoImagemUrl,
        seo_descricao: empSeoDescricao.trim() || null,
      });
      if (!res.ok) {
        setErrorState({
          message: res.error?.message || 'Erro ao salvar identidade visual e SEO.',
          details: res.error?.details || null,
        });
        return;
      }
      setFotoPerfilUrl(nextLogoUrl || '');
      setBannerUrl(nextSeoImagemUrl || '');
      setPreviewAvatarError(false);
      setPreviewBannerError(false);
      await refreshEmpresa();
      onConfigChanged();
      toast.success('Identidade visual, cores e SEO salvos!');
    } finally {
      setSavingBranding(false);
    }
  };

  const applyConfigToForm = useCallback((cfg: ConfiguracaoAtendimentoIA) => {
    setNomeAtendente(cfg.nome_atendente);
    setTituloAtendimento(cfg.titulo_atendimento || 'Atendimento Oficial');
    setSlogan(cfg.slogan || '');
    setFotoPerfilUrl(cfg.foto_perfil_url || '');
    setTelefoneContato(cfg.telefone_contato || '');
    setPreviewAvatarError(false);
    setUsarIaGoogle(cfg.usar_ia_google);
    setModeloIa(cfg.modelo_ia || 'gemini-4-hydrogen');
    setMensagemBoasVindas(cfg.mensagem_boas_vindas);
    setPromptInstrucoes(cfg.prompt_instrucoes_vendas || DEFAULT_SALES_PROMPT);
    setTaxaFallbackInput(
      cfg.taxa_entrega_padrao_fallback > 0
        ? String(cfg.taxa_entrega_padrao_fallback)
        : ''
    );
    setMsgAprovado(
      cfg.msg_whatsapp_aprovado ||
        DEFAULT_WA_TEMPLATES.msg_whatsapp_aprovado
    );
    setMsgConfirmacao(
      cfg.msg_whatsapp_confirmacao ||
        DEFAULT_WA_TEMPLATES.msg_whatsapp_confirmacao
    );
    setMsgEmRota(
      cfg.msg_whatsapp_em_rota || DEFAULT_WA_TEMPLATES.msg_whatsapp_em_rota
    );
    setMsgProxima(
      cfg.msg_whatsapp_proxima || DEFAULT_WA_TEMPLATES.msg_whatsapp_proxima
    );
    setMsgEntregue(
      cfg.msg_whatsapp_entregue || DEFAULT_WA_TEMPLATES.msg_whatsapp_entregue
    );
  }, []);

  const loadAll = useCallback(async () => {
    setLoading(true);
    setErrorState(null);

    const [cfgRes, storeSettings, taxasRes, sellersRes, geminiOk] = await Promise.all([
      fetchAdminChatConfig(),
      fetchStorefrontSettings(),
      fetchTaxasEntregaBairros(),
      fetchSellersForChatLinks(),
      fetchServerGeminiStatus(),
    ]);

    setGeminiConfigured(geminiOk);

    if (!cfgRes.ok && cfgRes.error) {
      setErrorState(cfgRes.error);
    } else if (cfgRes.data) {
      applyConfigToForm(cfgRes.data);
    }

    if (storeSettings) {
      setBannerUrl(storeSettings.banner_url || '');
      setRegrasEntrega(storeSettings.regras_entrega || '');
      setChavePix(storeSettings.chave_pix || '');
      setPreviewBannerError(false);
      if (!cfgRes.data?.foto_perfil_url && storeSettings.logo_url) {
        setFotoPerfilUrl(storeSettings.logo_url);
      }
      if (!cfgRes.data?.slogan && storeSettings.slogan) {
        setSlogan(storeSettings.slogan);
      }
    }

    if (taxasRes.ok && taxasRes.data) {
      setTaxas(taxasRes.data);
    } else if (!taxasRes.ok && taxasRes.error) {
      setErrorState((prev) => prev || taxasRes.error || null);
    }

    if (sellersRes.ok && sellersRes.data) {
      setSellers(sellersRes.data);
    }

    setLoading(false);
  }, [applyConfigToForm]);

  useEffect(() => {
    void loadAll();
  }, [loadAll, refreshTrigger]);

  const persistStoreAndAiConfig = async (successMsg: string) => {
    setSavingConfig(true);
    setErrorState(null);

    const parsedFallback = Number(
      String(taxaFallbackInput || '0').replace(',', '.')
    );
    const safeFallback =
      Number.isFinite(parsedFallback) && parsedFallback >= 0 ? parsedFallback : 0;

    const nextLogoUrl = fotoPerfilUrl.trim() || null;
    const nextBannerUrl = bannerUrl.trim() || null;
    const nextFaviconUrl = empFaviconUrl.trim() || null;

    const tasks: Array<Promise<any>> = [
      saveAdminChatConfig({
        nome_atendente: nomeAtendente,
        titulo_atendimento: tituloAtendimento.trim() || 'Atendimento Oficial',
        slogan: slogan.trim() || null,
        foto_perfil_url: nextLogoUrl,
        telefone_contato: telefoneContato.trim() || null,
        usar_ia_google: usarIaGoogle,
        modelo_ia: modeloIa,
        mensagem_boas_vindas: mensagemBoasVindas,
        prompt_instrucoes_vendas: promptInstrucoes,
        taxa_entrega_padrao_fallback: safeFallback,
      }),
      saveStorefrontSettings({
        nome_loja: nomeAtendente,
        slogan: slogan.trim(),
        logo_url: nextLogoUrl || '',
        banner_url: nextBannerUrl || '',
        whatsapp_contato: telefoneContato.trim(),
        taxa_entrega_padrao: safeFallback,
        regras_entrega: regrasEntrega.trim(),
        chave_pix: chavePix.trim(),
      }),
    ];

    if (activeEmpresa?.id) {
      tasks.push(
        atualizarEmpresaSaas(activeEmpresa.id, {
          logo_url: nextLogoUrl,
          favicon_url: nextFaviconUrl,
          seo_imagem_url: nextBannerUrl,
        })
      );
    }

    const [res, storeRes, empRes] = await Promise.all(tasks);

    setSavingConfig(false);

    if ((!res.ok || !res.data) && !storeRes.ok && (!empRes || !empRes.ok)) {
      setErrorState(
        res.error ||
          storeRes.error ||
          empRes?.error || { message: 'Erro ao salvar configurações.', details: null }
      );
      return;
    }

    if (empRes && !empRes.ok) {
      setErrorState({
        message: empRes.error?.message || 'Erro ao atualizar imagens da empresa.',
        details: empRes.error?.details || null,
      });
      return;
    }

    if (res.data) {
      applyConfigToForm(res.data);
    }
    if (storeRes.data) {
      setBannerUrl(storeRes.data.banner_url || '');
      setRegrasEntrega(storeRes.data.regras_entrega || '');
      setChavePix(storeRes.data.chave_pix || '');
    }
    if (activeEmpresa?.id) {
      setEmpLogoUrl(nextLogoUrl || '');
      setEmpSeoImagemUrl(nextBannerUrl || '');
      await refreshEmpresa();
    }
    onConfigChanged();
    toast.success(successMsg);
  };

  const handlePhotoFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setUploadingLogo(true);
    try {
      const res = await uploadStoreImage(file, 'loja', {
        maxWidth: 420,
        quality: 0.86,
      });
      if (!res.ok || !res.data?.url) {
        toast.error(res.error?.message || 'Não foi possível carregar a logomarca.');
        return;
      }
      setFotoPerfilUrl(res.data.url);
      setEmpLogoUrl(res.data.url);
      setPreviewAvatarError(false);
      toast.success('Logomarca carregada! Clique em Salvar para publicar.');
    } finally {
      setUploadingLogo(false);
    }
  };

  const handleBannerFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setUploadingBanner(true);
    try {
      const res = await uploadStoreImage(file, 'loja', {
        maxWidth: 1280,
        quality: 0.82,
      });
      if (!res.ok || !res.data?.url) {
        toast.error(res.error?.message || 'Não foi possível carregar a imagem de capa.');
        return;
      }
      setBannerUrl(res.data.url);
      setEmpSeoImagemUrl(res.data.url);
      setPreviewBannerError(false);
      toast.success('Capa carregada! Clique em Salvar para publicar.');
    } finally {
      setUploadingBanner(false);
    }
  };

  const handleFaviconFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setUploadingFavicon(true);
    try {
      const res = await uploadStoreImage(file, 'favicon', {
        maxWidth: 256,
        quality: 0.92,
      });
      if (!res.ok || !res.data?.url) {
        toast.error(res.error?.message || 'Não foi possível carregar o favicon.');
        return;
      }
      setEmpFaviconUrl(res.data.url);
      setPreviewFaviconError(false);
      toast.success('Favicon carregado! Clique em Salvar Visual & SEO para publicar.');
    } finally {
      setUploadingFavicon(false);
    }
  };

  const handleInsertVariable = (token: string) => {
    const targetMap: Record<
      WhatsAppTemplateKey,
      {
        value: string;
        setter: React.Dispatch<React.SetStateAction<string>>;
        ref: React.RefObject<HTMLTextAreaElement | null>;
      }
    > = {
      aprovado: {
        value: msgAprovado,
        setter: setMsgAprovado,
        ref: waAprovadoRef,
      },
      confirmacao: {
        value: msgConfirmacao,
        setter: setMsgConfirmacao,
        ref: waConfirmacaoRef,
      },
      em_rota: {
        value: msgEmRota,
        setter: setMsgEmRota,
        ref: waEmRotaRef,
      },
      proxima: {
        value: msgProxima,
        setter: setMsgProxima,
        ref: waProximaRef,
      },
      entregue: {
        value: msgEntregue,
        setter: setMsgEntregue,
        ref: waEntregueRef,
      },
    };

    const current = targetMap[activeWaField];
    const el = current.ref.current;
    if (el && typeof el.selectionStart === 'number') {
      const start = el.selectionStart;
      const end = el.selectionEnd ?? start;
      const next =
        current.value.slice(0, start) + token + current.value.slice(end);
      current.setter(next);
      requestAnimationFrame(() => {
        el.focus();
        const caret = start + token.length;
        el.setSelectionRange(caret, caret);
      });
    } else {
      current.setter((prev) =>
        prev ? `${prev}${prev.endsWith(' ') || prev.endsWith('\n') ? '' : ' '}${token}` : token
      );
    }
  };

  const handleSaveWhatsappTemplates = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingWaTemplates(true);
    setErrorState(null);

    const res = await saveWhatsappTemplates({
      msg_whatsapp_aprovado: msgAprovado,
      msg_whatsapp_confirmacao: msgConfirmacao,
      msg_whatsapp_em_rota: msgEmRota,
      msg_whatsapp_proxima: msgProxima,
      msg_whatsapp_entregue: msgEntregue,
    });

    setSavingWaTemplates(false);

    if (!res.ok || !res.data) {
      setErrorState(
        res.error || {
          message: 'Erro ao salvar modelos de mensagem do WhatsApp.',
          details: null,
        }
      );
      return;
    }

    setMsgAprovado(res.data.msg_whatsapp_aprovado);
    setMsgConfirmacao(res.data.msg_whatsapp_confirmacao);
    setMsgEmRota(res.data.msg_whatsapp_em_rota);
    setMsgProxima(res.data.msg_whatsapp_proxima);
    setMsgEntregue(res.data.msg_whatsapp_entregue);
    setSavedWaFeedback(true);
    toast.success('Os 5 modelos de WhatsApp foram salvos!');
    setTimeout(() => setSavedWaFeedback(false), 3000);
  };

  const handleAddTaxa = async (e: React.FormEvent) => {
    e.preventDefault();
    setTaxaFormError(null);
    const cleanCidade = newCidade.trim();
    const cleanBairro = newBairro.trim();
    const valorNum = Number(String(newTaxaValor || '0').replace(',', '.'));
    if (!cleanCidade) {
      toast.error('Informe a cidade (obrigatório).');
      return;
    }
    if (!Number.isFinite(valorNum) || valorNum < 0) {
      toast.error('Informe um valor de taxa válido.');
      return;
    }

    setSavingTaxa(true);
    const res = await saveTaxaEntregaBairro({
      cidade: cleanCidade,
      bairro: cleanBairro,
      valor: valorNum,
      ativo: true,
    });
    setSavingTaxa(false);

    if (!res.ok || !res.data) {
      const msg =
        res.error?.message || 'Não foi possível adicionar a taxa de entrega.';
      if (msg.includes('Já existe uma taxa cadastrada')) {
        setTaxaFormError(msg);
        toast.error(msg);
      } else {
        setErrorState(res.error || { message: msg, details: null });
      }
      return;
    }

    setTaxas((prev) => sortTaxasEntrega([...prev, res.data!]));
    setNewCidade('');
    setNewBairro('');
    setNewTaxaValor('');
    const label = res.data.bairro
      ? `${res.data.cidade} — ${res.data.bairro}`
      : `${res.data.cidade} (Toda a cidade)`;
    toast.success(`Taxa para "${label}" adicionada!`);
  };

  const handleStartEditTaxa = (item: TaxaEntregaBairro) => {
    setTaxaFormError(null);
    setEditingTaxaId(item.id);
    setEditingCidadeNome(item.cidade || '');
    setEditingBairroNome(item.bairro || '');
    setEditingBairroValor(item.valor >= 0 ? String(item.valor) : '');
    setEditingTaxaAtivo(item.ativo !== false);
  };

  const handleSaveEditTaxa = async (id: string) => {
    setTaxaFormError(null);
    const cleanCidade = editingCidadeNome.trim();
    const cleanBairro = editingBairroNome.trim();
    const valorNum = Number(String(editingBairroValor || '0').replace(',', '.'));
    if (!cleanCidade) {
      toast.error('A cidade é obrigatória.');
      return;
    }
    if (!Number.isFinite(valorNum) || valorNum < 0) {
      toast.error('Informe um valor válido.');
      return;
    }

    setSavingTaxa(true);
    const res = await saveTaxaEntregaBairro({
      id,
      cidade: cleanCidade,
      bairro: cleanBairro,
      valor: valorNum,
      ativo: editingTaxaAtivo,
    });
    setSavingTaxa(false);

    if (!res.ok || !res.data) {
      const msg = res.error?.message || 'Não foi possível atualizar a taxa.';
      if (msg.includes('Já existe uma taxa cadastrada')) {
        setTaxaFormError(msg);
        toast.error(msg);
      } else {
        setErrorState(res.error || { message: msg, details: null });
      }
      return;
    }

    setTaxas((prev) =>
      sortTaxasEntrega(prev.map((t) => (t.id === id ? res.data! : t)))
    );
    setEditingTaxaId(null);
    toast.success('Taxa atualizada!');
  };

  const handleToggleTaxaAtivo = async (item: TaxaEntregaBairro) => {
    const nextAtivo = item.ativo === false;
    setSavingTaxa(true);
    const res = await saveTaxaEntregaBairro({
      id: item.id,
      cidade: item.cidade || item.bairro_ou_regiao,
      bairro: item.bairro || '',
      valor: item.valor,
      ativo: nextAtivo,
    });
    setSavingTaxa(false);

    if (!res.ok || !res.data) {
      toast.error(res.error?.message || 'Não foi possível alterar o status da taxa.');
      return;
    }

    setTaxas((prev) =>
      sortTaxasEntrega(prev.map((t) => (t.id === item.id ? res.data! : t)))
    );
    toast.success(nextAtivo ? 'Taxa ativada!' : 'Taxa desativada.');
  };

  const handleDeleteTaxa = async (item: TaxaEntregaBairro) => {
    setDeletingTaxaId(item.id);
    const res = await deleteTaxaEntregaBairro(item.id);
    setDeletingTaxaId(null);

    if (!res.ok) {
      setErrorState(
        res.error || { message: 'Erro ao remover taxa de entrega.', details: null }
      );
      return;
    }

    setTaxas((prev) => prev.filter((t) => t.id !== item.id));
    toast.success(
      `Taxa de "${
        item.cidade
          ? item.bairro
            ? `${item.cidade} — ${item.bairro}`
            : item.cidade
          : item.bairro_ou_regiao
      }" removida.`
    );
  };

  const handleCopyLink = async (key: string, url: string, label: string) => {
    try {
      await navigator.clipboard.writeText(url);
      setCopiedKey(key);
      toast.success(`Link de ${label} copiado!`);
      setTimeout(() => {
        setCopiedKey((curr) => (curr === key ? null : curr));
      }, 2200);
    } catch {
      toast.error('Não foi possível copiar automaticamente.');
    }
  };

  const handleToggleDashboardPref = (key: keyof DashboardPrefs) => {
    const next: DashboardPrefs = { ...dashboardPrefs, [key]: !dashboardPrefs[key] };
    setDashboardPrefs(next);
    saveDashboardPrefs(next);
  };

  const handleResetDashboardPrefs = () => {
    const defaults = resetDashboardPrefs();
    setDashboardPrefs(defaults);
    toast.success('Painel inicial restaurado para a visão operacional padrão.');
  };

  const buildPublicLink = (slug: string, param: 'pedido' | 'atendimento') =>
    param === 'pedido'
      ? slug === 'loja'
        ? `${appOrigin}/pedido`
        : `${appOrigin}/pedido?v=${encodeURIComponent(slug)}`
      : `${appOrigin}/?atendimento=${encodeURIComponent(slug)}`;

  const storePublicUrl = buildPublicLink('loja', linkParamMode);

  const activeFieldLabel =
    activeWaField === 'aprovado'
      ? 'Pedido Aprovado'
      : activeWaField === 'confirmacao'
      ? 'Confirmação'
      : activeWaField === 'em_rota'
      ? 'Em Rota'
      : activeWaField === 'proxima'
      ? 'Próxima Entrega'
      : 'Entregue';

  return (
    <div className="w-full max-w-full space-y-3 overflow-x-clip">
      {/* Header & Tabs (ocultos quando embutido na barra lateral da Loja Virtual) */}
      {!embeddedTab && (
        <>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <Settings className="w-4 h-4 text-primary shrink-0" />
                <h1 className="font-display text-xl sm:text-2xl font-bold tracking-tight text-ink truncate">
                  Configurações do Sistema
                </h1>
              </div>
              <p className="text-[11px] text-muted truncate">
                Identidade do sistema, comportamento ao iniciar, WhatsApp, IA e aparência
              </p>
            </div>

            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => {
                setPreviewSlug('loja');
                setPreviewOpen(true);
              }}
              leftIcon={<FlaskConical className="w-3.5 h-3.5 text-primary" />}
            >
              Simular Chat
            </Button>
          </div>

          <div
            role="tablist"
            aria-label="Central de Configurações"
            className="flex items-center gap-1 p-1 rounded-xl bg-surface border border-border overflow-x-auto whitespace-nowrap no-scrollbar"
          >
            {visibleSettingsTabs.map((tab) => {
              const active = currentTab === tab.key;
              return (
                <button
                  key={tab.key}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setActiveTab(tab.key)}
                  className={`min-h-[34px] px-3 py-1.5 rounded-lg text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-all cursor-pointer whitespace-nowrap shrink-0 sm:flex-1 ${
                    active
                      ? 'gema-gradient text-white shadow-xs'
                      : 'text-muted hover:text-ink hover:bg-surface-2'
                  }`}
                >
                  {tab.icon}
                  <span className="sm:hidden">{tab.shortLabel}</span>
                  <span className="hidden sm:inline">{tab.label}</span>
                </button>
              );
            })}
          </div>
        </>
      )}

      <SupabaseErrorAlert
        error={errorState}
        onDismiss={() => setErrorState(null)}
      />

      {loading && currentTab !== 'integracoes' && currentTab !== 'equipe' ? (
        <GemaCard padding="md" className="text-center py-8">
          <div className="inline-flex items-center gap-2 text-xs font-semibold text-muted">
            <div className="w-4 h-4 border-2 border-primary border-t-transparent rounded-full animate-spin" />
            <span>Carregando configurações...</span>
          </div>
        </GemaCard>
      ) : null}

      {/* TAB 0: LOJA VIRTUAL MULTIEMPRESA (5 SUB-ABAS A–E) */}
      {!loading && currentTab === 'loja_virtual' && (
        <StorefrontConfigPanel
          onOpenRegionalFees={() => setActiveTab('taxas')}
          onConfigSaved={onConfigChanged}
        />
      )}

      {/* TAB 1: LOJA & LINKS */}
      {!loading && currentTab === 'loja' && (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-3.5 items-start">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void persistStoreAndAiConfig('Dados da loja virtual salvos!');
            }}
            className="xl:col-span-7 space-y-3"
          >
            <GemaCard padding="sm" className="space-y-3.5">
              <div className="flex items-center justify-between gap-2 pb-2 border-b border-border">
                <div className="flex items-center gap-2 min-w-0">
                  <div className="w-8 h-8 rounded-xl bg-primary-soft text-primary flex items-center justify-center shrink-0">
                    <Store className="w-4 h-4" />
                  </div>
                  <div className="min-w-0">
                    <h2 className="text-sm font-bold text-ink truncate">
                      Identidade da Loja Virtual
                    </h2>
                    <p className="text-[11px] text-muted truncate">
                      Cabeçalho exibido ao cliente no link de atendimento
                    </p>
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div className="space-y-1">
                  <label className="block text-[11px] font-bold uppercase tracking-wider text-muted">
                    Nome da Loja / Atendente
                  </label>
                  <input
                    type="text"
                    value={nomeAtendente}
                    onChange={(e) => setNomeAtendente(e.target.value)}
                    placeholder="Ex.: Nome da sua loja"
                    className="w-full h-10 px-3 rounded-xl bg-surface-2 border border-border text-base sm:text-sm text-ink outline-none focus:border-primary"
                  />
                </div>

                <div className="space-y-1">
                  <label className="block text-[11px] font-bold uppercase tracking-wider text-muted">
                    Telefone no Cabeçalho
                  </label>
                  <input
                    type="tel"
                    inputMode="tel"
                    value={telefoneContato}
                    onChange={(e) => setTelefoneContato(e.target.value)}
                    placeholder="Ex: (41) 99999-9999"
                    className="w-full h-10 px-3 rounded-xl bg-surface-2 border border-border text-base sm:text-sm text-ink outline-none focus:border-primary"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div className="space-y-1">
                  <label className="block text-[11px] font-bold uppercase tracking-wider text-muted">
                    Título do Cabeçalho (Pedidos Rápidos)
                  </label>
                  <input
                    type="text"
                    value={tituloAtendimento}
                    onChange={(e) => setTituloAtendimento(e.target.value)}
                    placeholder="Ex.: Atendimento Oficial"
                    className="w-full h-10 px-3 rounded-xl bg-surface-2 border border-border text-base sm:text-sm text-ink outline-none focus:border-primary"
                  />
                </div>

                <div className="space-y-1">
                  <label className="block text-[11px] font-bold uppercase tracking-wider text-muted">
                    Slogan / Descrição Curta da Loja
                  </label>
                  <input
                    type="text"
                    value={slogan}
                    onChange={(e) => setSlogan(e.target.value)}
                    placeholder="Ex.: Atendimento direto e entrega rápida"
                    className="w-full h-10 px-3 rounded-xl bg-surface-2 border border-border text-base sm:text-sm text-ink outline-none focus:border-primary"
                  />
                </div>
              </div>

              {/* Regras / Taxa de Entrega & Chave Pix */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div className="space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <label className="block text-[11px] font-bold uppercase tracking-wider text-muted">
                      Taxa de Entrega Padrão (R$)
                    </label>
                    <button
                      type="button"
                      onClick={() => setActiveTab('taxas')}
                      className="text-[10px] font-bold text-primary hover:underline cursor-pointer"
                    >
                      Gerenciar por cidade/bairro →
                    </button>
                  </div>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    inputMode="decimal"
                    value={taxaFallbackInput}
                    onChange={(e) => setTaxaFallbackInput(e.target.value)}
                    placeholder="15,00"
                    className="w-full h-10 px-3 rounded-xl bg-surface-2 border border-border text-base sm:text-sm font-mono-num text-ink outline-none focus:border-primary"
                  />
                </div>

                <div className="space-y-1">
                  <label className="block text-[11px] font-bold uppercase tracking-wider text-muted">
                    Chave Pix (opcional)
                  </label>
                  <input
                    type="text"
                    value={chavePix}
                    onChange={(e) => setChavePix(e.target.value)}
                    placeholder="Ex: CNPJ, telefone ou e-mail"
                    className="w-full h-10 px-3 rounded-xl bg-surface-2 border border-border text-base sm:text-sm text-ink outline-none focus:border-primary"
                  />
                </div>
              </div>

              <div className="space-y-1">
                <label className="block text-[11px] font-bold uppercase tracking-wider text-muted">
                  Regras & Prazo de Entrega (exibidos na aba Entregas)
                </label>
                <textarea
                  rows={2}
                  value={regrasEntrega}
                  onChange={(e) => setRegrasEntrega(e.target.value)}
                  placeholder="Ex.: Informe modalidades, prazos e regras de entrega da sua loja."
                  className="w-full p-2.5 rounded-xl bg-surface-2 border border-border text-sm text-ink outline-none focus:border-primary resize-none"
                />
              </div>

              {/* Imagem de Capa (Banner) */}
              <div className="p-3 rounded-xl border border-border bg-surface-2/60 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label className="text-[11px] font-bold uppercase tracking-wider text-muted">
                    Imagem de Capa (Banner)
                  </label>
                  <div className="flex items-center gap-1.5">
                    <input
                      ref={bannerInputRef}
                      type="file"
                      accept="image/*"
                      onChange={handleBannerFileUpload}
                      className="hidden"
                    />
                    <button
                      type="button"
                      disabled={uploadingBanner}
                      onClick={() => bannerInputRef.current?.click()}
                      className="h-7 px-2.5 rounded-lg border border-primary/40 bg-primary-soft text-primary text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer hover:opacity-90 disabled:opacity-60"
                    >
                      <ImagePlus className="w-3.5 h-3.5" />
                      <span>
                        {uploadingBanner
                          ? 'Enviando...'
                          : bannerUrl
                          ? 'Trocar Capa'
                          : 'Enviar Capa'}
                      </span>
                    </button>
                    {bannerUrl && (
                      <button
                        type="button"
                        onClick={() => {
                          setBannerUrl('');
                          setEmpSeoImagemUrl('');
                          setPreviewBannerError(false);
                        }}
                        className="h-7 px-2 rounded-lg border border-border bg-surface text-muted hover:text-rose-500 text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                      >
                        <X className="w-3 h-3" />
                        <span>Limpar</span>
                      </button>
                    )}
                  </div>
                </div>
                <input
                  type="text"
                  value={bannerUrl}
                  onChange={(e) => {
                    setBannerUrl(e.target.value);
                    setEmpSeoImagemUrl(e.target.value);
                    setPreviewBannerError(false);
                  }}
                  placeholder="https://... (cole a URL da capa ou envie uma foto)"
                  className="w-full h-9 px-3 rounded-xl bg-surface border border-border text-base sm:text-xs text-ink outline-none focus:border-primary"
                />
              </div>

              {/* Logomarca + Live Preview do Topo da Loja */}
              <div className="p-3 rounded-xl border border-border bg-surface-2/60 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label className="text-[11px] font-bold uppercase tracking-wider text-muted">
                    Logomarca da Loja
                  </label>
                  <div className="flex items-center gap-1.5">
                    <input
                      ref={photoInputRef}
                      type="file"
                      accept="image/*"
                      onChange={handlePhotoFileUpload}
                      className="hidden"
                    />
                    <button
                      type="button"
                      disabled={uploadingLogo}
                      onClick={() => photoInputRef.current?.click()}
                      className="h-7 px-2.5 rounded-lg border border-primary/40 bg-primary-soft text-primary text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer hover:opacity-90 disabled:opacity-60"
                    >
                      <ImagePlus className="w-3.5 h-3.5" />
                      <span>
                        {uploadingLogo
                          ? 'Enviando...'
                          : fotoPerfilUrl
                          ? 'Trocar Logo'
                          : 'Enviar Logo'}
                      </span>
                    </button>
                    {fotoPerfilUrl && (
                      <button
                        type="button"
                        onClick={() => {
                          setFotoPerfilUrl('');
                          setEmpLogoUrl('');
                          setPreviewAvatarError(false);
                        }}
                        className="h-7 px-2 rounded-lg border border-border bg-surface text-muted hover:text-rose-500 text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                      >
                        <X className="w-3 h-3" />
                        <span>Limpar</span>
                      </button>
                    )}
                  </div>
                </div>

                <input
                  type="text"
                  value={fotoPerfilUrl}
                  onChange={(e) => {
                    setFotoPerfilUrl(e.target.value);
                    setEmpLogoUrl(e.target.value);
                    setPreviewAvatarError(false);
                  }}
                  placeholder="https://... (cole a URL da logo ou envie um arquivo)"
                  className="w-full h-9 px-3 rounded-xl bg-surface border border-border text-base sm:text-xs text-ink outline-none focus:border-primary"
                />

                {/* Storefront Header Live Preview */}
                <div className="space-y-1">
                  <span className="block text-[10px] font-bold uppercase tracking-wider text-muted">
                    Prévia da Loja Virtual (/lojavirtual)
                  </span>
                  <div className="rounded-2xl overflow-hidden border border-[#EAE5DC] bg-[#FAF8F5] shadow-xs">
                    <div className="relative h-24 w-full bg-gradient-to-br from-[#3d5a35] via-[#5c743f] to-[#8c6b3f]">
                      {(bannerUrl || empSeoImagemUrl || activeEmpresa?.seo_imagem_url) &&
                        !previewBannerError && (
                          <img
                            src={
                              bannerUrl ||
                              empSeoImagemUrl ||
                              activeEmpresa?.seo_imagem_url ||
                              ''
                            }
                            alt="Prévia da capa"
                            onError={() => setPreviewBannerError(true)}
                            className="w-full h-full object-cover"
                          />
                        )}
                      <div className="absolute inset-0 bg-gradient-to-t from-black/25 to-transparent" />
                    </div>
                    <div className="px-3.5 pb-3 pt-0 relative bg-white">
                      <div className="-mt-7 mb-2 w-14 h-14 rounded-2xl border-2 border-white shadow-md bg-[#FAF8F5] overflow-hidden flex items-center justify-center">
                        {fotoPerfilUrl && !previewAvatarError ? (
                          <img
                            src={fotoPerfilUrl}
                            alt={nomeAtendente || 'Preview'}
                            onError={() => setPreviewAvatarError(true)}
                            className="w-full h-full object-cover"
                          />
                        ) : (
                          <span className="text-sm font-extrabold text-[#166534]">
                            {(nomeAtendente || 'GM')
                              .trim()
                              .split(/\s+/)
                              .slice(0, 2)
                              .map((w) => w[0]?.toUpperCase() || '')
                              .join('') || 'GM'}
                          </span>
                        )}
                      </div>
                      <p className="text-sm font-extrabold text-[#1F2421] leading-tight truncate">
                        {nomeAtendente.trim() || activeEmpresa?.nome || 'Nome da Loja'}
                      </p>
                      <p className="text-[11px] text-[#5C645E] leading-tight truncate mt-0.5">
                        {slogan.trim() || activeEmpresa?.loja_descricao || 'Descrição curta da sua loja'}
                      </p>
                      <div className="mt-2 inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-[#DCFCE7] text-[#166534] text-[10px] font-bold">
                        <span>
                          ✓ Entrega em até 2 dias • Taxa padrão{' '}
                          {formatBRL(
                            Number(String(taxaFallbackInput || '15').replace(',', '.')) || 15
                          )}
                        </span>
                      </div>
                    </div>
                  </div>
                </div>
              </div>

              <div className="flex items-center justify-end gap-2">
                <Button
                  type="submit"
                  variant="gradient"
                  size="md"
                  loading={savingConfig}
                  leftIcon={<Save className="w-4 h-4" />}
                  className="w-full sm:w-auto"
                >
                  {savingConfig ? 'Salvando...' : 'Salvar Identidade da Loja'}
                </Button>
              </div>
            </GemaCard>

          </form>

          {/* Identidade Visual, Cores & SEO (responsabilidade do lojista) */}
          <form
            onSubmit={handleSaveBrandingSeo}
            className="xl:col-span-7 xl:order-3 space-y-3"
          >
            <GemaCard padding="sm" className="space-y-3.5">
              <div className="flex items-center gap-2 pb-2 border-b border-border">
                <div className="w-8 h-8 rounded-xl bg-primary-soft text-primary flex items-center justify-center shrink-0">
                  <Palette className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <h2 className="text-sm font-bold text-ink truncate">
                    Identidade Visual, Cores & SEO
                  </h2>
                  <p className="text-[11px] text-muted truncate">
                    Logo, favicon, cores do painel/loja e metadados de compartilhamento
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div className="space-y-1">
                  <label className="block text-[11px] font-bold uppercase tracking-wider text-muted">
                    Logo URL
                  </label>
                  <input
                    type="text"
                    value={empLogoUrl}
                    onChange={(e) => {
                      setEmpLogoUrl(e.target.value);
                      setFotoPerfilUrl(e.target.value);
                      setPreviewAvatarError(false);
                    }}
                    placeholder="https://..."
                    className="w-full h-10 px-3 rounded-xl bg-surface-2 border border-border text-base sm:text-sm text-ink outline-none focus:border-primary"
                  />
                </div>
                <div className="space-y-1.5">
                  <div className="flex flex-wrap items-center justify-between gap-1.5">
                    <label className="block text-[11px] font-bold uppercase tracking-wider text-muted">
                      Favicon da Loja
                    </label>
                    <div className="flex items-center gap-1.5">
                      <input
                        ref={faviconInputRef}
                        type="file"
                        accept="image/png,image/svg+xml,image/x-icon,image/vnd.microsoft.icon,image/webp,image/jpeg,.ico,.svg,.png,.webp,.jpg,.jpeg"
                        onChange={handleFaviconFileUpload}
                        className="hidden"
                      />
                      <button
                        type="button"
                        disabled={uploadingFavicon}
                        onClick={() => faviconInputRef.current?.click()}
                        className="h-7 px-2.5 rounded-lg border border-primary/40 bg-primary-soft text-primary text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer hover:opacity-90 disabled:opacity-60"
                      >
                        <ImagePlus className="w-3.5 h-3.5" />
                        <span>
                          {uploadingFavicon
                            ? 'Enviando...'
                            : empFaviconUrl
                              ? 'Trocar Favicon'
                              : 'Enviar Favicon'}
                        </span>
                      </button>
                      {empFaviconUrl && (
                        <button
                          type="button"
                          onClick={() => {
                            setEmpFaviconUrl('');
                            setPreviewFaviconError(false);
                          }}
                          className="h-7 px-2 rounded-lg border border-border bg-surface text-muted hover:text-rose-500 text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                        >
                          <X className="w-3 h-3" />
                          <span>Limpar</span>
                        </button>
                      )}
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <div className="w-10 h-10 rounded-xl border border-border bg-surface-2 flex items-center justify-center shrink-0 overflow-hidden">
                      {empFaviconUrl && !previewFaviconError ? (
                        <img
                          src={empFaviconUrl}
                          alt="Favicon"
                          onError={() => setPreviewFaviconError(true)}
                          className="w-6 h-6 object-contain"
                        />
                      ) : (
                        <Globe className="w-4 h-4 text-muted" />
                      )}
                    </div>
                    <input
                      type="text"
                      value={empFaviconUrl}
                      onChange={(e) => {
                        setEmpFaviconUrl(e.target.value);
                        setPreviewFaviconError(false);
                      }}
                      placeholder="https://... (opcional — URL direta do favicon)"
                      className="flex-1 min-w-0 h-10 px-3 rounded-xl bg-surface-2 border border-border text-base sm:text-sm text-ink outline-none focus:border-primary"
                    />
                  </div>
                </div>

                <div className="space-y-1">
                  <label className="block text-[11px] font-bold uppercase tracking-wider text-muted">
                    Cor Primária
                  </label>
                  <div className="flex items-center gap-2">
                    <input
                      type="color"
                      value={
                        /^#[0-9a-fA-F]{6}$/.test(empCorPrimaria)
                          ? empCorPrimaria
                          : '#4B0BDB'
                      }
                      onChange={(e) => setEmpCorPrimaria(e.target.value)}
                      className="h-10 w-12 rounded-xl border border-border bg-surface-2 cursor-pointer"
                    />
                    <input
                      type="text"
                      value={empCorPrimaria}
                      onChange={(e) => setEmpCorPrimaria(e.target.value)}
                      className="flex-1 min-w-0 h-10 px-3 rounded-xl bg-surface-2 border border-border text-sm font-mono-num text-ink outline-none focus:border-primary"
                    />
                  </div>
                </div>
                <div className="space-y-1">
                  <label className="block text-[11px] font-bold uppercase tracking-wider text-muted">
                    Cor Secundária
                  </label>
                  <div className="flex items-center gap-2">
                    <input
                      type="color"
                      value={
                        /^#[0-9a-fA-F]{6}$/.test(empCorSecundaria)
                          ? empCorSecundaria
                          : '#24105F'
                      }
                      onChange={(e) => setEmpCorSecundaria(e.target.value)}
                      className="h-10 w-12 rounded-xl border border-border bg-surface-2 cursor-pointer"
                    />
                    <input
                      type="text"
                      value={empCorSecundaria}
                      onChange={(e) => setEmpCorSecundaria(e.target.value)}
                      className="flex-1 min-w-0 h-10 px-3 rounded-xl bg-surface-2 border border-border text-sm font-mono-num text-ink outline-none focus:border-primary"
                    />
                  </div>
                </div>

                <div className="space-y-1">
                  <label className="block text-[11px] font-bold uppercase tracking-wider text-muted">
                    SEO Título
                  </label>
                  <input
                    type="text"
                    value={empSeoTitulo}
                    onChange={(e) => setEmpSeoTitulo(e.target.value)}
                    placeholder="Título exibido no Google e navegador"
                    className="w-full h-10 px-3 rounded-xl bg-surface-2 border border-border text-base sm:text-sm text-ink outline-none focus:border-primary"
                  />
                </div>
                <div className="space-y-1">
                  <label className="block text-[11px] font-bold uppercase tracking-wider text-muted">
                    SEO Imagem URL
                  </label>
                  <input
                    type="text"
                    value={empSeoImagemUrl}
                    onChange={(e) => {
                      setEmpSeoImagemUrl(e.target.value);
                      setBannerUrl(e.target.value);
                      setPreviewBannerError(false);
                    }}
                    placeholder="https://... (prévia ao compartilhar link)"
                    className="w-full h-10 px-3 rounded-xl bg-surface-2 border border-border text-base sm:text-sm text-ink outline-none focus:border-primary"
                  />
                </div>

                <div className="sm:col-span-2 space-y-1">
                  <label className="block text-[11px] font-bold uppercase tracking-wider text-muted">
                    SEO Descrição
                  </label>
                  <textarea
                    rows={2}
                    value={empSeoDescricao}
                    onChange={(e) => setEmpSeoDescricao(e.target.value)}
                    placeholder="Resumo da loja exibido em buscadores e WhatsApp"
                    className="w-full p-2.5 rounded-xl bg-surface-2 border border-border text-sm text-ink outline-none focus:border-primary resize-none"
                  />
                </div>
              </div>

              <div className="flex items-center justify-end">
                <Button
                  type="submit"
                  variant="gradient"
                  size="md"
                  loading={savingBranding}
                  leftIcon={<Save className="w-4 h-4" />}
                  className="w-full sm:w-auto"
                >
                  {savingBranding ? 'Salvando...' : 'Salvar Visual & SEO'}
                </Button>
              </div>
            </GemaCard>
          </form>

          {/* Exclusive Links Generator */}
          <div className="xl:col-span-5 xl:order-2">
            <GemaCard padding="sm" className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-border">
                <div className="flex items-center gap-2 min-w-0">
                  <div className="w-8 h-8 rounded-xl bg-emerald-50 dark:bg-emerald-950/60 text-emerald-600 dark:text-emerald-400 flex items-center justify-center shrink-0">
                    <Link2 className="w-4 h-4" />
                  </div>
                  <div className="min-w-0">
                    <h2 className="text-sm font-bold text-ink truncate">
                      Gerador de Links Exclusivos
                    </h2>
                    <p className="text-[11px] text-muted truncate">
                      Vincula vendas ao vendedor automaticamente
                    </p>
                  </div>
                </div>

                {/* Format switch: /pedido vs ?atendimento= (legado) */}
                <div className="inline-flex p-0.5 rounded-lg bg-surface-2 border border-border">
                  {(['pedido', 'atendimento'] as const).map((mode) => (
                    <button
                      key={mode}
                      type="button"
                      onClick={() => setLinkParamMode(mode)}
                      className={`h-6 px-2 rounded-md text-[10px] font-bold cursor-pointer transition-colors ${
                        linkParamMode === mode
                          ? 'bg-primary text-white'
                          : 'text-muted hover:text-ink'
                      }`}
                    >
                      {mode === 'pedido' ? '/pedido' : '?atendimento='}
                    </button>
                  ))}
                </div>
              </div>

              {/* Store General Link */}
              <div className="p-2.5 rounded-xl bg-primary-soft/45 border border-primary/20 space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <Badge tone="purple">Loja Geral</Badge>
                    <span className="text-xs font-bold text-ink truncate">
                      Atendimento Principal
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setPreviewSlug('loja');
                      setPreviewOpen(true);
                    }}
                    className="text-[11px] font-bold text-primary hover:underline cursor-pointer shrink-0"
                  >
                    Simular
                  </button>
                </div>

                <div className="flex items-center gap-1.5">
                  <input
                    type="text"
                    readOnly
                    value={storePublicUrl}
                    onFocus={(e) => e.currentTarget.select()}
                    className="flex-1 min-w-0 h-8 px-2.5 rounded-lg bg-surface border border-border text-[11px] font-mono text-ink"
                  />
                  <Button
                    type="button"
                    variant="primary"
                    size="sm"
                    onClick={() =>
                      void handleCopyLink(
                        `loja-${linkParamMode}`,
                        storePublicUrl,
                        'Loja Geral'
                      )
                    }
                    leftIcon={
                      copiedKey === `loja-${linkParamMode}` ? (
                        <Check className="w-3.5 h-3.5" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" />
                      )
                    }
                    className="h-8 px-2.5 text-xs"
                  >
                    {copiedKey === `loja-${linkParamMode}` ? 'Copiado' : 'Copiar'}
                  </Button>
                </div>
              </div>

              {/* Per-Seller Links */}
              {sellers.length === 0 ? (
                <p className="text-xs text-muted text-center py-3">
                  Nenhum vendedor ativo cadastrado.
                </p>
              ) : (
                <div className="space-y-2 max-h-[340px] overflow-y-auto pr-0.5">
                  {sellers.map((seller) => {
                    const urlPedido = buildPublicLink(seller.slug, 'pedido');
                    const urlAtend = buildPublicLink(seller.slug, 'atendimento');
                    const activeUrl = linkParamMode === 'pedido' ? urlPedido : urlAtend;
                    const copyKey = `${seller.id}-${linkParamMode}`;
                    const isCopied = copiedKey === copyKey;
                    return (
                      <div
                        key={seller.id}
                        className="p-2.5 rounded-xl bg-surface-2 border border-border space-y-1.5"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-1.5 min-w-0">
                            <UserCheck className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                            <span className="text-xs font-bold text-ink truncate">
                              {seller.nome_exibicao || seller.nome}
                            </span>
                            <span className="text-[10px] font-mono text-muted truncate">
                              ({seller.slug})
                            </span>
                          </div>
                          <div className="flex items-center gap-2 shrink-0">
                            <button
                              type="button"
                              onClick={() => {
                                if (editingSellerHeaderId === seller.id) {
                                  setEditingSellerHeaderId(null);
                                  return;
                                }
                                setEditingSellerHeaderId(seller.id);
                                setSellerHeaderNome(seller.nome_exibicao || seller.nome);
                                setSellerHeaderTitulo(
                                  seller.titulo_atendimento ||
                                    tituloAtendimento ||
                                    'Atendimento Oficial'
                                );
                                setSellerHeaderAvatar(seller.avatar_url || '');
                              }}
                              className="text-[11px] font-bold text-muted hover:text-ink cursor-pointer"
                            >
                              Cabeçalho
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setPreviewSlug(seller.slug);
                                setPreviewOpen(true);
                              }}
                              className="text-[11px] font-bold text-primary hover:underline cursor-pointer"
                            >
                              Simular
                            </button>
                            <a
                              href={`${activeUrl}${activeUrl.includes('?') ? '&' : '?'}teste=1`}
                              target="_blank"
                              rel="noopener noreferrer"
                              title="Abrir teste em nova aba"
                              className="text-muted hover:text-ink"
                            >
                              <ExternalLink className="w-3.5 h-3.5" />
                            </a>
                          </div>
                        </div>

                        {editingSellerHeaderId === seller.id && (
                          <div className="p-2.5 rounded-lg bg-surface border border-primary/25 space-y-2">
                            <p className="text-[10px] font-bold uppercase tracking-wider text-primary">
                              Cabeçalho de {seller.nome} no link de Pedidos Rápidos
                            </p>
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                              <input
                                type="text"
                                value={sellerHeaderNome}
                                onChange={(e) => setSellerHeaderNome(e.target.value)}
                                placeholder="Nome do atendente/vendedor"
                                className="h-8 px-2.5 rounded-lg bg-surface-2 border border-border text-xs text-ink outline-none focus:border-primary"
                              />
                              <input
                                type="text"
                                value={sellerHeaderTitulo}
                                onChange={(e) => setSellerHeaderTitulo(e.target.value)}
                                placeholder="Título (ex.: Atendimento Oficial)"
                                className="h-8 px-2.5 rounded-lg bg-surface-2 border border-border text-xs text-ink outline-none focus:border-primary"
                              />
                            </div>
                            <input
                              type="text"
                              value={sellerHeaderAvatar}
                              onChange={(e) => setSellerHeaderAvatar(e.target.value)}
                              placeholder="URL da foto/avatar (https://... ou /...)"
                              className="w-full h-8 px-2.5 rounded-lg bg-surface-2 border border-border text-xs text-ink outline-none focus:border-primary"
                            />
                            <div className="flex items-center justify-end gap-1.5">
                              <button
                                type="button"
                                onClick={() => setEditingSellerHeaderId(null)}
                                className="h-7 px-2.5 rounded-lg border border-border text-[11px] font-semibold text-muted cursor-pointer"
                              >
                                Fechar
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  const cleanAvatar = sellerHeaderAvatar.trim();
                                  if (cleanAvatar && !isSafeMediaUrl(cleanAvatar)) {
                                    toast.error('Use uma URL de foto válida começando com https://, http:// ou /');
                                    return;
                                  }
                                  writeSellerHeaderOverride(
                                    [seller.id, seller.slug],
                                    {
                                      nome_exibicao: sellerHeaderNome.trim() || seller.nome,
                                      titulo_atendimento:
                                        sellerHeaderTitulo.trim() || 'Atendimento Oficial',
                                      avatar_url: cleanAvatar || null,
                                    },
                                    activeEmpresa?.id || activeEmpresa?.slug || null
                                  );
                                  setSellers((prev) =>
                                    prev.map((s) =>
                                      s.id === seller.id
                                        ? {
                                            ...s,
                                            nome_exibicao: sellerHeaderNome.trim() || s.nome,
                                            titulo_atendimento:
                                              sellerHeaderTitulo.trim() || 'Atendimento Oficial',
                                            avatar_url: cleanAvatar || null,
                                          }
                                        : s
                                    )
                                  );
                                  setEditingSellerHeaderId(null);
                                  toast.success(`Cabeçalho de ${seller.nome} salvo!`);
                                }}
                                className="h-7 px-3 rounded-lg bg-primary text-white text-[11px] font-bold cursor-pointer"
                              >
                                Salvar cabeçalho
                              </button>
                            </div>
                          </div>
                        )}

                        <div className="flex items-center gap-1.5">
                          <input
                            type="text"
                            readOnly
                            value={activeUrl}
                            onFocus={(e) => e.currentTarget.select()}
                            className="flex-1 min-w-0 h-8 px-2 rounded-lg bg-surface border border-border text-[11px] font-mono text-muted"
                          />
                          <Button
                            type="button"
                            variant="secondary"
                            size="sm"
                            onClick={() =>
                              void handleCopyLink(copyKey, activeUrl, seller.nome)
                            }
                            leftIcon={
                              isCopied ? (
                                <Check className="w-3.5 h-3.5 text-emerald-500" />
                              ) : (
                                <Copy className="w-3.5 h-3.5" />
                              )
                            }
                            className="h-8 px-2.5 text-xs"
                          >
                            {isCopied ? 'Copiado' : 'Copiar'}
                          </Button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </GemaCard>
          </div>
        </div>
      )}

      {/* TAB 2: ATENDIMENTO IA */}
      {!loading && currentTab === 'ia' && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void persistStoreAndAiConfig('Configurações de Atendimento IA salvas!');
          }}
        >
          <GemaCard padding="sm" className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-border">
              <div className="flex items-center gap-2 min-w-0">
                <div className="w-8 h-8 rounded-xl bg-primary-soft text-primary flex items-center justify-center shrink-0">
                  <Bot className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <h2 className="text-sm font-bold text-ink truncate">
                    Inteligência Artificial (Google Gemini)
                  </h2>
                  <p className="text-[11px] text-muted truncate">
                    Controle o comportamento do vendedor virtual e mensagens iniciais
                  </p>
                </div>
              </div>
              <Badge tone={usarIaGoogle ? 'success' : 'neutral'}>
                {usarIaGoogle ? 'IA Ativa' : 'Fluxo Guiado'}
              </Badge>
            </div>

            {/* Toggle IA */}
            <div className="p-3 rounded-xl border border-border bg-surface-2/70 flex items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="text-xs sm:text-sm font-bold text-ink">
                  Ativar Atendimento com IA Gemini
                </p>
                <p className="text-[11px] text-muted mt-0.5 leading-snug">
                  {usarIaGoogle
                    ? 'Ligado: conversa natural seguindo o roteiro abaixo com estoque e taxas em tempo real.'
                    : 'Desligado: cliente escolhe produto e bairro por botões guiados.'}
                </p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={usarIaGoogle}
                onClick={() => setUsarIaGoogle((prev) => !prev)}
                className={`relative inline-flex h-7 w-12 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ${
                  usarIaGoogle ? 'bg-emerald-500' : 'bg-slate-400 dark:bg-slate-700'
                }`}
              >
                <span
                  className={`pointer-events-none inline-block h-6 w-6 transform rounded-full bg-white shadow-sm transition duration-200 ${
                    usarIaGoogle ? 'translate-x-5' : 'translate-x-0'
                  }`}
                />
              </button>
            </div>

            {/* Server API Key Status + Model Selector */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div className="p-3 rounded-xl border border-border bg-surface-2/60 space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-muted inline-flex items-center gap-1">
                    <KeyRound className="w-3.5 h-3.5 text-primary" />
                    Chave da API Gemini (Servidor)
                  </span>
                  <Badge
                    tone={
                      geminiConfigured === true
                        ? 'success'
                        : geminiConfigured === false
                        ? 'warning'
                        : 'neutral'
                    }
                  >
                    {geminiConfigured === true
                      ? 'Configurada'
                      : geminiConfigured === false
                      ? 'Pendente'
                      : 'Verificando'}
                  </Badge>
                </div>
                <p className="text-[11px] text-muted leading-relaxed">
                  Por segurança, a chave <span className="font-mono text-ink">GEMINI_API_KEY</span> é
                  mantida exclusivamente nas variáveis de ambiente do servidor (<span className="font-mono">/api/gemini/chat</span>).
                </p>
              </div>

              <div className="space-y-1">
                <label className="block text-[11px] font-bold uppercase tracking-wider text-muted">
                  Modelo de IA Preferencial (`modelo_ia`)
                </label>
                <select
                  value={modeloIa}
                  onChange={(e) => setModeloIa(e.target.value)}
                  className="w-full h-10 px-3 rounded-xl bg-surface-2 border border-border text-base sm:text-sm font-semibold text-ink outline-none focus:border-primary"
                >
                  {MODEL_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
                <p className="text-[11px] text-muted">
                  Modelo utilizado nas conversas automáticas de venda.
                </p>
              </div>
            </div>

            {/* Welcome Message */}
            <div className="space-y-1">
              <label className="block text-[11px] font-bold uppercase tracking-wider text-muted">
                Mensagem de Boas-vindas
              </label>
              <textarea
                rows={2}
                value={mensagemBoasVindas}
                onChange={(e) => setMensagemBoasVindas(e.target.value)}
                placeholder="Primeira mensagem exibida ao abrir o link..."
                className="w-full px-3 py-2 rounded-xl bg-surface-2 border border-border text-base sm:text-sm text-ink outline-none focus:border-primary resize-y"
              />
            </div>

            {/* Prompt / Script */}
            <div className="space-y-1">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="block text-[11px] font-bold uppercase tracking-wider text-muted">
                  Roteiro / Prompt de Vendas (`prompt_instrucoes_vendas`)
                </label>
                <button
                  type="button"
                  onClick={() => setPromptInstrucoes(DEFAULT_SALES_PROMPT)}
                  className="inline-flex items-center gap-1 text-[11px] font-semibold text-primary hover:underline cursor-pointer"
                >
                  <RotateCcw className="w-3 h-3" />
                  <span>Restaurar padrão</span>
                </button>
              </div>
              <textarea
                rows={7}
                value={promptInstrucoes}
                onChange={(e) => setPromptInstrucoes(e.target.value)}
                placeholder="Descreva o tom de voz e regras de atendimento..."
                className="w-full px-3 py-2.5 rounded-xl bg-surface-2 border border-border text-base sm:text-sm text-ink leading-relaxed outline-none focus:border-primary resize-y"
              />
            </div>

            <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-2 pt-1">
              <Button
                type="submit"
                variant="gradient"
                size="md"
                loading={savingConfig}
                leftIcon={<Save className="w-4 h-4" />}
              >
                {savingConfig ? 'Salvando...' : 'Salvar Atendimento IA'}
              </Button>
              <Button
                type="button"
                variant="outline"
                size="md"
                onClick={() => {
                  setPreviewSlug('loja');
                  setPreviewOpen(true);
                }}
                leftIcon={<FlaskConical className="w-4 h-4 text-primary" />}
              >
                Testar Chat Agora
              </Button>
            </div>
          </GemaCard>
        </form>
      )}

      {/* TAB 3: MENSAGENS WHATSAPP (5 MODELOS) */}
      {!loading && currentTab === 'whatsapp' && (
        <form onSubmit={handleSaveWhatsappTemplates}>
          <GemaCard padding="sm" className="space-y-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-border">
              <div className="flex items-center gap-2 min-w-0">
                <div className="w-8 h-8 rounded-xl bg-emerald-50 dark:bg-emerald-950/60 text-emerald-600 dark:text-emerald-400 flex items-center justify-center shrink-0">
                  <MessageCircle className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <h2 className="text-sm font-bold text-ink truncate">
                    Modelos de Mensagens WhatsApp
                  </h2>
                  <p className="text-[11px] text-muted truncate">
                    5 templates para cada etapa da aprovação e entrega
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  setMsgAprovado(DEFAULT_WA_TEMPLATES.msg_whatsapp_aprovado);
                  setMsgConfirmacao(DEFAULT_WA_TEMPLATES.msg_whatsapp_confirmacao);
                  setMsgEmRota(DEFAULT_WA_TEMPLATES.msg_whatsapp_em_rota);
                  setMsgProxima(DEFAULT_WA_TEMPLATES.msg_whatsapp_proxima);
                  setMsgEntregue(DEFAULT_WA_TEMPLATES.msg_whatsapp_entregue);
                }}
                className="inline-flex items-center gap-1 text-[11px] font-semibold text-primary hover:underline cursor-pointer"
              >
                <RotateCcw className="w-3 h-3" />
                <span>Restaurar padrões</span>
              </button>
            </div>

            {/* Clickable Variables */}
            <div className="p-2.5 rounded-xl bg-surface-2 border border-border space-y-1.5">
              <span className="block text-[11px] font-bold text-muted uppercase tracking-wide">
                Inserir variável em ({activeFieldLabel}):
              </span>
              <div className="flex flex-wrap gap-1.5">
                {WA_VARIABLES.map((v) => (
                  <button
                    key={v.token}
                    type="button"
                    title={v.desc}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => handleInsertVariable(v.token)}
                    className="h-7 px-2 rounded-lg bg-surface hover:bg-primary-soft border border-border hover:border-primary/40 text-[11px] font-mono font-bold text-primary cursor-pointer transition-colors"
                  >
                    {v.token}
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-3">
              <div>
                <label className="block text-[11px] font-bold uppercase tracking-wide text-amber-700 dark:text-amber-300 mb-1">
                  Mensagem de Pedido Aprovado (Análise → Pendente) (`msg_whatsapp_aprovado`)
                </label>
                <textarea
                  ref={waAprovadoRef}
                  rows={3}
                  value={msgAprovado}
                  onFocus={() => setActiveWaField('aprovado')}
                  onChange={(e) => setMsgAprovado(e.target.value)}
                  className={`w-full px-3 py-2 rounded-xl bg-surface-2 border text-base sm:text-sm text-ink focus:outline-none resize-y ${
                    activeWaField === 'aprovado'
                      ? 'border-primary ring-2 ring-primary/20'
                      : 'border-amber-500/40'
                  }`}
                />
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-bold uppercase tracking-wide text-muted mb-1">
                    1. Confirmação (`msg_whatsapp_confirmacao`)
                  </label>
                  <textarea
                    ref={waConfirmacaoRef}
                    rows={4}
                    value={msgConfirmacao}
                    onFocus={() => setActiveWaField('confirmacao')}
                    onChange={(e) => setMsgConfirmacao(e.target.value)}
                    className={`w-full px-3 py-2 rounded-xl bg-surface-2 border text-base sm:text-sm text-ink focus:outline-none resize-y ${
                      activeWaField === 'confirmacao'
                        ? 'border-primary ring-2 ring-primary/20'
                        : 'border-border'
                    }`}
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-bold uppercase tracking-wide text-muted mb-1">
                    2. Em Rota (`msg_whatsapp_em_rota`)
                  </label>
                  <textarea
                    ref={waEmRotaRef}
                    rows={4}
                    value={msgEmRota}
                    onFocus={() => setActiveWaField('em_rota')}
                    onChange={(e) => setMsgEmRota(e.target.value)}
                    className={`w-full px-3 py-2 rounded-xl bg-surface-2 border text-base sm:text-sm text-ink focus:outline-none resize-y ${
                      activeWaField === 'em_rota'
                        ? 'border-primary ring-2 ring-primary/20'
                        : 'border-border'
                    }`}
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-bold uppercase tracking-wide text-muted mb-1">
                    3. Próxima Entrega (`msg_whatsapp_proxima`)
                  </label>
                  <textarea
                    ref={waProximaRef}
                    rows={4}
                    value={msgProxima}
                    onFocus={() => setActiveWaField('proxima')}
                    onChange={(e) => setMsgProxima(e.target.value)}
                    className={`w-full px-3 py-2 rounded-xl bg-surface-2 border text-base sm:text-sm text-ink focus:outline-none resize-y ${
                      activeWaField === 'proxima'
                        ? 'border-primary ring-2 ring-primary/20'
                        : 'border-border'
                    }`}
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-bold uppercase tracking-wide text-muted mb-1">
                    4. Entregue (`msg_whatsapp_entregue`)
                  </label>
                  <textarea
                    ref={waEntregueRef}
                    rows={4}
                    value={msgEntregue}
                    onFocus={() => setActiveWaField('entregue')}
                    onChange={(e) => setMsgEntregue(e.target.value)}
                    className={`w-full px-3 py-2 rounded-xl bg-surface-2 border text-base sm:text-sm text-ink focus:outline-none resize-y ${
                      activeWaField === 'entregue'
                        ? 'border-primary ring-2 ring-primary/20'
                        : 'border-border'
                    }`}
                  />
                </div>
              </div>
            </div>

            <div className="pt-1 flex items-center justify-end">
              <Button
                type="submit"
                variant="gradient"
                size="md"
                loading={savingWaTemplates}
                leftIcon={
                  savedWaFeedback ? (
                    <Check className="w-4 h-4" />
                  ) : (
                    <Save className="w-4 h-4" />
                  )
                }
                className="w-full sm:w-auto"
              >
                {savingWaTemplates
                  ? 'Salvando...'
                  : savedWaFeedback
                  ? 'Modelos Salvos!'
                  : 'Salvar 5 Modelos de WhatsApp'}
              </Button>
            </div>
          </GemaCard>
        </form>
      )}

      {/* TAB 4: TAXAS DE ENTREGA (CIDADE / BAIRRO) */}
      {!loading && currentTab === 'taxas' && (
        <div className="space-y-3">
          {/* Default Store Delivery Fee */}
          <GemaCard padding="sm" className="space-y-2.5">
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void persistStoreAndAiConfig('Taxa de entrega padrão atualizada!');
              }}
              className="flex flex-col sm:flex-row sm:items-end justify-between gap-2.5"
            >
              <div className="flex-1 min-w-0 space-y-1">
                <label className="block text-[11px] font-bold uppercase tracking-wider text-muted">
                  Taxa de Entrega Padrão (R$)
                </label>
                <p className="text-[11px] text-muted">
                  Salva em <code className="font-mono text-[10px]">configuracao_atendimento_ia.taxa_entrega_padrao</code>. Aplicada automaticamente quando a cidade e o bairro não tiverem regra específica abaixo.
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  inputMode="decimal"
                  value={taxaFallbackInput}
                  onChange={(e) => setTaxaFallbackInput(e.target.value)}
                  placeholder="15,00"
                  className="w-28 h-10 px-3 rounded-xl bg-surface-2 border border-border text-base sm:text-sm font-mono-num text-ink outline-none focus:border-primary"
                />
                <Button
                  type="submit"
                  variant="gradient"
                  size="md"
                  loading={savingConfig}
                  leftIcon={<Save className="w-4 h-4" />}
                  className="h-10"
                >
                  Salvar Padrão
                </Button>
              </div>
            </form>
          </GemaCard>

          {/* City & Neighborhood Fees CRUD */}
          <GemaCard padding="sm" className="space-y-3">
            <div className="flex items-center justify-between gap-2 pb-2 border-b border-border">
              <div className="flex items-center gap-2 min-w-0">
                <div className="w-8 h-8 rounded-xl bg-primary-soft text-primary flex items-center justify-center shrink-0">
                  <MapPin className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <h2 className="text-sm font-bold text-ink truncate">
                    Taxas por Cidade e Bairro
                  </h2>
                  <p className="text-[11px] text-muted">
                    {taxas.length} {taxas.length === 1 ? 'regra cadastrada' : 'regras cadastradas'} • Prioridade: Cidade + Bairro → Cidade → Taxa padrão
                  </p>
                </div>
              </div>
            </div>

            <form onSubmit={handleAddTaxa} className="grid grid-cols-1 sm:grid-cols-12 gap-2">
              <div className="sm:col-span-4 space-y-1">
                <label className="block text-[10px] font-bold uppercase tracking-wide text-muted">
                  Cidade *
                </label>
                <input
                  type="text"
                  list="gema-taxas-common-cities"
                  value={newCidade}
                  onChange={(e) => {
                    setNewCidade(e.target.value);
                    if (taxaFormError) setTaxaFormError(null);
                  }}
                  placeholder="Ex: São José dos Pinhais"
                  className="w-full h-10 px-3 rounded-xl bg-surface-2 border border-border text-base sm:text-sm text-ink outline-none focus:border-primary"
                />
                <datalist id="gema-taxas-common-cities">
                  {COMMON_CITIES.map((city) => (
                    <option key={city} value={city} />
                  ))}
                </datalist>
              </div>
              <div className="sm:col-span-4 space-y-1">
                <label className="block text-[10px] font-bold uppercase tracking-wide text-muted">
                  Bairro (opcional)
                </label>
                <input
                  type="text"
                  value={newBairro}
                  onChange={(e) => {
                    setNewBairro(e.target.value);
                    if (taxaFormError) setTaxaFormError(null);
                  }}
                  placeholder="Vazio = toda a cidade"
                  className="w-full h-10 px-3 rounded-xl bg-surface-2 border border-border text-base sm:text-sm text-ink outline-none focus:border-primary"
                />
              </div>
              <div className="sm:col-span-2 space-y-1">
                <label className="block text-[10px] font-bold uppercase tracking-wide text-muted">
                  Valor (R$) *
                </label>
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  inputMode="decimal"
                  value={newTaxaValor}
                  onChange={(e) => setNewTaxaValor(e.target.value)}
                  placeholder="20,00"
                  className="w-full h-10 px-3 rounded-xl bg-surface-2 border border-border text-base sm:text-sm font-mono-num text-ink outline-none focus:border-primary"
                />
              </div>
              <div className="sm:col-span-2 flex items-end">
                <Button
                  type="submit"
                  variant="primary"
                  loading={savingTaxa}
                  leftIcon={<Plus className="w-4 h-4" />}
                  className="w-full h-10"
                >
                  Adicionar Taxa
                </Button>
              </div>
            </form>

            {taxaFormError && (
              <div className="px-3 py-2 rounded-xl border border-amber-400/50 bg-amber-50 dark:bg-amber-950/35 text-amber-800 dark:text-amber-200 text-xs font-semibold">
                {taxaFormError}
              </div>
            )}

            {taxas.length === 0 ? (
              <div className="p-4 rounded-xl bg-surface-2 border border-dashed border-border text-xs text-muted text-center">
                Nenhuma cidade ou bairro cadastrado ainda. Usando a taxa padrão de{' '}
                <strong className="text-ink">
                  {formatBRL(Number(String(taxaFallbackInput || '15').replace(',', '.')) || 0)}
                </strong>
                .
              </div>
            ) : (
              <div className="divide-y divide-border rounded-xl border border-border overflow-hidden">
                {taxas.map((item) => {
                  const isEditing = editingTaxaId === item.id;
                  const isActive = item.ativo !== false;
                  return (
                    <div
                      key={item.id}
                      className={`px-3 py-2.5 flex items-center justify-between gap-2 ${
                        isActive ? 'bg-surface' : 'bg-surface-2/60 opacity-75'
                      }`}
                    >
                      {isEditing ? (
                        <div className="flex-1 flex flex-wrap items-center gap-2">
                          <input
                            type="text"
                            list="gema-taxas-common-cities"
                            value={editingCidadeNome}
                            onChange={(e) => {
                              setEditingCidadeNome(e.target.value);
                              if (taxaFormError) setTaxaFormError(null);
                            }}
                            placeholder="Cidade *"
                            className="flex-1 min-w-[140px] h-9 px-2.5 rounded-lg bg-surface-2 border border-border text-base sm:text-sm text-ink"
                          />
                          <input
                            type="text"
                            value={editingBairroNome}
                            onChange={(e) => {
                              setEditingBairroNome(e.target.value);
                              if (taxaFormError) setTaxaFormError(null);
                            }}
                            placeholder="Bairro (vazio = toda cidade)"
                            className="flex-1 min-w-[140px] h-9 px-2.5 rounded-lg bg-surface-2 border border-border text-base sm:text-sm text-ink"
                          />
                          <input
                            type="number"
                            min="0"
                            step="0.01"
                            inputMode="decimal"
                            value={editingBairroValor}
                            onChange={(e) => setEditingBairroValor(e.target.value)}
                            placeholder="0,00"
                            className="w-24 h-9 px-2.5 rounded-lg bg-surface-2 border border-border text-base sm:text-sm font-mono-num text-ink"
                          />
                          <label className="inline-flex items-center gap-1.5 text-xs font-semibold text-ink px-2 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={editingTaxaAtivo}
                              onChange={(e) => setEditingTaxaAtivo(e.target.checked)}
                              className="accent-primary"
                            />
                            Ativa
                          </label>
                          <button
                            type="button"
                            onClick={() => void handleSaveEditTaxa(item.id)}
                            disabled={savingTaxa}
                            className="h-8 px-2.5 rounded-lg bg-emerald-600 text-white text-xs font-bold cursor-pointer"
                          >
                            Salvar
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setEditingTaxaId(null);
                              setTaxaFormError(null);
                            }}
                            className="h-8 px-2 rounded-lg bg-surface-2 text-muted text-xs font-semibold cursor-pointer"
                          >
                            Cancelar
                          </button>
                        </div>
                      ) : (
                        <>
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <p className="text-xs sm:text-sm font-bold text-ink truncate">
                                {item.cidade || item.bairro_ou_regiao}
                              </p>
                              {item.cidade && (
                                item.bairro ? (
                                  <span className="text-xs font-medium text-muted truncate">
                                    • {item.bairro}
                                  </span>
                                ) : (
                                  <span className="px-1.5 py-0.5 rounded bg-primary-soft text-primary text-[10px] font-bold">
                                    Toda a cidade
                                  </span>
                                )
                              )}
                              {!isActive && (
                                <span className="px-1.5 py-0.5 rounded bg-surface-2 text-muted text-[10px] font-bold">
                                  Inativa
                                </span>
                              )}
                            </div>
                          </div>
                          <div className="flex items-center gap-1 shrink-0">
                            <span className="text-xs sm:text-sm font-bold font-mono-num text-primary mr-1">
                              {formatBRL(item.valor)}
                            </span>
                            <button
                              type="button"
                              onClick={() => void handleToggleTaxaAtivo(item)}
                              disabled={savingTaxa}
                              className={`h-7 px-2 rounded-lg text-[10px] font-bold border cursor-pointer transition-colors ${
                                isActive
                                  ? 'border-emerald-500/30 text-emerald-700 dark:text-emerald-300 bg-emerald-50/70 dark:bg-emerald-950/30 hover:bg-emerald-100'
                                  : 'border-border text-muted bg-surface-2 hover:text-ink'
                              }`}
                            >
                              {isActive ? 'Ativa' : 'Ativar'}
                            </button>
                            <button
                              type="button"
                              onClick={() => handleStartEditTaxa(item)}
                              aria-label={`Editar ${item.cidade || item.bairro_ou_regiao}`}
                              className="p-1.5 rounded-lg text-muted hover:text-ink hover:bg-surface-2 cursor-pointer"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleDeleteTaxa(item)}
                              disabled={deletingTaxaId === item.id}
                              aria-label={`Excluir ${item.cidade || item.bairro_ou_regiao}`}
                              className="p-1.5 rounded-lg text-muted hover:text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/40 cursor-pointer disabled:opacity-50"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </GemaCard>
        </div>
      )}

      {/* TAB: Aparência, Identidade LojaKi & Abertura Inicial */}
      {currentTab === 'aparencia' && (
        <div className="space-y-3">
          {/* Preferência de abertura inicial por usuário */}
          <StartupPrefsCard currentUser={currentUser} />

          {/* Alteração segura da própria senha */}
          {currentUser && <SelfPasswordCard />}

          {/* Identidade visual do sistema (isolada das empresas clientes) */}
          <SystemBrandingCard />

          {/* Tema Claro / Escuro */}
          <GemaCard padding="sm" className="space-y-3">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-9 h-9 rounded-xl bg-primary-soft text-primary flex items-center justify-center shrink-0">
                  {theme === 'dark' ? (
                    <Moon className="w-4 h-4" />
                  ) : (
                    <Sun className="w-4 h-4" />
                  )}
                </div>
                <div className="min-w-0">
                  <h2 className="text-sm font-bold text-ink">
                    Tema: {theme === 'dark' ? 'Escuro' : 'Claro'}
                  </h2>
                  <p className="text-[11px] text-muted">
                    Alterna o visual do aplicativo entre modo claro e escuro
                  </p>
                </div>
              </div>

              <button
                type="button"
                role="switch"
                aria-checked={theme === 'dark'}
                onClick={() => onToggleTheme?.()}
                className={`relative inline-flex h-7 w-13 shrink-0 items-center rounded-full border transition-colors cursor-pointer ${
                  theme === 'dark'
                    ? 'bg-primary border-primary'
                    : 'bg-surface-2 border-border'
                }`}
              >
                <span
                  className={`inline-block h-5 w-5 rounded-full bg-white shadow-sm transition-transform ${
                    theme === 'dark' ? 'translate-x-7' : 'translate-x-1'
                  }`}
                />
              </button>
            </div>
          </GemaCard>

          {/* Notificações Push neste Aparelho */}
          {onActivateNotifications && (
            <GemaCard padding="sm" className="space-y-3">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex items-start gap-2.5 min-w-0">
                  <div
                    className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
                      notifPermission === 'granted'
                        ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                        : 'bg-primary-soft text-primary'
                    }`}
                  >
                    {notifPermission === 'granted' ? (
                      <BellRing className="w-4 h-4" />
                    ) : (
                      <Bell className="w-4 h-4" />
                    )}
                  </div>
                  <div className="min-w-0 space-y-0.5">
                    <h2 className="text-sm font-bold text-ink">
                      Notificações em Segundo Plano
                    </h2>
                    <p className="text-[11px] text-muted leading-snug">
                      {notifPermission === 'granted'
                        ? 'Permissão ativa neste aparelho. Alertas em tempo real chegam via Supabase Realtime.'
                        : notifPermission === 'denied'
                        ? 'Permissão bloqueada no navegador. Libere nas configurações do aparelho/site.'
                        : iosNeedsInstall
                        ? 'No iPhone/iPad: toque em Compartilhar → "Adicionar à Tela de Início" e abra o app por lá para receber alertas.'
                        : 'Receba avisos de novos pedidos, entregas e cancelamentos em tempo real via Supabase Realtime.'}
                    </p>
                  </div>
                </div>

                <Button
                  type="button"
                  variant={notifPermission === 'granted' ? 'outline' : 'gradient'}
                  size="sm"
                  loading={requestingNotif}
                  onClick={() => onActivateNotifications()}
                  leftIcon={<Bell className="w-3.5 h-3.5" />}
                  className="shrink-0 min-h-[40px]"
                >
                  {notifPermission === 'granted'
                    ? 'Atualizar Push neste Aparelho'
                    : 'Ativar Notificações neste Aparelho'}
                </Button>
              </div>
            </GemaCard>
          )}

          {/* Personalizar Painel Inicial */}
          <GemaCard padding="sm" className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-border">
              <div className="min-w-0">
                <h2 className="text-sm font-bold text-ink">
                  Personalizar Painel Inicial
                </h2>
                <p className="text-[11px] text-muted">
                  Escolha exatamente quais blocos aparecem na tela de Painel
                </p>
              </div>
              <button
                type="button"
                onClick={handleResetDashboardPrefs}
                className="h-8 px-2.5 rounded-lg border border-border bg-surface-2 hover:border-primary/40 text-[11px] font-bold text-muted hover:text-ink inline-flex items-center gap-1.5 cursor-pointer transition-colors"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Restaurar Padrão</span>
              </button>
            </div>

            <div className="divide-y divide-border/70">
              {(
                [
                  {
                    key: 'contadores_hoje',
                    title: 'Contadores rápidos do dia',
                    desc: 'Pendentes, Em Rota, Próxima e Entregues hoje',
                  },
                  {
                    key: 'volumes_entregar',
                    title: 'Volumes e unidades a entregar',
                    desc: 'Total de pedidos e unidades programadas para hoje',
                  },
                  {
                    key: 'lista_pedidos_ativos',
                    title: 'Lista compacta de pedidos ativos',
                    desc: 'Mostra vendedor, cliente, bairro/cidade, quantidade e status',
                  },
                  {
                    key: 'acoes_rapidas',
                    title: 'Ações rápidas',
                    desc: 'Atalhos + Novo Pedido e Ordem de Saída',
                  },
                  {
                    key: 'resumo_financeiro',
                    title: 'Resumo financeiro',
                    desc: 'Cards de Faturamento, Lucro e Projeção do período',
                  },
                  {
                    key: 'ranking_vendedores',
                    title: 'Ranking rápido de vendedores',
                    desc: 'Resumo de entregas e vendas por vendedor no período',
                  },
                  {
                    key: 'fiado_aberto',
                    title: 'Revenda & Saldo Pendente',
                    desc: 'Card de Revenda & Saldo Pendente',
                  },
                ] as Array<{
                  key: keyof DashboardPrefs;
                  title: string;
                  desc: string;
                }>
              ).map((item) => {
                const enabled = dashboardPrefs[item.key];
                return (
                  <div
                    key={item.key}
                    className="py-2.5 flex items-center justify-between gap-3"
                  >
                    <div className="min-w-0 flex-1">
                      <p className="text-xs font-bold text-ink">{item.title}</p>
                      <p className="text-[11px] text-muted">{item.desc}</p>
                    </div>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={enabled}
                      onClick={() => handleToggleDashboardPref(item.key)}
                      className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full border transition-colors cursor-pointer ${
                        enabled
                          ? 'bg-primary border-primary'
                          : 'bg-surface-2 border-border'
                      }`}
                    >
                      <span
                        className={`inline-block h-4 w-4 rounded-full bg-white shadow-sm transition-transform ${
                          enabled ? 'translate-x-6' : 'translate-x-1'
                        }`}
                      />
                    </button>
                  </div>
                );
              })}
            </div>
          </GemaCard>
        </div>
      )}

      {/* TAB: INTEGRAÇÕES E APIS (GOOGLE GEMINI) */}
      {currentTab === 'integracoes' && (
        canAccessIntegracoes ? (
          <IntegrationsSettingsTab currentUser={currentUser} />
        ) : (
          <GemaCard padding="md">
            <div className="text-sm font-bold text-ink">Acesso restrito</div>
            <p className="text-xs text-muted mt-1">
              Apenas administradores autorizados ou usuários com permissão de integrações podem gerenciar chaves de API.
            </p>
          </GemaCard>
        )
      )}

      {/* TAB: EQUIPE E PERMISSÕES (RBAC GRANULAR & AUDITORIA) */}
      {currentTab === 'equipe' && (
        canAccessEquipe ? (
          <TeamPermissionsManager
            currentUser={currentUser}
            onTeamChanged={onConfigChanged}
          />
        ) : (
          <GemaCard padding="md">
            <div className="text-sm font-bold text-ink">Acesso restrito</div>
            <p className="text-xs text-muted mt-1">
              Apenas administradores autorizados ou o superadministrador SaaS podem administrar a equipe e permissões.
            </p>
          </GemaCard>
        )
      )}

      {/* Chat Simulation Modal */}
      <ModalShell
        open={previewOpen}
        onClose={() => setPreviewOpen(false)}
        title="Simulação Interna do Chat de Vendas"
        subtitle={
          linkParamMode === 'pedido'
            ? `Link ativo: /pedido${previewSlug && previewSlug !== 'loja' ? `?v=${previewSlug}&teste=1` : '?teste=1'}`
            : `Link ativo: /?atendimento=${previewSlug}&teste=1`
        }
        icon={<FlaskConical className="w-5 h-5" />}
        headerTone="gradient"
        maxWidth="2xl"
      >
        <PublicChatOrderView
          atendimentoSlug={previewSlug}
          isTestMode={true}
          embedded={true}
          quickOrderOnly={linkParamMode === 'pedido'}
          onClosePreview={() => setPreviewOpen(false)}
        />
      </ModalShell>
    </div>
  );
};
