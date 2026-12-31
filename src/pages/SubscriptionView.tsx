import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Check,
  CheckCircle2,
  Copy,
  CreditCard,
  ExternalLink,
  Layers,
  Loader2,
  MessageCircle,
  QrCode,
  Receipt,
  RefreshCw,
  Star,
  Upload,
} from 'lucide-react';
import toast from 'react-hot-toast';
import {
  buildPixCopiaECola,
  computeDaysLeft,
  createSaasCheckoutSession,
  DEFAULT_GATEWAY_CONFIG,
  fetchEmpresaAssinatura,
  fetchSaasFaturasCompleta,
  fetchSaasGatewayConfig,
  fetchSaasPlanos,
  getInvoiceStatusMeta,
  getSubscriptionStatusMeta,
  SAAS_PERIODICIDADE_SHORT,
  SaasAssinatura,
  SaasFaturaCompleta,
  SaasGatewayConfig,
  SaasPlano,
} from '../lib/saasBillingApi';
import { formatDateDDMMYYYY } from '../lib/saasAdminApi';
import { cleanPhoneDigits, formatBRL } from '../lib/format';
import { useEmpresaAtiva } from '../contexts/EmpresaContext';
import { Button } from '../components/ui/Button';
import { ModalShell } from '../components/ui/Modal';

interface SubscriptionViewProps {
  refreshTrigger?: number;
}

