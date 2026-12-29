import { createClient } from '@supabase/supabase-js';
import {
  supabase,
  supabaseAnonKey,
  supabaseUrl,
} from './supabase';
import type { EmpresaAtiva, ModulosAtivos, SaasFatura } from '../types/gema';

export const SAAS_BASE_DOMAIN = 'lojaqui.com.br';

export function getEmpresaStoreUrl(slug: string): string {
  const clean = String(slug || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-]/g, '');
  return `https://${clean}.${SAAS_BASE_DOMAIN}`;
}

export function getEmpresaPanelUrl(slug: string): string {
  return `${getEmpresaStoreUrl(slug)}/painel`;
}

export function generateProvisionalPassword(length = 10): string {
  const upper = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  const lower = 'abcdefghijkmnpqrstuvwxyz';
  const digits = '23456789';
  const symbols = '@#$';
  const all = upper + lower + digits;

  const pick = (pool: string): string => {
    if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
      const buf = new Uint32Array(1);
      crypto.getRandomValues(buf);
      return pool[buf[0] % pool.length];
    }
    return pool[Math.floor(Math.random() * pool.length)];
  };

  const chars: string[] = [pick(upper), pick(lower), pick(digits), pick(symbols)];
  while (chars.length < Math.max(8, length)) {
    chars.push(pick(all));
  }

  // Fisher-Yates shuffle
  for (let i = chars.length - 1; i > 0; i -= 1) {
    let j = 0;
    if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
      const buf = new Uint32Array(1);
      crypto.getRandomValues(buf);
      j = buf[0] % (i + 1);
    } else {
      j = Math.floor(Math.random() * (i + 1));
    }
    const tmp = chars[i];
    chars[i] = chars[j];
    chars[j] = tmp;
  }

  return chars.join('');
}

export function buildWhatsAppAccessMessage(params: {
  empresaNome: string;
  slug: string;
  email: string;
  senhaProvisoria?: string;
  dominioCustomizado?: string | null;
}): string {
  const storeUrl = getEmpresaStoreUrl(params.slug);
  const panelUrl = getEmpresaPanelUrl(params.slug);
  const customDomain = String(params.dominioCustomizado || '').trim();

  const lines = [
    `*Dados de acesso — ${params.empresaNome}*`,
    '',
    `🛍️ *Loja Pública:* ${storeUrl}`,
  ];
  if (customDomain) {
    const formattedCustom = /^https?:\/\//i.test(customDomain)
      ? customDomain
      : `https://${customDomain}`;
    lines.push(`🌐 *Domínio próprio:* ${formattedCustom}`);
  }
  lines.push(
    `🔐 *Painel do Lojista:* ${panelUrl}`,
    '',
    `📧 *E-mail:* ${params.email || '(não informado)'}`,
    `🔑 *Senha provisória:* ${params.senhaProvisoria || '(informe sua senha ou clique em Esqueci minha senha)'}`,
    '',
    'No primeiro acesso, o sistema pedirá para você criar uma nova senha pessoal.'
  );
  return lines.join('\n');
}

/**
 * Formata estritamente YYYY-MM-DD (ou ISO timestamp) para DD/MM/AAAA
 * sem nunca inverter dia e mês por causa do fuso ou locale do navegador.
 */
export function formatDateDDMMYYYY(raw?: string | null): string {
  if (!raw) return '';
  const trimmed = String(raw).trim();
  if (!trimmed) return '';

  const isoMatch = /^(\d{4})-(\d{2})-(\d{2})/.exec(trimmed);
  if (isoMatch) {
    return `${isoMatch[3]}/${isoMatch[2]}/${isoMatch[1]}`;
  }

  const brMatch = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(trimmed);
  if (brMatch) {
    return trimmed;
  }

  return trimmed;
}

/**
 * Formata entrada digitada para máscara DD/MM/AAAA.
 */
export function maskDateDDMMYYYY(value: string): string {
  const digits = value.replace(/\D/g, '').slice(0, 8);
  if (digits.length <= 2) return digits;
  if (digits.length <= 4) return `${digits.slice(0, 2)}/${digits.slice(2)}`;
  return `${digits.slice(0, 2)}/${digits.slice(2, 4)}/${digits.slice(4)}`;
}

/**
 * Converte estritamente DD/MM/AAAA para YYYY-MM-DD validando calendário real.
 */
