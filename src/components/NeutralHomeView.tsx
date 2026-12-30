import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  ArrowUp,
  ChevronDown,
  MoreVertical,
  RefreshCw,
  X,
} from 'lucide-react';
import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  fetchHomeOverviewData,
  HomeCommandResult,
  HomeOverviewData,
  runHomeCommand,
} from '../lib/homeOverviewApi';
import { formatBRL } from '../lib/format';
import { UsuarioEquipe } from '../types/gema';

const COMMAND_SHORTCUTS = [
  'O que vence hoje?',
  'Contas atrasadas',
  'Saldo das contas',
  'Resumo da semana',
] as const;

type BalanceViewMode = 'saldos' | 'resumo_dia' | 'a_receber';
type CashflowRange = 7 | 14 | 30;

interface NeutralHomeViewProps {
  currentUser: UsuarioEquipe;
  empresaId: string | null | undefined;
  empresaNome?: string | null;
  refreshTrigger?: number;
  canSeeFinance: boolean;
  canSeeOrders: boolean;
  canSeeDashboard?: boolean;
  onNavigateTarget: (target: NonNullable<HomeCommandResult['actionTarget']>) => void;
  onOpenStartupSettings?: () => void;
}

function getDynamicGreeting(): string {
  const hour = new Date().getHours();
  if (hour >= 5 && hour < 12) return 'Bom dia';
  if (hour >= 12 && hour < 18) return 'Boa tarde';
  return 'Boa noite';
}

interface TaskDonutProps {
  label: string;
  count: number;
  totalRef: number;
  accentColor: string;
  onClick?: () => void;
}

const TaskDonut: React.FC<TaskDonutProps> = ({
  label,
  count,
  totalRef,
  accentColor,
  onClick,
}) => {
  const size = 68;
  const stroke = 7;
  const radius = (size - stroke) / 2;
  const circumference = 2 * Math.PI * radius;
  const ratio = count > 0 ? Math.max(0.12, Math.min(1, count / Math.max(1, totalRef))) : 0;
  const dashOffset = circumference * (1 - ratio);

  return (
    <button
      type="button"
      onClick={onClick}
      className="group flex flex-col items-center text-center gap-2 focus:outline-none cursor-pointer"
    >
      <div className="relative w-[68px] h-[68px] flex items-center justify-center transition-transform duration-150 group-hover:scale-[1.03]">
        <svg
          width={size}
          height={size}
          viewBox={`0 0 ${size} ${size}`}
          className="-rotate-90"
          aria-hidden="true"
        >
          <circle
            cx={size / 2}
            cy={size / 2}
            r={radius}
            fill="none"
            stroke="#E5E7EB"
            strokeWidth={stroke}
            className="dark:stroke-slate-700"
          />
          {count > 0 && (
            <circle
              cx={size / 2}
              cy={size / 2}
              r={radius}
              fill="none"
              stroke={accentColor}
              strokeWidth={stroke}
              strokeLinecap="round"
              strokeDasharray={circumference}
              strokeDashoffset={dashOffset}
              className="transition-all duration-300"
            />
          )}
        </svg>
        <span className="absolute inset-0 flex items-center justify-center text-[17px] font-semibold text-[#0F172A] dark:text-white tabular-nums">
          {count}
        </span>
      </div>
      <span className="text-[12px] leading-tight text-[#4B5563] dark:text-slate-400 group-hover:text-[#0F172A] dark:group-hover:text-white transition-colors">
        {label}
      </span>
    </button>
  );
};

