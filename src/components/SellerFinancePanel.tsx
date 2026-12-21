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
  refreshTrigger?: number;
}

type LedgerFilter = 'todos' | SellerLedgerType;

const TYPE_BADGE_CLASSES: Record<SellerLedgerType, string> = {
  comissao:
    'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 border-emerald-500/30',
  adiantamento:
    'bg-amber-500/12 text-amber-700 dark:text-amber-300 border-amber-500/30',
  bonus:
    'bg-indigo-500/12 text-indigo-700 dark:text-indigo-300 border-indigo-500/30',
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

  const saldoAReceberEstimado = useMemo(() => {
    return Math.max(
      0,
      Number((totalComissoesGeradas - summary.total_ja_recebido).toFixed(2))
    );
  }, [totalComissoesGeradas, summary.total_ja_recebido]);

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

          {/* Card 4: Saldo a Receber (Estimado) */}
          <div className="rounded-2xl bg-surface border border-border p-3.5 gema-card-shadow flex flex-col justify-between gap-2 min-w-0">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-bold text-muted truncate">
                Saldo a Receber
              </span>
              <span className="w-7 h-7 rounded-xl bg-indigo-500/15 text-indigo-600 dark:text-indigo-400 inline-flex items-center justify-center shrink-0">
                <ArrowUpRight className="w-4 h-4" />
              </span>
            </div>
            <div>
              <p className="font-display text-lg sm:text-xl font-extrabold font-mono-num text-indigo-600 dark:text-indigo-400 leading-tight truncate">
                {formatBRL(saldoAReceberEstimado)}
              </p>
              <p className="text-[10px] text-muted mt-0.5 truncate">
                Gerado: {formatBRL(totalComissoesGeradas)}
              </p>
            </div>
          </div>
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
              const isDeduction = meta.isDeduction;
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
                        {meta.label}
                      </span>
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
                        isDeduction
                          ? 'text-rose-600 dark:text-rose-400'
                          : entry.tipo === 'adiantamento'
                            ? 'text-amber-600 dark:text-amber-400'
                            : entry.tipo === 'bonus'
                              ? 'text-indigo-600 dark:text-indigo-400'
                              : 'text-emerald-600 dark:text-emerald-400'
                      }`}
                    >
                      {isDeduction ? '− ' : '+ '}
                      {formatBRL(entry.valor)}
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
