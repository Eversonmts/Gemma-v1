import { ensureFreshSession, supabase } from './supabase';
import { isJwtExpiredError, SESSION_EXPIRED_MESSAGE } from './authSession';
import { EquipePermission, TeamRole, UsuarioEquipe } from '../types/gema';

export const EQUIPE_PROFILE_COLUMNS = [
  'id',
  'created_at',
  'auth_user_id',
  'empresa_id',
  'nome',
  'email',
  'perfil',
  'ativo',
  'is_super_admin',
  'ver_dashboard',
  'ver_financeiro',
  'lancar_despesas',
  'ver_todos_clientes',
  'cadastrar_clientes',
  'editar_clientes',
  'excluir_clientes',
  'gerenciar_fiado_revenda',
  'criar_pedidos',
  'editar_pedidos',
  'excluir_pedidos',
  'mudar_status_entrega',
  'ver_historico_geral',
  'ver_produtos',
  'editar_produtos_estoque',
  'gerenciar_equipe',
  'tipo_chave_pix',
  'chave_pix',
].join(', ');

export interface ProfileLookupResult {
  ok: boolean;
  profile?: UsuarioEquipe;
  reason?: 'unauthenticated' | 'session_expired' | 'not_linked' | 'inactive' | 'query_error';
  message?: string;
  error?: unknown;
}

export function resolveTeamProfileRows(
  rows: UsuarioEquipe[]
): ProfileLookupResult {
  if (!rows || rows.length === 0) {
    return {
      ok: false,
      reason: 'not_linked',
      message:
        'Sua conta não possui perfil vinculado na equipe. Solicite acesso ao administrador.',
    };
  }

  if (rows.length === 1) {
    const profile = rows[0];
    if (profile.ativo !== true) {
      return {
        ok: false,
        reason: 'inactive',
        message: 'Sua conta está inativa ou bloqueada pela administração.',
      };
    }
    return { ok: true, profile };
  }

  const activeRows = rows.filter((r) => r.ativo === true);
  if (activeRows.length === 0) {
    return {
      ok: false,
      reason: 'inactive',
      message: 'Sua conta está inativa ou bloqueada pela administração.',
    };
  }
  if (activeRows.length > 1) {
    return {
      ok: false,
      reason: 'query_error',
      message:
        'Foram encontrados múltiplos perfis ativos vinculados ao mesmo usuário na equipe. Solicite ao administrador a remoção da duplicidade.',
    };
  }

  return { ok: true, profile: activeRows[0] };
}

function escapeIlikeLiteral(value: string): string {
  return value.replace(/[\\%_]/g, '\\$&');
}

/**
 * Carrega o perfil interno exclusivamente a partir do usuário autenticado na
 * sessão ativa do Supabase Auth (aceitando auth_user_id, id ou e-mail case-insensitive).
 */
