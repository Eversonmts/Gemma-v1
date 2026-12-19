import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  Calendar,
  ChevronLeft,
  ChevronRight,
  DollarSign,
  Megaphone,
  PackageCheck,
  Plus,
  RefreshCw,
  Trash2,
  TrendingUp,
  Users,
} from 'lucide-react';
import toast from 'react-hot-toast';
import { supabase } from '../lib/supabase';
import { EQUIPE_PROFILE_COLUMNS } from '../lib/authProfile';
import { fetchPedidosCompletos } from '../lib/pedidosViewApi';
import {
  formatarDataBR,
  formatBRL,
  getHojeLocalISO,
  getOrderEffectiveDateISO,
  shiftISO,
} from '../lib/format';
import { getThursdayCycleRange } from '../lib/commissionApi';
import {
  createVendedorAporte,
  deleteVendedorAporte,
  fetchResumoPerformanceVendedores,
  fetchVendedorAportes,
  formatRoiMultiple,
  getMonthRangeISO,
  ResumoPerformanceVendedorRow,
  shiftMonthISO,
  VendedorAporteAnuncio,
} from '../lib/sellerPerformanceApi';
import { isSellerIsolated } from '../lib/permissions';
import { Pedido, UsuarioEquipe } from '../types/gema';
import { Button } from '../components/ui/Button';
import { GemaCard } from '../components/ui/Card';
import { Badge } from '../components/ui/Badge';
import { EmptyState } from '../components/ui/EmptyState';
import { SkeletonBlock } from '../components/ui/Skeleton';
import { ModalShell } from '../components/ui/Modal';
import {
  SupabaseErrorAlert,
  SupabaseErrorState,
} from '../components/SupabaseErrorAlert';

type PeriodMode = 'semana' | 'mes' | 'hoje' | 'personalizado';

interface SellerPerformanceViewProps {
  refreshTrigger: number;
  currentUser: UsuarioEquipe;
  initialSellerId?: string | null;
  onOpenMembers?: () => void;
  onOpenClosings?: () => void;
  onDataChanged?: () => void;
}

function summarizeOrderItems(order: Pedido): string {
  const items = order.pedido_itens || [];
  if (items.length === 0) return 'Sem itens detalhados';
  return items
    .map((it) => `${it.quantidade}x ${it.produto_nome}`)
    .join(' · ');
}

function parseMoneyBR(raw: string): number {
  const cleaned = raw
    .trim()
    .replace(/[R$\s]/g, '')
    .replace(/\.(?=\d{3}(?:[,.]|$))/g, '')
    .replace(',', '.');
  const num = Number(cleaned);
  return Number.isFinite(num) ? num : NaN;
}

