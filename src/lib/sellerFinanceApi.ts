import { extractSupabaseError, SupabaseErrorState } from '../components/SupabaseErrorAlert';
import { ComissaoFaixa } from '../types/gema';
import { extractLocalISODate } from './format';
import { getHojeServidorISO, SERVER_TIME_TIMEZONE } from './serverTime';
import { supabase } from './supabase';
import { getActiveEmpresaId } from './empresaTenant';

export type SellerLedgerType = 'comissao' | 'adiantamento' | 'bonus' | 'estorno';

export interface SellerLedgerEntry {
  id: string;
  vendedor_id: string;
  vendedor_nome?: string | null;
  tipo: SellerLedgerType;
  descricao: string;
  valor: number;
  data_lancamento: string;
  forma_pagamento: string | null;
  observacao: string | null;
  created_at?: string;
}

export interface SellerFinanceSummaryRow {
  vendedor_id: string;
  vendedor_nome?: string | null;
  total_comissoes_pagas: number;
  total_adiantamentos: number;
  total_bonus: number;
  total_estornos: number;
  total_ja_recebido: number;
  qtd_lancamentos?: number;
}

export interface SellerFinanceApiResult<T> {
  ok: boolean;
  data?: T;
  source?: 'vw_resumo_financeiro_vendedor' | 'vendedor_financeiro_lancamentos' | 'empty';
  error?: SupabaseErrorState;
}

export const SELLER_LEDGER_TYPE_META: Record<
  SellerLedgerType,
  {
    label: string;
    shortLabel: string;
    isDeduction: boolean;
    tone: 'emerald' | 'amber' | 'indigo' | 'rose';
    defaultDescription: string;
  }
> = {
  comissao: {
    label: 'Comissão',
    shortLabel: 'Comissão',
    isDeduction: false,
    tone: 'emerald',
    defaultDescription: 'Pagamento de comissão semanal',
  },
  adiantamento: {
    label: 'Adiantamento',
    shortLabel: 'Adiant.',
    isDeduction: false,
    tone: 'amber',
    defaultDescription: 'Adiantamento de comissão',
  },
  bonus: {
    label: 'Bônus',
    shortLabel: 'Bônus',
    isDeduction: false,
    tone: 'indigo',
    defaultDescription: 'Bônus por desempenho',
  },
  estorno: {
    label: 'Estorno',
    shortLabel: 'Estorno',
    isDeduction: true,
    tone: 'rose',
    defaultDescription: 'Estorno / ajuste de lançamento',
  },
};

export const SELLER_PAYMENT_METHODS = [
  'Pix',
  'Dinheiro',
  'Transferência',
  'Outro',
] as const;

export interface SellerLevelSpec {
  level: number;
  label: string;
  qtdMin: number;
  qtdMax: number | null;
  rangeLabel: string;
  valorPorPedido: number;
}

export const DEFAULT_SELLER_LEVELS: SellerLevelSpec[] = [
  {
    level: 1,
    label: 'Nível 1',
    qtdMin: 1,
    qtdMax: 10,
    rangeLabel: '1 a 10 pedidos',
    valorPorPedido: 10,
  },
  {
    level: 2,
    label: 'Nível 2',
    qtdMin: 11,
    qtdMax: 20,
    rangeLabel: '11 a 20 pedidos',
    valorPorPedido: 12,
  },
  {
    level: 3,
    label: 'Nível 3',
    qtdMin: 21,
    qtdMax: 25,
    rangeLabel: '21 a 25 pedidos',
    valorPorPedido: 15,
  },
  {
    level: 4,
    label: 'Nível 4',
    qtdMin: 26,
    qtdMax: null,
    rangeLabel: '26+ pedidos',
    valorPorPedido: 18,
  },
];

export function buildSellerLevelLadder(faixas?: ComissaoFaixa[]): SellerLevelSpec[] {
  if (!faixas || faixas.length === 0) {
    return DEFAULT_SELLER_LEVELS;
  }
  const sorted = [...faixas].sort((a, b) => a.qtd_min - b.qtd_min);
  return sorted.map((f, idx) => ({
    level: idx + 1,
    label: `Nível ${idx + 1}`,
    qtdMin: Number(f.qtd_min),
    qtdMax:
      f.qtd_max === null || f.qtd_max === undefined ? null : Number(f.qtd_max),
    rangeLabel:
      f.qtd_max === null || f.qtd_max === undefined
        ? `${f.qtd_min}+ pedidos`
        : `${f.qtd_min} a ${f.qtd_max} pedidos`,
    valorPorPedido: Number(f.valor_por_pedido) || 0,
  }));
}

