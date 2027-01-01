import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  ExternalLink,
  Globe,
  KeyRound,
  MapPin,
  Package,
  Store,
  Users,
  X,
} from 'lucide-react';
import toast from 'react-hot-toast';
import { fetchResumoSaasEmpresas } from '../lib/saasAdminApi';
import { formatBRL } from '../lib/format';
import { useEmpresaAtiva } from '../contexts/EmpresaContext';
import { getTrackedOrderStatusMeta } from '../lib/storefrontTracking';
import {
  countTodayPortalOrders,
  DEMO_CUSTOMERS,
  DEMO_PARTNER_STORES,
  DemoCustomer,
  DemoOrder,
  DemoPartnerStore,
  getDemoOrders,
  getPortalOverrideForCompany,
  PORTAL_CATEGORIES,
  PORTAL_CITIES,
  savePortalOverrideForCompany,
  startDemoCustomerSession,
  startDemoPartnerSession,
  subscribePortalDemoState,
} from '../lib/portalDemoData';
import type { EmpresaAtiva } from '../types/gema';

interface PortalPartnersAdminViewProps {
  onTenantSwitched?: () => void;
  onEnterDemoPartner?: (store: DemoPartnerStore) => void;
}

interface UnifiedPartnerRow {
  id: string;
  slug: string;
  nome: string;
  cor_primaria: string;
  isDemo: boolean;
  ativo_no_portal: boolean;
  categoria: string;
  cidades_atendidas: string[];
  demoStore?: DemoPartnerStore;
}

