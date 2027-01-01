-- =============================================================================
-- Migration: Sessão do Cliente via Token de Rastreio (Loja Virtual — Lojacq)
-- Escopo: GLOBAL (todas as empresas; ZERO empresa_id hardcoded)
-- Idempotente: pode ser executada múltiplas vezes com segurança.
-- =============================================================================
-- SEGURANÇA:
-- 1) NÃO concede SELECT direto em public.clientes, pedidos ou pedido_itens para anon.
-- 2) Valida estritamente (p_empresa_slug + p_pedido_id + p_token) + expiração.
-- 3) Retorna APENAS dados do cliente e histórico de pedidos pertencentes ao MESMO
--    empresa_id e ao MESMO cliente_id daquele pedido/token.
-- 4) Normaliza o telefone brasileiro no retorno (remove DDI 55, insere 9º dígito).
-- =============================================================================

BEGIN;

CREATE OR REPLACE FUNCTION public.fn_normalize_br_phone_safe(p_raw text)
RETURNS text
LANGUAGE plpgsql
IMMUTABLE
SET search_path = ''
AS $$
DECLARE
  v_digits text;
BEGIN
  v_digits := pg_catalog.regexp_replace(COALESCE(p_raw, ''), '\D', '', 'g');
  IF v_digits = '' THEN
    RETURN '';
  END IF;

  IF pg_catalog.length(v_digits) IN (12, 13) AND pg_catalog.left(v_digits, 2) = '55' THEN
    v_digits := pg_catalog.substr(v_digits, 3);
  END IF;

  IF pg_catalog.length(v_digits) = 10 THEN
    v_digits := pg_catalog.left(v_digits, 2) || '9' || pg_catalog.substr(v_digits, 3);
  END IF;

  RETURN pg_catalog.left(v_digits, 11);
END;
$$;

