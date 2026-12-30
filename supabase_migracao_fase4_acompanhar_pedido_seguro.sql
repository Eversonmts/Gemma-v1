-- =============================================================================
-- LojAky — FASE 4: CONSULTA SEGURA DE PEDIDO POR TELEFONE + NÚMERO DO PEDIDO
-- =============================================================================
-- Objetivo:
--   Substituir a exposição de histórico por telefone simples por uma consulta
--   segura em duas etapas (sem criar conta, sem exigir nome/senha, sem SMS),
--   reutilizando exclusivamente as tabelas existentes:
--     - public.empresas
--     - public.clientes
--     - public.pedidos
--     - public.pedido_itens
--
-- Segurança:
--   - NÃO cria cadastro paralelo de clientes.
--   - NÃO altera dados de clientes, pedidos, produtos ou financeiro.
--   - NÃO enfraquece políticas RLS existentes.
--   - NÃO retorna custos, lucros, comissões ou informações financeiras internas.
--   - RPC restrita a service_role (chamada exclusivamente pelo backend server.ts
--     com rate limit e proteção contra tentativas automatizadas).
--
-- IMPORTANTE: Este arquivo NÃO é executado automaticamente pelo app.
--             Revise e aplique manualmente no SQL Editor do Supabase.
-- =============================================================================

BEGIN;

