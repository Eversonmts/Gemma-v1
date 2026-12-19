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

  app.post('/api/gemini/optimize-route', toolsRateLimiter, async (req, res) => {
    const ai = getGeminiClient();
    if (!ai) {
      res.status(503).json({
        error: 'GEMINI_API_KEY não configurada no servidor.',
      });
      return;
    }

    const { originLabel, originCoords, includeReturn, orders } = req.body ?? {};
    if (!Array.isArray(orders) || orders.length === 0) {
      res.status(400).json({ error: 'Lista de pedidos para roteirização inválida.' });
      return;
    }

    const safeOrders = orders.slice(0, 60).map((o: any) => ({
      id: String(o?.id || '').trim(),
      cliente_nome: String(o?.cliente_nome || '').trim(),
      endereco: String(o?.endereco || '').trim(),
      bairro: String(o?.bairro || '').trim(),
      observacoes: String(o?.observacoes || '').trim(),
      data_entrega: o?.data_entrega ? String(o.data_entrega).trim() : '',
      status: String(o?.status || 'pendente').trim(),
    })).filter((o) => Boolean(o.id));

    if (safeOrders.length === 0) {
      res.status(400).json({ error: 'Nenhum pedido válido informado para roteirizar.' });
      return;
    }

    const safeOriginLabel =
      typeof originLabel === 'string' && originLabel.trim()
        ? originLabel.trim()
        : 'Base / Ponto de Partida Atual';

    const coordsText =
      originCoords &&
      typeof originCoords === 'object' &&
      Number.isFinite(Number(originCoords.lat)) &&
      Number.isFinite(Number(originCoords.lng))
        ? `Latitude ${Number(originCoords.lat).toFixed(6)}, Longitude ${Number(originCoords.lng).toFixed(6)}`
        : 'Não informadas (usar endereço textual de partida)';

    const returnPolicy = includeReturn !== false
      ? `SIM — Após a última entrega, o motorista retorna para: "${safeOriginLabel}". Planeje um circuito fechado eficiente (ida, paradas em sequência lógica e volta para a base sem zigue-zague).`
      : 'NÃO — Rota apenas de ida, sem retorno obrigatório ao ponto de partida.';

    const systemPrompt = `Você é um roteirizador logístico especialista em entregas urbanas e metropolitanas no Brasil (ruas, avenidas, bairros e cidades vizinhas).

PONTO DE PARTIDA: ${safeOriginLabel}
COORDENADAS GPS DA PARTIDA: ${coordsText}
RETORNO À BASE: ${returnPolicy}

LISTA DE PEDIDOS PARA ENTREGAR (JSON):
${JSON.stringify(safeOrders)}

REGRAS OBRIGATÓRIAS:
1. Analise a proximidade geográfica real entre o ponto de partida, os bairros, ruas/avenidas e cidades de cada pedido para minimizar distância e evitar idas e vindas (zigue-zague).
2. RESTRIÇÕES DE HORÁRIO (PRIORIDADE ALTA): Leia atentamente o campo "observacoes" de cada pedido:
   - Se mencionar entrega "à tarde", "após 17h", "após 17h30", "depois das 18h", "noite" ou "final do dia", posicione esse pedido no trecho final correspondente da rota (mesmo que exija ajustar levemente o circuito).
   - Se mencionar entrega "manhã", "cedinho" ou "antes das 12h", posicione no início da rota.
   - Sempre explique essas decisões em "alertas_horario". Se não houver restrições de horário, retorne "alertas_horario": [].
3. Retorne TODOS os IDs recebidos exatamente uma vez em "ordem_ids" (sem omitir nem duplicar nenhum UUID).
4. Em "resumo_trajeto", escreva UMA frase curta e clara explicando a lógica geográfica do trajeto (ex.: "Saída da Base -> Vila Verde -> Centro -> Pinhais -> Retorno à Base").
5. Retorne ESTRITAMENTE o objeto JSON no schema especificado, sem markdown ou texto extra.`;

    try {
      const interaction = await ai.interactions.create({
        model: GEMINI_MODEL,
        system_instruction: systemPrompt,
        input: `Calcule a melhor sequência de entrega para os ${safeOrders.length} pedidos listados.`,
        store: false,
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: {
            type: 'object',
            properties: {
              ordem_ids: {
                type: 'array',
                items: { type: 'string' },
              },
              resumo_trajeto: { type: 'string' },
              alertas_horario: {
                type: 'array',
                items: { type: 'string' },
              },
            },
            required: ['ordem_ids', 'resumo_trajeto', 'alertas_horario'],
          },
        },
      });

      const rawOutput = interaction.output_text?.trim() || '';
      if (!rawOutput) {
        res.status(502).json({ error: 'Resposta vazia retornada na roteirização.' });
        return;
      }

      const result = JSON.parse(rawOutput);
      res.json({ result });
    } catch (err: any) {
      const status =
        typeof err?.status === 'number' && err.status >= 400 && err.status < 600
          ? err.status
          : 500;
      console.error('[gemini/optimize-route]', err?.message || err);
      res.status(status).json({
        error: 'Erro ao otimizar rota com Gemini.',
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
