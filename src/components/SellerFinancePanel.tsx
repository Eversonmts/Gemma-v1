import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowDownLeft,
  ArrowUpRight,
  Banknote,
  Gift,
  Receipt,
  RefreshCw,
  RotateCcw,
  Wallet,
} from 'lucide-react';
import { formatBRL, formatarDataBR } from '../lib/format';
import {
  emptySellerFinanceSummary,
  fetchLancamentosFinanceirosVendedor,
  fetchResumoFinanceiroVendedor,
  SELLER_LEDGER_TYPE_META,
  SellerFinanceSummaryRow,
  SellerLedgerEntry,
  SellerLedgerType,
} from '../lib/sellerFinanceApi';
import { supabase } from '../lib/supabase';
import { SupabaseErrorAlert, SupabaseErrorState } from './SupabaseErrorAlert';
import { GemaCard } from './ui/Card';
import { EmptyState } from './ui/EmptyState';
import { SkeletonBlock } from './ui/Skeleton';

interface SellerFinancePanelProps {
  vendedorId: string;
  totalComissoesGeradas: number;
  valorPorPedidoAtual?: number;
  refreshTrigger?: number;
}

type LedgerFilter = 'todos' | SellerLedgerType;

const TYPE_BADGE_CLASSES: Record<SellerLedgerType, string> = {
  comissao:
    'bg-sky-500/12 text-sky-700 dark:text-sky-300 border-sky-500/30',
  adiantamento:
    'bg-amber-500/12 text-amber-700 dark:text-amber-300 border-amber-500/30',
  bonus:
    'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 border-emerald-500/30',
  estorno:
    'bg-rose-500/12 text-rose-700 dark:text-rose-300 border-rose-500/30',
};

const TYPE_ICON: Record<SellerLedgerType, React.ReactNode> = {
  comissao: <ArrowDownLeft className="w-3.5 h-3.5 shrink-0" />,
  adiantamento: <Banknote className="w-3.5 h-3.5 shrink-0" />,
  bonus: <Gift className="w-3.5 h-3.5 shrink-0" />,
  estorno: <RotateCcw className="w-3.5 h-3.5 shrink-0" />,
};

