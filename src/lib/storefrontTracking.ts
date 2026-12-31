import { supabase } from './supabase';
import { cleanPhoneDigits, phonesMatch } from './format';
import { getEmpresaCacheScope } from './empresaTenant';

const STORAGE_PREFIX = 'gema_storefront_phone_';

export const BRAZIL_UFS = [
  'AC', 'AL', 'AP', 'AM', 'BA', 'CE', 'DF', 'ES', 'GO',
  'MA', 'MT', 'MS', 'MG', 'PA', 'PB', 'PR', 'PE', 'PI',
  'RJ', 'RN', 'RS', 'RO', 'RR', 'SC', 'SP', 'SE', 'TO',
] as const;

const PARANA_CITIES_NORMALIZED = new Set([
  'pinhais',
  'curitiba',
  'sao jose dos pinhais',
  'colombo',
  'piraquara',
  'araucaria',
  'fazenda rio grande',
  'almirante tamandare',
  'campo largo',
  'campo magro',
  'campina grande do sul',
  'quatro barras',
  'balsa nova',
  'bocaiuva do sul',
  'contenda',
  'mandirituba',
  'tijucas do sul',
  'agudos do sul',
  'rio branco do sul',
  'itaperucu',
  'londrina',
  'maringa',
  'ponta grossa',
  'cascavel',
  'foz do iguacu',
  'guarapuava',
  'paranagua',
  'toledo',
  'apucarana',
  'campo mourao',
  'arapongas',
  'umuarama',
  'paranavai',
  'pato branco',
  'francisco beltrao',
  'cambe',
  'sarandi',
  'castro',
  'telemaco borba',
  'cianorte',
  'irati',
  'uniao da vitoria',
  'ibipora',
  'rolandia',
  'matinhos',
  'guaratuba',
  'pontal do parana',
  'morretes',
  'antonina',
  'lapa',
  'sao mateus do sul',
  'prudentopolis',
  'marechal candido rondon',
  'medianeira',
  'palotina',
  'assis chateaubriand',
  'cornelio procopio',
  'jacarezinho',
  'santo antonio da platina',
  'jaguariaiva',
  'carambei',
  'palmeira',
  'rio negro',
  'sao miguel do iguacu',
  'paicandu',
  'marialva',
  'goioere',
  'cruzeiro do oeste',
  'dois vizinhos',
  'coronel vivida',
  'palmas',
  'laranjeiras do sul',
  'pitanga',
  'ivaipora',
  'bandeirantes',
  'ibaiti',
  'wenceslau braz',
  'siqueira campos',
  'arapoti',
  'tibagi',
  'guaira',
]);

