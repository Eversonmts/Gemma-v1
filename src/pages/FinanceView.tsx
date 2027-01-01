import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowDownRight,
  ArrowUpRight,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  CreditCard,
  Eye,
  Filter,
  Package,
  Plus,
  RotateCcw,
  Search,
  Truck,
  Users,
  Wallet,
} from 'lucide-react';
import toast from 'react-hot-toast';
import { ensureAuthenticatedSession, supabase } from '../lib/supabase';
import { isSuperAdminUser } from '../lib/permissions';
import { useEmpresaAtiva } from '../contexts/EmpresaContext';
import {
  extractLocalISODate,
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
  fetchFinanceiroSaldos,
  fetchFinanceiroSaldosFiado,
  fetchFinanceiroValorEstoque,
  fetchPedidosFiadoCliente,
  fetchResumoFiado,
  lancarMovimentacaoManual,
  registrarPagamentoFiado,
} from '../lib/financeApi';
import {
  fetchFechamentosSemanais,
  triggerGerarFechamentoSemanalAutomatico,
} from '../lib/fechamentosApi';
import { fetchPedidosCompletos } from '../lib/pedidosViewApi';
import {
  FechamentoSemanalVendedor,
  FinancialAccount,
  FinanceiroComissaoSemanal,
  FinanceiroExtratoItem,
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
import { ModalShell } from '../components/ui/Modal';
import { FullScreenDetailOverlay } from '../components/ui/FullScreenDetailOverlay';
import { EmptyState } from '../components/ui/EmptyState';
import { FinanceCommissionsTab } from '../components/FinanceCommissionsTab';
import { FinanceFiadoTab } from '../components/FinanceFiadoTab';
import { CrediarioTab } from '../components/CrediarioTab';

export type FinanceSubTab =
  | 'caixa'
  | 'extrato'
  | 'fiado'
  | 'saldo_pendente'
  | 'crediario'
  | 'vendedores'
  | 'comissoes';

interface FinanceViewProps {
  refreshTrigger: number;
  currentUser?: UsuarioEquipe | null;
  focusSubTabSignal?: { tab: FinanceSubTab; key: number; sellerId?: string | null } | null;
  onOpenNewOrder: () => void;
  onDataChanged: () => void;
  onOpenResellers: () => void;
}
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
  focusSubTabSignal = null,
  onOpenNewOrder,
  onDataChanged,
  onOpenResellers,
}) => {
  const { empresaId } = useEmpresaAtiva();
  const loadSeqRef = useRef(0);
  const isSuperAdmin = isSuperAdminUser(currentUser);
  const isAdmin = currentUser?.perfil === 'admin' || isSuperAdmin;
  const canViewFinance = isSuperAdmin || isAdmin || Boolean(currentUser?.ver_financeiro);
  const canOpenResellers =
    isSuperAdmin ||
    (isAdmin &&
      Boolean(currentUser?.gerenciar_fiado_revenda || currentUser?.ver_todos_clientes));

  const [canOperateRPC, setCanOperateRPC] = useState(false);
  const [saldos, setSaldos] = useState<FinanceiroSaldos>(EMPTY_FINANCEIRO_SALDOS);
  const [valorEstoque, setValorEstoque] = useState<FinanceiroValorEstoque>(
    EMPTY_FINANCEIRO_VALOR_ESTOQUE
  );
  const [extrato, setExtrato] = useState<FinanceiroExtratoItem[]>([]);
  const [saldosFiado, setSaldosFiado] = useState<FinanceiroSaldoFiado[]>([]);
  const [sellerWeeklyRows, setSellerWeeklyRows] = useState<FinanceiroComissaoSemanal[]>(
    []
  );
  const [fechamentos, setFechamentos] = useState<FechamentoSemanalVendedor[]>([]);
  const [linkableOrders, setLinkableOrders] = useState<
    Pick<Pedido, 'id' | 'cliente_nome' | 'data_entrega' | 'status'>[]
  >([]);

  const [loading, setLoading] = useState(true);
  const [supabaseError, setSupabaseError] = useState<SupabaseErrorState | null>(null);

  // 3 focused tabs only: Caixa & Extrato | Fiado / A Receber | Vendedores & Comissões
  const [activeSubTab, setActiveSubTab] = useState<FinanceSubTab>('caixa');

  useEffect(() => {
    if (!focusSubTabSignal) return;
    if (focusSubTabSignal.tab === 'vendedores' && !isAdmin) return;
    setActiveSubTab(focusSubTabSignal.tab);
  }, [focusSubTabSignal, isAdmin]);
  const [accountFilter, setAccountFilter] = useState<AccountFilter>('todas');
  const [typeFilter, setTypeFilter] = useState<TypeFilter>('todos');
  const [categoryFilter, setCategoryFilter] = useState<string>('todas');
  const [periodFilter, setPeriodFilter] = useState<ExtractPeriodFilter>('mes');
  const [customStart, setCustomStart] = useState(todayISO());
  const [customEnd, setCustomEnd] = useState(todayISO());
  const [searchQuery, setSearchQuery] = useState('');
  const [showFilters, setShowFilters] = useState(false);
  const [showPendingLegacy, setShowPendingLegacy] = useState(false);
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

  const [fiadoBadgeCount, setFiadoBadgeCount] = useState<number | null>(null);
  const [totalResumoFiado, setTotalResumoFiado] = useState<number | null>(null);
  const [pendingOrdersSummary, setPendingOrdersSummary] = useState<{
    count: number;
    total: number;
  }>({ count: 0, total: 0 });
  const [newMovMenuOpen, setNewMovMenuOpen] = useState(false);
  const newMovMenuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!newMovMenuOpen) return;
    const onPointerDown = (ev: MouseEvent) => {
      if (
        newMovMenuRef.current &&
        !newMovMenuRef.current.contains(ev.target as Node)
      ) {
        setNewMovMenuOpen(false);
      }
    };
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') setNewMovMenuOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [newMovMenuOpen]);

  // Modal: Receber Fiado
  const [fiadoTarget, setFiadoTarget] = useState<FinanceiroSaldoFiado | null>(null);
  const [fiadoOrders, setFiadoOrders] = useState<Pedido[]>([]);
  const [fiadoPedidoId, setFiadoPedidoId] = useState('');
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
    isSuperAdmin || (canOperateRPC && (isAdmin || Boolean(currentUser?.lancar_despesas)));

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

  // Zera imediatamente todos os cards/listas ao trocar de empresa no painel
  useEffect(() => {
    setSaldos(EMPTY_FINANCEIRO_SALDOS);
    setValorEstoque(EMPTY_FINANCEIRO_VALOR_ESTOQUE);
    setExtrato([]);
    setSaldosFiado([]);
    setSellerWeeklyRows([]);
    setFechamentos([]);
    setLinkableOrders([]);
    setFiadoBadgeCount(null);
    setTotalResumoFiado(null);
    setPendingOrdersSummary({ count: 0, total: 0 });
    setSupabaseError(null);
    setSelectedMov(null);
    setFiadoTarget(null);
  }, [empresaId]);

  const loadData = useCallback(async () => {
    const seq = ++loadSeqRef.current;

    if (!canViewFinance || !empresaId) {
      setSaldos(EMPTY_FINANCEIRO_SALDOS);
      setValorEstoque(EMPTY_FINANCEIRO_VALOR_ESTOQUE);
      setExtrato([]);
      setSaldosFiado([]);
      setSellerWeeklyRows([]);
      setFechamentos([]);
      setLinkableOrders([]);
      setFiadoBadgeCount(0);
      setTotalResumoFiado(0);
      setPendingOrdersSummary({ count: 0, total: 0 });
      setLoading(false);
      return;
    }

    setLoading(true);
    try {
      const validSession = await ensureAuthenticatedSession({ notifyOnExpire: true });
      if (seq !== loadSeqRef.current) return;
      if (!validSession) {
        setSaldos(EMPTY_FINANCEIRO_SALDOS);
        setValorEstoque(EMPTY_FINANCEIRO_VALOR_ESTOQUE);
        setExtrato([]);
        setSaldosFiado([]);
        setSellerWeeklyRows([]);
        setFechamentos([]);
        setLinkableOrders([]);
        setFiadoBadgeCount(0);
        setTotalResumoFiado(0);
        setPendingOrdersSummary({ count: 0, total: 0 });
        setLoading(false);
        return;
      }

      if (isAdmin) {
        await triggerGerarFechamentoSemanalAutomatico();
      }
      if (seq !== loadSeqRef.current) return;

      const [
        podeOpRes,
        saldosRes,
        estoqueRes,
        extratoRes,
        fiadoRes,
        resumoFiadoRes,
        pedRes,
        sellersRes,
        fechamentosRes,
      ] = await Promise.all([
        checkFinanceiroPodeOperar(currentUser),
        fetchFinanceiroSaldos(empresaId),
        fetchFinanceiroValorEstoque(empresaId),
        fetchFinanceiroExtrato({ limit: 400, empresaId }),
        fetchFinanceiroSaldosFiado(empresaId),
        fetchResumoFiado(empresaId),
        fetchPedidosCompletos({
          empresaId,
          excludeCanceled: true,
          orderBy: 'delivery_desc',
          limit: 1000,
        }),
        isAdmin
          ? fetchFinanceiroComissoesSemanal(undefined, empresaId)
          : Promise.resolve({ ok: true, data: [] as FinanceiroComissaoSemanal[] }),
        isAdmin
          ? fetchFechamentosSemanais({ empresaId })
          : Promise.resolve({ ok: true, data: [] as FechamentoSemanalVendedor[] }),
      ]);

      if (seq !== loadSeqRef.current) return;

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

      setSupabaseError(null);
      setCanOperateRPC(podeOpRes.ok ? Boolean(podeOpRes.data) : false);
      setSaldos(saldosRes.data || EMPTY_FINANCEIRO_SALDOS);
      setValorEstoque(estoqueRes.data || EMPTY_FINANCEIRO_VALOR_ESTOQUE);
      setExtrato(extratoRes.data || []);
      setSaldosFiado(fiadoRes.data || []);
      if (resumoFiadoRes.ok && resumoFiadoRes.data) {
        setFiadoBadgeCount(resumoFiadoRes.data.qtd_clientes);
        setTotalResumoFiado(Number(resumoFiadoRes.data.total_a_receber) || 0);
      } else {
        setTotalResumoFiado(null);
      }
      setSellerWeeklyRows(sellersRes.ok ? sellersRes.data || [] : []);
      setFechamentos(fechamentosRes.ok && fechamentosRes.data ? fechamentosRes.data : []);
      if (!pedRes.error && pedRes.data) {
        const allOrders = pedRes.data as Pedido[];
        setLinkableOrders(
          allOrders.slice(0, 80) as Pick<
            Pedido,
            'id' | 'cliente_nome' | 'data_entrega' | 'status'
          >[]
        );
        let pCount = 0;
        let pTotal = 0;
        for (const ord of allOrders) {
          if (
            ord.status === 'pendente' ||
            ord.status === 'em_rota' ||
            ord.status === 'proxima'
          ) {
            pCount += 1;
            pTotal += Number(ord.valor_total) || 0;
          }
        }
        setPendingOrdersSummary({
          count: pCount,
          total: Number(pTotal.toFixed(2)),
        });
      } else {
        setLinkableOrders([]);
        setPendingOrdersSummary({ count: 0, total: 0 });
      }
    } catch (err: any) {
      if (seq === loadSeqRef.current) {
        setSupabaseError(extractSupabaseError(err, 'Erro ao carregar dados financeiros.'));
      }
    } finally {
      if (seq === loadSeqRef.current) {
        setLoading(false);
      }
    }
  }, [canViewFinance, isAdmin, currentUser, empresaId]);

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
        const d = extractLocalISODate(item.data_movimentacao || item.created_at);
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

    const updatedStatus = res.data?.updatedOrderStatusPagamento;
    const statusHint =
      updatedStatus === 'fiado'
        ? ' • Pedido voltou para Fiado'
        : updatedStatus === 'parcial'
          ? ' • Pedido atualizado para Parcial'
          : updatedStatus === 'pago'
            ? ' • Pedido permanece Pago'
            : '';

    toast.success(`Estorno compensatório registrado no livro-razão${statusHint}`);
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
    setFiadoOrders([]);
    setFiadoPedidoId('');
    setFiadoValor(
      Number(row.saldo_aberto) > 0 ? String(Number(row.saldo_aberto).toFixed(2)) : ''
    );
    setFiadoData(todayISO());
    setFiadoObs('');
    setFiadoModalError(null);

    void fetchPedidosFiadoCliente(row.cliente_id).then((res) => {
      if (res.ok && Array.isArray(res.data)) {
        const openOrders = res.data.filter((o) => o.status_pagamento !== 'pago');
        setFiadoOrders(openOrders);
      }
    });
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
        pedidoId: fiadoPedidoId || null,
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

    const quitadosCount = res.data?.pedidosQuitados.length || 0;
    const parciaisCount = res.data?.pedidosParciais.length || 0;
    const statusHint =
      quitadosCount > 0 && parciaisCount > 0
        ? ` • ${quitadosCount} quitado(s), ${parciaisCount} parcial(is)`
        : quitadosCount > 0
          ? ` • ${quitadosCount} pedido(s) marcado(s) como pago`
          : parciaisCount > 0
            ? ` • ${parciaisCount} pedido(s) marcado(s) como parcial`
            : '';

    toast.success(`Recebido: ${formatBRL(numericVal)} na conta Mercadorias${statusHint}`);
    setFiadoTarget(null);
    setFiadoOrders([]);
    setFiadoPedidoId('');
    await loadData();
    onDataChanged();
  };

  const openFiadoList = useMemo(
    () => saldosFiado.filter((r) => Number(r.saldo_aberto) > 0),
    [saldosFiado]
  );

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
  const totalRecebidoReal = Number(
    (
      (Number(saldos.receitas_mercadorias) || 0) +
      (Number(saldos.receitas_entregas) || 0)
    ).toFixed(2)
  );
  const fiadoAReceberTotal =
    totalResumoFiado !== null
      ? totalResumoFiado
      : Number(saldos.total_a_receber) || 0;
  const fiadoClientsCount =
    fiadoBadgeCount !== null ? fiadoBadgeCount : openFiadoList.length;
  const hasActiveFilter =
    accountFilter !== 'todas' ||
    typeFilter !== 'todos' ||
    categoryFilter !== 'todas' ||
    periodFilter !== 'mes';

  const closingAlertsCount = useMemo(
    () =>
      fechamentos.filter(
        (f) => f.status === 'revisao_solicitada' || !f.notificado_admin
      ).length,
    [fechamentos]
  );

  const navTabs: {
    id: FinanceSubTab;
    label: string;
    badge?: string;
    alertBadgeCount?: number;
  }[] = [
    { id: 'caixa', label: 'Caixa' },
    { id: 'extrato', label: 'Extrato', badge: String(extrato.length) },
    {
      id: 'fiado',
      label: 'Revenda',
      badge: String(fiadoBadgeCount !== null ? fiadoBadgeCount : openFiadoList.length),
    },
    { id: 'saldo_pendente', label: 'Saldo pendente' },
    { id: 'crediario', label: 'Crediário' },
    ...(isAdmin
      ? [
          {
            id: 'vendedores' as FinanceSubTab,
            label: 'Vendedores',
            badge: String(sellerOverview.ativos),
          },
          {
            id: 'comissoes' as FinanceSubTab,
            label: 'Comissões',
            alertBadgeCount: closingAlertsCount,
          },
        ]
      : []),
  ];

  return (
    <div className="w-full max-w-full overflow-x-hidden space-y-3">
      {/* Clean Header: Title + single "+ Nova Movimentação" dropdown */}
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <h1 className="font-display text-lg sm:text-xl font-bold tracking-tight text-ink">
            Financeiro
          </h1>
          <p className="text-[11px] text-muted truncate">
            Caixa real, fiado entregue e comissões dos vendedores
          </p>
        </div>

        {canOperate && (
          <div ref={newMovMenuRef} className="relative shrink-0">
            <Button
              type="button"
              size="sm"
              variant="gradient"
              onClick={() => setNewMovMenuOpen((v) => !v)}
              leftIcon={<Plus className="w-3.5 h-3.5" />}
              rightIcon={
                <ChevronDown
                  className={`w-3.5 h-3.5 transition-transform duration-150 ${
                    newMovMenuOpen ? 'rotate-180' : ''
                  }`}
                />
              }
              className="h-9 px-3 text-xs whitespace-nowrap"
            >
              <span className="hidden sm:inline">Nova Movimentação</span>
              <span className="sm:hidden">Movimentação</span>
            </Button>

            {newMovMenuOpen && (
              <div
                role="menu"
                className="absolute right-0 mt-1.5 w-48 rounded-xl bg-surface border border-border shadow-xl py-1 z-40"
              >
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setNewMovMenuOpen(false);
                    openMovementModal('entrada', 'mercadorias');
                  }}
                  className="w-full px-3 py-2 text-left text-xs font-semibold text-ink hover:bg-surface-2 flex items-center gap-2 cursor-pointer"
                >
                  <ArrowDownRight className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                  <span>Registrar Entrada</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setNewMovMenuOpen(false);
                    openMovementModal('saida', 'entregas');
                  }}
                  className="w-full px-3 py-2 text-left text-xs font-semibold text-ink hover:bg-surface-2 flex items-center gap-2 cursor-pointer"
                >
                  <ArrowUpRight className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0" />
                  <span>Registrar Despesa</span>
                </button>
              </div>
            )}
          </div>
        )}
      </div>

      <SupabaseErrorAlert
        error={supabaseError}
        onDismiss={() => setSupabaseError(null)}
      />

      {/* Submenus superiores do módulo Financeiro */}
      <nav
        aria-label="Submenus do Financeiro"
        className="flex items-center gap-0.5 border-b border-border overflow-x-auto no-scrollbar"
      >
        {navTabs.map((tab) => {
          const active = activeSubTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => navigateToSection(tab.id, false)}
              className={`px-3 py-2 border-b-2 -mb-px text-xs font-bold whitespace-nowrap inline-flex items-center gap-1.5 cursor-pointer transition-colors shrink-0 ${
                active
                  ? 'border-primary text-primary'
                  : 'border-transparent text-muted hover:text-ink'
              }`}
            >
              <span>{tab.label}</span>
              {tab.badge !== undefined && (
                <span
                  className={`px-1.5 py-0 rounded text-[10px] font-bold font-mono-num ${
                    active ? 'bg-primary-soft text-primary' : 'bg-surface-2 text-muted'
                  }`}
                >
                  {tab.badge}
                </span>
              )}
              {(tab.alertBadgeCount || 0) > 0 && (
                <span
                  title={`${tab.alertBadgeCount} alerta(s) de fechamento semanal`}
                  className="min-w-[16px] h-[16px] px-1 rounded-full bg-rose-600 text-white text-[9px] font-extrabold inline-flex items-center justify-center"
                >
                  {tab.alertBadgeCount}
                </span>
              )}
            </button>
          );
        })}
      </nav>

      {/* Slim Pending Classification Alert (resolved inline in Tab 1) */}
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
            onClick={() => {
              navigateToSection('extrato', false);
              setShowPendingLegacy((v) => !v);
            }}
            className="h-7 px-2.5 rounded-md bg-amber-900 dark:bg-amber-500 dark:text-slate-950 text-white text-[11px] font-bold cursor-pointer whitespace-nowrap shrink-0 inline-flex items-center gap-1"
          >
            <span>Classificar ({saldos.qtd_pendente_classificacao})</span>
            {showPendingLegacy ? (
              <ChevronUp className="w-3 h-3" />
            ) : (
              <ChevronDown className="w-3 h-3" />
            )}
          </button>
        </div>
      )}

      <div ref={sectionAnchorRef} className="scroll-mt-2" />

      {/* TAB 1: CAIXA COMPACTO */}
      {activeSubTab === 'caixa' && (
        <div className="w-full max-w-full space-y-2.5">
          {/* Resumo compacto de Caixa */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            {/* 1. Total Recebido Real */}
            <div className="p-3 rounded-xl gema-gradient text-white flex flex-col justify-between gap-1.5 min-w-0">
              <div className="flex items-center justify-between gap-1.5">
                <span className="text-[10.5px] font-bold uppercase tracking-wide text-white/85">
                  Recebido Real
                </span>
                <Wallet className="w-3.5 h-3.5 text-white/80 shrink-0" />
              </div>
              <strong className="block font-mono-num text-2xl font-extrabold tracking-tight truncate leading-tight">
                {loading ? '—' : formatBRL(totalRecebidoReal)}
              </strong>
              <div className="flex items-center justify-between gap-2 pt-1.5 border-t border-white/15 text-[10.5px] font-mono-num text-white/90">
                <span>Merc: {loading ? '—' : formatBRL(saldos.receitas_mercadorias)}</span>
                <span>Entr: {loading ? '—' : formatBRL(saldos.receitas_entregas)}</span>
              </div>
            </div>

            {/* 2. Pedidos Pendentes */}
            <div className="p-3 rounded-xl bg-surface border border-border flex flex-col justify-between gap-1.5 min-w-0">
              <div className="flex items-center justify-between gap-1.5">
                <span className="text-[10.5px] font-bold uppercase tracking-wide text-muted">
                  Pedidos Pendentes
                </span>
                <Clock className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400 shrink-0" />
              </div>
              <strong className="block font-mono-num text-2xl font-extrabold text-ink tracking-tight truncate leading-tight">
                {loading ? '—' : formatBRL(pendingOrdersSummary.total)}
              </strong>
              <p className="text-[10.5px] text-muted pt-1.5 border-t border-border/70 truncate">
                {pendingOrdersSummary.count}{' '}
                {pendingOrdersSummary.count === 1 ? 'pedido ativo' : 'pedidos ativos'} a entregar
              </p>
            </div>

            {/* 3. Revenda & Saldo Pendente */}
            <button
              type="button"
              onClick={() => navigateToSection('saldo_pendente', false)}
              className="p-3 rounded-xl bg-surface border border-border hover:border-amber-400/70 flex flex-col justify-between gap-1.5 min-w-0 text-left cursor-pointer transition-colors"
            >
              <div className="flex items-center justify-between gap-1.5 w-full">
                <span className="text-[10.5px] font-bold uppercase tracking-wide text-amber-700 dark:text-amber-300">
                  Saldo Pendente
                </span>
                <ArrowUpRight className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0" />
              </div>
              <strong className="block font-mono-num text-2xl font-extrabold text-amber-600 dark:text-amber-400 tracking-tight truncate leading-tight">
                {loading ? '—' : formatBRL(fiadoAReceberTotal)}
              </strong>
              <div className="flex items-center justify-between gap-2 pt-1.5 border-t border-border/70 text-[10.5px] text-muted w-full">
                <span>{fiadoClientsCount} cliente(s)</span>
                <span className="font-semibold text-amber-700 dark:text-amber-300">Ver →</span>
              </div>
            </button>
          </div>

          {/* Mercadorias / Entregas / Estoque (linha compacta) */}
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
            <button
              type="button"
              onClick={() => {
                setAccountFilter('mercadorias');
                navigateToSection('extrato', false);
              }}
              className="px-3 py-2 rounded-xl border bg-surface border-border hover:border-primary/40 text-left transition-colors cursor-pointer min-w-0"
            >
              <span className="inline-flex items-center gap-1.5 text-[10.5px] font-bold text-muted">
                <Package className="w-3.5 h-3.5 text-primary shrink-0" />
                Mercadorias (Líq.)
              </span>
              <div className="flex items-baseline justify-between gap-1 mt-0.5">
                <strong
                  className={`font-mono-num text-base font-extrabold truncate ${
                    saldos.saldo_mercadorias >= 0 ? 'text-primary' : 'text-danger'
                  }`}
                >
                  {loading ? '—' : formatBRL(saldos.saldo_mercadorias)}
                </strong>
                <span className="text-[10px] font-mono-num text-danger truncate">
                  -{formatBRL(saldos.despesas_mercadorias)}
                </span>
              </div>
            </button>

            <button
              type="button"
              onClick={() => {
                setAccountFilter('entregas');
                navigateToSection('extrato', false);
              }}
              className={`px-3 py-2 rounded-xl border text-left transition-colors cursor-pointer min-w-0 ${
                entregasDeficit
                  ? 'bg-rose-50/40 dark:bg-rose-950/20 border-rose-300 dark:border-rose-800/60'
                  : 'bg-surface border-border hover:border-sky-400/50'
              }`}
            >
              <div className="flex items-center justify-between gap-1">
                <span className="inline-flex items-center gap-1.5 text-[10.5px] font-bold text-muted">
                  <Truck
                    className={`w-3.5 h-3.5 shrink-0 ${
                      entregasDeficit ? 'text-danger' : 'text-emerald-600 dark:text-emerald-400'
                    }`}
                  />
                  Entregas (Líq.)
                </span>
                {entregasDeficit && (
                  <span className="text-[9px] font-bold text-danger uppercase">Déficit</span>
                )}
              </div>
              <div className="flex items-baseline justify-between gap-1 mt-0.5">
                <strong
                  className={`font-mono-num text-base font-extrabold truncate ${
                    entregasDeficit ? 'text-danger' : 'text-emerald-600 dark:text-emerald-400'
                  }`}
                >
                  {loading ? '—' : formatBRL(saldos.saldo_entregas)}
                </strong>
                <span className="text-[10px] font-mono-num text-danger truncate">
                  -{formatBRL(saldos.despesas_entregas)}
                </span>
              </div>
            </button>

            <div className="col-span-2 sm:col-span-1 flex flex-col justify-center px-3 py-2 rounded-xl bg-surface border border-border min-w-0">
              <span className="text-[10.5px] font-bold text-muted truncate">
                Estoque ({valorEstoque.total_unidades_estoque} un.)
              </span>
              <strong className="font-mono-num text-base font-extrabold text-ink truncate mt-0.5">
                {loading ? '—' : formatBRL(valorEstoque.valor_total_venda)}
              </strong>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-xl bg-surface border border-border text-xs">
            <span className="text-muted">
              {extrato.length} lançamento(s) registrados no livro-razão
            </span>
            <button
              type="button"
              onClick={() => navigateToSection('extrato', false)}
              className="font-bold text-primary hover:underline cursor-pointer"
            >
              Ver extrato completo →
            </button>
          </div>
        </div>
      )}

      {/* TAB 2: EXTRATO OFICIAL */}
      {activeSubTab === 'extrato' && (
        <div className="w-full max-w-full space-y-2.5">

          {/* Inline Legacy Classification Drawer inside Tab 1 when requested */}
          {showPendingLegacy && pendingClassificationRows.length > 0 && (
            <GemaCard
              padding="none"
              className="overflow-hidden border-amber-300 dark:border-amber-800/70"
            >
              <div className="px-3 py-2 border-b border-border bg-amber-50/50 dark:bg-amber-950/25 flex items-center justify-between gap-2">
                <h2 className="font-display text-xs font-bold text-ink">
                  Aguardando Classificação ({pendingClassificationRows.length})
                </h2>
                <button
                  type="button"
                  onClick={() => setShowPendingLegacy(false)}
                  className="text-[11px] font-semibold text-muted hover:text-ink cursor-pointer"
                >
                  Ocultar
                </button>
              </div>

              <ul className="divide-y divide-border max-h-60 overflow-y-auto">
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

      {/* TAB 3 & 4: REVENDA & SALDO PENDENTE */}
      {(activeSubTab === 'fiado' || activeSubTab === 'saldo_pendente') && (
        <FinanceFiadoTab
          key={empresaId || 'none'}
          refreshTrigger={refreshTrigger}
          currentUser={currentUser}
          canOperate={canOperate}
          canOpenResellers={canOpenResellers}
          onOpenResellers={onOpenResellers}
          onDataChanged={() => {
            void loadData();
            onDataChanged();
          }}
        />
      )}

      {/* TAB 5: CREDIÁRIO PRÓPRIO */}
      {activeSubTab === 'crediario' && (
        <CrediarioTab
          key={empresaId || 'none'}
          refreshTrigger={refreshTrigger}
          onDataChanged={() => {
            void loadData();
            onDataChanged();
          }}
        />
      )}

      {/* TAB 6 & 7: VENDEDORES & COMISSÕES (ADMIN ONLY) */}
      {isAdmin && (activeSubTab === 'vendedores' || activeSubTab === 'comissoes') && (
        <FinanceCommissionsTab
          key={empresaId || 'none'}
          refreshTrigger={refreshTrigger}
          currentUser={currentUser}
          initialSellerId={focusSubTabSignal?.sellerId || null}
          onCommissionChanged={() => {
            loadData();
            onDataChanged();
          }}
        />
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

      {/* TELA CHEIA: DETALHES DO LANÇAMENTO + ESTORNO COMPENSATÓRIO */}
      <FullScreenDetailOverlay
        open={Boolean(selectedMov)}
        onClose={() => setSelectedMov(null)}
        backLabel="Voltar"
        title="Detalhes do Lançamento"
        subtitle="Registro oficial no livro-razão"
        headerTone={selectedMov?.eh_estorno ? 'gradient' : 'default'}
        maxWidthClass="max-w-2xl"
        icon={<Eye className="w-4 h-4" />}
      >
        {selectedMov && (
          <div className="space-y-4">
            <SupabaseErrorAlert
              error={detailError}
              onDismiss={() => setDetailError(null)}
            />

            <div className="p-4 sm:p-5 rounded-2xl bg-surface border border-border shadow-sm space-y-3 text-sm">
              <div className="flex items-center justify-between gap-3 pb-3 border-b border-border">
                <span className="text-xs font-semibold uppercase tracking-wide text-muted">
                  Valor do Lançamento
                </span>
                <strong
                  className={`font-mono-num text-2xl font-extrabold ${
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

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                <div className="p-3 rounded-xl bg-surface-2 border border-border/80">
                  <span className="text-muted block">Conta Financeira</span>
                  <strong className="text-ink text-sm block mt-0.5">
                    {selectedMov.conta_financeira === 'mercadorias'
                      ? 'Mercadorias'
                      : selectedMov.conta_financeira === 'entregas'
                        ? 'Entregas'
                        : 'Aguardando classificação'}
                  </strong>
                </div>
                <div className="p-3 rounded-xl bg-surface-2 border border-border/80">
                  <span className="text-muted block">Data</span>
                  <strong className="text-ink text-sm tabular-nums block mt-0.5">
                    {formatShortDate(selectedMov.data_movimentacao)}
                  </strong>
                </div>
                <div className="p-3 rounded-xl bg-surface-2 border border-border/80">
                  <span className="text-muted block">Categoria / Tipo</span>
                  <strong className="text-ink text-sm block mt-0.5">
                    {selectedMov.categoria || '—'} ({selectedMov.tipo})
                  </strong>
                </div>
                {selectedMov.usuario_nome && (
                  <div className="p-3 rounded-xl bg-surface-2 border border-border/80">
                    <span className="text-muted block">Responsável</span>
                    <strong className="text-ink text-sm block mt-0.5">
                      {selectedMov.usuario_nome}
                    </strong>
                  </div>
                )}
                {selectedMov.pedido_id && (
                  <div className="sm:col-span-2 p-3 rounded-xl bg-surface-2 border border-border/80">
                    <span className="text-muted block">Pedido vinculado</span>
                    <strong className="text-ink text-sm font-mono-num block mt-0.5">
                      #{selectedMov.pedido_id.slice(0, 8)}{' '}
                      {selectedMov.pedido_cliente_nome
                        ? `· ${selectedMov.pedido_cliente_nome}`
                        : ''}
                    </strong>
                  </div>
                )}
              </div>

              <div className="pt-2 border-t border-border space-y-1">
                <span className="text-xs font-semibold text-muted block">Descrição</span>
                <p className="text-sm text-ink font-medium">{selectedMov.descricao}</p>
                {selectedMov.motivo_estorno && (
                  <p className="text-xs text-primary mt-1 font-semibold bg-primary-soft/70 border border-primary/20 rounded-xl p-2.5">
                    Motivo do estorno: {selectedMov.motivo_estorno}
                  </p>
                )}
              </div>
            </div>

            {selectedMov.eh_estorno && (
              <p className="text-xs text-primary bg-primary-soft border border-primary/20 rounded-xl p-3">
                Este registro já é um estorno compensatório.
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
                  className="w-full h-11 rounded-xl border border-rose-200 dark:border-rose-800/60 bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300 text-xs sm:text-sm font-bold inline-flex items-center justify-center gap-2 hover:bg-rose-100 cursor-pointer transition-colors"
                >
                  <RotateCcw className="w-4 h-4" />
                  Estornar Lançamento (Sem Apagar Histórico)
                </button>
              ) : (
                <form
                  onSubmit={handleConfirmEstorno}
                  className="p-4 rounded-2xl bg-surface border border-rose-200 dark:border-rose-900/60 space-y-3"
                >
                  <div className="space-y-1">
                    <label className="block text-xs font-semibold text-muted">
                      Motivo obrigatório do estorno *
                    </label>
                    <input
                      required
                      type="text"
                      placeholder="Ex: Lançado na conta errada..."
                      value={estornoMotivo}
                      onChange={(e) => setEstornoMotivo(e.target.value)}
                      className="w-full h-10 px-3 bg-surface-2/60 border border-border rounded-xl text-base sm:text-sm text-ink outline-none focus:border-primary"
                    />
                  </div>
                  <div className="flex gap-2">
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      onClick={() => setShowEstornoForm(false)}
                      className="flex-1 h-10"
                    >
                      Voltar
                    </Button>
                    <Button
                      type="submit"
                      variant="danger"
                      size="sm"
                      loading={reversing}
                      className="flex-[2] h-10"
                    >
                      {reversing ? 'Estornando...' : 'Confirmar Estorno'}
                    </Button>
                  </div>
                </form>
              ))}
          </div>
        )}
      </FullScreenDetailOverlay>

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

            {fiadoOrders.length > 0 && (
              <div className="space-y-1">
                <label className="block text-[11px] font-semibold text-muted">
                  Vincular ao Pedido (opcional)
                </label>
                <select
                  value={fiadoPedidoId}
                  onChange={(e) => {
                    const pid = e.target.value;
                    setFiadoPedidoId(pid);
                    if (pid) {
                      const ord = fiadoOrders.find((o) => o.id === pid);
                      if (ord && Number(ord.valor_total) > 0) {
                        setFiadoValor(String(Number(ord.valor_total).toFixed(2)));
                      }
                    } else if (Number(fiadoTarget.saldo_aberto) > 0) {
                      setFiadoValor(String(Number(fiadoTarget.saldo_aberto).toFixed(2)));
                    }
                  }}
                  className="w-full h-9 px-2.5 bg-surface-2/60 border border-border rounded-lg text-base sm:text-xs text-ink outline-none focus:border-primary"
                >
                  <option value="">Baixa automática (mais antigo primeiro)</option>
                  {fiadoOrders.map((ord) => (
                    <option key={ord.id} value={ord.id}>
                      #{ord.id.slice(0, 8)} · {formatShortDate(ord.data_entrega || ord.created_at)} ·{' '}
                      {formatBRL(ord.valor_total)}
                      {ord.status_pagamento === 'parcial' ? ' (Parcial)' : ''}
                    </option>
                  ))}
                </select>
              </div>
            )}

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
