import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowRight,
  Calendar,
  CheckCircle2,
  Clock,
  LogIn,
  LogOut,
  MapPin,
  Package,
  Search,
  Store,
  Truck,
  User,
  X,
} from 'lucide-react';
import toast from 'react-hot-toast';
import { formatBRL } from '../lib/format';
import { supabase } from '../lib/supabase';
import { applyGlobalLojakyIdentity } from '../lib/systemBranding';
import { getTrackedOrderStatusMeta } from '../lib/storefrontTracking';
import {
  authenticateDemoAccount,
  clearDemoCustomerSession,
  DEMO_CUSTOMERS,
  DEMO_PARTNER_STORES,
  DemoOrder,
  getDemoCustomerById,
  getDemoCustomerSession,
  getDemoOrders,
  getPortalOverrideForCompany,
  getSelectedPortalCity,
  PORTAL_CATEGORIES,
  PORTAL_CITIES,
  saveSelectedPortalCity,
  startDemoCustomerSession,
  startDemoPartnerSession,
  subscribePortalDemoState,
} from '../lib/portalDemoData';

interface PortalStoreCard {
  id: string;
  slug: string;
  nome: string;
  descricao: string;
  categoria: string;
  cidades_atendidas: string[];
  taxa_entrega_padrao: number;
  prazo_estimado: string;
  cor_primaria: string;
  cor_secundaria: string;
  logo_url: string | null;
  capa_url: string | null;
  ativo_no_portal: boolean;
  isDemo: boolean;
}

function getStoreInitials(name: string): string {
  return (
    name
      .trim()
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((w) => w[0]?.toUpperCase() || '')
      .join('') || 'LK'
  );
}

function formatOrderDateTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return `${d.toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' })} · ${d.toLocaleTimeString('pt-BR', {
    timeZone: 'America/Sao_Paulo',
    hour: '2-digit',
    minute: '2-digit',
  })}`;
}