function normalizeText(raw: string): string {
  return String(raw || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim()
    .replace(/\s+/g, ' ');
}

export function inferUfFromCity(cidade: string | null | undefined): string {
  const norm = normalizeText(cidade || '');
  if (!norm) return '';
  if (PARANA_CITIES_NORMALIZED.has(norm)) return 'PR';
  return '';
}

/**
 * Normaliza WhatsApp brasileiro para formato limpo de 11 dígitos.
 * - Remove tudo que não é número
 * - Remove DDI 55 quando colado com 12 ou 13 dígitos
 * - Se tiver 10 dígitos (DDD + 8), insere automaticamente o '9' após o DDD
 */
export function normalizeBrazilianWhatsApp(raw: string | null | undefined): string {
  let digits = cleanPhoneDigits(raw);
  if (!digits) return '';
  if ((digits.length === 12 || digits.length === 13) && digits.startsWith('55')) {
    digits = digits.slice(2);
  }
  if (digits.length === 10) {
    digits = `${digits.slice(0, 2)}9${digits.slice(2)}`;
  }
  if (digits.length > 11) {
    digits = digits.slice(0, 11);
  }
  return digits;
}

/**
 * Máscara visual progressiva (41) 99999-9999.
 * Não injeta o 9 no meio da digitação para não atrapalhar o usuário;
 * use normalizeBrazilianWhatsApp no blur/submit.
 */
export function formatBrazilianWhatsAppMask(raw: string | null | undefined): string {
  let digits = cleanPhoneDigits(raw);
  if ((digits.length === 12 || digits.length === 13) && digits.startsWith('55')) {
    digits = digits.slice(2);
  }
  digits = digits.slice(0, 11);
  if (digits.length === 0) return '';
  if (digits.length <= 2) return `(${digits}`;
  if (digits.length <= 6) return `(${digits.slice(0, 2)}) ${digits.slice(2)}`;
  if (digits.length <= 10) {
    return `(${digits.slice(0, 2)}) ${digits.slice(2, 6)}-${digits.slice(6)}`;
  }
  return `(${digits.slice(0, 2)}) ${digits.slice(2, 7)}-${digits.slice(7, 11)}`;
}

function getStorageKey(empresaScope: string): string {
  const scope = getEmpresaCacheScope(empresaScope);
  return `${STORAGE_PREFIX}${scope || 'default'}`;
}

export function loadSavedStorefrontPhone(empresaSlug: string): string {
  if (typeof window === 'undefined') return '';
  try {
    const raw = window.localStorage.getItem(getStorageKey(empresaSlug));
    return raw ? normalizeBrazilianWhatsApp(raw) : '';
  } catch {
    return '';
  }
}

export function saveStorefrontPhone(empresaSlug: string, phone: string): string {
  const normalized = normalizeBrazilianWhatsApp(phone);
  if (typeof window !== 'undefined' && normalized.length >= 10) {
    try {
      window.localStorage.setItem(getStorageKey(empresaSlug), normalized);
    } catch {
      // ignora erro de localStorage
    }
  }
  return normalized;
}

export function clearSavedStorefrontPhone(empresaSlug: string): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(getStorageKey(empresaSlug));
  } catch {
    // ignora erro de localStorage
  }
}

export interface IdentifiedStorefrontClient {
  id?: string | null;
  nome: string;
  telefone: string;
  endereco: string;
  numero: string;
  bairro: string;
  cidade: string;
  estado: string;
  ponto_referencia?: string;
  observacoes?: string;
}

export function parseClientObservacoes(raw?: string | null): {
  pontoReferencia: string;
  observacao: string;
} {
  const text = String(raw || '').trim();
  if (!text) return { pontoReferencia: '', observacao: '' };
  const parts = text
    .split(/\s*•\s*|\s*\|\s*/)
    .map((p) => p.trim())
    .filter(Boolean);
  let pontoReferencia = '';
  const obsParts: string[] = [];
  for (const part of parts) {
    const refMatch = part.match(/^(?:ponto\s+de\s+ref\.?|ref\.?)\s*:\s*(.+)$/i);
    if (refMatch && !pontoReferencia) {
      pontoReferencia = refMatch[1].trim();
    } else {
      obsParts.push(part);
    }
  }
  return {
    pontoReferencia,
    observacao: obsParts.join(' • '),
  };
}

export function composeClientObservacoes(
  pontoReferencia?: string | null,
  observacao?: string | null
): string | null {
  const ref = String(pontoReferencia || '').trim();
  const obs = String(observacao || '').trim();
  const parts = [ref ? `Ref: ${ref}` : null, obs || null].filter(Boolean);
  return parts.length > 0 ? parts.join(' • ') : null;
}

export function formatClientFullAddress(client: {
  endereco?: string | null;
  numero?: string | null;
  bairro?: string | null;
  cidade?: string | null;
  estado?: string | null;
}): string {
  const rua = String(client.endereco || '').trim();
  const numero = String(client.numero || '').trim();
  const bairro = String(client.bairro || '').trim();
  const cidade = String(client.cidade || '').trim();
  const uf = String(client.estado || '').trim().toUpperCase() || inferUfFromCity(cidade);

  const streetPart = [rua, numero].filter(Boolean).join(', ');
  const cityPart = [cidade, uf].filter(Boolean).join('/');
  const localityPart = [bairro, cityPart].filter(Boolean).join(', ');

  if (streetPart && localityPart) return `${streetPart} — ${localityPart}`;
  return streetPart || localityPart || '';
}

export interface TrackedOrderItem {
  nome: string;
  quantidade: number;
  preco_unitario?: number | null;
  subtotal?: number | null;
}

