import { supabase } from './supabase';
import type { PortalTipoPreview } from './portalApi';
import type { DemoOrder } from './portalDemoData';

export type PixKeyType = 'cpf' | 'cnpj' | 'email' | 'telefone' | 'aleatoria';

export type PrintDestination =
  | 'forno_pizza'
  | 'cozinha'
  | 'bar_bebidas'
  | 'expedicao'
  | 'balcao';

export type CategoryFlowType =
  | 'pizza'
  | 'lanche'
  | 'porcao'
  | 'bebida'
  | 'combo'
  | 'padrao';

export const PRINT_DESTINATION_OPTIONS: { value: PrintDestination; label: string }[] = [
  { value: 'forno_pizza', label: 'Forno / Pizza' },
  { value: 'cozinha', label: 'Cozinha' },
  { value: 'bar_bebidas', label: 'Bar / Bebidas' },
  { value: 'expedicao', label: 'Expedição' },
  { value: 'balcao', label: 'Balcão' },
];

export const CATEGORY_FLOW_OPTIONS: { value: CategoryFlowType; label: string }[] = [
  { value: 'pizza', label: 'Pizzas (Montador)' },
  { value: 'lanche', label: 'Lanches' },
  { value: 'porcao', label: 'Porções' },
  { value: 'bebida', label: 'Bebidas' },
  { value: 'combo', label: 'Combos Promocionais' },
  { value: 'padrao', label: 'Padrão' },
];

export const PIX_KEY_TYPE_OPTIONS: { value: PixKeyType; label: string }[] = [
  { value: 'cpf', label: 'CPF' },
  { value: 'cnpj', label: 'CNPJ' },
  { value: 'email', label: 'E-mail' },
  { value: 'telefone', label: 'Telefone' },
  { value: 'aleatoria', label: 'Chave aleatória' },
];

export interface DaySchedule {
  dia_semana: number; // 0 = Dom, 1 = Seg ... 6 = Sáb
  label: string;
  ativo: boolean;
  abertura: string; // HH:mm
  fechamento: string; // HH:mm
}

export interface PartnerWhatsappTemplates {
  recebido: string;
  aceito: string;
  em_rota: string;
  concluido: string;
}

export function getDefaultPrazoBySegment(tipo?: PortalTipoPreview | string | null): string {
  const t = String(tipo || '').toLowerCase();
  if (t.includes('gas')) return '20 minutos';
  if (t.includes('pizza')) return '45 minutos';
  if (t.includes('aviario') || t.includes('caipira')) return '2 dias';
  return '40 minutos';
}

export function buildDefaultPartnerWhatsappTemplates(
  _tipo?: PortalTipoPreview | string | null
): PartnerWhatsappTemplates {
  return {
    recebido:
      'Olá, {{nome}}! Recebemos seu pedido #{{codigo}} na *{{loja}}*. Previsão estimada: {{prazo}}. Em breve confirmamos o preparo!',
    aceito:
      'Ótima notícia, {{nome}}! Seu pedido #{{codigo}} foi aceito na *{{loja}}* e já está em preparo. Prazo estimado: {{prazo}}.',
    em_rota:
      'Olá, {{nome}}! Seu pedido #{{codigo}} saiu para entrega da *{{loja}}*. Ao receber, informe o código #{{codigo}} ao entregador.',
    concluido:
      'Pedido #{{codigo}} entregue! Obrigado por comprar na *{{loja}}*, {{nome}}. Qualquer dúvida estamos à disposição!',
  };
}

export interface PartnerStoreConfig {
  parceiro_id: string;
  nome_exibicao: string;
  descricao_completa: string;
  capa_url: string;
  logo_url: string;
  favicon_url: string;
  chave_pix: string;
  tipo_chave_pix: PixKeyType;
  formas_pagamento: {
    pix: boolean;
    dinheiro: boolean;
    cartao_entrega: boolean;
    link: boolean;
  };
  tempo_preparo_entrega_min: number;
  tempo_preparo_retirada_min: number;
  prazo_entrega_padrao: string;
  whatsapp_templates: PartnerWhatsappTemplates;
  expediente: DaySchedule[];
  destino_impressao_padrao: PrintDestination;
  mapeamento_impressao_categoria: Record<string, PrintDestination>;
  updated_at: string;
}

export interface PartnerCategory {
  id: string;
  parceiro_id: string;
  nome: string;
  tipo_fluxo: CategoryFlowType;
  destino_impressao: PrintDestination;
  ativo: boolean;
}

export interface PartnerCatalogItem {
  id: string;
  parceiro_id: string;
  categoria_id: string;
  categoria_nome: string;
  nome: string;
  descricao: string;
  preco: number;
  variacao: string;
  estoque_atual: number | null;
  ativo: boolean;
}

export interface PartnerComboItem {
  nome: string;
  quantidade: number;
}

export interface PartnerCombo {
  id: string;
  parceiro_id: string;
  categoria_id: string;
  categoria_nome: string;
  nome: string;
  descricao: string;
  preco_original: number;
  preco_promocional: number;
  itens_incluidos: PartnerComboItem[];
  ativo: boolean;
}

export const DEFAULT_PIZZA_CATEGORIAS = [
  'Tradicional',
  'Especial',
  'Premium',
] as const;

export interface PizzaTamanho {
  id: string;
  parceiro_id: string;
  nome: string;
  fatias: number;
  max_sabores: number;
  preco_base: number;
  precos_por_categoria?: Record<string, number>;
  ativo: boolean;
}

export interface PizzaSabor {
  id: string;
  parceiro_id: string;
  nome: string;
  descricao: string;
  categoria: string;
  preco_adicional: number; // mantido por compatibilidade legado; precificação oficial usa categoria × tamanho
  ativo: boolean;
}

export interface PizzaBorda {
  id: string;
  parceiro_id: string;
  nome: string;
  preco: number;
  ativo: boolean;
}

export interface PizzaBuildSelection {
  tamanho: PizzaTamanho;
  sabores: PizzaSabor[];
  borda: PizzaBorda;
  exclusoes: string[];
  observacoes: string;
  preco_total: number;
  resumo_cozinha: string;
}

export interface PrintQueueTicket {
  id: string;
  parceiro_id: string;
  pedido_id: string;
  pedido_codigo: string;
  via: 'cozinha' | 'entrega';
  destino_impressao: PrintDestination;
  conteudo_texto: string;
  payload: Record<string, any>;
  status: 'pendente' | 'impresso' | 'erro';
  sincronizado_banco: boolean;
  created_at: string;
}

export interface PartnerWorkspaceState {
  config: PartnerStoreConfig;
  categorias: PartnerCategory[];
  produtos: PartnerCatalogItem[];
  combos: PartnerCombo[];
  pizza_categorias?: string[];
  pizza_tamanhos: PizzaTamanho[];
  pizza_sabores: PizzaSabor[];
  pizza_bordas: PizzaBorda[];
  fila_impressao: PrintQueueTicket[];
}

export interface SegmentPlaceholders {
  sku: string;
  nome: string;
  descricao: string;
  unidade: string;
  comboItem: string;
  categoria: string;
}

