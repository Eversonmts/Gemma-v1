import React, { useEffect, useState } from 'react';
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
  TeamRole,
  UsuarioEquipe,
} from './types/gema';

type AppTab = 'painel' | 'financeiro' | 'pedidos' | 'historico' | 'produtos' | 'clientes';

const LS_TEAM_USER_KEY = 'gema_team_user_v1';

function detectRequestedMode(): TeamRole | null {
  if (typeof window === 'undefined') return null;
  const path = window.location.pathname.toLowerCase();
  const params = new URLSearchParams(window.location.search);
  const modo = (params.get('modo') || '').toLowerCase();
  if (path.startsWith('/vendedor') || modo === 'vendedor') return 'vendedor';
  if (path.startsWith('/entregador') || modo === 'entregador') return 'entregador';
  return null;
}

function loadStoredUser(): UsuarioEquipe | null {
  try {
    const raw = window.localStorage.getItem(LS_TEAM_USER_KEY);
    return raw ? (JSON.parse(raw) as UsuarioEquipe) : null;
  } catch {
    return null;
  }
}

export default function App() {
  const [requestedMode, setRequestedMode] = useState<TeamRole | null>(() =>
    detectRequestedMode()
  );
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
    setCurrentUser(user);
    try {
      if (user) {
        window.localStorage.setItem(LS_TEAM_USER_KEY, JSON.stringify(user));
      } else {
        window.localStorage.removeItem(LS_TEAM_USER_KEY);
      }
    } catch {
      // ignore storage errors
    }
  };

  // Enforce driver view and tab access permissions whenever active user changes
  const isDriver = currentUser?.perfil === 'entregador';
  const canSeeFinance =
    !currentUser || currentUser.perfil === 'admin' || currentUser.ver_financeiro;

  useEffect(() => {
    if (isDriver) {
      setActiveTab('pedidos');
    } else if (activeTab === 'financeiro' && !canSeeFinance) {
      setActiveTab('painel');
    }
  }, [isDriver, canSeeFinance, activeTab]);

  // Require login gate when accessing /vendedor or /entregador without an authenticated user
  if (requestedMode && !currentUser) {
    return (
      <>
        <Toaster position="top-center" />
        <TeamLoginGate
          expectedMode={requestedMode}
          onAuthenticated={(user) => {
            persistUser(user);
            setActiveTab(user.perfil === 'entregador' ? 'pedidos' : 'painel');
          }}
          onExitToDefaultAdmin={() => {
            setRequestedMode(null);
            if (typeof window !== 'undefined') {
              window.history.replaceState({}, '', '/');
            }
          }}
        />
      </>
    );
  }

  const openNewOrder = (client: Cliente | null = null) => {
    setEditingOrder(null);
    setPreselectedClient(client);
    setIsNewOrderOpen(true);
  };

  const openEditOrder = (order: Pedido) => {
    setPreselectedClient(null);
    setEditingOrder(order);
    setIsNewOrderOpen(true);
  };

  const handleOrderCreated = (summary?: CreatedOrderSummary) => {
    triggerRefresh();
    if (summary) {
      setCreatedOrderSummary(summary);
    }
    if (!editingOrder) {
      setActiveTab('pedidos');
    }
  };

  const desktopNavItems: Array<{
    id: AppTab;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
  }> = isDriver
    ? [{ id: 'pedidos', label: 'Entregas do Dia', icon: Truck }]
    : [
        { id: 'painel', label: 'Painel', icon: BarChart3 },
        ...(canSeeFinance
          ? [{ id: 'financeiro' as const, label: 'Financeiro', icon: DollarSign }]
          : []),
        { id: 'pedidos', label: 'Pedidos', icon: Truck },
        { id: 'historico', label: 'Histórico', icon: History },
        { id: 'produtos', label: 'Produtos', icon: Package },
        { id: 'clientes', label: 'Clientes', icon: Users },
      ];

  const mobileNavItems: Array<{
    id: AppTab;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
  }> = [
    { id: 'painel', label: 'Painel', icon: BarChart3 },
    { id: 'pedidos', label: 'Pedidos', icon: Truck },
    { id: 'produtos', label: 'Produtos', icon: Package },
    { id: 'clientes', label: 'Clientes', icon: Users },
  ];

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
              onClick={() => setActiveTab(isDriver ? 'pedidos' : 'painel')}
              className="font-display text-xl font-extrabold tracking-tight text-primary whitespace-nowrap shrink-0 cursor-pointer"
            >
              Gema
            </button>

            {currentUser && (
              <span className="px-2 py-0.5 rounded-lg bg-slate-100 border border-border text-[11px] font-semibold text-ink truncate max-w-[140px]">
                {currentUser.nome}
              </span>
            )}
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
            {currentUser && (
              <button
                type="button"
                onClick={() => persistUser(null)}
                title="Sair do perfil"
                aria-label="Sair do perfil"
                className="min-h-[44px] px-3 rounded-xl border border-border bg-white text-xs font-semibold text-muted hover:text-ink hover:bg-slate-50 inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <LogOut className="w-4 h-4" />
                <span className="hidden sm:inline">Sair</span>
              </button>
            )}
            {!isDriver && (
              <button
                type="button"
                onClick={() => setIsSettingsOpen(true)}
                className="min-h-[44px] min-w-[44px] px-3 rounded-xl border border-border bg-white text-xs font-semibold text-ink hover:bg-slate-50 inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
                aria-label="Configurações"
              >
                <Settings className="w-4 h-4 text-muted" />
                <span className="hidden sm:inline">Configurações</span>
              </button>
            )}
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1 w-full max-w-6xl mx-auto px-4 sm:px-6 py-6 pb-24 md:pb-10">
        {!isDriver && (
          <div className={activeTab === 'painel' ? 'block' : 'hidden'}>
            <DashboardView
              refreshTrigger={refreshTrigger}
              currentUser={currentUser}
              onOpenNewOrder={() => openNewOrder(null)}
              onOpenOrders={() => setActiveTab('pedidos')}
              onOpenFinance={
                canSeeFinance ? () => setActiveTab('financeiro') : undefined
              }
              onOpenResellers={() => {
                setClientsSubTab('revenda');
                setActiveTab('clientes');
              }}
            />
          </div>
        )}

        {!isDriver && canSeeFinance && activeTab === 'financeiro' && (
          <FinanceView
            refreshTrigger={refreshTrigger}
            onOpenNewOrder={() => openNewOrder(null)}
            onDataChanged={triggerRefresh}
            onOpenResellers={() => {
              setClientsSubTab('revenda');
              setActiveTab('clientes');
            }}
          />
        )}

        {(isDriver || activeTab === 'pedidos') && (
          <OrdersView
            refreshTrigger={refreshTrigger}
            currentUser={currentUser}
            onOpenNewOrder={() => openNewOrder(null)}
            onEditOrder={openEditOrder}
            onOrderUpdated={triggerRefresh}
            onOpenHistory={() => setActiveTab('historico')}
          />
        )}

        {!isDriver && activeTab === 'historico' && (
          <HistoryView
            refreshTrigger={refreshTrigger}
            currentUser={currentUser}
            onEditOrder={openEditOrder}
            onOrderUpdated={triggerRefresh}
            onBackToOrders={() => setActiveTab('pedidos')}
          />
        )}

        {!isDriver && activeTab === 'produtos' && (
          <ProductsView
            refreshTrigger={refreshTrigger}
            onProductsChanged={triggerRefresh}
          />
        )}

        {!isDriver && activeTab === 'clientes' && (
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

      {/* Mobile Fixed Bottom Navigation Bar (hidden for driver single-screen focus) */}
      {!isDriver && (
        <nav
          aria-label="Navegação inferior"
          className="md:hidden fixed bottom-0 left-0 right-0 z-40 bg-white/95 backdrop-blur-md border-t border-border pb-safe"
        >
          <div className="grid grid-cols-5 items-center h-16 px-1">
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
                  className={`min-h-[44px] flex flex-col items-center justify-center gap-0.5 whitespace-nowrap shrink-0 cursor-pointer ${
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

            <div className="flex items-center justify-center">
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

            {mobileNavItems.slice(2, 4).map((item) => {
              const Icon = item.icon;
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveTab(item.id)}
                  className={`min-h-[44px] flex flex-col items-center justify-center gap-0.5 whitespace-nowrap shrink-0 cursor-pointer ${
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
        onSwitchUser={(user) => {
          persistUser(user);
          if (user?.perfil === 'entregador') {
            setActiveTab('pedidos');
          } else {
            setActiveTab('painel');
          }
        }}
      />
    </div>
  );
}
