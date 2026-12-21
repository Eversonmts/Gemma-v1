import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  Award,
  BellRing,
  Calendar,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ClipboardCheck,
  Copy,
  Edit2,
  FileText,
  ListChecks,
  Megaphone,
  MessageSquareWarning,
  Plus,
  RefreshCw,
  ShieldCheck,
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
import {
  buildAdminClosingAlertText,
  fetchFechamentosSemanais,
  formatAssinaturaDataHora,
  formatPeriodoCurto,
  marcarFechamentosNotificadosAdmin,
  recalcularReenviarFechamento,
  triggerGerarFechamentoSemanalAutomatico,
} from '../lib/fechamentosApi';
import { formatBRL, formatShortDate, todayISO } from '../lib/format';
import {
  ComissaoFaixa,
  FechamentoSemanalVendedor,
  FinanceiroComissaoSemanal,
  FinanceiroRoiVendedor,
  UsuarioEquipe,
  VendedorAnuncio,
} from '../types/gema';
import {
  criarLancamentoFinanceiroVendedor,
  SELLER_PAYMENT_METHODS,
  SellerLedgerType,
} from '../lib/sellerFinanceApi';
import { AdminSellerLedgerSection } from './AdminSellerLedgerSection';
import { FechamentoRevisaoChatModal } from './FechamentoRevisaoChatModal';
import { SupabaseErrorAlert, SupabaseErrorState } from './SupabaseErrorAlert';
import { GemaCard, StatCard } from './ui/Card';
import { Button } from './ui/Button';
import { Badge } from './ui/Badge';
import { ModalShell } from './ui/Modal';
import { EmptyState } from './ui/EmptyState';
import { SkeletonBlock } from './ui/Skeleton';

