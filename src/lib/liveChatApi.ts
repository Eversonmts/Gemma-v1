import { extractSupabaseError, SupabaseErrorState } from '../components/SupabaseErrorAlert';
import { getEmpresaCacheScope } from './empresaTenant';
import { supabase, supabasePublic } from './supabase';

export type ChatConversaStatus =
  | 'ia_ativa'
  | 'aguardando_humano'
  | 'humano_ativo'
  | 'finalizada';

export type ChatRemetente = 'cliente' | 'ia' | 'humano';

export interface ChatConversa {
  id: string;
  sessao_token: string;
  atendimento_slug: string | null;
  cliente_nome: string | null;
  cliente_telefone: string | null;
  status: ChatConversaStatus;
  modo_humano: boolean;
  ultima_mensagem: string | null;
  nao_lidas_admin: number;
  criado_em: string | null;
  atualizado_em: string | null;
}

export interface ChatMensagem {
  id: string;
  conversa_id: string;
  remetente: ChatRemetente;
  conteudo: string;
  criado_em: string | null;
}

export interface LiveChatResult<T> {
  ok: boolean;
  data?: T;
  error?: SupabaseErrorState;
}

// Adaptive column caches to smoothly support schema column naming variations
let messageTextColumn: 'conteudo' | 'mensagem' = 'conteudo';
let conversaSupportsSlug = true;

function generateUuidFallback(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `sess_${Date.now()}_${Math.random().toString(36).slice(2, 11)}`;
}

export function getOrCreatePublicSessionToken(
  atendimentoSlug: string,
  forceNew = false,
  empresaScope?: string | null
): string {
  const safeSlug = String(atendimentoSlug || 'loja').trim() || 'loja';
  const tenantScope = getEmpresaCacheScope(empresaScope);
  const storageKey = `gema_chat_sessao_token_${tenantScope}_${safeSlug}`;
  if (typeof window === 'undefined' || !window.sessionStorage) {
    return generateUuidFallback();
  }

  try {
    if (!forceNew) {
      const existing = window.sessionStorage.getItem(storageKey);
      if (existing && existing.trim()) {
        return existing.trim();
      }
    }
    const created = generateUuidFallback();
    window.sessionStorage.setItem(storageKey, created);
    return created;
  } catch {
    return generateUuidFallback();
  }
}

function normalizeStatus(raw: unknown, modoHumano?: boolean): ChatConversaStatus {
  const val = String(raw || '').trim().toLowerCase();
  if (val === 'aguardando_humano') return 'aguardando_humano';
  if (val === 'humano_ativo') return 'humano_ativo';
  if (val === 'finalizada') return 'finalizada';
  if (val === 'ia_ativa') return modoHumano ? 'humano_ativo' : 'ia_ativa';
  return modoHumano ? 'humano_ativo' : 'ia_ativa';
}

function normalizeRemetente(raw: unknown): ChatRemetente {
  const val = String(raw || '').trim().toLowerCase();
  if (val === 'cliente' || val === 'user') return 'cliente';
  if (val === 'humano' || val === 'atendente' || val === 'admin') return 'humano';
  return 'ia';
}

export function normalizeChatConversa(raw: Record<string, any>): ChatConversa {
  const modoHumano = Boolean(raw.modo_humano);
  return {
    id: String(raw.id),
    sessao_token: String(raw.sessao_token || ''),
    atendimento_slug: raw.atendimento_slug ? String(raw.atendimento_slug) : null,
    cliente_nome: raw.cliente_nome ? String(raw.cliente_nome) : null,
    cliente_telefone: raw.cliente_telefone ? String(raw.cliente_telefone) : null,
    status: normalizeStatus(raw.status, modoHumano),
    modo_humano: modoHumano,
    ultima_mensagem: raw.ultima_mensagem ? String(raw.ultima_mensagem) : null,
    nao_lidas_admin: Math.max(0, Number(raw.nao_lidas_admin ?? 0) || 0),
    criado_em: raw.criado_em ?? raw.created_at ?? null,
    atualizado_em: raw.atualizado_em ?? raw.updated_at ?? raw.criado_em ?? raw.created_at ?? null,
  };
}

export function normalizeChatMensagem(raw: Record<string, any>): ChatMensagem {
  const text = String(raw.conteudo ?? raw.mensagem ?? raw.texto ?? '');
  return {
    id: String(raw.id),
    conversa_id: String(raw.conversa_id),
    remetente: normalizeRemetente(raw.remetente),
    conteudo: text,
    criado_em: raw.criado_em ?? raw.created_at ?? null,
  };
}

