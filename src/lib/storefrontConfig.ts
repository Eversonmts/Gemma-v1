import type {
  EmpresaAtiva,
  LojaAparenciaConfig,
  LojaCheckoutConfig,
  LojaFreteConfig,
  LojaModalidade,
} from '../types/gema';
import { SAAS_BASE_DOMAIN } from './empresaTenant';

export const DEFAULT_STORE_PRIMARY = '#1F513F';
export const DEFAULT_STORE_SECONDARY = '#16232B';

export const DEFAULT_LOJA_CHECKOUT_CONFIG: Required<
  Pick<
    LojaCheckoutConfig,
    | 'provedor'
    | 'ambiente'
    | 'integracao_status'
    | 'exigir_cep'
    | 'exigir_cpf_cnpj'
    | 'permitir_pagamento_na_entrega'
    | 'observacao_pagamento'
  >
> & {
  metodos: Required<NonNullable<LojaCheckoutConfig['metodos']>>;
} = {
  provedor: 'nenhum',
  ambiente: 'sandbox',
  integracao_status: 'pendente',
  metodos: {
    pix: true,
    cartao_credito: true,
    cartao_debito: false,
    boleto: false,
    dinheiro_entrega: true,
  },
  exigir_cep: false,
  exigir_cpf_cnpj: false,
  permitir_pagamento_na_entrega: true,
  observacao_pagamento: '',
};

export const DEFAULT_LOJA_FRETE_CONFIG: Required<
  Pick<
    LojaFreteConfig,
    | 'integracao_status'
    | 'cep_origem'
    | 'prazo_preparo_dias'
    | 'regra_prazo_regional'
    | 'permite_retirada'
    | 'aviso_frete'
  >
> & {
  frete_gratis_acima: number | null;
  transportadoras: Required<NonNullable<LojaFreteConfig['transportadoras']>>;
} = {
  integracao_status: 'pendente',
  cep_origem: '',
  prazo_preparo_dias: 1,
  frete_gratis_acima: null,
  transportadoras: {
    correios: false,
    melhor_envio: false,
    jadlog: false,
    retirada_local: false,
    motoboy_regional: true,
  },
  regra_prazo_regional:
    'Entrega combinada pela nossa equipe conforme disponibilidade na sua região.',
  permite_retirada: false,
  aviso_frete: '',
};

export const DEFAULT_LOJA_APARENCIA_CONFIG: Required<LojaAparenciaConfig> = {
  slogan: '',
  banner_url: '',
  estilo_card: 'editorial',
  mostrar_busca: true,
  mostrar_categorias: true,
  mostrar_rastreio_whatsapp: true,
  mensagem_vazio_titulo: 'Estamos preparando nosso catálogo',
  mensagem_vazio_descricao:
    'Em breve nossos produtos estarão disponíveis aqui. Enquanto isso, fale conosco pelo WhatsApp.',
  email_contato: '',
  instagram_url: '',
  endereco_exibicao: '',
  horario_atendimento: '',
};

export function normalizeHexColor(
  raw: string | null | undefined,
  fallback: string
): string {
  const value = String(raw || '').trim();
  if (/^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test(value)) {
    return value.toUpperCase();
  }
  return fallback;
}

