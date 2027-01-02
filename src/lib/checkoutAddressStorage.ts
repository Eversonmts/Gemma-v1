import { saveCustomerAddress, CustomerAccount } from './customerAccountApi';
import { normalizeBrazilianWhatsApp, parseConcatenatedAddress } from './storefrontTracking';

export interface CheckoutSavedAddress {
  nome: string;
  telefone: string;
  cidade: string;
  rua: string;
  numero: string;
  complemento: string;
  bairro: string;
  referencia: string;
  sem_numero: boolean;
  atualizado_em: string;
  cep?: string;
  estado?: string;
  observacoes?: string;
}

const KEY_PREFIX = 'checkout_endereco:';
const LAST_PHONE_PREFIX = 'checkout_ultimo_tel:';

export function normalizeCheckoutPhoneDigits(raw?: string | null): string {
  const onlyDigits = String(raw || '').replace(/\D/g, '');
  if (!onlyDigits) return '';
  if (onlyDigits.startsWith('55') && (onlyDigits.length === 12 || onlyDigits.length === 13)) {
    return onlyDigits.slice(2);
  }
  const normalized = normalizeBrazilianWhatsApp(raw || '').replace(/\D/g, '');
  if (normalized.startsWith('55') && (normalized.length === 12 || normalized.length === 13)) {
    return normalized.slice(2);
  }
  return normalized || onlyDigits;
}

export function isValidCheckoutPhoneDigits(raw?: string | null): boolean {
  const digits = normalizeCheckoutPhoneDigits(raw);
  return digits.length === 10 || digits.length === 11;
}

/**
 * Gera a chave determinística isolada por `empresa_id` (nunca compartilha entre lojas).
 * - checkout_endereco:{empresa_id}:{telefone_normalizado}
 * - checkout_endereco:{empresa_id}:user:{user_id}
 */
export function buildCheckoutAddressStorageKey(opts: {
  empresaId?: string | null;
  telefone?: string | null;
  userId?: string | null;
}): string | null {
  const empresaId = String(opts.empresaId || '').trim();
  if (!empresaId) return null;

  const phoneDigits = normalizeCheckoutPhoneDigits(opts.telefone);
  if (phoneDigits.length >= 10) {
    return `${KEY_PREFIX}${empresaId}:${phoneDigits}`;
  }

  const userId = String(opts.userId || '').trim();
  if (userId) {
    return `${KEY_PREFIX}${empresaId}:user:${userId}`;
  }

  return null;
}

function buildLastPhoneKey(empresaId: string): string {
  return `${LAST_PHONE_PREFIX}${empresaId}`;
}

export function isAddressComplete(addr?: Partial<CheckoutSavedAddress> | null): boolean {
  if (!addr) return false;
  const hasName = Boolean(String(addr.nome || '').trim());
  const hasPhone = isValidCheckoutPhoneDigits(addr.telefone);
  const hasCity = Boolean(String(addr.cidade || '').trim());
  const hasStreet = Boolean(String(addr.rua || '').trim());
  const hasNumber = Boolean(addr.sem_numero) || Boolean(String(addr.numero || '').trim());
  const hasNeighborhood = Boolean(String(addr.bairro || '').trim());
  return hasName && hasPhone && hasCity && hasStreet && hasNumber && hasNeighborhood;
}

function sanitizeAddressPayload(
  raw: Partial<CheckoutSavedAddress> & { atualizado_em?: string }
): CheckoutSavedAddress {
  const semNumero = Boolean(raw.sem_numero);
  const normalizedPhone = normalizeCheckoutPhoneDigits(raw.telefone);
  return {
    nome: String(raw.nome || '').trim(),
    telefone: normalizedPhone,
    cidade: String(raw.cidade || '').trim(),
    rua: String(raw.rua || '').trim(),
    numero: semNumero ? '' : String(raw.numero || '').trim(),
    complemento: String(raw.complemento || '').trim(),
    bairro: String(raw.bairro || '').trim(),
    referencia: String(raw.referencia || '').trim(),
    sem_numero: semNumero,
    atualizado_em: raw.atualizado_em || new Date().toISOString(),
    ...(raw.cep ? { cep: String(raw.cep).trim() } : {}),
    ...(raw.estado ? { estado: String(raw.estado).trim().toUpperCase().slice(0, 2) } : {}),
    ...(raw.observacoes ? { observacoes: String(raw.observacoes).trim() } : {}),
  };
}

