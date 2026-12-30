import { Session } from '@supabase/supabase-js';
import { isSupabaseConfigured, supabaseCustomer } from './supabase';
import { cleanPhoneDigits } from './format';
import { normalizeBrazilianWhatsApp } from './storefrontTracking';

export type CustomerLinkStatus = 'vinculado' | 'pendente_revisao' | 'novo';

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
  providerNotConfigured?: boolean;
}

/**
 * Converte telefone brasileiro para formato internacional E.164 (+55DDDNXXXXXXXX).
 * Retorna string vazia se inválido.
 */
export function toBrazilE164(raw: string | null | undefined): string {
  const digits = normalizeBrazilianWhatsApp(raw);
  if (digits.length < 10) return '';
  return `+55${digits}`;
}

export function isPhoneProviderUnavailableError(err: any): boolean {
  const msg = String(err?.message || '').toLowerCase();
  const code = String(err?.code || '').toLowerCase();
  return (
    code === 'phone_provider_disabled' ||
    code === 'sms_send_failed' ||
    msg.includes('phone logins are disabled') ||
    msg.includes('unsupported phone provider') ||
    msg.includes('sms provider') ||
    msg.includes('twilio') ||
    msg.includes('vonage') ||
    msg.includes('messagebird') ||
    msg.includes('textlocal') ||
    msg.includes('phone signups are disabled') ||
    msg.includes('phone provider')
  );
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
    msg.includes('relation') && msg.includes('does not exist')
  );
}