export function isSafePublicImageUrl(
  raw: string | null | undefined,
  options?: { allowDataImage?: boolean }
): boolean {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return false;
  if (trimmed.startsWith('/')) return true;
  if (/^https?:\/\//i.test(trimmed)) return true;
  if (options?.allowDataImage !== false) {
    return /^data:image\/(png|jpe?g|webp|gif|svg\+xml|x-icon|vnd\.microsoft\.icon);base64,/i.test(
      trimmed
    );
  }
  return false;
}

export function isSafeExternalHref(raw: string | null | undefined): boolean {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return false;
  if (/^https?:\/\//i.test(trimmed)) return true;
  return false;
}

export function normalizeLojaModalidade(raw: unknown): LojaModalidade {
  const clean = String(raw || '').trim().toLowerCase();
  return clean === 'nacional' ? 'nacional' : 'regional';
}

export function normalizeLojaCheckoutConfig(
  raw: unknown
): typeof DEFAULT_LOJA_CHECKOUT_CONFIG {
  const obj = raw && typeof raw === 'object' ? (raw as LojaCheckoutConfig) : {};
  const metodosObj =
    obj.metodos && typeof obj.metodos === 'object' ? obj.metodos : {};
  return {
    provedor: String(obj.provedor || DEFAULT_LOJA_CHECKOUT_CONFIG.provedor),
    ambiente: obj.ambiente === 'producao' ? 'producao' : 'sandbox',
    integracao_status:
      obj.integracao_status === 'configurada' ? 'configurada' : 'pendente',
    metodos: {
      pix:
        typeof metodosObj.pix === 'boolean'
          ? metodosObj.pix
          : DEFAULT_LOJA_CHECKOUT_CONFIG.metodos.pix,
      cartao_credito:
        typeof metodosObj.cartao_credito === 'boolean'
          ? metodosObj.cartao_credito
          : DEFAULT_LOJA_CHECKOUT_CONFIG.metodos.cartao_credito,
      cartao_debito:
        typeof metodosObj.cartao_debito === 'boolean'
          ? metodosObj.cartao_debito
          : DEFAULT_LOJA_CHECKOUT_CONFIG.metodos.cartao_debito,
      boleto:
        typeof metodosObj.boleto === 'boolean'
          ? metodosObj.boleto
          : DEFAULT_LOJA_CHECKOUT_CONFIG.metodos.boleto,
      dinheiro_entrega:
        typeof metodosObj.dinheiro_entrega === 'boolean'
          ? metodosObj.dinheiro_entrega
          : DEFAULT_LOJA_CHECKOUT_CONFIG.metodos.dinheiro_entrega,
    },
    exigir_cep: Boolean(obj.exigir_cep),
    exigir_cpf_cnpj: Boolean(obj.exigir_cpf_cnpj),
    permitir_pagamento_na_entrega:
      typeof obj.permitir_pagamento_na_entrega === 'boolean'
        ? obj.permitir_pagamento_na_entrega
        : DEFAULT_LOJA_CHECKOUT_CONFIG.permitir_pagamento_na_entrega,
    observacao_pagamento: String(obj.observacao_pagamento || '').trim(),
  };
}

export function normalizeLojaFreteConfig(
  raw: unknown
): typeof DEFAULT_LOJA_FRETE_CONFIG {
  const obj = raw && typeof raw === 'object' ? (raw as LojaFreteConfig) : {};
  const transp =
    obj.transportadoras && typeof obj.transportadoras === 'object'
      ? obj.transportadoras
      : {};
  const freeAboveRaw = obj.frete_gratis_acima;
  const freeAbove =
    freeAboveRaw !== null &&
    freeAboveRaw !== undefined &&
    String(freeAboveRaw).trim() !== '' &&
    Number.isFinite(Number(freeAboveRaw))
      ? Math.max(0, Number(freeAboveRaw))
      : null;

  return {
    integracao_status:
      obj.integracao_status === 'configurada' ? 'configurada' : 'pendente',
    cep_origem: String(obj.cep_origem || '').replace(/\D/g, '').slice(0, 8),
    prazo_preparo_dias: Math.max(
      0,
      Math.min(60, Math.floor(Number(obj.prazo_preparo_dias ?? 1) || 0))
    ),
    frete_gratis_acima: freeAbove,
    transportadoras: {
      correios: Boolean(transp.correios),
      melhor_envio: Boolean(transp.melhor_envio),
      jadlog: Boolean(transp.jadlog),
      retirada_local: Boolean(transp.retirada_local),
      motoboy_regional:
        typeof transp.motoboy_regional === 'boolean'
          ? transp.motoboy_regional
          : true,
    },
    regra_prazo_regional:
      String(obj.regra_prazo_regional || '').trim() ||
      DEFAULT_LOJA_FRETE_CONFIG.regra_prazo_regional,
    permite_retirada: Boolean(obj.permite_retirada),
    aviso_frete: String(obj.aviso_frete || '').trim(),
  };
}

export function normalizeLojaAparenciaConfig(
  raw: unknown
): typeof DEFAULT_LOJA_APARENCIA_CONFIG {
  const obj = raw && typeof raw === 'object' ? (raw as LojaAparenciaConfig) : {};
  return {
    slogan: String(obj.slogan || '').trim(),
    banner_url: String(obj.banner_url || '').trim(),
    estilo_card: obj.estilo_card === 'compacto' ? 'compacto' : 'editorial',
    mostrar_busca:
      typeof obj.mostrar_busca === 'boolean' ? obj.mostrar_busca : true,
    mostrar_categorias:
      typeof obj.mostrar_categorias === 'boolean' ? obj.mostrar_categorias : true,
    mostrar_rastreio_whatsapp:
      typeof obj.mostrar_rastreio_whatsapp === 'boolean'
        ? obj.mostrar_rastreio_whatsapp
        : true,
    mensagem_vazio_titulo:
      String(obj.mensagem_vazio_titulo || '').trim() ||
      DEFAULT_LOJA_APARENCIA_CONFIG.mensagem_vazio_titulo,
    mensagem_vazio_descricao:
      String(obj.mensagem_vazio_descricao || '').trim() ||
      DEFAULT_LOJA_APARENCIA_CONFIG.mensagem_vazio_descricao,
    email_contato: String(obj.email_contato || '').trim(),
    instagram_url: String(obj.instagram_url || '').trim(),
    endereco_exibicao: String(obj.endereco_exibicao || '').trim(),
    horario_atendimento: String(obj.horario_atendimento || '').trim(),
  };
}

export function formatCepMask(raw: string): string {
  const digits = String(raw || '').replace(/\D/g, '').slice(0, 8);
  if (digits.length <= 5) return digits;
  return `${digits.slice(0, 5)}-${digits.slice(5)}`;
}

export function getStoreMonogram(name?: string | null): string {
  const clean = String(name || '').trim();
  if (!clean) return 'LJ';
  const parts = clean
    .split(/\s+/)
    .filter((w) => w.length > 0 && w !== '-' && w !== '•' && w !== '·');
  const letters = parts
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase() || '')
    .join('');
  return letters || 'LJ';
}

export function getCanonicalStorePath(slug?: string | null): string {
  const clean = String(slug || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-]/g, '');
  return clean ? `/lojavirtual/${clean}` : '/lojavirtual';
}

