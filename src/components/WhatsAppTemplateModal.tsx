import React, { useEffect, useRef, useState } from 'react';
import toast from 'react-hot-toast';
import { Check, Copy, Link2, MessageCircle, MessageSquare, Phone, Save } from 'lucide-react';
import { buildSmsUrl, buildWhatsAppUrl } from '../lib/format';
import {
  DEFAULT_WA_TEMPLATES,
  renderOrderWhatsAppMessage,
  saveWhatsappTemplates,
  WA_TEMPLATE_VARIABLES,
  WhatsAppTemplateKey,
  WhatsAppTemplatesConfig,
} from '../lib/publicChatApi';
import {
  deriveOrderShortCode,
  ensureOrderTrackingToken,
} from '../lib/orderTrackingLink';
import { Pedido } from '../types/gema';
import { ModalShell } from './ui/Modal';
import { SupabaseErrorAlert, SupabaseErrorState } from './SupabaseErrorAlert';

interface WhatsAppTemplateModalProps {
  open: boolean;
  order: Pedido | null;
  initialTemplateKey: WhatsAppTemplateKey;
  templates: WhatsAppTemplatesConfig;
  skipTrackingToken?: boolean;
  partnerStoreName?: string;
  partnerDeliveryCode?: string | null;
  partnerItemsSummary?: string | null;
  partnerDeliveryTime?: string | null;
  onClose: () => void;
  onTemplatesUpdated?: (next: WhatsAppTemplatesConfig) => void;
}

const TEMPLATE_OPTIONS: Array<{
  key: WhatsAppTemplateKey;
  label: string;
  dbField: keyof WhatsAppTemplatesConfig;
}> = [
  {
    key: 'aprovado',
    label: 'Aprovado',
    dbField: 'msg_whatsapp_aprovado',
  },
  {
    key: 'confirmacao',
    label: 'Confirmação',
    dbField: 'msg_whatsapp_confirmacao',
  },
  {
    key: 'em_rota',
    label: 'Em Rota',
    dbField: 'msg_whatsapp_em_rota',
  },
  {
    key: 'proxima',
    label: 'Próxima',
    dbField: 'msg_whatsapp_proxima',
  },
  {
    key: 'entregue',
    label: 'Entregue',
    dbField: 'msg_whatsapp_entregue',
  },
];

function getTemplateString(
  templates: WhatsAppTemplatesConfig,
  key: WhatsAppTemplateKey
): string {
  if (key === 'aprovado') {
    return templates.msg_whatsapp_aprovado || DEFAULT_WA_TEMPLATES.msg_whatsapp_aprovado;
  }
  if (key === 'em_rota') {
    return templates.msg_whatsapp_em_rota || DEFAULT_WA_TEMPLATES.msg_whatsapp_em_rota;
  }
  if (key === 'proxima') {
    return templates.msg_whatsapp_proxima || DEFAULT_WA_TEMPLATES.msg_whatsapp_proxima;
  }
  if (key === 'entregue') {
    return templates.msg_whatsapp_entregue || DEFAULT_WA_TEMPLATES.msg_whatsapp_entregue;
  }
  return (
    templates.msg_whatsapp_confirmacao ||
    DEFAULT_WA_TEMPLATES.msg_whatsapp_confirmacao
  );
}