export function getSegmentPlaceholders(
  tipo?: PortalTipoPreview | string | null
): SegmentPlaceholders {
  switch (tipo) {
    case 'pizzaria':
      return {
        sku: 'Ex: PIZ-CAL-G',
        nome: 'Ex: Calabresa',
        descricao: 'Ex: Molho, mussarela, calabresa e cebola',
        unidade: 'Ex: un',
        comboItem: 'Ex: Pizza Grande + Refri 2L',
        categoria: 'Ex: Pizzas Especiais, Doces, Bebidas',
      };
    case 'distribuidora_gas':
      return {
        sku: 'Ex: GAS-P13',
        nome: 'Ex: Botijão P13',
        descricao: 'Ex: Botijão 13kg com lacre de segurança',
        unidade: 'Ex: un',
        comboItem: 'Ex: Botijão P13',
        categoria: 'Ex: Botijões, Galões, Água',
      };
    case 'aviario':
      return {
        sku: 'Ex: KIT-04',
        nome: 'Ex: Kit 04 Galinhas Caipiras',
        descricao: 'Ex: Kit com 04 Galinhas Caipiras abatidas e limpas, prontas para o preparo.',
        unidade: 'Ex: kit',
        comboItem: 'Ex: Kit 04 Galinhas Caipiras',
        categoria: 'Ex: Kits, Cortes, Temperos',
      };
    default:
      return {
        sku: 'Ex: PROD-001',
        nome: 'Ex: Nome do produto',
        descricao: 'Ex: Descrição curta do produto',
        unidade: 'Ex: un',
        comboItem: 'Ex: Nome do item',
        categoria: 'Ex: Destaques, Promoções, Geral',
      };
  }
}

export function normalizePizzaCategoryName(raw?: string | null): string {
  const clean = String(raw || '').trim();
  if (!clean) return 'Tradicional';
  const low = clean
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
  if (low === 'tradicionais' || low === 'tradicional' || low === 'cardapio' || low === 'pizzas') {
    return 'Tradicional';
  }
  if (low === 'especiais' || low === 'especial') {
    return 'Especial';
  }
  if (low === 'premium' || low === 'premiums' || low === 'gourmet' || low === 'nobre') {
    return 'Premium';
  }
  return clean;
}

export function getPizzaPriceForCategory(
  tamanho: PizzaTamanho | null | undefined,
  categoria?: string | null
): number {
  if (!tamanho) return 0;
  const target = normalizePizzaCategoryName(categoria);
  const map = tamanho.precos_por_categoria || {};
  const exact = map[target];
  if (typeof exact === 'number' && Number.isFinite(exact) && exact >= 0) {
    return Number(exact.toFixed(2));
  }
  const lowerTarget = target.toLowerCase();
  for (const [k, v] of Object.entries(map)) {
    if (normalizePizzaCategoryName(k).toLowerCase() === lowerTarget) {
      const n = Number(v);
      if (Number.isFinite(n) && n >= 0) return Number(n.toFixed(2));
    }
  }
  return Number((Number(tamanho.preco_base) || 0).toFixed(2));
}

export function calculatePizzaPriceByHighestCategory(
  tamanho: PizzaTamanho | null | undefined,
  sabores: PizzaSabor[],
  borda?: PizzaBorda | null
): {
  basePrice: number;
  winningCategory: string;
  bordaPrice: number;
  total: number;
} {
  if (!tamanho) {
    return { basePrice: 0, winningCategory: 'Tradicional', bordaPrice: 0, total: 0 };
  }

  let basePrice = Number((Number(tamanho.preco_base) || 0).toFixed(2));
  let winningCategory = 'Tradicional';

  if (sabores.length > 0) {
    basePrice = -1;
    for (const s of sabores) {
      const cat = normalizePizzaCategoryName(s.categoria);
      const p = getPizzaPriceForCategory(tamanho, cat);
      if (p > basePrice) {
        basePrice = p;
        winningCategory = cat;
      }
    }
    if (basePrice < 0) basePrice = 0;
  } else if (tamanho.precos_por_categoria) {
    const firstEntry = Object.entries(tamanho.precos_por_categoria)[0];
    if (firstEntry && Number.isFinite(Number(firstEntry[1]))) {
      winningCategory = normalizePizzaCategoryName(firstEntry[0]);
      basePrice = Number(Number(firstEntry[1]).toFixed(2));
    }
  }

  const bordaPrice = Math.max(0, Number((Number(borda?.preco) || 0).toFixed(2)));
  return {
    basePrice: Number(basePrice.toFixed(2)),
    winningCategory,
    bordaPrice,
    total: Number((basePrice + bordaPrice).toFixed(2)),
  };
}

export const EXCLUSION_CHIPS = [
  'Sem cebola',
  'Sem orégano',
  'Sem azeitona',
  'Sem tomate',
  'Sem pimentão',
  'Massa fina',
  'Bem assada',
  'Pouco queijo',
] as const;

const WORKSPACE_PREFIX = 'lojaky_parceiro_workspace_v2:';
const WORKSPACE_EVENT = 'lojaky-parceiro-workspace-changed';

export function getPrintDestinationLabel(dest: PrintDestination): string {
  return PRINT_DESTINATION_OPTIONS.find((d) => d.value === dest)?.label ?? dest;
}

export function getCategoryFlowLabel(flow: CategoryFlowType): string {
  return CATEGORY_FLOW_OPTIONS.find((c) => c.value === flow)?.label ?? flow;
}

function buildDefaultSchedule(): DaySchedule[] {
  return [
    { dia_semana: 1, label: 'Segunda', ativo: true, abertura: '18:00', fechamento: '23:00' },
    { dia_semana: 2, label: 'Terça', ativo: true, abertura: '18:00', fechamento: '23:00' },
    { dia_semana: 3, label: 'Quarta', ativo: true, abertura: '18:00', fechamento: '23:00' },
    { dia_semana: 4, label: 'Quinta', ativo: true, abertura: '18:00', fechamento: '23:30' },
    { dia_semana: 5, label: 'Sexta', ativo: true, abertura: '18:00', fechamento: '23:59' },
    { dia_semana: 6, label: 'Sábado', ativo: true, abertura: '18:00', fechamento: '23:59' },
    { dia_semana: 0, label: 'Domingo', ativo: true, abertura: '18:00', fechamento: '22:30' },
  ];
}

function buildDaytimeSchedule(): DaySchedule[] {
  return [
    { dia_semana: 1, label: 'Segunda', ativo: true, abertura: '08:00', fechamento: '20:00' },
    { dia_semana: 2, label: 'Terça', ativo: true, abertura: '08:00', fechamento: '20:00' },
    { dia_semana: 3, label: 'Quarta', ativo: true, abertura: '08:00', fechamento: '20:00' },
    { dia_semana: 4, label: 'Quinta', ativo: true, abertura: '08:00', fechamento: '20:00' },
    { dia_semana: 5, label: 'Sexta', ativo: true, abertura: '08:00', fechamento: '20:00' },
    { dia_semana: 6, label: 'Sábado', ativo: true, abertura: '08:00', fechamento: '18:00' },
    { dia_semana: 0, label: 'Domingo', ativo: false, abertura: '09:00', fechamento: '13:00' },
  ];
}

