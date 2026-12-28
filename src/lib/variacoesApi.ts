import { supabase } from './supabase';
import type { ProdutoVariacao } from '../types/gema';

export const QUICK_SIZE_CHIPS = [
  'PP',
  'P',
  'M',
  'G',
  'GG',
  '34',
  '35',
  '36',
  '37',
  '38',
  '39',
  '40',
  '41',
  '42',
  'Único',
] as const;

export function isSchemaMissingError(err: any): boolean {
  const code = String(err?.code || '');
  const msg = String(err?.message || '').toLowerCase();
  return (
    code === '42P01' ||
    code === '42703' ||
    code === '42883' ||
    code === 'PGRST204' ||
    code === 'PGRST205' ||
    code === 'PGRST202' ||
    msg.includes('does not exist') ||
    msg.includes('could not find the function') ||
    msg.includes('could not find the table') ||
    msg.includes('schema cache')
  );
}

/**
 * Chama a RPC fn_proximo_codigo_sku(empresaId, prefixo).
 * Caso a função ainda não esteja publicada no banco, usa fallback local incremental.
 */
export async function gerarProximoCodigoSku(
  empresaId: string | null,
  prefixo = 'V',
  existingSkus: string[] = []
): Promise<{ codigo: string; usedFallback: boolean }> {
  if (empresaId) {
    try {
      // Tenta assinatura com parâmetros nomeados comuns ou posicionais
      let res = await supabase.rpc('fn_proximo_codigo_sku', {
        p_empresa_id: empresaId,
        p_prefixo: prefixo,
      });
      if (res.error && isSchemaMissingError(res.error)) {
        res = await supabase.rpc('fn_proximo_codigo_sku', {
          empresa_id: empresaId,
          prefixo,
        });
      }
      if (!res.error && res.data !== null && res.data !== undefined) {
        const val = String(res.data).trim().toUpperCase();
        if (val) return { codigo: val, usedFallback: false };
      }
    } catch {
      // Fallback abaixo
    }
  }

  // Fallback local: encontra o maior número com o mesmo prefixo
  const cleanPrefix = (prefixo || 'V').toUpperCase();
  let maxNum = 100;

  try {
    let query = supabase.from('produto_variacoes').select('codigo_sku');
    if (empresaId) {
      query = query.eq('empresa_id', empresaId);
    }
    const { data } = await query;
    if (data && Array.isArray(data)) {
      for (const row of data) {
        const sku = String((row as any)?.codigo_sku || '').toUpperCase();
        const match = sku.match(new RegExp(`^${cleanPrefix}(\\d+)$`));
        if (match) {
          const n = parseInt(match[1], 10);
          if (!Number.isNaN(n) && n > maxNum) maxNum = n;
        }
      }
    }
  } catch {
    // ignora e usa existingSkus
  }

  for (const raw of existingSkus) {
    const sku = raw.trim().toUpperCase();
    const match = sku.match(new RegExp(`^${cleanPrefix}(\\d+)$`));
    if (match) {
      const n = parseInt(match[1], 10);
      if (!Number.isNaN(n) && n > maxNum) maxNum = n;
    }
  }

  return { codigo: `${cleanPrefix}${maxNum + 1}`, usedFallback: true };
}

export async function fetchVariacoesByProduto(
  produtoId: string
): Promise<{ data: ProdutoVariacao[]; error: any | null }> {
  const { data, error } = await supabase
    .from('produto_variacoes')
    .select('*')
    .eq('produto_id', produtoId)
    .order('codigo_sku', { ascending: true });

  if (error) {
    if (isSchemaMissingError(error)) {
      return { data: [], error: null };
    }
    return { data: [], error };
  }

  return {
    data: ((data || []) as ProdutoVariacao[]).map((v) => ({
      ...v,
      estoque_qtd: Math.max(0, Number(v.estoque_qtd) || 0),
      preco_override:
        v.preco_override !== null && v.preco_override !== undefined
          ? Number(v.preco_override)
          : null,
    })),
    error: null,
  };
}

export async function fetchTodasVariacoes(
  empresaId?: string | null
): Promise<{ data: ProdutoVariacao[]; error: any | null }> {
  let query = supabase
    .from('produto_variacoes')
    .select('*')
    .order('codigo_sku', { ascending: true });

  if (empresaId) {
    query = query.or(`empresa_id.eq.${empresaId},empresa_id.is.null`);
  }

  const { data, error } = await query;
  if (error) {
    if (isSchemaMissingError(error)) {
      return { data: [], error: null };
    }
    // Retry sem filtro empresa_id caso a coluna não exista
    const msg = String(error.message || '').toLowerCase();
    if (msg.includes('empresa_id')) {
      const retry = await supabase
        .from('produto_variacoes')
        .select('*')
        .order('codigo_sku', { ascending: true });
      if (retry.error) return { data: [], error: retry.error };
      return { data: (retry.data || []) as ProdutoVariacao[], error: null };
    }
    return { data: [], error };
  }

  return {
    data: ((data || []) as ProdutoVariacao[]).map((v) => ({
      ...v,
      estoque_qtd: Math.max(0, Number(v.estoque_qtd) || 0),
      preco_override:
        v.preco_override !== null && v.preco_override !== undefined
          ? Number(v.preco_override)
          : null,
    })),
    error: null,
  };
}

