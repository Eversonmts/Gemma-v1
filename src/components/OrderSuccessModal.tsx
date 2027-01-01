import React, { useEffect, useRef, useState } from 'react';
import toast from 'react-hot-toast';
import {
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  Link2,
  MessageCircle,
  MessageSquare,
  Save,
} from 'lucide-react';
import {
  buildSmsUrl,
  buildWhatsAppUrl,
  formatBRL,
  formatScheduleLabel,
  formatShortDate,
} from '../lib/format';
import {
  DEFAULT_WA_TEMPLATES,
  fetchWhatsappTemplates,
  saveWhatsappTemplates,
} from '../lib/publicChatApi';
import {
  deriveOrderShortCode,
  ensureOrderTrackingToken,
} from '../lib/orderTrackingLink';
import { CreatedOrderSummary } from '../types/gema';
import { ModalShell } from './ui/Modal';
import { Button } from './ui/Button';
import { SupabaseErrorAlert, SupabaseErrorState } from './SupabaseErrorAlert';

interface OrderSuccessModalProps {
  summary: CreatedOrderSummary | null;
  onClose: () => void;
}

const ORDER_STATUS_DISPLAY: Record<string, string> = {
  analise: 'Em Análise',
  pendente: 'Pendente',
  em_rota: 'Em Rota',
  proxima: 'Próxima Entrega',
  remarcar: 'Remarcar',
  entregue: 'Entregue',
  cancelado: 'Cancelado',
};

