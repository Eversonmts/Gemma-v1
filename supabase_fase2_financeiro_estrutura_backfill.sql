-- ============================================================================
-- GEMA — FASE 2: Estrutura Financeira Oficial (Mercadorias vs. Entregas),
-- Contas a Receber / Recebimentos Fiado, Views Canônicas e Backfill Seguro
-- ============================================================================
-- REGRAS DE SEGURANÇA E PRESERVAÇÃO DE HISTÓRICO:
-- 1. Execute APÓS supabase_fase1_auth_helpers.sql.
-- 2. NÃO apaga histórico e NÃO atribui conta padrão ('mercadorias') a lançamentos
--    antigos indefinidos ('Taxa / Imposto', 'Outros', etc. permanecem NULL).
-- 3. Backfill idempotente:
--    - 'Combustível', 'Manutenção', 'Uber', 'Frete', 'Motoboy' -> 'entregas'
--    - 'Embalagem', 'Insumos' -> 'mercadorias'
--    - Pedidos entregues e pagos -> gera entradas separadas (mercadorias + entregas)
--    - Fiado histórico -> popula financeiro_contas_receber e financeiro_recebimentos
--      a partir de pedidos fiado + revenda_pagamentos sem duplicar valores.
-- ============================================================================

BEGIN;

-- ----------------------------------------------------------------------------
-- 1. SNAPSHOT PRÉ-MIGRAÇÃO (para conferência automática ao final)
-- ----------------------------------------------------------------------------
CREATE TEMP TABLE _gema_pre_backfill_snapshot (
  chave text PRIMARY KEY,
  valor numeric(14,2) NOT NULL,
  qtd bigint NOT NULL
) ON COMMIT DROP;

INSERT INTO _gema_pre_backfill_snapshot (chave, valor, qtd)
SELECT
  'pedidos_entregues_pagos_total',
  COALESCE(SUM(COALESCE(valor_total, 0)), 0)::numeric(14,2),
  COUNT(*)
FROM public.pedidos
WHERE status = 'entregue'
  AND COALESCE(status_pagamento, 'pago') <> 'fiado'
  AND forma_pagamento <> 'fiado';

INSERT INTO _gema_pre_backfill_snapshot (chave, valor, qtd)
SELECT
  'mov_entradas_originais',
  COALESCE(SUM(COALESCE(valor, 0)), 0)::numeric(14,2),
  COUNT(*)
FROM public.movimentacoes_financeiras
WHERE tipo = 'entrada';

INSERT INTO _gema_pre_backfill_snapshot (chave, valor, qtd)
SELECT
  'mov_saidas_originais',
  COALESCE(SUM(COALESCE(valor, 0)), 0)::numeric(14,2),
  COUNT(*)
FROM public.movimentacoes_financeiras
WHERE tipo = 'saida';

INSERT INTO _gema_pre_backfill_snapshot (chave, valor, qtd)
SELECT
  'clientes_saldo_devedor_revenda',
  COALESCE(SUM(COALESCE(saldo_devedor, 0)), 0)::numeric(14,2),
  COUNT(*)
FROM public.clientes
WHERE tipo_cliente = 'revenda';

-- ----------------------------------------------------------------------------
-- 2. EVOLUÇÃO DAS TABELAS EXISTENTES
-- ----------------------------------------------------------------------------

-- 2.1 Pedidos: controle de conciliação e ciclo de estorno
ALTER TABLE public.pedidos
  ADD COLUMN IF NOT EXISTS financeiro_conciliado boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS financeiro_ciclo integer NOT NULL DEFAULT 0;

-- 2.2 Revenda pagamentos: detalhamento opcional mercadoria vs entrega
ALTER TABLE public.revenda_pagamentos
  ADD COLUMN IF NOT EXISTS valor_produtos numeric(12,2) NULL,
  ADD COLUMN IF NOT EXISTS taxa_entrega numeric(12,2) NULL,
  ADD COLUMN IF NOT EXISTS valor_mercadoria_quitado numeric(12,2) NULL,
  ADD COLUMN IF NOT EXISTS valor_entrega_quitado numeric(12,2) NULL,
  ADD COLUMN IF NOT EXISTS usuario_id uuid NULL REFERENCES public.usuarios_equipe(id) ON DELETE SET NULL;

