import { createClient } from '@supabase/supabase-js';
import {
  isSupabaseConfigured,
  supabase,
  supabaseAnonKey,
  supabaseConfigError,
  supabaseUrl,
} from './supabase';
import { EQUIPE_PROFILE_COLUMNS } from './authProfile';
import { getActiveEmpresaId } from './empresaTenant';
import { EquipePermission, TeamRole, UsuarioEquipe } from '../types/gema';

export type SellerPermissionsPayload = Record<EquipePermission, boolean>;

export interface CreateTeamMemberInput {
  nome: string;
  email: string;
  password: string;
  perfil?: TeamRole;
  permissions: SellerPermissionsPayload;
  existingAuthUserId?: string | null;
}

export interface CompleteTeamMemberWithoutSignUpInput {
  nome: string;
  email: string;
  perfil?: TeamRole;
  permissions: SellerPermissionsPayload;
  authUserId?: string | null;
}

export interface UpdateTeamMemberInput {
  memberId: string;
  nome?: string;
  email?: string;
  perfil?: TeamRole;
  ativo?: boolean;
  permissions?: Partial<SellerPermissionsPayload>;
}

export interface SetSellerActiveInput {
  memberId: string;
  ativo: boolean;
}

export interface SellerActionResult {
  ok: boolean;
  fullyLinked?: boolean;
  member?: UsuarioEquipe;
  message?: string;
  error?: string;
  partialAuthUserId?: string | null;
  authExistsWithoutTeamRow?: boolean;
  existingMemberId?: string | null;
}

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function buildBooleanPermissions(
  perfil: TeamRole,
  rawPermissions: Partial<SellerPermissionsPayload>
): SellerPermissionsPayload {
  const isSeller = perfil === 'vendedor';
  const isAdmin = perfil === 'admin';

  return {
    ver_dashboard: Boolean(rawPermissions.ver_dashboard),
    ver_financeiro: isAdmin ? Boolean(rawPermissions.ver_financeiro) : false,
    lancar_despesas: isAdmin ? Boolean(rawPermissions.lancar_despesas) : false,
    ver_todos_clientes: isSeller ? false : Boolean(rawPermissions.ver_todos_clientes),
    cadastrar_clientes: Boolean(rawPermissions.cadastrar_clientes),
    editar_clientes: Boolean(rawPermissions.editar_clientes),
    excluir_clientes: Boolean(rawPermissions.excluir_clientes),
    gerenciar_fiado_revenda: Boolean(rawPermissions.gerenciar_fiado_revenda),
    criar_pedidos: Boolean(rawPermissions.criar_pedidos),
    editar_pedidos: Boolean(rawPermissions.editar_pedidos),
    excluir_pedidos: Boolean(rawPermissions.excluir_pedidos),
    mudar_status_entrega: Boolean(rawPermissions.mudar_status_entrega),
    ver_historico_geral: Boolean(rawPermissions.ver_historico_geral),
    ver_produtos: Boolean(rawPermissions.ver_produtos),
    editar_produtos_estoque: Boolean(rawPermissions.editar_produtos_estoque),
    gerenciar_equipe:
      rawPermissions.gerenciar_equipe !== undefined
        ? Boolean(rawPermissions.gerenciar_equipe)
        : isAdmin,
  };
}

function formatDatabaseErrorMessage(err: unknown, fallback: string): string {
  if (!err) return fallback;
  if (typeof err === 'string') return err.trim() || fallback;
  if (typeof err !== 'object') return fallback;

  const source = err as {
    code?: string;
    message?: string;
    details?: string;
    hint?: string;
  };
  const parts: string[] = [];
  if (source.code) parts.push(`[${source.code}]`);
  if (source.message) parts.push(source.message);
  if (source.details) parts.push(`Detalhes: ${source.details}`);
  if (source.hint) parts.push(`Dica: ${source.hint}`);

  return parts.length > 0 ? parts.join(' — ') : fallback;
}

function isAlreadyRegisteredAuthError(err?: {
  message?: string;
  code?: string;
} | null): boolean {
  if (!err) return false;
  const msg = String(err.message || '').toLowerCase();
  const code = String(err.code || '').toLowerCase();
  return (
    code === 'user_already_exists' ||
    code === 'email_exists' ||
    msg.includes('already registered') ||
    msg.includes('already exists') ||
    msg.includes('user already registered')
  );
}

function mapSignUpErrorMessage(err: { message?: string; code?: string }): string {
  const msg = String(err.message || '').toLowerCase();
  const code = String(err.code || '').toLowerCase();

  if (isAlreadyRegisteredAuthError(err)) {
    return 'Este e-mail já está cadastrado no Supabase Auth.';
  }

  if (msg.includes('password should be at least') || code === 'weak_password') {
    return 'A senha não atende aos requisitos mínimos do Supabase Auth (mínimo 6 caracteres).';
  }

  if (msg.includes('rate limit') || msg.includes('too many requests')) {
    return 'Limite de requisições atingido no Supabase Auth. Aguarde alguns instantes e tente novamente.';
  }

  return err.message || 'Não foi possível criar a conta no Supabase Auth.';
}

