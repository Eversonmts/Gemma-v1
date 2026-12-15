-- ============================================================================
-- GEMA — FASE 5: Integração Definitiva e Atômica de Pedidos com o Financeiro
-- ============================================================================
-- Execute este script no Supabase SQL Editor após as Fases 1, 2, 3 e 4.
-- É idempotente: pode ser re-executado com segurança sem duplicar lançamentos.
--
-- O que este script garante:
-- 1. Colunas valor_pago e saldo_pendente em public.pedidos + suporte a 'parcial'.
-- 2. Trigger que impede que qualquer pedido entre em status 'entregue' sem
--    conciliação financeira atômica via RPC.
-- 3. RPC transacional pedido_concluir_com_financeiro(...) com:
--    - Validação estrita de autenticação (auth.uid()) e autorização.
--    - Bloqueio de linha (FOR UPDATE) e proteção contra cliques duplicados.
--    - Modo 'total': registra valor_produtos em mercadorias e taxa_entrega em
--      entregas (nunca valor_total como 3ª receita) + custo real opcional.
--    - Modo 'fiado': zero entrada no caixa, cria/atualiza contas a receber
--      separadas (mercadorias + entregas) e saldo devedor sem duplicar dívida.
--    - Modo 'parcial': registra apenas o valor efetivamente pago em caixa
--      (rateado proporcionalmente), marca status_pagamento = 'parcial', controla
--      valor_pago / saldo_pendente e registra o restante em contas a receber.
-- 4. Atualização de financeiro_registrar_pedido, financeiro_receber_fiado e
--    financeiro_estornar_pedido para manter pedidos e financeiro sempre em sync.
-- ============================================================================

BEGIN;

