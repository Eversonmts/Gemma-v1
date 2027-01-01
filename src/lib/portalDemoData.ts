import type { EmpresaAtiva, Produto } from '../types/gema';
import type { TrackedOrder } from './storefrontTracking';

export const PORTAL_CITIES = [
  'Pinhais',
  'Curitiba',
  'Colombo',
  'São José dos Pinhais',
  'Piraquara',
  'Quatro Barras',
  'Campina Grande do Sul',
] as const;

export type PortalCity = (typeof PORTAL_CITIES)[number];

export const PORTAL_CATEGORIES = [
  'Aviários & Kits',
  'Pizzarias',
  'Gás & Bebidas',
  'Mercado',
] as const;

export type PortalCategory = (typeof PORTAL_CATEGORIES)[number];

export type OrderChannel = 'portal' | 'loja_virtual' | 'pdv';

export interface DemoStoreProduct {
  id: string;
  empresa_id: string;
  nome: string;
  variacao: string;
  categoria: string;
  descricao: string;
  preco_venda: number;
  estoque_atual: number;
  imagem_url?: string | null;
  tipo_produto: 'simples' | 'kit';
}

export interface DemoPartnerStore {
  id: string;
  slug: string;
  nome: string;
  descricao: string;
  categoria: PortalCategory;
  cidades_atendidas: string[];
  taxa_entrega_padrao: number;
  prazo_estimado: string;
  cor_primaria: string;
  cor_secundaria: string;
  whatsapp: string;
  ativo_no_portal: boolean;
  isDemo: true;
  email_demo: string;
  senha_demo: string;
  produtos: DemoStoreProduct[];
}

export interface DemoCustomer {
  id: string;
  nome: string;
  email: string;
  senha: string;
  telefone: string;
  telefone_normalizado: string;
  endereco: string;
  numero: string;
  bairro: string;
  cidade: string;
  estado: string;
  endereco_resumo: string;
  isDemo: true;
}

export interface DemoOrderItem {
  produto_id: string;
  nome: string;
  quantidade: number;
  preco_unitario: number;
  subtotal: number;
}

export interface DemoOrder {
  id: string;
  codigo_curto: string;
  empresa_id: string;
  empresa_slug: string;
  empresa_nome: string;
  cliente_id: string;
  cliente_nome: string;
  cliente_telefone: string;
  endereco_logradouro: string;
  endereco_numero: string;
  endereco_bairro: string;
  endereco_cidade: string;
  endereco_estado: string;
  endereco_resumo: string;
  forma_pagamento: 'pix' | 'dinheiro' | 'cartao';
  status: 'em_analise' | 'pendente' | 'em_rota' | 'entregue' | 'cancelado';
  canal: OrderChannel;
  previsao_entrega_texto: string | null;
  itens: DemoOrderItem[];
  subtotal_produtos: number;
  taxa_entrega: number;
  valor_total: number;
  observacoes: string | null;
  created_at: string;
  updated_at: string;
  isDemo: true;
}

export interface PortalCompanyOverride {
  ativo_no_portal: boolean;
  categoria: string;
  cidades_atendidas: string[];
  updated_at: string;
}

export interface PortalDemoState {
  overrides: Record<string, PortalCompanyOverride>;
  orders: DemoOrder[];
}

export interface DemoPartnerSession {
  empresaId: string;
  slug: string;
  nome: string;
  email: string;
  loggedInAt: string;
}

export interface DemoCustomerSession {
  clienteId: string;
  nome: string;
  email: string;
  telefone: string;
  loggedInAt: string;
}

const PORTAL_STATE_KEY = 'lojaky_portal_demo_state_v1';
const PORTAL_CITY_KEY = 'lojaky_portal_city_v1';
const DEMO_PARTNER_SESSION_KEY = 'lojaky_demo_partner_session_v1';
const DEMO_CUSTOMER_SESSION_KEY = 'lojaky_demo_customer_session_v1';
const PORTAL_STATE_EVENT = 'lojaky-portal-state-changed';

