import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  Copy,
  Printer,
  Truck,
  UtensilsCrossed,
  X,
} from 'lucide-react';
import toast from 'react-hot-toast';
import type { DemoOrder } from '../../lib/portalDemoData';
import {
  enqueueDualThermalLabels,
  getPrintDestinationLabel,
  markTicketPrinted,
  type PartnerStoreConfig,
  type PrintDestination,
  type PrintQueueTicket,
} from '../../lib/partnerConfigApi';

interface DualThermalLabelModalProps {
  order: DemoOrder | null;
  parceiroId: string;
  config: PartnerStoreConfig;
  destinoCozinhaOverride?: PrintDestination;
  pizzaInfo?: {
    tamanho?: string;
    sabores?: string[];
    borda?: string;
    exclusoes?: string[];
  };
  onClose: () => void;
  onEnqueued?: () => void;
}

function printViaIframe(textCombined: string) {
  const iframe = document.createElement('iframe');
  iframe.style.position = 'fixed';
  iframe.style.right = '0';
  iframe.style.bottom = '0';
  iframe.style.width = '0';
  iframe.style.height = '0';
  iframe.style.border = '0';
  document.body.appendChild(iframe);

  const doc = iframe.contentDocument || iframe.contentWindow?.document;
  if (!doc) {
    document.body.removeChild(iframe);
    toast.error('Não foi possível abrir a impressão térmica.');
    return;
  }

  doc.open();
  doc.write(`<!DOCTYPE html>
<html lang="pt-BR">
<head>
<meta charset="utf-8" />
<title>Etiquetas Cozinha + Entrega</title>
<style>
  @page { size: 80mm auto; margin: 4mm; }
  body { font-family: 'Courier New', monospace; font-size: 11px; line-height: 1.35; color: #000; margin: 0; padding: 0; }
  pre { white-space: pre-wrap; word-break: break-word; margin: 0 0 12mm 0; }
  .cut { border-top: 1px dashed #000; margin: 6mm 0; page-break-after: always; }
</style>
</head>
<body>${textCombined}</body>
</html>`);
  doc.close();

  window.setTimeout(() => {
    iframe.contentWindow?.focus();
    iframe.contentWindow?.print();
    window.setTimeout(() => {
      document.body.removeChild(iframe);
    }, 800);
  }, 120);
}

