import { ensureFreshSession } from './supabase';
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
  missingMigration?: boolean;
  serviceRoleMissing?: boolean;
}

async function getBearerHeaders(): Promise<Headers | null> {
  const sessionRes = await ensureFreshSession({ notifyOnExpire: false });
  const token = sessionRes.session?.access_token;
  if (!token) return null;
  const headers = new Headers();
  headers.set('Authorization', `Bearer ${token}`);
  headers.set('Content-Type', 'application/json');
  return headers;
}

async function authedFetch<T>(url: string, init: RequestInit = {}): Promise<ApiCallResult<T>> {
  const headers = await getBearerHeaders();
  if (!headers) {
    return { ok: false, error: 'Sessão expirada. Faça login novamente.' };
  }
  try {
    const res = await fetch(url, { ...init, headers });
    const json = await res.json().catch(() => null);
    if (!res.ok || !json?.ok) {
      return {
        ok: false,
        missingMigration: Boolean(json?.missingMigration),
        serviceRoleMissing: Boolean(json?.serviceRoleMissing),
        error: String(json?.error || '').trim() || 'Não foi possível concluir a solicitação.',
      };
    }
    return { ok: true, data: json.data as T };
  } catch {
    return { ok: false, error: 'Falha de comunicação com o servidor.' };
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

export function fetchTeamOverview(
  empresaId?: string | null
): Promise<
  ApiCallResult<{
    empresaId: string;
    members: TeamMemberFull[];
    roleTemplates: RoleTemplateDef[];
    authApiAvailable: boolean;
  }>
> {
  const qs = empresaId ? `?empresaId=${encodeURIComponent(empresaId)}` : '';
  return authedFetch(`/api/team/overview${qs}`, { method: 'GET' });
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

export function fetchTeamAuditApi(
  empresaId?: string | null,
  limit = 100
): Promise<ApiCallResult<TeamAuditEntry[]>> {
  const params = new URLSearchParams();
  if (empresaId) params.set('empresaId', empresaId);
  params.set('limit', String(limit));
  return authedFetch<TeamAuditEntry[]>(`/api/team/audit?${params.toString()}`, {
    method: 'GET',
  });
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
