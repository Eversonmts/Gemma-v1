import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Session } from '@supabase/supabase-js';
import toast, { Toaster } from 'react-hot-toast';
import {
  AlertTriangle,
  ArrowLeftRight,
  ArrowUpCircle,
  BarChart2,
  Bell,
  BellOff,
  Bot,
  Calendar,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  CircleDollarSign,
  ClipboardCheck,
  CreditCard,
  ExternalLink,
  Globe,
  HelpCircle,
  Home,
  KeyRound,
  LogOut,
  MapPin,
  Menu,
  MessageCircle,
  MessageSquare,
  Navigation,
  Package,
  Plus,
  Rocket,
  Settings,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Store,
  Users,
  X,
} from 'lucide-react';
import { useTheme } from './hooks/useTheme';
import { useHideOnScroll } from './hooks/useHideOnScroll';
import { ROUTE_ORDER_STARTED_EVENT, useRouteGps } from './hooks/useRouteGps';
import { GemaLogo } from './components/ui/GemaLogo';
import { useEmpresaAtiva } from './contexts/EmpresaContext';
import {
  isPortalRoute,
  resolveUrlEmpresaHostname,
  resolveUrlEmpresaSlug,
} from './lib/empresaTenant';
import {
  clearDemoPartnerSession,
  DemoPartnerSession,
  getDemoPartnerSession,
  startDemoPartnerSession,
  subscribePortalDemoState,
} from './lib/portalDemoData';
import { isSuperAdminUser } from './lib/permissions';
import { ensureAuthenticatedSession, ensureFreshSession, isSupabaseConfigured, supabase, supabaseConfigError } from './lib/supabase';
import {
  isJwtExpiredError,
  onSessionExpired,
  SESSION_EXPIRED_MESSAGE,
} from './lib/authSession';
import { fetchAuthenticatedTeamProfile } from './lib/authProfile';
import { ChatConversa, normalizeChatConversa } from './lib/liveChatApi';
import {
  buildAdminClosingAlertText,
  fetchFechamentosSemanais,
  marcarFechamentosNotificadosAdmin,
  normalizeFechamentoRow,
} from './lib/fechamentosApi';
import {
  extractLocalISODate,
  formatarDataBR,
  formatBRL,
  isOrderInAnalysisStatus,
  shiftISO,
} from './lib/format';
import {
  getDataFormatadaHeader,
  getHojeServidorISO,
  iniciarSincronizacaoHoraServidor,
  subscribeServerTimeSync,
} from './lib/serverTime';
import {
  getNotificationPermissionState,
  isIosDevice,
  isSoundEnabled,
  isStandalonePwa,
  NotificationPermissionState,
  notificarEventoPedido,
  requestNotificationsAndUnlockAudio,
  toggleSoundEnabled,
  unlockNotificationAudio,
} from './lib/notifications';
import { useBodyScrollLock } from './lib/scrollLock';
import { DashboardView } from './pages/DashboardView';
import { PosView } from './pages/PosView';
import { FinanceSubTab, FinanceView } from './pages/FinanceView';
import { OrdersView } from './pages/OrdersView';
import { HistoryView } from './pages/HistoryView';
import { ProductTabFilter, ProductsView } from './pages/ProductsView';
import { ClientFilterTab, ClientsView } from './pages/ClientsView';
import { EquipeView } from './pages/EquipeView';
import { SellerPerformanceView } from './pages/SellerPerformanceView';
import { SellerEarningsView } from './pages/SellerEarningsView';
import { SettingsTab, SettingsView } from './pages/SettingsView';
import { PublicChatOrderView } from './pages/PublicChatOrderView';
import { PublicStorefrontView } from './pages/PublicStorefrontView';
import { StorefrontAdminView } from './pages/StorefrontAdminView';
import { StorefrontHubView } from './pages/StorefrontHubView';
import { RemarketingCrmView } from './pages/RemarketingCrmView';
import { NeutralHomeView } from './components/NeutralHomeView';
import { CommandInsightsDrawer } from './components/CommandInsightsDrawer';
import {
  fetchTenantSubscriptionInfo,
  HomeCommandResult,
  HomeSubscriptionInfo,
} from './lib/homeOverviewApi';
import { SaasAdminView } from './pages/SaasAdminView';
import { PublicPortalView } from './pages/PublicPortalView';
import { PortalPartnersAdminView } from './pages/PortalPartnersAdminView';
import { DemoPartnerPanelView } from './components/portal/DemoPartnerPanelView';
import { SubscriptionView } from './pages/SubscriptionView';
import { applyGlobalLojakyIdentity, useSystemBranding } from './lib/systemBranding';
import { getUserStartupPrefs, recordUserLastTab } from './lib/userStartupPrefs';
import {
  AccordionMenuKey,
  AccordionNavEntry,
  AccordionNavSection,
  SidebarAccordionNav,
} from './components/SidebarAccordionNav';
import { NewOrderModal } from './components/NewOrderModal';
import { OrderSuccessModal } from './components/OrderSuccessModal';
import { LiveChatDrawer } from './components/LiveChatDrawer';
import { TeamLoginGate } from './components/TeamLoginGate';
import {
  PasswordResetMode,
  PasswordResetView,
} from './components/PasswordResetView';
import { FirstAccessPasswordGate } from './components/FirstAccessPasswordGate';
import { OfflineIndicator, PWAInstallButton } from './components/PWAHelpers';
import {
  extractSupabaseError,
  SupabaseErrorState,
} from './components/SupabaseErrorAlert';
import {
  Cliente,
  ClientType,
  CreatedOrderSummary,
  FechamentoSemanalVendedor,
  OrderStatus,
  Pedido,
  UsuarioEquipe,
} from './types/gema';

type AppTab =
  | 'inicio'
  | 'pdv'
  | 'painel'
  | 'pedidos'
  | 'clientes'
  | 'remarketing'
  | 'produtos'
  | 'financeiro'
  | 'loja_virtual'
  | 'loja_online'
  | 'agente_ia'
  | 'links_vendedores'
  | 'minha_loja'
  | 'equipe'
  | 'vendedores_dashboard'
  | 'configuracoes'
  | 'assinatura'
  | 'saas'
  | 'portal_parceiros'
  | 'historico'
  | 'ganhos';

const LEGACY_AUTH_USER_KEY = 'gema_auth_user_v2';

interface InitialRecoveryUrlInfo {
  hasRecoveryType: boolean;
  hasCodeParam: boolean;
  hasAuthCallbackParam: boolean;
  isRecoveryPath: boolean;
  hasUrlError: boolean;
  urlErrorMessage: string | null;
}

function mapRecoveryUrlError(
  errorCode: string,
  errorDesc: string
): string {
  const codeLower = errorCode.toLowerCase();
  const descLower = errorDesc.toLowerCase();

  if (codeLower.includes('otp_expired') || descLower.includes('expired')) {
    return 'Este link de recuperação expirou. Solicite um novo e-mail abaixo.';
  }
  return 'Este link de recuperação é inválido, expirou ou já foi utilizado. Solicite um novo e-mail abaixo.';
}