export const PublicPortalView: React.FC = () => {
  const [selectedCity, setSelectedCity] = useState<string>(() => getSelectedPortalCity());
  const [selectedCategory, setSelectedCategory] = useState<string>('Todos');
  const [searchQuery, setSearchQuery] = useState('');
  const [realStores, setRealStores] = useState<PortalStoreCard[]>([]);
  const [loadingReal, setLoadingReal] = useState(true);
  const [stateVersion, setStateVersion] = useState(0);

  // Sessão demo de cliente
  const [customerSession, setCustomerSession] = useState(() => getDemoCustomerSession());
  const [isAccountModalOpen, setIsAccountModalOpen] = useState(false);
  const [orderStatusTab, setOrderStatusTab] = useState<'ativos' | 'todos'>('ativos');

  // Login modal
  const [loginEmail, setLoginEmail] = useState('');
  const [loginPassword, setLoginPassword] = useState('');
  const [loginError, setLoginError] = useState<string | null>(null);

  useEffect(() => {
    applyGlobalLojakyIdentity('Lojaky — Portal Local da sua Região');
    const unsub = subscribePortalDemoState(() => {
      setStateVersion((v) => v + 1);
      setCustomerSession(getDemoCustomerSession());
      setSelectedCity(getSelectedPortalCity());
    });
    return unsub;
  }, []);

  // Carrega empresas reais públicas (se disponíveis) sem jamais sobrescrever a identidade global Lojaky
  useEffect(() => {
    let active = true;
    setLoadingReal(true);

    const loadRealCompanies = async () => {
      try {
        const { data, error } = await supabase
          .from('empresas')
          .select(
            'id, nome, slug, logo_url, seo_imagem_url, cor_primaria, cor_secundaria, loja_descricao, seo_descricao, status_assinatura, excluida_em'
          )
          .is('excluida_em', null)
          .limit(30);
        if (!active || error || !Array.isArray(data)) {
          if (active) setRealStores([]);
          return;
        }
        const mapped: PortalStoreCard[] = data
          .filter((row: any) => row?.slug && row?.nome && row?.status_assinatura !== 'bloqueada')
          .map((row: any) => {
            const slug = String(row.slug).trim().toLowerCase();
            const ov = getPortalOverrideForCompany(slug);
            return {
              id: String(row.id),
              slug,
              nome: String(row.nome),
              descricao:
                String(row.loja_descricao || row.seo_descricao || '').trim() ||
                'Loja parceira com entrega na região.',
              categoria: ov.categoria,
              cidades_atendidas: ov.cidades_atendidas,
              taxa_entrega_padrao: slug.includes('caipira') ? 10 : 8,
              prazo_estimado: 'Entrega regional',
              cor_primaria: String(row.cor_primaria || '#166534'),
              cor_secundaria: String(row.cor_secundaria || '#0F3F26'),
              logo_url: row.logo_url || null,
              capa_url: row.seo_imagem_url || null,
              ativo_no_portal: ov.ativo_no_portal,
              isDemo: false,
            };
          });
        setRealStores(mapped);
      } catch {
        if (active) setRealStores([]);
      } finally {
        if (active) setLoadingReal(false);
      }
    };

    void loadRealCompanies();

    return () => {
      active = false;
    };
  }, [stateVersion]);

  const allPortalStores = useMemo<PortalStoreCard[]>(() => {
    const demoCards: PortalStoreCard[] = DEMO_PARTNER_STORES.map((store) => {
      const ov = getPortalOverrideForCompany(store.slug, {
        ativo_no_portal: store.ativo_no_portal,
        categoria: store.categoria,
        cidades_atendidas: store.cidades_atendidas,
      });
      return {
        id: store.id,
        slug: store.slug,
        nome: store.nome,
        descricao: store.descricao,
        categoria: ov.categoria,
        cidades_atendidas: ov.cidades_atendidas,
        taxa_entrega_padrao: store.taxa_entrega_padrao,
        prazo_estimado: store.prazo_estimado,
        cor_primaria: store.cor_primaria,
        cor_secundaria: store.cor_secundaria,
        logo_url: null,
        capa_url: null,
        ativo_no_portal: ov.ativo_no_portal,
        isDemo: true,
      };
    });

    const realSlugs = new Set(realStores.map((s) => s.slug));
    const filteredDemo = demoCards.filter((d) => !realSlugs.has(d.slug));
    return [...realStores, ...filteredDemo];
  }, [realStores, stateVersion]);

  const visibleStores = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const cityNorm = selectedCity.trim().toLowerCase();
    return allPortalStores.filter((store) => {
      if (!store.ativo_no_portal) return false;
      const servesCity = store.cidades_atendidas.some(
        (c) => c.trim().toLowerCase() === cityNorm
      );
      if (!servesCity) return false;
      if (selectedCategory !== 'Todos' && store.categoria !== selectedCategory) return false;
      if (!q) return true;
      const demoProdMatch = DEMO_PARTNER_STORES.find((d) => d.slug === store.slug)?.produtos.some(
        (p) => p.nome.toLowerCase().includes(q) || p.categoria.toLowerCase().includes(q)
      );
      return (
        store.nome.toLowerCase().includes(q) ||
        store.categoria.toLowerCase().includes(q) ||
        store.descricao.toLowerCase().includes(q) ||
        Boolean(demoProdMatch)
      );
    });
  }, [allPortalStores, selectedCity, selectedCategory, searchQuery]);

  const activeCustomer = useMemo(
    () => (customerSession ? getDemoCustomerById(customerSession.clienteId) : null),
    [customerSession]
  );

  const customerOrders = useMemo<DemoOrder[]>(() => {
    if (!customerSession) return [];
    return getDemoOrders({
      clienteId: customerSession.clienteId,
      telefone: customerSession.telefone,
    });
  }, [customerSession, stateVersion]);

  const activeOrders = useMemo(
    () =>
      customerOrders.filter(
        (o) => o.status === 'em_analise' || o.status === 'pendente' || o.status === 'em_rota'
      ),
    [customerOrders]
  );

  const displayedOrders =
    orderStatusTab === 'ativos' ? activeOrders : customerOrders;

  const handleCityChange = (city: string) => {
    setSelectedCity(city);
    saveSelectedPortalCity(city);
  };

  const handleLoginSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setLoginError(null);
    const result = authenticateDemoAccount(loginEmail, loginPassword);
    if (!result) {
      setLoginError('E-mail ou senha inválidos. Use um dos acessos demo abaixo para testar.');
      return;
    }
    if (result.kind === 'partner') {
      startDemoPartnerSession(result.store);
      toast.success(`Acessando painel demo: ${result.store.nome}`);
      window.location.href = '/';
      return;
    }
    const session = startDemoCustomerSession(result.customer);
    setCustomerSession(session);
    setLoginEmail('');
    setLoginPassword('');
    setOrderStatusTab('ativos');
    toast.success(`Bem-vindo(a), ${result.customer.nome}!`);
  };

  const handleQuickCustomerDemo = (email: string, password: string) => {
    const result = authenticateDemoAccount(email, password);
    if (result?.kind === 'customer') {
      const session = startDemoCustomerSession(result.customer);
      setCustomerSession(session);
      setLoginError(null);
      setOrderStatusTab('ativos');
      toast.success(`Entrou como ${result.customer.nome} (DEMO)`);
    }
  };

  const handleSignOutCustomer = () => {
    clearDemoCustomerSession();
    setCustomerSession(null);
    setIsAccountModalOpen(false);
    toast.success('Você saiu da sua conta.');
  };

  const categoryChips = ['Todos', ...PORTAL_CATEGORIES];

  return (
    <div
      className="min-h-screen bg-[#F6F7FA] text-[#14181F] flex flex-col"
      style={{ fontFamily: "'Plus Jakarta Sans', 'Inter', ui-sans-serif, system-ui, sans-serif" }}
    >
      {/* Cabeçalho Global Lojaky */}
      <header className="sticky top-0 z-30 bg-white/95 backdrop-blur-md border-b border-[#E6E9EF]">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-3">
          {/* Marca Lojaky */}
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-[#0052FF] to-[#4B0BDB] text-white font-extrabold text-sm flex items-center justify-center shadow-xs shrink-0">
              LK
            </div>
            <div className="min-w-0 leading-tight">
              <span className="block text-base font-extrabold tracking-tight text-[#0F172A]">
                Lojaky
              </span>
              <span className="hidden sm:block text-[10.5px] font-semibold text-[#64748B]">
                Portal Local
              </span>
            </div>
          </div>

          {/* Seletor de Cidade em Destaque */}
          <div className="flex items-center gap-1.5 min-w-0 bg-[#F1F4F9] hover:bg-[#E7ECF4] border border-[#DCE2EC] rounded-xl px-2.5 h-10 transition-colors">
            <MapPin className="w-4 h-4 text-[#0052FF] shrink-0" />
            <label htmlFor="portal-city-select" className="sr-only">
              Cidade selecionada
            </label>
            <select
              id="portal-city-select"
              value={selectedCity}
              onChange={(e) => handleCityChange(e.target.value)}
              className="bg-transparent text-xs sm:text-sm font-bold text-[#0F172A] focus:outline-none cursor-pointer pr-1 max-w-[140px] sm:max-w-none truncate"
            >
              {PORTAL_CITIES.map((city) => (
                <option key={city} value={city}>
                  {city}
                </option>
              ))}
            </select>
          </div>

          {/* Botão compacto Entrar / Minha conta */}
          <button
            type="button"
            onClick={() => setIsAccountModalOpen(true)}
            className={`h-10 px-3 sm:px-3.5 rounded-xl text-xs font-bold inline-flex items-center gap-2 shrink-0 cursor-pointer transition-colors ${
              customerSession
                ? 'bg-[#0F172A] text-white hover:bg-[#1E293B]'
                : 'bg-white border border-[#D4DAE4] text-[#0F172A] hover:bg-[#F8FAFC]'
            }`}
          >
            {customerSession ? (
              <>
                <span className="w-6 h-6 rounded-full bg-[#0052FF] text-white text-[10px] font-extrabold inline-flex items-center justify-center">
                  {getStoreInitials(customerSession.nome)}
                </span>
                <span className="hidden sm:inline max-w-[110px] truncate">
                  {customerSession.nome.split(' ')[0]}
                </span>
                {activeOrders.length > 0 && (
                  <span className="px-1.5 py-0.5 rounded-md bg-amber-400 text-[#0F172A] text-[10px] font-extrabold tabular-nums">
                    {activeOrders.length}
                  </span>
                )}
              </>
            ) : (
              <>
                <LogIn className="w-3.5 h-3.5 text-[#0052FF]" />
                <span>Entrar</span>
                <span className="hidden sm:inline text-[#64748B] font-medium">/ Minha conta</span>
              </>
            )}
          </button>
        </div>
      </header>

      {/* Hero Enxuto */}
      <section className="bg-gradient-to-b from-[#0F172A] via-[#132042] to-[#1A2A55] text-white">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 py-8 sm:py-11 space-y-5">
          <div className="max-w-2xl space-y-2">
            <p className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-blue-200">
              <MapPin className="w-3.5 h-3.5" />
              <span>Entregas em {selectedCity}</span>
            </p>
            <h1 className="text-2xl sm:text-4xl font-extrabold tracking-tight leading-tight">
              O comércio da sua região em um só lugar
            </h1>
            <p className="text-xs sm:text-sm text-slate-300 leading-relaxed">
              Escolha sua loja favorita, faça seu pedido em poucos cliques e acompanhe tudo em tempo real.
            </p>
          </div>

          {/* Barra de busca */}
          <div className="max-w-xl relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-4 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Buscar loja, pizza, gás, kit..."
              className="w-full h-12 pl-11 pr-4 rounded-2xl bg-white text-[#0F172A] placeholder:text-slate-400 text-sm font-medium shadow-lg focus:outline-none focus:ring-2 focus:ring-blue-400"
            />
          </div>

          {/* Chips horizontais de categoria */}
          <div className="flex items-center gap-2 overflow-x-auto pb-1">
            {categoryChips.map((cat) => {
              const active = selectedCategory === cat;
              return (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setSelectedCategory(cat)}
                  className={`h-9 px-4 rounded-xl text-xs font-bold shrink-0 cursor-pointer transition-colors border ${
                    active
                      ? 'bg-white text-[#0F172A] border-white shadow-xs'
                      : 'bg-white/10 text-slate-100 border-white/15 hover:bg-white/20'
                  }`}
                >
                  {cat}
                </button>
              );
            })}
          </div>
        </div>
      </section>

      {/* Grade de Parceiros */}
      <main className="flex-1 max-w-6xl w-full mx-auto px-4 sm:px-6 py-7 space-y-5">
        {customerSession && activeOrders.length > 0 && (
          <button
            type="button"
            onClick={() => {
              setOrderStatusTab('ativos');
              setIsAccountModalOpen(true);
            }}
            className="w-full h-11 px-4 rounded-2xl bg-amber-50 border border-amber-200 hover:bg-amber-100/80 text-amber-900 text-xs font-bold flex items-center justify-between gap-3 cursor-pointer transition-colors"
          >
            <span className="inline-flex items-center gap-2 truncate">
              <Truck className="w-4 h-4 text-amber-700 shrink-0" />
              <span className="truncate">
                Você tem{' '}
                {activeOrders.length === 1
                  ? '1 pedido em andamento'
                  : `${activeOrders.length} pedidos em andamento`}{' '}
                ({customerSession.nome.split(' ')[0]})
              </span>
            </span>
            <span className="inline-flex items-center gap-1 shrink-0 whitespace-nowrap">
              <span>Acompanhar</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </span>
          </button>
        )}

        <div className="flex items-end justify-between gap-3">
          <div>
            <h2 className="text-lg font-extrabold text-[#0F172A]">
              Lojas parceiras em {selectedCity}
            </h2>
            <p className="text-xs text-[#64748B]">
              {visibleStores.length}{' '}
              {visibleStores.length === 1 ? 'loja disponível' : 'lojas disponíveis'}
              {selectedCategory !== 'Todos' ? ` em ${selectedCategory}` : ''}
            </p>
          </div>
        </div>

        {loadingReal && visibleStores.length === 0 ? (
          <div className="py-16 flex flex-col items-center justify-center gap-3">
            <div className="w-7 h-7 border-2 border-[#0052FF] border-t-transparent rounded-full animate-spin" />
            <span className="text-xs font-semibold text-[#64748B]">
              Carregando lojas parceiras...
            </span>
          </div>
        ) : visibleStores.length === 0 ? (
          <div className="bg-white border border-[#E6E9EF] rounded-3xl p-10 text-center space-y-3">
            <div className="w-12 h-12 rounded-2xl bg-[#F1F4F9] text-[#64748B] flex items-center justify-center mx-auto">
              <Store className="w-6 h-6" />
            </div>
            <h3 className="text-sm font-extrabold text-[#0F172A]">
              Nenhuma loja encontrada para {selectedCity}
            </h3>
            <p className="text-xs text-[#64748B] max-w-sm mx-auto">
              Tente limpar a busca, trocar de categoria ou selecionar outra cidade no topo.
            </p>
            {(selectedCategory !== 'Todos' || searchQuery) && (
              <button
                type="button"
                onClick={() => {
                  setSelectedCategory('Todos');
                  setSearchQuery('');
                }}
                className="h-9 px-4 rounded-xl bg-[#0052FF] text-white text-xs font-bold cursor-pointer"
              >
                Limpar filtros
              </button>
            )}
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5">
            {visibleStores.map((store) => {
              const storeHref = `/lojavirtual/${encodeURIComponent(store.slug)}?origem=portal`;
              const coverStyle: React.CSSProperties = {
                backgroundImage: `radial-gradient(circle at 20% 25%, rgba(255,255,255,0.22) 0%, transparent 45%), linear-gradient(130deg, ${store.cor_primaria} 0%, ${store.cor_secundaria} 100%)`,
              };

              return (
                <article
                  key={store.id}
                  className="group bg-white border border-[#E6E9EF] hover:border-[#CBD5E1] rounded-3xl overflow-hidden shadow-[0_2px_12px_rgba(15,23,42,0.04)] hover:shadow-[0_10px_28px_rgba(15,23,42,0.08)] transition-all flex flex-col"
                >
                  {/* Capa da loja */}
                  <div className="relative h-28 w-full overflow-hidden" style={coverStyle}>
                    {store.capa_url && (
                      <img
                        src={store.capa_url}
                        alt={store.nome}
                        className="w-full h-full object-cover"
                      />
                    )}
                    <div className="absolute inset-0 bg-gradient-to-t from-black/35 via-transparent to-transparent" />
                    <div className="absolute top-3 left-3 flex items-center gap-1.5">
                      <span className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-white/90 text-emerald-800 backdrop-blur-xs">
                        Aberto
                      </span>
                      {store.isDemo && (
                        <span className="px-2 py-0.5 rounded-md text-[10px] font-extrabold bg-amber-300/95 text-amber-950">
                          DEMO
                        </span>
                      )}
                    </div>
                  </div>

                  {/* Corpo do card */}
                  <div className="px-5 pb-5 pt-0 flex-1 flex flex-col">
                    <div className="-mt-7 mb-3 flex items-end justify-between gap-2 relative z-10">
                      <div
                        className="w-14 h-14 rounded-2xl border-2 border-white shadow-md overflow-hidden flex items-center justify-center text-white font-extrabold text-base shrink-0"
                        style={{ backgroundColor: store.cor_primaria }}
                      >
                        {store.logo_url ? (
                          <img
                            src={store.logo_url}
                            alt={store.nome}
                            className="w-full h-full object-cover"
                          />
                        ) : (
                          getStoreInitials(store.nome)
                        )}
                      </div>
                      <span className="text-[11px] font-bold text-[#475569] bg-[#F1F5F9] px-2.5 py-1 rounded-lg">
                        {store.categoria}
                      </span>
                    </div>

                    <div className="space-y-1.5 flex-1">
                      <h3 className="text-base font-extrabold text-[#0F172A] leading-snug">
                        {store.nome}
                      </h3>
                      <p className="text-xs text-[#64748B] line-clamp-2 leading-relaxed">
                        {store.descricao}
                      </p>
                    </div>

                    <div className="mt-4 pt-3 border-t border-[#F1F5F9] flex items-center justify-between gap-2 text-[11px] font-semibold text-[#475569]">
                      <span className="inline-flex items-center gap-1">
                        <Truck className="w-3.5 h-3.5 text-[#0052FF]" />
                        <span>Entrega regional</span>
                      </span>
                      <span className="tabular-nums font-bold text-[#0F172A]">
                        {formatBRL(store.taxa_entrega_padrao)} · {store.prazo_estimado}
                      </span>
                    </div>

                    <a
                      href={storeHref}
                      className="mt-3.5 h-10 w-full rounded-xl bg-[#0F172A] hover:bg-[#0052FF] text-white text-xs font-extrabold inline-flex items-center justify-center gap-1.5 transition-colors"
                    >
                      <span>Abrir loja</span>
                      <ArrowRight className="w-3.5 h-3.5" />
                    </a>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </main>

      {/* Rodapé Lojaky */}
      <footer className="border-t border-[#E6E9EF] bg-white py-6 px-4 sm:px-6 mt-8">
        <div className="max-w-6xl mx-auto flex flex-col sm:flex-row items-center justify-between gap-3 text-xs text-[#64748B]">
          <p>
            <strong className="text-[#0F172A]">Lojaky</strong> · Portal local multi-tenant (lojaky.com.br)
          </p>
          <div className="flex items-center gap-4 font-semibold">
            <a href="/login" className="hover:text-[#0052FF] transition-colors">
              Sou lojista / Painel
            </a>
          </div>
        </div>
      </footer>

      {/* Modal Minha Conta / Meus Pedidos / Login Demo */}
      {isAccountModalOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/50 backdrop-blur-[2px] flex items-end sm:items-center justify-center p-0 sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Minha conta no Portal Lojaky"
          onClick={(e) => {
            if (e.target === e.currentTarget) setIsAccountModalOpen(false);
          }}
        >
          <div className="w-full sm:max-w-xl bg-white rounded-t-3xl sm:rounded-3xl border border-[#E6E9EF] shadow-2xl max-h-[90vh] flex flex-col overflow-hidden">
            <div className="px-5 py-4 border-b border-[#E6E9EF] flex items-center justify-between gap-3 bg-[#F8FAFC]">
              <div className="min-w-0">
                <h2 className="text-base font-extrabold text-[#0F172A] truncate">
                  {customerSession ? `Meus Pedidos · ${customerSession.nome}` : 'Entrar no Portal Lojaky'}
                </h2>
                <p className="text-[11px] text-[#64748B]">
                  {customerSession
                    ? activeCustomer?.endereco_resumo || customerSession.email
                    : 'Acompanhe todos os seus pedidos nas lojas parceiras.'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setIsAccountModalOpen(false)}
                className="w-8 h-8 rounded-full bg-white border border-[#E2E8F0] text-[#475569] hover:text-[#0F172A] inline-flex items-center justify-center cursor-pointer"
                aria-label="Fechar"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 overflow-y-auto space-y-4">
              {!customerSession ? (
                <>
                  <form onSubmit={handleLoginSubmit} className="space-y-3">
                    {loginError && (
                      <div className="px-3 py-2 rounded-xl bg-rose-50 border border-rose-200 text-xs font-semibold text-rose-800">
                        {loginError}
                      </div>
                    )}
                    <div className="space-y-1">
                      <label className="text-xs font-bold text-[#0F172A]">E-mail</label>
                      <input
                        type="email"
                        required
                        value={loginEmail}
                        onChange={(e) => setLoginEmail(e.target.value)}
                        placeholder="seu@email.com"
                        className="w-full h-11 px-3.5 rounded-xl border border-[#CBD5E1] text-sm focus:outline-none focus:border-[#0052FF]"
                      />
                    </div>
                    <div className="space-y-1">
                      <label className="text-xs font-bold text-[#0F172A]">Senha</label>
                      <input
                        type="password"
                        required
                        value={loginPassword}
                        onChange={(e) => setLoginPassword(e.target.value)}
                        placeholder="Sua senha"
                        className="w-full h-11 px-3.5 rounded-xl border border-[#CBD5E1] text-sm focus:outline-none focus:border-[#0052FF]"
                      />
                    </div>
                    <button
                      type="submit"
                      className="w-full h-11 rounded-xl bg-[#0052FF] hover:bg-[#0041CC] text-white text-sm font-extrabold cursor-pointer transition-colors"
                    >
                      Entrar
                    </button>
                  </form>

                  <div className="pt-3 border-t border-[#E6E9EF] space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-[11px] font-extrabold uppercase tracking-wider text-[#64748B]">
                        Contas de Demonstração (Teste rápido)
                      </p>
                      <span className="px-2 py-0.5 rounded-md bg-amber-100 text-amber-900 text-[10px] font-extrabold">
                        DEMO
                      </span>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      {DEMO_CUSTOMERS.map((c) => (
                        <button
                          key={c.id}
                          type="button"
                          onClick={() => handleQuickCustomerDemo(c.email, c.senha)}
                          className="p-3 rounded-xl border border-[#E2E8F0] hover:border-[#0052FF] hover:bg-blue-50/40 text-left space-y-0.5 cursor-pointer transition-colors"
                        >
                          <span className="flex items-center gap-1.5 text-xs font-extrabold text-[#0F172A]">
                            <User className="w-3.5 h-3.5 text-[#0052FF]" />
                            {c.nome}
                          </span>
                          <span className="block text-[11px] text-[#64748B] truncate">
                            {c.email}
                          </span>
                          <span className="block text-[10.5px] font-bold text-[#0052FF]">
                            Entrar como cliente →
                          </span>
                        </button>
                      ))}
                    </div>
                  </div>
                </>
              ) : (
                <>
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setOrderStatusTab('ativos')}
                        className={`h-8 px-3 rounded-lg text-xs font-bold border cursor-pointer ${
                          orderStatusTab === 'ativos'
                            ? 'bg-[#0F172A] text-white border-[#0F172A]'
                            : 'bg-white text-[#475569] border-[#E2E8F0]'
                        }`}
                      >
                        Em andamento ({activeOrders.length})
                      </button>
                      <button
                        type="button"
                        onClick={() => setOrderStatusTab('todos')}
                        className={`h-8 px-3 rounded-lg text-xs font-bold border cursor-pointer ${
                          orderStatusTab === 'todos'
                            ? 'bg-[#0F172A] text-white border-[#0F172A]'
                            : 'bg-white text-[#475569] border-[#E2E8F0]'
                        }`}
                      >
                        Todos ({customerOrders.length})
                      </button>
                    </div>
                    <button
                      type="button"
                      onClick={handleSignOutCustomer}
                      className="h-8 px-2.5 rounded-lg text-xs font-bold text-rose-700 hover:bg-rose-50 inline-flex items-center gap-1 cursor-pointer"
                    >
                      <LogOut className="w-3.5 h-3.5" />
                      <span>Sair</span>
                    </button>
                  </div>

                  {displayedOrders.length === 0 ? (
                    <div className="py-10 text-center space-y-2">
                      <Package className="w-8 h-8 text-[#94A3B8] mx-auto" />
                      <p className="text-xs font-bold text-[#475569]">
                        Nenhum pedido encontrado neste filtro.
                      </p>
                    </div>
                  ) : (
                    <div className="space-y-3">
                      {displayedOrders.map((ord) => {
                        const statusMeta = getTrackedOrderStatusMeta(ord.status);
                        const forecast =
                          ord.previsao_entrega_texto ||
                          (ord.status === 'em_analise'
                            ? 'Em análise para agendamento'
                            : ord.status === 'entregue'
                              ? 'Entregue'
                              : 'Previsão: a confirmar');

                        return (
                          <div
                            key={ord.id}
                            className="p-4 rounded-2xl border border-[#E6E9EF] bg-[#FAFBFD] space-y-2.5"
                          >
                            <div className="flex items-start justify-between gap-2">
                              <div className="min-w-0">
                                <div className="flex items-center gap-2 flex-wrap">
                                  <span className="text-xs font-extrabold text-[#0F172A] tabular-nums">
                                    #{ord.codigo_curto}
                                  </span>
                                  <span className="text-xs font-bold text-[#0052FF]">
                                    {ord.empresa_nome}
                                  </span>
                                  <span className="px-1.5 py-0.5 rounded bg-slate-200/70 text-[#475569] text-[10px] font-bold uppercase">
                                    {ord.canal === 'portal'
                                      ? 'Portal'
                                      : ord.canal === 'pdv'
                                        ? 'PDV'
                                        : 'Loja Virtual'}
                                  </span>
                                </div>
                                <p className="text-[11px] text-[#64748B] tabular-nums mt-0.5">
                                  {formatOrderDateTime(ord.created_at)}
                                </p>
                              </div>
                              <span
                                className={`px-2.5 py-0.5 rounded-md text-[11px] font-bold border shrink-0 ${statusMeta.badgeClass}`}
                              >
                                {statusMeta.label}
                              </span>
                            </div>

                            {ord.status === 'em_analise' && (
                              <div className="flex items-center gap-2 px-3 py-1.5 rounded-lg bg-amber-50 border border-amber-200 text-xs font-semibold text-amber-900">
                                <Clock className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                                <span>Pedido recebido! Ele está em análise pela loja.</span>
                              </div>
                            )}

                            <p className="text-xs text-[#334155] font-medium">
                              {ord.itens.map((it) => `${it.quantidade}x ${it.nome}`).join(', ')}
                            </p>

                            <div className="flex items-center justify-between gap-2 pt-2 border-t border-[#E6E9EF] text-xs">
                              <span className="inline-flex items-center gap-1.5 text-[#475569] font-semibold">
                                {ord.status === 'entregue' ? (
                                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                                ) : (
                                  <Calendar className="w-3.5 h-3.5 text-[#0052FF]" />
                                )}
                                <span>{forecast}</span>
                              </span>
                              <span className="tabular-nums text-sm font-extrabold text-[#15803D]">
                                {formatBRL(ord.valor_total)}
                              </span>
                            </div>

                            <p className="text-[11px] text-[#64748B] flex items-center gap-1">
                              <MapPin className="w-3 h-3 shrink-0" />
                              <span className="truncate">{ord.endereco_resumo}</span>
                            </p>
                          </div>
                        );
                      })}
                    </div>
                  )}

                  <div className="pt-2">
                    <button
                      type="button"
                      onClick={() => setIsAccountModalOpen(false)}
                      className="w-full h-10 rounded-xl border border-[#DCE2EC] bg-white hover:bg-[#F8FAFC] text-xs font-bold text-[#0F172A] cursor-pointer"
                    >
                      Voltar ao portal
                    </button>
                  </div>
                </>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
