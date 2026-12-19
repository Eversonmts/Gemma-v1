import { supabase } from './supabase';
import {
  extractLocalISODate,
  getHojeLocalISO,
  getOrderEffectiveDateISO,
} from './format';
import { getThursdayCycleRange } from './commissionApi';
import { Pedido } from '../types/gema';

export type UnifiedPeriod = 'hoje' | 'ciclo' | 'mes' | 'todos';

export const UNIFIED_PERIOD_ORDER: UnifiedPeriod[] = [
  'hoje',
  'ciclo',
  'mes',
  'todos',
];

export interface UnifiedPeriodRange {
  period: UnifiedPeriod;
  start: string | null;
  end: string | null;
  shortButtonLabel: string;
  label: string;
  badgeLabel: string;
}

function formatDDMM(iso: string): string {
  const clean = extractLocalISODate(iso);
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(clean);
  if (!match) return clean || '—';
  return `${match[3]}/${match[2]}`;
}

function getCurrentMonthBoundsISO(): { start: string; end: string } {
  const now = new Date();
  const year = now.getFullYear();
  const monthIdx = now.getMonth();
  const monthStr = String(monthIdx + 1).padStart(2, '0');
  const lastDay = new Date(year, monthIdx + 1, 0).getDate();
  return {
    start: `${year}-${monthStr}-01`,
    end: `${year}-${monthStr}-${String(lastDay).padStart(2, '0')}`,
  };
}

export function isActiveOrderStatus(status?: string | null): boolean {
  return (
    status === 'pendente' ||
    status === 'em_rota' ||
    status === 'proxima'
  );
}

/**
 * Returns the unified period range and explicit display labels used across
 * Dashboard, Equipe and SellerOrdersModal so every card shows the exact window.
 */
export function getUnifiedPeriodRange(
  period: UnifiedPeriod,
  refTodayISO?: string
): UnifiedPeriodRange {
  const today = extractLocalISODate(refTodayISO) || getHojeLocalISO();

  if (period === 'hoje') {
    const ddmm = formatDDMM(today);
    return {
      period,
      start: today,
      end: today,
      shortButtonLabel: 'Hoje',
      label: `Hoje (${ddmm})`,
      badgeLabel: `Exibindo: Hoje (${ddmm})`,
    };
  }

  if (period === 'ciclo') {
    const cycle = getThursdayCycleRange(today);
    const startDDMM = formatDDMM(cycle.inicio);
    const endDDMM = formatDDMM(cycle.fim);
    const compactCycle = `Qui ${startDDMM} → Qua ${endDDMM}`;
    return {
      period,
      start: cycle.inicio,
      end: cycle.fim,
      shortButtonLabel: 'Ciclo Atual',
      label: `Ciclo Atual (${compactCycle})`,
      badgeLabel: `Exibindo: Ciclo ${compactCycle}`,
    };
  }

  if (period === 'mes') {
    const { start, end } = getCurrentMonthBoundsISO();
    const startDDMM = formatDDMM(start);
    const endDDMM = formatDDMM(end);
    return {
      period,
      start,
      end,
      shortButtonLabel: 'Mês',
      label: `Mês (${startDDMM} → ${endDDMM})`,
      badgeLabel: `Exibindo: Mês (${startDDMM} → ${endDDMM})`,
    };
  }

  return {
    period: 'todos',
    start: null,
    end: null,
    shortButtonLabel: 'Todos',
    label: 'Todo o Período',
    badgeLabel: 'Exibindo: Todo o Período',
  };
}

/**
 * Resolves the canonical date ISO used for period matching across Dashboard,
 * Equipe and SellerOrdersModal.
 * Active orders without a scheduled delivery date (including overdue ones cleared
 * by limpar_datas_pedidos_atrasados) automatically count in Today's window.
 */
export function getOrderUnifiedDateISO(order: {
  status?: string | null;
  data_entrega?: string | null;
  entregue_em?: string | null;
  updated_at?: string | null;
  created_at?: string | null;
}): string {
  if (isActiveOrderStatus(order.status) && !extractLocalISODate(order.data_entrega)) {
    return getHojeLocalISO();
  }
  return getOrderEffectiveDateISO(order);
}

export function orderMatchesUnifiedPeriod(
  order: {
    status?: string | null;
    data_entrega?: string | null;
    entregue_em?: string | null;
    updated_at?: string | null;
    created_at?: string | null;
  },
  period: UnifiedPeriod,
  refTodayISO?: string
): boolean {
  if (period === 'todos') return true;
  const range = getUnifiedPeriodRange(period, refTodayISO);
  if (!range.start || !range.end) return true;
  const orderDate = getOrderUnifiedDateISO(order);
  return orderDate >= range.start && orderDate <= range.end;
}

export interface MemberPeriodStats {
  delivered: number;
  active: number;
  canceled: number;
  totalDeliveredValue: number;
  totalOrdersInPeriod: number;
  orders: Pedido[];
}

export function computeMemberPeriodStats(
  allOrders: Pedido[],
  role: 'vendedor' | 'entregador',
  memberId: string,
  period: UnifiedPeriod,
  refTodayISO?: string
): MemberPeriodStats {
  const scoped = allOrders.filter((o) => {
    const matchesMember =
      role === 'entregador'
        ? o.entregador_id === memberId
        : o.vendedor_id === memberId;
    if (!matchesMember) return false;
    return orderMatchesUnifiedPeriod(o, period, refTodayISO);
  });

  let delivered = 0;
  let active = 0;
  let canceled = 0;
  let totalDeliveredValue = 0;

  for (const o of scoped) {
    if (o.status === 'entregue') {
      delivered += 1;
      totalDeliveredValue += Number(o.valor_total) || 0;
    } else if (isActiveOrderStatus(o.status)) {
      active += 1;
    } else if (o.status === 'cancelado') {
      canceled += 1;
    }
  }

  return {
    delivered,
    active,
    canceled,
    totalDeliveredValue,
    totalOrdersInPeriod: scoped.length,
    orders: scoped,
  };
}

let lastOverdueCleanupAt = 0;
const OVERDUE_CLEANUP_COOLDOWN_MS = 15_000;

/**
 * Calls supabase.rpc('limpar_datas_pedidos_atrasados') in the background without
 * blocking UI rendering or surfacing intrusive errors if unavailable.
 * Returns true if the RPC succeeded and updated orders (or ran cleanly).
 */
export async function limparDatasPedidosAtrasadosBackground(options?: {
  force?: boolean;
}): Promise<boolean> {
  const now = Date.now();
  if (!options?.force && now - lastOverdueCleanupAt < OVERDUE_CLEANUP_COOLDOWN_MS) {
    return false;
  }
  lastOverdueCleanupAt = now;
  try {
    const { data, error } = await supabase.rpc('limpar_datas_pedidos_atrasados');
    if (error) {
      return false;
    }
    if (typeof data === 'number') {
      return data > 0;
    }
    if (data && typeof data === 'object') {
      const count = Number(
        (data as Record<string, unknown>).atualizados ??
          (data as Record<string, unknown>).count ??
          0
      );
      return count > 0;
    }
    return true;
  } catch {
    return false;
  }
}