function sortMessagesChronologically(items: ChatMensagem[]): ChatMensagem[] {
  return [...items].sort((a, b) => {
    const ta = a.criado_em ? Date.parse(a.criado_em) : 0;
    const tb = b.criado_em ? Date.parse(b.criado_em) : 0;
    if (ta !== tb) return ta - tb;
    return a.id.localeCompare(b.id);
  });
}

function isMissingColumnError(err: any, columnName: string): boolean {
  const msg = String(err?.message || err?.details || '').toLowerCase();
  const code = String(err?.code || '');
  return (
    (code === 'PGRST204' || code === '42703' || msg.includes('column')) &&
    msg.includes(columnName.toLowerCase())
  );
}

async function insertChatMessageWithClient(
  client: typeof supabase,
  params: { conversaId: string; remetente: ChatRemetente; conteudo: string }
): Promise<LiveChatResult<ChatMensagem>> {
  const cleanText = params.conteudo.trim();
  if (!cleanText) {
    return { ok: false, error: { message: 'Mensagem vazia.', details: null } };
  }

  const attemptInsert = async (col: 'conteudo' | 'mensagem') => {
    return client
      .from('chat_mensagens')
      .insert([
        {
          conversa_id: params.conversaId,
          remetente: params.remetente,
          [col]: cleanText,
        },
      ])
      .select('*')
      .single();
  };

  let res = await attemptInsert(messageTextColumn);
  if (res.error) {
    const altCol: 'conteudo' | 'mensagem' =
      messageTextColumn === 'conteudo' ? 'mensagem' : 'conteudo';
    if (isMissingColumnError(res.error, messageTextColumn)) {
      const retry = await attemptInsert(altCol);
      if (!retry.error && retry.data) {
        messageTextColumn = altCol;
        return {
          ok: true,
          data: normalizeChatMensagem(retry.data as Record<string, any>),
        };
      }
      res = retry;
    }
  }

  if (res.error || !res.data) {
    return {
      ok: false,
      error: extractSupabaseError(res.error, 'Erro ao enviar mensagem.'),
    };
  }

  return {
    ok: true,
    data: normalizeChatMensagem(res.data as Record<string, any>),
  };
}

export async function fetchPublicConversationMessages(
  conversaId: string
): Promise<LiveChatResult<ChatMensagem[]>> {
  try {
    const { data, error } = await supabasePublic
      .from('chat_mensagens')
      .select('*')
      .eq('conversa_id', conversaId);

    if (error) {
      return { ok: false, error: extractSupabaseError(error) };
    }

    const list = ((data || []) as Record<string, any>[]).map(normalizeChatMensagem);
    return { ok: true, data: sortMessagesChronologically(list) };
  } catch (err: any) {
    return {
      ok: false,
      error: extractSupabaseError(err, 'Erro ao carregar mensagens do chat.'),
    };
  }
}

export async function loadOrCreatePublicConversation(params: {
  sessaoToken: string;
  atendimentoSlug: string;
  initialWelcomeText: string;
}): Promise<LiveChatResult<{ conversa: ChatConversa; mensagens: ChatMensagem[] }>> {
  try {
    const { data: existingRows, error: findError } = await supabasePublic
      .from('chat_conversas')
      .select('*')
      .eq('sessao_token', params.sessaoToken)
      .neq('status', 'finalizada')
      .limit(1);

    if (findError) {
      return { ok: false, error: extractSupabaseError(findError) };
    }

    const existing = Array.isArray(existingRows) ? existingRows[0] : null;
    if (existing) {
      const conversa = normalizeChatConversa(existing as Record<string, any>);
      const msgsRes = await fetchPublicConversationMessages(conversa.id);
      return {
        ok: true,
        data: {
          conversa,
          mensagens: msgsRes.ok && msgsRes.data ? msgsRes.data : [],
        },
      };
    }

    const nowIso = new Date().toISOString();
    const baseInsert: Record<string, unknown> = {
      sessao_token: params.sessaoToken,
      status: 'ia_ativa',
      modo_humano: false,
      nao_lidas_admin: 0,
      ultima_mensagem: params.initialWelcomeText.slice(0, 220),
      atualizado_em: nowIso,
    };

    const insertWithSlug = conversaSupportsSlug
      ? { ...baseInsert, atendimento_slug: params.atendimentoSlug || 'loja' }
      : baseInsert;

    let createdRes = await supabasePublic
      .from('chat_conversas')
      .insert([insertWithSlug])
      .select('*')
      .single();

    if (
      createdRes.error &&
      conversaSupportsSlug &&
      isMissingColumnError(createdRes.error, 'atendimento_slug')
    ) {
      conversaSupportsSlug = false;
      createdRes = await supabasePublic
        .from('chat_conversas')
        .insert([baseInsert])
        .select('*')
        .single();
    }

    if (createdRes.error || !createdRes.data) {
      return {
        ok: false,
        error: extractSupabaseError(createdRes.error, 'Erro ao iniciar conversa.'),
      };
    }

    const conversa = normalizeChatConversa(createdRes.data as Record<string, any>);
    const welcomeInsert = await insertChatMessageWithClient(supabasePublic, {
      conversaId: conversa.id,
      remetente: 'ia',
      conteudo: params.initialWelcomeText,
    });

    return {
      ok: true,
      data: {
        conversa,
        mensagens: welcomeInsert.ok && welcomeInsert.data ? [welcomeInsert.data] : [],
      },
    };
  } catch (err: any) {
    return {
      ok: false,
      error: extractSupabaseError(err, 'Erro ao conectar conversa em tempo real.'),
    };
  }
}