export function buildTenantStoreUrl(
  empresa: Pick<EmpresaAtiva, 'slug' | 'dominio_customizado'> | null | undefined,
  options?: { sellerSlug?: string | null; revenda?: boolean; preferOrigin?: string }
): string {
  const slug = String(empresa?.slug || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-]/g, '');
  const params = new URLSearchParams();
  if (options?.sellerSlug) params.set('v', options.sellerSlug);
  if (options?.revenda) params.set('tipo', 'revenda');
  const qs = params.toString();

  const origin =
    options?.preferOrigin ||
    (typeof window !== 'undefined' && window.location?.origin
      ? window.location.origin
      : `https://www.${SAAS_BASE_DOMAIN}`);

  const path = getCanonicalStorePath(slug);
  return `${origin}${path}${qs ? `?${qs}` : ''}`;
}

export function buildTenantSubdomainUrl(
  empresa: Pick<EmpresaAtiva, 'slug' | 'dominio_customizado'> | null | undefined,
  options?: { sellerSlug?: string | null; revenda?: boolean }
): string {
  const cleanDomain = String(empresa?.dominio_customizado || '')
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, '')
    .replace(/\/.*$/, '');
  const slug = String(empresa?.slug || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-]/g, '');
  const host = cleanDomain || (slug ? `${slug}.${SAAS_BASE_DOMAIN}` : `www.${SAAS_BASE_DOMAIN}`);

  const params = new URLSearchParams();
  if (options?.sellerSlug) params.set('v', options.sellerSlug);
  if (options?.revenda) params.set('tipo', 'revenda');
  const qs = params.toString();
  return `https://${host}/${qs ? `?${qs}` : ''}`;
}

export function getNeutralOgImageUrl(
  title: string,
  primaryColor?: string | null,
  subtitle?: string | null
): string {
  const params = new URLSearchParams();
  params.set('title', String(title || 'Loja Virtual').slice(0, 80));
  params.set('color', normalizeHexColor(primaryColor, DEFAULT_STORE_PRIMARY));
  if (subtitle) params.set('subtitle', String(subtitle).slice(0, 120));
  return `/api/og-placeholder.svg?${params.toString()}`;
}

