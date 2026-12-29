import { getEmpresaCacheScope } from './empresaTenant';

export interface DashboardPrefs {
  contadores_hoje: boolean;
  volumes_entregar: boolean;
  lista_pedidos_ativos: boolean;
  acoes_rapidas: boolean;
  resumo_financeiro: boolean;
  ranking_vendedores: boolean;
  fiado_aberto: boolean;
}

export const DASHBOARD_PREFS_STORAGE_KEY = 'gema_dashboard_prefs';
export const DASHBOARD_PREFS_EVENT = 'gema-dashboard-prefs-changed';

export const DEFAULT_DASHBOARD_PREFS: DashboardPrefs = {
  contadores_hoje: true,
  volumes_entregar: true,
  lista_pedidos_ativos: true,
  acoes_rapidas: true,
  resumo_financeiro: false,
  ranking_vendedores: false,
  fiado_aberto: false,
};

function getScopedStorageKey(empresaScope?: string | null): string {
  return `${DASHBOARD_PREFS_STORAGE_KEY}:${getEmpresaCacheScope(empresaScope)}`;
}

export function loadDashboardPrefs(empresaScope?: string | null): DashboardPrefs {
  if (typeof window === 'undefined') return { ...DEFAULT_DASHBOARD_PREFS };
  try {
    const raw = window.localStorage.getItem(getScopedStorageKey(empresaScope));
    if (!raw) return { ...DEFAULT_DASHBOARD_PREFS };
    const parsed = JSON.parse(raw) as Partial<Record<keyof DashboardPrefs, unknown>>;
    return {
      contadores_hoje:
        typeof parsed.contadores_hoje === 'boolean'
          ? parsed.contadores_hoje
          : DEFAULT_DASHBOARD_PREFS.contadores_hoje,
      volumes_entregar:
        typeof parsed.volumes_entregar === 'boolean'
          ? parsed.volumes_entregar
          : DEFAULT_DASHBOARD_PREFS.volumes_entregar,
      lista_pedidos_ativos:
        typeof parsed.lista_pedidos_ativos === 'boolean'
          ? parsed.lista_pedidos_ativos
          : DEFAULT_DASHBOARD_PREFS.lista_pedidos_ativos,
      acoes_rapidas:
        typeof parsed.acoes_rapidas === 'boolean'
          ? parsed.acoes_rapidas
          : DEFAULT_DASHBOARD_PREFS.acoes_rapidas,
      resumo_financeiro:
        typeof parsed.resumo_financeiro === 'boolean'
          ? parsed.resumo_financeiro
          : DEFAULT_DASHBOARD_PREFS.resumo_financeiro,
      ranking_vendedores:
        typeof parsed.ranking_vendedores === 'boolean'
          ? parsed.ranking_vendedores
          : DEFAULT_DASHBOARD_PREFS.ranking_vendedores,
      fiado_aberto:
        typeof parsed.fiado_aberto === 'boolean'
          ? parsed.fiado_aberto
          : DEFAULT_DASHBOARD_PREFS.fiado_aberto,
    };
  } catch {
    return { ...DEFAULT_DASHBOARD_PREFS };
  }
}

export function saveDashboardPrefs(
  next: DashboardPrefs,
  empresaScope?: string | null
): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(
      getScopedStorageKey(empresaScope),
      JSON.stringify(next)
    );
    window.dispatchEvent(new Event(DASHBOARD_PREFS_EVENT));
  } catch {
    // ignore storage quota errors
  }
}

export function resetDashboardPrefs(empresaScope?: string | null): DashboardPrefs {
  const defaults = { ...DEFAULT_DASHBOARD_PREFS };
  saveDashboardPrefs(defaults, empresaScope);
  return defaults;
}
