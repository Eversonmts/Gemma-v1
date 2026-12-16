import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Bot,
  CheckCircle2,
  FlaskConical,
  MapPin,
  MessageCircle,
  Minus,
  Package,
  Plus,
  RefreshCw,
  Send,
  ShoppingBag,
  Sparkles,
  User,
  X,
} from 'lucide-react';
import { formatBRL } from '../lib/format';
import {
  callCriarPedidoChatPublico,
  CatalogoPublicoChatItem,
  ConfiguracaoAtendimentoIA,
  DEFAULT_CHAT_CONFIG,
  fetchGeminiChatApiKey,
  fetchPublicChatContext,
  PublicChatCreatedOrderResult,
  resolveDeliveryFeeForBairro,
  TaxaEntregaBairro,
} from '../lib/publicChatApi';
import { PaymentMethod } from '../types/gema';
import { SupabaseErrorAlert, SupabaseErrorState } from '../components/SupabaseErrorAlert';
import { GemaLogo } from '../components/ui/GemaLogo';

interface PublicChatOrderViewProps {
  atendimentoSlug?: string;
  isTestMode?: boolean;
  embedded?: boolean;
  onClosePreview?: () => void;
}

interface ChatMessage {
  id: string;
  role: 'assistant' | 'user';
  text: string;
  timestamp: string;
}

interface ConfirmedOrderSummaryCard {
  pedido_id?: string | null;
  cliente_nome: string;
  cliente_telefone: string;
  endereco: string;
  bairro: string;
  produto_nome: string;
  quantidade: number;
  valor_produtos: number;
  taxa_entrega: number;
  valor_total: number;
  forma_pagamento: string;
}

type GuidedStep = 'produto' | 'dados' | 'endereco' | 'pagamento' | 'revisao' | 'concluido';

const PAYMENT_LABELS: Record<string, string> = {
  pix: 'Pix',
  dinheiro: 'Dinheiro',
  cartao: 'Cartão',
  nao_informado: 'Combinar na entrega',
};

function nowTimeLabel(): string {
  return new Intl.DateTimeFormat('pt-BR', {
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date());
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
} {
  const regex = /<PEDIDO_CONFIRMADO>([\s\S]*?)<\/PEDIDO_CONFIRMADO>/i;
  const match = rawText.match(regex);
  if (!match) {
    return { cleanText: rawText.trim(), orderJson: null };
  }

  const cleanText = rawText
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
          };
        }
      } catch {
        // ignore invalid JSON
      }
    }
  }

  return { cleanText, orderJson: null };
}