export interface TrackedOrder {
  id: string;
  pedido_id: string;
  codigo_curto: string | null;
  cliente_nome: string;
  status: string;
  criado_em: string | null;
  created_at?: string | null;
  data_entrega?: string | null;
  taxa_entrega: number;
  valor_produtos?: number | null;
  valor_total: number;
  itens_resumo: string | null;
  quantidade_total: number | null;
  itens: TrackedOrderItem[];
  em_rota: boolean;
  lat: number | null;
  lng: number | null;
  precisao_m: number | null;
  posicao_atualizada_em: string | null;
  servidor_agora: string | null;
  idade_segundos: number | null;
  endereco_resumo?: string | null;
  logradouro?: string | null;
  numero?: string | null;
  bairro?: string | null;
  cidade?: string | null;
  uf?: string | null;
  ponto_referencia?: string | null;
  observacao_cliente?: string | null;
  entregador_id?: string | null;
  observacoes?: string | null;
}

function parseTrackedItems(raw: any): TrackedOrderItem[] {
  if (!raw) return [];
  if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw);
      return parseTrackedItems(parsed);
    } catch {
      return [];
    }
  }
  if (!Array.isArray(raw)) return [];
  return raw
    .map((it: any) => {
      const quantidade = Math.max(1, Number(it?.quantidade ?? it?.qtd ?? 1) || 1);
      const rawUnit =
        it?.preco_unitario_venda !== undefined && it?.preco_unitario_venda !== null
          ? Number(it.preco_unitario_venda)
          : it?.preco_unitario !== undefined && it?.preco_unitario !== null
            ? Number(it.preco_unitario)
            : it?.valor_unitario !== undefined && it?.valor_unitario !== null
              ? Number(it.valor_unitario)
              : null;
      const precoUnit = rawUnit !== null && Number.isFinite(rawUnit) ? rawUnit : null;
      const rawSub =
        it?.subtotal !== undefined && it?.subtotal !== null
          ? Number(it.subtotal)
          : it?.valor_total !== undefined && it?.valor_total !== null
            ? Number(it.valor_total)
            : precoUnit !== null
              ? precoUnit * quantidade
              : null;
      const subtotal = rawSub !== null && Number.isFinite(rawSub) ? rawSub : null;
      return {
        nome: String(it?.produto_nome || it?.nome || it?.titulo || 'Produto').trim(),
        quantidade,
        preco_unitario: precoUnit,
        subtotal,
      };
    })
    .filter((it) => Boolean(it.nome));
}

function toFiniteNumber(val: unknown): number | null {
  if (val === null || val === undefined || val === '') return null;
  const n = Number(val);
  return Number.isFinite(n) ? n : null;
}

