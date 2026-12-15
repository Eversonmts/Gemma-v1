import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowDownRight,
  ArrowUpRight,
  Boxes,
  CheckCircle2,
  Eye,
  Filter,
  Package,
  Plus,
  RotateCcw,
  Search,
  Truck,
  Wallet,
  X,
} from 'lucide-react';
import toast from 'react-hot-toast';
import { supabase } from '../lib/supabase';
import { formatBRL, formatShortDate, getPeriodRange, todayISO } from '../lib/format';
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

interface FinanceViewProps {
  refreshTrigger: number;
  currentUser?: UsuarioEquipe | null;
  onOpenNewOrder: () => void;
  onDataChanged: () => void;
  onOpenResellers: () => void;
}

type FinanceSubTab = 'extrato' | 'fiado' | 'entregas' | 'classificacao';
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

  const loadData = useCallback(async () => {
    if (!canViewFinance) {
      setLoading(false);
      return;
    }

    setLoading(true);
    try {
      const [podeOpRes, saldosRes, estoqueRes, extratoRes, fiadoRes, entregasRes, pedRes] =
        await Promise.all([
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
  }, [canViewFinance, currentUser]);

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

  if (!canViewFinance) {
    return (
      <div className="bg-white rounded-2xl border border-border px-6 py-12 text-center">
        <p className="text-sm font-semibold text-ink">Acesso restrito ao Administrador</p>
        <p className="text-xs text-muted mt-1">
          Os dados financeiros de mercadorias, entregas e estornos são confidenciais.
        </p>
      </div>
    );
  }

  const entregasDeficit = saldos.saldo_entregas < 0;

  return (
    <div className="w-full max-w-full space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="min-w-0">
          <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-ink">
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
                <button
                  type="button"
                  onClick={() => openMovementModal('saida', 'entregas')}
                  className="min-h-[44px] px-4 py-2 rounded-xl bg-ink text-white text-xs sm:text-sm font-semibold inline-flex items-center gap-1.5 hover:opacity-90 transition-opacity cursor-pointer whitespace-nowrap"
                >
                  <Plus className="w-4 h-4" />
                  Lançar Despesa
                </button>
                <button
                  type="button"
                  onClick={() => openMovementModal('entrada', 'mercadorias')}
                  className="min-h-[44px] px-4 py-2 rounded-xl bg-white border border-border text-ink text-xs sm:text-sm font-semibold inline-flex items-center gap-1.5 hover:bg-slate-50 transition-colors cursor-pointer whitespace-nowrap"
                >
                  <Plus className="w-4 h-4 text-primary" />
                  Entrada Avulsa
                </button>
              </>
            )}
            {canCreateOrder && (
              <button
                type="button"
                onClick={onOpenNewOrder}
                className="hidden sm:inline-flex min-h-[44px] px-4 py-2 rounded-xl bg-primary text-white text-sm font-semibold items-center gap-1.5 hover:bg-primary-hover transition-colors cursor-pointer whitespace-nowrap"
              >
                <Plus className="w-4 h-4" />
                Novo Pedido
              </button>
            )}
          </div>
        )}
      </div>

      <SupabaseErrorAlert
        error={supabaseError}
        onDismiss={() => setSupabaseError(null)}
      />

      {/* Pending classification banner */}
      {saldos.qtd_pendente_classificacao > 0 && (
        <div className="p-4 rounded-2xl bg-amber-50 border border-amber-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="w-5 h-5 text-amber-700 shrink-0 mt-0.5" />
            <div>
              <p className="text-sm font-bold text-amber-950">
                {saldos.qtd_pendente_classificacao}{' '}
                {saldos.qtd_pendente_classificacao === 1
                  ? 'lançamento antigo aguardando classificação'
                  : 'lançamentos antigos aguardando classificação'}
              </p>
              <p className="text-xs text-amber-800">
                Lançamentos legados sem conta definida não foram atribuídos automaticamente
                a Mercadorias nem a Entregas. Revise e classifique manualmente.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setActiveSubTab('classificacao')}
            className="min-h-[40px] px-4 rounded-xl bg-amber-900 text-white text-xs font-semibold hover:bg-amber-950 cursor-pointer whitespace-nowrap shrink-0 self-start sm:self-center"
          >
            Revisar ({saldos.qtd_pendente_classificacao})
          </button>
        </div>
      )}

      {/* 5 Cards claros e objetivos do Financeiro */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5 gap-4">
        {/* 1. Mercadoria em Estoque (Preço Final) */}
        <div className="bg-white p-5 rounded-2xl border border-border flex flex-col justify-between">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-muted">
              Mercadoria em Estoque (Preço Final)
            </span>
            <Boxes className="w-4 h-4 text-primary shrink-0" />
          </div>
          <p className="font-mono-num text-2xl font-bold text-ink mt-2">
            {loading ? '—' : formatBRL(valorEstoque.valor_total_venda)}
          </p>
          <p className="text-xs text-muted mt-1.5 tabular-nums">
            Valor potencial de venda ({valorEstoque.total_unidades_estoque} un. em estoque)
          </p>
        </div>

        {/* 2. Conta Mercadorias (Caixa Produtos) */}
        <div className="bg-white p-5 rounded-2xl border border-border flex flex-col justify-between">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-muted">
              Conta Mercadorias (Caixa Produtos)
            </span>
            <Package className="w-4 h-4 text-primary shrink-0" />
          </div>
          <p
            className={`font-mono-num text-2xl font-bold mt-2 ${
              saldos.saldo_mercadorias >= 0 ? 'text-primary' : 'text-red-600'
            }`}
          >
            {loading ? '—' : formatBRL(saldos.saldo_mercadorias)}
          </p>
          <p className="text-xs text-muted mt-1.5">
            Entradas de vendas pagas − Despesas de mercadorias
          </p>
        </div>

        {/* 3. Conta Entregas (Caixa Frete/Motoboy) */}
        <div
          className={`p-5 rounded-2xl border flex flex-col justify-between ${
            entregasDeficit ? 'bg-red-50/70 border-red-200' : 'bg-white border-border'
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-muted">
              Conta Entregas (Caixa Frete/Motoboy)
            </span>
            {entregasDeficit ? (
              <span className="px-2 py-0.5 rounded bg-red-600 text-white text-[10px] font-bold uppercase shrink-0">
                Déficit
              </span>
            ) : (
              <Truck className="w-4 h-4 text-emerald-600 shrink-0" />
            )}
          </div>
          <p
            className={`font-mono-num text-2xl font-bold mt-2 ${
              entregasDeficit ? 'text-red-600' : 'text-ink'
            }`}
          >
            {loading ? '—' : formatBRL(saldos.saldo_entregas)}
          </p>
          <p
            className={`text-xs mt-1.5 ${
              entregasDeficit ? 'text-red-700 font-medium' : 'text-muted'
            }`}
          >
            Taxas de entrega recebidas − Custos com motoboy/entregas
          </p>
        </div>

        {/* 4. Resultado Total de Caixa */}
        <div className="bg-white p-5 rounded-2xl border border-border flex flex-col justify-between">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-muted">
              Resultado Total de Caixa
            </span>
            <ArrowUpRight className="w-4 h-4 text-ink shrink-0" />
          </div>
          <p
            className={`font-mono-num text-2xl font-bold mt-2 ${
              saldos.saldo_mercadorias + saldos.saldo_entregas >= 0
                ? 'text-ink'
                : 'text-red-600'
            }`}
          >
            {loading
              ? '—'
              : formatBRL(saldos.saldo_mercadorias + saldos.saldo_entregas)}
          </p>
          <p className="text-xs text-muted mt-1.5">
            Dinheiro líquido disponível somando as duas contas
          </p>
        </div>

        {/* 5. Total a Receber (Fiado) */}
        <button
          type="button"
          onClick={() => setActiveSubTab('fiado')}
          className="text-left bg-amber-50/85 border border-amber-200 rounded-2xl p-5 hover:bg-amber-50 transition-colors cursor-pointer flex flex-col justify-between"
        >
          <div className="flex items-center justify-between gap-2 w-full">
            <span className="text-xs font-bold text-amber-900">
              Total a Receber (Fiado)
            </span>
            <Wallet className="w-4 h-4 text-amber-800 shrink-0" />
          </div>
          <p className="font-mono-num text-2xl font-bold text-amber-950 mt-2">
            {loading ? '—' : formatBRL(saldos.total_a_receber)}
          </p>
          <p className="text-xs text-amber-800 mt-1.5">
            Saldo em aberto na carteira de clientes/revenda
          </p>
        </button>
      </div>

      {/* Sub-navigation tabs */}
      <div className="w-full max-w-full flex items-center gap-2 overflow-x-auto pb-1">
        {(
          [
            { id: 'extrato', label: 'Extrato Financeiro', count: extrato.length },
            { id: 'fiado', label: 'Contas a Receber / Fiado', count: openFiadoList.length },
            {
              id: 'entregas',
              label: 'Resultado por Entrega',
              count: resultadosEntrega.length,
            },
            {
              id: 'classificacao',
              label: 'Aguardando Classificação',
              count: pendingClassificationRows.length,
            },
          ] as const
        ).map((tab) => {
          const active = activeSubTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveSubTab(tab.id)}
              className={`min-h-[42px] px-4 py-2 rounded-xl text-xs font-semibold border transition-colors whitespace-nowrap shrink-0 cursor-pointer flex items-center gap-2 ${
                active
                  ? 'bg-ink text-white border-ink'
                  : 'bg-white text-muted border-border hover:text-ink'
              }`}
            >
              <span>{tab.label}</span>
              <span
                className={`px-1.5 py-0.5 rounded-md text-[11px] tabular-nums ${
                  active ? 'bg-white/20 text-white' : 'bg-slate-100 text-ink'
                }`}
              >
                {tab.count}
              </span>
            </button>
          );
        })}
      </div>

      {/* TAB 1: EXTRATO FINANCEIRO */}
      {activeSubTab === 'extrato' && (
        <div className="w-full max-w-full space-y-4">
          <div className="w-full max-w-full bg-white rounded-2xl border border-border p-4 space-y-3">
            <div className="flex flex-wrap items-center gap-2 min-w-0">
              <Filter className="w-4 h-4 text-primary shrink-0" />
              <div className="inline-flex p-1 bg-slate-100 rounded-xl border border-border overflow-x-auto max-w-full">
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
                    className={`min-h-[34px] px-3 rounded-lg text-xs font-semibold whitespace-nowrap cursor-pointer ${
                      accountFilter === item.id
                        ? 'bg-white text-ink shadow-xs'
                        : 'text-muted hover:text-ink'
                    }`}
                  >
                    {item.label}
                  </button>
                ))}
              </div>

              <div className="inline-flex p-1 bg-slate-100 rounded-xl border border-border overflow-x-auto max-w-full">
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
                    className={`min-h-[34px] px-3 rounded-lg text-xs font-semibold whitespace-nowrap cursor-pointer ${
                      typeFilter === item.id
                        ? 'bg-ink text-white shadow-xs'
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
                className="w-full sm:w-auto max-w-full min-w-0 min-h-[40px] px-3 rounded-xl border border-border bg-slate-50 text-xs font-semibold text-ink outline-none focus:border-primary"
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
                className="w-full sm:w-auto max-w-full min-w-0 min-h-[40px] px-3 rounded-xl border border-border bg-slate-50 text-xs font-semibold text-ink outline-none focus:border-primary"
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
                    className="w-full min-w-0 max-w-full min-h-[40px] px-3 bg-slate-50 border border-border rounded-xl text-xs text-ink outline-none focus:border-primary"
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
                    className="w-full min-w-0 max-w-full min-h-[40px] px-3 bg-slate-50 border border-border rounded-xl text-xs text-ink outline-none focus:border-primary"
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
                className="w-full min-h-[42px] pl-10 pr-4 py-2 bg-slate-50 border border-border rounded-xl text-sm text-ink outline-none focus:border-primary"
              />
            </div>
          </div>

          <section className="w-full max-w-full bg-white rounded-2xl border border-border overflow-hidden">
            <div className="px-4 sm:px-5 py-4 border-b border-border flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="font-display text-base font-bold text-ink">
                  Extrato Oficial (financeiro_extrato)
                </h2>
                <p className="text-xs text-muted">
                  Livro-razão imutável. Correções utilizam estorno compensatório com motivo.
                </p>
              </div>
              <span className="text-xs text-muted tabular-nums">
                {filteredExtrato.length}{' '}
                {filteredExtrato.length === 1 ? 'lançamento' : 'lançamentos'}
              </span>
            </div>

            {loading ? (
              <div className="p-5 space-y-3">
                {[1, 2, 3, 4].map((i) => (
                  <div key={i} className="h-14 rounded-xl bg-slate-100 animate-pulse" />
                ))}
              </div>
            ) : filteredExtrato.length === 0 ? (
              <div className="px-5 py-12 text-center">
                <p className="text-sm font-medium text-ink">
                  Nenhum lançamento encontrado neste filtro
                </p>
              </div>
            ) : (
              <ul className="divide-y divide-border">
                {filteredExtrato.map((mov) => {
                  const accountBadge =
                    mov.conta_financeira === 'mercadorias'
                      ? 'bg-teal-50 text-teal-800 border-teal-200'
                      : mov.conta_financeira === 'entregas'
                      ? 'bg-blue-50 text-blue-800 border-blue-200'
                      : 'bg-amber-50 text-amber-800 border-amber-200';
                  const accountLabel =
                    mov.conta_financeira === 'mercadorias'
                      ? 'Mercadorias'
                      : mov.conta_financeira === 'entregas'
                      ? 'Entregas'
                      : 'Aguardando classif.';

                  return (
                    <li
                      key={mov.id}
                      className="px-4 sm:px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 sm:gap-3 hover:bg-slate-50/70 transition-colors"
                    >
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span
                            className={`px-2 py-0.5 rounded-md text-[10px] font-bold border ${accountBadge}`}
                          >
                            {accountLabel}
                          </span>
                          {mov.eh_estorno && (
                            <span className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-purple-50 text-purple-800 border border-purple-200">
                              ESTORNO
                            </span>
                          )}
                          {mov.ja_estornado && (
                            <span className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-slate-100 text-slate-600 border border-border">
                              ESTORNADO
                            </span>
                          )}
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
                              <span className="text-purple-800">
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

                      <div className="flex items-center gap-2.5 shrink-0">
                        <span
                          className={`font-mono-num text-sm font-bold ${
                            mov.tipo === 'entrada'
                              ? 'text-emerald-700'
                              : mov.tipo === 'estorno'
                              ? 'text-purple-700'
                              : 'text-red-600'
                          }`}
                        >
                          {mov.tipo === 'entrada' ? '+' : '-'}{' '}
                          {formatBRL(mov.valor)}
                        </span>

                        <button
                          type="button"
                          onClick={() => {
                            setSelectedMov(mov);
                            setShowEstornoForm(false);
                            setEstornoMotivo('');
                            setDetailError(null);
                          }}
                          className="min-h-[38px] px-2.5 rounded-xl border border-border bg-white text-xs font-semibold text-ink hover:bg-slate-100 inline-flex items-center gap-1 cursor-pointer"
                        >
                          <Eye className="w-3.5 h-3.5 text-muted" />
                          <span className="hidden sm:inline">Detalhes</span>
                        </button>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        </div>
      )}

      {/* TAB 2: CONTAS A RECEBER / FIADO */}
      {activeSubTab === 'fiado' && (
        <section className="w-full max-w-full bg-white rounded-2xl border border-border overflow-hidden">
          <div className="px-4 sm:px-5 py-4 border-b border-border flex flex-col sm:flex-row sm:items-center justify-between gap-2">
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
              <button
                type="button"
                onClick={onOpenResellers}
                className="min-h-[38px] px-3.5 rounded-xl border border-border bg-white text-xs font-semibold text-ink hover:bg-slate-50 cursor-pointer self-start sm:self-auto"
              >
                Abrir Carteiras em Clientes →
              </button>
            )}
          </div>

          {saldosFiado.length === 0 ? (
            <div className="px-5 py-12 text-center">
              <p className="text-sm font-medium text-ink">
                Nenhum revendedor com saldo devedor registrado
              </p>
            </div>
          ) : (
            <ul className="divide-y divide-border">
              {saldosFiado.map((row) => {
                const hasDebt = Number(row.saldo_aberto) > 0;
                return (
                  <li
                    key={row.cliente_id}
                    className="px-5 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                  >
                    <div className="min-w-0 space-y-1.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="text-sm font-bold text-ink truncate">
                          {row.cliente_nome}
                        </p>
                        <span className="px-2 py-0.5 rounded-md bg-slate-100 text-[11px] font-semibold text-muted tabular-nums">
                          Mercadorias: {formatBRL(row.mercadorias_aberto)}
                        </span>
                        {row.entregas_aberto > 0 && (
                          <span className="px-2 py-0.5 rounded-md bg-slate-100 text-[11px] font-semibold text-muted tabular-nums">
                            Entregas: {formatBRL(row.entregas_aberto)}
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-muted tabular-nums">
                        Total fiado: {formatBRL(row.valor_original)} · Abatido:{' '}
                        {formatBRL(row.valor_pago)}
                      </p>
                    </div>

                    <div className="flex items-center justify-between sm:justify-end gap-3 shrink-0">
                      <div className="text-left sm:text-right">
                        <span className="text-[11px] text-muted block">Restante</span>
                        <strong
                          className={`font-mono-num text-base font-bold ${
                            hasDebt ? 'text-red-600' : 'text-emerald-700'
                          }`}
                        >
                          {formatBRL(row.saldo_aberto)}
                        </strong>
                      </div>

                      {hasDebt && canOperate && (
                        <button
                          type="button"
                          onClick={() => openReceiveFiadoModal(row)}
                          className="min-h-[42px] px-3.5 rounded-xl bg-primary text-white text-xs font-semibold inline-flex items-center gap-1.5 hover:bg-primary-hover cursor-pointer whitespace-nowrap"
                        >
                          <CheckCircle2 className="w-4 h-4" />
                          Receber Pagamento
                        </button>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      )}

      {/* TAB 3: RESULTADO POR ENTREGA */}
      {activeSubTab === 'entregas' && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="bg-white p-4 rounded-2xl border border-border">
              <span className="text-xs text-muted">Taxas Cobradas (Ativos)</span>
              <p className="font-mono-num text-xl font-bold text-ink mt-1">
                {formatBRL(deliveryTotals.taxas)}
              </p>
            </div>
            <div className="bg-white p-4 rounded-2xl border border-border">
              <span className="text-xs text-muted">Custos Reais de Entrega</span>
              <p className="font-mono-num text-xl font-bold text-red-600 mt-1">
                {formatBRL(deliveryTotals.custos)}
              </p>
            </div>
            <div className="bg-white p-4 rounded-2xl border border-border">
              <span className="text-xs text-muted">Resultado Líquido Entregas</span>
              <p
                className={`font-mono-num text-xl font-bold mt-1 ${
                  deliveryTotals.resultado >= 0 ? 'text-emerald-700' : 'text-red-600'
                }`}
              >
                {formatBRL(deliveryTotals.resultado)}
              </p>
            </div>
          </div>

          <section className="w-full max-w-full bg-white rounded-2xl border border-border overflow-hidden">
            <div className="px-4 sm:px-5 py-4 border-b border-border flex flex-wrap items-center justify-between gap-2">
              <div className="min-w-0">
                <h2 className="font-display text-base font-bold text-ink">
                  Resultado por Entrega
                </h2>
                <p className="text-xs text-muted">
                  Comparativo entre taxa cobrada do cliente e custo efetivo vinculado ao
                  pedido.
                </p>
              </div>
              <span className="text-xs text-muted tabular-nums shrink-0">
                {resultadosEntrega.length} pedidos
              </span>
            </div>

            {resultadosEntrega.length === 0 ? (
              <div className="px-5 py-12 text-center">
                <p className="text-sm text-muted">Nenhum pedido encontrado.</p>
              </div>
            ) : (
              <ul className="divide-y divide-border">
                {resultadosEntrega.map((row) => (
                  <li
                    key={row.pedido_id}
                    className="px-4 sm:px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                  >
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="text-sm font-bold text-ink truncate">
                          {row.cliente_nome}
                        </p>
                        <span className="text-[11px] font-mono-num text-muted">
                          #{row.pedido_id.slice(0, 8)}
                        </span>
                        <span className="px-2 py-0.5 rounded bg-slate-100 text-[10px] font-semibold uppercase text-muted">
                          {row.status}
                        </span>
                      </div>
                      <p className="text-xs text-muted tabular-nums">
                        {formatShortDate(row.data_entrega)} · Produtos:{' '}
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
                        <strong className="font-mono-num text-xs text-red-600">
                          {formatBRL(row.custo_real_entrega)}
                        </strong>
                      </div>
                      <div>
                        <span className="text-[10px] text-muted block">Resultado</span>
                        <strong
                          className={`font-mono-num text-xs ${
                            row.resultado_entrega >= 0
                              ? 'text-emerald-700'
                              : 'text-red-600'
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
          </section>
        </div>
      )}

      {/* TAB 4: AGUARDANDO CLASSIFICAÇÃO */}
      {activeSubTab === 'classificacao' && (
        <section className="w-full max-w-full bg-white rounded-2xl border border-border overflow-hidden">
          <div className="px-4 sm:px-5 py-4 border-b border-border">
            <h2 className="font-display text-base font-bold text-ink">
              Lançamentos Aguardando Classificação (conta_financeira NULL)
            </h2>
            <p className="text-xs text-muted mt-0.5">
              Nenhum lançamento antigo indefinido foi jogado em Mercadorias automaticamente.
              Somente o Administrador confirma a conta de destino.
            </p>
          </div>

          {pendingClassificationRows.length === 0 ? (
            <div className="px-5 py-12 text-center">
              <CheckCircle2 className="w-8 h-8 text-emerald-600 mx-auto mb-2" />
              <p className="text-sm font-semibold text-ink">
                Tudo classificado! Nenhum lançamento pendente.
              </p>
            </div>
          ) : (
            <ul className="divide-y divide-border">
              {pendingClassificationRows.map((mov) => {
                const suggested = suggestAccountForMovement(mov);
                return (
                  <li
                    key={mov.id}
                    className="px-5 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                  >
                    <div className="min-w-0 space-y-1">
                      <div className="flex items-center gap-2">
                        <p className="text-sm font-bold text-ink truncate">
                          {mov.descricao}
                        </p>
                        {suggested && (
                          <span className="px-2 py-0.5 rounded bg-slate-100 text-[10px] font-semibold text-muted">
                            Sugestão:{' '}
                            {suggested === 'entregas' ? 'Entregas' : 'Mercadorias'}
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-muted tabular-nums">
                        {mov.tipo === 'entrada' ? 'Entrada' : 'Despesa'} ·{' '}
                        {mov.categoria || 'Sem categoria'} ·{' '}
                        {formatShortDate(mov.data_movimentacao)} ·{' '}
                        <strong
                          className={`font-mono-num ${
                            mov.tipo === 'entrada' ? 'text-emerald-700' : 'text-red-600'
                          }`}
                        >
                          {formatBRL(mov.valor)}
                        </strong>
                      </p>
                    </div>

                    {isAdmin && (
                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          disabled={classifyingId === mov.id}
                          onClick={() => handleClassifyPending(mov.id, 'mercadorias')}
                          className="min-h-[40px] px-3 rounded-xl border border-teal-300 bg-teal-50 text-teal-900 text-xs font-semibold hover:bg-teal-100 cursor-pointer disabled:opacity-50"
                        >
                          Mercadorias
                        </button>
                        <button
                          type="button"
                          disabled={classifyingId === mov.id}
                          onClick={() => handleClassifyPending(mov.id, 'entregas')}
                          className="min-h-[40px] px-3 rounded-xl border border-blue-300 bg-blue-50 text-blue-900 text-xs font-semibold hover:bg-blue-100 cursor-pointer disabled:opacity-50"
                        >
                          Entregas
                        </button>
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      )}

      {/* MODAL: NOVO LANÇAMENTO (DESPESA / ENTRADA VIA RPC) */}
      {isModalOpen && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/45 backdrop-blur-xs p-0 sm:p-4">
          <div className="w-full max-w-full sm:max-w-md bg-white rounded-t-3xl sm:rounded-2xl border border-border shadow-2xl overflow-hidden max-h-[92vh] flex flex-col">
            <div className="sm:hidden w-10 h-1.5 bg-slate-300 rounded-full mx-auto mt-3 shrink-0" />
            <div className="px-4 sm:px-6 py-4 border-b border-border flex items-center justify-between gap-2 shrink-0">
              <h3 className="font-display text-lg font-bold text-ink truncate">
                {movTipo === 'saida' ? 'Lançar Despesa' : 'Lançar Entrada Avulsa'}
              </h3>
              <button
                type="button"
                onClick={() => setIsModalOpen(false)}
                className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-muted hover:bg-slate-100 cursor-pointer shrink-0"
                aria-label="Fechar"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSaveMovement} className="p-4 sm:p-6 space-y-4 overflow-y-auto overflow-x-hidden min-w-0">
              <SupabaseErrorAlert
                error={modalError}
                onDismiss={() => setModalError(null)}
              />

              {/* Tipo */}
              <div className="grid grid-cols-2 gap-2 p-1 bg-slate-100 rounded-xl">
                <button
                  type="button"
                  onClick={() => {
                    setMovTipo('saida');
                    setMovCategoria(EXPENSE_CATEGORIES[0]);
                  }}
                  className={`min-h-[40px] rounded-lg text-xs font-semibold cursor-pointer ${
                    movTipo === 'saida' ? 'bg-white text-ink shadow-xs' : 'text-muted'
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
                  className={`min-h-[40px] rounded-lg text-xs font-semibold cursor-pointer ${
                    movTipo === 'entrada' ? 'bg-white text-ink shadow-xs' : 'text-muted'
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
                    className={`min-h-[44px] px-3 rounded-xl border text-xs font-semibold cursor-pointer flex items-center justify-center gap-1.5 ${
                      movConta === 'mercadorias'
                        ? 'bg-teal-50 border-primary text-primary'
                        : 'bg-white border-border text-muted hover:text-ink'
                    }`}
                  >
                    <Package className="w-4 h-4" />
                    Mercadorias
                  </button>
                  <button
                    type="button"
                    onClick={() => setMovConta('entregas')}
                    className={`min-h-[44px] px-3 rounded-xl border text-xs font-semibold cursor-pointer flex items-center justify-center gap-1.5 ${
                      movConta === 'entregas'
                        ? 'bg-blue-50 border-blue-600 text-blue-800'
                        : 'bg-white border-border text-muted hover:text-ink'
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
                    if (
                      ['Combustível', 'Manutenção', 'Uber', 'Frete'].includes(cat)
                    ) {
                      setMovConta('entregas');
                    } else if (['Embalagem', 'Insumos'].includes(cat)) {
                      setMovConta('mercadorias');
                    }
                  }}
                  className="w-full min-h-[44px] px-3.5 py-2.5 bg-slate-50 border border-border rounded-xl text-sm text-ink outline-none focus:border-primary"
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

              {/* Vincular a Pedido (opcional em despesas de entregas) */}
              {movTipo === 'saida' && movConta === 'entregas' && (
                <div className="space-y-1.5">
                  <label className="block text-xs font-semibold text-muted">
                    Vincular ao Pedido (opcional — Uber/Motoboy)
                  </label>
                  <select
                    value={movPedidoId}
                    onChange={(e) => setMovPedidoId(e.target.value)}
                    className="w-full min-h-[44px] px-3.5 py-2.5 bg-slate-50 border border-border rounded-xl text-xs text-ink outline-none focus:border-primary"
                  >
                    <option value="">Sem vínculo específico (despesa geral de entregas)</option>
                    {linkableOrders.map((p) => (
                      <option key={p.id} value={p.id}>
                        #{p.id.slice(0, 8)} · {p.cliente_nome} (
                        {formatShortDate(p.data_entrega)})
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div className="space-y-1.5">
                <label className="block text-xs font-semibold text-muted">
                  Descrição *
                </label>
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
                  className="w-full min-h-[44px] px-3.5 py-2.5 bg-slate-50 border border-border rounded-xl text-sm text-ink outline-none focus:border-primary"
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
                    className="w-full min-w-0 min-h-[44px] px-3.5 py-2.5 bg-slate-50 border border-border rounded-xl text-sm font-mono-num text-ink outline-none focus:border-primary"
                  />
                </div>
                <div className="space-y-1.5 min-w-0">
                  <label className="block text-xs font-semibold text-muted">Data</label>
                  <input
                    type="date"
                    value={movData}
                    onChange={(e) => setMovData(e.target.value)}
                    className="w-full min-w-0 max-w-full min-h-[44px] px-3.5 py-2.5 bg-slate-50 border border-border rounded-xl text-sm text-ink outline-none focus:border-primary"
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
                    className="w-full min-h-[44px] px-3.5 py-2.5 bg-slate-50 border border-border rounded-xl text-sm text-ink outline-none focus:border-primary"
                  />
                </div>
              )}

              <div className="flex gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setIsModalOpen(false)}
                  className="flex-1 min-h-[44px] rounded-xl border border-border text-sm font-semibold text-muted hover:bg-slate-50 cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="flex-[2] min-h-[44px] rounded-xl bg-primary text-white text-sm font-semibold hover:bg-primary-hover disabled:opacity-50 cursor-pointer"
                >
                  {saving ? 'Salvando...' : 'Salvar Lançamento'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL: DETALHES DO LANÇAMENTO + ESTORNO COMPENSATÓRIO */}
      {selectedMov && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/45 backdrop-blur-xs p-0 sm:p-4">
          <div className="w-full max-w-full sm:max-w-md bg-white rounded-t-3xl sm:rounded-2xl border border-border shadow-2xl overflow-hidden max-h-[92vh] flex flex-col">
            <div className="sm:hidden w-10 h-1.5 bg-slate-300 rounded-full mx-auto mt-3 shrink-0" />
            <div className="px-4 sm:px-6 py-4 border-b border-border flex items-center justify-between gap-2 shrink-0">
              <h3 className="font-display text-lg font-bold text-ink truncate">
                Detalhes do Lançamento
              </h3>
              <button
                type="button"
                onClick={() => setSelectedMov(null)}
                className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-muted hover:bg-slate-100 cursor-pointer shrink-0"
                aria-label="Fechar"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-4 sm:p-6 space-y-4 overflow-y-auto overflow-x-hidden min-w-0">
              <SupabaseErrorAlert
                error={detailError}
                onDismiss={() => setDetailError(null)}
              />

              <div className="p-4 rounded-2xl bg-slate-50 border border-border space-y-2 text-xs">
                <div className="flex items-center justify-between">
                  <span className="text-muted">Valor</span>
                  <strong
                    className={`font-mono-num text-lg ${
                      selectedMov.tipo === 'entrada'
                        ? 'text-emerald-700'
                        : selectedMov.tipo === 'estorno'
                        ? 'text-purple-700'
                        : 'text-red-600'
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
                    <p className="text-purple-800 mt-1 font-medium">
                      Motivo do estorno: {selectedMov.motivo_estorno}
                    </p>
                  )}
                </div>
              </div>

              {selectedMov.eh_estorno && (
                <p className="text-xs text-purple-800 bg-purple-50 border border-purple-200 rounded-xl p-3">
                  Este registro já é um estorno compensatório e não pode ser estornado
                  novamente.
                </p>
              )}

              {selectedMov.ja_estornado && (
                <p className="text-xs text-amber-900 bg-amber-50 border border-amber-200 rounded-xl p-3">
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
                    className="w-full min-h-[44px] rounded-xl border border-red-200 bg-red-50 text-red-700 text-xs font-semibold inline-flex items-center justify-center gap-1.5 hover:bg-red-100 cursor-pointer"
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
                        className="w-full min-h-[44px] px-3.5 py-2 bg-slate-50 border border-border rounded-xl text-sm text-ink outline-none focus:border-primary"
                      />
                    </div>
                    <div className="flex gap-2">
                      <button
                        type="button"
                        onClick={() => setShowEstornoForm(false)}
                        className="flex-1 min-h-[42px] rounded-xl border border-border text-xs font-semibold text-muted cursor-pointer"
                      >
                        Voltar
                      </button>
                      <button
                        type="submit"
                        disabled={reversing}
                        className="flex-[2] min-h-[42px] rounded-xl bg-red-600 text-white text-xs font-semibold hover:bg-red-700 disabled:opacity-50 cursor-pointer"
                      >
                        {reversing ? 'Estornando...' : 'Confirmar Estorno'}
                      </button>
                    </div>
                  </form>
                ))}
            </div>
          </div>
        </div>
      )}

      {/* MODAL: RECEBER PAGAMENTO FIADO (VIA FINANCEIRO_RECEBER_FIADO) */}
      {fiadoTarget && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/45 backdrop-blur-xs p-0 sm:p-4">
          <div className="w-full max-w-full sm:max-w-md bg-white rounded-t-3xl sm:rounded-2xl border border-border shadow-2xl overflow-hidden max-h-[92vh] flex flex-col">
            <div className="sm:hidden w-10 h-1.5 bg-slate-300 rounded-full mx-auto mt-3 shrink-0" />
            <div className="px-4 sm:px-6 py-4 border-b border-border flex items-center justify-between gap-2 shrink-0">
              <div className="min-w-0">
                <h3 className="font-display text-lg font-bold text-ink truncate">
                  Receber Fiado (Baixa FIFO)
                </h3>
                <p className="text-xs text-muted truncate">{fiadoTarget.cliente_nome}</p>
              </div>
              <button
                type="button"
                onClick={() => setFiadoTarget(null)}
                className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-muted hover:bg-slate-100 cursor-pointer shrink-0"
                aria-label="Fechar"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleConfirmReceiveFiado} className="p-4 sm:p-6 space-y-4 overflow-y-auto overflow-x-hidden min-w-0">
              <SupabaseErrorAlert
                error={fiadoModalError}
                onDismiss={() => setFiadoModalError(null)}
              />

              <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-200 text-xs space-y-1">
                <p className="font-bold text-amber-950">
                  Saldo em aberto: {formatBRL(fiadoTarget.saldo_aberto)}
                </p>
                <p className="text-amber-800 tabular-nums">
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
                    className="w-full min-w-0 min-h-[44px] px-3.5 py-2.5 bg-slate-50 border border-border rounded-xl text-sm font-mono-num text-ink outline-none focus:border-primary"
                  />
                </div>
                <div className="space-y-1.5 min-w-0">
                  <label className="block text-xs font-semibold text-muted">Data</label>
                  <input
                    type="date"
                    value={fiadoData}
                    onChange={(e) => setFiadoData(e.target.value)}
                    className="w-full min-w-0 max-w-full min-h-[44px] px-3.5 py-2.5 bg-slate-50 border border-border rounded-xl text-sm text-ink outline-none focus:border-primary"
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
                  className="w-full min-h-[44px] px-3.5 py-2.5 bg-slate-50 border border-border rounded-xl text-sm text-ink outline-none focus:border-primary"
                />
              </div>

              <div className="flex gap-3 pt-1">
                <button
                  type="button"
                  onClick={() => setFiadoTarget(null)}
                  className="flex-1 min-h-[44px] rounded-xl border border-border text-sm font-semibold text-muted cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={receivingFiado}
                  className="flex-[2] min-h-[44px] rounded-xl bg-primary text-white text-sm font-semibold hover:bg-primary-hover disabled:opacity-50 cursor-pointer"
                >
                  {receivingFiado ? 'Registrando...' : 'Confirmar Recebimento'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
