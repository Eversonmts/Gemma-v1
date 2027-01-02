import { cleanPhoneDigits } from './format';
import {
  normalizeBrazilianWhatsApp,
  parseConcatenatedAddress,
} from './storefrontTracking';
import { supabase } from './supabase';

export type CustomerLinkStatus = 'vinculado' | 'pendente_revisao' | 'novo';
export type CustomerAuthMethod = 'telefone_simples' | 'pin_local' | 'legado_sms';

export interface CustomerSessionInfo {
  empresaSlug: string;
  empresaId: string | null;
  clienteId: string;
  telefone: string;
  nome?: string | null;
  endereco?: CustomerAddress | null;
  pedidosEmAndamento?: CustomerOrder[];
  pedidos?: CustomerOrder[];
  trackingPedidoId?: string | null;
  trackingToken?: string | null;
  source?: 'phone' | 'tracking_token';
  expiresAt: string;
}

export interface CustomerAddress {
  id: string;
  apelido: string | null;
  cep: string | null;
  endereco: string;
  numero: string;
  complemento: string | null;
  bairro: string;
  cidade: string;
  estado: string | null;
  ponto_referencia: string | null;
  observacoes: string | null;
  principal: boolean;
  updated_at?: string | null;
}

export interface CustomerAccount {
  id: string;
  empresa_id: string;
  cliente_id: string | null;
  telefone: string;
  nome: string | null;
  email: string | null;
  avatar_url: string | null;
  status_vinculo: CustomerLinkStatus;
  auth_metodo: CustomerAuthMethod;
  qtd_correspondencias: number;
  pref_promocoes: boolean;
  pref_promocoes_em: string | null;
  pref_atualizacoes_pedido: boolean;
  pref_atualizacoes_pedido_em: string | null;
  cadastrado_em: string | null;
  enderecos: CustomerAddress[];
}

export interface CustomerOrderItem {
  id: string;
  produto_nome: string;
  quantidade: number;
  preco_unitario: number;
  subtotal: number;
}

export interface CustomerOrder {
  id: string;
  codigo: string;
  status: string;
  forma_pagamento: string | null;
  status_pagamento: string | null;
  valor_produtos: number;
  taxa_entrega: number;
  valor_total: number;
  data_entrega: string | null;
  created_at: string;
  itens: CustomerOrderItem[];
}

export interface SaveCustomerAddressInput {
  id?: string | null;
  apelido?: string | null;
  cep?: string | null;
  endereco: string;
  numero: string;
  complemento?: string | null;
  bairro: string;
  cidade: string;
  estado?: string | null;
  ponto_referencia?: string | null;
  observacoes?: string | null;
  principal?: boolean;
}

export interface RegisterCustomerByPhoneInput {
  phone: string;
  nome: string;
  endereco: string;
  numero: string;
  bairro: string;
  cidade: string;
  estado?: string | null;
  cep?: string | null;
  complemento?: string | null;
  ponto_referencia?: string | null;
  observacoes?: string | null;
  email?: string | null;
  vendedorId?: string | null;
}

export interface CustomerApiResult<T> {
  ok: boolean;
  data?: T;
  error?: string;
  rawError?: any;
  missingMigration?: boolean;
  locked?: boolean;
  retryAfterSeconds?: number;
}

const SESSION_STORAGE_PREFIX = 'lojacq_store_session:';
const LEGACY_SESSION_STORAGE_PREFIX = 'lojaki_customer_session_v1:';
const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 dias, isolada por empresaSlug

type SessionListener = (session: CustomerSessionInfo | null) => void;
const sessionListeners = new Set<SessionListener>();

function normalizeSlug(raw?: string | null): string {
  return String(raw || '').trim().toLowerCase();
}

function getSessionKey(empresaSlug: string): string {
  return `${SESSION_STORAGE_PREFIX}${normalizeSlug(empresaSlug)}`;
}

function getLegacySessionKey(empresaSlug: string): string {
  return `${LEGACY_SESSION_STORAGE_PREFIX}${normalizeSlug(empresaSlug)}`;
}

function emitSessionChange(session: CustomerSessionInfo | null): void {
  for (const listener of sessionListeners) {
    try {
      listener(session);
    } catch {
      // ignora erro de listener isolado
    }
  }
}

function parseSessionPayload(raw: string, slug: string): CustomerSessionInfo | null {
  try {
    const parsed = JSON.parse(raw) as Partial<CustomerSessionInfo>;
    const hasTokenAuth = Boolean(parsed?.trackingPedidoId && parsed?.trackingToken);
    if (
      !parsed ||
      normalizeSlug(parsed.empresaSlug) !== slug ||
      (!parsed.clienteId && !hasTokenAuth) ||
      (!parsed.telefone && !hasTokenAuth) ||
      !parsed.expiresAt
    ) {
      return null;
    }
    if (Date.parse(parsed.expiresAt) <= Date.now()) {
      return null;
    }
    const parsedAddr =
      parsed.endereco && typeof parsed.endereco === 'object'
        ? normalizeAddress(parsed.endereco)
        : null;
    const parsedPedidos = Array.isArray(parsed.pedidos)
      ? parsed.pedidos.map(normalizeOrder).filter((o): o is CustomerOrder => Boolean(o))
      : [];
    const parsedEmAndamento = Array.isArray(parsed.pedidosEmAndamento)
      ? parsed.pedidosEmAndamento
          .map(normalizeOrder)
          .filter((o): o is CustomerOrder => Boolean(o))
      : parsedPedidos.filter(
          (o) => !['entregue', 'cancelado'].includes(String(o.status || '').toLowerCase())
        );

    return {
      empresaSlug: slug,
      empresaId: parsed.empresaId ? String(parsed.empresaId) : null,
      clienteId: parsed.clienteId ? String(parsed.clienteId) : '',
      telefone: normalizeBrazilianWhatsApp(parsed.telefone || ''),
      nome: parsed.nome ? String(parsed.nome) : null,
      endereco: parsedAddr && parsedAddr.endereco ? parsedAddr : null,
      pedidosEmAndamento: parsedEmAndamento,
      pedidos: parsedPedidos,
      trackingPedidoId: parsed.trackingPedidoId ? String(parsed.trackingPedidoId) : null,
      trackingToken: parsed.trackingToken ? String(parsed.trackingToken) : null,
      source: parsed.source === 'tracking_token' ? 'tracking_token' : 'phone',
      expiresAt: String(parsed.expiresAt),
    };
  } catch {
    return null;
  }
}

export function isOrderActiveStatus(status: string | null | undefined): boolean {
  const s = String(status || '').toLowerCase().trim();
  return s !== 'entregue' && s !== 'cancelado';
}

export function buildAccountSnapshotFromSession(
  session: CustomerSessionInfo
): CustomerAccount | null {
  if (!session || (!session.clienteId && !session.trackingPedidoId && !session.telefone)) {
    return null;
  }
  return {
    id: session.clienteId || session.trackingPedidoId || 'session',
    empresa_id: session.empresaId || '',
    cliente_id: session.clienteId || null,
    telefone: normalizeBrazilianWhatsApp(session.telefone || ''),
    nome: session.nome || 'Cliente',
    email: null,
    avatar_url: null,
    status_vinculo: 'vinculado',
    auth_metodo: 'telefone_simples',
    qtd_correspondencias: 1,
    pref_promocoes: false,
    pref_promocoes_em: null,
    pref_atualizacoes_pedido: true,
    pref_atualizacoes_pedido_em: null,
    cadastrado_em: null,
    enderecos: mergeCustomerAddresses(
      session.endereco ? [session.endereco] : [],
      session.endereco || null,
      readScopedCustomerAddresses(
        session.empresaSlug,
        resolveCustomerAddressKey(session.telefone, session.clienteId)
      )
    ),
  };
}