-- 2.3 Contas a receber do Fiado (1 linha por pedido fiado)
CREATE TABLE IF NOT EXISTS public.financeiro_contas_receber (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  created_at timestamptz NOT NULL DEFAULT now(),
  pedido_id uuid NOT NULL UNIQUE REFERENCES public.pedidos(id) ON DELETE RESTRICT,
  cliente_id uuid NOT NULL REFERENCES public.clientes(id) ON DELETE RESTRICT,
  data_referencia date NOT NULL DEFAULT CURRENT_DATE,
  valor_mercadorias_original numeric(12,2) NOT NULL DEFAULT 0 CHECK (valor_mercadorias_original >= 0),
  valor_entrega_original numeric(12,2) NOT NULL DEFAULT 0 CHECK (valor_entrega_original >= 0),
  valor_total_original numeric(12,2) NOT NULL DEFAULT 0 CHECK (valor_total_original >= 0),
  valor_mercadorias_pago numeric(12,2) NOT NULL DEFAULT 0 CHECK (valor_mercadorias_pago >= 0),
  valor_entrega_pago numeric(12,2) NOT NULL DEFAULT 0 CHECK (valor_entrega_pago >= 0),
  valor_total_pago numeric(12,2) NOT NULL DEFAULT 0 CHECK (valor_total_pago >= 0),
  saldo_restante numeric(12,2) GENERATED ALWAYS AS (GREATEST(0, valor_total_original - valor_total_pago)) STORED,
  status text NOT NULL DEFAULT 'aberto' CHECK (status IN ('aberto', 'parcial', 'quitado', 'cancelado'))
);

CREATE INDEX IF NOT EXISTS ix_fin_cr_cliente_status
  ON public.financeiro_contas_receber (cliente_id, status, data_referencia ASC);

-- 2.4 Recebimentos de Fiado (histórico de baixas FIFO + rateio)
CREATE TABLE IF NOT EXISTS public.financeiro_recebimentos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  created_at timestamptz NOT NULL DEFAULT now(),
  cliente_id uuid NOT NULL REFERENCES public.clientes(id) ON DELETE RESTRICT,
  revenda_pagamento_id uuid NULL REFERENCES public.revenda_pagamentos(id) ON DELETE RESTRICT,
  valor numeric(12,2) NOT NULL CHECK (valor > 0),
  valor_mercadorias numeric(12,2) NOT NULL DEFAULT 0 CHECK (valor_mercadorias >= 0),
  valor_entrega numeric(12,2) NOT NULL DEFAULT 0 CHECK (valor_entrega >= 0),
  data_recebimento date NOT NULL DEFAULT CURRENT_DATE,
  observacao text NULL,
  alocacoes jsonb NOT NULL DEFAULT '[]'::jsonb,
  usuario_id uuid NULL REFERENCES public.usuarios_equipe(id) ON DELETE SET NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS ux_fin_rec_revenda_pag_id
  ON public.financeiro_recebimentos (revenda_pagamento_id)
  WHERE revenda_pagamento_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS ix_fin_rec_cliente_data
  ON public.financeiro_recebimentos (cliente_id, data_recebimento DESC);

-- 2.5 Movimentações financeiras: colunas de separação, rastreabilidade e estorno
-- ATENÇÃO: conta_financeira nasce NULL para que categorias legadas indefinidas
-- fiquem como "Aguardando classificação" e jamais caiam automaticamente em Mercadorias.
ALTER TABLE public.movimentacoes_financeiras
  ADD COLUMN IF NOT EXISTS conta_financeira text NULL,
  ADD COLUMN IF NOT EXISTS observacao text NULL,
  ADD COLUMN IF NOT EXISTS pedido_id uuid NULL REFERENCES public.pedidos(id) ON DELETE RESTRICT,
  ADD COLUMN IF NOT EXISTS recebimento_id uuid NULL REFERENCES public.financeiro_recebimentos(id) ON DELETE RESTRICT,
  ADD COLUMN IF NOT EXISTS revenda_pagamento_id uuid NULL REFERENCES public.revenda_pagamentos(id) ON DELETE RESTRICT,
  ADD COLUMN IF NOT EXISTS origem_lancamento text NOT NULL DEFAULT 'manual',
  ADD COLUMN IF NOT EXISTS estornado_de_id uuid NULL REFERENCES public.movimentacoes_financeiras(id) ON DELETE RESTRICT,
  ADD COLUMN IF NOT EXISTS idempotency_key text NULL,
  ADD COLUMN IF NOT EXISTS usuario_id uuid NULL REFERENCES public.usuarios_equipe(id) ON DELETE SET NULL;

