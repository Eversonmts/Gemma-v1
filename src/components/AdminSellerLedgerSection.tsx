import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowDownLeft,
  Banknote,
  Gift,
  Plus,
  Receipt,
  RotateCcw,
  Trash2,
} from 'lucide-react';
import toast from 'react-hot-toast';
import { formatarDataBR, formatBRL } from '../lib/format';
import {
  excluirLancamentoFinanceiroVendedor,
  fetchLancamentosFinanceirosVendedor,
  fetchResumoFinanceiroVendedor,
  SELLER_LEDGER_TYPE_META,
  SellerFinanceSummaryRow,
  SellerLedgerEntry,
  SellerLedgerType,
} from '../lib/sellerFinanceApi';
import { supabase } from '../lib/supabase';
import { AdminSellerLedgerModal } from './AdminSellerLedgerModal';
import { SupabaseErrorAlert, SupabaseErrorState } from './SupabaseErrorAlert';
import { Button } from './ui/Button';
import { GemaCard } from './ui/Card';
import { EmptyState } from './ui/EmptyState';
import { SkeletonBlock } from './ui/Skeleton';

interface AdminSellerLedgerSectionProps {
  sellers: Array<{ id: string; nome: string }>;
  refreshTrigger?: number;
  externalOpenRequest?: {
    sellerId: string;
    type: SellerLedgerType;
    key: number;
  } | null;
  onChanged?: () => void;
}

const BADGE_CLASSES: Record<SellerLedgerType, string> = {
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
  comissao: <ArrowDownLeft className="w-3 h-3 shrink-0" />,
  adiantamento: <Banknote className="w-3 h-3 shrink-0" />,
  bonus: <Gift className="w-3 h-3 shrink-0" />,
  estorno: <RotateCcw className="w-3 h-3 shrink-0" />,
};