export const DEMO_PARTNER_STORES: DemoPartnerStore[] = [
  {
    id: 'demo-pizzaria-love',
    slug: 'pizzaria-love',
    nome: 'Pizzaria Love',
    descricao: 'Pizzas artesanais assadas em forno à lenha.',
    categoria: 'Pizzarias',
    cidades_atendidas: ['Pinhais', 'Colombo'],
    taxa_entrega_padrao: 8.0,
    prazo_estimado: '40–55 min',
    cor_primaria: '#C2410C',
    cor_secundaria: '#7C2D12',
    whatsapp: '41998881100',
    ativo_no_portal: true,
    isDemo: true,
    email_demo: 'parceiro.love@lojaky.demo',
    senha_demo: 'Love@2027',
    produtos: [
      {
        id: 'demo-prod-love-calabresa',
        empresa_id: 'demo-pizzaria-love',
        nome: 'Pizza Calabresa G',
        variacao: '8 fatias',
        categoria: 'Pizzas',
        descricao: 'Molho artesanal, mussarela, calabresa fatiada e cebola roxa.',
        preco_venda: 55.0,
        estoque_atual: 30,
        tipo_produto: 'simples',
      },
      {
        id: 'demo-prod-love-frango',
        empresa_id: 'demo-pizzaria-love',
        nome: 'Pizza Frango com Catupiry G',
        variacao: '8 fatias',
        categoria: 'Pizzas',
        descricao: 'Frango desfiado temperado, Catupiry original e orégano fresco.',
        preco_venda: 60.0,
        estoque_atual: 25,
        tipo_produto: 'simples',
      },
      {
        id: 'demo-prod-love-combo',
        empresa_id: 'demo-pizzaria-love',
        nome: 'Combo Família 2 Pizzas + Refri',
        variacao: '2 Grandes + 2L',
        categoria: 'Combos',
        descricao: 'Duas pizzas grandes à escolha + refrigerante 2L bem gelado.',
        preco_venda: 109.0,
        estoque_atual: 20,
        tipo_produto: 'kit',
      },
    ],
  },
  {
    id: 'demo-gas-express',
    slug: 'gas-express',
    nome: 'Gás & Água Express',
    descricao: 'Entrega rápida de gás de cozinha e água mineral.',
    categoria: 'Gás & Bebidas',
    cidades_atendidas: ['Pinhais', 'Curitiba'],
    taxa_entrega_padrao: 5.0,
    prazo_estimado: '25–40 min',
    cor_primaria: '#0369A1',
    cor_secundaria: '#0C4A6E',
    whatsapp: '41997772200',
    ativo_no_portal: true,
    isDemo: true,
    email_demo: 'parceiro.gas@lojaky.demo',
    senha_demo: 'Gas@2027',
    produtos: [
      {
        id: 'demo-prod-gas-p13',
        empresa_id: 'demo-gas-express',
        nome: 'Botijão P13',
        variacao: '13kg',
        categoria: 'Gás',
        descricao: 'Botijão lacrado de fábrica com instalação segura na entrega.',
        preco_venda: 105.0,
        estoque_atual: 40,
        tipo_produto: 'simples',
      },
      {
        id: 'demo-prod-gas-agua',
        empresa_id: 'demo-gas-express',
        nome: 'Galão Água 20L',
        variacao: '20 litros',
        categoria: 'Água',
        descricao: 'Água mineral natural com lacre de higiene e validade estendida.',
        preco_venda: 14.0,
        estoque_atual: 60,
        tipo_produto: 'simples',
      },
      {
        id: 'demo-prod-gas-combo',
        empresa_id: 'demo-gas-express',
        nome: 'Combo P13 + Água 20L',
        variacao: 'Kit econômico',
        categoria: 'Combos',
        descricao: 'Botijão de gás P13 + galão de água mineral 20L com desconto.',
        preco_venda: 115.0,
        estoque_atual: 25,
        tipo_produto: 'kit',
      },
    ],
  },
];

