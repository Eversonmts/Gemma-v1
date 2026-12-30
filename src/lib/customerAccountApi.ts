import { cleanPhoneDigits } from './format';
import { normalizeBrazilianWhatsApp } from './storefrontTracking';

export type CustomerLinkStatus = 'vinculado' | 'pendente_revisao' | 'novo';

export interface CustomerSessionInfo {
  empresaSlug: string;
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

export interface CustomerApiResult<T> {
  ok: boolean;
  data?: T;
  error?: string;
  missingMigration?: boolean;
  locked?: boolean;
  retryAfterSeconds?: number;
}

// Sessão mantida exclusivamente em memória (nunca em localStorage/sessionStorage).
let memoryToken: string | null = null;
let memoryEmpresaSlug: string | null = null;
let memoryExpiresAt: string | null = null;

type SessionListener = (session: CustomerSessionInfo | null) => void;
const sessionListeners = new Set<SessionListener>();

function emitSessionChange(): void {
  const info = getCurrentSessionInfo();
  for (const listener of sessionListeners) {
    try {
      listener(info);
    } catch {
      // ignora erro de listener isolado
    }
  }
}

function getCurrentSessionInfo(): CustomerSessionInfo | null {
  if (!memoryToken || !memoryEmpresaSlug || !memoryExpiresAt) return null;
  if (Date.parse(memoryExpiresAt) <= Date.now()) {
    clearMemorySession(false);
    return null;
  }
  return { empresaSlug: memoryEmpresaSlug, expiresAt: memoryExpiresAt };
}

function setMemorySession(token: string, empresaSlug: string, expiresAt: string): void {
  memoryToken = token;
  memoryEmpresaSlug = empresaSlug.trim().toLowerCase();
  memoryExpiresAt = expiresAt;
  emitSessionChange();
}

function clearMemorySession(notify = true): void {
  const hadSession = Boolean(memoryToken || memoryEmpresaSlug);
  memoryToken = null;
  memoryEmpresaSlug = null;
  memoryExpiresAt = null;
  if (notify && hadSession) emitSessionChange();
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

function normalizeAddress(raw: any): CustomerAddress {
  return {
    id: String(raw?.id || ''),
    apelido: raw?.apelido ? String(raw.apelido) : null,
    cep: raw?.cep ? String(raw.cep) : null,
    endereco: String(raw?.endereco || ''),
    numero: String(raw?.numero || ''),
    complemento: raw?.complemento ? String(raw.complemento) : null,
    bairro: String(raw?.bairro || ''),
    cidade: String(raw?.cidade || ''),
    estado: raw?.estado ? String(raw.estado).toUpperCase() : null,
    ponto_referencia: raw?.ponto_referencia ? String(raw.ponto_referencia) : null,
    observacoes: raw?.observacoes ? String(raw.observacoes) : null,
    principal: Boolean(raw?.principal),
    updated_at: raw?.updated_at ? String(raw.updated_at) : null,
  };
}

function normalizeAccount(raw: any): CustomerAccount | null {
  if (!raw || typeof raw !== 'object' || !raw.id) return null;
  const statusRaw = String(raw.status_vinculo || 'novo');
  const status: CustomerLinkStatus =
    statusRaw === 'vinculado' || statusRaw === 'pendente_revisao' || statusRaw === 'novo'
      ? statusRaw
      : 'novo';
  const enderecos = Array.isArray(raw.enderecos)
    ? raw.enderecos.map(normalizeAddress).filter((e) => Boolean(e.id))
    : [];
  return {
    id: String(raw.id),
    empresa_id: String(raw.empresa_id || ''),
    cliente_id: status === 'vinculado' && raw.cliente_id ? String(raw.cliente_id) : null,
    telefone: normalizeBrazilianWhatsApp(raw.telefone || ''),
    nome: raw.nome ? String(raw.nome) : null,
    email: raw.email ? String(raw.email) : null,
    avatar_url: raw.avatar_url ? String(raw.avatar_url) : null,
    status_vinculo: status,
    qtd_correspondencias:
      status === 'vinculado' ? Math.max(0, Number(raw.qtd_correspondencias) || 0) : 0,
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
    status: String(raw.status || 'analise'),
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

async function apiRequest<T>(
  url: string,
  options: RequestInit & { empresaSlug?: string; requiresAuth?: boolean } = {}
): Promise<CustomerApiResult<T> & { status?: number; raw?: any }> {
  const { empresaSlug, requiresAuth = false, headers, ...rest } = options;
  const reqHeaders = new Headers(headers);
  if (rest.body && !reqHeaders.has('Content-Type')) {
    reqHeaders.set('Content-Type', 'application/json');
  }

  if (requiresAuth) {
    const cleanSlug = String(empresaSlug || '').trim().toLowerCase();
    const session = getCurrentSessionInfo();
    if (!session || !memoryToken || (cleanSlug && session.empresaSlug !== cleanSlug)) {
      return {
        ok: false,
        status: 401,
        error: 'Entre com seu telefone e PIN para acessar sua conta.',
      };
    }
    reqHeaders.set('Authorization', `Bearer ${memoryToken}`);
  }

  try {
    const res = await fetch(url, { ...rest, headers: reqHeaders });
    const payload = await res.json().catch(() => null);
    if (!res.ok || !payload?.ok) {
      if (res.status === 401 && requiresAuth) {
        clearMemorySession(true);
      }
      return {
        ok: false,
        status: res.status,
        missingMigration: Boolean(payload?.missingMigration),
        locked: Boolean(payload?.locked),
        retryAfterSeconds:
          typeof payload?.retryAfterSeconds === 'number' ? payload.retryAfterSeconds : undefined,
        error:
          String(payload?.error || '').trim() ||
          'Não foi possível concluir a solicitação agora.',
        raw: payload,
      };
    }
    return {
      ok: true,
      status: res.status,
      data: payload.data as T,
      raw: payload,
    };
  } catch {
    return {
      ok: false,
      error: 'Falha de conexão com o servidor. Verifique sua internet e tente novamente.',
    };
  }
}

export async function getCustomerSession(
  empresaSlug?: string
): Promise<CustomerSessionInfo | null> {
  const info = getCurrentSessionInfo();
  if (!info) return null;
  if (empresaSlug && info.empresaSlug !== empresaSlug.trim().toLowerCase()) {
    return null;
  }
  return info;
}

export function onCustomerAuthStateChange(callback: SessionListener): () => void {
  sessionListeners.add(callback);
  return () => {
    sessionListeners.delete(callback);
  };
}

/**
 * Autenticação real do cliente por Telefone + PIN de 6 dígitos (sem SMS).
 * Verificação de hash scrypt e bloqueio anti-força bruta acontecem exclusivamente no servidor.
 */
export async function loginCustomerWithPin(
  empresaSlug: string,
  rawPhone: string,
  rawPin: string
): Promise<CustomerApiResult<CustomerAccount>> {
  const slug = empresaSlug.trim().toLowerCase();
  const phone = normalizeBrazilianWhatsApp(rawPhone);
  const pin = cleanPhoneDigits(rawPin);

  if (!slug) {
    return { ok: false, error: 'Loja não identificada.' };
  }
  if (phone.length < 10) {
    return { ok: false, error: 'Informe um número de telefone válido com DDD.' };
  }
  if (!/^\d{6}$/.test(pin)) {
    return { ok: false, error: 'Informe seu PIN de 6 dígitos numéricos.' };
  }

  const res = await apiRequest<CustomerAccount>('/api/customer-auth/login', {
    method: 'POST',
    body: JSON.stringify({ empresaSlug: slug, phone, pin }),
  });

  if (!res.ok) {
    return {
      ok: false,
      error: res.error,
      missingMigration: res.missingMigration,
      locked: res.locked,
      retryAfterSeconds: res.retryAfterSeconds,
    };
  }

  const token = String(res.raw?.token || '').trim();
  const expiresAt = String(res.raw?.expiresAt || '').trim();
  const account = normalizeAccount(res.raw?.account);
  if (!token || !expiresAt || !account) {
    return { ok: false, error: 'Resposta inválida ao autenticar sua conta.' };
  }

  setMemorySession(token, slug, expiresAt);
  return { ok: true, data: account };
}

/**
 * Primeiro acesso com cadastro de PIN de 6 dígitos (sem SMS).
 * Se o telefone já possuir cliente na loja, o vínculo NÃO é assumido automaticamente
 * (fica como pendente_revisao até confirmação pela loja).
 */
export async function registerCustomerWithPin(
  empresaSlug: string,
  input: {
    phone: string;
    pin: string;
    confirmPin: string;
    nome: string;
    email?: string | null;
  }
): Promise<CustomerApiResult<CustomerAccount>> {
  const slug = empresaSlug.trim().toLowerCase();
  const phone = normalizeBrazilianWhatsApp(input.phone);
  const pin = cleanPhoneDigits(input.pin);
  const confirmPin = cleanPhoneDigits(input.confirmPin);
  const nome = String(input.nome || '').trim();
  const email = input.email ? String(input.email).trim() : null;

  if (!slug) {
    return { ok: false, error: 'Loja não identificada.' };
  }
  if (phone.length < 10) {
    return { ok: false, error: 'Informe um número de telefone válido com DDD.' };
  }
  if (nome.length < 2) {
    return { ok: false, error: 'Informe seu nome completo para criar o acesso.' };
  }
  if (!/^\d{6}$/.test(pin)) {
    return { ok: false, error: 'O PIN deve conter exatamente 6 dígitos numéricos.' };
  }
  if (pin !== confirmPin) {
    return { ok: false, error: 'A confirmação do PIN não confere.' };
  }
  if (isWeakClientPin(pin, phone)) {
    return {
      ok: false,
      error:
        'Escolha um PIN mais seguro (evite números repetidos, sequências como 123456 ou parte do seu telefone).',
    };
  }

  const res = await apiRequest<CustomerAccount>('/api/customer-auth/register', {
    method: 'POST',
    body: JSON.stringify({
      empresaSlug: slug,
      phone,
      pin,
      confirmPin,
      nome,
      email,
    }),
  });

  if (!res.ok) {
    return {
      ok: false,
      error: res.error,
      missingMigration: res.missingMigration,
      locked: res.locked,
      retryAfterSeconds: res.retryAfterSeconds,
    };
  }

  const token = String(res.raw?.token || '').trim();
  const expiresAt = String(res.raw?.expiresAt || '').trim();
  const account = normalizeAccount(res.raw?.account);
  if (!token || !expiresAt || !account) {
    return { ok: false, error: 'Resposta inválida ao criar sua conta.' };
  }

  setMemorySession(token, slug, expiresAt);
  return { ok: true, data: account };
}

/**
 * Alteração autenticada do PIN (revoga todas as outras sessões ativas do cliente).
 */
export async function changeCustomerPin(
  empresaSlug: string,
  input: { currentPin: string; newPin: string; confirmPin: string }
): Promise<CustomerApiResult<true>> {
  const slug = empresaSlug.trim().toLowerCase();
  const currentPin = cleanPhoneDigits(input.currentPin);
  const newPin = cleanPhoneDigits(input.newPin);
  const confirmPin = cleanPhoneDigits(input.confirmPin);

  if (!/^\d{6}$/.test(currentPin) || !/^\d{6}$/.test(newPin)) {
    return { ok: false, error: 'Os PINs devem conter exatamente 6 dígitos numéricos.' };
  }
  if (newPin !== confirmPin) {
    return { ok: false, error: 'A confirmação do novo PIN não confere.' };
  }

  const res = await apiRequest<unknown>('/api/customer-auth/change-pin', {
    method: 'POST',
    empresaSlug: slug,
    requiresAuth: true,
    body: JSON.stringify({
      empresaSlug: slug,
      currentPin,
      newPin,
      confirmPin,
    }),
  });

  if (!res.ok) {
    return {
      ok: false,
      error: res.error,
      missingMigration: res.missingMigration,
      locked: res.locked,
      retryAfterSeconds: res.retryAfterSeconds,
    };
  }

  return { ok: true, data: true };
}

export async function signOutCustomerAccount(): Promise<void> {
  const token = memoryToken;
  clearMemorySession(true);
  if (token) {
    try {
      await fetch('/api/customer-auth/logout', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
      });
    } catch {
      // ignora erro de logout remoto após limpar sessão em memória
    }
  }
}

export async function fetchCustomerAccount(
  empresaSlug: string
): Promise<CustomerApiResult<CustomerAccount>> {
  const slug = empresaSlug.trim().toLowerCase();
  if (!slug) return { ok: false, error: 'Loja não identificada.' };

  const res = await apiRequest<any>(
    `/api/customer-account?empresaSlug=${encodeURIComponent(slug)}`,
    { method: 'GET', empresaSlug: slug, requiresAuth: true }
  );
  if (!res.ok) {
    return { ok: false, missingMigration: res.missingMigration, error: res.error };
  }
  const account = normalizeAccount(res.data);
  if (!account) {
    return { ok: false, error: 'Resposta inválida ao carregar sua conta.' };
  }
  return { ok: true, data: account };
}

export async function completeCustomerProfile(
  empresaSlug: string,
  nome: string,
  email?: string | null
): Promise<CustomerApiResult<CustomerAccount>> {
  const slug = empresaSlug.trim().toLowerCase();
  const res = await apiRequest<any>('/api/customer-account/profile', {
    method: 'PUT',
    empresaSlug: slug,
    requiresAuth: true,
    body: JSON.stringify({
      empresaSlug: slug,
      nome: nome.trim(),
      email: email?.trim() || null,
    }),
  });
  if (!res.ok) {
    return { ok: false, missingMigration: res.missingMigration, error: res.error };
  }
  const account = normalizeAccount(res.data);
  if (!account) {
    return { ok: false, error: 'Não foi possível atualizar seu perfil.' };
  }
  return { ok: true, data: account };
}

export async function saveCustomerAddress(
  empresaSlug: string,
  input: SaveCustomerAddressInput
): Promise<CustomerApiResult<CustomerAccount>> {
  const slug = empresaSlug.trim().toLowerCase();
  const res = await apiRequest<any>('/api/customer-account/addresses', {
    method: 'POST',
    empresaSlug: slug,
    requiresAuth: true,
    body: JSON.stringify({
      empresaSlug: slug,
      id: input.id || null,
      apelido: input.apelido?.trim() || null,
      cep: input.cep?.trim() || null,
      endereco: input.endereco.trim(),
      numero: input.numero.trim(),
      complemento: input.complemento?.trim() || null,
      bairro: input.bairro.trim(),
      cidade: input.cidade.trim(),
      estado: input.estado?.trim().toUpperCase().slice(0, 2) || null,
      ponto_referencia: input.ponto_referencia?.trim() || null,
      observacoes: input.observacoes?.trim() || null,
      principal: Boolean(input.principal),
    }),
  });
  if (!res.ok) {
    return { ok: false, missingMigration: res.missingMigration, error: res.error };
  }
  const account = normalizeAccount(res.data);
  if (!account) {
    return { ok: false, error: 'Não foi possível atualizar seus endereços.' };
  }
  return { ok: true, data: account };
}

export async function setPrimaryCustomerAddress(
  empresaSlug: string,
  enderecoId: string
): Promise<CustomerApiResult<CustomerAccount>> {
  const slug = empresaSlug.trim().toLowerCase();
  const res = await apiRequest<any>(
    `/api/customer-account/addresses/${encodeURIComponent(enderecoId)}/primary`,
    {
      method: 'POST',
      empresaSlug: slug,
      requiresAuth: true,
      body: JSON.stringify({ empresaSlug: slug }),
    }
  );
  if (!res.ok) {
    return { ok: false, missingMigration: res.missingMigration, error: res.error };
  }
  const account = normalizeAccount(res.data);
  if (!account) return { ok: false, error: 'Resposta inválida ao atualizar endereços.' };
  return { ok: true, data: account };
}

export async function deleteCustomerAddress(
  empresaSlug: string,
  enderecoId: string
): Promise<CustomerApiResult<CustomerAccount>> {
  const slug = empresaSlug.trim().toLowerCase();
  const res = await apiRequest<any>(
    `/api/customer-account/addresses/${encodeURIComponent(enderecoId)}?empresaSlug=${encodeURIComponent(slug)}`,
    {
      method: 'DELETE',
      empresaSlug: slug,
      requiresAuth: true,
    }
  );
  if (!res.ok) {
    return { ok: false, missingMigration: res.missingMigration, error: res.error };
  }
  const account = normalizeAccount(res.data);
  if (!account) return { ok: false, error: 'Resposta inválida ao remover endereço.' };
  return { ok: true, data: account };
}

export async function saveCustomerPreferences(
  empresaSlug: string,
  prefPromocoes: boolean,
  prefAtualizacoesPedido: boolean
): Promise<CustomerApiResult<CustomerAccount>> {
  const slug = empresaSlug.trim().toLowerCase();
  const res = await apiRequest<any>('/api/customer-account/preferences', {
    method: 'PUT',
    empresaSlug: slug,
    requiresAuth: true,
    body: JSON.stringify({
      empresaSlug: slug,
      prefPromocoes,
      prefAtualizacoesPedido,
    }),
  });
  if (!res.ok) {
    return { ok: false, missingMigration: res.missingMigration, error: res.error };
  }
  const account = normalizeAccount(res.data);
  if (!account) return { ok: false, error: 'Resposta inválida ao salvar preferências.' };
  return { ok: true, data: account };
}

export async function fetchCustomerOrders(
  empresaSlug: string
): Promise<CustomerApiResult<CustomerOrder[]>> {
  const slug = empresaSlug.trim().toLowerCase();
  const res = await apiRequest<any[]>(
    `/api/customer-account/orders?empresaSlug=${encodeURIComponent(slug)}`,
    { method: 'GET', empresaSlug: slug, requiresAuth: true }
  );
  if (!res.ok) {
    return { ok: false, missingMigration: res.missingMigration, error: res.error };
  }
  const orders = Array.isArray(res.data)
    ? res.data.map(normalizeOrder).filter((o): o is CustomerOrder => Boolean(o))
    : [];
  return { ok: true, data: orders };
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
