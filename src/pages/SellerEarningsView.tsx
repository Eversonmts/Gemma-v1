import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  Award,
  Calendar,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ClipboardCheck,
  ExternalLink,
  FileText,
  KeyRound,
  ListChecks,
  MessageSquareWarning,
  Package,
  RefreshCw,
  Save,
  ShieldCheck,
  TrendingUp,
  Truck,
  Wallet,
} from 'lucide-react';
import toast from 'react-hot-toast';
import {
  fetchComissaoFaixas,
  fetchSellerCommissionPayments,
  fetchSellerWeeklyCommissions,
  formatTierRangeLabel,
  formatWeeklyCycleRange,
  getThursdayCycleRange,
  isCurrentWeeklyCycle,
  isCycleClosed,
  resolveSellerTier,
  updateSellerPixKey,
} from '../lib/commissionApi';
import {
  fetchFechamentoPedidosDetalhados,
  fetchFechamentosSemanais,
  formatAssinaturaDataHora,
  formatPeriodoCurto,
  triggerGerarFechamentoSemanalAutomatico,
} from '../lib/fechamentosApi';
import { extractLocalISODate, formatBRL, formatShortDate } from '../lib/format';
import {
  ComissaoFaixa,
  ComissaoPagamento,
  FechamentoPedidoDetalhe,
  FechamentoSemanalVendedor,
  FinanceiroComissaoSemanal,
  UsuarioEquipe,
} from '../types/gema';
import { FechamentoRevisaoChatModal } from '../components/FechamentoRevisaoChatModal';
import { FechamentoSignatureModal } from '../components/FechamentoSignatureModal';
import { SellerFinancePanel } from '../components/SellerFinancePanel';
import { SupabaseErrorAlert, SupabaseErrorState } from '../components/SupabaseErrorAlert';
import { GemaCard, StatCard } from '../components/ui/Card';
import { Button } from '../components/ui/Button';
import { Badge } from '../components/ui/Badge';
import { SkeletonBlock } from '../components/ui/Skeleton';

interface SellerEarningsViewProps {
  refreshTrigger: number;
  currentUser: UsuarioEquipe;
  onProfileUpdated: () => void;
  onOpenOrders?: () => void;
}

const PIX_TYPES = ['CPF', 'CNPJ', 'Celular', 'E-mail', 'Chave Aleatória'] as const;