ALTER TABLE public.movimentacoes_financeiras
  DROP CONSTRAINT IF EXISTS chk_mov_fin_conta_financeira;
ALTER TABLE public.movimentacoes_financeiras
  ADD CONSTRAINT chk_mov_fin_conta_financeira
  CHECK (conta_financeira IS NULL OR conta_financeira IN ('mercadorias', 'entregas'));

ALTER TABLE public.movimentacoes_financeiras
  DROP CONSTRAINT IF EXISTS chk_mov_fin_origem_lancamento;
ALTER TABLE public.movimentacoes_financeiras
  ADD CONSTRAINT chk_mov_fin_origem_lancamento
  CHECK (origem_lancamento IN (
    'manual',
    'pedido_mercadoria',
    'pedido_taxa_entrega',
    'pedido_custo_entrega',
    'fiado_mercadoria',
    'fiado_taxa_entrega',
    'estorno_receita_mercadoria',
    'estorno_receita_entrega',
    'estorno_custo_entrega',
    'estorno_manual'
  ));

CREATE UNIQUE INDEX IF NOT EXISTS ux_mov_fin_idempotency_key
  ON public.movimentacoes_financeiras (idempotency_key)
  WHERE idempotency_key IS NOT NULL;

CREATE INDEX IF NOT EXISTS ix_mov_fin_conta_data
  ON public.movimentacoes_financeiras (conta_financeira, data_movimentacao DESC);

CREATE INDEX IF NOT EXISTS ix_mov_fin_pedido_id
  ON public.movimentacoes_financeiras (pedido_id)
  WHERE pedido_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS ix_mov_fin_estornado_de_id
  ON public.movimentacoes_financeiras (estornado_de_id)
  WHERE estornado_de_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS ix_mov_fin_pendente_classificacao
  ON public.movimentacoes_financeiras (data_movimentacao DESC)
  WHERE conta_financeira IS NULL;

-- ----------------------------------------------------------------------------
-- 3. BACKFILL HISTÓRICO IDEMPOTENTE (SEM DUPLICIDADE E SEM SOBRESCRITA CEGA)
-- ----------------------------------------------------------------------------
DO $$
DECLARE
  v_ped RECORD;
  v_pag RECORD;
  v_open RECORD;
  v_restante numeric(12,2);
  v_aberto_merc numeric(12,2);
  v_aberto_ent numeric(12,2);
  v_aberto_tot numeric(12,2);
  v_aplicar numeric(12,2);
  v_pago_merc numeric(12,2);
  v_pago_ent numeric(12,2);
  v_total_merc numeric(12,2);
  v_total_ent numeric(12,2);
  v_aloc_json jsonb;
  v_rec_id uuid;
  v_mov_id uuid;
  v_data_mov text;
  v_new_status text;
