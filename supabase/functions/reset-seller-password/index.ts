import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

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

function mapAuthPasswordUpdateError(err: {
  message?: string;
  code?: string;
  status?: number;
}): { status: number; message: string } {
  const msg = (err.message || '').toLowerCase();
  const code = (err.code || '').toLowerCase();

  if (
    code === 'weak_password' ||
    msg.includes('password should be at least') ||
    msg.includes('weak')
  ) {
    return {
      status: 422,
      message:
        'A nova senha não atende aos requisitos mínimos de segurança do Supabase Auth.',
    };
  }

  if (code === 'user_not_found' || msg.includes('user not found')) {
    return {
      status: 404,
      message:
        'A conta de autenticação vinculada a este vendedor não foi encontrada no Supabase Auth.',
    };
  }

  return {
    status: 400,
    message:
      err.message || 'Não foi possível atualizar a senha no Supabase Auth.',
  };
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: buildCorsHeaders(req) });
  }

  if (req.method !== 'POST') {
    return jsonResponse(req, 405, {
      code: 'method_not_allowed',
      error: 'Método não permitido. Utilize POST.',
    });
  }

  const supabaseUrl = (Deno.env.get('SUPABASE_URL') || '').trim();
  const supabaseAnonKey = (Deno.env.get('SUPABASE_ANON_KEY') || '').trim();
  const serviceRoleKey = (Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '').trim();

  if (!supabaseUrl || !supabaseAnonKey || !serviceRoleKey) {
    return jsonResponse(req, 500, {
      code: 'server_misconfigured',
      error:
        'Configuração do servidor incompleta para redefinir senhas. Verifique os segredos da Edge Function.',
    });
  }

  const authHeader = req.headers.get('Authorization') || '';
  if (!authHeader.toLowerCase().startsWith('bearer ')) {
    return jsonResponse(req, 401, {
      code: 'unauthenticated',
      error: 'Sessão não autenticada. Faça login como administrador.',
    });
  }

  // 1. Validar JWT do solicitante no Supabase Auth
  const supabaseCaller = createClient(supabaseUrl, supabaseAnonKey, {
    global: { headers: { Authorization: authHeader } },
    auth: { autoRefreshToken: false, persistSession: false },
  });

  const { data: callerAuthData, error: callerAuthError } =
    await supabaseCaller.auth.getUser();

  if (callerAuthError || !callerAuthData?.user?.id) {
    return jsonResponse(req, 401, {
      code: 'invalid_session',
      error: 'Sessão inválida ou expirada. Faça login novamente.',
    });
  }

  // 2. Cliente administrativo exclusivo do backend
  const supabaseAdmin = createClient(supabaseUrl, serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  // 3. Confirmar no banco que o solicitante é administrador ativo
  const { data: callerEquipeRows, error: callerEquipeError } = await supabaseAdmin
    .from('usuarios_equipe')
    .select('id, perfil, ativo')
    .eq('auth_user_id', callerAuthData.user.id);

  if (callerEquipeError) {
    return jsonResponse(req, 500, {
      code: 'caller_lookup_failed',
      error: 'Não foi possível validar as permissões do administrador.',
    });
  }

  const callerRows = callerEquipeRows || [];
  const activeCallerRows = callerRows.filter((row) => row.ativo === true);
  if (activeCallerRows.length > 1) {
    return jsonResponse(req, 409, {
      code: 'duplicate_active_profile',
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
      code: 'forbidden',
      error:
        'Acesso negado. Somente administradores ativos podem redefinir senhas de vendedores.',
    });
  }

  // 4. Validar payload da requisição
  let body: Record<string, unknown>;
  try {
    const parsed = await req.json();
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return jsonResponse(req, 400, {
        code: 'invalid_payload',
        error: 'Corpo da requisição inválido.',
      });
    }
    body = parsed as Record<string, unknown>;
  } catch {
    return jsonResponse(req, 400, {
      code: 'invalid_json',
      error: 'JSON inválido na requisição.',
    });
  }

  const memberId = typeof body.memberId === 'string' ? body.memberId.trim() : '';
  const newPassword =
    typeof body.newPassword === 'string' ? body.newPassword : '';

  if (!UUID_REGEX.test(memberId)) {
    return jsonResponse(req, 400, {
      code: 'invalid_member_id',
      error: 'Identificador de vendedor inválido.',
    });
  }

  if (newPassword.length < 6 || newPassword.length > 128) {
    return jsonResponse(req, 400, {
      code: 'invalid_password',
      error: 'A nova senha deve ter entre 6 e 128 caracteres.',
    });
  }

  // 5. Localizar vendedor alvo e validar elegibilidade (sem gravar senha na tabela interna)
  const { data: targetMember, error: targetError } = await supabaseAdmin
    .from('usuarios_equipe')
    .select('id, nome, perfil, auth_user_id')
    .eq('id', memberId)
    .limit(1)
    .maybeSingle();

  if (targetError) {
    return jsonResponse(req, 500, {
      code: 'target_lookup_failed',
      error: 'Erro ao localizar o vendedor na equipe.',
    });
  }

  if (!targetMember) {
    return jsonResponse(req, 404, {
      code: 'seller_not_found',
      error: 'Vendedor não encontrado na equipe.',
    });
  }

  if (targetMember.perfil !== 'vendedor') {
    return jsonResponse(req, 403, {
      code: 'target_not_seller',
      error:
        'Esta operação permite redefinir apenas a senha de contas com perfil de vendedor.',
    });
  }

  if (!targetMember.auth_user_id) {
    return jsonResponse(req, 400, {
      code: 'missing_auth_link',
      error:
        'Este vendedor ainda não possui vínculo com uma conta no Supabase Auth.',
    });
  }

  // 6. Atualizar senha exclusivamente no Supabase Auth
  const { error: updatePassError } =
    await supabaseAdmin.auth.admin.updateUserById(targetMember.auth_user_id, {
      password: newPassword,
    });

  if (updatePassError) {
    const mapped = mapAuthPasswordUpdateError(updatePassError);
    return jsonResponse(req, mapped.status, {
      code: 'auth_password_update_failed',
      error: mapped.message,
    });
  }

  return jsonResponse(req, 200, {
    ok: true,
    message: `Senha de ${targetMember.nome} redefinida com sucesso.`,
  });
});
