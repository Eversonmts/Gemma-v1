-- =============================================================================
-- Migration: Endereço real do cliente (sem coluna uf) e status inicial em_analise
-- Escopo: GLOBAL / MULTI-TENANT (todas as empresas; ZERO IDs ou slugs fixos)
-- Idempotente: pode ser executada múltiplas vezes com segurança.
-- =============================================================================

BEGIN;

-- 1) RPC segura para obter o endereço real do cliente na empresa ativa
--    (public.clientes possui apenas: endereco, numero, bairro, cidade, observacoes)
CREATE OR REPLACE FUNCTION public.rpc_obter_endereco_cliente_loja(
  p_empresa_slug text,
  p_telefone text
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_slug text;
  v_empresa_id uuid;
  v_tel_norm text;
  v_cli record;
BEGIN
  v_slug := LOWER(TRIM(COALESCE(p_empresa_slug, '')));
  v_tel_norm := public.fn_normalize_br_phone_safe(p_telefone);

  IF v_slug = '' OR LENGTH(v_tel_norm) < 10 THEN
    RETURN jsonb_build_object('ok', false, 'found', false, 'cliente', NULL);
  END IF;

  SELECT e.id
    INTO v_empresa_id
  FROM public.empresas e
  WHERE LOWER(TRIM(e.slug)) = v_slug
  LIMIT 1;

  IF v_empresa_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'found', false, 'cliente', NULL);
  END IF;

  SELECT c.id, c.nome, c.telefone, c.endereco, c.numero, c.bairro, c.cidade, c.observacoes
    INTO v_cli
  FROM public.clientes c
  WHERE c.empresa_id = v_empresa_id
    AND public.fn_normalize_br_phone_safe(c.telefone) = v_tel_norm
  ORDER BY c.updated_at DESC NULLS LAST, c.created_at DESC NULLS LAST
  LIMIT 1;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', true, 'found', false, 'cliente', NULL);
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'found', true,
    'empresa_id', v_empresa_id,
    'cliente', jsonb_build_object(
      'id', v_cli.id,
      'nome', COALESCE(v_cli.nome, 'Cliente'),
      'telefone', public.fn_normalize_br_phone_safe(v_cli.telefone),
      'endereco', COALESCE(v_cli.endereco, ''),
      'numero', COALESCE(v_cli.numero, ''),
      'bairro', COALESCE(v_cli.bairro, ''),
      'cidade', COALESCE(v_cli.cidade, ''),
      'observacoes', COALESCE(v_cli.observacoes, '')
    )
  );
END;
$$;

REVOKE ALL ON FUNCTION public.rpc_obter_endereco_cliente_loja(text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.rpc_obter_endereco_cliente_loja(text, text) TO anon, authenticated;

-- 2) RPC segura para atualizar o endereço do cliente na empresa ativa (SEM coluna uf)
CREATE OR REPLACE FUNCTION public.rpc_atualizar_endereco_cliente_loja(
  p_empresa_slug text,
  p_telefone text,
  p_endereco text,
  p_numero text,
  p_bairro text,
  p_cidade text,
  p_observacoes text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_slug text;
  v_empresa_id uuid;
  v_tel_norm text;
  v_cliente_id uuid;
BEGIN
  v_slug := LOWER(TRIM(COALESCE(p_empresa_slug, '')));
  v_tel_norm := public.fn_normalize_br_phone_safe(p_telefone);

  IF v_slug = '' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Empresa não identificada.');
  END IF;

  IF LENGTH(v_tel_norm) < 10 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Telefone inválido.');
  END IF;

  SELECT e.id
    INTO v_empresa_id
  FROM public.empresas e
  WHERE LOWER(TRIM(e.slug)) = v_slug
  LIMIT 1;

  IF v_empresa_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Loja não encontrada.');
  END IF;

  SELECT c.id
    INTO v_cliente_id
  FROM public.clientes c
  WHERE c.empresa_id = v_empresa_id
    AND public.fn_normalize_br_phone_safe(c.telefone) = v_tel_norm
  ORDER BY c.updated_at DESC NULLS LAST, c.created_at DESC NULLS LAST
  LIMIT 1;

  IF v_cliente_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Cliente não encontrado para esta loja.');
  END IF;

  UPDATE public.clientes
     SET endereco = NULLIF(TRIM(COALESCE(p_endereco, '')), ''),
         numero = NULLIF(TRIM(COALESCE(p_numero, '')), ''),
         bairro = NULLIF(TRIM(COALESCE(p_bairro, '')), ''),
         cidade = NULLIF(TRIM(COALESCE(p_cidade, '')), ''),
         observacoes = COALESCE(NULLIF(TRIM(COALESCE(p_observacoes, '')), ''), observacoes),
         updated_at = now()
   WHERE id = v_cliente_id
     AND empresa_id = v_empresa_id;

  RETURN jsonb_build_object(
    'ok', true,
    'cliente_id', v_cliente_id,
    'empresa_id', v_empresa_id
  );
END;
$$;

REVOKE ALL ON FUNCTION public.rpc_atualizar_endereco_cliente_loja(text, text, text, text, text, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.rpc_atualizar_endereco_cliente_loja(text, text, text, text, text, text, text) TO anon, authenticated;

-- 3) Trigger global para garantir que TODO pedido criado pelo cliente online
--    (Loja Virtual, /pedido ou chat público) nasça com status `em_analise`.
CREATE OR REPLACE FUNCTION public.fn_pedidos_online_status_em_analise()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_json jsonb;
  v_canal text;
  v_origem text;
  v_status text;
BEGIN
  v_json := to_jsonb(NEW);
  v_canal := LOWER(TRIM(COALESCE(v_json->>'canal_origem', '')));
  v_origem := LOWER(TRIM(COALESCE(v_json->>'origem', '')));
  v_status := LOWER(TRIM(COALESCE(NEW.status, '')));

  IF (
    v_canal IN ('loja_virtual', 'chat_publico', 'chat_ia', 'pedido_rapido')
    OR v_origem IN ('loja_virtual', 'chat_publico', 'chat_ia', 'pedido_rapido')
  ) AND v_status IN ('', 'pendente', 'analise') THEN
    NEW.status := 'em_analise';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_pedidos_online_status_em_analise ON public.pedidos;
CREATE TRIGGER trg_pedidos_online_status_em_analise
  BEFORE INSERT ON public.pedidos
  FOR EACH ROW
  EXECUTE FUNCTION public.fn_pedidos_online_status_em_analise();

COMMIT;
