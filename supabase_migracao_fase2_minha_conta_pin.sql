-- ============================================================================
-- MIGRAÇÃO FASE 2: AUTENTICAÇÃO "MINHA CONTA" POR TELEFONE + PIN (SEM SMS)
-- Plataforma: SaaS LojAky (Multiempresa / Sabor Caipira e todas as lojas)
-- ============================================================================
-- REGRAS DE SEGURANÇA E PRESERVAÇÃO:
--   1. NÃO execute este script automaticamente sem revisão e autorização.
--   2. NÃO exclui nem altera clientes, pedidos, pedido_itens, produtos,
--      endereços existentes ou tabelas financeiras.
--   3. NÃO altera nenhuma política RLS existente em tabelas existentes.
--   4. NÃO armazena PIN em texto puro (apenas hash scrypt com salt único).
--   5. Contas existentes (auth_metodo = 'legado_sms') permanecem protegidas
--      e não podem ser assumidas ou sobrescritas por novo cadastro com PIN.
--   6. Todas as tabelas novas têm RLS ativado e ZERO privilégios para
--      PUBLIC, anon e authenticated (uso exclusivo do backend via service_role).
--   7. Isolamento multiempresa obrigatório via empresa_id em todas as tabelas
--      e RPCs.
--   8. Depende de supabase_migracao_fase1_minha_conta_cliente.sql aplicada.
-- ============================================================================

BEGIN;

-- ----------------------------------------------------------------------------
-- 1. EXTENSÃO CRIPTOGRÁFICA (idempotente)
-- ----------------------------------------------------------------------------
CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- ----------------------------------------------------------------------------
-- 2. COLUNAS ADICIONAIS E IDEMPOTENTES EM public.cliente_contas
--    Contas já existentes ficam automaticamente marcadas como 'legado_sms'
--    (protegidas até validação explícita de vínculo).
-- ----------------------------------------------------------------------------
ALTER TABLE public.cliente_contas
  ADD COLUMN IF NOT EXISTS auth_metodo text NOT NULL DEFAULT 'legado_sms',
  ADD COLUMN IF NOT EXISTS pin_verificado_em timestamptz;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_catalog.pg_constraint
    WHERE conname = 'chk_cliente_contas_auth_metodo'
      AND conrelid = 'public.cliente_contas'::regclass
  ) THEN
    ALTER TABLE public.cliente_contas
      ADD CONSTRAINT chk_cliente_contas_auth_metodo
      CHECK (auth_metodo IN ('legado_sms', 'pin_local'));
  END IF;
END;
$$;

-- ----------------------------------------------------------------------------
-- 3. TABELA DE CREDENCIAIS PIN (HASH SEGURO + CONTROLE DE FORÇA BRUTA)
--    Isolamento estrito por empresa_id + telefone_chave.
--    Nunca acessível diretamente pelo navegador (anon/authenticated).
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.cliente_pin_credenciais (
  id uuid PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid(),
  empresa_id uuid NOT NULL REFERENCES public.empresas(id) ON DELETE CASCADE,
  conta_id uuid NOT NULL REFERENCES public.cliente_contas(id) ON DELETE CASCADE,
  telefone_normalizado text NOT NULL,
  telefone_chave text NOT NULL,
  pin_hash text NOT NULL,
  pin_algoritmo text NOT NULL DEFAULT 'scrypt'
    CHECK (pin_algoritmo IN ('scrypt', 'bcrypt')),
  pin_definido_em timestamptz NOT NULL DEFAULT pg_catalog.now(),
  pin_atualizado_em timestamptz NOT NULL DEFAULT pg_catalog.now(),
  tentativas_falhas integer NOT NULL DEFAULT 0 CHECK (tentativas_falhas >= 0),
  bloqueado_ate timestamptz,
  ultimo_login_em timestamptz,
  ultimo_erro_em timestamptz,
  ativo boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT pg_catalog.now(),
  updated_at timestamptz NOT NULL DEFAULT pg_catalog.now(),
  CONSTRAINT uq_cliente_pin_empresa_telefone UNIQUE (empresa_id, telefone_chave),
  CONSTRAINT uq_cliente_pin_conta UNIQUE (conta_id)
);

CREATE INDEX IF NOT EXISTS idx_cliente_pin_empresa_bloqueio
  ON public.cliente_pin_credenciais (empresa_id, bloqueado_ate)
  WHERE bloqueado_ate IS NOT NULL;