interface FinanceCommissionsTabProps {
  refreshTrigger: number;
  currentUser?: UsuarioEquipe | null;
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
  currentUser = null,
  onCommissionChanged,
}) => {
  const [allRows, setAllRows] = useState<FinanceiroComissaoSemanal[]>([]);
  const [selectedCicloChave, setSelectedCicloChave] = useState<string>('');
  const [faixas, setFaixas] = useState<ComissaoFaixa[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<SupabaseErrorState | null>(null);
  const [copiedPixId, setCopiedPixId] = useState<string | null>(null);
  const [expandedAuditIds, setExpandedAuditIds] = useState<Record<string, boolean>>({});

  // Weekly Closings (Fechamentos Semanais com Revisão e Visto)
  const [fechamentos, setFechamentos] = useState<FechamentoSemanalVendedor[]>([]);
  const [chatFechamento, setChatFechamento] =
    useState<FechamentoSemanalVendedor | null>(null);
  const [recalculatingId, setRecalculatingId] = useState<string | null>(null);
  const [acknowledgingAlerts, setAcknowledgingAlerts] = useState(false);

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
  const [payoutData, setPayoutData] = useState(() => todayISO());
  const [payoutFormaPagamento, setPayoutFormaPagamento] = useState<string>('Pix');
  const [payoutObs, setPayoutObs] = useState('');
  const [payoutFile, setPayoutFile] = useState<File | null>(null);
  const [paying, setPaying] = useState(false);
  const [payoutModalError, setPayoutModalError] = useState<SupabaseErrorState | null>(null);
  const [ledgerOpenReq, setLedgerOpenReq] = useState<{
    sellerId: string;
    type: SellerLedgerType;
    key: number;
  } | null>(null);
  const [ledgerRefreshKey, setLedgerRefreshKey] = useState(0);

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
    await triggerGerarFechamentoSemanalAutomatico();
    const [rowsRes, faixasRes, fechamentosRes] = await Promise.all([
      fetchFinanceiroComissoesSemanal(),
      fetchComissaoFaixas(),
      fetchFechamentosSemanais(),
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
    if (fechamentosRes.ok && fechamentosRes.data) {
      setFechamentos(fechamentosRes.data);
    }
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
    setPayoutData(todayISO());
    setPayoutFormaPagamento('Pix');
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

    // Mirror payout directly into public.vendedor_financeiro_lancamentos
    const ledgerRes = await criarLancamentoFinanceiroVendedor({
      vendedorId: payoutTarget.vendedor_id,
      tipo: 'comissao',
      descricao: `Comissão · ${payoutTarget.ciclo_label}`,
      valor: numericValor,
      dataLancamento: payoutData || todayISO(),
      formaPagamento: payoutFormaPagamento || 'Pix',
      observacao: payoutObs.trim() || null,
    });

    setPaying(false);

    if (!payRes.ok && !ledgerRes.ok) {
      if (ledgerRes.error || payRes.error) {
        setPayoutModalError(ledgerRes.error || payRes.error || null);
      }
      return;
    }

    if (!ledgerRes.ok && ledgerRes.error) {
      toast.error(
        `Comissão registrada no ciclo, mas falhou ao espelhar no extrato Finanças: ${ledgerRes.error.message}`
      );
    } else {
      toast.success(
        `Pagamento de ${formatBRL(numericValor)} registrado para ${payoutTarget.vendedor_nome}!`
      );
    }
    setPayoutTarget(null);
    setPayoutFile(null);
    setLedgerRefreshKey((n) => n + 1);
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

  const openAdSpendModal = (preselectedSellerId?: string) => {
    const defaultSellerId =
      preselectedSellerId ||
      activeSellers[0]?.id ||
      sellersInCycle[0]?.vendedor_id ||
      '';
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

  const closingAlerts = useMemo(
    () =>
      fechamentos.filter(
        (f) => f.status === 'revisao_solicitada' || !f.notificado_admin
      ),
    [fechamentos]
  );

  const latestClosingBySeller = useMemo(() => {
    const map = new Map<string, FechamentoSemanalVendedor>();
    for (const f of fechamentos) {
      if (f.vendedor_id && !map.has(f.vendedor_id)) {
        map.set(f.vendedor_id, f);
      }
    }
    return map;
  }, [fechamentos]);

  const handleAcknowledgeAllAlerts = async () => {
    const unreadIds = fechamentos
      .filter((f) => !f.notificado_admin)
      .map((f) => f.id);
    if (unreadIds.length === 0) return;

    setAcknowledgingAlerts(true);
    const res = await marcarFechamentosNotificadosAdmin(unreadIds);
    setAcknowledgingAlerts(false);

    if (!res.ok) {
      if (res.error) setError(res.error);
      return;
    }

    setFechamentos((prev) =>
      prev.map((f) =>
        unreadIds.includes(f.id) ? { ...f, notificado_admin: true } : f
      )
    );
    toast.success('Notificações marcadas como visualizadas.');
    onCommissionChanged?.();
  };

  const handleOpenClosingChat = async (f: FechamentoSemanalVendedor) => {
    setChatFechamento(f);
    if (!f.notificado_admin) {
      const res = await marcarFechamentosNotificadosAdmin([f.id]);
      if (res.ok) {
        setFechamentos((prev) =>
          prev.map((item) =>
            item.id === f.id ? { ...item, notificado_admin: true } : item
          )
        );
        onCommissionChanged?.();
      }
    }
  };

  const handleAdminRecalculateTotals = async (f: FechamentoSemanalVendedor) => {
    if (!currentUser) {
      toast.error('Usuário administrador não identificado.');
      return;
    }
    setRecalculatingId(f.id);
    const res = await recalcularReenviarFechamento({
      fechamento: f,
      currentUser,
      faixas,
    });
    setRecalculatingId(null);

    if (!res.ok || !res.data) {
      if (res.error) setError(res.error);
      return;
    }

    toast.success(
      `Totais de ${f.vendedor_nome} atualizados e reenviados para visto final!`
    );
    await loadCommissions();
    onCommissionChanged?.();
  };

  const handleRefreshAll = async () => {
    await Promise.all([loadCommissions(), loadRoiAndAds(roiMesRef)]);
  };

  return (
    <div className="w-full max-w-full min-w-0 space-y-3">
      {/* Compact Cycle + ROI Toolbar */}
      <GemaCard padding="sm" className="w-full max-w-full space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <Calendar className="w-4 h-4 text-primary shrink-0" />
            <div className="min-w-0">
              <p className="text-xs font-bold text-ink truncate">
                {activeCycle?.label || getThursdayCycleRange().label}
              </p>
              <p className="text-[10px] text-muted truncate">
                Qui → Qua · Pix na Sexta · ROI: {formatMonthLabel(roiMesRef)}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => openAdSpendModal()}
              className="h-8 px-2.5 rounded-lg gema-gradient text-white text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
            >
              <Megaphone className="w-3.5 h-3.5 shrink-0" />
              <span>+ Aporte Anúncio</span>
            </button>
            <button
              type="button"
              onClick={handleRefreshAll}
              title="Atualizar"
              aria-label="Atualizar comissões"
              className="w-8 h-8 rounded-lg border border-border bg-surface-2 text-ink inline-flex items-center justify-center cursor-pointer hover:border-primary/40"
            >
              <RefreshCw className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
          <select
            value={activeCycle?.ciclo_chave || ''}
            onChange={(e) => setSelectedCicloChave(e.target.value)}
            aria-label="Selecionar ciclo semanal"
            className="w-full min-w-0 h-9 px-2.5 bg-surface-2 border border-border rounded-lg text-base sm:text-xs font-semibold text-ink outline-none focus:border-primary"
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

          <input
            id="roi-mes-ref"
            type="month"
            aria-label="Mês referência ROI"
            value={roiMesRef}
            onChange={(e) => {
              if (e.target.value) setRoiMesRef(e.target.value);
            }}
            className="w-full min-w-0 h-9 px-2.5 bg-surface-2 border border-border rounded-lg text-base sm:text-xs font-mono-num font-semibold text-ink outline-none focus:border-primary"
          />
        </div>

        {closedCycleWithPending && (
          <div className="py-1.5 px-2.5 rounded-lg bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/60 flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 min-w-0">
              <AlertCircle className="w-3.5 h-3.5 text-amber-700 dark:text-amber-300 shrink-0" />
              <p className="text-[11px] font-semibold text-amber-950 dark:text-amber-200 truncate">
                Ciclo {closedCycleWithPending.label} pendente:{' '}
                <strong className="font-mono-num">
                  {formatBRL(closedCycleWithPending.saldoPendenteTotal)}
                </strong>
              </p>
            </div>
            <button
              type="button"
              onClick={() => setSelectedCicloChave(closedCycleWithPending.ciclo_chave)}
              className="h-7 px-2 rounded-md bg-amber-900 dark:bg-amber-500 dark:text-slate-950 text-white text-[11px] font-bold cursor-pointer shrink-0"
            >
              Abrir
            </button>
          </div>
        )}
      </GemaCard>

      <SupabaseErrorAlert error={error} onDismiss={() => setError(null)} />
      <SupabaseErrorAlert error={roiWarning} onDismiss={() => setRoiWarning(null)} />

      {/* Compact 2x2 Summary KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-2">
        <StatCard
          label="Vendas no Ciclo"
          value={loading ? '—' : formatBRL(totals.volumeTotal)}
          helper={`${totals.totalPedidos} pedidos`}
          icon={<TrendingUp />}
          tone="purple"
        />

        <StatCard
          label="Entregues"
          value={loading ? '—' : String(totals.entregues)}
          helper={`${totals.pendentes} pend · ${totals.emRota} rota`}
          icon={<CheckCircle2 />}
          tone="success"
        />

        <StatCard
          gradient
          label="Comissão a Pagar"
          value={loading ? '—' : formatBRL(totals.saldoAPagar)}
          helper={`Gerado: ${formatBRL(totals.totalComissao)} · Pago: ${formatBRL(
            totals.valorJaPago
          )}`}
          icon={<Wallet />}
          actionHint="Pix Sexta"
        />

        <StatCard
          label="Vendedores Ativos"
          value={loading ? '—' : String(totals.ativos)}
          helper={`${sellersInCycle.length} no ciclo`}
          icon={<Users />}
          tone="purple"
        />
      </div>

      {/* Fechamentos Semanais (Conferência, Revisões e Assinaturas) */}
      {fechamentos.length > 0 && (
        <GemaCard padding="none" className="w-full max-w-full overflow-hidden">
          <div className="px-3 py-2.5 border-b border-border flex flex-wrap items-center justify-between gap-2 bg-surface-2/60">
            <div className="flex items-center gap-2 min-w-0">
              <ClipboardCheck className="w-4 h-4 text-primary shrink-0" />
              <div className="min-w-0">
                <h2 className="text-sm font-bold text-ink truncate">
                  Fechamentos Semanais &amp; Visto ({fechamentos.length})
                </h2>
                <p className="text-[11px] text-muted truncate">
                  Conferência semanal (Seg → Dom), chat de revisão e assinatura do vendedor
                </p>
              </div>
            </div>

            {closingAlerts.some((a) => !a.notificado_admin) && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                loading={acknowledgingAlerts}
                onClick={handleAcknowledgeAllAlerts}
                className="h-7 px-2.5 text-[11px] rounded-lg"
              >
                Marcar alertas como vistos
              </Button>
            )}
          </div>

          {/* Highlighted Alert Strip */}
          {closingAlerts.length > 0 && (
            <div className="px-3 py-2 bg-amber-50/75 dark:bg-amber-950/30 border-b border-amber-200 dark:border-amber-800/60 space-y-1.5">
              {closingAlerts.slice(0, 5).map((alertItem) => (
                <div
                  key={`alert-${alertItem.id}`}
                  className="flex flex-wrap items-center justify-between gap-2 text-xs"
                >
                  <div className="flex items-center gap-1.5 min-w-0 font-semibold text-ink">
                    <BellRing className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0" />
                    <span className="truncate">
                      {buildAdminClosingAlertText(alertItem)}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleOpenClosingChat(alertItem)}
                    className="h-6 px-2 rounded-md bg-surface border border-border text-[11px] font-bold text-primary hover:bg-primary-soft cursor-pointer shrink-0"
                  >
                    Abrir
                  </button>
                </div>
              ))}
            </div>
          )}

          <ul className="divide-y divide-border">
            {fechamentos.slice(0, 12).map((f) => {
              const periodo = formatPeriodoCurto(f.semana_inicio, f.semana_fim);
              const isApproved = f.status === 'aprovado';
              const isRevision = f.status === 'revisao_solicitada';

              return (
                <li
                  key={f.id}
                  className={`p-3 flex flex-col lg:flex-row lg:items-center justify-between gap-2.5 ${
                    isRevision
                      ? 'bg-amber-50/40 dark:bg-amber-950/15'
                      : !f.notificado_admin && isApproved
                        ? 'bg-emerald-50/45 dark:bg-emerald-950/15'
                        : ''
                  }`}
                >
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-xs sm:text-sm font-bold text-ink">
                        {f.vendedor_nome}
                      </span>
                      <span className="text-[11px] font-mono-num font-semibold text-muted">
                        · {periodo}
                      </span>
                      <Badge
                        tone={
                          isApproved ? 'success' : isRevision ? 'warning' : 'purple'
                        }
                      >
                        {isApproved
                          ? '✔ Validado'
                          : isRevision
                            ? '⚠️ Revisão Solicitada'
                            : 'Aguardando Visto'}
                      </Badge>
                      {!f.notificado_admin && (
                        <span className="px-1.5 py-0.5 rounded bg-rose-600 text-white text-[9px] font-extrabold uppercase">
                          Novo
                        </span>
                      )}
                    </div>

                    <p className="text-[11px] text-muted font-mono-num truncate">
                      {f.qtd_pedidos} pedidos · {f.qtd_mercadorias} mercadorias · Cobrado:{' '}
                      <strong className="text-ink">
                        {formatBRL(f.valor_total_cobrado)}
                      </strong>{' '}
                      · Comissão:{' '}
                      <strong className="text-emerald-700 dark:text-emerald-400">
                        {formatBRL(f.valor_comissao)}
                      </strong>
                    </p>

                    {isApproved && f.assinado_por_nome && (
                      <p className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-400 inline-flex items-center gap-1">
                        <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
                        <span>
                          ✔ Validado por {f.assinado_por_nome} em{' '}
                          {formatAssinaturaDataHora(f.assinado_em)}
                        </span>
                      </p>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                    <Button
                      type="button"
                      size="sm"
                      variant={isRevision ? 'gradient' : 'outline'}
                      onClick={() => void handleOpenClosingChat(f)}
                      leftIcon={<MessageSquareWarning className="w-3.5 h-3.5" />}
                      className="h-8 px-2.5 text-[11px] rounded-lg"
                    >
                      Conversa / Print
                    </Button>

                    <Button
                      type="button"
                      size="sm"
                      variant="secondary"
                      loading={recalculatingId === f.id}
                      onClick={() => void handleAdminRecalculateTotals(f)}
                      leftIcon={<RefreshCw className="w-3.5 h-3.5" />}
                      className="h-8 px-2.5 text-[11px] rounded-lg"
                    >
                      Atualizar Totais
                    </Button>
                  </div>
                </li>
              );
            })}
          </ul>
        </GemaCard>
      )}

      {/* Compact Seller Cards */}
      <div className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-sm font-bold text-ink truncate">
            Vendedores &amp; Comissões ({sellersInCycle.length})
          </h2>
          <span className="text-[11px] text-muted truncate">
            {activeCycle?.label}
          </span>
        </div>

        {loading ? (
          <div className="space-y-2">
            {[1, 2].map((i) => (
              <SkeletonBlock key={i} className="h-28 w-full rounded-xl" />
            ))}
          </div>
        ) : sellersInCycle.length === 0 ? (
          <GemaCard padding="sm">
            <EmptyState
              icon={<Users className="w-5 h-5" />}
              title="Nenhum vendedor neste ciclo"
              description="Cadastre vendedores em Equipe e Auditoria ou troque o ciclo."
            />
          </GemaCard>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
            {sellersInCycle.map((s) => {
              const tierInfo = resolveSellerTier(s.pedidos_entregues, faixas, s);
              const inProgressCount = s.pedidos_pendentes + s.pedidos_em_rota;
              const faixaLabel = s.faixa_descricao?.trim() || tierInfo.rangeLabel;
              const hasBalanceToPay = s.saldo_a_receber > 0.009;
              const isFullyPaid =
                s.valor_comissao_total > 0 && s.saldo_a_receber <= 0.009;

              const roi = roiBySeller.get(s.vendedor_id);
              const investido = roi?.total_investido_anuncios ?? 0;
              const cpa = roi?.custo_por_pedido_anuncio ?? 0;
              const lucroLiquido = roi?.lucro_liquido_vendedor ?? 0;
              const isViable = lucroLiquido >= 0;
              const countedOrders = s.pedidos_contabilizados || [];
              const auditKey = `${s.vendedor_id}-${s.ciclo_chave}`;
              const isAuditExpanded = Boolean(expandedAuditIds[auditKey]);
              const latestClosing = latestClosingBySeller.get(s.vendedor_id);

              return (
                <div
                  key={auditKey}
                  className="p-2.5 rounded-xl border border-border bg-surface gema-card-shadow space-y-2 min-w-0"
                >
                  {/* Compact Header: Name + Copyable Pix + Action Buttons */}
                  <div className="flex items-start justify-between gap-2 min-w-0">
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span
                          className={`w-2 h-2 rounded-full shrink-0 ${
                            s.vendedor_ativo ? 'bg-emerald-500' : 'bg-muted'
                          }`}
                        />
                        <h3 className="text-sm font-bold text-ink truncate">
                          {s.vendedor_nome}
                        </h3>
                        {isFullyPaid && (
                          <span className="text-[10px] font-bold text-emerald-600 dark:text-emerald-400 shrink-0">
                            • Quitado
                          </span>
                        )}
                      </div>

                      {latestClosing?.status === 'aprovado' &&
                        latestClosing.assinado_por_nome && (
                          <p className="mt-0.5 text-[10px] font-semibold text-emerald-700 dark:text-emerald-400 truncate">
                            ✔ Validado por {latestClosing.assinado_por_nome} em{' '}
                            {formatAssinaturaDataHora(latestClosing.assinado_em)}
                          </p>
                        )}
                      {latestClosing?.status === 'revisao_solicitada' && (
                        <p className="mt-0.5 text-[10px] font-semibold text-amber-700 dark:text-amber-300 truncate">
                          ⚠️ Revisão solicitada ({formatPeriodoCurto(latestClosing.semana_inicio, latestClosing.semana_fim)})
                        </p>
                      )}

                      {s.chave_pix ? (
                        <button
                          type="button"
                          onClick={() => handleCopyPix(s.vendedor_id, s.chave_pix!)}
                          title="Copiar chave Pix"
                          className="mt-0.5 inline-flex items-center gap-1 text-[11px] font-mono-num text-primary hover:underline cursor-pointer max-w-full"
                        >
                          {copiedPixId === s.vendedor_id ? (
                            <Check className="w-3 h-3 text-emerald-600 shrink-0" />
                          ) : (
                            <Copy className="w-3 h-3 shrink-0" />
                          )}
                          <span className="truncate">
                            Pix{s.tipo_chave_pix ? ` (${s.tipo_chave_pix})` : ''}:{' '}
                            {s.chave_pix}
                          </span>
                        </button>
                      ) : (
                        <p className="mt-0.5 text-[10px] text-amber-700 dark:text-amber-400">
                          Sem chave Pix cadastrada
                        </p>
                      )}
                    </div>

                    <div className="flex items-center gap-1 shrink-0 flex-wrap justify-end">
                      <button
                        type="button"
                        onClick={() =>
                          setLedgerOpenReq({
                            sellerId: s.vendedor_id,
                            type: 'adiantamento',
                            key: Date.now(),
                          })
                        }
                        title="Lançar adiantamento, bônus ou estorno"
                        className="h-7 px-2 rounded-lg border border-amber-500/40 bg-amber-500/10 text-amber-800 dark:text-amber-300 text-[11px] font-bold inline-flex items-center gap-1 hover:bg-amber-500/20 transition-colors cursor-pointer whitespace-nowrap"
                      >
                        <Plus className="w-3 h-3 shrink-0" />
                        <span>Lanç.</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => openAdSpendModal(s.vendedor_id)}
                        title="Lançar aporte de anúncio para este vendedor"
                        className="h-7 px-2 rounded-lg border border-primary/30 bg-primary-soft text-primary text-[11px] font-bold inline-flex items-center gap-1 hover:bg-primary hover:text-white transition-colors cursor-pointer whitespace-nowrap"
                      >
                        <Megaphone className="w-3 h-3 shrink-0" />
                        <span>+ Aporte</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => openPayoutModal(s)}
                        className={`h-7 px-2 rounded-lg text-[11px] font-bold inline-flex items-center gap-1 transition-colors cursor-pointer whitespace-nowrap ${
                          hasBalanceToPay
                            ? 'gema-gradient text-white'
                            : 'border border-border bg-surface-2 text-ink hover:border-primary/40'
                        }`}
                      >
                        <span>💸 Pagar</span>
                      </button>
                    </div>
                  </div>

                  {/* Mini 4-Column Metrics Grid */}
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
                    <div className="p-1.5 rounded-lg bg-surface-2 border border-border/70 min-w-0">
                      <span className="block text-[10px] text-muted truncate">
                        Entregues
                      </span>
                      <strong className="font-mono-num text-xs font-bold text-ink block truncate">
                        {s.pedidos_entregues}{' '}
                        <span className="text-[10px] font-normal text-muted">
                          ({inProgressCount} atv)
                        </span>
                      </strong>
                    </div>

                    <div className="p-1.5 rounded-lg bg-surface-2 border border-border/70 min-w-0">
                      <span className="block text-[10px] text-muted truncate">
                        Faixa Atual
                      </span>
                      <strong className="font-mono-num text-xs font-bold text-primary block truncate">
                        {formatBRL(s.valor_por_pedido)}/ped
                      </strong>
                      <span className="block text-[9px] text-muted truncate">
                        {faixaLabel}
                      </span>
                    </div>

                    <div className="p-1.5 rounded-lg bg-emerald-50/70 dark:bg-emerald-950/30 border border-emerald-200/80 dark:border-emerald-800/50 min-w-0">
                      <span className="block text-[10px] text-emerald-800 dark:text-emerald-300 truncate">
                        A Pagar
                      </span>
                      <strong
                        className={`font-mono-num text-xs font-bold block truncate ${
                          hasBalanceToPay
                            ? 'text-emerald-700 dark:text-emerald-300'
                            : 'text-muted'
                        }`}
                      >
                        {formatBRL(s.saldo_a_receber)}
                      </strong>
                      <span className="block text-[9px] font-mono-num text-muted truncate">
                        Ger: {formatBRL(s.valor_comissao_total)}
                      </span>
                    </div>

                    <div
                      className={`p-1.5 rounded-lg border min-w-0 ${
                        isViable
                          ? 'bg-surface-2 border-border/70'
                          : 'bg-rose-50/70 dark:bg-rose-950/30 border-rose-200 dark:border-rose-800/50'
                      }`}
                    >
                      <span className="block text-[10px] text-muted truncate">
                        Ads / ROI Mês
                      </span>
                      <strong
                        className={`font-mono-num text-xs font-bold block truncate ${
                          isViable
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : 'text-rose-600 dark:text-rose-400'
                        }`}
                      >
                        {roiLoading && !roi ? '—' : formatBRL(lucroLiquido)}
                      </strong>
                      <span className="block text-[9px] font-mono-num text-muted truncate">
                        Ads: {formatBRL(investido)} · CPA: {formatBRL(cpa)}
                      </span>
                    </div>
                  </div>

                  {/* Quick Audit Toggle: Ver pedidos contabilizados (X) */}
                  <div className="pt-1 border-t border-border/70">
                    <button
                      type="button"
                      onClick={() =>
                        setExpandedAuditIds((prev) => ({
                          ...prev,
                          [auditKey]: !prev[auditKey],
                        }))
                      }
                      className="w-full h-7 px-2 rounded-lg bg-surface-2 hover:bg-primary-soft/60 border border-border/80 text-[11px] font-semibold text-ink flex items-center justify-between gap-2 cursor-pointer transition-colors"
                    >
                      <span className="inline-flex items-center gap-1.5 min-w-0 truncate">
                        <ListChecks className="w-3.5 h-3.5 text-primary shrink-0" />
                        <span className="truncate">
                          Ver pedidos contabilizados ({countedOrders.length})
                        </span>
                      </span>
                      {isAuditExpanded ? (
                        <ChevronUp className="w-3.5 h-3.5 text-muted shrink-0" />
                      ) : (
                        <ChevronDown className="w-3.5 h-3.5 text-muted shrink-0" />
                      )}
                    </button>

                    {isAuditExpanded && (
                      <div className="mt-1.5 rounded-lg border border-border bg-surface-2/60 overflow-hidden">
                        {countedOrders.length === 0 ? (
                          <p className="px-2.5 py-2 text-[11px] text-muted text-center">
                            Nenhum pedido entregue contabilizado neste ciclo.
                          </p>
                        ) : (
                          <ul className="divide-y divide-border/70 max-h-56 overflow-y-auto">
                            {countedOrders.map((ord) => (
                              <li
                                key={ord.id}
                                className="px-2 py-1.5 flex items-center justify-between gap-2 text-[11px]"
                              >
                                <div className="min-w-0 flex-1">
                                  <div className="flex items-center gap-1 min-w-0">
                                    <span className="font-semibold text-ink truncate">
                                      {ord.cliente_nome}
                                    </span>
                                    {ord.matched_by === 'nome' && (
                                      <span
                                        title="Vinculado por nome do vendedor"
                                        className="px-1 rounded text-[9px] font-semibold bg-primary-soft text-primary shrink-0"
                                      >
                                        Nome
                                      </span>
                                    )}
                                    {ord.status_pagamento === 'fiado' && (
                                      <span className="px-1 rounded text-[9px] font-semibold bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300 shrink-0">
                                        Fiado
                                      </span>
                                    )}
                                  </div>
                                  <p className="text-[10px] text-muted font-mono-num truncate">
                                    {formatShortDate(ord.data_referencia)} · Entregue
                                  </p>
                                </div>

                                <strong className="font-mono-num text-[11px] font-bold text-emerald-700 dark:text-emerald-400 shrink-0">
                                  {formatBRL(ord.valor_total)}
                                </strong>
                              </li>
                            ))}
                          </ul>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Compact Ad Spend History */}
      <GemaCard padding="none" className="w-full max-w-full overflow-hidden">
        <div className="px-3 py-2 border-b border-border flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 min-w-0">
            <Megaphone className="w-4 h-4 text-primary shrink-0" />
            <h2 className="text-sm font-bold text-ink truncate">
              Aportes de Anúncios ({filteredAportes.length})
            </h2>
            <span className="text-xs font-mono-num font-bold text-primary shrink-0">
              {formatBRL(totalAportesFiltrados)}
            </span>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <select
              value={anuncioSellerFilter}
              onChange={(e) => setAnuncioSellerFilter(e.target.value)}
              aria-label="Filtrar aportes por vendedor"
              className="h-8 px-2 bg-surface-2 border border-border rounded-lg text-base sm:text-xs font-semibold text-ink outline-none focus:border-primary"
            >
              <option value="todos">Todos vendedores</option>
              {sellerFilterOptions.map((opt) => (
                <option key={opt.id} value={opt.id}>
                  {opt.nome}
                </option>
              ))}
            </select>

            <button
              type="button"
              onClick={() => openAdSpendModal()}
              className="h-8 px-2.5 rounded-lg border border-border bg-surface text-xs font-semibold text-ink hover:border-primary/40 inline-flex items-center gap-1 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5 text-primary" />
              <span>Aporte</span>
            </button>
          </div>
        </div>

        {roiLoading ? (
          <div className="p-2.5 space-y-1.5">
            {[1, 2].map((i) => (
              <SkeletonBlock key={i} className="h-10 w-full rounded-lg" />
            ))}
          </div>
        ) : filteredAportes.length === 0 ? (
          <div className="p-3 text-xs text-muted text-center">
            Nenhum aporte de anúncio neste período.
          </div>
        ) : (
          <ul className="divide-y divide-border">
            {filteredAportes.map((aporte) => (
              <li
                key={aporte.id}
                className="py-1.5 px-2.5 flex items-center justify-between gap-2 hover:bg-surface-2/40 transition-colors"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span className="font-mono-num text-[11px] font-bold text-primary shrink-0">
                      {formatShortDate(aporte.data_aporte).slice(0, 5)}
                    </span>
                    <span className="text-xs font-semibold text-ink truncate">
                      {aporte.vendedor_nome}
                    </span>
                    <span className="text-[10px] text-muted truncate shrink-0">
                      · {aporte.plataforma}
                    </span>
                  </div>
                  {aporte.observacao && (
                    <p className="text-[11px] text-muted truncate">{aporte.observacao}</p>
                  )}
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  <strong className="font-mono-num text-xs font-bold text-rose-600 dark:text-rose-400">
                    -{formatBRL(aporte.valor)}
                  </strong>
                  <button
                    type="button"
                    onClick={() => setDeletingAporte(aporte)}
                    aria-label={`Excluir aporte de ${aporte.vendedor_nome}`}
                    className="w-7 h-7 rounded-md border border-rose-200 dark:border-rose-800/60 bg-rose-50 dark:bg-rose-950/40 text-rose-600 dark:text-rose-400 inline-flex items-center justify-center cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </GemaCard>

      {/* Compact Editable Tiers Table */}
      <GemaCard padding="none" className="w-full max-w-full overflow-hidden">
        <div className="px-3 py-2 border-b border-border flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 min-w-0">
            <Award className="w-4 h-4 text-primary shrink-0" />
            <h2 className="text-sm font-bold text-ink truncate">
              Faixas de Comissão
            </h2>
          </div>

          <Button
            variant="gradient"
            size="sm"
            onClick={openCreateTier}
            leftIcon={<Plus className="w-3.5 h-3.5" />}
            className="h-7 px-2.5 text-[11px] rounded-lg shrink-0"
          >
            Nova Faixa
          </Button>
        </div>

        {loading ? (
          <div className="p-2.5 space-y-1.5">
            {[1, 2].map((i) => (
              <SkeletonBlock key={i} className="h-10 w-full rounded-lg" />
            ))}
          </div>
        ) : faixas.length === 0 ? (
          <div className="p-3 text-xs text-muted text-center">
            Nenhuma faixa configurada.
          </div>
        ) : (
          <ul className="divide-y divide-border">
            {faixas.map((faixa, idx) => (
              <li
                key={faixa.id}
                className="py-1.5 px-2.5 flex items-center justify-between gap-2 hover:bg-surface-2/40 transition-colors"
              >
                <div className="flex items-center gap-2 min-w-0">
                  <span className="w-6 h-6 rounded-md bg-primary-soft text-primary font-mono-num text-[11px] font-bold flex items-center justify-center shrink-0">
                    {idx + 1}
                  </span>
                  <span className="text-xs font-semibold text-ink truncate">
                    {formatTierRangeLabel(faixa)}
                  </span>
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  <strong className="font-mono-num text-xs font-bold text-emerald-600 dark:text-emerald-400">
                    {formatBRL(faixa.valor_por_pedido)}/ped
                  </strong>
                  <button
                    type="button"
                    onClick={() => openEditTier(faixa)}
                    title="Editar faixa"
                    className="w-7 h-7 rounded-md border border-border bg-surface text-ink inline-flex items-center justify-center cursor-pointer"
                  >
                    <Edit2 className="w-3.5 h-3.5 text-primary" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setDeletingFaixa(faixa)}
                    aria-label={`Excluir faixa ${formatTierRangeLabel(faixa)}`}
                    className="w-7 h-7 rounded-md border border-rose-200 dark:border-rose-800/60 bg-rose-50 dark:bg-rose-950/40 text-rose-600 dark:text-rose-400 inline-flex items-center justify-center cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </GemaCard>

      {/* Conta Corrente & Lançamentos Financeiros dos Vendedores (Sincronizado com aba Finanças) */}
      <AdminSellerLedgerSection
        sellers={activeSellers}
        refreshTrigger={refreshTrigger + ledgerRefreshKey}
        externalOpenRequest={ledgerOpenReq}
        onChanged={() => {
          void loadCommissions();
          onCommissionChanged?.();
        }}
      />

      {/* Modal: Pagar Comissão & Enviar Comprovante */}
      <ModalShell
        open={Boolean(payoutTarget)}
        onClose={() => !paying && setPayoutTarget(null)}
        title="Pagar Comissão & Comprovante"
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
          <form onSubmit={handleConfirmPayout} className="p-4 space-y-3">
            <SupabaseErrorAlert
              error={payoutModalError}
              onDismiss={() => setPayoutModalError(null)}
            />

            <div className="p-3 rounded-xl bg-surface-2 border border-border space-y-2">
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="text-muted">Saldo a Pagar</span>
                <strong className="font-mono-num text-base font-extrabold text-emerald-600 dark:text-emerald-400">
                  {formatBRL(payoutTarget.saldo_a_receber)}
                </strong>
              </div>
              <div className="flex items-center justify-between gap-2 text-[11px] text-muted">
                <span>Entregas: {payoutTarget.pedidos_entregues}</span>
                <span>Já pago: {formatBRL(payoutTarget.valor_ja_pago)}</span>
              </div>

              <div className="pt-2 border-t border-border flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <span className="block text-[10px] font-bold uppercase text-muted">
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
                    className="h-8"
                  >
                    {copiedPixId === payoutTarget.vendedor_id ? 'Copiada' : 'Copiar'}
                  </Button>
                )}
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div className="space-y-1">
                <label className="block text-[11px] font-semibold text-muted">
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
                  className="w-full h-9 px-3 bg-surface-2 border border-border rounded-lg text-base sm:text-sm font-mono-num text-ink outline-none focus:border-primary"
                />
              </div>

              <div className="space-y-1">
                <label className="block text-[11px] font-semibold text-muted">
                  Data do Pagamento *
                </label>
                <input
                  required
                  type="date"
                  value={payoutData}
                  onChange={(e) => setPayoutData(e.target.value)}
                  className="w-full h-9 px-3 bg-surface-2 border border-border rounded-lg text-base sm:text-sm text-ink outline-none focus:border-primary"
                />
              </div>
            </div>

            <div className="space-y-1">
              <label className="block text-[11px] font-semibold text-muted">
                Forma de Pagamento
              </label>
              <div className="grid grid-cols-4 gap-1.5">
                {SELLER_PAYMENT_METHODS.map((pm) => (
                  <button
                    key={pm}
                    type="button"
                    onClick={() => setPayoutFormaPagamento(pm)}
                    className={`h-8 rounded-lg border text-[11px] font-bold cursor-pointer transition-colors ${
                      payoutFormaPagamento === pm
                        ? 'bg-primary text-white border-primary'
                        : 'bg-surface-2 border-border text-ink hover:border-primary/40'
                    }`}
                  >
                    {pm}
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-1">
              <label className="block text-[11px] font-semibold text-muted">
                Comprovante do Pix (opcional)
              </label>
              <label className="w-full min-h-[44px] px-3 py-2 rounded-lg border border-dashed border-primary/50 bg-primary-soft/35 hover:bg-primary-soft/60 flex items-center justify-between gap-2 cursor-pointer transition-colors">
                <div className="flex items-center gap-2 min-w-0">
                  <Upload className="w-4 h-4 text-primary shrink-0" />
                  <span className="text-xs font-semibold text-ink truncate">
                    {payoutFile ? payoutFile.name : 'Anexar PNG, JPG ou PDF'}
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
                    className="p-1 rounded-md text-muted hover:text-ink"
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

            <div className="space-y-1">
              <label className="block text-[11px] font-semibold text-muted">
                Observação (opcional)
              </label>
              <input
                type="text"
                placeholder="Ex: Pix pago sexta-feira"
                value={payoutObs}
                onChange={(e) => setPayoutObs(e.target.value)}
                className="w-full h-9 px-3 bg-surface-2 border border-border rounded-lg text-base sm:text-sm text-ink outline-none focus:border-primary"
              />
            </div>

            <div className="flex gap-2 pt-1">
              <Button
                type="button"
                variant="secondary"
                disabled={paying}
                onClick={() => setPayoutTarget(null)}
                className="flex-1 h-9"
              >
                Cancelar
              </Button>
              <Button
                type="submit"
                variant="gradient"
                loading={paying}
                className="flex-[2] h-9"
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
        subtitle="Remuneração progressiva por entregas no ciclo"
        icon={<Award className="w-5 h-5" />}
        headerTone="gradient"
        maxWidth="md"
      >
        <form onSubmit={handleSaveTier} className="p-4 space-y-3">
          <SupabaseErrorAlert
            error={tierModalError}
            onDismiss={() => setTierModalError(null)}
          />

          <div className="grid grid-cols-2 gap-2.5">
            <div className="space-y-1 min-w-0">
              <label className="block text-[11px] font-semibold text-muted">
                Qtd. Mínima *
              </label>
              <input
                required
                type="number"
                min="0"
                step="1"
                inputMode="numeric"
                value={qtdMinInput}
                onChange={(e) => setQtdMinInput(e.target.value)}
                className="w-full min-w-0 h-9 px-3 bg-surface-2 border border-border rounded-lg text-base sm:text-sm font-mono-num text-ink outline-none focus:border-primary"
              />
            </div>

            <div className="space-y-1 min-w-0">
              <label className="block text-[11px] font-semibold text-muted">
                Qtd. Máxima {semLimite ? '' : '*'}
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
                className="w-full min-w-0 h-9 px-3 bg-surface-2 border border-border rounded-lg text-base sm:text-sm font-mono-num text-ink outline-none focus:border-primary disabled:opacity-50"
              />
            </div>
          </div>

          <label className="flex items-center gap-2 p-2.5 rounded-lg bg-surface-2 border border-border cursor-pointer select-none">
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

          <div className="space-y-1">
            <label className="block text-[11px] font-semibold text-muted">
              Valor por Pedido Entregue (R$) *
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
              className="w-full h-9 px-3 bg-surface-2 border border-border rounded-lg text-base sm:text-sm font-mono-num text-ink outline-none focus:border-primary"
            />
          </div>

          <div className="flex gap-2 pt-1">
            <Button
              type="button"
              variant="secondary"
              disabled={savingTier}
              onClick={() => setIsTierModalOpen(false)}
              className="flex-1 h-9"
            >
              Cancelar
            </Button>
            <Button
              type="submit"
              variant="gradient"
              loading={savingTier}
              className="flex-[2] h-9"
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
        title="Excluir Faixa"
        subtitle={deletingFaixa ? formatTierRangeLabel(deletingFaixa) : undefined}
        icon={<Trash2 className="w-5 h-5" />}
        headerTone="danger"
        maxWidth="md"
      >
        <div className="p-4 space-y-3">
          <p className="text-xs text-ink leading-relaxed">
            Excluir esta faixa de remuneração? As comissões serão recalculadas automaticamente.
          </p>
          <div className="flex gap-2">
            <Button
              variant="outline"
              disabled={deleting}
              onClick={() => setDeletingFaixa(null)}
              className="flex-1 h-9"
            >
              Cancelar
            </Button>
            <Button
              variant="danger"
              loading={deleting}
              onClick={handleConfirmDeleteTier}
              className="flex-1 h-9"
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
        subtitle="Debita automaticamente da Conta Mercadorias no extrato."
        icon={<Megaphone className="w-5 h-5" />}
        headerTone="gradient"
        maxWidth="md"
      >
        <form onSubmit={handleSaveAdSpend} className="p-4 space-y-3">
          <SupabaseErrorAlert
            error={adModalError}
            onDismiss={() => setAdModalError(null)}
          />

          <div className="space-y-1">
            <label className="block text-[11px] font-semibold text-muted">
              Vendedor Patrocinado *
            </label>
            <select
              required
              value={adVendedorId}
              onChange={(e) => setAdVendedorId(e.target.value)}
              className="w-full min-w-0 h-9 px-3 bg-surface-2 border border-border rounded-lg text-base sm:text-sm font-semibold text-ink outline-none focus:border-primary"
            >
              <option value="">Selecione um vendedor ativo...</option>
              {activeSellers.map((seller) => (
                <option key={seller.id} value={seller.id}>
                  {seller.nome}
                </option>
              ))}
            </select>
          </div>

          <div className="grid grid-cols-2 gap-2.5">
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
                placeholder="Ex: 30,00"
                value={adValor}
                onChange={(e) => setAdValor(e.target.value)}
                className="w-full min-w-0 h-9 px-3 bg-surface-2 border border-border rounded-lg text-base sm:text-sm font-mono-num text-ink outline-none focus:border-primary"
              />
            </div>

            <div className="space-y-1 min-w-0">
              <label className="block text-[11px] font-semibold text-muted">
                Data *
              </label>
              <input
                required
                type="date"
                value={adData}
                onChange={(e) => setAdData(e.target.value)}
                className="w-full min-w-0 h-9 px-3 bg-surface-2 border border-border rounded-lg text-base sm:text-sm text-ink outline-none focus:border-primary"
              />
            </div>
          </div>

          <div className="space-y-1">
            <label className="block text-[11px] font-semibold text-muted">
              Plataforma *
            </label>
            <select
              required
              value={adPlataforma}
              onChange={(e) => setAdPlataforma(e.target.value)}
              className="w-full min-w-0 h-9 px-3 bg-surface-2 border border-border rounded-lg text-base sm:text-sm font-semibold text-ink outline-none focus:border-primary"
            >
              <option value="Meta / Instagram">Meta / Instagram</option>
              <option value="WhatsApp Ads">WhatsApp Ads</option>
              <option value="Google">Google</option>
              <option value="Outro">Outro</option>
            </select>
          </div>

          <div className="space-y-1">
            <label className="block text-[11px] font-semibold text-muted">
              Observação (opcional)
            </label>
            <input
              type="text"
              placeholder="Ex: Campanha semana / Tráfego local"
              value={adObs}
              onChange={(e) => setAdObs(e.target.value)}
              className="w-full min-w-0 h-9 px-3 bg-surface-2 border border-border rounded-lg text-base sm:text-sm text-ink outline-none focus:border-primary"
            />
          </div>

          <div className="flex gap-2 pt-1">
            <Button
              type="button"
              variant="secondary"
              disabled={savingAd}
              onClick={() => setIsAdModalOpen(false)}
              className="flex-1 h-9"
            >
              Cancelar
            </Button>
            <Button
              type="submit"
              variant="gradient"
              loading={savingAd}
              className="flex-[2] h-9"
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
        <div className="p-4 space-y-3">
          <p className="text-xs text-ink leading-relaxed">
            Remover este lançamento de anúncio? O CPA e Lucro Líquido do vendedor serão atualizados.
          </p>
          {deletingAporte && (
            <div className="p-2.5 rounded-lg bg-surface-2 border border-border text-xs">
              <p className="font-bold text-ink">
                {deletingAporte.vendedor_nome} · {deletingAporte.plataforma}
              </p>
              <p className="text-muted">
                Valor:{' '}
                <strong className="font-mono-num text-rose-600 dark:text-rose-400">
                  {formatBRL(deletingAporte.valor)}
                </strong>
              </p>
            </div>
          )}
          <div className="flex gap-2">
            <Button
              variant="outline"
              disabled={deletingAd}
              onClick={() => setDeletingAporte(null)}
              className="flex-1 h-9"
            >
              Cancelar
            </Button>
            <Button
              variant="danger"
              loading={deletingAd}
              onClick={handleConfirmDeleteAporte}
              className="flex-1 h-9"
            >
              Sim, Excluir
            </Button>
          </div>
        </div>
      </ModalShell>

      {currentUser && (
        <FechamentoRevisaoChatModal
          open={Boolean(chatFechamento)}
          fechamento={chatFechamento}
          currentUser={currentUser}
          faixas={faixas}
          onClose={() => setChatFechamento(null)}
          onUpdated={(updated) => {
            if (updated) {
              setFechamentos((prev) =>
                prev.map((item) =>
                  item.id === updated.id ? { ...item, ...updated } : item
                )
              );
              setChatFechamento(updated);
            }
            void loadCommissions();
            onCommissionChanged?.();
          }}
        />
      )}
    </div>
  );
};
