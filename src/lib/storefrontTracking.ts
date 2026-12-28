import { supabase } from './supabase';
import { cleanPhoneDigits, phonesMatch } from './format';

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

function getStorageKey(empresaSlug: string): string {
  return `${STORAGE_PREFIX}${empresaSlug || 'sabor-caipira'}`;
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
  observacoes?: string;
}

export interface TrackedOrderItem {
  nome: string;
  quantidade: number;
  preco_unitario?: number | null;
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
  endereco_resumo?: string | null;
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
    .map((it: any) => ({
      nome: String(it?.produto_nome || it?.nome || it?.titulo || 'Produto').trim(),
      quantidade: Math.max(1, Number(it?.quantidade ?? it?.qtd ?? 1) || 1),
      preco_unitario:
        it?.preco_unitario_venda !== undefined
          ? Number(it.preco_unitario_venda)
          : it?.preco_unitario !== undefined
            ? Number(it.preco_unitario)
            : null,
    }))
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
    endereco_resumo: row?.endereco_resumo ?? row?.endereco ?? null,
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
  const slug = (empresaSlug || 'sabor-caipira').trim().toLowerCase() || 'sabor-caipira';
  const telefone = normalizeBrazilianWhatsApp(rawTelefone);

  if (telefone.length < 10) {
    return { orders: [], error: null };
  }

  const { data, error } = await supabase.rpc('rpc_rastrear_pedido_telefone', {
    p_empresa_slug: slug,
    p_telefone: telefone,
  });

  if (error) {
    return { orders: [], error };
  }

  const rawArray = Array.isArray(data)
    ? data
    : Array.isArray(data?.pedidos)
      ? data.pedidos
      : data && typeof data === 'object' && (data.id || data.pedido_id)
        ? [data]
        : [];

  const orders = rawArray
    .map(normalizeTrackedOrderRow)
    .filter((o: TrackedOrder) => Boolean(o.pedido_id));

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

  try {
    let query = supabase
      .from('clientes')
      .select('id, nome, telefone, endereco, numero, bairro, cidade, observacoes')
      .limit(1000);

    if (empresaId) {
      query = query.eq('empresa_id', empresaId);
    }

    let { data, error } = await query;

    if (
      error &&
      (String(error.code) === '42703' ||
        String(error.message || '').toLowerCase().includes('empresa_id'))
    ) {
      const retry = await supabase
        .from('clientes')
        .select('id, nome, telefone, endereco, numero, bairro, cidade, observacoes')
        .limit(1000);
      data = retry.data;
      error = retry.error;
    }

    if (error || !Array.isArray(data)) return null;

    const match = data.find((c: any) => phonesMatch(c.telefone, telefone));
    if (!match) return null;

    const cidade = String(match.cidade || '').trim();
    return {
      id: match.id ? String(match.id) : null,
      nome: String(match.nome || '').trim(),
      telefone: normalizeBrazilianWhatsApp(match.telefone || telefone),
      endereco: String(match.endereco || '').trim(),
      numero: String(match.numero || '').trim(),
      bairro: String(match.bairro || '').trim(),
      cidade,
      estado: inferUfFromCity(cidade) || '',
      observacoes: match.observacoes ? String(match.observacoes) : '',
    };
  } catch {
    return null;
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

export function formatPosicaoAtualizada(raw: string | null | undefined): string {
  if (!raw) return 'Aguardando atualização';
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return String(raw);
  return d.toLocaleString('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}
