import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  CalendarPlus,
  CheckCircle2,
  Loader2,
  Lock,
  Receipt,
  RefreshCw,
  Search,
  Unlock,
} from 'lucide-react';
import toast from 'react-hot-toast';
import {
  addDaysToIsoDate,
  fetchSaasAssinaturas,
  fetchSaasPlanos,
  getSubscriptionStatusMeta,
  registerManualSaasPayment,
  SaasAssinatura,
  SaasAssinaturaStatus,
  SaasPlano,
  upsertSaasAssinaturaManual,
} from '../../lib/saasBillingApi';
import { formatDateDDMMYYYY } from '../../lib/saasAdminApi';
import { formatBRL } from '../../lib/format';
import type { EmpresaAtiva } from '../../types/gema';
import { Button } from '../ui/Button';
import { ModalShell } from '../ui/Modal';

interface SaasSubscriptionsPanelProps {
  empresas: EmpresaAtiva[];
  onChanged?: () => void;
}

type ActionKind =
  | null
  | 'alterar_plano'
  | 'estender_teste'
  | 'ativar'
  | 'registrar_pagamento';

export const SaasSubscriptionsPanel: React.FC<SaasSubscriptionsPanelProps> = ({
  empresas,
  onChanged,
}) => {
  const [assinaturas, setAssinaturas] = useState<SaasAssinatura[]>([]);
  const [planos, setPlanos] = useState<SaasPlano[]>([]);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [search, setSearch] = useState('');

  const [actionKind, setActionKind] = useState<ActionKind>(null);
  const [targetEmpresa, setTargetEmpresa] = useState<EmpresaAtiva | null>(null);
  const [selectedPlanoId, setSelectedPlanoId] = useState<string>('');
  const [extraDays, setExtraDays] = useState('7');
  const [manualValue, setManualValue] = useState('0');
  const [manualMethod, setManualMethod] = useState('pix_manual');
  const [manualNote, setManualNote] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const loadData = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    const [assRes, planRes] = await Promise.all([
      fetchSaasAssinaturas(),
      fetchSaasPlanos(),
    ]);
    setLoading(false);
    if (assRes.tableMissing || planRes.tableMissing) {
      setErrorMsg(
        'As tabelas public.saas_planos / public.saas_assinaturas ainda não existem no Supabase. Aplique o SQL da especificação entregue.'
      );
    } else if (assRes.error) {
      setErrorMsg(assRes.error.message || 'Erro ao carregar assinaturas.');
    }
    setAssinaturas(assRes.data);
    setPlanos(planRes.data);
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const assByEmpresa = useMemo(() => {
    const map = new Map<string, SaasAssinatura>();
    for (const a of assinaturas) map.set(a.empresa_id, a);
    return map;
  }, [assinaturas]);

  const planById = useMemo(() => {
    const map = new Map<string, SaasPlano>();
    for (const p of planos) map.set(p.id, p);
    return map;
  }, [planos]);

  const filteredEmpresas = useMemo(() => {
    const q = search.trim().toLowerCase();
    return empresas.filter((e) => {
      if (!q) return true;
      return (
        String(e.nome || '').toLowerCase().includes(q) ||
        String(e.slug || '').toLowerCase().includes(q) ||
        String((e as any).email_contato || '').toLowerCase().includes(q)
      );
    });
  }, [empresas, search]);

  const openAction = (kind: ActionKind, emp: EmpresaAtiva) => {
    const ass = assByEmpresa.get(emp.id);
    const plano = ass?.plano_id ? planById.get(ass.plano_id) : planos[0];
    setTargetEmpresa(emp);
    setActionKind(kind);
    setSelectedPlanoId(ass?.plano_id || plano?.id || '');
    setExtraDays(kind === 'estender_teste' ? '7' : '30');
    setManualValue(plano ? String(plano.valor) : '0');
    setManualMethod('pix_manual');
    setManualNote('');
  };

  const handleToggleBlock = async (emp: EmpresaAtiva) => {
    const ass = assByEmpresa.get(emp.id);
    const isBlocked = ass?.status === 'bloqueada' || emp.status_operacional === 'bloqueada';
    const nextStatus: SaasAssinaturaStatus = isBlocked ? 'ativa' : 'bloqueada';
    const res = await upsertSaasAssinaturaManual({
      empresaId: emp.id,
      planoId: ass?.plano_id ?? null,
      status: nextStatus,
      observacaoAdmin: isBlocked
        ? 'Desbloqueada manualmente pelo Super Admin.'
        : 'Bloqueada manualmente pelo Super Admin.',
    });
    if (res.error) {
      toast.error(res.error.message || 'Erro ao atualizar bloqueio.');
      return;
    }
    toast.success(isBlocked ? 'Loja desbloqueada!' : 'Loja bloqueada.');
    void loadData();
    onChanged?.();
  };

  const handleConfirmAction = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!targetEmpresa || !actionKind) return;
    const ass = assByEmpresa.get(targetEmpresa.id) || null;
    const chosenPlano = selectedPlanoId ? planById.get(selectedPlanoId) || null : null;
    setSubmitting(true);

    if (actionKind === 'alterar_plano') {
      const res = await upsertSaasAssinaturaManual({
        empresaId: targetEmpresa.id,
        planoId: selectedPlanoId || null,
        status: ass?.status || 'trial',
        observacaoAdmin: manualNote || `Plano alterado para ${chosenPlano?.nome || 'nenhum'}.`,
      });
      setSubmitting(false);
      if (res.error) {
        toast.error(res.error.message || 'Erro ao alterar plano.');
        return;
      }
      toast.success('Plano da loja atualizado!');
    } else if (actionKind === 'estender_teste') {
      const days = Math.max(1, Math.round(Number(extraDays) || 7));
      const newTrialEnd = addDaysToIsoDate(
        ass?.trial_fim || targetEmpresa.data_fim_avaliacao || targetEmpresa.proximo_vencimento,
        days
      );
      const res = await upsertSaasAssinaturaManual({
        empresaId: targetEmpresa.id,
        planoId: ass?.plano_id ?? (selectedPlanoId || null),
        status: 'trial',
        trialFim: newTrialEnd,
        dataVencimento: newTrialEnd,
        observacaoAdmin: manualNote || `Teste estendido em +${days} dias.`,
      });
      setSubmitting(false);
      if (res.error) {
        toast.error(res.error.message || 'Erro ao estender teste.');
        return;
      }
      toast.success(`Teste estendido até ${formatDateDDMMYYYY(newTrialEnd)}!`);
    } else if (actionKind === 'ativar') {
      const days = Math.max(1, Math.round(Number(extraDays) || 30));
      const nextDue = addDaysToIsoDate(ass?.data_vencimento, days);
      const todayIso = new Date().toISOString().slice(0, 10);
      const res = await upsertSaasAssinaturaManual({
        empresaId: targetEmpresa.id,
        planoId: selectedPlanoId || ass?.plano_id || null,
        status: 'ativa',
        dataInicio: ass?.data_inicio || todayIso,
        dataVencimento: nextDue,
        observacaoAdmin: manualNote || `Ativada manualmente por ${days} dias.`,
      });
      setSubmitting(false);
      if (res.error) {
        toast.error(res.error.message || 'Erro ao ativar assinatura.');
        return;
      }
      toast.success(`Assinatura ativada até ${formatDateDDMMYYYY(nextDue)}!`);
    } else if (actionKind === 'registrar_pagamento') {
      const val = Number(String(manualValue).replace(',', '.'));
      if (!Number.isFinite(val) || val < 0) {
        setSubmitting(false);
        toast.error('Informe um valor válido.');
        return;
      }
      const res = await registerManualSaasPayment({
        empresaId: targetEmpresa.id,
        plano: chosenPlano,
        assinaturaAtual: ass,
        valor: val,
        formaPagamento: manualMethod,
        observacao: manualNote || undefined,
      });
      setSubmitting(false);
      if (res.error) {
        toast.error(res.error.message || 'Erro ao registrar pagamento manual.');
        return;
      }
      toast.success(
        `Pagamento registrado e assinatura renovada até ${formatDateDDMMYYYY(res.nextDueDate)}!`
      );
    }

    setActionKind(null);
    setTargetEmpresa(null);
    void loadData();
    onChanged?.();
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="font-display text-sm sm:text-base font-bold text-ink">
            Assinaturas & Empresas
          </h2>
          <p className="text-[11px] text-muted">
            Controle planos, testes, ativações, bloqueios e pagamentos manuais por loja.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadData()}
          className="h-8 w-8 rounded-lg border border-border bg-surface text-muted hover:text-ink inline-flex items-center justify-center cursor-pointer"
          title="Atualizar assinaturas"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
        </button>
      </div>

      {errorMsg && (
        <div className="p-3 rounded-xl border border-amber-300 dark:border-amber-800/60 bg-amber-50 dark:bg-amber-950/40 text-xs text-amber-900 dark:text-amber-200">
          {errorMsg}
        </div>
      )}

      <div className="relative">
        <Search className="w-3.5 h-3.5 text-muted absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
        <input
          type="text"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Buscar empresa por nome ou slug..."
          className="w-full h-9 pl-8 pr-3 rounded-xl bg-surface border border-border text-sm text-ink outline-none focus:border-primary"
        />
      </div>

      {loading ? (
        <div className="flex items-center justify-center py-10 text-muted text-xs gap-2">
          <Loader2 className="w-4 h-4 animate-spin" />
          Carregando assinaturas...
        </div>
      ) : (
        <div className="overflow-x-auto rounded-2xl border border-border bg-surface">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-border bg-surface-2 text-[11px] uppercase tracking-wider text-muted">
                <th className="py-2.5 px-3 font-semibold">Loja / Slug</th>
                <th className="py-2.5 px-3 font-semibold">Plano</th>
                <th className="py-2.5 px-3 font-semibold">Status</th>
                <th className="py-2.5 px-3 font-semibold">Início / Vencimento</th>
                <th className="py-2.5 px-3 font-semibold text-right">Ações</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {filteredEmpresas.length === 0 ? (
                <tr>
                  <td colSpan={5} className="py-8 text-center text-muted">
                    Nenhuma empresa encontrada.
                  </td>
                </tr>
              ) : (
                filteredEmpresas.map((emp) => {
                  const ass = assByEmpresa.get(emp.id);
                  const plano = ass?.plano_id ? planById.get(ass.plano_id) : null;
                  const statusValue = ass?.status || emp.status_assinatura || 'trial';
                  const badge = getSubscriptionStatusMeta(statusValue);
                  const isBlocked =
                    ass?.status === 'bloqueada' || emp.status_operacional === 'bloqueada';
                  const dueDate =
                    ass?.data_vencimento ||
                    ass?.trial_fim ||
                    emp.data_fim_avaliacao ||
                    emp.proximo_vencimento;
                  const startDate = ass?.data_inicio || emp.created_at?.slice(0, 10);

                  return (
                    <tr key={emp.id} className="hover:bg-surface-2/50">
                      <td className="py-3 px-3 min-w-[180px]">
                        <p className="font-bold text-ink">{emp.nome}</p>
                        <p className="text-[11px] font-mono text-muted">
                          {emp.slug}.lojaky.com.br
                        </p>
                      </td>
                      <td className="py-3 px-3">
                        {plano ? (
                          <div>
                            <p className="font-semibold text-ink">{plano.nome}</p>
                            <p className="text-[11px] font-mono text-muted">
                              {formatBRL(plano.valor)} / {plano.periodicidade}
                            </p>
                          </div>
                        ) : (
                          <span className="text-muted">Sem plano vinculado</span>
                        )}
                      </td>
                      <td className="py-3 px-3">
                        <span
                          className={`inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-bold border ${badge.badgeClass}`}
                        >
                          {badge.label}
                        </span>
                      </td>
                      <td className="py-3 px-3 text-[11px] text-muted">
                        <div>Início: {startDate ? formatDateDDMMYYYY(startDate) : '—'}</div>
                        <div className="font-semibold text-ink">
                          Venc.: {dueDate ? formatDateDDMMYYYY(dueDate) : '—'}
                        </div>
                      </td>
                      <td className="py-3 px-3">
                        <div className="flex flex-wrap justify-end gap-1.5">
                          <button
                            type="button"
                            onClick={() => openAction('alterar_plano', emp)}
                            className="h-7 px-2 rounded-lg border border-border bg-surface hover:bg-surface-2 text-[11px] font-semibold text-ink cursor-pointer"
                          >
                            Plano
                          </button>
                          <button
                            type="button"
                            onClick={() => openAction('estender_teste', emp)}
                            className="h-7 px-2 rounded-lg border border-blue-200 dark:border-blue-800/60 bg-blue-50/70 dark:bg-blue-950/30 text-[11px] font-semibold text-blue-700 dark:text-blue-300 inline-flex items-center gap-1 cursor-pointer"
                          >
                            <CalendarPlus className="w-3 h-3" /> Teste
                          </button>
                          <button
                            type="button"
                            onClick={() => openAction('ativar', emp)}
                            className="h-7 px-2 rounded-lg border border-emerald-200 dark:border-emerald-800/60 bg-emerald-50/70 dark:bg-emerald-950/30 text-[11px] font-semibold text-emerald-700 dark:text-emerald-300 inline-flex items-center gap-1 cursor-pointer"
                          >
                            <CheckCircle2 className="w-3 h-3" /> Ativar
                          </button>
                          <button
                            type="button"
                            onClick={() => openAction('registrar_pagamento', emp)}
                            className="h-7 px-2 rounded-lg border border-primary/30 bg-primary/10 text-[11px] font-semibold text-primary inline-flex items-center gap-1 cursor-pointer"
                          >
                            <Receipt className="w-3 h-3" /> Pgto
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleToggleBlock(emp)}
                            className={`h-7 px-2 rounded-lg border text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer ${
                              isBlocked
                                ? 'border-emerald-300 text-emerald-700 bg-emerald-50'
                                : 'border-rose-300 text-rose-700 bg-rose-50'
                            }`}
                          >
                            {isBlocked ? (
                              <>
                                <Unlock className="w-3 h-3" /> Desbloquear
                              </>
                            ) : (
                              <>
                                <Lock className="w-3 h-3" /> Bloquear
                              </>
                            )}
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      )}

      <ModalShell
        open={Boolean(actionKind && targetEmpresa)}
        onClose={() => {
          setActionKind(null);
          setTargetEmpresa(null);
        }}
        title={
          actionKind === 'alterar_plano'
            ? 'Alterar plano'
            : actionKind === 'estender_teste'
              ? 'Estender período de teste'
              : actionKind === 'ativar'
                ? 'Ativar assinatura manualmente'
                : 'Registrar pagamento manual'
        }
        subtitle={targetEmpresa ? `${targetEmpresa.nome} (${targetEmpresa.slug})` : undefined}
        maxWidthClass="max-w-md"
      >
        <form onSubmit={(e) => void handleConfirmAction(e)} className="space-y-3">
          {(actionKind === 'alterar_plano' ||
            actionKind === 'ativar' ||
            actionKind === 'registrar_pagamento') && (
            <div className="space-y-1">
              <label className="text-xs font-semibold text-muted">Plano</label>
              <select
                value={selectedPlanoId}
                onChange={(e) => {
                  const id = e.target.value;
                  setSelectedPlanoId(id);
                  const found = planById.get(id);
                  if (found && actionKind === 'registrar_pagamento') {
                    setManualValue(String(found.valor));
                  }
                }}
                className="w-full h-10 px-2.5 rounded-xl bg-surface-2 border border-border text-sm text-ink outline-none focus:border-primary"
              >
                <option value="">Sem plano específico</option>
                {planos.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.nome} — {formatBRL(p.valor)} ({p.periodicidade})
                  </option>
                ))}
              </select>
            </div>
          )}

          {(actionKind === 'estender_teste' || actionKind === 'ativar') && (
            <div className="space-y-1">
              <label className="text-xs font-semibold text-muted">
                {actionKind === 'estender_teste'
                  ? 'Adicionar dias de teste'
                  : 'Dias de vigência a partir de hoje/vencimento atual'}
              </label>
              <input
                type="number"
                min="1"
                required
                value={extraDays}
                onChange={(e) => setExtraDays(e.target.value)}
                className="w-full h-10 px-3 rounded-xl bg-surface-2 border border-border text-sm font-mono text-ink outline-none focus:border-primary"
              />
            </div>
          )}

          {actionKind === 'registrar_pagamento' && (
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <label className="text-xs font-semibold text-muted">Valor recebido (R$)</label>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  required
                  value={manualValue}
                  onChange={(e) => setManualValue(e.target.value)}
                  className="w-full h-10 px-3 rounded-xl bg-surface-2 border border-border text-sm font-mono text-ink outline-none focus:border-primary"
                />
              </div>
              <div className="space-y-1">
                <label className="text-xs font-semibold text-muted">Forma</label>
                <select
                  value={manualMethod}
                  onChange={(e) => setManualMethod(e.target.value)}
                  className="w-full h-10 px-2.5 rounded-xl bg-surface-2 border border-border text-sm text-ink outline-none focus:border-primary"
                >
                  <option value="pix_manual">Pix Manual</option>
                  <option value="transferencia">Transferência</option>
                  <option value="dinheiro">Dinheiro</option>
                  <option value="cartao">Cartão</option>
                </select>
              </div>
            </div>
          )}

          <div className="space-y-1">
            <label className="text-xs font-semibold text-muted">Observação (opcional)</label>
            <input
              type="text"
              value={manualNote}
              onChange={(e) => setManualNote(e.target.value)}
              placeholder="Ex.: Comprovante recebido via WhatsApp"
              className="w-full h-10 px-3 rounded-xl bg-surface-2 border border-border text-sm text-ink outline-none focus:border-primary"
            />
          </div>

          <div className="flex justify-end gap-2 pt-2 border-t border-border">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => {
                setActionKind(null);
                setTargetEmpresa(null);
              }}
            >
              Cancelar
            </Button>
            <Button type="submit" variant="gradient" size="sm" loading={submitting}>
              Confirmar
            </Button>
          </div>
        </form>
      </ModalShell>
    </div>
  );
};
