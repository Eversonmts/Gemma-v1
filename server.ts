import express from 'express';
import crypto from 'crypto';
import fs from 'fs';
import http from 'http';
import path from 'path';
import { fileURLToPath } from 'url';
import dotenv from 'dotenv';
import { GoogleGenAI } from '@google/genai';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const GEMINI_MODEL = 'gemini-4-hydrogen';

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
  app.use(express.json({ limit: '1mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true });
  });

  app.get('/api/gemini/status', (_req, res) => {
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
    if (!val) return '';
    if (/^https?:\/\//i.test(val)) return val;
    if (val.startsWith('/') && !val.startsWith('//')) return val;
    return '';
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
    const pathMatch = /^\/lojavirtual\/([^/?#]+)/i.exec(reqPath);
    const pathSlug = pathMatch?.[1]
      ? sanitizeSlugServer(decodeURIComponent(pathMatch[1]))
      : '';
    const isStorefrontPath =
      reqPath === '/lojavirtual' || reqPath.startsWith('/lojavirtual/');
    const isTenantRoot = !isIgnoredHost && (reqPath === '/' || reqPath === '');

    if (!isStorefrontPath && !isTenantRoot) return null;

    const querySlug = sanitizeSlugServer(
      String(
        req.query?.empresa ||
          req.query?.tenant ||
          req.query?.store ||
          (req.query?.loja !== 'loja' ? req.query?.loja || '' : '')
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
    }

    const proto = String(req.headers['x-forwarded-proto'] || req.protocol || 'https')
      .split(',')[0]
      .trim();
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
    const rawSeoImage = isSafeHttpUrlServer(empresa?.seo_imagem_url);
    const imageUrl = rawSeoImage
      ? rawSeoImage.startsWith('/')
        ? `${origin}${rawSeoImage}`
        : rawSeoImage
      : `${origin}/api/og-placeholder.svg?${ogParams.toString()}`;
    const rawFavicon = isSafeHttpUrlServer(empresa?.favicon_url);
    const rawLogo = isSafeHttpUrlServer(empresa?.logo_url);
    const faviconUrl =
      rawFavicon ||
      rawLogo ||
      `${origin}/api/og-placeholder.svg?${ogParams.toString()}`;
    const pageUrl = `${origin}${req.originalUrl || reqPath}`;

    return {
      title,
      description,
      imageUrl,
      pageUrl,
      faviconUrl,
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

    const jsonLd = JSON.stringify({
      '@context': 'https://schema.org',
      '@type': 'Store',
      name: meta.storeName,
      description: meta.description,
      url: meta.pageUrl,
      image: meta.imageUrl,
    }).replace(/</g, '\\u003c');

    const tags = [
      `<meta name="description" content="${d}" />`,
      `<meta name="theme-color" content="${color}" />`,
      `<meta name="apple-mobile-web-app-title" content="${name}" />`,
      `<meta property="og:type" content="website" />`,
      `<meta property="og:site_name" content="${name}" />`,
      `<meta property="og:title" content="${t}" />`,
      `<meta property="og:description" content="${d}" />`,
      `<meta property="og:url" content="${u}" />`,
      `<meta property="og:image" content="${img}" />`,
      `<meta name="twitter:card" content="summary_large_image" />`,
      `<meta name="twitter:title" content="${t}" />`,
      `<meta name="twitter:description" content="${d}" />`,
      `<meta name="twitter:image" content="${img}" />`,
      `<link rel="icon" href="${fav}" />`,
      `<link rel="apple-touch-icon" href="${fav}" />`,
      `<script type="application/ld+json">${jsonLd}</script>`,
    ].join('\n    ');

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

  app.post('/api/gemini/chat', chatRateLimiter, async (req, res) => {
    const ai = getGeminiClient();
    if (!ai) {
      res.status(503).json({
        error: 'GEMINI_API_KEY não configurada no servidor.',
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
        error: 'GEMINI_API_KEY não configurada no servidor.',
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
    // Em desenvolvimento, injeta metadados dinâmicos para rotas da loja virtual antes do SPA
    app.get(['/lojavirtual', '/lojavirtual/:slug'], async (req, res, next) => {
      try {
        const meta = await resolveRequestTenantMeta(req);
        if (!meta) return next();
        const rawHtml = fs.readFileSync(path.join(__dirname, 'index.html'), 'utf-8');
        const transformed = await vite.transformIndexHtml(req.originalUrl, rawHtml);
        res
          .status(200)
          .set({ 'Content-Type': 'text/html; charset=utf-8' })
          .send(injectMetaIntoHtml(transformed, meta));
      } catch {
        next();
      }
    });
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
            .set({ 'Content-Type': 'text/html; charset=utf-8' })
            .send(injectMetaIntoHtml(rawHtml, meta));
          return;
        }
      } catch {
        // fallback para index.html padrão
      }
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
