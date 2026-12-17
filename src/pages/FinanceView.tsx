import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowDownRight,
  ArrowUpRight,
  Bot,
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
import { GemaCard } from '../components/ui/Card';
import { Button } from '../components/ui/Button';
import { Badge } from '../components/ui/Badge';
import { ModalShell } from '../components/ui/Modal';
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
  const [showFilters, setShowFilters] = useState(false);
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

  const navigateToSection = useCallback((tab: FinanceSubTab, shouldScroll = false) => {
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

    toast.success(`Recebido: ${formatBRL(numericVal)} na conta Mercadorias`);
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

  if (!canViewFinance) {
    return (
      <GemaCard className="px-4 py-8 text-center">
        <p className="text-sm font-semibold text-ink">Acesso restrito ao Administrador</p>
        <p className="text-xs text-muted mt-1">
          Os dados financeiros de mercadorias, entregas e estornos são confidenciais.
        </p>
      </GemaCard>
    );
  }

  const entregasDeficit = saldos.saldo_entregas < 0;
  const resultadoTotalCaixa = saldos.saldo_mercadorias + saldos.saldo_entregas;
  const hasActiveFilter =
    accountFilter !== 'todas' ||
    typeFilter !== 'todos' ||
    categoryFilter !== 'todas' ||
    periodFilter !== 'mes';

  const navTabs: {
    id: FinanceSubTab;
    label: string;
    badge?: string;
    icon: React.ReactNode;
  }[] = [
    {
      id: 'extrato',
      label: 'Caixa & Extrato',
      badge: String(extrato.length),
      icon: <Wallet className="w-3.5 h-3.5" />,
    },
    ...(isAdmin
      ? [
          {
            id: 'vendedores' as FinanceSubTab,
            label: 'Vendedores',
            badge: String(sellerOverview.ativos),
            icon: <Users className="w-3.5 h-3.5" />,
          },
        ]
      : []),
    {
      id: 'fiado',
      label: 'Fiado',
      badge: String(openFiadoList.length),
      icon: <ArrowUpRight className="w-3.5 h-3.5" />,
    },
    {
      id: 'despesas',
      label: 'Despesas',
      badge:
        pendingClassificationRows.length > 0
          ? `${pendingClassificationRows.length}!`
          : String(expenseRows.length),
      icon: <Receipt className="w-3.5 h-3.5" />,
    },
    ...(isAdmin
      ? [
          {
            id: 'atendimento_ia' as FinanceSubTab,
            label: 'Atendimento IA',
            icon: <Bot className="w-3.5 h-3.5" />,
          },
        ]
      : []),
  ];

  return (
    <div className="w-full max-w-full overflow-x-hidden space-y-3">
      {/* Compact Header */}
      <div className="flex items-center justify-between gap-2">
        <div className="min-w-0">
          <h1 className="font-display text-sm sm:text-base font-bold tracking-tight text-ink truncate">
            Financeiro — Contas Separadas
          </h1>
          <p className="text-[11px] text-muted truncate">
            Mercadorias, Entregas, Comissões e Fiado
          </p>
        </div>

        {(canOperate || canCreateOrder) && (
          <div className="flex items-center gap-1.5 shrink-0">
            {canOperate && (
              <>
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => openMovementModal('saida', 'entregas')}
                  className="h-8 px-2.5 text-xs"
                  leftIcon={<Plus className="w-3.5 h-3.5 text-danger" />}
                >
                  Despesa
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => openMovementModal('entrada', 'mercadorias')}
                  className="h-8 px-2.5 text-xs"
                  leftIcon={<Plus className="w-3.5 h-3.5 text-primary" />}
                >
                  Entrada
                </Button>
              </>
            )}
            {canCreateOrder && (
              <Button
                size="sm"
                variant="gradient"
                onClick={onOpenNewOrder}
                className="hidden sm:inline-flex h-8 px-2.5 text-xs"
                leftIcon={<Plus className="w-3.5 h-3.5" />}
              >
                Pedido
              </Button>
            )}
          </div>
        )}
      </div>

      <SupabaseErrorAlert
        error={supabaseError}
        onDismiss={() => setSupabaseError(null)}
      />

      {/* Compact Horizontal Top Tabs */}
      <div className="flex items-center gap-1 overflow-x-auto pb-0.5 no-scrollbar">
        {navTabs.map((tab) => {
          const active = activeSubTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => navigateToSection(tab.id, false)}
              className={`h-8 px-2.5 rounded-lg border text-xs font-semibold whitespace-nowrap inline-flex items-center gap-1.5 cursor-pointer transition-all shrink-0 ${
                active
                  ? 'gema-gradient text-white border-transparent shadow-xs'
                  : 'bg-surface border-border text-muted hover:text-ink'
              }`}
            >
              {tab.icon}
              <span>{tab.label}</span>
              {tab.badge !== undefined && (
                <span
                  className={`px-1.5 py-0 rounded text-[10px] font-bold font-mono-num ${
                    active ? 'bg-white/20 text-white' : 'bg-surface-2 text-ink'
                  }`}
                >
                  {tab.badge}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {/* Slim Pending Classification Alert */}
      {saldos.qtd_pendente_classificacao > 0 && (
        <div className="py-1.5 px-2.5 rounded-lg bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/60 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
            <p className="text-xs font-semibold text-amber-950 dark:text-amber-200 truncate">
              {saldos.qtd_pendente_classificacao}{' '}
              {saldos.qtd_pendente_classificacao === 1
                ? 'lançamento legado sem conta'
                : 'lançamentos legados sem conta'}
            </p>
          </div>
          <button
            type="button"
            onClick={() => navigateToSection('despesas', false)}
            className="h-7 px-2.5 rounded-md bg-amber-900 dark:bg-amber-500 dark:text-slate-950 text-white text-[11px] font-bold cursor-pointer whitespace-nowrap shrink-0"
          >
            Revisar ({saldos.qtd_pendente_classificacao})
          </button>
        </div>
      )}

      <div ref={sectionAnchorRef} className="scroll-mt-2" />

      {/* TAB 1: CAIXA & EXTRATO */}
      {activeSubTab === 'extrato' && (
        <div className="w-full max-w-full space-y-2.5">
          {/* Mini 3-col Consolidated Strip */}
          <div className="grid grid-cols-3 gap-1.5">
            <div className="p-2 rounded-lg gema-gradient text-white min-w-0">
              <span className="block text-[10px] font-semibold text-white/80 truncate">
                Caixa Total
              </span>
              <strong className="block font-mono-num text-xs sm:text-sm font-bold truncate mt-0.5">
                {loading ? '—' : formatBRL(resultadoTotalCaixa)}
              </strong>
            </div>

            <div className="p-2 rounded-lg bg-surface border border-border min-w-0">
              <span className="block text-[10px] font-semibold text-muted truncate">
                Estoque ({valorEstoque.total_unidades_estoque}un)
              </span>
              <strong className="block font-mono-num text-xs sm:text-sm font-bold text-ink truncate mt-0.5">
                {loading ? '—' : formatBRL(valorEstoque.valor_total_venda)}
              </strong>
            </div>

            <button
              type="button"
              onClick={() => navigateToSection('fiado', false)}
              className="p-2 rounded-lg bg-surface border border-border hover:border-amber-400 text-left min-w-0 cursor-pointer transition-colors"
            >
              <span className="block text-[10px] font-semibold text-muted truncate">
                Fiado ({openFiadoList.length})
              </span>
              <strong className="block font-mono-num text-xs sm:text-sm font-bold text-amber-600 dark:text-amber-400 truncate mt-0.5">
                {loading ? '—' : formatBRL(saldos.total_a_receber)}
              </strong>
            </button>
          </div>

          {/* Two Side-by-Side Account Cards: Mercadorias vs. Entregas */}
          <div className="grid grid-cols-2 gap-2">
            {/* MERCADORIAS */}
            <div className="p-2.5 rounded-lg bg-surface border border-border gema-card-shadow flex flex-col justify-between gap-2 min-w-0">
              <div className="flex items-center justify-between gap-1.5 min-w-0">
                <div className="flex items-center gap-1.5 min-w-0">
                  <Package className="w-4 h-4 text-primary shrink-0" />
                  <span className="text-[11px] font-bold text-ink truncate">
                    Mercadorias
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    setAccountFilter((prev) =>
                      prev === 'mercadorias' ? 'todas' : 'mercadorias'
                    )
                  }
                  className={`text-[10px] font-semibold px-1.5 py-0.5 rounded cursor-pointer shrink-0 ${
                    accountFilter === 'mercadorias'
                      ? 'bg-primary text-white'
                      : 'bg-primary-soft text-primary'
                  }`}
                >
                  Filtrar
                </button>
              </div>

              <div className="min-w-0">
                <p
                  className={`font-mono-num text-base sm:text-lg font-bold tracking-tight truncate ${
                    saldos.saldo_mercadorias >= 0 ? 'text-primary' : 'text-danger'
                  }`}
                >
                  {loading ? '—' : formatBRL(saldos.saldo_mercadorias)}
                </p>
                <div className="flex items-center justify-between gap-1 text-[10px] font-mono-num text-muted mt-0.5">
                  <span className="text-success truncate">
                    +{formatBRL(saldos.receitas_mercadorias)}
                  </span>
                  <span className="text-danger truncate">
                    -{formatBRL(saldos.despesas_mercadorias)}
                  </span>
                </div>
              </div>

              {canOperate && (
                <div className="grid grid-cols-2 gap-1 pt-1 border-t border-border/70">
                  <button
                    type="button"
                    onClick={() => openMovementModal('entrada', 'mercadorias')}
                    className="h-7 rounded-md bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 text-[11px] font-semibold hover:bg-emerald-100 cursor-pointer"
                  >
                    + Entrada
                  </button>
                  <button
                    type="button"
                    onClick={() => openMovementModal('saida', 'mercadorias')}
                    className="h-7 rounded-md bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300 text-[11px] font-semibold hover:bg-rose-100 cursor-pointer"
                  >
                    - Despesa
                  </button>
                </div>
              )}
            </div>

            {/* ENTREGAS */}
            <div
              className={`p-2.5 rounded-lg border gema-card-shadow flex flex-col justify-between gap-2 min-w-0 ${
                entregasDeficit
                  ? 'border-rose-300 dark:border-rose-800/70 bg-rose-50/35 dark:bg-rose-950/20'
                  : 'bg-surface border-border'
              }`}
            >
              <div className="flex items-center justify-between gap-1.5 min-w-0">
                <div className="flex items-center gap-1.5 min-w-0">
                  <Truck
                    className={`w-4 h-4 shrink-0 ${
                      entregasDeficit
                        ? 'text-danger'
                        : 'text-emerald-600 dark:text-emerald-400'
                    }`}
                  />
                  <span className="text-[11px] font-bold text-ink truncate">
                    Entregas
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    setAccountFilter((prev) =>
                      prev === 'entregas' ? 'todas' : 'entregas'
                    )
                  }
                  className={`text-[10px] font-semibold px-1.5 py-0.5 rounded cursor-pointer shrink-0 ${
                    accountFilter === 'entregas'
                      ? 'bg-sky-600 text-white'
                      : entregasDeficit
                        ? 'bg-rose-100 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300'
                        : 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300'
                  }`}
                >
                  {entregasDeficit ? 'Déficit' : 'Filtrar'}
                </button>
              </div>

              <div className="min-w-0">
                <p
                  className={`font-mono-num text-base sm:text-lg font-bold tracking-tight truncate ${
                    entregasDeficit
                      ? 'text-danger'
                      : 'text-emerald-600 dark:text-emerald-400'
                  }`}
                >
                  {loading ? '—' : formatBRL(saldos.saldo_entregas)}
                </p>
                <div className="flex items-center justify-between gap-1 text-[10px] font-mono-num text-muted mt-0.5">
                  <span className="text-success truncate">
                    +{formatBRL(saldos.receitas_entregas)}
                  </span>
                  <span className="text-danger truncate">
                    -{formatBRL(saldos.despesas_entregas)}
                  </span>
                </div>
              </div>

              {canOperate && (
                <div className="grid grid-cols-2 gap-1 pt-1 border-t border-border/70">
                  <button
                    type="button"
                    onClick={() => openMovementModal('entrada', 'entregas')}
                    className="h-7 rounded-md bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 text-[11px] font-semibold hover:bg-emerald-100 cursor-pointer"
                  >
                    + Entrada
                  </button>
                  <button
                    type="button"
                    onClick={() => openMovementModal('saida', 'entregas')}
                    className="h-7 rounded-md bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300 text-[11px] font-semibold hover:bg-rose-100 cursor-pointer"
                  >
                    - Despesa
                  </button>
                </div>
              )}
            </div>
          </div>

          {/* Compact Search + Filter Toggle Bar */}
          <div className="flex items-center gap-1.5">
            <div className="relative flex-1 min-w-0">
              <Search className="w-3.5 h-3.5 text-muted absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Buscar no extrato..."
                className="w-full h-9 pl-8 pr-3 bg-surface border border-border rounded-lg text-base sm:text-xs text-ink placeholder:text-muted outline-none focus:border-primary"
              />
            </div>

            <button
              type="button"
              onClick={() => setShowFilters((v) => !v)}
              className={`h-9 px-2.5 rounded-lg border text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer shrink-0 ${
                showFilters || hasActiveFilter
                  ? 'bg-primary-soft border-primary/40 text-primary'
                  : 'bg-surface border-border text-muted hover:text-ink'
              }`}
            >
              <Filter className="w-3.5 h-3.5" />
              <span>Filtros</span>
            </button>
          </div>

          {showFilters && (
            <GemaCard padding="sm" className="space-y-2">
              <div className="flex flex-wrap items-center gap-1.5">
                <div className="inline-flex p-0.5 bg-surface-2 rounded-lg border border-border overflow-x-auto max-w-full">
                  {(
                    [
                      { id: 'todas', label: 'Todas' },
                      { id: 'mercadorias', label: 'Mercadorias' },
                      { id: 'entregas', label: 'Entregas' },
                      { id: 'pendente', label: 'Sem Conta' },
                    ] as const
                  ).map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => setAccountFilter(item.id)}
                      className={`h-7 px-2 rounded-md text-[11px] font-semibold whitespace-nowrap cursor-pointer ${
                        accountFilter === item.id
                          ? 'bg-surface text-primary shadow-xs'
                          : 'text-muted hover:text-ink'
                      }`}
                    >
                      {item.label}
                    </button>
                  ))}
                </div>

                <div className="inline-flex p-0.5 bg-surface-2 rounded-lg border border-border overflow-x-auto max-w-full">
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
                      className={`h-7 px-2 rounded-md text-[11px] font-semibold whitespace-nowrap cursor-pointer ${
                        typeFilter === item.id
                          ? 'bg-primary text-white shadow-xs'
                          : 'text-muted hover:text-ink'
                      }`}
                    >
                      {item.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-1.5">
                <select
                  value={periodFilter}
                  onChange={(e) => setPeriodFilter(e.target.value as ExtractPeriodFilter)}
                  className="w-full h-9 px-2.5 rounded-lg border border-border bg-surface text-base sm:text-xs font-semibold text-ink outline-none focus:border-primary"
                >
                  <option value="hoje">Hoje</option>
                  <option value="semana">Esta Semana</option>
                  <option value="mes">Este Mês</option>
                  <option value="todos">Todo Histórico</option>
                  <option value="personalizado">Personalizado</option>
                </select>

                <select
                  value={categoryFilter}
                  onChange={(e) => setCategoryFilter(e.target.value)}
                  className="w-full h-9 px-2.5 rounded-lg border border-border bg-surface text-base sm:text-xs font-semibold text-ink outline-none focus:border-primary"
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
                <div className="grid grid-cols-2 gap-1.5 pt-1 border-t border-border">
                  <input
                    type="date"
                    value={customStart}
                    onChange={(e) => e.target.value && setCustomStart(e.target.value)}
                    className="w-full h-9 px-2.5 bg-surface border border-border rounded-lg text-base sm:text-xs text-ink outline-none focus:border-primary"
                  />
                  <input
                    type="date"
                    value={customEnd}
                    onChange={(e) => e.target.value && setCustomEnd(e.target.value)}
                    className="w-full h-9 px-2.5 bg-surface border border-border rounded-lg text-base sm:text-xs text-ink outline-none focus:border-primary"
                  />
                </div>
              )}
            </GemaCard>
          )}

          {/* Slim Extrato List */}
          <GemaCard padding="none" className="overflow-hidden">
            <div className="px-3 py-2 border-b border-border flex items-center justify-between gap-2">
              <h2 className="font-display text-sm font-bold text-ink truncate">
                Extrato Oficial
              </h2>
              <span className="text-[11px] font-semibold text-muted font-mono-num shrink-0">
                {filteredExtrato.length} itens
              </span>
            </div>

            {loading ? (
              <div className="p-2.5 space-y-1.5">
                {[1, 2, 3, 4, 5].map((i) => (
                  <div key={i} className="h-11 rounded-lg bg-surface-2 animate-pulse" />
                ))}
              </div>
            ) : filteredExtrato.length === 0 ? (
              <div className="p-4">
                <EmptyState
                  icon={<Filter className="w-4 h-4" />}
                  title="Nenhum lançamento encontrado"
                  description="Tente alterar a conta, tipo ou período."
                />
              </div>
            ) : (
              <ul className="divide-y divide-border">
                {filteredExtrato.map((mov) => {
                  const accountLabel =
                    mov.conta_financeira === 'mercadorias'
                      ? 'Mercadorias'
                      : mov.conta_financeira === 'entregas'
                        ? 'Entregas'
                        : 'Sem conta';
                  const accountPillClass =
                    mov.conta_financeira === 'mercadorias'
                      ? 'bg-primary-soft text-primary'
                      : mov.conta_financeira === 'entregas'
                        ? 'bg-sky-50 text-sky-700 dark:bg-sky-950/60 dark:text-sky-300'
                        : 'bg-amber-50 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300';

                  return (
                    <li
                      key={mov.id}
                      onClick={() => {
                        setSelectedMov(mov);
                        setShowEstornoForm(false);
                        setEstornoMotivo('');
                        setDetailError(null);
                      }}
                      className="py-1.5 px-2.5 flex items-center justify-between gap-2 hover:bg-surface-2/50 transition-colors cursor-pointer"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span className="text-[10px] font-mono-num text-muted shrink-0">
                            {formatShortDate(mov.data_movimentacao)}
                          </span>
                          <p className="text-xs font-semibold text-ink truncate">
                            {mov.descricao}
                          </p>
                        </div>
                        <div className="flex items-center gap-1 mt-0.5 min-w-0">
                          <span
                            className={`px-1.5 py-0 rounded text-[10px] font-semibold shrink-0 ${accountPillClass}`}
                          >
                            {accountLabel}
                          </span>
                          {mov.categoria && (
                            <span className="text-[10px] text-muted truncate">
                              · {mov.categoria}
                            </span>
                          )}
                          {mov.eh_estorno && (
                            <span className="px-1 rounded text-[9px] font-bold bg-primary-soft text-primary shrink-0">
                              ESTORNO
                            </span>
                          )}
                          {mov.ja_estornado && (
                            <span className="px-1 rounded text-[9px] font-bold bg-surface-2 text-muted shrink-0">
                              ESTORNADO
                            </span>
                          )}
                        </div>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        <span
                          className={`font-mono-num text-xs font-bold ${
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
                        <span
                          aria-label="Detalhes"
                          className="w-7 h-7 rounded-md border border-border bg-surface-2/60 flex items-center justify-center text-muted"
                        >
                          <Eye className="w-3.5 h-3.5" />
                        </span>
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
          <div className="px-3 py-2.5 border-b border-border flex items-center justify-between gap-2">
            <div className="min-w-0">
              <h2 className="font-display text-sm font-bold text-ink truncate">
                Contas a Receber — Fiado
              </h2>
              <p className="text-[11px] text-muted truncate">
                Baixa FIFO automática · Mercadorias + Entregas
              </p>
            </div>
            {canOpenResellers && (
              <Button
                size="sm"
                variant="outline"
                onClick={onOpenResellers}
                className="h-7 px-2 text-[11px] shrink-0"
              >
                Carteiras →
              </Button>
            )}
          </div>

          {saldosFiado.length === 0 ? (
            <div className="p-4">
              <EmptyState
                icon={<Wallet className="w-4 h-4" />}
                title="Nenhum saldo devedor registrado"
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
                    className="py-2 px-2.5 flex items-center justify-between gap-2 hover:bg-surface-2/40 transition-colors"
                  >
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <p className="text-xs font-bold text-ink truncate">
                          {row.cliente_nome}
                        </p>
                        <span className="text-[10px] font-mono-num text-muted shrink-0">
                          ({pctPaid}%)
                        </span>
                      </div>
                      <p className="text-[11px] text-muted tabular-nums truncate">
                        Merc: {formatBRL(row.mercadorias_aberto)}
                        {row.entregas_aberto > 0
                          ? ` · Entr: ${formatBRL(row.entregas_aberto)}`
                          : ''}
                      </p>
                      <div className="w-full max-w-[180px] h-1 rounded-full bg-surface-2 overflow-hidden">
                        <div
                          className="h-full rounded-full bg-primary transition-all"
                          style={{ width: `${pctPaid}%` }}
                        />
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <strong
                        className={`font-mono-num text-xs font-bold ${
                          hasDebt ? 'text-danger' : 'text-success'
                        }`}
                      >
                        {formatBRL(row.saldo_aberto)}
                      </strong>

                      {hasDebt && canOperate && (
                        <button
                          type="button"
                          onClick={() => openReceiveFiadoModal(row)}
                          className="h-7 px-2 rounded-md gema-gradient text-white text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                        >
                          <CheckCircle2 className="w-3 h-3" />
                          Receber
                        </button>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </GemaCard>
      )}

      {/* TAB 3: DESPESAS & LANÇAMENTOS */}
      {activeSubTab === 'despesas' && (
        <div className="space-y-3">
          {/* Classificação pendente de legados */}
          {pendingClassificationRows.length > 0 && (
            <GemaCard
              padding="none"
              className="overflow-hidden border-amber-300 dark:border-amber-800/70"
            >
              <div className="px-3 py-2 border-b border-border bg-amber-50/50 dark:bg-amber-950/25">
                <h2 className="font-display text-sm font-bold text-ink">
                  Aguardando Classificação ({pendingClassificationRows.length})
                </h2>
              </div>

              <ul className="divide-y divide-border">
                {pendingClassificationRows.map((mov) => {
                  const suggested = suggestAccountForMovement(mov);
                  return (
                    <li
                      key={mov.id}
                      className="py-2 px-2.5 flex items-center justify-between gap-2"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <p className="text-xs font-bold text-ink truncate">
                            {mov.descricao}
                          </p>
                          {suggested && (
                            <span className="px-1.5 rounded text-[10px] font-semibold bg-primary-soft text-primary shrink-0">
                              {suggested === 'entregas' ? 'Entr?' : 'Merc?'}
                            </span>
                          )}
                        </div>
                        <p className="text-[11px] text-muted tabular-nums truncate">
                          {formatShortDate(mov.data_movimentacao)} ·{' '}
                          {mov.categoria || 'Sem cat.'} ·{' '}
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
                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            disabled={classifyingId === mov.id}
                            onClick={() => handleClassifyPending(mov.id, 'mercadorias')}
                            className="h-7 px-2 rounded-md border border-primary/40 text-primary text-[11px] font-semibold hover:bg-primary-soft cursor-pointer"
                          >
                            Merc.
                          </button>
                          <button
                            type="button"
                            disabled={classifyingId === mov.id}
                            onClick={() => handleClassifyPending(mov.id, 'entregas')}
                            className="h-7 px-2 rounded-md border border-sky-400/50 text-sky-700 dark:text-sky-300 text-[11px] font-semibold cursor-pointer"
                          >
                            Entr.
                          </button>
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
            <div className="px-3 py-2 border-b border-border flex items-center justify-between gap-2">
              <h2 className="font-display text-sm font-bold text-ink truncate">
                Despesas Registradas
              </h2>
              <Badge tone="danger">{expenseRows.length} saídas</Badge>
            </div>

            {expenseRows.length === 0 ? (
              <div className="p-4">
                <EmptyState
                  icon={<Receipt className="w-4 h-4" />}
                  title="Nenhuma despesa registrada"
                />
              </div>
            ) : (
              <ul className="divide-y divide-border">
                {expenseRows.slice(0, 60).map((mov) => (
                  <li
                    key={mov.id}
                    onClick={() => {
                      setSelectedMov(mov);
                      setShowEstornoForm(false);
                      setEstornoMotivo('');
                      setDetailError(null);
                    }}
                    className="py-1.5 px-2.5 flex items-center justify-between gap-2 hover:bg-surface-2/40 transition-colors cursor-pointer"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span className="text-[10px] font-mono-num text-muted shrink-0">
                          {formatShortDate(mov.data_movimentacao)}
                        </span>
                        <p className="text-xs font-semibold text-ink truncate">
                          {mov.descricao}
                        </p>
                      </div>
                      <p className="text-[10px] text-muted truncate">
                        {mov.conta_financeira === 'mercadorias'
                          ? 'Mercadorias'
                          : mov.conta_financeira === 'entregas'
                            ? 'Entregas'
                            : 'Sem conta'}{' '}
                        · {mov.categoria || 'Outros'}
                      </p>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      <span className="font-mono-num text-xs font-bold text-danger">
                        - {formatBRL(mov.valor)}
                      </span>
                      <span className="w-7 h-7 rounded-md border border-border bg-surface-2/60 flex items-center justify-center text-muted">
                        <Eye className="w-3.5 h-3.5" />
                      </span>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </GemaCard>

          {/* Resultado por Entrega */}
          <div className="space-y-2">
            <div className="grid grid-cols-3 gap-1.5">
              <div className="p-2 rounded-lg bg-surface border border-border min-w-0">
                <span className="block text-[10px] font-semibold text-muted truncate">
                  Taxas
                </span>
                <p className="font-mono-num text-xs sm:text-sm font-bold text-ink truncate mt-0.5">
                  {formatBRL(deliveryTotals.taxas)}
                </p>
              </div>
              <div className="p-2 rounded-lg bg-surface border border-border min-w-0">
                <span className="block text-[10px] font-semibold text-muted truncate">
                  Custos
                </span>
                <p className="font-mono-num text-xs sm:text-sm font-bold text-danger truncate mt-0.5">
                  {formatBRL(deliveryTotals.custos)}
                </p>
              </div>
              <div className="p-2 rounded-lg bg-surface border border-border min-w-0">
                <span className="block text-[10px] font-semibold text-muted truncate">
                  Líquido
                </span>
                <p
                  className={`font-mono-num text-xs sm:text-sm font-bold truncate mt-0.5 ${
                    deliveryTotals.resultado >= 0 ? 'text-success' : 'text-danger'
                  }`}
                >
                  {formatBRL(deliveryTotals.resultado)}
                </p>
              </div>
            </div>

            <GemaCard padding="none" className="overflow-hidden">
              <div className="px-3 py-2 border-b border-border flex items-center justify-between gap-2">
                <h2 className="font-display text-sm font-bold text-ink truncate">
                  Resultado por Entrega
                </h2>
                <span className="text-[11px] font-semibold text-muted shrink-0">
                  {resultadosEntrega.length} pedidos
                </span>
              </div>

              {resultadosEntrega.length === 0 ? (
                <div className="p-4">
                  <EmptyState
                    icon={<Truck className="w-4 h-4" />}
                    title="Nenhum pedido encontrado."
                  />
                </div>
              ) : (
                <ul className="divide-y divide-border">
                  {resultadosEntrega.map((row) => (
                    <li
                      key={row.pedido_id}
                      className="py-1.5 px-2.5 flex items-center justify-between gap-2 hover:bg-surface-2/40 transition-colors"
                    >
                      <div className="min-w-0 flex-1">
                        <p className="text-xs font-bold text-ink truncate">
                          {row.cliente_nome}
                        </p>
                        <p className="text-[10px] text-muted tabular-nums truncate">
                          {formatScheduleLabel(row.data_entrega)} · Taxa:{' '}
                          {formatBRL(row.taxa_entrega_cobrada)} · Custo:{' '}
                          {formatBRL(row.custo_real_entrega)}
                        </p>
                      </div>

                      <strong
                        className={`font-mono-num text-xs font-bold shrink-0 ${
                          row.resultado_entrega >= 0 ? 'text-success' : 'text-danger'
                        }`}
                      >
                        {formatBRL(row.resultado_entrega)}
                      </strong>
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

      {/* MODAL: NOVO LANÇAMENTO */}
      <ModalShell
        open={isModalOpen}
        onClose={() => setIsModalOpen(false)}
        title={movTipo === 'saida' ? 'Lançar Despesa' : 'Lançar Entrada Avulsa'}
        subtitle="Registro oficial no extrato separado por conta"
        maxWidth="md"
        headerTone="gradient"
        icon={
          movTipo === 'saida' ? (
            <ArrowDownRight className="w-4 h-4" />
          ) : (
            <ArrowUpRight className="w-4 h-4" />
          )
        }
      >
        <form onSubmit={handleSaveMovement} className="p-4 space-y-3">
          <SupabaseErrorAlert
            error={modalError}
            onDismiss={() => setModalError(null)}
          />

          <div className="grid grid-cols-2 gap-1.5 p-1 bg-surface-2 rounded-lg border border-border">
            <button
              type="button"
              onClick={() => {
                setMovTipo('saida');
                setMovCategoria(EXPENSE_CATEGORIES[0]);
              }}
              className={`h-8 rounded-md text-xs font-semibold cursor-pointer transition-all ${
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
              className={`h-8 rounded-md text-xs font-semibold cursor-pointer transition-all ${
                movTipo === 'entrada'
                  ? 'bg-surface text-ink shadow-xs'
                  : 'text-muted hover:text-ink'
              }`}
            >
              Entrada Avulsa
            </button>
          </div>

          <div className="space-y-1">
            <label className="block text-[11px] font-semibold text-muted">
              Conta Financeira *
            </label>
            <div className="grid grid-cols-2 gap-1.5">
              <button
                type="button"
                onClick={() => {
                  setMovConta('mercadorias');
                  setMovPedidoId('');
                }}
                className={`h-9 px-2.5 rounded-lg border text-xs font-semibold cursor-pointer flex items-center justify-center gap-1.5 ${
                  movConta === 'mercadorias'
                    ? 'bg-primary-soft border-primary text-primary'
                    : 'bg-surface border-border text-muted hover:text-ink'
                }`}
              >
                <Package className="w-3.5 h-3.5" />
                Mercadorias
              </button>
              <button
                type="button"
                onClick={() => setMovConta('entregas')}
                className={`h-9 px-2.5 rounded-lg border text-xs font-semibold cursor-pointer flex items-center justify-center gap-1.5 ${
                  movConta === 'entregas'
                    ? 'bg-sky-50 border-sky-500 text-sky-700 dark:bg-sky-950/60 dark:text-sky-300'
                    : 'bg-surface border-border text-muted hover:text-ink'
                }`}
              >
                <Truck className="w-3.5 h-3.5" />
                Entregas
              </button>
            </div>
          </div>

          <div className="space-y-1">
            <label className="block text-[11px] font-semibold text-muted">Categoria</label>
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
              className="w-full h-9 px-3 bg-surface-2/60 border border-border rounded-lg text-base sm:text-xs text-ink outline-none focus:border-primary"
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

          {movTipo === 'saida' && movConta === 'entregas' && (
            <div className="space-y-1">
              <label className="block text-[11px] font-semibold text-muted">
                Vincular ao Pedido (opcional)
              </label>
              <select
                value={movPedidoId}
                onChange={(e) => setMovPedidoId(e.target.value)}
                className="w-full h-9 px-3 bg-surface-2/60 border border-border rounded-lg text-base sm:text-xs text-ink outline-none focus:border-primary"
              >
                <option value="">Sem vínculo específico</option>
                {linkableOrders.map((p) => (
                  <option key={p.id} value={p.id}>
                    #{p.id.slice(0, 8)} · {p.cliente_nome} (
                    {formatScheduleLabel(p.data_entrega)})
                  </option>
                ))}
              </select>
            </div>
          )}

          <div className="space-y-1">
            <label className="block text-[11px] font-semibold text-muted">Descrição *</label>
            <input
              required
              type="text"
              placeholder={
                movTipo === 'saida'
                  ? 'Ex: Uber entrega Centro, gasolina...'
                  : 'Ex: Venda direta balcão'
              }
              value={movDescricao}
              onChange={(e) => setMovDescricao(e.target.value)}
              className="w-full h-9 px-3 bg-surface-2/60 border border-border rounded-lg text-base sm:text-xs text-ink outline-none focus:border-primary"
            />
          </div>

          <div className="grid grid-cols-2 gap-2">
            <div className="space-y-1 min-w-0">
              <label className="block text-[11px] font-semibold text-muted">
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
                className="w-full min-w-0 h-9 px-3 bg-surface-2/60 border border-border rounded-lg text-base sm:text-xs font-mono-num text-ink outline-none focus:border-primary"
              />
            </div>
            <div className="space-y-1 min-w-0">
              <label className="block text-[11px] font-semibold text-muted">Data</label>
              <input
                type="date"
                value={movData}
                onChange={(e) => setMovData(e.target.value)}
                className="w-full min-w-0 max-w-full h-9 px-2.5 bg-surface-2/60 border border-border rounded-lg text-base sm:text-xs text-ink outline-none focus:border-primary"
              />
            </div>
          </div>

          {movTipo === 'entrada' && (
            <div className="space-y-1">
              <label className="block text-[11px] font-semibold text-muted">
                Observação (opcional)
              </label>
              <input
                type="text"
                placeholder="Detalhes adicionais..."
                value={movObs}
                onChange={(e) => setMovObs(e.target.value)}
                className="w-full h-9 px-3 bg-surface-2/60 border border-border rounded-lg text-base sm:text-xs text-ink outline-none focus:border-primary"
              />
            </div>
          )}

          <div className="flex gap-2 pt-1">
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => setIsModalOpen(false)}
              className="flex-1"
            >
              Cancelar
            </Button>
            <Button
              type="submit"
              variant="gradient"
              size="sm"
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
        icon={<Eye className="w-4 h-4" />}
      >
        {selectedMov && (
          <div className="p-4 space-y-3">
            <SupabaseErrorAlert
              error={detailError}
              onDismiss={() => setDetailError(null)}
            />

            <div className="p-3 rounded-xl bg-surface-2 border border-border space-y-2 text-xs">
              <div className="flex items-center justify-between">
                <span className="text-muted">Valor</span>
                <strong
                  className={`font-mono-num text-base ${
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
              <div className="pt-1.5 border-t border-border">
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
              <p className="text-[11px] text-primary bg-primary-soft border border-primary/20 rounded-lg p-2.5">
                Este registro já é um estorno compensatório.
              </p>
            )}

            {selectedMov.ja_estornado && (
              <p className="text-[11px] text-amber-900 dark:text-amber-200 bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/60 rounded-lg p-2.5">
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
                  className="w-full h-9 rounded-lg border border-rose-200 dark:border-rose-800/60 bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300 text-xs font-semibold inline-flex items-center justify-center gap-1.5 hover:bg-rose-100 cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  Estornar Lançamento (Sem Apagar Histórico)
                </button>
              ) : (
                <form onSubmit={handleConfirmEstorno} className="space-y-2.5 pt-1">
                  <div className="space-y-1">
                    <label className="block text-[11px] font-semibold text-muted">
                      Motivo obrigatório do estorno *
                    </label>
                    <input
                      required
                      type="text"
                      placeholder="Ex: Lançado na conta errada..."
                      value={estornoMotivo}
                      onChange={(e) => setEstornoMotivo(e.target.value)}
                      className="w-full h-9 px-3 bg-surface-2/60 border border-border rounded-lg text-base sm:text-xs text-ink outline-none focus:border-primary"
                    />
                  </div>
                  <div className="flex gap-2">
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      onClick={() => setShowEstornoForm(false)}
                      className="flex-1"
                    >
                      Voltar
                    </Button>
                    <Button
                      type="submit"
                      variant="danger"
                      size="sm"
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

      {/* MODAL: RECEBER PAGAMENTO FIADO */}
      <ModalShell
        open={Boolean(fiadoTarget)}
        onClose={() => setFiadoTarget(null)}
        title="Receber Fiado (Baixa FIFO)"
        subtitle={fiadoTarget?.cliente_nome}
        maxWidth="md"
        headerTone="gradient"
        icon={<Wallet className="w-4 h-4" />}
      >
        {fiadoTarget && (
          <form onSubmit={handleConfirmReceiveFiado} className="p-4 space-y-3">
            <SupabaseErrorAlert
              error={fiadoModalError}
              onDismiss={() => setFiadoModalError(null)}
            />

            <div className="p-2.5 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/60 text-xs space-y-0.5">
              <p className="font-bold text-amber-950 dark:text-amber-200">
                Saldo em aberto: {formatBRL(fiadoTarget.saldo_aberto)}
              </p>
              <p className="text-amber-800 dark:text-amber-300/85 tabular-nums text-[11px]">
                Mercadorias: {formatBRL(fiadoTarget.mercadorias_aberto)} · Entrega:{' '}
                {formatBRL(fiadoTarget.entregas_aberto)}
              </p>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div className="space-y-1 min-w-0">
                <label className="block text-[11px] font-semibold text-muted">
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
                  className="w-full min-w-0 h-9 px-3 bg-surface-2/60 border border-border rounded-lg text-base sm:text-xs font-mono-num text-ink outline-none focus:border-primary"
                />
              </div>
              <div className="space-y-1 min-w-0">
                <label className="block text-[11px] font-semibold text-muted">Data</label>
                <input
                  type="date"
                  value={fiadoData}
                  onChange={(e) => setFiadoData(e.target.value)}
                  className="w-full min-w-0 max-w-full h-9 px-2.5 bg-surface-2/60 border border-border rounded-lg text-base sm:text-xs text-ink outline-none focus:border-primary"
                />
              </div>
            </div>

            <div className="space-y-1">
              <label className="block text-[11px] font-semibold text-muted">
                Observação / Forma (opcional)
              </label>
              <input
                type="text"
                placeholder="Ex: PIX, Dinheiro..."
                value={fiadoObs}
                onChange={(e) => setFiadoObs(e.target.value)}
                className="w-full h-9 px-3 bg-surface-2/60 border border-border rounded-lg text-base sm:text-xs text-ink outline-none focus:border-primary"
              />
            </div>

            <div className="flex gap-2 pt-1">
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => setFiadoTarget(null)}
                className="flex-1"
              >
                Cancelar
              </Button>
              <Button
                type="submit"
                variant="gradient"
                size="sm"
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
