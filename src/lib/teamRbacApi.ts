import { ensureFreshSession, supabase } from './supabase';
import { emitSessionExpired, SESSION_EXPIRED_MESSAGE } from './authSession';
import {
  AccessStatus,
  GranularPermissionMap,
  RoleTemplateDef,
} from './rbacCatalog';
import { TeamRole } from '../types/gema';

export interface GeminiIntegrationStatus {
  status: 'nao_configurada' | 'configurada' | 'funcionando' | 'erro';
  source: 'vault' | 'env' | 'none';
  hint: string | null;
  vaultConfigured: boolean;
  vaultAvailable: boolean;
  envConfigured: boolean;
  lastTestedAt: string | null;
  lastTestMessage: string | null;
  missingMigration?: boolean;
  serviceRoleMissing?: boolean;
  hostingNote?: string;
  tableError?: string;
}

export interface TeamMemberFull {
  id: string;
  auth_user_id: string | null;
  empresa_id: string;
  nome: string;
  email: string;
  telefone: string | null;
  perfil: TeamRole;
  cargo: string | null;
  ativo: boolean;
  status_acesso: AccessStatus;
  observacoes_admin: string | null;
  trocar_senha_primeiro_acesso: boolean;
  ultimo_acesso_em: string | null;
  auth_last_sign_in_at: string | null;
  bloqueado_em: string | null;
  bloqueado_motivo: string | null;
  perfil_modelo_id: string | null;
  permissoes_granulares: GranularPermissionMap;
  created_at: string;
  is_super_admin: boolean;
}

export interface TeamAuditEntry {
  id: string;
  empresa_id: string;
  usuario_alvo_id: string | null;
  usuario_alvo_nome: string | null;
  autor_id: string | null;
  autor_nome: string;
  acao: string;
  resumo: string;
  detalhes: Record<string, any>;
  created_at: string;
}

export interface ApiCallResult<T> {
  ok: boolean;
  data?: T;
  error?: string;
  warning?: string;
  missingMigration?: boolean;
  serviceRoleMissing?: boolean;
  serverConfigError?: boolean;
  httpStatus?: number;
}

function buildHeadersWithToken(token: string, base?: HeadersInit): Headers {
  const headers = new Headers(base);
  headers.set('Authorization', `Bearer ${token}`);
  if (!headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  return headers;
}

async function getBearerHeaders(forceRefresh = false): Promise<Headers | null> {
  const sessionRes = await ensureFreshSession({
    forceRefresh,
    notifyOnExpire: false,
  });
  const token = sessionRes.session?.access_token;
  if (!token) return null;
  return buildHeadersWithToken(token);
}

async function authedFetch<T>(url: string, init: RequestInit = {}): Promise<ApiCallResult<T>> {
  const headers = await getBearerHeaders(false);
  if (!headers) {
    emitSessionExpired(SESSION_EXPIRED_MESSAGE);
    return { ok: false, error: SESSION_EXPIRED_MESSAGE };
  }
  try {
    let res = await fetch(url, { ...init, headers });
    let json = await res.json().catch(() => null);

    // Se o servidor rejeitou o JWT (401) e não é erro de configuração do servidor,
    // força a renovação da sessão e tenta novamente uma única vez.
    if (res.status === 401 && !json?.serverConfigError) {
      const refreshed = await ensureFreshSession({
        forceRefresh: true,
        notifyOnExpire: false,
      });
      if (!refreshed.ok || !refreshed.session?.access_token) {
        emitSessionExpired(SESSION_EXPIRED_MESSAGE);
        return { ok: false, error: SESSION_EXPIRED_MESSAGE };
      }

      const retryHeaders = buildHeadersWithToken(
        refreshed.session.access_token,
        init.headers
      );
      res = await fetch(url, { ...init, headers: retryHeaders });
      json = await res.json().catch(() => null);
    }

    if (!res.ok || !json?.ok) {
      const contentType = res.headers.get('content-type') || '';
      const realError =
        String(json?.error || '').trim() ||
        (!contentType.includes('application/json')
          ? `Rota indisponível (${res.status} ${res.statusText || 'resposta não JSON'}).`
          : `Falha HTTP ${res.status}${res.statusText ? ` (${res.statusText})` : ''}.`);
      console.error(`[TeamRbacApi] Erro em ${init.method || 'GET'} ${url}:`, {
        status: res.status,
        contentType,
        body: json ?? 'non-json',
      });
      return {
        ok: false,
        httpStatus: res.status,
        missingMigration: Boolean(json?.missingMigration),
        serviceRoleMissing: Boolean(json?.serviceRoleMissing),
        serverConfigError: Boolean(json?.serverConfigError),
        error: realError,
      };
    }
    return {
      ok: true,
      data: json.data as T,
      missingMigration: Boolean(json?.missingMigration) || undefined,
      warning: typeof json?.warning === 'string' && json.warning.trim() ? json.warning.trim() : undefined,
    };
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err || 'Erro de rede');
    console.error(`[TeamRbacApi] Falha de comunicação em ${init.method || 'GET'} ${url}:`, err);
    return { ok: false, error: `Falha de comunicação com o servidor: ${detail}` };
  }
}

