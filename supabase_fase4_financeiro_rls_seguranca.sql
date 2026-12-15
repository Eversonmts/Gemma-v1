-- ============================================================================
-- GEMA — FASE 4: Hardening de RLS e Permissões por Papel (Executar POR ÚLTIMO)
-- ============================================================================
-- ATENÇÃO — ORDEM DE IMPLANTAÇÃO OBRIGATÓRIA:
-- 1. Aplique supabase_fase1_auth_helpers.sql
-- 2. Aplique supabase_fase2_financeiro_estrutura_backfill.sql
-- 3. Aplique supabase_fase3_financeiro_rpcs.sql
-- 4. Publique o frontend atualizado (que usa exclusivamente as RPCs para escrita financeira)
-- 5. SOMENTE ENTÃO execute este script (Fase 4) no Supabase SQL Editor.
--
-- Se você executar este script ANTES de atualizar o frontend, telas antigas que
-- fazem INSERT/DELETE direto em movimentacoes_financeiras serão bloqueadas pela RLS.
-- ============================================================================

BEGIN;

-- ----------------------------------------------------------------------------
-- 1. REVOGAR ACESSO ANÔNIMO ÀS TABELAS E VIEWS FINANCEIRAS
-- ----------------------------------------------------------------------------
REVOKE ALL ON public.movimentacoes_financeiras FROM anon;
REVOKE ALL ON public.financeiro_contas_receber FROM anon;
REVOKE ALL ON public.financeiro_recebimentos FROM anon;
REVOKE ALL ON public.revenda_pagamentos FROM anon;
REVOKE ALL ON public.pedidos FROM anon;
REVOKE ALL ON public.pedido_itens FROM anon;
REVOKE ALL ON public.clientes FROM anon;

REVOKE ALL ON public.financeiro_saldos FROM anon;
REVOKE ALL ON public.financeiro_extrato FROM anon;
REVOKE ALL ON public.financeiro_saldos_fiado FROM anon;
REVOKE ALL ON public.financeiro_resultado_entregas FROM anon;

GRANT SELECT ON public.movimentacoes_financeiras TO authenticated;
GRANT SELECT, DELETE ON public.financeiro_contas_receber TO authenticated;
GRANT SELECT ON public.financeiro_recebimentos TO authenticated;
GRANT SELECT, INSERT, DELETE ON public.revenda_pagamentos TO authenticated;

GRANT SELECT ON public.financeiro_saldos TO authenticated;
GRANT SELECT ON public.financeiro_extrato TO authenticated;
GRANT SELECT ON public.financeiro_saldos_fiado TO authenticated;
GRANT SELECT ON public.financeiro_resultado_entregas TO authenticated;

-- ----------------------------------------------------------------------------
-- 2. MOVIMENTAÇÕES FINANCEIRAS (LEITURA PARA ADMIN / VER_FINANCEIRO; ESCRITA SOMENTE VIA RPC)
-- ----------------------------------------------------------------------------
ALTER TABLE public.movimentacoes_financeiras ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Auth access movimentacoes_financeiras" ON public.movimentacoes_financeiras;
DROP POLICY IF EXISTS "Leitura financeira restrita" ON public.movimentacoes_financeiras;
DROP POLICY IF EXISTS "Financeiro leitura autorizada" ON public.movimentacoes_financeiras;
DROP POLICY IF EXISTS "Financeiro bloqueio escrita direta" ON public.movimentacoes_financeiras;

CREATE POLICY "Financeiro leitura autorizada"
  ON public.movimentacoes_financeiras
  FOR SELECT
  TO authenticated
  USING (public.is_admin() OR public.has_permission('ver_financeiro'));

-- Nenhuma política de INSERT / UPDATE / DELETE para authenticated:
-- toda escrita financeira passa obrigatoriamente pelas RPCs SECURITY DEFINER
-- (financeiro_lancar_despesa, financeiro_lancar_entrada, financeiro_registrar_pedido,
--  financeiro_receber_fiado, financeiro_estornar_lancamento, financeiro_classificar_lancamento).

