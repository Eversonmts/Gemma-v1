import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { supabase } from '../lib/supabase';
import type { EmpresaAtiva, ModulosAtivos } from '../types/gema';

export type { EmpresaAtiva, ModulosAtivos };

const DEFAULT_EMPRESA_SLUG = 'sabor-caipira';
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

function applyEmpresaCssVariables(corPrimaria?: string | null, corSecundaria?: string | null) {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  const primary =
    corPrimaria && /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/.test(corPrimaria.trim())
      ? corPrimaria.trim()
      : DEFAULT_PRIMARY;
  const secondary =
    corSecundaria && /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/.test(corSecundaria.trim())
      ? corSecundaria.trim()
      : DEFAULT_SECONDARY;

  root.style.setProperty('--empresa-primary', primary);
  root.style.setProperty('--empresa-secondary', secondary);
}

interface EmpresaContextValue {
  empresaId: string | null;
  empresa: EmpresaAtiva | null;
  modulosAtivos: ModulosAtivos;
  loading: boolean;
  error: string | null;
  refreshEmpresa: () => Promise<void>;
}

const EmpresaContext = createContext<EmpresaContextValue>({
  empresaId: null,
  empresa: null,
  modulosAtivos: { ...ALL_MODULES_TRUE },
  loading: true,
  error: null,
  refreshEmpresa: async () => {},
});

const FALLBACK_EMPRESA: EmpresaAtiva = {
  id: '',
  nome: 'Sabor Caipira',
  slug: DEFAULT_EMPRESA_SLUG,
  logo_url: null,
  favicon_url: null,
  cor_primaria: DEFAULT_PRIMARY,
  cor_secundaria: DEFAULT_SECONDARY,
  chave_pix: null,
  whatsapp_oficial: null,
  metodos_pagamento: null,
  modulos_ativos: { ...ALL_MODULES_TRUE },
  status_assinatura: 'ativo',
};

export function EmpresaProvider({ children }: { children: React.ReactNode }) {
  const [empresa, setEmpresa] = useState<EmpresaAtiva | null>(null);
  const [modulosAtivos, setModulosAtivos] = useState<ModulosAtivos>({ ...ALL_MODULES_TRUE });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadEmpresa = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const { data, error: fetchErr } = await supabase
        .from('empresas')
        .select(
          'id, nome, slug, logo_url, favicon_url, cor_primaria, cor_secundaria, chave_pix, whatsapp_oficial, metodos_pagamento, modulos_ativos, status_assinatura'
        )
        .eq('slug', DEFAULT_EMPRESA_SLUG)
        .limit(1)
        .maybeSingle();

      if (fetchErr) {
        // Fallback seguro para não travar o app caso a tabela ainda não esteja acessível
        setEmpresa(FALLBACK_EMPRESA);
        setModulosAtivos({ ...ALL_MODULES_TRUE });
        applyEmpresaCssVariables(DEFAULT_PRIMARY, DEFAULT_SECONDARY);
        setError(fetchErr.message || null);
        return;
      }

      if (!data) {
        setEmpresa(FALLBACK_EMPRESA);
        setModulosAtivos({ ...ALL_MODULES_TRUE });
        applyEmpresaCssVariables(DEFAULT_PRIMARY, DEFAULT_SECONDARY);
        return;
      }

      const normalizedModulos = normalizeModulosAtivos(data.modulos_ativos, data.slug || DEFAULT_EMPRESA_SLUG);
      const nextEmpresa: EmpresaAtiva = {
        id: data.id,
        nome: data.nome || 'Sabor Caipira',
        slug: data.slug || DEFAULT_EMPRESA_SLUG,
        logo_url: data.logo_url ?? null,
        favicon_url: data.favicon_url ?? null,
        cor_primaria: data.cor_primaria ?? DEFAULT_PRIMARY,
        cor_secundaria: data.cor_secundaria ?? DEFAULT_SECONDARY,
        chave_pix: data.chave_pix ?? null,
        whatsapp_oficial: data.whatsapp_oficial ?? null,
        metodos_pagamento: data.metodos_pagamento ?? null,
        modulos_ativos: normalizedModulos,
        status_assinatura: data.status_assinatura ?? 'ativo',
      };

      setEmpresa(nextEmpresa);
      setModulosAtivos(normalizedModulos);
      applyEmpresaCssVariables(nextEmpresa.cor_primaria, nextEmpresa.cor_secundaria);
    } catch (err: any) {
      setEmpresa(FALLBACK_EMPRESA);
      setModulosAtivos({ ...ALL_MODULES_TRUE });
      applyEmpresaCssVariables(DEFAULT_PRIMARY, DEFAULT_SECONDARY);
      setError(err?.message || 'Erro ao carregar empresa ativa');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    applyEmpresaCssVariables(DEFAULT_PRIMARY, DEFAULT_SECONDARY);
    void loadEmpresa();
  }, [loadEmpresa]);

  const empresaId = empresa?.id ? empresa.id : null;

  return (
    <EmpresaContext.Provider
      value={{
        empresaId,
        empresa,
        modulosAtivos,
        loading,
        error,
        refreshEmpresa: loadEmpresa,
      }}
    >
      {children}
    </EmpresaContext.Provider>
  );
}

export function useEmpresaAtiva() {
  return useContext(EmpresaContext);
}