BEGIN
  -- 3.1 Classificar despesas legadas inequívocas
  -- (NUNCA classificar Taxa / Imposto, Outros, Venda Avulsa, Ajuste de Caixa, Reembolso)
  UPDATE public.movimentacoes_financeiras
  SET conta_financeira = 'entregas'
  WHERE conta_financeira IS NULL
    AND origem_lancamento = 'manual'
    AND lower(btrim(COALESCE(categoria, ''))) IN (
      'combustível', 'combustivel',
      'manutenção', 'manutencao',
      'uber', 'motoboy', 'frete', 'uber / frete', 'entrega'
    );

  UPDATE public.movimentacoes_financeiras
  SET conta_financeira = 'mercadorias'
  WHERE conta_financeira IS NULL
    AND origem_lancamento = 'manual'
    AND lower(btrim(COALESCE(categoria, ''))) IN (
      'embalagem', 'embalagens', 'insumos'
    );

  -- 3.2 Backfill de pedidos antigos ENTREGUES e PAGOS (não fiado) -> split Mercadorias + Entregas
  FOR v_ped IN
    SELECT
      p.id,
      p.cliente_nome,
      COALESCE(p.valor_produtos, 0)::numeric(12,2) AS valor_produtos,
      COALESCE(p.taxa_entrega, 0)::numeric(12,2) AS taxa_entrega,
      COALESCE(NULLIF(btrim(p.data_entrega::text), ''), to_char(p.created_at AT TIME ZONE 'America/Sao_Paulo', 'YYYY-MM-DD')) AS data_ref,
      p.financeiro_ciclo
    FROM public.pedidos p
    WHERE p.status = 'entregue'
      AND COALESCE(p.status_pagamento, 'pago') <> 'fiado'
      AND p.forma_pagamento <> 'fiado'
      AND p.financeiro_conciliado IS FALSE
  LOOP
    IF v_ped.valor_produtos > 0 THEN
      INSERT INTO public.movimentacoes_financeiras (
        tipo, conta_financeira, categoria, descricao, valor, data_movimentacao,
        pedido_id, origem_lancamento, idempotency_key
      )
      VALUES (
        'entrada',
        'mercadorias',
        'Venda de Mercadorias',
        'Pedido #' || left(v_ped.id::text, 8) || ' - ' || COALESCE(v_ped.cliente_nome, 'Cliente'),
        v_ped.valor_produtos,
        v_ped.data_ref::date,
        v_ped.id,
        'pedido_mercadoria',
        'pedido:' || v_ped.id::text || ':v' || v_ped.financeiro_ciclo::text || ':mercadoria'
      )
      ON CONFLICT (idempotency_key) WHERE idempotency_key IS NOT NULL DO NOTHING;
    END IF;

    IF v_ped.taxa_entrega > 0 THEN
      INSERT INTO public.movimentacoes_financeiras (
        tipo, conta_financeira, categoria, descricao, valor, data_movimentacao,
        pedido_id, origem_lancamento, idempotency_key
      )
      VALUES (
        'entrada',
        'entregas',
        'Taxa de Entrega',
        'Entrega Pedido #' || left(v_ped.id::text, 8) || ' - ' || COALESCE(v_ped.cliente_nome, 'Cliente'),
        v_ped.taxa_entrega,
        v_ped.data_ref::date,
        v_ped.id,
        'pedido_taxa_entrega',
        'pedido:' || v_ped.id::text || ':v' || v_ped.financeiro_ciclo::text || ':entrega'
      )
      ON CONFLICT (idempotency_key) WHERE idempotency_key IS NOT NULL DO NOTHING;
    END IF;

    UPDATE public.pedidos
    SET financeiro_conciliado = true
    WHERE id = v_ped.id;
  END LOOP;

  -- 3.3 Popular financeiro_contas_receber para pedidos Fiado existentes (ativos ou entregues)
  INSERT INTO public.financeiro_contas_receber (
    pedido_id,
    cliente_id,
    data_referencia,
    valor_mercadorias_original,
    valor_entrega_original,
    valor_total_original,
    status
  )
  SELECT
    p.id,
    p.cliente_id,
    COALESCE(NULLIF(btrim(p.data_entrega::text), '')::date, (p.created_at AT TIME ZONE 'America/Sao_Paulo')::date, CURRENT_DATE),
    GREATEST(0, COALESCE(p.valor_produtos, 0))::numeric(12,2),
    GREATEST(0, COALESCE(p.taxa_entrega, 0))::numeric(12,2),
    GREATEST(0, COALESCE(p.valor_produtos, 0) + COALESCE(p.taxa_entrega, 0))::numeric(12,2),
    CASE WHEN p.status = 'cancelado' THEN 'cancelado' ELSE 'aberto' END
  FROM public.pedidos p
  WHERE p.cliente_id IS NOT NULL
    AND (COALESCE(p.status_pagamento, '') = 'fiado' OR p.forma_pagamento = 'fiado')
    AND NOT EXISTS (
      SELECT 1 FROM public.financeiro_contas_receber cr WHERE cr.pedido_id = p.id
    );

  -- Sincronizar colunas informativas em entrega_fiado legadas
  UPDATE public.revenda_pagamentos rp
  SET
    valor_produtos = COALESCE(p.valor_produtos, rp.valor, 0)::numeric(12,2),
    taxa_entrega = COALESCE(p.taxa_entrega, 0)::numeric(12,2)
  FROM public.pedidos p
  WHERE rp.pedido_id = p.id
    AND rp.tipo_lancamento = 'entrega_fiado'
    AND (rp.valor_produtos IS NULL OR rp.taxa_entrega IS NULL);

  -- 3.4 Backfill de pagamentos antigos de fiado (revenda_pagamentos.tipo_lancamento = 'pagamento')
  --     para financeiro_recebimentos + abatimento FIFO em financeiro_contas_receber + vínculo sem duplicar caixa
  FOR v_pag IN
    SELECT
      rp.id,
      rp.cliente_id,
      COALESCE(rp.valor, 0)::numeric(12,2) AS valor,
      COALESCE(rp.data_pagamento::text, to_char(rp.created_at AT TIME ZONE 'America/Sao_Paulo', 'YYYY-MM-DD')) AS data_pag,
      rp.observacoes,
      rp.created_at,
      c.nome AS cliente_nome
    FROM public.revenda_pagamentos rp
    JOIN public.clientes c ON c.id = rp.cliente_id
    WHERE rp.tipo_lancamento = 'pagamento'
      AND rp.valor > 0
      AND NOT EXISTS (
        SELECT 1 FROM public.financeiro_recebimentos fr WHERE fr.revenda_pagamento_id = rp.id
      )
    ORDER BY rp.created_at ASC, rp.id ASC
  LOOP
    v_restante := v_pag.valor;
    v_total_merc := 0;
    v_total_ent := 0;
    v_aloc_json := '[]'::jsonb;

    FOR v_open IN
      SELECT
        cr.id,
        cr.pedido_id,
        GREATEST(0, cr.valor_mercadorias_original - cr.valor_mercadorias_pago) AS aberto_merc,
        GREATEST(0, cr.valor_entrega_original - cr.valor_entrega_pago) AS aberto_ent
      FROM public.financeiro_contas_receber cr
      WHERE cr.cliente_id = v_pag.cliente_id
        AND cr.status IN ('aberto', 'parcial')
        AND (cr.valor_total_original - cr.valor_total_pago) > 0
      ORDER BY cr.data_referencia ASC, cr.created_at ASC, cr.id ASC
    LOOP
      EXIT WHEN v_restante <= 0;

      v_aberto_merc := v_open.aberto_merc;
      v_aberto_ent  := v_open.aberto_ent;
      v_aberto_tot  := v_aberto_merc + v_aberto_ent;
      CONTINUE WHEN v_aberto_tot <= 0;

      v_aplicar := LEAST(v_restante, v_aberto_tot);

      IF v_aplicar >= v_aberto_tot THEN
        v_pago_merc := v_aberto_merc;
        v_pago_ent  := v_aberto_ent;
      ELSE
        v_pago_merc := LEAST(v_aberto_merc, ROUND(v_aplicar * (v_aberto_merc / v_aberto_tot), 2));
        v_pago_ent  := LEAST(v_aberto_ent, ROUND(v_aplicar - v_pago_merc, 2));
        IF (v_pago_merc + v_pago_ent) <> v_aplicar THEN
          v_pago_merc := ROUND(v_aplicar - v_pago_ent, 2);
        END IF;
      END IF;

      UPDATE public.financeiro_contas_receber
      SET
        valor_mercadorias_pago = valor_mercadorias_pago + v_pago_merc,
        valor_entrega_pago = valor_entrega_pago + v_pago_ent,
        valor_total_pago = valor_total_pago + v_aplicar,
        status = CASE
          WHEN (valor_total_pago + v_aplicar) >= valor_total_original THEN 'quitado'
          ELSE 'parcial'
        END
      WHERE id = v_open.id;

      v_aloc_json := v_aloc_json || jsonb_build_array(
        jsonb_build_object(
          'pedido_id', v_open.pedido_id,
          'valor_mercadorias', v_pago_merc,
          'valor_entrega', v_pago_ent,
          'valor_total', v_aplicar
        )
      );

      v_total_merc := v_total_merc + v_pago_merc;
      v_total_ent  := v_total_ent  + v_pago_ent;
      v_restante   := ROUND(v_restante - v_aplicar, 2);
    END LOOP;

    -- Eventual resíduo acima de contas cadastradas vai para Mercadorias
    IF v_restante > 0 THEN
      v_total_merc := v_total_merc + v_restante;
      v_restante := 0;
    END IF;

    INSERT INTO public.financeiro_recebimentos (
      cliente_id, revenda_pagamento_id, valor, valor_mercadorias, valor_entrega,
      data_recebimento, observacao, alocacoes
    )
    VALUES (
      v_pag.cliente_id,
      v_pag.id,
      v_pag.valor,
      v_total_merc,
      v_total_ent,
      v_pag.data_pag::date,
      v_pag.observacoes,
      v_aloc_json
    )
    RETURNING id INTO v_rec_id;

    UPDATE public.revenda_pagamentos
    SET
      valor_mercadoria_quitado = v_total_merc,
      valor_entrega_quitado = v_total_ent
    WHERE id = v_pag.id;

    -- Vincular/classificar o lançamento legado 'Recebimento Fiado' sem duplicar entrada
    SELECT m.id, COALESCE(m.data_movimentacao::text, v_pag.data_pag)
    INTO v_mov_id, v_data_mov
    FROM public.movimentacoes_financeiras m
    WHERE m.tipo = 'entrada'
      AND m.conta_financeira IS NULL
      AND m.revenda_pagamento_id IS NULL
      AND lower(btrim(COALESCE(m.categoria, ''))) = 'recebimento fiado'
      AND m.valor = v_pag.valor
      AND m.descricao ILIKE '%' || v_pag.cliente_nome || '%'
    ORDER BY abs(extract(epoch FROM (m.created_at - v_pag.created_at))) ASC
    LIMIT 1;

    IF v_mov_id IS NOT NULL THEN
      IF v_total_ent = 0 THEN
        UPDATE public.movimentacoes_financeiras
        SET
          conta_financeira = 'mercadorias',
          recebimento_id = v_rec_id,
          revenda_pagamento_id = v_pag.id,
          origem_lancamento = 'fiado_mercadoria',
          idempotency_key = 'fiado_pag:' || v_pag.id::text || ':mercadoria'
        WHERE id = v_mov_id;
      ELSIF v_total_merc = 0 THEN
        UPDATE public.movimentacoes_financeiras
        SET
          conta_financeira = 'entregas',
          recebimento_id = v_rec_id,
          revenda_pagamento_id = v_pag.id,
          origem_lancamento = 'fiado_taxa_entrega',
          idempotency_key = 'fiado_pag:' || v_pag.id::text || ':entrega'
        WHERE id = v_mov_id;
      ELSE
        UPDATE public.movimentacoes_financeiras
        SET
          conta_financeira = 'mercadorias',
          valor = v_total_merc,
          descricao = descricao || ' [Mercadorias - Orig. R$ ' || replace(v_pag.valor::text, '.', ',') || ']',
          recebimento_id = v_rec_id,
          revenda_pagamento_id = v_pag.id,
          origem_lancamento = 'fiado_mercadoria',
          idempotency_key = 'fiado_pag:' || v_pag.id::text || ':mercadoria'
        WHERE id = v_mov_id;

        INSERT INTO public.movimentacoes_financeiras (
          tipo, conta_financeira, categoria, descricao, valor, data_movimentacao,
          recebimento_id, revenda_pagamento_id, origem_lancamento, idempotency_key
        )
        VALUES (
          'entrada',
          'entregas',
          'Recebimento Fiado (Entrega)',
          'Abatimento Fiado (Entregas) - ' || v_pag.cliente_nome,
          v_total_ent,
          v_data_mov::date,
          v_rec_id,
          v_pag.id,
          'fiado_taxa_entrega',
          'fiado_pag:' || v_pag.id::text || ':entrega'
        )
        ON CONFLICT (idempotency_key) WHERE idempotency_key IS NOT NULL DO NOTHING;
      END IF;
    END IF;
  END LOOP;