function makeId(prefix: string): string {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
}

export function buildDefaultWorkspace(
  parceiroId: string,
  meta?: {
    nome?: string;
    descricao?: string;
    tipo?: PortalTipoPreview;
    slug?: string;
    logo_url?: string | null;
    capa_url?: string | null;
    favicon_url?: string | null;
  }
): PartnerWorkspaceState {
  const nome = meta?.nome || 'Loja Parceira';
  const slug = meta?.slug || 'parceiro';
  const tipo: PortalTipoPreview =
    meta?.tipo ||
    (slug.includes('pizza')
      ? 'pizzaria'
      : slug.includes('gas')
        ? 'distribuidora_gas'
        : slug.includes('caipira') || slug.includes('aviario')
          ? 'aviario'
          : 'padrao');

  const catPizzasId = `${parceiroId}-cat-pizzas`;
  const catLanchesId = `${parceiroId}-cat-lanches`;
  const catPorcoesId = `${parceiroId}-cat-porcoes`;
  const catBebidasId = `${parceiroId}-cat-bebidas`;
  const catCombosId = `${parceiroId}-cat-combos`;
  const catGeralId = `${parceiroId}-cat-geral`;

  const categorias: PartnerCategory[] =
    tipo === 'pizzaria'
      ? [
          {
            id: catPizzasId,
            parceiro_id: parceiroId,
            nome: 'Pizzas',
            tipo_fluxo: 'pizza',
            destino_impressao: 'forno_pizza',
            ativo: true,
          },
          {
            id: catLanchesId,
            parceiro_id: parceiroId,
            nome: 'Lanches',
            tipo_fluxo: 'lanche',
            destino_impressao: 'cozinha',
            ativo: true,
          },
          {
            id: catPorcoesId,
            parceiro_id: parceiroId,
            nome: 'Porções',
            tipo_fluxo: 'porcao',
            destino_impressao: 'cozinha',
            ativo: true,
          },
          {
            id: catBebidasId,
            parceiro_id: parceiroId,
            nome: 'Bebidas',
            tipo_fluxo: 'bebida',
            destino_impressao: 'bar_bebidas',
            ativo: true,
          },
          {
            id: catCombosId,
            parceiro_id: parceiroId,
            nome: 'Combos',
            tipo_fluxo: 'combo',
            destino_impressao: 'expedicao',
            ativo: true,
          },
        ]
      : [
          {
            id: catGeralId,
            parceiro_id: parceiroId,
            nome: tipo === 'distribuidora_gas' ? 'Gás & Água' : tipo === 'aviario' ? 'Kits & Aves' : 'Catálogo',
            tipo_fluxo: 'padrao',
            destino_impressao: 'expedicao',
            ativo: true,
          },
          {
            id: catBebidasId,
            parceiro_id: parceiroId,
            nome: 'Bebidas',
            tipo_fluxo: 'bebida',
            destino_impressao: 'bar_bebidas',
            ativo: true,
          },
          {
            id: catCombosId,
            parceiro_id: parceiroId,
            nome: 'Combos',
            tipo_fluxo: 'combo',
            destino_impressao: 'expedicao',
            ativo: true,
          },
        ];

  const mapeamento: Record<string, PrintDestination> = {};
  for (const cat of categorias) {
    mapeamento[cat.id] = cat.destino_impressao;
  }

  const config: PartnerStoreConfig = {
    parceiro_id: parceiroId,
    nome_exibicao: nome,
    descricao_completa:
      meta?.descricao ||
      'Atendimento rápido e entrega cuidadosa na sua região.',
    capa_url: meta?.capa_url || '',
    logo_url: meta?.logo_url || '',
    favicon_url: meta?.favicon_url || '',
    chave_pix: '',
    tipo_chave_pix: 'telefone',
    formas_pagamento: {
      pix: true,
      dinheiro: true,
      cartao_entrega: true,
      link: false,
    },
    tempo_preparo_entrega_min: tipo === 'pizzaria' ? 45 : tipo === 'distribuidora_gas' ? 20 : 40,
    tempo_preparo_retirada_min: tipo === 'pizzaria' ? 25 : tipo === 'distribuidora_gas' ? 10 : 20,
    prazo_entrega_padrao: getDefaultPrazoBySegment(tipo),
    whatsapp_templates: buildDefaultPartnerWhatsappTemplates(tipo),
    expediente: tipo === 'pizzaria' ? buildDefaultSchedule() : buildDaytimeSchedule(),
    destino_impressao_padrao: tipo === 'pizzaria' ? 'forno_pizza' : 'expedicao',
    mapeamento_impressao_categoria: mapeamento,
    updated_at: new Date().toISOString(),
  };

  // ISOLAMENTO ESTRITO: novos parceiros começam com catálogo e combos vazios.
  // Produtos reais vêm exclusivamente de public.portal_listar_produtos_parceiro(parceiro_id).
  const produtos: PartnerCatalogItem[] = [];
  const combos: PartnerCombo[] = [];

  const pizza_categorias = [...DEFAULT_PIZZA_CATEGORIAS];

  const pizza_tamanhos: PizzaTamanho[] = [
    {
      id: `${parceiroId}-tam-p`,
      parceiro_id: parceiroId,
      nome: 'Broto',
      fatias: 4,
      max_sabores: 1,
      preco_base: 34,
      precos_por_categoria: { Tradicional: 34, Especial: 40, Premium: 46 },
      ativo: true,
    },
    {
      id: `${parceiroId}-tam-m`,
      parceiro_id: parceiroId,
      nome: 'Média',
      fatias: 6,
      max_sabores: 2,
      preco_base: 46,
      precos_por_categoria: { Tradicional: 46, Especial: 54, Premium: 62 },
      ativo: true,
    },
    {
      id: `${parceiroId}-tam-g`,
      parceiro_id: parceiroId,
      nome: 'Grande',
      fatias: 8,
      max_sabores: 2,
      preco_base: 56,
      precos_por_categoria: { Tradicional: 56, Especial: 66, Premium: 76 },
      ativo: true,
    },
    {
      id: `${parceiroId}-tam-gg`,
      parceiro_id: parceiroId,
      nome: 'Família',
      fatias: 12,
      max_sabores: 3,
      preco_base: 72,
      precos_por_categoria: { Tradicional: 72, Especial: 84, Premium: 96 },
      ativo: true,
    },
  ];

  const pizza_sabores: PizzaSabor[] = [
    { id: `${parceiroId}-sab-calabresa`, parceiro_id: parceiroId, nome: 'Calabresa', descricao: 'Molho, mussarela, calabresa fatiada e cebola.', categoria: 'Tradicional', preco_adicional: 0, ativo: true },
    { id: `${parceiroId}-sab-marguerita`, parceiro_id: parceiroId, nome: 'Marguerita', descricao: 'Mussarela, tomate em rodelas e manjericão fresco.', categoria: 'Tradicional', preco_adicional: 0, ativo: true },
    { id: `${parceiroId}-sab-portuguesa`, parceiro_id: parceiroId, nome: 'Portuguesa', descricao: 'Presunto, ovo, cebola, ervilha e azeitonas.', categoria: 'Tradicional', preco_adicional: 0, ativo: true },
    { id: `${parceiroId}-sab-frango`, parceiro_id: parceiroId, nome: 'Frango c/ Catupiry', descricao: 'Frango desfiado temperado e Catupiry original.', categoria: 'Especial', preco_adicional: 0, ativo: true },
    { id: `${parceiroId}-sab-lombo`, parceiro_id: parceiroId, nome: 'Lombo Canadense', descricao: 'Lombo defumado, requeijão cremoso e orégano.', categoria: 'Especial', preco_adicional: 0, ativo: true },
    { id: `${parceiroId}-sab-quatroq`, parceiro_id: parceiroId, nome: 'Quatro Queijos', descricao: 'Mussarela, provolone, parmesão e gorgonzola.', categoria: 'Premium', preco_adicional: 0, ativo: true },
  ];

  const pizza_bordas: PizzaBorda[] = [
    { id: `${parceiroId}-borda-sem`, parceiro_id: parceiroId, nome: 'Sem borda', preco: 0, ativo: true },
    { id: `${parceiroId}-borda-catupiry`, parceiro_id: parceiroId, nome: 'Catupiry', preco: 8, ativo: true },
    { id: `${parceiroId}-borda-cheddar`, parceiro_id: parceiroId, nome: 'Cheddar', preco: 8, ativo: true },
    { id: `${parceiroId}-borda-cream`, parceiro_id: parceiroId, nome: 'Cream Cheese', preco: 10, ativo: true },
    { id: `${parceiroId}-borda-choc`, parceiro_id: parceiroId, nome: 'Chocolate', preco: 12, ativo: true },
  ];

  return {
    config,
    categorias,
    produtos,
    combos,
    pizza_categorias,
    pizza_tamanhos,
    pizza_sabores,
    pizza_bordas,
    fila_impressao: [],
  };
}

