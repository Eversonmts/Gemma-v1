import React, { useState } from 'react';
import { Toaster } from 'react-hot-toast';
import {
  BarChart3,
  History,
  Package,
  Plus,
  Settings,
  Truck,
  Users,
} from 'lucide-react';
import { DashboardView } from './pages/DashboardView';
import { OrdersView } from './pages/OrdersView';
import { HistoryView } from './pages/HistoryView';
import { ProductsView } from './pages/ProductsView';
import { ClientsView } from './pages/ClientsView';
import { NewOrderModal } from './components/NewOrderModal';
import { SettingsModal } from './components/SettingsModal';
import { OfflineIndicator, PWAInstallButton } from './components/PWAHelpers';
import { Cliente, ClientType, Pedido } from './types/gema';

type AppTab = 'painel' | 'pedidos' | 'historico' | 'produtos' | 'clientes';

export default function App() {
  const [activeTab, setActiveTab] = useState<AppTab>('painel');
  const [clientsSubTab, setClientsSubTab] = useState<ClientType>('final');
  const [refreshTrigger, setRefreshTrigger] = useState(0);

  const [isNewOrderOpen, setIsNewOrderOpen] = useState(false);
  const [preselectedClient, setPreselectedClient] = useState<Cliente | null>(null);
  const [editingOrder, setEditingOrder] = useState<Pedido | null>(null);
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);

  const triggerRefresh = () => setRefreshTrigger((n) => n + 1);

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

  const desktopNavItems: Array<{
    id: AppTab;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
  }> = [
    { id: 'painel', label: 'Painel', icon: BarChart3 },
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

      {/* Top Bar (3-zone contract: Wordmark — 5 Nav Links — Settings) */}
      <header className="bg-white border-b border-border">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 h-14 flex items-center justify-between gap-8">
          <button
            type="button"
            onClick={() => setActiveTab('painel')}
            className="font-display text-xl font-extrabold tracking-tight text-primary whitespace-nowrap shrink-0 cursor-pointer"
          >
            Gema
          </button>

          <nav className="hidden md:flex items-center gap-6" aria-label="Navegação principal">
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
              onClick={() => setIsSettingsOpen(true)}
              className="min-h-[44px] min-w-[44px] px-3 rounded-xl border border-border bg-white text-xs font-semibold text-ink hover:bg-slate-50 inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
              aria-label="Configurações"
            >
              <Settings className="w-4 h-4 text-muted" />
              <span className="hidden sm:inline">Configurações</span>
            </button>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1 w-full max-w-6xl mx-auto px-4 sm:px-6 py-6 pb-24 md:pb-10">
        <div className={activeTab === 'painel' ? 'block' : 'hidden'}>
          <DashboardView
            refreshTrigger={refreshTrigger}
            onOpenNewOrder={() => openNewOrder(null)}
            onDataChanged={triggerRefresh}
            onOpenResellers={() => {
              setClientsSubTab('revenda');
              setActiveTab('clientes');
            }}
          />
        </div>
        {activeTab === 'pedidos' && (
          <OrdersView
            refreshTrigger={refreshTrigger}
            onOpenNewOrder={() => openNewOrder(null)}
            onEditOrder={openEditOrder}
            onOrderUpdated={triggerRefresh}
            onOpenHistory={() => setActiveTab('historico')}
          />
        )}
        {activeTab === 'historico' && (
          <HistoryView
            refreshTrigger={refreshTrigger}
            onEditOrder={openEditOrder}
            onOrderUpdated={triggerRefresh}
            onBackToOrders={() => setActiveTab('pedidos')}
          />
        )}
        {activeTab === 'produtos' && (
          <ProductsView
            refreshTrigger={refreshTrigger}
            onProductsChanged={triggerRefresh}
          />
        )}
        {activeTab === 'clientes' && (
          <ClientsView
            refreshTrigger={refreshTrigger}
            subTab={clientsSubTab}
            onSubTabChange={setClientsSubTab}
            onStartOrderForClient={(client) => openNewOrder(client)}
            onClientsChanged={triggerRefresh}
          />
        )}
      </main>

      {/* Mobile Fixed Bottom Navigation Bar (4 Main Tabs + Quick Action "+ Novo Pedido") */}
      <nav
        aria-label="Navegação inferior"
        className="md:hidden fixed bottom-0 left-0 right-0 z-40 bg-white/95 backdrop-blur-md border-t border-border pb-safe"
      >
        <div className="grid grid-cols-5 items-center h-16 px-1">
          {mobileNavItems.slice(0, 2).map((item) => {
            const Icon = item.icon;
            const active =
              activeTab === item.id ||
              (item.id === 'pedidos' && activeTab === 'historico');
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
                <span className="text-[11px] font-semibold tracking-tight">{item.label}</span>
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
                <span className="text-[11px] font-semibold tracking-tight">{item.label}</span>
              </button>
            );
          })}
        </div>
      </nav>

      {/* Modals */}
      <NewOrderModal
        isOpen={isNewOrderOpen}
        preselectedClient={preselectedClient}
        editingOrder={editingOrder}
        onClose={() => {
          setIsNewOrderOpen(false);
          setEditingOrder(null);
        }}
        onOrderCreated={() => {
          triggerRefresh();
          if (!editingOrder) {
            setActiveTab('pedidos');
          }
        }}
      />

      <SettingsModal
        isOpen={isSettingsOpen}
        onClose={() => setIsSettingsOpen(false)}
        onConfigChanged={triggerRefresh}
      />
    </div>
  );
}