ALTER TABLE public.cliente_pin_credenciais ENABLE ROW LEVEL SECURITY;
REVOKE ALL PRIVILEGES ON TABLE public.cliente_pin_credenciais FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.cliente_pin_credenciais TO service_role;

-- ----------------------------------------------------------------------------
-- 4. TABELA DE SESSÕES OPACAS DO CLIENTE (SOMENTE HASH SHA-256 DO TOKEN)
--    O token bruto existe apenas em trânsito (Bearer) e em memória no cliente.
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.cliente_auth_sessoes (
  id uuid PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid(),
  empresa_id uuid NOT NULL REFERENCES public.empresas(id) ON DELETE CASCADE,
  conta_id uuid NOT NULL REFERENCES public.cliente_contas(id) ON DELETE CASCADE,
  token_hash text NOT NULL UNIQUE,
  ip_hash text,
  user_agent text,
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  last_seen_at timestamptz NOT NULL DEFAULT pg_catalog.now(),
  created_at timestamptz NOT NULL DEFAULT pg_catalog.now()
);

CREATE INDEX IF NOT EXISTS idx_cliente_auth_sessoes_conta
  ON public.cliente_auth_sessoes (conta_id, empresa_id)
  WHERE revoked_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_cliente_auth_sessoes_expiracao
  ON public.cliente_auth_sessoes (expires_at);

ALTER TABLE public.cliente_auth_sessoes ENABLE ROW LEVEL SECURITY;
REVOKE ALL PRIVILEGES ON TABLE public.cliente_auth_sessoes FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.cliente_auth_sessoes TO service_role;

-- ----------------------------------------------------------------------------
-- 5. TABELA DE AUDITORIA E LIMITAÇÃO PERSISTENTE DE TENTATIVAS (ANTI-BRUTEFORCE)
--    Guarda apenas hash truncado do IP (sem IP em texto puro).
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.cliente_auth_tentativas (
  id uuid PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid(),
  empresa_id uuid NOT NULL REFERENCES public.empresas(id) ON DELETE CASCADE,
  telefone_chave text,
  ip_hash text,
  acao text NOT NULL CHECK (acao IN ('login', 'register', 'pin_change')),
  sucesso boolean NOT NULL,
  motivo text,
  created_at timestamptz NOT NULL DEFAULT pg_catalog.now()
);

