import express from 'express';
import crypto from 'crypto';
import fs from 'fs';
import http from 'http';
import path from 'path';
import { fileURLToPath } from 'url';
import dotenv from 'dotenv';
import { GoogleGenAI } from '@google/genai';
import { registerSaasBillingRoutes } from './server/saasBillingRoutes.ts';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const GEMINI_MODEL = 'gemini-4-hydrogen';

function resolveVaultKeyFromPayload(payload: string | null | undefined): string | null {
  const raw = (process.env.INTEGRATIONS_ENCRYPTION_KEY || "").trim();
  if (!raw || raw.length < 16 || !payload) return null;
  try {
    const key = crypto.createHash("sha256").update(raw).digest();
    const parts = String(payload).split(":");
    if (parts.length !== 4 || parts[0] !== "v1") return null;
    const decipher = crypto.createDecipheriv("aes-256-gcm", key, Buffer.from(parts[1], "base64url"));
    decipher.setAuthTag(Buffer.from(parts[2], "base64url"));
    return Buffer.concat([decipher.update(Buffer.from(parts[3], "base64url")), decipher.final()]).toString("utf8");
  } catch {
    return null;
  }
}

async function getGeminiClientForRequest(req: express.Request): Promise<GoogleGenAI | null> {
  const authHeader = String(req.headers.authorization || "");
  const bearer = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
  const url = (process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || "").trim().replace(/\/+$/, "");
  const srk = (process.env.SUPABASE_SERVICE_ROLE_KEY || "").trim();
  const anonKey = (process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY || "").trim();
  if (bearer && url && srk && (process.env.INTEGRATIONS_ENCRYPTION_KEY || "").trim().length >= 16) {
    try {
      const userRes = await fetch(`${url}/auth/v1/user`, {
        headers: { apikey: anonKey || srk, Authorization: `Bearer ${bearer}` },
      });
      if (userRes.ok) {
        const u = (await userRes.json().catch(() => null)) as { id?: string } | null;
        if (u?.id) {
          const srHeaders = { apikey: srk, Authorization: `Bearer ${srk}` };
          const empUrl = new URL(`${url}/rest/v1/usuarios_equipe`);
          empUrl.searchParams.set("select", "empresa_id,ativo");
          empUrl.searchParams.set("auth_user_id", `eq.${u.id}`);
          empUrl.searchParams.set("ativo", "eq.true");
          empUrl.searchParams.set("limit", "1");
          const empRes = await fetch(empUrl.toString(), { headers: srHeaders });
          const empRow = ((await empRes.json().catch(() => [])) as Array<{ empresa_id?: string }>)?.[0];
          if (empRow?.empresa_id) {
            const gUrl = new URL(`${url}/rest/v1/empresa_integracoes_seguras`);
            gUrl.searchParams.set("select", "encrypted_secret");
            gUrl.searchParams.set("empresa_id", `eq.${empRow.empresa_id}`);
            gUrl.searchParams.set("provider", "eq.gemini");
            gUrl.searchParams.set("limit", "1");
            const gRes = await fetch(gUrl.toString(), { headers: srHeaders });
            const gRow = ((await gRes.json().catch(() => [])) as Array<{ encrypted_secret?: string }>)?.[0];
            const decrypted = resolveVaultKeyFromPayload(gRow?.encrypted_secret);
            if (decrypted) {
              return new GoogleGenAI({ apiKey: decrypted, httpOptions: { headers: { "User-Agent": "aistudio-build" } } });
            }
          }
        }
      }
    } catch {
      // fallback para GEMINI_API_KEY global do servidor
    }
  }
  return getGeminiClient();
}

function getGeminiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) return null;
  return new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
}

const RATE_LIMIT_WINDOW_MS = 60_000;
const rateBuckets = new Map<string, number[]>();

function createRateLimiter(bucketPrefix: string, maxRequests: number) {
  return (
    req: express.Request,
    res: express.Response,
    next: express.NextFunction
  ) => {
    const forwarded = String(req.headers['x-forwarded-for'] || '')
      .split(',')[0]
      .trim();
    const clientIp = forwarded || req.socket.remoteAddress || 'unknown';
    const key = `${bucketPrefix}:${clientIp}`;
    const now = Date.now();
    const recent = (rateBuckets.get(key) || []).filter(
      (ts) => now - ts < RATE_LIMIT_WINDOW_MS
    );

    if (recent.length >= maxRequests) {
      res.status(429).json({
        error: 'Muitas solicitações em pouco tempo. Aguarde um instante e tente novamente.',
      });
      return;
    }

    recent.push(now);
    rateBuckets.set(key, recent);
    if (rateBuckets.size > 2_000) {
      for (const [k, list] of rateBuckets.entries()) {
        if (list.every((ts) => now - ts >= RATE_LIMIT_WINDOW_MS)) {
          rateBuckets.delete(k);
        }
      }
    }
    next();
  };
}

const chatRateLimiter = createRateLimiter('chat', 25);
const toolsRateLimiter = createRateLimiter('tools', 20);

