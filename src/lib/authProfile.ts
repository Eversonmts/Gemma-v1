import { supabase } from './supabase';
import { EquipePermission, TeamRole, UsuarioEquipe } from '../types/gema';

export const EQUIPE_PROFILE_COLUMNS = [
  'id',
  'created_at',
  'auth_user_id',
  'nome',
  'email',
  'perfil',
  'ativo',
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
  reason?: 'unauthenticated' | 'not_linked' | 'inactive' | 'query_error';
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

/**
 * Carrega o perfil interno exclusivamente a partir do usuário autenticado na
 * sessão ativa do Supabase Auth (sem aceitar UUID arbitrário externo).
 */
export async function fetchAuthenticatedTeamProfile(): Promise<ProfileLookupResult> {
  const { data: sessionData, error: sessionErr } = await supabase.auth.getSession();
  const authUserId = sessionData?.session?.user?.id;

  if (sessionErr || !authUserId) {
    return {
      ok: false,
      reason: 'unauthenticated',
      message: 'Sessão não autenticada.',
      error: sessionErr || undefined,
    };
  }

  const { data, error } = await supabase
    .from('usuarios_equipe')
    .select(EQUIPE_PROFILE_COLUMNS)
    .or(`auth_user_id.eq.${authUserId},id.eq.${authUserId}`)
    .order('ativo', { ascending: false })
    .limit(1)
    .maybeSingle();

  if (error) {
    return {
      ok: false,
      reason: 'query_error',
      message: 'Erro ao consultar perfil interno na equipe. Acesso bloqueado.',
      error,
    };
  }

  const baseProfile = data
    ? ({
        ...(data as unknown as UsuarioEquipe),
        auth_user_id: (data as unknown as UsuarioEquipe).auth_user_id || authUserId,
      } as UsuarioEquipe)
    : null;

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

  return resolveTeamProfileRows(normalizedRow ? [normalizedRow] : []);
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

export async function checkHasPermission(
  perm: EquipePermission
): Promise<{ data: boolean; error: unknown }> {
  const { data, error } = await supabase.rpc('has_permission', { perm });
  return { data: Boolean(data), error: error ?? null };
}
