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

function isRunningOnStoreSubdomain(cleanKey: string): boolean {
  if (typeof window === 'undefined' || !cleanKey) return false;
  const host = window.location.hostname.toLowerCase();
  return (
    Boolean(host) &&
    host !== 'localhost' &&
    host !== '127.0.0.1' &&
    host.startsWith(`${cleanKey}.`)
  );
}

export function buildStoreManifestObject(input: StorePwaHeadInput): Record<string, any> | null {
  const cleanKey = String(input.slug || input.empresaId || '').trim().toLowerCase();
  if (!cleanKey) return null;
  const safeName = String(input.name || '').trim() || 'Loja Virtual';
  const shortName =
    safeName.length <= 12
      ? safeName
      : safeName.split(/\s+/).slice(0, 2).join(' ').slice(0, 12).trim();
  const safeColor =
    input.themeColor && /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test(input.themeColor.trim())
      ? input.themeColor.trim()
      : '#1F513F';
  const safeLogo = isSafeAbsoluteOrRelativeUrl(input.logoUrl);
  const onSubdomain = isRunningOnStoreSubdomain(cleanKey);
  const storeScope = onSubdomain ? '/' : `/lojavirtual/${encodeURIComponent(cleanKey)}`;
  const startUrl = onSubdomain
    ? '/?source=pwa'
    : `/lojavirtual/${encodeURIComponent(cleanKey)}?source=pwa`;

  const icons = safeLogo
    ? [
        { src: safeLogo, sizes: '192x192', purpose: 'any' },
        { src: safeLogo, sizes: '512x512', purpose: 'any' },
        {
          src: '/pwa-maskable-512x512.png',
          sizes: '512x512',
          type: 'image/png',
          purpose: 'maskable',
        },
      ]
    : [
        { src: '/pwa-192x192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
        { src: '/pwa-512x512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
        {
          src: '/pwa-maskable-512x512.png',
          sizes: '512x512',
          type: 'image/png',
          purpose: 'maskable',
        },
      ];

  return {
    id: storeScope,
    name: safeName,
    short_name: shortName || safeName,
    description: `Catálogo online e pedidos de ${safeName}.`,
    start_url: startUrl,
    scope: storeScope,
    display: 'standalone',
    orientation: 'portrait-primary',
    theme_color: safeColor,
    background_color: '#FAF8F5',
    lang: 'pt-BR',
    icons,
  };
}

let activeBlobManifestUrl: string | null = null;

export function applyStoreManifestBlobFallback(input: StorePwaHeadInput): string {
  if (typeof document === 'undefined' || typeof URL === 'undefined') return '';
  const manifestObj = buildStoreManifestObject(input);
  if (!manifestObj) return '';
  if (activeBlobManifestUrl) {
    try {
      URL.revokeObjectURL(activeBlobManifestUrl);
    } catch {
      // ignora erro de revoke
    }
    activeBlobManifestUrl = null;
  }
  const blob = new Blob([JSON.stringify(manifestObj)], {
    type: 'application/manifest+json',
  });
  const blobUrl = URL.createObjectURL(blob);
  activeBlobManifestUrl = blobUrl;
  upsertLink('manifest', blobUrl);
  return blobUrl;
}

export function ensureStoreManifestLink(
  storeKey?: string | null,
  fallbackMeta?: StorePwaHeadInput
): string {
  if (typeof document === 'undefined') return '';
  const href = buildStoreManifestHref(storeKey);
  upsertLink('manifest', href);
  if (fallbackMeta && storeKey && typeof fetch === 'function') {
    void fetch(href, { method: 'GET', cache: 'no-store' })
      .then((res) => {
        if (!res.ok) {
          applyStoreManifestBlobFallback(fallbackMeta);
        }
      })
      .catch(() => {
        applyStoreManifestBlobFallback(fallbackMeta);
      });
  }
  return href;
}

/**
 * Atualiza dinamicamente manifest, ícone Apple, título e cor do navegador
 * para que cada loja funcione como um PWA independente vinculado a /loja/<slug>/.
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