export const SellerEarningsView: React.FC<SellerEarningsViewProps> = ({
  refreshTrigger,
  currentUser,
  onProfileUpdated,
  onOpenOrders,
}) => {
  const [cycles, setCycles] = useState<FinanceiroComissaoSemanal[]>([]);
  const [selectedCicloChave, setSelectedCicloChave] = useState<string>('');
  const [payments, setPayments] = useState<ComissaoPagamento[]>([]);
  const [faixas, setFaixas] = useState<ComissaoFaixa[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<SupabaseErrorState | null>(null);

  const [tipoChavePix, setTipoChavePix] = useState<string>(
    currentUser.tipo_chave_pix || 'CPF'
  );
  const [chavePix, setChavePix] = useState<string>(currentUser.chave_pix || '');
  const [savingPix, setSavingPix] = useState(false);
  const [showCountedOrders, setShowCountedOrders] = useState(false);

  // Fechamento Semanal (Conferência, Revisão e Assinatura)
  const [fechamentos, setFechamentos] = useState<FechamentoSemanalVendedor[]>([]);
  const [selectedFechamentoId, setSelectedFechamentoId] = useState<string>('');
  const [fechamentoPedidos, setFechamentoPedidos] = useState<FechamentoPedidoDetalhe[]>([]);
  const [loadingFechamentoPedidos, setLoadingFechamentoPedidos] = useState(false);
  const [showFechamentoOrders, setShowFechamentoOrders] = useState(true);
  const [signatureTarget, setSignatureTarget] =
    useState<FechamentoSemanalVendedor | null>(null);
  const [revisionTarget, setRevisionTarget] =
    useState<FechamentoSemanalVendedor | null>(null);

  useEffect(() => {
    setTipoChavePix(currentUser.tipo_chave_pix || 'CPF');
    setChavePix(currentUser.chave_pix || '');
  }, [currentUser.tipo_chave_pix, currentUser.chave_pix]);

  const loadData = useCallback(async () => {
    if (!currentUser.id) return;
    setLoading(true);
    setError(null);

    // Background RPC trigger ensures the closed Mon–Sun week is generated before fetching
    await triggerGerarFechamentoSemanalAutomatico();

    const [cyclesRes, paymentsRes, faixasRes, fechamentosRes] = await Promise.all([
      fetchSellerWeeklyCommissions(currentUser.id, currentUser.nome),
      fetchSellerCommissionPayments(currentUser.id),
      fetchComissaoFaixas(),
      fetchFechamentosSemanais({ vendedorId: currentUser.id }),
    ]);

    if (!cyclesRes.ok && cyclesRes.error) {
      setError(cyclesRes.error);
      setLoading(false);
      return;
    }
    if (!paymentsRes.ok && paymentsRes.error) {
      setError(paymentsRes.error);
      setLoading(false);
      return;
    }
    if (!faixasRes.ok && faixasRes.error) {
      setError(faixasRes.error);
      setLoading(false);
      return;
    }

    setCycles(cyclesRes.data || []);
    setPayments(paymentsRes.data || []);
    setFaixas(faixasRes.data || []);
    if (fechamentosRes.ok && fechamentosRes.data) {
      setFechamentos(fechamentosRes.data);
    }
    setLoading(false);
  }, [currentUser.id, currentUser.nome]);

  useEffect(() => {
    loadData();
  }, [loadData, refreshTrigger]);

  // Prioritize pending / revision closings, otherwise select the most recent closing
  useEffect(() => {
    if (fechamentos.length === 0) {
      setSelectedFechamentoId('');
      return;
    }
    if (selectedFechamentoId && fechamentos.some((f) => f.id === selectedFechamentoId)) {
      return;
    }
    const pending = fechamentos.find(
      (f) => f.status === 'pendente_revisao' || f.status === 'revisao_solicitada'
    );
    setSelectedFechamentoId((pending || fechamentos[0]).id);
  }, [fechamentos, selectedFechamentoId]);

  const activeFechamento = useMemo(() => {
    if (fechamentos.length === 0) return null;
    return fechamentos.find((f) => f.id === selectedFechamentoId) || fechamentos[0];
  }, [fechamentos, selectedFechamentoId]);

  const pendingFechamentosCount = useMemo(
    () =>
      fechamentos.filter(
        (f) => f.status === 'pendente_revisao' || f.status === 'revisao_solicitada'
      ).length,
    [fechamentos]
  );

  useEffect(() => {
    if (!activeFechamento) {
      setFechamentoPedidos([]);
      return;
    }
    let active = true;
    const loadDetails = async () => {
      setLoadingFechamentoPedidos(true);
      const res = await fetchFechamentoPedidosDetalhados({
        vendedorId: currentUser.id,
        vendedorNome: currentUser.nome,
        inicio: activeFechamento.semana_inicio,
        fim: activeFechamento.semana_fim,
      });
      if (!active) return;
      setLoadingFechamentoPedidos(false);
      if (res.ok && res.data) {
        setFechamentoPedidos(res.data.pedidos);
      } else {
        setFechamentoPedidos([]);
      }
    };
    void loadDetails();
    return () => {
      active = false;
    };
  }, [
    activeFechamento?.id,
    activeFechamento?.semana_inicio,
    activeFechamento?.semana_fim,
    currentUser.id,
    currentUser.nome,
    refreshTrigger,
  ]);

  useEffect(() => {
    if (cycles.length === 0) return;
    if (
      selectedCicloChave &&
      cycles.some((c) => c.ciclo_chave === selectedCicloChave)
    ) {
      return;
    }
    const current = cycles.find((c) =>
      isCurrentWeeklyCycle(c.ciclo_inicio, c.ciclo_fim)
    );
    setSelectedCicloChave((current || cycles[0]).ciclo_chave);
  }, [cycles, selectedCicloChave]);

  const activeCycle = useMemo<FinanceiroComissaoSemanal>(() => {
    const found = cycles.find((c) => c.ciclo_chave === selectedCicloChave) || cycles[0];
    if (found) return found;

    const fallback = getThursdayCycleRange();
    return {
      vendedor_id: currentUser.id,
      vendedor_nome: currentUser.nome,
      vendedor_ativo: currentUser.ativo,
      ativo: currentUser.ativo,
      perfil: currentUser.perfil,
      tipo_chave_pix: currentUser.tipo_chave_pix ?? null,
      chave_pix: currentUser.chave_pix ?? null,
      ciclo_chave: fallback.inicio,
      ciclo_inicio: fallback.inicio,
      ciclo_fim: fallback.fim,
      ciclo_label: fallback.label,
      total_pedidos: 0,
      pedidos_pendentes: 0,
      pedidos_em_rota: 0,
      pedidos_entregues: 0,
      pedidos_cancelados: 0,
      volume_total_vendas: 0,
      faixa_id: null,
      faixa_descricao: null,
      qtd_min: null,
      qtd_max: null,
      valor_por_pedido: 0,
      valor_comissao_total: 0,
      valor_ja_pago: 0,
      saldo_a_receber: 0,
      ganho_projetado_total: 0,
    };
  }, [cycles, selectedCicloChave, currentUser]);

  const closedCycleWithPending = useMemo(() => {
    return (
      cycles.find(
        (c) =>
          isCycleClosed(c.ciclo_fim) &&
          c.saldo_a_receber > 0.009 &&
          c.ciclo_chave !== activeCycle.ciclo_chave
      ) || null
    );
  }, [cycles, activeCycle.ciclo_chave]);

  const totalRecebidoHistorico = useMemo(() => {
    return payments.reduce((sum, p) => sum + (Number(p.valor_pago) || 0), 0);
  }, [payments]);

  const totalComissoesGeradas = useMemo(() => {
    return Number(
      cycles
        .reduce((sum, c) => sum + (Number(c.valor_comissao_total) || 0), 0)
        .toFixed(2)
    );
  }, [cycles]);

  const tierInfo = useMemo(
    () => resolveSellerTier(activeCycle.pedidos_entregues, faixas, activeCycle),
    [activeCycle, faixas]
  );

  const progressPercent = tierInfo.nextTier
    ? Math.min(
        100,
        Math.round(
          (activeCycle.pedidos_entregues / Math.max(1, tierInfo.nextTier.qtd_min)) * 100
        )
      )
    : activeCycle.pedidos_entregues > 0
      ? 100
      : 0;

  const isCurrentSelected = isCurrentWeeklyCycle(
    activeCycle.ciclo_inicio,
    activeCycle.ciclo_fim
  );
  const isClosedSelected = isCycleClosed(activeCycle.ciclo_fim);

  const handleSavePix = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanKey = chavePix.trim();
    if (!cleanKey) {
      toast.error('Informe sua chave Pix para recebimento');
      return;
    }

    setSavingPix(true);
    const res = await updateSellerPixKey({
      vendedorId: currentUser.id,
      tipoChavePix,
      chavePix: cleanKey,
    });
    setSavingPix(false);

    if (!res.ok) {
      if (res.error) setError(res.error);
      return;
    }

    toast.success('Chave Pix salva! Visível para o pagamento de sexta-feira.');
    onProfileUpdated();
    await loadData();
  };

  return (
    <div className="w-full max-w-full min-w-0 overflow-x-hidden space-y-3">
      {/* Compact Header */}
      <div className="flex items-center justify-between gap-2 min-w-0">
        <div className="min-w-0">
          <h1 className="font-display text-sm sm:text-base font-bold text-ink truncate">
            Finanças
          </h1>
          <p className="text-[11px] text-muted truncate">
            Comissões, adiantamentos, bônus e extrato em tempo real
          </p>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {onOpenOrders && (
            <Button
              variant="outline"
              size="sm"
              onClick={onOpenOrders}
              leftIcon={<Truck className="w-3.5 h-3.5 text-primary" />}
              className="h-8 px-2.5 text-xs rounded-lg"
            >
              Pedidos
            </Button>
          )}
          <button
            type="button"
            onClick={loadData}
            title="Atualizar"
            aria-label="Atualizar finanças"
            className="w-8 h-8 rounded-lg border border-border bg-surface text-ink inline-flex items-center justify-center cursor-pointer hover:border-primary/40"
          >
            <RefreshCw className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Resumo Financeiro + Extrato Detalhado (vw_resumo_financeiro_vendedor & vendedor_financeiro_lancamentos) */}
      <SellerFinancePanel
        vendedorId={currentUser.id}
        totalComissoesGeradas={totalComissoesGeradas}
        valorPorPedidoAtual={
          activeCycle.valor_por_pedido ||
          tierInfo.currentTier?.valor_por_pedido ||
          faixas[0]?.valor_por_pedido ||
          10
        }
        refreshTrigger={refreshTrigger}
      />

      {/* Card Destacado: Fechamento Semanal para Conferência */}
      {activeFechamento && (
        <GemaCard
          padding="none"
          className={`w-full max-w-full overflow-hidden border-2 ${
            activeFechamento.status === 'pendente_revisao'
              ? 'border-primary/55 shadow-md'
              : activeFechamento.status === 'revisao_solicitada'
                ? 'border-amber-400 dark:border-amber-700'
                : 'border-emerald-300 dark:border-emerald-800/70'
          }`}
        >
          {/* Card Header */}
          <div
            className={`px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 border-b ${
              activeFechamento.status === 'pendente_revisao'
                ? 'gema-gradient text-white border-white/15'
                : activeFechamento.status === 'revisao_solicitada'
                  ? 'bg-amber-50 dark:bg-amber-950/40 border-amber-200 dark:border-amber-800/60'
                  : 'bg-emerald-50/70 dark:bg-emerald-950/35 border-emerald-200 dark:border-emerald-800/50'
            }`}
          >
            <div className="flex items-center gap-2 min-w-0">
              <ClipboardCheck
                className={`w-4 h-4 shrink-0 ${
                  activeFechamento.status === 'pendente_revisao'
                    ? 'text-white'
                    : activeFechamento.status === 'revisao_solicitada'
                      ? 'text-amber-700 dark:text-amber-300'
                      : 'text-emerald-700 dark:text-emerald-400'
                }`}
              />
              <div className="min-w-0">
                <h2
                  className={`font-display text-xs sm:text-sm font-bold truncate ${
                    activeFechamento.status === 'pendente_revisao' ? 'text-white' : 'text-ink'
                  }`}
                >
                  Fechamento Semanal para Conferência
                </h2>
                <p
                  className={`text-[11px] truncate ${
                    activeFechamento.status === 'pendente_revisao'
                      ? 'text-white/85'
                      : 'text-muted'
                  }`}
                >
                  Período:{' '}
                  <strong>
                    {formatPeriodoCurto(
                      activeFechamento.semana_inicio,
                      activeFechamento.semana_fim
                    )}
                  </strong>
                  {pendingFechamentosCount > 1
                    ? ` · ${pendingFechamentosCount} pendentes`
                    : ''}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              {fechamentos.length > 1 && (
                <select
                  value={activeFechamento.id}
                  onChange={(e) => setSelectedFechamentoId(e.target.value)}
                  aria-label="Selecionar fechamento semanal"
                  className="h-7 px-2 rounded-lg border border-border bg-surface text-ink text-[11px] font-semibold outline-none"
                >
                  {fechamentos.map((f) => (
                    <option key={f.id} value={f.id}>
                      {formatPeriodoCurto(f.semana_inicio, f.semana_fim)}{' '}
                      {f.status === 'aprovado'
                        ? '(Validado)'
                        : f.status === 'revisao_solicitada'
                          ? '(Em Revisão)'
                          : '(Conferir)'}
                    </option>
                  ))}
                </select>
              )}

              <Badge
                tone={
                  activeFechamento.status === 'aprovado'
                    ? 'success'
                    : activeFechamento.status === 'revisao_solicitada'
                      ? 'warning'
                      : 'purple'
                }
              >
                {activeFechamento.status === 'aprovado'
                  ? '✔ Validado'
                  : activeFechamento.status === 'revisao_solicitada'
                    ? '⚠️ Revisão Solicitada'
                    : 'Aguardando Visto'}
              </Badge>
            </div>
          </div>

          <div className="p-3 space-y-2.5">
            {/* 4 Key Weekly Closing KPIs */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              <div className="p-2 rounded-lg bg-surface-2 border border-border/80 min-w-0">
                <span className="block text-[10px] font-semibold text-muted truncate">
                  Qtd. de Pedidos
                </span>
                <strong className="font-mono-num text-sm font-bold text-ink block truncate">
                  {activeFechamento.qtd_pedidos}
                </strong>
              </div>

              <div className="p-2 rounded-lg bg-surface-2 border border-border/80 min-w-0">
                <span className="block text-[10px] font-semibold text-muted truncate">
                  Qtd. de Mercadorias
                </span>
                <strong className="font-mono-num text-sm font-bold text-ink block truncate">
                  {activeFechamento.qtd_mercadorias} un
                </strong>
              </div>

              <div className="p-2 rounded-lg bg-surface-2 border border-border/80 min-w-0">
                <span className="block text-[10px] font-semibold text-muted truncate">
                  Valor Total Cobrado
                </span>
                <strong className="font-mono-num text-sm font-bold text-ink block truncate">
                  {formatBRL(activeFechamento.valor_total_cobrado)}
                </strong>
              </div>

              <div className="p-2 rounded-lg bg-emerald-50/75 dark:bg-emerald-950/35 border border-emerald-200 dark:border-emerald-800/60 min-w-0">
                <span className="block text-[10px] font-semibold text-emerald-800 dark:text-emerald-300 truncate">
                  Comissão da Semana
                </span>
                <strong className="font-mono-num text-sm font-extrabold text-emerald-700 dark:text-emerald-400 block truncate">
                  {formatBRL(activeFechamento.valor_comissao)}
                </strong>
              </div>
            </div>

            {/* Signed Stamp when approved */}
            {activeFechamento.status === 'aprovado' &&
              activeFechamento.assinado_por_nome && (
                <div className="px-3 py-2 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800/60 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-xs font-bold text-emerald-800 dark:text-emerald-300">
                    <ShieldCheck className="w-4 h-4 shrink-0" />
                    <span>
                      ✔ Validado por {activeFechamento.assinado_por_nome} em{' '}
                      {formatAssinaturaDataHora(activeFechamento.assinado_em)}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setRevisionTarget(activeFechamento)}
                    className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-300 hover:underline cursor-pointer"
                  >
                    Ver conversa / histórico
                  </button>
                </div>
              )}

            {/* Revision Alert Note */}
            {activeFechamento.status === 'revisao_solicitada' && (
              <div className="px-3 py-2 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/60 flex items-center justify-between gap-2 text-xs">
                <div className="flex items-center gap-2 min-w-0 text-amber-900 dark:text-amber-200 font-semibold">
                  <AlertTriangle className="w-4 h-4 shrink-0 text-amber-600 dark:text-amber-400" />
                  <span className="truncate">
                    Revisão solicitada. Aguardando atualização do administrador.
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setRevisionTarget(activeFechamento)}
                  className="text-[11px] font-bold text-amber-900 dark:text-amber-200 underline shrink-0 cursor-pointer"
                >
                  Abrir chat
                </button>
              </div>
            )}

            {/* Detailed List of Delivered Orders in this Closed Week */}
            <div className="rounded-xl border border-border overflow-hidden">
              <button
                type="button"
                onClick={() => setShowFechamentoOrders((v) => !v)}
                className="w-full px-3 py-2 bg-surface-2 hover:bg-primary-soft/45 flex items-center justify-between gap-2 text-xs font-bold text-ink cursor-pointer transition-colors"
              >
                <span className="inline-flex items-center gap-1.5 min-w-0 truncate">
                  <Package className="w-3.5 h-3.5 text-primary shrink-0" />
                  <span className="truncate">
                    Pedidos Entregues na Semana ({fechamentoPedidos.length})
                  </span>
                </span>
                {showFechamentoOrders ? (
                  <ChevronUp className="w-4 h-4 text-muted shrink-0" />
                ) : (
                  <ChevronDown className="w-4 h-4 text-muted shrink-0" />
                )}
              </button>

              {showFechamentoOrders && (
                <div className="border-t border-border bg-surface">
                  {loadingFechamentoPedidos ? (
                    <div className="p-2.5 space-y-1.5">
                      <SkeletonBlock className="h-9 w-full rounded-lg" />
                      <SkeletonBlock className="h-9 w-full rounded-lg" />
                    </div>
                  ) : fechamentoPedidos.length === 0 ? (
                    <p className="px-3 py-3 text-xs text-muted text-center">
                      Nenhum pedido entregue encontrado para este período.
                    </p>
                  ) : (
                    <ul className="divide-y divide-border/80 max-h-60 overflow-y-auto">
                      {fechamentoPedidos.map((ord) => (
                        <li
                          key={ord.id}
                          className="px-3 py-2 flex items-start justify-between gap-2 text-xs hover:bg-surface-2/40"
                        >
                          <div className="min-w-0 flex-1 space-y-0.5">
                            <div className="flex items-center gap-1.5 min-w-0">
                              <span className="font-mono-num text-[11px] font-semibold text-primary shrink-0">
                                {formatShortDate(ord.data_referencia).slice(0, 5)}
                                {ord.hora_referencia ? ` ${ord.hora_referencia}` : ''}
                              </span>
                              <span className="font-bold text-ink truncate">
                                {ord.cliente_nome}
                              </span>
                              {ord.status_pagamento === 'fiado' && (
                                <span className="px-1 rounded text-[9px] font-semibold bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300 shrink-0">
                                  Fiado
                                </span>
                              )}
                            </div>
                            <p className="text-[11px] text-muted truncate">
                              {ord.itens_resumo}
                            </p>
                          </div>

                          <div className="text-right shrink-0">
                            <strong className="font-mono-num text-xs font-bold text-emerald-700 dark:text-emerald-400 block">
                              {formatBRL(ord.valor_total)}
                            </strong>
                            <span className="text-[10px] font-mono-num text-muted">
                              {ord.qtd_mercadorias} un
                            </span>
                          </div>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              )}
            </div>

            {/* Footer Action Buttons (for pending_revisao or revisao_solicitada) */}
            {(activeFechamento.status === 'pendente_revisao' ||
              activeFechamento.status === 'revisao_solicitada') && (
              <div className="pt-1 flex flex-col sm:flex-row gap-2">
                <Button
                  type="button"
                  variant="gradient"
                  onClick={() => setSignatureTarget(activeFechamento)}
                  leftIcon={<CheckCircle2 className="w-4 h-4" />}
                  className="flex-1 h-10 text-xs font-bold rounded-xl"
                >
                  ✅ Tudo Certo — Confirmar e Assinar
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setRevisionTarget(activeFechamento)}
                  leftIcon={<MessageSquareWarning className="w-4 h-4 text-amber-600" />}
                  className="flex-1 h-10 text-xs font-bold rounded-xl border-amber-400/70 text-amber-800 dark:text-amber-200 hover:bg-amber-50 dark:hover:bg-amber-950/40"
                >
                  {activeFechamento.status === 'revisao_solicitada'
                    ? '⚠️ Abrir Chat da Revisão'
                    : '⚠️ Solicitar Revisão'}
                </Button>
              </div>
            )}
          </div>
        </GemaCard>
      )}

      {/* Compact Cycle Selector Banner */}
      <GemaCard padding="sm" className="w-full max-w-full space-y-2">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <Calendar className="w-4 h-4 text-primary shrink-0" />
            <span className="text-xs font-bold text-ink truncate">
              {activeCycle.ciclo_label ||
                formatWeeklyCycleRange(
                  activeCycle.ciclo_inicio,
                  activeCycle.ciclo_fim,
                  activeCycle.ciclo_chave
                )}
            </span>
            <Badge
              tone={
                isCurrentSelected
                  ? 'purple'
                  : isClosedSelected && activeCycle.saldo_a_receber > 0.009
                    ? 'warning'
                    : 'success'
              }
            >
              {isCurrentSelected
                ? 'Atual'
                : isClosedSelected && activeCycle.saldo_a_receber > 0.009
                  ? 'Pgto Sexta'
                  : 'Quitado'}
            </Badge>
          </div>

          {cycles.length > 1 && (
            <select
              value={activeCycle.ciclo_chave}
              onChange={(e) => setSelectedCicloChave(e.target.value)}
              aria-label="Selecionar ciclo semanal"
              className="w-full sm:w-auto max-w-full min-w-0 h-9 px-2.5 bg-surface-2 border border-border rounded-lg text-base sm:text-xs font-semibold text-ink outline-none focus:border-primary"
            >
              {cycles.map((c) => {
                const current = isCurrentWeeklyCycle(c.ciclo_inicio, c.ciclo_fim);
                return (
                  <option key={c.ciclo_chave} value={c.ciclo_chave}>
                    {c.ciclo_label}
                    {current
                      ? ' (Atual)'
                      : c.saldo_a_receber > 0.009
                        ? ` (${formatBRL(c.saldo_a_receber)})`
                        : ''}
                  </option>
                );
              })}
            </select>
          )}
        </div>

        {closedCycleWithPending && (
          <div className="py-1.5 px-2.5 rounded-lg bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/60 flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 min-w-0">
              <AlertCircle className="w-3.5 h-3.5 text-amber-700 dark:text-amber-300 shrink-0" />
              <p className="text-[11px] font-semibold text-amber-950 dark:text-amber-200 truncate">
                A receber ({closedCycleWithPending.ciclo_label}):{' '}
                {formatBRL(closedCycleWithPending.saldo_a_receber)}
              </p>
            </div>
            <button
              type="button"
              onClick={() => setSelectedCicloChave(closedCycleWithPending.ciclo_chave)}
              className="h-7 px-2 rounded-md bg-amber-900 dark:bg-amber-500 dark:text-slate-950 text-white text-[11px] font-bold cursor-pointer shrink-0"
            >
              Ver
            </button>
          </div>
        )}
      </GemaCard>

      <SupabaseErrorAlert error={error} onDismiss={() => setError(null)} />

      {/* 2x2 Compact KPI Cards */}
      {loading ? (
        <div className="grid grid-cols-2 xl:grid-cols-4 gap-2">
          {[1, 2, 3, 4].map((i) => (
            <SkeletonBlock key={i} className="h-24 w-full rounded-xl" />
          ))}
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
          <StatCard
            gradient
            label="Saldo a Receber (Ciclo)"
            value={formatBRL(activeCycle.saldo_a_receber)}
            helper={`Ger: ${formatBRL(activeCycle.valor_comissao_total)} · Pago: ${formatBRL(
              activeCycle.valor_ja_pago
            )}`}
            icon={<Wallet />}
            actionHint={`${formatBRL(activeCycle.valor_por_pedido)}/ped`}
          />

          <StatCard
            label="Já Recebido (Pix)"
            value={formatBRL(totalRecebidoHistorico)}
            helper={`${payments.length} pgto(s) Pix`}
            icon={<CheckCircle2 />}
            tone="success"
          />

          <StatCard
            label="Pedidos Ciclo"
            value={`${activeCycle.pedidos_entregues} entr.`}
            helper={`${
              activeCycle.pedidos_pendentes + activeCycle.pedidos_em_rota
            } ativos · ${activeCycle.pedidos_cancelados} canc`}
            icon={<Truck />}
            tone="warning"
            onClick={onOpenOrders}
          />
        </div>
      )}

      {/* Tier Progress + Pix Form */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-2.5">
        <GemaCard padding="sm" className="w-full max-w-full min-w-0 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-bold text-ink truncate">
              {tierInfo.nextTier
                ? `Faltam ${tierInfo.pedidosFaltantesProximaFaixa} entrega(s) p/ próxima faixa`
                : 'Meta Semanal'}
            </h2>
            <span className="text-[11px] font-semibold text-primary shrink-0">
              {tierInfo.rangeLabel}
            </span>
          </div>

          <div className="space-y-1">
            <div className="flex items-center justify-between text-[11px] font-semibold">
              <span className="text-muted">Progresso no ciclo</span>
              <span className="font-mono-num text-primary">
                {tierInfo.nextTier
                  ? `${activeCycle.pedidos_entregues}/${tierInfo.nextTier.qtd_min}`
                  : `${activeCycle.pedidos_entregues} entregues`}
              </span>
            </div>
            <div className="w-full h-2 rounded-full bg-surface-2 overflow-hidden border border-border">
              <div
                className="h-full rounded-full gema-gradient transition-all duration-500"
                style={{ width: `${progressPercent}%` }}
              />
            </div>
          </div>

          {faixas.length > 0 && (
            <div className="pt-2 border-t border-border space-y-1">
              <p className="text-[11px] font-semibold text-muted flex items-center gap-1">
                <Award className="w-3.5 h-3.5 text-primary" />
                Faixas Semanais
              </p>
              <ul className="space-y-1">
                {faixas.map((f) => {
                  const isCurrent = tierInfo.currentTier?.id === f.id;
                  return (
                    <li
                      key={f.id}
                      className={`px-2.5 py-1.5 rounded-lg text-xs flex items-center justify-between gap-2 border ${
                        isCurrent
                          ? 'bg-primary-soft border-primary/40 text-primary font-bold'
                          : 'bg-surface-2/60 border-border text-ink'
                      }`}
                    >
                      <span>{formatTierRangeLabel(f)}</span>
                      <span className="font-mono-num font-bold">
                        {formatBRL(f.valor_por_pedido)}/ped
                      </span>
                    </li>
                  );
                })}
              </ul>
            </div>
          )}

          {/* Lista de Auditoria Rápida do Vendedor */}
          <div className="pt-2 border-t border-border">
            <button
              type="button"
              onClick={() => setShowCountedOrders((v) => !v)}
              className="w-full h-8 px-2.5 rounded-lg bg-surface-2 hover:bg-primary-soft/60 border border-border text-xs font-semibold text-ink flex items-center justify-between gap-2 cursor-pointer transition-colors"
            >
              <span className="inline-flex items-center gap-1.5 min-w-0 truncate">
                <ListChecks className="w-3.5 h-3.5 text-primary shrink-0" />
                <span className="truncate">
                  Ver pedidos contabilizados ({(activeCycle.pedidos_contabilizados || []).length})
                </span>
              </span>
              {showCountedOrders ? (
                <ChevronUp className="w-3.5 h-3.5 text-muted shrink-0" />
              ) : (
                <ChevronDown className="w-3.5 h-3.5 text-muted shrink-0" />
              )}
            </button>

            {showCountedOrders && (
              <div className="mt-1.5 rounded-lg border border-border bg-surface-2/60 overflow-hidden">
                {(activeCycle.pedidos_contabilizados || []).length === 0 ? (
                  <p className="px-2.5 py-2 text-[11px] text-muted text-center">
                    Nenhum pedido entregue contabilizado neste ciclo ainda.
                  </p>
                ) : (
                  <ul className="divide-y divide-border/70 max-h-56 overflow-y-auto">
                    {(activeCycle.pedidos_contabilizados || []).map((ord) => (
                      <li
                        key={ord.id}
                        className="px-2.5 py-1.5 flex items-center justify-between gap-2 text-[11px]"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1 min-w-0">
                            <span className="font-semibold text-ink truncate">
                              {ord.cliente_nome}
                            </span>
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
        </GemaCard>

        {/* Minha Chave Pix */}
        <GemaCard padding="sm" className="w-full max-w-full min-w-0 space-y-2.5">
          <div className="flex items-center gap-2">
            <KeyRound className="w-4 h-4 text-primary shrink-0" />
            <div className="min-w-0">
              <h2 className="text-sm font-bold text-ink truncate">
                Minha Chave Pix
              </h2>
              <p className="text-[11px] text-muted truncate">
                Usada para pagamento toda sexta-feira
              </p>
            </div>
          </div>

          <form onSubmit={handleSavePix} className="space-y-2.5">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              <div className="space-y-1 min-w-0">
                <label className="block text-[11px] font-semibold text-muted">
                  Tipo *
                </label>
                <select
                  value={tipoChavePix}
                  onChange={(e) => setTipoChavePix(e.target.value)}
                  className="w-full min-w-0 h-9 px-2.5 bg-surface-2 border border-border rounded-lg text-base sm:text-xs font-medium text-ink outline-none focus:border-primary"
                >
                  {PIX_TYPES.map((t) => (
                    <option key={t} value={t}>
                      {t}
                    </option>
                  ))}
                </select>
              </div>

              <div className="sm:col-span-2 space-y-1 min-w-0">
                <label className="block text-[11px] font-semibold text-muted">
                  Chave Pix *
                </label>
                <input
                  required
                  type="text"
                  placeholder="Digite sua chave Pix..."
                  value={chavePix}
                  onChange={(e) => setChavePix(e.target.value)}
                  className="w-full min-w-0 h-9 px-3 bg-surface-2 border border-border rounded-lg text-base sm:text-sm font-mono-num text-ink outline-none focus:border-primary"
                />
              </div>
            </div>

            {currentUser.chave_pix && (
              <p className="text-[11px] text-muted truncate">
                Atual:{' '}
                <strong className="font-mono-num text-ink">
                  {currentUser.tipo_chave_pix ? `${currentUser.tipo_chave_pix}: ` : ''}
                  {currentUser.chave_pix}
                </strong>
              </p>
            )}

            <Button
              type="submit"
              variant="gradient"
              loading={savingPix}
              leftIcon={<Save className="w-3.5 h-3.5" />}
              className="w-full h-9 text-xs rounded-lg"
            >
              {savingPix ? 'Salvando...' : 'Salvar Chave Pix'}
            </Button>
          </form>
        </GemaCard>
      </div>

      {/* Histórico de Pagamentos & Comprovantes */}
      <GemaCard padding="none" className="w-full max-w-full overflow-hidden">
        <div className="px-3 py-2 border-b border-border flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 min-w-0">
            <FileText className="w-4 h-4 text-primary shrink-0" />
            <h2 className="text-sm font-bold text-ink truncate">
              Pagamentos &amp; Comprovantes ({payments.length})
            </h2>
          </div>
        </div>

        {loading ? (
          <div className="p-2.5 space-y-1.5">
            {[1, 2].map((i) => (
              <SkeletonBlock key={i} className="h-10 w-full rounded-lg" />
            ))}
          </div>
        ) : payments.length === 0 ? (
          <div className="p-3 text-xs text-muted text-center">
            Nenhum pagamento registrado ainda.
          </div>
        ) : (
          <ul className="divide-y divide-border">
            {payments.map((p) => {
              const dateIso = extractLocalISODate(p.pago_em || p.created_at);
              return (
                <li
                  key={p.id}
                  className="py-1.5 px-2.5 flex items-center justify-between gap-2 hover:bg-surface-2/40 transition-colors"
                >
                  <div className="min-w-0 flex-1">
                    <p className="text-xs font-semibold text-ink truncate">
                      {p.ciclo_label || p.ciclo_chave || 'Pagamento de Comissão'}
                      {p.qtd_pedidos_pagos !== null && p.qtd_pedidos_pagos !== undefined
                        ? ` · ${p.qtd_pedidos_pagos} ped`
                        : ''}
                    </p>
                    <p className="text-[11px] text-muted truncate tabular-nums">
                      {dateIso ? formatShortDate(dateIso) : '—'}
                      {p.observacao ? ` · ${p.observacao}` : ''}
                    </p>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <strong className="font-mono-num text-xs font-bold text-emerald-600 dark:text-emerald-400">
                      {formatBRL(p.valor_pago)}
                    </strong>

                    {p.comprovante_url && (
                      <a
                        href={p.comprovante_url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="h-7 px-2 rounded-md border border-primary/35 bg-primary-soft text-primary text-[11px] font-bold inline-flex items-center gap-1 whitespace-nowrap"
                      >
                        <ExternalLink className="w-3 h-3" />
                        Recibo
                      </a>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </GemaCard>

      {/* Modais: Assinatura Digital e Chat de Revisão */}
      <FechamentoSignatureModal
        open={Boolean(signatureTarget)}
        fechamento={signatureTarget}
        currentUser={currentUser}
        onClose={() => setSignatureTarget(null)}
        onSigned={(updated) => {
          setFechamentos((prev) =>
            prev.map((f) => (f.id === updated.id ? { ...f, ...updated } : f))
          );
          setSignatureTarget(null);
          onProfileUpdated();
          void loadData();
        }}
      />

      <FechamentoRevisaoChatModal
        open={Boolean(revisionTarget)}
        fechamento={revisionTarget}
        currentUser={currentUser}
        faixas={faixas}
        onClose={() => setRevisionTarget(null)}
        onUpdated={(updated) => {
          if (updated) {
            setFechamentos((prev) =>
              prev.map((f) => (f.id === updated.id ? { ...f, ...updated } : f))
            );
            setRevisionTarget(updated);
          }
          onProfileUpdated();
          void loadData();
        }}
      />
    </div>
  );
};