export function saveCheckoutAddressLocal(opts: {
  empresaId?: string | null;
  userId?: string | null;
  address: Omit<CheckoutSavedAddress, 'atualizado_em'> & { atualizado_em?: string };
}): CheckoutSavedAddress | null {
  if (typeof window === 'undefined') return null;
  const empresaId = String(opts.empresaId || '').trim();
  if (!empresaId) return null;

  const payload = sanitizeAddressPayload(opts.address);
  const key = buildCheckoutAddressStorageKey({
    empresaId,
    telefone: payload.telefone,
    userId: opts.userId,
  });
  if (!key) return null;

  try {
    window.localStorage.setItem(key, JSON.stringify(payload));
    if (isValidCheckoutPhoneDigits(payload.telefone)) {
      window.localStorage.setItem(buildLastPhoneKey(empresaId), payload.telefone);
    }
    // Se também houver userId autenticado, mantém espelho por user para o caso de abrir antes do telefone
    if (opts.userId) {
      const userKey = `${KEY_PREFIX}${empresaId}:user:${String(opts.userId).trim()}`;
      if (userKey !== key) {
        window.localStorage.setItem(userKey, JSON.stringify(payload));
      }
    }
    return payload;
  } catch {
    return null;
  }
}

export function formatCompactAddressSummary(
  addr: Partial<CheckoutSavedAddress> | null | undefined
): string {
  if (!addr) return '';
  const rua = String(addr.rua || '').trim();
  const numero = addr.sem_numero ? 'S/N' : String(addr.numero || '').trim();
  const bairro = String(addr.bairro || '').trim();
  const cidade = String(addr.cidade || '').trim();
  const streetPart = [rua, numero].filter(Boolean).join(', ');
  const placePart = [bairro, cidade].filter(Boolean).join(', ');
  return [streetPart, placePart].filter(Boolean).join(' · ');
}

export function readCheckoutAddressLocal(opts: {
  empresaId?: string | null;
  telefone?: string | null;
  userId?: string | null;
  strictByPhone?: boolean;
}): CheckoutSavedAddress | null {
  if (typeof window === 'undefined') return null;
  const empresaId = String(opts.empresaId || '').trim();
  if (!empresaId) return null;

  const phoneDigits = normalizeCheckoutPhoneDigits(opts.telefone);
  if (opts.strictByPhone) {
    if (phoneDigits.length < 10) return null;
    try {
      const strictKey = `${KEY_PREFIX}${empresaId}:${phoneDigits}`;
      const raw = window.localStorage.getItem(strictKey);
      if (!raw) return null;
      const parsed = JSON.parse(raw) as Partial<CheckoutSavedAddress>;
      if (parsed && typeof parsed === 'object') {
        const sanitized = sanitizeAddressPayload(parsed);
        if (normalizeCheckoutPhoneDigits(sanitized.telefone) === phoneDigits) {
          return sanitized;
        }
      }
    } catch {
      return null;
    }
    return null;
  }

  const candidates: string[] = [];
  const primaryKey = buildCheckoutAddressStorageKey({
    empresaId,
    telefone: opts.telefone,
    userId: opts.userId,
  });
  if (primaryKey) candidates.push(primaryKey);

  if (opts.userId) {
    const userKey = `${KEY_PREFIX}${empresaId}:user:${String(opts.userId).trim()}`;
    if (!candidates.includes(userKey)) candidates.push(userKey);
  }

  try {
    const lastPhone = window.localStorage.getItem(buildLastPhoneKey(empresaId));
    const normalizedLastPhone = normalizeCheckoutPhoneDigits(lastPhone);
    if (normalizedLastPhone.length >= 10) {
      const lastKey = `${KEY_PREFIX}${empresaId}:${normalizedLastPhone}`;
      if (!candidates.includes(lastKey)) candidates.push(lastKey);
    }

    for (const key of candidates) {
      const raw = window.localStorage.getItem(key);
      if (!raw) continue;
      const parsed = JSON.parse(raw) as Partial<CheckoutSavedAddress>;
      if (parsed && typeof parsed === 'object') {
        return sanitizeAddressPayload(parsed);
      }
    }
  } catch {
    return null;
  }
  return null;
}

