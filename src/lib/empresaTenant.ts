const ACTIVE_EMPRESA_SLUG_KEY = 'gema_active_empresa_slug';
export const DEFAULT_EMPRESA_SLUG = 'sabor-caipira';

const RESERVED_SUBDOMAINS = new Set([
  'www',
  'app',
  'admin',
  'api',
  'mail',
  'ftp',
  'staging',
  'dev',
]);

let currentEmpresaId: string | null = null;

function sanitizeSlug(raw?: string | null): string {
  return String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-]/g, '')
    .replace(/^-+|-+$/g, '');
}

/**
 * Resolve o slug da empresa diretamente da URL atual (?empresa=slug ou subdomínio próprio).
 * Retorna null quando não houver tenant explícito na URL.
 */
export function resolveUrlEmpresaSlug(): string | null {
  if (typeof window === 'undefined') return null;

  try {
    const params = new URLSearchParams(window.location.search || '');
    const explicit = sanitizeSlug(
      params.get('empresa') || params.get('tenant') || params.get('store')
    );
    if (explicit) return explicit;

    const host = (window.location.hostname || '').toLowerCase().trim();
    if (
      !host ||
      host === 'localhost' ||
      host === '127.0.0.1' ||
      /^\d+\.\d+\.\d+\.\d+$/.test(host) ||
      host.endsWith('.run.app') ||
      host.endsWith('.vercel.app') ||
      host.endsWith('.googleusercontent.com') ||
      host.endsWith('.pages.dev') ||
      host.endsWith('.netlify.app')
    ) {
      return null;
    }

    // Subdomínio de plataforma SaaS: <slug>.lojaqui.com.br
    if (host.endsWith('.lojaqui.com.br')) {
      const sub = sanitizeSlug(host.slice(0, -'.lojaqui.com.br'.length).split('.')[0]);
      if (sub && !RESERVED_SUBDOMAINS.has(sub)) return sub;
    }
  } catch {
    return null;
  }

  return null;
}

let currentEmpresaSlug: string = (() => {
  if (typeof window === 'undefined') return DEFAULT_EMPRESA_SLUG;
  const fromUrl = resolveUrlEmpresaSlug();
  if (fromUrl) return fromUrl;
  try {
    const stored = sanitizeSlug(window.localStorage.getItem(ACTIVE_EMPRESA_SLUG_KEY));
    return stored || DEFAULT_EMPRESA_SLUG;
  } catch {
    return DEFAULT_EMPRESA_SLUG;
  }
})();

export function setActiveEmpresaTenant(id: string | null, slug?: string | null) {
  currentEmpresaId = id ? String(id).trim() || null : null;
  if (slug) {
    const clean = sanitizeSlug(slug);
    if (clean) {
      currentEmpresaSlug = clean;
      if (typeof window !== 'undefined') {
        try {
          window.localStorage.setItem(ACTIVE_EMPRESA_SLUG_KEY, clean);
        } catch {
          // ignora erro de storage
        }
      }
    }
  }
}

export function resetEmpresaTenantState() {
  currentEmpresaId = null;
  currentEmpresaSlug = resolveUrlEmpresaSlug() || DEFAULT_EMPRESA_SLUG;
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.removeItem(ACTIVE_EMPRESA_SLUG_KEY);
    } catch {
      // ignora erro de storage
    }
  }
}

export function getActiveEmpresaId(): string | null {
  return currentEmpresaId;
}

export function getActiveEmpresaSlug(): string {
  return resolveUrlEmpresaSlug() || currentEmpresaSlug || DEFAULT_EMPRESA_SLUG;
}

/**
 * Chave de escopo para isolar caches locais (localStorage) por tenant.
 */
export function getEmpresaCacheScope(explicit?: string | null): string {
  const cleanExplicit = String(explicit || '').trim();
  if (cleanExplicit) return cleanExplicit;
  if (currentEmpresaId) return currentEmpresaId;
  return getActiveEmpresaSlug();
}