function readStoredSession(empresaSlug: string): CustomerSessionInfo | null {
  if (typeof window === 'undefined') return null;
  const slug = normalizeSlug(empresaSlug);
  if (!slug) return null;
  try {
    const primaryKey = getSessionKey(slug);
    const rawPrimary = window.localStorage.getItem(primaryKey);
    if (rawPrimary) {
      const parsed = parseSessionPayload(rawPrimary, slug);
      if (parsed) return parsed;
      window.localStorage.removeItem(primaryKey);
    }

    // Compatibilidade de leitura única com chave antiga da MESMA loja
    const legacyKey = getLegacySessionKey(slug);
    const rawLegacy = window.localStorage.getItem(legacyKey);
    if (rawLegacy) {
      const parsedLegacy = parseSessionPayload(rawLegacy, slug);
      if (parsedLegacy) {
        window.localStorage.setItem(primaryKey, JSON.stringify(parsedLegacy));
        window.localStorage.removeItem(legacyKey);
        return parsedLegacy;
      }
      window.localStorage.removeItem(legacyKey);
    }

    return null;
  } catch {
    return null;
  }
}

function writeStoredSession(session: CustomerSessionInfo, notify = true): void {
  const slug = normalizeSlug(session.empresaSlug);
  if (!slug) return;
  const normalized: CustomerSessionInfo = {
    ...session,
    empresaSlug: slug,
    telefone: normalizeBrazilianWhatsApp(session.telefone),
  };
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(getSessionKey(slug), JSON.stringify(normalized));
      window.localStorage.removeItem(getLegacySessionKey(slug));
    } catch {
      // ignora erro de storage
    }
  }
  if (notify) emitSessionChange(normalized);
}

function clearStoredSession(empresaSlug?: string | null, notify = true): void {
  if (typeof window !== 'undefined') {
    try {
      if (empresaSlug) {
        window.localStorage.removeItem(getSessionKey(empresaSlug));
        window.localStorage.removeItem(getLegacySessionKey(empresaSlug));
      } else {
        const keysToRemove: string[] = [];
        for (let i = 0; i < window.localStorage.length; i += 1) {
          const k = window.localStorage.key(i);
          if (
            k &&
            (k.startsWith(SESSION_STORAGE_PREFIX) ||
              k.startsWith(LEGACY_SESSION_STORAGE_PREFIX))
          ) {
            keysToRemove.push(k);
          }
        }
        keysToRemove.forEach((k) => window.localStorage.removeItem(k));
      }
    } catch {
      // ignora erro de storage
    }
  }
  if (notify) emitSessionChange(null);
}

export function isWeakClientPin(pin: string, rawPhone: string): boolean {
  const cleanPin = cleanPhoneDigits(pin);
  if (!/^\d{6}$/.test(cleanPin)) return true;
  if (/^(\d)\1{5}$/.test(cleanPin)) return true;
  const asc = '012345678901234';
  const desc = '987654321098765';
  if (asc.includes(cleanPin) || desc.includes(cleanPin)) return true;
  const phone = normalizeBrazilianWhatsApp(rawPhone);
  if (phone.length >= 6 && (phone.endsWith(cleanPin) || phone.startsWith(cleanPin))) {
    return true;
  }
  return false;
}

export function isMissingCustomerMigrationError(err: any): boolean {
  const code = String(err?.code || '');
  const msg = String(err?.message || '').toLowerCase();
  return (
    code === '42883' ||
    code === '42P01' ||
    code === 'PGRST202' ||
    code === 'PGRST205' ||
    (msg.includes('function') && msg.includes('does not exist')) ||
    msg.includes('could not find the function') ||
    (msg.includes('relation') && msg.includes('does not exist'))
  );
}

function normalizeAddress(raw: any, fallbackIndex?: number): CustomerAddress {
  const parsed = parseConcatenatedAddress({
    endereco: raw?.endereco,
    numero: raw?.numero,
    bairro: raw?.bairro,
    cidade: raw?.cidade,
    estado: raw?.estado || raw?.uf,
  });
  const rawId = raw?.id !== undefined && raw?.id !== null ? String(raw.id).trim() : '';
  const hasContent = Boolean(parsed.endereco || parsed.bairro || parsed.cidade);
  return {
    id: rawId || (hasContent ? `db-addr-${fallbackIndex ?? 0}` : ''),
    apelido: raw?.apelido ? String(raw.apelido) : null,
    cep: raw?.cep ? String(raw.cep) : null,
    endereco: parsed.endereco,
    numero: parsed.numero,
    complemento: raw?.complemento ? String(raw.complemento) : null,
    bairro: parsed.bairro,
    cidade: parsed.cidade,
    estado: parsed.estado || (raw?.estado || raw?.uf ? String(raw.estado || raw.uf).trim().toUpperCase().slice(0, 2) : null),
    ponto_referencia: raw?.ponto_referencia ? String(raw.ponto_referencia) : null,
    observacoes: raw?.observacoes ? String(raw.observacoes) : null,
    principal: Boolean(raw?.principal),
    updated_at: raw?.updated_at ? String(raw.updated_at) : null,
  };
}

function normalizeAccount(raw: any): CustomerAccount | null {
  const source =
    raw && typeof raw === 'object' && raw.account && typeof raw.account === 'object'
      ? raw.account
      : raw;
  if (!source || typeof source !== 'object' || !source.id) return null;
  const statusRaw = String(source.status_vinculo || 'vinculado');
  const status: CustomerLinkStatus =
    statusRaw === 'vinculado' || statusRaw === 'pendente_revisao' || statusRaw === 'novo'
      ? statusRaw
      : 'vinculado';
  const metodoRaw = String(source.auth_metodo || 'telefone_simples');
  const authMetodo: CustomerAuthMethod =
    metodoRaw === 'pin_local' || metodoRaw === 'legado_sms' || metodoRaw === 'telefone_simples'
      ? metodoRaw
      : 'telefone_simples';
  const enderecos = Array.isArray(source.enderecos)
    ? source.enderecos
        .map((item: any, idx: number) => normalizeAddress(item, idx))
        .filter((e: CustomerAddress) => Boolean(e.id) || hasAddressContent(e))
    : [];
  const rawFinal = source;
  raw = rawFinal;
  return {
    id: String(raw.id),
    empresa_id: String(raw.empresa_id || ''),
    cliente_id: status === 'vinculado' && raw.cliente_id ? String(raw.cliente_id) : null,
    telefone: normalizeBrazilianWhatsApp(raw.telefone || ''),
    nome: raw.nome ? String(raw.nome) : null,
    email: raw.email ? String(raw.email) : null,
    avatar_url: raw.avatar_url ? String(raw.avatar_url) : null,
    status_vinculo: status,
    auth_metodo: authMetodo,
    qtd_correspondencias:
      status === 'vinculado' ? Math.max(0, Number(raw.qtd_correspondencias) || 1) : 0,
    pref_promocoes: Boolean(raw.pref_promocoes),
    pref_promocoes_em: raw.pref_promocoes_em ? String(raw.pref_promocoes_em) : null,
    pref_atualizacoes_pedido:
      raw.pref_atualizacoes_pedido === undefined
        ? true
        : Boolean(raw.pref_atualizacoes_pedido),
    pref_atualizacoes_pedido_em: raw.pref_atualizacoes_pedido_em
      ? String(raw.pref_atualizacoes_pedido_em)
      : null,
    cadastrado_em: raw.cadastrado_em ? String(raw.cadastrado_em) : null,
    enderecos,
  };
}

