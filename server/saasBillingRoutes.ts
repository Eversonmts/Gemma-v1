import crypto from 'crypto';
import type express from 'express';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const PERIODICIDADE_DAYS: Record<string, number> = {
  mensal: 30,
  trimestral: 90,
  semestral: 180,
  anual: 365,
};

function getSupabaseServerConfig() {
  const url = (process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '')
    .trim()
    .replace(/\/+$/, '');
  const serviceRoleKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  const anonKey = (
    process.env.SUPABASE_ANON_KEY ||
    process.env.VITE_SUPABASE_ANON_KEY ||
    ''
  ).trim();
  return { url, serviceRoleKey, anonKey };
}

function getAppOrigin(req: express.Request): string {
  const configured = (process.env.APP_URL || '').trim().replace(/\/+$/, '');
  if (configured && /^https?:\/\//i.test(configured)) {
    return configured;
  }
  const host = String(req.headers['x-forwarded-host'] || req.headers.host || '')
    .split(',')[0]
    .trim();
  const rawProto = String(req.headers['x-forwarded-proto'] || req.protocol || 'https')
    .split(',')[0]
    .trim();
  const isLocal = /^(localhost|127\.0\.0\.1)(:\d+)?$/i.test(host);
  return `${isLocal ? rawProto : 'https'}://${host || 'www.lojaky.com.br'}`;
}

function emvField(id: string, value: string): string {
  return `${id}${String(value.length).padStart(2, '0')}${value}`;
}

function crc16Ccitt(payload: string): string {
  let crc = 0xffff;
  for (let i = 0; i < payload.length; i++) {
    crc ^= payload.charCodeAt(i) << 8;
    for (let j = 0; j < 8; j++) {
      crc = (crc & 0x8000) !== 0 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
    }
  }
  return crc.toString(16).toUpperCase().padStart(4, '0');
}

function buildPixBrCode(params: {
  chave: string;
  titular?: string | null;
  valor: number;
  txid: string;
}): string {
  const cleanKey = String(params.chave || '').trim();
  if (!cleanKey) return '';
  const merchantName =
    String(params.titular || 'RECEBEDOR')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-zA-Z0-9 .\-]/g, '')
      .trim()
      .slice(0, 25)
      .toUpperCase() || 'RECEBEDOR';
  const txid =
    String(params.txid || '***')
      .replace(/[^a-zA-Z0-9]/g, '')
      .slice(0, 25) || '***';
  const merchantAccount =
    emvField('00', 'br.gov.bcb.pix') + emvField('01', cleanKey);
  const payload =
    emvField('00', '01') +
    emvField('01', '12') +
    emvField('26', merchantAccount) +
    emvField('52', '0000') +
    emvField('53', '986') +
    (params.valor > 0 ? emvField('54', params.valor.toFixed(2)) : '') +
    emvField('58', 'BR') +
    emvField('59', merchantName) +
    emvField('60', 'BRASIL') +
    emvField('62', emvField('05', txid)) +
    '6304';
  return `${payload}${crc16Ccitt(payload)}`;
}

function addDaysIso(baseDate: string | null | undefined, days: number): string {
  const now = new Date();
  let start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  if (baseDate) {
    const parsed = new Date(baseDate.length === 10 ? `${baseDate}T00:00:00Z` : baseDate);
    if (!Number.isNaN(parsed.getTime()) && parsed.getTime() > start.getTime()) {
      start = new Date(
        Date.UTC(parsed.getUTCFullYear(), parsed.getUTCMonth(), parsed.getUTCDate())
      );
    }
  }
  start.setUTCDate(start.getUTCDate() + Math.max(1, Math.round(days)));
  return start.toISOString().slice(0, 10);
}