function getStorageKey(parceiroId: string): string {
  return `${WORKSPACE_PREFIX}${parceiroId}`;
}

export function subscribePartnerWorkspace(
  listener: (parceiroId?: string) => void
): () => void {
  if (typeof window === 'undefined') return () => {};
  const onEvt = (e: Event) => {
    const custom = e as CustomEvent<{ parceiroId?: string }>;
    listener(custom.detail?.parceiroId);
  };
  const onStorage = (e: StorageEvent) => {
    if (e.key && e.key.startsWith(WORKSPACE_PREFIX)) {
      listener(e.key.slice(WORKSPACE_PREFIX.length));
    }
  };
  window.addEventListener(WORKSPACE_EVENT, onEvt);
  window.addEventListener('storage', onStorage);
  return () => {
    window.removeEventListener(WORKSPACE_EVENT, onEvt);
    window.removeEventListener('storage', onStorage);
  };
}

function emitWorkspaceChanged(parceiroId: string) {
  if (typeof window === 'undefined') return;
  try {
    window.dispatchEvent(
      new CustomEvent(WORKSPACE_EVENT, { detail: { parceiroId } })
    );
  } catch {
    // ignore
  }
}

export function readPartnerWorkspace(
  parceiroId: string,
  meta?: {
    nome?: string;
    descricao?: string;
    tipo?: PortalTipoPreview;
    slug?: string;
    logo_url?: string | null;
    capa_url?: string | null;
  }
): PartnerWorkspaceState {
  if (!parceiroId) {
    return buildDefaultWorkspace('default', meta);
  }
  if (typeof window === 'undefined') {
    return buildDefaultWorkspace(parceiroId, meta);
  }
  try {
    const raw = window.localStorage.getItem(getStorageKey(parceiroId));
    if (!raw) {
      const def = buildDefaultWorkspace(parceiroId, meta);
      window.localStorage.setItem(getStorageKey(parceiroId), JSON.stringify(def));
      return def;
    }
    const parsed = JSON.parse(raw) as Partial<PartnerWorkspaceState>;
    const def = buildDefaultWorkspace(parceiroId, meta);

    // Garante "Sem borda" R$ 0,00 sempre presente
    const bordas =
      Array.isArray(parsed.pizza_bordas) && parsed.pizza_bordas.length > 0
        ? parsed.pizza_bordas
        : def.pizza_bordas;
    const hasSemBorda = bordas.some(
      (b) => b.nome.trim().toLowerCase() === 'sem borda'
    );
    const normalizedBordas = hasSemBorda
      ? bordas
      : [
          {
            id: `${parceiroId}-borda-sem`,
            parceiro_id: parceiroId,
            nome: 'Sem borda',
            preco: 0,
            ativo: true,
          },
          ...bordas,
        ];

    const rawSabores =
      Array.isArray(parsed.pizza_sabores) && parsed.pizza_sabores.length > 0
        ? parsed.pizza_sabores
        : def.pizza_sabores;
    const normalizedSabores: PizzaSabor[] = rawSabores.map((s) => ({
      ...s,
      categoria: normalizePizzaCategoryName(s.categoria),
    }));

    const catSet = new Set<string>(DEFAULT_PIZZA_CATEGORIAS);
    if (Array.isArray(parsed.pizza_categorias)) {
      parsed.pizza_categorias.forEach((c) => {
        const norm = normalizePizzaCategoryName(c);
        if (norm) catSet.add(norm);
      });
    }
    normalizedSabores.forEach((s) => {
      if (s.categoria) catSet.add(normalizePizzaCategoryName(s.categoria));
    });
    const rawTamanhos =
      Array.isArray(parsed.pizza_tamanhos) && parsed.pizza_tamanhos.length > 0
        ? parsed.pizza_tamanhos
        : def.pizza_tamanhos;
    rawTamanhos.forEach((t) => {
      if (t.precos_por_categoria) {
        Object.keys(t.precos_por_categoria).forEach((k) => {
          const norm = normalizePizzaCategoryName(k);
          if (norm) catSet.add(norm);
        });
      }
    });
    const pizzaCategorias = Array.from(catSet);

    const normalizedTamanhos: PizzaTamanho[] = rawTamanhos.map((t) => {
      const defMatch = def.pizza_tamanhos.find(
        (dt) => dt.nome.toLowerCase() === t.nome.toLowerCase() || dt.id === t.id
      );
      const base = Math.max(0, Number(t.preco_base) || defMatch?.preco_base || 0);
      const nextMap: Record<string, number> = {};
      pizzaCategorias.forEach((cat, idx) => {
        const existing = t.precos_por_categoria?.[cat];
        if (typeof existing === 'number' && Number.isFinite(existing) && existing >= 0) {
          nextMap[cat] = Number(existing.toFixed(2));
        } else if (defMatch?.precos_por_categoria?.[cat] !== undefined) {
          nextMap[cat] = defMatch.precos_por_categoria[cat];
        } else {
          const bump = cat === 'Especial' ? 8 : cat === 'Premium' ? 16 : idx * 6;
          nextMap[cat] = Number((base + bump).toFixed(2));
        }
      });
      return {
        ...t,
        preco_base: nextMap.Tradicional ?? base,
        precos_por_categoria: nextMap,
      };
    });

    const mergedConfig: PartnerStoreConfig = {
      ...def.config,
      ...(parsed.config || {}),
      parceiro_id: parceiroId,
      prazo_entrega_padrao:
        String(parsed.config?.prazo_entrega_padrao || '').trim() ||
        def.config.prazo_entrega_padrao,
      whatsapp_templates: {
        ...def.config.whatsapp_templates,
        ...(parsed.config?.whatsapp_templates || {}),
      },
    };

    return {
      config: mergedConfig,
      categorias:
        Array.isArray(parsed.categorias) && parsed.categorias.length > 0
          ? parsed.categorias
          : def.categorias,
      produtos: Array.isArray(parsed.produtos) ? parsed.produtos : def.produtos,
      combos: Array.isArray(parsed.combos) ? parsed.combos : def.combos,
      pizza_categorias: pizzaCategorias,
      pizza_tamanhos: normalizedTamanhos,
      pizza_sabores: normalizedSabores,
      pizza_bordas: normalizedBordas,
      fila_impressao: Array.isArray(parsed.fila_impressao)
        ? parsed.fila_impressao
        : [],
    };
  } catch {
    return buildDefaultWorkspace(parceiroId, meta);
  }
}