function renderSummaryConfirmationTemplate(
  template: string,
  summary: CreatedOrderSummary,
  extras?: { trackingUrl?: string | null; codigoCurto?: string | null }
): string {
  const obsClean = (summary.observacoes || '').trim();
  const dateLabel = summary.dataEntrega
    ? formatShortDate(summary.dataEntrega)
    : '';
  const observacoes =
    obsClean && dateLabel
      ? `${dateLabel} · ${obsClean}`
      : obsClean || formatScheduleLabel(summary.dataEntrega);

  const shortCode =
    String(extras?.codigoCurto || summary.codigoCurto || '')
      .trim()
      .replace(/^#+/, '')
      .toUpperCase() ||
    deriveOrderShortCode({ id: summary.orderId, codigo_curto: summary.codigoCurto });
  const pedidoCodigo = shortCode ? `#${shortCode}` : '';
  const statusLabel =
    ORDER_STATUS_DISPLAY[String(summary.status || 'pendente').toLowerCase()] ||
    'Pendente';
  const totalFormatted = formatBRL(summary.valorTotal);
  const nome = summary.clienteNome || 'Cliente';
  const linkAcompanhamento = String(extras?.trackingUrl || '').trim();

  const vars: Record<string, string> = {
    '{{link_acompanhamento}}': linkAcompanhamento,
    '{{pedido_codigo}}': pedidoCodigo,
    '{{status_pedido}}': statusLabel,
    '{{cliente_nome}}': nome,
    '{{valor_total}}': totalFormatted,
    '{nome}': nome,
    '{itens}': summary.itensLista || 'Itens do pedido',
    '{total}': totalFormatted,
    '{taxa}': formatBRL(summary.taxaEntrega ?? 0),
    '{endereco}': summary.enderecoCompleto || 'A combinar',
    '{pagamento}': summary.formaPagamentoLabel || 'Combinar na entrega',
    '{observacoes}': observacoes,
  };

  return Object.entries(vars)
    .reduce((acc, [token, val]) => {
      if (token === '{{link_acompanhamento}}' && !val) return acc;
      return acc.split(token).join(val);
    }, template || DEFAULT_WA_TEMPLATES.msg_whatsapp_confirmacao)
    .trim();
}

export const OrderSuccessModal: React.FC<OrderSuccessModalProps> = ({
  summary,
  onClose,
}) => {
  const [phoneInput, setPhoneInput] = useState('');
  const [messageText, setMessageText] = useState('');
  const [savingDefault, setSavingDefault] = useState(false);
  const [savedDefaultOk, setSavedDefaultOk] = useState(false);
  const [trackingUrl, setTrackingUrl] = useState<string | null>(null);
  const [trackingCode, setTrackingCode] = useState('');
  const [trackingLoading, setTrackingLoading] = useState(false);
  const [trackingError, setTrackingError] = useState<SupabaseErrorState | null>(null);
  const [copiedLink, setCopiedLink] = useState(false);
  const activeTemplateRef = useRef(DEFAULT_WA_TEMPLATES.msg_whatsapp_confirmacao);
  const userEditedRef = useRef(false);

  useEffect(() => {
    if (!summary) return;
    let active = true;
    userEditedRef.current = false;
    setSavedDefaultOk(false);
    setCopiedLink(false);
    setTrackingError(null);
    setPhoneInput(summary.telefone || '');

    const initialCode = deriveOrderShortCode({
      id: summary.orderId,
      codigo_curto: summary.codigoCurto || null,
    });
    setTrackingCode(initialCode);
    setTrackingUrl(null);
    activeTemplateRef.current = DEFAULT_WA_TEMPLATES.msg_whatsapp_confirmacao;
    setMessageText(
      renderSummaryConfirmationTemplate(
        activeTemplateRef.current,
        summary,
        { codigoCurto: initialCode, trackingUrl: null }
      )
    );

    setTrackingLoading(true);
    let resolvedUrl: string | null = null;
    let resolvedCode = initialCode;

    void Promise.all([
      fetchWhatsappTemplates(summary.empresaId),
      ensureOrderTrackingToken({
        id: summary.orderId,
        empresa_id: summary.empresaId || null,
        codigo_curto: summary.codigoCurto || null,
        tracking_token: summary.trackingToken || null,
      }),
    ])
      .then(([tplRes, trackRes]) => {
        if (!active) return;
        const tpl =
          tplRes.data?.msg_whatsapp_confirmacao ||
          DEFAULT_WA_TEMPLATES.msg_whatsapp_confirmacao;
        activeTemplateRef.current = tpl;

        if (trackRes.ok && trackRes.trackingUrl) {
          resolvedUrl = trackRes.trackingUrl;
          resolvedCode = trackRes.codigoCurto || initialCode;
          setTrackingUrl(resolvedUrl);
          setTrackingCode(resolvedCode);
        } else if (trackRes.error) {
          setTrackingError(trackRes.error);
        }

        if (!userEditedRef.current) {
          setMessageText(
            renderSummaryConfirmationTemplate(tpl, summary, {
              codigoCurto: resolvedCode,
              trackingUrl: resolvedUrl,
            })
          );
        }
      })
      .finally(() => {
        if (active) setTrackingLoading(false);
      });

    return () => {
      active = false;
    };
  }, [summary]);

  if (!summary) return null;

  const resolvedMessage = renderSummaryConfirmationTemplate(messageText, summary, {
    codigoCurto: trackingCode,
    trackingUrl,
  });
  const hasUnresolvedTrackingPlaceholder =
    resolvedMessage.includes('{{link_acompanhamento}}');
  const waUrl = hasUnresolvedTrackingPlaceholder
    ? null
    : buildWhatsAppUrl(phoneInput, resolvedMessage);
  const smsUrl = hasUnresolvedTrackingPlaceholder
    ? null
    : buildSmsUrl(phoneInput, resolvedMessage);

  const handleCopyLink = async () => {
    if (!trackingUrl) return;
    try {
      await navigator.clipboard.writeText(trackingUrl);
      setCopiedLink(true);
      toast.success('Link de acompanhamento copiado!');
      setTimeout(() => setCopiedLink(false), 2000);
    } catch {
      toast.error('Não foi possível copiar o link.');
    }
  };

  const handleSaveAsDefault = async () => {
    if (!messageText.trim() || savingDefault) return;
    setSavingDefault(true);
    const res = await saveWhatsappTemplates(
      {
        msg_whatsapp_confirmacao: messageText.trim(),
      },
      summary.empresaId
    );
    setSavingDefault(false);
    if (!res.ok) {
      setTrackingError(
        res.error || {
          code: 'WA_TEMPLATE_SAVE_ERROR',
          message: 'Não foi possível salvar como novo padrão.',
          details: null,
          hint: null,
        }
      );
      return;
    }
    setSavedDefaultOk(true);
    toast.success('Modelo "Confirmação" atualizado como padrão!');
    setTimeout(() => setSavedDefaultOk(false), 2500);
  };

  return (
    <ModalShell
      open={Boolean(summary)}
      onClose={onClose}
      maxWidth="md"
      headerTone="gradient"
      zIndexClass="z-[60]"
      icon={<CheckCircle2 className="w-5 h-5" />}
      title="Pedido Confirmado!"
      subtitle={`#${trackingCode || deriveOrderShortCode({ id: summary.orderId })} · Pronto para acompanhamento e envio`}
    >
      <div className="p-4 sm:p-5 space-y-3.5">
        <div className="p-3.5 rounded-2xl bg-surface-2 border border-border space-y-2 text-xs">
          <div className="flex items-center justify-between gap-2">
            <span className="text-muted">Cliente</span>
            <strong className="text-ink font-bold text-right">
              {summary.clienteNome}
            </strong>
          </div>
          <div className="flex items-start justify-between gap-2">
            <span className="text-muted shrink-0">Itens</span>
            <span className="text-ink font-medium text-right">{summary.itensLista}</span>
          </div>
          {summary.enderecoCompleto && (
            <div className="flex items-start justify-between gap-2">
              <span className="text-muted shrink-0">Endereço</span>
              <span className="text-ink text-right">{summary.enderecoCompleto}</span>
            </div>
          )}
          <div className="flex items-center justify-between gap-2 pt-2 border-t border-border">
            <span className="text-muted">
              Previsão: {formatScheduleLabel(summary.dataEntrega)} ({summary.formaPagamentoLabel})
            </span>
            <strong className="font-mono-num text-base text-primary font-extrabold">
              {formatBRL(summary.valorTotal)}
            </strong>
          </div>
        </div>

        {/* Link individual já pronto desde a criação */}
        <div className="rounded-xl bg-surface-2 border border-border p-3 space-y-2 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 min-w-0">
              <Link2 className="w-3.5 h-3.5 text-primary shrink-0" />
              <span className="font-bold text-ink">
                Link individual de acompanhamento
              </span>
            </div>
            {trackingUrl && (
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => void handleCopyLink()}
                  className="h-7 px-2.5 rounded-lg bg-surface border border-border hover:border-primary/40 text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer"
                >
                  {copiedLink ? (
                    <>
                      <Check className="w-3 h-3 text-emerald-600" />
                      <span className="text-emerald-600">Copiado</span>
                    </>
                  ) : (
                    <>
                      <Copy className="w-3 h-3 text-primary" />
                      <span>Copiar</span>
                    </>
                  )}
                </button>
                <a
                  href={trackingUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="h-7 px-2.5 rounded-lg bg-surface border border-border hover:border-primary/40 text-[11px] font-bold inline-flex items-center gap-1"
                >
                  <ExternalLink className="w-3 h-3 text-primary" />
                  <span>Abrir</span>
                </a>
              </div>
            )}
          </div>
          {trackingLoading ? (
            <p className="text-[11px] text-muted">
              Gerando link individual do pedido...
            </p>
          ) : trackingUrl ? (
            <p className="text-[10.5px] font-mono text-muted break-all bg-surface border border-border rounded-lg px-2.5 py-1.5">
              {trackingUrl}
            </p>
          ) : (
            <p className="text-[11px] font-semibold text-amber-700 dark:text-amber-300">
              Não foi possível gerar o link individual automaticamente.
            </p>
          )}
        </div>

        <SupabaseErrorAlert
          error={trackingError}
          onDismiss={() => setTrackingError(null)}
        />

        {!summary.telefone && (
          <div className="space-y-1">
            <label className="block text-[11px] font-bold uppercase text-muted">
              Telefone para enviar WhatsApp / SMS (opcional)
            </label>
            <input
              type="tel"
              inputMode="tel"
              placeholder="(41) 99999-9999"
              value={phoneInput}
              onChange={(e) => setPhoneInput(e.target.value)}
              className="w-full h-9 px-3 bg-surface-2 border border-border rounded-xl text-base sm:text-sm text-ink outline-none focus:border-primary"
            />
          </div>
        )}

        {/* Editable Message Preview (WhatsApp / SMS) */}
        <div className="space-y-1">
          <div className="flex items-center justify-between gap-2">
            <label className="text-[11px] font-bold text-muted uppercase">
              Mensagem de Confirmação (WhatsApp / SMS)
            </label>
            <span className="text-[10px] text-muted">Editável antes de enviar</span>
          </div>
          <textarea
            rows={5}
            value={messageText}
            onChange={(e) => {
              userEditedRef.current = true;
              setMessageText(e.target.value);
              if (savedDefaultOk) setSavedDefaultOk(false);
            }}
            className="w-full px-3 py-2 rounded-xl bg-surface-2 border border-border text-base sm:text-sm text-ink leading-relaxed outline-none focus:border-primary resize-y"
          />
        </div>

        {hasUnresolvedTrackingPlaceholder && !trackingLoading && (
          <div className="p-2.5 rounded-xl bg-amber-500/12 border border-amber-500/35 text-xs text-amber-900 dark:text-amber-200">
            <strong>Atenção:</strong> o link individual não pôde ser resolvido, por isso o envio está bloqueado para evitar enviar <code>{'{{link_acompanhamento}}'}</code> em branco.
          </div>
        )}

        <div className="flex flex-col gap-2 pt-0.5">
          {hasUnresolvedTrackingPlaceholder ? (
            <button
              type="button"
              disabled
              className="w-full min-h-[44px] px-4 rounded-xl bg-surface-2 text-muted border border-border text-xs font-semibold inline-flex items-center justify-center gap-2 cursor-not-allowed"
            >
              {trackingLoading
                ? 'Gerando link individual...'
                : 'Link individual obrigatório para enviar'}
            </button>
          ) : waUrl || smsUrl ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {waUrl && (
                <a
                  href={waUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="min-h-[44px] px-4 rounded-xl bg-emerald-600 text-white text-xs sm:text-sm font-bold inline-flex items-center justify-center gap-2 hover:bg-emerald-700 transition-colors shadow-sm"
                >
                  <MessageCircle className="w-4 h-4 shrink-0" />
                  <span>Enviar no WhatsApp</span>
                </a>
              )}
              {smsUrl && (
                <a
                  href={smsUrl}
                  className="min-h-[44px] px-4 rounded-xl bg-blue-600 text-white text-xs sm:text-sm font-bold inline-flex items-center justify-center gap-2 hover:bg-blue-700 transition-colors shadow-sm"
                >
                  <MessageSquare className="w-4 h-4 shrink-0" />
                  <span>Enviar por SMS</span>
                </a>
              )}
            </div>
          ) : (
            <button
              type="button"
              disabled
              className="w-full min-h-[44px] px-4 rounded-xl bg-surface-2 text-muted border border-border text-xs font-semibold inline-flex items-center justify-center gap-2 cursor-not-allowed"
            >
              <MessageCircle className="w-4 h-4" />
              Informe o telefone para enviar WhatsApp ou SMS
            </button>
          )}

          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              disabled={savingDefault || !messageText.trim()}
              onClick={() => void handleSaveAsDefault()}
              className="h-8 px-2.5 rounded-lg text-[11px] font-semibold text-muted hover:text-primary hover:bg-primary-soft/60 inline-flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50"
            >
              {savedDefaultOk ? (
                <>
                  <Check className="w-3.5 h-3.5 text-emerald-600" />
                  <span className="text-emerald-600 font-bold">Salvo como padrão!</span>
                </>
              ) : (
                <>
                  <Save className="w-3.5 h-3.5" />
                  <span>
                    {savingDefault
                      ? 'Salvando padrão...'
                      : '💾 Salvar como novo padrão'}
                  </span>
                </>
              )}
            </button>

            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={onClose}
            >
              Continuar
            </Button>
          </div>
        </div>
      </div>
    </ModalShell>
  );
};