export async function fetchAuthenticatedTeamProfile(): Promise<ProfileLookupResult> {
  const { data: sessionData, error: sessionErr } = await supabase.auth.getSession();
  let authUserId = sessionData?.session?.user?.id;
  let authUserEmail = String(sessionData?.session?.user?.email || '').trim().toLowerCase();

  if (sessionErr && isJwtExpiredError(sessionErr)) {
    const refreshed = await ensureFreshSession({ forceRefresh: true, notifyOnExpire: false });
    if (!refreshed.ok || !refreshed.session?.user?.id) {
      return {
        ok: false,
        reason: 'session_expired',
        message: SESSION_EXPIRED_MESSAGE,
        error: refreshed.error || sessionErr,
      };
    }
    authUserId = refreshed.session.user.id;
    authUserEmail = String(refreshed.session.user.email || authUserEmail).trim().toLowerCase();
  } else if (sessionErr || !authUserId) {
    return {
      ok: false,
      reason: 'unauthenticated',
      message: sessionErr?.message
        ? `Sessão não autenticada: ${sessionErr.message}`
        : 'Sessão não autenticada.',
      error: sessionErr || undefined,
    };
  }

  const queryProfile = async (userId: string, userEmail: string) => {
    const byId = await supabase
      .from('usuarios_equipe')
      .select(EQUIPE_PROFILE_COLUMNS)
      .or(`auth_user_id.eq.${userId},id.eq.${userId}`)
      .order('ativo', { ascending: false })
      .limit(1)
      .maybeSingle();

    if (byId.error || byId.data || !userEmail) {
      return byId;
    }

    return supabase
      .from('usuarios_equipe')
      .select(EQUIPE_PROFILE_COLUMNS)
      .ilike('email', escapeIlikeLiteral(userEmail))
      .order('ativo', { ascending: false })
      .limit(1)
      .maybeSingle();
  };

  let { data, error } = await queryProfile(authUserId, authUserEmail);

  if (error && isJwtExpiredError(error)) {
    const refreshed = await ensureFreshSession({ forceRefresh: true, notifyOnExpire: false });
    if (!refreshed.ok || !refreshed.session?.user?.id) {
      return {
        ok: false,
        reason: 'session_expired',
        message: SESSION_EXPIRED_MESSAGE,
        error,
      };
    }
    authUserId = refreshed.session.user.id;
    authUserEmail = String(refreshed.session.user.email || authUserEmail).trim().toLowerCase();
    const retry = await queryProfile(authUserId, authUserEmail);
    data = retry.data;
    error = retry.error;
  }

  if (error) {
    if (isJwtExpiredError(error)) {
      return {
        ok: false,
        reason: 'session_expired',
        message: SESSION_EXPIRED_MESSAGE,
        error,
      };
    }
    const rawDetail = (error as { message?: string })?.message || String(error);
    return {
      ok: false,
      reason: 'query_error',
      message: `Login autenticado, mas falha ao carregar perfil na equipe: ${rawDetail}`,
      error,
    };
  }

  if (!data) {
    const userLabel = authUserEmail || authUserId;
    return {
      ok: false,
      reason: 'not_linked',
      message: `Login autenticado (${userLabel}), mas nenhum perfil foi encontrado na equipe (usuarios_equipe).`,
    };
  }

  const baseProfile = {
    ...(data as unknown as UsuarioEquipe),
    auth_user_id: (data as unknown as UsuarioEquipe).auth_user_id || authUserId,
  } as UsuarioEquipe;

  let normalizedRow = baseProfile;
  if (baseProfile?.id) {
    try {
      const { data: fullRow, error: fullErr } = await supabase
        .from('usuarios_equipe')
        .select('*')
        .eq('id', baseProfile.id)
        .limit(1)
        .maybeSingle();
      if (!fullErr && fullRow && typeof fullRow === 'object') {
        normalizedRow = {
          ...baseProfile,
          ...(fullRow as unknown as Partial<UsuarioEquipe>),
          auth_user_id:
            (fullRow as unknown as UsuarioEquipe).auth_user_id ||
            baseProfile.auth_user_id ||
            authUserId,
        } as UsuarioEquipe;
      }
    } catch {
      // Optional columns fallback silently to base profile columns
    }
  }

  return resolveTeamProfileRows([normalizedRow]);
}

/**
 * Wrappers tipados para as funções auxiliares de autorização da Fase 1 no PostgreSQL.
 * A identidade é sempre resolvida no servidor a partir de auth.uid().
 */
export async function fetchCurrentEquipeId(): Promise<{
  data: string | null;
  error: unknown;
}> {
  const { data, error } = await supabase.rpc('current_equipe_id');
  return { data: (data as string | null) ?? null, error: error ?? null };
}

export async function fetchCurrentEquipePerfil(): Promise<{
  data: TeamRole | null;
  error: unknown;
}> {
  const { data, error } = await supabase.rpc('current_equipe_perfil');
  return { data: (data as TeamRole | null) ?? null, error: error ?? null };
}

export async function checkIsAdmin(): Promise<{ data: boolean; error: unknown }> {
  const { data, error } = await supabase.rpc('is_admin');
  return { data: Boolean(data), error: error ?? null };
}

export async function checkIsSuperAdmin(): Promise<{ data: boolean; error: unknown }> {
  const { data, error } = await supabase.rpc('is_super_admin');
  return { data: Boolean(data), error: error ?? null };
}

/**
 * Chama a função definitiva de autorização global no banco: public.eh_super_admin().
 */
export async function checkEhSuperAdmin(): Promise<{
  data: boolean;
  error: unknown;
}> {
  const { data, error } = await supabase.rpc('eh_super_admin');
  return { data: Boolean(data), error: error ?? null };
}

export async function checkHasPermission(
  perm: EquipePermission
): Promise<{ data: boolean; error: unknown }> {
  const { data, error } = await supabase.rpc('has_permission', { perm });
  return { data: Boolean(data), error: error ?? null };
}