export function writePartnerWorkspace(
  parceiroId: string,
  next: PartnerWorkspaceState
): void {
  if (typeof window === 'undefined' || !parceiroId) return;
  try {
    window.localStorage.setItem(getStorageKey(parceiroId), JSON.stringify(next));
  } catch {
    // ignore quota
  }
  emitWorkspaceChanged(parceiroId);
}

export function savePartnerConfig(
  parceiroId: string,
  patch: Partial<PartnerStoreConfig>
): PartnerStoreConfig {
  const ws = readPartnerWorkspace(parceiroId);
  const nextConfig: PartnerStoreConfig = {
    ...ws.config,
    ...patch,
    parceiro_id: parceiroId,
    updated_at: new Date().toISOString(),
  };
  writePartnerWorkspace(parceiroId, { ...ws, config: nextConfig });

  // Tenta sincronizar best-effort no schema parceiro_portal quando parceiro for UUID real
  if (isUuid(parceiroId)) {
    void supabase
      .schema('parceiro_portal')
      .from('parceiro_configuracoes')
      .upsert(
        {
          parceiro_id: parceiroId,
          nome_exibicao: nextConfig.nome_exibicao,
          descricao_completa: nextConfig.descricao_completa,
          capa_url: nextConfig.capa_url || null,
          logo_url: nextConfig.logo_url || null,
          chave_pix: nextConfig.chave_pix || null,
          tipo_chave_pix: nextConfig.tipo_chave_pix,
          formas_pagamento: nextConfig.formas_pagamento,
          tempo_preparo_entrega_min: nextConfig.tempo_preparo_entrega_min,
          tempo_preparo_retirada_min: nextConfig.tempo_preparo_retirada_min,
          expediente: nextConfig.expediente,
          destino_impressao_padrao: nextConfig.destino_impressao_padrao,
          mapeamento_impressao_categoria: nextConfig.mapeamento_impressao_categoria,
          updated_at: nextConfig.updated_at,
        },
        { onConflict: 'parceiro_id' }
      )
      .then(() => {});
  }

  return nextConfig;
}

export function createInlinePartnerCategory(
  parceiroId: string,
  input: {
    nome: string;
    tipo_fluxo: CategoryFlowType;
    destino_impressao: PrintDestination;
  }
): PartnerCategory {
  const ws = readPartnerWorkspace(parceiroId);
  const created: PartnerCategory = {
    id: makeId(`${parceiroId}-cat`),
    parceiro_id: parceiroId,
    nome: input.nome.trim(),
    tipo_fluxo: input.tipo_fluxo,
    destino_impressao: input.destino_impressao,
    ativo: true,
  };
  const nextConfig: PartnerStoreConfig = {
    ...ws.config,
    mapeamento_impressao_categoria: {
      ...ws.config.mapeamento_impressao_categoria,
      [created.id]: created.destino_impressao,
    },
  };
  writePartnerWorkspace(parceiroId, {
    ...ws,
    config: nextConfig,
    categorias: [...ws.categorias, created],
  });
  return created;
}

export function addOrUpdateCatalogItem(
  parceiroId: string,
  item: Omit<PartnerCatalogItem, 'id' | 'parceiro_id'> & { id?: string }
): PartnerCatalogItem {
  const ws = readPartnerWorkspace(parceiroId);
  const saved: PartnerCatalogItem = {
    id: item.id || makeId(`${parceiroId}-prod`),
    parceiro_id: parceiroId,
    categoria_id: item.categoria_id,
    categoria_nome: item.categoria_nome,
    nome: item.nome.trim(),
    descricao: item.descricao.trim(),
    preco: Math.max(0, Number(item.preco) || 0),
    variacao: item.variacao.trim(),
    estoque_atual: item.estoque_atual,
    ativo: item.ativo,
  };
  const exists = ws.produtos.some((p) => p.id === saved.id);
  const nextList = exists
    ? ws.produtos.map((p) => (p.id === saved.id ? saved : p))
    : [saved, ...ws.produtos];
  writePartnerWorkspace(parceiroId, { ...ws, produtos: nextList });
  return saved;
}

export function deleteCatalogItem(parceiroId: string, itemId: string): void {
  const ws = readPartnerWorkspace(parceiroId);
  writePartnerWorkspace(parceiroId, {
    ...ws,
    produtos: ws.produtos.filter((p) => p.id !== itemId),
  });
}

export function addOrUpdateCombo(
  parceiroId: string,
  combo: Omit<PartnerCombo, 'id' | 'parceiro_id'> & { id?: string }
): PartnerCombo {
  const ws = readPartnerWorkspace(parceiroId);
  const saved: PartnerCombo = {
    id: combo.id || makeId(`${parceiroId}-combo`),
    parceiro_id: parceiroId,
    categoria_id: combo.categoria_id,
    categoria_nome: combo.categoria_nome,
    nome: combo.nome.trim(),
    descricao: combo.descricao.trim(),
    preco_original: Math.max(0, Number(combo.preco_original) || 0),
    preco_promocional: Math.max(0, Number(combo.preco_promocional) || 0),
    itens_incluidos: combo.itens_incluidos.filter((it) => it.nome.trim()),
    ativo: combo.ativo,
  };
  const exists = ws.combos.some((c) => c.id === saved.id);
  const nextList = exists
    ? ws.combos.map((c) => (c.id === saved.id ? saved : c))
    : [saved, ...ws.combos];
  writePartnerWorkspace(parceiroId, { ...ws, combos: nextList });
  return saved;
}

export function deleteCombo(parceiroId: string, comboId: string): void {
  const ws = readPartnerWorkspace(parceiroId);
  writePartnerWorkspace(parceiroId, {
    ...ws,
    combos: ws.combos.filter((c) => c.id !== comboId),
  });
}