function normalizeTrackedOrderRow(row: any): TrackedOrder {
  const status = String(row?.status || 'analise').toLowerCase().trim();
  const explicitEmRota = row?.em_rota === true;
  const lat = toFiniteNumber(row?.lat ?? row?.latitude ?? row?.rota_lat);
  const lng = toFiniteNumber(row?.lng ?? row?.longitude ?? row?.rota_lng);
  const pedidoId = String(row?.pedido_id ?? row?.id ?? '');
  const itensResumo =
    typeof row?.itens_resumo === 'string' && row.itens_resumo.trim()
      ? row.itens_resumo.trim()
      : null;
  const parsedItens = parseTrackedItems(row?.itens ?? row?.pedido_itens);
  const qtdTotal = toFiniteNumber(row?.quantidade_total);

  return {
    id: pedidoId,
    pedido_id: pedidoId,
    codigo_curto:
      row?.codigo_curto !== null && row?.codigo_curto !== undefined && String(row.codigo_curto).trim()
        ? String(row.codigo_curto).trim()
        : null,
    cliente_nome: String(row?.cliente_nome ?? row?.nome ?? 'Cliente').trim(),
    status,
    criado_em: row?.criado_em ?? row?.created_at ?? null,
    created_at: row?.criado_em ?? row?.created_at ?? null,
    data_entrega: row?.data_entrega ?? null,
    taxa_entrega: Math.max(0, Number(row?.taxa_entrega ?? 0) || 0),
    valor_produtos: toFiniteNumber(row?.valor_produtos),
    valor_total: Math.max(0, Number(row?.valor_total ?? row?.total ?? 0) || 0),
    itens_resumo: itensResumo,
    quantidade_total:
      qtdTotal !== null
        ? Math.max(0, qtdTotal)
        : parsedItens.length > 0
          ? parsedItens.reduce((sum, it) => sum + it.quantidade, 0)
          : null,
    itens: parsedItens,
    em_rota: explicitEmRota,
    lat,
    lng,
    precisao_m: toFiniteNumber(
      row?.precisao_m ?? row?.precisao ?? row?.accuracy ?? row?.accuracy_m
    ),
    posicao_atualizada_em:
      row?.posicao_atualizada_em ?? row?.localizacao_atualizada_em ?? row?.updated_at_gps ?? null,
    servidor_agora: row?.servidor_agora ? String(row.servidor_agora) : null,
    idade_segundos: toFiniteNumber(row?.idade_segundos),
    endereco_resumo: row?.endereco_resumo ?? row?.endereco ?? null,
    logradouro: row?.logradouro ? String(row.logradouro).trim() : null,
    numero: row?.numero ? String(row.numero).trim() : null,
    bairro: row?.bairro ? String(row.bairro).trim() : null,
    cidade: row?.cidade ? String(row.cidade).trim() : null,
    uf: row?.uf ? String(row.uf).trim().toUpperCase() : null,
    ponto_referencia: row?.ponto_referencia ? String(row.ponto_referencia).trim() : null,
    observacao_cliente: row?.observacao_cliente ? String(row.observacao_cliente).trim() : null,
    entregador_id: row?.entregador_id ? String(row.entregador_id) : null,
    observacoes: row?.observacoes ?? null,
  };
}

/**
 * Chama a RPC exata `rpc_rastrear_pedido_telefone(p_empresa_slug, p_telefone)`
 * sempre com slug (fallback 'sabor-caipira') e telefone normalizado (11 dígitos).
 */
