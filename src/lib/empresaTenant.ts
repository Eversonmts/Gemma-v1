const ACTIVE_EMPRESA_SLUG_KEY = 'gema_active_empresa_slug';
export const DEFAULT_EMPRESA_SLUG = 'sabor-caipira';

let currentEmpresaId: string | null = null;
let currentEmpresaSlug: string = (() => {
  if (typeof window === 'undefined') return DEFAULT_EMPRESA_SLUG;
  try {
    return window.localStorage.getItem(ACTIVE_EMPRESA_SLUG_KEY) || DEFAULT_EMPRESA_SLUG;
  } catch {
    return DEFAULT_EMPRESA_SLUG;
  }
})();

export function setActiveEmpresaTenant(id: string | null, slug?: string | null) {
  currentEmpresaId = id || null;
  if (slug) {
    currentEmpresaSlug = slug;
    if (typeof window !== 'undefined') {
      try {
        window.localStorage.setItem(ACTIVE_EMPRESA_SLUG_KEY, slug);
      } catch {
        // ignora erro de storage
      }
    }
  }
}

export function getActiveEmpresaId(): string | null {
  return currentEmpresaId;
}

export function getActiveEmpresaSlug(): string {
  return currentEmpresaSlug || DEFAULT_EMPRESA_SLUG;
}
