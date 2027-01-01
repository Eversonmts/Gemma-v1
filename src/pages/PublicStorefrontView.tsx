import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Banknote,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  CreditCard,
  Info,
  Lock,
  LogIn,
  LogOut,
  MapPin,
  MessageCircle,
  Minus,
  Package,
  Phone,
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
  TaxaEntregaBairro,
} from '../lib/publicChatApi';
import {
  DEFAULT_STOREFRONT_SETTINGS,
  fetchPublicStorefrontContext,
  StorefrontSettings,
  submitPublicStorefrontOrder,
} from '../lib/storefrontApi';
import { useEmpresaAtiva } from '../contexts/EmpresaContext';
import {
  BRAZIL_UFS,
  clearSavedStorefrontPhone,
  formatBrazilianWhatsAppMask,
  getTrackedOrderStatusMeta,
  IdentifiedStorefrontClient,
  inferUfFromCity,
  loadSavedStorefrontPhone,
  normalizeBrazilianWhatsApp,
  parseConcatenatedAddress,
  saveStorefrontPhone,
} from '../lib/storefrontTracking';
import { ensureOrderTrackingToken } from '../lib/orderTrackingLink';
import { applyStorePwaHead } from '../lib/pwaTenant';
import { StorefrontOrderTracker } from '../components/StorefrontOrderTracker';
import {
  extractSupabaseError,
  SupabaseErrorAlert,
  SupabaseErrorState,
} from '../components/SupabaseErrorAlert';
import { StorefrontNationalNotice } from '../components/storefront/StorefrontNationalNotice';
import { StorefrontPwaInstallBanner } from '../components/storefront/StorefrontPwaInstallBanner';
import { CustomerPhoneAuthModal } from '../components/storefront/CustomerPhoneAuthModal';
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
  fetchCustomerAccount,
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
import { Produto } from '../types/gema';

interface PublicStorefrontViewProps {
  empresaSlug?: string | null;
  sellerSlug?: string | null;
  isResellerMode?: boolean;
}

type InformativePayment = 'dinheiro' | 'cartao' | 'pix';
type CatalogFilter = 'inicio' | 'kits' | 'avulsos';
type InfoModalKind = null | 'entregas' | 'informacoes';

