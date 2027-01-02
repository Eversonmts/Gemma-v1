import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Banknote,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Clock,
  Copy,
  CreditCard,
  Download,
  Globe,
  Info,
  Lock,
  LogIn,
  LogOut,
  MapPin,
  MessageCircle,
  Minus,
  Package,
  Phone,
  Pizza,
  Plus,
  QrCode,
  Search,
  ShieldCheck,
  ShoppingBag,
  Store,
  Trash2,
  Truck,
  User,
  UserCheck,
  X,
} from 'lucide-react';
import toast from 'react-hot-toast';
import {
  cleanPhoneDigits,
  formatBRL,
  getProductAvailableStock,
} from '../lib/format';
import {
  calcularTaxaEntregaRPC,
  DeliveryFeeOrigin,
  getServedCitiesFromTaxas,
  normalizeKitDisplayDescription,
  TaxaEntregaBairro,
} from '../lib/publicChatApi';
import {
  DEFAULT_STOREFRONT_SETTINGS,
  fetchPublicStorefrontContext,
  StorefrontSettings,
  submitPublicStorefrontOrder,
} from '../lib/storefrontApi';
import {
  fetchPublicEmpresaFromRpcOrFallback,
  mapPublicEmpresaRow,
  useEmpresaAtiva,
} from '../contexts/EmpresaContext';
import {
  portalCriarPedidoParceiro,
  portalListarProdutosParceiro,
  portalObterParceiroPorSlug,
  PortalParceiro,
  portalParceiroToEmpresaAtiva,
  portalProdutoToProduto,
} from '../lib/portalApi';
import {
  BRAZIL_UFS,
  clearSavedStorefrontPhone,
  formatBrazilianWhatsAppMask,
  IdentifiedStorefrontClient,
  inferUfFromCity,
  loadSavedStorefrontPhone,
  normalizeBrazilianWhatsApp,
  parseConcatenatedAddress,
  saveStorefrontPhone,
  TrackedOrder,
} from '../lib/storefrontTracking';
import { ensureOrderTrackingToken } from '../lib/orderTrackingLink';
import { applyStorePwaHead } from '../lib/pwaTenant';
import {
  hasCapturedInstallPrompt,
  triggerInstallPrompt,
  usePWAInstall,
} from '../hooks/usePWAInstall';
import { StorefrontOrderTracker } from '../components/StorefrontOrderTracker';
import {
  extractSupabaseError,
  SupabaseErrorAlert,
  SupabaseErrorState,
} from '../components/SupabaseErrorAlert';
import { StorefrontNationalNotice } from '../components/storefront/StorefrontNationalNotice';
import { StorefrontPwaInstallBanner } from '../components/storefront/StorefrontPwaInstallBanner';
import { StorefrontCheckoutWizard } from '../components/storefront/StorefrontCheckoutWizard';
import {
  ExternalPizzaFlavorInput,
  PizzaBuilderModal,
} from '../components/portal/PizzaBuilderModal';
import {
  fetchRemotePartnerPizzaCatalog,
  getPizzaPriceForCategory,
  normalizePizzaCategoryName,
  readPartnerWorkspace,
  subscribePartnerWorkspace,
  type PartnerWorkspaceState,
  type PizzaBuildSelection,
  type PizzaSabor,
} from '../lib/partnerConfigApi';
import { CustomerPhoneAuthModal } from '../components/storefront/CustomerPhoneAuthModal';
import {
  CheckoutSavedAddress,
  isAddressComplete,
  persistCheckoutAddress,
  readCheckoutAddressLocal,
  resolvePreferredSavedCheckoutAddress,
  saveCheckoutAddressLocal,
} from '../lib/checkoutAddressStorage';
import {
  clearGlobalCustomerSession,
  pickPreferredCustomerName,
  portalIdentificarClientePorTelefone,
  readGlobalCustomerSession,
  subscribeGlobalCustomerSession,
  type GlobalCustomerSession,
} from '../lib/globalCustomerSso';
import {
  getDefaultCategoryImage,
  isPizzaItemStrict,
  resolveItemPhotos,
  resolveNonPizzaSectionLabel,
} from '../lib/defaultProductImages';
import {
  CustomerAccountModal,
  CustomerAccountTab,
} from '../components/storefront/CustomerAccountModal';
import {
  buildAccountSnapshotFromSession,
  CustomerAccount,
  CustomerAddress,
  CustomerOrder,
  fetchClientAddressFromStoreRpc,
  fetchClientByPhoneFromStoreRpc,
  fetchCustomerAccount,
  fetchCustomerOrders,
  getCustomerInitials,
  getCustomerSession,
  hydrateStoreSessionFromToken,
  isOrderActiveStatus,
  matchServedCityOption,
  mergeCustomerAddresses,
  normalizeCityComparisonKey,
  onCustomerAuthStateChange,
  readCachedStoreSession,
  readScopedCustomerAddresses,
  resolveCustomerAddressKey,
  saveScopedPrimaryAddress,
  signOutCustomerAccount,
} from '../lib/customerAccountApi';
import {
  DEFAULT_STORE_PRIMARY,
  DEFAULT_STORE_SECONDARY,
  formatCepMask,
  normalizeHexColor,
  normalizeLojaAparenciaConfig,
  normalizeLojaCheckoutConfig,
  normalizeLojaFreteConfig,
  normalizeLojaModalidade,
} from '../lib/storefrontConfig';
import {
  createDemoOrder,
  demoOrderToTrackedOrder,
  demoProductsToProdutos,
  demoStoreToEmpresaAtiva,
  getDemoCustomerById,
  getDemoCustomerSession,
  getDemoPartnerStoreBySlug,
} from '../lib/portalDemoData';
import { EmpresaAtiva, Produto } from '../types/gema';

interface PublicStorefrontViewProps {
  empresaSlug?: string | null;
  sellerSlug?: string | null;
  isResellerMode?: boolean;
}

type InformativePayment = 'dinheiro' | 'cartao' | 'pix';
type CatalogFilter = 'inicio' | 'kits' | 'avulsos';
type InfoModalKind = null | 'entregas' | 'informacoes';

const PIZZA_CART_PREFIX = '__pizza__:';

interface BuiltPizzaCartItem {
  key: string;
  quantidade: number;
  selection: PizzaBuildSelection;
}

const isPizzaMenuProduct = (p: Produto): boolean => {
  return isPizzaItemStrict({
    nome: p.nome,
    categoria: String((p as { categoria?: string | null }).categoria || ''),
  });
};