function normalizeOrder(raw: any): CustomerOrder | null {
  if (!raw || typeof raw !== 'object' || !raw.id) return null;
  const items: CustomerOrderItem[] = Array.isArray(raw.itens)
    ? raw.itens.map((it: any) => ({
        id: String(it?.id || ''),
        produto_nome: String(it?.produto_nome || 'Produto'),
        quantidade: Math.max(1, Number(it?.quantidade) || 1),
        preco_unitario: Number(it?.preco_unitario) || 0,
        subtotal: Number(it?.subtotal) || 0,
      }))
    : [];
  return {
    id: String(raw.id),
    codigo: String(raw.codigo || String(raw.id).slice(0, 8).toUpperCase()),
    status: String(raw.status || 'em_analise'),
    forma_pagamento: raw.forma_pagamento ? String(raw.forma_pagamento) : null,
    status_pagamento: raw.status_pagamento ? String(raw.status_pagamento) : null,
    valor_produtos: Number(raw.valor_produtos) || 0,
    taxa_entrega: Number(raw.taxa_entrega) || 0,
    valor_total: Number(raw.valor_total) || 0,
    data_entrega: raw.data_entrega ? String(raw.data_entrega) : null,
    created_at: String(raw.created_at || ''),
    itens: items,
  };
}

function mapRpcError<T>(err: any, fallback: string): CustomerApiResult<T> {
  console.error('[CustomerAccount] Erro Supabase:', {
    code: err?.code,
    message: err?.message,
    details: err?.details,
    hint: err?.hint,
  });
  const missingMigration = isMissingCustomerMigrationError(err);
  if (missingMigration) {
    return {
      ok: false,
      missingMigration: true,
      rawError: err,
      error:
        'O login rápido por telefone ainda não foi ativado no banco de dados. Execute o arquivo supabase_migracao_loja_login_telefone.sql no SQL Editor do Supabase.',
    };
  }
  return {
    ok: false,
    rawError: err,
    error: String(err?.message || '').trim() || fallback,
  };
}

function saveSessionFromAccount(
  empresaSlug: string,
  account: CustomerAccount,
  extra?: {
    trackingPedidoId?: string | null;
    trackingToken?: string | null;
    orders?: CustomerOrder[];
    source?: 'phone' | 'tracking_token';
    notify?: boolean;
  }
): void {
  const clienteId = account.cliente_id || account.id;
  const hasTokenAuth = Boolean(extra?.trackingPedidoId && extra?.trackingToken);
  if ((!clienteId || !account.telefone) && !hasTokenAuth) return;
  const primaryAddress =
    account.enderecos.find((a) => a.principal) || account.enderecos[0] || null;
  const allOrders = Array.isArray(extra?.orders) ? extra.orders : [];
  const activeOrders = allOrders.filter((o) => isOrderActiveStatus(o.status));
  writeStoredSession(
    {
      empresaSlug: normalizeSlug(empresaSlug),
      empresaId: account.empresa_id || null,
      clienteId: clienteId || '',
      telefone: account.telefone || '',
      nome: account.nome || null,
      endereco: primaryAddress,
      pedidosEmAndamento: activeOrders,
      pedidos: allOrders,
      trackingPedidoId: extra?.trackingPedidoId || null,
      trackingToken: extra?.trackingToken || null,
      source: extra?.source || 'phone',
      expiresAt: new Date(Date.now() + SESSION_TTL_MS).toISOString(),
    },
    extra?.notify !== false
  );
}

export interface HydratedTokenSessionResult {
  account: CustomerAccount;
  orders: CustomerOrder[];
}

/**
 * Hidrata a sessão isolada da loja (`lojacq_store_session:<slug>`) a partir de um token
 * individual de rastreio via `public.rpc_sessao_cliente_por_token`.
 * NUNCA realiza SELECT direto em clientes, pedidos ou pedido_itens para anon.
 */
export async function hydrateStoreSessionFromToken(
  empresaSlug: string,
  pedidoId: string,
  token: string,
  expectedEmpresaId?: string | null,
  options?: { notify?: boolean }
): Promise<
  CustomerApiResult<HydratedTokenSessionResult> & {
    invalidReason?: 'TOKEN_INVALIDO' | 'TOKEN_EXPIRADO' | null;
  }
