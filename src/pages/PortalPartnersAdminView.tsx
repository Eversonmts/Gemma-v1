import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  Copy,
  ExternalLink,
  Eye,
  Globe,
  KeyRound,
  MapPin,
  Package,
  Plus,
  Shield,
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
  DemoOrder,
  DemoPartnerStore,
  getDemoOrders,
  getPortalOverrideForCompany,
  PORTAL_CATEGORIES,
  PORTAL_CITIES,
  savePortalOverrideForCompany,
  startDemoPartnerSession,
  subscribePortalDemoState,
} from '../lib/portalDemoData';
import {
  DEFAULT_PIZZARIA_CONFIG_PREVIEW,
  deriveDefaultPartnerLogin,
  getPartnerSimpleCredentials,
  getTipoPreviewMeta,
  isValidSimplePassword,
  listRealPortalCustomers,
  normalizePartnerLogin,
  normalizeTipoPreview,
  PORTAL_TIPO_PREVIEW_OPTIONS,
  portalCriarParceiro,
  portalListarParceiros,
  savePartnerSimpleCredentials,
  slugifyPartnerName,
  type PortalParceiro,
  type PortalTipoPreview,
} from '../lib/portalApi';
import {
  ensurePizzariaTemplateDefaults,
  readPartnerWorkspace,
} from '../lib/partnerConfigApi';
import { ParceiroPreviewModal } from '../components/portal/ParceiroPreviewModal';
import type { EmpresaAtiva } from '../types/gema';

interface PortalPartnersAdminViewProps {
  onTenantSwitched?: () => void;
  onEnterDemoPartner?: (store: DemoPartnerStore) => void;
}

interface RealPortalCustomer {
  id: string;
  nome: string;
  telefone: string;
  cidade: string;
  endereco_resumo: string;
}

interface UnifiedPartnerRow {
  id: string;
  slug: string;
  nome: string;
  descricao_curta: string;
  tipo_preview: PortalTipoPreview;
  cidade_base: string;
  taxa_entrega_padrao: number;
  cor_primaria: string;
  cor_secundaria: string;
  logo_url: string | null;
  capa_url: string | null;
  favicon_url: string | null;
  prazo_estimado: string;
  origem: 'rpc' | 'empresa';
  ativo_no_portal: boolean;
  categoria: string;
  cidades_atendidas: string[];
}

function rowToPortalParceiro(row: UnifiedPartnerRow): PortalParceiro {
  return {
    id: row.id,
    slug: row.slug,
    nome: row.nome,
    tipo_preview: row.tipo_preview,
    cidade_base: row.cidade_base,
    cidades_atendidas: row.cidades_atendidas,
    descricao_curta: row.descricao_curta,
    taxa_entrega_padrao: row.taxa_entrega_padrao,
    categoria: row.categoria,
    prazo_estimado: row.prazo_estimado,
    cor_primaria: row.cor_primaria,
    cor_secundaria: row.cor_secundaria,
    logo_url: row.logo_url,
    capa_url: row.capa_url,
    favicon_url: row.favicon_url,
    ativo_no_portal: row.ativo_no_portal,
    origem: row.origem,
  };
}