export const PublicChatOrderView: React.FC<PublicChatOrderViewProps> = ({
  atendimentoSlug = 'loja',
  isTestMode = false,
  embedded = false,
  onClosePreview,
}) => {
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<SupabaseErrorState | null>(null);
  const [submitError, setSubmitError] = useState<SupabaseErrorState | null>(null);

  const [config, setConfig] = useState<ConfiguracaoAtendimentoIA>(DEFAULT_CHAT_CONFIG);
  const [catalogo, setCatalogo] = useState<CatalogoPublicoChatItem[]>([]);
  const [taxas, setTaxas] = useState<TaxaEntregaBairro[]>([]);
  const [geminiApiKey, setGeminiApiKey] = useState<string>('');
  const [engineMode, setEngineMode] = useState<'gemini' | 'guided'>('guided');
  const [fallbackNotice, setFallbackNotice] = useState<string | null>(null);

  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [inputText, setInputText] = useState('');
  const [sendingAi, setSendingAi] = useState(false);

  // Guided Fallback Flow State
  const [guidedStep, setGuidedStep] = useState<GuidedStep>('produto');
  const [selectedProductId, setSelectedProductId] = useState<string>('');
  const [guidedQty, setGuidedQty] = useState<number>(1);
  const [guidedNome, setGuidedNome] = useState('');
  const [guidedTelefone, setGuidedTelefone] = useState('');
  const [guidedBairro, setGuidedBairro] = useState('');
  const [guidedOutroBairro, setGuidedOutroBairro] = useState(false);
  const [guidedEndereco, setGuidedEndereco] = useState('');
  const [guidedPagamento, setGuidedPagamento] = useState<PaymentMethod>('pix');

  const [submittingOrder, setSubmittingOrder] = useState(false);
  const [confirmedOrder, setConfirmedOrder] =
    useState<ConfirmedOrderSummaryCard | null>(null);

  const messagesEndRef = useRef<HTMLDivElement | null>(null);

  const scrollToBottom = useCallback(() => {
    setTimeout(() => {
      messagesEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
    }, 60);
  }, []);

  useEffect(() => {
    scrollToBottom();
  }, [messages, guidedStep, confirmedOrder, sendingAi, scrollToBottom]);

  const initConversation = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    setSubmitError(null);
    setFallbackNotice(null);
    setConfirmedOrder(null);
    setGuidedStep('produto');
    setSelectedProductId('');
    setGuidedQty(1);
    setGuidedNome('');
    setGuidedTelefone('');
    setGuidedBairro('');
    setGuidedOutroBairro(false);
    setGuidedEndereco('');
    setGuidedPagamento('pix');

    const res = await fetchPublicChatContext();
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

    let key = '';
    if (loadedConfig.usar_ia_google) {
      key = await fetchGeminiChatApiKey();
      if (!key && loadedConfig.gemini_api_key) {
        key = loadedConfig.gemini_api_key.trim();
      }
    }

    setGeminiApiKey(key);
    const canUseGemini = Boolean(loadedConfig.usar_ia_google && key.length > 10);
    setEngineMode(canUseGemini ? 'gemini' : 'guided');

    if (loadedConfig.usar_ia_google && !key) {
      setFallbackNotice(
        'Chave Gemini não configurada no banco — atendimento operando no Roteiro Guiado.'
      );
    }

    setMessages([
      {
        id: `welcome-${Date.now()}`,
        role: 'assistant',
        text: loadedConfig.mensagem_boas_vindas,
        timestamp: nowTimeLabel(),
      },
    ]);
    setLoading(false);
  }, []);

  useEffect(() => {
    void initConversation();
  }, [initConversation]);

  const appendMessage = useCallback((role: 'assistant' | 'user', text: string) => {
    setMessages((prev) => [
      ...prev,
      {
        id: `${role}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        role,
        text,
        timestamp: nowTimeLabel(),
      },
    ]);
  }, []);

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

      const rpcRes = await callCriarPedidoChatPublico({
        atendimento_slug: atendimentoSlug || 'loja',
        cliente_nome: params.cliente_nome,
        cliente_telefone: params.cliente_telefone,
        endereco: params.endereco,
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
        produto_nome: prod?.nome || 'Produto selecionado',
        quantidade: qty,
        valor_produtos: finalProdutos,
        taxa_entrega: finalTaxa,
        valor_total: finalTotal,
        forma_pagamento: params.forma_pagamento || 'nao_informado',
      });
      setGuidedStep('concluido');
      return true;
    },
    [atendimentoSlug, catalogo, config.taxa_entrega_padrao_fallback]
  );

  const buildSystemInstruction = useCallback(() => {
    const catalogJson = JSON.stringify(
      catalogo.map((p) => ({
        id: p.id,
        nome: p.variacao ? `${p.nome} (${p.variacao})` : p.nome,
        preco_venda: p.preco_venda,
        estoque_disponivel: p.estoque_disponivel,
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
- Responda sempre em português do Brasil, de forma clara, educada, amigável e concisa (ideal para chat de celular).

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

  const switchToGuidedFallback = useCallback(
    (reasonMessage?: string) => {
      setEngineMode('guided');
      setFallbackNotice(
        reasonMessage ||
          'IA indisponível no momento — continuando pelo Roteiro Guiado automático.'
      );
      appendMessage(
        'assistant',
        'Para agilizar seu atendimento com segurança, preparei os botões rápidos abaixo! Escolha seu produto e quantidade para finalizar seu pedido em segundos:'
      );
    },
    [appendMessage]
  );

  const handleSendUserMessage = async (e: React.FormEvent) => {
    e.preventDefault();
    const text = inputText.trim();
    if (!text || sendingAi || submittingOrder || confirmedOrder) return;

    setInputText('');
    setSubmitError(null);
    const nextUserMsg: ChatMessage = {
      id: `user-${Date.now()}`,
      role: 'user',
      text,
      timestamp: nowTimeLabel(),
    };

    const nextHistory = [...messages, nextUserMsg];
    setMessages(nextHistory);

    if (engineMode !== 'gemini' || !geminiApiKey) {
      appendMessage(
        'assistant',
        'Use os botões do roteiro abaixo para escolher o produto, preencher seus dados e confirmar seu pedido rapidinho!'
      );
      return;
    }

    // Build Gemini contents starting from first user turn
    const firstUserIdx = nextHistory.findIndex((m) => m.role === 'user');
    const conversationalSlice = firstUserIdx >= 0 ? nextHistory.slice(firstUserIdx) : [nextUserMsg];
    const contents = conversationalSlice.map((m) => ({
      role: m.role === 'user' ? 'user' : 'model',
      parts: [{ text: m.text }],
    }));

    setSendingAi(true);
    try {
      const response = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(
          geminiApiKey
        )}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            systemInstruction: {
              parts: [{ text: buildSystemInstruction() }],
            },
            contents,
            generationConfig: {
              temperature: 0.6,
              maxOutputTokens: 1024,
            },
          }),
        }
      );

      if (!response.ok) {
        const errPayload = await response.json().catch(() => null);
        const apiMsg =
          errPayload?.error?.message || `Erro Gemini HTTP ${response.status}`;
        setSendingAi(false);
        switchToGuidedFallback(`Fallback automático ativado (${apiMsg}).`);
        return;
      }

      const json = await response.json();
      const rawReply: string =
        json?.candidates?.[0]?.content?.parts
          ?.map((part: { text?: string }) => part?.text || '')
          .join('')
          .trim() || '';

      if (!rawReply) {
        setSendingAi(false);
        switchToGuidedFallback('Resposta vazia da IA — alternado para Roteiro Guiado.');
        return;
      }

      const { cleanText, orderJson } = extractConfirmedOrderPayload(rawReply);
      appendMessage('assistant', cleanText);
      setSendingAi(false);

      if (orderJson) {
        const rawProdId = String(orderJson.produto_id || '').trim();
        const matchedProd =
          catalogo.find((p) => p.id === rawProdId) ||
          catalogo.find((p) =>
            p.nome.toLowerCase().includes(String(orderJson.produto_nome || '').toLowerCase())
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
          cliente_telefone: String(orderJson.cliente_telefone || '').trim() || 'Não informado',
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
      switchToGuidedFallback(
        'Falha de conexão com o Gemini — alternado para o Roteiro Guiado automático.'
      );
    }
  };

  // Guided Mode Handlers
  const handleGuidedSelectProduct = (prod: CatalogoPublicoChatItem) => {
    if (prod.estoque_disponivel <= 0) return;
    setSelectedProductId(prod.id);
    setGuidedQty(1);
  };

  const handleGuidedConfirmProduct = () => {
    if (!selectedProduct) return;
    appendMessage(
      'user',
      `Quero ${guidedQty}x ${selectedProduct.nome} (${formatBRL(
        selectedProduct.preco_venda * guidedQty
      )})`
    );
    appendMessage('assistant', 'Ótima escolha! Agora informe seu nome e telefone/WhatsApp.');
    setGuidedStep('dados');
  };

  const handleGuidedConfirmDados = (e: React.FormEvent) => {
    e.preventDefault();
    if (!guidedNome.trim() || !guidedTelefone.trim()) return;
    appendMessage('user', `${guidedNome.trim()} · ${guidedTelefone.trim()}`);
    appendMessage('assistant', 'Perfeito! Qual o seu bairro e endereço completo para entrega?');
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
      `${enderecoFinal}, Bairro ${bairroFinal} (Taxa: ${formatBRL(fee)})`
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
      produto_id: selectedProduct.id,
      quantidade: guidedQty,
      taxa_entrega: guidedDeliveryFee,
      forma_pagamento: guidedPagamento,
    });
  };

  const whatsappUrl = useMemo(() => {
    if (!confirmedOrder) return null;
    const rawPhone = String(config.whatsapp_loja || '').replace(/\D/g, '');
    const msg = [
      `Olá! Acabei de confirmar meu pedido pelo atendimento online:`,
      confirmedOrder.pedido_id ? `Pedido: #${confirmedOrder.pedido_id.slice(0, 8)}` : null,
      `Cliente: ${confirmedOrder.cliente_nome}`,
      `Item: ${confirmedOrder.quantidade}x ${confirmedOrder.produto_nome}`,
      `Endereço: ${confirmedOrder.endereco} - ${confirmedOrder.bairro}`,
      `Taxa de entrega: ${formatBRL(confirmedOrder.taxa_entrega)}`,
      `Total: ${formatBRL(confirmedOrder.valor_total)}`,
      `Pagamento: ${PAYMENT_LABELS[confirmedOrder.forma_pagamento] || confirmedOrder.forma_pagamento}`,
    ]
      .filter(Boolean)
      .join('\n');

    if (rawPhone.length >= 10) {
      const normalized = rawPhone.startsWith('55') ? rawPhone : `55${rawPhone}`;
      return `https://wa.me/${normalized}?text=${encodeURIComponent(msg)}`;
    }
    return `https://wa.me/?text=${encodeURIComponent(msg)}`;
  }, [confirmedOrder, config.whatsapp_loja]);

  return (
    <div
      className={
        embedded
          ? 'flex flex-col h-[78vh] max-h-[760px] w-full bg-canvas text-ink overflow-hidden'
          : 'min-h-screen w-full max-w-full bg-canvas text-ink flex flex-col items-center justify-center sm:p-4 overflow-x-hidden'
      }
    >
      <div
        className={
          embedded
            ? 'flex flex-col flex-1 min-h-0 w-full bg-surface'
            : 'w-full max-w-xl h-screen sm:h-[88vh] sm:max-h-[820px] bg-surface sm:rounded-3xl sm:border sm:border-border gema-elevated-shadow flex flex-col overflow-hidden'
        }
      >
        {/* Header */}
        <header className="gema-gradient text-white px-4 py-3.5 shrink-0 flex items-center justify-between gap-2">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-2xl bg-white/15 border border-white/25 flex items-center justify-center shrink-0">
              {engineMode === 'gemini' ? (
                <Sparkles className="w-5 h-5 text-white" />
              ) : (
                <Bot className="w-5 h-5 text-white" />
              )}
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h1 className="font-display text-sm sm:text-base font-bold truncate">
                  {config.nome_atendente}
                </h1>
                {isTestMode && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-400 text-slate-950 text-[10px] font-extrabold uppercase tracking-wide shrink-0">
                    <FlaskConical className="w-3 h-3" />
                    Simulação
                  </span>
                )}
              </div>
              <p className="text-[11px] text-white/80 truncate flex items-center gap-1.5">
                <span className="w-2 h-2 rounded-full bg-emerald-400 inline-block shrink-0" />
                {engineMode === 'gemini'
                  ? 'Atendimento Inteligente Google Gemini'
                  : 'Atendimento Guiado Online'}
                {atendimentoSlug && atendimentoSlug !== 'loja'
                  ? ` · Consultor ${atendimentoSlug}`
                  : ''}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => void initConversation()}
              title="Reiniciar conversa"
              aria-label="Reiniciar conversa"
              className="min-h-[38px] min-w-[38px] px-2.5 rounded-xl bg-white/15 hover:bg-white/25 text-white text-xs font-semibold inline-flex items-center justify-center gap-1 cursor-pointer transition-colors"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Reiniciar</span>
            </button>
            {onClosePreview && (
              <button
                type="button"
                onClick={onClosePreview}
                aria-label="Fechar simulação"
                className="min-h-[38px] min-w-[38px] rounded-xl bg-white/15 hover:bg-white/25 text-white inline-flex items-center justify-center cursor-pointer transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>
        </header>

        {/* Sub-banner in Test Mode or Fallback */}
        {(isTestMode || fallbackNotice) && (
          <div className="px-4 py-2 bg-surface-2 border-b border-border flex flex-wrap items-center justify-between gap-2 text-[11px]">
            <div className="flex items-center gap-1.5 text-muted min-w-0">
              <AlertTriangle className="w-3.5 h-3.5 text-amber-500 shrink-0" />
              <span className="truncate">
                {fallbackNotice ||
                  `Modo de teste interno (?atendimento=${atendimentoSlug}&teste=1) — pedidos confirmados aqui testam o fluxo real.`}
              </span>
            </div>
            {engineMode === 'gemini' && (
              <button
                type="button"
                onClick={() => switchToGuidedFallback('Alternado manualmente para Roteiro Guiado.')}
                className="text-primary font-semibold hover:underline cursor-pointer shrink-0"
              >
                Testar Roteiro Guiado
              </button>
            )}
          </div>
        )}

        {/* Chat Stream */}
        <div className="flex-1 min-h-0 overflow-y-auto px-3 sm:px-5 py-4 space-y-3 bg-canvas/55">
          {loading ? (
            <div className="h-full flex flex-col items-center justify-center gap-3 text-muted py-12">
              <GemaLogo size="sm" />
              <div className="flex items-center gap-2 text-xs font-semibold">
                <div className="w-4 h-4 border-2 border-primary border-t-transparent rounded-full animate-spin" />
                <span>Conectando ao atendimento...</span>
              </div>
            </div>
          ) : loadError ? (
            <div className="py-6 space-y-3">
              <SupabaseErrorAlert error={loadError} />
              <button
                type="button"
                onClick={() => void initConversation()}
                className="w-full min-h-[44px] rounded-2xl gema-gradient text-white text-xs font-bold cursor-pointer"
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
                return (
                  <div
                    key={msg.id}
                    className={`flex items-end gap-2 ${
                      isUser ? 'justify-end' : 'justify-start'
                    }`}
                  >
                    {!isUser && (
                      <div className="w-7 h-7 rounded-xl bg-primary-soft text-primary flex items-center justify-center shrink-0">
                        <Bot className="w-4 h-4" />
                      </div>
                    )}

                    <div
                      className={`max-w-[85%] rounded-2xl px-3.5 py-2.5 text-sm leading-relaxed whitespace-pre-wrap break-words shadow-xs ${
                        isUser
                          ? 'gema-gradient text-white rounded-br-sm'
                          : 'bg-surface border border-border text-ink rounded-bl-sm'
                      }`}
                    >
                      <p>{msg.text}</p>
                      <span
                        className={`block text-[10px] mt-1 text-right ${
                          isUser ? 'text-white/75' : 'text-muted'
                        }`}
                      >
                        {msg.timestamp}
                      </span>
                    </div>

                    {isUser && (
                      <div className="w-7 h-7 rounded-xl bg-surface-2 border border-border text-muted flex items-center justify-center shrink-0">
                        <User className="w-4 h-4" />
                      </div>
                    )}
                  </div>
                );
              })}

              {sendingAi && (
                <div className="flex items-end gap-2 justify-start">
                  <div className="w-7 h-7 rounded-xl bg-primary-soft text-primary flex items-center justify-center shrink-0">
                    <Bot className="w-4 h-4" />
                  </div>
                  <div className="bg-surface border border-border rounded-2xl rounded-bl-sm px-4 py-3 flex items-center gap-1.5">
                    <span className="w-2 h-2 rounded-full bg-primary/70 animate-bounce" />
                    <span className="w-2 h-2 rounded-full bg-primary/70 animate-bounce [animation-delay:150ms]" />
                    <span className="w-2 h-2 rounded-full bg-primary/70 animate-bounce [animation-delay:300ms]" />
                  </div>
                </div>
              )}

              {/* GUIDED INTERACTIVE FALLBACK FLOW */}
              {engineMode === 'guided' && !confirmedOrder && (
                <div className="pt-2 space-y-3">
                  {guidedStep === 'produto' && (
                    <div className="p-3.5 rounded-2xl bg-surface border border-border space-y-3 gema-card-shadow">
                      <div className="flex items-center justify-between gap-2">
                        <p className="text-xs font-bold text-ink flex items-center gap-1.5">
                          <Package className="w-4 h-4 text-primary" />
                          Escolha seu produto ou kit
                        </p>
                        <span className="text-[11px] text-muted">
                          {catalogo.length} disponíveis
                        </span>
                      </div>

                      {catalogo.length === 0 ? (
                        <p className="text-xs text-muted">
                          Nenhum produto ativo encontrado no catálogo público.
                        </p>
                      ) : (
                        <div className="grid grid-cols-1 gap-2">
                          {catalogo.map((prod) => {
                            const outOfStock = prod.estoque_disponivel <= 0;
                            const selected = selectedProductId === prod.id;
                            return (
                              <button
                                key={prod.id}
                                type="button"
                                disabled={outOfStock}
                                onClick={() => handleGuidedSelectProduct(prod)}
                                className={`min-h-[54px] px-3.5 py-2.5 rounded-xl border text-left flex items-center justify-between gap-2 transition-all ${
                                  outOfStock
                                    ? 'bg-surface-2 border-border opacity-50 cursor-not-allowed'
                                    : selected
                                    ? 'border-primary bg-primary-soft shadow-xs cursor-pointer'
                                    : 'bg-surface-2/60 border-border hover:border-primary/40 cursor-pointer'
                                }`}
                              >
                                <div className="min-w-0">
                                  <p className="text-xs sm:text-sm font-bold text-ink truncate">
                                    {prod.nome}
                                  </p>
                                  <p className="text-[11px] text-muted">
                                    {outOfStock
                                      ? 'Sem estoque'
                                      : `${prod.estoque_disponivel} em estoque`}
                                  </p>
                                </div>
                                <strong className="font-mono-num text-sm font-extrabold text-primary shrink-0">
                                  {formatBRL(prod.preco_venda)}
                                </strong>
                              </button>
                            );
                          })}
                        </div>
                      )}

                      {selectedProduct && (
                        <div className="pt-2 border-t border-border flex flex-wrap items-center justify-between gap-3">
                          <div className="flex items-center gap-2">
                            <span className="text-xs font-semibold text-muted">Qtd:</span>
                            <button
                              type="button"
                              onClick={() => setGuidedQty((q) => Math.max(1, q - 1))}
                              className="w-9 h-9 rounded-xl border border-border bg-surface-2 flex items-center justify-center cursor-pointer"
                              aria-label="Diminuir quantidade"
                            >
                              <Minus className="w-4 h-4" />
                            </button>
                            <span className="font-mono-num text-sm font-bold w-6 text-center">
                              {guidedQty}
                            </span>
                            <button
                              type="button"
                              onClick={() =>
                                setGuidedQty((q) =>
                                  Math.min(
                                    Math.max(1, selectedProduct.estoque_disponivel),
                                    q + 1
                                  )
                                )
                              }
                              className="w-9 h-9 rounded-xl border border-border bg-surface-2 flex items-center justify-center cursor-pointer"
                              aria-label="Aumentar quantidade"
                            >
                              <Plus className="w-4 h-4" />
                            </button>
                          </div>

                          <button
                            type="button"
                            onClick={handleGuidedConfirmProduct}
                            className="min-h-[42px] px-4 rounded-xl gema-gradient text-white text-xs font-bold cursor-pointer shadow-sm"
                          >
                            Continuar ({formatBRL(selectedProduct.preco_venda * guidedQty)})
                          </button>
                        </div>
                      )}
                    </div>
                  )}

                  {guidedStep === 'dados' && (
                    <form
                      onSubmit={handleGuidedConfirmDados}
                      className="p-3.5 rounded-2xl bg-surface border border-border space-y-3 gema-card-shadow"
                    >
                      <p className="text-xs font-bold text-ink">Seus dados para entrega</p>
                      <input
                        type="text"
                        required
                        placeholder="Nome completo"
                        value={guidedNome}
                        onChange={(e) => setGuidedNome(e.target.value)}
                        className="w-full min-h-[44px] px-3.5 py-2 bg-surface-2 border border-border rounded-xl text-base sm:text-sm text-ink outline-none focus:border-primary"
                      />
                      <input
                        type="tel"
                        required
                        inputMode="tel"
                        placeholder="WhatsApp / Telefone com DDD"
                        value={guidedTelefone}
                        onChange={(e) => setGuidedTelefone(e.target.value)}
                        className="w-full min-h-[44px] px-3.5 py-2 bg-surface-2 border border-border rounded-xl text-base sm:text-sm text-ink outline-none focus:border-primary"
                      />
                      <div className="flex gap-2">
                        <button
                          type="button"
                          onClick={() => setGuidedStep('produto')}
                          className="min-h-[42px] px-3.5 rounded-xl border border-border text-xs font-semibold text-muted cursor-pointer"
                        >
                          Voltar
                        </button>
                        <button
                          type="submit"
                          className="flex-1 min-h-[42px] rounded-xl gema-gradient text-white text-xs font-bold cursor-pointer"
                        >
                          Continuar para Endereço
                        </button>
                      </div>
                    </form>
                  )}

                  {guidedStep === 'endereco' && (
                    <form
                      onSubmit={handleGuidedConfirmEndereco}
                      className="p-3.5 rounded-2xl bg-surface border border-border space-y-3 gema-card-shadow"
                    >
                      <p className="text-xs font-bold text-ink flex items-center gap-1.5">
                        <MapPin className="w-4 h-4 text-primary" />
                        Bairro e Endereço
                      </p>

                      {taxas.length > 0 && (
                        <div className="space-y-1.5">
                          <span className="block text-[11px] font-semibold text-muted">
                            Selecione seu bairro/região:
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
                                  className={`min-h-[36px] px-3 py-1.5 rounded-xl border text-xs font-semibold cursor-pointer transition-colors ${
                                    active
                                      ? 'bg-primary text-white border-primary'
                                      : 'bg-surface-2 border-border text-ink hover:border-primary/40'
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
                              className={`min-h-[36px] px-3 py-1.5 rounded-xl border text-xs font-semibold cursor-pointer ${
                                guidedOutroBairro
                                  ? 'bg-primary text-white border-primary'
                                  : 'bg-surface-2 border-border text-muted hover:text-ink'
                              }`}
                            >
                              Outro bairro ({formatBRL(config.taxa_entrega_padrao_fallback)})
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
                          className="w-full min-h-[44px] px-3.5 py-2 bg-surface-2 border border-border rounded-xl text-base sm:text-sm text-ink outline-none focus:border-primary"
                        />
                      )}

                      <input
                        type="text"
                        required
                        placeholder="Rua, número e complemento / referência"
                        value={guidedEndereco}
                        onChange={(e) => setGuidedEndereco(e.target.value)}
                        className="w-full min-h-[44px] px-3.5 py-2 bg-surface-2 border border-border rounded-xl text-base sm:text-sm text-ink outline-none focus:border-primary"
                      />

                      <div className="flex items-center justify-between text-xs bg-surface-2 px-3 py-2 rounded-xl border border-border">
                        <span className="text-muted">Taxa de entrega estimada:</span>
                        <strong className="font-mono-num text-ink">
                          {formatBRL(guidedDeliveryFee)}
                        </strong>
                      </div>

                      <div className="flex gap-2">
                        <button
                          type="button"
                          onClick={() => setGuidedStep('dados')}
                          className="min-h-[42px] px-3.5 rounded-xl border border-border text-xs font-semibold text-muted cursor-pointer"
                        >
                          Voltar
                        </button>
                        <button
                          type="submit"
                          disabled={!guidedBairro.trim() || !guidedEndereco.trim()}
                          className="flex-1 min-h-[42px] rounded-xl gema-gradient text-white text-xs font-bold cursor-pointer disabled:opacity-50"
                        >
                          Escolher Pagamento
                        </button>
                      </div>
                    </form>
                  )}

                  {guidedStep === 'pagamento' && (
                    <div className="p-3.5 rounded-2xl bg-surface border border-border space-y-2.5 gema-card-shadow">
                      <p className="text-xs font-bold text-ink">Forma de pagamento</p>
                      <div className="grid grid-cols-2 gap-2">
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
                            className="min-h-[44px] px-3 rounded-xl border border-border bg-surface-2 hover:border-primary hover:bg-primary-soft text-xs font-bold text-ink cursor-pointer transition-colors"
                          >
                            {pm.label}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  {guidedStep === 'revisao' && selectedProduct && (
                    <div className="p-4 rounded-2xl bg-surface border border-primary/40 space-y-3 gema-card-shadow">
                      <div className="flex items-center gap-2">
                        <ShoppingBag className="w-4 h-4 text-primary" />
                        <p className="text-xs font-bold text-ink">Revisão do Pedido</p>
                      </div>
                      <div className="text-xs space-y-1 text-muted">
                        <p>
                          <strong className="text-ink">Item:</strong> {guidedQty}x{' '}
                          {selectedProduct.nome} (
                          {formatBRL(selectedProduct.preco_venda * guidedQty)})
                        </p>
                        <p>
                          <strong className="text-ink">Cliente:</strong> {guidedNome} ·{' '}
                          {guidedTelefone}
                        </p>
                        <p>
                          <strong className="text-ink">Endereço:</strong> {guidedEndereco},{' '}
                          {guidedBairro}
                        </p>
                        <p>
                          <strong className="text-ink">Taxa de entrega:</strong>{' '}
                          {formatBRL(guidedDeliveryFee)}
                        </p>
                        <p>
                          <strong className="text-ink">Pagamento:</strong>{' '}
                          {PAYMENT_LABELS[guidedPagamento] || guidedPagamento}
                        </p>
                        <p className="pt-1 text-sm font-extrabold text-primary font-mono-num">
                          Total: {formatBRL(selectedProduct.preco_venda * guidedQty + guidedDeliveryFee)}
                        </p>
                      </div>

                      <div className="flex gap-2">
                        <button
                          type="button"
                          disabled={submittingOrder}
                          onClick={() => setGuidedStep('pagamento')}
                          className="min-h-[44px] px-3.5 rounded-xl border border-border text-xs font-semibold text-muted cursor-pointer"
                        >
                          Alterar
                        </button>
                        <button
                          type="button"
                          disabled={submittingOrder}
                          onClick={() => void handleGuidedFinalSubmit()}
                          className="flex-1 min-h-[44px] rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold cursor-pointer disabled:opacity-60"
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
                <div className="p-4 sm:p-5 rounded-2xl bg-emerald-50/90 dark:bg-emerald-950/45 border border-emerald-300 dark:border-emerald-700/70 space-y-3 gema-card-shadow">
                  <div className="flex items-start gap-2.5">
                    <div className="w-9 h-9 rounded-xl bg-emerald-600 text-white flex items-center justify-center shrink-0">
                      <CheckCircle2 className="w-5 h-5" />
                    </div>
                    <div className="min-w-0">
                      <h2 className="font-display text-sm sm:text-base font-extrabold text-emerald-950 dark:text-emerald-100">
                        ✅ Pedido Confirmado e Enviado para Separação!
                      </h2>
                      {confirmedOrder.pedido_id && (
                        <p className="text-[11px] font-mono-num text-emerald-800 dark:text-emerald-300">
                          Código: #{confirmedOrder.pedido_id.slice(0, 8)}
                        </p>
                      )}
                    </div>
                  </div>

                  <div className="p-3 rounded-xl bg-surface/90 border border-emerald-200 dark:border-emerald-800/60 text-xs space-y-1 text-ink">
                    <p>
                      <span className="text-muted">Produto:</span>{' '}
                      <strong>
                        {confirmedOrder.quantidade}x {confirmedOrder.produto_nome}
                      </strong>{' '}
                      ({formatBRL(confirmedOrder.valor_produtos)})
                    </p>
                    <p>
                      <span className="text-muted">Cliente:</span>{' '}
                      <strong>{confirmedOrder.cliente_nome}</strong> ·{' '}
                      {confirmedOrder.cliente_telefone}
                    </p>
                    <p>
                      <span className="text-muted">Entrega:</span> {confirmedOrder.endereco} —{' '}
                      {confirmedOrder.bairro} ({formatBRL(confirmedOrder.taxa_entrega)})
                    </p>
                    <p>
                      <span className="text-muted">Pagamento:</span>{' '}
                      <strong>
                        {PAYMENT_LABELS[confirmedOrder.forma_pagamento] ||
                          confirmedOrder.forma_pagamento}
                      </strong>
                    </p>
                    <p className="pt-1 text-sm font-extrabold font-mono-num text-emerald-700 dark:text-emerald-300">
                      Total do Pedido: {formatBRL(confirmedOrder.valor_total)}
                    </p>
                  </div>

                  <div className="flex flex-col sm:flex-row gap-2">
                    {whatsappUrl && (
                      <a
                        href={whatsappUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="flex-1 min-h-[44px] px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold inline-flex items-center justify-center gap-2 transition-colors"
                      >
                        <MessageCircle className="w-4 h-4" />
                        Abrir WhatsApp da Loja
                      </a>
                    )}
                    <button
                      type="button"
                      onClick={() => void initConversation()}
                      className="min-h-[44px] px-4 rounded-xl border border-border bg-surface text-xs font-semibold text-ink hover:bg-surface-2 cursor-pointer"
                    >
                      Fazer Novo Pedido
                    </button>
                  </div>
                </div>
              )}

              <div ref={messagesEndRef} />
            </>
          )}
        </div>

        {/* Bottom Text Composer (active in Gemini mode or general replies) */}
        {!loading && !loadError && !confirmedOrder && (
          <form
            onSubmit={handleSendUserMessage}
            className="p-3 bg-surface border-t border-border flex items-center gap-2 shrink-0"
          >
            <input
              type="text"
              disabled={sendingAi || submittingOrder}
              value={inputText}
              onChange={(e) => setInputText(e.target.value)}
              placeholder={
                engineMode === 'gemini'
                  ? 'Digite sua mensagem ou dúvida...'
                  : 'Ou digite uma mensagem...'
              }
              className="flex-1 min-w-0 min-h-[44px] px-4 py-2 bg-surface-2 border border-border rounded-2xl text-base sm:text-sm text-ink placeholder:text-muted outline-none focus:border-primary"
            />
            <button
              type="submit"
              disabled={!inputText.trim() || sendingAi || submittingOrder}
              aria-label="Enviar mensagem"
              className="min-h-[44px] min-w-[44px] px-4 rounded-2xl gema-gradient text-white font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50 shrink-0 shadow-sm"
            >
              <Send className="w-4 h-4" />
            </button>
          </form>
        )}
      </div>
    </div>
  );
};