> {
  const slug = normalizeSlug(empresaSlug);
  const cleanPedidoId = String(pedidoId || '').trim();
  const cleanToken = String(token || '').trim();

  if (!slug || !cleanPedidoId || cleanToken.length < 16) {
    return {
      ok: false,
      invalidReason: 'TOKEN_INVALIDO',
      error: 'Link de acompanhamento inválido.',
    };
  }

  try {
    const { data, error } = await supabase.rpc('rpc_sessao_cliente_por_token', {
      p_empresa_slug: slug,
      p_pedido_id: cleanPedidoId,
      p_token: cleanToken,
    });

    if (error) {
      return mapRpcError(error, 'Não foi possível validar sua sessão pelo link do pedido.');
    }

    const payload = (data && typeof data === 'object' ? data : {}) as Record<string, any>;
    const rawAccountCandidate =
      payload.account && typeof payload.account === 'object'
        ? payload.account
        : payload.cliente && typeof payload.cliente === 'object'
          ? {
              ...payload.cliente,
              id: payload.cliente.id || payload.cliente_id || cleanPedidoId,
              empresa_id: payload.empresa_id || payload.cliente.empresa_id || '',
              cliente_id: payload.cliente.cliente_id || payload.cliente.id || payload.cliente_id || null,
              status_vinculo: 'vinculado',
              auth_metodo: 'telefone_simples',
              enderecos:
                Array.isArray(payload.cliente.enderecos) && payload.cliente.enderecos.length > 0
                  ? payload.cliente.enderecos
                  : payload.endereco && typeof payload.endereco === 'string'
                    ? [
                        {
                          id: `pedido-${cleanPedidoId}`,
                          apelido: 'Endereço de entrega',
                          endereco: payload.endereco,
                          numero: payload.numero || 'S/N',
                          bairro: payload.bairro || '',
                          cidade: payload.cidade || '',
                          estado: payload.estado || payload.uf || null,
                          ponto_referencia: payload.ponto_referencia || null,
                          observacoes: payload.observacao_cliente || null,
                          principal: true,
                        },
                      ]
                    : [],
            }
          : payload.ok && (payload.cliente_id || payload.cliente_nome || payload.nome)
            ? {
                id: payload.cliente_id || cleanPedidoId,
                empresa_id: payload.empresa_id || '',
                cliente_id: payload.cliente_id || null,
                telefone: payload.cliente_telefone || payload.telefone || '',
                nome: payload.cliente_nome || payload.nome || 'Cliente',
                status_vinculo: 'vinculado',
                auth_metodo: 'telefone_simples',
                enderecos:
                  payload.endereco && typeof payload.endereco === 'string'
                    ? [
                        {
                          id: `pedido-${cleanPedidoId}`,
                          apelido: 'Endereço de entrega',
                          endereco: payload.endereco,
                          numero: payload.numero || 'S/N',
                          bairro: payload.bairro || '',
                          cidade: payload.cidade || '',
                          estado: payload.estado || payload.uf || null,
                          ponto_referencia: payload.ponto_referencia || null,
                          observacoes: payload.observacao_cliente || null,
                          principal: true,
                        },
                      ]
                    : [],
              }
            : null;

    if (!payload.ok || !rawAccountCandidate) {
      const motivo = String(payload.motivo || '').toUpperCase();
      return {
        ok: false,
        invalidReason: motivo === 'TOKEN_EXPIRADO' ? 'TOKEN_EXPIRADO' : 'TOKEN_INVALIDO',
        error:
          motivo === 'TOKEN_EXPIRADO'
            ? 'Este link de acompanhamento expirou.'
            : 'Link de acompanhamento inválido.',
      };
    }

    // Isolamento estrito por empresa_id e slug
    const returnedEmpresaId = String(
      payload.empresa_id || rawAccountCandidate?.empresa_id || ''
    ).trim();
    if (
      expectedEmpresaId &&
      returnedEmpresaId &&
      returnedEmpresaId !== String(expectedEmpresaId).trim()
    ) {
      return {
        ok: false,
        invalidReason: 'TOKEN_INVALIDO',
        error: 'Este link não pertence à loja atual.',
      };
    }

    const account = normalizeAccount(rawAccountCandidate);
    if (!account) {
      return {
        ok: false,
        invalidReason: 'TOKEN_INVALIDO',
        error: 'Resposta inválida ao hidratar a sessão da loja.',
      };
    }

    const rawPedidosList = Array.isArray(payload.pedidos)
      ? payload.pedidos
      : Array.isArray(payload.historico_pedidos)
        ? payload.historico_pedidos
        : Array.isArray(payload.pedidos_em_andamento)
          ? payload.pedidos_em_andamento
          : [];
    const orders = rawPedidosList
      .map(normalizeOrder)
      .filter((o): o is CustomerOrder => Boolean(o));

    saveSessionFromAccount(slug, account, {
      trackingPedidoId: cleanPedidoId,
      trackingToken: cleanToken,
      orders,
      source: 'tracking_token',
      notify: options?.notify !== false,
    });

    return {
      ok: true,
      data: { account, orders },
      invalidReason: null,
    };
  } catch (err: any) {
    return mapRpcError(err, 'Falha de conexão ao restaurar sua sessão da loja.');
  }
}

export function readCachedStoreSession(empresaSlug?: string): CustomerSessionInfo | null {
  if (!empresaSlug) return null;
  return readStoredSession(empresaSlug);
}

export async function getCustomerSession(
  empresaSlug?: string
): Promise<CustomerSessionInfo | null> {
  if (!empresaSlug) return null;
  return readStoredSession(empresaSlug);
}

export function onCustomerAuthStateChange(callback: SessionListener): () => void {
  sessionListeners.add(callback);
  return () => {
    sessionListeners.delete(callback);
  };
}

/**
 * Busca a conta pelo telefone EXCLUSIVAMENTE na empresa da loja atual.
 * - Se encontrada: grava a sessão local isolada dessa loja e retorna { found: true, account }.
 * - Se não encontrada: retorna { found: false, telefone } para exibir o cadastro rápido.
 */
export async function loginOrCheckCustomerByPhone(
  empresaSlug: string,
  rawPhone: string
): Promise<
  CustomerApiResult<
    | { found: true; account: CustomerAccount }
    | { found: false; telefone: string }
  >
> {
  const slug = normalizeSlug(empresaSlug);
  const phone = normalizeBrazilianWhatsApp(rawPhone);

  if (!slug) {
    return { ok: false, error: 'Loja não identificada.' };
  }
  if (phone.length < 10) {
    return { ok: false, error: 'Informe um número de telefone válido com DDD.' };
  }

  try {
    const { data, error } = await supabase.rpc('loja_cliente_entrar_telefone', {
      p_empresa_slug: slug,
      p_telefone: phone,
    });

    if (error) {
      return mapRpcError(error, 'Não foi possível verificar seu telefone agora.');
    }

    const payload = data as any;
    if (payload?.found && payload?.account) {
      const account = normalizeAccount(payload.account);
      if (!account) {
        return { ok: false, error: 'Resposta inválida ao carregar sua conta.' };
      }
      saveSessionFromAccount(slug, account);
      const dbPrimary =
        account.enderecos.find((a) => a.principal) ?? account.enderecos[0] ?? null;
      const addrKey = resolveCustomerAddressKey(account.telefone, account.cliente_id || account.id);
      if (addrKey && dbPrimary) {
        saveScopedPrimaryAddress(slug, addrKey, dbPrimary);
      }
      return { ok: true, data: { found: true, account } };
    }

    return {
      ok: true,
      data: {
        found: false,
        telefone: normalizeBrazilianWhatsApp(payload?.telefone || phone),
      },
    };
  } catch (err: any) {
    return mapRpcError(err, 'Falha de conexão ao verificar seu telefone.');
  }
}

/**
 * Cadastra um novo cliente (telefone, nome e endereço) diretamente em `public.clientes`
 * vinculado exclusivamente ao `empresa_id` da loja atual, já conectando a sessão.
 */
export async function registerCustomerByPhone(
  empresaSlug: string,
  input: RegisterCustomerByPhoneInput
): Promise<CustomerApiResult<{ account: CustomerAccount; alreadyRegistered: boolean }>> {
  const slug = normalizeSlug(empresaSlug);
  const phone = normalizeBrazilianWhatsApp(input.phone);
  const nome = String(input.nome || '').trim();
  const endereco = String(input.endereco || '').trim();
  const numero = String(input.numero || '').trim() || 'S/N';
  const bairro = String(input.bairro || '').trim();
  const cidade = String(input.cidade || '').trim();
  const estado = input.estado ? String(input.estado).trim().toUpperCase().slice(0, 2) : null;
  const cep = input.cep ? cleanPhoneDigits(input.cep).slice(0, 8) : null;

  if (!slug) return { ok: false, error: 'Loja não identificada.' };
  if (phone.length < 10) {
    return { ok: false, error: 'Informe um número de telefone válido com DDD.' };
  }
  if (nome.length < 2) {
    return { ok: false, error: 'Informe seu nome completo.' };
  }
  if (!endereco || !bairro || !cidade) {
    return { ok: false, error: 'Preencha Rua/Logradouro, Bairro e Cidade.' };
  }

  try {
    const { data, error } = await supabase.rpc('loja_cliente_cadastrar_telefone', {
      p_empresa_slug: slug,
      p_telefone: phone,
      p_nome: nome,
      p_endereco: endereco,
      p_numero: numero,
      p_bairro: bairro,
      p_cidade: cidade,
      p_estado: estado || null,
      p_cep: cep && cep.length === 8 ? cep : null,
      p_complemento: input.complemento?.trim() || null,
      p_ponto_referencia: input.ponto_referencia?.trim() || null,
      p_observacoes: input.observacoes?.trim() || null,
      p_email: input.email?.trim() || null,
      p_vendedor_id: input.vendedorId || null,
    });

    if (error) {
      return mapRpcError(error, 'Não foi possível criar sua conta agora.');
    }

    const payload = data as any;
    const account = normalizeAccount(payload?.account);
    if (!account) {
      return { ok: false, error: 'Resposta inválida ao criar sua conta.' };
    }

    saveSessionFromAccount(slug, account);
    return {
      ok: true,
      data: {
        account,
        alreadyRegistered: Boolean(payload?.already_registered),
      },
    };
  } catch (err: any) {
    return mapRpcError(err, 'Falha de conexão ao criar sua conta.');
  }
}

