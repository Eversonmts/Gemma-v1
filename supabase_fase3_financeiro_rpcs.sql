-- ============================================================================
-- GEMA — FASE 3: Funções RPC Oficiais do Módulo Financeiro (Supabase)
-- ============================================================================
-- IMPORTANTE:
-- 1. Execute SOMENTE após aplicar supabase_fase1_auth_helpers.sql e
--    supabase_fase2_financeiro_estrutura_backfill.sql.
-- 2. Assinaturas oficiais preservadas:
--    - financeiro_pode_operar()
--    - financeiro_lancar_despesa(p_conta, p_categoria, p_descricao, p_valor, p_data, p_pedido_id, p_idempotency_key)
--    - financeiro_registrar_pedido(p_pedido_id)
--    - financeiro_receber_fiado(p_cliente_id, p_valor, p_data, p_observacao)
--    - financeiro_estornar_lancamento(p_lancamento_id, p_motivo)
--    + RPCs complementares: financeiro_lancar_entrada, financeiro_classificar_lancamento,
--      financeiro_estornar_pedido.
-- 3. Autorização estrita: ver_financeiro permite apenas leitura, NUNCA escrita.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. AUTORIZAÇÃO DE ESCRITA FINANCEIRA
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
-- 2. LANÇAR DESPESA (MERCADORIAS OU ENTREGAS, COM VÍNCULO OPCIONAL AO PEDIDO)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.financeiro_lancar_despesa(
  p_conta text,
  p_categoria text,
  p_descricao text,
  p_valor numeric,
  p_data date DEFAULT CURRENT_DATE,
  p_pedido_id uuid DEFAULT NULL,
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
  v_conta text;
  v_cat text;
  v_desc text;
  v_valor numeric(12,2);
  v_data date;
  v_idem text;
  v_existing_id uuid;
  v_new_id uuid;
  v_ped public.pedidos%ROWTYPE;
  v_origem text;
BEGIN
  IF NOT public.financeiro_pode_operar() THEN
    RAISE EXCEPTION 'Sem permissão para operar lançamentos financeiros. O perfil requer administrador ou permissão explícita de lançamento.';
  END IF;

  v_conta := pg_catalog.lower(pg_catalog.btrim(COALESCE(p_conta, '')));
  IF v_conta NOT IN ('mercadorias', 'entregas') THEN
    RAISE EXCEPTION 'Conta financeira inválida: "%". Utilize "mercadorias" ou "entregas".', p_conta;
  END IF;

  v_valor := ROUND(COALESCE(p_valor, 0), 2);
  IF v_valor <= 0 THEN
    RAISE EXCEPTION 'O valor da despesa deve ser maior que zero.';
  END IF;

  v_desc := NULLIF(pg_catalog.btrim(COALESCE(p_descricao, '')), '');
  IF v_desc IS NULL THEN
    RAISE EXCEPTION 'Informe a descrição da despesa.';
  END IF;

  v_cat := COALESCE(NULLIF(pg_catalog.btrim(COALESCE(p_categoria, '')), ''), 'Outros');
  v_data := COALESCE(p_data, CURRENT_DATE);
  v_idem := NULLIF(pg_catalog.btrim(COALESCE(p_idempotency_key, '')), '');

  -- Idempotência: se a chave já existe, retorna o mesmo lançamento sem duplicar
  IF v_idem IS NOT NULL THEN
    SELECT id INTO v_existing_id
    FROM public.movimentacoes_financeiras
    WHERE idempotency_key = v_idem
    LIMIT 1;

    IF v_existing_id IS NOT NULL THEN
      RETURN jsonb_build_object(
        'ok', true,
        'id', v_existing_id,
        'idempotent_hit', true
      );
    END IF;
  END IF;

  IF p_pedido_id IS NOT NULL THEN
    SELECT * INTO v_ped
    FROM public.pedidos
    WHERE id = p_pedido_id
    FOR UPDATE;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Pedido % não encontrado para vincular despesa.', p_pedido_id;
    END IF;

    IF v_ped.status = 'cancelado' THEN
      RAISE EXCEPTION 'Não é permitido vincular despesa a um pedido cancelado.';
    END IF;
  END IF;

  v_user_id := public.current_equipe_id();
  SELECT nome INTO v_user_nome FROM public.usuarios_equipe WHERE id = v_user_id;

  v_origem := CASE
    WHEN p_pedido_id IS NOT NULL AND v_conta = 'entregas' THEN 'pedido_custo_entrega'
    ELSE 'manual'
  END;

  INSERT INTO public.movimentacoes_financeiras (
    tipo,
    conta_financeira,
    categoria,
    descricao,
    valor,
    data_movimentacao,
    pedido_id,
    origem_lancamento,
    idempotency_key,
    usuario_id
  )
  VALUES (
    'saida',
    v_conta,
    v_cat,
    v_desc,
    v_valor,
    v_data,
    p_pedido_id,
    v_origem,
    v_idem,
    v_user_id
  )
  RETURNING id INTO v_new_id;

  IF p_pedido_id IS NOT NULL THEN
    INSERT INTO public.historico_auditoria (
      usuario_id, usuario_nome, entidade, registro_id, registro_referencia, detalhes_alteracao
    )
    VALUES (
      v_user_id,
      COALESCE(v_user_nome, 'Sistema'),
      'pedido',
      p_pedido_id,
      COALESCE(v_ped.cliente_nome, 'Cliente'),
      'Despesa de ' || v_conta || ' (' || v_cat || '): R$ ' || v_valor::text || ' — ' || v_desc
    );
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'id', v_new_id,
    'idempotent_hit', false
  );
