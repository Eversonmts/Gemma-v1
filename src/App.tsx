import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Session } from '@supabase/supabase-js';
import { Toaster } from 'react-hot-toast';
import {
  BarChart3,
  DollarSign,
  History,
  LogOut,
  Package,
  Plus,
  Settings,
  Truck,
  Users,
} from 'lucide-react';
import { isSupabaseConfigured, supabase, supabaseConfigError } from './lib/supabase';
import { fetchAuthenticatedTeamProfile } from './lib/authProfile';
import { DashboardView } from './pages/DashboardView';
import { FinanceView } from './pages/FinanceView';
import { OrdersView } from './pages/OrdersView';
import { HistoryView } from './pages/HistoryView';
import { ProductsView } from './pages/ProductsView';
import { ClientsView } from './pages/ClientsView';
import { NewOrderModal } from './components/NewOrderModal';
import { OrderSuccessModal } from './components/OrderSuccessModal';
import { SettingsModal } from './components/SettingsModal';
import { TeamLoginGate } from './components/TeamLoginGate';
import {
  PasswordResetMode,
  PasswordResetView,
} from './components/PasswordResetView';
import { OfflineIndicator, PWAInstallButton } from './components/PWAHelpers';
import {
  extractSupabaseError,
  SupabaseErrorState,
} from './components/SupabaseErrorAlert';
import {
  Cliente,
  ClientType,
  CreatedOrderSummary,
  Pedido,
  UsuarioEquipe,
} from './types/gema';

type AppTab = 'painel' | 'financeiro' | 'pedidos' | 'historico' | 'produtos' | 'clientes';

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

function getAllowedTabs(user: UsuarioEquipe): AppTab[] {
  if (user.perfil === 'vendedor') {
    return ['painel', 'pedidos', 'historico', 'produtos', 'clientes'];
  }

  const tabs: AppTab[] = [];
  if (user.ver_dashboard) tabs.push('painel');
  if (user.ver_financeiro && user.perfil !== 'entregador') {
    tabs.push('financeiro');
  }
  if (
    user.criar_pedidos ||
    user.editar_pedidos ||
    user.excluir_pedidos ||
    user.mudar_status_entrega ||
    user.perfil === 'entregador'
  ) {
    tabs.push('pedidos');
  }
  if (user.ver_historico_geral) tabs.push('historico');
  if (user.ver_produtos) tabs.push('produtos');
  if (
    user.ver_todos_clientes ||
    user.cadastrar_clientes ||
    user.editar_clientes ||
    user.excluir_clientes ||
    user.gerenciar_fiado_revenda
  ) {
    tabs.push('clientes');
  }
  if (tabs.length === 0) tabs.push('pedidos');
  return tabs;
}