async function startServer() {
  const app = express();
  const httpServer = http.createServer(app);
  app.use(
    express.json({
      limit: '3mb',
      verify: (req, _res, buf) => {
        (req as express.Request & { rawBody?: Buffer }).rawBody = buf;
      },
    })
  );
  registerSaasBillingRoutes(app, toolsRateLimiter);

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true });
  });

  const GEMINI_MISSING_KEY_ERROR =
    'GEMINI_API_KEY não configurada no ambiente do servidor. Configure GEMINI_API_KEY nos Secrets/Environment do servidor.';

  app.get('/api/gemini/status', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json({ configured: Boolean(process.env.GEMINI_API_KEY?.trim()) });
  });

  const escapeHtmlServer = (raw: string): string =>
    String(raw || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');

  const sanitizeSlugServer = (raw?: string | null): string =>
    String(raw || '')
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9-]/g, '')
      .replace(/^-+|-+$/g, '');

  const sanitizeHexServer = (raw: unknown, fallback = '#1F513F'): string => {
    const val = String(raw || '').trim();
    return /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test(val) ? val : fallback;
  };

  const isSafeHttpUrlServer = (raw: unknown): string => {
    const val = String(raw || '').trim();
    if (!val || /^data:/i.test(val) || /^blob:/i.test(val)) return '';
    if (/^https?:\/\//i.test(val)) return val;
    if (val.startsWith('/') && !val.startsWith('//')) return val;
    return '';
  };

  const resolvePublicImageUrlServer = (raw: unknown, origin: string): string => {
    const safe = isSafeHttpUrlServer(raw);
    if (!safe) return '';
    return safe.startsWith('/') ? `${origin}${safe}` : safe;
  };

  const resolveRequestTenantMeta = async (req: express.Request) => {
    const baseDomain = 'lojaky.com.br';
    const reserved = new Set(['www', 'app', 'admin', 'api', 'mail', 'ftp', 'staging', 'dev']);
    const rawHostHeader = String(req.headers['x-forwarded-host'] || req.headers.host || '')
      .split(',')[0]
      .trim();
    const hostOnly = rawHostHeader.split(':')[0].toLowerCase().replace(/\.+$/, '');
    const isIgnoredHost =
      !hostOnly ||
      hostOnly === 'localhost' ||
      hostOnly === '127.0.0.1' ||
      hostOnly === baseDomain ||
      hostOnly === `www.${baseDomain}` ||
      /^\d+\.\d+\.\d+\.\d+$/.test(hostOnly) ||
      hostOnly.endsWith('.run.app') ||
      hostOnly.endsWith('.vercel.app');

    let hostSubdomain = '';
    if (!isIgnoredHost && hostOnly.endsWith(`.${baseDomain}`)) {
      const sub = sanitizeSlugServer(hostOnly.slice(0, -`.${baseDomain}`.length).split('.')[0]);
      if (sub && !reserved.has(sub)) hostSubdomain = sub;
    }

    const reqPath = String(req.path || '/');
    const pathMatch = /^\/(?:loja|lojavirtual|pedido)\/([^/?#]+)/i.exec(reqPath);
    const pathSlug = pathMatch?.[1]
      ? sanitizeSlugServer(decodeURIComponent(pathMatch[1]))
      : '';
    const isStorefrontPath =
      reqPath === '/loja' ||
      reqPath.startsWith('/loja/') ||
      reqPath === '/lojavirtual' ||
      reqPath.startsWith('/lojavirtual/') ||
      reqPath === '/pedido' ||
      reqPath.startsWith('/pedido/');
    const hasPublicChatQuery = Boolean(
      String(req.query?.atendimento || '').trim() ||
        String(req.query?.loja || '').trim()
    );
    const isTenantRoot =
      !isIgnoredHost && (reqPath === '/' || reqPath === '');
    const isPublicChatRoot =
      (reqPath === '/' || reqPath === '') && hasPublicChatQuery;

    if (!isStorefrontPath && !isTenantRoot && !isPublicChatRoot) return null;

    const querySlug = sanitizeSlugServer(
      String(
        req.query?.empresa ||
          req.query?.tenant ||
          req.query?.store ||
          (req.query?.loja !== 'loja' ? req.query?.loja || '' : '') ||
          (req.query?.atendimento !== 'loja' ? req.query?.atendimento || '' : '')
      )
    );

    const candidates = [
      pathSlug,
      querySlug,
      !isIgnoredHost ? hostOnly : '',
      hostSubdomain,
    ].filter((v, i, arr) => Boolean(v) && arr.indexOf(v) === i);

    const supabaseUrlEnv = (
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

    let empresa: Record<string, any> | null = null;
    if (supabaseUrlEnv && anonKey) {
      for (const candidate of candidates) {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 3000);
        try {
          const resp = await fetch(`${supabaseUrlEnv}/rest/v1/rpc/loja_empresa_publica`, {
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
            empresa = row as Record<string, any>;
            break;
          }
        } catch {
          // tenta próximo candidato
        } finally {
          clearTimeout(timer);
        }
      }

      if (!empresa) {
        for (const candidate of candidates) {
          if (!candidate || !candidate.trim()) continue;
          const controller = new AbortController();
          const timer = setTimeout(() => controller.abort(), 3000);
          try {
            const resp = await fetch(`${supabaseUrlEnv}/rest/v1/rpc/portal_obter_parceiro_por_slug`, {
              method: 'POST',
              headers: {
                apikey: anonKey,
                Authorization: `Bearer ${anonKey}`,
                'Content-Type': 'application/json',
              },
              body: JSON.stringify({ p_slug: candidate.trim() }),
              signal: controller.signal,
            });
            if (!resp.ok) continue;
            const data = await resp.json();
            const rawRow = Array.isArray(data)
              ? data[0]
              : data && typeof data === 'object' && data.parceiro
                ? data.parceiro
                : data;
            if (rawRow && typeof rawRow === 'object' && (rawRow.id || rawRow.parceiro_id)) {
              empresa = {
                id: rawRow.id || rawRow.parceiro_id,
                nome: rawRow.nome || candidate,
                slug: rawRow.slug || candidate,
                seo_titulo: rawRow.nome || candidate,
                seo_descricao: rawRow.descricao_curta || rawRow.descricao || '',
                seo_imagem_url: rawRow.capa_url || rawRow.seo_imagem_url || null,
                logo_url: rawRow.logo_url || null,
                favicon_url: rawRow.favicon_url || rawRow.logo_url || null,
                cor_primaria: rawRow.cor_primaria || '#0052FF',
              };
              break;
            }
          } catch {
            // tenta próximo candidato
          } finally {
            clearTimeout(timer);
          }
        }
      }
    }

    const rawProto = String(req.headers['x-forwarded-proto'] || req.protocol || 'https')
      .split(',')[0]
      .trim();
    const isLocalHost = /^(localhost|127\.0\.0\.1)(:\d+)?$/i.test(rawHostHeader);
    const proto = isLocalHost ? rawProto : 'https';
    const origin = `${proto}://${rawHostHeader || `www.${baseDomain}`}`;
    const fallbackSlug = pathSlug || querySlug || hostSubdomain;
    const storeName =
      String(empresa?.nome || '').trim() ||
      (fallbackSlug ? fallbackSlug : 'Loja Online');
    const title = String(empresa?.seo_titulo || '').trim() || storeName;
    const description =
      String(empresa?.seo_descricao || empresa?.loja_descricao || '').trim() ||
      `Confira os produtos e faça seu pedido online em ${storeName}.`;
    const themeColor = sanitizeHexServer(empresa?.cor_primaria, '#1F513F');

    const ogParams = new URLSearchParams({
      title: storeName.slice(0, 72),
      subtitle: description.slice(0, 120),
      color: themeColor,
    });
    const aparencia =
      empresa?.loja_aparencia_config && typeof empresa.loja_aparencia_config === 'object'
        ? (empresa.loja_aparencia_config as Record<string, any>)
        : {};
    const rawSeoImage = resolvePublicImageUrlServer(empresa?.seo_imagem_url, origin);
    const rawLogo = resolvePublicImageUrlServer(empresa?.logo_url, origin);
    const rawBanner = resolvePublicImageUrlServer(aparencia?.banner_url, origin);
    const rawFavicon = resolvePublicImageUrlServer(empresa?.favicon_url, origin);
    const imageUrl =
      rawSeoImage ||
      rawLogo ||
      rawBanner ||
      rawFavicon ||
      `${origin}/api/og-placeholder.svg?${ogParams.toString()}`;
    const faviconUrl =
      rawFavicon ||
      rawLogo ||
      `${origin}/api/og-placeholder.svg?${ogParams.toString()}`;
    const pageUrl = `${origin}${req.originalUrl || reqPath}`;

    const resolvedSlug = sanitizeSlugServer(
      String(empresa?.slug || fallbackSlug || '')
    );
    const manifestKey = resolvedSlug || String(empresa?.id || '').trim();
    const manifestUrl = manifestKey
      ? `/manifest.webmanifest?loja=${encodeURIComponent(manifestKey)}`
      : '/manifest.webmanifest';
    const appleTouchIconUrl = rawLogo || rawFavicon || '/apple-touch-icon.png';

    return {
      title,
      description,
      imageUrl,
      pageUrl,
      faviconUrl,
      appleTouchIconUrl,
      manifestUrl,
      themeColor,
      storeName,
    };
  };

  const injectMetaIntoHtml = (
    html: string,
    meta: NonNullable<Awaited<ReturnType<typeof resolveRequestTenantMeta>>>
  ): string => {
    let out = html;
    const t = escapeHtmlServer(meta.title);
    const d = escapeHtmlServer(meta.description);
    const u = escapeHtmlServer(meta.pageUrl);
    const img = escapeHtmlServer(meta.imageUrl);
    const fav = escapeHtmlServer(meta.faviconUrl);
    const appleIcon = escapeHtmlServer(meta.appleTouchIconUrl || meta.faviconUrl);
    const manifestHref = meta.manifestUrl ? escapeHtmlServer(meta.manifestUrl) : '';
    const color = escapeHtmlServer(meta.themeColor);
    const name = escapeHtmlServer(meta.storeName);

    out = out.replace(/<title>[\s\S]*?<\/title>/i, `<title>${t}</title>`);
    out = out.replace(/<meta\s+name="description"[^>]*>/gi, '');
    out = out.replace(/<meta\s+property="og:[^"]*"[^>]*>/gi, '');
    out = out.replace(/<meta\s+name="twitter:[^"]*"[^>]*>/gi, '');
    out = out.replace(/<meta\s+name="theme-color"[^>]*>/gi, '');
    out = out.replace(/<meta\s+name="apple-mobile-web-app-title"[^>]*>/gi, '');
    out = out.replace(/<link\s+rel="icon"[^>]*>/gi, '');
    out = out.replace(/<link\s+rel="apple-touch-icon"[^>]*>/gi, '');
    if (manifestHref) {
      out = out.replace(/<link\s+rel="manifest"[^>]*>/gi, '');
    }

    const jsonLd = JSON.stringify({
      '@context': 'https://schema.org',
      '@type': 'Store',
      name: meta.storeName,
      description: meta.description,
      url: meta.pageUrl,
      image: meta.imageUrl,
    }).replace(/</g, '\\u003c');

    const tags = [
      manifestHref ? `<link rel="manifest" href="${manifestHref}" />` : '',
      `<meta name="description" content="${d}" />`,
      `<meta name="theme-color" content="${color}" />`,
      `<meta name="apple-mobile-web-app-title" content="${name}" />`,
      `<meta property="og:type" content="website" />`,
      `<meta property="og:site_name" content="${name}" />`,
      `<meta property="og:title" content="${t}" />`,
      `<meta property="og:description" content="${d}" />`,
      `<meta property="og:url" content="${u}" />`,
      `<meta property="og:image" content="${img}" />`,
      /^https:\/\//i.test(meta.imageUrl)
        ? `<meta property="og:image:secure_url" content="${img}" />`
        : '',
      `<meta property="og:image:alt" content="${name}" />`,
      `<meta name="twitter:card" content="summary_large_image" />`,
      `<meta name="twitter:title" content="${t}" />`,
      `<meta name="twitter:description" content="${d}" />`,
      `<meta name="twitter:image" content="${img}" />`,
      `<link rel="icon" href="${fav}" />`,
      `<link rel="apple-touch-icon" href="${appleIcon}" />`,
      `<script type="application/ld+json">${jsonLd}</script>`,
    ].filter(Boolean).join('\n    ');

    return out.replace('</head>', `    ${tags}\n  </head>`);
  };

  app.get('/api/og-placeholder.svg', (req, res) => {
    const rawTitle = String(req.query?.title || 'Loja Virtual').trim().slice(0, 72);
    const rawSubtitle = String(req.query?.subtitle || 'Catálogo online').trim().slice(0, 120);
    const color = sanitizeHexServer(req.query?.color, '#1F513F');
    const safeTitle = escapeHtmlServer(rawTitle);
    const safeSubtitle = escapeHtmlServer(rawSubtitle);
    const parts = rawTitle
      .split(/\s+/)
      .filter((w) => w.length > 0 && w !== '-' && w !== '•' && w !== '·');
    const monogram = escapeHtmlServer(
      parts
        .slice(0, 2)
        .map((w) => w[0]?.toUpperCase() || '')
        .join('') || 'LJ'
    );

    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630" role="img" aria-label="${safeTitle}">
  <defs>
    <linearGradient id="bg" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="${color}" />
      <stop offset="100%" stop-color="#111827" />
    </linearGradient>
  </defs>
  <rect width="1200" height="630" fill="url(#bg)" />
  <circle cx="1060" cy="120" r="220" fill="#ffffff" fill-opacity="0.06" />
  <circle cx="140" cy="540" r="180" fill="#ffffff" fill-opacity="0.05" />
  <rect x="88" y="88" width="1024" height="454" rx="36" fill="#ffffff" fill-opacity="0.08" stroke="#ffffff" stroke-opacity="0.16" stroke-width="2" />
  <rect x="140" y="162" width="112" height="112" rx="28" fill="#ffffff" />
  <text x="196" y="234" text-anchor="middle" font-family="system-ui, -apple-system, Segoe UI, sans-serif" font-size="44" font-weight="800" fill="${color}">${monogram}</text>
  <text x="140" y="366" font-family="system-ui, -apple-system, Segoe UI, sans-serif" font-size="56" font-weight="800" fill="#ffffff">${safeTitle}</text>
  <text x="140" y="424" font-family="system-ui, -apple-system, Segoe UI, sans-serif" font-size="28" font-weight="500" fill="#e5e7eb">${safeSubtitle}</text>
</svg>`;

    res.setHeader('Content-Type', 'image/svg+xml; charset=utf-8');
    res.setHeader('Cache-Control', 'public, max-age=3600');
    res.status(200).send(svg);
  });

  // Dynamic Multi-Tenant Web App Manifest: each store installs as its own independent PWA
  const serveDynamicStoreManifest = async (
    req: express.Request,
    res: express.Response,
    allowPlatformFallback: boolean
  ) => {
    const baseDomain = 'lojaky.com.br';
    const reserved = new Set(['www', 'app', 'admin', 'api', 'mail', 'ftp', 'staging', 'dev']);
    const rawHostHeader = String(req.headers['x-forwarded-host'] || req.headers.host || '')
      .split(',')[0]
      .trim();
    const hostOnly = rawHostHeader.split(':')[0].toLowerCase().replace(/\.+$/, '');
    const isIgnoredHost =
      !hostOnly ||
      hostOnly === 'localhost' ||
      hostOnly === '127.0.0.1' ||
      hostOnly === baseDomain ||
      hostOnly === `www.${baseDomain}` ||
      /^\d+\.\d+\.\d+\.\d+$/.test(hostOnly) ||
      hostOnly.endsWith('.run.app') ||
      hostOnly.endsWith('.vercel.app') ||
      hostOnly.endsWith('.googleusercontent.com') ||
      hostOnly.endsWith('.pages.dev') ||
      hostOnly.endsWith('.netlify.app');

    let hostSubdomain = '';
    if (!isIgnoredHost && hostOnly.endsWith(`.${baseDomain}`)) {
      const sub = sanitizeSlugServer(hostOnly.slice(0, -`.${baseDomain}`.length).split('.')[0]);
      if (sub && !reserved.has(sub)) hostSubdomain = sub;
    }

    const rawLoja = String(
      req.query?.loja || req.query?.slug || req.query?.empresa || req.query?.tenant || ''
    ).trim();
    const isUuid =
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(rawLoja);
    const cleanSlug =
      !isUuid && rawLoja && rawLoja.toLowerCase() !== 'loja'
        ? sanitizeSlugServer(rawLoja)
        : '';

    const serveStaticFallback = () => {
      const candidates = [
        path.join(__dirname, 'dist', 'manifest.json'),
        path.join(__dirname, 'public', 'manifest.json'),
      ];
      const existing = candidates.find((p) => fs.existsSync(p));
      if (!existing) {
        res.status(404).json({ error: 'Manifest não encontrado.' });
        return;
      }
      res.setHeader('Content-Type', 'application/manifest+json; charset=utf-8');
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('Vary', 'Host');
      res.sendFile(existing);
    };

    const slugCandidates = [
      cleanSlug,
      !isIgnoredHost ? hostOnly : '',
      hostSubdomain,
    ].filter((v, i, arr) => Boolean(v) && arr.indexOf(v) === i);

    if (!isUuid && slugCandidates.length === 0) {
      if (allowPlatformFallback) {
        serveStaticFallback();
        return;
      }
      res.status(400).json({ error: 'Parâmetro "loja" obrigatório.' });
      return;
    }

    const supabaseUrlEnv = (
      process.env.SUPABASE_URL ||
      process.env.VITE_SUPABASE_URL ||
      ''
    )
      .trim()
      .replace(/\/+$/, '');
    const apiKey = (
      process.env.SUPABASE_SERVICE_ROLE_KEY ||
      process.env.SUPABASE_ANON_KEY ||
      process.env.VITE_SUPABASE_ANON_KEY ||
      ''
    ).trim();
    const anonKey = (
      process.env.SUPABASE_ANON_KEY ||
      process.env.VITE_SUPABASE_ANON_KEY ||
      ''
    ).trim();

    if (!supabaseUrlEnv || (!apiKey && !anonKey)) {
      if (allowPlatformFallback) {
        serveStaticFallback();
        return;
      }
      res.status(503).json({ error: 'Supabase não configurado no servidor.' });
      return;
    }

    let empresa: Record<string, any> | null = null;
    try {
      if (isUuid) {
        const readKey = apiKey || anonKey;
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 4000);
        try {
          const resp = await fetch(
            `${supabaseUrlEnv}/rest/v1/empresas?select=id,slug,nome,logo_url,favicon_url,cor_primaria,cor_secundaria,loja_descricao,seo_descricao,loja_aparencia_config&id=eq.${encodeURIComponent(rawLoja)}&limit=1`,
            {
              method: 'GET',
              headers: {
                apikey: readKey,
                Authorization: `Bearer ${readKey}`,
              },
              signal: controller.signal,
            }
          );
          if (resp.ok) {
            const rows = await resp.json();
            if (Array.isArray(rows) && rows[0]?.id) {
              empresa = rows[0] as Record<string, any>;
            }
          }
        } finally {
          clearTimeout(timer);
        }
      }

      if (!empresa && slugCandidates.length > 0) {
        const rpcKey = anonKey || apiKey;
        for (const candidate of slugCandidates) {
          const controller = new AbortController();
          const timer = setTimeout(() => controller.abort(), 4000);
          try {
            const resp = await fetch(`${supabaseUrlEnv}/rest/v1/rpc/loja_empresa_publica`, {
              method: 'POST',
              headers: {
                apikey: rpcKey,
                Authorization: `Bearer ${rpcKey}`,
                'Content-Type': 'application/json',
              },
              body: JSON.stringify({ p_slug: candidate }),
              signal: controller.signal,
            });
            if (!resp.ok) continue;
            const data = await resp.json();
            const row = Array.isArray(data) ? data[0] : data;
            if (row && typeof row === 'object' && row.id) {
              empresa = row as Record<string, any>;
              break;
            }
          } finally {
            clearTimeout(timer);
          }
        }
      }
    } catch {
      if (allowPlatformFallback) {
        serveStaticFallback();
        return;
      }
      res.status(502).json({ error: 'Falha ao consultar dados da loja.' });
      return;
    }

    if (!empresa || !empresa.id) {
      if (allowPlatformFallback && !cleanSlug && !isUuid) {
        serveStaticFallback();
        return;
      }
      res.status(404).json({ error: 'Loja não encontrada.' });
      return;
    }

    const isLocalHost = /^(localhost|127\.0\.0\.1)(:\d+)?$/i.test(rawHostHeader);
    const rawProto = String(req.headers['x-forwarded-proto'] || req.protocol || 'https')
      .split(',')[0]
      .trim();
    const proto = isLocalHost ? rawProto : 'https';
    const origin = `${proto}://${rawHostHeader || `www.${baseDomain}`}`;

    const resolvedSlug = sanitizeSlugServer(String(empresa.slug || cleanSlug || hostSubdomain));
    const manifestKey = resolvedSlug || String(empresa.id).trim();
    const storeName = String(empresa.nome || '').trim();
    const shortName =
      storeName.length <= 15
        ? storeName
        : storeName.split(/\s+/).slice(0, 2).join(' ').slice(0, 15).trim();
    const description =
      String(empresa.seo_descricao || empresa.loja_descricao || '').trim() ||
      `Catálogo online e pedidos de ${storeName}.`;
    const themeColor = sanitizeHexServer(empresa.cor_primaria, '#1F513F');
    const aparencia =
      empresa.loja_aparencia_config && typeof empresa.loja_aparencia_config === 'object'
        ? (empresa.loja_aparencia_config as Record<string, any>)
        : {};
    const backgroundColor = sanitizeHexServer(
      aparencia.cor_fundo || aparencia.background_color,
      '#FAF8F5'
    );

    const rawLogoUrl = resolvePublicImageUrlServer(
      empresa.logo_url || empresa.favicon_url,
      origin
    );
    const inferIconType = (url: string): string | undefined => {
      if (/\.png(\?|$)/i.test(url)) return 'image/png';
      if (/\.webp(\?|$)/i.test(url)) return 'image/webp';
      if (/\.jpe?g(\?|$)/i.test(url)) return 'image/jpeg';
      if (/\.svg(\?|$)/i.test(url)) return 'image/svg+xml';
      return undefined;
    };

    const icons = rawLogoUrl
      ? [
          {
            src: rawLogoUrl,
            sizes: '192x192',
            ...(inferIconType(rawLogoUrl) ? { type: inferIconType(rawLogoUrl) } : {}),
            purpose: 'any',
          },
          {
            src: rawLogoUrl,
            sizes: '512x512',
            ...(inferIconType(rawLogoUrl) ? { type: inferIconType(rawLogoUrl) } : {}),
            purpose: 'any',
          },
          {
            src: '/pwa-maskable-512x512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'maskable',
          },
        ]
      : [
          {
            src: '/pwa-192x192.png',
            sizes: '192x192',
            type: 'image/png',
            purpose: 'any',
          },
          {
            src: '/pwa-512x512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'any',
          },
          {
            src: '/pwa-maskable-512x512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'maskable',
          },
        ];

    const storeRouteSegment = resolvedSlug || String(empresa.id).trim();
    const isTenantSubdomain = !isIgnoredHost && Boolean(hostSubdomain);
    const storeScope = isTenantSubdomain
      ? '/'
      : `/lojavirtual/${encodeURIComponent(storeRouteSegment)}`;
    const storeStartUrl = isTenantSubdomain
      ? '/?source=pwa'
      : `/lojavirtual/${encodeURIComponent(storeRouteSegment)}?source=pwa`;
    const manifest = {
      id: storeScope,
      name: storeName,
      short_name: shortName || storeName,
      description,
      start_url: storeStartUrl,
      scope: storeScope,
      display: 'standalone',
      orientation: 'portrait-primary',
      theme_color: themeColor,
      background_color: backgroundColor,
      lang: 'pt-BR',
      icons,
    };

    res.setHeader('Content-Type', 'application/manifest+json; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Vary', 'Host');
    res.status(200).send(JSON.stringify(manifest));
  };

  app.get('/manifest.webmanifest', (req, res) => {
    void serveDynamicStoreManifest(req, res, true);
  });

  app.get('/api/pwa/manifest', (req, res) => {
    void serveDynamicStoreManifest(req, res, false);
  });

  app.post('/api/gemini/chat', chatRateLimiter, async (req, res) => {
    const ai = await getGeminiClientForRequest(req);
    if (!ai) {
      res.status(503).json({
        error: GEMINI_MISSING_KEY_ERROR,
      });
      return;
    }

    const { systemInstruction, messages } = req.body ?? {};
    if (!Array.isArray(messages) || messages.length === 0) {
      res.status(400).json({ error: 'Histórico de mensagens inválido.' });
      return;
    }

    const safeSystemInstruction =
      typeof systemInstruction === 'string'
        ? systemInstruction.trim().slice(0, 8000)
        : '';

    const turns = messages
      .slice(-30)
      .filter(
        (m: unknown): m is { role?: string; text?: string } =>
          Boolean(m && typeof m === 'object')
      )
      .map((m) => {
        const text = String(m.text || '').trim().slice(0, 4000);
        if (!text) return null;
        return m.role === 'user'
          ? {
              type: 'user_input' as const,
              content: [{ type: 'text' as const, text }],
            }
          : {
              type: 'model_output' as const,
              content: [{ type: 'text' as const, text }],
            };
      })
      .filter((t): t is NonNullable<typeof t> => t !== null);

    if (turns.length === 0) {
      res.status(400).json({ error: 'Nenhuma mensagem válida enviada.' });
      return;
    }

    try {
      const interaction = await ai.interactions.create({
        model: GEMINI_MODEL,
        system_instruction: safeSystemInstruction || undefined,
        input: turns,
        store: false,
      });

      const reply = interaction.output_text?.trim() || '';
      if (!reply) {
        res.status(502).json({ error: 'Resposta vazia retornada pelo modelo.' });
        return;
      }

      res.json({ reply });
    } catch (err: any) {
      const status =
        typeof err?.status === 'number' && err.status >= 400 && err.status < 600
          ? err.status
          : 500;
      console.error('[gemini/chat]', err?.message || err);
      res.status(status).json({
        error: 'Erro ao processar atendimento com Gemini.',
      });
    }
  });

  app.post('/api/gemini/parse-order', toolsRateLimiter, async (req, res) => {
    const ai = getGeminiClient();
    if (!ai) {
      res.status(503).json({
        error: GEMINI_MISSING_KEY_ERROR,
      });
      return;
    }

    const { rawText, activeProducts, clients, today, tomorrow } = req.body ?? {};
    if (typeof rawText !== 'string' || !rawText.trim()) {
      res.status(400).json({ error: 'Texto do pedido não informado.' });
      return;
    }
    const safeRawText = rawText.trim().slice(0, 10000);

    const safeProducts = Array.isArray(activeProducts)
      ? activeProducts.slice(0, 200).map((p: any) => ({
          id: String(p?.id || ''),
          nome: p?.variacao ? `${p?.nome || ''} (${p.variacao})` : String(p?.nome || ''),
          preco_venda: Number(p?.preco_venda) || 0,
          tipo_produto: String(p?.tipo_produto || 'raiz'),
          quantidade_por_kit: Number(p?.quantidade_por_kit) || 1,
        }))
      : [];

    const safeClients = Array.isArray(clients)
      ? clients.slice(0, 250).map((c: any) => ({
          id: String(c?.id || ''),
          nome: String(c?.nome || ''),
          telefone: String(c?.telefone || ''),
          endereco: String(c?.endereco || ''),
          bairro: String(c?.bairro || ''),
        }))
      : [];

    const saoPauloNow = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'America/Sao_Paulo',
    }).format(new Date());
    const refToday =
      typeof today === 'string' && today.trim() ? today.trim() : saoPauloNow;
    const refTomorrow =
      typeof tomorrow === 'string' && tomorrow.trim()
        ? tomorrow.trim()
        : (() => {
            const [y, m, d] = refToday.split('-').map(Number);
            const dt = new Date(y, (m || 1) - 1, (d || 1) + 1);
            return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
          })();

    const systemPrompt = `Você é um extrator estruturado de pedidos de WhatsApp para um sistema comercial.
Data de hoje (referência local): ${refToday}
Data de amanhã: ${refTomorrow}

CATÁLOGO DE PRODUTOS ATIVOS (JSON):
${JSON.stringify(safeProducts)}

CLIENTES CADASTRADOS (JSON):
${JSON.stringify(safeClients)}

REGRAS OBRIGATÓRIAS:
1. Retorne ESTRITAMENTE um único objeto JSON válido, sem texto extra nem markdown.
2. Formato exato do JSON:
{
  "cliente_id_existente": "UUID do cliente ou string vazia",
  "cliente_nome": "Nome extraído",
  "cliente_telefone": "Telefone extraído ou string vazia",
  "endereco": "Rua, número e complemento/bairro extraídos",
  "bairro": "Bairro extraído ou string vazia",
  "produto_id": "UUID do produto/kit mais compatível do catálogo ou string vazia",
  "quantidade_itens": 1,
  "valor_produtos": 100.00,
  "taxa_entrega": 10.00,
  "forma_pagamento": "pix | dinheiro | cartao | fiado | nao_informado",
  "data_entrega_iso": "YYYY-MM-DD ou string vazia",
  "observacoes_entrega": "Ex: Entrega: amanhã após 17h30"
}
3. REGRA CRÍTICA PARA KITS: Se o texto disser algo como "Produto: Kit 04 Galinhas Caipiras" e "Quantidade: 4 galinhas" (indicando a quantidade de itens dentro do kit) e o "Valor dos produtos" for R$ 100,00 (igual a 1x o preco_venda do Kit 04), você DEVE retornar "quantidade_itens": 1 (1 unidade do Kit), e NÃO 4! Confira sempre pelo preco_venda e quantidade_por_kit.
4. Para data_entrega_iso: se o texto disser "amanhã", use "${refTomorrow}". Se disser "hoje", use "${refToday}". Se não mencionar data, use "".
5. Em observacoes_entrega, preserve detalhes úteis de horário/agendamento/troco (ex.: "Entrega: amanhã após 17h30").`;

    try {
      const interaction = await ai.interactions.create({
        model: GEMINI_MODEL,
        system_instruction: systemPrompt,
        input: `Extraia os dados estruturados deste resumo de pedido:\n\n${safeRawText}`,
        store: false,
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: {
            type: 'object',
            properties: {
              cliente_id_existente: { type: 'string' },
              cliente_nome: { type: 'string' },
              cliente_telefone: { type: 'string' },
              endereco: { type: 'string' },
              bairro: { type: 'string' },
              produto_id: { type: 'string' },
              quantidade_itens: { type: 'number' },
              valor_produtos: { type: 'number' },
              taxa_entrega: { type: 'number' },
              forma_pagamento: { type: 'string' },
              data_entrega_iso: { type: 'string' },
              observacoes_entrega: { type: 'string' },
            },
            required: [
              'cliente_nome',
              'cliente_telefone',
              'endereco',
              'bairro',
              'quantidade_itens',
              'valor_produtos',
              'taxa_entrega',
              'forma_pagamento',
              'observacoes_entrega',
            ],
          },
        },
      });

      const rawOutput = interaction.output_text?.trim() || '';
      if (!rawOutput) {
        res.status(502).json({ error: 'Resposta vazia na extração do pedido.' });
        return;
      }

      const parsed = JSON.parse(rawOutput);
      res.json({ parsed });
    } catch (err: any) {
      const status =
        typeof err?.status === 'number' && err.status >= 400 && err.status < 600
          ? err.status
          : 500;
      console.error('[gemini/parse-order]', err?.message || err);
      res.status(status).json({
        error: 'Erro ao interpretar pedido com Gemini.',
      });
    }
  });

  app.post('/api/saas/owner-password', toolsRateLimiter, async (req, res) => {
    const supabaseUrlEnv = (
      process.env.SUPABASE_URL ||
      process.env.VITE_SUPABASE_URL ||
      ''
    )
      .trim()
      .replace(/\/+$/, '');
    const serviceRoleKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
    const anonKey = (
      process.env.SUPABASE_ANON_KEY ||
      process.env.VITE_SUPABASE_ANON_KEY ||
      ''
    ).trim();

    if (!supabaseUrlEnv || !serviceRoleKey) {
      res.status(200).json({
        ok: false,
        fallback: true,
        reason: 'service_role_missing',
        error: 'Chave administrativa do Supabase não configurada neste servidor.',
      });
      return;
    }

    const authHeader = String(req.headers.authorization || '');
    const bearerToken = authHeader.startsWith('Bearer ')
      ? authHeader.slice(7).trim()
      : '';
    if (!bearerToken) {
      res.status(401).json({ ok: false, error: 'Sessão não autenticada.' });
      return;
    }

    const {
      empresaId,
      ownerTeamId,
      ownerAuthUserId,
      ownerEmail,
      ownerName,
      newPassword,
      setForceChange = true,
    } = req.body ?? {};

    const cleanEmail = String(ownerEmail || '').trim().toLowerCase();
    const cleanPassword = String(newPassword || '');
    const cleanEmpresaId = String(empresaId || '').trim();
    const cleanOwnerTeamId = ownerTeamId ? String(ownerTeamId).trim() : '';
    const cleanOwnerAuthId = ownerAuthUserId ? String(ownerAuthUserId).trim() : '';
    const cleanOwnerName = String(ownerName || '').trim().slice(0, 120);

    if (!cleanEmpresaId || !cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      res.status(400).json({
        ok: false,
        error: 'Informe uma empresa e um e-mail de acesso válido.',
      });
      return;
    }
    if (cleanPassword.length < 6 || cleanPassword.length > 128) {
      res.status(400).json({
        ok: false,
        error: 'A senha deve ter entre 6 e 128 caracteres.',
      });
      return;
    }

    const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    if (!UUID_RE.test(cleanEmpresaId)) {
      res.status(400).json({ ok: false, error: 'Identificador de empresa inválido.' });
      return;
    }
    if (cleanOwnerTeamId && !UUID_RE.test(cleanOwnerTeamId)) {
      res.status(400).json({ ok: false, error: 'Identificador do usuário inválido.' });
      return;
    }
    if (cleanOwnerAuthId && !UUID_RE.test(cleanOwnerAuthId)) {
      res.status(400).json({ ok: false, error: 'Identificador Auth inválido.' });
      return;
    }

    const adminHeaders = {
      apikey: serviceRoleKey,
      Authorization: `Bearer ${serviceRoleKey}`,
      'Content-Type': 'application/json',
    };

    try {
      // 1. Validar token do chamador no Supabase Auth
      const callerRes = await fetch(`${supabaseUrlEnv}/auth/v1/user`, {
        headers: {
          apikey: anonKey || serviceRoleKey,
          Authorization: `Bearer ${bearerToken}`,
        },
      });
      if (!callerRes.ok) {
        res.status(401).json({ ok: false, error: 'Token de sessão inválido ou expirado.' });
        return;
      }
      const callerAuth = (await callerRes.json()) as { id?: string };
      const callerId = String(callerAuth?.id || '').trim();
      if (!UUID_RE.test(callerId)) {
        res.status(401).json({ ok: false, error: 'Usuário autenticado não identificado.' });
        return;
      }

      // 2. Confirmar que o chamador é super admin ativo em usuarios_equipe
      const callerRowUrl = new URL(`${supabaseUrlEnv}/rest/v1/usuarios_equipe`);
      callerRowUrl.searchParams.set('select', 'id,perfil,ativo,is_super_admin');
      callerRowUrl.searchParams.set('or', `(auth_user_id.eq.${callerId},id.eq.${callerId})`);
      callerRowUrl.searchParams.set('limit', '1');
      const callerRowRes = await fetch(callerRowUrl.toString(), {
        headers: adminHeaders,
      });
      if (!callerRowRes.ok) {
        res.status(403).json({
          ok: false,
          error: 'Não foi possível validar o privilégio de Superadministrador.',
        });
        return;
      }
      const callerRows = (await callerRowRes.json()) as Array<{
        perfil?: string;
        ativo?: boolean;
        is_super_admin?: boolean;
      }>;
      const callerProfile = callerRows?.[0];
      const authorized =
        callerProfile?.ativo === true && callerProfile?.is_super_admin === true;
      if (!authorized) {
        res.status(403).json({
          ok: false,
          error:
            'Apenas o Superadministrador da plataforma pode redefinir senhas de lojistas.',
        });
        return;
      }

      // 3. Localizar usuário existente no Auth (por auth_user_id ou e-mail)
      let targetAuthId = cleanOwnerAuthId || '';
      if (targetAuthId) {
        const getRes = await fetch(
          `${supabaseUrlEnv}/auth/v1/admin/users/${encodeURIComponent(targetAuthId)}`,
          { headers: adminHeaders }
        );
        if (!getRes.ok) {
          targetAuthId = '';
        }
      }

      if (!targetAuthId) {
        const listRes = await fetch(
          `${supabaseUrlEnv}/auth/v1/admin/users?page=1&per_page=1000`,
          { headers: adminHeaders }
        );
        if (listRes.ok) {
          const listJson = (await listRes.json()) as {
            users?: Array<{ id?: string; email?: string }>;
          };
          const matched = (listJson.users || []).find(
            (u) => String(u.email || '').trim().toLowerCase() === cleanEmail
          );
          if (matched?.id) targetAuthId = matched.id;
        }
      }

      let mode: 'updated' | 'created' = 'updated';
      if (targetAuthId) {
        const updRes = await fetch(
          `${supabaseUrlEnv}/auth/v1/admin/users/${encodeURIComponent(targetAuthId)}`,
          {
            method: 'PUT',
            headers: adminHeaders,
            body: JSON.stringify({
              email: cleanEmail,
              password: cleanPassword,
              email_confirm: true,
            }),
          }
        );
        const updBody = await updRes.json().catch(() => ({}));
        if (!updRes.ok) {
          res.status(updRes.status >= 400 && updRes.status < 600 ? updRes.status : 500).json({
            ok: false,
            error:
              (updBody as any)?.msg ||
              (updBody as any)?.message ||
              (updBody as any)?.error_description ||
              'Erro ao atualizar senha no Supabase Auth.',
          });
          return;
        }
        mode = 'updated';
      } else {
        const crtRes = await fetch(`${supabaseUrlEnv}/auth/v1/admin/users`, {
          method: 'POST',
          headers: adminHeaders,
          body: JSON.stringify({
            email: cleanEmail,
            password: cleanPassword,
            email_confirm: true,
            user_metadata: cleanOwnerName ? { name: cleanOwnerName } : undefined,
          }),
        });
        const crtBody = (await crtRes.json().catch(() => ({}))) as any;
        if (!crtRes.ok || !crtBody?.id) {
          res.status(crtRes.status >= 400 && crtRes.status < 600 ? crtRes.status : 500).json({
            ok: false,
            error:
              crtBody?.msg ||
              crtBody?.message ||
              crtBody?.error_description ||
              'Erro ao criar usuário no Supabase Auth.',
          });
          return;
        }
        targetAuthId = String(crtBody.id);
        mode = 'created';
      }

      // 4. Atualizar usuarios_equipe (email, auth_user_id, trocar_senha_primeiro_acesso)
      const patchUrl = new URL(`${supabaseUrlEnv}/rest/v1/usuarios_equipe`);
      if (cleanOwnerTeamId) {
        patchUrl.searchParams.set('id', `eq.${cleanOwnerTeamId}`);
      } else {
        patchUrl.searchParams.set('empresa_id', `eq.${cleanEmpresaId}`);
        patchUrl.searchParams.set('perfil', 'eq.admin');
      }

      const basePatch: Record<string, any> = {
        email: cleanEmail,
        auth_user_id: targetAuthId,
      };
      const fullPatch: Record<string, any> = {
        ...basePatch,
        trocar_senha_primeiro_acesso: setForceChange !== false,
      };

      let flagUpdated = true;
      let patchRes = await fetch(patchUrl.toString(), {
        method: 'PATCH',
        headers: { ...adminHeaders, Prefer: 'return=minimal' },
        body: JSON.stringify(fullPatch),
      });

      if (!patchRes.ok) {
        const errText = await patchRes.text().catch(() => '');
        if (/trocar_senha_primeiro_acesso/i.test(errText)) {
          flagUpdated = false;
          patchRes = await fetch(patchUrl.toString(), {
            method: 'PATCH',
            headers: { ...adminHeaders, Prefer: 'return=minimal' },
            body: JSON.stringify(basePatch),
          });
        }
      }

      if (!patchRes.ok) {
        res.status(200).json({
          ok: true,
          authUpdated: true,
          authUserId: targetAuthId,
          flagUpdated: false,
          emailUpdated: false,
          mode,
          warning:
            'Senha atualizada no Auth, mas houve falha ao atualizar usuarios_equipe.',
        });
        return;
      }

      res.json({
        ok: true,
        authUpdated: true,
        authUserId: targetAuthId,
        flagUpdated,
        emailUpdated: true,
        mode,
      });
    } catch (err: any) {
      console.error('[saas/owner-password]', err?.message || err);
      res.status(500).json({
        ok: false,
        error: 'Erro interno ao atualizar senha do lojista.',
      });
    }
  });


  // ============================================================================
  // AUTENTICAÇÃO "MINHA CONTA" DO CLIENTE — TELEFONE + PIN (SEM SMS)
  // Isolamento multiempresa por empresa_id, hash scrypt com salt único,
  // sessão opaca Bearer (apenas SHA-256 no banco) e proteção anti-força bruta.
  // ============================================================================
  const customerLoginLimiter = createRateLimiter('customer-login', 20);
  const customerRegisterLimiter = createRateLimiter('customer-register', 10);
  const customerPinChangeLimiter = createRateLimiter('customer-pin-change', 10);
  const customerAccountLimiter = createRateLimiter('customer-account', 60);

  const PIN_SCRYPT_N = 16384;
  const PIN_SCRYPT_R = 8;
  const PIN_SCRYPT_P = 1;
  const PIN_SCRYPT_KEYLEN = 64;
  const CUSTOMER_SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
  const PIN_RE = /^\d{6}$/;
  const UUID_RE_PIN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const EMAIL_RE_PIN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

  // Hash dummy pré-computado em memória para uniformizar tempo de resposta quando a conta não existe
  const DUMMY_PIN_HASH = (() => {
    const salt = crypto.randomBytes(16);
    const derived = crypto.scryptSync('000000', salt, PIN_SCRYPT_KEYLEN, {
      N: PIN_SCRYPT_N,
      r: PIN_SCRYPT_R,
      p: PIN_SCRYPT_P,
    });
    return ['scrypt', PIN_SCRYPT_N, PIN_SCRYPT_R, PIN_SCRYPT_P, salt.toString('base64url'), derived.toString('base64url')].join('$');
  })();

  const hashCustomerPin = (pin: string): Promise<string> =>
    new Promise((resolve, reject) => {
      const salt = crypto.randomBytes(16);
      crypto.scrypt(
        pin,
        salt,
        PIN_SCRYPT_KEYLEN,
        { N: PIN_SCRYPT_N, r: PIN_SCRYPT_R, p: PIN_SCRYPT_P },
        (err, derived) => {
          if (err) return reject(err);
          resolve(
            ['scrypt', PIN_SCRYPT_N, PIN_SCRYPT_R, PIN_SCRYPT_P, salt.toString('base64url'), derived.toString('base64url')].join('$')
          );
        }
      );
    });

  const verifyCustomerPin = (pin: string, storedHash: string): Promise<boolean> =>
    new Promise((resolve) => {
      try {
        const parts = String(storedHash || '').split('$');
        if (parts.length !== 6 || parts[0] !== 'scrypt') {
          resolve(false);
          return;
        }
        const n = Number(parts[1]);
        const r = Number(parts[2]);
        const p = Number(parts[3]);
        const salt = Buffer.from(parts[4], 'base64url');
        const expected = Buffer.from(parts[5], 'base64url');
        if (
          !Number.isFinite(n) ||
          !Number.isFinite(r) ||
          !Number.isFinite(p) ||
          salt.length < 8 ||
          expected.length < 16
        ) {
          resolve(false);
          return;
        }
        crypto.scrypt(pin, salt, expected.length, { N: n, r, p }, (err, derived) => {
          if (err || derived.length !== expected.length) {
            resolve(false);
            return;
          }
          resolve(crypto.timingSafeEqual(derived, expected));
        });
      } catch {
        resolve(false);
      }
    });

  const isWeakCustomerPin = (pin: string, phoneDigits: string): boolean => {
    if (!PIN_RE.test(pin)) return true;
    if (/^(\d)\1{5}$/.test(pin)) return true;
    const asc = '012345678901234';
    const desc = '987654321098765';
    if (asc.includes(pin) || desc.includes(pin)) return true;
    const phone = String(phoneDigits || '').replace(/\D/g, '');
    if (phone.length >= 6 && (phone.endsWith(pin) || phone.startsWith(pin))) return true;
    return false;
  };

  const normalizeBrPhoneServer = (raw: string | null | undefined): string => {
    let digits = String(raw || '').replace(/\D/g, '');
    if (digits.startsWith('55') && (digits.length === 12 || digits.length === 13)) {
      digits = digits.slice(2);
    }
    return digits.slice(0, 11);
  };

  const brPhoneKeyServer = (raw: string | null | undefined): string => {
    const norm = normalizeBrPhoneServer(raw);
    if (norm.length === 11 && norm[2] === '9') {
      return norm.slice(0, 2) + norm.slice(3);
    }
    return norm;
  };

  const sha256Hex = (value: string): string =>
    crypto.createHash('sha256').update(value).digest('hex');

  const getClientIpHash = (req: express.Request): string => {
    const forwarded = String(req.headers['x-forwarded-for'] || '')
      .split(',')[0]
      .trim();
    const rawIp = forwarded || req.socket.remoteAddress || 'unknown';
    return sha256Hex(`lojaki-ip:${rawIp}`).slice(0, 32);
  };

  const computeLockoutMinutes = (failedAttempts: number): number => {
    if (failedAttempts >= 12) return 24 * 60;
    if (failedAttempts >= 8) return 60;
    if (failedAttempts >= 5) return 15;
    return 0;
  };

  const formatWaitLabel = (seconds: number): string => {
    const mins = Math.max(1, Math.ceil(seconds / 60));
    if (mins >= 60) {
      const hrs = Math.ceil(mins / 60);
      return hrs === 1 ? '1 hora' : `${hrs} horas`;
    }
    return mins === 1 ? '1 minuto' : `${mins} minutos`;
  };

  const getSupabaseAdminConfig = () => {
    const url = (process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '')
      .trim()
      .replace(/\/+$/, '');
    const serviceRoleKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
    if (!url || !serviceRoleKey) return null;
    return {
      url,
      serviceRoleKey,
      headers: {
        apikey: serviceRoleKey,
        Authorization: `Bearer ${serviceRoleKey}`,
        'Content-Type': 'application/json',
      },
    };
  };

  const isMissingPinMigrationText = (text: string): boolean =>
    /cliente_pin_credenciais|cliente_auth_sessoes|cliente_auth_tentativas|cliente_pin_checar_telefone|cliente_pin_conta_obter|auth_metodo|PGRST205|PGRST202|42P01|42883/i.test(
      text
    );

  const sendPinMigrationOrError = (res: express.Response, errText: string, fallback: string) => {
    if (isMissingPinMigrationText(errText)) {
      res.status(503).json({
        ok: false,
        missingMigration: true,
        error:
          'Estrutura de autenticação por PIN ainda não aplicada no banco. Execute supabase_migracao_fase2_minha_conta_pin.sql no Supabase SQL Editor.',
      });
      return;
    }
    res.status(500).json({ ok: false, error: fallback });
  };

  const resolveActiveEmpresaServer = async (
    cfg: { url: string; headers: Record<string, string> },
    rawSlug: unknown
  ): Promise<{ id: string; slug: string; nome: string } | null> => {
    const slug = sanitizeSlugServer(String(rawSlug || ''));
    if (!slug) return null;
    const empUrl = new URL(`${cfg.url}/rest/v1/empresas`);
    empUrl.searchParams.set('select', 'id,slug,nome');
    empUrl.searchParams.set('slug', `eq.${slug}`);
    empUrl.searchParams.set('excluida_em', 'is.null');
    empUrl.searchParams.set('limit', '1');
    const r = await fetch(empUrl.toString(), { headers: cfg.headers });
    if (!r.ok) return null;
    const rows = (await r.json()) as Array<{ id?: string; slug?: string; nome?: string }>;
    const row = rows?.[0];
    if (!row?.id || !UUID_RE_PIN.test(row.id)) return null;
    return { id: row.id, slug: String(row.slug || slug), nome: String(row.nome || slug) };
  };

  const callServiceRpc = async (
    cfg: { url: string; headers: Record<string, string> },
    fnName: string,
    body: Record<string, unknown>
  ): Promise<{ ok: boolean; status: number; data?: any; errText?: string }> => {
    const r = await fetch(`${cfg.url}/rest/v1/rpc/${fnName}`, {
      method: 'POST',
      headers: cfg.headers,
      body: JSON.stringify(body),
    });
    if (!r.ok) {
      const errText = await r.text().catch(() => '');
      return { ok: false, status: r.status, errText };
    }
    const data = await r.json().catch(() => null);
    return { ok: true, status: r.status, data };
  };

  const parseRpcErrorMessage = (errText: string, fallback: string): string => {
    try {
      const parsed = JSON.parse(errText);
      const msg = String(parsed?.message || '').trim();
      if (msg && msg.length <= 220) return msg;
    } catch {
      // ignora erro não JSON
    }
    return fallback;
  };

  const recordAuthAttempt = async (
    cfg: { url: string; headers: Record<string, string> },
    entry: {
      empresaId: string;
      telefoneChave: string | null;
      ipHash: string;
      acao: 'login' | 'register' | 'pin_change';
      sucesso: boolean;
      motivo?: string | null;
    }
  ) => {
    try {
      await fetch(`${cfg.url}/rest/v1/cliente_auth_tentativas`, {
        method: 'POST',
        headers: { ...cfg.headers, Prefer: 'return=minimal' },
        body: JSON.stringify({
          empresa_id: entry.empresaId,
          telefone_chave: entry.telefoneChave,
          ip_hash: entry.ipHash,
          acao: entry.acao,
          sucesso: entry.sucesso,
          motivo: entry.motivo || null,
        }),
      });
    } catch {
      // não interrompe o fluxo caso o log falhe pontualmente
    }
  };

  const countRecentAuthAttempts = async (
    cfg: { url: string; headers: Record<string, string> },
    params: {
      acao: 'login' | 'register' | 'pin_change';
      windowMinutes: number;
      ipHash?: string;
      empresaId?: string;
      telefoneChave?: string;
      onlyFailed?: boolean;
    }
  ): Promise<number> => {
    const sinceIso = new Date(Date.now() - params.windowMinutes * 60_000).toISOString();
    const u = new URL(`${cfg.url}/rest/v1/cliente_auth_tentativas`);
    u.searchParams.set('select', 'id');
    u.searchParams.set('acao', `eq.${params.acao}`);
    u.searchParams.set('created_at', `gte.${sinceIso}`);
    if (params.onlyFailed) u.searchParams.set('sucesso', 'eq.false');
    if (params.ipHash) u.searchParams.set('ip_hash', `eq.${params.ipHash}`);
    if (params.empresaId) u.searchParams.set('empresa_id', `eq.${params.empresaId}`);
    if (params.telefoneChave) u.searchParams.set('telefone_chave', `eq.${params.telefoneChave}`);
    u.searchParams.set('limit', '50');
    const r = await fetch(u.toString(), { headers: cfg.headers });
    if (!r.ok) return 0;
    const rows = (await r.json().catch(() => [])) as Array<unknown>;
    return Array.isArray(rows) ? rows.length : 0;
  };

  const createCustomerSession = async (
    cfg: { url: string; headers: Record<string, string> },
    empresaId: string,
    contaId: string,
    req: express.Request
  ): Promise<{ token: string; expiresAt: string } | null> => {
    const rawToken = crypto.randomBytes(32).toString('base64url');
    const tokenHash = sha256Hex(rawToken);
    const expiresAt = new Date(Date.now() + CUSTOMER_SESSION_TTL_MS).toISOString();
    const ua = String(req.headers['user-agent'] || '').slice(0, 240) || null;
    const r = await fetch(`${cfg.url}/rest/v1/cliente_auth_sessoes`, {
      method: 'POST',
      headers: { ...cfg.headers, Prefer: 'return=minimal' },
      body: JSON.stringify({
        empresa_id: empresaId,
        conta_id: contaId,
        token_hash: tokenHash,
        ip_hash: getClientIpHash(req),
        user_agent: ua,
        expires_at: expiresAt,
      }),
    });
    if (!r.ok) return null;
    return { token: rawToken, expiresAt };
  };

  const authenticateCustomerBearer = async (
    req: express.Request,
    res: express.Response,
    rawEmpresaSlug: unknown
  ): Promise<{
    cfg: { url: string; serviceRoleKey: string; headers: Record<string, string> };
    empresaId: string;
    contaId: string;
    sessionId: string;
    tokenHash: string;
  } | null> => {
    const cfg = getSupabaseAdminConfig();
    if (!cfg) {
      res.status(503).json({
        ok: false,
        error:
          'Serviço de autenticação indisponível: configure SUPABASE_URL e SUPABASE_SERVICE_ROLE_KEY no servidor.',
      });
      return null;
    }

    const authHeader = String(req.headers.authorization || '');
    const rawToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    if (!rawToken || rawToken.length < 32 || rawToken.length > 256) {
      res.status(401).json({
        ok: false,
        error: 'Sessão não autenticada. Entre com telefone e PIN.',
      });
      return null;
    }

    const empresa = await resolveActiveEmpresaServer(cfg, rawEmpresaSlug);
    if (!empresa) {
      res.status(404).json({ ok: false, error: 'Loja não encontrada.' });
      return null;
    }

    const tokenHash = sha256Hex(rawToken);
    const sUrl = new URL(`${cfg.url}/rest/v1/cliente_auth_sessoes`);
    sUrl.searchParams.set('select', 'id,empresa_id,conta_id,expires_at,revoked_at');
    sUrl.searchParams.set('token_hash', `eq.${tokenHash}`);
    sUrl.searchParams.set('limit', '1');
    const sRes = await fetch(sUrl.toString(), { headers: cfg.headers });
    if (!sRes.ok) {
      const errText = await sRes.text().catch(() => '');
      sendPinMigrationOrError(res, errText, 'Não foi possível validar sua sessão agora.');
      return null;
    }
    const rows = (await sRes.json().catch(() => [])) as Array<{
      id: string;
      empresa_id: string;
      conta_id: string;
      expires_at: string;
      revoked_at: string | null;
    }>;
    const sess = rows?.[0];
    if (
      !sess ||
      sess.revoked_at ||
      !sess.expires_at ||
      Date.parse(sess.expires_at) <= Date.now() ||
      sess.empresa_id !== empresa.id
    ) {
      res.status(401).json({
        ok: false,
        error: 'Sua sessão expirou. Entre novamente com seu telefone e PIN.',
      });
      return null;
    }

    // Atualiza last_seen_at de forma leve (sem bloquear resposta em caso de falha)
    const touchUrl = new URL(`${cfg.url}/rest/v1/cliente_auth_sessoes`);
    touchUrl.searchParams.set('id', `eq.${sess.id}`);
    void fetch(touchUrl.toString(), {
      method: 'PATCH',
      headers: { ...cfg.headers, Prefer: 'return=minimal' },
      body: JSON.stringify({ last_seen_at: new Date().toISOString() }),
    }).catch(() => {});

    return {
      cfg,
      empresaId: empresa.id,
      contaId: sess.conta_id,
      sessionId: sess.id,
      tokenHash,
    };
  };

  // POST /api/customer-auth/login — Autenticação real por Telefone + PIN de 6 dígitos (sem SMS)
  app.post('/api/customer-auth/login', customerLoginLimiter, async (req, res) => {
    const cfg = getSupabaseAdminConfig();
    if (!cfg) {
      res.status(503).json({
        ok: false,
        error:
          'Serviço de autenticação indisponível: configure SUPABASE_URL e SUPABASE_SERVICE_ROLE_KEY no servidor.',
      });
      return;
    }

    const { empresaSlug, phone, pin } = req.body ?? {};
    const normPhone = normalizeBrPhoneServer(phone);
    const phoneKey = brPhoneKeyServer(normPhone);
    const cleanPin = String(pin || '').trim();

    if (normPhone.length < 10) {
      res.status(400).json({ ok: false, error: 'Informe um número de telefone válido com DDD.' });
      return;
    }
    if (!PIN_RE.test(cleanPin)) {
      res.status(400).json({ ok: false, error: 'O PIN deve conter exatamente 6 dígitos numéricos.' });
      return;
    }

    try {
      const empresa = await resolveActiveEmpresaServer(cfg, empresaSlug);
      if (!empresa) {
        res.status(404).json({ ok: false, error: 'Loja não encontrada.' });
        return;
      }

      const ipHash = getClientIpHash(req);
      const recentIpFails = await countRecentAuthAttempts(cfg, {
        acao: 'login',
        windowMinutes: 15,
        ipHash,
        onlyFailed: true,
      });
      if (recentIpFails >= 15) {
        res.status(429).json({
          ok: false,
          retryAfterSeconds: 15 * 60,
          error: 'Muitas tentativas inválidas. Aguarde 15 minutos antes de tentar novamente.',
        });
        return;
      }

      const credUrl = new URL(`${cfg.url}/rest/v1/cliente_pin_credenciais`);
      credUrl.searchParams.set(
        'select',
        'id,empresa_id,conta_id,pin_hash,tentativas_falhas,bloqueado_ate,ativo'
      );
      credUrl.searchParams.set('empresa_id', `eq.${empresa.id}`);
      credUrl.searchParams.set('telefone_chave', `eq.${phoneKey}`);
      credUrl.searchParams.set('limit', '1');

      const credRes = await fetch(credUrl.toString(), { headers: cfg.headers });
      if (!credRes.ok) {
        const errText = await credRes.text().catch(() => '');
        sendPinMigrationOrError(res, errText, 'Não foi possível validar suas credenciais agora.');
        return;
      }
      const creds = (await credRes.json().catch(() => [])) as Array<{
        id: string;
        empresa_id: string;
        conta_id: string;
        pin_hash: string;
        tentativas_falhas: number;
        bloqueado_ate: string | null;
        ativo: boolean;
      }>;
      const cred = creds?.[0];

      if (!cred || !cred.ativo) {
        await verifyCustomerPin(cleanPin, DUMMY_PIN_HASH);
        await recordAuthAttempt(cfg, {
          empresaId: empresa.id,
          telefoneChave: phoneKey,
          ipHash,
          acao: 'login',
          sucesso: false,
          motivo: 'credencial_inexistente',
        });
        res.status(401).json({ ok: false, error: 'Telefone ou PIN inválido.' });
        return;
      }

      // Bloqueio progressivo persistente no banco contra força bruta
      if (cred.bloqueado_ate) {
        const remainingMs = Date.parse(cred.bloqueado_ate) - Date.now();
        if (remainingMs > 0) {
          const retryAfterSeconds = Math.ceil(remainingMs / 1000);
          res.status(429).json({
            ok: false,
            locked: true,
            retryAfterSeconds,
            error: `Acesso temporariamente bloqueado por excesso de tentativas. Tente novamente em ${formatWaitLabel(retryAfterSeconds)}.`,
          });
          return;
        }
      }

      const pinOk = await verifyCustomerPin(cleanPin, cred.pin_hash);
      if (!pinOk) {
        const nextFails = (Number(cred.tentativas_falhas) || 0) + 1;
        const lockMinutes = computeLockoutMinutes(nextFails);
        const lockUntil =
          lockMinutes > 0 ? new Date(Date.now() + lockMinutes * 60_000).toISOString() : null;

        const patchUrl = new URL(`${cfg.url}/rest/v1/cliente_pin_credenciais`);
        patchUrl.searchParams.set('id', `eq.${cred.id}`);
        patchUrl.searchParams.set('empresa_id', `eq.${empresa.id}`);
        await fetch(patchUrl.toString(), {
          method: 'PATCH',
          headers: { ...cfg.headers, Prefer: 'return=minimal' },
          body: JSON.stringify({
            tentativas_falhas: nextFails,
            bloqueado_ate: lockUntil,
            ultimo_erro_em: new Date().toISOString(),
            updated_at: new Date().toISOString(),
          }),
        });

        await recordAuthAttempt(cfg, {
          empresaId: empresa.id,
          telefoneChave: phoneKey,
          ipHash,
          acao: 'login',
          sucesso: false,
          motivo: lockMinutes > 0 ? 'pin_invalido_bloqueado' : 'pin_invalido',
        });

        if (lockMinutes > 0) {
          const retryAfterSeconds = lockMinutes * 60;
          res.status(429).json({
            ok: false,
            locked: true,
            retryAfterSeconds,
            error: `PIN incorreto. Por segurança, seu acesso foi bloqueado por ${formatWaitLabel(retryAfterSeconds)}.`,
          });
          return;
        }

        const remainingBeforeLock = Math.max(0, 5 - nextFails);
        const hint =
          remainingBeforeLock > 0 && remainingBeforeLock <= 2
            ? ` (${remainingBeforeLock} ${remainingBeforeLock === 1 ? 'tentativa restante' : 'tentativas restantes'} antes do bloqueio temporário.)`
            : '';
        res.status(401).json({ ok: false, error: `Telefone ou PIN inválido.${hint}` });
        return;
      }

      // Login válido: zera contador de falhas e atualiza pin_verificado_em
      const nowIso = new Date().toISOString();
      const resetCredUrl = new URL(`${cfg.url}/rest/v1/cliente_pin_credenciais`);
      resetCredUrl.searchParams.set('id', `eq.${cred.id}`);
      resetCredUrl.searchParams.set('empresa_id', `eq.${empresa.id}`);
      await fetch(resetCredUrl.toString(), {
        method: 'PATCH',
        headers: { ...cfg.headers, Prefer: 'return=minimal' },
        body: JSON.stringify({
          tentativas_falhas: 0,
          bloqueado_ate: null,
          ultimo_login_em: nowIso,
          updated_at: nowIso,
        }),
      });

      const contaPatchUrl = new URL(`${cfg.url}/rest/v1/cliente_contas`);
      contaPatchUrl.searchParams.set('id', `eq.${cred.conta_id}`);
      contaPatchUrl.searchParams.set('empresa_id', `eq.${empresa.id}`);
      await fetch(contaPatchUrl.toString(), {
        method: 'PATCH',
        headers: { ...cfg.headers, Prefer: 'return=minimal' },
        body: JSON.stringify({ pin_verificado_em: nowIso, updated_at: nowIso }),
      });

      const accountRes = await callServiceRpc(cfg, 'cliente_pin_conta_obter', {
        p_empresa_id: empresa.id,
        p_conta_id: cred.conta_id,
      });
      if (!accountRes.ok || !accountRes.data) {
        sendPinMigrationOrError(
          res,
          accountRes.errText || '',
          'Não foi possível carregar sua conta agora.'
        );
        return;
      }

      const session = await createCustomerSession(cfg, empresa.id, cred.conta_id, req);
      if (!session) {
        res.status(500).json({ ok: false, error: 'Não foi possível iniciar sua sessão agora.' });
        return;
      }

      await recordAuthAttempt(cfg, {
        empresaId: empresa.id,
        telefoneChave: phoneKey,
        ipHash,
        acao: 'login',
        sucesso: true,
      });

      res.json({
        ok: true,
        token: session.token,
        expiresAt: session.expiresAt,
        account: accountRes.data,
      });
    } catch (err: any) {
      console.error('[customer-auth/login]', err?.message || err);
      res.status(500).json({ ok: false, error: 'Erro interno ao realizar login.' });
    }
  });

  // POST /api/customer-auth/register — Primeiro acesso com Telefone + PIN (sem SMS, sem sequestro de histórico)
  app.post('/api/customer-auth/register', customerRegisterLimiter, async (req, res) => {
    const cfg = getSupabaseAdminConfig();
    if (!cfg) {
      res.status(503).json({
        ok: false,
        error:
          'Serviço de cadastro indisponível: configure SUPABASE_URL e SUPABASE_SERVICE_ROLE_KEY no servidor.',
      });
      return;
    }

    const { empresaSlug, phone, pin, confirmPin, nome, email } = req.body ?? {};
    const normPhone = normalizeBrPhoneServer(phone);
    const phoneKey = brPhoneKeyServer(normPhone);
    const cleanPin = String(pin || '').trim();
    const cleanConfirmPin = String(confirmPin ?? pin ?? '').trim();
    const cleanName = String(nome || '').trim().slice(0, 120);
    const cleanEmail = email ? String(email).trim().toLowerCase().slice(0, 180) : null;

    if (normPhone.length < 10) {
      res.status(400).json({ ok: false, error: 'Informe um número de telefone válido com DDD.' });
      return;
    }
    if (cleanName.length < 2) {
      res.status(400).json({ ok: false, error: 'Informe seu nome completo para criar o acesso.' });
      return;
    }
    if (cleanEmail && !EMAIL_RE_PIN.test(cleanEmail)) {
      res.status(400).json({
        ok: false,
        error: 'Informe um e-mail válido ou deixe o campo em branco.',
      });
      return;
    }
    if (!PIN_RE.test(cleanPin)) {
      res.status(400).json({ ok: false, error: 'O PIN deve conter exatamente 6 dígitos numéricos.' });
      return;
    }
    if (cleanPin !== cleanConfirmPin) {
      res.status(400).json({ ok: false, error: 'A confirmação do PIN não confere.' });
      return;
    }
    if (isWeakCustomerPin(cleanPin, normPhone)) {
      res.status(400).json({
        ok: false,
        error:
          'Escolha um PIN mais seguro (evite números repetidos, sequências como 123456 ou parte do seu telefone).',
      });
      return;
    }

    let createdAuthUserId: string | null = null;
    let createdClienteId: string | null = null;
    let createdContaId: string | null = null;

    const cleanupOnFailure = async () => {
      try {
        if (createdContaId) {
          const delConta = new URL(`${cfg.url}/rest/v1/cliente_contas`);
          delConta.searchParams.set('id', `eq.${createdContaId}`);
          await fetch(delConta.toString(), { method: 'DELETE', headers: cfg.headers });
        }
        if (createdClienteId) {
          const delCliente = new URL(`${cfg.url}/rest/v1/clientes`);
          delCliente.searchParams.set('id', `eq.${createdClienteId}`);
          await fetch(delCliente.toString(), { method: 'DELETE', headers: cfg.headers });
        }
        if (createdAuthUserId) {
          await fetch(`${cfg.url}/auth/v1/admin/users/${createdAuthUserId}`, {
            method: 'DELETE',
            headers: cfg.headers,
          });
        }
      } catch {
        // evita mascarar erro original
      }
    };

    try {
      const empresa = await resolveActiveEmpresaServer(cfg, empresaSlug);
      if (!empresa) {
        res.status(404).json({ ok: false, error: 'Loja não encontrada.' });
        return;
      }

      const ipHash = getClientIpHash(req);
      const recentIpRegs = await countRecentAuthAttempts(cfg, {
        acao: 'register',
        windowMinutes: 60,
        ipHash,
      });
      if (recentIpRegs >= 6) {
        res.status(429).json({
          ok: false,
          retryAfterSeconds: 60 * 60,
          error: 'Muitas tentativas de cadastro neste dispositivo. Aguarde antes de tentar novamente.',
        });
        return;
      }

      const recentPhoneRegs = await countRecentAuthAttempts(cfg, {
        acao: 'register',
        windowMinutes: 60,
        empresaId: empresa.id,
        telefoneChave: phoneKey,
      });
      if (recentPhoneRegs >= 4) {
        res.status(429).json({
          ok: false,
          retryAfterSeconds: 60 * 60,
          error: 'Limite de tentativas atingido para este telefone. Tente novamente mais tarde.',
        });
        return;
      }

      const checkRes = await callServiceRpc(cfg, 'cliente_pin_checar_telefone', {
        p_empresa_id: empresa.id,
        p_telefone: normPhone,
      });
      if (!checkRes.ok || !checkRes.data) {
        sendPinMigrationOrError(
          res,
          checkRes.errText || '',
          'Não foi possível verificar os dados para cadastro agora.'
        );
        return;
      }

      const temContaExistente = Boolean(checkRes.data.tem_conta_existente);
      const qtdClientesLegados = Math.max(0, Number(checkRes.data.qtd_clientes_legados) || 0);

      // Protege contas existentes (legado_sms ou pin_local) — nunca sobrescreve nem assume
      if (temContaExistente) {
        await recordAuthAttempt(cfg, {
          empresaId: empresa.id,
          telefoneChave: phoneKey,
          ipHash,
          acao: 'register',
          sucesso: false,
          motivo: 'conta_existente',
        });
        res.status(409).json({
          ok: false,
          error:
            'Não foi possível criar um novo acesso para este telefone. Se você já possui conta, entre com seu PIN ou fale com a loja para validar seu vínculo.',
        });
        return;
      }

      // Cria identidade técnica no auth.users (preserva FK/RLS sem SMS e sem senha derivada do PIN)
      const internalEmail = `pin-${crypto.randomUUID()}@pin.lojaki.internal`;
      const discardedRandomPassword = crypto.randomBytes(32).toString('base64url');
      const authRes = await fetch(`${cfg.url}/auth/v1/admin/users`, {
        method: 'POST',
        headers: cfg.headers,
        body: JSON.stringify({
          email: internalEmail,
          password: discardedRandomPassword,
          email_confirm: true,
          user_metadata: {
            lojaki_customer_pin: true,
            empresa_id: empresa.id,
          },
        }),
      });
      if (!authRes.ok) {
        res.status(500).json({ ok: false, error: 'Não foi possível criar seu acesso agora.' });
        return;
      }
      const createdAuth = (await authRes.json()) as { id?: string };
      if (!createdAuth?.id || !UUID_RE_PIN.test(createdAuth.id)) {
        res.status(500).json({ ok: false, error: 'Falha ao registrar identidade de acesso.' });
        return;
      }
      createdAuthUserId = createdAuth.id;

      // Regra anti-sequestro: se já existir >= 1 cliente na loja com esse telefone,
      // NÃO vincula automaticamente e NÃO expõe nenhum histórico até revisão administrativa.
      const isPendingReview = qtdClientesLegados >= 1;
      if (!isPendingReview) {
        const clienteRes = await fetch(`${cfg.url}/rest/v1/clientes`, {
          method: 'POST',
          headers: { ...cfg.headers, Prefer: 'return=representation' },
          body: JSON.stringify({
            empresa_id: empresa.id,
            nome: cleanName,
            telefone: normPhone,
            tipo_cliente: 'final',
            taxa_entrega_padrao: 0,
            saldo_devedor: 0,
          }),
        });
        if (!clienteRes.ok) {
          await cleanupOnFailure();
          res.status(500).json({ ok: false, error: 'Não foi possível finalizar seu cadastro agora.' });
          return;
        }
        const clienteRows = (await clienteRes.json().catch(() => [])) as Array<{ id?: string }>;
        createdClienteId = clienteRows?.[0]?.id || null;
        if (!createdClienteId) {
          await cleanupOnFailure();
          res.status(500).json({ ok: false, error: 'Não foi possível finalizar seu cadastro agora.' });
          return;
        }
      }

      const nowIso = new Date().toISOString();
      const contaRes = await fetch(`${cfg.url}/rest/v1/cliente_contas`, {
        method: 'POST',
        headers: { ...cfg.headers, Prefer: 'return=representation' },
        body: JSON.stringify({
          empresa_id: empresa.id,
          auth_user_id: createdAuthUserId,
          cliente_id: isPendingReview ? null : createdClienteId,
          telefone_normalizado: normPhone,
          nome: cleanName,
          email: cleanEmail,
          status_vinculo: isPendingReview ? 'pendente_revisao' : 'vinculado',
          origem_vinculo: isPendingReview ? 'aguardando_revisao' : 'novo_cadastro',
          revisao_motivo: isPendingReview
            ? qtdClientesLegados === 1
              ? 'telefone_ja_cadastrado'
              : 'multiplos_cadastros_mesmo_telefone'
            : null,
          qtd_correspondencias: isPendingReview ? qtdClientesLegados : 1,
          vinculado_em: isPendingReview ? null : nowIso,
          vinculado_por: isPendingReview ? null : createdAuthUserId,
          auth_metodo: 'pin_local',
          pin_verificado_em: nowIso,
          pref_promocoes: false,
          pref_promocoes_em: null,
          pref_atualizacoes_pedido: false,
          pref_atualizacoes_pedido_em: null,
        }),
      });
      if (!contaRes.ok) {
        const errText = await contaRes.text().catch(() => '');
        await cleanupOnFailure();
        sendPinMigrationOrError(res, errText, 'Não foi possível criar sua conta agora.');
        return;
      }
      const contaRows = (await contaRes.json().catch(() => [])) as Array<{ id?: string }>;
      createdContaId = contaRows?.[0]?.id || null;
      if (!createdContaId) {
        await cleanupOnFailure();
        res.status(500).json({ ok: false, error: 'Não foi possível criar sua conta agora.' });
        return;
      }

      const pinHash = await hashCustomerPin(cleanPin);
      const credInsertRes = await fetch(`${cfg.url}/rest/v1/cliente_pin_credenciais`, {
        method: 'POST',
        headers: { ...cfg.headers, Prefer: 'return=minimal' },
        body: JSON.stringify({
          empresa_id: empresa.id,
          conta_id: createdContaId,
          telefone_normalizado: normPhone,
          telefone_chave: phoneKey,
          pin_hash: pinHash,
          pin_algoritmo: 'scrypt',
          pin_definido_em: nowIso,
          pin_atualizado_em: nowIso,
          tentativas_falhas: 0,
          ativo: true,
        }),
      });
      if (!credInsertRes.ok) {
        const errText = await credInsertRes.text().catch(() => '');
        await cleanupOnFailure();
        if (/23505|duplicate key/i.test(errText)) {
          res.status(409).json({
            ok: false,
            error: 'Já existe um acesso cadastrado para este telefone nesta loja.',
          });
          return;
        }
        sendPinMigrationOrError(res, errText, 'Não foi possível salvar seu PIN de acesso.');
        return;
      }

      const accountRes = await callServiceRpc(cfg, 'cliente_pin_conta_obter', {
        p_empresa_id: empresa.id,
        p_conta_id: createdContaId,
      });
      if (!accountRes.ok || !accountRes.data) {
        await cleanupOnFailure();
        res.status(500).json({
          ok: false,
          error: 'Conta criada, mas não foi possível carregá-la agora.',
        });
        return;
      }

      const session = await createCustomerSession(cfg, empresa.id, createdContaId, req);
      if (!session) {
        res.status(500).json({
          ok: false,
          error: 'Conta criada, mas não foi possível iniciar sua sessão.',
        });
        return;
      }

      await recordAuthAttempt(cfg, {
        empresaId: empresa.id,
        telefoneChave: phoneKey,
        ipHash,
        acao: 'register',
        sucesso: true,
        motivo: isPendingReview ? 'pendente_revisao' : 'novo_cadastro',
      });

      res.status(201).json({
        ok: true,
        token: session.token,
        expiresAt: session.expiresAt,
        account: accountRes.data,
      });
    } catch (err: any) {
      await cleanupOnFailure();
      console.error('[customer-auth/register]', err?.message || err);
      res.status(500).json({ ok: false, error: 'Erro interno ao criar sua conta.' });
    }
  });

  // POST /api/customer-auth/logout — Revoga sessão atual no banco
  app.post('/api/customer-auth/logout', customerAccountLimiter, async (req, res) => {
    const cfg = getSupabaseAdminConfig();
    const authHeader = String(req.headers.authorization || '');
    const rawToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    if (cfg && rawToken && rawToken.length >= 32) {
      try {
        const tokenHash = sha256Hex(rawToken);
        const revokeUrl = new URL(`${cfg.url}/rest/v1/cliente_auth_sessoes`);
        revokeUrl.searchParams.set('token_hash', `eq.${tokenHash}`);
        await fetch(revokeUrl.toString(), {
          method: 'PATCH',
          headers: { ...cfg.headers, Prefer: 'return=minimal' },
          body: JSON.stringify({ revoked_at: new Date().toISOString() }),
        });
      } catch {
        // ignora falha transitória de logout
      }
    }
    res.json({ ok: true });
  });

  // POST /api/customer-auth/change-pin — Troca autenticada de PIN (revoga demais sessões)
  app.post('/api/customer-auth/change-pin', customerPinChangeLimiter, async (req, res) => {
    const { empresaSlug, currentPin, newPin, confirmPin } = req.body ?? {};
    const auth = await authenticateCustomerBearer(req, res, empresaSlug);
    if (!auth) return;

    const cleanCurrent = String(currentPin || '').trim();
    const cleanNew = String(newPin || '').trim();
    const cleanConfirm = String(confirmPin ?? newPin ?? '').trim();

    if (!PIN_RE.test(cleanCurrent) || !PIN_RE.test(cleanNew)) {
      res.status(400).json({
        ok: false,
        error: 'Os PINs devem conter exatamente 6 dígitos numéricos.',
      });
      return;
    }
    if (cleanNew !== cleanConfirm) {
      res.status(400).json({ ok: false, error: 'A confirmação do novo PIN não confere.' });
      return;
    }
    if (cleanNew === cleanCurrent) {
      res.status(400).json({ ok: false, error: 'Escolha um novo PIN diferente do atual.' });
      return;
    }

    try {
      const credUrl = new URL(`${auth.cfg.url}/rest/v1/cliente_pin_credenciais`);
      credUrl.searchParams.set(
        'select',
        'id,telefone_normalizado,telefone_chave,pin_hash,tentativas_falhas,bloqueado_ate'
      );
      credUrl.searchParams.set('empresa_id', `eq.${auth.empresaId}`);
      credUrl.searchParams.set('conta_id', `eq.${auth.contaId}`);
      credUrl.searchParams.set('limit', '1');
      const credRes = await fetch(credUrl.toString(), { headers: auth.cfg.headers });
      if (!credRes.ok) {
        const errText = await credRes.text().catch(() => '');
        sendPinMigrationOrError(res, errText, 'Não foi possível verificar seu PIN atual.');
        return;
      }
      const cred = (
        (await credRes.json().catch(() => [])) as Array<{
          id: string;
          telefone_normalizado: string;
          telefone_chave: string;
          pin_hash: string;
          tentativas_falhas: number;
          bloqueado_ate: string | null;
        }>
      )?.[0];
      if (!cred) {
        res.status(404).json({ ok: false, error: 'Credencial não encontrada.' });
        return;
      }

      if (cred.bloqueado_ate && Date.parse(cred.bloqueado_ate) > Date.now()) {
        const retryAfterSeconds = Math.ceil((Date.parse(cred.bloqueado_ate) - Date.now()) / 1000);
        res.status(429).json({
          ok: false,
          locked: true,
          retryAfterSeconds,
          error: `Operação bloqueada temporariamente. Tente novamente em ${formatWaitLabel(retryAfterSeconds)}.`,
        });
        return;
      }

      if (isWeakCustomerPin(cleanNew, cred.telefone_normalizado)) {
        res.status(400).json({
          ok: false,
          error:
            'Escolha um PIN mais seguro (evite números repetidos, sequências como 123456 ou parte do seu telefone).',
        });
        return;
      }

      const ipHash = getClientIpHash(req);
      const validCurrent = await verifyCustomerPin(cleanCurrent, cred.pin_hash);
      if (!validCurrent) {
        const nextFails = (Number(cred.tentativas_falhas) || 0) + 1;
        const lockMinutes = computeLockoutMinutes(nextFails);
        const lockUntil =
          lockMinutes > 0 ? new Date(Date.now() + lockMinutes * 60_000).toISOString() : null;
        const patchUrl = new URL(`${auth.cfg.url}/rest/v1/cliente_pin_credenciais`);
        patchUrl.searchParams.set('id', `eq.${cred.id}`);
        patchUrl.searchParams.set('empresa_id', `eq.${auth.empresaId}`);
        await fetch(patchUrl.toString(), {
          method: 'PATCH',
          headers: { ...auth.cfg.headers, Prefer: 'return=minimal' },
          body: JSON.stringify({
            tentativas_falhas: nextFails,
            bloqueado_ate: lockUntil,
            ultimo_erro_em: new Date().toISOString(),
            updated_at: new Date().toISOString(),
          }),
        });
        await recordAuthAttempt(auth.cfg, {
          empresaId: auth.empresaId,
          telefoneChave: cred.telefone_chave,
          ipHash,
          acao: 'pin_change',
          sucesso: false,
          motivo: 'pin_atual_invalido',
        });
        res.status(lockMinutes > 0 ? 429 : 401).json({
          ok: false,
          error:
            lockMinutes > 0
              ? `PIN atual incorreto. Acesso bloqueado por ${formatWaitLabel(lockMinutes * 60)}.`
              : 'PIN atual incorreto.',
        });
        return;
      }

      const newHash = await hashCustomerPin(cleanNew);
      const nowIso = new Date().toISOString();
      const updUrl = new URL(`${auth.cfg.url}/rest/v1/cliente_pin_credenciais`);
      updUrl.searchParams.set('id', `eq.${cred.id}`);
      updUrl.searchParams.set('empresa_id', `eq.${auth.empresaId}`);
      const updRes = await fetch(updUrl.toString(), {
        method: 'PATCH',
        headers: { ...auth.cfg.headers, Prefer: 'return=minimal' },
        body: JSON.stringify({
          pin_hash: newHash,
          pin_algoritmo: 'scrypt',
          pin_atualizado_em: nowIso,
          tentativas_falhas: 0,
          bloqueado_ate: null,
          updated_at: nowIso,
        }),
      });
      if (!updRes.ok) {
        res.status(500).json({ ok: false, error: 'Não foi possível atualizar seu PIN agora.' });
        return;
      }

      // Revoga todas as outras sessões ativas do cliente
      const revokeOthers = new URL(`${auth.cfg.url}/rest/v1/cliente_auth_sessoes`);
      revokeOthers.searchParams.set('conta_id', `eq.${auth.contaId}`);
      revokeOthers.searchParams.set('empresa_id', `eq.${auth.empresaId}`);
      revokeOthers.searchParams.set('id', `neq.${auth.sessionId}`);
      revokeOthers.searchParams.set('revoked_at', 'is.null');
      void fetch(revokeOthers.toString(), {
        method: 'PATCH',
        headers: { ...auth.cfg.headers, Prefer: 'return=minimal' },
        body: JSON.stringify({ revoked_at: nowIso }),
      }).catch(() => {});

      await recordAuthAttempt(auth.cfg, {
        empresaId: auth.empresaId,
        telefoneChave: cred.telefone_chave,
        ipHash,
        acao: 'pin_change',
        sucesso: true,
      });

      res.json({ ok: true });
    } catch (err: any) {
      console.error('[customer-auth/change-pin]', err?.message || err);
      res.status(500).json({ ok: false, error: 'Erro interno ao alterar o PIN.' });
    }
  });

  // GET /api/customer-account
  app.get('/api/customer-account', customerAccountLimiter, async (req, res) => {
    const auth = await authenticateCustomerBearer(req, res, req.query.empresaSlug);
    if (!auth) return;
    const rpc = await callServiceRpc(auth.cfg, 'cliente_pin_conta_obter', {
      p_empresa_id: auth.empresaId,
      p_conta_id: auth.contaId,
    });
    if (!rpc.ok || !rpc.data) {
      sendPinMigrationOrError(res, rpc.errText || '', 'Não foi possível carregar sua conta agora.');
      return;
    }
    res.json({ ok: true, data: rpc.data });
  });

  // PUT /api/customer-account/profile
  app.put('/api/customer-account/profile', customerAccountLimiter, async (req, res) => {
    const { empresaSlug, nome, email } = req.body ?? {};
    const auth = await authenticateCustomerBearer(req, res, empresaSlug);
    if (!auth) return;
    const rpc = await callServiceRpc(auth.cfg, 'cliente_pin_atualizar_perfil', {
      p_empresa_id: auth.empresaId,
      p_conta_id: auth.contaId,
      p_nome: String(nome || '').trim().slice(0, 120),
      p_email: email ? String(email).trim().slice(0, 180) : null,
    });
    if (!rpc.ok || !rpc.data) {
      const msg = parseRpcErrorMessage(rpc.errText || '', 'Não foi possível salvar seus dados.');
      res.status(rpc.status === 400 ? 400 : 500).json({
        ok: false,
        missingMigration: isMissingPinMigrationText(rpc.errText || ''),
        error: msg,
      });
      return;
    }
    res.json({ ok: true, data: rpc.data });
  });

  // POST /api/customer-account/addresses
  app.post('/api/customer-account/addresses', customerAccountLimiter, async (req, res) => {
    const body = req.body ?? {};
    const auth = await authenticateCustomerBearer(req, res, body.empresaSlug);
    if (!auth) return;
    if (body.id && !UUID_RE_PIN.test(String(body.id))) {
      res.status(400).json({ ok: false, error: 'Identificador de endereço inválido.' });
      return;
    }
    const rpc = await callServiceRpc(auth.cfg, 'cliente_pin_salvar_endereco', {
      p_empresa_id: auth.empresaId,
      p_conta_id: auth.contaId,
      p_endereco_id: body.id || null,
      p_apelido: body.apelido ? String(body.apelido).trim().slice(0, 40) : null,
      p_cep: body.cep ? String(body.cep).trim().slice(0, 12) : null,
      p_endereco: String(body.endereco || '').trim().slice(0, 180),
      p_numero: String(body.numero || '').trim().slice(0, 40),
      p_complemento: body.complemento ? String(body.complemento).trim().slice(0, 120) : null,
      p_bairro: String(body.bairro || '').trim().slice(0, 120),
      p_cidade: String(body.cidade || '').trim().slice(0, 120),
      p_estado: body.estado ? String(body.estado).trim().toUpperCase().slice(0, 2) : null,
      p_ponto_referencia: body.ponto_referencia
        ? String(body.ponto_referencia).trim().slice(0, 180)
        : null,
      p_observacoes: body.observacoes ? String(body.observacoes).trim().slice(0, 280) : null,
      p_principal: Boolean(body.principal),
    });
    if (!rpc.ok || !rpc.data) {
      res.status(rpc.status === 400 ? 400 : 500).json({
        ok: false,
        missingMigration: isMissingPinMigrationText(rpc.errText || ''),
        error: parseRpcErrorMessage(rpc.errText || '', 'Não foi possível salvar o endereço.'),
      });
      return;
    }
    res.json({ ok: true, data: rpc.data });
  });

  // POST /api/customer-account/addresses/:id/primary
  app.post('/api/customer-account/addresses/:id/primary', customerAccountLimiter, async (req, res) => {
    const auth = await authenticateCustomerBearer(req, res, req.body?.empresaSlug);
    if (!auth) return;
    const enderecoId = String(req.params.id || '');
    if (!UUID_RE_PIN.test(enderecoId)) {
      res.status(400).json({ ok: false, error: 'Identificador de endereço inválido.' });
      return;
    }
    const rpc = await callServiceRpc(auth.cfg, 'cliente_pin_definir_endereco_principal', {
      p_empresa_id: auth.empresaId,
      p_conta_id: auth.contaId,
      p_endereco_id: enderecoId,
    });
    if (!rpc.ok || !rpc.data) {
      res.status(rpc.status === 400 ? 400 : 500).json({
        ok: false,
        missingMigration: isMissingPinMigrationText(rpc.errText || ''),
        error: parseRpcErrorMessage(
          rpc.errText || '',
          'Não foi possível definir o endereço principal.'
        ),
      });
      return;
    }
    res.json({ ok: true, data: rpc.data });
  });

  // DELETE /api/customer-account/addresses/:id
  app.delete('/api/customer-account/addresses/:id', customerAccountLimiter, async (req, res) => {
    const auth = await authenticateCustomerBearer(req, res, req.query.empresaSlug);
    if (!auth) return;
    const enderecoId = String(req.params.id || '');
    if (!UUID_RE_PIN.test(enderecoId)) {
      res.status(400).json({ ok: false, error: 'Identificador de endereço inválido.' });
      return;
    }
    const rpc = await callServiceRpc(auth.cfg, 'cliente_pin_remover_endereco', {
      p_empresa_id: auth.empresaId,
      p_conta_id: auth.contaId,
      p_endereco_id: enderecoId,
    });
    if (!rpc.ok || !rpc.data) {
      res.status(rpc.status === 400 ? 400 : 500).json({
        ok: false,
        missingMigration: isMissingPinMigrationText(rpc.errText || ''),
        error: parseRpcErrorMessage(rpc.errText || '', 'Não foi possível remover o endereço.'),
      });
      return;
    }
    res.json({ ok: true, data: rpc.data });
  });

  // PUT /api/customer-account/preferences
  app.put('/api/customer-account/preferences', customerAccountLimiter, async (req, res) => {
    const { empresaSlug, prefPromocoes, prefAtualizacoesPedido } = req.body ?? {};
    const auth = await authenticateCustomerBearer(req, res, empresaSlug);
    if (!auth) return;
    const rpc = await callServiceRpc(auth.cfg, 'cliente_pin_salvar_preferencias', {
      p_empresa_id: auth.empresaId,
      p_conta_id: auth.contaId,
      p_pref_promocoes: Boolean(prefPromocoes),
      p_pref_atualizacoes_pedido: Boolean(prefAtualizacoesPedido),
    });
    if (!rpc.ok || !rpc.data) {
      res.status(500).json({
        ok: false,
        missingMigration: isMissingPinMigrationText(rpc.errText || ''),
        error: parseRpcErrorMessage(
          rpc.errText || '',
          'Não foi possível salvar suas preferências.'
        ),
      });
      return;
    }
    res.json({ ok: true, data: rpc.data });
  });

  // GET /api/customer-account/orders
  app.get('/api/customer-account/orders', customerAccountLimiter, async (req, res) => {
    const auth = await authenticateCustomerBearer(req, res, req.query.empresaSlug);
    if (!auth) return;
    const rpc = await callServiceRpc(auth.cfg, 'cliente_pin_meus_pedidos', {
      p_empresa_id: auth.empresaId,
      p_conta_id: auth.contaId,
    });
    if (!rpc.ok) {
      sendPinMigrationOrError(res, rpc.errText || '', 'Não foi possível carregar seus pedidos.');
      return;
    }
    res.json({ ok: true, data: Array.isArray(rpc.data) ? rpc.data : [] });
  });


  // ============================================================================
  // MÓDULO 1 — CENTRAL DE INTEGRAÇÕES (GOOGLE GEMINI COM COFRE AES-256-GCM)
  // MÓDULO 2 & 3 — GESTÃO COMPLETA DA EQUIPE, RBAC, CREDENCIAIS & AUDITORIA
  // ============================================================================
  const integrationLimiter = createRateLimiter('integrations', 20);
  const teamLimiter = createRateLimiter('team-admin', 40);

  const ALL_GRANULAR_KEYS_SERVER = new Set([
    'dashboard.indicadores', 'dashboard.relatorios',
    'clientes.visualizar', 'clientes.cadastrar', 'clientes.editar', 'clientes.excluir', 'clientes.historico',
    'pedidos.visualizar', 'pedidos.criar', 'pedidos.editar', 'pedidos.cancelar', 'pedidos.alterar_status', 'pedidos.confirmar_pagamento',
    'produtos.visualizar', 'produtos.cadastrar', 'produtos.editar', 'produtos.alterar_precos', 'produtos.gerenciar_estoque', 'produtos.excluir',
    'entregas.visualizar', 'entregas.criar', 'entregas.atribuir_entregador', 'entregas.alterar_status', 'entregas.confirmar_entrega', 'entregas.ver_dados_execucao',
    'financeiro.visualizar', 'financeiro.registrar_receitas', 'financeiro.registrar_despesas', 'financeiro.consultar_movimentacoes', 'financeiro.contas_receber', 'financeiro.relatorios', 'financeiro.editar_lancamentos', 'financeiro.estornar_lancamentos',
    'equipe.visualizar', 'equipe.cadastrar', 'equipe.editar', 'equipe.permissoes', 'equipe.bloquear', 'equipe.redefinir_credenciais',
    'configuracoes.visualizar', 'configuracoes.editar_empresa', 'configuracoes.integracoes', 'configuracoes.aparencia',
  ]);

  const LEGACY_MAP_SERVER: Record<string, string[]> = {
    'dashboard.indicadores': ['ver_dashboard'],
    'dashboard.relatorios': ['ver_dashboard', 'ver_historico_geral'],
    'clientes.visualizar': ['ver_todos_clientes'],
    'clientes.cadastrar': ['cadastrar_clientes'],
    'clientes.editar': ['editar_clientes', 'gerenciar_clientes'],
    'clientes.excluir': ['excluir_clientes'],
    'clientes.historico': ['ver_todos_clientes', 'ver_historico_geral'],
    'pedidos.visualizar': ['criar_pedidos', 'editar_pedidos'],
    'pedidos.criar': ['criar_pedidos', 'gerenciar_pedidos'],
    'pedidos.editar': ['editar_pedidos', 'gerenciar_pedidos'],
    'pedidos.cancelar': ['excluir_pedidos', 'excluir_pedido_finalizado'],
    'pedidos.alterar_status': ['mudar_status_entrega', 'alterar_status_pedido'],
    'pedidos.confirmar_pagamento': ['ver_financeiro', 'editar_pedidos'],
    'produtos.visualizar': ['ver_produtos'],
    'produtos.cadastrar': ['editar_produtos_estoque', 'gerenciar_produtos'],
    'produtos.editar': ['editar_produtos_estoque', 'gerenciar_produtos'],
    'produtos.alterar_precos': ['editar_produtos_estoque'],
    'produtos.gerenciar_estoque': ['editar_produtos_estoque'],
    'produtos.excluir': ['editar_produtos_estoque'],
    'entregas.alterar_status': ['mudar_status_entrega', 'alterar_status_pedido'],
    'entregas.confirmar_entrega': ['mudar_status_entrega'],
    'financeiro.visualizar': ['ver_financeiro'],
    'financeiro.registrar_despesas': ['lancar_despesas'],
    'financeiro.consultar_movimentacoes': ['ver_financeiro'],
    'financeiro.contas_receber': ['gerenciar_fiado_revenda', 'ver_financeiro'],
    'financeiro.relatorios': ['ver_financeiro'],
    'equipe.visualizar': ['gerenciar_equipe'],
    'equipe.cadastrar': ['gerenciar_equipe'],
    'equipe.editar': ['gerenciar_equipe'],
    'equipe.permissoes': ['gerenciar_equipe'],
    'equipe.bloquear': ['gerenciar_equipe'],
    'equipe.redefinir_credenciais': ['gerenciar_equipe'],
    'configuracoes.visualizar': ['acessar_configuracoes'],
    'configuracoes.editar_empresa': ['gerenciar_configuracoes'],
    'configuracoes.integracoes': ['gerenciar_configuracoes'],
    'configuracoes.aparencia': ['gerenciar_configuracoes'],
  };

  const getVaultMasterKey = (): Buffer | null => {
    const raw = (process.env.INTEGRATIONS_ENCRYPTION_KEY || '').trim();
    if (!raw || raw.length < 16) return null;
    return crypto.createHash('sha256').update(raw).digest();
  };

  const encryptSecret = (plainText: string): string | null => {
    const key = getVaultMasterKey();
    if (!key) return null;
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
    const encrypted = Buffer.concat([cipher.update(plainText, 'utf8'), cipher.final()]);
    const tag = cipher.getAuthTag();
    return ['v1', iv.toString('base64url'), tag.toString('base64url'), encrypted.toString('base64url')].join(':');
  };

  const decryptSecret = (payload: string | null | undefined): string | null => {
    const key = getVaultMasterKey();
    if (!key || !payload) return null;
    try {
      const parts = String(payload).split(':');
      if (parts.length !== 4 || parts[0] !== 'v1') return null;
      const iv = Buffer.from(parts[1], 'base64url');
      const tag = Buffer.from(parts[2], 'base64url');
      const ct = Buffer.from(parts[3], 'base64url');
      const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
      decipher.setAuthTag(tag);
      const out = Buffer.concat([decipher.update(ct), decipher.final()]);
      return out.toString('utf8');
    } catch {
      return null;
    }
  };

  const maskApiKeyHint = (key: string): string => {
    const clean = String(key || '').trim();
    if (clean.length <= 4) return '••••';
    return `••••${clean.slice(-4)}`;
  };

  const sanitizeGranularPerms = (raw: unknown): Record<string, boolean> => {
    const out: Record<string, boolean> = {};
    if (!raw || typeof raw !== 'object') return out;
    const rec = raw as Record<string, unknown>;
    for (const k of ALL_GRANULAR_KEYS_SERVER) {
      out[k] = Boolean(rec[k]);
    }
    return out;
  };

  const granularToLegacyColumns = (perms: Record<string, boolean>): Record<string, boolean> => ({
    ver_dashboard: Boolean(perms['dashboard.indicadores'] || perms['dashboard.relatorios']),
    ver_financeiro: Boolean(
      perms['financeiro.visualizar'] || perms['financeiro.consultar_movimentacoes'] || perms['financeiro.relatorios']
    ),
    lancar_despesas: Boolean(perms['financeiro.registrar_despesas']),
    ver_todos_clientes: Boolean(perms['clientes.visualizar']),
    cadastrar_clientes: Boolean(perms['clientes.cadastrar']),
    editar_clientes: Boolean(perms['clientes.editar']),
    excluir_clientes: Boolean(perms['clientes.excluir']),
    gerenciar_fiado_revenda: Boolean(perms['financeiro.contas_receber']),
    criar_pedidos: Boolean(perms['pedidos.criar']),
    editar_pedidos: Boolean(perms['pedidos.editar']),
    excluir_pedidos: Boolean(perms['pedidos.cancelar']),
    mudar_status_entrega: Boolean(perms['entregas.alterar_status'] || perms['entregas.confirmar_entrega']),
    ver_historico_geral: Boolean(perms['clientes.historico'] || perms['dashboard.relatorios']),
    ver_produtos: Boolean(perms['produtos.visualizar']),
    editar_produtos_estoque: Boolean(perms['produtos.editar'] || perms['produtos.gerenciar_estoque']),
    gerenciar_equipe: Boolean(perms['equipe.cadastrar'] || perms['equipe.permissoes'] || perms['equipe.bloquear']),
    acessar_configuracoes: Boolean(perms['configuracoes.visualizar']),
    gerenciar_configuracoes: Boolean(
      perms['configuracoes.editar_empresa'] || perms['configuracoes.integracoes'] || perms['configuracoes.aparencia']
    ),
    gerenciar_produtos: Boolean(perms['produtos.cadastrar'] || perms['produtos.editar']),
    gerenciar_clientes: Boolean(perms['clientes.cadastrar'] || perms['clientes.editar']),
    gerenciar_pedidos: Boolean(perms['pedidos.criar'] || perms['pedidos.editar']),
    alterar_status_pedido: Boolean(perms['pedidos.alterar_status']),
    excluir_pedido_finalizado: Boolean(perms['pedidos.cancelar']),
  });

  const isMissingFase3MigrationText = (text: string): boolean =>
    /empresa_integracoes_seguras|equipe_perfis_modelo|equipe_auditoria|permissoes_granulares|status_acesso|PGRST205|PGRST202|42P01|42703/i.test(
      text
    );

  const memberHasServerPerm = (member: Record<string, any>, perm: string): boolean => {
    if (!member || member.ativo !== true) return false;
    if (member.status_acesso === 'bloqueado' || member.status_acesso === 'inativo') return false;
    if (member.is_super_admin === true) return true;
    const g = member.permissoes_granulares;
    if (g && typeof g === 'object' && typeof g[perm] === 'boolean') {
      return g[perm];
    }
    if (member.perfil === 'admin') return true;
    const legacyCols = LEGACY_MAP_SERVER[perm] || [];
    return legacyCols.some((c) => member[c] === true);
  };

  const recordTeamAudit = async (
    cfg: { url: string; headers: Record<string, string> },
    entry: {
      empresaId: string;
      usuarioAlvoId?: string | null;
      usuarioAlvoNome?: string | null;
      autorId?: string | null;
      autorNome: string;
      acao: string;
      resumo: string;
      detalhes?: Record<string, unknown>;
    }
  ) => {
    try {
      await fetch(`${cfg.url}/rest/v1/equipe_auditoria`, {
        method: 'POST',
        headers: { ...cfg.headers, Prefer: 'return=minimal' },
        body: JSON.stringify({
          empresa_id: entry.empresaId,
          usuario_alvo_id: entry.usuarioAlvoId || null,
          usuario_alvo_nome: entry.usuarioAlvoNome || null,
          autor_id: entry.autorId || null,
          autor_nome: entry.autorNome,
          acao: entry.acao,
          resumo: entry.resumo,
          detalhes: entry.detalhes || {},
        }),
      });
    } catch {
      // não interrompe o fluxo principal caso auditoria ainda não esteja aplicada
    }
  };

  const getSupabaseAnonKeyServer = () =>
    (process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY || '').trim();

  const requireTeamAuth = async (
    req: express.Request,
    res: express.Response,
    opts: {
      requiredPerms?: string[];
      requestedEmpresaId?: unknown;
      allowWithoutServiceRole?: boolean;
    } = {}
  ): Promise<{
    cfg: { url: string; serviceRoleKey: string; headers: Record<string, string> };
    callerAuthId: string;
    caller: Record<string, any>;
    isSuperAdmin: boolean;
    targetEmpresaId: string;
  } | null> => {
    const cfg = getSupabaseAdminConfig();
    if (!cfg) {
      res.status(503).json({
        ok: false,
        serviceRoleMissing: true,
        error:
          'Chave administrativa SUPABASE_SERVICE_ROLE_KEY não configurada neste servidor. Configure as variáveis no ambiente de hospedagem.',
      });
      return null;
    }

    const authHeader = String(req.headers.authorization || '');
    const bearer = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    if (!bearer) {
      res.status(401).json({ ok: false, error: 'Sessão não autenticada.' });
      return null;
    }

    const validateBearerWithSupabase = async (apiKeyToUse: string) => {
      const response = await fetch(`${cfg.url}/auth/v1/user`, {
        headers: { apikey: apiKeyToUse, Authorization: `Bearer ${bearer}` },
      });
      const bodyText = response.ok ? '' : await response.text().catch(() => '');
      return { response, bodyText };
    };

    const anonKey = getSupabaseAnonKeyServer();
    let authCheck = await validateBearerWithSupabase(anonKey || cfg.serviceRoleKey);
    const isApiKeyRejection = (status: number, text: string) =>
      (status === 401 || status === 403) && /invalid api key|no api key|apikey/i.test(text);

    // Se a anon key do servidor estiver ausente/desatualizada e a service role key estiver válida,
    // revalida o mesmo token JWT do usuário usando a service role key apenas no cabeçalho apikey.
    if (
      !authCheck.response.ok &&
      anonKey &&
      anonKey !== cfg.serviceRoleKey &&
      isApiKeyRejection(authCheck.response.status, authCheck.bodyText)
    ) {
      authCheck = await validateBearerWithSupabase(cfg.serviceRoleKey);
    }

    if (!authCheck.response.ok) {
      const errStatus = authCheck.response.status;
      const errText = authCheck.bodyText;

      if (isApiKeyRejection(errStatus, errText)) {
        res.status(503).json({
          ok: false,
          serverConfigError: true,
          error:
            'Chave do Supabase inválida ou incompatível no servidor. Verifique SUPABASE_URL, SUPABASE_ANON_KEY e SUPABASE_SERVICE_ROLE_KEY.',
        });
        return null;
      }

      // Apenas para diagnóstico de erro após a rejeição pelo Supabase Auth (nunca para autenticar).
      try {
        const jwtParts = bearer.split('.');
        if (jwtParts.length === 3) {
          const payload = JSON.parse(
            Buffer.from(jwtParts[1], 'base64url').toString('utf8')
          ) as { iss?: string };
          if (payload?.iss) {
            const issuerOrigin = new URL(payload.iss).origin;
            const serverOrigin = new URL(cfg.url).origin;
            if (issuerOrigin !== serverOrigin) {
              res.status(503).json({
                ok: false,
                serverConfigError: true,
                error:
                  'A sessão atual pertence a outro projeto Supabase. Verifique se SUPABASE_URL e VITE_SUPABASE_URL apontam para o mesmo projeto.',
              });
              return null;
            }
          }
        }
      } catch {
        // ignora erro de leitura diagnóstica do payload
      }

      res.status(401).json({
        ok: false,
        tokenExpired: true,
        error: 'Token de sessão inválido ou expirado.',
      });
      return null;
    }

    const authUser = (await authCheck.response.json().catch(() => null)) as { id?: string } | null;
    const callerAuthId = String(authUser?.id || '').trim();
    if (!UUID_RE_PIN.test(callerAuthId)) {
      res.status(401).json({ ok: false, error: 'Usuário autenticado inválido.' });
      return null;
    }

    const uUrl = new URL(`${cfg.url}/rest/v1/usuarios_equipe`);
    uUrl.searchParams.set('select', '*');
    uUrl.searchParams.set('or', `(auth_user_id.eq.${callerAuthId},id.eq.${callerAuthId})`);
    uUrl.searchParams.set('limit', '2');
    const uRes = await fetch(uUrl.toString(), { headers: cfg.headers });
    if (!uRes.ok) {
      res.status(500).json({ ok: false, error: 'Não foi possível validar o perfil da equipe.' });
      return null;
    }
    const rows = (await uRes.json().catch(() => [])) as Array<Record<string, any>>;
    const caller = rows.find((r) => r.ativo === true) || rows[0];
    if (!caller || caller.ativo !== true || caller.status_acesso === 'bloqueado' || caller.status_acesso === 'inativo') {
      res.status(403).json({ ok: false, error: 'Sua conta está inativa ou bloqueada.' });
      return null;
    }

    const isSuperAdmin = caller.is_super_admin === true;
    const reqEmpRaw = String(opts.requestedEmpresaId || '').trim();
    const callerEmpId = String(caller.empresa_id || '').trim();

    let targetEmpresaId = callerEmpId;
    if (reqEmpRaw && UUID_RE_PIN.test(reqEmpRaw)) {
      if (!isSuperAdmin && callerEmpId && reqEmpRaw !== callerEmpId) {
        res.status(403).json({ ok: false, error: 'Acesso negado para outra empresa.' });
        return null;
      }
      targetEmpresaId = isSuperAdmin ? reqEmpRaw : callerEmpId;
    }

    if (!targetEmpresaId || !UUID_RE_PIN.test(targetEmpresaId)) {
      res.status(400).json({ ok: false, error: 'Empresa ativa não identificada.' });
      return null;
    }

    if (opts.requiredPerms && opts.requiredPerms.length > 0) {
      const allowed = opts.requiredPerms.some((p) => memberHasServerPerm(caller, p));
      if (!allowed) {
        res.status(403).json({
          ok: false,
          error: 'Você não possui permissão para executar esta operação.',
        });
        return null;
      }
    }

    return { cfg, callerAuthId, caller, isSuperAdmin, targetEmpresaId };
  };

  const extractSafeDbError = (rawText: string, status: number, fallback: string): string => {
    const trimmed = String(rawText || '').trim();
    if (!trimmed) return `${fallback} (HTTP ${status}).`;
    try {
      const parsed = JSON.parse(trimmed) as { message?: string; error?: string; code?: string; hint?: string };
      const parts = [parsed.message || parsed.error, parsed.code ? `código ${parsed.code}` : ''].filter(Boolean);
      if (parts.length > 0) return parts.join(' — ').slice(0, 240);
    } catch {
      // ignora JSON inválido
    }
    return trimmed.replace(/[\r\n]+/g, ' ').slice(0, 240);
  };

  const buildGeminiStatusPayload = async (
    cfg: { url: string; headers: Record<string, string> },
    empresaId: string
  ) => {
    const envKey = (process.env.GEMINI_API_KEY || '').trim();
    const envConfigured = Boolean(envKey);
    const vaultAvailable = Boolean(getVaultMasterKey());

    const gUrl = new URL(`${cfg.url}/rest/v1/empresa_integracoes_seguras`);
    gUrl.searchParams.set('select', 'status,secret_hint,ultimo_teste_em,ultimo_teste_mensagem,encrypted_secret');
    gUrl.searchParams.set('empresa_id', `eq.${empresaId}`);
    gUrl.searchParams.set('provider', 'eq.gemini');
    gUrl.searchParams.set('limit', '1');
    const gRes = await fetch(gUrl.toString(), { headers: cfg.headers });

    if (!gRes.ok) {
      const errText = await gRes.text().catch(() => '');
      const missingMigration = isMissingFase3MigrationText(errText);
      const tableError = missingMigration
        ? undefined
        : extractSafeDbError(errText, gRes.status, 'Erro ao ler empresa_integracoes_seguras');
      console.warn('[Integrations] Falha ao consultar empresa_integracoes_seguras:', gRes.status, errText);
      return {
        missingMigration,
        tableError,
        configured: envConfigured,
        status: envConfigured ? 'configurada' : 'nao_configurada',
        source: envConfigured ? 'env' : 'none',
        hint: null,
        vaultConfigured: false,
        vaultAvailable,
        envConfigured,
        lastTestedAt: null,
        lastTestMessage: null,
        hostingNote: !vaultAvailable
          ? 'Defina INTEGRATIONS_ENCRYPTION_KEY no servidor para habilitar o cofre criptografado por empresa ou configure GEMINI_API_KEY diretamente nas variáveis de ambiente da hospedagem (ex.: Vercel / AI Studio).'
          : undefined,
      };
    }

    const row = ((await gRes.json().catch(() => [])) as Array<Record<string, any>>)?.[0];
    const vaultConfigured = Boolean(row?.encrypted_secret);
    const source: 'vault' | 'env' | 'none' = vaultConfigured
      ? 'vault'
      : envConfigured
        ? 'env'
        : 'none';
    const effectiveStatus = vaultConfigured
      ? (row?.status || 'configurada')
      : envConfigured
        ? (row?.status === 'funcionando' || row?.status === 'erro' ? row.status : 'configurada')
        : 'nao_configurada';

    return {
      configured: Boolean(vaultConfigured || envConfigured),
      status: effectiveStatus,
      source,
      hint: vaultConfigured ? row?.secret_hint || null : null,
      vaultConfigured,
      vaultAvailable,
      envConfigured,
      lastTestedAt: row?.ultimo_teste_em || null,
      lastTestMessage: row?.ultimo_teste_mensagem || null,
      hostingNote: !vaultAvailable
        ? 'Para salvar chaves por empresa com criptografia AES-256-GCM, defina INTEGRATIONS_ENCRYPTION_KEY no servidor. Em hospedagens como Vercel, variáveis globais também podem ser configuradas diretamente no painel de Environment Variables.'
        : undefined,
    };
  };

  // GET /api/integrations/gemini
  app.get('/api/integrations/gemini', integrationLimiter, async (req, res) => {
    const auth = await requireTeamAuth(req, res, {
      requiredPerms: ['configuracoes.integracoes', 'configuracoes.visualizar'],
      requestedEmpresaId: req.query.empresaId,
    });
    if (!auth) return;
    try {
      const data = await buildGeminiStatusPayload(auth.cfg, auth.targetEmpresaId);
      res.json({ ok: true, data });
    } catch {
      res.status(500).json({ ok: false, error: 'Erro ao consultar status da integração Gemini.' });
    }
  });

  // PUT /api/integrations/gemini — Grava chave criptografada AES-256-GCM (nunca simula!)
  app.put('/api/integrations/gemini', integrationLimiter, async (req, res) => {
    const auth = await requireTeamAuth(req, res, {
      requiredPerms: ['configuracoes.integracoes'],
      requestedEmpresaId: req.body?.empresaId,
    });
    if (!auth) return;

    const rawKey = String(req.body?.apiKey || '').trim();
    if (!rawKey || rawKey.length < 20 || rawKey.length > 256 || /\s/.test(rawKey)) {
      res.status(400).json({
        ok: false,
        error: 'Informe uma chave de API Google Gemini válida (sem espaços).',
      });
      return;
    }

    const encrypted = encryptSecret(rawKey);
    if (!encrypted) {
      res.status(503).json({
        ok: false,
        error:
          'Cofre de integrações indisponível neste servidor: configure a variável INTEGRATIONS_ENCRYPTION_KEY (mínimo 16 caracteres) ou defina GEMINI_API_KEY diretamente nas variáveis de ambiente da hospedagem (Vercel / AI Studio). Nada foi salvo.',
      });
      return;
    }

    const hint = maskApiKeyHint(rawKey);
    const nowIso = new Date().toISOString();

    try {
      const upsertRes = await fetch(`${auth.cfg.url}/rest/v1/empresa_integracoes_seguras?on_conflict=empresa_id,provider`, {
        method: 'POST',
        headers: {
          ...auth.cfg.headers,
          Prefer: 'resolution=merge-duplicates,return=minimal',
        },
        body: JSON.stringify({
          empresa_id: auth.targetEmpresaId,
          provider: 'gemini',
          encrypted_secret: encrypted,
          secret_hint: hint,
          status: 'configurada',
          ultimo_teste_em: null,
          ultimo_teste_mensagem: 'Chave salva. Clique em Testar conexão para validar.',
          atualizado_por: auth.callerAuthId,
          updated_at: nowIso,
        }),
      });
      if (!upsertRes.ok) {
        const errText = await upsertRes.text().catch(() => '');
        console.error('[Integrations] Falha ao gravar empresa_integracoes_seguras:', upsertRes.status, errText);
        if (isMissingFase3MigrationText(errText)) {
          res.status(503).json({
            ok: false,
            missingMigration: true,
            error:
              'A tabela empresa_integracoes_seguras ainda não existe. Execute supabase_migracao_fase3_integracoes_equipe_rbac.sql no Supabase SQL Editor.',
          });
          return;
        }
        res.status(500).json({
          ok: false,
          error: extractSafeDbError(
            errText,
            upsertRes.status,
            'Não foi possível gravar a integração no banco'
          ),
        });
        return;
      }

      await recordTeamAudit(auth.cfg, {
        empresaId: auth.targetEmpresaId,
        autorId: auth.callerAuthId,
        autorNome: String(auth.caller.nome || 'Administrador'),
        acao: 'integracao_gemini_atualizada',
        resumo: `Configurou/substituiu a chave Google Gemini (${hint}).`,
        detalhes: { provider: 'gemini', hint },
      });

      const status = await buildGeminiStatusPayload(auth.cfg, auth.targetEmpresaId);
      res.json({ ok: true, data: status });
    } catch {
      res.status(500).json({ ok: false, error: 'Erro interno ao salvar chave Gemini.' });
    }
  });

  // DELETE /api/integrations/gemini — Remove chave do cofre da empresa
  app.delete('/api/integrations/gemini', integrationLimiter, async (req, res) => {
    const auth = await requireTeamAuth(req, res, {
      requiredPerms: ['configuracoes.integracoes'],
      requestedEmpresaId: req.query.empresaId,
    });
    if (!auth) return;

    try {
      const delUrl = new URL(`${auth.cfg.url}/rest/v1/empresa_integracoes_seguras`);
      delUrl.searchParams.set('empresa_id', `eq.${auth.targetEmpresaId}`);
      delUrl.searchParams.set('provider', 'eq.gemini');
      const delRes = await fetch(delUrl.toString(), {
        method: 'DELETE',
        headers: auth.cfg.headers,
      });
      if (!delRes.ok) {
        const errText = await delRes.text().catch(() => '');
        console.error('[Integrations] Falha ao remover empresa_integracoes_seguras:', delRes.status, errText);
        if (isMissingFase3MigrationText(errText)) {
          res.status(503).json({
            ok: false,
            missingMigration: true,
            error:
              'A tabela empresa_integracoes_seguras ainda não existe. Execute supabase_migracao_fase3_integracoes_equipe_rbac.sql.',
          });
          return;
        }
        res.status(500).json({
          ok: false,
          error: extractSafeDbError(
            errText,
            delRes.status,
            'Não foi possível remover a configuração'
          ),
        });
        return;
      }

      await recordTeamAudit(auth.cfg, {
        empresaId: auth.targetEmpresaId,
        autorId: auth.callerAuthId,
        autorNome: String(auth.caller.nome || 'Administrador'),
        acao: 'integracao_gemini_removida',
        resumo: 'Removeu a chave Google Gemini armazenada no cofre da empresa.',
        detalhes: { provider: 'gemini' },
      });

      const status = await buildGeminiStatusPayload(auth.cfg, auth.targetEmpresaId);
      res.json({ ok: true, data: status });
    } catch {
      res.status(500).json({ ok: false, error: 'Erro interno ao remover integração Gemini.' });
    }
  });

  // POST /api/integrations/gemini/test — Testa conexão real com Google Gemini pelo servidor
  app.post('/api/integrations/gemini/test', integrationLimiter, async (req, res) => {
    const auth = await requireTeamAuth(req, res, {
      requiredPerms: ['configuracoes.integracoes', 'configuracoes.visualizar'],
      requestedEmpresaId: req.body?.empresaId,
    });
    if (!auth) return;

    try {
      let activeKey = '';
      let source: 'vault' | 'env' | 'none' = 'none';
      const gUrl = new URL(`${auth.cfg.url}/rest/v1/empresa_integracoes_seguras`);
      gUrl.searchParams.set('select', 'encrypted_secret,secret_hint');
      gUrl.searchParams.set('empresa_id', `eq.${auth.targetEmpresaId}`);
      gUrl.searchParams.set('provider', 'eq.gemini');
      gUrl.searchParams.set('limit', '1');
      const gRes = await fetch(gUrl.toString(), { headers: auth.cfg.headers });
      if (gRes.ok) {
        const row = ((await gRes.json().catch(() => [])) as Array<{ encrypted_secret?: string }>)?.[0];
        const decrypted = decryptSecret(row?.encrypted_secret);
        if (decrypted) {
          activeKey = decrypted;
          source = 'vault';
        }
      }
      if (!activeKey) {
        const envKey = (process.env.GEMINI_API_KEY || '').trim();
        if (envKey) {
          activeKey = envKey;
          source = 'env';
        }
      }

      if (!activeKey) {
        res.status(503).json({
          ok: false,
          error: GEMINI_MISSING_KEY_ERROR,
        });
        return;
      }

      let working = false;
      let message = '';
      try {
        const ai = new GoogleGenAI({
          apiKey: activeKey,
          httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
        });
        const check = await ai.interactions.create({
          model: GEMINI_MODEL,
          input: [{ type: 'user_input', content: [{ type: 'text', text: 'Responda apenas: OK' }] }],
          store: false,
        });
        working = Boolean(check.output_text?.trim());
        message = working
          ? `Conexão validada com sucesso (${source === 'vault' ? 'chave da empresa' : 'chave global do servidor'}).`
          : 'O Gemini respondeu sem conteúdo.';
      } catch (err: any) {
        working = false;
        const code = Number(err?.status || 0);
        message =
          code === 401 || code === 403
            ? 'Chave de API inválida ou sem permissão.'
            : code === 429
              ? 'Limite de requisições atingido no provedor Gemini.'
              : 'Falha ao validar a conexão com o Google Gemini.';
      }

      const nowIso = new Date().toISOString();
      if (source === 'vault') {
        const updUrl = new URL(`${auth.cfg.url}/rest/v1/empresa_integracoes_seguras`);
        updUrl.searchParams.set('empresa_id', `eq.${auth.targetEmpresaId}`);
        updUrl.searchParams.set('provider', 'eq.gemini');
        await fetch(updUrl.toString(), {
          method: 'PATCH',
          headers: { ...auth.cfg.headers, Prefer: 'return=minimal' },
          body: JSON.stringify({
            status: working ? 'funcionando' : 'erro',
            ultimo_teste_em: nowIso,
            ultimo_teste_mensagem: message,
            updated_at: nowIso,
          }),
        }).catch(() => {});
      }

      const status = await buildGeminiStatusPayload(auth.cfg, auth.targetEmpresaId);
      status.status = working ? 'funcionando' : 'erro';
      status.lastTestedAt = nowIso;
      status.lastTestMessage = message;

      res.json({ ok: true, data: { working, message, status } });
    } catch {
      res.status(500).json({ ok: false, error: 'Erro interno ao testar conexão Gemini.' });
    }
  });

  // GET /api/team/overview — Lista funcionários + Auth last_sign_in_at + modelos de perfil
  app.get('/api/team/overview', teamLimiter, async (req, res) => {
    const auth = await requireTeamAuth(req, res, {
      requiredPerms: ['equipe.visualizar'],
      requestedEmpresaId: req.query.empresaId,
    });
    if (!auth) return;

    try {
      const mUrl = new URL(`${auth.cfg.url}/rest/v1/usuarios_equipe`);
      mUrl.searchParams.set('select', '*');
      mUrl.searchParams.set('empresa_id', `eq.${auth.targetEmpresaId}`);
      mUrl.searchParams.set('order', 'ativo.desc,nome.asc');
      const mRes = await fetch(mUrl.toString(), { headers: auth.cfg.headers });
      if (!mRes.ok) {
        const errText = await mRes.text().catch(() => '');
        console.error('[Team] Falha ao ler public.usuarios_equipe:', mRes.status, errText);
        res.status(500).json({
          ok: false,
          error: extractSafeDbError(
            errText,
            mRes.status,
            'Não foi possível carregar os funcionários'
          ),
        });
        return;
      }
      const rawMembers = (await mRes.json().catch(() => [])) as Array<Record<string, any>>;

      // Consulta last_sign_in_at via Supabase Auth Admin API (somente leitura, sem senhas)
      const authMetaById = new Map<string, { last_sign_in_at: string | null }>();
      let authApiAvailable = false;
      try {
        const listRes = await fetch(`${auth.cfg.url}/auth/v1/admin/users?page=1&per_page=1000`, {
          headers: auth.cfg.headers,
        });
        if (listRes.ok) {
          authApiAvailable = true;
          const listJson = (await listRes.json().catch(() => null)) as {
            users?: Array<{ id?: string; last_sign_in_at?: string | null }>;
          } | null;
          for (const u of listJson?.users || []) {
            if (u.id) authMetaById.set(u.id, { last_sign_in_at: u.last_sign_in_at || null });
          }
        }
      } catch {
        // segue sem metadados opcionais do Auth
      }

      const members = rawMembers.map((m) => ({
        id: String(m.id),
        auth_user_id: m.auth_user_id ? String(m.auth_user_id) : null,
        empresa_id: String(m.empresa_id || auth.targetEmpresaId),
        nome: String(m.nome || ''),
        email: String(m.email || ''),
        telefone: m.telefone ? String(m.telefone) : null,
        perfil: m.perfil === 'admin' || m.perfil === 'entregador' ? m.perfil : 'vendedor',
        cargo: m.cargo ? String(m.cargo) : m.perfil === 'admin' ? 'Administrador' : m.perfil === 'entregador' ? 'Entregador' : 'Vendedor',
        ativo: m.ativo !== false,
        status_acesso:
          m.status_acesso === 'bloqueado' || m.status_acesso === 'inativo' || m.status_acesso === 'ativo'
            ? m.status_acesso
            : m.ativo === false
              ? 'inativo'
              : 'ativo',
        observacoes_admin: m.observacoes_admin ? String(m.observacoes_admin) : null,
        trocar_senha_primeiro_acesso: Boolean(m.trocar_senha_primeiro_acesso),
        ultimo_acesso_em: m.ultimo_acesso_em ? String(m.ultimo_acesso_em) : null,
        auth_last_sign_in_at:
          m.auth_user_id && authMetaById.has(String(m.auth_user_id))
            ? authMetaById.get(String(m.auth_user_id))?.last_sign_in_at || null
            : null,
        bloqueado_em: m.bloqueado_em ? String(m.bloqueado_em) : null,
        bloqueado_motivo: m.bloqueado_motivo ? String(m.bloqueado_motivo) : null,
        perfil_modelo_id: m.perfil_modelo_id ? String(m.perfil_modelo_id) : null,
        permissoes_granulares: m.permissoes_granulares && typeof m.permissoes_granulares === 'object' ? m.permissoes_granulares : {},
        created_at: String(m.created_at || ''),
        is_super_admin: Boolean(m.is_super_admin),
      }));

      let roleTemplates: any[] = [];
      let missingRolesTable = false;
      try {
        const rUrl = new URL(`${auth.cfg.url}/rest/v1/equipe_perfis_modelo`);
        rUrl.searchParams.set('select', '*');
        rUrl.searchParams.set('or', `(empresa_id.is.null,empresa_id.eq.${auth.targetEmpresaId})`);
        rUrl.searchParams.set('order', 'sistema.desc,nome.asc');
        const rRes = await fetch(rUrl.toString(), { headers: auth.cfg.headers });
        if (rRes.ok) {
          roleTemplates = (await rRes.json().catch(() => [])) as any[];
        } else {
          const rErr = await rRes.text().catch(() => '');
          missingRolesTable = isMissingFase3MigrationText(rErr) || rRes.status === 404;
          console.warn('[Team] Tabela equipe_perfis_modelo indisponível:', rRes.status, rErr);
        }
      } catch (err) {
        missingRolesTable = true;
        console.warn('[Team] Falha opcional ao consultar equipe_perfis_modelo:', err);
      }

      res.json({
        ok: true,
        data: {
          empresaId: auth.targetEmpresaId,
          members,
          roleTemplates,
          authApiAvailable,
          missingRolesTable,
        },
      });
    } catch (err) {
      console.error('[Team] Erro interno ao carregar equipe:', err);
      res.status(500).json({ ok: false, error: 'Erro interno ao carregar equipe.' });
    }
  });

  // POST /api/team/members — Cadastrar novo funcionário via Supabase Auth Admin API
  app.post('/api/team/members', teamLimiter, async (req, res) => {
    const auth = await requireTeamAuth(req, res, {
      requiredPerms: ['equipe.cadastrar'],
      requestedEmpresaId: req.body?.empresaId,
    });
    if (!auth) return;

    const body = req.body ?? {};
    const cleanNome = String(body.nome || '').trim().slice(0, 120);
    const cleanEmail = String(body.email || '').trim().toLowerCase().slice(0, 180);
    const cleanTel = body.telefone ? String(body.telefone).trim().slice(0, 40) : null;
    const cleanCargo = String(body.cargo || '').trim().slice(0, 80) || 'Vendedor';
    const perfil = body.perfil === 'admin' || body.perfil === 'entregador' ? body.perfil : 'vendedor';
    const statusAcesso =
      body.status_acesso === 'inativo' || body.status_acesso === 'bloqueado'
        ? body.status_acesso
        : 'ativo';
    const cleanObs = body.observacoes_admin ? String(body.observacoes_admin).trim().slice(0, 600) : null;
    const credentialMode = body.credentialMode === 'invite' ? 'invite' : 'password';
    const initialPassword = String(body.initialPassword || '');
    const forcePasswordChange = body.forcePasswordChange !== false;
    const granular = sanitizeGranularPerms(body.permissoes_granulares);
    const legacyCols = granularToLegacyColumns(granular);

    if (cleanNome.length < 2) {
      res.status(400).json({ ok: false, error: 'Informe o nome completo do funcionário.' });
      return;
    }
    if (!EMAIL_RE_PIN.test(cleanEmail)) {
      res.status(400).json({ ok: false, error: 'Informe um e-mail válido.' });
      return;
    }
    if (credentialMode === 'password' && (initialPassword.length < 8 || initialPassword.length > 128)) {
      res.status(400).json({
        ok: false,
        error: 'A senha inicial deve ter entre 8 e 128 caracteres.',
      });
      return;
    }

    let createdAuthId: string | null = null;
    try {
      let inviteSent = false;
      if (credentialMode === 'invite') {
        const invRes = await fetch(`${auth.cfg.url}/auth/v1/invite`, {
          method: 'POST',
          headers: auth.cfg.headers,
          body: JSON.stringify({
            email: cleanEmail,
            data: { nome: cleanNome, empresa_id: auth.targetEmpresaId },
          }),
        });
        if (!invRes.ok) {
          const errText = await invRes.text().catch(() => '');
          res.status(invRes.status === 422 ? 409 : 500).json({
            ok: false,
            error: /already|exists/i.test(errText)
              ? 'Já existe um usuário com este e-mail no sistema de autenticação.'
              : 'Não foi possível enviar o convite por e-mail.',
          });
          return;
        }
        const invJson = (await invRes.json().catch(() => null)) as { id?: string } | null;
        createdAuthId = invJson?.id || null;
        inviteSent = true;
      } else {
        const createAuthRes = await fetch(`${auth.cfg.url}/auth/v1/admin/users`, {
          method: 'POST',
          headers: auth.cfg.headers,
          body: JSON.stringify({
            email: cleanEmail,
            password: initialPassword,
            email_confirm: true,
            ban_duration: statusAcesso === 'ativo' ? 'none' : '876600h',
            user_metadata: { nome: cleanNome, empresa_id: auth.targetEmpresaId },
          }),
        });
        if (!createAuthRes.ok) {
          const errText = await createAuthRes.text().catch(() => '');
          res.status(createAuthRes.status === 422 ? 409 : 500).json({
            ok: false,
            error: /already|exists/i.test(errText)
              ? 'Já existe um usuário com este e-mail no sistema de autenticação.'
              : 'Não foi possível criar a credencial no Supabase Auth.',
          });
          return;
        }
        const authJson = (await createAuthRes.json().catch(() => null)) as { id?: string } | null;
        createdAuthId = authJson?.id || null;
      }

      if (!createdAuthId || !UUID_RE_PIN.test(createdAuthId)) {
        res.status(500).json({ ok: false, error: 'Falha ao obter identificador do usuário criado.' });
        return;
      }

      const fullRow: Record<string, any> = {
        id: createdAuthId,
        auth_user_id: createdAuthId,
        empresa_id: auth.targetEmpresaId,
        nome: cleanNome,
        email: cleanEmail,
        telefone: cleanTel,
        perfil,
        cargo: cleanCargo,
        ativo: statusAcesso === 'ativo',
        status_acesso: statusAcesso,
        observacoes_admin: cleanObs,
        trocar_senha_primeiro_acesso: forcePasswordChange,
        permissoes_granulares: granular,
        perfil_modelo_id:
          body.perfil_modelo_id && UUID_RE_PIN.test(String(body.perfil_modelo_id))
            ? String(body.perfil_modelo_id)
            : null,
        ...legacyCols,
      };

      const insRes = await fetch(`${auth.cfg.url}/rest/v1/usuarios_equipe`, {
        method: 'POST',
        headers: { ...auth.cfg.headers, Prefer: 'return=representation' },
        body: JSON.stringify(fullRow),
      });

      if (!insRes.ok) {
        const errText = await insRes.text().catch(() => '');
        // Rollback compensatório no Auth caso a inserção na tabela falhe
        await fetch(`${auth.cfg.url}/auth/v1/admin/users/${createdAuthId}`, {
          method: 'DELETE',
          headers: auth.cfg.headers,
        }).catch(() => {});

        if (isMissingFase3MigrationText(errText)) {
          res.status(503).json({
            ok: false,
            missingMigration: true,
            error:
              'Colunas novas de usuarios_equipe ainda não aplicadas. Execute supabase_migracao_fase3_integracoes_equipe_rbac.sql no Supabase SQL Editor.',
          });
          return;
        }
        res.status(500).json({ ok: false, error: 'Não foi possível salvar o funcionário na equipe.' });
        return;
      }

      const member = ((await insRes.json().catch(() => [])) as Array<any>)?.[0];
      await recordTeamAudit(auth.cfg, {
        empresaId: auth.targetEmpresaId,
        usuarioAlvoId: member?.id || createdAuthId,
        usuarioAlvoNome: cleanNome,
        autorId: auth.callerAuthId,
        autorNome: String(auth.caller.nome || 'Administrador'),
        acao: 'funcionario_cadastrado',
        resumo: `Cadastrou ${cleanNome} (${cleanCargo}) via ${credentialMode === 'invite' ? 'convite por e-mail' : 'senha inicial segura'}.`,
        detalhes: { cargo: cleanCargo, perfil, status_acesso: statusAcesso, credentialMode },
      });

      res.status(201).json({ ok: true, data: { member, inviteSent } });
    } catch {
      res.status(500).json({ ok: false, error: 'Erro interno ao cadastrar funcionário.' });
    }
  });

  // PUT /api/team/members/:id — Editar dados e cargo do funcionário
  app.put('/api/team/members/:id', teamLimiter, async (req, res) => {
    const memberId = String(req.params.id || '');
    if (!UUID_RE_PIN.test(memberId)) {
      res.status(400).json({ ok: false, error: 'Identificador de funcionário inválido.' });
      return;
    }

    const auth = await requireTeamAuth(req, res, {
      requiredPerms: ['equipe.editar'],
      requestedEmpresaId: req.body?.empresaId,
    });
    if (!auth) return;

    try {
      const targetUrl = new URL(`${auth.cfg.url}/rest/v1/usuarios_equipe`);
      targetUrl.searchParams.set('select', '*');
      targetUrl.searchParams.set('id', `eq.${memberId}`);
      targetUrl.searchParams.set('empresa_id', `eq.${auth.targetEmpresaId}`);
      targetUrl.searchParams.set('limit', '1');
      const targetRes = await fetch(targetUrl.toString(), { headers: auth.cfg.headers });
      const target = ((await targetRes.json().catch(() => [])) as Array<Record<string, any>>)?.[0];
      if (!target) {
        res.status(404).json({ ok: false, error: 'Funcionário não encontrado nesta empresa.' });
        return;
      }
      if (target.is_super_admin === true && !auth.isSuperAdmin) {
        res.status(403).json({ ok: false, error: 'Apenas superadministrador pode editar este usuário.' });
        return;
      }

      const body = req.body ?? {};
      const cleanNome = String(body.nome || '').trim().slice(0, 120);
      const cleanEmail = String(body.email || '').trim().toLowerCase().slice(0, 180);
      const cleanTel = body.telefone ? String(body.telefone).trim().slice(0, 40) : null;
      const cleanCargo = String(body.cargo || '').trim().slice(0, 80) || target.cargo || 'Vendedor';
      const nextPerfil = body.perfil === 'admin' || body.perfil === 'entregador' ? body.perfil : 'vendedor';
      const cleanObs = body.observacoes_admin !== undefined ? String(body.observacoes_admin || '').trim().slice(0, 600) || null : target.observacoes_admin;

      if (cleanNome.length < 2 || !EMAIL_RE_PIN.test(cleanEmail)) {
        res.status(400).json({ ok: false, error: 'Informe nome e e-mail válidos.' });
        return;
      }

      if (target.auth_user_id && cleanEmail !== String(target.email || '').toLowerCase()) {
        const updAuth = await fetch(`${auth.cfg.url}/auth/v1/admin/users/${target.auth_user_id}`, {
          method: 'PUT',
          headers: auth.cfg.headers,
          body: JSON.stringify({ email: cleanEmail, email_confirm: true }),
        });
        if (!updAuth.ok) {
          res.status(409).json({ ok: false, error: 'Não foi possível atualizar o e-mail no login.' });
          return;
        }
      }

      const patchUrl = new URL(`${auth.cfg.url}/rest/v1/usuarios_equipe`);
      patchUrl.searchParams.set('id', `eq.${memberId}`);
      patchUrl.searchParams.set('empresa_id', `eq.${auth.targetEmpresaId}`);
      const patchRes = await fetch(patchUrl.toString(), {
        method: 'PATCH',
        headers: { ...auth.cfg.headers, Prefer: 'return=representation' },
        body: JSON.stringify({
          nome: cleanNome,
          email: cleanEmail,
          telefone: cleanTel,
          cargo: cleanCargo,
          perfil: nextPerfil,
          observacoes_admin: cleanObs,
        }),
      });
      if (!patchRes.ok) {
        const errText = await patchRes.text().catch(() => '');
        if (isMissingFase3MigrationText(errText)) {
          res.status(503).json({
            ok: false,
            missingMigration: true,
            error: 'Execute supabase_migracao_fase3_integracoes_equipe_rbac.sql antes de salvar cargos.',
          });
          return;
        }
        res.status(500).json({ ok: false, error: 'Não foi possível atualizar o funcionário.' });
        return;
      }

      const updated = ((await patchRes.json().catch(() => [])) as Array<any>)?.[0];
      const cargoMudou = target.cargo !== cleanCargo || target.perfil !== nextPerfil;
      await recordTeamAudit(auth.cfg, {
        empresaId: auth.targetEmpresaId,
        usuarioAlvoId: memberId,
        usuarioAlvoNome: cleanNome,
        autorId: auth.callerAuthId,
        autorNome: String(auth.caller.nome || 'Administrador'),
        acao: cargoMudou ? 'cargo_alterado' : 'funcionario_editado',
        resumo: cargoMudou
          ? `Alterou cargo/perfil de ${cleanNome}: ${target.cargo || target.perfil} → ${cleanCargo}.`
          : `Atualizou os dados cadastrais de ${cleanNome}.`,
        detalhes: {
          cargo_anterior: target.cargo || target.perfil,
          cargo_novo: cleanCargo,
          perfil_anterior: target.perfil,
          perfil_novo: nextPerfil,
        },
      });

      res.json({ ok: true, data: { member: updated } });
    } catch {
      res.status(500).json({ ok: false, error: 'Erro interno ao atualizar funcionário.' });
    }
  });

  // PUT /api/team/members/:id/permissions — Atualiza permissões granulares e espelha flags legadas
  app.put('/api/team/members/:id/permissions', teamLimiter, async (req, res) => {
    const memberId = String(req.params.id || '');
    if (!UUID_RE_PIN.test(memberId)) {
      res.status(400).json({ ok: false, error: 'Identificador inválido.' });
      return;
    }

    const auth = await requireTeamAuth(req, res, {
      requiredPerms: ['equipe.permissoes'],
      requestedEmpresaId: req.body?.empresaId,
    });
    if (!auth) return;

    try {
      const targetUrl = new URL(`${auth.cfg.url}/rest/v1/usuarios_equipe`);
      targetUrl.searchParams.set('select', 'id,nome,perfil,is_super_admin,permissoes_granulares');
      targetUrl.searchParams.set('id', `eq.${memberId}`);
      targetUrl.searchParams.set('empresa_id', `eq.${auth.targetEmpresaId}`);
      targetUrl.searchParams.set('limit', '1');
      const targetRes = await fetch(targetUrl.toString(), { headers: auth.cfg.headers });
      const target = ((await targetRes.json().catch(() => [])) as Array<Record<string, any>>)?.[0];
      if (!target) {
        res.status(404).json({ ok: false, error: 'Funcionário não encontrado nesta empresa.' });
        return;
      }
      if (target.is_super_admin === true && !auth.isSuperAdmin) {
        res.status(403).json({ ok: false, error: 'Permissões de superadministrador são protegidas.' });
        return;
      }

      const granular = sanitizeGranularPerms(req.body?.permissoes_granulares);
      const legacyCols = granularToLegacyColumns(granular);
      const patchPayload: Record<string, any> = {
        permissoes_granulares: granular,
        ...legacyCols,
      };
      if (req.body?.cargo) patchPayload.cargo = String(req.body.cargo).trim().slice(0, 80);
      if (req.body?.perfil && ['admin', 'vendedor', 'entregador'].includes(String(req.body.perfil))) {
        patchPayload.perfil = String(req.body.perfil);
      }
      if (req.body?.perfil_modelo_id && UUID_RE_PIN.test(String(req.body.perfil_modelo_id))) {
        patchPayload.perfil_modelo_id = String(req.body.perfil_modelo_id);
      }

      const patchUrl = new URL(`${auth.cfg.url}/rest/v1/usuarios_equipe`);
      patchUrl.searchParams.set('id', `eq.${memberId}`);
      patchUrl.searchParams.set('empresa_id', `eq.${auth.targetEmpresaId}`);
      const patchRes = await fetch(patchUrl.toString(), {
        method: 'PATCH',
        headers: { ...auth.cfg.headers, Prefer: 'return=representation' },
        body: JSON.stringify(patchPayload),
      });
      if (!patchRes.ok) {
        const errText = await patchRes.text().catch(() => '');
        if (isMissingFase3MigrationText(errText)) {
          res.status(503).json({
            ok: false,
            missingMigration: true,
            error: 'Execute supabase_migracao_fase3_integracoes_equipe_rbac.sql para gravar permissões granulares.',
          });
          return;
        }
        res.status(500).json({ ok: false, error: 'Não foi possível salvar permissões.' });
        return;
      }

      const updated = ((await patchRes.json().catch(() => [])) as Array<any>)?.[0];
      const prevPerms = (target.permissoes_granulares || {}) as Record<string, boolean>;
      const changedKeys = Object.keys(granular).filter((k) => Boolean(prevPerms[k]) !== Boolean(granular[k]));

      await recordTeamAudit(auth.cfg, {
        empresaId: auth.targetEmpresaId,
        usuarioAlvoId: memberId,
        usuarioAlvoNome: String(target.nome || ''),
        autorId: auth.callerAuthId,
        autorNome: String(auth.caller.nome || 'Administrador'),
        acao: 'permissoes_alteradas',
        resumo: `Alterou ${changedKeys.length} permissão(ões) individual(is) de ${target.nome}.`,
        detalhes: { alteradas: changedKeys.slice(0, 60) },
      });

      res.json({ ok: true, data: { member: updated } });
    } catch {
      res.status(500).json({ ok: false, error: 'Erro interno ao salvar permissões.' });
    }
  });

  // POST /api/team/members/:id/status — Bloquear, desativar ou reativar funcionário (+ ban no Auth)
  app.post('/api/team/members/:id/status', teamLimiter, async (req, res) => {
    const memberId = String(req.params.id || '');
    if (!UUID_RE_PIN.test(memberId)) {
      res.status(400).json({ ok: false, error: 'Identificador inválido.' });
      return;
    }

    const auth = await requireTeamAuth(req, res, {
      requiredPerms: ['equipe.bloquear'],
      requestedEmpresaId: req.body?.empresaId,
    });
    if (!auth) return;

    const nextStatus =
      req.body?.status_acesso === 'bloqueado' || req.body?.status_acesso === 'inativo'
        ? req.body.status_acesso
        : 'ativo';
    const motivo = req.body?.motivo ? String(req.body.motivo).trim().slice(0, 240) : null;

    try {
      const targetUrl = new URL(`${auth.cfg.url}/rest/v1/usuarios_equipe`);
      targetUrl.searchParams.set('select', 'id,auth_user_id,nome,is_super_admin,status_acesso,ativo');
      targetUrl.searchParams.set('id', `eq.${memberId}`);
      targetUrl.searchParams.set('empresa_id', `eq.${auth.targetEmpresaId}`);
      targetUrl.searchParams.set('limit', '1');
      const targetRes = await fetch(targetUrl.toString(), { headers: auth.cfg.headers });
      const target = ((await targetRes.json().catch(() => [])) as Array<Record<string, any>>)?.[0];
      if (!target) {
        res.status(404).json({ ok: false, error: 'Funcionário não encontrado nesta empresa.' });
        return;
      }
      if (target.is_super_admin === true && !auth.isSuperAdmin) {
        res.status(403).json({ ok: false, error: 'Não é permitido bloquear um superadministrador.' });
        return;
      }
      if (target.id === auth.caller.id && nextStatus !== 'ativo') {
        res.status(400).json({ ok: false, error: 'Você não pode bloquear ou desativar o próprio acesso.' });
        return;
      }

      let authBanUpdated = false;
      if (target.auth_user_id) {
        const banRes = await fetch(`${auth.cfg.url}/auth/v1/admin/users/${target.auth_user_id}`, {
          method: 'PUT',
          headers: auth.cfg.headers,
          body: JSON.stringify({
            ban_duration: nextStatus === 'ativo' ? 'none' : '876600h',
          }),
        });
        authBanUpdated = banRes.ok;
      }

      const nowIso = new Date().toISOString();
      const patchUrl = new URL(`${auth.cfg.url}/rest/v1/usuarios_equipe`);
      patchUrl.searchParams.set('id', `eq.${memberId}`);
      patchUrl.searchParams.set('empresa_id', `eq.${auth.targetEmpresaId}`);
      const patchRes = await fetch(patchUrl.toString(), {
        method: 'PATCH',
        headers: { ...auth.cfg.headers, Prefer: 'return=representation' },
        body: JSON.stringify({
          ativo: nextStatus === 'ativo',
          status_acesso: nextStatus,
          bloqueado_em: nextStatus === 'bloqueado' ? nowIso : null,
          bloqueado_por: nextStatus === 'bloqueado' ? auth.callerAuthId : null,
          bloqueado_motivo: nextStatus === 'ativo' ? null : motivo,
        }),
      });
      if (!patchRes.ok) {
        res.status(500).json({ ok: false, error: 'Não foi possível alterar o status do funcionário.' });
        return;
      }
      const updated = ((await patchRes.json().catch(() => [])) as Array<any>)?.[0];

      await recordTeamAudit(auth.cfg, {
        empresaId: auth.targetEmpresaId,
        usuarioAlvoId: memberId,
        usuarioAlvoNome: String(target.nome || ''),
        autorId: auth.callerAuthId,
        autorNome: String(auth.caller.nome || 'Administrador'),
        acao: nextStatus === 'ativo' ? 'acesso_reativado' : nextStatus === 'bloqueado' ? 'acesso_bloqueado' : 'acesso_inativado',
        resumo:
          nextStatus === 'ativo'
            ? `Reativou o acesso de ${target.nome}.`
            : `${nextStatus === 'bloqueado' ? 'Bloqueou' : 'Desativou'} o acesso de ${target.nome}${motivo ? ` (${motivo})` : ''}.`,
        detalhes: { status_anterior: target.status_acesso, status_novo: nextStatus, motivo, authBanUpdated },
      });

      res.json({ ok: true, data: { member: updated, authBanUpdated } });
    } catch {
      res.status(500).json({ ok: false, error: 'Erro interno ao atualizar status.' });
    }
  });

  // POST /api/team/members/:id/credentials — Redefinir senha, senha temporária ou revogar sessões
  app.post('/api/team/members/:id/credentials', teamLimiter, async (req, res) => {
    const memberId = String(req.params.id || '');
    if (!UUID_RE_PIN.test(memberId)) {
      res.status(400).json({ ok: false, error: 'Identificador inválido.' });
      return;
    }

    const auth = await requireTeamAuth(req, res, {
      requiredPerms: ['equipe.redefinir_credenciais'],
      requestedEmpresaId: req.body?.empresaId,
    });
    if (!auth) return;

    const mode = String(req.body?.mode || '');
    if (!['reset_email', 'temp_password', 'revoke_sessions'].includes(mode)) {
      res.status(400).json({ ok: false, error: 'Ação de credencial inválida.' });
      return;
    }

    try {
      const targetUrl = new URL(`${auth.cfg.url}/rest/v1/usuarios_equipe`);
      targetUrl.searchParams.set('select', 'id,auth_user_id,nome,email,is_super_admin');
      targetUrl.searchParams.set('id', `eq.${memberId}`);
      targetUrl.searchParams.set('empresa_id', `eq.${auth.targetEmpresaId}`);
      targetUrl.searchParams.set('limit', '1');
      const targetRes = await fetch(targetUrl.toString(), { headers: auth.cfg.headers });
      const target = ((await targetRes.json().catch(() => [])) as Array<Record<string, any>>)?.[0];
      if (!target) {
        res.status(404).json({ ok: false, error: 'Funcionário não encontrado nesta empresa.' });
        return;
      }
      if (target.is_super_admin === true && !auth.isSuperAdmin) {
        res.status(403).json({ ok: false, error: 'Apenas superadministrador pode alterar estas credenciais.' });
        return;
      }
      if (!target.auth_user_id) {
        res.status(400).json({ ok: false, error: 'Este funcionário ainda não possui vínculo com o Supabase Auth.' });
        return;
      }

      let message = '';
      if (mode === 'reset_email') {
        const anonKey = getSupabaseAnonKeyServer() || auth.cfg.serviceRoleKey;
        const recRes = await fetch(`${auth.cfg.url}/auth/v1/recover`, {
          method: 'POST',
          headers: { apikey: anonKey, 'Content-Type': 'application/json' },
          body: JSON.stringify({ email: target.email }),
        });
        if (!recRes.ok) {
          res.status(500).json({ ok: false, error: 'Não foi possível enviar o e-mail de redefinição.' });
          return;
        }
        message = 'E-mail de redefinição de senha enviado com sucesso.';
      } else if (mode === 'temp_password') {
        const tempPassword = String(req.body?.tempPassword || '');
        if (tempPassword.length < 8 || tempPassword.length > 128) {
          res.status(400).json({ ok: false, error: 'A senha temporária deve ter entre 8 e 128 caracteres.' });
          return;
        }
        const updRes = await fetch(`${auth.cfg.url}/auth/v1/admin/users/${target.auth_user_id}`, {
          method: 'PUT',
          headers: auth.cfg.headers,
          body: JSON.stringify({ password: tempPassword }),
        });
        if (!updRes.ok) {
          res.status(500).json({ ok: false, error: 'Não foi possível definir a senha temporária.' });
          return;
        }
        if (req.body?.forcePasswordChange !== false) {
          const pUrl = new URL(`${auth.cfg.url}/rest/v1/usuarios_equipe`);
          pUrl.searchParams.set('id', `eq.${memberId}`);
          pUrl.searchParams.set('empresa_id', `eq.${auth.targetEmpresaId}`);
          await fetch(pUrl.toString(), {
            method: 'PATCH',
            headers: { ...auth.cfg.headers, Prefer: 'return=minimal' },
            body: JSON.stringify({ trocar_senha_primeiro_acesso: true }),
          }).catch(() => {});
        }
        message = 'Senha temporária definida. A troca será exigida no próximo acesso.';
      } else {
        // revoke_sessions: invalida sessões via ban rápido + desban ou logout admin
        const logoutRes = await fetch(`${auth.cfg.url}/auth/v1/admin/users/${target.auth_user_id}/logout`, {
          method: 'POST',
          headers: auth.cfg.headers,
        });
        if (!logoutRes.ok) {
          res.status(500).json({ ok: false, error: 'Não foi possível revogar as sessões ativas.' });
          return;
        }
        message = 'Sessões ativas do funcionário encerradas.';
      }

      await recordTeamAudit(auth.cfg, {
        empresaId: auth.targetEmpresaId,
        usuarioAlvoId: memberId,
        usuarioAlvoNome: String(target.nome || ''),
        autorId: auth.callerAuthId,
        autorNome: String(auth.caller.nome || 'Administrador'),
        acao:
          mode === 'reset_email'
            ? 'credencial_reset_email'
            : mode === 'temp_password'
              ? 'credencial_senha_temporaria'
              : 'sessoes_revogadas',
        resumo:
          mode === 'reset_email'
            ? `Enviou link de redefinição de senha para ${target.nome}.`
            : mode === 'temp_password'
              ? `Definiu senha temporária segura para ${target.nome} (nunca registrada em auditoria).`
              : `Revogou todas as sessões ativas de ${target.nome}.`,
        detalhes: { mode },
      });

      res.json({ ok: true, data: { message } });
    } catch {
      res.status(500).json({ ok: false, error: 'Erro interno ao gerenciar credenciais.' });
    }
  });

  // POST /api/team/roles — Criar ou atualizar perfil/modelo personalizado da empresa
  app.post('/api/team/roles', teamLimiter, async (req, res) => {
    const auth = await requireTeamAuth(req, res, {
      requiredPerms: ['equipe.permissoes'],
      requestedEmpresaId: req.body?.empresaId,
    });
    if (!auth) return;

    const cleanNome = String(req.body?.nome || '').trim().slice(0, 60);
    const cleanDesc = String(req.body?.descricao || '').trim().slice(0, 200) || null;
    const perfilBase = ['admin', 'vendedor', 'entregador'].includes(String(req.body?.perfil_base))
      ? String(req.body.perfil_base)
      : 'vendedor';
    const codigo = cleanNome
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_|_$/g, '')
      .slice(0, 48);
    const perms = sanitizeGranularPerms(req.body?.permissoes);

    if (cleanNome.length < 2 || !codigo) {
      res.status(400).json({ ok: false, error: 'Informe um nome válido para o perfil.' });
      return;
    }

    try {
      const roleRes = await fetch(`${auth.cfg.url}/rest/v1/equipe_perfis_modelo`, {
        method: 'POST',
        headers: { ...auth.cfg.headers, Prefer: 'return=representation' },
        body: JSON.stringify({
          empresa_id: auth.targetEmpresaId,
          codigo,
          nome: cleanNome,
          descricao: cleanDesc,
          perfil_base: perfilBase,
          sistema: false,
          permissoes: perms,
          ativo: true,
        }),
      });
      if (!roleRes.ok) {
        const errText = await roleRes.text().catch(() => '');
        if (isMissingFase3MigrationText(errText)) {
          res.status(503).json({
            ok: false,
            missingMigration: true,
            error: 'Execute supabase_migracao_fase3_integracoes_equipe_rbac.sql para criar perfis personalizados.',
          });
          return;
        }
        res.status(roleRes.status === 409 ? 409 : 500).json({
          ok: false,
          error: roleRes.status === 409 ? 'Já existe um perfil com este nome nesta empresa.' : 'Não foi possível salvar o perfil.',
        });
        return;
      }

      const role = ((await roleRes.json().catch(() => [])) as Array<any>)?.[0];
      await recordTeamAudit(auth.cfg, {
        empresaId: auth.targetEmpresaId,
        autorId: auth.callerAuthId,
        autorNome: String(auth.caller.nome || 'Administrador'),
        acao: 'perfil_modelo_criado',
        resumo: `Criou o perfil personalizado "${cleanNome}".`,
        detalhes: { codigo, perfil_base: perfilBase },
      });

      res.status(201).json({ ok: true, data: { role } });
    } catch {
      res.status(500).json({ ok: false, error: 'Erro interno ao criar perfil.' });
    }
  });

  // GET /api/team/audit — Histórico imutável de auditoria da equipe
  app.get('/api/team/audit', teamLimiter, async (req, res) => {
    const auth = await requireTeamAuth(req, res, {
      requiredPerms: ['equipe.visualizar'],
      requestedEmpresaId: req.query.empresaId,
    });
    if (!auth) return;

    const limit = Math.min(200, Math.max(10, Number(req.query.limit) || 100));
    try {
      const aUrl = new URL(`${auth.cfg.url}/rest/v1/equipe_auditoria`);
      aUrl.searchParams.set('select', '*');
      aUrl.searchParams.set('empresa_id', `eq.${auth.targetEmpresaId}`);
      aUrl.searchParams.set('order', 'created_at.desc');
      aUrl.searchParams.set('limit', String(limit));
      const aRes = await fetch(aUrl.toString(), { headers: auth.cfg.headers });
      if (!aRes.ok) {
        const errText = await aRes.text().catch(() => '');
        console.warn('[Team] Falha ao consultar equipe_auditoria:', aRes.status, errText);
        if (isMissingFase3MigrationText(errText) || aRes.status === 404) {
          res.json({
            ok: true,
            data: [],
            missingMigration: true,
            warning:
              'Tabela de auditoria (equipe_auditoria) não encontrada neste banco. Exibindo lista vazia.',
          });
          return;
        }
        res.status(500).json({
          ok: false,
          error: extractSafeDbError(
            errText,
            aRes.status,
            'Não foi possível carregar a auditoria'
          ),
        });
        return;
      }
      const data = await aRes.json().catch(() => []);
      res.json({ ok: true, data: Array.isArray(data) ? data : [] });
    } catch (err) {
      console.error('[Team] Erro interno ao consultar auditoria:', err);
      res.status(500).json({ ok: false, error: 'Erro interno ao consultar auditoria.' });
    }
  });


  // POST /api/team/self-password — Alteração de senha pelo próprio funcionário (com verificação da senha atual)
  app.post('/api/team/self-password', teamLimiter, async (req, res) => {
    const auth = await requireTeamAuth(req, res, {});
    if (!auth) return;

    const currentPassword = String(req.body?.currentPassword || '');
    const newPassword = String(req.body?.newPassword || '');
    if (!currentPassword || !newPassword) {
      res.status(400).json({ ok: false, error: 'Informe a senha atual e a nova senha.' });
      return;
    }
    if (newPassword.length < 8 || !/[A-Za-z]/.test(newPassword) || !/\d/.test(newPassword)) {
      res.status(400).json({
        ok: false,
        error: 'A nova senha deve ter pelo menos 8 caracteres, com letras e números.',
      });
      return;
    }
    if (currentPassword === newPassword) {
      res.status(400).json({ ok: false, error: 'A nova senha deve ser diferente da senha atual.' });
      return;
    }

    const callerEmail = String(auth.caller.email || '').trim().toLowerCase();
    const anonKey = getSupabaseAnonKeyServer();
    if (!callerEmail || !anonKey) {
      res.status(503).json({
        ok: false,
        error: 'Configuração de autenticação incompleta neste servidor para validar a senha atual.',
      });
      return;
    }

    try {
      const verifyRes = await fetch(`${auth.cfg.url}/auth/v1/token?grant_type=password`, {
        method: 'POST',
        headers: {
          apikey: anonKey,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ email: callerEmail, password: currentPassword }),
      });
      if (!verifyRes.ok) {
        res.status(401).json({ ok: false, error: 'Senha atual incorreta.' });
        return;
      }

      const updRes = await fetch(`${auth.cfg.url}/auth/v1/admin/users/${encodeURIComponent(auth.callerAuthId)}`, {
        method: 'PUT',
        headers: auth.cfg.headers,
        body: JSON.stringify({ password: newPassword }),
      });
      if (!updRes.ok) {
        res.status(500).json({ ok: false, error: 'Não foi possível atualizar sua senha agora.' });
        return;
      }

      const dbUrl = new URL(`${auth.cfg.url}/rest/v1/usuarios_equipe`);
      dbUrl.searchParams.set('id', `eq.${String(auth.caller.id)}`);
      dbUrl.searchParams.set('empresa_id', `eq.${auth.targetEmpresaId}`);
      await fetch(dbUrl.toString(), {
        method: 'PATCH',
        headers: { ...auth.cfg.headers, Prefer: 'return=minimal' },
        body: JSON.stringify({ trocar_senha_primeiro_acesso: false }),
      });

      await recordTeamAudit(auth.cfg, {
        empresaId: auth.targetEmpresaId,
        usuarioAlvoId: String(auth.caller.id || '') || null,
        usuarioAlvoNome: String(auth.caller.nome || callerEmail),
        autorId: String(auth.caller.id || '') || null,
        autorNome: String(auth.caller.nome || callerEmail),
        acao: 'senha_alterada_propria',
        resumo: 'Funcionário alterou a própria senha após confirmar a credencial atual.',
        detalhes: {},
      });

      res.json({ ok: true, message: 'Sua senha foi atualizada com sucesso.' });
    } catch {
      res.status(500).json({ ok: false, error: 'Erro interno ao atualizar a senha.' });
    }
  });

  // POST /api/team/complete-first-access — Libera APENAS trocar_senha_primeiro_acesso=false para o próprio funcionário autenticado
  app.post('/api/team/complete-first-access', teamLimiter, async (req, res) => {
    const auth = await requireTeamAuth(req, res, {});
    if (!auth) return;

    // Rejeita tentativa explícita de alterar outro funcionário, perfil, permissões ou vínculo
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const forbiddenKeys = [
      'id',
      'memberId',
      'userId',
      'auth_user_id',
      'perfil',
      'cargo',
      'empresa_id',
      'empresaId',
      'ativo',
      'status_acesso',
      'permissoes',
      'permissoes_granulares',
      'gerenciar_equipe',
      'is_super_admin',
    ];
    const attemptedForbidden = forbiddenKeys.find((k) => k in body);
    if (attemptedForbidden) {
      res.status(403).json({
        ok: false,
        error: 'Sem permissão para alterar perfil, permissões ou vínculo.',
      });
      return;
    }

    try {
      const callerId = String(auth.caller.id || '').trim();
      if (!callerId) {
        res.status(403).json({ ok: false, error: 'Cadastro de funcionário não identificado.' });
        return;
      }

      const dbUrl = new URL(`${auth.cfg.url}/rest/v1/usuarios_equipe`);
      dbUrl.searchParams.set('id', `eq.${callerId}`);
      dbUrl.searchParams.set('auth_user_id', `eq.${auth.callerAuthId}`);
      dbUrl.searchParams.set('empresa_id', `eq.${auth.targetEmpresaId}`);
      const patchRes = await fetch(dbUrl.toString(), {
        method: 'PATCH',
        headers: { ...auth.cfg.headers, Prefer: 'return=minimal' },
        body: JSON.stringify({ trocar_senha_primeiro_acesso: false }),
      });

      if (!patchRes.ok) {
        const errText = await patchRes.text().catch(() => '');
        res.status(500).json({
          ok: false,
          error: /Sem permiss/i.test(errText)
            ? 'O gatilho do banco bloqueou a atualização do indicador de primeiro acesso. Aplique supabase_migracao_fase5_primeiro_acesso_senha.sql no Supabase.'
            : 'Não foi possível atualizar o indicador de primeiro acesso no servidor.',
        });
        return;
      }

      await recordTeamAudit(auth.cfg, {
        empresaId: auth.targetEmpresaId,
        usuarioAlvoId: callerId,
        usuarioAlvoNome: String(auth.caller.nome || auth.caller.email || 'Funcionário'),
        autorId: callerId,
        autorNome: String(auth.caller.nome || auth.caller.email || 'Funcionário'),
        acao: 'primeiro_acesso_senha_definida',
        resumo: 'Funcionário concluiu a definição da senha pessoal no primeiro acesso.',
        detalhes: {},
      });

      res.json({ ok: true, message: 'Primeiro acesso concluído com sucesso.' });
    } catch {
      res.status(500).json({ ok: false, error: 'Erro interno ao liberar primeiro acesso.' });
    }
  });

  // =========================================================================
  // FASE 4 — CONSULTA SEGURA DE PEDIDO POR TELEFONE + NÚMERO DO PEDIDO
  // Sem criação de conta, sem senha, sem SMS, sem exposição de dados internos.
  // =========================================================================
  const orderIdentifyLimiter = createRateLimiter('order-identify', 20);
  const orderLookupLimiter = createRateLimiter('order-lookup', 15);
  const orderLookupFailBuckets = new Map<string, { count: number; lockUntil: number; firstAt: number }>();
  const ORDER_LOOKUP_MAX_FAILS = 6;
  const ORDER_LOOKUP_WINDOW_MS = 10 * 60 * 1000;
  const ORDER_LOOKUP_LOCK_MS = 10 * 60 * 1000;

  const normalizeLookupPhone = (raw: unknown): string => {
    const digits = String(raw || '').replace(/\D/g, '');
    if ((digits.length === 12 || digits.length === 13) && digits.startsWith('55')) {
      return digits.slice(2);
    }
    return digits;
  };

  const normalizeOrderCodeServer = (raw: unknown): string =>
    String(raw || '')
      .trim()
      .replace(/^#+/, '')
      .replace(/\s+/g, '')
      .toLowerCase();

  const mapPublicOrderStatus = (
    rawStatus: unknown
  ): { visual: 'pendente' | 'em_preparacao' | 'em_rota' | 'entregue' | 'cancelado'; label: string } => {
    switch (String(rawStatus || '').trim().toLowerCase()) {
      case 'pendente':
        return { visual: 'pendente', label: 'Pendente' };
      case 'em_analise':
      case 'analise':
        return { visual: 'em_preparacao', label: 'Em análise' };
      case 'remarcar':
        return { visual: 'em_preparacao', label: 'Em preparação' };
      case 'em_rota':
      case 'proxima':
        return { visual: 'em_rota', label: 'Em rota' };
      case 'entregue':
        return { visual: 'entregue', label: 'Entregue' };
      case 'cancelado':
        return { visual: 'cancelado', label: 'Cancelado' };
      default:
        return { visual: 'pendente', label: 'Pendente' };
    }
  };

  const getLookupFailKey = (req: express.Request, empresaSlug: string, phone: string): string => {
    const forwarded = String(req.headers['x-forwarded-for'] || '')
      .split(',')[0]
      .trim();
    const ip = forwarded || req.socket.remoteAddress || 'unknown';
    return `${ip}:${empresaSlug}:${phone}`;
  };

  const checkLookupLockout = (key: string): number => {
    const now = Date.now();
    const entry = orderLookupFailBuckets.get(key);
    if (!entry) return 0;
    if (entry.lockUntil > now) {
      return Math.ceil((entry.lockUntil - now) / 1000);
    }
    if (now - entry.firstAt > ORDER_LOOKUP_WINDOW_MS) {
      orderLookupFailBuckets.delete(key);
    }
    return 0;
  };

  const recordLookupFailure = (key: string): void => {
    const now = Date.now();
    const current = orderLookupFailBuckets.get(key);
    if (!current || now - current.firstAt > ORDER_LOOKUP_WINDOW_MS) {
      orderLookupFailBuckets.set(key, { count: 1, lockUntil: 0, firstAt: now });
      return;
    }
    const nextCount = current.count + 1;
    orderLookupFailBuckets.set(key, {
      count: nextCount,
      firstAt: current.firstAt,
      lockUntil: nextCount >= ORDER_LOOKUP_MAX_FAILS ? now + ORDER_LOOKUP_LOCK_MS : 0,
    });
  };

  const isMissingOrderLookupRpc = (text: string): boolean =>
    /rpc_consultar_pedido_cliente|PGRST202|42883|does not exist/i.test(text || '');

  const resolvePublicOrderLookupFallback = async (
    cfg: { url: string; headers: Record<string, string> },
    empresaSlug: string,
    phone: string,
    code: string
  ): Promise<
    | { ok: true; etapa: 'identificacao'; status: 'nao_encontrado' | 'confirmacao_necessaria'; multiplosCadastros: boolean }
    | { ok: true; etapa: 'consulta'; encontrado: false }
    | { ok: true; etapa: 'consulta'; encontrado: true; pedido: Record<string, unknown> }
    | { ok: false; error: string }
  > => {
    const empUrl = new URL(`${cfg.url}/rest/v1/empresas`);
    empUrl.searchParams.set('select', 'id');
    empUrl.searchParams.set('slug', `eq.${empresaSlug}`);
    empUrl.searchParams.set('limit', '1');
    const empRes = await fetch(empUrl.toString(), { headers: cfg.headers });
    if (!empRes.ok) {
      return { ok: false, error: 'Não foi possível validar a loja agora.' };
    }
    const empRow = ((await empRes.json().catch(() => [])) as Array<{ id?: string }>)?.[0];
    if (!empRow?.id) {
      return code
        ? { ok: true, etapa: 'consulta', encontrado: false }
        : { ok: true, etapa: 'identificacao', status: 'nao_encontrado', multiplosCadastros: false };
    }
    const empresaId = String(empRow.id);

    // Filtra apenas clientes da empresa atual usando os últimos 4 dígitos para reduzir tráfego,
    // depois compara o número normalizado completo com DDD em memória (sem escolher arbitrariamente).
    const last4 = phone.slice(-4);
    const cliUrl = new URL(`${cfg.url}/rest/v1/clientes`);
    cliUrl.searchParams.set('select', 'id,telefone');
    cliUrl.searchParams.set('empresa_id', `eq.${empresaId}`);
    cliUrl.searchParams.set('telefone', `ilike.*${last4}*`);
    cliUrl.searchParams.set('limit', '200');
    const cliRes = await fetch(cliUrl.toString(), { headers: cfg.headers });
    if (!cliRes.ok) {
      return { ok: false, error: 'Não foi possível consultar os cadastros da loja agora.' };
    }
    const cliRows = (await cliRes.json().catch(() => [])) as Array<{ id?: string; telefone?: string | null }>;
    const matchedClientIds = cliRows
      .filter((c) => c?.id && normalizeLookupPhone(c.telefone) === phone)
      .map((c) => String(c.id));

    if (!code) {
      if (matchedClientIds.length === 0) {
        return {
          ok: true,
          etapa: 'identificacao',
          status: 'nao_encontrado',
          multiplosCadastros: false,
        };
      }
      return {
        ok: true,
        etapa: 'identificacao',
        status: 'confirmacao_necessaria',
        multiplosCadastros: matchedClientIds.length > 1,
      };
    }

    if (matchedClientIds.length === 0) {
      return { ok: true, etapa: 'consulta', encontrado: false };
    }

    const pedUrl = new URL(`${cfg.url}/rest/v1/pedidos`);
    pedUrl.searchParams.set(
      'select',
      'id,created_at,status,data_entrega,valor_produtos,taxa_entrega,valor_total,cliente_id,empresa_id'
    );
    pedUrl.searchParams.set('empresa_id', `eq.${empresaId}`);
    pedUrl.searchParams.set('cliente_id', `in.(${matchedClientIds.join(',')})`);
    pedUrl.searchParams.set('order', 'created_at.desc');
    pedUrl.searchParams.set('limit', '200');
    const pedRes = await fetch(pedUrl.toString(), { headers: cfg.headers });
    if (!pedRes.ok) {
      return { ok: false, error: 'Não foi possível consultar os pedidos agora.' };
    }
    const pedRows = (await pedRes.json().catch(() => [])) as Array<Record<string, any>>;
    const matchedOrder = pedRows.find((p) => {
      const idStr = String(p.id || '').toLowerCase();
      if (!idStr) return false;
      if (String(p.empresa_id || '') !== empresaId) return false;
      if (!matchedClientIds.includes(String(p.cliente_id || ''))) return false;
      return idStr === code || (code.length === 8 && idStr.slice(0, 8) === code);
    });

    if (!matchedOrder) {
      return { ok: true, etapa: 'consulta', encontrado: false };
    }

    const itensUrl = new URL(`${cfg.url}/rest/v1/pedido_itens`);
    itensUrl.searchParams.set('select', 'produto_nome,quantidade');
    itensUrl.searchParams.set('pedido_id', `eq.${String(matchedOrder.id)}`);
    itensUrl.searchParams.set('limit', '100');
    const itensRes = await fetch(itensUrl.toString(), { headers: cfg.headers });
    const rawItens = itensRes.ok
      ? ((await itensRes.json().catch(() => [])) as Array<{ produto_nome?: string | null; quantidade?: number | null }>)
      : [];

    const mappedStatus = mapPublicOrderStatus(matchedOrder.status);
    return {
      ok: true,
      etapa: 'consulta',
      encontrado: true,
      pedido: {
        numero_pedido: String(matchedOrder.id).slice(0, 8).toUpperCase(),
        data_compra: matchedOrder.created_at || null,
        data_prevista_entrega: matchedOrder.data_entrega || null,
        status: String(matchedOrder.status || 'pendente'),
        status_visual: mappedStatus.visual,
        status_label: mappedStatus.label,
        valor_produtos: Number(matchedOrder.valor_produtos || 0),
        taxa_entrega: Number(matchedOrder.taxa_entrega || 0),
        valor_total: Number(matchedOrder.valor_total || 0),
        itens: rawItens.map((it) => ({
          nome: String(it.produto_nome || 'Produto').trim() || 'Produto',
          quantidade: Number(it.quantidade || 1),
        })),
      },
    };
  };

  // POST /api/storefront/orders/identify — Etapa 1: localizar cliente por telefone sem expor histórico nem PII
  app.post('/api/storefront/orders/identify', orderIdentifyLimiter, async (req, res) => {
    const cfg = getSupabaseAdminConfig();
    if (!cfg) {
      res.status(503).json({
        ok: false,
        error: 'Consulta de pedidos indisponível no momento neste servidor.',
      });
      return;
    }

    const empresaSlug = String(req.body?.empresaSlug || '')
      .trim()
      .toLowerCase();
    const phone = normalizeLookupPhone(req.body?.telefone);
    if (!empresaSlug || !/^[a-z0-9-]+$/.test(empresaSlug)) {
      res.status(400).json({ ok: false, error: 'Loja não identificada.' });
      return;
    }
    if (phone.length < 10 || phone.length > 11) {
      res.status(400).json({ ok: false, error: 'Informe um telefone válido com DDD.' });
      return;
    }

    try {
      const rpcRes = await fetch(`${cfg.url}/rest/v1/rpc/rpc_consultar_pedido_cliente`, {
        method: 'POST',
        headers: cfg.headers,
        body: JSON.stringify({
          p_empresa_slug: empresaSlug,
          p_telefone: phone,
          p_numero_pedido: null,
        }),
      });

      if (rpcRes.ok) {
        const payload = (await rpcRes.json().catch(() => null)) as Record<string, any> | null;
        if (payload?.ok) {
          res.json({
            ok: true,
            status: payload.status === 'confirmacao_necessaria' ? 'confirmacao_necessaria' : 'nao_encontrado',
            multiplosCadastros: Boolean(payload.multiplos_cadastros),
            requiresOrderNumber: Boolean(payload.confirmacao_necessaria),
          });
          return;
        }
      } else {
        const errText = await rpcRes.text().catch(() => '');
        if (!isMissingOrderLookupRpc(errText)) {
          res.status(500).json({ ok: false, error: 'Não foi possível verificar seu telefone agora.' });
          return;
        }
      }

      const fallback = await resolvePublicOrderLookupFallback(cfg, empresaSlug, phone, '');
      if (fallback.ok === false) {
        res.status(500).json({ ok: false, error: (fallback as { error: string }).error });
        return;
      }
      if (fallback.etapa === 'identificacao') {
        res.json({
          ok: true,
          status: fallback.status,
          multiplosCadastros: fallback.multiplosCadastros,
          requiresOrderNumber: fallback.status === 'confirmacao_necessaria',
        });
        return;
      }
      res.json({ ok: true, status: 'nao_encontrado', multiplosCadastros: false, requiresOrderNumber: false });
    } catch {
      res.status(500).json({ ok: false, error: 'Erro interno ao verificar telefone.' });
    }
  });

  // POST /api/storefront/orders/lookup — Etapa 2: validação quádrupla (telefone + pedido + cliente + empresa)
  app.post('/api/storefront/orders/lookup', orderLookupLimiter, async (req, res) => {
    const cfg = getSupabaseAdminConfig();
    if (!cfg) {
      res.status(503).json({
        ok: false,
        error: 'Consulta de pedidos indisponível no momento neste servidor.',
      });
      return;
    }

    const empresaSlug = String(req.body?.empresaSlug || '')
      .trim()
      .toLowerCase();
    const phone = normalizeLookupPhone(req.body?.telefone);
    const code = normalizeOrderCodeServer(req.body?.numeroPedido);

    if (!empresaSlug || !/^[a-z0-9-]+$/.test(empresaSlug)) {
      res.status(400).json({ ok: false, error: 'Loja não identificada.' });
      return;
    }
    if (phone.length < 10 || phone.length > 11) {
      res.status(400).json({ ok: false, error: 'Informe um telefone válido com DDD.' });
      return;
    }
    if (!/^[0-9a-f-]{8,36}$/.test(code) || (code.length !== 8 && !UUID_RE_PIN.test(code))) {
      res.status(400).json({
        ok: false,
        error: 'Informe o número do pedido com 8 caracteres (ex.: #A1B2C3D4) ou o código completo.',
      });
      return;
    }

    const failKey = getLookupFailKey(req, empresaSlug, phone);
    const retryAfter = checkLookupLockout(failKey);
    if (retryAfter > 0) {
      res.status(429).json({
        ok: false,
        retryAfterSeconds: retryAfter,
        error: `Muitas tentativas inválidas. Aguarde ${Math.ceil(retryAfter / 60)} min para tentar novamente.`,
      });
      return;
    }

    try {
      let lookupResult:
        | { ok: true; encontrado: false }
        | { ok: true; encontrado: true; pedido: Record<string, unknown> }
        | null = null;

      const rpcRes = await fetch(`${cfg.url}/rest/v1/rpc/rpc_consultar_pedido_cliente`, {
        method: 'POST',
        headers: cfg.headers,
        body: JSON.stringify({
          p_empresa_slug: empresaSlug,
          p_telefone: phone,
          p_numero_pedido: code,
        }),
      });

      if (rpcRes.ok) {
        const payload = (await rpcRes.json().catch(() => null)) as Record<string, any> | null;
        if (payload?.ok && payload?.etapa === 'consulta') {
          if (payload.encontrado && payload.pedido) {
            lookupResult = { ok: true, encontrado: true, pedido: payload.pedido };
          } else {
            lookupResult = { ok: true, encontrado: false };
          }
        }
      } else {
        const errText = await rpcRes.text().catch(() => '');
        if (!isMissingOrderLookupRpc(errText)) {
          res.status(500).json({ ok: false, error: 'Não foi possível consultar o pedido agora.' });
          return;
        }
      }

      if (!lookupResult) {
        const fallback = await resolvePublicOrderLookupFallback(cfg, empresaSlug, phone, code);
        if (!fallback.ok) {
          res.status(500).json({ ok: false, error: (fallback as { error: string }).error });
          return;
        }
        if (fallback.etapa === 'consulta') {
          lookupResult = fallback;
        } else {
          lookupResult = { ok: true, encontrado: false };
        }
      }

      if (!lookupResult.encontrado) {
        recordLookupFailure(failKey);
        res.status(404).json({
          ok: false,
          encontrado: false,
          error:
            'Não encontramos um pedido com essa combinação de telefone e número do pedido nesta loja.',
        });
        return;
      }

      orderLookupFailBuckets.delete(failKey);
      res.json({
        ok: true,
        encontrado: true,
        pedido: lookupResult.pedido,
      });
    } catch {
      res.status(500).json({ ok: false, error: 'Erro interno ao consultar o pedido.' });
    }
  });


  if (process.env.NODE_ENV !== 'production') {
    const disableHmr = process.env.DISABLE_HMR === 'true';
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      plugins: disableHmr
        ? [
            {
              name: 'disable-hmr-client-ws',
              enforce: 'post',
              transform(code, id) {
                if (id.includes('vite/dist/client/client.mjs')) {
                  return {
                    code: code
                      .replace(
                        'transport.connect(createHMRHandler(handleMessage));',
                        '/* HMR disabled: skip WebSocket connect */'
                      )
                      .replace(
                        'throw new Error("send was called before connect");',
                        'return; /* HMR disabled: ignore send before connect */'
                      )
                      .replace(
                        'ws.send(JSON.stringify(data));',
                        'if (ws && ws.readyState === ws.OPEN) ws.send(JSON.stringify(data));'
                      ),
                    map: null,
                  };
                }
              },
            },
          ]
        : [],
      server: {
        middlewareMode: true,
        ws: disableHmr ? false : undefined,
        hmr: disableHmr ? false : { server: httpServer },
      },
      appType: 'spa',
    });
    // Em desenvolvimento, injeta metadados e manifest dinâmicos para rotas públicas das lojas antes do SPA
    app.get(
      ['/', '/loja', '/loja/:slug', '/lojavirtual', '/lojavirtual/:slug', '/pedido', '/pedido/:slug'],
      async (req, res, next) => {
        try {
          const meta = await resolveRequestTenantMeta(req);
          if (!meta) return next();
          const rawHtml = fs.readFileSync(path.join(__dirname, 'index.html'), 'utf-8');
          const transformed = await vite.transformIndexHtml(req.originalUrl, rawHtml);
          res
            .status(200)
            .set({
              'Content-Type': 'text/html; charset=utf-8',
              'Cache-Control': 'no-cache, no-store, must-revalidate',
            })
            .send(injectMetaIntoHtml(transformed, meta));
        } catch {
          next();
        }
      }
    );
    app.use(vite.middlewares);
  } else {
    const distDir = path.join(__dirname, 'dist');
    app.use(express.static(distDir, { index: false }));
    app.all('/api/*', (_req, res) => {
      res.status(404).json({ error: 'Rota de API não encontrada.' });
    });
    app.get('*', async (req, res) => {
      const indexPath = path.join(distDir, 'index.html');
      try {
        const meta = await resolveRequestTenantMeta(req);
        if (meta && fs.existsSync(indexPath)) {
          const rawHtml = fs.readFileSync(indexPath, 'utf-8');
          res
            .status(200)
            .set({
              'Content-Type': 'text/html; charset=utf-8',
              'Cache-Control': 'no-cache, no-store, must-revalidate',
            })
            .send(injectMetaIntoHtml(rawHtml, meta));
          return;
        }
      } catch {
        // fallback para index.html padrão
      }
      res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
      res.sendFile(indexPath);
    });
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`Server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
