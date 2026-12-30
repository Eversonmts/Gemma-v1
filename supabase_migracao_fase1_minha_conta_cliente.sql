-- ============================================================================
-- LOJA KI — FASE 1: MINHA CONTA DO CLIENTE (MIGRAÇÃO INCREMENTAL MULTIEMPRESA)
-- VERSÃO REVISADA PARA PRODUÇÃO (V2)
-- ============================================================================
-- Objetivo:
--   Habilitar a área pessoal "Minha Conta" em todas as lojas virtuais do
--   Micro SaaS usando autenticação por telefone (Supabase Phone Auth / SMS OTP)
--   com isolamento rigoroso por empresa_id e por auth.uid() no servidor.
--
-- Garantias desta migração:
--   - 100% incremental e idempotente (IF NOT EXISTS / CREATE OR REPLACE).
--   - NÃO executa ALTER TABLE em nenhuma tabela existente.
--   - NÃO altera, apaga nem sobrescreve pedidos, produtos ou dados financeiros.
--   - NÃO sobrescreve public.clientes.observacoes em hipótese alguma.
--   - NÃO remove nem altera políticas RLS existentes.
--   - NÃO registra consentimento de comunicação automaticamente (tudo opt-in).
--   - NÃO libera histórico antigo de public.clientes apenas por coincidência
--     automática de telefone (proteção contra reciclagem de número / SIM swap).
--   - IMPEDE duas contas vinculadas ao mesmo cliente na mesma empresa.
--   - IMPEDE associação entre empresas diferentes.
--   - Escritas nas tabelas novas ocorrem EXCLUSIVAMENTE via RPCs autorizadas.
--
-- Pré-requisitos:
--   1. Funções helpers multiempresa já existentes:
--      public.is_super_admin(), public.current_empresa_id(), public.is_admin()
--   2. Coluna public.empresas.excluida_em existente (módulo SaaS).
--   3. Supabase Dashboard -> Authentication -> Providers -> Phone habilitado
--      com provedor SMS externo configurado (ex.: Twilio, MessageBird, Vonage).
--
-- IMPORTANTE: Execute manualmente no Supabase SQL Editor após rodar as
-- consultas de pré-verificação. NÃO é executada automaticamente pelo app.
-- ============================================================================

BEGIN;

-- ----------------------------------------------------------------------------
-- 1. FUNÇÕES AUXILIARES DE NORMALIZAÇÃO DE TELEFONE (BRASIL)
--    Uso interno pelas RPCs SECURITY DEFINER (sem EXECUTE para clientes).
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
    v_digits := pg_catalog.substring(v_digits FROM 3);
  END IF;

  RETURN v_digits;
END;
$$;

REVOKE ALL ON FUNCTION public.normalizar_telefone_br(text) FROM PUBLIC, anon, authenticated;

-- Chave canônica DDD (2) + 8 dígitos finais para comparar celulares cadastrados
-- com ou sem o 9º dígito, sem jamais cruzar DDDs diferentes.
CREATE OR REPLACE FUNCTION public.telefone_br_chave_busca(p_raw text)
RETURNS text
LANGUAGE plpgsql
IMMUTABLE
SET search_path = ''
AS $$
DECLARE
  v_norm text;
BEGIN
  v_norm := public.normalizar_telefone_br(p_raw);
  IF pg_catalog.length(v_norm) = 11 AND pg_catalog.substring(v_norm FROM 3 FOR 1) = '9' THEN
    RETURN pg_catalog.left(v_norm, 2) || pg_catalog.right(v_norm, 8);
  END IF;
  RETURN v_norm;
END;
$$;

REVOKE ALL ON FUNCTION public.telefone_br_chave_busca(text) FROM PUBLIC, anon, authenticated;

-- ----------------------------------------------------------------------------
-- 2. TABELA DE VÍNCULO DE CONTA DO CLIENTE POR EMPRESA
--    Permite contas independentes por loja (UNIQUE empresa_id + auth_user_id)
--    e garante no máximo 1 conta vinculada por cliente na mesma empresa
--    (UNIQUE parcial empresa_id + cliente_id WHERE cliente_id IS NOT NULL).
--    Consentimentos iniciam FALSE com timestamp NULL (opt-in expresso).
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.cliente_contas (
  id uuid PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid(),
  empresa_id uuid NOT NULL REFERENCES public.empresas(id) ON DELETE CASCADE,
  auth_user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  cliente_id uuid REFERENCES public.clientes(id) ON DELETE SET NULL,
  telefone_normalizado text NOT NULL,
  nome text,
  email text,
  avatar_url text,
  status_vinculo text NOT NULL DEFAULT 'novo'
    CHECK (status_vinculo IN ('vinculado', 'pendente_revisao', 'novo')),
  origem_vinculo text NOT NULL DEFAULT 'novo_cadastro'
    CHECK (origem_vinculo IN ('novo_cadastro', 'revisao_admin', 'aguardando_revisao')),
  revisao_motivo text,
  qtd_correspondencias integer NOT NULL DEFAULT 0 CHECK (qtd_correspondencias >= 0),
  vinculado_em timestamptz,
  vinculado_por uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  pref_promocoes boolean NOT NULL DEFAULT false,
  pref_promocoes_em timestamptz DEFAULT NULL,
  pref_atualizacoes_pedido boolean NOT NULL DEFAULT false,
  pref_atualizacoes_pedido_em timestamptz DEFAULT NULL,
  created_at timestamptz NOT NULL DEFAULT pg_catalog.now(),
  updated_at timestamptz NOT NULL DEFAULT pg_catalog.now(),
  CONSTRAINT uq_cliente_contas_empresa_auth UNIQUE (empresa_id, auth_user_id)
);

-- Ajustes idempotentes EXCLUSIVAMENTE na tabela nova cliente_contas (caso V1 já exista)
ALTER TABLE public.cliente_contas
  ADD COLUMN IF NOT EXISTS origem_vinculo text NOT NULL DEFAULT 'novo_cadastro',
  ADD COLUMN IF NOT EXISTS revisao_motivo text,
  ADD COLUMN IF NOT EXISTS vinculado_em timestamptz,
  ADD COLUMN IF NOT EXISTS vinculado_por uuid REFERENCES auth.users(id) ON DELETE SET NULL;

