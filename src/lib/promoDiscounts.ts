import { formatBRL } from './format';

export type DiscountRuleType = 'quantidade' | 'segunda_peca';
export type QuantityDiscountMode = 'percentual' | 'valor_unidade' | 'valor_total';

export interface RegraDesconto {
  id: string;
  tipo: DiscountRuleType;
  qtd_minima?: number;
  modo_desconto: QuantityDiscountMode;
  valor: number;
  ativo?: boolean;
}

export interface ProductDiscountSource {
  preco_venda?: number | null;
  preco_promocional?: number | null;
  desconto_percentual?: number | null;
  regras_desconto?: RegraDesconto[] | null;
}

export interface ComputedCartDiscount {
  subtotalBruto: number;
  descontoAuto: number;
  motivoAuto: string | null;
  totalLiquidoAuto: number;
  unitPriceEffective: number;
  hasDiscount: boolean;
}

function roundMoney(value: number): number {
  return Number((Number.isFinite(value) ? value : 0).toFixed(2));
}

export function normalizeRegrasDesconto(raw: unknown): RegraDesconto[] {
  let list: unknown = raw;
  if (typeof raw === 'string') {
    try {
      list = JSON.parse(raw);
    } catch {
      return [];
    }
  }
  if (!Array.isArray(list)) return [];

  return list
    .map((item: any, idx: number): RegraDesconto | null => {
      if (!item || typeof item !== 'object') return null;
      const tipo: DiscountRuleType =
        item.tipo === 'segunda_peca' ? 'segunda_peca' : 'quantidade';
      const modo: QuantityDiscountMode =
        tipo === 'segunda_peca'
          ? 'percentual'
          : item.modo_desconto === 'valor_unidade' || item.modo_desconto === 'valor_total'
            ? item.modo_desconto
            : 'percentual';
      const valor = Math.max(0, Number(item.valor) || 0);
      if (valor <= 0) return null;
      return {
        id: String(item.id || `regra-${idx}-${Date.now()}`),
        tipo,
        qtd_minima:
          tipo === 'quantidade'
            ? Math.max(2, Math.floor(Number(item.qtd_minima) || 2))
            : 2,
        modo_desconto: modo,
        valor,
        ativo: item.ativo !== false,
      };
    })
    .filter((r): r is RegraDesconto => Boolean(r));
}

export function formatRegraShortLabel(regra: RegraDesconto): string {
  const val = Number(regra.valor) || 0;
  if (regra.tipo === 'segunda_peca') {
    return `${val}% na 2ª peça`;
  }
  const min = Math.max(2, Math.floor(Number(regra.qtd_minima) || 2));
  if (regra.modo_desconto === 'percentual') {
    return `${min}+ un: ${val}% off`;
  }
  if (regra.modo_desconto === 'valor_unidade') {
    return `${min}+ un: -${formatBRL(val)}/un`;
  }
  return `${min}+ un: -${formatBRL(val)}`;
}

/**
 * Retorna um badge curto e discreto para exibir no card do produto
 * quando houver promoção direta ou regra automática de desconto ativa.
 */
export function getProductPromoBadgeLabel(
  product: ProductDiscountSource
): string | null {
  const regras = normalizeRegrasDesconto(product.regras_desconto).filter(
    (r) => r.ativo !== false
  );
  if (regras.length > 0) {
    // Prioriza mostrar a regra de menor quantidade mínima (mais acessível ao cliente)
    const sorted = [...regras].sort((a, b) => {
      const qa = a.tipo === 'segunda_peca' ? 2 : Number(a.qtd_minima) || 2;
      const qb = b.tipo === 'segunda_peca' ? 2 : Number(b.qtd_minima) || 2;
      return qa - qb;
    });
    return formatRegraShortLabel(sorted[0]);
  }

  const base = Number(product.preco_venda) || 0;
  const promo = Number(product.preco_promocional) || 0;
  if (promo > 0 && base > 0 && promo < base) {
    return `Promo ${formatBRL(promo)}`;
  }

  const pct = Number(product.desconto_percentual) || 0;
  if (pct > 0 && pct < 100) {
    return `${pct}% off`;
  }

  return null;
}