export const DualThermalLabelModal: React.FC<DualThermalLabelModalProps> = ({
  order,
  parceiroId,
  config,
  destinoCozinhaOverride,
  pizzaInfo,
  onClose,
  onEnqueued,
}) => {
  const [tickets, setTickets] = useState<PrintQueueTicket[]>([]);
  const [loading, setLoading] = useState(false);
  const [syncedToDb, setSyncedToDb] = useState(false);

  useEffect(() => {
    if (!order) return;
    let active = true;
    setLoading(true);
    setTickets([]);

    const run = async () => {
      const res = await enqueueDualThermalLabels(parceiroId, order, config, {
        destinoCozinha: destinoCozinhaOverride,
        pizzaInfo,
      });
      if (!active) return;
      setTickets(res.tickets);
      setSyncedToDb(res.syncedToDb);
      setLoading(false);
      onEnqueued?.();
    };

    void run();
    return () => {
      active = false;
    };
  }, [order?.id, parceiroId]);

  if (!order) return null;

  const cozinha = tickets.find((t) => t.via === 'cozinha') || null;
  const entrega = tickets.find((t) => t.via === 'entrega') || null;

  const handlePrintNow = () => {
    if (!cozinha || !entrega) return;
    const escapedCoz = cozinha.conteudo_texto
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');
    const escapedEnt = entrega.conteudo_texto
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');
    printViaIframe(`<pre>${escapedCoz}</pre><div class="cut"></div><pre>${escapedEnt}</pre>`);
    markTicketPrinted(parceiroId, cozinha.id);
    markTicketPrinted(parceiroId, entrega.id);
    onEnqueued?.();
    toast.success('Vias Cozinha + Entrega enviadas para impressão!');
  };

  const handleCopyAll = async () => {
    if (!cozinha || !entrega) return;
    try {
      await navigator.clipboard.writeText(
        `${cozinha.conteudo_texto}\n\n--- CORTE ---\n\n${entrega.conteudo_texto}`
      );
      toast.success('Texto das duas etiquetas copiado!');
    } catch {
      toast.error('Não foi possível copiar.');
    }
  };

  return (
    <div
      className="fixed inset-0 z-[70] bg-black/60 backdrop-blur-[2px] flex items-end sm:items-center justify-center p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Etiquetas térmicas duplas"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full sm:max-w-3xl bg-white rounded-t-3xl sm:rounded-3xl border border-[#E6E9EF] shadow-2xl max-h-[92vh] flex flex-col overflow-hidden">
        <div className="px-5 py-4 border-b border-[#E6E9EF] bg-[#F8FAFC] flex items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-extrabold text-[#0F172A] flex items-center gap-2">
              <Printer className="w-4 h-4 text-[#0052FF]" />
              <span>Etiquetas Duplas · #{order.codigo_curto}</span>
            </h2>
            <p className="text-[11px] text-[#64748B] flex items-center gap-1.5 mt-0.5">
              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
              <span>
                Registradas na fila <code>parceiro_portal.fila_impressao</code>
                {syncedToDb ? ' (sincronizado no banco)' : ' (salvo na fila do parceiro)'}
              </span>
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-8 h-8 rounded-full border border-[#DCE2EC] bg-white inline-flex items-center justify-center cursor-pointer"
            aria-label="Fechar"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5 bg-[#F1F5F9]">
          {loading ? (
            <div className="py-12 flex flex-col items-center justify-center gap-2">
              <div className="w-6 h-6 border-2 border-[#0052FF] border-t-transparent rounded-full animate-spin" />
              <span className="text-xs font-semibold text-[#64748B]">
                Gerando vias térmicas...
              </span>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {cozinha && (
                <div className="bg-[#FFFBEB] border border-amber-300 rounded-2xl p-4 shadow-sm space-y-2">
                  <div className="flex items-center justify-between gap-2 text-xs font-extrabold text-amber-950">
                    <span className="inline-flex items-center gap-1.5">
                      <UtensilsCrossed className="w-3.5 h-3.5 text-amber-700" />
                      <span>VIA COZINHA</span>
                    </span>
                    <span className="px-2 py-0.5 rounded bg-amber-200 text-amber-950 text-[10px]">
                      {getPrintDestinationLabel(cozinha.destino_impressao)}
                    </span>
                  </div>
                  <pre className="font-mono text-[11px] leading-relaxed text-[#1F2937] whitespace-pre-wrap break-words bg-white/70 border border-amber-200/80 rounded-xl p-3">
                    {cozinha.conteudo_texto}
                  </pre>
                </div>
              )}

              {entrega && (
                <div className="bg-[#EFF6FF] border border-blue-300 rounded-2xl p-4 shadow-sm space-y-2">
                  <div className="flex items-center justify-between gap-2 text-xs font-extrabold text-blue-950">
                    <span className="inline-flex items-center gap-1.5">
                      <Truck className="w-3.5 h-3.5 text-blue-700" />
                      <span>VIA ENTREGA</span>
                    </span>
                    <span className="px-2 py-0.5 rounded bg-blue-200 text-blue-950 text-[10px]">
                      Expedição
                    </span>
                  </div>
                  <pre className="font-mono text-[11px] leading-relaxed text-[#1F2937] whitespace-pre-wrap break-words bg-white/70 border border-blue-200/80 rounded-xl p-3">
                    {entrega.conteudo_texto}
                  </pre>
                </div>
              )}
            </div>
          )}
        </div>

        <div className="px-5 py-3.5 border-t border-[#E6E9EF] bg-white flex items-center justify-between gap-2 flex-wrap">
          <button
            type="button"
            onClick={() => void handleCopyAll()}
            className="h-10 px-4 rounded-xl border border-[#DCE2EC] bg-white hover:bg-[#F8FAFC] text-xs font-bold text-[#0F172A] inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Copy className="w-3.5 h-3.5" />
            <span>Copiar vias</span>
          </button>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="h-10 px-4 rounded-xl border border-[#DCE2EC] bg-white text-xs font-bold text-[#0F172A] cursor-pointer"
            >
              Fechar
            </button>
            <button
              type="button"
              disabled={loading || !cozinha || !entrega}
              onClick={handlePrintNow}
              className="h-10 px-5 rounded-xl bg-[#0F172A] hover:bg-[#0052FF] text-white text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
            >
              <Printer className="w-4 h-4" />
              <span>Imprimir agora (80mm)</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