// ---------- MÓDULO 1: INTEGRAÇÕES & GOOGLE GEMINI ----------

export function fetchGeminiIntegrationStatus(
  empresaId?: string | null
): Promise<ApiCallResult<GeminiIntegrationStatus>> {
  const qs = empresaId ? `?empresaId=${encodeURIComponent(empresaId)}` : '';
  return authedFetch<GeminiIntegrationStatus>(`/api/integrations/gemini${qs}`, {
    method: 'GET',
  });
}

export function saveGeminiIntegrationKey(
  apiKey: string,
  empresaId?: string | null
): Promise<ApiCallResult<GeminiIntegrationStatus>> {
  return authedFetch<GeminiIntegrationStatus>('/api/integrations/gemini', {
    method: 'PUT',
    body: JSON.stringify({ empresaId: empresaId || undefined, apiKey }),
  });
}

export function removeGeminiIntegrationKey(
  empresaId?: string | null
): Promise<ApiCallResult<GeminiIntegrationStatus>> {
  const qs = empresaId ? `?empresaId=${encodeURIComponent(empresaId)}` : '';
  return authedFetch<GeminiIntegrationStatus>(`/api/integrations/gemini${qs}`, {
    method: 'DELETE',
  });
}

export function testGeminiIntegrationKey(
  empresaId?: string | null
): Promise<ApiCallResult<{ working: boolean; message: string; status: GeminiIntegrationStatus }>> {
  return authedFetch('/api/integrations/gemini/test', {
    method: 'POST',
    body: JSON.stringify({ empresaId: empresaId || undefined }),
  });
}

// ---------- MÓDULO 2 & 3: EQUIPE, RBAC, CREDENCIAIS & AUDITORIA ----------

function mapDbRowToTeamMember(
  m: Record<string, any>,
  fallbackEmpresaId: string
): TeamMemberFull {
  const perfil: TeamRole =
    m.perfil === 'admin' || m.perfil === 'entregador' ? m.perfil : 'vendedor';
  const ativo = m.ativo !== false;
  const statusAcesso: AccessStatus =
    m.status_acesso === 'bloqueado' ||
    m.status_acesso === 'inativo' ||
    m.status_acesso === 'ativo'
      ? m.status_acesso
      : ativo
        ? 'ativo'
        : 'inativo';

  return {
    id: String(m.id),
    auth_user_id: m.auth_user_id ? String(m.auth_user_id) : null,
    empresa_id: String(m.empresa_id || fallbackEmpresaId),
    nome: String(m.nome || ''),
    email: String(m.email || ''),
    telefone: m.telefone ? String(m.telefone) : null,
    perfil,
    cargo: m.cargo
      ? String(m.cargo)
      : perfil === 'admin'
        ? 'Administrador'
        : perfil === 'entregador'
          ? 'Entregador'
          : 'Vendedor',
    ativo,
    status_acesso: statusAcesso,
    observacoes_admin: m.observacoes_admin ? String(m.observacoes_admin) : null,
    trocar_senha_primeiro_acesso: Boolean(m.trocar_senha_primeiro_acesso),
    ultimo_acesso_em: m.ultimo_acesso_em ? String(m.ultimo_acesso_em) : null,
    auth_last_sign_in_at: null,
    bloqueado_em: m.bloqueado_em ? String(m.bloqueado_em) : null,
    bloqueado_motivo: m.bloqueado_motivo ? String(m.bloqueado_motivo) : null,
    perfil_modelo_id: m.perfil_modelo_id ? String(m.perfil_modelo_id) : null,
    permissoes_granulares:
      m.permissoes_granulares && typeof m.permissoes_granulares === 'object'
        ? m.permissoes_granulares
        : {},
    created_at: String(m.created_at || ''),
    is_super_admin: Boolean(m.is_super_admin),
  };
}