export async function signOutCustomerAccount(empresaSlug?: string): Promise<void> {
  clearStoredSession(empresaSlug, true);
}

export async function fetchCustomerAccount(
  empresaSlug: string
): Promise<CustomerApiResult<CustomerAccount>> {
  const slug = normalizeSlug(empresaSlug);
  const session = readStoredSession(slug);
  if (!slug || !session) {
    return { ok: false, error: 'Entre com seu telefone para acessar sua conta.' };
  }

  // Prioriza sempre loja_cliente_obter_conta quando há clienteId + telefone na sessão,
  // para sincronizar account.enderecos reais direto do banco (mesmo se a sessão veio de token).
  if (session.clienteId && session.telefone) {
    try {
      const { data, error } = await supabase.rpc('loja_cliente_obter_conta', {
        p_empresa_slug: slug,
        p_cliente_id: session.clienteId,
        p_telefone: session.telefone,
      });

      if (!error && data) {
        const account = normalizeAccount(data);
        if (account) {
          const dbAddresses = Array.isArray(account.enderecos) ? account.enderecos : [];
          const dbPrimary =
            dbAddresses.find((a) => a.principal) ?? dbAddresses[0] ?? null;
          saveSessionFromAccount(slug, account, {
            trackingPedidoId: session.trackingPedidoId || null,
            trackingToken: session.trackingToken || null,
            orders: session.pedidos || [],
            source: session.source || 'phone',
            notify: false,
          });
          const addrKey = resolveCustomerAddressKey(
            account.telefone,
            account.cliente_id || account.id
          );
          if (addrKey) {
            if (dbPrimary) {
              saveScopedPrimaryAddress(slug, addrKey, dbPrimary);
            } else {
              const currentScoped = readScopedCustomerAddresses(slug, addrKey);
              if (currentScoped.primaryOverride) {
                writeScopedCustomerAddresses(slug, addrKey, {
                  ...currentScoped,
                  primaryOverride: null,
                });
              }
            }
          }
          return { ok: true, data: account };
        }
      }

      if (error && !(session.trackingPedidoId && session.trackingToken)) {
        if (String(error?.code || '') === '42501' || String(error?.code || '') === 'P0002') {
          clearStoredSession(slug, true);
        }
        return mapRpcError(error, 'Não foi possível carregar sua conta.');
      }
      if (!error && !data && !(session.trackingPedidoId && session.trackingToken)) {
        clearStoredSession(slug, true);
        return { ok: false, error: 'Conta não encontrada para esta loja.' };
      }
    } catch (err: any) {
      if (!(session.trackingPedidoId && session.trackingToken)) {
        return mapRpcError(err, 'Falha de conexão ao carregar sua conta.');
      }
    }
  }

  // Fallback para sessão hidratada apenas via token individual (sem clienteId/telefone completos)
  if (session.trackingPedidoId && session.trackingToken) {
    const tokenRes = await hydrateStoreSessionFromToken(
      slug,
      session.trackingPedidoId,
      session.trackingToken,
      session.empresaId,
      { notify: false }
    );
    if (tokenRes.ok && tokenRes.data?.account) {
      return { ok: true, data: tokenRes.data.account };
    }
    if (tokenRes.invalidReason) {
      clearStoredSession(slug, true);
    }
    return {
      ok: false,
      error: tokenRes.error || 'Não foi possível validar sua sessão.',
      rawError: tokenRes.rawError,
      missingMigration: tokenRes.missingMigration,
    };
  }

  return { ok: false, error: 'Conta não encontrada para esta loja.' };
}

export async function completeCustomerProfile(
  empresaSlug: string,
  nome: string,
  email?: string | null
): Promise<CustomerApiResult<CustomerAccount>> {
  const slug = normalizeSlug(empresaSlug);
  const session = readStoredSession(slug);
  if (!slug || !session) {
    return { ok: false, error: 'Sessão encerrada. Entre novamente com seu telefone.' };
  }

  try {
    const { data, error } = await supabase.rpc('loja_cliente_atualizar_perfil', {
      p_empresa_slug: slug,
      p_cliente_id: session.clienteId,
      p_telefone: session.telefone,
      p_nome: nome.trim(),
      p_email: email?.trim() || null,
    });
    if (error) return mapRpcError(error, 'Não foi possível atualizar seu perfil.');
    const account = normalizeAccount(data);
    if (!account) return { ok: false, error: 'Não foi possível atualizar seu perfil.' };
    return { ok: true, data: account };
  } catch (err: any) {
    return mapRpcError(err, 'Falha de conexão ao atualizar seu perfil.');
  }
}

export async function saveCustomerAddress(
  empresaSlug: string,
  input: SaveCustomerAddressInput
): Promise<CustomerApiResult<CustomerAccount>> {
  const slug = normalizeSlug(empresaSlug);
  const session = readStoredSession(slug);
  if (!slug || !session) {
    return { ok: false, error: 'Sessão encerrada. Entre novamente com seu telefone.' };
  }

  try {
    const { data, error } = await supabase.rpc('loja_cliente_salvar_endereco', {
      p_empresa_slug: slug,
      p_cliente_id: session.clienteId,
      p_telefone: session.telefone,
      p_endereco_id: input.id || null,
      p_apelido: input.apelido?.trim() || null,
      p_cep: input.cep?.trim() || null,
      p_endereco: input.endereco.trim(),
      p_numero: input.numero.trim(),
      p_complemento: input.complemento?.trim() || null,
      p_bairro: input.bairro.trim(),
      p_cidade: input.cidade.trim(),
      p_estado: input.estado?.trim().toUpperCase().slice(0, 2) || null,
      p_ponto_referencia: input.ponto_referencia?.trim() || null,
      p_observacoes: input.observacoes?.trim() || null,
      p_principal: Boolean(input.principal),
    });
    if (error) return mapRpcError(error, 'Não foi possível salvar o endereço.');
    const account = normalizeAccount(data);
    if (!account) return { ok: false, error: 'Não foi possível atualizar seus endereços.' };
    return { ok: true, data: account };
  } catch (err: any) {
    return mapRpcError(err, 'Falha de conexão ao salvar o endereço.');
  }
}

