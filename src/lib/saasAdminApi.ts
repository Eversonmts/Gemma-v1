import { supabase } from './supabase';
import type { EmpresaAtiva, ModulosAtivos, SaasFatura } from '../types/gema';

export async function fetchTodasEmpresas(): Promise<{
  data: EmpresaAtiva[];
  error: any | null;
}> {
  const { data, error } = await supabase
    .from('empresas')
    .select(
      'id, nome, slug, logo_url, favicon_url, cor_primaria, cor_secundaria, seo_titulo, seo_descricao, seo_imagem_url, whatsapp_oficial, chave_pix, metodos_pagamento, modulos_ativos, status_assinatura, valor_mensalidade, proximo_vencimento'
    )
    .order('nome', { ascending: true });

  if (error) return { data: [], error };
  return {
    data: ((data || []) as any[]).map((row) => ({
      ...row,
      valor_mensalidade:
        row.valor_mensalidade !== null && row.valor_mensalidade !== undefined
          ? Number(row.valor_mensalidade)
          : null,
    })),
    error: null,
  };
}

export async function fetchSaasFaturas(empresaId?: string | null): Promise<{
  data: SaasFatura[];
  error: any | null;
}> {
  let query = supabase
    .from('saas_faturas')
    .select(
      'id, empresa_id, competencia, valor, data_vencimento, data_pagamento, forma_pagamento, status, observacao'
    )
    .order('data_vencimento', { ascending: false });

  if (empresaId) {
    query = query.eq('empresa_id', empresaId);
  }

  const { data, error } = await query;
  if (error) return { data: [], error };
  return {
    data: ((data || []) as any[]).map((row) => ({
      ...row,
      valor: Number(row.valor) || 0,
    })),
    error: null,
  };
}

export interface CriarEmpresaSaasInput {
  p_nome: string;
  p_slug: string;
  p_whatsapp?: string | null;
  p_chave_pix?: string | null;
  p_cor_primaria?: string | null;
  p_cor_secundaria?: string | null;
  p_seo_titulo?: string | null;
  p_seo_descricao?: string | null;
  p_valor_mensalidade: number;
  p_dias_teste: number;
  p_modulos: ModulosAtivos;
  p_dono_nome: string;
  p_dono_email: string;
  p_dono_slug: string;
}

/**
 * RPC exata:
 * rpc_criar_empresa_saas(p_nome, p_slug, p_whatsapp, p_chave_pix, p_cor_primaria, p_cor_secundaria, p_seo_titulo, p_seo_descricao, p_valor_mensalidade, p_dias_teste, p_modulos, p_dono_nome, p_dono_email, p_dono_slug)
 */
export async function criarEmpresaSaas(
  input: CriarEmpresaSaasInput
): Promise<{ ok: boolean; data?: any; error?: any }> {
  try {
    const { data, error } = await supabase.rpc('rpc_criar_empresa_saas', {
      p_nome: input.p_nome.trim(),
      p_slug: input.p_slug.trim().toLowerCase(),
      p_whatsapp: input.p_whatsapp?.trim() || null,
      p_chave_pix: input.p_chave_pix?.trim() || null,
      p_cor_primaria: input.p_cor_primaria?.trim() || '#4B0BDB',
      p_cor_secundaria: input.p_cor_secundaria?.trim() || '#24105F',
      p_seo_titulo: input.p_seo_titulo?.trim() || input.p_nome.trim(),
      p_seo_descricao: input.p_seo_descricao?.trim() || null,
      p_valor_mensalidade: Number(input.p_valor_mensalidade) || 0,
      p_dias_teste: Math.max(0, Math.floor(Number(input.p_dias_teste) || 0)),
      p_modulos: input.p_modulos || {},
      p_dono_nome: input.p_dono_nome.trim(),
      p_dono_email: input.p_dono_email.trim().toLowerCase(),
      p_dono_slug: input.p_dono_slug.trim().toLowerCase(),
    });

    if (error) return { ok: false, error };
    return { ok: true, data };
  } catch (err: any) {
    return { ok: false, error: err };
  }
}

/**
 * RPC exata:
 * rpc_registrar_pagamento_saas(p_fatura_id, p_forma_pagamento, p_data_pagamento)
 */
export async function registrarPagamentoSaas(params: {
  p_fatura_id: string;
  p_forma_pagamento: string;
  p_data_pagamento: string;
}): Promise<{ ok: boolean; data?: any; error?: any }> {
  try {
    const { data, error } = await supabase.rpc('rpc_registrar_pagamento_saas', {
      p_fatura_id: params.p_fatura_id,
      p_forma_pagamento: params.p_forma_pagamento,
      p_data_pagamento: params.p_data_pagamento,
    });

    if (error) return { ok: false, error };
    return { ok: true, data };
  } catch (err: any) {
    return { ok: false, error: err };
  }
}

export async function atualizarEmpresaSaas(
  empresaId: string,
  payload: Partial<EmpresaAtiva>
): Promise<{ ok: boolean; error?: any }> {
  try {
    const clean: Record<string, any> = {};
    const allowed: Array<keyof EmpresaAtiva> = [
      'nome',
      'logo_url',
      'favicon_url',
      'cor_primaria',
      'cor_secundaria',
      'seo_titulo',
      'seo_descricao',
      'seo_imagem_url',
      'whatsapp_oficial',
      'chave_pix',
      'metodos_pagamento',
      'modulos_ativos',
      'status_assinatura',
      'valor_mensalidade',
      'proximo_vencimento',
    ];
    for (const key of allowed) {
      if (key in payload) {
        clean[key] = payload[key];
      }
    }

    const { error } = await supabase
      .from('empresas')
      .update(clean)
      .eq('id', empresaId);

    if (error) return { ok: false, error };
    return { ok: true };
  } catch (err: any) {
    return { ok: false, error: err };
  }
}