CREATE OR REPLACE FUNCTION public.rpc_consultar_pedido_cliente(
  p_empresa_slug text,
  p_telefone text,
  p_numero_pedido text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
DECLARE
  v_slug text := lower(btrim(COALESCE(p_empresa_slug, '')));
  v_phone_raw text := regexp_replace(COALESCE(p_telefone, ''), '\D', '', 'g');
  v_phone text;
  v_code text := lower(regexp_replace(btrim(COALESCE(p_numero_pedido, '')), '^#+|\s+', '', 'g'));
  v_empresa_id uuid;
  v_cliente_ids uuid[];
  v_match_count integer := 0;
  v_pedido record;
  v_itens jsonb := '[]'::jsonb;
  v_status_visual text;
  v_status_label text;
BEGIN
  IF v_slug = '' THEN
    RETURN jsonb_build_object('ok', false, 'codigo', 'empresa_invalida');
  END IF;

  -- Normalização de telefone brasileiro (remove DDI 55 quando 12 ou 13 dígitos)
  IF length(v_phone_raw) IN (12, 13) AND left(v_phone_raw, 2) = '55' THEN
    v_phone := substr(v_phone_raw, 3);
  ELSE
    v_phone := v_phone_raw;
  END IF;

  IF length(v_phone) < 10 OR length(v_phone) > 11 THEN
    RETURN jsonb_build_object('ok', false, 'codigo', 'telefone_invalido');
  END IF;

  SELECT e.id
    INTO v_empresa_id
    FROM public.empresas e
   WHERE lower(btrim(e.slug)) = v_slug
   LIMIT 1;

  IF v_empresa_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'codigo', 'empresa_nao_encontrada');
  END IF;

  -- Localiza TODOS os cadastros correspondentes dentro da empresa atual (sem criar novo e sem escolher arbitrariamente)
  SELECT array_agg(c.id), count(*)::integer
    INTO v_cliente_ids, v_match_count
    FROM public.clientes c
   WHERE c.empresa_id = v_empresa_id
     AND (
       CASE
         WHEN length(regexp_replace(COALESCE(c.telefone, ''), '\D', '', 'g')) IN (12, 13)
              AND left(regexp_replace(COALESCE(c.telefone, ''), '\D', '', 'g'), 2) = '55'
           THEN substr(regexp_replace(COALESCE(c.telefone, ''), '\D', '', 'g'), 3)
         ELSE regexp_replace(COALESCE(c.telefone, ''), '\D', '', 'g')
       END
     ) = v_phone;

  -- Etapa 1 (identificação sem número do pedido): nunca retorna PII nem lista de compras
  IF v_code = '' THEN
    IF COALESCE(v_match_count, 0) = 0 THEN
      RETURN jsonb_build_object(
        'ok', true,
        'etapa', 'identificacao',
        'status', 'nao_encontrado',
        'multiplos_cadastros', false,
        'confirmacao_necessaria', false
      );
    END IF;

    RETURN jsonb_build_object(
      'ok', true,
      'etapa', 'identificacao',
      'status', 'confirmacao_necessaria',
      'multiplos_cadastros', (v_match_count > 1),
      'confirmacao_necessaria', true
    );
  END IF;

  -- Etapa 2 (confirmação obrigatória com número do pedido: protocolo de 8 caracteres ou UUID completo)
  IF v_code !~ '^[0-9a-f-]{8,36}$' OR (length(v_code) < 8) THEN
    RETURN jsonb_build_object('ok', false, 'codigo', 'numero_pedido_invalido');
  END IF;

  IF COALESCE(v_match_count, 0) = 0 THEN
    RETURN jsonb_build_object('ok', true, 'etapa', 'consulta', 'encontrado', false);
  END IF;

  -- Validação quádrupla: empresa_id + cliente_id(s) do telefone + número do pedido
  SELECT
    p.id,
    p.created_at,
    p.status,
    p.data_entrega,
    COALESCE(p.valor_produtos, 0) AS valor_produtos,
    COALESCE(p.taxa_entrega, 0) AS taxa_entrega,
    COALESCE(p.valor_total, 0) AS valor_total
    INTO v_pedido
    FROM public.pedidos p
   WHERE p.empresa_id = v_empresa_id
     AND p.cliente_id = ANY(v_cliente_ids)
     AND (
       lower(p.id::text) = v_code
       OR (length(v_code) = 8 AND lower(left(p.id::text, 8)) = v_code)
     )
   LIMIT 1;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', true, 'etapa', 'consulta', 'encontrado', false);
  END IF;

  -- Mapeamento para os 5 status visuais públicos
  CASE lower(COALESCE(v_pedido.status, ''))
    WHEN 'pendente' THEN
      v_status_visual := 'pendente';
      v_status_label := 'Pendente';
    WHEN 'analise' THEN
      v_status_visual := 'em_preparacao';
      v_status_label := 'Em preparação';
    WHEN 'remarcar' THEN
      v_status_visual := 'em_preparacao';
      v_status_label := 'Em preparação';
    WHEN 'em_rota' THEN
      v_status_visual := 'em_rota';
      v_status_label := 'Em rota';
    WHEN 'proxima' THEN
      v_status_visual := 'em_rota';
      v_status_label := 'Em rota';
    WHEN 'entregue' THEN
      v_status_visual := 'entregue';
      v_status_label := 'Entregue';
    WHEN 'cancelado' THEN
      v_status_visual := 'cancelado';
      v_status_label := 'Cancelado';
    ELSE
      v_status_visual := 'pendente';
      v_status_label := 'Pendente';
  END CASE;

  -- Retorna SOMENTE nome do produto e quantidade (sem custo, lucro, comissão ou preço interno)
  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'nome', COALESCE(NULLIF(btrim(pi.produto_nome), ''), 'Produto'),
        'quantidade', COALESCE(pi.quantidade, 1)
      )
      ORDER BY pi.id
    ),
    '[]'::jsonb
  )
    INTO v_itens
    FROM public.pedido_itens pi
   WHERE pi.pedido_id = v_pedido.id;

  RETURN jsonb_build_object(
    'ok', true,
    'etapa', 'consulta',
    'encontrado', true,
    'pedido', jsonb_build_object(
      'numero_pedido', upper(left(v_pedido.id::text, 8)),
      'data_compra', v_pedido.created_at,
      'data_prevista_entrega', v_pedido.data_entrega,
      'status', v_pedido.status,
      'status_visual', v_status_visual,
      'status_label', v_status_label,
      'valor_produtos', v_pedido.valor_produtos,
      'taxa_entrega', v_pedido.taxa_entrega,
      'valor_total', v_pedido.valor_total,
      'itens', v_itens
    )
  );
END;
$$;

-- A RPC só pode ser chamada pelo backend (server.ts via service_role), nunca diretamente pelo frontend
REVOKE ALL ON FUNCTION public.rpc_consultar_pedido_cliente(text, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_consultar_pedido_cliente(text, text, text) TO service_role;

-- Opcional (recomendado após validar em produção):
-- Bloquear acesso público direto à RPC antiga que retornava todos os pedidos apenas pelo telefone.
-- Descomente somente quando tiver certeza de que nenhuma versão antiga do app depende dela:
-- REVOKE EXECUTE ON FUNCTION public.rpc_rastrear_pedido_telefone(text, text) FROM PUBLIC, anon, authenticated;

COMMIT;