export const DEMO_CUSTOMERS: DemoCustomer[] = [
  {
    id: 'demo-cli-lucas',
    nome: 'Lucas Oliveira',
    email: 'lucas.cliente@lojaky.demo',
    senha: 'Cliente@2027',
    telefone: '(41) 99111-2233',
    telefone_normalizado: '41991112233',
    endereco: 'Rua Jacarezinho',
    numero: '150',
    bairro: 'Alto Tarumã',
    cidade: 'Pinhais',
    estado: 'PR',
    endereco_resumo: 'Rua Jacarezinho, 150 · Alto Tarumã, Pinhais',
    isDemo: true,
  },
  {
    id: 'demo-cli-mariana',
    nome: 'Mariana Costa',
    email: 'mariana.cliente@lojaky.demo',
    senha: 'Cliente@2027',
    telefone: '(41) 99444-5566',
    telefone_normalizado: '41994445566',
    endereco: 'Av. Prefeito Erasto Gaertner',
    numero: '820',
    bairro: 'Cajuru',
    cidade: 'Curitiba',
    estado: 'PR',
    endereco_resumo: 'Av. Prefeito Erasto Gaertner, 820 · Cajuru, Curitiba',
    isDemo: true,
  },
];

function buildInitialDemoOrders(): DemoOrder[] {
  const now = Date.now();
  const minAgo = (m: number) => new Date(now - m * 60_000).toISOString();
  const hoursAgo = (h: number) => new Date(now - h * 3_600_000).toISOString();

  return [
    {
      id: 'demo-ord-lucas-love',
      codigo_curto: 'LOV1042',
      empresa_id: 'demo-pizzaria-love',
      empresa_slug: 'pizzaria-love',
      empresa_nome: 'Pizzaria Love',
      cliente_id: 'demo-cli-lucas',
      cliente_nome: 'Lucas Oliveira',
      cliente_telefone: '41991112233',
      endereco_logradouro: 'Rua Jacarezinho',
      endereco_numero: '150',
      endereco_bairro: 'Alto Tarumã',
      endereco_cidade: 'Pinhais',
      endereco_estado: 'PR',
      endereco_resumo: 'Rua Jacarezinho, 150 · Alto Tarumã, Pinhais',
      forma_pagamento: 'pix',
      status: 'em_analise',
      canal: 'portal',
      previsao_entrega_texto: null,
      itens: [
        {
          produto_id: 'demo-prod-love-combo',
          nome: 'Combo Família 2 Pizzas + Refri',
          quantidade: 1,
          preco_unitario: 109.0,
          subtotal: 109.0,
        },
      ],
      subtotal_produtos: 109.0,
      taxa_entrega: 8.0,
      valor_total: 117.0,
      observacoes: 'Sem cebola em metade da calabresa.',
      created_at: minAgo(12),
      updated_at: minAgo(12),
      isDemo: true,
    },
    {
      id: 'demo-ord-lucas-gas',
      codigo_curto: 'GAS2087',
      empresa_id: 'demo-gas-express',
      empresa_slug: 'gas-express',
      empresa_nome: 'Gás & Água Express',
      cliente_id: 'demo-cli-lucas',
      cliente_nome: 'Lucas Oliveira',
      cliente_telefone: '41991112233',
      endereco_logradouro: 'Rua Jacarezinho',
      endereco_numero: '150',
      endereco_bairro: 'Alto Tarumã',
      endereco_cidade: 'Pinhais',
      endereco_estado: 'PR',
      endereco_resumo: 'Rua Jacarezinho, 150 · Alto Tarumã, Pinhais',
      forma_pagamento: 'cartao',
      status: 'em_rota',
      canal: 'portal',
      previsao_entrega_texto: 'Chegada estimada em 15 min',
      itens: [
        {
          produto_id: 'demo-prod-gas-combo',
          nome: 'Combo P13 + Água 20L',
          quantidade: 1,
          preco_unitario: 115.0,
          subtotal: 115.0,
        },
      ],
      subtotal_produtos: 115.0,
      taxa_entrega: 5.0,
      valor_total: 120.0,
      observacoes: 'Interfone 01.',
      created_at: minAgo(35),
      updated_at: minAgo(8),
      isDemo: true,
    },
    {
      id: 'demo-ord-mariana-pendente',
      codigo_curto: 'GAS2091',
      empresa_id: 'demo-gas-express',
      empresa_slug: 'gas-express',
      empresa_nome: 'Gás & Água Express',
      cliente_id: 'demo-cli-mariana',
      cliente_nome: 'Mariana Costa',
      cliente_telefone: '41994445566',
      endereco_logradouro: 'Av. Prefeito Erasto Gaertner',
      endereco_numero: '820',
      endereco_bairro: 'Cajuru',
      endereco_cidade: 'Curitiba',
      endereco_estado: 'PR',
      endereco_resumo: 'Av. Prefeito Erasto Gaertner, 820 · Cajuru, Curitiba',
      forma_pagamento: 'dinheiro',
      status: 'pendente',
      canal: 'portal',
      previsao_entrega_texto: 'Hoje até 20h',
      itens: [
        {
          produto_id: 'demo-prod-gas-p13',
          nome: 'Botijão P13',
          quantidade: 1,
          preco_unitario: 105.0,
          subtotal: 105.0,
        },
      ],
      subtotal_produtos: 105.0,
      taxa_entrega: 5.0,
      valor_total: 110.0,
      observacoes: 'Levar troco para R$ 150,00.',
      created_at: hoursAgo(2),
      updated_at: hoursAgo(1),
      isDemo: true,
    },
    {
      id: 'demo-ord-mariana-entregue',
      codigo_curto: 'GAS1998',
      empresa_id: 'demo-gas-express',
      empresa_slug: 'gas-express',
      empresa_nome: 'Gás & Água Express',
      cliente_id: 'demo-cli-mariana',
      cliente_nome: 'Mariana Costa',
      cliente_telefone: '41994445566',
      endereco_logradouro: 'Av. Prefeito Erasto Gaertner',
      endereco_numero: '820',
      endereco_bairro: 'Cajuru',
      endereco_cidade: 'Curitiba',
      endereco_estado: 'PR',
      endereco_resumo: 'Av. Prefeito Erasto Gaertner, 820 · Cajuru, Curitiba',
      forma_pagamento: 'pix',
      status: 'entregue',
      canal: 'loja_virtual',
      previsao_entrega_texto: 'Entregue',
      itens: [
        {
          produto_id: 'demo-prod-gas-agua',
          nome: 'Galão Água 20L',
          quantidade: 2,
          preco_unitario: 14.0,
          subtotal: 28.0,
        },
      ],
      subtotal_produtos: 28.0,
      taxa_entrega: 5.0,
      valor_total: 33.0,
      observacoes: null,
      created_at: hoursAgo(28),
      updated_at: hoursAgo(26),
      isDemo: true,
    },
  ];
}