export async function sendPublicChatMessage(params: {
  conversaId: string;
  remetente: ChatRemetente;
  conteudo: string;
  clienteNome?: string | null;
  clienteTelefone?: string | null;
  incrementUnreadAdmin?: boolean;
}): Promise<LiveChatResult<ChatMensagem>> {
  const inserted = await insertChatMessageWithClient(supabasePublic, {
    conversaId: params.conversaId,
    remetente: params.remetente,
    conteudo: params.conteudo,
  });

  if (!inserted.ok || !inserted.data) {
    return inserted;
  }

  try {
    const updatePatch: Record<string, unknown> = {
      ultima_mensagem: params.conteudo.trim().slice(0, 220),
      atualizado_em: new Date().toISOString(),
    };
    if (params.clienteNome?.trim()) {
      updatePatch.cliente_nome = params.clienteNome.trim();
    }
    if (params.clienteTelefone?.trim()) {
      updatePatch.cliente_telefone = params.clienteTelefone.trim();
    }
    if (params.incrementUnreadAdmin) {
      const { data: current } = await supabasePublic
        .from('chat_conversas')
        .select('nao_lidas_admin')
        .eq('id', params.conversaId)
        .maybeSingle();
      const prevUnread = Math.max(0, Number((current as any)?.nao_lidas_admin ?? 0) || 0);
      updatePatch.nao_lidas_admin = prevUnread + 1;
    }

    await supabasePublic
      .from('chat_conversas')
      .update(updatePatch)
      .eq('id', params.conversaId);
  } catch {
    // Non-fatal metadata update
  }

  return inserted;
}

export async function requestPublicHumanHandoff(params: {
  conversaId: string;
  ultimaMensagem?: string;
}): Promise<LiveChatResult<ChatConversa>> {
  try {
    const { data: current } = await supabasePublic
      .from('chat_conversas')
      .select('nao_lidas_admin')
      .eq('id', params.conversaId)
      .maybeSingle();

    const prevUnread = Math.max(0, Number((current as any)?.nao_lidas_admin ?? 0) || 0);
    const patch: Record<string, unknown> = {
      status: 'aguardando_humano',
      nao_lidas_admin: prevUnread + 1,
      atualizado_em: new Date().toISOString(),
    };
    if (params.ultimaMensagem?.trim()) {
      patch.ultima_mensagem = params.ultimaMensagem.trim().slice(0, 220);
    }

    const { data, error } = await supabasePublic
      .from('chat_conversas')
      .update(patch)
      .eq('id', params.conversaId)
      .select('*')
      .single();

    if (error || !data) {
      return { ok: false, error: extractSupabaseError(error) };
    }

    return {
      ok: true,
      data: normalizeChatConversa(data as Record<string, any>),
    };
  } catch (err: any) {
    return {
      ok: false,
      error: extractSupabaseError(err, 'Erro ao chamar atendente.'),
    };
  }
}

export async function updatePublicConversationContact(params: {
  conversaId: string;
  clienteNome?: string | null;
  clienteTelefone?: string | null;
}): Promise<void> {
  const patch: Record<string, unknown> = {};
  if (params.clienteNome?.trim()) patch.cliente_nome = params.clienteNome.trim();
  if (params.clienteTelefone?.trim()) patch.cliente_telefone = params.clienteTelefone.trim();
  if (Object.keys(patch).length === 0) return;

  try {
    await supabasePublic
      .from('chat_conversas')
      .update(patch)
      .eq('id', params.conversaId);
  } catch {
    // ignore metadata update failures
  }
}

// =======================
// Admin / Attendant APIs
// =======================

export async function fetchActiveLiveConversations(): Promise<
  LiveChatResult<ChatConversa[]>