function getSafeRpcErrorMessage(err: any, fallback: string): string {
  if (isMissingCustomerMigrationError(err)) {
    return 'A estrutura da área Minha Conta ainda não foi aplicada no banco de dados. Execute supabase_migracao_fase1_minha_conta_cliente.sql no Supabase SQL Editor.';
  }
  const msg = String(err?.message || '').trim();
  if (!msg) return fallback;
  return msg;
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
    cliente_id: raw.cliente_id ? String(raw.cliente_id) : null,
    telefone: normalizeBrazilianWhatsApp(raw.telefone || ''),
    nome: raw.nome ? String(raw.nome) : null,
    email: raw.email ? String(raw.email) : null,
    avatar_url: raw.avatar_url ? String(raw.avatar_url) : null,
    status_vinculo: status,
    qtd_correspondencias: Math.max(0, Number(raw.qtd_correspondencias) || 0),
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

export async function getCustomerSession(): Promise<Session | null> {
  if (!isSupabaseConfigured) return null;
  try {
    const { data, error } = await supabaseCustomer.auth.getSession();
    if (error || !data?.session) return null;
    return data.session;
  } catch {
    return null;
  }
}

export function onCustomerAuthStateChange(
  callback: (session: Session | null) => void
): () => void {
  if (!isSupabaseConfigured) return () => {};
  const {
    data: { subscription },
  } = supabaseCustomer.auth.onAuthStateChange((_event, session) => {
    callback(session ?? null);
  });
  return () => {
    subscription.unsubscribe();
  };
}

/**
 * Solicita código SMS real via Supabase Phone Auth.
 * NÃO revela se o número está cadastrado na loja e NÃO simula envio.
 */
export async function sendCustomerPhoneOtp(
  rawPhone: string
): Promise<CustomerApiResult<{ e164: string }>> {
  if (!isSupabaseConfigured) {
    return {
      ok: false,
      error: 'Serviço de autenticação indisponível no momento.',
    };
  }

  const e164 = toBrazilE164(rawPhone);
  if (!e164) {
    return {
      ok: false,
      error: 'Informe um número de telefone válido com DDD.',
    };
  }

  const { error } = await supabaseCustomer.auth.signInWithOtp({
    phone: e164,
    options: {
      shouldCreateUser: true,
    },
  });

  if (error) {
    if (isPhoneProviderUnavailableError(error)) {
      return {
        ok: false,
        providerNotConfigured: true,
        error:
          'O envio de SMS ainda não está ativado neste servidor. Ative o provedor Phone (Twilio, MessageBird ou Vonage) em Supabase Dashboard → Authentication → Providers → Phone.',
      };
    }

    const msg = String(error.message || '').toLowerCase();
    if (msg.includes('rate limit') || msg.includes('too many') || error.status === 429) {
      return {
        ok: false,
        error: 'Muitas tentativas em sequência. Aguarde alguns instantes e tente novamente.',
      };
    }

    return {
      ok: false,
      error: 'Não foi possível enviar o código agora. Verifique o número e tente novamente.',
    };
  }

  return { ok: true, data: { e164 } };
}

/**
 * Valida código OTP SMS real no Supabase Auth.
 */
export async function verifyCustomerPhoneOtp(
  rawPhone: string,
  rawToken: string
): Promise<CustomerApiResult<Session>> {
  const e164 = toBrazilE164(rawPhone);
  const token = cleanPhoneDigits(rawToken);
  if (!e164) {
    return { ok: false, error: 'Número de telefone inválido.' };
  }
  if (token.length < 4 || token.length > 8) {
    return { ok: false, error: 'Digite o código numérico recebido por SMS.' };
  }

  const { data, error } = await supabaseCustomer.auth.verifyOtp({
    phone: e164,
    token,
    type: 'sms',
  });

  if (error || !data?.session) {
    if (isPhoneProviderUnavailableError(error)) {
      return {
        ok: false,
        providerNotConfigured: true,
        error:
          'O provedor de SMS não está configurado no Supabase. Não é possível validar códigos enquanto o envio de SMS estiver desativado.',
      };
    }
    return {
      ok: false,
      error: 'Código inválido ou expirado. Confira os dígitos ou solicite um novo código.',
    };
  }

  return { ok: true, data: data.session };
}

export async function signOutCustomerAccount(): Promise<void> {
  try {
    await supabaseCustomer.auth.signOut();
  } catch {
    // ignora erro de signOut local
  }
}

export async function fetchCustomerAccount(
  empresaSlug: string
): Promise<CustomerApiResult<CustomerAccount>> {
  const slug = empresaSlug.trim().toLowerCase();
  if (!slug) {
    return { ok: false, error: 'Loja não identificada.' };
  }
  const { data, error } = await supabaseCustomer.rpc('cliente_minha_conta_obter', {
    p_empresa_slug: slug,
  });
  if (error) {
    return {
      ok: false,
      missingMigration: isMissingCustomerMigrationError(error),
      error: getSafeRpcErrorMessage(error, 'Não foi possível carregar sua conta agora.'),
    };
  }
  const account = normalizeAccount(data);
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
  const { data, error } = await supabaseCustomer.rpc('cliente_atualizar_perfil', {
    p_empresa_slug: slug,
    p_nome: nome.trim(),
    p_email: email?.trim() || null,
  });
  if (error) {
    return {
      ok: false,
      missingMigration: isMissingCustomerMigrationError(error),
      error: getSafeRpcErrorMessage(error, 'Não foi possível salvar seus dados.'),
    };
  }
  const account = normalizeAccount(data);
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
  const { data, error } = await supabaseCustomer.rpc('cliente_salvar_endereco', {
    p_empresa_slug: slug,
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
  if (error) {
    return {
      ok: false,
      missingMigration: isMissingCustomerMigrationError(error),
      error: getSafeRpcErrorMessage(error, 'Não foi possível salvar o endereço.'),
    };
  }
  const account = normalizeAccount(data);
  if (!account) {
    return { ok: false, error: 'Não foi possível atualizar seus endereços.' };
  }
  return { ok: true, data: account };
}

export async function setPrimaryCustomerAddress(
  empresaSlug: string,
  enderecoId: string
): Promise<CustomerApiResult<CustomerAccount>> {
  const { data, error } = await supabaseCustomer.rpc('cliente_definir_endereco_principal', {
    p_empresa_slug: empresaSlug.trim().toLowerCase(),
    p_endereco_id: enderecoId,
  });
  if (error) {
    return {
      ok: false,
      missingMigration: isMissingCustomerMigrationError(error),
      error: getSafeRpcErrorMessage(error, 'Não foi possível definir o endereço principal.'),
    };
  }
  const account = normalizeAccount(data);
  if (!account) return { ok: false, error: 'Resposta inválida ao atualizar endereços.' };
  return { ok: true, data: account };
}

export async function deleteCustomerAddress(
  empresaSlug: string,
  enderecoId: string
): Promise<CustomerApiResult<CustomerAccount>> {
  const { data, error } = await supabaseCustomer.rpc('cliente_remover_endereco', {
    p_empresa_slug: empresaSlug.trim().toLowerCase(),
    p_endereco_id: enderecoId,
  });
  if (error) {
    return {
      ok: false,
      missingMigration: isMissingCustomerMigrationError(error),
      error: getSafeRpcErrorMessage(error, 'Não foi possível remover o endereço.'),
    };
  }
  const account = normalizeAccount(data);
  if (!account) return { ok: false, error: 'Resposta inválida ao remover endereço.' };
  return { ok: true, data: account };
}

export async function saveCustomerPreferences(
  empresaSlug: string,
  prefPromocoes: boolean,
  prefAtualizacoesPedido: boolean
): Promise<CustomerApiResult<CustomerAccount>> {
  const { data, error } = await supabaseCustomer.rpc('cliente_salvar_preferencias', {
    p_empresa_slug: empresaSlug.trim().toLowerCase(),
    p_pref_promocoes: prefPromocoes,
    p_pref_atualizacoes_pedido: prefAtualizacoesPedido,
  });
  if (error) {
    return {
      ok: false,
      missingMigration: isMissingCustomerMigrationError(error),
      error: getSafeRpcErrorMessage(error, 'Não foi possível salvar suas preferências.'),
    };
  }
  const account = normalizeAccount(data);
  if (!account) return { ok: false, error: 'Resposta inválida ao salvar preferências.' };
  return { ok: true, data: account };
}

export async function fetchCustomerOrders(
  empresaSlug: string
): Promise<CustomerApiResult<CustomerOrder[]>> {
  const { data, error } = await supabaseCustomer.rpc('cliente_meus_pedidos', {
    p_empresa_slug: empresaSlug.trim().toLowerCase(),
  });
  if (error) {
    return {
      ok: false,
      missingMigration: isMissingCustomerMigrationError(error),
      error: getSafeRpcErrorMessage(error, 'Não foi possível carregar seus pedidos.'),
    };
  }
  const orders = Array.isArray(data)
    ? data.map(normalizeOrder).filter((o): o is CustomerOrder => Boolean(o))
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