function defaultState(): PortalDemoState {
  const overrides: Record<string, PortalCompanyOverride> = {};
  const nowIso = new Date().toISOString();
  for (const store of DEMO_PARTNER_STORES) {
    overrides[store.slug] = {
      ativo_no_portal: true,
      categoria: store.categoria,
      cidades_atendidas: [...store.cidades_atendidas],
      updated_at: nowIso,
    };
  }
  return {
    overrides,
    orders: buildInitialDemoOrders(),
  };
}

function emitPortalStateChanged() {
  if (typeof window === 'undefined') return;
  try {
    window.dispatchEvent(new CustomEvent(PORTAL_STATE_EVENT));
  } catch {
    // ignore
  }
}

export function subscribePortalDemoState(listener: () => void): () => void {
  if (typeof window === 'undefined') return () => {};
  const onStorage = (e: StorageEvent) => {
    if (
      e.key === PORTAL_STATE_KEY ||
      e.key === DEMO_PARTNER_SESSION_KEY ||
      e.key === DEMO_CUSTOMER_SESSION_KEY ||
      e.key === PORTAL_CITY_KEY
    ) {
      listener();
    }
  };
  window.addEventListener(PORTAL_STATE_EVENT, listener);
  window.addEventListener('storage', onStorage);
  return () => {
    window.removeEventListener(PORTAL_STATE_EVENT, listener);
    window.removeEventListener('storage', onStorage);
  };
}

