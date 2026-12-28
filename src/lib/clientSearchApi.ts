import { supabase } from './supabase';
import { cleanPhoneDigits } from './format';
import { formatBrazilianWhatsAppMask } from './storefrontTracking';
import { Cliente } from '../types/gema';

function normalizeText(value: string | null | undefined): string {
  return String(value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

/**
 * Verifica se um termo tem pelo menos 2 caracteres (ou 2 dígitos numéricos)
 * para disparar busca inteligente de clientes.
 */
export function isClientSearchTermValid(rawTerm: string): boolean {
  const trimmed = String(rawTerm || '').trim();
  if (trimmed.length >= 2) return true;
  return cleanPhoneDigits(trimmed).length >= 2;
}

/**
 * Filtro local equivalente à busca inteligente:
 * - início/parte do nome (ignorando maiúsculas/minúsculas e acentos)
 * - qualquer trecho dos dígitos do telefone (limpando parênteses, espaços e traços)
 * - cidade, bairro, endereço e número
 */
export function matchesClientSearchTerm(
  client: Pick<Cliente, 'nome' | 'telefone' | 'cidade' | 'bairro' | 'endereco' | 'numero'>,
  rawTerm: string
): boolean {
  const q = normalizeText(rawTerm);
  if (!q) return true;

  const qDigits = cleanPhoneDigits(rawTerm);
  const phoneDigits = cleanPhoneDigits(client.telefone);

  if (normalizeText(client.nome).includes(q)) return true;
  if (qDigits.length >= 2 && phoneDigits.includes(qDigits)) return true;
  if (normalizeText(client.cidade).includes(q)) return true;
  if (normalizeText(client.bairro).includes(q)) return true;
  if (normalizeText(client.endereco).includes(q)) return true;
  if (normalizeText(client.numero).includes(q)) return true;

  // Também aceita busca textual simples no telefone caso o usuário digite 1 dígito ou formato parcial
  if (qDigits.length === 1 && phoneDigits.includes(qDigits)) return true;

  return false;
}

export function formatClientPhoneShort(phone: string | null | undefined): string {
  const digits = cleanPhoneDigits(phone);
  if (!digits) return '';
  return formatBrazilianWhatsAppMask(digits);
}

/**
 * Chama a RPC `rpc_buscar_clientes(p_empresa_id, p_termo)` no Supabase.
 * Retorna lista tipada de `Cliente` (com flag `ok` / `error` para fallback seguro).
 */
export async function buscarClientesRpc(params: {
  empresaId: string | null | undefined;
  termo: string;
}): Promise<{
  ok: boolean;
  clients: Cliente[];
  error?: any;
}> {
  const termo = String(params.termo || '').trim();
  if (!isClientSearchTermValid(termo)) {
    return { ok: true, clients: [] };
  }

  try {
    const { data, error } = await supabase.rpc('rpc_buscar_clientes', {
      p_empresa_id: params.empresaId || null,
      p_termo: termo,
    });

    if (error) {
      return { ok: false, clients: [], error };
    }

    const rows = Array.isArray(data) ? data : [];
    const normalized: Cliente[] = rows
      .filter((r: any) => r && (r.id || r.cliente_id))
      .map((r: any) => ({
        ...r,
        id: String(r.id ?? r.cliente_id),
        nome: String(r.nome ?? r.cliente_nome ?? 'Cliente').trim(),
        telefone: r.telefone ? String(r.telefone) : '',
        endereco: r.endereco ?? r.logradouro ?? null,
        numero: r.numero ?? null,
        bairro: r.bairro ?? null,
        cidade: r.cidade ?? null,
        tipo_cliente: r.tipo_cliente ?? (r.eh_revenda ? 'revenda' : 'final'),
        eh_revenda: Boolean(r.eh_revenda || r.tipo_cliente === 'revenda'),
        taxa_entrega_padrao: Number(r.taxa_entrega_padrao ?? 0) || 0,
        saldo_devedor: Number(r.saldo_devedor ?? 0) || 0,
      })) as Cliente[];

    return { ok: true, clients: normalized };
  } catch (err) {
    return { ok: false, clients: [], error: err };
  }
}