END $$;

-- ----------------------------------------------------------------------------
-- 4. VIEWS OFICIAIS DO MÓDULO FINANCEIRO
-- ----------------------------------------------------------------------------

-- 4.1 financeiro_extrato: extrato unificado com contexto de pedido, usuário e estorno
CREATE OR REPLACE VIEW public.financeiro_extrato
WITH (security_invoker = true) AS
SELECT
  m.id,
  m.created_at,
  m.tipo,
  m.conta_financeira,
  m.categoria,
  m.descricao,
  m.observacao,
  m.valor::numeric(12,2) AS valor,
  m.data_movimentacao,
  m.origem_lancamento,
  m.pedido_id,
  m.recebimento_id,
  m.revenda_pagamento_id,
  m.estornado_de_id,
  m.idempotency_key,
  m.usuario_id,
  u.nome AS usuario_nome,
  p.cliente_nome AS pedido_cliente_nome,
  p.data_entrega AS pedido_data_entrega,
  (m.estornado_de_id IS NOT NULL) AS eh_estorno,
  EXISTS (
    SELECT 1
    FROM public.movimentacoes_financeiras e
    WHERE e.estornado_de_id = m.id
  ) AS ja_estornado
FROM public.movimentacoes_financeiras m
LEFT JOIN public.usuarios_equipe u ON u.id = m.usuario_id
LEFT JOIN public.pedidos p ON p.id = m.pedido_id;