function syncPizzaCatalogBestEffort(parceiroId: string, ws: PartnerWorkspaceState): void {
  if (!isUuid(parceiroId)) return;
  const pizzariaConfigPreview = {
    modal: 'pizzaria',
    permite_borda: true,
    permite_meio_a_meio: true,
  };
  void supabase
    .schema('parceiro_portal')
    .from('parceiro_configuracoes')
    .upsert(
      {
        parceiro_id: parceiroId,
        nome_exibicao: ws.config.nome_exibicao,
        pizza_categorias: ws.pizza_categorias || [...DEFAULT_PIZZA_CATEGORIAS],
        pizza_tamanhos: ws.pizza_tamanhos,
        pizza_sabores: ws.pizza_sabores,
        pizza_bordas: ws.pizza_bordas,
        config_preview: pizzariaConfigPreview,
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'parceiro_id' }
    )
    .then(() => {});
}

export function ensurePizzariaTemplateDefaults(
  parceiroId: string,
  meta?: {
    nome?: string;
    descricao?: string;
    slug?: string;
    logo_url?: string | null;
    capa_url?: string | null;
  }
): PartnerWorkspaceState {
  const ws = readPartnerWorkspace(parceiroId, {
    ...meta,
    tipo: 'pizzaria',
  });
  // Garante persistência local dos padrões e tenta sincronizar com o banco isolado
  writePartnerWorkspace(parceiroId, ws);
  syncPizzaCatalogBestEffort(parceiroId, ws);
  return ws;
}

export async function fetchRemotePartnerPizzaCatalog(
  parceiroId: string,
  meta?: { nome?: string; slug?: string; descricao?: string }
): Promise<PartnerWorkspaceState> {
  const localWs = readPartnerWorkspace(parceiroId, {
    ...meta,
    tipo: 'pizzaria',
  });
  if (!isUuid(parceiroId)) return localWs;
  try {
    const { data, error } = await supabase
      .schema('parceiro_portal')
      .from('parceiro_configuracoes')
      .select('pizza_categorias, pizza_tamanhos, pizza_sabores, pizza_bordas')
      .eq('parceiro_id', parceiroId)
      .maybeSingle();

    if (error || !data) return localWs;

    const remoteCats =
      Array.isArray((data as any).pizza_categorias) && (data as any).pizza_categorias.length > 0
        ? (data as any).pizza_categorias.map((c: any) => normalizePizzaCategoryName(c))
        : localWs.pizza_categorias;
    const remoteTamanhos =
      Array.isArray((data as any).pizza_tamanhos) && (data as any).pizza_tamanhos.length > 0
        ? ((data as any).pizza_tamanhos as PizzaTamanho[])
        : localWs.pizza_tamanhos;
    const remoteSabores =
      Array.isArray((data as any).pizza_sabores) && (data as any).pizza_sabores.length > 0
        ? ((data as any).pizza_sabores as PizzaSabor[]).map((s) => ({
            ...s,
            categoria: normalizePizzaCategoryName(s.categoria),
          }))
        : localWs.pizza_sabores;
    const remoteBordas =
      Array.isArray((data as any).pizza_bordas) && (data as any).pizza_bordas.length > 0
        ? ((data as any).pizza_bordas as PizzaBorda[])
        : localWs.pizza_bordas;

    const merged: PartnerWorkspaceState = {
      ...localWs,
      pizza_categorias: Array.from(new Set([...(remoteCats || DEFAULT_PIZZA_CATEGORIAS)])),
      pizza_tamanhos: remoteTamanhos,
      pizza_sabores: remoteSabores,
      pizza_bordas: remoteBordas,
    };
    writePartnerWorkspace(parceiroId, merged);
    return merged;
  } catch {
    return localWs;
  }
}

export function savePizzaCategoria(parceiroId: string, rawNome: string): string | null {
  const clean = normalizePizzaCategoryName(rawNome);
  if (!clean) return null;
  const ws = readPartnerWorkspace(parceiroId);
  const currentCats = ws.pizza_categorias || [...DEFAULT_PIZZA_CATEGORIAS];
  if (currentCats.some((c) => c.toLowerCase() === clean.toLowerCase())) {
    return currentCats.find((c) => c.toLowerCase() === clean.toLowerCase()) || clean;
  }
  const nextCats = [...currentCats, clean];
  const nextTamanhos = ws.pizza_tamanhos.map((t) => ({
    ...t,
    precos_por_categoria: {
      ...(t.precos_por_categoria || {}),
      [clean]: t.precos_por_categoria?.[clean] ?? t.preco_base,
    },
  }));
  const nextWs: PartnerWorkspaceState = {
    ...ws,
    pizza_categorias: nextCats,
    pizza_tamanhos: nextTamanhos,
  };
  writePartnerWorkspace(parceiroId, nextWs);
  syncPizzaCatalogBestEffort(parceiroId, nextWs);
  return clean;
}

export function savePizzaTamanho(
  parceiroId: string,
  item: Omit<PizzaTamanho, 'id' | 'parceiro_id'> & { id?: string }
): PizzaTamanho {
  const ws = readPartnerWorkspace(parceiroId);
  const cats = ws.pizza_categorias || [...DEFAULT_PIZZA_CATEGORIAS];
  const precosMap: Record<string, number> = {};
  cats.forEach((cat) => {
    const rawVal = item.precos_por_categoria?.[cat];
    const parsed = Number(rawVal);
    precosMap[cat] = Number.isFinite(parsed) && parsed >= 0
      ? Number(parsed.toFixed(2))
      : Math.max(0, Number(item.preco_base) || 0);
  });
  const basePrice = precosMap.Tradicional ?? Math.max(0, Number(item.preco_base) || 0);

  const saved: PizzaTamanho = {
    id: item.id || makeId(`${parceiroId}-tam`),
    parceiro_id: parceiroId,
    nome: item.nome.trim(),
    fatias: Math.max(1, Math.round(Number(item.fatias) || 4)),
    max_sabores: Math.max(1, Math.min(4, Math.round(Number(item.max_sabores) || 1))),
    preco_base: basePrice,
    precos_por_categoria: precosMap,
    ativo: item.ativo,
  };
  const exists = ws.pizza_tamanhos.some((t) => t.id === saved.id);
  const nextWs: PartnerWorkspaceState = {
    ...ws,
    pizza_tamanhos: exists
      ? ws.pizza_tamanhos.map((t) => (t.id === saved.id ? saved : t))
      : [...ws.pizza_tamanhos, saved],
  };
  writePartnerWorkspace(parceiroId, nextWs);
  syncPizzaCatalogBestEffort(parceiroId, nextWs);
  return saved;
}

export function deletePizzaTamanho(parceiroId: string, tamanhoId: string): void {
  const ws = readPartnerWorkspace(parceiroId);
  const nextWs: PartnerWorkspaceState = {
    ...ws,
    pizza_tamanhos: ws.pizza_tamanhos.filter((t) => t.id !== tamanhoId),
  };
  writePartnerWorkspace(parceiroId, nextWs);
  syncPizzaCatalogBestEffort(parceiroId, nextWs);
}

