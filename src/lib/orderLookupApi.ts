export type OrderVisualStatus =
  | 'pendente'
  | 'em_preparacao'
  | 'em_rota'
  | 'entregue'
  | 'cancelado';

export interface PublicOrderItemSummary {
  nome: string;
  quantidade: number;
}

export interface PublicOrderLookupResult {
  numero_pedido: string;
  data_compra: string | null;
  data_prevista_entrega: string | null;
  status: string;
  status_visual: OrderVisualStatus;
  status_label: string;
  valor_produtos: number;
  taxa_entrega: number;
  valor_total: number;
  itens: PublicOrderItemSummary[];
}

export interface IdentifyCustomerByPhoneResponse {
  ok: boolean;
  status?: 'confirmacao_necessaria' | 'nao_encontrado';
  multiplosCadastros?: boolean;
  requiresOrderNumber?: boolean;
  error?: string;
}

export interface LookupOrderResponse {
  ok: boolean;
  encontrado?: boolean;
  pedido?: PublicOrderLookupResult;
  error?: string;
  retryAfterSeconds?: number;
}

export function normalizeOrderCodeInput(raw: string): string {
  return String(raw || '')
    .trim()
    .replace(/^#+/, '')
    .replace(/\s+/g, '')
    .toUpperCase();
}

export function formatOrderCodeDisplay(raw: string): string {
  const clean = normalizeOrderCodeInput(raw);
  return clean ? `#${clean}` : '';
}

export function normalizeBrazilPhoneInput(raw: string): string {
  const digits = String(raw || '').replace(/\D/g, '');
  if ((digits.length === 12 || digits.length === 13) && digits.startsWith('55')) {
    return digits.slice(2);
  }
  return digits.slice(0, 11);
}

export async function identifyCustomerOrderByPhone(
  empresaSlug: string,
  telefone: string
): Promise<IdentifyCustomerByPhoneResponse> {
  const cleanSlug = (empresaSlug || '').trim().toLowerCase();
  const cleanPhone = normalizeBrazilPhoneInput(telefone);

  if (cleanPhone.length < 10) {
    return { ok: false, error: 'Informe um telefone válido com DDD.' };
  }

  try {
    const res = await fetch('/api/storefront/orders/identify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        empresaSlug: cleanSlug,
        telefone: cleanPhone,
      }),
    });
    const payload = (await res.json().catch(() => null)) as IdentifyCustomerByPhoneResponse | null;
    if (!res.ok || !payload?.ok) {
      return {
        ok: false,
        error:
          payload?.error ||
          'Não foi possível verificar seu telefone agora. Tente novamente em instantes.',
      };
    }
    return payload;
  } catch {
    return {
      ok: false,
      error: 'Falha de conexão ao verificar seu telefone. Tente novamente.',
    };
  }
}

export async function lookupCustomerOrder(params: {
  empresaSlug: string;
  telefone: string;
  numeroPedido: string;
}): Promise<LookupOrderResponse> {
  const cleanSlug = (params.empresaSlug || '').trim().toLowerCase();
  const cleanPhone = normalizeBrazilPhoneInput(params.telefone);
  const cleanCode = normalizeOrderCodeInput(params.numeroPedido);

  if (cleanPhone.length < 10) {
    return { ok: false, error: 'Informe um telefone válido com DDD.' };
  }
  if (!/^[0-9A-F-]{8,36}$/.test(cleanCode)) {
    return {
      ok: false,
      error: 'Informe o número do pedido com pelo menos 8 caracteres (ex.: #A1B2C3D4).',
    };
  }

  try {
    const res = await fetch('/api/storefront/orders/lookup', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        empresaSlug: cleanSlug,
        telefone: cleanPhone,
        numeroPedido: cleanCode,
      }),
    });
    const payload = (await res.json().catch(() => null)) as LookupOrderResponse | null;
    if (!res.ok || !payload?.ok) {
      return {
        ok: false,
        error:
          payload?.error ||
          'Não foi possível consultar o pedido agora. Tente novamente em instantes.',
        retryAfterSeconds: payload?.retryAfterSeconds,
      };
    }
    return payload;
  } catch {
    return {
      ok: false,
      error: 'Falha de conexão ao consultar o pedido. Tente novamente.',
    };
  }
}
