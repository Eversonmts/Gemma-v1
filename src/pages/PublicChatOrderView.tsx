import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  BadgeCheck,
  CheckCheck,
  CheckCircle2,
  FlaskConical,
  Headset,
  MapPin,
  MessageCircle,
  Minus,
  MoreVertical,
  Package,
  Pencil,
  Phone,
  Plus,
  RefreshCw,
  Send,
  ShoppingBag,
  X,
} from 'lucide-react';
import {
  cleanPhoneDigits,
  formatBrazilianPhoneMask,
  formatBRL,
  formatNormalizedBrazilianPhone,
  normalizeBrazilianPhone,
} from '../lib/format';
import {
  ChatConversa,
  ChatMensagem,
  getOrCreatePublicSessionToken,
  loadOrCreatePublicConversation,
  normalizeChatConversa,
  normalizeChatMensagem,
  requestPublicHumanHandoff,
  sendPublicChatMessage,
  updatePublicConversationContact,
} from '../lib/liveChatApi';
import { supabasePublic } from '../lib/supabase';
import {
  callCriarPedidoChatPublico,
  CatalogoPublicoChatItem,
  ConfiguracaoAtendimentoIA,
  DEFAULT_CHAT_CONFIG,
  fetchPublicChatContext,
  fetchServerGeminiStatus,
  getServedCitiesFromTaxas,
  normalizeKitDisplayDescription,
  PublicChatCreatedOrderResult,
  resolveDeliveryFeeForBairro,
  sanitizeMediaUrl,
  SellerChatLinkItem,
  TaxaEntregaBairro,
} from '../lib/publicChatApi';
import {
  CustomerAddress,
  fetchClientByPhoneFromStoreRpc,
  fetchCustomerAccount,
  matchServedCityOption,
  mergeCustomerAddresses,
  normalizeCityComparisonKey,
  readCachedStoreSession,
  readScopedCustomerAddresses,
  resolveCustomerAddressKey,
} from '../lib/customerAccountApi';
import {
  CheckoutSavedAddress,
  formatCompactAddressSummary,
  isAddressComplete,
  readCheckoutAddressLocal,
  saveCheckoutAddressLocal,
} from '../lib/checkoutAddressStorage';
import { criarPedidoUnificado } from '../services/orderService';
import { getActiveEmpresaSlug } from '../lib/empresaTenant';
import { ensureOrderTrackingToken } from '../lib/orderTrackingLink';
import { applyStorePwaHead } from '../lib/pwaTenant';
import { parseConcatenatedAddress, saveStorefrontPhone } from '../lib/storefrontTracking';
import { PaymentMethod, Produto } from '../types/gema';
import { SupabaseErrorAlert, SupabaseErrorState } from '../components/SupabaseErrorAlert';

interface PublicChatOrderViewProps {
  empresaSlug?: string | null;
  atendimentoSlug?: string;
  isTestMode?: boolean;
  embedded?: boolean;
  quickOrderOnly?: boolean;
  onClosePreview?: () => void;
}

interface ChatMessage {
  id: string;
  role: 'assistant' | 'user' | 'human';
  text: string;
  timestamp: string;
}

interface ConfirmedOrderSummaryCard {
  pedido_id?: string | null;
  cliente_nome: string;
  cliente_telefone: string;
  endereco: string;
  bairro: string;
  entrega_horario?: string;
  produto_nome: string;
  quantidade: number;
  valor_produtos: number;
  taxa_entrega: number;
  valor_total: number;
  forma_pagamento: string;
}

type GuidedStep =
  | 'telefone'
  | 'nome'
  | 'produto'
  | 'cidade_rua_numero'
  | 'complemento'
  | 'bairro_pagamento'
  | 'revisao'
  | 'concluido';

function splitStreetAndNumber(raw: string): {
  street: string;
  number: string | null;
} {
  const input = String(raw || '');
  // Separa automaticamente quando houver vírgula seguida de número (ex.: "Rua das Flores, 208" ou "Av. Brasil, nº 1500")
  const commaMatch = /^(.+?)\s*,\s*(?:n[º°.]?\s*)?(\d{1,6})(?:\s*[-,].*)?$/i.exec(
    input.trim()
  );
  if (commaMatch && commaMatch[1].trim().length >= 3) {
    return {
      street: commaMatch[1].trim(),
      number: commaMatch[2].replace(/\D/g, ''),
    };
  }
  return { street: input, number: null };
}

const GUIDED_WELCOME_MESSAGE =
  'Olá! Para começar rapidinho, qual é o seu WhatsApp com DDD? Se você já pediu aqui, eu puxo seu endereço automaticamente.';

const PAYMENT_LABELS: Record<string, string> = {
  pix: 'Pix',
  dinheiro: 'Dinheiro',
  cartao: 'Cartão',
  nao_informado: 'Combinar na entrega',
};

const WHATSAPP_PATTERN_SVG = encodeURIComponent(
  `<svg xmlns="http://www.w3.org/2000/svg" width="80" height="80" viewBox="0 0 80 80" fill="none"><g stroke="#075E54" stroke-opacity="0.06" stroke-width="1.2"><circle cx="16" cy="16" r="6"/><path d="M56 12l6 6-6 6-6-6z"/><path d="M14 54c4-4 10-4 14 0"/><circle cx="60" cy="58" r="5"/><path d="M36 32h8v8h-8z" transform="rotate(15 40 36)"/></g></svg>`
);

function nowTimeLabel(isoDate?: string | null): string {
  const date = isoDate ? new Date(isoDate) : new Date();
  const safeDate = Number.isNaN(date.getTime()) ? new Date() : date;
  return new Intl.DateTimeFormat('pt-BR', {
    hour: '2-digit',
    minute: '2-digit',
  }).format(safeDate);
}

function mapLiveMessageToUi(msg: ChatMensagem): ChatMessage {
  return {
    id: msg.id,
    role:
      msg.remetente === 'cliente'
        ? 'user'
        : msg.remetente === 'humano'
        ? 'human'
        : 'assistant',
    text: msg.conteudo,
    timestamp: nowTimeLabel(msg.criado_em),
  };
}

function getInitials(name: string): string {
  const parts = String(name || '')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0) return 'AT';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

