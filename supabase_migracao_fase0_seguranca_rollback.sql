-- ============================================================================
-- GEMA — ROLLBACK DA FASE 0: Segurança, Permissões e Hardening RLS
-- ============================================================================
-- Reverte as políticas RLS criadas na Fase 0 e restaura a definição original
-- de public.has_permission(perm text) (15 permissões).
-- As colunas aditivas em public.usuarios_equipe NÃO são removidas por padrão
-- para preservar eventuais permissões já configuradas pela equipe.
-- ============================================================================

BEGIN;

-- 1. Restaura public.has_permission(perm text) ao estado original (Fase 1)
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

-- 2. Remove apenas as políticas criadas pela migração Fase 0
DO $$
BEGIN
  IF to_regclass('public.usuarios_equipe') IS NOT NULL THEN
    DROP POLICY IF EXISTS "Equipe leitura autenticada ativa" ON public.usuarios_equipe;
    DROP POLICY IF EXISTS "Equipe insercao admin" ON public.usuarios_equipe;
    DROP POLICY IF EXISTS "Equipe atualizacao admin" ON public.usuarios_equipe;
    DROP POLICY IF EXISTS "Equipe exclusao admin" ON public.usuarios_equipe;
  END IF;

  IF to_regclass('public.configuracao_atendimento_ia') IS NOT NULL THEN
    DROP POLICY IF EXISTS "Config IA leitura equipe ativa" ON public.configuracao_atendimento_ia;
    DROP POLICY IF EXISTS "Config IA escrita admin" ON public.configuracao_atendimento_ia;
  END IF;

  IF to_regclass('public.taxas_entrega_bairros') IS NOT NULL THEN
    DROP POLICY IF EXISTS "Taxas entrega leitura publica" ON public.taxas_entrega_bairros;
    DROP POLICY IF EXISTS "Taxas entrega escrita admin" ON public.taxas_entrega_bairros;
  END IF;

  IF to_regclass('public.produtos') IS NOT NULL THEN
    DROP POLICY IF EXISTS "Produtos leitura equipe ativa" ON public.produtos;
    DROP POLICY IF EXISTS "Produtos escrita autorizada" ON public.produtos;
  END IF;

  IF to_regclass('public.historico_auditoria') IS NOT NULL THEN
    DROP POLICY IF EXISTS "Auditoria leitura autorizada" ON public.historico_auditoria;
    DROP POLICY IF EXISTS "Auditoria insercao equipe ativa" ON public.historico_auditoria;
  END IF;

  IF to_regclass('public.comissao_faixas') IS NOT NULL THEN
    DROP POLICY IF EXISTS "Comissao faixas leitura equipe" ON public.comissao_faixas;
    DROP POLICY IF EXISTS "Comissao faixas escrita admin" ON public.comissao_faixas;
  END IF;

  IF to_regclass('public.comissao_pagamentos') IS NOT NULL THEN
    DROP POLICY IF EXISTS "Comissao pagamentos leitura propria ou admin" ON public.comissao_pagamentos;
    DROP POLICY IF EXISTS "Comissao pagamentos escrita admin" ON public.comissao_pagamentos;
  END IF;

  IF to_regclass('public.vendedor_anuncios') IS NOT NULL THEN
    DROP POLICY IF EXISTS "Vendedor anuncios leitura propria ou admin" ON public.vendedor_anuncios;
    DROP POLICY IF EXISTS "Vendedor anuncios escrita propria ou admin" ON public.vendedor_anuncios;
  END IF;

  IF to_regclass('public.fechamentos_semanais_vendedor') IS NOT NULL THEN
    DROP POLICY IF EXISTS "Fechamentos leitura propria ou admin" ON public.fechamentos_semanais_vendedor;
    DROP POLICY IF EXISTS "Fechamentos escrita propria ou admin" ON public.fechamentos_semanais_vendedor;
  END IF;

  IF to_regclass('public.fechamentos_mensagens') IS NOT NULL THEN
    DROP POLICY IF EXISTS "Fechamentos msgs leitura autorizada" ON public.fechamentos_mensagens;
    DROP POLICY IF EXISTS "Fechamentos msgs insercao autorizada" ON public.fechamentos_mensagens;
  END IF;
END $$;

COMMIT;

-- OPCIONAL (apenas se desejar remover fisicamente as colunas novas):
-- ALTER TABLE public.usuarios_equipe
--   DROP COLUMN IF EXISTS gerenciar_equipe,
--   DROP COLUMN IF EXISTS apenas_proprios_pedidos,
--   DROP COLUMN IF EXISTS excluir_pedido,
--   DROP COLUMN IF EXISTS excluir_pedido_finalizado,
--   DROP COLUMN IF EXISTS ver_custo_produto,
--   DROP COLUMN IF EXISTS ver_lucro,
--   DROP COLUMN IF EXISTS gerenciar_produtos,
--   DROP COLUMN IF EXISTS gerenciar_clientes,
--   DROP COLUMN IF EXISTS gerenciar_pedidos,
--   DROP COLUMN IF EXISTS alterar_status_pedido,
--   DROP COLUMN IF EXISTS acessar_configuracoes,
--   DROP COLUMN IF EXISTS gerenciar_configuracoes,
--   DROP COLUMN IF EXISTS aplicar_desconto;
