import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const EQUIPE_PROFILE_COLUMNS = [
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
].join(', ');

const SELLER_PERMISSION_DEFAULTS = {
  ver_dashboard: true,
  ver_financeiro: false,
  lancar_despesas: false,
  ver_todos_clientes: false,
  cadastrar_clientes: true,
  editar_clientes: true,
  excluir_clientes: false,
  gerenciar_fiado_revenda: false,
  criar_pedidos: true,
  editar_pedidos: true,
  excluir_pedidos: false,
  mudar_status_entrega: false,
  ver_historico_geral: true,
  ver_produtos: true,
  editar_produtos_estoque: false,
} as const;

type SellerPermissionKey = keyof typeof SELLER_PERMISSION_DEFAULTS;

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function isAllowedOrigin(origin: string): boolean {
  const configured = (Deno.env.get('ALLOWED_ORIGINS') || '')
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);

  if (configured.length > 0) {
    return configured.includes(origin);
  }

  try {
    const parsed = new URL(origin);
    if (parsed.protocol === 'https:') return true;
    if (
      parsed.protocol === 'http:' &&
      (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1')
    ) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

function buildCorsHeaders(req: Request): Record<string, string> {
  const headers: Record<string, string> = {
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers':
      'authorization, x-client-info, apikey, content-type, x-retry-count, traceparent, tracestate, baggage',
    Vary: 'Origin',
  };

  const origin = req.headers.get('origin');
  if (origin && isAllowedOrigin(origin)) {
    headers['Access-Control-Allow-Origin'] = origin;
  }

  return headers;
}

function jsonResponse(
  req: Request,
  status: number,
  body: Record<string, unknown>
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      ...buildCorsHeaders(req),
      'Content-Type': 'application/json; charset=utf-8',
    },
  });
}

function escapeLikePattern(value: string): string {
  return value.replace(/[\\%_]/g, '\\$&');
}

function isValidEmail(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) && email.length <= 254;
}

function sanitizeSellerPermissions(
  rawPermissions: unknown
): Record<SellerPermissionKey, boolean> {
  const source =
    rawPermissions && typeof rawPermissions === 'object'
      ? (rawPermissions as Record<string, unknown>)
      : {};

  const pick = (key: SellerPermissionKey): boolean => {
    if (typeof source[key] === 'boolean') return source[key] as boolean;
    return SELLER_PERMISSION_DEFAULTS[key];
  };

  return {
    ver_dashboard: pick('ver_dashboard'),
    // Invariantes de segurança do perfil vendedor: nunca conceder flags exclusivas de admin/visão global
    ver_financeiro: false,
    lancar_despesas: false,
    ver_todos_clientes: false,
    cadastrar_clientes: pick('cadastrar_clientes'),
    editar_clientes: pick('editar_clientes'),
    excluir_clientes: pick('excluir_clientes'),
    gerenciar_fiado_revenda: pick('gerenciar_fiado_revenda'),
    criar_pedidos: pick('criar_pedidos'),
    editar_pedidos: pick('editar_pedidos'),
    excluir_pedidos: pick('excluir_pedidos'),
    mudar_status_entrega: pick('mudar_status_entrega'),
    ver_historico_geral: pick('ver_historico_geral'),
    ver_produtos: pick('ver_produtos'),
    editar_produtos_estoque: pick('editar_produtos_estoque'),
  };
}