export async function setPrimaryCustomerAddress(
  empresaSlug: string,
  enderecoId: string
): Promise<CustomerApiResult<CustomerAccount>> {
  const slug = normalizeSlug(empresaSlug);
  const session = readStoredSession(slug);
  if (!slug || !session) {
    return { ok: false, error: 'Sessão encerrada. Entre novamente com seu telefone.' };
  }

  try {
    const { data, error } = await supabase.rpc('loja_cliente_definir_endereco_principal', {
      p_empresa_slug: slug,
      p_cliente_id: session.clienteId,
      p_telefone: session.telefone,
      p_endereco_id: enderecoId,
    });
    if (error) return mapRpcError(error, 'Não foi possível atualizar endereço principal.');
    const account = normalizeAccount(data);
    if (!account) return { ok: false, error: 'Resposta inválida ao atualizar endereços.' };
    return { ok: true, data: account };
  } catch (err: any) {
    return mapRpcError(err, 'Falha de conexão ao atualizar endereços.');
  }
}

export async function deleteCustomerAddress(
  empresaSlug: string,
  enderecoId: string
): Promise<CustomerApiResult<CustomerAccount>> {
  const slug = normalizeSlug(empresaSlug);
  const session = readStoredSession(slug);
  if (!slug || !session) {
    return { ok: false, error: 'Sessão encerrada. Entre novamente com seu telefone.' };
  }

  try {
    const { data, error } = await supabase.rpc('loja_cliente_remover_endereco', {
      p_empresa_slug: slug,
      p_cliente_id: session.clienteId,
      p_telefone: session.telefone,
      p_endereco_id: enderecoId,
    });
    if (error) return mapRpcError(error, 'Não foi possível remover o endereço.');
    const account = normalizeAccount(data);
    if (!account) return { ok: false, error: 'Resposta inválida ao remover endereço.' };
    return { ok: true, data: account };
  } catch (err: any) {
    return mapRpcError(err, 'Falha de conexão ao remover endereço.');
  }
}

export async function saveCustomerPreferences(
  empresaSlug: string,
  prefPromocoes: boolean,
  prefAtualizacoesPedido: boolean
): Promise<CustomerApiResult<CustomerAccount>> {
  const slug = normalizeSlug(empresaSlug);
  const session = readStoredSession(slug);
  if (!slug || !session) {
    return { ok: false, error: 'Sessão encerrada. Entre novamente com seu telefone.' };
  }

  try {
    const { data, error } = await supabase.rpc('loja_cliente_salvar_preferencias', {
      p_empresa_slug: slug,
      p_cliente_id: session.clienteId,
      p_telefone: session.telefone,
      p_pref_promocoes: prefPromocoes,
      p_pref_atualizacoes_pedido: prefAtualizacoesPedido,
    });
    if (error) return mapRpcError(error, 'Não foi possível salvar preferências.');
    const account = normalizeAccount(data);
    if (!account) return { ok: false, error: 'Resposta inválida ao salvar preferências.' };
    return { ok: true, data: account };
  } catch (err: any) {
    return mapRpcError(err, 'Falha de conexão ao salvar preferências.');
  }
}

export async function fetchCustomerOrders(
  empresaSlug: string
): Promise<CustomerApiResult<CustomerOrder[]>> {
  const slug = normalizeSlug(empresaSlug);
  const session = readStoredSession(slug);
  if (!slug || !session) {
    return { ok: false, error: 'Sessão encerrada. Entre novamente com seu telefone.' };
  }

  // Sessão hidratada via token individual: carrega histórico via rpc_sessao_cliente_por_token
  if (session.trackingPedidoId && session.trackingToken) {
    const tokenRes = await hydrateStoreSessionFromToken(
      slug,
      session.trackingPedidoId,
      session.trackingToken,
      session.empresaId,
      { notify: false }
    );
    if (tokenRes.ok && tokenRes.data) {
      return { ok: true, data: tokenRes.data.orders };
    }
    return {
      ok: false,
      error: tokenRes.error || 'Não foi possível carregar seus pedidos.',
      rawError: tokenRes.rawError,
      missingMigration: tokenRes.missingMigration,
    };
  }

  try {
    const { data, error } = await supabase.rpc('loja_cliente_meus_pedidos', {
      p_empresa_slug: slug,
      p_cliente_id: session.clienteId,
      p_telefone: session.telefone,
    });
    if (error) return mapRpcError(error, 'Não foi possível carregar seus pedidos.');
    const orders = Array.isArray(data)
      ? data.map(normalizeOrder).filter((o): o is CustomerOrder => Boolean(o))
      : [];
    return { ok: true, data: orders };
  } catch (err: any) {
    return mapRpcError(err, 'Falha de conexão ao carregar seus pedidos.');
  }
}

/**
 * Mantido por compatibilidade com o fluxo de PIN opcional (não utilizado no login rápido).
 */
export async function changeCustomerPin(
  _empresaSlug: string,
  _input: { currentPin: string; newPin: string; confirmPin: string }
): Promise<CustomerApiResult<true>> {
  return {
    ok: false,
    error: 'Esta loja utiliza acesso rápido por telefone, sem PIN.',
  };
}

export function getPaymentStatusLabel(status: string | null | undefined): string {
  switch (String(status || '').toLowerCase()) {
    case 'pago':
      return 'Pago';
    case 'parcial':
      return 'Pagamento parcial';
    case 'fiado':
    case 'crediario':
      return 'Em aberto';
    case 'cancelado':
      return 'Cancelado';
    default:
      return 'Aguardando';
  }
}

export function getPaymentMethodLabel(method: string | null | undefined): string {
  switch (String(method || '').toLowerCase()) {
    case 'pix':
      return 'Pix';
    case 'dinheiro':
      return 'Dinheiro';
    case 'cartao':
      return 'Cartão';
    case 'fiado':
      return 'Fiado';
    case 'crediario':
      return 'Crediário';
    default:
      return 'Na entrega';
  }
}

