import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import toast from 'react-hot-toast';
import {
  ArrowLeft,
  CheckCheck,
  CheckCircle2,
  MessageSquare,
  Phone,
  RefreshCw,
  Send,
  X,
} from 'lucide-react';
import {
  assumeConversationAsHuman,
  ChatConversa,
  ChatMensagem,
  fetchActiveLiveConversations,
  fetchAdminConversationMessages,
  finalizeLiveConversation,
  normalizeChatConversa,
  normalizeChatMensagem,
  returnConversationToAI,
  sendHumanAttendantMessage,
} from '../lib/liveChatApi';
import { supabase } from '../lib/supabase';
import { useBodyScrollLock } from '../lib/scrollLock';
import { SupabaseErrorAlert, SupabaseErrorState } from './SupabaseErrorAlert';

interface LiveChatDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  onConversationsUpdated?: (conversations: ChatConversa[]) => void;
  onSelectedConversationChange?: (conversaId: string | null) => void;
}

const WHATSAPP_PATTERN_SVG = encodeURIComponent(
  `<svg xmlns="http://www.w3.org/2000/svg" width="80" height="80" viewBox="0 0 80 80" fill="none"><g stroke="#075E54" stroke-opacity="0.06" stroke-width="1.2"><circle cx="16" cy="16" r="6"/><path d="M56 12l6 6-6 6-6-6z"/><path d="M14 54c4-4 10-4 14 0"/><circle cx="60" cy="58" r="5"/><path d="M36 32h8v8h-8z" transform="rotate(15 40 36)"/></g></svg>`
);

