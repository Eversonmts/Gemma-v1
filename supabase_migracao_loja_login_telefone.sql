-- ============================================================================
-- LOJAKY / GEMA — LOGIN RÁPIDO POR TELEFONE NA LOJA VIRTUAL (MULTIEMPRESA)
-- ============================================================================
-- Objetivo:
--   Permitir que o cliente clique em "Entrar" na loja virtual de qualquer empresa:
--     1. Informe apenas o telefone (sem senha/PIN).
--     2. Se o telefone já existir em public.clientes DAQUELA empresa, entra
--        imediatamente com os dados e endereços salvos.
--     3. Se NÃO existir naquela empresa, cadastra nome, telefone e endereço
--        diretamente em public.clientes (vinculado ao empresa_id da loja) e
--        já entra conectado.
--
-- Garantias de isolamento multiempresa:
--   - TODAS as consultas e gravações resolvem empresa_id a partir do slug
--     (ou domínio customizado) da loja e filtram estritamente por empresa_id.
--   - Um cliente cadastrado na loja "Sabor Caipira" pertence SOMENTE à
--     Sabor Caipira e NÃO aparece nem loga em outra loja do SaaS.
--   - NÃO altera tabelas existentes (clientes, pedidos, pedido_itens, empresas).
--   - NÃO altera nem remove políticas RLS existentes.
--   - NÃO expõe preco_custo, lucro_estimado, saldo_devedor, CPF nem
--     observações internas do administrador.
--   - 100% idempotente: pode ser executado mais de uma vez com segurança.
--
-- COMO APLICAR:
--   Copie TODO este arquivo, cole no SQL Editor do Supabase e clique em RUN.
-- ============================================================================

BEGIN;

-- ----------------------------------------------------------------------------
-- 1. FUNÇÕES AUXILIARES DE TELEFONE (BRASIL) E RESOLUÇÃO DE EMPRESA
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.normalizar_telefone_br(p_raw text)
RETURNS text
LANGUAGE plpgsql
IMMUTABLE
SET search_path = ''
AS $$
DECLARE
  v_digits text;
BEGIN
  v_digits := pg_catalog.regexp_replace(COALESCE(p_raw, ''), '\D', '', 'g');
  IF v_digits = '' THEN
    RETURN '';
  END IF;

  -- Remove DDI 55 quando presente em formato E.164 (12 ou 13 dígitos)
  IF pg_catalog.length(v_digits) IN (12, 13) AND pg_catalog.left(v_digits, 2) = '55' THEN
    v_digits := pg_catalog.substr(v_digits, 3);
  END IF;

  -- Normaliza celular BR de 10 para 11 dígitos (insere o 9 após DDD apenas se parecer celular: 6-9)
  IF pg_catalog.length(v_digits) = 10
     AND pg_catalog.substr(v_digits, 3, 1) IN ('6', '7', '8', '9') THEN
    v_digits := pg_catalog.left(v_digits, 2) || '9' || pg_catalog.substr(v_digits, 3);
  END IF;

  RETURN pg_catalog.left(v_digits, 11);
END;
$$;

REVOKE ALL ON FUNCTION public.normalizar_telefone_br(text) FROM PUBLIC, anon, authenticated;

-- Chave canônica DDD (2) + 8 dígitos finais para casar celulares com ou sem 9º dígito
CREATE OR REPLACE FUNCTION public.telefone_br_chave_busca(p_raw text)
RETURNS text
LANGUAGE plpgsql
IMMUTABLE
SET search_path = ''
AS $$
DECLARE
  v_digits text;
BEGIN
  v_digits := pg_catalog.regexp_replace(COALESCE(p_raw, ''), '\D', '', 'g');
  IF v_digits = '' THEN
    RETURN '';
  END IF;

  IF pg_catalog.length(v_digits) IN (12, 13) AND pg_catalog.left(v_digits, 2) = '55' THEN
    v_digits := pg_catalog.substr(v_digits, 3);
  END IF;

  IF pg_catalog.length(v_digits) = 11 AND pg_catalog.substr(v_digits, 3, 1) = '9' THEN
    RETURN pg_catalog.left(v_digits, 2) || pg_catalog.right(v_digits, 8);
  END IF;

  RETURN v_digits;
END;
$$;

REVOKE ALL ON FUNCTION public.telefone_br_chave_busca(text) FROM PUBLIC, anon, authenticated;

-- Resolve empresa_id por slug OU dominio_customizado (compatível com/sem colunas opcionais)
CREATE OR REPLACE FUNCTION public._loja_resolver_empresa_id(p_identificador text)
RETURNS uuid
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_ident text := pg_catalog.lower(pg_catalog.btrim(COALESCE(p_identificador, '')));
  v_empresa_id uuid;