export default function App() {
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

  const [activeTab, setActiveTab] = useState<AppTab>('painel');
  const [clientsSubTab, setClientsSubTab] = useState<ClientType>('final');
  const [refreshTrigger, setRefreshTrigger] = useState(0);

  const [isNewOrderOpen, setIsNewOrderOpen] = useState(false);
  const [preselectedClient, setPreselectedClient] = useState<Cliente | null>(null);
  const [editingOrder, setEditingOrder] = useState<Pedido | null>(null);
  const [createdOrderSummary, setCreatedOrderSummary] =
    useState<CreatedOrderSummary | null>(null);
  const [orderFocus, setOrderFocus] = useState<{ date: string; key: number } | null>(null);
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);

  const mountedRef = useRef(true);
  const isPasswordRecoveryRef = useRef(
    INITIAL_RECOVERY_URL_INFO.hasRecoveryType || INITIAL_RECOVERY_URL_INFO.hasUrlError
  );
  const inFlightSyncRef = useRef<{
    token: string;
    promise: Promise<UsuarioEquipe | null>;
  } | null>(null);

  const triggerRefresh = () => setRefreshTrigger((n) => n + 1);

  const clearModalsAndSessionUser = useCallback(() => {
    setCurrentUser(null);
    setIsSettingsOpen(false);
    setIsNewOrderOpen(false);
    setEditingOrder(null);
    setPreselectedClient(null);
    setCreatedOrderSummary(null);
  }, []);

  const fetchAndValidateSessionProfile = useCallback(
    async (session: Session | null): Promise<UsuarioEquipe | null> => {
      const authUserId = session?.user?.id;
      if (!authUserId) {
        if (mountedRef.current) clearModalsAndSessionUser();
        return null;
      }

      try {
        const result = await fetchAuthenticatedTeamProfile();
        if (!mountedRef.current) return null;

        if (!result.ok || !result.profile) {
          await supabase.auth.signOut().catch(() => {});
          if (!mountedRef.current) return null;
          clearModalsAndSessionUser();
          const msg =
            result.message ||
            'Não foi possível validar seu perfil interno na equipe. Acesso bloqueado.';
          setAuthErrorMsg(msg);
          setAuthSupabaseError(
            result.error ? extractSupabaseError(result.error, msg) : null
          );
          return null;
        }

        setAuthErrorMsg(null);
        setAuthSupabaseError(null);
        setCurrentUser(result.profile);
        return result.profile;
      } catch (err: any) {
        await supabase.auth.signOut().catch(() => {});
        if (!mountedRef.current) return null;
        clearModalsAndSessionUser();
        setAuthErrorMsg('Erro ao validar perfil interno na equipe. Acesso bloqueado.');
        setAuthSupabaseError(
          extractSupabaseError(err, 'Erro ao consultar perfil interno')
        );
        return null;
      }
    },
    [clearModalsAndSessionUser]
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
          await syncSessionProfile(data.session);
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
        const { data } = await supabase.auth.getSession();
        if (!active) return;
        if (!data.session?.user?.id) {
          clearModalsAndSessionUser();
          return;
        }
        const result = await fetchAuthenticatedTeamProfile();
        if (!active) return;
        if (result.ok && result.profile) {
          setCurrentUser(result.profile);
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

  const handleLogout = async () => {
    setAuthErrorMsg(null);
    setAuthSupabaseError(null);
    try {
      await supabase.auth.signOut();
    } catch {
      // always clear local session state even if network signOut fails
    }
    clearModalsAndSessionUser();
  };

  const allowedTabs = useMemo(
    () => (currentUser ? getAllowedTabs(currentUser) : []),
    [currentUser]
  );

  // Keep activeTab strictly within the authenticated user's permitted tabs
  useEffect(() => {
    if (!currentUser) return;
    if (!allowedTabs.includes(activeTab)) {
      setActiveTab(allowedTabs[0] || 'pedidos');
    }
  }, [currentUser, allowedTabs, activeTab]);

  if (authLoading) {
    return (
      <div className="min-h-screen bg-canvas flex items-center justify-center p-4">
        <Toaster position="top-center" />
        <OfflineIndicator />
        <div className="bg-white border border-border rounded-2xl px-6 py-5 shadow-sm flex items-center gap-3">
          <div className="w-5 h-5 border-2 border-primary border-t-transparent rounded-full animate-spin shrink-0" />
          <span className="text-sm font-semibold text-ink">
            Verificando sessão...
          </span>
        </div>
      </div>
    );
  }

  if (recoveryMode !== 'none') {
    return (
      <>
        <Toaster position="top-center" />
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
        <Toaster position="top-center" />
        <OfflineIndicator />
        <TeamLoginGate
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

  const isAdmin = currentUser.perfil === 'admin';
  const isSeller = currentUser.perfil === 'vendedor';
  const canCreateOrders = Boolean(currentUser.criar_pedidos) || isSeller;
  const canSeeDashboard = allowedTabs.includes('painel');
  const canSeeFinance = allowedTabs.includes('financeiro');
  const canSeeOrders = allowedTabs.includes('pedidos');
  const canSeeHistory = allowedTabs.includes('historico');
  const canSeeProducts = allowedTabs.includes('produtos');
  const canSeeClients = allowedTabs.includes('clientes');

  const openNewOrder = (client: Cliente | null = null) => {
    if (!canCreateOrders) return;
    setEditingOrder(null);
    setPreselectedClient(client);
    setIsNewOrderOpen(true);
  };

  const openEditOrder = (order: Pedido) => {
    if (!currentUser.editar_pedidos && !isSeller) return;
    if (isSeller && order.vendedor_id !== currentUser.id) return;
    setPreselectedClient(null);
    setEditingOrder(order);
    setIsNewOrderOpen(true);
  };

  const handleOrderCreated = (summary?: CreatedOrderSummary) => {
    triggerRefresh();
    if (summary) {
      setCreatedOrderSummary(summary);
      if (summary.dataEntrega) {
        setOrderFocus({ date: summary.dataEntrega.slice(0, 10), key: Date.now() });
      }
    }
    if (!editingOrder && canSeeOrders) {
      setActiveTab('pedidos');
    }
  };

  const allNavDefs: Array<{
    id: AppTab;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
  }> = [
    { id: 'painel', label: 'Painel', icon: BarChart3 },
    { id: 'financeiro', label: 'Financeiro', icon: DollarSign },
    { id: 'pedidos', label: 'Pedidos', icon: Truck },
    { id: 'historico', label: 'Histórico', icon: History },
    { id: 'produtos', label: 'Produtos', icon: Package },
    { id: 'clientes', label: 'Clientes', icon: Users },
  ];

  const desktopNavItems = allNavDefs.filter((item) => allowedTabs.includes(item.id));
  const mobileNavItems = (
    [
      { id: 'painel', label: 'Painel', icon: BarChart3 },
      { id: 'pedidos', label: 'Pedidos', icon: Truck },
      { id: 'produtos', label: 'Produtos', icon: Package },
      { id: 'clientes', label: 'Clientes', icon: Users },
    ] as Array<{
      id: AppTab;
      label: string;
      icon: React.ComponentType<{ className?: string }>;
    }>
  ).filter((item) => allowedTabs.includes(item.id));

  return (
    <div className="min-h-screen w-full max-w-full overflow-x-hidden bg-canvas text-ink flex flex-col">
      <Toaster position="top-center" />
      <OfflineIndicator />

      {/* Top Bar */}
      <header className="w-full max-w-full bg-white border-b border-border">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 h-14 flex items-center justify-between gap-2 sm:gap-4 min-w-0">
          <div className="flex items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={() => setActiveTab(allowedTabs[0] || 'pedidos')}
              className="font-display text-xl font-extrabold tracking-tight text-primary whitespace-nowrap shrink-0 cursor-pointer"
            >
              Gema
            </button>

            <span className="px-2 py-0.5 rounded-lg bg-slate-100 border border-border text-[11px] font-semibold text-ink truncate max-w-[140px]">
              {currentUser.nome}
            </span>
          </div>

          <nav className="hidden md:flex items-center gap-5" aria-label="Navegação principal">
            {desktopNavItems.map((item) => {
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveTab(item.id)}
                  className={`min-h-[40px] px-1 text-sm font-semibold transition-colors whitespace-nowrap shrink-0 border-b-2 cursor-pointer ${
                    active
                      ? 'text-primary border-primary'
                      : 'text-muted border-transparent hover:text-ink'
                  }`}
                >
                  {item.label}
                </button>
              );
            })}
          </nav>

          <div className="flex items-center gap-2 shrink-0">
            <PWAInstallButton />
            <button
              type="button"
              onClick={() => void handleLogout()}
              title="Sair / Trocar Conta"
              aria-label="Sair / Trocar Conta"
              className="min-h-[44px] px-3 rounded-xl border border-border bg-white text-xs font-semibold text-muted hover:text-ink hover:bg-slate-50 inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <LogOut className="w-4 h-4" />
              <span className="hidden sm:inline">Sair / Trocar Conta</span>
            </button>
            {isAdmin && (
              <button
                type="button"
                onClick={() => setIsSettingsOpen(true)}
                className="min-h-[44px] min-w-[44px] px-3 rounded-xl border border-border bg-white text-xs font-semibold text-ink hover:bg-slate-50 inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
                aria-label="Configurações"
              >
                <Settings className="w-4 h-4 text-muted" />
                <span className="hidden sm:inline">Equipe & Auditoria</span>
              </button>
            )}
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1 w-full max-w-6xl min-w-0 mx-auto px-4 sm:px-6 py-6 pb-24 md:pb-10">
        {canSeeDashboard && (
          <div className={activeTab === 'painel' ? 'block' : 'hidden'}>
            <DashboardView
              refreshTrigger={refreshTrigger}
              currentUser={currentUser}
              onOpenNewOrder={() => openNewOrder(null)}
              onOpenOrders={() => {
                if (canSeeOrders) setActiveTab('pedidos');
              }}
              onOpenFinance={
                canSeeFinance ? () => setActiveTab('financeiro') : undefined
              }
              onOpenResellers={() => {
                if (canSeeClients) {
                  setClientsSubTab('revenda');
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
            onProductsChanged={triggerRefresh}
          />
        )}

        {canSeeClients && activeTab === 'clientes' && (
          <ClientsView
            refreshTrigger={refreshTrigger}
            subTab={clientsSubTab}
            currentUser={currentUser}
            onSubTabChange={setClientsSubTab}
            onStartOrderForClient={(client) => openNewOrder(client)}
            onClientsChanged={triggerRefresh}
          />
        )}
      </main>

      {/* Mobile Fixed Bottom Navigation Bar */}
      {(mobileNavItems.length > 1 || canCreateOrders) && (
        <nav
          aria-label="Navegação inferior"
          className="md:hidden fixed bottom-0 left-0 right-0 z-40 bg-white/95 backdrop-blur-md border-t border-border pb-safe"
        >
          {isSeller ? (
            <div className="flex items-center justify-around h-16 px-1">
              {desktopNavItems.map((item) => {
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
                    <span className="text-[10px] font-semibold tracking-tight">
                      {item.label}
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
                <div className="flex items-center justify-center px-1">
                  <button
                    type="button"
                    onClick={() => openNewOrder(null)}
                    className="min-h-[48px] min-w-[48px] px-3 rounded-2xl bg-primary text-white shadow-md flex flex-col items-center justify-center active:scale-95 transition-transform cursor-pointer"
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

      {/* Modals */}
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

      <SettingsModal
        isOpen={isSettingsOpen}
        currentUser={currentUser}
        onClose={() => setIsSettingsOpen(false)}
        onConfigChanged={triggerRefresh}
        onLogout={() => void handleLogout()}
      />
    </div>
  );
}