export interface SellerLevelProgress {
  levels: SellerLevelSpec[];
  currentLevel: SellerLevelSpec | null;
  displayLevelNumber: number;
  displayLevelLabel: string;
  nextLevel: SellerLevelSpec | null;
  pedidosFaltantes: number;
  progressPercent: number;
  valorPorPedidoAtual: number;
  comissaoEstimada: number;
}

export function computeSellerLevelProgress(
  deliveredCount: number,
  faixas?: ComissaoFaixa[]
): SellerLevelProgress {
  const levels = buildSellerLevelLadder(faixas);
  const count = Math.max(0, Math.floor(Number(deliveredCount) || 0));

  const currentLevel =
    levels.find(
      (lv) => count >= lv.qtdMin && (lv.qtdMax === null || count <= lv.qtdMax)
    ) || null;

  const nextLevel = levels.find((lv) => lv.qtdMin > count) || null;
  const pedidosFaltantes = nextLevel ? Math.max(0, nextLevel.qtdMin - count) : 0;

  const targetCount = nextLevel ? nextLevel.qtdMin : currentLevel?.qtdMin || 1;
  const baseCount = currentLevel ? currentLevel.qtdMin - 1 : 0;
  const rawProgress = nextLevel
    ? count <= 0
      ? 0
      : ((count - baseCount) / Math.max(1, targetCount - baseCount)) * 100
    : count > 0
      ? 100
      : 0;
  const progressPercent = Math.max(0, Math.min(100, Math.round(rawProgress)));

  const valorPorPedidoAtual = currentLevel ? currentLevel.valorPorPedido : 0;
  const comissaoEstimada = Number((count * valorPorPedidoAtual).toFixed(2));

  return {
    levels,
    currentLevel,
    displayLevelNumber: currentLevel ? currentLevel.level : 0,
    displayLevelLabel: currentLevel ? currentLevel.label : 'Iniciando',
    nextLevel,
    pedidosFaltantes,
    progressPercent,
    valorPorPedidoAtual,
    comissaoEstimada,
  };
}

/**
 * Date range helpers strictly anchored in America/Sao_Paulo timezone.
 */
function formatDateISOInSP(date: Date): string {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: SERVER_TIME_TIMEZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  const y = parts.find((p) => p.type === 'year')?.value || '1970';
  const m = parts.find((p) => p.type === 'month')?.value || '01';
  const d = parts.find((p) => p.type === 'day')?.value || '01';
  return `${y}-${m}-${d}`;
}

export function getPeriodRangeSP(period: 'dia' | 'semana' | 'mes'): {
  start: string;
  end: string;
  label: string;
} {
  const todayISO = getHojeServidorISO();
  const [y, m, d] = todayISO.split('-').map(Number);
  const noonUTC = new Date(Date.UTC(y, m - 1, d, 15, 0, 0));

  if (period === 'dia') {
    return {
      start: todayISO,
      end: todayISO,
      label: 'Hoje',
    };
  }

  if (period === 'semana') {
    // Monday (1) → Sunday (7)
    const jsDay = noonUTC.getUTCDay(); // 0=Sun ... 6=Sat
    const diffToMonday = jsDay === 0 ? -6 : 1 - jsDay;
    const monday = new Date(noonUTC);
    monday.setUTCDate(noonUTC.getUTCDate() + diffToMonday);
    const sunday = new Date(monday);
    sunday.setUTCDate(monday.getUTCDate() + 6);

    const start = formatDateISOInSP(monday);
    const end = formatDateISOInSP(sunday);
    const sParts = start.split('-');
    const eParts = end.split('-');
    return {
      start,
      end,
      label: `${sParts[2]}/${sParts[1]} a ${eParts[2]}/${eParts[1]}`,
    };
  }

  // Month (1st → last day of current month in America/Sao_Paulo)
  const lastDay = new Date(Date.UTC(y, m, 0, 15, 0, 0));
  const start = `${String(y)}-${String(m).padStart(2, '0')}-01`;
  const end = formatDateISOInSP(lastDay);
  const monthName = new Intl.DateTimeFormat('pt-BR', {
    timeZone: SERVER_TIME_TIMEZONE,
    month: 'long',
  }).format(noonUTC);
  return {
    start,
    end,
    label: monthName.charAt(0).toUpperCase() + monthName.slice(1),
  };
}

