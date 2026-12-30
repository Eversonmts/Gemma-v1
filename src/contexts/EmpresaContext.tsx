import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { supabase } from '../lib/supabase';
import { emitSessionExpired, isJwtExpiredError, SESSION_EXPIRED_MESSAGE } from '../lib/authSession';
import {
  DEFAULT_EMPRESA_SLUG,
  getActiveEmpresaSlug,
  resetEmpresaTenantState,
  resolveUrlEmpresaHostname,
  resolveUrlEmpresaSlug,
  setActiveEmpresaTenant,
} from '../lib/empresaTenant';
import type { EmpresaAtiva, ModulosAtivos } from '../types/gema';

export type { EmpresaAtiva, ModulosAtivos };

const DEFAULT_PRIMARY = '#4B0BDB';
const DEFAULT_SECONDARY = '#24105F';

const ALL_MODULES_TRUE: ModulosAtivos = {
  pedidos: true,
  entregas: true,
  clientes: true,
  produtos: true,
  grade_variacoes: true,
  etiquetas: true,
  pdv: true,
  financeiro: true,
  fiado_revenda: true,
  crediario: true,
  comissoes: true,
  crm_remarketing: true,
  loja_virtual: true,
};

const EMPTY_MODULES_FALSE: ModulosAtivos = {
  pedidos: false,
  entregas: false,
  clientes: false,
  produtos: false,
  grade_variacoes: false,
  etiquetas: false,
  pdv: false,
  financeiro: false,
  fiado_revenda: false,
  crediario: false,
  comissoes: false,
  crm_remarketing: false,
  loja_virtual: false,
};

function normalizeModulosAtivos(raw: unknown, slug: string): ModulosAtivos {
  const isSaborCaipira = slug === DEFAULT_EMPRESA_SLUG;
  const fallbackVal = isSaborCaipira;
  const base: ModulosAtivos = fallbackVal
    ? { ...ALL_MODULES_TRUE }
    : { ...EMPTY_MODULES_FALSE };

  if (!raw || typeof raw !== 'object') {
    return base;
  }

  const record = raw as Record<string, unknown>;
  const result: ModulosAtivos = { ...base };
  for (const key of Object.keys(record)) {
    const val = record[key];
    if (typeof val === 'boolean') {
      result[key] = val;
    } else if (val === null || val === undefined) {
      result[key] = fallbackVal;
    } else {
      result[key] = Boolean(val);
    }
  }

  return result;
}