export function readPortalDemoState(): PortalDemoState {
  if (typeof window === 'undefined') return defaultState();
  try {
    const raw = window.localStorage.getItem(PORTAL_STATE_KEY);
    if (!raw) {
      const init = defaultState();
      window.localStorage.setItem(PORTAL_STATE_KEY, JSON.stringify(init));
      return init;
    }
    const parsed = JSON.parse(raw) as Partial<PortalDemoState>;
    const base = defaultState();
    return {
      overrides: {
        ...base.overrides,
        ...(parsed?.overrides || {}),
      },
      orders:
        Array.isArray(parsed?.orders) && parsed.orders.length > 0
          ? parsed.orders
          : base.orders,
    };
  } catch {
    return defaultState();
  }
}

function writePortalDemoState(next: PortalDemoState): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(PORTAL_STATE_KEY, JSON.stringify(next));
  } catch {
    // ignore quota errors
  }
  emitPortalStateChanged();
}

export function getPortalOverrideForCompany(
  slug: string,
  fallback?: Partial<PortalCompanyOverride>
): PortalCompanyOverride {
  const clean = String(slug || '').trim().toLowerCase();
  const state = readPortalDemoState();
  const existing = state.overrides[clean];
  if (existing) return existing;

  const isCaipira = clean.includes('caipira');
  return {
    ativo_no_portal: fallback?.ativo_no_portal ?? isCaipira,
    categoria: fallback?.categoria || (isCaipira ? 'Aviários & Kits' : 'Mercado'),
    cidades_atendidas:
      fallback?.cidades_atendidas && fallback.cidades_atendidas.length > 0
        ? fallback.cidades_atendidas
        : ['Pinhais', 'Curitiba', 'Colombo', 'São José dos Pinhais'],
    updated_at: new Date().toISOString(),
  };
}

export function savePortalOverrideForCompany(
  slug: string,
  patch: Partial<PortalCompanyOverride>
): PortalCompanyOverride {
  const clean = String(slug || '').trim().toLowerCase();
  const state = readPortalDemoState();
  const current = getPortalOverrideForCompany(clean);
  const next: PortalCompanyOverride = {
    ativo_no_portal:
      patch.ativo_no_portal !== undefined
        ? Boolean(patch.ativo_no_portal)
        : current.ativo_no_portal,
    categoria:
      patch.categoria !== undefined ? String(patch.categoria).trim() : current.categoria,
    cidades_atendidas:
      patch.cidades_atendidas !== undefined
        ? Array.from(new Set(patch.cidades_atendidas.map((c) => c.trim()).filter(Boolean)))
        : current.cidades_atendidas,
    updated_at: new Date().toISOString(),
  };
  writePortalDemoState({
    ...state,
    overrides: {
      ...state.overrides,
      [clean]: next,
    },
  });
  return next;
}

export function getSelectedPortalCity(): string {
  if (typeof window === 'undefined') return 'Pinhais';
  try {
    const params = new URLSearchParams(window.location.search || '');
    const fromUrl = String(params.get('cidade') || '').trim();
    if (fromUrl && PORTAL_CITIES.some((c) => c.toLowerCase() === fromUrl.toLowerCase())) {
      const matched = PORTAL_CITIES.find((c) => c.toLowerCase() === fromUrl.toLowerCase())!;
      window.localStorage.setItem(PORTAL_CITY_KEY, matched);
      return matched;
    }
    const saved = String(window.localStorage.getItem(PORTAL_CITY_KEY) || '').trim();
    if (saved && PORTAL_CITIES.some((c) => c.toLowerCase() === saved.toLowerCase())) {
      return PORTAL_CITIES.find((c) => c.toLowerCase() === saved.toLowerCase())!;
    }
  } catch {
    // ignore
  }
  return 'Pinhais';
}

export function saveSelectedPortalCity(city: string): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(PORTAL_CITY_KEY, city);
    const url = new URL(window.location.href);
    url.searchParams.set('cidade', city);
    window.history.replaceState({}, '', `${url.pathname}${url.search}${url.hash}`);
  } catch {
    // ignore
  }
  emitPortalStateChanged();
}

