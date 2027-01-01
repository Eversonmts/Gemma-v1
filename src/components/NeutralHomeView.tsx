import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  ArrowUp,
  CalendarClock,
  ChevronLeft,
  ChevronRight,
  Package,
  RefreshCw,
  SlidersHorizontal,
  TrendingUp,
  Wallet,
  X,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  fetchHomeOverviewData,
  HomeCommandResult,
  HomeMonthlyDayPoint,
  HomeOverviewData,
  runHomeCommand,
} from '../lib/homeOverviewApi';
import { formatarDataBR, formatBRL, getHojeLocalISO } from '../lib/format';
import { ensureAuthenticatedSession } from '../lib/supabase';
import { UsuarioEquipe } from '../types/gema';

const COMMAND_SHORTCUTS = [
  'Resumo do dia',
  'Pendentes da semana',
] as const;

type ChartMetric = 'valorVendido' | 'dinheiroRecebido' | 'qtdProdutosKits';
type QuickPanelMode = 'resumo_dia' | 'pendentes_semana' | null;

interface HomeWidgetPrefs {
  showCommandBar: boolean;
  showQuickActions: boolean;
  showMonthlyMetrics: boolean;
  showDailyChart: boolean;
  showWeekPending: boolean;
}

const DEFAULT_HOME_PREFS: HomeWidgetPrefs = {
  showCommandBar: true,
  showQuickActions: true,
  showMonthlyMetrics: true,
  showDailyChart: true,
  showWeekPending: true,
};

function getHomePrefsStorageKey(empresaId: string | null | undefined): string {
  return `lojaki_home_prefs_${empresaId || 'default'}`;
}

function loadHomePrefs(empresaId: string | null | undefined): HomeWidgetPrefs {
  if (typeof window === 'undefined') return DEFAULT_HOME_PREFS;
  try {
    const raw = window.localStorage.getItem(getHomePrefsStorageKey(empresaId));
    if (!raw) return DEFAULT_HOME_PREFS;
    const parsed = JSON.parse(raw) as Partial<HomeWidgetPrefs>;
    return {
      showCommandBar:
        typeof parsed.showCommandBar === 'boolean'
          ? parsed.showCommandBar
          : DEFAULT_HOME_PREFS.showCommandBar,
      showQuickActions:
        typeof parsed.showQuickActions === 'boolean'
          ? parsed.showQuickActions
          : DEFAULT_HOME_PREFS.showQuickActions,
      showMonthlyMetrics:
        typeof parsed.showMonthlyMetrics === 'boolean'
          ? parsed.showMonthlyMetrics
          : DEFAULT_HOME_PREFS.showMonthlyMetrics,
      showDailyChart:
        typeof parsed.showDailyChart === 'boolean'
          ? parsed.showDailyChart
          : DEFAULT_HOME_PREFS.showDailyChart,
      showWeekPending:
        typeof parsed.showWeekPending === 'boolean'
          ? parsed.showWeekPending
          : DEFAULT_HOME_PREFS.showWeekPending,
    };
  } catch {
    return DEFAULT_HOME_PREFS;
  }
}

function saveHomePrefs(
  empresaId: string | null | undefined,
  prefs: HomeWidgetPrefs
): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(
      getHomePrefsStorageKey(empresaId),
      JSON.stringify(prefs)
    );
  } catch {
    // ignore storage quota errors
  }
}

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

function formatStatusLabel(status: string): { text: string; className: string } {
  switch (status) {
    case 'em_analise':
    case 'analise':
      return {
        text: 'Em análise',
        className:
          'bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-800/60',
      };
    case 'em_rota':
    case 'proxima':
      return {
        text: 'Em rota',
        className:
          'bg-blue-50 text-blue-700 border-blue-200 dark:bg-blue-950/40 dark:text-blue-300 dark:border-blue-800/60',
      };
    case 'remarcar':
      return {
        text: 'Remarcar',
        className:
          'bg-orange-50 text-orange-700 border-orange-200 dark:bg-orange-950/40 dark:text-orange-300 dark:border-orange-800/60',
      };
    default:
      return {
        text: 'Pendente',
        className:
          'bg-slate-100 text-slate-700 border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700',
      };
  }
}

const PREF_ITEMS: Array<{ key: keyof HomeWidgetPrefs; label: string; desc: string }> = [
  {
    key: 'showQuickActions',
    label: 'Ações rápidas',
    desc: 'Botões "Resumo do dia" e "Pendentes da semana"',
  },
  {
    key: 'showMonthlyMetrics',
    label: 'Métricas do mês',
    desc: 'Valor vendido, dinheiro recebido e produtos/kits',
  },
  {
    key: 'showDailyChart',
    label: 'Gráfico diário de vendas',
    desc: 'Barras por dia do mês com resumo ao clicar',
  },
  {
    key: 'showWeekPending',
    label: 'Pendentes da semana',
    desc: 'Lista resumida dos pedidos em aberto',
  },
  {
    key: 'showCommandBar',
    label: 'Busca rápida',
    desc: 'Campo para consultas rápidas na Início',
  },
];

