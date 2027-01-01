import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Award,
  Banknote,
  BarChart3,
  Check,
  CheckCircle2,
  ClipboardList,
  Copy,
  Link2,
  Megaphone,
  Plus,
  RefreshCw,
  Trash2,
  TrendingUp,
  Wallet,
} from 'lucide-react';
import toast from 'react-hot-toast';
import { supabase } from '../lib/supabase';
import {
  createVendedorAnuncio,
  deleteVendedorAnuncio,
  fetchVendedorAnuncios,
  getThursdayCycleRange,
} from '../lib/commissionApi';
import {
  computeSellerLevelProgress,
  emptySellerFinanceSummary,
  excluirLancamentoFinanceiroVendedor,
  fetchLancamentosFinanceirosVendedor,
  fetchResumoFinanceiroVendedor,
  getPeriodRangeSP,
  SELLER_LEDGER_TYPE_META,
  SellerFinanceSummaryRow,
  SellerLedgerEntry,
  SellerLedgerType,
} from '../lib/sellerFinanceApi';
import { extractLocalISODate, formatBRL, formatShortDate, todayISO } from '../lib/format';
import { fetchPedidosCompletos } from '../lib/pedidosViewApi';
import {
  ComissaoFaixa,
  Pedido,
  UsuarioEquipe,
  VendedorAnuncio,
} from '../types/gema';
import { AdminSellerLedgerModal } from './AdminSellerLedgerModal';
import {
  extractSupabaseError,
  SupabaseErrorAlert,
  SupabaseErrorState,
} from './SupabaseErrorAlert';
import { Badge } from './ui/Badge';
import { Button } from './ui/Button';
import { GemaCard } from './ui/Card';
import { BarDatum, CapsuleBarChart } from './ui/Charts';
import { EmptyState } from './ui/EmptyState';
import { ModalShell } from './ui/Modal';
import { FullScreenDetailOverlay } from './ui/FullScreenDetailOverlay';
import { SkeletonBlock } from './ui/Skeleton';

export type DossierPeriodFilter = 'ciclo' | 'semana' | 'mes' | 'tudo';
type DossierInnerTab = 'extrato' | 'pedidos' | 'anuncios';

interface SellerDossierViewProps {
  sellerId: string;
  sellerNameFallback?: string;
  currentUser?: UsuarioEquipe | null;
  faixas: ComissaoFaixa[];
  onBack: () => void;
  onDataChanged?: () => void;
}

interface SellerProfileLite {
  id: string;
  nome: string;
  ativo: boolean;
  chave_pix: string | null;
  tipo_chave_pix: string | null;
  slug_loja: string | null;
  telefone: string | null;
  avatar_url: string | null;
}

