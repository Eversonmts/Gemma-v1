import { supabase } from './supabase';
import { normalizeBrazilianWhatsApp } from './storefrontTracking';

export const GLOBAL_CUSTOMER_SESSION_KEY = 'lojaky_cliente_sessao';
export const GLOBAL_CUSTOMER_SESSION_EVENT = 'lojaky-cliente-sessao-changed';

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isValidUuid(value?: string | null): boolean {
  return UUID_REGEX.test(String(value || '').trim());
}

export interface GlobalCustomerAddress {
  cep?: string;
  rua?: string;
  endereco?: string;
  numero?: string;
  sem_numero?: boolean;
  complemento?: string;
  bairro?: string;
  cidade?: string;
  estado?: string;
  referencia?: string;
  ponto_referencia?: string;
  observacoes?: string;
}

export interface GlobalCustomerSession {
  /** UUID real de `parceiro_portal.clientes.id` retornado pela RPC oficial */
  id: string;
  /** Alias para `id` (sempre UUID real de `parceiro_portal.clientes` quando disponível) */
  cliente_id?: string | null;
  telefone: string;
  nome: string;
  endereco_salvo: GlobalCustomerAddress | null;
  endereco_resumo?: string | null;
  updated_at: string;
}

export function formatGlobalAddressSummary(
  addr?: GlobalCustomerAddress | null
): string | null {
  if (!addr) return null;
  const street = String(addr.rua || addr.endereco || '').trim();
  const num = addr.sem_numero
    ? 'S/N'
    : String(addr.numero || '').trim();
  const neighborhood = String(addr.bairro || '').trim();
  const city = String(addr.cidade || '').trim();
  const first = [street, num].filter(Boolean).join(', ');
  const second = [neighborhood, city].filter(Boolean).join(', ');
  const full = [first, second].filter(Boolean).join(' · ');
  return full || null;
}

export function getRealPortalClienteUuid(
  session?: GlobalCustomerSession | null
): string | null {
  const s = session ?? readGlobalCustomerSession();
  if (!s) return null;
  if (isValidUuid(s.id)) return s.id;
  if (isValidUuid(s.cliente_id)) return s.cliente_id!;
  return null;
}

export function readGlobalCustomerSession(): GlobalCustomerSession | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(GLOBAL_CUSTOMER_SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<GlobalCustomerSession>;
    const tel = normalizeBrazilianWhatsApp(parsed?.telefone || '');
    if (!tel || tel.length < 10) return null;
    const rawId = String(parsed.id || parsed.cliente_id || '').trim();
    const realUuid = isValidUuid(rawId) ? rawId : '';
    return {
      id: realUuid,
      cliente_id: realUuid || null,
      telefone: tel,
      nome: String(parsed.nome || 'Cliente Lojaky').trim(),
      endereco_salvo:
        parsed.endereco_salvo && typeof parsed.endereco_salvo === 'object'
          ? parsed.endereco_salvo
          : null,
      endereco_resumo:
        parsed.endereco_resumo ||
        formatGlobalAddressSummary(parsed.endereco_salvo || null),
      updated_at: String(parsed.updated_at || new Date().toISOString()),
    };
  } catch {
    return null;
  }
}

export function writeGlobalCustomerSession(
  session: GlobalCustomerSession | null
): void {
  if (typeof window === 'undefined') return;
  try {
    if (!session) {
      window.localStorage.removeItem(GLOBAL_CUSTOMER_SESSION_KEY);
    } else {
      const rawId = String(session.id || session.cliente_id || '').trim();
      const realUuid = isValidUuid(rawId) ? rawId : '';
      const normalized: GlobalCustomerSession = {
        ...session,
        id: realUuid,
        cliente_id: realUuid || null,
        telefone: normalizeBrazilianWhatsApp(session.telefone),
        nome: String(session.nome || 'Cliente Lojaky').trim(),
        endereco_resumo:
          session.endereco_resumo ||
          formatGlobalAddressSummary(session.endereco_salvo),
        updated_at: new Date().toISOString(),
      };
      window.localStorage.setItem(
        GLOBAL_CUSTOMER_SESSION_KEY,
        JSON.stringify(normalized)
      );
    }
  } catch {
    // ignore storage quota errors
  }
  try {
    window.dispatchEvent(
      new CustomEvent(GLOBAL_CUSTOMER_SESSION_EVENT, {
        detail: { session },
      })
    );
  } catch {
    // ignore
  }
}