-- ----------------------------------------------------------------------------
-- 3. CONTAS A RECEBER & RECEBIMENTOS FIADO
-- ----------------------------------------------------------------------------
ALTER TABLE public.financeiro_contas_receber ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.financeiro_recebimentos ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Contas receber leitura autorizada" ON public.financeiro_contas_receber;
CREATE POLICY "Contas receber leitura autorizada"
  ON public.financeiro_contas_receber
  FOR SELECT
  TO authenticated
  USING (
    public.is_admin()
    OR public.has_permission('ver_financeiro')
    OR public.has_permission('gerenciar_fiado_revenda')
  );

DROP POLICY IF EXISTS "Contas receber exclusao pendente sem pagamento" ON public.financeiro_contas_receber;
CREATE POLICY "Contas receber exclusao pendente sem pagamento"
  ON public.financeiro_contas_receber
  FOR DELETE
  TO authenticated
  USING (
    COALESCE(valor_total_pago, 0) = 0
    AND (public.is_admin() OR public.has_permission('excluir_pedidos'))
  );

DROP POLICY IF EXISTS "Recebimentos fiado leitura autorizada" ON public.financeiro_recebimentos;
CREATE POLICY "Recebimentos fiado leitura autorizada"
  ON public.financeiro_recebimentos
  FOR SELECT
  TO authenticated
  USING (
    public.is_admin()
    OR public.has_permission('ver_financeiro')
    OR public.has_permission('gerenciar_fiado_revenda')
  );

-- ----------------------------------------------------------------------------
-- 4. REVENDA PAGAMENTOS (RECEBIMENTOS SOMENTE VIA RPC; ENTREGA_FIADO PERMITIDO AO FLUXO DE PEDIDOS)
-- ----------------------------------------------------------------------------
ALTER TABLE public.revenda_pagamentos ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Revenda pagamentos leitura" ON public.revenda_pagamentos;
CREATE POLICY "Revenda pagamentos leitura"
  ON public.revenda_pagamentos
  FOR SELECT
  TO authenticated
  USING (
    public.is_admin()
    OR public.has_permission('ver_financeiro')
    OR public.has_permission('gerenciar_fiado_revenda')
    OR public.has_permission('criar_pedidos')
    OR public.has_permission('editar_pedidos')
    OR public.has_permission('excluir_pedidos')
  );

DROP POLICY IF EXISTS "Revenda entrega fiado insercao" ON public.revenda_pagamentos;
CREATE POLICY "Revenda entrega fiado insercao"
  ON public.revenda_pagamentos
  FOR INSERT
  TO authenticated
  WITH CHECK (
    tipo_lancamento = 'entrega_fiado'
    AND (
      public.is_admin()
      OR public.has_permission('criar_pedidos')
      OR public.has_permission('editar_pedidos')
    )
  );

DROP POLICY IF EXISTS "Revenda entrega fiado exclusao" ON public.revenda_pagamentos;
CREATE POLICY "Revenda entrega fiado exclusao"
  ON public.revenda_pagamentos
  FOR DELETE
  TO authenticated
  USING (
    tipo_lancamento = 'entrega_fiado'
    AND (
      public.is_admin()
      OR public.has_permission('editar_pedidos')
      OR public.has_permission('excluir_pedidos')
      OR public.has_permission('mudar_status_entrega')
    )
  );

-- ----------------------------------------------------------------------------
-- 5. GRANTS DE EXECUÇÃO NAS RPCS FINANCEIRAS
-- ----------------------------------------------------------------------------
GRANT EXECUTE ON FUNCTION public.financeiro_pode_operar() TO authenticated;
GRANT EXECUTE ON FUNCTION public.financeiro_lancar_despesa(text, text, text, numeric, date, uuid, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.financeiro_lancar_entrada(text, text, text, numeric, date, text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.financeiro_registrar_pedido(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.financeiro_receber_fiado(uuid, numeric, date, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.financeiro_estornar_lancamento(uuid, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.financeiro_classificar_lancamento(uuid, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.financeiro_estornar_pedido(uuid, text) TO authenticated;

DO $$
BEGIN
  IF to_regprocedure('public.pedido_concluir_com_financeiro(uuid, text, text, numeric, numeric, text, text, text)') IS NOT NULL THEN
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.pedido_concluir_com_financeiro(uuid, text, text, numeric, numeric, text, text, text) TO authenticated';
  END IF;
END $$;

COMMIT;
