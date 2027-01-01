const SAAS_BASE_DOMAIN = 'lojaky.com.br';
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

function escapeHtml(raw: string): string {
  return String(raw || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function sanitizeSlug(raw: string | null | undefined): string {
  return String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-]/g, '')
    .replace(/^-+|-+$/g, '');
}

function sanitizeHostname(rawHost: string | undefined): string {
  const host = String(rawHost || '')
    .split(':')[0]
    .trim()
    .toLowerCase()
    .replace(/\.+$/, '');
  if (!/^[a-z0-9.-]+$/.test(host)) return '';
  if (
    host === 'localhost' ||
    host === '127.0.0.1' ||
    host === SAAS_BASE_DOMAIN ||
    host === `www.${SAAS_BASE_DOMAIN}` ||
    host.endsWith('.vercel.app') ||
    host.endsWith('.run.app')
  ) {
    return '';
  }
  if (host.endsWith(`.${SAAS_BASE_DOMAIN}`)) {
    const sub = sanitizeSlug(
      host.slice(0, -`.${SAAS_BASE_DOMAIN}`.length).split('.')[0]
    );
    if (!sub || RESERVED_SUBDOMAINS.has(sub)) return '';
  }
  return host;
}

function sanitizeHexColor(raw: unknown, fallback = '#1F513F'): string {
  const val = String(raw || '').trim();
  return /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test(val) ? val : fallback;
}