function formatMsgTime(iso?: string | null): string {
  if (!iso) {
    return new Intl.DateTimeFormat('pt-BR', {
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date());
  }
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return new Intl.DateTimeFormat('pt-BR', {
    hour: '2-digit',
    minute: '2-digit',
  }).format(d);
}

function formatConvTime(iso?: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const now = new Date();
  const sameDay =
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate();

  if (sameDay) {
    return new Intl.DateTimeFormat('pt-BR', {
      hour: '2-digit',
      minute: '2-digit',
    }).format(d);
  }
  return new Intl.DateTimeFormat('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  }).format(d);
}

function sortConversationsList(list: ChatConversa[]): ChatConversa[] {
  return [...list]
    .filter((c) => c.status !== 'finalizada')
    .sort((a, b) => {
      const aWait = a.status === 'aguardando_humano' ? 1 : 0;
      const bWait = b.status === 'aguardando_humano' ? 1 : 0;
      if (aWait !== bWait) return bWait - aWait;
      const ta = a.atualizado_em ? Date.parse(a.atualizado_em) : 0;
      const tb = b.atualizado_em ? Date.parse(b.atualizado_em) : 0;
      return tb - ta;
    });
}

function getStatusBadge(conv: ChatConversa): {
  label: string;
  className: string;
} {
  if (conv.status === 'aguardando_humano') {
    return {
      label: '🔔 Chamando Atendente',
      className:
        'bg-rose-500/15 text-rose-700 dark:text-rose-300 border-rose-500/35',
    };
  }
  if (conv.modo_humano || conv.status === 'humano_ativo') {
    return {
      label: '👤 Você no Controle',
      className:
        'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/35',
    };
  }
  return {
    label: '🤖 IA Ativa',
    className:
      'bg-indigo-500/12 text-indigo-700 dark:text-indigo-300 border-indigo-500/30',
  };
}

export const LiveChatDrawer: React.FC<LiveChatDrawerProps> = ({
  isOpen,
  onClose,
  onConversationsUpdated,
  onSelectedConversationChange,
}) => {
  useBodyScrollLock(isOpen);

  const [conversations, setConversations] = useState<ChatConversa[]>([]);
  const [loadingList, setLoadingList] = useState(false);
  const [listError, setListError] = useState<SupabaseErrorState | null>(null);

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMensagem[]>([]);
  const [loadingMsgs, setLoadingMsgs] = useState(false);
  const [msgsError, setMsgsError] = useState<SupabaseErrorState | null>(null);

  const [replyText, setReplyText] = useState('');
  const [sending, setSending] = useState(false);
  const [actionLoading, setActionLoading] = useState(false);

  const messagesEndRef = useRef<HTMLDivElement | null>(null);

  const selectedConversation = useMemo(
    () => conversations.find((c) => c.id === selectedId) || null,
    [conversations, selectedId]
  );

  useEffect(() => {
    onSelectedConversationChange?.(isOpen ? selectedId : null);
  }, [isOpen, selectedId, onSelectedConversationChange]);

  useEffect(() => {
    onConversationsUpdated?.(conversations);
  }, [conversations, onConversationsUpdated]);

  const scrollToBottom = useCallback(() => {
    setTimeout(() => {
      messagesEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
    }, 50);
  }, []);

  useEffect(() => {
    if (selectedId) {
      scrollToBottom();
    }
  }, [messages, selectedId, scrollToBottom]);

  const loadConversations = useCallback(async () => {
    setLoadingList(true);
    setListError(null);
    const res = await fetchActiveLiveConversations();
    setLoadingList(false);

    if (!res.ok || !res.data) {
      setListError(
        res.error || { message: 'Erro ao carregar conversas.', details: null }
      );
      return;
    }

    setConversations(sortConversationsList(res.data));
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    void loadConversations();

    const channel = supabase
      .channel('admin-live-chat-list')
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'chat_conversas' },
        (payload) => {
          if (payload.eventType === 'DELETE') {
            const oldId = (payload.old as { id?: string } | null)?.id;
            if (oldId) {
              setConversations((prev) => prev.filter((c) => c.id !== oldId));
            }
            return;
          }

          const updated = normalizeChatConversa(
            (payload.new || {}) as Record<string, any>
          );
          if (!updated.id) return;

          setConversations((prev) => {
            if (updated.status === 'finalizada') {
              return prev.filter((c) => c.id !== updated.id);
            }
            const exists = prev.some((c) => c.id === updated.id);
            const next = exists
              ? prev.map((c) => (c.id === updated.id ? updated : c))
              : [updated, ...prev];
            return sortConversationsList(next);
          });
        }
      )
      .subscribe();

    return () => {
      void supabase.removeChannel(channel);
    };
  }, [isOpen, loadConversations]);

  const handleSelectConversation = useCallback(async (conv: ChatConversa) => {
    setSelectedId(conv.id);
    setMsgsError(null);
    setLoadingMsgs(true);
    setReplyText('');

    const [msgsRes, assumeRes] = await Promise.all([
      fetchAdminConversationMessages(conv.id),
      assumeConversationAsHuman(conv.id),
    ]);

    setLoadingMsgs(false);

    if (!msgsRes.ok || !msgsRes.data) {
      setMsgsError(
        msgsRes.error || { message: 'Erro ao carregar mensagens.', details: null }
      );
      setMessages([]);
    } else {
      setMessages(msgsRes.data);
    }

    if (assumeRes.ok && assumeRes.data) {
      const updated = assumeRes.data;
      setConversations((prev) =>
        sortConversationsList(prev.map((c) => (c.id === updated.id ? updated : c)))
      );
    }
  }, []);

  // Realtime messages for the currently selected conversation
  useEffect(() => {
    if (!isOpen || !selectedId) return;

    const channel = supabase
      .channel(`admin-chat-${selectedId}`)
      .on(
        'postgres_changes',
        {
          event: 'INSERT',
          schema: 'public',
          table: 'chat_mensagens',
          filter: `conversa_id=eq.${selectedId}`,
        },
        (payload) => {
          const incoming = normalizeChatMensagem(
            (payload.new || {}) as Record<string, any>
          );
          if (!incoming.id) return;

          setMessages((prev) => {
            if (prev.some((m) => m.id === incoming.id)) {
              return prev;
            }
            const tempIdx = prev.findIndex(
              (m) =>
                m.id.startsWith('temp-') &&
                m.remetente === incoming.remetente &&
                m.conteudo.trim() === incoming.conteudo.trim()
            );
            if (tempIdx >= 0) {
              const next = [...prev];
              next[tempIdx] = incoming;
              return next;
            }
            return [...prev, incoming];
          });

          if (incoming.remetente === 'cliente') {
            void assumeConversationAsHuman(selectedId);
          }
        }
      )
      .subscribe();

    return () => {
      void supabase.removeChannel(channel);
    };
  }, [isOpen, selectedId]);

  const handleSendReply = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedId || sending) return;
    const text = replyText.trim();
    if (!text) return;

    setReplyText('');
    setSending(true);

    const tempId = `temp-human-${Date.now()}`;
    const optimistic: ChatMensagem = {
      id: tempId,
      conversa_id: selectedId,
      remetente: 'humano',
      conteudo: text,
      criado_em: new Date().toISOString(),
    };
    setMessages((prev) => [...prev, optimistic]);

    const res = await sendHumanAttendantMessage({
      conversaId: selectedId,
      conteudo: text,
    });
    setSending(false);

    if (!res.ok || !res.data) {
      toast.error(res.error?.message || 'Erro ao enviar resposta.');
      setMessages((prev) => prev.filter((m) => m.id !== tempId));
      return;
    }

    const saved = res.data;
    setMessages((prev) => {
      const hasReal = prev.some((m) => m.id === saved.id);
      if (hasReal) {
        return prev.filter((m) => m.id !== tempId);
      }
      return prev.map((m) => (m.id === tempId ? saved : m));
    });
  };

  const handleReturnToAI = async () => {
    if (!selectedConversation || actionLoading) return;
    setActionLoading(true);
    const res = await returnConversationToAI(selectedConversation.id);
    setActionLoading(false);

    if (!res.ok || !res.data) {
      toast.error(res.error?.message || 'Não foi possível devolver para a IA.');
      return;
    }

    const updated = res.data;
    setConversations((prev) =>
      sortConversationsList(prev.map((c) => (c.id === updated.id ? updated : c)))
    );
    toast.success('Conversa devolvida para a IA!');
  };

  const handleFinalizeChat = async () => {
    if (!selectedConversation || actionLoading) return;
    setActionLoading(true);
    const res = await finalizeLiveConversation(selectedConversation.id);
    setActionLoading(false);

    if (!res.ok) {
      toast.error(res.error?.message || 'Não foi possível encerrar o chat.');
      return;
    }

    setConversations((prev) =>
      prev.filter((c) => c.id !== selectedConversation.id)
    );
    setSelectedId(null);
    setMessages([]);
    toast.success('Atendimento encerrado.');
  };

  if (!isOpen) return null;

  const waitingCount = conversations.filter(
    (c) => c.status === 'aguardando_humano' || c.nao_lidas_admin > 0
  ).length;

  return (
    <div
      className="fixed inset-0 z-50 bg-black/55 backdrop-blur-xs flex sm:items-center sm:justify-end sm:p-3 overflow-hidden"
      role="dialog"
      aria-modal="true"
      aria-label="Atendimento ao Vivo"
    >
      <div className="w-full sm:max-w-4xl h-[100dvh] sm:h-[88dvh] sm:max-h-[760px] bg-surface sm:rounded-2xl border border-border shadow-2xl flex flex-col overflow-hidden">
        {/* Top Drawer Bar */}
        <div className="shrink-0 h-12 px-3 bg-surface border-b border-border flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <div className="w-7 h-7 rounded-lg bg-[#075E54] text-white flex items-center justify-center shrink-0">
              <MessageSquare className="w-3.5 h-3.5" />
            </div>
            <div className="min-w-0">
              <h2 className="text-sm font-bold text-ink truncate leading-tight">
                Atendimento ao Vivo
              </h2>
              <p className="text-[11px] text-muted leading-tight">
                {conversations.length} ativa{conversations.length === 1 ? '' : 's'}
                {waitingCount > 0 ? ` · ${waitingCount} aguardando` : ''}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => void loadConversations()}
              disabled={loadingList}
              title="Atualizar conversas"
              aria-label="Atualizar conversas"
              className="w-8 h-8 rounded-xl border border-border bg-surface-2 hover:bg-surface text-muted hover:text-ink inline-flex items-center justify-center cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loadingList ? 'animate-spin' : ''}`} />
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Fechar atendimento ao vivo"
              className="w-8 h-8 rounded-xl border border-border bg-surface-2 hover:bg-surface text-muted hover:text-ink inline-flex items-center justify-center cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Body Split (List + Chat Thread) */}
        <div className="flex-1 min-h-0 flex overflow-hidden">
          {/* Left Panel: Active Conversations List */}
          <div
            className={`${
              selectedId ? 'hidden md:flex' : 'flex'
            } w-full md:w-80 shrink-0 flex-col border-r border-border bg-surface overflow-y-auto`}
          >
            {listError && (
              <div className="p-2.5">
                <SupabaseErrorAlert error={listError} />
              </div>
            )}

            {loadingList && conversations.length === 0 ? (
              <div className="flex-1 flex flex-col items-center justify-center gap-2 text-muted p-6">
                <div className="w-6 h-6 border-2 border-[#075E54] border-t-transparent rounded-full animate-spin" />
                <span className="text-xs font-medium">Buscando conversas...</span>
              </div>
            ) : conversations.length === 0 ? (
              <div className="flex-1 flex flex-col items-center justify-center text-center p-6 space-y-1.5">
                <MessageSquare className="w-8 h-8 text-muted/40" />
                <p className="text-xs font-bold text-ink">
                  Nenhuma conversa ativa no momento
                </p>
                <p className="text-[11px] text-muted max-w-[220px]">
                  Quando clientes iniciarem um pedido no link de atendimento, elas aparecerão aqui em tempo real.
                </p>
              </div>
            ) : (
              <div className="divide-y divide-border">
                {conversations.map((conv) => {
                  const badge = getStatusBadge(conv);
                  const isSelected = conv.id === selectedId;
                  const isWaiting = conv.status === 'aguardando_humano';
                  const title =
                    conv.cliente_nome?.trim() ||
                    conv.cliente_telefone?.trim() ||
                    'Visitante';

                  return (
                    <button
                      key={conv.id}
                      type="button"
                      onClick={() => void handleSelectConversation(conv)}
                      className={`w-full text-left px-3 py-2.5 transition-colors cursor-pointer space-y-1 ${
                        isSelected
                          ? 'bg-primary-soft/60'
                          : isWaiting
                          ? 'bg-rose-500/6 hover:bg-rose-500/10'
                          : 'hover:bg-surface-2'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span className="text-xs font-bold text-ink truncate">
                            {title}
                          </span>
                          {conv.cliente_nome && conv.cliente_telefone && (
                            <span className="text-[10px] text-muted truncate hidden sm:inline">
                              · {conv.cliente_telefone}
                            </span>
                          )}
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          {conv.nao_lidas_admin > 0 && (
                            <span className="min-w-[18px] h-[18px] px-1 rounded-full bg-rose-600 text-white text-[10px] font-extrabold inline-flex items-center justify-center">
                              {conv.nao_lidas_admin}
                            </span>
                          )}
                          <span className="text-[10px] text-muted tabular-nums">
                            {formatConvTime(conv.atualizado_em)}
                          </span>
                        </div>
                      </div>

                      <p className="text-[11px] text-muted truncate">
                        {conv.ultima_mensagem || 'Conversa iniciada...'}
                      </p>

                      <div className="flex items-center justify-between gap-1.5 pt-0.5">
                        <span
                          className={`inline-flex items-center px-1.5 py-0.5 rounded-md border text-[10px] font-bold leading-none ${badge.className}`}
                        >
                          {badge.label}
                        </span>
                        {conv.atendimento_slug && conv.atendimento_slug !== 'loja' && (
                          <span className="text-[10px] text-muted truncate">
                            /{conv.atendimento_slug}
                          </span>
                        )}
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* Right Panel: Selected WhatsApp Thread */}
          <div
            className={`${
              selectedId ? 'flex' : 'hidden md:flex'
            } flex-1 min-w-0 flex-col bg-[#EFEAE2] overflow-hidden`}
          >
            {!selectedConversation ? (
              <div className="flex-1 flex flex-col items-center justify-center text-center p-6 text-slate-600 space-y-2">
                <div className="w-12 h-12 rounded-2xl bg-[#075E54]/10 text-[#075E54] flex items-center justify-center">
                  <MessageSquare className="w-6 h-6" />
                </div>
                <p className="text-sm font-bold text-slate-800">
                  Selecione uma conversa ao lado
                </p>
                <p className="text-xs text-slate-500 max-w-xs">
                  Ao abrir uma conversa, você assume o atendimento em tempo real e pode devolver para a IA quando quiser.
                </p>
              </div>
            ) : (
              <>
                {/* Thread Header */}
                <div className="shrink-0 bg-[#075E54] text-white px-3 py-2 flex flex-wrap items-center justify-between gap-2 shadow-xs">
                  <div className="flex items-center gap-2 min-w-0">
                    <button
                      type="button"
                      onClick={() => setSelectedId(null)}
                      aria-label="Voltar para lista"
                      className="md:hidden w-8 h-8 rounded-full hover:bg-white/15 inline-flex items-center justify-center cursor-pointer shrink-0"
                    >
                      <ArrowLeft className="w-4 h-4" />
                    </button>
                    <div className="min-w-0">
                      <p className="text-xs sm:text-sm font-bold text-white truncate">
                        {selectedConversation.cliente_nome?.trim() || 'Visitante'}
                      </p>
                      <p className="text-[11px] text-emerald-200 flex items-center gap-1.5 truncate">
                        {selectedConversation.cliente_telefone ? (
                          <span className="inline-flex items-center gap-1">
                            <Phone className="w-3 h-3" />
                            {selectedConversation.cliente_telefone}
                          </span>
                        ) : (
                          <span>
                            {selectedConversation.modo_humano
                              ? 'Você no controle'
                              : 'IA ativa'}
                          </span>
                        )}
                      </p>
                    </div>
                  </div>

                  {/* Quick Top Actions */}
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      disabled={actionLoading || !selectedConversation.modo_humano}
                      onClick={() => void handleReturnToAI()}
                      className="h-8 px-2.5 rounded-lg bg-white/15 hover:bg-white/25 text-white text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed transition-colors"
                    >
                      🤖 Devolver para IA
                    </button>
                    <button
                      type="button"
                      disabled={actionLoading}
                      onClick={() => void handleFinalizeChat()}
                      className="h-8 px-2.5 rounded-lg bg-emerald-500 hover:bg-emerald-600 text-white text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer disabled:opacity-50 transition-colors"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      Encerrar Chat
                    </button>
                  </div>
                </div>

                {/* Messages Scroll Area */}
                <div
                  className="flex-1 min-h-0 overflow-y-auto px-3 py-3 space-y-2"
                  style={{
                    backgroundImage: `url("data:image/svg+xml,${WHATSAPP_PATTERN_SVG}")`,
                    backgroundRepeat: 'repeat',
                  }}
                >
                  {msgsError && (
                    <SupabaseErrorAlert
                      error={msgsError}
                      onDismiss={() => setMsgsError(null)}
                    />
                  )}

                  {loadingMsgs ? (
                    <div className="py-12 flex flex-col items-center justify-center gap-2 text-slate-600">
                      <div className="w-6 h-6 border-2 border-[#075E54] border-t-transparent rounded-full animate-spin" />
                      <span className="text-xs font-medium">Carregando histórico...</span>
                    </div>
                  ) : messages.length === 0 ? (
                    <p className="text-center text-xs text-slate-500 py-8">
                      Nenhuma mensagem registrada ainda.
                    </p>
                  ) : (
                    messages.map((msg) => {
                      const isClient = msg.remetente === 'cliente';
                      const isHuman = msg.remetente === 'humano';
                      return (
                        <div
                          key={msg.id}
                          className={`flex ${isClient ? 'justify-start' : 'justify-end'}`}
                        >
                          <div
                            className={`max-w-[84%] rounded-2xl px-3 py-2 text-xs sm:text-sm leading-relaxed whitespace-pre-wrap break-words shadow-sm ${
                              isClient
                                ? 'bg-white text-slate-800 rounded-tl-none'
                                : 'bg-[#D9FDD3] text-slate-900 rounded-tr-none ml-auto'
                            }`}
                          >
                            {!isClient && (
                              <p className="text-[10px] font-bold text-[#075E54] mb-0.5 leading-none">
                                {isHuman ? '👤 Você (Atendente)' : '🤖 IA'}
                              </p>
                            )}
                            <p>{msg.conteudo}</p>
                            <div className="flex items-center justify-end gap-1 mt-0.5 select-none">
                              <span className="text-[10px] text-slate-500 tabular-nums">
                                {formatMsgTime(msg.criado_em)}
                              </span>
                              {!isClient && (
                                <CheckCheck className="w-3.5 h-3.5 text-[#53BDEB] shrink-0" />
                              )}
                            </div>
                          </div>
                        </div>
                      );
                    })
                  )}
                  <div ref={messagesEndRef} />
                </div>

                {/* Live Reply Input */}
                <form
                  onSubmit={handleSendReply}
                  className="shrink-0 bg-[#EFEAE2] px-2.5 py-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] border-t border-black/10 flex items-center gap-2"
                >
                  <input
                    type="text"
                    value={replyText}
                    onChange={(e) => setReplyText(e.target.value)}
                    disabled={sending}
                    placeholder="Responder cliente em tempo real..."
                    className="flex-1 min-w-0 h-9 sm:h-10 bg-white rounded-full px-3.5 text-base sm:text-sm text-slate-800 placeholder:text-slate-400 shadow-xs outline-none border border-transparent focus:border-[#00A884]/50"
                  />
                  <button
                    type="submit"
                    disabled={!replyText.trim() || sending}
                    aria-label="Enviar resposta"
                    className="w-9 h-9 sm:w-10 sm:h-10 rounded-full bg-[#00A884] hover:bg-[#008f70] text-white inline-flex items-center justify-center cursor-pointer disabled:opacity-50 shrink-0 shadow-xs transition-colors"
                  >
                    <Send className="w-4 h-4 translate-x-[1px]" />
                  </button>
                </form>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
