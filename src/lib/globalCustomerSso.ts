import { supabase } from './supabase';
import { normalizeBrazilianWhatsApp } from './storefrontTracking';

export const GLOBAL_CUSTOMER_SESSION_KEY = 'lojaky_cliente_sessao';
export const GLOBAL_CUSTOMER_SESSION_EVENT = 'lojaky-cliente-sessao-changed';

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
  id: string;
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

export function readGlobalCustomerSession(): GlobalCustomerSession | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(GLOBAL_CUSTOMER_SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<GlobalCustomerSession>;
    const tel = normalizeBrazilianWhatsApp(parsed?.telefone || '');
    if (!tel || tel.length < 10) return null;
    return {
      id: String(parsed.id || parsed.cliente_id || `cli-${tel}`),
      cliente_id: parsed.cliente_id || parsed.id || null,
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
      const normalized: GlobalCustomerSession = {
        ...session,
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
 * Identifica ou atualiza o perfil global único do cliente na plataforma Lojaky
 * via RPC oficial `portal_identificar_cliente_por_telefone`, salvando em
 * `localStorage.lojaky_cliente_sessao`.
 */
export async function portalIdentificarClientePorTelefone(params: {
  telefone: string;
  nome?: string | null;
  endereco_salvo?: GlobalCustomerAddress | null;
}): Promise<{
  ok: boolean;
  session?: GlobalCustomerSession;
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

      const remoteAddr: GlobalCustomerAddress | null =
        row?.endereco_salvo && typeof row.endereco_salvo === 'object'
          ? (row.endereco_salvo as GlobalCustomerAddress)
          : localFallbackAddr;

      const mergedAddr = cleanAddr
        ? { ...(remoteAddr || {}), ...cleanAddr }
        : remoteAddr;

      const session: GlobalCustomerSession = {
        id: String(row?.id || row?.cliente_id || existing?.id || `cli-${cleanPhone}`),
        cliente_id: String(row?.cliente_id || row?.id || existing?.cliente_id || `cli-${cleanPhone}`),
        telefone: normalizeBrazilianWhatsApp(row?.telefone || cleanPhone),
        nome: String(cleanNome || row?.nome || localFallbackName).trim(),
        endereco_salvo: mergedAddr || null,
        endereco_resumo: formatGlobalAddressSummary(mergedAddr),
        updated_at: new Date().toISOString(),
      };
      writeGlobalCustomerSession(session);
      return { ok: true, session };
    }

    // Se a RPC ainda não existir no ambiente ou falhar momentaneamente, mantém sessão global local
    // para não travar a identificação em 3 cliques, reportando o erro real.
    const session: GlobalCustomerSession = {
      id: existing?.telefone === cleanPhone ? existing.id : `cli-${cleanPhone}`,
      cliente_id: existing?.telefone === cleanPhone ? existing.cliente_id : null,
      telefone: cleanPhone,
      nome: localFallbackName,
      endereco_salvo: localFallbackAddr || null,
      endereco_resumo: formatGlobalAddressSummary(localFallbackAddr),
      updated_at: new Date().toISOString(),
    };
    writeGlobalCustomerSession(session);
    return {
      ok: true,
      session,
      error: error ? String(error.message || 'Erro ao sincronizar perfil global.') : undefined,
    };
  } catch (err: any) {
    const session: GlobalCustomerSession = {
      id: existing?.telefone === cleanPhone ? existing.id : `cli-${cleanPhone}`,
      cliente_id: existing?.telefone === cleanPhone ? existing.cliente_id : null,
      telefone: cleanPhone,
      nome: localFallbackName,
      endereco_salvo: localFallbackAddr || null,
      endereco_resumo: formatGlobalAddressSummary(localFallbackAddr),
      updated_at: new Date().toISOString(),
    };
    writeGlobalCustomerSession(session);
    return {
      ok: true,
      session,
      error: err?.message ? String(err.message) : undefined,
    };
  }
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