function createEphemeralAuthClient() {
  return createClient(supabaseUrl, supabaseAnonKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
      storageKey: `gema-ephemeral-auth-${Date.now()}-${Math.random().toString(36).slice(2)}`,
    },
  });
}

async function lookupTeamMemberByEmail(cleanEmail: string): Promise<{
  member: { id: string; nome: string; email: string; auth_user_id: string | null } | null;
  error: string | null;
}> {
  const { data, error } = await supabase
    .from('usuarios_equipe')
    .select('id, nome, email, auth_user_id')
    .ilike('email', cleanEmail)
    .limit(1)
    .maybeSingle();

  if (error) {
    return {
      member: null,
      error: formatDatabaseErrorMessage(
        error,
        'Erro ao consultar duplicidade de e-mail em usuarios_equipe.'
      ),
    };
  }

  return {
    member: (data as {
      id: string;
      nome: string;
      email: string;
      auth_user_id: string | null;
    } | null) ?? null,
    error: null,
  };
}

async function persistTeamMemberRow(params: {
  existingMemberId: string | null;
  authUserId: string | null;
  nome: string;
  email: string;
  perfil: TeamRole;
  permissions: SellerPermissionsPayload;
}): Promise<{ data: UsuarioEquipe | null; error: string | null }> {
  const booleanPermissions = buildBooleanPermissions(params.perfil, params.permissions);

  const dbPayload: Record<string, unknown> = {
    auth_user_id: params.authUserId,
    nome: params.nome,
    email: params.email,
    perfil: params.perfil,
    ativo: true,
    ...booleanPermissions,
  };

  let targetRowId = params.existingMemberId;
  if (!targetRowId && params.authUserId) {
    const { data: byIdOrAuth } = await supabase
      .from('usuarios_equipe')
      .select('id')
      .or(`id.eq.${params.authUserId},auth_user_id.eq.${params.authUserId}`)
      .limit(1)
      .maybeSingle();
    if (byIdOrAuth?.id) {
      targetRowId = String(byIdOrAuth.id);
    }
  }

  if (targetRowId) {
    const { data, error } = await supabase
      .from('usuarios_equipe')
      .update(dbPayload)
      .eq('id', targetRowId)
      .select(EQUIPE_PROFILE_COLUMNS)
      .limit(1)
      .maybeSingle();

    if (error || !data) {
      return {
        data: null,
        error: formatDatabaseErrorMessage(
          error,
          'Não foi possível atualizar o registro existente em usuarios_equipe.'
        ),
      };
    }

    return {
      data: data as unknown as UsuarioEquipe,
      error: null,
    };
  }

  const activeEmpresaId = getActiveEmpresaId();
  const insertPayload: Record<string, unknown> = {
    ...(params.authUserId ? { id: params.authUserId } : {}),
    ...(activeEmpresaId ? { empresa_id: activeEmpresaId } : {}),
    ...dbPayload,
  };

  const { data, error } = await supabase
    .from('usuarios_equipe')
    .insert([insertPayload])
    .select(EQUIPE_PROFILE_COLUMNS)
    .single();

  if (error || !data) {
    return {
      data: null,
      error: formatDatabaseErrorMessage(
        error,
        'Ocorreu um erro ao gravar o registro em usuarios_equipe.'
      ),
    };
  }

  return {
    data: data as unknown as UsuarioEquipe,
    error: null,
  };
}

