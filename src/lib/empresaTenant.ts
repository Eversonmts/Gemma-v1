const ACTIVE_EMPRESA_SLUG_KEY = 'gema_active_empresa_slug';
export const DEFAULT_EMPRESA_SLUG = '';

export const SAAS_BASE_DOMAIN = 'lojaky.com.br';

const RESERVED_SUBDOMAINS = new Set([
  'www',
  'app',
  'admin',
  'api',
  'mail',
  'ftp',
  'staging',
  'dev',
  'portal',
]);

export function isPortalRoute(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const host = (window.location.hostname || '').toLowerCase().trim().replace(/\.+$/, '');
    if (host === `portal.${SAAS_BASE_DOMAIN}`) return true;
    const p = (window.location.pathname || '').replace(/\/+$/, '').toLowerCase();
    return p === '/portal' || p.startsWith('/portal/');
  } catch {
    return false;
  }
}

export function isTenantPublicRoute(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    if (isPortalRoute()) return false;
    const p = (window.location.pathname || '').replace(/\/+$/, '').toLowerCase();
    if (
      p === '/loja' ||
      p.startsWith('/loja/') ||
      p === '/lojavirtual' ||
      p.startsWith('/lojavirtual/') ||
      p === '/pedido' ||
      p.startsWith('/pedido/')
    ) {
      return true;
    }
    return Boolean(resolveUrlEmpresaHostname());
  } catch {
    return false;
  }
}

let currentEmpresaId: string | null = null;

function sanitizeSlug(raw?: string | null): string {
  return String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-]/g, '')
    .replace(/^-+|-+$/g, '');
}

function isIgnoredPlatformHost(host: string): boolean {
  return (
    !host ||
    host === 'localhost' ||
    host === '127.0.0.1' ||
    host === SAAS_BASE_DOMAIN ||
    host === `www.${SAAS_BASE_DOMAIN}` ||
    /^\d+\.\d+\.\d+\.\d+$/.test(host) ||
    host.endsWith('.run.app') ||
    host.endsWith('.vercel.app') ||
    host.endsWith('.googleusercontent.com') ||
    host.endsWith('.pages.dev') ||
    host.endsWith('.netlify.app')
  );
}

/**
 * Retorna o hostname atual quando for um subdomínio (*.lojaky.com.br) ou domínio customizado válido.
 * Ignora www, lojaky.com.br raiz, localhost, IPs e hosts de preview.
 */
export function resolveUrlEmpresaHostname(): string | null {
  if (typeof window === 'undefined') return null;

  try {
    const host = (window.location.hostname || '')
      .toLowerCase()
      .trim()
      .replace(/\.+$/, '');
    if (isIgnoredPlatformHost(host)) return null;
    if (!/^[a-z0-9.-]+$/.test(host)) return null;

    if (host.endsWith(`.${SAAS_BASE_DOMAIN}`)) {
      const sub = sanitizeSlug(
        host.slice(0, -`.${SAAS_BASE_DOMAIN}`.length).split('.')[0]
      );
      if (!sub || RESERVED_SUBDOMAINS.has(sub)) return null;
    }

    return host;
  } catch {
    return null;
  }
}

/**
 * Extrai o slug da loja a partir do caminho /loja/<slug>, /lojavirtual/<slug> ou /pedido/<slug>.
 */
export function resolveStorefrontPathSlug(pathname?: string | null): string | null {
  try {
    const rawPath =
      pathname !== undefined && pathname !== null
        ? pathname
        : typeof window !== 'undefined'
          ? window.location.pathname || ''
          : '';
    const match = /^\/(?:loja|lojavirtual|pedido)\/([^/?#]+)/i.exec(rawPath.trim());
    if (!match?.[1]) return null;
    const slug = sanitizeSlug(decodeURIComponent(match[1]));
    return slug || null;
  } catch {
    return null;
  }
}

/**
 * Resolve o slug da empresa diretamente da URL atual:
 * 1) /lojavirtual/<slug>
 * 2) ?empresa= / ?tenant= / ?store=
 * 3) Subdomínio <slug>.lojaky.com.br (ignorando www e lojaky.com.br)
 * 4) Fallback ?loja=<slug> (ignorando o valor genérico "loja")
 */
export function resolveUrlEmpresaSlug(): string | null {
  if (typeof window === 'undefined') return null;

  try {
    const fromPath = resolveStorefrontPathSlug(window.location.pathname);
    if (fromPath) return fromPath;

    const params = new URLSearchParams(window.location.search || '');
    const explicit = sanitizeSlug(
      params.get('empresa') || params.get('tenant') || params.get('store')
    );
    if (explicit) return explicit;

    const host = resolveUrlEmpresaHostname();
    if (host && host.endsWith(`.${SAAS_BASE_DOMAIN}`)) {
      const sub = sanitizeSlug(
        host.slice(0, -`.${SAAS_BASE_DOMAIN}`.length).split('.')[0]
      );
      if (sub && !RESERVED_SUBDOMAINS.has(sub)) return sub;
    }

    const lojaParam = sanitizeSlug(params.get('loja'));
    if (lojaParam && lojaParam !== 'loja') {
      return lojaParam;
    }
  } catch {
    return null;
  }

  return null;
}

let currentEmpresaSlug: string = (() => {
  if (typeof window === 'undefined') return '';
  const fromUrl = resolveUrlEmpresaSlug();
  if (fromUrl) return fromUrl;
  try {
    return sanitizeSlug(window.localStorage.getItem(ACTIVE_EMPRESA_SLUG_KEY));
  } catch {
    return '';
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
  currentEmpresaSlug = resolveUrlEmpresaSlug() || '';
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
  return resolveUrlEmpresaSlug() || currentEmpresaSlug || '';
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
