import { extractSupabaseError, SupabaseErrorState } from '../components/SupabaseErrorAlert';
import {
  ComissaoFaixa,
  ComissaoPagamento,
  FinanceiroComissaoSemanal,
  FinanceiroComissaoVendedor,
  FinanceiroRoiVendedor,
  TeamRole,
  VendedorAnuncio,
} from '../types/gema';
import { formatShortDate, todayISO } from './format';
import { supabase } from './supabase';

export interface CommissionApiResult<T> {
  ok: boolean;
  data?: T;
  error?: SupabaseErrorState;
}

export function currentMonthISO(): string {
  return todayISO().slice(0, 7);
}

export function formatMonthLabel(mesRef: string): string {
  const parts = String(mesRef || '').split('-');
  if (parts.length !== 2) return mesRef;
  const year = Number(parts[0]);
  const month = Number(parts[1]);
  if (!year || !month || month < 1 || month > 12) return mesRef;
  const date = new Date(year, month - 1, 1);
  const label = new Intl.DateTimeFormat('pt-BR', {
    month: 'long',
    year: 'numeric',
  }).format(date);
  return label.charAt(0).toUpperCase() + label.slice(1);
}

function toLocalISODate(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function getThursdayCycleRange(refDateISO?: string): {
  inicio: string;
  fim: string;
  label: string;
} {
  const baseStr = (refDateISO || todayISO()).slice(0, 10);
  const [y, m, d] = baseStr.split('-').map(Number);
  const base =
    y && m && d ? new Date(y, m - 1, d, 12, 0, 0) : new Date();
  const dayOfWeek = base.getDay(); // 0=Dom ... 4=Qui ... 6=Sab
  const daysSinceThursday = (dayOfWeek - 4 + 7) % 7;

  const thu = new Date(base);
  thu.setDate(base.getDate() - daysSinceThursday);

  const wed = new Date(thu);
  wed.setDate(thu.getDate() + 6);

  const inicio = toLocalISODate(thu);
  const fim = toLocalISODate(wed);

  return {
    inicio,
    fim,
    label: formatWeeklyCycleRange(inicio, fim),
  };
}

export function formatWeeklyCycleRange(
  inicio?: string | null,
  fim?: string | null,
  fallbackKey?: string | null
): string {
  const startStr = (inicio || '').slice(0, 10);
  const endStr = (fim || '').slice(0, 10);
  if (startStr && endStr) {
    const startShort = formatShortDate(startStr).slice(0, 5);
    const endFull = formatShortDate(endStr);
    return `Qui ${startShort} → Qua ${endFull}`;
  }
  if (startStr) {
    return `Início ${formatShortDate(startStr)}`;
  }
  return fallbackKey || 'Ciclo Semanal';
}

export function isCycleClosed(cicloFim?: string | null): boolean {
  const endStr = (cicloFim || '').slice(0, 10);
  if (!endStr) return false;
  return endStr < todayISO();
}

export function isCurrentWeeklyCycle(
  cicloInicio?: string | null,
  cicloFim?: string | null
): boolean {
  const startStr = (cicloInicio || '').slice(0, 10);
  const endStr = (cicloFim || '').slice(0, 10);
  if (!startStr || !endStr) return false;
  const today = todayISO();
  return today >= startStr && today <= endStr;
}

export function formatTierRangeLabel(faixa: {
  qtd_min?: number | null;
  qtd_max?: number | null;
}): string {
  const min = faixa.qtd_min;
  const max = faixa.qtd_max;
  if (min === null || min === undefined) return 'Sem faixa atingida';
  if (max === null || max === undefined) return `${min} ou mais pedidos`;
  if (min === max) return `${min} ${min === 1 ? 'pedido' : 'pedidos'}`;
  return `${min} a ${max} pedidos`;
}

export interface ResolvedSellerTier {
  currentTier: ComissaoFaixa | null;
  nextTier: ComissaoFaixa | null;
  pedidosFaltantesProximaFaixa: number;
  rangeLabel: string;
}

export function resolveSellerTier(
  pedidosEntregues: number,
  faixas: ComissaoFaixa[],
  row?: Partial<FinanceiroComissaoVendedor | FinanceiroComissaoSemanal> | null
): ResolvedSellerTier {
  const sorted = [...faixas].sort((a, b) => a.qtd_min - b.qtd_min);

  let currentTier: ComissaoFaixa | null = null;
  if (row?.faixa_id) {
    currentTier = sorted.find((f) => f.id === row.faixa_id) || null;
  }
  if (!currentTier) {
    currentTier =
      sorted.find(
        (f) =>
          pedidosEntregues >= f.qtd_min &&
          (f.qtd_max === null || pedidosEntregues <= f.qtd_max)
      ) || null;
  }
  if (!currentTier && row?.qtd_min !== null && row?.qtd_min !== undefined) {
    currentTier = {
      id: row.faixa_id || 'view-tier',
      qtd_min: Number(row.qtd_min),
      qtd_max:
        row.qtd_max === null || row.qtd_max === undefined
          ? null
          : Number(row.qtd_max),
      valor_por_pedido: Number(row.valor_por_pedido) || 0,
    };
  }

  const nextTier = sorted.find((f) => f.qtd_min > pedidosEntregues) || null;
  const pedidosFaltantesProximaFaixa = nextTier
    ? Math.max(0, nextTier.qtd_min - pedidosEntregues)
    : 0;

  return {
    currentTier,
    nextTier,
    pedidosFaltantesProximaFaixa,
    rangeLabel:
      row?.faixa_descricao?.trim() ||
      (currentTier ? formatTierRangeLabel(currentTier) : 'Sem faixa atingida'),
  };
}

function normalizeFaixa(raw: Record<string, any>): ComissaoFaixa {
  return {
    id: String(raw.id),
    qtd_min: Number(raw.qtd_min ?? 0),
    qtd_max:
      raw.qtd_max === null || raw.qtd_max === undefined
        ? null
        : Number(raw.qtd_max),
    valor_por_pedido: Number(raw.valor_por_pedido ?? 0),
    created_at: raw.created_at ? String(raw.created_at) : undefined,
  };
}

function normalizeCommissionRow(raw: Record<string, any>): FinanceiroComissaoVendedor {
  const qtdMinRaw = raw.qtd_min ?? raw.faixa_qtd_min;
  const qtdMaxRaw = raw.qtd_max ?? raw.faixa_qtd_max;
  const isAtivo =
    raw.vendedor_ativo !== undefined && raw.vendedor_ativo !== null
      ? raw.vendedor_ativo !== false
      : raw.ativo !== false;

  const pendentes = Number(raw.pedidos_pendentes ?? 0);
  const emRota = Number(raw.pedidos_em_rota ?? 0);
  const entregues = Number(raw.pedidos_entregues ?? 0);
  const cancelados = Number(raw.pedidos_cancelados ?? 0);
  const totalPedidos =
    raw.total_pedidos !== undefined && raw.total_pedidos !== null
      ? Number(raw.total_pedidos)
      : pendentes + emRota + entregues + cancelados;

  return {
    vendedor_id: String(raw.vendedor_id ?? raw.id ?? ''),
    vendedor_nome: String(raw.vendedor_nome ?? raw.nome ?? 'Vendedor'),
    vendedor_ativo: isAtivo,
    ativo: isAtivo,
    mes_ref: String(raw.mes_ref ?? ''),
    total_pedidos: totalPedidos,
    pedidos_pendentes: pendentes,
    pedidos_em_rota: emRota,
    pedidos_entregues: entregues,
    pedidos_cancelados: cancelados,
    volume_total_vendas: Number(raw.volume_total_vendas ?? raw.total_vendas ?? 0),
    faixa_id: raw.faixa_id ? String(raw.faixa_id) : null,
    faixa_descricao: raw.faixa_descricao ? String(raw.faixa_descricao) : null,
    qtd_min:
      qtdMinRaw === null || qtdMinRaw === undefined ? null : Number(qtdMinRaw),
    qtd_max:
      qtdMaxRaw === null || qtdMaxRaw === undefined ? null : Number(qtdMaxRaw),
    valor_por_pedido: Number(raw.valor_por_pedido ?? 0),
    valor_comissao_total: Number(raw.valor_comissao_total ?? 0),
  };
}

function normalizeWeeklyCommissionRow(
  raw: Record<string, any>
): FinanceiroComissaoSemanal {
  const qtdMinRaw = raw.qtd_min ?? raw.faixa_qtd_min;
  const qtdMaxRaw = raw.qtd_max ?? raw.faixa_qtd_max;
  const isAtivo =
    raw.vendedor_ativo !== undefined && raw.vendedor_ativo !== null
      ? raw.vendedor_ativo !== false
      : raw.ativo !== false;

  const pendentes = Number(raw.pedidos_pendentes ?? 0);
  const emRota = Number(raw.pedidos_em_rota ?? 0);
  const entregues = Number(raw.pedidos_entregues ?? 0);
  const cancelados = Number(raw.pedidos_cancelados ?? 0);
  const totalPedidos =
    raw.total_pedidos !== undefined && raw.total_pedidos !== null
      ? Number(raw.total_pedidos)
      : pendentes + emRota + entregues + cancelados;

  const valorPorPedido = Number(raw.valor_por_pedido ?? 0);
  const valorComissaoTotal = Number(raw.valor_comissao_total ?? 0);
  const valorJaPago = Number(raw.valor_ja_pago ?? raw.total_ja_pago ?? 0);
  const saldoAReceber =
    raw.saldo_a_receber !== undefined && raw.saldo_a_receber !== null
      ? Math.max(0, Number(raw.saldo_a_receber))
      : Math.max(0, Number((valorComissaoTotal - valorJaPago).toFixed(2)));
  const ganhoProjetadoTotal =
    raw.ganho_projetado_total !== undefined && raw.ganho_projetado_total !== null
      ? Number(raw.ganho_projetado_total)
      : Math.max(
          valorComissaoTotal,
          Number(((entregues + pendentes + emRota) * valorPorPedido).toFixed(2))
        );

  const cicloInicio = String(raw.ciclo_inicio ?? '').slice(0, 10);
  const cicloFim = String(raw.ciclo_fim ?? '').slice(0, 10);
  const cicloChave = String(raw.ciclo_chave ?? (cicloInicio || ''));
  const cicloLabel =
    (raw.ciclo_label && String(raw.ciclo_label).trim()) ||
    (raw.periodo && String(raw.periodo).trim()) ||
    formatWeeklyCycleRange(cicloInicio, cicloFim, cicloChave);

  return {
    vendedor_id: String(raw.vendedor_id ?? raw.id ?? ''),
    vendedor_nome: String(raw.vendedor_nome ?? raw.nome ?? 'Vendedor'),
    vendedor_ativo: isAtivo,
    ativo: isAtivo,
    perfil: (raw.perfil ?? raw.vendedor_perfil ?? null) as TeamRole | null,
    tipo_chave_pix: raw.tipo_chave_pix ? String(raw.tipo_chave_pix) : null,
    chave_pix: raw.chave_pix ? String(raw.chave_pix) : null,
    ciclo_chave: cicloChave,
    ciclo_inicio: cicloInicio,
    ciclo_fim: cicloFim,
    ciclo_label: cicloLabel,
    total_pedidos: totalPedidos,
    pedidos_pendentes: pendentes,
    pedidos_em_rota: emRota,
    pedidos_entregues: entregues,
    pedidos_cancelados: cancelados,
    volume_total_vendas: Number(raw.volume_total_vendas ?? raw.total_vendas ?? 0),
    faixa_id: raw.faixa_id ? String(raw.faixa_id) : null,
    faixa_descricao: raw.faixa_descricao ? String(raw.faixa_descricao) : null,
    qtd_min:
      qtdMinRaw === null || qtdMinRaw === undefined ? null : Number(qtdMinRaw),
    qtd_max:
      qtdMaxRaw === null || qtdMaxRaw === undefined ? null : Number(qtdMaxRaw),
    valor_por_pedido: valorPorPedido,
    valor_comissao_total: valorComissaoTotal,
    valor_ja_pago: valorJaPago,
    saldo_a_receber: saldoAReceber,
    ganho_projetado_total: ganhoProjetadoTotal,
  };
}

function normalizePaymentRow(raw: Record<string, any>): ComissaoPagamento {
  const cicloInicio = raw.ciclo_inicio ? String(raw.ciclo_inicio).slice(0, 10) : null;
  const cicloFim = raw.ciclo_fim ? String(raw.ciclo_fim).slice(0, 10) : null;
  const cicloChave = String(raw.ciclo_chave ?? '');
  return {
    id: String(raw.id),
    created_at: String(raw.created_at ?? raw.pago_em ?? ''),
    vendedor_id: String(raw.vendedor_id ?? ''),
    ciclo_chave: cicloChave,
    ciclo_inicio: cicloInicio,
    ciclo_fim: cicloFim,
    ciclo_label:
      raw.ciclo_label ||
      (cicloInicio || cicloFim
        ? formatWeeklyCycleRange(cicloInicio, cicloFim, cicloChave)
        : cicloChave || null),
    qtd_pedidos_pagos:
      raw.qtd_pedidos_pagos !== undefined && raw.qtd_pedidos_pagos !== null
        ? Number(raw.qtd_pedidos_pagos)
        : raw.pedidos_pagos !== undefined && raw.pedidos_pagos !== null
          ? Number(raw.pedidos_pagos)
          : null,
    valor_pago: Number(raw.valor_pago ?? 0),
    comprovante_url: raw.comprovante_url ? String(raw.comprovante_url) : null,
    comprovante_nome: raw.comprovante_nome ? String(raw.comprovante_nome) : null,
    observacao: raw.observacao ? String(raw.observacao) : null,
    pago_em: raw.pago_em ? String(raw.pago_em) : null,
  };
}

export async function fetchComissaoFaixas(): Promise<
  CommissionApiResult<ComissaoFaixa[]>
> {
  try {
    const { data, error } = await supabase
      .from('comissao_faixas')
      .select('*')
      .order('qtd_min', { ascending: true });

    if (error) {
      return { ok: false, error: extractSupabaseError(error) };
    }

    return {
      ok: true,
      data: ((data || []) as Record<string, any>[]).map(normalizeFaixa),
    };
  } catch (err: any) {
    return {
      ok: false,
      error: extractSupabaseError(err, 'Erro ao carregar faixas de comissão.'),
    };
  }
}

export async function salvarComissaoFaixa(params: {
  id?: string | null;
  qtdMin: number;
  qtdMax: number | null;
  valorPorPedido: number;
}): Promise<CommissionApiResult<void>> {
  try {
    const { error } = await supabase.rpc('salvar_faixa_comissao', {
      p_id: params.id || null,
      p_qtd_min: params.qtdMin,
      p_qtd_max: params.qtdMax,
      p_valor_por_pedido: params.valorPorPedido,
    });

    if (error) {
      return { ok: false, error: extractSupabaseError(error) };
    }
    return { ok: true };
  } catch (err: any) {
    return {
      ok: false,
      error: extractSupabaseError(err, 'Erro ao salvar faixa de comissão.'),
    };
  }
}

export async function excluirComissaoFaixa(
  id: string
): Promise<CommissionApiResult<void>> {
  try {
    const { error } = await supabase
      .from('comissao_faixas')
      .delete()
      .eq('id', id);

    if (error) {
      return { ok: false, error: extractSupabaseError(error) };
    }
    return { ok: true };
  } catch (err: any) {
    return {
      ok: false,
      error: extractSupabaseError(err, 'Erro ao excluir faixa de comissão.'),
    };
  }
}

export async function fetchFinanceiroComissoesVendedores(
  mesRef: string
): Promise<CommissionApiResult<FinanceiroComissaoVendedor[]>> {
  try {
    const { data, error } = await supabase
      .from('financeiro_comissoes_vendedores')
      .select('*')
      .eq('mes_ref', mesRef);

    if (error) {
      return { ok: false, error: extractSupabaseError(error) };
    }

    const rows = ((data || []) as Record<string, any>[])
      .map(normalizeCommissionRow)
      .sort((a, b) => {
        if (a.ativo !== b.ativo) return a.ativo ? -1 : 1;
        if (b.pedidos_entregues !== a.pedidos_entregues) {
          return b.pedidos_entregues - a.pedidos_entregues;
        }
        return a.vendedor_nome.localeCompare(b.vendedor_nome);
      });

    return { ok: true, data: rows };
  } catch (err: any) {
    return {
      ok: false,
      error: extractSupabaseError(err, 'Erro ao carregar comissões dos vendedores.'),
    };
  }
}

export async function fetchFinanceiroComissoesSemanal(
  cicloChave?: string
): Promise<CommissionApiResult<FinanceiroComissaoSemanal[]>> {
  try {
    let query = supabase
      .from('financeiro_comissoes_semanal')
      .select('*')
      .order('ciclo_inicio', { ascending: false });

    if (cicloChave) {
      query = query.eq('ciclo_chave', cicloChave);
    }

    const [viewRes, teamRes] = await Promise.all([
      query,
      supabase
        .from('usuarios_equipe')
        .select('id, perfil, ativo, tipo_chave_pix, chave_pix'),
    ]);

    if (viewRes.error) {
      return { ok: false, error: extractSupabaseError(viewRes.error) };
    }

    const teamMap = new Map<
      string,
      {
        perfil: TeamRole;
        ativo: boolean;
        tipo_chave_pix: string | null;
        chave_pix: string | null;
      }
    >();

    if (!teamRes.error && teamRes.data) {
      for (const u of teamRes.data as Array<{
        id: string;
        perfil: TeamRole;
        ativo: boolean;
        tipo_chave_pix?: string | null;
        chave_pix?: string | null;
      }>) {
        teamMap.set(u.id, {
          perfil: u.perfil,
          ativo: u.ativo !== false,
          tipo_chave_pix: u.tipo_chave_pix ?? null,
          chave_pix: u.chave_pix ?? null,
        });
      }
    }

    const rows = ((viewRes.data || []) as Record<string, any>[])
      .map(normalizeWeeklyCommissionRow)
      .filter((row) => {
        // Nunca exibir entregadores ou admins na tabela de comissão de vendedores
        const teamMeta = teamMap.get(row.vendedor_id);
        const effectiveRole = teamMeta?.perfil ?? row.perfil;
        if (effectiveRole && effectiveRole !== 'vendedor') {
          return false;
        }
        return true;
      })
      .map((row) => {
        const teamMeta = teamMap.get(row.vendedor_id);
        if (!teamMeta) return row;
        return {
          ...row,
          perfil: teamMeta.perfil,
          tipo_chave_pix: row.tipo_chave_pix || teamMeta.tipo_chave_pix,
          chave_pix: row.chave_pix || teamMeta.chave_pix,
        };
      })
      .sort((a, b) => {
        const cycleCmp = (b.ciclo_inicio || '').localeCompare(a.ciclo_inicio || '');
        if (cycleCmp !== 0) return cycleCmp;
        if (a.ativo !== b.ativo) return a.ativo ? -1 : 1;
        if (b.pedidos_entregues !== a.pedidos_entregues) {
          return b.pedidos_entregues - a.pedidos_entregues;
        }
        return a.vendedor_nome.localeCompare(b.vendedor_nome, 'pt-BR');
      });

    return { ok: true, data: rows };
  } catch (err: any) {
    return {
      ok: false,
      error: extractSupabaseError(
        err,
        'Erro ao carregar ciclos semanais de comissões.'
      ),
    };
  }
}

export async function fetchSellerWeeklyCommissions(
  vendedorId: string
): Promise<CommissionApiResult<FinanceiroComissaoSemanal[]>> {
  try {
    const { data, error } = await supabase
      .from('financeiro_comissoes_semanal')
      .select('*')
      .eq('vendedor_id', vendedorId)
      .order('ciclo_inicio', { ascending: false });

    if (error) {
      return { ok: false, error: extractSupabaseError(error) };
    }

    const rows = ((data || []) as Record<string, any>[])
      .map(normalizeWeeklyCommissionRow)
      .sort((a, b) => (b.ciclo_inicio || '').localeCompare(a.ciclo_inicio || ''));

    return { ok: true, data: rows };
  } catch (err: any) {
    return {
      ok: false,
      error: extractSupabaseError(
        err,
        'Erro ao carregar seus ganhos semanais.'
      ),
    };
  }
}

export async function fetchSellerCommissionPayments(
  vendedorId: string
): Promise<CommissionApiResult<ComissaoPagamento[]>> {
  try {
    const { data, error } = await supabase
      .from('comissao_pagamentos')
      .select('*')
      .eq('vendedor_id', vendedorId)
      .order('created_at', { ascending: false });

    if (error) {
      return { ok: false, error: extractSupabaseError(error) };
    }

    return {
      ok: true,
      data: ((data || []) as Record<string, any>[]).map(normalizePaymentRow),
    };
  } catch (err: any) {
    return {
      ok: false,
      error: extractSupabaseError(
        err,
        'Erro ao carregar histórico de pagamentos de comissão.'
      ),
    };
  }
}

export async function uploadCommissionReceipt(params: {
  file: File;
  vendedorId: string;
  cicloChave: string;
}): Promise<CommissionApiResult<{ url: string; name: string }>> {
  try {
    const { file, vendedorId, cicloChave } = params;
    const cleanName = file.name
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-zA-Z0-9._-]/g, '_');
    const safeCycle = (cicloChave || 'ciclo').replace(/[^a-zA-Z0-9_-]/g, '_');
    const storagePath = `${vendedorId}/${safeCycle}/${Date.now()}_${cleanName}`;

    const { error: uploadErr } = await supabase.storage
      .from('comprovantes-comissao')
      .upload(storagePath, file, {
        cacheControl: '3600',
        upsert: true,
      });

    if (uploadErr) {
      return { ok: false, error: extractSupabaseError(uploadErr) };
    }

    const { data: pubData } = supabase.storage
      .from('comprovantes-comissao')
      .getPublicUrl(storagePath);

    return {
      ok: true,
      data: {
        url: pubData.publicUrl,
        name: file.name,
      },
    };
  } catch (err: any) {
    return {
      ok: false,
      error: extractSupabaseError(
        err,
        'Erro ao enviar comprovante para o Storage.'
      ),
    };
  }
}