export const NeutralHomeView: React.FC<NeutralHomeViewProps> = ({
  currentUser,
  empresaId,
  refreshTrigger = 0,
  canSeeFinance,
  canSeeOrders,
  canSeeDashboard = false,
  onNavigateTarget,
  onOpenStartupSettings,
}) => {
  const firstName =
    String(currentUser.nome || 'Equipe').trim().split(/\s+/)[0] || 'Equipe';
  const greeting = useMemo(() => getDynamicGreeting(), []);

  const [data, setData] = useState<HomeOverviewData | null>(null);
  const [loading, setLoading] = useState(true);
  const [commandInput, setCommandInput] = useState('');
  const [commandResult, setCommandResult] = useState<HomeCommandResult | null>(null);

  const [balanceMode, setBalanceMode] = useState<BalanceViewMode>('saldos');
  const [isBalanceMenuOpen, setIsBalanceMenuOpen] = useState(false);
  const [isCardMoreOpen, setIsCardMoreOpen] = useState(false);

  const [cashflowRange, setCashflowRange] = useState<CashflowRange>(14);
  const [isRangeMenuOpen, setIsRangeMenuOpen] = useState(false);

  const balanceMenuRef = useRef<HTMLDivElement | null>(null);
  const cardMoreRef = useRef<HTMLDivElement | null>(null);
  const rangeMenuRef = useRef<HTMLDivElement | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetchHomeOverviewData({
        empresaId,
        currentUser,
        canSeeFinance,
        canSeeOrders,
      });
      setData(res);
    } finally {
      setLoading(false);
    }
  }, [empresaId, currentUser, canSeeFinance, canSeeOrders]);

  useEffect(() => {
    void loadData();
  }, [loadData, refreshTrigger]);

  useEffect(() => {
    if (!isBalanceMenuOpen && !isCardMoreOpen && !isRangeMenuOpen) return;
    const handleOutside = (e: MouseEvent) => {
      const t = e.target as Node;
      if (isBalanceMenuOpen && balanceMenuRef.current && !balanceMenuRef.current.contains(t)) {
        setIsBalanceMenuOpen(false);
      }
      if (isCardMoreOpen && cardMoreRef.current && !cardMoreRef.current.contains(t)) {
        setIsCardMoreOpen(false);
      }
      if (isRangeMenuOpen && rangeMenuRef.current && !rangeMenuRef.current.contains(t)) {
        setIsRangeMenuOpen(false);
      }
    };
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setIsBalanceMenuOpen(false);
        setIsCardMoreOpen(false);
        setIsRangeMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleEsc);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleEsc);
    };
  }, [isBalanceMenuOpen, isCardMoreOpen, isRangeMenuOpen]);

  const handleRunCommand = useCallback(
    async (raw: string) => {
      const query = raw.trim();
      if (!query) return;
      setCommandInput(query);
      let snapshot = data;
      if (!snapshot) {
        snapshot = await fetchHomeOverviewData({
          empresaId,
          currentUser,
          canSeeFinance,
          canSeeOrders,
        });
        setData(snapshot);
      }
      setCommandResult(runHomeCommand(query, snapshot));
    },
    [data, empresaId, currentUser, canSeeFinance, canSeeOrders]
  );

  const chartData = useMemo(() => {
    const all = data?.cashflow30d || [];
    return all.slice(-cashflowRange);
  }, [data, cashflowRange]);

  const chartTotal = useMemo(() => {
    return chartData.reduce((sum, p) => sum + p.saldo, 0);
  }, [chartData]);

  const balanceConfig = useMemo(() => {
    if (!data) {
      return {
        title: 'Saldo das contas',
        total: formatBRL(0),
        rows: [
          { label: 'Mercadorias', value: formatBRL(0) },
          { label: 'Entregas', value: formatBRL(0) },
          { label: 'A receber', value: formatBRL(0) },
        ],
      };
    }

    if (!data.hasFinanceAccess) {
      return {
        title: 'Resumo do dia',
        total: formatBRL(data.hoje.pedidosValor),
        rows: [
          { label: 'Pedidos hoje', value: String(data.hoje.pedidosQtd) },
          { label: 'Em análise', value: String(data.hoje.pedidosEmAnaliseQtd) },
          {
            label: 'Na semana',
            value: `${data.semana.pedidosQtd} · ${formatBRL(data.semana.pedidosValor)}`,
          },
        ],
      };
    }

    if (balanceMode === 'resumo_dia') {
      return {
        title: 'Resumo do dia',
        total: formatBRL(data.hoje.saldoLiquido),
        rows: [
          { label: 'Entradas hoje', value: formatBRL(data.hoje.entradas) },
          { label: 'Saídas hoje', value: formatBRL(data.hoje.saidas) },
          {
            label: 'Pedidos hoje',
            value: `${data.hoje.pedidosQtd} · ${formatBRL(data.hoje.pedidosValor)}`,
          },
        ],
      };
    }

    if (balanceMode === 'a_receber') {
      const totalVencido = data.atrasados.reduce((s, i) => s + i.valorAberto, 0);
      const totalVenceHoje = data.venceHoje.reduce((s, i) => s + i.valorAberto, 0);
      return {
        title: 'A receber',
        total: formatBRL(data.saldos.totalAReceber),
        rows: [
          { label: 'Vence hoje', value: formatBRL(totalVenceHoje) },
          { label: 'Em atraso', value: formatBRL(totalVencido) },
          { label: 'Valor em estoque', value: formatBRL(data.saldos.valorEstoque) },
        ],
      };
    }

    return {
      title: 'Saldo das contas',
      total: formatBRL(data.saldos.resultadoTotal),
      rows: [
        { label: 'Mercadorias', value: formatBRL(data.saldos.saldoMercadorias) },
        { label: 'Entregas', value: formatBRL(data.saldos.saldoEntregas) },
        { label: 'A receber (Fiado)', value: formatBRL(data.saldos.totalAReceber) },
      ],
    };
  }, [data, balanceMode]);

  const tarefas = data?.tarefas || {
    conciliacaoBancaria: 0,
    caixaDeEntrada: 0,
    contasAPagar: 0,
    contasAReceber: 0,
    atrasados: 0,
    total: 0,
  };

  const donutRef = Math.max(1, tarefas.total);

  return (
    <div className="w-full max-w-[1160px] mx-auto px-1 sm:px-2 pt-8 sm:pt-12 pb-10 space-y-10 sm:space-y-12">
      {/* Bloco Central: Saudação + Command Bar + 4 Pills */}
      <section className="flex flex-col items-center space-y-5">
        <h1 className="text-[24px] sm:text-[26px] leading-tight font-medium tracking-[-0.02em] text-[#0F172A] dark:text-white text-center text-balance">
          {greeting}, {firstName}
        </h1>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            void handleRunCommand(commandInput);
          }}
          className="max-w-[740px] w-full mx-auto rounded-xl border border-[#E5E7EB] dark:border-slate-700 bg-white dark:bg-slate-900 min-h-[104px] px-4 py-3.5 flex flex-col justify-between focus-within:border-[#0052FF] focus-within:ring-2 focus-within:ring-[#0052FF]/10 transition-all"
        >
          <textarea
            value={commandInput}
            onChange={(e) => setCommandInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                void handleRunCommand(commandInput);
              }
            }}
            rows={2}
            placeholder="Pergunte algo sobre vencimentos, atrasados, saldo das contas ou resumo da semana..."
            className="w-full resize-none border-0 bg-transparent text-[14px] sm:text-[15px] leading-relaxed text-[#0F172A] dark:text-white placeholder:text-[#9CA3AF] focus:outline-none"
          />

          <div className="flex items-center justify-end pt-2">
            <button
              type="submit"
              disabled={!commandInput.trim()}
              aria-label="Enviar consulta"
              className={`w-8 h-8 rounded-lg inline-flex items-center justify-center transition-colors cursor-pointer ${
                commandInput.trim()
                  ? 'bg-[#0052FF] text-white hover:bg-[#0041CC]'
                  : 'bg-[#F3F4F6] dark:bg-slate-800 text-[#9CA3AF]'
              } disabled:cursor-not-allowed`}
            >
              <ArrowUp className="w-4 h-4" strokeWidth={1.75} />
            </button>
          </div>
        </form>

        <div className="flex flex-wrap items-center justify-center gap-2 max-w-[740px]">
          {COMMAND_SHORTCUTS.map((label) => {
            const isSelected = commandResult?.query === label;
            return (
              <button
                key={label}
                type="button"
                onClick={() => void handleRunCommand(label)}
                className={`rounded-full border px-4 py-1.5 text-[13px] font-medium transition-colors cursor-pointer whitespace-nowrap ${
                  isSelected
                    ? 'border-[#0052FF] bg-[#EFF4FF] text-[#0052FF] dark:bg-blue-950/60 dark:text-blue-300'
                    : 'border-[#E5E7EB] dark:border-slate-700 bg-white dark:bg-slate-900 text-[#374151] dark:text-slate-300 hover:bg-[#F9FAFB] dark:hover:bg-slate-800'
                }`}
              >
                {label}
              </button>
            );
          })}
        </div>

        {/* Resposta real da consulta (exibida apenas após pergunta ou clique num atalho) */}
        {commandResult && (
          <div className="max-w-[740px] w-full mx-auto rounded-2xl border border-[#E5E7EB] dark:border-slate-700 bg-white dark:bg-slate-900 p-5 space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div className="space-y-1 min-w-0">
                <h2 className="text-[15px] font-semibold text-[#0F172A] dark:text-white">
                  {commandResult.title}
                </h2>
                <p className="text-[13px] text-[#6B7280] dark:text-slate-400">
                  {commandResult.summary}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setCommandResult(null)}
                aria-label="Fechar resultado"
                className="w-7 h-7 rounded-lg hover:bg-[#F3F4F6] dark:hover:bg-slate-800 text-[#6B7280] inline-flex items-center justify-center shrink-0 cursor-pointer"
              >
                <X className="w-4 h-4" strokeWidth={1.75} />
              </button>
            </div>

            {commandResult.highlightValue && (
              <div className="pb-3 border-b border-[#F3F4F6] dark:border-slate-800">
                <p className="text-xs text-[#6B7280] dark:text-slate-400">
                  {commandResult.highlightLabel}
                </p>
                <p className="text-[28px] font-semibold tracking-tight text-[#0F172A] dark:text-white tabular-nums mt-0.5">
                  {commandResult.highlightValue}
                </p>
              </div>
            )}

            {commandResult.rows.length > 0 && (
              <div className="divide-y divide-[#F3F4F6] dark:divide-slate-800">
                {commandResult.rows.map((row, idx) => (
                  <div
                    key={`${row.label}-${idx}`}
                    className="py-2.5 flex items-center justify-between gap-4"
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

            {commandResult.actionLabel && commandResult.actionTarget && (
              <div className="pt-1 flex justify-end">
                <button
                  type="button"
                  onClick={() => onNavigateTarget(commandResult.actionTarget!)}
                  className="inline-flex items-center gap-1.5 text-[13px] font-medium text-[#0052FF] hover:text-[#0041CC] cursor-pointer"
                >
                  <span>{commandResult.actionLabel}</span>
                  <ArrowRight className="w-4 h-4" strokeWidth={1.75} />
                </button>
              </div>
            )}
          </div>
        )}
      </section>

      {/* Grid de 3 Cards do Dashboard */}
      <section className="grid grid-cols-1 md:grid-cols-3 gap-5">
        {/* Card 1 — Saldo / Resumo do dia */}
        <div className="bg-white dark:bg-slate-900 border border-[#E5E7EB] dark:border-slate-700 rounded-2xl p-5 flex flex-col justify-between min-h-[268px]">
          <div className="space-y-4">
            <div className="flex items-center justify-between gap-2">
              <div className="relative" ref={balanceMenuRef}>
                <button
                  type="button"
                  onClick={() => setIsBalanceMenuOpen((v) => !v)}
                  className="inline-flex items-center gap-1.5 text-[14px] font-medium text-[#374151] dark:text-slate-200 hover:text-[#0F172A] dark:hover:text-white cursor-pointer"
                >
                  <span>{balanceConfig.title}</span>
                  <ChevronDown
                    className={`w-4 h-4 text-[#6B7280] transition-transform ${
                      isBalanceMenuOpen ? 'rotate-180' : ''
                    }`}
                    strokeWidth={1.75}
                  />
                </button>

                {isBalanceMenuOpen && (
                  <div className="absolute left-0 top-full mt-1.5 w-48 rounded-xl bg-white dark:bg-slate-800 border border-[#E5E7EB] dark:border-slate-700 shadow-lg py-1 z-20">
                    {(
                      [
                        { id: 'saldos', label: 'Saldo das contas' },
                        { id: 'resumo_dia', label: 'Resumo do dia' },
                        { id: 'a_receber', label: 'A receber' },
                      ] as const
                    ).map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => {
                          setBalanceMode(opt.id);
                          setIsBalanceMenuOpen(false);
                        }}
                        className={`w-full px-3.5 py-2 text-left text-[13px] transition-colors cursor-pointer ${
                          balanceMode === opt.id
                            ? 'bg-[#F3F4F6] dark:bg-slate-700 text-[#0F172A] dark:text-white font-medium'
                            : 'text-[#374151] dark:text-slate-300 hover:bg-[#F9FAFB] dark:hover:bg-slate-700/60'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <div className="relative" ref={cardMoreRef}>
                <button
                  type="button"
                  onClick={() => setIsCardMoreOpen((v) => !v)}
                  aria-label="Mais opções"
                  className="w-7 h-7 rounded-lg hover:bg-[#F3F4F6] dark:hover:bg-slate-800 text-[#6B7280] hover:text-[#111827] dark:hover:text-white inline-flex items-center justify-center cursor-pointer transition-colors"
                >
                  <MoreVertical className="w-4 h-4" strokeWidth={1.75} />
                </button>

                {isCardMoreOpen && (
                  <div className="absolute right-0 top-full mt-1.5 w-48 rounded-xl bg-white dark:bg-slate-800 border border-[#E5E7EB] dark:border-slate-700 shadow-lg py-1 z-20">
                    {canSeeFinance && (
                      <button
                        type="button"
                        onClick={() => {
                          setIsCardMoreOpen(false);
                          onNavigateTarget('financeiro');
                        }}
                        className="w-full px-3.5 py-2 text-left text-[13px] text-[#374151] dark:text-slate-200 hover:bg-[#F9FAFB] dark:hover:bg-slate-700/60 cursor-pointer"
                      >
                        Ver extrato financeiro
                      </button>
                    )}
                    {canSeeDashboard && (
                      <button
                        type="button"
                        onClick={() => {
                          setIsCardMoreOpen(false);
                          onNavigateTarget('painel');
                        }}
                        className="w-full px-3.5 py-2 text-left text-[13px] text-[#374151] dark:text-slate-200 hover:bg-[#F9FAFB] dark:hover:bg-slate-700/60 cursor-pointer"
                      >
                        Abrir painel de vendas
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        setIsCardMoreOpen(false);
                        void loadData();
                      }}
                      className="w-full px-3.5 py-2 text-left text-[13px] text-[#374151] dark:text-slate-200 hover:bg-[#F9FAFB] dark:hover:bg-slate-700/60 inline-flex items-center gap-2 cursor-pointer"
                    >
                      <RefreshCw className="w-3.5 h-3.5" strokeWidth={1.75} />
                      <span>Atualizar dados</span>
                    </button>
                    {onOpenStartupSettings && (
                      <button
                        type="button"
                        onClick={() => {
                          setIsCardMoreOpen(false);
                          onOpenStartupSettings();
                        }}
                        className="w-full px-3.5 py-2 text-left text-[13px] text-[#374151] dark:text-slate-200 hover:bg-[#F9FAFB] dark:hover:bg-slate-700/60 cursor-pointer"
                      >
                        Definir tela inicial
                      </button>
                    )}
                  </div>
                )}
              </div>
            </div>

            {loading ? (
              <div className="space-y-3 pt-1 animate-pulse">
                <div className="h-9 w-40 rounded-lg bg-[#F3F4F6] dark:bg-slate-800" />
                <div className="space-y-2.5 pt-3">
                  <div className="h-4 w-full rounded bg-[#F3F4F6] dark:bg-slate-800" />
                  <div className="h-4 w-5/6 rounded bg-[#F3F4F6] dark:bg-slate-800" />
                  <div className="h-4 w-4/5 rounded bg-[#F3F4F6] dark:bg-slate-800" />
                </div>
              </div>
            ) : (
              <div>
                <p className="text-[28px] lg:text-[30px] leading-tight font-semibold tracking-[-0.02em] text-[#0F172A] dark:text-white tabular-nums">
                  {balanceConfig.total}
                </p>

                <div className="mt-5 divide-y divide-[#F3F4F6] dark:divide-slate-800">
                  {balanceConfig.rows.map((row) => (
                    <div
                      key={row.label}
                      className="py-2.5 flex items-center justify-between gap-3 text-[13px]"
                    >
                      <span className="text-[#6B7280] dark:text-slate-400 truncate">
                        {row.label}
                      </span>
                      <span className="font-medium text-[#111827] dark:text-slate-100 tabular-nums shrink-0">
                        {row.value}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Card 2 — Tarefas (contador grande + 5 donuts 3x2) */}
        <div className="bg-white dark:bg-slate-900 border border-[#E5E7EB] dark:border-slate-700 rounded-2xl p-5 flex flex-col justify-between min-h-[268px]">
          <div className="space-y-4">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-[14px] font-medium text-[#374151] dark:text-slate-200">
                Tarefas
              </h2>
            </div>

            {loading ? (
              <div className="space-y-5 animate-pulse">
                <div className="h-8 w-44 rounded-lg bg-[#F3F4F6] dark:bg-slate-800" />
                <div className="grid grid-cols-3 gap-4 pt-1">
                  {Array.from({ length: 5 }).map((_, i) => (
                    <div key={i} className="flex flex-col items-center gap-2">
                      <div className="w-[64px] h-[64px] rounded-full bg-[#F3F4F6] dark:bg-slate-800" />
                      <div className="h-3 w-16 rounded bg-[#F3F4F6] dark:bg-slate-800" />
                    </div>
                  ))}
                </div>
              </div>
            ) : (
              <>
                <p className="text-[28px] lg:text-[30px] leading-tight font-semibold tracking-[-0.02em] text-[#0F172A] dark:text-white tabular-nums">
                  {tarefas.total}{' '}
                  <span className="text-[15px] font-normal text-[#6B7280] dark:text-slate-400">
                    {tarefas.total === 1 ? 'tarefa no total' : 'tarefas no total'}
                  </span>
                </p>

                <div className="grid grid-cols-3 gap-x-2 gap-y-4 pt-1">
                  <TaskDonut
                    label="Conciliação bancária"
                    count={tarefas.conciliacaoBancaria}
                    totalRef={donutRef}
                    accentColor="#0052FF"
                    onClick={() => onNavigateTarget(canSeeFinance ? 'financeiro' : 'pedidos')}
                  />
                  <TaskDonut
                    label="Caixa de entrada"
                    count={tarefas.caixaDeEntrada}
                    totalRef={donutRef}
                    accentColor="#0052FF"
                    onClick={() => onNavigateTarget('pedidos_analise')}
                  />
                  <TaskDonut
                    label="Contas a pagar"
                    count={tarefas.contasAPagar}
                    totalRef={donutRef}
                    accentColor="#F59E0B"
                    onClick={() =>
                      onNavigateTarget(canSeeFinance ? 'financeiro_vendedores' : 'pedidos')
                    }
                  />
                  <TaskDonut
                    label="Contas a receber"
                    count={tarefas.contasAReceber}
                    totalRef={donutRef}
                    accentColor="#16A34A"
                    onClick={() =>
                      onNavigateTarget(canSeeFinance ? 'financeiro_crediario' : 'pedidos')
                    }
                  />
                  <TaskDonut
                    label="Atrasados"
                    count={tarefas.atrasados}
                    totalRef={donutRef}
                    accentColor="#DC2626"
                    onClick={() =>
                      onNavigateTarget(canSeeFinance ? 'financeiro_fiado' : 'pedidos')
                    }
                  />
                </div>
              </>
            )}
          </div>
        </div>

        {/* Card 3 — Fluxo de caixa diário (Recharts) */}
        <div className="bg-white dark:bg-slate-900 border border-[#E5E7EB] dark:border-slate-700 rounded-2xl p-5 flex flex-col justify-between min-h-[268px]">
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-[14px] font-medium text-[#374151] dark:text-slate-200">
                Fluxo de caixa diário
              </h2>

              <div className="relative" ref={rangeMenuRef}>
                <button
                  type="button"
                  onClick={() => setIsRangeMenuOpen((v) => !v)}
                  className="inline-flex items-center gap-1 text-[12px] font-medium text-[#6B7280] dark:text-slate-400 hover:text-[#111827] dark:hover:text-white cursor-pointer"
                >
                  <span>{cashflowRange} dias</span>
                  <ChevronDown
                    className={`w-3.5 h-3.5 transition-transform ${
                      isRangeMenuOpen ? 'rotate-180' : ''
                    }`}
                    strokeWidth={1.75}
                  />
                </button>

                {isRangeMenuOpen && (
                  <div className="absolute right-0 top-full mt-1.5 w-32 rounded-xl bg-white dark:bg-slate-800 border border-[#E5E7EB] dark:border-slate-700 shadow-lg py-1 z-20">
                    {([7, 14, 30] as const).map((days) => (
                      <button
                        key={days}
                        type="button"
                        onClick={() => {
                          setCashflowRange(days);
                          setIsRangeMenuOpen(false);
                        }}
                        className={`w-full px-3 py-1.5 text-left text-[13px] cursor-pointer ${
                          cashflowRange === days
                            ? 'bg-[#F3F4F6] dark:bg-slate-700 text-[#0F172A] dark:text-white font-medium'
                            : 'text-[#374151] dark:text-slate-300 hover:bg-[#F9FAFB] dark:hover:bg-slate-700/60'
                        }`}
                      >
                        Últimos {days} dias
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>

            {loading ? (
              <div className="space-y-4 animate-pulse pt-2">
                <div className="h-8 w-36 rounded-lg bg-[#F3F4F6] dark:bg-slate-800" />
                <div className="h-[160px] w-full rounded-xl bg-[#F3F4F6] dark:bg-slate-800" />
              </div>
            ) : (
              <>
                <p className="text-[28px] lg:text-[30px] leading-tight font-semibold tracking-[-0.02em] text-[#0F172A] dark:text-white tabular-nums">
                  {formatBRL(chartTotal)}
                </p>

                <div className="h-[168px] w-full pt-2">
                  <ResponsiveContainer width="100%" height="100%">
                    <AreaChart
                      data={chartData}
                      margin={{ top: 6, right: 6, left: 6, bottom: 0 }}
                    >
                      <defs>
                        <linearGradient id="lojakiCashflowFill" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="0%" stopColor="rgba(0, 82, 255, 0.15)" stopOpacity={1} />
                          <stop offset="100%" stopColor="rgba(0, 82, 255, 0)" stopOpacity={0} />
                        </linearGradient>
                      </defs>
                      <CartesianGrid
                        strokeDasharray="3 3"
                        vertical={false}
                        stroke="#F3F4F6"
                      />
                      <XAxis
                        dataKey="label"
                        axisLine={false}
                        tickLine={false}
                        tick={{ fontSize: 11, fill: '#9CA3AF' }}
                        interval="preserveStartEnd"
                        minTickGap={22}
                      />
                      <YAxis hide domain={['auto', 'auto']} />
                      <Tooltip
                        formatter={(value: unknown) => [
                          formatBRL(Number(value) || 0),
                          'Saldo do dia',
                        ]}
                        labelFormatter={(label) => `Dia ${label}`}
                        contentStyle={{
                          borderRadius: '10px',
                          border: '1px solid #E5E7EB',
                          fontSize: '12px',
                          fontVariantNumeric: 'tabular-nums',
                          boxShadow: '0 4px 12px rgba(15, 23, 42, 0.08)',
                        }}
                      />
                      <Area
                        type="monotone"
                        dataKey="saldo"
                        stroke="#0052FF"
                        strokeWidth={2}
                        fill="url(#lojakiCashflowFill)"
                        dot={false}
                        activeDot={{ r: 4, fill: '#0052FF', stroke: '#FFFFFF', strokeWidth: 2 }}
                      />
                    </AreaChart>
                  </ResponsiveContainer>
                </div>
              </>
            )}
          </div>
        </div>
      </section>
    </div>
  );
};