export const PublicStorefrontView: React.FC<PublicStorefrontViewProps> = ({
  empresaSlug: empresaSlugProp = null,
  sellerSlug = null,
  isResellerMode = false,
}) => {
  const { empresaId: ctxEmpresaId, empresa: ctxEmpresa } = useEmpresaAtiva();
  const empresaSlug = String(empresaSlugProp ?? '')
    .trim()
    .toLowerCase();
  const demoStore = useMemo(
    () => (empresaSlug ? getDemoPartnerStoreBySlug(empresaSlug) : null),
    [empresaSlug]
  );
  const demoEmpresa = useMemo(
    () => (demoStore ? demoStoreToEmpresaAtiva(demoStore) : null),
    [demoStore]
  );
  const [storeSource, setStoreSource] = useState<
    'loading' | 'empresa' | 'parceiro_portal' | 'not_found'
  >('loading');
  const [resolvedEmpresa, setResolvedEmpresa] = useState<EmpresaAtiva | null>(null);
  const [resolvedPartner, setResolvedPartner] = useState<PortalParceiro | null>(null);
  const partnerEmpresa = useMemo(
    () => (resolvedPartner ? portalParceiroToEmpresaAtiva(resolvedPartner) : null),
    [resolvedPartner]
  );
  const isPartnerStore = storeSource === 'parceiro_portal';
  const isPizzariaPartner =
    isPartnerStore && resolvedPartner?.tipo_preview === 'pizzaria';
  const matchingCtxEmpresa =
    ctxEmpresa &&
    empresaSlug &&
    String(ctxEmpresa.slug || '').trim().toLowerCase() === empresaSlug
      ? ctxEmpresa
      : null;
  const empresa =
    demoEmpresa ||
    partnerEmpresa ||
    resolvedEmpresa ||
    (storeSource === 'empresa' ? matchingCtxEmpresa : null);
  const empresaId =
    demoEmpresa?.id ||
    partnerEmpresa?.id ||
    resolvedEmpresa?.id ||
    (storeSource === 'empresa' && matchingCtxEmpresa ? ctxEmpresaId : null);
  const isFromPortal = useMemo(() => {
    if (typeof window === 'undefined') return false;
    const p = new URLSearchParams(window.location.search || '');
    return p.get('origem')?.toLowerCase() === 'portal';
  }, []);
  const orderChannel: 'portal' | 'loja_virtual' = isFromPortal ? 'portal' : 'loja_virtual';
  const storePrimary = normalizeHexColor(empresa?.cor_primaria, DEFAULT_STORE_PRIMARY);
  const storeSecondary = normalizeHexColor(empresa?.cor_secundaria, DEFAULT_STORE_SECONDARY);
  const lojaModalidade = normalizeLojaModalidade(empresa?.loja_modalidade);
  const aparencia = normalizeLojaAparenciaConfig(empresa?.loja_aparencia_config);
  const freteConfig = normalizeLojaFreteConfig(empresa?.loja_frete_config);
  const checkoutConfig = normalizeLojaCheckoutConfig(empresa?.loja_checkout_config);
  const isNationalMode = lojaModalidade === 'nacional';
  const requiresCep = isNationalMode || checkoutConfig.exigir_cep;
  const isShippingIntegrationPending =
    isNationalMode && freteConfig.integracao_status !== 'configurada';
  const isPaymentIntegrationPending =
    isNationalMode && checkoutConfig.integracao_status !== 'configurada';

  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [settings, setSettings] = useState<StorefrontSettings>(
    DEFAULT_STOREFRONT_SETTINGS
  );
  const [seller, setSeller] = useState<{
    id: string;
    nome: string;
    slug: string;
    telefone?: string | null;
  } | null>(null);
  const [allProducts, setAllProducts] = useState<Produto[]>([]);
  const [products, setProducts] = useState<Produto[]>([]);
  const [deliveryFees, setDeliveryFees] = useState<TaxaEntregaBairro[]>([]);
  const [quantities, setQuantities] = useState<Record<string, number>>({});
  const [builtPizzas, setBuiltPizzas] = useState<BuiltPizzaCartItem[]>([]);
  const [pizzaBuilderProduct, setPizzaBuilderProduct] = useState<Produto | null>(null);
  const [pizzaBuilderFlavorSeed, setPizzaBuilderFlavorSeed] = useState<{
    id: string;
    nome: string;
  } | null>(null);
  const [showBuiltPizzasDrawer, setShowBuiltPizzasDrawer] = useState(false);
  const [partnerPizzaWs, setPartnerPizzaWs] = useState<PartnerWorkspaceState | null>(null);
  const [activePhotoIndexById, setActivePhotoIndexById] = useState<Record<string, number>>({});
  const [partnerOrderReceipt, setPartnerOrderReceipt] = useState<{
    id: string;
    codigoEntrega: string;
    status: string;
    total: number;
    formaPagamento: string;
    clienteNome: string;
    enderecoResumo: string;
    itens: Array<{ nome: string; quantidade: number; subtotal: number }>;
  } | null>(null);

  // Identificação & Rastreio / Área Minha Conta (login rápido por telefone, isolado por empresa)
  const [lookupPhoneInput, setLookupPhoneInput] = useState('');
  const [identifiedClient, setIdentifiedClient] =
    useState<IdentifiedStorefrontClient | null>(null);
  const [identifiedPhone, setIdentifiedPhone] = useState('');
  const [isTrackerOpen, setIsTrackerOpen] = useState(false);
  const [trackingTokenParam, setTrackingTokenParam] = useState<string | null>(null);
  const [recentOrderBanner, setRecentOrderBanner] = useState<{
    pedidoId: string;
    phone: string;
  } | null>(null);
  const [customerAccount, setCustomerAccount] = useState<CustomerAccount | null>(null);
  const [globalCustomerSession, setGlobalCustomerSession] =
    useState<GlobalCustomerSession | null>(() => readGlobalCustomerSession());
  const [tokenHydratedOrders, setTokenHydratedOrders] = useState<CustomerOrder[] | null>(
    null
  );
  const [justCreatedOrder, setJustCreatedOrder] = useState<TrackedOrder | null>(null);
  const [activeTrackingSession, setActiveTrackingSession] = useState<{
    pedidoId: string;
    token: string;
  } | null>(null);
  const [storeSessionError, setStoreSessionError] = useState<SupabaseErrorState | null>(
    null
  );
  const hydratedTokenKeyRef = React.useRef<string>('');
  const [isAuthModalOpen, setIsAuthModalOpen] = useState(false);
  const [authModalPurpose, setAuthModalPurpose] = useState<'account' | 'track'>('account');
  const [isAccountModalOpen, setIsAccountModalOpen] = useState(false);
  const [accountModalTab, setAccountModalTab] = useState<CustomerAccountTab>('perfil');
  const [isProfileMenuOpen, setIsProfileMenuOpen] = useState(false);
  const [isSearchOpen, setIsSearchOpen] = useState(false);
  const [isCheckoutAddressEditing, setIsCheckoutAddressEditing] = useState(false);

  const { isInstalled: isPwaInstalled, isIosSafari } = usePWAInstall();
  const isStandalonePwa =
    typeof window !== 'undefined' &&
    Boolean(
      window.matchMedia?.('(display-mode: standalone)').matches ||
        (window.navigator as { standalone?: boolean }).standalone
    );

  // Navegação e modais
  const [activeFilter, setActiveFilter] = useState<CatalogFilter>('inicio');
  const [activeCategory, setActiveCategory] = useState<string>('');
  const [searchQuery, setSearchQuery] = useState('');
  const [infoModal, setInfoModal] = useState<InfoModalKind>(null);
  const [isCheckoutOpen, setIsCheckoutOpen] = useState(false);

  // Imagens com erro (fallback gracioso)
  const [bannerError, setBannerError] = useState(false);
  const [logoError, setLogoError] = useState(false);
  const [productImgErrors, setProductImgErrors] = useState<Record<string, boolean>>({});

  const isSafeCoverUrl = (raw?: string | null): boolean => {
    if (!raw) return false;
    const trimmed = raw.trim();
    if (!trimmed) return false;
    return (
      trimmed.startsWith('/') ||
      /^https?:\/\//i.test(trimmed) ||
      /^data:image\/(png|jpe?g|webp|gif);base64,/i.test(trimmed)
    );
  };

  const rawCoverUrl = (empresa?.seo_imagem_url || settings.banner_url || '').trim();
  const coverImageUrl = isSafeCoverUrl(rawCoverUrl) ? rawCoverUrl : '';
  const rawLogoUrl = (empresa?.logo_url || settings.logo_url || '').trim();
  const logoImageUrl = isSafeCoverUrl(rawLogoUrl) ? rawLogoUrl : '';

  useEffect(() => {
    setBannerError(false);
  }, [coverImageUrl]);

  useEffect(() => {
    setLogoError(false);
  }, [logoImageUrl]);

  // Sincroniza meta tags Open Graph / Twitter no client-side com URL pública absoluta válida (sem data:/blob:)
  useEffect(() => {
    if (typeof document === 'undefined' || typeof window === 'undefined') return;
    const resolvePublicMetaUrl = (raw?: string | null): string => {
      const val = String(raw || '').trim();
      if (!val || /^data:/i.test(val) || /^blob:/i.test(val)) return '';
      if (/^https?:\/\//i.test(val)) return val;
      if (val.startsWith('/') && !val.startsWith('//')) {
        return `${window.location.origin}${val}`;
      }
      return '';
    };
    const setMeta = (selector: string, attr: 'name' | 'property', key: string, content: string) => {
      let el = document.querySelector(selector) as HTMLMetaElement | null;
      if (!el) {
        el = document.createElement('meta');
        el.setAttribute(attr, key);
        document.head.appendChild(el);
      }
      el.setAttribute('content', content);
    };

    const storeTitle =
      String(empresa?.seo_titulo || empresa?.nome || settings.nome_loja || '').trim() ||
      'Loja Virtual';
    const storeDesc =
      String(
        empresa?.seo_descricao || empresa?.loja_descricao || settings.slogan || ''
      ).trim() || `Confira os produtos e faça seu pedido online em ${storeTitle}.`;
    const metaImg =
      resolvePublicMetaUrl(empresa?.seo_imagem_url) ||
      resolvePublicMetaUrl(empresa?.logo_url) ||
      resolvePublicMetaUrl(settings.logo_url) ||
      resolvePublicMetaUrl(settings.banner_url) ||
      resolvePublicMetaUrl(empresa?.favicon_url);
    const pageUrl = `${window.location.origin}${window.location.pathname}`;

    document.title = storeTitle;
    setMeta('meta[name="description"]', 'name', 'description', storeDesc);
    setMeta('meta[property="og:type"]', 'property', 'og:type', 'website');
    setMeta('meta[property="og:title"]', 'property', 'og:title', storeTitle);
    setMeta('meta[property="og:description"]', 'property', 'og:description', storeDesc);
    setMeta('meta[property="og:url"]', 'property', 'og:url', pageUrl);
    setMeta('meta[name="twitter:title"]', 'name', 'twitter:title', storeTitle);
    setMeta('meta[name="twitter:description"]', 'name', 'twitter:description', storeDesc);
    if (metaImg) {
      setMeta('meta[property="og:image"]', 'property', 'og:image', metaImg);
      setMeta('meta[name="twitter:image"]', 'name', 'twitter:image', metaImg);
      setMeta('meta[name="twitter:card"]', 'name', 'twitter:card', 'summary_large_image');
    } else {
      setMeta('meta[name="twitter:card"]', 'name', 'twitter:card', 'summary');
    }
    applyStorePwaHead({
      slug: empresaSlug || empresa?.slug || null,
      empresaId,
      name: empresa?.nome || settings.nome_loja || storeTitle,
      logoUrl:
        resolvePublicMetaUrl(empresa?.logo_url) ||
        resolvePublicMetaUrl(settings.logo_url) ||
        resolvePublicMetaUrl(empresa?.favicon_url),
      themeColor: storePrimary,
    });
  }, [
    empresaSlug,
    empresaId,
    empresa?.slug,
    empresa?.seo_titulo,
    empresa?.nome,
    empresa?.seo_descricao,
    empresa?.loja_descricao,
    empresa?.seo_imagem_url,
    empresa?.logo_url,
    empresa?.favicon_url,
    settings.nome_loja,
    settings.slogan,
    settings.logo_url,
    settings.banner_url,
    storePrimary,
  ]);

  // Formulário simplificado de cadastro/checkout (isolado por empresa_id)
  const [nome, setNome] = useState('');
  const [telefone, setTelefone] = useState('');
  const [endereco, setEndereco] = useState('');
  const [numero, setNumero] = useState('');
  const [semNumero, setSemNumero] = useState(false);
  const [complemento, setComplemento] = useState('');
  const [bairro, setBairro] = useState('');
  const [cidade, setCidade] = useState('');
  const [isOtherCity, setIsOtherCity] = useState(false);
  const [estado, setEstado] = useState('');
  const [cep, setCep] = useState('');
  const [pontoReferencia, setPontoReferencia] = useState('');
  const [observacaoCliente, setObservacaoCliente] = useState('');
  const [selectedCheckoutAddressId, setSelectedCheckoutAddressId] = useState<string>('');
  const [formaPagamento, setFormaPagamento] = useState<InformativePayment>('pix');
  const [savedCheckoutAddress, setSavedCheckoutAddress] = useState<CheckoutSavedAddress | null>(null);

  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<SupabaseErrorState | null>(null);
  const [confirmation, setConfirmation] = useState<{
    pedidoId: string;
    produtos: number;
    taxaEntrega: number;
    total: number;
    itensCount: number;
    telefone: string;
  } | null>(null);

  // Taxa de entrega dinâmica (começa sempre com taxa_entrega_padrao da loja)
  const [taxaEntrega, setTaxaEntrega] = useState<number>(
    DEFAULT_STOREFRONT_SETTINGS.taxa_entrega_padrao
  );
  const [taxaOrigem, setTaxaOrigem] = useState<DeliveryFeeOrigin>('padrao');
  const [taxaLabel, setTaxaLabel] = useState<string>('taxa padrão');
  const [calculatingFee, setCalculatingFee] = useState(false);

  useEffect(() => {
    let active = true;
    const cleanSlug = String(empresaSlug || '').trim().toLowerCase();
    setLoading(true);
    setLoadError(null);
    setResolvedEmpresa(null);
    setResolvedPartner(null);
    setStoreSource('loading');
    setSettings(DEFAULT_STOREFRONT_SETTINGS);
    setSeller(null);
    setAllProducts([]);
    setProducts([]);
    setDeliveryFees([]);
    setBuiltPizzas([]);
    setPizzaBuilderProduct(null);
    setPizzaBuilderFlavorSeed(null);
    setShowBuiltPizzasDrawer(false);
    setPartnerPizzaWs(null);
    setPartnerOrderReceipt(null);

    // 1. Só executa a busca se slug && slug.trim().length > 0 (evita erro "query: Too small")
    if (!cleanSlug) {
      setStoreSource('not_found');
      setLoading(false);
      return () => {
        active = false;
      };
    }

    if (demoStore) {
      const demoProds = demoProductsToProdutos(demoStore);
      setStoreSource('empresa');
      setSettings({
        ...DEFAULT_STOREFRONT_SETTINGS,
        loja_ativa: true,
        nome_loja: demoStore.nome,
        slogan: demoStore.descricao,
        whatsapp_contato: demoStore.whatsapp,
        chave_pix: `${demoStore.slug}@lojaky.demo`,
        taxa_entrega_padrao: demoStore.taxa_entrega_padrao,
      });
      setSeller(null);
      setAllProducts(demoProds);
      setProducts(demoProds);
      setDeliveryFees(
        demoStore.cidades_atendidas.map((c, idx) => ({
          id: `demo-fee-${demoStore.slug}-${idx}`,
          cidade: c,
          bairro: null,
          valor: demoStore.taxa_entrega_padrao,
          ativo: true,
        }))
      );
      setTaxaEntrega(demoStore.taxa_entrega_padrao);
      setTaxaOrigem('padrao');
      setTaxaLabel('taxa padrão');
      setBannerError(false);
      setLogoError(false);

      const demoCustSess = getDemoCustomerSession();
      const demoCust = demoCustSess ? getDemoCustomerById(demoCustSess.clienteId) : null;
      if (demoCust) {
        setNome(demoCust.nome);
        setTelefone(demoCust.telefone);
        setIdentifiedPhone(demoCust.telefone_normalizado);
        setLookupPhoneInput(demoCust.telefone);
        setEndereco(demoCust.endereco);
        setNumero(demoCust.numero);
        setBairro(demoCust.bairro);
        setCidade(demoCust.cidade);
        setEstado(demoCust.estado);
        setIdentifiedClient({
          id: demoCust.id,
          nome: demoCust.nome,
          telefone: demoCust.telefone_normalizado,
          endereco: demoCust.endereco,
          numero: demoCust.numero,
          bairro: demoCust.bairro,
          cidade: demoCust.cidade,
          estado: demoCust.estado,
          ponto_referencia: '',
          observacoes: '',
        });
      }
      setLoading(false);
      return () => {
        active = false;
      };
    }

    const resolveStorefront = async () => {
      try {
        // 2. Primeiro busca o slug em public.empresas
        const empLookup = await fetchPublicEmpresaFromRpcOrFallback(cleanSlug, null);
        if (!active) return;

        if (empLookup.data && empLookup.data.id) {
          const mappedEmpresa = mapPublicEmpresaRow(empLookup.data, cleanSlug);
          setResolvedEmpresa(mappedEmpresa);
          setResolvedPartner(null);
          setStoreSource('empresa');

          const res = await fetchPublicStorefrontContext({
            sellerSlug,
            isResellerMode,
            empresaId: mappedEmpresa.id,
            empresaSlug: mappedEmpresa.slug || cleanSlug,
          });
          if (!active) return;

          if (res.notFound) {
            setResolvedEmpresa(null);
            setStoreSource('not_found');
            return;
          }

          const activeFees = (res.deliveryFees || []).filter((f) => f.ativo !== false);
          setSettings(res.settings);
          setSeller(res.seller);
          setAllProducts(res.allProducts);
          setProducts(res.visibleProducts);
          setDeliveryFees(activeFees);
          setTaxaEntrega(
            Math.max(
              0,
              Number(res.settings.taxa_entrega_padrao) ||
                DEFAULT_STOREFRONT_SETTINGS.taxa_entrega_padrao
            )
          );
          setTaxaOrigem('padrao');
          setTaxaLabel('taxa padrão');
          setBannerError(false);
          setLogoError(false);
          if (res.error) {
            setLoadError(res.error.message);
          }
          return;
        }

        // 3. Não encontrou em public.empresas -> OBRIGATORIAMENTE consulta parceiro_portal via RPC
        const partnerRes = await portalObterParceiroPorSlug(cleanSlug);
        if (!active) return;

        if (partnerRes.ok && partnerRes.data && partnerRes.data.id) {
          const partner = partnerRes.data;
          // 4. Carrega produtos EXCLUSIVAMENTE via portal_listar_produtos_parceiro(parceiro.id)
          const prodsRes = await portalListarProdutosParceiro(partner.id);
          if (!active) return;

          const partnerProducts =
            prodsRes.ok && Array.isArray(prodsRes.data)
              ? prodsRes.data
                  .filter((p) => p.disponivel !== false)
                  .map((p) => portalProdutoToProduto(p))
              : [];

          const feeVal = Math.max(0, Number(partner.taxa_entrega_padrao) || 0);
          const partnerFees: TaxaEntregaBairro[] = (partner.cidades_atendidas || [])
            .map((c, idx) => ({
              id: `partner-fee-${partner.id}-${idx}`,
              cidade: c,
              bairro: null,
              bairro_ou_regiao: c,
              valor: feeVal,
              valor_taxa: feeVal,
              ativo: true,
            }));

          const rawWhatsapp = String(
            partner.raw?.whatsapp ||
              partner.raw?.whatsapp_oficial ||
              partner.raw?.telefone ||
              ''
          ).trim();
          const rawPix = String(partner.raw?.chave_pix || '').trim();

          setResolvedPartner(partner);
          setResolvedEmpresa(null);
          setStoreSource('parceiro_portal');
          setSettings({
            loja_ativa: partner.ativo_no_portal !== false,
            nome_loja: partner.nome,
            slogan: partner.descricao_curta || '',
            banner_url: partner.capa_url || '',
            logo_url: partner.logo_url || '',
            chave_pix: rawPix,
            whatsapp_contato: rawWhatsapp,
            taxa_entrega_padrao: Math.max(0, Number(partner.taxa_entrega_padrao) || 0),
            regras_entrega: partner.prazo_estimado
              ? `Prazo estimado: ${partner.prazo_estimado}.`
              : DEFAULT_STOREFRONT_SETTINGS.regras_entrega,
          });
          setSeller(null);
          setAllProducts(partnerProducts);
          setProducts(partnerProducts);
          setDeliveryFees(partnerFees);
          setTaxaEntrega(Math.max(0, Number(partner.taxa_entrega_padrao) || 0));
          setTaxaOrigem('padrao');
          setTaxaLabel('taxa padrão');
          setBannerError(false);
          setLogoError(false);
          if (partner.tipo_preview === 'pizzaria') {
            const localPizzaWs = readPartnerWorkspace(partner.id, {
              nome: partner.nome,
              slug: partner.slug,
              descricao: partner.descricao_curta,
              tipo: 'pizzaria',
            });
            setPartnerPizzaWs(localPizzaWs);
            void fetchRemotePartnerPizzaCatalog(partner.id, {
              nome: partner.nome,
              slug: partner.slug,
              descricao: partner.descricao_curta,
            }).then((syncedWs) => {
              if (active) setPartnerPizzaWs(syncedWs);
            });
          } else {
            setPartnerPizzaWs(null);
          }
          if (!prodsRes.ok && prodsRes.error) {
            setLoadError(prodsRes.error);
          }
          return;
        }

        // 5. Não encontrado em nenhuma das duas tabelas
        setResolvedEmpresa(null);
        setResolvedPartner(null);
        setStoreSource('not_found');
      } catch {
        if (!active) return;
        setResolvedEmpresa(null);
        setResolvedPartner(null);
        setStoreSource('not_found');
      } finally {
        if (active) setLoading(false);
      }
    };

    void resolveStorefront();

    return () => {
      active = false;
    };
  }, [sellerSlug, isResellerMode, empresaSlug, demoStore]);

  // Mantém sabores/tamanhos/bordas sincronizados se o parceiro editar no painel
  useEffect(() => {
    if (!isPizzariaPartner || !resolvedPartner?.id) return;
    return subscribePartnerWorkspace((changedId) => {
      if (!changedId || changedId === resolvedPartner.id) {
        setPartnerPizzaWs(
          readPartnerWorkspace(resolvedPartner.id, {
            nome: resolvedPartner.nome,
            slug: resolvedPartner.slug,
            descricao: resolvedPartner.descricao_curta,
            tipo: 'pizzaria',
          })
        );
      }
    });
  }, [isPizzariaPartner, resolvedPartner?.id, resolvedPartner?.nome, resolvedPartner?.slug, resolvedPartner?.descricao_curta]);

  const applyCustomerAccountToForm = (
    account: CustomerAccount,
    options?: { preferDb?: boolean }
  ) => {
    const addrKey = resolveCustomerAddressKey(account.telefone, account.cliente_id || account.id);
    const dbAddresses = Array.isArray(account.enderecos) ? account.enderecos : [];
    const preferDb = options?.preferDb !== false;
    const syncedAddresses = preferDb && dbAddresses.length > 0 ? dbAddresses : (() => {
      const cachedSession = readCachedStoreSession(empresaSlug);
      const scoped = readScopedCustomerAddresses(empresaSlug, addrKey);
      const sessionMatches =
        cachedSession &&
        resolveCustomerAddressKey(cachedSession.telefone, cachedSession.clienteId) === addrKey;
      return mergeCustomerAddresses(
        dbAddresses,
        sessionMatches ? cachedSession?.endereco || null : null,
        scoped,
        { preferDb: dbAddresses.length > 0 }
      );
    })();
    const syncedAccount: CustomerAccount = {
      ...account,
      enderecos: syncedAddresses,
    };
    setCustomerAccount(syncedAccount);
    // Pega sempre o endereço principal de account.enderecos (enderecos.find(e => e.principal) ?? enderecos[0])
    const primaryAddress =
      syncedAddresses.find((e) => e.principal) ??
      syncedAddresses[0] ??
      null;
    const phoneDigits = normalizeBrazilianWhatsApp(account.telefone);
    setIdentifiedPhone(phoneDigits);
    setLookupPhoneInput(formatBrazilianWhatsAppMask(phoneDigits));
    if (account.nome) setNome(account.nome);
    if (phoneDigits) setTelefone(formatBrazilianWhatsAppMask(phoneDigits));
    if (primaryAddress) {
      const parsedPrimary = parseConcatenatedAddress({
        endereco: primaryAddress.endereco,
        numero: primaryAddress.numero,
        bairro: primaryAddress.bairro,
        cidade: primaryAddress.cidade,
        estado: primaryAddress.estado,
      });
      const currentServedCities = getServedCitiesFromTaxas(deliveryFees);
      const matchedCity = matchServedCityOption(parsedPrimary.cidade, currentServedCities);
      const resolvedCity = matchedCity || parsedPrimary.cidade || '';
      const rawNum = String(parsedPrimary.numero || primaryAddress.numero || '').trim();
      const isSemNum = /^s\/?n\.?$/i.test(rawNum) || /^sem\s*n[uú]mero$/i.test(rawNum);
      setSelectedCheckoutAddressId(primaryAddress.id);
      setEndereco(parsedPrimary.endereco || '');
      setNumero(isSemNum ? '' : rawNum);
      setSemNumero(isSemNum);
      setComplemento(primaryAddress.complemento || '');
      setBairro(parsedPrimary.bairro || '');
      if (resolvedCity) {
        setCidade(resolvedCity);
        setEstado(parsedPrimary.estado || inferUfFromCity(resolvedCity) || '');
        setIsOtherCity(false);
      }
      if (primaryAddress.cep) setCep(formatCepMask(primaryAddress.cep));
      if (primaryAddress.ponto_referencia) {
        setPontoReferencia(primaryAddress.ponto_referencia);
      }
      if (primaryAddress.observacoes !== null && primaryAddress.observacoes !== undefined) {
        setObservacaoCliente(primaryAddress.observacoes);
      }
      if (empresaId) {
        const syncedSaved = saveCheckoutAddressLocal({
          empresaId,
          userId: account.cliente_id || account.id,
          address: {
            nome: account.nome || nome || '',
            telefone: phoneDigits || telefone || '',
            cidade: resolvedCity,
            rua: parsedPrimary.endereco || '',
            numero: isSemNum ? '' : rawNum,
            sem_numero: isSemNum,
            complemento: primaryAddress.complemento || '',
            bairro: parsedPrimary.bairro || '',
            referencia: primaryAddress.ponto_referencia || '',
            cep: primaryAddress.cep || undefined,
            estado: parsedPrimary.estado || inferUfFromCity(resolvedCity) || undefined,
            observacoes: primaryAddress.observacoes || undefined,
          },
        });
        if (syncedSaved) setSavedCheckoutAddress(syncedSaved);
      }
      setIdentifiedClient({
        id: account.cliente_id,
        nome: account.nome || 'Cliente',
        telefone: phoneDigits,
        endereco: parsedPrimary.endereco || '',
        numero: parsedPrimary.numero || '',
        bairro: parsedPrimary.bairro || '',
        cidade: resolvedCity,
        estado: parsedPrimary.estado || '',
        ponto_referencia: primaryAddress.ponto_referencia || '',
        observacoes: primaryAddress.observacoes || '',
      });
    } else {
      setIdentifiedClient({
        id: account.cliente_id,
        nome: account.nome || 'Cliente',
        telefone: phoneDigits,
        endereco: '',
        numero: '',
        bairro: '',
        cidade: '',
        estado: '',
        ponto_referencia: '',
        observacoes: '',
      });
    }
  };

  const checkoutAddresses = useMemo<CustomerAddress[]>(() => {
    if (!customerAccount) return [];
    const dbAddresses = Array.isArray(customerAccount.enderecos)
      ? customerAccount.enderecos
      : [];
    if (dbAddresses.length > 0) return dbAddresses;
    const addrKey = resolveCustomerAddressKey(
      customerAccount.telefone,
      customerAccount.cliente_id || customerAccount.id
    );
    const cachedSession = readCachedStoreSession(empresaSlug);
    const scoped = readScopedCustomerAddresses(empresaSlug, addrKey);
    const sessionMatches =
      cachedSession &&
      resolveCustomerAddressKey(cachedSession.telefone, cachedSession.clienteId) === addrKey;
    return mergeCustomerAddresses(
      dbAddresses,
      sessionMatches ? cachedSession?.endereco || null : null,
      scoped,
      { preferDb: dbAddresses.length > 0 }
    );
  }, [customerAccount, empresaSlug]);

  const activeOrdersCount = useMemo(() => {
    const fromHydrated = Array.isArray(tokenHydratedOrders)
      ? tokenHydratedOrders.filter((o) => isOrderActiveStatus(o.status))
      : [];
    if (fromHydrated.length > 0) return fromHydrated.length;
    return recentOrderBanner ? 1 : 0;
  }, [tokenHydratedOrders, recentOrderBanner]);

  const primaryActiveOrderId = useMemo(() => {
    const firstActive = Array.isArray(tokenHydratedOrders)
      ? tokenHydratedOrders.find((o) => isOrderActiveStatus(o.status))
      : null;
    return firstActive?.id || recentOrderBanner?.pedidoId || undefined;
  }, [tokenHydratedOrders, recentOrderBanner]);

  const quickOrderHref = useMemo(() => {
    const onSubdomain =
      typeof window !== 'undefined' &&
      Boolean(empresaSlug) &&
      window.location.hostname.toLowerCase().startsWith(`${empresaSlug}.`);
    const base =
      empresaSlug && !onSubdomain
        ? `/pedido/${encodeURIComponent(empresaSlug)}`
        : '/pedido';
    return sellerSlug ? `${base}?v=${encodeURIComponent(sellerSlug)}` : base;
  }, [empresaSlug, sellerSlug]);

  const hasSavedCheckoutSummary = Boolean(
    endereco.trim() && numero.trim() && bairro.trim() && cidade.trim() && nome.trim() && normalizeBrazilianWhatsApp(telefone).length >= 10
  );

  const handleSelectCheckoutAddress = (target: CustomerAddress | 'temp') => {
    if (target === 'temp') {
      setSelectedCheckoutAddressId('__temp__');
      setEndereco('');
      setNumero('');
      setBairro('');
      setCidade('');
      setIsOtherCity(false);
      setCep('');
      setPontoReferencia('');
      return;
    }
    const parsedTarget = parseConcatenatedAddress({
      endereco: target.endereco,
      numero: target.numero,
      bairro: target.bairro,
      cidade: target.cidade,
      estado: target.estado,
    });
    const matchedCity = matchServedCityOption(
      parsedTarget.cidade,
      getServedCitiesFromTaxas(deliveryFees)
    );
    const resolvedCity = matchedCity || parsedTarget.cidade || '';
    setSelectedCheckoutAddressId(target.id);
    setEndereco(parsedTarget.endereco || '');
    setNumero(parsedTarget.numero || '');
    setBairro(parsedTarget.bairro || '');
    setCidade(resolvedCity);
    setIsOtherCity(false);
    setEstado(parsedTarget.estado || inferUfFromCity(resolvedCity) || '');
    setCep(target.cep ? formatCepMask(target.cep) : '');
    setPontoReferencia(target.ponto_referencia || '');
    setObservacaoCliente(target.observacoes || '');
  };

  // Restaura somente a sessão local da loja atual (isolada por empresaSlug).
  useEffect(() => {
    let active = true;
    // Ao trocar de loja, limpa imediatamente qualquer conta/dado da loja anterior.
    setCustomerAccount(null);
    setTokenHydratedOrders(null);
    setActiveTrackingSession(null);
    setStoreSessionError(null);
    setIdentifiedClient(null);
    setIdentifiedPhone('');
    setLookupPhoneInput('');
    setSavedCheckoutAddress(null);
    setNome('');
    setTelefone('');
    setEndereco('');
    setNumero('');
    setSemNumero(false);
    setComplemento('');
    setBairro('');
    setCidade('');
    setEstado('');
    setCep('');
    setPontoReferencia('');
    setObservacaoCliente('');
    setIsAccountModalOpen(false);
    setIsTrackerOpen(false);
    hydratedTokenKeyRef.current = '';

    const loadAuthenticatedCustomer = async () => {
      if (!empresaSlug || storeSource !== 'empresa') return;
      if (typeof window !== 'undefined') {
        const params = new URLSearchParams(window.location.search || '');
        if (params.get('pedido')?.trim() && params.get('tk')?.trim()) {
          return;
        }
      }

      // Hidratação instantânea a partir da sessão isolada da loja (lojacq_store_session:<slug>)
      const cachedSession = readCachedStoreSession(empresaSlug);
      if (cachedSession && active) {
        const snapshot = buildAccountSnapshotFromSession(cachedSession);
        if (snapshot) {
          applyCustomerAccountToForm(snapshot);
        }
        if (Array.isArray(cachedSession.pedidos) && cachedSession.pedidos.length > 0) {
          setTokenHydratedOrders(cachedSession.pedidos);
        }
        if (cachedSession.trackingPedidoId && cachedSession.trackingToken) {
          setActiveTrackingSession({
            pedidoId: cachedSession.trackingPedidoId,
            token: cachedSession.trackingToken,
          });
        }
      }

      const session = await getCustomerSession(empresaSlug);
      if (!active || !session) return;
      const res = await fetchCustomerAccount(empresaSlug);
      if (!active) return;
      if (!res.ok || !res.data) {
        if (res.rawError) {
          setStoreSessionError(extractSupabaseError(res.rawError));
        }
        return;
      }
      applyCustomerAccountToForm(res.data);
      const refreshed = readCachedStoreSession(empresaSlug);
      if (refreshed && Array.isArray(refreshed.pedidos) && refreshed.pedidos.length > 0) {
        setTokenHydratedOrders(refreshed.pedidos);
      } else if (res.data.status_vinculo === 'vinculado') {
        void fetchCustomerOrders(empresaSlug).then((ordRes) => {
          if (active && ordRes.ok && Array.isArray(ordRes.data)) {
            setTokenHydratedOrders(ordRes.data);
          }
        });
      }
      if (refreshed?.trackingPedidoId && refreshed?.trackingToken) {
        setActiveTrackingSession({
          pedidoId: refreshed.trackingPedidoId,
          token: refreshed.trackingToken,
        });
      }
    };
    void loadAuthenticatedCustomer();

    const unsubscribe = onCustomerAuthStateChange((session) => {
      if (!active) return;
      if (!session || session.empresaSlug !== empresaSlug.trim().toLowerCase()) {
        setCustomerAccount(null);
        setTokenHydratedOrders(null);
        setActiveTrackingSession(null);
        return;
      }
      const snapshot = buildAccountSnapshotFromSession(session);
      if (snapshot) {
        applyCustomerAccountToForm(snapshot);
      }
      if (Array.isArray(session.pedidos) && session.pedidos.length > 0) {
        setTokenHydratedOrders(session.pedidos);
      }
      if (session.trackingPedidoId && session.trackingToken) {
        setActiveTrackingSession({
          pedidoId: session.trackingPedidoId,
          token: session.trackingToken,
        });
      }
      if (empresaSlug) {
        void fetchCustomerAccount(empresaSlug).then((res) => {
          if (active && res.ok && res.data) {
            applyCustomerAccountToForm(res.data, { preferDb: true });
            if (res.data.status_vinculo === 'vinculado') {
              void fetchCustomerOrders(empresaSlug).then((ordRes) => {
                if (active && ordRes.ok && Array.isArray(ordRes.data)) {
                  setTokenHydratedOrders(ordRes.data);
                }
              });
            }
          }
        });
      }
    });

    return () => {
      active = false;
      unsubscribe();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [empresaSlug, storeSource]);

  // P2: Carrega endereço salvo isolado por `empresa_id` (prioridade: perfil autenticado > localStorage)
  const applySavedCheckoutAddressToState = React.useCallback(
    (addr: CheckoutSavedAddress) => {
      const currentCities = getServedCitiesFromTaxas(deliveryFees);
      const matchedCity = matchServedCityOption(addr.cidade, currentCities);
      const resolvedCity = matchedCity || addr.cidade || '';
      setNome(addr.nome || '');
      setTelefone(addr.telefone ? formatBrazilianWhatsAppMask(addr.telefone) : '');
      setEndereco(addr.rua || '');
      setSemNumero(Boolean(addr.sem_numero));
      setNumero(addr.sem_numero ? '' : addr.numero || '');
      setComplemento(addr.complemento || '');
      setBairro(addr.bairro || '');
      if (resolvedCity) {
        setCidade(resolvedCity);
        setEstado(addr.estado || inferUfFromCity(resolvedCity) || '');
        setIsOtherCity(false);
      } else {
        setCidade('');
        setEstado('');
      }
      setCep(addr.cep ? formatCepMask(addr.cep) : '');
      setPontoReferencia(addr.referencia || '');
      setObservacaoCliente(addr.observacoes || '');
    },
    [deliveryFees]
  );

  useEffect(() => {
    if (!empresaId || storeSource !== 'empresa') return;
    const preferred = resolvePreferredSavedCheckoutAddress({
      empresaId,
      account: customerAccount,
      telefone: identifiedPhone || telefone,
    });
    if (preferred) {
      setSavedCheckoutAddress(preferred);
      if (!endereco.trim() && !cidade.trim() && isAddressComplete(preferred)) {
        applySavedCheckoutAddressToState(preferred);
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [empresaId, storeSource, customerAccount, deliveryFees.length]);

  // Lê ?tab=acompanhar e/ou ?pedido=<id> (+ opcional ?tk=<token> ou ?tel=<digits>)
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search || '');
    const tabParam = String(params.get('tab') || '').trim().toLowerCase();
    const pedidoId = String(params.get('pedido') || '').trim();
    const tkParam = String(params.get('tk') || '').trim();
    const wantsTracker = tabParam === 'acompanhar' || Boolean(pedidoId) || Boolean(tkParam);
    if (!wantsTracker) return;

    const telParam = normalizeBrazilianWhatsApp(params.get('tel') || '');

    // Quando há token individual (tk), não lê telefone/sessão do localStorage nem mistura cliente logado.
    if (tkParam && pedidoId) {
      setRecentOrderBanner({ pedidoId, phone: '' });
      setTrackingTokenParam(tkParam);
      setIsTrackerOpen(true);
      return;
    }

    const storedTel = empresaSlug ? loadSavedStorefrontPhone(empresaSlug) : '';
    const effectivePhone = telParam || storedTel;

    if (telParam && empresaSlug) {
      saveStorefrontPhone(empresaSlug, telParam);
    }
    if (effectivePhone) {
      setIdentifiedPhone(effectivePhone);
      setLookupPhoneInput(formatBrazilianWhatsAppMask(effectivePhone));
    }
    if (pedidoId) {
      setRecentOrderBanner({ pedidoId, phone: effectivePhone });
    }
    if (tkParam) {
      setTrackingTokenParam(tkParam);
      setIsTrackerOpen(true);
      return;
    }
    if (effectivePhone) {
      setIsTrackerOpen(true);
    } else if (tabParam === 'acompanhar') {
      setAuthModalPurpose('track');
      setIsAuthModalOpen(true);
    }
  }, [empresaSlug]);

  // SSO Global Lojaky: mantém cliente logado e endereço salvo pré-carregados ao trocar de loja
  useEffect(() => {
    const hydrateFromGlobal = (sess: GlobalCustomerSession | null) => {
      setGlobalCustomerSession(sess);
      if (!sess) return;
      const cleanTel = normalizeBrazilianWhatsApp(sess.telefone);
      if (cleanTel.length >= 10) {
        setIdentifiedPhone((prev) => prev || cleanTel);
        setTelefone((prev) => prev || cleanTel);
        setLookupPhoneInput((prev) => prev || formatBrazilianWhatsAppMask(cleanTel));
      }
      const canonicalName = pickPreferredCustomerName(sess.nome);
      if (canonicalName) {
        setNome(canonicalName);
      }
      const addr = sess.endereco_salvo;
      if (addr) {
        const rua = String(addr.rua || addr.endereco || '').trim();
        const num = addr.sem_numero ? 'S/N' : String(addr.numero || '').trim();
        const b = String(addr.bairro || '').trim();
        const c = String(addr.cidade || '').trim();
        const uf = String(addr.estado || inferUfFromCity(c) || '').trim();
        if (rua) setEndereco((prev) => prev || rua);
        if (num) setNumero((prev) => prev || num);
        if (addr.sem_numero) setSemNumero(true);
        if (addr.complemento) setComplemento((prev) => prev || String(addr.complemento));
        if (b) setBairro((prev) => prev || b);
        if (c) setCidade((prev) => prev || c);
        if (uf) setEstado((prev) => prev || uf);
        if (addr.cep) setCep((prev) => prev || String(addr.cep));
        const ref = String(addr.referencia || addr.ponto_referencia || '').trim();
        if (ref) setPontoReferencia((prev) => prev || ref);
        if (addr.observacoes) {
          setObservacaoCliente((prev) => prev || String(addr.observacoes));
        }
        if (rua && b && c) {
          setSavedCheckoutAddress((prev) =>
            prev
              ? { ...prev, nome: canonicalName || prev.nome }
              : {
                  nome: canonicalName || '',
                  telefone: cleanTel,
                  cidade: c,
                  rua,
                  numero: addr.sem_numero ? '' : num,
                  sem_numero: Boolean(addr.sem_numero),
                  complemento: String(addr.complemento || ''),
                  bairro: b,
                  referencia: ref,
                  cep: addr.cep || undefined,
                  estado: uf || undefined,
                  observacoes: addr.observacoes || undefined,
                  updated_at: sess.updated_at,
                }
          );
          setIdentifiedClient((prev) =>
            prev
              ? { ...prev, nome: canonicalName || prev.nome }
              : {
                  id: sess.cliente_id || sess.id,
                  nome: canonicalName || '',
                  telefone: cleanTel,
                  endereco: rua,
                  numero: num || 'S/N',
                  bairro: b,
                  cidade: c,
                  estado: uf,
                  ponto_referencia: ref,
                  observacoes: String(addr.observacoes || ''),
                }
          );
        }
      }
    };

    hydrateFromGlobal(readGlobalCustomerSession());
    return subscribeGlobalCustomerSession((nextSess) => {
      hydrateFromGlobal(nextSess);
    });
  }, [empresaSlug]);

  // Ao abrir qualquer loja (parceira ou principal) já com sessão única, revalida nome/endereço no banco (1x por loja+telefone)
  const linkedPartnerKeyRef = React.useRef<string>('');
  useEffect(() => {
    const phoneForSync =
      globalCustomerSession?.telefone_digits || globalCustomerSession?.telefone;
    if (!phoneForSync) return;
    if (isPartnerStore && !resolvedPartner?.id) return;
    const targetParceiroId =
      isPartnerStore && resolvedPartner?.id ? resolvedPartner.id : null;
    const key = `${targetParceiroId || empresaSlug || 'main'}:${phoneForSync}`;
    if (linkedPartnerKeyRef.current === key) return;
    linkedPartnerKeyRef.current = key;
    void portalIdentificarClientePorTelefone({
      telefone: phoneForSync,
      nome: null,
      endereco_salvo: null,
      parceiro_id: targetParceiroId,
      preferRemoteName: true,
    });
  }, [
    isPartnerStore,
    resolvedPartner?.id,
    empresaSlug,
    globalCustomerSession?.telefone_digits,
    globalCustomerSession?.telefone,
  ]);

  const handleTokenSessionValidated = React.useCallback(
    (pedidoId: string, token: string, force = false) => {
      if (!empresaSlug || !pedidoId || !token) return;
      const dedupeKey = `${empresaSlug}:${pedidoId}:${token}`;
      if (!force && hydratedTokenKeyRef.current === dedupeKey) return;
      hydratedTokenKeyRef.current = dedupeKey;

      void hydrateStoreSessionFromToken(empresaSlug, pedidoId, token, empresaId, {
        notify: false,
      }).then((res) => {
        if (!res.ok || !res.data) {
          hydratedTokenKeyRef.current = '';
          if (res.rawError) {
            setStoreSessionError(extractSupabaseError(res.rawError));
          } else if (res.error) {
            setStoreSessionError({
              code: res.invalidReason || null,
              message: res.error,
              details: null,
              hint: null,
            });
          }
          return;
        }
        setStoreSessionError(null);
        applyCustomerAccountToForm(res.data.account);
        setTokenHydratedOrders(res.data.orders);
        setActiveTrackingSession({ pedidoId, token });
      });
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [empresaSlug, empresaId]
  );

  // Hidratação automática imediata sempre que a URL da loja receber pedido + tk
  useEffect(() => {
    if (typeof window === 'undefined' || !empresaSlug) return;
    const params = new URLSearchParams(window.location.search || '');
    const pedidoId = String(params.get('pedido') || '').trim();
    const tkParam = String(params.get('tk') || '').trim();
    if (!pedidoId || tkParam.length < 16) return;
    handleTokenSessionValidated(pedidoId, tkParam);
  }, [empresaSlug, handleTokenSessionValidated]);

  const handleStartNewOrder = () => {
    // Limpa apenas o carrinho e a etapa de checkout, mantendo sessão e endereços salvos da empresa atual
    setConfirmation(null);
    setQuantities({});
    setBuiltPizzas([]);
    setPizzaBuilderProduct(null);
    setPizzaBuilderFlavorSeed(null);
    setShowBuiltPizzasDrawer(false);
    setPartnerOrderReceipt(null);
    setIsCheckoutOpen(false);
    setIsTrackerOpen(false);
    setTrackingTokenParam(null);
    setSubmitError(null);
    if (empresaId) {
      const preferred = resolvePreferredSavedCheckoutAddress({
        empresaId,
        account: customerAccount,
        telefone: identifiedPhone || telefone,
      });
      if (preferred) {
        setSavedCheckoutAddress(preferred);
        if (isAddressComplete(preferred)) {
          applySavedCheckoutAddressToState(preferred);
        }
      }
    }
    if (typeof window !== 'undefined') {
      try {
        const url = new URL(window.location.href);
        const changed =
          url.searchParams.has('tab') ||
          url.searchParams.has('pedido') ||
          url.searchParams.has('tel') ||
          url.searchParams.has('tk');
        if (changed) {
          url.searchParams.delete('tab');
          url.searchParams.delete('pedido');
          url.searchParams.delete('tel');
          url.searchParams.delete('tk');
          const cleanSearch = url.searchParams.toString();
          window.history.replaceState(
            {},
            '',
            `${url.pathname}${cleanSearch ? `?${cleanSearch}` : ''}${url.hash}`
          );
        }
      } catch {
        // ignore history errors
      }
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  };

  const handleCloseTracker = () => {
    const pendingPedido = recentOrderBanner?.pedidoId || activeTrackingSession?.pedidoId || '';
    const pendingToken = trackingTokenParam || activeTrackingSession?.token || '';
    setIsTrackerOpen(false);
    setTrackingTokenParam(null);
    setConfirmation(null);
    setIsCheckoutOpen(false);

    // Garante que a sessão da loja esteja hidratada ao voltar do Acompanhar Pedido
    if (pendingPedido && pendingToken.length >= 16 && !customerAccount) {
      handleTokenSessionValidated(pendingPedido, pendingToken, true);
    }

    if (typeof window === 'undefined') return;
    try {
      const url = new URL(window.location.href);
      const changed =
        url.searchParams.has('tab') ||
        url.searchParams.has('pedido') ||
        url.searchParams.has('tel') ||
        url.searchParams.has('tk');
      if (changed) {
        url.searchParams.delete('tab');
        url.searchParams.delete('pedido');
        url.searchParams.delete('tel');
        url.searchParams.delete('tk');
        const cleanSearch = url.searchParams.toString();
        const cleanUrl = `${url.pathname}${cleanSearch ? `?${cleanSearch}` : ''}${url.hash}`;
        window.history.replaceState({}, '', cleanUrl);
      }
    } catch {
      // ignore URL cleanup errors
    }
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleOpenAuthModal = (purpose: 'account' | 'track') => {
    setAuthModalPurpose(purpose);
    setIsAuthModalOpen(true);
  };

  const handleOpenAccountTab = (tab: CustomerAccountTab) => {
    if (!customerAccount) {
      if (globalCustomerSession && (tab === 'pedidos' || isPartnerStore)) {
        setTrackingTokenParam(null);
        setIsTrackerOpen(true);
        return;
      }
      handleOpenAuthModal(tab === 'pedidos' ? 'track' : 'account');
      return;
    }
    setAccountModalTab(tab);
    setIsAccountModalOpen(true);
  };

  const handleOpenTrackOrder = (
    specificPedidoId?: string,
    opts?: { forceList?: boolean }
  ) => {
    const hasAccountOrPhone = Boolean(
      customerAccount?.status_vinculo === 'vinculado' ||
        globalCustomerSession?.telefone ||
        confirmation?.telefone ||
        recentOrderBanner?.phone ||
        identifiedPhone ||
        customerAccount?.telefone
    );

    if (opts?.forceList || hasAccountOrPhone) {
      setTrackingTokenParam(null);
      if (specificPedidoId) {
        setRecentOrderBanner({
          pedidoId: specificPedidoId,
          phone:
            identifiedPhone ||
            customerAccount?.telefone ||
            confirmation?.telefone ||
            recentOrderBanner?.phone ||
            '',
        });
      }
      setIsTrackerOpen(true);
      return;
    }

    if (
      activeTrackingSession?.pedidoId &&
      activeTrackingSession?.token &&
      (!specificPedidoId || specificPedidoId === activeTrackingSession.pedidoId)
    ) {
      setRecentOrderBanner({
        pedidoId: activeTrackingSession.pedidoId,
        phone: identifiedPhone || customerAccount?.telefone || '',
      });
      setTrackingTokenParam(activeTrackingSession.token);
      setIsTrackerOpen(true);
      return;
    }

    if (customerAccount?.status_vinculo === 'pendente_revisao') {
      handleOpenAccountTab('pedidos');
      return;
    }
    handleOpenAuthModal('track');
  };

  const handleCustomerSignOut = async () => {
    await signOutCustomerAccount(empresaSlug);
    if (empresaSlug) clearSavedStorefrontPhone(empresaSlug);
    if (empresaId && empresaId !== empresaSlug) clearSavedStorefrontPhone(empresaId);
    clearGlobalCustomerSession();
    hydratedTokenKeyRef.current = '';
    setCustomerAccount(null);
    setGlobalCustomerSession(null);
    setTokenHydratedOrders(null);
    setJustCreatedOrder(null);
    setActiveTrackingSession(null);
    setTrackingTokenParam(null);
    setStoreSessionError(null);
    setIdentifiedClient(null);
    setIdentifiedPhone('');
    setLookupPhoneInput('');
    setIsAccountModalOpen(false);
    setIsProfileMenuOpen(false);
    setIsTrackerOpen(false);
    toast.success('Você saiu da sua conta.');
  };

  const servedCities = useMemo(
    () => getServedCitiesFromTaxas(deliveryFees),
    [deliveryFees]
  );

  // Quando as cidades atendidas terminam de carregar após a conta do cliente,
  // garante que o chip da cidade correspondente seja selecionado automaticamente.
  useEffect(() => {
    if (!cidade.trim() || servedCities.length === 0) return;
    const matched = matchServedCityOption(cidade, servedCities);
    if (matched && matched !== cidade) {
      setCidade(matched);
      setIsOtherCity(false);
    }
  }, [cidade, servedCities]);

  const handleSelectServedCity = (city: string) => {
    setIsOtherCity(false);
    setCidade(city);
    const inferredUf = inferUfFromCity(city) || 'PR';
    setEstado(inferredUf);
  };

  const handleSelectOtherCity = () => {
    setIsOtherCity(true);
    setCidade('');
  };

  // Busca dinâmica em cascata via RPC calcular_taxa_entrega (debounce ~400ms)
  useEffect(() => {
    if (loading) return;
    let cancelled = false;
    const defaultFee = Math.max(
      0,
      Number(settings.taxa_entrega_padrao) ||
        DEFAULT_STOREFRONT_SETTINGS.taxa_entrega_padrao
    );

    if (storeSource !== 'empresa' || (!cidade.trim() && !bairro.trim())) {
      setTaxaEntrega(defaultFee);
      setTaxaOrigem('padrao');
      setTaxaLabel('taxa padrão');
      setCalculatingFee(false);
      return;
    }

    setCalculatingFee(true);
    const timer = setTimeout(() => {
      calcularTaxaEntregaRPC({
        p_cidade: cidade,
        p_bairro: bairro,
        fallbackFee: defaultFee,
        cachedFees: deliveryFees,
      })
        .then((res) => {
          if (cancelled) return;
          setTaxaEntrega(Math.max(0, Number(res.valor) || 0));
          setTaxaOrigem(res.origem);
          setTaxaLabel(res.label);
        })
        .finally(() => {
          if (!cancelled) setCalculatingFee(false);
        });
    }, 400);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [loading, storeSource, cidade, bairro, settings.taxa_entrega_padrao, deliveryFees]);

  const productCategories = useMemo(() => {
    const seen = new Set<string>();
    const list: string[] = [];
    for (const p of products) {
      const cat = String((p as { categoria?: string | null }).categoria || '').trim();
      if (!cat) continue;
      const key = cat.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      list.push(cat);
    }
    return list;
  }, [products]);

  const filteredProducts = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return products.filter((p) => {
      if (activeCategory) {
        const cat = String((p as { categoria?: string | null }).categoria || '').trim();
        if (cat.toLowerCase() !== activeCategory.toLowerCase()) return false;
      } else {
        if (activeFilter === 'kits' && p.tipo_produto !== 'kit') return false;
        if (activeFilter === 'avulsos' && p.tipo_produto === 'kit') return false;
      }
      if (!q) return true;
      return (
        String(p.nome || '').toLowerCase().includes(q) ||
        String(p.variacao || '').toLowerCase().includes(q) ||
        String((p as { categoria?: string | null }).categoria || '').toLowerCase().includes(q)
      );
    });
  }, [products, activeFilter, activeCategory, searchQuery]);

  const externalPizzaFlavors = useMemo<ExternalPizzaFlavorInput[]>(() => {
    if (!isPizzariaPartner) return [];
    return products.filter(isPizzaMenuProduct).map((p) => ({
      id: p.id,
      nome: p.nome,
      descricao: (p as { descricao?: string | null }).descricao || p.variacao || null,
      categoria: String((p as { categoria?: string | null }).categoria || '').trim() || null,
    }));
  }, [isPizzariaPartner, products]);

  // Seções agrupadas para a vitrine principal de qualquer parceiro `pizzaria`:
  // 1. Pizzas Tradicionais -> 2. Pizzas Especiais -> 3. Pizzas Premium (+ customizadas)
  const pizzariaCatalogSections = useMemo(() => {
    if (!isPizzariaPartner || !resolvedPartner) return [];
    const ws =
      partnerPizzaWs ||
      readPartnerWorkspace(resolvedPartner.id, {
        nome: resolvedPartner.nome,
        slug: resolvedPartner.slug,
        descricao: resolvedPartner.descricao_curta,
        tipo: 'pizzaria',
      });
    const activeTamanhos = (ws.pizza_tamanhos || []).filter((t) => t.ativo);
    const mergedSabores: PizzaSabor[] = (ws.pizza_sabores || [])
      .filter((s) => s.ativo)
      .map((s) => ({
        ...s,
        categoria: normalizePizzaCategoryName(s.categoria),
      }));

    // Inclui também produtos do catálogo real que ainda não estejam na lista de sabores
    products.filter(isPizzaMenuProduct).forEach((p) => {
      const pName = String(p.nome || '').trim();
      if (!pName) return;
      const exists = mergedSabores.some(
        (s) =>
          s.id === p.id ||
          s.nome.trim().toLowerCase() === pName.toLowerCase()
      );
      if (!exists) {
        mergedSabores.push({
          id: p.id,
          parceiro_id: resolvedPartner.id,
          nome: pName,
          descricao: String((p as { descricao?: string | null }).descricao || p.variacao || '').trim(),
          categoria: normalizePizzaCategoryName(
            String((p as { categoria?: string | null }).categoria || 'Tradicional')
          ),
          preco_adicional: 0,
          ativo: true,
        });
      }
    });

    const q = searchQuery.trim().toLowerCase();
    const visibleSabores = q
      ? mergedSabores.filter(
          (s) =>
            s.nome.toLowerCase().includes(q) ||
            s.descricao.toLowerCase().includes(q) ||
            s.categoria.toLowerCase().includes(q)
        )
      : mergedSabores;

    const order = ['Tradicional', 'Especial', 'Premium'];
    const map = new Map<string, PizzaSabor[]>();
    order.forEach((c) => map.set(c, []));
    (ws.pizza_categorias || []).forEach((c) => {
      const norm = normalizePizzaCategoryName(c);
      if (!map.has(norm)) map.set(norm, []);
    });
    visibleSabores.forEach((s) => {
      const cat = normalizePizzaCategoryName(s.categoria);
      if (!map.has(cat)) map.set(cat, []);
      map.get(cat)!.push(s);
    });

    const labelFor = (cat: string) => {
      const norm = normalizePizzaCategoryName(cat);
      if (norm === 'Tradicional') return 'Pizzas Tradicionais';
      if (norm === 'Especial') return 'Pizzas Especiais';
      if (norm === 'Premium') return 'Pizzas Premium';
      return `Pizzas ${norm}`;
    };

    return Array.from(map.entries())
      .filter(([, items]) => items.length > 0)
      .map(([categoria, items]) => {
        const prices = activeTamanhos
          .map((t) => getPizzaPriceForCategory(t, categoria))
          .filter((v) => v > 0);
        const minPrice = prices.length > 0 ? Math.min(...prices) : 0;
        return {
          categoria,
          titulo: labelFor(categoria),
          minPrice,
          items,
        };
      });
  }, [isPizzariaPartner, resolvedPartner, partnerPizzaWs, products, searchQuery]);

  const nonPizzaProducts = useMemo(() => {
    if (!isPizzariaPartner) return [];
    return filteredProducts.filter((p) => !isPizzaMenuProduct(p));
  }, [isPizzariaPartner, filteredProducts]);

  const nonPizzaSections = useMemo(() => {
    if (!isPizzariaPartner || nonPizzaProducts.length === 0) return [];
    const map = new Map<string, Produto[]>();
    nonPizzaProducts.forEach((p) => {
      const label = resolveNonPizzaSectionLabel({
        nome: p.nome,
        categoria: String((p as { categoria?: string | null }).categoria || ''),
      });
      if (!map.has(label)) map.set(label, []);
      map.get(label)!.push(p);
    });
    const order = ['Bebidas', 'Porções & Acompanhamentos', 'Sobremesas', 'Geral'];
    return Array.from(map.entries())
      .sort(([a], [b]) => {
        const ia = order.indexOf(a);
        const ib = order.indexOf(b);
        return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib);
      })
      .map(([titulo, items]) => ({ titulo, items }));
  }, [isPizzariaPartner, nonPizzaProducts]);

  const builtPizzaSelectedItems = useMemo<
    Array<{ produto: Produto; quantidade: number }>
  >(() => {
    if (!isPizzariaPartner) return [];
    return builtPizzas.map((bp) => ({
      quantidade: bp.quantidade,
      produto: {
        id: `${PIZZA_CART_PREFIX}${bp.key}`,
        created_at: new Date().toISOString(),
        nome: bp.selection.resumo_cozinha,
        variacao: null,
        preco_custo: 0,
        preco_venda: bp.selection.preco_total,
        estoque_atual: 99,
        ativo: true,
        tipo_produto: 'raiz',
        exibir_loja_virtual: true,
        empresa_id: resolvedPartner?.id || null,
      },
    }));
  }, [isPizzariaPartner, builtPizzas, resolvedPartner?.id]);

  const selectedItems = useMemo(() => {
    const regular = products
      .map((p) => ({
        produto: p,
        quantidade: Math.max(0, quantities[p.id] || 0),
      }))
      .filter((it) => it.quantidade > 0);
    return isPizzariaPartner ? [...regular, ...builtPizzaSelectedItems] : regular;
  }, [products, quantities, isPizzariaPartner, builtPizzaSelectedItems]);

  const totalItemsCount = useMemo(
    () => selectedItems.reduce((sum, it) => sum + it.quantidade, 0),
    [selectedItems]
  );

  const subtotal = useMemo(
    () =>
      selectedItems.reduce(
        (sum, it) => sum + (Number(it.produto.preco_venda) || 0) * it.quantidade,
        0
      ),
    [selectedItems]
  );

  const totalComEntrega = useMemo(
    () => Number((subtotal + Math.max(0, Number(taxaEntrega) || 0)).toFixed(2)),
    [subtotal, taxaEntrega]
  );

  const formatDeliveryFeeLabel = (value: number) =>
    value === 0 ? 'Grátis' : formatBRL(value);

  const defaultFeeFormatted = useMemo(
    () =>
      formatBRL(
        Math.max(
          0,
          Number(settings.taxa_entrega_padrao) ||
            DEFAULT_STOREFRONT_SETTINGS.taxa_entrega_padrao
        )
      ),
    [settings.taxa_entrega_padrao]
  );

  const normalizeWhatsappDigits = (raw?: string | null): string => {
    let digits = cleanPhoneDigits(raw || '');
    if (!digits) return '';
    // Remove zeros à esquerda (ex.: 011999999999 -> 11999999999)
    digits = digits.replace(/^0+/, '');
    if (digits.length < 10) return '';
    if (digits.startsWith('55') && digits.length >= 12) return digits;
    if (digits.length === 10 || digits.length === 11) return `55${digits}`;
    return digits;
  };

  const whatsappDigits = useMemo(() => {
    const sellerDigits = normalizeWhatsappDigits(seller?.telefone || '');
    if (sellerDigits) return sellerDigits;
    return normalizeWhatsappDigits(settings.whatsapp_contato || '');
  }, [seller?.telefone, settings.whatsapp_contato]);

  const whatsappHref = useMemo(() => {
    const storeTitle = empresa?.nome || settings.nome_loja || 'sua loja';
    const greeting = seller?.nome
      ? `Olá, ${seller.nome}! Vim pelo link da loja ${storeTitle} e gostaria de tirar uma dúvida ou fazer um pedido.`
      : `Olá! Gostaria de tirar uma dúvida sobre os produtos de ${storeTitle}.`;
    const msg = encodeURIComponent(greeting);
    if (!whatsappDigits) return null;
    return `https://wa.me/${whatsappDigits}?text=${msg}`;
  }, [whatsappDigits, empresa?.nome, settings.nome_loja, seller?.nome]);

  const monogram = useMemo(() => {
    return (
      (settings.nome_loja || 'GM')
        .trim()
        .split(/\s+/)
        .filter((w) => w.length > 0 && w !== '-')
        .slice(0, 2)
        .map((w) => w[0]?.toUpperCase() || '')
        .join('') || 'GM'
    );
  }, [settings.nome_loja]);

  const updateBuiltPizzaQty = (key: string, delta: number) => {
    setBuiltPizzas((prev) =>
      prev
        .map((bp) =>
          bp.key === key
            ? { ...bp, quantidade: Math.max(0, Math.min(99, bp.quantidade + delta)) }
            : bp
        )
        .filter((bp) => bp.quantidade > 0)
    );
  };

  const removeBuiltPizza = (key: string) => {
    setBuiltPizzas((prev) => prev.filter((bp) => bp.key !== key));
  };

  const handleConfirmBuiltPizza = (selection: PizzaBuildSelection) => {
    const signature = `${selection.resumo_cozinha}__${selection.preco_total.toFixed(2)}`;
    setBuiltPizzas((prev) => {
      const existing = prev.find((bp) => bp.key === signature);
      if (existing) {
        return prev.map((bp) =>
          bp.key === signature ? { ...bp, quantidade: Math.min(99, bp.quantidade + 1) } : bp
        );
      }
      return [...prev, { key: signature, quantidade: 1, selection }];
    });
    setPizzaBuilderProduct(null);
    setPizzaBuilderFlavorSeed(null);
    toast.success(`Pizza adicionada: ${formatBRL(selection.preco_total)}`);
  };

  const updateQty = (product: Produto, delta: number) => {
    if (product.id.startsWith(PIZZA_CART_PREFIX)) {
      const key = product.id.slice(PIZZA_CART_PREFIX.length);
      updateBuiltPizzaQty(key, delta);
      return;
    }
    const maxStock = getProductAvailableStock(product, allProducts);
    setQuantities((prev) => {
      const current = prev[product.id] || 0;
      const next = Math.max(0, Math.min(maxStock, current + delta));
      return { ...prev, [product.id]: next };
    });
  };

  const removeProductFromCart = (productId: string) => {
    if (productId.startsWith(PIZZA_CART_PREFIX)) {
      const key = productId.slice(PIZZA_CART_PREFIX.length);
      removeBuiltPizza(key);
      return;
    }
    setQuantities((prev) => {
      const next = { ...prev };
      delete next[productId];
      return next;
    });
  };

  const handleCopyPix = async () => {
    if (!settings.chave_pix) return;
    try {
      await navigator.clipboard.writeText(settings.chave_pix);
      toast.success('Chave Pix copiada!');
    } catch {
      toast.error('Não foi possível copiar automaticamente.');
    }
  };

  const handleSubmit = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    setSubmitError(null);

    const normalizedPhone = normalizeBrazilianWhatsApp(telefone);
    setTelefone(formatBrazilianWhatsAppMask(normalizedPhone));

    if (selectedItems.length === 0) {
      setSubmitError({ message: 'Escolha pelo menos 1 produto do catálogo.' });
      return;
    }
    if (normalizedPhone.length < 10) {
      setSubmitError({ message: 'Informe um WhatsApp válido com DDD.' });
      return;
    }
    if (!nome.trim()) {
      setSubmitError({ message: 'Informe seu nome completo.' });
      return;
    }
    if (requiresCep && cep.replace(/\D/g, '').length < 8) {
      setSubmitError({ message: 'Informe um CEP válido com 8 dígitos.' });
      return;
    }
    if (isOtherCity) {
      setSubmitError({
        message:
          'Essa cidade não está na nossa área de entrega automática. Fale conosco pelo WhatsApp para consultar disponibilidade.',
      });
      return;
    }
    if (!endereco.trim() || !bairro.trim() || !cidade.trim()) {
      setSubmitError({
        message:
          'Preencha Rua/Logradouro, Bairro e selecione uma Cidade atendida para entregarmos seu pedido.',
      });
      return;
    }
    if (!semNumero && !numero.trim()) {
      setSubmitError({
        message: 'Informe o número do endereço ou marque "Não tenho número".',
      });
      return;
    }

    const finalUf = (estado || inferUfFromCity(cidade) || '').trim().toUpperCase().slice(0, 2);

    setSubmitting(true);
    try {
      if (isPartnerStore && resolvedPartner) {
        const partnerFee = Math.max(0, Number(resolvedPartner.taxa_entrega_padrao) || 0);
        setTaxaEntrega(partnerFee);
        const enderecoResumo = [
          [endereco.trim(), semNumero ? 'S/N' : numero.trim()].filter(Boolean).join(', '),
          complemento.trim() ? `Comp: ${complemento.trim()}` : '',
          bairro.trim(),
          [cidade.trim(), finalUf].filter(Boolean).join(' - '),
        ]
          .filter(Boolean)
          .join(' · ');

        const partnerItens = selectedItems.map((it) => {
          const isBuilt = it.produto.id.startsWith(PIZZA_CART_PREFIX);
          const unitPrice = Number(it.produto.preco_venda) || 0;
          const matchedBuilt = isBuilt
            ? builtPizzas.find((bp) => `${PIZZA_CART_PREFIX}${bp.key}` === it.produto.id)
            : null;
          return {
            produto_id: isBuilt ? null : it.produto.id,
            nome: it.produto.nome,
            quantidade: it.quantidade,
            preco_unitario: Number(unitPrice.toFixed(2)),
            subtotal: Number((unitPrice * it.quantidade).toFixed(2)),
            detalhes: matchedBuilt
              ? {
                  tamanho: matchedBuilt.selection.tamanho.nome,
                  fatias: matchedBuilt.selection.tamanho.fatias,
                  sabores: matchedBuilt.selection.sabores.map((s) => s.nome),
                  borda: matchedBuilt.selection.borda.nome,
                  exclusoes: matchedBuilt.selection.exclusoes,
                  observacoes: matchedBuilt.selection.observacoes,
                }
              : null,
          };
        });

        const finalSubtotal = Number(subtotal.toFixed(2));
        const finalTotal = Number((finalSubtotal + partnerFee).toFixed(2));

        // Envio REAL isolado em parceiro_portal via RPC portal_criar_pedido_parceiro (status em_analise)
        const rpcRes = await portalCriarPedidoParceiro({
          parceiro_id: resolvedPartner.id,
          cliente_nome: nome.trim(),
          cliente_telefone: normalizedPhone,
          endereco_resumo: enderecoResumo,
          itens: partnerItens,
          forma_pagamento: formaPagamento,
          subtotal: finalSubtotal,
          taxa_entrega: partnerFee,
          total: finalTotal,
        });

        if (!rpcRes.ok || !rpcRes.data) {
          const errMsg =
            rpcRes.error || 'Não foi possível enviar o pedido para a loja parceira.';
          setSubmitError({ message: errMsg });
          toast.error(errMsg);
          return;
        }

        // Espelha na fila local de produção do parceiro (estritamente isolado por parceiro_id)
        try {
          createDemoOrder({
            empresaId: resolvedPartner.id,
            empresaSlug: resolvedPartner.slug,
            empresaNome: resolvedPartner.nome,
            clienteId: null,
            clienteNome: nome.trim(),
            clienteTelefone: normalizedPhone,
            endereco: endereco.trim(),
            numero: semNumero ? 'S/N' : numero.trim(),
            bairro: bairro.trim(),
            cidade: cidade.trim(),
            estado: finalUf,
            formaPagamento,
            canal: 'portal',
            itens: partnerItens.map((pi, idx) => ({
              produto_id: pi.produto_id || `pizza-${Date.now()}-${idx}`,
              nome: pi.nome,
              quantidade: pi.quantidade,
              preco_unitario: pi.preco_unitario,
              subtotal: pi.subtotal,
            })),
            taxaEntrega: partnerFee,
            observacoes: observacaoCliente.trim() || null,
          });
        } catch {
          // espelhamento local é auxiliar; o pedido oficial já está salvo no Supabase via RPC
        }

        // Sincroniza identidade global única Lojaky (SSO por telefone) + vínculo cliente_parceiros desta loja
        void portalIdentificarClientePorTelefone({
          telefone: normalizedPhone,
          nome: nome.trim(),
          parceiro_id: resolvedPartner.id,
          preferRemoteName: false,
          endereco_salvo: {
            rua: endereco.trim(),
            endereco: endereco.trim(),
            numero: semNumero ? 'S/N' : numero.trim(),
            sem_numero: semNumero,
            complemento: complemento.trim() || undefined,
            bairro: bairro.trim(),
            cidade: cidade.trim(),
            estado: finalUf || undefined,
            cep: cep.trim() || undefined,
            referencia: pontoReferencia.trim() || undefined,
            ponto_referencia: pontoReferencia.trim() || undefined,
            observacoes: observacaoCliente.trim() || undefined,
          },
        });

        saveStorefrontPhone(empresaSlug, normalizedPhone);
        setIdentifiedPhone(normalizedPhone);
        setLookupPhoneInput(formatBrazilianWhatsAppMask(normalizedPhone));

        // Abre o mesmo modal pós-pedido unificado (StorefrontOrderTracker) usado pela Sabor Caipira
        const createdPartnerTracked: TrackedOrder = {
          id: rpcRes.data.id,
          pedido_id: rpcRes.data.id,
          codigo_curto: rpcRes.data.codigo_entrega,
          cliente_nome: nome.trim(),
          cliente_telefone: normalizedPhone,
          endereco_resumo: enderecoResumo,
          logradouro: endereco.trim(),
          numero: semNumero ? 'S/N' : numero.trim(),
          bairro: bairro.trim(),
          cidade: cidade.trim(),
          uf: finalUf,
          ponto_referencia: pontoReferencia.trim() || undefined,
          observacao_cliente: observacaoCliente.trim() || undefined,
          status: rpcRes.data.status || 'em_analise',
          criado_em: new Date().toISOString(),
          created_at: new Date().toISOString(),
          data_entrega: null,
          taxa_entrega: partnerFee,
          valor_produtos: finalSubtotal,
          subtotal_produtos: finalSubtotal,
          valor_total: finalTotal,
          itens_resumo: partnerItens
            .map((it) => `${it.quantidade}x ${it.nome}`)
            .join(', '),
          quantidade_total: partnerItens.reduce((s, it) => s + it.quantidade, 0),
          itens: partnerItens.map((it) => ({
            nome: it.nome,
            quantidade: it.quantidade,
            preco_unitario: it.preco_unitario,
            subtotal: it.subtotal,
          })),
          em_rota: false,
          lat: null,
          lng: null,
          precisao_m: null,
          posicao_atualizada_em: null,
          servidor_agora: new Date().toISOString(),
          idade_segundos: null,
          empresa_id: resolvedPartner.id,
          forma_pagamento: formaPagamento,
          status_pagamento: null,
        };

        setJustCreatedOrder(createdPartnerTracked);
        setRecentOrderBanner({
          pedidoId: rpcRes.data.id,
          phone: normalizedPhone,
        });
        setTrackingTokenParam(null);
        setPartnerOrderReceipt(null);
        setQuantities({});
        setBuiltPizzas([]);
        setShowBuiltPizzasDrawer(false);
        setIsCheckoutOpen(false);
        setIsTrackerOpen(true);
        toast.success(`Pedido recebido! Código #${rpcRes.data.codigo_entrega}`);
        window.scrollTo({ top: 0, behavior: 'smooth' });
        return;
      }

      const feeRes = await calcularTaxaEntregaRPC({
        p_cidade: cidade,
        p_bairro: bairro,
        fallbackFee: Math.max(
          0,
          Number(settings.taxa_entrega_padrao) ||
            DEFAULT_STOREFRONT_SETTINGS.taxa_entrega_padrao
        ),
        cachedFees: deliveryFees,
      });
      const finalTaxa = Math.max(0, Number(feeRes.valor) || 0);
      setTaxaEntrega(finalTaxa);
      setTaxaOrigem(feeRes.origem);
      setTaxaLabel(feeRes.label);

      const obsWithCep = [
        cep.trim() ? `CEP: ${cep.trim()}` : null,
        isNationalMode ? 'Modalidade: Nacional' : null,
        observacaoCliente.trim() || null,
      ]
        .filter(Boolean)
        .join(' • ');

      if (demoStore) {
        const demoCustSess = getDemoCustomerSession();
        const createdDemo = createDemoOrder({
          empresaId: demoStore.id,
          empresaSlug: demoStore.slug,
          empresaNome: demoStore.nome,
          clienteId: demoCustSess?.clienteId || null,
          clienteNome: nome,
          clienteTelefone: normalizedPhone,
          endereco,
          numero,
          bairro,
          cidade,
          estado: finalUf,
          formaPagamento,
          canal: orderChannel,
          itens: selectedItems.map((it) => {
            const unitPrice = Number(it.produto.preco_venda) || 0;
            return {
              produto_id: it.produto.id,
              nome: it.produto.nome,
              quantidade: it.quantidade,
              preco_unitario: unitPrice,
              subtotal: Number((unitPrice * it.quantidade).toFixed(2)),
            };
          }),
          taxaEntrega: finalTaxa,
          observacoes: obsWithCep || null,
        });
        saveStorefrontPhone(empresaSlug, normalizedPhone);
        setIdentifiedPhone(normalizedPhone);
        setLookupPhoneInput(formatBrazilianWhatsAppMask(normalizedPhone));
        setJustCreatedOrder(demoOrderToTrackedOrder(createdDemo));
        setRecentOrderBanner({ pedidoId: createdDemo.id, phone: normalizedPhone });
        setTrackingTokenParam(null);
        setConfirmation(null);
        setQuantities({});
        setIsCheckoutOpen(false);
        setIsTrackerOpen(true);
        toast.success('Pedido recebido! Ele está em análise pela loja.');
        window.scrollTo({ top: 0, behavior: 'smooth' });
        return;
      }

      const res = await submitPublicStorefrontOrder({
        nome,
        telefone: normalizedPhone,
        endereco,
        numero: semNumero ? 'S/N' : numero,
        complemento,
        semNumero,
        bairro,
        cidade,
        estado: finalUf,
        pontoReferencia,
        observacaoCliente: obsWithCep,
        formaPagamento,
        vendedorId: seller?.id || null,
        vendedorNome: seller?.nome || null,
        vendedorSlug: seller?.slug || sellerSlug || null,
        isResellerMode,
        items: selectedItems,
        allProducts,
        taxaEntrega: finalTaxa,
        empresaId,
        empresaSlug,
        canal: orderChannel,
      });

      if (!res.ok || !res.data) {
        setSubmitError(
          res.error || {
            code: null,
            message: 'Erro ao enviar seu pedido. Tente novamente.',
            details: null,
            hint: null,
          }
        );
        return;
      }

      const savedPhone = res.data.telefoneNormalizado || normalizedPhone;
      saveStorefrontPhone(empresaSlug, savedPhone);
      setIdentifiedPhone(savedPhone);
      setLookupPhoneInput(formatBrazilianWhatsAppMask(savedPhone));

      const submittedNumber = semNumero ? 'S/N' : numero.trim();
      const parsedSubmitted = parseConcatenatedAddress({
        endereco,
        numero: submittedNumber,
        bairro,
        cidade,
        estado: finalUf,
      });
      // Sincroniza identidade global única Lojaky (SSO por telefone)
      void portalIdentificarClientePorTelefone({
        telefone: savedPhone,
        nome: nome.trim(),
        parceiro_id: isPartnerStore && resolvedPartner?.id ? resolvedPartner.id : null,
        preferRemoteName: false,
        endereco_salvo: {
          rua: parsedSubmitted.endereco || endereco.trim(),
          endereco: parsedSubmitted.endereco || endereco.trim(),
          numero: semNumero ? 'S/N' : parsedSubmitted.numero || numero.trim(),
          sem_numero: semNumero,
          complemento: complemento.trim() || undefined,
          bairro: parsedSubmitted.bairro || bairro.trim(),
          cidade: parsedSubmitted.cidade || cidade.trim(),
          estado: parsedSubmitted.estado || finalUf || undefined,
          cep: cep.trim() || undefined,
          referencia: pontoReferencia.trim() || undefined,
          ponto_referencia: pontoReferencia.trim() || undefined,
          observacoes: observacaoCliente.trim() || undefined,
        },
      });
      // P2: persiste sempre no localStorage isolado por empresa_id e sincroniza no perfil quando autenticado
      if (empresaId) {
        const persisted = await persistCheckoutAddress({
          empresaId,
          empresaSlug,
          account: customerAccount,
          saveToProfile: Boolean(customerAccount),
          address: {
            nome: nome.trim(),
            telefone: savedPhone,
            cidade: parsedSubmitted.cidade || cidade.trim(),
            rua: parsedSubmitted.endereco || endereco.trim(),
            numero: semNumero ? '' : parsedSubmitted.numero || numero.trim(),
            sem_numero: semNumero,
            complemento: complemento.trim(),
            bairro: parsedSubmitted.bairro || bairro.trim(),
            referencia: pontoReferencia.trim(),
            cep: cep.trim() || undefined,
            estado: parsedSubmitted.estado || finalUf || undefined,
            observacoes: observacaoCliente.trim() || undefined,
          },
        });
        if (persisted.saved) setSavedCheckoutAddress(persisted.saved);
        if (persisted.updatedAccount) setCustomerAccount(persisted.updatedAccount);
      }

      // Mantém o endereço principal intacto quando o pedido usou endereço secundário ou temporário
      const usedAlternateAddress =
        checkoutAddresses.length > 0 &&
        (selectedCheckoutAddressId === '__temp__' ||
          checkoutAddresses.some(
            (a) => a.id === selectedCheckoutAddressId && !a.principal
          ));
      if (!usedAlternateAddress) {
        setIdentifiedClient({
          nome: nome.trim(),
          telefone: savedPhone,
          endereco: parsedSubmitted.endereco,
          numero: semNumero ? 'S/N' : parsedSubmitted.numero,
          bairro: parsedSubmitted.bairro,
          cidade: parsedSubmitted.cidade,
          estado: parsedSubmitted.estado || finalUf,
          ponto_referencia: pontoReferencia.trim(),
          observacoes: observacaoCliente.trim(),
        });
        const addrKey = resolveCustomerAddressKey(
          savedPhone,
          customerAccount?.cliente_id || customerAccount?.id
        );
        if (empresaSlug && addrKey) {
          saveScopedPrimaryAddress(empresaSlug, addrKey, {
            apelido: 'Endereço principal',
            endereco: parsedSubmitted.endereco,
            numero: semNumero ? 'S/N' : parsedSubmitted.numero,
            complemento: complemento.trim() || null,
            bairro: parsedSubmitted.bairro,
            cidade: parsedSubmitted.cidade,
            estado: parsedSubmitted.estado || finalUf,
            ponto_referencia: pontoReferencia.trim() || null,
            observacoes: observacaoCliente.trim() || null,
            principal: true,
          });
        }
      }

      // Garante token individual e hidrata sessão isolada da loja antes de abrir Acompanhamento
      let createdToken: string | null = null;
      if (res.data.pedidoId && empresaId) {
        const tokenRes = await ensureOrderTrackingToken(
          {
            id: res.data.pedidoId,
            empresa_id: empresaId,
            codigo_curto: null,
            tracking_token: null,
          },
          empresaSlug || undefined
        );
        if (tokenRes.ok && tokenRes.trackingToken) {
          createdToken = tokenRes.trackingToken;
        }
      }

      const nowIso = new Date().toISOString();
      const submittedProdutosTotal = Number(
        selectedItems
          .reduce((sum, it) => sum + (Number(it.produto.preco_venda) || 0) * it.quantidade, 0)
          .toFixed(2)
      );
      const submittedGrandTotal = Number((submittedProdutosTotal + finalTaxa).toFixed(2));
      const optimisticOrder: TrackedOrder = {
        id: res.data.pedidoId,
        pedido_id: res.data.pedidoId,
        codigo_curto: res.data.pedidoId.slice(0, 8).toUpperCase(),
        cliente_nome: nome.trim(),
        cliente_telefone: savedPhone,
        status: 'em_analise',
        criado_em: nowIso,
        created_at: nowIso,
        data_entrega: null,
        data_entrega_prevista: null,
        agendamento: null,
        taxa_entrega: finalTaxa,
        valor_produtos: submittedProdutosTotal,
        subtotal_produtos: submittedProdutosTotal,
        valor_total: submittedGrandTotal,
        itens_resumo: selectedItems
          .map((it) => `${it.quantidade}x ${it.produto.nome}`)
          .join(', '),
        quantidade_total: selectedItems.reduce((sum, it) => sum + it.quantidade, 0),
        itens: selectedItems.map((it) => {
          const unitPrice = Number(it.produto.preco_venda) || 0;
          return {
            nome: it.produto.nome,
            quantidade: it.quantidade,
            preco_unitario: unitPrice,
            subtotal: Number((unitPrice * it.quantidade).toFixed(2)),
          };
        }),
        em_rota: false,
        lat: null,
        lng: null,
        precisao_m: null,
        posicao_atualizada_em: null,
        servidor_agora: nowIso,
        idade_segundos: null,
        logradouro: endereco.trim(),
        numero: numero.trim(),
        bairro: bairro.trim(),
        cidade: cidade.trim(),
        uf: finalUf,
        ponto_referencia: pontoReferencia.trim() || null,
        observacao_cliente: observacaoCliente.trim() || null,
        empresa_id: empresaId || null,
        forma_pagamento: formaPagamento,
      };
      setJustCreatedOrder(optimisticOrder);
      setRecentOrderBanner({ pedidoId: res.data.pedidoId, phone: savedPhone });
      if (createdToken) {
        setActiveTrackingSession({ pedidoId: res.data.pedidoId, token: createdToken });
        handleTokenSessionValidated(res.data.pedidoId, createdToken, true);
      }
      // Abre a lista completa com o novo pedido em destaque quando o cliente tem telefone válido
      setTrackingTokenParam(savedPhone.length >= 10 ? null : createdToken);

      if (empresaSlug && customerAccount?.status_vinculo === 'vinculado') {
        void fetchCustomerOrders(empresaSlug).then((ordRes) => {
          if (ordRes.ok && Array.isArray(ordRes.data)) {
            setTokenHydratedOrders(ordRes.data);
          }
        });
      }

      // Fluxo direto sem loop: Finalizar pedido -> Acompanhamento (Em análise) -> Voltar para a Loja
      setConfirmation(null);
      setQuantities({});
      setIsCheckoutOpen(false);
      setIsTrackerOpen(true);
      toast.success('Pedido recebido! Ele está em análise pela loja.');
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } finally {
      setSubmitting(false);
    }
  };

  const storeDisplayName = empresa?.nome || settings.nome_loja;
  const storeShortDescription = (
    settings.slogan ||
    empresa?.seo_descricao ||
    ''
  ).trim();
  const hasHeroCover = Boolean(coverImageUrl) && !bannerError;
  const heroFallbackStyle: React.CSSProperties = {
    backgroundImage: `radial-gradient(circle at 18% 22%, rgba(255,255,255,0.22) 0%, transparent 45%), radial-gradient(circle at 86% 78%, rgba(255,255,255,0.14) 0%, transparent 50%), linear-gradient(125deg, ${storePrimary} 0%, ${storeSecondary} 100%)`,
  };
  const showKitsChip = useMemo(
    () => products.some((p) => p.tipo_produto === 'kit'),
    [products]
  );

  return (
    <div
      className="min-h-screen bg-[#F6F5F2] text-[#1C211E]"
      style={{ fontFamily: "'Plus Jakarta Sans', 'Inter', ui-sans-serif, system-ui, sans-serif" }}
    >
      <div className="max-w-xl md:max-w-4xl lg:max-w-5xl mx-auto min-h-screen bg-[#F6F5F2] md:bg-white/45 md:shadow-[0_0_48px_rgba(15,23,42,0.05)] flex flex-col">
        {loading ? (
          <div className="flex-1 flex flex-col items-center justify-center py-20 px-4 gap-3">
            <div className="w-8 h-8 border-2 border-[#166534] border-t-transparent rounded-full animate-spin" />
            <p className="text-sm font-semibold text-[#5C645E]">
              Carregando a loja...
            </p>
          </div>
        ) : storeSource === 'not_found' ? (
          <div className="flex-1 flex items-center justify-center p-4">
            <div className="w-full max-w-md bg-white border border-[#EAE5DC] rounded-3xl p-7 text-center space-y-4 shadow-sm">
              <div className="w-14 h-14 rounded-2xl bg-[#F1F5F9] text-[#475569] flex items-center justify-center mx-auto">
                <Store className="w-7 h-7" />
              </div>
              <h1 className="text-xl font-extrabold text-[#1F2421]">
                Loja não encontrada
              </h1>
              <p className="text-sm text-[#5C645E] leading-relaxed">
                Não encontramos nenhuma loja cadastrada para este endereço. Verifique o link ou volte ao portal para escolher uma loja disponível.
              </p>
              <a
                href="/portal"
                className="inline-flex items-center justify-center gap-2 h-11 px-5 rounded-xl bg-[#0F172A] hover:bg-[#0052FF] text-white text-sm font-bold shadow-sm transition-colors"
              >
                <span>Voltar ao Portal</span>
                <ArrowRight className="w-4 h-4" />
              </a>
            </div>
          </div>
        ) : !settings.loja_ativa ? (
          <div className="flex-1 flex items-center justify-center p-4">
            <div className="w-full max-w-md bg-white border border-[#EAE5DC] rounded-3xl p-7 text-center space-y-4 shadow-sm">
              <div className="w-14 h-14 rounded-2xl bg-[#DCFCE7] text-[#166534] flex items-center justify-center mx-auto">
                <Store className="w-7 h-7" />
              </div>
              <h1 className="text-xl font-extrabold text-[#1F2421]">
                Loja temporariamente fechada
              </h1>
              <p className="text-sm text-[#5C645E] leading-relaxed">
                Estamos pausando novos pedidos online por um instante. Fale com nossa equipe pelo WhatsApp ou volte em breve.
              </p>
              {whatsappHref && (
                <a
                  href={whatsappHref}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center justify-center gap-2 h-11 px-5 rounded-xl bg-[#25D366] text-white text-sm font-bold shadow-sm hover:opacity-95 transition-opacity"
                >
                  <MessageCircle className="w-4 h-4" />
                  <span>Chamar no WhatsApp</span>
                </a>
              )}
            </div>
          </div>
        ) : confirmation ? (
          <div className="flex-1 p-4 flex items-center justify-center">
            <div className="w-full bg-white border border-[#EAE5DC] rounded-3xl p-6 sm:p-8 text-center space-y-5 shadow-sm">
              <div className="w-16 h-16 rounded-full bg-[#DCFCE7] text-[#166534] flex items-center justify-center mx-auto">
                <CheckCircle2 className="w-9 h-9" />
              </div>
              <div className="space-y-2">
                <span className="inline-flex items-center px-2.5 py-0.5 rounded-md text-xs font-bold border bg-amber-100 text-amber-800 border-amber-300">
                  Em análise
                </span>
                <h1 className="text-2xl font-extrabold text-[#1F2421]">
                  Pedido recebido!
                </h1>
                <p className="text-sm text-[#5C645E] leading-relaxed max-w-sm mx-auto">
                  Pedido recebido! Ele está em análise pela loja.
                </p>
              </div>

              <div className="p-4 rounded-2xl bg-[#FAF8F5] border border-[#EAE5DC] text-sm space-y-2 max-w-sm mx-auto">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[#5C645E]">Protocolo</span>
                  <span className="tabular-nums font-bold text-[#1F2421]">
                    #{confirmation.pedidoId.slice(0, 8).toUpperCase()}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[#5C645E]">Itens selecionados</span>
                  <span className="tabular-nums font-bold text-[#1F2421]">
                    {confirmation.itensCount}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[#5C645E]">Produtos</span>
                  <span className="tabular-nums font-semibold text-[#1F2421]">
                    {formatBRL(confirmation.produtos)}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[#5C645E]">Taxa de entrega</span>
                  <span className="tabular-nums font-semibold text-[#1F2421]">
                    {confirmation.taxaEntrega === 0
                      ? 'Grátis'
                      : formatBRL(confirmation.taxaEntrega)}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2 border-t border-[#EAE5DC] pt-2">
                  <span className="font-bold text-[#1F2421]">Total</span>
                  <span className="tabular-nums text-base font-extrabold text-[#15803D]">
                    {formatBRL(confirmation.total)}
                  </span>
                </div>
              </div>

              <div className="p-3 rounded-xl bg-[#DCFCE7]/70 text-[#166534] text-xs font-semibold max-w-sm mx-auto">
                Lembrete: você não precisa pagar nada agora. O pagamento é feito somente na entrega ou após a confirmação.
              </div>

              <div className="max-w-sm mx-auto text-left pt-1">
                <StorefrontPwaInstallBanner
                  storeName={empresa?.nome || settings.nome_loja}
                  empresaId={empresaId || empresa?.id || null}
                  storeKey={empresaSlug || empresa?.slug || empresaId || null}
                  logoUrl={logoImageUrl}
                  primaryColor={storePrimary}
                />
              </div>

              <div className="flex flex-col sm:flex-row flex-wrap gap-2.5 justify-center pt-1">
                <button
                  type="button"
                  onClick={() => setIsTrackerOpen(true)}
                  className="h-11 px-5 rounded-xl bg-[#3B184B] text-white text-sm font-bold inline-flex items-center justify-center gap-2 shadow-sm hover:opacity-95 cursor-pointer"
                >
                  <Truck className="w-4 h-4" />
                  <span>Acompanhar Pedido</span>
                </button>
                {whatsappHref && (
                  <a
                    href={whatsappHref}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="h-11 px-5 rounded-xl bg-[#25D366] text-white text-sm font-bold inline-flex items-center justify-center gap-2 shadow-sm hover:opacity-95"
                  >
                    <MessageCircle className="w-4 h-4" />
                    <span>Falar no WhatsApp</span>
                  </a>
                )}
                <button
                  type="button"
                  onClick={handleStartNewOrder}
                  className="h-11 px-5 rounded-xl border border-[#EAE5DC] bg-white text-[#1F2421] text-sm font-bold hover:bg-[#FAF8F5] cursor-pointer"
                >
                  Fazer novo pedido
                </button>
              </div>
            </div>
          </div>
        ) : (
          <>
            {/* HERO COMPACTO COM IDENTIDADE DA MARCA */}
            <section className="bg-white border-b border-[#E7E2D8]">
              {/* Banner de capa (130px mobile / 170px desktop) */}
              <div
                className="relative h-[130px] sm:h-[170px] w-full overflow-hidden"
                style={hasHeroCover ? undefined : heroFallbackStyle}
              >
                {hasHeroCover && (
                  <img
                    src={coverImageUrl}
                    alt={`Capa de ${storeDisplayName}`}
                    referrerPolicy="no-referrer"
                    onError={() => setBannerError(true)}
                    className="w-full h-full object-cover"
                  />
                )}
                {/* Textura sutil para gradiente de fallback sem foto */}
                {!hasHeroCover && (
                  <div
                    aria-hidden="true"
                    className="absolute inset-0 opacity-20"
                    style={{
                      backgroundImage:
                        'repeating-linear-gradient(-45deg, rgba(255,255,255,0.2) 0px, rgba(255,255,255,0.2) 1px, transparent 1px, transparent 14px)',
                    }}
                  />
                )}
                {/* Scrim suave para garantir legibilidade do chip no topo */}
                <div
                  aria-hidden="true"
                  className="absolute inset-0 bg-gradient-to-t from-black/45 via-black/10 to-black/20"
                />

                {/* Canto superior esquerdo sobre a capa: Voltar ao Portal Lojaky + selo DEMO */}
                {(isFromPortal || demoStore || isPartnerStore) && (
                  <div className="absolute top-3 left-3.5 sm:top-4 sm:left-5 z-10 flex items-center gap-2">
                    <a
                      href="/portal"
                      className="h-9 px-3 rounded-full bg-white/88 hover:bg-white backdrop-blur-md border border-white/70 shadow-sm text-[#1C211E] text-xs font-bold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap"
                    >
                      <span>← Portal Lojaky</span>
                    </a>
                    {demoStore && (
                      <span className="px-2 py-1 rounded-md bg-amber-300/95 text-amber-950 text-[10px] font-extrabold shadow-xs">
                        DEMO
                      </span>
                    )}
                  </div>
                )}

                {/* Canto superior direito sobre a capa: chip translúcido do usuário (local ou SSO global) ou "Entrar" */}
                <div className="absolute top-3 right-3.5 sm:top-4 sm:right-5 z-10">
                  {customerAccount || globalCustomerSession ? (
                    <button
                      type="button"
                      onClick={() => setIsProfileMenuOpen(true)}
                      aria-label="Abrir menu da conta"
                      className="h-9 pl-1.5 pr-3 rounded-full bg-white/88 hover:bg-white backdrop-blur-md border border-white/70 shadow-sm text-[#1C211E] text-xs font-bold inline-flex items-center gap-2 cursor-pointer transition-colors"
                    >
                      <span
                        className="w-6 h-6 rounded-full text-white text-[10px] font-extrabold flex items-center justify-center overflow-hidden shrink-0"
                        style={{ backgroundColor: storePrimary }}
                      >
                        {customerAccount?.avatar_url && isSafeCoverUrl(customerAccount.avatar_url) ? (
                          <img
                            src={customerAccount.avatar_url}
                            alt={customerAccount.nome || 'Cliente'}
                            referrerPolicy="no-referrer"
                            className="w-full h-full object-cover"
                          />
                        ) : (
                          getCustomerInitials(
                            pickPreferredCustomerName(
                              globalCustomerSession?.nome,
                              customerAccount?.nome
                            ) || 'LK'
                          )
                        )}
                      </span>
                      <span className="max-w-[110px] truncate whitespace-nowrap">
                        {(
                          pickPreferredCustomerName(
                            globalCustomerSession?.nome,
                            customerAccount?.nome
                          ) || 'Conta'
                        ).split(' ')[0]}
                      </span>
                      <ChevronDown className="w-3.5 h-3.5 text-[#5C645E] shrink-0" />
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => handleOpenAuthModal('account')}
                      className="h-9 px-3.5 rounded-full bg-white/88 hover:bg-white backdrop-blur-md border border-white/70 shadow-sm text-[#1C211E] text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap"
                    >
                      <LogIn className="w-3.5 h-3.5 shrink-0" style={{ color: storePrimary }} />
                      <span>Entrar</span>
                    </button>
                  )}
                </div>
              </div>

              {/* Base inferior da capa: Logo arredondada sobreposta + Nome + Descrição curta + Selo */}
              <div className="px-4 sm:px-6 pb-3.5">
                <div className="flex items-end gap-3.5">
                  <div
                    className="relative -mt-8 sm:-mt-10 w-16 h-16 sm:w-[76px] sm:h-[76px] rounded-2xl border-4 border-white shadow-[0_6px_20px_rgba(15,23,42,0.14)] overflow-hidden shrink-0 flex items-center justify-center text-white z-10"
                    style={{ backgroundColor: logoImageUrl && !logoError ? '#FFFFFF' : storePrimary }}
                  >
                    {logoImageUrl && !logoError ? (
                      <img
                        src={logoImageUrl}
                        alt={storeDisplayName}
                        referrerPolicy="no-referrer"
                        onError={() => setLogoError(true)}
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <span className="text-lg sm:text-xl font-extrabold tracking-tight leading-none">
                        {monogram}
                      </span>
                    )}
                  </div>

                  <div className="min-w-0 flex-1 pt-2 pb-0.5 flex flex-wrap items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <h1 className="text-lg sm:text-2xl font-extrabold text-[#1C211E] tracking-tight leading-tight truncate">
                          {storeDisplayName}
                        </h1>
                        {isResellerMode && (
                          <span className="text-[11px] font-bold text-[#92400E] shrink-0">
                            · Revenda
                          </span>
                        )}
                      </div>
                    </div>

                    <span className="inline-flex items-center gap-1.5 text-[11px] sm:text-xs font-semibold text-[#4B554E] shrink-0 whitespace-nowrap">
                      {isNationalMode ? (
                        <Globe className="w-3.5 h-3.5 shrink-0" style={{ color: storePrimary }} />
                      ) : (
                        <Truck className="w-3.5 h-3.5 shrink-0" style={{ color: storePrimary }} />
                      )}
                      <span>{isNationalMode ? 'Envio nacional' : 'Entrega regional'}</span>
                    </span>
                  </div>
                </div>

                {storeShortDescription && (
                  <p className="mt-1.5 text-xs sm:text-[13px] text-[#5C645E] leading-relaxed line-clamp-2 max-w-2xl">
                    {storeShortDescription}
                  </p>
                )}

                {seller && (
                  <div className="mt-2 inline-flex items-center gap-1.5 text-[11px] font-semibold text-[#5B4527]">
                    <UserCheck className="w-3.5 h-3.5 text-[#8A6A3A] shrink-0" />
                    <span className="truncate">
                      Atendimento: <strong className="font-bold">{seller.nome}</strong>
                    </span>
                  </div>
                )}
              </div>
            </section>

            {/* NAVEGAÇÃO, FILTROS E BUSCA HARMÔNICOS (sticky discreto) */}
            <header className="sticky top-0 z-30 bg-white/95 backdrop-blur-md border-b border-[#E7E2D8]">
              <div className="px-4 sm:px-6 py-2 flex flex-col md:flex-row md:items-center md:justify-between gap-2">
                <nav
                  aria-label="Categorias e informações da loja"
                  className="flex items-center gap-1.5 overflow-x-auto no-scrollbar whitespace-nowrap min-w-0"
                >
                  <button
                    type="button"
                    onClick={() => {
                      setActiveFilter('inicio');
                      setActiveCategory('');
                    }}
                    className={`h-8 px-3.5 rounded-full text-xs font-bold transition-all cursor-pointer shrink-0 border whitespace-nowrap ${
                      activeFilter === 'inicio' && !activeCategory
                        ? 'text-white border-transparent shadow-xs'
                        : 'bg-[#F6F5F2] text-[#3F4741] border-transparent hover:bg-[#ECEAE4]'
                    }`}
                    style={
                      activeFilter === 'inicio' && !activeCategory
                        ? { backgroundColor: storePrimary }
                        : undefined
                    }
                  >
                    Início
                  </button>

                  {showKitsChip && (
                    <button
                      type="button"
                      onClick={() => {
                        setActiveFilter('kits');
                        setActiveCategory('');
                      }}
                      className={`h-8 px-3.5 rounded-full text-xs font-bold transition-all cursor-pointer shrink-0 border whitespace-nowrap ${
                        activeFilter === 'kits' && !activeCategory
                          ? 'text-white border-transparent shadow-xs'
                          : 'bg-[#F6F5F2] text-[#3F4741] border-transparent hover:bg-[#ECEAE4]'
                      }`}
                      style={
                        activeFilter === 'kits' && !activeCategory
                          ? { backgroundColor: storePrimary }
                          : undefined
                      }
                    >
                      Kits
                    </button>
                  )}

                  {isResellerMode && (
                    <button
                      type="button"
                      onClick={() => {
                        setActiveFilter('avulsos');
                        setActiveCategory('');
                      }}
                      className={`h-8 px-3.5 rounded-full text-xs font-bold transition-all cursor-pointer shrink-0 border whitespace-nowrap ${
                        activeFilter === 'avulsos' && !activeCategory
                          ? 'text-white border-transparent shadow-xs'
                          : 'bg-[#F6F5F2] text-[#3F4741] border-transparent hover:bg-[#ECEAE4]'
                      }`}
                      style={
                        activeFilter === 'avulsos' && !activeCategory
                          ? { backgroundColor: storePrimary }
                          : undefined
                      }
                    >
                      Avulsos
                    </button>
                  )}

                  {productCategories.map((cat) => {
                    const active = activeCategory.toLowerCase() === cat.toLowerCase();
                    return (
                      <button
                        key={cat}
                        type="button"
                        onClick={() => {
                          setActiveFilter('inicio');
                          setActiveCategory(active ? '' : cat);
                        }}
                        className={`h-8 px-3.5 rounded-full text-xs font-bold transition-all cursor-pointer shrink-0 border whitespace-nowrap ${
                          active
                            ? 'text-white border-transparent shadow-xs'
                            : 'bg-[#F6F5F2] text-[#3F4741] border-transparent hover:bg-[#ECEAE4]'
                        }`}
                        style={active ? { backgroundColor: storePrimary } : undefined}
                      >
                        {cat}
                      </button>
                    );
                  })}

                  <button
                    type="button"
                    onClick={() => setInfoModal('entregas')}
                    className="h-8 px-3 rounded-full text-xs font-semibold text-[#4B554E] hover:bg-[#F6F5F2] transition-colors cursor-pointer shrink-0 inline-flex items-center gap-1 whitespace-nowrap"
                  >
                    <Truck className="w-3.5 h-3.5 shrink-0" style={{ color: storePrimary }} />
                    <span>Entregas</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setInfoModal('informacoes')}
                    className="h-8 px-3 rounded-full text-xs font-semibold text-[#4B554E] hover:bg-[#F6F5F2] transition-colors cursor-pointer shrink-0 inline-flex items-center gap-1 whitespace-nowrap"
                  >
                    <Info className="w-3.5 h-3.5 shrink-0" style={{ color: storePrimary }} />
                    <span>Sobre</span>
                  </button>
                </nav>

                {aparencia.mostrar_busca && products.length > 0 && (
                  <div className="relative w-full md:w-64 lg:w-72 shrink-0">
                    <Search className="w-3.5 h-3.5 text-[#71717A] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type="text"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      placeholder="Buscar no catálogo..."
                      aria-label="Buscar no catálogo"
                      className="w-full h-9 pl-8.5 pr-8 rounded-xl bg-[#F6F5F2] border border-[#E7E2D8] text-xs text-[#1C211E] placeholder:text-[#787F7A] outline-none focus:bg-white focus:border-[#166534] transition-colors"
                    />
                    {searchQuery && (
                      <button
                        type="button"
                        aria-label="Limpar busca"
                        onClick={() => setSearchQuery('')}
                        className="absolute right-2 top-1/2 -translate-y-1/2 w-5 h-5 rounded-full text-[#71717A] hover:bg-[#E7E2D8] flex items-center justify-center cursor-pointer"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    )}
                  </div>
                )}
              </div>
            </header>

            {/* MENU / DRAWER LIMPO DO PERFIL DO CLIENTE */}
            {isProfileMenuOpen && (customerAccount || globalCustomerSession) && (
              <div
                className="fixed inset-0 z-50 bg-black/45 backdrop-blur-[1px] flex justify-end sm:items-start sm:justify-center sm:pt-16 p-0 sm:p-4"
                role="dialog"
                aria-modal="true"
                aria-label="Menu da conta"
                onClick={() => setIsProfileMenuOpen(false)}
              >
                <div
                  className="w-full max-w-[290px] sm:max-w-xs h-full sm:h-auto bg-white sm:rounded-2xl shadow-2xl border-l sm:border border-[#EAE5DC] flex flex-col overflow-hidden"
                  onClick={(e) => e.stopPropagation()}
                >
                  <div className="px-4 py-3.5 bg-[#FAF8F5] border-b border-[#EAE5DC] flex items-center justify-between gap-2.5">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <div
                        className="w-9 h-9 rounded-full text-white flex items-center justify-center shrink-0 text-xs font-black overflow-hidden"
                        style={{ backgroundColor: storePrimary }}
                      >
                        {customerAccount?.avatar_url && isSafeCoverUrl(customerAccount.avatar_url) ? (
                          <img
                            src={customerAccount.avatar_url}
                            alt={customerAccount.nome || 'Cliente'}
                            className="w-full h-full object-cover"
                          />
                        ) : (
                          getCustomerInitials(
                            pickPreferredCustomerName(
                              globalCustomerSession?.nome,
                              customerAccount?.nome
                            ) || 'LK'
                          )
                        )}
                      </div>
                      <div className="min-w-0">
                        <p className="text-sm font-extrabold text-[#1F2421] truncate">
                          {pickPreferredCustomerName(
                            globalCustomerSession?.nome,
                            customerAccount?.nome
                          ) || 'Conta'}
                        </p>
                        <p className="text-[11px] text-[#5C645E] flex items-center gap-1 font-mono truncate">
                          {(customerAccount?.telefone || globalCustomerSession?.telefone)
                            ? formatBrazilianWhatsAppMask(
                                customerAccount?.telefone || globalCustomerSession?.telefone || ''
                              )
                            : 'Conectado'}
                          <ShieldCheck className="w-3 h-3 text-[#059669] shrink-0" />
                        </p>
                      </div>
                    </div>
                    <button
                      type="button"
                      aria-label="Fechar menu"
                      onClick={() => setIsProfileMenuOpen(false)}
                      className="w-7 h-7 rounded-full hover:bg-[#EAE5DC] text-[#5C645E] inline-flex items-center justify-center shrink-0 cursor-pointer"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>

                  <div className="p-2 space-y-0.5 flex-1">
                    <button
                      type="button"
                      onClick={() => {
                        setIsProfileMenuOpen(false);
                        handleOpenAccountTab('perfil');
                      }}
                      className="w-full h-10 px-3 rounded-xl hover:bg-[#FAF8F5] text-left text-xs font-bold text-[#1F2421] flex items-center gap-2.5 cursor-pointer"
                    >
                      <User className="w-4 h-4" style={{ color: storePrimary }} />
                      <span>Minha conta</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        setIsProfileMenuOpen(false);
                        handleOpenAccountTab('pedidos');
                      }}
                      className="w-full h-10 px-3 rounded-xl hover:bg-[#FAF8F5] text-left text-xs font-bold text-[#1F2421] flex items-center justify-between gap-2 cursor-pointer"
                    >
                      <span className="inline-flex items-center gap-2.5">
                        <Package className="w-4 h-4" style={{ color: storePrimary }} />
                        <span>Meus pedidos</span>
                      </span>
                      {activeOrdersCount > 0 && (
                        <span
                          className="px-2 py-0.5 rounded-full text-[10px] font-extrabold text-white"
                          style={{ backgroundColor: storePrimary }}
                        >
                          {activeOrdersCount}
                        </span>
                      )}
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        setIsProfileMenuOpen(false);
                        handleOpenAccountTab('enderecos');
                      }}
                      className="w-full h-10 px-3 rounded-xl hover:bg-[#FAF8F5] text-left text-xs font-bold text-[#1F2421] flex items-center gap-2.5 cursor-pointer"
                    >
                      <MapPin className="w-4 h-4" style={{ color: storePrimary }} />
                      <span>Endereços</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        setIsProfileMenuOpen(false);
                        handleOpenTrackOrder(undefined, { forceList: true });
                      }}
                      className="w-full h-10 px-3 rounded-xl hover:bg-[#FAF8F5] text-left text-xs font-bold text-[#1F2421] flex items-center gap-2.5 cursor-pointer"
                    >
                      <Truck className="w-4 h-4" style={{ color: storePrimary }} />
                      <span>Acompanhar</span>
                    </button>

                    <a
                      href={quickOrderHref}
                      onClick={() => setIsProfileMenuOpen(false)}
                      className="w-full h-10 px-3 rounded-xl hover:bg-[#E7FCEB]/70 text-left text-xs font-bold text-[#075E54] flex items-center gap-2.5"
                    >
                      <MessageCircle className="w-4 h-4 text-[#16A34A]" />
                      <span>Pedido Rápido</span>
                    </a>

                    {!isPwaInstalled && !isStandalonePwa && (
                      <button
                        type="button"
                        onClick={async () => {
                          setIsProfileMenuOpen(false);
                          if (hasCapturedInstallPrompt()) {
                            await triggerInstallPrompt();
                          } else if (isIosSafari) {
                            toast('No Safari, toque em Compartilhar > Adicionar à Tela de Início.');
                          } else {
                            toast('Abra o menu do navegador e toque em "Instalar aplicativo".');
                          }
                        }}
                        className="w-full h-10 px-3 rounded-xl hover:bg-[#FAF8F5] text-left text-xs font-bold text-[#3F4741] flex items-center gap-2.5 cursor-pointer"
                      >
                        <Download className="w-4 h-4 text-[#5C645E]" />
                        <span>Instalar aplicativo</span>
                      </button>
                    )}
                  </div>

                  <div className="p-2 border-t border-[#EAE5DC]">
                    <button
                      type="button"
                      onClick={() => {
                        setIsProfileMenuOpen(false);
                        void handleCustomerSignOut();
                      }}
                      className="w-full h-10 px-3 rounded-xl hover:bg-rose-50 text-left text-xs font-bold text-rose-700 flex items-center gap-2.5 cursor-pointer"
                    >
                      <LogOut className="w-4 h-4" />
                      <span>Sair</span>
                    </button>
                  </div>
                </div>
              </div>
            )}

            {/* LISTA DE PRODUTOS */}
            <main
              className={`flex-1 px-4 sm:px-6 py-3.5 space-y-3 ${
                totalItemsCount > 0 ? 'pb-28' : 'pb-20'
              }`}
            >
              {/* Avisos discretos logo abaixo do Hero/Nav */}
              {activeOrdersCount > 0 && (
                <button
                  type="button"
                  onClick={() => handleOpenTrackOrder(undefined, { forceList: true })}
                  className="w-full h-9 px-3.5 rounded-xl bg-emerald-50/90 border border-emerald-200/80 hover:bg-emerald-100/80 text-emerald-900 text-xs font-bold flex items-center justify-between gap-2 cursor-pointer transition-colors"
                >
                  <span className="inline-flex items-center gap-2 truncate">
                    <Truck className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                    <span className="truncate">
                      {activeOrdersCount === 1
                        ? '1 pedido em andamento'
                        : `${activeOrdersCount} pedidos em andamento`}
                    </span>
                  </span>
                  <span className="inline-flex items-center gap-0.5 text-emerald-800 shrink-0 whitespace-nowrap">
                    <span>Acompanhar</span>
                    <ChevronRight className="w-3.5 h-3.5" />
                  </span>
                </button>
              )}

              <StorefrontPwaInstallBanner
                compact
                storeName={storeDisplayName}
                empresaId={empresaId || empresa?.id || null}
                storeKey={empresaSlug || empresa?.slug || empresaId || null}
                logoUrl={logoImageUrl}
                primaryColor={storePrimary}
              />

              {isNationalMode && (isShippingIntegrationPending || isPaymentIntegrationPending) && (
                <StorefrontNationalNotice
                  mode="banner"
                  storeName={storeDisplayName}
                  provider={checkoutConfig.provedor}
                  whatsappHref={whatsappHref}
                  shippingPending={isShippingIntegrationPending}
                  paymentPending={isPaymentIntegrationPending}
                />
              )}

              {storeSessionError && (
                <SupabaseErrorAlert
                  error={storeSessionError}
                  onDismiss={() => setStoreSessionError(null)}
                />
              )}

              {loadError && (
                <div className="p-3 rounded-2xl border border-rose-300 bg-rose-50 text-rose-700 text-xs font-semibold">
                  {loadError}
                </div>
              )}

              {isPizzariaPartner ? (
                <div className="space-y-5">
                  {pizzariaCatalogSections.length === 0 && nonPizzaProducts.length === 0 ? (
                    <div className="bg-white border border-[#E7E2D8] rounded-3xl p-8 text-center space-y-2 shadow-xs">
                      <Pizza className="w-8 h-8 text-[#C2410C] mx-auto" />
                      <p className="text-base font-extrabold text-[#1C211E]">
                        Nenhum sabor encontrado
                      </p>
                      <p className="text-xs text-[#5C645E]">
                        Limpe a busca para visualizar todo o cardápio.
                      </p>
                    </div>
                  ) : (
                    <>
                      {pizzariaCatalogSections.map((section) => (
                        <section key={section.categoria} className="space-y-2.5">
                          <div className="flex items-center justify-between gap-2 pb-1.5 border-b border-[#E7E2D8]">
                            <h2 className="text-sm sm:text-base font-extrabold text-[#1C211E] flex items-center gap-1.5">
                              <Pizza className="w-4 h-4 shrink-0" style={{ color: storePrimary }} />
                              <span>{section.titulo}</span>
                            </h2>
                            {section.minPrice > 0 && (
                              <span className="text-[11px] font-bold text-[#15803D] tabular-nums shrink-0">
                                a partir de {formatBRL(section.minPrice)}
                              </span>
                            )}
                          </div>

                          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                            {section.items.map((sabor) => {
                              const flavorInCartCount = builtPizzas.reduce((sum, bp) => {
                                const targetName = sabor.nome.trim().toLowerCase();
                                const matched = bp.selection.sabores.some(
                                  (s) =>
                                    s.id === sabor.id ||
                                    s.nome.trim().toLowerCase() === targetName
                                );
                                return matched ? sum + bp.quantidade : sum;
                              }, 0);

                              const matchingProd = products.find(
                                (p) =>
                                  p.id === sabor.id ||
                                  p.nome.trim().toLowerCase() ===
                                    sabor.nome.trim().toLowerCase()
                              );
                              const itemPhotos = matchingProd
                                ? resolveItemPhotos({
                                    parceiroId: resolvedPartner?.id || empresaId,
                                    itemId: matchingProd.id,
                                    primaryUrl: matchingProd.imagem_url,
                                  })
                                : [];
                              const photoIdx = matchingProd
                                ? (activePhotoIndexById[matchingProd.id] || 0) %
                                  Math.max(1, itemPhotos.length)
                                : 0;
                              const activeRealPhoto =
                                matchingProd && !productImgErrors[matchingProd.id]
                                  ? itemPhotos[photoIdx] || matchingProd.imagem_url || null
                                  : null;
                              const displayFlavorImg =
                                activeRealPhoto ||
                                getDefaultCategoryImage({
                                  nome: sabor.nome,
                                  categoria: section.categoria,
                                  segment: 'pizzaria',
                                });

                              return (
                                <article
                                  key={sabor.id}
                                  role="button"
                                  tabIndex={0}
                                  aria-label={`Montar pizza com sabor ${sabor.nome}`}
                                  onClick={() => {
                                    setPizzaBuilderFlavorSeed({
                                      id: sabor.id,
                                      nome: sabor.nome,
                                    });
                                    setPizzaBuilderProduct(matchingProd || null);
                                  }}
                                  onKeyDown={(e) => {
                                    if (e.key === 'Enter' || e.key === ' ') {
                                      e.preventDefault();
                                      setPizzaBuilderFlavorSeed({
                                        id: sabor.id,
                                        nome: sabor.nome,
                                      });
                                      setPizzaBuilderProduct(matchingProd || null);
                                    }
                                  }}
                                  className={`bg-white rounded-2xl p-3.5 border transition-all duration-150 flex items-center gap-3.5 shadow-[0_2px_12px_rgba(15,23,42,0.04)] cursor-pointer hover:-translate-y-0.5 hover:shadow-[0_8px_22px_rgba(15,23,42,0.07)] active:scale-[0.99] ${
                                    flavorInCartCount > 0
                                      ? 'border-[#166534] ring-1 ring-[#166534]/20'
                                      : 'border-[#E7E2D8]'
                                  }`}
                                >
                                  <div className="relative w-[76px] h-[76px] sm:w-[88px] sm:h-[88px] rounded-xl overflow-hidden shrink-0 bg-[#FFF7ED] border border-orange-100 flex items-center justify-center">
                                    <img
                                      src={displayFlavorImg}
                                      alt={sabor.nome}
                                      loading="lazy"
                                      referrerPolicy="no-referrer"
                                      onError={() => {
                                        if (matchingProd && activeRealPhoto) {
                                          setProductImgErrors((prev) => ({
                                            ...prev,
                                            [matchingProd.id]: true,
                                          }));
                                        }
                                      }}
                                      className="w-full h-full object-cover"
                                    />
                                    {itemPhotos.length > 1 && matchingProd && (
                                      <div className="absolute bottom-1 left-1/2 -translate-x-1/2 flex items-center gap-1 bg-black/45 px-1.5 py-0.5 rounded-full">
                                        {itemPhotos.map((_, idx) => (
                                          <button
                                            key={idx}
                                            type="button"
                                            aria-label={`Ver foto ${idx + 1}`}
                                            onClick={(e) => {
                                              e.stopPropagation();
                                              setActivePhotoIndexById((prev) => ({
                                                ...prev,
                                                [matchingProd.id]: idx,
                                              }));
                                            }}
                                            className={`w-1.5 h-1.5 rounded-full cursor-pointer ${
                                              idx === photoIdx ? 'bg-white' : 'bg-white/50'
                                            }`}
                                          />
                                        ))}
                                      </div>
                                    )}
                                  </div>

                                  <div className="flex-1 min-w-0 flex flex-col justify-between gap-2">
                                    <div className="space-y-0.5">
                                      <span className="text-[10.5px] font-bold uppercase tracking-wide text-[#9A3412]">
                                        {section.categoria}
                                      </span>
                                      <h3 className="text-[15px] sm:text-base font-bold text-[#1C211E] leading-snug line-clamp-1">
                                        {sabor.nome}
                                      </h3>
                                      <p className="text-xs text-[#5C645E] leading-snug line-clamp-2">
                                        {sabor.descricao || 'Toque para escolher tamanho, borda e sabores.'}
                                      </p>
                                    </div>

                                    <div className="flex items-center justify-between gap-2">
                                      <span className="text-sm font-extrabold tabular-nums text-[#15803D]">
                                        {section.minPrice > 0
                                          ? `A partir de ${formatBRL(section.minPrice)}`
                                          : 'Montar pizza'}
                                      </span>
                                      <button
                                        type="button"
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          setPizzaBuilderFlavorSeed({
                                            id: sabor.id,
                                            nome: sabor.nome,
                                          });
                                          setPizzaBuilderProduct(matchingProd || null);
                                        }}
                                        className="h-8 px-3 rounded-full text-white text-xs font-extrabold inline-flex items-center gap-1 shadow-xs cursor-pointer hover:opacity-95 shrink-0"
                                        style={{ backgroundColor: storePrimary }}
                                      >
                                        <Pizza className="w-3.5 h-3.5" />
                                        <span>
                                          {flavorInCartCount > 0
                                            ? `Montar · ${flavorInCartCount}`
                                            : 'Montar'}
                                        </span>
                                      </button>
                                    </div>
                                  </div>
                                </article>
                              );
                            })}
                          </div>
                        </section>
                      ))}

                      {nonPizzaSections.map((npSection) => (
                        <section key={npSection.titulo} className="space-y-2.5 pt-2">
                          <div className="flex items-center justify-between gap-2 pb-1.5 border-b border-[#E7E2D8]">
                            <h2 className="text-sm sm:text-base font-extrabold text-[#1C211E] flex items-center gap-1.5">
                              <Package className="w-4 h-4 shrink-0" style={{ color: storePrimary }} />
                              <span>{npSection.titulo}</span>
                            </h2>
                            <span className="text-[11px] font-bold text-[#64748B]">
                              {npSection.items.length}{' '}
                              {npSection.items.length === 1 ? 'item' : 'itens'}
                            </span>
                          </div>
                          <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
                            {npSection.items.map((p) => {
                              const qty = quantities[p.id] || 0;
                              const maxStock = getProductAvailableStock(p, allProducts);
                              const itemPhotos = resolveItemPhotos({
                                parceiroId: resolvedPartner?.id || empresaId,
                                itemId: p.id,
                                primaryUrl: p.imagem_url,
                              });
                              const photoIdx =
                                (activePhotoIndexById[p.id] || 0) %
                                Math.max(1, itemPhotos.length);
                              const activeRealPhoto = !productImgErrors[p.id]
                                ? itemPhotos[photoIdx] || p.imagem_url || null
                                : null;
                              const displayProdImg =
                                activeRealPhoto ||
                                getDefaultCategoryImage({
                                  nome: p.nome,
                                  categoria: npSection.titulo,
                                  segment: resolvedPartner?.tipo_preview || 'padrao',
                                });

                              return (
                                <article
                                  key={p.id}
                                  className={`bg-white rounded-2xl p-3.5 border transition-all duration-150 flex items-stretch gap-3.5 shadow-[0_2px_12px_rgba(15,23,42,0.04)] ${
                                    qty > 0
                                      ? 'border-[#166534] ring-1 ring-[#166534]/20'
                                      : 'border-[#E7E2D8]'
                                  }`}
                                >
                                  <div className="relative w-[84px] h-[84px] rounded-xl overflow-hidden shrink-0 bg-[#F3F2EE] flex items-center justify-center">
                                    <img
                                      src={displayProdImg}
                                      alt={p.nome}
                                      loading="lazy"
                                      referrerPolicy="no-referrer"
                                      onError={() => {
                                        if (activeRealPhoto) {
                                          setProductImgErrors((prev) => ({
                                            ...prev,
                                            [p.id]: true,
                                          }));
                                        }
                                      }}
                                      className="w-full h-full object-cover"
                                    />
                                    {itemPhotos.length > 1 && (
                                      <div className="absolute bottom-1 left-1/2 -translate-x-1/2 flex items-center gap-1 bg-black/45 px-1.5 py-0.5 rounded-full">
                                        {itemPhotos.map((_, idx) => (
                                          <button
                                            key={idx}
                                            type="button"
                                            aria-label={`Ver foto ${idx + 1}`}
                                            onClick={(e) => {
                                              e.stopPropagation();
                                              setActivePhotoIndexById((prev) => ({
                                                ...prev,
                                                [p.id]: idx,
                                              }));
                                            }}
                                            className={`w-1.5 h-1.5 rounded-full cursor-pointer ${
                                              idx === photoIdx ? 'bg-white' : 'bg-white/50'
                                            }`}
                                          />
                                        ))}
                                      </div>
                                    )}
                                  </div>
                                  <div className="flex-1 min-w-0 flex flex-col justify-between gap-2">
                                    <div>
                                      <h3 className="text-sm font-bold text-[#1C211E] line-clamp-2">
                                        {p.nome}
                                      </h3>
                                      <p className="text-xs text-[#5C645E] line-clamp-1">
                                        {(p as { descricao?: string | null }).descricao || p.variacao || 'Disponível'}
                                      </p>
                                    </div>
                                    <div className="flex items-center justify-between gap-2">
                                      <span className="text-base font-extrabold tabular-nums text-[#15803D]">
                                        {formatBRL(p.preco_venda)}
                                      </span>
                                      <div className="inline-flex items-center h-8 bg-[#F6F5F2] border border-[#E2DDD3] rounded-full p-0.5 gap-0.5 shrink-0">
                                        <button
                                          type="button"
                                          onClick={() => updateQty(p, -1)}
                                          disabled={qty <= 0}
                                          className="w-7 h-7 rounded-full flex items-center justify-center text-[#1C211E] hover:bg-white disabled:opacity-35 cursor-pointer"
                                        >
                                          <Minus className="w-3 h-3" />
                                        </button>
                                        <span className="w-5 text-center tabular-nums text-xs font-extrabold text-[#1C211E]">
                                          {qty}
                                        </span>
                                        <button
                                          type="button"
                                          onClick={() => updateQty(p, 1)}
                                          disabled={qty >= maxStock}
                                          className={`w-7 h-7 rounded-full flex items-center justify-center cursor-pointer disabled:opacity-35 ${
                                            qty > 0 ? 'text-white' : 'text-[#1C211E] hover:bg-white'
                                          }`}
                                          style={qty > 0 ? { backgroundColor: storePrimary } : undefined}
                                        >
                                          <Plus className="w-3 h-3" />
                                        </button>
                                      </div>
                                    </div>
                                  </div>
                                </article>
                              );
                            })}
                          </div>
                        </section>
                      ))}
                    </>
                  )}
                </div>
              ) : filteredProducts.length === 0 ? (
                <div className="bg-white border border-[#E7E2D8] rounded-3xl p-8 sm:p-10 text-center space-y-3 shadow-xs">
                  <div
                    className="w-12 h-12 rounded-2xl flex items-center justify-center mx-auto text-white"
                    style={{ backgroundColor: storePrimary }}
                  >
                    <Package className="w-6 h-6" />
                  </div>
                  <div className="space-y-1.5 max-w-sm mx-auto">
                    <p className="text-base font-extrabold text-[#1C211E]">
                      {products.length === 0
                        ? aparencia.mensagem_vazio_titulo
                        : 'Nenhum produto encontrado'}
                    </p>
                    <p className="text-xs text-[#5C645E] leading-relaxed">
                      {products.length === 0
                        ? aparencia.mensagem_vazio_descricao
                        : searchQuery.trim()
                          ? 'Tente buscar por outro termo ou limpe o filtro.'
                          : 'Toque em "Início" para ver todos os itens disponíveis.'}
                    </p>
                  </div>
                  {whatsappHref && products.length === 0 && (
                    <a
                      href={whatsappHref}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center justify-center gap-2 h-10 px-5 rounded-xl bg-[#25D366] text-white text-xs font-bold shadow-xs hover:opacity-95"
                    >
                      <MessageCircle className="w-4 h-4" />
                      <span>Falar no WhatsApp</span>
                    </a>
                  )}
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5 sm:gap-4">
                  {filteredProducts.map((p) => {
                    const isPizzaItem = isPizzariaPartner && isPizzaMenuProduct(p);
                    const flavorInCartCount = isPizzaItem
                      ? builtPizzas.reduce((sum, bp) => {
                          const targetName = p.nome.trim().toLowerCase();
                          const matched = bp.selection.sabores.some(
                            (s) =>
                              s.id === p.id ||
                              s.nome.trim().toLowerCase() === targetName
                          );
                          return matched ? sum + bp.quantidade : sum;
                        }, 0)
                      : 0;
                    const qty = quantities[p.id] || 0;
                    const maxStock = getProductAvailableStock(p, allProducts);
                    const isKit = p.tipo_produto === 'kit';
                    const kitQty = Math.max(1, Number(p.quantidade_por_kit) || 1);
                    const hasPhoto = Boolean(p.imagem_url) && !productImgErrors[p.id];
                    const categoryLabel = String(
                      (p as { categoria?: string | null }).categoria || ''
                    ).trim();
                    const unitBadge = isKit ? `Kit ${kitQty}un` : categoryLabel;
                    const description =
                      normalizeKitDisplayDescription({
                        nome: p.nome,
                        variacao: p.variacao,
                        descricao: (p as { descricao?: string | null }).descricao,
                        tipo_produto: p.tipo_produto,
                        quantidade_por_kit: p.quantidade_por_kit,
                      }) || 'Disponível para pedido online.';

                    return (
                      <article
                        key={p.id}
                        role={maxStock > 0 ? 'button' : undefined}
                        tabIndex={maxStock > 0 ? 0 : undefined}
                        aria-label={
                          maxStock > 0
                            ? isPizzaItem
                              ? `Montar pizza com sabor ${p.nome}`
                              : `Adicionar ${p.nome} ao pedido`
                            : `${p.nome} esgotado`
                        }
                        onClick={() => {
                          if (maxStock <= 0) return;
                          if (isPizzaItem) {
                            setPizzaBuilderProduct(p);
                            return;
                          }
                          if (qty < maxStock) {
                            updateQty(p, 1);
                          }
                        }}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            if (maxStock <= 0) return;
                            if (isPizzaItem) {
                              setPizzaBuilderProduct(p);
                              return;
                            }
                            if (qty < maxStock) {
                              updateQty(p, 1);
                            }
                          }
                        }}
                        className={`bg-white rounded-2xl p-3.5 border transition-all duration-150 flex items-stretch gap-3.5 shadow-[0_2px_12px_rgba(15,23,42,0.04)] ${
                          maxStock > 0
                            ? 'cursor-pointer hover:-translate-y-0.5 hover:shadow-[0_8px_22px_rgba(15,23,42,0.07)] active:scale-[0.99]'
                            : 'opacity-75 cursor-not-allowed'
                        } ${
                          (isPizzaItem ? flavorInCartCount > 0 : qty > 0)
                            ? 'border-[#166534] ring-1 ring-[#166534]/20'
                            : 'border-[#E7E2D8]'
                        }`}
                      >
                        {/* Foto do produto (real até 3 fotos ou imagem padrão automática por categoria/segmento) */}
                        {(() => {
                          const itemPhotos = resolveItemPhotos({
                            parceiroId: resolvedPartner?.id || empresaId,
                            itemId: p.id,
                            primaryUrl: p.imagem_url,
                          });
                          const photoIdx =
                            (activePhotoIndexById[p.id] || 0) %
                            Math.max(1, itemPhotos.length);
                          const activeRealPhoto = !productImgErrors[p.id]
                            ? itemPhotos[photoIdx] || p.imagem_url || null
                            : null;
                          const displayProdImg =
                            activeRealPhoto ||
                            getDefaultCategoryImage({
                              nome: p.nome,
                              categoria: String((p as { categoria?: string | null }).categoria || ''),
                              segment:
                                resolvedPartner?.tipo_preview ||
                                (empresa?.slug?.includes('caipira') ? 'aviario' : 'padrao'),
                            });
                          return (
                            <div className="relative w-[100px] h-[100px] sm:w-[116px] sm:h-[116px] rounded-xl overflow-hidden shrink-0 bg-[#F3F2EE] flex items-center justify-center">
                              <img
                                src={displayProdImg}
                                alt={p.nome}
                                loading="lazy"
                                referrerPolicy="no-referrer"
                                onError={() => {
                                  if (activeRealPhoto) {
                                    setProductImgErrors((prev) => ({
                                      ...prev,
                                      [p.id]: true,
                                    }));
                                  }
                                }}
                                className="w-full h-full object-cover"
                              />
                              {itemPhotos.length > 1 && (
                                <div className="absolute bottom-1.5 left-1/2 -translate-x-1/2 flex items-center gap-1 bg-black/45 px-1.5 py-0.5 rounded-full">
                                  {itemPhotos.map((_, idx) => (
                                    <button
                                      key={idx}
                                      type="button"
                                      aria-label={`Ver foto ${idx + 1}`}
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        setActivePhotoIndexById((prev) => ({
                                          ...prev,
                                          [p.id]: idx,
                                        }));
                                      }}
                                      className={`w-1.5 h-1.5 rounded-full cursor-pointer ${
                                        idx === photoIdx ? 'bg-white' : 'bg-white/50'
                                      }`}
                                    />
                                  ))}
                                </div>
                              )}
                            </div>
                          );
                        })()}

                        {/* Informações & Stepper */}
                        <div className="flex-1 min-w-0 flex flex-col justify-between gap-2">
                          <div className="space-y-1">
                            {/* Linha discreta de unidade/categoria e estoque */}
                            <div className="flex items-center gap-1.5 text-[11px] font-semibold text-[#5C645E] min-w-0 truncate">
                              {unitBadge && (
                                <span className="truncate text-[#4B554E]">{unitBadge}</span>
                              )}
                              {unitBadge && <span aria-hidden="true">·</span>}
                              <span
                                className={
                                  maxStock > 0
                                    ? 'text-[#166534] shrink-0'
                                    : 'text-rose-700 shrink-0'
                                }
                              >
                                {maxStock > 0 ? 'Em Estoque' : 'Esgotado'}
                              </span>
                              {p.tipo_venda === 'revenda' && (
                                <>
                                  <span aria-hidden="true">·</span>
                                  <span className="text-[#9A3412] shrink-0">Revenda</span>
                                </>
                              )}
                            </div>

                            <h2 className="text-[15px] sm:text-base font-bold text-[#1C211E] leading-snug line-clamp-2">
                              {p.nome}
                            </h2>

                            <p className="text-xs text-[#5C645E] leading-snug line-clamp-2">
                              {description}
                            </p>
                          </div>

                          <div className="flex items-center justify-between gap-2 pt-0.5">
                            <span className="text-[17px] sm:text-[18px] font-extrabold tabular-nums tracking-tight text-[#15803D] leading-none">
                              {formatBRL(p.preco_venda)}
                            </span>

                            {isPizzaItem ? (
                              <button
                                type="button"
                                disabled={maxStock <= 0}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  if (maxStock > 0) setPizzaBuilderProduct(p);
                                }}
                                aria-label={`Montar pizza com ${p.nome}`}
                                className="h-9 px-3.5 rounded-full text-white text-xs font-extrabold inline-flex items-center gap-1.5 shadow-xs cursor-pointer transition-opacity hover:opacity-95 disabled:opacity-40 shrink-0"
                                style={{ backgroundColor: storePrimary }}
                              >
                                <Pizza className="w-3.5 h-3.5" />
                                <span>
                                  {flavorInCartCount > 0
                                    ? `Montar · ${flavorInCartCount}`
                                    : 'Montar'}
                                </span>
                              </button>
                            ) : (
                              /* Stepper "- 0 +" confortável para toque */
                              <div
                                onClick={(e) => e.stopPropagation()}
                                className="inline-flex items-center h-9 bg-[#F6F5F2] border border-[#E2DDD3] rounded-full p-0.5 gap-0.5 shrink-0"
                              >
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    updateQty(p, -1);
                                  }}
                                  disabled={qty <= 0}
                                  aria-label={`Remover uma unidade de ${p.nome}`}
                                  className="w-8 h-8 rounded-full flex items-center justify-center text-[#1C211E] hover:bg-white disabled:opacity-35 cursor-pointer transition-colors"
                                >
                                  <Minus className="w-3.5 h-3.5" />
                                </button>
                                <span className="w-6 text-center tabular-nums text-sm font-extrabold text-[#1C211E]">
                                  {qty}
                                </span>
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    updateQty(p, 1);
                                  }}
                                  disabled={qty >= maxStock}
                                  aria-label={`Adicionar uma unidade de ${p.nome}`}
                                  className={`w-8 h-8 rounded-full flex items-center justify-center cursor-pointer transition-colors disabled:opacity-35 ${
                                    qty > 0
                                      ? 'text-white shadow-xs'
                                      : 'text-[#1C211E] hover:bg-white'
                                  }`}
                                  style={qty > 0 ? { backgroundColor: storePrimary } : undefined}
                                >
                                  <Plus className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            )}
                          </div>
                        </div>
                      </article>
                    );
                  })}
                </div>
              )}
            </main>

            {/* Botão flutuante do WhatsApp (discreto, acima da barra fixa quando há itens) */}
            {whatsappHref && !isCheckoutOpen && (
              <a
                href={whatsappHref}
                target="_blank"
                rel="noopener noreferrer"
                aria-label="Tirar dúvidas no WhatsApp"
                title="Falar no WhatsApp"
                className={`fixed right-3.5 z-40 w-12 h-12 rounded-full bg-[#25D366] text-white flex items-center justify-center shadow-[0_6px_16px_rgba(37,211,102,0.4)] hover:scale-105 transition-all ${
                  totalItemsCount > 0 ? 'bottom-[78px]' : 'bottom-4'
                }`}
              >
                <MessageCircle className="w-6 h-6" />
              </a>
            )}

            {/* Barra fixa inferior do carrinho (Clique 1 -> Clique 2) */}
            {totalItemsCount > 0 && (
              <div className="fixed inset-x-0 bottom-0 z-30">
                {isPizzariaPartner && showBuiltPizzasDrawer && builtPizzas.length > 0 && (
                  <div className="max-w-xl md:max-w-4xl lg:max-w-5xl mx-auto bg-white border-t border-x border-[#E5E0D7] rounded-t-2xl px-4 sm:px-6 py-3 shadow-[0_-12px_28px_rgba(15,23,42,0.12)] max-h-[45vh] overflow-y-auto space-y-2.5">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-extrabold uppercase tracking-wider text-[#5C645E]">
                        Pizzas montadas ({builtPizzas.reduce((s, b) => s + b.quantidade, 0)})
                      </span>
                      <button
                        type="button"
                        onClick={() => setShowBuiltPizzasDrawer(false)}
                        className="text-xs font-bold text-[#5C645E] hover:text-[#1C211E] cursor-pointer"
                      >
                        Fechar
                      </button>
                    </div>
                    {builtPizzas.map((bp) => (
                      <div
                        key={bp.key}
                        className="flex items-start justify-between gap-3 rounded-xl border border-[#EAE5DC] bg-[#FAF8F5] px-3 py-2.5"
                      >
                        <div className="min-w-0 flex-1">
                          <p className="text-xs font-bold text-[#1C211E] leading-snug">
                            {bp.selection.resumo_cozinha}
                          </p>
                          <p className="text-xs font-extrabold text-[#15803D] tabular-nums mt-0.5">
                            {formatBRL(bp.selection.preco_total * bp.quantidade)}
                            {bp.quantidade > 1 && (
                              <span className="text-[10px] font-semibold text-[#5C645E] ml-1">
                                ({formatBRL(bp.selection.preco_total)} cada)
                              </span>
                            )}
                          </p>
                        </div>
                        <div className="flex items-center gap-1 shrink-0">
                          <div className="inline-flex items-center h-8 bg-white border border-[#E2DDD3] rounded-full px-0.5 gap-0.5">
                            <button
                              type="button"
                              onClick={() => updateBuiltPizzaQty(bp.key, -1)}
                              aria-label="Remover uma pizza"
                              className="w-6 h-6 rounded-full flex items-center justify-center text-[#1C211E] hover:bg-[#F6F5F2] cursor-pointer"
                            >
                              <Minus className="w-3 h-3" />
                            </button>
                            <span className="w-5 text-center tabular-nums text-xs font-extrabold text-[#1C211E]">
                              {bp.quantidade}
                            </span>
                            <button
                              type="button"
                              onClick={() => updateBuiltPizzaQty(bp.key, 1)}
                              aria-label="Adicionar uma pizza"
                              className="w-6 h-6 rounded-full flex items-center justify-center text-[#1C211E] hover:bg-[#F6F5F2] cursor-pointer"
                            >
                              <Plus className="w-3 h-3" />
                            </button>
                          </div>
                          <button
                            type="button"
                            onClick={() => removeBuiltPizza(bp.key)}
                            aria-label="Excluir pizza do carrinho"
                            className="w-7 h-7 rounded-full flex items-center justify-center text-rose-600 hover:bg-rose-50 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
                <div className="max-w-xl md:max-w-4xl lg:max-w-5xl mx-auto bg-white/95 backdrop-blur-md border-t border-[#E5E0D7] px-4 sm:px-6 py-2.5 pb-[max(0.625rem,env(safe-area-inset-bottom))] shadow-[0_-8px_24px_rgba(15,23,42,0.1)] flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <p className="text-sm sm:text-[15px] font-extrabold text-[#1C211E] tabular-nums truncate">
                        {totalItemsCount} {totalItemsCount === 1 ? 'item' : 'itens'} · {formatBRL(subtotal)}
                      </p>
                      {isPizzariaPartner && builtPizzas.length > 0 && (
                        <button
                          type="button"
                          onClick={() => setShowBuiltPizzasDrawer((v) => !v)}
                          className="text-[11px] font-bold text-[#166534] inline-flex items-center gap-0.5 shrink-0 cursor-pointer hover:underline"
                        >
                          <span>{showBuiltPizzasDrawer ? 'Ocultar' : 'Ver itens'}</span>
                          {showBuiltPizzasDrawer ? (
                            <ChevronDown className="w-3.5 h-3.5" />
                          ) : (
                            <ChevronUp className="w-3.5 h-3.5" />
                          )}
                        </button>
                      )}
                    </div>
                    <p className="text-[11px] text-[#5C645E] truncate">
                      {isNationalMode
                        ? 'Frete a confirmar'
                        : taxaEntrega === 0
                          ? 'Entrega grátis'
                          : `+ entrega ${formatBRL(taxaEntrega)}`}
                    </p>
                  </div>

                  <button
                    type="button"
                    onClick={() => {
                      setSubmitError(null);
                      const cachedSession =
                        empresaSlug && !isPartnerStore ? readCachedStoreSession(empresaSlug) : null;
                      if (empresaSlug && !isPartnerStore && (customerAccount || cachedSession)) {
                        void fetchCustomerAccount(empresaSlug).then((res) => {
                          if (!res.ok || !res.data) return;
                          applyCustomerAccountToForm(res.data, { preferDb: true });
                        });
                      } else if (!isPartnerStore) {
                        const phoneToCheck = normalizeBrazilianWhatsApp(
                          identifiedPhone || telefone
                        );
                        if (
                          empresaSlug &&
                          phoneToCheck.length >= 10 &&
                          (!endereco.trim() || !numero.trim() || !cidade.trim())
                        ) {
                          void fetchClientAddressFromStoreRpc(empresaSlug, phoneToCheck).then(
                            (remoteAddr) => {
                              if (!remoteAddr) return;
                              const parsed = parseConcatenatedAddress({
                                endereco: remoteAddr.endereco,
                                numero: remoteAddr.numero,
                                bairro: remoteAddr.bairro,
                                cidade: remoteAddr.cidade,
                                estado: remoteAddr.estado,
                              });
                              if (!endereco.trim() && parsed.endereco) setEndereco(parsed.endereco);
                              if (!numero.trim() && parsed.numero) setNumero(parsed.numero);
                              if (!bairro.trim() && parsed.bairro) setBairro(parsed.bairro);
                              if (!cidade.trim() && parsed.cidade) {
                                const matched = matchServedCityOption(parsed.cidade, servedCities);
                                setCidade(matched || parsed.cidade);
                                setEstado(parsed.estado || inferUfFromCity(parsed.cidade) || '');
                                setIsOtherCity(false);
                              }
                              if (!observacaoCliente.trim() && remoteAddr.observacoes) {
                                setObservacaoCliente(remoteAddr.observacoes);
                              }
                            }
                          );
                        }
                      }
                      if (empresaId) {
                        const preferred = resolvePreferredSavedCheckoutAddress({
                          empresaId,
                          account: customerAccount,
                          telefone: identifiedPhone || telefone,
                        });
                        if (preferred) {
                          setSavedCheckoutAddress(preferred);
                          if (isAddressComplete(preferred)) {
                            applySavedCheckoutAddressToState(preferred);
                          }
                        }
                      }
                      // Fluxo de 3 cliques: com endereço salvo completo, abre direto no Resumo Final
                      setIsCheckoutAddressEditing(false);
                      setIsCheckoutOpen(true);
                    }}
                    className="h-11 px-5 rounded-xl bg-[#16A34A] hover:bg-[#15803D] text-white font-extrabold text-sm inline-flex items-center justify-center gap-1.5 shadow-sm transition-colors cursor-pointer shrink-0"
                  >
                    <span>Finalizar Pedido</span>
                    <ArrowRight className="w-4 h-4 shrink-0" />
                  </button>
                </div>
              </div>
            )}

            {/* MODAL: ENTREGAS / INFORMAÇÕES */}
            {infoModal && (
              <div
                className="fixed inset-0 z-50 bg-black/50 backdrop-blur-[1px] flex items-end sm:items-center justify-center p-0 sm:p-4"
                onClick={() => setInfoModal(null)}
              >
                <div
                  className="w-full max-w-md bg-white rounded-t-3xl sm:rounded-3xl border border-[#EAE5DC] shadow-2xl overflow-hidden max-h-[85vh] flex flex-col"
                  onClick={(e) => e.stopPropagation()}
                >
                  <div className="px-5 py-4 bg-[#FAF8F5] border-b border-[#EAE5DC] flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      {infoModal === 'entregas' ? (
                        <Truck className="w-5 h-5 text-[#166534] shrink-0" />
                      ) : (
                        <Info className="w-5 h-5 text-[#166534] shrink-0" />
                      )}
                      <h2 className="text-base font-extrabold text-[#1F2421] truncate">
                        {infoModal === 'entregas'
                          ? 'Prazos & Taxas de Entrega'
                          : 'Informações da Loja'}
                      </h2>
                    </div>
                    <button
                      type="button"
                      onClick={() => setInfoModal(null)}
                      aria-label="Fechar"
                      className="w-8 h-8 rounded-full bg-white border border-[#EAE5DC] flex items-center justify-center text-[#5C645E] hover:text-[#1F2421] cursor-pointer"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>

                  <div className="p-5 space-y-4 overflow-y-auto text-sm text-[#1F2421]">
                    {infoModal === 'entregas' ? (
                      <>
                        <div className="p-3.5 rounded-2xl bg-[#DCFCE7]/75 border border-[#BBF7D0] space-y-2 text-xs text-[#166534]">
                          <p className="flex items-start gap-2 leading-relaxed">
                            <Truck className="w-4 h-4 shrink-0 mt-0.5" />
                            <span>
                              <strong>Modalidade:</strong>{' '}
                              {isNationalMode
                                ? 'Envio nacional (transportadoras a integrar).'
                                : 'Entrega regional.'}
                            </span>
                          </p>
                          <p className="flex items-start gap-2 leading-relaxed">
                            <Clock className="w-4 h-4 shrink-0 mt-0.5" />
                            <span>{settings.regras_entrega}</span>
                          </p>
                          {!isNationalMode && settings.taxa_entrega_padrao > 0 && (
                            <p className="leading-relaxed">
                              <strong>Taxa padrão:</strong>{' '}
                              <strong>{defaultFeeFormatted}</strong>
                            </p>
                          )}
                          {freteConfig.permite_retirada && (
                            <p className="leading-relaxed font-semibold">
                              Retirada no local disponível conforme agendamento.
                            </p>
                          )}
                        </div>

                        <div className="space-y-2">
                          <div className="flex items-center justify-between gap-2 text-xs font-bold uppercase tracking-wider text-[#5C645E]">
                            <span>Taxas por Cidade / Bairro</span>
                            <span className="text-[#15803D] tabular-nums">
                              Padrão: {defaultFeeFormatted}
                            </span>
                          </div>

                          {deliveryFees.length === 0 ? (
                            <p className="p-3 rounded-xl bg-[#FAF8F5] border border-[#EAE5DC] text-xs text-[#5C645E]">
                              Taxa padrão: <strong>{defaultFeeFormatted}</strong> (caso haja necessidade de alterar o valor conforme a localização, você será informado antes da entrega).
                            </p>
                          ) : (
                            <div className="rounded-2xl border border-[#EAE5DC] divide-y divide-[#EAE5DC] max-h-60 overflow-y-auto">
                              {deliveryFees.map((fee) => (
                                <div
                                  key={fee.id}
                                  className="px-3.5 py-2.5 flex items-center justify-between gap-2 text-xs"
                                >
                                  <span className="font-semibold text-[#1F2421] truncate">
                                    {fee.cidade
                                      ? fee.bairro
                                        ? `${fee.cidade} • ${fee.bairro}`
                                        : `${fee.cidade} (Toda a cidade)`
                                      : fee.bairro_ou_regiao}
                                  </span>
                                  <span className="tabular-nums font-bold text-[#15803D] shrink-0">
                                    {fee.valor === 0
                                      ? 'Grátis'
                                      : formatBRL(fee.valor)}
                                  </span>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      </>
                    ) : (
                      <>
                        <div className="space-y-1">
                          <h3 className="font-extrabold text-base text-[#1F2421]">
                            {settings.nome_loja}
                          </h3>
                          <p className="text-xs text-[#5C645E] leading-relaxed">
                            {settings.slogan}
                          </p>
                        </div>

                        <div className="p-3.5 rounded-2xl bg-[#FAF8F5] border border-[#EAE5DC] space-y-2 text-xs">
                          <p className="font-bold text-[#1F2421]">
                            Formas de Pagamento Aceitas
                          </p>
                          <div className="flex flex-wrap gap-2">
                            <span className="px-2.5 py-1 rounded-full bg-white border border-[#EAE5DC] inline-flex items-center gap-1 font-semibold">
                              <Banknote className="w-3.5 h-3.5 text-[#166534]" /> Dinheiro
                            </span>
                            <span className="px-2.5 py-1 rounded-full bg-white border border-[#EAE5DC] inline-flex items-center gap-1 font-semibold">
                              <CreditCard className="w-3.5 h-3.5 text-[#166534]" /> Cartão
                            </span>
                            <span className="px-2.5 py-1 rounded-full bg-white border border-[#EAE5DC] inline-flex items-center gap-1 font-semibold">
                              <QrCode className="w-3.5 h-3.5 text-[#166534]" /> Pix
                            </span>
                          </div>
                          <p className="text-[#5C645E] pt-0.5">
                            Sem pagamento antecipado! Você só paga na entrega (Dinheiro, Cartão ou Pix).
                          </p>
                        </div>

                        <div className="p-3.5 rounded-2xl bg-[#FAF8F5] border border-[#EAE5DC] space-y-1.5 text-xs text-[#5C645E]">
                          <p className="font-bold text-[#1F2421]">Entrega & Prazo</p>
                          <p className="leading-relaxed">{settings.regras_entrega}</p>
                          {!isNationalMode && settings.taxa_entrega_padrao > 0 && (
                            <p className="leading-relaxed">
                              <strong className="text-[#1F2421]">Taxa padrão:</strong>{' '}
                              <strong className="text-[#1F2421]">{defaultFeeFormatted}</strong>
                            </p>
                          )}
                          {freteConfig.permite_retirada && (
                            <p className="leading-relaxed font-semibold text-[#1F2421]">
                              Retirada no local disponível conforme agendamento.
                            </p>
                          )}
                        </div>

                        {whatsappHref && (
                          <a
                            href={whatsappHref}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="w-full h-11 rounded-xl bg-[#25D366] text-white text-sm font-bold inline-flex items-center justify-center gap-2 shadow-sm hover:opacity-95"
                          >
                            <MessageCircle className="w-4 h-4" />
                            <span>Tirar dúvidas no WhatsApp</span>
                          </a>
                        )}
                      </>
                    )}
                  </div>
                </div>
              </div>
            )}

            {/* Checkout rápido: 3 cliques com endereço salvo ou modo conversa leve */}
            <StorefrontCheckoutWizard
              open={isCheckoutOpen}
              onClose={() => setIsCheckoutOpen(false)}
              storeName={empresa?.nome || settings.nome_loja}
              storePrimary={storePrimary}
              whatsappHref={whatsappHref}
              chavePix={settings.chave_pix}
              onCopyPix={handleCopyPix}
              nome={nome}
              onChangeNome={setNome}
              telefone={telefone}
              onChangeTelefone={setTelefone}
              cidade={cidade}
              estado={estado}
              isOtherCity={isOtherCity}
              servedCities={servedCities}
              onSelectServedCity={handleSelectServedCity}
              onSelectOtherCity={handleSelectOtherCity}
              endereco={endereco}
              onChangeEndereco={setEndereco}
              numero={numero}
              onChangeNumero={setNumero}
              semNumero={semNumero}
              onChangeSemNumero={setSemNumero}
              complemento={complemento}
              onChangeComplemento={setComplemento}
              pontoReferencia={pontoReferencia}
              onChangePontoReferencia={setPontoReferencia}
              observacaoCliente={observacaoCliente}
              onChangeObservacaoCliente={setObservacaoCliente}
              bairro={bairro}
              onChangeBairro={setBairro}
              cep={cep}
              onChangeCep={setCep}
              requiresCep={requiresCep}
              savedAddress={savedCheckoutAddress}
              onApplySavedAddress={(addr) => {
                applySavedCheckoutAddressToState(addr);
                setSavedCheckoutAddress(addr);
              }}
              onLookupClientByPhone={async (phoneDigits) => {
                const normTarget = normalizeBrazilianWhatsApp(phoneDigits);
                if (normTarget.length < 10) return null;

                // 1) Conta autenticada apenas se o telefone bater exatamente
                if (
                  customerAccount &&
                  normalizeBrazilianWhatsApp(customerAccount.telefone || '') === normTarget
                ) {
                  const primary =
                    (customerAccount.enderecos || []).find((a) => a.principal) ??
                    (customerAccount.enderecos || [])[0] ??
                    null;
                  if (primary) {
                    const parsed = parseConcatenatedAddress({
                      endereco: primary.endereco,
                      numero: primary.numero,
                      bairro: primary.bairro,
                      cidade: primary.cidade,
                      estado: primary.estado,
                    });
                    const rawNum = String(parsed.numero || primary.numero || '').trim();
                    const isSN = /^s\/?n\.?$/i.test(rawNum) || /^sem\s*n[uú]mero$/i.test(rawNum);
                    return {
                      nome: String(customerAccount.nome || '').trim(),
                      telefone: normTarget,
                      cidade: matchServedCityOption(parsed.cidade || primary.cidade, servedCities) || parsed.cidade || primary.cidade || '',
                      rua: parsed.endereco || primary.endereco || '',
                      numero: isSN ? '' : rawNum,
                      sem_numero: isSN,
                      complemento: String(primary.complemento || '').trim(),
                      bairro: parsed.bairro || primary.bairro || '',
                      referencia: String(primary.ponto_referencia || '').trim(),
                      cep: primary.cep || undefined,
                      estado: parsed.estado || primary.estado || undefined,
                      observacoes: primary.observacoes || undefined,
                      atualizado_em: new Date().toISOString(),
                    };
                  }
                }

                // 2) Banco da loja (isolado por empresa_slug + telefone)
                if (empresaSlug && !demoStore && !isPartnerStore) {
                  const remote = await fetchClientByPhoneFromStoreRpc(empresaSlug, normTarget);
                  if (remote) {
                    const matchedCity = matchServedCityOption(remote.cidade, servedCities);
                    const fromDb: CheckoutSavedAddress = {
                      nome: remote.nome,
                      telefone: remote.telefone,
                      cidade: matchedCity || remote.cidade,
                      rua: remote.endereco,
                      numero: remote.numero,
                      sem_numero: remote.sem_numero,
                      complemento: remote.complemento,
                      bairro: remote.bairro,
                      referencia: '',
                      estado: remote.estado || undefined,
                      observacoes: remote.observacoes || undefined,
                      atualizado_em: new Date().toISOString(),
                    };
                    if (empresaId && isAddressComplete(fromDb)) {
                      saveCheckoutAddressLocal({ empresaId, address: fromDb });
                    }
                    return fromDb;
                  }
                }

                // 3) Histórico local estritamente deste telefone nesta loja
                if (empresaId) {
                  return readCheckoutAddressLocal({
                    empresaId,
                    telefone: normTarget,
                    strictByPhone: true,
                  });
                }
                return null;
              }}
              selectedItems={selectedItems}
              allProducts={allProducts}
              onUpdateQty={updateQty}
              onRemoveProduct={removeProductFromCart}
              deliveryFees={deliveryFees}
              subtotal={subtotal}
              taxaEntrega={taxaEntrega}
              taxaLabel={taxaLabel}
              calculatingFee={calculatingFee}
              totalComEntrega={totalComEntrega}
              formaPagamento={formaPagamento}
              onSelectFormaPagamento={setFormaPagamento}
              isNationalMode={isNationalMode}
              isShippingIntegrationPending={isShippingIntegrationPending}
              isPaymentIntegrationPending={isPaymentIntegrationPending}
              checkoutProvider={checkoutConfig.provedor}
              submitting={submitting}
              submitError={submitError}
              onDismissSubmitError={() => setSubmitError(null)}
              onSubmitOrder={() => handleSubmit()}
              onPersistPartialAddress={(partial) => {
                if (!empresaId) return;
                const saved = saveCheckoutAddressLocal({
                  empresaId,
                  userId: customerAccount?.cliente_id || customerAccount?.id,
                  address: partial,
                });
                if (saved) setSavedCheckoutAddress(saved);
              }}
            />

            {isPizzariaPartner && resolvedPartner && (
              <PizzaBuilderModal
                open={Boolean(pizzaBuilderFlavorSeed || pizzaBuilderProduct)}
                parceiroId={resolvedPartner.id}
                parceiroNome={resolvedPartner.nome}
                permiteBorda={resolvedPartner.config_preview?.permite_borda ?? true}
                permiteMeioAMeio={resolvedPartner.config_preview?.permite_meio_a_meio ?? true}
                initialFlavorId={pizzaBuilderFlavorSeed?.id || pizzaBuilderProduct?.id || null}
                initialFlavorName={pizzaBuilderFlavorSeed?.nome || pizzaBuilderProduct?.nome || null}
                externalFlavors={externalPizzaFlavors}
                confirmLabel="Adicionar ao carrinho"
                onClose={() => {
                  setPizzaBuilderFlavorSeed(null);
                  setPizzaBuilderProduct(null);
                }}
                onConfirm={handleConfirmBuiltPizza}
              />
            )}

            {/* Modal de confirmação real do pedido do parceiro (com código de entrega) */}
            {partnerOrderReceipt && (
              <div
                className="fixed inset-0 z-[75] bg-black/60 backdrop-blur-[2px] flex items-center justify-center p-4"
                role="dialog"
                aria-modal="true"
                aria-label="Pedido enviado com sucesso"
              >
                <div className="w-full max-w-md bg-white rounded-3xl border border-[#EAE5DC] shadow-2xl p-6 space-y-4">
                  <div className="text-center space-y-2">
                    <div className="w-12 h-12 rounded-full bg-emerald-100 text-emerald-700 flex items-center justify-center mx-auto">
                      <CheckCircle2 className="w-7 h-7" />
                    </div>
                    <h2 className="text-lg font-extrabold text-[#1C211E]">
                      Pedido recebido!
                    </h2>
                    <p className="text-xs text-[#5C645E]">
                      Seu pedido foi enviado para <strong>{resolvedPartner?.nome || storeDisplayName}</strong> com status <strong>Em análise</strong>.
                    </p>
                  </div>

                  <div className="rounded-2xl bg-emerald-50 border border-emerald-200 p-4 text-center space-y-1">
                    <p className="text-[11px] font-bold uppercase tracking-wider text-emerald-800">
                      Código de entrega
                    </p>
                    <p className="text-2xl font-black text-emerald-950 font-mono tracking-wider tabular-nums">
                      #{partnerOrderReceipt.codigoEntrega}
                    </p>
                  </div>

                  <div className="rounded-2xl bg-[#FAF8F5] border border-[#EAE5DC] p-3.5 space-y-2 text-xs">
                    <p className="font-bold text-[#1C211E]">
                      {partnerOrderReceipt.clienteNome}
                    </p>
                    <p className="text-[#5C645E]">{partnerOrderReceipt.enderecoResumo}</p>
                    <div className="pt-1.5 border-t border-[#EAE5DC] space-y-1">
                      {partnerOrderReceipt.itens.map((it, idx) => (
                        <div key={idx} className="flex justify-between gap-2">
                          <span className="text-[#334155]">
                            {it.quantidade}x {it.nome}
                          </span>
                          <span className="font-bold text-[#1C211E] tabular-nums shrink-0">
                            {formatBRL(it.subtotal)}
                          </span>
                        </div>
                      ))}
                    </div>
                    <div className="pt-1.5 border-t border-[#EAE5DC] flex justify-between font-extrabold text-sm text-[#15803D]">
                      <span>Total ({partnerOrderReceipt.formaPagamento.toUpperCase()})</span>
                      <span className="tabular-nums">{formatBRL(partnerOrderReceipt.total)}</span>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => setPartnerOrderReceipt(null)}
                    className="w-full h-11 rounded-xl bg-[#16A34A] hover:bg-[#15803D] text-white font-extrabold text-sm cursor-pointer"
                  >
                    Voltar para a loja
                  </button>
                </div>
              </div>
            )}
          </>
        )}
      </div>

      {/* Painel em Tela Cheia: Acompanhar Pedido (com mapa ao vivo quando em_rota = true) */}
      <StorefrontOrderTracker
        open={isTrackerOpen}
        onClose={handleCloseTracker}
        empresaId={isPartnerStore && resolvedPartner ? resolvedPartner.id : empresaId}
        empresaSlug={empresaSlug}
        empresaNome={resolvedPartner?.nome || settings.nome_loja}
        isPartnerStore={isPartnerStore}
        telefone={
          trackingTokenParam
            ? ''
            : confirmation?.telefone ||
              recentOrderBanner?.phone ||
              identifiedPhone ||
              customerAccount?.telefone ||
              globalCustomerSession?.telefone ||
              lookupPhoneInput
        }
        clienteNome={
          trackingTokenParam
            ? undefined
            : identifiedClient?.nome || nome || globalCustomerSession?.nome || undefined
        }
        initialClient={trackingTokenParam ? null : identifiedClient}
        initialOrders={trackingTokenParam ? null : tokenHydratedOrders}
        justCreatedOrder={trackingTokenParam ? null : justCreatedOrder}
        highlightedOrderId={recentOrderBanner?.pedidoId || confirmation?.pedidoId || null}
        trackingToken={trackingTokenParam}
        whatsappHref={whatsappHref}
        onTokenSessionValidated={handleTokenSessionValidated}
        onNewOrder={handleStartNewOrder}
        sessionError={storeSessionError}
        onDismissSessionError={() => setStoreSessionError(null)}
        onClientUpdated={(updated) => {
          if (trackingTokenParam) return;
          const parsed = parseConcatenatedAddress({
            endereco: updated.endereco,
            numero: updated.numero,
            bairro: updated.bairro,
            cidade: updated.cidade,
            estado: updated.estado,
          });
          setIdentifiedClient({
            ...updated,
            endereco: parsed.endereco,
            numero: parsed.numero,
            bairro: parsed.bairro,
            cidade: parsed.cidade,
            estado: parsed.estado || updated.estado,
          });
          if (parsed.endereco) setEndereco(parsed.endereco);
          if (parsed.numero) setNumero(parsed.numero);
          if (parsed.bairro) setBairro(parsed.bairro);
          if (parsed.cidade) setCidade(parsed.cidade);
          if (parsed.estado || updated.estado) setEstado(parsed.estado || updated.estado);
          if (updated.ponto_referencia !== undefined) {
            setPontoReferencia(updated.ponto_referencia);
          }
          if (updated.observacoes !== undefined) {
            setObservacaoCliente(updated.observacoes);
          }
          const addrKey = resolveCustomerAddressKey(
            updated.telefone || customerAccount?.telefone,
            updated.id || customerAccount?.cliente_id || customerAccount?.id
          );
          if (empresaSlug && addrKey) {
            const nextPrimary = saveScopedPrimaryAddress(empresaSlug, addrKey, {
              apelido: 'Endereço principal',
              endereco: parsed.endereco,
              numero: parsed.numero,
              bairro: parsed.bairro,
              cidade: parsed.cidade,
              estado: parsed.estado || updated.estado || null,
              ponto_referencia: updated.ponto_referencia || null,
              observacoes: updated.observacoes || null,
              principal: true,
            });
            if (customerAccount) {
              const scoped = readScopedCustomerAddresses(empresaSlug, addrKey);
              const merged = mergeCustomerAddresses(
                customerAccount.enderecos || [],
                nextPrimary,
                scoped
              );
              setCustomerAccount({ ...customerAccount, enderecos: merged });
            }
          }
        }}
      />

      {/* Modal de entrada rápida por telefone (sem senha, isolado por empresa) */}
      <CustomerPhoneAuthModal
        open={isAuthModalOpen}
        onClose={() => setIsAuthModalOpen(false)}
        empresaSlug={empresaSlug}
        empresaNome={empresa?.nome || settings.nome_loja}
        primaryColor={storePrimary}
        secondaryColor={storeSecondary}
        purpose={authModalPurpose}
        sellerId={seller?.id || null}
        parceiroId={isPartnerStore && resolvedPartner?.id ? resolvedPartner.id : null}
        requiresCep={requiresCep}
        onAuthenticated={(account) => {
          if (account) {
            applyCustomerAccountToForm(account);
            if (authModalPurpose === 'track' && account.status_vinculo === 'vinculado') {
              setIsTrackerOpen(true);
            } else {
              setAccountModalTab(authModalPurpose === 'track' ? 'pedidos' : 'perfil');
              setIsAccountModalOpen(true);
            }
          }
        }}
      />

      {/* Área Minha Conta do cliente (Perfil, Endereços, Meus pedidos, Preferências) */}
      {customerAccount && (
        <CustomerAccountModal
          open={isAccountModalOpen}
          onClose={() => setIsAccountModalOpen(false)}
          initialTab={accountModalTab}
          empresaSlug={empresaSlug}
          empresaNome={empresa?.nome || settings.nome_loja}
          primaryColor={storePrimary}
          secondaryColor={storeSecondary}
          account={customerAccount}
          initialOrders={tokenHydratedOrders}
          onAccountChange={(updated) => {
            applyCustomerAccountToForm(updated);
            const primaryAddr =
              (updated.enderecos || []).find((a) => a.principal) ||
              (updated.enderecos || [])[0] ||
              null;
            if (updated.telefone) {
              void portalIdentificarClientePorTelefone({
                telefone: updated.telefone,
                nome: updated.nome || null,
                parceiro_id:
                  isPartnerStore && resolvedPartner?.id ? resolvedPartner.id : null,
                preferRemoteName: false,
                endereco_salvo: primaryAddr
                  ? {
                      rua: primaryAddr.endereco || undefined,
                      endereco: primaryAddr.endereco || undefined,
                      numero: primaryAddr.numero || undefined,
                      complemento: primaryAddr.complemento || undefined,
                      bairro: primaryAddr.bairro || undefined,
                      cidade: primaryAddr.cidade || undefined,
                      estado: primaryAddr.estado || undefined,
                      cep: primaryAddr.cep || undefined,
                      ponto_referencia: primaryAddr.ponto_referencia || undefined,
                      observacoes: primaryAddr.observacoes || undefined,
                    }
                  : null,
              });
            }
          }}
          onSignOut={() => void handleCustomerSignOut()}
          onOpenTracker={
            customerAccount.status_vinculo === 'vinculado'
              ? () => {
                  setIsAccountModalOpen(false);
                  setIsTrackerOpen(true);
                }
              : undefined
          }
        />
      )}
    </div>
  );
};