END;
$$;

-- ----------------------------------------------------------------------------
-- 3. LANÇAR ENTRADA MANUAL AVULSA (SEM INSERT DIRETO NO FRONTEND)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.financeiro_lancar_entrada(
  p_conta text,
  p_categoria text,
  p_descricao text,
  p_valor numeric,
  p_data date DEFAULT CURRENT_DATE,
  p_observacao text DEFAULT NULL,
  p_idempotency_key text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user_id uuid;
  v_conta text;
  v_cat text;
  v_desc text;
  v_obs text;
  v_valor numeric(12,2);
  v_data date;
  v_idem text;
  v_existing_id uuid;
  v_new_id uuid;
BEGIN
  IF NOT public.financeiro_pode_operar() THEN
    RAISE EXCEPTION 'Sem permissão para lançar entradas financeiras.';
  END IF;

  v_conta := pg_catalog.lower(pg_catalog.btrim(COALESCE(p_conta, '')));
  IF v_conta NOT IN ('mercadorias', 'entregas') THEN
    RAISE EXCEPTION 'Conta financeira inválida: "%".', p_conta;
  END IF;

  v_valor := ROUND(COALESCE(p_valor, 0), 2);
  IF v_valor <= 0 THEN
    RAISE EXCEPTION 'O valor da entrada deve ser maior que zero.';
  END IF;

  v_desc := NULLIF(pg_catalog.btrim(COALESCE(p_descricao, '')), '');
  IF v_desc IS NULL THEN
    RAISE EXCEPTION 'Informe a descrição da entrada.';
  END IF;

  v_cat := COALESCE(NULLIF(pg_catalog.btrim(COALESCE(p_categoria, '')), ''), 'Outros');
  v_obs := NULLIF(pg_catalog.btrim(COALESCE(p_observacao, '')), '');
  v_data := COALESCE(p_data, CURRENT_DATE);
  v_idem := NULLIF(pg_catalog.btrim(COALESCE(p_idempotency_key, '')), '');

  IF v_idem IS NOT NULL THEN
    SELECT id INTO v_existing_id
    FROM public.movimentacoes_financeiras
    WHERE idempotency_key = v_idem
    LIMIT 1;

    IF v_existing_id IS NOT NULL THEN
      RETURN jsonb_build_object(
        'ok', true,
        'id', v_existing_id,
        'idempotent_hit', true
      );
    END IF;
  END IF;

  v_user_id := public.current_equipe_id();

  INSERT INTO public.movimentacoes_financeiras (
    tipo,
    conta_financeira,
    categoria,
    descricao,
    observacao,
    valor,
    data_movimentacao,
    origem_lancamento,
    idempotency_key,
    usuario_id
  )
  VALUES (
    'entrada',
    v_conta,
    v_cat,
    v_desc,
    v_obs,
    v_valor,
    v_data,
    'manual',
    v_idem,
    v_user_id
  )
  RETURNING id INTO v_new_id;

  RETURN jsonb_build_object(
    'ok', true,
    'id', v_new_id,
    'idempotent_hit', false
  );
END;
$$;

-- ----------------------------------------------------------------------------
-- 4. REGISTRAR FINANCEIRO DO PEDIDO (MERCADORIAS + ENTREGAS OU CONTA A RECEBER FIADO)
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
  v_user_id uuid;
  v_is_fiado boolean;
  v_data_ref date;
  v_val_merc numeric(12,2);
  v_val_ent numeric(12,2);
  v_val_total numeric(12,2);
BEGIN
  IF NOT (
    public.is_admin()
    OR public.has_permission('mudar_status_entrega')
    OR public.financeiro_pode_operar()
  ) THEN
    RAISE EXCEPTION 'Sem permissão para conciliar pedido no financeiro.';
  END IF;

  SELECT * INTO v_ped
  FROM public.pedidos
  WHERE id = p_pedido_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Pedido % não encontrado.', p_pedido_id;
  END IF;

  IF v_ped.status = 'cancelado' THEN
    RAISE EXCEPTION 'Pedido cancelado não pode ser registrado como receita.';
  END IF;

  IF v_ped.status <> 'entregue' THEN
    RAISE EXCEPTION 'Apenas pedidos com status "entregue" podem ser conciliados no financeiro.';
  END IF;

  v_val_merc := ROUND(COALESCE(v_ped.valor_produtos, 0), 2);
  v_val_ent  := ROUND(COALESCE(v_ped.taxa_entrega, 0), 2);
  v_val_total := ROUND(COALESCE(v_ped.valor_total, 0), 2);

  IF v_val_merc < 0 OR v_val_ent < 0 OR v_val_total < v_val_merc THEN
    RAISE EXCEPTION 'Inconsistência nos valores do pedido: valor_total (%) incompatível com valor_produtos (%).',
      v_val_total, v_val_merc;
  END IF;

  v_user_id := public.current_equipe_id();
  v_is_fiado := (COALESCE(v_ped.status_pagamento, '') = 'fiado' OR v_ped.forma_pagamento = 'fiado');
  v_data_ref := COALESCE(
    NULLIF(pg_catalog.btrim(v_ped.data_entrega::text), '')::date,
    (v_ped.created_at AT TIME ZONE 'America/Sao_Paulo')::date,
    CURRENT_DATE
  );

  -- Caso A: Pedido Fiado (Revenda) -> cria/atualiza conta a receber separada sem entrar no caixa
  IF v_is_fiado THEN
    IF v_ped.cliente_id IS NULL THEN
      RAISE EXCEPTION 'Pedido fiado exige cliente revenda vinculado.';
    END IF;

    INSERT INTO public.financeiro_contas_receber (
      pedido_id,
      cliente_id,
      data_referencia,
      valor_mercadorias_original,
      valor_entrega_original,
      valor_total_original,
      status
    )
    VALUES (
      v_ped.id,
      v_ped.cliente_id,
      v_data_ref,
      v_val_merc,
      v_val_ent,
      ROUND(v_val_merc + v_val_ent, 2),
      'aberto'
    )
    ON CONFLICT (pedido_id) DO UPDATE SET
      data_referencia = EXCLUDED.data_referencia,
      valor_mercadorias_original = CASE
        WHEN public.financeiro_contas_receber.valor_total_pago = 0 THEN EXCLUDED.valor_mercadorias_original
        ELSE public.financeiro_contas_receber.valor_mercadorias_original
      END,
      valor_entrega_original = CASE
        WHEN public.financeiro_contas_receber.valor_total_pago = 0 THEN EXCLUDED.valor_entrega_original
        ELSE public.financeiro_contas_receber.valor_entrega_original
      END,
      valor_total_original = CASE
        WHEN public.financeiro_contas_receber.valor_total_pago = 0 THEN EXCLUDED.valor_total_original
        ELSE public.financeiro_contas_receber.valor_total_original
      END,
      status = CASE
        WHEN public.financeiro_contas_receber.status = 'cancelado' AND public.financeiro_contas_receber.valor_total_pago = 0 THEN 'aberto'
        ELSE public.financeiro_contas_receber.status
      END;

    UPDATE public.clientes
    SET data_ultima_entrega = v_data_ref
    WHERE id = v_ped.cliente_id;

    UPDATE public.pedidos
    SET financeiro_conciliado = true
    WHERE id = v_ped.id;

    RETURN jsonb_build_object(
      'ok', true,
      'modo', 'fiado',
      'pedido_id', v_ped.id,
      'mercadorias', v_val_merc,
      'entregas', v_val_ent
    );
  END IF;

  -- Caso B: Pedido Pago -> lança receitas separadas nas contas Mercadorias e Entregas de forma idempotente
  IF v_ped.financeiro_conciliado IS TRUE THEN
    RETURN jsonb_build_object(
      'ok', true,
      'modo', 'pago',
      'pedido_id', v_ped.id,
      'already_reconciled', true
    );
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

  UPDATE public.pedidos
  SET financeiro_conciliado = true
  WHERE id = v_ped.id;

  RETURN jsonb_build_object(
    'ok', true,
    'modo', 'pago',
    'pedido_id', v_ped.id,
    'mercadorias', v_val_merc,
    'entregas', v_val_ent
  );
END;
$$;

-- ----------------------------------------------------------------------------
-- 5. RECEBER FIADO (BAIXA FIFO + DIVISÃO PROPORCIONAL MERCADORIAS/ENTREGAS)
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
BEGIN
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

  -- Garantir contas a receber para eventuais pedidos fiado ainda não indexados do cliente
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
    AND p.status <> 'cancelado'
    AND (COALESCE(p.status_pagamento, '') = 'fiado' OR p.forma_pagamento = 'fiado')
    AND NOT EXISTS (
      SELECT 1 FROM public.financeiro_contas_receber cr WHERE cr.pedido_id = p.id
    );

  -- Baixa FIFO do pedido mais antigo em aberto para o mais novo
  FOR v_open IN
    SELECT
      cr.id,
      cr.pedido_id,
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

  -- Qualquer excedente (ex: saldo histórico avulso sem pedido vinculado) entra em Mercadorias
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

  -- Entradas separadas no livro-razão (Mercadorias e Entregas)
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
-- 6. ESTORNAR LANÇAMENTO FINANCEIRO (COM MOTIVO OBRIGATÓRIO E SEM APAGAR ORIGINAL)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.financeiro_estornar_lancamento(
  p_lancamento_id uuid,
  p_motivo text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_orig public.movimentacoes_financeiras%ROWTYPE;
  v_motivo text;
  v_user_id uuid;
  v_user_nome text;
  v_estorno_tipo text;
  v_estorno_origem text;
  v_new_id uuid;
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Apenas administradores podem estornar lançamentos financeiros.';
  END IF;

  v_motivo := NULLIF(pg_catalog.btrim(COALESCE(p_motivo, '')), '');
  IF v_motivo IS NULL THEN
    RAISE EXCEPTION 'Informe o motivo do estorno.';
  END IF;

  SELECT * INTO v_orig
  FROM public.movimentacoes_financeiras
  WHERE id = p_lancamento_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Lançamento financeiro não encontrado.';
  END IF;

  IF v_orig.estornado_de_id IS NOT NULL
     OR v_orig.origem_lancamento IN ('estorno_receita_mercadoria', 'estorno_receita_entrega', 'estorno_custo_entrega', 'estorno_manual') THEN
    RAISE EXCEPTION 'Não é permitido estornar um lançamento que já é um estorno.';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.movimentacoes_financeiras
    WHERE estornado_de_id = v_orig.id
  ) THEN
    RAISE EXCEPTION 'Este lançamento já foi estornado anteriormente.';
  END IF;

  v_user_id := public.current_equipe_id();
  SELECT nome INTO v_user_nome FROM public.usuarios_equipe WHERE id = v_user_id;

  v_estorno_tipo := CASE WHEN v_orig.tipo = 'entrada' THEN 'saida' ELSE 'entrada' END;
  v_estorno_origem := CASE
    WHEN v_orig.origem_lancamento = 'pedido_mercadoria' THEN 'estorno_receita_mercadoria'
    WHEN v_orig.origem_lancamento = 'pedido_taxa_entrega' THEN 'estorno_receita_entrega'
    WHEN v_orig.origem_lancamento = 'pedido_custo_entrega' THEN 'estorno_custo_entrega'
    ELSE 'estorno_manual'
  END;

  INSERT INTO public.movimentacoes_financeiras (
    tipo,
    conta_financeira,
    categoria,
    descricao,
    observacao,
    valor,
    data_movimentacao,
    pedido_id,
    recebimento_id,
    revenda_pagamento_id,
    origem_lancamento,
    estornado_de_id,
    idempotency_key,
    usuario_id
  )
  VALUES (
    v_estorno_tipo,
    v_orig.conta_financeira,
    'Estorno',
    'ESTORNO: ' || v_orig.descricao,
    v_motivo,
    v_orig.valor,
    CURRENT_DATE,
    v_orig.pedido_id,
    v_orig.recebimento_id,
    v_orig.revenda_pagamento_id,
    v_estorno_origem,
    v_orig.id,
    'estorno:' || v_orig.id::text,
    v_user_id
  )
  RETURNING id INTO v_new_id;

  IF v_orig.pedido_id IS NOT NULL THEN
    INSERT INTO public.historico_auditoria (
      usuario_id, usuario_nome, entidade, registro_id, registro_referencia, detalhes_alteracao
    )
    VALUES (
      v_user_id,
      COALESCE(v_user_nome, 'Administrador'),
      'pedido',
      v_orig.pedido_id,
      COALESCE(v_orig.descricao, 'Lançamento financeiro'),
      'Estorno de lançamento (' || COALESCE(v_orig.conta_financeira, 'sem conta') || '): R$ ' || v_orig.valor::text || ' · Motivo: ' || v_motivo
    );
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'estorno_id', v_new_id,
    'lancamento_original_id', v_orig.id
  );
