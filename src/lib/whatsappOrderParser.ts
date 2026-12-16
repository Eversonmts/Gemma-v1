import { Cliente, PaymentMethod, Produto } from '../types/gema';
import { cleanPhoneDigits, phonesMatch, shiftISO, todayISO } from './format';
import { fetchGeminiChatApiKey } from './publicChatApi';

export interface ParsedWhatsAppOrder {
  cliente_id_existente: string | null;
  cliente_nome: string;
  cliente_telefone: string;
  endereco: string;
  bairro: string;
  produto_id: string | null;
  quantidade_itens: number;
  valor_produtos: number;
  taxa_entrega: number;
  forma_pagamento: Exclude<PaymentMethod, ''>;
  data_entrega_iso: string | null;
  observacoes_entrega: string;
  engine: 'gemini' | 'regex';
  matched_product_name: string | null;
}

function normalizeText(value: string): string {
  return String(value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

function parseBRLAmount(raw: string | number | null | undefined): number {
  if (typeof raw === 'number') {
    return Number.isFinite(raw) && raw >= 0 ? Number(raw.toFixed(2)) : 0;
  }
  const str = String(raw || '').trim();
  if (!str) return 0;

  // Match Brazilian or standard decimal amounts like "1.250,00", "100,00", "10.00", "110"
  const match = str.match(/(\d{1,3}(?:\.\d{3})*,\d{1,2}|\d+,\d{1,2}|\d+\.\d{1,2}|\d+)/);
  if (!match) return 0;
  let numStr = match[1];
  if (numStr.includes(',') && numStr.includes('.')) {
    numStr = numStr.replace(/\./g, '').replace(',', '.');
  } else if (numStr.includes(',')) {
    numStr = numStr.replace(',', '.');
  }
  const parsed = Number(numStr);
  return Number.isFinite(parsed) && parsed >= 0 ? Number(parsed.toFixed(2)) : 0;
}

function normalizePayment(raw: unknown): Exclude<PaymentMethod, ''> {
  const norm = normalizeText(String(raw || ''));
  if (!norm) return 'nao_informado';
  if (norm.includes('pix')) return 'pix';
  if (norm.includes('dinheiro') || norm.includes('especie') || norm.includes('cash')) {
    return 'dinheiro';
  }
  if (
    norm.includes('cart') ||
    norm.includes('cred') ||
    norm.includes('deb') ||
    norm.includes('maquin')
  ) {
    return 'cartao';
  }
  if (norm.includes('fiado') || norm.includes('prazo') || norm.includes('revenda')) {
    return 'fiado';
  }
  return 'nao_informado';
}

function resolveRelativeDateISO(text: string): string | null {
  const norm = normalizeText(text);
  const today = todayISO();

  if (/\bamanha\b/.test(norm)) {
    return shiftISO(today, 1);
  }
  if (/\bdepois de amanha\b/.test(norm)) {
    return shiftISO(today, 2);
  }
  if (/\bhoje\b/.test(norm)) {
    return today;
  }

  // Explicit DD/MM or DD/MM/YYYY
  const dmy = norm.match(/\b(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?\b/);
  if (dmy) {
    const day = Number(dmy[1]);
    const month = Number(dmy[2]);
    let year = dmy[3] ? Number(dmy[3]) : new Date().getFullYear();
    if (year < 100) year += 2000;
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    }
  }

  // ISO YYYY-MM-DD
  const iso = norm.match(/\b(\d{4})-(\d{2})-(\d{2})\b/);
  if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`;

  return null;
}

function extractBairroFromAddress(endereco: string): {
  enderecoClean: string;
  bairro: string;
} {
  const clean = endereco.trim();
  if (!clean) return { enderecoClean: '', bairro: '' };

  // Pattern: "Rua X, 145, Vila Verde" or "Rua X, 145 - Vila Verde"
  const dashSplit = clean.split(/\s+[-–—]\s+/);
  if (dashSplit.length >= 2) {
    const lastPart = dashSplit[dashSplit.length - 1].trim();
    if (lastPart && lastPart.length <= 50 && !/^\d+$/.test(lastPart)) {
      return { enderecoClean: clean, bairro: lastPart };
    }
  }

  const commaParts = clean
    .split(',')
    .map((p) => p.trim())
    .filter(Boolean);
  if (commaParts.length >= 3) {
    const candidate = commaParts[commaParts.length - 1];
    if (
      candidate &&
      candidate.length >= 2 &&
      candidate.length <= 50 &&
      !/^\d+$/.test(candidate) &&
      !/^cep\b/i.test(candidate)
    ) {
      return { enderecoClean: clean, bairro: candidate };
    }
  }

  return { enderecoClean: clean, bairro: '' };
}

function matchExistingClient(
  nome: string,
  telefone: string,
  bairro: string,
  clients: Cliente[]
): Cliente | null {
  const digits = cleanPhoneDigits(telefone);
  if (digits.length >= 8) {
    const byPhone = clients.find((c) => phonesMatch(telefone, c.telefone));
    if (byPhone) return byPhone;
  }

  const normNome = normalizeText(nome);
  if (!normNome) return null;

  const exact = clients.find((c) => normalizeText(c.nome) === normNome);
  if (exact) return exact;

  // Match if extracted name is a unique prefix/full-word match (e.g. "Nelci" -> "Nelci Silva")
  const normBairro = normalizeText(bairro);
  const candidates = clients.filter((c) => {
    const cn = normalizeText(c.nome);
    return (
      cn.startsWith(`${normNome} `) ||
      (normNome.includes(' ') && cn.includes(normNome))
    );
  });

  if (candidates.length === 1) {
    const single = candidates[0];
    if (!normBairro || !single.bairro || normalizeText(single.bairro) === normBairro) {
      return single;
    }
  }

  return null;
}

function matchBestProduct(
  productHint: string,
  valorProdutos: number,
  activeProducts: Produto[]
): Produto | null {
  if (activeProducts.length === 0) return null;
  const hintNorm = normalizeText(productHint);

  // Strip leading zeros from numbers (e.g. "04" -> "4") for robust kit comparison
  const normalizeNumbers = (s: string) => s.replace(/\b0+(\d+)/g, '$1');
  const hintNumNorm = normalizeNumbers(hintNorm);

  let bestProduct: Produto | null = null;
  let bestScore = -1;

  for (const prod of activeProducts) {
    const fullName = prod.variacao ? `${prod.nome} ${prod.variacao}` : prod.nome;
    const prodNorm = normalizeNumbers(normalizeText(fullName));
    let score = 0;

    if (hintNumNorm) {
      if (prodNorm === hintNumNorm) {
        score += 120;
      } else if (hintNumNorm.includes(prodNorm) || prodNorm.includes(hintNumNorm)) {
        score += 80;
      }

      const hintTokens = hintNumNorm.split(/[^a-z0-9]+/).filter((t) => t.length >= 2 || /^\d+$/.test(t));
      const prodTokens = prodNorm.split(/[^a-z0-9]+/).filter((t) => t.length >= 2 || /^\d+$/.test(t));
      let matchedTokens = 0;
      for (const t of hintTokens) {
        if (prodTokens.includes(t)) {
          matchedTokens += 1;
          score += /^\d+$/.test(t) ? 18 : 12;
        }
      }
      if (prodTokens.length > 0 && matchedTokens === prodTokens.length) {
        score += 30;
      }
    }

    // Price proximity bonus when valor_produtos is provided
    const prodPrice = Number(prod.preco_venda) || 0;
    if (valorProdutos > 0 && prodPrice > 0) {
      const ratio = valorProdutos / prodPrice;
      const nearestInt = Math.max(1, Math.round(ratio));
      if (Math.abs(valorProdutos - prodPrice) <= 0.5) {
        score += 25;
      } else if (Math.abs(ratio - nearestInt) <= 0.03) {
        score += 12;
      }
    }

    if (score > bestScore) {
      bestScore = score;
      bestProduct = prod;
    }
  }

  return bestScore > 10 ? bestProduct : null;
}

/**
 * Ensures "Kit 04 Galinhas Caipiras | Quantidade: 4 galinhas | Valor: R$ 100,00"
 * resolves to 1 unit of the Kit rather than 4 Kits.
 */
function adjustKitQuantity(params: {
  rawQty: number;
  qtyLineText: string;
  valorProdutos: number;
  product: Produto | null;
}): number {
  const { rawQty, qtyLineText, valorProdutos, product } = params;
  const safeQty = Math.max(1, Math.round(Number(rawQty) || 1));
  if (!product) return safeQty;

  const isKit =
    product.tipo_produto === 'kit' ||
    /\bkit\b/i.test(product.nome) ||
    Number(product.quantidade_por_kit || 0) > 1;
  if (!isKit) {
    // Even for non-kits, if valorProdutos clearly indicates N units at preco_venda, prefer exact match if rawQty looks off
    return safeQty;
  }

  const kitMultMatch = product.nome.match(/\b0*(\d+)\b/);
  const qtyPerKit = Math.max(
    1,
    Number(product.quantidade_por_kit) || (kitMultMatch ? Number(kitMultMatch[1]) : 1)
  );
  const unitPrice = Number(product.preco_venda) || 0;

  if (valorProdutos > 0 && unitPrice > 0) {
    const tolerance = Math.max(2, unitPrice * 0.08);
    if (Math.abs(valorProdutos - unitPrice) <= tolerance) {
      return 1;
    }
    if (qtyPerKit > 1 && safeQty >= qtyPerKit && safeQty % qtyPerKit === 0) {
      const impliedKits = safeQty / qtyPerKit;
      if (Math.abs(valorProdutos - impliedKits * unitPrice) <= tolerance) {
        return impliedKits;
      }
    }
    const exactRatio = Math.round(valorProdutos / unitPrice);
    if (exactRatio >= 1 && Math.abs(valorProdutos - exactRatio * unitPrice) <= tolerance) {
      return exactRatio;
    }
  }

  // Fallback when valorProdutos wasn't parsed: if qty equals kit multiplier and mentions item units ("galinhas", "un", etc.) instead of "kit"
  const normQtyText = normalizeText(qtyLineText);
  if (
    qtyPerKit > 1 &&
    safeQty === qtyPerKit &&
    !normQtyText.includes('kit')
  ) {
    return 1;
  }

  return safeQty;
}

export function parseWhatsAppOrderWithRegex(
  rawText: string,
  activeProducts: Produto[],
  clients: Cliente[]
): ParsedWhatsAppOrder {
  const lines = rawText
    .replace(/\r\n/g, '\n')
    .split(/\n|\s+\|\s+/)
    .map((l) => l.trim())
    .filter(Boolean);

  const fields: Record<string, string> = {};
  const extraNotes: string[] = [];

  for (const rawLine of lines) {
    // Strip markdown formatting and leading emojis/bullets
    const cleaned = rawLine
      .replace(/[*_`~]/g, '')
      .replace(/^[\p{Emoji_Presentation}\p{Extended_Pictographic}\u200d\ufe0f•\-–—\s]+/gu, '')
      .trim();

    const colonIdx = cleaned.indexOf(':');
    if (colonIdx > 0 && colonIdx < 40) {
      const rawKey = normalizeText(cleaned.slice(0, colonIdx));
      const val = cleaned.slice(colonIdx + 1).trim();
      if (val) {
        if (rawKey.includes('cliente') || rawKey === 'nome' || rawKey.includes('nome completo')) {
          fields.cliente = val;
        } else if (
          rawKey.includes('telefone') ||
          rawKey.includes('whatsapp') ||
          rawKey.includes('celular') ||
          rawKey === 'tel' ||
          rawKey === 'fone'
        ) {
          fields.telefone = val;
        } else if (rawKey.includes('endereco') || rawKey.includes('rua') || rawKey.includes('local')) {
          fields.endereco = val;
        } else if (rawKey.includes('bairro') || rawKey.includes('regiao')) {
          fields.bairro = val;
        } else if (
          rawKey.includes('produto') ||
          rawKey.includes('item') ||
          rawKey === 'kit' ||
          rawKey === 'pedido'
        ) {
          fields.produto = fields.produto ? `${fields.produto} ${val}` : val;
        } else if (rawKey.includes('quantidade') || rawKey === 'qtd' || rawKey === 'qtde') {
          fields.quantidade = val;
        } else if (
          rawKey.includes('valor dos produtos') ||
          rawKey.includes('valor produto') ||
          rawKey.includes('subtotal') ||
          rawKey === 'produtos' ||
          rawKey === 'valor'
        ) {
          fields.valor_produtos = val;
        } else if (
          rawKey.includes('taxa') ||
          rawKey.includes('frete') ||
          rawKey.includes('delivery')
        ) {
          fields.taxa_entrega = val;
        } else if (rawKey === 'total' || rawKey.includes('total final') || rawKey.includes('valor total')) {
          fields.total = val;
        } else if (rawKey.includes('pagamento') || rawKey.includes('pgto') || rawKey.includes('forma')) {
          fields.pagamento = val;
        } else if (
          rawKey.includes('entrega') ||
          rawKey.includes('previsao') ||
          rawKey.includes('horario') ||
          rawKey.includes('data') ||
          rawKey.includes('observa')
        ) {
          fields.entrega_obs = cleaned;
          extraNotes.push(cleaned);
        }
      }
    }
  }

  // Fallback phone extraction anywhere in text if not explicitly labeled
  let clienteTelefone = (fields.telefone || '').trim();
  if (!clienteTelefone) {
    const phoneMatch = rawText.match(/(?:\+?55\s*)?(?:\(?\d{2}\)?\s*)?(?:9\s*)?\d{4,5}[-\s]?\d{4}/);
    if (phoneMatch) {
      clienteTelefone = phoneMatch[0].trim();
    }
  }

  const clienteNome = (fields.cliente || '').trim();
  const rawEndereco = (fields.endereco || '').trim();
  const parsedAddr = extractBairroFromAddress(rawEndereco);
  const bairro = (fields.bairro || parsedAddr.bairro || '').trim();
  const endereco = parsedAddr.enderecoClean;

  const valorProdutosFromText = parseBRLAmount(fields.valor_produtos);
  const taxaEntrega = parseBRLAmount(fields.taxa_entrega);
  const totalFromText = parseBRLAmount(fields.total);
  const inferredValorProdutos =
    valorProdutosFromText > 0
      ? valorProdutosFromText
      : totalFromText > taxaEntrega
      ? Number((totalFromText - taxaEntrega).toFixed(2))
      : 0;

  const productHint = [fields.produto || '', rawText].filter(Boolean).join(' ');
  const matchedProduct = matchBestProduct(
    fields.produto || productHint,
    inferredValorProdutos,
    activeProducts
  );

  const qtyMatch = (fields.quantidade || '').match(/(\d+)/);
  const rawQty = qtyMatch ? Number(qtyMatch[1]) : 1;
  const quantidadeItens = adjustKitQuantity({
    rawQty,
    qtyLineText: fields.quantidade || rawText,
    valorProdutos: inferredValorProdutos,
    product: matchedProduct,
  });

  const finalValorProdutos =
    inferredValorProdutos > 0
      ? inferredValorProdutos
      : matchedProduct
      ? Number(((Number(matchedProduct.preco_venda) || 0) * quantidadeItens).toFixed(2))
      : 0;

  const formaPagamento = normalizePayment(fields.pagamento || rawText);
  const entregaObsRaw = fields.entrega_obs || extraNotes.join(' · ') || '';
  const dataEntregaIso = resolveRelativeDateISO(entregaObsRaw || rawText);

  const matchedClient = matchExistingClient(
    clienteNome,
    clienteTelefone,
    bairro,
    clients
  );

  return {
    cliente_id_existente: matchedClient?.id || null,
    cliente_nome: clienteNome || matchedClient?.nome || '',
    cliente_telefone: clienteTelefone || matchedClient?.telefone || '',
    endereco: endereco || matchedClient?.endereco || '',
    bairro: bairro || matchedClient?.bairro || '',
    produto_id: matchedProduct?.id || null,
    quantidade_itens: quantidadeItens,
    valor_produtos: finalValorProdutos,
    taxa_entrega: taxaEntrega,
    forma_pagamento: formaPagamento,
    data_entrega_iso: dataEntregaIso,
    observacoes_entrega: entregaObsRaw,
    engine: 'regex',
    matched_product_name: matchedProduct
      ? matchedProduct.variacao
        ? `${matchedProduct.nome} (${matchedProduct.variacao})`
        : matchedProduct.nome
      : null,
  };
}