export function savePizzaSabor(
  parceiroId: string,
  item: Omit<PizzaSabor, 'id' | 'parceiro_id'> & { id?: string }
): PizzaSabor {
  const ws = readPartnerWorkspace(parceiroId);
  const normCat = normalizePizzaCategoryName(item.categoria);
  const cats = ws.pizza_categorias || [...DEFAULT_PIZZA_CATEGORIAS];
  const nextCats = cats.some((c) => c.toLowerCase() === normCat.toLowerCase())
    ? cats
    : [...cats, normCat];

  const saved: PizzaSabor = {
    id: item.id || makeId(`${parceiroId}-sab`),
    parceiro_id: parceiroId,
    nome: item.nome.trim(),
    descricao: item.descricao.trim(),
    categoria: normCat,
    preco_adicional: 0,
    ativo: item.ativo,
  };
  const exists = ws.pizza_sabores.some((s) => s.id === saved.id);
  const nextWs: PartnerWorkspaceState = {
    ...ws,
    pizza_categorias: nextCats,
    pizza_sabores: exists
      ? ws.pizza_sabores.map((s) => (s.id === saved.id ? saved : s))
      : [...ws.pizza_sabores, saved],
  };
  writePartnerWorkspace(parceiroId, nextWs);
  syncPizzaCatalogBestEffort(parceiroId, nextWs);
  return saved;
}

export function deletePizzaSabor(parceiroId: string, saborId: string): void {
  const ws = readPartnerWorkspace(parceiroId);
  const nextWs: PartnerWorkspaceState = {
    ...ws,
    pizza_sabores: ws.pizza_sabores.filter((s) => s.id !== saborId),
  };
  writePartnerWorkspace(parceiroId, nextWs);
  syncPizzaCatalogBestEffort(parceiroId, nextWs);
}

export function savePizzaBorda(
  parceiroId: string,
  item: Omit<PizzaBorda, 'id' | 'parceiro_id'> & { id?: string }
): PizzaBorda {
  const ws = readPartnerWorkspace(parceiroId);
  const saved: PizzaBorda = {
    id: item.id || makeId(`${parceiroId}-borda`),
    parceiro_id: parceiroId,
    nome: item.nome.trim(),
    preco: Math.max(0, Number(item.preco) || 0),
    ativo: item.ativo,
  };
  const exists = ws.pizza_bordas.some((b) => b.id === saved.id);
  const nextWs: PartnerWorkspaceState = {
    ...ws,
    pizza_bordas: exists
      ? ws.pizza_bordas.map((b) => (b.id === saved.id ? saved : b))
      : [...ws.pizza_bordas, saved],
  };
  writePartnerWorkspace(parceiroId, nextWs);
  syncPizzaCatalogBestEffort(parceiroId, nextWs);
  return saved;
}

export function deletePizzaBorda(parceiroId: string, bordaId: string): void {
  const ws = readPartnerWorkspace(parceiroId);
  const nextWs: PartnerWorkspaceState = {
    ...ws,
    pizza_bordas: ws.pizza_bordas.filter((b) => b.id !== bordaId),
  };
  writePartnerWorkspace(parceiroId, nextWs);
  syncPizzaCatalogBestEffort(parceiroId, nextWs);
}

function isUuid(val: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
    String(val || '').trim()
  );
}

// ============================================================================
// STATUS DE EXPEDIENTE (ABERTO / FECHADO EM TEMPO REAL)
// ============================================================================
function timeToMinutes(hhmm: string): number {
  const [h, m] = String(hhmm || '00:00').split(':').map((n) => Number(n) || 0);
  return h * 60 + m;
}

export function getStoreOpenStatus(
  config: PartnerStoreConfig,
  now: Date = new Date()
): {
  aberto: boolean;
  label: string;
  detalhe: string;
} {
  const day = now.getDay();
  const schedule = config.expediente.find((d) => d.dia_semana === day);
  if (!schedule || !schedule.ativo) {
    return {
      aberto: false,
      label: 'Fechado hoje',
      detalhe: 'Folga programada neste dia da semana',
    };
  }
  const nowMin = now.getHours() * 60 + now.getMinutes();
  const openMin = timeToMinutes(schedule.abertura);
  const closeMin = timeToMinutes(schedule.fechamento);

  const isOpen =
    closeMin >= openMin
      ? nowMin >= openMin && nowMin <= closeMin
      : nowMin >= openMin || nowMin <= closeMin;

  if (isOpen) {
    return {
      aberto: true,
      label: 'Aberto agora',
      detalhe: `Hoje até ${schedule.fechamento}`,
    };
  }

  return {
    aberto: false,
    label: 'Fechado no momento',
    detalhe: `Horário de hoje: ${schedule.abertura} às ${schedule.fechamento}`,
  };
}

// ============================================================================
// FORMATADOR & FILA DE IMPRESSÃO DUPLA (COZINHA + ENTREGA)
// Grava em parceiro_portal.fila_impressao + espelho local isolado por parceiro_id
// ============================================================================
function formatMoneySimple(val: number): string {
  return `R$ ${Number(val || 0).toFixed(2).replace('.', ',')}`;
}

