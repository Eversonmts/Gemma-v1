-- ============================================================================
-- GEMA SAAS — REESTRUTURAÇÃO COMPLETA DO MÓDULO EMPRESAS / SAAS
-- ============================================================================
-- Arquivo: supabase_migracao_saas_gestao_empresas.sql
-- Tipo: Migração incremental e idempotente (execução manual no Supabase SQL Editor)
--
-- GARANTIAS DE PRESERVAÇÃO:
--   - NÃO apaga registros existentes.
--   - NÃO altera pedidos, produtos, clientes, usuários ou movimentações financeiras.
--   - NÃO substitui a arquitetura de autenticação atual (Supabase Auth + usuarios_equipe).
--   - Preserva integralmente o isolamento multiempresa por empresa_id.
--   - NÃO executa pagamentos automáticos nem simula gateway.
--   - Restringe TODAS as operações administrativas SaaS a public.is_super_admin() no banco.
--
-- ORDEM RECOMENDADA:
--   1. Certifique-se de que supabase_migracao_multiempresa_pendencias.sql (ou helpers
--      public.is_super_admin() / public.current_empresa_id()) já foi executado.
--   2. Execute ESTE script integralmente no Supabase SQL Editor.
--   3. Valide usando as consultas somente leitura ao final deste arquivo.
-- ============================================================================

BEGIN;

-- ----------------------------------------------------------------------------
-- 1. GARANTIA DE HELPERS DE AUTORIZAÇÃO (NÃO SOBRESCREVE DADOS)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.is_super_admin()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.usuarios_equipe AS u
    WHERE auth.uid() IS NOT NULL
      AND u.auth_user_id = auth.uid()
      AND u.ativo IS TRUE
      AND COALESCE(u.is_super_admin, false) IS TRUE
  );
$$;

REVOKE ALL ON FUNCTION public.is_super_admin() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_super_admin() TO authenticated;

-- ----------------------------------------------------------------------------
-- 2. COLUNAS INCREMENTAIS EM public.empresas (SEM DUPLICAR COLUNAS EXISTENTES)
--    Reaproveita: id, nome, slug, dominio_customizado, whatsapp_oficial,
--    chave_pix, valor_mensalidade, proximo_vencimento, status_assinatura,
--    modulos_ativos, created_at, logo_url, favicon_url, cores, seo_*.
-- ----------------------------------------------------------------------------
DO $$
BEGIN
  IF to_regclass('public.empresas') IS NULL THEN
    RAISE EXCEPTION 'Tabela public.empresas não encontrada. Execute a base multiempresa antes desta migração.';
  END IF;

  -- Dados cadastrais e fiscais
  ALTER TABLE public.empresas
    ADD COLUMN IF NOT EXISTS nome_fantasia text,
    ADD COLUMN IF NOT EXISTS razao_social text,
    ADD COLUMN IF NOT EXISTS documento text,
    ADD COLUMN IF NOT EXISTS responsavel_nome text,
    ADD COLUMN IF NOT EXISTS email_contato text,
    ADD COLUMN IF NOT EXISTS endereco_completo text,
    ADD COLUMN IF NOT EXISTS observacoes_admin text;

  -- Plano e assinatura
  ALTER TABLE public.empresas
    ADD COLUMN IF NOT EXISTS plano_nome text NOT NULL DEFAULT 'Essencial',
    ADD COLUMN IF NOT EXISTS data_inicio date,
    ADD COLUMN IF NOT EXISTS dias_avaliacao integer NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS data_fim_avaliacao date,
    ADD COLUMN IF NOT EXISTS dia_vencimento integer;

  -- Estados independentes (operacional x financeiro)
  ALTER TABLE public.empresas
    ADD COLUMN IF NOT EXISTS status_operacional text,
    ADD COLUMN IF NOT EXISTS status_financeiro text;

  -- Exclusão lógica (soft delete) com rastreabilidade
  ALTER TABLE public.empresas
    ADD COLUMN IF NOT EXISTS excluida_em timestamptz,
    ADD COLUMN IF NOT EXISTS excluida_por uuid,
    ADD COLUMN IF NOT EXISTS motivo_exclusao text,
    ADD COLUMN IF NOT EXISTS updated_at timestamptz DEFAULT pg_catalog.now();

  -- Backfill seguro de created_at / data_inicio caso nulos
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'empresas' AND column_name = 'created_at'
  ) THEN
    UPDATE public.empresas
    SET data_inicio = COALESCE(data_inicio, (created_at AT TIME ZONE 'America/Sao_Paulo')::date)
    WHERE data_inicio IS NULL AND created_at IS NOT NULL;
  END IF;

  -- Backfill seguro dos novos estados a partir de status_assinatura existente
  UPDATE public.empresas
  SET status_operacional = CASE
    WHEN excluida_em IS NOT NULL THEN 'encerrada'
    WHEN pg_catalog.lower(COALESCE(status_assinatura, 'ativa')) = 'bloqueada' THEN 'bloqueada'
    ELSE 'ativa'
  END
  WHERE status_operacional IS NULL;

  UPDATE public.empresas
  SET status_financeiro = CASE
    WHEN excluida_em IS NOT NULL THEN 'cancelada'
    WHEN pg_catalog.lower(COALESCE(status_assinatura, 'ativa')) = 'teste' THEN 'em_avaliacao'
    WHEN pg_catalog.lower(COALESCE(status_assinatura, 'ativa')) = 'atrasada' THEN 'inadimplente'
    WHEN pg_catalog.lower(COALESCE(status_assinatura, 'ativa')) = 'bloqueada' THEN 'inadimplente'
    ELSE 'em_dia'
  END
  WHERE status_financeiro IS NULL;

  -- Aplica NOT NULL e DEFAULT após backfill garantido
  ALTER TABLE public.empresas
    ALTER COLUMN status_operacional SET DEFAULT 'ativa',
    ALTER COLUMN status_operacional SET NOT NULL,
    ALTER COLUMN status_financeiro SET DEFAULT 'em_avaliacao',
    ALTER COLUMN status_financeiro SET NOT NULL;

  -- Constraints idempotentes de domínio
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'empresas_status_operacional_check'
      AND conrelid = 'public.empresas'::regclass
  ) THEN
    ALTER TABLE public.empresas
      ADD CONSTRAINT empresas_status_operacional_check
      CHECK (status_operacional IN ('ativa', 'offline', 'bloqueada', 'suspensa', 'encerrada'));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'empresas_status_financeiro_check'
      AND conrelid = 'public.empresas'::regclass
  ) THEN
    ALTER TABLE public.empresas
      ADD CONSTRAINT empresas_status_financeiro_check
      CHECK (status_financeiro IN ('em_avaliacao', 'em_dia', 'pendente', 'inadimplente', 'cancelada'));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'empresas_dia_vencimento_check'
      AND conrelid = 'public.empresas'::regclass
  ) THEN
    ALTER TABLE public.empresas
      ADD CONSTRAINT empresas_dia_vencimento_check
      CHECK (dia_vencimento IS NULL OR (dia_vencimento BETWEEN 1 AND 31));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'empresas_dias_avaliacao_check'
      AND conrelid = 'public.empresas'::regclass
  ) THEN
    ALTER TABLE public.empresas
      ADD CONSTRAINT empresas_dias_avaliacao_check
      CHECK (dias_avaliacao >= 0 AND dias_avaliacao <= 365);
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_empresas_status_operacional
  ON public.empresas (status_operacional);
