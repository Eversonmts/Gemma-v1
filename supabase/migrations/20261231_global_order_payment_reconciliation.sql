-- =============================================================================
-- Migration: Reconciliação global multi-tenant de pagamentos de pedidos (Lojacq)
-- Escopo: GLOBAL (aplica-se a TODAS as empresas; ZERO empresa_id hardcoded)
-- Idempotente: pode ser executada mais de uma vez com segurança.
-- =============================================================================
-- IMPORTANTE:
-- 1) NÃO altera o DEFAULT 'pendente' de public.pedidos.status_pagamento.
-- 2) NÃO remove auditoria de public.movimentacoes_financeiras.
-- 3) NÃO abre acesso direto para anon em clientes/pedidos/pedido_itens.
-- =============================================================================

BEGIN;

-- 1) Garante coluna valor_pago em public.pedidos (numeric 12,2)
ALTER TABLE public.pedidos
  ADD COLUMN IF NOT EXISTS valor_pago numeric(12,2) NOT NULL DEFAULT 0;

-- 2) Garante coluna idempotency_key em public.movimentacoes_financeiras
ALTER TABLE public.movimentacoes_financeiras
  ADD COLUMN IF NOT EXISTS idempotency_key text;

-- Índice único parcial por (empresa_id, idempotency_key) para evitar duplicidade
CREATE UNIQUE INDEX IF NOT EXISTS idx_mov_fin_empresa_idempotency
  ON public.movimentacoes_financeiras (empresa_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;

-- 3) Atualiza CHECK constraint de status_pagamento (mantendo DEFAULT 'pendente')
DO $$
DECLARE
  v_constraint_name text;
BEGIN
  -- Remove apenas CHECK constraints que citam explicitamente status_pagamento
  FOR v_constraint_name IN
    SELECT con.conname
    FROM pg_constraint con
    JOIN pg_class rel ON rel.oid = con.conrelid
    JOIN pg_namespace nsp ON nsp.oid = rel.relnamespace
    WHERE nsp.nspname = 'public'
      AND rel.relname = 'pedidos'
      AND con.contype = 'c'
      AND pg_get_constraintdef(con.oid) ILIKE '%status_pagamento%'
  LOOP
    EXECUTE format('ALTER TABLE public.pedidos DROP CONSTRAINT IF EXISTS %I', v_constraint_name);
  END LOOP;

  ALTER TABLE public.pedidos
    ADD CONSTRAINT pedidos_status_pagamento_check
    CHECK (
      status_pagamento IN (
        'pendente',
        'parcial',
        'pago',
        'fiado',
        'estornado',
        'crediario',
        'aguardando',
        'cancelado',
        'faturado'
      )
    );
END $$;

-- Garante explicitamente que o DEFAULT permaneça 'pendente'
ALTER TABLE public.pedidos
  ALTER COLUMN status_pagamento SET DEFAULT 'pendente';

-- 4) Backfill seguro e global de valor_pago a partir de movimentacoes_financeiras
--    (calcula entradas líquidas = soma de entradas menos estornos dessas entradas por pedido e empresa)
WITH entradas_ativas AS (
  SELECT
    m.empresa_id,
    m.pedido_id,
    GREATEST(
      ROUND(
        COALESCE(
          SUM(
            CASE
              WHEN m.tipo = 'entrada' THEN m.valor
              WHEN m.tipo = 'estorno' AND m.estornado_de_id IS NOT NULL THEN
                CASE
                  WHEN EXISTS (
                    SELECT 1
                    FROM public.movimentacoes_financeiras orig
                    WHERE orig.id = m.estornado_de_id
                      AND orig.tipo = 'entrada'
                  ) THEN -m.valor
                  ELSE 0
                END
              ELSE 0
            END
          ),
          0
        )::numeric,
        2
      ),
      0
    ) AS pago_liquido
  FROM public.movimentacoes_financeiras m
  WHERE m.pedido_id IS NOT NULL
  GROUP BY m.empresa_id, m.pedido_id
)
UPDATE public.pedidos p
SET valor_pago = LEAST(
  GREATEST(ROUND(COALESCE(e.pago_liquido, 0)::numeric, 2), 0),
  GREATEST(ROUND(COALESCE(p.valor_total, 0)::numeric, 2), 0)
)
FROM entradas_ativas e
WHERE p.id = e.pedido_id
  AND p.empresa_id = e.empresa_id
  AND ROUND(COALESCE(p.valor_pago, 0)::numeric, 2) <> LEAST(
    GREATEST(ROUND(COALESCE(e.pago_liquido, 0)::numeric, 2), 0),
    GREATEST(ROUND(COALESCE(p.valor_total, 0)::numeric, 2), 0)
  );

-- 5) Saneamento global de pedidos legados com status_pagamento = 'faturado'
--    (mantém fiado para revenda/fiado, pago se quitado, parcial se parcialmente pago,
--     estornado se cancelado com histórico, senão pendente)
UPDATE public.pedidos p
SET status_pagamento = CASE
  WHEN p.status = 'cancelado' THEN
    CASE
      WHEN EXISTS (
        SELECT 1
        FROM public.movimentacoes_financeiras m
        WHERE m.pedido_id = p.id
          AND m.empresa_id = p.empresa_id
          AND m.tipo = 'estorno'
      ) THEN 'estornado'
      ELSE 'cancelado'
    END
  WHEN LOWER(COALESCE(p.forma_pagamento, '')) = 'fiado'
    OR EXISTS (
      SELECT 1
      FROM public.clientes c
      WHERE c.id = p.cliente_id
        AND c.empresa_id = p.empresa_id
        AND c.tipo_cliente = 'revenda'
    ) THEN 'fiado'
  WHEN COALESCE(p.valor_total, 0) > 0
    AND COALESCE(p.valor_pago, 0) >= COALESCE(p.valor_total, 0) - 0.01 THEN 'pago'
  WHEN COALESCE(p.valor_pago, 0) > 0.01 THEN 'parcial'
  ELSE 'pendente'
END
WHERE LOWER(COALESCE(p.status_pagamento, '')) = 'faturado';

-- 6) Saneamento global de pedidos cancelados que ainda constavam como 'pago'
UPDATE public.pedidos p
SET
  status_pagamento = CASE
    WHEN EXISTS (
      SELECT 1
      FROM public.movimentacoes_financeiras m
      WHERE m.pedido_id = p.id
        AND m.empresa_id = p.empresa_id
        AND m.tipo = 'estorno'
    ) THEN 'estornado'
    ELSE 'cancelado'
  END,
  valor_pago = 0
WHERE p.status = 'cancelado'
  AND LOWER(COALESCE(p.status_pagamento, '')) = 'pago';

COMMIT;
