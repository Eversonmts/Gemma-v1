import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  Award,
  Calendar,
  CheckCircle2,
  ExternalLink,
  FileText,
  KeyRound,
  RefreshCw,
  Save,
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
import { formatBRL, formatShortDate } from '../lib/format';
import {
  ComissaoFaixa,
  ComissaoPagamento,
  FinanceiroComissaoSemanal,
  UsuarioEquipe,
} from '../types/gema';
import { SupabaseErrorAlert, SupabaseErrorState } from '../components/SupabaseErrorAlert';
import { GemaCard, StatCard } from '../components/ui/Card';
import { Button } from '../components/ui/Button';
import { Badge } from '../components/ui/Badge';
import { EmptyState } from '../components/ui/EmptyState';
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

  // Pix form state
  const [tipoChavePix, setTipoChavePix] = useState<string>(
    currentUser.tipo_chave_pix || 'CPF'
  );
  const [chavePix, setChavePix] = useState<string>(currentUser.chave_pix || '');
  const [savingPix, setSavingPix] = useState(false);

  useEffect(() => {
    setTipoChavePix(currentUser.tipo_chave_pix || 'CPF');
    setChavePix(currentUser.chave_pix || '');
  }, [currentUser.tipo_chave_pix, currentUser.chave_pix]);

  const loadData = useCallback(async () => {
    if (!currentUser.id) return;
    setLoading(true);
    setError(null);

    const [cyclesRes, paymentsRes, faixasRes] = await Promise.all([
      fetchSellerWeeklyCommissions(currentUser.id),
      fetchSellerCommissionPayments(currentUser.id),
      fetchComissaoFaixas(),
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
    setLoading(false);
  }, [currentUser.id]);

  useEffect(() => {
    loadData();
  }, [loadData, refreshTrigger]);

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

    toast.success('Chave Pix salva! Ela já está visível para o pagamento de sexta-feira.');
    onProfileUpdated();
    await loadData();
  };

  return (
    <div className="w-full max-w-full min-w-0 space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="min-w-0">
          <div className="inline-flex items-center gap-2 mb-1">
            <Badge tone="purple">Meus Ganhos &amp; Pix</Badge>
          </div>
          <h1 className="font-display text-2xl sm:text-3xl font-extrabold tracking-tight text-ink">
            Comissões Semanais
          </h1>
          <p className="text-sm text-muted mt-0.5">
            Acompanhe seu saldo a receber, previsibilidade do ciclo e comprovantes via Pix.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {onOpenOrders && (
            <Button
              variant="outline"
              onClick={onOpenOrders}
              leftIcon={<Truck className="w-4 h-4 text-primary" />}
              className="min-h-[44px]"
            >
              Ver Pedidos
            </Button>
          )}
          <Button
            variant="secondary"
            onClick={loadData}
            leftIcon={<RefreshCw className="w-4 h-4" />}
            className="min-h-[44px]"
          >
            Atualizar
          </Button>
        </div>
      </div>

      {/* Weekly Schedule Explanation Banner */}
      <GemaCard
        padding="sm"
        className="w-full max-w-full border-primary/25 bg-gradient-to-br from-surface via-surface to-primary-soft/35 space-y-3"
      >
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="flex items-start sm:items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl gema-gradient text-white flex items-center justify-center shrink-0">
              <Calendar className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-display text-sm sm:text-base font-bold text-ink">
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
                    ? 'Ciclo Atual'
                    : isClosedSelected && activeCycle.saldo_a_receber > 0.009
                      ? 'Fechado · Pagamento Sexta'
                      : 'Ciclo Quitado'}
                </Badge>
              </div>
              <p className="text-xs text-muted mt-0.5 leading-relaxed">
                <strong className="text-ink">
                  Ciclo semanal: Quinta-feira (00:00) até Quarta-feira (23:59)
                </strong>{' '}
                • Conferência na Quinta • Pagamento toda Sexta-feira via Pix
              </p>
            </div>
          </div>

          {cycles.length > 1 && (
            <select
              value={activeCycle.ciclo_chave}
              onChange={(e) => setSelectedCicloChave(e.target.value)}
              aria-label="Selecionar ciclo semanal"
              className="w-full sm:w-auto max-w-full min-w-0 min-h-[44px] px-3.5 py-2 bg-surface border border-border rounded-xl text-sm font-semibold text-ink outline-none focus:border-primary"
            >
              {cycles.map((c) => {
                const current = isCurrentWeeklyCycle(c.ciclo_inicio, c.ciclo_fim);
                return (
                  <option key={c.ciclo_chave} value={c.ciclo_chave}>
                    {c.ciclo_label}
                    {current
                      ? ' (Atual)'
                      : c.saldo_a_receber > 0.009
                        ? ` (A receber: ${formatBRL(c.saldo_a_receber)})`
                        : ''}
                  </option>
                );
              })}
            </select>
          )}
        </div>

        {closedCycleWithPending && (
          <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/60 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
            <div className="flex items-start sm:items-center gap-2 min-w-0">
              <AlertCircle className="w-4 h-4 text-amber-700 dark:text-amber-300 shrink-0 mt-0.5 sm:mt-0" />
              <p className="text-xs font-medium text-amber-950 dark:text-amber-200">
                Você possui{' '}
                <strong className="font-mono-num">
                  {formatBRL(closedCycleWithPending.saldo_a_receber)}
                </strong>{' '}
                a receber do ciclo fechado{' '}
                <strong className="font-bold">{closedCycleWithPending.ciclo_label}</strong>.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setSelectedCicloChave(closedCycleWithPending.ciclo_chave)}
              className="min-h-[38px] px-3.5 rounded-xl bg-amber-900 hover:bg-amber-950 dark:bg-amber-500 dark:text-slate-950 text-white text-xs font-bold cursor-pointer whitespace-nowrap shrink-0 self-start sm:self-center"
            >
              Ver Ciclo Fechado
            </button>
          </div>
        )}
      </GemaCard>

      <SupabaseErrorAlert error={error} onDismiss={() => setError(null)} />

      {/* 4 KPI Cards */}
      {loading ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
          {[1, 2, 3, 4].map((i) => (
            <GemaCard key={i} padding="md">
              <SkeletonBlock className="h-24 w-full rounded-2xl" />
            </GemaCard>
          ))}
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
          <StatCard
            gradient
            label="Saldo a Receber (Entregues)"
            value={formatBRL(activeCycle.saldo_a_receber)}
            helper={`Gerado: ${formatBRL(
              activeCycle.valor_comissao_total
            )} · Já pago: ${formatBRL(activeCycle.valor_ja_pago)}`}
            icon={<Wallet className="w-5 h-5" />}
            actionHint={`${formatBRL(activeCycle.valor_por_pedido)}/ped`}
          />

          <StatCard
            label="Previsibilidade do Ciclo"
            value={formatBRL(activeCycle.ganho_projetado_total)}
            helper={
              tierInfo.nextTier
                ? `Faltam ${tierInfo.pedidosFaltantesProximaFaixa} entrega(s) para ${formatBRL(
                    tierInfo.nextTier.valor_por_pedido
                  )}/ped`
                : tierInfo.currentTier
                  ? 'Faixa máxima atingida neste ciclo!'
                  : 'Inclui entregas + pendentes/em rota'
            }
            icon={<TrendingUp className="w-5 h-5" />}
            tone="purple"
          />

          <StatCard
            label="Saldo Já Recebido"
            value={formatBRL(totalRecebidoHistorico)}
            helper={`${payments.length} ${
              payments.length === 1 ? 'pagamento via Pix' : 'pagamentos via Pix'
            } · Ciclo: ${formatBRL(activeCycle.valor_ja_pago)}`}
            icon={<CheckCircle2 className="w-5 h-5" />}
            tone="success"
          />

          <StatCard
            label="Pedidos do Ciclo"
            value={`${activeCycle.pedidos_entregues} entregues`}
            helper={`${
              activeCycle.pedidos_pendentes + activeCycle.pedidos_em_rota
            } pendentes/em rota · ${activeCycle.pedidos_cancelados} cancelados`}
            icon={<Truck className="w-5 h-5" />}
            tone="warning"
            onClick={onOpenOrders}
          />
        </div>
      )}

      {/* Row: Tier Progress + Pix Form */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {/* Tier Progress & Weekly Rules */}
        <GemaCard className="w-full max-w-full min-w-0 flex flex-col justify-between gap-4">
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <Badge tone="purple">Meta Semanal</Badge>
              <span className="text-xs font-semibold text-muted">
                Faixa atual: <strong className="text-ink">{tierInfo.rangeLabel}</strong>
              </span>
            </div>

            <h2 className="font-display text-lg font-bold text-ink">
              {tierInfo.nextTier
                ? `Faltam ${tierInfo.pedidosFaltantesProximaFaixa} ${
                    tierInfo.pedidosFaltantesProximaFaixa === 1 ? 'entrega' : 'entregas'
                  } para subir de faixa!`
                : tierInfo.currentTier
                  ? 'Você atingiu a faixa máxima da semana!'
                  : 'Progresso das suas entregas na semana'}
            </h2>

            <p className="text-xs text-muted leading-relaxed">
              {tierInfo.nextTier ? (
                <>
                  Ao atingir{' '}
                  <strong className="text-ink">
                    {tierInfo.nextTier.qtd_min} pedidos entregues
                  </strong>{' '}
                  neste ciclo semanal, sua comissão sobe para{' '}
                  <strong className="text-emerald-600 dark:text-emerald-400">
                    {formatBRL(tierInfo.nextTier.valor_por_pedido)} por pedido
                  </strong>
                  .
                </>
              ) : (
                'Cada pedido confirmado como Entregue dentro do ciclo Qui → Qua soma automaticamente no seu pagamento de sexta-feira.'
              )}
            </p>
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-xs font-semibold">
              <span className="text-muted">Progresso no ciclo</span>
              <span className="font-mono-num text-primary">
                {tierInfo.nextTier
                  ? `${activeCycle.pedidos_entregues} / ${tierInfo.nextTier.qtd_min}`
                  : `${activeCycle.pedidos_entregues} entregues`}
              </span>
            </div>
            <div className="w-full h-2.5 rounded-full bg-surface-2 overflow-hidden border border-border">
              <div
                className="h-full rounded-full gema-gradient transition-all duration-500"
                style={{ width: `${progressPercent}%` }}
              />
            </div>
          </div>

          {faixas.length > 0 && (
            <div className="pt-2 border-t border-border space-y-2">
              <div className="flex items-center gap-1.5">
                <Award className="w-4 h-4 text-primary" />
                <p className="text-[11px] font-semibold uppercase tracking-wider text-muted">
                  Faixas de Remuneração Semanal
                </p>
              </div>
              <ul className="space-y-1.5">
                {faixas.map((f) => {
                  const isCurrent = tierInfo.currentTier?.id === f.id;
                  return (
                    <li
                      key={f.id}
                      className={`px-3 py-2.5 rounded-xl text-xs flex items-center justify-between gap-2 border ${
                        isCurrent
                          ? 'bg-primary-soft border-primary/40 text-primary font-bold'
                          : 'bg-surface-2/60 border-border text-ink'
                      }`}
                    >
                      <span>{formatTierRangeLabel(f)}</span>
                      <span className="font-mono-num font-bold">
                        {formatBRL(f.valor_por_pedido)}/ped.
                      </span>
                    </li>
                  );
                })}
              </ul>
            </div>
          )}
        </GemaCard>

        {/* Minha Chave Pix para Recebimento */}
        <GemaCard className="w-full max-w-full min-w-0 flex flex-col justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <div className="w-9 h-9 rounded-xl bg-primary-soft text-primary flex items-center justify-center shrink-0">
                <KeyRound className="w-4 h-4" />
              </div>
              <div>
                <h2 className="font-display text-lg font-bold text-ink">
                  Minha Chave Pix para Recebimento
                </h2>
                <p className="text-xs text-muted">
                  Utilizada pelo administrador para o pagamento toda sexta-feira.
                </p>
              </div>
            </div>
          </div>

          <form onSubmit={handleSavePix} className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="space-y-1.5 min-w-0">
                <label className="block text-xs font-semibold text-muted">
                  Tipo da Chave *
                </label>
                <select
                  value={tipoChavePix}
                  onChange={(e) => setTipoChavePix(e.target.value)}
                  className="w-full min-w-0 min-h-[44px] px-3.5 py-2.5 bg-surface-2 border border-border rounded-xl text-sm font-medium text-ink outline-none focus:border-primary"
                >
                  {PIX_TYPES.map((t) => (
                    <option key={t} value={t}>
                      {t}
                    </option>
                  ))}
                </select>
              </div>

              <div className="sm:col-span-2 space-y-1.5 min-w-0">
                <label className="block text-xs font-semibold text-muted">
                  Chave Pix *
                </label>
                <input
                  required
                  type="text"
                  placeholder="Digite sua chave Pix..."
                  value={chavePix}
                  onChange={(e) => setChavePix(e.target.value)}
                  className="w-full min-w-0 min-h-[44px] px-3.5 py-2.5 bg-surface-2 border border-border rounded-xl text-sm font-mono-num text-ink outline-none focus:border-primary"
                />
              </div>
            </div>

            <div className="p-3 rounded-xl bg-surface-2 border border-border text-xs text-muted">
              {currentUser.chave_pix ? (
                <span>
                  Chave cadastrada atualmente:{' '}
                  <strong className="font-mono-num text-ink">
                    {currentUser.tipo_chave_pix
                      ? `${currentUser.tipo_chave_pix}: `
                      : ''}
                    {currentUser.chave_pix}
                  </strong>
                </span>
              ) : (
                <span className="text-amber-700 dark:text-amber-300 font-medium">
                  Nenhuma chave Pix cadastrada ainda. Preencha acima e salve para receber
                  na sexta-feira.
                </span>
              )}
            </div>

            <Button
              type="submit"
              variant="gradient"
              loading={savingPix}
              leftIcon={<Save className="w-4 h-4" />}
              className="w-full min-h-[44px]"
            >
              {savingPix ? 'Salvando Chave Pix...' : 'Salvar Chave Pix'}
            </Button>
          </form>
        </GemaCard>
      </div>

      {/* Histórico de Pagamentos & Comprovantes */}
      <GemaCard padding="none" className="w-full max-w-full overflow-hidden">
        <div className="px-5 py-4 border-b border-border flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <FileText className="w-4 h-4 text-primary shrink-0" />
            <div>
              <h2 className="font-display text-base sm:text-lg font-bold text-ink">
                Histórico de Pagamentos &amp; Comprovantes
              </h2>
              <p className="text-xs text-muted">
                Todos os repasses via Pix registrados e comprovantes anexados.
              </p>
            </div>
          </div>
          <Badge tone="success">
            {payments.length}{' '}
            {payments.length === 1 ? 'pagamento' : 'pagamentos'}
          </Badge>
        </div>

        {loading ? (
          <div className="p-4 space-y-2">
            {[1, 2].map((i) => (
              <SkeletonBlock key={i} className="h-16 w-full rounded-xl" />
            ))}
          </div>
        ) : payments.length === 0 ? (
          <div className="p-6">
            <EmptyState
              icon={<Wallet className="w-6 h-6" />}
              title="Nenhum pagamento registrado ainda"
              description="Assim que seus ciclos forem pagos via Pix na sexta-feira, o valor e o comprovante aparecerão aqui."
            />
          </div>
        ) : (
          <ul className="divide-y divide-border">
            {payments.map((p) => {
              const dateIso = (p.pago_em || p.created_at || '').slice(0, 10);
              return (
                <li
                  key={p.id}
                  className="px-5 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-surface-2/40 transition-colors"
                >
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-display text-sm font-bold text-ink">
                        {p.ciclo_label || p.ciclo_chave || 'Pagamento de Comissão'}
                      </span>
                      {p.qtd_pedidos_pagos !== null &&
                        p.qtd_pedidos_pagos !== undefined && (
                          <Badge tone="purple">
                            {p.qtd_pedidos_pagos}{' '}
                            {p.qtd_pedidos_pagos === 1 ? 'pedido' : 'pedidos'}
                          </Badge>
                        )}
                    </div>
                    <p className="text-xs text-muted tabular-nums">
                      Pago em {dateIso ? formatShortDate(dateIso) : '—'}
                      {p.observacao ? ` · ${p.observacao}` : ''}
                    </p>
                  </div>

                  <div className="flex items-center justify-between sm:justify-end gap-3 shrink-0">
                    <strong className="font-mono-num text-base font-extrabold text-emerald-600 dark:text-emerald-400">
                      {formatBRL(p.valor_pago)}
                    </strong>

                    {p.comprovante_url && (
                      <a
                        href={p.comprovante_url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="min-h-[40px] px-3.5 rounded-xl border border-primary/35 bg-primary-soft text-primary text-xs font-bold inline-flex items-center gap-1.5 hover:bg-primary/15 transition-colors whitespace-nowrap"
                      >
                        <ExternalLink className="w-3.5 h-3.5" />
                        Ver Comprovante
                      </a>
                    )}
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