export function isNewLojaColumnsMissingError(err: unknown): boolean {
  const msg = String((err as any)?.message || '').toLowerCase();
  const code = String((err as any)?.code || '');
  return (
    code === '42703' ||
    code === 'PGRST204' ||
    /loja_descricao|loja_modalidade|loja_checkout_config|loja_frete_config|loja_aparencia_config|loja_personalizacao_ativa|dominio_customizado/i.test(
      msg
    )
  );
}

/**
 * Dados fictícios EXCLUSIVOS para a pré-visualização demonstrativa do painel
 * administrativo. Nunca são gravados no Supabase nem exibidos ao consumidor real.
 */
export interface DemoPreviewProduct {
  id: string;
  nome: string;
  categoria: string;
  preco: number;
  descricao: string;
  tag?: string;
  palette: [string, string];
  iconKey: 'shirt' | 'headphones' | 'sparkles' | 'cup' | 'package' | 'watch';
}

export const STOREFRONT_DEMO_PREVIEW_DATA: {
  nome: string;
  slogan: string;
  descricao: string;
  primaryColor: string;
  secondaryColor: string;
  whatsappLabel: string;
  categories: string[];
  products: DemoPreviewProduct[];
} = {
  nome: 'Atelier Horizonte',
  slogan: 'Curadoria essencial para casa, estilo e rotina',
  descricao:
    'Exemplo ilustrativo de loja virtual multiempresa. Cada empresa exibe apenas sua própria marca, cores, textos e catálogo real.',
  primaryColor: '#1E4D3B',
  secondaryColor: '#18242B',
  whatsappLabel: '(00) 00000-0000',
  categories: ['Todos', 'Casa & Mesa', 'Acessórios', 'Cuidado Pessoal', 'Eletrônicos'],
  products: [
    {
      id: 'demo-1',
      nome: 'Caneca Cerâmica Fosca 320ml',
      categoria: 'Casa & Mesa',
      preco: 64.9,
      descricao: 'Acabamento acetinado, alça ergonômica e queima artesanal em tom areia.',
      tag: 'Destaque',
      palette: ['#EAE2D3', '#C9B79C'],
      iconKey: 'cup',
    },
    {
      id: 'demo-2',
      nome: 'Fone Sem Fio Studio Lite',
      categoria: 'Eletrônicos',
      preco: 289.0,
      descricao: 'Cancelamento passivo de ruído, até 28h de bateria e estojo compacto.',
      palette: ['#DDE3EA', '#94A3B8'],
      iconKey: 'headphones',
    },
    {
      id: 'demo-3',
      nome: 'Camiseta Algodão Pima Essencial',
      categoria: 'Acessórios',
      preco: 119.9,
      descricao: 'Modelagem reta confortável com toque macio e costura reforçada.',
      palette: ['#DFE7E2', '#8FA99B'],
      iconKey: 'shirt',
    },
    {
      id: 'demo-4',
      nome: 'Sérum Botânico Hidratante 30ml',
      categoria: 'Cuidado Pessoal',
      preco: 98.5,
      descricao: 'Textura leve de rápida absorção para uso diário em todos os tipos de pele.',
      palette: ['#F2E8DD', '#D6B99B'],
      iconKey: 'sparkles',
    },
    {
      id: 'demo-5',
      nome: 'Relógio Minimalista Pulseira Couro',
      categoria: 'Acessórios',
      preco: 349.0,
      descricao: 'Caixa escovada de 40mm, mostrador limpo e resistência a respingos.',
      palette: ['#E2E2E6', '#7C7F8D'],
      iconKey: 'watch',
    },
    {
      id: 'demo-6',
      nome: 'Kit Organização Modular 3 Peças',
      categoria: 'Casa & Mesa',
      preco: 142.0,
      descricao: 'Bandejas empilháveis em material resistente para bancada ou escritório.',
      palette: ['#E9E5DD', '#B5AA96'],
      iconKey: 'package',
    },
  ],
};
