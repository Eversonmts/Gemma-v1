import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Award,
  Calendar,
  CheckCircle2,
  Edit2,
  Plus,
  RefreshCw,
  Trash2,
  Users,
  Wallet,
} from 'lucide-react';
import toast from 'react-hot-toast';
import {
  currentMonthISO,
  excluirComissaoFaixa,
  fetchComissaoFaixas,
  fetchFinanceiroComissoesVendedores,
  formatMonthLabel,
  formatTierRangeLabel,
  resolveSellerTier,
  salvarComissaoFaixa,
} from '../lib/commissionApi';
import { formatBRL } from '../lib/format';
import { ComissaoFaixa, FinanceiroComissaoVendedor } from '../types/gema';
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

export const FinanceCommissionsTab: React.FC<FinanceCommissionsTabProps> = ({
  refreshTrigger,
  onCommissionChanged,
}) => {
  const [mesRef, setMesRef] = useState<string>(currentMonthISO());
  const [sellers, setSellers] = useState<FinanceiroComissaoVendedor[]>([]);
  const [faixas, setFaixas] = useState<ComissaoFaixa[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<SupabaseErrorState | null>(null);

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

  const loadCommissions = useCallback(async () => {
    setLoading(true);
    setError(null);
    const [sellersRes, faixasRes] = await Promise.all([
      fetchFinanceiroComissoesVendedores(mesRef),
      fetchComissaoFaixas(),
    ]);

    if (!sellersRes.ok && sellersRes.error) {
      setError(sellersRes.error);
      setLoading(false);
      return;
    }
    if (!faixasRes.ok && faixasRes.error) {
      setError(faixasRes.error);
      setLoading(false);
      return;
    }

    setSellers(sellersRes.data || []);
    setFaixas(faixasRes.data || []);
    setLoading(false);
  }, [mesRef]);

  useEffect(() => {
    loadCommissions();
  }, [loadCommissions, refreshTrigger]);

  const totals = useMemo(() => {
    return sellers.reduce(
      (acc, row) => {
        if (row.ativo) acc.ativos += 1;
        acc.pendentes += row.pedidos_pendentes;
        acc.emRota += row.pedidos_em_rota;
        acc.entregues += row.pedidos_entregues;
        acc.cancelados += row.pedidos_cancelados;
        acc.totalComissao += row.valor_comissao_total;
        return acc;
      },
      {
        ativos: 0,
        pendentes: 0,
        emRota: 0,
        entregues: 0,
        cancelados: 0,
        totalComissao: 0,
      }
    );
  }, [sellers]);

  const openCreateTier = () => {
    const lastTier = faixas[faixas.length - 1];
    const suggestedMin = lastTier
      ? (lastTier.qtd_max !== null ? lastTier.qtd_max + 1 : lastTier.qtd_min + 10)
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

    toast.success(editingFaixa ? 'Faixa de comissão atualizada!' : 'Faixa de comissão criada!');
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

  return (
    <div className="w-full max-w-full space-y-6">
      {/* Month Filter + Actions */}
      <GemaCard padding="sm" className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-10 h-10 rounded-xl bg-primary-soft text-primary flex items-center justify-center shrink-0">
            <Calendar className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <p className="text-xs font-semibold text-muted">Competência de Comissões</p>
            <p className="font-display text-base font-bold text-ink truncate">
              {formatMonthLabel(mesRef)}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <input
            type="month"
            value={mesRef}
            onChange={(e) => setMesRef(e.target.value || currentMonthISO())}
            aria-label="Mês de referência das comissões"
            className="min-h-[42px] px-3.5 py-2 bg-surface-2 border border-border rounded-xl text-sm font-medium text-ink outline-none focus:border-primary"
          />
          {mesRef !== currentMonthISO() && (
            <Button
              size="sm"
              variant="secondary"
              onClick={() => setMesRef(currentMonthISO())}
            >
              Mês Atual
            </Button>
          )}
          <Button
            size="sm"
            variant="outline"
            onClick={loadCommissions}
            leftIcon={<RefreshCw className="w-3.5 h-3.5" />}
          >
            Atualizar
          </Button>
        </div>
      </GemaCard>

      <SupabaseErrorAlert error={error} onDismiss={() => setError(null)} />

      {/* Summary KPIs */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <StatCard
          gradient
          label="Total de Comissões a Pagar"
          value={loading ? '—' : formatBRL(totals.totalComissao)}
          helper={`Baseado em ${totals.entregues} ${
            totals.entregues === 1 ? 'pedido entregue' : 'pedidos entregues'
          } no mês`}
          icon={<Wallet className="w-5 h-5" />}
          actionHint={formatMonthLabel(mesRef)}
        />

        <StatCard
          label="Pedidos Finalizados (Equipe)"
          value={loading ? '—' : String(totals.entregues)}
          helper={`${totals.pendentes} pendentes · ${totals.emRota} em rota`}
          icon={<CheckCircle2 className="w-5 h-5" />}
          tone="success"
        />

        <StatCard
          label="Vendedores Ativos"
          value={loading ? '—' : String(totals.ativos)}
          helper={`${sellers.length} ${
            sellers.length === 1 ? 'vendedor listado' : 'vendedores listados'
          } · ${totals.cancelados} cancelados`}
          icon={<Users className="w-5 h-5" />}
          tone="purple"
        />
      </div>

      {/* Sellers Metrics Table (Desktop) & Cards (Mobile) */}
      <GemaCard padding="none" className="w-full max-w-full overflow-hidden">
        <div className="px-5 py-4 border-b border-border flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <h2 className="font-display text-base sm:text-lg font-bold text-ink">
              Produção e Comissão por Vendedor
            </h2>
            <p className="text-xs text-muted mt-0.5">
              Contagem por status e faixa atingida automaticamente pelos pedidos entregues em{' '}
              <strong className="text-ink">{formatMonthLabel(mesRef)}</strong>.
            </p>
          </div>
          <Badge tone="purple">{sellers.length} vendedores</Badge>
        </div>

        {loading ? (
          <div className="p-4 space-y-2.5">
            {[1, 2, 3].map((i) => (
              <SkeletonBlock key={i} className="h-16 w-full rounded-2xl" />
            ))}
          </div>
        ) : sellers.length === 0 ? (
          <div className="p-6">
            <EmptyState
              icon={<Users className="w-6 h-6" />}
              title="Nenhum vendedor encontrado para este mês"
              description="Cadastre vendedores em Equipe e Auditoria ou selecione outra competência."
            />
          </div>
        ) : (
          <>
            {/* Desktop Table */}
            <div className="hidden lg:block overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-border bg-surface-2/60 text-[11px] font-semibold uppercase tracking-wider text-muted">
                    <th className="py-3 px-4">Vendedor</th>
                    <th className="py-3 px-3 text-center">Pendentes</th>
                    <th className="py-3 px-3 text-center">Em Rota</th>
                    <th className="py-3 px-3 text-center">Entregues</th>
                    <th className="py-3 px-3 text-center">Cancelados</th>
                    <th className="py-3 px-4">Faixa Atingida &amp; Valor/Pedido</th>
                    <th className="py-3 px-4 text-right">Comissão a Pagar</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border text-sm">
                  {sellers.map((s) => {
                    const tierInfo = resolveSellerTier(s.pedidos_entregues, faixas, s);
                    const hasCommission = s.valor_comissao_total > 0;
                    return (
                      <tr
                        key={s.vendedor_id}
                        className="hover:bg-surface-2/40 transition-colors"
                      >
                        <td className="py-3.5 px-4">
                          <div className="flex items-center gap-2 min-w-0">
                            <span className="font-bold text-ink truncate">
                              {s.vendedor_nome}
                            </span>
                            <Badge tone={s.ativo ? 'success' : 'neutral'}>
                              {s.ativo ? 'Ativo' : 'Inativo'}
                            </Badge>
                          </div>
                        </td>
                        <td className="py-3.5 px-3 text-center font-mono-num font-semibold text-amber-700 dark:text-amber-300">
                          {s.pedidos_pendentes}
                        </td>
                        <td className="py-3.5 px-3 text-center font-mono-num font-semibold text-sky-700 dark:text-sky-300">
                          {s.pedidos_em_rota}
                        </td>
                        <td className="py-3.5 px-3 text-center">
                          <span className="inline-flex items-center justify-center min-w-[32px] px-2.5 py-0.5 rounded-full bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 font-mono-num font-bold text-xs border border-emerald-200 dark:border-emerald-800/60">
                            {s.pedidos_entregues}
                          </span>
                        </td>
                        <td className="py-3.5 px-3 text-center font-mono-num text-muted">
                          {s.pedidos_cancelados}
                        </td>
                        <td className="py-3.5 px-4">
                          <div className="flex flex-wrap items-center gap-1.5 text-xs">
                            <Badge tone={tierInfo.currentTier ? 'purple' : 'neutral'}>
                              {tierInfo.rangeLabel}
                            </Badge>
                            <span className="font-mono-num font-semibold text-ink">
                              · {formatBRL(s.valor_por_pedido)}/pedido
                            </span>
                          </div>
                        </td>
                        <td className="py-3.5 px-4 text-right">
                          <span
                            className={`font-mono-num text-base font-extrabold ${
                              hasCommission
                                ? 'text-emerald-600 dark:text-emerald-400'
                                : 'text-muted'
                            }`}
                          >
                            {formatBRL(s.valor_comissao_total)}
                          </span>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Mobile-First Cards */}
            <div className="lg:hidden divide-y divide-border">
              {sellers.map((s) => {
                const tierInfo = resolveSellerTier(s.pedidos_entregues, faixas, s);
                const hasCommission = s.valor_comissao_total > 0;
                return (
                  <div key={s.vendedor_id} className="p-4 space-y-3">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0 space-y-1">
                        <div className="flex items-center gap-2 flex-wrap">
                          <h3 className="font-bold text-base text-ink truncate">
                            {s.vendedor_nome}
                          </h3>
                          <Badge tone={s.ativo ? 'success' : 'neutral'}>
                            {s.ativo ? 'Ativo' : 'Inativo'}
                          </Badge>
                        </div>
                        <p className="text-xs text-muted">
                          {tierInfo.rangeLabel} ·{' '}
                          <strong className="font-mono-num text-ink">
                            {formatBRL(s.valor_por_pedido)}/pedido
                          </strong>
                        </p>
                      </div>

                      <div className="text-right shrink-0">
                        <span className="block text-[10px] font-semibold uppercase tracking-wider text-muted">
                          Comissão
                        </span>
                        <span
                          className={`font-mono-num text-lg font-extrabold ${
                            hasCommission
                              ? 'text-emerald-600 dark:text-emerald-400'
                              : 'text-muted'
                          }`}
                        >
                          {formatBRL(s.valor_comissao_total)}
                        </span>
                      </div>
                    </div>

                    <div className="grid grid-cols-4 gap-2 text-center">
                      <div className="p-2 rounded-xl bg-surface-2 border border-border">
                        <span className="block text-[10px] text-muted">Pendentes</span>
                        <strong className="font-mono-num text-xs text-amber-700 dark:text-amber-300">
                          {s.pedidos_pendentes}
                        </strong>
                      </div>
                      <div className="p-2 rounded-xl bg-surface-2 border border-border">
                        <span className="block text-[10px] text-muted">Em Rota</span>
                        <strong className="font-mono-num text-xs text-sky-700 dark:text-sky-300">
                          {s.pedidos_em_rota}
                        </strong>
                      </div>
                      <div className="p-2 rounded-xl bg-emerald-50/70 dark:bg-emerald-950/35 border border-emerald-200 dark:border-emerald-800/50">
                        <span className="block text-[10px] text-emerald-800 dark:text-emerald-300">
                          Entregues
                        </span>
                        <strong className="font-mono-num text-xs text-emerald-700 dark:text-emerald-300">
                          {s.pedidos_entregues}
                        </strong>
                      </div>
                      <div className="p-2 rounded-xl bg-surface-2 border border-border">
                        <span className="block text-[10px] text-muted">Cancel.</span>
                        <strong className="font-mono-num text-xs text-muted">
                          {s.pedidos_cancelados}
                        </strong>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </>
        )}
      </GemaCard>

      {/* Editable Tiers Table */}
      <GemaCard padding="none" className="w-full max-w-full overflow-hidden">
        <div className="px-5 py-4 border-b border-border flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <Award className="w-4 h-4 text-primary shrink-0" />
              <h2 className="font-display text-base sm:text-lg font-bold text-ink">
                Tabela de Remuneração por Faixa de Pedidos Entregues
              </h2>
            </div>
            <p className="text-xs text-muted mt-0.5">
              Defina quantos pedidos entregues no mês ativam cada valor por pedido. Alterações recalculam todas as comissões automaticamente.
            </p>
          </div>

          <Button
            variant="gradient"
            size="sm"
            onClick={openCreateTier}
            leftIcon={<Plus className="w-4 h-4" />}
            className="self-start sm:self-auto shrink-0"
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
                      className="min-h-[38px] px-3 rounded-xl border border-border bg-surface text-xs font-semibold text-ink hover:bg-surface-2 inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <Edit2 className="w-3.5 h-3.5 text-primary" />
                      Editar
                    </button>
                    <button
                      type="button"
                      onClick={() => setDeletingFaixa(faixa)}
                      aria-label={`Excluir faixa ${formatTierRangeLabel(faixa)}`}
                      className="min-h-[38px] px-2.5 rounded-xl border border-rose-200 dark:border-rose-800/60 bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300 hover:bg-rose-100 dark:hover:bg-rose-900/50 inline-flex items-center justify-center cursor-pointer"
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

      {/* Modal: Add / Edit Tier */}
      <ModalShell
        open={isTierModalOpen}
        onClose={() => !savingTier && setIsTierModalOpen(false)}
        title={editingFaixa ? 'Editar Faixa de Comissão' : 'Nova Faixa de Comissão'}
        subtitle="Remuneração progressiva por quantidade de pedidos entregues no mês"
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
              className="flex-1"
            >
              Cancelar
            </Button>
            <Button
              type="submit"
              variant="gradient"
              loading={savingTier}
              className="flex-[2]"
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
            Tem certeza que deseja excluir esta faixa de remuneração? As comissões dos vendedores serão recalculadas automaticamente com base nas faixas restantes.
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
              className="flex-1"
            >
              Cancelar
            </Button>
            <Button
              variant="danger"
              loading={deleting}
              onClick={handleConfirmDeleteTier}
              className="flex-1"
            >
              Sim, Excluir
            </Button>
          </div>
        </div>
      </ModalShell>
    </div>
  );
};
