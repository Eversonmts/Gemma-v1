import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowDownRight,
  ArrowUpRight,
  Award,
  Bot,
  Boxes,
  CheckCircle2,
  Eye,
  Filter,
  Package,
  Plus,
  Receipt,
  RotateCcw,
  Search,
  Truck,
  Users,
  Wallet,
} from 'lucide-react';
import toast from 'react-hot-toast';
import { supabase } from '../lib/supabase';
import {
  formatBRL,
  formatScheduleLabel,
  formatShortDate,
  getPeriodRange,
  todayISO,
} from '../lib/format';
import {
  fetchFinanceiroComissoesSemanal,
  getThursdayCycleRange,
  isCurrentWeeklyCycle,
} from '../lib/commissionApi';
import {
  checkFinanceiroPodeOperar,
  classificarLancamentoExtrato,
  EMPTY_FINANCEIRO_SALDOS,
  EMPTY_FINANCEIRO_VALOR_ESTOQUE,
  estornarLancamentoFinanceiro,
  fetchFinanceiroExtrato,
  fetchFinanceiroResultadoEntregas,
  fetchFinanceiroSaldos,
  fetchFinanceiroSaldosFiado,
  fetchFinanceiroValorEstoque,
  lancarMovimentacaoManual,
  registrarPagamentoFiado,
} from '../lib/financeApi';
import {
  FinancialAccount,
  FinanceiroComissaoSemanal,
  FinanceiroExtratoItem,
  FinanceiroResultadoEntrega,
  FinanceiroSaldoFiado,
  FinanceiroSaldos,
  FinanceiroValorEstoque,
  MovementType,
  Pedido,
  UsuarioEquipe,
} from '../types/gema';
import {
  extractSupabaseError,
  SupabaseErrorAlert,
  SupabaseErrorState,
} from '../components/SupabaseErrorAlert';
import { GemaCard, StatCard } from '../components/ui/Card';
import { Button } from '../components/ui/Button';
import { Badge } from '../components/ui/Badge';
import { ModalShell } from '../components/ui/Modal';
import { SparklineBars } from '../components/ui/Charts';
import { EmptyState } from '../components/ui/EmptyState';
import { FinanceCommissionsTab } from '../components/FinanceCommissionsTab';
import { AdminAIChatPanel } from '../components/AdminAIChatPanel';

interface FinanceViewProps {
  refreshTrigger: number;
  currentUser?: UsuarioEquipe | null;
  onOpenNewOrder: () => void;
  onDataChanged: () => void;
  onOpenResellers: () => void;
}

type FinanceSubTab =
  | 'extrato'
  | 'vendedores'
  | 'fiado'
  | 'despesas'
  | 'atendimento_ia';
type AccountFilter = 'todas' | 'mercadorias' | 'entregas' | 'pendente';
type TypeFilter = 'todos' | 'entrada' | 'saida' | 'estorno';
type ExtractPeriodFilter = 'todos' | 'hoje' | 'semana' | 'mes' | 'personalizado';

const EXPENSE_CATEGORIES = [
  'Combustível',
  'Manutenção',
  'Uber',
  'Frete',
  'Embalagem',
  'Insumos',
  'Impostos e taxas',
  'Outros',
];

const INCOME_CATEGORIES = ['Venda Avulsa', 'Reembolso', 'Ajuste de Caixa', 'Outros'];

function suggestAccountForMovement(mov: FinanceiroExtratoItem): FinancialAccount | null {
  const cat = (mov.categoria || '').toLowerCase();
  const desc = (mov.descricao || '').toLowerCase();
  if (
    cat.includes('combust') ||
    cat.includes('manuten') ||
    cat.includes('uber') ||
    cat.includes('frete') ||
    cat.includes('entrega') ||
    desc.includes('uber') ||
    desc.includes('frete') ||
    desc.includes('gasolina')
  ) {
    return 'entregas';
  }
  if (cat.includes('embalag') || cat.includes('insumo') || cat.includes('venda')) {
    return 'mercadorias';
  }
  return null;
}

