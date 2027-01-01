import { extractSupabaseError, SupabaseErrorState } from '../components/SupabaseErrorAlert';
import {
  ComissaoFaixa,
  ComissaoPagamento,
  CommissionCountedOrder,
  FinanceiroComissaoSemanal,
  FinanceiroComissaoVendedor,
  FinanceiroRoiVendedor,
  OrderStatus,
  PaymentMethod,
  PaymentStatus,
  TeamRole,
  VendedorAnuncio,
} from '../types/gema';
import {
  extractLocalISODate,
  formatarDataBR,
  getHojeLocalISO,
  getOrderEffectiveDateISO,
} from './format';
import { supabase } from './supabase';
import { getActiveEmpresaId } from './empresaTenant';
import { getAgoraServidor } from './serverTime';

export interface CommissionApiResult<T> {
  ok: boolean;
  data?: T;
  error?: SupabaseErrorState;
}

export function currentMonthISO(): string {
  return getHojeLocalISO().slice(0, 7);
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
  const baseStr = extractLocalISODate(refDateISO) || getHojeLocalISO();
  const [y, m, d] = baseStr.split('-').map(Number);
  const base =
    y && m && d ? new Date(y, m - 1, d, 12, 0, 0) : getAgoraServidor();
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
  const startStr = extractLocalISODate(inicio);
  const endStr = extractLocalISODate(fim);
  if (startStr && endStr) {
    const startShort = formatarDataBR(startStr).slice(0, 5);
    const endFull = formatarDataBR(endStr);
    return `Qui ${startShort} → Qua ${endFull}`;
  }
  if (startStr) {
    return `Início ${formatarDataBR(startStr)}`;
  }
  return fallbackKey || 'Ciclo Semanal';
}

export function isCycleClosed(cicloFim?: string | null): boolean {
  const endStr = extractLocalISODate(cicloFim);
  if (!endStr) return false;
  return endStr < getHojeLocalISO();
}

export function isCurrentWeeklyCycle(
  cicloInicio?: string | null,
  cicloFim?: string | null
): boolean {
  const startStr = extractLocalISODate(cicloInicio);
  const endStr = extractLocalISODate(cicloFim);
  if (!startStr || !endStr) return false;
  const today = getHojeLocalISO();
  return today >= startStr && today <= endStr;
}