export function buildDualThermalTicketTexts(
  order: DemoOrder,
  config: PartnerStoreConfig,
  options?: {
    trocoPara?: string;
    destinoCozinha?: PrintDestination;
    pizzaInfo?: {
      tamanho?: string;
      sabores?: string[];
      borda?: string;
      exclusoes?: string[];
    };
  }
): {
  cozinhaTexto: string;
  entregaTexto: string;
  destinoCozinha: PrintDestination;
  previsaoTexto: string;
} {
  const destinoCozinha =
    options?.destinoCozinha || config.destino_impressao_padrao || 'cozinha';
  const nowStr = new Date().toLocaleString('pt-BR', {
    timeZone: 'America/Sao_Paulo',
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });

  const cozinhaLines: string[] = [
    '================================',
    `  VIA COZINHA · ${getPrintDestinationLabel(destinoCozinha).toUpperCase()}`,
    `  ${config.nome_exibicao.toUpperCase()}`,
    '================================',
    `PEDIDO: #${order.codigo_curto}`,
    `EMISSAO: ${nowStr}`,
    `DESTINO: ${destinoCozinha}`,
    '--------------------------------',
  ];

  if (options?.pizzaInfo?.tamanho) {
    cozinhaLines.push(`TAMANHO: ${options.pizzaInfo.tamanho}`);
  }
  if (options?.pizzaInfo?.sabores && options.pizzaInfo.sabores.length > 0) {
    const count = options.pizzaInfo.sabores.length;
    const frac = count > 1 ? `1/${count}` : '1/1';
    cozinhaLines.push('SABORES / FRACOES:');
    options.pizzaInfo.sabores.forEach((s) => {
      cozinhaLines.push(`  - ${frac} ${s}`);
    });
  }
  if (options?.pizzaInfo?.borda) {
    cozinhaLines.push(`BORDA: ${options.pizzaInfo.borda}`);
  }

  cozinhaLines.push('ITENS:');
  order.itens.forEach((it) => {
    cozinhaLines.push(`  ${it.quantidade}x ${it.nome}`);
  });

  const exclusoesStr = options?.pizzaInfo?.exclusoes?.length
    ? options.pizzaInfo.exclusoes.join(', ')
    : null;
  if (exclusoesStr || order.observacoes) {
    cozinhaLines.push('--------------------------------');
    if (exclusoesStr) {
      cozinhaLines.push(`EXCLUSOES: ${exclusoesStr}`);
    }
    if (order.observacoes) {
      cozinhaLines.push(`OBS: ${order.observacoes}`);
    }
  }
  cozinhaLines.push('================================');

  const rotaMin = 15;
  const totalMin = Math.max(10, (config.tempo_preparo_entrega_min || 35) + rotaMin);
  const previsaoTexto = `${config.tempo_preparo_entrega_min} min preparo + ~${rotaMin} min rota (~${totalMin} min)`;

  const enderecoLimpo = [
    [order.endereco_logradouro, order.endereco_numero].filter(Boolean).join(', '),
    [order.endereco_bairro, order.endereco_cidade].filter(Boolean).join(' - '),
    order.endereco_estado || '',
  ]
    .filter(Boolean)
    .join(' | ');

  const pagLabel =
    order.forma_pagamento === 'pix'
      ? 'PIX'
      : order.forma_pagamento === 'dinheiro'
        ? 'DINHEIRO'
        : 'CARTAO NA ENTREGA';

  const entregaLines: string[] = [
    '================================',
    '        VIA ENTREGA             ',
    `  ${config.nome_exibicao.toUpperCase()}`,
    '================================',
    `PEDIDO: #${order.codigo_curto}`,
    `DATA: ${nowStr}`,
    `PREVISAO: ${previsaoTexto}`,
    '--------------------------------',
    `CLIENTE: ${order.cliente_nome}`,
    `TELEFONE: ${order.cliente_telefone}`,
    `ENDERECO: ${enderecoLimpo || order.endereco_resumo}`,
    '--------------------------------',
    'ITENS:',
    ...order.itens.map(
      (it) => `  ${it.quantidade}x ${it.nome} (${formatMoneySimple(it.subtotal)})`
    ),
    `SUBTOTAL: ${formatMoneySimple(order.subtotal_produtos)}`,
    `TAXA ENTREGA: ${formatMoneySimple(order.taxa_entrega)}`,
    `TOTAL: ${formatMoneySimple(order.valor_total)}`,
    '--------------------------------',
    `PAGAMENTO: ${pagLabel}`,
  ];

  if (order.forma_pagamento === 'dinheiro' && options?.trocoPara) {
    entregaLines.push(`TROCO PARA: ${options.trocoPara}`);
  }
  if (order.forma_pagamento === 'pix' && config.chave_pix) {
    entregaLines.push(`CHAVE PIX (${config.tipo_chave_pix.toUpperCase()}):`);
    entregaLines.push(`  ${config.chave_pix}`);
  }
  if (order.observacoes) {
    entregaLines.push(`OBS: ${order.observacoes}`);
  }
  entregaLines.push('================================');

  return {
    cozinhaTexto: cozinhaLines.join('\n'),
    entregaTexto: entregaLines.join('\n'),
    destinoCozinha,
    previsaoTexto,
  };
}

export async function enqueueDualThermalLabels(
  parceiroId: string,
  order: DemoOrder,
  config: PartnerStoreConfig,
  options?: {
    trocoPara?: string;
    destinoCozinha?: PrintDestination;
    pizzaInfo?: {
      tamanho?: string;
      sabores?: string[];
      borda?: string;
      exclusoes?: string[];
    };
  }
): Promise<{
  tickets: PrintQueueTicket[];
  syncedToDb: boolean;
}> {
  const { cozinhaTexto, entregaTexto, destinoCozinha, previsaoTexto } =
    buildDualThermalTicketTexts(order, config, options);
  const nowIso = new Date().toISOString();

  const cozinhaTicket: PrintQueueTicket = {
    id: makeId('fila-coz'),
    parceiro_id: parceiroId,
    pedido_id: order.id,
    pedido_codigo: order.codigo_curto,
    via: 'cozinha',
    destino_impressao: destinoCozinha,
    conteudo_texto: cozinhaTexto,
    payload: {
      pedido_codigo: order.codigo_curto,
      tamanho: options?.pizzaInfo?.tamanho || null,
      sabores: options?.pizzaInfo?.sabores || [],
      borda: options?.pizzaInfo?.borda || null,
      exclusoes: options?.pizzaInfo?.exclusoes || [],
      observacoes: order.observacoes || null,
      itens: order.itens,
    },
    status: 'pendente',
    sincronizado_banco: false,
    created_at: nowIso,
  };

  const entregaTicket: PrintQueueTicket = {
    id: makeId('fila-ent'),
    parceiro_id: parceiroId,
    pedido_id: order.id,
    pedido_codigo: order.codigo_curto,
    via: 'entrega',
    destino_impressao: 'expedicao',
    conteudo_texto: entregaTexto,
    payload: {
      pedido_codigo: order.codigo_curto,
      cliente: order.cliente_nome,
      telefone: order.cliente_telefone,
      endereco: order.endereco_resumo,
      forma_pagamento: order.forma_pagamento,
      troco_para: options?.trocoPara || null,
      previsao: previsaoTexto,
      chave_pix: order.forma_pagamento === 'pix' ? config.chave_pix : null,
      valor_total: order.valor_total,
    },
    status: 'pendente',
    sincronizado_banco: false,
    created_at: nowIso,
  };

  let syncedToDb = false;
  try {
    const { error } = await supabase
      .schema('parceiro_portal')
      .from('fila_impressao')
      .insert([
        {
          parceiro_id: parceiroId,
          pedido_id: isUuid(order.id) ? order.id : null,
          via: 'cozinha',
          destino_impressao: destinoCozinha,
          conteudo: cozinhaTexto,
          payload: cozinhaTicket.payload,
          status: 'pendente',
        },
        {
          parceiro_id: parceiroId,
          pedido_id: isUuid(order.id) ? order.id : null,
          via: 'entrega',
          destino_impressao: 'expedicao',
          conteudo: entregaTexto,
          payload: entregaTicket.payload,
          status: 'pendente',
        },
      ]);
    if (!error) {
      syncedToDb = true;
      cozinhaTicket.sincronizado_banco = true;
      entregaTicket.sincronizado_banco = true;
    }
  } catch {
    // fallback local isolado por parceiro_id
  }

  const ws = readPartnerWorkspace(parceiroId);
  writePartnerWorkspace(parceiroId, {
    ...ws,
    fila_impressao: [cozinhaTicket, entregaTicket, ...ws.fila_impressao].slice(0, 60),
  });

  return { tickets: [cozinhaTicket, entregaTicket], syncedToDb };
}

export function markTicketPrinted(parceiroId: string, ticketId: string): void {
  const ws = readPartnerWorkspace(parceiroId);
  writePartnerWorkspace(parceiroId, {
    ...ws,
    fila_impressao: ws.fila_impressao.map((t) =>
      t.id === ticketId ? { ...t, status: 'impresso' } : t
    ),
  });
}