export function getDemoPartnerStoreBySlug(slug?: string | null): DemoPartnerStore | null {
  const clean = String(slug || '').trim().toLowerCase();
  if (!clean) return null;
  const base = DEMO_PARTNER_STORES.find((s) => s.slug === clean);
  if (!base) return null;
  const ov = getPortalOverrideForCompany(clean, {
    ativo_no_portal: base.ativo_no_portal,
    categoria: base.categoria,
    cidades_atendidas: base.cidades_atendidas,
  });
  return {
    ...base,
    ativo_no_portal: ov.ativo_no_portal,
    categoria: (ov.categoria as PortalCategory) || base.categoria,
    cidades_atendidas: ov.cidades_atendidas,
  };
}

export function getDemoPartnerStoreById(id?: string | null): DemoPartnerStore | null {
  const clean = String(id || '').trim();
  const base = DEMO_PARTNER_STORES.find((s) => s.id === clean);
  return base ? getDemoPartnerStoreBySlug(base.slug) : null;
}

export function demoStoreToEmpresaAtiva(store: DemoPartnerStore): EmpresaAtiva {
  return {
    id: store.id,
    nome: store.nome,
    slug: store.slug,
    logo_url: null,
    favicon_url: null,
    cor_primaria: store.cor_primaria,
    cor_secundaria: store.cor_secundaria,
    seo_titulo: `${store.nome} — Loja Online`,
    seo_descricao: store.descricao,
    whatsapp_oficial: store.whatsapp,
    chave_pix: `${store.slug}@lojaky.demo`,
    modulos_ativos: {
      pedidos: true,
      entregas: true,
      clientes: true,
      produtos: true,
      grade_variacoes: false,
      etiquetas: true,
      pdv: true,
      financeiro: true,
      fiado_revenda: false,
      crediario: false,
      comissoes: false,
      crm_remarketing: false,
      loja_virtual: true,
    },
    status_assinatura: 'ativa',
    loja_descricao: store.descricao,
    loja_modalidade: 'regional',
    ativo_no_portal: store.ativo_no_portal,
    portal_categoria: store.categoria,
    cidades_atendidas: store.cidades_atendidas,
  };
}

export function demoProductsToProdutos(store: DemoPartnerStore): Produto[] {
  return store.produtos.map((p) => ({
    id: p.id,
    nome: p.nome,
    variacao: p.variacao,
    categoria: p.categoria,
    descricao: p.descricao,
    tipo_produto: p.tipo_produto,
    produto_raiz_id: null,
    quantidade_por_kit: p.tipo_produto === 'kit' ? 2 : 1,
    preco_custo: 0,
    preco_venda: p.preco_venda,
    estoque_atual: p.estoque_atual,
    ativo: true,
    exibir_loja_virtual: true,
    tipo_venda: 'varejo',
    imagem_url: p.imagem_url ?? null,
    empresa_id: store.id,
    created_at: new Date().toISOString(),
  })) as unknown as Produto[];
}

export function getDemoOrders(filter?: {
  empresaId?: string | null;
  clienteId?: string | null;
  telefone?: string | null;
}): DemoOrder[] {
  const state = readPortalDemoState();
  const normPhone = String(filter?.telefone || '').replace(/\D/g, '');
  return state.orders
    .filter((ord) => {
      if (filter?.empresaId && ord.empresa_id !== filter.empresaId) return false;
      if (filter?.clienteId && ord.cliente_id !== filter.clienteId) {
        if (!normPhone || ord.cliente_telefone.replace(/\D/g, '') !== normPhone) return false;
      } else if (normPhone && !filter?.clienteId) {
        if (ord.cliente_telefone.replace(/\D/g, '') !== normPhone) return false;
      }
      return true;
    })
    .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
}