export function productHasAnyPromo(product: ProductDiscountSource): boolean {
  return Boolean(getProductPromoBadgeLabel(product));
}

/**
 * Calcula automaticamente o melhor desconto elegível (promoção direta vs regras de quantidade / 2ª peça)
 * para um item no carrinho do PDV.
 */
export function computeProductCartDiscount(
  product: ProductDiscountSource,
  unitPrice: number,
  quantity: number
): ComputedCartDiscount {
  const safeUnit = Math.max(0, Number(unitPrice) || 0);
  const safeQty = Math.max(0, Math.floor(Number(quantity) || 0));
  const subtotalBruto = roundMoney(safeUnit * safeQty);

  if (safeQty === 0 || safeUnit === 0) {
    return {
      subtotalBruto: 0,
      descontoAuto: 0,
      motivoAuto: null,
      totalLiquidoAuto: 0,
      unitPriceEffective: safeUnit,
      hasDiscount: false,
    };
  }

  let bestDiscount = 0;
  let bestReason: string | null = null;

  // 1. Preço promocional direto
  const promoPrice = Number(product.preco_promocional) || 0;
  if (promoPrice > 0 && promoPrice < safeUnit) {
    const disc = roundMoney((safeUnit - promoPrice) * safeQty);
    if (disc > bestDiscount) {
      bestDiscount = disc;
      bestReason = `Promoção direta (${formatBRL(promoPrice)}/un)`;
    }
  }

  // 2. Desconto percentual simples direto
  const simplePct = Number(product.desconto_percentual) || 0;
  if (simplePct > 0 && simplePct <= 100) {
    const disc = roundMoney(subtotalBruto * (simplePct / 100));
    if (disc > bestDiscount) {
      bestDiscount = disc;
      bestReason = `Desconto direto (${simplePct}% off)`;
    }
  }

  // 3. Regras dinâmicas (quantidade / 2ª peça)
  const regras = normalizeRegrasDesconto(product.regras_desconto).filter(
    (r) => r.ativo !== false
  );

  for (const regra of regras) {
    if (regra.tipo === 'segunda_peca') {
      const pairs = Math.floor(safeQty / 2);
      if (pairs <= 0) continue;
      const pct = Math.min(100, Math.max(0, Number(regra.valor) || 0));
      const disc = roundMoney(pairs * safeUnit * (pct / 100));
      if (disc > bestDiscount) {
        bestDiscount = disc;
        bestReason = `Regra: ${pct}% na 2ª peça`;
      }
    } else {
      const minQty = Math.max(2, Math.floor(Number(regra.qtd_minima) || 2));
      if (safeQty < minQty) continue;
      const val = Math.max(0, Number(regra.valor) || 0);
      let disc = 0;
      let label = '';
      if (regra.modo_desconto === 'percentual') {
        const pct = Math.min(100, val);
        disc = roundMoney(subtotalBruto * (pct / 100));
        label = `Regra: ${minQty}+ un (${pct}% off)`;
      } else if (regra.modo_desconto === 'valor_unidade') {
        disc = roundMoney(val * safeQty);
        label = `Regra: ${minQty}+ un (-${formatBRL(val)}/un)`;
      } else {
        disc = roundMoney(val);
        label = `Regra: ${minQty}+ un (-${formatBRL(val)})`;
      }
      disc = Math.min(disc, subtotalBruto);
      if (disc > bestDiscount) {
        bestDiscount = disc;
        bestReason = label;
      }
    }
  }

  const finalDiscount = Math.min(subtotalBruto, Math.max(0, roundMoney(bestDiscount)));
  const totalLiquidoAuto = roundMoney(subtotalBruto - finalDiscount);
  const unitPriceEffective = roundMoney(totalLiquidoAuto / safeQty);

  return {
    subtotalBruto,
    descontoAuto: finalDiscount,
    motivoAuto: finalDiscount > 0 ? bestReason : null,
    totalLiquidoAuto,
    unitPriceEffective,
    hasDiscount: finalDiscount > 0,
  };
}