export const SubscriptionView: React.FC<SubscriptionViewProps> = ({
  refreshTrigger = 0,
}) => {
  const { empresaId, empresa } = useEmpresaAtiva();

  const [loading, setLoading] = useState(true);
  const [schemaNotice, setSchemaNotice] = useState<string | null>(null);
  const [planos, setPlanos] = useState<SaasPlano[]>([]);
  const [gatewayConfig, setGatewayConfig] = useState<SaasGatewayConfig>({
    ...DEFAULT_GATEWAY_CONFIG,
  });
  const [assinatura, setAssinatura] = useState<SaasAssinatura | null>(null);
  const [faturas, setFaturas] = useState<SaasFaturaCompleta[]>([]);

  // Checkout Modal
  const [selectedPlano, setSelectedPlano] = useState<SaasPlano | null>(null);
  const [proofUrl, setProofUrl] = useState('');
  const [proofDataUrl, setProofDataUrl] = useState<string | null>(null);
  const [proofFileName, setProofFileName] = useState('');
  const [submittingMethod, setSubmittingMethod] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  // Query param feedback after returning from gateway
  const [returnBanner, setReturnBanner] = useState<{
    kind: 'sucesso' | 'pendente' | 'falha';
    text: string;
  } | null>(null);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search || '');
    const st = String(params.get('status') || '').toLowerCase();
    if (st === 'sucesso' || st === 'approved') {
      setReturnBanner({
        kind: 'sucesso',
        text: 'Pagamento enviado! Assim que o gateway confirmar, sua assinatura será ativada automaticamente.',
      });
    } else if (st === 'pendente' || st === 'pending') {
      setReturnBanner({
        kind: 'pendente',
        text: 'Pagamento pendente de confirmação. Acompanhe o status no histórico de faturas abaixo.',
      });
    } else if (st === 'falha' || st === 'cancelado') {
      setReturnBanner({
        kind: 'falha',
        text: 'O pagamento não foi concluído. Você pode tentar novamente escolhendo um plano abaixo.',
      });
    }
  }, []);

  const loadData = useCallback(async () => {
    if (!empresaId) return;
    setLoading(true);
    setSchemaNotice(null);
    const [planRes, gwRes, assRes, fatRes] = await Promise.all([
      fetchSaasPlanos({ onlyActive: true }),
      fetchSaasGatewayConfig(),
      fetchEmpresaAssinatura(empresaId),
      fetchSaasFaturasCompleta(empresaId),
    ]);
    setLoading(false);

    if (planRes.tableMissing || gwRes.tableMissing || assRes.tableMissing) {
      setSchemaNotice(
        'As tabelas de assinatura (saas_planos, saas_gateway_config, saas_assinaturas) ainda não foram criadas no Supabase. Finalize o SQL para habilitar a contratação online.'
      );
    }
    setPlanos(planRes.data);
    setGatewayConfig(gwRes.data);
    setAssinatura(assRes.data);
    setFaturas(fatRes.data);
  }, [empresaId]);

  useEffect(() => {
    void loadData();
  }, [loadData, refreshTrigger]);

  const currentPlan = useMemo(() => {
    if (!assinatura?.plano_id) return null;
    return planos.find((p) => p.id === assinatura.plano_id) || null;
  }, [assinatura, planos]);

  const effectiveStatus =
    assinatura?.status || empresa?.status_assinatura || 'trial';
  const statusMeta = getSubscriptionStatusMeta(effectiveStatus);
  const dueDate =
    assinatura?.data_vencimento ||
    assinatura?.trial_fim ||
    empresa?.data_fim_avaliacao ||
    empresa?.proximo_vencimento ||
    null;
  const daysLeft = computeDaysLeft(dueDate);

  const hasPixManual = gatewayConfig.pix_manual_ativo && Boolean(gatewayConfig.pix_chave);
  const hasMercadoPago = gatewayConfig.mp_ativo;
  const hasAutoGateway =
    gatewayConfig.gateway_auto_ativo &&
    gatewayConfig.gateway_auto_provedor !== 'nenhum';
  const hasWhatsapp =
    gatewayConfig.whatsapp_suporte_ativo &&
    cleanPhoneDigits(gatewayConfig.whatsapp_suporte_numero).length >= 10;

  const pixCopiaCola = useMemo(() => {
    if (!selectedPlano || !gatewayConfig.pix_chave) return '';
    return buildPixCopiaECola({
      chave: gatewayConfig.pix_chave,
      titular: gatewayConfig.pix_titular || 'LOJAKY',
      valor: selectedPlano.valor,
      txid: `LK${String(empresaId || '').replace(/-/g, '').slice(0, 10).toUpperCase()}`,
    });
  }, [selectedPlano, gatewayConfig.pix_chave, gatewayConfig.pix_titular, empresaId]);

  const copyText = async (id: string, value: string, label: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedKey(id);
      toast.success(`${label} copiado!`);
      setTimeout(() => setCopiedKey((c) => (c === id ? null : c)), 2000);
    } catch {
      toast.error('Não foi possível copiar automaticamente.');
    }
  };

  const handleProofFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 1_500_000) {
      toast.error('Envie uma imagem de até 1,5 MB.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setProofDataUrl(reader.result);
        setProofFileName(file.name);
      }
    };
    reader.readAsDataURL(file);
  };

  const handleCheckout = async (
    metodo: 'pix_manual' | 'mercadopago' | 'asaas' | 'infinitepay' | 'stripe'
  ) => {
    if (!empresaId || !selectedPlano) return;
    if (metodo === 'pix_manual') {
      const effectiveProof = proofDataUrl || proofUrl.trim();
      if (gatewayConfig.pix_exigir_comprovante && !effectiveProof) {
        toast.error('Anexe a imagem do comprovante ou informe o link antes de enviar.');
        return;
      }
    }

    setSubmittingMethod(metodo);
    const res = await createSaasCheckoutSession({
      empresaId,
      planoId: selectedPlano.id,
      metodo,
      comprovanteUrl: metodo === 'pix_manual' ? proofDataUrl || proofUrl.trim() || null : null,
    });
    setSubmittingMethod(null);

    if (!res.ok) {
      toast.error(res.error || 'Não foi possível iniciar o pagamento.');
      return;
    }

    if (metodo === 'pix_manual') {
      toast.success(
        'Comprovante enviado! Sua fatura está aguardando aprovação da plataforma.'
      );
      setSelectedPlano(null);
      setProofUrl('');
      setProofDataUrl(null);
      setProofFileName('');
      void loadData();
      return;
    }

    if (res.checkoutUrl) {
      toast.success('Redirecionando para o ambiente seguro de pagamento...');
      window.location.assign(res.checkoutUrl);
      return;
    }

    toast.success('Fatura gerada! Confira no histórico abaixo.');
    setSelectedPlano(null);
    void loadData();
  };

  const buildWhatsappHref = (plano?: SaasPlano | null) => {
    const digits = cleanPhoneDigits(gatewayConfig.whatsapp_suporte_numero);
    const normalized = digits.startsWith('55') ? digits : `55${digits}`;
    const baseMsg =
      gatewayConfig.whatsapp_suporte_mensagem ||
      'Olá! Gostaria de ativar o plano da minha loja.';
    const extra = plano
      ? `\nLoja: ${empresa?.nome || ''}\nPlano: ${plano.nome} (${formatBRL(plano.valor)} ${SAAS_PERIODICIDADE_SHORT[plano.periodicidade]})`
      : `\nLoja: ${empresa?.nome || ''}`;
    return `https://wa.me/${normalized}?text=${encodeURIComponent(baseMsg + extra)}`;
  };

  const fmtLimit = (val: number | null, suffix: string) =>
    !val || val <= 0 ? 'Ilimitado' : `Até ${val} ${suffix}`;

  return (
    <div className="w-full max-w-6xl mx-auto p-3 sm:p-5 space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="font-display text-lg sm:text-xl font-extrabold text-ink">
            Minha Assinatura & Plano
          </h1>
          <p className="text-xs text-muted">
            Gerencie o plano, escolha um ciclo e acompanhe suas faturas da loja{' '}
            <strong className="text-ink">{empresa?.nome || ''}</strong>.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadData()}
          className="h-9 px-3 rounded-xl border border-border bg-surface text-xs font-semibold text-ink inline-flex items-center gap-1.5 hover:bg-surface-2 cursor-pointer"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          Atualizar
        </button>
      </div>

      {returnBanner && (
        <div
          className={`p-3.5 rounded-2xl border text-xs font-semibold ${
            returnBanner.kind === 'sucesso'
              ? 'border-emerald-300 bg-emerald-50 text-emerald-900'
              : returnBanner.kind === 'pendente'
                ? 'border-amber-300 bg-amber-50 text-amber-900'
                : 'border-rose-300 bg-rose-50 text-rose-900'
          }`}
        >
          {returnBanner.text}
        </div>
      )}

      {schemaNotice && (
        <div className="p-3.5 rounded-2xl border border-amber-300 dark:border-amber-800/60 bg-amber-50 dark:bg-amber-950/40 text-xs text-amber-900 dark:text-amber-200">
          {schemaNotice}
        </div>
      )}

      {/* 1. Card do Plano Atual */}
      <div className="rounded-2xl border border-border bg-surface p-5 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="space-y-1.5">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[11px] font-bold uppercase tracking-wider text-muted">
              Plano atual
            </span>
            <span
              className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-bold border ${statusMeta.badgeClass}`}
            >
              {statusMeta.label}
            </span>
          </div>
          <h2 className="font-display text-xl font-extrabold text-ink">
            {currentPlan ? currentPlan.nome : 'Período de Avaliação / Sem plano'}
          </h2>
          <p className="text-xs text-muted">
            {dueDate ? (
              <>
                Vencimento: <strong className="text-ink">{formatDateDDMMYYYY(dueDate)}</strong>
                {daysLeft !== null && (
                  <>
                    {' '}
                    ·{' '}
                    <strong
                      className={daysLeft <= 3 ? 'text-rose-600' : 'text-ink'}
                    >
                      {daysLeft > 0
                        ? `${daysLeft} ${daysLeft === 1 ? 'dia restante' : 'dias restantes'}`
                        : daysLeft === 0
                          ? 'Vence hoje'
                          : `Vencido há ${Math.abs(daysLeft)} ${Math.abs(daysLeft) === 1 ? 'dia' : 'dias'}`}
                    </strong>
                  </>
                )}
              </>
            ) : (
              'Escolha um dos planos abaixo para ativar todos os recursos.'
            )}
          </p>
        </div>

        {hasWhatsapp && (
          <a
            href={buildWhatsappHref(currentPlan)}
            target="_blank"
            rel="noopener noreferrer"
            className="h-10 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold inline-flex items-center justify-center gap-2 shrink-0 transition-colors"
          >
            <MessageCircle className="w-4 h-4" />
            Falar com suporte
          </a>
        )}
      </div>

      {/* 2. Comparativo de Planos Ativos */}
      <section className="space-y-3">
        <div className="flex items-center gap-2">
          <Layers className="w-4 h-4 text-primary" />
          <h2 className="font-display text-base font-bold text-ink">
            Escolha seu plano
          </h2>
        </div>

        {loading ? (
          <div className="flex items-center justify-center py-10 text-muted text-xs gap-2">
            <Loader2 className="w-4 h-4 animate-spin" />
            Carregando planos disponíveis...
          </div>
        ) : planos.length === 0 ? (
          <div className="rounded-2xl border border-border bg-surface p-6 text-center text-xs text-muted space-y-2">
            <p className="font-semibold text-ink">
              Nenhum plano ativo publicado no momento.
            </p>
            <p>
              Assim que o administrador da plataforma publicar os planos, eles aparecerão aqui.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {planos.map((plano) => {
              const isCurrent = assinatura?.plano_id === plano.id && effectiveStatus === 'ativa';
              return (
                <div
                  key={plano.id}
                  className={`rounded-2xl border p-5 bg-surface flex flex-col gap-4 ${
                    plano.destaque
                      ? 'border-primary ring-2 ring-primary/15 shadow-sm'
                      : 'border-border'
                  }`}
                >
                  <div className="space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <h3 className="font-display text-base font-extrabold text-ink">
                        {plano.nome}
                      </h3>
                      {plano.destaque && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-primary text-white">
                          <Star className="w-2.5 h-2.5 fill-current" /> Mais popular
                        </span>
                      )}
                    </div>
                    {plano.descricao && (
                      <p className="text-xs text-muted leading-relaxed">
                        {plano.descricao}
                      </p>
                    )}
                  </div>

                  <div>
                    <div className="flex items-baseline gap-1">
                      <span className="font-mono-num text-2xl font-extrabold text-ink">
                        {formatBRL(plano.valor)}
                      </span>
                      <span className="text-xs font-semibold text-muted">
                        {SAAS_PERIODICIDADE_SHORT[plano.periodicidade]}
                      </span>
                    </div>
                    {plano.trial_dias > 0 && (
                      <p className="text-[11px] font-semibold text-blue-600 dark:text-blue-400 mt-0.5">
                        {plano.trial_dias} dias grátis para testar
                      </p>
                    )}
                  </div>

                  <div className="grid grid-cols-1 gap-1 text-[11px] text-muted bg-surface-2 rounded-xl p-2.5 border border-border/60">
                    <div>
                      Produtos: <strong className="text-ink">{fmtLimit(plano.limite_produtos, 'produtos')}</strong>
                    </div>
                    <div>
                      Equipe: <strong className="text-ink">{fmtLimit(plano.limite_usuarios, 'usuários')}</strong>
                    </div>
                    <div>
                      Pedidos/mês: <strong className="text-ink">{fmtLimit(plano.limite_pedidos_mes, 'pedidos')}</strong>
                    </div>
                  </div>

                  <ul className="space-y-1.5 text-xs text-ink flex-1">
                    {(plano.recursos || []).map((rec) => (
                      <li key={rec} className="flex items-start gap-2">
                        <Check className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                        <span>{rec}</span>
                      </li>
                    ))}
                  </ul>

                  <Button
                    type="button"
                    variant={plano.destaque ? 'gradient' : 'outline'}
                    size="md"
                    onClick={() => {
                      setSelectedPlano(plano);
                      setProofUrl('');
                      setProofDataUrl(null);
                      setProofFileName('');
                    }}
                    className="w-full"
                  >
                    {isCurrent ? 'Renovar este plano' : 'Assinar este plano'}
                  </Button>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* 3. Histórico de Faturas da Loja (isolado por empresa_id) */}
      <section className="space-y-3">
        <div className="flex items-center gap-2">
          <Receipt className="w-4 h-4 text-primary" />
          <h2 className="font-display text-base font-bold text-ink">
            Histórico de faturas
          </h2>
        </div>

        {faturas.length === 0 ? (
          <div className="rounded-2xl border border-border bg-surface p-5 text-center text-xs text-muted">
            Nenhuma fatura registrada para sua loja ainda.
          </div>
        ) : (
          <div className="space-y-2">
            {faturas.map((fatura) => {
              const meta = getInvoiceStatusMeta(fatura.status);
              return (
                <div
                  key={fatura.id}
                  className="rounded-2xl border border-border bg-surface p-3.5 flex flex-wrap items-center justify-between gap-3"
                >
                  <div className="space-y-0.5 min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-xs font-bold text-ink">
                        {fatura.observacao || `Fatura ${fatura.competencia || ''}`}
                      </span>
                      <span
                        className={`inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold border ${meta.badgeClass}`}
                      >
                        {meta.label}
                      </span>
                    </div>
                    <p className="text-[11px] text-muted">
                      Método: {fatura.forma_pagamento || fatura.gateway_provedor || '—'}
                      {fatura.data_vencimento &&
                        ` · Venc.: ${formatDateDDMMYYYY(fatura.data_vencimento)}`}
                      {fatura.data_pagamento &&
                        ` · Pago: ${formatDateDDMMYYYY(fatura.data_pagamento)}`}
                    </p>
                    {fatura.motivo_rejeicao && (
                      <p className="text-[11px] font-semibold text-rose-600">
                        Motivo: {fatura.motivo_rejeicao}
                      </p>
                    )}
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <span className="font-mono-num text-sm font-extrabold text-ink">
                      {formatBRL(fatura.valor)}
                    </span>
                    {fatura.checkout_url &&
                      String(fatura.status).toLowerCase() === 'pendente' && (
                        <a
                          href={fatura.checkout_url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="h-8 px-3 rounded-lg bg-primary text-white text-xs font-bold inline-flex items-center gap-1"
                        >
                          <ExternalLink className="w-3.5 h-3.5" /> Pagar
                        </a>
                      )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Modal Checkout Integrado */}
      <ModalShell
        open={Boolean(selectedPlano)}
        onClose={() => setSelectedPlano(null)}
        title={selectedPlano ? `Assinar ${selectedPlano.nome}` : 'Assinar plano'}
        subtitle={
          selectedPlano
            ? `${formatBRL(selectedPlano.valor)} ${SAAS_PERIODICIDADE_SHORT[selectedPlano.periodicidade]}`
            : undefined
        }
        maxWidthClass="max-w-lg"
      >
        {selectedPlano && (
          <div className="space-y-4">
            {!hasPixManual && !hasMercadoPago && !hasAutoGateway && !hasWhatsapp && (
              <div className="p-4 rounded-xl border border-amber-300 bg-amber-50 text-xs text-amber-900">
                Nenhum método de pagamento foi ativado pela plataforma ainda. Entre em contato com o suporte para concluir sua assinatura.
              </div>
            )}

            {/* Gateways Automáticos */}
            {hasMercadoPago && (
              <div className="rounded-2xl border border-border bg-surface-2/60 p-4 space-y-2.5">
                <div className="flex items-center gap-2">
                  <CreditCard className="w-4 h-4 text-sky-600" />
                  <div>
                    <p className="text-sm font-bold text-ink">
                      Mercado Pago (Pix / Cartão)
                    </p>
                    <p className="text-[11px] text-muted">
                      Confirmação automática e liberação imediata.
                    </p>
                  </div>
                </div>
                <Button
                  type="button"
                  variant="gradient"
                  size="md"
                  loading={submittingMethod === 'mercadopago'}
                  onClick={() => void handleCheckout('mercadopago')}
                  className="w-full"
                >
                  Pagar com Pix / Cartão — {formatBRL(selectedPlano.valor)}
                </Button>
              </div>
            )}

            {hasAutoGateway && (
              <div className="rounded-2xl border border-border bg-surface-2/60 p-4 space-y-2.5">
                <div className="flex items-center gap-2">
                  <CreditCard className="w-4 h-4 text-primary" />
                  <div>
                    <p className="text-sm font-bold text-ink capitalize">
                      {gatewayConfig.gateway_auto_provedor} (Checkout online)
                    </p>
                    <p className="text-[11px] text-muted">
                      Pagamento processado em ambiente seguro.
                    </p>
                  </div>
                </div>
                <Button
                  type="button"
                  variant="gradient"
                  size="md"
                  loading={submittingMethod === gatewayConfig.gateway_auto_provedor}
                  onClick={() =>
                    void handleCheckout(
                      gatewayConfig.gateway_auto_provedor as
                        | 'stripe'
                        | 'asaas'
                        | 'infinitepay'
                    )
                  }
                  className="w-full"
                >
                  Pagar via {gatewayConfig.gateway_auto_provedor} —{' '}
                  {formatBRL(selectedPlano.valor)}
                </Button>
              </div>
            )}

            {/* Pix Manual */}
            {hasPixManual && (
              <div className="rounded-2xl border border-emerald-500/30 bg-emerald-500/5 p-4 space-y-3">
                <div className="flex items-center gap-2">
                  <QrCode className="w-4 h-4 text-emerald-600" />
                  <div>
                    <p className="text-sm font-bold text-ink">Pix Manual</p>
                    <p className="text-[11px] text-muted">
                      Valor exato: <strong className="text-ink">{formatBRL(selectedPlano.valor)}</strong>
                    </p>
                  </div>
                </div>

                <div className="p-3 rounded-xl bg-surface border border-border space-y-2 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-[10px] uppercase font-bold text-muted">
                        Chave Pix ({gatewayConfig.pix_tipo_chave})
                      </p>
                      <p className="font-mono font-bold text-ink break-all">
                        {gatewayConfig.pix_chave}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        void copyText('pix-key', gatewayConfig.pix_chave || '', 'Chave Pix')
                      }
                      className="h-8 px-2.5 rounded-lg border border-border bg-surface-2 text-[11px] font-bold text-ink inline-flex items-center gap-1 shrink-0 cursor-pointer"
                    >
                      {copiedKey === 'pix-key' ? (
                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" />
                      )}
                      Copiar
                    </button>
                  </div>

                  {(gatewayConfig.pix_titular || gatewayConfig.pix_banco) && (
                    <p className="text-[11px] text-muted">
                      {gatewayConfig.pix_titular}
                      {gatewayConfig.pix_banco ? ` · ${gatewayConfig.pix_banco}` : ''}
                    </p>
                  )}

                  {pixCopiaCola && (
                    <div className="pt-2 border-t border-border space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[10px] uppercase font-bold text-muted">
                          Pix Copia e Cola (com valor exato)
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            void copyText('pix-emv', pixCopiaCola, 'Pix Copia e Cola')
                          }
                          className="h-7 px-2 rounded-lg bg-emerald-600 text-white text-[10px] font-bold inline-flex items-center gap-1 cursor-pointer"
                        >
                          <Copy className="w-3 h-3" /> Copiar código
                        </button>
                      </div>
                      <p className="text-[10px] font-mono text-muted break-all line-clamp-2">
                        {pixCopiaCola}
                      </p>
                    </div>
                  )}
                </div>

                {gatewayConfig.pix_instrucoes && (
                  <p className="text-[11px] text-muted leading-relaxed">
                    {gatewayConfig.pix_instrucoes}
                  </p>
                )}

                <div className="space-y-2">
                  <label className="text-xs font-semibold text-ink block">
                    Comprovante {gatewayConfig.pix_exigir_comprovante ? '*' : '(opcional)'}
                  </label>
                  <div className="flex flex-wrap items-center gap-2">
                    <label className="h-9 px-3 rounded-xl border border-border bg-surface hover:bg-surface-2 text-xs font-semibold text-ink inline-flex items-center gap-1.5 cursor-pointer">
                      <Upload className="w-3.5 h-3.5" />
                      <span>{proofFileName || 'Enviar imagem'}</span>
                      <input
                        type="file"
                        accept="image/png,image/jpeg,image/webp"
                        onChange={handleProofFileChange}
                        className="sr-only"
                      />
                    </label>
                    <input
                      type="url"
                      value={proofUrl}
                      onChange={(e) => setProofUrl(e.target.value)}
                      placeholder="Ou cole o link do comprovante (https://...)"
                      className="flex-1 min-w-[180px] h-9 px-3 rounded-xl bg-surface border border-border text-xs text-ink outline-none focus:border-primary"
                    />
                  </div>
                </div>

                <Button
                  type="button"
                  variant="gradient"
                  size="md"
                  loading={submittingMethod === 'pix_manual'}
                  onClick={() => void handleCheckout('pix_manual')}
                  className="w-full"
                >
                  Já fiz o pagamento — Enviar para aprovação
                </Button>
              </div>
            )}

            {/* WhatsApp Secundário */}
            {hasWhatsapp && (
              <a
                href={buildWhatsappHref(selectedPlano)}
                target="_blank"
                rel="noopener noreferrer"
                className="w-full h-10 px-4 rounded-xl border border-emerald-500/40 bg-emerald-50/70 dark:bg-emerald-950/30 text-emerald-800 dark:text-emerald-200 text-xs font-bold inline-flex items-center justify-center gap-2 hover:bg-emerald-100/70 transition-colors"
              >
                <MessageCircle className="w-4 h-4" />
                Falar com suporte para ativar
              </a>
            )}
          </div>
        )}
      </ModalShell>
    </div>
  );
};