export async function rastrearPedidosPorTelefone(
  empresaSlug: string,
  rawTelefone: string
): Promise<{
  orders: TrackedOrder[];
  error: any | null;
}> {
  const slug = String(empresaSlug || '').trim().toLowerCase();
  const telefone = normalizeBrazilianWhatsApp(rawTelefone);

  if (!slug) {
    const err = new Error('Loja não identificada para consultar pedidos.');
    console.error('[StorefrontTracking] Slug da empresa ausente em rastrearPedidosPorTelefone.');
    return { orders: [], error: err };
  }

  if (telefone.length < 10) {
    return { orders: [], error: null };
  }

  const { data, error } = await supabase.rpc('rpc_rastrear_pedido_telefone', {
    p_empresa_slug: slug,
    p_telefone: telefone,
  });

  if (error) {
    console.error('[StorefrontTracking] Erro na RPC rpc_rastrear_pedido_telefone:', {
      empresaSlug: slug,
      error,
    });
    return { orders: [], error };
  }

  const rawArray = Array.isArray(data)
    ? data
    : Array.isArray(data?.pedidos)
      ? data.pedidos
      : data && typeof data === 'object' && (data.id || data.pedido_id)
        ? [data]
        : [];

  const orders: TrackedOrder[] = rawArray
    .map(normalizeTrackedOrderRow)
    .filter((o: TrackedOrder) => Boolean(o.pedido_id));

  // Enriquecimento opcional com itens reais (`pedido_itens`) e valores (`pedidos`) quando disponíveis
  const idsNeedingDetails = orders
    .filter(
      (o) =>
        o.itens.length === 0 ||
        o.itens.every((it) => it.preco_unitario == null && it.subtotal == null) ||
        o.valor_produtos == null ||
        !o.observacoes
    )
    .map((o) => o.pedido_id);

  if (idsNeedingDetails.length > 0) {
    try {
      const [itensRes, pedidosRes] = await Promise.all([
        supabase
          .from('pedido_itens')
          .select('pedido_id, produto_nome, quantidade, preco_unitario_venda')
          .in('pedido_id', idsNeedingDetails),
        supabase
          .from('pedidos')
          .select('id, valor_produtos, taxa_entrega, valor_total, observacoes')
          .in('id', idsNeedingDetails),
      ]);

      if (itensRes.error) {
        console.error('[StorefrontTracking] Erro ao enriquecer pedido_itens:', itensRes.error);
      }
      if (pedidosRes.error) {
        console.error('[StorefrontTracking] Erro ao enriquecer pedidos:', pedidosRes.error);
      }

      const itemsByOrder = new Map<string, TrackedOrderItem[]>();
      if (!itensRes.error && Array.isArray(itensRes.data)) {
        for (const row of itensRes.data as any[]) {
          const pid = String(row.pedido_id || '');
          if (!pid) continue;
          const qtd = Math.max(1, Number(row.quantidade ?? 1) || 1);
          const unit = toFiniteNumber(row.preco_unitario_venda);
          const list = itemsByOrder.get(pid) || [];
          list.push({
            nome: String(row.produto_nome || 'Produto').trim(),
            quantidade: qtd,
            preco_unitario: unit,
            subtotal: unit !== null ? Number((unit * qtd).toFixed(2)) : null,
          });
          itemsByOrder.set(pid, list);
        }
      }

      const pedidoMap = new Map<string, any>();
      if (!pedidosRes.error && Array.isArray(pedidosRes.data)) {
        for (const row of pedidosRes.data as any[]) {
          const pid = String(row.id || '');
          if (pid) pedidoMap.set(pid, row);
        }
      }

      for (const order of orders) {
        const fetchedItems = itemsByOrder.get(order.pedido_id);
        if (fetchedItems && fetchedItems.length > 0) {
          order.itens = fetchedItems;
          if (order.quantidade_total == null) {
            order.quantidade_total = fetchedItems.reduce((s, it) => s + it.quantidade, 0);
          }
        }
        const meta = pedidoMap.get(order.pedido_id);
        if (meta) {
          const vp = toFiniteNumber(meta.valor_produtos);
          if (order.valor_produtos == null && vp !== null) {
            order.valor_produtos = vp;
          }
          if (!order.observacoes && meta.observacoes) {
            order.observacoes = String(meta.observacoes);
          }
        }
      }
    } catch (err) {
      console.error('[StorefrontTracking] Falha ao complementar detalhes dos pedidos:', err);
    }
  }

  return { orders, error: null };
}

/**
 * Busca os dados básicos do cliente na tabela `clientes` respeitando `empresa_id`.
 */
export async function buscarClienteBasicoLoja(
  empresaId: string | null | undefined,
  rawTelefone: string
): Promise<IdentifiedStorefrontClient | null> {
  const telefone = normalizeBrazilianWhatsApp(rawTelefone);
  if (telefone.length < 10) return null;
  if (!empresaId) {
    console.error('[StorefrontTracking] empresa_id ausente ao buscar cliente básico da loja.');
    return null;
  }

  try {
    const { data, error } = await supabase
      .from('clientes')
      .select('id, nome, telefone, endereco, numero, bairro, cidade, observacoes')
      .eq('empresa_id', empresaId)
      .limit(1000);

    if (error) {
      console.error('[StorefrontTracking] Erro ao buscar cliente da loja:', {
        empresaId,
        error,
      });
      return null;
    }

    if (!Array.isArray(data)) return null;

    const match = data.find((c: any) => phonesMatch(c.telefone, telefone));
    if (!match) return null;

    const matchRow = match as Record<string, any>;
    const cidade = String(matchRow.cidade || '').trim();
    const rawObs = matchRow.observacoes ? String(matchRow.observacoes) : '';
    const parsedObs = parseClientObservacoes(rawObs);
    return {
      id: matchRow.id ? String(matchRow.id) : null,
      nome: String(matchRow.nome || '').trim(),
      telefone: normalizeBrazilianWhatsApp(matchRow.telefone || telefone),
      endereco: String(matchRow.endereco || '').trim(),
      numero: String(matchRow.numero || '').trim(),
      bairro: String(matchRow.bairro || '').trim(),
      cidade,
      estado: String(matchRow.estado || '').trim().toUpperCase() || inferUfFromCity(cidade) || '',
      ponto_referencia: String(matchRow.ponto_referencia || parsedObs.pontoReferencia || '').trim(),
      observacoes: parsedObs.observacao || '',
    };
  } catch (err) {
    console.error('[StorefrontTracking] Falha inesperada ao buscar cliente:', err);
    return null;
  }
}

