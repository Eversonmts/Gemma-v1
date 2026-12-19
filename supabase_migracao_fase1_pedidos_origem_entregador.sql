-- ============================================================================
-- GEMA — MIGRAÇÃO ADITIVA FASE 1: Pedidos, Origem, Entregador e Pontuação
-- ============================================================================
-- Decisões de produto aprovadas:
--   1. vendedor_pontuacao_eventos:
--        +1 ponto fixo por pedido entregue ('entrega_concluida')
--        -1 ponto compensatório em cancelamento/estorno ('cancelamento_estorno')
--   2. pedidos.origem:
--        Pedidos antigos permanecem como 'nao_registrada' (NÃO inventa histórico).
--   3. Disponibilidade na loja virtual:
--        Exibir apenas produtos com ativo = true AND estoque_atual > 0.
--   4. Pix antecipado:
--        status_pagamento passa a aceitar 'aguardando' (além de pago, parcial, fiado).
--
-- Estratégia: ADITIVA E IDEMPOTENTE. Execute SOMENTE após validar a Fase 0.
-- Rollback correspondente: supabase_migracao_fase1_pedidos_origem_entregador_rollback.sql
-- ============================================================================

BEGIN;

-- ----------------------------------------------------------------------------
-- 1. COLUNA origem EM public.pedidos (LEGACY = 'nao_registrada')
-- ----------------------------------------------------------------------------
ALTER TABLE public.pedidos
  ADD COLUMN IF NOT EXISTS origem text DEFAULT 'nao_registrada';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint c
    JOIN pg_class t ON t.oid = c.conrelid
    JOIN pg_namespace n ON n.oid = t.relnamespace
    WHERE n.nspname = 'public'
      AND t.relname = 'pedidos'
      AND c.conname = 'chk_pedidos_origem'
  ) THEN
    ALTER TABLE public.pedidos
      ADD CONSTRAINT chk_pedidos_origem
      CHECK (
        origem IS NULL
        OR origem IN ('nao_registrada', 'painel', 'loja_virtual', 'chat_ia', 'whatsapp', 'outro')
      );
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_pedidos_origem
  ON public.pedidos (origem);

-- ----------------------------------------------------------------------------
-- 2. SUPORTE A status_pagamento = 'aguardando' (PIX ANTECIPADO)
-- ----------------------------------------------------------------------------
DO $$
DECLARE
  v_con record;
BEGIN
  FOR v_con IN
    SELECT c.conname
    FROM pg_constraint c
    JOIN pg_class t ON t.oid = c.conrelid
    JOIN pg_namespace n ON n.oid = t.relnamespace
    WHERE n.nspname = 'public'
      AND t.relname = 'pedidos'
      AND c.contype = 'c'
      AND pg_get_constraintdef(c.oid) ILIKE '%status_pagamento%'
  LOOP
    EXECUTE format('ALTER TABLE public.pedidos DROP CONSTRAINT IF EXISTS %I', v_con.conname);
  END LOOP;

  ALTER TABLE public.pedidos
    ADD CONSTRAINT chk_pedidos_status_pagamento
    CHECK (
      status_pagamento IS NULL
      OR status_pagamento IN ('pago', 'parcial', 'fiado', 'aguardando')
    );
END $$;

CREATE INDEX IF NOT EXISTS idx_pedidos_status_pagamento_aguardando
  ON public.pedidos (created_at DESC)
  WHERE status_pagamento = 'aguardando';