export function parseDateDDMMYYYYToISO(br: string): string | null {
  const trimmed = br.trim();
  if (!trimmed) return '';
  const match = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(trimmed);
  if (!match) return null;
  const day = Number(match[1]);
  const month = Number(match[2]);
  const year = Number(match[3]);
  if (year < 2000 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) {
    return null;
  }
  const testDate = new Date(Date.UTC(year, month - 1, day));
  if (
    testDate.getUTCFullYear() !== year ||
    testDate.getUTCMonth() !== month - 1 ||
    testDate.getUTCDate() !== day
  ) {
    return null;
  }
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

const EMPRESAS_SELECT_WITH_DOMAIN =
  'id, nome, slug, logo_url, favicon_url, cor_primaria, cor_secundaria, seo_titulo, seo_descricao, seo_imagem_url, whatsapp_oficial, chave_pix, metodos_pagamento, modulos_ativos, status_assinatura, valor_mensalidade, proximo_vencimento, dominio_customizado';

const EMPRESAS_SELECT_LEGACY =
  'id, nome, slug, logo_url, favicon_url, cor_primaria, cor_secundaria, seo_titulo, seo_descricao, seo_imagem_url, whatsapp_oficial, chave_pix, metodos_pagamento, modulos_ativos, status_assinatura, valor_mensalidade, proximo_vencimento';

export async function fetchTodasEmpresas(): Promise<{
  data: EmpresaAtiva[];
  error: any | null;
}> {
  let { data, error } = await supabase
    .from('empresas')
    .select(EMPRESAS_SELECT_WITH_DOMAIN)
    .order('nome', { ascending: true });

  if (error && /dominio_customizado/i.test(String(error.message || ''))) {
    const legacy = await supabase
      .from('empresas')
      .select(EMPRESAS_SELECT_LEGACY)
      .order('nome', { ascending: true });
    data = (legacy.data || []).map((r: any) => ({ ...r, dominio_customizado: null }));
    error = legacy.error;
  }

  if (error) return { data: [], error };
  return {
    data: ((data || []) as any[]).map((row) => ({
      ...row,
      dominio_customizado: row.dominio_customizado ?? null,
      valor_mensalidade:
        row.valor_mensalidade !== null && row.valor_mensalidade !== undefined
          ? Number(row.valor_mensalidade)
          : null,
    })),
    error: null,
  };
}

export async function fetchSaasFaturas(empresaId?: string | null): Promise<{
  data: SaasFatura[];
  error: any | null;
}> {
  let query = supabase
    .from('saas_faturas')
    .select(
      'id, empresa_id, competencia, valor, data_vencimento, data_pagamento, forma_pagamento, status, observacao'
    )
    .order('data_vencimento', { ascending: false });

  if (empresaId) {
    query = query.eq('empresa_id', empresaId);
  }

  const { data, error } = await query;
  if (error) return { data: [], error };
  return {
    data: ((data || []) as any[]).map((row) => ({
      ...row,
      valor: Number(row.valor) || 0,
    })),
    error: null,
  };
}

export interface EmpresaOwnerAdmin {
  id: string;
  nome: string;
  email: string;
  auth_user_id?: string | null;
  perfil: string;
  ativo: boolean;
  trocar_senha_primeiro_acesso?: boolean | null;
}

export async function fetchEmpresaOwnerAdmin(empresaId: string): Promise<{
  data: EmpresaOwnerAdmin | null;
  error: any | null;
}> {
  let { data, error } = await supabase
    .from('usuarios_equipe')
    .select('id, nome, email, auth_user_id, perfil, ativo, trocar_senha_primeiro_acesso')
    .eq('empresa_id', empresaId)
    .eq('perfil', 'admin')
    .order('ativo', { ascending: false })
    .order('created_at', { ascending: true })
    .limit(1)
    .maybeSingle();

  if (error && /trocar_senha_primeiro_acesso/i.test(String(error.message || ''))) {
    const legacy = await supabase
      .from('usuarios_equipe')
      .select('id, nome, email, auth_user_id, perfil, ativo')
      .eq('empresa_id', empresaId)
      .eq('perfil', 'admin')
      .order('ativo', { ascending: false })
      .order('created_at', { ascending: true })
      .limit(1)
      .maybeSingle();
    data = legacy.data
      ? ({ ...legacy.data, trocar_senha_primeiro_acesso: false } as any)
      : null;
    error = legacy.error;
  }

  if (error) return { data: null, error };
  return { data: (data as EmpresaOwnerAdmin | null) ?? null, error: null };
}

export async function updateEmpresaOwnerEmail(params: {
  ownerTeamId: string;
  email: string;
}): Promise<{ ok: boolean; error?: any }> {
  const cleanEmail = params.email.trim().toLowerCase();
  const { error } = await supabase
    .from('usuarios_equipe')
    .update({ email: cleanEmail })
    .eq('id', params.ownerTeamId);
  if (error) return { ok: false, error };
  return { ok: true };
}

export interface ResetOwnerPasswordInput {
  empresaId: string;
  ownerTeamId?: string | null;
  ownerAuthUserId?: string | null;
  ownerName?: string | null;
  ownerEmail: string;
  newPassword: string;
  mode: 'create' | 'reset';
}

export interface ResetOwnerPasswordResult {
  ok: boolean;
  authUpdated: boolean;
  flagUpdated: boolean;
  emailUpdated: boolean;
  via?: 'server_admin_api' | 'edge_function' | 'ephemeral_signup' | 'db_flag_only';
  warning?: string;
  error?: string;
}

export async function resetOrSetEmpresaOwnerPassword(
  input: ResetOwnerPasswordInput
): Promise<ResetOwnerPasswordResult> {
  const cleanEmail = input.ownerEmail.trim().toLowerCase();
  const cleanPassword = input.newPassword;

  if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
    return {
      ok: false,
      authUpdated: false,
      flagUpdated: false,
      emailUpdated: false,
      error: 'Informe um e-mail de acesso válido para o lojista.',
    };
  }
  if (cleanPassword.length < 6) {
    return {
      ok: false,
      authUpdated: false,
      flagUpdated: false,
      emailUpdated: false,
      error: 'A senha deve ter pelo menos 6 caracteres.',
    };
  }

  // 1. Tenta rota backend segura (/api/saas/owner-password) com service role no servidor
  try {
    const { data: sessionData } = await supabase.auth.getSession();
    const accessToken = sessionData?.session?.access_token;
    if (accessToken) {
      const resp = await fetch('/api/saas/owner-password', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${accessToken}`,
        },
        body: JSON.stringify({
          empresaId: input.empresaId,
          ownerTeamId: input.ownerTeamId || undefined,
          ownerAuthUserId: input.ownerAuthUserId || undefined,
          ownerName: input.ownerName || undefined,
          ownerEmail: cleanEmail,
          newPassword: cleanPassword,
          setForceChange: true,
        }),
      });
      const body = (await resp.json().catch(() => null)) as any;
      if (resp.ok && body?.ok && body?.authUpdated) {
        return {
          ok: true,
          authUpdated: true,
          flagUpdated: body.flagUpdated !== false,
          emailUpdated: body.emailUpdated !== false,
          via: 'server_admin_api',
          warning: body.warning,
        };
      }
      if (body && body.fallback !== true && resp.status >= 400 && resp.status < 500) {
        return {
          ok: false,
          authUpdated: false,
          flagUpdated: false,
          emailUpdated: false,
          error: body.error || 'Não foi possível redefinir a senha no servidor.',
        };
      }
    }
  } catch {
    // Segue para Edge Function fallback
  }

  // 2. Tenta Supabase Edge Function (admin-set-password) se implantada
  try {
    const { data: fnData, error: fnError } = await supabase.functions.invoke(
      'admin-set-password',
      {
        body: {
          empresa_id: input.empresaId,
          usuario_id: input.ownerTeamId || undefined,
          auth_user_id: input.ownerAuthUserId || undefined,
          email: cleanEmail,
          password: cleanPassword,
          trocar_senha_primeiro_acesso: true,
        },
      }
    );
    if (!fnError && (fnData as any)?.ok !== false) {
      return {
        ok: true,
        authUpdated: true,
        flagUpdated: true,
        emailUpdated: true,
        via: 'edge_function',
      };
    }
  } catch {
    // Segue para fallback abaixo
  }

  // 3. No modo "create", tenta provisionar usuário novo no Auth sem sair da sessão atual
  if (input.mode === 'create' && supabaseUrl && supabaseAnonKey) {
    try {
      const tempClient = createClient(supabaseUrl, supabaseAnonKey, {
        auth: {
          persistSession: false,
          autoRefreshToken: false,
          detectSessionInUrl: false,
        },
      });
      const { data: signUpData, error: signUpErr } = await tempClient.auth.signUp({
        email: cleanEmail,
        password: cleanPassword,
        options: {
          data: input.ownerName ? { name: input.ownerName } : undefined,
        },
      });
      await tempClient.auth.signOut().catch(() => {});

      const createdAuthId = signUpData?.user?.id || null;
      if (!signUpErr && createdAuthId) {
        const updatePayload: Record<string, any> = {
          email: cleanEmail,
          auth_user_id: createdAuthId,
          trocar_senha_primeiro_acesso: true,
        };
        let flagUpdated = true;
        let dbQuery = supabase.from('usuarios_equipe').update(updatePayload);
        dbQuery = input.ownerTeamId
          ? dbQuery.eq('id', input.ownerTeamId)
          : dbQuery.eq('empresa_id', input.empresaId).eq('perfil', 'admin');
        let { error: dbErr } = await dbQuery;
        if (dbErr && /trocar_senha_primeiro_acesso/i.test(String(dbErr.message || ''))) {
          flagUpdated = false;
          let retryQuery = supabase
            .from('usuarios_equipe')
            .update({ email: cleanEmail, auth_user_id: createdAuthId });
          retryQuery = input.ownerTeamId
            ? retryQuery.eq('id', input.ownerTeamId)
            : retryQuery.eq('empresa_id', input.empresaId).eq('perfil', 'admin');
          const retry = await retryQuery;
          dbErr = retry.error;
        }
        return {
          ok: true,
          authUpdated: true,
          flagUpdated: flagUpdated && !dbErr,
          emailUpdated: !dbErr,
          via: 'ephemeral_signup',
          warning: !signUpData?.session
            ? 'Conta criada no Auth. Caso a confirmação de e-mail esteja ativa no Supabase, confirme o e-mail em Authentication → Users.'
            : undefined,
        };
      }
    } catch {
      // Segue para flag DB
    }
  }

  // 4. Fallback honesto: grava email + trocar_senha_primeiro_acesso = true em usuarios_equipe
  let flagUpdated = false;
  let emailUpdated = false;
  if (input.ownerTeamId || input.empresaId) {
    let upd = supabase.from('usuarios_equipe').update({
      email: cleanEmail,
      trocar_senha_primeiro_acesso: true,
    });
    upd = input.ownerTeamId
      ? upd.eq('id', input.ownerTeamId)
      : upd.eq('empresa_id', input.empresaId).eq('perfil', 'admin');
    const { error: flagErr } = await upd;
    if (!flagErr) {
      flagUpdated = true;
      emailUpdated = true;
    } else if (/trocar_senha_primeiro_acesso/i.test(String(flagErr.message || ''))) {
      let updEmail = supabase.from('usuarios_equipe').update({ email: cleanEmail });
      updEmail = input.ownerTeamId
        ? updEmail.eq('id', input.ownerTeamId)
        : updEmail.eq('empresa_id', input.empresaId).eq('perfil', 'admin');
      const { error: emailErr } = await updEmail;
      emailUpdated = !emailErr;
    }
  }

  return {
    ok: false,
    authUpdated: false,
    flagUpdated,
    emailUpdated,
    via: 'db_flag_only',
    error: flagUpdated
      ? 'E-mail e troca obrigatória no 1º acesso salvos, mas para alterar a senha diretamente no Supabase Auth configure SUPABASE_SERVICE_ROLE_KEY no servidor (ou publique a Edge Function admin-set-password). Você também pode usar "Enviar e-mail de redefinição".'
      : 'Não foi possível alterar a senha diretamente no Supabase Auth. Configure SUPABASE_SERVICE_ROLE_KEY no servidor (ou publique a Edge Function admin-set-password), ou envie o e-mail de redefinição.',
  };
}

export interface CriarEmpresaSaasInput {
  p_nome: string;
  p_slug: string;
  p_whatsapp?: string | null;
  p_chave_pix?: string | null;
  p_cor_primaria?: string | null;
  p_cor_secundaria?: string | null;
  p_seo_titulo?: string | null;
  p_seo_descricao?: string | null;
  p_valor_mensalidade: number;
  p_dias_teste: number;
  p_modulos: ModulosAtivos;
  p_dono_nome: string;
  p_dono_email: string;
  p_dono_slug: string;
}

/**
 * RPC exata:
 * rpc_criar_empresa_saas(p_nome, p_slug, p_whatsapp, p_chave_pix, p_cor_primaria, p_cor_secundaria, p_seo_titulo, p_seo_descricao, p_valor_mensalidade, p_dias_teste, p_modulos, p_dono_nome, p_dono_email, p_dono_slug)
 */
export async function criarEmpresaSaas(
  input: CriarEmpresaSaasInput
): Promise<{ ok: boolean; data?: any; error?: any }> {
  try {
    const { data, error } = await supabase.rpc('rpc_criar_empresa_saas', {
      p_nome: input.p_nome.trim(),
      p_slug: input.p_slug.trim().toLowerCase(),
      p_whatsapp: input.p_whatsapp?.trim() || null,
      p_chave_pix: input.p_chave_pix?.trim() || null,
      p_cor_primaria: input.p_cor_primaria?.trim() || '#4B0BDB',
      p_cor_secundaria: input.p_cor_secundaria?.trim() || '#24105F',
      p_seo_titulo: input.p_seo_titulo?.trim() || input.p_nome.trim(),
      p_seo_descricao: input.p_seo_descricao?.trim() || null,
      p_valor_mensalidade: Number(input.p_valor_mensalidade) || 0,
      p_dias_teste: Math.max(0, Math.floor(Number(input.p_dias_teste) || 0)),
      p_modulos: input.p_modulos || {},
      p_dono_nome: input.p_dono_nome.trim(),
      p_dono_email: input.p_dono_email.trim().toLowerCase(),
      p_dono_slug: input.p_dono_slug.trim().toLowerCase(),
    });

    if (error) return { ok: false, error };
    return { ok: true, data };
  } catch (err: any) {
    return { ok: false, error: err };
  }
}

/**
 * RPC exata:
 * rpc_registrar_pagamento_saas(p_fatura_id, p_forma_pagamento, p_data_pagamento)
 */
export async function registrarPagamentoSaas(params: {
  p_fatura_id: string;
  p_forma_pagamento: string;
  p_data_pagamento: string;
}): Promise<{ ok: boolean; data?: any; error?: any }> {
  try {
    const { data, error } = await supabase.rpc('rpc_registrar_pagamento_saas', {
      p_fatura_id: params.p_fatura_id,
      p_forma_pagamento: params.p_forma_pagamento,
      p_data_pagamento: params.p_data_pagamento,
    });

    if (error) return { ok: false, error };
    return { ok: true, data };
  } catch (err: any) {
    return { ok: false, error: err };
  }
}

export async function atualizarEmpresaSaas(
  empresaId: string,
  payload: Partial<EmpresaAtiva>
): Promise<{ ok: boolean; error?: any; warning?: string }> {
  try {
    const clean: Record<string, any> = {};
    const allowed: Array<keyof EmpresaAtiva> = [
      'nome',
      'logo_url',
      'favicon_url',
      'cor_primaria',
      'cor_secundaria',
      'seo_titulo',
      'seo_descricao',
      'seo_imagem_url',
      'whatsapp_oficial',
      'chave_pix',
      'metodos_pagamento',
      'modulos_ativos',
      'status_assinatura',
      'valor_mensalidade',
      'proximo_vencimento',
      'dominio_customizado',
    ];
    for (const key of allowed) {
      if (key in payload) {
        clean[key] = payload[key];
      }
    }

    let { error } = await supabase
      .from('empresas')
      .update(clean)
      .eq('id', empresaId);

    if (
      error &&
      'dominio_customizado' in clean &&
      /dominio_customizado/i.test(String(error.message || ''))
    ) {
      const { dominio_customizado: _omitted, ...withoutDomain } = clean;
      const retry = await supabase
        .from('empresas')
        .update(withoutDomain)
        .eq('id', empresaId);
      if (retry.error) return { ok: false, error: retry.error };
      return {
        ok: true,
        warning:
          'Dados salvos, mas a coluna "dominio_customizado" ainda não existe na tabela empresas do banco.',
      };
    }

    if (error) return { ok: false, error };
    return { ok: true };
  } catch (err: any) {
    return { ok: false, error: err };
  }
}