export async function registrarPagamentoComissao(params: {
  vendedorId: string;
  cicloChave: string;
  valorPago: number;
  comprovanteUrl?: string | null;
  comprovanteNome?: string | null;
  observacao?: string | null;
}): Promise<CommissionApiResult<void>> {
  try {
    const { error } = await supabase.rpc('registrar_pagamento_comissao', {
      p_vendedor_id: params.vendedorId,
      p_ciclo_chave: params.cicloChave,
      p_valor_pago: Number(params.valorPago.toFixed(2)),
      p_comprovante_url: params.comprovanteUrl || null,
      p_comprovante_nome: params.comprovanteNome || null,
      p_observacao: params.observacao?.trim() || null,
    });

    if (error) {
      return { ok: false, error: extractSupabaseError(error) };
    }

    return { ok: true };
  } catch (err: any) {
    return {
      ok: false,
      error: extractSupabaseError(
        err,
        'Erro ao registrar pagamento da comissão.'
      ),
    };
  }
}

export async function updateSellerPixKey(params: {
  vendedorId: string;
  tipoChavePix: string;
  chavePix: string;
}): Promise<CommissionApiResult<void>> {
  try {
    const cleanKey = params.chavePix.trim();
    const { error } = await supabase
      .from('usuarios_equipe')
      .update({
        tipo_chave_pix: cleanKey ? params.tipoChavePix.trim() || null : null,
        chave_pix: cleanKey || null,
      })
      .eq('id', params.vendedorId);

    if (error) {
      return { ok: false, error: extractSupabaseError(error) };
    }

    return { ok: true };
  } catch (err: any) {
    return {
      ok: false,
      error: extractSupabaseError(err, 'Erro ao atualizar sua chave Pix.'),
    };
  }
}