export const NeutralHomeView: React.FC<NeutralHomeViewProps> = ({
  currentUser,
  empresaId,
  empresaNome,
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

  const [prefs, setPrefs] = useState<HomeWidgetPrefs>(() => loadHomePrefs(empresaId));
  const [isConfigOpen, setIsConfigOpen] = useState(false);

  const [chartMetric, setChartMetric] = useState<ChartMetric>('valorVendido');
  const [targetMonth, setTargetMonth] = useState<string>(() =>
    getHojeLocalISO().slice(0, 7)
  );
  const [selectedDayISO, setSelectedDayISO] = useState<string>('');
  const [activeQuickPanel, setActiveQuickPanel] = useState<QuickPanelMode>(null);

  useEffect(() => {
    setPrefs(loadHomePrefs(empresaId));
  }, [empresaId]);

  const togglePref = useCallback(
    (key: keyof HomeWidgetPrefs) => {
      setPrefs((prev) => {
        const next: HomeWidgetPrefs = { ...prev, [key]: !prev[key] };
        saveHomePrefs(empresaId, next);
        return next;
      });
    },
    [empresaId]
  );

  const handleResetPrefs = useCallback(() => {
    setPrefs(DEFAULT_HOME_PREFS);
    saveHomePrefs(empresaId, DEFAULT_HOME_PREFS);
  }, [empresaId]);

  const handleStepMonth = useCallback((delta: number) => {
    setTargetMonth((prev) => {
      const [yStr, mStr] = prev.split('-');
      const d = new Date(Number(yStr) || new Date().getFullYear(), (Number(mStr) || 1) - 1 + delta, 1);
      const nextY = d.getFullYear();
      const nextM = String(d.getMonth() + 1).padStart(2, '0');
      return `${nextY}-${nextM}`;
    });
  }, []);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const validSession = await ensureAuthenticatedSession({ notifyOnExpire: true });
      if (!validSession) {
        setData(null);
        setLoading(false);
        return;
      }
      const res = await fetchHomeOverviewData({
        empresaId,
        currentUser,
        canSeeFinance,
        canSeeOrders,
        targetMonth,
      });
      setData(res);
      setSelectedDayISO((prev) => {
        if (prev && res.monthlySummary.days.some((d) => d.isoDate === prev)) {
          return prev;
        }
        if (res.monthlySummary.days.some((d) => d.isoDate === res.todayISO)) {
          return res.todayISO;
        }
        const firstWithDelivery = res.monthlySummary.days.find((d) => d.pedidosQtd > 0);
        return firstWithDelivery?.isoDate || res.monthlySummary.days[0]?.isoDate || res.todayISO;
      });
    } finally {
      setLoading(false);
    }
  }, [empresaId, currentUser, canSeeFinance, canSeeOrders, targetMonth]);

  useEffect(() => {
    void loadData();
  }, [loadData, refreshTrigger]);

  const handleRunCommand = useCallback(
    async (raw: string) => {
      const query = raw.trim();
      if (!query) return;
      setCommandInput(query);
      let snapshot = data;
      if (!snapshot) {
        const session = await ensureAuthenticatedSession({ notifyOnExpire: true });
        if (!session) return;
        snapshot = await fetchHomeOverviewData({
          empresaId,
          currentUser,
          canSeeFinance,
          canSeeOrders,
          targetMonth,
        });
        setData(snapshot);
      }
      setCommandResult(runHomeCommand(query, snapshot));
    },
    [data, empresaId, currentUser, canSeeFinance, canSeeOrders, targetMonth]
  );

  const monthlyDays = useMemo(
    () => data?.monthlySummary.days || [],
    [data?.monthlySummary.days]
  );

  const selectedDayIndex = useMemo(() => {
    if (!monthlyDays.length) return -1;
    const idx = monthlyDays.findIndex((d) => d.isoDate === selectedDayISO);
    return idx >= 0 ? idx : monthlyDays.length - 1;
  }, [monthlyDays, selectedDayISO]);

  const selectedDay: HomeMonthlyDayPoint | null = useMemo(() => {
    if (selectedDayIndex < 0) return null;
    return monthlyDays[selectedDayIndex] || null;
  }, [monthlyDays, selectedDayIndex]);

  const todayDayPoint = useMemo(() => {
    if (!data) return null;
    return data.monthlySummary.days.find((d) => d.isoDate === data.todayISO) || null;
  }, [data]);

  const pendentesSemana = data?.pendentesSemana || [];
  const pendentesSemanaTotal = useMemo(
    () => pendentesSemana.reduce((sum, item) => sum + item.valorTotal, 0),
    [pendentesSemana]
  );

  const handleQuickAction = useCallback((mode: Exclude<QuickPanelMode, null>) => {
    setActiveQuickPanel((prev) => (prev === mode ? null : mode));
  }, []);

  const handleStepDay = useCallback(
    (delta: number) => {
      if (!monthlyDays.length) return;
      const baseIdx = selectedDayIndex >= 0 ? selectedDayIndex : 0;
      const nextIdx = Math.max(0, Math.min(monthlyDays.length - 1, baseIdx + delta));
      setSelectedDayISO(monthlyDays[nextIdx].isoDate);
    },
    [monthlyDays, selectedDayIndex]
  );

  const allHidden =
    !prefs.showCommandBar &&
    !prefs.showQuickActions &&
    !prefs.showMonthlyMetrics &&
    !prefs.showDailyChart &&
    !prefs.showWeekPending;

  return (
    <div className="w-full max-w-[1160px] mx-auto px-1 sm:px-2 pt-4 sm:pt-7 pb-10 space-y-5 sm:space-y-6">
      {/* Cabeçalho compacto com saudação e botão de configurar tela inicial por loja */}
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-[22px] sm:text-[26px] leading-tight font-semibold tracking-[-0.02em] text-[#0F172A] dark:text-white truncate">
            {greeting}, {firstName}
          </h1>
          <p className="text-[13px] text-[#6B7280] dark:text-slate-400 truncate mt-0.5">
            {empresaNome ? `${empresaNome} · ` : ''}
            {data?.monthlySummary.monthLabel || 'Resumo de vendas do mês'}
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0 flex-wrap justify-end">
          <div className="inline-flex items-center rounded-xl border border-[#E5E7EB] dark:border-slate-700 bg-white dark:bg-slate-900 h-9 px-1">
            <button
              type="button"
              onClick={() => handleStepMonth(-1)}
              aria-label="Mês anterior"
              className="w-7 h-7 rounded-lg hover:bg-[#F3F4F6] dark:hover:bg-slate-800 text-[#374151] dark:text-slate-200 inline-flex items-center justify-center cursor-pointer"
            >
              <ChevronLeft className="w-4 h-4" strokeWidth={1.75} />
            </button>
            <input
              type="month"
              value={targetMonth}
              onChange={(e) => {
                if (/^\d{4}-\d{2}$/.test(e.target.value)) {
                  setTargetMonth(e.target.value);
                }
              }}
              aria-label="Selecionar mês"
              className="bg-transparent text-[12px] sm:text-[13px] font-medium text-[#0F172A] dark:text-white px-1 focus:outline-none cursor-pointer"
            />
            <button
              type="button"
              onClick={() => handleStepMonth(1)}
              aria-label="Próximo mês"
              className="w-7 h-7 rounded-lg hover:bg-[#F3F4F6] dark:hover:bg-slate-800 text-[#374151] dark:text-slate-200 inline-flex items-center justify-center cursor-pointer"
            >
              <ChevronRight className="w-4 h-4" strokeWidth={1.75} />
            </button>
          </div>

          <button
            type="button"
            onClick={() => void loadData()}
            disabled={loading}
            aria-label="Atualizar dados"
            className="h-9 px-3 rounded-xl border border-[#E5E7EB] dark:border-slate-700 bg-white dark:bg-slate-900 text-[#374151] dark:text-slate-200 hover:bg-[#F9FAFB] dark:hover:bg-slate-800 text-[13px] font-medium inline-flex items-center gap-1.5 cursor-pointer transition-colors disabled:opacity-60"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} strokeWidth={1.75} />
            <span className="hidden sm:inline">Atualizar</span>
          </button>

          <button
            type="button"
            onClick={() => setIsConfigOpen((v) => !v)}
            aria-expanded={isConfigOpen}
            className={`h-9 px-3 rounded-xl border text-[13px] font-medium inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
              isConfigOpen
                ? 'border-[#0052FF] bg-[#EFF4FF] text-[#0052FF] dark:bg-blue-950/60 dark:text-blue-300'
                : 'border-[#E5E7EB] dark:border-slate-700 bg-white dark:bg-slate-900 text-[#374151] dark:text-slate-200 hover:bg-[#F9FAFB] dark:hover:bg-slate-800'
            }`}
          >
            <SlidersHorizontal className="w-3.5 h-3.5" strokeWidth={1.75} />
            <span>Personalizar</span>
          </button>
        </div>
      </header>

      {/* Aviso explícito caso alguma consulta ao Supabase tenha falhado */}
      {!loading && data && (data.deliveredError || data.loadErrors.length > 0) && (
        <div
          role="alert"
          className="rounded-2xl border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/30 p-3.5 sm:p-4 flex items-start gap-3"
        >
          <AlertCircle className="w-4 h-4 text-red-600 dark:text-red-400 shrink-0 mt-0.5" />
          <div className="min-w-0 space-y-1">
            <p className="text-[13px] font-semibold text-red-800 dark:text-red-300">
              Falha ao consultar dados reais no Supabase
            </p>
            <p className="text-[12px] text-red-700 dark:text-red-300/90 break-words">
              {data.deliveredError || data.loadErrors[0]}
            </p>
            <p className="text-[11px] text-red-600/80 dark:text-red-400/80">
              Nenhum dado fictício foi exibido. Verifique conexão, permissões (RLS) ou recarregue.
            </p>
          </div>
        </div>
      )}

      {/* Painel de configuração por loja/empresa_id */}
      {isConfigOpen && (
        <section className="rounded-2xl border border-[#E5E7EB] dark:border-slate-700 bg-white dark:bg-slate-900 p-4 sm:p-5 space-y-4">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h2 className="text-[14px] font-semibold text-[#0F172A] dark:text-white">
                Configurar tela de Início
              </h2>
              <p className="text-[12px] text-[#6B7280] dark:text-slate-400 mt-0.5">
                Escolha o que aparece nesta loja. As preferências ficam salvas automaticamente.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setIsConfigOpen(false)}
              aria-label="Fechar configuração"
              className="w-7 h-7 rounded-lg hover:bg-[#F3F4F6] dark:hover:bg-slate-800 text-[#6B7280] inline-flex items-center justify-center shrink-0 cursor-pointer"
            >
              <X className="w-4 h-4" strokeWidth={1.75} />
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
            {PREF_ITEMS.map((item) => {
              const checked = prefs[item.key];
              return (
                <button
                  key={item.key}
                  type="button"
                  onClick={() => togglePref(item.key)}
                  role="switch"
                  aria-checked={checked}
                  className={`flex items-start justify-between gap-3 rounded-xl border p-3 text-left transition-colors cursor-pointer ${
                    checked
                      ? 'border-[#0052FF]/40 bg-[#EFF4FF]/50 dark:bg-blue-950/25 dark:border-blue-700/60'
                      : 'border-[#E5E7EB] dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-[#F9FAFB] dark:hover:bg-slate-800/60'
                  }`}
                >
                  <div className="min-w-0">
                    <p className="text-[13px] font-medium text-[#0F172A] dark:text-white">
                      {item.label}
                    </p>
                    <p className="text-[11px] text-[#6B7280] dark:text-slate-400 mt-0.5 leading-snug">
                      {item.desc}
                    </p>
                  </div>
                  <span
                    className={`mt-0.5 relative inline-flex h-5 w-9 shrink-0 rounded-full transition-colors ${
                      checked ? 'bg-[#0052FF]' : 'bg-[#D1D5DB] dark:bg-slate-700'
                    }`}
                  >
                    <span
                      className={`inline-block h-4 w-4 rounded-full bg-white shadow transform transition-transform mt-0.5 ${
                        checked ? 'translate-x-4' : 'translate-x-0.5'
                      }`}
                    />
                  </span>
                </button>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-[#F3F4F6] dark:border-slate-800">
            <button
              type="button"
              onClick={handleResetPrefs}
              className="text-[12px] font-medium text-[#6B7280] hover:text-[#0F172A] dark:text-slate-400 dark:hover:text-white cursor-pointer"
            >
              Restaurar padrão
            </button>

            {onOpenStartupSettings && (
              <button
                type="button"
                onClick={() => {
                  setIsConfigOpen(false);
                  onOpenStartupSettings();
                }}
                className="text-[12px] font-medium text-[#0052FF] hover:text-[#0041CC] cursor-pointer"
              >
                Definir página inicial ao entrar
              </button>
            )}
          </div>
        </section>
      )}

      {/* Ações rápidas: Resumo do dia & Pendentes da semana */}
      {prefs.showQuickActions && (
        <section className="space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <button
              type="button"
              onClick={() => handleQuickAction('resumo_dia')}
              className={`rounded-2xl border p-4 text-left transition-all cursor-pointer flex items-center justify-between gap-3 ${
                activeQuickPanel === 'resumo_dia'
                  ? 'border-[#0052FF] bg-[#EFF4FF]/70 dark:bg-blue-950/40'
                  : 'border-[#E5E7EB] dark:border-slate-700 bg-white dark:bg-slate-900 hover:border-[#CBD5E1] dark:hover:border-slate-600'
              }`}
            >
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-10 h-10 rounded-xl bg-[#EFF4FF] dark:bg-blue-950/60 text-[#0052FF] flex items-center justify-center shrink-0">
                  <TrendingUp className="w-5 h-5" strokeWidth={1.75} />
                </div>
                <div className="min-w-0">
                  <p className="text-[14px] font-semibold text-[#0F172A] dark:text-white truncate">
                    Resumo do dia
                  </p>
                  <p className="text-[12px] text-[#6B7280] dark:text-slate-400 truncate tabular-nums">
                    {loading
                      ? 'Carregando...'
                      : `${formatBRL(todayDayPoint?.valorVendido ?? 0)} entregues hoje`}
                  </p>
                </div>
              </div>
              <ArrowRight
                className={`w-4 h-4 shrink-0 transition-transform ${
                  activeQuickPanel === 'resumo_dia'
                    ? 'rotate-90 text-[#0052FF]'
                    : 'text-[#9CA3AF]'
                }`}
                strokeWidth={1.75}
              />
            </button>

            <button
              type="button"
              onClick={() => handleQuickAction('pendentes_semana')}
              className={`rounded-2xl border p-4 text-left transition-all cursor-pointer flex items-center justify-between gap-3 ${
                activeQuickPanel === 'pendentes_semana'
                  ? 'border-[#0052FF] bg-[#EFF4FF]/70 dark:bg-blue-950/40'
                  : 'border-[#E5E7EB] dark:border-slate-700 bg-white dark:bg-slate-900 hover:border-[#CBD5E1] dark:hover:border-slate-600'
              }`}
            >
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-10 h-10 rounded-xl bg-amber-50 dark:bg-amber-950/40 text-amber-600 dark:text-amber-400 flex items-center justify-center shrink-0">
                  <CalendarClock className="w-5 h-5" strokeWidth={1.75} />
                </div>
                <div className="min-w-0">
                  <p className="text-[14px] font-semibold text-[#0F172A] dark:text-white truncate">
                    Pendentes da semana
                  </p>
                  <p className="text-[12px] text-[#6B7280] dark:text-slate-400 truncate tabular-nums">
                    {loading
                      ? 'Carregando...'
                      : `${pendentesSemana.length} ${pendentesSemana.length === 1 ? 'pedido' : 'pedidos'} · ${formatBRL(pendentesSemanaTotal)}`}
                  </p>
                </div>
              </div>
              <ArrowRight
                className={`w-4 h-4 shrink-0 transition-transform ${
                  activeQuickPanel === 'pendentes_semana'
                    ? 'rotate-90 text-[#0052FF]'
                    : 'text-[#9CA3AF]'
                }`}
                strokeWidth={1.75}
              />
            </button>
          </div>

          {/* Detalhe inline da ação rápida selecionada */}
          {activeQuickPanel === 'resumo_dia' && data && (
            <div className="rounded-2xl border border-[#E5E7EB] dark:border-slate-700 bg-white dark:bg-slate-900 p-4 sm:p-5 space-y-4">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h3 className="text-[14px] font-semibold text-[#0F172A] dark:text-white">
                    Resumo do dia · {formatarDataBR(data.todayISO)}
                  </h3>
                  <p className="text-[12px] text-[#6B7280] dark:text-slate-400">
                    Consolidado de vendas e recebimentos da data de hoje
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setActiveQuickPanel(null)}
                  aria-label="Fechar resumo do dia"
                  className="w-7 h-7 rounded-lg hover:bg-[#F3F4F6] dark:hover:bg-slate-800 text-[#6B7280] inline-flex items-center justify-center cursor-pointer"
                >
                  <X className="w-4 h-4" strokeWidth={1.75} />
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="rounded-xl bg-[#F9FAFB] dark:bg-slate-800/70 p-3.5">
                  <p className="text-[11px] font-medium uppercase tracking-wide text-[#6B7280] dark:text-slate-400">
                    Valor entregue
                  </p>
                  <p className="text-[20px] font-semibold text-[#0F172A] dark:text-white tabular-nums mt-1">
                    {formatBRL(todayDayPoint?.valorVendido ?? 0)}
                  </p>
                  <p className="text-[12px] text-[#6B7280] dark:text-slate-400 mt-0.5 tabular-nums">
                    {todayDayPoint?.pedidosQtd ?? 0}{' '}
                    {(todayDayPoint?.pedidosQtd ?? 0) === 1
                      ? 'pedido entregue'
                      : 'pedidos entregues'}
                  </p>
                </div>

                <div className="rounded-xl bg-[#F9FAFB] dark:bg-slate-800/70 p-3.5">
                  <p className="text-[11px] font-medium uppercase tracking-wide text-[#6B7280] dark:text-slate-400">
                    Dinheiro recebido
                  </p>
                  <p className="text-[20px] font-semibold text-[#16A34A] dark:text-emerald-400 tabular-nums mt-1">
                    {formatBRL(todayDayPoint?.dinheiroRecebido ?? 0)}
                  </p>
                  <p className="text-[12px] text-[#6B7280] dark:text-slate-400 mt-0.5">
                    Entregues com pagamento pago
                  </p>
                </div>

                <div className="rounded-xl bg-[#F9FAFB] dark:bg-slate-800/70 p-3.5">
                  <p className="text-[11px] font-medium uppercase tracking-wide text-[#6B7280] dark:text-slate-400">
                    Produtos / kits entregues
                  </p>
                  <p className="text-[20px] font-semibold text-[#0052FF] dark:text-blue-400 tabular-nums mt-1">
                    {todayDayPoint?.qtdProdutosKits ?? 0}
                  </p>
                  <p className="text-[12px] text-[#6B7280] dark:text-slate-400 mt-0.5 tabular-nums">
                    {data.hoje.pedidosEmAnaliseQtd} em análise no momento
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap justify-end gap-3">
                {canSeeDashboard && (
                  <button
                    type="button"
                    onClick={() => onNavigateTarget('painel')}
                    className="text-[13px] font-medium text-[#374151] dark:text-slate-300 hover:text-[#0F172A] dark:hover:text-white inline-flex items-center gap-1 cursor-pointer"
                  >
                    <span>Painel de Vendas</span>
                    <ArrowRight className="w-3.5 h-3.5" strokeWidth={1.75} />
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => onNavigateTarget('pedidos')}
                  className="text-[13px] font-medium text-[#0052FF] hover:text-[#0041CC] inline-flex items-center gap-1 cursor-pointer"
                >
                  <span>Abrir Pedidos</span>
                  <ArrowRight className="w-3.5 h-3.5" strokeWidth={1.75} />
                </button>
              </div>
            </div>
          )}

          {activeQuickPanel === 'pendentes_semana' && data && (
            <div className="rounded-2xl border border-[#E5E7EB] dark:border-slate-700 bg-white dark:bg-slate-900 p-4 sm:p-5 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h3 className="text-[14px] font-semibold text-[#0F172A] dark:text-white">
                    Pendentes da semana ({pendentesSemana.length})
                  </h3>
                  <p className="text-[12px] text-[#6B7280] dark:text-slate-400">
                    Pedidos em aberto previstos até os próximos 7 dias ou em atraso
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setActiveQuickPanel(null)}
                  aria-label="Fechar pendentes da semana"
                  className="w-7 h-7 rounded-lg hover:bg-[#F3F4F6] dark:hover:bg-slate-800 text-[#6B7280] inline-flex items-center justify-center cursor-pointer"
                >
                  <X className="w-4 h-4" strokeWidth={1.75} />
                </button>
              </div>

              {pendentesSemana.length === 0 ? (
                <p className="text-[13px] text-[#6B7280] dark:text-slate-400 py-4 text-center">
                  Nenhum pedido pendente para esta semana.
                </p>
              ) : (
                <div className="divide-y divide-[#F3F4F6] dark:divide-slate-800">
                  {pendentesSemana.slice(0, 8).map((item) => {
                    const st = formatStatusLabel(item.status);
                    const isOverdue = Boolean(
                      item.dataEntrega && item.dataEntrega < data.todayISO
                    );
                    return (
                      <div
                        key={item.id}
                        className="py-2.5 flex items-center justify-between gap-3"
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-2 min-w-0">
                            <p className="text-[13px] font-medium text-[#111827] dark:text-slate-100 truncate">
                              {item.clienteNome}
                            </p>
                            <span
                              className={`text-[10px] font-medium px-1.5 py-0.5 rounded-md border shrink-0 ${st.className}`}
                            >
                              {st.text}
                            </span>
                          </div>
                          <p
                            className={`text-[12px] mt-0.5 ${
                              isOverdue
                                ? 'text-[#DC2626] dark:text-red-400'
                                : 'text-[#6B7280] dark:text-slate-400'
                            }`}
                          >
                            {item.dataEntrega
                              ? `${isOverdue ? 'Atrasado · ' : ''}${formatarDataBR(item.dataEntrega)}`
                              : 'Sem data definida'}
                            {item.qtdItens > 0 ? ` · ${item.qtdItens} un.` : ''}
                          </p>
                        </div>
                        <span className="text-[13px] font-semibold text-[#0F172A] dark:text-white tabular-nums shrink-0">
                          {formatBRL(item.valorTotal)}
                        </span>
                      </div>
                    );
                  })}
                </div>
              )}

              <div className="flex justify-end pt-1">
                <button
                  type="button"
                  onClick={() => onNavigateTarget('pedidos')}
                  className="text-[13px] font-medium text-[#0052FF] hover:text-[#0041CC] inline-flex items-center gap-1 cursor-pointer"
                >
                  <span>Ver todos em Pedidos</span>
                  <ArrowRight className="w-3.5 h-3.5" strokeWidth={1.75} />
                </button>
              </div>
            </div>
          )}
        </section>
      )}

      {/* Métricas de vendas do mês */}
      {prefs.showMonthlyMetrics && (
        <section className="grid grid-cols-1 sm:grid-cols-3 gap-3 sm:gap-4">
          <div className="rounded-2xl border border-[#E5E7EB] dark:border-slate-700 bg-white dark:bg-slate-900 p-4 sm:p-5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[13px] font-medium text-[#6B7280] dark:text-slate-400">
                Vendido no mês
              </span>
              <TrendingUp className="w-4 h-4 text-[#0052FF]" strokeWidth={1.75} />
            </div>
            {loading ? (
              <div className="h-8 w-32 rounded-lg bg-[#F3F4F6] dark:bg-slate-800 animate-pulse mt-2.5" />
            ) : (
              <>
                <p className="text-[24px] sm:text-[26px] leading-tight font-semibold tracking-[-0.02em] text-[#0F172A] dark:text-white tabular-nums mt-2">
                  {formatBRL(data?.monthlySummary.valorVendido || 0)}
                </p>
                <p className="text-[12px] text-[#6B7280] dark:text-slate-400 mt-1 tabular-nums">
                  {data?.monthlySummary.pedidosQtd || 0}{' '}
                  {(data?.monthlySummary.pedidosQtd || 0) === 1
                    ? 'pedido entregue'
                    : 'pedidos entregues'}{' '}
                  em {data?.monthlySummary.monthLabel || 'mês selecionado'}
                </p>
              </>
            )}
          </div>

          <div className="rounded-2xl border border-[#E5E7EB] dark:border-slate-700 bg-white dark:bg-slate-900 p-4 sm:p-5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[13px] font-medium text-[#6B7280] dark:text-slate-400">
                Dinheiro recebido
              </span>
              <Wallet className="w-4 h-4 text-[#16A34A]" strokeWidth={1.75} />
            </div>
            {loading ? (
              <div className="h-8 w-32 rounded-lg bg-[#F3F4F6] dark:bg-slate-800 animate-pulse mt-2.5" />
            ) : (
              <>
                <p className="text-[24px] sm:text-[26px] leading-tight font-semibold tracking-[-0.02em] text-[#16A34A] dark:text-emerald-400 tabular-nums mt-2">
                  {formatBRL(data?.monthlySummary.dinheiroRecebido || 0)}
                </p>
                <p className="text-[12px] text-[#6B7280] dark:text-slate-400 mt-1">
                  Pedidos entregues com status pago
                </p>
              </>
            )}
          </div>

          <div className="rounded-2xl border border-[#E5E7EB] dark:border-slate-700 bg-white dark:bg-slate-900 p-4 sm:p-5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[13px] font-medium text-[#6B7280] dark:text-slate-400">
                Produtos / kits vendidos
              </span>
              <Package className="w-4 h-4 text-[#6366F1]" strokeWidth={1.75} />
            </div>
            {loading ? (
              <div className="h-8 w-20 rounded-lg bg-[#F3F4F6] dark:bg-slate-800 animate-pulse mt-2.5" />
            ) : (
              <>
                <p className="text-[24px] sm:text-[26px] leading-tight font-semibold tracking-[-0.02em] text-[#0F172A] dark:text-white tabular-nums mt-2">
                  {data?.monthlySummary.qtdProdutosKits || 0}
                </p>
                <p className="text-[12px] text-[#6B7280] dark:text-slate-400 mt-1">
                  Somente itens de pedidos entregues
                </p>
              </>
            )}
          </div>
        </section>
      )}

      {/* Gráfico de barras diárias do mês (Dia 1, Dia 2...) + resumo do dia tocado */}
      {prefs.showDailyChart && (
        <section className="rounded-2xl border border-[#E5E7EB] dark:border-slate-700 bg-white dark:bg-slate-900 p-4 sm:p-5 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h2 className="text-[15px] font-semibold text-[#0F172A] dark:text-white">
                Entregas diárias do mês ({data?.monthlySummary.monthLabel || targetMonth})
              </h2>
              <p className="text-[12px] text-[#6B7280] dark:text-slate-400 mt-0.5">
                Exclusivamente pedidos com status entregue agrupados pela data real de entrega
              </p>
            </div>

            <div className="inline-flex rounded-xl bg-[#F3F4F6] dark:bg-slate-800 p-1 self-start sm:self-auto">
              {(
                [
                  { id: 'valorVendido', label: 'Vendido' },
                  { id: 'dinheiroRecebido', label: 'Recebido' },
                  { id: 'qtdProdutosKits', label: 'Qtd.' },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setChartMetric(opt.id)}
                  className={`px-3 py-1 rounded-lg text-[12px] font-medium transition-colors cursor-pointer ${
                    chartMetric === opt.id
                      ? 'bg-white dark:bg-slate-900 text-[#0F172A] dark:text-white shadow-sm'
                      : 'text-[#6B7280] dark:text-slate-400 hover:text-[#111827] dark:hover:text-white'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          {loading ? (
            <div className="h-[220px] w-full rounded-xl bg-[#F3F4F6] dark:bg-slate-800 animate-pulse" />
          ) : (
            <div className="w-full overflow-x-auto pb-1 -mx-1 px-1">
              <div className="h-[220px] min-w-[680px]">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart
                    data={monthlyDays}
                    margin={{ top: 8, right: 8, left: 0, bottom: 2 }}
                    barCategoryGap="18%"
                  >
                    <CartesianGrid
                      strokeDasharray="3 3"
                      vertical={false}
                      stroke="#E5E7EB"
                      opacity={0.6}
                    />
                    <XAxis
                      dataKey="shortLabel"
                      axisLine={false}
                      tickLine={false}
                      tick={{ fontSize: 11, fill: '#6B7280' }}
                      interval={0}
                    />
                    <YAxis
                      axisLine={false}
                      tickLine={false}
                      width={chartMetric === 'qtdProdutosKits' ? 32 : 56}
                      tick={{ fontSize: 11, fill: '#9CA3AF' }}
                      tickFormatter={(val: number) => {
                        if (chartMetric === 'qtdProdutosKits') return String(val);
                        if (val >= 1000) return `${(val / 1000).toFixed(1)}k`;
                        return String(Math.round(val));
                      }}
                    />
                    <Tooltip
                      cursor={{ fill: 'rgba(0, 82, 255, 0.06)' }}
                      formatter={(value: unknown) => {
                        const num = Number(value) || 0;
                        if (chartMetric === 'qtdProdutosKits') {
                          return [num, 'Produtos / kits'];
                        }
                        return [
                          formatBRL(num),
                          chartMetric === 'dinheiroRecebido'
                            ? 'Dinheiro recebido'
                            : 'Valor vendido',
                        ];
                      }}
                      labelFormatter={(_label, payload) => {
                        const row = payload?.[0]?.payload as HomeMonthlyDayPoint | undefined;
                        if (!row) return '';
                        return `${row.label} (${formatarDataBR(row.isoDate)})`;
                      }}
                      contentStyle={{
                        borderRadius: '12px',
                        border: '1px solid #E5E7EB',
                        fontSize: '12px',
                        fontVariantNumeric: 'tabular-nums',
                        boxShadow: '0 6px 18px rgba(15, 23, 42, 0.08)',
                      }}
                    />
                    <Bar
                      dataKey={chartMetric}
                      radius={[6, 6, 0, 0]}
                      cursor="pointer"
                      onClick={(barData) => {
                        const iso =
                          (barData as unknown as HomeMonthlyDayPoint)?.isoDate ||
                          (barData as unknown as { payload?: HomeMonthlyDayPoint })?.payload
                            ?.isoDate;
                        if (iso) setSelectedDayISO(iso);
                      }}
                    >
                      {monthlyDays.map((entry) => {
                        const isSelected = entry.isoDate === selectedDay?.isoDate;
                        const metricVal = entry[chartMetric];
                        let fill = '#E5E7EB';
                        if (isSelected) {
                          fill =
                            chartMetric === 'dinheiroRecebido' ? '#16A34A' : '#0052FF';
                        } else if (metricVal > 0) {
                          fill =
                            chartMetric === 'dinheiroRecebido' ? '#86EFAC' : '#93C5FD';
                        }
                        return <Cell key={entry.isoDate} fill={fill} />;
                      })}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>
          )}

          {/* Resumo detalhado da data selecionada */}
          {!loading && selectedDay && (
            <div className="rounded-xl border border-[#E5E7EB] dark:border-slate-700 bg-[#F9FAFB] dark:bg-slate-800/60 p-3.5 sm:p-4 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <span className="text-[14px] font-semibold text-[#0F172A] dark:text-white truncate">
                    {selectedDay.label} · {formatarDataBR(selectedDay.isoDate)}
                  </span>
                  {selectedDay.isoDate === data?.todayISO && (
                    <span className="text-[10px] font-semibold uppercase tracking-wide px-1.5 py-0.5 rounded-md bg-[#EFF4FF] text-[#0052FF] dark:bg-blue-950/70 dark:text-blue-300 shrink-0">
                      Hoje
                    </span>
                  )}
                </div>

                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    onClick={() => handleStepDay(-1)}
                    disabled={selectedDayIndex <= 0}
                    aria-label="Dia anterior"
                    className="w-7 h-7 rounded-lg border border-[#E5E7EB] dark:border-slate-700 bg-white dark:bg-slate-900 text-[#374151] dark:text-slate-200 hover:bg-[#F3F4F6] dark:hover:bg-slate-800 inline-flex items-center justify-center cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                  >
                    <ChevronLeft className="w-4 h-4" strokeWidth={1.75} />
                  </button>
                  <button
                    type="button"
                    onClick={() => handleStepDay(1)}
                    disabled={selectedDayIndex >= monthlyDays.length - 1}
                    aria-label="Próximo dia"
                    className="w-7 h-7 rounded-lg border border-[#E5E7EB] dark:border-slate-700 bg-white dark:bg-slate-900 text-[#374151] dark:text-slate-200 hover:bg-[#F3F4F6] dark:hover:bg-slate-800 inline-flex items-center justify-center cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                  >
                    <ChevronRight className="w-4 h-4" strokeWidth={1.75} />
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                <div className="rounded-lg bg-white dark:bg-slate-900 border border-[#E5E7EB] dark:border-slate-700 px-3 py-2.5">
                  <p className="text-[11px] text-[#6B7280] dark:text-slate-400">
                    Valor vendido
                  </p>
                  <p className="text-[17px] font-semibold text-[#0F172A] dark:text-white tabular-nums mt-0.5">
                    {formatBRL(selectedDay.valorVendido)}
                  </p>
                </div>
                <div className="rounded-lg bg-white dark:bg-slate-900 border border-[#E5E7EB] dark:border-slate-700 px-3 py-2.5">
                  <p className="text-[11px] text-[#6B7280] dark:text-slate-400">
                    Dinheiro recebido
                  </p>
                  <p className="text-[17px] font-semibold text-[#16A34A] dark:text-emerald-400 tabular-nums mt-0.5">
                    {formatBRL(selectedDay.dinheiroRecebido)}
                  </p>
                </div>
                <div className="rounded-lg bg-white dark:bg-slate-900 border border-[#E5E7EB] dark:border-slate-700 px-3 py-2.5">
                  <p className="text-[11px] text-[#6B7280] dark:text-slate-400">
                    Produtos / kits vendidos
                  </p>
                  <p className="text-[17px] font-semibold text-[#0052FF] dark:text-blue-400 tabular-nums mt-0.5">
                    {selectedDay.qtdProdutosKits}{' '}
                    <span className="text-[12px] font-normal text-[#6B7280] dark:text-slate-400">
                      ({selectedDay.pedidosQtd}{' '}
                      {selectedDay.pedidosQtd === 1 ? 'pedido' : 'pedidos'})
                    </span>
                  </p>
                </div>
              </div>

              {selectedDay.pedidosQtd === 0 && (
                <p className="text-[12px] text-[#6B7280] dark:text-slate-400">
                  Nenhuma entrega concluída registrada nesta data no Supabase.
                </p>
              )}
            </div>
          )}
        </section>
      )}

      {/* Lista resumida de pendentes da semana */}
      {prefs.showWeekPending && (
        <section className="rounded-2xl border border-[#E5E7EB] dark:border-slate-700 bg-white dark:bg-slate-900 p-4 sm:p-5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className="text-[15px] font-semibold text-[#0F172A] dark:text-white">
                Pendentes da semana
              </h2>
              <p className="text-[12px] text-[#6B7280] dark:text-slate-400 mt-0.5 tabular-nums">
                {loading
                  ? 'Carregando pedidos...'
                  : `${pendentesSemana.length} ${pendentesSemana.length === 1 ? 'pedido em aberto' : 'pedidos em aberto'} · ${formatBRL(pendentesSemanaTotal)}`}
              </p>
            </div>
            <button
              type="button"
              onClick={() => onNavigateTarget('pedidos')}
              className="text-[13px] font-medium text-[#0052FF] hover:text-[#0041CC] inline-flex items-center gap-1 cursor-pointer shrink-0"
            >
              <span>Ver Pedidos</span>
              <ArrowRight className="w-3.5 h-3.5" strokeWidth={1.75} />
            </button>
          </div>

          {loading ? (
            <div className="space-y-2.5 animate-pulse">
              {Array.from({ length: 3 }).map((_, idx) => (
                <div key={idx} className="h-11 rounded-xl bg-[#F3F4F6] dark:bg-slate-800" />
              ))}
            </div>
          ) : pendentesSemana.length === 0 ? (
            <p className="text-[13px] text-[#6B7280] dark:text-slate-400 py-4 text-center">
              Nenhum pedido pendente encontrado para esta semana.
            </p>
          ) : (
            <div className="divide-y divide-[#F3F4F6] dark:divide-slate-800">
              {pendentesSemana.slice(0, 5).map((item) => {
                const st = formatStatusLabel(item.status);
                const isOverdue = Boolean(
                  data && item.dataEntrega && item.dataEntrega < data.todayISO
                );
                return (
                  <div
                    key={item.id}
                    className="py-2.5 flex items-center justify-between gap-3"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 min-w-0">
                        <p className="text-[13px] font-medium text-[#111827] dark:text-slate-100 truncate">
                          {item.clienteNome}
                        </p>
                        <span
                          className={`text-[10px] font-medium px-1.5 py-0.5 rounded-md border shrink-0 ${st.className}`}
                        >
                          {st.text}
                        </span>
                      </div>
                      <p
                        className={`text-[12px] mt-0.5 ${
                          isOverdue
                            ? 'text-[#DC2626] dark:text-red-400'
                            : 'text-[#6B7280] dark:text-slate-400'
                        }`}
                      >
                        {item.dataEntrega
                          ? `${isOverdue ? 'Atrasado · ' : ''}${formatarDataBR(item.dataEntrega)}`
                          : 'Sem data definida'}
                        {item.qtdItens > 0 ? ` · ${item.qtdItens} un.` : ''}
                      </p>
                    </div>
                    <span className="text-[13px] font-semibold text-[#0F172A] dark:text-white tabular-nums shrink-0">
                      {formatBRL(item.valorTotal)}
                    </span>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      )}

      {/* Barra de busca rápida */}
      {prefs.showCommandBar && (
        <section className="space-y-3">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void handleRunCommand(commandInput);
            }}
            className="w-full rounded-2xl border border-[#E5E7EB] dark:border-slate-700 bg-white dark:bg-slate-900 px-4 py-3 flex items-center gap-3 focus-within:border-[#0052FF] focus-within:ring-2 focus-within:ring-[#0052FF]/10 transition-all"
          >
            <input
              type="text"
              value={commandInput}
              onChange={(e) => setCommandInput(e.target.value)}
              placeholder="Pergunte sobre resumo do dia, pedidos em análise ou pendentes da semana..."
              className="w-full border-0 bg-transparent text-[14px] text-[#0F172A] dark:text-white placeholder:text-[#9CA3AF] focus:outline-none"
            />
            <button
              type="submit"
              disabled={!commandInput.trim()}
              aria-label="Enviar consulta"
              className={`w-8 h-8 rounded-lg inline-flex items-center justify-center shrink-0 transition-colors cursor-pointer ${
                commandInput.trim()
                  ? 'bg-[#0052FF] text-white hover:bg-[#0041CC]'
                  : 'bg-[#F3F4F6] dark:bg-slate-800 text-[#9CA3AF]'
              } disabled:cursor-not-allowed`}
            >
              <ArrowUp className="w-4 h-4" strokeWidth={1.75} />
            </button>
          </form>

          <div className="flex flex-wrap items-center gap-2">
            {COMMAND_SHORTCUTS.map((label) => {
              const isSelected = commandResult?.query === label;
              return (
                <button
                  key={label}
                  type="button"
                  onClick={() => void handleRunCommand(label)}
                  className={`rounded-full border px-3.5 py-1.5 text-[12px] font-medium transition-colors cursor-pointer whitespace-nowrap ${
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

          {commandResult && (
            <div className="rounded-2xl border border-[#E5E7EB] dark:border-slate-700 bg-white dark:bg-slate-900 p-4 sm:p-5 space-y-4">
              <div className="flex items-start justify-between gap-3">
                <div className="space-y-1 min-w-0">
                  <h3 className="text-[15px] font-semibold text-[#0F172A] dark:text-white">
                    {commandResult.title}
                  </h3>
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
                  <p className="text-[26px] font-semibold tracking-tight text-[#0F172A] dark:text-white tabular-nums mt-0.5">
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
      )}

      {allHidden && (
        <div className="rounded-2xl border border-dashed border-[#CBD5E1] dark:border-slate-700 bg-white dark:bg-slate-900 p-8 text-center space-y-3">
          <p className="text-[14px] font-medium text-[#374151] dark:text-slate-300">
            Todos os blocos da tela de Início estão ocultos para esta loja.
          </p>
          <button
            type="button"
            onClick={() => setIsConfigOpen(true)}
            className="h-9 px-4 rounded-xl bg-[#0052FF] text-white text-[13px] font-medium hover:bg-[#0041CC] cursor-pointer transition-colors"
          >
            Personalizar Início
          </button>
        </div>
      )}
    </div>
  );
};
