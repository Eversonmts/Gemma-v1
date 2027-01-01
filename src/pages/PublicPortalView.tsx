import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowRight,
  Calendar,
  CheckCircle2,
  Clock,
  Eye,
  EyeOff,
  LogIn,
  LogOut,
  MapPin,
  Package,
  Phone,
  Search,
  Sparkles,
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
import {
  findAnyExistingLojakyCustomerSession,
  getTipoPreviewMeta,
  lookupLojakyCustomerByPhone,
  normalizeTipoPreview,
  portalListarParceiros,
  portalToggleParceiroCliente,
  readLocalPartnerVisibilityMap,
  saveLocalPartnerVisibility,
  type PortalParceiro,
} from '../lib/portalApi';
import { ParceiroPreviewModal } from '../components/portal/ParceiroPreviewModal';

interface ActivePortalUser {
  clienteId: string;
  nome: string;
  email: string;
  telefone: string;
  enderecoResumo?: string | null;
  source: 'lojaky_base' | 'demo';
}

const LOJAKY_PORTAL_BASE_USER_KEY = 'lojaky_portal_base_user_v1';

function readSavedBaseUser(): ActivePortalUser | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(LOJAKY_PORTAL_BASE_USER_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as ActivePortalUser;
    if (!parsed?.clienteId || !parsed?.nome) return null;
    return parsed;
  } catch {
    return null;
  }
}

