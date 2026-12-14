import React, { useEffect, useMemo, useState } from 'react';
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
import { supabase } from './lib/supabase';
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
import { OfflineIndicator, PWAInstallButton } from './components/PWAHelpers';
import {
  Cliente,
  ClientType,
  CreatedOrderSummary,
  Pedido,
  UsuarioEquipe,
} from './types/gema';

type AppTab = 'painel' | 'financeiro' | 'pedidos' | 'historico' | 'produtos' | 'clientes';

const LS_AUTH_USER_KEY = 'gema_auth_user_v2';

function loadStoredUser(): UsuarioEquipe | null {
  try {
    const raw = window.localStorage.getItem(LS_AUTH_USER_KEY);
    return raw ? (JSON.parse(raw) as UsuarioEquipe) : null;
  } catch {
    return null;
  }
}

function getAllowedTabs(user: UsuarioEquipe): AppTab[] {
  const tabs: AppTab[] = [];
  if (user.ver_dashboard) tabs.push('painel');
  if (user.perfil === 'admin' && user.ver_financeiro) tabs.push('financeiro');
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
  const [currentUser, setCurrentUser] = useState<UsuarioEquipe | null>(() =>
    loadStoredUser()
  );

  const [activeTab, setActiveTab] = useState<AppTab>('painel');
  const [clientsSubTab, setClientsSubTab] = useState<ClientType>('final');
  const [refreshTrigger, setRefreshTrigger] = useState(0);

  const [isNewOrderOpen, setIsNewOrderOpen] = useState(false);
  const [preselectedClient, setPreselectedClient] = useState<Cliente | null>(null);
  const [editingOrder, setEditingOrder] = useState<Pedido | null>(null);
  const [createdOrderSummary, setCreatedOrderSummary] =
    useState<CreatedOrderSummary | null>(null);
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);

  const triggerRefresh = () => setRefreshTrigger((n) => n + 1);

  const persistUser = (user: UsuarioEquipe | null) => {
    if (user) {
      const sanitized = { ...user };
      delete sanitized.senha;
      setCurrentUser(sanitized);
      try {
        window.localStorage.setItem(LS_AUTH_USER_KEY, JSON.stringify(sanitized));
      } catch {
        // ignore storage errors
      }
    } else {
      setCurrentUser(null);
      try {
        window.localStorage.removeItem(LS_AUTH_USER_KEY);
      } catch {
        // ignore storage errors
      }
    }
  };

  // Re-verify active session & latest permissions from Supabase on mount / refresh
  useEffect(() => {
    if (!currentUser?.id) return;
    let active = true;
    const syncUser = async () => {
      try {
        const { data, error } = await supabase
          .from('usuarios_equipe')
          .select('*')
          .eq('id', currentUser.id)
          .eq('ativo', true)
          .maybeSingle();
        if (!active || error) return;
        if (!data) {
          persistUser(null);
          return;
        }
        const sanitized = { ...(data as UsuarioEquipe) };
        delete sanitized.senha;
        setCurrentUser(sanitized);
        try {
          window.localStorage.setItem(LS_AUTH_USER_KEY, JSON.stringify(sanitized));
        } catch {
          // ignore
        }
      } catch {
        // ignore sync failure offline
      }
    };
    syncUser();
    return () => {
      active = false;
    };
  }, [currentUser?.id, refreshTrigger]);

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

  // Unified Login Gate when not authenticated
  if (!currentUser) {
    return (
      <>
        <Toaster position="top-center" />
        <OfflineIndicator />
        <TeamLoginGate
          onAuthenticated={(user) => {
            persistUser(user);
            const nextAllowed = getAllowedTabs(user);
            setActiveTab(nextAllowed[0] || 'pedidos');
          }}
        />
      </>
    );
  }

  const isAdmin = currentUser.perfil === 'admin';
  const canCreateOrders = Boolean(currentUser.criar_pedidos);
  const canSeeDashboard = allowedTabs.includes('painel');
  const canSeeFinance = isAdmin && allowedTabs.includes('financeiro');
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
    if (!currentUser.editar_pedidos) return;
    if (currentUser.perfil === 'vendedor' && order.vendedor_id !== currentUser.id) return;
    setPreselectedClient(null);
    setEditingOrder(order);
    setIsNewOrderOpen(true);
  };

  const handleOrderCreated = (summary?: CreatedOrderSummary) => {
    triggerRefresh();
    if (summary) {
      setCreatedOrderSummary(summary);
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
    <div className="min-h-screen bg-canvas text-ink flex flex-col">
      <Toaster position="top-center" />
      <OfflineIndicator />

      {/* Top Bar */}
      <header className="bg-white border-b border-border">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 h-14 flex items-center justify-between gap-4">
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
              onClick={() => persistUser(null)}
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
      <main className="flex-1 w-full max-w-6xl mx-auto px-4 sm:px-6 py-6 pb-24 md:pb-10">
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
            onImmediateOrderCreated={handleOrderCreated}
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
        onLogout={() => persistUser(null)}
        onSwitchUser={(user) => {
          persistUser(user);
          if (user) {
            const nextAllowed = getAllowedTabs(user);
            setActiveTab(nextAllowed[0] || 'pedidos');
          }
        }}
      />
    </div>
  );
}
