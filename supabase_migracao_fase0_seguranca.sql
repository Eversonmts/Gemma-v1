-- ============================================================================
-- GEMA — MIGRAÇÃO ADITIVA FASE 0: Segurança, Permissões e Hardening RLS
-- ============================================================================
-- Objetivo:
--   1. Adicionar colunas de permissão faltantes da Etapa 2 em public.usuarios_equipe
--      (sem remover nem alterar dados existentes).
--   2. Atualizar public.has_permission(perm text) mantendo todas as 15 permissões
--      originais e incluindo as permissões estendidas (SQL estático, sem EXECUTE).
--   3. Endurecer search_path e grants das funções auxiliares de autorização.
--   4. Aplicar RLS e revogar acesso anônimo (anon) nas tabelas internas sensíveis
--      (usuarios_equipe, configuracao_atendimento_ia, historico_auditoria, produtos,
--      comissoes, fechamentos, vendedor_anuncios), preservando apenas a leitura
--      pública necessária para o catálogo/taxas da loja virtual.
--   5. Garantir search_path seguro e revogar anon de excluir_ou_cancelar_pedido_seguro
--      (caso já exista no banco).
--
-- Estratégia: ADITIVA E IDEMPOTENTE. Pode ser executada com segurança no
-- Supabase SQL Editor. Execute ANTES da Fase 1.
-- Rollback correspondente: supabase_migracao_fase0_seguranca_rollback.sql
-- ============================================================================

BEGIN;

-- ----------------------------------------------------------------------------
-- 1. COLUNAS DE PERMISSÃO ADITIVAS EM public.usuarios_equipe
-- ----------------------------------------------------------------------------
DO $$
BEGIN
  IF to_regclass('public.usuarios_equipe') IS NOT NULL THEN
    ALTER TABLE public.usuarios_equipe
      ADD COLUMN IF NOT EXISTS gerenciar_equipe boolean NOT NULL DEFAULT false,
      ADD COLUMN IF NOT EXISTS apenas_proprios_pedidos boolean NOT NULL DEFAULT false,
      ADD COLUMN IF NOT EXISTS excluir_pedido boolean NOT NULL DEFAULT false,
      ADD COLUMN IF NOT EXISTS excluir_pedido_finalizado boolean NOT NULL DEFAULT false,
      ADD COLUMN IF NOT EXISTS ver_custo_produto boolean NOT NULL DEFAULT false,
      ADD COLUMN IF NOT EXISTS ver_lucro boolean NOT NULL DEFAULT false,
      ADD COLUMN IF NOT EXISTS gerenciar_produtos boolean NOT NULL DEFAULT false,
      ADD COLUMN IF NOT EXISTS gerenciar_clientes boolean NOT NULL DEFAULT false,
      ADD COLUMN IF NOT EXISTS gerenciar_pedidos boolean NOT NULL DEFAULT false,
      ADD COLUMN IF NOT EXISTS alterar_status_pedido boolean NOT NULL DEFAULT false,
      ADD COLUMN IF NOT EXISTS acessar_configuracoes boolean NOT NULL DEFAULT false,
      ADD COLUMN IF NOT EXISTS gerenciar_configuracoes boolean NOT NULL DEFAULT false,
      ADD COLUMN IF NOT EXISTS aplicar_desconto boolean NOT NULL DEFAULT false;

    -- Garante que administradores ativos preservem acesso administrativo pleno
    -- sem sobrescrever flags específicas de vendedores/entregadores.
    UPDATE public.usuarios_equipe
    SET
      gerenciar_equipe = true,
      acessar_configuracoes = true,
      gerenciar_configuracoes = true
    WHERE perfil = 'admin'
      AND (
        gerenciar_equipe IS DISTINCT FROM true
        OR acessar_configuracoes IS DISTINCT FROM true
        OR gerenciar_configuracoes IS DISTINCT FROM true
      );
  END IF;
END $$;