CREATE INDEX IF NOT EXISTS idx_empresas_status_financeiro
  ON public.empresas (status_financeiro);
CREATE INDEX IF NOT EXISTS idx_empresas_plano_nome
  ON public.empresas (pg_catalog.lower(plano_nome));
CREATE INDEX IF NOT EXISTS idx_empresas_excluida_em
  ON public.empresas (excluida_em);

-- ----------------------------------------------------------------------------
-- 3. SINCRONIZAÇÃO LEGADA + GUARDA DE SEGURANÇA EM public.empresas
--    Impede que admins comuns de uma empresa alterem status operacional/
--    financeiro, mensalidade, plano, módulos ou excluam a própria empresa.
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.trg_sync_empresa_status_assinatura()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  NEW.updated_at := pg_catalog.now();

  -- Sincroniza a coluna legada status_assinatura a partir dos dois estados independentes
  -- para manter compatibilidade total com RPCs e leituras existentes da vitrine.
  IF NEW.excluida_em IS NOT NULL
     OR NEW.status_operacional IN ('bloqueada', 'suspensa', 'encerrada')
  THEN
    NEW.status_assinatura := 'bloqueada';
  ELSIF NEW.status_financeiro = 'inadimplente' THEN
    NEW.status_assinatura := 'atrasada';
  ELSIF NEW.status_financeiro = 'em_avaliacao' THEN
    NEW.status_assinatura := 'teste';
  ELSE
    NEW.status_assinatura := 'ativa';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_empresas_sync_status_assinatura ON public.empresas;
CREATE TRIGGER trg_empresas_sync_status_assinatura
  BEFORE INSERT OR UPDATE ON public.empresas
  FOR EACH ROW
  EXECUTE FUNCTION public.trg_sync_empresa_status_assinatura();

CREATE OR REPLACE FUNCTION public.trg_guard_empresas_saas_fields()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  -- Permite execuções administrativas internas sem sessão de browser (service_role / SQL Editor)
  -- ou sessões explicitamente validadas como super admin.
  IF auth.uid() IS NULL OR pg_catalog.current_setting('request.jwt.claim.role', true) = 'service_role' THEN
    RETURN NEW;
  END IF;

  IF public.is_super_admin() THEN
    RETURN NEW;
  END IF;

  -- Admin comum da empresa NÃO pode modificar campos de governança SaaS
  IF NEW.id IS DISTINCT FROM OLD.id
     OR NEW.slug IS DISTINCT FROM OLD.slug
     OR NEW.status_assinatura IS DISTINCT FROM OLD.status_assinatura
     OR NEW.status_operacional IS DISTINCT FROM OLD.status_operacional
     OR NEW.status_financeiro IS DISTINCT FROM OLD.status_financeiro
     OR NEW.valor_mensalidade IS DISTINCT FROM OLD.valor_mensalidade
     OR NEW.proximo_vencimento IS DISTINCT FROM OLD.proximo_vencimento
     OR NEW.modulos_ativos IS DISTINCT FROM OLD.modulos_ativos
     OR NEW.plano_nome IS DISTINCT FROM OLD.plano_nome
     OR NEW.data_inicio IS DISTINCT FROM OLD.data_inicio
     OR NEW.dias_avaliacao IS DISTINCT FROM OLD.dias_avaliacao
     OR NEW.data_fim_avaliacao IS DISTINCT FROM OLD.data_fim_avaliacao
     OR NEW.dia_vencimento IS DISTINCT FROM OLD.dia_vencimento
     OR NEW.observacoes_admin IS DISTINCT FROM OLD.observacoes_admin
     OR NEW.excluida_em IS DISTINCT FROM OLD.excluida_em
     OR NEW.excluida_por IS DISTINCT FROM OLD.excluida_por
     OR NEW.motivo_exclusao IS DISTINCT FROM OLD.motivo_exclusao
  THEN
    RAISE EXCEPTION 'Apenas o Superadministrador da plataforma pode alterar dados de plano, cobrança, situação ou módulos da empresa.'
      USING ERRCODE = '42501';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_empresas_guard_saas_fields ON public.empresas;
CREATE TRIGGER trg_empresas_guard_saas_fields
  BEFORE UPDATE ON public.empresas
  FOR EACH ROW
  EXECUTE FUNCTION public.trg_guard_empresas_saas_fields();

CREATE OR REPLACE FUNCTION public.trg_guard_empresas_delete()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF auth.uid() IS NULL OR pg_catalog.current_setting('request.jwt.claim.role', true) = 'service_role' THEN
    RETURN OLD;
  END IF;

  IF NOT public.is_super_admin() THEN
    RAISE EXCEPTION 'Apenas o Superadministrador pode excluir empresas. Utilize exclusão lógica.'
      USING ERRCODE = '42501';
  END IF;

  RETURN OLD;
END;
$$;

DROP TRIGGER IF EXISTS trg_empresas_guard_delete ON public.empresas;
CREATE TRIGGER trg_empresas_guard_delete
  BEFORE DELETE ON public.empresas
  FOR EACH ROW
  EXECUTE FUNCTION public.trg_guard_empresas_delete();

-- Reforça política RESTRICTIVE de DELETE em public.empresas
DO $$
BEGIN
  IF to_regclass('public.empresas') IS NOT NULL THEN
    DROP POLICY IF EXISTS "restrictive_empresas_delete_super" ON public.empresas;
    CREATE POLICY "restrictive_empresas_delete_super"
      ON public.empresas
      AS RESTRICTIVE
      FOR DELETE
      TO authenticated
      USING (public.is_super_admin());
  END IF;
END $$;

