import defaultPizzaImg from '../assets/images/default_pizza_1798865521430.jpg';
import defaultBebidaImg from '../assets/images/default_bebida_1798865521408.jpg';
import defaultGasImg from '../assets/images/default_gas_1798865521982.jpg';
import defaultRacaoImg from '../assets/images/default_racao_1798865522675.jpg';
import defaultProdutoImg from '../assets/images/default_produto_1798865522551.jpg';
import type { PortalTipoPreview } from './portalApi';

const PRODUCT_PHOTOS_STORAGE_KEY = 'lojaky_partner_item_photos_v1';
export const MAX_ITEM_PHOTOS = 3;

function normalizeText(value?: string | null): string {
  return String(value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

export const BEVERAGE_KEYWORDS = [
  'bebida',
  'refrigerante',
  'refri',
  'coca',
  'cola',
  'pepsi',
  'guarana',
  'fanta',
  'sprite',
  'schweppes',
  'kuwait',
  'h2oh',
  'agua',
  'suco',
  'cerveja',
  'chopp',
  'vinho',
  'energetico',
  'monster',
  'red bull',
  'isot',
  'cha gelado',
  'limonada',
  'lata',
  'long neck',
  '600ml',
  '350ml',
  '1l',
  '1,5l',
  '2l',
  '2 l',
  '2 litros',
  '1 litro',
  'litro',
];

export const NON_PIZZA_CATEGORY_KEYWORDS = [
  'bebida',
  'refrigerante',
  'agua',
  'suco',
  'cerveja',
  'vinho',
  'energetico',
  'porcao',
  'porcoes',
  'batata',
  'lanche',
  'hamburguer',
  'esfiha',
  'combo',
  'sobremesa',
  'doce',
  'pudim',
  'brownie',
  'acai',
  'sorvete',
  'salgado',
  'acompanhamento',
];

/**
 * Classifica com precisão se um item de uma pizzaria é realmente um sabor de pizza
 * ou um produto simples (bebida, refrigerante, sobremesa, porção, etc.).
 */
export function isPizzaItemStrict(params: {
  nome?: string | null;
  categoria?: string | null;
}): boolean {
  const cat = normalizeText(params.categoria);
  const nome = normalizeText(params.nome);

  // Qualquer menção explícita a bebida/refrigerante/água/cerveja no nome ou categoria
  // impede que o item vire "Pizza Geral".
  if (
    BEVERAGE_KEYWORDS.some((kw) => cat.includes(kw) || nome.includes(kw))
  ) {
    return false;
  }

  if (
    NON_PIZZA_CATEGORY_KEYWORDS.some((kw) => cat.includes(kw))
  ) {
    return false;
  }

  // Se o nome contém sobremesa/lanche/etc. e não contém "pizza", não é pizza
  if (!nome.includes('pizza')) {
    if (
      NON_PIZZA_CATEGORY_KEYWORDS.some((kw) => nome.includes(kw))
    ) {
      return false;
    }
    // Categorias genéricas ("geral", "outros", "diversos", vazia) sem "pizza" no nome -> produto simples
    if (
      !cat ||
      cat === 'geral' ||
      cat === 'outros' ||
      cat === 'diversos' ||
      cat === 'adicionais' ||
      cat === 'adicional' ||
      cat === 'extras'
    ) {
      return false;
    }
  }

  return cat.includes('pizza') || nome.includes('pizza') || cat === 'tradicional' || cat === 'especial' || cat === 'premium';
}

/**
 * Resolve o nome da seção para produtos não-pizza (ex.: "Coca cola 2L" em "Geral" -> "Bebidas").
 */
export function resolveNonPizzaSectionLabel(params: {
  nome?: string | null;
  categoria?: string | null;
}): string {
  const cat = normalizeText(params.categoria);
  const nome = normalizeText(params.nome);

  if (BEVERAGE_KEYWORDS.some((kw) => cat.includes(kw) || nome.includes(kw))) {
    return 'Bebidas';
  }
  if (
    ['sobremesa', 'doce', 'pudim', 'brownie', 'acai', 'sorvete'].some(
      (kw) => cat.includes(kw) || nome.includes(kw)
    )
  ) {
    return 'Sobremesas';
  }
  if (
    ['porcao', 'porcoes', 'batata', 'petisco', 'acompanhamento'].some(
      (kw) => cat.includes(kw) || nome.includes(kw)
    )
  ) {
    return 'Porções & Acompanhamentos';
  }
  const rawCat = String(params.categoria || '').trim();
  if (rawCat && normalizeText(rawCat) !== 'pizzas') return rawCat;
  return 'Geral';
}

export function getDefaultCategoryImage(params: {
  nome?: string | null;
  categoria?: string | null;
  segment?: PortalTipoPreview | string | null;
}): string {
  const cat = normalizeText(params.categoria);
  const nome = normalizeText(params.nome);
  const seg = normalizeText(params.segment);

  if (BEVERAGE_KEYWORDS.some((kw) => cat.includes(kw) || nome.includes(kw))) {
    return defaultBebidaImg;
  }

  if (
    cat.includes('gas') ||
    nome.includes('botijao') ||
    nome.includes('p13') ||
    nome.includes('p45') ||
    nome.includes('p20') ||
    nome.includes('gas ') ||
    nome === 'gas' ||
    seg.includes('gas')
  ) {
    return defaultGasImg;
  }

  if (
    cat.includes('racao') ||
    cat.includes('aviario') ||
    cat.includes('pet') ||
    cat.includes('semente') ||
    nome.includes('racao') ||
    nome.includes('milho') ||
    nome.includes('farelo') ||
    nome.includes('pintinho') ||
    nome.includes('galinha') ||
    seg.includes('aviario')
  ) {
    return defaultRacaoImg;
  }

  if (
    cat.includes('pizza') ||
    cat.includes('tradicional') ||
    cat.includes('especial') ||
    cat.includes('premium') ||
    nome.includes('pizza') ||
    seg.includes('pizzaria')
  ) {
    return defaultPizzaImg;
  }

  return defaultProdutoImg;
}

/**
 * Armazena até 3 fotos por item (isolado por `parceiro_id`).
 * A foto principal (`fotos[0]`) é sincronizada no campo `imagem_url` do banco;
 * as fotos extras (2 e 3) ficam vinculadas localmente ao `parceiro_id` + `itemId`.
 */
export function readPartnerItemPhotosMap(
  parceiroId: string
): Record<string, string[]> {
  if (typeof window === 'undefined' || !parceiroId) return {};
  try {
    const raw = window.localStorage.getItem(PRODUCT_PHOTOS_STORAGE_KEY);
    if (!raw) return {};
    const all = JSON.parse(raw) as Record<string, Record<string, string[]>>;
    const scoped = all?.[parceiroId];
    return scoped && typeof scoped === 'object' ? scoped : {};
  } catch {
    return {};
  }
}

export function savePartnerItemPhotos(
  parceiroId: string,
  itemId: string,
  urls: string[]
): string[] {
  const clean = Array.from(
    new Set(urls.map((u) => String(u || '').trim()).filter(Boolean))
  ).slice(0, MAX_ITEM_PHOTOS);
  if (typeof window === 'undefined' || !parceiroId || !itemId) return clean;
  try {
    const raw = window.localStorage.getItem(PRODUCT_PHOTOS_STORAGE_KEY);
    const all = raw
      ? (JSON.parse(raw) as Record<string, Record<string, string[]>>)
      : {};
    all[parceiroId] = {
      ...(all[parceiroId] || {}),
      [itemId]: clean,
    };
    window.localStorage.setItem(PRODUCT_PHOTOS_STORAGE_KEY, JSON.stringify(all));
  } catch {
    // ignore storage quota errors
  }
  return clean;
}

export function resolveItemPhotos(params: {
  parceiroId?: string | null;
  itemId?: string | null;
  primaryUrl?: string | null;
  extraUrls?: string[] | null;
}): string[] {
  const list: string[] = [];
  if (params.primaryUrl && params.primaryUrl.trim()) {
    list.push(params.primaryUrl.trim());
  }
  if (Array.isArray(params.extraUrls)) {
    params.extraUrls.forEach((u) => {
      if (u && u.trim()) list.push(u.trim());
    });
  }
  if (params.parceiroId && params.itemId) {
    const stored = readPartnerItemPhotosMap(params.parceiroId)[params.itemId];
    if (Array.isArray(stored)) {
      stored.forEach((u) => {
        if (u && u.trim()) list.push(u.trim());
      });
    }
  }
  return Array.from(new Set(list)).slice(0, MAX_ITEM_PHOTOS);
}
