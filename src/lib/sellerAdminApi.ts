import { createClient } from '@supabase/supabase-js';
import {
  isSupabaseConfigured,
  supabase,
  supabaseAnonKey,
  supabaseConfigError,
  supabaseUrl,
} from './supabase';
import { EQUIPE_PROFILE_COLUMNS } from './authProfile';
import { EquipePermission, TeamRole, UsuarioEquipe } from '../types/gema';

export type SellerPermissionsPayload = Record<EquipePermission, boolean>;

export interface CreateTeamMemberInput {
  nome: string;
  email: string;
  password: string;
  perfil?: TeamRole;
  permissions: SellerPermissionsPayload;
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
  member?: UsuarioEquipe;
  message?: string;
  error?: string;
}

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
  };
}

function mapSignUpErrorMessage(err: { message?: string; code?: string }): string {
  const msg = String(err.message || '').toLowerCase();
  const code = String(err.code || '').toLowerCase();

  if (
    code === 'user_already_exists' ||
    code === 'email_exists' ||
    msg.includes('already registered') ||
    msg.includes('already exists')
  ) {
    return 'Este e-mail já está cadastrado no Supabase Auth. Utilize outro e-mail.';
  }

  if (msg.includes('password should be at least') || code === 'weak_password') {
    return 'A senha não atende aos requisitos mínimos do Supabase Auth (mínimo 6 caracteres).';
  }

  if (msg.includes('rate limit') || msg.includes('too many requests')) {
    return 'Limite de requisições atingido no Supabase Auth. Aguarde alguns instantes e tente novamente.';
  }

  return err.message || 'Não foi possível criar a conta no Supabase Auth.';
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

  if (cleanNome.length < 2) {
    return { ok: false, error: 'Informe o nome completo (mínimo 2 caracteres).' };
  }
  if (!cleanEmail || !cleanEmail.includes('@')) {
    return { ok: false, error: 'Informe um endereço de e-mail válido.' };
  }
  if (input.password.length < 6) {
    return { ok: false, error: 'A senha inicial deve ter pelo menos 6 caracteres.' };
  }

  const { data: existingMember, error: lookupError } = await supabase
    .from('usuarios_equipe')
    .select('id, email, auth_user_id')
    .ilike('email', cleanEmail)
    .limit(1)
    .maybeSingle();

  if (lookupError) {
    return {
      ok: false,
      error: lookupError.message || 'Erro ao verificar duplicidade de e-mail na equipe.',
    };
  }

  if (existingMember?.auth_user_id) {
    return {
      ok: false,
      error: 'Este e-mail já pertence a um usuário cadastrado e vinculado na equipe.',
    };
  }

  const tempClient = createClient(supabaseUrl, supabaseAnonKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
  });

  const { data: signUpData, error: signUpError } = await tempClient.auth.signUp({
    email: cleanEmail,
    password: input.password,
    options: {
      data: {
        name: cleanNome,
      },
    },
  });

  if (signUpError) {
    return {
      ok: false,
      error: mapSignUpErrorMessage(signUpError),
    };
  }

  const authUserId = signUpData?.user?.id;
  if (!authUserId) {
    return {
      ok: false,
      error: 'O Supabase Auth não retornou o identificador (auth_user_id) do usuário criado.',
    };
  }

  if (
    Array.isArray(signUpData.user?.identities) &&
    signUpData.user.identities.length === 0
  ) {
    return {
      ok: false,
      error: 'Este e-mail já está registrado no Supabase Auth.',
    };
  }

  const booleanPermissions = buildBooleanPermissions(perfil, input.permissions);

  const dbPayload = {
    auth_user_id: authUserId,
    nome: cleanNome,
    email: cleanEmail,
    senha: input.password,
    perfil,
    ativo: true,
    ...booleanPermissions,
  };

  if (existingMember?.id) {
    const { data, error } = await supabase
      .from('usuarios_equipe')
      .update(dbPayload)
      .eq('id', existingMember.id)
      .select(EQUIPE_PROFILE_COLUMNS)
      .limit(1)
      .maybeSingle();

    if (error || !data) {
      return {
        ok: false,
        error:
          error?.message ||
          'Conta Auth criada, mas não foi possível vincular o membro em usuarios_equipe.',
      };
    }

    return {
      ok: true,
      member: data as unknown as UsuarioEquipe,
      message: `${
        perfil === 'entregador' ? 'Entregador' : 'Vendedor'
      } cadastrado e liberado para acesso com e-mail e senha.`,
    };
  }

  const { data, error } = await supabase
    .from('usuarios_equipe')
    .insert([dbPayload])
    .select(EQUIPE_PROFILE_COLUMNS)
    .single();

  if (error || !data) {
    return {
      ok: false,
      error:
        error?.message ||
        'Conta Auth criada, mas ocorreu um erro ao gravar o registro em usuarios_equipe.',
    };
  }

  return {
    ok: true,
    member: data as unknown as UsuarioEquipe,
    message: `${
      perfil === 'entregador' ? 'Entregador' : 'Vendedor'
    } cadastrado e liberado para acesso com e-mail e senha.`,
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
  if (input.perfil) updatePayload.perfil = input.perfil;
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
      error: error?.message || 'Não foi possível atualizar o membro em usuarios_equipe.',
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
      error:
        error?.message ||
        'Não foi possível atualizar o status de acesso em usuarios_equipe.',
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