-- ----------------------------------------------------------------------------
-- 4. EVOLUÇÃO DE public.saas_faturas (ANTI-DUPLICIDADE + GATEWAY FUTURO)
-- ----------------------------------------------------------------------------
DO $$
BEGIN
  IF to_regclass('public.saas_faturas') IS NOT NULL THEN
    ALTER TABLE public.saas_faturas
      ADD COLUMN IF NOT EXISTS valor_contratado numeric(12,2),
      ADD COLUMN IF NOT EXISTS desconto numeric(12,2) NOT NULL DEFAULT 0,
      ADD COLUMN IF NOT EXISTS ajuste numeric(12,2) NOT NULL DEFAULT 0,
      ADD COLUMN IF NOT EXISTS valor_recebido numeric(12,2),
      ADD COLUMN IF NOT EXISTS identificador_transacao text,
      ADD COLUMN IF NOT EXISTS gateway_provedor text,
      ADD COLUMN IF NOT EXISTS gateway_cobranca_id text,
      ADD COLUMN IF NOT EXISTS gateway_status text,
      ADD COLUMN IF NOT EXISTS atualizado_em timestamptz DEFAULT pg_catalog.now();

    UPDATE public.saas_faturas
    SET valor_contratado = COALESCE(valor_contratado, valor)
    WHERE valor_contratado IS NULL;

    UPDATE public.saas_faturas
    SET valor_recebido = COALESCE(valor_recebido, valor)
    WHERE pg_catalog.lower(COALESCE(status, '')) = 'pago'
      AND valor_recebido IS NULL;

    -- Índice único parcial: impede duplicar cobrança ativa para mesma empresa e competência
    -- (cria apenas se não houver duplicatas preexistentes)
    IF NOT EXISTS (
      SELECT 1 FROM pg_indexes
      WHERE schemaname = 'public'
        AND tablename = 'saas_faturas'
        AND indexname = 'idx_saas_faturas_empresa_competencia_unica'
    ) AND NOT EXISTS (
      SELECT empresa_id, pg_catalog.lower(pg_catalog.btrim(competencia))
      FROM public.saas_faturas
      WHERE pg_catalog.lower(COALESCE(status, '')) <> 'cancelado'
        AND competencia IS NOT NULL
      GROUP BY empresa_id, pg_catalog.lower(pg_catalog.btrim(competencia))
      HAVING count(*) > 1
    ) THEN
      CREATE UNIQUE INDEX idx_saas_faturas_empresa_competencia_unica
        ON public.saas_faturas (empresa_id, pg_catalog.lower(pg_catalog.btrim(competencia)))
        WHERE pg_catalog.lower(COALESCE(status, '')) <> 'cancelado';
    END IF;

    -- Endurece RLS de public.saas_faturas (exclusivo Super Admin)
    ALTER TABLE public.saas_faturas ENABLE ROW LEVEL SECURITY;
    REVOKE ALL ON public.saas_faturas FROM anon;
    DROP POLICY IF EXISTS "restrictive_saas_faturas_super" ON public.saas_faturas;
    CREATE POLICY "restrictive_saas_faturas_super"
      ON public.saas_faturas
      AS RESTRICTIVE
      FOR ALL
      TO authenticated
      USING (public.is_super_admin())
      WITH CHECK (public.is_super_admin());
  END IF;
END $$;

-- ----------------------------------------------------------------------------
-- 5. TABELA IMUTÁVEL DE AUDITORIA SAAS (public.saas_empresas_auditoria)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.saas_empresas_auditoria (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id uuid REFERENCES public.empresas(id) ON DELETE SET NULL,
  empresa_nome text,
  admin_auth_uid uuid,
  admin_equipe_id uuid,
  admin_nome text,
  admin_email text,
  acao text NOT NULL,
  estado_anterior jsonb,
  estado_posterior jsonb,
  justificativa text,
  detalhes jsonb NOT NULL DEFAULT '{}'::jsonb,
  criado_em timestamptz NOT NULL DEFAULT pg_catalog.now()
);

CREATE INDEX IF NOT EXISTS idx_saas_auditoria_empresa_data
  ON public.saas_empresas_auditoria (empresa_id, criado_em DESC);
CREATE INDEX IF NOT EXISTS idx_saas_auditoria_criado_em
  ON public.saas_empresas_auditoria (criado_em DESC);

-- Imutabilidade absoluta: ninguém pode alterar ou apagar registros de auditoria
CREATE OR REPLACE FUNCTION public.trg_block_saas_auditoria_mutation()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  RAISE EXCEPTION 'O histórico de auditoria SaaS é imutável e não pode ser alterado ou excluído.'
    USING ERRCODE = '42501';
END;
$$;

DROP TRIGGER IF EXISTS trg_saas_auditoria_no_update ON public.saas_empresas_auditoria;
CREATE TRIGGER trg_saas_auditoria_no_update
  BEFORE UPDATE OR DELETE ON public.saas_empresas_auditoria
  FOR EACH ROW
  EXECUTE FUNCTION public.trg_block_saas_auditoria_mutation();

ALTER TABLE public.saas_empresas_auditoria ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.saas_empresas_auditoria FROM PUBLIC, anon;
REVOKE UPDATE, DELETE, TRUNCATE ON public.saas_empresas_auditoria FROM authenticated;
GRANT SELECT ON public.saas_empresas_auditoria TO authenticated;

DROP POLICY IF EXISTS "saas_auditoria_select_super" ON public.saas_empresas_auditoria;
CREATE POLICY "saas_auditoria_select_super"
  ON public.saas_empresas_auditoria
  FOR SELECT
  TO authenticated
  USING (public.is_super_admin());