export const SellerPerformanceView: React.FC<SellerPerformanceViewProps> = ({
  refreshTrigger,
  currentUser,
  initialSellerId = null,
  onOpenMembers,
  onOpenClosings,
  onDataChanged,
}) => {
  const isAdmin = currentUser.perfil === 'admin';
  const isolated = isSellerIsolated(currentUser);

  const [periodMode, setPeriodMode] = useState<PeriodMode>('semana');
  const [weekRefISO, setWeekRefISO] = useState<string>(() => getHojeLocalISO());
  const [monthISO, setMonthISO] = useState<string>(() =>
    getHojeLocalISO().slice(0, 7)
  );
  const [customStart, setCustomStart] = useState<string>(() =>
    shiftISO(getHojeLocalISO(), -6)
  );
  const [customEnd, setCustomEnd] = useState<string>(() => getHojeLocalISO());

  const [selectedSellerId, setSelectedSellerId] = useState<string>(() => {
    if (isolated) return currentUser.id;
    return initialSellerId || 'todos';
  });

  useEffect(() => {
    if (isolated) {
      setSelectedSellerId(currentUser.id);
    } else if (initialSellerId) {
      setSelectedSellerId(initialSellerId);
    }
  }, [initialSellerId, isolated, currentUser.id]);

  const [sellers, setSellers] = useState<UsuarioEquipe[]>([]);
  const [orders, setOrders] = useState<Pedido[]>([]);
  const [rpcRows, setRpcRows] = useState<ResumoPerformanceVendedorRow[] | null>(
    null
  );
  const [aportes, setAportes] = useState<VendedorAporteAnuncio[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<SupabaseErrorState | null>(null);
  const [aportesWarning, setAportesWarning] = useState<string | null>(null);

  // Modal: + Registrar Aporte
  const [aporteModalOpen, setAporteModalOpen] = useState(false);
  const [aporteSellerId, setAporteSellerId] = useState<string>('');
  const [aporteDate, setAporteDate] = useState<string>(() => getHojeLocalISO());
  const [aporteValor, setAporteValor] = useState<string>('');
  const [aporteDescricao, setAporteDescricao] = useState<string>('');
  const [savingAporte, setSavingAporte] = useState(false);
  const [deletingAporteId, setDeletingAporteId] = useState<string | null>(null);

  const periodRange = useMemo(() => {
    const today = getHojeLocalISO();
    if (periodMode === 'hoje') {
      return {
        start: today,
        end: today,
        label: `Hoje · ${formatarDataBR(today)}`,
        shortLabel: 'Hoje',
      };
    }
    if (periodMode === 'mes') {
      const m = getMonthRangeISO(monthISO);
      return {
        start: m.inicio,
        end: m.fim,
        label: `${m.label} (${formatarDataBR(m.inicio).slice(0, 5)} a ${formatarDataBR(m.fim).slice(0, 5)})`,
        shortLabel: 'no Mês',
      };
    }
    if (periodMode === 'personalizado') {
      const start = customStart <= customEnd ? customStart : customEnd;
      const end = customStart <= customEnd ? customEnd : customStart;
      return {
        start,
        end,
        label: `${formatarDataBR(start)} → ${formatarDataBR(end)}`,
        shortLabel: 'no Período',
      };
    }
    const cycle = getThursdayCycleRange(weekRefISO);
    return {
      start: cycle.inicio,
      end: cycle.fim,
      label: cycle.label,
      shortLabel: 'na Semana',
    };
  }, [periodMode, weekRefISO, monthISO, customStart, customEnd]);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    setAportesWarning(null);
    try {
      const sellerFilter = isolated
        ? currentUser.id
        : selectedSellerId !== 'todos'
          ? selectedSellerId
          : null;

      const [teamRes, ordersRes, rpcRes, aportesRes] = await Promise.all([
        supabase
          .from('usuarios_equipe')
          .select(EQUIPE_PROFILE_COLUMNS)
          .eq('ativo', true)
          .order('nome', { ascending: true }),
        fetchPedidosCompletos({
          vendedorId: sellerFilter,
          orderBy: 'created_desc',
          limit: 2000,
        }),
        fetchResumoPerformanceVendedores({
          start: periodRange.start,
          end: periodRange.end,
          vendedorId: sellerFilter,
        }),
        fetchVendedorAportes({
          start: periodRange.start,
          end: periodRange.end,
          vendedorId: sellerFilter,
        }),
      ]);

      if (!teamRes.error && teamRes.data) {
        const list = (teamRes.data as unknown as UsuarioEquipe[]).filter(
          (u) =>
            u.perfil === 'vendedor' ||
            u.perfil === 'admin'
        );
        setSellers(isolated ? list.filter((u) => u.id === currentUser.id) : list);
      }

      if (ordersRes.error) {
        setError({
          message:
            ordersRes.error.message ||
            'Erro ao carregar pedidos de vw_pedidos_completos.',
        });
      } else {
        setOrders(ordersRes.data || []);
      }

      if (rpcRes.ok && rpcRes.data) {
        setRpcRows(rpcRes.data);
      } else {
        // Fallback suave: usa vw_pedidos_completos + vendedor_aportes_anuncio sem bloquear a tela
        setRpcRows(null);
      }

      if (aportesRes.ok && aportesRes.data) {
        setAportes(aportesRes.data);
      } else {
        setAportes([]);
        if (aportesRes.rpcMissing) {
          setAportesWarning(
            'A tabela vendedor_aportes_anuncio ainda não foi encontrada no Supabase. Os pedidos e faturamento continuam funcionando via vw_pedidos_completos.'
          );
        }
      }
    } catch (err: any) {
      setError({
        message:
          err?.message ||
          'Erro inesperado ao carregar performance de vendedores.',
      });
    } finally {
      setLoading(false);
    }
  }, [
    isolated,
    currentUser.id,
    selectedSellerId,
    periodRange.start,
    periodRange.end,
  ]);

  useEffect(() => {
    void loadData();
  }, [loadData, refreshTrigger]);

  // Pedidos dentro do período selecionado (a partir de vw_pedidos_completos)
  const ordersInPeriod = useMemo(() => {
    return orders.filter((o) => {
      const eff = getOrderEffectiveDateISO(o);
      if (!eff) return false;
      return eff >= periodRange.start && eff <= periodRange.end;
    });
  }, [orders, periodRange.start, periodRange.end]);

  // Mapa de nomes dos vendedores
  const sellerNameMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const s of sellers) {
      map.set(s.id, s.nome || 'Vendedor');
    }
    for (const o of orders) {
      if (o.vendedor_id && o.vendedor_nome && !map.has(o.vendedor_id)) {
        map.set(o.vendedor_id, o.vendedor_nome);
      }
    }
    if (currentUser.id && !map.has(currentUser.id)) {
      map.set(currentUser.id, currentUser.nome || 'Vendedor');
    }
    return map;
  }, [sellers, orders, currentUser.id, currentUser.nome]);

  // Consolidado por vendedor (prioriza RPC resumo_performance_vendedores, com fallback fiel via vw_pedidos_completos)
  const summaryBySeller = useMemo<ResumoPerformanceVendedorRow[]>(() => {
    const aportesBySeller = new Map<string, number>();
    for (const a of aportes) {
      aportesBySeller.set(
        a.vendedor_id,
        (aportesBySeller.get(a.vendedor_id) || 0) + (Number(a.valor) || 0)
      );
    }

    const fromOrders = new Map<string, ResumoPerformanceVendedorRow>();
    const ensureRow = (id: string, name?: string | null) => {
      let row = fromOrders.get(id);
      if (!row) {
        row = {
          vendedor_id: id,
          vendedor_nome: name || sellerNameMap.get(id) || 'Vendedor',
          pedidos_entregues: 0,
          pedidos_ativos: 0,
          pedidos_cancelados: 0,
          valor_produtos: 0,
          taxas_entrega: 0,
          faturamento_total: 0,
          total_aporte_anuncio: aportesBySeller.get(id) || 0,
          roi: null,
          cpa: null,
        };
        fromOrders.set(id, row);
      }
      return row;
    };

    for (const s of sellers) {
      ensureRow(s.id, s.nome);
    }

    for (const o of ordersInPeriod) {
      const id = o.vendedor_id;
      if (!id) continue;
      const row = ensureRow(id, o.vendedor_nome);
      if (o.status === 'entregue') {
        const valorProd = Number(o.valor_produtos) || 0;
        const taxa = Number(o.taxa_entrega) || 0;
        const total = Number(o.valor_total) || valorProd + taxa;
        row.pedidos_entregues += 1;
        row.valor_produtos += valorProd;
        row.taxas_entrega += taxa;
        row.faturamento_total += total;
      } else if (
        o.status === 'pendente' ||
        o.status === 'em_rota' ||
        o.status === 'proxima'
      ) {
        row.pedidos_ativos += 1;
      } else if (o.status === 'cancelado') {
        row.pedidos_cancelados += 1;
      }
    }

    for (const [id, aporteTotal] of aportesBySeller.entries()) {
      const row = ensureRow(id);
      row.total_aporte_anuncio = aporteTotal;
    }

    if (rpcRows && rpcRows.length > 0) {
      const merged = new Map<string, ResumoPerformanceVendedorRow>();
      for (const r of rpcRows) {
        const fallback = fromOrders.get(r.vendedor_id);
        const faturamentoTotal =
          r.faturamento_total > 0 || !fallback
            ? r.faturamento_total
            : fallback.faturamento_total;
        const totalAporte =
          r.total_aporte_anuncio > 0
            ? r.total_aporte_anuncio
            : aportesBySeller.get(r.vendedor_id) || 0;
        const entregues =
          r.pedidos_entregues > 0 || !fallback
            ? r.pedidos_entregues
            : fallback.pedidos_entregues;
        merged.set(r.vendedor_id, {
          ...r,
          vendedor_nome:
            r.vendedor_nome || sellerNameMap.get(r.vendedor_id) || 'Vendedor',
          pedidos_entregues: entregues,
          faturamento_total: faturamentoTotal,
          total_aporte_anuncio: totalAporte,
          roi: totalAporte > 0 ? faturamentoTotal / totalAporte : null,
          cpa:
            totalAporte > 0 && entregues > 0
              ? totalAporte / entregues
              : null,
        });
      }
      // Garante presença de vendedores ativos mesmo sem linha retornada pela RPC
      for (const [id, row] of fromOrders.entries()) {
        if (!merged.has(id)) {
          row.roi =
            row.total_aporte_anuncio > 0
              ? row.faturamento_total / row.total_aporte_anuncio
              : null;
          row.cpa =
            row.total_aporte_anuncio > 0 && row.pedidos_entregues > 0
              ? row.total_aporte_anuncio / row.pedidos_entregues
              : null;
          merged.set(id, row);
        }
      }
      return Array.from(merged.values()).sort(
        (a, b) => b.faturamento_total - a.faturamento_total
      );
    }

    return Array.from(fromOrders.values())
      .map((row) => ({
        ...row,
        roi:
          row.total_aporte_anuncio > 0
            ? row.faturamento_total / row.total_aporte_anuncio
            : null,
        cpa:
          row.total_aporte_anuncio > 0 && row.pedidos_entregues > 0
            ? row.total_aporte_anuncio / row.pedidos_entregues
            : null,
      }))
      .sort((a, b) => b.faturamento_total - a.faturamento_total);
  }, [rpcRows, sellers, ordersInPeriod, aportes, sellerNameMap]);

  const activeSummary = useMemo<ResumoPerformanceVendedorRow>(() => {
    const relevant =
      selectedSellerId === 'todos'
        ? summaryBySeller
        : summaryBySeller.filter((r) => r.vendedor_id === selectedSellerId);

    const agg = relevant.reduce<ResumoPerformanceVendedorRow>(
      (acc, r) => ({
        vendedor_id: selectedSellerId,
        vendedor_nome:
          selectedSellerId === 'todos'
            ? 'Todos os Vendedores'
            : r.vendedor_nome || sellerNameMap.get(selectedSellerId) || 'Vendedor',
        pedidos_entregues: acc.pedidos_entregues + r.pedidos_entregues,
        pedidos_ativos: acc.pedidos_ativos + r.pedidos_ativos,
        pedidos_cancelados: acc.pedidos_cancelados + r.pedidos_cancelados,
        valor_produtos: acc.valor_produtos + r.valor_produtos,
        taxas_entrega: acc.taxas_entrega + r.taxas_entrega,
        faturamento_total: acc.faturamento_total + r.faturamento_total,
        total_aporte_anuncio: acc.total_aporte_anuncio + r.total_aporte_anuncio,
        roi: null,
        cpa: null,
      }),
      {
        vendedor_id: selectedSellerId,
        vendedor_nome:
          selectedSellerId === 'todos'
            ? 'Todos os Vendedores'
            : sellerNameMap.get(selectedSellerId) || 'Vendedor',
        pedidos_entregues: 0,
        pedidos_ativos: 0,
        pedidos_cancelados: 0,
        valor_produtos: 0,
        taxas_entrega: 0,
        faturamento_total: 0,
        total_aporte_anuncio: 0,
        roi: null,
        cpa: null,
      }
    );

    agg.roi =
      agg.total_aporte_anuncio > 0
        ? agg.faturamento_total / agg.total_aporte_anuncio
        : null;
    agg.cpa =
      agg.total_aporte_anuncio > 0 && agg.pedidos_entregues > 0
        ? agg.total_aporte_anuncio / agg.pedidos_entregues
        : null;
    return agg;
  }, [summaryBySeller, selectedSellerId, sellerNameMap]);

  const deliveredOrdersInPeriod = useMemo(() => {
    return ordersInPeriod
      .filter((o) => o.status === 'entregue')
      .filter((o) =>
        selectedSellerId === 'todos' ? true : o.vendedor_id === selectedSellerId
      )
      .sort((a, b) =>
        getOrderEffectiveDateISO(b).localeCompare(getOrderEffectiveDateISO(a))
      );
  }, [ordersInPeriod, selectedSellerId]);

  const visibleAportes = useMemo(() => {
    return selectedSellerId === 'todos'
      ? aportes
      : aportes.filter((a) => a.vendedor_id === selectedSellerId);
  }, [aportes, selectedSellerId]);

  const openAporteModal = (targetSellerId?: string) => {
    const defaultId =
      targetSellerId ||
      (selectedSellerId !== 'todos'
        ? selectedSellerId
        : sellers[0]?.id || currentUser.id);
    setAporteSellerId(defaultId);
    setAporteDate(getHojeLocalISO());
    setAporteValor('');
    setAporteDescricao('');
    setAporteModalOpen(true);
  };

  const handleSaveAporte = async (e: React.FormEvent) => {
    e.preventDefault();
    const numericVal = parseMoneyBR(aporteValor);
    if (!Number.isFinite(numericVal) || numericVal <= 0) {
      toast.error('Informe um valor válido maior que zero.');
      return;
    }
    setSavingAporte(true);
    try {
      const res = await createVendedorAporte({
        vendedor_id: aporteSellerId,
        data_aporte: aporteDate,
        valor: numericVal,
        descricao: aporteDescricao,
      });
      if (!res.ok) {
        toast.error(res.error?.message || 'Erro ao registrar aporte.');
        return;
      }
      toast.success('Aporte em anúncio registrado!');
      setAporteModalOpen(false);
      onDataChanged?.();
      await loadData();
    } finally {
      setSavingAporte(false);
    }
  };

  const handleDeleteAporte = async (id: string) => {
    if (!isAdmin) return;
    setDeletingAporteId(id);
    try {
      const res = await deleteVendedorAporte(id);
      if (!res.ok) {
        toast.error(res.error?.message || 'Não foi possível excluir o aporte.');
        return;
      }
      toast.success('Aporte removido.');
      onDataChanged?.();
      await loadData();
    } finally {
      setDeletingAporteId(null);
    }
  };

  const isIndividual = selectedSellerId !== 'todos';

  return (
    <div className="w-full max-w-full overflow-x-hidden space-y-3">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 min-w-0">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            {isIndividual && !isolated && (
              <button
                type="button"
                onClick={() => setSelectedSellerId('todos')}
                aria-label="Voltar ao comparativo geral"
                className="h-8 w-8 rounded-xl bg-surface border border-border text-ink hover:bg-surface-2 inline-flex items-center justify-center shrink-0 cursor-pointer"
              >
                <ArrowLeft className="w-4 h-4" />
              </button>
            )}
            <h1 className="font-display text-xl sm:text-2xl font-bold tracking-tight text-ink truncate">
              {isIndividual
                ? activeSummary.vendedor_nome || 'Vendedor'
                : 'Dashboard de Vendedores'}
            </h1>
          </div>
          <p className="text-xs text-muted mt-0.5">
            Performance, faturamento real, taxas de entrega e ROI em anúncios
          </p>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={() => void loadData()}
            disabled={loading}
            leftIcon={
              <RefreshCw
                className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`}
              />
            }
            className="h-9 px-2.5 text-xs"
          >
            <span className="hidden sm:inline">Atualizar</span>
          </Button>
          {isAdmin && (
            <Button
              type="button"
              variant="gradient"
              size="sm"
              onClick={() => openAporteModal()}
              leftIcon={<Plus className="w-3.5 h-3.5" />}
              className="h-9 px-3 text-xs whitespace-nowrap"
            >
              Registrar Aporte
            </Button>
          )}
        </div>
      </div>

      {/* Seller Switcher (Horizontal Scroll Pills) */}
      {!isolated && (
        <div
          role="tablist"
          aria-label="Selecionar vendedor"
          className="flex items-center gap-1.5 p-1 rounded-xl bg-surface border border-border gema-card-shadow overflow-x-auto whitespace-nowrap no-scrollbar"
        >
          <button
            type="button"
            role="tab"
            aria-selected={selectedSellerId === 'todos'}
            onClick={() => setSelectedSellerId('todos')}
            className={`min-h-[36px] px-3 rounded-lg text-xs font-bold inline-flex items-center gap-1.5 shrink-0 cursor-pointer transition-all ${
              selectedSellerId === 'todos'
                ? 'gema-gradient text-white shadow-xs'
                : 'text-muted hover:text-ink hover:bg-surface-2'
            }`}
          >
            <Users className="w-3.5 h-3.5 shrink-0" />
            <span>Todos</span>
          </button>

          {sellers.map((s) => {
            const active = selectedSellerId === s.id;
            return (
              <button
                key={s.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setSelectedSellerId(s.id)}
                className={`min-h-[36px] px-3 rounded-lg text-xs font-bold shrink-0 cursor-pointer transition-all ${
                  active
                    ? 'gema-gradient text-white shadow-xs'
                    : 'text-muted hover:text-ink hover:bg-surface-2'
                }`}
              >
                {s.nome}
              </button>
            );
          })}
        </div>
      )}

      {/* Period Selector */}
      <GemaCard padding="sm" className="space-y-2.5">
        <div className="flex items-center gap-1.5 overflow-x-auto whitespace-nowrap no-scrollbar">
          {(
            [
              { id: 'semana', label: 'Semana (Qui→Qua)' },
              { id: 'mes', label: 'Mês (01 a 31)' },
              { id: 'hoje', label: 'Hoje' },
              { id: 'personalizado', label: 'Personalizado' },
            ] as Array<{ id: PeriodMode; label: string }>
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setPeriodMode(tab.id)}
              className={`h-8 px-3 rounded-lg text-[11px] font-bold shrink-0 cursor-pointer transition-colors ${
                periodMode === tab.id
                  ? 'bg-primary text-white shadow-xs'
                  : 'bg-surface-2 text-muted hover:text-ink'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-border/70">
          {periodMode === 'semana' && (
            <div className="flex items-center justify-between gap-2 w-full">
              <button
                type="button"
                onClick={() => setWeekRefISO((prev) => shiftISO(prev, -7))}
                aria-label="Semana anterior"
                className="h-8 w-8 rounded-lg bg-surface-2 border border-border text-ink hover:border-primary/40 inline-flex items-center justify-center cursor-pointer"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <span className="text-xs font-bold text-ink inline-flex items-center gap-1.5 font-mono-num">
                <Calendar className="w-3.5 h-3.5 text-primary shrink-0" />
                {periodRange.label}
              </span>
              <button
                type="button"
                onClick={() => setWeekRefISO((prev) => shiftISO(prev, 7))}
                aria-label="Próxima semana"
                className="h-8 w-8 rounded-lg bg-surface-2 border border-border text-ink hover:border-primary/40 inline-flex items-center justify-center cursor-pointer"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>
          )}

          {periodMode === 'mes' && (
            <div className="flex items-center justify-between gap-2 w-full">
              <button
                type="button"
                onClick={() => setMonthISO((prev) => shiftMonthISO(prev, -1))}
                aria-label="Mês anterior"
                className="h-8 w-8 rounded-lg bg-surface-2 border border-border text-ink hover:border-primary/40 inline-flex items-center justify-center cursor-pointer"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <span className="text-xs font-bold text-ink inline-flex items-center gap-1.5">
                <Calendar className="w-3.5 h-3.5 text-primary shrink-0" />
                {periodRange.label}
              </span>
              <button
                type="button"
                onClick={() => setMonthISO((prev) => shiftMonthISO(prev, 1))}
                aria-label="Próximo mês"
                className="h-8 w-8 rounded-lg bg-surface-2 border border-border text-ink hover:border-primary/40 inline-flex items-center justify-center cursor-pointer"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>
          )}

          {periodMode === 'hoje' && (
            <span className="text-xs font-bold text-ink inline-flex items-center gap-1.5">
              <Calendar className="w-3.5 h-3.5 text-primary shrink-0" />
              {periodRange.label}
            </span>
          )}

          {periodMode === 'personalizado' && (
            <div className="grid grid-cols-2 gap-2 w-full">
              <label className="space-y-1">
                <span className="block text-[10px] font-bold uppercase text-muted">
                  De
                </span>
                <input
                  type="date"
                  value={customStart}
                  onChange={(e) => setCustomStart(e.target.value)}
                  className="w-full h-9 px-2.5 rounded-lg bg-surface-2 border border-border text-xs font-semibold text-ink outline-none focus:border-primary"
                />
              </label>
              <label className="space-y-1">
                <span className="block text-[10px] font-bold uppercase text-muted">
                  Até
                </span>
                <input
                  type="date"
                  value={customEnd}
                  onChange={(e) => setCustomEnd(e.target.value)}
                  className="w-full h-9 px-2.5 rounded-lg bg-surface-2 border border-border text-xs font-semibold text-ink outline-none focus:border-primary"
                />
              </label>
            </div>
          )}
        </div>
      </GemaCard>

      <SupabaseErrorAlert error={error} onDismiss={() => setError(null)} />

      {aportesWarning && (
        <div className="px-3 py-2 rounded-xl bg-amber-500/12 border border-amber-500/35 text-amber-800 dark:text-amber-200 text-[11px] font-medium">
          {aportesWarning}
        </div>
      )}

      {/* 4 Compact KPI Cards (grid-cols-2 gap-2) */}
      {loading ? (
        <div className="grid grid-cols-2 gap-2">
          {[1, 2, 3, 4].map((i) => (
            <SkeletonBlock key={i} className="h-28 w-full rounded-2xl" />
          ))}
        </div>
      ) : (
        <div className="grid grid-cols-2 gap-2">
          {/* 1. Pedidos */}
          <GemaCard padding="sm" className="space-y-1.5">
            <div className="flex items-center justify-between gap-1">
              <span className="text-[10px] font-bold uppercase tracking-wide text-muted truncate">
                Pedidos {periodRange.shortLabel}
              </span>
              <PackageCheck className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
            </div>
            <p className="font-display text-2xl font-extrabold text-emerald-600 dark:text-emerald-400 tabular-nums leading-none">
              {activeSummary.pedidos_entregues}
            </p>
            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[10px] font-semibold text-muted pt-0.5">
              <span className="text-emerald-600 dark:text-emerald-400">
                Entregues
              </span>
              <span>• {activeSummary.pedidos_ativos} ativos</span>
              <span>• {activeSummary.pedidos_cancelados} canc.</span>
            </div>
          </GemaCard>

          {/* 2. Faturamento Real */}
          <GemaCard padding="sm" className="space-y-1.5">
            <div className="flex items-center justify-between gap-1">
              <span className="text-[10px] font-bold uppercase tracking-wide text-muted truncate">
                Faturamento Real
              </span>
              <DollarSign className="w-3.5 h-3.5 text-primary shrink-0" />
            </div>
            <p className="font-display text-lg sm:text-xl font-extrabold text-ink font-mono-num leading-none truncate">
              {formatBRL(activeSummary.faturamento_total)}
            </p>
            <div className="space-y-0.5 text-[10px] text-muted font-mono-num pt-0.5">
              <div className="flex justify-between gap-1">
                <span>Prod.:</span>
                <span className="font-semibold text-ink">
                  {formatBRL(activeSummary.valor_produtos)}
                </span>
              </div>
              <div className="flex justify-between gap-1">
                <span>Taxas:</span>
                <span className="font-semibold text-primary">
                  {formatBRL(activeSummary.taxas_entrega)}
                </span>
              </div>
            </div>
          </GemaCard>

          {/* 3. Aporte em Anúncio */}
          <GemaCard padding="sm" className="space-y-1.5">
            <div className="flex items-center justify-between gap-1">
              <span className="text-[10px] font-bold uppercase tracking-wide text-muted truncate">
                Aporte Anúncio
              </span>
              <Megaphone className="w-3.5 h-3.5 text-amber-500 shrink-0" />
            </div>
            <p className="font-display text-lg sm:text-xl font-extrabold text-amber-600 dark:text-amber-400 font-mono-num leading-none truncate">
              {formatBRL(activeSummary.total_aporte_anuncio)}
            </p>
            {isAdmin ? (
              <button
                type="button"
                onClick={() => openAporteModal()}
                className="w-full h-7 mt-0.5 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/35 text-amber-700 dark:text-amber-300 text-[10px] font-bold inline-flex items-center justify-center gap-1 cursor-pointer transition-colors"
              >
                <Plus className="w-3 h-3 shrink-0" />
                <span>Registrar Aporte</span>
              </button>
            ) : (
              <p className="text-[10px] text-muted pt-0.5">
                {visibleAportes.length} lançamento(s)
              </p>
            )}
          </GemaCard>

          {/* 4. ROI & CPA */}
          <GemaCard padding="sm" className="space-y-1.5">
            <div className="flex items-center justify-between gap-1">
              <span className="text-[10px] font-bold uppercase tracking-wide text-muted truncate">
                ROI &amp; CPA
              </span>
              <TrendingUp className="w-3.5 h-3.5 text-violet-500 shrink-0" />
            </div>
            <p className="font-display text-2xl font-extrabold text-primary font-mono-num leading-none">
              {formatRoiMultiple(
                activeSummary.faturamento_total,
                activeSummary.total_aporte_anuncio
              )}
            </p>
            <div className="flex items-center justify-between gap-1 text-[10px] text-muted font-mono-num pt-0.5">
              <span>CPA:</span>
              <span className="font-bold text-ink">
                {activeSummary.cpa !== null
                  ? formatBRL(activeSummary.cpa)
                  : '—'}
              </span>
            </div>
          </GemaCard>
        </div>
      )}

      {/* Comparativo Geral de Vendedores (when "Todos" selected) */}
      {!isIndividual && !loading && (
        <GemaCard padding="sm" className="space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-xs font-bold uppercase tracking-wide text-muted">
              Comparativo por Vendedor
            </h2>
            <div className="flex items-center gap-2">
              {onOpenMembers && (
                <button
                  type="button"
                  onClick={onOpenMembers}
                  className="text-[11px] font-bold text-primary hover:underline cursor-pointer"
                >
                  Membros
                </button>
              )}
              {onOpenClosings && (
                <button
                  type="button"
                  onClick={onOpenClosings}
                  className="text-[11px] font-bold text-primary hover:underline cursor-pointer"
                >
                  Fechamentos
                </button>
              )}
            </div>
          </div>

          {summaryBySeller.length === 0 ? (
            <EmptyState
              icon={<Users className="w-6 h-6" />}
              title="Sem dados no período"
              description="Nenhum pedido ou aporte encontrado para este intervalo."
            />
          ) : (
            <div className="overflow-x-auto -mx-1 px-1">
              <table className="w-full text-left border-collapse min-w-[520px]">
                <thead>
                  <tr className="border-b border-border text-[10px] uppercase tracking-wide text-muted">
                    <th className="py-2 pr-2 font-bold">Vendedor</th>
                    <th className="py-2 px-2 font-bold text-right">Entr.</th>
                    <th className="py-2 px-2 font-bold text-right">Faturamento</th>
                    <th className="py-2 px-2 font-bold text-right">Aporte</th>
                    <th className="py-2 px-2 font-bold text-right">ROI</th>
                    <th className="py-2 px-2 font-bold text-right">CPA</th>
                    <th className="py-2 pl-2 font-bold text-right">Ação</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/70 text-xs">
                  {summaryBySeller.map((row) => (
                    <tr
                      key={row.vendedor_id}
                      className="hover:bg-surface-2/60 transition-colors"
                    >
                      <td className="py-2.5 pr-2 font-bold text-ink truncate max-w-[140px]">
                        {row.vendedor_nome || 'Vendedor'}
                      </td>
                      <td className="py-2.5 px-2 text-right font-mono-num">
                        <span className="font-bold text-emerald-600 dark:text-emerald-400">
                          {row.pedidos_entregues}
                        </span>
                        <span className="text-[10px] text-muted ml-1">
                          ({row.pedidos_ativos})
                        </span>
                      </td>
                      <td className="py-2.5 px-2 text-right font-mono-num font-bold text-ink">
                        {formatBRL(row.faturamento_total)}
                      </td>
                      <td className="py-2.5 px-2 text-right font-mono-num text-amber-600 dark:text-amber-400 font-semibold">
                        {formatBRL(row.total_aporte_anuncio)}
                      </td>
                      <td className="py-2.5 px-2 text-right font-mono-num font-bold text-primary">
                        {formatRoiMultiple(
                          row.faturamento_total,
                          row.total_aporte_anuncio
                        )}
                      </td>
                      <td className="py-2.5 px-2 text-right font-mono-num text-muted">
                        {row.cpa !== null ? formatBRL(row.cpa) : '—'}
                      </td>
                      <td className="py-2.5 pl-2 text-right">
                        <button
                          type="button"
                          onClick={() => setSelectedSellerId(row.vendedor_id)}
                          className="h-7 px-2.5 rounded-lg bg-primary-soft text-primary hover:bg-primary hover:text-white text-[11px] font-bold transition-colors cursor-pointer"
                        >
                          Abrir
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </GemaCard>
      )}

      {/* Histórico de Aportes no Período */}
      <GemaCard padding="sm" className="space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-xs font-bold uppercase tracking-wide text-muted">
            Histórico de Aportes ({visibleAportes.length})
          </h2>
          {isAdmin && (
            <button
              type="button"
              onClick={() => openAporteModal()}
              className="text-[11px] font-bold text-primary hover:underline inline-flex items-center gap-1 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              Novo Aporte
            </button>
          )}
        </div>

        {visibleAportes.length === 0 ? (
          <p className="text-xs text-muted py-3 text-center">
            Nenhum aporte em anúncio registrado neste período.
          </p>
        ) : (
          <div className="overflow-x-auto -mx-1 px-1">
            <table className="w-full text-left border-collapse min-w-[380px]">
              <thead>
                <tr className="border-b border-border text-[10px] uppercase tracking-wide text-muted">
                  <th className="py-1.5 pr-2 font-bold">Data</th>
                  {!isIndividual && (
                    <th className="py-1.5 px-2 font-bold">Vendedor</th>
                  )}
                  <th className="py-1.5 px-2 font-bold">Descrição</th>
                  <th className="py-1.5 pl-2 font-bold text-right">Valor</th>
                  {isAdmin && <th className="py-1.5 pl-2 w-8" />}
                </tr>
              </thead>
              <tbody className="divide-y divide-border/70 text-xs">
                {visibleAportes.map((a) => (
                  <tr key={a.id}>
                    <td className="py-2 pr-2 font-mono-num text-muted whitespace-nowrap">
                      {formatarDataBR(a.data_aporte)}
                    </td>
                    {!isIndividual && (
                      <td className="py-2 px-2 font-semibold text-ink truncate max-w-[110px]">
                        {sellerNameMap.get(a.vendedor_id) || 'Vendedor'}
                      </td>
                    )}
                    <td className="py-2 px-2 text-ink truncate max-w-[180px]">
                      {a.descricao || 'Aporte em anúncio'}
                    </td>
                    <td className="py-2 pl-2 text-right font-mono-num font-bold text-amber-600 dark:text-amber-400 whitespace-nowrap">
                      {formatBRL(a.valor)}
                    </td>
                    {isAdmin && (
                      <td className="py-2 pl-2 text-right">
                        <button
                          type="button"
                          onClick={() => void handleDeleteAporte(a.id)}
                          disabled={deletingAporteId === a.id}
                          aria-label="Excluir aporte"
                          className="p-1 rounded-lg text-muted hover:text-rose-500 hover:bg-rose-500/10 cursor-pointer disabled:opacity-50"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </GemaCard>

      {/* Lista de Pedidos Entregues (vw_pedidos_completos) */}
      <GemaCard padding="sm" className="space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-xs font-bold uppercase tracking-wide text-muted">
            Pedidos Entregues ({deliveredOrdersInPeriod.length})
          </h2>
          <Badge tone="success">
            {formatBRL(activeSummary.faturamento_total)}
          </Badge>
        </div>

        {deliveredOrdersInPeriod.length === 0 ? (
          <p className="text-xs text-muted py-3 text-center">
            Nenhum pedido entregue neste período.
          </p>
        ) : (
          <div className="overflow-x-auto -mx-1 px-1">
            <table className="w-full text-left border-collapse min-w-[540px]">
              <thead>
                <tr className="border-b border-border text-[10px] uppercase tracking-wide text-muted">
                  <th className="py-1.5 pr-2 font-bold">Data</th>
                  <th className="py-1.5 px-2 font-bold">Cliente</th>
                  <th className="py-1.5 px-2 font-bold">Itens</th>
                  <th className="py-1.5 px-2 font-bold text-right">Taxa</th>
                  <th className="py-1.5 pl-2 font-bold text-right">Total</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/70 text-xs">
                {deliveredOrdersInPeriod.map((o) => (
                  <tr
                    key={o.id}
                    className="hover:bg-surface-2/60 transition-colors"
                  >
                    <td className="py-2 pr-2 font-mono-num text-muted whitespace-nowrap">
                      {formatarDataBR(getOrderEffectiveDateISO(o))}
                    </td>
                    <td className="py-2 px-2 font-bold text-ink truncate max-w-[140px]">
                      {o.cliente_nome}
                    </td>
                    <td className="py-2 px-2 text-muted truncate max-w-[200px]">
                      {summarizeOrderItems(o)}
                    </td>
                    <td className="py-2 px-2 text-right font-mono-num text-primary whitespace-nowrap">
                      {formatBRL(Number(o.taxa_entrega) || 0)}
                    </td>
                    <td className="py-2 pl-2 text-right font-mono-num font-bold text-emerald-600 dark:text-emerald-400 whitespace-nowrap">
                      {formatBRL(Number(o.valor_total) || 0)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </GemaCard>

      {/* Modal: + Registrar Aporte */}
      <ModalShell
        open={aporteModalOpen}
        onClose={() => !savingAporte && setAporteModalOpen(false)}
        title="Registrar Aporte em Anúncio"
        subtitle="Salva em vendedor_aportes_anuncio para cálculo de ROI e CPA"
        icon={<Megaphone className="w-5 h-5" />}
        headerTone="gradient"
        maxWidth="sm"
      >
        <form onSubmit={handleSaveAporte} className="p-4 space-y-3">
          <label className="block space-y-1">
            <span className="text-[11px] font-bold uppercase text-muted">
              Vendedor
            </span>
            <select
              value={aporteSellerId}
              onChange={(e) => setAporteSellerId(e.target.value)}
              required
              className="w-full h-10 px-3 rounded-xl bg-surface-2 border border-border text-sm font-semibold text-ink outline-none focus:border-primary"
            >
              {sellers.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.nome}
                </option>
              ))}
            </select>
          </label>

          <div className="grid grid-cols-2 gap-2.5">
            <label className="block space-y-1">
              <span className="text-[11px] font-bold uppercase text-muted">
                Data do Aporte
              </span>
              <input
                type="date"
                value={aporteDate}
                onChange={(e) => setAporteDate(e.target.value)}
                required
                className="w-full h-10 px-2.5 rounded-xl bg-surface-2 border border-border text-xs font-semibold text-ink outline-none focus:border-primary"
              />
            </label>

            <label className="block space-y-1">
              <span className="text-[11px] font-bold uppercase text-muted">
                Valor (R$)
              </span>
              <input
                type="text"
                inputMode="decimal"
                placeholder="Ex.: 150,00"
                value={aporteValor}
                onChange={(e) => setAporteValor(e.target.value)}
                required
                className="w-full h-10 px-3 rounded-xl bg-surface-2 border border-border text-sm font-mono-num font-bold text-ink outline-none focus:border-primary"
              />
            </label>
          </div>

          <label className="block space-y-1">
            <span className="text-[11px] font-bold uppercase text-muted">
              Descrição (opcional)
            </span>
            <input
              type="text"
              placeholder="Ex.: Tráfego Meta Ads — campanha semana"
              value={aporteDescricao}
              onChange={(e) => setAporteDescricao(e.target.value)}
              className="w-full h-10 px-3 rounded-xl bg-surface-2 border border-border text-sm text-ink outline-none focus:border-primary"
            />
          </label>

          <div className="flex items-center justify-end gap-2 pt-2 border-t border-border">
            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled={savingAporte}
              onClick={() => setAporteModalOpen(false)}
            >
              Cancelar
            </Button>
            <Button
              type="submit"
              variant="gradient"
              size="sm"
              disabled={savingAporte}
            >
              {savingAporte ? 'Salvando...' : 'Salvar Aporte'}
            </Button>
          </div>
        </form>
      </ModalShell>
    </div>
  );
};
