-- =============================================================================
-- Migration: Link e Token Individual de Acompanhamento de Pedido (Lojacq)
-- Escopo: GLOBAL (todas as empresas; ZERO empresa_id hardcoded)
-- Idempotente: pode ser executada múltiplas vezes com segurança.
-- =============================================================================
-- SEGURANÇA:
-- 1) NÃO concede SELECT direto em public.clientes, pedidos ou pedido_itens para anon.
-- 2) Token aleatório opaco (36 chars hex via gen_random_bytes(18)).
-- 3) RPC pública retorna APENAS o único pedido correspondente a (empresa_slug + id + token).
-- 4) Fallback manual exige (empresa_slug + codigo + últimos dígitos do telefone) no escopo da empresa.
-- =============================================================================

BEGIN;

-- Extensão para geração criptográfica de tokens
CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- 1) Colunas de código curto e token de rastreio em public.pedidos
ALTER TABLE public.pedidos
  ADD COLUMN IF NOT EXISTS codigo_curto text;

ALTER TABLE public.pedidos
  ADD COLUMN IF NOT EXISTS tracking_token text;

ALTER TABLE public.pedidos
  ADD COLUMN IF NOT EXISTS tracking_token_expires_at timestamptz;

CREATE UNIQUE INDEX IF NOT EXISTS idx_pedidos_tracking_token
  ON public.pedidos (tracking_token)
  WHERE tracking_token IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_pedidos_empresa_codigo_curto
  ON public.pedidos (empresa_id, UPPER(codigo_curto))
  WHERE codigo_curto IS NOT NULL;

-- Backfill seguro de codigo_curto e tracking_token para pedidos existentes sem valor
UPDATE public.pedidos
SET
  codigo_curto = COALESCE(
    NULLIF(TRIM(codigo_curto), ''),
    UPPER(SUBSTRING(REPLACE(id::text, '-', ''), 1, 8))
  ),
  tracking_token = COALESCE(
    NULLIF(TRIM(tracking_token), ''),
    encode(gen_random_bytes(18), 'hex')
  ),
  tracking_token_expires_at = COALESCE(
    tracking_token_expires_at,
    now() + interval '90 days'
  )
WHERE codigo_curto IS NULL
   OR TRIM(codigo_curto) = ''
   OR tracking_token IS NULL
   OR TRIM(tracking_token) = '';

-- Trigger opcional para preencher automaticamente codigo_curto e tracking_token em novos pedidos
CREATE OR REPLACE FUNCTION public.fn_pedidos_default_tracking_fields()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.id IS NOT NULL THEN
    IF NEW.codigo_curto IS NULL OR TRIM(NEW.codigo_curto) = '' THEN
      NEW.codigo_curto := UPPER(SUBSTRING(REPLACE(NEW.id::text, '-', ''), 1, 8));
    END IF;
  END IF;
  IF NEW.tracking_token IS NULL OR TRIM(NEW.tracking_token) = '' THEN
    NEW.tracking_token := encode(gen_random_bytes(18), 'hex');
  END IF;
  IF NEW.tracking_token_expires_at IS NULL THEN
    NEW.tracking_token_expires_at := now() + interval '90 days';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_pedidos_default_tracking_fields ON public.pedidos;
CREATE TRIGGER trg_pedidos_default_tracking_fields
  BEFORE INSERT ON public.pedidos
  FOR EACH ROW
  EXECUTE FUNCTION public.fn_pedidos_default_tracking_fields();