export const SellerFinancePanel: React.FC<SellerFinancePanelProps> = ({
  vendedorId,
  totalComissoesGeradas,
  valorPorPedidoAtual = 0,
  refreshTrigger = 0,
}) => {
  const [summary, setSummary] = useState<SellerFinanceSummaryRow>(() =>
    emptySellerFinanceSummary(vendedorId)
  );
  const [entries, setEntries] = useState<SellerLedgerEntry[]>([]);
  const [filter, setFilter] = useState<LedgerFilter>('todos');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<SupabaseErrorState | null>(null);

  const loadFinanceData = useCallback(async () => {
    if (!vendedorId) return;
    setLoading(true);
    setError(null);

    const [summaryRes, entriesRes] = await Promise.all([
      fetchResumoFinanceiroVendedor(vendedorId),
      fetchLancamentosFinanceirosVendedor(vendedorId),
    ]);

    if (!summaryRes.ok && !entriesRes.ok) {
      setError(summaryRes.error || entriesRes.error || null);
      setLoading(false);
      return;
    }

    if (summaryRes.error && entriesRes.error) {
      setError(summaryRes.error);
    }

    const row = (summaryRes.data || []).find((r) => r.vendedor_id === vendedorId);
    setSummary(row || emptySellerFinanceSummary(vendedorId));
    setEntries(entriesRes.data || []);
    setLoading(false);
  }, [vendedorId]);

  useEffect(() => {
    void loadFinanceData();
  }, [loadFinanceData, refreshTrigger]);

  // Realtime sync whenever Admin inserts/updates/deletes a seller ledger entry
  useEffect(() => {
    if (!vendedorId) return;
    const channel = supabase
      .channel(`seller-ledger-${vendedorId}`)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'vendedor_financeiro_lancamentos',
          filter: `vendedor_id=eq.${vendedorId}`,
        },
        () => {
          void loadFinanceData();
        }
      )
      .subscribe();

    return () => {
      void supabase.removeChannel(channel);
    };
  }, [vendedorId, loadFinanceData]);

  // Saldo Real = Comissão Gerada + Bônus - Adiantamentos - Comissões já Pagas (+ Estornos)
  // Nunca zera quando adiantamentos superam a comissão.
  const saldoReal = useMemo(() => {
    const raw =
      totalComissoesGeradas +
      summary.total_bonus -
      summary.total_adiantamentos -
      summary.total_comissoes_pagas +
      summary.total_estornos;
    return Number(raw.toFixed(2));
  }, [totalComissoesGeradas, summary]);

  const faltaCompensar = saldoReal < -0.009 ? Number(Math.abs(saldoReal).toFixed(2)) : 0;
  const adiantamentoEmAberto = summary.total_adiantamentos;
  const jaCompensado =
    saldoReal < -0.009
      ? Math.max(0, Number((adiantamentoEmAberto - faltaCompensar).toFixed(2)))
      : 0;
  const pedidosParaZerar =
    faltaCompensar > 0 && valorPorPedidoAtual > 0
      ? Math.ceil(faltaCompensar / valorPorPedidoAtual)
      : 0;

  const filteredEntries = useMemo(() => {
    if (filter === 'todos') return entries;
    return entries.filter((e) => e.tipo === filter);
  }, [entries, filter]);

  const counts = useMemo(() => {
    const map: Record<LedgerFilter, number> = {
      todos: entries.length,
      comissao: 0,
      adiantamento: 0,
      bonus: 0,
      estorno: 0,
    };
    for (const e of entries) {
      map[e.tipo] += 1;
    }
    return map;
  }, [entries]);

  return (
    <div className="space-y-3">
      <SupabaseErrorAlert error={error} onDismiss={() => setError(null)} />

      {/* 4 Summary Cards connected to vw_resumo_financeiro_vendedor */}
      {loading ? (
        <div className="grid grid-cols-2 xl:grid-cols-4 gap-2.5">
          {[1, 2, 3, 4].map((i) => (
            <SkeletonBlock key={i} className="h-24 w-full rounded-2xl" />
          ))}
        </div>
      ) : (
        <div className="grid grid-cols-2 xl:grid-cols-4 gap-2.5">
          {/* Card 1: Total Já Recebido */}
          <div className="rounded-2xl gema-gradient text-white p-3.5 shadow-sm flex flex-col justify-between gap-2 min-w-0">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-bold text-white/85 truncate">
                Total Já Recebido
              </span>
              <span className="w-7 h-7 rounded-xl bg-white/15 inline-flex items-center justify-center shrink-0">
                <Wallet className="w-4 h-4 text-white" />
              </span>
            </div>
            <div>
              <p className="font-display text-lg sm:text-xl font-extrabold font-mono-num leading-tight truncate">
                {formatBRL(summary.total_ja_recebido)}
              </p>
              <p className="text-[10px] text-white/75 mt-0.5 truncate">
                Comissões + adiant. + bônus − estornos
              </p>
            </div>
          </div>

          {/* Card 2: Adiantamentos Recebidos */}
          <div className="rounded-2xl bg-surface border border-border p-3.5 gema-card-shadow flex flex-col justify-between gap-2 min-w-0">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-bold text-muted truncate">
                Adiantamentos
              </span>
              <span className="w-7 h-7 rounded-xl bg-amber-500/15 text-amber-600 dark:text-amber-400 inline-flex items-center justify-center shrink-0">
                <Banknote className="w-4 h-4" />
              </span>
            </div>
            <div>
              <p className="font-display text-lg sm:text-xl font-extrabold font-mono-num text-amber-600 dark:text-amber-400 leading-tight truncate">
                {formatBRL(summary.total_adiantamentos)}
              </p>
              <p className="text-[10px] text-muted mt-0.5 truncate">
                {counts.adiantamento} lançamento(s)
              </p>
            </div>
          </div>

          {/* Card 3: Comissões Pagas */}
          <div className="rounded-2xl bg-surface border border-border p-3.5 gema-card-shadow flex flex-col justify-between gap-2 min-w-0">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-bold text-muted truncate">
                Comissões Pagas
              </span>
              <span className="w-7 h-7 rounded-xl bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 inline-flex items-center justify-center shrink-0">
                <ArrowDownLeft className="w-4 h-4" />
              </span>
            </div>
            <div>
              <p className="font-display text-lg sm:text-xl font-extrabold font-mono-num text-emerald-600 dark:text-emerald-400 leading-tight truncate">
                {formatBRL(summary.total_comissoes_pagas)}
              </p>
              <p className="text-[10px] text-muted mt-0.5 truncate">
                {counts.comissao} pagamento(s)
              </p>
            </div>
          </div>

          {/* Card 4: Saldo Real (3 cenários: Saldo a Pagar / Saldo Devedor / Saldo Quitado) */}
          {saldoReal > 0.009 ? (
            <div className="rounded-2xl bg-emerald-600 text-white p-3.5 shadow-sm flex flex-col justify-between gap-2 min-w-0">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-bold text-white/90 truncate">
                  Saldo a Pagar
                </span>
                <span className="w-7 h-7 rounded-xl bg-white/15 inline-flex items-center justify-center shrink-0">
                  <ArrowUpRight className="w-4 h-4 text-white" />
                </span>
              </div>
              <div>
                <p className="font-display text-lg sm:text-xl font-extrabold font-mono-num leading-tight truncate">
                  {formatBRL(saldoReal)}
                </p>
                <p className="text-[10px] text-white/85 mt-0.5 truncate">
                  Disponível para pagamento
                </p>
              </div>
            </div>
          ) : saldoReal < -0.009 ? (
            <div className="rounded-2xl bg-rose-600 dark:bg-rose-700 text-white p-3.5 shadow-sm flex flex-col justify-between gap-2 min-w-0">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-bold text-white/90 truncate">
                  Saldo Devedor (Adiantamento)
                </span>
                <span className="w-7 h-7 rounded-xl bg-white/15 inline-flex items-center justify-center shrink-0">
                  <Banknote className="w-4 h-4 text-white" />
                </span>
              </div>
              <div>
                <p className="font-display text-lg sm:text-xl font-extrabold font-mono-num leading-tight truncate">
                  -{formatBRL(Math.abs(saldoReal))}
                </p>
                <p className="text-[10px] text-white/90 mt-0.5 leading-snug">
                  Falta vender {formatBRL(Math.abs(saldoReal))} em comissão para zerar
                  {pedidosParaZerar > 0
                    ? ` (${pedidosParaZerar} ${pedidosParaZerar === 1 ? 'pedido' : 'pedidos'})`
                    : ''}
                </p>
              </div>
            </div>
          ) : (
            <div className="rounded-2xl bg-surface border border-border p-3.5 gema-card-shadow flex flex-col justify-between gap-2 min-w-0">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-bold text-muted truncate">
                  Saldo Quitado
                </span>
                <span className="w-7 h-7 rounded-xl bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 inline-flex items-center justify-center shrink-0">
                  <Wallet className="w-4 h-4" />
                </span>
              </div>
              <div>
                <p className="font-display text-lg sm:text-xl font-extrabold font-mono-num text-ink leading-tight truncate">
                  R$ 0,00
                </p>
                <p className="text-[10px] text-muted mt-0.5 truncate">
                  Nada pendente
                </p>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Barra de Compensação (quando saldoReal < 0) */}
      {!loading && saldoReal < -0.009 && (
        <div className="px-4 py-2.5 rounded-2xl bg-amber-50 dark:bg-amber-950/35 border border-amber-300/80 dark:border-amber-800/60 flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-amber-950 dark:text-amber-200">
            <span>
              Adiantamento em aberto:{' '}
              <strong className="font-mono-num">{formatBRL(adiantamentoEmAberto)}</strong>
            </span>
            <span aria-hidden="true">·</span>
            <span>
              Já compensado:{' '}
              <strong className="font-mono-num">{formatBRL(jaCompensado)}</strong>
            </span>
            <span aria-hidden="true">·</span>
            <span className="text-rose-700 dark:text-rose-300 font-bold">
              Falta compensar:{' '}
              <strong className="font-mono-num">{formatBRL(faltaCompensar)}</strong>
            </span>
          </div>
          {pedidosParaZerar > 0 && (
            <span className="text-[11px] font-semibold text-amber-800 dark:text-amber-300 shrink-0">
              {pedidosParaZerar}{' '}
              {pedidosParaZerar === 1 ? 'pedido' : 'pedidos'} de{' '}
              {formatBRL(valorPorPedidoAtual)} para zerar
            </span>
          )}
        </div>
      )}

      {/* Read-Only Detailed Statement (Extrato Detalhado do Vendedor) */}
      <GemaCard padding="sm" className="rounded-2xl space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <span className="w-8 h-8 rounded-xl bg-primary-soft text-primary inline-flex items-center justify-center shrink-0">
              <Receipt className="w-4 h-4" />
            </span>
            <div className="min-w-0">
              <h2 className="text-sm font-bold text-ink truncate">
                Extrato Detalhado
              </h2>
              <p className="text-[11px] text-muted truncate">
                Comissões, adiantamentos, bônus e estornos em tempo real
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => void loadFinanceData()}
            disabled={loading}
            aria-label="Atualizar extrato financeiro"
            className="h-8 px-2.5 rounded-xl border border-border bg-surface-2 text-ink hover:border-primary/40 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span className="hidden sm:inline">Atualizar</span>
          </button>
        </div>

        {/* Filter pills */}
        <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5 no-scrollbar">
          {(
            [
              { id: 'todos', label: `Todos (${counts.todos})` },
              { id: 'comissao', label: `Comissão (${counts.comissao})` },
              { id: 'adiantamento', label: `Adiantamento (${counts.adiantamento})` },
              { id: 'bonus', label: `Bônus (${counts.bonus})` },
              { id: 'estorno', label: `Estorno (${counts.estorno})` },
            ] as const
          ).map((pill) => (
            <button
              key={pill.id}
              type="button"
              onClick={() => setFilter(pill.id)}
              className={`h-7 px-2.5 rounded-xl text-[11px] font-bold border whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                filter === pill.id
                  ? 'gema-gradient text-white border-transparent'
                  : 'bg-surface-2 border-border text-muted hover:text-ink'
              }`}
            >
              {pill.label}
            </button>
          ))}
        </div>

        {loading ? (
          <div className="space-y-2">
            {[1, 2, 3].map((i) => (
              <SkeletonBlock key={i} className="h-14 w-full rounded-xl" />
            ))}
          </div>
        ) : filteredEntries.length === 0 ? (
          <EmptyState
            icon={<Receipt className="w-5 h-5" />}
            title="Nenhum lançamento encontrado"
            description={
              filter === 'todos'
                ? 'Assim que o administrador registrar comissões, adiantamentos ou bônus, eles aparecerão aqui instantaneamente.'
                : 'Nenhum lançamento corresponde ao filtro selecionado.'
            }
          />
        ) : (
          <ul className="divide-y divide-border rounded-xl border border-border overflow-hidden bg-surface">
            {filteredEntries.map((entry) => {
              const meta = SELLER_LEDGER_TYPE_META[entry.tipo];
              const isAdiantamento = entry.tipo === 'adiantamento';
              const isComissaoPaga = entry.tipo === 'comissao';
              const isBonus = entry.tipo === 'bonus';
              const isEstorno = entry.tipo === 'estorno';
              return (
                <li
                  key={entry.id}
                  className="p-3 flex items-center justify-between gap-3 hover:bg-surface-2/40 transition-colors"
                >
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span
                        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-lg border text-[10px] font-bold ${TYPE_BADGE_CLASSES[entry.tipo]}`}
                      >
                        {TYPE_ICON[entry.tipo]}
                        {isComissaoPaga ? 'Comissão Paga' : meta.label}
                      </span>
                      {isAdiantamento && (
                        <span className="text-[10px] font-bold px-1.5 py-0.5 rounded-md bg-rose-100 dark:bg-rose-950/50 text-rose-700 dark:text-rose-300 border border-rose-200 dark:border-rose-800/60">
                          Desconto futuro
                        </span>
                      )}
                      {isComissaoPaga && (
                        <span className="text-[10px] font-bold px-1.5 py-0.5 rounded-md bg-sky-100 dark:bg-sky-950/50 text-sky-700 dark:text-sky-300 border border-sky-200 dark:border-sky-800/60">
                          Pago
                        </span>
                      )}
                      <span className="text-[11px] font-mono-num text-muted">
                        {formatarDataBR(entry.data_lancamento)}
                      </span>
                      {entry.forma_pagamento && (
                        <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded-md bg-surface-2 border border-border text-muted">
                          {entry.forma_pagamento}
                        </span>
                      )}
                    </div>

                    <p className="text-xs sm:text-sm font-semibold text-ink truncate">
                      {entry.descricao}
                    </p>
                    {entry.observacao && (
                      <p className="text-[11px] text-muted truncate">
                        {entry.observacao}
                      </p>
                    )}
                  </div>

                  <div className="text-right shrink-0">
                    <p
                      className={`font-mono-num text-sm font-extrabold whitespace-nowrap ${
                        isAdiantamento
                          ? 'text-amber-700 dark:text-amber-300'
                          : isBonus
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : isComissaoPaga
                              ? 'text-sky-700 dark:text-sky-300'
                              : isEstorno
                                ? 'text-rose-600 dark:text-rose-400'
                                : 'text-ink'
                      }`}
                    >
                      {isAdiantamento
                        ? `-${formatBRL(entry.valor)}`
                        : isBonus
                          ? `+${formatBRL(entry.valor)}`
                          : formatBRL(entry.valor)}
                    </p>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </GemaCard>
    </div>
  );
};