export async function fetchActiveSellers(): Promise<
  CommissionApiResult<Array<{ id: string; nome: string }>>
> {
  try {
    const { data, error } = await supabase
      .from('usuarios_equipe')
      .select('id, nome')
      .eq('perfil', 'vendedor')
      .eq('ativo', true)
      .order('nome', { ascending: true });

    if (error) {
      return { ok: false, error: extractSupabaseError(error) };
    }

    return {
      ok: true,
      data: (data || []) as Array<{ id: string; nome: string }>,
    };
  } catch (err: any) {
    return {
      ok: false,
      error: extractSupabaseError(err, 'Erro ao carregar vendedores ativos.'),
    };
  }
}

function normalizeRoiRow(raw: Record<string, any>): FinanceiroRoiVendedor {
  return {
    mes_ref: String(raw.mes_ref ?? ''),
    vendedor_id: String(raw.vendedor_id ?? raw.id ?? ''),
    vendedor_nome: raw.vendedor_nome ? String(raw.vendedor_nome) : null,
    total_investido_anuncios: Number(raw.total_investido_anuncios ?? 0),
    qtd_aportes: Number(raw.qtd_aportes ?? 0),
    pedidos_entregues:
      raw.pedidos_entregues !== undefined && raw.pedidos_entregues !== null
        ? Number(raw.pedidos_entregues)
        : undefined,
    custo_por_pedido_anuncio: Number(raw.custo_por_pedido_anuncio ?? 0),
    total_comissao: Number(raw.total_comissao ?? raw.valor_comissao_total ?? 0),
    faturamento_produtos:
      raw.faturamento_produtos !== undefined && raw.faturamento_produtos !== null
        ? Number(raw.faturamento_produtos)
        : undefined,
    custo_produtos:
      raw.custo_produtos !== undefined && raw.custo_produtos !== null
        ? Number(raw.custo_produtos)
        : undefined,
    lucro_liquido_vendedor: Number(raw.lucro_liquido_vendedor ?? 0),
  };
}