export function normalizeSellerName(value?: string | null): string {
  return String(value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .replace(/\s+/g, ' ')
    .toLowerCase();
}

function getSellerFirstName(fullName?: string | null): string {
  const norm = normalizeSellerName(fullName);
  if (!norm) return '';
  return norm.split(' ')[0] || '';
}

export function resolveCommissionOrderDateISO(order: {
  status?: string | null;
  data_entrega?: string | null;
  entregue_em?: string | null;
  updated_at?: string | null;
  created_at?: string | null;
}): string {
  return getOrderEffectiveDateISO(order);
}

export function matchOrderSeller<T extends { id: string; nome: string }>(
  order: { vendedor_id?: string | null; vendedor_nome?: string | null },
  sellers: T[]
): { seller: T; matchedBy: 'id' | 'nome' } | null {
  const orderSellerId = String(order.vendedor_id || '').trim();
  if (orderSellerId) {
    const byId = sellers.find((s) => s.id === orderSellerId);
    return byId ? { seller: byId, matchedBy: 'id' } : null;
  }

  const orderName = normalizeSellerName(order.vendedor_nome);
  if (!orderName) return null;

  // 1. Exact normalized full name match
  const exactFull = sellers.find(
    (s) => normalizeSellerName(s.nome) === orderName
  );
  if (exactFull) return { seller: exactFull, matchedBy: 'nome' };

  // 2. Match against seller's first name (e.g. pedido.vendedor_nome = "Yesmin", vendedor.nome = "Yesmin Silva")
  const byFirst = sellers.find((s) => {
    const first = getSellerFirstName(s.nome);
    return Boolean(first) && first === orderName;
  });
  if (byFirst) return { seller: byFirst, matchedBy: 'nome' };

  // 3. Fallback when order stores full name and seller profile only stores first name
  const orderFirst = getSellerFirstName(orderName);
  if (orderFirst) {
    const byReverseFirst = sellers.find((s) => {
      const sellerNorm = normalizeSellerName(s.nome);
      return Boolean(sellerNorm) && sellerNorm === orderFirst;
    });
    if (byReverseFirst) return { seller: byReverseFirst, matchedBy: 'nome' };
  }

  return null;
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

export async function fetchComissaoFaixas(
  empresaIdOverride?: string | null
): Promise<CommissionApiResult<ComissaoFaixa[]>> {
  try {
    const activeEmpresaId = empresaIdOverride || getActiveEmpresaId();
    if (!activeEmpresaId) {
      return { ok: true, data: [] };
    }

    const { data, error } = await supabase
      .from('comissao_faixas')
      .select('*')
      .eq('empresa_id', activeEmpresaId)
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

interface RawSellerRecord {
  id: string;
  nome: string;
  perfil: TeamRole;
  ativo: boolean;
  tipo_chave_pix: string | null;
  chave_pix: string | null;
}

interface RawOrderRecord {
  id: string;
  cliente_nome?: string | null;
  vendedor_id?: string | null;
  vendedor_nome?: string | null;
  status: OrderStatus;
  status_pagamento?: PaymentStatus | null;
  forma_pagamento?: PaymentMethod | null;
  valor_produtos?: number | null;
  taxa_entrega?: number | null;
  valor_total?: number | null;
  custo_total_produtos?: number | null;
  lucro_estimado?: number | null;
  data_entrega?: string | null;
  entregue_em?: string | null;
  updated_at?: string | null;
  created_at?: string | null;
}

function toCountedOrder(
  order: RawOrderRecord,
  refDate: string,
  matchedBy: 'id' | 'nome'
): CommissionCountedOrder {
  return {
    id: String(order.id),
    cliente_nome: String(order.cliente_nome || 'Cliente'),
    data_referencia: refDate,
    valor_total: Number(order.valor_total ?? 0),
    status: order.status,
    status_pagamento: order.status_pagamento ?? null,
    forma_pagamento: order.forma_pagamento ?? null,
    vendedor_id: order.vendedor_id ?? null,
    vendedor_nome: order.vendedor_nome ?? null,
    matched_by: matchedBy,
  };
}

function sortCountedOrders(
  list: CommissionCountedOrder[]
): CommissionCountedOrder[] {
  return [...list].sort((a, b) => {
    const dateCmp = (b.data_referencia || '').localeCompare(a.data_referencia || '');
    if (dateCmp !== 0) return dateCmp;
    return a.cliente_nome.localeCompare(b.cliente_nome, 'pt-BR');
  });
}

async function fetchOrdersFromViewOrTable(
  limit = 3000,
  empresaIdOverride?: string | null
) {
  const activeEmpresaId = empresaIdOverride || getActiveEmpresaId();
  if (!activeEmpresaId) {
    return { data: [], error: null };
  }

  const viewAttempt = await supabase
    .from('vw_pedidos_completos')
    .select('*')
    .eq('empresa_id', activeEmpresaId)
    .order('created_at', { ascending: false })
    .limit(limit);

  if (!viewAttempt.error) {
    return viewAttempt;
  }

  return supabase
    .from('pedidos')
    .select('*')
    .eq('empresa_id', activeEmpresaId)
    .order('created_at', { ascending: false })
    .limit(limit);
}

export async function fetchFinanceiroComissoesVendedores(
  mesRef: string,
  empresaIdOverride?: string | null
): Promise<CommissionApiResult<FinanceiroComissaoVendedor[]>> {
  try {
    const activeEmpresaId = empresaIdOverride || getActiveEmpresaId();
    if (!activeEmpresaId) {
      return { ok: true, data: [] };
    }

    const [teamRes, ordersRes, faixasRes] = await Promise.all([
      supabase
        .from('usuarios_equipe')
        .select('id, nome, perfil, ativo, tipo_chave_pix, chave_pix')
        .eq('empresa_id', activeEmpresaId),
      fetchOrdersFromViewOrTable(3000, activeEmpresaId),
      supabase
        .from('comissao_faixas')
        .select('*')
        .eq('empresa_id', activeEmpresaId)
        .order('qtd_min', { ascending: true }),
    ]);

    if (ordersRes.error) {
      return { ok: false, error: extractSupabaseError(ordersRes.error) };
    }
    if (teamRes.error) {
      return { ok: false, error: extractSupabaseError(teamRes.error) };
    }

    const sellers: RawSellerRecord[] = (
      (teamRes.data || []) as Record<string, any>[]
    )
      .filter((u) => u.perfil === 'vendedor')
      .map((u) => ({
        id: String(u.id),
        nome: String(u.nome || 'Vendedor'),
        perfil: u.perfil as TeamRole,
        ativo: u.ativo !== false,
        tipo_chave_pix: u.tipo_chave_pix ? String(u.tipo_chave_pix) : null,
        chave_pix: u.chave_pix ? String(u.chave_pix) : null,
      }));

    const faixas = faixasRes.error
      ? []
      : ((faixasRes.data || []) as Record<string, any>[]).map(normalizeFaixa);

    const bucketMap = new Map<
      string,
      {
        seller: RawSellerRecord;
        pendentes: number;
        emRota: number;
        entregues: number;
        cancelados: number;
        volumeTotal: number;
        countedOrders: CommissionCountedOrder[];
      }
    >();

    for (const s of sellers) {
      if (s.ativo) {
        bucketMap.set(s.id, {
          seller: s,
          pendentes: 0,
          emRota: 0,
          entregues: 0,
          cancelados: 0,
          volumeTotal: 0,
          countedOrders: [],
        });
      }
    }

    for (const rawOrder of (ordersRes.data || []) as RawOrderRecord[]) {
      const refDate = resolveCommissionOrderDateISO(rawOrder);
      if (refDate.slice(0, 7) !== mesRef) continue;

      const matched = matchOrderSeller(rawOrder, sellers);
      if (!matched) continue;

      let bucket = bucketMap.get(matched.seller.id);
      if (!bucket) {
        bucket = {
          seller: matched.seller,
          pendentes: 0,
          emRota: 0,
          entregues: 0,
          cancelados: 0,
          volumeTotal: 0,
          countedOrders: [],
        };
        bucketMap.set(matched.seller.id, bucket);
      }

      if (rawOrder.status === 'pendente') {
        bucket.pendentes += 1;
      } else if (rawOrder.status === 'em_rota' || rawOrder.status === 'proxima') {
        bucket.emRota += 1;
      } else if (rawOrder.status === 'cancelado') {
        bucket.cancelados += 1;
      } else if (rawOrder.status === 'entregue') {
        // Pontua 100% dos pedidos entregues (inclusive fiado/pendente pagamento)
        bucket.entregues += 1;
        bucket.volumeTotal += Number(rawOrder.valor_total ?? 0);
        bucket.countedOrders.push(
          toCountedOrder(rawOrder, refDate, matched.matchedBy)
        );
      }
    }

    const rows: FinanceiroComissaoVendedor[] = Array.from(bucketMap.values())
      .map((b) => {
        const tierInfo = resolveSellerTier(b.entregues, faixas);
        const valorPorPedido = tierInfo.currentTier?.valor_por_pedido ?? 0;
        const valorComissaoTotal = Number(
          (b.entregues * valorPorPedido).toFixed(2)
        );
        const totalPedidos =
          b.pendentes + b.emRota + b.entregues + b.cancelados;

        return {
          vendedor_id: b.seller.id,
          vendedor_nome: b.seller.nome,
          vendedor_ativo: b.seller.ativo,
          ativo: b.seller.ativo,
          mes_ref: mesRef,
          total_pedidos: totalPedidos,
          pedidos_pendentes: b.pendentes,
          pedidos_em_rota: b.emRota,
          pedidos_entregues: b.entregues,
          pedidos_cancelados: b.cancelados,
          volume_total_vendas: Number(b.volumeTotal.toFixed(2)),
          faixa_id: tierInfo.currentTier?.id ?? null,
          faixa_descricao: tierInfo.currentTier
            ? formatTierRangeLabel(tierInfo.currentTier)
            : null,
          qtd_min: tierInfo.currentTier?.qtd_min ?? null,
          qtd_max: tierInfo.currentTier?.qtd_max ?? null,
          valor_por_pedido: valorPorPedido,
          valor_comissao_total: valorComissaoTotal,
          pedidos_contabilizados: sortCountedOrders(b.countedOrders),
        };
      })
      .sort((a, b) => {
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
      error: extractSupabaseError(err, 'Erro ao carregar comissões dos vendedores.'),
    };
  }
}

function buildWeeklyCommissionRows(params: {
  sellers: RawSellerRecord[];
  orders: RawOrderRecord[];
  faixas: ComissaoFaixa[];
  payments: ComissaoPagamento[];
  viewRows: FinanceiroComissaoSemanal[];
  ensureCurrentCycleForActiveSellers: boolean;
}): FinanceiroComissaoSemanal[] {
  const {
    sellers,
    orders,
    faixas,
    payments,
    viewRows,
    ensureCurrentCycleForActiveSellers,
  } = params;

  const sellerMap = new Map<string, RawSellerRecord>();
  for (const s of sellers) {
    sellerMap.set(s.id, s);
  }

  // Preserva metadados/chaves de ciclo da view SQL quando disponíveis
  const cycleMetaByInicio = new Map<
    string,
    { ciclo_chave: string; ciclo_fim: string; ciclo_label: string }
  >();
  const viewRowBySellerAndInicio = new Map<string, FinanceiroComissaoSemanal>();

  for (const vr of viewRows) {
    const inicio = (vr.ciclo_inicio || '').slice(0, 10);
    if (!inicio) continue;
    if (!cycleMetaByInicio.has(inicio)) {
      cycleMetaByInicio.set(inicio, {
        ciclo_chave: vr.ciclo_chave || inicio,
        ciclo_fim:
          (vr.ciclo_fim || '').slice(0, 10) || getThursdayCycleRange(inicio).fim,
        ciclo_label:
          vr.ciclo_label ||
          formatWeeklyCycleRange(inicio, vr.ciclo_fim, vr.ciclo_chave),
      });
    }
    viewRowBySellerAndInicio.set(`${vr.vendedor_id}::${inicio}`, vr);

    // Garante que vendedores presentes na view também estejam no mapa caso teamRes seja parcial
    if (
      vr.vendedor_id &&
      !sellerMap.has(vr.vendedor_id) &&
      (!vr.perfil || vr.perfil === 'vendedor')
    ) {
      const fallbackSeller: RawSellerRecord = {
        id: vr.vendedor_id,
        nome: vr.vendedor_nome || 'Vendedor',
        perfil: (vr.perfil as TeamRole) || 'vendedor',
        ativo: vr.vendedor_ativo !== false,
        tipo_chave_pix: vr.tipo_chave_pix ?? null,
        chave_pix: vr.chave_pix ?? null,
      };
      sellerMap.set(vr.vendedor_id, fallbackSeller);
    }
  }

  for (const pay of payments) {
    const inicio = (pay.ciclo_inicio || '').slice(0, 10);
    if (inicio && pay.ciclo_chave && !cycleMetaByInicio.has(inicio)) {
      const range = getThursdayCycleRange(inicio);
      cycleMetaByInicio.set(inicio, {
        ciclo_chave: pay.ciclo_chave,
        ciclo_fim: (pay.ciclo_fim || '').slice(0, 10) || range.fim,
        ciclo_label: pay.ciclo_label || range.label,
      });
    }
  }

  const resolvedSellers = Array.from(sellerMap.values()).filter(
    (s) => !s.perfil || s.perfil === 'vendedor'
  );

  interface CycleBucket {
    seller: RawSellerRecord;
    ciclo_inicio: string;
    ciclo_fim: string;
    ciclo_chave: string;
    ciclo_label: string;
    pendentes: number;
    emRota: number;
    entregues: number;
    cancelados: number;
    volumeTotal: number;
    countedOrders: CommissionCountedOrder[];
  }

  const buckets = new Map<string, CycleBucket>();

  const ensureBucket = (
    seller: RawSellerRecord,
    refDateOrCycleInicio: string
  ): CycleBucket => {
    const range = getThursdayCycleRange(refDateOrCycleInicio);
    const meta = cycleMetaByInicio.get(range.inicio);
    const key = `${seller.id}::${range.inicio}`;
    let existing = buckets.get(key);
    if (!existing) {
      existing = {
        seller,
        ciclo_inicio: range.inicio,
        ciclo_fim: meta?.ciclo_fim || range.fim,
        ciclo_chave: meta?.ciclo_chave || range.inicio,
        ciclo_label: meta?.ciclo_label || range.label,
        pendentes: 0,
        emRota: 0,
        entregues: 0,
        cancelados: 0,
        volumeTotal: 0,
        countedOrders: [],
      };
      buckets.set(key, existing);
    }
    return existing;
  };

  // 1. Garante ciclo atual para vendedores ativos
  if (ensureCurrentCycleForActiveSellers) {
    const currentCycle = getThursdayCycleRange(getHojeLocalISO());
    for (const seller of resolvedSellers) {
      if (seller.ativo) {
        ensureBucket(seller, currentCycle.inicio);
      }
    }
  }

  // 2. Preserva ciclos históricos já existentes na view ou nos pagamentos
  for (const vr of viewRows) {
    const seller = sellerMap.get(vr.vendedor_id);
    if (!seller || (seller.perfil && seller.perfil !== 'vendedor')) continue;
    const inicio = (vr.ciclo_inicio || '').slice(0, 10);
    if (inicio) {
      ensureBucket(seller, inicio);
    }
  }

  for (const pay of payments) {
    const seller = sellerMap.get(pay.vendedor_id);
    if (!seller || (seller.perfil && seller.perfil !== 'vendedor')) continue;
    const baseDate =
      (pay.ciclo_inicio || '').slice(0, 10) ||
      (/^\d{4}-\d{2}-\d{2}/.test(pay.ciclo_chave || '')
        ? pay.ciclo_chave.slice(0, 10)
        : '');
    if (baseDate) {
      ensureBucket(seller, baseDate);
    }
  }

  // 3. Agrupa 100% dos pedidos por vendedor (id ou nome) usando data_entrega || updated_at || created_at
  for (const rawOrder of orders) {
    const matched = matchOrderSeller(rawOrder, resolvedSellers);
    if (!matched) continue;

    const refDate = resolveCommissionOrderDateISO(rawOrder);
    const bucket = ensureBucket(matched.seller, refDate);

    if (rawOrder.status === 'pendente') {
      bucket.pendentes += 1;
    } else if (rawOrder.status === 'em_rota' || rawOrder.status === 'proxima') {
      bucket.emRota += 1;
    } else if (rawOrder.status === 'cancelado') {
      bucket.cancelados += 1;
    } else if (rawOrder.status === 'entregue') {
      // Todos os pedidos marcados como 'entregue' entram na contagem (sem exigir status_pagamento = 'pago')
      bucket.entregues += 1;
      bucket.volumeTotal += Number(rawOrder.valor_total ?? 0);
      bucket.countedOrders.push(
        toCountedOrder(rawOrder, refDate, matched.matchedBy)
      );
    }
  }

  return Array.from(buckets.values())
    .map((b) => {
      const viewFallback = viewRowBySellerAndInicio.get(
        `${b.seller.id}::${b.ciclo_inicio}`
      );
      const tierInfo = resolveSellerTier(
        b.entregues,
        faixas,
        faixas.length === 0 ? viewFallback : null
      );
      const valorPorPedido = tierInfo.currentTier
        ? tierInfo.currentTier.valor_por_pedido
        : faixas.length === 0
          ? viewFallback?.valor_por_pedido ?? 0
          : 0;
      const valorComissaoTotal = Number(
        (b.entregues * valorPorPedido).toFixed(2)
      );

      const valorJaPagoFromPayments = payments
        .filter((p) => {
          if (p.vendedor_id !== b.seller.id) return false;
          const pInicio = (p.ciclo_inicio || '').slice(0, 10);
          return (
            p.ciclo_chave === b.ciclo_chave ||
            (Boolean(pInicio) && pInicio === b.ciclo_inicio)
          );
        })
        .reduce((sum, p) => sum + (Number(p.valor_pago) || 0), 0);

      const valorJaPago = Number(
        (payments.length > 0 || !viewFallback
          ? valorJaPagoFromPayments
          : viewFallback.valor_ja_pago
        ).toFixed(2)
      );

      const saldoAReceber = Math.max(
        0,
        Number((valorComissaoTotal - valorJaPago).toFixed(2))
      );

      const projectedCount = b.entregues + b.pendentes + b.emRota;
      const projectedTierInfo = resolveSellerTier(
        projectedCount,
        faixas,
        faixas.length === 0 ? viewFallback : null
      );
      const projectedRate = Math.max(
        valorPorPedido,
        projectedTierInfo.currentTier?.valor_por_pedido ?? 0
      );
      const ganhoProjetadoTotal = Math.max(
        valorComissaoTotal,
        Number((projectedCount * projectedRate).toFixed(2))
      );

      const totalPedidos = b.pendentes + b.emRota + b.entregues + b.cancelados;

      return {
        vendedor_id: b.seller.id,
        vendedor_nome: b.seller.nome,
        vendedor_ativo: b.seller.ativo,
        ativo: b.seller.ativo,
        perfil: b.seller.perfil,
        tipo_chave_pix: b.seller.tipo_chave_pix,
        chave_pix: b.seller.chave_pix,
        ciclo_chave: b.ciclo_chave,
        ciclo_inicio: b.ciclo_inicio,
        ciclo_fim: b.ciclo_fim,
        ciclo_label: b.ciclo_label,
        total_pedidos: totalPedidos,
        pedidos_pendentes: b.pendentes,
        pedidos_em_rota: b.emRota,
        pedidos_entregues: b.entregues,
        pedidos_cancelados: b.cancelados,
        volume_total_vendas: Number(b.volumeTotal.toFixed(2)),
        faixa_id: tierInfo.currentTier?.id ?? null,
        faixa_descricao: tierInfo.currentTier
          ? formatTierRangeLabel(tierInfo.currentTier)
          : null,
        qtd_min: tierInfo.currentTier?.qtd_min ?? null,
        qtd_max: tierInfo.currentTier?.qtd_max ?? null,
        valor_por_pedido: valorPorPedido,
        valor_comissao_total: valorComissaoTotal,
        valor_ja_pago: valorJaPago,
        saldo_a_receber: saldoAReceber,
        ganho_projetado_total: ganhoProjetadoTotal,
        pedidos_contabilizados: sortCountedOrders(b.countedOrders),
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
}

export async function fetchFinanceiroComissoesSemanal(
  cicloChave?: string,
  empresaIdOverride?: string | null
): Promise<CommissionApiResult<FinanceiroComissaoSemanal[]>> {
  try {
    const activeEmpresaId = empresaIdOverride || getActiveEmpresaId();
    if (!activeEmpresaId) {
      return { ok: true, data: [] };
    }

    const [viewRes, teamRes, ordersRes, faixasRes, paymentsRes] =
      await Promise.all([
        supabase
          .from('financeiro_comissoes_semanal')
          .select('*')
          .eq('empresa_id', activeEmpresaId)
          .order('ciclo_inicio', { ascending: false }),
        supabase
          .from('usuarios_equipe')
          .select('id, nome, perfil, ativo, tipo_chave_pix, chave_pix')
          .eq('empresa_id', activeEmpresaId),
        fetchOrdersFromViewOrTable(3000, activeEmpresaId),
        supabase
          .from('comissao_faixas')
          .select('*')
          .eq('empresa_id', activeEmpresaId)
          .order('qtd_min', { ascending: true }),
        supabase
          .from('comissao_pagamentos')
          .select('*')
          .eq('empresa_id', activeEmpresaId)
          .order('created_at', { ascending: false }),
      ]);

    if (ordersRes.error && viewRes.error) {
      return { ok: false, error: extractSupabaseError(ordersRes.error) };
    }
    if (teamRes.error && viewRes.error) {
      return { ok: false, error: extractSupabaseError(teamRes.error) };
    }

    const viewRows = viewRes.error
      ? []
      : ((viewRes.data || []) as Record<string, any>[]).map(
          normalizeWeeklyCommissionRow
        );

    const sellers: RawSellerRecord[] = teamRes.error
      ? []
      : ((teamRes.data || []) as Record<string, any>[])
          .filter((u) => u.perfil === 'vendedor')
          .map((u) => ({
            id: String(u.id),
            nome: String(u.nome || 'Vendedor'),
            perfil: u.perfil as TeamRole,
            ativo: u.ativo !== false,
            tipo_chave_pix: u.tipo_chave_pix ? String(u.tipo_chave_pix) : null,
            chave_pix: u.chave_pix ? String(u.chave_pix) : null,
          }));

    const faixas = faixasRes.error
      ? []
      : ((faixasRes.data || []) as Record<string, any>[]).map(normalizeFaixa);

    const payments = paymentsRes.error
      ? []
      : ((paymentsRes.data || []) as Record<string, any>[]).map(
          normalizePaymentRow
        );

    const orders = ordersRes.error
      ? []
      : ((ordersRes.data || []) as RawOrderRecord[]);

    // Se a leitura direta de pedidos falhou por algum motivo, cai para a view SQL
    if (ordersRes.error) {
      const filteredFallback = cicloChave
        ? viewRows.filter((r) => r.ciclo_chave === cicloChave)
        : viewRows;
      return { ok: true, data: filteredFallback };
    }

    let computed = buildWeeklyCommissionRows({
      sellers,
      orders,
      faixas,
      payments,
      viewRows,
      ensureCurrentCycleForActiveSellers: true,
    });

    if (cicloChave) {
      computed = computed.filter((r) => r.ciclo_chave === cicloChave);
    }

    return { ok: true, data: computed };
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
  vendedorId: string,
  vendedorNome?: string,
  empresaIdOverride?: string | null
): Promise<CommissionApiResult<FinanceiroComissaoSemanal[]>> {
  try {
    const activeEmpresaId = empresaIdOverride || getActiveEmpresaId();
    if (!activeEmpresaId) {
      return { ok: true, data: [] };
    }

    const [viewRes, sellerRes, ordersRes, faixasRes, paymentsRes] =
      await Promise.all([
        supabase
          .from('financeiro_comissoes_semanal')
          .select('*')
          .eq('empresa_id', activeEmpresaId)
          .eq('vendedor_id', vendedorId)
          .order('ciclo_inicio', { ascending: false }),
        supabase
          .from('usuarios_equipe')
          .select('id, nome, perfil, ativo, tipo_chave_pix, chave_pix')
          .eq('empresa_id', activeEmpresaId)
          .eq('id', vendedorId)
          .maybeSingle(),
        fetchOrdersFromViewOrTable(2000, activeEmpresaId),
        supabase
          .from('comissao_faixas')
          .select('*')
          .eq('empresa_id', activeEmpresaId)
          .order('qtd_min', { ascending: true }),
        supabase
          .from('comissao_pagamentos')
          .select('*')
          .eq('empresa_id', activeEmpresaId)
          .eq('vendedor_id', vendedorId)
          .order('created_at', { ascending: false }),
      ]);

    const viewRows = viewRes.error
      ? []
      : ((viewRes.data || []) as Record<string, any>[]).map(
          normalizeWeeklyCommissionRow
        );

    if (ordersRes.error) {
      if (viewRes.error) {
        return { ok: false, error: extractSupabaseError(ordersRes.error) };
      }
      return {
        ok: true,
        data: viewRows.sort((a, b) =>
          (b.ciclo_inicio || '').localeCompare(a.ciclo_inicio || '')
        ),
      };
    }

    const sellerRow = sellerRes.data as Record<string, any> | null;
    const viewSeller = viewRows[0];

    const resolvedSeller: RawSellerRecord = {
      id: vendedorId,
      nome:
        (sellerRow?.nome && String(sellerRow.nome)) ||
        vendedorNome ||
        viewSeller?.vendedor_nome ||
        'Vendedor',
      perfil: ((sellerRow?.perfil || viewSeller?.perfil || 'vendedor') as TeamRole),
      ativo:
        sellerRow?.ativo !== undefined
          ? sellerRow.ativo !== false
          : viewSeller?.vendedor_ativo ?? true,
      tipo_chave_pix: sellerRow?.tipo_chave_pix
        ? String(sellerRow.tipo_chave_pix)
        : viewSeller?.tipo_chave_pix ?? null,
      chave_pix: sellerRow?.chave_pix
        ? String(sellerRow.chave_pix)
        : viewSeller?.chave_pix ?? null,
    };

    const faixas = faixasRes.error
      ? []
      : ((faixasRes.data || []) as Record<string, any>[]).map(normalizeFaixa);

    const payments = paymentsRes.error
      ? []
      : ((paymentsRes.data || []) as Record<string, any>[]).map(
          normalizePaymentRow
        );

    const strictlyOwnOrders = ((ordersRes.data || []) as RawOrderRecord[]).filter(
      (o) => String(o.vendedor_id || '').trim() === vendedorId
    );

    const rows = buildWeeklyCommissionRows({
      sellers: [resolvedSeller],
      orders: strictlyOwnOrders,
      faixas,
      payments,
      viewRows,
      ensureCurrentCycleForActiveSellers: true,
    });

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
  vendedorId: string,
  empresaIdOverride?: string | null
): Promise<CommissionApiResult<ComissaoPagamento[]>> {
  try {
    const activeEmpresaId = empresaIdOverride || getActiveEmpresaId();
    if (!activeEmpresaId) {
      return { ok: true, data: [] };
    }

    const { data, error } = await supabase
      .from('comissao_pagamentos')
      .select('*')
      .eq('empresa_id', activeEmpresaId)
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

export async function fetchActiveSellers(
  empresaIdOverride?: string | null
): Promise<CommissionApiResult<Array<{ id: string; nome: string }>>> {
  try {
    const activeEmpresaId = empresaIdOverride || getActiveEmpresaId();
    if (!activeEmpresaId) {
      return { ok: true, data: [] };
    }

    const { data, error } = await supabase
      .from('usuarios_equipe')
      .select('id, nome')
      .eq('empresa_id', activeEmpresaId)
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
  mesRef: string,
  empresaIdOverride?: string | null
): Promise<CommissionApiResult<FinanceiroRoiVendedor[]>> {
  try {
    const activeEmpresaId = empresaIdOverride || getActiveEmpresaId();
    if (!activeEmpresaId) {
      return { ok: true, data: [] };
    }

    const [viewRes, teamRes, ordersRes, faixasRes, adsRes] = await Promise.all([
      supabase
        .from('financeiro_roi_vendedores')
        .select('*')
        .eq('empresa_id', activeEmpresaId)
        .eq('mes_ref', mesRef),
      supabase
        .from('usuarios_equipe')
        .select('id, nome, perfil, ativo')
        .eq('empresa_id', activeEmpresaId),
      fetchOrdersFromViewOrTable(3000, activeEmpresaId),
      supabase
        .from('comissao_faixas')
        .select('*')
        .eq('empresa_id', activeEmpresaId)
        .order('qtd_min', { ascending: true }),
      fetchVendedorAnuncios({ mesRef, empresaId: activeEmpresaId }),
    ]);

    if (ordersRes.error && viewRes.error) {
      return { ok: false, error: extractSupabaseError(ordersRes.error) };
    }

    if (ordersRes.error || teamRes.error) {
      if (viewRes.error) {
        return {
          ok: false,
          error: extractSupabaseError(ordersRes.error || teamRes.error || viewRes.error),
        };
      }
      return {
        ok: true,
        data: ((viewRes.data || []) as Record<string, any>[]).map(normalizeRoiRow),
      };
    }

    const sellers: Array<{ id: string; nome: string; ativo: boolean }> = (
      (teamRes.data || []) as Record<string, any>[]
    )
      .filter((u) => u.perfil === 'vendedor')
      .map((u) => ({
        id: String(u.id),
        nome: String(u.nome || 'Vendedor'),
        ativo: u.ativo !== false,
      }));

    const faixas = faixasRes.error
      ? []
      : ((faixasRes.data || []) as Record<string, any>[]).map(normalizeFaixa);

    const ads = adsRes.ok && adsRes.data ? adsRes.data : [];

    const sellerStats = new Map<
      string,
      {
        nome: string;
        pedidosEntregues: number;
        faturamentoProdutos: number;
        custoProdutos: number;
        weeklyCounts: Map<string, number>;
        totalAnuncios: number;
        qtdAportes: number;
      }
    >();

    const ensureSellerStat = (id: string, nome: string) => {
      let st = sellerStats.get(id);
      if (!st) {
        st = {
          nome,
          pedidosEntregues: 0,
          faturamentoProdutos: 0,
          custoProdutos: 0,
          weeklyCounts: new Map(),
          totalAnuncios: 0,
          qtdAportes: 0,
        };
        sellerStats.set(id, st);
      }
      return st;
    };

    for (const s of sellers) {
      if (s.ativo) ensureSellerStat(s.id, s.nome);
    }

    for (const ad of ads) {
      const st = ensureSellerStat(ad.vendedor_id, ad.vendedor_nome);
      st.totalAnuncios += Number(ad.valor) || 0;
      st.qtdAportes += 1;
    }

    for (const rawOrder of (ordersRes.data || []) as RawOrderRecord[]) {
      if (rawOrder.status !== 'entregue') continue;
      const refDate = resolveCommissionOrderDateISO(rawOrder);
      if (refDate.slice(0, 7) !== mesRef) continue;

      const matched = matchOrderSeller(rawOrder, sellers);
      if (!matched) continue;

      const st = ensureSellerStat(matched.seller.id, matched.seller.nome);
      st.pedidosEntregues += 1;

      const valorProd =
        rawOrder.valor_produtos !== undefined && rawOrder.valor_produtos !== null
          ? Number(rawOrder.valor_produtos)
          : Math.max(
              0,
              Number(rawOrder.valor_total ?? 0) - Number(rawOrder.taxa_entrega ?? 0)
            );

      const custoProd =
        rawOrder.custo_total_produtos !== undefined &&
        rawOrder.custo_total_produtos !== null
          ? Number(rawOrder.custo_total_produtos)
          : Math.max(0, valorProd - Number(rawOrder.lucro_estimado ?? 0));

      st.faturamentoProdutos += valorProd;
      st.custoProdutos += custoProd;

      const cycleStart = getThursdayCycleRange(refDate).inicio;
      st.weeklyCounts.set(cycleStart, (st.weeklyCounts.get(cycleStart) || 0) + 1);
    }

    const result: FinanceiroRoiVendedor[] = Array.from(sellerStats.entries()).map(
      ([sellerId, st]) => {
        let totalComissao = 0;
        for (const count of st.weeklyCounts.values()) {
          const tier = resolveSellerTier(count, faixas);
          const rate = tier.currentTier?.valor_por_pedido ?? 0;
          totalComissao += count * rate;
        }
        totalComissao = Number(totalComissao.toFixed(2));
        const totalAnuncios = Number(st.totalAnuncios.toFixed(2));
        const cpa =
          st.pedidosEntregues > 0
            ? Number((totalAnuncios / st.pedidosEntregues).toFixed(2))
            : 0;
        const faturamento = Number(st.faturamentoProdutos.toFixed(2));
        const custo = Number(st.custoProdutos.toFixed(2));
        const lucroLiquido = Number(
          (faturamento - custo - totalComissao - totalAnuncios).toFixed(2)
        );

        return {
          mes_ref: mesRef,
          vendedor_id: sellerId,
          vendedor_nome: st.nome,
          total_investido_anuncios: totalAnuncios,
          qtd_aportes: st.qtdAportes,
          pedidos_entregues: st.pedidosEntregues,
          custo_por_pedido_anuncio: cpa,
          total_comissao: totalComissao,
          faturamento_produtos: faturamento,
          custo_produtos: custo,
          lucro_liquido_vendedor: lucroLiquido,
        };
      }
    );

    return { ok: true, data: result };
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
  empresaId?: string | null;
}): Promise<CommissionApiResult<VendedorAnuncio[]>> {
  try {
    const activeEmpresaId = options?.empresaId || getActiveEmpresaId();
    if (!activeEmpresaId) {
      return { ok: true, data: [] };
    }

    let query = supabase
      .from('vendedor_anuncios')
      .select('*')
      .eq('empresa_id', activeEmpresaId)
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
        data_aporte: params.dataAporte || getHojeLocalISO(),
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