export const PortalPartnersAdminView: React.FC<PortalPartnersAdminViewProps> = ({
  onTenantSwitched,
  onEnterDemoPartner,
}) => {
  const { switchEmpresa } = useEmpresaAtiva();
  const [subTab, setSubTab] = useState<'visao_geral' | 'lojas' | 'clientes'>('visao_geral');
  const [realEmpresas, setRealEmpresas] = useState<EmpresaAtiva[]>([]);
  const [loading, setLoading] = useState(true);
  const [tick, setTick] = useState(0);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [demoAccessOpen, setDemoAccessOpen] = useState(true);
  const [inspectedCustomer, setInspectedCustomer] = useState<DemoCustomer | null>(null);
  const [switchingSlug, setSwitchingSlug] = useState<string | null>(null);

  const loadCompanies = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetchResumoSaasEmpresas();
      if (!res.error && Array.isArray(res.data)) {
        setRealEmpresas(res.data.filter((e) => !e.excluida_em));
      }
    } catch {
      // Fallback silencioso caso RPC não esteja acessível
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadCompanies();
    return subscribePortalDemoState(() => setTick((t) => t + 1));
  }, [loadCompanies]);

  const partners = useMemo<UnifiedPartnerRow[]>(() => {
    const realRows: UnifiedPartnerRow[] = realEmpresas.map((emp) => {
      const ov = getPortalOverrideForCompany(emp.slug);
      return {
        id: emp.id,
        slug: emp.slug,
        nome: emp.nome,
        cor_primaria: emp.cor_primaria || '#166534',
        isDemo: false,
        ativo_no_portal: ov.ativo_no_portal,
        categoria: ov.categoria,
        cidades_atendidas: ov.cidades_atendidas,
      };
    });

    const realSlugs = new Set(realRows.map((r) => r.slug.toLowerCase()));
    const demoRows: UnifiedPartnerRow[] = DEMO_PARTNER_STORES.filter(
      (s) => !realSlugs.has(s.slug.toLowerCase())
    ).map((store) => {
      const ov = getPortalOverrideForCompany(store.slug, {
        ativo_no_portal: store.ativo_no_portal,
        categoria: store.categoria,
        cidades_atendidas: store.cidades_atendidas,
      });
      return {
        id: store.id,
        slug: store.slug,
        nome: store.nome,
        cor_primaria: store.cor_primaria,
        isDemo: true,
        ativo_no_portal: ov.ativo_no_portal,
        categoria: ov.categoria,
        cidades_atendidas: ov.cidades_atendidas,
        demoStore: store,
      };
    });

    return [...realRows, ...demoRows];
  }, [realEmpresas, tick]);

  const activePartnersCount = partners.filter((p) => p.ativo_no_portal).length;
  const coveredCitiesCount = useMemo(() => {
    const set = new Set<string>();
    partners
      .filter((p) => p.ativo_no_portal)
      .forEach((p) => p.cidades_atendidas.forEach((c) => set.add(c)));
    return set.size;
  }, [partners]);
  const portalOrdersToday = useMemo(() => countTodayPortalOrders(), [tick]);

  const copyText = async (key: string, value: string, label: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedKey(key);
      toast.success(`${label} copiado!`);
      window.setTimeout(() => setCopiedKey(null), 1600);
    } catch {
      toast.error('Não foi possível copiar.');
    }
  };

  const toggleActiveInPortal = (row: UnifiedPartnerRow) => {
    savePortalOverrideForCompany(row.slug, { ativo_no_portal: !row.ativo_no_portal });
    setTick((t) => t + 1);
    toast.success(
      !row.ativo_no_portal
        ? `${row.nome} agora aparece no Portal Público.`
        : `${row.nome} foi ocultada do Portal Público.`
    );
  };

  const updateCategory = (row: UnifiedPartnerRow, categoria: string) => {
    savePortalOverrideForCompany(row.slug, { categoria });
    setTick((t) => t + 1);
    toast.success(`Categoria de ${row.nome} atualizada.`);
  };

  const toggleCity = (row: UnifiedPartnerRow, city: string) => {
    const exists = row.cidades_atendidas.includes(city);
    const next = exists
      ? row.cidades_atendidas.filter((c) => c !== city)
      : [...row.cidades_atendidas, city];
    savePortalOverrideForCompany(row.slug, { cidades_atendidas: next });
    setTick((t) => t + 1);
  };

  const handleOpenPartnerPanel = async (row: UnifiedPartnerRow) => {
    if (row.isDemo && row.demoStore) {
      startDemoPartnerSession(row.demoStore);
      onEnterDemoPartner?.(row.demoStore);
      toast.success(`Abrindo painel demo: ${row.nome}`);
      return;
    }
    setSwitchingSlug(row.slug);
    try {
      await switchEmpresa(row.slug);
      onTenantSwitched?.();
      toast.success(`Contexto alterado para ${row.nome}.`);
    } finally {
      setSwitchingSlug(null);
    }
  };

  const handleEnterAsCustomer = (customer: DemoCustomer) => {
    startDemoCustomerSession(customer);
    toast.success(`Entrando no portal como ${customer.nome} (DEMO)`);
    window.open(`/portal?cidade=${encodeURIComponent(customer.cidade)}`, '_blank', 'noopener,noreferrer');
  };

  const inspectedOrders = useMemo<DemoOrder[]>(() => {
    if (!inspectedCustomer) return [];
    return getDemoOrders({
      clienteId: inspectedCustomer.id,
      telefone: inspectedCustomer.telefone_normalizado,
    });
  }, [inspectedCustomer, tick]);

  return (
    <div className="space-y-6 pb-10">
      {/* Cabeçalho da seção */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-extrabold text-[#0F172A] dark:text-white flex items-center gap-2">
            <Globe className="w-5 h-5 text-[#0052FF]" />
            <span>Portal & Parceiros</span>
          </h1>
          <p className="text-xs text-[#64748B] dark:text-slate-400 mt-0.5">
            Controle centralizado da vitrine regional Lojaky (portal.lojaky.com.br) e das lojas parceiras.
          </p>
        </div>

        <a
          href="/portal"
          target="_blank"
          rel="noopener noreferrer"
          className="h-10 px-4 rounded-xl bg-[#0052FF] hover:bg-[#0041CC] text-white text-xs font-extrabold inline-flex items-center justify-center gap-2 shrink-0 transition-colors"
        >
          <ExternalLink className="w-4 h-4" />
          <span>Abrir Portal (/portal)</span>
        </a>
      </div>

      {/* Sub-abas */}
      <div className="flex items-center gap-2 overflow-x-auto pb-1">
        {(
          [
            { id: 'visao_geral', label: 'Visão Geral do Portal', icon: Globe },
            { id: 'lojas', label: `Lojas Parceiras (${partners.length})`, icon: Store },
            { id: 'clientes', label: `Clientes do Portal (${DEMO_CUSTOMERS.length})`, icon: Users },
          ] as const
        ).map((tab) => {
          const Icon = tab.icon;
          const active = subTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setSubTab(tab.id)}
              className={`h-9 px-3.5 rounded-xl text-xs font-bold border inline-flex items-center gap-2 shrink-0 cursor-pointer transition-colors ${
                active
                  ? 'bg-[#0F172A] text-white border-[#0F172A] dark:bg-white dark:text-[#0F172A]'
                  : 'bg-white text-[#475569] border-[#E2E8F0] hover:bg-[#F8FAFC] dark:bg-slate-900 dark:text-slate-300 dark:border-slate-700'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>

      {/* VISÃO GERAL */}
      {subTab === 'visao_geral' && (
        <div className="space-y-5">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="bg-white dark:bg-slate-900 border border-[#E6E9EF] dark:border-slate-800 rounded-2xl p-4 space-y-1">
              <p className="text-[11px] font-bold text-[#64748B] uppercase tracking-wider">
                Lojas ativas no portal
              </p>
              <p className="text-2xl font-extrabold text-[#0F172A] dark:text-white tabular-nums">
                {activePartnersCount}
              </p>
              <p className="text-[11px] text-[#64748B]">de {partners.length} cadastradas</p>
            </div>

            <div className="bg-white dark:bg-slate-900 border border-[#E6E9EF] dark:border-slate-800 rounded-2xl p-4 space-y-1">
              <p className="text-[11px] font-bold text-[#64748B] uppercase tracking-wider">
                Cidades atendidas
              </p>
              <p className="text-2xl font-extrabold text-[#0052FF] tabular-nums">
                {coveredCitiesCount}
              </p>
              <p className="text-[11px] text-[#64748B]">de {PORTAL_CITIES.length} disponíveis</p>
            </div>

            <div className="bg-white dark:bg-slate-900 border border-[#E6E9EF] dark:border-slate-800 rounded-2xl p-4 space-y-1">
              <p className="text-[11px] font-bold text-[#64748B] uppercase tracking-wider">
                Pedidos do portal hoje
              </p>
              <p className="text-2xl font-extrabold text-emerald-700 dark:text-emerald-400 tabular-nums">
                {portalOrdersToday}
              </p>
              <p className="text-[11px] text-[#64748B]">canal: portal (DEMO)</p>
            </div>

            <div className="bg-white dark:bg-slate-900 border border-[#E6E9EF] dark:border-slate-800 rounded-2xl p-4 space-y-1">
              <p className="text-[11px] font-bold text-[#64748B] uppercase tracking-wider">
                Clientes demo
              </p>
              <p className="text-2xl font-extrabold text-[#0F172A] dark:text-white tabular-nums">
                {DEMO_CUSTOMERS.length}
              </p>
              <p className="text-[11px] text-[#64748B]">Lucas & Mariana prontos</p>
            </div>
          </div>

          <div className="bg-white dark:bg-slate-900 border border-[#E6E9EF] dark:border-slate-800 rounded-2xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="space-y-1">
              <h2 className="text-sm font-extrabold text-[#0F172A] dark:text-white">
                Identidade global Lojaky protegida
              </h2>
              <p className="text-xs text-[#64748B] dark:text-slate-400">
                O portal público (/portal) e o Painel Master exibem apenas a marca <strong>Lojaky</strong>. Cada loja parceira mantém logo, cores e catálogo isolados em <code>/lojavirtual/:slug</code>.
              </p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setSubTab('lojas')}
                className="h-9 px-3.5 rounded-xl border border-[#DCE2EC] bg-white hover:bg-[#F8FAFC] text-xs font-bold text-[#0F172A] cursor-pointer"
              >
                Gerenciar lojas
              </button>
              <a
                href="/portal"
                target="_blank"
                rel="noopener noreferrer"
                className="h-9 px-3.5 rounded-xl bg-[#0F172A] text-white text-xs font-bold inline-flex items-center gap-1.5"
              >
                <span>Ver portal</span>
                <ExternalLink className="w-3.5 h-3.5" />
              </a>
            </div>
          </div>
        </div>
      )}

      {/* LOJAS PARCEIRAS */}
      {subTab === 'lojas' && (
        <div className="space-y-4">
          {loading && partners.length === 0 ? (
            <p className="text-xs text-[#64748B]">Carregando empresas...</p>
          ) : (
            <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
              {partners.map((row) => {
                const pathUrl = `/lojavirtual/${row.slug}`;
                const subUrl = `https://${row.slug}.lojaky.com.br`;

                return (
                  <article
                    key={row.id}
                    className="bg-white dark:bg-slate-900 border border-[#E6E9EF] dark:border-slate-800 rounded-2xl p-5 space-y-4"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex items-center gap-3 min-w-0">
                        <div
                          className="w-11 h-11 rounded-xl text-white font-extrabold text-sm flex items-center justify-center shrink-0"
                          style={{ backgroundColor: row.cor_primaria }}
                        >
                          {row.nome.slice(0, 2).toUpperCase()}
                        </div>
                        <div className="min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <h3 className="text-sm font-extrabold text-[#0F172A] dark:text-white truncate">
                              {row.nome}
                            </h3>
                            {row.isDemo ? (
                              <span className="px-1.5 py-0.5 rounded bg-amber-100 text-amber-900 border border-amber-200 text-[10px] font-extrabold">
                                DEMO
                              </span>
                            ) : (
                              <span className="px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-800 border border-emerald-200 text-[10px] font-bold">
                                Real
                              </span>
                            )}
                          </div>
                          <p className="text-[11px] text-[#64748B] truncate">slug: {row.slug}</p>
                        </div>
                      </div>

                      <label className="inline-flex items-center gap-2 cursor-pointer shrink-0 select-none">
                        <span className="text-[11px] font-bold text-[#475569] dark:text-slate-300">
                          {row.ativo_no_portal ? 'Visível no portal' : 'Oculta'}
                        </span>
                        <input
                          type="checkbox"
                          checked={row.ativo_no_portal}
                          onChange={() => toggleActiveInPortal(row)}
                          className="w-4 h-4 accent-[#0052FF] cursor-pointer"
                        />
                      </label>
                    </div>

                    {/* Categoria */}
                    <div className="space-y-1">
                      <label className="text-[11px] font-bold text-[#475569] dark:text-slate-300">
                        Categoria no portal
                      </label>
                      <select
                        value={row.categoria}
                        onChange={(e) => updateCategory(row, e.target.value)}
                        className="w-full h-9 px-3 rounded-xl border border-[#DCE2EC] dark:border-slate-700 bg-[#F8FAFC] dark:bg-slate-800 text-xs font-semibold text-[#0F172A] dark:text-white focus:outline-none focus:border-[#0052FF]"
                      >
                        {PORTAL_CATEGORIES.map((cat) => (
                          <option key={cat} value={cat}>
                            {cat}
                          </option>
                        ))}
                      </select>
                    </div>

                    {/* Cidades atendidas */}
                    <div className="space-y-1.5">
                      <p className="text-[11px] font-bold text-[#475569] dark:text-slate-300 flex items-center gap-1">
                        <MapPin className="w-3 h-3" />
                        <span>Cidades atendidas ({row.cidades_atendidas.length})</span>
                      </p>
                      <div className="flex flex-wrap gap-1.5">
                        {PORTAL_CITIES.map((city) => {
                          const selected = row.cidades_atendidas.includes(city);
                          return (
                            <button
                              key={city}
                              type="button"
                              onClick={() => toggleCity(row, city)}
                              className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border cursor-pointer transition-colors ${
                                selected
                                  ? 'bg-[#0052FF]/10 text-[#0052FF] border-[#0052FF]/40'
                                  : 'bg-[#F8FAFC] text-[#64748B] border-[#E2E8F0] hover:bg-[#F1F5F9] dark:bg-slate-800 dark:border-slate-700'
                              }`}
                            >
                              {city}
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    {/* Links diretos */}
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px]">
                      <button
                        type="button"
                        onClick={() => void copyText(`${row.id}-path`, `${window.location.origin}${pathUrl}`, 'Link relativo')}
                        className="h-9 px-3 rounded-xl border border-[#E2E8F0] dark:border-slate-700 bg-[#F8FAFC] dark:bg-slate-800 hover:bg-[#F1F5F9] flex items-center justify-between gap-2 cursor-pointer"
                      >
                        <span className="truncate font-semibold text-[#334155] dark:text-slate-200">
                          {pathUrl}
                        </span>
                        {copiedKey === `${row.id}-path` ? (
                          <Check className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                        ) : (
                          <Copy className="w-3.5 h-3.5 text-[#64748B] shrink-0" />
                        )}
                      </button>

                      <button
                        type="button"
                        onClick={() => void copyText(`${row.id}-sub`, subUrl, 'Subdomínio')}
                        className="h-9 px-3 rounded-xl border border-[#E2E8F0] dark:border-slate-700 bg-[#F8FAFC] dark:bg-slate-800 hover:bg-[#F1F5F9] flex items-center justify-between gap-2 cursor-pointer"
                      >
                        <span className="truncate font-semibold text-[#334155] dark:text-slate-200">
                          {row.slug}.lojaky.com.br
                        </span>
                        {copiedKey === `${row.id}-sub` ? (
                          <Check className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                        ) : (
                          <Copy className="w-3.5 h-3.5 text-[#64748B] shrink-0" />
                        )}
                      </button>
                    </div>

                    {/* Ações */}
                    <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-[#F1F5F9] dark:border-slate-800">
                      <button
                        type="button"
                        disabled={switchingSlug === row.slug}
                        onClick={() => void handleOpenPartnerPanel(row)}
                        className="flex-1 h-9 px-3 rounded-xl bg-[#0F172A] hover:bg-[#0052FF] text-white text-xs font-extrabold cursor-pointer disabled:opacity-60 transition-colors"
                      >
                        {switchingSlug === row.slug
                          ? 'Trocando contexto...'
                          : 'Acessar Painel da Loja'}
                      </button>
                      <a
                        href={pathUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="h-9 px-3 rounded-xl border border-[#DCE2EC] bg-white hover:bg-[#F8FAFC] text-xs font-bold text-[#0F172A] inline-flex items-center gap-1.5"
                      >
                        <span>Abrir vitrine</span>
                        <ExternalLink className="w-3.5 h-3.5" />
                      </a>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* CLIENTES DO PORTAL */}
      {subTab === 'clientes' && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {DEMO_CUSTOMERS.map((customer) => {
            const orders = getDemoOrders({
              clienteId: customer.id,
              telefone: customer.telefone_normalizado,
            });
            return (
              <div
                key={customer.id}
                className="bg-white dark:bg-slate-900 border border-[#E6E9EF] dark:border-slate-800 rounded-2xl p-5 space-y-3"
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="flex items-center gap-2">
                      <h3 className="text-sm font-extrabold text-[#0F172A] dark:text-white">
                        {customer.nome}
                      </h3>
                      <span className="px-1.5 py-0.5 rounded bg-amber-100 text-amber-900 border border-amber-200 text-[10px] font-extrabold">
                        DEMO
                      </span>
                    </div>
                    <p className="text-xs text-[#64748B]">{customer.email}</p>
                    <p className="text-xs text-[#64748B] tabular-nums">{customer.telefone}</p>
                  </div>
                  <span className="px-2.5 py-1 rounded-lg bg-[#F1F5F9] text-[#0F172A] text-xs font-bold tabular-nums">
                    {orders.length} pedidos
                  </span>
                </div>

                <p className="text-xs text-[#475569] dark:text-slate-300 flex items-center gap-1.5">
                  <MapPin className="w-3.5 h-3.5 text-[#0052FF] shrink-0" />
                  <span>{customer.endereco_resumo}</span>
                </p>

                <div className="flex flex-wrap gap-1.5">
                  {orders.slice(0, 3).map((ord) => {
                    const meta = getTrackedOrderStatusMeta(ord.status);
                    return (
                      <span
                        key={ord.id}
                        className={`px-2 py-0.5 rounded-md text-[10px] font-bold border ${meta.badgeClass}`}
                      >
                        {ord.empresa_nome}: {meta.label}
                      </span>
                    );
                  })}
                </div>

                <div className="flex items-center gap-2 pt-2 border-t border-[#F1F5F9] dark:border-slate-800">
                  <button
                    type="button"
                    onClick={() => setInspectedCustomer(customer)}
                    className="flex-1 h-9 px-3 rounded-xl bg-[#0F172A] text-white text-xs font-extrabold cursor-pointer inline-flex items-center justify-center gap-1.5"
                  >
                    <Package className="w-3.5 h-3.5" />
                    <span>Ver pedidos</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleEnterAsCustomer(customer)}
                    className="h-9 px-3 rounded-xl border border-[#DCE2EC] bg-white hover:bg-[#F8FAFC] text-xs font-bold text-[#0F172A] cursor-pointer"
                  >
                    Entrar como cliente
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* CARD RECOLHÍVEL: ACESSOS DEMO (TESTAR POR DENTRO) */}
      <section className="bg-white dark:bg-slate-900 border border-amber-200 dark:border-amber-800/60 rounded-2xl overflow-hidden">
        <button
          type="button"
          onClick={() => setDemoAccessOpen((v) => !v)}
          className="w-full px-5 py-3.5 bg-amber-50/80 dark:bg-amber-950/30 flex items-center justify-between gap-3 cursor-pointer text-left"
        >
          <span className="inline-flex items-center gap-2.5">
            <KeyRound className="w-4 h-4 text-amber-700" />
            <span className="text-sm font-extrabold text-[#0F172A] dark:text-white">
              Acessos Demo (Testar por dentro)
            </span>
            <span className="px-1.5 py-0.5 rounded bg-amber-200 text-amber-950 text-[10px] font-extrabold">
              DEMO
            </span>
          </span>
          {demoAccessOpen ? (
            <ChevronUp className="w-4 h-4 text-amber-900" />
          ) : (
            <ChevronDown className="w-4 h-4 text-amber-900" />
          )}
        </button>

        {demoAccessOpen && (
          <div className="p-5 grid grid-cols-1 lg:grid-cols-2 gap-5">
            {/* Logins de Parceiros */}
            <div className="space-y-3">
              <p className="text-[11px] font-extrabold uppercase tracking-wider text-[#64748B]">
                Lojas Parceiras (Painel isolado)
              </p>
              {DEMO_PARTNER_STORES.map((store) => (
                <div
                  key={store.id}
                  className="p-3.5 rounded-xl border border-[#E6E9EF] dark:border-slate-700 bg-[#FAFBFD] dark:bg-slate-800/60 space-y-2"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-extrabold text-[#0F172A] dark:text-white">
                      {store.nome}
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        startDemoPartnerSession(store);
                        onEnterDemoPartner?.(store);
                      }}
                      className="h-7 px-2.5 rounded-lg bg-[#0052FF] hover:bg-[#0041CC] text-white text-[11px] font-bold cursor-pointer"
                    >
                      Entrar como...
                    </button>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px]">
                    <button
                      type="button"
                      onClick={() => void copyText(`${store.id}-em`, store.email_demo, 'E-mail')}
                      className="h-8 px-2.5 rounded-lg bg-white dark:bg-slate-900 border border-[#DCE2EC] dark:border-slate-700 flex items-center justify-between gap-1.5 cursor-pointer"
                    >
                      <span className="truncate font-semibold">{store.email_demo}</span>
                      <Copy className="w-3 h-3 text-[#64748B] shrink-0" />
                    </button>
                    <button
                      type="button"
                      onClick={() => void copyText(`${store.id}-pw`, store.senha_demo, 'Senha')}
                      className="h-8 px-2.5 rounded-lg bg-white dark:bg-slate-900 border border-[#DCE2EC] dark:border-slate-700 flex items-center justify-between gap-1.5 cursor-pointer"
                    >
                      <span className="truncate font-semibold tabular-nums">{store.senha_demo}</span>
                      <Copy className="w-3 h-3 text-[#64748B] shrink-0" />
                    </button>
                  </div>
                </div>
              ))}
            </div>

            {/* Logins de Clientes */}
            <div className="space-y-3">
              <p className="text-[11px] font-extrabold uppercase tracking-wider text-[#64748B]">
                Clientes do Portal (Acompanhar pedidos)
              </p>
              {DEMO_CUSTOMERS.map((cust) => (
                <div
                  key={cust.id}
                  className="p-3.5 rounded-xl border border-[#E6E9EF] dark:border-slate-700 bg-[#FAFBFD] dark:bg-slate-800/60 space-y-2"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-extrabold text-[#0F172A] dark:text-white">
                      {cust.nome}
                    </span>
                    <button
                      type="button"
                      onClick={() => handleEnterAsCustomer(cust)}
                      className="h-7 px-2.5 rounded-lg bg-[#0F172A] hover:bg-[#1E293B] text-white text-[11px] font-bold cursor-pointer"
                    >
                      Entrar como...
                    </button>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px]">
                    <button
                      type="button"
                      onClick={() => void copyText(`${cust.id}-em`, cust.email, 'E-mail')}
                      className="h-8 px-2.5 rounded-lg bg-white dark:bg-slate-900 border border-[#DCE2EC] dark:border-slate-700 flex items-center justify-between gap-1.5 cursor-pointer"
                    >
                      <span className="truncate font-semibold">{cust.email}</span>
                      <Copy className="w-3 h-3 text-[#64748B] shrink-0" />
                    </button>
                    <button
                      type="button"
                      onClick={() => void copyText(`${cust.id}-pw`, cust.senha, 'Senha')}
                      className="h-8 px-2.5 rounded-lg bg-white dark:bg-slate-900 border border-[#DCE2EC] dark:border-slate-700 flex items-center justify-between gap-1.5 cursor-pointer"
                    >
                      <span className="truncate font-semibold tabular-nums">{cust.senha}</span>
                      <Copy className="w-3 h-3 text-[#64748B] shrink-0" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </section>

      {/* Modal pedidos do cliente */}
      {inspectedCustomer && (
        <div
          className="fixed inset-0 z-50 bg-black/50 backdrop-blur-[1px] flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          onClick={(e) => {
            if (e.target === e.currentTarget) setInspectedCustomer(null);
          }}
        >
          <div className="w-full max-w-lg bg-white rounded-3xl border border-[#E6E9EF] shadow-2xl overflow-hidden max-h-[85vh] flex flex-col">
            <div className="px-5 py-4 border-b border-[#E6E9EF] flex items-center justify-between bg-[#F8FAFC]">
              <div>
                <h3 className="text-sm font-extrabold text-[#0F172A]">
                  Pedidos de {inspectedCustomer.nome}
                </h3>
                <p className="text-[11px] text-[#64748B]">
                  {inspectedCustomer.endereco_resumo}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setInspectedCustomer(null)}
                className="w-8 h-8 rounded-full border border-[#DCE2EC] bg-white inline-flex items-center justify-center cursor-pointer"
                aria-label="Fechar"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 overflow-y-auto space-y-3">
              {inspectedOrders.map((ord) => {
                const meta = getTrackedOrderStatusMeta(ord.status);
                return (
                  <div
                    key={ord.id}
                    className="p-3.5 rounded-2xl border border-[#E6E9EF] bg-[#FAFBFD] space-y-1.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-extrabold text-[#0F172A]">
                        #{ord.codigo_curto} · {ord.empresa_nome}
                      </span>
                      <span
                        className={`px-2 py-0.5 rounded-md text-[10px] font-bold border ${meta.badgeClass}`}
                      >
                        {meta.label}
                      </span>
                    </div>
                    <p className="text-xs text-[#334155]">
                      {ord.itens.map((it) => `${it.quantidade}x ${it.nome}`).join(', ')}
                    </p>
                    <div className="flex items-center justify-between text-[11px] text-[#64748B]">
                      <span>
                        {ord.previsao_entrega_texto ||
                          (ord.status === 'em_analise' ? 'Em análise para agendamento' : '—')}
                      </span>
                      <span className="tabular-nums text-xs font-extrabold text-[#15803D]">
                        {formatBRL(ord.valor_total)}
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
