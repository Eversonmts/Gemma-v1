import React, { useEffect, useState } from 'react';
import { ArrowRight, ArrowUp, Sparkles, X } from 'lucide-react';
import {
  fetchHomeOverviewData,
  HomeCommandResult,
  HomeOverviewData,
  runHomeCommand,
} from '../lib/homeOverviewApi';
import { UsuarioEquipe } from '../types/gema';

const QUICK_SHORTCUTS = [
  'O que vence hoje?',
  'Contas atrasadas',
  'Saldo das contas',
  'Resumo da semana',
] as const;

interface CommandInsightsDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  empresaId: string | null | undefined;
  empresaNome?: string | null;
  currentUser: UsuarioEquipe;
  canSeeFinance: boolean;
  canSeeOrders: boolean;
  onNavigateTarget: (target: NonNullable<HomeCommandResult['actionTarget']>) => void;
}

export const CommandInsightsDrawer: React.FC<CommandInsightsDrawerProps> = ({
  isOpen,
  onClose,
  empresaId,
  empresaNome,
  currentUser,
  canSeeFinance,
  canSeeOrders,
  onNavigateTarget,
}) => {
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [overview, setOverview] = useState<HomeOverviewData | null>(null);
  const [result, setResult] = useState<HomeCommandResult | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    let active = true;
    setLoading(true);
    void fetchHomeOverviewData({
      empresaId,
      currentUser,
      canSeeFinance,
      canSeeOrders,
    })
      .then((data) => {
        if (!active) return;
        setOverview(data);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [isOpen, empresaId, currentUser, canSeeFinance, canSeeOrders]);

  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const executeQuery = async (rawQuery: string) => {
    const q = rawQuery.trim();
    if (!q) return;
    setInput(q);
    let data = overview;
    if (!data) {
      setLoading(true);
      data = await fetchHomeOverviewData({
        empresaId,
        currentUser,
        canSeeFinance,
        canSeeOrders,
      });
      setOverview(data);
      setLoading(false);
    }
    setResult(runHomeCommand(q, data));
  };

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end"
      role="dialog"
      aria-modal="true"
      aria-label="Consulta rápida"
    >
      <div
        className="fixed inset-0 bg-slate-900/25 backdrop-blur-[1px]"
        onClick={onClose}
      />

      <div className="relative z-10 w-full max-w-[440px] h-full bg-white dark:bg-slate-900 border-l border-[#E5E7EB] dark:border-slate-700 shadow-2xl flex flex-col">
        <div className="px-5 py-4 border-b border-[#E5E7EB] dark:border-slate-700 flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-full bg-[#EFF4FF] dark:bg-blue-950/60 text-[#0052FF] flex items-center justify-center shrink-0">
              <Sparkles className="w-4 h-4" strokeWidth={1.75} />
            </div>
            <div className="min-w-0">
              <h2 className="text-[15px] font-semibold text-[#0F172A] dark:text-white truncate">
                Consulta rápida
              </h2>
              <p className="text-xs text-[#6B7280] dark:text-slate-400 truncate">
                {empresaNome || 'Dados ao vivo da empresa ativa'}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar painel"
            className="w-8 h-8 rounded-lg hover:bg-[#F3F4F6] dark:hover:bg-slate-800 text-[#6B7280] hover:text-[#111827] dark:hover:text-white inline-flex items-center justify-center cursor-pointer transition-colors"
          >
            <X className="w-4 h-4" strokeWidth={1.75} />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void executeQuery(input);
            }}
            className="rounded-xl border border-[#E5E7EB] dark:border-slate-700 bg-white dark:bg-slate-900 p-3 flex flex-col justify-between min-h-[104px] focus-within:border-[#0052FF] transition-colors"
          >
            <textarea
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  void executeQuery(input);
                }
              }}
              rows={2}
              placeholder="Pergunte sobre vencimentos, atrasados, saldo ou resumo da semana..."
              className="w-full resize-none border-0 bg-transparent text-[14px] text-[#0F172A] dark:text-white placeholder:text-[#9CA3AF] focus:outline-none"
            />
            <div className="flex items-center justify-end pt-2">
              <button
                type="submit"
                disabled={!input.trim() || loading}
                aria-label="Consultar"
                className={`w-8 h-8 rounded-lg inline-flex items-center justify-center transition-colors cursor-pointer ${
                  input.trim()
                    ? 'bg-[#0052FF] text-white hover:bg-[#0041CC]'
                    : 'bg-[#F3F4F6] dark:bg-slate-800 text-[#9CA3AF]'
                } disabled:cursor-not-allowed`}
              >
                <ArrowUp className="w-4 h-4" strokeWidth={1.75} />
              </button>
            </div>
          </form>

          <div className="flex flex-wrap gap-2">
            {QUICK_SHORTCUTS.map((label) => (
              <button
                key={label}
                type="button"
                onClick={() => void executeQuery(label)}
                className="rounded-full border border-[#E5E7EB] dark:border-slate-700 bg-white dark:bg-slate-800 px-3.5 py-1.5 text-[13px] font-medium text-[#374151] dark:text-slate-200 hover:bg-[#F9FAFB] dark:hover:bg-slate-700 transition-colors cursor-pointer"
              >
                {label}
              </button>
            ))}
          </div>

          {loading && !result && (
            <div className="rounded-2xl border border-[#E5E7EB] dark:border-slate-700 p-5 text-sm text-[#6B7280] flex items-center gap-2.5">
              <div className="w-4 h-4 border-2 border-[#0052FF] border-t-transparent rounded-full animate-spin" />
              <span>Consultando dados da empresa...</span>
            </div>
          )}

          {result && (
            <div className="rounded-2xl border border-[#E5E7EB] dark:border-slate-700 bg-white dark:bg-slate-900 p-5 space-y-4">
              <div className="space-y-1">
                <h3 className="text-[15px] font-semibold text-[#0F172A] dark:text-white">
                  {result.title}
                </h3>
                <p className="text-[13px] text-[#6B7280] dark:text-slate-400 leading-relaxed">
                  {result.summary}
                </p>
              </div>

              {result.highlightValue && (
                <div className="pt-2 pb-3 border-b border-[#F3F4F6] dark:border-slate-800">
                  <p className="text-xs text-[#6B7280] dark:text-slate-400">
                    {result.highlightLabel}
                  </p>
                  <p className="text-[28px] font-semibold tracking-tight text-[#0F172A] dark:text-white tabular-nums mt-0.5">
                    {result.highlightValue}
                  </p>
                </div>
              )}

              {result.rows.length > 0 && (
                <div className="divide-y divide-[#F3F4F6] dark:divide-slate-800">
                  {result.rows.map((row, idx) => (
                    <div
                      key={`${row.label}-${idx}`}
                      className="py-2.5 flex items-center justify-between gap-3"
                    >
                      <div className="min-w-0">
                        <p className="text-[13px] font-medium text-[#111827] dark:text-slate-100 truncate">
                          {row.label}
                        </p>
                        {row.sublabel && (
                          <p className="text-xs text-[#6B7280] dark:text-slate-400 truncate">
                            {row.sublabel}
                          </p>
                        )}
                      </div>
                      <span
                        className={`text-[13px] font-semibold tabular-nums shrink-0 ${
                          row.tone === 'danger'
                            ? 'text-[#DC2626]'
                            : row.tone === 'warning'
                              ? 'text-[#D97706]'
                              : row.tone === 'success'
                                ? 'text-[#16A34A]'
                                : row.tone === 'primary'
                                  ? 'text-[#0052FF]'
                                  : 'text-[#0F172A] dark:text-white'
                        }`}
                      >
                        {row.value}
                      </span>
                    </div>
                  ))}
                </div>
              )}

              {result.actionLabel && result.actionTarget && (
                <button
                  type="button"
                  onClick={() => {
                    onNavigateTarget(result.actionTarget!);
                    onClose();
                  }}
                  className="w-full h-9 rounded-lg border border-[#E5E7EB] dark:border-slate-700 hover:bg-[#F9FAFB] dark:hover:bg-slate-800 text-[13px] font-medium text-[#111827] dark:text-white inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
                >
                  <span>{result.actionLabel}</span>
                  <ArrowRight className="w-4 h-4" strokeWidth={1.75} />
                </button>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
