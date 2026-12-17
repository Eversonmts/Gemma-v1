import React, { useEffect, useRef, useState } from 'react';
import toast from 'react-hot-toast';
import { Check, CheckCircle2, MessageCircle, Save } from 'lucide-react';
import {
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
import { CreatedOrderSummary } from '../types/gema';
import { ModalShell } from './ui/Modal';
import { Button } from './ui/Button';

interface OrderSuccessModalProps {
  summary: CreatedOrderSummary | null;
  onClose: () => void;
}

function renderSummaryConfirmationTemplate(
  template: string,
  summary: CreatedOrderSummary
): string {
  const obsClean = (summary.observacoes || '').trim();
  const dateLabel = summary.dataEntrega
    ? formatShortDate(summary.dataEntrega)
    : '';
  const observacoes =
    obsClean && dateLabel
      ? `${dateLabel} · ${obsClean}`
      : obsClean || formatScheduleLabel(summary.dataEntrega);

  const vars: Record<string, string> = {
    '{nome}': summary.clienteNome || 'Cliente',
    '{itens}': summary.itensLista || 'Itens do pedido',
    '{total}': formatBRL(summary.valorTotal),
    '{taxa}': formatBRL(summary.taxaEntrega ?? 0),
    '{endereco}': summary.enderecoCompleto || 'A combinar',
    '{pagamento}': summary.formaPagamentoLabel || 'Combinar na entrega',
    '{observacoes}': observacoes,
  };

  return Object.entries(vars).reduce(
    (acc, [token, val]) => acc.split(token).join(val),
    template || DEFAULT_WA_TEMPLATES.msg_whatsapp_confirmacao
  );
}

export const OrderSuccessModal: React.FC<OrderSuccessModalProps> = ({
  summary,
  onClose,
}) => {
  const [phoneInput, setPhoneInput] = useState('');
  const [messageText, setMessageText] = useState('');
  const [savingDefault, setSavingDefault] = useState(false);
  const [savedDefaultOk, setSavedDefaultOk] = useState(false);
  const userEditedRef = useRef(false);

  useEffect(() => {
    if (!summary) return;
    let active = true;
    userEditedRef.current = false;
    setSavedDefaultOk(false);
    setPhoneInput(summary.telefone || '');
    setMessageText(
      renderSummaryConfirmationTemplate(
        DEFAULT_WA_TEMPLATES.msg_whatsapp_confirmacao,
        summary
      )
    );

    void fetchWhatsappTemplates().then((res) => {
      if (!active || userEditedRef.current) return;
      const tpl =
        res.data?.msg_whatsapp_confirmacao ||
        DEFAULT_WA_TEMPLATES.msg_whatsapp_confirmacao;
      setMessageText(renderSummaryConfirmationTemplate(tpl, summary));
    });

    return () => {
      active = false;
    };
  }, [summary]);

  if (!summary) return null;

  const waUrl = buildWhatsAppUrl(phoneInput, messageText);

  const handleSaveAsDefault = async () => {
    if (!messageText.trim() || savingDefault) return;
    setSavingDefault(true);
    const res = await saveWhatsappTemplates({
      msg_whatsapp_confirmacao: messageText.trim(),
    });
    setSavingDefault(false);
    if (!res.ok) {
      toast.error(
        res.error?.message || 'Não foi possível salvar como novo padrão.'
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
      subtitle="Pronto para acompanhamento e envio"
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

        {!summary.telefone && (
          <div className="space-y-1">
            <label className="block text-[11px] font-bold uppercase text-muted">
              Telefone para enviar WhatsApp (opcional)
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

        {/* Editable WhatsApp Message Preview */}
        <div className="space-y-1">
          <div className="flex items-center justify-between gap-2">
            <label className="text-[11px] font-bold text-muted uppercase">
              Mensagem de Confirmação (WhatsApp)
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

        <div className="flex flex-col gap-2 pt-0.5">
          {waUrl ? (
            <a
              href={waUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="w-full min-h-[44px] px-4 rounded-xl bg-emerald-600 text-white text-xs sm:text-sm font-bold inline-flex items-center justify-center gap-2 hover:bg-emerald-700 transition-colors shadow-sm"
            >
              <MessageCircle className="w-4 h-4" />
              <span>📤 Enviar no WhatsApp</span>
            </a>
          ) : (
            <button
              type="button"
              disabled
              className="w-full min-h-[44px] px-4 rounded-xl bg-surface-2 text-muted border border-border text-xs font-semibold inline-flex items-center justify-center gap-2 cursor-not-allowed"
            >
              <MessageCircle className="w-4 h-4" />
              Informe o telefone para enviar WhatsApp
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
