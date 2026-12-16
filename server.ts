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

async function startServer() {
  const app = express();
  const httpServer = http.createServer(app);
  app.use(express.json({ limit: '2mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true });
  });

  app.get('/api/gemini/status', (_req, res) => {
    res.json({ configured: Boolean(process.env.GEMINI_API_KEY?.trim()) });
  });

  app.post('/api/gemini/chat', async (req, res) => {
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

    const turns = messages
      .filter(
        (m: unknown): m is { role?: string; text?: string } =>
          Boolean(m && typeof m === 'object')
      )
      .map((m) => {
        const text = String(m.text || '').trim();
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
        system_instruction:
          typeof systemInstruction === 'string' && systemInstruction.trim()
            ? systemInstruction
            : undefined,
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
      res.status(status).json({
        error: err?.message || 'Erro ao processar atendimento com Gemini.',
      });
    }
  });

  app.post('/api/gemini/parse-order', async (req, res) => {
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

    const refToday = typeof today === 'string' && today.trim() ? today.trim() : new Date().toISOString().slice(0, 10);
    const refTomorrow = typeof tomorrow === 'string' && tomorrow.trim() ? tomorrow.trim() : refToday;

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
        input: `Extraia os dados estruturados deste resumo de pedido:\n\n${rawText}`,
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
      res.status(status).json({
        error: err?.message || 'Erro ao interpretar pedido com Gemini.',
      });
    }
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: process.env.DISABLE_HMR === 'true' ? false : { server: httpServer },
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