export const PortalPartnersAdminView: React.FC<PortalPartnersAdminViewProps> = ({
  onTenantSwitched,
  onEnterDemoPartner,
}) => {
  const { switchEmpresa } = useEmpresaAtiva();
  const [subTab, setSubTab] = useState<'visao_geral' | 'lojas' | 'clientes'>('visao_geral');
  const [rpcParceiros, setRpcParceiros] = useState<PortalParceiro[]>([]);
  const [realEmpresas, setRealEmpresas] = useState<EmpresaAtiva[]>([]);
  const [realCustomers, setRealCustomers] = useState<RealPortalCustomer[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [customersError, setCustomersError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [tick, setTick] = useState(0);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [inspectedCustomer, setInspectedCustomer] = useState<RealPortalCustomer | null>(null);
  const [switchingSlug, setSwitchingSlug] = useState<string | null>(null);

  // Preview Modal
  const [previewParceiro, setPreviewParceiro] = useState<PortalParceiro | null>(null);

  // Modal Novo Parceiro (portal_criar_parceiro + login/senha simples)
  const [isCreateOpen, setIsCreateOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const [slugTouched, setSlugTouched] = useState(false);
  const [loginTouched, setLoginTouched] = useState(false);
  const [formNome, setFormNome] = useState('');
  const [formSlug, setFormSlug] = useState('');
  const [formLogin, setFormLogin] = useState('');
  const [formSenha, setFormSenha] = useState('');
  const [formTipo, setFormTipo] = useState<PortalTipoPreview>('pizzaria');
  const [formCidadeBase, setFormCidadeBase] = useState<string>(PORTAL_CITIES[0]);
  const [formCidades, setFormCidades] = useState<string[]>([PORTAL_CITIES[0]]);
  const [formDescricao, setFormDescricao] = useState('');
  const [formTaxa, setFormTaxa] = useState('8.00');
  const [formError, setFormError] = useState<string | null>(null);

  const loadCompanies = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    setCustomersError(null);
    try {
      const [rpcRes, empRes, custRes] = await Promise.all([
        portalListarParceiros(null),
        fetchResumoSaasEmpresas(),
        listRealPortalCustomers(),
      ]);

      const errs: string[] = [];
      if (rpcRes.ok && Array.isArray(rpcRes.data)) {
        setRpcParceiros(rpcRes.data);
      } else {
        setRpcParceiros([]);
        if (rpcRes.error) errs.push(`portal_listar_parceiros: ${rpcRes.error}`);
      }

      if (!empRes.error && Array.isArray(empRes.data)) {
        setRealEmpresas(empRes.data.filter((e) => !e.excluida_em));
      } else if (empRes.error) {
        errs.push(`Empresas SaaS: ${String(empRes.error)}`);
      }

      if (custRes.ok && Array.isArray(custRes.data)) {
        setRealCustomers(custRes.data);
      } else {
        setRealCustomers([]);
        if (custRes.error) setCustomersError(custRes.error);
      }

      if (errs.length > 0) {
        const msg = errs.join(' | ');
        setLoadError(msg);
        toast.error(msg);
      }
    } catch (err: any) {
      const msg = err?.message || 'Falha ao carregar dados do portal no Supabase.';
      setLoadError(msg);
      toast.error(msg);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadCompanies();
    return subscribePortalDemoState(() => setTick((t) => t + 1));
  }, [loadCompanies]);

  const partners = useMemo<UnifiedPartnerRow[]>(() => {
    const seenSlugs = new Set<string>();
    const list: UnifiedPartnerRow[] = [];

    for (const rp of rpcParceiros) {
      const key = rp.slug.toLowerCase();
      if (seenSlugs.has(key)) continue;
      seenSlugs.add(key);
      const ov = getPortalOverrideForCompany(rp.slug, {
        ativo_no_portal: rp.ativo_no_portal,
        categoria: rp.categoria,
        cidades_atendidas: rp.cidades_atendidas,
      });
      const ws = readPartnerWorkspace(rp.id, {
        nome: rp.nome,
        slug: rp.slug,
        descricao: rp.descricao_curta,
        tipo: rp.tipo_preview,
      });
      list.push({
        id: rp.id,
        slug: rp.slug,
        nome: ws.config.nome_exibicao || rp.nome,
        descricao_curta: ws.config.descricao_completa || rp.descricao_curta,
        tipo_preview: rp.tipo_preview,
        cidade_base: rp.cidade_base,
        taxa_entrega_padrao: rp.taxa_entrega_padrao,
        cor_primaria: rp.cor_primaria,
        cor_secundaria: rp.cor_secundaria,
        logo_url: ws.config.logo_url || rp.logo_url,
        capa_url: ws.config.capa_url || rp.capa_url,
        favicon_url: ws.config.favicon_url || rp.favicon_url,
        prazo_estimado: rp.prazo_estimado,
        origem: 'rpc',
        ativo_no_portal: ov.ativo_no_portal,
        categoria: ov.categoria,
        cidades_atendidas:
          rp.cidades_atendidas.length > 0 ? rp.cidades_atendidas : ov.cidades_atendidas,
      });
    }

    for (const emp of realEmpresas) {
      const key = emp.slug.toLowerCase();
      if (seenSlugs.has(key)) continue;
      seenSlugs.add(key);
      const ov = getPortalOverrideForCompany(emp.slug);
      const tipo = normalizeTipoPreview(
        null,
        `${emp.nome} ${ov.categoria} ${emp.loja_descricao || ''}`
      );
      list.push({
        id: emp.id,
        slug: emp.slug,
        nome: emp.nome,
        descricao_curta:
          emp.loja_descricao || emp.seo_descricao || 'Loja parceira Lojaky.',
        tipo_preview: tipo,
        cidade_base: ov.cidades_atendidas[0] || 'Pinhais',
        taxa_entrega_padrao: emp.slug.includes('caipira') ? 10 : 8,
        cor_primaria: emp.cor_primaria || '#166534',
        cor_secundaria: emp.cor_secundaria || '#0F3F26',
        logo_url: emp.logo_url || null,
        capa_url: null,
        favicon_url: emp.favicon_url || null,
        prazo_estimado: 'Entrega regional',
        origem: 'empresa',
        ativo_no_portal: ov.ativo_no_portal,
        categoria: ov.categoria,
        cidades_atendidas: ov.cidades_atendidas,
      });
    }

    return list;
  }, [rpcParceiros, realEmpresas, tick]);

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

  const handleOpenMirroredPartner = (row: UnifiedPartnerRow) => {
    const creds = getPartnerSimpleCredentials(row.id);
    const mirroredStore: DemoPartnerStore = {
      id: row.id,
      slug: row.slug,
      nome: row.nome,
      descricao: row.descricao_curta,
      categoria: row.categoria,
      cidades_atendidas: row.cidades_atendidas,
      taxa_entrega_padrao: row.taxa_entrega_padrao,
      prazo_estimado: row.prazo_estimado,
      cor_primaria: row.cor_primaria,
      cor_secundaria: row.cor_secundaria,
      whatsapp: '',
      ativo_no_portal: row.ativo_no_portal,
      isDemo: false,
      email_demo: '',
      senha_demo: '',
      produtos: [],
    };
    startDemoPartnerSession({
      ...mirroredStore,
      login: creds?.login || deriveDefaultPartnerLogin(row.nome),
      modoEspelhadoAdmin: true,
    });
    onEnterDemoPartner?.(mirroredStore);
    toast.success(`Gestão espelhada aberta: ${row.nome}`);
  };

  const handleSwitchRealEmpresa = async (row: UnifiedPartnerRow) => {
    setSwitchingSlug(row.slug);
    try {
      await switchEmpresa(row.slug);
      onTenantSwitched?.();
      toast.success(`Contexto alterado para ${row.nome}.`);
    } finally {
      setSwitchingSlug(null);
    }
  };

  const openCreateModal = () => {
    setFormNome('');
    setFormSlug('');
    setFormLogin('');
    setFormSenha('');
    setSlugTouched(false);
    setLoginTouched(false);
    setFormTipo('pizzaria');
    setFormCidadeBase(PORTAL_CITIES[0]);
    setFormCidades([PORTAL_CITIES[0]]);
    setFormDescricao('');
    setFormTaxa('8.00');
    setFormError(null);
    setIsCreateOpen(true);
  };

  const toggleFormCity = (city: string) => {
    setFormCidades((prev) =>
      prev.includes(city) ? prev.filter((c) => c !== city) : [...prev, city]
    );
  };

  const handleCreateParceiro = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    const taxaNum = Number(formTaxa.replace(',', '.'));
    if (!formNome.trim()) {
      setFormError('Informe o nome do parceiro.');
      return;
    }
    if (!Number.isFinite(taxaNum) || taxaNum < 0) {
      setFormError('Informe uma taxa de entrega válida.');
      return;
    }
    const cleanLogin =
      normalizePartnerLogin(formLogin) || deriveDefaultPartnerLogin(formNome);
    if (!cleanLogin) {
      setFormError('Informe um login da loja válido.');
      return;
    }
    if (formSenha.trim() && !isValidSimplePassword(formSenha)) {
      setFormError('A senha simples da loja deve ter entre 4 e 6 dígitos.');
      return;
    }

    setCreating(true);
    try {
      const cidadesFinal = Array.from(new Set([formCidadeBase, ...formCidades]));
      const res = await portalCriarParceiro({
        nome: formNome,
        slug: formSlug || slugifyPartnerName(formNome),
        tipo_preview: formTipo,
        config_preview:
          formTipo === 'pizzaria' ? { ...DEFAULT_PIZZARIA_CONFIG_PREVIEW } : undefined,
        cidade_base: formCidadeBase,
        cidades_atendidas: cidadesFinal,
        descricao_curta: formDescricao,
        taxa_entrega_padrao: taxaNum,
      });

      if (!res.ok || !res.data) {
        const msg = res.error || 'Não foi possível criar o parceiro no Supabase.';
        setFormError(msg);
        toast.error(msg);
        return;
      }

      const created = res.data;
      if (created.tipo_preview === 'pizzaria') {
        ensurePizzariaTemplateDefaults(created.id, {
          nome: created.nome,
          slug: created.slug,
          descricao: created.descricao_curta,
          logo_url: created.logo_url,
          capa_url: created.capa_url,
        });
      }
      if (formSenha.trim()) {
        savePartnerSimpleCredentials({
          parceiro_id: created.id,
          slug: created.slug,
          nome: created.nome,
          login: cleanLogin,
          senha: formSenha.trim(),
        });
      }

      setRpcParceiros((prev) => [
        created,
        ...prev.filter((p) => p.slug !== created.slug),
      ]);
      savePortalOverrideForCompany(created.slug, {
        ativo_no_portal: true,
        categoria: created.categoria,
        cidades_atendidas: created.cidades_atendidas,
      });
      setIsCreateOpen(false);
      setSubTab('lojas');
      setTick((t) => t + 1);
      toast.success(
        `Parceiro "${created.nome}" criado! parceiro_id: ${created.id.slice(0, 8)}...`
      );
    } finally {
      setCreating(false);
    }
  };

  const inspectedOrders = useMemo<DemoOrder[]>(() => {
    if (!inspectedCustomer) return [];
    return getDemoOrders({
      clienteId: inspectedCustomer.id,
      telefone: inspectedCustomer.telefone.replace(/\D/g, ''),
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
            Gestão espelhada dos parceiros reais (<code>parceiro_portal</code>), mídias, catálogo e login simplificado.
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0 flex-wrap">
          <button
            type="button"
            onClick={openCreateModal}
            className="h-10 px-4 rounded-xl bg-[#0F172A] hover:bg-[#1E293B] text-white text-xs font-extrabold inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
          >
            <Plus className="w-4 h-4" />
            <span>Novo parceiro</span>
          </button>
          <a
            href="/portal"
            target="_blank"
            rel="noopener noreferrer"
            className="h-10 px-4 rounded-xl bg-[#0052FF] hover:bg-[#0041CC] text-white text-xs font-extrabold inline-flex items-center justify-center gap-2 transition-colors"
          >
            <ExternalLink className="w-4 h-4" />
            <span>Abrir Portal (/portal)</span>
          </a>
        </div>
      </div>

      {/* Erro real do Supabase */}
      {loadError && (
        <div className="p-3.5 rounded-2xl bg-rose-50 border border-rose-200 text-rose-900 text-xs font-semibold flex items-start gap-2">
          <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
          <div className="flex-1 min-w-0">
            <p className="font-extrabold">Erro retornado pelo Supabase</p>
            <p className="break-words">{loadError}</p>
          </div>
          <button
            type="button"
            onClick={() => void loadCompanies()}
            className="h-8 px-3 rounded-lg bg-white border border-rose-200 text-rose-800 text-[11px] font-bold shrink-0 cursor-pointer"
          >
            Tentar novamente
          </button>
        </div>
      )}

      {/* Sub-abas */}
      <div className="flex items-center gap-2 overflow-x-auto pb-1">
        {(
          [
            { id: 'visao_geral', label: 'Visão Geral do Portal', icon: Globe },
            { id: 'lojas', label: `Lojas Parceiras (${partners.length})`, icon: Store },
            {
              id: 'clientes',
              label: `Clientes Reais (${realCustomers.length})`,
              icon: Users,
            },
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
                Parceiros no backend
              </p>
              <p className="text-2xl font-extrabold text-emerald-700 dark:text-emerald-400 tabular-nums">
                {rpcParceiros.length}
              </p>
              <p className="text-[11px] text-[#64748B]">schema parceiro_portal</p>
            </div>

            <div className="bg-white dark:bg-slate-900 border border-[#E6E9EF] dark:border-slate-800 rounded-2xl p-4 space-y-1">
              <p className="text-[11px] font-bold text-[#64748B] uppercase tracking-wider">
                Pedidos do portal hoje
              </p>
              <p className="text-2xl font-extrabold text-[#0F172A] dark:text-white tabular-nums">
                {portalOrdersToday}
              </p>
              <p className="text-[11px] text-[#64748B]">canal: portal</p>
            </div>
          </div>

          <div className="bg-white dark:bg-slate-900 border border-[#E6E9EF] dark:border-slate-800 rounded-2xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="space-y-1">
              <h2 className="text-sm font-extrabold text-[#0F172A] dark:text-white flex items-center gap-1.5">
                <Shield className="w-4 h-4 text-[#0052FF]" />
                <span>Isolamento real e Gestão Espelhada ativos</span>
              </h2>
              <p className="text-xs text-[#64748B] dark:text-slate-400">
                Cada parceiro opera exclusivamente com seu <code>parceiro_id</code> UUID real. Sem dados fictícios nem fallback cruzado entre tenants.
              </p>
            </div>
            <div className="flex items-center gap-2 shrink-0 flex-wrap">
              <button
                type="button"
                onClick={openCreateModal}
                className="h-9 px-3.5 rounded-xl bg-[#0052FF] text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Novo parceiro</span>
              </button>
              <button
                type="button"
                onClick={() => setSubTab('lojas')}
                className="h-9 px-3.5 rounded-xl border border-[#DCE2EC] bg-white hover:bg-[#F8FAFC] text-xs font-bold text-[#0F172A] cursor-pointer"
              >
                Gerenciar lojas
              </button>
            </div>
          </div>
        </div>
      )}

      {/* LOJAS PARCEIRAS */}
      {subTab === 'lojas' && (
        <div className="space-y-4">
          {loading && partners.length === 0 ? (
            <p className="text-xs text-[#64748B]">Carregando parceiros reais do Supabase...</p>
          ) : partners.length === 0 ? (
            <div className="bg-white dark:bg-slate-900 border border-dashed border-[#CBD5E1] rounded-2xl p-10 text-center space-y-3">
              <Store className="w-8 h-8 text-[#94A3B8] mx-auto" />
              <p className="text-sm font-bold text-[#334155] dark:text-white">
                Nenhum parceiro cadastrado ainda
              </p>
              <button
                type="button"
                onClick={openCreateModal}
                className="h-9 px-4 rounded-xl bg-[#0052FF] text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Criar primeiro parceiro</span>
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
              {partners.map((row) => {
                const pathUrl = `/lojavirtual/${row.slug}`;
                const subUrl = `https://${row.slug}.lojaky.com.br`;
                const tipoMeta = getTipoPreviewMeta(row.tipo_preview);
                const creds = getPartnerSimpleCredentials(row.id);

                return (
                  <article
                    key={row.id}
                    className="bg-white dark:bg-slate-900 border border-[#E6E9EF] dark:border-slate-800 rounded-2xl p-5 space-y-4"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex items-center gap-3 min-w-0">
                        <div
                          className="w-11 h-11 rounded-xl text-white font-extrabold text-sm flex items-center justify-center shrink-0 overflow-hidden"
                          style={{ backgroundColor: row.cor_primaria }}
                        >
                          {row.logo_url ? (
                            <img
                              src={row.logo_url}
                              alt={row.nome}
                              className="w-full h-full object-cover"
                            />
                          ) : (
                            row.nome.slice(0, 2).toUpperCase()
                          )}
                        </div>
                        <div className="min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <h3 className="text-sm font-extrabold text-[#0F172A] dark:text-white truncate">
                              {row.nome}
                            </h3>
                            <span
                              className={`px-1.5 py-0.5 rounded text-[10px] font-bold border ${
                                row.origem === 'rpc'
                                  ? 'bg-blue-50 text-[#0052FF] border-blue-200'
                                  : 'bg-emerald-50 text-emerald-800 border-emerald-200'
                              }`}
                            >
                              {row.origem === 'rpc' ? 'Portal DB' : 'SaaS Real'}
                            </span>
                            <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-700 text-[10px] font-bold">
                              {tipoMeta.label}
                            </span>
                          </div>
                          <p className="text-[11px] text-[#64748B] truncate font-mono">
                            ID: {row.id.slice(0, 8)}... · {row.slug} · taxa{' '}
                            {formatBRL(row.taxa_entrega_padrao)}
                          </p>
                        </div>
                      </div>

                      <label className="inline-flex items-center gap-2 cursor-pointer shrink-0 select-none">
                        <span className="text-[11px] font-bold text-[#475569] dark:text-slate-300">
                          {row.ativo_no_portal ? 'Visível' : 'Oculta'}
                        </span>
                        <input
                          type="checkbox"
                          checked={row.ativo_no_portal}
                          onChange={() => toggleActiveInPortal(row)}
                          className="w-4 h-4 accent-[#0052FF] cursor-pointer"
                        />
                      </label>
                    </div>

                    {/* Credenciais simples salvas (se houver) */}
                    {row.origem === 'rpc' && (
                      <div className="p-3 rounded-xl bg-[#F8FAFC] dark:bg-slate-800/70 border border-[#E2E8F0] dark:border-slate-700 flex items-center justify-between gap-2 flex-wrap">
                        <div className="flex items-center gap-2 text-xs min-w-0">
                          <KeyRound className="w-3.5 h-3.5 text-[#0052FF] shrink-0" />
                          {creds ? (
                            <span className="text-[#334155] dark:text-slate-200 truncate">
                              Login: <strong className="font-mono">{creds.login}</strong> · Senha:{' '}
                              <strong className="font-mono tabular-nums">{creds.senha}</strong>
                            </span>
                          ) : (
                            <span className="text-[#64748B]">
                              Login simples não definido (defina em Gerenciar / Espelhar → Configurações).
                            </span>
                          )}
                        </div>
                        {creds && (
                          <button
                            type="button"
                            onClick={() =>
                              void copyText(
                                `${row.id}-cred`,
                                `Login: ${creds.login} | Senha: ${creds.senha}`,
                                'Credenciais'
                              )
                            }
                            className="h-7 px-2.5 rounded-lg bg-white border border-[#DCE2EC] text-[11px] font-bold text-[#0F172A] inline-flex items-center gap-1 cursor-pointer shrink-0"
                          >
                            {copiedKey === `${row.id}-cred` ? (
                              <Check className="w-3 h-3 text-emerald-600" />
                            ) : (
                              <Copy className="w-3 h-3" />
                            )}
                            <span>Copiar</span>
                          </button>
                        )}
                      </div>
                    )}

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
                        onClick={() =>
                          void copyText(
                            `${row.id}-path`,
                            `${window.location.origin}${pathUrl}`,
                            'Link relativo'
                          )
                        }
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
                        onClick={() => setPreviewParceiro(rowToPortalParceiro(row))}
                        className="h-9 px-3 rounded-xl border border-blue-200 bg-blue-50 hover:bg-blue-100 text-[#0052FF] text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer transition-colors"
                      >
                        <Eye className="w-3.5 h-3.5" />
                        <span>Prévia</span>
                      </button>
                      <button
                        type="button"
                        disabled={switchingSlug === row.slug}
                        onClick={() => {
                          if (row.origem === 'rpc') {
                            handleOpenMirroredPartner(row);
                          } else {
                            void handleSwitchRealEmpresa(row);
                          }
                        }}
                        className="flex-1 h-9 px-3 rounded-xl bg-[#0F172A] hover:bg-[#0052FF] text-white text-xs font-extrabold cursor-pointer disabled:opacity-60 transition-colors"
                      >
                        {switchingSlug === row.slug
                          ? 'Trocando contexto...'
                          : row.origem === 'rpc'
                            ? 'Gerenciar / Espelhar'
                            : 'Acessar Painel da Loja'}
                      </button>
                      <a
                        href={pathUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="h-9 px-3 rounded-xl border border-[#DCE2EC] bg-white hover:bg-[#F8FAFC] text-xs font-bold text-[#0F172A] inline-flex items-center gap-1.5"
                      >
                        <span>Vitrine</span>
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

      {/* CLIENTES REAIS DO SUPABASE */}
      {subTab === 'clientes' && (
        <div className="space-y-4">
          {customersError && (
            <div className="p-3.5 rounded-2xl bg-rose-50 border border-rose-200 text-rose-900 text-xs font-semibold flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
              <span>{customersError}</span>
            </div>
          )}

          {realCustomers.length === 0 ? (
            <div className="bg-white dark:bg-slate-900 border border-dashed border-[#CBD5E1] rounded-2xl p-10 text-center space-y-2">
              <Users className="w-8 h-8 text-[#94A3B8] mx-auto" />
              <p className="text-sm font-bold text-[#334155] dark:text-white">
                Nenhum cliente encontrado na tabela clientes
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {realCustomers.map((customer) => {
                const orders = getDemoOrders({
                  clienteId: customer.id,
                  telefone: customer.telefone.replace(/\D/g, ''),
                });
                return (
                  <div
                    key={customer.id}
                    className="bg-white dark:bg-slate-900 border border-[#E6E9EF] dark:border-slate-800 rounded-2xl p-5 space-y-3"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <h3 className="text-sm font-extrabold text-[#0F172A] dark:text-white truncate">
                          {customer.nome}
                        </h3>
                        <p className="text-xs text-[#64748B] tabular-nums">
                          {customer.telefone || 'Sem telefone'}
                        </p>
                      </div>
                      <span className="px-2.5 py-1 rounded-lg bg-[#F1F5F9] text-[#0F172A] text-xs font-bold tabular-nums">
                        {orders.length} pedidos
                      </span>
                    </div>

                    <p className="text-xs text-[#475569] dark:text-slate-300 flex items-center gap-1.5">
                      <MapPin className="w-3.5 h-3.5 text-[#0052FF] shrink-0" />
                      <span>{customer.endereco_resumo}</span>
                    </p>

                    <div className="flex items-center gap-2 pt-2 border-t border-[#F1F5F9] dark:border-slate-800">
                      <button
                        type="button"
                        onClick={() => setInspectedCustomer(customer)}
                        className="flex-1 h-9 px-3 rounded-xl bg-[#0F172A] text-white text-xs font-extrabold cursor-pointer inline-flex items-center justify-center gap-1.5"
                      >
                        <Package className="w-3.5 h-3.5" />
                        <span>Ver pedidos</span>
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Modal Criar Parceiro Isolado (RPC portal_criar_parceiro + Login/Senha simples) */}
      {isCreateOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/55 backdrop-blur-[2px] flex items-end sm:items-center justify-center p-0 sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Criar novo parceiro no Portal Lojaky"
          onClick={(e) => {
            if (e.target === e.currentTarget && !creating) setIsCreateOpen(false);
          }}
        >
          <form
            onSubmit={(e) => void handleCreateParceiro(e)}
            className="w-full sm:max-w-xl bg-white rounded-t-3xl sm:rounded-3xl border border-[#E6E9EF] shadow-2xl max-h-[92vh] flex flex-col overflow-hidden"
          >
            <div className="px-5 py-4 border-b border-[#E6E9EF] flex items-center justify-between bg-[#F8FAFC]">
              <div>
                <h2 className="text-base font-extrabold text-[#0F172A]">
                  Novo parceiro no portal
                </h2>
                <p className="text-[11px] text-[#64748B]">
                  Criação isolada via <code>portal_criar_parceiro</code> com login simplificado.
                </p>
              </div>
              <button
                type="button"
                disabled={creating}
                onClick={() => setIsCreateOpen(false)}
                className="w-8 h-8 rounded-full border border-[#DCE2EC] bg-white inline-flex items-center justify-center cursor-pointer"
                aria-label="Fechar"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 overflow-y-auto space-y-4">
              {formError && (
                <div className="px-3.5 py-2.5 rounded-xl bg-rose-50 border border-rose-200 text-xs font-semibold text-rose-800 flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                  <span>{formError}</span>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="text-xs font-bold text-[#0F172A]">Nome do parceiro</label>
                  <input
                    type="text"
                    required
                    value={formNome}
                    onChange={(e) => {
                      const val = e.target.value;
                      setFormNome(val);
                      if (!slugTouched) setFormSlug(slugifyPartnerName(val));
                      if (!loginTouched) setFormLogin(deriveDefaultPartnerLogin(val));
                    }}
                    placeholder="Ex: Pinhais Gás"
                    className="w-full h-10 px-3 rounded-xl border border-[#CBD5E1] text-sm focus:outline-none focus:border-[#0052FF]"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-xs font-bold text-[#0F172A]">Slug (endereço)</label>
                  <input
                    type="text"
                    required
                    value={formSlug}
                    onChange={(e) => {
                      setSlugTouched(true);
                      setFormSlug(slugifyPartnerName(e.target.value));
                    }}
                    placeholder="pinhais-gas"
                    className="w-full h-10 px-3 rounded-xl border border-[#CBD5E1] text-sm font-mono focus:outline-none focus:border-[#0052FF]"
                  />
                </div>
              </div>

              {/* Login Simplificado da Loja */}
              <div className="p-3.5 rounded-2xl bg-blue-50/50 border border-blue-200 space-y-3">
                <p className="text-xs font-extrabold text-[#0F172A] flex items-center gap-1.5">
                  <KeyRound className="w-3.5 h-3.5 text-[#0052FF]" />
                  <span>Acesso simples do parceiro (sem e-mail obrigatório)</span>
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <label className="text-[11px] font-bold text-[#334155]">
                      Login da loja (1º nome)
                    </label>
                    <input
                      type="text"
                      required
                      value={formLogin}
                      onChange={(e) => {
                        setLoginTouched(true);
                        setFormLogin(normalizePartnerLogin(e.target.value));
                      }}
                      placeholder="pinhais"
                      className="w-full h-10 px-3 rounded-xl bg-white border border-[#CBD5E1] text-sm font-mono focus:outline-none focus:border-[#0052FF]"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-[11px] font-bold text-[#334155]">
                      Senha simples (4 a 6 dígitos)
                    </label>
                    <input
                      type="text"
                      inputMode="numeric"
                      maxLength={6}
                      value={formSenha}
                      onChange={(e) =>
                        setFormSenha(e.target.value.replace(/\s/g, '').slice(0, 6))
                      }
                      placeholder="Ex: 1234"
                      className="w-full h-10 px-3 rounded-xl bg-white border border-[#CBD5E1] text-sm font-mono tabular-nums focus:outline-none focus:border-[#0052FF]"
                    />
                  </div>
                </div>
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-bold text-[#0F172A]">
                  Segmento / Modelo de prévia
                </label>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {PORTAL_TIPO_PREVIEW_OPTIONS.map((opt) => {
                    const active = formTipo === opt.value;
                    return (
                      <button
                        key={opt.value}
                        type="button"
                        onClick={() => setFormTipo(opt.value)}
                        className={`p-3 rounded-xl border text-left cursor-pointer transition-colors ${
                          active
                            ? 'bg-blue-50 border-[#0052FF] ring-1 ring-[#0052FF]/30'
                            : 'bg-white border-[#E2E8F0] hover:bg-[#F8FAFC]'
                        }`}
                      >
                        <span className="block text-xs font-extrabold text-[#0F172A]">
                          {opt.label}
                        </span>
                        <span className="block text-[10.5px] text-[#64748B] mt-0.5 leading-snug">
                          {opt.descricaoCurta}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="text-xs font-bold text-[#0F172A]">Cidade base</label>
                  <select
                    value={formCidadeBase}
                    onChange={(e) => {
                      const next = e.target.value;
                      setFormCidadeBase(next);
                      setFormCidades((prev) => Array.from(new Set([next, ...prev])));
                    }}
                    className="w-full h-10 px-3 rounded-xl border border-[#CBD5E1] bg-white text-sm focus:outline-none focus:border-[#0052FF]"
                  >
                    {PORTAL_CITIES.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1">
                  <label className="text-xs font-bold text-[#0F172A]">
                    Taxa de entrega padrão (R$)
                  </label>
                  <input
                    type="number"
                    step="0.50"
                    min="0"
                    required
                    value={formTaxa}
                    onChange={(e) => setFormTaxa(e.target.value)}
                    className="w-full h-10 px-3 rounded-xl border border-[#CBD5E1] text-sm tabular-nums focus:outline-none focus:border-[#0052FF]"
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-bold text-[#0F172A]">
                  Cidades atendidas ({formCidades.length})
                </label>
                <div className="flex flex-wrap gap-1.5">
                  {PORTAL_CITIES.map((city) => {
                    const selected = formCidades.includes(city);
                    return (
                      <button
                        key={city}
                        type="button"
                        onClick={() => toggleFormCity(city)}
                        className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border cursor-pointer transition-colors ${
                          selected
                            ? 'bg-[#0052FF] text-white border-[#0052FF]'
                            : 'bg-[#F8FAFC] text-[#64748B] border-[#E2E8F0] hover:bg-[#F1F5F9]'
                        }`}
                      >
                        {city}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="space-y-1">
                <label className="text-xs font-bold text-[#0F172A]">Descrição curta</label>
                <textarea
                  rows={2}
                  value={formDescricao}
                  onChange={(e) => setFormDescricao(e.target.value)}
                  placeholder="Ex: Entrega rápida de gás e água mineral na região."
                  className="w-full p-3 rounded-xl border border-[#CBD5E1] text-sm focus:outline-none focus:border-[#0052FF] resize-none"
                />
              </div>
            </div>

            <div className="px-5 py-3.5 border-t border-[#E6E9EF] bg-[#F8FAFC] flex items-center justify-end gap-2">
              <button
                type="button"
                disabled={creating}
                onClick={() => setIsCreateOpen(false)}
                className="h-10 px-4 rounded-xl border border-[#DCE2EC] bg-white text-xs font-bold text-[#0F172A] cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={creating}
                className="h-10 px-5 rounded-xl bg-[#0052FF] hover:bg-[#0041CC] text-white text-xs font-extrabold cursor-pointer disabled:opacity-60"
              >
                {creating ? 'Criando...' : 'Criar parceiro'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Modal de Prévia por Segmento */}
      <ParceiroPreviewModal
        parceiro={previewParceiro}
        onClose={() => setPreviewParceiro(null)}
      />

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
              {inspectedOrders.length === 0 ? (
                <p className="text-xs text-[#64748B] text-center py-6">
                  Nenhum pedido registrado no portal para este cliente.
                </p>
              ) : (
                inspectedOrders.map((ord) => {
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
                            (ord.status === 'em_analise'
                              ? 'Em análise para agendamento'
                              : '—')}
                        </span>
                        <span className="tabular-nums text-xs font-extrabold text-[#15803D]">
                          {formatBRL(ord.valor_total)}
                        </span>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