function extractJsonObject(raw: string): Record<string, unknown> | null {
  const cleaned = raw
    .trim()
    .replace(/^```(?:json)?/i, '')
    .replace(/```$/i, '')
    .trim();
  try {
    const parsed = JSON.parse(cleaned);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
  } catch {
    const start = cleaned.indexOf('{');
    const end = cleaned.lastIndexOf('}');
    if (start >= 0 && end > start) {
      try {
        const parsed = JSON.parse(cleaned.slice(start, end + 1));
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          return parsed as Record<string, unknown>;
        }
      } catch {
        return null;
      }
    }
  }
  return null;
}

export async function parseWhatsAppOrderSummary(
  rawText: string,
  activeProducts: Produto[],
  clients: Cliente[]
): Promise<ParsedWhatsAppOrder> {
  const regexFallback = parseWhatsAppOrderWithRegex(rawText, activeProducts, clients);

  let apiKey = '';
  try {
    apiKey = await fetchGeminiChatApiKey();
  } catch {
    apiKey = '';
  }

  if (!apiKey || apiKey.trim().length <= 10) {
    return regexFallback;
  }

  const today = todayISO();
  const tomorrow = shiftISO(today, 1);

  const catalogContext = activeProducts.map((p) => ({
    id: p.id,
    nome: p.variacao ? `${p.nome} (${p.variacao})` : p.nome,
    preco_venda: Number(p.preco_venda) || 0,
    tipo_produto: p.tipo_produto || 'raiz',
    quantidade_por_kit: Number(p.quantidade_por_kit) || 1,
  }));

  const clientsContext = clients.slice(0, 250).map((c) => ({
    id: c.id,
    nome: c.nome,
    telefone: c.telefone || '',
    endereco: c.endereco || '',
    bairro: c.bairro || '',
  }));

  const systemPrompt = `Você é um extrator estruturado de pedidos de WhatsApp para um sistema comercial.
Data de hoje (referência local): ${today}
Data de amanhã: ${tomorrow}

CATÁLOGO DE PRODUTOS ATIVOS (JSON):
${JSON.stringify(catalogContext)}

CLIENTES CADASTRADOS (JSON):
${JSON.stringify(clientsContext)}

REGRAS OBRIGATÓRIAS:
1. Retorne ESTRITAMENTE um único objeto JSON válido, sem texto extra nem markdown.
2. Formato exato do JSON:
{
  "cliente_id_existente": "UUID do cliente ou null",
  "cliente_nome": "Nome extraído",
  "cliente_telefone": "Telefone extraído ou string vazia",
  "endereco": "Rua, número e complemento/bairro extraídos",
  "bairro": "Bairro extraído ou string vazia",
  "produto_id": "UUID do produto/kit mais compatível do catálogo ou null",
  "quantidade_itens": 1,
  "valor_produtos": 100.00,
  "taxa_entrega": 10.00,
  "forma_pagamento": "pix | dinheiro | cartao | fiado | nao_informado",
  "data_entrega_iso": "YYYY-MM-DD ou null",
  "observacoes_entrega": "Ex: Entrega: amanhã após 17h30"
}
3. REGRA CRÍTICA PARA KITS: Se o texto disser algo como "Produto: Kit 04 Galinhas Caipiras" e "Quantidade: 4 galinhas" (indicando a quantidade de itens dentro do kit) e o "Valor dos produtos" for R$ 100,00 (igual a 1x o preco_venda do Kit 04), você DEVE retornar "quantidade_itens": 1 (1 unidade do Kit), e NÃO 4! Confira sempre pelo preco_venda e quantidade_por_kit.
4. Para data_entrega_iso: se o texto disser "amanhã", use "${tomorrow}". Se disser "hoje", use "${today}". Se não mencionar data, use null.
5. Em observacoes_entrega, preserve detalhes úteis de horário/agendamento/troco (ex.: "Entrega: amanhã após 17h30").`;

  try {
    const response = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(
        apiKey.trim()
      )}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          systemInstruction: {
            parts: [{ text: systemPrompt }],
          },
          contents: [
            {
              role: 'user',
              parts: [
                {
                  text: `Extraia os dados estruturados deste resumo de pedido:\n\n${rawText}`,
                },
              ],
            },
          ],
          generationConfig: {
            temperature: 0.1,
            maxOutputTokens: 1024,
            responseMimeType: 'application/json',
          },
        }),
      }
    );

    if (!response.ok) {
      return regexFallback;
    }

    const json = await response.json();
    const rawReply: string =
      json?.candidates?.[0]?.content?.parts
        ?.map((part: { text?: string }) => part?.text || '')
        .join('')
        .trim() || '';

    const extracted = extractJsonObject(rawReply);
    if (!extracted) {
      return regexFallback;
    }

    const extractedNome = String(extracted.cliente_nome || '').trim() || regexFallback.cliente_nome;
    const extractedTel =
      String(extracted.cliente_telefone || '').trim() || regexFallback.cliente_telefone;
    const extractedEnd = String(extracted.endereco || '').trim() || regexFallback.endereco;
    const extractedBairroRaw = String(extracted.bairro || '').trim();
    const addrParsed = extractBairroFromAddress(extractedEnd);
    const extractedBairro = extractedBairroRaw || addrParsed.bairro || regexFallback.bairro;

    const rawClientId = extracted.cliente_id_existente
      ? String(extracted.cliente_id_existente).trim()
      : '';
    const matchedClient =
      clients.find((c) => c.id === rawClientId) ||
      matchExistingClient(extractedNome, extractedTel, extractedBairro, clients);

    const rawProdId = extracted.produto_id ? String(extracted.produto_id).trim() : '';
    const matchedProduct =
      activeProducts.find((p) => p.id === rawProdId) ||
      (regexFallback.produto_id
        ? activeProducts.find((p) => p.id === regexFallback.produto_id) || null
        : null);

    const valorProdutos =
      parseBRLAmount(extracted.valor_produtos as string | number) ||
      regexFallback.valor_produtos;
    const taxaEntrega =
      extracted.taxa_entrega !== undefined && extracted.taxa_entrega !== null
        ? parseBRLAmount(extracted.taxa_entrega as string | number)
        : regexFallback.taxa_entrega;

    const rawQty = Number(extracted.quantidade_itens) || regexFallback.quantidade_itens || 1;
    const quantidadeItens = adjustKitQuantity({
      rawQty,
      qtyLineText: rawText,
      valorProdutos,
      product: matchedProduct,
    });

    const finalValorProdutos =
      valorProdutos > 0
        ? valorProdutos
        : matchedProduct
        ? Number(((Number(matchedProduct.preco_venda) || 0) * quantidadeItens).toFixed(2))
        : 0;

    const formaPagamento = normalizePayment(extracted.forma_pagamento || regexFallback.forma_pagamento);
    const rawIso = extracted.data_entrega_iso ? String(extracted.data_entrega_iso).trim() : '';
    const validIso = /^\d{4}-\d{2}-\d{2}$/.test(rawIso)
      ? rawIso
      : regexFallback.data_entrega_iso;
    const obsEntrega =
      String(extracted.observacoes_entrega || '').trim() ||
      regexFallback.observacoes_entrega;

    return {
      cliente_id_existente: matchedClient?.id || null,
      cliente_nome: extractedNome || matchedClient?.nome || '',
      cliente_telefone: extractedTel || matchedClient?.telefone || '',
      endereco: extractedEnd || matchedClient?.endereco || '',
      bairro: extractedBairro || matchedClient?.bairro || '',
      produto_id: matchedProduct?.id || null,
      quantidade_itens: quantidadeItens,
      valor_produtos: finalValorProdutos,
      taxa_entrega: taxaEntrega,
      forma_pagamento: formaPagamento,
      data_entrega_iso: validIso,
      observacoes_entrega: obsEntrega,
      engine: 'gemini',
      matched_product_name: matchedProduct
        ? matchedProduct.variacao
          ? `${matchedProduct.nome} (${matchedProduct.variacao})`
          : matchedProduct.nome
        : null,
    };
  } catch {
    return regexFallback;
  }
}
