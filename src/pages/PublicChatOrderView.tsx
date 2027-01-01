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
  PublicChatCreatedOrderResult,
  resolveDeliveryFeeForBairro,
  sanitizeMediaUrl,
  SellerChatLinkItem,
  TaxaEntregaBairro,
} from '../lib/publicChatApi';
import {
  CustomerAddress,
  fetchCustomerAccount,
  matchServedCityOption,
  mergeCustomerAddresses,
  normalizeCityComparisonKey,
  readCachedStoreSession,
  readScopedCustomerAddresses,
  resolveCustomerAddressKey,
} from '../lib/customerAccountApi';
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
  | 'nome'
  | 'telefone'
  | 'produto'
  | 'rua'
  | 'numero'
  | 'complemento'
  | 'bairro_cidade'
  | 'revisao'
  | 'concluido';

const GUIDED_STEPPER_ITEMS: Array<{
  key: GuidedStep;
  label: string;
  num: number;
}> = [
  { key: 'nome', label: 'Nome', num: 1 },
  { key: 'telefone', label: 'Telefone', num: 2 },
  { key: 'produto', label: 'Produto', num: 3 },
  { key: 'rua', label: 'Rua', num: 4 },
  { key: 'numero', label: 'Número', num: 5 },
  { key: 'complemento', label: 'Compl.', num: 6 },
  { key: 'bairro_cidade', label: 'Bairro', num: 7 },
  { key: 'revisao', label: 'Confirmar', num: 8 },
];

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
  'Oi, tudo bem? 😊 Como você está? Para começar seu atendimento, qual é o seu nome?';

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

  // Guided Interactive Flow State (sequencial: nome -> telefone -> produto -> rua -> numero -> complemento -> bairro_cidade -> revisao -> concluido)
  const [guidedStep, setGuidedStep] = useState<GuidedStep>('nome');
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
  const [guidedPagamento, setGuidedPagamento] = useState<'pix' | 'dinheiro' | 'cartao' | ''>('');
  const [guidedStepError, setGuidedStepError] = useState<string | null>(null);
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
      setGuidedStep('nome');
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
      setGuidedPagamento('');
      setGuidedStepError(null);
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
    if (guidedNome.trim()) {
      setGuidedStep('produto');
      appendMessage(
        'assistant',
        `Prazer, ${guidedNome.trim().split(/\s+/)[0]}! 😊 Escolha o kit ou produto desejado abaixo 👇`
      );
    } else {
      setGuidedStep('nome');
      appendMessage('assistant', GUIDED_WELCOME_MESSAGE);
    }
  }, [appendMessage, guidedNome]);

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

  // Passo 1: Nome -> Passo 2: Telefone
  const handleGuidedConfirmNome = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = guidedNome.trim();
    if (!cleanName) return;
    setGuidedNome(cleanName);
    const firstName = cleanName.split(/\s+/)[0];
    void appendAndPersistMessage('user', cleanName, { clienteNome: cleanName });
    appendMessage(
      'assistant',
      `Prazer, ${firstName}! 😊 Qual é o seu WhatsApp com DDD?`
    );
    setGuidedStep('telefone');
  };

  // Passo 2: Telefone -> Passo 3: Produto
  const handleGuidedConfirmTelefone = (e: React.FormEvent) => {
    e.preventDefault();
    const normalized = normalizeBrazilianPhone(guidedTelefone);
    if (normalized.length < 10) return;
    const formatted = formatBrazilianPhoneMask(normalized);
    setGuidedTelefone(formatted);
    void appendAndPersistMessage('user', formatted, {
      clienteNome: guidedNome.trim(),
      clienteTelefone: normalized,
    });
    appendMessage(
      'assistant',
      'Ótimo! Agora toque no kit ou produto que você deseja pedir:'
    );
    setGuidedStep('produto');
  };

  // Passo 3: Produto/Kit clicado -> Passo 4: Rua / Avenida
  const handleGuidedSelectProduct = (prod: CatalogoPublicoChatItem) => {
    setSelectedProductId(prod.id);
    setGuidedQty(1);
    appendMessage('user', `Quero o ${prod.nome} (${formatBRL(prod.preco_venda)})`);
    appendMessage('assistant', 'Qual é o nome da sua rua ou avenida? (sem o número)');
    setGuidedStep('rua');
  };

  // Passo 4: Rua / Avenida -> Passo 5: Número
  const handleGuidedRuaChange = (rawVal: string) => {
    const parsed = splitStreetAndNumber(rawVal);
    if (parsed.number) {
      setGuidedRua(parsed.street);
      setGuidedNumero(parsed.number);
      setGuidedSemNumero(false);
      setGuidedStreetSplitHint(
        `Número ${parsed.number} separado automaticamente para a próxima etapa!`
      );
      return;
    }
    setGuidedRua(rawVal);
    if (guidedStreetSplitHint && !rawVal.includes(',')) {
      setGuidedStreetSplitHint(null);
    }
  };

  const handleGuidedConfirmRua = (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = splitStreetAndNumber(guidedRua);
    const cleanRua = parsed.street.trim();
    if (!cleanRua) return;
    if (parsed.number) {
      setGuidedNumero(parsed.number);
      setGuidedSemNumero(false);
      setGuidedStreetSplitHint(
        `Número ${parsed.number} separado automaticamente!`
      );
    }
    setGuidedRua(cleanRua);
    appendMessage('user', cleanRua);
    appendMessage('assistant', 'Qual é o número da casa ou imóvel?');
    setGuidedStep('numero');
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

  // Passo 5: Número (somente dígitos ou S/N) -> Passo 6: Complemento (opcional)
  const handleGuidedConfirmNumero = (e: React.FormEvent) => {
    e.preventDefault();
    const digitsOnly = guidedNumero.replace(/\D/g, '');
    if (!guidedSemNumero && !digitsOnly) return;
    const displayNum = guidedSemNumero ? 'S/N' : digitsOnly;
    setGuidedNumero(guidedSemNumero ? '' : digitsOnly);
    setGuidedStepError(null);
    appendMessage('user', guidedSemNumero ? 'Sem número (S/N)' : `Nº ${displayNum}`);
    appendMessage(
      'assistant',
      'Algum complemento ou ponto de referência? (Bloco, Apto, Casa — opcional)'
    );
    setGuidedStep('complemento');
  };

  // Passo 6: Complemento -> Passo 7: Bairro / Cidade / Pagamento
  const handleGuidedConfirmComplemento = (e: React.FormEvent, skip = false) => {
    e.preventDefault();
    const cleanComp = skip ? '' : guidedComplemento.trim();
    setGuidedComplemento(cleanComp);
    setGuidedStepError(null);
    appendMessage('user', cleanComp || 'Sem complemento');
    appendMessage('assistant', 'Selecione abaixo a cidade, o bairro e a forma de pagamento:');
    setGuidedStep('bairro_cidade');
  };

  // Passo 7: Bairro / Cidade / Pagamento -> Passo 8: Revisão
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
      setGuidedStepError('Selecione sua cidade para continuar.');
      activeStepCardRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      return;
    }
    if (!cleanBairro) {
      setGuidedStepError('Informe ou selecione o seu bairro para calcular a entrega.');
      if (bairroInputRef.current) {
        bairroInputRef.current.scrollIntoView({ behavior: 'smooth', block: 'center' });
        bairroInputRef.current.focus();
      } else {
        bairroSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
      return;
    }
    if (!guidedPagamento) {
      setGuidedStepError('Escolha uma forma de pagamento (Pix, Dinheiro ou Cartão) para continuar.');
      paymentSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      return;
    }
    if (normalizedTel.length < 10) {
      jumpToValidationIssue('telefone', 'telefone', 'Informe um WhatsApp válido com DDD.');
      return;
    }

    const fee = resolveDeliveryFeeForBairro(
      cleanBairro,
      taxas,
      config.taxa_entrega_padrao_fallback
    );

    const summaryParts = [
      `Cidade: ${cleanCidade}`,
      `Bairro: ${cleanBairro}`,
      `Pagamento: ${PAYMENT_LABELS[guidedPagamento] || guidedPagamento}`,
      `Taxa: ${formatBRL(fee)}`,
    ];

    void appendAndPersistMessage('user', summaryParts.join(' · '), {
      clienteNome: guidedNome.trim(),
      clienteTelefone: normalizedTel,
    });
    appendMessage('assistant', 'Seus dados estão certos? Posso confirmar seu pedido?');
    setShowEditMenu(false);
    setReviewErrors([]);
    setGuidedStep('revisao');
  };

  // Passo 8: Confirmação final -> valida todos os campos obrigatórios antes de gravar no Supabase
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
    if (!cleanName) {
      issues.push({ key: 'nome', label: 'Nome completo', step: 'nome', focusField: 'nome' });
    }
    if (normalizedTel.length < 10) {
      issues.push({
        key: 'telefone',
        label: 'WhatsApp válido com DDD',
        step: 'telefone',
        focusField: 'telefone',
      });
    }
    if (!selectedProduct || qty < 1) {
      issues.push({
        key: 'produto',
        label: 'Produto / quantidade',
        step: 'produto',
        focusField: 'produto',
      });
    }
    if (!cleanRua) {
      issues.push({ key: 'rua', label: 'Nome da rua / avenida', step: 'rua', focusField: 'rua' });
    }
    if (!cleanNumero) {
      issues.push({
        key: 'numero',
        label: 'Número do imóvel (ou marque S/N)',
        step: 'numero',
        focusField: 'numero',
      });
    }
    if (guidedOutraCidade || !cleanCidade) {
      issues.push({
        key: 'cidade',
        label: 'Cidade atendida',
        step: 'bairro_cidade',
        focusField: 'cidade',
      });
    }
    if (!cleanBairro) {
      issues.push({
        key: 'bairro',
        label: 'Bairro obrigatório',
        step: 'bairro_cidade',
        focusField: 'bairro',
      });
    }
    if (!guidedPagamento) {
      issues.push({
        key: 'pagamento',
        label: 'Forma de pagamento (Pix, Dinheiro ou Cartão)',
        step: 'bairro_cidade',
        focusField: 'pagamento',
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

    if (!selectedProduct || !guidedPagamento) return;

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
      p_forma_pagamento: guidedPagamento,
      p_slug_vendedor: slugVendedor,
      p_vendedor_id: null,
      p_observacoes: obsParaRpc || null,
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
      forma_pagamento: guidedPagamento,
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

        {/* Stepper compacto do fluxo guiado (sempre visível para mostrar etapa atual e próximas) */}
        {!loading &&
          !loadError &&
          engineMode === 'guided' &&
          !confirmedOrder &&
          !isHumanModeActive && (
            <nav
              aria-label="Progresso do pedido"
              className="shrink-0 bg-white/95 border-b border-emerald-900/10 px-2.5 py-2 overflow-x-auto"
            >
              <ol className="flex items-center gap-1 min-w-max mx-auto justify-start sm:justify-center">
                {(() => {
                  const activeIdx = GUIDED_STEPPER_ITEMS.findIndex(
                    (s) => s.key === guidedStep
                  );
                  return GUIDED_STEPPER_ITEMS.map((step, idx) => {
                    const isDone = idx < activeIdx;
                    const isActive = idx === activeIdx;
                    return (
                      <li key={step.key} className="flex items-center gap-1">
                        <span
                          className={`inline-flex items-center gap-1 px-2 py-1 rounded-full text-[10px] font-bold transition-colors ${
                            isActive
                              ? 'bg-[#075E54] text-white shadow-xs'
                              : isDone
                                ? 'bg-[#DCFCE7] text-[#166534]'
                                : 'bg-slate-100 text-slate-400'
                          }`}
                        >
                          <span
                            className={`w-3.5 h-3.5 rounded-full inline-flex items-center justify-center text-[9px] font-extrabold ${
                              isActive
                                ? 'bg-white/25 text-white'
                                : isDone
                                  ? 'bg-[#00A884] text-white'
                                  : 'bg-slate-200 text-slate-500'
                            }`}
                          >
                            {isDone ? '✓' : step.num}
                          </span>
                          <span>{step.label}</span>
                        </span>
                        {idx < GUIDED_STEPPER_ITEMS.length - 1 && (
                          <span
                            className={`w-2 h-px ${
                              isDone ? 'bg-[#00A884]' : 'bg-slate-200'
                            }`}
                            aria-hidden="true"
                          />
                        )}
                      </li>
                    );
                  });
                })()}
              </ol>
            </nav>
          )}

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

              {/* INTERACTIVE SEQUENTIAL GUIDED CARDS (centralizados na tela, sem forçar rolagem até o rodapé) */}
              {engineMode === 'guided' && !confirmedOrder && !isHumanModeActive && (
                <div
                  className={`min-h-full flex flex-col ${
                    guidedStep === 'produto' || guidedStep === 'revisao'
                      ? 'justify-start sm:justify-center py-2'
                      : 'justify-center py-4'
                  }`}
                >
                  <div ref={activeStepCardRef} className="w-full max-w-md mx-auto space-y-3">
                    {/* PASSO 1: NOME */}
                    {guidedStep === 'nome' && (
                      <form
                        onSubmit={handleGuidedConfirmNome}
                        className="p-5 rounded-3xl bg-white border border-slate-200/90 shadow-md space-y-3.5"
                      >
                        <div className="space-y-1 text-center">
                          <span className="inline-block px-2.5 py-0.5 rounded-full bg-emerald-50 text-[#075E54] text-[10px] font-extrabold uppercase tracking-wider">
                            Etapa 1 de 8 · Nome
                          </span>
                          <h2 className="text-base font-extrabold text-slate-900">
                            Oi! Para começar, qual é o seu nome?
                          </h2>
                          <p className="text-[11px] text-slate-500">
                            Próximo passo: seu WhatsApp com DDD
                          </p>
                        </div>
                        <input
                          ref={nomeInputRef}
                          type="text"
                          required
                          autoFocus
                          placeholder="Digite seu nome completo"
                          value={guidedNome}
                          onChange={(e) => {
                            setGuidedNome(e.target.value);
                            if (guidedStepError) setGuidedStepError(null);
                          }}
                          className="w-full h-12 px-4 bg-slate-50 border border-slate-300 rounded-xl text-base text-slate-800 outline-none focus:border-[#00A884] focus:bg-white"
                        />
                        {guidedStepError && guidedStep === 'nome' && (
                          <p className="text-xs font-semibold text-rose-700 bg-rose-50 border border-rose-200 rounded-lg px-2.5 py-1.5">
                            {guidedStepError}
                          </p>
                        )}
                        <button
                          type="submit"
                          disabled={!guidedNome.trim()}
                          className="w-full h-11 rounded-xl bg-[#00A884] hover:bg-[#008f70] text-white text-sm font-extrabold cursor-pointer disabled:opacity-50 transition-colors"
                        >
                          Continuar → Telefone
                        </button>
                      </form>
                    )}

                    {/* PASSO 2: TELEFONE / WHATSAPP */}
                    {guidedStep === 'telefone' && (
                      <form
                        onSubmit={handleGuidedConfirmTelefone}
                        className="p-5 rounded-3xl bg-white border border-slate-200/90 shadow-md space-y-3.5"
                      >
                        <div className="space-y-1 text-center">
                          <span className="inline-block px-2.5 py-0.5 rounded-full bg-emerald-50 text-[#075E54] text-[10px] font-extrabold uppercase tracking-wider">
                            Etapa 2 de 8 · Telefone
                          </span>
                          <h2 className="text-base font-extrabold text-slate-900">
                            Qual é o seu WhatsApp com DDD?
                          </h2>
                          <p className="text-[11px] text-slate-500">
                            Pode colar direto do WhatsApp (+55 41 99914-5829)
                          </p>
                        </div>
                        <div className="space-y-1.5">
                          <input
                            ref={telefoneInputRef}
                            type="tel"
                            required
                            autoFocus
                            inputMode="tel"
                            placeholder="(41) 99914-5829"
                            value={guidedTelefone}
                            onChange={(e) => {
                              setGuidedTelefone(formatBrazilianPhoneMask(e.target.value));
                              if (guidedStepError) setGuidedStepError(null);
                            }}
                            onBlur={() =>
                              setGuidedTelefone((prev) =>
                                formatNormalizedBrazilianPhone(prev)
                              )
                            }
                            className="w-full h-12 px-4 bg-slate-50 border border-slate-300 rounded-xl text-base font-mono text-slate-800 outline-none focus:border-[#00A884] focus:bg-white"
                          />
                          {guidedStepError && guidedStep === 'telefone' && (
                            <p className="text-xs font-semibold text-rose-700 bg-rose-50 border border-rose-200 rounded-lg px-2.5 py-1.5">
                              {guidedStepError}
                            </p>
                          )}
                          {normalizeBrazilianPhone(guidedTelefone).length === 11 && (
                            <p className="text-[11px] font-semibold text-[#166534] bg-[#DCFCE7]/60 border border-[#86EFAC] rounded-lg px-2.5 py-1.5 text-center">
                              Será salvo como:{' '}
                              <strong className="font-mono">
                                {formatNormalizedBrazilianPhone(guidedTelefone)}
                              </strong>
                            </p>
                          )}
                        </div>
                        <div className="flex gap-2">
                          <button
                            type="button"
                            onClick={() => setGuidedStep('nome')}
                            className="h-11 px-4 rounded-xl border border-slate-300 text-xs font-bold text-slate-600 cursor-pointer"
                          >
                            Voltar
                          </button>
                          <button
                            type="submit"
                            disabled={normalizeBrazilianPhone(guidedTelefone).length < 10}
                            className="flex-1 h-11 rounded-xl bg-[#00A884] hover:bg-[#008f70] text-white text-sm font-extrabold cursor-pointer disabled:opacity-50"
                          >
                            Continuar → Produto
                          </button>
                        </div>
                      </form>
                    )}

                    {/* PASSO 3: PRODUTOS / KITS CLICÁVEIS COM IMAGEM */}
                    {guidedStep === 'produto' && (
                      <div className="p-4 rounded-3xl bg-white border border-slate-200/90 shadow-md space-y-3">
                        <div className="flex items-center justify-between gap-2">
                          <div>
                            <span className="inline-block px-2 py-0.5 rounded-full bg-emerald-50 text-[#075E54] text-[10px] font-extrabold uppercase tracking-wider">
                              Etapa 3 de 8 · Produto
                            </span>
                            <h2 className="text-sm font-extrabold text-slate-900 mt-1 flex items-center gap-1.5">
                              <Package className="w-4 h-4 text-[#075E54]" />
                              Toque no kit ou produto desejado
                            </h2>
                          </div>
                          <button
                            type="button"
                            onClick={() => setGuidedStep('telefone')}
                            className="text-[11px] font-semibold text-slate-500 hover:text-slate-700 cursor-pointer shrink-0"
                          >
                            ← Telefone
                          </button>
                        </div>

                        {catalogo.length === 0 ? (
                          <p className="text-xs text-slate-600 bg-slate-50 border border-slate-200 rounded-xl p-3">
                            Nenhum produto ativo foi encontrado para esta loja no momento.
                          </p>
                        ) : (
                          <div className="grid grid-cols-1 gap-2.5">
                            {catalogo.map((prod) => {
                              const isKit = prod.tipo_produto === 'kit';
                              const kitQty = Math.max(1, Number(prod.quantidade_por_kit) || 1);
                              const hasPhoto =
                                Boolean(prod.imagem_url) && !productImgErrors[prod.id];

                              return (
                                <button
                                  key={prod.id}
                                  type="button"
                                  onClick={() => handleGuidedSelectProduct(prod)}
                                  className="w-full rounded-2xl border border-emerald-200/90 bg-[#F8FBF9] hover:border-[#00A884] hover:bg-[#E7FCEB] active:scale-[0.99] transition-all overflow-hidden text-left shadow-xs cursor-pointer flex items-stretch"
                                >
                                  <div className="w-24 h-24 sm:w-28 sm:h-28 shrink-0 bg-slate-100 flex items-center justify-center overflow-hidden border-r border-emerald-100">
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
                                      <div className="flex flex-col items-center justify-center text-slate-400 gap-1">
                                        <Package className="w-7 h-7" />
                                        <span className="text-[10px] font-bold uppercase tracking-wide">
                                          {isKit ? `Kit ${kitQty}un` : 'Produto'}
                                        </span>
                                      </div>
                                    )}
                                  </div>

                                  <div className="flex-1 min-w-0 p-3 flex flex-col justify-between gap-1">
                                    <div className="space-y-1">
                                      <p className="text-sm font-extrabold text-slate-900 leading-snug line-clamp-2">
                                        {prod.nome}
                                      </p>
                                      {(prod.variacao || prod.descricao || isKit) && (
                                        <p className="text-[11px] text-slate-600 line-clamp-2">
                                          {prod.variacao ||
                                            prod.descricao ||
                                            `Kit com ${kitQty} unidades`}
                                        </p>
                                      )}
                                    </div>

                                    <div className="flex items-center justify-between gap-2 pt-1">
                                      <strong className="font-mono-num text-base font-extrabold text-[#075E54]">
                                        {formatBRL(prod.preco_venda)}
                                      </strong>
                                      <span className="px-2.5 py-1 rounded-full bg-[#00A884] text-white text-[11px] font-bold shrink-0">
                                        Escolher
                                      </span>
                                    </div>
                                  </div>
                                </button>
                              );
                            })}
                          </div>
                        )}

                        {supportWhatsappUrl ? (
                          <div className="pt-1 border-t border-slate-100">
                            <a
                              href={supportWhatsappUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="w-full h-10 px-3 rounded-xl border border-[#25D366]/60 bg-[#E7FCEB] hover:bg-[#D9FDD3] text-[#075E54] text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-colors"
                            >
                              <MessageCircle className="w-4 h-4 text-[#25D366]" />
                              Falar no WhatsApp
                            </a>
                          </div>
                        ) : !quickOrderOnly ? (
                          <div className="pt-1 border-t border-slate-100">
                            <button
                              type="button"
                              onClick={() => void handleRequestHumanClick()}
                              className="w-full h-10 px-3 rounded-xl border border-[#25D366]/60 bg-[#E7FCEB] hover:bg-[#D9FDD3] text-[#075E54] text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
                            >
                              <MessageCircle className="w-4 h-4 text-[#25D366]" />
                              Falar no WhatsApp
                            </button>
                          </div>
                        ) : null}
                      </div>
                    )}

                    {/* PASSO 4: RUA / AVENIDA (sem misturar com número) */}
                    {guidedStep === 'rua' && (
                      <form
                        onSubmit={handleGuidedConfirmRua}
                        className="p-5 rounded-3xl bg-white border border-slate-200/90 shadow-md space-y-3.5"
                      >
                        <div className="space-y-1 text-center">
                          <span className="inline-block px-2.5 py-0.5 rounded-full bg-emerald-50 text-[#075E54] text-[10px] font-extrabold uppercase tracking-wider">
                            Etapa 4 de 8 · Rua / Avenida
                          </span>
                          <h2 className="text-base font-extrabold text-slate-900 flex items-center justify-center gap-1.5">
                            <MapPin className="w-4 h-4 text-[#075E54]" />
                            Qual é o nome da rua ou avenida?
                          </h2>
                          <p className="text-[11px] text-slate-500">
                            Digite apenas o logradouro. O número vai no próximo campo.
                          </p>
                        </div>
                        {savedSessionAddresses.length > 0 && (
                          <div className="p-2.5 rounded-xl bg-emerald-50/70 border border-emerald-200 space-y-1.5">
                            <p className="text-[10px] font-extrabold uppercase tracking-wider text-[#075E54]">
                              Usar endereço salvo (sem alterar o principal)
                            </p>
                            <div className="flex flex-wrap gap-1.5">
                              {savedSessionAddresses.map((addr) => {
                                const isSel = selectedSavedAddressId === addr.id;
                                return (
                                  <button
                                    key={addr.id}
                                    type="button"
                                    onClick={() => applySavedAddressToGuided(addr)}
                                    className={`px-2.5 py-1 rounded-lg border text-[11px] font-bold cursor-pointer transition-colors ${
                                      isSel
                                        ? 'bg-[#075E54] text-white border-[#075E54]'
                                        : 'bg-white border-emerald-300 text-[#075E54] hover:bg-emerald-100'
                                    }`}
                                  >
                                    {addr.principal
                                      ? 'Endereço principal'
                                      : addr.apelido || 'Secundário'}
                                  </button>
                                );
                              })}
                              <button
                                type="button"
                                onClick={() => applySavedAddressToGuided('temp')}
                                className={`px-2.5 py-1 rounded-lg border text-[11px] font-bold cursor-pointer transition-colors ${
                                  selectedSavedAddressId === '__temp__'
                                    ? 'bg-[#075E54] text-white border-[#075E54]'
                                    : 'bg-white border-dashed border-emerald-400 text-[#075E54]'
                                }`}
                              >
                                + Outro endereço
                              </button>
                            </div>
                          </div>
                        )}
                        <input
                          ref={ruaInputRef}
                          type="text"
                          required
                          autoFocus
                          placeholder="Ex.: Rua das Flores"
                          value={guidedRua}
                          onChange={(e) => {
                            handleGuidedRuaChange(e.target.value);
                            if (guidedStepError) setGuidedStepError(null);
                          }}
                          className="w-full h-12 px-4 bg-slate-50 border border-slate-300 rounded-xl text-base text-slate-800 outline-none focus:border-[#00A884] focus:bg-white"
                        />
                        {guidedStepError && guidedStep === 'rua' && (
                          <p className="text-xs font-semibold text-rose-700 bg-rose-50 border border-rose-200 rounded-lg px-2.5 py-1.5">
                            {guidedStepError}
                          </p>
                        )}
                        {guidedStreetSplitHint && (
                          <p className="text-[11px] font-semibold text-[#166534] bg-[#DCFCE7]/60 border border-[#86EFAC] rounded-lg px-2.5 py-1.5 text-center">
                            {guidedStreetSplitHint}
                          </p>
                        )}
                        <div className="flex gap-2">
                          <button
                            type="button"
                            onClick={() => setGuidedStep('produto')}
                            className="h-11 px-4 rounded-xl border border-slate-300 text-xs font-bold text-slate-600 cursor-pointer"
                          >
                            Voltar
                          </button>
                          <button
                            type="submit"
                            disabled={!guidedRua.trim()}
                            className="flex-1 h-11 rounded-xl bg-[#00A884] hover:bg-[#008f70] text-white text-sm font-extrabold cursor-pointer disabled:opacity-50"
                          >
                            Continuar → Número
                          </button>
                        </div>
                      </form>
                    )}

                    {/* PASSO 5: NÚMERO (SOMENTE NÚMEROS OU S/N) */}
                    {guidedStep === 'numero' && (
                      <form
                        onSubmit={handleGuidedConfirmNumero}
                        className="p-5 rounded-3xl bg-white border border-slate-200/90 shadow-md space-y-3.5"
                      >
                        <div className="space-y-1 text-center">
                          <span className="inline-block px-2.5 py-0.5 rounded-full bg-emerald-50 text-[#075E54] text-[10px] font-extrabold uppercase tracking-wider">
                            Etapa 5 de 8 · Número
                          </span>
                          <h2 className="text-base font-extrabold text-slate-900">
                            Qual é o número da casa / imóvel?
                          </h2>
                          <p className="text-[11px] text-slate-500">
                            Apenas números. Se não tiver número, marque <strong>S/N</strong>.
                          </p>
                        </div>
                        <input
                          ref={numeroInputRef}
                          type="text"
                          inputMode="numeric"
                          pattern="[0-9]*"
                          disabled={guidedSemNumero}
                          required={!guidedSemNumero}
                          autoFocus={!guidedSemNumero}
                          placeholder={guidedSemNumero ? 'S/N (Sem número)' : 'Ex.: 208'}
                          value={guidedSemNumero ? '' : guidedNumero}
                          onChange={(e) => {
                            setGuidedNumero(e.target.value.replace(/\D/g, ''));
                            if (guidedStepError) setGuidedStepError(null);
                          }}
                          onPaste={(e) => {
                            e.preventDefault();
                            const digits = e.clipboardData
                              .getData('text')
                              .replace(/\D/g, '');
                            setGuidedNumero(digits);
                          }}
                          className="w-full h-12 px-4 bg-slate-50 border border-slate-300 rounded-xl text-base font-mono text-slate-800 outline-none focus:border-[#00A884] focus:bg-white disabled:opacity-60 disabled:bg-slate-100"
                        />
                        {guidedStepError && guidedStep === 'numero' && (
                          <p className="text-xs font-semibold text-rose-700 bg-rose-50 border border-rose-200 rounded-lg px-2.5 py-1.5">
                            {guidedStepError}
                          </p>
                        )}
                        <label className="flex items-center gap-2.5 px-3 py-2.5 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 cursor-pointer select-none">
                          <input
                            type="checkbox"
                            checked={guidedSemNumero}
                            onChange={(e) => {
                              const checked = e.target.checked;
                              setGuidedSemNumero(checked);
                              if (checked) setGuidedNumero('');
                            }}
                            className="w-4 h-4 accent-[#075E54] rounded"
                          />
                          <span className="text-xs font-bold text-slate-800">
                            S/N — Este endereço não possui número
                          </span>
                        </label>
                        <div className="flex gap-2">
                          <button
                            type="button"
                            onClick={() => setGuidedStep('rua')}
                            className="h-11 px-4 rounded-xl border border-slate-300 text-xs font-bold text-slate-600 cursor-pointer"
                          >
                            Voltar
                          </button>
                          <button
                            type="submit"
                            disabled={!guidedSemNumero && !guidedNumero.replace(/\D/g, '')}
                            className="flex-1 h-11 rounded-xl bg-[#00A884] hover:bg-[#008f70] text-white text-sm font-extrabold cursor-pointer disabled:opacity-50"
                          >
                            Continuar → Complemento
                          </button>
                        </div>
                      </form>
                    )}

                    {/* PASSO 6: COMPLEMENTO (OPCIONAL — SEPARADO DA RUA E NÚMERO) */}
                    {guidedStep === 'complemento' && (
                      <form
                        onSubmit={(e) => handleGuidedConfirmComplemento(e, false)}
                        className="p-5 rounded-3xl bg-white border border-slate-200/90 shadow-md space-y-3.5"
                      >
                        <div className="space-y-1 text-center">
                          <span className="inline-block px-2.5 py-0.5 rounded-full bg-emerald-50 text-[#075E54] text-[10px] font-extrabold uppercase tracking-wider">
                            Etapa 6 de 8 · Complemento (opcional)
                          </span>
                          <h2 className="text-base font-extrabold text-slate-900">
                            Bloco, Apartamento, Casa ou Referência?
                          </h2>
                          <p className="text-[11px] text-slate-500">
                            Enviado separado da rua e do número para facilitar a entrega.
                          </p>
                        </div>
                        <input
                          type="text"
                          autoFocus
                          placeholder="Ex.: Bloco B, Apto 302, portão verde"
                          value={guidedComplemento}
                          onChange={(e) => setGuidedComplemento(e.target.value)}
                          className="w-full h-12 px-4 bg-slate-50 border border-slate-300 rounded-xl text-base text-slate-800 outline-none focus:border-[#00A884] focus:bg-white"
                        />
                        <div className="flex gap-2">
                          <button
                            type="button"
                            onClick={() => setGuidedStep('numero')}
                            className="h-11 px-3.5 rounded-xl border border-slate-300 text-xs font-bold text-slate-600 cursor-pointer"
                          >
                            Voltar
                          </button>
                          <button
                            type="button"
                            onClick={(e) => handleGuidedConfirmComplemento(e, true)}
                            className="h-11 px-3.5 rounded-xl border border-slate-300 bg-slate-50 hover:bg-slate-100 text-xs font-bold text-slate-700 cursor-pointer"
                          >
                            Pular
                          </button>
                          <button
                            type="submit"
                            className="flex-1 h-11 rounded-xl bg-[#00A884] hover:bg-[#008f70] text-white text-sm font-extrabold cursor-pointer"
                          >
                            Continuar
                          </button>
                        </div>
                      </form>
                    )}

                    {/* PASSO 7: CIDADE (SELEÇÃO FECHADA) / BAIRRO / PAGAMENTO */}
                    {guidedStep === 'bairro_cidade' && (
                      <form
                        onSubmit={handleGuidedConfirmBairroCidade}
                        className="p-4 sm:p-5 rounded-3xl bg-white border border-slate-200/90 shadow-md space-y-3.5"
                      >
                        <div className="space-y-1 text-center">
                          <span className="inline-block px-2.5 py-0.5 rounded-full bg-emerald-50 text-[#075E54] text-[10px] font-extrabold uppercase tracking-wider">
                            Etapa 7 de 8 · Bairro e Cidade
                          </span>
                          <h2 className="text-base font-extrabold text-slate-900 flex items-center justify-center gap-1.5">
                            <MapPin className="w-4 h-4 text-[#075E54]" />
                            Onde vamos entregar?
                          </h2>
                        </div>

                        <div className="space-y-1.5">
                          <p className="text-xs font-bold text-slate-800">
                            Selecione sua cidade *
                          </p>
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
                                    // Rola suavemente para centralizar Bairro, Complemento e Pagamento na tela
                                    window.requestAnimationFrame(() => {
                                      window.setTimeout(() => {
                                        bairroSectionRef.current?.scrollIntoView({
                                          behavior: 'smooth',
                                          block: 'center',
                                        });
                                      }, 80);
                                    });
                                  }}
                                  className={`min-h-[38px] px-2.5 py-1.5 rounded-xl border text-xs font-bold text-center cursor-pointer transition-colors ${
                                    active
                                      ? 'bg-[#075E54] text-white border-[#075E54] shadow-xs'
                                      : 'bg-slate-50 border-slate-300 text-slate-700 hover:border-[#00A884] hover:bg-[#E7FCEB]'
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
                              className={`min-h-[38px] px-2.5 py-1.5 rounded-xl border text-xs font-bold text-center cursor-pointer transition-colors ${
                                guidedOutraCidade
                                  ? 'bg-amber-600 text-white border-amber-600 shadow-xs'
                                  : 'bg-amber-50 border-amber-300 text-amber-800 hover:bg-amber-100'
                              }`}
                            >
                              Outra cidade
                            </button>
                          </div>
                        </div>

                        {guidedOutraCidade ? (
                          <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-300 space-y-2.5">
                            <div className="flex items-start gap-2 text-amber-900">
                              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-600" />
                              <p className="text-xs leading-relaxed font-semibold">
                                Essa cidade não está na nossa área de entrega automática no momento. Fale com nossa equipe no WhatsApp para consultar disponibilidade!
                              </p>
                            </div>
                            {otherCityWhatsappUrl ? (
                              <a
                                href={otherCityWhatsappUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="w-full h-10 px-3 rounded-xl bg-[#25D366] hover:opacity-95 text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 shadow-xs transition-opacity"
                              >
                                <MessageCircle className="w-4 h-4" />
                                Falar no WhatsApp
                              </a>
                            ) : !quickOrderOnly ? (
                              <button
                                type="button"
                                onClick={() => void handleRequestHumanClick()}
                                className="w-full h-10 px-3 rounded-xl bg-[#25D366] hover:opacity-95 text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 shadow-xs cursor-pointer transition-opacity"
                              >
                                <MessageCircle className="w-4 h-4" />
                                Falar no WhatsApp
                              </button>
                            ) : (
                              <p className="text-[11px] font-semibold text-amber-800 bg-white/70 rounded-lg px-2.5 py-2 border border-amber-200">
                                WhatsApp da loja não configurado no momento.
                              </p>
                            )}
                            <button
                              type="button"
                              onClick={() => setGuidedStep('complemento')}
                              className="w-full h-9 rounded-xl border border-slate-300 bg-white text-xs font-semibold text-slate-600 cursor-pointer"
                            >
                              Voltar
                            </button>
                          </div>
                        ) : guidedCidade ? (
                          <div ref={bairroSectionRef} className="space-y-3.5 scroll-mt-4">
                            {taxasForSelectedCity.length > 0 && (
                              <div className="space-y-1.5">
                                <span className="block text-[11px] font-bold text-slate-700">
                                  Bairro em {guidedCidade} *
                                </span>
                                <div className="flex flex-wrap gap-1.5">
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
                                        className={`h-8 px-2.5 rounded-lg border text-xs font-semibold cursor-pointer transition-colors ${
                                          active
                                            ? 'bg-[#075E54] text-white border-[#075E54]'
                                            : 'bg-slate-50 border-slate-300 text-slate-700 hover:border-[#00A884]'
                                        }`}
                                      >
                                        {label} · {formatBRL(t.valor_taxa)}
                                      </button>
                                    );
                                  })}
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setGuidedOutroBairro(true);
                                      setGuidedBairro('');
                                      setGuidedStepError(null);
                                      window.setTimeout(() => bairroInputRef.current?.focus(), 60);
                                    }}
                                    className={`h-8 px-2.5 rounded-lg border text-xs font-semibold cursor-pointer ${
                                      guidedOutroBairro
                                        ? 'bg-[#075E54] text-white border-[#075E54]'
                                        : 'bg-slate-50 border-slate-300 text-slate-600'
                                    }`}
                                  >
                                    Outro bairro
                                  </button>
                                </div>
                              </div>
                            )}

                            {(taxasForSelectedCity.length === 0 || guidedOutroBairro) && (
                              <div className="space-y-1">
                                <label className="block text-[11px] font-bold text-slate-700">
                                  Digite seu bairro *
                                </label>
                                <input
                                  ref={bairroInputRef}
                                  type="text"
                                  required
                                  placeholder="Ex.: Centro, Jardim Paulista..."
                                  value={guidedBairro}
                                  onChange={(e) => {
                                    setGuidedBairro(e.target.value);
                                    if (guidedStepError) setGuidedStepError(null);
                                  }}
                                  className="w-full h-11 px-3.5 bg-slate-50 border border-slate-300 rounded-xl text-base sm:text-sm text-slate-800 outline-none focus:border-[#00A884]"
                                />
                              </div>
                            )}

                            <div ref={paymentSectionRef} className="space-y-2 scroll-mt-4">
                              <div className="flex items-center justify-between gap-2">
                                <span className="block text-[11px] font-bold text-slate-700">
                                  Escolha a forma de pagamento *
                                </span>
                                {!guidedPagamento && (
                                  <span className="text-[10px] font-semibold text-amber-700">
                                    Obrigatório
                                  </span>
                                )}
                              </div>

                              <button
                                type="button"
                                onClick={() => {
                                  setGuidedPagamento('pix');
                                  setGuidedStepError(null);
                                }}
                                className={`w-full p-3 rounded-2xl border text-left cursor-pointer transition-all flex items-center justify-between gap-2 ${
                                  guidedPagamento === 'pix'
                                    ? 'bg-[#075E54] text-white border-[#075E54] ring-2 ring-[#00A884]/40 shadow-sm'
                                    : 'bg-emerald-50/80 border-emerald-400 text-slate-900 hover:bg-emerald-100/80'
                                }`}
                              >
                                <div className="min-w-0">
                                  <div className="flex items-center gap-1.5">
                                    <span className="text-sm font-extrabold">Pix</span>
                                    <span
                                      className={`px-1.5 py-0.5 rounded-md text-[10px] font-extrabold uppercase tracking-wide ${
                                        guidedPagamento === 'pix'
                                          ? 'bg-white/20 text-white'
                                          : 'bg-[#075E54] text-white'
                                      }`}
                                    >
                                      Mais rápido
                                    </span>
                                  </div>
                                  <p
                                    className={`text-[11px] leading-snug mt-0.5 ${
                                      guidedPagamento === 'pix' ? 'text-emerald-100' : 'text-[#075E54]'
                                    }`}
                                  >
                                    Pagando no Pix você agiliza a separação e a saída da sua entrega.
                                  </p>
                                </div>
                                <span
                                  className={`w-5 h-5 rounded-full border-2 flex items-center justify-center shrink-0 ${
                                    guidedPagamento === 'pix'
                                      ? 'border-white bg-white text-[#075E54]'
                                      : 'border-emerald-500 bg-white'
                                  }`}
                                >
                                  {guidedPagamento === 'pix' && (
                                    <span className="w-2.5 h-2.5 rounded-full bg-[#075E54]" />
                                  )}
                                </span>
                              </button>

                              <div className="grid grid-cols-2 gap-1.5">
                                {(
                                  [
                                    { id: 'dinheiro', label: 'Dinheiro' },
                                    { id: 'cartao', label: 'Cartão' },
                                  ] as Array<{ id: 'dinheiro' | 'cartao'; label: string }>
                                ).map((pm) => (
                                  <button
                                    key={pm.id}
                                    type="button"
                                    onClick={() => {
                                      setGuidedPagamento(pm.id);
                                      setGuidedStepError(null);
                                    }}
                                    className={`h-10 rounded-xl border text-xs font-bold cursor-pointer transition-colors ${
                                      guidedPagamento === pm.id
                                        ? 'bg-[#075E54] text-white border-[#075E54]'
                                        : 'bg-slate-50 border-slate-300 text-slate-700 hover:border-[#00A884]'
                                    }`}
                                  >
                                    {pm.label}
                                  </button>
                                ))}
                              </div>
                            </div>

                            {guidedStepError && guidedStep === 'bairro_cidade' && (
                              <p className="text-xs font-semibold text-rose-700 bg-rose-50 border border-rose-200 rounded-xl px-3 py-2 flex items-start gap-1.5">
                                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600" />
                                <span>{guidedStepError}</span>
                              </p>
                            )}

                            <div className="flex items-center justify-between text-xs bg-slate-50 px-3 py-2 rounded-xl border border-slate-200">
                              <span className="text-slate-600">Taxa de entrega:</span>
                              <strong className="font-mono-num text-slate-900">
                                {formatBRL(guidedDeliveryFee)}
                              </strong>
                            </div>

                            <div className="flex gap-2">
                              <button
                                type="button"
                                onClick={() => {
                                  setGuidedStepError(null);
                                  setGuidedStep('complemento');
                                }}
                                className="h-11 px-4 rounded-xl border border-slate-300 text-xs font-bold text-slate-600 cursor-pointer"
                              >
                                Voltar
                              </button>
                              <button
                                type="submit"
                                className="flex-1 h-11 rounded-xl bg-[#00A884] hover:bg-[#008f70] text-white text-sm font-extrabold cursor-pointer disabled:opacity-50"
                              >
                                Revisar Pedido
                              </button>
                            </div>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setGuidedStep('complemento')}
                            className="w-full h-10 rounded-xl border border-slate-300 text-xs font-bold text-slate-600 cursor-pointer"
                          >
                            Voltar
                          </button>
                        )}
                      </form>
                    )}

                    {/* PASSO 8: RESUMO E CONFIRMAÇÃO */}
                    {guidedStep === 'revisao' && selectedProduct && (
                      <div className="p-4 rounded-3xl bg-white border border-[#00A884]/60 shadow-md space-y-3">
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2">
                            <ShoppingBag className="w-4 h-4 text-[#075E54]" />
                            <p className="text-sm font-extrabold text-slate-900">
                              Resumo do seu Pedido
                            </p>
                          </div>
                          <span className="px-2 py-0.5 rounded-full bg-emerald-50 text-[#075E54] text-[10px] font-extrabold uppercase">
                            Etapa 8 de 8
                          </span>
                        </div>

                        <div className="rounded-xl bg-[#F4F7F5] border border-emerald-100 p-3 text-xs space-y-1.5 text-slate-700">
                          <p>
                            <strong className="text-slate-900">Nome:</strong> {guidedNome}
                          </p>
                          <p>
                            <strong className="text-slate-900">WhatsApp:</strong>{' '}
                            {formatNormalizedBrazilianPhone(guidedTelefone) || guidedTelefone}
                          </p>
                          <div className="flex items-center justify-between gap-2 pt-0.5">
                            <div className="min-w-0">
                              <strong className="text-slate-900">Produto:</strong>{' '}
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
                            , {guidedBairro}
                            {guidedCidade.trim() ? ` (${guidedCidade.trim()})` : ''}
                          </p>
                          <p>
                            <strong className="text-slate-900">Pagamento:</strong>{' '}
                            {guidedPagamento ? (
                              PAYMENT_LABELS[guidedPagamento] || guidedPagamento
                            ) : (
                              <span className="text-rose-700 font-bold">Não selecionado</span>
                            )}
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

                        {reviewErrors.length > 0 && (
                          <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 space-y-2 text-xs text-rose-900">
                            <p className="font-extrabold flex items-center gap-1.5">
                              <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
                              Revise os campos abaixo antes de confirmar:
                            </p>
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
                                  className="px-2.5 py-1 rounded-lg bg-white border border-rose-300 text-[11px] font-bold text-rose-800 hover:bg-rose-100 cursor-pointer"
                                >
                                  Ir para {err.label} →
                                </button>
                              ))}
                            </div>
                          </div>
                        )}

                        <p className="text-xs font-bold text-slate-800 text-center">
                          Seus dados estão certos? Posso confirmar seu pedido?
                        </p>

                        {showEditMenu && (
                          <div className="flex flex-wrap gap-1.5 p-2 rounded-xl bg-slate-50 border border-slate-200">
                            {[
                              { label: 'Nome', step: 'nome' as GuidedStep, focus: 'nome' },
                              { label: 'Telefone', step: 'telefone' as GuidedStep, focus: 'telefone' },
                              { label: 'Produto/Kit', step: 'produto' as GuidedStep, focus: 'produto' },
                              { label: 'Rua', step: 'rua' as GuidedStep, focus: 'rua' },
                              { label: 'Número', step: 'numero' as GuidedStep, focus: 'numero' },
                              { label: 'Complemento', step: 'complemento' as GuidedStep, focus: 'complemento' },
                              { label: 'Bairro/Cidade', step: 'bairro_cidade' as GuidedStep, focus: 'bairro' },
                              { label: 'Pagamento', step: 'bairro_cidade' as GuidedStep, focus: 'pagamento' },
                            ].map((opt) => (
                              <button
                                key={`${opt.step}-${opt.focus}`}
                                type="button"
                                onClick={() => {
                                  setShowEditMenu(false);
                                  jumpToValidationIssue(opt.step, opt.focus);
                                }}
                                className="h-8 px-2.5 rounded-lg bg-white border border-slate-300 text-[11px] font-semibold text-slate-700 hover:border-[#00A884] cursor-pointer"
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
                            className="flex-1 h-11 rounded-xl bg-[#00A884] hover:bg-[#008f70] text-white text-xs sm:text-sm font-bold cursor-pointer disabled:opacity-60 shadow-xs"
                          >
                            {submittingOrder
                              ? 'Confirmando pedido...'
                              : 'Sim, confirmar pedido'}
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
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
