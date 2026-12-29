import express from 'express';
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
      let callerRowRes = await fetch(callerRowUrl.toString(), {
        headers: adminHeaders,
      });
      let hasSuperAdminColumn = true;
      if (!callerRowRes.ok) {
        const errBody = await callerRowRes.text().catch(() => '');
        if (/is_super_admin/i.test(errBody)) {
          hasSuperAdminColumn = false;
          callerRowUrl.searchParams.set('select', 'id,perfil,ativo');
          callerRowRes = await fetch(callerRowUrl.toString(), {
            headers: adminHeaders,
          });
        }
      }
      if (!callerRowRes.ok) {
        res.status(403).json({ ok: false, error: 'Não foi possível verificar permissões do administrador.' });
        return;
      }
      const callerRows = (await callerRowRes.json()) as Array<{
        perfil?: string;
        ativo?: boolean;
        is_super_admin?: boolean;
      }>;
      const callerProfile = callerRows?.[0];
      const authorized = hasSuperAdminColumn
        ? callerProfile?.ativo === true && callerProfile?.is_super_admin === true
        : callerProfile?.ativo === true && callerProfile?.perfil === 'admin';
      if (!authorized) {
        res.status(403).json({ ok: false, error: 'Apenas o super admin da plataforma pode redefinir senhas de lojistas.' });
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
    app.use(vite.middlewares);
  } else {
    const distDir = path.join(__dirname, 'dist');
    app.use(express.static(distDir));
    app.all('/api/*', (_req, res) => {
      res.status(404).json({ error: 'Rota de API não encontrada.' });
    });
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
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
