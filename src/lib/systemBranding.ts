import { useEffect, useState } from 'react';

export interface SystemBranding {
  name: string;
  subtitle: string;
  logoUrl: string | null;
  primaryColor: string;
  secondaryColor: string;
}

export const DEFAULT_SYSTEM_BRANDING: SystemBranding = {
  name: 'LojaKi',
  subtitle: 'Gestão Comercial',
  logoUrl: null,
  primaryColor: '#4B0BDB',
  secondaryColor: '#24105F',
};

const STORAGE_KEY = 'lojaki_system_branding_v1';
const EVENT_NAME = 'lojaki-branding-changed';

const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;

function sanitizeColor(value: unknown, fallback: string): string {
  const s = String(value || '').trim();
  return HEX_COLOR_RE.test(s) ? s.toUpperCase() : fallback;
}

function sanitizeLogoUrl(value: unknown): string | null {
  const s = String(value || '').trim();
  if (!s) return null;
  if (/^(https?:\/\/|data:image\/(png|jpeg|jpg|webp|svg\+xml|gif);base64,)/i.test(s)) {
    return s;
  }
  return null;
}

export function getSystemBranding(): SystemBranding {
  if (typeof window === 'undefined') return DEFAULT_SYSTEM_BRANDING;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_SYSTEM_BRANDING;
    const parsed = JSON.parse(raw) as Partial<SystemBranding>;
    const name = String(parsed?.name || '').trim() || DEFAULT_SYSTEM_BRANDING.name;
    const subtitle =
      typeof parsed?.subtitle === 'string'
        ? parsed.subtitle.trim()
        : DEFAULT_SYSTEM_BRANDING.subtitle;
    return {
      name: name.slice(0, 60),
      subtitle: subtitle.slice(0, 80),
      logoUrl: sanitizeLogoUrl(parsed?.logoUrl),
      primaryColor: sanitizeColor(parsed?.primaryColor, DEFAULT_SYSTEM_BRANDING.primaryColor),
      secondaryColor: sanitizeColor(
        parsed?.secondaryColor,
        DEFAULT_SYSTEM_BRANDING.secondaryColor
      ),
    };
  } catch {
    return DEFAULT_SYSTEM_BRANDING;
  }
}

export function applySystemBrandingToDocument(branding: SystemBranding): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  root.style.setProperty('--lojaki-brand-primary', branding.primaryColor);
  root.style.setProperty('--lojaki-brand-secondary', branding.secondaryColor);
  const fullTitle = branding.subtitle
    ? `${branding.name} — ${branding.subtitle}`
    : branding.name;
  // Só atualiza o título da aba se não estivermos em vitrine pública de um cliente
  const path = (typeof window !== 'undefined' ? window.location.pathname : '').toLowerCase();
  if (!path.startsWith('/lojavirtual') && !path.startsWith('/loja')) {
    document.title = fullTitle;
  }
}

export function saveSystemBranding(patch: Partial<SystemBranding>): SystemBranding {
  const current = getSystemBranding();
  const next: SystemBranding = {
    name:
      patch.name !== undefined
        ? String(patch.name || '').trim().slice(0, 60) || DEFAULT_SYSTEM_BRANDING.name
        : current.name,
    subtitle:
      patch.subtitle !== undefined
        ? String(patch.subtitle || '').trim().slice(0, 80)
        : current.subtitle,
    logoUrl:
      patch.logoUrl !== undefined ? sanitizeLogoUrl(patch.logoUrl) : current.logoUrl,
    primaryColor:
      patch.primaryColor !== undefined
        ? sanitizeColor(patch.primaryColor, DEFAULT_SYSTEM_BRANDING.primaryColor)
        : current.primaryColor,
    secondaryColor:
      patch.secondaryColor !== undefined
        ? sanitizeColor(patch.secondaryColor, DEFAULT_SYSTEM_BRANDING.secondaryColor)
        : current.secondaryColor,
  };

  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
      window.dispatchEvent(new CustomEvent(EVENT_NAME, { detail: next }));
    } catch {
      // ignore storage quota errors
    }
  }
  applySystemBrandingToDocument(next);
  return next;
}

export function resetSystemBranding(): SystemBranding {
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.removeItem(STORAGE_KEY);
      window.dispatchEvent(new CustomEvent(EVENT_NAME, { detail: DEFAULT_SYSTEM_BRANDING }));
    } catch {
      // ignore
    }
  }
  applySystemBrandingToDocument(DEFAULT_SYSTEM_BRANDING);
  return DEFAULT_SYSTEM_BRANDING;
}

export function useSystemBranding(): SystemBranding {
  const [branding, setBranding] = useState<SystemBranding>(() => getSystemBranding());

  useEffect(() => {
    applySystemBrandingToDocument(branding);
  }, [branding]);

  useEffect(() => {
    const onChange = () => setBranding(getSystemBranding());
    const onStorage = (e: StorageEvent) => {
      if (e.key === STORAGE_KEY) onChange();
    };
    window.addEventListener(EVENT_NAME, onChange);
    window.addEventListener('storage', onStorage);
    return () => {
      window.removeEventListener(EVENT_NAME, onChange);
      window.removeEventListener('storage', onStorage);
    };
  }, []);

  return branding;
}

export function getSystemFullName(branding: SystemBranding = getSystemBranding()): string {
  return branding.subtitle ? `${branding.name} — ${branding.subtitle}` : branding.name;
}