function normalizePaymentMethod(raw: unknown): PaymentMethod {
  const val = String(raw || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
  if (val.includes('pix')) return 'pix';
  if (val.includes('dinheiro') || val.includes('especie')) return 'dinheiro';
  if (val.includes('cart') || val.includes('cred') || val.includes('deb')) return 'cartao';
  return 'nao_informado';
}

function extractConfirmedOrderPayload(rawText: string): {
  cleanText: string;
  orderJson: Record<string, unknown> | null;
  wantsHuman: boolean;
} {
  const wantsHuman = /\[CHAMAR_HUMANO\]/i.test(rawText);
  const withoutHumanTag = rawText.replace(/\[CHAMAR_HUMANO\]/gi, '').trim();

  const regex = /<PEDIDO_CONFIRMADO>([\s\S]*?)<\/PEDIDO_CONFIRMADO>/i;
  const match = withoutHumanTag.match(regex);
  if (!match) {
    return { cleanText: withoutHumanTag, orderJson: null, wantsHuman };
  }

  const cleanText = withoutHumanTag
    .replace(regex, '')
    .replace(/```json\s*```/gi, '')
    .trim();

  let jsonCandidate = match[1].trim();
  jsonCandidate = jsonCandidate
    .replace(/^```(?:json)?/i, '')
    .replace(/```$/i, '')
    .trim();

  try {
    const parsed = JSON.parse(jsonCandidate);
    if (parsed && typeof parsed === 'object') {
      return {
        cleanText:
          cleanText ||
          'Perfeito! Recebi sua confirmação e já estou enviando seu pedido para separação.',
        orderJson: parsed as Record<string, unknown>,
        wantsHuman,
      };
    }
  } catch {
    const braceStart = jsonCandidate.indexOf('{');
    const braceEnd = jsonCandidate.lastIndexOf('}');
    if (braceStart >= 0 && braceEnd > braceStart) {
      try {
        const parsed = JSON.parse(jsonCandidate.slice(braceStart, braceEnd + 1));
        if (parsed && typeof parsed === 'object') {
          return {
            cleanText:
              cleanText ||
              'Perfeito! Recebi sua confirmação e já estou enviando seu pedido para separação.',
            orderJson: parsed as Record<string, unknown>,
            wantsHuman,
          };
        }
      } catch {
        // ignore invalid JSON
      }
    }
  }

  return { cleanText, orderJson: null, wantsHuman };
}

export const PublicChatOrderView: React.FC<PublicChatOrderViewProps> = ({
  empresaSlug = null,
  atendimentoSlug = 'loja',
  isTestMode = false,
  embedded = false,
  quickOrderOnly = false,
  onClosePreview,
}) => {
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<SupabaseErrorState | null>(null);
  const [submitError, setSubmitError] = useState<SupabaseErrorState | null>(null);

  const [config, setConfig] = useState<ConfiguracaoAtendimentoIA>(DEFAULT_CHAT_CONFIG);
  const [storeEmpresaId, setStoreEmpresaId] = useState<string | null>(null);
  const [sellerInfo, setSellerInfo] = useState<SellerChatLinkItem | null>(null);
  const [avatarError, setAvatarError] = useState(false);
  const [productImgErrors, setProductImgErrors] = useState<Record<string, boolean>>({});
  const [catalogo, setCatalogo] = useState<CatalogoPublicoChatItem[]>([]);
  const [allProducts, setAllProducts] = useState<Produto[]>([]);
  const [taxas, setTaxas] = useState<TaxaEntregaBairro[]>([]);
  const [engineMode, setEngineMode] = useState<'gemini' | 'guided'>('guided');

  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [conversa, setConversa] = useState<ChatConversa | null>(null);
  const [callingHuman, setCallingHuman] = useState(false);
  const [headerMenuOpen, setHeaderMenuOpen] = useState(false);
  const [inputText, setInputText] = useState('');
  const [sendingAi, setSendingAi] = useState(false);

  // Fluxo conversacional leve (telefone primeiro -> atalho para cliente recorrente)
  const [guidedStep, setGuidedStep] = useState<GuidedStep>('telefone');
  const [selectedProductId, setSelectedProductId] = useState<string>('');
  const [guidedQty, setGuidedQty] = useState<number>(1);
  const [guidedNome, setGuidedNome] = useState('');
  const [guidedRua, setGuidedRua] = useState('');
  const [guidedStreetSplitHint, setGuidedStreetSplitHint] = useState<string | null>(null);
  const [guidedNumero, setGuidedNumero] = useState('');
  const [guidedSemNumero, setGuidedSemNumero] = useState(false);
  const [guidedComplemento, setGuidedComplemento] = useState('');
  const [guidedBairro, setGuidedBairro] = useState('');
  const [guidedCidade, setGuidedCidade] = useState('');
  const [guidedOutraCidade, setGuidedOutraCidade] = useState(false);
  const [guidedOutroBairro, setGuidedOutroBairro] = useState(false);
  const [guidedTelefone, setGuidedTelefone] = useState('');
  const [guidedPagamento, setGuidedPagamento] = useState<'pix' | 'dinheiro' | 'cartao' | ''>('pix');
  const [guidedStepError, setGuidedStepError] = useState<string | null>(null);
  const [lookingUpClientPhone, setLookingUpClientPhone] = useState(false);
  const [matchedClientProfile, setMatchedClientProfile] =
    useState<CheckoutSavedAddress | null>(null);
  const lastPhoneLookupRef = useRef<string>('');
  const [reviewErrors, setReviewErrors] = useState<
    Array<{ key: string; label: string; step: GuidedStep; focusField: string }>
  >([]);
  const [pendingFocusField, setPendingFocusField] = useState<string | null>(null);
  const [savedSessionAddresses, setSavedSessionAddresses] = useState<CustomerAddress[]>([]);
  const [selectedSavedAddressId, setSelectedSavedAddressId] = useState<string>('');
  const [showEditMenu, setShowEditMenu] = useState(false);

  const [submittingOrder, setSubmittingOrder] = useState(false);
  const [confirmedOrder, setConfirmedOrder] =
    useState<ConfirmedOrderSummaryCard | null>(null);
  const [confirmedTrackingToken, setConfirmedTrackingToken] = useState<string | null>(null);

  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const activeStepCardRef = useRef<HTMLDivElement | null>(null);
  const bairroSectionRef = useRef<HTMLDivElement | null>(null);
  const paymentSectionRef = useRef<HTMLDivElement | null>(null);
  const nomeInputRef = useRef<HTMLInputElement | null>(null);
  const telefoneInputRef = useRef<HTMLInputElement | null>(null);
  const ruaInputRef = useRef<HTMLInputElement | null>(null);
  const numeroInputRef = useRef<HTMLInputElement | null>(null);
  const bairroInputRef = useRef<HTMLInputElement | null>(null);
  const conversaRef = useRef<ChatConversa | null>(null);
  const redirectTimerRef = useRef<number | null>(null);

  useEffect(() => {
    conversaRef.current = conversa;
  }, [conversa]);

  useEffect(() => {
    return () => {
      if (redirectTimerRef.current !== null) {
        window.clearTimeout(redirectTimerRef.current);
      }
    };
  }, []);

  const targetStoreSlug = useMemo(() => {
    const raw =
      (empresaSlug && empresaSlug.trim()) ||
      getActiveEmpresaSlug() ||
      '';
    return raw.toLowerCase().replace(/[^a-z0-9-]/g, '').replace(/^-+|-+$/g, '');
  }, [empresaSlug]);

  const buildStoreTrackerUrl = useCallback(
    (
      pedidoId: string,
      telefone?: string | null,
      trackingToken?: string | null
    ) => {
      if (!targetStoreSlug || !pedidoId) return null;
      const cleanToken = String(trackingToken || '').trim();
      if (cleanToken) {
        return `/loja/${encodeURIComponent(targetStoreSlug)}?tab=acompanhar&pedido=${encodeURIComponent(
          pedidoId
        )}&tk=${encodeURIComponent(cleanToken)}`;
      }
      const savedPhoneDigits = normalizeBrazilianPhone(telefone || '');
      return `/loja/${encodeURIComponent(targetStoreSlug)}?tab=acompanhar&pedido=${encodeURIComponent(
        pedidoId
      )}${savedPhoneDigits ? `&tel=${encodeURIComponent(savedPhoneDigits)}` : ''}`;
    },
    [targetStoreSlug]
  );

  const redirectToStoreTracker = useCallback(
    (
      pedidoId: string | null | undefined,
      telefone?: string | null,
      trackingToken?: string | null
    ) => {
      const savedPhoneDigits = normalizeBrazilianPhone(telefone || '');
      if (!trackingToken && savedPhoneDigits && (targetStoreSlug || storeEmpresaId)) {
        saveStorefrontPhone(targetStoreSlug || storeEmpresaId || '', savedPhoneDigits);
      }
      if (embedded || !pedidoId) return;
      const nextUrl = buildStoreTrackerUrl(pedidoId, savedPhoneDigits, trackingToken);
      if (!nextUrl) return;
      if (redirectTimerRef.current !== null) {
        window.clearTimeout(redirectTimerRef.current);
        redirectTimerRef.current = null;
      }
      window.location.replace(nextUrl);
    },
    [embedded, targetStoreSlug, storeEmpresaId, buildStoreTrackerUrl]
  );

  // Aplica manifest, título, ícone e cor da loja ativa também no Pedido Rápido
  useEffect(() => {
    if (embedded || typeof document === 'undefined') return;
    if (!targetStoreSlug && !storeEmpresaId && !config.nome_atendente) return;
    applyStorePwaHead({
      slug: targetStoreSlug || null,
      empresaId: storeEmpresaId,
      name: config.nome_atendente || 'Atendimento Online',
      logoUrl: config.foto_perfil_url,
      themeColor: '#075E54',
    });
  }, [
    embedded,
    targetStoreSlug,
    storeEmpresaId,
    config.nome_atendente,
    config.foto_perfil_url,
  ]);

  // Fuse mobile browser status/top bar color with WhatsApp #075E54 in public mode
  useEffect(() => {
    if (embedded || typeof document === 'undefined') return;

    const themeMeta = document.querySelector('meta[name="theme-color"]');
    const prevThemeColor = themeMeta?.getAttribute('content') || '#4B0BDB';
    let createdThemeMeta: HTMLMetaElement | null = null;

    if (themeMeta) {
      themeMeta.setAttribute('content', '#075E54');
    } else {
      createdThemeMeta = document.createElement('meta');
      createdThemeMeta.name = 'theme-color';
      createdThemeMeta.content = '#075E54';
      document.head.appendChild(createdThemeMeta);
    }

    const appleMeta = document.querySelector(
      'meta[name="apple-mobile-web-app-status-bar-style"]'
    );
    const prevAppleStatus = appleMeta?.getAttribute('content') || 'default';
    let createdAppleMeta: HTMLMetaElement | null = null;

    if (appleMeta) {
      appleMeta.setAttribute('content', 'black-translucent');
    } else {
      createdAppleMeta = document.createElement('meta');
      createdAppleMeta.name = 'apple-mobile-web-app-status-bar-style';
      createdAppleMeta.content = 'black-translucent';
      document.head.appendChild(createdAppleMeta);
    }

    return () => {
      if (themeMeta) {
        themeMeta.setAttribute('content', prevThemeColor);
      } else if (createdThemeMeta) {
        createdThemeMeta.remove();
      }

      if (appleMeta) {
        appleMeta.setAttribute('content', prevAppleStatus);
      } else if (createdAppleMeta) {
        createdAppleMeta.remove();
      }
    };
  }, [embedded]);

  const scrollToBottom = useCallback(() => {
    setTimeout(() => {
      messagesEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
    }, 60);
  }, []);

  useEffect(() => {
    if (engineMode === 'guided' && !confirmedOrder && activeStepCardRef.current) {
      const timer = window.setTimeout(() => {
        activeStepCardRef.current?.scrollIntoView({
          behavior: 'smooth',
          block: 'center',
        });
      }, 60);
      return () => window.clearTimeout(timer);
    }
    scrollToBottom();
  }, [
    engineMode,
    messages,
    guidedStep,
    showEditMenu,
    confirmedOrder,
    sendingAi,
    scrollToBottom,
  ]);

  const initConversation = useCallback(
    async (resetSession = false) => {
      setLoading(true);
      setLoadError(null);
      setSubmitError(null);
      setAvatarError(false);
      setProductImgErrors({});
      setHeaderMenuOpen(false);
      setConfirmedOrder(null);
      setConfirmedTrackingToken(null);
      setGuidedStep('telefone');
      setSelectedProductId('');
      setGuidedQty(1);
      setGuidedNome('');
      setGuidedRua('');
      setGuidedStreetSplitHint(null);
      setGuidedNumero('');
      setGuidedSemNumero(false);
      setGuidedComplemento('');
      setGuidedBairro('');
      setGuidedCidade('');
      setGuidedOutraCidade(false);
      setGuidedOutroBairro(false);
      setGuidedTelefone('');
      setGuidedPagamento('pix');
      setGuidedStepError(null);
      setMatchedClientProfile(null);
      setLookingUpClientPhone(false);
      lastPhoneLookupRef.current = '';
      setReviewErrors([]);
      setPendingFocusField(null);
      setShowEditMenu(false);

      // Carrega endereços salvos da sessão isolada desta loja (mantendo sessão e endereços salvos)
      let restoredName = '';
      let restoredPhone = '';
      if (targetStoreSlug) {
        const cachedSession = readCachedStoreSession(targetStoreSlug);
        if (cachedSession) {
          restoredName = String(cachedSession.nome || '').trim();
          restoredPhone = String(cachedSession.telefone || '').trim();
          const addrKey = resolveCustomerAddressKey(
            cachedSession.telefone,
            cachedSession.clienteId
          );
          const scoped = readScopedCustomerAddresses(targetStoreSlug, addrKey);
          const merged = mergeCustomerAddresses(
            cachedSession.endereco ? [cachedSession.endereco] : [],
            cachedSession.endereco || null,
            scoped
          );
          setSavedSessionAddresses(merged);
          if (merged.length > 0) {
            setSelectedSavedAddressId(merged[0].id);
          } else {
            setSelectedSavedAddressId('');
          }
        } else {
          setSavedSessionAddresses([]);
          setSelectedSavedAddressId('');
        }
      } else {
        setSavedSessionAddresses([]);
        setSelectedSavedAddressId('');
      }
      if (resetSession && restoredName) {
        setGuidedNome(restoredName);
      }
      if (resetSession && restoredPhone) {
        setGuidedTelefone(restoredPhone);
      }

      const res = await fetchPublicChatContext(empresaSlug, atendimentoSlug);
      if (!res.ok || !res.data) {
        setLoadError(
          res.error || { message: 'Não foi possível carregar o atendimento.', details: null }
        );
        setLoading(false);
        return;
      }

      const {
        empresaId: loadedEmpresaId,
        config: loadedConfig,
        catalogo: loadedCat,
        allProducts: loadedAllProducts,
        taxas: loadedTaxas,
        seller: loadedSeller,
      } = res.data;
      setStoreEmpresaId(loadedEmpresaId);
      setSellerInfo(loadedSeller);
      setConfig(loadedConfig);
      setCatalogo(loadedCat);
      setAllProducts(loadedAllProducts);
      setTaxas(loadedTaxas);

      // Sincroniza account.enderecos direto do banco via loja_cliente_obter_conta
      // quando o cliente já possui sessão conectada nesta loja.
      if (targetStoreSlug) {
        const currentSession = readCachedStoreSession(targetStoreSlug);
        if (currentSession) {
          void fetchCustomerAccount(targetStoreSlug).then((accRes) => {
            if (!accRes.ok || !accRes.data) return;
            const dbAddresses = Array.isArray(accRes.data.enderecos)
              ? accRes.data.enderecos
              : [];
            setSavedSessionAddresses(dbAddresses);
            const primary =
              dbAddresses.find((e) => e.principal) ?? dbAddresses[0] ?? null;
            if (primary) {
              const parsed = parseConcatenatedAddress({
                endereco: primary.endereco,
                numero: primary.numero,
                bairro: primary.bairro,
                cidade: primary.cidade,
                estado: primary.estado,
              });
              setSelectedSavedAddressId(primary.id);
              const loadedCities = getServedCitiesFromTaxas(loadedTaxas);
              const matchedCity = matchServedCityOption(parsed.cidade, loadedCities);
              setGuidedRua((prev) => (prev.trim() ? prev : parsed.endereco || ''));
              setGuidedNumero((prev) => {
                if (prev.trim()) return prev;
                return String(parsed.numero || '').replace(/\D/g, '');
              });
              if (String(parsed.numero || '').toUpperCase().includes('S/N')) {
                setGuidedSemNumero(true);
              }
              setGuidedComplemento((prev) =>
                prev.trim()
                  ? prev
                  : primary.complemento ||
                    primary.ponto_referencia ||
                    primary.observacoes ||
                    ''
              );
              setGuidedBairro((prev) => (prev.trim() ? prev : parsed.bairro || ''));
              setGuidedCidade((prev) =>
                prev.trim() ? prev : matchedCity || parsed.cidade || ''
              );
              if (matchedCity) {
                setGuidedOutraCidade(false);
              }
            }
            if (accRes.data.nome && (resetSession || !restoredName)) {
              setGuidedNome((prev) => (prev.trim() ? prev : accRes.data!.nome || ''));
            }
            if (accRes.data.telefone && (resetSession || !restoredPhone)) {
              setGuidedTelefone((prev) => (prev.trim() ? prev : accRes.data!.telefone || ''));
            }
          });
        }
      }

      let serverGeminiReady = false;
      if (!quickOrderOnly && loadedConfig.usar_ia_google) {
        serverGeminiReady = await fetchServerGeminiStatus();
      }

      const nextEngineMode: 'gemini' | 'guided' =
        quickOrderOnly || !serverGeminiReady ? 'guided' : 'gemini';
      setEngineMode(nextEngineMode);

      const initialWelcome =
        nextEngineMode === 'guided'
          ? GUIDED_WELCOME_MESSAGE
          : loadedConfig.mensagem_boas_vindas;

      if (quickOrderOnly) {
        // No modo /pedido (Pedido Rápido), nunca restaura conversa antiga de atendente/suporte
        setConversa(null);
        conversaRef.current = null;
        setMessages([
          {
            id: `welcome-${Date.now()}`,
            role: 'assistant',
            text: GUIDED_WELCOME_MESSAGE,
            timestamp: nowTimeLabel(),
          },
        ]);
        setLoading(false);
        return;
      }

      const sessaoToken = getOrCreatePublicSessionToken(
        atendimentoSlug || 'loja',
        resetSession,
        loadedEmpresaId || targetStoreSlug || undefined
      );

      const liveRes = await loadOrCreatePublicConversation({
        sessaoToken,
        atendimentoSlug: atendimentoSlug || 'loja',
        initialWelcomeText: initialWelcome,
      });

      if (liveRes.ok && liveRes.data) {
        setConversa(liveRes.data.conversa);
        conversaRef.current = liveRes.data.conversa;
        const uiMsgs = liveRes.data.mensagens.map(mapLiveMessageToUi);
        if (nextEngineMode === 'guided' && (resetSession || uiMsgs.length <= 1)) {
          setMessages([
            {
              id: uiMsgs[0]?.id || `welcome-${Date.now()}`,
              role: 'assistant',
              text: GUIDED_WELCOME_MESSAGE,
              timestamp: uiMsgs[0]?.timestamp || nowTimeLabel(),
            },
          ]);
        } else {
          setMessages(
            uiMsgs.length > 0
              ? uiMsgs
              : [
                  {
                    id: `welcome-${Date.now()}`,
                    role: 'assistant',
                    text: initialWelcome,
                    timestamp: nowTimeLabel(),
                  },
                ]
          );
        }
      } else {
        setConversa(null);
        conversaRef.current = null;
        setMessages([
          {
            id: `welcome-${Date.now()}`,
            role: 'assistant',
            text: initialWelcome,
            timestamp: nowTimeLabel(),
          },
        ]);
      }

      setLoading(false);
    },
    [atendimentoSlug, empresaSlug, quickOrderOnly]
  );

  useEffect(() => {
    void initConversation(false);
  }, [initConversation]);

  // Realtime subscription to chat_mensagens and chat_conversas for this public session
  useEffect(() => {
    const conversaId = conversa?.id;
    if (!conversaId) return;

    const channel = supabasePublic
      .channel(`chat-${conversaId}`)
      .on(
        'postgres_changes',
        {
          event: 'INSERT',
          schema: 'public',
          table: 'chat_mensagens',
          filter: `conversa_id=eq.${conversaId}`,
        },
        (payload) => {
          const incoming = normalizeChatMensagem(
            (payload.new || {}) as Record<string, any>
          );
          if (!incoming.id) return;
          const mapped = mapLiveMessageToUi(incoming);

          setMessages((prev) => {
            if (prev.some((m) => m.id === mapped.id)) {
              return prev;
            }
            const tempIdx = prev.findIndex(
              (m) =>
                m.id.startsWith('temp-') &&
                m.role === mapped.role &&
                m.text.trim() === mapped.text.trim()
            );
            if (tempIdx >= 0) {
              const next = [...prev];
              next[tempIdx] = mapped;
              return next;
            }
            return [...prev, mapped];
          });
        }
      )
      .on(
        'postgres_changes',
        {
          event: 'UPDATE',
          schema: 'public',
          table: 'chat_conversas',
          filter: `id=eq.${conversaId}`,
        },
        (payload) => {
          const updated = normalizeChatConversa(
            (payload.new || {}) as Record<string, any>
          );
          if (!updated.id) return;
          setConversa(updated);
          conversaRef.current = updated;
        }
      )
      .subscribe();

    return () => {
      void supabasePublic.removeChannel(channel);
    };
  }, [conversa?.id]);

  const appendAndPersistMessage = useCallback(
    async (
      role: 'assistant' | 'user',
      text: string,
      options?: {
        clienteNome?: string | null;
        clienteTelefone?: string | null;
        incrementUnreadAdmin?: boolean;
      }
    ) => {
      const tempId = `temp-${role}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      const uiMsg: ChatMessage = {
        id: tempId,
        role,
        text,
        timestamp: nowTimeLabel(),
      };
      setMessages((prev) => [...prev, uiMsg]);

      const activeConversaId = conversaRef.current?.id;
      if (!activeConversaId) return;

      const persisted = await sendPublicChatMessage({
        conversaId: activeConversaId,
        remetente: role === 'user' ? 'cliente' : 'ia',
        conteudo: text,
        clienteNome: options?.clienteNome,
        clienteTelefone: options?.clienteTelefone,
        incrementUnreadAdmin: options?.incrementUnreadAdmin,
      });

      if (persisted.ok && persisted.data) {
        const realMsg = mapLiveMessageToUi(persisted.data);
        setMessages((prev) => {
          const hasReal = prev.some((m) => m.id === realMsg.id);
          if (hasReal) {
            return prev.filter((m) => m.id !== tempId);
          }
          return prev.map((m) => (m.id === tempId ? realMsg : m));
        });
      }
    },
    []
  );

  const appendMessage = useCallback(
    (role: 'assistant' | 'user', text: string) => {
      void appendAndPersistMessage(role, text);
    },
    [appendAndPersistMessage]
  );

  const selectedProduct = useMemo(
    () => catalogo.find((p) => p.id === selectedProductId) || null,
    [catalogo, selectedProductId]
  );

  const guidedDeliveryFee = useMemo(
    () =>
      resolveDeliveryFeeForBairro(
        guidedBairro,
        taxas,
        config.taxa_entrega_padrao_fallback
      ),
    [guidedBairro, taxas, config.taxa_entrega_padrao_fallback]
  );

  const finalizeOrderViaRpc = useCallback(
    async (params: {
      cliente_nome: string;
      cliente_telefone: string;
      endereco: string;
      bairro: string;
      entrega_horario?: string;
      produto_id: string;
      quantidade: number;
      taxa_entrega: number;
      forma_pagamento: PaymentMethod;
    }) => {
      setSubmittingOrder(true);
      setSubmitError(null);

      const prod =
        catalogo.find((p) => p.id === params.produto_id) ||
        catalogo.find((p) => p.estoque_disponivel > 0) ||
        catalogo[0];

      const effectiveProductId = prod?.id || params.produto_id;
      const qty = Math.max(1, Math.round(Number(params.quantidade) || 1));
      const unitPrice = Number(prod?.preco_venda) || 0;
      const valorProdutos = Number((unitPrice * qty).toFixed(2));
      const taxaEntrega = Math.max(
        0,
        Number(Number(params.taxa_entrega ?? config.taxa_entrega_padrao_fallback).toFixed(2))
      );

      const addressWithSchedule = params.entrega_horario
        ? `${params.endereco} (${params.entrega_horario})`
        : params.endereco;

      const rpcRes = await callCriarPedidoChatPublico({
        empresa_id: storeEmpresaId,
        empresa_slug: empresaSlug,
        atendimento_slug: atendimentoSlug || 'loja',
        cliente_nome: params.cliente_nome,
        cliente_telefone: params.cliente_telefone,
        endereco: addressWithSchedule,
        bairro: params.bairro,
        produto_id: effectiveProductId,
        quantidade: qty,
        taxa_entrega: taxaEntrega,
        forma_pagamento: params.forma_pagamento || 'nao_informado',
      });

      setSubmittingOrder(false);

      if (!rpcRes.ok) {
        setSubmitError(
          rpcRes.error || {
            message: 'Erro ao finalizar pedido no sistema.',
            details: null,
          }
        );
        return false;
      }

      const created: PublicChatCreatedOrderResult = rpcRes.data || {};
      let createdToken = created.tracking_token || null;
      if (!createdToken && created.pedido_id && storeEmpresaId) {
        const tokenRes = await ensureOrderTrackingToken(
          {
            id: created.pedido_id,
            empresa_id: storeEmpresaId,
            codigo_curto: null,
            tracking_token: null,
          },
          targetStoreSlug || undefined
        );
        if (tokenRes.ok && tokenRes.trackingToken) {
          createdToken = tokenRes.trackingToken;
        }
      }

      const finalProdutos =
        created.valor_produtos !== undefined ? created.valor_produtos : valorProdutos;
      const finalTaxa =
        created.taxa_entrega !== undefined ? created.taxa_entrega : taxaEntrega;
      const finalTotal =
        created.valor_total !== undefined
          ? created.valor_total
          : Number((finalProdutos + finalTaxa).toFixed(2));

      setConfirmedTrackingToken(createdToken);
      setConfirmedOrder({
        pedido_id: created.pedido_id || null,
        cliente_nome: params.cliente_nome,
        cliente_telefone: params.cliente_telefone,
        endereco: params.endereco,
        bairro: params.bairro,
        entrega_horario: params.entrega_horario,
        produto_nome: prod?.nome || 'Produto selecionado',
        quantidade: qty,
        valor_produtos: finalProdutos,
        taxa_entrega: finalTaxa,
        valor_total: finalTotal,
        forma_pagamento: params.forma_pagamento || 'nao_informado',
      });
      if (conversaRef.current?.id) {
        void updatePublicConversationContact({
          conversaId: conversaRef.current.id,
          clienteNome: params.cliente_nome,
          clienteTelefone: params.cliente_telefone,
        });
      }
      setGuidedStep('concluido');
      if (created.pedido_id) {
        redirectToStoreTracker(created.pedido_id, params.cliente_telefone, createdToken);
      }
      return true;
    },
    [
      storeEmpresaId,
      atendimentoSlug,
      empresaSlug,
      catalogo,
      config.taxa_entrega_padrao_fallback,
      redirectToStoreTracker,
    ]
  );

  const buildSystemInstruction = useCallback(() => {
    const catalogJson = JSON.stringify(
      catalogo.map((p) => ({
        id: p.id,
        nome: p.variacao ? `${p.nome} (${p.variacao})` : p.nome,
        preco_venda: p.preco_venda,
        disponivel: p.estoque_disponivel > 0,
      }))
    );

    const taxasJson = JSON.stringify(
      taxas.map((t) => ({
        bairro_ou_regiao: t.bairro_ou_regiao,
        valor_taxa: t.valor_taxa,
      }))
    );

    return `${config.prompt_instrucoes_vendas}

CONTEXTO DA CONVERSA:
- Seu nome de atendimento é "${config.nome_atendente}".
- Você já enviou a saudação inicial ao cliente: "${config.mensagem_boas_vindas}". Continue a conversa diretamente respondendo ao cliente sem repetir a saudação inicial.
- Quando o cliente escolher um kit ou produto, confirme rapidamente se deseja 1 unidade ou mais, e em seguida colete Nome completo, WhatsApp, Endereço/Bairro, Dia/Horário de entrega e Forma de pagamento.
- Nunca revele quantidades numéricas de estoque para o cliente; informe apenas se o produto está disponível ou indisponível.
- Responda sempre em português do Brasil, de forma clara, educada, amigável e concisa (estilo WhatsApp no celular).

TRANSBORDO PARA ATENDENTE HUMANO:
Se o cliente fizer alguma dúvida específica fora do catálogo ou da tabela de bairros (ex.: condição especial, personalização, problema com pedido ou dúvida técnica fora das informações fornecidas) OU pedir para falar com um atendente/pessoa humana, responda cordialmente avisando que você já chamou um atendente da equipe para assumir a conversa agora mesmo e inclua exatamente a tag [CHAMAR_HUMANO] ao final da sua resposta.

CATÁLOGO ATUALIZADO EM JSON (use apenas estes produtos, IDs e preços):
${catalogJson}

TABELA DE TAXAS DE ENTREGA POR BAIRRO (JSON):
${taxasJson}
Taxa de entrega padrão (fallback caso o bairro não esteja na lista acima): R$ ${Number(
      config.taxa_entrega_padrao_fallback || 0
    ).toFixed(2)}

INSTRUÇÃO TÉCNICA OBRIGATÓRIA DE FECHAMENTO:
Quando o cliente confirmar explicitamente o fechamento do pedido (após revisar itens, endereço, frete e pagamento), inclua ao final da sua resposta o bloco exato entre tags <PEDIDO_CONFIRMADO>...</PEDIDO_CONFIRMADO> contendo JSON válido: {"cliente_nome": "...", "cliente_telefone": "...", "endereco": "...", "bairro": "...", "produto_id": "UUID_DO_PRODUTO", "quantidade": 1, "taxa_entrega": 10.00, "forma_pagamento": "pix|dinheiro|cartao|nao_informado"}.`;
  }, [catalogo, config, taxas]);

  const switchToGuidedSilently = useCallback(() => {
    setEngineMode('guided');
    if (guidedTelefone.trim() && normalizeBrazilianPhone(guidedTelefone).length >= 10) {
      setGuidedStep('produto');
      appendMessage(
        'assistant',
        `Escolha o kit ou produto desejado abaixo:`
      );
    } else {
      setGuidedStep('telefone');
      appendMessage('assistant', GUIDED_WELCOME_MESSAGE);
    }
  }, [appendMessage, guidedTelefone]);

  const triggerHumanHandoff = useCallback(
    async (reasonMessage?: string) => {
      const current = conversaRef.current;
      if (
        !current?.id ||
        current.status === 'aguardando_humano' ||
        current.status === 'humano_ativo' ||
        current.modo_humano
      ) {
        return;
      }

      const handoffRes = await requestPublicHumanHandoff({
        conversaId: current.id,
        ultimaMensagem: reasonMessage,
      });

      if (handoffRes.ok && handoffRes.data) {
        setConversa(handoffRes.data);
        conversaRef.current = handoffRes.data;
      } else {
        const optimistic: ChatConversa = {
          ...current,
          status: 'aguardando_humano',
          nao_lidas_admin: (current.nao_lidas_admin || 0) + 1,
        };
        setConversa(optimistic);
        conversaRef.current = optimistic;
      }
    },
    []
  );

  const handleRequestHumanClick = useCallback(async () => {
    if (callingHuman) return;
    setHeaderMenuOpen(false);
    const current = conversaRef.current;
    if (
      current?.modo_humano ||
      current?.status === 'aguardando_humano' ||
      current?.status === 'humano_ativo'
    ) {
      return;
    }

    setCallingHuman(true);
    await appendAndPersistMessage('user', 'Gostaria de falar com um atendente.');
    const confirmText =
      'Perfeito! Já chamei um atendente da nossa equipe para assumir o atendimento por aqui. Pode escrever sua mensagem abaixo que já vamos te responder! 😊';
    await appendAndPersistMessage('assistant', confirmText);
    await triggerHumanHandoff(confirmText);
    setCallingHuman(false);
  }, [appendAndPersistMessage, callingHuman, triggerHumanHandoff]);

  const handleSendUserMessage = async (e: React.FormEvent) => {
    e.preventDefault();
    const text = inputText.trim();
    if (!text || sendingAi || submittingOrder || confirmedOrder) return;

    setInputText('');
    setSubmitError(null);

    const activeConv = conversaRef.current;
    const isHumanPaused = Boolean(
      activeConv &&
        (activeConv.modo_humano ||
          activeConv.status === 'aguardando_humano' ||
          activeConv.status === 'humano_ativo')
    );

    const nextUserMsg: ChatMessage = {
      id: `temp-user-${Date.now()}`,
      role: 'user',
      text,
      timestamp: nowTimeLabel(),
    };

    const nextHistory = [...messages, nextUserMsg];

    await appendAndPersistMessage('user', text, {
      incrementUnreadAdmin: isHumanPaused,
    });

    // While human attendant mode or waiting for human is active, AI must NOT auto-reply
    if (isHumanPaused) {
      return;
    }

    if (engineMode !== 'gemini') {
      await appendAndPersistMessage(
        'assistant',
        'Use as opções abaixo para concluir seu pedido rapidinho! 😊'
      );
      return;
    }

    const firstUserIdx = nextHistory.findIndex((m) => m.role === 'user');
    const conversationalSlice =
      firstUserIdx >= 0 ? nextHistory.slice(firstUserIdx) : [nextUserMsg];
    const payloadMessages = conversationalSlice.map((m) => ({
      role: m.role === 'user' ? 'user' : 'model',
      text: m.text,
    }));

    setSendingAi(true);
    try {
      const response = await fetch('/api/gemini/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          systemInstruction: buildSystemInstruction(),
          messages: payloadMessages,
        }),
      });

      if (!response.ok) {
        setSendingAi(false);
        switchToGuidedSilently();
        return;
      }

      const json = await response.json();
      const rawReply: string = String(json?.reply || '').trim();

      if (!rawReply) {
        setSendingAi(false);
        switchToGuidedSilently();
        return;
      }

      const { cleanText, orderJson, wantsHuman } =
        extractConfirmedOrderPayload(rawReply);

      const finalAssistantText =
        cleanText ||
        (wantsHuman
          ? 'Já estou chamando um atendente da nossa equipe para continuar o atendimento com você por aqui!'
          : '');

      if (finalAssistantText) {
        await appendAndPersistMessage('assistant', finalAssistantText);
      }
      setSendingAi(false);

      if (wantsHuman) {
        await triggerHumanHandoff(finalAssistantText);
      }

      if (orderJson) {
        const rawProdId = String(orderJson.produto_id || '').trim();
        const matchedProd =
          catalogo.find((p) => p.id === rawProdId) ||
          catalogo.find((p) =>
            p.nome
              .toLowerCase()
              .includes(String(orderJson.produto_nome || '').toLowerCase())
          ) ||
          catalogo[0];

        const bairroStr = String(orderJson.bairro || '').trim() || 'Não informado';
        const parsedTaxa = Number(orderJson.taxa_entrega);
        const effectiveTaxa =
          Number.isFinite(parsedTaxa) && parsedTaxa >= 0
            ? parsedTaxa
            : resolveDeliveryFeeForBairro(
                bairroStr,
                taxas,
                config.taxa_entrega_padrao_fallback
              );

        await finalizeOrderViaRpc({
          cliente_nome: String(orderJson.cliente_nome || '').trim() || 'Cliente Chat',
          cliente_telefone:
            String(orderJson.cliente_telefone || '').trim() || 'Não informado',
          endereco: String(orderJson.endereco || '').trim() || 'A confirmar',
          bairro: bairroStr,
          produto_id: matchedProd?.id || rawProdId,
          quantidade: Math.max(1, Math.round(Number(orderJson.quantidade) || 1)),
          taxa_entrega: effectiveTaxa,
          forma_pagamento: normalizePaymentMethod(orderJson.forma_pagamento),
        });
      }
    } catch {
      setSendingAi(false);
      switchToGuidedSilently();
    }
  };

  const lookupReturningClientByPhone = useCallback(
    async (rawPhone: string): Promise<CheckoutSavedAddress | null> => {
      const normalized = normalizeBrazilianPhone(rawPhone);
      if (normalized.length < 10) return null;

      // 1) Busca real no banco da loja ativa (isolado por empresa_slug + telefone)
      if (targetStoreSlug) {
        const remote = await fetchClientByPhoneFromStoreRpc(targetStoreSlug, normalized);
        if (remote) {
          const loadedCities = getServedCitiesFromTaxas(taxas);
          const matchedCity = matchServedCityOption(remote.cidade, loadedCities);
          const unified: CheckoutSavedAddress = {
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
          if (storeEmpresaId && isAddressComplete(unified)) {
            saveCheckoutAddressLocal({ empresaId: storeEmpresaId, address: unified });
          }
          return unified;
        }
      }

      // 2) Endereço salvo localmente estritamente para ESTE telefone nesta empresa
      if (storeEmpresaId) {
        const localMatch = readCheckoutAddressLocal({
          empresaId: storeEmpresaId,
          telefone: normalized,
          strictByPhone: true,
        });
        if (localMatch) return localMatch;
      }

      // 3) Sessão em cache apenas se o telefone bater exatamente
      if (targetStoreSlug) {
        const cached = readCachedStoreSession(targetStoreSlug);
        if (
          cached &&
          normalizeBrazilianPhone(cached.telefone || '') === normalized &&
          cached.endereco
        ) {
          const parsed = parseConcatenatedAddress({
            endereco: cached.endereco.endereco,
            numero: cached.endereco.numero,
            bairro: cached.endereco.bairro,
            cidade: cached.endereco.cidade,
            estado: cached.endereco.estado,
          });
          const rawNum = String(parsed.numero || cached.endereco.numero || '').trim();
          const isSN = /^s\/?n\.?$/i.test(rawNum) || /^sem\s*n[uú]mero$/i.test(rawNum);
          const loadedCities = getServedCitiesFromTaxas(taxas);
          const matchedCity = matchServedCityOption(parsed.cidade, loadedCities);
          return {
            nome: String(cached.nome || '').trim(),
            telefone: normalized,
            cidade: matchedCity || parsed.cidade || '',
            rua: parsed.endereco || '',
            numero: isSN ? '' : rawNum,
            sem_numero: isSN,
            complemento: String(cached.endereco.complemento || '').trim(),
            bairro: parsed.bairro || '',
            referencia: String(cached.endereco.ponto_referencia || '').trim(),
            estado: parsed.estado || undefined,
            observacoes: cached.endereco.observacoes || undefined,
            atualizado_em: new Date().toISOString(),
          };
        }
      }

      return null;
    },
    [targetStoreSlug, storeEmpresaId, taxas]
  );

  const applyUnifiedClientObject = useCallback(
    (profile: CheckoutSavedAddress) => {
      const normalized = normalizeBrazilianPhone(profile.telefone);
      const formatted = formatBrazilianPhoneMask(normalized);
      setMatchedClientProfile({ ...profile, telefone: normalized });
      setGuidedTelefone(formatted);
      setGuidedNome(profile.nome || '');
      setGuidedRua(profile.rua || '');
      setGuidedSemNumero(Boolean(profile.sem_numero));
      setGuidedNumero(profile.sem_numero ? '' : String(profile.numero || '').replace(/\D/g, ''));
      setGuidedComplemento(profile.complemento || profile.referencia || '');
      setGuidedBairro(profile.bairro || '');
      setGuidedCidade(profile.cidade || '');
      setGuidedOutraCidade(false);
      setGuidedOutroBairro(false);
      setGuidedPagamento((prev) => prev || 'pix');
      setGuidedStepError(null);
    },
    []
  );

  const resetClientProfileExceptPhone = useCallback((phoneMasked: string) => {
    setMatchedClientProfile(null);
    setGuidedTelefone(phoneMasked);
    setGuidedNome('');
    setGuidedRua('');
    setGuidedNumero('');
    setGuidedSemNumero(false);
    setGuidedComplemento('');
    setGuidedBairro('');
    setGuidedCidade('');
    setGuidedOutraCidade(false);
    setGuidedOutroBairro(false);
    setGuidedStreetSplitHint(null);
    setGuidedStepError(null);
  }, []);

  const executePhoneRecognition = useCallback(
    async (rawPhone: string): Promise<boolean> => {
      const normalized = normalizeBrazilianPhone(rawPhone);
      if (normalized.length < 10) return false;
      if (lastPhoneLookupRef.current === normalized) return false;
      lastPhoneLookupRef.current = normalized;
      setLookingUpClientPhone(true);
      try {
        const found = await lookupReturningClientByPhone(normalized);
        if (found && isAddressComplete(found)) {
          applyUnifiedClientObject(found);
          const firstName = found.nome.trim().split(/\s+/)[0] || found.nome.trim();
          const addrSummary = formatCompactAddressSummary(found);
          const formatted = formatBrazilianPhoneMask(normalized);
          void appendAndPersistMessage('user', formatted, {
            clienteNome: found.nome,
            clienteTelefone: normalized,
          });
          appendMessage(
            'assistant',
            `Olá, ${firstName}, que bom ter você por aqui! Já tenho seu endereço salvo (${addrSummary}).`
          );
          setGuidedStep('produto');
          return true;
        }
        // Não encontrado ou endereço incompleto: garante que não mistura dados antigos
        const formatted = formatBrazilianPhoneMask(normalized);
        if (found && found.nome) {
          setMatchedClientProfile(null);
          setGuidedTelefone(formatted);
          setGuidedNome(found.nome);
          if (found.rua) setGuidedRua(found.rua);
          if (found.sem_numero) {
            setGuidedSemNumero(true);
            setGuidedNumero('');
          } else if (found.numero) {
            setGuidedSemNumero(false);
            setGuidedNumero(found.numero);
          }
          if (found.complemento) setGuidedComplemento(found.complemento);
          if (found.bairro) setGuidedBairro(found.bairro);
          if (found.cidade) setGuidedCidade(found.cidade);
        } else {
          resetClientProfileExceptPhone(formatted);
        }
        return false;
      } finally {
        setLookingUpClientPhone(false);
      }
    },
    [
      lookupReturningClientByPhone,
      applyUnifiedClientObject,
      resetClientProfileExceptPhone,
      appendAndPersistMessage,
      appendMessage,
    ]
  );

  // Turno 1: WhatsApp com DDD (se já existir no banco/histórico -> pula para Produto + Confirmação Final)
  const handleGuidedConfirmTelefone = async (e: React.FormEvent) => {
    e.preventDefault();
    const normalized = normalizeBrazilianPhone(guidedTelefone);
    if (normalized.length < 10) {
      setGuidedStepError('Informe um WhatsApp válido com DDD (10 ou 11 dígitos).');
      return;
    }
    const formatted = formatBrazilianPhoneMask(normalized);
    setGuidedTelefone(formatted);
    setGuidedStepError(null);

    // Se já reconhecemos este exato telefone com endereço completo, pula direto para produto
    if (
      matchedClientProfile &&
      normalizeBrazilianPhone(matchedClientProfile.telefone) === normalized &&
      isAddressComplete(matchedClientProfile)
    ) {
      setGuidedStep('produto');
      return;
    }

    const skipped = await executePhoneRecognition(normalized);
    if (skipped) return;

    void appendAndPersistMessage('user', formatted, {
      clienteTelefone: normalized,
    });
    if (guidedNome.trim()) {
      appendMessage('assistant', `Escolha o kit ou produto que você deseja pedir:`);
      setGuidedStep('produto');
      return;
    }
    appendMessage('assistant', 'Não encontrei esse número ainda. Qual é o seu nome?');
    setGuidedStep('nome');
  };

  // Turno 2: Nome (só se não encontrado) -> Turno 3: Produto
  const handleGuidedConfirmNome = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = guidedNome.trim();
    if (!cleanName) {
      setGuidedStepError('Digite seu nome para continuar.');
      return;
    }
    setGuidedNome(cleanName);
    setGuidedStepError(null);
    const firstName = cleanName.split(/\s+/)[0];
    void appendAndPersistMessage('user', cleanName, {
      clienteNome: cleanName,
      clienteTelefone: normalizeBrazilianPhone(guidedTelefone) || null,
    });
    appendMessage('assistant', `Prazer, ${firstName}! Escolha o kit ou produto abaixo:`);
    setGuidedStep('produto');
  };

  // Turno 3: Produto/Kit -> se cliente recorrente com endereço salvo, vai DIRETO para Resumo Final!
  const handleGuidedSelectProduct = (prod: CatalogoPublicoChatItem) => {
    setSelectedProductId(prod.id);
    if (selectedProductId !== prod.id) {
      setGuidedQty(1);
    }
    setGuidedStepError(null);
    const currentNormalized = normalizeBrazilianPhone(guidedTelefone);
    const hasCompleteSaved =
      Boolean(
        matchedClientProfile &&
          normalizeBrazilianPhone(matchedClientProfile.telefone) === currentNormalized &&
          isAddressComplete(matchedClientProfile)
      ) ||
      Boolean(
        guidedNome.trim() &&
          currentNormalized.length >= 10 &&
          guidedCidade.trim() &&
          guidedRua.trim() &&
          (guidedSemNumero || guidedNumero.replace(/\D/g, '')) &&
          guidedBairro.trim()
      );

    appendMessage('user', `${selectedProductId === prod.id ? guidedQty : 1}x ${prod.nome}`);
    if (hasCompleteSaved) {
      setGuidedPagamento((prev) => prev || 'pix');
      setShowEditMenu(false);
      setReviewErrors([]);
      setGuidedStep('revisao');
      return;
    }
    appendMessage('assistant', 'Escolha a cidade e informe sua rua e número:');
    setGuidedStep('cidade_rua_numero');
  };

  // Helper de separação automática quando o usuário digita "Rua X, 123"
  const handleGuidedRuaChange = (rawVal: string) => {
    const parsed = splitStreetAndNumber(rawVal);
    if (parsed.number) {
      setGuidedRua(parsed.street);
      setGuidedNumero(parsed.number);
      setGuidedSemNumero(false);
      setGuidedStreetSplitHint(`Número ${parsed.number} preenchido ao lado.`);
      return;
    }
    setGuidedRua(rawVal);
    if (guidedStreetSplitHint && !rawVal.includes(',')) {
      setGuidedStreetSplitHint(null);
    }
  };

  // Turno 4: Cidade + Rua e Número na mesma linha -> Turno 5: Complemento
  const handleGuidedConfirmCityStreetNumber = (e: React.FormEvent) => {
    e.preventDefault();
    setGuidedStepError(null);
    if (guidedOutraCidade) {
      setGuidedStepError('Entrega automática indisponível para esta cidade.');
      return;
    }
    if (!guidedCidade.trim()) {
      setGuidedStepError('Toque na sua cidade para continuar.');
      return;
    }
    const parsed = splitStreetAndNumber(guidedRua);
    const cleanRua = parsed.street.trim();
    const numDigits = parsed.number || guidedNumero.replace(/\D/g, '');
    if (!cleanRua) {
      setGuidedStepError('Informe o nome da rua ou avenida.');
      ruaInputRef.current?.focus();
      return;
    }
    if (!guidedSemNumero && !numDigits) {
      setGuidedStepError('Informe o número do endereço ou marque "S/N".');
      numeroInputRef.current?.focus();
      return;
    }
    setGuidedRua(cleanRua);
    setGuidedNumero(guidedSemNumero ? '' : numDigits);
    appendMessage(
      'user',
      `${cleanRua}, ${guidedSemNumero ? 'S/N' : numDigits} · ${guidedCidade.trim()}`
    );
    appendMessage('assistant', 'Algum complemento ou ponto de referência?');
    setGuidedStep('complemento');
  };

  const handleGuidedSwitchAddress = () => {
    const keepTel = formatBrazilianPhoneMask(normalizeBrazilianPhone(guidedTelefone));
    lastPhoneLookupRef.current = normalizeBrazilianPhone(guidedTelefone);
    setMatchedClientProfile(null);
    setGuidedTelefone(keepTel);
    setGuidedRua('');
    setGuidedNumero('');
    setGuidedSemNumero(false);
    setGuidedComplemento('');
    setGuidedBairro('');
    setGuidedCidade('');
    setGuidedOutraCidade(false);
    setGuidedOutroBairro(false);
    setGuidedStreetSplitHint(null);
    setShowEditMenu(false);
    setGuidedStepError(null);
    setGuidedStep('cidade_rua_numero');
  };

  const servedCities = useMemo(() => getServedCitiesFromTaxas(taxas), [taxas]);

  const taxasForSelectedCity = useMemo(() => {
    const cleanCity = guidedCidade
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .trim();
    if (!cleanCity) return taxas;
    return taxas.filter((t) => {
      const tCity = String(t.cidade || '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .trim();
      return tCity === cleanCity;
    });
  }, [guidedCidade, taxas]);

  // Efeito para focar e rolar automaticamente ao campo faltante quando redirecionado pela Revisão
  useEffect(() => {
    if (!pendingFocusField) return;
    const field = pendingFocusField;
    const timer = window.setTimeout(() => {
      if (field === 'nome') {
        nomeInputRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
        nomeInputRef.current?.focus();
      } else if (field === 'telefone') {
        telefoneInputRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
        telefoneInputRef.current?.focus();
      } else if (field === 'rua') {
        ruaInputRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
        ruaInputRef.current?.focus();
      } else if (field === 'numero') {
        numeroInputRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
        numeroInputRef.current?.focus();
      } else if (field === 'bairro') {
        if (bairroInputRef.current) {
          bairroInputRef.current.scrollIntoView({ behavior: 'smooth', block: 'center' });
          bairroInputRef.current.focus();
        } else {
          bairroSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }
      } else if (field === 'pagamento') {
        paymentSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      } else if (field === 'cidade') {
        activeStepCardRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
      setPendingFocusField(null);
    }, 120);
    return () => window.clearTimeout(timer);
  }, [guidedStep, pendingFocusField]);

  const jumpToValidationIssue = (step: GuidedStep, focusField: string, message?: string) => {
    setGuidedStepError(message || null);
    setGuidedStep(step);
    setPendingFocusField(focusField);
  };

  const applySavedAddressToGuided = (target: CustomerAddress | 'temp') => {
    if (target === 'temp') {
      setSelectedSavedAddressId('__temp__');
      setGuidedRua('');
      setGuidedNumero('');
      setGuidedSemNumero(false);
      setGuidedComplemento('');
      setGuidedBairro('');
      setGuidedCidade('');
      setGuidedOutraCidade(false);
      setGuidedOutroBairro(false);
      return;
    }
    const parsed = parseConcatenatedAddress({
      endereco: target.endereco,
      numero: target.numero,
      bairro: target.bairro,
      cidade: target.cidade,
      estado: target.estado,
    });
    setSelectedSavedAddressId(target.id);
    setGuidedRua(parsed.endereco || '');
    const digits = String(parsed.numero || '').replace(/\D/g, '');
    if (digits) {
      setGuidedNumero(digits);
      setGuidedSemNumero(false);
    } else if (String(parsed.numero || '').toUpperCase().includes('S/N')) {
      setGuidedNumero('');
      setGuidedSemNumero(true);
    }
    setGuidedComplemento(
      target.complemento || target.ponto_referencia || target.observacoes || ''
    );
    setGuidedBairro(parsed.bairro || '');
    const matchedCity = matchServedCityOption(parsed.cidade, servedCities);
    setGuidedCidade(matchedCity || parsed.cidade || '');
    setGuidedOutraCidade(false);
    setGuidedOutroBairro(false);
    setGuidedStepError(null);
  };

  // Turno 5: Complemento -> Turno 6: Bairro + Pagamento
  const handleGuidedConfirmComplemento = (e: React.FormEvent, skip = false) => {
    e.preventDefault();
    const cleanComp = skip ? '' : guidedComplemento.trim();
    setGuidedComplemento(cleanComp);
    setGuidedStepError(null);
    appendMessage('user', cleanComp || 'Sem complemento');
    appendMessage('assistant', 'Bairro e forma de pagamento:');
    setGuidedPagamento((prev) => prev || 'pix');
    setGuidedStep('bairro_pagamento');
  };

  // Turno 6: Bairro + Pagamento -> Turno 7: Resumo Final
  const handleGuidedConfirmBairroCidade = (e: React.FormEvent) => {
    e.preventDefault();
    setGuidedStepError(null);
    if (guidedOutraCidade) {
      setGuidedStepError('Esta cidade ainda não está na área de entrega automática. Fale com a equipe no WhatsApp.');
      return;
    }
    const cleanCidade = guidedCidade.trim();
    const cleanBairro = guidedBairro.trim();
    const normalizedTel = normalizeBrazilianPhone(guidedTelefone);
    if (!cleanCidade) {
      jumpToValidationIssue('cidade_rua_numero', 'cidade', 'Selecione sua cidade para continuar.');
      return;
    }
    if (!cleanBairro) {
      setGuidedStepError('Informe ou toque no seu bairro para calcular a entrega.');
      bairroInputRef.current?.focus();
      return;
    }
    const effectivePayment = guidedPagamento || 'pix';
    if (!guidedPagamento) setGuidedPagamento('pix');

    if (normalizedTel.length < 10) {
      jumpToValidationIssue('telefone', 'telefone', 'Informe um WhatsApp válido com DDD.');
      return;
    }

    const fee = resolveDeliveryFeeForBairro(
      cleanBairro,
      taxas,
      config.taxa_entrega_padrao_fallback
    );

    void appendAndPersistMessage(
      'user',
      `${cleanBairro} · ${PAYMENT_LABELS[effectivePayment] || effectivePayment} · Taxa ${formatBRL(fee)}`,
      {
        clienteNome: guidedNome.trim(),
        clienteTelefone: normalizedTel,
      }
    );
    setShowEditMenu(false);
    setReviewErrors([]);
    setGuidedStep('revisao');
  };

  // Turno 7: Confirmação final -> valida o MESMO objeto unificado antes do INSERT em em_analise
  const handleGuidedFinalSubmit = async () => {
    const cleanName = guidedNome.trim();
    const normalizedTel = normalizeBrazilianPhone(guidedTelefone);
    const cleanRua = splitStreetAndNumber(guidedRua).street.trim();
    const cleanNumero = guidedSemNumero
      ? 'S/N'
      : guidedNumero.replace(/\D/g, '');
    const cleanComp = guidedComplemento.trim();
    const cleanBairro = guidedBairro.trim();
    const cleanCidade = guidedCidade.trim();
    const qty = Math.max(0, Math.round(guidedQty));

    const issues: Array<{ key: string; label: string; step: GuidedStep; focusField: string }> = [];
    if (normalizedTel.length < 10) {
      issues.push({
        key: 'telefone',
        label: 'WhatsApp válido com DDD',
        step: 'telefone',
        focusField: 'telefone',
      });
    }
    if (!cleanName) {
      issues.push({ key: 'nome', label: 'Nome', step: 'nome', focusField: 'nome' });
    }
    if (!selectedProduct || qty < 1) {
      issues.push({
        key: 'produto',
        label: 'Produto / quantidade',
        step: 'produto',
        focusField: 'produto',
      });
    }
    if (guidedOutraCidade || !cleanCidade) {
      issues.push({
        key: 'cidade',
        label: 'Cidade atendida',
        step: 'cidade_rua_numero',
        focusField: 'cidade',
      });
    }
    if (!cleanRua) {
      issues.push({ key: 'rua', label: 'Rua / avenida', step: 'cidade_rua_numero', focusField: 'rua' });
    }
    if (!cleanNumero) {
      issues.push({
        key: 'numero',
        label: 'Número do imóvel (ou marque S/N)',
        step: 'cidade_rua_numero',
        focusField: 'numero',
      });
    }
    if (!cleanBairro) {
      issues.push({
        key: 'bairro',
        label: 'Bairro obrigatório',
        step: 'bairro_pagamento',
        focusField: 'bairro',
      });
    }

    if (issues.length > 0) {
      setReviewErrors(issues);
      setSubmitError(null);
      const first = issues[0];
      jumpToValidationIssue(
        first.step,
        first.focusField,
        `Preencha para concluir seu pedido: ${first.label}.`
      );
      return;
    }

    const effectivePagamento = guidedPagamento || 'pix';
    if (!selectedProduct) return;

    // Salva snapshot localmente por empresa_id + telefone para reconhecimento instantâneo no próximo pedido
    if (storeEmpresaId) {
      saveCheckoutAddressLocal({
        empresaId: storeEmpresaId,
        address: {
          nome: cleanName,
          telefone: normalizedTel,
          cidade: cleanCidade,
          rua: cleanRua,
          numero: guidedSemNumero ? '' : cleanNumero,
          sem_numero: guidedSemNumero,
          complemento: cleanComp,
          bairro: cleanBairro,
          referencia: '',
        },
      });
    }

    setReviewErrors([]);
    setGuidedStepError(null);
    setSubmittingOrder(true);
    setSubmitError(null);

    const formattedTel = formatBrazilianPhoneMask(normalizedTel);

    const matchedProduto: Produto =
      allProducts.find((p) => p.id === selectedProduct.id) || {
        id: selectedProduct.id,
        nome: selectedProduct.nome,
        variacao: selectedProduct.variacao || null,
        tipo_produto: (selectedProduct.tipo_produto as any) || 'simples',
        produto_raiz_id: selectedProduct.produto_raiz_id || null,
        quantidade_por_kit: selectedProduct.quantidade_por_kit || 1,
        preco_venda: selectedProduct.preco_venda,
        preco_custo: 0,
        estoque_atual: selectedProduct.estoque_disponivel,
        ativo: true,
        exibir_loja_virtual: true,
        imagem_url: selectedProduct.imagem_url || null,
      };

    const slugVendedor =
      atendimentoSlug && atendimentoSlug.toLowerCase() !== 'loja'
        ? atendimentoSlug
        : null;
    const enderecoParaRpc = [
      cleanNumero ? `${cleanRua}, ${cleanNumero}` : cleanRua,
      cleanCidade !== 'Não informada' ? cleanCidade : null,
    ]
      .filter(Boolean)
      .join(' - ');
    const obsParaRpc = [
      cleanComp ? `Comp/Ref: ${cleanComp}` : null,
      'Pedido via Atendimento Guiado',
    ]
      .filter(Boolean)
      .join(' • ');

    const orderRes = await criarPedidoUnificado({
      p_empresa_id: storeEmpresaId || null,
      p_canal_origem: 'chat_publico',
      p_cliente_nome: cleanName,
      p_cliente_telefone: normalizedTel,
      p_endereco: enderecoParaRpc,
      p_bairro: cleanBairro || null,
      p_itens: [{ produto_id: matchedProduto.id, quantidade: qty }],
      p_taxa_entrega: guidedDeliveryFee,
      p_forma_pagamento: effectivePagamento,
      p_slug_vendedor: slugVendedor,
      p_vendedor_id: null,
      p_observacoes: obsParaRpc || null,
      p_status: 'em_analise',
    });

    setSubmittingOrder(false);

    if (!orderRes.ok || !orderRes.data) {
      console.error('[PublicChat] Falha ao gravar pedido guiado:', orderRes.error);
      setSubmitError(
        orderRes.error || {
          code: null,
          message: 'Não foi possível confirmar seu pedido no momento.',
          details: null,
          hint: null,
        }
      );
      return;
    }

    const valorProdutos = Number((selectedProduct.preco_venda * qty).toFixed(2));
    const finalTotal =
      orderRes.data.valorTotal !== undefined && orderRes.data.valorTotal > 0
        ? orderRes.data.valorTotal
        : Number((valorProdutos + guidedDeliveryFee).toFixed(2));
    const enderecoDisplay = [
      `${cleanRua}, ${cleanNumero}`,
      cleanComp ? cleanComp : null,
      cleanCidade !== 'Não informada' ? cleanCidade : null,
    ]
      .filter(Boolean)
      .join(' - ');

    let createdToken = orderRes.data.trackingToken || null;
    if (!createdToken && orderRes.data.pedidoId && storeEmpresaId) {
      const tokenRes = await ensureOrderTrackingToken(
        {
          id: orderRes.data.pedidoId,
          empresa_id: storeEmpresaId,
          codigo_curto: null,
          tracking_token: null,
        },
        targetStoreSlug || undefined
      );
      if (tokenRes.ok && tokenRes.trackingToken) {
        createdToken = tokenRes.trackingToken;
      }
    }
    setConfirmedTrackingToken(createdToken);
    setConfirmedOrder({
      pedido_id: orderRes.data.pedidoId || null,
      cliente_nome: cleanName,
      cliente_telefone: formattedTel || normalizedTel,
      endereco: enderecoDisplay,
      bairro: cleanBairro,
      produto_nome: selectedProduct.nome,
      quantidade: qty,
      valor_produtos: valorProdutos,
      taxa_entrega: guidedDeliveryFee,
      valor_total: finalTotal,
      forma_pagamento: effectivePagamento,
    });

    if (conversaRef.current?.id) {
      void updatePublicConversationContact({
        conversaId: conversaRef.current.id,
        clienteNome: cleanName,
        clienteTelefone: normalizedTel,
      });
    }

    appendMessage(
      'assistant',
      targetStoreSlug && !embedded
        ? `Pedido recebido com sucesso! 🎉 Abrindo a loja para você acompanhar seu pedido...`
        : `Pedido recebido com sucesso! 🎉 Ele já foi encaminhado para análise e em breve nossa equipe confirma com você.`
    );
    setGuidedStep('concluido');
    redirectToStoreTracker(orderRes.data.pedidoId, normalizedTel, createdToken);
  };

  const contactDigits = cleanPhoneDigits(
    sellerInfo?.telefone || config.telefone_contato || config.whatsapp_loja
  );
  const telHref =
    contactDigits.length >= 8
      ? `tel:+${
          contactDigits.startsWith('55') && contactDigits.length >= 12
            ? contactDigits
            : `55${contactDigits}`
        }`
      : null;

  const supportWhatsappUrl = useMemo(() => {
    const greeting = guidedNome.trim()
      ? `Olá! Meu nome é ${guidedNome.trim()} e gostaria de atendimento pelo WhatsApp.`
      : 'Olá! Gostaria de atendimento pelo WhatsApp.';
    if (contactDigits.length >= 10) {
      const normalized = contactDigits.startsWith('55')
        ? contactDigits
        : `55${contactDigits}`;
      return `https://wa.me/${normalized}?text=${encodeURIComponent(greeting)}`;
    }
    return null;
  }, [contactDigits, guidedNome]);

  const otherCityWhatsappUrl = useMemo(() => {
    const parts = [
      `Olá! Gostaria de consultar disponibilidade de entrega para outra cidade.`,
      guidedNome.trim() ? `Nome: ${guidedNome.trim()}` : null,
      selectedProduct ? `Produto: ${selectedProduct.nome}` : null,
      guidedRua.trim() ? `Endereço: ${guidedRua.trim()}${guidedNumero.trim() ? `, ${guidedNumero.trim()}` : ''}` : null,
    ].filter(Boolean);
    const msg = parts.join('\n');
    if (contactDigits.length >= 10) {
      const normalized = contactDigits.startsWith('55')
        ? contactDigits
        : `55${contactDigits}`;
      return `https://wa.me/${normalized}?text=${encodeURIComponent(msg)}`;
    }
    return null;
  }, [contactDigits, guidedNome, guidedNumero, guidedRua, selectedProduct]);

  const whatsappUrl = useMemo(() => {
    if (!confirmedOrder) return null;
    const rawPhone = contactDigits;
    const msg = [
      `Olá! Acabei de confirmar meu pedido pelo atendimento online:`,
      confirmedOrder.pedido_id ? `Pedido: #${confirmedOrder.pedido_id.slice(0, 8)}` : null,
      `Cliente: ${confirmedOrder.cliente_nome}`,
      `Item: ${confirmedOrder.quantidade}x ${confirmedOrder.produto_nome}`,
      `Endereço: ${confirmedOrder.endereco} - ${confirmedOrder.bairro}`,
      confirmedOrder.entrega_horario
        ? `Dia/Horário: ${confirmedOrder.entrega_horario}`
        : null,
      `Taxa de entrega: ${formatBRL(confirmedOrder.taxa_entrega)}`,
      `Total: ${formatBRL(confirmedOrder.valor_total)}`,
      `Pagamento: ${
        PAYMENT_LABELS[confirmedOrder.forma_pagamento] || confirmedOrder.forma_pagamento
      }`,
    ]
      .filter(Boolean)
      .join('\n');

    if (rawPhone.length >= 10) {
      const normalized = rawPhone.startsWith('55') ? rawPhone : `55${rawPhone}`;
      return `https://wa.me/${normalized}?text=${encodeURIComponent(msg)}`;
    }
    return `https://wa.me/?text=${encodeURIComponent(msg)}`;
  }, [confirmedOrder, contactDigits]);

  const isHumanModeActive = Boolean(
    !quickOrderOnly &&
      conversa &&
      (conversa.modo_humano ||
        conversa.status === 'aguardando_humano' ||
        conversa.status === 'humano_ativo')
  );

  // Hide typing bar whenever an interactive card/form is active (unless customer is talking to a human attendant)
  const hasActiveInteractiveCard =
    Boolean(confirmedOrder) ||
    quickOrderOnly ||
    (engineMode === 'guided' && !isHumanModeActive);

  const resolvedHeaderName =
    sellerInfo?.nome_exibicao ||
    (sellerInfo ? sellerInfo.nome : config.nome_atendente);
  const resolvedHeaderTitle =
    sellerInfo?.titulo_atendimento ||
    config.titulo_atendimento ||
    'Atendimento Oficial';
  const resolvedHeaderAvatar = sanitizeMediaUrl(
    sellerInfo?.avatar_url || config.foto_perfil_url
  );
  const hasProfilePhoto = Boolean(resolvedHeaderAvatar && !avatarError);

  return (
    <div
      className={
        embedded
          ? 'flex flex-col h-[78dvh] max-h-[760px] w-full bg-[#EFEAE2] text-slate-800 overflow-hidden'
          : 'h-dvh w-full max-w-full bg-[#EFEAE2] sm:bg-[#DADBD3] text-slate-800 sm:py-4 sm:px-4 overflow-hidden flex flex-col'
      }
    >
      <div
        className={
          embedded
            ? 'flex flex-col flex-1 min-h-0 w-full bg-[#EFEAE2] overflow-hidden'
            : 'w-full max-w-xl mx-auto flex-1 min-h-0 h-full sm:h-[calc(100dvh-2rem)] bg-[#EFEAE2] sm:rounded-2xl sm:shadow-2xl flex flex-col overflow-hidden'
        }
      >
        {/* Fixed WhatsApp Green Header */}
        <header className="z-20 shrink-0 bg-[#075E54] text-white px-3 py-2.5 pt-[max(0.625rem,env(safe-area-inset-top))] shadow-sm flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            {hasProfilePhoto ? (
              <img
                src={resolvedHeaderAvatar || ''}
                alt={resolvedHeaderName}
                onError={() => setAvatarError(true)}
                className="w-10 h-10 rounded-full object-cover border border-white/20 shrink-0 bg-emerald-800"
              />
            ) : (
              <div className="w-10 h-10 rounded-full bg-emerald-600 border border-white/20 flex items-center justify-center text-xs font-extrabold text-white shrink-0">
                {getInitials(resolvedHeaderName)}
              </div>
            )}

            <div className="min-w-0">
              <div className="flex items-center gap-1 min-w-0">
                <h1 className="text-sm font-bold leading-tight text-white truncate">
                  {resolvedHeaderName}
                </h1>
                <BadgeCheck
                  className="w-4 h-4 text-white fill-[#1D9BF0] shrink-0"
                  aria-label={resolvedHeaderTitle}
                />
                {isTestMode && (
                  <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-amber-400 text-slate-950 text-[9px] font-extrabold uppercase tracking-wide shrink-0 ml-0.5">
                    <FlaskConical className="w-2.5 h-2.5" />
                    Teste
                  </span>
                )}
              </div>
              <p className="text-[11px] text-emerald-200 truncate leading-tight mt-0.5">
                {sendingAi ? (
                  <span className="animate-pulse font-medium">digitando...</span>
                ) : conversa?.status === 'humano_ativo' || conversa?.modo_humano ? (
                  'atendente conectado'
                ) : conversa?.status === 'aguardando_humano' ? (
                  'chamando atendente...'
                ) : conversa?.status === 'finalizada' ? (
                  'atendimento encerrado'
                ) : (
                  <>
                    {resolvedHeaderTitle}
                    {config.slogan?.trim() ? ` · ${config.slogan.trim()}` : ''}
                  </>
                )}
              </p>
            </div>
          </div>

          <div className="relative flex items-center gap-1 shrink-0 text-white/90">
            {!quickOrderOnly &&
              !loading &&
              !loadError &&
              !confirmedOrder &&
              !isHumanModeActive && (
                <button
                  type="button"
                  disabled={callingHuman}
                  onClick={() => void handleRequestHumanClick()}
                  title="Falar com Atendente"
                  aria-label="Falar com Atendente"
                  className="h-7 px-2 rounded-full bg-white/15 hover:bg-white/25 text-white text-[11px] font-semibold inline-flex items-center gap-1 transition-colors cursor-pointer whitespace-nowrap disabled:opacity-60"
                >
                  <Headset className="w-3.5 h-3.5 shrink-0" />
                  <span className="hidden sm:inline">Falar com Atendente</span>
                  <span className="sm:hidden">Atendente</span>
                </button>
              )}

            {telHref && (
              <a
                href={telHref}
                aria-label="Ligar para o atendimento"
                title="Ligar para o atendimento"
                className="w-8 h-8 rounded-full hover:bg-white/15 inline-flex items-center justify-center cursor-pointer transition-colors text-white"
              >
                <Phone className="w-4 h-4" />
              </a>
            )}

            <button
              type="button"
              onClick={() => void initConversation(true)}
              title="Reiniciar pedido"
              aria-label="Reiniciar pedido"
              className="w-8 h-8 rounded-full hover:bg-white/15 inline-flex items-center justify-center cursor-pointer transition-colors"
            >
              <RefreshCw className="w-4 h-4" />
            </button>

            {onClosePreview ? (
              <button
                type="button"
                onClick={onClosePreview}
                aria-label="Fechar simulação"
                className="w-8 h-8 rounded-full hover:bg-white/15 inline-flex items-center justify-center cursor-pointer transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
            ) : (
              <div className="relative">
                <button
                  type="button"
                  onClick={() => setHeaderMenuOpen((v) => !v)}
                  aria-label="Menu do atendimento"
                  className="w-8 h-8 rounded-full hover:bg-white/15 inline-flex items-center justify-center cursor-pointer transition-colors"
                >
                  <MoreVertical className="w-4 h-4" />
                </button>
                {headerMenuOpen && (
                  <div className="absolute right-0 top-9 w-48 max-h-[70vh] overflow-y-auto rounded-xl bg-white text-slate-800 shadow-lg border border-slate-200 py-1 z-50">
                    {!quickOrderOnly && !isHumanModeActive && (
                      <button
                        type="button"
                        onClick={() => void handleRequestHumanClick()}
                        className="w-full px-3 py-2 text-left text-xs font-semibold hover:bg-slate-100 flex items-center gap-2 cursor-pointer"
                      >
                        <Headset className="w-3.5 h-3.5 text-[#075E54]" />
                        Falar com Atendente
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => void initConversation(true)}
                      className="w-full px-3 py-2 text-left text-xs font-semibold hover:bg-slate-100 flex items-center gap-2 cursor-pointer"
                    >
                      <RefreshCw className="w-3.5 h-3.5 text-slate-500" />
                      Reiniciar conversa
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>
        </header>

        {/* Barra horizontal de 7/8 bolinhas removida intencionalmente para fluxo conversacional leve */}

        {/* Chat Area (centralizado no modo guiado para manter o campo ativo no centro sem rolagem) */}
        <div
          onClick={() => {
            if (headerMenuOpen) setHeaderMenuOpen(false);
          }}
          className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-3 py-3 space-y-2 bg-[#EFEAE2]"
          style={{
            backgroundImage: `url("data:image/svg+xml,${WHATSAPP_PATTERN_SVG}")`,
            backgroundRepeat: 'repeat',
          }}
        >
          {loading ? (
            <div className="py-16 flex flex-col items-center justify-center gap-2.5 text-slate-600">
              <div className="w-7 h-7 border-2 border-[#075E54] border-t-transparent rounded-full animate-spin" />
              <span className="text-xs font-semibold">Conectando ao atendimento...</span>
            </div>
          ) : loadError ? (
            <div className="py-6 space-y-3">
              <SupabaseErrorAlert error={loadError} />
              <button
                type="button"
                onClick={() => void initConversation(false)}
                className="w-full h-10 rounded-xl bg-[#075E54] text-white text-xs font-bold cursor-pointer"
              >
                Tentar Novamente
              </button>
            </div>
          ) : (
            <>
              <SupabaseErrorAlert
                error={submitError}
                onDismiss={() => setSubmitError(null)}
              />

              {/* Histórico completo de bolhas apenas no modo Gemini / atendente humano / após confirmação */}
              {(engineMode !== 'guided' || isHumanModeActive || Boolean(confirmedOrder)) &&
                messages.map((msg) => {
                const isUser = msg.role === 'user';
                const isHuman = msg.role === 'human';
                return (
                  <div
                    key={msg.id}
                    className={`flex ${isUser ? 'justify-end' : 'justify-start'}`}
                  >
                    <div
                      className={`max-w-[85%] rounded-2xl px-3 py-2 text-sm leading-relaxed whitespace-pre-wrap break-words shadow-sm ${
                        isUser
                          ? 'bg-[#D9FDD3] text-slate-900 rounded-tr-none ml-auto'
                          : 'bg-white text-slate-800 rounded-tl-none'
                      }`}
                    >
                      {isHuman && (
                        <p className="text-[10px] font-bold text-[#075E54] mb-0.5 leading-none">
                          Atendente
                        </p>
                      )}
                      <p>{msg.text}</p>
                      <div className="flex items-center justify-end gap-1 mt-0.5 select-none">
                        <span className="text-[10px] text-slate-500 tabular-nums">
                          {msg.timestamp}
                        </span>
                        {isUser && (
                          <CheckCheck
                            className="w-3.5 h-3.5 text-[#53BDEB] shrink-0"
                            aria-label="Lida"
                          />
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}

              {sendingAi && (
                <div className="flex justify-start">
                  <div className="bg-white rounded-2xl rounded-tl-none shadow-sm px-3.5 py-2.5 flex items-center gap-1.5">
                    <span className="w-2 h-2 rounded-full bg-slate-400 animate-bounce" />
                    <span className="w-2 h-2 rounded-full bg-slate-400 animate-bounce [animation-delay:150ms]" />
                    <span className="w-2 h-2 rounded-full bg-slate-400 animate-bounce [animation-delay:300ms]" />
                  </div>
                </div>
              )}

              {/* MODO CONVERSA LEVE (1 bolha curta por turno, sem wizard de 8 telas) */}
              {engineMode === 'guided' && !confirmedOrder && !isHumanModeActive && (
                <div ref={activeStepCardRef} className="w-full max-w-md mx-auto space-y-2.5 pt-1 pb-2">
                  {/* Saudação de cliente recorrente (quando telefone já existe no cadastro/histórico) */}
                  {matchedClientProfile &&
                    isAddressComplete(matchedClientProfile) &&
                    guidedStep !== 'telefone' && (
                      <div className="flex justify-start">
                        <div className="max-w-[92%] rounded-2xl rounded-tl-none bg-white px-3.5 py-2.5 text-[13px] leading-snug text-slate-800 border border-emerald-200/80">
                          Olá, <strong>{matchedClientProfile.nome.trim().split(/\s+/)[0]}</strong>, que bom ter você por aqui! Já tenho seu endereço salvo (
                          {formatCompactAddressSummary(matchedClientProfile)}).
                        </div>
                      </div>
                    )}

                  {/* TURNO 1: WHATSAPP COM DDD PRIMEIRO */}
                  {guidedStep === 'telefone' && (
                    <div className="space-y-2">
                      <div className="flex justify-start">
                        <div className="max-w-[90%] rounded-2xl rounded-tl-none bg-white px-3.5 py-2.5 text-[13px] leading-snug text-slate-800 border border-black/5">
                          Olá! Para começar rapidinho, qual é o seu <strong>WhatsApp com DDD</strong>? Se você já pediu aqui, eu puxo seu endereço automaticamente.
                        </div>
                      </div>

                      <form
                        onSubmit={(e) => void handleGuidedConfirmTelefone(e)}
                        className="rounded-2xl bg-white border border-emerald-900/10 p-3 space-y-2"
                      >
                        <input
                          ref={telefoneInputRef}
                          type="tel"
                          required
                          autoFocus
                          inputMode="tel"
                          placeholder="(41) 99914-5829"
                          value={guidedTelefone}
                          onChange={(e) => {
                            const masked = formatBrazilianPhoneMask(e.target.value);
                            setGuidedTelefone(masked);
                            if (guidedStepError) setGuidedStepError(null);
                            const digits = normalizeBrazilianPhone(masked);
                            if (digits !== lastPhoneLookupRef.current) {
                              lastPhoneLookupRef.current = '';
                            }
                            if (digits.length === 11) {
                              void executePhoneRecognition(digits);
                            }
                          }}
                          onBlur={() =>
                            setGuidedTelefone((prev) =>
                              formatNormalizedBrazilianPhone(prev)
                            )
                          }
                          className="w-full h-11 px-3.5 bg-slate-50 border border-slate-300 rounded-xl text-base font-mono text-slate-800 outline-none focus:border-[#00A884] focus:bg-white"
                        />
                        {lookingUpClientPhone && (
                          <p className="text-[11px] font-semibold text-[#075E54]">
                            Verificando cadastro...
                          </p>
                        )}
                        {guidedStepError && (
                          <p className="text-xs font-semibold text-rose-700">
                            {guidedStepError}
                          </p>
                        )}
                        <button
                          type="submit"
                          disabled={lookingUpClientPhone || normalizeBrazilianPhone(guidedTelefone).length < 10}
                          className="w-full h-11 rounded-xl bg-[#00A884] hover:bg-[#008f70] text-white text-sm font-extrabold cursor-pointer disabled:opacity-50"
                        >
                          {lookingUpClientPhone ? 'Verificando...' : 'Continuar'}
                        </button>
                      </form>
                    </div>
                  )}

                  {/* TURNO 2: NOME (apenas se telefone não encontrado) */}
                  {guidedStep === 'nome' && (
                    <div className="space-y-2">
                      <div className="flex justify-start">
                        <div className="max-w-[90%] rounded-2xl rounded-tl-none bg-white px-3.5 py-2.5 text-[13px] leading-snug text-slate-800 border border-black/5">
                          Não encontrei esse número ainda. Qual é o seu <strong>nome</strong>?
                        </div>
                      </div>

                      <form
                        onSubmit={handleGuidedConfirmNome}
                        className="rounded-2xl bg-white border border-emerald-900/10 p-3 space-y-2"
                      >
                        <input
                          ref={nomeInputRef}
                          type="text"
                          required
                          autoFocus
                          placeholder="Digite seu nome"
                          value={guidedNome}
                          onChange={(e) => {
                            setGuidedNome(e.target.value);
                            if (guidedStepError) setGuidedStepError(null);
                          }}
                          className="w-full h-11 px-3.5 bg-slate-50 border border-slate-300 rounded-xl text-base text-slate-800 outline-none focus:border-[#00A884] focus:bg-white"
                        />
                        {guidedStepError && (
                          <p className="text-xs font-semibold text-rose-700">
                            {guidedStepError}
                          </p>
                        )}
                        <div className="flex gap-2">
                          <button
                            type="button"
                            onClick={() => setGuidedStep('telefone')}
                            className="h-11 px-3.5 rounded-xl border border-slate-300 text-xs font-bold text-slate-600 cursor-pointer"
                          >
                            Voltar
                          </button>
                          <button
                            type="submit"
                            disabled={!guidedNome.trim()}
                            className="flex-1 h-11 rounded-xl bg-[#00A884] hover:bg-[#008f70] text-white text-sm font-extrabold cursor-pointer disabled:opacity-50"
                          >
                            Continuar
                          </button>
                        </div>
                      </form>
                    </div>
                  )}

                  {/* TURNO 3: KIT / PRODUTO (cards compactos com - 1 +) */}
                  {guidedStep === 'produto' && (
                    <div className="space-y-2">
                      <div className="flex justify-start">
                        <div className="max-w-[92%] rounded-2xl rounded-tl-none bg-white px-3.5 py-2 text-[13px] leading-snug text-slate-800 border border-black/5">
                          Escolha seu kit ou produto:
                        </div>
                      </div>

                      {catalogo.length === 0 ? (
                        <p className="text-xs text-slate-600 bg-white border border-slate-200 rounded-xl p-3">
                          Nenhum produto ativo encontrado para esta loja no momento.
                        </p>
                      ) : (
                        <div className="space-y-2">
                          {catalogo.map((prod) => {
                            const isKit = prod.tipo_produto === 'kit';
                            const kitQty = Math.max(1, Number(prod.quantidade_por_kit) || 1);
                            const hasPhoto = Boolean(prod.imagem_url) && !productImgErrors[prod.id];
                            const isSelected = selectedProductId === prod.id;
                            const descText = normalizeKitDisplayDescription({
                              nome: prod.nome,
                              variacao: prod.variacao,
                              descricao: prod.descricao,
                              tipo_produto: prod.tipo_produto,
                              quantidade_por_kit: prod.quantidade_por_kit,
                            });

                            return (
                              <div
                                key={prod.id}
                                className={`rounded-2xl border bg-white overflow-hidden flex items-stretch transition-colors ${
                                  isSelected ? 'border-[#00A884] bg-[#F2FBF7]' : 'border-emerald-900/10'
                                }`}
                              >
                                <button
                                  type="button"
                                  onClick={() => handleGuidedSelectProduct(prod)}
                                  className="w-20 h-20 shrink-0 bg-slate-100 flex items-center justify-center overflow-hidden cursor-pointer"
                                >
                                  {hasPhoto ? (
                                    <img
                                      src={prod.imagem_url!}
                                      alt={prod.nome}
                                      loading="lazy"
                                      onError={() =>
                                        setProductImgErrors((prev) => ({
                                          ...prev,
                                          [prod.id]: true,
                                        }))
                                      }
                                      className="w-full h-full object-cover"
                                    />
                                  ) : (
                                    <div className="flex flex-col items-center justify-center text-slate-400">
                                      <Package className="w-6 h-6" />
                                      <span className="text-[9px] font-bold uppercase">
                                        {isKit ? `Kit ${kitQty}` : 'Item'}
                                      </span>
                                    </div>
                                  )}
                                </button>

                                <div className="flex-1 min-w-0 p-2.5 flex flex-col justify-between gap-1">
                                  <button
                                    type="button"
                                    onClick={() => handleGuidedSelectProduct(prod)}
                                    className="text-left cursor-pointer"
                                  >
                                    <p className="text-xs sm:text-sm font-extrabold text-slate-900 leading-tight line-clamp-1">
                                      {prod.nome}
                                    </p>
                                    {descText && (
                                      <p className="text-[11px] text-slate-600 leading-snug line-clamp-2 mt-0.5">
                                        {descText}
                                      </p>
                                    )}
                                  </button>

                                  <div className="flex items-center justify-between gap-2">
                                    <strong className="font-mono-num text-sm font-extrabold text-[#075E54]">
                                      {formatBRL(prod.preco_venda)}
                                    </strong>

                                    <div className="flex items-center gap-1.5">
                                      {isSelected && (
                                        <div className="inline-flex items-center bg-white border border-emerald-200 rounded-full px-1 py-0.5">
                                          <button
                                            type="button"
                                            aria-label="Diminuir quantidade"
                                            onClick={() => setGuidedQty((q) => Math.max(1, q - 1))}
                                            className="w-6 h-6 rounded-full flex items-center justify-center text-slate-700 cursor-pointer"
                                          >
                                            <Minus className="w-3 h-3" />
                                          </button>
                                          <span className="w-5 text-center font-mono-num text-xs font-bold text-slate-900">
                                            {guidedQty}
                                          </span>
                                          <button
                                            type="button"
                                            aria-label="Aumentar quantidade"
                                            onClick={() => setGuidedQty((q) => q + 1)}
                                            className="w-6 h-6 rounded-full flex items-center justify-center text-[#075E54] cursor-pointer"
                                          >
                                            <Plus className="w-3 h-3" />
                                          </button>
                                        </div>
                                      )}
                                      <button
                                        type="button"
                                        onClick={() => handleGuidedSelectProduct(prod)}
                                        className="h-7 px-3 rounded-full bg-[#00A884] text-white text-[11px] font-bold cursor-pointer shrink-0"
                                      >
                                        Escolher
                                      </button>
                                    </div>
                                  </div>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      )}

                      <div className="flex items-center justify-between gap-2 pt-0.5">
                        <button
                          type="button"
                          onClick={() =>
                            setGuidedStep(
                              matchedClientProfile ? 'telefone' : 'nome'
                            )
                          }
                          className="text-[11px] font-bold text-slate-600 cursor-pointer px-1"
                        >
                          ← Voltar
                        </button>
                        {matchedClientProfile && (
                          <button
                            type="button"
                            onClick={handleGuidedSwitchAddress}
                            className="text-[11px] font-bold text-[#075E54] underline cursor-pointer px-1"
                          >
                            Trocar endereço
                          </button>
                        )}
                      </div>
                    </div>
                  )}

                  {/* TURNO 4: CIDADE + RUA E NÚMERO NA MESMA LINHA */}
                  {guidedStep === 'cidade_rua_numero' && (
                    <div className="space-y-2">
                      <div className="flex justify-start">
                        <div className="max-w-[92%] rounded-2xl rounded-tl-none bg-white px-3.5 py-2 text-[13px] leading-snug text-slate-800 border border-black/5">
                          Toque na sua <strong>cidade</strong> e informe <strong>rua e número</strong>:
                        </div>
                      </div>

                      <form
                        onSubmit={handleGuidedConfirmCityStreetNumber}
                        className="rounded-2xl bg-white border border-emerald-900/10 p-3 space-y-2.5"
                      >
                        <div className="grid grid-cols-2 gap-1.5">
                          {servedCities.map((city) => {
                            const active =
                              !guidedOutraCidade &&
                              normalizeCityComparisonKey(guidedCidade) ===
                                normalizeCityComparisonKey(city);
                            return (
                              <button
                                key={city}
                                type="button"
                                onClick={() => {
                                  setGuidedOutraCidade(false);
                                  setGuidedCidade(city);
                                  setGuidedOutroBairro(false);
                                  setGuidedBairro('');
                                  setGuidedStepError(null);
                                  window.setTimeout(() => {
                                    if (!guidedRua.trim()) ruaInputRef.current?.focus();
                                    else if (!guidedSemNumero && !guidedNumero.trim()) numeroInputRef.current?.focus();
                                  }, 60);
                                }}
                                className={`min-h-[36px] px-2 py-1 rounded-xl border text-xs font-bold text-center cursor-pointer transition-colors ${
                                  active
                                    ? 'bg-[#075E54] text-white border-[#075E54]'
                                    : 'bg-slate-50 border-slate-300 text-slate-700'
                                }`}
                              >
                                {city}
                              </button>
                            );
                          })}
                          <button
                            type="button"
                            onClick={() => {
                              setGuidedOutraCidade(true);
                              setGuidedCidade('');
                              setGuidedBairro('');
                              setGuidedStepError(null);
                            }}
                            className={`min-h-[36px] px-2 py-1 rounded-xl border text-xs font-bold text-center cursor-pointer ${
                              guidedOutraCidade
                                ? 'bg-amber-600 text-white border-amber-600'
                                : 'bg-amber-50 border-amber-300 text-amber-800'
                            }`}
                          >
                            Outra cidade
                          </button>
                        </div>

                        {guidedOutraCidade ? (
                          <div className="p-3 rounded-xl bg-amber-50 border border-amber-300 space-y-2">
                            <p className="text-xs font-semibold text-amber-900">
                              Essa cidade não está na área de entrega automática. Consulte pelo WhatsApp.
                            </p>
                            {otherCityWhatsappUrl && (
                              <a
                                href={otherCityWhatsappUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="w-full h-10 rounded-xl bg-[#25D366] text-white text-xs font-bold inline-flex items-center justify-center gap-1.5"
                              >
                                <MessageCircle className="w-4 h-4" />
                                Falar no WhatsApp
                              </a>
                            )}
                          </div>
                        ) : (
                          <>
                            <div className="grid grid-cols-12 gap-2 items-start">
                              <div className="col-span-8 space-y-1">
                                <label className="block text-[11px] font-bold text-slate-700">
                                  Rua / Avenida *
                                </label>
                                <input
                                  ref={ruaInputRef}
                                  type="text"
                                  placeholder="Ex.: Rua das Flores"
                                  value={guidedRua}
                                  onChange={(e) => {
                                    handleGuidedRuaChange(e.target.value);
                                    if (guidedStepError) setGuidedStepError(null);
                                  }}
                                  className="w-full h-10 px-3 bg-slate-50 border border-slate-300 rounded-xl text-sm text-slate-800 outline-none focus:border-[#00A884] focus:bg-white"
                                />
                              </div>

                              <div className="col-span-4 space-y-1">
                                <label className="block text-[11px] font-bold text-slate-700">
                                  Número *
                                </label>
                                <input
                                  ref={numeroInputRef}
                                  type="text"
                                  inputMode="numeric"
                                  disabled={guidedSemNumero}
                                  placeholder={guidedSemNumero ? 'S/N' : '120'}
                                  value={guidedSemNumero ? '' : guidedNumero}
                                  onChange={(e) => {
                                    setGuidedNumero(e.target.value.replace(/\D/g, ''));
                                    if (guidedStepError) setGuidedStepError(null);
                                  }}
                                  className="w-full h-10 px-3 bg-slate-50 border border-slate-300 rounded-xl text-sm font-mono text-slate-800 outline-none focus:border-[#00A884] focus:bg-white disabled:bg-slate-100"
                                />
                              </div>
                            </div>

                            {guidedStreetSplitHint && (
                              <p className="text-[11px] font-semibold text-[#166534]">
                                {guidedStreetSplitHint}
                              </p>
                            )}

                            <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-700 cursor-pointer select-none">
                              <input
                                type="checkbox"
                                checked={guidedSemNumero}
                                onChange={(e) => {
                                  const checked = e.target.checked;
                                  setGuidedSemNumero(checked);
                                  if (checked) {
                                    setGuidedNumero('');
                                    setGuidedStepError(null);
                                  }
                                }}
                                className="w-4 h-4 accent-[#075E54] rounded"
                              />
                              <span>Não tenho número (S/N)</span>
                            </label>
                          </>
                        )}

                        {guidedStepError && (
                          <p role="alert" className="text-xs font-semibold text-rose-700 flex items-center gap-1.5">
                            <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                            {guidedStepError}
                          </p>
                        )}

                        <div className="flex gap-2">
                          <button
                            type="button"
                            onClick={() => setGuidedStep('produto')}
                            className="h-10 px-3.5 rounded-xl border border-slate-300 text-xs font-bold text-slate-600 cursor-pointer"
                          >
                            Voltar
                          </button>
                          <button
                            type="submit"
                            disabled={guidedOutraCidade}
                            className="flex-1 h-10 rounded-xl bg-[#00A884] hover:bg-[#008f70] text-white text-sm font-extrabold cursor-pointer disabled:opacity-50"
                          >
                            Continuar
                          </button>
                        </div>
                      </form>
                    </div>
                  )}

                  {/* TURNO 5: COMPLEMENTO/REFERÊNCIA ("Pular" no mesmo lugar de "Continuar") */}
                  {guidedStep === 'complemento' && (
                    <div className="space-y-2">
                      <div className="flex justify-start">
                        <div className="max-w-[92%] rounded-2xl rounded-tl-none bg-white px-3.5 py-2 text-[13px] leading-snug text-slate-800 border border-black/5">
                          Algum complemento ou ponto de referência? (opcional)
                        </div>
                      </div>

                      <form
                        onSubmit={(e) =>
                          handleGuidedConfirmComplemento(e, !guidedComplemento.trim())
                        }
                        className="rounded-2xl bg-white border border-emerald-900/10 p-3 space-y-2"
                      >
                        <input
                          type="text"
                          autoFocus
                          placeholder="Ex.: Bloco B, Apto 302, portão verde"
                          value={guidedComplemento}
                          onChange={(e) => setGuidedComplemento(e.target.value)}
                          className="w-full h-11 px-3.5 bg-slate-50 border border-slate-300 rounded-xl text-sm text-slate-800 outline-none focus:border-[#00A884] focus:bg-white"
                        />
                        <div className="flex gap-2">
                          <button
                            type="button"
                            onClick={() => setGuidedStep('cidade_rua_numero')}
                            className="h-11 px-3.5 rounded-xl border border-slate-300 text-xs font-bold text-slate-600 cursor-pointer"
                          >
                            Voltar
                          </button>
                          <button
                            type="submit"
                            className={`flex-1 h-11 rounded-xl text-sm font-extrabold cursor-pointer ${
                              guidedComplemento.trim()
                                ? 'bg-[#00A884] hover:bg-[#008f70] text-white'
                                : 'bg-slate-100 hover:bg-slate-200 border border-slate-300 text-slate-800'
                            }`}
                          >
                            {guidedComplemento.trim() ? 'Continuar' : 'Pular'}
                          </button>
                        </div>
                      </form>
                    </div>
                  )}

                  {/* TURNO 6: BAIRRO + PAGAMENTO (tudo cabendo em 1 viewport) */}
                  {guidedStep === 'bairro_pagamento' && (
                    <div className="space-y-2">
                      <div className="flex justify-start">
                        <div className="max-w-[92%] rounded-2xl rounded-tl-none bg-white px-3.5 py-2 text-[13px] leading-snug text-slate-800 border border-black/5">
                          Bairro em <strong>{guidedCidade || 'sua cidade'}</strong> e forma de pagamento:
                        </div>
                      </div>

                      <form
                        onSubmit={handleGuidedConfirmBairroCidade}
                        className="rounded-2xl bg-white border border-emerald-900/10 p-3 space-y-2.5"
                      >
                        <div ref={bairroSectionRef} className="space-y-1.5">
                          <div className="flex items-center justify-between text-[11px]">
                            <span className="font-bold text-slate-700">Bairro *</span>
                            <span className="font-bold text-[#075E54] tabular-nums">
                              Taxa: {formatBRL(guidedDeliveryFee)}
                            </span>
                          </div>

                          <input
                            ref={bairroInputRef}
                            type="text"
                            placeholder="Digite ou toque no bairro abaixo"
                            value={guidedBairro}
                            onChange={(e) => {
                              setGuidedBairro(e.target.value);
                              setGuidedOutroBairro(true);
                              if (guidedStepError) setGuidedStepError(null);
                            }}
                            className="w-full h-10 px-3 bg-slate-50 border border-slate-300 rounded-xl text-sm text-slate-800 outline-none focus:border-[#00A884] focus:bg-white"
                          />

                          {taxasForSelectedCity.length > 0 && (
                            <div className="flex flex-wrap gap-1 max-h-[76px] overflow-y-auto">
                              {taxasForSelectedCity.map((t) => {
                                const label = t.bairro || t.bairro_ou_regiao;
                                const active =
                                  !guidedOutroBairro &&
                                  guidedBairro.toLowerCase() === label.toLowerCase();
                                return (
                                  <button
                                    key={t.id}
                                    type="button"
                                    onClick={() => {
                                      setGuidedOutroBairro(false);
                                      setGuidedBairro(label);
                                      setGuidedStepError(null);
                                    }}
                                    className={`h-7 px-2 rounded-lg border text-[11px] font-semibold cursor-pointer ${
                                      active
                                        ? 'bg-[#075E54] text-white border-[#075E54]'
                                        : 'bg-slate-50 border-slate-300 text-slate-700'
                                    }`}
                                  >
                                    {label} · {formatBRL(t.valor_taxa)}
                                  </button>
                                );
                              })}
                            </div>
                          )}
                        </div>

                        <div ref={paymentSectionRef} className="space-y-1.5 pt-1 border-t border-slate-100">
                          <span className="block text-[11px] font-bold text-slate-700">
                            Pagamento na entrega
                          </span>
                          <div className="grid grid-cols-3 gap-1.5">
                            {(
                              [
                                { id: 'pix', label: 'Pix', badge: 'Mais rápido' },
                                { id: 'cartao', label: 'Cartão' },
                                { id: 'dinheiro', label: 'Dinheiro' },
                              ] as Array<{ id: 'pix' | 'cartao' | 'dinheiro'; label: string; badge?: string }>
                            ).map((pm) => {
                              const active = (guidedPagamento || 'pix') === pm.id;
                              return (
                                <button
                                  key={pm.id}
                                  type="button"
                                  onClick={() => {
                                    setGuidedPagamento(pm.id);
                                    setGuidedStepError(null);
                                  }}
                                  className={`py-2 px-1 rounded-xl border text-center cursor-pointer transition-colors ${
                                    active
                                      ? 'bg-[#075E54] text-white border-[#075E54]'
                                      : 'bg-slate-50 border-slate-300 text-slate-700'
                                  }`}
                                >
                                  <span className="block text-xs font-extrabold">{pm.label}</span>
                                  {pm.badge && (
                                    <span
                                      className={`block text-[9px] font-bold uppercase ${
                                        active ? 'text-emerald-200' : 'text-[#075E54]'
                                      }`}
                                    >
                                      {pm.badge}
                                    </span>
                                  )}
                                </button>
                              );
                            })}
                          </div>
                        </div>

                        {guidedStepError && (
                          <p role="alert" className="text-xs font-semibold text-rose-700 flex items-center gap-1.5">
                            <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                            {guidedStepError}
                          </p>
                        )}

                        <div className="flex gap-2">
                          <button
                            type="button"
                            onClick={() => setGuidedStep('complemento')}
                            className="h-10 px-3.5 rounded-xl border border-slate-300 text-xs font-bold text-slate-600 cursor-pointer"
                          >
                            Voltar
                          </button>
                          <button
                            type="submit"
                            className="flex-1 h-10 rounded-xl bg-[#00A884] hover:bg-[#008f70] text-white text-sm font-extrabold cursor-pointer"
                          >
                            Ver Resumo
                          </button>
                        </div>
                      </form>
                    </div>
                  )}

                  {/* TURNO 7: RESUMO FINAL ÚNICO */}
                  {guidedStep === 'revisao' && selectedProduct && (
                    <div className="rounded-2xl bg-white border border-[#00A884]/60 p-3.5 space-y-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5">
                          <ShoppingBag className="w-4 h-4 text-[#075E54]" />
                          <p className="text-sm font-extrabold text-slate-900">
                            Resumo do seu Pedido
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={handleGuidedSwitchAddress}
                          className="text-[11px] font-bold text-[#075E54] underline cursor-pointer"
                        >
                          Trocar endereço
                        </button>
                      </div>

                      <div className="rounded-xl bg-[#F4F7F5] border border-emerald-100 p-3 text-xs space-y-1.5 text-slate-700">
                        <p>
                          <strong className="text-slate-900">Cliente:</strong> {guidedNome} ·{' '}
                          <span className="font-mono">
                            {formatNormalizedBrazilianPhone(guidedTelefone) || guidedTelefone}
                          </span>
                        </p>
                        <div className="flex items-center justify-between gap-2">
                          <div className="min-w-0">
                            <strong className="text-slate-900">Item:</strong>{' '}
                            {selectedProduct.nome}
                          </div>
                          <div className="inline-flex items-center gap-1 bg-white border border-slate-200 rounded-full px-1 py-0.5 shrink-0">
                            <button
                              type="button"
                              aria-label="Diminuir quantidade"
                              onClick={() => setGuidedQty((q) => Math.max(1, q - 1))}
                              className="w-6 h-6 rounded-full flex items-center justify-center text-slate-700 hover:bg-slate-100 cursor-pointer"
                            >
                              <Minus className="w-3 h-3" />
                            </button>
                            <span className="w-5 text-center font-mono-num font-bold text-slate-900">
                              {guidedQty}
                            </span>
                            <button
                              type="button"
                              aria-label="Aumentar quantidade"
                              onClick={() => setGuidedQty((q) => q + 1)}
                              className="w-6 h-6 rounded-full flex items-center justify-center text-[#075E54] hover:bg-emerald-50 cursor-pointer"
                            >
                              <Plus className="w-3 h-3" />
                            </button>
                          </div>
                        </div>
                        <p>
                          <strong className="text-slate-900">Endereço:</strong>{' '}
                          {guidedRua}, {guidedSemNumero ? 'S/N' : guidedNumero}
                          {guidedComplemento.trim() ? ` — ${guidedComplemento.trim()}` : ''}
                          {' · '}{guidedBairro}
                          {guidedCidade.trim() ? `, ${guidedCidade.trim()}` : ''}
                        </p>
                        <div className="pt-1.5 border-t border-emerald-200/70 space-y-0.5">
                          <p className="flex justify-between">
                            <span>Produtos:</span>
                            <span className="font-mono-num">
                              {formatBRL(selectedProduct.preco_venda * guidedQty)}
                            </span>
                          </p>
                          <p className="flex justify-between">
                            <span>Taxa de entrega:</span>
                            <span className="font-mono-num">
                              {formatBRL(guidedDeliveryFee)}
                            </span>
                          </p>
                          <p className="flex justify-between text-sm font-extrabold text-[#075E54] pt-0.5">
                            <span>Total:</span>
                            <span className="font-mono-num">
                              {formatBRL(
                                selectedProduct.preco_venda * guidedQty + guidedDeliveryFee
                              )}
                            </span>
                          </p>
                        </div>
                      </div>

                      {/* Pagamento inline: Pix "Mais rápido" pré-marcado, troca em 1 toque */}
                      <div className="grid grid-cols-3 gap-1.5">
                        {(
                          [
                            { id: 'pix', label: 'Pix', badge: 'Mais rápido' },
                            { id: 'cartao', label: 'Cartão' },
                            { id: 'dinheiro', label: 'Dinheiro' },
                          ] as Array<{ id: 'pix' | 'cartao' | 'dinheiro'; label: string; badge?: string }>
                        ).map((pm) => {
                          const active = (guidedPagamento || 'pix') === pm.id;
                          return (
                            <button
                              key={pm.id}
                              type="button"
                              onClick={() => setGuidedPagamento(pm.id)}
                              className={`py-1.5 px-1 rounded-xl border text-center cursor-pointer transition-colors ${
                                active
                                  ? 'bg-[#075E54] text-white border-[#075E54]'
                                  : 'bg-slate-50 border-slate-300 text-slate-700'
                              }`}
                            >
                              <span className="block text-xs font-extrabold">{pm.label}</span>
                              {pm.badge && (
                                <span
                                  className={`block text-[9px] font-bold uppercase ${
                                    active ? 'text-emerald-200' : 'text-[#075E54]'
                                  }`}
                                >
                                  {pm.badge}
                                </span>
                              )}
                            </button>
                          );
                        })}
                      </div>

                      {reviewErrors.length > 0 && (
                        <div className="p-2.5 rounded-xl bg-rose-50 border border-rose-200 space-y-1.5 text-xs text-rose-900">
                          <div className="flex flex-wrap gap-1.5">
                            {reviewErrors.map((err) => (
                              <button
                                key={err.key}
                                type="button"
                                onClick={() =>
                                  jumpToValidationIssue(
                                    err.step,
                                    err.focusField,
                                    `Complete o campo: ${err.label}.`
                                  )
                                }
                                className="px-2 py-1 rounded-lg bg-white border border-rose-300 text-[11px] font-bold text-rose-800 cursor-pointer"
                              >
                                {err.label} →
                              </button>
                            ))}
                          </div>
                        </div>
                      )}

                      {showEditMenu && (
                        <div className="flex flex-wrap gap-1.5 p-2 rounded-xl bg-slate-50 border border-slate-200">
                          {[
                            { label: 'WhatsApp', step: 'telefone' as GuidedStep, focus: 'telefone' },
                            { label: 'Nome', step: 'nome' as GuidedStep, focus: 'nome' },
                            { label: 'Produto/Kit', step: 'produto' as GuidedStep, focus: 'produto' },
                            { label: 'Cidade/Rua/Nº', step: 'cidade_rua_numero' as GuidedStep, focus: 'rua' },
                            { label: 'Complemento', step: 'complemento' as GuidedStep, focus: 'complemento' },
                            { label: 'Bairro', step: 'bairro_pagamento' as GuidedStep, focus: 'bairro' },
                          ].map((opt) => (
                            <button
                              key={`${opt.step}-${opt.focus}`}
                              type="button"
                              onClick={() => {
                                setShowEditMenu(false);
                                jumpToValidationIssue(opt.step, opt.focus);
                              }}
                              className="h-7 px-2.5 rounded-lg bg-white border border-slate-300 text-[11px] font-semibold text-slate-700 cursor-pointer"
                            >
                              Editar {opt.label}
                            </button>
                          ))}
                        </div>
                      )}

                      <div className="flex gap-2">
                        <button
                          type="button"
                          disabled={submittingOrder}
                          onClick={() => setShowEditMenu((v) => !v)}
                          className="h-11 px-3.5 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-xs font-bold text-slate-700 cursor-pointer inline-flex items-center gap-1"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                          Corrigir
                        </button>
                        <button
                          type="button"
                          disabled={submittingOrder}
                          onClick={() => void handleGuidedFinalSubmit()}
                          className="flex-1 h-11 rounded-xl bg-[#00A884] hover:bg-[#008f70] text-white text-xs sm:text-sm font-extrabold cursor-pointer disabled:opacity-60"
                        >
                          {submittingOrder
                            ? 'Confirmando...'
                            : 'Sim, confirmar pedido'}
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* CONFIRMED ORDER SUCCESS CARD */}
              {confirmedOrder && (
                <div className="p-3.5 rounded-2xl bg-white border border-emerald-300 shadow-sm space-y-2.5">
                  <div className="flex items-start gap-2.5">
                    <div className="w-8 h-8 rounded-full bg-[#00A884] text-white flex items-center justify-center shrink-0">
                      <CheckCircle2 className="w-4 h-4" />
                    </div>
                    <div className="min-w-0">
                      <h2 className="text-sm font-extrabold text-slate-900">
                        Pedido Confirmado!
                      </h2>
                      {confirmedOrder.pedido_id && (
                        <p className="text-[11px] font-mono-num text-emerald-700">
                          Código: #{confirmedOrder.pedido_id.slice(0, 8)}
                        </p>
                      )}
                    </div>
                  </div>

                  <div className="p-2.5 rounded-xl bg-[#F0F2F5] text-xs space-y-1 text-slate-700">
                    <p>
                      <span className="text-slate-500">Produto:</span>{' '}
                      <strong className="text-slate-900">
                        {confirmedOrder.quantidade}x {confirmedOrder.produto_nome}
                      </strong>{' '}
                      ({formatBRL(confirmedOrder.valor_produtos)})
                    </p>
                    <p>
                      <span className="text-slate-500">Cliente:</span>{' '}
                      <strong className="text-slate-900">
                        {confirmedOrder.cliente_nome}
                      </strong>{' '}
                      · {confirmedOrder.cliente_telefone}
                    </p>
                    <p>
                      <span className="text-slate-500">Entrega:</span>{' '}
                      {confirmedOrder.endereco} — {confirmedOrder.bairro} (
                      {formatBRL(confirmedOrder.taxa_entrega)})
                    </p>
                    <p>
                      <span className="text-slate-500">Pagamento:</span>{' '}
                      <strong className="text-slate-900">
                        {PAYMENT_LABELS[confirmedOrder.forma_pagamento] ||
                          confirmedOrder.forma_pagamento}
                      </strong>
                    </p>
                    <p className="pt-1 text-sm font-extrabold font-mono-num text-[#075E54]">
                      Total: {formatBRL(confirmedOrder.valor_total)}
                    </p>
                  </div>

                  <div className="flex flex-col sm:flex-row flex-wrap gap-2">
                    {!embedded && targetStoreSlug && confirmedOrder.pedido_id && (
                      <a
                        href={
                          buildStoreTrackerUrl(
                            confirmedOrder.pedido_id,
                            confirmedOrder.cliente_telefone,
                            confirmedTrackingToken
                          ) || `/loja/${encodeURIComponent(targetStoreSlug)}?tab=acompanhar`
                        }
                        onClick={(e) => {
                          e.preventDefault();
                          redirectToStoreTracker(
                            confirmedOrder.pedido_id,
                            confirmedOrder.cliente_telefone,
                            confirmedTrackingToken
                          );
                        }}
                        className="flex-1 h-10 px-3 rounded-xl bg-[#075E54] hover:bg-[#054c44] text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-colors"
                      >
                        <ShoppingBag className="w-4 h-4" />
                        Acompanhar pedido na loja
                      </a>
                    )}
                    {whatsappUrl && (
                      <a
                        href={whatsappUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="flex-1 h-10 px-3 rounded-xl bg-[#00A884] hover:bg-[#008f70] text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-colors"
                      >
                        <MessageCircle className="w-4 h-4" />
                        Enviar no WhatsApp da Loja
                      </a>
                    )}
                    <button
                      type="button"
                      onClick={() => void initConversation(true)}
                      className="h-10 px-3 rounded-xl border border-slate-300 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
                    >
                      Novo Pedido
                    </button>
                  </div>
                </div>
              )}

              <div ref={messagesEndRef} />
            </>
          )}
        </div>

        {/* Sticky Bottom Footer: Hidden completely whenever an interactive card/form is active */}
        {!loading && !loadError && conversa?.status === 'finalizada' && !confirmedOrder ? (
          <div className="sticky bottom-0 z-20 shrink-0 bg-[#EFEAE2] px-3 py-2.5 pb-[max(0.625rem,env(safe-area-inset-bottom))] border-t border-black/10 flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-slate-600">
              Atendimento encerrado
            </span>
            <button
              type="button"
              onClick={() => void initConversation(true)}
              className="h-9 px-3.5 rounded-full bg-[#00A884] hover:bg-[#008f70] text-white text-xs font-bold cursor-pointer shrink-0 transition-colors"
            >
              Nova Conversa
            </button>
          </div>
        ) : !loading && !loadError && !hasActiveInteractiveCard ? (
          <form
            onSubmit={handleSendUserMessage}
            className="sticky bottom-0 z-20 shrink-0 bg-[#EFEAE2] px-2.5 py-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] flex items-center gap-2"
          >
            <input
              type="text"
              disabled={sendingAi || submittingOrder}
              value={inputText}
              onChange={(e) => setInputText(e.target.value)}
              placeholder="Mensagem"
              className="flex-1 min-w-0 h-10 bg-white rounded-full px-4 py-2 text-base text-slate-800 placeholder:text-slate-400 shadow-sm outline-none border border-transparent focus:border-[#00A884]/40"
            />
            <button
              type="submit"
              disabled={!inputText.trim() || sendingAi || submittingOrder}
              aria-label="Enviar mensagem"
              className="bg-[#00A884] hover:bg-[#008f70] text-white w-10 h-10 rounded-full inline-flex items-center justify-center cursor-pointer disabled:opacity-50 shrink-0 shadow-sm transition-colors"
            >
              <Send className="w-4 h-4 translate-x-[1px]" />
            </button>
          </form>
        ) : (
          <div className="shrink-0 pb-[env(safe-area-inset-bottom)] bg-[#EFEAE2]" />
        )}
      </div>
    </div>
  );
};
