import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  Award,
  BarChart3,
  Calendar,
  Check,
  CheckCircle2,
  Copy,
  Edit2,
  FileText,
  Megaphone,
  Plus,
  RefreshCw,
  ShoppingBag,
  Trash2,
  TrendingUp,
  Upload,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import toast from 'react-hot-toast';
import {
  createVendedorAnuncio,
  currentMonthISO,
  deleteVendedorAnuncio,
  excluirComissaoFaixa,
  fetchActiveSellers,
  fetchComissaoFaixas,
  fetchFinanceiroComissoesSemanal,
  fetchFinanceiroRoiVendedores,
  fetchVendedorAnuncios,
  formatMonthLabel,
  formatTierRangeLabel,
  formatWeeklyCycleRange,
  getThursdayCycleRange,
  isCurrentWeeklyCycle,
  isCycleClosed,
  registrarPagamentoComissao,
  resolveSellerTier,
  salvarComissaoFaixa,
  uploadCommissionReceipt,
} from '../lib/commissionApi';
import { formatBRL, formatShortDate, todayISO } from '../lib/format';
import {
  ComissaoFaixa,
  FinanceiroComissaoSemanal,
  FinanceiroRoiVendedor,
  VendedorAnuncio,
} from '../types/gema';
import { SupabaseErrorAlert, SupabaseErrorState } from './SupabaseErrorAlert';
import { GemaCard, StatCard } from './ui/Card';
import { Button } from './ui/Button';
import { Badge } from './ui/Badge';
import { ModalShell } from './ui/Modal';
import { EmptyState } from './ui/EmptyState';
import { SkeletonBlock } from './ui/Skeleton';

interface FinanceCommissionsTabProps {
  refreshTrigger: number;
  onCommissionChanged?: () => void;
}

interface CycleOption {
  ciclo_chave: string;
  ciclo_inicio: string;
  ciclo_fim: string;
  label: string;
  isCurrent: boolean;
  isClosed: boolean;
  saldoPendenteTotal: number;
}