function isSafeBrandingUrl(raw?: string | null): boolean {
  if (!raw) return false;
  const trimmed = raw.trim();
  if (!trimmed) return false;
  if (trimmed.startsWith('/')) return true;
  if (/^https?:\/\//i.test(trimmed)) return true;
  return /^data:image\/(png|jpe?g|webp|gif|svg\+xml|x-icon|vnd\.microsoft\.icon);base64,/i.test(
    trimmed
  );
}

function setMetaContent(
  selector: string,
  attrName: 'name' | 'property',
  attrValue: string,
  content: string
) {
  if (typeof document === 'undefined') return;
  let el = document.querySelector(selector) as HTMLMetaElement | null;
  if (!el) {
    el = document.createElement('meta');
    el.setAttribute(attrName, attrValue);
    document.head.appendChild(el);
  }
  el.setAttribute('content', content);
}

function applyEmpresaBranding(emp: EmpresaAtiva) {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  const primary =
    emp.cor_primaria && /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/.test(emp.cor_primaria.trim())
      ? emp.cor_primaria.trim()
      : DEFAULT_PRIMARY;
  const secondary =
    emp.cor_secundaria && /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/.test(emp.cor_secundaria.trim())
      ? emp.cor_secundaria.trim()
      : DEFAULT_SECONDARY;

  root.style.setProperty('--empresa-primary', primary);
  root.style.setProperty('--empresa-secondary', secondary);

  const shareTitle = String(emp.seo_titulo || emp.nome || '').trim();
  const shareDesc = String(emp.seo_descricao || emp.loja_descricao || '').trim();

  if (shareTitle) {
    document.title = shareTitle;
    setMetaContent('meta[property="og:title"]', 'property', 'og:title', shareTitle);
    setMetaContent('meta[name="twitter:title"]', 'name', 'twitter:title', shareTitle);
    setMetaContent('meta[name="apple-mobile-web-app-title"]', 'name', 'apple-mobile-web-app-title', emp.nome || shareTitle);
  }

  if (shareDesc) {
    setMetaContent('meta[name="description"]', 'name', 'description', shareDesc);
    setMetaContent('meta[property="og:description"]', 'property', 'og:description', shareDesc);
    setMetaContent('meta[name="twitter:description"]', 'name', 'twitter:description', shareDesc);
  }

  const resolvePublicMetaImg = (raw?: string | null): string => {
    if (!isSafeBrandingUrl(raw)) return '';
    const trimmed = String(raw || '').trim();
    if (/^data:/i.test(trimmed) || /^blob:/i.test(trimmed)) return '';
    if (/^https?:\/\//i.test(trimmed)) return trimmed;
    if (trimmed.startsWith('/') && !trimmed.startsWith('//')) {
      return `${window.location.origin}${trimmed}`;
    }
    return '';
  };

  const aparencia =
    emp.loja_aparencia_config && typeof emp.loja_aparencia_config === 'object'
      ? (emp.loja_aparencia_config as Record<string, any>)
      : {};
  const imgUrl =
    resolvePublicMetaImg(emp.seo_imagem_url) ||
    resolvePublicMetaImg(emp.logo_url) ||
    resolvePublicMetaImg(aparencia.banner_url) ||
    resolvePublicMetaImg(emp.favicon_url);

  setMetaContent(
    'meta[property="og:url"]',
    'property',
    'og:url',
    `${window.location.origin}${window.location.pathname}`
  );
  if (imgUrl) {
    setMetaContent('meta[property="og:image"]', 'property', 'og:image', imgUrl);
    setMetaContent('meta[name="twitter:image"]', 'name', 'twitter:image', imgUrl);
    setMetaContent('meta[name="twitter:card"]', 'name', 'twitter:card', 'summary_large_image');
  }

  setMetaContent('meta[name="theme-color"]', 'name', 'theme-color', primary);

  const iconHref = isSafeBrandingUrl(emp.favicon_url)
    ? emp.favicon_url!.trim()
    : isSafeBrandingUrl(emp.logo_url)
      ? emp.logo_url!.trim()
      : '';

  if (iconHref) {
    let iconLink = document.querySelector('link[rel="icon"]') as HTMLLinkElement | null;
    if (!iconLink) {
      iconLink = document.createElement('link');
      iconLink.rel = 'icon';
      document.head.appendChild(iconLink);
    }
    iconLink.href = iconHref;

    let appleLink = document.querySelector(
      'link[rel="apple-touch-icon"]'
    ) as HTMLLinkElement | null;
    if (!appleLink) {
      appleLink = document.createElement('link');
      appleLink.rel = 'apple-touch-icon';
      document.head.appendChild(appleLink);
    }
    appleLink.href = iconHref;
  }
}

function isMissingRpcError(err: any): boolean {
  const code = String(err?.code || '');
  const msg = String(err?.message || '').toLowerCase();
  return (
    code === '42883' ||
    code === 'PGRST202' ||
    (msg.includes('function') && msg.includes('does not exist')) ||
    msg.includes('could not find the function') ||
    msg.includes('schema cache')
  );
}

// Projeção estritamente pública: nunca solicita valor_mensalidade ou proximo_vencimento
const EMPRESA_PUBLIC_SELECT_COLS =
  'id, nome, slug, logo_url, favicon_url, cor_primaria, cor_secundaria, seo_titulo, seo_descricao, seo_imagem_url, whatsapp_oficial, chave_pix, metodos_pagamento, modulos_ativos, status_assinatura, dominio_customizado, loja_descricao, loja_modalidade, loja_checkout_config, loja_frete_config, loja_aparencia_config, loja_personalizacao_ativa';

const EMPRESA_PUBLIC_SELECT_COLS_LEGACY =
  'id, nome, slug, logo_url, favicon_url, cor_primaria, cor_secundaria, seo_titulo, seo_descricao, seo_imagem_url, whatsapp_oficial, chave_pix, metodos_pagamento, modulos_ativos, status_assinatura';

function isEmpresaSchemaMismatchError(err: any): boolean {
  const msg = String(err?.message || '').toLowerCase();
  const code = String(err?.code || '');
  return (
    code === '42703' ||
    code === 'PGRST204' ||
    /dominio_customizado|loja_descricao|loja_modalidade|loja_checkout_config|loja_frete_config|loja_aparencia_config|loja_personalizacao_ativa/i.test(
      msg
    )
  );
}

function mapPublicEmpresaRow(raw: Record<string, any>, requestedSlug: string): EmpresaAtiva {
  const resolvedSlug = String(raw.slug || requestedSlug || DEFAULT_EMPRESA_SLUG).trim();
  const normalizedModulos = normalizeModulosAtivos(raw.modulos_ativos, resolvedSlug);
  return {
    id: String(raw.id || ''),
    nome: String(raw.nome || '').trim() || resolvedSlug,
    slug: resolvedSlug,
    logo_url: raw.logo_url ?? null,
    favicon_url: raw.favicon_url ?? null,
    cor_primaria: raw.cor_primaria ?? DEFAULT_PRIMARY,
    cor_secundaria: raw.cor_secundaria ?? DEFAULT_SECONDARY,
    seo_titulo: raw.seo_titulo ?? null,
    seo_descricao: raw.seo_descricao ?? null,
    seo_imagem_url: raw.seo_imagem_url ?? null,
    whatsapp_oficial: raw.whatsapp_oficial ?? null,
    chave_pix: raw.chave_pix ?? null,
    metodos_pagamento: (raw.metodos_pagamento as Record<string, any> | null) ?? null,
    modulos_ativos: normalizedModulos,
    status_assinatura: raw.status_assinatura ?? 'ativa',
    valor_mensalidade: null,
    proximo_vencimento: null,
    dominio_customizado: raw.dominio_customizado ?? null,
    loja_descricao: raw.loja_descricao ?? null,
    loja_modalidade: raw.loja_modalidade === 'nacional' ? 'nacional' : 'regional',
    loja_checkout_config:
      raw.loja_checkout_config && typeof raw.loja_checkout_config === 'object'
        ? (raw.loja_checkout_config as Record<string, any>)
        : null,
    loja_frete_config:
      raw.loja_frete_config && typeof raw.loja_frete_config === 'object'
        ? (raw.loja_frete_config as Record<string, any>)
        : null,
    loja_aparencia_config:
      raw.loja_aparencia_config && typeof raw.loja_aparencia_config === 'object'
        ? (raw.loja_aparencia_config as Record<string, any>)
        : null,
    loja_personalizacao_ativa: Boolean(raw.loja_personalizacao_ativa),
  };
}

function unwrapRpcEmpresaRow(data: unknown): Record<string, any> | null {
  if (!data) return null;
  if (Array.isArray(data)) {
    return data[0] && typeof data[0] === 'object'
      ? (data[0] as Record<string, any>)
      : null;
  }
  if (typeof data === 'object') {
    const obj = data as Record<string, any>;
    if (obj.empresa && typeof obj.empresa === 'object') {
      return obj.empresa as Record<string, any>;
    }
    return obj;
  }
  return null;
}

interface EmpresaContextValue {
  empresaId: string | null;
  empresa: EmpresaAtiva | null;
  modulosAtivos: ModulosAtivos;
  loading: boolean;
  error: string | null;
  refreshEmpresa: () => Promise<void>;
  switchEmpresa: (slug: string) => Promise<void>;
  switchEmpresaById: (id: string) => Promise<void>;
  resetEmpresa: () => void;
}

const EmpresaContext = createContext<EmpresaContextValue>({
  empresaId: null,
  empresa: null,
  modulosAtivos: { ...EMPTY_MODULES_FALSE },
  loading: true,
  error: null,
  refreshEmpresa: async () => {},
  switchEmpresa: async () => {},
  switchEmpresaById: async () => {},
  resetEmpresa: () => {},
});

const EMPTY_EMPRESA_FALLBACK: EmpresaAtiva = {
  id: '',
  nome: 'GEMA',
  slug: DEFAULT_EMPRESA_SLUG,
  logo_url: null,
  favicon_url: null,
  cor_primaria: DEFAULT_PRIMARY,
  cor_secundaria: DEFAULT_SECONDARY,
  seo_titulo: null,
  seo_descricao: null,
  seo_imagem_url: null,
  whatsapp_oficial: null,
  chave_pix: null,
  metodos_pagamento: null,
  modulos_ativos: { ...EMPTY_MODULES_FALSE },
  status_assinatura: 'ativa',
  valor_mensalidade: null,
  proximo_vencimento: null,
  dominio_customizado: null,
  loja_descricao: null,
  loja_modalidade: 'regional',
  loja_checkout_config: null,
  loja_frete_config: null,
  loja_aparencia_config: null,
  loja_personalizacao_ativa: false,
};

function sanitizeHostFilterValue(raw?: string | null): string {
  const clean = String(raw || '').trim().toLowerCase().replace(/\.+$/, '');
  return /^[a-z0-9.-]+$/.test(clean) ? clean : '';
}

function sanitizeSlugFilterValue(raw?: string | null): string {
  const clean = String(raw || '').trim().toLowerCase();
  return /^[a-z0-9-]+$/.test(clean) ? clean : '';
}

async function fetchPublicEmpresaFromRpcOrFallback(
  slug: string,
  hostname?: string | null
): Promise<{ data: Record<string, any> | null; error: any | null }> {
  const safeHost = sanitizeHostFilterValue(hostname);
  const safeSlug = sanitizeSlugFilterValue(slug);

  // 1. Caminho preferencial e seguro: RPC SECURITY DEFINER (tenta hostname/domínio e depois slug)
  const rpcCandidates = [safeHost, safeSlug].filter(
    (v, idx, arr) => Boolean(v) && arr.indexOf(v) === idx
  );

  for (const candidate of rpcCandidates) {
    const rpcRes = await supabase.rpc('loja_empresa_publica', { p_slug: candidate });
    if (!rpcRes.error) {
      const unwrapped = unwrapRpcEmpresaRow(rpcRes.data);
      if (unwrapped) {
        return { data: unwrapped, error: null };
      }
      continue;
    }

    if (!isMissingRpcError(rpcRes.error)) {
      return { data: null, error: rpcRes.error };
    }
    break;
  }

  // 2. Fallback de compatibilidade enquanto a RPC loja_empresa_publica não for publicada no banco
  //    (ainda projeta apenas colunas públicas — sem valor_mensalidade/proximo_vencimento)
  let query = supabase
    .from('empresas')
    .select(EMPRESA_PUBLIC_SELECT_COLS);

  if (safeHost && safeSlug) {
    query = query.or(`dominio_customizado.eq.${safeHost},slug.eq.${safeSlug}`);
  } else if (safeHost) {
    query = query.eq('dominio_customizado', safeHost);
  } else {
    query = query.eq('slug', safeSlug || slug);
  }

  let { data, error } = await query.limit(1).maybeSingle();

  if (error && isEmpresaSchemaMismatchError(error)) {
    const retryLegacy = await supabase
      .from('empresas')
      .select(EMPRESA_PUBLIC_SELECT_COLS_LEGACY)
      .eq('slug', safeSlug || slug)
      .limit(1)
      .maybeSingle();
    data = retryLegacy.data
      ? ({ ...retryLegacy.data, dominio_customizado: null } as any)
      : null;
    error = retryLegacy.error;
  }

  return { data: (data as Record<string, any> | null) ?? null, error };
}

export function EmpresaProvider({ children }: { children: React.ReactNode }) {
  const [empresa, setEmpresa] = useState<EmpresaAtiva | null>(null);
  const [modulosAtivos, setModulosAtivos] = useState<ModulosAtivos>({ ...EMPTY_MODULES_FALSE });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadEmpresaBySlug = useCallback(
    async (targetSlug?: string, options?: { allowDefaultFallback?: boolean }) => {
      const explicitHostname = targetSlug ? null : resolveUrlEmpresaHostname();
      const explicitUrlSlug = resolveUrlEmpresaSlug();
      const slugToLoad = (
        targetSlug ||
        explicitUrlSlug ||
        getActiveEmpresaSlug() ||
        DEFAULT_EMPRESA_SLUG
      )
        .trim()
        .toLowerCase();

      // Não permite fallback silencioso para Sabor Caipira quando outro tenant foi pedido explicitamente
      const allowFallbackToDefault =
        options?.allowDefaultFallback !== undefined
          ? options.allowDefaultFallback
          : !targetSlug && !explicitUrlSlug && !explicitHostname;

      setLoading(true);
      setError(null);
      try {
        let { data, error: fetchErr } = await fetchPublicEmpresaFromRpcOrFallback(
          slugToLoad,
          explicitHostname
        );

        if (
          !fetchErr &&
          !data &&
          allowFallbackToDefault &&
          slugToLoad !== DEFAULT_EMPRESA_SLUG
        ) {
          const retry = await fetchPublicEmpresaFromRpcOrFallback(DEFAULT_EMPRESA_SLUG);
          data = retry.data;
          fetchErr = retry.error;
        }

        if (fetchErr || !data) {
          if (slugToLoad !== DEFAULT_EMPRESA_SLUG && !allowFallbackToDefault) {
            setActiveEmpresaTenant(null, slugToLoad);
            setEmpresa(null);
            setModulosAtivos({ ...EMPTY_MODULES_FALSE });
            setError(
              fetchErr?.message || `Empresa "${slugToLoad}" não encontrada.`
            );
            return;
          }

          setActiveEmpresaTenant(null, DEFAULT_EMPRESA_SLUG);
          const fallback = {
            ...EMPTY_EMPRESA_FALLBACK,
            modulos_ativos: { ...ALL_MODULES_TRUE },
          };
          setEmpresa(fallback);
          setModulosAtivos({ ...ALL_MODULES_TRUE });
          applyEmpresaBranding(fallback);
          setError(fetchErr?.message || null);
          return;
        }

        const nextEmpresa = mapPublicEmpresaRow(data, slugToLoad);
        setActiveEmpresaTenant(nextEmpresa.id, nextEmpresa.slug);
        setEmpresa(nextEmpresa);
        setModulosAtivos(nextEmpresa.modulos_ativos || { ...EMPTY_MODULES_FALSE });
        applyEmpresaBranding(nextEmpresa);
      } catch (err: any) {
        setActiveEmpresaTenant(null, slugToLoad);
        setEmpresa(null);
        setModulosAtivos({ ...EMPTY_MODULES_FALSE });
        setError(err?.message || 'Erro ao carregar empresa ativa');
      } finally {
        setLoading(false);
      }
    },
    []
  );

  const loadEmpresaById = useCallback(async (targetId: string) => {
    const cleanId = String(targetId || '').trim();
    if (!cleanId) return;

    setLoading(true);
    setError(null);
    try {
      let { data, error: fetchErr } = await supabase
        .from('empresas')
        .select(EMPRESA_PUBLIC_SELECT_COLS)
        .eq('id', cleanId)
        .limit(1)
        .maybeSingle();

      if (fetchErr && isEmpresaSchemaMismatchError(fetchErr)) {
        const retryLegacy = await supabase
          .from('empresas')
          .select(EMPRESA_PUBLIC_SELECT_COLS_LEGACY)
          .eq('id', cleanId)
          .limit(1)
          .maybeSingle();
        data = retryLegacy.data
          ? ({ ...retryLegacy.data, dominio_customizado: null } as any)
          : null;
        fetchErr = retryLegacy.error;
      }

      if (fetchErr || !data) {
        if (fetchErr && isJwtExpiredError(fetchErr)) {
          emitSessionExpired(SESSION_EXPIRED_MESSAGE);
          setError(SESSION_EXPIRED_MESSAGE);
          return;
        }
        setError(fetchErr?.message || 'Empresa vinculada ao usuário não encontrada.');
        return;
      }

      const nextEmpresa = mapPublicEmpresaRow(data as Record<string, any>, '');
      setActiveEmpresaTenant(nextEmpresa.id, nextEmpresa.slug);
      setEmpresa(nextEmpresa);
      setModulosAtivos(nextEmpresa.modulos_ativos || { ...EMPTY_MODULES_FALSE });
      applyEmpresaBranding(nextEmpresa);
    } catch (err: any) {
      if (isJwtExpiredError(err)) {
        emitSessionExpired(SESSION_EXPIRED_MESSAGE);
        setError(SESSION_EXPIRED_MESSAGE);
        return;
      }
      setError(err?.message || 'Erro ao carregar empresa do usuário.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadEmpresaBySlug();
  }, [loadEmpresaBySlug]);

  const refreshEmpresa = useCallback(async () => {
    if (empresa?.id) {
      await loadEmpresaById(empresa.id);
      return;
    }
    await loadEmpresaBySlug(empresa?.slug || getActiveEmpresaSlug());
  }, [loadEmpresaById, loadEmpresaBySlug, empresa?.id, empresa?.slug]);

  const switchEmpresa = useCallback(
    async (slug: string) => {
      await loadEmpresaBySlug(slug, { allowDefaultFallback: false });
    },
    [loadEmpresaBySlug]
  );

  const switchEmpresaById = useCallback(
    async (id: string) => {
      await loadEmpresaById(id);
    },
    [loadEmpresaById]
  );

  const resetEmpresa = useCallback(() => {
    resetEmpresaTenantState();
    setEmpresa(null);
    setModulosAtivos({ ...EMPTY_MODULES_FALSE });
    setError(null);
    if (resolveUrlEmpresaHostname() || resolveUrlEmpresaSlug()) {
      void loadEmpresaBySlug(undefined, { allowDefaultFallback: false });
    }
  }, [loadEmpresaBySlug]);

  const empresaId = empresa?.id ? empresa.id : null;

  return (
    <EmpresaContext.Provider
      value={{
        empresaId,
        empresa,
        modulosAtivos,
        loading,
        error,
        refreshEmpresa,
        switchEmpresa,
        switchEmpresaById,
        resetEmpresa,
      }}
    >
      {children}
    </EmpresaContext.Provider>
  );
}

export function useEmpresaAtiva() {
  return useContext(EmpresaContext);
}