export function mapAccountToCheckoutAddress(
  account?: CustomerAccount | null
): CheckoutSavedAddress | null {
  if (!account) return null;
  const addresses = Array.isArray(account.enderecos) ? account.enderecos : [];
  const primary = addresses.find((a) => a.principal) ?? addresses[0] ?? null;
  if (!primary) return null;

  const parsed = parseConcatenatedAddress({
    endereco: primary.endereco,
    numero: primary.numero,
    bairro: primary.bairro,
    cidade: primary.cidade,
    estado: primary.estado,
  });
  const rawNum = String(parsed.numero || primary.numero || '').trim();
  const isSemNumero = /^s\/?n\.?$/i.test(rawNum) || /^sem\s*n[uú]mero$/i.test(rawNum);

  return sanitizeAddressPayload({
    nome: account.nome || '',
    telefone: account.telefone || '',
    cidade: parsed.cidade || primary.cidade || '',
    rua: parsed.endereco || primary.endereco || '',
    numero: isSemNumero ? '' : rawNum,
    complemento: primary.complemento || '',
    bairro: parsed.bairro || primary.bairro || '',
    referencia: primary.ponto_referencia || '',
    sem_numero: isSemNumero,
    cep: primary.cep || undefined,
    estado: parsed.estado || primary.estado || undefined,
    observacoes: primary.observacoes || undefined,
    atualizado_em: primary.updated_at || new Date().toISOString(),
  });
}

/**
 * Prioridade estrita de carregamento (P2):
 * 1) Perfil autenticado da empresa atual
 * 2) localStorage chaveado por `empresa_id`
 */
export function resolvePreferredSavedCheckoutAddress(opts: {
  empresaId?: string | null;
  account?: CustomerAccount | null;
  telefone?: string | null;
}): CheckoutSavedAddress | null {
  const fromProfile = mapAccountToCheckoutAddress(opts.account);
  if (fromProfile && isAddressComplete(fromProfile)) {
    return fromProfile;
  }

  const fromLocal = readCheckoutAddressLocal({
    empresaId: opts.empresaId,
    telefone: opts.telefone || opts.account?.telefone,
    userId: opts.account?.cliente_id || opts.account?.id,
  });
  if (fromLocal && isAddressComplete(fromLocal)) {
    return fromLocal;
  }

  return fromProfile || fromLocal || null;
}

/**
 * Salva o endereço no localStorage (chave isolada por `empresa_id`) e,
 * se o cliente estiver autenticado nessa loja, sincroniza também no perfil Supabase.
 */
export async function persistCheckoutAddress(opts: {
  empresaId?: string | null;
  empresaSlug?: string | null;
  account?: CustomerAccount | null;
  address: Omit<CheckoutSavedAddress, 'atualizado_em'>;
  saveToProfile?: boolean;
}): Promise<{ saved: CheckoutSavedAddress | null; updatedAccount?: CustomerAccount | null }> {
  const empresaId = String(opts.empresaId || '').trim();
  const saved = saveCheckoutAddressLocal({
    empresaId,
    userId: opts.account?.cliente_id || opts.account?.id,
    address: opts.address,
  });

  if (!saved || !opts.saveToProfile || !opts.account || !opts.empresaSlug || !empresaId) {
    return { saved, updatedAccount: null };
  }

  // Sincroniza no perfil autenticado via RPC oficial isolada por empresa
  try {
    const primaryAddr =
      (opts.account.enderecos || []).find((a) => a.principal) ??
      (opts.account.enderecos || [])[0] ??
      null;
    const res = await saveCustomerAddress(opts.empresaSlug, {
      id: primaryAddr?.id,
      apelido: primaryAddr?.apelido || 'Endereço principal',
      cep: saved.cep || null,
      endereco: saved.rua,
      numero: saved.sem_numero ? 'S/N' : saved.numero,
      complemento: saved.complemento || null,
      bairro: saved.bairro,
      cidade: saved.cidade,
      estado: saved.estado || null,
      ponto_referencia: saved.referencia || null,
      observacoes: saved.observacoes || null,
      principal: true,
    });
    if (res.ok && res.data) {
      return { saved, updatedAccount: res.data };
    }
  } catch {
    // Falha silenciosa de sync secundário; o endereço permanece salvo localmente para esta empresa
  }
  return { saved, updatedAccount: null };
}