export const FinanceCommissionsTab: React.FC<FinanceCommissionsTabProps> = ({
  refreshTrigger,
  onCommissionChanged,
}) => {
  const [allRows, setAllRows] = useState<FinanceiroComissaoSemanal[]>([]);
  const [selectedCicloChave, setSelectedCicloChave] = useState<string>('');
  const [faixas, setFaixas] = useState<ComissaoFaixa[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<SupabaseErrorState | null>(null);
  const [copiedPixId, setCopiedPixId] = useState<string | null>(null);

  // Add / Edit Tier Modal
  const [isTierModalOpen, setIsTierModalOpen] = useState(false);
  const [editingFaixa, setEditingFaixa] = useState<ComissaoFaixa | null>(null);
  const [qtdMinInput, setQtdMinInput] = useState('1');
  const [qtdMaxInput, setQtdMaxInput] = useState('10');
  const [semLimite, setSemLimite] = useState(false);
  const [valorPorPedidoInput, setValorPorPedidoInput] = useState('');
  const [savingTier, setSavingTier] = useState(false);
  const [tierModalError, setTierModalError] = useState<SupabaseErrorState | null>(null);

  // Delete Tier Confirmation Modal
  const [deletingFaixa, setDeletingFaixa] = useState<ComissaoFaixa | null>(null);
  const [deleting, setDeleting] = useState(false);

  // Payout & Receipt Modal
  const [payoutTarget, setPayoutTarget] = useState<FinanceiroComissaoSemanal | null>(null);
  const [payoutValor, setPayoutValor] = useState('');
  const [payoutObs, setPayoutObs] = useState('');
  const [payoutFile, setPayoutFile] = useState<File | null>(null);
  const [paying, setPaying] = useState(false);
  const [payoutModalError, setPayoutModalError] = useState<SupabaseErrorState | null>(null);

  // Sponsored Ads & Seller ROI (Monthly)
  const [roiMesRef, setRoiMesRef] = useState<string>(() => currentMonthISO());
  const [activeSellers, setActiveSellers] = useState<Array<{ id: string; nome: string }>>([]);
  const [roiRows, setRoiRows] = useState<FinanceiroRoiVendedor[]>([]);
  const [aportes, setAportes] = useState<VendedorAnuncio[]>([]);
  const [anuncioSellerFilter, setAnuncioSellerFilter] = useState<string>('todos');
  const [roiLoading, setRoiLoading] = useState(false);
  const [roiWarning, setRoiWarning] = useState<SupabaseErrorState | null>(null);

  // New Ad Spend Modal
  const [isAdModalOpen, setIsAdModalOpen] = useState(false);
  const [adVendedorId, setAdVendedorId] = useState('');
  const [adValor, setAdValor] = useState('');
  const [adData, setAdData] = useState(() => todayISO());
  const [adPlataforma, setAdPlataforma] = useState('Meta / Instagram');
  const [adObs, setAdObs] = useState('');
  const [savingAd, setSavingAd] = useState(false);
  const [adModalError, setAdModalError] = useState<SupabaseErrorState | null>(null);

  // Delete Ad Spend Confirmation Modal
  const [deletingAporte, setDeletingAporte] = useState<VendedorAnuncio | null>(null);
  const [deletingAd, setDeletingAd] = useState(false);

  const loadRoiAndAds = useCallback(async (targetMesRef: string) => {
    setRoiLoading(true);
    setRoiWarning(null);
    const [sellersRes, roiRes, adsRes] = await Promise.all([
      fetchActiveSellers(),
      fetchFinanceiroRoiVendedores(targetMesRef),
      fetchVendedorAnuncios({ mesRef: targetMesRef }),
    ]);

    if (sellersRes.ok && sellersRes.data) {
      setActiveSellers(sellersRes.data);
    }

    if (roiRes.ok && roiRes.data) {
      setRoiRows(roiRes.data);
    } else if (roiRes.error) {
      setRoiRows([]);
      setRoiWarning(roiRes.error);
    }

    if (adsRes.ok && adsRes.data) {
      setAportes(adsRes.data);
    } else if (adsRes.error) {
      setAportes([]);
      setRoiWarning((prev) => prev || adsRes.error || null);
    }

    setRoiLoading(false);
  }, []);

  const loadCommissions = useCallback(async () => {
    setLoading(true);
    setError(null);
    const [rowsRes, faixasRes] = await Promise.all([
      fetchFinanceiroComissoesSemanal(),
      fetchComissaoFaixas(),
    ]);

    if (!rowsRes.ok && rowsRes.error) {
      setError(rowsRes.error);
      setLoading(false);
      return;
    }
    if (!faixasRes.ok && faixasRes.error) {
      setError(faixasRes.error);
      setLoading(false);
      return;
    }

    setAllRows(rowsRes.data || []);
    setFaixas(faixasRes.data || []);
    setLoading(false);
  }, []);

  useEffect(() => {
    loadCommissions();
  }, [loadCommissions, refreshTrigger]);

  useEffect(() => {
    loadRoiAndAds(roiMesRef);
  }, [loadRoiAndAds, roiMesRef, refreshTrigger]);

  const cycleOptions = useMemo<CycleOption[]>(() => {
    const map = new Map<string, CycleOption>();

    for (const row of allRows) {
      if (!row.ciclo_chave) continue;
      const existing = map.get(row.ciclo_chave);
      if (existing) {
        existing.saldoPendenteTotal += row.saldo_a_receber;
      } else {
        map.set(row.ciclo_chave, {
          ciclo_chave: row.ciclo_chave,
          ciclo_inicio: row.ciclo_inicio,
          ciclo_fim: row.ciclo_fim,
          label:
            row.ciclo_label ||
            formatWeeklyCycleRange(row.ciclo_inicio, row.ciclo_fim, row.ciclo_chave),
          isCurrent: isCurrentWeeklyCycle(row.ciclo_inicio, row.ciclo_fim),
          isClosed: isCycleClosed(row.ciclo_fim),
          saldoPendenteTotal: row.saldo_a_receber,
        });
      }
    }

    const list = Array.from(map.values()).sort((a, b) =>
      (b.ciclo_inicio || b.ciclo_chave).localeCompare(a.ciclo_inicio || a.ciclo_chave)
    );

    if (list.length === 0) {
      const fallback = getThursdayCycleRange();
      return [
        {
          ciclo_chave: fallback.inicio,
          ciclo_inicio: fallback.inicio,
          ciclo_fim: fallback.fim,
          label: fallback.label,
          isCurrent: true,
          isClosed: false,
          saldoPendenteTotal: 0,
        },
      ];
    }

    return list;
  }, [allRows]);

  useEffect(() => {
    if (cycleOptions.length === 0) return;
    if (
      selectedCicloChave &&
      cycleOptions.some((c) => c.ciclo_chave === selectedCicloChave)
    ) {
      return;
    }
    const current = cycleOptions.find((c) => c.isCurrent);
    setSelectedCicloChave((current || cycleOptions[0]).ciclo_chave);
  }, [cycleOptions, selectedCicloChave]);

  const activeCycle = useMemo(() => {
    return (
      cycleOptions.find((c) => c.ciclo_chave === selectedCicloChave) || cycleOptions[0]
    );
  }, [cycleOptions, selectedCicloChave]);

  const closedCycleWithPending = useMemo(() => {
    return (
      cycleOptions.find(
        (c) =>
          c.isClosed &&
          c.saldoPendenteTotal > 0.009 &&
          c.ciclo_chave !== activeCycle?.ciclo_chave
      ) || null
    );
  }, [cycleOptions, activeCycle?.ciclo_chave]);

  const sellersInCycle = useMemo(() => {
    if (!activeCycle) return [];
    return allRows.filter((r) => r.ciclo_chave === activeCycle.ciclo_chave);
  }, [allRows, activeCycle]);

  const roiBySeller = useMemo(() => {
    const map = new Map<string, FinanceiroRoiVendedor>();
    for (const r of roiRows) {
      if (r.vendedor_id) map.set(r.vendedor_id, r);
    }
    return map;
  }, [roiRows]);

  const sellerFilterOptions = useMemo(() => {
    const map = new Map<string, string>();
    for (const s of activeSellers) map.set(s.id, s.nome);
    for (const s of sellersInCycle) {
      if (!map.has(s.vendedor_id)) map.set(s.vendedor_id, s.vendedor_nome);
    }
    for (const a of aportes) {
      if (!map.has(a.vendedor_id)) map.set(a.vendedor_id, a.vendedor_nome);
    }
    return Array.from(map.entries())
      .map(([id, nome]) => ({ id, nome }))
      .sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'));
  }, [activeSellers, sellersInCycle, aportes]);

  const filteredAportes = useMemo(() => {
    if (anuncioSellerFilter === 'todos') return aportes;
    return aportes.filter((a) => a.vendedor_id === anuncioSellerFilter);
  }, [aportes, anuncioSellerFilter]);

  const totalAportesFiltrados = useMemo(() => {
    return filteredAportes.reduce((sum, item) => sum + (Number(item.valor) || 0), 0);
  }, [filteredAportes]);

  const totals = useMemo(() => {
    return sellersInCycle.reduce(
      (acc, row) => {
        if (row.vendedor_ativo) acc.ativos += 1;
        acc.volumeTotal += row.volume_total_vendas;
        acc.totalPedidos += row.total_pedidos;
        acc.pendentes += row.pedidos_pendentes;
        acc.emRota += row.pedidos_em_rota;
        acc.entregues += row.pedidos_entregues;
        acc.cancelados += row.pedidos_cancelados;
        acc.totalComissao += row.valor_comissao_total;
        acc.valorJaPago += row.valor_ja_pago;
        acc.saldoAPagar += row.saldo_a_receber;
        return acc;
      },
      {
        ativos: 0,
        volumeTotal: 0,
        totalPedidos: 0,
        pendentes: 0,
        emRota: 0,
        entregues: 0,
        cancelados: 0,
        totalComissao: 0,
        valorJaPago: 0,
        saldoAPagar: 0,
      }
    );
  }, [sellersInCycle]);

  const handleCopyPix = async (sellerId: string, pixKey: string) => {
    try {
      await navigator.clipboard.writeText(pixKey);
      setCopiedPixId(sellerId);
      toast.success('Chave Pix copiada!');
      setTimeout(() => {
        setCopiedPixId((prev) => (prev === sellerId ? null : prev));
      }, 2200);
    } catch {
      toast.error('Não foi possível copiar a chave Pix');
    }
  };

  const openPayoutModal = (seller: FinanceiroComissaoSemanal) => {
    const suggested =
      seller.saldo_a_receber > 0
        ? seller.saldo_a_receber
        : seller.valor_comissao_total;
    setPayoutTarget(seller);
    setPayoutValor(suggested > 0 ? suggested.toFixed(2) : '');
    setPayoutObs('Pix pago sexta-feira');
    setPayoutFile(null);
    setPayoutModalError(null);
  };

  const handleConfirmPayout = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!payoutTarget) return;

    const numericValor = Number(String(payoutValor).replace(',', '.'));
    if (Number.isNaN(numericValor) || numericValor <= 0) {
      toast.error('Informe um valor pago maior que zero');
      return;
    }

    setPaying(true);
    setPayoutModalError(null);

    let comprovanteUrl: string | null = null;
    let comprovanteNome: string | null = null;

    if (payoutFile) {
      const uploadRes = await uploadCommissionReceipt({
        file: payoutFile,
        vendedorId: payoutTarget.vendedor_id,
        cicloChave: payoutTarget.ciclo_chave,
      });

      if (!uploadRes.ok || !uploadRes.data) {
        setPaying(false);
        if (uploadRes.error) setPayoutModalError(uploadRes.error);
        return;
      }

      comprovanteUrl = uploadRes.data.url;
      comprovanteNome = uploadRes.data.name;
    }

    const payRes = await registrarPagamentoComissao({
      vendedorId: payoutTarget.vendedor_id,
      cicloChave: payoutTarget.ciclo_chave,
      valorPago: numericValor,
      comprovanteUrl,
      comprovanteNome,
      observacao: payoutObs.trim() || null,
    });

    setPaying(false);

    if (!payRes.ok) {
      if (payRes.error) setPayoutModalError(payRes.error);
      return;
    }

    toast.success(
      `Pagamento de ${formatBRL(numericValor)} registrado para ${payoutTarget.vendedor_nome}!`
    );
    setPayoutTarget(null);
    setPayoutFile(null);
    await loadCommissions();
    onCommissionChanged?.();
  };

  const openCreateTier = () => {
    const lastTier = faixas[faixas.length - 1];
    const suggestedMin = lastTier
      ? lastTier.qtd_max !== null
        ? lastTier.qtd_max + 1
        : lastTier.qtd_min + 10
      : 1;
    setEditingFaixa(null);
    setQtdMinInput(String(suggestedMin));
    setQtdMaxInput(String(suggestedMin + 9));
    setSemLimite(false);
    setValorPorPedidoInput('');
    setTierModalError(null);
    setIsTierModalOpen(true);
  };

  const openEditTier = (faixa: ComissaoFaixa) => {
    setEditingFaixa(faixa);
    setQtdMinInput(String(faixa.qtd_min));
    const isUnlimited = faixa.qtd_max === null || faixa.qtd_max === undefined;
    setSemLimite(isUnlimited);
    setQtdMaxInput(isUnlimited ? '' : String(faixa.qtd_max));
    setValorPorPedidoInput(String(faixa.valor_por_pedido));
    setTierModalError(null);
    setIsTierModalOpen(true);
  };

  const handleSaveTier = async (e: React.FormEvent) => {
    e.preventDefault();
    const min = parseInt(qtdMinInput, 10);
    const max = semLimite ? null : parseInt(qtdMaxInput, 10);
    const valor = Number(String(valorPorPedidoInput).replace(',', '.'));

    if (Number.isNaN(min) || min < 0) {
      toast.error('Informe uma quantidade mínima válida (0 ou maior)');
      return;
    }
    if (!semLimite) {
      if (max === null || Number.isNaN(max) || max < min) {
        toast.error('A quantidade máxima deve ser maior ou igual à quantidade mínima');
        return;
      }
    }
    if (Number.isNaN(valor) || valor < 0) {
      toast.error('Informe um valor por pedido válido');
      return;
    }

    setSavingTier(true);
    setTierModalError(null);
    const res = await salvarComissaoFaixa({
      id: editingFaixa?.id ?? null,
      qtdMin: min,
      qtdMax: semLimite ? null : max,
      valorPorPedido: Number(valor.toFixed(2)),
    });
    setSavingTier(false);

    if (!res.ok) {
      if (res.error) setTierModalError(res.error);
      return;
    }

    toast.success(
      editingFaixa ? 'Faixa de comissão atualizada!' : 'Faixa de comissão criada!'
    );
    setIsTierModalOpen(false);
    await loadCommissions();
    onCommissionChanged?.();
  };

  const handleConfirmDeleteTier = async () => {
    if (!deletingFaixa) return;
    setDeleting(true);
    const res = await excluirComissaoFaixa(deletingFaixa.id);
    setDeleting(false);

    if (!res.ok) {
      if (res.error) setError(res.error);
      setDeletingFaixa(null);
      return;
    }

    toast.success('Faixa removida');
    setDeletingFaixa(null);
    await loadCommissions();
    onCommissionChanged?.();
  };

  const openAdSpendModal = () => {
    const defaultSellerId = activeSellers[0]?.id || sellersInCycle[0]?.vendedor_id || '';
    setAdVendedorId(defaultSellerId);
    setAdValor('');
    setAdData(todayISO());
    setAdPlataforma('Meta / Instagram');
    setAdObs('');
    setAdModalError(null);
    setIsAdModalOpen(true);
  };

  const handleSaveAdSpend = async (e: React.FormEvent) => {
    e.preventDefault();
    const sellerObj =
      activeSellers.find((s) => s.id === adVendedorId) ||
      sellerFilterOptions.find((s) => s.id === adVendedorId);
    if (!sellerObj) {
      toast.error('Selecione o vendedor patrocinado');
      return;
    }

    const numericValor = Number(String(adValor).replace(',', '.'));
    if (Number.isNaN(numericValor) || numericValor <= 0) {
      toast.error('Informe um valor de aporte maior que zero');
      return;
    }

    setSavingAd(true);
    setAdModalError(null);
    const res = await createVendedorAnuncio({
      vendedorId: sellerObj.id,
      vendedorNome: sellerObj.nome,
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

    toast.success(
      `Aporte de ${formatBRL(numericValor)} lançado para ${sellerObj.nome}!`
    );
    setIsAdModalOpen(false);
    const aporteMes = (adData || todayISO()).slice(0, 7);
    if (aporteMes && aporteMes !== roiMesRef) {
      setRoiMesRef(aporteMes);
    } else {
      await loadRoiAndAds(roiMesRef);
    }
    onCommissionChanged?.();
  };

  const handleConfirmDeleteAporte = async () => {
    if (!deletingAporte) return;
    setDeletingAd(true);
    const res = await deleteVendedorAnuncio(deletingAporte.id);
    setDeletingAd(false);

    if (!res.ok) {
      if (res.error) setRoiWarning(res.error);
      setDeletingAporte(null);
      return;
    }

    toast.success('Aporte de anúncio excluído');
    setDeletingAporte(null);
    await loadRoiAndAds(roiMesRef);
    onCommissionChanged?.();
  };

  const handleRefreshAll = async () => {
    await Promise.all([loadCommissions(), loadRoiAndAds(roiMesRef)]);
  };

  return (
    <div className="w-full max-w-full min-w-0 space-y-6">
      {/* Cycle Header + Selector */}
      <GemaCard padding="sm" className="w-full max-w-full space-y-3">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="flex items-start sm:items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-primary-soft text-primary flex items-center justify-center shrink-0">
              <Calendar className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <p className="text-xs font-semibold text-muted">
                  Ciclo Semanal de Comissões (Qui → Qua)
                </p>
                {activeCycle && (
                  <Badge
                    tone={
                      activeCycle.isCurrent
                        ? 'purple'
                        : activeCycle.isClosed && totals.saldoAPagar > 0.009
                          ? 'warning'
                          : 'success'
                    }
                  >
                    {activeCycle.isCurrent
                      ? 'Ciclo Atual'
                      : activeCycle.isClosed && totals.saldoAPagar > 0.009
                        ? 'Fechado · Aguardando Sexta'
                        : 'Ciclo Quitado'}
                  </Badge>
                )}
              </div>
              <p className="font-display text-base font-bold text-ink truncate mt-0.5">
                {activeCycle?.label || getThursdayCycleRange().label}
              </p>
              <p className="text-[11px] text-muted">
                Quinta-feira (00:00) até Quarta-feira (23:59) · Conferência na Quinta ·
                Pagamento toda Sexta-feira via Pix
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <Button
              type="button"
              size="sm"
              variant="gradient"
              onClick={openAdSpendModal}
              leftIcon={<Megaphone className="w-4 h-4" />}
              className="min-h-[44px] w-full sm:w-auto"
            >
              + Lançar Aporte de Anúncio
            </Button>

            <select
              value={activeCycle?.ciclo_chave || ''}
              onChange={(e) => setSelectedCicloChave(e.target.value)}
              aria-label="Selecionar ciclo semanal de comissões"
              className="w-full sm:w-auto max-w-full min-w-0 min-h-[44px] px-3.5 py-2 bg-surface-2 border border-border rounded-xl text-sm font-semibold text-ink outline-none focus:border-primary"
            >
              {cycleOptions.map((c) => (
                <option key={c.ciclo_chave} value={c.ciclo_chave}>
                  {c.label}
                  {c.isCurrent
                    ? ' (Atual)'
                    : c.isClosed && c.saldoPendenteTotal > 0.009
                      ? ` (A pagar: ${formatBRL(c.saldoPendenteTotal)})`
                      : ''}
                </option>
              ))}
            </select>

            <Button
              size="sm"
              variant="outline"
              onClick={handleRefreshAll}
              leftIcon={<RefreshCw className="w-3.5 h-3.5" />}
              className="min-h-[44px]"
            >
              Atualizar
            </Button>
          </div>
        </div>

        {/* Month Reference Bar for ROI & Sponsored Ads */}
        <div className="pt-2.5 border-t border-border flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
          <div className="flex items-center gap-2 min-w-0">
            <BarChart3 className="w-4 h-4 text-primary shrink-0" />
            <span className="text-xs font-semibold text-ink">
              Mês de referência do ROI &amp; Anúncios:
            </span>
            <span className="text-xs font-bold text-primary">
              {formatMonthLabel(roiMesRef)}
            </span>
          </div>
          <div className="flex items-center gap-2">
            <label
              htmlFor="roi-mes-ref"
              className="text-[11px] font-semibold text-muted whitespace-nowrap"
            >
              Mês ROI:
            </label>
            <input
              id="roi-mes-ref"
              type="month"
              value={roiMesRef}
              onChange={(e) => {
                if (e.target.value) setRoiMesRef(e.target.value);
              }}
              className="min-h-[40px] px-3 py-1.5 bg-surface-2 border border-border rounded-xl text-xs font-mono-num font-semibold text-ink outline-none focus:border-primary"
            />
          </div>
        </div>

        {closedCycleWithPending && (
          <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/60 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
            <div className="flex items-start sm:items-center gap-2 min-w-0">
              <AlertCircle className="w-4 h-4 text-amber-700 dark:text-amber-300 shrink-0 mt-0.5 sm:mt-0" />
              <p className="text-xs font-medium text-amber-950 dark:text-amber-200">
                Ciclo fechado{' '}
                <strong className="font-bold">{closedCycleWithPending.label}</strong>{' '}
                aguarda pagamento na Sexta:{' '}
                <strong className="font-mono-num">
                  {formatBRL(closedCycleWithPending.saldoPendenteTotal)}
                </strong>
              </p>
            </div>
            <button
              type="button"
              onClick={() => setSelectedCicloChave(closedCycleWithPending.ciclo_chave)}
              className="min-h-[38px] px-3.5 rounded-xl bg-amber-900 hover:bg-amber-950 dark:bg-amber-500 dark:text-slate-950 text-white text-xs font-bold cursor-pointer whitespace-nowrap shrink-0 self-start sm:self-center"
            >
              Abrir Ciclo Fechado
            </button>
          </div>
        )}
      </GemaCard>

      <SupabaseErrorAlert error={error} onDismiss={() => setError(null)} />
      <SupabaseErrorAlert error={roiWarning} onDismiss={() => setRoiWarning(null)} />

      {/* 5 Top Summary Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3.5">
        <StatCard
          label="Total em Vendas (Ciclo)"
          value={loading ? '—' : formatBRL(totals.volumeTotal)}
          helper={activeCycle?.label || 'Ciclo semanal'}
          icon={<TrendingUp className="w-5 h-5" />}
          tone="purple"
        />

        <StatCard
          label="Total em Pedidos"
          value={loading ? '—' : String(totals.totalPedidos)}
          helper={`${totals.pendentes} pendentes · ${totals.emRota} em rota`}
          icon={<ShoppingBag className="w-5 h-5" />}
          tone="warning"
        />

        <StatCard
          label="Pedidos Entregues"
          value={loading ? '—' : String(totals.entregues)}
          helper={`${totals.cancelados} cancelados no ciclo`}
          icon={<CheckCircle2 className="w-5 h-5" />}
          tone="success"
        />

        <StatCard
          gradient
          label="Comissão Total a Pagar"
          value={loading ? '—' : formatBRL(totals.saldoAPagar)}
          helper={`Gerado: ${formatBRL(totals.totalComissao)} · Pago: ${formatBRL(
            totals.valorJaPago
          )}`}
          icon={<Wallet className="w-5 h-5" />}
          actionHint="Pix Sexta-feira"
        />

        <StatCard
          label="Vendedores Ativos"
          value={loading ? '—' : String(totals.ativos)}
          helper={`${sellersInCycle.length} ${
            sellersInCycle.length === 1 ? 'vendedor no ciclo' : 'vendedores no ciclo'
          }`}
          icon={<Users className="w-5 h-5" />}
          tone="purple"
        />
      </div>

      {/* Individual Seller Cards */}
      <div className="space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <h2 className="font-display text-lg sm:text-xl font-bold text-ink">
              Vendedores &amp; Pagamentos da Semana
            </h2>
            <p className="text-xs text-muted mt-0.5">
              Apenas vendedores ativos/comercial (entregadores não participam). Confira
              entregas, chave Pix e registre o comprovante de pagamento em{' '}
              <strong className="text-ink">{activeCycle?.label}</strong>.
            </p>
          </div>
          <Badge tone="purple">{sellersInCycle.length} vendedores</Badge>
        </div>

        {loading ? (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {[1, 2].map((i) => (
              <GemaCard key={i} padding="md">
                <SkeletonBlock className="h-56 w-full rounded-2xl" />
              </GemaCard>
            ))}
          </div>
        ) : sellersInCycle.length === 0 ? (
          <GemaCard padding="md">
            <EmptyState
              icon={<Users className="w-6 h-6" />}
              title="Nenhum vendedor encontrado para este ciclo"
              description="Cadastre vendedores em Equipe e Auditoria ou selecione outro ciclo semanal."
            />
          </GemaCard>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {sellersInCycle.map((s) => {
              const tierInfo = resolveSellerTier(s.pedidos_entregues, faixas, s);
              const inProgressCount = s.pedidos_pendentes + s.pedidos_em_rota;
              const faixaLabel = s.faixa_descricao?.trim() || tierInfo.rangeLabel;
              const hasBalanceToPay = s.saldo_a_receber > 0.009;
              const isFullyPaid =
                s.valor_comissao_total > 0 && s.saldo_a_receber <= 0.009;

              return (
                <GemaCard
                  key={`${s.vendedor_id}-${s.ciclo_chave}`}
                  padding="md"
                  className="w-full max-w-full min-w-0 flex flex-col justify-between gap-4"
                >
                  {/* Header: Seller Name + Status Badge + Tier */}
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0 space-y-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <h3 className="font-display text-lg font-bold text-ink truncate">
                          {s.vendedor_nome}
                        </h3>
                        <Badge tone={s.vendedor_ativo ? 'success' : 'neutral'}>
                          {s.vendedor_ativo ? 'Ativo' : 'Inativo'}
                        </Badge>
                        {isFullyPaid && <Badge tone="success">Ciclo Quitado</Badge>}
                      </div>
                      <p className="text-xs text-muted">
                        Faixa no ciclo:{' '}
                        <strong className="text-ink">{faixaLabel}</strong> ·{' '}
                        <strong className="font-mono-num text-primary">
                          {formatBRL(s.valor_por_pedido)} / pedido
                        </strong>
                      </p>
                    </div>

                    <Badge
                      tone={tierInfo.currentTier || s.faixa_descricao ? 'purple' : 'neutral'}
                    >
                      {formatBRL(s.valor_por_pedido)}/ped
                    </Badge>
                  </div>

                  {/* Operational Metrics Grid */}
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                    <div className="p-2.5 rounded-2xl bg-emerald-50/70 dark:bg-emerald-950/30 border border-emerald-200/80 dark:border-emerald-800/50">
                      <span className="block text-[11px] font-medium text-emerald-900 dark:text-emerald-300">
                        Entregues
                      </span>
                      <strong className="font-mono-num text-lg font-bold text-emerald-700 dark:text-emerald-300 mt-0.5 block">
                        {s.pedidos_entregues}
                      </strong>
                    </div>

                    <div className="p-2.5 rounded-2xl bg-amber-50/70 dark:bg-amber-950/30 border border-amber-200/80 dark:border-amber-800/50">
                      <span className="block text-[11px] font-medium text-amber-900 dark:text-amber-300">
                        Pend. / Em Rota
                      </span>
                      <strong className="font-mono-num text-lg font-bold text-amber-700 dark:text-amber-300 mt-0.5 block">
                        {inProgressCount}
                      </strong>
                      <span className="text-[10px] text-amber-800/80 dark:text-amber-300/75 tabular-nums">
                        {s.pedidos_pendentes}p · {s.pedidos_em_rota}r
                      </span>
                    </div>

                    <div className="p-2.5 rounded-2xl bg-rose-50/60 dark:bg-rose-950/25 border border-rose-200/70 dark:border-rose-900/50">
                      <span className="block text-[11px] font-medium text-rose-800 dark:text-rose-300">
                        Cancelados
                      </span>
                      <strong className="font-mono-num text-lg font-bold text-rose-700 dark:text-rose-300 mt-0.5 block">
                        {s.pedidos_cancelados}
                      </strong>
                    </div>

                    <div className="p-2.5 rounded-2xl bg-surface-2 border border-border">
                      <span className="block text-[11px] font-medium text-muted">
                        Pedidos no Ciclo
                      </span>
                      <strong className="font-mono-num text-base font-bold text-ink mt-0.5 block">
                        {s.total_pedidos}
                      </strong>
                    </div>

                    <div className="col-span-2 p-2.5 rounded-2xl bg-surface-2 border border-border">
                      <span className="block text-[11px] font-medium text-muted">
                        Volume Vendido no Ciclo
                      </span>
                      <strong className="font-mono-num text-base font-bold text-ink mt-0.5 block truncate">
                        {formatBRL(s.volume_total_vendas)}
                      </strong>
                    </div>
                  </div>

                  {/* Pix Key Block */}
                  <div className="p-3 rounded-2xl bg-surface-2 border border-border flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                    <div className="min-w-0">
                      <span className="block text-[10px] font-bold uppercase tracking-wider text-muted">
                        Chave Pix para Pagamento{' '}
                        {s.tipo_chave_pix ? `(${s.tipo_chave_pix})` : ''}
                      </span>
                      {s.chave_pix ? (
                        <p className="font-mono-num text-sm font-bold text-ink truncate mt-0.5">
                          {s.chave_pix}
                        </p>
                      ) : (
                        <p className="text-xs font-medium text-amber-700 dark:text-amber-300 mt-0.5">
                          Vendedor ainda não cadastrou chave Pix
                        </p>
                      )}
                    </div>

                    {s.chave_pix && (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => handleCopyPix(s.vendedor_id, s.chave_pix!)}
                        leftIcon={
                          copiedPixId === s.vendedor_id ? (
                            <Check className="w-3.5 h-3.5 text-emerald-600" />
                          ) : (
                            <Copy className="w-3.5 h-3.5 text-primary" />
                          )
                        }
                        className="min-h-[40px] shrink-0 self-start sm:self-center"
                      >
                        {copiedPixId === s.vendedor_id ? 'Copiada!' : 'Copiar Pix'}
                      </Button>
                    )}
                  </div>

                  {/* Financial Settlement Strip */}
                  <div className="p-3.5 rounded-2xl bg-emerald-50 dark:bg-emerald-950/35 border border-emerald-200 dark:border-emerald-800/60 space-y-3">
                    <div className="grid grid-cols-3 gap-2">
                      <div className="min-w-0">
                        <span className="block text-[10px] font-semibold uppercase tracking-wider text-emerald-900/80 dark:text-emerald-300/80">
                          Comissão Gerada
                        </span>
                        <strong className="font-mono-num text-sm font-bold text-ink mt-0.5 block truncate">
                          {formatBRL(s.valor_comissao_total)}
                        </strong>
                      </div>
                      <div className="min-w-0">
                        <span className="block text-[10px] font-semibold uppercase tracking-wider text-emerald-900/80 dark:text-emerald-300/80">
                          Já Pago
                        </span>
                        <strong className="font-mono-num text-sm font-bold text-emerald-700 dark:text-emerald-300 mt-0.5 block truncate">
                          {formatBRL(s.valor_ja_pago)}
                        </strong>
                      </div>
                      <div className="min-w-0 text-right">
                        <span className="block text-[10px] font-bold uppercase tracking-wider text-emerald-900 dark:text-emerald-200">
                          Saldo a Pagar
                        </span>
                        <strong
                          className={`font-mono-num text-lg sm:text-xl font-extrabold mt-0.5 block truncate ${
                            hasBalanceToPay
                              ? 'text-emerald-700 dark:text-emerald-300'
                              : 'text-muted'
                          }`}
                        >
                          {formatBRL(s.saldo_a_receber)}
                        </strong>
                      </div>
                    </div>

                    <Button
                      type="button"
                      variant={hasBalanceToPay ? 'gradient' : 'outline'}
                      onClick={() => openPayoutModal(s)}
                      className="w-full min-h-[44px]"
                    >
                      {hasBalanceToPay
                        ? '💸 Pagar Comissão & Enviar Comprovante'
                        : 'Registrar Novo Pagamento / Comprovante'}
                    </Button>
                  </div>

                  {/* Sponsored Ads Performance & ROI Section */}
                  {(() => {
                    const roi = roiBySeller.get(s.vendedor_id);
                    const investido = roi?.total_investido_anuncios ?? 0;
                    const qtdAportes = roi?.qtd_aportes ?? 0;
                    const cpa = roi?.custo_por_pedido_anuncio ?? 0;
                    const comissaoMes = roi?.total_comissao ?? 0;
                    const lucroLiquido = roi?.lucro_liquido_vendedor ?? 0;
                    const isViable = lucroLiquido >= 0;

                    return (
                      <div className="pt-3.5 border-t border-border space-y-2.5">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="min-w-0">
                            <p className="text-xs font-bold text-ink flex items-center gap-1.5">
                              <span>📊 Desempenho &amp; Retorno sobre Anúncios</span>
                            </p>
                            <span className="text-[11px] text-muted">
                              Consolidado de {formatMonthLabel(roiMesRef)}
                            </span>
                          </div>
                          <Badge tone={isViable ? 'success' : 'danger'}>
                            {isViable ? '✅ Viável / Lucrativo' : '⚠️ Atenção / Prejuízo'}
                          </Badge>
                        </div>

                        <div className="grid grid-cols-2 gap-2">
                          <div className="p-2.5 rounded-2xl bg-surface-2 border border-border min-w-0">
                            <span className="block text-[11px] font-medium text-muted">
                              Investido em Anúncios
                            </span>
                            <strong className="font-mono-num text-sm font-bold text-ink mt-0.5 block truncate">
                              {roiLoading && !roi ? '—' : formatBRL(investido)}
                            </strong>
                            <span className="text-[10px] text-muted tabular-nums">
                              em {qtdAportes} {qtdAportes === 1 ? 'aporte' : 'aportes'}
                            </span>
                          </div>

                          <div className="p-2.5 rounded-2xl bg-surface-2 border border-border min-w-0">
                            <span className="block text-[11px] font-medium text-muted">
                              Custo por Venda (CPA)
                            </span>
                            <strong className="font-mono-num text-sm font-bold text-ink mt-0.5 block truncate">
                              {roiLoading && !roi ? '—' : formatBRL(cpa)}
                            </strong>
                            <span className="text-[10px] text-muted">
                              / pedido entregue
                            </span>
                          </div>

                          <div className="p-2.5 rounded-2xl bg-surface-2 border border-border min-w-0">
                            <span className="block text-[11px] font-medium text-muted">
                              Comissão Gerada (Mês)
                            </span>
                            <strong className="font-mono-num text-sm font-bold text-ink mt-0.5 block truncate">
                              {roiLoading && !roi ? '—' : formatBRL(comissaoMes)}
                            </strong>
                          </div>

                          <div
                            className={`p-2.5 rounded-2xl border min-w-0 ${
                              isViable
                                ? 'bg-emerald-50/75 dark:bg-emerald-950/35 border-emerald-200 dark:border-emerald-800/60'
                                : 'bg-rose-50/75 dark:bg-rose-950/35 border-rose-200 dark:border-rose-800/60'
                            }`}
                          >
                            <span
                              className={`block text-[11px] font-semibold ${
                                isViable
                                  ? 'text-emerald-900 dark:text-emerald-300'
                                  : 'text-rose-900 dark:text-rose-300'
                              }`}
                            >
                              Lucro Líquido Real
                            </span>
                            <strong
                              className={`font-mono-num text-base font-extrabold mt-0.5 block truncate ${
                                isViable
                                  ? 'text-emerald-700 dark:text-emerald-300'
                                  : 'text-rose-700 dark:text-rose-300'
                              }`}
                            >
                              {roiLoading && !roi ? '—' : formatBRL(lucroLiquido)}
                            </strong>
                          </div>
                        </div>
                      </div>
                    );
                  })()}
                </GemaCard>
              );
            })}
          </div>
        )}
      </div>

      {/* Sponsored Ad Spend History */}
      <GemaCard padding="none" className="w-full max-w-full overflow-hidden">
        <div className="px-5 py-4 border-b border-border flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <Megaphone className="w-4 h-4 text-primary shrink-0" />
              <h2 className="font-display text-base sm:text-lg font-bold text-ink">
                Histórico de Aportes de Anúncios
              </h2>
              <Badge tone="purple" className="tabular-nums">
                {filteredAportes.length}{' '}
                {filteredAportes.length === 1 ? 'aporte' : 'aportes'} ·{' '}
                {formatBRL(totalAportesFiltrados)}
              </Badge>
            </div>
            <p className="text-xs text-muted mt-0.5">
              Aportes lançados debitam automaticamente da Conta Mercadorias no extrato
              financeiro.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <select
              value={anuncioSellerFilter}
              onChange={(e) => setAnuncioSellerFilter(e.target.value)}
              aria-label="Filtrar aportes por vendedor"
              className="w-full sm:w-auto min-w-0 min-h-[42px] px-3 py-2 bg-surface-2 border border-border rounded-xl text-xs font-semibold text-ink outline-none focus:border-primary"
            >
              <option value="todos">Todos os vendedores</option>
              {sellerFilterOptions.map((opt) => (
                <option key={opt.id} value={opt.id}>
                  {opt.nome}
                </option>
              ))}
            </select>

            <input
              type="month"
              aria-label="Filtrar aportes por mês"
              value={roiMesRef}
              onChange={(e) => {
                if (e.target.value) setRoiMesRef(e.target.value);
              }}
              className="w-full sm:w-auto min-w-0 min-h-[42px] px-3 py-2 bg-surface-2 border border-border rounded-xl text-xs font-mono-num font-semibold text-ink outline-none focus:border-primary"
            />

            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={openAdSpendModal}
              leftIcon={<Plus className="w-3.5 h-3.5 text-primary" />}
              className="min-h-[42px]"
            >
              Novo Aporte
            </Button>
          </div>
        </div>

        {roiLoading ? (
          <div className="p-4 space-y-2">
            {[1, 2].map((i) => (
              <SkeletonBlock key={i} className="h-14 w-full rounded-xl" />
            ))}
          </div>
        ) : filteredAportes.length === 0 ? (
          <div className="p-6">
            <EmptyState
              icon={<Megaphone className="w-6 h-6" />}
              title="Nenhum aporte de anúncio neste período"
              description='Clique em "+ Lançar Aporte de Anúncio" para registrar investimentos patrocinados por vendedor.'
            />
          </div>
        ) : (
          <ul className="divide-y divide-border">
            {filteredAportes.map((aporte) => (
              <li
                key={aporte.id}
                className="px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-surface-2/40 transition-colors"
              >
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono-num text-xs font-bold text-primary bg-primary-soft px-2 py-0.5 rounded-lg">
                      {formatShortDate(aporte.data_aporte)}
                    </span>
                    <strong className="text-sm font-bold text-ink truncate">
                      {aporte.vendedor_nome}
                    </strong>
                    <Badge tone="neutral">{aporte.plataforma}</Badge>
                  </div>
                  {aporte.observacao && (
                    <p className="text-xs text-muted break-words">{aporte.observacao}</p>
                  )}
                </div>

                <div className="flex items-center justify-between sm:justify-end gap-3 shrink-0">
                  <strong className="font-mono-num text-base font-extrabold text-rose-600 dark:text-rose-400">
                    -{formatBRL(aporte.valor)}
                  </strong>
                  <button
                    type="button"
                    onClick={() => setDeletingAporte(aporte)}
                    aria-label={`Excluir aporte de ${aporte.vendedor_nome} em ${formatShortDate(
                      aporte.data_aporte
                    )}`}
                    className="min-h-[40px] min-w-[40px] px-2.5 rounded-xl border border-rose-200 dark:border-rose-800/60 bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300 hover:bg-rose-100 dark:hover:bg-rose-900/50 inline-flex items-center justify-center cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </GemaCard>

      {/* Editable Tiers Table */}
      <GemaCard padding="none" className="w-full max-w-full overflow-hidden">
        <div className="px-5 py-4 border-b border-border flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <Award className="w-4 h-4 text-primary shrink-0" />
              <h2 className="font-display text-base sm:text-lg font-bold text-ink">
                Tabela de Remuneração por Faixa de Pedidos
              </h2>
            </div>
            <p className="text-xs text-muted mt-0.5">
              Defina quantos pedidos entregues no ciclo semanal (Qui → Qua) ativam cada
              valor por pedido. Alterações recalculam todas as comissões automaticamente.
            </p>
          </div>

          <Button
            variant="gradient"
            size="sm"
            onClick={openCreateTier}
            leftIcon={<Plus className="w-4 h-4" />}
            className="self-start sm:self-auto shrink-0 min-h-[42px]"
          >
            Nova Faixa
          </Button>
        </div>

        {loading ? (
          <div className="p-4 space-y-2">
            {[1, 2].map((i) => (
              <SkeletonBlock key={i} className="h-14 w-full rounded-xl" />
            ))}
          </div>
        ) : faixas.length === 0 ? (
          <div className="p-6">
            <EmptyState
              icon={<Award className="w-6 h-6" />}
              title="Nenhuma faixa de comissão configurada"
              description='Toque em "Nova Faixa" para cadastrar a primeira regra de remuneração por pedido entregue.'
            />
          </div>
        ) : (
          <ul className="divide-y divide-border">
            {faixas.map((faixa, idx) => (
              <li
                key={faixa.id}
                className="px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-surface-2/40 transition-colors"
              >
                <div className="flex flex-wrap items-center gap-2.5 min-w-0">
                  <span className="w-7 h-7 rounded-xl bg-primary-soft text-primary font-mono-num text-xs font-bold flex items-center justify-center shrink-0">
                    {idx + 1}
                  </span>
                  <div className="min-w-0">
                    <p className="text-sm font-bold text-ink">
                      {formatTierRangeLabel(faixa)}
                    </p>
                    <p className="text-xs text-muted">
                      Mínimo: <strong className="text-ink">{faixa.qtd_min}</strong> ·{' '}
                      Máximo:{' '}
                      <strong className="text-ink">
                        {faixa.qtd_max === null ? 'Sem limite (ou mais)' : faixa.qtd_max}
                      </strong>
                    </p>
                  </div>
                </div>

                <div className="flex items-center justify-between sm:justify-end gap-3 shrink-0">
                  <div className="text-left sm:text-right">
                    <span className="block text-[10px] font-semibold uppercase tracking-wider text-muted">
                      Valor por Pedido
                    </span>
                    <strong className="font-mono-num text-base font-extrabold text-emerald-600 dark:text-emerald-400">
                      {formatBRL(faixa.valor_por_pedido)}
                    </strong>
                  </div>

                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => openEditTier(faixa)}
                      className="min-h-[40px] px-3 rounded-xl border border-border bg-surface text-xs font-semibold text-ink hover:bg-surface-2 inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <Edit2 className="w-3.5 h-3.5 text-primary" />
                      Editar
                    </button>
                    <button
                      type="button"
                      onClick={() => setDeletingFaixa(faixa)}
                      aria-label={`Excluir faixa ${formatTierRangeLabel(faixa)}`}
                      className="min-h-[40px] min-w-[40px] px-2.5 rounded-xl border border-rose-200 dark:border-rose-800/60 bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300 hover:bg-rose-100 dark:hover:bg-rose-900/50 inline-flex items-center justify-center cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              </li>
            ))}
          </ul>
        )}
      </GemaCard>

      {/* Modal: Pagar Comissão & Enviar Comprovante */}
      <ModalShell
        open={Boolean(payoutTarget)}
        onClose={() => !paying && setPayoutTarget(null)}
        title="Pagar Comissão & Enviar Comprovante"
        subtitle={
          payoutTarget
            ? `${payoutTarget.vendedor_nome} · ${payoutTarget.ciclo_label}`
            : undefined
        }
        icon={<Wallet className="w-5 h-5" />}
        headerTone="gradient"
        maxWidth="md"
      >
        {payoutTarget && (
          <form onSubmit={handleConfirmPayout} className="p-5 space-y-4">
            <SupabaseErrorAlert
              error={payoutModalError}
              onDismiss={() => setPayoutModalError(null)}
            />

            <div className="p-3.5 rounded-2xl bg-surface-2 border border-border space-y-2.5">
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="text-muted">Saldo a Pagar no Ciclo</span>
                <strong className="font-mono-num text-lg font-extrabold text-emerald-600 dark:text-emerald-400">
                  {formatBRL(payoutTarget.saldo_a_receber)}
                </strong>
              </div>
              <div className="flex items-center justify-between gap-2 text-xs text-muted">
                <span>Entregas: {payoutTarget.pedidos_entregues}</span>
                <span>Já pago: {formatBRL(payoutTarget.valor_ja_pago)}</span>
              </div>

              <div className="pt-2 border-t border-border flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <span className="block text-[10px] font-bold uppercase tracking-wider text-muted">
                    Chave Pix{' '}
                    {payoutTarget.tipo_chave_pix
                      ? `(${payoutTarget.tipo_chave_pix})`
                      : ''}
                  </span>
                  <p className="font-mono-num text-xs font-bold text-ink truncate">
                    {payoutTarget.chave_pix || 'Sem chave Pix cadastrada'}
                  </p>
                </div>
                {payoutTarget.chave_pix && (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() =>
                      handleCopyPix(payoutTarget.vendedor_id, payoutTarget.chave_pix!)
                    }
                    leftIcon={
                      copiedPixId === payoutTarget.vendedor_id ? (
                        <Check className="w-3.5 h-3.5 text-emerald-600" />
                      ) : (
                        <Copy className="w-3.5 h-3.5 text-primary" />
                      )
                    }
                  >
                    {copiedPixId === payoutTarget.vendedor_id ? 'Copiada' : 'Copiar Pix'}
                  </Button>
                )}
              </div>
            </div>

            <div className="space-y-1.5">
              <label className="block text-xs font-semibold text-muted">
                Valor Pago (R$) *
              </label>
              <input
                required
                type="number"
                step="0.01"
                min="0.01"
                inputMode="decimal"
                placeholder="0,00"
                value={payoutValor}
                onChange={(e) => setPayoutValor(e.target.value)}
                className="w-full min-h-[44px] px-3.5 py-2.5 bg-surface-2 border border-border rounded-xl text-sm font-mono-num text-ink outline-none focus:border-primary"
              />
            </div>

            <div className="space-y-1.5">
              <label className="block text-xs font-semibold text-muted">
                Comprovante do Pix (Imagem ou PDF — opcional)
              </label>
              <label className="w-full min-h-[54px] px-3.5 py-3 rounded-xl border border-dashed border-primary/50 bg-primary-soft/35 hover:bg-primary-soft/60 flex items-center justify-between gap-3 cursor-pointer transition-colors">
                <div className="flex items-center gap-2.5 min-w-0">
                  <Upload className="w-4 h-4 text-primary shrink-0" />
                  <span className="text-xs font-semibold text-ink truncate">
                    {payoutFile
                      ? payoutFile.name
                      : 'Toque para anexar comprovante (PNG, JPG ou PDF)'}
                  </span>
                </div>
                {payoutFile ? (
                  <button
                    type="button"
                    onClick={(ev) => {
                      ev.preventDefault();
                      setPayoutFile(null);
                    }}
                    aria-label="Remover arquivo"
                    className="p-1 rounded-lg text-muted hover:text-ink"
                  >
                    <X className="w-4 h-4" />
                  </button>
                ) : (
                  <FileText className="w-4 h-4 text-primary/70 shrink-0" />
                )}
                <input
                  type="file"
                  accept="image/*,application/pdf"
                  className="hidden"
                  onChange={(e) => {
                    const file = e.target.files?.[0] || null;
                    setPayoutFile(file);
                  }}
                />
              </label>
            </div>

            <div className="space-y-1.5">
              <label className="block text-xs font-semibold text-muted">
                Observação (opcional)
              </label>
              <input
                type="text"
                placeholder="Ex: Pix pago sexta-feira"
                value={payoutObs}
                onChange={(e) => setPayoutObs(e.target.value)}
                className="w-full min-h-[44px] px-3.5 py-2.5 bg-surface-2 border border-border rounded-xl text-sm text-ink outline-none focus:border-primary"
              />
            </div>

            <div className="flex gap-3 pt-1">
              <Button
                type="button"
                variant="secondary"
                disabled={paying}
                onClick={() => setPayoutTarget(null)}
                className="flex-1 min-h-[44px]"
              >
                Cancelar
              </Button>
              <Button
                type="submit"
                variant="gradient"
                loading={paying}
                className="flex-[2] min-h-[44px]"
              >
                {paying ? 'Registrando...' : 'Confirmar Pagamento'}
              </Button>
            </div>
          </form>
        )}
      </ModalShell>

      {/* Modal: Add / Edit Tier */}
      <ModalShell
        open={isTierModalOpen}
        onClose={() => !savingTier && setIsTierModalOpen(false)}
        title={editingFaixa ? 'Editar Faixa de Comissão' : 'Nova Faixa de Comissão'}
        subtitle="Remuneração progressiva por quantidade de pedidos entregues no ciclo semanal"
        icon={<Award className="w-5 h-5" />}
        headerTone="gradient"
        maxWidth="md"
      >
        <form onSubmit={handleSaveTier} className="p-5 space-y-4">
          <SupabaseErrorAlert
            error={tierModalError}
            onDismiss={() => setTierModalError(null)}
          />

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1.5 min-w-0">
              <label className="block text-xs font-semibold text-muted">
                Qtd. Mínima de Pedidos *
              </label>
              <input
                required
                type="number"
                min="0"
                step="1"
                inputMode="numeric"
                value={qtdMinInput}
                onChange={(e) => setQtdMinInput(e.target.value)}
                className="w-full min-w-0 min-h-[44px] px-3.5 py-2.5 bg-surface-2 border border-border rounded-xl text-sm font-mono-num text-ink outline-none focus:border-primary"
              />
            </div>

            <div className="space-y-1.5 min-w-0">
              <label className="block text-xs font-semibold text-muted">
                Qtd. Máxima de Pedidos {semLimite ? '(Sem limite)' : '*'}
              </label>
              <input
                required={!semLimite}
                disabled={semLimite}
                type="number"
                min={qtdMinInput || '0'}
                step="1"
                inputMode="numeric"
                placeholder={semLimite ? 'Sem limite' : 'Ex: 10'}
                value={semLimite ? '' : qtdMaxInput}
                onChange={(e) => setQtdMaxInput(e.target.value)}
                className="w-full min-w-0 min-h-[44px] px-3.5 py-2.5 bg-surface-2 border border-border rounded-xl text-sm font-mono-num text-ink outline-none focus:border-primary disabled:opacity-50"
              />
            </div>
          </div>

          <label className="flex items-center gap-2.5 p-3 rounded-xl bg-surface-2 border border-border cursor-pointer select-none">
            <input
              type="checkbox"
              checked={semLimite}
              onChange={(e) => setSemLimite(e.target.checked)}
              className="w-4 h-4 accent-primary rounded cursor-pointer"
            />
            <span className="text-xs font-semibold text-ink">
              Sem limite superior (&ldquo;ou mais pedidos&rdquo;)
            </span>
          </label>

          <div className="space-y-1.5">
            <label className="block text-xs font-semibold text-muted">
              Valor Pago por Pedido Entregue (R$) *
            </label>
            <input
              required
              type="number"
              step="0.01"
              min="0"
              inputMode="decimal"
              placeholder="Ex: 10,00"
              value={valorPorPedidoInput}
              onChange={(e) => setValorPorPedidoInput(e.target.value)}
              className="w-full min-h-[44px] px-3.5 py-2.5 bg-surface-2 border border-border rounded-xl text-sm font-mono-num text-ink outline-none focus:border-primary"
            />
          </div>

          <div className="flex gap-3 pt-2">
            <Button
              type="button"
              variant="secondary"
              disabled={savingTier}
              onClick={() => setIsTierModalOpen(false)}
              className="flex-1 min-h-[44px]"
            >
              Cancelar
            </Button>
            <Button
              type="submit"
              variant="gradient"
              loading={savingTier}
              className="flex-[2] min-h-[44px]"
            >
              {savingTier ? 'Salvando...' : 'Salvar Faixa'}
            </Button>
          </div>
        </form>
      </ModalShell>

      {/* Modal: Confirm Delete Tier */}
      <ModalShell
        open={Boolean(deletingFaixa)}
        onClose={() => !deleting && setDeletingFaixa(null)}
        title="Excluir Faixa de Comissão"
        subtitle={deletingFaixa ? formatTierRangeLabel(deletingFaixa) : undefined}
        icon={<Trash2 className="w-5 h-5" />}
        headerTone="danger"
        maxWidth="md"
      >
        <div className="p-5 space-y-4">
          <p className="text-sm text-ink leading-relaxed">
            Tem certeza que deseja excluir esta faixa de remuneração? As comissões dos
            vendedores serão recalculadas automaticamente com base nas faixas restantes.
          </p>
          {deletingFaixa && (
            <div className="p-3 rounded-xl bg-surface-2 border border-border text-xs space-y-1">
              <p className="font-bold text-ink">{formatTierRangeLabel(deletingFaixa)}</p>
              <p className="text-muted">
                Valor por pedido:{' '}
                <strong className="font-mono-num text-ink">
                  {formatBRL(deletingFaixa.valor_por_pedido)}
                </strong>
              </p>
            </div>
          )}
          <div className="flex gap-3 pt-1">
            <Button
              variant="outline"
              disabled={deleting}
              onClick={() => setDeletingFaixa(null)}
              className="flex-1 min-h-[44px]"
            >
              Cancelar
            </Button>
            <Button
              variant="danger"
              loading={deleting}
              onClick={handleConfirmDeleteTier}
              className="flex-1 min-h-[44px]"
            >
              Sim, Excluir
            </Button>
          </div>
        </div>
      </ModalShell>

      {/* Modal: + Lançar Aporte de Anúncio */}
      <ModalShell
        open={isAdModalOpen}
        onClose={() => !savingAd && setIsAdModalOpen(false)}
        title="Lançar Aporte de Anúncio"
        subtitle="O lançamento debita automaticamente da Conta Mercadorias no extrato."
        icon={<Megaphone className="w-5 h-5" />}
        headerTone="gradient"
        maxWidth="md"
      >
        <form onSubmit={handleSaveAdSpend} className="p-5 space-y-4">
          <SupabaseErrorAlert
            error={adModalError}
            onDismiss={() => setAdModalError(null)}
          />

          <div className="space-y-1.5">
            <label className="block text-xs font-semibold text-muted">
              Vendedor Patrocinado *
            </label>
            <select
              required
              value={adVendedorId}
              onChange={(e) => setAdVendedorId(e.target.value)}
              className="w-full min-w-0 min-h-[44px] px-3.5 py-2.5 bg-surface-2 border border-border rounded-xl text-sm font-semibold text-ink outline-none focus:border-primary"
            >
              <option value="">Selecione um vendedor ativo...</option>
              {activeSellers.map((seller) => (
                <option key={seller.id} value={seller.id}>
                  {seller.nome}
                </option>
              ))}
            </select>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1.5 min-w-0">
              <label className="block text-xs font-semibold text-muted">
                Valor do Aporte (R$) *
              </label>
              <input
                required
                type="number"
                step="0.01"
                min="0.01"
                inputMode="decimal"
                placeholder="Ex: 30,00"
                value={adValor}
                onChange={(e) => setAdValor(e.target.value)}
                className="w-full min-w-0 min-h-[44px] px-3.5 py-2.5 bg-surface-2 border border-border rounded-xl text-sm font-mono-num text-ink outline-none focus:border-primary"
              />
            </div>

            <div className="space-y-1.5 min-w-0">
              <label className="block text-xs font-semibold text-muted">
                Data do Aporte *
              </label>
              <input
                required
                type="date"
                value={adData}
                onChange={(e) => setAdData(e.target.value)}
                className="w-full min-w-0 min-h-[44px] px-3.5 py-2.5 bg-surface-2 border border-border rounded-xl text-sm text-ink outline-none focus:border-primary"
              />
            </div>
          </div>

          <div className="space-y-1.5">
            <label className="block text-xs font-semibold text-muted">
              Plataforma / Canal *
            </label>
            <select
              required
              value={adPlataforma}
              onChange={(e) => setAdPlataforma(e.target.value)}
              className="w-full min-w-0 min-h-[44px] px-3.5 py-2.5 bg-surface-2 border border-border rounded-xl text-sm font-semibold text-ink outline-none focus:border-primary"
            >
              <option value="Meta / Instagram">Meta / Instagram</option>
              <option value="WhatsApp Ads">WhatsApp Ads</option>
              <option value="Google">Google</option>
              <option value="Outro">Outro</option>
            </select>
          </div>

          <div className="space-y-1.5">
            <label className="block text-xs font-semibold text-muted">
              Observação (opcional)
            </label>
            <input
              type="text"
              placeholder="Ex: Campanha semana do consumidor / Tráfego local"
              value={adObs}
              onChange={(e) => setAdObs(e.target.value)}
              className="w-full min-w-0 min-h-[44px] px-3.5 py-2.5 bg-surface-2 border border-border rounded-xl text-sm text-ink outline-none focus:border-primary"
            />
          </div>

          <div className="flex gap-3 pt-1">
            <Button
              type="button"
              variant="secondary"
              disabled={savingAd}
              onClick={() => setIsAdModalOpen(false)}
              className="flex-1 min-h-[44px]"
            >
              Cancelar
            </Button>
            <Button
              type="submit"
              variant="gradient"
              loading={savingAd}
              className="flex-[2] min-h-[44px]"
            >
              {savingAd ? 'Lançando...' : 'Salvar Aporte'}
            </Button>
          </div>
        </form>
      </ModalShell>

      {/* Modal: Confirm Delete Ad Spend */}
      <ModalShell
        open={Boolean(deletingAporte)}
        onClose={() => !deletingAd && setDeletingAporte(null)}
        title="Excluir Aporte de Anúncio"
        subtitle={
          deletingAporte
            ? `${deletingAporte.vendedor_nome} · ${formatShortDate(deletingAporte.data_aporte)}`
            : undefined
        }
        icon={<Trash2 className="w-5 h-5" />}
        headerTone="danger"
        maxWidth="md"
      >
        <div className="p-5 space-y-4">
          <p className="text-sm text-ink leading-relaxed">
            Deseja remover este lançamento de anúncio? O cálculo de CPA e Lucro Líquido do
            vendedor será atualizado automaticamente.
          </p>
          {deletingAporte && (
            <div className="p-3 rounded-xl bg-surface-2 border border-border text-xs space-y-1">
              <p className="font-bold text-ink">
                {deletingAporte.vendedor_nome} · {deletingAporte.plataforma}
              </p>
              <p className="text-muted">
                Valor:{' '}
                <strong className="font-mono-num text-rose-600 dark:text-rose-400">
                  {formatBRL(deletingAporte.valor)}
                </strong>
                {deletingAporte.observacao ? ` · ${deletingAporte.observacao}` : ''}
              </p>
            </div>
          )}
          <div className="flex gap-3 pt-1">
            <Button
              variant="outline"
              disabled={deletingAd}
              onClick={() => setDeletingAporte(null)}
              className="flex-1 min-h-[44px]"
            >
              Cancelar
            </Button>
            <Button
              variant="danger"
              loading={deletingAd}
              onClick={handleConfirmDeleteAporte}
              className="flex-1 min-h-[44px]"
            >
              Sim, Excluir
            </Button>
          </div>
        </div>
      </ModalShell>
    </div>
  );
};
