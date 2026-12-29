export type StartupFallbackMode = 'neutral' | 'last_area';

export interface UserStartupPrefs {
  autoOpenDashboard: boolean;
  fallbackLanding: StartupFallbackMode;
  lastActiveTab: string | null;
}

export const DEFAULT_USER_STARTUP_PREFS: UserStartupPrefs = {
  autoOpenDashboard: false,
  fallbackLanding: 'neutral',
  lastActiveTab: null,
};

function buildKey(userId: string, empresaId?: string | null): string {
  const scope = String(empresaId || 'global').trim() || 'global';
  const uid = String(userId || '').trim();
  return `lojaki_startup_prefs:${scope}:${uid}`;
}

export function getUserStartupPrefs(
  userId?: string | null,
  empresaId?: string | null
): UserStartupPrefs {
  if (typeof window === 'undefined' || !userId) {
    return DEFAULT_USER_STARTUP_PREFS;
  }
  try {
    const raw = window.localStorage.getItem(buildKey(userId, empresaId));
    if (!raw) return DEFAULT_USER_STARTUP_PREFS;
    const parsed = JSON.parse(raw) as Partial<UserStartupPrefs>;
    return {
      autoOpenDashboard: Boolean(parsed?.autoOpenDashboard),
      fallbackLanding: parsed?.fallbackLanding === 'last_area' ? 'last_area' : 'neutral',
      lastActiveTab: typeof parsed?.lastActiveTab === 'string' ? parsed.lastActiveTab : null,
    };
  } catch {
    return DEFAULT_USER_STARTUP_PREFS;
  }
}

export function saveUserStartupPrefs(
  userId: string | null | undefined,
  empresaId: string | null | undefined,
  patch: Partial<UserStartupPrefs>
): UserStartupPrefs {
  const current = getUserStartupPrefs(userId, empresaId);
  const next: UserStartupPrefs = {
    autoOpenDashboard:
      patch.autoOpenDashboard !== undefined
        ? Boolean(patch.autoOpenDashboard)
        : current.autoOpenDashboard,
    fallbackLanding:
      patch.fallbackLanding !== undefined
        ? patch.fallbackLanding === 'last_area'
          ? 'last_area'
          : 'neutral'
        : current.fallbackLanding,
    lastActiveTab:
      patch.lastActiveTab !== undefined ? patch.lastActiveTab : current.lastActiveTab,
  };
  if (typeof window !== 'undefined' && userId) {
    try {
      window.localStorage.setItem(buildKey(userId, empresaId), JSON.stringify(next));
      window.dispatchEvent(new CustomEvent('lojaki-startup-prefs-changed'));
    } catch {
      // ignore storage errors
    }
  }
  return next;
}

export function recordUserLastTab(
  userId: string | null | undefined,
  empresaId: string | null | undefined,
  tab: string
): void {
  if (!userId || !tab || tab === 'pdv') return;
  const current = getUserStartupPrefs(userId, empresaId);
  if (current.lastActiveTab === tab) return;
  saveUserStartupPrefs(userId, empresaId, { lastActiveTab: tab });
}
