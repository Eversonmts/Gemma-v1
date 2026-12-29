import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { supabase } from '../lib/supabase';
import {
  DEFAULT_EMPRESA_SLUG,
  getActiveEmpresaSlug,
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

function normalizeModulosAtivos(raw: unknown, slug: string): ModulosAtivos {
  const isSaborCaipira = slug === DEFAULT_EMPRESA_SLUG;
  const fallbackVal = isSaborCaipira ? true : false;
  const base: ModulosAtivos = {
    pedidos: fallbackVal,
    entregas: fallbackVal,
    clientes: fallbackVal,
    produtos: fallbackVal,
    grade_variacoes: fallbackVal,
    etiquetas: fallbackVal,
    pdv: fallbackVal,
    financeiro: fallbackVal,
    fiado_revenda: fallbackVal,
    crediario: fallbackVal,
    comissoes: fallbackVal,
    crm_remarketing: fallbackVal,
    loja_virtual: fallbackVal,
  };

  if (!raw || typeof raw !== 'object') {
    return isSaborCaipira ? { ...ALL_MODULES_TRUE } : base;
  }

  const record = raw as Record<string, unknown>;
  const result: ModulosAtivos = { ...base };
  for (const key of Object.keys(record)) {
    const val = record[key];
    if (typeof val === 'boolean') {
      result[key] = val;
    } else if (val === null || val === undefined) {
      result[key] = isSaborCaipira ? true : false;
    } else {
      result[key] = Boolean(val);
    }
  }

  if (isSaborCaipira) {
    for (const k of Object.keys(ALL_MODULES_TRUE)) {
      if (result[k] === undefined || result[k] === null) {
        result[k] = true;
      }
    }
  }

  return result;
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

  if (emp.seo_titulo) {
    document.title = emp.seo_titulo;
  } else if (emp.nome) {
    document.title = emp.nome;
  }

  if (emp.seo_descricao) {
    const metaDesc = document.querySelector('meta[name="description"]');
    if (metaDesc) {
      metaDesc.setAttribute('content', emp.seo_descricao);
    }
  }

  if (emp.favicon_url) {
    let link = document.querySelector('link[rel="icon"]') as HTMLLinkElement | null;
    if (!link) {
      link = document.createElement('link');
      link.rel = 'icon';
      document.head.appendChild(link);
    }
    link.href = emp.favicon_url;
  }
}

interface EmpresaContextValue {
  empresaId: string | null;
  empresa: EmpresaAtiva | null;
  modulosAtivos: ModulosAtivos;
  loading: boolean;
  error: string | null;
  refreshEmpresa: () => Promise<void>;
  switchEmpresa: (slug: string) => Promise<void>;
}

const EmpresaContext = createContext<EmpresaContextValue>({
  empresaId: null,
  empresa: null,
  modulosAtivos: { ...ALL_MODULES_TRUE },
  loading: true,
  error: null,
  refreshEmpresa: async () => {},
  switchEmpresa: async () => {},
});

const FALLBACK_EMPRESA: EmpresaAtiva = {
  id: '',
  nome: 'Sabor Caipira',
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
  modulos_ativos: { ...ALL_MODULES_TRUE },
  status_assinatura: 'ativa',
  valor_mensalidade: null,
  proximo_vencimento: null,
  dominio_customizado: null,
};

const EMPRESA_SELECT_COLS =
  'id, nome, slug, logo_url, favicon_url, cor_primaria, cor_secundaria, seo_titulo, seo_descricao, seo_imagem_url, whatsapp_oficial, chave_pix, metodos_pagamento, modulos_ativos, status_assinatura, valor_mensalidade, proximo_vencimento, dominio_customizado';

const EMPRESA_SELECT_COLS_LEGACY =
  'id, nome, slug, logo_url, favicon_url, cor_primaria, cor_secundaria, seo_titulo, seo_descricao, seo_imagem_url, whatsapp_oficial, chave_pix, metodos_pagamento, modulos_ativos, status_assinatura, valor_mensalidade, proximo_vencimento';

export function EmpresaProvider({ children }: { children: React.ReactNode }) {
  const [empresa, setEmpresa] = useState<EmpresaAtiva | null>(null);
  const [modulosAtivos, setModulosAtivos] = useState<ModulosAtivos>({ ...ALL_MODULES_TRUE });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadEmpresaBySlug = useCallback(async (targetSlug?: string) => {
    const slugToLoad = (targetSlug || getActiveEmpresaSlug() || DEFAULT_EMPRESA_SLUG).trim();
    setLoading(true);
    setError(null);
    try {
      let { data, error: fetchErr } = await supabase
        .from('empresas')
        .select(EMPRESA_SELECT_COLS)
        .eq('slug', slugToLoad)
        .limit(1)
        .maybeSingle();

      // Fallback se coluna opcional dominio_customizado ainda não existir no banco
      if (fetchErr && /dominio_customizado/i.test(String(fetchErr.message || ''))) {
        const retryLegacy = await supabase
          .from('empresas')
          .select(EMPRESA_SELECT_COLS_LEGACY)
          .eq('slug', slugToLoad)
          .limit(1)
          .maybeSingle();
        data = retryLegacy.data ? ({ ...retryLegacy.data, dominio_customizado: null } as any) : null;
        fetchErr = retryLegacy.error;
      }

      // Se o slug salvo não existir mais, cai para a matriz 'sabor-caipira'
      if (!fetchErr && !data && slugToLoad !== DEFAULT_EMPRESA_SLUG) {
        let retry = await supabase
          .from('empresas')
          .select(EMPRESA_SELECT_COLS)
          .eq('slug', DEFAULT_EMPRESA_SLUG)
          .limit(1)
          .maybeSingle();
        if (retry.error && /dominio_customizado/i.test(String(retry.error.message || ''))) {
          const retryLegacy = await supabase
            .from('empresas')
            .select(EMPRESA_SELECT_COLS_LEGACY)
            .eq('slug', DEFAULT_EMPRESA_SLUG)
            .limit(1)
            .maybeSingle();
          retry = {
            ...retryLegacy,
            data: retryLegacy.data
              ? ({ ...retryLegacy.data, dominio_customizado: null } as any)
              : null,
          };
        }
        data = retry.data;
        fetchErr = retry.error;
      }

      if (fetchErr || !data) {
        setActiveEmpresaTenant(null, DEFAULT_EMPRESA_SLUG);
        setEmpresa(FALLBACK_EMPRESA);
        setModulosAtivos({ ...ALL_MODULES_TRUE });
        applyEmpresaBranding(FALLBACK_EMPRESA);
        setError(fetchErr?.message || null);
        return;
      }

      const resolvedSlug = data.slug || DEFAULT_EMPRESA_SLUG;
      const normalizedModulos = normalizeModulosAtivos(data.modulos_ativos, resolvedSlug);
      const nextEmpresa: EmpresaAtiva = {
        id: data.id,
        nome: data.nome || 'Sabor Caipira',
        slug: resolvedSlug,
        logo_url: data.logo_url ?? null,
        favicon_url: data.favicon_url ?? null,
        cor_primaria: data.cor_primaria ?? DEFAULT_PRIMARY,
        cor_secundaria: data.cor_secundaria ?? DEFAULT_SECONDARY,
        seo_titulo: data.seo_titulo ?? null,
        seo_descricao: data.seo_descricao ?? null,
        seo_imagem_url: data.seo_imagem_url ?? null,
        whatsapp_oficial: data.whatsapp_oficial ?? null,
        chave_pix: data.chave_pix ?? null,
        metodos_pagamento: (data.metodos_pagamento as Record<string, any> | null) ?? null,
        modulos_ativos: normalizedModulos,
        status_assinatura: data.status_assinatura ?? 'ativa',
        valor_mensalidade:
          data.valor_mensalidade !== null && data.valor_mensalidade !== undefined
            ? Number(data.valor_mensalidade)
            : null,
        proximo_vencimento: data.proximo_vencimento ?? null,
        dominio_customizado: (data as any).dominio_customizado ?? null,
      };

      setActiveEmpresaTenant(nextEmpresa.id, nextEmpresa.slug);
      setEmpresa(nextEmpresa);
      setModulosAtivos(normalizedModulos);
      applyEmpresaBranding(nextEmpresa);
    } catch (err: any) {
      setActiveEmpresaTenant(null, DEFAULT_EMPRESA_SLUG);
      setEmpresa(FALLBACK_EMPRESA);
      setModulosAtivos({ ...ALL_MODULES_TRUE });
      applyEmpresaBranding(FALLBACK_EMPRESA);
      setError(err?.message || 'Erro ao carregar empresa ativa');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadEmpresaBySlug();
  }, [loadEmpresaBySlug]);

  const refreshEmpresa = useCallback(async () => {
    await loadEmpresaBySlug(empresa?.slug || getActiveEmpresaSlug());
  }, [loadEmpresaBySlug, empresa?.slug]);

  const switchEmpresa = useCallback(
    async (slug: string) => {
      await loadEmpresaBySlug(slug);
    },
    [loadEmpresaBySlug]
  );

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
      }}
    >
      {children}
    </EmpresaContext.Provider>
  );
}

export function useEmpresaAtiva() {
  return useContext(EmpresaContext);
}