-- ----------------------------------------------------------------------------
-- 1. EVOLUÇÃO SEGURA DA TABELA PUBLIC.PEDIDOS
-- ----------------------------------------------------------------------------
ALTER TABLE public.pedidos
  ADD COLUMN IF NOT EXISTS valor_pago numeric(12,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS saldo_pendente numeric(12,2) NOT NULL DEFAULT 0;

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
    CHECK (status_pagamento IS NULL OR status_pagamento IN ('pago', 'parcial', 'fiado'));
END $$;

-- Backfill seguro de valor_pago e saldo_pendente sem alterar saldos existentes
UPDATE public.pedidos p
SET
  valor_pago = LEAST(GREATEST(0, COALESCE(p.valor_total, 0)), COALESCE(cr.valor_total_pago, 0)),
  saldo_pendente = GREATEST(
    0,
    ROUND(
      COALESCE(p.valor_total, 0) - LEAST(GREATEST(0, COALESCE(p.valor_total, 0)), COALESCE(cr.valor_total_pago, 0)),
      2
    )
  ),
  status_pagamento = CASE
    WHEN cr.status = 'quitado' THEN 'pago'
    WHEN cr.status = 'parcial' THEN 'parcial'
    ELSE COALESCE(NULLIF(p.status_pagamento, ''), 'fiado')
  END
FROM public.financeiro_contas_receber cr
WHERE cr.pedido_id = p.id
  AND cr.status <> 'cancelado'
  AND p.status <> 'cancelado';

UPDATE public.pedidos p
SET
  valor_pago = CASE
    WHEN p.status = 'cancelado' THEN 0
    WHEN COALESCE(p.status_pagamento, '') = 'fiado' OR p.forma_pagamento = 'fiado' THEN 0
    WHEN p.status = 'entregue' THEN GREATEST(0, COALESCE(p.valor_total, 0))
    ELSE 0
  END,
  saldo_pendente = CASE
    WHEN p.status = 'cancelado' THEN 0
    WHEN COALESCE(p.status_pagamento, '') = 'fiado' OR p.forma_pagamento = 'fiado' THEN GREATEST(0, COALESCE(p.valor_total, 0))
    WHEN p.status = 'entregue' THEN 0
    ELSE GREATEST(0, COALESCE(p.valor_total, 0))
  END
WHERE NOT EXISTS (
  SELECT 1
  FROM public.financeiro_contas_receber cr
  WHERE cr.pedido_id = p.id
    AND cr.status <> 'cancelado'
);

-- ----------------------------------------------------------------------------
-- 2. TRIGGER DE INTEGRIDADE ATÔMICA NA TRANSIÇÃO PARA 'ENTREGUE'
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_pedidos_exige_conciliacao_entrega()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF (TG_OP = 'INSERT' OR OLD.status IS DISTINCT FROM 'entregue')
     AND NEW.status = 'entregue'
     AND COALESCE(NEW.financeiro_conciliado, false) = false THEN
    IF COALESCE(pg_catalog.current_setting('gema.concluindo_pedido', true), '') <> 'on' THEN
      RAISE EXCEPTION 'Um pedido só pode ser concluído como "entregue" através da rotina atômica pedido_concluir_com_financeiro().';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_pedidos_exige_conciliacao_entrega ON public.pedidos;
CREATE TRIGGER trg_pedidos_exige_conciliacao_entrega
  BEFORE INSERT OR UPDATE ON public.pedidos
  FOR EACH ROW
  EXECUTE FUNCTION public.fn_pedidos_exige_conciliacao_entrega();

-- ----------------------------------------------------------------------------
-- 3. HARDENING DE AUTORIZAÇÃO EM FINANCEIRO_PODE_OPERAR()
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.financeiro_pode_operar()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT auth.uid() IS NOT NULL
    AND (public.is_admin() OR public.has_permission('lancar_despesas'));
$$;

-- ----------------------------------------------------------------------------
-- 4. RPC TRANSACIONAL OFICIAL: CONCLUIR PEDIDO COM INTEGRAÇÃO FINANCEIRA
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.pedido_concluir_com_financeiro(
  p_pedido_id uuid,
  p_modo_pagamento text DEFAULT NULL,
  p_forma_pagamento text DEFAULT NULL,
  p_valor_pago numeric DEFAULT NULL,
  p_custo_entrega numeric DEFAULT 0,
  p_custo_categoria text DEFAULT 'Uber / Frete',
  p_custo_idempotency_key text DEFAULT NULL,
  p_idempotency_key text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user_id uuid;
  v_user_nome text;
  v_ped public.pedidos%ROWTYPE;
  v_cli public.clientes%ROWTYPE;
  v_cr public.financeiro_contas_receber%ROWTYPE;
  v_old_status text;
  v_modo text;
  v_forma text;
  v_status_pag text;
  v_data_ref date;
  v_val_merc numeric(12,2);
  v_val_ent numeric(12,2);
  v_val_total numeric(12,2);
  v_pago numeric(12,2) := 0;
  v_pendente numeric(12,2) := 0;
  v_pago_merc numeric(12,2) := 0;
  v_pago_ent numeric(12,2) := 0;
  v_custo numeric(12,2) := 0;
  v_custo_cat text;
  v_custo_idem text;
  v_existing_fiado_sum numeric(12,2) := 0;
  v_existing_fiado_count integer := 0;
  v_rev_pag_id uuid;
  v_rec_id uuid;
  v_aloc_json jsonb;
  v_detalhes_auditoria text;
BEGIN
  -- 4.1 Autenticação e vínculo ativo na equipe
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Usuário não autenticado.';
  END IF;

  v_user_id := public.current_equipe_id();
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Seu usuário autenticado não possui perfil ativo na equipe.';
  END IF;

  IF NOT (
    public.is_admin()
    OR public.has_permission('mudar_status_entrega')
    OR public.financeiro_pode_operar()
  ) THEN
    RAISE EXCEPTION 'Sem permissão para concluir pedidos e atualizar o financeiro.';
  END IF;

  v_custo := ROUND(COALESCE(p_custo_entrega, 0), 2);
  IF v_custo < 0 THEN
    RAISE EXCEPTION 'O custo da entrega não pode ser negativo.';
  END IF;
  IF v_custo > 0 AND NOT public.financeiro_pode_operar() THEN
    RAISE EXCEPTION 'Sem permissão para registrar custo real da entrega no financeiro.';
  END IF;

  -- 4.2 Lock exclusivo do pedido para evitar race condition / cliques repetidos
  SELECT * INTO v_ped
  FROM public.pedidos
  WHERE id = p_pedido_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Pedido % não encontrado.', p_pedido_id;
  END IF;

  IF v_ped.status = 'cancelado' THEN
    RAISE EXCEPTION 'Pedido cancelado não pode ser concluído. Reative o pedido antes de concluir a entrega.';
  END IF;

  v_old_status := v_ped.status;

  v_val_merc := ROUND(COALESCE(v_ped.valor_produtos, 0), 2);
  v_val_ent  := ROUND(COALESCE(v_ped.taxa_entrega, 0), 2);
  v_val_total := ROUND(COALESCE(v_ped.valor_total, 0), 2);

  IF v_val_merc < 0 OR v_val_ent < 0 OR v_val_total < 0 THEN
    RAISE EXCEPTION 'Valores negativos inválidos no pedido.';
  END IF;

  IF ABS(v_val_total - ROUND(v_val_merc + v_val_ent, 2)) > 0.01 THEN
    RAISE EXCEPTION 'Inconsistência no pedido: valor_total (%) difere da soma valor_produtos (%) + taxa_entrega (%).',
      v_val_total, v_val_merc, v_val_ent;
  END IF;

  v_data_ref := COALESCE(
    NULLIF(pg_catalog.btrim(v_ped.data_entrega::text), '')::date,
    (v_ped.created_at AT TIME ZONE 'America/Sao_Paulo')::date,
    CURRENT_DATE
  );

  v_custo_cat := COALESCE(NULLIF(pg_catalog.btrim(COALESCE(p_custo_categoria, '')), ''), 'Uber / Frete');
  v_custo_idem := COALESCE(
    NULLIF(pg_catalog.btrim(COALESCE(p_custo_idempotency_key, '')), ''),
    'pedido:' || v_ped.id::text || ':v' || v_ped.financeiro_ciclo::text || ':custo_entrega'
  );

  -- 4.3 Idempotência absoluta: pedido já entregue e conciliado nunca duplica receitas/dívidas
  IF v_ped.status = 'entregue' AND v_ped.financeiro_conciliado IS TRUE THEN
    IF v_custo > 0 THEN
      INSERT INTO public.movimentacoes_financeiras (
        tipo, conta_financeira, categoria, descricao, valor, data_movimentacao,
        pedido_id, origem_lancamento, idempotency_key, usuario_id
      )
      VALUES (
        'saida',
        'entregas',
        v_custo_cat,
        'Custo entrega Pedido #' || left(v_ped.id::text, 8) || ' - ' || COALESCE(v_ped.cliente_nome, 'Cliente'),
        v_custo,
        v_data_ref,
        v_ped.id,
        'pedido_custo_entrega',
        v_custo_idem,
        v_user_id
      )
      ON CONFLICT (idempotency_key) WHERE idempotency_key IS NOT NULL DO NOTHING;
    END IF;

    RETURN jsonb_build_object(
      'ok', true,
      'already_reconciled', true,
      'idempotent_hit', true,
      'pedido_id', v_ped.id,
      'modo', COALESCE(v_ped.status_pagamento, 'pago'),
      'forma_pagamento', v_ped.forma_pagamento,
      'status_pagamento', COALESCE(v_ped.status_pagamento, 'pago'),
      'valor_total', v_val_total,
      'valor_pago', COALESCE(v_ped.valor_pago, 0),
      'saldo_pendente', COALESCE(v_ped.saldo_pendente, 0)
    );
  END IF;

  -- 4.4 Determinar modo de pagamento e validar consistência
  v_modo := pg_catalog.lower(pg_catalog.btrim(COALESCE(p_modo_pagamento, '')));
  IF v_modo = '' THEN
    IF COALESCE(v_ped.status_pagamento, '') = 'parcial' THEN
      v_modo := 'parcial';
    ELSIF COALESCE(v_ped.status_pagamento, '') = 'fiado' OR v_ped.forma_pagamento = 'fiado' THEN
      v_modo := 'fiado';
    ELSE
      v_modo := 'total';
    END IF;
  ELSIF v_modo = 'pago' THEN
    v_modo := 'total';
  END IF;

  IF v_modo NOT IN ('total', 'fiado', 'parcial') THEN
    RAISE EXCEPTION 'Modo de pagamento inválido: "%". Utilize "total", "fiado" ou "parcial".', p_modo_pagamento;
  END IF;

  v_forma := pg_catalog.lower(pg_catalog.btrim(COALESCE(NULLIF(p_forma_pagamento, ''), v_ped.forma_pagamento, 'pix')));
  IF v_forma NOT IN ('pix', 'dinheiro', 'cartao', 'fiado') THEN
    RAISE EXCEPTION 'Forma de pagamento inválida: "%".', v_forma;
  END IF;

  IF v_modo = 'fiado' THEN
    v_forma := 'fiado';
  ELSIF v_forma = 'fiado' THEN
    v_forma := 'pix';
  END IF;

  -- 4.5 Lock de cliente e conta a receber vinculada (se houver)
  IF v_ped.cliente_id IS NOT NULL THEN
    SELECT * INTO v_cli
    FROM public.clientes
    WHERE id = v_ped.cliente_id
    FOR UPDATE;
  END IF;

  SELECT * INTO v_cr
  FROM public.financeiro_contas_receber
  WHERE pedido_id = v_ped.id
  FOR UPDATE;

  IF FOUND AND COALESCE(v_cr.valor_total_pago, 0) > 0 AND v_cr.status <> 'cancelado' THEN
    RAISE EXCEPTION 'Este pedido já possui R$ % recebidos em contas a receber. Utilize a carteira do cliente ou estorne o recebimento antes de reconcluir.',
      v_cr.valor_total_pago;
  END IF;

  SELECT
    COALESCE(SUM(valor), 0)::numeric(12,2),
    COUNT(*)
  INTO v_existing_fiado_sum, v_existing_fiado_count
  FROM public.revenda_pagamentos
  WHERE pedido_id = v_ped.id
    AND tipo_lancamento = 'entrega_fiado';

  -- 4.6 Regras por modo de conclusão
  IF v_modo = 'total' THEN
    -- ------------------------------------------------------------------------
    -- MODO TOTALMENTE PAGO:
    -- - valor_produtos -> entrada em 'mercadorias'
    -- - taxa_entrega   -> entrada em 'entregas'
    -- - Nunca lança valor_total como terceira receita.
    -- ------------------------------------------------------------------------
    v_pago := v_val_total;
    v_pendente := 0;
    v_status_pag := 'pago';

    -- Se o pedido nasceu como fiado mas foi quitado integralmente na entrega,
    -- remove a dívida pendente registrada na criação sem duplicar saldo.
    IF v_existing_fiado_count > 0 AND v_ped.cliente_id IS NOT NULL THEN
      DELETE FROM public.revenda_pagamentos
      WHERE pedido_id = v_ped.id
        AND tipo_lancamento = 'entrega_fiado';

      UPDATE public.clientes
      SET saldo_devedor = GREATEST(0, ROUND(COALESCE(saldo_devedor, 0) - v_existing_fiado_sum, 2))
      WHERE id = v_ped.cliente_id;
    END IF;

    IF v_cr.id IS NOT NULL AND COALESCE(v_cr.valor_total_pago, 0) = 0 THEN
      UPDATE public.financeiro_contas_receber
      SET status = 'cancelado'
      WHERE id = v_cr.id;
    END IF;

    IF v_val_merc > 0 THEN
      INSERT INTO public.movimentacoes_financeiras (
        tipo, conta_financeira, categoria, descricao, valor, data_movimentacao,
        pedido_id, origem_lancamento, idempotency_key, usuario_id
      )
      VALUES (
        'entrada',
        'mercadorias',
        'Venda de Mercadorias',
        'Pedido #' || left(v_ped.id::text, 8) || ' - ' || COALESCE(v_ped.cliente_nome, 'Cliente'),
        v_val_merc,
        v_data_ref,
        v_ped.id,
        'pedido_mercadoria',
        'pedido:' || v_ped.id::text || ':v' || v_ped.financeiro_ciclo::text || ':mercadoria',
        v_user_id
      )
      ON CONFLICT (idempotency_key) WHERE idempotency_key IS NOT NULL DO NOTHING;
    END IF;

    IF v_val_ent > 0 THEN
      INSERT INTO public.movimentacoes_financeiras (
        tipo, conta_financeira, categoria, descricao, valor, data_movimentacao,
        pedido_id, origem_lancamento, idempotency_key, usuario_id
      )
      VALUES (
        'entrada',
        'entregas',
        'Taxa de Entrega',
        'Entrega Pedido #' || left(v_ped.id::text, 8) || ' - ' || COALESCE(v_ped.cliente_nome, 'Cliente'),
        v_val_ent,
        v_data_ref,
        v_ped.id,
        'pedido_taxa_entrega',
        'pedido:' || v_ped.id::text || ':v' || v_ped.financeiro_ciclo::text || ':entrega',
        v_user_id
      )
      ON CONFLICT (idempotency_key) WHERE idempotency_key IS NOT NULL DO NOTHING;
    END IF;

    v_detalhes_auditoria := 'Status: ' || v_old_status || ' -> entregue | Pagamento: Totalmente Pago (' || upper(v_forma) || ')';

  ELSIF v_modo = 'fiado' THEN
    -- ------------------------------------------------------------------------
    -- MODO FIADO (REVENDA):
    -- - Zero entrada de caixa em movimentacoes_financeiras
    -- - Cria/atualiza contas a receber com componentes separados
    -- - Atualiza saldo devedor e data_ultima_entrega sem duplicar dívida
    -- ------------------------------------------------------------------------
    IF v_ped.cliente_id IS NULL OR v_cli.id IS NULL THEN
      RAISE EXCEPTION 'Pedido fiado exige cliente revenda cadastrado e vinculado.';
    END IF;

    IF COALESCE(v_cli.tipo_cliente, 'final') <> 'revenda' THEN
      RAISE EXCEPTION 'Pagamento em Fiado é exclusivo para clientes Revenda.';
    END IF;

    v_pago := 0;
    v_pendente := v_val_total;
    v_status_pag := 'fiado';

    INSERT INTO public.financeiro_contas_receber (
      pedido_id,
      cliente_id,
      data_referencia,
      valor_mercadorias_original,
      valor_entrega_original,
      valor_total_original,
      valor_mercadorias_pago,
      valor_entrega_pago,
      valor_total_pago,
      status
    )
    VALUES (
      v_ped.id,
      v_ped.cliente_id,
      v_data_ref,
      v_val_merc,
      v_val_ent,
      v_val_total,
      0,
      0,
      0,
      'aberto'
    )
    ON CONFLICT (pedido_id) DO UPDATE SET
      cliente_id = EXCLUDED.cliente_id,
      data_referencia = EXCLUDED.data_referencia,
      valor_mercadorias_original = EXCLUDED.valor_mercadorias_original,
      valor_entrega_original = EXCLUDED.valor_entrega_original,
      valor_total_original = EXCLUDED.valor_total_original,
      valor_mercadorias_pago = 0,
      valor_entrega_pago = 0,
      valor_total_pago = 0,
      status = 'aberto';

    IF v_existing_fiado_count = 0 THEN
      INSERT INTO public.revenda_pagamentos (
        cliente_id,
        pedido_id,
        tipo_lancamento,
        valor,
        valor_produtos,
        taxa_entrega,
        observacoes,
        usuario_id
      )
      VALUES (
        v_ped.cliente_id,
        v_ped.id,
        'entrega_fiado',
        v_val_total,
        v_val_merc,
        v_val_ent,
        'Pedido fiado #' || left(v_ped.id::text, 8),
        v_user_id
      );

      UPDATE public.clientes
      SET
        saldo_devedor = ROUND(COALESCE(saldo_devedor, 0) + v_val_total, 2),
        data_ultima_entrega = v_data_ref
      WHERE id = v_ped.cliente_id;
    ELSE
      UPDATE public.clientes
      SET data_ultima_entrega = v_data_ref
      WHERE id = v_ped.cliente_id;
    END IF;

    v_detalhes_auditoria := 'Status: ' || v_old_status || ' -> entregue | Pagamento: Fiado (Conta a receber R$ ' || v_val_total::text || ')';

  ELSE
    -- ------------------------------------------------------------------------
    -- MODO PAGAMENTO PARCIAL:
    -- - Exige cliente cadastrado e 0 < valor_pago < valor_total
    -- - Não classifica pedido como 'pago' (status_pagamento = 'parcial')
    -- - Lança no caixa apenas o valor recebido (rateado mercadorias/entregas)
    -- - Registra saldo pendente em financeiro_contas_receber e saldo_devedor
    -- ------------------------------------------------------------------------
    IF v_ped.cliente_id IS NULL OR v_cli.id IS NULL THEN
      RAISE EXCEPTION 'Pagamento parcial exige um cliente cadastrado vinculado ao pedido para controlar o saldo pendente.';
    END IF;

    IF v_val_total <= 0 THEN
      RAISE EXCEPTION 'Não é possível registrar pagamento parcial para pedido com valor total zerado.';
    END IF;

    v_pago := ROUND(COALESCE(p_valor_pago, 0), 2);
    IF v_pago <= 0 OR v_pago >= v_val_total THEN
      RAISE EXCEPTION 'Para pagamento parcial, informe um valor recebido maior que zero e menor que o total do pedido (R$ %).',
        v_val_total;
    END IF;

    v_pendente := ROUND(v_val_total - v_pago, 2);
    v_status_pag := 'parcial';

    -- Rateio proporcional do valor efetivamente recebido
    v_pago_merc := LEAST(v_val_merc, ROUND(v_pago * (v_val_merc / v_val_total), 2));
    v_pago_ent  := LEAST(v_val_ent, ROUND(v_pago - v_pago_merc, 2));
    IF (v_pago_merc + v_pago_ent) <> v_pago THEN
      v_pago_merc := LEAST(v_val_merc, ROUND(v_pago - v_pago_ent, 2));
    END IF;

    -- Lança em caixa APENAS o valor efetivamente recebido
    IF v_pago_merc > 0 THEN
      INSERT INTO public.movimentacoes_financeiras (
        tipo, conta_financeira, categoria, descricao, observacao, valor, data_movimentacao,
        pedido_id, origem_lancamento, idempotency_key, usuario_id
      )
      VALUES (
        'entrada',
        'mercadorias',
        'Venda de Mercadorias',
        'Pagamento Parcial Pedido #' || left(v_ped.id::text, 8) || ' - ' || COALESCE(v_ped.cliente_nome, 'Cliente'),
        'Recebido na entrega R$ ' || v_pago::text || ' de R$ ' || v_val_total::text || ' (' || upper(v_forma) || ')',
        v_pago_merc,
        v_data_ref,
        v_ped.id,
        'pedido_mercadoria',
        'pedido:' || v_ped.id::text || ':v' || v_ped.financeiro_ciclo::text || ':mercadoria',
        v_user_id
      )
      ON CONFLICT (idempotency_key) WHERE idempotency_key IS NOT NULL DO NOTHING;
    END IF;

    IF v_pago_ent > 0 THEN
      INSERT INTO public.movimentacoes_financeiras (
        tipo, conta_financeira, categoria, descricao, observacao, valor, data_movimentacao,
        pedido_id, origem_lancamento, idempotency_key, usuario_id
      )
      VALUES (
        'entrada',
        'entregas',
        'Taxa de Entrega',
        'Pagamento Parcial Entrega Pedido #' || left(v_ped.id::text, 8) || ' - ' || COALESCE(v_ped.cliente_nome, 'Cliente'),
        'Recebido na entrega R$ ' || v_pago::text || ' de R$ ' || v_val_total::text || ' (' || upper(v_forma) || ')',
        v_pago_ent,
        v_data_ref,
        v_ped.id,
        'pedido_taxa_entrega',
        'pedido:' || v_ped.id::text || ':v' || v_ped.financeiro_ciclo::text || ':entrega',
        v_user_id
      )
      ON CONFLICT (idempotency_key) WHERE idempotency_key IS NOT NULL DO NOTHING;
    END IF;

    INSERT INTO public.financeiro_contas_receber (
      pedido_id,
      cliente_id,
      data_referencia,
      valor_mercadorias_original,
      valor_entrega_original,
      valor_total_original,
      valor_mercadorias_pago,
      valor_entrega_pago,
      valor_total_pago,
      status
    )
    VALUES (
      v_ped.id,
      v_ped.cliente_id,
      v_data_ref,
      v_val_merc,
      v_val_ent,
      v_val_total,
      v_pago_merc,
      v_pago_ent,
      v_pago,
      'parcial'
    )
    ON CONFLICT (pedido_id) DO UPDATE SET
      cliente_id = EXCLUDED.cliente_id,
      data_referencia = EXCLUDED.data_referencia,
      valor_mercadorias_original = EXCLUDED.valor_mercadorias_original,
      valor_entrega_original = EXCLUDED.valor_entrega_original,
      valor_total_original = EXCLUDED.valor_total_original,
      valor_mercadorias_pago = EXCLUDED.valor_mercadorias_pago,
      valor_entrega_pago = EXCLUDED.valor_entrega_pago,
      valor_total_pago = EXCLUDED.valor_total_pago,
      status = 'parcial';

    IF v_existing_fiado_count = 0 THEN
      INSERT INTO public.revenda_pagamentos (
        cliente_id,
        pedido_id,
        tipo_lancamento,
        valor,
        valor_produtos,
        taxa_entrega,
        observacoes,
        usuario_id
      )
      VALUES (
        v_ped.cliente_id,
        v_ped.id,
        'entrega_fiado',
        v_val_total,
        v_val_merc,
        v_val_ent,
        'Pedido #' || left(v_ped.id::text, 8) || ' (Pagamento parcial na entrega)',
        v_user_id
      );

      UPDATE public.clientes
      SET
        saldo_devedor = ROUND(COALESCE(saldo_devedor, 0) + v_pendente, 2),
        data_ultima_entrega = v_data_ref
      WHERE id = v_ped.cliente_id;
    ELSE
      UPDATE public.clientes
      SET
        saldo_devedor = GREATEST(0, ROUND(COALESCE(saldo_devedor, 0) + (v_pendente - v_existing_fiado_sum), 2)),
        data_ultima_entrega = v_data_ref
      WHERE id = v_ped.cliente_id;
    END IF;

    INSERT INTO public.revenda_pagamentos (
      cliente_id,
      pedido_id,
      tipo_lancamento,
      valor,
      data_pagamento,
      observacoes,
      valor_mercadoria_quitado,
      valor_entrega_quitado,
      usuario_id
    )
    VALUES (
      v_ped.cliente_id,
      v_ped.id,
      'pagamento',
      v_pago,
      v_data_ref,
      'Entrada na entrega (' || upper(v_forma) || ') - Pedido #' || left(v_ped.id::text, 8),
      v_pago_merc,
      v_pago_ent,
      v_user_id
    )
    RETURNING id INTO v_rev_pag_id;

    v_aloc_json := jsonb_build_array(
      jsonb_build_object(
        'pedido_id', v_ped.id,
        'valor_mercadorias', v_pago_merc,
        'valor_entrega', v_pago_ent,
        'valor_total', v_pago
      )
    );

    INSERT INTO public.financeiro_recebimentos (
      cliente_id,
      revenda_pagamento_id,
      valor,
      valor_mercadorias,
      valor_entrega,
      data_recebimento,
      observacao,
      alocacoes,
      usuario_id
    )
    VALUES (
      v_ped.cliente_id,
      v_rev_pag_id,
      v_pago,
      v_pago_merc,
      v_pago_ent,
      v_data_ref,
      'Pagamento parcial na entrega (' || upper(v_forma) || ') - Pedido #' || left(v_ped.id::text, 8),
      v_aloc_json,
      v_user_id
    )
    RETURNING id INTO v_rec_id;

    v_detalhes_auditoria := 'Status: ' || v_old_status || ' -> entregue | Pagamento Parcial (' || upper(v_forma) || '): Recebido R$ ' || v_pago::text || ' / Pendente R$ ' || v_pendente::text;
  END IF;

  -- 4.7 Custo real da entrega opcional na mesma transação atômica
  IF v_custo > 0 THEN
    INSERT INTO public.movimentacoes_financeiras (
      tipo, conta_financeira, categoria, descricao, valor, data_movimentacao,
      pedido_id, origem_lancamento, idempotency_key, usuario_id
    )
    VALUES (
      'saida',
      'entregas',
      v_custo_cat,
      'Custo entrega Pedido #' || left(v_ped.id::text, 8) || ' - ' || COALESCE(v_ped.cliente_nome, 'Cliente'),
      v_custo,
      v_data_ref,
      v_ped.id,
      'pedido_custo_entrega',
      v_custo_idem,
      v_user_id
    )
    ON CONFLICT (idempotency_key) WHERE idempotency_key IS NOT NULL DO NOTHING;

    v_detalhes_auditoria := v_detalhes_auditoria || ' | Custo entrega: R$ ' || v_custo::text;
  END IF;

  -- 4.8 Atualização atômica do pedido liberando o trigger via configuração local da transação
  PERFORM pg_catalog.set_config('gema.concluindo_pedido', 'on', true);

  UPDATE public.pedidos
  SET
    status = 'entregue',
    forma_pagamento = v_forma,
    status_pagamento = v_status_pag,
    valor_pago = v_pago,
    saldo_pendente = v_pendente,
    financeiro_conciliado = true
  WHERE id = v_ped.id;

  -- 4.9 Auditoria atômica dentro da mesma transação
  SELECT nome INTO v_user_nome FROM public.usuarios_equipe WHERE id = v_user_id;

  INSERT INTO public.historico_auditoria (
    usuario_id, usuario_nome, entidade, registro_id, registro_referencia, detalhes_alteracao
  )
  VALUES (
    v_user_id,
    COALESCE(v_user_nome, 'Sistema'),
    'pedido',
    v_ped.id,
    COALESCE(v_ped.cliente_nome, 'Cliente'),
    v_detalhes_auditoria
  );

  RETURN jsonb_build_object(
    'ok', true,
    'already_reconciled', false,
    'idempotent_hit', false,
    'pedido_id', v_ped.id,
    'modo', v_modo,
    'forma_pagamento', v_forma,
    'status_pagamento', v_status_pag,
    'valor_total', v_val_total,
    'valor_pago', v_pago,
    'saldo_pendente', v_pendente,
    'mercadorias_caixa', CASE WHEN v_modo = 'total' THEN v_val_merc WHEN v_modo = 'parcial' THEN v_pago_merc ELSE 0 END,
    'entregas_caixa', CASE WHEN v_modo = 'total' THEN v_val_ent WHEN v_modo = 'parcial' THEN v_pago_ent ELSE 0 END,
    'custo_entrega', v_custo
  );
END;
$$;

-- ----------------------------------------------------------------------------
-- 5. ATUALIZAR FINANCEIRO_REGISTRAR_PEDIDO (COMPATIBILIDADE RETROATIVA)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.financeiro_registrar_pedido(
  p_pedido_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_ped public.pedidos%ROWTYPE;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Usuário não autenticado.';
  END IF;

  SELECT * INTO v_ped
  FROM public.pedidos
  WHERE id = p_pedido_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Pedido % não encontrado.', p_pedido_id;
  END IF;

  IF v_ped.status = 'cancelado' THEN
    RAISE EXCEPTION 'Pedido cancelado não pode ser registrado como receita.';
  END IF;

  IF v_ped.status <> 'entregue' THEN
    RAISE EXCEPTION 'Apenas pedidos com status "entregue" podem ser conciliados no financeiro.';
  END IF;

  RETURN public.pedido_concluir_com_financeiro(
    p_pedido_id := p_pedido_id,
    p_modo_pagamento := NULL,
    p_forma_pagamento := v_ped.forma_pagamento,
    p_valor_pago := CASE
      WHEN v_ped.status_pagamento = 'parcial' THEN v_ped.valor_pago
      ELSE NULL
    END,
    p_custo_entrega := 0
  );
END;
$$;

-- ----------------------------------------------------------------------------
-- 6. ATUALIZAR FINANCEIRO_RECEBER_FIADO (BACKFILL APENAS ENTREGUES + SYNC PEDIDOS)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.financeiro_receber_fiado(
  p_cliente_id uuid,
  p_valor numeric,
  p_data date DEFAULT CURRENT_DATE,
  p_observacao text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_cli public.clientes%ROWTYPE;
  v_user_id uuid;
  v_valor numeric(12,2);
  v_data date;
  v_obs text;
  v_restante numeric(12,2);
  v_open RECORD;
  v_aberto_merc numeric(12,2);
  v_aberto_ent numeric(12,2);
  v_aberto_tot numeric(12,2);
  v_aplicar numeric(12,2);
  v_pago_merc numeric(12,2);
  v_pago_ent numeric(12,2);
  v_total_merc numeric(12,2) := 0;
  v_total_ent numeric(12,2) := 0;
  v_aloc_json jsonb := '[]'::jsonb;
  v_rev_pag_id uuid;
  v_rec_id uuid;
  v_saldo_anterior numeric(12,2);
  v_novo_saldo numeric(12,2);
  v_novo_total_pago numeric(12,2);
  v_novo_cr_status text;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Usuário não autenticado.';
  END IF;

  IF NOT (
    public.is_admin()
    OR public.has_permission('gerenciar_fiado_revenda')
    OR public.financeiro_pode_operar()
  ) THEN
    RAISE EXCEPTION 'Sem permissão para receber pagamentos de fiado.';
  END IF;

  v_valor := ROUND(COALESCE(p_valor, 0), 2);
  IF v_valor <= 0 THEN
    RAISE EXCEPTION 'O valor recebido deve ser maior que zero.';
  END IF;

  SELECT * INTO v_cli
  FROM public.clientes
  WHERE id = p_cliente_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Cliente não encontrado.';
  END IF;

  v_user_id := public.current_equipe_id();
  v_data := COALESCE(p_data, CURRENT_DATE);
  v_obs := NULLIF(pg_catalog.btrim(COALESCE(p_observacao, '')), '');
  v_restante := v_valor;

  -- Garantir contas a receber apenas para pedidos ENTREGUES ainda não indexados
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
    COALESCE(NULLIF(pg_catalog.btrim(p.data_entrega::text), '')::date, (p.created_at AT TIME ZONE 'America/Sao_Paulo')::date, CURRENT_DATE),
    GREATEST(0, COALESCE(p.valor_produtos, 0))::numeric(12,2),
    GREATEST(0, COALESCE(p.taxa_entrega, 0))::numeric(12,2),
    GREATEST(0, COALESCE(p.valor_produtos, 0) + COALESCE(p.taxa_entrega, 0))::numeric(12,2),
    'aberto'
  FROM public.pedidos p
  WHERE p.cliente_id = v_cli.id
    AND p.status = 'entregue'
    AND (COALESCE(p.status_pagamento, '') IN ('fiado', 'parcial') OR p.forma_pagamento = 'fiado')
    AND NOT EXISTS (
      SELECT 1 FROM public.financeiro_contas_receber cr WHERE cr.pedido_id = p.id
    );

  -- Baixa FIFO do pedido mais antigo em aberto para o mais novo
  FOR v_open IN
    SELECT
      cr.id,
      cr.pedido_id,
      cr.valor_total_original,
      cr.valor_total_pago,
      GREATEST(0, cr.valor_mercadorias_original - cr.valor_mercadorias_pago) AS aberto_merc,
      GREATEST(0, cr.valor_entrega_original - cr.valor_entrega_pago) AS aberto_ent
    FROM public.financeiro_contas_receber cr
    WHERE cr.cliente_id = v_cli.id
      AND cr.status IN ('aberto', 'parcial')
      AND (cr.valor_total_original - cr.valor_total_pago) > 0
    ORDER BY cr.data_referencia ASC, cr.created_at ASC, cr.id ASC
    FOR UPDATE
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

    v_novo_total_pago := ROUND(COALESCE(v_open.valor_total_pago, 0) + v_aplicar, 2);
    v_novo_cr_status := CASE
      WHEN v_novo_total_pago >= v_open.valor_total_original THEN 'quitado'
      ELSE 'parcial'
    END;

    UPDATE public.financeiro_contas_receber
    SET
      valor_mercadorias_pago = valor_mercadorias_pago + v_pago_merc,
      valor_entrega_pago = valor_entrega_pago + v_pago_ent,
      valor_total_pago = v_novo_total_pago,
      status = v_novo_cr_status
    WHERE id = v_open.id;

    -- Sincroniza valor_pago, saldo_pendente e status_pagamento no pedido vinculado
    UPDATE public.pedidos p
    SET
      valor_pago = LEAST(GREATEST(0, COALESCE(p.valor_total, 0)), v_novo_total_pago),
      saldo_pendente = GREATEST(0, ROUND(COALESCE(p.valor_total, 0) - LEAST(GREATEST(0, COALESCE(p.valor_total, 0)), v_novo_total_pago), 2)),
      status_pagamento = CASE
        WHEN v_novo_cr_status = 'quitado' THEN 'pago'
        ELSE 'parcial'
      END
    WHERE p.id = v_open.pedido_id;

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

  -- Excedente (ex: saldo histórico avulso sem pedido vinculado) entra em Mercadorias
  IF v_restante > 0 THEN
    v_total_merc := v_total_merc + v_restante;
    v_restante := 0;
  END IF;

  INSERT INTO public.revenda_pagamentos (
    cliente_id,
    tipo_lancamento,
    valor,
    data_pagamento,
    observacoes,
    valor_mercadoria_quitado,
    valor_entrega_quitado,
    usuario_id
  )
  VALUES (
    v_cli.id,
    'pagamento',
    v_valor,
    v_data,
    v_obs,
    v_total_merc,
    v_total_ent,
    v_user_id
  )
  RETURNING id INTO v_rev_pag_id;

  INSERT INTO public.financeiro_recebimentos (
    cliente_id,
    revenda_pagamento_id,
    valor,
    valor_mercadorias,
    valor_entrega,
    data_recebimento,
    observacao,
    alocacoes,
    usuario_id
  )
  VALUES (
    v_cli.id,
    v_rev_pag_id,
    v_valor,
    v_total_merc,
    v_total_ent,
    v_data,
    v_obs,
    v_aloc_json,
    v_user_id
  )
  RETURNING id INTO v_rec_id;

  IF v_total_merc > 0 THEN
    INSERT INTO public.movimentacoes_financeiras (
      tipo, conta_financeira, categoria, descricao, observacao, valor, data_movimentacao,
      recebimento_id, revenda_pagamento_id, origem_lancamento, idempotency_key, usuario_id
    )
    VALUES (
      'entrada',
      'mercadorias',
      'Recebimento Fiado',
      'Recebimento Fiado (Mercadorias) - ' || v_cli.nome,
      v_obs,
      v_total_merc,
      v_data,
      v_rec_id,
      v_rev_pag_id,
      'fiado_mercadoria',
      'fiado_rec:' || v_rec_id::text || ':mercadoria',
      v_user_id
    );
  END IF;

  IF v_total_ent > 0 THEN
    INSERT INTO public.movimentacoes_financeiras (
      tipo, conta_financeira, categoria, descricao, observacao, valor, data_movimentacao,
      recebimento_id, revenda_pagamento_id, origem_lancamento, idempotency_key, usuario_id
    )
    VALUES (
      'entrada',
      'entregas',
      'Recebimento Fiado (Entrega)',
      'Recebimento Fiado (Entregas) - ' || v_cli.nome,
      v_obs,
      v_total_ent,
      v_data,
      v_rec_id,
      v_rev_pag_id,
      'fiado_taxa_entrega',
      'fiado_rec:' || v_rec_id::text || ':entrega',
      v_user_id
    );
  END IF;

  v_saldo_anterior := COALESCE(v_cli.saldo_devedor, 0);
  v_novo_saldo := GREATEST(0, ROUND(v_saldo_anterior - v_valor, 2));

  UPDATE public.clientes
  SET saldo_devedor = v_novo_saldo
  WHERE id = v_cli.id;

  RETURN jsonb_build_object(
    'ok', true,
    'recebimento_id', v_rec_id,
    'revenda_pagamento_id', v_rev_pag_id,
    'valor', v_valor,
    'valor_mercadorias', v_total_merc,
    'valor_entrega', v_total_ent,
    'novo_saldo_devedor', v_novo_saldo
  );
END;
$$;

-- ----------------------------------------------------------------------------
-- 7. ATUALIZAR FINANCEIRO_ESTORNAR_PEDIDO (SINCRONIZANDO VALOR_PAGO / PENDENTE)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.financeiro_estornar_pedido(
  p_pedido_id uuid,
  p_motivo text DEFAULT 'Cancelamento de pedido'
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_ped public.pedidos%ROWTYPE;
  v_mov RECORD;
  v_motivo text;
  v_user_id uuid;
  v_estorno_origem text;
  v_estorno_tipo text;
  v_cr public.financeiro_contas_receber%ROWTYPE;
  v_reversed_count integer := 0;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Usuário não autenticado.';
  END IF;

  IF NOT (
    public.is_admin()
    OR public.has_permission('mudar_status_entrega')
    OR public.has_permission('editar_pedidos')
    OR public.financeiro_pode_operar()
  ) THEN
    RAISE EXCEPTION 'Sem permissão para estornar pedido no financeiro.';
  END IF;

  SELECT * INTO v_ped
  FROM public.pedidos
  WHERE id = p_pedido_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Pedido % não encontrado.', p_pedido_id;
  END IF;

  v_motivo := COALESCE(NULLIF(pg_catalog.btrim(COALESCE(p_motivo, '')), ''), 'Estorno de pedido');
  v_user_id := public.current_equipe_id();

  SELECT * INTO v_cr
  FROM public.financeiro_contas_receber
  WHERE pedido_id = v_ped.id
  FOR UPDATE;

  IF FOUND THEN
    IF COALESCE(v_cr.valor_total_pago, 0) > 0 THEN
      RAISE EXCEPTION 'Este pedido já possui R$ % recebidos em contas a receber. Estorne primeiro os recebimentos antes de cancelar/alterar.', v_cr.valor_total_pago;
    END IF;

    UPDATE public.financeiro_contas_receber
    SET status = 'cancelado'
    WHERE id = v_cr.id;
  END IF;

  FOR v_mov IN
    SELECT m.*
    FROM public.movimentacoes_financeiras m
    WHERE m.pedido_id = v_ped.id
      AND m.origem_lancamento IN ('pedido_mercadoria', 'pedido_taxa_entrega')
      AND NOT EXISTS (
        SELECT 1 FROM public.movimentacoes_financeiras e WHERE e.estornado_de_id = m.id
      )
  LOOP
    v_estorno_origem := CASE
      WHEN v_mov.origem_lancamento = 'pedido_mercadoria' THEN 'estorno_receita_mercadoria'
      ELSE 'estorno_receita_entrega'
    END;
    v_estorno_tipo := CASE WHEN v_mov.tipo = 'entrada' THEN 'saida' ELSE 'entrada' END;

    INSERT INTO public.movimentacoes_financeiras (
      tipo, conta_financeira, categoria, descricao, observacao, valor, data_movimentacao,
      pedido_id, origem_lancamento, estornado_de_id, idempotency_key, usuario_id
    )
    VALUES (
      v_estorno_tipo,
      v_mov.conta_financeira,
      'Estorno de Pedido',
      'ESTORNO: ' || v_mov.descricao,
      v_motivo,
      v_mov.valor,
      CURRENT_DATE,
      v_ped.id,
      v_estorno_origem,
      v_mov.id,
      'estorno:' || v_mov.id::text,
      v_user_id
    )
    ON CONFLICT (idempotency_key) WHERE idempotency_key IS NOT NULL DO NOTHING;

    v_reversed_count := v_reversed_count + 1;
  END LOOP;

  UPDATE public.pedidos
  SET
    financeiro_conciliado = false,
    financeiro_ciclo = CASE WHEN v_reversed_count > 0 THEN financeiro_ciclo + 1 ELSE financeiro_ciclo END,
    valor_pago = 0,
    saldo_pendente = CASE
      WHEN v_ped.status = 'cancelado' THEN 0
      ELSE GREATEST(0, COALESCE(v_ped.valor_total, 0))
    END
  WHERE id = v_ped.id;

  RETURN jsonb_build_object(
    'ok', true,
    'pedido_id', v_ped.id,
    'estornos_gerados', v_reversed_count
  );
END;
$$;

-- ----------------------------------------------------------------------------
-- 8. GRANTS DE EXECUÇÃO PARA USUÁRIOS AUTENTICADOS
-- ----------------------------------------------------------------------------
GRANT EXECUTE ON FUNCTION public.pedido_concluir_com_financeiro(uuid, text, text, numeric, numeric, text, text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.financeiro_pode_operar() TO authenticated;
GRANT EXECUTE ON FUNCTION public.financeiro_registrar_pedido(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.financeiro_receber_fiado(uuid, numeric, date, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.financeiro_estornar_pedido(uuid, text) TO authenticated;

COMMIT;