export async function fetchFinanceiroRoiVendedores(
  mesRef: string
): Promise<CommissionApiResult<FinanceiroRoiVendedor[]>> {
  try {
    const { data, error } = await supabase
      .from('financeiro_roi_vendedores')
      .select('*')
      .eq('mes_ref', mesRef);

    if (error) {
      return { ok: false, error: extractSupabaseError(error) };
    }

    return {
      ok: true,
      data: ((data || []) as Record<string, any>[]).map(normalizeRoiRow),
    };
  } catch (err: any) {
    return {
      ok: false,
      error: extractSupabaseError(err, 'Erro ao carregar ROI dos vendedores.'),
    };
  }
}

export async function fetchVendedorAnuncios(options?: {
  mesRef?: string;
  vendedorId?: string;
}): Promise<CommissionApiResult<VendedorAnuncio[]>> {
  try {
    let query = supabase
      .from('vendedor_anuncios')
      .select('*')
      .order('data_aporte', { ascending: false })
      .order('created_at', { ascending: false });

    if (options?.vendedorId && options.vendedorId !== 'todos') {
      query = query.eq('vendedor_id', options.vendedorId);
    }

    if (options?.mesRef && /^\d{4}-\d{2}$/.test(options.mesRef)) {
      const [y, m] = options.mesRef.split('-').map(Number);
      const start = `${options.mesRef}-01`;
      const lastDay = new Date(y, m, 0).getDate();
      const end = `${options.mesRef}-${String(lastDay).padStart(2, '0')}`;
      query = query.gte('data_aporte', start).lte('data_aporte', end);
    }

    const { data, error } = await query;

    if (error) {
      return { ok: false, error: extractSupabaseError(error) };
    }

    const rows: VendedorAnuncio[] = ((data || []) as Record<string, any>[]).map((r) => ({
      id: String(r.id),
      created_at: String(r.created_at ?? ''),
      vendedor_id: String(r.vendedor_id ?? ''),
      vendedor_nome: String(r.vendedor_nome ?? 'Vendedor'),
      valor: Number(r.valor ?? 0),
      data_aporte: String(r.data_aporte ?? '').slice(0, 10),
      plataforma: String(r.plataforma ?? 'Outro'),
      observacao: r.observacao ? String(r.observacao) : null,
    }));

    return { ok: true, data: rows };
  } catch (err: any) {
    return {
      ok: false,
      error: extractSupabaseError(err, 'Erro ao carregar aportes de anúncios.'),
    };
  }
}

