import React, { useEffect, useState } from 'react';
import { CheckCircle2, MessageCircle } from 'lucide-react';
import {
  buildOrderConfirmedWhatsAppUrl,
  formatBRL,
  formatScheduleLabel,
} from '../lib/format';
import { CreatedOrderSummary } from '../types/gema';
import { ModalShell } from './ui/Modal';
import { Button } from './ui/Button';

interface OrderSuccessModalProps {
  summary: CreatedOrderSummary | null;
  onClose: () => void;
}

export const OrderSuccessModal: React.FC<OrderSuccessModalProps> = ({
  summary,
  onClose,
}) => {
  const [phoneInput, setPhoneInput] = useState('');

  useEffect(() => {
    setPhoneInput(summary?.telefone || '');
  }, [summary]);

  if (!summary) return null;

  const waUrl = buildOrderConfirmedWhatsAppUrl({
    telefone: phoneInput,
    clienteNome: summary.clienteNome,
    itensLista: summary.itensLista,
    enderecoCompleto: summary.enderecoCompleto,
    valorTotal: summary.valorTotal,
    formaPagamentoLabel: summary.formaPagamentoLabel,
    dataEntrega: summary.dataEntrega,
  });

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
      <div className="p-5 sm:p-6 space-y-4">
        <div className="p-4 rounded-2xl bg-surface-2 border border-border space-y-2.5 text-xs">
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
          <div className="space-y-1.5">
            <label className="block text-xs font-semibold text-muted">
              Telefone para enviar WhatsApp (opcional)
            </label>
            <input
              type="tel"
              placeholder="(41) 99999-9999"
              value={phoneInput}
              onChange={(e) => setPhoneInput(e.target.value)}
              className="w-full min-h-[44px] px-3.5 py-2 bg-surface-2 border border-border rounded-xl text-sm text-ink outline-none focus:border-primary"
            />
          </div>
        )}

        <div className="flex flex-col gap-2.5 pt-1">
          {waUrl ? (
            <a
              href={waUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="w-full min-h-[48px] px-4 rounded-2xl bg-emerald-600 text-white text-sm font-semibold inline-flex items-center justify-center gap-2 hover:bg-emerald-700 transition-colors shadow-sm"
            >
              <MessageCircle className="w-4 h-4" />
              Enviar Resumo no WhatsApp
            </a>
          ) : (
            <button
              type="button"
              disabled
              className="w-full min-h-[48px] px-4 rounded-2xl bg-surface-2 text-muted border border-border text-sm font-semibold inline-flex items-center justify-center gap-2 cursor-not-allowed"
            >
              <MessageCircle className="w-4 h-4" />
              Informe o telefone para enviar WhatsApp
            </button>
          )}

          <Button
            type="button"
            variant="outline"
            size="lg"
            onClick={onClose}
            className="w-full"
          >
            Continuar
          </Button>
        </div>
      </div>
    </ModalShell>
  );
};