-- 4.2 financeiro_saldos_fiado: posição em aberto por revendedor
CREATE OR REPLACE VIEW public.financeiro_saldos_fiado
WITH (security_invoker = true) AS
SELECT
  c.id AS cliente_id,
  c.nome AS cliente_nome,
  c.telefone,
  c.data_ultima_entrega,
  COUNT(cr.id) FILTER (WHERE cr.status IN ('aberto', 'parcial') AND cr.saldo_restante > 0) AS qtd_pedidos_abertos,
  COALESCE(SUM(cr.valor_total_original) FILTER (WHERE cr.status <> 'cancelado'), 0)::numeric(12,2) AS valor_original,
  COALESCE(SUM(cr.valor_total_pago) FILTER (WHERE cr.status <> 'cancelado'), 0)::numeric(12,2) AS valor_recebido,
  GREATEST(
    COALESCE(SUM(cr.saldo_restante) FILTER (WHERE cr.status IN ('aberto', 'parcial')), 0),
    CASE WHEN COUNT(cr.id) = 0 THEN COALESCE(c.saldo_devedor, 0) ELSE 0 END
  )::numeric(12,2) AS saldo_restante,
  COALESCE(SUM(GREATEST(0, cr.valor_mercadorias_original - cr.valor_mercadorias_pago)) FILTER (WHERE cr.status IN ('aberto', 'parcial')), 0)::numeric(12,2) AS mercadorias_restante,
  COALESCE(SUM(GREATEST(0, cr.valor_entrega_original - cr.valor_entrega_pago)) FILTER (WHERE cr.status IN ('aberto', 'parcial')), 0)::numeric(12,2) AS entregas_restante,
  MIN(cr.data_referencia) FILTER (WHERE cr.status IN ('aberto', 'parcial') AND cr.saldo_restante > 0) AS data_pedido_mais_antigo