export async function fetchTeamOverview(
  empresaId?: string | null
): Promise<
  ApiCallResult<{
    empresaId: string;
    members: TeamMemberFull[];
    roleTemplates: RoleTemplateDef[];
    authApiAvailable: boolean;
    missingRolesTable?: boolean;
  }>
> {
  const qs = empresaId ? `?empresaId=${encodeURIComponent(empresaId)}` : '';
  const apiRes = await authedFetch<{
    empresaId: string;
    members: TeamMemberFull[];
    roleTemplates: RoleTemplateDef[];
    authApiAvailable: boolean;
    missingRolesTable?: boolean;
  }>(`/api/team/overview${qs}`, { method: 'GET' });

  if (apiRes.ok && apiRes.data) {
    return {
      ...apiRes,
      warning: apiRes.data.missingRolesTable
        ? 'Tabela de cargos/modelos personalizados (equipe_perfis_modelo) não encontrada. Exibindo os modelos padrão.'
        : undefined,
    };
  }

  // Fallback seguro: lê diretamente public.usuarios_equipe filtrado por empresa_id
  // respeitando as políticas RLS da sessão autenticada.
  const targetEmpresaId = String(empresaId || '').trim();
  if (!targetEmpresaId) {
    return apiRes;
  }

  console.warn(
    '[TeamRBAC] /api/team/overview indisponível; usando leitura direta de public.usuarios_equipe:',
    apiRes.error
  );

  const extendedCols =
    'id, auth_user_id, empresa_id, nome, email, telefone, perfil, cargo, ativo, status_acesso, observacoes_admin, trocar_senha_primeiro_acesso, ultimo_acesso_em, bloqueado_em, bloqueado_motivo, perfil_modelo_id, permissoes_granulares, created_at, is_super_admin';
  const legacyCols =
    'id, auth_user_id, empresa_id, nome, email, telefone, perfil, ativo, trocar_senha_primeiro_acesso, created_at, is_super_admin';

  let rawRows: Array<Record<string, any>> | null = null;
  let queryError: { code?: string; message?: string } | null = null;

  const extendedRes = await supabase
    .from('usuarios_equipe')
    .select(extendedCols)
    .eq('empresa_id', targetEmpresaId)
    .order('ativo', { ascending: false })
    .order('nome', { ascending: true });

  rawRows = extendedRes.data as Array<Record<string, any>> | null;
  queryError = extendedRes.error;

  if (
    queryError &&
    /column|42703|PGRST204/i.test(
      `${queryError.code || ''} ${queryError.message || ''}`
    )
  ) {
    console.warn(
      '[TeamRBAC] Colunas estendidas ausentes em public.usuarios_equipe; lendo colunas base:',
      queryError.message
    );
    const legacyRes = await supabase
      .from('usuarios_equipe')
      .select(legacyCols)
      .eq('empresa_id', targetEmpresaId)
      .order('ativo', { ascending: false })
      .order('nome', { ascending: true });
    rawRows = legacyRes.data as Array<Record<string, any>> | null;
    queryError = legacyRes.error;
  }

  if (queryError) {
    console.error('[TeamRBAC] Erro ao consultar public.usuarios_equipe:', queryError);
    return {
      ok: false,
      error: queryError.message || apiRes.error || 'Erro ao carregar funcionários.',
    };
  }

  const members = (rawRows || []).map((row) =>
    mapDbRowToTeamMember(row, targetEmpresaId)
  );

  let roleTemplates: RoleTemplateDef[] = [];
  let missingRolesTable = false;
  try {
    const rolesRes = await supabase
      .from('equipe_perfis_modelo')
      .select('*')
      .or(`empresa_id.is.null,empresa_id.eq.${targetEmpresaId}`)
      .order('sistema', { ascending: false })
      .order('nome', { ascending: true });
    if (rolesRes.error) {
      missingRolesTable = true;
      console.warn(
        '[TeamRBAC] Tabela equipe_perfis_modelo indisponível; usando modelos padrão:',
        rolesRes.error.message
      );
    } else if (Array.isArray(rolesRes.data)) {
      roleTemplates = rolesRes.data as RoleTemplateDef[];
    }
  } catch (err) {
    missingRolesTable = true;
    console.warn('[TeamRBAC] Falha opcional ao carregar equipe_perfis_modelo:', err);
  }

  return {
    ok: true,
    warning: missingRolesTable
      ? 'Funcionários carregados diretamente do banco. Modelos personalizados de cargos (equipe_perfis_modelo) não estão disponíveis ainda.'
      : undefined,
    data: {
      empresaId: targetEmpresaId,
      members,
      roleTemplates,
      authApiAvailable: false,
      missingRolesTable,
    },
  };
}