CREATE INDEX IF NOT EXISTS idx_cliente_auth_tentativas_tel
  ON public.cliente_auth_tentativas (empresa_id, telefone_chave, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_cliente_auth_tentativas_ip
  ON public.cliente_auth_tentativas (ip_hash, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_cliente_auth_tentativas_created
  ON public.cliente_auth_tentativas (created_at);

ALTER TABLE public.cliente_auth_tentativas ENABLE ROW LEVEL SECURITY;
REVOKE ALL PRIVILEGES ON TABLE public.cliente_auth_tentativas FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, DELETE ON TABLE public.cliente_auth_tentativas TO service_role;

-- ----------------------------------------------------------------------------
-- 6. HELPER INTERNO: VALIDA CONTA PIN ATIVA E ISOLAMENTO POR EMPRESA
--    Acesso exclusivo para service_role / chamadas internas.
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public._cliente_pin_assert_conta(
  p_empresa_id uuid,
  p_conta_id uuid
)
RETURNS public.cliente_contas
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_conta public.cliente_contas%ROWTYPE;
BEGIN
  IF p_empresa_id IS NULL OR p_conta_id IS NULL THEN
    RAISE EXCEPTION 'Sessão inválida.' USING ERRCODE = '42501';
  END IF;

  SELECT cc.*
  INTO v_conta
  FROM public.cliente_contas AS cc
  WHERE cc.id = p_conta_id
    AND cc.empresa_id = p_empresa_id
    AND cc.auth_metodo = 'pin_local'
    AND EXISTS (
      SELECT 1
      FROM public.cliente_pin_credenciais AS cp
      WHERE cp.conta_id = cc.id
        AND cp.empresa_id = p_empresa_id
        AND cp.ativo IS TRUE
    )
  LIMIT 1;

  IF v_conta.id IS NULL THEN
    RAISE EXCEPTION 'Conta não autenticada ou indisponível para esta loja.' USING ERRCODE = '42501';
  END IF;

  RETURN v_conta;
END;
$$;

REVOKE ALL ON FUNCTION public._cliente_pin_assert_conta(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public._cliente_pin_assert_conta(uuid, uuid) TO service_role;

-- ----------------------------------------------------------------------------
-- 7. RPC INTERNA: MONTA PAYLOAD SEGURO SEM VAZAR CONTAGEM DE CADASTROS ANTIGOS
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.cliente_pin_conta_obter(
  p_empresa_id uuid,
  p_conta_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_conta public.cliente_contas%ROWTYPE;
  v_payload jsonb;
BEGIN
  v_conta := public._cliente_pin_assert_conta(p_empresa_id, p_conta_id);
  v_payload := public._cliente_montar_payload_conta(v_conta.id);

  IF v_payload IS NULL THEN
    RAISE EXCEPTION 'Conta não encontrada.' USING ERRCODE = 'P0002';
  END IF;

  -- Evita revelar se ou quantos cadastros legados existem antes da revisão da loja
  IF v_conta.status_vinculo <> 'vinculado' THEN
    v_payload := pg_catalog.jsonb_set(v_payload, '{qtd_correspondencias}', '0'::jsonb, true);
    v_payload := pg_catalog.jsonb_set(v_payload, '{cliente_id}', 'null'::jsonb, true);
  END IF;

  RETURN v_payload;
END;
$$;

REVOKE ALL ON FUNCTION public.cliente_pin_conta_obter(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.cliente_pin_conta_obter(uuid, uuid) TO service_role;

-- ----------------------------------------------------------------------------
-- 8. RPC INTERNA: ATUALIZAR PERFIL (NÃO ALTERA TELEFONE NEM ASSUME VÍNCULO)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.cliente_pin_atualizar_perfil(
  p_empresa_id uuid,
  p_conta_id uuid,
  p_nome text,
  p_email text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_conta public.cliente_contas%ROWTYPE;
  v_nome_limpo text;
  v_email_limpo text;
BEGIN
  v_conta := public._cliente_pin_assert_conta(p_empresa_id, p_conta_id);

  v_nome_limpo := NULLIF(pg_catalog.left(pg_catalog.btrim(COALESCE(p_nome, '')), 120), '');
  IF v_nome_limpo IS NULL THEN
    RAISE EXCEPTION 'Informe seu nome completo.' USING ERRCODE = '22023';
  END IF;

  v_email_limpo := NULLIF(pg_catalog.lower(pg_catalog.left(pg_catalog.btrim(COALESCE(p_email, '')), 180)), '');
  IF v_email_limpo IS NOT NULL AND v_email_limpo !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' THEN
    RAISE EXCEPTION 'Informe um e-mail válido.' USING ERRCODE = '22023';
  END IF;

  UPDATE public.cliente_contas
  SET
    nome = v_nome_limpo,
    email = v_email_limpo,
    updated_at = pg_catalog.now()
  WHERE id = v_conta.id
    AND empresa_id = p_empresa_id;

  -- Sincroniza nome em public.clientes SOMENTE quando o vínculo já está confirmado
  IF v_conta.status_vinculo = 'vinculado' AND v_conta.cliente_id IS NOT NULL THEN
    UPDATE public.clientes
    SET nome = v_nome_limpo
    WHERE id = v_conta.cliente_id
      AND empresa_id = p_empresa_id;
  END IF;

  RETURN public.cliente_pin_conta_obter(p_empresa_id, v_conta.id);
END;
$$;

REVOKE ALL ON FUNCTION public.cliente_pin_atualizar_perfil(uuid, uuid, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.cliente_pin_atualizar_perfil(uuid, uuid, text, text) TO service_role;

-- ----------------------------------------------------------------------------
-- 9. RPCs INTERNAS: ENDEREÇOS DA CONTA AUTENTICADA POR PIN
--    Preserva public.clientes.observacoes intacto.
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.cliente_pin_salvar_endereco(
  p_empresa_id uuid,
  p_conta_id uuid,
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
  v_conta := public._cliente_pin_assert_conta(p_empresa_id, p_conta_id);

  IF v_rua IS NULL OR v_num IS NULL OR v_bairro IS NULL OR v_cidade IS NULL THEN
    RAISE EXCEPTION 'Preencha Rua, Número, Bairro e Cidade.' USING ERRCODE = '22023';
  END IF;

  PERFORM 1
  FROM public.cliente_contas
  WHERE id = v_conta.id
    AND empresa_id = p_empresa_id
  FOR UPDATE;

  IF p_endereco_id IS NOT NULL THEN
    SELECT * INTO v_target
    FROM public.cliente_enderecos
    WHERE id = p_endereco_id
      AND conta_id = v_conta.id
      AND empresa_id = p_empresa_id
    FOR UPDATE;

    IF v_target.id IS NULL THEN
      RAISE EXCEPTION 'Endereço não encontrado.' USING ERRCODE = 'P0002';
    END IF;

    IF v_target.principal IS TRUE THEN
      v_is_principal := true;
    END IF;
  ELSE
    SELECT EXISTS (
      SELECT 1
      FROM public.cliente_enderecos
      WHERE conta_id = v_conta.id
        AND empresa_id = p_empresa_id
    ) INTO v_has_any;

    IF NOT v_has_any THEN
      v_is_principal := true;
    END IF;
  END IF;

  IF v_is_principal THEN
    UPDATE public.cliente_enderecos
    SET principal = false, updated_at = pg_catalog.now()
    WHERE conta_id = v_conta.id
      AND empresa_id = p_empresa_id
      AND principal IS TRUE
      AND (p_endereco_id IS NULL OR id <> p_endereco_id);
  END IF;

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
      AND empresa_id = p_empresa_id
    RETURNING id INTO v_end_id;
  ELSE
    INSERT INTO public.cliente_enderecos (
      empresa_id, conta_id, cliente_id, apelido, cep, endereco, numero,
      complemento, bairro, cidade, estado, ponto_referencia, observacoes, principal
    )
    VALUES (
      p_empresa_id, v_conta.id,
      CASE WHEN v_conta.status_vinculo = 'vinculado' THEN v_conta.cliente_id ELSE NULL END,
      COALESCE(v_apelido, CASE WHEN v_is_principal THEN 'Principal' ELSE 'Outro' END),
      v_cep, v_rua, v_num, v_comp, v_bairro, v_cidade, v_uf, v_ref, v_obs, v_is_principal
    )
    RETURNING id INTO v_end_id;
  END IF;

  IF v_is_principal AND v_conta.status_vinculo = 'vinculado' AND v_conta.cliente_id IS NOT NULL THEN
    UPDATE public.clientes
    SET
      endereco = v_rua,
      numero = v_num,
      bairro = v_bairro,
      cidade = v_cidade
    WHERE id = v_conta.cliente_id
      AND empresa_id = p_empresa_id;
  END IF;

  RETURN public.cliente_pin_conta_obter(p_empresa_id, v_conta.id);
END;
$$;

REVOKE ALL ON FUNCTION public.cliente_pin_salvar_endereco(uuid, uuid, uuid, text, text, text, text, text, text, text, text, text, text, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.cliente_pin_salvar_endereco(uuid, uuid, uuid, text, text, text, text, text, text, text, text, text, text, boolean) TO service_role;

CREATE OR REPLACE FUNCTION public.cliente_pin_definir_endereco_principal(
  p_empresa_id uuid,
  p_conta_id uuid,
  p_endereco_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_conta public.cliente_contas%ROWTYPE;
  v_target public.cliente_enderecos%ROWTYPE;
BEGIN
  v_conta := public._cliente_pin_assert_conta(p_empresa_id, p_conta_id);

  IF p_endereco_id IS NULL THEN
    RAISE EXCEPTION 'Endereço inválido.' USING ERRCODE = '22023';
  END IF;

  PERFORM 1
  FROM public.cliente_contas
  WHERE id = v_conta.id
    AND empresa_id = p_empresa_id
  FOR UPDATE;

  SELECT * INTO v_target
  FROM public.cliente_enderecos
  WHERE id = p_endereco_id
    AND conta_id = v_conta.id
    AND empresa_id = p_empresa_id
  FOR UPDATE;

  IF v_target.id IS NULL THEN
    RAISE EXCEPTION 'Endereço não encontrado.' USING ERRCODE = 'P0002';
  END IF;

  UPDATE public.cliente_enderecos
  SET principal = false, updated_at = pg_catalog.now()
  WHERE conta_id = v_conta.id
    AND empresa_id = p_empresa_id
    AND principal IS TRUE
    AND id <> v_target.id;

  UPDATE public.cliente_enderecos
  SET principal = true, updated_at = pg_catalog.now()
  WHERE id = v_target.id
    AND conta_id = v_conta.id
    AND empresa_id = p_empresa_id;

  IF v_conta.status_vinculo = 'vinculado' AND v_conta.cliente_id IS NOT NULL THEN
    UPDATE public.clientes
    SET
      endereco = v_target.endereco,
      numero = v_target.numero,
      bairro = v_target.bairro,
      cidade = v_target.cidade
    WHERE id = v_conta.cliente_id
      AND empresa_id = p_empresa_id;
  END IF;

  RETURN public.cliente_pin_conta_obter(p_empresa_id, v_conta.id);
END;
$$;

REVOKE ALL ON FUNCTION public.cliente_pin_definir_endereco_principal(uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.cliente_pin_definir_endereco_principal(uuid, uuid, uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.cliente_pin_remover_endereco(
  p_empresa_id uuid,
  p_conta_id uuid,
  p_endereco_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_conta public.cliente_contas%ROWTYPE;
  v_target public.cliente_enderecos%ROWTYPE;
  v_novo_principal public.cliente_enderecos%ROWTYPE;
BEGIN
  v_conta := public._cliente_pin_assert_conta(p_empresa_id, p_conta_id);

  IF p_endereco_id IS NULL THEN
    RAISE EXCEPTION 'Endereço inválido.' USING ERRCODE = '22023';
  END IF;

  PERFORM 1
  FROM public.cliente_contas
  WHERE id = v_conta.id
    AND empresa_id = p_empresa_id
  FOR UPDATE;

  SELECT * INTO v_target
  FROM public.cliente_enderecos
  WHERE id = p_endereco_id
    AND conta_id = v_conta.id
    AND empresa_id = p_empresa_id
  FOR UPDATE;

  IF v_target.id IS NULL THEN
    RAISE EXCEPTION 'Endereço não encontrado.' USING ERRCODE = 'P0002';
  END IF;

  DELETE FROM public.cliente_enderecos
  WHERE id = v_target.id
    AND conta_id = v_conta.id
    AND empresa_id = p_empresa_id;

  IF v_target.principal IS TRUE THEN
    SELECT * INTO v_novo_principal
    FROM public.cliente_enderecos
    WHERE conta_id = v_conta.id
      AND empresa_id = p_empresa_id
    ORDER BY updated_at DESC, created_at DESC
    LIMIT 1
    FOR UPDATE;

    IF v_novo_principal.id IS NOT NULL THEN
      UPDATE public.cliente_enderecos
      SET principal = true, updated_at = pg_catalog.now()
      WHERE id = v_novo_principal.id
        AND conta_id = v_conta.id
        AND empresa_id = p_empresa_id;

      IF v_conta.status_vinculo = 'vinculado' AND v_conta.cliente_id IS NOT NULL THEN
        UPDATE public.clientes
        SET
          endereco = v_novo_principal.endereco,
          numero = v_novo_principal.numero,
          bairro = v_novo_principal.bairro,
          cidade = v_novo_principal.cidade
        WHERE id = v_conta.cliente_id
          AND empresa_id = p_empresa_id;
      END IF;
    END IF;
  END IF;

  RETURN public.cliente_pin_conta_obter(p_empresa_id, v_conta.id);
END;
$$;

REVOKE ALL ON FUNCTION public.cliente_pin_remover_endereco(uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.cliente_pin_remover_endereco(uuid, uuid, uuid) TO service_role;

-- ----------------------------------------------------------------------------
-- 10. RPC INTERNA: SALVAR PREFERÊNCIAS (OPT-IN / OPT-OUT COM TIMESTAMP)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.cliente_pin_salvar_preferencias(
  p_empresa_id uuid,
  p_conta_id uuid,
  p_pref_promocoes boolean,
  p_pref_atualizacoes_pedido boolean
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_conta public.cliente_contas%ROWTYPE;
BEGIN
  v_conta := public._cliente_pin_assert_conta(p_empresa_id, p_conta_id);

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
    AND empresa_id = p_empresa_id;

  RETURN public.cliente_pin_conta_obter(p_empresa_id, v_conta.id);
END;
$$;

REVOKE ALL ON FUNCTION public.cliente_pin_salvar_preferencias(uuid, uuid, boolean, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.cliente_pin_salvar_preferencias(uuid, uuid, boolean, boolean) TO service_role;

-- ----------------------------------------------------------------------------
-- 11. RPC INTERNA: HISTÓRICO DE PEDIDOS (SOMENTE QUANDO status_vinculo = 'vinculado')
--     Nunca expõe custos, lucros, comissões ou pedidos de outra empresa.
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.cliente_pin_meus_pedidos(
  p_empresa_id uuid,
  p_conta_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_conta public.cliente_contas%ROWTYPE;
  v_pedidos jsonb;
BEGIN
  v_conta := public._cliente_pin_assert_conta(p_empresa_id, p_conta_id);

  IF v_conta.status_vinculo <> 'vinculado' OR v_conta.cliente_id IS NULL THEN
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
  WHERE p.empresa_id = p_empresa_id
    AND p.cliente_id = v_conta.cliente_id;

  RETURN v_pedidos;
END;
$$;

REVOKE ALL ON FUNCTION public.cliente_pin_meus_pedidos(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.cliente_pin_meus_pedidos(uuid, uuid) TO service_role;

-- ----------------------------------------------------------------------------
-- 12. RPC INTERNA: MANUTENÇÃO / LIMPEZA DE SESSÕES E TENTATIVAS ANTIGAS
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.cliente_pin_limpar_dados_expirados()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_sessoes integer := 0;
  v_tentativas integer := 0;
BEGIN
  DELETE FROM public.cliente_auth_sessoes
  WHERE expires_at < pg_catalog.now() - interval '1 day'
     OR (revoked_at IS NOT NULL AND revoked_at < pg_catalog.now() - interval '7 days');
  GET DIAGNOSTICS v_sessoes = ROW_COUNT;

  DELETE FROM public.cliente_auth_tentativas
  WHERE created_at < pg_catalog.now() - interval '30 days';
  GET DIAGNOSTICS v_tentativas = ROW_COUNT;

  RETURN pg_catalog.jsonb_build_object(
    'sessoes_removidas', v_sessoes,
    'tentativas_removidas', v_tentativas
  );
END;
$$;

REVOKE ALL ON FUNCTION public.cliente_pin_limpar_dados_expirados() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.cliente_pin_limpar_dados_expirados() TO service_role;


-- ----------------------------------------------------------------------------
-- 13. RPCs INTERNAS DE LOOKUP EXATO POR CHAVE DE TELEFONE (ZERO PII)
--     Usam public.telefone_br_chave_busca() para tratar o 9º dígito BR
--     identicamente à Fase 1, sem trafegar listas de clientes pela rede.
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.cliente_pin_checar_telefone(
  p_empresa_id uuid,
  p_telefone text
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $
DECLARE
  v_norm text := public.normalizar_telefone_br(p_telefone);
  v_key text := public.telefone_br_chave_busca(p_telefone);
  v_tem_conta boolean := false;
  v_qtd_clientes integer := 0;
BEGIN
  IF p_empresa_id IS NULL OR pg_catalog.length(v_norm) < 10 OR pg_catalog.length(v_key) < 10 THEN
    RAISE EXCEPTION 'Telefone inválido.' USING ERRCODE = '22023';
  END IF;

  SELECT EXISTS (
    SELECT 1
    FROM public.cliente_contas AS cc
    WHERE cc.empresa_id = p_empresa_id
      AND public.telefone_br_chave_busca(cc.telefone_normalizado) = v_key
  ) OR EXISTS (
    SELECT 1
    FROM public.cliente_pin_credenciais AS cp
    WHERE cp.empresa_id = p_empresa_id
      AND cp.telefone_chave = v_key
  )
  INTO v_tem_conta;

  SELECT COUNT(*)::integer
  INTO v_qtd_clientes
  FROM public.clientes AS c
  WHERE c.empresa_id = p_empresa_id
    AND public.telefone_br_chave_busca(c.telefone) = v_key;

  RETURN pg_catalog.jsonb_build_object(
    'telefone_normalizado', v_norm,
    'telefone_chave', v_key,
    'tem_conta_existente', v_tem_conta,
    'qtd_clientes_legados', v_qtd_clientes
  );
END;
$;

REVOKE ALL ON FUNCTION public.cliente_pin_checar_telefone(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.cliente_pin_checar_telefone(uuid, text) TO service_role;

COMMIT;

-- ============================================================================
-- CONSULTAS DE VERIFICAÇÃO (SOMENTE LEITURA — execute após aplicar a migração)
-- ============================================================================
-- SELECT auth_metodo, status_vinculo, COUNT(*)
-- FROM public.cliente_contas
-- GROUP BY auth_metodo, status_vinculo;
--
-- SELECT tablename, rowsecurity
-- FROM pg_tables
-- WHERE schemaname = 'public'
--   AND tablename IN ('cliente_pin_credenciais', 'cliente_auth_sessoes', 'cliente_auth_tentativas');
--
-- SELECT table_name, grantee, privilege_type
-- FROM information_schema.role_table_grants
-- WHERE table_schema = 'public'
--   AND table_name IN ('cliente_pin_credenciais', 'cliente_auth_sessoes', 'cliente_auth_tentativas')
--   AND grantee IN ('PUBLIC', 'anon', 'authenticated');