END;
$$;

-- ----------------------------------------------------------------------------
-- 7. CLASSIFICAR LANÇAMENTO LEGADO PENDENTE (CONTA_FINANCEIRA IS NULL)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.financeiro_classificar_lancamento(
  p_lancamento_id uuid,
  p_conta text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_conta text;
  v_mov public.movimentacoes_financeiras%ROWTYPE;
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Apenas administradores podem classificar lançamentos antigos.';
  END IF;

  v_conta := pg_catalog.lower(pg_catalog.btrim(COALESCE(p_conta, '')));
  IF v_conta NOT IN ('mercadorias', 'entregas') THEN
    RAISE EXCEPTION 'Conta inválida: "%". Escolha "mercadorias" ou "entregas".', p_conta;
  END IF;

  SELECT * INTO v_mov
  FROM public.movimentacoes_financeiras
  WHERE id = p_lancamento_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Lançamento não encontrado.';
  END IF;

  IF v_mov.conta_financeira IS NOT NULL THEN
    RAISE EXCEPTION 'Este lançamento já possui conta definida (%).', v_mov.conta_financeira;
  END IF;

  UPDATE public.movimentacoes_financeiras
  SET conta_financeira = v_conta
  WHERE id = v_mov.id;

  -- Caso exista um estorno deste lançamento ainda sem conta, classifica junto para preservar saldo
  UPDATE public.movimentacoes_financeiras
  SET conta_financeira = v_conta
  WHERE estornado_de_id = v_mov.id
    AND conta_financeira IS NULL;

  RETURN jsonb_build_object(
    'ok', true,
    'id', v_mov.id,
    'conta_financeira', v_conta
  );
END;
$$;

-- ----------------------------------------------------------------------------
-- 8. ESTORNAR PEDIDO CONCILIADO AO CANCELAR / EDITAR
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

  -- Verificar se há conta a receber de fiado já quitada/parcialmente quitada
  SELECT * INTO v_cr
  FROM public.financeiro_contas_receber
  WHERE pedido_id = v_ped.id
  FOR UPDATE;

  IF FOUND THEN
    IF COALESCE(v_cr.valor_total_pago, 0) > 0 THEN
      RAISE EXCEPTION 'Este pedido fiado já possui R$ % quitados. Estorne primeiro os recebimentos antes de cancelar/alterar.', v_cr.valor_total_pago;
    END IF;

    UPDATE public.financeiro_contas_receber
    SET status = 'cancelado'
    WHERE id = v_cr.id;
  END IF;

  -- Estornar receitas conciliadas ainda não estornadas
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
    financeiro_ciclo = CASE WHEN v_reversed_count > 0 THEN financeiro_ciclo + 1 ELSE financeiro_ciclo END
  WHERE id = v_ped.id;

  RETURN jsonb_build_object(
    'ok', true,
    'pedido_id', v_ped.id,
    'estornos_gerados', v_reversed_count
  );
END;
$$;