export function normalizeLedgerType(raw: unknown): SellerLedgerType {
  const val = String(raw || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .toLowerCase();
  if (val.includes('adiant')) return 'adiantamento';
  if (val.includes('bon')) return 'bonus';
  if (val.includes('estorn')) return 'estorno';
  return 'comissao';
}

function normalizeLedgerRow(raw: Record<string, any>): SellerLedgerEntry {
  return {
    id: String(raw.id || ''),
    vendedor_id: String(raw.vendedor_id || ''),
    vendedor_nome: raw.vendedor_nome ? String(raw.vendedor_nome) : null,
    tipo: normalizeLedgerType(raw.tipo),
    descricao: String(raw.descricao || '').trim() || SELLER_LEDGER_TYPE_META[normalizeLedgerType(raw.tipo)].defaultDescription,
    valor: Math.abs(Number(raw.valor ?? 0)),
    data_lancamento:
      extractLocalISODate(raw.data_lancamento) ||
      extractLocalISODate(raw.created_at) ||
      getHojeServidorISO(),
    forma_pagamento: raw.forma_pagamento ? String(raw.forma_pagamento) : null,
    observacao: raw.observacao ? String(raw.observacao) : null,
    created_at: raw.created_at ? String(raw.created_at) : undefined,
  };
}

function normalizeSummaryRow(raw: Record<string, any>): SellerFinanceSummaryRow {
  const comissoes = Number(raw.total_comissoes_pagas ?? raw.total_comissoes ?? 0);
  const adiantamentos = Number(raw.total_adiantamentos ?? 0);
  const bonus = Number(raw.total_bonus ?? 0);
  const estornos = Math.abs(Number(raw.total_estornos ?? 0));
  const computedTotal = Number((comissoes + adiantamentos + bonus - estornos).toFixed(2));
  const viewTotal =
    raw.total_ja_recebido !== undefined && raw.total_ja_recebido !== null
      ? Number(raw.total_ja_recebido)
      : computedTotal;

  return {
    vendedor_id: String(raw.vendedor_id ?? raw.id ?? ''),
    vendedor_nome: raw.vendedor_nome ? String(raw.vendedor_nome) : null,
    total_comissoes_pagas: comissoes,
    total_adiantamentos: adiantamentos,
    total_bonus: bonus,
    total_estornos: estornos,
    total_ja_recebido: viewTotal,
    qtd_lancamentos:
      raw.qtd_lancamentos !== undefined && raw.qtd_lancamentos !== null
        ? Number(raw.qtd_lancamentos)
        : undefined,
  };
}

export function emptySellerFinanceSummary(vendedorId: string): SellerFinanceSummaryRow {
  return {
    vendedor_id: vendedorId,
    total_comissoes_pagas: 0,
    total_adiantamentos: 0,
    total_bonus: 0,
    total_estornos: 0,
    total_ja_recebido: 0,
    qtd_lancamentos: 0,
  };
}

export function aggregateSummaryFromEntries(
  entries: SellerLedgerEntry[]
): Map<string, SellerFinanceSummaryRow> {
  const map = new Map<string, SellerFinanceSummaryRow>();
  for (const e of entries) {
    let row = map.get(e.vendedor_id);
    if (!row) {
      row = emptySellerFinanceSummary(e.vendedor_id);
      row.vendedor_nome = e.vendedor_nome || null;
      map.set(e.vendedor_id, row);
    }
    row.qtd_lancamentos = (row.qtd_lancamentos || 0) + 1;
    const val = Math.abs(Number(e.valor) || 0);
    if (e.tipo === 'comissao') row.total_comissoes_pagas += val;
    else if (e.tipo === 'adiantamento') row.total_adiantamentos += val;
    else if (e.tipo === 'bonus') row.total_bonus += val;
    else if (e.tipo === 'estorno') row.total_estornos += val;
  }
  for (const row of map.values()) {
    row.total_comissoes_pagas = Number(row.total_comissoes_pagas.toFixed(2));
    row.total_adiantamentos = Number(row.total_adiantamentos.toFixed(2));
    row.total_bonus = Number(row.total_bonus.toFixed(2));
    row.total_estornos = Number(row.total_estornos.toFixed(2));
    row.total_ja_recebido = Number(
      (
        row.total_comissoes_pagas +
        row.total_adiantamentos +
        row.total_bonus -
        row.total_estornos
      ).toFixed(2)
    );
  }
  return map;
}

export async function fetchLancamentosFinanceirosVendedor(
  vendedorId?: string | null,
  empresaIdOverride?: string | null
): Promise<SellerFinanceApiResult<SellerLedgerEntry[]>> {
  try {
    const empId = empresaIdOverride || getActiveEmpresaId();
    if (!empId) {
      return { ok: true, source: 'empty', data: [] };
    }

    let query = supabase
      .from('vendedor_financeiro_lancamentos')
      .select('*')
      .eq('empresa_id', empId)
      .order('data_lancamento', { ascending: false })
      .order('created_at', { ascending: false })
      .limit(500);

    if (vendedorId) {
      query = query.eq('vendedor_id', vendedorId);
    }

    const { data, error } = await query;
    if (error) {
      return { ok: false, error: extractSupabaseError(error) };
    }

    return {
      ok: true,
      source: 'vendedor_financeiro_lancamentos',
      data: ((data || []) as Record<string, any>[]).map(normalizeLedgerRow),
    };
  } catch (err: any) {
    return {
      ok: false,
      error: extractSupabaseError(
        err,
        'Erro ao carregar lançamentos financeiros do vendedor.'
      ),
    };
  }
}

export async function fetchResumoFinanceiroVendedor(
  vendedorId?: string | null,
  empresaIdOverride?: string | null
): Promise<SellerFinanceApiResult<SellerFinanceSummaryRow[]>> {
  try {
    const empId = empresaIdOverride || getActiveEmpresaId();
    if (!empId) {
      return { ok: true, source: 'empty', data: [] };
    }

    let query = supabase
      .from('vw_resumo_financeiro_vendedor')
      .select('*')
      .eq('empresa_id', empId);
    if (vendedorId) {
      query = query.eq('vendedor_id', vendedorId);
    }

    const { data, error } = await query;
    if (!error && data) {
      const rows = (data as Record<string, any>[]).map(normalizeSummaryRow);
      return {
        ok: true,
        source: 'vw_resumo_financeiro_vendedor',
        data: rows,
      };
    }

    // Fallback: compute directly from vendedor_financeiro_lancamentos (strictly scoped)
    const ledgerRes = await fetchLancamentosFinanceirosVendedor(vendedorId, empId);
    if (!ledgerRes.ok) {
      return {
        ok: false,
        error: ledgerRes.error || (error ? extractSupabaseError(error) : undefined),
      };
    }
    const aggregated = Array.from(
      aggregateSummaryFromEntries(ledgerRes.data || []).values()
    );
    return {
      ok: true,
      source: 'vendedor_financeiro_lancamentos',
      data: aggregated,
    };
  } catch (err: any) {
    return {
      ok: false,
      error: extractSupabaseError(
        err,
        'Erro ao carregar resumo financeiro do vendedor.'
      ),
    };
  }
}

export async function criarLancamentoFinanceiroVendedor(params: {
  vendedorId: string;
  tipo: SellerLedgerType;
  descricao: string;
  valor: number;
  dataLancamento: string;
  formaPagamento?: string | null;
  observacao?: string | null;
}): Promise<SellerFinanceApiResult<SellerLedgerEntry>> {
  try {
    const cleanVal = Number(Math.abs(params.valor).toFixed(2));
    if (!params.vendedorId) {
      return { ok: false, error: { message: 'Selecione um vendedor.' } };
    }
    if (!Number.isFinite(cleanVal) || cleanVal <= 0) {
      return { ok: false, error: { message: 'Informe um valor maior que zero.' } };
    }

    const empId = getActiveEmpresaId();
    const payload = {
      ...(empId ? { empresa_id: empId } : {}),
      vendedor_id: params.vendedorId,
      tipo: params.tipo,
      descricao:
        params.descricao.trim() ||
        SELLER_LEDGER_TYPE_META[params.tipo].defaultDescription,
      valor: cleanVal,
      data_lancamento: params.dataLancamento || getHojeServidorISO(),
      forma_pagamento: params.formaPagamento?.trim() || 'Pix',
      observacao: params.observacao?.trim() || null,
    };

    const { data, error } = await supabase
      .from('vendedor_financeiro_lancamentos')
      .insert(payload)
      .select('*')
      .single();

    if (error) {
      return { ok: false, error: extractSupabaseError(error) };
    }

    return {
      ok: true,
      data: normalizeLedgerRow((data || payload) as Record<string, any>),
    };
  } catch (err: any) {
    return {
      ok: false,
      error: extractSupabaseError(
        err,
        'Erro ao registrar lançamento financeiro do vendedor.'
      ),
    };
  }
}

export async function excluirLancamentoFinanceiroVendedor(
  id: string
): Promise<SellerFinanceApiResult<void>> {
  try {
    const empId = getActiveEmpresaId();
    let delQuery = supabase
      .from('vendedor_financeiro_lancamentos')
      .delete()
      .eq('id', id);
    if (empId) {
      delQuery = delQuery.eq('empresa_id', empId);
    }
    const { error } = await delQuery;
    if (error) {
      return { ok: false, error: extractSupabaseError(error) };
    }
    return { ok: true };
  } catch (err: any) {
    return {
      ok: false,
      error: extractSupabaseError(
        err,
        'Erro ao excluir lançamento financeiro do vendedor.'
      ),
    };
  }
}
