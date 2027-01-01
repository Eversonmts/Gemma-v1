import { supabase } from './supabase';
import type { PortalTipoPreview } from './portalApi';
import { DEMO_PARTNER_STORES, type DemoOrder } from './portalDemoData';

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

export interface PartnerStoreConfig {
  parceiro_id: string;
  nome_exibicao: string;
  descricao_completa: string;
  capa_url: string;
  logo_url: string;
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

export interface PizzaTamanho {
  id: string;
  parceiro_id: string;
  nome: string;
  fatias: number;
  max_sabores: number;
  preco_base: number;
  ativo: boolean;
}

export interface PizzaSabor {
  id: string;
  parceiro_id: string;
  nome: string;
  descricao: string;
  categoria: string;
  preco_adicional: number;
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
  pizza_tamanhos: PizzaTamanho[];
  pizza_sabores: PizzaSabor[];
  pizza_bordas: PizzaBorda[];
  fila_impressao: PrintQueueTicket[];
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

const WORKSPACE_PREFIX = 'lojaky_parceiro_workspace_v1:';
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
  }
): PartnerWorkspaceState {
  const demoStore = DEMO_PARTNER_STORES.find(
    (s) => s.id === parceiroId || (meta?.slug && s.slug === meta.slug)
  );
  const nome = meta?.nome || demoStore?.nome || 'Loja Parceira';
  const slug = meta?.slug || demoStore?.slug || 'parceiro';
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
      demoStore?.descricao ||
      'Atendimento rápido e entrega cuidadosa na sua região.',
    capa_url: meta?.capa_url || '',
    logo_url: meta?.logo_url || '',
    chave_pix: `${slug}@lojaky.com.br`,
    tipo_chave_pix: 'email',
    formas_pagamento: {
      pix: true,
      dinheiro: true,
      cartao_entrega: true,
      link: tipo === 'pizzaria',
    },
    tempo_preparo_entrega_min: tipo === 'pizzaria' ? 45 : tipo === 'distribuidora_gas' ? 30 : 40,
    tempo_preparo_retirada_min: tipo === 'pizzaria' ? 25 : tipo === 'distribuidora_gas' ? 10 : 20,
    expediente: tipo === 'pizzaria' ? buildDefaultSchedule() : buildDaytimeSchedule(),
    destino_impressao_padrao: tipo === 'pizzaria' ? 'forno_pizza' : 'expedicao',
    mapeamento_impressao_categoria: mapeamento,
    updated_at: new Date().toISOString(),
  };

  const produtos: PartnerCatalogItem[] = demoStore
    ? demoStore.produtos.map((p) => {
        const matchedCat =
          categorias.find((c) =>
            c.nome.toLowerCase().includes(p.categoria.toLowerCase().slice(0, 4))
          ) || categorias[0];
        return {
          id: p.id,
          parceiro_id: parceiroId,
          categoria_id: matchedCat.id,
          categoria_nome: matchedCat.nome,
          nome: p.nome,
          descricao: p.descricao,
          preco: p.preco_venda,
          variacao: p.variacao,
          estoque_atual: p.estoque_atual,
          ativo: true,
        };
      })
    : tipo === 'pizzaria'
      ? [
          {
            id: `${parceiroId}-prod-calabresa`,
            parceiro_id: parceiroId,
            categoria_id: catPizzasId,
            categoria_nome: 'Pizzas',
            nome: 'Pizza Calabresa Artesanal',
            descricao: 'Molho artesanal, mussarela, calabresa curada e cebola roxa.',
            preco: 55,
            variacao: 'Grande · 8 fatias',
            estoque_atual: null,
            ativo: true,
          },
          {
            id: `${parceiroId}-prod-refri`,
            parceiro_id: parceiroId,
            categoria_id: catBebidasId,
            categoria_nome: 'Bebidas',
            nome: 'Refrigerante Guaraná 2L',
            descricao: 'Bem gelado, pronto para servir.',
            preco: 14,
            variacao: '2 litros',
            estoque_atual: 30,
            ativo: true,
          },
        ]
      : [];

  const combos: PartnerCombo[] =
    tipo === 'pizzaria'
      ? [
          {
            id: `${parceiroId}-combo-familia`,
            parceiro_id: parceiroId,
            categoria_id: catCombosId,
            categoria_nome: 'Combos',
            nome: 'Combo Família 2 Pizzas + Refri 2L',
            descricao: 'Duas pizzas grandes à escolha + refrigerante 2L.',
            preco_original: 129,
            preco_promocional: 109,
            itens_incluidos: [
              { nome: 'Pizza Grande (8 fatias)', quantidade: 2 },
              { nome: 'Refrigerante 2L', quantidade: 1 },
            ],
            ativo: true,
          },
        ]
      : [
          {
            id: `${parceiroId}-combo-casa`,
            parceiro_id: parceiroId,
            categoria_id: catCombosId,
            categoria_nome: 'Combos',
            nome: tipo === 'distribuidora_gas' ? 'Combo P13 + Água 20L' : 'Combo Econômico',
            descricao: 'Oferta especial com desconto no pacote.',
            preco_original: tipo === 'distribuidora_gas' ? 119 : 99,
            preco_promocional: tipo === 'distribuidora_gas' ? 112 : 89,
            itens_incluidos:
              tipo === 'distribuidora_gas'
                ? [
                    { nome: 'Botijão P13', quantidade: 1 },
                    { nome: 'Galão Água 20L', quantidade: 1 },
                  ]
                : [{ nome: 'Item principal', quantidade: 2 }],
            ativo: true,
          },
        ];

  const pizza_tamanhos: PizzaTamanho[] = [
    { id: `${parceiroId}-tam-p`, parceiro_id: parceiroId, nome: 'Broto', fatias: 4, max_sabores: 1, preco_base: 34, ativo: true },
    { id: `${parceiroId}-tam-m`, parceiro_id: parceiroId, nome: 'Média', fatias: 6, max_sabores: 2, preco_base: 46, ativo: true },
    { id: `${parceiroId}-tam-g`, parceiro_id: parceiroId, nome: 'Grande', fatias: 8, max_sabores: 2, preco_base: 56, ativo: true },
    { id: `${parceiroId}-tam-gg`, parceiro_id: parceiroId, nome: 'Família', fatias: 12, max_sabores: 3, preco_base: 72, ativo: true },
  ];

  const pizza_sabores: PizzaSabor[] = [
    { id: `${parceiroId}-sab-calabresa`, parceiro_id: parceiroId, nome: 'Calabresa', descricao: 'Molho, mussarela, calabresa fatiada e cebola.', categoria: 'Tradicionais', preco_adicional: 0, ativo: true },
    { id: `${parceiroId}-sab-marguerita`, parceiro_id: parceiroId, nome: 'Marguerita', descricao: 'Mussarela, tomate em rodelas e manjericão fresco.', categoria: 'Tradicionais', preco_adicional: 0, ativo: true },
    { id: `${parceiroId}-sab-frango`, parceiro_id: parceiroId, nome: 'Frango c/ Catupiry', descricao: 'Frango desfiado temperado e Catupiry original.', categoria: 'Especiais', preco_adicional: 4, ativo: true },
    { id: `${parceiroId}-sab-quatroq`, parceiro_id: parceiroId, nome: 'Quatro Queijos', descricao: 'Mussarela, provolone, parmesão e gorgonzola.', categoria: 'Especiais', preco_adicional: 6, ativo: true },
    { id: `${parceiroId}-sab-portuguesa`, parceiro_id: parceiroId, nome: 'Portuguesa', descricao: 'Presunto, ovo, cebola, ervilha e azeitonas.', categoria: 'Tradicionais', preco_adicional: 3, ativo: true },
    { id: `${parceiroId}-sab-lombo`, parceiro_id: parceiroId, nome: 'Lombo Canadense', descricao: 'Lombo defumado, requeijão cremoso e orégano.', categoria: 'Especiais', preco_adicional: 6, ativo: true },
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

    return {
      config: { ...def.config, ...(parsed.config || {}), parceiro_id: parceiroId },
      categorias:
        Array.isArray(parsed.categorias) && parsed.categorias.length > 0
          ? parsed.categorias
          : def.categorias,
      produtos: Array.isArray(parsed.produtos) ? parsed.produtos : def.produtos,
      combos: Array.isArray(parsed.combos) ? parsed.combos : def.combos,
      pizza_tamanhos:
        Array.isArray(parsed.pizza_tamanhos) && parsed.pizza_tamanhos.length > 0
          ? parsed.pizza_tamanhos
          : def.pizza_tamanhos,
      pizza_sabores:
        Array.isArray(parsed.pizza_sabores) && parsed.pizza_sabores.length > 0
          ? parsed.pizza_sabores
          : def.pizza_sabores,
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

export function savePizzaTamanho(
  parceiroId: string,
  item: Omit<PizzaTamanho, 'id' | 'parceiro_id'> & { id?: string }
): PizzaTamanho {
  const ws = readPartnerWorkspace(parceiroId);
  const saved: PizzaTamanho = {
    id: item.id || makeId(`${parceiroId}-tam`),
    parceiro_id: parceiroId,
    nome: item.nome.trim(),
    fatias: Math.max(1, Math.round(Number(item.fatias) || 4)),
    max_sabores: Math.max(1, Math.min(4, Math.round(Number(item.max_sabores) || 1))),
    preco_base: Math.max(0, Number(item.preco_base) || 0),
    ativo: item.ativo,
  };
  const exists = ws.pizza_tamanhos.some((t) => t.id === saved.id);
  writePartnerWorkspace(parceiroId, {
    ...ws,
    pizza_tamanhos: exists
      ? ws.pizza_tamanhos.map((t) => (t.id === saved.id ? saved : t))
      : [...ws.pizza_tamanhos, saved],
  });
  return saved;
}

export function savePizzaSabor(
  parceiroId: string,
  item: Omit<PizzaSabor, 'id' | 'parceiro_id'> & { id?: string }
): PizzaSabor {
  const ws = readPartnerWorkspace(parceiroId);
  const saved: PizzaSabor = {
    id: item.id || makeId(`${parceiroId}-sab`),
    parceiro_id: parceiroId,
    nome: item.nome.trim(),
    descricao: item.descricao.trim(),
    categoria: item.categoria.trim() || 'Tradicionais',
    preco_adicional: Math.max(0, Number(item.preco_adicional) || 0),
    ativo: item.ativo,
  };
  const exists = ws.pizza_sabores.some((s) => s.id === saved.id);
  writePartnerWorkspace(parceiroId, {
    ...ws,
    pizza_sabores: exists
      ? ws.pizza_sabores.map((s) => (s.id === saved.id ? saved : s))
      : [...ws.pizza_sabores, saved],
  });
  return saved;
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
  writePartnerWorkspace(parceiroId, {
    ...ws,
    pizza_bordas: exists
      ? ws.pizza_bordas.map((b) => (b.id === saved.id ? saved : b))
      : [...ws.pizza_bordas, saved],
  });
  return saved;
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