export const AdminSellerLedgerSection: React.FC<AdminSellerLedgerSectionProps> = ({
  sellers,
  refreshTrigger = 0,
  externalOpenRequest = null,
  onChanged,
}) => {
  const [summaries, setSummaries] = useState<SellerFinanceSummaryRow[]>([]);
  const [entries, setEntries] = useState<SellerLedgerEntry[]>([]);
  const [sellerFilter, setSellerFilter] = useState<string>('todos');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<SupabaseErrorState | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const [modalOpen, setModalOpen] = useState(false);
  const [modalSellerId, setModalSellerId] = useState('');
  const [modalType, setModalType] = useState<SellerLedgerType>('adiantamento');

  const sellerNameMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const s of sellers) map.set(s.id, s.nome);
    return map;
  }, [sellers]);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    const [sumRes, entRes] = await Promise.all([
      fetchResumoFinanceiroVendedor(),
      fetchLancamentosFinanceirosVendedor(),
    ]);
    if (!sumRes.ok && !entRes.ok) {
      setError(sumRes.error || entRes.error || null);
      setLoading(false);
      return;
    }
    setSummaries(sumRes.data || []);
    setEntries(entRes.data || []);
    setLoading(false);
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData, refreshTrigger]);

  useEffect(() => {
    const channel = supabase
      .channel('admin-seller-ledger-watch')
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'vendedor_financeiro_lancamentos' },
        () => {
          void loadData();
        }
      )
      .subscribe();
    return () => {
      void supabase.removeChannel(channel);
    };
  }, [loadData]);

  useEffect(() => {
    if (!externalOpenRequest) return;
    setModalSellerId(externalOpenRequest.sellerId);
    setModalType(externalOpenRequest.type);
    setModalOpen(true);
  }, [externalOpenRequest?.key, externalOpenRequest?.sellerId, externalOpenRequest?.type]);

  const filteredEntries = useMemo(() => {
    if (sellerFilter === 'todos') return entries;
    return entries.filter((e) => e.vendedor_id === sellerFilter);
  }, [entries, sellerFilter]);

  const handleDelete = async (entry: SellerLedgerEntry) => {
    if (deletingId) return;
    setDeletingId(entry.id);
    const res = await excluirLancamentoFinanceiroVendedor(entry.id);
    setDeletingId(null);
    if (!res.ok) {
      if (res.error) setError(res.error);
      return;
    }
    toast.success('Lançamento removido.');
    void loadData();
    onChanged?.();
  };

  return (
    <GemaCard padding="sm" className="rounded-2xl space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <span className="w-8 h-8 rounded-xl bg-primary-soft text-primary inline-flex items-center justify-center shrink-0">
            <Receipt className="w-4 h-4" />
          </span>
          <div className="min-w-0">
            <h3 className="text-sm font-bold text-ink truncate">
              Conta Corrente &amp; Lançamentos dos Vendedores
            </h3>
            <p className="text-[11px] text-muted truncate">
              Comissões, adiantamentos, bônus e estornos sincronizados com a aba Finanças
            </p>
          </div>
        </div>

        <Button
          type="button"
          size="sm"
          variant="gradient"
          onClick={() => {
            setModalSellerId(sellerFilter !== 'todos' ? sellerFilter : sellers[0]?.id || '');
            setModalType('adiantamento');
            setModalOpen(true);
          }}
          leftIcon={<Plus className="w-3.5 h-3.5" />}
          className="h-8 px-3 text-xs rounded-xl shrink-0"
        >
          + Lançamento
        </Button>
      </div>

      <SupabaseErrorAlert error={error} onDismiss={() => setError(null)} />

      {/* Compact per-seller summary strip from vw_resumo_financeiro_vendedor */}
      {!loading && summaries.length > 0 && (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
          {summaries.map((row) => {
            const name =
              row.vendedor_nome || sellerNameMap.get(row.vendedor_id) || 'Vendedor';
            return (
              <div
                key={row.vendedor_id}
                className="p-2.5 rounded-xl bg-surface-2/70 border border-border space-y-1.5"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold text-ink truncate">{name}</span>
                  <span className="text-xs font-mono-num font-extrabold text-primary shrink-0">
                    {formatBRL(row.total_ja_recebido)}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-1 text-[10px] text-muted font-mono-num">
                  <span>Com: {formatBRL(row.total_comissoes_pagas)}</span>
                  <span>Ad: {formatBRL(row.total_adiantamentos)}</span>
                  <span>Bôn: {formatBRL(row.total_bonus)}</span>
                  {row.total_estornos > 0 && (
                    <span className="text-rose-600 dark:text-rose-400">
                      Est: −{formatBRL(row.total_estornos)}
                    </span>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Filter by seller */}
      {sellers.length > 0 && (
        <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5 no-scrollbar">
          <button
            type="button"
            onClick={() => setSellerFilter('todos')}
            className={`h-7 px-2.5 rounded-xl text-[11px] font-bold border whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
              sellerFilter === 'todos'
                ? 'gema-gradient text-white border-transparent'
                : 'bg-surface-2 border-border text-muted hover:text-ink'
            }`}
          >
            Todos ({entries.length})
          </button>
          {sellers.map((s) => {
            const count = entries.filter((e) => e.vendedor_id === s.id).length;
            return (
              <button
                key={s.id}
                type="button"
                onClick={() => setSellerFilter(s.id)}
                className={`h-7 px-2.5 rounded-xl text-[11px] font-bold border whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                  sellerFilter === s.id
                    ? 'gema-gradient text-white border-transparent'
                    : 'bg-surface-2 border-border text-muted hover:text-ink'
                }`}
              >
                {s.nome} ({count})
              </button>
            );
          })}
        </div>
      )}

      {loading ? (
        <div className="space-y-1.5">
          {[1, 2, 3].map((i) => (
            <SkeletonBlock key={i} className="h-12 w-full rounded-xl" />
          ))}
        </div>
      ) : filteredEntries.length === 0 ? (
        <EmptyState
          icon={<Receipt className="w-5 h-5" />}
          title="Nenhum lançamento registrado"
          description="Use o botão '+ Lançamento' para registrar comissão, adiantamento, bônus ou estorno."
        />
      ) : (
        <ul className="divide-y divide-border rounded-xl border border-border overflow-hidden bg-surface max-h-80 overflow-y-auto">
          {filteredEntries.map((entry) => {
            const meta = SELLER_LEDGER_TYPE_META[entry.tipo];
            const isDeduction = meta.isDeduction;
            const sellerName =
              entry.vendedor_nome ||
              sellerNameMap.get(entry.vendedor_id) ||
              'Vendedor';
            return (
              <li
                key={entry.id}
                className="p-2.5 flex items-center justify-between gap-2.5 hover:bg-surface-2/40 transition-colors"
              >
                <div className="min-w-0 flex-1 space-y-0.5">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <span className="text-xs font-bold text-ink truncate">
                      {sellerName}
                    </span>
                    <span
                      className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md border text-[10px] font-bold ${BADGE_CLASSES[entry.tipo]}`}
                    >
                      {TYPE_ICON[entry.tipo]}
                      {meta.label}
                    </span>
                    <span className="text-[10px] font-mono-num text-muted">
                      {formatarDataBR(entry.data_lancamento)}
                    </span>
                    {entry.forma_pagamento && (
                      <span className="text-[10px] px-1.5 py-0.5 rounded bg-surface-2 border border-border text-muted">
                        {entry.forma_pagamento}
                      </span>
                    )}
                  </div>
                  <p className="text-[11px] text-muted truncate">
                    {entry.descricao}
                    {entry.observacao ? ` · ${entry.observacao}` : ''}
                  </p>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <span
                    className={`font-mono-num text-xs font-extrabold whitespace-nowrap ${
                      isDeduction
                        ? 'text-rose-600 dark:text-rose-400'
                        : 'text-emerald-600 dark:text-emerald-400'
                    }`}
                  >
                    {isDeduction ? '− ' : '+ '}
                    {formatBRL(entry.valor)}
                  </span>

                  <button
                    type="button"
                    onClick={() => void handleDelete(entry)}
                    disabled={deletingId === entry.id}
                    aria-label="Excluir lançamento"
                    title="Excluir lançamento"
                    className="w-7 h-7 rounded-lg border border-border bg-surface-2 text-muted hover:text-rose-600 hover:border-rose-300 inline-flex items-center justify-center cursor-pointer transition-colors disabled:opacity-50"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      )}

      <AdminSellerLedgerModal
        open={modalOpen}
        sellers={sellers}
        defaultSellerId={modalSellerId}
        defaultType={modalType}
        onClose={() => setModalOpen(false)}
        onSaved={() => {
          void loadData();
          onChanged?.();
        }}
      />
    </GemaCard>
  );
};
