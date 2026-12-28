import React, { useEffect, useMemo, useState } from 'react';
import { Minus, Plus, Printer, Tag, X } from 'lucide-react';
import { createPortal } from 'react-dom';
import { formatBRL } from '../lib/format';
import { useEmpresaAtiva } from '../contexts/EmpresaContext';
import type { Produto, ProdutoVariacao } from '../types/gema';
import { Button } from './ui/Button';
import { FullScreenDetailOverlay } from './ui/FullScreenDetailOverlay';

export interface EtiquetaLineInput {
  key: string;
  codigo_sku: string;
  codigo_barras?: string | null;
  tamanho?: string | null;
  cor?: string | null;
  preco: number;
  estoque_qtd: number;
}

interface EtiquetasPrintModalProps {
  open: boolean;
  onClose: () => void;
  productName: string;
  basePrice: number;
  variations: ProdutoVariacao[];
}

export const EtiquetasPrintModal: React.FC<EtiquetasPrintModalProps> = ({
  open,
  onClose,
  productName,
  basePrice,
  variations,
}) => {
  const { empresa } = useEmpresaAtiva();
  const lojaNome = empresa?.nome || 'Sabor Caipira';

  const lines = useMemo<EtiquetaLineInput[]>(() => {
    return variations.map((v, idx) => ({
      key: v.id || `${v.codigo_sku}-${idx}`,
      codigo_sku: (v.codigo_sku || '').toUpperCase(),
      codigo_barras: v.codigo_barras || null,
      tamanho: v.tamanho || null,
      cor: v.cor || null,
      preco:
        v.preco_override !== null && v.preco_override !== undefined && v.preco_override > 0
          ? Number(v.preco_override)
          : Number(basePrice) || 0,
      estoque_qtd: Math.max(0, Math.floor(Number(v.estoque_qtd) || 0)),
    }));
  }, [variations, basePrice]);

  const [copiesByKey, setCopiesByKey] = useState<Record<string, number>>({});

  useEffect(() => {
    if (!open) return;
    const initial: Record<string, number> = {};
    for (const l of lines) {
      initial[l.key] = l.estoque_qtd > 0 ? l.estoque_qtd : 0;
    }
    setCopiesByKey(initial);
  }, [open, lines]);

  const updateCopies = (key: string, nextVal: number) => {
    const clamped = Math.max(0, Math.min(500, Math.floor(Number(nextVal) || 0)));
    setCopiesByKey((prev) => ({ ...prev, [key]: clamped }));
  };

  const expandedLabels = useMemo(() => {
    const out: Array<EtiquetaLineInput & { seqKey: string }> = [];
    for (const l of lines) {
      const qty = Math.max(0, copiesByKey[l.key] ?? 0);
      for (let i = 0; i < qty; i++) {
        out.push({ ...l, seqKey: `${l.key}-${i}` });
      }
    }
    return out;
  }, [lines, copiesByKey]);

  const handlePrint = () => {
    if (expandedLabels.length === 0) return;
    window.print();
  };

  const printPortal =
    open && typeof document !== 'undefined'
      ? createPortal(
          <div
            id="etiquetas-print-area"
            className="hidden print:block bg-white text-black p-2"
          >
            <div className="grid grid-cols-3 gap-2">
              {expandedLabels.map((lbl) => (
                <div
                  key={lbl.seqKey}
                  className="etiqueta-card border border-black rounded-md p-2 flex flex-col justify-between min-h-[30mm] text-center bg-white text-black"
                >
                  <div className="text-[9px] font-bold uppercase tracking-wider truncate">
                    {lojaNome}
                  </div>
                  <div className="text-xl font-black font-mono leading-none tracking-tight my-1">
                    {lbl.codigo_sku}
                  </div>
                  <div className="text-[10px] font-semibold leading-tight truncate">
                    {productName}
                  </div>
                  {(lbl.tamanho || lbl.cor) && (
                    <div className="text-[10px] font-medium leading-tight truncate">
                      {[lbl.tamanho ? `Tam: ${lbl.tamanho}` : null, lbl.cor || null]
                        .filter(Boolean)
                        .join(' · ')}
                    </div>
                  )}
                  <div className="text-sm font-black font-mono mt-1 pt-1 border-t border-black/40">
                    {formatBRL(lbl.preco)}
                  </div>
                  {lbl.codigo_barras && (
                    <div className="text-[8px] font-mono tracking-widest mt-0.5 truncate">
                      {lbl.codigo_barras}
                    </div>
                  )}
                </div>
              ))}
            </div>
          </div>,
          document.body
        )
      : null;

  return (
    <>
      <FullScreenDetailOverlay
        open={open}
        onClose={onClose}
        backLabel="Voltar"
        maxWidthClass="max-w-3xl"
        headerTone="gradient"
        icon={<Tag className="w-4 h-4" />}
        title="Imprimir Etiquetas"
        subtitle={`${productName} · ${expandedLabels.length} etiqueta(s) pronta(s)`}
        headerRight={
          <Button
            type="button"
            variant="secondary"
            size="sm"
            disabled={expandedLabels.length === 0}
            onClick={handlePrint}
            leftIcon={<Printer className="w-3.5 h-3.5" />}
            className="h-8 px-3 text-xs rounded-lg bg-white text-primary hover:bg-white/90"
          >
            Imprimir ({expandedLabels.length})
          </Button>
        }
      >
        <div className="space-y-4 no-print">
          {/* Ajuste de cópias por variação */}
          <div className="p-4 rounded-2xl bg-surface border border-border shadow-sm space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-bold text-ink">
                  Cópias por Variação
                </h2>
                <p className="text-[11px] text-muted">
                  Por padrão, gera uma etiqueta para cada unidade em estoque. Ajuste antes de imprimir.
                </p>
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    const next: Record<string, number> = {};
                    for (const l of lines) next[l.key] = l.estoque_qtd;
                    setCopiesByKey(next);
                  }}
                  className="h-7 px-2.5 rounded-lg border border-border bg-surface-2 text-[11px] font-semibold text-ink hover:border-primary cursor-pointer"
                >
                  Usar Estoque
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const next: Record<string, number> = {};
                    for (const l of lines) next[l.key] = 1;
                    setCopiesByKey(next);
                  }}
                  className="h-7 px-2.5 rounded-lg border border-border bg-surface-2 text-[11px] font-semibold text-ink hover:border-primary cursor-pointer"
                >
                  1 de cada
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const next: Record<string, number> = {};
                    for (const l of lines) next[l.key] = 0;
                    setCopiesByKey(next);
                  }}
                  className="h-7 px-2.5 rounded-lg border border-border bg-surface-2 text-[11px] font-semibold text-muted hover:text-ink cursor-pointer"
                >
                  Zerar
                </button>
              </div>
            </div>

            {lines.length === 0 ? (
              <p className="text-xs text-muted py-4 text-center">
                Nenhuma variação cadastrada para gerar etiquetas.
              </p>
            ) : (
              <div className="divide-y divide-border border border-border rounded-xl overflow-hidden">
                {lines.map((l) => {
                  const qty = copiesByKey[l.key] ?? 0;
                  return (
                    <div
                      key={l.key}
                      className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5 bg-surface hover:bg-surface-2/50"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <span className="px-2 py-0.5 rounded-md bg-primary-soft text-primary font-mono-num text-xs font-black shrink-0">
                          {l.codigo_sku}
                        </span>
                        <div className="min-w-0">
                          <p className="text-xs font-semibold text-ink truncate">
                            {[l.tamanho ? `Tam ${l.tamanho}` : null, l.cor || null]
                              .filter(Boolean)
                              .join(' · ') || 'Padrão'}
                          </p>
                          <p className="text-[10px] text-muted font-mono-num">
                            Est: {l.estoque_qtd} un · {formatBRL(l.preco)}
                          </p>
                        </div>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => updateCopies(l.key, qty - 1)}
                          aria-label={`Diminuir cópias de ${l.codigo_sku}`}
                          className="w-8 h-8 rounded-lg border border-border bg-surface-2 text-ink inline-flex items-center justify-center hover:border-primary cursor-pointer"
                        >
                          <Minus className="w-3.5 h-3.5" />
                        </button>
                        <input
                          type="number"
                          min={0}
                          max={500}
                          inputMode="numeric"
                          value={qty}
                          onChange={(e) => updateCopies(l.key, Number(e.target.value))}
                          className="w-14 h-8 text-center rounded-lg border border-border bg-surface text-xs font-bold font-mono-num text-ink outline-none focus:border-primary"
                        />
                        <button
                          type="button"
                          onClick={() => updateCopies(l.key, qty + 1)}
                          aria-label={`Aumentar cópias de ${l.codigo_sku}`}
                          className="w-8 h-8 rounded-lg border border-border bg-surface-2 text-ink inline-flex items-center justify-center hover:border-primary cursor-pointer"
                        >
                          <Plus className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            <div className="flex items-center justify-end gap-2 pt-1">
              <Button variant="outline" size="sm" onClick={onClose} leftIcon={<X className="w-3.5 h-3.5" />}>
                Fechar
              </Button>
              <Button
                variant="gradient"
                size="sm"
                disabled={expandedLabels.length === 0}
                onClick={handlePrint}
                leftIcon={<Printer className="w-3.5 h-3.5" />}
              >
                Imprimir {expandedLabels.length} Etiqueta(s)
              </Button>
            </div>
          </div>

          {/* Pré-visualização das etiquetas */}
          {expandedLabels.length > 0 && (
            <div className="p-4 rounded-2xl bg-surface border border-border shadow-sm space-y-2.5">
              <p className="text-[11px] font-bold text-muted uppercase tracking-wide">
                Pré-visualização ({Math.min(expandedLabels.length, 24)} de {expandedLabels.length})
              </p>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                {expandedLabels.slice(0, 24).map((lbl) => (
                  <div
                    key={`preview-${lbl.seqKey}`}
                    className="border border-ink/70 dark:border-ink/40 rounded-lg p-2.5 flex flex-col justify-between text-center bg-white text-neutral-900"
                  >
                    <div className="text-[9px] font-bold uppercase tracking-wider text-neutral-700 truncate">
                      {lojaNome}
                    </div>
                    <div className="text-lg font-black font-mono leading-tight my-1 text-black">
                      {lbl.codigo_sku}
                    </div>
                    <div className="text-[10px] font-semibold text-neutral-800 truncate">
                      {productName}
                    </div>
                    {(lbl.tamanho || lbl.cor) && (
                      <div className="text-[10px] text-neutral-700 truncate">
                        {[lbl.tamanho ? `Tam: ${lbl.tamanho}` : null, lbl.cor || null]
                          .filter(Boolean)
                          .join(' · ')}
                      </div>
                    )}
                    <div className="text-sm font-black font-mono mt-1 pt-1 border-t border-neutral-300 text-black">
                      {formatBRL(lbl.preco)}
                    </div>
                    {lbl.codigo_barras && (
                      <div className="text-[8px] font-mono text-neutral-600 truncate mt-0.5">
                        {lbl.codigo_barras}
                      </div>
                    )}
                  </div>
                ))}
              </div>
              {expandedLabels.length > 24 && (
                <p className="text-[11px] text-muted text-center">
                  + {expandedLabels.length - 24} etiqueta(s) adicional(is) serão incluídas na impressão.
                </p>
              )}
            </div>
          )}
        </div>
      </FullScreenDetailOverlay>

      {printPortal}
    </>
  );
};

/** Helper to normalize unsaved/saved variations for EtiquetasPrintModal */
export function buildVariacoesForLabels(
  produto: Produto,
  rawList: ProdutoVariacao[]
): ProdutoVariacao[] {
  if (rawList.length > 0) return rawList;
  return [
    {
      id: produto.id,
      produto_id: produto.id,
      codigo_sku: produto.variacao || produto.nome.slice(0, 6).toUpperCase(),
      estoque_qtd: Math.max(0, Number(produto.estoque_atual) || 0),
      preco_override: Number(produto.preco_venda) || 0,
    },
  ];
}