-- ----------------------------------------------------------------------------
-- 3. HISTÓRICO DE ENTREGADOR (public.pedido_entregador_historico)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.pedido_entregador_historico (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  pedido_id uuid NOT NULL REFERENCES public.pedidos(id) ON DELETE CASCADE,
  entregador_anterior_id uuid NULL,
  entregador_novo_id uuid NULL,
  tipo_entregador_anterior text NULL,
  tipo_entregador_novo text NULL,
  custo_entrega_anterior numeric(12,2) NULL,
  custo_entrega_novo numeric(12,2) NULL,
  alterado_por_id uuid NULL,
  motivo text NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_pedido_entregador_hist_pedido
  ON public.pedido_entregador_historico (pedido_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_pedido_entregador_hist_novo
  ON public.pedido_entregador_historico (entregador_novo_id, created_at DESC);

REVOKE ALL ON public.pedido_entregador_historico FROM anon;
REVOKE UPDATE, DELETE, TRUNCATE ON public.pedido_entregador_historico FROM authenticated;
GRANT SELECT ON public.pedido_entregador_historico TO authenticated;

ALTER TABLE public.pedido_entregador_historico ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Entregador hist leitura autorizada" ON public.pedido_entregador_historico;
CREATE POLICY "Entregador hist leitura autorizada"
  ON public.pedido_entregador_historico
  FOR SELECT
  TO authenticated
  USING (
    public.is_admin()
    OR public.has_permission('ver_historico_geral')
    OR public.has_permission('mudar_status_entrega')
    OR entregador_novo_id = public.current_equipe_id()
    OR entregador_anterior_id = public.current_equipe_id()
  );

-- Trigger automático para auditar atribuição e troca de entregador / custo
CREATE OR REPLACE FUNCTION public.fn_log_pedido_entregador_historico()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.entregador_id IS NOT NULL
       OR NEW.tipo_entregador IS NOT NULL
       OR COALESCE(NEW.custo_entrega, 0) > 0 THEN
      INSERT INTO public.pedido_entregador_historico (
        pedido_id,
        entregador_anterior_id,
        entregador_novo_id,
        tipo_entregador_anterior,
        tipo_entregador_novo,
        custo_entrega_anterior,
        custo_entrega_novo,
        alterado_por_id,
        motivo
      ) VALUES (
        NEW.id,
        NULL,
        NEW.entregador_id,
        NULL,
        NEW.tipo_entregador,
        NULL,
        NEW.custo_entrega,
        public.current_equipe_id(),
        'atribuicao_inicial'
      );
    END IF;
    RETURN NEW;
  END IF;

  IF TG_OP = 'UPDATE' AND (
    OLD.entregador_id IS DISTINCT FROM NEW.entregador_id
    OR OLD.tipo_entregador IS DISTINCT FROM NEW.tipo_entregador
    OR OLD.custo_entrega IS DISTINCT FROM NEW.custo_entrega
  ) THEN
    INSERT INTO public.pedido_entregador_historico (
      pedido_id,
      entregador_anterior_id,
      entregador_novo_id,
      tipo_entregador_anterior,
      tipo_entregador_novo,
      custo_entrega_anterior,
      custo_entrega_novo,
      alterado_por_id,
      motivo
    ) VALUES (
      NEW.id,
      OLD.entregador_id,
      NEW.entregador_id,
      OLD.tipo_entregador,
      NEW.tipo_entregador,
      OLD.custo_entrega,
      NEW.custo_entrega,
      public.current_equipe_id(),
      'alteracao_entrega'
    );
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_pedidos_log_entregador_historico ON public.pedidos;
CREATE TRIGGER trg_pedidos_log_entregador_historico
  AFTER INSERT OR UPDATE OF entregador_id, tipo_entregador, custo_entrega
  ON public.pedidos
  FOR EACH ROW
  EXECUTE FUNCTION public.fn_log_pedido_entregador_historico();

-- ----------------------------------------------------------------------------
-- 4. PONTUAÇÃO DE VENDEDORES (+1 ENTREGUE / -1 CANCELAMENTO OU ESTORNO)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.vendedor_pontuacao_eventos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  vendedor_id uuid NOT NULL,
  pedido_id uuid NULL REFERENCES public.pedidos(id) ON DELETE SET NULL,
  tipo_evento text NOT NULL CHECK (
    tipo_evento IN ('entrega_concluida', 'cancelamento_estorno', 'ajuste_manual')
  ),
  pontos integer NOT NULL CHECK (
    (tipo_evento = 'entrega_concluida' AND pontos = 1)
    OR (tipo_evento = 'cancelamento_estorno' AND pontos = -1)
    OR (tipo_evento = 'ajuste_manual' AND pontos <> 0)
  ),
  referencia text NULL,
  criado_por_id uuid NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- Idempotência: impede dupla pontuação ou duplo estorno no mesmo pedido
CREATE UNIQUE INDEX IF NOT EXISTS ux_vendedor_pontuacao_entrega_unica
  ON public.vendedor_pontuacao_eventos (pedido_id)
  WHERE pedido_id IS NOT NULL AND tipo_evento = 'entrega_concluida';

CREATE UNIQUE INDEX IF NOT EXISTS ux_vendedor_pontuacao_estorno_unico
  ON public.vendedor_pontuacao_eventos (pedido_id)
  WHERE pedido_id IS NOT NULL AND tipo_evento = 'cancelamento_estorno';

CREATE INDEX IF NOT EXISTS idx_vendedor_pontuacao_vendedor
  ON public.vendedor_pontuacao_eventos (vendedor_id, created_at DESC);

REVOKE ALL ON public.vendedor_pontuacao_eventos FROM anon;
REVOKE UPDATE, DELETE, TRUNCATE ON public.vendedor_pontuacao_eventos FROM authenticated;
GRANT SELECT ON public.vendedor_pontuacao_eventos TO authenticated;

ALTER TABLE public.vendedor_pontuacao_eventos ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Pontuacao leitura propria ou admin" ON public.vendedor_pontuacao_eventos;
CREATE POLICY "Pontuacao leitura propria ou admin"
  ON public.vendedor_pontuacao_eventos
  FOR SELECT
  TO authenticated
  USING (
    public.is_admin()
    OR public.has_permission('ver_financeiro')
    OR vendedor_id = public.current_equipe_id()
  );

-- Trigger automático de pontuação (+1 na entrega, -1 no cancelamento após entregue)
CREATE OR REPLACE FUNCTION public.fn_pedidos_pontuacao_vendedor()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NEW.vendedor_id IS NULL THEN
    RETURN NEW;
  END IF;

  -- +1 ponto quando o pedido conclui como 'entregue'
  IF OLD.status IS DISTINCT FROM 'entregue' AND NEW.status = 'entregue' THEN
    INSERT INTO public.vendedor_pontuacao_eventos (
      vendedor_id,
      pedido_id,
      tipo_evento,
      pontos,
      referencia,
      criado_por_id
    ) VALUES (
      NEW.vendedor_id,
      NEW.id,
      'entrega_concluida',
      1,
      COALESCE(NULLIF(pg_catalog.btrim(COALESCE(NEW.cliente_nome, '')), ''), 'Pedido entregue'),
      public.current_equipe_id()
    )
    ON CONFLICT DO NOTHING;

  -- -1 ponto compensatório quando pedido já entregue é cancelado/estornado
  ELSIF OLD.status = 'entregue' AND NEW.status = 'cancelado' THEN
    INSERT INTO public.vendedor_pontuacao_eventos (
      vendedor_id,
      pedido_id,
      tipo_evento,
      pontos,
      referencia,
      criado_por_id
    ) VALUES (
      NEW.vendedor_id,
      NEW.id,
      'cancelamento_estorno',
      -1,
      COALESCE(NULLIF(pg_catalog.btrim(COALESCE(NEW.cliente_nome, '')), ''), 'Cancelamento/estorno'),
      public.current_equipe_id()
    )
    ON CONFLICT DO NOTHING;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_pedidos_pontuacao_vendedor ON public.pedidos;
CREATE TRIGGER trg_pedidos_pontuacao_vendedor
  AFTER UPDATE OF status
  ON public.pedidos
  FOR EACH ROW
  EXECUTE FUNCTION public.fn_pedidos_pontuacao_vendedor();

-- View consolidada de pontos por vendedor (aplica filtro de acesso em qualquer versão do PG)
CREATE OR REPLACE VIEW public.vw_vendedor_pontuacao_resumo AS
SELECT
  e.vendedor_id,
  COALESCE(u.nome, 'Vendedor') AS vendedor_nome,
  COUNT(*) FILTER (WHERE e.tipo_evento = 'entrega_concluida')::integer AS total_entregas_pontuadas,
  COUNT(*) FILTER (WHERE e.tipo_evento = 'cancelamento_estorno')::integer AS total_estornos,
  COALESCE(SUM(e.pontos), 0)::integer AS saldo_pontos,
  MAX(e.created_at) AS ultimo_evento_em
FROM public.vendedor_pontuacao_eventos e
LEFT JOIN public.usuarios_equipe u ON u.id = e.vendedor_id
WHERE public.is_admin()
   OR public.has_permission('ver_financeiro')
   OR e.vendedor_id = public.current_equipe_id()
GROUP BY e.vendedor_id, u.nome;

REVOKE ALL ON public.vw_vendedor_pontuacao_resumo FROM anon;
GRANT SELECT ON public.vw_vendedor_pontuacao_resumo TO authenticated;

-- ----------------------------------------------------------------------------
-- 5. VIEW PÚBLICA DA LOJA VIRTUAL (ativo = true AND estoque_atual > 0)
-- ----------------------------------------------------------------------------
-- Não expõe preco_custo nem colunas internas.
CREATE OR REPLACE VIEW public.vw_catalogo_loja_virtual AS
SELECT
  p.id,
  p.nome,
  p.variacao,
  p.preco_venda,
  COALESCE(p.estoque_atual, 0) AS estoque_disponivel,
  p.tipo_produto
FROM public.produtos p
WHERE p.ativo IS TRUE
  AND COALESCE(p.estoque_atual, 0) > 0
ORDER BY p.nome ASC;

GRANT SELECT ON public.vw_catalogo_loja_virtual TO anon, authenticated;

COMMIT;

-- ============================================================================
-- QUERIES DE VALIDAÇÃO (executar após o COMMIT — somente leitura)
-- ============================================================================
-- 1) Conferir origem em pedidos antigos (esperado: 'nao_registrada' ou NULL):
-- SELECT COALESCE(origem, 'NULL') AS origem, COUNT(*) AS qtd
-- FROM public.pedidos
-- GROUP BY 1
-- ORDER BY qtd DESC;
--
-- 2) Conferir constraint de status_pagamento incluindo 'aguardando':
-- SELECT conname, pg_get_constraintdef(oid)
-- FROM pg_constraint
-- WHERE conrelid = 'public.pedidos'::regclass
--   AND conname IN ('chk_pedidos_origem', 'chk_pedidos_status_pagamento');
--
-- 3) Conferir catálogo da loja virtual (zero itens inativos ou com estoque <= 0):
-- SELECT COUNT(*) AS total_disponiveis,
--        COUNT(*) FILTER (WHERE estoque_disponivel <= 0) AS zerados_indevidos
-- FROM public.vw_catalogo_loja_virtual;
--
-- 4) Conferir triggers instalados em pedidos:
-- SELECT tgname
-- FROM pg_trigger
-- WHERE tgrelid = 'public.pedidos'::regclass
--   AND tgname IN ('trg_pedidos_log_entregador_historico', 'trg_pedidos_pontuacao_vendedor');