function readInitialRecoveryUrlInfo(): InitialRecoveryUrlInfo {
  if (typeof window === 'undefined') {
    return {
      hasRecoveryType: false,
      hasCodeParam: false,
      hasAuthCallbackParam: false,
      isRecoveryPath: false,
      hasUrlError: false,
      urlErrorMessage: null,
    };
  }

  try {
    const searchParams = new URLSearchParams(window.location.search || '');
    const rawHash = (window.location.hash || '').replace(/^#/, '');
    const hashParams = new URLSearchParams(rawHash);

    const urlType = searchParams.get('type') || hashParams.get('type') || '';
    const hasRecoveryType = urlType.toLowerCase() === 'recovery';
    const hasCodeParam = searchParams.has('code');
    const hasHashToken = hashParams.has('access_token');
    const isRecoveryPath = window.location.pathname === '/redefinir-senha';

    const urlError = searchParams.get('error') || hashParams.get('error') || '';
    const urlErrorCode =
      searchParams.get('error_code') || hashParams.get('error_code') || '';
    const urlErrorDesc =
      searchParams.get('error_description') ||
      hashParams.get('error_description') ||
      '';
    const hasUrlError = Boolean(urlError || urlErrorCode);

    return {
      hasRecoveryType,
      hasCodeParam,
      hasAuthCallbackParam: Boolean(
        hasRecoveryType || hasCodeParam || hasHashToken || hasUrlError
      ),
      isRecoveryPath,
      hasUrlError,
      urlErrorMessage: hasUrlError
        ? mapRecoveryUrlError(urlErrorCode || urlError, urlErrorDesc)
        : null,
    };
  } catch {
    return {
      hasRecoveryType: false,
      hasCodeParam: false,
      hasAuthCallbackParam: false,
      isRecoveryPath: false,
      hasUrlError: false,
      urlErrorMessage: null,
    };
  }
}

const INITIAL_RECOVERY_URL_INFO = readInitialRecoveryUrlInfo();

function clearAuthParamsFromAddressBar() {
  if (typeof window === 'undefined') return;
  try {
    if (
      window.location.search ||
      window.location.hash ||
      window.location.pathname === '/redefinir-senha'
    ) {
      window.history.replaceState({}, document.title, '/');
    }
  } catch {
    // ignore history API errors
  }
}

function isPublicAppPath(pathname: string): boolean {
  const normalized = pathname.replace(/\/+$/, '').toLowerCase();
  return (
    normalized === '/portal' ||
    normalized.startsWith('/portal/') ||
    normalized === '/loja' ||
    normalized.startsWith('/loja/') ||
    normalized === '/lojavirtual' ||
    normalized.startsWith('/lojavirtual/') ||
    normalized === '/pedido' ||
    normalized.startsWith('/pedido/') ||
    normalized === '/login' ||
    normalized === '/redefinir-senha'
  );
}

function redirectToLoginUrl() {
  if (typeof window === 'undefined') return;
  try {
    if (!isPublicAppPath(window.location.pathname)) {
      window.history.replaceState({}, '', '/login');
    }
  } catch {
    // ignore history errors
  }
}

function getAllowedTabs(user: UsuarioEquipe): AppTab[] {
  if (isSuperAdminUser(user)) {
    return [
      'inicio',
      'pdv',
      'painel',
      'pedidos',
      'clientes',
      'remarketing',
      'produtos',
      'financeiro',
      'loja_virtual',
      'loja_online',
      'agente_ia',
      'links_vendedores',
      'equipe',
      'vendedores_dashboard',
      'configuracoes',
      'assinatura',
      'saas',
      'portal_parceiros',
      'historico',
    ];
  }

  if (user.perfil === 'entregador') {
    return ['inicio', 'pedidos'];
  }

  if (user.perfil === 'vendedor') {
    return [
      'inicio',
      'pdv',
      'painel',
      'pedidos',
      'clientes',
      'remarketing',
      'produtos',
      'minha_loja',
      'historico',
      'ganhos',
    ];
  }

  const tabs: AppTab[] = ['inicio'];
  if (user.perfil === 'admin' || user.criar_pedidos) tabs.push('pdv');
  if (user.ver_dashboard) tabs.push('painel');
  if (
    user.criar_pedidos ||
    user.editar_pedidos ||
    user.excluir_pedidos ||
    user.mudar_status_entrega
  ) {
    tabs.push('pedidos');
  }
  if (
    user.ver_todos_clientes ||
    user.cadastrar_clientes ||
    user.editar_clientes ||
    user.excluir_clientes ||
    user.gerenciar_fiado_revenda
  ) {
    tabs.push('clientes', 'remarketing');
  }
  if (user.ver_produtos) tabs.push('produtos');
  if (user.ver_financeiro) tabs.push('financeiro');
  if (user.perfil === 'admin') {
    tabs.push(
      'loja_virtual',
      'loja_online',
      'agente_ia',
      'links_vendedores',
      'equipe',
      'vendedores_dashboard',
      'configuracoes',
      'assinatura'
    );
    if (isSuperAdminUser(user)) {
      tabs.push('saas', 'portal_parceiros');
    }
  }
  if (user.ver_historico_geral) tabs.push('historico');
  if (tabs.length <= 1) tabs.push('pedidos');
  return tabs;
}

export default function App() {
  const { theme, toggleTheme } = useTheme();
  const systemBranding = useSystemBranding();
  const {
    empresaId: activeEmpresaId,
    empresa: activeEmpresa,
    modulosAtivos,
    loading: empresaLoading,
    error: empresaError,
    refreshEmpresa,
    switchEmpresaById,
    resetEmpresa,
  } = useEmpresaAtiva();
  const tenantHostname = useMemo(() => resolveUrlEmpresaHostname(), []);
  const isTenantSubdomain = Boolean(tenantHostname);
  const resolvedSubdomainEmpresaRef = useRef<{
    id: string | null;
    nome: string | null;
  }>({ id: null, nome: null });
  resolvedSubdomainEmpresaRef.current = {
    id: isTenantSubdomain ? activeEmpresa?.id || null : null,
    nome: isTenantSubdomain ? activeEmpresa?.nome || null : null,
  };
  const activeEmpresaIdRef = useRef<string | null>(activeEmpresaId || null);
  activeEmpresaIdRef.current = activeEmpresaId || null;
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem('gema_sidebar_collapsed') === '1';
    } catch {
      return false;
    }
  });
  const toggleSidebar = useCallback(() => {
    setSidebarCollapsed((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem('gema_sidebar_collapsed', next ? '1' : '0');
      } catch {
        // ignore storage errors
      }
      return next;
    });
  }, []);

  const [currentUser, setCurrentUser] = useState<UsuarioEquipe | null>(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [authErrorMsg, setAuthErrorMsg] = useState<string | null>(null);
  const [authSuccessMsg, setAuthSuccessMsg] = useState<string | null>(null);
  const [authSupabaseError, setAuthSupabaseError] = useState<SupabaseErrorState | null>(
    null
  );
  const [recoveryMode, setRecoveryMode] = useState<'none' | PasswordResetMode>(() =>
    INITIAL_RECOVERY_URL_INFO.hasUrlError ? 'link_error' : 'none'
  );
  const [recoveryLinkError, setRecoveryLinkError] = useState<string | null>(
    () => INITIAL_RECOVERY_URL_INFO.urlErrorMessage
  );

  const [activeTab, setActiveTab] = useState<AppTab>('inicio');
  const [demoPartnerSession, setDemoPartnerSession] = useState<DemoPartnerSession | null>(
    () => getDemoPartnerSession()
  );

  useEffect(() => {
    return subscribePortalDemoState(() => {
      setDemoPartnerSession(getDemoPartnerSession());
    });
  }, []);
  const startupAppliedForUserRef = useRef<string | null>(null);
  const [clientsSubTab, setClientsSubTab] = useState<ClientType>('final');
  const [refreshTrigger, setRefreshTrigger] = useState(0);

  const [isNewOrderOpen, setIsNewOrderOpen] = useState(false);
  const [preselectedClient, setPreselectedClient] = useState<Cliente | null>(null);
  const [editingOrder, setEditingOrder] = useState<Pedido | null>(null);
  const [createdOrderSummary, setCreatedOrderSummary] =
    useState<CreatedOrderSummary | null>(null);
  const [orderFocus, setOrderFocus] = useState<{ date: string | null; key: number } | null>(null);
  const [orderStatusFocus, setOrderStatusFocus] = useState<{
    status: OrderStatus;
    dateMode?: 'hoje' | 'todos' | null;
    key: number;
  } | null>(null);
  const [activeOrderSubHint, setActiveOrderSubHint] = useState<'analise' | 'hoje' | 'todos'>('todos');
  const [analysisOrdersCount, setAnalysisOrdersCount] = useState(0);
  const [settingsTabState, setSettingsTabState] = useState<{ tab: SettingsTab; key: number }>({
    tab: 'loja',
    key: 0,
  });
  const [isLiveChatOpen, setIsLiveChatOpen] = useState(false);
  const [chatBadgeCount, setChatBadgeCount] = useState(0);
  const [hasUrgentChatCall, setHasUrgentChatCall] = useState(false);
  const [financeFocusTab, setFinanceFocusTab] = useState<{
    tab: FinanceSubTab;
    key: number;
    sellerId?: string | null;
  } | null>(null);
  const [activeFinanceSubHint, setActiveFinanceSubHint] = useState<FinanceSubTab>('extrato');
  const [clientsFilterRequest, setClientsFilterRequest] = useState<{
    tab: ClientFilterTab;
    key: number;
  } | null>(null);
  const [clientCreateRequest, setClientCreateRequest] = useState(0);
  const [productsTabRequest, setProductsTabRequest] = useState<{
    tab: ProductTabFilter;
    key: number;
  } | null>(null);
  const [activeProductSubHint, setActiveProductSubHint] = useState<ProductTabFilter>('todos');
  const [productCreateRequest, setProductCreateRequest] = useState(0);
  const [adminClosingAlerts, setAdminClosingAlerts] = useState<
    FechamentoSemanalVendedor[]
  >([]);
  const [isClosingAlertsOpen, setIsClosingAlertsOpen] = useState(false);
  const closingAlertsMenuRef = useRef<HTMLDivElement | null>(null);

  const [globalOrderDateFilter, setGlobalOrderDateFilter] = useState<string | null>(null);
  const [isHeaderDatePopoverOpen, setIsHeaderDatePopoverOpen] = useState(false);
  const headerDatePopoverRef = useRef<HTMLDivElement | null>(null);
  const [isMobileDrawerOpen, setIsMobileDrawerOpen] = useState(false);
  const [isCommandDrawerOpen, setIsCommandDrawerOpen] = useState(false);
  const [isCompanyPopoverOpen, setIsCompanyPopoverOpen] = useState(false);
  const [isUserPopoverOpen, setIsUserPopoverOpen] = useState(false);
  const [isHelpPopoverOpen, setIsHelpPopoverOpen] = useState(false);
  const [topAlertDismissed, setTopAlertDismissed] = useState(false);
  const [trialBannerDismissed, setTrialBannerDismissed] = useState(false);
  const [subscriptionInfo, setSubscriptionInfo] = useState<HomeSubscriptionInfo>({
    isInTrial: false,
    daysRemaining: null,
    statusAssinatura: null,
    statusFinanceiro: null,
  });
  const companyPopoverRef = useRef<HTMLDivElement | null>(null);
  const userPopoverRef = useRef<HTMLDivElement | null>(null);
  const helpPopoverRef = useRef<HTMLDivElement | null>(null);
  const [openAccordion, setOpenAccordion] = useState<AccordionMenuKey | null>(null);
  const handleToggleAccordion = useCallback((key: AccordionMenuKey) => {
    setOpenAccordion((prev) => (prev === key ? null : key));
  }, []);
  const handleClientCreateHandled = useCallback(() => setClientCreateRequest(0), []);
  const handleProductCreateHandled = useCallback(() => setProductCreateRequest(0), []);
  const [performanceFocusSellerId, setPerformanceFocusSellerId] = useState<string | null>(null);
  const [serverTimeTick, setServerTimeTick] = useState(0);
  const [inRouteOrderIds, setInRouteOrderIds] = useState<string[]>([]);
  const [inRouteOrdersCount, setInRouteOrdersCount] = useState(0);
  const [showGpsPromptBanner, setShowGpsPromptBanner] = useState(false);
  const [gpsPromptOrderName, setGpsPromptOrderName] = useState<string | null>(null);
  const [gpsPromptOrderId, setGpsPromptOrderId] = useState<string | null>(null);
  const hadInRouteOrdersRef = useRef(false);

  const canOperateGps =
    currentUser?.perfil === 'admin' || currentUser?.perfil === 'entregador';
  const routeGps = useRouteGps({
    enabled: canOperateGps,
    userId: currentUser?.id || null,
    activePedidoIds: inRouteOrderIds,
    restrictToDriver: currentUser?.perfil === 'entregador',
  });

  useBodyScrollLock(isClosingAlertsOpen || isHeaderDatePopoverOpen || isMobileDrawerOpen);

  const [contentScrollEl, setContentScrollEl] = useState<HTMLDivElement | null>(null);
  const isAnyOverlayOpen =
    isClosingAlertsOpen ||
    isHeaderDatePopoverOpen ||
    isMobileDrawerOpen ||
    isCommandDrawerOpen ||
    isNewOrderOpen ||
    Boolean(createdOrderSummary) ||
    isLiveChatOpen;
  const isBottomNavHidden = useHideOnScroll({
    threshold: 10,
    topOffset: 64,
    bottomOffset: 24,
    disabled: isAnyOverlayOpen,
    scrollContainer: contentScrollEl,
    resetKey: activeTab,
  });

  const [notifPermission, setNotifPermission] = useState<NotificationPermissionState>(() =>
    getNotificationPermissionState()
  );
  const [soundEnabled, setSoundEnabledState] = useState<boolean>(() => isSoundEnabled());
  const [requestingNotif, setRequestingNotif] = useState(false);

  const mountedRef = useRef(true);
  const isPasswordRecoveryRef = useRef(
    INITIAL_RECOVERY_URL_INFO.hasRecoveryType || INITIAL_RECOVERY_URL_INFO.hasUrlError
  );
  const inFlightSyncRef = useRef<{
    token: string;
    promise: Promise<UsuarioEquipe | null>;
  } | null>(null);
  const knownOrdersMapRef = useRef<
    Map<string, { status?: string; entregador_id?: string | null }>
  >(new Map());
  const knownChatsMapRef = useRef<
    Map<string, { status: string; nao_lidas_admin: number }>
  >(new Map());
  const activeDrawerConvIdRef = useRef<string | null>(null);
  const recentNotifKeysRef = useRef<Map<string, number>>(new Map());

  const triggerRefresh = useCallback(() => setRefreshTrigger((n) => n + 1), []);
  const triggerRefreshRef = useRef(triggerRefresh);
  triggerRefreshRef.current = triggerRefresh;

  const recomputeChatBadge = useCallback(() => {
    let count = 0;
    let urgent = false;
    for (const item of knownChatsMapRef.current.values()) {
      if (item.status === 'aguardando_humano' || item.nao_lidas_admin > 0) {
        count += 1;
      }
      if (item.status === 'aguardando_humano') {
        urgent = true;
      }
    }
    setChatBadgeCount(count);
    setHasUrgentChatCall(urgent);
  }, []);

  const handleDrawerConversationsSync = useCallback((list: ChatConversa[]) => {
    const nextMap = new Map<string, { status: string; nao_lidas_admin: number }>();
    for (const c of list) {
      if (c.status !== 'finalizada') {
        nextMap.set(c.id, {
          status: c.status,
          nao_lidas_admin: c.nao_lidas_admin,
        });
      }
    }
    knownChatsMapRef.current = nextMap;
    recomputeChatBadge();
  }, [recomputeChatBadge]);

  const clearModalsAndSessionUser = useCallback(() => {
    setCurrentUser(null);
    setIsLiveChatOpen(false);
    setChatBadgeCount(0);
    setHasUrgentChatCall(false);
    setAdminClosingAlerts([]);
    setIsClosingAlertsOpen(false);
    knownChatsMapRef.current.clear();
    setIsNewOrderOpen(false);
    setEditingOrder(null);
    setPreselectedClient(null);
    setCreatedOrderSummary(null);
  }, []);

  const fetchAndValidateSessionProfile = useCallback(
    async (session: Session | null): Promise<UsuarioEquipe | null> => {
      const authUserId = session?.user?.id;
      const role = String(session?.user?.role || '').toLowerCase();
      if (!authUserId || !session?.access_token || (role && role !== 'authenticated')) {
        if (mountedRef.current) {
          clearModalsAndSessionUser();
          redirectToLoginUrl();
        }
        return null;
      }

      const fresh = await ensureFreshSession({ notifyOnExpire: false });
      if (!fresh.ok || !fresh.session?.access_token || !fresh.session?.user?.id) {
        await supabase.auth.signOut().catch(() => {});
        if (!mountedRef.current) return null;
        clearModalsAndSessionUser();
        setAuthErrorMsg(SESSION_EXPIRED_MESSAGE);
        setAuthSupabaseError(null);
        redirectToLoginUrl();
        return null;
      }

      try {
        const result = await fetchAuthenticatedTeamProfile();
        if (!mountedRef.current) return null;

        if (!result.ok || !result.profile) {
          const isExpired =
            result.reason === 'session_expired' || isJwtExpiredError(result.error);
          await supabase.auth.signOut().catch(() => {});
          if (!mountedRef.current) return null;
          clearModalsAndSessionUser();
          const msg = isExpired
            ? SESSION_EXPIRED_MESSAGE
            : result.message ||
              'Não foi possível validar seu perfil interno na equipe. Acesso bloqueado.';
          setAuthErrorMsg(msg);
          setAuthSupabaseError(
            result.error ? extractSupabaseError(result.error, msg) : null
          );
          redirectToLoginUrl();
          return null;
        }

        const subdomainEmpresa = resolvedSubdomainEmpresaRef.current;
        if (
          isTenantSubdomain &&
          subdomainEmpresa.id &&
          !isSuperAdminUser(result.profile) &&
          result.profile.empresa_id !== subdomainEmpresa.id
        ) {
          await supabase.auth.signOut().catch(() => {});
          if (!mountedRef.current) return null;
          clearModalsAndSessionUser();
          setAuthErrorMsg(
            `Esta conta não pertence à empresa "${subdomainEmpresa.nome || 'selecionada'}". Acesse pelo endereço da sua própria loja.`
          );
          redirectToLoginUrl();
          return null;
        }

        setAuthErrorMsg(null);
        setAuthSupabaseError(null);
        setCurrentUser(result.profile);
        if (!isTenantSubdomain && result.profile.empresa_id) {
          if (!isSuperAdminUser(result.profile)) {
            void switchEmpresaById(result.profile.empresa_id);
          } else if (!activeEmpresaIdRef.current) {
            void switchEmpresaById(result.profile.empresa_id);
          }
        }
        return result.profile;
      } catch (err: any) {
        const isExpired = isJwtExpiredError(err);
        await supabase.auth.signOut().catch(() => {});
        if (!mountedRef.current) return null;
        clearModalsAndSessionUser();
        const rawErrMsg = err?.message ? String(err.message) : String(err || '');
        const msg = isExpired
          ? SESSION_EXPIRED_MESSAGE
          : `Login autenticado, mas falha ao carregar perfil na equipe: ${rawErrMsg}`;
        setAuthErrorMsg(msg);
        setAuthSupabaseError(extractSupabaseError(err, msg));
        redirectToLoginUrl();
        return null;
      }
    },
    [clearModalsAndSessionUser, switchEmpresaById, isTenantSubdomain]
  );

  const syncSessionProfile = useCallback(
    (session: Session | null): Promise<UsuarioEquipe | null> => {
      const token = session?.access_token || '';
      if (token && inFlightSyncRef.current?.token === token) {
        return inFlightSyncRef.current.promise;
      }
      const promise = fetchAndValidateSessionProfile(session).finally(() => {
        if (inFlightSyncRef.current?.promise === promise) {
          inFlightSyncRef.current = null;
        }
      });
      if (token) {
        inFlightSyncRef.current = { token, promise };
      }
      return promise;
    },
    [fetchAndValidateSessionProfile]
  );

  // Restore native Supabase Auth session on mount and subscribe to auth state changes
  useEffect(() => {
    mountedRef.current = true;

    try {
      window.localStorage.removeItem(LEGACY_AUTH_USER_KEY);
    } catch {
      // ignore storage access issues
    }

    if (!isSupabaseConfigured) {
      setAuthSupabaseError(
        supabaseConfigError ? { message: supabaseConfigError } : null
      );
      setAuthLoading(false);
      return () => {
        mountedRef.current = false;
      };
    }

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((event, session) => {
      if (!mountedRef.current) return;
      if (event === 'INITIAL_SESSION') return;

      if (event === 'PASSWORD_RECOVERY') {
        if (!session?.access_token) {
          isPasswordRecoveryRef.current = false;
          clearModalsAndSessionUser();
          setRecoveryMode('none');
          setRecoveryLinkError(null);
          setAuthErrorMsg(null);
          setAuthSupabaseError(null);
          setAuthLoading(false);
          clearAuthParamsFromAddressBar();
          return;
        }
        isPasswordRecoveryRef.current = true;
        clearModalsAndSessionUser();
        setAuthErrorMsg(null);
        setAuthSuccessMsg(null);
        setAuthSupabaseError(null);
        setRecoveryLinkError(null);
        setRecoveryMode('form');
        setAuthLoading(false);
        clearAuthParamsFromAddressBar();
        return;
      }

      if (event === 'SIGNED_OUT') {
        clearModalsAndSessionUser();
        return;
      }

      if (isPasswordRecoveryRef.current) {
        return;
      }

      if (
        event === 'SIGNED_IN' ||
        event === 'TOKEN_REFRESHED' ||
        event === 'USER_UPDATED'
      ) {
        void syncSessionProfile(session);
      }
    });

    const restoreSession = async () => {
      try {
        const { data, error } = await supabase.auth.getSession();
        if (!mountedRef.current) return;

        if (INITIAL_RECOVERY_URL_INFO.hasUrlError) {
          isPasswordRecoveryRef.current = true;
          clearModalsAndSessionUser();
          setRecoveryLinkError(INITIAL_RECOVERY_URL_INFO.urlErrorMessage);
          setRecoveryMode('link_error');
          return;
        }

        if (isPasswordRecoveryRef.current) {
          if (data.session) {
            clearModalsAndSessionUser();
            setRecoveryLinkError(null);
            setRecoveryMode('form');
          } else {
            clearModalsAndSessionUser();
            setRecoveryLinkError(
              'Este link de recuperação expirou, é inválido ou já foi utilizado. Solicite um novo e-mail abaixo.'
            );
            setRecoveryMode('link_error');
          }
          return;
        }

        if (error) {
          if (INITIAL_RECOVERY_URL_INFO.hasCodeParam || INITIAL_RECOVERY_URL_INFO.isRecoveryPath) {
            isPasswordRecoveryRef.current = true;
            clearModalsAndSessionUser();
            setRecoveryLinkError(
              'Este link de recuperação expirou, é inválido ou já foi utilizado. Solicite um novo e-mail abaixo.'
            );
            setRecoveryMode('link_error');
          } else {
            clearModalsAndSessionUser();
            setAuthSupabaseError(
              extractSupabaseError(error, 'Erro ao restaurar sessão')
            );
          }
        } else if (data.session) {
          const validSession = await ensureAuthenticatedSession({
            notifyOnExpire: false,
          });
          if (!validSession) {
            await supabase.auth.signOut().catch(() => {});
            if (!mountedRef.current) return;
            clearModalsAndSessionUser();
            setAuthErrorMsg(SESSION_EXPIRED_MESSAGE);
            redirectToLoginUrl();
          } else {
            await syncSessionProfile(validSession);
          }
        } else if (
          INITIAL_RECOVERY_URL_INFO.hasCodeParam ||
          INITIAL_RECOVERY_URL_INFO.isRecoveryPath
        ) {
          isPasswordRecoveryRef.current = true;
          clearModalsAndSessionUser();
          setRecoveryLinkError(
            'Este link de recuperação expirou, é inválido ou já foi utilizado. Solicite um novo e-mail abaixo.'
          );
          setRecoveryMode('link_error');
        } else {
          clearModalsAndSessionUser();
          redirectToLoginUrl();
        }
      } catch (err: any) {
        if (!mountedRef.current) return;
        clearModalsAndSessionUser();
        if (
          INITIAL_RECOVERY_URL_INFO.hasAuthCallbackParam ||
          INITIAL_RECOVERY_URL_INFO.isRecoveryPath
        ) {
          isPasswordRecoveryRef.current = true;
          setRecoveryLinkError(
            'Não foi possível validar este link de recuperação. Solicite um novo e-mail abaixo.'
          );
          setRecoveryMode('link_error');
        } else {
          setAuthSupabaseError(
            extractSupabaseError(err, 'Erro ao verificar sessão ativa')
          );
        }
      } finally {
        if (
          INITIAL_RECOVERY_URL_INFO.hasAuthCallbackParam ||
          INITIAL_RECOVERY_URL_INFO.isRecoveryPath
        ) {
          clearAuthParamsFromAddressBar();
        }
        if (mountedRef.current) {
          setAuthLoading(false);
        }
      }
    };

    restoreSession();

    return () => {
      mountedRef.current = false;
      subscription.unsubscribe();
    };
  }, [clearModalsAndSessionUser, syncSessionProfile]);

  // Refresh latest internal profile & permissions when data changes
  useEffect(() => {
    if (!currentUser?.auth_user_id || refreshTrigger === 0) return;
    let active = true;
    const refreshInternalProfile = async () => {
      try {
        const sessionCheck = await ensureFreshSession({ notifyOnExpire: true });
        if (!active) return;
        if (!sessionCheck.ok || !sessionCheck.session?.user?.id) {
          return;
        }
        const result = await fetchAuthenticatedTeamProfile();
        if (!active) return;
        if (result.ok && result.profile) {
          setCurrentUser(result.profile);
        } else if (result.reason === 'session_expired') {
          await supabase.auth.signOut().catch(() => {});
          if (!active) return;
          clearModalsAndSessionUser();
          setAuthErrorMsg(SESSION_EXPIRED_MESSAGE);
        } else if (result.reason === 'not_linked' || result.reason === 'inactive') {
          await supabase.auth.signOut().catch(() => {});
          if (!active) return;
          clearModalsAndSessionUser();
          setAuthErrorMsg(result.message || 'Acesso bloqueado.');
        }
      } catch {
        // ignore transient errors during background refresh
      }
    };
    refreshInternalProfile();
    return () => {
      active = false;
    };
  }, [
    refreshTrigger,
    currentUser?.auth_user_id,
    clearModalsAndSessionUser,
  ]);

  // Listen for centralized session expiry events from PostgREST/API calls
  useEffect(() => {
    const unsubscribe = onSessionExpired((message) => {
      if (!mountedRef.current) return;
      void supabase.auth.signOut().catch(() => {});
      clearModalsAndSessionUser();
      const friendlyMsg = message || SESSION_EXPIRED_MESSAGE;
      setAuthErrorMsg(friendlyMsg);
      setAuthSupabaseError(null);
      toast.error(friendlyMsg, { id: 'gema-session-expired' });
      if (typeof window !== 'undefined') {
        const currentPath = window.location.pathname.replace(/\/+$/, '').toLowerCase();
        if (currentPath !== '/login') {
          try {
            window.history.replaceState({}, '', '/login');
          } catch {
            // ignora erro de history
          }
        }
      }
    });
    return unsubscribe;
  }, [clearModalsAndSessionUser]);

  // Ao voltar para a aba em segundo plano, verifica/renova o JWT antes de recarregar dados
  useEffect(() => {
    if (!currentUser?.auth_user_id || !isSupabaseConfigured) return;
    let lastCheckAt = 0;
    const handleVisibilityOrFocus = async () => {
      if (document.visibilityState === 'hidden') return;
      const now = Date.now();
      if (now - lastCheckAt < 5000) return;
      lastCheckAt = now;

      try {
        const { data } = await supabase.auth.getSession();
        const session = data?.session ?? null;
        if (!session) {
          const refreshed = await ensureFreshSession({
            forceRefresh: true,
            notifyOnExpire: true,
          });
          if (refreshed.ok) triggerRefreshRef.current();
          return;
        }
        const expiresAt = session.expires_at ?? null;
        const secondsLeft =
          expiresAt !== null ? expiresAt - Math.floor(Date.now() / 1000) : 9999;
        if (secondsLeft <= 120) {
          const refreshed = await ensureFreshSession({
            forceRefresh: true,
            notifyOnExpire: true,
          });
          if (refreshed.ok) triggerRefreshRef.current();
        }
      } catch {
        // Ignora erro transitório; interceptor refará refresh se necessário
      }
    };
    document.addEventListener('visibilitychange', handleVisibilityOrFocus);
    window.addEventListener('focus', handleVisibilityOrFocus);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityOrFocus);
      window.removeEventListener('focus', handleVisibilityOrFocus);
    };
  }, [currentUser?.auth_user_id]);

  const handleLogout = async () => {
    routeGps.stop({ silent: true });
    setShowGpsPromptBanner(false);
    hadInRouteOrdersRef.current = false;
    setAuthErrorMsg(null);
    setAuthSupabaseError(null);
    try {
      await supabase.auth.signOut();
    } catch {
      // always clear local session state even if network signOut fails
    }
    clearModalsAndSessionUser();
    resetEmpresa();
    redirectToLoginUrl();
  };

  // Sync browser notification permission & unlock audio on first user gesture
  useEffect(() => {
    const syncPermission = () => {
      setNotifPermission(getNotificationPermissionState());
      setSoundEnabledState(isSoundEnabled());
    };
    const handleFirstInteraction = () => {
      void unlockNotificationAudio();
      window.removeEventListener('pointerdown', handleFirstInteraction);
      window.removeEventListener('keydown', handleFirstInteraction);
    };

    window.addEventListener('focus', syncPermission);
    document.addEventListener('visibilitychange', syncPermission);
    window.addEventListener('pointerdown', handleFirstInteraction, { passive: true });
    window.addEventListener('keydown', handleFirstInteraction, { passive: true });

    return () => {
      window.removeEventListener('focus', syncPermission);
      document.removeEventListener('visibilitychange', syncPermission);
      window.removeEventListener('pointerdown', handleFirstInteraction);
      window.removeEventListener('keydown', handleFirstInteraction);
    };
  }, []);

  const handleActivateNotifications = useCallback(async () => {
    if (requestingNotif) return;
    setRequestingNotif(true);
    try {
      // No iOS Safari PWA, dispara Notification.requestPermission() diretamente no clique
      const nextPerm = await requestNotificationsAndUnlockAudio();
      setNotifPermission(nextPerm);
      setSoundEnabledState(isSoundEnabled());
      if (nextPerm === 'granted') {
        toast.success('Notificações ativadas neste aparelho via Supabase Realtime!', {
          id: 'gema-notif-registered',
        });
      } else if (isIosDevice() && !isStandalonePwa() && nextPerm === 'unsupported') {
        toast(
          'No iPhone/iPad, toque em Compartilhar → "Adicionar à Tela de Início" e abra por lá para ativar notificações.',
          { id: 'gema-ios-pwa-hint', duration: 6000 }
        );
      }
    } finally {
      setRequestingNotif(false);
    }
  }, [requestingNotif]);

  const handleToggleSound = useCallback(async () => {
    await unlockNotificationAudio();
    const nextSound = toggleSoundEnabled();
    setSoundEnabledState(nextSound);
    toast(nextSound ? '🔔 Som dos alertas ativado' : '🔕 Som dos alertas silenciado', {
      id: 'gema-sound-toggle',
    });
  }, []);

  // Supabase Realtime listener for live order updates and role-based push/sound alerts
  useEffect(() => {
    if (!isSupabaseConfigured || !currentUser?.id) {
      knownOrdersMapRef.current.clear();
      return;
    }

    let active = true;
    const userId = currentUser.id;
    const profile = currentUser.perfil;

    const shouldNotifyOnce = (key: string): boolean => {
      const now = Date.now();
      for (const [k, ts] of recentNotifKeysRef.current.entries()) {
        if (now - ts > 10000) recentNotifKeysRef.current.delete(k);
      }
      const prev = recentNotifKeysRef.current.get(key);
      if (prev && now - prev < 4000) return false;
      recentNotifKeysRef.current.set(key, now);
      return true;
    };

    const resolveDriverAddress = async (
      order: Partial<Pedido> & {
        cliente_endereco?: string | null;
        cliente_numero?: string | null;
        cliente_bairro?: string | null;
        cliente_cidade?: string | null;
      }
    ): Promise<string> => {
      const inlineStreet = order.cliente_endereco?.trim();
      const inlineParts = [
        [inlineStreet, order.cliente_numero?.trim()].filter(Boolean).join(', '),
        order.cliente_bairro?.trim(),
        order.cliente_cidade?.trim(),
      ]
        .filter(Boolean)
        .join(', ');
      if (inlineParts) return inlineParts;
      if (!order.cliente_id) return 'Endereço disponível no aplicativo';
      try {
        const { data } = await supabase
          .from('clientes')
          .select('endereco, numero, bairro, cidade')
          .eq('id', order.cliente_id)
          .limit(1)
          .maybeSingle();
        const street = [data?.endereco?.trim(), data?.numero?.trim()]
          .filter(Boolean)
          .join(', ');
        const combined = [street, data?.bairro?.trim(), data?.cidade?.trim()]
          .filter(Boolean)
          .join(', ');
        return combined || 'Endereço disponível no aplicativo';
      } catch {
        return 'Endereço disponível no aplicativo';
      }
    };

    const resolveSellerName = async (order: Partial<Pedido>): Promise<string> => {
      if (order.vendedor_nome?.trim()) return order.vendedor_nome.trim();
      if (!order.vendedor_id) return 'Um vendedor';
      try {
        const { data } = await supabase
          .from('usuarios_equipe')
          .select('nome')
          .eq('id', order.vendedor_id)
          .limit(1)
          .maybeSingle();
        return data?.nome?.trim() || 'Um vendedor';
      } catch {
        return 'Um vendedor';
      }
    };

    const seedKnownOrders = async () => {
      if (!activeEmpresaId) return;
      try {
        const { data, error } = await supabase
          .from('pedidos')
          .select('id, status, entregador_id')
          .eq('empresa_id', activeEmpresaId)
          .order('created_at', { ascending: false })
          .limit(500);
        if (error) {
          console.error('[Realtime] Erro ao carregar pedidos iniciais da empresa:', error);
          return;
        }
        if (!active || !data) return;
        for (const row of data as Array<{
          id: string;
          status: string;
          entregador_id: string | null;
        }>) {
          knownOrdersMapRef.current.set(row.id, {
            status: row.status,
            entregador_id: row.entregador_id ?? null,
          });
        }
      } catch (err) {
        console.error('[Realtime] Falha inesperada ao carregar pedidos iniciais:', err);
      }
    };

    void seedKnownOrders();

    const channel = supabase
      .channel('pedidos-realtime')
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'pedidos' },
        async (payload) => {
          if (!active) return;
          const newOrder = (payload.new || {}) as Partial<Pedido> & {
            id?: string;
            cliente_endereco?: string | null;
          };
          if (!newOrder.id) return;

          knownOrdersMapRef.current.set(newOrder.id, {
            status: newOrder.status,
            entregador_id: newOrder.entregador_id ?? null,
          });

          triggerRefreshRef.current();

          const clienteNome = newOrder.cliente_nome || 'Cliente';

          if (profile === 'admin') {
            if (
              newOrder.vendedor_id !== userId &&
              shouldNotifyOnce(`insert-admin-${newOrder.id}`)
            ) {
              const vendedorNome = await resolveSellerName(newOrder);
              if (!active) return;
              const valorFormatado = formatBRL(Number(newOrder.valor_total) || 0);
              const isAnalise = isOrderInAnalysisStatus(newOrder.status);
              await notificarEventoPedido({
                titulo: isAnalise
                  ? '🧐 Pedido da Loja em Análise!'
                  : '🛍️ Novo Pedido Recebido!',
                mensagem: isAnalise
                  ? `${clienteNome} enviou um pedido (${valorFormatado}) aguardando aprovação.`
                  : `${vendedorNome} lançou um pedido para ${clienteNome} (${valorFormatado}).`,
                tag: isAnalise
                  ? `pedido-analise-${newOrder.id}`
                  : `pedido-novo-${newOrder.id}`,
                tone: isAnalise ? 'warning' : 'info',
              });
            }
          } else if (profile === 'entregador') {
            if (
              newOrder.entregador_id === userId &&
              shouldNotifyOnce(`insert-driver-${newOrder.id}`)
            ) {
              const endereco = await resolveDriverAddress(newOrder);
              if (!active) return;
              await notificarEventoPedido({
                titulo: '📦 Nova Entrega Atribuída!',
                mensagem: `Entrega para ${clienteNome} — ${endereco}.`,
                tag: `entrega-atribuida-${newOrder.id}`,
                tone: 'info',
              });
            }
          }
        }
      )
      .on(
        'postgres_changes',
        { event: 'UPDATE', schema: 'public', table: 'pedidos' },
        async (payload) => {
          if (!active) return;
          const newOrder = (payload.new || {}) as Partial<Pedido> & {
            id?: string;
            cliente_endereco?: string | null;
          };
          const oldOrder = (payload.old || {}) as Partial<Pedido>;
          if (!newOrder.id) return;

          const cached = knownOrdersMapRef.current.get(newOrder.id);
          const prevStatus = oldOrder.status ?? cached?.status;
          const prevEntregadorId =
            oldOrder.entregador_id !== undefined
              ? oldOrder.entregador_id
              : cached?.entregador_id;

          knownOrdersMapRef.current.set(newOrder.id, {
            status: newOrder.status,
            entregador_id: newOrder.entregador_id ?? null,
          });

          triggerRefreshRef.current();

          const clienteNome = newOrder.cliente_nome || 'Cliente';

          if (profile === 'admin') {
            if (
              newOrder.status === 'entregue' &&
              prevStatus !== 'entregue' &&
              shouldNotifyOnce(`upd-admin-entregue-${newOrder.id}`)
            ) {
              await notificarEventoPedido({
                titulo: '✅ Pedido Entregue!',
                mensagem: `A entrega de ${clienteNome} foi concluída!`,
                tag: `pedido-entregue-${newOrder.id}`,
                tone: 'success',
              });
            } else if (
              newOrder.status === 'cancelado' &&
              prevStatus !== 'cancelado' &&
              shouldNotifyOnce(`upd-admin-cancelado-${newOrder.id}`)
            ) {
              const canceladoPor =
                (newOrder as { cancelado_por?: string | null }).cancelado_por ||
                'Usuário';
              const motivo =
                (newOrder as { motivo_cancelamento?: string | null })
                  .motivo_cancelamento || 'Não informado';
              const shortId = newOrder.id.slice(0, 6).toUpperCase();
              await notificarEventoPedido({
                titulo: '⚠️ Pedido Cancelado',
                mensagem: `Pedido #${shortId} cancelado por ${canceladoPor} — Motivo: ${motivo}`,
                tag: `pedido-cancelado-admin-${newOrder.id}`,
                tone: 'warning',
              });
            }
          } else if (profile === 'vendedor') {
            if (newOrder.vendedor_id !== userId) return;

            if (
              (prevStatus === 'pendente' || !prevStatus) &&
              newOrder.status === 'em_rota' &&
              shouldNotifyOnce(`upd-seller-rota-${newOrder.id}`)
            ) {
              await notificarEventoPedido({
                titulo: '🚚 Pedido Saiu para Entrega!',
                mensagem: `O pedido de ${clienteNome} já está em rota de entrega.`,
                tag: `pedido-rota-${newOrder.id}`,
                tone: 'info',
              });
            } else if (
              prevStatus !== 'entregue' &&
              newOrder.status === 'entregue' &&
              shouldNotifyOnce(`upd-seller-entregue-${newOrder.id}`)
            ) {
              await notificarEventoPedido({
                titulo: '💰 Pedido Entregue + Comissão Garantida!',
                mensagem: `O pedido de ${clienteNome} foi entregue com sucesso!`,
                tag: `pedido-entregue-vendedor-${newOrder.id}`,
                tone: 'success',
              });
            } else if (
              prevStatus !== 'cancelado' &&
              newOrder.status === 'cancelado' &&
              shouldNotifyOnce(`upd-seller-cancelado-${newOrder.id}`)
            ) {
              const motivo = (
                newOrder as { motivo_cancelamento?: string | null }
              ).motivo_cancelamento;
              const shortId = newOrder.id.slice(0, 6).toUpperCase();
              await notificarEventoPedido({
                titulo: '⚠️ Pedido Cancelado',
                mensagem: motivo
                  ? `Pedido #${shortId} (${clienteNome}) cancelado — Motivo: ${motivo}`
                  : `O pedido de ${clienteNome} foi cancelado.`,
                tag: `pedido-cancelado-${newOrder.id}`,
                tone: 'warning',
              });
            }
          } else if (profile === 'entregador') {
            if (
              newOrder.entregador_id === userId &&
              prevEntregadorId !== userId &&
              shouldNotifyOnce(`upd-driver-assign-${newOrder.id}`)
            ) {
              const endereco = await resolveDriverAddress(newOrder);
              if (!active) return;
              await notificarEventoPedido({
                titulo: '📦 Nova Entrega Atribuída!',
                mensagem: `Entrega para ${clienteNome} — ${endereco}.`,
                tag: `entrega-atribuida-${newOrder.id}`,
                tone: 'info',
              });
            }
          }
        }
      )
      .on(
        'postgres_changes',
        { event: 'DELETE', schema: 'public', table: 'pedidos' },
        (payload) => {
          if (!active) return;
          const deletedId = (payload.old as { id?: string } | null)?.id;
          if (deletedId) knownOrdersMapRef.current.delete(deletedId);
          triggerRefreshRef.current();
        }
      )
      .subscribe();

    return () => {
      active = false;
      void supabase.removeChannel(channel);
    };
  }, [currentUser?.id, currentUser?.perfil, activeEmpresaId]);

  // Lightweight Realtime watcher for chat_conversas (badge & human handoff alert)
  useEffect(() => {
    if (!currentUser?.id || currentUser.perfil === 'entregador') {
      knownChatsMapRef.current.clear();
      setChatBadgeCount(0);
      setHasUrgentChatCall(false);
      return;
    }

    let active = true;

    const loadInitialChatCounts = async () => {
      try {
        const { data, error } = await supabase
          .from('chat_conversas')
          .select('id, status, nao_lidas_admin, modo_humano')
          .neq('status', 'finalizada')
          .limit(100);
        if (!active || error || !data) return;

        const nextMap = new Map<string, { status: string; nao_lidas_admin: number }>();
        for (const raw of data as Record<string, any>[]) {
          const conv = normalizeChatConversa(raw);
          nextMap.set(conv.id, {
            status: conv.status,
            nao_lidas_admin: conv.nao_lidas_admin,
          });
        }
        knownChatsMapRef.current = nextMap;
        recomputeChatBadge();
      } catch {
        // Ignore gracefully if table is not yet provisioned
      }
    };

    void loadInitialChatCounts();

    const chatAlertChannel = supabase
      .channel('chat-conversas-alerts')
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'chat_conversas' },
        (payload) => {
          if (!active) return;

          if (payload.eventType === 'DELETE') {
            const oldId = (payload.old as { id?: string } | null)?.id;
            if (oldId) {
              knownChatsMapRef.current.delete(oldId);
              recomputeChatBadge();
            }
            return;
          }

          const conv = normalizeChatConversa(
            (payload.new || {}) as Record<string, any>
          );
          if (!conv.id) return;

          const prev = knownChatsMapRef.current.get(conv.id);

          if (conv.status === 'finalizada') {
            knownChatsMapRef.current.delete(conv.id);
          } else {
            knownChatsMapRef.current.set(conv.id, {
              status: conv.status,
              nao_lidas_admin: conv.nao_lidas_admin,
            });
          }

          recomputeChatBadge();

          const becameWaiting =
            conv.status === 'aguardando_humano' &&
            (prev?.status !== 'aguardando_humano' ||
              conv.nao_lidas_admin > (prev?.nao_lidas_admin ?? 0));

          if (becameWaiting && activeDrawerConvIdRef.current !== conv.id) {
            const clientLabel =
              conv.cliente_nome?.trim() ||
              conv.cliente_telefone?.trim() ||
              'Visitante';
            void notificarEventoPedido({
              titulo: '🔔 Cliente Chamando no Chat!',
              mensagem: `${clientLabel} solicitou atendimento humano ao vivo.`,
              tag: `chat-humano-${conv.id}`,
              tone: 'warning',
            });
          }
        }
      )
      .subscribe();

    return () => {
      active = false;
      void supabase.removeChannel(chatAlertChannel);
    };
  }, [currentUser?.id, currentUser?.perfil, recomputeChatBadge]);

  // Admin watcher for Weekly Closings (signatures & revision requests)
  const loadAdminClosingAlerts = useCallback(async () => {
    if (currentUser?.perfil !== 'admin') {
      setAdminClosingAlerts([]);
      return;
    }
    const res = await fetchFechamentosSemanais();
    if (!res.ok || !res.data) return;
    setAdminClosingAlerts(
      res.data.filter(
        (f) => f.status === 'revisao_solicitada' || !f.notificado_admin
      )
    );
  }, [currentUser?.perfil]);

  useEffect(() => {
    if (currentUser?.perfil !== 'admin') {
      setAdminClosingAlerts([]);
      return;
    }

    let active = true;
    void loadAdminClosingAlerts();

    const fechamentoChannel = supabase
      .channel('fechamentos-semanais-admin-alerts')
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'fechamentos_semanais_vendedor' },
        (payload) => {
          if (!active) return;
          void loadAdminClosingAlerts();
          triggerRefreshRef.current();

          if (payload.eventType === 'INSERT' || payload.eventType === 'UPDATE') {
            const raw = (payload.new || {}) as Record<string, any>;
            const normalized = normalizeFechamentoRow(raw);
            if (!normalized.id) return;

            if (normalized.status === 'aprovado' && !normalized.notificado_admin) {
              void notificarEventoPedido({
                titulo: '✅ Fechamento Validado!',
                mensagem: buildAdminClosingAlertText(normalized),
                tag: `fechamento-aprovado-${normalized.id}`,
                tone: 'success',
              });
            } else if (
              normalized.status === 'revisao_solicitada' &&
              !normalized.notificado_admin
            ) {
              void notificarEventoPedido({
                titulo: '⚠️ Revisão de Fechamento!',
                mensagem: buildAdminClosingAlertText(normalized),
                tag: `fechamento-revisao-${normalized.id}-${normalized.updated_at || ''}`,
                tone: 'warning',
              });
            }
          }
        }
      )
      .subscribe();

    return () => {
      active = false;
      void supabase.removeChannel(fechamentoChannel);
    };
  }, [currentUser?.perfil, loadAdminClosingAlerts]);

  useEffect(() => {
    const unsubscribe = subscribeServerTimeSync(() => {
      setServerTimeTick((n) => n + 1);
    });
    const stopSync = iniciarSincronizacaoHoraServidor();
    return () => {
      unsubscribe();
      stopSync();
    };
  }, []);

  useEffect(() => {
    if (currentUser?.perfil === 'admin') {
      void loadAdminClosingAlerts();
    }
  }, [refreshTrigger, currentUser?.perfil, loadAdminClosingAlerts]);

  // Live count of orders in 'analise' for the Pedidos sidebar badge
  useEffect(() => {
    if (!isSupabaseConfigured || !currentUser?.id) {
      setAnalysisOrdersCount(0);
      return;
    }
    let active = true;
    const fetchAnalysisCount = async () => {
      try {
        let query = supabase
          .from('pedidos')
          .select('id', { count: 'exact', head: true })
          .in('status', ['em_analise', 'analise']);
        if (currentUser.perfil === 'entregador') {
          query = query.eq('entregador_id', currentUser.id);
        } else if (
          currentUser.perfil === 'vendedor' ||
          !currentUser.ver_todos_clientes
        ) {
          query = query.eq('vendedor_id', currentUser.id);
        }
        const { count, error } = await query;
        if (!active || error) return;
        setAnalysisOrdersCount(count ?? 0);
      } catch {
        // ignore transient count fetch errors
      }
    };
    void fetchAnalysisCount();
    return () => {
      active = false;
    };
  }, [
    currentUser?.id,
    currentUser?.perfil,
    currentUser?.ver_todos_clientes,
    refreshTrigger,
  ]);

  // Live list of orders in route ('em_rota' | 'proxima') for GPS upsert, auto-stop & prompt
  useEffect(() => {
    if (!isSupabaseConfigured || !currentUser?.id || !canOperateGps) {
      setInRouteOrderIds([]);
      setInRouteOrdersCount(0);
      return;
    }
    let active = true;
    const fetchInRouteOrders = async () => {
      try {
        let query = supabase
          .from('pedidos')
          .select('id')
          .in('status', ['em_rota', 'proxima']);
        if (currentUser.perfil === 'entregador') {
          query = query.eq('entregador_id', currentUser.id);
        }
        const { data, error } = await query;
        if (!active || error) return;
        const ids = Array.isArray(data)
          ? data.map((row: any) => String(row.id)).filter(Boolean)
          : [];
        setInRouteOrderIds(ids);
        setInRouteOrdersCount(ids.length);
        if (ids.length > 0) {
          hadInRouteOrdersRef.current = true;
        }
      } catch {
        // ignore transient count error
      }
    };
    void fetchInRouteOrders();
    return () => {
      active = false;
    };
  }, [refreshTrigger, currentUser?.id, currentUser?.perfil, canOperateGps]);

  // Auto-stop GPS when no orders remain em_rota (privacy protection)
  useEffect(() => {
    if (
      canOperateGps &&
      routeGps.status === 'on' &&
      hadInRouteOrdersRef.current &&
      inRouteOrdersCount === 0
    ) {
      hadInRouteOrdersRef.current = false;
      setShowGpsPromptBanner(false);
      routeGps.stop({
        reason:
          'Nenhum pedido em rota — transmissão de GPS encerrada automaticamente para preservar sua privacidade.',
      });
    }
  }, [canOperateGps, inRouteOrdersCount, routeGps]);

  // Prompt admin/driver to enable GPS when an order enters em_rota
  useEffect(() => {
    if (!canOperateGps) return;
    const onOrderEnteredRoute = (ev: Event) => {
      if (routeGps.status === 'off') {
        const detail = (
          ev as CustomEvent<{ orderId?: string; clienteNome?: string }>
        ).detail;
        setGpsPromptOrderId(detail?.orderId || null);
        setGpsPromptOrderName(detail?.clienteNome || null);
        setShowGpsPromptBanner(true);
      }
    };
    window.addEventListener(ROUTE_ORDER_STARTED_EVENT, onOrderEnteredRoute);
    return () => {
      window.removeEventListener(ROUTE_ORDER_STARTED_EVENT, onOrderEnteredRoute);
    };
  }, [canOperateGps, routeGps.status]);

  // Consulta real de período de teste/assinatura da empresa ativa (exibe faixa azul somente se em teste)
  useEffect(() => {
    if (!currentUser?.id || !activeEmpresaId) {
      setSubscriptionInfo({
        isInTrial: false,
        daysRemaining: null,
        statusAssinatura: null,
        statusFinanceiro: null,
      });
      return;
    }
    let active = true;
    void fetchTenantSubscriptionInfo(activeEmpresaId, activeEmpresa?.status_assinatura).then(
      (info) => {
        if (!active) return;
        setSubscriptionInfo(info);
      }
    );
    return () => {
      active = false;
    };
  }, [currentUser?.id, activeEmpresaId, activeEmpresa?.status_assinatura, refreshTrigger]);

  useEffect(() => {
    setTrialBannerDismissed(false);
  }, [activeEmpresaId]);

  useEffect(() => {
    if (
      !isClosingAlertsOpen &&
      !isHeaderDatePopoverOpen &&
      !isCompanyPopoverOpen &&
      !isUserPopoverOpen &&
      !isHelpPopoverOpen
    ) {
      return;
    }
    const handleOutside = (e: MouseEvent) => {
      const target = e.target as Node;
      if (
        isClosingAlertsOpen &&
        closingAlertsMenuRef.current &&
        !closingAlertsMenuRef.current.contains(target)
      ) {
        setIsClosingAlertsOpen(false);
      }
      if (
        isHeaderDatePopoverOpen &&
        headerDatePopoverRef.current &&
        !headerDatePopoverRef.current.contains(target)
      ) {
        setIsHeaderDatePopoverOpen(false);
      }
      if (
        isCompanyPopoverOpen &&
        companyPopoverRef.current &&
        !companyPopoverRef.current.contains(target)
      ) {
        setIsCompanyPopoverOpen(false);
      }
      if (
        isUserPopoverOpen &&
        userPopoverRef.current &&
        !userPopoverRef.current.contains(target)
      ) {
        setIsUserPopoverOpen(false);
      }
      if (
        isHelpPopoverOpen &&
        helpPopoverRef.current &&
        !helpPopoverRef.current.contains(target)
      ) {
        setIsHelpPopoverOpen(false);
      }
    };
    const handleEscape = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setIsClosingAlertsOpen(false);
        setIsHeaderDatePopoverOpen(false);
        setIsCompanyPopoverOpen(false);
        setIsUserPopoverOpen(false);
        setIsHelpPopoverOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleEscape);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleEscape);
    };
  }, [
    isClosingAlertsOpen,
    isHeaderDatePopoverOpen,
    isCompanyPopoverOpen,
    isUserPopoverOpen,
    isHelpPopoverOpen,
  ]);

  const allowedTabs = useMemo(
    () => (currentUser ? getAllowedTabs(currentUser) : []),
    [currentUser]
  );

  // Aplica a preferência de tela inicial por usuário (e mantém activeTab dentro das permissões)
  useEffect(() => {
    if (!currentUser) {
      startupAppliedForUserRef.current = null;
      return;
    }
    const userScopeKey = `${activeEmpresaId || 'global'}:${currentUser.id}`;
    if (startupAppliedForUserRef.current !== userScopeKey) {
      startupAppliedForUserRef.current = userScopeKey;
      const pathname =
        typeof window !== 'undefined'
          ? window.location.pathname.replace(/\/+$/, '').toLowerCase()
          : '';
      if (pathname === '/painel/assinatura' && allowedTabs.includes('assinatura')) {
        setActiveTab('assinatura');
        return;
      }
      if (pathname === '/super-admin' && allowedTabs.includes('saas')) {
        setActiveTab('saas');
        return;
      }
      if (pathname === '/portal-parceiros' && allowedTabs.includes('portal_parceiros')) {
        setActiveTab('portal_parceiros');
        return;
      }
      const prefs = getUserStartupPrefs(currentUser.id, activeEmpresaId);
      if (prefs.autoOpenDashboard && allowedTabs.includes('painel')) {
        setActiveTab('painel');
        return;
      }
      if (
        prefs.fallbackLanding === 'last_area' &&
        prefs.lastActiveTab &&
        allowedTabs.includes(prefs.lastActiveTab as AppTab)
      ) {
        setActiveTab(prefs.lastActiveTab as AppTab);
        return;
      }
      const neutralTarget = allowedTabs.includes('inicio')
        ? 'inicio'
        : allowedTabs.find((t) => t === 'pedidos') || allowedTabs[0] || 'pedidos';
      setActiveTab(neutralTarget);
      return;
    }
    if (!allowedTabs.includes(activeTab)) {
      const landingTab = allowedTabs.includes('inicio')
        ? 'inicio'
        : allowedTabs.find((t) => t === 'pedidos') || allowedTabs[0] || 'pedidos';
      setActiveTab(landingTab);
    }
  }, [currentUser, activeEmpresaId, allowedTabs, activeTab]);

  // Salva a última área visitada por usuário (para opção "Última área utilizada")
  useEffect(() => {
    if (!currentUser || !startupAppliedForUserRef.current) return;
    if (allowedTabs.includes(activeTab)) {
      recordUserLastTab(currentUser.id, activeEmpresaId, activeTab);
    }
  }, [currentUser, activeEmpresaId, activeTab, allowedTabs]);

  // Garante isolamento por empresa_id se a sessão restaurada terminar antes do subdomínio resolver
  useEffect(() => {
    if (!isTenantSubdomain || empresaLoading || !activeEmpresa?.id || !currentUser) return;
    if (isSuperAdminUser(currentUser)) return;
    if (currentUser.empresa_id !== activeEmpresa.id) {
      const empresaNome = activeEmpresa.nome || 'selecionada';
      void supabase.auth.signOut().catch(() => {});
      clearModalsAndSessionUser();
      setAuthErrorMsg(
        `Esta conta não pertence à empresa "${empresaNome}". Acesse pelo endereço da sua própria loja.`
      );
    }
  }, [
    isTenantSubdomain,
    empresaLoading,
    activeEmpresa?.id,
    activeEmpresa?.nome,
    currentUser,
    clearModalsAndSessionUser,
  ]);

  const toasterOptions = {
    style: {
      background: 'var(--gema-surface)',
      color: 'var(--gema-ink)',
      border: '1px solid var(--gema-border)',
      borderRadius: '16px',
      fontSize: '13px',
      fontWeight: 600,
    },
  };

  const isPortalPublic = useMemo(() => isPortalRoute(), []);

  const storefrontRoute = useMemo(() => {
    if (typeof window === 'undefined') return null;
    const normalizedPath = window.location.pathname.replace(/\/+$/, '').toLowerCase();
    const params = new URLSearchParams(window.location.search);
    const hasAtendimento = Boolean(params.get('atendimento')?.trim());
    const lojaParam = params.get('loja')?.trim() || '';
    const isPwaStoreLaunch =
      (normalizedPath === '' || normalizedPath === '/') &&
      !hasAtendimento &&
      Boolean(lojaParam) &&
      (params.get('source')?.toLowerCase() === 'pwa' || isStandalonePwa());
    const tenantHostname = resolveUrlEmpresaHostname();
    const isSubdomainRoot =
      Boolean(tenantHostname) &&
      (normalizedPath === '' || normalizedPath === '/') &&
      !hasAtendimento;
    const pathSlugMatch = /^\/(?:loja|lojavirtual)\/([^/?#]+)/i.exec(normalizedPath);
    const isStorefrontPath =
      normalizedPath === '/loja' ||
      normalizedPath === '/lojavirtual' ||
      Boolean(pathSlugMatch);

    if (!isStorefrontPath && !isSubdomainRoot && !isPwaStoreLaunch) return null;

    const empresaSlug = resolveUrlEmpresaSlug();
    const sellerSlug = params.get('v')?.trim() || null;
    const isResellerMode =
      (params.get('tipo') || '').trim().toLowerCase() === 'revenda';
    return {
      empresaSlug,
      sellerSlug,
      isResellerMode,
    };
  }, []);

  const quickOrderRoute = useMemo(() => {
    if (typeof window === 'undefined') return null;
    const normalizedPath = window.location.pathname.replace(/\/+$/, '').toLowerCase();
    if (
      normalizedPath === '/loja' ||
      normalizedPath.startsWith('/loja/') ||
      normalizedPath === '/lojavirtual' ||
      normalizedPath.startsWith('/lojavirtual/')
    ) {
      return null;
    }

    const params = new URLSearchParams(window.location.search);
    const pedidoSlugMatch = /^\/pedido\/([^/?#]+)/i.exec(normalizedPath);
    const isPedidoPath =
      normalizedPath === '/pedido' || Boolean(pedidoSlugMatch);
    const legacySlug =
      params.get('atendimento')?.trim() || params.get('loja')?.trim() || '';
    const isLegacyLaunch =
      !isPedidoPath &&
      Boolean(legacySlug) &&
      !(
        params.get('source')?.toLowerCase() === 'pwa' ||
        (isStandalonePwa() && !params.get('atendimento')?.trim())
      );

    if (!isPedidoPath && !isLegacyLaunch) return null;

    const sellerParam =
      params.get('v')?.trim() ||
      (params.get('atendimento')?.trim() &&
      params.get('atendimento')?.trim().toLowerCase() !== 'loja'
        ? params.get('atendimento')?.trim()
        : '') ||
      (isLegacyLaunch &&
      params.get('loja')?.trim() &&
      params.get('loja')?.trim().toLowerCase() !== 'loja'
        ? params.get('loja')?.trim()
        : '') ||
      '';

    return {
      empresaSlug: resolveUrlEmpresaSlug(),
      atendimentoSlug: sellerParam || 'loja',
      isTestMode: params.get('teste') === '1' || params.get('teste') === 'true',
      shouldNormalizeUrl: isLegacyLaunch,
    };
  }, []);

  useEffect(() => {
    if (!storefrontRoute && !quickOrderRoute) {
      applyGlobalLojakyIdentity();
    }
  }, [isPortalPublic, activeTab, storefrontRoute, quickOrderRoute]);

  useEffect(() => {
    if (!quickOrderRoute?.shouldNormalizeUrl || typeof window === 'undefined') return;
    try {
      const nextParams = new URLSearchParams();
      if (quickOrderRoute.atendimentoSlug && quickOrderRoute.atendimentoSlug !== 'loja') {
        nextParams.set('v', quickOrderRoute.atendimentoSlug);
      }
      if (quickOrderRoute.isTestMode) {
        nextParams.set('teste', '1');
      }
      const onSubdomain = Boolean(resolveUrlEmpresaHostname());
      const basePath =
        !onSubdomain && quickOrderRoute.empresaSlug
          ? `/pedido/${encodeURIComponent(quickOrderRoute.empresaSlug)}`
          : '/pedido';
      const qs = nextParams.toString();
      window.history.replaceState({}, '', `${basePath}${qs ? `?${qs}` : ''}`);
    } catch {
      // ignora erro de history API
    }
  }, [quickOrderRoute]);

  const todayLocalISO = useMemo(() => getHojeServidorISO(), [serverTimeTick]);

  const headerDateCardLabel = useMemo(() => {
    if (!globalOrderDateFilter || globalOrderDateFilter === todayLocalISO) {
      return getDataFormatadaHeader();
    }
    return getDataFormatadaHeader(globalOrderDateFilter);
  }, [globalOrderDateFilter, todayLocalISO, serverTimeTick]);

  if (isPortalPublic && recoveryMode === 'none') {
    return (
      <>
        <Toaster position="top-center" toastOptions={toasterOptions} />
        <OfflineIndicator />
        <PublicPortalView />
      </>
    );
  }

  if (storefrontRoute && recoveryMode === 'none') {
    return (
      <>
        <Toaster position="top-center" toastOptions={toasterOptions} />
        <OfflineIndicator />
        <PublicStorefrontView
          empresaSlug={storefrontRoute.empresaSlug}
          sellerSlug={storefrontRoute.sellerSlug}
          isResellerMode={storefrontRoute.isResellerMode}
        />
      </>
    );
  }

  if (quickOrderRoute && recoveryMode === 'none') {
    return (
      <>
        <Toaster position="top-center" toastOptions={toasterOptions} />
        <OfflineIndicator />
        <PublicChatOrderView
          empresaSlug={quickOrderRoute.empresaSlug}
          atendimentoSlug={quickOrderRoute.atendimentoSlug}
          isTestMode={quickOrderRoute.isTestMode}
          quickOrderOnly={true}
        />
      </>
    );
  }

  if (demoPartnerSession && recoveryMode === 'none') {
    return (
      <>
        <Toaster position="top-center" toastOptions={toasterOptions} />
        <OfflineIndicator />
        <DemoPartnerPanelView
          session={demoPartnerSession}
          onExit={() => {
            clearDemoPartnerSession();
            setDemoPartnerSession(null);
          }}
        />
      </>
    );
  }

  if (authLoading || (isTenantSubdomain && empresaLoading)) {
    return (
      <div className="min-h-screen bg-canvas flex items-center justify-center p-4">
        <Toaster position="top-center" toastOptions={toasterOptions} />
        <OfflineIndicator />
        <div className="bg-surface border border-border rounded-3xl px-7 py-6 gema-card-shadow flex flex-col items-center gap-4">
          <GemaLogo size="md" subtitle="Carregando ambiente" />
          <div className="flex items-center gap-2.5 text-sm font-semibold text-muted">
            <div className="w-4 h-4 border-2 border-primary border-t-transparent rounded-full animate-spin shrink-0" />
            <span>
              {isTenantSubdomain && empresaLoading
                ? 'Localizando loja...'
                : 'Verificando sessão...'}
            </span>
          </div>
        </div>
      </div>
    );
  }

  if (isTenantSubdomain && !empresaLoading && !activeEmpresa && !currentUser) {
    return (
      <div className="min-h-screen bg-canvas text-ink flex items-center justify-center p-4">
        <Toaster position="top-center" toastOptions={toasterOptions} />
        <OfflineIndicator />
        <div className="w-full max-w-md bg-surface border border-border rounded-3xl p-6 sm:p-8 gema-elevated-shadow text-center space-y-4">
          <GemaLogo variant="auto" size="md" />
          <div className="space-y-1.5">
            <h1 className="font-display text-lg font-extrabold text-ink">
              Loja não encontrada
            </h1>
            <p className="text-xs text-muted leading-relaxed">
              {empresaError ||
                `Não foi possível localizar uma empresa vinculada ao endereço ${tenantHostname}.`}
            </p>
          </div>
          <div className="flex flex-col sm:flex-row items-center justify-center gap-2 pt-1">
            <button
              type="button"
              onClick={() => void refreshEmpresa()}
              className="w-full sm:w-auto h-10 px-4 rounded-xl bg-primary text-white text-xs font-bold inline-flex items-center justify-center hover:opacity-90 cursor-pointer"
            >
              Tentar novamente
            </button>
            <a
              href="https://www.lojaky.com.br"
              className="w-full sm:w-auto h-10 px-4 rounded-xl border border-border bg-surface-2 text-xs font-bold text-ink inline-flex items-center justify-center hover:bg-surface"
            >
              Ir para www.lojaky.com.br
            </a>
          </div>
        </div>
      </div>
    );
  }

  if (recoveryMode !== 'none') {
    return (
      <>
        <Toaster position="top-center" toastOptions={toasterOptions} />
        <OfflineIndicator />
        <PasswordResetView
          mode={recoveryMode}
          linkErrorMessage={recoveryLinkError}
          onBackToLogin={(successBanner) => {
            isPasswordRecoveryRef.current = false;
            setRecoveryMode('none');
            setRecoveryLinkError(null);
            setAuthErrorMsg(null);
            setAuthSupabaseError(null);
            setAuthSuccessMsg(successBanner || null);
          }}
        />
      </>
    );
  }

  // Unified Login Gate when not authenticated
  if (!currentUser) {
    return (
      <>
        <Toaster position="top-center" toastOptions={toasterOptions} />
        <OfflineIndicator />
        <TeamLoginGate
          tenantEmpresa={activeEmpresa}
          isTenantSubdomain={isTenantSubdomain}
          externalError={authErrorMsg}
          externalSuccess={authSuccessMsg}
          externalSupabaseError={authSupabaseError}
          onClearExternalError={() => {
            setAuthErrorMsg(null);
            setAuthSupabaseError(null);
          }}
          onClearExternalSuccess={() => setAuthSuccessMsg(null)}
          onSessionAuthenticated={async (session) => {
            const profile = await syncSessionProfile(session);
            if (profile) {
              const nextAllowed = getAllowedTabs(profile);
              setActiveTab(nextAllowed[0] || 'pedidos');
            }
            return profile;
          }}
        />
      </>
    );
  }

  // Mandatory password change on first/provisional login
  if (currentUser.trocar_senha_primeiro_acesso === true) {
    return (
      <>
        <Toaster position="top-center" toastOptions={toasterOptions} />
        <OfflineIndicator />
        <FirstAccessPasswordGate
          user={currentUser}
          onPasswordChanged={() => {
            setCurrentUser((prev) =>
              prev ? { ...prev, trocar_senha_primeiro_acesso: false } : prev
            );
            setRefreshTrigger((t) => t + 1);
          }}
          onLogout={handleLogout}
        />
      </>
    );
  }

  const isSuperAdmin = isSuperAdminUser(currentUser);
  const isAdmin = currentUser.perfil === 'admin' || isSuperAdmin;
  const isSeller = !isSuperAdmin && currentUser.perfil === 'vendedor';
  const isDriver = !isSuperAdmin && currentUser.perfil === 'entregador';
  const canCreateOrders = !isDriver && (Boolean(currentUser.criar_pedidos) || isSeller);
  const canSeePdv = allowedTabs.includes('pdv');
  const canSeeDashboard = allowedTabs.includes('painel');
  const canSeeFinance = allowedTabs.includes('financeiro');
  const canSeeOrders = allowedTabs.includes('pedidos');
  const canSeeHistory = allowedTabs.includes('historico');
  const canSeeProducts = allowedTabs.includes('produtos');
  const canSeeClients = allowedTabs.includes('clientes');
  const canSeeEarnings = isSeller && allowedTabs.includes('ganhos');

  const canSeeSettings = isAdmin && allowedTabs.includes('configuracoes');

  const openSettingsTab = (tab: SettingsTab) => {
    if (!canSeeSettings) return;
    setSettingsTabState({ tab, key: Date.now() });
    setActiveTab('configuracoes');
  };

  const openNewOrder = (client: Cliente | null = null) => {
    if (!canCreateOrders) return;
    setEditingOrder(null);
    setPreselectedClient(client);
    setIsNewOrderOpen(true);
  };

  const openEditOrder = (order: Pedido) => {
    if (isDriver || (!currentUser.editar_pedidos && !isSeller)) return;
    if (isSeller && order.vendedor_id !== currentUser.id) return;
    setPreselectedClient(null);
    setEditingOrder(order);
    setIsNewOrderOpen(true);
  };

  const handleOrderCreated = (summary?: CreatedOrderSummary) => {
    triggerRefresh();
    if (summary) {
      setCreatedOrderSummary(summary);
      setOrderFocus({
        date: summary.dataEntrega ? extractLocalISODate(summary.dataEntrega) || null : null,
        key: Date.now(),
      });
    }
    if (!editingOrder && canSeeOrders) {
      setActiveTab('pedidos');
    }
  };

  const canSeeRemarketing = allowedTabs.includes('remarketing');
  const canSeeStorefrontHub = isAdmin && allowedTabs.includes('loja_virtual');
  const allNavDefs: Array<{
    id: AppTab;
    label: string;
    mobileLabel?: string;
    group: 'Principal' | 'Gestão';
    icon: React.ComponentType<{ className?: string; strokeWidth?: number }>;
  }> = [
    { id: 'inicio', label: 'Início', group: 'Principal', icon: Home },
    { id: 'pdv', label: 'PDV', mobileLabel: 'PDV', group: 'Principal', icon: Plus },
    { id: 'painel', label: 'Painel de Vendas', group: 'Principal', icon: BarChart2 },
    { id: 'pedidos', label: 'Pedidos', group: 'Principal', icon: ArrowLeftRight },
    { id: 'clientes', label: 'Clientes', group: 'Principal', icon: Users },
    { id: 'remarketing', label: 'Remarketing CRM', mobileLabel: 'CRM', group: 'Principal', icon: Sparkles },
    { id: 'produtos', label: 'Produtos', group: 'Principal', icon: BarChart2 },
    { id: 'financeiro', label: 'Financeiro', group: 'Gestão', icon: CircleDollarSign },
    ...(isSeller
      ? [
          {
            id: 'minha_loja' as AppTab,
            label: 'Minha Loja Virtual',
            mobileLabel: 'Minha Loja',
            group: 'Gestão' as const,
            icon: Rocket,
          },
          {
            id: 'ganhos' as AppTab,
            label: 'Finanças',
            mobileLabel: 'Finanças',
            group: 'Gestão' as const,
            icon: CircleDollarSign,
          },
          {
            id: 'historico' as AppTab,
            label: 'Histórico',
            group: 'Gestão' as const,
            icon: ArrowLeftRight,
          },
        ]
      : []),
  ];

  const desktopNavItems = allNavDefs.filter((item) => allowedTabs.includes(item.id));
  const principalNavItems = desktopNavItems.filter((i) => i.group === 'Principal');
  const gestaoNavItems = desktopNavItems.filter((i) => i.group === 'Gestão');

  const mobileNavItems = (
    [
      { id: 'inicio', label: 'Início', icon: Home },
      { id: 'pedidos', label: 'Pedidos', icon: ArrowLeftRight },
      { id: 'clientes', label: 'Clientes', icon: Users },
      { id: 'financeiro', label: 'Financeiro', icon: CircleDollarSign },
    ] as Array<{
      id: AppTab;
      label: string;
      icon: React.ComponentType<{ className?: string; strokeWidth?: number }>;
    }>
  ).filter((item) => allowedTabs.includes(item.id));

  const roleLabel =
    currentUser.perfil === 'admin'
      ? 'Administrador'
      : currentUser.perfil === 'vendedor'
        ? 'Vendedor'
        : 'Entregador';

  const currentTabMeta =
    activeTab === 'inicio'
      ? 'Início'
      : activeTab === 'remarketing'
        ? 'Remarketing CRM'
        : activeTab === 'loja_virtual'
          ? 'Loja Virtual'
          : activeTab === 'configuracoes'
            ? 'Configurações'
            : activeTab === 'loja_online'
              ? 'Loja Online'
              : activeTab === 'agente_ia'
                ? 'Agente de IA'
                : activeTab === 'links_vendedores'
                  ? 'Links dos Vendedores'
                  : activeTab === 'minha_loja'
                    ? 'Minha Loja Virtual'
                    : activeTab === 'equipe'
                      ? 'Membros & Permissões'
                      : activeTab === 'assinatura'
                        ? 'Minha Assinatura'
                        : activeTab === 'saas'
                          ? 'Empresas / SaaS'
                          : activeTab === 'portal_parceiros'
                            ? 'Portal & Parceiros'
                            : activeTab === 'vendedores_dashboard'
                          ? 'Dashboard de Vendedores'
                          : activeTab === 'historico'
                            ? 'Histórico Geral'
                            : desktopNavItems.find((item) => item.id === activeTab)?.label ||
                              systemBranding.name;

  const openTeamClosingsShortcut = () => {
    setFinanceFocusTab({ tab: 'vendedores', key: Date.now() });
    setActiveFinanceSubHint('vendedores');
    setActiveTab('financeiro');
    setOpenAccordion('financeiro');
    setIsMobileDrawerOpen(false);
  };

  const openSellerPerformance = (sellerId?: string | null) => {
    setFinanceFocusTab({
      tab: 'vendedores',
      key: Date.now(),
      sellerId: sellerId || null,
    });
    setActiveFinanceSubHint('vendedores');
    setActiveTab('financeiro');
    setOpenAccordion('financeiro');
    setIsMobileDrawerOpen(false);
  };

  const canCreateClientsNav =
    isAdmin || isSeller || Boolean(currentUser.cadastrar_clientes);
  const canEditProductsNav =
    isAdmin ||
    Boolean(currentUser.editar_produtos_estoque || currentUser.gerenciar_produtos);

  const navigateOrdersSub = (mode: 'analise' | 'hoje' | 'todos') => {
    setActiveOrderSubHint(mode);
    if (mode === 'analise') {
      setGlobalOrderDateFilter(null);
      setOrderStatusFocus({ status: 'analise', dateMode: 'todos', key: Date.now() });
    } else if (mode === 'hoje') {
      setGlobalOrderDateFilter(todayLocalISO);
      setOrderStatusFocus({ status: 'pendente', dateMode: 'hoje', key: Date.now() });
    } else {
      setGlobalOrderDateFilter(null);
      setOrderStatusFocus({ status: 'pendente', dateMode: 'todos', key: Date.now() });
    }
    setActiveTab('pedidos');
  };

  const navigateFinanceSub = (sub: FinanceSubTab) => {
    setActiveFinanceSubHint(sub);
    setFinanceFocusTab({ tab: sub, key: Date.now() });
    setActiveTab('financeiro');
  };

  const navigateClientsSub = (tab: ClientFilterTab) => {
    setClientCreateRequest(0);
    setClientsSubTab(tab === 'revenda' ? 'revenda' : 'final');
    setClientsFilterRequest({ tab, key: Date.now() });
    setActiveTab('clientes');
  };

  const openNewClientFromNav = () => {
    if (!canCreateClientsNav) return;
    setActiveTab('clientes');
    setClientCreateRequest((n) => n + 1);
  };

  const navigateProductsSub = (tab: ProductTabFilter) => {
    setProductCreateRequest(0);
    setActiveProductSubHint(tab);
    setProductsTabRequest({ tab, key: Date.now() });
    setActiveTab('produtos');
  };

  const openNewProductFromNav = () => {
    if (!canEditProductsNav) return;
    setActiveTab('produtos');
    setProductCreateRequest((n) => n + 1);
  };

  const navigateSettingsSub = (tab: SettingsTab) => {
    setSettingsTabState({ tab, key: Date.now() });
    setActiveTab('configuracoes');
  };

  const handleCommandNavigate = (
    target: NonNullable<HomeCommandResult['actionTarget']>
  ) => {
    switch (target) {
      case 'financeiro':
        if (canSeeFinance) navigateFinanceSub('extrato');
        break;
      case 'financeiro_crediario':
        if (canSeeFinance) navigateFinanceSub('crediario');
        break;
      case 'financeiro_fiado':
        if (canSeeFinance) navigateFinanceSub('fiado');
        break;
      case 'financeiro_vendedores':
        if (canSeeFinance) navigateFinanceSub('vendedores');
        break;
      case 'pedidos_analise':
        if (canSeeOrders) navigateOrdersSub('analise');
        break;
      case 'pedidos':
        if (canSeeOrders) setActiveTab('pedidos');
        break;
      case 'clientes':
        if (canSeeClients) setActiveTab('clientes');
        break;
      case 'produtos':
        if (canSeeProducts) setActiveTab('produtos');
        break;
      case 'painel':
        if (canSeeDashboard) setActiveTab('painel');
        break;
      default:
        break;
    }
  };

  const handleLockedModuleClick = (moduleName: string) => {
    toast(`O módulo "${moduleName}" não está habilitado no plano atual desta empresa.`, {
      id: 'lojaki-module-locked',
      icon: 'ℹ️',
    });
  };

  const sidebarSections: AccordionNavSection[] = [];

  // 1. Operação
  const operacaoEntries: AccordionNavEntry[] = [];
  if (allowedTabs.includes('inicio')) {
    operacaoEntries.push({
      id: 'inicio',
      label: 'Início',
      icon: Home,
      active: activeTab === 'inicio',
      onClick: () => setActiveTab('inicio'),
    });
  }
  if (canSeeOrders) {
    operacaoEntries.push({
      id: 'pedidos',
      label: 'Pedidos',
      icon: ArrowLeftRight,
      active: activeTab === 'pedidos' || activeTab === 'historico',
      badge: analysisOrdersCount > 0 ? analysisOrdersCount : undefined,
      badgeTone: 'rose',
      onClick: () => setActiveTab('pedidos'),
    });
  }
  if (canSeePdv) {
    const isLocked = modulosAtivos?.pdv === false;
    operacaoEntries.push({
      id: 'pdv',
      label: 'PDV',
      icon: Plus,
      locked: isLocked,
      active: !isLocked && activeTab === 'pdv',
      onClick: () => (isLocked ? handleLockedModuleClick('PDV') : setActiveTab('pdv')),
    });
  }
  if (canSeeClients) {
    const isLocked = modulosAtivos?.clientes === false;
    operacaoEntries.push({
      id: 'clientes',
      label: 'Clientes',
      icon: Users,
      locked: isLocked,
      active: !isLocked && activeTab === 'clientes',
      onClick: () =>
        isLocked ? handleLockedModuleClick('Clientes') : setActiveTab('clientes'),
    });
  }
  if (operacaoEntries.length > 0) {
    sidebarSections.push({ title: 'Operação', items: operacaoEntries });
  }

  // 2. Vendas & CRM
  const vendasEntries: AccordionNavEntry[] = [];
  if (canSeeDashboard) {
    vendasEntries.push({
      id: 'painel',
      label: 'Painel de Vendas',
      icon: BarChart2,
      active: activeTab === 'painel',
      onClick: () => setActiveTab('painel'),
    });
  }
  if (canSeeProducts) {
    const isLocked = modulosAtivos?.produtos === false;
    vendasEntries.push({
      id: 'produtos',
      label: 'Produtos',
      icon: Package,
      locked: isLocked,
      active: !isLocked && activeTab === 'produtos',
      onClick: () =>
        isLocked ? handleLockedModuleClick('Produtos') : setActiveTab('produtos'),
    });
  }
  if (canSeeRemarketing) {
    const isLocked = modulosAtivos?.crm_remarketing === false;
    vendasEntries.push({
      id: 'remarketing',
      label: 'Remarketing CRM',
      icon: Sparkles,
      locked: isLocked,
      active: !isLocked && activeTab === 'remarketing',
      onClick: () =>
        isLocked
          ? handleLockedModuleClick('Remarketing CRM')
          : setActiveTab('remarketing'),
    });
  }
  if (vendasEntries.length > 0) {
    sidebarSections.push({ title: 'Vendas & CRM', items: vendasEntries });
  }

  // 3. Financeiro
  const financeiroEntries: AccordionNavEntry[] = [];
  if (canSeeFinance) {
    const isLocked = modulosAtivos?.financeiro === false;
    financeiroEntries.push({
      id: 'financeiro',
      label: 'Financeiro / Fechamentos',
      icon: CircleDollarSign,
      locked: isLocked,
      active: !isLocked && activeTab === 'financeiro',
      badge: !isLocked && isAdmin && adminClosingAlerts.length > 0 ? adminClosingAlerts.length : undefined,
      badgeTone: 'amber',
      onClick: () =>
        isLocked ? handleLockedModuleClick('Financeiro') : setActiveTab('financeiro'),
    });
  }
  if (isSeller && allowedTabs.includes('ganhos')) {
    financeiroEntries.push({
      id: 'ganhos',
      label: 'Finanças',
      icon: CircleDollarSign,
      active: activeTab === 'ganhos',
      onClick: () => setActiveTab('ganhos'),
    });
  }
  if (isSeller && allowedTabs.includes('historico')) {
    financeiroEntries.push({
      id: 'historico',
      label: 'Histórico',
      icon: ArrowLeftRight,
      active: activeTab === 'historico',
      onClick: () => setActiveTab('historico'),
    });
  }
  if (financeiroEntries.length > 0) {
    sidebarSections.push({ title: 'Financeiro', items: financeiroEntries });
  }

  // 4. Loja Virtual
  const lojaVirtualEntries: AccordionNavEntry[] = [];
  if (isSeller && allowedTabs.includes('minha_loja')) {
    lojaVirtualEntries.push({
      id: 'minha_loja',
      label: 'Minha Loja Virtual',
      icon: Rocket,
      active: activeTab === 'minha_loja',
      onClick: () => setActiveTab('minha_loja'),
    });
  }
  if (isAdmin && (canSeeStorefrontHub || canSeeSettings)) {
    const isStoreLocked = modulosAtivos?.loja_virtual === false;
    lojaVirtualEntries.push({
      id: 'loja_links',
      label: 'Loja & Links',
      icon: Store,
      locked: isStoreLocked,
      active:
        !isStoreLocked &&
        (activeTab === 'loja_virtual' ||
          activeTab === 'loja_online' ||
          activeTab === 'links_vendedores' ||
          (activeTab === 'configuracoes' &&
            (settingsTabState.tab === 'loja' ||
              settingsTabState.tab === 'loja_virtual'))),
      onClick: () =>
        isStoreLocked
          ? handleLockedModuleClick('Loja Virtual')
          : navigateSettingsSub('loja'),
    });
    if (canSeeSettings) {
      lojaVirtualEntries.push(
        {
          id: 'cfg-atendimento-ia',
          label: 'Atendimento IA',
          icon: Bot,
          active:
            activeTab === 'configuracoes' && settingsTabState.tab === 'ia',
          onClick: () => navigateSettingsSub('ia'),
        },
        {
          id: 'cfg-whatsapp',
          label: 'Mensagens WhatsApp',
          icon: MessageCircle,
          active:
            activeTab === 'configuracoes' &&
            settingsTabState.tab === 'whatsapp',
          onClick: () => navigateSettingsSub('whatsapp'),
        },
        {
          id: 'cfg-taxas',
          label: 'Taxas de Entrega',
          icon: MapPin,
          active:
            activeTab === 'configuracoes' && settingsTabState.tab === 'taxas',
          onClick: () => navigateSettingsSub('taxas'),
        },
        {
          id: 'cfg-aparencia-painel',
          label: 'Aparência & Painel',
          icon: SlidersHorizontal,
          active:
            activeTab === 'configuracoes' &&
            settingsTabState.tab === 'aparencia',
          onClick: () => navigateSettingsSub('aparencia'),
        }
      );
    }
  }
  if (lojaVirtualEntries.length > 0) {
    sidebarSections.push({ title: 'Loja Virtual', items: lojaVirtualEntries });
  }

  // 5. Equipe & Canais
  if (isAdmin) {
    sidebarSections.push({
      title: 'Equipe & Canais',
      items: [
        {
          id: 'cfg-equipe',
          label: 'Equipe & Vendedores',
          icon: Users,
          active:
            activeTab === 'equipe' || activeTab === 'vendedores_dashboard',
          onClick: () => setActiveTab('equipe'),
        },
        {
          id: 'cfg-rbac-equipe',
          label: 'Equipe e Permissões',
          icon: ShieldCheck,
          active:
            activeTab === 'configuracoes' && settingsTabState.tab === 'equipe',
          onClick: () => navigateSettingsSub('equipe'),
        },
        {
          id: 'cfg-ia',
          label: 'Agente de IA',
          icon: Bot,
          active: activeTab === 'agente_ia',
          onClick: () => setActiveTab('agente_ia'),
        },
      ],
    });
  }

  // 6. Sistema & SaaS
  const sistemaEntries: AccordionNavEntry[] = [];
  if (canSeeSettings) {
    sistemaEntries.push({
      id: 'configuracoes_geral',
      label: 'Configurações',
      icon: Settings,
      active: activeTab === 'configuracoes',
      onClick: () => openSettingsTab('loja'),
    });
  }
  if (isAdmin && canSeeSettings) {
    sistemaEntries.push(
      {
        id: 'cfg-integracoes',
        label: 'Integrações e APIs',
        icon: KeyRound,
        active:
          activeTab === 'configuracoes' &&
          settingsTabState.tab === 'integracoes',
        onClick: () => navigateSettingsSub('integracoes'),
      },
      {
        id: 'cfg-marca',
        label: 'Marca & Tela Inicial',
        icon: SlidersHorizontal,
        active:
          activeTab === 'configuracoes' &&
          settingsTabState.tab === 'aparencia',
        onClick: () => navigateSettingsSub('aparencia'),
      }
    );
  }
  if (isAdmin && allowedTabs.includes('assinatura')) {
    sistemaEntries.push({
      id: 'assinatura',
      label: 'Minha Assinatura',
      icon: CreditCard,
      active: activeTab === 'assinatura',
      onClick: () => {
        setActiveTab('assinatura');
        if (typeof window !== 'undefined') {
          try {
            window.history.pushState({}, '', '/painel/assinatura');
          } catch {
            // ignora erro de history
          }
        }
      },
    });
  }
  if (isSuperAdmin) {
    sistemaEntries.push(
      {
        id: 'portal_parceiros',
        label: 'Portal & Parceiros',
        icon: Globe,
        active: activeTab === 'portal_parceiros',
        onClick: () => {
          setActiveTab('portal_parceiros');
          if (typeof window !== 'undefined') {
            try {
              window.history.pushState({}, '', '/portal-parceiros');
            } catch {
              // ignora erro de history
            }
          }
        },
      },
      {
        id: 'saas',
        label: 'Empresas / SaaS',
        icon: ArrowUpCircle,
        active: activeTab === 'saas',
        onClick: () => {
          setActiveTab('saas');
          if (typeof window !== 'undefined') {
            try {
              window.history.pushState({}, '', '/super-admin');
            } catch {
              // ignora erro de history
            }
          }
        },
      }
    );
  }
  sistemaEntries.push({
    id: 'ajuda',
    label: 'Ajuda',
    icon: HelpCircle,
    active: false,
    onClick: () => setIsCommandDrawerOpen(true),
  });
  sidebarSections.push({ title: 'Sistema & SaaS', items: sistemaEntries });

  const companyDisplayName = activeEmpresa?.nome || systemBranding.name || 'Lojaky';
  const companyInitial = (companyDisplayName.trim()[0] || 'L').toUpperCase();
  const userShortId = currentUser.id ? `#${String(currentUser.id).slice(0, 6).toUpperCase()}` : '';
  const userInitials = (currentUser.nome || 'L')
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() || '')
    .join('');

  const activeTopAlertMessage =
    analysisOrdersCount > 0
      ? `${analysisOrdersCount} ${
          analysisOrdersCount === 1
            ? 'pedido aguardando aprovação na caixa de entrada.'
            : 'pedidos aguardando aprovação na caixa de entrada.'
        }`
      : isAdmin && adminClosingAlerts.length > 0
        ? `${adminClosingAlerts.length} ${
            adminClosingAlerts.length === 1
              ? 'fechamento semanal aguardando conferência.'
              : 'fechamentos semanais aguardando conferência.'
          }`
        : null;

  const showTopAmberBar = Boolean(activeTopAlertMessage && !topAlertDismissed);
  const showTrialBlueStrip = Boolean(subscriptionInfo.isInTrial && !trialBannerDismissed);
  const activeTenantStoreUrl = activeEmpresa?.dominio_customizado
    ? `https://${activeEmpresa.dominio_customizado}`
    : activeEmpresa?.slug
      ? `/lojavirtual/${activeEmpresa.slug}`
      : null;

  // PDV em tela cheia real (100% da área útil, sem sidebar nem backdrop bloqueante)
  if (canSeePdv && activeTab === 'pdv') {
    const returnTab =
      allowedTabs.find((t) => t === 'painel') ||
      allowedTabs.find((t) => t === 'pedidos') ||
      allowedTabs.find((t) => t !== 'pdv') ||
      'pedidos';
    return (
      <>
        <Toaster position="top-center" toastOptions={toasterOptions} />
        <PosView
          currentUser={currentUser}
          refreshTrigger={refreshTrigger}
          onBack={() => setActiveTab(returnTab)}
          onOrderCreated={() => setRefreshTrigger((n) => n + 1)}
          onNavigateToOrders={
            canSeeOrders
              ? () => {
                  setOrderStatusFocus({ status: 'pendente', key: Date.now() });
                  setActiveTab('pedidos');
                }
              : undefined
          }
        />
      </>
    );
  }

  return (
    <div className="min-h-screen w-full max-w-full overflow-x-clip bg-[#EAECEF] dark:bg-slate-950 text-[#0F172A] dark:text-slate-100 flex flex-col">
      <Toaster position="top-center" toastOptions={toasterOptions} />
      <OfflineIndicator />

      {/* Camada 1: Barra de aviso global opcional (âmbar #F59E0B, ~40px) */}
      {showTopAmberBar && (
        <div className="sticky top-0 z-40 h-10 px-4 bg-[#F59E0B] text-white flex items-center justify-between gap-3 shrink-0">
          <button
            type="button"
            onClick={() => {
              if (analysisOrdersCount > 0 && canSeeOrders) {
                navigateOrdersSub('analise');
              } else if (isAdmin && adminClosingAlerts.length > 0 && canSeeFinance) {
                navigateFinanceSub('vendedores');
              }
            }}
            className="flex items-center gap-2 min-w-0 text-[13px] font-medium hover:underline cursor-pointer"
          >
            <AlertTriangle className="w-4 h-4 shrink-0" strokeWidth={1.75} />
            <span className="truncate">{activeTopAlertMessage}</span>
          </button>
          <button
            type="button"
            onClick={() => setTopAlertDismissed(true)}
            aria-label="Dispensar aviso"
            className="w-7 h-7 rounded-md hover:bg-black/10 inline-flex items-center justify-center shrink-0 cursor-pointer transition-colors"
          >
            <X className="w-4 h-4" strokeWidth={1.75} />
          </button>
        </div>
      )}

      {/* Camadas 2 + 3: Sidebar fixa (#EAECEF) + Área principal branca rounded-tl-2xl */}
      <div className="flex-1 min-h-0 flex w-full">
        {/* Desktop Sidebar fixa w-60 (240px) fundo #EAECEF sem borda pesada */}
        <aside
          aria-label="Menu lateral"
          className={`hidden md:flex md:flex-col md:sticky ${
            showTopAmberBar ? 'md:top-10 md:h-[calc(100vh-40px)]' : 'md:top-0 md:h-screen'
          } w-60 shrink-0 bg-[#EAECEF] dark:bg-slate-950 z-30`}
        >
          {/* Topo: Seletor da empresa ativa */}
          <div className="px-3 pt-4 pb-2 shrink-0 relative" ref={companyPopoverRef}>
            <button
              type="button"
              onClick={() => setIsCompanyPopoverOpen((v) => !v)}
              className="w-full px-2.5 py-2 rounded-lg hover:bg-white/60 dark:hover:bg-slate-800/60 flex items-center justify-between gap-2 transition-colors cursor-pointer"
              title={companyDisplayName}
            >
              <span className="inline-flex items-center gap-2.5 min-w-0">
                <span className="w-7 h-7 rounded-full bg-[#0052FF] text-white text-[12px] font-semibold flex items-center justify-center shrink-0">
                  {companyInitial}
                </span>
                <span className="text-[14px] font-medium text-[#111827] dark:text-white truncate">
                  {companyDisplayName}
                </span>
              </span>
              <ChevronRight
                className="w-4 h-4 text-[#6B7280] shrink-0"
                strokeWidth={1.75}
              />
            </button>

            {isCompanyPopoverOpen && (
              <div className="absolute left-3 right-3 top-full mt-1 rounded-xl bg-white dark:bg-slate-900 border border-[#E5E7EB] dark:border-slate-700 shadow-lg p-2 z-50 space-y-1">
                <div className="px-2.5 py-1.5 border-b border-[#F3F4F6] dark:border-slate-800">
                  <p className="text-[13px] font-medium text-[#0F172A] dark:text-white truncate">
                    {companyDisplayName}
                  </p>
                  <p className="text-[11px] text-[#6B7280] dark:text-slate-400 truncate">
                    {activeEmpresa?.dominio_customizado ||
                      (activeEmpresa?.slug ? `${activeEmpresa.slug}.lojaky.com.br` : systemBranding.name)}
                  </p>
                </div>
                {activeTenantStoreUrl && (
                  <a
                    href={activeTenantStoreUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={() => setIsCompanyPopoverOpen(false)}
                    className="w-full px-2.5 py-1.5 rounded-lg text-[13px] text-[#374151] dark:text-slate-200 hover:bg-[#F3F4F6] dark:hover:bg-slate-800 flex items-center justify-between gap-2"
                  >
                    <span>Abrir loja virtual</span>
                    <ExternalLink className="w-3.5 h-3.5 text-[#6B7280]" strokeWidth={1.75} />
                  </a>
                )}
                {canSeeSettings && (
                  <button
                    type="button"
                    onClick={() => {
                      setIsCompanyPopoverOpen(false);
                      navigateSettingsSub('loja');
                    }}
                    className="w-full px-2.5 py-1.5 rounded-lg text-left text-[13px] text-[#374151] dark:text-slate-200 hover:bg-[#F3F4F6] dark:hover:bg-slate-800 cursor-pointer"
                  >
                    Dados da empresa
                  </button>
                )}
                {isSuperAdmin && (
                  <button
                    type="button"
                    onClick={() => {
                      setIsCompanyPopoverOpen(false);
                      setActiveTab('saas');
                    }}
                    className="w-full px-2.5 py-1.5 rounded-lg text-left text-[13px] font-medium text-[#0052FF] hover:bg-[#EFF4FF] dark:hover:bg-slate-800 cursor-pointer"
                  >
                    Gerenciar empresas (SaaS)
                  </button>
                )}
              </div>
            )}
          </div>

          {/* Navegação principal */}
          <SidebarAccordionNav
            sections={sidebarSections}
            openKey={openAccordion}
            collapsed={false}
            onToggleKey={handleToggleAccordion}
            onRequestExpandSidebar={() => setSidebarCollapsed(false)}
          />

          {/* Rodapé (mt-auto): perfil do usuário (Ajuda e Configurações movidos para Sistema & SaaS) */}
          <div className="mt-auto px-3 pb-3 pt-2 border-t border-[#D1D5DB]/60 dark:border-slate-800 flex flex-col gap-1 shrink-0">

            <div className="relative pt-1" ref={userPopoverRef}>
              <button
                type="button"
                onClick={() => setIsUserPopoverOpen((v) => !v)}
                className="w-full px-2.5 py-2 rounded-lg hover:bg-white/70 dark:hover:bg-slate-800/70 flex items-center justify-between gap-2 transition-colors cursor-pointer"
              >
                <span className="inline-flex items-center gap-2.5 min-w-0">
                  <span className="w-8 h-8 rounded-full bg-[#0052FF] text-white text-[12px] font-semibold flex items-center justify-center shrink-0">
                    {userInitials}
                  </span>
                  <span className="min-w-0 text-left leading-tight">
                    <span className="block text-[13px] font-medium text-[#111827] dark:text-white truncate">
                      {currentUser.nome}
                    </span>
                    <span className="block text-[11px] text-[#6B7280] dark:text-slate-400 truncate tabular-nums">
                      {roleLabel}
                      {userShortId ? ` · ${userShortId}` : ''}
                    </span>
                  </span>
                </span>
                <ChevronRight
                  className="w-4 h-4 text-[#6B7280] shrink-0"
                  strokeWidth={1.75}
                />
              </button>

              {isUserPopoverOpen && (
                <div className="absolute left-0 right-0 bottom-full mb-1.5 rounded-xl bg-white dark:bg-slate-900 border border-[#E5E7EB] dark:border-slate-700 shadow-lg p-1.5 z-50 space-y-0.5">
                  {canCreateOrders && (
                    <button
                      type="button"
                      onClick={() => {
                        setIsUserPopoverOpen(false);
                        openNewOrder(null);
                      }}
                      className="w-full px-2.5 py-2 rounded-lg text-left text-[13px] font-medium text-[#0052FF] hover:bg-[#EFF4FF] dark:hover:bg-slate-800 flex items-center gap-2 cursor-pointer"
                    >
                      <Plus className="w-4 h-4" strokeWidth={1.75} />
                      <span>Novo pedido</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      setIsUserPopoverOpen(false);
                      void handleToggleSound();
                    }}
                    className="w-full px-2.5 py-2 rounded-lg text-left text-[13px] text-[#374151] dark:text-slate-200 hover:bg-[#F3F4F6] dark:hover:bg-slate-800 flex items-center gap-2 cursor-pointer"
                  >
                    {soundEnabled ? (
                      <Bell className="w-4 h-4 text-[#4B5563]" strokeWidth={1.75} />
                    ) : (
                      <BellOff className="w-4 h-4 text-[#4B5563]" strokeWidth={1.75} />
                    )}
                    <span>{soundEnabled ? 'Silenciar alertas' : 'Ativar som'}</span>
                  </button>
                  {canSeeSettings && (
                    <button
                      type="button"
                      onClick={() => {
                        setIsUserPopoverOpen(false);
                        navigateSettingsSub('aparencia');
                      }}
                      className="w-full px-2.5 py-2 rounded-lg text-left text-[13px] text-[#374151] dark:text-slate-200 hover:bg-[#F3F4F6] dark:hover:bg-slate-800 flex items-center gap-2 cursor-pointer"
                    >
                      <SlidersHorizontal className="w-4 h-4 text-[#4B5563]" strokeWidth={1.75} />
                      <span>Aparência e início</span>
                    </button>
                  )}
                  <div className="my-1 border-t border-[#F3F4F6] dark:border-slate-800" />
                  <button
                    type="button"
                    onClick={() => {
                      setIsUserPopoverOpen(false);
                      void handleLogout();
                    }}
                    className="w-full px-2.5 py-2 rounded-lg text-left text-[13px] text-[#DC2626] hover:bg-[#FEF2F2] dark:hover:bg-rose-950/40 flex items-center gap-2 cursor-pointer"
                  >
                    <LogOut className="w-4 h-4" strokeWidth={1.75} />
                    <span>Sair da conta</span>
                  </button>
                </div>
              )}
            </div>
          </div>
        </aside>

        {/* Camada 3: Área principal de conteúdo (bg-white rounded-tl-2xl) */}
        <div
          ref={setContentScrollEl}
          className="flex-1 min-w-0 flex flex-col bg-white dark:bg-slate-900 md:rounded-tl-2xl overflow-y-auto md:mt-2 shadow-[0_1px_2px_rgba(15,23,42,0.04)]"
        >
          {/* Faixa interna de assinatura/teste — somente quando a empresa estiver em teste */}
          {showTrialBlueStrip && (
            <div className="bg-[#0052FF] text-white px-4 py-2.5 flex items-center justify-between gap-3 shrink-0 md:rounded-tl-2xl">
              <div className="w-7 hidden sm:block shrink-0" />
              <div className="flex flex-wrap items-center justify-center gap-3 text-[13px]">
                <span className="tabular-nums text-center">
                  {subscriptionInfo.daysRemaining !== null
                    ? `Seu período de teste termina em ${subscriptionInfo.daysRemaining} ${
                        subscriptionInfo.daysRemaining === 1 ? 'dia' : 'dias'
                      }.`
                    : 'Seu período de teste está ativo.'}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    if (isAdmin && allowedTabs.includes('assinatura')) {
                      setActiveTab('assinatura');
                      if (typeof window !== 'undefined') {
                        try {
                          window.history.pushState({}, '', '/painel/assinatura');
                        } catch {
                          // ignora erro de history
                        }
                      }
                    } else if (isSuperAdmin) {
                      setActiveTab('saas');
                    } else {
                      toast('Solicite ao administrador da loja para ativar a assinatura.');
                    }
                  }}
                  className="bg-white text-[#111827] hover:bg-[#F9FAFB] rounded-lg px-3.5 py-1 text-[12px] font-medium transition-colors cursor-pointer whitespace-nowrap"
                >
                  Assinar agora
                </button>
              </div>
              <button
                type="button"
                onClick={() => setTrialBannerDismissed(true)}
                aria-label="Dispensar faixa de teste"
                className="w-7 h-7 rounded-md hover:bg-white/15 inline-flex items-center justify-center shrink-0 cursor-pointer transition-colors"
              >
                <X className="w-4 h-4" strokeWidth={1.75} />
              </button>
            </div>
          )}

          {/* Barra superior leve e limpa (controles operacionais reais + navegação mobile) */}
          <header
            className={`sticky top-0 z-20 w-full max-w-full bg-white/90 dark:bg-slate-900/90 backdrop-blur-md ${
              activeTab === 'inicio'
                ? 'border-b border-transparent'
                : 'border-b border-[#E5E7EB] dark:border-slate-800'
            }`}
          >
            <div className="max-w-7xl mx-auto px-3 md:px-6 lg:px-8 h-13 md:h-14 flex items-center justify-between gap-2 md:gap-3 min-w-0">
              {/* Mobile Brand: Hamburger + Nome da empresa */}
              <div className="flex md:hidden items-center gap-2 shrink-0 min-w-0">
                <button
                  type="button"
                  onClick={() => setIsMobileDrawerOpen(true)}
                  aria-label="Abrir menu"
                  title="Menu"
                  className="relative h-9 w-9 rounded-lg border border-[#E5E7EB] dark:border-slate-700 bg-white dark:bg-slate-800 text-[#111827] dark:text-white hover:bg-[#F3F4F6] inline-flex items-center justify-center shrink-0 cursor-pointer"
                >
                  <Menu className="w-4 h-4" strokeWidth={1.75} />
                  {analysisOrdersCount > 0 && (
                    <span className="absolute -top-1 -right-1 min-w-[16px] h-4 px-1 rounded-full bg-[#DC2626] text-white text-[9px] font-medium tabular-nums inline-flex items-center justify-center">
                      {analysisOrdersCount}
                    </span>
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab('inicio')}
                  className="inline-flex items-center gap-2 cursor-pointer min-w-0"
                >
                  <span className="w-7 h-7 rounded-full bg-[#0052FF] text-white text-[12px] font-semibold flex items-center justify-center shrink-0">
                    {companyInitial}
                  </span>
                  <span className="text-[14px] font-medium text-[#111827] dark:text-white truncate max-w-[140px]">
                    {companyDisplayName}
                  </span>
                </button>
              </div>

              {/* Desktop Context Title + Date Popover */}
              <div className="hidden md:flex items-center gap-3 min-w-0">
                {activeTab !== 'inicio' && (
                  <span className="text-[14px] font-medium text-[#111827] dark:text-white shrink-0">
                    {currentTabMeta}
                  </span>
                )}

                <div className="relative" ref={headerDatePopoverRef}>
                  <button
                    type="button"
                    onClick={() => setIsHeaderDatePopoverOpen((prev) => !prev)}
                    aria-expanded={isHeaderDatePopoverOpen}
                    aria-haspopup="dialog"
                    title="Filtrar ou navegar por data de entrega"
                    className={`inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg border text-[12px] font-medium transition-colors cursor-pointer whitespace-nowrap ${
                      globalOrderDateFilter
                        ? 'bg-[#EFF4FF] border-[#0052FF]/30 text-[#0052FF]'
                        : 'bg-white dark:bg-slate-900 border-[#E5E7EB] dark:border-slate-700 text-[#4B5563] dark:text-slate-300 hover:bg-[#F9FAFB]'
                    }`}
                  >
                    <Calendar className="w-3.5 h-3.5 shrink-0" strokeWidth={1.75} />
                    <span className="truncate max-w-[220px]">{headerDateCardLabel}</span>
                    <ChevronDown
                      className={`w-3.5 h-3.5 transition-transform shrink-0 ${
                        isHeaderDatePopoverOpen ? 'rotate-180' : ''
                      }`}
                      strokeWidth={1.75}
                    />
                  </button>

                  {isHeaderDatePopoverOpen && (
                    <div
                      role="dialog"
                      aria-label="Navegação por data"
                      className="absolute left-0 top-full mt-2 w-80 max-w-[calc(100vw-2rem)] max-h-[70vh] overflow-y-auto p-3.5 rounded-2xl bg-surface border border-border shadow-2xl z-50 space-y-3"
                    >
                      <div className="flex items-center justify-between gap-2 border-b border-border pb-2">
                        <span className="text-[11px] font-semibold uppercase tracking-wide text-muted">
                          Data dos Pedidos
                        </span>
                        <span className="text-[11px] font-semibold text-primary tabular-nums">
                          {globalOrderDateFilter
                            ? formatarDataBR(globalOrderDateFilter)
                            : 'Exibindo todos'}
                      </span>
                    </div>

                    <div className="grid grid-cols-2 gap-1.5">
                      <button
                        type="button"
                        onClick={() => {
                          setGlobalOrderDateFilter((prev) =>
                            shiftISO(prev || todayLocalISO, -1)
                          );
                          if (canSeeOrders && activeTab !== 'pedidos') {
                            setActiveTab('pedidos');
                          }
                        }}
                        className="h-9 px-2.5 rounded-xl bg-surface-2 border border-border hover:border-primary/40 text-xs font-semibold text-ink inline-flex items-center justify-center gap-1 cursor-pointer transition-colors"
                      >
                        <ChevronLeft className="w-3.5 h-3.5 shrink-0" />
                        <span>Dia Anterior</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          setGlobalOrderDateFilter((prev) =>
                            shiftISO(prev || todayLocalISO, 1)
                          );
                          if (canSeeOrders && activeTab !== 'pedidos') {
                            setActiveTab('pedidos');
                          }
                        }}
                        className="h-9 px-2.5 rounded-xl bg-surface-2 border border-border hover:border-primary/40 text-xs font-semibold text-ink inline-flex items-center justify-center gap-1 cursor-pointer transition-colors"
                      >
                        <span>Próximo Dia</span>
                        <ChevronRight className="w-3.5 h-3.5 shrink-0" />
                      </button>
                    </div>

                    <div className="grid grid-cols-2 gap-1.5">
                      <button
                        type="button"
                        onClick={() => {
                          setGlobalOrderDateFilter(todayLocalISO);
                          setIsHeaderDatePopoverOpen(false);
                          if (canSeeOrders && activeTab !== 'pedidos') {
                            setActiveTab('pedidos');
                          }
                        }}
                        className={`h-9 px-2.5 rounded-xl border text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors ${
                          globalOrderDateFilter === todayLocalISO
                            ? 'gema-gradient text-white border-transparent shadow-xs'
                            : 'bg-surface-2 border-border text-ink hover:border-primary/40'
                        }`}
                      >
                        <span>📅 Hoje</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          setGlobalOrderDateFilter(null);
                          setIsHeaderDatePopoverOpen(false);
                          if (canSeeOrders && activeTab !== 'pedidos') {
                            setActiveTab('pedidos');
                          }
                        }}
                        className={`h-9 px-2.5 rounded-xl border text-xs font-bold inline-flex items-center justify-center gap-1 cursor-pointer transition-colors ${
                          globalOrderDateFilter === null
                            ? 'gema-gradient text-white border-transparent shadow-xs'
                            : 'bg-surface-2 border-border text-ink hover:border-primary/40'
                        }`}
                      >
                        <span className="truncate">📋 Exibir Todos os Dias</span>
                      </button>
                    </div>

                    <div className="space-y-1">
                      <label
                        htmlFor="header-date-picker-input"
                        className="block text-[11px] font-bold uppercase text-muted"
                      >
                        Escolher Data Específica
                      </label>
                      <input
                        id="header-date-picker-input"
                        type="date"
                        value={globalOrderDateFilter || ''}
                        onChange={(e) => {
                          const val = e.target.value || null;
                          setGlobalOrderDateFilter(val);
                          if (canSeeOrders && activeTab !== 'pedidos') {
                            setActiveTab('pedidos');
                          }
                        }}
                        className="w-full h-10 px-3 rounded-xl bg-surface-2 border border-border text-base sm:text-sm font-medium text-ink outline-none focus:border-primary"
                      />
                    </div>
                  </div>
                )}
              </div>
            </div>

            {/* Right Controls */}
            <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
              {/* Alertas / Notificações e Som (Apenas Ícone: Bell / BellOff) */}
              {notifPermission !== 'granted' ? (
                <button
                  type="button"
                  onClick={() => void handleActivateNotifications()}
                  disabled={requestingNotif}
                  title="Ativar notificações e som"
                  aria-label="Ativar notificações e som"
                  className="h-9 w-9 md:h-[38px] md:w-[38px] rounded-xl bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/40 text-amber-700 dark:text-amber-300 inline-flex items-center justify-center shrink-0 cursor-pointer transition-colors disabled:opacity-60"
                >
                  <BellOff className="w-4 h-4 shrink-0" />
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => void handleToggleSound()}
                  title={
                    soundEnabled
                      ? 'Alertas ativos — toque para silenciar'
                      : 'Alertas silenciados — toque para ativar'
                  }
                  aria-label={soundEnabled ? 'Alertas ativos' : 'Alertas silenciados'}
                  className={`h-9 w-9 md:h-[38px] md:w-[38px] rounded-xl border inline-flex items-center justify-center shrink-0 cursor-pointer transition-colors ${
                    soundEnabled
                      ? 'bg-emerald-500/12 border-emerald-500/35 text-emerald-600 dark:text-emerald-400 hover:bg-emerald-500/20'
                      : 'bg-surface-2 border-border text-muted hover:text-ink'
                  }`}
                >
                  {soundEnabled ? (
                    <Bell className="w-4 h-4 shrink-0" />
                  ) : (
                    <BellOff className="w-4 h-4 shrink-0" />
                  )}
                </button>
              )}

              {/* GPS Em Operação (OFF cinza | ON verde pulsante | ERRO âmbar) */}
              {canOperateGps && (
                <button
                  type="button"
                  onClick={() => {
                    routeGps.toggle();
                    setShowGpsPromptBanner(false);
                  }}
                  title={
                    routeGps.status === 'on'
                      ? `GPS Em Operação: ON${
                          routeGps.accuracyMeters !== null
                            ? ` (±${routeGps.accuracyMeters}m${
                                routeGps.waitingPrecision ? ' — aguardando ≤100m' : ''
                              })`
                            : ' (obtendo sinal...)'
                        } — toque para desligar`
                      : routeGps.status === 'error'
                        ? `GPS Em Operação: ERRO — ${routeGps.errorMsg || 'toque para tentar novamente'}`
                        : 'GPS Em Operação: OFF — toque para ativar'
                  }
                  aria-label={
                    routeGps.status === 'on'
                      ? 'GPS em operação ativo'
                      : routeGps.status === 'error'
                        ? 'GPS em operação com erro'
                        : 'GPS em operação desligado'
                  }
                  className={`relative h-9 md:h-[38px] ${
                    (routeGps.status === 'on' && routeGps.accuracyMeters !== null) ||
                    routeGps.status === 'error'
                      ? 'px-2.5 gap-1.5'
                      : 'w-9 md:w-[38px]'
                  } rounded-xl border inline-flex items-center justify-center shrink-0 cursor-pointer transition-colors ${
                    routeGps.status === 'on'
                      ? 'bg-emerald-500/15 border-emerald-500/45 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/25'
                      : routeGps.status === 'error'
                        ? 'bg-amber-500/15 border-amber-500/45 text-amber-700 dark:text-amber-300 hover:bg-amber-500/25'
                        : 'bg-surface-2 border-border text-muted hover:text-ink'
                  }`}
                >
                  {routeGps.status === 'on' && (
                    <span className="relative flex h-2 w-2 shrink-0">
                      <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-500 opacity-75" />
                      <span className="relative inline-flex rounded-full h-2 w-2 bg-emerald-500" />
                    </span>
                  )}
                  <Navigation className="w-4 h-4 shrink-0" />
                  {routeGps.status === 'on' && routeGps.accuracyMeters !== null && (
                    <span className="hidden sm:inline text-[10px] font-mono-num font-bold leading-none">
                      ±{routeGps.accuracyMeters}m
                    </span>
                  )}
                  {routeGps.status === 'error' && (
                    <span className="hidden sm:inline text-[10px] font-mono-num font-bold leading-none">
                      {routeGps.errorStatus ? `ERR ${routeGps.errorStatus}` : 'ERRO'}
                    </span>
                  )}
                </button>
              )}

              {isAdmin && (
                <div className="relative hidden md:block" ref={closingAlertsMenuRef}>
                  <button
                    type="button"
                    onClick={() => setIsClosingAlertsOpen((v) => !v)}
                    title="Alertas de Fechamento Semanal"
                    aria-label="Alertas de Fechamento Semanal"
                    className={`relative min-h-[38px] min-w-[38px] px-2.5 rounded-xl border text-xs font-semibold inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                      adminClosingAlerts.length > 0
                        ? 'bg-amber-500/15 border-amber-500/45 text-amber-800 dark:text-amber-200 hover:bg-amber-500/25'
                        : 'bg-surface border-border text-ink hover:bg-surface-2'
                    }`}
                  >
                    <ClipboardCheck className="w-4 h-4 shrink-0" />
                    <span className="hidden lg:inline">Fechamentos</span>
                    {adminClosingAlerts.length > 0 && (
                      <span className="min-w-[18px] h-[18px] px-1 rounded-full bg-rose-600 text-white text-[10px] font-extrabold inline-flex items-center justify-center">
                        {adminClosingAlerts.length}
                      </span>
                    )}
                  </button>

                  {isClosingAlertsOpen && (
                    <div className="absolute right-0 mt-2 w-80 max-w-[92vw] max-h-[70vh] overflow-y-auto rounded-2xl bg-surface border border-border gema-elevated-shadow z-50">
                      <div className="px-3 py-2.5 border-b border-border flex items-center justify-between gap-2 bg-surface-2/70">
                        <span className="text-xs font-bold text-ink">
                          Fechamentos Semanais
                        </span>
                        {adminClosingAlerts.some((a) => !a.notificado_admin) && (
                          <button
                            type="button"
                            onClick={async () => {
                              const ids = adminClosingAlerts
                                .filter((a) => !a.notificado_admin)
                                .map((a) => a.id);
                              await marcarFechamentosNotificadosAdmin(ids);
                              await loadAdminClosingAlerts();
                              triggerRefresh();
                            }}
                            className="text-[11px] font-semibold text-primary hover:underline cursor-pointer"
                          >
                            Marcar vistos
                          </button>
                        )}
                      </div>

                      {adminClosingAlerts.length === 0 ? (
                        <p className="px-3 py-4 text-xs text-muted text-center">
                          Nenhuma pendência de revisão ou visto pendente.
                        </p>
                      ) : (
                        <ul className="divide-y divide-border max-h-64 overflow-y-auto">
                          {adminClosingAlerts.map((alertItem) => (
                            <li key={alertItem.id}>
                              <button
                                type="button"
                                onClick={async () => {
                                  if (!alertItem.notificado_admin) {
                                    await marcarFechamentosNotificadosAdmin([alertItem.id]);
                                    await loadAdminClosingAlerts();
                                  }
                                  setIsClosingAlertsOpen(false);
                                  setFinanceFocusTab({
                                    tab: 'vendedores',
                                    key: Date.now(),
                                  });
                                  setActiveTab('financeiro');
                                }}
                                className="w-full px-3 py-2.5 text-left hover:bg-surface-2/60 transition-colors cursor-pointer space-y-0.5"
                              >
                                <p className="text-xs font-bold text-ink leading-snug">
                                  {buildAdminClosingAlertText(alertItem)}
                                </p>
                                <p className="text-[10px] text-muted font-mono-num">
                                  {alertItem.qtd_pedidos} pedidos ·{' '}
                                  {formatBRL(alertItem.valor_comissao)} comissão
                                </p>
                              </button>
                            </li>
                          ))}
                        </ul>
                      )}

                      <div className="px-3 py-2 border-t border-border bg-surface-2/50">
                        <button
                          type="button"
                          onClick={() => {
                            setIsClosingAlertsOpen(false);
                            setFinanceFocusTab({ tab: 'vendedores', key: Date.now() });
                            setActiveTab('financeiro');
                          }}
                          className="w-full h-8 rounded-lg gema-gradient text-white text-xs font-bold cursor-pointer"
                        >
                          Abrir Vendedores &amp; Comissões
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )}

              {!isDriver && (
                <button
                  type="button"
                  onClick={() => setIsLiveChatOpen(true)}
                  title="Atendimento ao Vivo (Chat)"
                  aria-label="Atendimento ao Vivo"
                  className={`relative h-9 md:min-h-[38px] min-w-[36px] md:min-w-[38px] px-2.5 rounded-xl border text-xs font-semibold inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                    chatBadgeCount > 0
                      ? 'bg-rose-500/12 border-rose-500/40 text-rose-700 dark:text-rose-300 hover:bg-rose-500/20'
                      : 'bg-surface border-border text-ink hover:bg-surface-2'
                  }`}
                >
                  <MessageSquare className="w-4 h-4 shrink-0" />
                  <span className="hidden lg:inline">Chat</span>
                  {chatBadgeCount > 0 && (
                    <span className="relative flex items-center justify-center">
                      {hasUrgentChatCall && (
                        <span className="animate-ping absolute inline-flex h-4 w-4 rounded-full bg-rose-500 opacity-75" />
                      )}
                      <span className="relative min-w-[18px] h-[18px] px-1 rounded-full bg-rose-600 text-white text-[10px] font-extrabold inline-flex items-center justify-center">
                        {chatBadgeCount}
                      </span>
                    </span>
                  )}
                </button>
              )}

              <div className="hidden md:flex items-center gap-1.5 sm:gap-2 shrink-0">
                <PWAInstallButton />
              </div>

              {/* Botão rápido + Novo Pedido no desktop */}
              {canCreateOrders && (
                <button
                  type="button"
                  onClick={() => openNewOrder(null)}
                  className="hidden md:inline-flex items-center gap-1.5 h-8 px-3 rounded-lg bg-[#0052FF] hover:bg-[#0041CC] text-white text-[12px] font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0"
                >
                  <Plus className="w-4 h-4" strokeWidth={1.75} />
                  <span>Novo Pedido</span>
                </button>
              )}

              {isAdmin && (
                <button
                  type="button"
                  onClick={() => openSettingsTab('loja')}
                  className={`md:hidden h-9 w-9 rounded-xl border text-xs font-semibold inline-flex items-center justify-center whitespace-nowrap shrink-0 cursor-pointer ${
                    activeTab === 'configuracoes'
                      ? 'gema-gradient text-white border-transparent'
                      : 'bg-surface border-border text-ink hover:bg-surface-2'
                  }`}
                  aria-label="Configurações"
                  title="Configurações"
                >
                  <Settings className="w-4 h-4" />
                </button>
              )}

              <button
                type="button"
                onClick={() => void handleLogout()}
                title="Sair / Trocar Conta"
                aria-label="Sair / Trocar Conta"
                className="md:hidden h-9 w-9 rounded-xl border border-border bg-surface text-xs font-semibold text-muted hover:text-ink hover:bg-surface-2 inline-flex items-center justify-center whitespace-nowrap shrink-0 cursor-pointer"
              >
                <LogOut className="w-4 h-4" />
              </button>
            </div>
          </div>
        </header>

        {/* Main Content */}
        <main
          key={activeEmpresaId || 'no-tenant'}
          className={`flex-1 w-full max-w-7xl min-w-0 mx-auto px-3 py-3 sm:px-6 lg:px-8 sm:py-5 ${
            mobileNavItems.length > 1 || canCreateOrders
              ? 'pb-[calc(5.5rem+env(safe-area-inset-bottom,0px))] md:pb-8'
              : 'pb-6 md:pb-8'
          }`}
        >
          {/* Banner rápido: Ativar GPS Agora quando um pedido entra em_rota */}
          {canOperateGps && showGpsPromptBanner && routeGps.status === 'off' && (
            <div className="mb-3 p-3 rounded-2xl bg-emerald-500/12 border border-emerald-500/35 flex flex-wrap items-center justify-between gap-2.5">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-8 h-8 rounded-xl bg-emerald-600 text-white flex items-center justify-center shrink-0">
                  <Navigation className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <p className="text-xs font-extrabold text-emerald-800 dark:text-emerald-200 truncate">
                    {gpsPromptOrderName
                      ? `Pedido de ${gpsPromptOrderName} está em rota!`
                      : 'Pedido entrou em rota!'}
                  </p>
                  <p className="text-[11px] text-emerald-700/90 dark:text-emerald-300/90">
                    Ative o GPS para que o cliente acompanhe a entrega em tempo real na Loja Virtual.
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    routeGps.start(gpsPromptOrderId);
                    setShowGpsPromptBanner(false);
                  }}
                  className="h-8 px-3 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold cursor-pointer transition-colors"
                >
                  Ativar GPS Agora
                </button>
                <button
                  type="button"
                  onClick={() => setShowGpsPromptBanner(false)}
                  className="h-8 px-2.5 rounded-lg border border-emerald-500/30 text-emerald-800 dark:text-emerald-200 text-xs font-semibold hover:bg-emerald-500/10 cursor-pointer"
                >
                  Agora não
                </button>
              </div>
            </div>
          )}

          {activeTab === 'inicio' && (
            <NeutralHomeView
              currentUser={currentUser}
              empresaId={activeEmpresaId}
              empresaNome={activeEmpresa?.nome || null}
              refreshTrigger={refreshTrigger}
              canSeeFinance={canSeeFinance}
              canSeeOrders={canSeeOrders}
              canSeeDashboard={canSeeDashboard}
              onNavigateTarget={handleCommandNavigate}
              onOpenStartupSettings={
                canSeeSettings ? () => navigateSettingsSub('aparencia') : undefined
              }
            />
          )}

          {canSeeDashboard && (
            <div className={activeTab === 'painel' ? 'block' : 'hidden'}>
              <DashboardView
                refreshTrigger={refreshTrigger}
                currentUser={currentUser}
                onOpenNewOrder={() => openNewOrder(null)}
                onOpenOrders={(status) => {
                  if (canSeeOrders) {
                    if (status) {
                      setActiveOrderSubHint(status === 'analise' ? 'analise' : 'todos');
                      setOrderStatusFocus({ status, key: Date.now() });
                    }
                    setActiveTab('pedidos');
                  }
                }}
                onOpenFinance={
                  canSeeFinance ? () => setActiveTab('financeiro') : undefined
                }
                onOpenEarnings={
                  canSeeEarnings ? () => setActiveTab('ganhos') : undefined
                }
                onOpenResellers={() => {
                  if (canSeeClients) {
                    setClientsSubTab('revenda');
                    setClientsFilterRequest({ tab: 'revenda', key: Date.now() });
                    setActiveTab('clientes');
                  }
                }}
              />
            </div>
          )}

          {canSeeFinance && activeTab === 'financeiro' && (
            <FinanceView
              refreshTrigger={refreshTrigger}
              currentUser={currentUser}
              focusSubTabSignal={financeFocusTab}
              onOpenNewOrder={() => openNewOrder(null)}
              onDataChanged={triggerRefresh}
              onOpenResellers={() => {
                if (canSeeClients) {
                  setClientsSubTab('revenda');
                  setActiveTab('clientes');
                }
              }}
            />
          )}

          {canSeeOrders && activeTab === 'pedidos' && (
            <OrdersView
              refreshTrigger={refreshTrigger}
              currentUser={currentUser}
              orderFocus={orderFocus}
              statusFocus={orderStatusFocus}
              externalDateFilter={globalOrderDateFilter}
              onExternalDateFilterChange={setGlobalOrderDateFilter}
              onOpenNewOrder={() => openNewOrder(null)}
              onEditOrder={openEditOrder}
              onOrderUpdated={triggerRefresh}
              onOpenHistory={() => {
                if (canSeeHistory) setActiveTab('historico');
              }}
            />
          )}

          {canSeeHistory && activeTab === 'historico' && (
            <HistoryView
              refreshTrigger={refreshTrigger}
              currentUser={currentUser}
              onEditOrder={openEditOrder}
              onOrderUpdated={triggerRefresh}
              onBackToOrders={() => {
                if (canSeeOrders) setActiveTab('pedidos');
              }}
            />
          )}

          {canSeeProducts && activeTab === 'produtos' && (
            <ProductsView
              refreshTrigger={refreshTrigger}
              currentUser={currentUser}
              requestedTab={productsTabRequest}
              openCreateRequest={productCreateRequest}
              onCreateRequestHandled={handleProductCreateHandled}
              onProductsChanged={triggerRefresh}
            />
          )}

          {canSeeClients && activeTab === 'clientes' && (
            <ClientsView
              refreshTrigger={refreshTrigger}
              subTab={clientsSubTab}
              currentUser={currentUser}
              filterRequest={clientsFilterRequest}
              openCreateRequest={clientCreateRequest}
              onCreateRequestHandled={handleClientCreateHandled}
              onSubTabChange={(next) => {
                setClientsSubTab(next);
                setClientsFilterRequest({ tab: next, key: Date.now() });
              }}
              onStartOrderForClient={(client) => openNewOrder(client)}
              onClientsChanged={triggerRefresh}
            />
          )}

          {canSeeRemarketing && activeTab === 'remarketing' && (
            <RemarketingCrmView
              refreshTrigger={refreshTrigger}
              currentUser={currentUser}
              onOrderCreated={triggerRefresh}
            />
          )}

          {canSeeStorefrontHub && activeTab === 'loja_virtual' && (
            <StorefrontHubView
              currentUser={currentUser}
              refreshTrigger={refreshTrigger}
              onConfigChanged={triggerRefresh}
              onOpenProducts={() => setActiveTab('produtos')}
            />
          )}

          {isAdmin && activeTab === 'loja_online' && (
            <StorefrontAdminView
              section="loja"
              currentUser={currentUser}
              refreshTrigger={refreshTrigger}
              onOpenProducts={() => setActiveTab('produtos')}
            />
          )}

          {isAdmin && activeTab === 'agente_ia' && (
            <StorefrontAdminView
              section="ia"
              currentUser={currentUser}
              refreshTrigger={refreshTrigger}
            />
          )}

          {isAdmin && activeTab === 'links_vendedores' && (
            <StorefrontAdminView
              section="links"
              currentUser={currentUser}
              refreshTrigger={refreshTrigger}
            />
          )}

          {isSeller && activeTab === 'minha_loja' && (
            <StorefrontAdminView
              section="minha_loja"
              currentUser={currentUser}
              refreshTrigger={refreshTrigger}
            />
          )}

          {isAdmin && activeTab === 'equipe' && (
            <EquipeView
              refreshTrigger={refreshTrigger}
              currentUser={currentUser}
              onViewMemberOrders={() => {
                if (canSeeOrders) setActiveTab('pedidos');
              }}
              onViewMemberPerformance={(memberId) => openSellerPerformance(memberId)}
              onOpenNewMember={() => setActiveTab('equipe')}
              onTeamChanged={triggerRefresh}
            />
          )}

          {isAdmin && activeTab === 'vendedores_dashboard' && (
            <SellerPerformanceView
              refreshTrigger={refreshTrigger}
              currentUser={currentUser}
              initialSellerId={performanceFocusSellerId}
              onOpenMembers={() => setActiveTab('equipe')}
              onOpenClosings={openTeamClosingsShortcut}
              onDataChanged={triggerRefresh}
            />
          )}

          {isAdmin && activeTab === 'assinatura' && (
            <SubscriptionView refreshTrigger={refreshTrigger} />
          )}

          {isSuperAdmin && activeTab === 'saas' && (
            <SaasAdminView
              isSuperAdmin={isSuperAdmin}
              currentUserId={currentUser.id}
              refreshTrigger={refreshTrigger}
              onTenantSwitched={triggerRefresh}
            />
          )}

          {isSuperAdmin && activeTab === 'portal_parceiros' && (
            <PortalPartnersAdminView
              onTenantSwitched={triggerRefresh}
              onEnterDemoPartner={(store) => {
                const session = startDemoPartnerSession(store);
                setDemoPartnerSession(session);
              }}
            />
          )}

          {canSeeSettings && activeTab === 'configuracoes' && (
            <SettingsView
              currentUser={currentUser}
              requestedTab={settingsTabState}
              refreshTrigger={refreshTrigger}
              theme={theme}
              onToggleTheme={toggleTheme}
              onConfigChanged={triggerRefresh}
              notifPermission={notifPermission}
              requestingNotif={requestingNotif}
              iosNeedsInstall={isIosDevice() && !isStandalonePwa()}
              onActivateNotifications={() => void handleActivateNotifications()}
            />
          )}

          {canSeeEarnings && activeTab === 'ganhos' && (
            <SellerEarningsView
              refreshTrigger={refreshTrigger}
              currentUser={currentUser}
              onProfileUpdated={triggerRefresh}
              onOpenOrders={() => {
                if (canSeeOrders) setActiveTab('pedidos');
              }}
            />
          )}
        </main>
        </div>
      </div>

      {/* Mobile Slide-Over Drawer (clean light #EAECEF) */}
      {isMobileDrawerOpen && (
        <div
          className="md:hidden fixed inset-0 z-50 flex"
          role="dialog"
          aria-modal="true"
          aria-label="Menu de navegação"
        >
          <div
            className="fixed inset-0 bg-slate-900/40 backdrop-blur-[1px]"
            onClick={() => setIsMobileDrawerOpen(false)}
          />
          <aside className="relative z-10 w-[82vw] max-w-[280px] h-full bg-[#EAECEF] dark:bg-slate-950 text-[#0F172A] dark:text-white flex flex-col shadow-2xl">
            <div className="h-14 px-4 flex items-center justify-between border-b border-[#D1D5DB]/60 dark:border-slate-800 shrink-0">
              <div className="inline-flex items-center gap-2.5 min-w-0">
                <span className="w-7 h-7 rounded-full bg-[#0052FF] text-white text-[12px] font-semibold flex items-center justify-center shrink-0">
                  {companyInitial}
                </span>
                <span className="text-[14px] font-medium text-[#111827] dark:text-white truncate">
                  {companyDisplayName}
                </span>
              </div>
              <button
                type="button"
                onClick={() => setIsMobileDrawerOpen(false)}
                aria-label="Fechar menu"
                className="h-8 w-8 rounded-lg hover:bg-white/70 dark:hover:bg-slate-800 text-[#4B5563] dark:text-slate-300 inline-flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" strokeWidth={1.75} />
              </button>
            </div>

            <SidebarAccordionNav
              sections={sidebarSections}
              openKey={openAccordion}
              onToggleKey={handleToggleAccordion}
              onLeafClick={() => setIsMobileDrawerOpen(false)}
            />

            <div className="mt-auto p-3 border-t border-[#D1D5DB]/60 dark:border-slate-800 space-y-2 shrink-0">
              <div className="flex items-center gap-2.5 px-2">
                <div className="w-8 h-8 rounded-full bg-[#0052FF] text-white font-semibold text-xs flex items-center justify-center shrink-0">
                  {userInitials}
                </div>
                <div className="min-w-0">
                  <p className="text-[13px] font-medium text-[#111827] dark:text-white truncate">
                    {currentUser.nome}
                  </p>
                  <p className="text-[11px] text-[#6B7280] dark:text-slate-400 truncate tabular-nums">
                    {roleLabel}
                    {userShortId ? ` · ${userShortId}` : ''}
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={requestingNotif}
                onClick={() => {
                  void handleActivateNotifications();
                }}
                className="w-full h-9 rounded-lg bg-white dark:bg-slate-800 border border-[#E5E7EB] dark:border-slate-700 text-xs font-medium text-[#374151] dark:text-slate-200 inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
              >
                <Bell className="w-3.5 h-3.5 shrink-0" strokeWidth={1.75} />
                <span className="truncate">
                  {notifPermission === 'granted'
                    ? 'Atualizar Notificações'
                    : 'Ativar Notificações'}
                </span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setIsMobileDrawerOpen(false);
                  void handleLogout();
                }}
                className="w-full h-9 rounded-lg bg-white dark:bg-slate-800 border border-[#E5E7EB] dark:border-slate-700 text-xs font-medium text-[#DC2626] inline-flex items-center justify-center gap-2 cursor-pointer"
              >
                <LogOut className="w-3.5 h-3.5" strokeWidth={1.75} />
                <span>Sair da conta</span>
              </button>
            </div>
          </aside>
        </div>
      )}

      {/* Mobile Fixed Bottom Navigation Bar */}
      {(mobileNavItems.length > 1 || canCreateOrders) && (
        <nav
          aria-label="Navegação inferior"
          className={`md:hidden fixed bottom-0 left-0 right-0 z-40 bg-surface/95 backdrop-blur-md border-t border-border pb-safe transition-transform duration-[220ms] ease-[cubic-bezier(0.22,1,0.36,1)] will-change-transform ${
            isBottomNavHidden
              ? '[transform:translateY(100%)] pointer-events-none'
              : '[transform:translateY(0)]'
          }`}
        >
          {isSeller ? (
            <div className="flex items-center justify-around h-16 px-1 w-full max-w-full overflow-hidden">
              {desktopNavItems.map((item) => {
                const Icon = item.icon;
                const active = activeTab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setActiveTab(item.id)}
                    aria-label={item.label}
                    className={`min-h-[44px] min-w-0 flex-1 px-0.5 flex flex-col items-center justify-center gap-0.5 cursor-pointer ${
                      active ? 'text-primary' : 'text-muted'
                    }`}
                  >
                    <Icon className="w-[18px] h-[18px] shrink-0" />
                    <span className="text-[9.5px] sm:text-[10px] font-semibold tracking-tight truncate w-full text-center">
                      {item.mobileLabel || item.label}
                    </span>
                  </button>
                );
              })}
            </div>
          ) : (
            <div className="flex items-center justify-around h-16 px-2">
              {mobileNavItems.slice(0, 2).map((item) => {
                const Icon = item.icon;
                const active =
                  activeTab === item.id ||
                  (item.id === 'pedidos' && activeTab === 'historico') ||
                  (item.id === 'painel' && activeTab === 'financeiro');
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setActiveTab(item.id)}
                    className={`min-h-[44px] flex-1 flex flex-col items-center justify-center gap-0.5 whitespace-nowrap cursor-pointer ${
                      active ? 'text-primary' : 'text-muted'
                    }`}
                  >
                    <Icon className="w-5 h-5" />
                    <span className="text-[11px] font-semibold tracking-tight">
                      {item.label}
                    </span>
                  </button>
                );
              })}

              {canCreateOrders && (
                <div className="flex items-center justify-center px-1 -mt-3">
                  <button
                    type="button"
                    onClick={() => openNewOrder(null)}
                    className="min-h-[50px] min-w-[54px] px-3.5 rounded-2xl gema-gradient text-white shadow-lg shadow-[#4B0BDB]/30 flex flex-col items-center justify-center active:scale-95 transition-transform cursor-pointer"
                    aria-label="Novo Pedido"
                  >
                    <Plus className="w-5 h-5" />
                    <span className="text-[10px] font-bold leading-none mt-0.5 whitespace-nowrap">
                      Pedido
                    </span>
                  </button>
                </div>
              )}

              {mobileNavItems.slice(2, 4).map((item) => {
                const Icon = item.icon;
                const active = activeTab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setActiveTab(item.id)}
                    className={`min-h-[44px] flex-1 flex flex-col items-center justify-center gap-0.5 whitespace-nowrap cursor-pointer ${
                      active ? 'text-primary' : 'text-muted'
                    }`}
                  >
                    <Icon className="w-5 h-5" />
                    <span className="text-[11px] font-semibold tracking-tight">
                      {item.label}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </nav>
      )}

      {/* Botão Flutuante de IA (FAB) */}
      <button
        type="button"
        onClick={() => setIsCommandDrawerOpen(true)}
        aria-label="Abrir consulta rápida"
        title="Consulta rápida"
        className="fixed bottom-20 md:bottom-5 right-5 w-12 h-12 rounded-full bg-white dark:bg-slate-800 border border-gray-100 dark:border-slate-700 shadow-lg flex items-center justify-center hover:shadow-xl transition-shadow cursor-pointer z-40"
      >
        <Sparkles className="w-5 h-5 text-[#0052FF]" strokeWidth={1.75} />
      </button>

      {/* Modals & Drawers */}
      <CommandInsightsDrawer
        isOpen={isCommandDrawerOpen}
        onClose={() => setIsCommandDrawerOpen(false)}
        empresaId={activeEmpresaId}
        empresaNome={activeEmpresa?.nome || null}
        currentUser={currentUser}
        canSeeFinance={canSeeFinance}
        canSeeOrders={canSeeOrders}
        onNavigateTarget={handleCommandNavigate}
      />

      <NewOrderModal
        isOpen={isNewOrderOpen}
        preselectedClient={preselectedClient}
        editingOrder={editingOrder}
        currentUser={currentUser}
        onClose={() => {
          setIsNewOrderOpen(false);
          setEditingOrder(null);
        }}
        onOrderCreated={handleOrderCreated}
      />

      <OrderSuccessModal
        summary={createdOrderSummary}
        onClose={() => setCreatedOrderSummary(null)}
      />

      {!isDriver && (
        <LiveChatDrawer
          isOpen={isLiveChatOpen}
          onClose={() => setIsLiveChatOpen(false)}
          onConversationsUpdated={handleDrawerConversationsSync}
          onSelectedConversationChange={(id) => {
            activeDrawerConvIdRef.current = id;
          }}
        />
      )}
    </div>
  );
}
