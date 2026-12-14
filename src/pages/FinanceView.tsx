import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowDownRight,
  ArrowUpRight,
  Plus,
  Trash2,
  TrendingUp,
  Wallet,
  X,
} from 'lucide-react';
import toast from 'react-hot-toast';
import { supabase } from '../lib/supabase';
import { formatBRL, formatShortDate, getPeriodRange, todayISO } from '../lib/format';
import {
  Cliente,
  MovementType,
  MovimentacaoFinanceira,
  Pedido,
  PeriodFilter,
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

const EXPENSE_CATEGORIES = [
  'Combustível',
  'Embalagem',
  'Manutenção',
  'Insumos',
  'Taxa / Imposto',
  'Outros',
];
const INCOME_CATEGORIES = ['Venda Avulsa', 'Reembolso', 'Ajuste de Caixa', 'Outros'];

export const FinanceView: React.FC<FinanceViewProps> = ({
  refreshTrigger,
  currentUser = null,
  onOpenNewOrder,
  onDataChanged,
  onOpenResellers,
}) => {
  const isAdmin = currentUser?.perfil === 'admin';
  const canManageExpenses = isAdmin && Boolean(currentUser?.lancar_despesas);
  const canCreateOrder = isAdmin && Boolean(currentUser?.criar_pedidos);
  const canOpenResellers =
    isAdmin &&
    Boolean(currentUser?.gerenciar_fiado_revenda || currentUser?.ver_todos_clientes);
  const [period, setPeriod] = useState<PeriodFilter>('hoje');
  const [orders, setOrders] = useState<Pedido[]>([]);
  const [movements, setMovements] = useState<MovimentacaoFinanceira[]>([]);
  const [resellers, setResellers] = useState<
    Pick<Cliente, 'id' | 'tipo_cliente' | 'saldo_devedor'>[]
  >([]);
  const [loading, setLoading] = useState(true);
  const [supabaseError, setSupabaseError] = useState<SupabaseErrorState | null>(null);
  const [modalError, setModalError] = useState<SupabaseErrorState | null>(null);

  const [isModalOpen, setIsModalOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [movTipo, setMovTipo] = useState<MovementType>('saida');
  const [movCategoria, setMovCategoria] = useState('Combustível');
  const [movDescricao, setMovDescricao] = useState('');
  const [movValor, setMovValor] = useState('');
  const [movData, setMovData] = useState(todayISO());
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [ordersRes, movRes, resellersRes] = await Promise.all([
        supabase
          .from('pedidos')
          .select('*, pedido_itens(*)')
          .eq('status', 'entregue')
          .order('data_entrega', { ascending: false }),
        supabase
          .from('movimentacoes_financeiras')
          .select('*')
          .order('data_movimentacao', { ascending: false })
          .order('created_at', { ascending: false }),
        supabase
          .from('clientes')
          .select('id, tipo_cliente, saldo_devedor')
          .eq('tipo_cliente', 'revenda'),
      ]);

      if (ordersRes.error) {
        setSupabaseError(extractSupabaseError(ordersRes.error));
        return;
      }
      if (movRes.error) {
        setSupabaseError(extractSupabaseError(movRes.error));
        return;
      }
      if (resellersRes.error) {
        setSupabaseError(extractSupabaseError(resellersRes.error));
        return;
      }

      setSupabaseError(null);
      setOrders((ordersRes.data || []) as Pedido[]);
      setMovements((movRes.data || []) as MovimentacaoFinanceira[]);
      setResellers(
        (resellersRes.data || []) as Pick<
          Cliente,
          'id' | 'tipo_cliente' | 'saldo_devedor'
        >[]
      );
    } catch (err: any) {
      setSupabaseError(extractSupabaseError(err, 'Erro ao carregar dados financeiros.'));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadData();
  }, [loadData, refreshTrigger]);

  const range = useMemo(() => getPeriodRange(period), [period]);

  const metrics = useMemo(() => {
    const inRange = (dateStr?: string | null, fallbackCreated?: string) => {
      const d = (dateStr || fallbackCreated || '').slice(0, 10);
      if (!d) return false;
      return d >= range.start && d <= range.end;
    };

    const deliveredInPeriod = orders.filter((o) =>
      inRange(o.data_entrega, o.created_at)
    );
    const paidDeliveredInPeriod = deliveredInPeriod.filter(
      (o) => o.status_pagamento !== 'fiado' && o.forma_pagamento !== 'fiado'
    );
    const fiadoDeliveredTotal = deliveredInPeriod
      .filter((o) => o.status_pagamento === 'fiado' || o.forma_pagamento === 'fiado')
      .reduce((sum, o) => sum + (Number(o.valor_total) || 0), 0);
    const movsInPeriod = movements.filter((m) =>
      inRange(m.data_movimentacao, m.created_at)
    );

    const pedidosFaturamento = paidDeliveredInPeriod.reduce(
      (sum, o) => sum + (Number(o.valor_total) || 0),
      0
    );

    const entradasAvulsas = movsInPeriod
      .filter((m) => m.tipo === 'entrada')
      .reduce((sum, m) => sum + (Number(m.valor) || 0), 0);

    const faturamentoBruto = pedidosFaturamento + entradasAvulsas;

    const custoProdutos = deliveredInPeriod.reduce((sum, o) => {
      if (o.pedido_itens && o.pedido_itens.length > 0) {
        const itemsCost = o.pedido_itens.reduce(
          (acc, it) =>
            acc + (Number(it.preco_unitario_custo) || 0) * (Number(it.quantidade) || 0),
          0
        );
        return sum + itemsCost;
      }
      return (
        sum +
        Math.max(0, (Number(o.valor_produtos) || 0) - (Number(o.lucro_estimado) || 0))
      );
    }, 0);

    const despesasOperacionais = movsInPeriod
      .filter((m) => m.tipo === 'saida')
      .reduce((sum, m) => sum + (Number(m.valor) || 0), 0);

    const lucroLiquidoReal = faturamentoBruto - custoProdutos - despesasOperacionais;

    const totalReceberFiado = resellers.reduce(
      (sum, c) => sum + (Number(c.saldo_devedor) || 0),
      0
    );
    const resellersWithDebt = resellers.filter(
      (c) => (Number(c.saldo_devedor) || 0) > 0
    ).length;

    return {
      faturamentoBruto,
      custoProdutos,
      despesasOperacionais,
      lucroLiquidoReal,
      deliveredCount: deliveredInPeriod.length,
      fiadoDeliveredTotal,
      totalReceberFiado,
      resellersWithDebt,
    };
  }, [orders, movements, resellers, range]);

  const openMovementModal = (tipo: MovementType) => {
    setMovTipo(tipo);
    setMovCategoria(tipo === 'saida' ? EXPENSE_CATEGORIES[0] : INCOME_CATEGORIES[0]);
    setMovDescricao('');
    setMovValor('');
    setMovData(todayISO());
    setModalError(null);
    setIsModalOpen(true);
  };

  const handleSaveMovement = async (e: React.FormEvent) => {
    e.preventDefault();
    const numericValor = Number(String(movValor).replace(',', '.'));
    if (!movDescricao.trim()) {
      toast.error('Informe a descrição da movimentação');
      return;
    }
    if (!numericValor || numericValor <= 0) {
      toast.error('Informe um valor maior que zero');
      return;
    }

    setSaving(true);
    setModalError(null);
    try {
      const { error } = await supabase.from('movimentacoes_financeiras').insert([
        {
          tipo: movTipo,
          categoria: movCategoria,
          descricao: movDescricao.trim(),
          valor: numericValor,
          data_movimentacao: movData || todayISO(),
        },
      ]);

      if (error) {
        const parsed = extractSupabaseError(error);
        setModalError(parsed);
        setSupabaseError(parsed);
        return;
      }

      toast.success(movTipo === 'saida' ? 'Despesa registrada' : 'Entrada registrada');
      setIsModalOpen(false);
      await loadData();
      onDataChanged();
    } catch (err: any) {
      const parsed = extractSupabaseError(err, 'Erro ao salvar movimentação');
      setModalError(parsed);
      setSupabaseError(parsed);
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteMovement = async (id: string) => {
    try {
      const { error } = await supabase
        .from('movimentacoes_financeiras')
        .delete()
        .eq('id', id);
      if (error) {
        setSupabaseError(extractSupabaseError(error));
        return;
      }
      setConfirmDeleteId(null);
      toast.success('Movimentação excluída');
      await loadData();
      onDataChanged();
    } catch (err: any) {
      setSupabaseError(extractSupabaseError(err, 'Erro ao excluir movimentação'));
    }
  };

  const periodLabel =
    period === 'hoje' ? 'Hoje' : period === 'semana' ? 'Esta Semana' : 'Este Mês';

  if (!isAdmin) {
    return (
      <div className="bg-white rounded-2xl border border-border px-6 py-12 text-center">
        <p className="text-sm font-semibold text-ink">Acesso restrito ao Administrador</p>
        <p className="text-xs text-muted mt-1">
          Os dados de custos, despesas e lucro líquido são confidenciais.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-ink">
            Financeiro Detalhado
          </h1>
          <p className="text-sm text-muted mt-0.5">
            Lucro real, custos de mercadoria, entradas avulsas e despesas operacionais.
          </p>
        </div>

        <div
          role="group"
          aria-label="Filtro de período"
          className="inline-flex items-center p-1 bg-slate-100 rounded-xl border border-border self-start sm:self-auto"
        >
          {(
            [
              { id: 'hoje', label: 'Hoje' },
              { id: 'semana', label: 'Esta Semana' },
              { id: 'mes', label: 'Este Mês' },
            ] as const
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setPeriod(item.id)}
              className={`min-h-[38px] px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                period === item.id
                  ? 'bg-white text-ink shadow-xs'
                  : 'text-muted hover:text-ink'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>
      </div>

      <SupabaseErrorAlert
        error={supabaseError}
        onDismiss={() => setSupabaseError(null)}
      />

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white p-5 rounded-2xl border border-border sm:col-span-2 lg:col-span-1">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-muted">Lucro Líquido Real</span>
            <span
              className={`inline-flex items-center gap-1 text-xs font-semibold ${
                metrics.lucroLiquidoReal >= 0 ? 'text-emerald-700' : 'text-red-600'
              }`}
            >
              <TrendingUp className="w-4 h-4" />
              {metrics.lucroLiquidoReal >= 0 ? 'Positivo' : 'Negativo'}
            </span>
          </div>
          <p
            className={`font-mono-num text-2xl sm:text-3xl font-bold mt-2 ${
              metrics.lucroLiquidoReal >= 0 ? 'text-primary' : 'text-red-600'
            }`}
          >
            {loading ? '—' : formatBRL(metrics.lucroLiquidoReal)}
          </p>
          <p className="text-xs text-muted mt-1.5">
            {periodLabel} · {metrics.deliveredCount}{' '}
            {metrics.deliveredCount === 1 ? 'entrega concluída' : 'entregas concluídas'}
          </p>
        </div>

        <div className="bg-white p-5 rounded-2xl border border-border">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-muted">Faturamento Bruto</span>
            <ArrowUpRight className="w-4 h-4 text-emerald-600" />
          </div>
          <p className="font-mono-num text-2xl font-bold text-ink mt-2">
            {loading ? '—' : formatBRL(metrics.faturamentoBruto)}
          </p>
          <p className="text-xs text-muted mt-1.5">
            {metrics.fiadoDeliveredTotal > 0
              ? `Pagos + entradas (${formatBRL(metrics.fiadoDeliveredTotal)} em fiado)`
              : 'Entregas pagas + entradas'}
          </p>
        </div>

        <div className="bg-white p-5 rounded-2xl border border-border">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-muted">Custo de Produtos</span>
            <Wallet className="w-4 h-4 text-slate-500" />
          </div>
          <p className="font-mono-num text-2xl font-bold text-ink mt-2">
            {loading ? '—' : formatBRL(metrics.custoProdutos)}
          </p>
          <p className="text-xs text-muted mt-1.5">Mercadoria vendida no período</p>
        </div>

        <div className="bg-white p-5 rounded-2xl border border-border">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-muted">Despesas Operacionais</span>
            <ArrowDownRight className="w-4 h-4 text-red-600" />
          </div>
          <p className="font-mono-num text-2xl font-bold text-red-600 mt-2">
            {loading ? '—' : formatBRL(metrics.despesasOperacionais)}
          </p>
          <p className="text-xs text-muted mt-1.5">Saídas lançadas no caixa</p>
        </div>
      </div>

      <button
        type="button"
        onClick={() => {
          if (canOpenResellers) onOpenResellers();
        }}
        className={`w-full text-left bg-amber-50/80 border border-amber-200 rounded-2xl p-5 transition-colors flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
          canOpenResellers ? 'hover:bg-amber-50 cursor-pointer' : 'cursor-default'
        }`}
      >
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <Wallet className="w-4 h-4 text-amber-800 shrink-0" />
            <span className="text-xs font-bold text-amber-900">
              Vendas a Receber (Fiado)
            </span>
          </div>
          <p className="font-mono-num text-2xl sm:text-3xl font-bold text-amber-950">
            {loading ? '—' : formatBRL(metrics.totalReceberFiado)}
          </p>
          <p className="text-xs text-amber-800 tabular-nums">
            {metrics.resellersWithDebt}{' '}
            {metrics.resellersWithDebt === 1
              ? 'revendedor com saldo em aberto'
              : 'revendedores com saldo em aberto'}
          </p>
        </div>

        {canOpenResellers && (
          <span className="min-h-[44px] px-4 py-2 rounded-xl bg-amber-900 text-white text-xs font-semibold inline-flex items-center gap-1.5 self-start sm:self-center whitespace-nowrap shrink-0">
            Ver Clientes Revenda
            <ArrowUpRight className="w-4 h-4" />
          </span>
        )}
      </button>

      {(canManageExpenses || canCreateOrder) && (
        <div className="flex flex-wrap items-center gap-3">
          {canManageExpenses && (
            <>
              <button
                type="button"
                onClick={() => openMovementModal('saida')}
                className="min-h-[44px] px-4 py-2.5 rounded-xl bg-ink text-white text-sm font-semibold inline-flex items-center gap-2 hover:opacity-90 transition-opacity cursor-pointer whitespace-nowrap shrink-0"
              >
                <Plus className="w-4 h-4" />
                Lançar Despesa
              </button>
              <button
                type="button"
                onClick={() => openMovementModal('entrada')}
                className="min-h-[44px] px-4 py-2.5 rounded-xl bg-white border border-border text-ink text-sm font-semibold inline-flex items-center gap-2 hover:bg-slate-50 transition-colors cursor-pointer whitespace-nowrap shrink-0"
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
              className="hidden sm:inline-flex min-h-[44px] px-4 py-2.5 rounded-xl bg-primary text-white text-sm font-semibold items-center gap-2 hover:bg-primary-hover transition-colors cursor-pointer whitespace-nowrap shrink-0 ml-auto"
            >
              <Plus className="w-4 h-4" />
              Novo Pedido
            </button>
          )}
        </div>
      )}

      <section className="bg-white rounded-2xl border border-border overflow-hidden">
        <div className="px-5 py-4 border-b border-border flex items-center justify-between">
          <div>
            <h2 className="font-display text-base font-bold text-ink">
              Últimas Movimentações Financeiras
            </h2>
            <p className="text-xs text-muted">
              Entradas avulsas e despesas operacionais registradas
            </p>
          </div>
          <span className="text-xs text-muted tabular-nums">
            {movements.length} {movements.length === 1 ? 'registro' : 'registros'}
          </span>
        </div>

        {loading ? (
          <div className="p-5 space-y-3">
            {[1, 2, 3].map((i) => (
              <div key={i} className="h-14 rounded-xl bg-slate-100 animate-pulse" />
            ))}
          </div>
        ) : movements.length === 0 ? (
          <div className="px-5 py-12 text-center">
            <p className="text-sm font-medium text-ink">Nenhuma movimentação registrada</p>
            <p className="text-xs text-muted mt-1">
              Use "Lançar Despesa" ou "Entrada Avulsa" para registrar gastos e receitas extras.
            </p>
          </div>
        ) : (
          <ul className="divide-y divide-border">
            {movements.slice(0, 20).map((mov) => (
              <li
                key={mov.id}
                className="px-5 py-3.5 flex items-center justify-between gap-3 hover:bg-slate-50/70 transition-colors"
              >
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-semibold text-ink truncate">{mov.descricao}</p>
                  <div className="flex items-center gap-1.5 text-xs text-muted mt-0.5">
                    <span>{mov.tipo === 'entrada' ? 'Entrada' : 'Despesa'}</span>
                    {mov.categoria && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span>{mov.categoria}</span>
                      </>
                    )}
                    <span aria-hidden="true">·</span>
                    <span className="tabular-nums">
                      {formatShortDate(mov.data_movimentacao)}
                    </span>
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <span
                    className={`font-mono-num text-sm font-bold ${
                      mov.tipo === 'entrada' ? 'text-emerald-700' : 'text-red-600'
                    }`}
                  >
                    {mov.tipo === 'entrada' ? '+' : '-'} {formatBRL(mov.valor)}
                  </span>

                  {canManageExpenses && (
                    confirmDeleteId === mov.id ? (
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => handleDeleteMovement(mov.id)}
                          className="min-h-[40px] px-2.5 rounded-lg bg-red-600 text-white text-xs font-semibold cursor-pointer"
                        >
                          Excluir
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(null)}
                          className="min-h-[40px] px-2.5 rounded-lg bg-slate-100 text-ink text-xs font-semibold cursor-pointer"
                        >
                          Não
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(mov.id)}
                        className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-muted hover:text-red-600 hover:bg-red-50 transition-colors cursor-pointer"
                        aria-label={`Excluir ${mov.descricao}`}
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    )
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      {isModalOpen && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/45 backdrop-blur-xs p-0 sm:p-4">
          <div className="w-full sm:max-w-md bg-white rounded-t-3xl sm:rounded-2xl border border-border shadow-2xl overflow-hidden">
            <div className="sm:hidden w-10 h-1.5 bg-slate-300 rounded-full mx-auto mt-3" />
            <div className="px-6 py-4 border-b border-border flex items-center justify-between">
              <h3 className="font-display text-lg font-bold text-ink">
                {movTipo === 'saida'
                  ? 'Nova Despesa Operacional'
                  : 'Nova Entrada Avulsa'}
              </h3>
              <button
                type="button"
                onClick={() => setIsModalOpen(false)}
                className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-muted hover:bg-slate-100 cursor-pointer"
                aria-label="Fechar"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSaveMovement} className="p-6 space-y-4">
              <SupabaseErrorAlert
                error={modalError}
                onDismiss={() => setModalError(null)}
              />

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
                  }}
                  className={`min-h-[40px] rounded-lg text-xs font-semibold cursor-pointer ${
                    movTipo === 'entrada' ? 'bg-white text-ink shadow-xs' : 'text-muted'
                  }`}
                >
                  Entrada Avulsa
                </button>
              </div>

              <div className="space-y-1.5">
                <label className="block text-xs font-semibold text-muted">Categoria</label>
                <select
                  value={movCategoria}
                  onChange={(e) => setMovCategoria(e.target.value)}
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

              <div className="space-y-1.5">
                <label className="block text-xs font-semibold text-muted">Descrição *</label>
                <input
                  required
                  type="text"
                  placeholder={
                    movTipo === 'saida'
                      ? 'Ex: Gasolina entrega, caixas...'
                      : 'Ex: Venda direta no balcão'
                  }
                  value={movDescricao}
                  onChange={(e) => setMovDescricao(e.target.value)}
                  className="w-full min-h-[44px] px-3.5 py-2.5 bg-slate-50 border border-border rounded-xl text-sm text-ink outline-none focus:border-primary"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1.5">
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
                    className="w-full min-h-[44px] px-3.5 py-2.5 bg-slate-50 border border-border rounded-xl text-sm font-mono-num text-ink outline-none focus:border-primary"
                  />
                </div>
                <div className="space-y-1.5">
                  <label className="block text-xs font-semibold text-muted">Data</label>
                  <input
                    type="date"
                    value={movData}
                    onChange={(e) => setMovData(e.target.value)}
                    className="w-full min-h-[44px] px-3.5 py-2.5 bg-slate-50 border border-border rounded-xl text-sm text-ink outline-none focus:border-primary"
                  />
                </div>
              </div>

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
    </div>
  );
};