export function getCustomerInitials(name: string | null | undefined): string {
  const clean = String(name || '').trim();
  if (!clean) return 'CL';
  const parts = clean.split(/\s+/).filter(Boolean);
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0] || ''}${parts[parts.length - 1][0] || ''}`.toUpperCase();
}

// =============================================================================
// Endereços sincronizados (principal + secundários) isolados por loja e cliente
// =============================================================================

const SCOPED_ADDRESSES_PREFIX = 'lojacq_customer_addresses:';

export interface ScopedCustomerAddressesState {
  primaryOverride: CustomerAddress | null;
  secondary: CustomerAddress[];
}

export function resolveCustomerAddressKey(
  telefone?: string | null,
  clienteId?: string | null
): string {
  const phone = normalizeBrazilianWhatsApp(telefone || '');
  if (phone.length >= 10) return `tel_${phone}`;
  const cid = String(clienteId || '').trim().toLowerCase().replace(/[^a-z0-9_-]/g, '');
  if (cid) return `id_${cid}`;
  return '';
}

function getScopedAddressesStorageKey(empresaSlug: string, clienteKey: string): string {
  return `${SCOPED_ADDRESSES_PREFIX}${normalizeSlug(empresaSlug)}:${clienteKey}`;
}

export function readScopedCustomerAddresses(
  empresaSlug: string,
  clienteKey: string
): ScopedCustomerAddressesState {
  if (typeof window === 'undefined' || !empresaSlug || !clienteKey) {
    return { primaryOverride: null, secondary: [] };
  }
  try {
    const raw = window.localStorage.getItem(
      getScopedAddressesStorageKey(empresaSlug, clienteKey)
    );
    if (!raw) return { primaryOverride: null, secondary: [] };
    const parsed = JSON.parse(raw) as Partial<ScopedCustomerAddressesState>;
    const primaryOverride =
      parsed?.primaryOverride && typeof parsed.primaryOverride === 'object'
        ? {
            ...normalizeAddress(parsed.primaryOverride),
            id: String(parsed.primaryOverride.id || 'primary-local'),
            apelido: parsed.primaryOverride.apelido || 'Endereço principal',
            principal: true,
          }
        : null;
    const secondary = Array.isArray(parsed?.secondary)
      ? parsed.secondary
          .filter((item) => item && typeof item === 'object')
          .map((item) => ({
            ...normalizeAddress(item),
            id: String(item.id || `sec-${Date.now()}`),
            principal: false,
          }))
          .filter((item) => Boolean(item.endereco.trim() || item.bairro.trim() || item.cidade.trim()))
      : [];
    return { primaryOverride, secondary };
  } catch {
    return { primaryOverride: null, secondary: [] };
  }
}

function writeScopedCustomerAddresses(
  empresaSlug: string,
  clienteKey: string,
  state: ScopedCustomerAddressesState
): void {
  if (typeof window === 'undefined' || !empresaSlug || !clienteKey) return;
  try {
    window.localStorage.setItem(
      getScopedAddressesStorageKey(empresaSlug, clienteKey),
      JSON.stringify(state)
    );
  } catch {
    // ignora erro de storage
  }
}

export function hasAddressContent(addr?: Partial<CustomerAddress> | null): boolean {
  if (!addr) return false;
  return Boolean(
    String(addr.endereco || '').trim() ||
      String(addr.bairro || '').trim() ||
      String(addr.cidade || '').trim()
  );
}

function addressFingerprint(addr: Partial<CustomerAddress>): string {
  const norm = (s: unknown) =>
    String(s || '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/\s+/g, ' ')
      .trim();
  return [
    norm(addr.endereco),
    norm(addr.numero),
    norm(addr.bairro),
    norm(addr.cidade),
  ].join('|');
}

export function normalizeCityComparisonKey(raw?: string | null): string {
  return String(raw || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s*[-/]\s*[A-Za-z]{2}\s*$/i, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

export function matchServedCityOption(
  rawCity: string | null | undefined,
  servedCities: string[]
): string | null {
  const target = normalizeCityComparisonKey(rawCity);
  if (!target || !Array.isArray(servedCities) || servedCities.length === 0) return null;
  const exact = servedCities.find((c) => normalizeCityComparisonKey(c) === target);
  return exact || null;
}

export function mergeCustomerAddresses(
  dbAddresses: CustomerAddress[],
  fallbackPrimary?: CustomerAddress | null,
  scoped?: ScopedCustomerAddressesState | null,
  options?: { preferDb?: boolean }
): CustomerAddress[] {
  const validDb = Array.isArray(dbAddresses)
    ? dbAddresses.filter((a) => hasAddressContent(a))
    : [];
  const dbPrimary = validDb.find((a) => a.principal) ?? validDb[0] ?? null;
  const dbSecondary = validDb.filter((a) => a !== dbPrimary);

  let primary: CustomerAddress | null = null;
  if (options?.preferDb && dbPrimary) {
    primary = {
      ...dbPrimary,
      apelido: dbPrimary.apelido?.trim() || 'Endereço principal',
      principal: true,
    };
  } else if (scoped?.primaryOverride && hasAddressContent(scoped.primaryOverride)) {
    primary = {
      ...scoped.primaryOverride,
      id: scoped.primaryOverride.id || dbPrimary?.id || 'primary-local',
      apelido: scoped.primaryOverride.apelido?.trim() || 'Endereço principal',
      principal: true,
    };
  } else if (dbPrimary) {
    primary = {
      ...dbPrimary,
      apelido: dbPrimary.apelido?.trim() || 'Endereço principal',
      principal: true,
    };
  } else if (fallbackPrimary && hasAddressContent(fallbackPrimary)) {
    primary = {
      ...fallbackPrimary,
      id: fallbackPrimary.id || 'primary-registered',
      apelido: fallbackPrimary.apelido?.trim() || 'Endereço principal',
      principal: true,
    };
  }

  const result: CustomerAddress[] = [];
  const seenIds = new Set<string>();
  const seenPrints = new Set<string>();

  if (primary) {
    result.push(primary);
    seenIds.add(primary.id);
    seenPrints.add(addressFingerprint(primary));
  }

  for (const addr of dbSecondary) {
    const fp = addressFingerprint(addr);
    if (seenIds.has(addr.id) || (fp !== '|||' && seenPrints.has(fp))) continue;
    result.push({ ...addr, principal: false });
    seenIds.add(addr.id);
    seenPrints.add(fp);
  }

  if (scoped?.secondary && scoped.secondary.length > 0) {
    for (const addr of scoped.secondary) {
      if (!hasAddressContent(addr)) continue;
      const fp = addressFingerprint(addr);
      if (seenIds.has(addr.id) || (fp !== '|||' && seenPrints.has(fp))) continue;
      result.push({
        ...addr,
        apelido: addr.apelido?.trim() || 'Endereço alternativo',
        principal: false,
      });
      seenIds.add(addr.id);
      seenPrints.add(fp);
    }
  }

  return result;
}

export function saveScopedPrimaryAddress(
  empresaSlug: string,
  clienteKey: string,
  input: SaveCustomerAddressInput
): CustomerAddress {
  const current = readScopedCustomerAddresses(empresaSlug, clienteKey);
  const nextPrimary: CustomerAddress = {
    id: input.id?.trim() || current.primaryOverride?.id || 'primary-local',
    apelido: input.apelido?.trim() || 'Endereço principal',
    cep: input.cep?.trim() || null,
    endereco: input.endereco.trim(),
    numero: input.numero.trim(),
    complemento: input.complemento?.trim() || null,
    bairro: input.bairro.trim(),
    cidade: input.cidade.trim(),
    estado: input.estado?.trim().toUpperCase().slice(0, 2) || null,
    ponto_referencia: input.ponto_referencia?.trim() || null,
    observacoes: input.observacoes?.trim() || null,
    principal: true,
    updated_at: new Date().toISOString(),
  };

  writeScopedCustomerAddresses(empresaSlug, clienteKey, {
    ...current,
    primaryOverride: nextPrimary,
  });

  // Atualiza também o snapshot de endereço na sessão isolada da mesma loja (sem disparar loop)
  const session = readStoredSession(empresaSlug);
  if (session) {
    const sessionKey = resolveCustomerAddressKey(session.telefone, session.clienteId);
    if (sessionKey && sessionKey === clienteKey) {
      writeStoredSession({ ...session, endereco: nextPrimary }, false);
    }
  }

  return nextPrimary;
}

export function saveScopedSecondaryAddress(
  empresaSlug: string,
  clienteKey: string,
  input: SaveCustomerAddressInput
): CustomerAddress {
  const current = readScopedCustomerAddresses(empresaSlug, clienteKey);
  const targetId =
    input.id?.trim() ||
    `sec-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const nextAddr: CustomerAddress = {
    id: targetId,
    apelido: input.apelido?.trim() || 'Endereço alternativo',
    cep: input.cep?.trim() || null,
    endereco: input.endereco.trim(),
    numero: input.numero.trim(),
    complemento: input.complemento?.trim() || null,
    bairro: input.bairro.trim(),
    cidade: input.cidade.trim(),
    estado: input.estado?.trim().toUpperCase().slice(0, 2) || null,
    ponto_referencia: input.ponto_referencia?.trim() || null,
    observacoes: input.observacoes?.trim() || null,
    principal: false,
    updated_at: new Date().toISOString(),
  };

  const existsIdx = current.secondary.findIndex((a) => a.id === targetId);
  const nextList = [...current.secondary];
  if (existsIdx >= 0) {
    nextList[existsIdx] = nextAddr;
  } else {
    nextList.push(nextAddr);
  }

  writeScopedCustomerAddresses(empresaSlug, clienteKey, {
    ...current,
    secondary: nextList,
  });

  return nextAddr;
}