function isDuplicateAuthEmailError(err: {
  message?: string;
  code?: string;
  status?: number;
}): boolean {
  const msg = (err.message || '').toLowerCase();
  const code = (err.code || '').toLowerCase();
  return (
    code === 'email_exists' ||
    code === 'user_already_exists' ||
    msg.includes('already been registered') ||
    msg.includes('already registered') ||
    msg.includes('already exists') ||
    msg.includes('duplicate key')
  );
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: buildCorsHeaders(req) });
  }

  if (req.method !== 'POST') {
    return jsonResponse(req, 405, {
      error: 'Método não permitido. Utilize POST.',
    });
  }

  const supabaseUrl = (Deno.env.get('SUPABASE_URL') || '').trim();
  const supabaseAnonKey = (Deno.env.get('SUPABASE_ANON_KEY') || '').trim();
  const serviceRoleKey = (Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '').trim();

  if (!supabaseUrl || !supabaseAnonKey || !serviceRoleKey) {
    return jsonResponse(req, 500, {
      error:
        'Configuração do servidor incompleta para gerenciar usuários. Verifique os segredos da Edge Function.',
    });
  }

  const authHeader = req.headers.get('Authorization') || '';
  if (!authHeader.toLowerCase().startsWith('bearer ')) {
    return jsonResponse(req, 401, {
      error: 'Sessão não autenticada. Faça login como administrador.',
    });
  }

  // 1. Validar sessão do chamador pelo JWT recebido
  const supabaseCaller = createClient(supabaseUrl, supabaseAnonKey, {
    global: { headers: { Authorization: authHeader } },
    auth: { autoRefreshToken: false, persistSession: false },
  });

  const { data: callerAuthData, error: callerAuthError } =
    await supabaseCaller.auth.getUser();

  if (callerAuthError || !callerAuthData?.user?.id) {
    return jsonResponse(req, 401, {
      error: 'Sessão inválida ou expirada. Faça login novamente.',
    });
  }

  // 2. Cliente administrativo exclusivo do backend (nunca enviado ao frontend)
  const supabaseAdmin = createClient(supabaseUrl, serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  // 3. Confirmar que o chamador possui perfil interno ativo de administrador
  const { data: callerEquipeRows, error: callerEquipeError } = await supabaseAdmin
    .from('usuarios_equipe')
    .select('id, perfil, ativo')
    .eq('auth_user_id', callerAuthData.user.id);

  if (callerEquipeError) {
    return jsonResponse(req, 500, {
      error: 'Não foi possível validar as permissões do administrador.',
    });
  }

  const callerRows = callerEquipeRows || [];
  const activeCallerRows = callerRows.filter((row) => row.ativo === true);
  if (activeCallerRows.length > 1) {
    return jsonResponse(req, 409, {
      error:
        'Foram encontrados múltiplos perfis ativos vinculados ao mesmo usuário na equipe.',
    });
  }

  const callerEquipe = activeCallerRows[0] ?? null;

  if (
    !callerEquipe ||
    callerEquipe.ativo !== true ||
    callerEquipe.perfil !== 'admin'
  ) {
    return jsonResponse(req, 403, {
      error:
        'Acesso negado. Somente administradores ativos podem cadastrar ou gerenciar vendedores.',
    });
  }

  let body: Record<string, unknown>;
  try {
    const parsed = await req.json();
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return jsonResponse(req, 400, { error: 'Corpo da requisição inválido.' });
    }
    body = parsed as Record<string, unknown>;
  } catch {
    return jsonResponse(req, 400, { error: 'JSON inválido na requisição.' });
  }

  const action = typeof body.action === 'string' ? body.action.trim() : '';

  // =========================================================================
  // AÇÃO 1: Criar vendedor (Supabase Auth + usuarios_equipe com compensação)
  // =========================================================================
  if (action === 'create_seller') {
    const cleanNome = typeof body.nome === 'string' ? body.nome.trim() : '';
    const cleanEmail =
      typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
    const password = typeof body.password === 'string' ? body.password : '';

    if (cleanNome.length < 2 || cleanNome.length > 120) {
      return jsonResponse(req, 400, {
        error: 'Informe o nome completo do vendedor (entre 2 e 120 caracteres).',
      });
    }

    if (!isValidEmail(cleanEmail)) {
      return jsonResponse(req, 400, {
        error: 'Informe um endereço de e-mail válido.',
      });
    }

    if (password.length < 6 || password.length > 128) {
      return jsonResponse(req, 400, {
        error: 'A senha inicial deve ter entre 6 e 128 caracteres.',
      });
    }

    const sanitizedPermissions = sanitizeSellerPermissions(body.permissions);

    // Verificar registros existentes em usuarios_equipe antes de tocar no Auth
    const { data: existingRows, error: lookupError } = await supabaseAdmin
      .from('usuarios_equipe')
      .select('id, email, perfil, auth_user_id')
      .ilike('email', escapeLikePattern(cleanEmail));

    if (lookupError) {
      return jsonResponse(req, 500, {
        error: 'Erro ao verificar duplicidade de e-mail na equipe.',
      });
    }

    const exactMatches = (existingRows || []).filter(
      (row) => String(row.email || '').trim().toLowerCase() === cleanEmail
    );

    const linkedRow = exactMatches.find((row) => Boolean(row.auth_user_id));
    if (linkedRow) {
      return jsonResponse(req, 409, {
        error:
          'Este e-mail já pertence a um usuário cadastrado e vinculado na equipe.',
      });
    }

    const nonSellerRow = exactMatches.find((row) => row.perfil !== 'vendedor');
    if (nonSellerRow) {
      return jsonResponse(req, 409, {
        error:
          'Este e-mail já está registrado na equipe com outro perfil. Use um e-mail diferente.',
      });
    }

    const existingUnlinkedSeller = exactMatches[0] ?? null;

    // Passo A: Criar usuário no Supabase Auth com e-mail já confirmado
    const { data: createdAuthData, error: createAuthError } =
      await supabaseAdmin.auth.admin.createUser({
        email: cleanEmail,
        password,
        email_confirm: true,
        user_metadata: {
          name: cleanNome,
        },
      });

    if (createAuthError) {
      if (isDuplicateAuthEmailError(createAuthError)) {
        return jsonResponse(req, 409, {
          error:
            'Este e-mail já está cadastrado no Supabase Auth. Não foi criado registro duplicado.',
        });
      }

      return jsonResponse(req, 400, {
        error:
          createAuthError.message ||
          'Não foi possível criar a conta no Supabase Auth.',
      });
    }

    const createdAuthUserId = createdAuthData?.user?.id;
    if (!createdAuthUserId) {
      return jsonResponse(req, 500, {
        error:
          'O Supabase Auth não retornou o identificador do usuário criado.',
      });
    }

    // Passo B: Criar ou vincular registro interno em usuarios_equipe (nunca armazena senha)
    const internalPayload = {
      nome: cleanNome,
      email: cleanEmail,
      auth_user_id: createdAuthUserId,
      perfil: 'vendedor',
      ativo: true,
      ...sanitizedPermissions,
    };

    let savedMember: Record<string, unknown> | null = null;
    let dbError: { message?: string; code?: string } | null = null;

    if (existingUnlinkedSeller) {
      const { data, error } = await supabaseAdmin
        .from('usuarios_equipe')
        .update(internalPayload)
        .eq('id', existingUnlinkedSeller.id)
        .select(EQUIPE_PROFILE_COLUMNS)
        .limit(1)
        .maybeSingle();
      savedMember = data as Record<string, unknown> | null;
      dbError = error;
    } else {
      const { data, error } = await supabaseAdmin
        .from('usuarios_equipe')
        .insert([internalPayload])
        .select(EQUIPE_PROFILE_COLUMNS)
        .single();
      savedMember = data as Record<string, unknown> | null;
      dbError = error;
    }

    // Compensação: remover usuário criado no Auth se a gravação interna falhar
    if (dbError || !savedMember) {
      await supabaseAdmin.auth.admin.deleteUser(createdAuthUserId).catch(() => {
        // Melhor esforço de compensação para evitar conta órfã no Auth
      });

      const isConflict = dbError?.code === '23505';
      return jsonResponse(req, isConflict ? 409 : 500, {
        error: isConflict
          ? 'Conflito de cadastro interno: e-mail ou vínculo já existente. A conta de autenticação foi revertida.'
          : 'Erro ao salvar o vendedor na equipe interna. A criação da conta foi revertida para evitar inconsistência.',
      });
    }

    return jsonResponse(req, 201, {
      ok: true,
      member: savedMember,
      message: 'Vendedor cadastrado e liberado para acesso com e-mail e senha.',
    });
  }

  // =========================================================================
  // AÇÃO 2: Desativar ou reativar acesso do vendedor (Auth + usuarios_equipe)
  // =========================================================================
  if (action === 'set_seller_active') {
    const memberId = typeof body.memberId === 'string' ? body.memberId.trim() : '';
    const nextAtivo = body.ativo;

    if (!UUID_REGEX.test(memberId) || typeof nextAtivo !== 'boolean') {
      return jsonResponse(req, 400, {
        error: 'Parâmetros inválidos para alterar status de acesso.',
      });
    }

    if (memberId === callerEquipe.id && !nextAtivo) {
      return jsonResponse(req, 400, {
        error: 'Você não pode desativar o próprio acesso em uso.',
      });
    }

    const { data: targetMember, error: targetError } = await supabaseAdmin
      .from('usuarios_equipe')
      .select('id, nome, perfil, ativo, auth_user_id')
      .eq('id', memberId)
      .limit(1)
      .maybeSingle();

    if (targetError) {
      return jsonResponse(req, 500, {
        error: 'Erro ao consultar registro do vendedor.',
      });
    }

    if (!targetMember) {
      return jsonResponse(req, 404, { error: 'Vendedor não encontrado.' });
    }

    if (targetMember.perfil !== 'vendedor') {
      return jsonResponse(req, 403, {
        error:
          'Esta operação é destinada exclusivamente ao controle de acesso de vendedores.',
      });
    }

    // Sincronizar bloqueio/desbloqueio no Supabase Auth quando houver vínculo
    if (targetMember.auth_user_id) {
      const { error: authBanError } =
        await supabaseAdmin.auth.admin.updateUserById(
          targetMember.auth_user_id,
          {
            ban_duration: nextAtivo ? 'none' : '876000h',
          }
        );

      if (authBanError) {
        return jsonResponse(req, 500, {
          error:
            'Não foi possível atualizar o bloqueio de acesso no Supabase Auth.',
        });
      }
    }

    const { data: updatedMember, error: updateDbError } = await supabaseAdmin
      .from('usuarios_equipe')
      .update({ ativo: nextAtivo })
      .eq('id', memberId)
      .select(EQUIPE_PROFILE_COLUMNS)
      .limit(1)
      .maybeSingle();

    if (updateDbError || !updatedMember) {
      // Compensação: restaurar estado anterior no Auth se o update interno falhar
      if (targetMember.auth_user_id) {
        const previousWasActive = targetMember.ativo !== false;
        await supabaseAdmin.auth.admin
          .updateUserById(targetMember.auth_user_id, {
            ban_duration: previousWasActive ? 'none' : '876000h',
          })
          .catch(() => {});
      }

      return jsonResponse(req, 500, {
        error: 'Não foi possível atualizar o status do vendedor na equipe.',
      });
    }

    return jsonResponse(req, 200, {
      ok: true,
      member: updatedMember,
      message: nextAtivo
        ? `Acesso de ${targetMember.nome} reativado com sucesso.`
        : `Acesso de ${targetMember.nome} desativado com sucesso.`,
    });
  }

  return jsonResponse(req, 400, {
    error: 'Ação solicitada não suportada.',
  });
});