REVOKE ALL ON FUNCTION public.fn_normalize_br_phone_safe(text) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.rpc_sessao_cliente_por_token(
  p_empresa_slug text,
  p_pedido_id uuid,
  p_token text
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_slug text;
  v_token text;
  v_empresa_id uuid;
  v_empresa_slug text;
  v_pedido record;
  v_cli record;
  v_pj jsonb;
  v_cj jsonb := '{}'::jsonb;
  v_tel_norm text := '';
  v_nome text := 'Cliente';
  v_email text := NULL;
  v_avatar_url text := NULL;
  v_pref_promocoes boolean := false;
  v_pref_promocoes_em timestamptz := NULL;
  v_pref_atualizacoes boolean := true;
  v_pref_atualizacoes_em timestamptz := NULL;
  v_enderecos jsonb := '[]'::jsonb;
  v_pedidos jsonb := '[]'::jsonb;
  v_addr_logradouro text;
  v_addr_numero text;
  v_addr_bairro text;
  v_addr_cidade text;
  v_addr_uf text;
  v_addr_ref text;
  v_addr_obs text;
  v_account_id uuid;
BEGIN
  v_slug := LOWER(TRIM(COALESCE(p_empresa_slug, '')));
  v_token := TRIM(COALESCE(p_token, ''));

  IF v_slug = '' OR p_pedido_id IS NULL OR LENGTH(v_token) < 16 THEN
    RETURN jsonb_build_object(
      'ok', false,
      'motivo', 'TOKEN_INVALIDO',
      'account', NULL,
      'pedidos', '[]'::jsonb
    );
  END IF;

  SELECT e.id, LOWER(TRIM(e.slug))
    INTO v_empresa_id, v_empresa_slug
  FROM public.empresas e
  WHERE LOWER(TRIM(e.slug)) = v_slug
  LIMIT 1;

  IF v_empresa_id IS NULL THEN
    RETURN jsonb_build_object(
      'ok', false,
      'motivo', 'TOKEN_INVALIDO',
      'account', NULL,
      'pedidos', '[]'::jsonb
    );
  END IF;

  SELECT p.*
    INTO v_pedido
  FROM public.pedidos p
  WHERE p.id = p_pedido_id
    AND p.empresa_id = v_empresa_id
    AND p.tracking_token = v_token
  LIMIT 1;

  IF NOT FOUND THEN
    RETURN jsonb_build_object(
      'ok', false,
      'motivo', 'TOKEN_INVALIDO',
      'account', NULL,
      'pedidos', '[]'::jsonb
    );
  END IF;

  IF v_pedido.tracking_token_expires_at IS NOT NULL
     AND v_pedido.tracking_token_expires_at <= now() THEN
    RETURN jsonb_build_object(
      'ok', false,
      'motivo', 'TOKEN_EXPIRADO',
      'account', NULL,
      'pedidos', '[]'::jsonb
    );
  END IF;

  v_pj := to_jsonb(v_pedido);

  IF v_pedido.cliente_id IS NOT NULL THEN
    SELECT c.*
      INTO v_cli
    FROM public.clientes c
    WHERE c.id = v_pedido.cliente_id
      AND c.empresa_id = v_empresa_id
    LIMIT 1;

    IF FOUND THEN
      v_cj := COALESCE(to_jsonb(v_cli), '{}'::jsonb);
    END IF;
  END IF;

  v_account_id := COALESCE(v_pedido.cliente_id, v_pedido.id);

  v_nome := COALESCE(
    NULLIF(TRIM(COALESCE(v_cj->>'nome', '')), ''),
    NULLIF(TRIM(COALESCE(v_pj->>'cliente_nome', '')), ''),
    NULLIF(TRIM(COALESCE(v_pj->>'nome_cliente', '')), ''),
    'Cliente'
  );

  v_tel_norm := public.fn_normalize_br_phone_safe(
    COALESCE(
      NULLIF(TRIM(COALESCE(v_cj->>'telefone', '')), ''),
      NULLIF(TRIM(COALESCE(v_pj->>'cliente_telefone', '')), ''),
      NULLIF(TRIM(COALESCE(v_pj->>'telefone', '')), '')
    )
  );

  v_addr_logradouro := COALESCE(
    NULLIF(TRIM(COALESCE(v_pj->>'endereco', '')), ''),
    NULLIF(TRIM(COALESCE(v_pj->>'cliente_endereco', '')), ''),
    NULLIF(TRIM(COALESCE(v_pj->>'logradouro', '')), ''),
    NULLIF(TRIM(COALESCE(v_pj->>'endereco_entrega', '')), ''),
    NULLIF(TRIM(COALESCE(v_cj->>'endereco', '')), '')
  );
  v_addr_numero := COALESCE(
    NULLIF(TRIM(COALESCE(v_pj->>'numero', '')), ''),
    NULLIF(TRIM(COALESCE(v_pj->>'cliente_numero', '')), ''),
    NULLIF(TRIM(COALESCE(v_cj->>'numero', '')), ''),
    'S/N'
  );
  v_addr_bairro := COALESCE(
    NULLIF(TRIM(COALESCE(v_pj->>'bairro', '')), ''),
    NULLIF(TRIM(COALESCE(v_pj->>'cliente_bairro', '')), ''),
    NULLIF(TRIM(COALESCE(v_cj->>'bairro', '')), '')
  );
  v_addr_cidade := COALESCE(
    NULLIF(TRIM(COALESCE(v_pj->>'cidade', '')), ''),
    NULLIF(TRIM(COALESCE(v_pj->>'cliente_cidade', '')), ''),
    NULLIF(TRIM(COALESCE(v_cj->>'cidade', '')), '')
  );
  v_addr_uf := UPPER(COALESCE(
    NULLIF(TRIM(COALESCE(v_pj->>'uf', '')), ''),
    NULLIF(TRIM(COALESCE(v_pj->>'estado', '')), ''),
    NULLIF(TRIM(COALESCE(v_pj->>'cliente_uf', '')), ''),
    NULLIF(TRIM(COALESCE(v_pj->>'cliente_estado', '')), ''),
    NULLIF(TRIM(COALESCE(v_cj->>'estado', '')), ''),
    NULLIF(TRIM(COALESCE(v_cj->>'uf', '')), '')
  ));
  v_addr_ref := COALESCE(
    NULLIF(TRIM(COALESCE(v_pj->>'ponto_referencia', '')), ''),
    NULLIF(TRIM(COALESCE(v_cj->>'ponto_referencia', '')), '')
  );
  v_addr_obs := NULLIF(TRIM(COALESCE(v_pj->>'observacao_cliente', '')), '');

  -- Dados opcionais das tabelas de perfil/endereços da loja (quando presentes)
  IF v_pedido.cliente_id IS NOT NULL AND to_regclass('public.loja_cliente_perfis') IS NOT NULL THEN
    BEGIN
      SELECT
        pr.email,
        pr.avatar_url,
        COALESCE(pr.pref_promocoes, false),
        pr.pref_promocoes_em,
        COALESCE(pr.pref_atualizacoes_pedido, true),
        pr.pref_atualizacoes_pedido_em
      INTO
        v_email,
        v_avatar_url,
        v_pref_promocoes,
        v_pref_promocoes_em,
        v_pref_atualizacoes,
        v_pref_atualizacoes_em
      FROM public.loja_cliente_perfis pr
      WHERE pr.empresa_id = v_empresa_id
        AND pr.cliente_id = v_pedido.cliente_id
      LIMIT 1;
    EXCEPTION WHEN undefined_table THEN
      NULL;
    END;
  END IF;

  IF v_pedido.cliente_id IS NOT NULL AND to_regclass('public.loja_cliente_enderecos') IS NOT NULL THEN
    BEGIN
      SELECT COALESCE(
        jsonb_agg(
          jsonb_build_object(
            'id', e.id,
            'apelido', e.apelido,
            'cep', e.cep,
            'endereco', e.endereco,
            'numero', e.numero,
            'complemento', e.complemento,
            'bairro', e.bairro,
            'cidade', e.cidade,
            'estado', e.estado,
            'ponto_referencia', e.ponto_referencia,
            'observacoes', e.observacoes,
            'principal', e.principal,
            'updated_at', e.updated_at
          )
          ORDER BY e.principal DESC, e.updated_at DESC, e.created_at DESC
        ),
        '[]'::jsonb
      )
      INTO v_enderecos
      FROM public.loja_cliente_enderecos e
      WHERE e.empresa_id = v_empresa_id
        AND e.cliente_id = v_pedido.cliente_id;
    EXCEPTION WHEN undefined_table THEN
      v_enderecos := '[]'::jsonb;
    END;
  END IF;

  -- Caso não existam endereços salvos na tabela auxiliar, usa o endereço do próprio pedido/cliente
  IF jsonb_array_length(COALESCE(v_enderecos, '[]'::jsonb)) = 0
     AND COALESCE(v_addr_logradouro, '') <> '' THEN
    v_enderecos := jsonb_build_array(
      jsonb_build_object(
        'id', 'pedido-' || v_pedido.id::text,
        'apelido', 'Endereço de entrega',
        'cep', NULLIF(TRIM(COALESCE(v_cj->>'cep', '')), ''),
        'endereco', v_addr_logradouro,
        'numero', COALESCE(v_addr_numero, 'S/N'),
        'complemento', NULLIF(TRIM(COALESCE(v_pj->>'complemento', '')), ''),
        'bairro', COALESCE(v_addr_bairro, ''),
        'cidade', COALESCE(v_addr_cidade, ''),
        'estado', v_addr_uf,
        'ponto_referencia', v_addr_ref,
        'observacoes', v_addr_obs,
        'principal', true,
        'updated_at', v_pedido.created_at
      )
    );
  END IF;

  -- Histórico de pedidos EXCLUSIVAMENTE do mesmo cliente_id + empresa_id
  -- (se cliente_id estiver nulo, retorna apenas o próprio pedido do token)
  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'id', p.id,
        'codigo', COALESCE(
          NULLIF(TRIM(p.codigo_curto), ''),
          UPPER(SUBSTRING(REPLACE(p.id::text, '-', ''), 1, 8))
        ),
        'status', COALESCE(p.status, 'analise'),
        'forma_pagamento', COALESCE(p.forma_pagamento, 'nao_informado'),
        'status_pagamento', COALESCE(p.status_pagamento, 'pendente'),
        'valor_produtos', COALESCE(
          NULLIF(p.valor_produtos, 0),
          NULLIF((
            SELECT ROUND(SUM(COALESCE(pi.preco_unitario_venda, 0) * COALESCE(pi.quantidade, 1))::numeric, 2)
            FROM public.pedido_itens pi
            WHERE pi.pedido_id = p.id
          ), 0),
          GREATEST(0, ROUND((COALESCE(p.valor_total, 0) - COALESCE(p.taxa_entrega, 0))::numeric, 2)),
          0
        ),
        'taxa_entrega', COALESCE(p.taxa_entrega, 0),
        'valor_total', COALESCE(p.valor_total, 0),
        'data_entrega', p.data_entrega,
        'created_at', p.created_at,
        'itens', COALESCE((
          SELECT jsonb_agg(
            jsonb_build_object(
              'id', i.id,
              'produto_nome', i.produto_nome,
              'quantidade', COALESCE(i.quantidade, 1),
              'preco_unitario', COALESCE(i.preco_unitario_venda, 0),
              'subtotal', ROUND((COALESCE(i.quantidade, 1) * COALESCE(i.preco_unitario_venda, 0))::numeric, 2)
            )
            ORDER BY i.id ASC
          )
          FROM public.pedido_itens i
          WHERE i.pedido_id = p.id
        ), '[]'::jsonb)
      )
      ORDER BY p.created_at DESC
    ),
    '[]'::jsonb
  )
  INTO v_pedidos
  FROM public.pedidos p
  WHERE p.empresa_id = v_empresa_id
    AND (
      (v_pedido.cliente_id IS NOT NULL AND p.cliente_id = v_pedido.cliente_id)
      OR p.id = v_pedido.id
    );

  RETURN jsonb_build_object(
    'ok', true,
    'motivo', NULL,
    'empresa_id', v_empresa_id,
    'empresa_slug', v_empresa_slug,
    'cliente_id', v_pedido.cliente_id,
    'account', jsonb_build_object(
      'id', v_account_id,
      'empresa_id', v_empresa_id,
      'cliente_id', v_pedido.cliente_id,
      'telefone', v_tel_norm,
      'nome', v_nome,
      'email', v_email,
      'avatar_url', v_avatar_url,
      'status_vinculo', 'vinculado',
      'auth_metodo', 'telefone_simples',
      'qtd_correspondencias', 1,
      'pref_promocoes', COALESCE(v_pref_promocoes, false),
      'pref_promocoes_em', v_pref_promocoes_em,
      'pref_atualizacoes_pedido', COALESCE(v_pref_atualizacoes, true),
      'pref_atualizacoes_pedido_em', v_pref_atualizacoes_em,
      'cadastrado_em', COALESCE((v_cj->>'created_at')::timestamptz, v_pedido.created_at),
      'enderecos', COALESCE(v_enderecos, '[]'::jsonb)
    ),
    'pedidos', COALESCE(v_pedidos, '[]'::jsonb)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.rpc_sessao_cliente_por_token(text, uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.rpc_sessao_cliente_por_token(text, uuid, text) TO anon, authenticated;

COMMIT;
