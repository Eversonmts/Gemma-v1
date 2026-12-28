import { supabase } from './supabase';
import { cleanPhoneDigits } from './format';
import { getActiveEmpresaId, getActiveEmpresaSlug, setActiveEmpresaTenant } from './empresaTenant';
import { formatBrazilianWhatsAppMask } from './storefrontTracking';
import { Cliente } from '../types/gema';

/**
 * Verifica se um termo tem pelo menos 2 caracteres (ou 2 dígitos numéricos)
 * para disparar busca via RPC `rpc_buscar_clientes`.
 */
export function isClientSearchTermValid(rawTerm: string): boolean {
  const trimmed = String(rawTerm || '').trim();
  if (trimmed.length >= 2) return true;
  return cleanPhoneDigits(trimmed).length >= 2;
}

export function formatClientPhoneShort(phone: string | null | undefined): string {
  const digits = cleanPhoneDigits(phone);
  if (!digits) return '';
  return formatBrazilianWhatsAppMask(digits);
}

export function formatFullAddressLine(client: {
  endereco?: string | null;
  logradouro?: string | null;
  numero?: string | null;
  bairro?: string | null;
  cidade?: string | null;
  uf?: string | null;
  estado?: string | null;
}): string {
  const rua = String(client.logradouro || client.endereco || '').trim();
  const numero = String(client.numero || '').trim();
  const bairro = String(client.bairro || '').trim();
  const cidade = String(client.cidade || '').trim();
  const uf = String(client.uf || client.estado || '').trim().toUpperCase();

  const streetPart = [rua, numero].filter(Boolean).join(', ');
  const cityPart = [cidade, uf].filter(Boolean).join('/');
  const localityPart = [bairro, cityPart].filter(Boolean).join(', ');

  if (streetPart && localityPart) return `${streetPart} — ${localityPart}`;
  return streetPart || localityPart || '';
}

/**
 * Garante sempre o UUID válido da empresa ativa (`empresas.id`) antes de chamar RPCs.
 */
export async function resolveActiveEmpresaUuid(
  empresaId?: string | null
): Promise<{ id: string | null; errorMessage?: string }> {
  const candidate = String(empresaId || getActiveEmpresaId() || '').trim();
  if (candidate) {
    return { id: candidate };
  }

  const slug = getActiveEmpresaSlug();
  const { data, error } = await supabase
    .from('empresas')
    .select('id, slug')
    .eq('slug', slug)
    .maybeSingle();

  if (error) {
    return {
      id: null,
      errorMessage: error.message || 'Erro ao identificar a empresa ativa.',
    };
  }

  if (data?.id) {
    const resolvedId = String(data.id);
    setActiveEmpresaTenant(resolvedId, String(data.slug || slug));
    return { id: resolvedId };
  }

  return {
    id: null,
    errorMessage: `Empresa ativa (${slug}) não encontrada.`,
  };
}

/**
 * Chama diretamente a RPC `rpc_buscar_clientes(p_empresa_id, p_termo)` no Supabase.
 * Nunca mascara erros nem aplica filtro local por telefone.
 */
export async function buscarClientesRpc(params: {
  empresaId: string | null | undefined;
  termo: string;
}): Promise<{
  ok: boolean;
  clients: Cliente[];
  errorMessage?: string;
  error?: any;
}> {
  const termo = String(params.termo || '').trim();
  if (!isClientSearchTermValid(termo)) {
    return { ok: true, clients: [] };
  }

  const tenant = await resolveActiveEmpresaUuid(params.empresaId);
  if (!tenant.id) {
    return {
      ok: false,
      clients: [],
      errorMessage: tenant.errorMessage || 'UUID da empresa ativa não encontrado.',
    };
  }

  try {
    const { data, error } = await supabase.rpc('rpc_buscar_clientes', {
      p_empresa_id: tenant.id,
      p_termo: termo,
    });

    if (error) {
      return {
        ok: false,
        clients: [],
        error,
        errorMessage: error.message || 'Erro ao buscar clientes via RPC.',
      };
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
        observacoes: r.observacoes ?? r.observacao_cliente ?? null,
        tipo_cliente: r.tipo_cliente ?? (r.eh_revenda ? 'revenda' : 'final'),
        eh_revenda: Boolean(r.eh_revenda || r.tipo_cliente === 'revenda'),
        taxa_entrega_padrao: Number(r.taxa_entrega_padrao ?? 0) || 0,
        saldo_devedor: Number(r.saldo_devedor ?? 0) || 0,
      })) as Cliente[];

    return { ok: true, clients: normalized };
  } catch (err: any) {
    return {
      ok: false,
      clients: [],
      error: err,
      errorMessage: err?.message || 'Erro inesperado ao buscar clientes.',
    };
  }
}
