import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Calendar,
  CheckCircle2,
  Clock,
  Eye,
  EyeOff,
  Heart,
  KeyRound,
  LogIn,
  LogOut,
  MapPin,
  Package,
  Phone,
  Search,
  Sparkles,
  Store,
  Truck,
  X,
} from 'lucide-react';
import toast from 'react-hot-toast';
import { formatBRL } from '../lib/format';
import { supabase } from '../lib/supabase';
import { applyGlobalLojakyIdentity } from '../lib/systemBranding';
import { getTrackedOrderStatusMeta } from '../lib/storefrontTracking';
import {
  clearDemoCustomerSession,
  DemoOrder,
  getDemoOrders,
  getPortalOverrideForCompany,
  getSelectedPortalCity,
  PORTAL_CATEGORIES,
  PORTAL_CITIES,
  saveSelectedPortalCity,
  startDemoPartnerSession,
  subscribePortalDemoState,
} from '../lib/portalDemoData';
import {
  authenticatePartnerBySimpleLogin,
  findAnyExistingLojakyCustomerSession,
  getTipoPreviewMeta,
  lookupLojakyCustomerByPhone,
  normalizePartnerLogin,
  normalizeTipoPreview,
  portalListarParceiros,
  portalListarPedidosClienteGlobal,
  portalToggleParceiroCliente,
  readLocalFavoriteStores,
  readLocalPartnerVisibilityMap,
  saveLocalPartnerVisibility,
  toggleLocalFavoriteStore,
  type PortalGlobalCustomerOrder,
  type PortalParceiro,
} from '../lib/portalApi';
import { readPartnerWorkspace } from '../lib/partnerConfigApi';
import { ParceiroPreviewModal } from '../components/portal/ParceiroPreviewModal';
import {
  clearGlobalCustomerSession,
  ensurePortalClienteUuid,
  formatGlobalAddressSummary,
  isValidUuid,
  pickPreferredCustomerName,
  portalIdentificarClientePorTelefone,
  readGlobalCustomerSession,
  subscribeGlobalCustomerSession,
  type GlobalCustomerSession,
} from '../lib/globalCustomerSso';

interface ActivePortalUser {
  clienteId: string;
  nome: string;
  email: string;
  telefone: string;
  enderecoResumo?: string | null;
}