export function clearGlobalCustomerSession(): void {
  writeGlobalCustomerSession(null);
}

export function subscribeGlobalCustomerSession(
  listener: (session: GlobalCustomerSession | null) => void
): () => void {
  if (typeof window === 'undefined') return () => {};
  const onEvent = () => listener(readGlobalCustomerSession());
  const onStorage = (e: StorageEvent) => {
    if (e.key === GLOBAL_CUSTOMER_SESSION_KEY) {
      listener(readGlobalCustomerSession());
    }
  };
  window.addEventListener(GLOBAL_CUSTOMER_SESSION_EVENT, onEvent);
  window.addEventListener('storage', onStorage);
  return () => {
    window.removeEventListener(GLOBAL_CUSTOMER_SESSION_EVENT, onEvent);
    window.removeEventListener('storage', onStorage);
  };
}

/**
 * Garante vínculo do cliente em `cliente_parceiros` para a loja onde ele entrou ou comprou,
 * sem afetar o login global em outras lojas.
 */
async function ensureClienteParceiroLink(
  clienteUuid: string,
  parceiroId?: string | null
): Promise<void> {
  const pId = String(parceiroId || '').trim();
  if (!isValidUuid(clienteUuid) || !isValidUuid(pId)) return;
  try {
    await supabase.rpc('portal_toggle_parceiro_cliente', {
      p_cliente_id: clienteUuid,
      p_parceiro_id: pId,
      p_visivel: true,
    });
  } catch {
    // vínculo auxiliar; não bloqueia o fluxo do cliente
  }
}

/**
 * Identifica ou atualiza o perfil global único do cliente na plataforma Lojaky
 * via RPC oficial `public.portal_identificar_cliente_por_telefone`, salvando
 * em `localStorage.lojaky_cliente_sessao` EXCLUSIVAMENTE o UUID real retornado
 * de `parceiro_portal.clientes` (nunca IDs de `auth.users` ou `public.clientes`).
 */