-- ----------------------------------------------------------------------------
-- 2. ATUALIZAÇÃO DE public.has_permission(perm text) (15 originais + Etapa 2)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.has_permission(perm text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT COALESCE(
    (
      SELECT CASE pg_catalog.lower(pg_catalog.btrim(COALESCE(perm, '')))
        -- 15 permissões originais (Fase 1)
        WHEN 'ver_dashboard' THEN COALESCE(u.ver_dashboard, false)
        WHEN 'ver_financeiro' THEN COALESCE(u.ver_financeiro, false)
        WHEN 'lancar_despesas' THEN COALESCE(u.lancar_despesas, false)
        WHEN 'ver_todos_clientes' THEN COALESCE(u.ver_todos_clientes, false)
        WHEN 'cadastrar_clientes' THEN COALESCE(u.cadastrar_clientes, false)
        WHEN 'editar_clientes' THEN COALESCE(u.editar_clientes, false)
        WHEN 'excluir_clientes' THEN COALESCE(u.excluir_clientes, false)
        WHEN 'gerenciar_fiado_revenda' THEN COALESCE(u.gerenciar_fiado_revenda, false)
        WHEN 'criar_pedidos' THEN COALESCE(u.criar_pedidos, false)
        WHEN 'editar_pedidos' THEN COALESCE(u.editar_pedidos, false)
        WHEN 'excluir_pedidos' THEN COALESCE(u.excluir_pedidos, false)
        WHEN 'mudar_status_entrega' THEN COALESCE(u.mudar_status_entrega, false)
        WHEN 'ver_historico_geral' THEN COALESCE(u.ver_historico_geral, false)
        WHEN 'ver_produtos' THEN COALESCE(u.ver_produtos, false)
        WHEN 'editar_produtos_estoque' THEN COALESCE(u.editar_produtos_estoque, false)
        -- Permissões estendidas (Etapa 2)
        WHEN 'gerenciar_equipe' THEN COALESCE(u.gerenciar_equipe, false)
        WHEN 'apenas_proprios_pedidos' THEN COALESCE(u.apenas_proprios_pedidos, false)
        WHEN 'excluir_pedido' THEN COALESCE(u.excluir_pedido, false) OR COALESCE(u.excluir_pedidos, false)
        WHEN 'excluir_pedido_finalizado' THEN COALESCE(u.excluir_pedido_finalizado, false)
        WHEN 'ver_custo_produto' THEN COALESCE(u.ver_custo_produto, false)
        WHEN 'ver_lucro' THEN COALESCE(u.ver_lucro, false)
        WHEN 'gerenciar_produtos' THEN COALESCE(u.gerenciar_produtos, false) OR COALESCE(u.editar_produtos_estoque, false)
        WHEN 'gerenciar_clientes' THEN COALESCE(u.gerenciar_clientes, false) OR COALESCE(u.editar_clientes, false)
        WHEN 'gerenciar_pedidos' THEN COALESCE(u.gerenciar_pedidos, false) OR COALESCE(u.editar_pedidos, false)
        WHEN 'alterar_status_pedido' THEN COALESCE(u.alterar_status_pedido, false) OR COALESCE(u.mudar_status_entrega, false)
        WHEN 'acessar_configuracoes' THEN COALESCE(u.acessar_configuracoes, false)
        WHEN 'gerenciar_configuracoes' THEN COALESCE(u.gerenciar_configuracoes, false)
        WHEN 'aplicar_desconto' THEN COALESCE(u.aplicar_desconto, false)
        ELSE false
      END
      FROM public.usuarios_equipe AS u
      WHERE auth.uid() IS NOT NULL
        AND u.auth_user_id = auth.uid()
        AND u.ativo IS TRUE
      LIMIT 1
    ),
    false
  );
$$;

-- Hardening de privilégios nas funções auxiliares
REVOKE ALL ON FUNCTION public.current_equipe_id() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.current_equipe_perfil() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.is_admin() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.has_permission(text) FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.current_equipe_id() TO authenticated;
GRANT EXECUTE ON FUNCTION public.current_equipe_perfil() TO authenticated;
GRANT EXECUTE ON FUNCTION public.is_admin() TO authenticated;
GRANT EXECUTE ON FUNCTION public.has_permission(text) TO authenticated;

-- ----------------------------------------------------------------------------
-- 3. HARDENING DE public.usuarios_equipe (SEM ESCALAÇÃO DE PRIVILÉGIO)
-- ----------------------------------------------------------------------------
DO $$
BEGIN
  IF to_regclass('public.usuarios_equipe') IS NOT NULL THEN
    REVOKE ALL ON public.usuarios_equipe FROM anon;
    GRANT SELECT, INSERT, UPDATE, DELETE ON public.usuarios_equipe TO authenticated;

    ALTER TABLE public.usuarios_equipe ENABLE ROW LEVEL SECURITY;

    DROP POLICY IF EXISTS "Equipe leitura autenticada ativa" ON public.usuarios_equipe;
    DROP POLICY IF EXISTS "Equipe insercao admin" ON public.usuarios_equipe;
    DROP POLICY IF EXISTS "Equipe atualizacao admin" ON public.usuarios_equipe;
    DROP POLICY IF EXISTS "Equipe exclusao admin" ON public.usuarios_equipe;

    -- Membros ativos podem ler a lista de equipe (necessário para nomes de vendedor/entregador)
    -- e o próprio usuário autenticado sempre enxerga seu registro para validar o login.
    CREATE POLICY "Equipe leitura autenticada ativa"
      ON public.usuarios_equipe
      FOR SELECT
      TO authenticated
      USING (
        auth_user_id = auth.uid()
        OR public.current_equipe_id() IS NOT NULL
      );

    CREATE POLICY "Equipe insercao admin"
      ON public.usuarios_equipe
      FOR INSERT
      TO authenticated
      WITH CHECK (
        public.is_admin()
        OR public.has_permission('gerenciar_equipe')
      );

    CREATE POLICY "Equipe atualizacao admin"
      ON public.usuarios_equipe
      FOR UPDATE
      TO authenticated
      USING (
        public.is_admin()
        OR public.has_permission('gerenciar_equipe')
      )
      WITH CHECK (
        public.is_admin()
        OR public.has_permission('gerenciar_equipe')
      );

    CREATE POLICY "Equipe exclusao admin"
      ON public.usuarios_equipe
      FOR DELETE
      TO authenticated
      USING (
        public.is_admin()
        OR public.has_permission('gerenciar_equipe')
      );
  END IF;
END $$;

-- ----------------------------------------------------------------------------
-- 4. HARDENING DE CONFIGURAÇÕES E TAXAS DE ENTREGA
-- ----------------------------------------------------------------------------
DO $$
BEGIN
  IF to_regclass('public.configuracao_atendimento_ia') IS NOT NULL THEN
    REVOKE ALL ON public.configuracao_atendimento_ia FROM anon;
    GRANT SELECT, INSERT, UPDATE, DELETE ON public.configuracao_atendimento_ia TO authenticated;

    ALTER TABLE public.configuracao_atendimento_ia ENABLE ROW LEVEL SECURITY;

    DROP POLICY IF EXISTS "Config IA leitura equipe ativa" ON public.configuracao_atendimento_ia;
    DROP POLICY IF EXISTS "Config IA escrita admin" ON public.configuracao_atendimento_ia;

    CREATE POLICY "Config IA leitura equipe ativa"
      ON public.configuracao_atendimento_ia
      FOR SELECT
      TO authenticated
      USING (public.current_equipe_id() IS NOT NULL);

    CREATE POLICY "Config IA escrita admin"
      ON public.configuracao_atendimento_ia
      FOR ALL
      TO authenticated
      USING (
        public.is_admin()
        OR public.has_permission('gerenciar_configuracoes')
      )
      WITH CHECK (
        public.is_admin()
        OR public.has_permission('gerenciar_configuracoes')
      );
  END IF;

  IF to_regclass('public.taxas_entrega_bairros') IS NOT NULL THEN
    -- Loja virtual precisa ler taxas de entrega por bairro (somente leitura)
    REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.taxas_entrega_bairros FROM anon;
    GRANT SELECT ON public.taxas_entrega_bairros TO anon, authenticated;
    GRANT INSERT, UPDATE, DELETE ON public.taxas_entrega_bairros TO authenticated;

    ALTER TABLE public.taxas_entrega_bairros ENABLE ROW LEVEL SECURITY;

    DROP POLICY IF EXISTS "Taxas entrega leitura publica" ON public.taxas_entrega_bairros;
    DROP POLICY IF EXISTS "Taxas entrega escrita admin" ON public.taxas_entrega_bairros;

    CREATE POLICY "Taxas entrega leitura publica"
      ON public.taxas_entrega_bairros
      FOR SELECT
      TO anon, authenticated
      USING (true);

    CREATE POLICY "Taxas entrega escrita admin"
      ON public.taxas_entrega_bairros
      FOR ALL
      TO authenticated
      USING (
        public.is_admin()
        OR public.has_permission('gerenciar_configuracoes')
      )
      WITH CHECK (
        public.is_admin()
        OR public.has_permission('gerenciar_configuracoes')
      );
  END IF;
END $$;

-- ----------------------------------------------------------------------------
-- 5. HARDENING DE PRODUTOS (TABELA INTERNA COM CUSTO) — CATÁLOGO PÚBLICO VIA VIEW
-- ----------------------------------------------------------------------------
DO $$
BEGIN
  IF to_regclass('public.produtos') IS NOT NULL THEN
    REVOKE ALL ON public.produtos FROM anon;
    GRANT SELECT, INSERT, UPDATE, DELETE ON public.produtos TO authenticated;

    ALTER TABLE public.produtos ENABLE ROW LEVEL SECURITY;

    DROP POLICY IF EXISTS "Produtos leitura equipe ativa" ON public.produtos;
    DROP POLICY IF EXISTS "Produtos escrita autorizada" ON public.produtos;

    CREATE POLICY "Produtos leitura equipe ativa"
      ON public.produtos
      FOR SELECT
      TO authenticated
      USING (public.current_equipe_id() IS NOT NULL);

    CREATE POLICY "Produtos escrita autorizada"
      ON public.produtos
      FOR ALL
      TO authenticated
      USING (
        public.is_admin()
        OR public.has_permission('editar_produtos_estoque')
        OR public.has_permission('gerenciar_produtos')
      )
      WITH CHECK (
        public.is_admin()
        OR public.has_permission('editar_produtos_estoque')
        OR public.has_permission('gerenciar_produtos')
      );
  END IF;
END $$;

-- ----------------------------------------------------------------------------
-- 6. HARDENING DE HISTÓRICO DE AUDITORIA (IMUTÁVEL: SEM UPDATE/DELETE)
-- ----------------------------------------------------------------------------
DO $$
BEGIN
  IF to_regclass('public.historico_auditoria') IS NOT NULL THEN
    REVOKE ALL ON public.historico_auditoria FROM anon;
    REVOKE UPDATE, DELETE, TRUNCATE ON public.historico_auditoria FROM authenticated;
    GRANT SELECT, INSERT ON public.historico_auditoria TO authenticated;

    ALTER TABLE public.historico_auditoria ENABLE ROW LEVEL SECURITY;

    DROP POLICY IF EXISTS "Auditoria leitura autorizada" ON public.historico_auditoria;
    DROP POLICY IF EXISTS "Auditoria insercao equipe ativa" ON public.historico_auditoria;

    CREATE POLICY "Auditoria leitura autorizada"
      ON public.historico_auditoria
      FOR SELECT
      TO authenticated
      USING (
        public.is_admin()
        OR public.has_permission('ver_historico_geral')
      );

    CREATE POLICY "Auditoria insercao equipe ativa"
      ON public.historico_auditoria
      FOR INSERT
      TO authenticated
      WITH CHECK (public.current_equipe_id() IS NOT NULL);
  END IF;
END $$;

-- ----------------------------------------------------------------------------
-- 7. HARDENING DE COMISSÕES, ANÚNCIOS E FECHAMENTOS (ISOLAMENTO POR VENDEDOR)
-- ----------------------------------------------------------------------------
DO $$
BEGIN
  IF to_regclass('public.comissao_faixas') IS NOT NULL THEN
    REVOKE ALL ON public.comissao_faixas FROM anon;
    GRANT SELECT, INSERT, UPDATE, DELETE ON public.comissao_faixas TO authenticated;
    ALTER TABLE public.comissao_faixas ENABLE ROW LEVEL SECURITY;

    DROP POLICY IF EXISTS "Comissao faixas leitura equipe" ON public.comissao_faixas;
    DROP POLICY IF EXISTS "Comissao faixas escrita admin" ON public.comissao_faixas;

    CREATE POLICY "Comissao faixas leitura equipe"
      ON public.comissao_faixas
      FOR SELECT
      TO authenticated
      USING (public.current_equipe_id() IS NOT NULL);

    CREATE POLICY "Comissao faixas escrita admin"
      ON public.comissao_faixas
      FOR ALL
      TO authenticated
      USING (public.is_admin())
      WITH CHECK (public.is_admin());
  END IF;

  IF to_regclass('public.comissao_pagamentos') IS NOT NULL THEN
    REVOKE ALL ON public.comissao_pagamentos FROM anon;
    GRANT SELECT, INSERT, UPDATE, DELETE ON public.comissao_pagamentos TO authenticated;
    ALTER TABLE public.comissao_pagamentos ENABLE ROW LEVEL SECURITY;

    DROP POLICY IF EXISTS "Comissao pagamentos leitura propria ou admin" ON public.comissao_pagamentos;
    DROP POLICY IF EXISTS "Comissao pagamentos escrita admin" ON public.comissao_pagamentos;

    CREATE POLICY "Comissao pagamentos leitura propria ou admin"
      ON public.comissao_pagamentos
      FOR SELECT
      TO authenticated
      USING (
        public.is_admin()
        OR public.has_permission('ver_financeiro')
        OR vendedor_id = public.current_equipe_id()
      );

    CREATE POLICY "Comissao pagamentos escrita admin"
      ON public.comissao_pagamentos
      FOR ALL
      TO authenticated
      USING (public.is_admin())
      WITH CHECK (public.is_admin());
  END IF;

  IF to_regclass('public.vendedor_anuncios') IS NOT NULL THEN
    REVOKE ALL ON public.vendedor_anuncios FROM anon;
    GRANT SELECT, INSERT, UPDATE, DELETE ON public.vendedor_anuncios TO authenticated;
    ALTER TABLE public.vendedor_anuncios ENABLE ROW LEVEL SECURITY;

    DROP POLICY IF EXISTS "Vendedor anuncios leitura propria ou admin" ON public.vendedor_anuncios;
    DROP POLICY IF EXISTS "Vendedor anuncios escrita propria ou admin" ON public.vendedor_anuncios;

    CREATE POLICY "Vendedor anuncios leitura propria ou admin"
      ON public.vendedor_anuncios
      FOR SELECT
      TO authenticated
      USING (
        public.is_admin()
        OR public.has_permission('ver_financeiro')
        OR vendedor_id = public.current_equipe_id()
      );

    CREATE POLICY "Vendedor anuncios escrita propria ou admin"
      ON public.vendedor_anuncios
      FOR ALL
      TO authenticated
      USING (
        public.is_admin()
        OR vendedor_id = public.current_equipe_id()
      )
      WITH CHECK (
        public.is_admin()
        OR vendedor_id = public.current_equipe_id()
      );
  END IF;

  IF to_regclass('public.fechamentos_semanais_vendedor') IS NOT NULL THEN
    REVOKE ALL ON public.fechamentos_semanais_vendedor FROM anon;
    GRANT SELECT, INSERT, UPDATE, DELETE ON public.fechamentos_semanais_vendedor TO authenticated;
    ALTER TABLE public.fechamentos_semanais_vendedor ENABLE ROW LEVEL SECURITY;

    DROP POLICY IF EXISTS "Fechamentos leitura propria ou admin" ON public.fechamentos_semanais_vendedor;
    DROP POLICY IF EXISTS "Fechamentos escrita propria ou admin" ON public.fechamentos_semanais_vendedor;

    CREATE POLICY "Fechamentos leitura propria ou admin"
      ON public.fechamentos_semanais_vendedor
      FOR SELECT
      TO authenticated
      USING (
        public.is_admin()
        OR public.has_permission('ver_financeiro')
        OR vendedor_id = public.current_equipe_id()
      );

    CREATE POLICY "Fechamentos escrita propria ou admin"
      ON public.fechamentos_semanais_vendedor
      FOR ALL
      TO authenticated
      USING (
        public.is_admin()
        OR vendedor_id = public.current_equipe_id()
      )
      WITH CHECK (
        public.is_admin()
        OR vendedor_id = public.current_equipe_id()
      );
  END IF;

  IF to_regclass('public.fechamentos_mensagens') IS NOT NULL THEN
    REVOKE ALL ON public.fechamentos_mensagens FROM anon;
    GRANT SELECT, INSERT ON public.fechamentos_mensagens TO authenticated;
    ALTER TABLE public.fechamentos_mensagens ENABLE ROW LEVEL SECURITY;

    DROP POLICY IF EXISTS "Fechamentos msgs leitura autorizada" ON public.fechamentos_mensagens;
    DROP POLICY IF EXISTS "Fechamentos msgs insercao autorizada" ON public.fechamentos_mensagens;

    CREATE POLICY "Fechamentos msgs leitura autorizada"
      ON public.fechamentos_mensagens
      FOR SELECT
      TO authenticated
      USING (
        public.is_admin()
        OR EXISTS (
          SELECT 1
          FROM public.fechamentos_semanais_vendedor f
          WHERE f.id = fechamento_id
            AND f.vendedor_id = public.current_equipe_id()
        )
      );

    CREATE POLICY "Fechamentos msgs insercao autorizada"
      ON public.fechamentos_mensagens
      FOR INSERT
      TO authenticated
      WITH CHECK (
        public.is_admin()
        OR EXISTS (
          SELECT 1
          FROM public.fechamentos_semanais_vendedor f
          WHERE f.id = fechamento_id
            AND f.vendedor_id = public.current_equipe_id()
        )
      );
  END IF;
END $$;

-- ----------------------------------------------------------------------------
-- 8. HARDENING DE excluir_ou_cancelar_pedido_seguro (SE JÁ EXISTIR)
-- ----------------------------------------------------------------------------
DO $$
DECLARE
  v_sig text;
BEGIN
  IF to_regprocedure('public.excluir_ou_cancelar_pedido_seguro(uuid, text)') IS NOT NULL THEN
    v_sig := 'public.excluir_ou_cancelar_pedido_seguro(uuid, text)';
    EXECUTE format('ALTER FUNCTION %s SET search_path = ''''', v_sig);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon', v_sig);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated', v_sig);
  END IF;
END $$;

COMMIT;

-- ============================================================================
-- QUERIES DE VALIDAÇÃO (executar após o COMMIT — somente leitura)
-- ============================================================================
-- 1) Verificar RLS ativo nas tabelas sensíveis:
-- SELECT tablename, rowsecurity
-- FROM pg_tables
-- WHERE schemaname = 'public'
--   AND tablename IN (
--     'usuarios_equipe', 'configuracao_atendimento_ia', 'taxas_entrega_bairros',
--     'produtos', 'historico_auditoria', 'comissao_faixas', 'comissao_pagamentos',
--     'vendedor_anuncios', 'fechamentos_semanais_vendedor', 'fechamentos_mensagens'
--   )
-- ORDER BY tablename;
--
-- 2) Confirmar que o papel anon NÃO tem privilégio em tabelas internas:
-- SELECT table_name, privilege_type
-- FROM information_schema.role_table_grants
-- WHERE grantee = 'anon'
--   AND table_schema = 'public'
--   AND table_name IN (
--     'usuarios_equipe', 'configuracao_atendimento_ia', 'produtos',
--     'historico_auditoria', 'comissao_pagamentos', 'fechamentos_semanais_vendedor',
--     'vendedor_anuncios', 'pedidos', 'clientes'
--   );
--
-- 3) Conferir colunas novas em usuarios_equipe:
-- SELECT column_name, data_type, column_default
-- FROM information_schema.columns
-- WHERE table_schema = 'public' AND table_name = 'usuarios_equipe'
--   AND column_name IN (
--     'gerenciar_equipe', 'apenas_proprios_pedidos', 'excluir_pedido',
--     'excluir_pedido_finalizado', 'ver_custo_produto', 'ver_lucro',
--     'acessar_configuracoes', 'gerenciar_configuracoes', 'aplicar_desconto'
--   )
-- ORDER BY column_name;