const LOJAKY_PORTAL_BASE_USER_KEY = 'lojaky_portal_base_user_v2';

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
  const [storesError, setStoresError] = useState<string | null>(null);
  const [stateVersion, setStateVersion] = useState(0);

  // Preview Modal
  const [previewParceiro, setPreviewParceiro] = useState<PortalParceiro | null>(null);

  // Usuário ativo exclusivamente real (sessão global única Lojaky)
  const [baseUser, setBaseUser] = useState<ActivePortalUser | null>(() => {
    const globalSess = readGlobalCustomerSession();
    if (globalSess) {
      return {
        clienteId: globalSess.cliente_id || globalSess.id,
        nome: pickPreferredCustomerName(globalSess.nome) || 'Conta',
        email: '',
        telefone: globalSess.telefone,
        enderecoResumo:
          globalSess.endereco_resumo ||
          formatGlobalAddressSummary(globalSess.endereco_salvo),
      };
    }
    const existingSession = findAnyExistingLojakyCustomerSession();
    if (existingSession?.clienteId) {
      return {
        clienteId: existingSession.clienteId,
        nome: pickPreferredCustomerName(existingSession.nome) || 'Conta',
        email: '',
        telefone: existingSession.telefone || '',
        enderecoResumo: existingSession.endereco
          ? `${existingSession.endereco.endereco}, ${existingSession.endereco.numero} · ${existingSession.endereco.bairro}, ${existingSession.endereco.cidade}`
          : null,
      };
    }
    return readSavedBaseUser();
  });

  // Mapa de visibilidade de parceiros para o cliente ativo
  const [visibilityMap, setVisibilityMap] = useState<Record<string, boolean>>({});
  const [togglingPartnerId, setTogglingPartnerId] = useState<string | null>(null);

  // Modal Minha Conta / Login Cliente (Telefone) / Login Parceiro (Login + Senha 4–6 dígitos)
  const [isAccountModalOpen, setIsAccountModalOpen] = useState(false);
  const [orderStatusTab, setOrderStatusTab] = useState<'ativos' | 'historico' | 'lojas'>('ativos');
  const [remoteOrders, setRemoteOrders] = useState<PortalGlobalCustomerOrder[]>([]);
  const [loadingRemoteOrders, setLoadingRemoteOrders] = useState(false);
  const [favoriteStoreIds, setFavoriteStoreIds] = useState<string[]>([]);
  const [phoneLookup, setPhoneLookup] = useState('');
  const [phoneLoading, setPhoneLoading] = useState(false);
  const [partnerLogin, setPartnerLogin] = useState('');
  const [partnerSenha, setPartnerSenha] = useState('');
  const [partnerLoading, setPartnerLoading] = useState(false);
  const [loginError, setLoginError] = useState<string | null>(null);

  useEffect(() => {
    applyGlobalLojakyIdentity('Lojaky — Portal Local da sua Região');
    const unsubDemo = subscribePortalDemoState(() => {
      setStateVersion((v) => v + 1);
      setSelectedCity(getSelectedPortalCity());
    });
    const mapGlobalToUser = (sess: GlobalCustomerSession): ActivePortalUser => ({
      clienteId: sess.cliente_id || sess.id,
      nome: pickPreferredCustomerName(sess.nome) || 'Conta',
      email: '',
      telefone: sess.telefone,
      enderecoResumo:
        sess.endereco_resumo || formatGlobalAddressSummary(sess.endereco_salvo),
    });
    const unsubGlobal = subscribeGlobalCustomerSession((sess) => {
      if (sess) {
        const mapped = mapGlobalToUser(sess);
        saveBaseUser(mapped);
        setBaseUser(mapped);
      } else {
        saveBaseUser(null);
        setBaseUser(null);
      }
    });

    // Revalida nome/endereço canônico no banco (parceiro_portal.clientes) ao abrir o Portal
    const currentSess = readGlobalCustomerSession();
    const revalidatePhone = currentSess?.telefone_digits || currentSess?.telefone;
    if (revalidatePhone) {
      void portalIdentificarClientePorTelefone({
        telefone: revalidatePhone,
        nome: null,
        endereco_salvo: null,
        parceiro_id: null,
        preferRemoteName: true,
      });
    }

    return () => {
      unsubDemo();
      unsubGlobal();
    };
  }, []);

  useEffect(() => {
    if (!baseUser?.clienteId) {
      setVisibilityMap({});
      return;
    }
    setVisibilityMap(readLocalPartnerVisibilityMap(baseUser.clienteId));
  }, [baseUser?.clienteId, stateVersion]);

  // Carrega parceiros reais via RPC oficial + empresas ativas (zero dados fictícios)
  useEffect(() => {
    let active = true;
    setLoadingStores(true);
    setStoresError(null);

    const loadAllStores = async () => {
      try {
        const [rpcRes, empRes] = await Promise.all([
          portalListarParceiros(selectedCity),
          supabase
            .from('empresas')
            .select(
              'id, nome, slug, logo_url, favicon_url, seo_imagem_url, cor_primaria, cor_secundaria, loja_descricao, seo_descricao, status_assinatura, excluida_em'
            )
            .is('excluida_em', null)
            .limit(30),
        ]);

        if (!active) return;

        const errs: string[] = [];
        if (rpcRes.ok && Array.isArray(rpcRes.data)) {
          setRpcStores(rpcRes.data);
        } else {
          setRpcStores([]);
          if (rpcRes.error) errs.push(rpcRes.error);
        }

        if (!empRes.error && Array.isArray(empRes.data)) {
          const mapped: PortalParceiro[] = empRes.data
            .filter(
              (row: any) =>
                row?.slug && row?.nome && row?.status_assinatura !== 'bloqueada'
            )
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
                favicon_url: row.favicon_url || null,
                ativo_no_portal: ov.ativo_no_portal,
                origem: 'empresa',
              };
            });
          setRealStores(mapped);
        } else {
          setRealStores([]);
          if (empRes.error) errs.push(empRes.error.message);
        }

        if (errs.length > 0) {
          const msg = errs.join(' | ');
          setStoresError(msg);
          toast.error(msg);
        }
      } catch (err: any) {
        if (active) {
          const msg = err?.message || 'Erro ao carregar parceiros da região.';
          setStoresError(msg);
          setRpcStores([]);
          setRealStores([]);
          toast.error(msg);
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
      const ws = readPartnerWorkspace(st.id, {
        nome: st.nome,
        slug: st.slug,
        descricao: st.descricao_curta,
        tipo: st.tipo_preview,
      });
      combined.push({
        ...st,
        nome: ws.config.nome_exibicao || st.nome,
        descricao_curta: ws.config.descricao_completa || st.descricao_curta,
        logo_url: ws.config.logo_url || st.logo_url,
        capa_url: ws.config.capa_url || st.capa_url,
        favicon_url: ws.config.favicon_url || st.favicon_url,
      });
    }

    for (const st of realStores) {
      if (!st.slug || seen.has(st.slug)) continue;
      seen.add(st.slug);
      combined.push(st);
    }

    return combined;
  }, [rpcStores, realStores, stateVersion]);

  const isPartnerVisibleForUser = (store: PortalParceiro): boolean => {
    if (!baseUser) return true;
    if (typeof visibilityMap[store.id] === 'boolean') {
      return visibilityMap[store.id];
    }
    if (typeof store.visivel_cliente === 'boolean') {
      return store.visivel_cliente;
    }
    return true;
  };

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
      return (
        store.nome.toLowerCase().includes(q) ||
        store.categoria.toLowerCase().includes(q) ||
        store.descricao_curta.toLowerCase().includes(q)
      );
    });
  }, [allPortalStores, selectedCity, selectedCategory, searchQuery]);

  const myPanelStores = useMemo(
    () => regionalStores.filter((s) => isPartnerVisibleForUser(s)),
    [regionalStores, visibilityMap, baseUser]
  );

  const displayedStores =
    portalTab === 'meu_painel' ? myPanelStores : regionalStores;

  // Sincroniza favoritos e pedidos reais globais do cliente no parceiro_portal
  useEffect(() => {
    const key = baseUser?.clienteId || baseUser?.telefone || '';
    if (!key) {
      setFavoriteStoreIds([]);
      setRemoteOrders([]);
      return;
    }
    setFavoriteStoreIds(readLocalFavoriteStores(key));
  }, [baseUser?.clienteId, baseUser?.telefone, stateVersion]);

  useEffect(() => {
    if (!baseUser?.telefone) {
      setRemoteOrders([]);
      return;
    }
    let active = true;
    const pMap: Record<string, { nome: string; slug: string }> = {};
    allPortalStores.forEach((s) => {
      pMap[s.id] = { nome: s.nome, slug: s.slug };
    });
    setLoadingRemoteOrders(true);
    void portalListarPedidosClienteGlobal(baseUser.telefone, pMap)
      .then((res) => {
        if (!active) return;
        if (res.ok && Array.isArray(res.data)) {
          setRemoteOrders(res.data);
        }
      })
      .finally(() => {
        if (active) setLoadingRemoteOrders(false);
      });
    return () => {
      active = false;
    };
  }, [baseUser?.telefone, allPortalStores, isAccountModalOpen, stateVersion]);

  const customerOrders = useMemo<DemoOrder[]>(() => {
    if (!baseUser) return [];
    const localList = getDemoOrders({
      clienteId: baseUser.clienteId,
      telefone: baseUser.telefone,
    });
    const remoteMapped: DemoOrder[] = remoteOrders.map((r) => ({
      id: r.id,
      codigo_curto: r.codigo_entrega,
      codigo_entrega: r.codigo_entrega,
      empresa_id: r.parceiro_id,
      empresa_slug: r.parceiro_slug,
      empresa_nome: r.parceiro_nome,
      cliente_id: baseUser.clienteId,
      cliente_nome: baseUser.nome,
      cliente_telefone: baseUser.telefone,
      endereco_resumo: r.endereco_resumo,
      endereco_bairro: '',
      endereco_cidade: '',
      endereco_estado: '',
      forma_pagamento: r.forma_pagamento as any,
      canal: 'portal',
      status: r.status as any,
      itens: r.itens.map((it, idx) => ({
        produto_id: `${r.id}-it-${idx}`,
        nome: it.nome,
        quantidade: it.quantidade,
        preco_unitario: it.subtotal ? it.subtotal / Math.max(1, it.quantidade) : 0,
        subtotal: it.subtotal || 0,
      })),
      subtotal_produtos: r.total,
      taxa_entrega: 0,
      valor_total: r.total,
      observacoes: null,
      created_at: r.created_at,
    }));
    const map = new Map<string, DemoOrder>();
    localList.forEach((o) => map.set(o.id, o));
    remoteMapped.forEach((o) => {
      map.set(o.id, o);
    });
    return Array.from(map.values()).sort(
      (a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
    );
  }, [baseUser, remoteOrders, stateVersion]);

  const activeOrders = useMemo(
    () =>
      customerOrders.filter(
        (o) =>
          o.status === 'em_analise' ||
          o.status === 'em_producao' ||
          o.status === 'pronto' ||
          o.status === 'pendente' ||
          o.status === 'em_rota'
      ),
    [customerOrders]
  );

  const historyOrders = useMemo(
    () =>
      customerOrders.filter(
        (o) => o.status === 'entregue' || o.status === 'cancelado'
      ),
    [customerOrders]
  );

  const displayedOrders =
    orderStatusTab === 'ativos' ? activeOrders : orderStatusTab === 'historico' ? customerOrders : [];

  const handleToggleFavoriteStore = (store: PortalParceiro) => {
    const key = baseUser?.clienteId || baseUser?.telefone || '';
    if (!key) {
      setIsAccountModalOpen(true);
      toast('Entre na sua conta para favoritar lojas.', { icon: 'ℹ️' });
      return;
    }
    const next = toggleLocalFavoriteStore(key, store.id);
    setFavoriteStoreIds(next);
    const added = next.includes(store.id);
    toast.success(
      added
        ? `${store.nome} adicionada às favoritas!`
        : `${store.nome} removida das favoritas.`
    );
  };

  const handleCityChange = (city: string) => {
    setSelectedCity(city);
    saveSelectedPortalCity(city);
  };

  const handleTogglePartnerVisibility = async (store: PortalParceiro) => {
    if (!baseUser) {
      setIsAccountModalOpen(true);
      toast('Entre na sua conta para personalizar seu painel.', { icon: 'ℹ️' });
      return;
    }

    const currentlyVisible = isPartnerVisibleForUser(store);
    const nextVisivel = !currentlyVisible;
    setTogglingPartnerId(store.id);

    try {
      // Sempre garante o UUID real de parceiro_portal.clientes antes da FK
      const resolved = await ensurePortalClienteUuid({
        telefone: baseUser.telefone,
        nome: baseUser.nome,
      });
      if (!resolved.ok || !resolved.clienteId) {
        toast.error(
          resolved.error ||
            'Não foi possível validar sua conta no portal para ocultar/exibir esta loja.'
        );
        return;
      }

      let realClienteId = resolved.clienteId;
      if (realClienteId !== baseUser.clienteId) {
        const syncedUser = { ...baseUser, clienteId: realClienteId };
        saveBaseUser(syncedUser);
        setBaseUser(syncedUser);
      }

      let rpcRes = await portalToggleParceiroCliente(
        realClienteId,
        store.id,
        nextVisivel
      );

      // Se ocorrer erro de FK (cliente_parceiros_cliente_id_fkey), revalida UUID e tenta 1x
      if (
        !rpcRes.ok &&
        String(rpcRes.error || '').toLowerCase().includes('cliente_id_fkey')
      ) {
        const refreshed = await ensurePortalClienteUuid({
          telefone: baseUser.telefone,
          nome: baseUser.nome,
          forceRefresh: true,
        });
        if (refreshed.ok && refreshed.clienteId) {
          realClienteId = refreshed.clienteId;
          const syncedUser = { ...baseUser, clienteId: realClienteId };
          saveBaseUser(syncedUser);
          setBaseUser(syncedUser);
          rpcRes = await portalToggleParceiroCliente(
            realClienteId,
            store.id,
            nextVisivel
          );
        }
      }

      if (rpcRes.ok) {
        const effective = rpcRes.data?.visivel ?? nextVisivel;
        saveLocalPartnerVisibility(realClienteId, store.id, effective);
        setVisibilityMap((prev) => ({ ...prev, [store.id]: effective }));
        toast.success(
          effective
            ? `${store.nome} adicionada ao seu painel.`
            : `${store.nome} ocultada do seu painel.`
        );
      } else {
        toast.error(
          rpcRes.error || 'Não foi possível atualizar a visibilidade no Supabase.'
        );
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
      // SEMPRE resolve o UUID e nome canônico em parceiro_portal.clientes via RPC oficial (Portal geral: parceiro_id null)
      const ssoRes = await portalIdentificarClientePorTelefone({
        telefone: found.found && found.telefone ? found.telefone : phoneLookup,
        nome: found.found ? found.nome || null : null,
        parceiro_id: null,
        preferRemoteName: true,
        endereco_salvo: found.found
          ? {
              cidade: found.cidade || undefined,
              rua: found.enderecoResumo || undefined,
            }
          : null,
      });

      const resolvedSess = ssoRes.session;
      const realPortalUuid =
        resolvedSess?.id && isValidUuid(resolvedSess.id)
          ? resolvedSess.id
          : '';

      if (!realPortalUuid && !found.found) {
        setLoginError(
          ssoRes.error ||
            'Telefone não localizado na base Lojaky. Confira o DDD e tente novamente.'
        );
        return;
      }

      const canonicalName =
        pickPreferredCustomerName(
          resolvedSess?.nome,
          found.found ? found.nome : null
        ) || 'Conta';

      const user: ActivePortalUser = {
        // NUNCA gravar public.clientes.id ou auth.users.id no lugar do UUID do parceiro_portal
        clienteId: realPortalUuid || '',
        nome: canonicalName,
        email: '',
        telefone:
          resolvedSess?.telefone ||
          (found.found && found.telefone) ||
          phoneLookup,
        enderecoResumo:
          resolvedSess?.endereco_resumo ||
          formatGlobalAddressSummary(resolvedSess?.endereco_salvo || null) ||
          (found.found && found.enderecoResumo) ||
          null,
      };
      clearDemoCustomerSession();
      saveBaseUser(user);
      setBaseUser(user);
      setPhoneLookup('');
      setIsAccountModalOpen(false);
      const targetCity =
        found.cidade || resolvedSess?.endereco_salvo?.cidade || null;
      if (
        targetCity &&
        PORTAL_CITIES.some((c) => c.toLowerCase() === targetCity.toLowerCase())
      ) {
        handleCityChange(
          PORTAL_CITIES.find((c) => c.toLowerCase() === targetCity.toLowerCase())!
        );
      }
      toast.success(`Bem-vindo(a), ${user.nome}!`);
    } finally {
      setPhoneLoading(false);
    }
  };

  const handlePartnerSimpleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoginError(null);
    setPartnerLoading(true);
    try {
      const res = await authenticatePartnerBySimpleLogin(partnerLogin, partnerSenha);
      if (!res.ok || !res.data) {
        const msg = res.error || 'Login ou senha inválidos.';
        setLoginError(msg);
        toast.error(msg);
        return;
      }
      const cred = res.data;
      startDemoPartnerSession({
        id: cred.parceiro_id,
        slug: cred.slug,
        nome: cred.nome,
        login: cred.login,
        modoEspelhadoAdmin: false,
      });
      toast.success(`Acessando painel: ${cred.nome}`);
      window.location.href = '/';
    } finally {
      setPartnerLoading(false);
    }
  };

  const handleSignOutCustomer = () => {
    clearDemoCustomerSession();
    clearGlobalCustomerSession();
    saveBaseUser(null);
    setBaseUser(null);
    setIsAccountModalOpen(false);
    toast.success('Você saiu da sua conta.');
  };

  const categoryChips = ['Todos', ...PORTAL_CATEGORIES];
  const hiddenCount = Math.max(0, regionalStores.length - myPanelStores.length);

  return (
    <div
      className="min-h-screen bg-[#F6F7FA] text-[#14181F] flex flex-col"
      style={{
        fontFamily: "'Plus Jakarta Sans', 'Inter', ui-sans-serif, system-ui, sans-serif",
      }}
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

          {/* Seletor de Cidade */}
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
            onClick={() => {
              setLoginError(null);
              setIsAccountModalOpen(true);
            }}
            className={`h-10 px-3 sm:px-3.5 rounded-xl text-xs font-bold inline-flex items-center gap-2 shrink-0 cursor-pointer transition-colors ${
              baseUser
                ? 'bg-[#0F172A] text-white hover:bg-[#1E293B]'
                : 'bg-white border border-[#D4DAE4] text-[#0F172A] hover:bg-[#F8FAFC]'
            }`}
          >
            {baseUser ? (
              <>
                <span className="w-6 h-6 rounded-full bg-[#0052FF] text-white text-[10px] font-extrabold inline-flex items-center justify-center">
                  {getStoreInitials(baseUser.nome)}
                </span>
                <span className="hidden sm:inline max-w-[110px] truncate">
                  {baseUser.nome.split(' ')[0]}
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
                <span className="hidden sm:inline text-[#64748B] font-medium">
                  / Minha conta
                </span>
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
              {baseUser
                ? `Olá, ${baseUser.nome.split(' ')[0]}! Gerencie as lojas do seu painel ou explore novos parceiros na região.`
                : 'Escolha sua loja favorita, personalize seu painel e acompanhe seus pedidos em tempo real.'}
            </p>
          </div>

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
        {storesError && (
          <div className="p-3.5 rounded-2xl bg-rose-50 border border-rose-200 text-rose-900 text-xs font-semibold flex items-start gap-2">
            <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
            <span>Erro ao carregar parceiros: {storesError}</span>
          </div>
        )}

        {baseUser && activeOrders.length > 0 && (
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
                ({baseUser.nome.split(' ')[0]})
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
              {portalTab === 'meu_painel' && hiddenCount > 0 && baseUser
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
                  {/* Capa exclusiva da loja */}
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
                      <span className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-white/90 text-emerald-800 backdrop-blur-xs">
                        Aberto
                      </span>
                      <div className="flex items-center gap-1.5">
                        {baseUser && !visibleInPanel && (
                          <span className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-slate-900/80 text-white">
                            Oculta
                          </span>
                        )}
                        <button
                          type="button"
                          onClick={(e) => {
                            e.preventDefault();
                            handleToggleFavoriteStore(store);
                          }}
                          aria-label={
                            favoriteStoreIds.includes(store.id)
                              ? `Remover ${store.nome} das favoritas`
                              : `Favoritar ${store.nome}`
                          }
                          className={`w-7 h-7 rounded-full inline-flex items-center justify-center backdrop-blur-xs cursor-pointer transition-colors ${
                            favoriteStoreIds.includes(store.id)
                              ? 'bg-rose-500 text-white'
                              : 'bg-white/90 text-slate-600 hover:text-rose-500'
                          }`}
                        >
                          <Heart
                            className={`w-3.5 h-3.5 ${
                              favoriteStoreIds.includes(store.id) ? 'fill-current' : ''
                            }`}
                          />
                        </button>
                      </div>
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
        clienteId={baseUser?.clienteId || null}
        onClose={() => setPreviewParceiro(null)}
      />

      {/* Modal Minha Conta / Login Cliente (Telefone) / Login Parceiro (Login + Senha 4–6 dígitos) */}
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
                  {baseUser ? `Minha conta · ${baseUser.nome}` : 'Entrar no Portal Lojaky'}
                </h2>
                <p className="text-[11px] text-[#64748B]">
                  {baseUser
                    ? baseUser.enderecoResumo || baseUser.telefone
                    : 'Cliente entra pelo telefone; parceiro entra com login da loja e senha simples.'}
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
              {!baseUser ? (
                <>
                  {loginError && (
                    <div className="px-3 py-2.5 rounded-xl bg-rose-50 border border-rose-200 text-xs font-semibold text-rose-800 flex items-start gap-2">
                      <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                      <span>{loginError}</span>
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

                  {/* Acesso Simplificado do Parceiro */}
                  <form
                    onSubmit={(e) => void handlePartnerSimpleLogin(e)}
                    className="p-4 rounded-2xl border border-[#E2E8F0] bg-[#FAFBFD] space-y-3"
                  >
                    <div className="space-y-0.5">
                      <p className="text-xs font-extrabold text-[#0F172A] flex items-center gap-1.5">
                        <KeyRound className="w-3.5 h-3.5 text-[#0F172A]" />
                        <span>Sou Parceiro (Login simplificado)</span>
                      </p>
                      <p className="text-[11px] text-[#64748B]">
                        Use o primeiro nome da loja e a senha numérica (4 a 6 dígitos) definida no Admin Master.
                      </p>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      <input
                        type="text"
                        required
                        value={partnerLogin}
                        onChange={(e) =>
                          setPartnerLogin(normalizePartnerLogin(e.target.value))
                        }
                        placeholder="Login (ex: pinhais)"
                        className="w-full h-10 px-3.5 rounded-xl bg-white border border-[#CBD5E1] text-sm font-mono focus:outline-none focus:border-[#0052FF]"
                      />
                      <input
                        type="password"
                        inputMode="numeric"
                        maxLength={6}
                        required
                        value={partnerSenha}
                        onChange={(e) =>
                          setPartnerSenha(e.target.value.replace(/\s/g, '').slice(0, 6))
                        }
                        placeholder="Senha (4–6 dígitos)"
                        className="w-full h-10 px-3.5 rounded-xl bg-white border border-[#CBD5E1] text-sm font-mono tabular-nums focus:outline-none focus:border-[#0052FF]"
                      />
                    </div>
                    <button
                      type="submit"
                      disabled={partnerLoading}
                      className="w-full h-10 rounded-xl bg-[#0F172A] hover:bg-[#1E293B] text-white text-xs font-extrabold cursor-pointer disabled:opacity-60 transition-colors"
                    >
                      {partnerLoading ? 'Entrando...' : 'Acessar Painel da Loja'}
                    </button>
                  </form>
                </>
              ) : (
                <>
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <button
                        type="button"
                        onClick={() => setOrderStatusTab('ativos')}
                        className={`h-8 px-3 rounded-lg text-xs font-bold border cursor-pointer ${
                          orderStatusTab === 'ativos'
                            ? 'bg-[#0F172A] text-white border-[#0F172A]'
                            : 'bg-white text-[#475569] border-[#E2E8F0]'
                        }`}
                      >
                        Meus Pedidos ({activeOrders.length})
                      </button>
                      <button
                        type="button"
                        onClick={() => setOrderStatusTab('historico')}
                        className={`h-8 px-3 rounded-lg text-xs font-bold border cursor-pointer ${
                          orderStatusTab === 'historico'
                            ? 'bg-[#0F172A] text-white border-[#0F172A]'
                            : 'bg-white text-[#475569] border-[#E2E8F0]'
                        }`}
                      >
                        Histórico ({customerOrders.length})
                      </button>
                      <button
                        type="button"
                        onClick={() => setOrderStatusTab('lojas')}
                        className={`h-8 px-3 rounded-lg text-xs font-bold border cursor-pointer ${
                          orderStatusTab === 'lojas'
                            ? 'bg-[#0052FF] text-white border-[#0052FF]'
                            : 'bg-white text-[#475569] border-[#E2E8F0]'
                        }`}
                      >
                        Favoritas & Ocultar ({favoriteStoreIds.length})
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

                  {orderStatusTab === 'lojas' ? (
                    <div className="space-y-2.5">
                      {regionalStores.length === 0 ? (
                        <p className="text-xs text-[#64748B] text-center py-6">
                          Nenhuma loja encontrada nesta cidade.
                        </p>
                      ) : (
                        regionalStores.map((store) => {
                          const isFav = favoriteStoreIds.includes(store.id);
                          const isVis = isPartnerVisibleForUser(store);
                          return (
                            <div
                              key={store.id}
                              className="p-3 rounded-2xl border border-[#E6E9EF] bg-[#FAFBFD] flex items-center justify-between gap-2.5"
                            >
                              <div className="min-w-0">
                                <p className="text-xs font-extrabold text-[#0F172A] truncate">
                                  {store.nome}
                                </p>
                                <p className="text-[11px] text-[#64748B] truncate">
                                  {store.categoria} · {isVis ? 'Visível no painel' : 'Oculta do painel'}
                                </p>
                              </div>
                              <div className="flex items-center gap-1.5 shrink-0">
                                <button
                                  type="button"
                                  onClick={() => handleToggleFavoriteStore(store)}
                                  className={`h-8 px-2.5 rounded-lg border text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer ${
                                    isFav
                                      ? 'bg-rose-50 border-rose-200 text-rose-700'
                                      : 'bg-white border-[#CBD5E1] text-[#475569]'
                                  }`}
                                >
                                  <Heart className={`w-3.5 h-3.5 ${isFav ? 'fill-current' : ''}`} />
                                  <span>{isFav ? 'Favorita' : 'Favoritar'}</span>
                                </button>
                                <button
                                  type="button"
                                  disabled={togglingPartnerId === store.id}
                                  onClick={() => void handleTogglePartnerVisibility(store)}
                                  className={`h-8 px-2.5 rounded-lg border text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer disabled:opacity-60 ${
                                    isVis
                                      ? 'bg-white border-[#CBD5E1] text-[#0F172A]'
                                      : 'bg-emerald-50 border-emerald-200 text-emerald-800'
                                  }`}
                                >
                                  {isVis ? (
                                    <>
                                      <EyeOff className="w-3.5 h-3.5" />
                                      <span>Ocultar</span>
                                    </>
                                  ) : (
                                    <>
                                      <Eye className="w-3.5 h-3.5" />
                                      <span>Reexibir</span>
                                    </>
                                  )}
                                </button>
                              </div>
                            </div>
                          );
                        })
                      )}
                    </div>
                  ) : loadingRemoteOrders && displayedOrders.length === 0 ? (
                    <div className="py-10 text-center text-xs font-semibold text-[#64748B]">
                      Carregando pedidos da sua conta...
                    </div>
                  ) : displayedOrders.length === 0 ? (
                    <div className="py-10 text-center space-y-2">
                      <Package className="w-8 h-8 text-[#94A3B8] mx-auto" />
                      <p className="text-xs font-bold text-[#475569]">
                        {orderStatusTab === 'ativos'
                          ? 'Nenhum pedido em andamento no momento.'
                          : 'Nenhum pedido encontrado no histórico.'}
                      </p>
                      {orderStatusTab === 'ativos' && historyOrders.length > 0 && (
                        <button
                          type="button"
                          onClick={() => setOrderStatusTab('historico')}
                          className="text-xs font-bold text-[#0052FF] underline cursor-pointer"
                        >
                          Ver histórico ({historyOrders.length})
                        </button>
                      )}
                    </div>
                  ) : (
                    <div className="space-y-3">
                      {displayedOrders.map((ord) => {
                        const statusMeta = getTrackedOrderStatusMeta(ord.status);
                        const forecast =
                          ord.previsao_entrega_texto ||
                          (ord.status === 'em_analise'
                            ? 'Em análise pela loja'
                            : ord.status === 'entregue'
                              ? 'Entregue'
                              : 'Acompanhe o status');
                        const storeLink = ord.empresa_slug
                          ? `/lojavirtual/${encodeURIComponent(ord.empresa_slug)}?origem=portal`
                          : null;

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
                                  {ord.codigo_entrega && (
                                    <span className="px-2 py-0.5 rounded bg-amber-300 text-amber-950 text-[10px] font-extrabold tabular-nums">
                                      Código #{ord.codigo_entrega}
                                    </span>
                                  )}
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

                            <div className="flex items-center justify-between gap-2">
                              <p className="text-[11px] text-[#64748B] flex items-center gap-1 min-w-0">
                                <MapPin className="w-3 h-3 shrink-0" />
                                <span className="truncate">{ord.endereco_resumo}</span>
                              </p>
                              {storeLink && (
                                <a
                                  href={storeLink}
                                  className="text-[11px] font-bold text-[#0052FF] hover:underline shrink-0"
                                >
                                  Abrir loja
                                </a>
                              )}
                            </div>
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