FROM public.clientes c
LEFT JOIN public.financeiro_contas_receber cr ON cr.cliente_id = c.id
WHERE c.tipo_cliente = 'revenda'
GROUP BY c.id, c.nome, c.telefone, c.data_ultima_entrega, c.saldo_devedor;

-- 4.3 financeiro_saldos: saldos independentes (Mercadorias, Entregas, A Receber e Pendentes)
CREATE OR REPLACE VIEW public.financeiro_saldos
WITH (security_invoker = true) AS
WITH mov_agg AS (
  SELECT
    COALESCE(SUM(valor) FILTER (WHERE conta_financeira = 'mercadorias' AND tipo = 'entrada'), 0)::numeric(12,2) AS receitas_mercadorias,
    COALESCE(SUM(valor) FILTER (WHERE conta_financeira = 'mercadorias' AND tipo = 'saida'), 0)::numeric(12,2) AS despesas_mercadorias,
    COALESCE(SUM(valor) FILTER (WHERE conta_financeira = 'entregas' AND tipo = 'entrada'), 0)::numeric(12,2) AS receitas_entregas,
    COALESCE(SUM(valor) FILTER (WHERE conta_financeira = 'entregas' AND tipo = 'saida'), 0)::numeric(12,2) AS despesas_entregas,
    COALESCE(SUM(CASE WHEN tipo = 'entrada' THEN valor ELSE -valor END) FILTER (WHERE conta_financeira IS NULL), 0)::numeric(12,2) AS total_pendente_classificacao,
    COUNT(*) FILTER (WHERE conta_financeira IS NULL) AS qtd_pendente_classificacao
  FROM public.movimentacoes_financeiras
),
fiado_agg AS (
  SELECT COALESCE(SUM(saldo_restante), 0)::numeric(12,2) AS total_a_receber
  FROM public.financeiro_saldos_fiado
)
SELECT
  m.receitas_mercadorias,
  m.despesas_mercadorias,
  (m.receitas_mercadorias - m.despesas_mercadorias)::numeric(12,2) AS saldo_mercadorias,
  m.receitas_entregas,
  m.despesas_entregas,
  (m.receitas_entregas - m.despesas_entregas)::numeric(12,2) AS saldo_entregas,
  ((m.receitas_mercadorias - m.despesas_mercadorias) + (m.receitas_entregas - m.despesas_entregas))::numeric(12,2) AS resultado_total,
  f.total_a_receber,
  m.total_pendente_classificacao,
  m.qtd_pendente_classificacao