export interface UpdateStorefrontClientAddressInput {
  empresaId?: string | null;
  empresaSlug: string;
  clienteId?: string | null;
  clienteNome?: string | null;
  telefone: string;
  endereco: string;
  numero: string;
  bairro: string;
  cidade: string;
  estado: string;
  ponto_referencia?: string;
  observacoes?: string;
}

/**
 * Atualiza o endereço do cliente na Loja Virtual via RPC `rpc_atualizar_endereco_cliente_loja`
 * (ou fallback direto em `clientes` filtrado por `empresa_id` + telefone normalizado).
 */
export async function atualizarEnderecoClienteLoja(
  input: UpdateStorefrontClientAddressInput
): Promise<{
  ok: boolean;
  error?: string;
  client?: IdentifiedStorefrontClient;
}> {
  const slug = String(input.empresaSlug || '').trim().toLowerCase();
  const telefone = normalizeBrazilianWhatsApp(input.telefone);
  const endereco = input.endereco.trim();
  const numero = input.numero.trim();
  const bairro = input.bairro.trim();
  const cidade = input.cidade.trim();
  const estado = (input.estado.trim().toUpperCase() || inferUfFromCity(cidade)).slice(0, 2);
  const pontoReferencia = (input.ponto_referencia || '').trim();
  const observacao = (input.observacoes || '').trim();
  const observacoesCompostas = composeClientObservacoes(pontoReferencia, observacao);

  if (!slug) {
    console.error('[StorefrontTracking] empresaSlug ausente ao atualizar endereço.');
    return { ok: false, error: 'Loja não identificada para atualizar endereço.' };
  }
  if (telefone.length < 10) {
    return { ok: false, error: 'WhatsApp do cliente inválido.' };
  }
  if (!endereco || !numero || !bairro || !cidade) {
    return {
      ok: false,
      error: 'Preencha Rua/Logradouro, Número, Bairro e Cidade.',
    };
  }

  const updatedClient: IdentifiedStorefrontClient = {
    id: input.clienteId || null,
    nome: String(input.clienteNome || '').trim(),
    telefone,
    endereco,
    numero,
    bairro,
    cidade,
    estado,
    ponto_referencia: pontoReferencia,
    observacoes: observacao,
  };

  try {
    // 1. Tenta RPC dedicada primeiro
    const rpcRes = await supabase.rpc('rpc_atualizar_endereco_cliente_loja', {
      p_empresa_slug: slug,
      p_telefone: telefone,
      p_endereco: endereco,
      p_numero: numero,
      p_bairro: bairro,
      p_cidade: cidade,
      p_estado: estado || null,
      p_ponto_referencia: pontoReferencia || null,
      p_observacao: observacao || null,
    });

    if (!rpcRes.error) {
      return { ok: true, client: updatedClient };
    }

    const rpcCode = String(rpcRes.error.code || '');
    const rpcMsg = String(rpcRes.error.message || '').toLowerCase();
    const isMissingRpc =
      rpcCode === '42883' ||
      rpcCode === 'PGRST202' ||
      (rpcMsg.includes('function') && rpcMsg.includes('does not exist')) ||
      rpcMsg.includes('could not find the function');

    if (!isMissingRpc) {
      return {
        ok: false,
        error: rpcRes.error.message || 'Erro ao atualizar endereço via RPC.',
      };
    }

    // 2. Fallback direto na tabela `clientes` ESTRITAMENTE isolado por empresa_id
    if (!input.empresaId) {
      console.error('[StorefrontTracking] empresa_id ausente no fallback de atualização de endereço.');
      return { ok: false, error: 'Empresa não identificada para atualizar endereço.' };
    }

    let targetId = input.clienteId || null;
    if (!targetId) {
      const findRes = await supabase
        .from('clientes')
        .select('id, telefone')
        .eq('empresa_id', input.empresaId)
        .limit(1000);
      if (findRes.error) {
        console.error('[StorefrontTracking] Erro ao localizar cliente por telefone:', findRes.error);
        return {
          ok: false,
          error: findRes.error.message || 'Erro ao localizar seu cadastro.',
        };
      }
      if (Array.isArray(findRes.data)) {
        const matched = findRes.data.find((c: any) => phonesMatch(c.telefone, telefone));
        if (matched?.id) targetId = String(matched.id);
      }
    }

    const basePayload: Record<string, any> = {
      endereco,
      numero,
      bairro,
      cidade,
      observacoes: observacoesCompostas,
    };

    let updateQuery = supabase
      .from('clientes')
      .update(basePayload)
      .eq('empresa_id', input.empresaId);
    if (targetId) {
      updateQuery = updateQuery.eq('id', targetId);
    } else {
      updateQuery = updateQuery.eq('telefone', telefone);
    }

    const updateRes = await updateQuery.select('id');

    if (updateRes.error) {
      console.error('[StorefrontTracking] Erro ao atualizar endereço em clientes:', updateRes.error);
      return {
        ok: false,
        error: updateRes.error.message || 'Não foi possível atualizar o endereço.',
      };
    }

    if (!Array.isArray(updateRes.data) || updateRes.data.length === 0) {
      return {
        ok: false,
        error: 'Cadastro do cliente não encontrado para atualização.',
      };
    }

    return {
      ok: true,
      client: { ...updatedClient, id: String(updateRes.data[0].id || targetId || '') || null },
    };
  } catch (err: any) {
    return {
      ok: false,
      error: err?.message || 'Erro inesperado ao salvar endereço.',
    };
  }
}