export function createDemoOrder(input: {
  empresaId: string;
  empresaSlug: string;
  empresaNome: string;
  clienteId?: string | null;
  clienteNome: string;
  clienteTelefone: string;
  endereco: string;
  numero: string;
  bairro: string;
  cidade: string;
  estado: string;
  formaPagamento: 'pix' | 'dinheiro' | 'cartao';
  canal: OrderChannel;
  itens: DemoOrderItem[];
  taxaEntrega: number;
  observacoes?: string | null;
}): DemoOrder {
  const state = readPortalDemoState();
  const nowIso = new Date().toISOString();
  const subtotal = Number(
    input.itens.reduce((sum, it) => sum + it.subtotal, 0).toFixed(2)
  );
  const taxa = Math.max(0, Number(input.taxaEntrega) || 0);
  const total = Number((subtotal + taxa).toFixed(2));
  const cleanPhone = input.clienteTelefone.replace(/\D/g, '');
  const prefix = input.empresaSlug.slice(0, 3).toUpperCase().replace(/[^A-Z]/g, 'L');
  const codeNum = Math.floor(1000 + Math.random() * 9000);
  const newId = `demo-ord-${Date.now()}-${Math.floor(Math.random() * 999)}`;

  const order: DemoOrder = {
    id: newId,
    codigo_curto: `${prefix}${codeNum}`,
    empresa_id: input.empresaId,
    empresa_slug: input.empresaSlug,
    empresa_nome: input.empresaNome,
    cliente_id:
      input.clienteId ||
      DEMO_CUSTOMERS.find((c) => c.telefone_normalizado === cleanPhone)?.id ||
      `demo-cli-${cleanPhone || 'guest'}`,
    cliente_nome: input.clienteNome.trim(),
    cliente_telefone: cleanPhone,
    endereco_logradouro: input.endereco.trim(),
    endereco_numero: input.numero.trim(),
    endereco_bairro: input.bairro.trim(),
    endereco_cidade: input.cidade.trim(),
    endereco_estado: (input.estado || 'PR').trim().toUpperCase().slice(0, 2),
    endereco_resumo: `${input.endereco.trim()}${input.numero.trim() ? `, ${input.numero.trim()}` : ''} · ${input.bairro.trim()}, ${input.cidade.trim()}`,
    forma_pagamento: input.formaPagamento,
    // REGRA INEGOCIÁVEL: todo pedido online nasce EXPLICITAMENTE como em_analise
    status: 'em_analise',
    canal: input.canal,
    previsao_entrega_texto: null,
    itens: input.itens,
    subtotal_produtos: subtotal,
    taxa_entrega: taxa,
    valor_total: total,
    observacoes: input.observacoes?.trim() || null,
    created_at: nowIso,
    updated_at: nowIso,
    isDemo: true,
  };

  writePortalDemoState({
    ...state,
    orders: [order, ...state.orders],
  });
  return order;
}

export function updateDemoOrderStatus(
  orderId: string,
  nextStatus: DemoOrder['status'],
  previsaoTexto?: string | null
): DemoOrder | null {
  const state = readPortalDemoState();
  let updated: DemoOrder | null = null;
  const nowIso = new Date().toISOString();
  const nextOrders = state.orders.map((ord) => {
    if (ord.id !== orderId) return ord;
    updated = {
      ...ord,
      status: nextStatus,
      previsao_entrega_texto:
        previsaoTexto !== undefined
          ? previsaoTexto
          : nextStatus === 'pendente'
            ? ord.previsao_entrega_texto || 'Previsão: hoje até 20h'
            : nextStatus === 'em_rota'
              ? 'Saiu para entrega'
              : nextStatus === 'entregue'
                ? 'Entregue'
                : ord.previsao_entrega_texto,
      updated_at: nowIso,
    };
    return updated;
  });
  if (updated) {
    writePortalDemoState({ ...state, orders: nextOrders });
  }
  return updated;
}