export const FinanceView: React.FC<FinanceViewProps> = ({
  refreshTrigger,
  currentUser = null,
  onOpenNewOrder,
  onDataChanged,
  onOpenResellers,
}) => {
  const isAdmin = currentUser?.perfil === 'admin';
  const canViewFinance = isAdmin || Boolean(currentUser?.ver_financeiro);
  const canCreateOrder = isAdmin && Boolean(currentUser?.criar_pedidos);
  const canOpenResellers =
    isAdmin &&
    Boolean(currentUser?.gerenciar_fiado_revenda || currentUser?.ver_todos_clientes);

  const [canOperateRPC, setCanOperateRPC] = useState(false);
  const [saldos, setSaldos] = useState<FinanceiroSaldos>(EMPTY_FINANCEIRO_SALDOS);
  const [valorEstoque, setValorEstoque] = useState<FinanceiroValorEstoque>(
    EMPTY_FINANCEIRO_VALOR_ESTOQUE
  );
  const [extrato, setExtrato] = useState<FinanceiroExtratoItem[]>([]);
  const [saldosFiado, setSaldosFiado] = useState<FinanceiroSaldoFiado[]>([]);
  const [resultadosEntrega, setResultadosEntrega] = useState<
    FinanceiroResultadoEntrega[]
  >([]);
  const [sellerWeeklyRows, setSellerWeeklyRows] = useState<FinanceiroComissaoSemanal[]>(
    []
  );
  const [linkableOrders, setLinkableOrders] = useState<
    Pick<Pedido, 'id' | 'cliente_nome' | 'data_entrega' | 'status'>[]
  >([]);

  const [loading, setLoading] = useState(true);
  const [supabaseError, setSupabaseError] = useState<SupabaseErrorState | null>(null);

  // Navigation & filters
  const [activeSubTab, setActiveSubTab] = useState<FinanceSubTab>('extrato');
  const [accountFilter, setAccountFilter] = useState<AccountFilter>('todas');
  const [typeFilter, setTypeFilter] = useState<TypeFilter>('todos');
  const [categoryFilter, setCategoryFilter] = useState<string>('todas');
  const [periodFilter, setPeriodFilter] = useState<ExtractPeriodFilter>('mes');
  const [customStart, setCustomStart] = useState(todayISO());
  const [customEnd, setCustomEnd] = useState(todayISO());
  const [searchQuery, setSearchQuery] = useState('');
  const sectionAnchorRef = useRef<HTMLDivElement | null>(null);

  // Modal: Novo Lançamento (Despesa / Entrada)
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [modalError, setModalError] = useState<SupabaseErrorState | null>(null);
  const [saving, setSaving] = useState(false);
  const [movTipo, setMovTipo] = useState<'entrada' | 'saida'>('saida');
  const [movConta, setMovConta] = useState<FinancialAccount>('entregas');
  const [movCategoria, setMovCategoria] = useState(EXPENSE_CATEGORIES[0]);
  const [movDescricao, setMovDescricao] = useState('');
  const [movValor, setMovValor] = useState('');
  const [movData, setMovData] = useState(todayISO());
  const [movObs, setMovObs] = useState('');
  const [movPedidoId, setMovPedidoId] = useState('');

  // Modal: Detalhes & Estorno (Sem exclusão direta!)
  const [selectedMov, setSelectedMov] = useState<FinanceiroExtratoItem | null>(null);
  const [showEstornoForm, setShowEstornoForm] = useState(false);
  const [estornoMotivo, setEstornoMotivo] = useState('');
  const [reversing, setReversing] = useState(false);
  const [detailError, setDetailError] = useState<SupabaseErrorState | null>(null);

  // Modal: Receber Fiado
  const [fiadoTarget, setFiadoTarget] = useState<FinanceiroSaldoFiado | null>(null);
  const [fiadoValor, setFiadoValor] = useState('');
  const [fiadoData, setFiadoData] = useState(todayISO());
  const [fiadoObs, setFiadoObs] = useState('');
  const [receivingFiado, setReceivingFiado] = useState(false);
  const [fiadoModalError, setFiadoModalError] = useState<SupabaseErrorState | null>(
    null
  );

  // Classificação manual de legados
  const [classifyingId, setClassifyingId] = useState<string | null>(null);

  const canOperate =
    canOperateRPC && (isAdmin || Boolean(currentUser?.lancar_despesas));

  const navigateToSection = useCallback((tab: FinanceSubTab, shouldScroll = true) => {
    setActiveSubTab(tab);
    if (shouldScroll) {
      setTimeout(() => {
        sectionAnchorRef.current?.scrollIntoView({
          behavior: 'smooth',
          block: 'start',
        });
      }, 40);
    }
  }, []);

  const loadData = useCallback(async () => {
    if (!canViewFinance) {
      setLoading(false);
      return;
    }

    setLoading(true);
    try {
      const [
        podeOpRes,
        saldosRes,
        estoqueRes,
        extratoRes,
        fiadoRes,
        entregasRes,
        pedRes,
        sellersRes,
      ] = await Promise.all([
        checkFinanceiroPodeOperar(currentUser),
        fetchFinanceiroSaldos(),
        fetchFinanceiroValorEstoque(),
        fetchFinanceiroExtrato({ limit: 400 }),
        fetchFinanceiroSaldosFiado(),
        fetchFinanceiroResultadoEntregas({ limit: 300 }),
        supabase
          .from('pedidos')
          .select('id, cliente_nome, data_entrega, status')
          .neq('status', 'cancelado')
          .order('data_entrega', { ascending: false })
          .limit(80),
        isAdmin
          ? fetchFinanceiroComissoesSemanal()
          : Promise.resolve({ ok: true, data: [] as FinanceiroComissaoSemanal[] }),
      ]);

      if (!saldosRes.ok && saldosRes.error) {
        setSupabaseError(saldosRes.error);
        return;
      }
      if (!estoqueRes.ok && estoqueRes.error) {
        setSupabaseError(estoqueRes.error);
        return;
      }
      if (!extratoRes.ok && extratoRes.error) {
        setSupabaseError(extratoRes.error);
        return;
      }
      if (!fiadoRes.ok && fiadoRes.error) {
        setSupabaseError(fiadoRes.error);
        return;
      }
      if (!entregasRes.ok && entregasRes.error) {
        setSupabaseError(entregasRes.error);
        return;
      }

      setSupabaseError(null);
      setCanOperateRPC(podeOpRes.ok ? Boolean(podeOpRes.data) : false);
      setSaldos(saldosRes.data || EMPTY_FINANCEIRO_SALDOS);
      setValorEstoque(estoqueRes.data || EMPTY_FINANCEIRO_VALOR_ESTOQUE);
      setExtrato(extratoRes.data || []);
      setSaldosFiado(fiadoRes.data || []);
      setResultadosEntrega(entregasRes.data || []);
      setSellerWeeklyRows(sellersRes.ok ? sellersRes.data || [] : []);
      if (!pedRes.error && pedRes.data) {
        setLinkableOrders(
          pedRes.data as Pick<Pedido, 'id' | 'cliente_nome' | 'data_entrega' | 'status'>[]
        );
      }
    } catch (err: any) {
      setSupabaseError(extractSupabaseError(err, 'Erro ao carregar dados financeiros.'));
    } finally {
      setLoading(false);
    }
  }, [canViewFinance, isAdmin, currentUser]);

  useEffect(() => {
    loadData();
  }, [loadData, refreshTrigger]);

  const availableCategories = useMemo(() => {
    const set = new Set<string>();
    for (const item of extrato) {
      if (item.categoria) set.add(item.categoria);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [extrato]);

  const pendingClassificationRows = useMemo(
    () => extrato.filter((item) => !item.conta_financeira),
    [extrato]
  );

  const expenseRows = useMemo(
    () => extrato.filter((item) => item.tipo === 'saida' && !item.ja_estornado),
    [extrato]
  );

  const sellerOverview = useMemo(() => {
    const fallbackCycle = getThursdayCycleRange();
    if (sellerWeeklyRows.length === 0) {
      return {
        ativos: 0,
        entregues: 0,
        volume: 0,
        totalComissao: 0,
        saldoAPagar: 0,
        cicloLabel: fallbackCycle.label,
      };
    }

    const currentRow = sellerWeeklyRows.find((r) =>
      isCurrentWeeklyCycle(r.ciclo_inicio, r.ciclo_fim)
    );
    const targetCycleKey = (currentRow || sellerWeeklyRows[0]).ciclo_chave;
    const cycleRows = sellerWeeklyRows.filter((r) => r.ciclo_chave === targetCycleKey);
    const cicloLabel = cycleRows[0]?.ciclo_label || fallbackCycle.label;

    return cycleRows.reduce(
      (acc, r) => {
        if (r.vendedor_ativo) acc.ativos += 1;
        acc.entregues += r.pedidos_entregues;
        acc.volume += r.volume_total_vendas;
        acc.totalComissao += r.valor_comissao_total;
        acc.saldoAPagar += r.saldo_a_receber;
        return acc;
      },
      {
        ativos: 0,
        entregues: 0,
        volume: 0,
        totalComissao: 0,
        saldoAPagar: 0,
        cicloLabel,
      }
    );
  }, [sellerWeeklyRows]);

  const filteredExtrato = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const range =
      periodFilter === 'todos'
        ? null
        : periodFilter === 'personalizado'
        ? {
            start: customStart <= customEnd ? customStart : customEnd,
            end: customStart <= customEnd ? customEnd : customStart,
          }
        : getPeriodRange(periodFilter);

    return extrato.filter((item) => {
      if (accountFilter === 'mercadorias' && item.conta_financeira !== 'mercadorias') {
        return false;
      }
      if (accountFilter === 'entregas' && item.conta_financeira !== 'entregas') {
        return false;
      }
      if (accountFilter === 'pendente' && item.conta_financeira !== null) {
        return false;
      }
      if (typeFilter !== 'todos' && item.tipo !== typeFilter) {
        return false;
      }
      if (categoryFilter !== 'todas' && item.categoria !== categoryFilter) {
        return false;
      }
      if (range) {
        const d = (item.data_movimentacao || item.created_at || '').slice(0, 10);
        if (d < range.start || d > range.end) return false;
      }
      if (q) {
        const hay = [
          item.descricao,
          item.categoria,
          item.motivo_estorno,
          item.pedido_cliente_nome,
          item.pedido_id,
          item.usuario_nome,
        ]
          .filter(Boolean)
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [
    extrato,
    accountFilter,
    typeFilter,
    categoryFilter,
    periodFilter,
    customStart,
    customEnd,
    searchQuery,
  ]);

  const openMovementModal = (
    tipo: Extract<MovementType, 'entrada' | 'saida'>,
    contaDefault?: FinancialAccount
  ) => {
    setMovTipo(tipo);
    setMovConta(contaDefault || (tipo === 'saida' ? 'entregas' : 'mercadorias'));
    setMovCategoria(tipo === 'saida' ? EXPENSE_CATEGORIES[0] : INCOME_CATEGORIES[0]);
    setMovDescricao('');
    setMovValor('');
    setMovData(todayISO());
    setMovObs('');
    setMovPedidoId('');
    setModalError(null);
    setIsModalOpen(true);
  };

  const handleSaveMovement = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canOperate) {
      toast.error('Você não possui permissão de escrita financeira.');
      return;
    }

    const numericValor = Number(String(movValor).replace(',', '.'));
    if (!movDescricao.trim()) {
      toast.error('Informe a descrição do lançamento');
      return;
    }
    if (!numericValor || numericValor <= 0) {
      toast.error('Informe um valor maior que zero');
      return;
    }

    setSaving(true);
    setModalError(null);
    try {
      const res = await lancarMovimentacaoManual(
        {
          tipo: movTipo,
          conta: movConta,
          categoria: movCategoria,
          descricao: movDescricao.trim(),
          observacao: movTipo === 'entrada' ? movObs.trim() || null : null,
          valor: Number(numericValor.toFixed(2)),
          data: movData || todayISO(),
          pedidoId:
            movTipo === 'saida' && movConta === 'entregas' && movPedidoId
              ? movPedidoId
              : null,
        },
        currentUser
      );

      if (!res.ok) {
        if (res.error) {
          setModalError(res.error);
          setSupabaseError(res.error);
        }
        return;
      }

      toast.success(
        movTipo === 'saida'
          ? `Despesa registrada na conta ${movConta === 'entregas' ? 'Entregas' : 'Mercadorias'}`
          : `Entrada registrada na conta ${movConta === 'entregas' ? 'Entregas' : 'Mercadorias'}`
      );
      setIsModalOpen(false);
      await loadData();
      onDataChanged();
    } catch (err: any) {
      const parsed = extractSupabaseError(err, 'Erro ao salvar lançamento');
      setModalError(parsed);
      setSupabaseError(parsed);
    } finally {
      setSaving(false);
    }
  };

  const handleConfirmEstorno = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedMov) return;
    if (!estornoMotivo.trim()) {
      toast.error('Informe o motivo obrigatório do estorno');
      return;
    }

    setReversing(true);
    setDetailError(null);
    const res = await estornarLancamentoFinanceiro(
      selectedMov,
      estornoMotivo.trim(),
      currentUser
    );
    setReversing(false);

    if (!res.ok) {
      if (res.error) setDetailError(res.error);
      return;
    }

    toast.success('Estorno compensatório registrado no livro-razão');
    setSelectedMov(null);
    setShowEstornoForm(false);
    setEstornoMotivo('');
    await loadData();
    onDataChanged();
  };

  const handleClassifyPending = async (id: string, conta: FinancialAccount) => {
    if (!isAdmin) return;
    setClassifyingId(id);
    setSupabaseError(null);
    const res = await classificarLancamentoExtrato(id, conta);
    setClassifyingId(null);

    if (!res.ok) {
      if (res.error) setSupabaseError(res.error);
      return;
    }

    toast.success(
      `Lançamento classificado em ${conta === 'mercadorias' ? 'Mercadorias' : 'Entregas'}`
    );
    await loadData();
    onDataChanged();
  };

  const openReceiveFiadoModal = (row: FinanceiroSaldoFiado) => {
    setFiadoTarget(row);
    setFiadoValor(
      Number(row.saldo_aberto) > 0 ? String(Number(row.saldo_aberto).toFixed(2)) : ''
    );
    setFiadoData(todayISO());
    setFiadoObs('');
    setFiadoModalError(null);
  };

  const handleConfirmReceiveFiado = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!fiadoTarget) return;
    const numericVal = Number(String(fiadoValor).replace(',', '.'));
    if (!numericVal || numericVal <= 0) {
      toast.error('Informe um valor recebido maior que zero');
      return;
    }

    setReceivingFiado(true);
    setFiadoModalError(null);
    const res = await registrarPagamentoFiado(
      {
        clienteId: fiadoTarget.cliente_id,
        valor: Number(numericVal.toFixed(2)),
        data: fiadoData || todayISO(),
        observacao: fiadoObs.trim() || null,
      },
      currentUser
    );
    setReceivingFiado(false);

    if (!res.ok) {
      if (res.error) setFiadoModalError(res.error);
      return;
    }

    toast.success(
      `Recebido: ${formatBRL(numericVal)} na conta Mercadorias`
    );
    setFiadoTarget(null);
    await loadData();
    onDataChanged();
  };

  const openFiadoList = useMemo(
    () => saldosFiado.filter((r) => Number(r.saldo_aberto) > 0),
    [saldosFiado]
  );

  const deliveryTotals = useMemo(() => {
    return resultadosEntrega.reduce(
      (acc, r) => {
        if (r.status === 'cancelado') return acc;
        acc.taxas += Number(r.taxa_entrega_cobrada) || 0;
        acc.custos += Number(r.custo_real_entrega) || 0;
        acc.resultado += Number(r.resultado_entrega) || 0;
        return acc;
      },
      { taxas: 0, custos: 0, resultado: 0 }
    );
  }, [resultadosEntrega]);

  const mercadoriasSparkline = useMemo(() => {
    const items = extrato
      .filter((m) => m.conta_financeira === 'mercadorias' && !m.ja_estornado && !m.eh_estorno)
      .slice(0, 12)
      .reverse();
    if (items.length === 0) return [];
    let running = 0;
    return items.map((m) => {
      const val = Number(m.valor) || 0;
      running += m.tipo === 'entrada' ? val : -val;
      return Number(running.toFixed(2));
    });
  }, [extrato]);

  const deliveryExpenseBreakdown = useMemo(() => {
    const map = new Map<string, number>();
    let total = 0;
    for (const m of extrato) {
      if (m.conta_financeira !== 'entregas') continue;
      if (m.tipo !== 'saida' || m.ja_estornado) continue;
      const cat = m.categoria?.trim() || 'Outros';
      const val = Math.max(0, Number(m.valor) || 0);
      map.set(cat, (map.get(cat) || 0) + val);
      total += val;
    }
    return {
      total,
      categories: Array.from(map.entries())
        .map(([name, value]) => ({
          name,
          value,
          pct: total > 0 ? Math.round((value / total) * 100) : 0,
        }))
        .sort((a, b) => b.value - a.value)
        .slice(0, 4),
    };
  }, [extrato]);

  if (!canViewFinance) {
    return (
      <GemaCard className="px-6 py-12 text-center">
        <p className="text-sm font-semibold text-ink">Acesso restrito ao Administrador</p>
        <p className="text-xs text-muted mt-1">
          Os dados financeiros de mercadorias, entregas e estornos são confidenciais.
        </p>
      </GemaCard>
    );
  }

  const entregasDeficit = saldos.saldo_entregas < 0;
  const resultadoTotalCaixa = saldos.saldo_mercadorias + saldos.saldo_entregas;

  return (
    <div className="w-full max-w-full space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="min-w-0">
          <div className="inline-flex items-center gap-2 mb-1">
            <Badge tone="purple">Gestão Financeira</Badge>
          </div>
          <h1 className="font-display text-2xl sm:text-3xl font-extrabold tracking-tight text-ink">
            Financeiro — Contas Separadas
          </h1>
          <p className="text-sm text-muted mt-0.5">
            Saldos independentes de Mercadorias e Entregas, extrato oficial, fiado e estornos.
          </p>
        </div>

        {(canOperate || canCreateOrder) && (
          <div className="flex flex-wrap items-center gap-2">
            {canOperate && (
              <>
                <Button
                  variant="secondary"
                  onClick={() => openMovementModal('saida', 'entregas')}
                  leftIcon={<Plus className="w-4 h-4 text-danger" />}
                >
                  Lançar Despesa
                </Button>
                <Button
                  variant="outline"
                  onClick={() => openMovementModal('entrada', 'mercadorias')}
                  leftIcon={<Plus className="w-4 h-4 text-primary" />}
                >
                  Entrada Avulsa
                </Button>
              </>
            )}
            {canCreateOrder && (
              <Button
                variant="gradient"
                onClick={onOpenNewOrder}
                className="hidden sm:inline-flex"
                leftIcon={<Plus className="w-4 h-4" />}
              >
                Novo Pedido
              </Button>
            )}
          </div>
        )}
      </div>

      <SupabaseErrorAlert
        error={supabaseError}
        onDismiss={() => setSupabaseError(null)}
      />

      {/* Prominent Top Primary Navigation Buttons (Sem submenus escondidos) */}
      <div
        className={`grid grid-cols-2 gap-3 ${
          isAdmin ? 'sm:grid-cols-3 lg:grid-cols-5' : 'sm:grid-cols-3'
        }`}
      >
        {(
          [
            {
              id: 'extrato' as FinanceSubTab,
              label: 'Caixa & Extrato',
              helper: `${extrato.length} lançamentos`,
              badge: String(extrato.length),
              badgeTone: 'purple' as const,
              icon: <Wallet className="w-5 h-5" />,
            },
            ...(isAdmin
              ? [
                  {
                    id: 'vendedores' as FinanceSubTab,
                    label: 'Vendedores & Comissões',
                    helper: 'Metas, vendas e faixas',
                    badge: `${sellerOverview.ativos} ${
                      sellerOverview.ativos === 1 ? 'ativo' : 'ativos'
                    }`,
                    badgeTone: 'success' as const,
                    icon: <Users className="w-5 h-5" />,
                  },
                ]
              : []),
            {
              id: 'fiado' as FinanceSubTab,
              label: 'Contas a Receber (Fiado)',
              helper: formatBRL(saldos.total_a_receber),
              badge: `${openFiadoList.length} ${
                openFiadoList.length === 1 ? 'conta' : 'contas'
              }`,
              badgeTone: openFiadoList.length > 0 ? ('warning' as const) : ('neutral' as const),
              icon: <ArrowUpRight className="w-5 h-5" />,
            },
            {
              id: 'despesas' as FinanceSubTab,
              label: 'Despesas & Lançamentos',
              helper:
                pendingClassificationRows.length > 0
                  ? `${pendingClassificationRows.length} p/ classificar`
                  : 'Custos, entregas e ajustes',
              badge: `${expenseRows.length} saídas`,
              badgeTone:
                pendingClassificationRows.length > 0
                  ? ('warning' as const)
                  : ('neutral' as const),
              icon: <Receipt className="w-5 h-5" />,
            },
            ...(isAdmin
              ? [
                  {
                    id: 'atendimento_ia' as FinanceSubTab,
                    label: 'Atendimento IA & Links',
                    helper: 'Chat público com Gemini',
                    badge: 'IA 24h',
                    badgeTone: 'purple' as const,
                    icon: <Bot className="w-5 h-5" />,
                  },
                ]
              : []),
          ] as const
        ).map((nav) => {
          const active = activeSubTab === nav.id;
          return (
            <button
              key={nav.id}
              type="button"
              onClick={() => navigateToSection(nav.id, true)}
              className={`min-h-[96px] p-4 rounded-2xl border text-left transition-all cursor-pointer flex flex-col justify-between gap-2.5 ${
                active
                  ? 'gema-gradient text-white border-transparent shadow-md'
                  : 'bg-surface border-border text-ink hover:border-primary/40 hover:bg-surface-2/60 gema-card-shadow'
              }`}
            >
              <div className="flex items-center justify-between gap-2 w-full">
                <div
                  className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
                    active
                      ? 'bg-white/20 text-white'
                      : 'bg-primary-soft text-primary'
                  }`}
                >
                  {nav.icon}
                </div>
                <span
                  className={`px-2.5 py-0.5 rounded-full text-[11px] font-bold font-mono-num whitespace-nowrap ${
                    active
                      ? 'bg-white/20 text-white'
                      : nav.badgeTone === 'success'
                        ? 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800/60'
                        : nav.badgeTone === 'warning'
                          ? 'bg-amber-50 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 border border-amber-200 dark:border-amber-800/60'
                          : 'bg-surface-2 text-ink border border-border'
                  }`}
                >
                  {nav.badge}
                </span>
              </div>

              <div className="min-w-0">
                <p
                  className={`font-display text-sm sm:text-base font-bold leading-snug ${
                    active ? 'text-white' : 'text-ink'
                  }`}
                >
                  {nav.label}
                </p>
                <p
                  className={`text-[11px] truncate mt-0.5 ${
                    active ? 'text-white/80' : 'text-muted'
                  }`}
                >
                  {nav.helper}
                </p>
              </div>
            </button>
          );
        })}
      </div>

      {/* Pending classification banner */}
      {saldos.qtd_pendente_classificacao > 0 && (
        <div className="p-4 rounded-2xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/60 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-3">
            <div className="w-9 h-9 rounded-xl bg-amber-100 dark:bg-amber-900/60 text-amber-700 dark:text-amber-300 flex items-center justify-center shrink-0">
              <AlertTriangle className="w-5 h-5" />
            </div>
            <div>
              <p className="text-sm font-bold text-amber-950 dark:text-amber-200">
                {saldos.qtd_pendente_classificacao}{' '}
                {saldos.qtd_pendente_classificacao === 1
                  ? 'lançamento antigo aguardando classificação'
                  : 'lançamentos antigos aguardam classificação'}
              </p>
              <p className="text-xs text-amber-800 dark:text-amber-300/80">
                Lançamentos legados sem conta definida não foram atribuídos automaticamente
                a Mercadorias nem a Entregas. Revise e classifique manualmente.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => navigateToSection('despesas', true)}
            className="min-h-[38px] px-4 rounded-xl bg-amber-900 hover:bg-amber-950 dark:bg-amber-500 dark:text-slate-950 text-white text-xs font-bold cursor-pointer whitespace-nowrap shrink-0 self-start sm:self-center"
          >
            Revisar ({saldos.qtd_pendente_classificacao})
          </button>
        </div>
      )}

      {/* Top Hero Strip: Resultado Total de Caixa + Mercadoria em Estoque + Total a Receber */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <StatCard
          gradient
          label="Resultado Total de Caixa"
          value={loading ? '—' : formatBRL(resultadoTotalCaixa)}
          helper="Caixa Total Consolidado somando Mercadorias + Entregas"
          icon={<ArrowUpRight className="w-5 h-5" />}
          actionHint="Consolidado"
        />

        <StatCard
          label="Mercadoria em Estoque (Preço Final)"
          value={loading ? '—' : formatBRL(valorEstoque.valor_total_venda)}
          helper={`Valor potencial de venda (${valorEstoque.total_unidades_estoque} un. em estoque)`}
          icon={<Boxes className="w-5 h-5" />}
          tone="purple"
        />

        <StatCard
          label="Total a Receber (Fiado)"
          value={loading ? '—' : formatBRL(saldos.total_a_receber)}
          helper="Saldo em aberto na carteira de clientes/revenda"
          icon={<Wallet className="w-5 h-5" />}
          tone="warning"
          actionHint={`${openFiadoList.length} ${
            openFiadoList.length === 1 ? 'conta' : 'contas'
          }`}
          onClick={() => navigateToSection('fiado', true)}
        />
      </div>

      {/* Two Prominent Independent Account Cards: MERCADORIAS & ENTREGAS */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {/* CARTÃO MERCADORIAS */}
        <GemaCard className="flex flex-col justify-between gap-5">
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-11 h-11 rounded-2xl bg-primary-soft text-primary flex items-center justify-center shrink-0">
                <Package className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <h2 className="font-display text-base sm:text-lg font-bold text-ink truncate">
                  Conta Mercadorias
                </h2>
                <p className="text-xs text-muted truncate">
                  Caixa Produtos · Vendas pagas e recebimentos
                </p>
              </div>
            </div>
            <Badge tone="purple">Conta Produtos</Badge>
          </div>

          <div className="flex flex-wrap items-end justify-between gap-4">
            <div>
              <span className="text-[11px] font-semibold uppercase tracking-wider text-muted">
                Saldo Atual
              </span>
              <p
                className={`font-mono-num text-3xl font-extrabold tracking-tight mt-0.5 ${
                  saldos.saldo_mercadorias >= 0 ? 'text-primary' : 'text-danger'
                }`}
              >
                {loading ? '—' : formatBRL(saldos.saldo_mercadorias)}
              </p>
            </div>

            <div className="flex items-center gap-4">
              <div>
                <span className="text-[11px] font-medium text-muted flex items-center gap-1">
                  <ArrowUpRight className="w-3.5 h-3.5 text-success" />
                  Entradas
                </span>
                <p className="font-mono-num text-sm font-bold text-success mt-0.5">
                  +{formatBRL(saldos.receitas_mercadorias)}
                </p>
              </div>
              <div className="h-8 w-px bg-border" />
              <div>
                <span className="text-[11px] font-medium text-muted flex items-center gap-1">
                  <ArrowDownRight className="w-3.5 h-3.5 text-danger" />
                  Saídas
                </span>
                <p className="font-mono-num text-sm font-bold text-danger mt-0.5">
                  -{formatBRL(saldos.despesas_mercadorias)}
                </p>
              </div>
            </div>
          </div>

          <div className="pt-3 border-t border-border space-y-2">
            <div className="flex items-center justify-between text-[11px] font-semibold text-muted">
              <span>Evolução recente do fluxo (últimos lançamentos)</span>
              <button
                type="button"
                onClick={() => {
                  setAccountFilter('mercadorias');
                  navigateToSection('extrato', true);
                }}
                className="text-primary hover:underline cursor-pointer"
              >
                Filtrar extrato →
              </button>
            </div>
            <SparklineBars
              values={mercadoriasSparkline}
              tone={saldos.saldo_mercadorias >= 0 ? 'purple' : 'danger'}
              height={46}
            />
          </div>
        </GemaCard>

        {/* CARTÃO ENTREGAS */}
        <GemaCard
          className={`flex flex-col justify-between gap-5 ${
            entregasDeficit
              ? 'border-rose-300 dark:border-rose-800/70 bg-rose-50/35 dark:bg-rose-950/20'
              : ''
          }`}
        >
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <div
                className={`w-11 h-11 rounded-2xl flex items-center justify-center shrink-0 ${
                  entregasDeficit
                    ? 'bg-rose-100 text-rose-600 dark:bg-rose-950/70 dark:text-rose-300'
                    : 'bg-emerald-50 text-emerald-600 dark:bg-emerald-950/60 dark:text-emerald-400'
                }`}
              >
                <Truck className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <h2 className="font-display text-base sm:text-lg font-bold text-ink truncate">
                  Conta Entregas
                </h2>
                <p className="text-xs text-muted truncate">
                  Taxas Recebidas − Custos MotoUber · Conta Isolada
                </p>
              </div>
            </div>
            {entregasDeficit ? (
              <Badge tone="danger">DÉFICIT</Badge>
            ) : (
              <Badge tone="success">Saldo Positivo</Badge>
            )}
          </div>

          <div className="space-y-2.5">
            <div className="flex flex-wrap items-end justify-between gap-4">
              <div>
                <span className="text-[11px] font-semibold uppercase tracking-wider text-muted">
                  Saldo Líquido Atual
                </span>
                <p
                  className={`font-mono-num text-3xl font-extrabold tracking-tight mt-0.5 ${
                    entregasDeficit
                      ? 'text-danger'
                      : 'text-emerald-600 dark:text-emerald-400'
                  }`}
                >
                  {loading ? '—' : formatBRL(saldos.saldo_entregas)}
                </p>
              </div>

              <div className="flex items-center gap-4">
                <div>
                  <span className="text-[11px] font-medium text-muted flex items-center gap-1">
                    <ArrowUpRight className="w-3.5 h-3.5 text-success" />
                    Taxas Recebidas
                  </span>
                  <p className="font-mono-num text-sm font-bold text-success mt-0.5">
                    +{formatBRL(saldos.receitas_entregas)}
                  </p>
                </div>
                <div className="h-8 w-px bg-border" />
                <div>
                  <span className="text-[11px] font-medium text-muted flex items-center gap-1">
                    <ArrowDownRight className="w-3.5 h-3.5 text-danger" />
                    Custos MotoUber / Entrega
                  </span>
                  <p className="font-mono-num text-sm font-bold text-danger mt-0.5">
                    -{formatBRL(saldos.despesas_entregas)}
                  </p>
                </div>
              </div>
            </div>

            <p className="text-[11px] font-mono-num text-muted">
              Saldo líquido: Taxas recebidas ({formatBRL(saldos.receitas_entregas)}) −
              Custos MotoUber/Frete ({formatBRL(saldos.despesas_entregas)})
            </p>
          </div>

          <div className="pt-3 border-t border-border space-y-2.5">
            <div className="flex items-center justify-between text-[11px] font-semibold text-muted">
              <span>Principais custos de logística</span>
              <button
                type="button"
                onClick={() => {
                  setAccountFilter('entregas');
                  navigateToSection('extrato', true);
                }}
                className="text-primary hover:underline cursor-pointer"
              >
                Filtrar extrato →
              </button>
            </div>

            {deliveryExpenseBreakdown.categories.length === 0 ? (
              <div className="h-[46px] rounded-xl bg-surface-2/60 flex items-center justify-center text-[11px] text-muted">
                Nenhuma despesa registrada na conta Entregas
              </div>
            ) : (
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                {deliveryExpenseBreakdown.categories.map((cat) => (
                  <div
                    key={cat.name}
                    className="px-2.5 py-2 rounded-xl bg-surface-2/80 border border-border/80 min-w-0"
                  >
                    <p className="text-[10px] font-semibold text-muted truncate">
                      {cat.name}
                    </p>
                    <p className="font-mono-num text-xs font-bold text-ink mt-0.5 truncate">
                      {formatBRL(cat.value)}
                    </p>
                  </div>
                ))}
              </div>
            )}

            {entregasDeficit && (
              <p className="text-xs font-semibold text-danger flex items-center gap-1.5">
                <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                Déficit isolado de {formatBRL(Math.abs(saldos.saldo_entregas))} nas entregas.
              </p>
            )}
          </div>
        </GemaCard>
      </div>

      {/* Large Featured Highlight Container: Equipe de Vendedores & Comissões (Right below the 5 summary cards) */}
      {isAdmin && (
        <GemaCard className="border-primary/30 bg-gradient-to-br from-surface via-surface to-primary-soft/35">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-5">
            <div className="space-y-2 min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <Badge tone="purple">Comissões &amp; Metas</Badge>
                <Badge tone="success">
                  {sellerOverview.ativos}{' '}
                  {sellerOverview.ativos === 1 ? 'vendedor ativo' : 'vendedores ativos'}
                </Badge>
                <span className="text-xs font-semibold text-muted">
                  {sellerOverview.cicloLabel}
                </span>
              </div>
              <div className="flex items-center gap-3">
                <div className="w-11 h-11 rounded-2xl gema-gradient text-white flex items-center justify-center shrink-0 shadow-sm">
                  <Award className="w-5 h-5" />
                </div>
                <div className="min-w-0">
                  <h2 className="font-display text-xl sm:text-2xl font-extrabold tracking-tight text-ink">
                    Equipe de Vendedores &amp; Comissões
                  </h2>
                  <p className="text-xs sm:text-sm text-muted">
                    Ciclo semanal (Qui → Qua · Pix na Sexta): confira entregas, saldo a pagar, envie comprovantes e configure faixas.
                  </p>
                </div>
              </div>
            </div>

            <div className="flex flex-col sm:flex-row sm:items-center gap-4 shrink-0">
              <div className="grid grid-cols-3 gap-2.5 sm:gap-3">
                <div className="px-3 py-2.5 rounded-2xl bg-surface border border-border text-center">
                  <span className="block text-[10px] font-semibold uppercase tracking-wider text-muted">
                    Entregues
                  </span>
                  <strong className="font-mono-num text-base font-bold text-ink">
                    {loading ? '—' : sellerOverview.entregues}
                  </strong>
                </div>
                <div className="px-3 py-2.5 rounded-2xl bg-surface border border-border text-center">
                  <span className="block text-[10px] font-semibold uppercase tracking-wider text-muted">
                    Vendas Ciclo
                  </span>
                  <strong className="font-mono-num text-sm sm:text-base font-bold text-primary">
                    {loading ? '—' : formatBRL(sellerOverview.volume)}
                  </strong>
                </div>
                <div className="px-3 py-2.5 rounded-2xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800/60 text-center">
                  <span className="block text-[10px] font-semibold uppercase tracking-wider text-emerald-800 dark:text-emerald-300">
                    A Pagar
                  </span>
                  <strong className="font-mono-num text-sm sm:text-base font-extrabold text-emerald-700 dark:text-emerald-300">
                    {loading ? '—' : formatBRL(sellerOverview.saldoAPagar)}
                  </strong>
                </div>
              </div>

              <Button
                variant="gradient"
                size="lg"
                onClick={() => navigateToSection('vendedores', true)}
                leftIcon={<Users className="w-5 h-5" />}
                className="w-full sm:w-auto whitespace-nowrap"
              >
                Gerenciar Vendedores e Faixas
              </Button>
            </div>
          </div>
        </GemaCard>
      )}

      {/* Active Section Anchor */}
      <div ref={sectionAnchorRef} className="scroll-mt-4" />

      {/* TAB 1: EXTRATO FINANCEIRO */}
      {activeSubTab === 'extrato' && (
        <div className="w-full max-w-full space-y-4">
          <GemaCard padding="sm" className="space-y-3">
            <div className="flex flex-wrap items-center gap-2 min-w-0">
              <Filter className="w-4 h-4 text-primary shrink-0" />
              <div className="inline-flex p-1 bg-surface-2 rounded-xl border border-border overflow-x-auto max-w-full">
                {(
                  [
                    { id: 'todas', label: 'Todas Contas' },
                    { id: 'mercadorias', label: 'Mercadorias' },
                    { id: 'entregas', label: 'Entregas' },
                    { id: 'pendente', label: 'Sem Conta' },
                  ] as const
                ).map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setAccountFilter(item.id)}
                    className={`min-h-[34px] px-3 rounded-lg text-xs font-semibold whitespace-nowrap cursor-pointer transition-colors ${
                      accountFilter === item.id
                        ? 'bg-surface text-primary shadow-xs'
                        : 'text-muted hover:text-ink'
                    }`}
                  >
                    {item.label}
                  </button>
                ))}
              </div>

              <div className="inline-flex p-1 bg-surface-2 rounded-xl border border-border overflow-x-auto max-w-full">
                {(
                  [
                    { id: 'todos', label: 'Todos' },
                    { id: 'entrada', label: 'Entradas' },
                    { id: 'saida', label: 'Saídas' },
                    { id: 'estorno', label: 'Estornos' },
                  ] as const
                ).map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setTypeFilter(item.id)}
                    className={`min-h-[34px] px-3 rounded-lg text-xs font-semibold whitespace-nowrap cursor-pointer transition-colors ${
                      typeFilter === item.id
                        ? 'bg-primary text-white shadow-xs'
                        : 'text-muted hover:text-ink'
                    }`}
                  >
                    {item.label}
                  </button>
                ))}
              </div>

              <select
                value={periodFilter}
                onChange={(e) => setPeriodFilter(e.target.value as ExtractPeriodFilter)}
                className="w-full sm:w-auto max-w-full min-w-0 min-h-[40px] px-3 rounded-xl border border-border bg-surface text-xs font-semibold text-ink outline-none focus:border-primary"
              >
                <option value="hoje">Hoje</option>
                <option value="semana">Esta Semana</option>
                <option value="mes">Este Mês</option>
                <option value="todos">Todo Histórico</option>
                <option value="personalizado">Período Personalizado</option>
              </select>

              <select
                value={categoryFilter}
                onChange={(e) => setCategoryFilter(e.target.value)}
                className="w-full sm:w-auto max-w-full min-w-0 min-h-[40px] px-3 rounded-xl border border-border bg-surface text-xs font-semibold text-ink outline-none focus:border-primary"
              >
                <option value="todas">Todas categorias</option>
                {availableCategories.map((cat) => (
                  <option key={cat} value={cat}>
                    {cat}
                  </option>
                ))}
              </select>
            </div>

            {periodFilter === 'personalizado' && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-border">
                <div className="space-y-1 min-w-0">
                  <label className="block text-[11px] font-semibold text-muted">
                    Data inicial
                  </label>
                  <input
                    type="date"
                    value={customStart}
                    onChange={(e) => e.target.value && setCustomStart(e.target.value)}
                    className="w-full min-w-0 max-w-full min-h-[40px] px-3 bg-surface border border-border rounded-xl text-xs text-ink outline-none focus:border-primary"
                  />
                </div>
                <div className="space-y-1 min-w-0">
                  <label className="block text-[11px] font-semibold text-muted">
                    Data final
                  </label>
                  <input
                    type="date"
                    value={customEnd}
                    onChange={(e) => e.target.value && setCustomEnd(e.target.value)}
                    className="w-full min-w-0 max-w-full min-h-[40px] px-3 bg-surface border border-border rounded-xl text-xs text-ink outline-none focus:border-primary"
                  />
                </div>
              </div>
            )}

            <div className="relative">
              <Search className="w-4 h-4 text-muted absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Buscar por descrição, pedido, categoria ou cliente..."
                className="w-full min-h-[42px] pl-10 pr-4 py-2 bg-surface-2/60 border border-border rounded-xl text-sm text-ink placeholder:text-muted outline-none focus:border-primary"
              />
            </div>
          </GemaCard>

          <GemaCard padding="none" className="overflow-hidden">
            <div className="px-5 py-4 border-b border-border flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="font-display text-base font-bold text-ink">
                  Extrato Oficial (financeiro_extrato)
                </h2>
                <p className="text-xs text-muted">
                  Livro-razão imutável. Correções utilizam estorno compensatório com motivo.
                </p>
              </div>
              <Badge tone="neutral">
                {filteredExtrato.length}{' '}
                {filteredExtrato.length === 1 ? 'lançamento' : 'lançamentos'}
              </Badge>
            </div>

            {loading ? (
              <div className="p-5 space-y-3">
                {[1, 2, 3, 4].map((i) => (
                  <div key={i} className="h-14 rounded-xl bg-surface-2 animate-pulse" />
                ))}
              </div>
            ) : filteredExtrato.length === 0 ? (
              <div className="p-6">
                <EmptyState
                  icon={<Filter className="w-5 h-5" />}
                  title="Nenhum lançamento encontrado neste filtro"
                  description="Tente alterar a conta financeira, o tipo de movimentação ou o período selecionado."
                />
              </div>
            ) : (
              <ul className="divide-y divide-border">
                {filteredExtrato.map((mov) => {
                  const accountTone =
                    mov.conta_financeira === 'mercadorias'
                      ? 'purple'
                      : mov.conta_financeira === 'entregas'
                        ? 'info'
                        : 'warning';
                  const accountLabel =
                    mov.conta_financeira === 'mercadorias'
                      ? 'Mercadorias'
                      : mov.conta_financeira === 'entregas'
                        ? 'Entregas'
                        : 'Aguardando classif.';

                  return (
                    <li
                      key={mov.id}
                      className="px-4 sm:px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 sm:gap-3 hover:bg-surface-2/50 transition-colors"
                    >
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <Badge tone={accountTone}>{accountLabel}</Badge>
                          {mov.eh_estorno && <Badge tone="purple">ESTORNO</Badge>}
                          {mov.ja_estornado && <Badge tone="neutral">ESTORNADO</Badge>}
                          <p className="text-sm font-semibold text-ink truncate">
                            {mov.descricao}
                          </p>
                        </div>

                        <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted">
                          <span className="tabular-nums">
                            {formatShortDate(mov.data_movimentacao)}
                          </span>
                          {mov.categoria && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span>{mov.categoria}</span>
                            </>
                          )}
                          {mov.pedido_id && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span>
                                Pedido #{mov.pedido_id.slice(0, 8)}
                                {mov.pedido_cliente_nome
                                  ? ` (${mov.pedido_cliente_nome})`
                                  : ''}
                              </span>
                            </>
                          )}
                          {mov.motivo_estorno && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="text-primary font-medium">
                                Motivo: {mov.motivo_estorno}
                              </span>
                            </>
                          )}
                          {mov.usuario_nome && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span>Por {mov.usuario_nome}</span>
                            </>
                          )}
                        </div>
                      </div>

                      <div className="flex items-center justify-between sm:justify-end gap-3 shrink-0">
                        <span
                          className={`font-mono-num text-sm font-bold ${
                            mov.tipo === 'entrada'
                              ? 'text-success'
                              : mov.tipo === 'estorno'
                                ? 'text-primary'
                                : 'text-danger'
                          }`}
                        >
                          {mov.tipo === 'entrada' ? '+' : '-'}{' '}
                          {formatBRL(mov.valor)}
                        </span>

                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => {
                            setSelectedMov(mov);
                            setShowEstornoForm(false);
                            setEstornoMotivo('');
                            setDetailError(null);
                          }}
                          leftIcon={<Eye className="w-3.5 h-3.5 text-muted" />}
                        >
                          <span className="hidden sm:inline">Detalhes</span>
                        </Button>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </GemaCard>
        </div>
      )}

      {/* TAB 2: CONTAS A RECEBER / FIADO */}
      {activeSubTab === 'fiado' && (
        <GemaCard padding="none" className="overflow-hidden">
          <div className="px-5 py-4 border-b border-border flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <h2 className="font-display text-base font-bold text-ink">
                Contas a Receber — Fiado Revenda
              </h2>
              <p className="text-xs text-muted">
                Baixa FIFO automática dos pedidos mais antigos com divisão proporcional
                entre Mercadorias e Entregas.
              </p>
            </div>
            {canOpenResellers && (
              <Button
                size="sm"
                variant="outline"
                onClick={onOpenResellers}
              >
                Abrir Carteiras em Clientes →
              </Button>
            )}
          </div>

          {saldosFiado.length === 0 ? (
            <div className="p-6">
              <EmptyState
                icon={<Wallet className="w-5 h-5" />}
                title="Nenhum revendedor com saldo devedor registrado"
              />
            </div>
          ) : (
            <ul className="divide-y divide-border">
              {saldosFiado.map((row) => {
                const hasDebt = Number(row.saldo_aberto) > 0;
                const pctPaid =
                  row.valor_original > 0
                    ? Math.min(100, Math.round((row.valor_pago / row.valor_original) * 100))
                    : 100;

                return (
                  <li
                    key={row.cliente_id}
                    className="px-5 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4 hover:bg-surface-2/40 transition-colors"
                  >
                    <div className="min-w-0 flex-1 space-y-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="text-sm font-bold text-ink truncate">
                          {row.cliente_nome}
                        </p>
                        <Badge tone="purple">
                          Mercadorias: {formatBRL(row.mercadorias_aberto)}
                        </Badge>
                        {row.entregas_aberto > 0 && (
                          <Badge tone="info">
                            Entregas: {formatBRL(row.entregas_aberto)}
                          </Badge>
                        )}
                      </div>
                      <p className="text-xs text-muted tabular-nums">
                        Total fiado: {formatBRL(row.valor_original)} · Abatido:{' '}
                        {formatBRL(row.valor_pago)} ({pctPaid}%)
                      </p>
                      <div className="w-full max-w-xs h-1.5 rounded-full bg-surface-2 overflow-hidden">
                        <div
                          className="h-full rounded-full bg-primary transition-all"
                          style={{ width: `${pctPaid}%` }}
                        />
                      </div>
                    </div>

                    <div className="flex items-center justify-between sm:justify-end gap-3 shrink-0">
                      <div className="text-left sm:text-right">
                        <span className="text-[11px] text-muted block">Restante</span>
                        <strong
                          className={`font-mono-num text-base font-bold ${
                            hasDebt ? 'text-danger' : 'text-success'
                          }`}
                        >
                          {formatBRL(row.saldo_aberto)}
                        </strong>
                      </div>

                      {hasDebt && canOperate && (
                        <Button
                          size="sm"
                          variant="gradient"
                          onClick={() => openReceiveFiadoModal(row)}
                          leftIcon={<CheckCircle2 className="w-4 h-4" />}
                        >
                          Receber Pagamento
                        </Button>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </GemaCard>
      )}

      {/* TAB 3: DESPESAS & LANÇAMENTOS (SAÍDAS, ENTREGAS & CLASSIFICAÇÃO) */}
      {activeSubTab === 'despesas' && (
        <div className="space-y-6">
          {canOperate && (
            <GemaCard
              padding="sm"
              className="flex flex-col sm:flex-row sm:items-center justify-between gap-3"
            >
              <div>
                <h2 className="font-display text-base font-bold text-ink">
                  Lançamentos Financeiros &amp; Despesas
                </h2>
                <p className="text-xs text-muted">
                  Registre despesas operacionais, entradas avulsas e revise resultados de entrega.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => openMovementModal('saida', 'entregas')}
                  leftIcon={<Plus className="w-4 h-4 text-danger" />}
                >
                  Lançar Despesa
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => openMovementModal('entrada', 'mercadorias')}
                  leftIcon={<Plus className="w-4 h-4 text-primary" />}
                >
                  Entrada Avulsa
                </Button>
              </div>
            </GemaCard>
          )}

          {/* Classificação pendente de legados */}
          {pendingClassificationRows.length > 0 && (
            <GemaCard padding="none" className="overflow-hidden border-amber-300 dark:border-amber-800/70">
              <div className="px-5 py-4 border-b border-border bg-amber-50/50 dark:bg-amber-950/25">
                <h2 className="font-display text-base font-bold text-ink">
                  Lançamentos Aguardando Classificação ({pendingClassificationRows.length})
                </h2>
                <p className="text-xs text-muted mt-0.5">
                  Somente o Administrador confirma a conta de destino (Mercadorias ou Entregas).
                </p>
              </div>

              <ul className="divide-y divide-border">
                {pendingClassificationRows.map((mov) => {
                  const suggested = suggestAccountForMovement(mov);
                  return (
                    <li
                      key={mov.id}
                      className="px-5 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                    >
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <p className="text-sm font-bold text-ink truncate">
                            {mov.descricao}
                          </p>
                          {suggested && (
                            <Badge tone="purple">
                              Sugestão:{' '}
                              {suggested === 'entregas' ? 'Entregas' : 'Mercadorias'}
                            </Badge>
                          )}
                        </div>
                        <p className="text-xs text-muted tabular-nums">
                          {mov.tipo === 'entrada' ? 'Entrada' : 'Despesa'} ·{' '}
                          {mov.categoria || 'Sem categoria'} ·{' '}
                          {formatShortDate(mov.data_movimentacao)} ·{' '}
                          <strong
                            className={`font-mono-num ${
                              mov.tipo === 'entrada' ? 'text-success' : 'text-danger'
                            }`}
                          >
                            {formatBRL(mov.valor)}
                          </strong>
                        </p>
                      </div>

                      {isAdmin && (
                        <div className="flex items-center gap-2 shrink-0">
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={classifyingId === mov.id}
                            onClick={() => handleClassifyPending(mov.id, 'mercadorias')}
                            className="border-primary/40 text-primary hover:bg-primary-soft"
                          >
                            Mercadorias
                          </Button>
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={classifyingId === mov.id}
                            onClick={() => handleClassifyPending(mov.id, 'entregas')}
                            className="border-sky-400/50 text-sky-700 dark:text-sky-300"
                          >
                            Entregas
                          </Button>
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            </GemaCard>
          )}

          {/* Lista de Despesas / Saídas */}
          <GemaCard padding="none" className="overflow-hidden">
            <div className="px-5 py-4 border-b border-border flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="font-display text-base font-bold text-ink">
                  Despesas Registradas
                </h2>
                <p className="text-xs text-muted">
                  Todas as saídas lançadas nas contas de Mercadorias e Entregas.
                </p>
              </div>
              <Badge tone="danger">{expenseRows.length} saídas</Badge>
            </div>

            {expenseRows.length === 0 ? (
              <div className="p-6">
                <EmptyState
                  icon={<Receipt className="w-5 h-5" />}
                  title="Nenhuma despesa registrada"
                />
              </div>
            ) : (
              <ul className="divide-y divide-border">
                {expenseRows.slice(0, 60).map((mov) => (
                  <li
                    key={mov.id}
                    className="px-4 sm:px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 hover:bg-surface-2/40 transition-colors"
                  >
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <Badge
                          tone={
                            mov.conta_financeira === 'mercadorias'
                              ? 'purple'
                              : mov.conta_financeira === 'entregas'
                                ? 'info'
                                : 'warning'
                          }
                        >
                          {mov.conta_financeira === 'mercadorias'
                            ? 'Mercadorias'
                            : mov.conta_financeira === 'entregas'
                              ? 'Entregas'
                              : 'Sem conta'}
                        </Badge>
                        <p className="text-sm font-semibold text-ink truncate">
                          {mov.descricao}
                        </p>
                      </div>
                      <p className="text-xs text-muted tabular-nums">
                        {formatShortDate(mov.data_movimentacao)} ·{' '}
                        {mov.categoria || 'Outros'}
                        {mov.usuario_nome ? ` · Por ${mov.usuario_nome}` : ''}
                      </p>
                    </div>

                    <div className="flex items-center justify-between sm:justify-end gap-3 shrink-0">
                      <span className="font-mono-num text-sm font-bold text-danger">
                        - {formatBRL(mov.valor)}
                      </span>
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => {
                          setSelectedMov(mov);
                          setShowEstornoForm(false);
                          setEstornoMotivo('');
                          setDetailError(null);
                        }}
                        leftIcon={<Eye className="w-3.5 h-3.5 text-muted" />}
                      >
                        Detalhes
                      </Button>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </GemaCard>

          {/* Resultado por Entrega */}
          <div className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <GemaCard padding="sm">
                <span className="text-xs font-semibold text-muted">
                  Taxas Cobradas (Ativos)
                </span>
                <p className="font-mono-num text-xl font-bold text-ink mt-1">
                  {formatBRL(deliveryTotals.taxas)}
                </p>
              </GemaCard>
              <GemaCard padding="sm">
                <span className="text-xs font-semibold text-muted">
                  Custos Reais de Entrega
                </span>
                <p className="font-mono-num text-xl font-bold text-danger mt-1">
                  {formatBRL(deliveryTotals.custos)}
                </p>
              </GemaCard>
              <GemaCard padding="sm">
                <span className="text-xs font-semibold text-muted">
                  Resultado Líquido Entregas
                </span>
                <p
                  className={`font-mono-num text-xl font-bold mt-1 ${
                    deliveryTotals.resultado >= 0 ? 'text-success' : 'text-danger'
                  }`}
                >
                  {formatBRL(deliveryTotals.resultado)}
                </p>
              </GemaCard>
            </div>

            <GemaCard padding="none" className="overflow-hidden">
              <div className="px-5 py-4 border-b border-border flex flex-wrap items-center justify-between gap-2">
                <div className="min-w-0">
                  <h2 className="font-display text-base font-bold text-ink">
                    Resultado por Entrega
                  </h2>
                  <p className="text-xs text-muted">
                    Comparativo entre taxa cobrada do cliente e custo efetivo vinculado ao pedido.
                  </p>
                </div>
                <Badge tone="neutral">{resultadosEntrega.length} pedidos</Badge>
              </div>

              {resultadosEntrega.length === 0 ? (
                <div className="p-6">
                  <EmptyState
                    icon={<Truck className="w-5 h-5" />}
                    title="Nenhum pedido encontrado."
                  />
                </div>
              ) : (
                <ul className="divide-y divide-border">
                  {resultadosEntrega.map((row) => (
                    <li
                      key={row.pedido_id}
                      className="px-4 sm:px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-surface-2/40 transition-colors"
                    >
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <p className="text-sm font-bold text-ink truncate">
                            {row.cliente_nome}
                          </p>
                          <span className="text-[11px] font-mono-num text-muted">
                            #{row.pedido_id.slice(0, 8)}
                          </span>
                          <Badge tone="neutral" className="uppercase">
                            {row.status}
                          </Badge>
                        </div>
                        <p className="text-xs text-muted tabular-nums">
                          {formatScheduleLabel(row.data_entrega)} · Produtos:{' '}
                          {formatBRL(row.valor_produtos)} · Total pedido:{' '}
                          {formatBRL(row.valor_produtos + row.taxa_entrega_cobrada)}
                        </p>
                      </div>

                      <div className="grid grid-cols-3 gap-2 sm:gap-4 text-left sm:text-right w-full sm:w-auto shrink-0">
                        <div className="min-w-0">
                          <span className="text-[10px] text-muted block">Taxa cobrada</span>
                          <strong className="font-mono-num text-xs text-ink">
                            {formatBRL(row.taxa_entrega_cobrada)}
                          </strong>
                        </div>
                        <div>
                          <span className="text-[10px] text-muted block">Custo direto</span>
                          <strong className="font-mono-num text-xs text-danger">
                            {formatBRL(row.custo_real_entrega)}
                          </strong>
                        </div>
                        <div>
                          <span className="text-[10px] text-muted block">Resultado</span>
                          <strong
                            className={`font-mono-num text-xs ${
                              row.resultado_entrega >= 0 ? 'text-success' : 'text-danger'
                            }`}
                          >
                            {formatBRL(row.resultado_entrega)}
                          </strong>
                        </div>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </GemaCard>
          </div>
        </div>
      )}

      {/* TAB 4: VENDEDORES & COMISSÕES (ADMIN ONLY) */}
      {isAdmin && activeSubTab === 'vendedores' && (
        <FinanceCommissionsTab
          refreshTrigger={refreshTrigger}
          onCommissionChanged={() => {
            loadData();
            onDataChanged();
          }}
        />
      )}

      {/* TAB 5: ATENDIMENTO IA & LINKS DE VENDA (ADMIN ONLY) */}
      {isAdmin && activeSubTab === 'atendimento_ia' && (
        <AdminAIChatPanel refreshTrigger={refreshTrigger} />
      )}

      {/* MODAL: NOVO LANÇAMENTO (DESPESA / ENTRADA VIA RPC) */}
      <ModalShell
        open={isModalOpen}
        onClose={() => setIsModalOpen(false)}
        title={movTipo === 'saida' ? 'Lançar Despesa' : 'Lançar Entrada Avulsa'}
        subtitle="Registro oficial no extrato separado por conta"
        maxWidth="md"
        headerTone="gradient"
        icon={movTipo === 'saida' ? <ArrowDownRight className="w-5 h-5" /> : <ArrowUpRight className="w-5 h-5" />}
      >
        <form
          onSubmit={handleSaveMovement}
          className="p-5 space-y-4"
        >
          <SupabaseErrorAlert
            error={modalError}
            onDismiss={() => setModalError(null)}
          />

          {/* Tipo */}
          <div className="grid grid-cols-2 gap-2 p-1 bg-surface-2 rounded-xl border border-border">
            <button
              type="button"
              onClick={() => {
                setMovTipo('saida');
                setMovCategoria(EXPENSE_CATEGORIES[0]);
              }}
              className={`min-h-[40px] rounded-lg text-xs font-semibold cursor-pointer transition-all ${
                movTipo === 'saida'
                  ? 'bg-surface text-ink shadow-xs'
                  : 'text-muted hover:text-ink'
              }`}
            >
              Despesa (Saída)
            </button>
            <button
              type="button"
              onClick={() => {
                setMovTipo('entrada');
                setMovCategoria(INCOME_CATEGORIES[0]);
                setMovPedidoId('');
              }}
              className={`min-h-[40px] rounded-lg text-xs font-semibold cursor-pointer transition-all ${
                movTipo === 'entrada'
                  ? 'bg-surface text-ink shadow-xs'
                  : 'text-muted hover:text-ink'
              }`}
            >
              Entrada Avulsa
            </button>
          </div>

          {/* Conta Financeira */}
          <div className="space-y-1.5">
            <label className="block text-xs font-semibold text-muted">
              Conta Financeira *
            </label>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => {
                  setMovConta('mercadorias');
                  setMovPedidoId('');
                }}
                className={`min-h-[44px] px-3 rounded-xl border text-xs font-semibold cursor-pointer flex items-center justify-center gap-1.5 transition-all ${
                  movConta === 'mercadorias'
                    ? 'bg-primary-soft border-primary text-primary'
                    : 'bg-surface border-border text-muted hover:text-ink'
                }`}
              >
                <Package className="w-4 h-4" />
                Mercadorias
              </button>
              <button
                type="button"
                onClick={() => setMovConta('entregas')}
                className={`min-h-[44px] px-3 rounded-xl border text-xs font-semibold cursor-pointer flex items-center justify-center gap-1.5 transition-all ${
                  movConta === 'entregas'
                    ? 'bg-sky-50 border-sky-500 text-sky-700 dark:bg-sky-950/60 dark:text-sky-300'
                    : 'bg-surface border-border text-muted hover:text-ink'
                }`}
              >
                <Truck className="w-4 h-4" />
                Entregas
              </button>
            </div>
          </div>

          {/* Categoria */}
          <div className="space-y-1.5">
            <label className="block text-xs font-semibold text-muted">Categoria</label>
            <select
              value={movCategoria}
              onChange={(e) => {
                const cat = e.target.value;
                setMovCategoria(cat);
                if (['Combustível', 'Manutenção', 'Uber', 'Frete'].includes(cat)) {
                  setMovConta('entregas');
                } else if (['Embalagem', 'Insumos'].includes(cat)) {
                  setMovConta('mercadorias');
                }
              }}
              className="w-full min-h-[44px] px-3.5 py-2.5 bg-surface-2/60 border border-border rounded-xl text-sm text-ink outline-none focus:border-primary"
            >
              {(movTipo === 'saida' ? EXPENSE_CATEGORIES : INCOME_CATEGORIES).map(
                (cat) => (
                  <option key={cat} value={cat}>
                    {cat}
                  </option>
                )
              )}
            </select>
          </div>

          {/* Vincular a Pedido */}
          {movTipo === 'saida' && movConta === 'entregas' && (
            <div className="space-y-1.5">
              <label className="block text-xs font-semibold text-muted">
                Vincular ao Pedido (opcional — Uber/Motoboy)
              </label>
              <select
                value={movPedidoId}
                onChange={(e) => setMovPedidoId(e.target.value)}
                className="w-full min-h-[44px] px-3.5 py-2.5 bg-surface-2/60 border border-border rounded-xl text-xs text-ink outline-none focus:border-primary"
              >
                <option value="">Sem vínculo específico (despesa geral de entregas)</option>
                {linkableOrders.map((p) => (
                  <option key={p.id} value={p.id}>
                    #{p.id.slice(0, 8)} · {p.cliente_nome} (
                    {formatScheduleLabel(p.data_entrega)})
                  </option>
                ))}
              </select>
            </div>
          )}

          <div className="space-y-1.5">
            <label className="block text-xs font-semibold text-muted">Descrição *</label>
            <input
              required
              type="text"
              placeholder={
                movTipo === 'saida'
                  ? 'Ex: Uber entrega Centro, gasolina, caixas...'
                  : 'Ex: Venda direta balcão'
              }
              value={movDescricao}
              onChange={(e) => setMovDescricao(e.target.value)}
              className="w-full min-h-[44px] px-3.5 py-2.5 bg-surface-2/60 border border-border rounded-xl text-sm text-ink outline-none focus:border-primary"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1.5 min-w-0">
              <label className="block text-xs font-semibold text-muted">
                Valor (R$) *
              </label>
              <input
                required
                type="number"
                step="0.01"
                min="0.01"
                inputMode="decimal"
                placeholder="0,00"
                value={movValor}
                onChange={(e) => setMovValor(e.target.value)}
                className="w-full min-w-0 min-h-[44px] px-3.5 py-2.5 bg-surface-2/60 border border-border rounded-xl text-sm font-mono-num text-ink outline-none focus:border-primary"
              />
            </div>
            <div className="space-y-1.5 min-w-0">
              <label className="block text-xs font-semibold text-muted">Data</label>
              <input
                type="date"
                value={movData}
                onChange={(e) => setMovData(e.target.value)}
                className="w-full min-w-0 max-w-full min-h-[44px] px-3.5 py-2.5 bg-surface-2/60 border border-border rounded-xl text-sm text-ink outline-none focus:border-primary"
              />
            </div>
          </div>

          {movTipo === 'entrada' && (
            <div className="space-y-1.5">
              <label className="block text-xs font-semibold text-muted">
                Observação (opcional)
              </label>
              <input
                type="text"
                placeholder="Detalhes adicionais..."
                value={movObs}
                onChange={(e) => setMovObs(e.target.value)}
                className="w-full min-h-[44px] px-3.5 py-2.5 bg-surface-2/60 border border-border rounded-xl text-sm text-ink outline-none focus:border-primary"
              />
            </div>
          )}

          <div className="flex gap-3 pt-2">
            <Button
              type="button"
              variant="secondary"
              onClick={() => setIsModalOpen(false)}
              className="flex-1"
            >
              Cancelar
            </Button>
            <Button
              type="submit"
              variant="gradient"
              loading={saving}
              className="flex-[2]"
            >
              {saving ? 'Salvando...' : 'Salvar Lançamento'}
            </Button>
          </div>
        </form>
      </ModalShell>

      {/* MODAL: DETALHES DO LANÇAMENTO + ESTORNO COMPENSATÓRIO */}
      <ModalShell
        open={Boolean(selectedMov)}
        onClose={() => setSelectedMov(null)}
        title="Detalhes do Lançamento"
        subtitle="Registro oficial no livro-razão"
        maxWidth="md"
        icon={<Eye className="w-5 h-5" />}
      >
        {selectedMov && (
          <div className="p-5 space-y-4">
            <SupabaseErrorAlert
              error={detailError}
              onDismiss={() => setDetailError(null)}
            />

            <div className="p-4 rounded-2xl bg-surface-2 border border-border space-y-2.5 text-xs">
              <div className="flex items-center justify-between">
                <span className="text-muted">Valor</span>
                <strong
                  className={`font-mono-num text-lg ${
                    selectedMov.tipo === 'entrada'
                      ? 'text-success'
                      : selectedMov.tipo === 'estorno'
                        ? 'text-primary'
                        : 'text-danger'
                  }`}
                >
                  {selectedMov.tipo === 'entrada' ? '+' : '-'}{' '}
                  {formatBRL(selectedMov.valor)}
                </strong>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-muted">Conta</span>
                <strong className="text-ink">
                  {selectedMov.conta_financeira === 'mercadorias'
                    ? 'Mercadorias'
                    : selectedMov.conta_financeira === 'entregas'
                      ? 'Entregas'
                      : 'Aguardando classificação'}
                </strong>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-muted">Data</span>
                <strong className="text-ink tabular-nums">
                  {formatShortDate(selectedMov.data_movimentacao)}
                </strong>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-muted">Categoria / Tipo</span>
                <strong className="text-ink">
                  {selectedMov.categoria || '—'} ({selectedMov.tipo})
                </strong>
              </div>
              {selectedMov.usuario_nome && (
                <div className="flex items-center justify-between">
                  <span className="text-muted">Responsável</span>
                  <strong className="text-ink">{selectedMov.usuario_nome}</strong>
                </div>
              )}
              {selectedMov.pedido_id && (
                <div className="flex items-center justify-between">
                  <span className="text-muted">Pedido vinculado</span>
                  <strong className="text-ink">
                    #{selectedMov.pedido_id.slice(0, 8)}{' '}
                    {selectedMov.pedido_cliente_nome
                      ? `· ${selectedMov.pedido_cliente_nome}`
                      : ''}
                  </strong>
                </div>
              )}
              <div className="pt-2 border-t border-border">
                <span className="text-muted block mb-0.5">Descrição</span>
                <p className="text-ink font-medium">{selectedMov.descricao}</p>
                {selectedMov.motivo_estorno && (
                  <p className="text-primary mt-1 font-medium">
                    Motivo do estorno: {selectedMov.motivo_estorno}
                  </p>
                )}
              </div>
            </div>

            {selectedMov.eh_estorno && (
              <p className="text-xs text-primary bg-primary-soft border border-primary/20 rounded-xl p-3">
                Este registro já é um estorno compensatório e não pode ser estornado
                novamente.
              </p>
            )}

            {selectedMov.ja_estornado && (
              <p className="text-xs text-amber-900 dark:text-amber-200 bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/60 rounded-xl p-3">
                Este lançamento já possui um estorno compensatório registrado.
              </p>
            )}

            {isAdmin &&
              !selectedMov.eh_estorno &&
              !selectedMov.ja_estornado &&
              (!showEstornoForm ? (
                <button
                  type="button"
                  onClick={() => setShowEstornoForm(true)}
                  className="w-full min-h-[44px] rounded-xl border border-rose-200 dark:border-rose-800/60 bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300 text-xs font-semibold inline-flex items-center justify-center gap-1.5 hover:bg-rose-100 dark:hover:bg-rose-950/60 cursor-pointer"
                >
                  <RotateCcw className="w-4 h-4" />
                  Estornar Lançamento (Sem Apagar Histórico)
                </button>
              ) : (
                <form onSubmit={handleConfirmEstorno} className="space-y-3 pt-1">
                  <div className="space-y-1">
                    <label className="block text-xs font-semibold text-muted">
                      Motivo obrigatório do estorno *
                    </label>
                    <input
                      required
                      type="text"
                      placeholder="Ex: Lançado na conta errada, valor duplicado..."
                      value={estornoMotivo}
                      onChange={(e) => setEstornoMotivo(e.target.value)}
                      className="w-full min-h-[44px] px-3.5 py-2 bg-surface-2/60 border border-border rounded-xl text-sm text-ink outline-none focus:border-primary"
                    />
                  </div>
                  <div className="flex gap-2">
                    <Button
                      type="button"
                      variant="secondary"
                      onClick={() => setShowEstornoForm(false)}
                      className="flex-1"
                    >
                      Voltar
                    </Button>
                    <Button
                      type="submit"
                      variant="danger"
                      loading={reversing}
                      className="flex-[2]"
                    >
                      {reversing ? 'Estornando...' : 'Confirmar Estorno'}
                    </Button>
                  </div>
                </form>
              ))}
          </div>
        )}
      </ModalShell>

      {/* MODAL: RECEBER PAGAMENTO FIADO (VIA FINANCEIRO_RECEBER_FIADO) */}
      <ModalShell
        open={Boolean(fiadoTarget)}
        onClose={() => setFiadoTarget(null)}
        title="Receber Fiado (Baixa FIFO)"
        subtitle={fiadoTarget?.cliente_nome}
        maxWidth="md"
        headerTone="gradient"
        icon={<Wallet className="w-5 h-5" />}
      >
        {fiadoTarget && (
          <form
            onSubmit={handleConfirmReceiveFiado}
            className="p-5 space-y-4"
          >
            <SupabaseErrorAlert
              error={fiadoModalError}
              onDismiss={() => setFiadoModalError(null)}
            />

            <div className="p-3.5 rounded-2xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/60 text-xs space-y-1">
              <p className="font-bold text-amber-950 dark:text-amber-200">
                Saldo em aberto: {formatBRL(fiadoTarget.saldo_aberto)}
              </p>
              <p className="text-amber-800 dark:text-amber-300/85 tabular-nums">
                Mercadorias: {formatBRL(fiadoTarget.mercadorias_aberto)} · Taxa Entrega:{' '}
                {formatBRL(fiadoTarget.entregas_aberto)}
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1.5 min-w-0">
                <label className="block text-xs font-semibold text-muted">
                  Valor Recebido (R$) *
                </label>
                <input
                  required
                  type="number"
                  step="0.01"
                  min="0.01"
                  inputMode="decimal"
                  value={fiadoValor}
                  onChange={(e) => setFiadoValor(e.target.value)}
                  className="w-full min-w-0 min-h-[44px] px-3.5 py-2.5 bg-surface-2/60 border border-border rounded-xl text-sm font-mono-num text-ink outline-none focus:border-primary"
                />
              </div>
              <div className="space-y-1.5 min-w-0">
                <label className="block text-xs font-semibold text-muted">Data</label>
                <input
                  type="date"
                  value={fiadoData}
                  onChange={(e) => setFiadoData(e.target.value)}
                  className="w-full min-w-0 max-w-full min-h-[44px] px-3.5 py-2.5 bg-surface-2/60 border border-border rounded-xl text-sm text-ink outline-none focus:border-primary"
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <label className="block text-xs font-semibold text-muted">
                Observação / Forma (opcional)
              </label>
              <input
                type="text"
                placeholder="Ex: PIX, Dinheiro..."
                value={fiadoObs}
                onChange={(e) => setFiadoObs(e.target.value)}
                className="w-full min-h-[44px] px-3.5 py-2.5 bg-surface-2/60 border border-border rounded-xl text-sm text-ink outline-none focus:border-primary"
              />
            </div>

            <div className="flex gap-3 pt-1">
              <Button
                type="button"
                variant="secondary"
                onClick={() => setFiadoTarget(null)}
                className="flex-1"
              >
                Cancelar
              </Button>
              <Button
                type="submit"
                variant="gradient"
                loading={receivingFiado}
                className="flex-[2]"
              >
                {receivingFiado ? 'Registrando...' : 'Confirmar Recebimento'}
              </Button>
            </div>
          </form>
        )}
      </ModalShell>
    </div>
  );
};