export function getTrackedOrderStatusMeta(status: string): {
  label: string;
  badgeClass: string;
  stepIndex: number;
} {
  const s = String(status || '').toLowerCase().trim();
  switch (s) {
    case 'analise':
    case 'em_analise':
      return {
        label: 'Em Análise',
        badgeClass: 'bg-amber-100 text-amber-800 border-amber-300',
        stepIndex: 0,
      };
    case 'pendente':
      return {
        label: 'Pendente',
        badgeClass: 'bg-blue-100 text-blue-800 border-blue-300',
        stepIndex: 1,
      };
    case 'em_rota':
    case 'proxima':
      return {
        label: 'Em Rota',
        badgeClass: 'bg-violet-100 text-violet-800 border-violet-300',
        stepIndex: 2,
      };
    case 'remarcar':
      return {
        label: 'Remarcar',
        badgeClass: 'bg-orange-100 text-orange-800 border-orange-300',
        stepIndex: 1,
      };
    case 'entregue':
      return {
        label: 'Entregue',
        badgeClass: 'bg-emerald-100 text-emerald-800 border-emerald-300',
        stepIndex: 3,
      };
    case 'cancelado':
      return {
        label: 'Cancelado',
        badgeClass: 'bg-rose-100 text-rose-800 border-rose-300',
        stepIndex: -1,
      };
    default:
      return {
        label: status || 'Em Análise',
        badgeClass: 'bg-stone-100 text-stone-700 border-stone-300',
        stepIndex: 0,
      };
  }
}

export function isPositionRecent(
  raw: string | null | undefined,
  maxAgeMinutes = 30
): boolean {
  if (!raw) return false;
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return false;
  const ageMs = Date.now() - d.getTime();
  return ageMs <= maxAgeMinutes * 60 * 1000 && ageMs >= -5 * 60 * 1000;
}

export function formatSaoPauloDateTime(raw: string | null | undefined): string {
  if (!raw) return 'Aguardando atualização';
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return String(raw);
  return d.toLocaleString('pt-BR', {
    timeZone: 'America/Sao_Paulo',
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

export function formatSaoPauloTime(raw: string | null | undefined): string {
  if (!raw) return '';
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return String(raw);
  return d.toLocaleTimeString('pt-BR', {
    timeZone: 'America/Sao_Paulo',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

export function formatPosicaoAtualizada(raw: string | null | undefined): string {
  if (!raw) return 'Aguardando atualização';
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return String(raw);
  return d.toLocaleString('pt-BR', {
    timeZone: 'America/Sao_Paulo',
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}