BEGIN
  IF v_ident = '' THEN
    RETURN NULL;
  END IF;

  v_ident := pg_catalog.regexp_replace(v_ident, '^https?://', '');
  v_ident := pg_catalog.regexp_replace(v_ident, '/.*$', '');

  SELECT e.id
  INTO v_empresa_id
  FROM public.empresas AS e
  WHERE (pg_catalog.to_jsonb(e)->>'excluida_em') IS NULL
    AND (
      pg_catalog.regexp_replace(
        pg_catalog.regexp_replace(
          pg_catalog.lower(pg_catalog.btrim(COALESCE(pg_catalog.to_jsonb(e)->>'dominio_customizado', ''))),
          '^https?://',
          ''
        ),
        '/.*$',
        ''
      ) = v_ident
      OR pg_catalog.lower(pg_catalog.btrim(COALESCE(e.slug, ''))) = v_ident
    )
  ORDER BY CASE
    WHEN pg_catalog.regexp_replace(
           pg_catalog.regexp_replace(
             pg_catalog.lower(pg_catalog.btrim(COALESCE(pg_catalog.to_jsonb(e)->>'dominio_customizado', ''))),
             '^https?://',
             ''
           ),
           '/.*$',
           ''
         ) = v_ident
    THEN 0 ELSE 1 END
  LIMIT 1;

  RETURN v_empresa_id;
END;
$$;

REVOKE ALL ON FUNCTION public._loja_resolver_empresa_id(text) FROM PUBLIC, anon, authenticated;

-- ----------------------------------------------------------------------------
-- 2. TABELAS NOVAS ISOLADAS POR EMPRESA (SEM ALTERAR public.clientes)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.loja_cliente_perfis (
  id uuid PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid(),
  empresa_id uuid NOT NULL REFERENCES public.empresas(id) ON DELETE CASCADE,
  cliente_id uuid NOT NULL REFERENCES public.clientes(id) ON DELETE CASCADE,
  email text,
  avatar_url text,
  pref_promocoes boolean NOT NULL DEFAULT false,
  pref_promocoes_em timestamptz,
  pref_atualizacoes_pedido boolean NOT NULL DEFAULT true,
  pref_atualizacoes_pedido_em timestamptz,
  created_at timestamptz NOT NULL DEFAULT pg_catalog.now(),
  updated_at timestamptz NOT NULL DEFAULT pg_catalog.now(),
  CONSTRAINT uq_loja_cliente_perfis_emp_cli UNIQUE (empresa_id, cliente_id)
);

CREATE TABLE IF NOT EXISTS public.loja_cliente_enderecos (
  id uuid PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid(),
  empresa_id uuid NOT NULL REFERENCES public.empresas(id) ON DELETE CASCADE,
  cliente_id uuid NOT NULL REFERENCES public.clientes(id) ON DELETE CASCADE,
  apelido text,
  cep text,
  endereco text NOT NULL,
  numero text NOT NULL DEFAULT 'S/N',
  complemento text,
  bairro text NOT NULL,
  cidade text NOT NULL,
  estado text,
  ponto_referencia text,
  observacoes text,
  principal boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT pg_catalog.now(),
  updated_at timestamptz NOT NULL DEFAULT pg_catalog.now()
);

CREATE INDEX IF NOT EXISTS idx_loja_cliente_enderecos_emp_cli
  ON public.loja_cliente_enderecos (empresa_id, cliente_id);

CREATE UNIQUE INDEX IF NOT EXISTS uq_loja_cliente_enderecos_principal
  ON public.loja_cliente_enderecos (empresa_id, cliente_id)
  WHERE principal IS TRUE;

-- RLS ativado e ZERO acesso direto para anon/authenticated (somente via RPC)
ALTER TABLE public.loja_cliente_perfis ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.loja_cliente_enderecos ENABLE ROW LEVEL SECURITY;

REVOKE ALL PRIVILEGES ON TABLE public.loja_cliente_perfis FROM PUBLIC, anon, authenticated;
REVOKE ALL PRIVILEGES ON TABLE public.loja_cliente_enderecos FROM PUBLIC, anon, authenticated;