export function deleteScopedSecondaryAddress(
  empresaSlug: string,
  clienteKey: string,
  addressId: string
): void {
  const current = readScopedCustomerAddresses(empresaSlug, clienteKey);
  const nextList = current.secondary.filter((a) => a.id !== addressId);
  writeScopedCustomerAddresses(empresaSlug, clienteKey, {
    ...current,
    secondary: nextList,
  });
}

export function promoteScopedAddressToPrimary(
  empresaSlug: string,
  clienteKey: string,
  secondaryId: string,
  currentPrimary: CustomerAddress | null
): ScopedCustomerAddressesState {
  const current = readScopedCustomerAddresses(empresaSlug, clienteKey);
  const target = current.secondary.find((a) => a.id === secondaryId);
  if (!target) return current;

  const remaining = current.secondary.filter((a) => a.id !== secondaryId);
  if (currentPrimary && hasAddressContent(currentPrimary)) {
    const prevFp = addressFingerprint(currentPrimary);
    const alreadyInList = remaining.some((a) => addressFingerprint(a) === prevFp);
    if (!alreadyInList) {
      remaining.push({
        ...currentPrimary,
        id: currentPrimary.id.startsWith('primary-')
          ? `sec-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`
          : currentPrimary.id,
        apelido:
          currentPrimary.apelido && currentPrimary.apelido !== 'Endereço principal'
            ? currentPrimary.apelido
            : 'Endereço anterior',
        principal: false,
      });
    }
  }

  const nextPrimary: CustomerAddress = {
    ...target,
    apelido: target.apelido?.trim() || 'Endereço principal',
    principal: true,
    updated_at: new Date().toISOString(),
  };

  const nextState: ScopedCustomerAddressesState = {
    primaryOverride: nextPrimary,
    secondary: remaining,
  };
  writeScopedCustomerAddresses(empresaSlug, clienteKey, nextState);

  const session = readStoredSession(empresaSlug);
  if (session) {
    const sessionKey = resolveCustomerAddressKey(session.telefone, session.clienteId);
    if (sessionKey && sessionKey === clienteKey) {
      writeStoredSession({ ...session, endereco: nextPrimary }, false);
    }
  }

  return nextState;
}

/**
 * Lê os campos reais de endereço do cliente na empresa ativa exclusivamente via RPC segura
 * (`endereco`, `numero`, `bairro`, `cidade`, `observacoes` — SEM coluna `uf`).
 * Faz parse seguro se `numero` ou `cidade` estiverem vazios e `endereco` vier concatenado.
 */
export async function fetchClientAddressFromStoreRpc(
  empresaSlug: string,
  rawTelefone: string
): Promise<CustomerAddress | null> {
  const slug = normalizeSlug(empresaSlug);
  const telefone = normalizeBrazilianWhatsApp(rawTelefone);
  if (!slug || telefone.length < 10) return null;

  try {
    const { data, error } = await supabase.rpc('rpc_obter_endereco_cliente_loja', {
      p_empresa_slug: slug,
      p_telefone: telefone,
    });
    if (error || !data || typeof data !== 'object') return null;
    const payload = data as Record<string, any>;
    if (!payload.ok || !payload.found || !payload.cliente) return null;
    const cli = payload.cliente as Record<string, any>;
    const parsed = parseConcatenatedAddress({
      endereco: cli.endereco,
      numero: cli.numero,
      bairro: cli.bairro,
      cidade: cli.cidade,
    });
    if (!parsed.endereco && !parsed.bairro && !parsed.cidade) return null;
    return {
      id: cli.id ? `primary-${String(cli.id)}` : 'primary-registered',
      apelido: 'Endereço principal',
      cep: null,
      endereco: parsed.endereco,
      numero: parsed.numero,
      complemento: null,
      bairro: parsed.bairro,
      cidade: parsed.cidade,
      estado: parsed.estado || null,
      ponto_referencia: null,
      observacoes: cli.observacoes ? String(cli.observacoes).trim() : null,
      principal: true,
      updated_at: new Date().toISOString(),
    };
  } catch {
    return null;
  }
}

export interface StorePhoneClientMatch {
  id: string | null;
  nome: string;
  telefone: string;
  endereco: string;
  numero: string;
  sem_numero: boolean;
  complemento: string;
  bairro: string;
  cidade: string;
  estado: string;
  observacoes: string;
}

/**
 * Busca um cliente recorrente da empresa ativa exclusivamente via RPC segura
 * (`rpc_obter_endereco_cliente_loja`), retornando sempre o mesmo objeto consistente
 * com nome, telefone normalizado e endereço real do banco.
 */
export async function fetchClientByPhoneFromStoreRpc(
  empresaSlug: string,
  rawTelefone: string
): Promise<StorePhoneClientMatch | null> {
  const slug = normalizeSlug(empresaSlug);
  const telefone = normalizeBrazilianWhatsApp(rawTelefone);
  if (!slug || telefone.length < 10) return null;

  try {
    const { data, error } = await supabase.rpc('rpc_obter_endereco_cliente_loja', {
      p_empresa_slug: slug,
      p_telefone: telefone,
    });
    if (error || !data || typeof data !== 'object') return null;
    const payload = data as Record<string, any>;
    if (!payload.ok || !payload.found || !payload.cliente) return null;
    const cli = payload.cliente as Record<string, any>;
    const parsed = parseConcatenatedAddress({
      endereco: cli.endereco,
      numero: cli.numero,
      bairro: cli.bairro,
      cidade: cli.cidade,
    });
    const rawNum = String(parsed.numero || cli.numero || '').trim();
    const isSemNumero = /^s\/?n\.?$/i.test(rawNum) || /^sem\s*n[uú]mero$/i.test(rawNum);
    return {
      id: cli.id ? String(cli.id) : null,
      nome: String(cli.nome || '').trim(),
      telefone: normalizeBrazilianWhatsApp(cli.telefone || telefone) || telefone,
      endereco: parsed.endereco || '',
      numero: isSemNumero ? '' : rawNum,
      sem_numero: isSemNumero,
      complemento: String(cli.complemento || '').trim(),
      bairro: parsed.bairro || '',
      cidade: parsed.cidade || '',
      estado: parsed.estado || '',
      observacoes: String(cli.observacoes || '').trim(),
    };
  } catch {
    return null;
  }
}