function timingSafeEqualsStr(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function isSafeProofUrl(raw: unknown): string | null {
  const val = String(raw || '').trim();
  if (!val) return null;
  if (/^https?:\/\//i.test(val)) return val.slice(0, 1000);
  if (/^data:image\/(png|jpe?g|webp|gif);base64,/i.test(val) && val.length <= 2_500_000) {
    return val;
  }
  return null;
}

interface VerifiedCaller {
  authUserId: string;
  email: string;
  teamId: string;
  empresaId: string | null;
  perfil: string;
  isSuperAdmin: boolean;
}

async function verifyCaller(
  req: express.Request
): Promise<{ ok: true; caller: VerifiedCaller } | { ok: false; status: number; error: string }> {
  const { url, serviceRoleKey, anonKey } = getSupabaseServerConfig();
  if (!url || !serviceRoleKey) {
    return {
      ok: false,
      status: 503,
      error:
        'Configure SUPABASE_URL e SUPABASE_SERVICE_ROLE_KEY nos Secrets do servidor.',
    };
  }

  const authHeader = String(req.headers.authorization || '');
  const bearer = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  if (!bearer) {
    return { ok: false, status: 401, error: 'Token de autenticação ausente.' };
  }

  const userRes = await fetch(`${url}/auth/v1/user`, {
    headers: { apikey: anonKey || serviceRoleKey, Authorization: `Bearer ${bearer}` },
  });
  if (!userRes.ok) {
    return { ok: false, status: 401, error: 'Sessão inválida ou expirada.' };
  }
  const userJson = (await userRes.json().catch(() => null)) as {
    id?: string;
    email?: string;
  } | null;
  const authUserId = String(userJson?.id || '').trim();
  const email = String(userJson?.email || '').trim().toLowerCase();
  if (!UUID_RE.test(authUserId)) {
    return { ok: false, status: 401, error: 'Usuário autenticado não identificado.' };
  }

  const srHeaders = { apikey: serviceRoleKey, Authorization: `Bearer ${serviceRoleKey}` };
  const lookupUrl = new URL(`${url}/rest/v1/usuarios_equipe`);
  lookupUrl.searchParams.set('select', 'id,empresa_id,perfil,ativo,is_super_admin,email');
  lookupUrl.searchParams.set('or', `(auth_user_id.eq.${authUserId},id.eq.${authUserId})`);
  lookupUrl.searchParams.set('limit', '1');
  let rowRes = await fetch(lookupUrl.toString(), { headers: srHeaders });
  let rows = rowRes.ok ? ((await rowRes.json().catch(() => [])) as any[]) : [];

  if ((!rows || rows.length === 0) && email) {
    const emailUrl = new URL(`${url}/rest/v1/usuarios_equipe`);
    emailUrl.searchParams.set('select', 'id,empresa_id,perfil,ativo,is_super_admin,email');
    emailUrl.searchParams.set('email', `ilike.${email}`);
    emailUrl.searchParams.set('limit', '1');
    rowRes = await fetch(emailUrl.toString(), { headers: srHeaders });
    rows = rowRes.ok ? ((await rowRes.json().catch(() => [])) as any[]) : [];
  }

  const row = rows?.[0];
  if (!row || row.ativo !== true) {
    return {
      ok: false,
      status: 403,
      error: 'Usuário sem perfil ativo em usuarios_equipe.',
    };
  }

  return {
    ok: true,
    caller: {
      authUserId,
      email,
      teamId: String(row.id),
      empresaId: row.empresa_id ? String(row.empresa_id) : null,
      perfil: String(row.perfil || ''),
      isSuperAdmin: row.is_super_admin === true,
    },
  };
}

async function markInvoicePaidAndActivate(params: {
  faturaId?: string | null;
  gatewayCobrancaId?: string | null;
  gatewayStatus: string;
  paidAmount?: number | null;
}): Promise<{ ok: boolean; alreadyPaid?: boolean; error?: string }> {
  const { url, serviceRoleKey } = getSupabaseServerConfig();
  if (!url || !serviceRoleKey) {
    return { ok: false, error: 'Supabase service role não configurado.' };
  }
  const srHeaders = {
    apikey: serviceRoleKey,
    Authorization: `Bearer ${serviceRoleKey}`,
    'Content-Type': 'application/json',
  };

  // Busca fatura por id ou gateway_cobranca_id
  const fatUrl = new URL(`${url}/rest/v1/saas_faturas`);
  fatUrl.searchParams.set('select', '*');
  if (params.faturaId && UUID_RE.test(params.faturaId)) {
    fatUrl.searchParams.set('id', `eq.${params.faturaId}`);
  } else if (params.gatewayCobrancaId) {
    fatUrl.searchParams.set('gateway_cobranca_id', `eq.${params.gatewayCobrancaId}`);
  } else {
    return { ok: false, error: 'Referência da fatura ausente.' };
  }
  fatUrl.searchParams.set('limit', '1');

  const fatRes = await fetch(fatUrl.toString(), { headers: srHeaders });
  if (!fatRes.ok) {
    return { ok: false, error: `Falha ao consultar saas_faturas (HTTP ${fatRes.status}).` };
  }
  const fatRows = (await fatRes.json().catch(() => [])) as any[];
  const fatura = fatRows?.[0];
  if (!fatura) {
    return { ok: false, error: 'Fatura não encontrada.' };
  }
  if (String(fatura.status).toLowerCase() === 'paga') {
    return { ok: true, alreadyPaid: true };
  }

  const nowIso = new Date().toISOString();
  const todayIso = nowIso.slice(0, 10);

  // Atualiza fatura para paga
  const updFatRes = await fetch(
    `${url}/rest/v1/saas_faturas?id=eq.${encodeURIComponent(fatura.id)}`,
    {
      method: 'PATCH',
      headers: { ...srHeaders, Prefer: 'return=minimal' },
      body: JSON.stringify({
        status: 'paga',
        data_pagamento: todayIso,
        valor_recebido:
          typeof params.paidAmount === 'number' && params.paidAmount > 0
            ? params.paidAmount
            : Number(fatura.valor) || 0,
        gateway_status: params.gatewayStatus,
        gateway_cobranca_id: params.gatewayCobrancaId || fatura.gateway_cobranca_id || null,
        aprovado_em: nowIso,
        atualizado_em: nowIso,
      }),
    }
  );
  if (!updFatRes.ok) {
    return { ok: false, error: `Falha ao atualizar fatura (HTTP ${updFatRes.status}).` };
  }

  // Descobre periodicidade do plano
  let cycleDays = 30;
  if (fatura.plano_id && UUID_RE.test(String(fatura.plano_id))) {
    const planRes = await fetch(
      `${url}/rest/v1/saas_planos?select=periodicidade&id=eq.${encodeURIComponent(
        fatura.plano_id
      )}&limit=1`,
      { headers: srHeaders }
    );
    if (planRes.ok) {
      const planRows = (await planRes.json().catch(() => [])) as Array<{
        periodicidade?: string;
      }>;
      const per = String(planRows?.[0]?.periodicidade || 'mensal').toLowerCase();
      cycleDays = PERIODICIDADE_DAYS[per] || 30;
    }
  }

  // Busca assinatura atual para somar dias a partir do maior entre hoje e vencimento atual
  const assRes = await fetch(
    `${url}/rest/v1/saas_assinaturas?select=id,data_inicio,data_vencimento&empresa_id=eq.${encodeURIComponent(
      fatura.empresa_id
    )}&limit=1`,
    { headers: srHeaders }
  );
  const assRows = assRes.ok ? ((await assRes.json().catch(() => [])) as any[]) : [];
  const currentAss = assRows?.[0];
  const nextDueDate = addDaysIso(currentAss?.data_vencimento, cycleDays);

  await fetch(`${url}/rest/v1/saas_assinaturas`, {
    method: 'POST',
    headers: { ...srHeaders, Prefer: 'resolution=merge-duplicates,return=minimal' },
    body: JSON.stringify({
      empresa_id: fatura.empresa_id,
      plano_id: fatura.plano_id || null,
      status: 'ativa',
      data_inicio: currentAss?.data_inicio || todayIso,
      data_vencimento: nextDueDate,
      updated_at: nowIso,
    }),
  });

  // Sincroniza tabela empresas de forma aditiva
  await fetch(
    `${url}/rest/v1/empresas?id=eq.${encodeURIComponent(fatura.empresa_id)}`,
    {
      method: 'PATCH',
      headers: { ...srHeaders, Prefer: 'return=minimal' },
      body: JSON.stringify({
        status_assinatura: 'ativa',
        status_operacional: 'ativa',
        proximo_vencimento: nextDueDate,
      }),
    }
  ).catch(() => {});

  return { ok: true, alreadyPaid: false };
}

export function registerSaasBillingRoutes(
  app: express.Express,
  rateLimiter: express.RequestHandler
) {
  // ------------------------------------------------------------
  // 1) POST /api/saas/admin/test-gateway (Super Admin only)
  // ------------------------------------------------------------
  app.post('/api/saas/admin/test-gateway', rateLimiter, async (req, res) => {
    const auth = await verifyCaller(req);
    if (auth.ok === false) {
      res.status(auth.status).json({ ok: false, error: auth.error });
      return;
    }
    if (!auth.caller.isSuperAdmin) {
      res.status(403).json({
        ok: false,
        error: 'Apenas o Superadministrador pode testar os gateways do SaaS.',
      });
      return;
    }

    const provider = String(req.body?.provider || '').trim().toLowerCase();
    if (provider === 'mercadopago') {
      const token = (process.env.MP_ACCESS_TOKEN || '').trim();
      const webhookSecret = (process.env.MP_WEBHOOK_SECRET || '').trim();
      const missing: string[] = [];
      if (!token) missing.push('MP_ACCESS_TOKEN');
      if (!webhookSecret) missing.push('MP_WEBHOOK_SECRET');

      if (!token) {
        res.status(200).json({
          ok: false,
          provider: 'mercadopago',
          configured: false,
          missingSecrets: missing,
          message:
            'MP_ACCESS_TOKEN não configurado nos Secrets do servidor. Defina a variável para ativar cobranças reais.',
        });
        return;
      }

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 5000);
      try {
        const mpRes = await fetch('https://api.mercadopago.com/users/me', {
          headers: { Authorization: `Bearer ${token}` },
          signal: controller.signal,
        });
        if (!mpRes.ok) {
          res.status(200).json({
            ok: false,
            provider: 'mercadopago',
            configured: true,
            missingSecrets: missing,
            httpStatus: mpRes.status,
            message: `MP_ACCESS_TOKEN encontrado, mas a API do Mercado Pago retornou HTTP ${mpRes.status}. Verifique se o token é válido.`,
          });
          return;
        }
        const mpJson = (await mpRes.json().catch(() => ({}))) as {
          nickname?: string;
          site_id?: string;
        };
        res.status(200).json({
          ok: true,
          provider: 'mercadopago',
          configured: true,
          missingSecrets: missing,
          httpStatus: mpRes.status,
          accountInfo: mpJson?.nickname
            ? `${mpJson.nickname}${mpJson.site_id ? ` (${mpJson.site_id})` : ''}`
            : null,
          message: missing.length
            ? `Conexão validada com o Mercado Pago! Atenção: defina também ${missing.join(', ')} para validar webhooks.`
            : 'Conexão com Mercado Pago e segredo de webhook configurados corretamente.',
        });
      } catch {
        res.status(200).json({
          ok: false,
          provider: 'mercadopago',
          configured: true,
          missingSecrets: missing,
          message: 'Tempo esgotado ao consultar a API do Mercado Pago.',
        });
      } finally {
        clearTimeout(timer);
      }
      return;
    }

    if (provider === 'asaas') {
      const apiKey = (process.env.ASAAS_API_KEY || '').trim();
      const webhookToken = (process.env.ASAAS_WEBHOOK_TOKEN || '').trim();
      const missing: string[] = [];
      if (!apiKey) missing.push('ASAAS_API_KEY');
      if (!webhookToken) missing.push('ASAAS_WEBHOOK_TOKEN');
      res.status(200).json({
        ok: Boolean(apiKey),
        provider: 'asaas',
        configured: Boolean(apiKey),
        missingSecrets: missing,
        message: apiKey
          ? missing.length
            ? `ASAAS_API_KEY configurada. Recomendado configurar também ${missing.join(', ')}.`
            : 'Secrets do Asaas configurados no servidor.'
          : 'ASAAS_API_KEY não encontrada nos Secrets do servidor.',
      });
      return;
    }

    if (provider === 'infinitepay') {
      const handle = (process.env.INFINITEPAY_HANDLE || '').trim();
      const apiKey = (process.env.INFINITEPAY_API_KEY || '').trim();
      const webhookSecret = (process.env.INFINITEPAY_WEBHOOK_SECRET || '').trim();
      const missing: string[] = [];
      if (!handle) missing.push('INFINITEPAY_HANDLE');
      if (!apiKey) missing.push('INFINITEPAY_API_KEY');
      if (!webhookSecret) missing.push('INFINITEPAY_WEBHOOK_SECRET');
      res.status(200).json({
        ok: Boolean(handle && apiKey),
        provider: 'infinitepay',
        configured: Boolean(handle && apiKey),
        missingSecrets: missing,
        message:
          handle && apiKey
            ? missing.length
              ? `Credenciais InfinitePay detectadas. Falta configurar: ${missing.join(', ')}.`
              : 'Secrets da InfinitePay configurados no servidor.'
            : `Secrets ausentes para InfinitePay: ${missing.join(', ')}.`,
      });
      return;
    }

    if (provider === 'stripe') {
      const secretKey = (process.env.STRIPE_SECRET_KEY || '').trim();
      const webhookSecret = (process.env.STRIPE_WEBHOOK_SECRET || '').trim();
      const missing: string[] = [];
      if (!secretKey) missing.push('STRIPE_SECRET_KEY');
      if (!webhookSecret) missing.push('STRIPE_WEBHOOK_SECRET');
      res.status(200).json({
        ok: Boolean(secretKey),
        provider: 'stripe',
        configured: Boolean(secretKey),
        missingSecrets: missing,
        message: secretKey
          ? missing.length
            ? `STRIPE_SECRET_KEY configurada. Defina também ${missing.join(', ')} para webhooks.`
            : 'Secrets da Stripe configurados no servidor.'
          : 'STRIPE_SECRET_KEY não encontrada nos Secrets do servidor.',
      });
      return;
    }

    if (provider === 'supabase') {
      const { url, serviceRoleKey } = getSupabaseServerConfig();
      const missing: string[] = [];
      if (!url) missing.push('SUPABASE_URL');
      if (!serviceRoleKey) missing.push('SUPABASE_SERVICE_ROLE_KEY');
      res.status(200).json({
        ok: missing.length === 0,
        provider: 'supabase',
        configured: missing.length === 0,
        missingSecrets: missing,
        message:
          missing.length === 0
            ? 'Supabase Service Role configurado no servidor.'
            : `Variáveis ausentes no servidor: ${missing.join(', ')}.`,
      });
      return;
    }

    res.status(400).json({ ok: false, error: 'Provedor de gateway inválido.' });
  });

  // ------------------------------------------------------------
  // 2) POST /api/saas/checkout (Store Admin or Super Admin)
  // ------------------------------------------------------------
  app.post('/api/saas/checkout', rateLimiter, async (req, res) => {
    const auth = await verifyCaller(req);
    if (auth.ok === false) {
      res.status(auth.status).json({ ok: false, error: auth.error });
      return;
    }

    const empresaId = String(req.body?.empresaId || '').trim();
    const planoId = String(req.body?.planoId || '').trim();
    const metodo = String(req.body?.metodo || '').trim().toLowerCase();
    const observacao = String(req.body?.observacao || '').trim().slice(0, 500);

    if (!UUID_RE.test(empresaId) || !UUID_RE.test(planoId)) {
      res.status(400).json({ ok: false, error: 'empresaId ou planoId inválido.' });
      return;
    }

    // Isolamento multi-tenant: apenas admin da própria loja ou super admin pode iniciar checkout
    const isOwnAdmin =
      auth.caller.empresaId === empresaId && auth.caller.perfil === 'admin';
    if (!auth.caller.isSuperAdmin && !isOwnAdmin) {
      res.status(403).json({
        ok: false,
        error: 'Você não tem permissão para contratar planos para esta empresa.',
      });
      return;
    }

    const { url, serviceRoleKey } = getSupabaseServerConfig();
    const srHeaders = {
      apikey: serviceRoleKey,
      Authorization: `Bearer ${serviceRoleKey}`,
      'Content-Type': 'application/json',
    };

    try {
      // 1. Lê o plano real do banco (nunca confia em valor vindo do frontend!)
      const planRes = await fetch(
        `${url}/rest/v1/saas_planos?select=*&id=eq.${encodeURIComponent(
          planoId
        )}&ativo=eq.true&limit=1`,
        { headers: srHeaders }
      );
      if (!planRes.ok) {
        res.status(502).json({
          ok: false,
          error: `Não foi possível consultar saas_planos (HTTP ${planRes.status}).`,
        });
        return;
      }
      const planRows = (await planRes.json().catch(() => [])) as any[];
      const plano = planRows?.[0];
      if (!plano) {
        res.status(404).json({
          ok: false,
          error: 'Plano selecionado não foi encontrado ou está inativo.',
        });
        return;
      }

      const valorReal = Number(plano.valor);
      if (!Number.isFinite(valorReal) || valorReal < 0) {
        res.status(400).json({ ok: false, error: 'Valor do plano inválido.' });
        return;
      }

      // 2. Lê empresa e configuração global de gateways
      const [empRes, cfgRes] = await Promise.all([
        fetch(
          `${url}/rest/v1/empresas?select=id,nome,slug&id=eq.${encodeURIComponent(
            empresaId
          )}&limit=1`,
          { headers: srHeaders }
        ),
        fetch(`${url}/rest/v1/saas_gateway_config?select=*&id=eq.default&limit=1`, {
          headers: srHeaders,
        }),
      ]);
      const empRow = ((await empRes.json().catch(() => [])) as any[])?.[0];
      const gwCfg = ((await cfgRes.json().catch(() => [])) as any[])?.[0] || {};
      if (!empRow?.id) {
        res.status(404).json({ ok: false, error: 'Empresa não encontrada.' });
        return;
      }

      const nowIso = new Date().toISOString();
      const todayIso = nowIso.slice(0, 10);
      const competencia = todayIso.slice(0, 7);
      const origin = getAppOrigin(req);

      // Garante registro de assinatura se não existir
      const assRes = await fetch(
        `${url}/rest/v1/saas_assinaturas?select=id,status&empresa_id=eq.${encodeURIComponent(
          empresaId
        )}&limit=1`,
        { headers: srHeaders }
      );
      const currentAss = ((await assRes.json().catch(() => [])) as any[])?.[0] || null;

      // ---------- PIX MANUAL ----------
      if (metodo === 'pix_manual') {
        if (gwCfg.pix_manual_ativo !== true) {
          res.status(400).json({
            ok: false,
            error: 'Pagamento via Pix Manual não está habilitado pela plataforma.',
          });
          return;
        }
        const comprovanteUrl = isSafeProofUrl(req.body?.comprovanteUrl);
        if (gwCfg.pix_exigir_comprovante !== false && !comprovanteUrl) {
          res.status(400).json({
            ok: false,
            error: 'Anexe o comprovante ou informe o link do comprovante do Pix.',
          });
          return;
        }

        const txid = `LK${empresaId.replace(/-/g, '').slice(0, 8).toUpperCase()}${Date.now()
          .toString()
          .slice(-6)}`;
        const pixCopiaCola = gwCfg.pix_chave
          ? buildPixBrCode({
              chave: String(gwCfg.pix_chave),
              titular: String(gwCfg.pix_titular || 'LOJAKY'),
              valor: valorReal,
              txid,
            })
          : null;

        const insertRes = await fetch(`${url}/rest/v1/saas_faturas`, {
          method: 'POST',
          headers: { ...srHeaders, Prefer: 'return=representation' },
          body: JSON.stringify({
            empresa_id: empresaId,
            plano_id: planoId,
            assinatura_id: currentAss?.id || null,
            competencia,
            valor: valorReal,
            valor_contratado: valorReal,
            data_vencimento: todayIso,
            forma_pagamento: 'pix_manual',
            gateway_provedor: 'pix_manual',
            gateway_status: 'aguardando_aprovacao',
            pix_copia_cola: pixCopiaCola,
            comprovante_url: comprovanteUrl,
            comprovante_enviado_em: comprovanteUrl ? nowIso : null,
            status: 'aguardando_aprovacao',
            observacao:
              observacao || `Assinatura plano ${plano.nome} (${plano.periodicidade}) via Pix Manual.`,
            criado_em: nowIso,
            atualizado_em: nowIso,
          }),
        });
        if (!insertRes.ok) {
          const detail = await insertRes.text().catch(() => '');
          res.status(502).json({
            ok: false,
            error: `Falha ao registrar fatura Pix Manual (HTTP ${insertRes.status}). ${detail.slice(0, 180)}`,
          });
          return;
        }
        const fatura = ((await insertRes.json().catch(() => [])) as any[])?.[0];

        // Se a loja não está ativa, coloca status pendente
        if (!currentAss || String(currentAss.status) !== 'ativa') {
          await fetch(`${url}/rest/v1/saas_assinaturas`, {
            method: 'POST',
            headers: { ...srHeaders, Prefer: 'resolution=merge-duplicates,return=minimal' },
            body: JSON.stringify({
              empresa_id: empresaId,
              plano_id: planoId,
              status: 'pendente',
              data_inicio: todayIso,
              updated_at: nowIso,
            }),
          }).catch(() => {});
        }

        res.status(200).json({
          ok: true,
          fatura,
          pixCopiaCola,
        });
        return;
      }

      // ---------- MERCADO PAGO ----------
      if (metodo === 'mercadopago') {
        if (gwCfg.mp_ativo !== true) {
          res.status(400).json({
            ok: false,
            error: 'Mercado Pago não está habilitado pela plataforma.',
          });
          return;
        }
        const mpToken = (process.env.MP_ACCESS_TOKEN || '').trim();
        if (!mpToken) {
          res.status(503).json({
            ok: false,
            error:
              'MP_ACCESS_TOKEN não configurado nos Secrets do servidor. Configure no painel do servidor antes de gerar cobranças.',
          });
          return;
        }

        // Cria fatura pendente primeiro para usar fatura.id como external_reference
        const insertRes = await fetch(`${url}/rest/v1/saas_faturas`, {
          method: 'POST',
          headers: { ...srHeaders, Prefer: 'return=representation' },
          body: JSON.stringify({
            empresa_id: empresaId,
            plano_id: planoId,
            assinatura_id: currentAss?.id || null,
            competencia,
            valor: valorReal,
            valor_contratado: valorReal,
            data_vencimento: addDaysIso(todayIso, 3),
            forma_pagamento: 'mercadopago',
            gateway_provedor: 'mercadopago',
            gateway_status: 'pending',
            status: 'pendente',
            observacao: `Assinatura plano ${plano.nome} (${plano.periodicidade}) via Mercado Pago.`,
            criado_em: nowIso,
            atualizado_em: nowIso,
          }),
        });
        if (!insertRes.ok) {
          res.status(502).json({
            ok: false,
            error: `Falha ao criar fatura pendente (HTTP ${insertRes.status}).`,
          });
          return;
        }
        const fatura = ((await insertRes.json().catch(() => [])) as any[])?.[0];

        const prefResp = await fetch('https://api.mercadopago.com/checkout/preferences', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${mpToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            items: [
              {
                id: String(plano.id),
                title: `Plano ${plano.nome} — ${empRow.nome}`,
                quantity: 1,
                currency_id: 'BRL',
                unit_price: Number(valorReal.toFixed(2)),
              },
            ],
            payer: auth.caller.email ? { email: auth.caller.email } : undefined,
            external_reference: String(fatura.id),
            notification_url: `${origin}/api/saas/webhook/mercadopago`,
            back_urls: {
              success: `${origin}/painel/assinatura?status=sucesso&fatura=${encodeURIComponent(
                String(fatura.id)
              )}`,
              pending: `${origin}/painel/assinatura?status=pendente&fatura=${encodeURIComponent(
                String(fatura.id)
              )}`,
              failure: `${origin}/painel/assinatura?status=falha&fatura=${encodeURIComponent(
                String(fatura.id)
              )}`,
            },
            auto_return: 'approved',
          }),
        });

        const prefJson = (await prefResp.json().catch(() => ({}))) as Record<string, any>;
        if (!prefResp.ok || !prefJson?.id) {
          res.status(502).json({
            ok: false,
            error:
              prefJson?.message ||
              `Mercado Pago recusou a preferência (HTTP ${prefResp.status}).`,
          });
          return;
        }

        const isProd = gwCfg.mp_ambiente === 'producao';
        const checkoutUrl = String(
          isProd ? prefJson.init_point : prefJson.sandbox_init_point || prefJson.init_point
        );

        await fetch(
          `${url}/rest/v1/saas_faturas?id=eq.${encodeURIComponent(String(fatura.id))}`,
          {
            method: 'PATCH',
            headers: { ...srHeaders, Prefer: 'return=minimal' },
            body: JSON.stringify({
              gateway_cobranca_id: String(prefJson.id),
              checkout_url: checkoutUrl,
              atualizado_em: new Date().toISOString(),
            }),
          }
        );

        res.status(200).json({
          ok: true,
          fatura: { ...fatura, gateway_cobranca_id: String(prefJson.id), checkout_url: checkoutUrl },
          checkoutUrl,
        });
        return;
      }

      // ---------- STRIPE ----------
      if (metodo === 'stripe') {
        if (
          gwCfg.gateway_auto_ativo !== true ||
          gwCfg.gateway_auto_provedor !== 'stripe'
        ) {
          res.status(400).json({
            ok: false,
            error: 'Stripe não está ativa como gateway automático da plataforma.',
          });
          return;
        }
        const stripeKey = (process.env.STRIPE_SECRET_KEY || '').trim();
        if (!stripeKey) {
          res.status(503).json({
            ok: false,
            error: 'STRIPE_SECRET_KEY não configurada nos Secrets do servidor.',
          });
          return;
        }

        const insertRes = await fetch(`${url}/rest/v1/saas_faturas`, {
          method: 'POST',
          headers: { ...srHeaders, Prefer: 'return=representation' },
          body: JSON.stringify({
            empresa_id: empresaId,
            plano_id: planoId,
            assinatura_id: currentAss?.id || null,
            competencia,
            valor: valorReal,
            valor_contratado: valorReal,
            data_vencimento: addDaysIso(todayIso, 3),
            forma_pagamento: 'stripe',
            gateway_provedor: 'stripe',
            gateway_status: 'pending',
            status: 'pendente',
            observacao: `Assinatura plano ${plano.nome} (${plano.periodicidade}) via Stripe.`,
            criado_em: nowIso,
            atualizado_em: nowIso,
          }),
        });
        if (!insertRes.ok) {
          res.status(502).json({
            ok: false,
            error: `Falha ao criar fatura Stripe (HTTP ${insertRes.status}).`,
          });
          return;
        }
        const fatura = ((await insertRes.json().catch(() => [])) as any[])?.[0];

        const form = new URLSearchParams();
        form.set('mode', 'payment');
        form.set(
          'success_url',
          `${origin}/painel/assinatura?status=sucesso&fatura=${encodeURIComponent(
            String(fatura.id)
          )}`
        );
        form.set(
          'cancel_url',
          `${origin}/painel/assinatura?status=cancelado&fatura=${encodeURIComponent(
            String(fatura.id)
          )}`
        );
        form.set('client_reference_id', String(fatura.id));
        if (auth.caller.email) form.set('customer_email', auth.caller.email);
        form.set('line_items[0][quantity]', '1');
        if (plano.gateway_price_id) {
          form.set('line_items[0][price]', String(plano.gateway_price_id));
        } else {
          form.set('line_items[0][price_data][currency]', 'brl');
          form.set(
            'line_items[0][price_data][unit_amount]',
            String(Math.round(valorReal * 100))
          );
          form.set(
            'line_items[0][price_data][product_data][name]',
            `Plano ${plano.nome} — ${empRow.nome}`
          );
        }
        form.set('metadata[fatura_id]', String(fatura.id));
        form.set('metadata[empresa_id]', empresaId);

        const stripeRes = await fetch('https://api.stripe.com/v1/checkout/sessions', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${stripeKey}`,
            'Content-Type': 'application/x-www-form-urlencoded',
          },
          body: form.toString(),
        });
        const stripeJson = (await stripeRes.json().catch(() => ({}))) as Record<
          string,
          any
        >;
        if (!stripeRes.ok || !stripeJson?.url) {
          res.status(502).json({
            ok: false,
            error:
              stripeJson?.error?.message ||
              `Stripe recusou a sessão (HTTP ${stripeRes.status}).`,
          });
          return;
        }

        await fetch(
          `${url}/rest/v1/saas_faturas?id=eq.${encodeURIComponent(String(fatura.id))}`,
          {
            method: 'PATCH',
            headers: { ...srHeaders, Prefer: 'return=minimal' },
            body: JSON.stringify({
              gateway_cobranca_id: String(stripeJson.id),
              checkout_url: String(stripeJson.url),
              atualizado_em: new Date().toISOString(),
            }),
          }
        );

        res.status(200).json({
          ok: true,
          fatura: {
            ...fatura,
            gateway_cobranca_id: String(stripeJson.id),
            checkout_url: String(stripeJson.url),
          },
          checkoutUrl: String(stripeJson.url),
        });
        return;
      }

      // ---------- ASAAS / INFINITEPAY ----------
      if (metodo === 'asaas' || metodo === 'infinitepay') {
        const expectedSecret =
          metodo === 'asaas' ? 'ASAAS_API_KEY' : 'INFINITEPAY_API_KEY';
        if (!process.env[expectedSecret]?.trim()) {
          res.status(503).json({
            ok: false,
            error: `${expectedSecret} não configurada nos Secrets do servidor.`,
          });
          return;
        }
        res.status(501).json({
          ok: false,
          error: `A integração automática com ${metodo.toUpperCase()} está com os Secrets detectados, mas o checkout direto ainda usa Pix Manual, Mercado Pago ou Stripe nesta versão.`,
        });
        return;
      }

      res.status(400).json({ ok: false, error: 'Método de pagamento inválido.' });
    } catch (err: any) {
      console.error('[SaaS Checkout] Erro:', err);
      res.status(500).json({
        ok: false,
        error: err?.message || 'Erro interno ao processar checkout.',
      });
    }
  });

  // ------------------------------------------------------------
  // 3) POST /api/saas/webhook/:gateway (Mercado Pago, Stripe, Asaas, InfinitePay)
  // ------------------------------------------------------------
  app.post('/api/saas/webhook/:gateway', rateLimiter, async (req, res) => {
    const gateway = String(req.params.gateway || '').trim().toLowerCase();

    try {
      if (gateway === 'mercadopago') {
        const webhookSecret = (process.env.MP_WEBHOOK_SECRET || '').trim();
        const mpToken = (process.env.MP_ACCESS_TOKEN || '').trim();
        if (!webhookSecret || !mpToken) {
          res.status(503).json({
            ok: false,
            error: 'MP_WEBHOOK_SECRET ou MP_ACCESS_TOKEN não configurados no servidor.',
          });
          return;
        }

        const dataId = String(req.body?.data?.id || req.query?.['data.id'] || '').trim();
        const xSig = String(req.headers['x-signature'] || '');
        const xReqId = String(req.headers['x-request-id'] || '');
        const tsMatch = /ts=([^,]+)/.exec(xSig);
        const v1Match = /v1=([^,]+)/.exec(xSig);
        if (!tsMatch?.[1] || !v1Match?.[1] || !dataId) {
          res.status(401).json({ ok: false, error: 'Assinatura Mercado Pago ausente.' });
          return;
        }
        const manifest = `id:${dataId};request-id:${xReqId};ts:${tsMatch[1]};`;
        const expected = crypto
          .createHmac('sha256', webhookSecret)
          .update(manifest)
          .digest('hex');
        if (!timingSafeEqualsStr(expected, v1Match[1].trim())) {
          res.status(401).json({ ok: false, error: 'Assinatura Mercado Pago inválida.' });
          return;
        }

        // Busca o pagamento real no Mercado Pago (nunca confia apenas no payload do webhook)
        const payRes = await fetch(
          `https://api.mercadopago.com/v1/payments/${encodeURIComponent(dataId)}`,
          { headers: { Authorization: `Bearer ${mpToken}` } }
        );
        if (!payRes.ok) {
          res.status(502).json({ ok: false, error: 'Falha ao validar pagamento no MP.' });
          return;
        }
        const payJson = (await payRes.json().catch(() => ({}))) as Record<string, any>;
        const status = String(payJson?.status || '').toLowerCase();
        if (status === 'approved') {
          const result = await markInvoicePaidAndActivate({
            faturaId: String(payJson?.external_reference || ''),
            gatewayCobrancaId: dataId,
            gatewayStatus: 'approved',
            paidAmount: Number(payJson?.transaction_amount) || null,
          });
          res.status(result.ok ? 200 : 500).json(result);
          return;
        }
        res.status(200).json({ ok: true, ignored: true, status });
        return;
      }

      if (gateway === 'stripe') {
        const webhookSecret = (process.env.STRIPE_WEBHOOK_SECRET || '').trim();
        if (!webhookSecret) {
          res.status(503).json({ ok: false, error: 'STRIPE_WEBHOOK_SECRET ausente.' });
          return;
        }
        const sigHeader = String(req.headers['stripe-signature'] || '');
        const tMatch = /t=([^,]+)/.exec(sigHeader);
        const v1Match = /v1=([^,]+)/.exec(sigHeader);
        if (!tMatch?.[1] || !v1Match?.[1]) {
          res.status(401).json({ ok: false, error: 'Assinatura Stripe ausente.' });
          return;
        }
        const rawBuf = (req as express.Request & { rawBody?: Buffer }).rawBody;
        const rawBody = rawBuf ? rawBuf.toString('utf8') : JSON.stringify(req.body || {});
        const expected = crypto
          .createHmac('sha256', webhookSecret)
          .update(`${tMatch[1]}.${rawBody}`)
          .digest('hex');
        if (!timingSafeEqualsStr(expected, v1Match[1].trim())) {
          res.status(401).json({ ok: false, error: 'Assinatura Stripe inválida.' });
          return;
        }

        const evtType = String(req.body?.type || '');
        if (evtType === 'checkout.session.completed') {
          const obj = req.body?.data?.object || {};
          const faturaId = String(
            obj.client_reference_id || obj.metadata?.fatura_id || ''
          );
          const result = await markInvoicePaidAndActivate({
            faturaId,
            gatewayCobrancaId: String(obj.id || ''),
            gatewayStatus: 'paid',
            paidAmount: obj.amount_total ? Number(obj.amount_total) / 100 : null,
          });
          res.status(result.ok ? 200 : 500).json(result);
          return;
        }
        res.status(200).json({ ok: true, ignored: true, type: evtType });
        return;
      }

      if (gateway === 'asaas') {
        const expectedToken = (process.env.ASAAS_WEBHOOK_TOKEN || '').trim();
        if (!expectedToken) {
          res.status(503).json({ ok: false, error: 'ASAAS_WEBHOOK_TOKEN ausente.' });
          return;
        }
        const gotToken = String(req.headers['asaas-access-token'] || '').trim();
        if (!gotToken || !timingSafeEqualsStr(expectedToken, gotToken)) {
          res.status(401).json({ ok: false, error: 'Token Asaas inválido.' });
          return;
        }
        const event = String(req.body?.event || '');
        if (event === 'PAYMENT_RECEIVED' || event === 'PAYMENT_CONFIRMED') {
          const payment = req.body?.payment || {};
          const result = await markInvoicePaidAndActivate({
            faturaId: String(payment.externalReference || ''),
            gatewayCobrancaId: String(payment.id || ''),
            gatewayStatus: event,
            paidAmount: Number(payment.value) || null,
          });
          res.status(result.ok ? 200 : 500).json(result);
          return;
        }
        res.status(200).json({ ok: true, ignored: true, event });
        return;
      }

      if (gateway === 'infinitepay') {
        const expectedSecret = (process.env.INFINITEPAY_WEBHOOK_SECRET || '').trim();
        if (!expectedSecret) {
          res.status(503).json({
            ok: false,
            error: 'INFINITEPAY_WEBHOOK_SECRET ausente.',
          });
          return;
        }
        const gotSecret = String(
          req.headers['x-webhook-secret'] || req.query?.token || ''
        ).trim();
        if (!gotSecret || !timingSafeEqualsStr(expectedSecret, gotSecret)) {
          res.status(401).json({ ok: false, error: 'Token InfinitePay inválido.' });
          return;
        }
        const orderNsu = String(req.body?.order_nsu || req.body?.fatura_id || '').trim();
        const paid =
          req.body?.paid === true || String(req.body?.status || '').toLowerCase() === 'paid';
        if (paid && orderNsu) {
          const result = await markInvoicePaidAndActivate({
            faturaId: orderNsu,
            gatewayCobrancaId: String(req.body?.transaction_nsu || orderNsu),
            gatewayStatus: 'paid',
            paidAmount: req.body?.amount ? Number(req.body.amount) / 100 : null,
          });
          res.status(result.ok ? 200 : 500).json(result);
          return;
        }
        res.status(200).json({ ok: true, ignored: true });
        return;
      }

      res.status(404).json({ ok: false, error: `Gateway "${gateway}" não suportado.` });
    } catch (err: any) {
      console.error(`[SaaS Webhook ${gateway}] Erro:`, err);
      res.status(500).json({ ok: false, error: 'Erro interno ao processar webhook.' });
    }
  });
}