export const WhatsAppTemplateModal: React.FC<WhatsAppTemplateModalProps> = ({
  open,
  order,
  initialTemplateKey,
  templates,
  skipTrackingToken = false,
  partnerStoreName,
  partnerDeliveryCode = null,
  partnerItemsSummary = null,
  partnerDeliveryTime = null,
  onClose,
  onTemplatesUpdated,
}) => {
  const [selectedKey, setSelectedKey] =
    useState<WhatsAppTemplateKey>(initialTemplateKey);
  const [phoneInput, setPhoneInput] = useState('');
  const [messageText, setMessageText] = useState('');
  const [savingDefault, setSavingDefault] = useState(false);
  const [savedDefaultOk, setSavedDefaultOk] = useState(false);
  const [trackingUrl, setTrackingUrl] = useState<string | null>(null);
  const [trackingCode, setTrackingCode] = useState<string>('');
  const [trackingLoading, setTrackingLoading] = useState(false);
  const [trackingError, setTrackingError] = useState<SupabaseErrorState | null>(null);
  const [copiedLink, setCopiedLink] = useState(false);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => {
    if (!open || !order) return;
    let active = true;

    setSelectedKey(initialTemplateKey);
    setPhoneInput(order.clientes?.telefone || '');
    setSavedDefaultOk(false);
    setTrackingError(null);
    setCopiedLink(false);

    const shortCode = partnerDeliveryCode || deriveOrderShortCode(order);
    setTrackingCode(shortCode);

    const buildPartnerRendered = (tplStr: string) => {
      const storeLabel = partnerStoreName || 'nossa loja';
      const prazoLabel = partnerDeliveryTime || 'a combinar';
      const firstName =
        String(order.clientes?.nome || order.cliente_nome || 'Cliente')
          .trim()
          .split(/\s+/)[0] || 'Cliente';
      const substituted = tplStr
        .replace(/\{\{nome\}\}/gi, firstName)
        .replace(/\{\{cliente\}\}/gi, String(order.clientes?.nome || order.cliente_nome || 'Cliente'))
        .replace(/\{\{codigo\}\}/gi, shortCode)
        .replace(/\{\{loja\}\}/gi, storeLabel)
        .replace(/\{\{prazo\}\}/gi, prazoLabel)
        .replace(/\{\{link_acompanhamento\}\}/gi, '');

      const rendered = renderOrderWhatsAppMessage(substituted, order, {
        codigoCurto: shortCode,
        trackingUrl: null,
      })
        .replace(/\{\{link_acompanhamento\}\}/gi, '')
        .trim();
      const extraLines: string[] = [];
      if (partnerItemsSummary && !rendered.includes(partnerItemsSummary)) {
        extraLines.push(`Itens: ${partnerItemsSummary}`);
      }
      if (partnerDeliveryCode && !rendered.includes(partnerDeliveryCode)) {
        extraLines.push(`Código de entrega: *#${partnerDeliveryCode}*`);
      }
      return extraLines.length > 0 ? `${rendered}\n\n${extraLines.join('\n')}` : rendered;
    };

    const tpl = getTemplateString(templates, initialTemplateKey);
    if (skipTrackingToken) {
      setTrackingUrl(null);
      setTrackingLoading(false);
      setMessageText(buildPartnerRendered(tpl));
      return () => {
        active = false;
      };
    }

    setMessageText(
      renderOrderWhatsAppMessage(tpl, order, {
        codigoCurto: shortCode,
        trackingUrl: null,
      })
    );

    setTrackingLoading(true);
    ensureOrderTrackingToken(order)
      .then((res) => {
        if (!active) return;
        if (!res.ok || !res.trackingUrl) {
          setTrackingUrl(null);
          if (res.error) setTrackingError(res.error);
          return;
        }
        setTrackingUrl(res.trackingUrl);
        setTrackingCode(res.codigoCurto);
        setMessageText(
          renderOrderWhatsAppMessage(tpl, order, {
            codigoCurto: res.codigoCurto,
            trackingUrl: res.trackingUrl,
          })
        );
      })
      .finally(() => {
        if (active) setTrackingLoading(false);
      });

    return () => {
      active = false;
    };
  }, [open, order?.id, initialTemplateKey, templates, skipTrackingToken, partnerStoreName, partnerDeliveryCode, partnerItemsSummary, partnerDeliveryTime]);

  if (!open || !order) return null;

  const handleSelectTemplate = (key: WhatsAppTemplateKey) => {
    setSelectedKey(key);
    setSavedDefaultOk(false);
    const tpl = getTemplateString(templates, key);
    if (skipTrackingToken) {
      const shortCode = partnerDeliveryCode || trackingCode || deriveOrderShortCode(order);
      const storeLabel = partnerStoreName || 'nossa loja';
      const prazoLabel = partnerDeliveryTime || 'a combinar';
      const firstName =
        String(order.clientes?.nome || order.cliente_nome || 'Cliente')
          .trim()
          .split(/\s+/)[0] || 'Cliente';
      const substituted = tpl
        .replace(/\{\{nome\}\}/gi, firstName)
        .replace(/\{\{cliente\}\}/gi, String(order.clientes?.nome || order.cliente_nome || 'Cliente'))
        .replace(/\{\{codigo\}\}/gi, shortCode)
        .replace(/\{\{loja\}\}/gi, storeLabel)
        .replace(/\{\{prazo\}\}/gi, prazoLabel)
        .replace(/\{\{link_acompanhamento\}\}/gi, '');
      const rendered = renderOrderWhatsAppMessage(substituted, order, {
        codigoCurto: shortCode,
        trackingUrl: null,
      })
        .replace(/\{\{link_acompanhamento\}\}/gi, '')
        .trim();
      const extraLines: string[] = [];
      if (partnerItemsSummary && !rendered.includes(partnerItemsSummary)) {
        extraLines.push(`Itens: ${partnerItemsSummary}`);
      }
      if (partnerDeliveryCode && !rendered.includes(partnerDeliveryCode)) {
        extraLines.push(`Código de entrega: *#${partnerDeliveryCode}*`);
      }
      setMessageText(extraLines.length > 0 ? `${rendered}\n\n${extraLines.join('\n')}` : rendered);
      return;
    }
    setMessageText(
      renderOrderWhatsAppMessage(tpl, order, {
        codigoCurto: trackingCode || deriveOrderShortCode(order),
        trackingUrl,
      })
    );
  };

  const handleInsertVariable = (token: string) => {
    const el = textareaRef.current;
    if (!el) {
      setMessageText((prev) => `${prev}${prev.endsWith(' ') || !prev ? '' : ' '}${token}`);
      return;
    }
    const start = el.selectionStart ?? messageText.length;
    const end = el.selectionEnd ?? messageText.length;
    const next = `${messageText.slice(0, start)}${token}${messageText.slice(end)}`;
    setMessageText(next);
    setSavedDefaultOk(false);
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(start + token.length, start + token.length);
    });
  };

  const handleCopyTrackingLink = async () => {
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
    const option =
      TEMPLATE_OPTIONS.find((o) => o.key === selectedKey) || TEMPLATE_OPTIONS[0];
    setSavingDefault(true);
    const res = await saveWhatsappTemplates(
      {
        [option.dbField]: messageText.trim(),
      },
      order.empresa_id
    );
    setSavingDefault(false);

    if (!res.ok || !res.data) {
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

    onTemplatesUpdated?.(res.data);
    setSavedDefaultOk(true);
    toast.success(`Modelo "${option.label}" atualizado como padrão!`);
    setTimeout(() => setSavedDefaultOk(false), 2500);
  };

  // Resolve quaisquer variáveis inseridas manualmente na pré-visualização antes de gerar URL do WhatsApp/SMS
  const resolvedMessage = renderOrderWhatsAppMessage(messageText, order, {
    codigoCurto: trackingCode || partnerDeliveryCode || deriveOrderShortCode(order),
    trackingUrl,
  });
  const hasUnresolvedTrackingPlaceholder =
    !skipTrackingToken && resolvedMessage.includes('{{link_acompanhamento}}');
  const waUrl = hasUnresolvedTrackingPlaceholder
    ? null
    : buildWhatsAppUrl(phoneInput, resolvedMessage.replace(/\{\{link_acompanhamento\}\}/gi, '').trim());
  const smsUrl = hasUnresolvedTrackingPlaceholder
    ? null
    : buildSmsUrl(phoneInput, resolvedMessage.replace(/\{\{link_acompanhamento\}\}/gi, '').trim());

  return (
    <ModalShell
      open={open}
      onClose={onClose}
      maxWidth="md"
      headerTone="gradient"
      zIndexClass="z-[65]"
      icon={<MessageCircle className="w-5 h-5" />}
      title={`Enviar WhatsApp · ${order.cliente_nome}`}
      subtitle={`Pedido #${trackingCode || deriveOrderShortCode(order)}${
        phoneInput.trim() ? ` · ${phoneInput.trim()}` : ' · Informe o telefone abaixo'
      }`}
    >
      <div className="p-3.5 sm:p-4 space-y-3 overflow-x-hidden">
        {/* Quick Template Switcher */}
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-1 p-1 rounded-xl bg-surface-2 border border-border">
          {TEMPLATE_OPTIONS.map((opt) => {
            const active = selectedKey === opt.key;
            return (
              <button
                key={opt.key}
                type="button"
                onClick={() => handleSelectTemplate(opt.key)}
                className={`h-8 px-2 rounded-lg text-[11px] sm:text-xs font-bold transition-colors cursor-pointer ${
                  active
                    ? 'gema-gradient text-white shadow-xs'
                    : 'text-muted hover:text-ink'
                }`}
              >
                {opt.label}
              </button>
            );
          })}
        </div>

        {/* Tracking link status (oculto no modo parceiro isolado) */}
        {!skipTrackingToken && (
          <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-xl bg-surface-2 border border-border text-[11px]">
            <div className="flex items-center gap-1.5 min-w-0">
              <Link2 className="w-3.5 h-3.5 text-primary shrink-0" />
              {trackingLoading ? (
                <span className="text-muted">Gerando link individual do pedido...</span>
              ) : trackingUrl ? (
                <span className="font-mono text-ink truncate" title={trackingUrl}>
                  {trackingUrl}
                </span>
              ) : (
                <span className="text-amber-700 dark:text-amber-300 font-semibold">
                  Link individual indisponível (verifique o erro abaixo)
                </span>
              )}
            </div>
            {trackingUrl && (
              <button
                type="button"
                onClick={() => void handleCopyTrackingLink()}
                className="h-7 px-2.5 rounded-lg bg-surface border border-border hover:border-primary/40 text-ink font-bold inline-flex items-center gap-1 cursor-pointer shrink-0"
              >
                {copiedLink ? (
                  <>
                    <Check className="w-3 h-3 text-emerald-600" />
                    <span className="text-emerald-600">Copiado</span>
                  </>
                ) : (
                  <>
                    <Copy className="w-3 h-3 text-primary" />
                    <span>Copiar link</span>
                  </>
                )}
              </button>
            )}
          </div>
        )}

        <SupabaseErrorAlert
          error={trackingError}
          onDismiss={() => setTrackingError(null)}
        />

        {/* Phone field if missing or needs quick tweak */}
        {!order.clientes?.telefone && (
          <div className="space-y-1">
            <label className="text-[11px] font-bold text-muted uppercase flex items-center gap-1">
              <Phone className="w-3 h-3" />
              Telefone / WhatsApp com DDD
            </label>
            <input
              type="tel"
              inputMode="tel"
              value={phoneInput}
              onChange={(e) => setPhoneInput(e.target.value)}
              placeholder="(41) 99999-9999"
              className="w-full h-9 px-3 rounded-xl bg-surface-2 border border-border text-base sm:text-sm text-ink outline-none focus:border-primary"
            />
          </div>
        )}

        {/* Clickable Variable Chips */}
        <div className="space-y-1">
          <span className="block text-[10px] font-bold text-muted uppercase tracking-wide">
            Inserir variável dinâmica:
          </span>
          <div className="flex flex-wrap gap-1">
            {WA_TEMPLATE_VARIABLES.slice(0, 7).map((v) => (
              <button
                key={v.token}
                type="button"
                title={v.desc}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => handleInsertVariable(v.token)}
                className="h-6 px-1.5 rounded-md bg-surface-2 hover:bg-primary-soft border border-border hover:border-primary/40 text-[10px] font-mono font-bold text-primary cursor-pointer transition-colors"
              >
                {v.token}
              </button>
            ))}
          </div>
        </div>

        {/* Editable Message Preview */}
        <div className="space-y-1">
          <div className="flex items-center justify-between gap-2">
            <label className="text-[11px] font-bold text-muted uppercase">
              Pré-visualização editável
            </label>
            <span className="text-[10px] text-muted">
              Ajuste rápido antes de enviar
            </span>
          </div>
          <textarea
            ref={textareaRef}
            rows={6}
            value={messageText}
            onChange={(e) => {
              setMessageText(e.target.value);
              if (savedDefaultOk) setSavedDefaultOk(false);
            }}
            className="w-full px-3 py-2 rounded-xl bg-surface-2 border border-border text-base sm:text-sm text-ink leading-relaxed outline-none focus:border-primary resize-y"
          />
        </div>

        {/* Explicit warning if {{link_acompanhamento}} cannot be resolved yet */}
        {hasUnresolvedTrackingPlaceholder && !trackingLoading && (
          <div className="p-2.5 rounded-xl bg-amber-500/12 border border-amber-500/35 text-xs text-amber-900 dark:text-amber-200">
            <strong>Atenção:</strong> o link individual de acompanhamento ainda não pôde ser gerado para este pedido, portanto o envio está bloqueado para não disparar <code>{'{{link_acompanhamento}}'}</code> em branco. Verifique o erro acima ou aplique a migration SQL de rastreio.
          </div>
        )}

        {/* Actions: WhatsApp + SMS */}
        <div className="flex flex-col gap-2 pt-1">
          {hasUnresolvedTrackingPlaceholder ? (
            <button
              type="button"
              disabled
              className="w-full min-h-[42px] px-4 rounded-xl bg-surface-2 border border-border text-muted text-xs font-semibold inline-flex items-center justify-center gap-2 cursor-not-allowed"
            >
              {trackingLoading
                ? 'Gerando link individual de acompanhamento...'
                : 'Link individual obrigatório para enviar esta mensagem'}
            </button>
          ) : waUrl || smsUrl ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {waUrl && (
                <a
                  href={waUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={onClose}
                  className="min-h-[42px] px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs sm:text-sm font-bold inline-flex items-center justify-center gap-2 transition-colors shadow-xs"
                >
                  <MessageCircle className="w-4 h-4 shrink-0" />
                  <span>Enviar no WhatsApp</span>
                </a>
              )}
              {smsUrl && (
                <a
                  href={smsUrl}
                  onClick={onClose}
                  className="min-h-[42px] px-4 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs sm:text-sm font-bold inline-flex items-center justify-center gap-2 transition-colors shadow-xs"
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
              className="w-full min-h-[42px] px-4 rounded-xl bg-surface-2 border border-border text-muted text-xs font-semibold inline-flex items-center justify-center gap-2 cursor-not-allowed"
            >
              Informe o telefone para enviar no WhatsApp ou SMS
            </button>
          )}

          <div className="flex items-center justify-between gap-2">
            {!skipTrackingToken ? (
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
            ) : (
              <span className="text-[11px] text-muted">
                Mensagem isolada desta loja
              </span>
            )}

            <button
              type="button"
              onClick={onClose}
              className="h-8 px-3 rounded-lg border border-border bg-surface text-xs font-semibold text-muted hover:text-ink cursor-pointer"
            >
              Fechar
            </button>
          </div>
        </div>
      </div>
    </ModalShell>
  );
};