export async function createSellerOrDriverDirect(
  input: CreateTeamMemberInput
): Promise<SellerActionResult> {
  if (!isSupabaseConfigured) {
    return {
      ok: false,
      error:
        supabaseConfigError ||
        'Configuração do Supabase ausente para executar esta operação.',
    };
  }

  const cleanNome = input.nome.trim();
  const cleanEmail = input.email.trim().toLowerCase();
  const perfil: TeamRole = input.perfil || 'vendedor';
  const providedAuthId = input.existingAuthUserId?.trim() || null;

  if (cleanNome.length < 2) {
    return { ok: false, error: 'Informe o nome completo (mínimo 2 caracteres).' };
  }
  if (!cleanEmail || !cleanEmail.includes('@')) {
    return { ok: false, error: 'Informe um endereço de e-mail válido.' };
  }
  if (!providedAuthId && input.password.length < 6) {
    return { ok: false, error: 'A senha inicial deve ter pelo menos 6 caracteres.' };
  }

  // 1. Verificar ANTES do signUp se o e-mail já existe em public.usuarios_equipe
  const lookup = await lookupTeamMemberByEmail(cleanEmail);
  if (lookup.error) {
    return { ok: false, error: lookup.error };
  }

  if (lookup.member?.auth_user_id) {
    return {
      ok: false,
      error: 'Este e-mail já pertence a um usuário cadastrado e vinculado na equipe.',
    };
  }

  // 2. Criar no Supabase Auth com cliente isolado (persistSession: false) sem deslogar o Admin atual
  let authUserId: string | null = providedAuthId;
  let recoveredExistingAuth = false;
  let emailConfirmationPending = false;

  if (!authUserId) {
    const tempClient = createEphemeralAuthClient();

    const { data: signUpData, error: signUpError } = await tempClient.auth.signUp({
      email: cleanEmail,
      password: input.password,
      options: {
        data: {
          name: cleanNome,
        },
      },
    });

    const isEmptyIdentities =
      !signUpError &&
      Array.isArray(signUpData?.user?.identities) &&
      signUpData.user.identities.length === 0;

    if (isAlreadyRegisteredAuthError(signUpError) || isEmptyIdentities) {
      // E-mail já existe no Auth, mas verificamos acima que NÃO está vinculado em usuarios_equipe.
      // Tentar recuperar automaticamente o user.id via signInWithPassword em cliente isolado.
      const { data: signInData, error: signInErr } =
        await tempClient.auth.signInWithPassword({
          email: cleanEmail,
          password: input.password,
        });

      await tempClient.auth.signOut().catch(() => {});

      if (signInData?.user?.id) {
        authUserId = signInData.user.id;
        recoveredExistingAuth = true;
      } else {
        const reasonHint = signInErr?.message
          ? ` (${signInErr.message})`
          : '';
        return {
          ok: false,
          authExistsWithoutTeamRow: true,
          existingMemberId: lookup.member?.id ?? null,
          error:
            `Este e-mail já existe no Supabase Auth${reasonHint}, mas não está vinculado em public.usuarios_equipe. ` +
            'Use o botão de reset/exclusão em Authentication → Users no Supabase, ou recupere o vínculo existente abaixo (informando a senha atual do Auth ou o User UID).',
        };
      }
    } else if (signUpError) {
      await tempClient.auth.signOut().catch(() => {});
      return {
        ok: false,
        error: mapSignUpErrorMessage(signUpError),
      };
    } else {
      authUserId = signUpData?.user?.id ?? null;
      emailConfirmationPending = Boolean(authUserId && !signUpData?.session);
      await tempClient.auth.signOut().catch(() => {});
    }
  }

  if (!authUserId) {
    return {
      ok: false,
      error:
        'O Supabase Auth não retornou o identificador (user.id) para vincular em usuarios_equipe.',
    };
  }

  // 3. Inserir ou atualizar imediatamente em public.usuarios_equipe com id, auth_user_id, nome, email, ativo e permissões
  const saved = await persistTeamMemberRow({
    existingMemberId: lookup.member?.id ?? null,
    authUserId,
    nome: cleanNome,
    email: cleanEmail,
    perfil,
    permissions: input.permissions,
  });

  if (saved.error || !saved.data) {
    return {
      ok: false,
      partialAuthUserId: authUserId,
      existingMemberId: lookup.member?.id ?? null,
      error:
        `Conta ${recoveredExistingAuth ? 'recuperada' : 'criada'} no Supabase Auth (user.id: ${authUserId}), ` +
        `mas falhou ao gravar em usuarios_equipe: ${saved.error || 'Erro desconhecido no banco.'}`,
    };
  }

  // 4. Confirmar persistência em ambos (Auth + usuarios_equipe) antes de exibir sucesso
  const isConfirmedInBoth =
    Boolean(saved.data.id) &&
    (saved.data.auth_user_id === authUserId || saved.data.id === authUserId);
  if (!isConfirmedInBoth) {
    return {
      ok: false,
      partialAuthUserId: authUserId,
      error:
        'Registro salvo parcialmente sem confirmação do vínculo user.id em usuarios_equipe.',
    };
  }

  return {
    ok: true,
    fullyLinked: true,
    member: saved.data,
    message: recoveredExistingAuth
      ? 'Usuário criado com sucesso! Conta Auth existente vinculada e salva em usuarios_equipe.'
      : emailConfirmationPending
      ? 'Usuário criado no Auth e salvo em usuarios_equipe! Caso o login peça confirmação, confirme o e-mail em Authentication → Users.'
      : 'Usuário criado com sucesso! Login imediato liberado com e-mail e senha.',
  };
}

