import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  BadgeCheck,
  Bot,
  Check,
  Copy,
  ExternalLink,
  FlaskConical,
  Globe,
  ImagePlus,
  Link2,
  MapPin,
  MessageCircle,
  MoreVertical,
  Pencil,
  Phone,
  Plus,
  RotateCcw,
  Save,
  Sparkles,
  Trash2,
  UserCheck,
  X,
} from 'lucide-react';
import toast from 'react-hot-toast';
import {
  ConfiguracaoAtendimentoIA,
  DEFAULT_CHAT_CONFIG,
  DEFAULT_SALES_PROMPT,
  DEFAULT_WA_TEMPLATES,
  deleteTaxaEntregaBairro,
  fetchAdminChatConfig,
  fetchSellersForChatLinks,
  fetchTaxasEntregaBairros,
  saveAdminChatConfig,
  saveTaxaEntregaBairro,
  saveWhatsappTemplates,
  SellerChatLinkItem,
  TaxaEntregaBairro,
  WhatsAppTemplateKey,
} from '../lib/publicChatApi';
import { cleanPhoneDigits, formatBRL } from '../lib/format';
import {
  SupabaseErrorAlert,
  SupabaseErrorState,
} from './SupabaseErrorAlert';
import { GemaCard } from './ui/Card';
import { Button } from './ui/Button';
import { Badge } from './ui/Badge';
import { ModalShell } from './ui/Modal';
import { PublicChatOrderView } from '../pages/PublicChatOrderView';

interface AdminAIChatPanelProps {
  refreshTrigger?: number;
}

