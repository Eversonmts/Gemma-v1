import { supabase } from './supabase';
import { normalizeBrazilianWhatsApp } from './storefrontTracking';

export const GLOBAL_CUSTOMER_SESSION_KEY = 'lojaky_cliente_sessao';
export const GLOBAL_CUSTOMER_SESSION_EVENT = 'lojaky-cliente-sessao-changed';

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isValidUuid(value?: string | null): boolean {
  return UUID_REGEX.test(String(value || '').trim());
}

export function extractPhoneDigits(value?: string | null): string {
  return String(value || '').replace(/\D/g, '');
}

export function isGenericCustomerName(name?: string | null): boolean {
  const n = String(name || '')
    .trim()
    .toLowerCase();
  return !n || n === 'cliente' || n === 'cliente lojaky' || n === 'lk' || n === 'conta';
}

export function pickPreferredCustomerName(
  ...candidates: Array<string | null | undefined>
): string {
  for (const c of candidates) {
    const clean = String(c || '').trim();
    if (clean && !isGenericCustomerName(clean)) return clean;
  }
  return '';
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
  telefone_digits: string;
  nome: string;
  cidade_atual: string | null;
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
    const rawTel = parsed?.telefone_digits || parsed?.telefone || '';
    const tel = normalizeBrazilianWhatsApp(rawTel);
    const digits = extractPhoneDigits(parsed?.telefone_digits || tel);
    if (!tel || tel.length < 10) return null;
    const rawId = String(parsed.id || parsed.cliente_id || '').trim();
    const realUuid = isValidUuid(rawId) ? rawId : '';
    const addr =
      parsed.endereco_salvo && typeof parsed.endereco_salvo === 'object'
        ? parsed.endereco_salvo
        : null;
    const cidadeAtual =
      String(parsed.cidade_atual || addr?.cidade || '').trim() || null;
    const cleanNome = String(parsed.nome || '').trim();
    return {
      id: realUuid,
      cliente_id: realUuid || null,
      telefone: tel,
      telefone_digits: digits,
      nome: isGenericCustomerName(cleanNome) ? '' : cleanNome,
      cidade_atual: cidadeAtual,
      endereco_salvo: addr,
      endereco_resumo:
        parsed.endereco_resumo || formatGlobalAddressSummary(addr),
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
      const tel = normalizeBrazilianWhatsApp(
        session.telefone_digits || session.telefone
      );
      const digits = extractPhoneDigits(session.telefone_digits || tel);
      const addr =
        session.endereco_salvo && typeof session.endereco_salvo === 'object'
          ? session.endereco_salvo
          : null;
      const cidadeAtual =
        String(session.cidade_atual || addr?.cidade || '').trim() || null;
      const cleanNome = String(session.nome || '').trim();
      const normalized: GlobalCustomerSession = {
        id: realUuid,
        cliente_id: realUuid || null,
        telefone: tel,
        telefone_digits: digits,
        nome: isGenericCustomerName(cleanNome) ? '' : cleanNome,
        cidade_atual: cidadeAtual,
        endereco_salvo: addr,
        endereco_resumo:
          session.endereco_resumo || formatGlobalAddressSummary(addr),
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
 * Fallback auxiliar caso a assinatura da RPC no banco ainda tenha 3 argumentos.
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

function isRpcSignatureError(error: any): boolean {
  const code = String(error?.code || '').toUpperCase();
  const msg = String(error?.message || '').toLowerCase();
  return (
    code === 'PGRST202' ||
    code === '42883' ||
    msg.includes('could not find the function') ||
    msg.includes('p_parceiro_id')
  );
}

/**
 * Fonte única de verdade do perfil do cliente na plataforma Lojaky:
 * chama `public.portal_identificar_cliente_por_telefone({ p_telefone, p_nome, p_endereco_salvo, p_parceiro_id })`
 * e salva o retorno exato (`id`, `nome`, `telefone`, `telefone_digits`, `cidade_atual`, `endereco_salvo`)
 * em `localStorage.lojaky_cliente_sessao`.
 *
 * - No Portal geral, passe `parceiro_id: null`.
 * - Dentro de uma loja parceira, passe o UUID real daquele parceiro em `parceiro_id`.
 * - Por padrão (`preferRemoteName: true`), o nome retornado por `parceiro_portal.clientes`
 *   sempre prevalece sobre nomes antigos/genéricos em cache local.
 */
export async function portalIdentificarClientePorTelefone(params: {
  telefone: string;
  nome?: string | null;
  endereco_salvo?: GlobalCustomerAddress | null;
  /** UUID real do parceiro quando dentro de uma loja parceira; null no Portal geral */
  parceiro_id?: string | null;
  /** Defina `false` somente quando o usuário digitou/editou explicitamente um novo nome */
  preferRemoteName?: boolean;
}): Promise<{
  ok: boolean;
  session?: GlobalCustomerSession;
  hasRealUuid?: boolean;
  error?: string;
}> {
  const cleanPhone = normalizeBrazilianWhatsApp(params.telefone);
  const phoneDigits = extractPhoneDigits(cleanPhone);
  if (cleanPhone.length < 10) {
    return { ok: false, error: 'Informe um WhatsApp válido com DDD.' };
  }

  const rawNome = String(params.nome || '').trim();
  const sentNome = isGenericCustomerName(rawNome) ? null : rawNome;
  const cleanAddr =
    params.endereco_salvo && typeof params.endereco_salvo === 'object'
      ? params.endereco_salvo
      : null;
  const validParceiroUuid =
    params.parceiro_id && isValidUuid(params.parceiro_id)
      ? String(params.parceiro_id).trim()
      : null;

  const existing = readGlobalCustomerSession();
  const samePhone =
    existing &&
    extractPhoneDigits(existing.telefone_digits || existing.telefone) === phoneDigits;
  const localFallbackAddr =
    cleanAddr || (samePhone ? existing.endereco_salvo : null);
  const localFallbackName = pickPreferredCustomerName(
    params.preferRemoteName === false ? sentNome : null,
    samePhone ? existing.nome : null,
    sentNome
  );

  try {
    let usedFallback3Args = false;
    let { data, error } = await supabase.rpc(
      'portal_identificar_cliente_por_telefone',
      {
        p_telefone: cleanPhone,
        p_nome: sentNome,
        p_endereco_salvo: cleanAddr,
        p_parceiro_id: validParceiroUuid,
      }
    );

    if (error && isRpcSignatureError(error)) {
      usedFallback3Args = true;
      const retry = await supabase.rpc(
        'portal_identificar_cliente_por_telefone',
        {
          p_telefone: cleanPhone,
          p_nome: sentNome,
          p_endereco_salvo: cleanAddr,
        }
      );
      data = retry.data;
      error = retry.error;
    }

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

      const resolvedPhone = normalizeBrazilianWhatsApp(
        row?.telefone_digits || row?.telefone || cleanPhone
      );
      const resolvedDigits = extractPhoneDigits(
        row?.telefone_digits || resolvedPhone
      );
      const resolvedCity =
        String(
          row?.cidade_atual ||
            mergedAddr?.cidade ||
            (samePhone ? existing.cidade_atual : '') ||
            ''
        ).trim() || null;

      // Nome oficial vindo do banco (`parceiro_portal.clientes`) sempre unifica todas as lojas
      const resolvedName =
        params.preferRemoteName === false
          ? pickPreferredCustomerName(sentNome, row?.nome, localFallbackName)
          : pickPreferredCustomerName(row?.nome, sentNome, localFallbackName);

      const session: GlobalCustomerSession = {
        id: validUuid,
        cliente_id: validUuid || null,
        telefone: resolvedPhone,
        telefone_digits: resolvedDigits,
        nome: resolvedName,
        cidade_atual: resolvedCity,
        endereco_salvo: mergedAddr || null,
        endereco_resumo: formatGlobalAddressSummary(mergedAddr),
        updated_at: new Date().toISOString(),
      };
      writeGlobalCustomerSession(session);

      if (usedFallback3Args && validUuid && validParceiroUuid) {
        void ensureClienteParceiroLink(validUuid, validParceiroUuid);
      }

      return { ok: true, session, hasRealUuid: Boolean(validUuid) };
    }

    const existingUuid =
      samePhone && isValidUuid(existing.id) ? existing.id : '';
    const session: GlobalCustomerSession = {
      id: existingUuid,
      cliente_id: existingUuid || null,
      telefone: cleanPhone,
      telefone_digits: phoneDigits,
      nome: localFallbackName,
      cidade_atual:
        String(
          localFallbackAddr?.cidade || (samePhone ? existing.cidade_atual : '') || ''
        ).trim() || null,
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
      samePhone && isValidUuid(existing.id) ? existing.id : '';
    const session: GlobalCustomerSession = {
      id: existingUuid,
      cliente_id: existingUuid || null,
      telefone: cleanPhone,
      telefone_digits: phoneDigits,
      nome: localFallbackName,
      cidade_atual:
        String(
          localFallbackAddr?.cidade || (samePhone ? existing.cidade_atual : '') || ''
        ).trim() || null,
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
  parceiro_id?: string | null;
  forceRefresh?: boolean;
}): Promise<{ ok: boolean; clienteId?: string; error?: string }> {
  const current = readGlobalCustomerSession();
  if (!params.forceRefresh && current && isValidUuid(current.id)) {
    return { ok: true, clienteId: current.id };
  }

  const phone = normalizeBrazilianWhatsApp(
    params.telefone || current?.telefone_digits || current?.telefone || ''
  );
  if (phone.length < 10) {
    return {
      ok: false,
      error: 'Telefone não encontrado para identificar sua conta no Portal.',
    };
  }

  const res = await portalIdentificarClientePorTelefone({
    telefone: phone,
    nome: params.nome || null,
    endereco_salvo: params.endereco_salvo || current?.endereco_salvo || null,
    parceiro_id: params.parceiro_id ?? null,
    preferRemoteName: true,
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