export interface VariacaoDraftInput {
  id?: string;
  codigo_sku: string;
  codigo_barras?: string;
  tamanho?: string;
  cor?: string;
  estoque_qtd: number;
  preco_override?: number | null;
  foto_url?: string;
}

export function validateVariacoesDraft(rows: VariacaoDraftInput[]): string | null {
  const seen = new Set<string>();
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    const sku = r.codigo_sku.trim().toUpperCase();
    if (!sku) {
      return `Linha ${i + 1}: informe o Código SKU obrigatório.`;
    }
    if (seen.has(sku)) {
      return `Código SKU duplicado: "${sku}". Cada variação precisa de um código único.`;
    }
    seen.add(sku);

    const stock = Number(r.estoque_qtd);
    if (Number.isNaN(stock) || stock < 0) {
      return `Variação "${sku}": o estoque deve ser maior ou igual a zero.`;
    }
    if (r.preco_override !== null && r.preco_override !== undefined && r.preco_override < 0) {
      return `Variação "${sku}": o preço diferenciado não pode ser negativo.`;
    }
  }
  return null;
}

export async function salvarVariacoesProduto(params: {
  produtoId: string;
  empresaId: string | null;
  rows: VariacaoDraftInput[];
  removedIds: string[];
}): Promise<{ ok: boolean; error: any | null }> {
  const { produtoId, empresaId, rows, removedIds } = params;

  const validationError = validateVariacoesDraft(rows);
  if (validationError) {
    return { ok: false, error: { message: validationError } };
  }

  try {
    if (removedIds.length > 0) {
      const { error: delErr } = await supabase
        .from('produto_variacoes')
        .delete()
        .in('id', removedIds);
      if (delErr && !isSchemaMissingError(delErr)) {
        return { ok: false, error: delErr };
      }
    }

    for (const row of rows) {
      const sku = row.codigo_sku.trim().toUpperCase();
      const basePayload: Record<string, any> = {
        produto_id: produtoId,
        codigo_sku: sku,
        codigo_barras: row.codigo_barras?.trim() || null,
        tamanho: row.tamanho?.trim() || null,
        cor: row.cor?.trim() || null,
        estoque_qtd: Math.max(0, Math.floor(Number(row.estoque_qtd) || 0)),
        preco_override:
          row.preco_override !== null && row.preco_override !== undefined && !Number.isNaN(row.preco_override)
            ? Number(row.preco_override.toFixed(2))
            : null,
        foto_url: row.foto_url?.trim() || null,
        ...(empresaId ? { empresa_id: empresaId } : {}),
      };

      if (row.id) {
        let { error } = await supabase
          .from('produto_variacoes')
          .update(basePayload)
          .eq('id', row.id);
        if (error && String(error.message || '').toLowerCase().includes('empresa_id')) {
          delete basePayload.empresa_id;
          const retry = await supabase
            .from('produto_variacoes')
            .update(basePayload)
            .eq('id', row.id);
          error = retry.error;
        }
        if (error) return { ok: false, error };
      } else {
        let { error } = await supabase.from('produto_variacoes').insert([basePayload]);
        if (error && String(error.message || '').toLowerCase().includes('empresa_id')) {
          delete basePayload.empresa_id;
          const retry = await supabase.from('produto_variacoes').insert([basePayload]);
          error = retry.error;
        }
        if (error) return { ok: false, error };
      }
    }

    // Sincroniza soma de estoque_atual no produto pai
    const totalStock = rows.reduce(
      (sum, r) => sum + Math.max(0, Math.floor(Number(r.estoque_qtd) || 0)),
      0
    );
    await supabase
      .from('produtos')
      .update({ estoque_atual: totalStock })
      .eq('id', produtoId);

    return { ok: true, error: null };
  } catch (err: any) {
    return { ok: false, error: err };
  }
}

export async function abaterEstoqueVariacao(
  variacaoId: string,
  quantidade: number
): Promise<{ ok: boolean; newStock?: number; error?: any }> {
  const qty = Math.max(0, Math.floor(Number(quantidade) || 0));
  if (!variacaoId || qty <= 0) return { ok: true };

  try {
    const { data, error } = await supabase
      .from('produto_variacoes')
      .select('id, produto_id, estoque_qtd')
      .eq('id', variacaoId)
      .limit(1)
      .maybeSingle();

    if (error || !data) {
      return { ok: false, error: error || new Error('Variação não encontrada') };
    }

    const currentStock = Math.max(0, Number(data.estoque_qtd) || 0);
    const nextStock = Math.max(0, currentStock - qty);

    const { error: updErr } = await supabase
      .from('produto_variacoes')
      .update({ estoque_qtd: nextStock })
      .eq('id', variacaoId);

    if (updErr) return { ok: false, error: updErr };

    // Atualiza soma agregada no produto pai (melhor esforço)
    if (data.produto_id) {
      const { data: siblings } = await supabase
        .from('produto_variacoes')
        .select('estoque_qtd')
        .eq('produto_id', data.produto_id);
      if (siblings && Array.isArray(siblings)) {
        const sum = siblings.reduce(
          (acc, s: any) => acc + Math.max(0, Number(s.estoque_qtd) || 0),
          0
        );
        await supabase
          .from('produtos')
          .update({ estoque_atual: sum })
          .eq('id', data.produto_id);
      }
    }

    return { ok: true, newStock: nextStock };
  } catch (err: any) {
    return { ok: false, error: err };
  }
}
