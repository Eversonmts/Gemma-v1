import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  ExternalLink,
  Eye,
  Loader2,
  Receipt,
  RefreshCw,
  XCircle,
} from 'lucide-react';
import toast from 'react-hot-toast';
import {
  approveManualInvoice,
  fetchSaasAssinaturas,
  fetchSaasFaturasCompleta,
  fetchSaasPlanos,
  getInvoiceStatusMeta,
  rejectManualInvoice,
  SaasAssinatura,
  SaasFaturaCompleta,
  SaasPlano,
} from '../../lib/saasBillingApi';
import { formatDateDDMMYYYY } from '../../lib/saasAdminApi';
import { formatBRL } from '../../lib/format';
import type { EmpresaAtiva } from '../../types/gema';
import { Button } from '../ui/Button';
import { ModalShell } from '../ui/Modal';
import { EmptyState } from '../ui/EmptyState';

interface SaasInvoicesPanelProps {
  empresas: EmpresaAtiva[];
  currentUserId?: string | null;
  onChanged?: () => void;
}

export const SaasInvoicesPanel: React.FC<SaasInvoicesPanelProps> = ({
  empresas,
  currentUserId = null,
  onChanged,
}) => {
  const [faturas, setFaturas] = useState<SaasFaturaCompleta[]>([]);
  const [planos, setPlanos] = useState<SaasPlano[]>([]);
  const [assinaturas, setAssinaturas] = useState<SaasAssinatura[]>([]);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<string>('todos');
  const [processingId, setProcessingId] = useState<string | null>(null);

  const [proofModalUrl, setProofModalUrl] = useState<string | null>(null);
  const [rejectTarget, setRejectTarget] = useState<SaasFaturaCompleta | null>(null);
  const [rejectReason, setRejectReason] = useState('');

  const loadData = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    const [fatRes, planRes, assRes] = await Promise.all([
      fetchSaasFaturasCompleta(),
      fetchSaasPlanos(),
      fetchSaasAssinaturas(),
    ]);
    setLoading(false);
    if (fatRes.error) {
      setErrorMsg(fatRes.error.message || 'Erro ao carregar faturas.');
    }
    setFaturas(fatRes.data);
    setPlanos(planRes.data);
    setAssinaturas(assRes.data);
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const empresaMap = useMemo(() => {
    const m = new Map<string, EmpresaAtiva>();
    for (const e of empresas) m.set(e.id, e);
    return m;
  }, [empresas]);

  const planoMap = useMemo(() => {
    const m = new Map<string, SaasPlano>();
    for (const p of planos) m.set(p.id, p);
    return m;
  }, [planos]);

  const assMap = useMemo(() => {
    const m = new Map<string, SaasAssinatura>();
    for (const a of assinaturas) m.set(a.empresa_id, a);
    return m;
  }, [assinaturas]);

  const pendingApprovalsCount = useMemo(
    () =>
      faturas.filter((f) => String(f.status).toLowerCase() === 'aguardando_aprovacao')
        .length,
    [faturas]
  );

  const filtered = useMemo(() => {
    if (statusFilter === 'todos') return faturas;
    return faturas.filter((f) => String(f.status).toLowerCase() === statusFilter);
  }, [faturas, statusFilter]);

  const handleApprove = async (fatura: SaasFaturaCompleta) => {
    setProcessingId(fatura.id);
    const res = await approveManualInvoice({
      fatura,
      plano: fatura.plano_id ? planoMap.get(fatura.plano_id) || null : null,
      assinaturaAtual: assMap.get(fatura.empresa_id) || null,
      aprovadoPorId: currentUserId,
    });
    setProcessingId(null);
    if (res.error) {
      toast.error(res.error.message || 'Erro ao aprovar pagamento.');
      return;
    }
    toast.success(
      `Pagamento aprovado! Assinatura ativa até ${formatDateDDMMYYYY(res.nextDueDate)}.`
    );
    void loadData();
    onChanged?.();
  };

  const handleConfirmReject = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!rejectTarget) return;
    setProcessingId(rejectTarget.id);
    const res = await rejectManualInvoice({
      faturaId: rejectTarget.id,
      motivo: rejectReason,
      aprovadoPorId: currentUserId,
    });
    setProcessingId(null);
    if (res.error) {
      toast.error(res.error.message || 'Erro ao rejeitar fatura.');
      return;
    }
    toast.success('Pagamento rejeitado.');
    setRejectTarget(null);
    setRejectReason('');
    void loadData();
    onChanged?.();
  };

  const isImageProof = (url: string) =>
    /^data:image\//i.test(url) || /\.(png|jpe?g|webp|gif)(\?|$)/i.test(url);

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="font-display text-sm sm:text-base font-bold text-ink">
            Faturas & Aprovações
          </h2>
          <p className="text-[11px] text-muted">
            Aprove pagamentos Pix manuais com comprovante ou acompanhe cobranças dos
            gateways (saas_faturas).
          </p>
        </div>
        <div className="flex items-center gap-2">
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="h-8 px-2.5 rounded-lg border border-border bg-surface text-xs text-ink"
          >
            <option value="todos">Todas ({faturas.length})</option>
            <option value="aguardando_aprovacao">
              Aguardando aprovação ({pendingApprovalsCount})
            </option>
            <option value="pendente">Pendentes</option>
            <option value="paga">Pagas</option>
            <option value="rejeitada">Rejeitadas</option>
            <option value="cancelada">Canceladas</option>
          </select>
          <button
            type="button"
            onClick={() => void loadData()}
            className="h-8 w-8 rounded-lg border border-border bg-surface text-muted hover:text-ink inline-flex items-center justify-center cursor-pointer"
            title="Atualizar faturas"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {errorMsg && (
        <div className="p-3 rounded-xl border border-rose-300 bg-rose-50/70 text-xs text-rose-800">
          {errorMsg}
        </div>
      )}

      {loading ? (
        <div className="flex items-center justify-center py-10 text-muted text-xs gap-2">
          <Loader2 className="w-4 h-4 animate-spin" />
          Carregando faturas...
        </div>
      ) : filtered.length === 0 ? (
        <EmptyState
          icon={<Receipt className="w-6 h-6 text-primary" />}
          title="Nenhuma fatura encontrada"
          description="Quando um lojista escolher um plano e gerar uma cobrança, ela aparecerá aqui."
        />
      ) : (
        <div className="space-y-2.5">
          {filtered.map((fatura) => {
            const emp = empresaMap.get(fatura.empresa_id);
            const plano = fatura.plano_id ? planoMap.get(fatura.plano_id) : null;
            const meta = getInvoiceStatusMeta(fatura.status);
            const canReview =
              String(fatura.status).toLowerCase() === 'aguardando_aprovacao' ||
              String(fatura.status).toLowerCase() === 'pendente';

            return (
              <div
                key={fatura.id}
                className="rounded-2xl border border-border bg-surface p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
              >
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-bold text-sm text-ink">
                      {emp?.nome || fatura.empresa_id.slice(0, 8)}
                    </span>
                    <span
                      className={`inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold border ${meta.badgeClass}`}
                    >
                      {meta.label}
                    </span>
                    <span className="text-[11px] font-mono text-muted">
                      {fatura.forma_pagamento || fatura.gateway_provedor || '—'}
                    </span>
                  </div>
                  <p className="text-xs text-muted">
                    {plano ? `Plano ${plano.nome} (${plano.periodicidade})` : fatura.observacao || 'Assinatura'}
                    {fatura.data_vencimento &&
                      ` · Venc.: ${formatDateDDMMYYYY(fatura.data_vencimento)}`}
                    {fatura.data_pagamento &&
                      ` · Pago em: ${formatDateDDMMYYYY(fatura.data_pagamento)}`}
                  </p>
                  {fatura.motivo_rejeicao && (
                    <p className="text-[11px] text-rose-600 font-semibold">
                      Motivo da rejeição: {fatura.motivo_rejeicao}
                    </p>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <span className="font-mono-num text-base font-extrabold text-ink mr-1">
                    {formatBRL(fatura.valor)}
                  </span>

                  {fatura.comprovante_url && (
                    <button
                      type="button"
                      onClick={() => setProofModalUrl(fatura.comprovante_url || null)}
                      className="h-8 px-2.5 rounded-lg border border-border bg-surface-2 hover:bg-surface text-[11px] font-semibold text-ink inline-flex items-center gap-1 cursor-pointer"
                    >
                      <Eye className="w-3.5 h-3.5" /> Comprovante
                    </button>
                  )}

                  {fatura.checkout_url && (
                    <a
                      href={fatura.checkout_url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="h-8 px-2.5 rounded-lg border border-border bg-surface-2 hover:bg-surface text-[11px] font-semibold text-ink inline-flex items-center gap-1"
                    >
                      <ExternalLink className="w-3.5 h-3.5" /> Link
                    </a>
                  )}

                  {canReview && (
                    <>
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={processingId === fatura.id}
                        onClick={() => {
                          setRejectTarget(fatura);
                          setRejectReason('');
                        }}
                        leftIcon={<XCircle className="w-3.5 h-3.5 text-rose-600" />}
                        className="h-8 text-[11px]"
                      >
                        Rejeitar
                      </Button>
                      <Button
                        variant="gradient"
                        size="sm"
                        loading={processingId === fatura.id}
                        onClick={() => void handleApprove(fatura)}
                        leftIcon={<CheckCircle2 className="w-3.5 h-3.5" />}
                        className="h-8 text-[11px]"
                      >
                        Aprovar pagamento
                      </Button>
                    </>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Modal Comprovante */}
      <ModalShell
        open={Boolean(proofModalUrl)}
        onClose={() => setProofModalUrl(null)}
        title="Comprovante enviado"
        maxWidthClass="max-w-lg"
      >
        {proofModalUrl && (
          <div className="space-y-3">
            {isImageProof(proofModalUrl) ? (
              <img
                src={proofModalUrl}
                alt="Comprovante de pagamento"
                className="w-full max-h-[65vh] object-contain rounded-xl border border-border bg-surface-2"
              />
            ) : (
              <div className="p-4 rounded-xl bg-surface-2 border border-border text-xs break-all">
                <a
                  href={proofModalUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-primary font-semibold hover:underline inline-flex items-center gap-1.5"
                >
                  <ExternalLink className="w-4 h-4 shrink-0" />
                  {proofModalUrl}
                </a>
              </div>
            )}
          </div>
        )}
      </ModalShell>

      {/* Modal Rejeitar Pagamento */}
      <ModalShell
        open={Boolean(rejectTarget)}
        onClose={() => setRejectTarget(null)}
        title="Rejeitar pagamento"
        subtitle={rejectTarget ? `Fatura #${rejectTarget.id.slice(0, 8)}` : undefined}
        maxWidthClass="max-w-md"
      >
        <form onSubmit={(e) => void handleConfirmReject(e)} className="space-y-3">
          <div className="space-y-1">
            <label className="text-xs font-semibold text-muted">
              Motivo da rejeição *
            </label>
            <textarea
              required
              rows={3}
              value={rejectReason}
              onChange={(e) => setRejectReason(e.target.value)}
              placeholder="Ex.: Comprovante ilegível ou valor divergente."
              className="w-full p-3 rounded-xl bg-surface-2 border border-border text-sm text-ink outline-none focus:border-primary"
            />
          </div>
          <div className="flex justify-end gap-2 pt-2 border-t border-border">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setRejectTarget(null)}
            >
              Cancelar
            </Button>
            <Button
              type="submit"
              variant="danger"
              size="sm"
              loading={Boolean(rejectTarget && processingId === rejectTarget.id)}
            >
              Confirmar rejeição
            </Button>
          </div>
        </form>
      </ModalShell>
    </div>
  );
};