function isSafeHttpUrl(raw: unknown): string {
  const val = String(raw || '').trim();
  if (!val || /^data:/i.test(val) || /^blob:/i.test(val)) return '';
  if (/^https?:\/\//i.test(val)) return val;
  if (val.startsWith('/') && !val.startsWith('//')) return val;
  return '';
}

function resolvePublicImageUrl(raw: unknown, origin: string): string {
  const safe = isSafeHttpUrl(raw);
  if (!safe) return '';
  return safe.startsWith('/') ? `${origin}${safe}` : safe;
}

function safeJsonLd(obj: unknown): string {
  return JSON.stringify(obj).replace(/</g, '\\u003c');
}

async function fetchPublicEmpresa(candidates: string[]): Promise<Record<string, any> | null> {
  const supabaseUrl = (
    process.env.SUPABASE_URL ||
    process.env.VITE_SUPABASE_URL ||
    ''
  )
    .trim()
    .replace(/\/+$/, '');
  const anonKey = (
    process.env.SUPABASE_ANON_KEY ||
    process.env.VITE_SUPABASE_ANON_KEY ||
    ''
  ).trim();

  if (!supabaseUrl || !anonKey) return null;

  for (const candidate of candidates) {
    if (!candidate) continue;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3000);
    try {
      const resp = await fetch(`${supabaseUrl}/rest/v1/rpc/loja_empresa_publica`, {
        method: 'POST',
        headers: {
          apikey: anonKey,
          Authorization: `Bearer ${anonKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ p_slug: candidate }),
        signal: controller.signal,
      });
      if (!resp.ok) continue;
      const data = await resp.json();
      const row = Array.isArray(data) ? data[0] : data;
      if (row && typeof row === 'object' && row.id) {
        return row as Record<string, any>;
      }
    } catch {
      // ignora erro/timeout e tenta próximo candidato
    } finally {
      clearTimeout(timer);
    }
  }
  return null;
}

function injectStorefrontMetadata(
  html: string,
  meta: {
    title: string;
    description: string;
    imageUrl: string;
    pageUrl: string;
    faviconUrl: string;
    themeColor: string;
    storeName: string;
    isClientStore: boolean;
  }
): string {
  let out = html;
  const t = escapeHtml(meta.title);
  const d = escapeHtml(meta.description);
  const u = escapeHtml(meta.pageUrl);
  const img = escapeHtml(meta.imageUrl);
  const fav = escapeHtml(meta.faviconUrl);
  const color = escapeHtml(meta.themeColor);
  const name = escapeHtml(meta.storeName);

  out = out.replace(/<title>[\s\S]*?<\/title>/i, `<title>${t}</title>`);
  out = out.replace(/<meta\s+name="description"[^>]*>/gi, '');
  out = out.replace(/<meta\s+property="og:[^"]*"[^>]*>/gi, '');
  out = out.replace(/<meta\s+name="twitter:[^"]*"[^>]*>/gi, '');
  out = out.replace(/<meta\s+name="theme-color"[^>]*>/gi, '');
  out = out.replace(/<meta\s+name="apple-mobile-web-app-title"[^>]*>/gi, '');

  if (meta.isClientStore) {
    out = out.replace(/<link\s+rel="icon"[^>]*>/gi, '');
    out = out.replace(/<link\s+rel="apple-touch-icon"[^>]*>/gi, '');
  }

  const jsonLd = safeJsonLd({
    '@context': 'https://schema.org',
    '@type': 'Store',
    name: meta.storeName,
    description: meta.description,
    url: meta.pageUrl,
    ...(meta.imageUrl ? { image: meta.imageUrl } : {}),
  });

  const tags = [
    `<meta name="description" content="${d}" />`,
    `<meta name="theme-color" content="${color}" />`,
    `<meta name="apple-mobile-web-app-title" content="${name}" />`,
    `<meta property="og:type" content="website" />`,
    `<meta property="og:site_name" content="${name}" />`,
    `<meta property="og:title" content="${t}" />`,
    `<meta property="og:description" content="${d}" />`,
    `<meta property="og:url" content="${u}" />`,
    meta.imageUrl ? `<meta property="og:image" content="${img}" />` : '',
    meta.imageUrl && /^https:\/\//i.test(meta.imageUrl)
      ? `<meta property="og:image:secure_url" content="${img}" />`
      : '',
    meta.imageUrl ? `<meta property="og:image:alt" content="${name}" />` : '',
    `<meta name="twitter:card" content="${meta.imageUrl ? 'summary_large_image' : 'summary'}" />`,
    `<meta name="twitter:title" content="${t}" />`,
    `<meta name="twitter:description" content="${d}" />`,
    meta.imageUrl ? `<meta name="twitter:image" content="${img}" />` : '',
    fav ? `<link rel="icon" href="${fav}" />` : '',
    fav ? `<link rel="apple-touch-icon" href="${fav}" />` : '',
    `<script type="application/ld+json">${jsonLd}</script>`,
  ]
    .filter(Boolean)
    .join('\n    ');

  return out.replace('</head>', `    ${tags}\n  </head>`);
}

export default async function handler(req: any, res: any) {
  const rawHost = String(req.headers['x-forwarded-host'] || req.headers.host || '');
  const hostForUrl = rawHost.split(',')[0].trim() || `www.${SAAS_BASE_DOMAIN}`;
  const isLocalHost = /^(localhost|127\.0\.0\.1)(:\d+)?$/i.test(hostForUrl);
  const rawProto = String(req.headers['x-forwarded-proto'] || 'https').split(',')[0].trim();
  const proto = isLocalHost ? rawProto : 'https';
  const origin = `${proto}://${hostForUrl}`;

  const reqUrl = new URL(req.url || '/', origin);
  const querySlug = sanitizeSlug(
    reqUrl.searchParams.get('slug') ||
      reqUrl.searchParams.get('empresa') ||
      reqUrl.searchParams.get('tenant') ||
      reqUrl.searchParams.get('store') ||
      (reqUrl.searchParams.get('loja') !== 'loja' ? reqUrl.searchParams.get('loja') : '')
  );
  const hostname = sanitizeHostname(hostForUrl);
  const hostSubdomain =
    hostname && hostname.endsWith(`.${SAAS_BASE_DOMAIN}`)
      ? sanitizeSlug(hostname.slice(0, -`.${SAAS_BASE_DOMAIN}`.length).split('.')[0])
      : '';

  const candidates = [querySlug, hostname, hostSubdomain].filter(
    (v, i, arr) => Boolean(v) && arr.indexOf(v) === i
  );

  const empresa = await fetchPublicEmpresa(candidates);
  const slugLabel = querySlug || hostSubdomain || 'loja';

  const storeName = String(empresa?.nome || '').trim() || (slugLabel !== 'loja' ? slugLabel : 'Loja Online');
  const title = String(empresa?.seo_titulo || '').trim() || storeName;
  const description =
    String(empresa?.seo_descricao || empresa?.loja_descricao || '').trim() ||
    `Confira os produtos e faça seu pedido online em ${storeName}.`;
  const themeColor = sanitizeHexColor(empresa?.cor_primaria, '#1F513F');

  const aparencia =
    empresa?.loja_aparencia_config && typeof empresa.loja_aparencia_config === 'object'
      ? (empresa.loja_aparencia_config as Record<string, any>)
      : {};
  const rawSeoImage = resolvePublicImageUrl(empresa?.seo_imagem_url, origin);
  const rawLogo = resolvePublicImageUrl(empresa?.logo_url, origin);
  const rawBanner = resolvePublicImageUrl(aparencia?.banner_url, origin);
  const rawFavicon = resolvePublicImageUrl(empresa?.favicon_url, origin);

  const fallbackOgParams = new URLSearchParams({
    title: storeName.slice(0, 72),
    subtitle: description.slice(0, 120),
    color: themeColor,
  });
  const resolvedImageUrl =
    rawSeoImage ||
    rawLogo ||
    rawBanner ||
    rawFavicon ||
    `${origin}/api/og-placeholder.svg?${fallbackOgParams.toString()}`;

  const resolvedFavicon =
    rawFavicon ||
    rawLogo ||
    `${origin}/api/og-placeholder.svg?${fallbackOgParams.toString()}`;
  const canonicalPath = empresa?.slug
    ? `/lojavirtual/${encodeURIComponent(String(empresa.slug))}`
    : querySlug
      ? `/lojavirtual/${encodeURIComponent(querySlug)}`
      : reqUrl.pathname;
  const pageUrl = hostname
    ? `${origin}/`
    : `${origin}${canonicalPath}`;

  // Obtém o index.html compilado da própria Vercel CDN
  let baseHtml = '';
  try {
    const htmlResp = await fetch(`${origin}/index.html`, {
      headers: { 'x-gema-meta-bypass': '1' },
    });
    if (htmlResp.ok) {
      baseHtml = await htmlResp.text();
    }
  } catch {
    baseHtml = '';
  }

  if (!baseHtml) {
    baseHtml = `<!doctype html><html lang="pt-BR"><head><meta charset="UTF-8" /><meta name="viewport" content="width=device-width, initial-scale=1.0" /><title>${escapeHtml(title)}</title></head><body><div id="root"></div></body></html>`;
  }

  const finalHtml = injectStorefrontMetadata(baseHtml, {
    title,
    description,
    imageUrl: resolvedImageUrl,
    pageUrl,
    faviconUrl: resolvedFavicon,
    themeColor,
    storeName,
    isClientStore: true,
  });

  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Cache-Control', 'public, s-maxage=120, stale-while-revalidate=300');
  res.status(200).send(finalHtml);
}
