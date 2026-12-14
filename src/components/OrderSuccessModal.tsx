import React, { useEffect, useState } from 'react';
import { CheckCircle2, MessageCircle, X } from 'lucide-react';
import {
  buildOrderConfirmedWhatsAppUrl,
  formatBRL,
  formatShortDate,
} from '../lib/format';
import { CreatedOrderSummary } from '../types/gema';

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
    <div className="fixed inset-0 z-[60] flex items-end sm:items-center justify-center bg-black/45 backdrop-blur-xs p-0 sm:p-4">
      <div className="w-full sm:max-w-md bg-white rounded-t-3xl sm:rounded-2xl border border-border shadow-2xl overflow-hidden">
        <div className="sm:hidden w-10 h-1.5 bg-slate-300 rounded-full mx-auto mt-3" />
        <div className="px-6 py-4 border-b border-border flex items-center justify-between">
          <div className="flex items-center gap-2 text-emerald-700">
            <CheckCircle2 className="w-5 h-5" />
            <h2 className="font-display text-lg font-bold text-ink">
              Pedido Confirmado!
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-muted hover:bg-slate-100 cursor-pointer"
            aria-label="Fechar"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-6 space-y-4">
          <div className="p-4 rounded-xl bg-slate-50 border border-border space-y-2 text-xs">
            <div className="flex items-center justify-between gap-2">
              <span className="text-muted">Cliente</span>
              <strong className="text-ink font-semibold text-right">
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
            <div className="flex items-center justify-between gap-2 pt-1.5 border-t border-border">
              <span className="text-muted">
                Previsão: {formatShortDate(summary.dataEntrega)} ({summary.formaPagamentoLabel})
              </span>
              <strong className="font-mono-num text-base text-primary font-bold">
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
                className="w-full min-h-[44px] px-3.5 py-2 bg-slate-50 border border-border rounded-xl text-sm text-ink outline-none focus:border-primary"
              />
            </div>
          )}

          <div className="flex flex-col gap-2.5 pt-1">
            {waUrl ? (
              <a
                href={waUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="w-full min-h-[48px] px-4 rounded-xl bg-emerald-600 text-white text-sm font-semibold inline-flex items-center justify-center gap-2 hover:bg-emerald-700 transition-colors"
              >
                <MessageCircle className="w-4 h-4" />
                Enviar Resumo no WhatsApp
              </a>
            ) : (
              <button
                type="button"
                disabled
                className="w-full min-h-[48px] px-4 rounded-xl bg-slate-200 text-slate-500 text-sm font-semibold inline-flex items-center justify-center gap-2 cursor-not-allowed"
              >
                <MessageCircle className="w-4 h-4" />
                Informe o telefone para enviar WhatsApp
              </button>
            )}

            <button
              type="button"
              onClick={onClose}
              className="w-full min-h-[44px] rounded-xl border border-border text-sm font-semibold text-ink hover:bg-slate-50 cursor-pointer"
            >
              Continuar
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