-- 2) RPC autenticada: garante/gera token individual de rastreio para o pedido (escopo empresa_id)
CREATE OR REPLACE FUNCTION public.rpc_garantir_token_rastreio_pedido(
  p_pedido_id uuid,
  p_empresa_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_codigo text;
  v_token text;
  v_expires timestamptz;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Autenticação obrigatória para gerar token de rastreio.'
      USING ERRCODE = '42501';
  END IF;

  IF p_pedido_id IS NULL OR p_empresa_id IS NULL THEN
    RAISE EXCEPTION 'pedido_id e empresa_id são obrigatórios.'
      USING ERRCODE = '22023';
  END IF;

  SELECT codigo_curto, tracking_token, tracking_token_expires_at
    INTO v_codigo, v_token, v_expires
  FROM public.pedidos
  WHERE id = p_pedido_id
    AND empresa_id = p_empresa_id
  LIMIT 1;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Pedido não encontrado para a empresa informada.'
      USING ERRCODE = 'P0002';
  END IF;

  IF v_codigo IS NULL OR TRIM(v_codigo) = '' THEN
    v_codigo := UPPER(SUBSTRING(REPLACE(p_pedido_id::text, '-', ''), 1, 8));
  END IF;

  IF v_token IS NULL OR TRIM(v_token) = '' OR (v_expires IS NOT NULL AND v_expires <= now()) THEN
    v_token := encode(gen_random_bytes(18), 'hex');
    v_expires := now() + interval '90 days';
  END IF;

  UPDATE public.pedidos
  SET
    codigo_curto = v_codigo,
    tracking_token = v_token,
    tracking_token_expires_at = v_expires
  WHERE id = p_pedido_id
    AND empresa_id = p_empresa_id;

  RETURN jsonb_build_object(
    'pedido_id', p_pedido_id,
    'empresa_id', p_empresa_id,
    'codigo_curto', v_codigo,
    'tracking_token', v_token,
    'tracking_token_expires_at', v_expires
  );
END;
$$;

REVOKE ALL ON FUNCTION public.rpc_garantir_token_rastreio_pedido(uuid, uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.rpc_garantir_token_rastreio_pedido(uuid, uuid) FROM anon;
GRANT EXECUTE ON FUNCTION public.rpc_garantir_token_rastreio_pedido(uuid, uuid) TO authenticated;

-- Helper interno para montar payload público de UM pedido (sem histórico nem outros clientes).
-- Fonte primária: sempre o próprio registro em public.pedidos (cliente_nome, cliente_telefone,
-- endereço, número, bairro, cidade, uf, ponto de referência, itens, status e pagamento).
-- Apenas quando algum campo estiver vazio no pedido, complementa com o cliente_id daquele pedido.
CREATE OR REPLACE FUNCTION public.fn_build_public_tracked_order_payload(p_pedido_id uuid, p_empresa_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_result jsonb;
BEGIN
  SELECT jsonb_build_object(
    'pedido_id', p.id,
    'id', p.id,
    'empresa_id', p.empresa_id,
    'codigo_curto', COALESCE(NULLIF(TRIM(p.codigo_curto), ''), UPPER(SUBSTRING(REPLACE(p.id::text, '-', ''), 1, 8))),
    'cliente_nome', COALESCE(
      NULLIF(TRIM(COALESCE(pj.data->>'cliente_nome', '')), ''),
      NULLIF(TRIM(COALESCE(pj.data->>'nome_cliente', '')), ''),
      NULLIF(TRIM(COALESCE(cj.data->>'nome', '')), ''),
      'Cliente'
    ),
    'cliente_telefone', COALESCE(
      NULLIF(TRIM(COALESCE(pj.data->>'cliente_telefone', '')), ''),
      NULLIF(TRIM(COALESCE(pj.data->>'telefone', '')), ''),
      NULLIF(TRIM(COALESCE(cj.data->>'telefone', '')), '')
    ),
    'status', COALESCE(p.status, 'analise'),
    'criado_em', p.created_at,
    'data_entrega', p.data_entrega,
    'data_entrega_prevista', COALESCE(
      NULLIF(TRIM(COALESCE(pj.data->>'data_entrega_prevista', '')), ''),
      NULLIF(TRIM(COALESCE(pj.data->>'data_agendada', '')), ''),
      p.data_entrega::text
    ),
    'agendamento', NULLIF(TRIM(COALESCE(pj.data->>'agendamento', '')), ''),
    'valor_produtos', totals.subtotal_produtos,
    'subtotal_produtos', totals.subtotal_produtos,
    'taxa_entrega', COALESCE(p.taxa_entrega, 0),
    'valor_total', COALESCE(p.valor_total, 0),
    'forma_pagamento', COALESCE(p.forma_pagamento, 'nao_informado'),
    'status_pagamento', COALESCE(p.status_pagamento, 'pendente'),
    'em_rota', (p.status IN ('em_rota', 'proxima')),
    'lat', gps.latitude,
    'lng', gps.longitude,
    'precisao_m', gps.precisao_m,
    'posicao_atualizada_em', gps.atualizado_em,
    'servidor_agora', now(),
    'idade_segundos', CASE
      WHEN gps.atualizado_em IS NOT NULL THEN GREATEST(0, EXTRACT(EPOCH FROM (now() - gps.atualizado_em))::int)
      ELSE NULL
    END,
    'endereco', addr.logradouro,
    'logradouro', addr.logradouro,
    'numero', addr.numero,
    'bairro', addr.bairro,
    'cidade', addr.cidade,
    'uf', addr.uf,
    'estado', addr.uf,
    'ponto_referencia', addr.ponto_referencia,
    'observacao_cliente', addr.observacao_cliente,
    'observacoes', NULLIF(TRIM(COALESCE(pj.data->>'observacoes', '')), ''),
    'endereco_resumo', NULLIF(
      TRIM(
        CONCAT_WS(
          ' — ',
          NULLIF(CONCAT_WS(', ', addr.logradouro, addr.numero), ''),
          NULLIF(
            CONCAT_WS(
              ', ',
              addr.bairro,
              NULLIF(CONCAT_WS('/', addr.cidade, addr.uf), '')
            ),
            ''
          )
        )
      ),
      ''
    ),
    'itens', COALESCE(
      (
        SELECT jsonb_agg(
          jsonb_build_object(
            'produto_nome', pi.produto_nome,
            'quantidade', pi.quantidade,
            'preco_unitario', COALESCE(NULLIF(pi.preco_unitario_venda, 0), 0),
            'subtotal', ROUND((COALESCE(pi.preco_unitario_venda, 0) * COALESCE(pi.quantidade, 1))::numeric, 2)
          )
          ORDER BY pi.produto_nome
        )
        FROM public.pedido_itens pi
        WHERE pi.pedido_id = p.id
      ),
      '[]'::jsonb
    )
  )
  INTO v_result
  FROM public.pedidos p
  LEFT JOIN public.clientes c
    ON c.id = p.cliente_id
   AND c.empresa_id = p.empresa_id
  CROSS JOIN LATERAL (SELECT to_jsonb(p) AS data) pj
  CROSS JOIN LATERAL (SELECT COALESCE(to_jsonb(c), '{}'::jsonb) AS data) cj
  CROSS JOIN LATERAL (
    SELECT COALESCE(
      NULLIF(p.valor_produtos, 0),
      NULLIF((
        SELECT ROUND(SUM(COALESCE(pi.preco_unitario_venda, 0) * COALESCE(pi.quantidade, 1))::numeric, 2)
        FROM public.pedido_itens pi
        WHERE pi.pedido_id = p.id
      ), 0),
      GREATEST(0, ROUND((COALESCE(p.valor_total, 0) - COALESCE(p.taxa_entrega, 0))::numeric, 2)),
      0
    ) AS subtotal_produtos
  ) totals
  CROSS JOIN LATERAL (
    SELECT
      COALESCE(
        NULLIF(TRIM(COALESCE(pj.data->>'endereco', '')), ''),
        NULLIF(TRIM(COALESCE(pj.data->>'cliente_endereco', '')), ''),
        NULLIF(TRIM(COALESCE(pj.data->>'logradouro', '')), ''),
        NULLIF(TRIM(COALESCE(pj.data->>'endereco_entrega', '')), ''),
        NULLIF(TRIM(COALESCE(cj.data->>'endereco', '')), '')
      ) AS logradouro,
      COALESCE(
        NULLIF(TRIM(COALESCE(pj.data->>'numero', '')), ''),
        NULLIF(TRIM(COALESCE(pj.data->>'cliente_numero', '')), ''),
        NULLIF(TRIM(COALESCE(cj.data->>'numero', '')), '')
      ) AS numero,
      COALESCE(
        NULLIF(TRIM(COALESCE(pj.data->>'bairro', '')), ''),
        NULLIF(TRIM(COALESCE(pj.data->>'cliente_bairro', '')), ''),
        NULLIF(TRIM(COALESCE(cj.data->>'bairro', '')), '')
      ) AS bairro,
      COALESCE(
        NULLIF(TRIM(COALESCE(pj.data->>'cidade', '')), ''),
        NULLIF(TRIM(COALESCE(pj.data->>'cliente_cidade', '')), ''),
        NULLIF(TRIM(COALESCE(cj.data->>'cidade', '')), '')
      ) AS cidade,
      UPPER(COALESCE(
        NULLIF(TRIM(COALESCE(pj.data->>'uf', '')), ''),
        NULLIF(TRIM(COALESCE(pj.data->>'estado', '')), ''),
        NULLIF(TRIM(COALESCE(pj.data->>'cliente_uf', '')), ''),
        NULLIF(TRIM(COALESCE(pj.data->>'cliente_estado', '')), ''),
        NULLIF(TRIM(COALESCE(cj.data->>'estado', '')), ''),
        NULLIF(TRIM(COALESCE(cj.data->>'uf', '')), '')
      )) AS uf,
      COALESCE(
        NULLIF(TRIM(COALESCE(pj.data->>'ponto_referencia', '')), ''),
        NULLIF(TRIM(COALESCE(cj.data->>'ponto_referencia', '')), '')
      ) AS ponto_referencia,
      NULLIF(TRIM(COALESCE(pj.data->>'observacao_cliente', '')), '') AS observacao_cliente
  ) addr
  LEFT JOIN LATERAL (
    SELECT r.latitude, r.longitude, r.precisao_m, r.atualizado_em
    FROM public.rota_localizacao_atual r
    WHERE p.status IN ('em_rota', 'proxima')
      AND p.entregador_id IS NOT NULL
      AND r.entregador_id = p.entregador_id
    ORDER BY r.atualizado_em DESC
    LIMIT 1
  ) gps ON TRUE
  WHERE p.id = p_pedido_id
    AND p.empresa_id = p_empresa_id
  LIMIT 1;

  RETURN v_result;
END;
$$;

REVOKE ALL ON FUNCTION public.fn_build_public_tracked_order_payload(uuid, uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.fn_build_public_tracked_order_payload(uuid, uuid) FROM anon;
REVOKE ALL ON FUNCTION public.fn_build_public_tracked_order_payload(uuid, uuid) FROM authenticated;

-- 3) RPC pública: valida slug + pedido_id + tracking_token (NÃO expõe outros clientes/pedidos)
CREATE OR REPLACE FUNCTION public.rpc_rastrear_pedido_por_token(
  p_empresa_slug text,
  p_pedido_id uuid,
  p_token text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_slug text;
  v_token text;
  v_empresa_id uuid;
  v_expires timestamptz;
  v_payload jsonb;
BEGIN
  v_slug := LOWER(TRIM(COALESCE(p_empresa_slug, '')));
  v_token := TRIM(COALESCE(p_token, ''));

  IF v_slug = '' OR p_pedido_id IS NULL OR LENGTH(v_token) < 16 THEN
    RETURN jsonb_build_object(
      'ok', false,
      'motivo', 'TOKEN_INVALIDO',
      'pedido', NULL
    );
  END IF;

  SELECT e.id INTO v_empresa_id
  FROM public.empresas e
  WHERE LOWER(TRIM(e.slug)) = v_slug
  LIMIT 1;

  IF v_empresa_id IS NULL THEN
    RETURN jsonb_build_object(
      'ok', false,
      'motivo', 'TOKEN_INVALIDO',
      'pedido', NULL
    );
  END IF;

  SELECT p.tracking_token_expires_at
    INTO v_expires
  FROM public.pedidos p
  WHERE p.id = p_pedido_id
    AND p.empresa_id = v_empresa_id
    AND p.tracking_token = v_token
  LIMIT 1;

  IF NOT FOUND THEN
    RETURN jsonb_build_object(
      'ok', false,
      'motivo', 'TOKEN_INVALIDO',
      'pedido', NULL
    );
  END IF;

  IF v_expires IS NOT NULL AND v_expires <= now() THEN
    RETURN jsonb_build_object(
      'ok', false,
      'motivo', 'TOKEN_EXPIRADO',
      'pedido', NULL
    );
  END IF;

  v_payload := public.fn_build_public_tracked_order_payload(p_pedido_id, v_empresa_id);

  RETURN jsonb_build_object(
    'ok', (v_payload IS NOT NULL),
    'motivo', CASE WHEN v_payload IS NOT NULL THEN NULL ELSE 'TOKEN_INVALIDO' END,
    'pedido', v_payload
  );
END;
$$;

REVOKE ALL ON FUNCTION public.rpc_rastrear_pedido_por_token(text, uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.rpc_rastrear_pedido_por_token(text, uuid, text) TO anon, authenticated;

-- 4) RPC pública fallback: consulta manual apenas por código + últimos dígitos do telefone no escopo da empresa
CREATE OR REPLACE FUNCTION public.rpc_rastrear_pedido_por_codigo_telefone(
  p_empresa_slug text,
  p_codigo text,
  p_ultimos_digitos text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_slug text;
  v_codigo text;
  v_digits text;
  v_empresa_id uuid;
  v_pedido_id uuid;
  v_payload jsonb;
BEGIN
  v_slug := LOWER(TRIM(COALESCE(p_empresa_slug, '')));
  v_codigo := UPPER(REGEXP_REPLACE(TRIM(COALESCE(p_codigo, '')), '^#+', ''));
  v_digits := REGEXP_REPLACE(COALESCE(p_ultimos_digitos, ''), '\D', '', 'g');

  IF v_slug = '' OR LENGTH(v_codigo) < 4 OR LENGTH(v_digits) < 4 THEN
    RETURN jsonb_build_object(
      'ok', false,
      'motivo', 'NAO_ENCONTRADO',
      'pedido', NULL
    );
  END IF;

  SELECT e.id INTO v_empresa_id
  FROM public.empresas e
  WHERE LOWER(TRIM(e.slug)) = v_slug
  LIMIT 1;

  IF v_empresa_id IS NULL THEN
    RETURN jsonb_build_object(
      'ok', false,
      'motivo', 'NAO_ENCONTRADO',
      'pedido', NULL
    );
  END IF;

  SELECT p.id
    INTO v_pedido_id
  FROM public.pedidos p
  JOIN public.clientes c
    ON c.id = p.cliente_id
   AND c.empresa_id = v_empresa_id
  WHERE p.empresa_id = v_empresa_id
    AND (
      UPPER(COALESCE(p.codigo_curto, '')) = v_codigo
      OR UPPER(SUBSTRING(REPLACE(p.id::text, '-', ''), 1, LENGTH(v_codigo))) = v_codigo
    )
    AND RIGHT(REGEXP_REPLACE(COALESCE(c.telefone, ''), '\D', '', 'g'), LENGTH(v_digits)) = v_digits
  ORDER BY p.created_at DESC
  LIMIT 1;

  IF v_pedido_id IS NULL THEN
    RETURN jsonb_build_object(
      'ok', false,
      'motivo', 'NAO_ENCONTRADO',
      'pedido', NULL
    );
  END IF;

  v_payload := public.fn_build_public_tracked_order_payload(v_pedido_id, v_empresa_id);

  RETURN jsonb_build_object(
    'ok', (v_payload IS NOT NULL),
    'motivo', CASE WHEN v_payload IS NOT NULL THEN NULL ELSE 'NAO_ENCONTRADO' END,
    'pedido', v_payload
  );
END;
$$;

REVOKE ALL ON FUNCTION public.rpc_rastrear_pedido_por_codigo_telefone(text, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.rpc_rastrear_pedido_por_codigo_telefone(text, text, text) TO anon, authenticated;

COMMIT;