ALTER TABLE public.cliente_contas
  ALTER COLUMN pref_promocoes SET DEFAULT false,
  ALTER COLUMN pref_promocoes_em SET DEFAULT NULL,
  ALTER COLUMN pref_atualizacoes_pedido SET DEFAULT false,
  ALTER COLUMN pref_atualizacoes_pedido_em SET DEFAULT NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_catalog.pg_constraint
    WHERE conname = 'chk_cliente_contas_origem_vinculo'
      AND conrelid = 'public.cliente_contas'::regclass
  ) THEN
    -- Só adiciona se não houver check inline equivalente criado pela definição acima
    IF NOT EXISTS (
      SELECT 1
      FROM pg_catalog.pg_constraint
      WHERE conrelid = 'public.cliente_contas'::regclass
        AND contype = 'c'
        AND pg_catalog.pg_get_constraintdef(oid) LIKE '%origem_vinculo%'
    ) THEN
      ALTER TABLE public.cliente_contas
        ADD CONSTRAINT chk_cliente_contas_origem_vinculo
        CHECK (origem_vinculo IN ('novo_cadastro', 'revisao_admin', 'aguardando_revisao'));
    END IF;
  END IF;
END;
$$;

-- Substitui índice não único da V1 por índice UNIQUE parcial impedindo
-- que duas contas diferentes sejam vinculadas ao mesmo cliente na mesma empresa.
DROP INDEX IF EXISTS public.idx_cliente_contas_empresa_cliente;
CREATE UNIQUE INDEX IF NOT EXISTS uq_cliente_contas_empresa_cliente
  ON public.cliente_contas (empresa_id, cliente_id)
  WHERE cliente_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_cliente_contas_empresa_telefone
  ON public.cliente_contas (empresa_id, telefone_normalizado);

CREATE INDEX IF NOT EXISTS idx_cliente_contas_empresa_status
  ON public.cliente_contas (empresa_id, status_vinculo);