export const PublicStorefrontView: React.FC<PublicStorefrontViewProps> = ({
  empresaSlug: empresaSlugProp = null,
  sellerSlug = null,
  isResellerMode = false,
}) => {
  const { empresaId, empresa } = useEmpresaAtiva();
  const empresaSlug = (empresaSlugProp || empresa?.slug || '')
    .trim()
    .toLowerCase();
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
  const [tokenHydratedOrders, setTokenHydratedOrders] = useState<CustomerOrder[] | null>(
    null
  );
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

  // Navegação e modais
  const [activeFilter, setActiveFilter] = useState<CatalogFilter>('inicio');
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

  // Formulário simplificado de cadastro/checkout
  const [nome, setNome] = useState('');
  const [telefone, setTelefone] = useState('');
  const [endereco, setEndereco] = useState('');
  const [numero, setNumero] = useState('');
  const [bairro, setBairro] = useState('');
  const [cidade, setCidade] = useState('');
  const [isOtherCity, setIsOtherCity] = useState(false);
  const [estado, setEstado] = useState('');
  const [cep, setCep] = useState('');
  const [pontoReferencia, setPontoReferencia] = useState('');
  const [observacaoCliente, setObservacaoCliente] = useState('');
  const [selectedCheckoutAddressId, setSelectedCheckoutAddressId] = useState<string>('');
  const [formaPagamento, setFormaPagamento] = useState<InformativePayment>('pix');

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
    setLoading(true);
    setLoadError(null);

    fetchPublicStorefrontContext({
      sellerSlug,
      isResellerMode,
      empresaId,
      empresaSlug,
    })
      .then((res) => {
        if (!active) return;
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
      })
      .catch(() => {
        if (!active) return;
        setLoadError('Não foi possível carregar o catálogo agora. Tente novamente.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [sellerSlug, isResellerMode, empresaId, empresaSlug]);

  const applyCustomerAccountToForm = (
    account: CustomerAccount,
    options?: { preferDb?: boolean }
  ) => {
    const addrKey = resolveCustomerAddressKey(account.telefone, account.cliente_id || account.id);
    const dbAddresses = Array.isArray(account.enderecos) ? account.enderecos : [];
    const preferDb = options?.preferDb !== false && dbAddresses.length > 0;
    const cachedSession = readCachedStoreSession(empresaSlug);
    const scoped = readScopedCustomerAddresses(empresaSlug, addrKey);
    const sessionMatches =
      cachedSession &&
      resolveCustomerAddressKey(cachedSession.telefone, cachedSession.clienteId) === addrKey;
    const mergedAddresses = mergeCustomerAddresses(
      dbAddresses,
      sessionMatches ? cachedSession?.endereco || null : null,
      scoped,
      { preferDb }
    );
    const syncedAccount: CustomerAccount = {
      ...account,
      enderecos: mergedAddresses,
    };
    setCustomerAccount(syncedAccount);
    // Pega sempre o endereço principal de account.enderecos (fallback para merged se vazio)
    const primaryAddress =
      (dbAddresses.length > 0
        ? dbAddresses.find((e) => e.principal) ?? dbAddresses[0]
        : null) ??
      mergedAddresses.find((a) => a.principal) ??
      mergedAddresses[0] ??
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
      setSelectedCheckoutAddressId(primaryAddress.id);
      setEndereco(parsedPrimary.endereco || '');
      setNumero(parsedPrimary.numero || '');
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
    const addrKey = resolveCustomerAddressKey(
      customerAccount.telefone,
      customerAccount.cliente_id || customerAccount.id
    );
    const dbAddresses = Array.isArray(customerAccount.enderecos)
      ? customerAccount.enderecos
      : [];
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
    setIsAccountModalOpen(false);
    setIsTrackerOpen(false);
    hydratedTokenKeyRef.current = '';

    const loadAuthenticatedCustomer = async () => {
      if (!empresaSlug) return;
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
      if (empresaSlug && !(session.trackingPedidoId && session.trackingToken)) {
        void fetchCustomerAccount(empresaSlug).then((res) => {
          if (active && res.ok && res.data) {
            applyCustomerAccountToForm(res.data);
          }
        });
      }
    });

    return () => {
      active = false;
      unsubscribe();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [empresaSlug]);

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
    setIsCheckoutOpen(false);
    setIsTrackerOpen(false);
    setTrackingTokenParam(null);
    setSubmitError(null);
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
      handleOpenAuthModal(tab === 'pedidos' ? 'track' : 'account');
      return;
    }
    setAccountModalTab(tab);
    setIsAccountModalOpen(true);
  };

  const handleOpenTrackOrder = (specificPedidoId?: string) => {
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
    if (
      customerAccount?.status_vinculo === 'vinculado' ||
      confirmation?.telefone ||
      recentOrderBanner?.phone ||
      identifiedPhone
    ) {
      if (specificPedidoId) {
        setRecentOrderBanner({
          pedidoId: specificPedidoId,
          phone: identifiedPhone || customerAccount?.telefone || '',
        });
      }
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
    hydratedTokenKeyRef.current = '';
    setCustomerAccount(null);
    setTokenHydratedOrders(null);
    setActiveTrackingSession(null);
    setTrackingTokenParam(null);
    setStoreSessionError(null);
    setIdentifiedClient(null);
    setIdentifiedPhone('');
    setLookupPhoneInput('');
    setIsAccountModalOpen(false);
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

    if (!cidade.trim() && !bairro.trim()) {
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
  }, [loading, cidade, bairro, settings.taxa_entrega_padrao, deliveryFees]);

  const filteredProducts = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return products.filter((p) => {
      if (activeFilter === 'kits' && p.tipo_produto !== 'kit') return false;
      if (activeFilter === 'avulsos' && p.tipo_produto === 'kit') return false;
      if (!q) return true;
      return (
        String(p.nome || '').toLowerCase().includes(q) ||
        String(p.variacao || '').toLowerCase().includes(q) ||
        String((p as any).categoria || '').toLowerCase().includes(q)
      );
    });
  }, [products, activeFilter, searchQuery]);

  const selectedItems = useMemo(() => {
    return products
      .map((p) => ({
        produto: p,
        quantidade: Math.max(0, quantities[p.id] || 0),
      }))
      .filter((it) => it.quantidade > 0);
  }, [products, quantities]);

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

  const updateQty = (product: Produto, delta: number) => {
    const maxStock = getProductAvailableStock(product, allProducts);
    setQuantities((prev) => {
      const current = prev[product.id] || 0;
      const next = Math.max(0, Math.min(maxStock, current + delta));
      return { ...prev, [product.id]: next };
    });
  };

  const removeProductFromCart = (productId: string) => {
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

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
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

    const finalUf = (estado || inferUfFromCity(cidade) || '').trim().toUpperCase().slice(0, 2);

    setSubmitting(true);
    try {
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

      const res = await submitPublicStorefrontOrder({
        nome,
        telefone: normalizedPhone,
        endereco,
        numero,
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

      // Mantém o endereço principal intacto quando o pedido usou endereço secundário ou temporário
      const usedAlternateAddress =
        checkoutAddresses.length > 0 &&
        (selectedCheckoutAddressId === '__temp__' ||
          checkoutAddresses.some(
            (a) => a.id === selectedCheckoutAddressId && !a.principal
          ));
      if (!usedAlternateAddress) {
        const parsedSubmitted = parseConcatenatedAddress({
          endereco,
          numero,
          bairro,
          cidade,
          estado: finalUf,
        });
        setIdentifiedClient({
          nome: nome.trim(),
          telefone: savedPhone,
          endereco: parsedSubmitted.endereco,
          numero: parsedSubmitted.numero,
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
            numero: parsedSubmitted.numero,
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

      setRecentOrderBanner({ pedidoId: res.data.pedidoId, phone: savedPhone });
      if (createdToken) {
        setTrackingTokenParam(createdToken);
        setActiveTrackingSession({ pedidoId: res.data.pedidoId, token: createdToken });
        handleTokenSessionValidated(res.data.pedidoId, createdToken, true);
      } else {
        setTrackingTokenParam(null);
      }

      // Fluxo direto sem loop: Finalizar pedido -> Acompanhamento (Em análise) -> Voltar para a Loja
      setConfirmation(null);
      setQuantities({});
      setIsCheckoutOpen(false);
      setIsTrackerOpen(true);
      toast.success('Pedido recebido! Acompanhe o status em tempo real.');
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#FAF8F5] text-[#1F2421] font-sans">
      <div className="max-w-xl mx-auto min-h-screen bg-[#FAF8F5] flex flex-col">
        {loading ? (
          <div className="flex-1 flex flex-col items-center justify-center py-20 px-4 gap-3">
            <div className="w-8 h-8 border-2 border-[#166534] border-t-transparent rounded-full animate-spin" />
            <p className="text-sm font-semibold text-[#5C645E]">
              Carregando a loja...
            </p>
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
                <h1 className="text-2xl font-extrabold text-[#1F2421]">
                  Pedido recebido!
                </h1>
                <p className="text-sm text-[#5C645E] leading-relaxed max-w-sm mx-auto">
                  Pedido recebido! Ele está em análise pela nossa equipe para confirmar a entrega na sua região. Assim que aprovado, entraremos em contato pelo WhatsApp.
                </p>
              </div>

              <div className="p-4 rounded-2xl bg-[#FAF8F5] border border-[#EAE5DC] text-sm space-y-2 max-w-sm mx-auto">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[#5C645E]">Protocolo</span>
                  <span className="font-mono font-bold text-[#1F2421]">
                    #{confirmation.pedidoId.slice(0, 8).toUpperCase()}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[#5C645E]">Itens selecionados</span>
                  <span className="font-mono font-bold text-[#1F2421]">
                    {confirmation.itensCount}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[#5C645E]">Produtos</span>
                  <span className="font-mono font-semibold text-[#1F2421]">
                    {formatBRL(confirmation.produtos)}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[#5C645E]">Taxa de entrega</span>
                  <span className="font-mono font-semibold text-[#1F2421]">
                    {confirmation.taxaEntrega === 0
                      ? 'Grátis'
                      : formatBRL(confirmation.taxaEntrega)}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2 border-t border-[#EAE5DC] pt-2">
                  <span className="font-bold text-[#1F2421]">Total</span>
                  <span className="font-mono text-base font-extrabold text-[#15803D]">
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
            {/* HERO BANNER + LOGO + IDENTIDADE */}
            <header className="bg-white border-b border-[#EAE5DC]">
              <div
                className="relative h-40 sm:h-48 w-full overflow-hidden"
                style={{
                  background: `linear-gradient(135deg, ${storePrimary} 0%, ${storeSecondary} 100%)`,
                }}
              >
                {coverImageUrl && !bannerError ? (
                  <img
                    src={coverImageUrl}
                    alt={settings.nome_loja}
                    onError={() => setBannerError(true)}
                    className="w-full h-full object-cover"
                  />
                ) : (
                  <div className="absolute inset-0 opacity-20 bg-[radial-gradient(circle_at_30%_30%,#fff_0%,transparent_55%)]" />
                )}
                <div className="absolute inset-0 bg-gradient-to-t from-black/35 via-black/5 to-transparent" />

                {isResellerMode && (
                  <span className="absolute top-3 right-3 px-2.5 py-1 rounded-full bg-[#FEF3C7]/95 border border-[#F59E0B]/40 text-[#92400E] text-[11px] font-extrabold uppercase tracking-wide shadow-sm">
                    Catálogo Revenda
                  </span>
                )}
              </div>

              <div className="px-4 pb-3.5 relative">
                <div className="flex items-end justify-between gap-3">
                  <div className="-mt-11 w-20 h-20 sm:w-22 sm:h-22 rounded-2xl border-4 border-white shadow-md bg-[#FAF8F5] overflow-hidden flex items-center justify-center shrink-0">
                    {logoImageUrl && !logoError ? (
                      <img
                        src={logoImageUrl}
                        alt={settings.nome_loja}
                        onError={() => setLogoError(true)}
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <div
                        className="w-full h-full flex flex-col items-center justify-center text-white"
                        style={{ backgroundColor: storePrimary }}
                      >
                        <span className="text-xl font-black tracking-tight leading-none">
                          {monogram}
                        </span>
                      </div>
                    )}
                  </div>

                  {customerAccount ? (
                    <button
                      type="button"
                      onClick={() => handleOpenAccountTab('perfil')}
                      className="h-9 px-3 rounded-xl border border-[#E3DDD2] bg-[#FAF8F5] hover:bg-white text-[#1F2421] text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer shrink-0 shadow-xs"
                    >
                      <User className="w-3.5 h-3.5" style={{ color: storePrimary }} />
                      <span className="max-w-[120px] truncate">
                        {(customerAccount.nome || 'Minha conta').split(' ')[0]}
                      </span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => handleOpenAuthModal('account')}
                      className="h-9 px-4 rounded-xl text-white text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer shrink-0 shadow-sm hover:opacity-95"
                      style={{ backgroundColor: storePrimary }}
                    >
                      <LogIn className="w-3.5 h-3.5" />
                      <span>Entrar</span>
                    </button>
                  )}
                </div>

                <div className="mt-2.5 space-y-1">
                  <h1 className="text-[22px] sm:text-2xl font-extrabold text-[#1F2421] leading-tight tracking-tight">
                    {empresa?.nome || settings.nome_loja}
                  </h1>
                  {(empresa?.loja_descricao || aparencia.slogan || settings.slogan) && (
                    <p className="text-xs sm:text-sm text-[#5C645E] leading-snug">
                      {empresa?.loja_descricao || aparencia.slogan || settings.slogan}
                    </p>
                  )}
                </div>

                <div className="mt-3 flex flex-wrap items-center gap-2 text-xs font-semibold text-[#3F3F46]">
                  <span
                    className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-white"
                    style={{ backgroundColor: storePrimary }}
                  >
                    <Check className="w-3.5 h-3.5 shrink-0" />
                    <span>
                      {isNationalMode
                        ? 'Envio para todo o Brasil'
                        : settings.taxa_entrega_padrao > 0
                          ? `Entrega regional • Taxa padrão ${defaultFeeFormatted}`
                          : 'Entrega regional'}
                    </span>
                  </span>
                </div>
              </div>

              {/* Faixa sutil de vendedor vinculado (?v=slug) */}
              {seller && (
                <div className="px-4 py-2 bg-[#F6EFE2] border-t border-[#EAE5DC] flex items-center gap-2 text-xs font-semibold text-[#5B4527]">
                  <UserCheck className="w-4 h-4 text-[#8A6A3A] shrink-0" />
                  <span className="truncate">
                    Atendimento por: <strong className="font-bold">{seller.nome}</strong>
                  </span>
                </div>
              )}

              {/* Barra integrada da área do cliente: Minha conta, Meu pedido e Acompanhar */}
              <div className="px-4 py-3 bg-[#FAF8F5] border-t border-[#EAE5DC]">
                {customerAccount ? (
                  <div className="p-3 rounded-2xl bg-white border border-[#E3DDD2] space-y-2.5 shadow-[0_1px_6px_rgba(31,36,33,0.03)]">
                    <div className="flex items-center justify-between gap-2.5">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <div
                          className="w-10 h-10 rounded-xl text-white flex items-center justify-center shrink-0 overflow-hidden text-xs font-black"
                          style={{ backgroundColor: storePrimary }}
                        >
                          {customerAccount.avatar_url && isSafeCoverUrl(customerAccount.avatar_url) ? (
                            <img
                              src={customerAccount.avatar_url}
                              alt={customerAccount.nome || 'Cliente'}
                              className="w-full h-full object-cover"
                            />
                          ) : (
                            getCustomerInitials(customerAccount.nome)
                          )}
                        </div>
                        <div className="min-w-0">
                          <p className="text-sm font-extrabold text-[#1F2421] truncate flex items-center gap-1.5 flex-wrap">
                            <span>
                              Olá, {(customerAccount.nome || 'Cliente').split(' ')[0]}
                            </span>
                            <span className="inline-flex items-center gap-0.5 text-[11px] font-bold text-[#065F46]">
                              · <ShieldCheck className="w-3 h-3" /> Conectado
                            </span>
                          </p>
                          <p className="text-[11px] text-[#5C645E] flex items-center gap-1.5 flex-wrap">
                            {customerAccount.telefone && (
                              <span className="font-mono">
                                {formatBrazilianWhatsAppMask(customerAccount.telefone)}
                              </span>
                            )}
                          </p>
                        </div>
                      </div>

                      <button
                        type="button"
                        onClick={() => void handleCustomerSignOut()}
                        title="Sair da conta"
                        className="h-8 px-2.5 rounded-lg border border-[#EAE5DC] bg-[#FAF8F5] text-[#5C645E] hover:text-[#1F2421] text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer shrink-0"
                      >
                        <LogOut className="w-3.5 h-3.5" />
                        <span>Sair</span>
                      </button>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => handleOpenAccountTab('perfil')}
                        className="h-8 px-3 rounded-lg text-white text-[11px] font-extrabold inline-flex items-center gap-1.5 cursor-pointer hover:opacity-95"
                        style={{ backgroundColor: storePrimary }}
                      >
                        <User className="w-3.5 h-3.5" />
                        <span>Minha conta</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleOpenAccountTab('pedidos')}
                        className="h-8 px-3 rounded-lg border border-[#E3DDD2] bg-[#FAF8F5] hover:bg-white text-[#1F2421] text-[11px] font-bold inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        <Package className="w-3.5 h-3.5" />
                        <span>Meu pedido</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleOpenAccountTab('enderecos')}
                        className="h-8 px-3 rounded-lg border border-[#E3DDD2] bg-[#FAF8F5] hover:bg-white text-[#1F2421] text-[11px] font-bold inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        <MapPin className="w-3.5 h-3.5" />
                        <span>Endereços</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleOpenTrackOrder()}
                        className="h-8 px-3 rounded-lg border border-[#E3DDD2] bg-[#FAF8F5] hover:bg-white text-[#1F2421] text-[11px] font-bold inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        <Truck className="w-3.5 h-3.5" />
                        <span>Acompanhar</span>
                      </button>
                      <a
                        href={(() => {
                          const onSubdomain =
                            typeof window !== 'undefined' &&
                            Boolean(empresaSlug) &&
                            window.location.hostname
                              .toLowerCase()
                              .startsWith(`${empresaSlug}.`);
                          const base =
                            empresaSlug && !onSubdomain
                              ? `/pedido/${encodeURIComponent(empresaSlug)}`
                              : '/pedido';
                          return sellerSlug
                            ? `${base}?v=${encodeURIComponent(sellerSlug)}`
                            : base;
                        })()}
                        className="h-8 px-3 rounded-lg border border-[#25D366]/60 bg-[#E7FCEB] hover:bg-[#D9FDD3] text-[#075E54] text-[11px] font-bold inline-flex items-center gap-1.5 transition-colors"
                      >
                        <MessageCircle className="w-3.5 h-3.5 text-[#16A34A]" />
                        <span>Pedido Rápido</span>
                      </a>
                    </div>
                  </div>
                ) : (
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => handleOpenAuthModal('account')}
                      className="h-9 px-3.5 rounded-xl text-white text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer shadow-xs hover:opacity-95"
                      style={{ backgroundColor: storePrimary }}
                    >
                      <LogIn className="w-3.5 h-3.5" />
                      <span>Entrar</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleOpenAuthModal('track')}
                      className="h-9 px-3 rounded-xl border border-[#DDD6C9] bg-white hover:bg-[#F5F1EA] text-[#1F2421] text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <Package className="w-3.5 h-3.5" />
                      <span>Meu pedido</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleOpenTrackOrder()}
                      className="h-9 px-3 rounded-xl border border-[#DDD6C9] bg-white hover:bg-[#F5F1EA] text-[#1F2421] text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <Truck className="w-3.5 h-3.5" />
                      <span>Acompanhar</span>
                    </button>
                    <a
                      href={(() => {
                        const onSubdomain =
                          typeof window !== 'undefined' &&
                          Boolean(empresaSlug) &&
                          window.location.hostname
                            .toLowerCase()
                            .startsWith(`${empresaSlug}.`);
                        const base =
                          empresaSlug && !onSubdomain
                            ? `/pedido/${encodeURIComponent(empresaSlug)}`
                            : '/pedido';
                        return sellerSlug
                          ? `${base}?v=${encodeURIComponent(sellerSlug)}`
                          : base;
                      })()}
                      className="h-9 px-3 rounded-xl border border-[#25D366]/60 bg-[#E7FCEB] hover:bg-[#D9FDD3] text-[#075E54] text-xs font-bold inline-flex items-center gap-1.5 transition-colors"
                    >
                      <MessageCircle className="w-3.5 h-3.5 text-[#16A34A]" />
                      <span>Pedido Rápido</span>
                    </a>
                  </div>
                )}
              </div>

              {/* Pills de navegação horizontal */}
              <nav
                aria-label="Categorias e informações da loja"
                className="px-4 py-3 bg-[#FAF8F5] border-t border-[#EAE5DC] flex items-center gap-2 overflow-x-auto whitespace-nowrap"
              >
                {(
                  [
                    { id: 'inicio', label: 'Início' },
                    { id: 'kits', label: 'Kits' },
                    ...(isResellerMode
                      ? [{ id: 'avulsos' as CatalogFilter, label: 'Avulsos' }]
                      : []),
                  ] as Array<{ id: CatalogFilter; label: string }>
                ).map((pill) => {
                  const active = activeFilter === pill.id;
                  return (
                    <button
                      key={pill.id}
                      type="button"
                      onClick={() => setActiveFilter(pill.id)}
                      className={`h-8 px-4 rounded-full text-xs font-bold transition-all cursor-pointer shrink-0 border ${
                        active
                          ? 'bg-[#166534] text-white border-[#166534] shadow-xs'
                          : 'bg-white text-[#1F2421] border-[#E3DDD2] hover:border-[#166534]/50'
                      }`}
                    >
                      {pill.label}
                    </button>
                  );
                })}

                <button
                  type="button"
                  onClick={() => setInfoModal('entregas')}
                  className="h-8 px-4 rounded-full text-xs font-bold bg-white text-[#1F2421] border border-[#E3DDD2] hover:border-[#166534]/50 transition-colors cursor-pointer shrink-0 inline-flex items-center gap-1"
                >
                  <Truck className="w-3.5 h-3.5 text-[#166534]" />
                  <span>Entregas</span>
                </button>

                <button
                  type="button"
                  onClick={() => setInfoModal('informacoes')}
                  className="h-8 px-4 rounded-full text-xs font-bold bg-white text-[#1F2421] border border-[#E3DDD2] hover:border-[#166534]/50 transition-colors cursor-pointer shrink-0 inline-flex items-center gap-1"
                >
                  <Info className="w-3.5 h-3.5 text-[#166534]" />
                  <span>Informações</span>
                </button>
              </nav>
            </header>

            {/* LISTA DE PRODUTOS */}
            <main
              className={`flex-1 px-4 py-3.5 space-y-3 ${
                totalItemsCount > 0 ? 'pb-40' : 'pb-24'
              }`}
            >
              {recentOrderBanner && (
                <div className="rounded-2xl border border-emerald-300 bg-emerald-50/90 p-3.5 space-y-2.5 shadow-xs">
                  <div className="flex items-start gap-2.5">
                    <CheckCircle2 className="w-5 h-5 text-emerald-700 shrink-0 mt-0.5" />
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-extrabold text-emerald-950 leading-tight">
                        Pedido recebido! (#{recentOrderBanner.pedidoId.slice(0, 8).toUpperCase()})
                      </p>
                      <p className="text-xs text-emerald-800 mt-0.5 leading-snug">
                        Seu pedido está em análise. Você pode acompanhar a entrega por aqui ou instalar o aplicativo da loja.
                      </p>
                    </div>
                    <button
                      type="button"
                      aria-label="Fechar aviso"
                      onClick={() => setRecentOrderBanner(null)}
                      className="w-6 h-6 rounded-full text-emerald-800 hover:bg-emerald-100 inline-flex items-center justify-center shrink-0 cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => handleOpenTrackOrder(recentOrderBanner.pedidoId)}
                      className="h-9 px-3.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <Truck className="w-3.5 h-3.5" />
                      <span>Acompanhar meu pedido</span>
                    </button>
                  </div>
                </div>
              )}

              {customerAccount &&
                Array.isArray(tokenHydratedOrders) &&
                tokenHydratedOrders.length > 0 && (() => {
                  const activeOrdersList = tokenHydratedOrders.filter((o) =>
                    isOrderActiveStatus(o.status)
                  );
                  const primaryActiveOrder = activeOrdersList[0] || null;
                  const recentList = tokenHydratedOrders.slice(0, 3);
                  return (
                    <section className="rounded-2xl border border-[#E3DDD2] bg-white p-3.5 space-y-2.5 shadow-xs">
                      <div className="flex items-center justify-between gap-2">
                        <p className="text-xs font-extrabold text-[#1F2421] flex items-center gap-1.5">
                          <Package className="w-3.5 h-3.5" style={{ color: storePrimary }} />
                          <span>
                            {activeOrdersList.length > 0
                              ? 'Pedidos em andamento e recentes'
                              : 'Seus últimos pedidos'}
                          </span>
                        </p>
                        <button
                          type="button"
                          onClick={() => handleOpenAccountTab('pedidos')}
                          className="text-[11px] font-bold hover:underline cursor-pointer"
                          style={{ color: storePrimary }}
                        >
                          Ver todos
                        </button>
                      </div>

                      {primaryActiveOrder && (
                        <button
                          type="button"
                          onClick={() => handleOpenTrackOrder(primaryActiveOrder.id)}
                          className="w-full h-10 px-3.5 rounded-xl text-white text-xs font-extrabold inline-flex items-center justify-between gap-2 cursor-pointer hover:opacity-95 transition-opacity"
                          style={{ backgroundColor: storePrimary }}
                        >
                          <span className="inline-flex items-center gap-1.5 truncate">
                            <Truck className="w-4 h-4 shrink-0" />
                            <span>
                              Acompanhar pedido #{primaryActiveOrder.codigo}
                            </span>
                          </span>
                          <ArrowRight className="w-3.5 h-3.5 shrink-0" />
                        </button>
                      )}

                      <div className="divide-y divide-[#F0EBE2]">
                        {recentList.map((ord) => (
                          <div
                            key={ord.id}
                            className="py-2 first:pt-1 last:pb-0 flex items-center justify-between gap-2 text-xs"
                          >
                            <div className="min-w-0">
                              <p className="font-mono font-bold text-[#1F2421] truncate">
                                #{ord.codigo}{' '}
                                <span className="font-sans font-normal text-[#5C645E]">
                                  · {formatBRL(ord.valor_total)}
                                </span>
                              </p>
                              <p className="text-[11px] text-[#5C645E]">
                                {getTrackedOrderStatusMeta(ord.status || 'em_analise').label}
                              </p>
                            </div>
                            {isOrderActiveStatus(ord.status) ? (
                              <button
                                type="button"
                                onClick={() => handleOpenTrackOrder(ord.id)}
                                className="h-7 px-2.5 rounded-lg border border-[#E3DDD2] bg-[#FAF8F5] hover:bg-[#F3EDE2] text-[11px] font-bold text-[#1F2421] cursor-pointer shrink-0"
                              >
                                Acompanhar
                              </button>
                            ) : (
                              <button
                                type="button"
                                onClick={() => handleOpenAccountTab('pedidos')}
                                className="h-7 px-2.5 rounded-lg border border-[#E3DDD2] bg-white hover:bg-[#FAF8F5] text-[11px] font-semibold text-[#5C645E] cursor-pointer shrink-0"
                              >
                                Detalhes
                              </button>
                            )}
                          </div>
                        ))}
                      </div>
                    </section>
                  );
                })()}

              <StorefrontPwaInstallBanner
                storeName={empresa?.nome || settings.nome_loja}
                empresaId={empresaId || empresa?.id || null}
                storeKey={empresaSlug || empresa?.slug || empresaId || null}
                logoUrl={logoImageUrl}
                primaryColor={storePrimary}
              />

              {isNationalMode && (isShippingIntegrationPending || isPaymentIntegrationPending) && (
                <StorefrontNationalNotice
                  mode="banner"
                  storeName={empresa?.nome || settings.nome_loja}
                  provider={checkoutConfig.provedor}
                  whatsappHref={whatsappHref}
                  shippingPending={isShippingIntegrationPending}
                  paymentPending={isPaymentIntegrationPending}
                />
              )}

              {aparencia.mostrar_busca && products.length > 0 && (
                <div className="relative">
                  <Search className="w-4 h-4 text-[#71717A] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Buscar produto no catálogo..."
                    className="w-full h-10 pl-9 pr-3 rounded-xl bg-white border border-[#E3DDD2] text-sm text-[#1F2421] outline-none focus:border-[#166534]"
                  />
                </div>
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

              {filteredProducts.length === 0 ? (
                <div className="bg-white border border-[#EAE5DC] rounded-3xl p-8 sm:p-10 text-center space-y-3 shadow-xs">
                  <div
                    className="w-12 h-12 rounded-2xl flex items-center justify-center mx-auto text-white"
                    style={{ backgroundColor: storePrimary }}
                  >
                    <Package className="w-6 h-6" />
                  </div>
                  <div className="space-y-1.5 max-w-sm mx-auto">
                    <p className="text-base font-extrabold text-[#1F2421]">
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
                filteredProducts.map((p) => {
                  const qty = quantities[p.id] || 0;
                  const maxStock = getProductAvailableStock(p, allProducts);
                  const isKit = p.tipo_produto === 'kit';
                  const kitQty = Math.max(1, Number(p.quantidade_por_kit) || 1);
                  const hasPhoto = Boolean(p.imagem_url) && !productImgErrors[p.id];
                  const description =
                    p.variacao?.trim() ||
                    String((p as any).descricao || '').trim() ||
                    (isKit
                      ? `Conjunto com ${kitQty} unidades selecionadas.`
                      : 'Disponível para pedido online.');

                  return (
                    <article
                      key={p.id}
                      role={maxStock > 0 ? 'button' : undefined}
                      tabIndex={maxStock > 0 ? 0 : undefined}
                      aria-label={
                        maxStock > 0
                          ? `Adicionar ${p.nome} ao pedido`
                          : `${p.nome} esgotado`
                      }
                      onClick={() => {
                        if (maxStock > 0 && qty < maxStock) {
                          updateQty(p, 1);
                        }
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          if (maxStock > 0 && qty < maxStock) {
                            updateQty(p, 1);
                          }
                        }
                      }}
                      className={`bg-white rounded-2xl p-3 border transition-all flex items-stretch gap-3 shadow-[0_2px_10px_rgba(31,36,33,0.04)] ${
                        maxStock > 0
                          ? 'cursor-pointer hover:border-[#166534]/70 hover:shadow-[0_4px_14px_rgba(22,101,52,0.08)] active:scale-[0.99]'
                          : 'opacity-75 cursor-not-allowed'
                      } ${
                        qty > 0
                          ? 'border-[#166534] ring-1 ring-[#166534]/20'
                          : 'border-[#EAE5DC]'
                      }`}
                    >
                      {/* Foto do produto */}
                      <div className="w-24 h-24 sm:w-28 sm:h-28 rounded-xl overflow-hidden shrink-0 bg-[#F4F4F5] flex items-center justify-center border border-[#EAE5DC]">
                        {hasPhoto ? (
                          <img
                            src={p.imagem_url!}
                            alt={p.nome}
                            loading="lazy"
                            onError={() =>
                              setProductImgErrors((prev) => ({
                                ...prev,
                                [p.id]: true,
                              }))
                            }
                            className="w-full h-full object-cover"
                          />
                        ) : (
                          <div className="flex flex-col items-center justify-center text-[#71717A] gap-1">
                            <Package className="w-7 h-7" />
                            <span className="text-[9px] font-bold uppercase tracking-wider">
                              {isKit ? `Kit ${kitQty}un` : 'Produto'}
                            </span>
                          </div>
                        )}
                      </div>

                      {/* Informações & Stepper */}
                      <div className="flex-1 min-w-0 flex flex-col justify-between gap-1.5">
                        <div className="space-y-1">
                          <h2 className="text-[15px] font-extrabold text-[#1F2421] leading-snug line-clamp-2">
                            {p.nome}
                          </h2>

                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="text-[17px] font-extrabold font-mono text-[#15803D] leading-none">
                              {formatBRL(p.preco_venda)}
                            </span>
                            {isKit && (
                              <span className="px-2 py-0.5 rounded-full bg-[#FEF3C7] text-[#92400E] text-[10px] font-bold">
                                Kit {kitQty}un
                              </span>
                            )}
                            {p.tipo_venda === 'revenda' && (
                              <span className="px-2 py-0.5 rounded-full bg-[#FFEDD5] text-[#9A3412] text-[10px] font-bold">
                                Apenas Revenda
                              </span>
                            )}
                          </div>

                          <p className="text-xs text-[#5C645E] leading-snug line-clamp-2">
                            {description}
                          </p>
                        </div>

                        <div className="flex items-center justify-between gap-2 pt-0.5">
                          <span
                            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold shrink-0 ${
                              maxStock > 0
                                ? 'bg-[#DCFCE7] text-[#166534]'
                                : 'bg-rose-100 text-rose-700'
                            }`}
                          >
                            <span>{maxStock > 0 ? 'Em Estoque' : 'Esgotado'}</span>
                          </span>

                          {/* Stepper */}
                          <div
                            onClick={(e) => e.stopPropagation()}
                            className="inline-flex items-center bg-[#FAF8F5] border border-[#DFD8CC] rounded-full p-0.5 gap-1 shrink-0"
                          >
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                updateQty(p, -1);
                              }}
                              disabled={qty <= 0}
                              aria-label={`Remover uma unidade de ${p.nome}`}
                              className="w-7 h-7 rounded-full flex items-center justify-center text-[#1F2421] hover:bg-white disabled:opacity-35 cursor-pointer transition-colors"
                            >
                              <Minus className="w-3.5 h-3.5" />
                            </button>
                            <span className="w-5 text-center font-mono text-sm font-extrabold text-[#1F2421]">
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
                              className={`w-7 h-7 rounded-full flex items-center justify-center cursor-pointer transition-colors disabled:opacity-35 ${
                                qty > 0
                                  ? 'bg-[#166534] text-white'
                                  : 'text-[#166534] hover:bg-[#DCFCE7]'
                              }`}
                            >
                              <Plus className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>
                      </div>
                    </article>
                  );
                })
              )}
            </main>

            {/* Botão flutuante do WhatsApp (posicionado acima da barra quando há itens) */}
            {whatsappHref && !isCheckoutOpen && (
              <a
                href={whatsappHref}
                target="_blank"
                rel="noopener noreferrer"
                aria-label="Tirar dúvidas no WhatsApp"
                title="Falar no WhatsApp"
                className={`fixed right-4 z-40 w-14 h-14 rounded-full bg-[#25D366] text-white flex items-center justify-center shadow-[0_6px_18px_rgba(37,211,102,0.45)] hover:scale-105 transition-all ${
                  totalItemsCount > 0 ? 'bottom-[136px] sm:bottom-[124px]' : 'bottom-5'
                }`}
              >
                <MessageCircle className="w-7 h-7" />
              </a>
            )}

            {/* Barra fixa inferior do carrinho (visível quando há >= 1 item) */}
            {totalItemsCount > 0 && (
              <div className="fixed inset-x-0 bottom-0 z-30">
                <div className="max-w-xl mx-auto bg-[#3B184B] text-white px-4 pt-2.5 pb-4 rounded-t-3xl shadow-[0_-8px_24px_rgba(59,24,75,0.28)] space-y-2">
                  <p className="text-[11px] sm:text-xs text-center text-white/95 leading-snug flex items-center justify-center gap-1.5">
                    <Lock className="w-3.5 h-3.5 text-[#FDE68A] shrink-0" />
                    <span>
                      <strong>Sem pagamento antecipado!</strong> Você só paga na entrega (Dinheiro, Cartão ou Pix).
                    </span>
                  </p>
                  <p className="text-[10px] sm:text-[11px] text-center text-white/80 leading-tight">
                    {isNationalMode
                      ? `Envio nacional (frete a confirmar) • Produtos ${formatBRL(subtotal)}`
                      : `Produtos ${formatBRL(subtotal)} + Entrega ${formatDeliveryFeeLabel(taxaEntrega)}`}
                  </p>

                  <button
                    type="button"
                    onClick={() => {
                      setSubmitError(null);
                      const cachedSession = empresaSlug ? readCachedStoreSession(empresaSlug) : null;
                      if (empresaSlug && (customerAccount || cachedSession)) {
                        void fetchCustomerAccount(empresaSlug).then((res) => {
                          if (!res.ok || !res.data) return;
                          applyCustomerAccountToForm(res.data, { preferDb: true });
                        });
                      } else {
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
                      setIsCheckoutOpen(true);
                    }}
                    className="w-full h-12 rounded-2xl bg-[#16A34A] hover:bg-[#15803D] text-white font-extrabold text-sm sm:text-[15px] flex items-center justify-center gap-2 shadow-md transition-colors cursor-pointer px-4"
                  >
                    <ShoppingBag className="w-4 h-4 shrink-0" />
                    <span className="truncate">
                      Ver Pedido / Finalizar • {formatBRL(totalComEntrega)}
                    </span>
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
                            <span className="text-[#15803D] font-mono">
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
                                  <span className="font-mono font-bold text-[#15803D] shrink-0">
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

            {/* ETAPA 2: GAVETA / MODAL DE FINALIZAÇÃO DO PEDIDO */}
            {isCheckoutOpen && (
              <div
                className="fixed inset-0 z-50 bg-black/55 backdrop-blur-[1px] flex items-end sm:items-center justify-center p-0 sm:p-4"
                onClick={() => setIsCheckoutOpen(false)}
              >
                <div
                  className="w-full max-w-lg bg-white rounded-t-3xl sm:rounded-3xl border border-[#EAE5DC] shadow-2xl overflow-hidden max-h-[92vh] flex flex-col"
                  onClick={(e) => e.stopPropagation()}
                >
                  {/* Cabeçalho da gaveta */}
                  <div className="px-5 py-4 bg-[#3B184B] text-white flex items-center justify-between gap-2 shrink-0">
                    <div className="min-w-0">
                      <h2 className="text-base font-extrabold leading-tight truncate">
                        Finalizar Pedido
                      </h2>
                      <p className="text-[11px] text-white/80 truncate">
                        {totalItemsCount} {totalItemsCount === 1 ? 'item' : 'itens'} · Total {formatBRL(totalComEntrega)}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setIsCheckoutOpen(false)}
                      aria-label="Fechar resumo do pedido"
                      className="w-8 h-8 rounded-full bg-white/15 hover:bg-white/25 flex items-center justify-center text-white cursor-pointer shrink-0"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>

                  {/* Corpo rolável */}
                  <form
                    onSubmit={handleSubmit}
                    className="p-4 sm:p-5 space-y-5 overflow-y-auto flex-1"
                  >
                    {/* 1. Resumo dos itens selecionados */}
                    <section className="space-y-2">
                      <h3 className="text-xs font-extrabold uppercase tracking-wider text-[#5C645E]">
                        1. Itens do Pedido
                      </h3>
                      <div className="rounded-2xl border border-[#EAE5DC] divide-y divide-[#EAE5DC] bg-[#FAF8F5]/60">
                        {selectedItems.map(({ produto, quantidade }) => {
                          const maxStock = getProductAvailableStock(produto, allProducts);
                          return (
                            <div
                              key={produto.id}
                              className="p-3 flex items-center justify-between gap-2"
                            >
                              <div className="min-w-0 flex-1">
                                <p className="text-xs sm:text-sm font-bold text-[#1F2421] truncate">
                                  {produto.nome}
                                </p>
                                <p className="text-xs font-mono font-bold text-[#15803D]">
                                  {formatBRL((Number(produto.preco_venda) || 0) * quantidade)}
                                </p>
                              </div>

                              <div className="flex items-center gap-1.5 shrink-0">
                                <div className="inline-flex items-center bg-white border border-[#DFD8CC] rounded-full p-0.5 gap-0.5">
                                  <button
                                    type="button"
                                    onClick={() => updateQty(produto, -1)}
                                    className="w-6 h-6 rounded-full flex items-center justify-center text-[#1F2421] hover:bg-[#FAF8F5] cursor-pointer"
                                  >
                                    <Minus className="w-3 h-3" />
                                  </button>
                                  <span className="w-5 text-center font-mono text-xs font-extrabold">
                                    {quantidade}
                                  </span>
                                  <button
                                    type="button"
                                    onClick={() => updateQty(produto, 1)}
                                    disabled={quantidade >= maxStock}
                                    className="w-6 h-6 rounded-full flex items-center justify-center text-[#166534] hover:bg-[#DCFCE7] disabled:opacity-35 cursor-pointer"
                                  >
                                    <Plus className="w-3 h-3" />
                                  </button>
                                </div>
                                <button
                                  type="button"
                                  onClick={() => removeProductFromCart(produto.id)}
                                  aria-label={`Remover ${produto.nome}`}
                                  className="w-7 h-7 rounded-full text-[#9CA3AF] hover:text-rose-600 hover:bg-rose-50 flex items-center justify-center cursor-pointer"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            </div>
                          );
                        })}
                        <div className="px-3.5 py-2.5 space-y-1 bg-white rounded-b-2xl">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs font-bold text-[#1F2421]">
                              Produtos
                            </span>
                            <span className="text-sm font-mono font-extrabold text-[#15803D]">
                              {formatBRL(subtotal)}
                            </span>
                          </div>
                          <div className="flex items-center justify-between gap-2 text-[11px] text-[#5C645E]">
                            <span>
                              Taxa de Entrega ({calculatingFee ? 'calculando...' : taxaLabel})
                            </span>
                            <span className="font-mono font-bold text-[#1F2421]">
                              {formatDeliveryFeeLabel(taxaEntrega)}
                            </span>
                          </div>
                        </div>
                      </div>
                    </section>

                    {/* 2. Seus Dados & Endereço (Cadastro Simplificado) */}
                    <section className="space-y-2.5">
                      <h3 className="text-xs font-extrabold uppercase tracking-wider text-[#5C645E] inline-flex items-center gap-1.5">
                        <MapPin className="w-3.5 h-3.5 text-[#166534]" />
                        <span>2. Seus Dados para Entrega</span>
                      </h3>

                      {checkoutAddresses.length > 0 && (
                        <div className="p-3 rounded-2xl bg-[#FAF8F5] border border-[#EAE5DC] space-y-2">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-[11px] font-bold text-[#1F2421]">
                              Escolha o endereço desta entrega
                            </span>
                            <span className="text-[10px] font-semibold text-[#5C645E]">
                              Não altera seu principal
                            </span>
                          </div>
                          <div className="flex flex-wrap gap-1.5">
                            {checkoutAddresses.map((addr) => {
                              const isSelected = selectedCheckoutAddressId === addr.id;
                              return (
                                <button
                                  key={addr.id}
                                  type="button"
                                  onClick={() => handleSelectCheckoutAddress(addr)}
                                  className={`px-2.5 py-1.5 rounded-xl border text-[11px] font-bold cursor-pointer transition-colors ${
                                    isSelected
                                      ? 'bg-[#166534] text-white border-[#166534]'
                                      : 'bg-white border-[#DDD6C9] text-[#1F2421] hover:border-[#166534]'
                                  }`}
                                >
                                  {addr.principal
                                    ? `Principal${addr.apelido && addr.apelido !== 'Endereço principal' ? ` · ${addr.apelido}` : ''}`
                                    : addr.apelido || 'Endereço secundário'}
                                </button>
                              );
                            })}
                            <button
                              type="button"
                              onClick={() => handleSelectCheckoutAddress('temp')}
                              className={`px-2.5 py-1.5 rounded-xl border text-[11px] font-bold cursor-pointer transition-colors ${
                                selectedCheckoutAddressId === '__temp__'
                                  ? 'bg-[#166534] text-white border-[#166534]'
                                  : 'bg-white border-dashed border-[#166534]/50 text-[#166534] hover:bg-[#ECFDF5]'
                              }`}
                            >
                              + Outro endereço (só neste pedido)
                            </button>
                          </div>
                        </div>
                      )}

                      <div className="space-y-1">
                        <label className="block text-[11px] font-bold text-[#5C645E]">
                          WhatsApp com DDD *
                        </label>
                        <input
                          type="tel"
                          inputMode="numeric"
                          required
                          value={telefone}
                          onChange={(e) =>
                            setTelefone(formatBrazilianWhatsAppMask(e.target.value))
                          }
                          onBlur={() => {
                            const norm = normalizeBrazilianWhatsApp(telefone);
                            if (norm.length >= 10) {
                              setTelefone(formatBrazilianWhatsAppMask(norm));
                            }
                          }}
                          placeholder="(41) 99999-9999"
                          className="w-full h-10 px-3 rounded-xl bg-[#FAF8F5] border border-[#DDD6C9] text-sm font-mono text-[#1F2421] outline-none focus:border-[#166534] focus:bg-white"
                        />
                      </div>

                      <div className="space-y-1">
                        <label className="block text-[11px] font-bold text-[#5C645E]">
                          Nome completo *
                        </label>
                        <input
                          type="text"
                          required
                          value={nome}
                          onChange={(e) => setNome(e.target.value)}
                          placeholder="Seu nome completo"
                          className="w-full h-10 px-3 rounded-xl bg-[#FAF8F5] border border-[#DDD6C9] text-sm text-[#1F2421] outline-none focus:border-[#166534] focus:bg-white"
                        />
                      </div>

                      <div className="grid grid-cols-10 gap-2">
                        <div className="col-span-7 space-y-1">
                          <label className="block text-[11px] font-bold text-[#5C645E]">
                            Rua / Logradouro *
                          </label>
                          <input
                            type="text"
                            required
                            value={endereco}
                            onChange={(e) => setEndereco(e.target.value)}
                            placeholder="Ex.: Rua das Flores"
                            className="w-full h-10 px-3 rounded-xl bg-[#FAF8F5] border border-[#DDD6C9] text-sm text-[#1F2421] outline-none focus:border-[#166534] focus:bg-white"
                          />
                        </div>
                        <div className="col-span-3 space-y-1">
                          <label className="block text-[11px] font-bold text-[#5C645E]">
                            Número *
                          </label>
                          <input
                            type="text"
                            required
                            value={numero}
                            onChange={(e) => setNumero(e.target.value)}
                            placeholder="120"
                            className="w-full h-10 px-3 rounded-xl bg-[#FAF8F5] border border-[#DDD6C9] text-sm text-[#1F2421] outline-none focus:border-[#166534] focus:bg-white"
                          />
                        </div>
                      </div>

                      <div className="space-y-1">
                        <label className="block text-[11px] font-bold text-[#5C645E]">
                          Bairro *
                        </label>
                        <input
                          type="text"
                          required
                          value={bairro}
                          onChange={(e) => setBairro(e.target.value)}
                          placeholder="Centro"
                          className="w-full h-10 px-3 rounded-xl bg-[#FAF8F5] border border-[#DDD6C9] text-sm text-[#1F2421] outline-none focus:border-[#166534] focus:bg-white"
                        />
                      </div>

                      {requiresCep && (
                        <div className="space-y-1">
                          <label className="block text-[11px] font-bold text-[#5C645E]">
                            CEP {requiresCep ? '*' : '(opcional)'}
                          </label>
                          <input
                            type="text"
                            inputMode="numeric"
                            required={requiresCep}
                            value={cep}
                            onChange={(e) => setCep(formatCepMask(e.target.value))}
                            placeholder="00000-000"
                            className="w-full h-10 px-3 rounded-xl bg-[#FAF8F5] border border-[#DDD6C9] text-sm font-mono text-[#1F2421] outline-none focus:border-[#166534] focus:bg-white"
                          />
                        </div>
                      )}

                      <div className="space-y-1.5">
                        <label className="block text-[11px] font-bold text-[#5C645E]">
                          Cidade *
                        </label>
                        <div className="grid grid-cols-2 gap-1.5">
                          {servedCities.map((city) => {
                            const active =
                              !isOtherCity &&
                              normalizeCityComparisonKey(cidade) ===
                                normalizeCityComparisonKey(city);
                            return (
                              <button
                                key={city}
                                type="button"
                                onClick={() => handleSelectServedCity(city)}
                                className={`min-h-[38px] px-2.5 py-1.5 rounded-xl border text-xs font-bold text-center cursor-pointer transition-colors ${
                                  active
                                    ? 'bg-[#166534] text-white border-[#166534] shadow-xs'
                                    : 'bg-[#FAF8F5] border-[#DDD6C9] text-[#1F2421] hover:border-[#166534]'
                                }`}
                              >
                                {city}
                              </button>
                            );
                          })}
                          <button
                            type="button"
                            onClick={handleSelectOtherCity}
                            className={`min-h-[38px] px-2.5 py-1.5 rounded-xl border text-xs font-bold text-center cursor-pointer transition-colors ${
                              isOtherCity
                                ? 'bg-amber-600 text-white border-amber-600 shadow-xs'
                                : 'bg-amber-50 border-amber-300 text-amber-800 hover:bg-amber-100'
                            }`}
                          >
                            Outra cidade
                          </button>
                        </div>

                        {isOtherCity && (
                          <div className="mt-2 p-3.5 rounded-xl bg-amber-50 border border-amber-300 space-y-2.5">
                            <div className="flex items-start gap-2 text-amber-900">
                              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-600" />
                              <p className="text-xs leading-relaxed font-semibold">
                                Essa cidade não está na nossa área de entrega automática. Fale com nossa equipe pelo WhatsApp para consultar disponibilidade!
                              </p>
                            </div>
                            {whatsappHref && (
                              <a
                                href={whatsappHref}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="w-full h-10 px-3 rounded-xl bg-[#25D366] hover:opacity-95 text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 shadow-xs transition-opacity"
                              >
                                <MessageCircle className="w-4 h-4" />
                                <span>Falar no WhatsApp</span>
                              </a>
                            )}
                          </div>
                        )}
                      </div>

                      <div className="space-y-1">
                        <label className="block text-[11px] font-bold text-[#5C645E]">
                          Ponto de referência <span className="font-normal opacity-75">(opcional)</span>
                        </label>
                        <input
                          type="text"
                          value={pontoReferencia}
                          onChange={(e) => setPontoReferencia(e.target.value)}
                          placeholder="Ex.: Próximo ao mercado, portão azul"
                          className="w-full h-10 px-3 rounded-xl bg-[#FAF8F5] border border-[#DDD6C9] text-sm text-[#1F2421] outline-none focus:border-[#166534] focus:bg-white"
                        />
                      </div>

                      <div className="space-y-1">
                        <label className="block text-[11px] font-bold text-[#5C645E]">
                          Observação <span className="font-normal opacity-75">(opcional)</span>
                        </label>
                        <textarea
                          rows={2}
                          value={observacaoCliente}
                          onChange={(e) => setObservacaoCliente(e.target.value)}
                          placeholder="Ex.: Melhor horário para entrega, troco..."
                          className="w-full px-3 py-2 rounded-xl bg-[#FAF8F5] border border-[#DDD6C9] text-sm text-[#1F2421] outline-none focus:border-[#166534] focus:bg-white resize-none"
                        />
                      </div>

                      <p className="text-[11px] text-[#166534] font-semibold">
                        {calculatingFee
                          ? 'Calculando taxa de entrega para sua região...'
                          : `Taxa de entrega aplicada: ${
                              formatDeliveryFeeLabel(taxaEntrega)
                            } (${taxaLabel})`}
                      </p>
                    </section>

                    {/* 3. Forma de Pagamento (informativa) */}
                    <section className="space-y-2">
                      <h3 className="text-xs font-extrabold uppercase tracking-wider text-[#5C645E]">
                        3. Forma de Pagamento (na entrega)
                      </h3>
                      <div className="grid grid-cols-3 gap-2">
                        {(
                          [
                            { id: 'dinheiro', label: 'Dinheiro', icon: Banknote },
                            { id: 'cartao', label: 'Cartão', icon: CreditCard },
                            { id: 'pix', label: 'Pix', icon: QrCode },
                          ] as Array<{
                            id: InformativePayment;
                            label: string;
                            icon: React.ComponentType<{ className?: string }>;
                          }>
                        ).map((opt) => {
                          const Icon = opt.icon;
                          const active = formaPagamento === opt.id;
                          return (
                            <button
                              key={opt.id}
                              type="button"
                              onClick={() => setFormaPagamento(opt.id)}
                              className={`h-11 rounded-xl border text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer transition-all ${
                                active
                                  ? 'bg-[#166534] text-white border-[#166534] shadow-xs'
                                  : 'bg-[#FAF8F5] border-[#EAE5DC] text-[#1F2421] hover:border-[#166534]/40'
                              }`}
                            >
                              <Icon className="w-4 h-4 shrink-0" />
                              <span>{opt.label}</span>
                            </button>
                          );
                        })}
                      </div>

                      {formaPagamento === 'pix' && settings.chave_pix && (
                        <div className="p-3 rounded-xl bg-[#FAF8F5] border border-[#EAE5DC] flex items-center justify-between gap-2">
                          <div className="min-w-0">
                            <p className="text-[10px] font-bold uppercase tracking-wide text-[#5C645E]">
                              Chave Pix (opcional)
                            </p>
                            <p className="text-xs font-mono font-semibold text-[#1F2421] truncate">
                              {settings.chave_pix}
                            </p>
                          </div>
                          <button
                            type="button"
                            onClick={handleCopyPix}
                            className="h-8 px-2.5 rounded-lg bg-[#DCFCE7] text-[#166534] text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer shrink-0 hover:bg-[#166534] hover:text-white transition-colors"
                          >
                            <Copy className="w-3.5 h-3.5" />
                            <span>Copiar</span>
                          </button>
                        </div>
                      )}
                    </section>

                    {/* 6. Aviso honesto conforme modalidade */}
                    {isNationalMode && (isShippingIntegrationPending || isPaymentIntegrationPending) ? (
                      <StorefrontNationalNotice
                        mode="checkout"
                        storeName={empresa?.nome || settings.nome_loja}
                        provider={checkoutConfig.provedor}
                        whatsappHref={whatsappHref}
                        shippingPending={isShippingIntegrationPending}
                        paymentPending={isPaymentIntegrationPending}
                      />
                    ) : (
                      <div className="p-3.5 rounded-2xl bg-[#F4EEF8] border border-[#DFD2EA] flex items-start gap-2.5 text-xs text-[#3B184B]">
                        <Lock className="w-4 h-4 shrink-0 mt-0.5" />
                        <p className="leading-relaxed">
                          <strong>Sem pagamento antecipado!</strong> Você só paga na entrega (Dinheiro, Cartão ou Pix).
                        </p>
                      </div>
                    )}

                    {submitError && (
                      <SupabaseErrorAlert
                        error={submitError}
                        onDismiss={() => setSubmitError(null)}
                      />
                    )}

                    {/* 7. Resumo Final (Produtos + Taxa de Entrega + Total) */}
                    <section className="p-3.5 rounded-2xl bg-[#FAF8F5] border border-[#EAE5DC] space-y-2">
                      <div className="flex items-center justify-between gap-2 text-xs text-[#5C645E]">
                        <span className="font-semibold">Produtos</span>
                        <span className="font-mono font-bold text-[#1F2421]">
                          {formatBRL(subtotal)}
                        </span>
                      </div>
                      <div className="flex items-center justify-between gap-2 text-xs text-[#5C645E]">
                        <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                          <span className="font-semibold">Taxa de Entrega</span>
                          <span
                            className={`px-1.5 py-0.5 rounded-full text-[10px] font-bold ${
                              taxaOrigem === 'padrao'
                                ? 'bg-[#EAE5DC] text-[#5C645E]'
                                : 'bg-[#DCFCE7] text-[#166534]'
                            }`}
                          >
                            {calculatingFee
                              ? 'calculando...'
                              : taxaOrigem === 'bairro'
                                ? 'específica da região'
                                : taxaOrigem === 'cidade'
                                  ? 'taxa da cidade'
                                  : 'taxa padrão'}
                          </span>
                        </div>
                        <span className="font-mono font-bold text-[#1F2421] shrink-0">
                          {formatDeliveryFeeLabel(taxaEntrega)}
                        </span>
                      </div>
                      <div className="pt-2 border-t border-[#DFD8CC] flex items-center justify-between gap-2">
                        <span className="text-sm font-extrabold text-[#1F2421]">
                          Total
                        </span>
                        <span className="text-lg font-mono font-extrabold text-[#15803D]">
                          {formatBRL(totalComEntrega)}
                        </span>
                      </div>
                    </section>

                    {/* 8. Botão Enviar Pedido */}
                    <button
                      type="submit"
                      disabled={
                        submitting ||
                        selectedItems.length === 0 ||
                        isOtherCity ||
                        !cidade.trim()
                      }
                      className="w-full h-12 rounded-2xl bg-[#16A34A] hover:bg-[#15803D] disabled:opacity-50 disabled:cursor-not-allowed text-white text-sm font-extrabold inline-flex items-center justify-center gap-2 shadow-md transition-colors cursor-pointer"
                    >
                      <ShoppingBag className="w-4 h-4" />
                      <span>
                        {submitting
                          ? 'Enviando pedido...'
                          : isOtherCity
                            ? 'Entrega indisponível para esta cidade'
                            : !cidade.trim()
                              ? 'Selecione uma cidade atendida'
                              : `Enviar Pedido • ${formatBRL(totalComEntrega)}`}
                      </span>
                    </button>
                  </form>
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
        empresaId={empresaId}
        empresaSlug={empresaSlug}
        empresaNome={settings.nome_loja}
        telefone={
          trackingTokenParam
            ? ''
            : confirmation?.telefone ||
              recentOrderBanner?.phone ||
              identifiedPhone ||
              lookupPhoneInput
        }
        clienteNome={
          trackingTokenParam ? undefined : identifiedClient?.nome || nome || undefined
        }
        initialClient={trackingTokenParam ? null : identifiedClient}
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
          onAccountChange={(updated) => applyCustomerAccountToForm(updated)}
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