> {
  try {
    const { data, error } = await supabase
      .from('chat_conversas')
      .select('*')
      .neq('status', 'finalizada')
      .limit(100);

    if (error) {
      return { ok: false, error: extractSupabaseError(error) };
    }

    const normalized = ((data || []) as Record<string, any>[]).map(normalizeChatConversa);
    normalized.sort((a, b) => {
      const aWaiting = a.status === 'aguardando_humano' ? 1 : 0;
      const bWaiting = b.status === 'aguardando_humano' ? 1 : 0;
      if (aWaiting !== bWaiting) return bWaiting - aWaiting;
      const ta = a.atualizado_em ? Date.parse(a.atualizado_em) : 0;
      const tb = b.atualizado_em ? Date.parse(b.atualizado_em) : 0;
      return tb - ta;
    });

    return { ok: true, data: normalized };
  } catch (err: any) {
    return {
      ok: false,
      error: extractSupabaseError(err, 'Erro ao carregar conversas ao vivo.'),
    };
  }
}

export async function fetchAdminConversationMessages(
  conversaId: string
): Promise<LiveChatResult<ChatMensagem[]>> {
  try {
    const { data, error } = await supabase
      .from('chat_mensagens')
      .select('*')
      .eq('conversa_id', conversaId);

    if (error) {
      return { ok: false, error: extractSupabaseError(error) };
    }

    const list = ((data || []) as Record<string, any>[]).map(normalizeChatMensagem);
    return { ok: true, data: sortMessagesChronologically(list) };
  } catch (err: any) {
    return {
      ok: false,
      error: extractSupabaseError(err, 'Erro ao carregar histórico da conversa.'),
    };
  }
}

export async function assumeConversationAsHuman(
  conversaId: string
): Promise<LiveChatResult<ChatConversa>> {
  try {
    const { data, error } = await supabase
      .from('chat_conversas')
      .update({
        nao_lidas_admin: 0,
        modo_humano: true,
        status: 'humano_ativo',
        atualizado_em: new Date().toISOString(),
      })
      .eq('id', conversaId)
      .select('*')
      .single();

    if (error || !data) {
      return { ok: false, error: extractSupabaseError(error) };
    }

    return {
      ok: true,
      data: normalizeChatConversa(data as Record<string, any>),
    };
  } catch (err: any) {
    return {
      ok: false,
      error: extractSupabaseError(err, 'Erro ao assumir atendimento.'),
    };
  }
}

export async function sendHumanAttendantMessage(params: {
  conversaId: string;
  conteudo: string;
}): Promise<LiveChatResult<ChatMensagem>> {
  const inserted = await insertChatMessageWithClient(supabase, {
    conversaId: params.conversaId,
    remetente: 'humano',
    conteudo: params.conteudo,
  });

  if (!inserted.ok || !inserted.data) {
    return inserted;
  }

  try {
    await supabase
      .from('chat_conversas')
      .update({
        ultima_mensagem: params.conteudo.trim().slice(0, 220),
        atualizado_em: new Date().toISOString(),
        nao_lidas_admin: 0,
        modo_humano: true,
        status: 'humano_ativo',
      })
      .eq('id', params.conversaId);
  } catch {
    // non-fatal
  }

  return inserted;
}

export async function returnConversationToAI(
  conversaId: string
): Promise<LiveChatResult<ChatConversa>> {
  try {
    const { data, error } = await supabase
      .from('chat_conversas')
      .update({
        modo_humano: false,
        status: 'ia_ativa',
        nao_lidas_admin: 0,
        atualizado_em: new Date().toISOString(),
      })
      .eq('id', conversaId)
      .select('*')
      .single();

    if (error || !data) {
      return { ok: false, error: extractSupabaseError(error) };
    }

    return {
      ok: true,
      data: normalizeChatConversa(data as Record<string, any>),
    };
  } catch (err: any) {
    return {
      ok: false,
      error: extractSupabaseError(err, 'Erro ao devolver conversa para a IA.'),
    };
  }
}

export async function finalizeLiveConversation(
  conversaId: string
): Promise<LiveChatResult<ChatConversa>> {
  try {
    const { data, error } = await supabase
      .from('chat_conversas')
      .update({
        modo_humano: false,
        status: 'finalizada',
        nao_lidas_admin: 0,
        atualizado_em: new Date().toISOString(),
      })
      .eq('id', conversaId)
      .select('*')
      .single();

    if (error || !data) {
      return { ok: false, error: extractSupabaseError(error) };
    }

    return {
      ok: true,
      data: normalizeChatConversa(data as Record<string, any>),
    };
  } catch (err: any) {
    return {
      ok: false,
      error: extractSupabaseError(err, 'Erro ao encerrar chat.'),
    };
  }
}