export function createTeamMemberApi(payload: {
  empresaId?: string | null;
  nome: string;
  telefone?: string;
  email: string;
  cargo: string;
  perfil: TeamRole;
  perfil_modelo_id?: string | null;
  permissoes_granulares: GranularPermissionMap;
  status_acesso: AccessStatus;
  observacoes_admin?: string;
  credentialMode: 'password' | 'invite';
  initialPassword?: string;
  forcePasswordChange?: boolean;
}): Promise<ApiCallResult<{ member: TeamMemberFull; inviteSent?: boolean }>> {
  return authedFetch('/api/team/members', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function updateTeamMemberApi(
  memberId: string,
  payload: {
    empresaId?: string | null;
    nome: string;
    telefone?: string;
    email: string;
    cargo: string;
    perfil: TeamRole;
    observacoes_admin?: string;
  }
): Promise<ApiCallResult<{ member: TeamMemberFull }>> {
  return authedFetch(`/api/team/members/${encodeURIComponent(memberId)}`, {
    method: 'PUT',
    body: JSON.stringify(payload),
  });
}

export function updateTeamMemberPermissionsApi(
  memberId: string,
  payload: {
    empresaId?: string | null;
    perfil_modelo_id?: string | null;
    cargo?: string;
    perfil?: TeamRole;
    permissoes_granulares: GranularPermissionMap;
  }
): Promise<ApiCallResult<{ member: TeamMemberFull }>> {
  return authedFetch(`/api/team/members/${encodeURIComponent(memberId)}/permissions`, {
    method: 'PUT',
    body: JSON.stringify(payload),
  });
}

export function updateTeamMemberStatusApi(
  memberId: string,
  payload: {
    empresaId?: string | null;
    status_acesso: AccessStatus;
    motivo?: string;
  }
): Promise<ApiCallResult<{ member: TeamMemberFull; authBanUpdated?: boolean }>> {
  return authedFetch(`/api/team/members/${encodeURIComponent(memberId)}/status`, {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function manageTeamMemberCredentialsApi(
  memberId: string,
  payload: {
    empresaId?: string | null;
    mode: 'reset_email' | 'temp_password' | 'revoke_sessions';
    tempPassword?: string;
    forcePasswordChange?: boolean;
    revokeSessions?: boolean;
  }
): Promise<ApiCallResult<{ message: string }>> {
  return authedFetch(`/api/team/members/${encodeURIComponent(memberId)}/credentials`, {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function saveCustomRoleTemplateApi(payload: {
  empresaId?: string | null;
  id?: string | null;
  nome: string;
  descricao?: string;
  perfil_base: TeamRole;
  permissoes: GranularPermissionMap;
}): Promise<ApiCallResult<{ role: RoleTemplateDef }>> {
  return authedFetch('/api/team/roles', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function fetchTeamAuditApi(
  empresaId?: string | null,
  limit = 100
): Promise<ApiCallResult<TeamAuditEntry[]>> {
  const params = new URLSearchParams();
  if (empresaId) params.set('empresaId', empresaId);
  params.set('limit', String(limit));
  const res = await authedFetch<TeamAuditEntry[]>(`/api/team/audit?${params.toString()}`, {
    method: 'GET',
  });
  if (res.ok) {
    return {
      ...res,
      data: Array.isArray(res.data) ? res.data : [],
    };
  }

  console.warn('[TeamRBAC] Auditoria indisponível (fallback seguro para lista vazia):', res.error);
  return {
    ok: true,
    data: [],
    missingMigration: Boolean(res.missingMigration),
    warning:
      res.error ||
      'Tabela de auditoria (equipe_auditoria) indisponível neste banco.',
  };
}

export function changeSelfPasswordApi(payload: {
  currentPassword: string;
  newPassword: string;
}): Promise<ApiCallResult<{ message: string }>> {
  return authedFetch<{ message: string }>('/api/team/self-password', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function completeFirstAccessApi(): Promise<ApiCallResult<{ message: string }>> {
  return authedFetch<{ message: string }>('/api/team/complete-first-access', {
    method: 'POST',
    body: JSON.stringify({}),
  });
}