FROM mov_agg m
CROSS JOIN fiado_agg f;

-- 4.4 financeiro_resultado_entregas: resultado operacional por pedido (taxa cobrada - custo direto)
CREATE OR REPLACE VIEW public.financeiro_resultado_entregas
WITH (security_invoker = true) AS
SELECT
  p.id AS pedido_id,
  p.created_at,
  p.data_entrega,
  p.cliente_id,
  p.cliente_nome,
  p.status,
  p.forma_pagamento,
  p.status_pagamento,
  p.vendedor_id,
  p.financeiro_conciliado,
  COALESCE(p.valor_produtos, 0)::numeric(12,2) AS valor_produtos,
  COALESCE(p.taxa_entrega, 0)::numeric(12,2) AS taxa_entrega_cobrada,
  COALESCE(p.valor_total, 0)::numeric(12,2) AS valor_total_pago,
  COALESCE(custo.custo_real, 0)::numeric(12,2) AS custo_real_entrega,
  (COALESCE(p.taxa_entrega, 0) - COALESCE(custo.custo_real, 0))::numeric(12,2) AS resultado_entrega
FROM public.pedidos p
LEFT JOIN (
  -- Soma EXCLUSIVAMENTE despesas diretas de entrega vinculadas ao pedido e estornos
  -- dessas despesas. Estornos de receita de entrega ficam fora para não distorcer custo.
  SELECT
    m.pedido_id,
    COALESCE(SUM(
      CASE
        WHEN m.origem_lancamento = 'pedido_custo_entrega' AND m.tipo = 'saida' THEN m.valor
        WHEN m.origem_lancamento = 'manual' AND m.tipo = 'saida' AND m.conta_financeira = 'entregas' THEN m.valor
        WHEN m.origem_lancamento = 'estorno_custo_entrega' AND m.tipo = 'entrada' THEN -m.valor
        ELSE 0
      END
    ), 0) AS custo_real
  FROM public.movimentacoes_financeiras m
  WHERE m.pedido_id IS NOT NULL
    AND m.conta_financeira = 'entregas'
    AND m.origem_lancamento IN ('pedido_custo_entrega', 'estorno_custo_entrega', 'manual')
  GROUP BY m.pedido_id
) custo ON custo.pedido_id = p.id;

-- ----------------------------------------------------------------------------
-- 5. CONFERÊNCIA ANTES vs. DEPOIS DO BACKFILL
-- ----------------------------------------------------------------------------
SELECT
  '1_receita_pedidos_entregues_pagos' AS conferencia,
  (SELECT valor FROM _gema_pre_backfill_snapshot WHERE chave = 'pedidos_entregues_pagos_total') AS esperado_antes,
  (
    SELECT COALESCE(SUM(valor), 0)::numeric(14,2)
    FROM public.movimentacoes_financeiras
    WHERE origem_lancamento IN ('pedido_mercadoria', 'pedido_taxa_entrega')
  ) AS gerado_depois,
  (
    (SELECT valor FROM _gema_pre_backfill_snapshot WHERE chave = 'pedidos_entregues_pagos_total')
    - (SELECT COALESCE(SUM(valor), 0)::numeric(14,2) FROM public.movimentacoes_financeiras WHERE origem_lancamento IN ('pedido_mercadoria', 'pedido_taxa_entrega'))
  ) AS diferenca

UNION ALL

SELECT
  '2_saidas_preservadas' AS conferencia,
  (SELECT valor FROM _gema_pre_backfill_snapshot WHERE chave = 'mov_saidas_originais') AS esperado_antes,
  (SELECT COALESCE(SUM(valor), 0)::numeric(14,2) FROM public.movimentacoes_financeiras WHERE tipo = 'saida') AS gerado_depois,
  (
    (SELECT valor FROM _gema_pre_backfill_snapshot WHERE chave = 'mov_saidas_originais')
    - (SELECT COALESCE(SUM(valor), 0)::numeric(14,2) FROM public.movimentacoes_financeiras WHERE tipo = 'saida')
  ) AS diferenca;

SELECT * FROM public.financeiro_saldos;

COMMIT;