function saveBaseUser(user: ActivePortalUser | null): void {
  if (typeof window === 'undefined') return;
  try {
    if (!user) {
      window.localStorage.removeItem(LOJAKY_PORTAL_BASE_USER_KEY);
    } else {
      window.localStorage.setItem(LOJAKY_PORTAL_BASE_USER_KEY, JSON.stringify(user));
    }
  } catch {
    // ignore
  }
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
  const [portalTab, setPortalTab] = useState<'meu_painel' | 'buscar_regiao'>('meu_painel');

  const [rpcStores, setRpcStores] = useState<PortalParceiro[]>([]);
  const [realStores, setRealStores] = useState<PortalParceiro[]>([]);
  const [loadingStores, setLoadingStores] = useState(true);
  const [stateVersion, setStateVersion] = useState(0);

  // Preview Modal
  const [previewParceiro, setPreviewParceiro] = useState<PortalParceiro | null>(null);

  // Usuário ativo: prioriza sessão real da base Lojaky (sem novo cadastro), depois sessão demo
  const [demoCustomerSession, setDemoCustomerSession] = useState(() => getDemoCustomerSession());
  const [baseUser, setBaseUser] = useState<ActivePortalUser | null>(() => {
    const existingSession = findAnyExistingLojakyCustomerSession();
    if (existingSession?.clienteId) {
      return {
        clienteId: existingSession.clienteId,
        nome: existingSession.nome || 'Cliente Lojaky',
        email: '',
        telefone: existingSession.telefone || '',
        enderecoResumo: existingSession.endereco
          ? `${existingSession.endereco.endereco}, ${existingSession.endereco.numero} · ${existingSession.endereco.bairro}, ${existingSession.endereco.cidade}`
          : null,
        source: 'lojaky_base',
      };
    }
    return readSavedBaseUser();
  });

  const activeUser = useMemo<ActivePortalUser | null>(() => {
    if (baseUser) return baseUser;
    if (demoCustomerSession) {
      const cust = getDemoCustomerById(demoCustomerSession.clienteId);
      return {
        clienteId: demoCustomerSession.clienteId,
        nome: demoCustomerSession.nome,
        email: demoCustomerSession.email,
        telefone: demoCustomerSession.telefone,
        enderecoResumo: cust?.endereco_resumo || null,
        source: 'demo',
      };
    }
    return null;
  }, [baseUser, demoCustomerSession]);

  // Mapa de visibilidade de parceiros para o cliente ativo
  const [visibilityMap, setVisibilityMap] = useState<Record<string, boolean>>({});
  const [togglingPartnerId, setTogglingPartnerId] = useState<string | null>(null);

  // Modal Minha Conta / Login
  const [isAccountModalOpen, setIsAccountModalOpen] = useState(false);
  const [orderStatusTab, setOrderStatusTab] = useState<'ativos' | 'todos'>('ativos');
  const [phoneLookup, setPhoneLookup] = useState('');
  const [phoneLoading, setPhoneLoading] = useState(false);
  const [loginEmail, setLoginEmail] = useState('');
  const [loginPassword, setLoginPassword] = useState('');
  const [loginError, setLoginError] = useState<string | null>(null);

  useEffect(() => {
    applyGlobalLojakyIdentity('Lojaky — Portal Local da sua Região');
    const unsub = subscribePortalDemoState(() => {
      setStateVersion((v) => v + 1);
      setDemoCustomerSession(getDemoCustomerSession());
      setSelectedCity(getSelectedPortalCity());
    });
    return unsub;
  }, []);

  // Sincroniza mapa de visibilidade quando troca usuário
  useEffect(() => {
    if (!activeUser?.clienteId) {
      setVisibilityMap({});
      return;
    }
    setVisibilityMap(readLocalPartnerVisibilityMap(activeUser.clienteId));
  }, [activeUser?.clienteId, stateVersion]);

  // Carrega parceiros via RPC oficial + empresas públicas (sem vazar identidade global)
  useEffect(() => {
    let active = true;
    setLoadingStores(true);

    const loadAllStores = async () => {
      try {
        const [rpcRes, empRes] = await Promise.all([
          portalListarParceiros(selectedCity),
          supabase
            .from('empresas')
            .select(
              'id, nome, slug, logo_url, seo_imagem_url, cor_primaria, cor_secundaria, loja_descricao, seo_descricao, status_assinatura, excluida_em'
            )
            .is('excluida_em', null)
            .limit(30),
        ]);

        if (!active) return;

        if (rpcRes.ok && Array.isArray(rpcRes.data)) {
          setRpcStores(rpcRes.data);
        } else {
          setRpcStores([]);
        }

        if (!empRes.error && Array.isArray(empRes.data)) {
          const mapped: PortalParceiro[] = empRes.data
            .filter((row: any) => row?.slug && row?.nome && row?.status_assinatura !== 'bloqueada')
            .map((row: any) => {
              const slug = String(row.slug).trim().toLowerCase();
              const ov = getPortalOverrideForCompany(slug);
              const tipo = normalizeTipoPreview(
                null,
                `${row.nome} ${ov.categoria} ${row.loja_descricao || ''}`
              );
              return {
                id: String(row.id),
                slug,
                nome: String(row.nome),
                tipo_preview: tipo,
                cidade_base: ov.cidades_atendidas[0] || 'Pinhais',
                cidades_atendidas: ov.cidades_atendidas,
                descricao_curta:
                  String(row.loja_descricao || row.seo_descricao || '').trim() ||
                  'Loja parceira com entrega na região.',
                taxa_entrega_padrao: slug.includes('caipira') ? 10 : 8,
                categoria: ov.categoria,
                prazo_estimado: 'Entrega regional',
                cor_primaria: String(row.cor_primaria || '#166534'),
                cor_secundaria: String(row.cor_secundaria || '#0F3F26'),
                logo_url: row.logo_url || null,
                capa_url: row.seo_imagem_url || null,
                ativo_no_portal: ov.ativo_no_portal,
                origem: 'empresa',
              };
            });
          setRealStores(mapped);
        } else {
          setRealStores([]);
        }
      } catch {
        if (active) {
          setRpcStores([]);
          setRealStores([]);
        }
      } finally {
        if (active) setLoadingStores(false);
      }
    };

    void loadAllStores();
    return () => {
      active = false;
    };
  }, [selectedCity, stateVersion]);

  const allPortalStores = useMemo<PortalParceiro[]>(() => {
    const seen = new Set<string>();
    const combined: PortalParceiro[] = [];

    for (const st of rpcStores) {
      if (!st.slug || seen.has(st.slug)) continue;
      seen.add(st.slug);
      combined.push(st);
    }

    for (const st of realStores) {
      if (!st.slug || seen.has(st.slug)) continue;
      seen.add(st.slug);
      combined.push(st);
    }

    for (const store of DEMO_PARTNER_STORES) {
      if (seen.has(store.slug)) continue;
      const ov = getPortalOverrideForCompany(store.slug, {
        ativo_no_portal: store.ativo_no_portal,
        categoria: store.categoria,
        cidades_atendidas: store.cidades_atendidas,
      });
      seen.add(store.slug);
      combined.push({
        id: store.id,
        slug: store.slug,
        nome: store.nome,
        tipo_preview: normalizeTipoPreview(null, `${store.nome} ${ov.categoria}`),
        cidade_base: ov.cidades_atendidas[0] || 'Pinhais',
        cidades_atendidas: ov.cidades_atendidas,
        descricao_curta: store.descricao,
        taxa_entrega_padrao: store.taxa_entrega_padrao,
        categoria: ov.categoria,
        prazo_estimado: store.prazo_estimado,
        cor_primaria: store.cor_primaria,
        cor_secundaria: store.cor_secundaria,
        logo_url: null,
        capa_url: null,
        ativo_no_portal: ov.ativo_no_portal,
        origem: 'demo',
      });
    }

    return combined;
  }, [rpcStores, realStores, stateVersion]);

  const isPartnerVisibleForUser = (store: PortalParceiro): boolean => {
    if (!activeUser) return true;
    if (typeof visibilityMap[store.id] === 'boolean') {
      return visibilityMap[store.id];
    }
    if (typeof store.visivel_cliente === 'boolean') {
      return store.visivel_cliente;
    }
    // Por padrão, exibe parceiros ativos no painel até que o cliente oculte
    return true;
  };

  // Parceiros disponíveis na cidade + filtro de categoria e busca
  const regionalStores = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const cityNorm = selectedCity.trim().toLowerCase();
    return allPortalStores.filter((store) => {
      if (!store.ativo_no_portal) return false;
      const servesCity =
        store.origem === 'rpc' ||
        store.cidades_atendidas.some((c) => c.trim().toLowerCase() === cityNorm) ||
        store.cidade_base.trim().toLowerCase() === cityNorm;
      if (!servesCity) return false;
      if (selectedCategory !== 'Todos' && store.categoria !== selectedCategory) return false;
      if (!q) return true;
      const demoProdMatch = DEMO_PARTNER_STORES.find((d) => d.slug === store.slug)?.produtos.some(
        (p) => p.nome.toLowerCase().includes(q) || p.categoria.toLowerCase().includes(q)
      );
      return (
        store.nome.toLowerCase().includes(q) ||
        store.categoria.toLowerCase().includes(q) ||
        store.descricao_curta.toLowerCase().includes(q) ||
        Boolean(demoProdMatch)
      );
    });
  }, [allPortalStores, selectedCity, selectedCategory, searchQuery]);

  const myPanelStores = useMemo(
    () => regionalStores.filter((s) => isPartnerVisibleForUser(s)),
    [regionalStores, visibilityMap, activeUser]
  );

  const displayedStores =
    portalTab === 'meu_painel' ? myPanelStores : regionalStores;

  const customerOrders = useMemo<DemoOrder[]>(() => {
    if (!activeUser) return [];
    return getDemoOrders({
      clienteId: activeUser.clienteId,
      telefone: activeUser.telefone,
    });
  }, [activeUser, stateVersion]);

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

  const handleTogglePartnerVisibility = async (store: PortalParceiro) => {
    if (!activeUser) {
      setIsAccountModalOpen(true);
      toast('Entre na sua conta para personalizar seu painel.', { icon: 'ℹ️' });
      return;
    }

    const currentlyVisible = isPartnerVisibleForUser(store);
    const nextVisivel = !currentlyVisible;
    setTogglingPartnerId(store.id);

    try {
      const rpcRes = await portalToggleParceiroCliente(
        activeUser.clienteId,
        store.id,
        nextVisivel
      );

      // Atualiza estado local em caso de sucesso ou para lojas demo/preview
      if (rpcRes.ok || store.origem === 'demo' || activeUser.source === 'demo') {
        const effective = rpcRes.ok ? rpcRes.data?.visivel ?? nextVisivel : nextVisivel;
        saveLocalPartnerVisibility(activeUser.clienteId, store.id, effective);
        setVisibilityMap((prev) => ({ ...prev, [store.id]: effective }));
        toast.success(
          effective
            ? `${store.nome} adicionado ao seu painel.`
            : `${store.nome} ocultado do seu painel.`
        );
      } else {
        toast.error(rpcRes.error || 'Não foi possível atualizar a visibilidade.');
      }
    } finally {
      setTogglingPartnerId(null);
    }
  };

  const handlePhoneBaseLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoginError(null);
    setPhoneLoading(true);
    try {
      const found = await lookupLojakyCustomerByPhone(phoneLookup);
      if (!found.found || !found.clienteId) {
        setLoginError(
          'Telefone não localizado na base Lojaky. Confira o DDD ou use uma conta demo abaixo.'
        );
        return;
      }
      const user: ActivePortalUser = {
        clienteId: found.clienteId,
        nome: found.nome || 'Cliente Lojaky',
        email: '',
        telefone: found.telefone || phoneLookup,
        enderecoResumo: found.enderecoResumo || null,
        source: 'lojaky_base',
      };
      clearDemoCustomerSession();
      saveBaseUser(user);
      setBaseUser(user);
      setDemoCustomerSession(null);
      setPhoneLookup('');
      setIsAccountModalOpen(false);
      if (found.cidade && PORTAL_CITIES.some((c) => c.toLowerCase() === found.cidade!.toLowerCase())) {
        handleCityChange(
          PORTAL_CITIES.find((c) => c.toLowerCase() === found.cidade!.toLowerCase())!
        );
      }
      toast.success(`Bem-vindo(a) de volta, ${user.nome}!`);
    } finally {
      setPhoneLoading(false);
    }
  };

  const handleLoginSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setLoginError(null);
    const result = authenticateDemoAccount(loginEmail, loginPassword);
    if (!result) {
      setLoginError('E-mail ou senha inválidos. Use seu telefone da base Lojaky ou um acesso demo.');
      return;
    }
    if (result.kind === 'partner') {
      startDemoPartnerSession(result.store);
      toast.success(`Acessando painel demo: ${result.store.nome}`);
      window.location.href = '/';
      return;
    }
    saveBaseUser(null);
    setBaseUser(null);
    const session = startDemoCustomerSession(result.customer);
    setDemoCustomerSession(session);
    setLoginEmail('');
    setLoginPassword('');
    setOrderStatusTab('ativos');
    toast.success(`Bem-vindo(a), ${result.customer.nome}!`);
  };

  const handleQuickCustomerDemo = (email: string, password: string) => {
    const result = authenticateDemoAccount(email, password);
    if (result?.kind === 'customer') {
      saveBaseUser(null);
      setBaseUser(null);
      const session = startDemoCustomerSession(result.customer);
      setDemoCustomerSession(session);
      setLoginError(null);
      setOrderStatusTab('ativos');
      toast.success(`Entrou como ${result.customer.nome} (DEMO)`);
    }
  };

  const handleSignOutCustomer = () => {
    clearDemoCustomerSession();
    saveBaseUser(null);
    setBaseUser(null);
    setDemoCustomerSession(null);
    setIsAccountModalOpen(false);
    toast.success('Você saiu da sua conta.');
  };

  const categoryChips = ['Todos', ...PORTAL_CATEGORIES];
  const hiddenCount = Math.max(0, regionalStores.length - myPanelStores.length);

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
              activeUser
                ? 'bg-[#0F172A] text-white hover:bg-[#1E293B]'
                : 'bg-white border border-[#D4DAE4] text-[#0F172A] hover:bg-[#F8FAFC]'
            }`}
          >
            {activeUser ? (
              <>
                <span className="w-6 h-6 rounded-full bg-[#0052FF] text-white text-[10px] font-extrabold inline-flex items-center justify-center">
                  {getStoreInitials(activeUser.nome)}
                </span>
                <span className="hidden sm:inline max-w-[110px] truncate">
                  {activeUser.nome.split(' ')[0]}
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
        <div className="max-w-6xl mx-auto px-4 sm:px-6 py-8 sm:py-10 space-y-5">
          <div className="max-w-2xl space-y-2">
            <p className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-blue-200">
              <MapPin className="w-3.5 h-3.5" />
              <span>Entregas em {selectedCity}</span>
            </p>
            <h1 className="text-2xl sm:text-4xl font-extrabold tracking-tight leading-tight">
              O comércio da sua região em um só lugar
            </h1>
            <p className="text-xs sm:text-sm text-slate-300 leading-relaxed">
              {activeUser
                ? `Olá, ${activeUser.nome.split(' ')[0]}! Gerencie as lojas do seu painel ou explore novos parceiros na região.`
                : 'Escolha sua loja favorita, personalize seu painel e acompanhe seus pedidos em tempo real.'}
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
        {activeUser && activeOrders.length > 0 && (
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
                ({activeUser.nome.split(' ')[0]})
              </span>
            </span>
            <span className="inline-flex items-center gap-1 shrink-0 whitespace-nowrap">
              <span>Acompanhar</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </span>
          </button>
        )}

        {/* Abas: Meu painel vs Buscar na região */}
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
          <div>
            <h2 className="text-lg font-extrabold text-[#0F172A]">
              {portalTab === 'meu_painel'
                ? `Meu painel em ${selectedCity}`
                : `Parceiros na região (${selectedCity})`}
            </h2>
            <p className="text-xs text-[#64748B]">
              {displayedStores.length}{' '}
              {displayedStores.length === 1 ? 'loja exibida' : 'lojas exibidas'}
              {selectedCategory !== 'Todos' ? ` em ${selectedCategory}` : ''}
              {portalTab === 'meu_painel' && hiddenCount > 0 && activeUser
                ? ` · ${hiddenCount} ${hiddenCount === 1 ? 'oculta' : 'ocultas'} do painel`
                : ''}
            </p>
          </div>

          <div className="inline-flex items-center gap-1.5 bg-white border border-[#DCE2EC] rounded-xl p-1 self-start sm:self-auto">
            <button
              type="button"
              onClick={() => setPortalTab('meu_painel')}
              className={`h-8 px-3 rounded-lg text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
                portalTab === 'meu_painel'
                  ? 'bg-[#0F172A] text-white'
                  : 'text-[#475569] hover:bg-[#F1F5F9]'
              }`}
            >
              <Sparkles className="w-3.5 h-3.5" />
              <span>Meu painel ({myPanelStores.length})</span>
            </button>
            <button
              type="button"
              onClick={() => setPortalTab('buscar_regiao')}
              className={`h-8 px-3 rounded-lg text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
                portalTab === 'buscar_regiao'
                  ? 'bg-[#0052FF] text-white'
                  : 'text-[#475569] hover:bg-[#F1F5F9]'
              }`}
            >
              <Search className="w-3.5 h-3.5" />
              <span>Buscar na região ({regionalStores.length})</span>
            </button>
          </div>
        </div>

        {loadingStores && displayedStores.length === 0 ? (
          <div className="py-16 flex flex-col items-center justify-center gap-3">
            <div className="w-7 h-7 border-2 border-[#0052FF] border-t-transparent rounded-full animate-spin" />
            <span className="text-xs font-semibold text-[#64748B]">
              Carregando lojas parceiras...
            </span>
          </div>
        ) : displayedStores.length === 0 ? (
          <div className="bg-white border border-[#E6E9EF] rounded-3xl p-10 text-center space-y-3">
            <div className="w-12 h-12 rounded-2xl bg-[#F1F4F9] text-[#64748B] flex items-center justify-center mx-auto">
              <Store className="w-6 h-6" />
            </div>
            <h3 className="text-sm font-extrabold text-[#0F172A]">
              {portalTab === 'meu_painel' && regionalStores.length > 0
                ? 'Nenhuma loja visível no seu painel'
                : `Nenhuma loja encontrada para ${selectedCity}`}
            </h3>
            <p className="text-xs text-[#64748B] max-w-sm mx-auto">
              {portalTab === 'meu_painel' && regionalStores.length > 0
                ? 'Use a aba "Buscar na região" para escolher quais parceiros aparecem no seu painel.'
                : 'Tente limpar a busca, trocar de categoria ou selecionar outra cidade no topo.'}
            </p>
            <div className="flex items-center justify-center gap-2 flex-wrap">
              {portalTab === 'meu_painel' && regionalStores.length > 0 && (
                <button
                  type="button"
                  onClick={() => setPortalTab('buscar_regiao')}
                  className="h-9 px-4 rounded-xl bg-[#0052FF] text-white text-xs font-bold cursor-pointer"
                >
                  Buscar na região
                </button>
              )}
              {(selectedCategory !== 'Todos' || searchQuery) && (
                <button
                  type="button"
                  onClick={() => {
                    setSelectedCategory('Todos');
                    setSearchQuery('');
                  }}
                  className="h-9 px-4 rounded-xl border border-[#DCE2EC] bg-white text-[#0F172A] text-xs font-bold cursor-pointer"
                >
                  Limpar filtros
                </button>
              )}
            </div>
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5">
            {displayedStores.map((store) => {
              const storeHref = `/lojavirtual/${encodeURIComponent(store.slug)}?origem=portal`;
              const visibleInPanel = isPartnerVisibleForUser(store);
              const tipoMeta = getTipoPreviewMeta(store.tipo_preview);
              const coverStyle: React.CSSProperties = {
                backgroundImage: `radial-gradient(circle at 20% 25%, rgba(255,255,255,0.22) 0%, transparent 45%), linear-gradient(130deg, ${store.cor_primaria} 0%, ${store.cor_secundaria} 100%)`,
              };

              return (
                <article
                  key={store.id}
                  className={`group bg-white border rounded-3xl overflow-hidden shadow-[0_2px_12px_rgba(15,23,42,0.04)] hover:shadow-[0_10px_28px_rgba(15,23,42,0.08)] transition-all flex flex-col ${
                    visibleInPanel
                      ? 'border-[#E6E9EF] hover:border-[#CBD5E1]'
                      : 'border-dashed border-[#CBD5E1] opacity-90'
                  }`}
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
                    <div className="absolute top-3 left-3 right-3 flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5">
                        <span className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-white/90 text-emerald-800 backdrop-blur-xs">
                          Aberto
                        </span>
                        {store.origem === 'demo' && (
                          <span className="px-2 py-0.5 rounded-md text-[10px] font-extrabold bg-amber-300/95 text-amber-950">
                            DEMO
                          </span>
                        )}
                      </div>
                      {activeUser && !visibleInPanel && (
                        <span className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-slate-900/80 text-white">
                          Oculta no painel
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
                      <span className="text-[10.5px] font-bold text-[#475569] bg-[#F1F5F9] px-2.5 py-1 rounded-lg">
                        {tipoMeta.label}
                      </span>
                    </div>

                    <div className="space-y-1.5 flex-1">
                      <h3 className="text-base font-extrabold text-[#0F172A] leading-snug">
                        {store.nome}
                      </h3>
                      <p className="text-xs text-[#64748B] line-clamp-2 leading-relaxed">
                        {store.descricao_curta}
                      </p>
                    </div>

                    <div className="mt-4 pt-3 border-t border-[#F1F5F9] flex items-center justify-between gap-2 text-[11px] font-semibold text-[#475569]">
                      <span className="inline-flex items-center gap-1">
                        <Truck className="w-3.5 h-3.5 text-[#0052FF]" />
                        <span>{store.cidade_base}</span>
                      </span>
                      <span className="tabular-nums font-bold text-[#0F172A]">
                        {formatBRL(store.taxa_entrega_padrao)} · {store.prazo_estimado}
                      </span>
                    </div>

                    {/* Botão de visibilidade na aba Buscar na região */}
                    {portalTab === 'buscar_regiao' && (
                      <button
                        type="button"
                        disabled={togglingPartnerId === store.id}
                        onClick={() => void handleTogglePartnerVisibility(store)}
                        className={`mt-3 h-9 w-full rounded-xl border text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-60 transition-colors ${
                          visibleInPanel
                            ? 'bg-emerald-50 border-emerald-200 text-emerald-800 hover:bg-emerald-100'
                            : 'bg-white border-[#CBD5E1] text-[#0F172A] hover:bg-[#F8FAFC]'
                        }`}
                      >
                        {visibleInPanel ? (
                          <>
                            <EyeOff className="w-3.5 h-3.5" />
                            <span>Ocultar do meu painel</span>
                          </>
                        ) : (
                          <>
                            <Eye className="w-3.5 h-3.5 text-[#0052FF]" />
                            <span>Mostrar no meu painel</span>
                          </>
                        )}
                      </button>
                    )}

                    <div className="mt-3 flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setPreviewParceiro(store)}
                        className="h-10 px-3.5 rounded-xl border border-[#DCE2EC] bg-white hover:bg-[#F8FAFC] text-[#0F172A] text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
                      >
                        <Eye className="w-3.5 h-3.5 text-[#0052FF]" />
                        <span>Prévia</span>
                      </button>
                      <a
                        href={storeHref}
                        className="flex-1 h-10 rounded-xl bg-[#0F172A] hover:bg-[#0052FF] text-white text-xs font-extrabold inline-flex items-center justify-center gap-1.5 transition-colors"
                      >
                        <span>Abrir loja</span>
                        <ArrowRight className="w-3.5 h-3.5" />
                      </a>
                    </div>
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

      {/* Modal de Prévia por Segmento */}
      <ParceiroPreviewModal
        parceiro={previewParceiro}
        clienteId={activeUser?.clienteId || null}
        onClose={() => setPreviewParceiro(null)}
      />

      {/* Modal Minha Conta / Meus Pedidos / Login Direto Base Lojaky */}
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
                  {activeUser ? `Minha conta · ${activeUser.nome}` : 'Entrar no Portal Lojaky'}
                </h2>
                <p className="text-[11px] text-[#64748B]">
                  {activeUser
                    ? activeUser.enderecoResumo || activeUser.telefone || activeUser.email
                    : 'Já é cliente Lojaky? Entre direto pelo seu telefone, sem novo cadastro.'}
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

            <div className="p-5 overflow-y-auto space-y-5">
              {!activeUser ? (
                <>
                  {loginError && (
                    <div className="px-3 py-2 rounded-xl bg-rose-50 border border-rose-200 text-xs font-semibold text-rose-800">
                      {loginError}
                    </div>
                  )}

                  {/* Acesso direto para quem já está na base Lojaky */}
                  <form
                    onSubmit={(e) => void handlePhoneBaseLogin(e)}
                    className="p-4 rounded-2xl border border-blue-200 bg-blue-50/50 space-y-3"
                  >
                    <div className="space-y-0.5">
                      <p className="text-xs font-extrabold text-[#0F172A] flex items-center gap-1.5">
                        <Phone className="w-3.5 h-3.5 text-[#0052FF]" />
                        <span>Já compro em uma loja Lojaky</span>
                      </p>
                      <p className="text-[11px] text-[#475569]">
                        Informe seu WhatsApp/telefone para entrar direto, sem criar novo cadastro.
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <input
                        type="tel"
                        required
                        value={phoneLookup}
                        onChange={(e) => setPhoneLookup(e.target.value)}
                        placeholder="(41) 99999-9999"
                        className="flex-1 h-10 px-3.5 rounded-xl bg-white border border-[#CBD5E1] text-sm focus:outline-none focus:border-[#0052FF]"
                      />
                      <button
                        type="submit"
                        disabled={phoneLoading}
                        className="h-10 px-4 rounded-xl bg-[#0052FF] hover:bg-[#0041CC] text-white text-xs font-extrabold shrink-0 cursor-pointer disabled:opacity-60"
                      >
                        {phoneLoading ? 'Buscando...' : 'Entrar direto'}
                      </button>
                    </div>
                  </form>

                  <form onSubmit={handleLoginSubmit} className="space-y-3">
                    <p className="text-[11px] font-extrabold uppercase tracking-wider text-[#64748B]">
                      Ou entrar com e-mail e senha
                    </p>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      <input
                        type="email"
                        required
                        value={loginEmail}
                        onChange={(e) => setLoginEmail(e.target.value)}
                        placeholder="seu@email.com"
                        className="w-full h-10 px-3.5 rounded-xl border border-[#CBD5E1] text-sm focus:outline-none focus:border-[#0052FF]"
                      />
                      <input
                        type="password"
                        required
                        value={loginPassword}
                        onChange={(e) => setLoginPassword(e.target.value)}
                        placeholder="Sua senha"
                        className="w-full h-10 px-3.5 rounded-xl border border-[#CBD5E1] text-sm focus:outline-none focus:border-[#0052FF]"
                      />
                    </div>
                    <button
                      type="submit"
                      className="w-full h-10 rounded-xl bg-[#0F172A] hover:bg-[#1E293B] text-white text-xs font-extrabold cursor-pointer transition-colors"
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
