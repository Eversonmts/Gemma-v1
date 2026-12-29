import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BadgeCheck,
  CalendarClock,
  CheckCheck,
  CheckCircle2,
  FlaskConical,
  Headset,
  MapPin,
  MessageCircle,
  MoreVertical,
  Package,
  Phone,
  RefreshCw,
  Send,
  ShoppingBag,
  X,
} from 'lucide-react';
import { cleanPhoneDigits, formatBRL } from '../lib/format';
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
  PublicChatCreatedOrderResult,
  resolveDeliveryFeeForBairro,
  TaxaEntregaBairro,
} from '../lib/publicChatApi';
import { PaymentMethod } from '../types/gema';
import { SupabaseErrorAlert, SupabaseErrorState } from '../components/SupabaseErrorAlert';

interface PublicChatOrderViewProps {
  empresaSlug?: string | null;
  atendimentoSlug?: string;
  isTestMode?: boolean;
  embedded?: boolean;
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
  | 'produto'
  | 'quantidade'
  | 'dados'
  | 'endereco'
  | 'pagamento'
  | 'revisao'
  | 'concluido';

const PAYMENT_LABELS: Record<string, string> = {
  pix: 'Pix',
  dinheiro: 'Dinheiro',
  cartao: 'Cartão',
  nao_informado: 'Combinar na entrega',
};

const DELIVERY_TIME_OPTIONS = ['Hoje (Próxima rota)', 'Amanhã', 'Combinar horário'];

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
  onClosePreview,
}) => {
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<SupabaseErrorState | null>(null);
  const [submitError, setSubmitError] = useState<SupabaseErrorState | null>(null);

  const [config, setConfig] = useState<ConfiguracaoAtendimentoIA>(DEFAULT_CHAT_CONFIG);
  const [avatarError, setAvatarError] = useState(false);
  const [catalogo, setCatalogo] = useState<CatalogoPublicoChatItem[]>([]);
  const [taxas, setTaxas] = useState<TaxaEntregaBairro[]>([]);
  const [engineMode, setEngineMode] = useState<'gemini' | 'guided'>('guided');

  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [conversa, setConversa] = useState<ChatConversa | null>(null);
  const [callingHuman, setCallingHuman] = useState(false);
  const [headerMenuOpen, setHeaderMenuOpen] = useState(false);
  const [inputText, setInputText] = useState('');
  const [sendingAi, setSendingAi] = useState(false);

  // Guided Interactive Flow State
  const [guidedStep, setGuidedStep] = useState<GuidedStep>('produto');
  const [selectedProductId, setSelectedProductId] = useState<string>('');
  const [guidedQty, setGuidedQty] = useState<number>(1);
  const [showMoreQtyOptions, setShowMoreQtyOptions] = useState<boolean>(false);
  const [customQtyInput, setCustomQtyInput] = useState<string>('2');
  const [guidedNome, setGuidedNome] = useState('');
  const [guidedTelefone, setGuidedTelefone] = useState('');
  const [guidedBairro, setGuidedBairro] = useState('');
  const [guidedOutroBairro, setGuidedOutroBairro] = useState(false);
  const [guidedEndereco, setGuidedEndereco] = useState('');
  const [guidedHorario, setGuidedHorario] = useState(DELIVERY_TIME_OPTIONS[0]);
  const [guidedPagamento, setGuidedPagamento] = useState<PaymentMethod>('pix');

  const [submittingOrder, setSubmittingOrder] = useState(false);
  const [confirmedOrder, setConfirmedOrder] =
    useState<ConfirmedOrderSummaryCard | null>(null);

  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const conversaRef = useRef<ChatConversa | null>(null);

  useEffect(() => {
    conversaRef.current = conversa;
  }, [conversa]);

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
    scrollToBottom();
  }, [
    messages,
    guidedStep,
    showMoreQtyOptions,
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
      setHeaderMenuOpen(false);
      setConfirmedOrder(null);
      setGuidedStep('produto');
      setSelectedProductId('');
      setGuidedQty(1);
      setShowMoreQtyOptions(false);
      setCustomQtyInput('2');
      setGuidedNome('');
      setGuidedTelefone('');
      setGuidedBairro('');
      setGuidedOutroBairro(false);
      setGuidedEndereco('');
      setGuidedHorario(DELIVERY_TIME_OPTIONS[0]);
      setGuidedPagamento('pix');

      const res = await fetchPublicChatContext(empresaSlug);
      if (!res.ok || !res.data) {
        setLoadError(
          res.error || { message: 'Não foi possível carregar o atendimento.', details: null }
        );
        setLoading(false);
        return;
      }

      const { config: loadedConfig, catalogo: loadedCat, taxas: loadedTaxas } = res.data;
      setConfig(loadedConfig);
      setCatalogo(loadedCat);
      setTaxas(loadedTaxas);

      let serverGeminiReady = false;
      if (loadedConfig.usar_ia_google) {
        serverGeminiReady = await fetchServerGeminiStatus();
      }

      // Silent switch to guided flow if Gemini isn't active — never show internal banners
      setEngineMode(serverGeminiReady ? 'gemini' : 'guided');

      const sessaoToken = getOrCreatePublicSessionToken(
        atendimentoSlug || 'loja',
        resetSession
      );

      const liveRes = await loadOrCreatePublicConversation({
        sessaoToken,
        atendimentoSlug: atendimentoSlug || 'loja',
        initialWelcomeText: loadedConfig.mensagem_boas_vindas,
      });

      if (liveRes.ok && liveRes.data) {
        setConversa(liveRes.data.conversa);
        conversaRef.current = liveRes.data.conversa;
        const uiMsgs = liveRes.data.mensagens.map(mapLiveMessageToUi);
        setMessages(
          uiMsgs.length > 0
            ? uiMsgs
            : [
                {
                  id: `welcome-${Date.now()}`,
                  role: 'assistant',
                  text: loadedConfig.mensagem_boas_vindas,
                  timestamp: nowTimeLabel(),
                },
              ]
        );
      } else {
        setConversa(null);
        conversaRef.current = null;
        setMessages([
          {
            id: `welcome-${Date.now()}`,
            role: 'assistant',
            text: loadedConfig.mensagem_boas_vindas,
            timestamp: nowTimeLabel(),
          },
        ]);
      }

      setLoading(false);
    },
    [atendimentoSlug, empresaSlug]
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
      const finalProdutos =
        created.valor_produtos !== undefined ? created.valor_produtos : valorProdutos;
      const finalTaxa =
        created.taxa_entrega !== undefined ? created.taxa_entrega : taxaEntrega;
      const finalTotal =
        created.valor_total !== undefined
          ? created.valor_total
          : Number((finalProdutos + finalTaxa).toFixed(2));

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
      return true;
    },
    [atendimentoSlug, empresaSlug, catalogo, config.taxa_entrega_padrao_fallback]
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
    appendMessage(
      'assistant',
      'Escolha o produto ou kit desejado abaixo para fazermos seu pedido rapidinho 👇'
    );
  }, [appendMessage]);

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

  // Guided Flow: Step 1 -> Product selected -> Quick "1 ou mais?" question
  const handleGuidedSelectProduct = (prod: CatalogoPublicoChatItem) => {
    if (prod.estoque_disponivel <= 0) return;
    setSelectedProductId(prod.id);
    setGuidedQty(1);
    setShowMoreQtyOptions(false);
    setCustomQtyInput('2');
    appendMessage('user', `Quero o ${prod.nome} (${formatBRL(prod.preco_venda)})`);
    appendMessage('assistant', 'Você gostaria de 1 ou mais?');
    setGuidedStep('quantidade');
  };

  const handleConfirmQuantityChoice = (qty: number) => {
    if (!selectedProduct) return;
    const safeQty = Math.max(1, Math.round(qty));
    setGuidedQty(safeQty);
    appendMessage(
      'user',
      safeQty === 1
        ? '1 unidade'
        : `${safeQty} unidades (${formatBRL(selectedProduct.preco_venda * safeQty)})`
    );
    appendMessage(
      'assistant',
      'Ótima escolha! 😊 Agora informe seu nome completo e WhatsApp para a entrega.'
    );
    setGuidedStep('dados');
  };

  const handleGuidedConfirmDados = (e: React.FormEvent) => {
    e.preventDefault();
    if (!guidedNome.trim() || !guidedTelefone.trim()) return;
    void appendAndPersistMessage(
      'user',
      `${guidedNome.trim()} · ${guidedTelefone.trim()}`,
      {
        clienteNome: guidedNome.trim(),
        clienteTelefone: guidedTelefone.trim(),
      }
    );
    appendMessage(
      'assistant',
      'Perfeito! Qual o seu bairro, endereço completo e melhor dia/horário para entrega?'
    );
    setGuidedStep('endereco');
  };

  const handleGuidedConfirmEndereco = (e: React.FormEvent) => {
    e.preventDefault();
    const bairroFinal = guidedBairro.trim();
    const enderecoFinal = guidedEndereco.trim();
    if (!bairroFinal || !enderecoFinal) return;
    const fee = resolveDeliveryFeeForBairro(
      bairroFinal,
      taxas,
      config.taxa_entrega_padrao_fallback
    );
    appendMessage(
      'user',
      `${enderecoFinal}, Bairro ${bairroFinal} · ${guidedHorario} (Taxa: ${formatBRL(
        fee
      )})`
    );
    appendMessage('assistant', 'Como você prefere realizar o pagamento na entrega?');
    setGuidedStep('pagamento');
  };

  const handleGuidedSelectPayment = (pm: PaymentMethod) => {
    setGuidedPagamento(pm);
    appendMessage('user', `Pagamento via ${PAYMENT_LABELS[pm] || pm}`);
    appendMessage(
      'assistant',
      'Confira o resumo abaixo e toque em Confirmar Pedido para enviarmos para a separação!'
    );
    setGuidedStep('revisao');
  };

  const handleGuidedFinalSubmit = async () => {
    if (!selectedProduct) return;
    await finalizeOrderViaRpc({
      cliente_nome: guidedNome.trim(),
      cliente_telefone: guidedTelefone.trim(),
      endereco: guidedEndereco.trim(),
      bairro: guidedBairro.trim(),
      entrega_horario: guidedHorario,
      produto_id: selectedProduct.id,
      quantidade: guidedQty,
      taxa_entrega: guidedDeliveryFee,
      forma_pagamento: guidedPagamento,
    });
  };

  const contactDigits = cleanPhoneDigits(
    config.telefone_contato || config.whatsapp_loja
  );
  const telHref =
    contactDigits.length >= 8
      ? `tel:+${
          contactDigits.startsWith('55') && contactDigits.length >= 12
            ? contactDigits
            : `55${contactDigits}`
        }`
      : null;

  const whatsappUrl = useMemo(() => {
    if (!confirmedOrder) return null;
    const rawPhone = cleanPhoneDigits(config.telefone_contato || config.whatsapp_loja);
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
  }, [confirmedOrder, config.telefone_contato, config.whatsapp_loja]);

  const isHumanModeActive = Boolean(
    conversa &&
      (conversa.modo_humano ||
        conversa.status === 'aguardando_humano' ||
        conversa.status === 'humano_ativo')
  );

  // Hide typing bar whenever an interactive card/form is active (unless customer is talking to a human attendant)
  const hasActiveInteractiveCard =
    Boolean(confirmedOrder) || (engineMode === 'guided' && !isHumanModeActive);

  const hasProfilePhoto = Boolean(config.foto_perfil_url && !avatarError);

  return (
    <div
      className={
        embedded
          ? 'flex flex-col h-[78dvh] max-h-[760px] w-full bg-[#EFEAE2] text-slate-800 overflow-hidden'
          : 'min-h-[100dvh] w-full max-w-full bg-[#EFEAE2] sm:bg-[#DADBD3] text-slate-800 sm:py-4 sm:px-4 overflow-x-clip'
      }
    >
      <div
        className={
          embedded
            ? 'flex flex-col flex-1 min-h-0 w-full bg-[#EFEAE2] overflow-hidden'
            : 'w-full max-w-xl mx-auto min-h-[100dvh] sm:min-h-[calc(100dvh-2rem)] bg-[#EFEAE2] sm:rounded-2xl sm:shadow-2xl flex flex-col overflow-x-clip'
        }
      >
        {/* Sticky WhatsApp Green Header */}
        <header className="sticky top-0 z-20 shrink-0 bg-[#075E54] text-white px-3 py-2.5 shadow-sm flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            {hasProfilePhoto ? (
              <img
                src={config.foto_perfil_url || ''}
                alt={config.nome_atendente}
                onError={() => setAvatarError(true)}
                className="w-10 h-10 rounded-full object-cover border border-white/20 shrink-0 bg-emerald-800"
              />
            ) : (
              <div className="w-10 h-10 rounded-full bg-emerald-600 border border-white/20 flex items-center justify-center text-xs font-extrabold text-white shrink-0">
                {getInitials(config.nome_atendente)}
              </div>
            )}

            <div className="min-w-0">
              <div className="flex items-center gap-1 min-w-0">
                <h1 className="text-sm font-bold leading-tight text-white truncate">
                  {config.nome_atendente}
                </h1>
                <BadgeCheck
                  className="w-4 h-4 text-white fill-[#1D9BF0] shrink-0"
                  aria-label="Atendimento Oficial Verificado"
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
                    {config.slogan?.trim() || 'online'}
                    {atendimentoSlug && atendimentoSlug !== 'loja'
                      ? ` · ${atendimentoSlug}`
                      : ''}
                  </>
                )}
              </p>
            </div>
          </div>

          <div className="relative flex items-center gap-1 shrink-0 text-white/90">
            {!loading && !loadError && !confirmedOrder && !isHumanModeActive && (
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
              title="Reiniciar conversa"
              aria-label="Reiniciar conversa"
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
                    {!isHumanModeActive && (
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

        {/* Chat Area (window scroll in public mode to allow browser address bar collapse; inner scroll in embedded modal) */}
        <div
          onClick={() => {
            if (headerMenuOpen) setHeaderMenuOpen(false);
          }}
          className={`flex-1 px-3 py-3 space-y-2 bg-[#EFEAE2] ${
            embedded ? 'min-h-0 overflow-y-auto' : ''
          }`}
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

              {messages.map((msg) => {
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

              {/* INTERACTIVE CARDS */}
              {engineMode === 'guided' && !confirmedOrder && !isHumanModeActive && (
                <div className="pt-1 space-y-2.5">
                  {guidedStep === 'produto' && (
                    <div className="p-3 rounded-2xl bg-white border border-slate-200/80 shadow-sm space-y-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <p className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
                          <Package className="w-4 h-4 text-[#075E54]" />
                          Toque no produto ou kit desejado
                        </p>
                      </div>

                      {catalogo.length === 0 ? (
                        <p className="text-xs text-slate-500">
                          Nenhum produto disponível no momento.
                        </p>
                      ) : (
                        <div className="grid grid-cols-1 gap-1.5">
                          {catalogo.map((prod) => {
                            const outOfStock = prod.estoque_disponivel <= 0;
                            return (
                              <button
                                key={prod.id}
                                type="button"
                                disabled={outOfStock}
                                onClick={() => handleGuidedSelectProduct(prod)}
                                className={`min-h-[50px] px-3 py-2 rounded-xl border text-left flex items-center justify-between gap-2 transition-all ${
                                  outOfStock
                                    ? 'bg-slate-100 border-slate-200 opacity-50 cursor-not-allowed'
                                    : 'bg-[#F7FAF8] border-emerald-200/80 hover:border-[#00A884] hover:bg-[#E7FCEB] active:scale-[0.99] cursor-pointer'
                                }`}
                              >
                                <div className="min-w-0">
                                  <p className="text-xs sm:text-sm font-bold text-slate-800 truncate">
                                    {prod.nome}
                                  </p>
                                  {(prod.variacao || outOfStock) && (
                                    <p className="text-[11px] text-slate-500 truncate">
                                      {outOfStock ? 'Indisponível no momento' : prod.variacao}
                                    </p>
                                  )}
                                </div>
                                <strong className="font-mono-num text-sm font-extrabold text-[#075E54] shrink-0">
                                  {formatBRL(prod.preco_venda)}
                                </strong>
                              </button>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  )}

                  {guidedStep === 'quantidade' && selectedProduct && (
                    <div className="p-3 rounded-2xl bg-white border border-slate-200/80 shadow-sm space-y-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <p className="text-xs font-bold text-slate-800 truncate">
                          {selectedProduct.nome}
                        </p>
                        <span className="font-mono-num text-xs font-bold text-[#075E54] shrink-0">
                          {formatBRL(selectedProduct.preco_venda)}/un
                        </span>
                      </div>

                      <div className="grid grid-cols-2 gap-2">
                        <button
                          type="button"
                          onClick={() => handleConfirmQuantityChoice(1)}
                          className="h-10 px-3 rounded-xl bg-[#00A884] hover:bg-[#008f70] text-white text-xs font-bold cursor-pointer shadow-xs"
                        >
                          1 unidade
                        </button>
                        <button
                          type="button"
                          onClick={() => setShowMoreQtyOptions(true)}
                          className={`h-10 px-3 rounded-xl border text-xs font-bold cursor-pointer transition-colors ${
                            showMoreQtyOptions
                              ? 'bg-[#D9FDD3] border-[#00A884] text-[#075E54]'
                              : 'bg-slate-50 border-slate-300 text-slate-800 hover:border-[#00A884]'
                          }`}
                        >
                          2 ou mais
                        </button>
                      </div>

                      {showMoreQtyOptions && (
                        <div className="pt-2 border-t border-slate-200/80 space-y-2">
                          <div className="grid grid-cols-3 gap-1.5">
                            {[2, 3, 4].map((q) => (
                              <button
                                key={q}
                                type="button"
                                onClick={() => handleConfirmQuantityChoice(q)}
                                className="h-9 rounded-lg border border-emerald-200 bg-[#F7FAF8] hover:bg-[#D9FDD3] text-xs font-bold text-[#075E54] cursor-pointer"
                              >
                                {q} unidades
                              </button>
                            ))}
                          </div>
                          <form
                            onSubmit={(e) => {
                              e.preventDefault();
                              const val = Math.max(
                                2,
                                Math.round(Number(customQtyInput) || 2)
                              );
                              handleConfirmQuantityChoice(val);
                            }}
                            className="flex items-center gap-1.5"
                          >
                            <input
                              type="number"
                              min={2}
                              max={99}
                              inputMode="numeric"
                              value={customQtyInput}
                              onChange={(e) => setCustomQtyInput(e.target.value)}
                              className="w-24 h-9 px-3 rounded-lg bg-slate-50 border border-slate-300 text-base sm:text-sm font-mono-num text-slate-800 outline-none focus:border-[#00A884]"
                            />
                            <button
                              type="submit"
                              className="flex-1 h-9 px-3 rounded-lg bg-[#075E54] text-white text-xs font-bold cursor-pointer"
                            >
                              Confirmar quantidade
                            </button>
                          </form>
                        </div>
                      )}

                      <button
                        type="button"
                        onClick={() => setGuidedStep('produto')}
                        className="text-[11px] font-semibold text-slate-500 hover:text-slate-700 cursor-pointer"
                      >
                        ← Escolher outro produto
                      </button>
                    </div>
                  )}

                  {guidedStep === 'dados' && (
                    <form
                      onSubmit={handleGuidedConfirmDados}
                      className="p-3 rounded-2xl bg-white border border-slate-200/80 shadow-sm space-y-2.5"
                    >
                      <p className="text-xs font-bold text-slate-800">
                        Seus dados para entrega
                      </p>
                      <input
                        type="text"
                        required
                        placeholder="Nome completo"
                        value={guidedNome}
                        onChange={(e) => setGuidedNome(e.target.value)}
                        className="w-full h-10 px-3 bg-slate-50 border border-slate-300 rounded-xl text-base sm:text-sm text-slate-800 outline-none focus:border-[#00A884]"
                      />
                      <input
                        type="tel"
                        required
                        inputMode="tel"
                        placeholder="WhatsApp com DDD"
                        value={guidedTelefone}
                        onChange={(e) => setGuidedTelefone(e.target.value)}
                        className="w-full h-10 px-3 bg-slate-50 border border-slate-300 rounded-xl text-base sm:text-sm text-slate-800 outline-none focus:border-[#00A884]"
                      />
                      <div className="flex gap-2">
                        <button
                          type="button"
                          onClick={() => setGuidedStep('quantidade')}
                          className="h-10 px-3 rounded-xl border border-slate-300 text-xs font-semibold text-slate-600 cursor-pointer"
                        >
                          Voltar
                        </button>
                        <button
                          type="submit"
                          className="flex-1 h-10 rounded-xl bg-[#00A884] hover:bg-[#008f70] text-white text-xs font-bold cursor-pointer"
                        >
                          Continuar para Endereço
                        </button>
                      </div>
                    </form>
                  )}

                  {guidedStep === 'endereco' && (
                    <form
                      onSubmit={handleGuidedConfirmEndereco}
                      className="p-3 rounded-2xl bg-white border border-slate-200/80 shadow-sm space-y-2.5"
                    >
                      <p className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
                        <MapPin className="w-4 h-4 text-[#075E54]" />
                        Endereço e Horário de Entrega
                      </p>

                      {taxas.length > 0 && (
                        <div className="space-y-1">
                          <span className="block text-[11px] font-semibold text-slate-500">
                            Selecione seu bairro:
                          </span>
                          <div className="flex flex-wrap gap-1.5">
                            {taxas.map((t) => {
                              const active =
                                !guidedOutroBairro &&
                                guidedBairro.toLowerCase() ===
                                  t.bairro_ou_regiao.toLowerCase();
                              return (
                                <button
                                  key={t.id}
                                  type="button"
                                  onClick={() => {
                                    setGuidedOutroBairro(false);
                                    setGuidedBairro(t.bairro_ou_regiao);
                                  }}
                                  className={`h-8 px-2.5 rounded-lg border text-xs font-semibold cursor-pointer transition-colors ${
                                    active
                                      ? 'bg-[#075E54] text-white border-[#075E54]'
                                      : 'bg-slate-50 border-slate-300 text-slate-700 hover:border-[#00A884]'
                                  }`}
                                >
                                  {t.bairro_ou_regiao} · {formatBRL(t.valor_taxa)}
                                </button>
                              );
                            })}
                            <button
                              type="button"
                              onClick={() => {
                                setGuidedOutroBairro(true);
                                setGuidedBairro('');
                              }}
                              className={`h-8 px-2.5 rounded-lg border text-xs font-semibold cursor-pointer ${
                                guidedOutroBairro
                                  ? 'bg-[#075E54] text-white border-[#075E54]'
                                  : 'bg-slate-50 border-slate-300 text-slate-600'
                              }`}
                            >
                              Outro ({formatBRL(config.taxa_entrega_padrao_fallback)})
                            </button>
                          </div>
                        </div>
                      )}

                      {(taxas.length === 0 || guidedOutroBairro) && (
                        <input
                          type="text"
                          required
                          placeholder="Digite o nome do seu bairro"
                          value={guidedBairro}
                          onChange={(e) => setGuidedBairro(e.target.value)}
                          className="w-full h-10 px-3 bg-slate-50 border border-slate-300 rounded-xl text-base sm:text-sm text-slate-800 outline-none focus:border-[#00A884]"
                        />
                      )}

                      <input
                        type="text"
                        required
                        placeholder="Rua, número e complemento / referência"
                        value={guidedEndereco}
                        onChange={(e) => setGuidedEndereco(e.target.value)}
                        className="w-full h-10 px-3 bg-slate-50 border border-slate-300 rounded-xl text-base sm:text-sm text-slate-800 outline-none focus:border-[#00A884]"
                      />

                      <div className="space-y-1">
                        <span className="text-[11px] font-semibold text-slate-500 flex items-center gap-1">
                          <CalendarClock className="w-3.5 h-3.5 text-[#075E54]" />
                          Dia / Horário de entrega:
                        </span>
                        <div className="flex flex-wrap gap-1.5">
                          {DELIVERY_TIME_OPTIONS.map((opt) => (
                            <button
                              key={opt}
                              type="button"
                              onClick={() => setGuidedHorario(opt)}
                              className={`h-7 px-2.5 rounded-lg border text-[11px] font-semibold cursor-pointer ${
                                guidedHorario === opt
                                  ? 'bg-[#D9FDD3] border-[#00A884] text-[#075E54]'
                                  : 'bg-slate-50 border-slate-300 text-slate-600'
                              }`}
                            >
                              {opt}
                            </button>
                          ))}
                        </div>
                      </div>

                      <div className="flex items-center justify-between text-xs bg-slate-50 px-3 py-2 rounded-xl border border-slate-200">
                        <span className="text-slate-600">Taxa de entrega:</span>
                        <strong className="font-mono-num text-slate-900">
                          {formatBRL(guidedDeliveryFee)}
                        </strong>
                      </div>

                      <div className="flex gap-2">
                        <button
                          type="button"
                          onClick={() => setGuidedStep('dados')}
                          className="h-10 px-3 rounded-xl border border-slate-300 text-xs font-semibold text-slate-600 cursor-pointer"
                        >
                          Voltar
                        </button>
                        <button
                          type="submit"
                          disabled={!guidedBairro.trim() || !guidedEndereco.trim()}
                          className="flex-1 h-10 rounded-xl bg-[#00A884] hover:bg-[#008f70] text-white text-xs font-bold cursor-pointer disabled:opacity-50"
                        >
                          Escolher Pagamento
                        </button>
                      </div>
                    </form>
                  )}

                  {guidedStep === 'pagamento' && (
                    <div className="p-3 rounded-2xl bg-white border border-slate-200/80 shadow-sm space-y-2">
                      <p className="text-xs font-bold text-slate-800">
                        Forma de pagamento
                      </p>
                      <div className="grid grid-cols-2 gap-1.5">
                        {(
                          [
                            { id: 'pix', label: 'Pix' },
                            { id: 'dinheiro', label: 'Dinheiro' },
                            { id: 'cartao', label: 'Cartão' },
                            { id: 'nao_informado', label: 'Combinar na entrega' },
                          ] as Array<{ id: PaymentMethod; label: string }>
                        ).map((pm) => (
                          <button
                            key={pm.id}
                            type="button"
                            onClick={() => handleGuidedSelectPayment(pm.id)}
                            className="h-10 px-3 rounded-xl border border-slate-300 bg-slate-50 hover:border-[#00A884] hover:bg-[#D9FDD3] text-xs font-bold text-slate-800 cursor-pointer transition-colors"
                          >
                            {pm.label}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  {guidedStep === 'revisao' && selectedProduct && (
                    <div className="p-3.5 rounded-2xl bg-white border border-[#00A884]/50 shadow-sm space-y-2.5">
                      <div className="flex items-center gap-2">
                        <ShoppingBag className="w-4 h-4 text-[#075E54]" />
                        <p className="text-xs font-bold text-slate-800">
                          Revisão Final do Pedido
                        </p>
                      </div>
                      <div className="text-xs space-y-1 text-slate-600">
                        <p>
                          <strong className="text-slate-900">Item:</strong> {guidedQty}x{' '}
                          {selectedProduct.nome} (
                          {formatBRL(selectedProduct.preco_venda * guidedQty)})
                        </p>
                        <p>
                          <strong className="text-slate-900">Cliente:</strong> {guidedNome}{' '}
                          · {guidedTelefone}
                        </p>
                        <p>
                          <strong className="text-slate-900">Endereço:</strong>{' '}
                          {guidedEndereco}, {guidedBairro}
                        </p>
                        <p>
                          <strong className="text-slate-900">Entrega:</strong>{' '}
                          {guidedHorario} ({formatBRL(guidedDeliveryFee)})
                        </p>
                        <p>
                          <strong className="text-slate-900">Pagamento:</strong>{' '}
                          {PAYMENT_LABELS[guidedPagamento] || guidedPagamento}
                        </p>
                        <p className="pt-1 text-sm font-extrabold text-[#075E54] font-mono-num">
                          Total:{' '}
                          {formatBRL(
                            selectedProduct.preco_venda * guidedQty + guidedDeliveryFee
                          )}
                        </p>
                      </div>

                      <div className="flex gap-2">
                        <button
                          type="button"
                          disabled={submittingOrder}
                          onClick={() => setGuidedStep('pagamento')}
                          className="h-10 px-3 rounded-xl border border-slate-300 text-xs font-semibold text-slate-600 cursor-pointer"
                        >
                          Alterar
                        </button>
                        <button
                          type="button"
                          disabled={submittingOrder}
                          onClick={() => void handleGuidedFinalSubmit()}
                          className="flex-1 h-10 rounded-xl bg-[#00A884] hover:bg-[#008f70] text-white text-xs font-bold cursor-pointer disabled:opacity-60"
                        >
                          {submittingOrder ? 'Enviando pedido...' : '✅ Confirmar Pedido'}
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

                  <div className="flex flex-col sm:flex-row gap-2">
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