export function demoOrderToTrackedOrder(order: DemoOrder): TrackedOrder {
  return {
    id: order.id,
    pedido_id: order.id,
    codigo_curto: order.codigo_curto,
    cliente_nome: order.cliente_nome,
    cliente_telefone: order.cliente_telefone,
    status: order.status,
    criado_em: order.created_at,
    created_at: order.created_at,
    data_entrega: null,
    data_entrega_prevista: null,
    agendamento: null,
    taxa_entrega: order.taxa_entrega,
    valor_produtos: order.subtotal_produtos,
    subtotal_produtos: order.subtotal_produtos,
    valor_total: order.valor_total,
    itens_resumo: order.itens.map((it) => `${it.quantidade}x ${it.nome}`).join(', '),
    quantidade_total: order.itens.reduce((s, it) => s + it.quantidade, 0),
    itens: order.itens.map((it) => ({
      nome: it.nome,
      quantidade: it.quantidade,
      preco_unitario: it.preco_unitario,
      subtotal: it.subtotal,
    })),
    em_rota: order.status === 'em_rota',
    lat: null,
    lng: null,
    precisao_m: null,
    posicao_atualizada_em: null,
    servidor_agora: new Date().toISOString(),
    idade_segundos: null,
    endereco_resumo: order.endereco_resumo,
    logradouro: order.endereco_logradouro,
    numero: order.endereco_numero,
    bairro: order.endereco_bairro,
    cidade: order.endereco_cidade,
    uf: order.endereco_estado,
    observacao_cliente: order.observacoes,
    empresa_id: order.empresa_id,
    forma_pagamento: order.forma_pagamento,
  };
}

export function authenticateDemoAccount(
  emailRaw: string,
  passwordRaw: string
):
  | { kind: 'partner'; store: DemoPartnerStore }
  | { kind: 'customer'; customer: DemoCustomer }
  | null {
  const email = emailRaw.trim().toLowerCase();
  const password = passwordRaw.trim();
  const partner = DEMO_PARTNER_STORES.find(
    (s) => s.email_demo.toLowerCase() === email && s.senha_demo === password
  );
  if (partner) return { kind: 'partner', store: partner };

  const customer = DEMO_CUSTOMERS.find(
    (c) => c.email.toLowerCase() === email && c.senha === password
  );
  if (customer) return { kind: 'customer', customer };

  return null;
}

export function getDemoPartnerSession(): DemoPartnerSession | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(DEMO_PARTNER_SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as DemoPartnerSession;
    if (!parsed?.empresaId || !parsed?.slug) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function startDemoPartnerSession(store: DemoPartnerStore): DemoPartnerSession {
  const session: DemoPartnerSession = {
    empresaId: store.id,
    slug: store.slug,
    nome: store.nome,
    email: store.email_demo,
    loggedInAt: new Date().toISOString(),
  };
  if (typeof window !== 'undefined') {
    window.localStorage.setItem(DEMO_PARTNER_SESSION_KEY, JSON.stringify(session));
  }
  emitPortalStateChanged();
  return session;
}

export function clearDemoPartnerSession(): void {
  if (typeof window === 'undefined') return;
  window.localStorage.removeItem(DEMO_PARTNER_SESSION_KEY);
  emitPortalStateChanged();
}

export function getDemoCustomerSession(): DemoCustomerSession | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(DEMO_CUSTOMER_SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as DemoCustomerSession;
    if (!parsed?.clienteId) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function startDemoCustomerSession(customer: DemoCustomer): DemoCustomerSession {
  const session: DemoCustomerSession = {
    clienteId: customer.id,
    nome: customer.nome,
    email: customer.email,
    telefone: customer.telefone_normalizado,
    loggedInAt: new Date().toISOString(),
  };
  if (typeof window !== 'undefined') {
    window.localStorage.setItem(DEMO_CUSTOMER_SESSION_KEY, JSON.stringify(session));
  }
  emitPortalStateChanged();
  return session;
}

export function clearDemoCustomerSession(): void {
  if (typeof window === 'undefined') return;
  window.localStorage.removeItem(DEMO_CUSTOMER_SESSION_KEY);
  emitPortalStateChanged();
}

export function getDemoCustomerById(id?: string | null): DemoCustomer | null {
  if (!id) return null;
  return DEMO_CUSTOMERS.find((c) => c.id === id) || null;
}

export function countTodayPortalOrders(): number {
  const today = new Date().toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' });
  return readPortalDemoState().orders.filter((o) => {
    if (o.canal !== 'portal') return false;
    const d = new Date(o.created_at).toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' });
    return d === today;
  }).length;
}