-- ----------------------------------------------------------------------------
-- 3. HELPERS INTERNOS: VALIDAR VÍNCULO E MONTAR PAYLOAD SEGURO
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public._loja_cliente_validar_acesso(
  p_empresa_slug text,
  p_cliente_id uuid,
  p_telefone text
)
RETURNS TABLE (
  empresa_id uuid,
  cliente_id uuid,
  telefone_norm text,
  telefone_chave text
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_empresa_id uuid;
  v_norm text;
  v_chave text;
  v_ok boolean;
BEGIN
  v_empresa_id := public._loja_resolver_empresa_id(p_empresa_slug);
  IF v_empresa_id IS NULL THEN
    RAISE EXCEPTION 'Loja não encontrada.' USING ERRCODE = 'P0002';
  END IF;

  v_norm := public.normalizar_telefone_br(p_telefone);
  v_chave := public.telefone_br_chave_busca(p_telefone);
  IF p_cliente_id IS NULL OR pg_catalog.length(v_chave) < 10 THEN
    RAISE EXCEPTION 'Sessão inválida. Entre novamente com seu telefone.' USING ERRCODE = '42501';
  END IF;

  SELECT EXISTS (
    SELECT 1
    FROM public.clientes AS c
    WHERE c.id = p_cliente_id
      AND c.empresa_id = v_empresa_id
      AND public.telefone_br_chave_busca(c.telefone) = v_chave
  )
  INTO v_ok;

  IF NOT COALESCE(v_ok, false) THEN
    RAISE EXCEPTION 'Conta não encontrada para esta loja.' USING ERRCODE = '42501';
  END IF;

  RETURN QUERY SELECT v_empresa_id, p_cliente_id, v_norm, v_chave;
END;
$$;

REVOKE ALL ON FUNCTION public._loja_cliente_validar_acesso(text, uuid, text) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public._loja_cliente_montar_payload(
  p_empresa_id uuid,
  p_cliente_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_cli record;
  v_perfil record;
  v_enderecos jsonb := '[]'::jsonb;
BEGIN
  SELECT
    c.id,
    c.empresa_id,
    c.nome,
    c.telefone,
    c.endereco,
    c.numero,
    c.bairro,
    c.cidade,
    c.created_at
  INTO v_cli
  FROM public.clientes AS c
  WHERE c.id = p_cliente_id
    AND c.empresa_id = p_empresa_id
  LIMIT 1;

  IF v_cli.id IS NULL THEN
    RETURN NULL;
  END IF;

  SELECT
    p.email,
    p.avatar_url,
    p.pref_promocoes,
    p.pref_promocoes_em,
    p.pref_atualizacoes_pedido,
    p.pref_atualizacoes_pedido_em
  INTO v_perfil
  FROM public.loja_cliente_perfis AS p
  WHERE p.empresa_id = p_empresa_id
    AND p.cliente_id = p_cliente_id
  LIMIT 1;

  SELECT COALESCE(
    pg_catalog.jsonb_agg(
      pg_catalog.jsonb_build_object(
        'id', e.id,
        'apelido', e.apelido,
        'cep', e.cep,
        'endereco', e.endereco,
        'numero', e.numero,
        'complemento', e.complemento,
        'bairro', e.bairro,
        'cidade', e.cidade,
        'estado', e.estado,
        'ponto_referencia', e.ponto_referencia,
        'observacoes', e.observacoes,
        'principal', e.principal,
        'updated_at', e.updated_at
      )
      ORDER BY e.principal DESC, e.updated_at DESC, e.created_at DESC
    ),
    '[]'::jsonb
  )
  INTO v_enderecos
  FROM public.loja_cliente_enderecos AS e
  WHERE e.empresa_id = p_empresa_id
    AND e.cliente_id = p_cliente_id;

  RETURN pg_catalog.jsonb_build_object(
    'id', v_cli.id,
    'empresa_id', v_cli.empresa_id,
    'cliente_id', v_cli.id,
    'telefone', public.normalizar_telefone_br(v_cli.telefone),
    'nome', NULLIF(pg_catalog.btrim(COALESCE(v_cli.nome, '')), ''),
    'email', v_perfil.email,
    'avatar_url', v_perfil.avatar_url,
    'status_vinculo', 'vinculado',
    'auth_metodo', 'telefone_simples',
    'qtd_correspondencias', 1,
    'pref_promocoes', COALESCE(v_perfil.pref_promocoes, false),
    'pref_promocoes_em', v_perfil.pref_promocoes_em,
    'pref_atualizacoes_pedido', COALESCE(v_perfil.pref_atualizacoes_pedido, true),
    'pref_atualizacoes_pedido_em', v_perfil.pref_atualizacoes_pedido_em,
    'cadastrado_em', v_cli.created_at,
    'enderecos', v_enderecos
  );
END;
$$;

REVOKE ALL ON FUNCTION public._loja_cliente_montar_payload(uuid, uuid) FROM PUBLIC, anon, authenticated;

-- ----------------------------------------------------------------------------
-- 4. RPC PÚBLICA: ENTRAR POR TELEFONE (RECONHECE IMEDIATAMENTE NA EMPRESA)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.loja_cliente_entrar_telefone(
  p_empresa_slug text,
  p_telefone text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_empresa_id uuid;
  v_norm text;
  v_chave text;
  v_cli record;
  v_has_enderecos boolean := false;
BEGIN
  v_empresa_id := public._loja_resolver_empresa_id(p_empresa_slug);
  IF v_empresa_id IS NULL THEN
    RAISE EXCEPTION 'Loja não encontrada.' USING ERRCODE = 'P0002';
  END IF;

  v_norm := public.normalizar_telefone_br(p_telefone);
  v_chave := public.telefone_br_chave_busca(p_telefone);
  IF pg_catalog.length(v_chave) < 10 THEN
    RAISE EXCEPTION 'Informe um número de telefone válido com DDD.' USING ERRCODE = '22023';
  END IF;

  SELECT
    c.id,
    c.endereco,
    c.numero,
    c.bairro,
    c.cidade
  INTO v_cli
  FROM public.clientes AS c
  WHERE c.empresa_id = v_empresa_id
    AND public.telefone_br_chave_busca(c.telefone) = v_chave
  ORDER BY c.created_at DESC NULLS LAST, c.id DESC
  LIMIT 1;

  IF v_cli.id IS NULL THEN
    RETURN pg_catalog.jsonb_build_object(
      'found', false,
      'telefone', v_norm
    );
  END IF;

  -- Garante perfil da loja virtual para este cliente (idempotente)
  INSERT INTO public.loja_cliente_perfis (empresa_id, cliente_id)
  VALUES (v_empresa_id, v_cli.id)
  ON CONFLICT (empresa_id, cliente_id) DO NOTHING;

  -- Se o cliente já possuía endereço em public.clientes e ainda não tem na loja, importa como principal
  SELECT EXISTS (
    SELECT 1
    FROM public.loja_cliente_enderecos AS e
    WHERE e.empresa_id = v_empresa_id
      AND e.cliente_id = v_cli.id
  )
  INTO v_has_enderecos;

  IF NOT v_has_enderecos
     AND NULLIF(pg_catalog.btrim(COALESCE(v_cli.endereco, '')), '') IS NOT NULL
     AND NULLIF(pg_catalog.btrim(COALESCE(v_cli.bairro, '')), '') IS NOT NULL
     AND NULLIF(pg_catalog.btrim(COALESCE(v_cli.cidade, '')), '') IS NOT NULL THEN
    INSERT INTO public.loja_cliente_enderecos (
      empresa_id, cliente_id, apelido, endereco, numero, bairro, cidade, principal
    )
    VALUES (
      v_empresa_id,
      v_cli.id,
      'Principal',
      pg_catalog.btrim(v_cli.endereco),
      COALESCE(NULLIF(pg_catalog.btrim(COALESCE(v_cli.numero, '')), ''), 'S/N'),
      pg_catalog.btrim(v_cli.bairro),
      pg_catalog.btrim(v_cli.cidade),
      true
    );
  END IF;

  RETURN pg_catalog.jsonb_build_object(
    'found', true,
    'telefone', v_norm,
    'account', public._loja_cliente_montar_payload(v_empresa_id, v_cli.id)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.loja_cliente_entrar_telefone(text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.loja_cliente_entrar_telefone(text, text) TO anon, authenticated;

-- ----------------------------------------------------------------------------
-- 5. RPC PÚBLICA: CADASTRAR CLIENTE NA LOJA (TELEFONE, NOME E ENDEREÇO)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.loja_cliente_cadastrar_telefone(
  p_empresa_slug text,
  p_telefone text,
  p_nome text,
  p_endereco text,
  p_numero text DEFAULT 'S/N',
  p_bairro text DEFAULT '',
  p_cidade text DEFAULT '',
  p_estado text DEFAULT NULL,
  p_cep text DEFAULT NULL,
  p_complemento text DEFAULT NULL,
  p_ponto_referencia text DEFAULT NULL,
  p_observacoes text DEFAULT NULL,
  p_email text DEFAULT NULL,
  p_vendedor_id uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_empresa_id uuid;
  v_norm text;
  v_chave text;
  v_nome text := pg_catalog.left(pg_catalog.btrim(COALESCE(p_nome, '')), 120);
  v_endereco text := pg_catalog.left(pg_catalog.btrim(COALESCE(p_endereco, '')), 200);
  v_numero text := COALESCE(NULLIF(pg_catalog.left(pg_catalog.btrim(COALESCE(p_numero, '')), 30), ''), 'S/N');
  v_bairro text := pg_catalog.left(pg_catalog.btrim(COALESCE(p_bairro, '')), 120);
  v_cidade text := pg_catalog.left(pg_catalog.btrim(COALESCE(p_cidade, '')), 120);
  v_estado text := NULLIF(pg_catalog.upper(pg_catalog.left(pg_catalog.btrim(COALESCE(p_estado, '')), 2)), '');
  v_cep text := NULLIF(pg_catalog.regexp_replace(COALESCE(p_cep, ''), '\D', '', 'g'), '');
  v_complemento text := NULLIF(pg_catalog.left(pg_catalog.btrim(COALESCE(p_complemento, '')), 120), '');
  v_ref text := NULLIF(pg_catalog.left(pg_catalog.btrim(COALESCE(p_ponto_referencia, '')), 200), '');
  v_obs text := NULLIF(pg_catalog.left(pg_catalog.btrim(COALESCE(p_observacoes, '')), 300), '');
  v_email text := NULLIF(pg_catalog.lower(pg_catalog.left(pg_catalog.btrim(COALESCE(p_email, '')), 180)), '');
  v_vendedor_validado uuid := NULL;
  v_cliente_id uuid;
  v_obs_cliente text;
BEGIN
  v_empresa_id := public._loja_resolver_empresa_id(p_empresa_slug);
  IF v_empresa_id IS NULL THEN
    RAISE EXCEPTION 'Loja não encontrada.' USING ERRCODE = 'P0002';
  END IF;

  v_norm := public.normalizar_telefone_br(p_telefone);
  v_chave := public.telefone_br_chave_busca(p_telefone);
  IF pg_catalog.length(v_chave) < 10 THEN
    RAISE EXCEPTION 'Informe um número de telefone válido com DDD.' USING ERRCODE = '22023';
  END IF;

  IF pg_catalog.length(v_nome) < 2 THEN
    RAISE EXCEPTION 'Informe seu nome completo.' USING ERRCODE = '22023';
  END IF;

  IF v_endereco = '' OR v_bairro = '' OR v_cidade = '' THEN
    RAISE EXCEPTION 'Preencha Rua/Logradouro, Bairro e Cidade.' USING ERRCODE = '22023';
  END IF;

  -- Evita duplicar cadastro dentro da mesma empresa
  SELECT c.id
  INTO v_cliente_id
  FROM public.clientes AS c
  WHERE c.empresa_id = v_empresa_id
    AND public.telefone_br_chave_busca(c.telefone) = v_chave
  ORDER BY c.created_at DESC NULLS LAST, c.id DESC
  LIMIT 1;

  IF v_cliente_id IS NOT NULL THEN
    INSERT INTO public.loja_cliente_perfis (empresa_id, cliente_id)
    VALUES (v_empresa_id, v_cliente_id)
    ON CONFLICT (empresa_id, cliente_id) DO NOTHING;

    RETURN pg_catalog.jsonb_build_object(
      'already_registered', true,
      'created', false,
      'account', public._loja_cliente_montar_payload(v_empresa_id, v_cliente_id)
    );
  END IF;

  -- Garante que vendedor_id (se enviado) pertence à mesma empresa
  IF p_vendedor_id IS NOT NULL AND pg_catalog.to_regclass('public.usuarios_equipe') IS NOT NULL THEN
    SELECT u.id
    INTO v_vendedor_validado
    FROM public.usuarios_equipe AS u
    WHERE u.id = p_vendedor_id
      AND u.empresa_id = v_empresa_id
    LIMIT 1;
  END IF;

  v_obs_cliente := NULLIF(
    pg_catalog.concat_ws(
      ' • ',
      CASE WHEN v_ref IS NOT NULL THEN 'Ref: ' || v_ref END,
      v_obs
    ),
    ''
  );

  INSERT INTO public.clientes (
    empresa_id,
    nome,
    telefone,
    endereco,
    numero,
    bairro,
    cidade,
    observacoes,
    tipo_cliente,
    taxa_entrega_padrao,
    saldo_devedor,
    vendedor_id
  )
  VALUES (
    v_empresa_id,
    v_nome,
    v_norm,
    v_endereco,
    v_numero,
    v_bairro,
    v_cidade,
    v_obs_cliente,
    'final',
    0,
    0,
    v_vendedor_validado
  )
  RETURNING id INTO v_cliente_id;

  INSERT INTO public.loja_cliente_perfis (
    empresa_id,
    cliente_id,
    email,
    pref_promocoes,
    pref_atualizacoes_pedido
  )
  VALUES (
    v_empresa_id,
    v_cliente_id,
    v_email,
    false,
    true
  )
  ON CONFLICT (empresa_id, cliente_id) DO UPDATE
    SET email = COALESCE(EXCLUDED.email, public.loja_cliente_perfis.email),
        updated_at = pg_catalog.now();

  INSERT INTO public.loja_cliente_enderecos (
    empresa_id,
    cliente_id,
    apelido,
    cep,
    endereco,
    numero,
    complemento,
    bairro,
    cidade,
    estado,
    ponto_referencia,
    observacoes,
    principal
  )
  VALUES (
    v_empresa_id,
    v_cliente_id,
    'Principal',
    CASE WHEN v_cep IS NOT NULL AND pg_catalog.length(v_cep) = 8 THEN v_cep ELSE NULL END,
    v_endereco,
    v_numero,
    v_complemento,
    v_bairro,
    v_cidade,
    v_estado,
    v_ref,
    v_obs,
    true
  );

  RETURN pg_catalog.jsonb_build_object(
    'already_registered', false,
    'created', true,
    'account', public._loja_cliente_montar_payload(v_empresa_id, v_cliente_id)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.loja_cliente_cadastrar_telefone(
  text, text, text, text, text, text, text, text, text, text, text, text, text, uuid
) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.loja_cliente_cadastrar_telefone(
  text, text, text, text, text, text, text, text, text, text, text, text, text, uuid
) TO anon, authenticated;

-- ----------------------------------------------------------------------------
-- 6. RPC PÚBLICA: OBTER CONTA (RESTAURAÇÃO/REFRESH DE SESSÃO POR EMPRESA)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.loja_cliente_obter_conta(
  p_empresa_slug text,
  p_cliente_id uuid,
  p_telefone text
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_ctx record;
BEGIN
  SELECT * INTO v_ctx
  FROM public._loja_cliente_validar_acesso(p_empresa_slug, p_cliente_id, p_telefone);

  RETURN public._loja_cliente_montar_payload(v_ctx.empresa_id, v_ctx.cliente_id);
END;
$$;

REVOKE ALL ON FUNCTION public.loja_cliente_obter_conta(text, uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.loja_cliente_obter_conta(text, uuid, text) TO anon, authenticated;

-- ----------------------------------------------------------------------------
-- 7. RPC PÚBLICA: ATUALIZAR PERFIL (NOME E E-MAIL)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.loja_cliente_atualizar_perfil(
  p_empresa_slug text,
  p_cliente_id uuid,
  p_telefone text,
  p_nome text,
  p_email text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_ctx record;
  v_nome text := pg_catalog.left(pg_catalog.btrim(COALESCE(p_nome, '')), 120);
  v_email text := NULLIF(pg_catalog.lower(pg_catalog.left(pg_catalog.btrim(COALESCE(p_email, '')), 180)), '');
BEGIN
  SELECT * INTO v_ctx
  FROM public._loja_cliente_validar_acesso(p_empresa_slug, p_cliente_id, p_telefone);

  IF pg_catalog.length(v_nome) < 2 THEN
    RAISE EXCEPTION 'Informe seu nome completo.' USING ERRCODE = '22023';
  END IF;

  UPDATE public.clientes
  SET nome = v_nome
  WHERE id = v_ctx.cliente_id
    AND empresa_id = v_ctx.empresa_id;

  INSERT INTO public.loja_cliente_perfis (empresa_id, cliente_id, email)
  VALUES (v_ctx.empresa_id, v_ctx.cliente_id, v_email)
  ON CONFLICT (empresa_id, cliente_id) DO UPDATE
    SET email = v_email,
        updated_at = pg_catalog.now();

  RETURN public._loja_cliente_montar_payload(v_ctx.empresa_id, v_ctx.cliente_id);
END;
$$;

REVOKE ALL ON FUNCTION public.loja_cliente_atualizar_perfil(text, uuid, text, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.loja_cliente_atualizar_perfil(text, uuid, text, text, text) TO anon, authenticated;

-- ----------------------------------------------------------------------------
-- 8. RPCs PÚBLICAS: ENDEREÇOS SALVOS DO CLIENTE (SINCRONIZA PRINCIPAL EM public.clientes)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.loja_cliente_salvar_endereco(
  p_empresa_slug text,
  p_cliente_id uuid,
  p_telefone text,
  p_endereco_id uuid DEFAULT NULL,
  p_apelido text DEFAULT NULL,
  p_cep text DEFAULT NULL,
  p_endereco text DEFAULT NULL,
  p_numero text DEFAULT NULL,
  p_complemento text DEFAULT NULL,
  p_bairro text DEFAULT NULL,
  p_cidade text DEFAULT NULL,
  p_estado text DEFAULT NULL,
  p_ponto_referencia text DEFAULT NULL,
  p_observacoes text DEFAULT NULL,
  p_principal boolean DEFAULT false
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_ctx record;
  v_endereco text := pg_catalog.left(pg_catalog.btrim(COALESCE(p_endereco, '')), 200);
  v_numero text := COALESCE(NULLIF(pg_catalog.left(pg_catalog.btrim(COALESCE(p_numero, '')), 30), ''), 'S/N');
  v_bairro text := pg_catalog.left(pg_catalog.btrim(COALESCE(p_bairro, '')), 120);
  v_cidade text := pg_catalog.left(pg_catalog.btrim(COALESCE(p_cidade, '')), 120);
  v_estado text := NULLIF(pg_catalog.upper(pg_catalog.left(pg_catalog.btrim(COALESCE(p_estado, '')), 2)), '');
  v_cep text := NULLIF(pg_catalog.regexp_replace(COALESCE(p_cep, ''), '\D', '', 'g'), '');
  v_apelido text := NULLIF(pg_catalog.left(pg_catalog.btrim(COALESCE(p_apelido, '')), 60), '');
  v_complemento text := NULLIF(pg_catalog.left(pg_catalog.btrim(COALESCE(p_complemento, '')), 120), '');
  v_ref text := NULLIF(pg_catalog.left(pg_catalog.btrim(COALESCE(p_ponto_referencia, '')), 200), '');
  v_obs text := NULLIF(pg_catalog.left(pg_catalog.btrim(COALESCE(p_observacoes, '')), 300), '');
  v_count integer := 0;
  v_set_principal boolean := false;
BEGIN
  SELECT * INTO v_ctx
  FROM public._loja_cliente_validar_acesso(p_empresa_slug, p_cliente_id, p_telefone);

  IF v_endereco = '' OR v_bairro = '' OR v_cidade = '' THEN
    RAISE EXCEPTION 'Preencha Rua/Logradouro, Bairro e Cidade.' USING ERRCODE = '22023';
  END IF;

  SELECT COUNT(*)::integer
  INTO v_count
  FROM public.loja_cliente_enderecos AS e
  WHERE e.empresa_id = v_ctx.empresa_id
    AND e.cliente_id = v_ctx.cliente_id;

  v_set_principal := COALESCE(p_principal, false) OR v_count = 0;

  IF v_set_principal THEN
    UPDATE public.loja_cliente_enderecos
    SET principal = false, updated_at = pg_catalog.now()
    WHERE empresa_id = v_ctx.empresa_id
      AND cliente_id = v_ctx.cliente_id
      AND principal IS TRUE;
  END IF;

  IF p_endereco_id IS NOT NULL THEN
    UPDATE public.loja_cliente_enderecos
    SET
      apelido = v_apelido,
      cep = CASE WHEN v_cep IS NOT NULL AND pg_catalog.length(v_cep) = 8 THEN v_cep ELSE NULL END,
      endereco = v_endereco,
      numero = v_numero,
      complemento = v_complemento,
      bairro = v_bairro,
      cidade = v_cidade,
      estado = v_estado,
      ponto_referencia = v_ref,
      observacoes = v_obs,
      principal = CASE WHEN v_set_principal THEN true ELSE principal END,
      updated_at = pg_catalog.now()
    WHERE id = p_endereco_id
      AND empresa_id = v_ctx.empresa_id
      AND cliente_id = v_ctx.cliente_id;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Endereço não encontrado.' USING ERRCODE = 'P0002';
    END IF;
  ELSE
    INSERT INTO public.loja_cliente_enderecos (
      empresa_id, cliente_id, apelido, cep, endereco, numero, complemento,
      bairro, cidade, estado, ponto_referencia, observacoes, principal
    )
    VALUES (
      v_ctx.empresa_id,
      v_ctx.cliente_id,
      v_apelido,
      CASE WHEN v_cep IS NOT NULL AND pg_catalog.length(v_cep) = 8 THEN v_cep ELSE NULL END,
      v_endereco,
      v_numero,
      v_complemento,
      v_bairro,
      v_cidade,
      v_estado,
      v_ref,
      v_obs,
      v_set_principal
    );
  END IF;

  IF v_set_principal THEN
    UPDATE public.clientes
    SET
      endereco = v_endereco,
      numero = v_numero,
      bairro = v_bairro,
      cidade = v_cidade
    WHERE id = v_ctx.cliente_id
      AND empresa_id = v_ctx.empresa_id;
  END IF;

  RETURN public._loja_cliente_montar_payload(v_ctx.empresa_id, v_ctx.cliente_id);
END;
$$;

REVOKE ALL ON FUNCTION public.loja_cliente_salvar_endereco(
  text, uuid, text, uuid, text, text, text, text, text, text, text, text, text, text, boolean
) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.loja_cliente_salvar_endereco(
  text, uuid, text, uuid, text, text, text, text, text, text, text, text, text, text, boolean
) TO anon, authenticated;

CREATE OR REPLACE FUNCTION public.loja_cliente_definir_endereco_principal(
  p_empresa_slug text,
  p_cliente_id uuid,
  p_telefone text,
  p_endereco_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_ctx record;
  v_target public.loja_cliente_enderecos%ROWTYPE;
BEGIN
  SELECT * INTO v_ctx
  FROM public._loja_cliente_validar_acesso(p_empresa_slug, p_cliente_id, p_telefone);

  SELECT * INTO v_target
  FROM public.loja_cliente_enderecos AS e
  WHERE e.id = p_endereco_id
    AND e.empresa_id = v_ctx.empresa_id
    AND e.cliente_id = v_ctx.cliente_id
  FOR UPDATE;

  IF v_target.id IS NULL THEN
    RAISE EXCEPTION 'Endereço não encontrado.' USING ERRCODE = 'P0002';
  END IF;

  UPDATE public.loja_cliente_enderecos
  SET principal = false, updated_at = pg_catalog.now()
  WHERE empresa_id = v_ctx.empresa_id
    AND cliente_id = v_ctx.cliente_id
    AND principal IS TRUE;

  UPDATE public.loja_cliente_enderecos
  SET principal = true, updated_at = pg_catalog.now()
  WHERE id = v_target.id
    AND empresa_id = v_ctx.empresa_id
    AND cliente_id = v_ctx.cliente_id;

  UPDATE public.clientes
  SET
    endereco = v_target.endereco,
    numero = v_target.numero,
    bairro = v_target.bairro,
    cidade = v_target.cidade
  WHERE id = v_ctx.cliente_id
    AND empresa_id = v_ctx.empresa_id;

  RETURN public._loja_cliente_montar_payload(v_ctx.empresa_id, v_ctx.cliente_id);
END;
$$;

REVOKE ALL ON FUNCTION public.loja_cliente_definir_endereco_principal(text, uuid, text, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.loja_cliente_definir_endereco_principal(text, uuid, text, uuid) TO anon, authenticated;

CREATE OR REPLACE FUNCTION public.loja_cliente_remover_endereco(
  p_empresa_slug text,
  p_cliente_id uuid,
  p_telefone text,
  p_endereco_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_ctx record;
  v_target public.loja_cliente_enderecos%ROWTYPE;
  v_novo public.loja_cliente_enderecos%ROWTYPE;
BEGIN
  SELECT * INTO v_ctx
  FROM public._loja_cliente_validar_acesso(p_empresa_slug, p_cliente_id, p_telefone);

  SELECT * INTO v_target
  FROM public.loja_cliente_enderecos AS e
  WHERE e.id = p_endereco_id
    AND e.empresa_id = v_ctx.empresa_id
    AND e.cliente_id = v_ctx.cliente_id
  FOR UPDATE;

  IF v_target.id IS NULL THEN
    RAISE EXCEPTION 'Endereço não encontrado.' USING ERRCODE = 'P0002';
  END IF;

  DELETE FROM public.loja_cliente_enderecos
  WHERE id = v_target.id
    AND empresa_id = v_ctx.empresa_id
    AND cliente_id = v_ctx.cliente_id;

  IF v_target.principal IS TRUE THEN
    SELECT * INTO v_novo
    FROM public.loja_cliente_enderecos AS e
    WHERE e.empresa_id = v_ctx.empresa_id
      AND e.cliente_id = v_ctx.cliente_id
    ORDER BY e.updated_at DESC, e.created_at DESC
    LIMIT 1
    FOR UPDATE;

    IF v_novo.id IS NOT NULL THEN
      UPDATE public.loja_cliente_enderecos
      SET principal = true, updated_at = pg_catalog.now()
      WHERE id = v_novo.id
        AND empresa_id = v_ctx.empresa_id
        AND cliente_id = v_ctx.cliente_id;

      UPDATE public.clientes
      SET
        endereco = v_novo.endereco,
        numero = v_novo.numero,
        bairro = v_novo.bairro,
        cidade = v_novo.cidade
      WHERE id = v_ctx.cliente_id
        AND empresa_id = v_ctx.empresa_id;
    END IF;
  END IF;

  RETURN public._loja_cliente_montar_payload(v_ctx.empresa_id, v_ctx.cliente_id);
END;
$$;

REVOKE ALL ON FUNCTION public.loja_cliente_remover_endereco(text, uuid, text, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.loja_cliente_remover_endereco(text, uuid, text, uuid) TO anon, authenticated;

-- ----------------------------------------------------------------------------
-- 9. RPC PÚBLICA: PREFERÊNCIAS DE COMUNICAÇÃO
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.loja_cliente_salvar_preferencias(
  p_empresa_slug text,
  p_cliente_id uuid,
  p_telefone text,
  p_pref_promocoes boolean,
  p_pref_atualizacoes_pedido boolean
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_ctx record;
BEGIN
  SELECT * INTO v_ctx
  FROM public._loja_cliente_validar_acesso(p_empresa_slug, p_cliente_id, p_telefone);

  INSERT INTO public.loja_cliente_perfis (
    empresa_id,
    cliente_id,
    pref_promocoes,
    pref_promocoes_em,
    pref_atualizacoes_pedido,
    pref_atualizacoes_pedido_em
  )
  VALUES (
    v_ctx.empresa_id,
    v_ctx.cliente_id,
    COALESCE(p_pref_promocoes, false),
    CASE WHEN COALESCE(p_pref_promocoes, false) THEN pg_catalog.now() ELSE NULL END,
    COALESCE(p_pref_atualizacoes_pedido, true),
    pg_catalog.now()
  )
  ON CONFLICT (empresa_id, cliente_id) DO UPDATE
    SET
      pref_promocoes = COALESCE(p_pref_promocoes, public.loja_cliente_perfis.pref_promocoes),
      pref_promocoes_em = CASE
        WHEN p_pref_promocoes IS NOT NULL
          AND public.loja_cliente_perfis.pref_promocoes IS DISTINCT FROM p_pref_promocoes
        THEN pg_catalog.now()
        ELSE public.loja_cliente_perfis.pref_promocoes_em
      END,
      pref_atualizacoes_pedido = COALESCE(p_pref_atualizacoes_pedido, public.loja_cliente_perfis.pref_atualizacoes_pedido),
      pref_atualizacoes_pedido_em = CASE
        WHEN p_pref_atualizacoes_pedido IS NOT NULL
          AND public.loja_cliente_perfis.pref_atualizacoes_pedido IS DISTINCT FROM p_pref_atualizacoes_pedido
        THEN pg_catalog.now()
        ELSE public.loja_cliente_perfis.pref_atualizacoes_pedido_em
      END,
      updated_at = pg_catalog.now();

  RETURN public._loja_cliente_montar_payload(v_ctx.empresa_id, v_ctx.cliente_id);
END;
$$;

REVOKE ALL ON FUNCTION public.loja_cliente_salvar_preferencias(text, uuid, text, boolean, boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.loja_cliente_salvar_preferencias(text, uuid, text, boolean, boolean) TO anon, authenticated;

-- ----------------------------------------------------------------------------
-- 10. RPC PÚBLICA: HISTÓRICO DE PEDIDOS DO CLIENTE NA EMPRESA ATUAL
--     (Sem expor custos, lucros, comissões ou pedidos de outra loja)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.loja_cliente_meus_pedidos(
  p_empresa_slug text,
  p_cliente_id uuid,
  p_telefone text
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_ctx record;
  v_pedidos jsonb := '[]'::jsonb;
BEGIN
  SELECT * INTO v_ctx
  FROM public._loja_cliente_validar_acesso(p_empresa_slug, p_cliente_id, p_telefone);

  SELECT COALESCE(
    pg_catalog.jsonb_agg(
      pg_catalog.jsonb_build_object(
        'id', p.id,
        'codigo', pg_catalog.upper(pg_catalog.left(p.id::text, 8)),
        'status', p.status,
        'forma_pagamento', p.forma_pagamento,
        'status_pagamento', p.status_pagamento,
        'valor_produtos', COALESCE(p.valor_produtos, 0),
        'taxa_entrega', COALESCE(p.taxa_entrega, 0),
        'valor_total', COALESCE(p.valor_total, 0),
        'data_entrega', p.data_entrega,
        'created_at', p.created_at,
        'itens', COALESCE((
          SELECT pg_catalog.jsonb_agg(
            pg_catalog.jsonb_build_object(
              'id', i.id,
              'produto_nome', i.produto_nome,
              'quantidade', COALESCE(i.quantidade, 1),
              'preco_unitario', COALESCE(i.preco_unitario_venda, 0),
              'subtotal', pg_catalog.round((COALESCE(i.quantidade, 1) * COALESCE(i.preco_unitario_venda, 0))::numeric, 2)
            )
            ORDER BY i.id ASC
          )
          FROM public.pedido_itens AS i
          WHERE i.pedido_id = p.id
        ), '[]'::jsonb)
      )
      ORDER BY p.created_at DESC
    ),
    '[]'::jsonb
  )
  INTO v_pedidos
  FROM public.pedidos AS p
  WHERE p.empresa_id = v_ctx.empresa_id
    AND p.cliente_id = v_ctx.cliente_id;

  RETURN v_pedidos;
END;
$$;

REVOKE ALL ON FUNCTION public.loja_cliente_meus_pedidos(text, uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.loja_cliente_meus_pedidos(text, uuid, text) TO anon, authenticated;

COMMIT;