function getInitials(name: string): string {
  const parts = (name || 'V').trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'V';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

function formatDayShort(iso: string): string {
  const parts = iso.split('-');
  if (parts.length !== 3) return iso;
  return `${parts[2]}/${parts[1]}`;
}

function getOrderReferenceDate(p: Pedido): string {
  const raw = p.data_entrega || p.created_at || '';
  return extractLocalISODate(raw);
}

function isDeliveredStatus(status?: string | null): boolean {
  const s = String(status || '')
    .trim()
    .toLowerCase();
  return s === 'entregue' || s === 'finalizado';
}

function isCanceledStatus(status?: string | null): boolean {
  const s = String(status || '')
    .trim()
    .toLowerCase();
  return s === 'cancelado';
}

export const SellerDossierView: React.FC<SellerDossierViewProps> = ({
  sellerId,
  sellerNameFallback = 'Vendedor',
  currentUser = null,
  faixas,
  onBack,
  onDataChanged,
}) => {
  const [period, setPeriod] = useState<DossierPeriodFilter>('ciclo');
  const [innerTab, setInnerTab] = useState<DossierInnerTab>('extrato');
  const [chartMetric, setChartMetric] = useState<'pedidos' | 'comissao'>('pedidos');

  const [profile, setProfile] = useState<SellerProfileLite | null>(null);
  const [orders, setOrders] = useState<Pedido[]>([]);
  const [ledgerSummary, setLedgerSummary] = useState<SellerFinanceSummaryRow>(() =>
    emptySellerFinanceSummary(sellerId)
  );
  const [ledgerEntries, setLedgerEntries] = useState<SellerLedgerEntry[]>([]);
  const [adSpends, setAdSpends] = useState<VendedorAnuncio[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<SupabaseErrorState | null>(null);

  const [copiedKey, setCopiedKey] = useState<'pix' | 'slug' | null>(null);

  // Ledger Modal (Adiantamento / Pagamento Comissão / Bônus / Estorno)
  const [ledgerModalOpen, setLedgerModalOpen] = useState(false);
  const [ledgerModalType, setLedgerModalType] = useState<SellerLedgerType>('adiantamento');
  const [ledgerModalDefaultVal, setLedgerModalDefaultVal] = useState('');

  // Delete ledger entry confirmation
  const [deletingEntry, setDeletingEntry] = useState<SellerLedgerEntry | null>(null);
  const [deletingEntryBusy, setDeletingEntryBusy] = useState(false);

  // Ad spend modal
  const [adModalOpen, setAdModalOpen] = useState(false);
  const [adValor, setAdValor] = useState('');
  const [adData, setAdData] = useState(() => todayISO());
  const [adPlataforma, setAdPlataforma] = useState('Meta / Instagram');
  const [adObs, setAdObs] = useState('');
  const [savingAd, setSavingAd] = useState(false);
  const [adModalError, setAdModalError] = useState<SupabaseErrorState | null>(null);

  // Delete ad spend confirmation
  const [deletingAd, setDeletingAd] = useState<VendedorAnuncio | null>(null);
  const [deletingAdBusy, setDeletingAdBusy] = useState(false);

  const sellerName = profile?.nome || sellerNameFallback;

  const loadDossier = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [profileRes, ordersRes, summaryRes, entriesRes, adsRes] =
        await Promise.all([
          supabase
            .from('usuarios_equipe')
            .select('*')
            .eq('id', sellerId)
            .maybeSingle(),
          fetchPedidosCompletos({
            excludeCanceled: false,
            orderBy: 'delivery_desc',
            limit: 1500,
          }),
          fetchResumoFinanceiroVendedor(sellerId),
          fetchLancamentosFinanceirosVendedor(sellerId),
          fetchVendedorAnuncios({ vendedorId: sellerId }),
        ]);

      let resolvedName = sellerNameFallback;
      if (!profileRes.error && profileRes.data) {
        const raw = profileRes.data as Record<string, any>;
        resolvedName = String(raw.nome || sellerNameFallback);
        setProfile({
          id: String(raw.id || sellerId),
          nome: resolvedName,
          ativo: raw.ativo !== false,
          chave_pix: raw.chave_pix ? String(raw.chave_pix) : null,
          tipo_chave_pix: raw.tipo_chave_pix ? String(raw.tipo_chave_pix) : null,
          slug_loja: raw.slug_loja ? String(raw.slug_loja) : null,
          telefone: raw.telefone ? String(raw.telefone) : null,
          avatar_url: raw.avatar_url
            ? String(raw.avatar_url)
            : raw.foto_url
              ? String(raw.foto_url)
              : null,
        });
      }

      if (!ordersRes.error && ordersRes.data) {
        const normTarget = resolvedName.trim().toLowerCase();
        const sellerOrders = (ordersRes.data as Pedido[]).filter((o) => {
          const idMatch =
            o.vendedor_id === sellerId ||
            (o as unknown as Record<string, unknown>).created_by_user_id === sellerId;
          if (idMatch) return true;
          const vNome = String(o.vendedor_nome || '')
            .trim()
            .toLowerCase();
          return !o.vendedor_id && normTarget && vNome === normTarget;
        });
        setOrders(sellerOrders);
      } else if (ordersRes.error) {
        setError(extractSupabaseError(ordersRes.error));
      }

      if (summaryRes.ok && summaryRes.data && summaryRes.data.length > 0) {
        setLedgerSummary(summaryRes.data[0]);
      } else {
        setLedgerSummary(emptySellerFinanceSummary(sellerId));
      }

      if (entriesRes.ok && entriesRes.data) {
        setLedgerEntries(entriesRes.data);
      } else {
        setLedgerEntries([]);
      }

      if (adsRes.ok && adsRes.data) {
        setAdSpends(adsRes.data);
      } else {
        setAdSpends([]);
      }
    } catch (err: any) {
      setError(extractSupabaseError(err, 'Erro ao carregar dossiê do vendedor.'));
    } finally {
      setLoading(false);
    }
  }, [sellerId, sellerNameFallback]);

  useEffect(() => {
    void loadDossier();
  }, [loadDossier]);

  // Realtime sync with vendedor_financeiro_lancamentos
  useEffect(() => {
    const channel = supabase
      .channel(`seller-dossier-ledger-${sellerId}`)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'vendedor_financeiro_lancamentos',
          filter: `vendedor_id=eq.${sellerId}`,
        },
        () => {
          void loadDossier();
        }
      )
      .subscribe();

    return () => {
      void supabase.removeChannel(channel);
    };
  }, [sellerId, loadDossier]);

  const activeRange = useMemo<{
    start: string;
    end: string;
    label: string;
  } | null>(() => {
    if (period === 'tudo') return null;
    if (period === 'ciclo') {
      const c = getThursdayCycleRange();
      return { start: c.inicio, end: c.fim, label: c.label };
    }
    if (period === 'semana') {
      return getPeriodRangeSP('semana');
    }
    return getPeriodRangeSP('mes');
  }, [period]);

  const filteredOrders = useMemo(() => {
    return orders.filter((o) => {
      if (isCanceledStatus(o.status)) return false;
      if (!activeRange) return true;
      const d = getOrderReferenceDate(o);
      if (!d) return false;
      return d >= activeRange.start && d <= activeRange.end;
    });
  }, [orders, activeRange]);

  const deliveredOrders = useMemo(
    () => filteredOrders.filter((o) => isDeliveredStatus(o.status)),
    [filteredOrders]
  );

  const filteredAdSpends = useMemo(() => {
    if (!activeRange) return adSpends;
    return adSpends.filter(
      (a) => a.data_aporte >= activeRange.start && a.data_aporte <= activeRange.end
    );
  }, [adSpends, activeRange]);

  const filteredLedgerEntries = useMemo(() => {
    if (!activeRange) return ledgerEntries;
    return ledgerEntries.filter(
      (e) =>
        e.data_lancamento >= activeRange.start &&
        e.data_lancamento <= activeRange.end
    );
  }, [ledgerEntries, activeRange]);

  const ledgerTotalsForPeriod = useMemo(() => {
    if (period === 'tudo') {
      return {
        comissoesPagas: ledgerSummary.total_comissoes_pagas,
        adiantamentos: ledgerSummary.total_adiantamentos,
        bonus: ledgerSummary.total_bonus,
        estornos: ledgerSummary.total_estornos,
      };
    }
    let comissoesPagas = 0;
    let adiantamentos = 0;
    let bonus = 0;
    let estornos = 0;
    for (const e of filteredLedgerEntries) {
      const v = Math.abs(Number(e.valor) || 0);
      if (e.tipo === 'comissao') comissoesPagas += v;
      else if (e.tipo === 'adiantamento') adiantamentos += v;
      else if (e.tipo === 'bonus') bonus += v;
      else if (e.tipo === 'estorno') estornos += v;
    }
    return {
      comissoesPagas: Number(comissoesPagas.toFixed(2)),
      adiantamentos: Number(adiantamentos.toFixed(2)),
      bonus: Number(bonus.toFixed(2)),
      estornos: Number(estornos.toFixed(2)),
    };
  }, [period, ledgerSummary, filteredLedgerEntries]);

  const levelProgress = useMemo(
    () => computeSellerLevelProgress(deliveredOrders.length, faixas),
    [deliveredOrders.length, faixas]
  );

  const revenueDelivered = useMemo(
    () =>
      Number(
        deliveredOrders
          .reduce((sum, o) => sum + (Number(o.valor_total) || 0), 0)
          .toFixed(2)
      ),
    [deliveredOrders]
  );

  const comissaoGerada = useMemo(() => {
    return Number(
      (deliveredOrders.length * levelProgress.valorPorPedidoAtual).toFixed(2)
    );
  }, [deliveredOrders.length, levelProgress.valorPorPedidoAtual]);

  const totalAportesAnuncios = useMemo(
    () =>
      Number(
        filteredAdSpends
          .reduce((sum, a) => sum + (Number(a.valor) || 0), 0)
          .toFixed(2)
      ),
    [filteredAdSpends]
  );

  // Saldo Real = Comissão Gerada + Bônus - Adiantamentos - Comissões já Pagas (+ Estornos)
  // Nunca zera quando adiantamentos superam a comissão.
  const saldoReal = useMemo(() => {
    const raw =
      comissaoGerada +
      ledgerTotalsForPeriod.bonus -
      ledgerTotalsForPeriod.adiantamentos -
      ledgerTotalsForPeriod.comissoesPagas +
      ledgerTotalsForPeriod.estornos;
    return Number(raw.toFixed(2));
  }, [comissaoGerada, ledgerTotalsForPeriod]);

  const faltaCompensar = saldoReal < -0.009 ? Number(Math.abs(saldoReal).toFixed(2)) : 0;
  const adiantamentoEmAberto = ledgerTotalsForPeriod.adiantamentos;
  const jaCompensado =
    saldoReal < -0.009
      ? Math.max(0, Number((adiantamentoEmAberto - faltaCompensar).toFixed(2)))
      : 0;
  const pedidosParaZerar =
    faltaCompensar > 0 && levelProgress.valorPorPedidoAtual > 0
      ? Math.ceil(faltaCompensar / levelProgress.valorPorPedidoAtual)
      : 0;

  const roiLucro = useMemo(() => {
    return Number((revenueDelivered - comissaoGerada - totalAportesAnuncios).toFixed(2));
  }, [revenueDelivered, comissaoGerada, totalAportesAnuncios]);

  // Chart data (by day for Ciclo/Semana, by week for Mês/Tudo)
  const chartData = useMemo<BarDatum[]>(() => {
    const valorUnit = levelProgress.valorPorPedidoAtual;

    if (period === 'ciclo' || period === 'semana') {
      const startStr = activeRange?.start || todayISO();
      const endStr = activeRange?.end || todayISO();
      const buckets = new Map<string, number>();

      const [sy, sm, sd] = startStr.split('-').map(Number);
      const [ey, em, ed] = endStr.split('-').map(Number);
      const cursor = new Date(Date.UTC(sy, (sm || 1) - 1, sd || 1, 12, 0, 0));
      const endDate = new Date(Date.UTC(ey, (em || 1) - 1, ed || 1, 12, 0, 0));
      while (cursor <= endDate && buckets.size < 14) {
        const key = `${cursor.getUTCFullYear()}-${String(
          cursor.getUTCMonth() + 1
        ).padStart(2, '0')}-${String(cursor.getUTCDate()).padStart(2, '0')}`;
        buckets.set(key, 0);
        cursor.setUTCDate(cursor.getUTCDate() + 1);
      }

      for (const ord of deliveredOrders) {
        const d = getOrderReferenceDate(ord);
        if (d && buckets.has(d)) {
          buckets.set(d, (buckets.get(d) || 0) + 1);
        }
      }

      return Array.from(buckets.entries()).map(([iso, count]) => {
        const comVal = Number((count * valorUnit).toFixed(2));
        return {
          label: formatDayShort(iso),
          value: chartMetric === 'pedidos' ? count : comVal,
          tooltipTitle: `Dia ${formatDayShort(iso)}`,
          tooltipValue:
            chartMetric === 'pedidos'
              ? `${count} pedido(s) entregue(s)`
              : `${formatBRL(comVal)} (${count} ped.)`,
        };
      });
    }

    // Group by week (Monday start)
    const weekMap = new Map<string, number>();
    for (const ord of deliveredOrders) {
      const d = getOrderReferenceDate(ord);
      if (!d) continue;
      const [y, m, day] = d.split('-').map(Number);
      const dt = new Date(Date.UTC(y, (m || 1) - 1, day || 1, 12, 0, 0));
      const dow = dt.getUTCDay();
      const diff = dow === 0 ? -6 : 1 - dow;
      dt.setUTCDate(dt.getUTCDate() + diff);
      const wk = `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(
        2,
        '0'
      )}-${String(dt.getUTCDate()).padStart(2, '0')}`;
      weekMap.set(wk, (weekMap.get(wk) || 0) + 1);
    }

    return Array.from(weekMap.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .slice(-8)
      .map(([wk, count]) => {
        const comVal = Number((count * valorUnit).toFixed(2));
        return {
          label: formatDayShort(wk),
          value: chartMetric === 'pedidos' ? count : comVal,
          tooltipTitle: `Semana de ${formatDayShort(wk)}`,
          tooltipValue:
            chartMetric === 'pedidos'
              ? `${count} pedido(s) entregue(s)`
              : `${formatBRL(comVal)} (${count} ped.)`,
        };
      });
  }, [period, activeRange, deliveredOrders, levelProgress.valorPorPedidoAtual, chartMetric]);

  const handleCopy = async (kind: 'pix' | 'slug', text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(kind);
      toast.success(kind === 'pix' ? 'Chave Pix copiada!' : 'Link copiado!');
      setTimeout(() => {
        setCopiedKey((prev) => (prev === kind ? null : prev));
      }, 2000);
    } catch {
      toast.error('Não foi possível copiar.');
    }
  };

  const openLedgerModal = (type: SellerLedgerType, defaultVal = '') => {
    setLedgerModalType(type);
    setLedgerModalDefaultVal(defaultVal);
    setLedgerModalOpen(true);
  };

  const handleConfirmDeleteEntry = async () => {
    if (!deletingEntry) return;
    setDeletingEntryBusy(true);
    const res = await excluirLancamentoFinanceiroVendedor(deletingEntry.id);
    setDeletingEntryBusy(false);

    if (!res.ok) {
      if (res.error) setError(res.error);
      setDeletingEntry(null);
      return;
    }

    toast.success('Lançamento removido do extrato.');
    setDeletingEntry(null);
    await loadDossier();
    onDataChanged?.();
  };

  const handleSaveAdSpend = async (e: React.FormEvent) => {
    e.preventDefault();
    const numericValor = Number(String(adValor).replace(',', '.'));
    if (Number.isNaN(numericValor) || numericValor <= 0) {
      toast.error('Informe um valor de aporte maior que zero.');
      return;
    }

    setSavingAd(true);
    setAdModalError(null);
    const res = await createVendedorAnuncio({
      vendedorId: sellerId,
      vendedorNome: sellerName,
      valor: numericValor,
      dataAporte: adData || todayISO(),
      plataforma: adPlataforma,
      observacao: adObs.trim() || null,
    });
    setSavingAd(false);

    if (!res.ok) {
      if (res.error) setAdModalError(res.error);
      return;
    }

    toast.success(`Aporte de ${formatBRL(numericValor)} registrado!`);
    setAdModalOpen(false);
    setAdValor('');
    setAdObs('');
    await loadDossier();
    onDataChanged?.();
  };

  const handleConfirmDeleteAd = async () => {
    if (!deletingAd) return;
    setDeletingAdBusy(true);
    const res = await deleteVendedorAnuncio(deletingAd.id);
    setDeletingAdBusy(false);

    if (!res.ok) {
      if (res.error) setError(res.error);
      setDeletingAd(null);
      return;
    }

    toast.success('Aporte de anúncio excluído.');
    setDeletingAd(null);
    await loadDossier();
    onDataChanged?.();
  };

  const storeUrlHint = profile?.slug_loja
    ? `?v=${profile.slug_loja}`
    : null;

  return (
    <FullScreenDetailOverlay
      open={true}
      onClose={onBack}
      backLabel="Voltar"
      headerTone="gradient"
      title={`Dossiê · ${sellerName}`}
      subtitle={
        activeRange
          ? `Período: ${activeRange.label}`
          : 'Histórico completo do vendedor'
      }
      icon={<Wallet className="w-4 h-4" />}
      headerActions={
        <button
          type="button"
          onClick={() => void loadDossier()}
          title="Atualizar dossiê"
          aria-label="Atualizar dossiê"
          className="w-9 h-9 rounded-xl bg-white/15 hover:bg-white/25 border border-white/20 text-white inline-flex items-center justify-center cursor-pointer"
        >
          <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
        </button>
      }
      maxWidthClass="max-w-5xl"
    >
      <div className="w-full max-w-full min-w-0 space-y-4">
        {/* Profile Header (NO horizontal switcher of other sellers!) */}
        <GemaCard padding="md" className="space-y-4">

        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          {/* Seller Identity */}
          <div className="flex items-center gap-3.5 min-w-0">
            {profile?.avatar_url ? (
              <img
                src={profile.avatar_url}
                alt={sellerName}
                className="w-14 h-14 rounded-2xl object-cover border border-border shrink-0"
              />
            ) : (
              <div className="w-14 h-14 rounded-2xl gema-gradient text-white font-display text-lg font-extrabold flex items-center justify-center shrink-0 shadow-sm">
                {getInitials(sellerName)}
              </div>
            )}

            <div className="min-w-0 space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="font-display text-lg sm:text-xl font-extrabold text-ink truncate">
                  {sellerName}
                </h2>
                <Badge tone={profile?.ativo === false ? 'neutral' : 'success'}>
                  {profile?.ativo === false ? 'Inativo' : 'Ativo'}
                </Badge>
              </div>

              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
                {profile?.chave_pix ? (
                  <button
                    type="button"
                    onClick={() => void handleCopy('pix', profile.chave_pix!)}
                    className="inline-flex items-center gap-1 font-mono-num text-primary font-semibold hover:underline cursor-pointer"
                  >
                    {copiedKey === 'pix' ? (
                      <Check className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                    ) : (
                      <Copy className="w-3.5 h-3.5 shrink-0" />
                    )}
                    <span>
                      Pix{profile.tipo_chave_pix ? ` (${profile.tipo_chave_pix})` : ''}:{' '}
                      {profile.chave_pix}
                    </span>
                  </button>
                ) : (
                  <span className="text-amber-700 dark:text-amber-400 font-medium">
                    Sem chave Pix cadastrada
                  </span>
                )}

                {storeUrlHint && (
                  <button
                    type="button"
                    onClick={() =>
                      void handleCopy(
                        'slug',
                        `${window.location.origin}/lojavirtual${storeUrlHint}`
                      )
                    }
                    className="inline-flex items-center gap-1 text-muted hover:text-ink font-mono-num cursor-pointer"
                  >
                    {copiedKey === 'slug' ? (
                      <Check className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                    ) : (
                      <Link2 className="w-3.5 h-3.5 shrink-0" />
                    )}
                    <span>{storeUrlHint}</span>
                  </button>
                )}
              </div>
            </div>
          </div>

          {/* Period Filter Pills */}
          <div className="flex flex-col items-start lg:items-end gap-1 shrink-0">
            <div className="inline-flex p-1 rounded-xl bg-surface-2 border border-border overflow-x-auto max-w-full">
              {(
                [
                  { id: 'ciclo', label: 'Ciclo Atual' },
                  { id: 'semana', label: 'Semana' },
                  { id: 'mes', label: 'Mês' },
                  { id: 'tudo', label: 'Tudo' },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setPeriod(opt.id)}
                  className={`h-8 px-3 rounded-lg text-xs font-bold whitespace-nowrap cursor-pointer transition-all ${
                    period === opt.id
                      ? 'gema-gradient text-white shadow-xs'
                      : 'text-muted hover:text-ink'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
            {activeRange && (
              <span className="text-[11px] font-mono-num text-muted">
                Período: {activeRange.label}
              </span>
            )}
          </div>
        </div>

        {/* Prominent Financial Actions */}
        <div className="pt-3 border-t border-border/80 flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => openLedgerModal('adiantamento', '')}
            className="h-10 px-4 rounded-xl bg-amber-500 hover:bg-amber-600 text-white text-xs font-extrabold inline-flex items-center justify-center gap-1.5 shadow-sm cursor-pointer transition-colors flex-1 sm:flex-none min-w-[150px]"
          >
            <Banknote className="w-4 h-4 shrink-0" />
            <span>+ Adiantamento</span>
          </button>

          <button
            type="button"
            onClick={() =>
              openLedgerModal(
                'comissao',
                saldoReal > 0.009 ? saldoReal.toFixed(2) : ''
              )
            }
            className="h-10 px-4 rounded-xl gema-gradient hover:opacity-95 text-white text-xs font-extrabold inline-flex items-center justify-center gap-1.5 shadow-sm cursor-pointer transition-opacity flex-1 sm:flex-none min-w-[150px]"
          >
            <Wallet className="w-4 h-4 shrink-0" />
            <span>
              {saldoReal > 0.009
                ? `Pagar Saldo (${formatBRL(saldoReal)})`
                : '+ Lançar Pagamento'}
            </span>
          </button>

          <button
            type="button"
            onClick={() => {
              setAdValor('');
              setAdData(todayISO());
              setAdPlataforma('Meta / Instagram');
              setAdObs('');
              setAdModalError(null);
              setAdModalOpen(true);
            }}
            className="h-10 px-4 rounded-xl bg-surface-2 hover:bg-primary-soft border border-border hover:border-primary/40 text-ink text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors flex-1 sm:flex-none"
          >
            <Megaphone className="w-4 h-4 text-primary shrink-0" />
            <span>+ Aporte Anúncio</span>
          </button>
        </div>
      </GemaCard>

      <SupabaseErrorAlert error={error} onDismiss={() => setError(null)} />

      {/* Full KPIs Grid */}
      {loading && orders.length === 0 ? (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5">
          {[1, 2, 3, 4, 5, 6, 7, 8].map((i) => (
            <SkeletonBlock key={i} className="h-24 rounded-2xl" />
          ))}
        </div>
      ) : (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5">
          <div className="p-3.5 rounded-2xl bg-surface border border-border shadow-xs min-w-0">
            <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-muted">
              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
              Pedidos Entregues
            </span>
            <strong className="block font-mono-num text-xl font-extrabold text-ink mt-1">
              {deliveredOrders.length}
            </strong>
            <span className="block text-[10px] text-muted font-mono-num mt-0.5 truncate">
              Vendidos: {formatBRL(revenueDelivered)}
            </span>
          </div>

          <div className="p-3.5 rounded-2xl bg-surface border border-border shadow-xs min-w-0">
            <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-muted">
              <Award className="w-3.5 h-3.5 text-primary shrink-0" />
              Faixa / Nível Atual
            </span>
            <strong className="block font-mono-num text-lg font-extrabold text-primary mt-1 truncate">
              {formatBRL(levelProgress.valorPorPedidoAtual)}/ped
            </strong>
            <span className="block text-[10px] text-muted mt-0.5 truncate">
              {levelProgress.displayLevelLabel}
              {levelProgress.currentLevel
                ? ` · ${levelProgress.currentLevel.rangeLabel}`
                : ''}
            </span>
          </div>

          <div className="p-3.5 rounded-2xl bg-surface border border-border shadow-xs min-w-0">
            <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-muted">
              <TrendingUp className="w-3.5 h-3.5 text-indigo-500 shrink-0" />
              Comissão Gerada
            </span>
            <strong className="block font-mono-num text-xl font-extrabold text-ink mt-1 truncate">
              {formatBRL(comissaoGerada)}
            </strong>
            <span className="block text-[10px] text-muted mt-0.5 truncate">
              {deliveredOrders.length} × {formatBRL(levelProgress.valorPorPedidoAtual)}
            </span>
          </div>

          <div className="p-3.5 rounded-2xl bg-amber-50/70 dark:bg-amber-950/25 border border-amber-200 dark:border-amber-800/60 shadow-xs min-w-0">
            <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-amber-800 dark:text-amber-300">
              <Banknote className="w-3.5 h-3.5 shrink-0" />
              Adiantamentos
            </span>
            <strong className="block font-mono-num text-xl font-extrabold text-amber-700 dark:text-amber-300 mt-1 truncate">
              -{formatBRL(ledgerTotalsForPeriod.adiantamentos)}
            </strong>
            <span className="block text-[10px] text-amber-800/80 dark:text-amber-300/80 mt-0.5 truncate">
              Desconto automático no saldo
            </span>
          </div>

          <div className="p-3.5 rounded-2xl bg-surface border border-border shadow-xs min-w-0">
            <span className="text-[11px] font-semibold text-muted block">
              Já Pago (Comissões)
            </span>
            <strong className="block font-mono-num text-xl font-extrabold text-emerald-600 dark:text-emerald-400 mt-1 truncate">
              {formatBRL(ledgerTotalsForPeriod.comissoesPagas)}
            </strong>
            <span className="block text-[10px] text-muted font-mono-num mt-0.5 truncate">
              Bônus: {formatBRL(ledgerTotalsForPeriod.bonus)} · Est.:{' '}
              {formatBRL(ledgerTotalsForPeriod.estornos)}
            </span>
          </div>

          {saldoReal > 0.009 ? (
            <div className="p-3.5 rounded-2xl bg-emerald-600 text-white shadow-sm min-w-0">
              <span className="inline-flex items-center gap-1 text-[11px] font-bold uppercase tracking-wide text-white/90">
                <Wallet className="w-3.5 h-3.5 shrink-0" />
                Saldo a Pagar
              </span>
              <strong className="block font-mono-num text-2xl font-extrabold mt-0.5 truncate">
                {formatBRL(saldoReal)}
              </strong>
              <span className="block text-[10px] text-white/85 mt-0.5 truncate">
                Disponível para pagamento
              </span>
            </div>
          ) : saldoReal < -0.009 ? (
            <div className="p-3.5 rounded-2xl bg-rose-600 dark:bg-rose-700 text-white shadow-sm min-w-0">
              <span className="inline-flex items-center gap-1 text-[11px] font-bold uppercase tracking-wide text-white/90">
                <Banknote className="w-3.5 h-3.5 shrink-0" />
                Saldo Devedor (Adiantamento)
              </span>
              <strong className="block font-mono-num text-2xl font-extrabold mt-0.5 truncate">
                -{formatBRL(Math.abs(saldoReal))}
              </strong>
              <span className="block text-[10px] text-white/90 mt-0.5 leading-snug">
                Falta vender {formatBRL(Math.abs(saldoReal))} em comissão para zerar
                {pedidosParaZerar > 0
                  ? ` (${pedidosParaZerar} ${pedidosParaZerar === 1 ? 'pedido' : 'pedidos'})`
                  : ''}
              </span>
            </div>
          ) : (
            <div className="p-3.5 rounded-2xl bg-surface-2 border border-border shadow-xs min-w-0">
              <span className="inline-flex items-center gap-1 text-[11px] font-bold uppercase tracking-wide text-muted">
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                Saldo Quitado
              </span>
              <strong className="block font-mono-num text-2xl font-extrabold text-ink mt-0.5 truncate">
                R$ 0,00
              </strong>
              <span className="block text-[10px] text-muted mt-0.5 truncate">
                Nada pendente
              </span>
            </div>
          )}

          <div className="p-3.5 rounded-2xl bg-surface border border-border shadow-xs min-w-0">
            <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-muted">
              <Megaphone className="w-3.5 h-3.5 text-rose-500 shrink-0" />
              Aportes em Anúncios
            </span>
            <strong className="block font-mono-num text-xl font-extrabold text-rose-600 dark:text-rose-400 mt-1 truncate">
              {formatBRL(totalAportesAnuncios)}
            </strong>
            <span className="block text-[10px] text-muted mt-0.5 truncate">
              {filteredAdSpends.length} aporte(s) no período
            </span>
          </div>

          <div
            className={`p-3.5 rounded-2xl border shadow-xs min-w-0 ${
              roiLucro >= 0
                ? 'bg-emerald-50/70 dark:bg-emerald-950/25 border-emerald-200 dark:border-emerald-800/60'
                : 'bg-rose-50/70 dark:bg-rose-950/25 border-rose-200 dark:border-rose-800/60'
            }`}
          >
            <span className="text-[11px] font-semibold text-muted block">
              ROI / Lucro
            </span>
            <strong
              className={`block font-mono-num text-xl font-extrabold mt-1 truncate ${
                roiLucro >= 0
                  ? 'text-emerald-700 dark:text-emerald-300'
                  : 'text-rose-600 dark:text-rose-400'
              }`}
            >
              {formatBRL(roiLucro)}
            </strong>
            <span className="block text-[10px] text-muted mt-0.5 truncate">
              Vendas − Comissão − Ads
            </span>
          </div>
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
              {formatBRL(levelProgress.valorPorPedidoAtual)} para zerar
            </span>
          )}
        </div>
      )}

      {/* Visual Chart: Evolution of Delivered Orders / Commissions */}
      <GemaCard padding="md" className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <BarChart3 className="w-4 h-4 text-primary shrink-0" />
            <div className="min-w-0">
              <h3 className="font-display text-sm font-bold text-ink truncate">
                Evolução de Entregas e Comissões
              </h3>
              <p className="text-[11px] text-muted truncate">
                {period === 'ciclo' || period === 'semana'
                  ? 'Distribuição diária no período selecionado'
                  : 'Distribuição semanal no período selecionado'}
              </p>
            </div>
          </div>

          <div className="inline-flex p-0.5 rounded-lg bg-surface-2 border border-border">
            <button
              type="button"
              onClick={() => setChartMetric('pedidos')}
              className={`h-7 px-2.5 rounded-md text-[11px] font-bold cursor-pointer ${
                chartMetric === 'pedidos'
                  ? 'bg-surface text-primary shadow-xs'
                  : 'text-muted hover:text-ink'
              }`}
            >
              Entregas
            </button>
            <button
              type="button"
              onClick={() => setChartMetric('comissao')}
              className={`h-7 px-2.5 rounded-md text-[11px] font-bold cursor-pointer ${
                chartMetric === 'comissao'
                  ? 'bg-surface text-primary shadow-xs'
                  : 'text-muted hover:text-ink'
              }`}
            >
              Comissão (R$)
            </button>
          </div>
        </div>

        <CapsuleBarChart
          data={chartData}
          height={180}
          formatValue={(v) =>
            chartMetric === 'pedidos' ? `${v} ped.` : formatBRL(v)
          }
          emptyLabel="Sem pedidos entregues neste período."
        />
      </GemaCard>

      {/* Internal Dossier Tabs */}
      <GemaCard padding="none" className="overflow-hidden">
        <div className="px-3 py-2.5 border-b border-border bg-surface-2/60 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1 overflow-x-auto no-scrollbar">
            <button
              type="button"
              onClick={() => setInnerTab('extrato')}
              className={`h-8 px-3 rounded-lg text-xs font-bold inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors ${
                innerTab === 'extrato'
                  ? 'gema-gradient text-white shadow-xs'
                  : 'bg-surface border border-border text-muted hover:text-ink'
              }`}
            >
              <Wallet className="w-3.5 h-3.5 shrink-0" />
              <span>Extrato Financeiro</span>
              <span
                className={`px-1.5 rounded text-[10px] font-mono-num ${
                  innerTab === 'extrato'
                    ? 'bg-white/20 text-white'
                    : 'bg-surface-2 text-ink'
                }`}
              >
                {filteredLedgerEntries.length}
              </span>
            </button>

            <button
              type="button"
              onClick={() => setInnerTab('pedidos')}
              className={`h-8 px-3 rounded-lg text-xs font-bold inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors ${
                innerTab === 'pedidos'
                  ? 'gema-gradient text-white shadow-xs'
                  : 'bg-surface border border-border text-muted hover:text-ink'
              }`}
            >
              <ClipboardList className="w-3.5 h-3.5 shrink-0" />
              <span>Pedidos Contabilizados</span>
              <span
                className={`px-1.5 rounded text-[10px] font-mono-num ${
                  innerTab === 'pedidos'
                    ? 'bg-white/20 text-white'
                    : 'bg-surface-2 text-ink'
                }`}
              >
                {filteredOrders.length}
              </span>
            </button>

            <button
              type="button"
              onClick={() => setInnerTab('anuncios')}
              className={`h-8 px-3 rounded-lg text-xs font-bold inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors ${
                innerTab === 'anuncios'
                  ? 'gema-gradient text-white shadow-xs'
                  : 'bg-surface border border-border text-muted hover:text-ink'
              }`}
            >
              <Megaphone className="w-3.5 h-3.5 shrink-0" />
              <span>Anúncios</span>
              <span
                className={`px-1.5 rounded text-[10px] font-mono-num ${
                  innerTab === 'anuncios'
                    ? 'bg-white/20 text-white'
                    : 'bg-surface-2 text-ink'
                }`}
              >
                {filteredAdSpends.length}
              </span>
            </button>
          </div>

          {innerTab === 'extrato' && (
            <button
              type="button"
              onClick={() => openLedgerModal('adiantamento', '')}
              className="h-8 px-2.5 rounded-lg border border-amber-500/40 bg-amber-500/10 text-amber-800 dark:text-amber-300 text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer hover:bg-amber-500/20"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Novo Lançamento</span>
            </button>
          )}
        </div>

        {/* INNER TAB 1: EXTRATO FINANCEIRO */}
        {innerTab === 'extrato' && (
          <div>
            {filteredLedgerEntries.length === 0 ? (
              <div className="p-6">
                <EmptyState
                  icon={<Wallet className="w-5 h-5" />}
                  title="Nenhum lançamento financeiro neste período"
                  description="Use + Adiantamento ou + Lançar Pagamento para registrar movimentações espelhadas em tempo real na aba Finanças do vendedor."
                />
              </div>
            ) : (
              <ul className="divide-y divide-border">
                {filteredLedgerEntries.map((entry) => {
                  const isAdiantamento = entry.tipo === 'adiantamento';
                  const isComissaoPaga = entry.tipo === 'comissao';
                  const isBonus = entry.tipo === 'bonus';
                  const isEstorno = entry.tipo === 'estorno';
                  const badgeTone = isAdiantamento
                    ? 'warning'
                    : isBonus
                      ? 'success'
                      : isEstorno
                        ? 'danger'
                        : 'neutral';
                  const badgeLabel = isComissaoPaga
                    ? 'Comissão Paga'
                    : SELLER_LEDGER_TYPE_META[entry.tipo].label;
                  return (
                    <li
                      key={entry.id}
                      className="px-4 py-3 flex items-center justify-between gap-3 hover:bg-surface-2/40 transition-colors"
                    >
                      <div className="min-w-0 flex-1 space-y-0.5">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <Badge tone={badgeTone}>{badgeLabel}</Badge>
                          {isAdiantamento && (
                            <span className="px-1.5 py-0.5 rounded-md bg-rose-100 dark:bg-rose-950/50 text-rose-700 dark:text-rose-300 border border-rose-200 dark:border-rose-800/60 text-[10px] font-bold">
                              Desconto futuro
                            </span>
                          )}
                          {isComissaoPaga && (
                            <span className="px-1.5 py-0.5 rounded-md bg-sky-100 dark:bg-sky-950/50 text-sky-700 dark:text-sky-300 border border-sky-200 dark:border-sky-800/60 text-[10px] font-bold">
                              Pago
                            </span>
                          )}
                          <span className="text-xs font-bold text-ink truncate">
                            {entry.descricao}
                          </span>
                        </div>
                        <p className="text-[11px] text-muted font-mono-num truncate">
                          {formatShortDate(entry.data_lancamento)}
                          {entry.forma_pagamento ? ` · ${entry.forma_pagamento}` : ''}
                          {entry.observacao ? ` · ${entry.observacao}` : ''}
                        </p>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        <strong
                          className={`font-mono-num text-sm font-extrabold whitespace-nowrap ${
                            isAdiantamento
                              ? 'text-amber-700 dark:text-amber-300'
                              : isBonus
                                ? 'text-emerald-600 dark:text-emerald-400'
                                : isComissaoPaga
                                  ? 'text-sky-700 dark:text-sky-300'
                                  : 'text-rose-600 dark:text-rose-400'
                          }`}
                        >
                          {isAdiantamento
                            ? `-${formatBRL(entry.valor)}`
                            : isBonus
                              ? `+${formatBRL(entry.valor)}`
                              : formatBRL(entry.valor)}
                        </strong>

                        <button
                          type="button"
                          onClick={() => setDeletingEntry(entry)}
                          title="Excluir lançamento"
                          aria-label={`Excluir lançamento ${entry.descricao}`}
                          className="w-8 h-8 rounded-lg border border-rose-200 dark:border-rose-800/60 bg-rose-50 dark:bg-rose-950/30 text-rose-600 dark:text-rose-400 inline-flex items-center justify-center cursor-pointer hover:bg-rose-100"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        )}

        {/* INNER TAB 2: PEDIDOS CONTABILIZADOS */}
        {innerTab === 'pedidos' && (
          <div>
            {filteredOrders.length === 0 ? (
              <div className="p-6">
                <EmptyState
                  icon={<ClipboardList className="w-5 h-5" />}
                  title="Nenhum pedido neste período"
                  description="Troque o filtro de período acima para visualizar pedidos de outras datas."
                />
              </div>
            ) : (
              <ul className="divide-y divide-border max-h-[520px] overflow-y-auto">
                {filteredOrders.map((ord) => {
                  const delivered = isDeliveredStatus(ord.status);
                  const refDate = getOrderReferenceDate(ord);
                  const payStatus = String(ord.status_pagamento || '').toLowerCase();
                  return (
                    <li
                      key={ord.id}
                      className="px-4 py-3 flex items-center justify-between gap-3 hover:bg-surface-2/40 transition-colors"
                    >
                      <div className="min-w-0 flex-1 space-y-0.5">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="text-xs font-bold text-ink truncate">
                            {ord.cliente_nome || 'Cliente'}
                          </span>
                          <Badge tone={delivered ? 'success' : 'purple'}>
                            {delivered
                              ? 'Entregue'
                              : ord.status === 'em_rota'
                                ? 'Em Rota'
                                : ord.status === 'proxima'
                                  ? 'Próxima'
                                  : ord.status === 'em_analise' || ord.status === 'analise'
                                    ? 'Análise'
                                    : 'Pendente'}
                          </Badge>
                          {payStatus === 'fiado' && (
                            <Badge tone="warning">Fiado</Badge>
                          )}
                          {payStatus === 'parcial' && (
                            <Badge tone="warning">Parcial</Badge>
                          )}
                        </div>
                        <p className="text-[11px] text-muted font-mono-num truncate">
                          {refDate ? formatShortDate(refDate) : 'Sem data'}
                          {ord.cidade ? ` · ${ord.cidade}` : ''}
                        </p>
                      </div>

                      <div className="text-right shrink-0">
                        <strong className="block font-mono-num text-sm font-bold text-ink">
                          {formatBRL(ord.valor_total)}
                        </strong>
                        {delivered && (
                          <span className="block text-[10px] font-mono-num font-semibold text-emerald-600 dark:text-emerald-400">
                            +{formatBRL(levelProgress.valorPorPedidoAtual)} com.
                          </span>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        )}

        {/* INNER TAB 3: APORTES EM ANÚNCIOS */}
        {innerTab === 'anuncios' && (
          <div>
            {filteredAdSpends.length === 0 ? (
              <div className="p-6">
                <EmptyState
                  icon={<Megaphone className="w-5 h-5" />}
                  title="Nenhum aporte de anúncio neste período"
                  description="Registre investimentos em tráfego pago para calcular o ROI real deste vendedor."
                />
              </div>
            ) : (
              <ul className="divide-y divide-border">
                {filteredAdSpends.map((aporte) => (
                  <li
                    key={aporte.id}
                    className="px-4 py-3 flex items-center justify-between gap-3 hover:bg-surface-2/40 transition-colors"
                  >
                    <div className="min-w-0 flex-1 space-y-0.5">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-mono-num text-xs font-bold text-primary">
                          {formatShortDate(aporte.data_aporte)}
                        </span>
                        <span className="text-xs font-bold text-ink">
                          {aporte.plataforma}
                        </span>
                      </div>
                      {aporte.observacao && (
                        <p className="text-[11px] text-muted truncate">
                          {aporte.observacao}
                        </p>
                      )}
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <strong className="font-mono-num text-sm font-bold text-rose-600 dark:text-rose-400">
                        -{formatBRL(aporte.valor)}
                      </strong>
                      <button
                        type="button"
                        onClick={() => setDeletingAd(aporte)}
                        aria-label="Excluir aporte"
                        className="w-8 h-8 rounded-lg border border-rose-200 dark:border-rose-800/60 bg-rose-50 dark:bg-rose-950/30 text-rose-600 dark:text-rose-400 inline-flex items-center justify-center cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </GemaCard>

      {/* Modal: Adiantamento / Pagamento Comissão / Bônus / Estorno */}
      <AdminSellerLedgerModal
        open={ledgerModalOpen}
        sellers={[{ id: sellerId, nome: sellerName }]}
        defaultSellerId={sellerId}
        defaultType={ledgerModalType}
        defaultValor={ledgerModalDefaultVal}
        onClose={() => setLedgerModalOpen(false)}
        onSaved={() => {
          void loadDossier();
          onDataChanged?.();
        }}
      />

      {/* Modal: Confirmar exclusão de lançamento */}
      <ModalShell
        open={Boolean(deletingEntry)}
        onClose={() => !deletingEntryBusy && setDeletingEntry(null)}
        title="Excluir lançamento"
        subtitle={deletingEntry?.descricao}
        maxWidth="sm"
      >
        <div className="p-4 space-y-4">
          <p className="text-xs text-muted">
            Deseja remover este lançamento de{' '}
            <strong className="text-ink font-mono-num">
              {deletingEntry ? formatBRL(deletingEntry.valor) : ''}
            </strong>{' '}
            do extrato de <strong className="text-ink">{sellerName}</strong>? O saldo será
            recalculado imediatamente tanto aqui quanto na aba Finanças do vendedor.
          </p>
          <div className="flex items-center justify-end gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={deletingEntryBusy}
              onClick={() => setDeletingEntry(null)}
            >
              Cancelar
            </Button>
            <Button
              type="button"
              variant="danger"
              size="sm"
              loading={deletingEntryBusy}
              onClick={() => void handleConfirmDeleteEntry()}
            >
              Excluir
            </Button>
          </div>
        </div>
      </ModalShell>

      {/* Modal: Novo Aporte de Anúncio */}
      <ModalShell
        open={adModalOpen}
        onClose={() => !savingAd && setAdModalOpen(false)}
        title="Novo Aporte de Anúncio"
        subtitle={sellerName}
        icon={<Megaphone className="w-5 h-5" />}
        headerTone="gradient"
        maxWidth="sm"
      >
        <form onSubmit={handleSaveAdSpend} className="p-4 space-y-3">
          <SupabaseErrorAlert
            error={adModalError}
            onDismiss={() => setAdModalError(null)}
          />

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <div className="space-y-1">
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
                value={adValor}
                onChange={(e) => setAdValor(e.target.value)}
                className="w-full h-9 px-3 bg-surface-2 border border-border rounded-lg text-base sm:text-sm font-mono-num text-ink outline-none focus:border-primary"
              />
            </div>

            <div className="space-y-1">
              <label className="block text-[11px] font-semibold text-muted">
                Data *
              </label>
              <input
                required
                type="date"
                value={adData}
                onChange={(e) => setAdData(e.target.value)}
                className="w-full h-9 px-3 bg-surface-2 border border-border rounded-lg text-base sm:text-sm text-ink outline-none focus:border-primary"
              />
            </div>
          </div>

          <div className="space-y-1">
            <label className="block text-[11px] font-semibold text-muted">
              Plataforma
            </label>
            <select
              value={adPlataforma}
              onChange={(e) => setAdPlataforma(e.target.value)}
              className="w-full h-9 px-3 bg-surface-2 border border-border rounded-lg text-base sm:text-sm text-ink outline-none focus:border-primary"
            >
              <option value="Meta / Instagram">Meta / Instagram</option>
              <option value="Facebook Ads">Facebook Ads</option>
              <option value="TikTok Ads">TikTok Ads</option>
              <option value="Google Ads">Google Ads</option>
              <option value="Outro">Outro</option>
            </select>
          </div>

          <div className="space-y-1">
            <label className="block text-[11px] font-semibold text-muted">
              Observação (opcional)
            </label>
            <input
              type="text"
              placeholder="Ex.: Impulsionamento Reels semana"
              value={adObs}
              onChange={(e) => setAdObs(e.target.value)}
              className="w-full h-9 px-3 bg-surface-2 border border-border rounded-lg text-base sm:text-sm text-ink outline-none focus:border-primary"
            />
          </div>

          <div className="flex items-center justify-end gap-2 pt-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={savingAd}
              onClick={() => setAdModalOpen(false)}
            >
              Cancelar
            </Button>
            <Button
              type="submit"
              variant="gradient"
              size="sm"
              loading={savingAd}
            >
              Salvar Aporte
            </Button>
          </div>
        </form>
      </ModalShell>

      {/* Modal: Confirmar exclusão de aporte */}
      <ModalShell
        open={Boolean(deletingAd)}
        onClose={() => !deletingAdBusy && setDeletingAd(null)}
        title="Excluir aporte de anúncio"
        subtitle={deletingAd?.plataforma}
        maxWidth="sm"
      >
        <div className="p-4 space-y-4">
          <p className="text-xs text-muted">
            Deseja excluir o aporte de{' '}
            <strong className="text-ink font-mono-num">
              {deletingAd ? formatBRL(deletingAd.valor) : ''}
            </strong>
            ?
          </p>
          <div className="flex items-center justify-end gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={deletingAdBusy}
              onClick={() => setDeletingAd(null)}
            >
              Cancelar
            </Button>
            <Button
              type="button"
              variant="danger"
              size="sm"
              loading={deletingAdBusy}
              onClick={() => void handleConfirmDeleteAd()}
            >
              Excluir
            </Button>
          </div>
        </div>
      </ModalShell>
      </div>
    </FullScreenDetailOverlay>
  );
};
