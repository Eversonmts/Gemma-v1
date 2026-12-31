export interface StorePwaHeadInput {
  slug?: string | null;
  empresaId?: string | null;
  name?: string | null;
  logoUrl?: string | null;
  themeColor?: string | null;
}

function isSafeAbsoluteOrRelativeUrl(raw?: string | null): string {
  const val = String(raw || '').trim();
  if (!val || /^data:/i.test(val) || /^blob:/i.test(val)) return '';
  if (/^https?:\/\//i.test(val)) return val;
  if (val.startsWith('/') && !val.startsWith('//')) return val;
  return '';
}

function upsertLink(rel: string, href: string) {
  let el = document.querySelector(`link[rel="${rel}"]`) as HTMLLinkElement | null;
  if (!el) {
    el = document.createElement('link');
    el.setAttribute('rel', rel);
    el.setAttribute('href', href);
    document.head.appendChild(el);
    return;
  }
  if (el.getAttribute('href') !== href) {
    el.setAttribute('href', href);
  }
}

function upsertMeta(name: string, content: string) {
  let el = document.querySelector(`meta[name="${name}"]`) as HTMLMetaElement | null;
  if (!el) {
    el = document.createElement('meta');
    el.setAttribute('name', name);
    el.setAttribute('content', content);
    document.head.appendChild(el);
    return;
  }
  if (el.getAttribute('content') !== content) {
    el.setAttribute('content', content);
  }
}

export function buildStoreManifestHref(storeKey?: string | null): string {
  const cleanKey = String(storeKey || '').trim();
  return cleanKey
    ? `/manifest.webmanifest?loja=${encodeURIComponent(cleanKey)}`
    : '/manifest.webmanifest';
}

export function ensureStoreManifestLink(storeKey?: string | null): string {
  if (typeof document === 'undefined') return '';
  const href = buildStoreManifestHref(storeKey);
  upsertLink('manifest', href);
  return href;
}

/**
 * Atualiza dinamicamente manifest, ícone Apple, título e cor do navegador
 * para que cada loja funcione como um PWA independente.
 */
export function applyStorePwaHead(input: StorePwaHeadInput): void {
  if (typeof document === 'undefined') return;

  const storeKey = String(input.slug || input.empresaId || '').trim();
  if (storeKey) {
    upsertLink('manifest', buildStoreManifestHref(storeKey));
  }

  const safeName = String(input.name || '').trim();
  if (safeName) {
    if (document.title !== safeName) {
      document.title = safeName;
    }
    upsertMeta('apple-mobile-web-app-title', safeName);
  }

  const safeLogo = isSafeAbsoluteOrRelativeUrl(input.logoUrl);
  upsertLink('apple-touch-icon', safeLogo || '/apple-touch-icon.png');
  if (safeLogo) {
    upsertLink('icon', safeLogo);
  }

  const rawColor = String(input.themeColor || '').trim();
  if (/^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test(rawColor)) {
    upsertMeta('theme-color', rawColor);
  }

  upsertMeta('mobile-web-app-capable', 'yes');
  upsertMeta('apple-mobile-web-app-capable', 'yes');
}
