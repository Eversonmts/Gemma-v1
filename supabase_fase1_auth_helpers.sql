-- ============================================================================
-- GEMA — FASE 1: Funções Auxiliares de Autorização (PostgreSQL / Supabase)
-- ============================================================================
-- Escopo estrito da Fase 1:
-- - Cria exclusivamente as 4 funções auxiliares de autorização no schema public.
-- - NÃO modifica tabelas, colunas ou dados existentes.
-- - NÃO cria, altera ou remove políticas RLS.
-- - NÃO revoga privilégios existentes.
-- - NÃO cria usuários nem altera vínculos no Supabase Auth.
-- ============================================================================

-- 1. Identifica o registro interno (usuarios_equipe.id) correspondente a auth.uid(),
--    somente se ativo = true.
CREATE OR REPLACE FUNCTION public.current_equipe_id()
RETURNS uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT u.id
  FROM public.usuarios_equipe AS u
  WHERE auth.uid() IS NOT NULL
    AND u.auth_user_id = auth.uid()
    AND u.ativo IS TRUE
  LIMIT 1;
$$;

-- 2. Retorna o perfil interno ('admin', 'vendedor', 'entregador') do usuário
--    autenticado e ativo.
CREATE OR REPLACE FUNCTION public.current_equipe_perfil()
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT u.perfil::text
  FROM public.usuarios_equipe AS u
  WHERE auth.uid() IS NOT NULL
    AND u.auth_user_id = auth.uid()
    AND u.ativo IS TRUE
  LIMIT 1;
$$;

-- 3. Verifica se o usuário autenticado e ativo possui perfil 'admin'.
CREATE OR REPLACE FUNCTION public.is_admin()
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
      AND u.perfil = 'admin'
  );
$$;

-- 4. Verifica a permissão solicitada no registro interno do usuário ativo,
--    usando lista explícita de permissões permitidas (sem SQL dinâmico).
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