export const AdminAIChatPanel: React.FC<AdminAIChatPanelProps> = ({
  refreshTrigger = 0,
}) => {
  const [loading, setLoading] = useState(true);
  const [savingConfig, setSavingConfig] = useState(false);
  const [errorState, setErrorState] = useState<SupabaseErrorState | null>(null);

  // Editable form state (configuracao_atendimento_ia where id = 1)
  const [nomeAtendente, setNomeAtendente] = useState(DEFAULT_CHAT_CONFIG.nome_atendente);
  const [fotoPerfilUrl, setFotoPerfilUrl] = useState('');
  const [telefoneContato, setTelefoneContato] = useState('');
  const [previewAvatarError, setPreviewAvatarError] = useState(false);
  const [usarIaGoogle, setUsarIaGoogle] = useState(false);
  const [mensagemBoasVindas, setMensagemBoasVindas] = useState(
    DEFAULT_CHAT_CONFIG.mensagem_boas_vindas
  );
  const [promptInstrucoes, setPromptInstrucoes] = useState(DEFAULT_SALES_PROMPT);
  const [taxaFallbackInput, setTaxaFallbackInput] = useState('10');
  const photoInputRef = useRef<HTMLInputElement | null>(null);

  // WhatsApp Automatic Message Templates (configuracao_atendimento_ia id = 1)
  const [msgConfirmacao, setMsgConfirmacao] = useState(
    DEFAULT_WA_TEMPLATES.msg_whatsapp_confirmacao
  );
  const [msgEmRota, setMsgEmRota] = useState(
    DEFAULT_WA_TEMPLATES.msg_whatsapp_em_rota
  );
  const [msgEntregue, setMsgEntregue] = useState(
    DEFAULT_WA_TEMPLATES.msg_whatsapp_entregue
  );
  const [activeWaField, setActiveWaField] =
    useState<WhatsAppTemplateKey>('confirmacao');
  const [savingWaTemplates, setSavingWaTemplates] = useState(false);
  const [savedWaFeedback, setSavedWaFeedback] = useState(false);
  const waConfirmacaoRef = useRef<HTMLTextAreaElement | null>(null);
  const waEmRotaRef = useRef<HTMLTextAreaElement | null>(null);
  const waEntregueRef = useRef<HTMLTextAreaElement | null>(null);

  // Neighborhood fees (taxas_entrega_bairros)
  const [taxas, setTaxas] = useState<TaxaEntregaBairro[]>([]);
  const [newBairro, setNewBairro] = useState('');
  const [newTaxaValor, setNewTaxaValor] = useState('');
  const [editingTaxaId, setEditingTaxaId] = useState<string | null>(null);
  const [editingBairroNome, setEditingBairroNome] = useState('');
  const [editingBairroValor, setEditingBairroValor] = useState('');
  const [savingTaxa, setSavingTaxa] = useState(false);
  const [deletingTaxaId, setDeletingTaxaId] = useState<string | null>(null);

  // Sellers for unique links
  const [sellers, setSellers] = useState<SellerChatLinkItem[]>([]);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  // Preview simulation modal
  const [previewOpen, setPreviewOpen] = useState(false);
  const [previewSlug, setPreviewSlug] = useState('loja');

  const appOrigin =
    typeof window !== 'undefined' ? window.location.origin : '';

  const applyConfigToForm = useCallback((cfg: ConfiguracaoAtendimentoIA) => {
    setNomeAtendente(cfg.nome_atendente);
    setFotoPerfilUrl(cfg.foto_perfil_url || '');
    setTelefoneContato(cfg.telefone_contato || '');
    setPreviewAvatarError(false);
    setUsarIaGoogle(cfg.usar_ia_google);
    setMensagemBoasVindas(cfg.mensagem_boas_vindas);
    setPromptInstrucoes(cfg.prompt_instrucoes_vendas || DEFAULT_SALES_PROMPT);
    setTaxaFallbackInput(
      cfg.taxa_entrega_padrao_fallback > 0
        ? String(cfg.taxa_entrega_padrao_fallback)
        : ''
    );
    setMsgConfirmacao(
      cfg.msg_whatsapp_confirmacao ||
        DEFAULT_WA_TEMPLATES.msg_whatsapp_confirmacao
    );
    setMsgEmRota(
      cfg.msg_whatsapp_em_rota || DEFAULT_WA_TEMPLATES.msg_whatsapp_em_rota
    );
    setMsgEntregue(
      cfg.msg_whatsapp_entregue || DEFAULT_WA_TEMPLATES.msg_whatsapp_entregue
    );
  }, []);

  const loadAll = useCallback(async () => {
    setLoading(true);
    setErrorState(null);

    const [cfgRes, taxasRes, sellersRes] = await Promise.all([
      fetchAdminChatConfig(),
      fetchTaxasEntregaBairros(),
      fetchSellersForChatLinks(),
    ]);

    if (!cfgRes.ok && cfgRes.error) {
      setErrorState(cfgRes.error);
    } else if (cfgRes.data) {
      applyConfigToForm(cfgRes.data);
    }

    if (taxasRes.ok && taxasRes.data) {
      setTaxas(taxasRes.data);
    } else if (!taxasRes.ok && taxasRes.error) {
      setErrorState((prev) => prev || taxasRes.error || null);
    }

    if (sellersRes.ok && sellersRes.data) {
      setSellers(sellersRes.data);
    }

    setLoading(false);
  }, [applyConfigToForm]);

  useEffect(() => {
    void loadAll();
  }, [loadAll, refreshTrigger]);

  const handleSaveConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingConfig(true);
    setErrorState(null);

    const parsedFallback = Number(
      String(taxaFallbackInput || '0').replace(',', '.')
    );
    const safeFallback =
      Number.isFinite(parsedFallback) && parsedFallback >= 0 ? parsedFallback : 0;

    const res = await saveAdminChatConfig({
      nome_atendente: nomeAtendente,
      foto_perfil_url: fotoPerfilUrl.trim() || null,
      telefone_contato: telefoneContato.trim() || null,
      usar_ia_google: usarIaGoogle,
      mensagem_boas_vindas: mensagemBoasVindas,
      prompt_instrucoes_vendas: promptInstrucoes,
      taxa_entrega_padrao_fallback: safeFallback,
    });

    setSavingConfig(false);

    if (!res.ok || !res.data) {
      setErrorState(
        res.error || { message: 'Erro ao salvar configurações do atendente.', details: null }
      );
      return;
    }

    applyConfigToForm(res.data);
    toast.success('Configurações do atendente salvas com sucesso!');
  };

  const handleInsertVariable = (token: string) => {
    const targetMap: Record<
      WhatsAppTemplateKey,
      {
        value: string;
        setter: React.Dispatch<React.SetStateAction<string>>;
        ref: React.RefObject<HTMLTextAreaElement | null>;
      }
    > = {
      aprovado: {
        value: DEFAULT_WA_TEMPLATES.msg_whatsapp_aprovado,
        setter: setMsgConfirmacao,
        ref: waConfirmacaoRef,
      },
      confirmacao: {
        value: msgConfirmacao,
        setter: setMsgConfirmacao,
        ref: waConfirmacaoRef,
      },
      em_rota: {
        value: msgEmRota,
        setter: setMsgEmRota,
        ref: waEmRotaRef,
      },
      proxima: {
        value: DEFAULT_WA_TEMPLATES.msg_whatsapp_proxima,
        setter: setMsgEmRota,
        ref: waEmRotaRef,
      },
      entregue: {
        value: msgEntregue,
        setter: setMsgEntregue,
        ref: waEntregueRef,
      },
    };

    const current = targetMap[activeWaField];
    const el = current.ref.current;
    if (el && typeof el.selectionStart === 'number') {
      const start = el.selectionStart;
      const end = el.selectionEnd ?? start;
      const next =
        current.value.slice(0, start) + token + current.value.slice(end);
      current.setter(next);
      requestAnimationFrame(() => {
        el.focus();
        const caret = start + token.length;
        el.setSelectionRange(caret, caret);
      });
    } else {
      current.setter((prev) =>
        prev ? `${prev}${prev.endsWith(' ') || prev.endsWith('\n') ? '' : ' '}${token}` : token
      );
    }
  };

  const handleSaveWhatsappTemplates = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingWaTemplates(true);
    setErrorState(null);

    const res = await saveWhatsappTemplates({
      msg_whatsapp_confirmacao: msgConfirmacao,
      msg_whatsapp_em_rota: msgEmRota,
      msg_whatsapp_entregue: msgEntregue,
    });

    setSavingWaTemplates(false);

    if (!res.ok || !res.data) {
      setErrorState(
        res.error || {
          message: 'Erro ao salvar modelos de mensagem do WhatsApp.',
          details: null,
        }
      );
      return;
    }

    setMsgConfirmacao(res.data.msg_whatsapp_confirmacao);
    setMsgEmRota(res.data.msg_whatsapp_em_rota);
    setMsgEntregue(res.data.msg_whatsapp_entregue);
    setSavedWaFeedback(true);
    toast.success('Mensagens padrão do WhatsApp salvas!');
    setTimeout(() => setSavedWaFeedback(false), 3000);
  };

  const handlePhotoFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      toast.error('Selecione um arquivo de imagem válido (JPG, PNG, WebP).');
      return;
    }

    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        const maxSide = 220;
        const scale = Math.min(1, maxSide / Math.max(img.width, img.height));
        const width = Math.max(1, Math.round(img.width * scale));
        const height = Math.max(1, Math.round(img.height * scale));
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) return;
        ctx.drawImage(img, 0, 0, width, height);
        const compressed = canvas.toDataURL('image/jpeg', 0.84);
        setFotoPerfilUrl(compressed);
        setPreviewAvatarError(false);
        toast.success('Logo carregada! Clique em Salvar para publicar.');
      };
      img.onerror = () => {
        toast.error('Não foi possível processar esta imagem.');
      };
      img.src = String(reader.result || '');
    };
    reader.readAsDataURL(file);
  };

  const handleAddTaxa = async (e: React.FormEvent) => {
    e.preventDefault();
    const valorNum = Number(String(newTaxaValor || '0').replace(',', '.'));
    if (!newBairro.trim()) {
      toast.error('Informe o nome do bairro ou região.');
      return;
    }
    if (!Number.isFinite(valorNum) || valorNum < 0) {
      toast.error('Informe um valor de taxa válido.');
      return;
    }

    setSavingTaxa(true);
    const res = await saveTaxaEntregaBairro({
      bairro_ou_regiao: newBairro,
      valor_taxa: valorNum,
    });
    setSavingTaxa(false);

    if (!res.ok || !res.data) {
      setErrorState(
        res.error || { message: 'Não foi possível adicionar a taxa do bairro.', details: null }
      );
      return;
    }

    setTaxas((prev) =>
      [...prev, res.data!].sort((a, b) =>
        a.bairro_ou_regiao.localeCompare(b.bairro_ou_regiao, 'pt-BR')
      )
    );
    setNewBairro('');
    setNewTaxaValor('');
    toast.success(`Taxa para "${res.data.bairro_ou_regiao}" adicionada!`);
  };

  const handleStartEditTaxa = (item: TaxaEntregaBairro) => {
    setEditingTaxaId(item.id);
    setEditingBairroNome(item.bairro_ou_regiao);
    setEditingBairroValor(item.valor_taxa > 0 ? String(item.valor_taxa) : '');
  };

  const handleSaveEditTaxa = async (id: string) => {
    const valorNum = Number(String(editingBairroValor || '0').replace(',', '.'));
    if (!editingBairroNome.trim()) {
      toast.error('O nome do bairro não pode ficar vazio.');
      return;
    }
    if (!Number.isFinite(valorNum) || valorNum < 0) {
      toast.error('Informe um valor válido.');
      return;
    }

    setSavingTaxa(true);
    const res = await saveTaxaEntregaBairro({
      id,
      bairro_ou_regiao: editingBairroNome,
      valor_taxa: valorNum,
    });
    setSavingTaxa(false);

    if (!res.ok || !res.data) {
      setErrorState(
        res.error || { message: 'Não foi possível atualizar a taxa.', details: null }
      );
      return;
    }

    setTaxas((prev) =>
      prev
        .map((t) => (t.id === id ? res.data! : t))
        .sort((a, b) => a.bairro_ou_regiao.localeCompare(b.bairro_ou_regiao, 'pt-BR'))
    );
    setEditingTaxaId(null);
    toast.success('Taxa atualizada!');
  };

  const handleDeleteTaxa = async (item: TaxaEntregaBairro) => {
    setDeletingTaxaId(item.id);
    const res = await deleteTaxaEntregaBairro(item.id);
    setDeletingTaxaId(null);

    if (!res.ok) {
      setErrorState(
        res.error || { message: 'Erro ao remover taxa do bairro.', details: null }
      );
      return;
    }

    setTaxas((prev) => prev.filter((t) => t.id !== item.id));
    toast.success(`Taxa de "${item.bairro_ou_regiao}" removida.`);
  };

  const handleCopyLink = async (key: string, url: string, label: string) => {
    try {
      await navigator.clipboard.writeText(url);
      setCopiedKey(key);
      toast.success(`Link de ${label} copiado!`);
      setTimeout(() => {
        setCopiedKey((curr) => (curr === key ? null : curr));
      }, 2200);
    } catch {
      toast.error('Não foi possível copiar automaticamente.');
    }
  };

  const openSimulationModal = (slug = 'loja') => {
    setPreviewSlug(slug);
    setPreviewOpen(true);
  };

  const storePublicUrl = `${appOrigin}/pedido`;
  const storeTestUrl = `${appOrigin}/pedido?teste=1`;

  return (
    <div className="space-y-6">
      {/* Hero Banner + Testar Chat Agora */}
      <div className="rounded-3xl gema-gradient text-white p-5 sm:p-6 gema-elevated-shadow flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="space-y-1.5 min-w-0">
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-white/15 border border-white/20 text-xs font-bold">
            <Bot className="w-3.5 h-3.5" />
            <span>Atendimento Conversacional 24h</span>
          </div>
          <h2 className="font-display text-xl sm:text-2xl font-extrabold tracking-tight">
            🤖 Atendimento IA &amp; Links de Venda
          </h2>
          <p className="text-xs sm:text-sm text-white/85 max-w-2xl leading-relaxed">
            Configure o roteiro do vendedor virtual com inteligência artificial integrada no servidor (
            <span className="font-semibold">Google Gemini</span>), gerencie
            taxas por bairro e compartilhe links exclusivos para clientes fecharem pedidos sem login.
          </p>
        </div>

        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={() => openSimulationModal('loja')}
            className="min-h-[48px] px-5 py-3 rounded-2xl bg-white text-[#4B0BDB] font-display font-extrabold text-sm sm:text-base shadow-lg hover:bg-white/95 active:scale-[0.99] transition-all cursor-pointer inline-flex items-center justify-center gap-2"
          >
            <FlaskConical className="w-5 h-5 shrink-0" />
            <span>🧪 Testar Chat Agora (Simulação Interna)</span>
          </button>

          <a
            href={storeTestUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="min-h-[48px] px-4 py-3 rounded-2xl bg-white/15 hover:bg-white/25 border border-white/25 text-white font-semibold text-xs sm:text-sm transition-colors inline-flex items-center justify-center gap-2"
            title="Abrir simulação em nova aba"
          >
            <ExternalLink className="w-4 h-4 shrink-0" />
            <span>Abrir em nova aba</span>
          </a>
        </div>
      </div>

      <SupabaseErrorAlert
        error={errorState}
        onDismiss={() => setErrorState(null)}
      />

      {loading ? (
        <GemaCard className="p-8 text-center">
          <div className="inline-flex items-center gap-2.5 text-sm font-semibold text-muted">
            <div className="w-4 h-4 border-2 border-primary border-t-transparent rounded-full animate-spin" />
            <span>Carregando configurações do atendente e links...</span>
          </div>
        </GemaCard>
      ) : (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
          {/* Left Column: Editable Form (configuracao_atendimento_ia id = 1) */}
          <div className="xl:col-span-7 space-y-5">
            <form onSubmit={handleSaveConfig}>
            <GemaCard className="p-5 sm:p-6 space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-border">
                <div className="flex items-center gap-2.5">
                  <div className="w-10 h-10 rounded-2xl bg-primary-soft text-primary flex items-center justify-center shrink-0">
                    <Sparkles className="w-5 h-5" />
                  </div>
                  <div>
                    <h3 className="font-display font-bold text-base text-ink">
                      Configuração do Atendente Virtual
                    </h3>
                    <p className="text-xs text-muted">
                      Salvo diretamente na tabela <span className="font-mono">configuracao_atendimento_ia</span>
                    </p>
                  </div>
                </div>
                <Badge tone={usarIaGoogle ? 'success' : 'neutral'}>
                  {usarIaGoogle ? 'Google Gemini Ativo' : 'Roteiro Guiado'}
                </Badge>
              </div>

              {/* Nome do Atendente / Loja + Telefone + Taxa Fallback */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-bold uppercase tracking-wider text-muted mb-1.5">
                    Nome do Atendente / Loja
                  </label>
                  <input
                    type="text"
                    value={nomeAtendente}
                    onChange={(e) => setNomeAtendente(e.target.value)}
                    placeholder="Ex: Sabor Caipira · Atendimento"
                    className="w-full min-h-[44px] px-3.5 py-2.5 rounded-xl bg-surface-2 border border-border text-base sm:text-sm text-ink focus:outline-none focus:ring-2 focus:ring-primary/30 focus:border-primary"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold uppercase tracking-wider text-muted mb-1.5">
                    Telefone / WhatsApp para Ligação no Chat
                  </label>
                  <input
                    type="tel"
                    inputMode="tel"
                    value={telefoneContato}
                    onChange={(e) => setTelefoneContato(e.target.value)}
                    placeholder="Ex: (11) 99999-9999"
                    className="w-full min-h-[44px] px-3.5 py-2.5 rounded-xl bg-surface-2 border border-border text-base sm:text-sm text-ink focus:outline-none focus:ring-2 focus:ring-primary/30 focus:border-primary"
                  />
                  <p className="text-[11px] text-muted mt-1">
                    Ativa o botão de ligação no cabeçalho do chat (deixe vazio para ocultar).
                  </p>
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold uppercase tracking-wider text-muted mb-1.5">
                  Taxa de Entrega Padrão (Fallback)
                </label>
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  inputMode="decimal"
                  value={taxaFallbackInput}
                  onChange={(e) => setTaxaFallbackInput(e.target.value)}
                  placeholder="Ex: 10,00"
                  className="w-full sm:max-w-xs min-h-[44px] px-3.5 py-2.5 rounded-xl bg-surface-2 border border-border text-base sm:text-sm font-mono-num text-ink focus:outline-none focus:ring-2 focus:ring-primary/30 focus:border-primary"
                />
                <p className="text-[11px] text-muted mt-1">
                  Usada quando o bairro do cliente não estiver na tabela ao lado.
                </p>
              </div>

              {/* Foto de Perfil do Chat (URL da Logo) + Upload + Live WhatsApp Preview */}
              <div className="p-3.5 rounded-2xl border border-border bg-surface-2/60 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label className="block text-xs font-bold uppercase tracking-wider text-muted">
                    Foto de Perfil do Chat (URL da Logo)
                  </label>
                  <div className="flex items-center gap-1.5">
                    <input
                      ref={photoInputRef}
                      type="file"
                      accept="image/*"
                      onChange={handlePhotoFileUpload}
                      className="hidden"
                    />
                    <button
                      type="button"
                      onClick={() => photoInputRef.current?.click()}
                      className="h-8 px-2.5 rounded-lg border border-primary/40 bg-primary-soft text-primary text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer hover:opacity-90"
                    >
                      <ImagePlus className="w-3.5 h-3.5" />
                      <span>Enviar Logo</span>
                    </button>
                    {fotoPerfilUrl && (
                      <button
                        type="button"
                        onClick={() => {
                          setFotoPerfilUrl('');
                          setPreviewAvatarError(false);
                        }}
                        className="h-8 px-2 rounded-lg border border-border bg-surface text-muted hover:text-danger text-xs font-semibold inline-flex items-center gap-1 cursor-pointer"
                        title="Remover foto"
                      >
                        <X className="w-3.5 h-3.5" />
                        <span>Limpar</span>
                      </button>
                    )}
                  </div>
                </div>

                <input
                  type="text"
                  value={fotoPerfilUrl}
                  onChange={(e) => {
                    setFotoPerfilUrl(e.target.value);
                    setPreviewAvatarError(false);
                  }}
                  placeholder="https://... (cole a URL da logo ou clique em Enviar Logo)"
                  className="w-full min-h-[42px] px-3 py-2 rounded-xl bg-surface border border-border text-base sm:text-xs text-ink focus:outline-none focus:ring-2 focus:ring-primary/30 focus:border-primary"
                />

                {/* Preview em tempo real do cabeçalho estilo WhatsApp */}
                <div className="space-y-1">
                  <span className="block text-[10px] font-bold uppercase tracking-wider text-muted">
                    Preview em tempo real (Cabeçalho WhatsApp)
                  </span>
                  <div className="rounded-xl overflow-hidden border border-border shadow-sm">
                    <div className="bg-[#075E54] text-white px-3 py-2.5 flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2.5 min-w-0">
                        {fotoPerfilUrl && !previewAvatarError ? (
                          <img
                            src={fotoPerfilUrl}
                            alt={nomeAtendente || 'Preview'}
                            onError={() => setPreviewAvatarError(true)}
                            className="w-10 h-10 rounded-full object-cover border border-white/20 shrink-0 bg-emerald-800"
                          />
                        ) : (
                          <div className="w-10 h-10 rounded-full bg-emerald-600 border border-white/20 flex items-center justify-center text-xs font-extrabold text-white shrink-0">
                            {(nomeAtendente || 'AT')
                              .trim()
                              .split(/\s+/)
                              .slice(0, 2)
                              .map((w) => w[0]?.toUpperCase() || '')
                              .join('') || 'AT'}
                          </div>
                        )}
                        <div className="min-w-0">
                          <div className="flex items-center gap-1 min-w-0">
                            <p className="text-sm font-bold leading-tight truncate">
                              {nomeAtendente.trim() || 'Atendimento Oficial'}
                            </p>
                            <BadgeCheck className="w-4 h-4 text-white fill-[#1D9BF0] shrink-0" />
                          </div>
                          <p className="text-[11px] text-emerald-200 leading-tight mt-0.5">
                            online
                          </p>
                        </div>
                      </div>
                      <div className="flex items-center gap-2 text-white/80 shrink-0">
                        {cleanPhoneDigits(telefoneContato).length >= 8 && (
                          <Phone className="w-4 h-4" />
                        )}
                        <MoreVertical className="w-4 h-4" />
                      </div>
                    </div>
                  </div>
                </div>
              </div>

              {/* Switch Ativar IA Google Gemini */}
              <div className="p-4 rounded-2xl border border-border bg-surface-2/70 flex items-center justify-between gap-4">
                <div className="min-w-0">
                  <p className="font-display font-bold text-sm text-ink">
                    Ativar Inteligência Artificial Google Gemini
                  </p>
                  <p className="text-xs text-muted mt-0.5 leading-relaxed">
                    {usarIaGoogle
                      ? 'Ligado: a IA conversa naturalmente seguindo seu roteiro, consulta o estoque ao vivo e fecha o pedido.'
                      : 'Desligado: usa o fluxo passo a passo guiado por botões (sem precisar de chave de API).'}
                  </p>
                </div>

                <button
                  type="button"
                  role="switch"
                  aria-checked={usarIaGoogle}
                  onClick={() => setUsarIaGoogle((prev) => !prev)}
                  className={`relative inline-flex h-8 w-14 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 focus:outline-none focus:ring-2 focus:ring-primary/40 ${
                    usarIaGoogle ? 'bg-emerald-500' : 'bg-slate-300 dark:bg-slate-700'
                  }`}
                >
                  <span
                    className={`pointer-events-none inline-block h-7 w-7 transform rounded-full bg-white shadow-sm ring-0 transition duration-200 ${
                      usarIaGoogle ? 'translate-x-6' : 'translate-x-0'
                    }`}
                  />
                </button>
              </div>

              {/* Mensagem de Boas-vindas */}
              <div>
                <label className="block text-xs font-bold uppercase tracking-wider text-muted mb-1.5">
                  Mensagem de Boas-vindas
                </label>
                <textarea
                  rows={2}
                  value={mensagemBoasVindas}
                  onChange={(e) => setMensagemBoasVindas(e.target.value)}
                  placeholder="Primeira mensagem exibida ao cliente ao abrir o link..."
                  className="w-full px-3.5 py-2.5 rounded-xl bg-surface-2 border border-border text-base sm:text-sm text-ink focus:outline-none focus:ring-2 focus:ring-primary/30 focus:border-primary resize-y"
                />
              </div>

              {/* Prompt de Instruções e Roteiro de Vendas */}
              <div>
                <div className="flex flex-wrap items-center justify-between gap-2 mb-1.5">
                  <label className="block text-xs font-bold uppercase tracking-wider text-muted">
                    Prompt / Roteiro de Vendas da IA
                  </label>
                  <button
                    type="button"
                    onClick={() => setPromptInstrucoes(DEFAULT_SALES_PROMPT)}
                    className="inline-flex items-center gap-1 text-xs font-semibold text-primary hover:underline cursor-pointer"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>Restaurar roteiro padrão</span>
                  </button>
                </div>
                <textarea
                  rows={8}
                  value={promptInstrucoes}
                  onChange={(e) => setPromptInstrucoes(e.target.value)}
                  placeholder="Descreva o tom de voz, regras de venda, apresentação dos kits e perguntas obrigatórias..."
                  className="w-full px-3.5 py-3 rounded-xl bg-surface-2 border border-border text-base sm:text-sm text-ink leading-relaxed focus:outline-none focus:ring-2 focus:ring-primary/30 focus:border-primary resize-y"
                />
                <p className="text-[11px] text-muted mt-1.5">
                  O catálogo atualizado de produtos, o estoque disponível e a tabela de taxas por
                  bairro são injetados automaticamente junto com este roteiro.
                </p>
              </div>

              <div className="pt-2 flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3">
                <Button
                  type="submit"
                  variant="primary"
                  size="lg"
                  disabled={savingConfig}
                  icon={<Save className="w-4 h-4" />}
                  className="w-full sm:w-auto"
                >
                  {savingConfig
                    ? 'Salvando...'
                    : '💾 Salvar Configurações do Atendente'}
                </Button>

                <Button
                  type="button"
                  variant="secondary"
                  size="lg"
                  onClick={() => openSimulationModal('loja')}
                  icon={<FlaskConical className="w-4 h-4" />}
                  className="w-full sm:w-auto"
                >
                  Testar Chat
                </Button>
              </div>
            </GemaCard>
            </form>

            {/* Mensagens Automáticas do WhatsApp */}
            <form onSubmit={handleSaveWhatsappTemplates}>
              <GemaCard className="p-4 sm:p-5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-border">
                  <div className="flex items-center gap-2 min-w-0">
                    <div className="w-8 h-8 rounded-xl bg-emerald-50 dark:bg-emerald-950/60 text-emerald-600 dark:text-emerald-400 flex items-center justify-center shrink-0">
                      <MessageCircle className="w-4 h-4" />
                    </div>
                    <div className="min-w-0">
                      <h3 className="font-display font-bold text-sm text-ink truncate">
                        💬 Mensagens Automáticas do WhatsApp
                      </h3>
                      <p className="text-[11px] text-muted truncate">
                        Modelos padrão usados ao confirmar, iniciar rota ou concluir pedidos
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setMsgConfirmacao(DEFAULT_WA_TEMPLATES.msg_whatsapp_confirmacao);
                      setMsgEmRota(DEFAULT_WA_TEMPLATES.msg_whatsapp_em_rota);
                      setMsgEntregue(DEFAULT_WA_TEMPLATES.msg_whatsapp_entregue);
                    }}
                    className="inline-flex items-center gap-1 text-[11px] font-semibold text-primary hover:underline cursor-pointer shrink-0"
                  >
                    <RotateCcw className="w-3 h-3" />
                    <span>Restaurar padrões</span>
                  </button>
                </div>

                {/* Clickable Variables Quick Insert */}
                <div className="p-2.5 rounded-xl bg-surface-2 border border-border space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-bold text-muted uppercase tracking-wide">
                      Inserir variável no campo ativo (
                      {activeWaField === 'confirmacao'
                        ? 'Confirmação'
                        : activeWaField === 'em_rota'
                        ? 'Em Rota'
                        : 'Entregue'}
                      ):
                    </span>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {[
                      { token: '{nome}', desc: 'Nome do cliente' },
                      { token: '{itens}', desc: 'Resumo dos itens' },
                      { token: '{total}', desc: 'Valor total em R$' },
                      { token: '{taxa}', desc: 'Taxa de entrega' },
                      { token: '{endereco}', desc: 'Endereço completo' },
                      { token: '{pagamento}', desc: 'Forma de pagamento' },
                      { token: '{observacoes}', desc: 'Data/horário ou obs' },
                    ].map((v) => (
                      <button
                        key={v.token}
                        type="button"
                        title={v.desc}
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => handleInsertVariable(v.token)}
                        className="h-7 px-2 rounded-lg bg-surface hover:bg-primary-soft border border-border hover:border-primary/40 text-[11px] font-mono font-bold text-primary cursor-pointer transition-colors"
                      >
                        {v.token}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="space-y-2.5">
                  <div>
                    <label className="block text-[11px] font-bold uppercase tracking-wide text-muted mb-1">
                      1. Confirmação de Pedido
                    </label>
                    <textarea
                      ref={waConfirmacaoRef}
                      rows={3}
                      value={msgConfirmacao}
                      onFocus={() => setActiveWaField('confirmacao')}
                      onChange={(e) => setMsgConfirmacao(e.target.value)}
                      className={`w-full px-3 py-2 rounded-xl bg-surface-2 border text-base sm:text-sm text-ink focus:outline-none resize-y ${
                        activeWaField === 'confirmacao'
                          ? 'border-primary ring-2 ring-primary/20'
                          : 'border-border'
                      }`}
                    />
                  </div>

                  <div>
                    <label className="block text-[11px] font-bold uppercase tracking-wide text-muted mb-1">
                      2. Pedido Saiu para Entrega / Em Rota
                    </label>
                    <textarea
                      ref={waEmRotaRef}
                      rows={3}
                      value={msgEmRota}
                      onFocus={() => setActiveWaField('em_rota')}
                      onChange={(e) => setMsgEmRota(e.target.value)}
                      className={`w-full px-3 py-2 rounded-xl bg-surface-2 border text-base sm:text-sm text-ink focus:outline-none resize-y ${
                        activeWaField === 'em_rota'
                          ? 'border-primary ring-2 ring-primary/20'
                          : 'border-border'
                      }`}
                    />
                  </div>

                  <div>
                    <label className="block text-[11px] font-bold uppercase tracking-wide text-muted mb-1">
                      3. Pedido Entregue
                    </label>
                    <textarea
                      ref={waEntregueRef}
                      rows={3}
                      value={msgEntregue}
                      onFocus={() => setActiveWaField('entregue')}
                      onChange={(e) => setMsgEntregue(e.target.value)}
                      className={`w-full px-3 py-2 rounded-xl bg-surface-2 border text-base sm:text-sm text-ink focus:outline-none resize-y ${
                        activeWaField === 'entregue'
                          ? 'border-primary ring-2 ring-primary/20'
                          : 'border-border'
                      }`}
                    />
                  </div>
                </div>

                <div className="pt-1 flex flex-wrap items-center justify-between gap-2">
                  <Button
                    type="submit"
                    variant="primary"
                    size="md"
                    disabled={savingWaTemplates}
                    icon={
                      savedWaFeedback ? (
                        <Check className="w-4 h-4" />
                      ) : (
                        <Save className="w-4 h-4" />
                      )
                    }
                    className="w-full sm:w-auto"
                  >
                    {savingWaTemplates
                      ? 'Salvando...'
                      : savedWaFeedback
                      ? 'Mensagens Padrão Salvas ✅'
                      : '💾 Salvar Mensagens Padrão'}
                  </Button>
                </div>
              </GemaCard>
            </form>
          </div>

          {/* Right Column: Neighborhood Delivery Fees + Seller Links */}
          <div className="xl:col-span-5 space-y-5">
            {/* Taxas por Bairro */}
            <GemaCard className="p-5 sm:p-6 space-y-4">
              <div className="flex items-center justify-between gap-2 pb-3 border-b border-border">
                <div className="flex items-center gap-2.5">
                  <div className="w-9 h-9 rounded-xl bg-primary-soft text-primary flex items-center justify-center shrink-0">
                    <MapPin className="w-4 h-4" />
                  </div>
                  <div>
                    <h3 className="font-display font-bold text-base text-ink">
                      Taxas de Entrega por Bairro
                    </h3>
                    <p className="text-xs text-muted">
                      {taxas.length} {taxas.length === 1 ? 'região cadastrada' : 'regiões cadastradas'}
                    </p>
                  </div>
                </div>
              </div>

              <form onSubmit={handleAddTaxa} className="grid grid-cols-1 sm:grid-cols-12 gap-2">
                <input
                  type="text"
                  value={newBairro}
                  onChange={(e) => setNewBairro(e.target.value)}
                  placeholder="Bairro ou região (ex: Centro)"
                  className="sm:col-span-6 min-h-[44px] px-3 py-2 rounded-xl bg-surface-2 border border-border text-base sm:text-sm text-ink focus:outline-none focus:ring-2 focus:ring-primary/30"
                />
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  inputMode="decimal"
                  value={newTaxaValor}
                  onChange={(e) => setNewTaxaValor(e.target.value)}
                  placeholder="Taxa (Ex: 8,00)"
                  className="sm:col-span-3 min-h-[44px] px-3 py-2 rounded-xl bg-surface-2 border border-border text-base sm:text-sm font-mono-num text-ink focus:outline-none focus:ring-2 focus:ring-primary/30"
                />
                <Button
                  type="submit"
                  variant="primary"
                  disabled={savingTaxa}
                  icon={<Plus className="w-4 h-4" />}
                  className="sm:col-span-3 min-h-[44px]"
                >
                  Adicionar
                </Button>
              </form>

              {taxas.length === 0 ? (
                <div className="p-4 rounded-2xl bg-surface-2 border border-dashed border-border text-xs text-muted text-center">
                  Nenhum bairro cadastrado ainda. Será usada a taxa padrão de{' '}
                  <strong className="text-ink">
                    {formatBRL(Number(String(taxaFallbackInput || '0').replace(',', '.')) || 0)}
                  </strong>
                  .
                </div>
              ) : (
                <div className="divide-y divide-border rounded-2xl border border-border overflow-hidden max-h-[280px] overflow-y-auto">
                  {taxas.map((item) => {
                    const isEditing = editingTaxaId === item.id;
                    return (
                      <div
                        key={item.id}
                        className="px-3.5 py-2.5 bg-surface flex items-center justify-between gap-2"
                      >
                        {isEditing ? (
                          <div className="flex-1 flex flex-wrap items-center gap-2">
                            <input
                              type="text"
                              value={editingBairroNome}
                              onChange={(e) => setEditingBairroNome(e.target.value)}
                              className="flex-1 min-w-[120px] min-h-[38px] px-2.5 py-1 rounded-lg bg-surface-2 border border-border text-sm text-ink"
                            />
                            <input
                              type="number"
                              min="0"
                              step="0.01"
                              inputMode="decimal"
                              value={editingBairroValor}
                              onChange={(e) => setEditingBairroValor(e.target.value)}
                              placeholder="0,00"
                              className="w-24 min-h-[38px] px-2.5 py-1 rounded-lg bg-surface-2 border border-border text-sm font-mono-num text-ink"
                            />
                            <button
                              type="button"
                              onClick={() => void handleSaveEditTaxa(item.id)}
                              disabled={savingTaxa}
                              className="px-2.5 py-1.5 rounded-lg bg-emerald-600 text-white text-xs font-bold cursor-pointer"
                            >
                              Salvar
                            </button>
                            <button
                              type="button"
                              onClick={() => setEditingTaxaId(null)}
                              className="px-2 py-1.5 rounded-lg bg-surface-2 text-muted text-xs font-semibold cursor-pointer"
                            >
                              Cancelar
                            </button>
                          </div>
                        ) : (
                          <>
                            <div className="min-w-0">
                              <p className="text-sm font-semibold text-ink truncate">
                                {item.bairro_ou_regiao}
                              </p>
                            </div>
                            <div className="flex items-center gap-1.5 shrink-0">
                              <span className="text-sm font-bold font-mono-num text-primary mr-1">
                                {formatBRL(item.valor_taxa)}
                              </span>
                              <button
                                type="button"
                                onClick={() => handleStartEditTaxa(item)}
                                aria-label={`Editar ${item.bairro_ou_regiao}`}
                                className="p-1.5 rounded-lg text-muted hover:text-ink hover:bg-surface-2 cursor-pointer"
                              >
                                <Pencil className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => void handleDeleteTaxa(item)}
                                disabled={deletingTaxaId === item.id}
                                aria-label={`Excluir ${item.bairro_ou_regiao}`}
                                className="p-1.5 rounded-lg text-muted hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 cursor-pointer disabled:opacity-50"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </GemaCard>

            {/* Links Exclusivos por Vendedor */}
            <GemaCard className="p-5 sm:p-6 space-y-4">
              <div className="flex items-center gap-2.5 pb-3 border-b border-border">
                <div className="w-9 h-9 rounded-xl bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 flex items-center justify-center shrink-0">
                  <Link2 className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="font-display font-bold text-base text-ink">
                    Links Exclusivos por Vendedor
                  </h3>
                  <p className="text-xs text-muted">
                    Cada pedido fechado pelo link é vinculado automaticamente ao vendedor.
                  </p>
                </div>
              </div>

              {/* Link Geral da Loja */}
              <div className="p-3.5 rounded-2xl bg-primary-soft/50 border border-primary/20 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <Badge tone="purple">Loja Oficial</Badge>
                    <span className="text-xs font-bold text-ink truncate">
                      Link Geral (Atendimento da Loja)
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => openSimulationModal('loja')}
                    className="text-xs font-bold text-primary hover:underline cursor-pointer shrink-0"
                  >
                    Simular
                  </button>
                </div>

                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    readOnly
                    value={storePublicUrl}
                    onFocus={(e) => e.currentTarget.select()}
                    className="flex-1 min-w-0 px-3 py-2 rounded-xl bg-surface border border-border text-xs font-mono text-ink"
                  />
                  <Button
                    type="button"
                    variant="primary"
                    size="sm"
                    onClick={() =>
                      void handleCopyLink('loja', storePublicUrl, 'Atendimento da Loja')
                    }
                    icon={
                      copiedKey === 'loja' ? (
                        <Check className="w-3.5 h-3.5" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" />
                      )
                    }
                  >
                    {copiedKey === 'loja' ? 'Copiado' : 'Copiar'}
                  </Button>
                </div>
              </div>

              {/* Links dos Vendedores Ativos */}
              {sellers.length === 0 ? (
                <p className="text-xs text-muted text-center py-3">
                  Nenhum vendedor ativo encontrado em <span className="font-mono">usuarios_equipe</span>.
                </p>
              ) : (
                <div className="space-y-2.5 max-h-[320px] overflow-y-auto pr-0.5">
                  {sellers.map((seller) => {
                    const sellerUrl = `${appOrigin}/pedido?v=${encodeURIComponent(
                      seller.slug
                    )}`;
                    const sellerTestUrl = `${sellerUrl}&teste=1`;
                    const isCopied = copiedKey === seller.id;
                    return (
                      <div
                        key={seller.id}
                        className="p-3 rounded-2xl bg-surface-2 border border-border space-y-2"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2 min-w-0">
                            <UserCheck className="w-4 h-4 text-emerald-600 shrink-0" />
                            <span className="text-sm font-bold text-ink truncate">
                              {seller.nome}
                            </span>
                          </div>
                          <div className="flex items-center gap-2 shrink-0">
                            <button
                              type="button"
                              onClick={() => openSimulationModal(seller.slug)}
                              className="text-[11px] font-bold text-primary hover:underline cursor-pointer"
                            >
                              Simular
                            </button>
                            <a
                              href={sellerTestUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="text-[11px] font-semibold text-muted hover:text-ink inline-flex items-center gap-0.5"
                              title="Abrir em nova aba"
                            >
                              <ExternalLink className="w-3 h-3" />
                            </a>
                          </div>
                        </div>

                        <div className="flex items-center gap-2">
                          <input
                            type="text"
                            readOnly
                            value={sellerUrl}
                            onFocus={(e) => e.currentTarget.select()}
                            className="flex-1 min-w-0 px-2.5 py-1.5 rounded-xl bg-surface border border-border text-[11px] font-mono text-muted"
                          />
                          <Button
                            type="button"
                            variant="secondary"
                            size="sm"
                            onClick={() =>
                              void handleCopyLink(seller.id, sellerUrl, seller.nome)
                            }
                            icon={
                              isCopied ? (
                                <Check className="w-3.5 h-3.5 text-emerald-600" />
                              ) : (
                                <Copy className="w-3.5 h-3.5" />
                              )
                            }
                          >
                            {isCopied ? 'Copiado' : 'Copiar'}
                          </Button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              {/* Dica discreta sobre domínio curto */}
              <div className="p-3 rounded-xl bg-surface-2/80 border border-border flex items-start gap-2 text-[11px] text-muted">
                <Globe className="w-4 h-4 text-primary shrink-0 mt-0.5" />
                <p className="leading-relaxed">
                  <strong className="text-ink">Dica para anúncios:</strong> conectar um domínio
                  personalizado curto (ex.:{' '}
                  <span className="font-mono text-ink">pedido.sualoja.com.br</span>) no painel
                  da Vercel/Netlify deixa o topo do link ainda mais limpo e profissional no
                  Instagram e Facebook.
                </p>
              </div>
            </GemaCard>
          </div>
        </div>
      )}

      {/* Modal de Pré-visualização / Simulação Interna */}
      <ModalShell
        open={previewOpen}
        onClose={() => setPreviewOpen(false)}
        title="Simulação Interna do Chat de Vendas"
        subtitle={`Link ativo: /pedido${previewSlug && previewSlug !== 'loja' ? `?v=${previewSlug}&teste=1` : '?teste=1'}`}
        icon={<FlaskConical className="w-5 h-5" />}
        headerTone="gradient"
        maxWidth="2xl"
      >
        <PublicChatOrderView
          atendimentoSlug={previewSlug}
          isTestMode={true}
          embedded={true}
          quickOrderOnly={true}
          onClosePreview={() => setPreviewOpen(false)}
        />
      </ModalShell>
    </div>
  );
};