export async function completeTeamMemberWithoutAuthSignUp(
  input: CompleteTeamMemberWithoutSignUpInput
): Promise<SellerActionResult> {
  if (!isSupabaseConfigured) {
    return {
      ok: false,
      error:
        supabaseConfigError ||
        'Configuração do Supabase ausente para executar esta operação.',
    };
  }

  const cleanNome = input.nome.trim();
  const cleanEmail = input.email.trim().toLowerCase();
  const perfil: TeamRole = input.perfil || 'vendedor';
  const cleanUid = input.authUserId?.trim() || null;

  if (cleanNome.length < 2) {
    return { ok: false, error: 'Informe o nome completo (mínimo 2 caracteres).' };
  }
  if (!cleanEmail || !cleanEmail.includes('@')) {
    return { ok: false, error: 'Informe um endereço de e-mail válido.' };
  }
  if (cleanUid && !UUID_REGEX.test(cleanUid)) {
    return {
      ok: false,
      error:
        'O User UID informado não é um UUID válido (ex: 00000000-0000-0000-0000-000000000000).',
    };
  }

  const lookup = await lookupTeamMemberByEmail(cleanEmail);
  if (lookup.error) {
    return { ok: false, error: lookup.error };
  }

  if (lookup.member?.auth_user_id && (!cleanUid || lookup.member.auth_user_id === cleanUid)) {
    return {
      ok: false,
      error: 'Este e-mail já está cadastrado e vinculado na equipe.',
    };
  }

  const saved = await persistTeamMemberRow({
    existingMemberId: lookup.member?.id ?? null,
    authUserId: cleanUid,
    nome: cleanNome,
    email: cleanEmail,
    perfil,
    permissions: input.permissions,
  });

  if (saved.error || !saved.data) {
    return {
      ok: false,
      authExistsWithoutTeamRow: true,
      partialAuthUserId: cleanUid,
      error:
        saved.error || 'Erro ao concluir gravação do membro em usuarios_equipe.',
    };
  }

  const hasAuthLink = Boolean(saved.data.auth_user_id);

  return {
    ok: true,
    fullyLinked: hasAuthLink,
    member: saved.data,
    message: hasAuthLink
      ? 'Usuário criado com sucesso! Registro vinculado ao user.id e salvo em usuarios_equipe.'
      : 'Registro salvo em usuarios_equipe (pendente de vínculo com o user.id do Auth).',
  };
}

export async function updateTeamMemberDirect(
  input: UpdateTeamMemberInput
): Promise<SellerActionResult> {
  if (!isSupabaseConfigured) {
    return {
      ok: false,
      error:
        supabaseConfigError ||
        'Configuração do Supabase ausente para atualizar o membro.',
    };
  }

  const updatePayload: Record<string, unknown> = {};
  if (typeof input.nome === 'string') updatePayload.nome = input.nome.trim();
  if (typeof input.email === 'string') {
    updatePayload.email = input.email.trim().toLowerCase();
  }
  if (input.perfil) {
    updatePayload.perfil = input.perfil;
    updatePayload.gerenciar_equipe = input.perfil === 'admin';
  }
  if (typeof input.ativo === 'boolean') updatePayload.ativo = input.ativo;

  if (input.permissions) {
    const resolvedPerfil: TeamRole = input.perfil || 'vendedor';
    Object.assign(
      updatePayload,
      buildBooleanPermissions(resolvedPerfil, input.permissions)
    );
  }

  const { data, error } = await supabase
    .from('usuarios_equipe')
    .update(updatePayload)
    .eq('id', input.memberId)
    .select(EQUIPE_PROFILE_COLUMNS)
    .limit(1)
    .maybeSingle();

  if (error || !data) {
    return {
      ok: false,
      error: formatDatabaseErrorMessage(
        error,
        'Não foi possível atualizar o membro em usuarios_equipe.'
      ),
    };
  }

  return {
    ok: true,
    member: data as unknown as UsuarioEquipe,
    message: 'Cadastro atualizado com sucesso.',
  };
}

export async function setSellerActiveDirect(
  input: SetSellerActiveInput
): Promise<SellerActionResult> {
  if (!isSupabaseConfigured) {
    return {
      ok: false,
      error:
        supabaseConfigError ||
        'Configuração do Supabase ausente para executar esta operação.',
    };
  }

  const { data, error } = await supabase
    .from('usuarios_equipe')
    .update({ ativo: input.ativo })
    .eq('id', input.memberId)
    .select(EQUIPE_PROFILE_COLUMNS)
    .limit(1)
    .maybeSingle();

  if (error || !data) {
    return {
      ok: false,
      error: formatDatabaseErrorMessage(
        error,
        'Não foi possível atualizar o status de acesso em usuarios_equipe.'
      ),
    };
  }

  const member = data as unknown as UsuarioEquipe;
  return {
    ok: true,
    member,
    message: input.ativo
      ? `Acesso de ${member.nome} reativado com sucesso.`
      : `Acesso de ${member.nome} desativado com sucesso.`,
  };
}