-- Helper interno para registrar auditoria a partir do usuário autenticado (nunca confia no cliente)
CREATE OR REPLACE FUNCTION public._log_saas_auditoria(
  p_empresa_id uuid,
  p_empresa_nome text,
  p_acao text,
  p_estado_anterior jsonb,
  p_estado_posterior jsonb,
  p_justificativa text DEFAULT NULL,
  p_detalhes jsonb DEFAULT '{}'::jsonb
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_admin_id uuid;
  v_admin_nome text;
  v_admin_email text;
BEGIN
  IF v_uid IS NOT NULL THEN
    SELECT u.id, u.nome, u.email
    INTO v_admin_id, v_admin_nome, v_admin_email
    FROM public.usuarios_equipe AS u
    WHERE u.auth_user_id = v_uid
      AND u.ativo IS TRUE
    LIMIT 1;
  END IF;

  INSERT INTO public.saas_empresas_auditoria (
    empresa_id, empresa_nome, admin_auth_uid, admin_equipe_id,
    admin_nome, admin_email, acao, estado_anterior, estado_posterior,
    justificativa, detalhes
  )
  VALUES (
    p_empresa_id,
    p_empresa_nome,
    v_uid,
    v_admin_id,
    COALESCE(v_admin_nome, 'Sistema'),
    v_admin_email,
    p_acao,
    p_estado_anterior,
    p_estado_posterior,
    NULLIF(pg_catalog.btrim(COALESCE(p_justificativa, '')), ''),
    COALESCE(p_detalhes, '{}'::jsonb)
  );
END;
$$;

REVOKE ALL ON FUNCTION public._log_saas_auditoria(uuid, text, text, jsonb, jsonb, text, jsonb) FROM PUBLIC, anon, authenticated;

-- ----------------------------------------------------------------------------
-- 6. RPCS SEGURAS PARA O MÓDULO EMPRESAS / SAAS (EXCLUSIVAS SUPER ADMIN)
-- ----------------------------------------------------------------------------

-- 6.1 Resumo consolidado com contadores financeiros e de equipe por empresa
CREATE OR REPLACE FUNCTION public.rpc_saas_resumo_empresas()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_rows jsonb := '[]'::jsonb;
BEGIN
  IF NOT public.is_super_admin() THEN
    RAISE EXCEPTION 'Acesso exclusivo ao Superadministrador da plataforma.' USING ERRCODE = '42501';
  END IF;

  SELECT COALESCE(
    pg_catalog.jsonb_agg(
      pg_catalog.to_jsonb(e) || pg_catalog.jsonb_build_object(
        'total_usuarios', COALESCE(eq.total_usuarios, 0),
        'total_faturas_abertas', COALESCE(fat.faturas_abertas, 0),
        'total_faturas_atrasadas', COALESCE(fat.faturas_atrasadas, 0),
        'total_recebido', COALESCE(fat.total_recebido, 0),
        'total_em_aberto', COALESCE(fat.total_em_aberto, 0)
      )
      ORDER BY (e.excluida_em IS NOT NULL), pg_catalog.lower(e.nome)
    ),
    '[]'::jsonb
  )
  INTO v_rows
  FROM public.empresas AS e
  LEFT JOIN (
    SELECT empresa_id, count(*)::integer AS total_usuarios
    FROM public.usuarios_equipe
    GROUP BY empresa_id
  ) AS eq ON eq.empresa_id = e.id
  LEFT JOIN (
    SELECT
      empresa_id,
      count(*) FILTER (WHERE pg_catalog.lower(COALESCE(status, '')) IN ('pendente', 'atrasado'))::integer AS faturas_abertas,
      count(*) FILTER (
        WHERE pg_catalog.lower(COALESCE(status, '')) = 'atrasado'
           OR (
             pg_catalog.lower(COALESCE(status, '')) = 'pendente'
             AND data_vencimento < (pg_catalog.now() AT TIME ZONE 'America/Sao_Paulo')::date
           )
      )::integer AS faturas_atrasadas,
      COALESCE(sum(COALESCE(valor_recebido, valor)) FILTER (WHERE pg_catalog.lower(COALESCE(status, '')) = 'pago'), 0) AS total_recebido,
      COALESCE(sum(valor) FILTER (WHERE pg_catalog.lower(COALESCE(status, '')) IN ('pendente', 'atrasado')), 0) AS total_em_aberto
    FROM public.saas_faturas
    GROUP BY empresa_id
  ) AS fat ON fat.empresa_id = e.id;

  RETURN v_rows;
END;
$$;

REVOKE ALL ON FUNCTION public.rpc_saas_resumo_empresas() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_saas_resumo_empresas() TO authenticated;

-- 6.2 Edição segura de dados cadastrais, plano, assinatura e módulos
CREATE OR REPLACE FUNCTION public.rpc_saas_atualizar_empresa(
  p_empresa_id uuid,
  p_dados jsonb,
  p_justificativa text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_before public.empresas%ROWTYPE;
  v_after public.empresas%ROWTYPE;
  v_before_snap jsonb;
  v_after_snap jsonb;
  v_mensalidade numeric;
  v_dia_venc integer;
  v_dias_aval integer;
  v_domain text;
BEGIN
  IF NOT public.is_super_admin() THEN
    RAISE EXCEPTION 'Acesso exclusivo ao Superadministrador da plataforma.' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_before FROM public.empresas WHERE id = p_empresa_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Empresa não encontrada.' USING ERRCODE = 'P0002';
  END IF;

  IF p_dados ? 'valor_mensalidade' AND NULLIF(p_dados->>'valor_mensalidade', '') IS NOT NULL THEN
    v_mensalidade := GREATEST(0, (p_dados->>'valor_mensalidade')::numeric);
  ELSE
    v_mensalidade := v_before.valor_mensalidade;
  END IF;

  IF p_dados ? 'dia_vencimento' THEN
    IF NULLIF(pg_catalog.btrim(COALESCE(p_dados->>'dia_vencimento', '')), '') IS NULL THEN
      v_dia_venc := NULL;
    ELSE
      v_dia_venc := (p_dados->>'dia_vencimento')::integer;
      IF v_dia_venc < 1 OR v_dia_venc > 31 THEN
        RAISE EXCEPTION 'Dia de vencimento deve estar entre 1 e 31.' USING ERRCODE = '22023';
      END IF;
    END IF;
  ELSE
    v_dia_venc := v_before.dia_vencimento;
  END IF;

  IF p_dados ? 'dias_avaliacao' AND NULLIF(p_dados->>'dias_avaliacao', '') IS NOT NULL THEN
    v_dias_aval := LEAST(365, GREATEST(0, (p_dados->>'dias_avaliacao')::integer));
  ELSE
    v_dias_aval := COALESCE(v_before.dias_avaliacao, 0);
  END IF;

  IF p_dados ? 'dominio_customizado' THEN
    v_domain := NULLIF(
      pg_catalog.regexp_replace(
        pg_catalog.regexp_replace(
          pg_catalog.lower(pg_catalog.btrim(COALESCE(p_dados->>'dominio_customizado', ''))),
          '^https?://', ''
        ),
        '/.*$', ''
      ),
      ''
    );
  ELSE
    v_domain := v_before.dominio_customizado;
  END IF;

  UPDATE public.empresas
  SET
    nome = COALESCE(NULLIF(pg_catalog.btrim(p_dados->>'nome'), ''), nome),
    nome_fantasia = CASE WHEN p_dados ? 'nome_fantasia' THEN NULLIF(pg_catalog.btrim(p_dados->>'nome_fantasia'), '') ELSE nome_fantasia END,
    razao_social = CASE WHEN p_dados ? 'razao_social' THEN NULLIF(pg_catalog.btrim(p_dados->>'razao_social'), '') ELSE razao_social END,
    documento = CASE WHEN p_dados ? 'documento' THEN NULLIF(pg_catalog.regexp_replace(COALESCE(p_dados->>'documento', ''), '\D', '', 'g'), '') ELSE documento END,
    responsavel_nome = CASE WHEN p_dados ? 'responsavel_nome' THEN NULLIF(pg_catalog.btrim(p_dados->>'responsavel_nome'), '') ELSE responsavel_nome END,
    email_contato = CASE WHEN p_dados ? 'email_contato' THEN NULLIF(pg_catalog.lower(pg_catalog.btrim(p_dados->>'email_contato')), '') ELSE email_contato END,
    whatsapp_oficial = CASE WHEN p_dados ? 'whatsapp_oficial' THEN NULLIF(pg_catalog.btrim(p_dados->>'whatsapp_oficial'), '') ELSE whatsapp_oficial END,
    endereco_completo = CASE WHEN p_dados ? 'endereco_completo' THEN NULLIF(pg_catalog.btrim(p_dados->>'endereco_completo'), '') ELSE endereco_completo END,
    chave_pix = CASE WHEN p_dados ? 'chave_pix' THEN NULLIF(pg_catalog.btrim(p_dados->>'chave_pix'), '') ELSE chave_pix END,
    dominio_customizado = v_domain,
    plano_nome = CASE WHEN p_dados ? 'plano_nome' THEN COALESCE(NULLIF(pg_catalog.btrim(p_dados->>'plano_nome'), ''), 'Essencial') ELSE plano_nome END,
    data_inicio = CASE WHEN p_dados ? 'data_inicio' THEN NULLIF(p_dados->>'data_inicio', '')::date ELSE data_inicio END,
    dias_avaliacao = v_dias_aval,
    data_fim_avaliacao = CASE WHEN p_dados ? 'data_fim_avaliacao' THEN NULLIF(p_dados->>'data_fim_avaliacao', '')::date ELSE data_fim_avaliacao END,
    valor_mensalidade = v_mensalidade,
    dia_vencimento = v_dia_venc,
    proximo_vencimento = CASE WHEN p_dados ? 'proximo_vencimento' THEN NULLIF(p_dados->>'proximo_vencimento', '')::date ELSE proximo_vencimento END,
    modulos_ativos = CASE WHEN p_dados ? 'modulos_ativos' AND pg_catalog.jsonb_typeof(p_dados->'modulos_ativos') = 'object' THEN p_dados->'modulos_ativos' ELSE modulos_ativos END,
    observacoes_admin = CASE WHEN p_dados ? 'observacoes_admin' THEN NULLIF(pg_catalog.btrim(p_dados->>'observacoes_admin'), '') ELSE observacoes_admin END
  WHERE id = p_empresa_id
  RETURNING * INTO v_after;

  v_before_snap := pg_catalog.jsonb_build_object(
    'nome', v_before.nome,
    'nome_fantasia', v_before.nome_fantasia,
    'razao_social', v_before.razao_social,
    'documento', v_before.documento,
    'plano_nome', v_before.plano_nome,
    'valor_mensalidade', v_before.valor_mensalidade,
    'dia_vencimento', v_before.dia_vencimento,
    'proximo_vencimento', v_before.proximo_vencimento,
    'dominio_customizado', v_before.dominio_customizado,
    'status_operacional', v_before.status_operacional,
    'status_financeiro', v_before.status_financeiro
  );
  v_after_snap := pg_catalog.jsonb_build_object(
    'nome', v_after.nome,
    'nome_fantasia', v_after.nome_fantasia,
    'razao_social', v_after.razao_social,
    'documento', v_after.documento,
    'plano_nome', v_after.plano_nome,
    'valor_mensalidade', v_after.valor_mensalidade,
    'dia_vencimento', v_after.dia_vencimento,
    'proximo_vencimento', v_after.proximo_vencimento,
    'dominio_customizado', v_after.dominio_customizado,
    'status_operacional', v_after.status_operacional,
    'status_financeiro', v_after.status_financeiro
  );

  PERFORM public._log_saas_auditoria(
    p_empresa_id,
    v_after.nome,
    'edicao_empresa',
    v_before_snap,
    v_after_snap,
    p_justificativa,
    pg_catalog.jsonb_build_object('campos_recebidos', (SELECT COALESCE(pg_catalog.jsonb_agg(k), '[]'::jsonb) FROM pg_catalog.jsonb_object_keys(p_dados) AS k))
  );

  RETURN pg_catalog.to_jsonb(v_after);
END;
$$;

REVOKE ALL ON FUNCTION public.rpc_saas_atualizar_empresa(uuid, jsonb, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_saas_atualizar_empresa(uuid, jsonb, text) TO authenticated;

-- 6.3 Alteração independente de situação operacional e financeira
CREATE OR REPLACE FUNCTION public.rpc_saas_alterar_situacao_empresa(
  p_empresa_id uuid,
  p_status_operacional text DEFAULT NULL,
  p_status_financeiro text DEFAULT NULL,
  p_justificativa text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_before public.empresas%ROWTYPE;
  v_after public.empresas%ROWTYPE;
  v_new_op text;
  v_new_fin text;
  v_just text := pg_catalog.btrim(COALESCE(p_justificativa, ''));
  v_acao text;
BEGIN
  IF NOT public.is_super_admin() THEN
    RAISE EXCEPTION 'Acesso exclusivo ao Superadministrador da plataforma.' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_before FROM public.empresas WHERE id = p_empresa_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Empresa não encontrada.' USING ERRCODE = 'P0002';
  END IF;

  v_new_op := COALESCE(NULLIF(pg_catalog.lower(pg_catalog.btrim(p_status_operacional)), ''), v_before.status_operacional);
  v_new_fin := COALESCE(NULLIF(pg_catalog.lower(pg_catalog.btrim(p_status_financeiro)), ''), v_before.status_financeiro);

  IF v_new_op NOT IN ('ativa', 'offline', 'bloqueada', 'suspensa', 'encerrada') THEN
    RAISE EXCEPTION 'Situação operacional inválida: %', v_new_op USING ERRCODE = '22023';
  END IF;
  IF v_new_fin NOT IN ('em_avaliacao', 'em_dia', 'pendente', 'inadimplente', 'cancelada') THEN
    RAISE EXCEPTION 'Situação financeira inválida: %', v_new_fin USING ERRCODE = '22023';
  END IF;

  IF (
    (v_new_op IS DISTINCT FROM v_before.status_operacional AND v_new_op IN ('bloqueada', 'suspensa', 'encerrada'))
    OR (v_new_fin IS DISTINCT FROM v_before.status_financeiro AND v_new_fin = 'cancelada')
  ) AND pg_catalog.length(v_just) < 5 THEN
    RAISE EXCEPTION 'Informe uma justificativa (mínimo 5 caracteres) para esta operação crítica.' USING ERRCODE = '22023';
  END IF;

  UPDATE public.empresas
  SET
    status_operacional = v_new_op,
    status_financeiro = v_new_fin
  WHERE id = p_empresa_id
  RETURNING * INTO v_after;

  v_acao := CASE
    WHEN v_new_op IS DISTINCT FROM v_before.status_operacional AND v_new_fin IS DISTINCT FROM v_before.status_financeiro THEN 'alteracao_situacao_completa'
    WHEN v_new_op = 'bloqueada' AND v_before.status_operacional <> 'bloqueada' THEN 'empresa_bloqueada'
    WHEN v_before.status_operacional = 'bloqueada' AND v_new_op = 'ativa' THEN 'empresa_desbloqueada'
    WHEN v_new_op = 'suspensa' AND v_before.status_operacional <> 'suspensa' THEN 'empresa_suspensa'
    WHEN v_new_op = 'offline' AND v_before.status_operacional <> 'offline' THEN 'empresa_offline'
    WHEN v_new_op = 'ativa' AND v_before.status_operacional IN ('offline', 'suspensa', 'encerrada') THEN 'empresa_reativada'
    WHEN v_new_fin = 'cancelada' AND v_before.status_financeiro <> 'cancelada' THEN 'assinatura_cancelada'
    ELSE 'alteracao_situacao'
  END;

  PERFORM public._log_saas_auditoria(
    p_empresa_id,
    v_after.nome,
    v_acao,
    pg_catalog.jsonb_build_object(
      'status_operacional', v_before.status_operacional,
      'status_financeiro', v_before.status_financeiro,
      'status_assinatura', v_before.status_assinatura
    ),
    pg_catalog.jsonb_build_object(
      'status_operacional', v_after.status_operacional,
      'status_financeiro', v_after.status_financeiro,
      'status_assinatura', v_after.status_assinatura
    ),
    v_just,
    '{}'::jsonb
  );

  RETURN pg_catalog.to_jsonb(v_after);
END;
$$;

REVOKE ALL ON FUNCTION public.rpc_saas_alterar_situacao_empresa(uuid, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_saas_alterar_situacao_empresa(uuid, text, text, text) TO authenticated;

-- 6.4 Exclusão lógica (soft delete) preservando todos os dados e histórico
CREATE OR REPLACE FUNCTION public.rpc_saas_excluir_empresa_logica(
  p_empresa_id uuid,
  p_justificativa text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_before public.empresas%ROWTYPE;
  v_after public.empresas%ROWTYPE;
  v_just text := pg_catalog.btrim(COALESCE(p_justificativa, ''));
BEGIN
  IF NOT public.is_super_admin() THEN
    RAISE EXCEPTION 'Acesso exclusivo ao Superadministrador da plataforma.' USING ERRCODE = '42501';
  END IF;

  IF pg_catalog.length(v_just) < 10 THEN
    RAISE EXCEPTION 'Informe uma justificativa detalhada (mínimo 10 caracteres) para excluir logicamente a empresa.' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_before FROM public.empresas WHERE id = p_empresa_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Empresa não encontrada.' USING ERRCODE = 'P0002';
  END IF;

  IF v_before.excluida_em IS NOT NULL THEN
    RAISE EXCEPTION 'Esta empresa já está marcada como excluída.' USING ERRCODE = '22023';
  END IF;

  UPDATE public.empresas
  SET
    excluida_em = pg_catalog.now(),
    excluida_por = auth.uid(),
    motivo_exclusao = v_just,
    status_operacional = 'encerrada',
    status_financeiro = 'cancelada'
  WHERE id = p_empresa_id
  RETURNING * INTO v_after;

  PERFORM public._log_saas_auditoria(
    p_empresa_id,
    v_after.nome,
    'exclusao_logica',
    pg_catalog.jsonb_build_object(
      'status_operacional', v_before.status_operacional,
      'status_financeiro', v_before.status_financeiro,
      'excluida_em', v_before.excluida_em
    ),
    pg_catalog.jsonb_build_object(
      'status_operacional', v_after.status_operacional,
      'status_financeiro', v_after.status_financeiro,
      'excluida_em', v_after.excluida_em
    ),
    v_just,
    pg_catalog.jsonb_build_object('tipo_exclusao', 'logica_recuperavel')
  );

  RETURN pg_catalog.to_jsonb(v_after);
END;
$$;

REVOKE ALL ON FUNCTION public.rpc_saas_excluir_empresa_logica(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_saas_excluir_empresa_logica(uuid, text) TO authenticated;

-- 6.5 Restauração segura de empresa excluída logicamente
CREATE OR REPLACE FUNCTION public.rpc_saas_restaurar_empresa(
  p_empresa_id uuid,
  p_justificativa text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_before public.empresas%ROWTYPE;
  v_after public.empresas%ROWTYPE;
BEGIN
  IF NOT public.is_super_admin() THEN
    RAISE EXCEPTION 'Acesso exclusivo ao Superadministrador da plataforma.' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_before FROM public.empresas WHERE id = p_empresa_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Empresa não encontrada.' USING ERRCODE = 'P0002';
  END IF;

  UPDATE public.empresas
  SET
    excluida_em = NULL,
    excluida_por = NULL,
    motivo_exclusao = NULL,
    status_operacional = 'offline',
    status_financeiro = CASE WHEN v_before.status_financeiro = 'cancelada' THEN 'pendente' ELSE v_before.status_financeiro END
  WHERE id = p_empresa_id
  RETURNING * INTO v_after;

  PERFORM public._log_saas_auditoria(
    p_empresa_id,
    v_after.nome,
    'empresa_restaurada',
    pg_catalog.jsonb_build_object(
      'status_operacional', v_before.status_operacional,
      'status_financeiro', v_before.status_financeiro,
      'excluida_em', v_before.excluida_em
    ),
    pg_catalog.jsonb_build_object(
      'status_operacional', v_after.status_operacional,
      'status_financeiro', v_after.status_financeiro,
      'excluida_em', v_after.excluida_em
    ),
    COALESCE(NULLIF(pg_catalog.btrim(p_justificativa), ''), 'Restauração de empresa excluída logicamente'),
    '{}'::jsonb
  );

  RETURN pg_catalog.to_jsonb(v_after);
END;
$$;

REVOKE ALL ON FUNCTION public.rpc_saas_restaurar_empresa(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_saas_restaurar_empresa(uuid, text) TO authenticated;

-- 6.6 Validação de dependências antes de eventual exclusão definitiva externa
CREATE OR REPLACE FUNCTION public.rpc_saas_verificar_dependencias_empresa(p_empresa_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_usuarios integer := 0;
  v_clientes integer := 0;
  v_produtos integer := 0;
  v_pedidos integer := 0;
  v_faturas integer := 0;
  v_mov_fin integer := 0;
  v_auditoria integer := 0;
BEGIN
  IF NOT public.is_super_admin() THEN
    RAISE EXCEPTION 'Acesso exclusivo ao Superadministrador da plataforma.' USING ERRCODE = '42501';
  END IF;

  IF to_regclass('public.usuarios_equipe') IS NOT NULL THEN
    SELECT count(*)::integer INTO v_usuarios FROM public.usuarios_equipe WHERE empresa_id = p_empresa_id;
  END IF;
  IF to_regclass('public.clientes') IS NOT NULL THEN
    SELECT count(*)::integer INTO v_clientes FROM public.clientes WHERE empresa_id = p_empresa_id;
  END IF;
  IF to_regclass('public.produtos') IS NOT NULL THEN
    SELECT count(*)::integer INTO v_produtos FROM public.produtos WHERE empresa_id = p_empresa_id;
  END IF;
  IF to_regclass('public.pedidos') IS NOT NULL THEN
    SELECT count(*)::integer INTO v_pedidos FROM public.pedidos WHERE empresa_id = p_empresa_id;
  END IF;
  IF to_regclass('public.saas_faturas') IS NOT NULL THEN
    SELECT count(*)::integer INTO v_faturas FROM public.saas_faturas WHERE empresa_id = p_empresa_id;
  END IF;
  IF to_regclass('public.movimentacoes_financeiras') IS NOT NULL THEN
    SELECT count(*)::integer INTO v_mov_fin FROM public.movimentacoes_financeiras WHERE empresa_id = p_empresa_id;
  END IF;
  IF to_regclass('public.saas_empresas_auditoria') IS NOT NULL THEN
    SELECT count(*)::integer INTO v_auditoria FROM public.saas_empresas_auditoria WHERE empresa_id = p_empresa_id;
  END IF;

  RETURN pg_catalog.jsonb_build_object(
    'usuarios_equipe', v_usuarios,
    'clientes', v_clientes,
    'produtos', v_produtos,
    'pedidos', v_pedidos,
    'saas_faturas', v_faturas,
    'movimentacoes_financeiras', v_mov_fin,
    'saas_empresas_auditoria', v_auditoria,
    'possui_vinculos_criticos', (v_pedidos > 0 OR v_faturas > 0 OR v_mov_fin > 0)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.rpc_saas_verificar_dependencias_empresa(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_saas_verificar_dependencias_empresa(uuid) TO authenticated;

-- 6.7 Criar cobrança SaaS (anti-duplicidade para empresa + competência)
CREATE OR REPLACE FUNCTION public.rpc_saas_criar_fatura(
  p_empresa_id uuid,
  p_competencia text,
  p_valor numeric,
  p_data_vencimento date,
  p_desconto numeric DEFAULT 0,
  p_ajuste numeric DEFAULT 0,
  p_observacao text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_emp public.empresas%ROWTYPE;
  v_comp text := pg_catalog.btrim(COALESCE(p_competencia, ''));
  v_valor_contratado numeric := GREATEST(0, COALESCE(p_valor, 0));
  v_desc numeric := GREATEST(0, COALESCE(p_desconto, 0));
  v_aj numeric := COALESCE(p_ajuste, 0);
  v_valor_final numeric := GREATEST(0, v_valor_contratado - v_desc + v_aj);
  v_status text;
  v_row public.saas_faturas%ROWTYPE;
BEGIN
  IF NOT public.is_super_admin() THEN
    RAISE EXCEPTION 'Acesso exclusivo ao Superadministrador da plataforma.' USING ERRCODE = '42501';
  END IF;

  IF v_comp = '' THEN
    RAISE EXCEPTION 'Competência mensal obrigatória (ex: 2026-12).' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_emp FROM public.empresas WHERE id = p_empresa_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Empresa não encontrada.' USING ERRCODE = 'P0002';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.saas_faturas
    WHERE empresa_id = p_empresa_id
      AND pg_catalog.lower(pg_catalog.btrim(competencia)) = pg_catalog.lower(v_comp)
      AND pg_catalog.lower(COALESCE(status, '')) <> 'cancelado'
  ) THEN
    RAISE EXCEPTION 'Já existe uma cobrança ativa para esta empresa na competência %.', v_comp
      USING ERRCODE = '23505';
  END IF;

  v_status := CASE
    WHEN p_data_vencimento < (pg_catalog.now() AT TIME ZONE 'America/Sao_Paulo')::date THEN 'atrasado'
    ELSE 'pendente'
  END;

  INSERT INTO public.saas_faturas (
    empresa_id, competencia, valor_contratado, desconto, ajuste, valor,
    data_vencimento, status, observacao
  )
  VALUES (
    p_empresa_id, v_comp, v_valor_contratado, v_desc, v_aj, v_valor_final,
    p_data_vencimento, v_status, NULLIF(pg_catalog.btrim(COALESCE(p_observacao, '')), '')
  )
  RETURNING * INTO v_row;

  PERFORM public._log_saas_auditoria(
    p_empresa_id,
    v_emp.nome,
    'fatura_criada',
    NULL,
    pg_catalog.jsonb_build_object(
      'fatura_id', v_row.id,
      'competencia', v_row.competencia,
      'valor', v_row.valor,
      'vencimento', v_row.data_vencimento,
      'status', v_row.status
    ),
    NULLIF(pg_catalog.btrim(COALESCE(p_observacao, '')), ''),
    '{}'::jsonb
  );

  RETURN pg_catalog.to_jsonb(v_row);
END;
$$;

REVOKE ALL ON FUNCTION public.rpc_saas_criar_fatura(uuid, text, numeric, date, numeric, numeric, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_saas_criar_fatura(uuid, text, numeric, date, numeric, numeric, text) TO authenticated;

-- 6.8 Registrar pagamento manual de fatura SaaS (sem simulação automática)
CREATE OR REPLACE FUNCTION public.rpc_saas_registrar_pagamento_fatura(
  p_fatura_id uuid,
  p_valor_recebido numeric,
  p_data_pagamento date,
  p_forma_pagamento text,
  p_identificador_transacao text DEFAULT NULL,
  p_desconto numeric DEFAULT NULL,
  p_ajuste numeric DEFAULT NULL,
  p_observacao text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_before public.saas_faturas%ROWTYPE;
  v_after public.saas_faturas%ROWTYPE;
  v_emp public.empresas%ROWTYPE;
  v_desc numeric;
  v_aj numeric;
  v_has_overdue boolean := false;
BEGIN
  IF NOT public.is_super_admin() THEN
    RAISE EXCEPTION 'Acesso exclusivo ao Superadministrador da plataforma.' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_before FROM public.saas_faturas WHERE id = p_fatura_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Fatura não encontrada.' USING ERRCODE = 'P0002';
  END IF;

  IF pg_catalog.lower(COALESCE(v_before.status, '')) = 'pago' THEN
    RAISE EXCEPTION 'Esta fatura já consta como paga.' USING ERRCODE = '22023';
  END IF;
  IF pg_catalog.lower(COALESCE(v_before.status, '')) = 'cancelado' THEN
    RAISE EXCEPTION 'Não é possível baixar uma fatura cancelada.' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_emp FROM public.empresas WHERE id = v_before.empresa_id;

  v_desc := GREATEST(0, COALESCE(p_desconto, v_before.desconto, 0));
  v_aj := COALESCE(p_ajuste, v_before.ajuste, 0);

  UPDATE public.saas_faturas
  SET
    status = 'pago',
    valor_recebido = GREATEST(0, COALESCE(p_valor_recebido, valor)),
    data_pagamento = p_data_pagamento,
    forma_pagamento = NULLIF(pg_catalog.lower(pg_catalog.btrim(COALESCE(p_forma_pagamento, ''))), ''),
    identificador_transacao = NULLIF(pg_catalog.btrim(COALESCE(p_identificador_transacao, '')), ''),
    desconto = v_desc,
    ajuste = v_aj,
    observacao = COALESCE(NULLIF(pg_catalog.btrim(COALESCE(p_observacao, '')), ''), observacao),
    atualizado_em = pg_catalog.now()
  WHERE id = p_fatura_id
  RETURNING * INTO v_after;

  -- Atualiza situação financeira da empresa somente se não houver outras faturas em atraso
  SELECT EXISTS (
    SELECT 1 FROM public.saas_faturas
    WHERE empresa_id = v_before.empresa_id
      AND id <> p_fatura_id
      AND (
        pg_catalog.lower(COALESCE(status, '')) = 'atrasado'
        OR (
          pg_catalog.lower(COALESCE(status, '')) = 'pendente'
          AND data_vencimento < (pg_catalog.now() AT TIME ZONE 'America/Sao_Paulo')::date
        )
      )
  ) INTO v_has_overdue;

  IF NOT v_has_overdue AND v_emp.status_financeiro IN ('inadimplente', 'pendente', 'em_avaliacao') THEN
    UPDATE public.empresas
    SET status_financeiro = 'em_dia'
    WHERE id = v_before.empresa_id;
  END IF;

  PERFORM public._log_saas_auditoria(
    v_before.empresa_id,
    v_emp.nome,
    'pagamento_registrado',
    pg_catalog.jsonb_build_object('status', v_before.status, 'valor', v_before.valor),
    pg_catalog.jsonb_build_object(
      'fatura_id', v_after.id,
      'competencia', v_after.competencia,
      'status', v_after.status,
      'valor_recebido', v_after.valor_recebido,
      'forma_pagamento', v_after.forma_pagamento,
      'data_pagamento', v_after.data_pagamento,
      'identificador_transacao', v_after.identificador_transacao
    ),
    NULLIF(pg_catalog.btrim(COALESCE(p_observacao, '')), ''),
    '{}'::jsonb
  );

  RETURN pg_catalog.to_jsonb(v_after);
END;
$$;

REVOKE ALL ON FUNCTION public.rpc_saas_registrar_pagamento_fatura(uuid, numeric, date, text, text, numeric, numeric, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_saas_registrar_pagamento_fatura(uuid, numeric, date, text, text, numeric, numeric, text) TO authenticated;

-- 6.9 Cancelar fatura SaaS com justificativa
CREATE OR REPLACE FUNCTION public.rpc_saas_cancelar_fatura(
  p_fatura_id uuid,
  p_justificativa text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_before public.saas_faturas%ROWTYPE;
  v_after public.saas_faturas%ROWTYPE;
  v_emp_nome text;
  v_just text := pg_catalog.btrim(COALESCE(p_justificativa, ''));
BEGIN
  IF NOT public.is_super_admin() THEN
    RAISE EXCEPTION 'Acesso exclusivo ao Superadministrador da plataforma.' USING ERRCODE = '42501';
  END IF;

  IF pg_catalog.length(v_just) < 5 THEN
    RAISE EXCEPTION 'Informe o motivo do cancelamento (mínimo 5 caracteres).' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_before FROM public.saas_faturas WHERE id = p_fatura_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Fatura não encontrada.' USING ERRCODE = 'P0002';
  END IF;

  IF pg_catalog.lower(COALESCE(v_before.status, '')) = 'pago' THEN
    RAISE EXCEPTION 'Não é possível cancelar uma fatura já paga.' USING ERRCODE = '22023';
  END IF;

  SELECT nome INTO v_emp_nome FROM public.empresas WHERE id = v_before.empresa_id;

  UPDATE public.saas_faturas
  SET
    status = 'cancelado',
    observacao = v_just,
    atualizado_em = pg_catalog.now()
  WHERE id = p_fatura_id
  RETURNING * INTO v_after;

  PERFORM public._log_saas_auditoria(
    v_before.empresa_id,
    v_emp_nome,
    'fatura_cancelada',
    pg_catalog.jsonb_build_object('status', v_before.status, 'competencia', v_before.competencia, 'valor', v_before.valor),
    pg_catalog.jsonb_build_object('status', v_after.status, 'competencia', v_after.competencia),
    v_just,
    '{}'::jsonb
  );

  RETURN pg_catalog.to_jsonb(v_after);
END;
$$;

REVOKE ALL ON FUNCTION public.rpc_saas_cancelar_fatura(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_saas_cancelar_fatura(uuid, text) TO authenticated;

-- 6.10 Listar auditoria SaaS (exclusivo Super Admin)
CREATE OR REPLACE FUNCTION public.rpc_saas_listar_auditoria(
  p_empresa_id uuid DEFAULT NULL,
  p_limite integer DEFAULT 100
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_lim integer := LEAST(500, GREATEST(1, COALESCE(p_limite, 100)));
  v_rows jsonb := '[]'::jsonb;
BEGIN
  IF NOT public.is_super_admin() THEN
    RAISE EXCEPTION 'Acesso exclusivo ao Superadministrador da plataforma.' USING ERRCODE = '42501';
  END IF;

  SELECT COALESCE(pg_catalog.jsonb_agg(item), '[]'::jsonb)
  INTO v_rows
  FROM (
    SELECT pg_catalog.to_jsonb(a) AS item
    FROM public.saas_empresas_auditoria AS a
    WHERE p_empresa_id IS NULL OR a.empresa_id = p_empresa_id
    ORDER BY a.criado_em DESC
    LIMIT v_lim
  ) AS sub;

  RETURN v_rows;
END;
$$;

REVOKE ALL ON FUNCTION public.rpc_saas_listar_auditoria(uuid, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_saas_listar_auditoria(uuid, integer) TO authenticated;

-- 6.11 Listar equipe vinculada a uma empresa (sem expor hashes ou senhas)
CREATE OR REPLACE FUNCTION public.rpc_saas_listar_equipe_empresa(p_empresa_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_rows jsonb := '[]'::jsonb;
BEGIN
  IF NOT public.is_super_admin() THEN
    RAISE EXCEPTION 'Acesso exclusivo ao Superadministrador da plataforma.' USING ERRCODE = '42501';
  END IF;

  SELECT COALESCE(
    pg_catalog.jsonb_agg(
      pg_catalog.jsonb_build_object(
        'id', u.id,
        'nome', u.nome,
        'email', u.email,
        'perfil', u.perfil,
        'ativo', u.ativo,
        'is_super_admin', COALESCE(u.is_super_admin, false),
        'auth_user_id', u.auth_user_id,
        'trocar_senha_primeiro_acesso', COALESCE(pg_catalog.to_jsonb(u)->>'trocar_senha_primeiro_acesso', 'false')::boolean,
        'created_at', u.created_at
      )
      ORDER BY (u.perfil = 'admin') DESC, u.ativo DESC, pg_catalog.lower(u.nome)
    ),
    '[]'::jsonb
  )
  INTO v_rows
  FROM public.usuarios_equipe AS u
  WHERE u.empresa_id = p_empresa_id;

  RETURN v_rows;
END;
$$;

REVOKE ALL ON FUNCTION public.rpc_saas_listar_equipe_empresa(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_saas_listar_equipe_empresa(uuid) TO authenticated;

COMMIT;

-- ============================================================================
-- CONSULTAS DE VALIDAÇÃO (SOMENTE LEITURA — EXECUTE APÓS O COMMIT)
-- ============================================================================
-- 1) Conferir colunas e estados independentes das empresas atuais:
-- SELECT id, nome, slug, plano_nome, status_operacional, status_financeiro,
--        status_assinatura, valor_mensalidade, dia_vencimento, proximo_vencimento,
--        excluida_em
-- FROM public.empresas
-- ORDER BY nome;
--
-- 2) Confirmar triggers de segurança e imutabilidade ativos:
-- SELECT event_object_table, trigger_name, event_manipulation
-- FROM information_schema.triggers
-- WHERE trigger_schema = 'public'
--   AND event_object_table IN ('empresas', 'saas_empresas_auditoria')
-- ORDER BY event_object_table, trigger_name;
--
-- 3) Confirmar RLS ativo na auditoria e faturas SaaS:
-- SELECT tablename, rowsecurity
-- FROM pg_tables
-- WHERE schemaname = 'public'
--   AND tablename IN ('empresas', 'saas_faturas', 'saas_empresas_auditoria');