-- ----------------------------------------------------------------------------
-- 3. TABELA DE ENDEREÇOS SALVOS DO CLIENTE (PRINCIPAL + ADICIONAIS)
--    Não altera public.clientes. O índice único parcial garante no máximo
--    um endereço principal por conta.
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.cliente_enderecos (
  id uuid PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid(),
  empresa_id uuid NOT NULL REFERENCES public.empresas(id) ON DELETE CASCADE,
  conta_id uuid NOT NULL REFERENCES public.cliente_contas(id) ON DELETE CASCADE,
  cliente_id uuid REFERENCES public.clientes(id) ON DELETE SET NULL,
  apelido text,
  cep text,
  endereco text NOT NULL,
  numero text NOT NULL,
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

CREATE INDEX IF NOT EXISTS idx_cliente_enderecos_conta
  ON public.cliente_enderecos (conta_id, empresa_id);

CREATE UNIQUE INDEX IF NOT EXISTS uq_cliente_enderecos_principal
  ON public.cliente_enderecos (conta_id)
  WHERE principal IS TRUE;

-- ----------------------------------------------------------------------------
-- 4. ROW LEVEL SECURITY (RLS) E PRIVILÉGIO MÍNIMO NAS TABELAS NOVAS
--    Nenhuma política de tabela existente é tocada.
-- ----------------------------------------------------------------------------
ALTER TABLE public.cliente_contas ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.cliente_enderecos ENABLE ROW LEVEL SECURITY;

-- Remove todos os privilégios diretos e concede apenas SELECT para authenticated
REVOKE ALL PRIVILEGES ON TABLE public.cliente_contas FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.cliente_contas TO authenticated;

REVOKE ALL PRIVILEGES ON TABLE public.cliente_enderecos FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.cliente_enderecos TO authenticated;

-- cliente_contas: cliente lê apenas a própria conta
DROP POLICY IF EXISTS "cliente_contas_select_own" ON public.cliente_contas;
CREATE POLICY "cliente_contas_select_own"
  ON public.cliente_contas
  FOR SELECT
  TO authenticated
  USING (auth.uid() IS NOT NULL AND auth_user_id = auth.uid());

-- cliente_contas: admin da mesma empresa ou super admin (NULL tratado como FALSE)
DROP POLICY IF EXISTS "cliente_contas_select_admin" ON public.cliente_contas;
CREATE POLICY "cliente_contas_select_admin"
  ON public.cliente_contas
  FOR SELECT
  TO authenticated
  USING (
    COALESCE(public.is_super_admin(), false)
    OR (
      public.current_empresa_id() IS NOT NULL
      AND empresa_id = public.current_empresa_id()
      AND COALESCE(public.is_admin(), false)
    )
  );

-- cliente_enderecos: cliente lê apenas os próprios endereços
DROP POLICY IF EXISTS "cliente_enderecos_select_own" ON public.cliente_enderecos;
CREATE POLICY "cliente_enderecos_select_own"
  ON public.cliente_enderecos
  FOR SELECT
  TO authenticated
  USING (
    auth.uid() IS NOT NULL
    AND EXISTS (
      SELECT 1
      FROM public.cliente_contas AS cc
      WHERE cc.id = cliente_enderecos.conta_id
        AND cc.empresa_id = cliente_enderecos.empresa_id
        AND cc.auth_user_id = auth.uid()
    )
  );

-- cliente_enderecos: admin da mesma empresa ou super admin (NULL tratado como FALSE)
DROP POLICY IF EXISTS "cliente_enderecos_select_admin" ON public.cliente_enderecos;
CREATE POLICY "cliente_enderecos_select_admin"
  ON public.cliente_enderecos
  FOR SELECT
  TO authenticated
  USING (
    COALESCE(public.is_super_admin(), false)
    OR (
      public.current_empresa_id() IS NOT NULL
      AND empresa_id = public.current_empresa_id()
      AND COALESCE(public.is_admin(), false)
    )
  );

-- ----------------------------------------------------------------------------
-- 5. HELPERS INTERNOS (SEM GRANT PARA CLIENTES)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public._cliente_auth_telefone_verificado()
RETURNS text
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_phone text;
  v_confirmed timestamptz;
BEGIN
  IF auth.uid() IS NULL THEN
    RETURN NULL;
  END IF;

  SELECT u.phone, u.phone_confirmed_at
  INTO v_phone, v_confirmed
  FROM auth.users AS u
  WHERE u.id = auth.uid()
  LIMIT 1;

  IF v_phone IS NULL OR pg_catalog.btrim(v_phone) = '' OR v_confirmed IS NULL THEN
    RETURN NULL;
  END IF;

  v_phone := public.normalizar_telefone_br(v_phone);
  IF pg_catalog.length(v_phone) < 10 THEN
    RETURN NULL;
  END IF;

  RETURN v_phone;
END;
$$;

REVOKE ALL ON FUNCTION public._cliente_auth_telefone_verificado() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public._cliente_resolver_empresa_id(p_empresa_slug text)
RETURNS uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT e.id
  FROM public.empresas AS e
  WHERE NULLIF(pg_catalog.btrim(COALESCE(p_empresa_slug, '')), '') IS NOT NULL
    AND pg_catalog.lower(pg_catalog.btrim(e.slug)) = pg_catalog.lower(pg_catalog.btrim(p_empresa_slug))
    AND e.excluida_em IS NULL
  LIMIT 1;
$$;

REVOKE ALL ON FUNCTION public._cliente_resolver_empresa_id(text) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public._cliente_montar_payload_conta(p_conta_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_conta public.cliente_contas%ROWTYPE;
  v_cliente_nome text;
  v_cliente_created timestamptz;
  v_enderecos jsonb;
BEGIN
  SELECT * INTO v_conta
  FROM public.cliente_contas
  WHERE id = p_conta_id;

  IF v_conta.id IS NULL THEN
    RETURN NULL;
  END IF;

  -- Só consulta nome/data de public.clientes se o vínculo estiver confirmado
  IF v_conta.status_vinculo = 'vinculado' AND v_conta.cliente_id IS NOT NULL THEN
    SELECT c.nome, c.created_at
    INTO v_cliente_nome, v_cliente_created
    FROM public.clientes AS c
    WHERE c.id = v_conta.cliente_id
      AND c.empresa_id = v_conta.empresa_id
    LIMIT 1;
  END IF;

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
  FROM public.cliente_enderecos AS e
  WHERE e.conta_id = v_conta.id
    AND e.empresa_id = v_conta.empresa_id;

  RETURN pg_catalog.jsonb_build_object(
    'id', v_conta.id,
    'empresa_id', v_conta.empresa_id,
    'cliente_id', CASE WHEN v_conta.status_vinculo = 'vinculado' THEN v_conta.cliente_id ELSE NULL END,
    'telefone', v_conta.telefone_normalizado,
    'nome', COALESCE(NULLIF(pg_catalog.btrim(v_conta.nome), ''), NULLIF(pg_catalog.btrim(v_cliente_nome), '')),
    'email', v_conta.email,
    'avatar_url', v_conta.avatar_url,
    'status_vinculo', v_conta.status_vinculo,
    'origem_vinculo', v_conta.origem_vinculo,
    'revisao_motivo', v_conta.revisao_motivo,
    'qtd_correspondencias', v_conta.qtd_correspondencias,
    'vinculado_em', v_conta.vinculado_em,
    'pref_promocoes', v_conta.pref_promocoes,
    'pref_promocoes_em', v_conta.pref_promocoes_em,
    'pref_atualizacoes_pedido', v_conta.pref_atualizacoes_pedido,
    'pref_atualizacoes_pedido_em', v_conta.pref_atualizacoes_pedido_em,
    'cadastrado_em', COALESCE(v_cliente_created, v_conta.created_at),
    'enderecos', v_enderecos
  );
END;
$$;

REVOKE ALL ON FUNCTION public._cliente_montar_payload_conta(uuid) FROM PUBLIC, anon, authenticated;

-- ----------------------------------------------------------------------------
-- 6. RPC: VINCULAR OU CRIAR CONTA COM PROTEÇÃO CONTRA RECICLAGEM DE TELEFONE
--    Regras de segurança:
--      - Conta já vinculada ao mesmo auth.uid() na empresa -> mantém vínculo.
--      - >= 1 cadastro pré-existente em public.clientes com o mesmo telefone ->
--        NÃO vincula automaticamente e NÃO expõe histórico/endereço/nome antigo.
--        Encaminha para 'pendente_revisao' até validação administrativa explícita
--        via cliente_admin_vincular_conta (proteção contra reutilização/SIM swap).
--      - 0 correspondências na empresa -> se p_nome informado, cria novo cliente
--        'final' vinculado com origem_vinculo = 'novo_cadastro'; senão 'novo'.
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.cliente_vincular_ou_criar_conta(
  p_empresa_slug text,
  p_nome text DEFAULT NULL,
  p_email text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_empresa_id uuid;
  v_phone text;
  v_key text;
  v_conta public.cliente_contas%ROWTYPE;
  v_match_count integer := 0;
  v_novo_cliente_id uuid;
  v_nome_limpo text;
  v_email_limpo text;
  v_motivo text;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Autenticação obrigatória.' USING ERRCODE = '42501';
  END IF;

  v_phone := public._cliente_auth_telefone_verificado();
  IF v_phone IS NULL THEN
    RAISE EXCEPTION 'Confirme seu telefone via código SMS para continuar.' USING ERRCODE = '42501';
  END IF;

  v_empresa_id := public._cliente_resolver_empresa_id(p_empresa_slug);
  IF v_empresa_id IS NULL THEN
    RAISE EXCEPTION 'Loja não encontrada.' USING ERRCODE = 'P0002';
  END IF;

  v_nome_limpo := NULLIF(pg_catalog.left(pg_catalog.btrim(COALESCE(p_nome, '')), 120), '');
  v_email_limpo := NULLIF(pg_catalog.lower(pg_catalog.left(pg_catalog.btrim(COALESCE(p_email, '')), 180)), '');
  IF v_email_limpo IS NOT NULL AND v_email_limpo !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' THEN
    RAISE EXCEPTION 'Informe um e-mail válido.' USING ERRCODE = '22023';
  END IF;

  -- Serializa criação/vinculação simultânea da mesma conta na mesma empresa
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtext(v_empresa_id::text || ':' || auth.uid()::text)
  );

  SELECT * INTO v_conta
  FROM public.cliente_contas
  WHERE empresa_id = v_empresa_id
    AND auth_user_id = auth.uid()
  FOR UPDATE;

  -- Conta já vinculada com segurança a este mesmo auth.uid() nesta empresa
  IF v_conta.id IS NOT NULL AND v_conta.status_vinculo = 'vinculado' AND v_conta.cliente_id IS NOT NULL THEN
    UPDATE public.cliente_contas
    SET
      telefone_normalizado = v_phone,
      nome = COALESCE(v_nome_limpo, nome),
      email = COALESCE(v_email_limpo, email),
      updated_at = pg_catalog.now()
    WHERE id = v_conta.id;

    IF v_nome_limpo IS NOT NULL THEN
      UPDATE public.clientes
      SET nome = v_nome_limpo
      WHERE id = v_conta.cliente_id
        AND empresa_id = v_empresa_id;
    END IF;

    RETURN public._cliente_montar_payload_conta(v_conta.id);
  END IF;

  v_key := public.telefone_br_chave_busca(v_phone);

  -- Conta correspondências apenas dentro da mesma empresa
  SELECT COUNT(*)::integer
  INTO v_match_count
  FROM public.clientes AS c
  WHERE c.empresa_id = v_empresa_id
    AND public.telefone_br_chave_busca(c.telefone) = v_key;

  -- Se já existe 1 ou mais cadastros com esse telefone na empresa, NÃO vincula
  -- automaticamente nem expõe dados/pedidos históricos (proteção contra
  -- reutilização de número por operadora / SIM swap).
  IF v_match_count >= 1 THEN
    v_motivo := CASE
      WHEN v_match_count = 1 THEN 'telefone_ja_cadastrado'
      ELSE 'multiplos_cadastros_mesmo_telefone'
    END;

    IF v_conta.id IS NULL THEN
      INSERT INTO public.cliente_contas (
        empresa_id, auth_user_id, cliente_id, telefone_normalizado,
        nome, email, status_vinculo, origem_vinculo, revisao_motivo,
        qtd_correspondencias, vinculado_em, vinculado_por,
        pref_promocoes, pref_promocoes_em,
        pref_atualizacoes_pedido, pref_atualizacoes_pedido_em
      )
      VALUES (
        v_empresa_id, auth.uid(), NULL, v_phone,
        v_nome_limpo, v_email_limpo, 'pendente_revisao', 'aguardando_revisao', v_motivo,
        v_match_count, NULL, NULL,
        false, NULL,
        false, NULL
      )
      RETURNING * INTO v_conta;
    ELSE
      UPDATE public.cliente_contas
      SET
        cliente_id = NULL,
        telefone_normalizado = v_phone,
        nome = COALESCE(v_nome_limpo, nome),
        email = COALESCE(v_email_limpo, email),
        status_vinculo = 'pendente_revisao',
        origem_vinculo = 'aguardando_revisao',
        revisao_motivo = v_motivo,
        qtd_correspondencias = v_match_count,
        vinculado_em = NULL,
        vinculado_por = NULL,
        updated_at = pg_catalog.now()
      WHERE id = v_conta.id
      RETURNING * INTO v_conta;
    END IF;

    RETURN public._cliente_montar_payload_conta(v_conta.id);
  END IF;

  -- 0 correspondências na empresa: sem risco de expor histórico de terceiros
  IF v_nome_limpo IS NOT NULL THEN
    INSERT INTO public.clientes (
      empresa_id, nome, telefone, tipo_cliente, taxa_entrega_padrao, saldo_devedor
    )
    VALUES (
      v_empresa_id, v_nome_limpo, v_phone, 'final', 0, 0
    )
    RETURNING id INTO v_novo_cliente_id;

    IF v_conta.id IS NULL THEN
      INSERT INTO public.cliente_contas (
        empresa_id, auth_user_id, cliente_id, telefone_normalizado,
        nome, email, status_vinculo, origem_vinculo, revisao_motivo,
        qtd_correspondencias, vinculado_em, vinculado_por,
        pref_promocoes, pref_promocoes_em,
        pref_atualizacoes_pedido, pref_atualizacoes_pedido_em
      )
      VALUES (
        v_empresa_id, auth.uid(), v_novo_cliente_id, v_phone,
        v_nome_limpo, v_email_limpo, 'vinculado', 'novo_cadastro', NULL,
        1, pg_catalog.now(), auth.uid(),
        false, NULL,
        false, NULL
      )
      RETURNING * INTO v_conta;
    ELSE
      UPDATE public.cliente_contas
      SET
        cliente_id = v_novo_cliente_id,
        telefone_normalizado = v_phone,
        nome = v_nome_limpo,
        email = COALESCE(v_email_limpo, email),
        status_vinculo = 'vinculado',
        origem_vinculo = 'novo_cadastro',
        revisao_motivo = NULL,
        qtd_correspondencias = 1,
        vinculado_em = pg_catalog.now(),
        vinculado_por = auth.uid(),
        updated_at = pg_catalog.now()
      WHERE id = v_conta.id
      RETURNING * INTO v_conta;
    END IF;
  ELSE
    IF v_conta.id IS NULL THEN
      INSERT INTO public.cliente_contas (
        empresa_id, auth_user_id, cliente_id, telefone_normalizado,
        email, status_vinculo, origem_vinculo, revisao_motivo,
        qtd_correspondencias, vinculado_em, vinculado_por,
        pref_promocoes, pref_promocoes_em,
        pref_atualizacoes_pedido, pref_atualizacoes_pedido_em
      )
      VALUES (
        v_empresa_id, auth.uid(), NULL, v_phone,
        v_email_limpo, 'novo', 'novo_cadastro', NULL,
        0, NULL, NULL,
        false, NULL,
        false, NULL
      )
      RETURNING * INTO v_conta;
    END IF;
  END IF;

  RETURN public._cliente_montar_payload_conta(v_conta.id);
END;
$$;

REVOKE ALL ON FUNCTION public.cliente_vincular_ou_criar_conta(text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.cliente_vincular_ou_criar_conta(text, text, text) TO authenticated;

-- ----------------------------------------------------------------------------
-- 7. RPC: OBTER DADOS DA PRÓPRIA CONTA
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.cliente_minha_conta_obter(p_empresa_slug text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_empresa_id uuid;
  v_conta_id uuid;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Autenticação obrigatória.' USING ERRCODE = '42501';
  END IF;

  IF public._cliente_auth_telefone_verificado() IS NULL THEN
    RAISE EXCEPTION 'Confirme seu telefone via código SMS para continuar.' USING ERRCODE = '42501';
  END IF;

  v_empresa_id := public._cliente_resolver_empresa_id(p_empresa_slug);
  IF v_empresa_id IS NULL THEN
    RAISE EXCEPTION 'Loja não encontrada.' USING ERRCODE = 'P0002';
  END IF;

  SELECT id INTO v_conta_id
  FROM public.cliente_contas
  WHERE empresa_id = v_empresa_id
    AND auth_user_id = auth.uid()
  LIMIT 1;

  IF v_conta_id IS NULL THEN
    RETURN public.cliente_vincular_ou_criar_conta(p_empresa_slug, NULL, NULL);
  END IF;

  RETURN public._cliente_montar_payload_conta(v_conta_id);
END;
$$;

REVOKE ALL ON FUNCTION public.cliente_minha_conta_obter(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.cliente_minha_conta_obter(text) TO authenticated;

-- ----------------------------------------------------------------------------
-- 8. RPC: ATUALIZAR PERFIL (NUNCA PERMITE ALTERAR TELEFONE VERIFICADO)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.cliente_atualizar_perfil(
  p_empresa_slug text,
  p_nome text,
  p_email text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_empresa_id uuid;
  v_conta public.cliente_contas%ROWTYPE;
  v_nome_limpo text;
  v_email_limpo text;
BEGIN
  IF auth.uid() IS NULL OR public._cliente_auth_telefone_verificado() IS NULL THEN
    RAISE EXCEPTION 'Autenticação por SMS obrigatória.' USING ERRCODE = '42501';
  END IF;

  v_empresa_id := public._cliente_resolver_empresa_id(p_empresa_slug);
  IF v_empresa_id IS NULL THEN
    RAISE EXCEPTION 'Loja não encontrada.' USING ERRCODE = 'P0002';
  END IF;

  v_nome_limpo := NULLIF(pg_catalog.left(pg_catalog.btrim(COALESCE(p_nome, '')), 120), '');
  IF v_nome_limpo IS NULL THEN
    RAISE EXCEPTION 'Informe seu nome completo.' USING ERRCODE = '22023';
  END IF;

  v_email_limpo := NULLIF(pg_catalog.lower(pg_catalog.left(pg_catalog.btrim(COALESCE(p_email, '')), 180)), '');
  IF v_email_limpo IS NOT NULL AND v_email_limpo !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' THEN
    RAISE EXCEPTION 'Informe um e-mail válido.' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_conta
  FROM public.cliente_contas
  WHERE empresa_id = v_empresa_id
    AND auth_user_id = auth.uid()
  FOR UPDATE;

  IF v_conta.id IS NULL THEN
    RETURN public.cliente_vincular_ou_criar_conta(p_empresa_slug, v_nome_limpo, v_email_limpo);
  END IF;

  IF v_conta.status_vinculo = 'novo' AND v_conta.cliente_id IS NULL THEN
    RETURN public.cliente_vincular_ou_criar_conta(p_empresa_slug, v_nome_limpo, v_email_limpo);
  END IF;

  UPDATE public.cliente_contas
  SET
    nome = v_nome_limpo,
    email = v_email_limpo,
    updated_at = pg_catalog.now()
  WHERE id = v_conta.id
    AND empresa_id = v_empresa_id
    AND auth_user_id = auth.uid();

  -- Sincroniza somente o nome quando o vínculo está confirmado
  IF v_conta.status_vinculo = 'vinculado' AND v_conta.cliente_id IS NOT NULL THEN
    UPDATE public.clientes
    SET nome = v_nome_limpo
    WHERE id = v_conta.cliente_id
      AND empresa_id = v_empresa_id;
  END IF;

  RETURN public._cliente_montar_payload_conta(v_conta.id);
END;
$$;

REVOKE ALL ON FUNCTION public.cliente_atualizar_perfil(text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.cliente_atualizar_perfil(text, text, text) TO authenticated;

-- ----------------------------------------------------------------------------
-- 9. RPCs: GERENCIAMENTO DE ENDEREÇOS (COM BLOQUEIO TRANSACIONAL)
--    - Valida propriedade do endereço ANTES de desmarcar o principal anterior.
--    - NÃO sobrescreve public.clientes.observacoes em hipótese alguma.
--    - Sincroniza apenas endereco, numero, bairro e cidade quando vinculado.
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.cliente_salvar_endereco(
  p_empresa_slug text,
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
  v_empresa_id uuid;
  v_conta public.cliente_contas%ROWTYPE;
  v_target public.cliente_enderecos%ROWTYPE;
  v_end_id uuid;
  v_rua text := NULLIF(pg_catalog.left(pg_catalog.btrim(COALESCE(p_endereco, '')), 180), '');
  v_num text := NULLIF(pg_catalog.left(pg_catalog.btrim(COALESCE(p_numero, '')), 40), '');
  v_bairro text := NULLIF(pg_catalog.left(pg_catalog.btrim(COALESCE(p_bairro, '')), 120), '');
  v_cidade text := NULLIF(pg_catalog.left(pg_catalog.btrim(COALESCE(p_cidade, '')), 120), '');
  v_uf text := NULLIF(pg_catalog.upper(pg_catalog.left(pg_catalog.btrim(COALESCE(p_estado, '')), 2)), '');
  v_cep text := NULLIF(pg_catalog.left(pg_catalog.regexp_replace(COALESCE(p_cep, ''), '\D', '', 'g'), 8), '');
  v_apelido text := NULLIF(pg_catalog.left(pg_catalog.btrim(COALESCE(p_apelido, '')), 40), '');
  v_comp text := NULLIF(pg_catalog.left(pg_catalog.btrim(COALESCE(p_complemento, '')), 120), '');
  v_ref text := NULLIF(pg_catalog.left(pg_catalog.btrim(COALESCE(p_ponto_referencia, '')), 180), '');
  v_obs text := NULLIF(pg_catalog.left(pg_catalog.btrim(COALESCE(p_observacoes, '')), 280), '');
  v_is_principal boolean := COALESCE(p_principal, false);
  v_has_any boolean;
BEGIN
  IF auth.uid() IS NULL OR public._cliente_auth_telefone_verificado() IS NULL THEN
    RAISE EXCEPTION 'Autenticação por SMS obrigatória.' USING ERRCODE = '42501';
  END IF;

  IF v_rua IS NULL OR v_num IS NULL OR v_bairro IS NULL OR v_cidade IS NULL THEN
    RAISE EXCEPTION 'Preencha Rua, Número, Bairro e Cidade.' USING ERRCODE = '22023';
  END IF;

  v_empresa_id := public._cliente_resolver_empresa_id(p_empresa_slug);
  IF v_empresa_id IS NULL THEN
    RAISE EXCEPTION 'Loja não encontrada.' USING ERRCODE = 'P0002';
  END IF;

  -- Bloqueio transacional da linha da conta para serializar alterações simultâneas
  SELECT * INTO v_conta
  FROM public.cliente_contas
  WHERE empresa_id = v_empresa_id
    AND auth_user_id = auth.uid()
  FOR UPDATE;

  IF v_conta.id IS NULL THEN
    RAISE EXCEPTION 'Complete seu cadastro antes de adicionar endereços.' USING ERRCODE = 'P0002';
  END IF;

  -- 1º: Quando for edição, valida PRIMEIRO propriedade e bloqueia o registro
  IF p_endereco_id IS NOT NULL THEN
    SELECT * INTO v_target
    FROM public.cliente_enderecos
    WHERE id = p_endereco_id
      AND conta_id = v_conta.id
      AND empresa_id = v_empresa_id
    FOR UPDATE;

    IF v_target.id IS NULL THEN
      RAISE EXCEPTION 'Endereço não encontrado.' USING ERRCODE = 'P0002';
    END IF;

    -- Não permite deixar a conta sem endereço principal ao editar o principal atual
    IF v_target.principal IS TRUE THEN
      v_is_principal := true;
    END IF;
  ELSE
    SELECT EXISTS (
      SELECT 1
      FROM public.cliente_enderecos
      WHERE conta_id = v_conta.id
        AND empresa_id = v_empresa_id
    ) INTO v_has_any;

    -- Primeiro endereço salvo vira principal automaticamente
    IF NOT v_has_any THEN
      v_is_principal := true;
    END IF;
  END IF;

  -- 2º: Somente APÓS validar propriedade, desmarca eventual principal anterior
  IF v_is_principal THEN
    UPDATE public.cliente_enderecos
    SET
      principal = false,
      updated_at = pg_catalog.now()
    WHERE conta_id = v_conta.id
      AND empresa_id = v_empresa_id
      AND principal IS TRUE
      AND (p_endereco_id IS NULL OR id <> p_endereco_id);
  END IF;

  -- 3º: Executa UPDATE ou INSERT
  IF p_endereco_id IS NOT NULL THEN
    UPDATE public.cliente_enderecos
    SET
      apelido = v_apelido,
      cep = v_cep,
      endereco = v_rua,
      numero = v_num,
      complemento = v_comp,
      bairro = v_bairro,
      cidade = v_cidade,
      estado = v_uf,
      ponto_referencia = v_ref,
      observacoes = v_obs,
      principal = v_is_principal,
      updated_at = pg_catalog.now()
    WHERE id = v_target.id
      AND conta_id = v_conta.id
      AND empresa_id = v_empresa_id
    RETURNING id INTO v_end_id;
  ELSE
    INSERT INTO public.cliente_enderecos (
      empresa_id, conta_id, cliente_id, apelido, cep, endereco, numero,
      complemento, bairro, cidade, estado, ponto_referencia, observacoes, principal
    )
    VALUES (
      v_empresa_id, v_conta.id,
      CASE WHEN v_conta.status_vinculo = 'vinculado' THEN v_conta.cliente_id ELSE NULL END,
      COALESCE(v_apelido, CASE WHEN v_is_principal THEN 'Principal' ELSE 'Outro' END),
      v_cep, v_rua, v_num, v_comp, v_bairro, v_cidade, v_uf, v_ref, v_obs, v_is_principal
    )
    RETURNING id INTO v_end_id;
  END IF;

  -- 4º: Sincroniza APENAS endereco, numero, bairro e cidade em public.clientes.
  --     public.clientes.observacoes é preservado integralmente.
  IF v_is_principal AND v_conta.status_vinculo = 'vinculado' AND v_conta.cliente_id IS NOT NULL THEN
    UPDATE public.clientes
    SET
      endereco = v_rua,
      numero = v_num,
      bairro = v_bairro,
      cidade = v_cidade
    WHERE id = v_conta.cliente_id
      AND empresa_id = v_empresa_id;
  END IF;

  RETURN public._cliente_montar_payload_conta(v_conta.id);
END;
$$;

REVOKE ALL ON FUNCTION public.cliente_salvar_endereco(text, uuid, text, text, text, text, text, text, text, text, text, text, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.cliente_salvar_endereco(text, uuid, text, text, text, text, text, text, text, text, text, text, boolean) TO authenticated;

CREATE OR REPLACE FUNCTION public.cliente_definir_endereco_principal(
  p_empresa_slug text,
  p_endereco_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_empresa_id uuid;
  v_conta public.cliente_contas%ROWTYPE;
  v_end public.cliente_enderecos%ROWTYPE;
BEGIN
  IF auth.uid() IS NULL OR public._cliente_auth_telefone_verificado() IS NULL THEN
    RAISE EXCEPTION 'Autenticação por SMS obrigatória.' USING ERRCODE = '42501';
  END IF;

  IF p_endereco_id IS NULL THEN
    RAISE EXCEPTION 'Endereço inválido.' USING ERRCODE = '22023';
  END IF;

  v_empresa_id := public._cliente_resolver_empresa_id(p_empresa_slug);
  IF v_empresa_id IS NULL THEN
    RAISE EXCEPTION 'Loja não encontrada.' USING ERRCODE = 'P0002';
  END IF;

  -- Bloqueio transacional da conta
  SELECT * INTO v_conta
  FROM public.cliente_contas
  WHERE empresa_id = v_empresa_id
    AND auth_user_id = auth.uid()
  FOR UPDATE;

  IF v_conta.id IS NULL THEN
    RAISE EXCEPTION 'Conta não encontrada.' USING ERRCODE = 'P0002';
  END IF;

  -- Valida propriedade ANTES de desmarcar o principal anterior
  SELECT * INTO v_end
  FROM public.cliente_enderecos
  WHERE id = p_endereco_id
    AND conta_id = v_conta.id
    AND empresa_id = v_empresa_id
  FOR UPDATE;

  IF v_end.id IS NULL THEN
    RAISE EXCEPTION 'Endereço não encontrado.' USING ERRCODE = 'P0002';
  END IF;

  UPDATE public.cliente_enderecos
  SET principal = false, updated_at = pg_catalog.now()
  WHERE conta_id = v_conta.id
    AND empresa_id = v_empresa_id
    AND principal IS TRUE
    AND id <> v_end.id;

  UPDATE public.cliente_enderecos
  SET principal = true, updated_at = pg_catalog.now()
  WHERE id = v_end.id
    AND conta_id = v_conta.id
    AND empresa_id = v_empresa_id;

  -- Sincroniza APENAS endereco, numero, bairro e cidade; preserva observacoes.
  IF v_conta.status_vinculo = 'vinculado' AND v_conta.cliente_id IS NOT NULL THEN
    UPDATE public.clientes
    SET
      endereco = v_end.endereco,
      numero = v_end.numero,
      bairro = v_end.bairro,
      cidade = v_end.cidade
    WHERE id = v_conta.cliente_id
      AND empresa_id = v_empresa_id;
  END IF;

  RETURN public._cliente_montar_payload_conta(v_conta.id);
END;
$$;

REVOKE ALL ON FUNCTION public.cliente_definir_endereco_principal(text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.cliente_definir_endereco_principal(text, uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.cliente_remover_endereco(
  p_empresa_slug text,
  p_endereco_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_empresa_id uuid;
  v_conta public.cliente_contas%ROWTYPE;
  v_end public.cliente_enderecos%ROWTYPE;
  v_next_id uuid;
BEGIN
  IF auth.uid() IS NULL OR public._cliente_auth_telefone_verificado() IS NULL THEN
    RAISE EXCEPTION 'Autenticação por SMS obrigatória.' USING ERRCODE = '42501';
  END IF;

  IF p_endereco_id IS NULL THEN
    RAISE EXCEPTION 'Endereço inválido.' USING ERRCODE = '22023';
  END IF;

  v_empresa_id := public._cliente_resolver_empresa_id(p_empresa_slug);
  IF v_empresa_id IS NULL THEN
    RAISE EXCEPTION 'Loja não encontrada.' USING ERRCODE = 'P0002';
  END IF;

  -- Bloqueio transacional da conta
  SELECT * INTO v_conta
  FROM public.cliente_contas
  WHERE empresa_id = v_empresa_id
    AND auth_user_id = auth.uid()
  FOR UPDATE;

  IF v_conta.id IS NULL THEN
    RAISE EXCEPTION 'Conta não encontrada.' USING ERRCODE = 'P0002';
  END IF;

  SELECT * INTO v_end
  FROM public.cliente_enderecos
  WHERE id = p_endereco_id
    AND conta_id = v_conta.id
    AND empresa_id = v_empresa_id
  FOR UPDATE;

  IF v_end.id IS NULL THEN
    RAISE EXCEPTION 'Endereço não encontrado.' USING ERRCODE = 'P0002';
  END IF;

  DELETE FROM public.cliente_enderecos
  WHERE id = v_end.id
    AND conta_id = v_conta.id
    AND empresa_id = v_empresa_id;

  IF v_end.principal IS TRUE THEN
    SELECT id INTO v_next_id
    FROM public.cliente_enderecos
    WHERE conta_id = v_conta.id
      AND empresa_id = v_empresa_id
    ORDER BY updated_at DESC, created_at DESC
    LIMIT 1
    FOR UPDATE;

    IF v_next_id IS NOT NULL THEN
      UPDATE public.cliente_enderecos
      SET principal = true, updated_at = pg_catalog.now()
      WHERE id = v_next_id
        AND conta_id = v_conta.id
        AND empresa_id = v_empresa_id;
    END IF;
  END IF;

  RETURN public._cliente_montar_payload_conta(v_conta.id);
END;
$$;

REVOKE ALL ON FUNCTION public.cliente_remover_endereco(text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.cliente_remover_endereco(text, uuid) TO authenticated;

-- ----------------------------------------------------------------------------
-- 10. RPC: PREFERÊNCIAS DE COMUNICAÇÃO (OPT-IN EXPRESSO E AUDITÁVEL)
--     Timestamp só é gravado/atualizado quando há alteração expressa do valor.
--     Parâmetros NULL preservam o estado atual sem registrar consentimento.
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.cliente_salvar_preferencias(
  p_empresa_slug text,
  p_pref_promocoes boolean,
  p_pref_atualizacoes_pedido boolean
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_empresa_id uuid;
  v_conta public.cliente_contas%ROWTYPE;
BEGIN
  IF auth.uid() IS NULL OR public._cliente_auth_telefone_verificado() IS NULL THEN
    RAISE EXCEPTION 'Autenticação por SMS obrigatória.' USING ERRCODE = '42501';
  END IF;

  v_empresa_id := public._cliente_resolver_empresa_id(p_empresa_slug);
  IF v_empresa_id IS NULL THEN
    RAISE EXCEPTION 'Loja não encontrada.' USING ERRCODE = 'P0002';
  END IF;

  SELECT * INTO v_conta
  FROM public.cliente_contas
  WHERE empresa_id = v_empresa_id
    AND auth_user_id = auth.uid()
  FOR UPDATE;

  IF v_conta.id IS NULL THEN
    RAISE EXCEPTION 'Conta não encontrada.' USING ERRCODE = 'P0002';
  END IF;

  UPDATE public.cliente_contas
  SET
    pref_promocoes = COALESCE(p_pref_promocoes, pref_promocoes),
    pref_promocoes_em = CASE
      WHEN p_pref_promocoes IS NOT NULL
        AND pref_promocoes IS DISTINCT FROM p_pref_promocoes
      THEN pg_catalog.now()
      ELSE pref_promocoes_em
    END,
    pref_atualizacoes_pedido = COALESCE(p_pref_atualizacoes_pedido, pref_atualizacoes_pedido),
    pref_atualizacoes_pedido_em = CASE
      WHEN p_pref_atualizacoes_pedido IS NOT NULL
        AND pref_atualizacoes_pedido IS DISTINCT FROM p_pref_atualizacoes_pedido
      THEN pg_catalog.now()
      ELSE pref_atualizacoes_pedido_em
    END,
    updated_at = pg_catalog.now()
  WHERE id = v_conta.id
    AND empresa_id = v_empresa_id
    AND auth_user_id = auth.uid();

  RETURN public._cliente_montar_payload_conta(v_conta.id);
END;
$$;

REVOKE ALL ON FUNCTION public.cliente_salvar_preferencias(text, boolean, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.cliente_salvar_preferencias(text, boolean, boolean) TO authenticated;

-- ----------------------------------------------------------------------------
-- 11. RPC: HISTÓRICO DE PEDIDOS DO PRÓPRIO CLIENTE NA EMPRESA ATIVA
--     Retorna exclusivamente pedidos quando status_vinculo = 'vinculado'.
--     Nunca retorna custos, lucros, comissões ou pedidos de terceiros/outra loja.
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.cliente_meus_pedidos(p_empresa_slug text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_empresa_id uuid;
  v_conta public.cliente_contas%ROWTYPE;
  v_pedidos jsonb;
BEGIN
  IF auth.uid() IS NULL OR public._cliente_auth_telefone_verificado() IS NULL THEN
    RAISE EXCEPTION 'Autenticação por SMS obrigatória.' USING ERRCODE = '42501';
  END IF;

  v_empresa_id := public._cliente_resolver_empresa_id(p_empresa_slug);
  IF v_empresa_id IS NULL THEN
    RAISE EXCEPTION 'Loja não encontrada.' USING ERRCODE = 'P0002';
  END IF;

  SELECT * INTO v_conta
  FROM public.cliente_contas
  WHERE empresa_id = v_empresa_id
    AND auth_user_id = auth.uid()
  LIMIT 1;

  IF v_conta.id IS NULL OR v_conta.status_vinculo <> 'vinculado' OR v_conta.cliente_id IS NULL THEN
    RETURN '[]'::jsonb;
  END IF;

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
  WHERE p.empresa_id = v_empresa_id
    AND p.cliente_id = v_conta.cliente_id;

  RETURN v_pedidos;
END;
$$;

REVOKE ALL ON FUNCTION public.cliente_meus_pedidos(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.cliente_meus_pedidos(text) TO authenticated;

-- ----------------------------------------------------------------------------
-- 12. RPC ADMINISTRATIVA: CONFIRMAR VÍNCULO APÓS VALIDAÇÃO DA LOJA
--     - Trata NULL de is_super_admin(), is_admin() e current_empresa_id()
--       com segurança (COALESCE / IS DISTINCT FROM).
--     - Impede admin comum de vincular contas de outra empresa.
--     - Impede associar cliente de outra empresa.
--     - Impede duas contas vinculadas ao mesmo cliente na mesma empresa.
--     - Registra vinculado_em, vinculado_por e origem_vinculo = 'revisao_admin'.
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.cliente_admin_vincular_conta(
  p_conta_id uuid,
  p_cliente_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_is_super boolean := COALESCE(public.is_super_admin(), false);
  v_is_admin boolean := COALESCE(public.is_admin(), false);
  v_admin_empresa_id uuid := public.current_empresa_id();
  v_conta public.cliente_contas%ROWTYPE;
  v_cliente_empresa uuid;
  v_conta_conflitante_id uuid;
BEGIN
  IF auth.uid() IS NULL OR NOT (v_is_super OR v_is_admin) THEN
    RAISE EXCEPTION 'Acesso restrito a administradores.' USING ERRCODE = '42501';
  END IF;

  IF p_conta_id IS NULL OR p_cliente_id IS NULL THEN
    RAISE EXCEPTION 'Informe a conta e o cliente para vinculação.' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_conta
  FROM public.cliente_contas
  WHERE id = p_conta_id
  FOR UPDATE;

  IF v_conta.id IS NULL THEN
    RAISE EXCEPTION 'Conta não encontrada.' USING ERRCODE = 'P0002';
  END IF;

  IF NOT v_is_super AND (
    v_admin_empresa_id IS NULL
    OR v_conta.empresa_id IS DISTINCT FROM v_admin_empresa_id
  ) THEN
    RAISE EXCEPTION 'Acesso negado para outra empresa.' USING ERRCODE = '42501';
  END IF;

  -- Idempotência segura caso já esteja vinculado ao mesmo cliente
  IF v_conta.status_vinculo = 'vinculado' AND v_conta.cliente_id = p_cliente_id THEN
    RETURN public._cliente_montar_payload_conta(v_conta.id);
  END IF;

  -- Impede sobrescrever vínculo existente de outro cliente sem desvinculação explícita
  IF v_conta.status_vinculo = 'vinculado'
    AND v_conta.cliente_id IS NOT NULL
    AND v_conta.cliente_id IS DISTINCT FROM p_cliente_id THEN
    RAISE EXCEPTION 'Esta conta já está vinculada a outro cliente.' USING ERRCODE = '23505';
  END IF;

  SELECT c.empresa_id INTO v_cliente_empresa
  FROM public.clientes AS c
  WHERE c.id = p_cliente_id
  LIMIT 1;

  IF v_cliente_empresa IS NULL OR v_cliente_empresa IS DISTINCT FROM v_conta.empresa_id THEN
    RAISE EXCEPTION 'O cliente informado não pertence à mesma empresa.' USING ERRCODE = '22023';
  END IF;

  -- Impede duas contas diferentes vinculadas ao mesmo cliente na mesma empresa
  SELECT cc.id INTO v_conta_conflitante_id
  FROM public.cliente_contas AS cc
  WHERE cc.empresa_id = v_conta.empresa_id
    AND cc.cliente_id = p_cliente_id
    AND cc.id <> v_conta.id
  LIMIT 1;

  IF v_conta_conflitante_id IS NOT NULL THEN
    RAISE EXCEPTION 'Este cliente já está vinculado a outra conta nesta loja.' USING ERRCODE = '23505';
  END IF;

  UPDATE public.cliente_contas
  SET
    cliente_id = p_cliente_id,
    status_vinculo = 'vinculado',
    origem_vinculo = 'revisao_admin',
    revisao_motivo = NULL,
    qtd_correspondencias = 1,
    vinculado_em = pg_catalog.now(),
    vinculado_por = auth.uid(),
    updated_at = pg_catalog.now()
  WHERE id = v_conta.id
    AND empresa_id = v_conta.empresa_id;

  UPDATE public.cliente_enderecos
  SET
    cliente_id = p_cliente_id,
    updated_at = pg_catalog.now()
  WHERE conta_id = v_conta.id
    AND empresa_id = v_conta.empresa_id;

  RETURN public._cliente_montar_payload_conta(v_conta.id);
END;
$$;

REVOKE ALL ON FUNCTION public.cliente_admin_vincular_conta(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.cliente_admin_vincular_conta(uuid, uuid) TO authenticated;

COMMIT;