export async function portalIdentificarClientePorTelefone(params: {
  telefone: string;
  nome?: string | null;
  endereco_salvo?: GlobalCustomerAddress | null;
  /** Quando informado, cria/atualiza vínculo em `cliente_parceiros` para esta loja */
  parceiro_id?: string | null;
}): Promise<{
  ok: boolean;
  session?: GlobalCustomerSession;
  hasRealUuid?: boolean;
  error?: string;
}> {
  const cleanPhone = normalizeBrazilianWhatsApp(params.telefone);
  if (cleanPhone.length < 10) {
    return { ok: false, error: 'Informe um WhatsApp válido com DDD.' };
  }

  const cleanNome = String(params.nome || '').trim();
  const cleanAddr =
    params.endereco_salvo && typeof params.endereco_salvo === 'object'
      ? params.endereco_salvo
      : null;

  const existing = readGlobalCustomerSession();
  const localFallbackAddr =
    cleanAddr || (existing?.telefone === cleanPhone ? existing.endereco_salvo : null);
  const localFallbackName =
    cleanNome || (existing?.telefone === cleanPhone ? existing.nome : '') || 'Cliente Lojaky';

  try {
    const { data, error } = await supabase.rpc(
      'portal_identificar_cliente_por_telefone',
      {
        p_telefone: cleanPhone,
        p_nome: cleanNome || null,
        p_endereco_salvo: cleanAddr || null,
      }
    );

    if (!error && data) {
      const row = Array.isArray(data)
        ? data[0]
        : data && typeof data === 'object' && 'cliente' in data
          ? (data as any).cliente
          : data;

      const returnedId = String(row?.id || row?.cliente_id || '').trim();
      const validUuid = isValidUuid(returnedId) ? returnedId : '';

      const remoteAddr: GlobalCustomerAddress | null =
        row?.endereco_salvo && typeof row.endereco_salvo === 'object'
          ? (row.endereco_salvo as GlobalCustomerAddress)
          : localFallbackAddr;

      const mergedAddr = cleanAddr
        ? { ...(remoteAddr || {}), ...cleanAddr }
        : remoteAddr;

      const session: GlobalCustomerSession = {
        id: validUuid,
        cliente_id: validUuid || null,
        telefone: normalizeBrazilianWhatsApp(row?.telefone || cleanPhone),
        nome: String(cleanNome || row?.nome || localFallbackName).trim(),
        endereco_salvo: mergedAddr || null,
        endereco_resumo: formatGlobalAddressSummary(mergedAddr),
        updated_at: new Date().toISOString(),
      };
      writeGlobalCustomerSession(session);

      if (validUuid && params.parceiro_id) {
        void ensureClienteParceiroLink(validUuid, params.parceiro_id);
      }

      return { ok: true, session, hasRealUuid: Boolean(validUuid) };
    }

    const existingUuid =
      existing?.telefone === cleanPhone && isValidUuid(existing.id)
        ? existing.id
        : '';
    const session: GlobalCustomerSession = {
      id: existingUuid,
      cliente_id: existingUuid || null,
      telefone: cleanPhone,
      nome: localFallbackName,
      endereco_salvo: localFallbackAddr || null,
      endereco_resumo: formatGlobalAddressSummary(localFallbackAddr),
      updated_at: new Date().toISOString(),
    };
    writeGlobalCustomerSession(session);
    return {
      ok: Boolean(existingUuid),
      session,
      hasRealUuid: Boolean(existingUuid),
      error: error
        ? String(error.message || 'Erro ao sincronizar perfil global.')
        : 'Não foi possível obter o identificador real do cliente.',
    };
  } catch (err: any) {
    const existingUuid =
      existing?.telefone === cleanPhone && isValidUuid(existing.id)
        ? existing.id
        : '';
    const session: GlobalCustomerSession = {
      id: existingUuid,
      cliente_id: existingUuid || null,
      telefone: cleanPhone,
      nome: localFallbackName,
      endereco_salvo: localFallbackAddr || null,
      endereco_resumo: formatGlobalAddressSummary(localFallbackAddr),
      updated_at: new Date().toISOString(),
    };
    writeGlobalCustomerSession(session);
    return {
      ok: Boolean(existingUuid),
      session,
      hasRealUuid: Boolean(existingUuid),
      error: err?.message ? String(err.message) : undefined,
    };
  }
}

/**
 * Resolve sempre o UUID real de `parceiro_portal.clientes` antes de operações com FK
 * (como `portal_toggle_parceiro_cliente`), evitando erro `cliente_parceiros_cliente_id_fkey`.
 */
export async function ensurePortalClienteUuid(params: {
  telefone?: string | null;
  nome?: string | null;
  endereco_salvo?: GlobalCustomerAddress | null;
  forceRefresh?: boolean;
}): Promise<{ ok: boolean; clienteId?: string; error?: string }> {
  const current = readGlobalCustomerSession();
  if (!params.forceRefresh && current && isValidUuid(current.id)) {
    return { ok: true, clienteId: current.id };
  }

  const phone = normalizeBrazilianWhatsApp(
    params.telefone || current?.telefone || ''
  );
  if (phone.length < 10) {
    return {
      ok: false,
      error: 'Telefone não encontrado para identificar sua conta no Portal.',
    };
  }

  const res = await portalIdentificarClientePorTelefone({
    telefone: phone,
    nome: params.nome || current?.nome || null,
    endereco_salvo: params.endereco_salvo || current?.endereco_salvo || null,
  });
  const uuid = res.session?.id || '';
  if (isValidUuid(uuid)) {
    return { ok: true, clienteId: uuid };
  }
  return {
    ok: false,
    error:
      res.error ||
      'Não foi possível validar sua conta no parceiro_portal. Faça login novamente com seu telefone.',
  };
}

export function getCustomerInitials(name?: string | null): string {
  const parts = String(name || '')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0) return 'LK';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0] || ''}${parts[parts.length - 1][0] || ''}`.toUpperCase();
}