export async function createVendedorAnuncio(params: {
  vendedorId: string;
  vendedorNome: string;
  valor: number;
  dataAporte: string;
  plataforma: string;
  observacao?: string | null;
}): Promise<CommissionApiResult<void>> {
  try {
    const cleanVal = Number((Number(params.valor) || 0).toFixed(2));
    if (cleanVal <= 0) {
      return {
        ok: false,
        error: { message: 'Informe um valor de aporte maior que zero.', details: null },
      };
    }

    const { error } = await supabase.from('vendedor_anuncios').insert([
      {
        vendedor_id: params.vendedorId,
        vendedor_nome: params.vendedorNome,
        valor: cleanVal,
        data_aporte: params.dataAporte || todayISO(),
        plataforma: params.plataforma.trim() || 'Meta / Instagram',
        observacao: params.observacao?.trim() || null,
      },
    ]);

    if (error) {
      return { ok: false, error: extractSupabaseError(error) };
    }

    return { ok: true };
  } catch (err: any) {
    return {
      ok: false,
      error: extractSupabaseError(err, 'Erro ao lançar aporte de anúncio.'),
    };
  }
}

export async function deleteVendedorAnuncio(
  id: string
): Promise<CommissionApiResult<void>> {
  try {
    const { error } = await supabase
      .from('vendedor_anuncios')
      .delete()
      .eq('id', id);

    if (error) {
      return { ok: false, error: extractSupabaseError(error) };
    }

    return { ok: true };
  } catch (err: any) {
    return {
      ok: false,
      error: extractSupabaseError(err, 'Erro ao excluir aporte de anúncio.'),
    };
  }
}

