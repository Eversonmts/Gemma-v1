-- ============================================================================
-- GEMA — ROLLBACK DA FASE 1: Pedidos, Origem, Entregador e Pontuação
-- ============================================================================
-- Reverte triggers, views, tabelas e constraints criados na Fase 1.
-- A coluna pedidos.origem é removida apenas no bloco opcional comentado
-- para evitar perda acidental de dados caso pedidos já tenham sido registrados.
-- ============================================================================

BEGIN;

-- 1. Remove view da loja virtual
DROP VIEW IF EXISTS public.vw_catalogo_loja_virtual;

-- 2. Remove view, trigger, função e tabela de pontuação
DROP VIEW IF EXISTS public.vw_vendedor_pontuacao_resumo;
DROP TRIGGER IF EXISTS trg_pedidos_pontuacao_vendedor ON public.pedidos;
DROP FUNCTION IF EXISTS public.fn_pedidos_pontuacao_vendedor();
DROP TABLE IF EXISTS public.vendedor_pontuacao_eventos;

-- 3. Remove trigger, função e tabela de histórico de entregador
DROP TRIGGER IF EXISTS trg_pedidos_log_entregador_historico ON public.pedidos;
DROP FUNCTION IF EXISTS public.fn_log_pedido_entregador_historico();
DROP TABLE IF EXISTS public.pedido_entregador_historico;

-- 4. Restaura constraint chk_pedidos_status_pagamento (Fase 5)
--    ATENÇÃO: falhará se já existirem pedidos com status_pagamento = 'aguardando'.
DROP INDEX IF EXISTS public.idx_pedidos_status_pagamento_aguardando;
ALTER TABLE public.pedidos DROP CONSTRAINT IF EXISTS chk_pedidos_status_pagamento;
ALTER TABLE public.pedidos
  ADD CONSTRAINT chk_pedidos_status_pagamento
  CHECK (status_pagamento IS NULL OR status_pagamento IN ('pago', 'parcial', 'fiado'));

-- 5. Remove índice e constraint de origem (mantendo a coluna intacta)
DROP INDEX IF EXISTS public.idx_pedidos_origem;
ALTER TABLE public.pedidos DROP CONSTRAINT IF EXISTS chk_pedidos_origem;

COMMIT;

-- OPCIONAL (apenas se desejar remover fisicamente a coluna origem):
-- ALTER TABLE public.pedidos DROP COLUMN IF EXISTS origem;
