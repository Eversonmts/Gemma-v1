-- ============================================================================
-- GEMA — MIGRAÇÃO MULTIEMPRESA (PENDÊNCIAS DE ISOLAMENTO, RPCS E RLS RESTRICTIVE)
-- ============================================================================
-- Execute no Supabase SQL Editor. Script idempotente.
--
-- Ordem recomendada:
--   1. Execute este script (mantendo políticas vitrine_anon_select_* ativas
--      apenas enquanto valida o frontend novo).
--   2. Valide as RPCs loja_empresa_publica, loja_catalogo,
--      criar_pedido_loja_virtual e criar_pedido_chat_publico(p_empresa_slug...).
--   3. Promova APENAS o seu usuário da matriz como super admin (bloco 1).
--   4. Após validar a vitrine anônima via RPC, descomente e rode o bloco 7
--      para remover vitrine_anon_select_* e revogar SELECT direto de anon.
-- ============================================================================

BEGIN;

-- ----------------------------------------------------------------------------
-- 1. SUPER ADMIN & HELPER DE TENANT ATIVO
-- ----------------------------------------------------------------------------
DO $$
BEGIN
  IF to_regclass('public.usuarios_equipe') IS NOT NULL THEN
    ALTER TABLE public.usuarios_equipe
      ADD COLUMN IF NOT EXISTS is_super_admin boolean NOT NULL DEFAULT false;
  END IF;
  IF to_regclass('public.empresas') IS NOT NULL THEN
    ALTER TABLE public.empresas
      ADD COLUMN IF NOT EXISTS dominio_customizado text;
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.is_super_admin()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.usuarios_equipe AS u
    WHERE auth.uid() IS NOT NULL
      AND u.auth_user_id = auth.uid()
      AND u.ativo IS TRUE
      AND COALESCE(u.is_super_admin, false) IS TRUE
  );
$$;

CREATE OR REPLACE FUNCTION public.current_empresa_id()
RETURNS uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT u.empresa_id
  FROM public.usuarios_equipe AS u
  WHERE auth.uid() IS NOT NULL
    AND u.auth_user_id = auth.uid()
    AND u.ativo IS TRUE
  LIMIT 1;
$$;

REVOKE ALL ON FUNCTION public.is_super_admin() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.current_empresa_id() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_super_admin() TO authenticated;
GRANT EXECUTE ON FUNCTION public.current_empresa_id() TO authenticated;

-- IMPORTANTE (execute manualmente substituindo pelo seu e-mail):
-- UPDATE public.usuarios_equipe
-- SET is_super_admin = true
-- WHERE lower(email) = 'seu-email-super-admin@dominio.com'
--   AND perfil = 'admin';

-- ----------------------------------------------------------------------------
-- 2. RPC PÚBLICA: public.loja_empresa_publica(p_slug)
--    NÃO expõe valor_mensalidade, proximo_vencimento ou dados internos de SaaS.
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.loja_empresa_publica(p_slug text)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_slug text := pg_catalog.lower(pg_catalog.btrim(COALESCE(p_slug, '')));
  v_row jsonb;
BEGIN
  IF v_slug = '' THEN
    RETURN NULL;
  END IF;

  SELECT pg_catalog.jsonb_build_object(
    'id', e.id,
    'nome', e.nome,
    'slug', e.slug,
    'logo_url', e.logo_url,
    'favicon_url', e.favicon_url,
    'cor_primaria', e.cor_primaria,
    'cor_secundaria', e.cor_secundaria,
    'seo_titulo', e.seo_titulo,
    'seo_descricao', e.seo_descricao,
    'seo_imagem_url', e.seo_imagem_url,
    'whatsapp_oficial', e.whatsapp_oficial,
    'chave_pix', e.chave_pix,
    'metodos_pagamento', e.metodos_pagamento,
    'modulos_ativos', e.modulos_ativos,
    'status_assinatura', e.status_assinatura,
    'dominio_customizado', e.dominio_customizado
  )
  INTO v_row
  FROM public.empresas AS e
  WHERE pg_catalog.regexp_replace(
          pg_catalog.regexp_replace(
            pg_catalog.lower(pg_catalog.btrim(COALESCE(e.dominio_customizado, ''))),
            '^https?://',
            ''
          ),
          '/.*$',
          ''
        ) = v_slug
     OR pg_catalog.lower(e.slug) = v_slug
  ORDER BY CASE
    WHEN pg_catalog.regexp_replace(
           pg_catalog.regexp_replace(
             pg_catalog.lower(pg_catalog.btrim(COALESCE(e.dominio_customizado, ''))),
             '^https?://',
             ''
           ),
           '/.*$',
           ''
         ) = v_slug
    THEN 0 ELSE 1 END
  LIMIT 1;

  RETURN v_row;
END;
$$;

REVOKE ALL ON FUNCTION public.loja_empresa_publica(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.loja_empresa_publica(text) TO anon, authenticated;

-- ----------------------------------------------------------------------------
-- 3. RPC PÚBLICA: public.loja_catalogo(p_slug)
--    Retorna apenas dados públicos do tenant (sem preco_custo, valor_mensalidade,
--    proximo_vencimento, prompt_instrucoes_vendas ou credenciais).
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.loja_catalogo(p_slug text)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_slug text := pg_catalog.lower(pg_catalog.btrim(COALESCE(p_slug, '')));
  v_empresa_id uuid;
  v_empresa jsonb;
  v_config jsonb;
  v_produtos jsonb := '[]'::jsonb;
  v_variacoes jsonb := '[]'::jsonb;
  v_taxas jsonb := '[]'::jsonb;
  v_vendedores jsonb := '[]'::jsonb;
BEGIN
  IF v_slug = '' THEN
    RAISE EXCEPTION 'Slug da empresa não informado.' USING ERRCODE = '22023';
  END IF;

  SELECT
    e.id,
    pg_catalog.jsonb_build_object(
      'id', e.id,
      'nome', e.nome,
      'slug', e.slug,
      'logo_url', e.logo_url,
      'favicon_url', e.favicon_url,
      'cor_primaria', e.cor_primaria,
      'cor_secundaria', e.cor_secundaria,
      'seo_titulo', e.seo_titulo,
      'seo_descricao', e.seo_descricao,
      'seo_imagem_url', e.seo_imagem_url,
      'whatsapp_oficial', e.whatsapp_oficial,
      'chave_pix', e.chave_pix,
      'metodos_pagamento', e.metodos_pagamento,
      'modulos_ativos', e.modulos_ativos,
      'status_assinatura', e.status_assinatura,
      'dominio_customizado', e.dominio_customizado
    )
  INTO v_empresa_id, v_empresa
  FROM public.empresas AS e
  WHERE pg_catalog.regexp_replace(
          pg_catalog.regexp_replace(
            pg_catalog.lower(pg_catalog.btrim(COALESCE(e.dominio_customizado, ''))),
            '^https?://',
            ''
          ),
          '/.*$',
          ''
        ) = v_slug
     OR pg_catalog.lower(e.slug) = v_slug
  ORDER BY CASE
    WHEN pg_catalog.regexp_replace(
           pg_catalog.regexp_replace(
             pg_catalog.lower(pg_catalog.btrim(COALESCE(e.dominio_customizado, ''))),
             '^https?://',
             ''
           ),
           '/.*$',
           ''
         ) = v_slug
    THEN 0 ELSE 1 END
  LIMIT 1;

  IF v_empresa_id IS NULL THEN
    RETURN NULL;
  END IF;

  -- Configuração pública (sem prompt interno de IA)
  IF to_regclass('public.configuracao_atendimento_ia') IS NOT NULL THEN
    SELECT pg_catalog.jsonb_build_object(
      'loja_ativa', COALESCE((pg_catalog.to_jsonb(c)->>'loja_ativa')::boolean, true),
      'nome_atendente', c.nome_atendente,
      'nome_loja', c.nome_atendente,
      'slogan', pg_catalog.to_jsonb(c)->>'slogan',
      'banner_url', pg_catalog.to_jsonb(c)->>'banner_url',
      'logo_url', COALESCE(pg_catalog.to_jsonb(c)->>'logo_url', c.foto_perfil_url),
      'foto_perfil_url', c.foto_perfil_url,
      'telefone_contato', c.telefone_contato,
      'whatsapp_contato', c.telefone_contato,
      'chave_pix', pg_catalog.to_jsonb(c)->>'chave_pix',
      'usar_ia_google', COALESCE(c.usar_ia_google, false),
      'mensagem_boas_vindas', c.mensagem_boas_vindas,
      'taxa_entrega_padrao', COALESCE(
        (pg_catalog.to_jsonb(c)->>'taxa_entrega_padrao')::numeric,
        c.taxa_entrega_padrao_fallback,
        15
      ),
      'taxa_entrega_padrao_fallback', COALESCE(c.taxa_entrega_padrao_fallback, 15),
      'regras_entrega', pg_catalog.to_jsonb(c)->>'regras_entrega'
    )
    INTO v_config
    FROM public.configuracao_atendimento_ia AS c
    WHERE c.empresa_id = v_empresa_id
    LIMIT 1;
  END IF;

  -- Produtos públicos (EXCLUI explicitamente preco_custo)
  SELECT COALESCE(pg_catalog.jsonb_agg(item ORDER BY item->>'nome'), '[]'::jsonb)
  INTO v_produtos
  FROM (
    SELECT pg_catalog.jsonb_build_object(
      'id', p.id,
      'nome', p.nome,
      'variacao', p.variacao,
      'tipo_produto', p.tipo_produto,
      'produto_raiz_id', p.produto_raiz_id,
      'quantidade_por_kit', p.quantidade_por_kit,
      'preco_venda', p.preco_venda,
      'estoque_atual', COALESCE(p.estoque_atual, 0),
      'estoque_disponivel', COALESCE(p.estoque_atual, 0),
      'ativo', COALESCE(p.ativo, true),
      'exibir_loja_virtual', COALESCE((pg_catalog.to_jsonb(p)->>'exibir_loja_virtual')::boolean, true),
      'tipo_venda', COALESCE(pg_catalog.to_jsonb(p)->>'tipo_venda', 'ambos'),
      'descricao', pg_catalog.to_jsonb(p)->>'descricao',
      'categoria', pg_catalog.to_jsonb(p)->>'categoria',
      'imagem_url', pg_catalog.to_jsonb(p)->>'imagem_url'
    ) AS item
    FROM public.produtos AS p
    WHERE p.empresa_id = v_empresa_id
      AND COALESCE(p.ativo, true) IS TRUE
      AND COALESCE((pg_catalog.to_jsonb(p)->>'exibir_loja_virtual')::boolean, true) IS TRUE
  ) AS sub;

  -- Variações ativas da própria empresa
  IF to_regclass('public.produto_variacoes') IS NOT NULL THEN
    SELECT COALESCE(pg_catalog.jsonb_agg(
      pg_catalog.jsonb_build_object(
        'id', v.id,
        'produto_id', v.produto_id,
        'codigo_sku', v.codigo_sku,
        'tamanho', v.tamanho,
        'cor', v.cor,
        'estoque_qtd', COALESCE(v.estoque_qtd, 0),
        'preco_override', v.preco_override,
        'foto_url', v.foto_url,
        'ativo', COALESCE(v.ativo, true)
      ) ORDER BY v.codigo_sku
    ), '[]'::jsonb)
    INTO v_variacoes
    FROM public.produto_variacoes AS v
    WHERE v.empresa_id = v_empresa_id
      AND COALESCE(v.ativo, true) IS TRUE;
  END IF;

  -- Taxas de entrega ativas da própria empresa
  IF to_regclass('public.taxas_entrega_bairros') IS NOT NULL THEN
    SELECT COALESCE(pg_catalog.jsonb_agg(
      pg_catalog.jsonb_build_object(
        'id', t.id,
        'cidade', COALESCE(pg_catalog.to_jsonb(t)->>'cidade', ''),
        'bairro', COALESCE(pg_catalog.to_jsonb(t)->>'bairro', pg_catalog.to_jsonb(t)->>'bairro_ou_regiao', ''),
        'valor', COALESCE((pg_catalog.to_jsonb(t)->>'valor')::numeric, (pg_catalog.to_jsonb(t)->>'valor_taxa')::numeric, 0),
        'ativo', COALESCE((pg_catalog.to_jsonb(t)->>'ativo')::boolean, true)
      )
    ), '[]'::jsonb)
    INTO v_taxas
    FROM public.taxas_entrega_bairros AS t
    WHERE t.empresa_id = v_empresa_id
      AND COALESCE((pg_catalog.to_jsonb(t)->>'ativo')::boolean, true) IS TRUE;
  END IF;

  -- Vendedores ativos (apenas id, nome, slug_loja — sem e-mail/telefone/pix)
  SELECT COALESCE(pg_catalog.jsonb_agg(
    pg_catalog.jsonb_build_object(
      'id', u.id,
      'nome', u.nome,
      'slug_loja', pg_catalog.to_jsonb(u)->>'slug_loja'
    ) ORDER BY u.nome
  ), '[]'::jsonb)
  INTO v_vendedores
  FROM public.usuarios_equipe AS u
  WHERE u.empresa_id = v_empresa_id
    AND u.ativo IS TRUE
    AND u.perfil = 'vendedor';

  RETURN pg_catalog.jsonb_build_object(
    'empresa', v_empresa,
    'configuracao', v_config,
    'produtos', v_produtos,
    'variacoes', v_variacoes,
    'taxas', v_taxas,
    'vendedores', v_vendedores
  );
END;
$$;

REVOKE ALL ON FUNCTION public.loja_catalogo(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.loja_catalogo(text) TO anon, authenticated;

-- ----------------------------------------------------------------------------
-- 4. CHECKOUT PÚBLICO ISOLADO POR p_empresa_slug
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.criar_pedido_loja_virtual(
  p_empresa_slug text,
  p_cliente_nome text,
  p_cliente_telefone text,
  p_endereco text,
  p_numero text,
  p_bairro text,
  p_cidade text,
  p_estado text DEFAULT NULL,
  p_ponto_referencia text DEFAULT NULL,
  p_observacao_cliente text DEFAULT NULL,
  p_forma_pagamento text DEFAULT 'pix',
  p_itens jsonb DEFAULT '[]'::jsonb,
  p_vendedor_slug text DEFAULT NULL,
  p_is_revenda boolean DEFAULT false,
  p_taxa_entrega numeric DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_slug text := pg_catalog.lower(pg_catalog.btrim(COALESCE(p_empresa_slug, '')));
  v_empresa_id uuid;
  v_status_assinatura text;
  v_phone text := pg_catalog.regexp_replace(COALESCE(p_cliente_telefone, ''), '\D', '', 'g');
  v_cliente_id uuid;
  v_vendedor_id uuid := NULL;
  v_vendedor_nome text := NULL;
  v_valor_produtos numeric := 0;
  v_custo_total numeric := 0;
  v_taxa numeric := GREATEST(0, COALESCE(p_taxa_entrega, 0));
  v_valor_total numeric := 0;
  v_pedido_id uuid;
  v_item jsonb;
  v_prod record;
  v_qty integer;
  v_unit_cost numeric;
  v_pay text := CASE pg_catalog.lower(COALESCE(p_forma_pagamento, 'pix'))
    WHEN 'dinheiro' THEN 'dinheiro'
    WHEN 'cartao' THEN 'cartao'
    ELSE 'pix'
  END;
  v_obs text;
BEGIN
  IF v_slug = '' THEN
    RAISE EXCEPTION 'Empresa não informada (p_empresa_slug obrigatório).' USING ERRCODE = '22023';
  END IF;

  SELECT e.id, e.status_assinatura
  INTO v_empresa_id, v_status_assinatura
  FROM public.empresas AS e
  WHERE pg_catalog.regexp_replace(
          pg_catalog.regexp_replace(
            pg_catalog.lower(pg_catalog.btrim(COALESCE(e.dominio_customizado, ''))),
            '^https?://',
            ''
          ),
          '/.*$',
          ''
        ) = v_slug
     OR pg_catalog.lower(e.slug) = v_slug
  ORDER BY CASE
    WHEN pg_catalog.regexp_replace(
           pg_catalog.regexp_replace(
             pg_catalog.lower(pg_catalog.btrim(COALESCE(e.dominio_customizado, ''))),
             '^https?://',
             ''
           ),
           '/.*$',
           ''
         ) = v_slug
    THEN 0 ELSE 1 END
  LIMIT 1;

  IF v_empresa_id IS NULL THEN
    RAISE EXCEPTION 'Empresa não encontrada para o slug informado.' USING ERRCODE = 'P0002';
  END IF;

  IF pg_catalog.lower(COALESCE(v_status_assinatura, 'ativa')) = 'bloqueada' THEN
    RAISE EXCEPTION 'Esta loja está temporariamente indisponível.' USING ERRCODE = '42501';
  END IF;

  IF pg_catalog.length(v_phone) IN (12, 13) AND pg_catalog.left(v_phone, 2) = '55' THEN
    v_phone := pg_catalog.substring(v_phone FROM 3);
  END IF;
  IF pg_catalog.length(v_phone) = 10 THEN
    v_phone := pg_catalog.left(v_phone, 2) || '9' || pg_catalog.substring(v_phone FROM 3);
  END IF;
  IF pg_catalog.length(v_phone) < 10 THEN
    RAISE EXCEPTION 'WhatsApp inválido.' USING ERRCODE = '22023';
  END IF;

  IF pg_catalog.jsonb_typeof(COALESCE(p_itens, '[]'::jsonb)) <> 'array'
     OR pg_catalog.jsonb_array_length(COALESCE(p_itens, '[]'::jsonb)) = 0 THEN
    RAISE EXCEPTION 'Adicione pelo menos 1 produto ao pedido.' USING ERRCODE = '22023';
  END IF;

  -- Resolve vendedor exclusivamente dentro da mesma empresa
  IF COALESCE(pg_catalog.btrim(p_vendedor_slug), '') <> '' THEN
    SELECT u.id, u.nome
    INTO v_vendedor_id, v_vendedor_nome
    FROM public.usuarios_equipe AS u
    WHERE u.empresa_id = v_empresa_id
      AND u.ativo IS TRUE
      AND (
        pg_catalog.lower(COALESCE(pg_catalog.to_jsonb(u)->>'slug_loja', '')) = pg_catalog.lower(pg_catalog.btrim(p_vendedor_slug))
        OR pg_catalog.lower(pg_catalog.btrim(u.nome)) = pg_catalog.lower(pg_catalog.btrim(p_vendedor_slug))
        OR u.id::text = pg_catalog.btrim(p_vendedor_slug)
      )
    LIMIT 1;
  END IF;

  -- Calcula totais e custo no servidor (apenas produtos do mesmo tenant)
  FOR v_item IN SELECT * FROM pg_catalog.jsonb_array_elements(p_itens) LOOP
    v_qty := GREATEST(1, COALESCE((v_item->>'quantidade')::integer, 1));
    SELECT p.id, p.nome, p.preco_venda, p.preco_custo, p.tipo_produto, p.produto_raiz_id, p.quantidade_por_kit
    INTO v_prod
    FROM public.produtos AS p
    WHERE p.id = (v_item->>'produto_id')::uuid
      AND p.empresa_id = v_empresa_id
      AND COALESCE(p.ativo, true) IS TRUE
    LIMIT 1;

    IF v_prod.id IS NULL THEN
      RAISE EXCEPTION 'Produto inválido para esta loja.' USING ERRCODE = 'P0002';
    END IF;

    v_unit_cost := COALESCE(v_prod.preco_custo, 0);
    IF v_unit_cost <= 0 AND v_prod.tipo_produto = 'kit' AND v_prod.produto_raiz_id IS NOT NULL THEN
      SELECT COALESCE(r.preco_custo, 0) * GREATEST(1, COALESCE(v_prod.quantidade_por_kit, 1))
      INTO v_unit_cost
      FROM public.produtos AS r
      WHERE r.id = v_prod.produto_raiz_id
        AND r.empresa_id = v_empresa_id
      LIMIT 1;
    END IF;

    v_valor_produtos := v_valor_produtos + (COALESCE(v_prod.preco_venda, 0) * v_qty);
    v_custo_total := v_custo_total + (COALESCE(v_unit_cost, 0) * v_qty);
  END LOOP;

  v_valor_total := v_valor_produtos + v_taxa;

  -- Reutiliza ou cria cliente dentro da mesma empresa
  SELECT c.id
  INTO v_cliente_id
  FROM public.clientes AS c
  WHERE c.empresa_id = v_empresa_id
    AND pg_catalog.regexp_replace(COALESCE(c.telefone, ''), '\D', '', 'g') = v_phone
  LIMIT 1;

  IF v_cliente_id IS NOT NULL THEN
    UPDATE public.clientes
    SET
      nome = pg_catalog.btrim(p_cliente_nome),
      endereco = COALESCE(NULLIF(pg_catalog.btrim(p_endereco), ''), endereco),
      numero = COALESCE(NULLIF(pg_catalog.btrim(p_numero), ''), numero),
      bairro = COALESCE(NULLIF(pg_catalog.btrim(p_bairro), ''), bairro),
      cidade = COALESCE(NULLIF(pg_catalog.btrim(p_cidade), ''), cidade),
      tipo_cliente = CASE WHEN p_is_revenda THEN 'revenda' ELSE tipo_cliente END
    WHERE id = v_cliente_id
      AND empresa_id = v_empresa_id;
  ELSE
    INSERT INTO public.clientes (
      empresa_id, nome, telefone, endereco, numero, bairro, cidade,
      observacoes, tipo_cliente, taxa_entrega_padrao, saldo_devedor, vendedor_id
    )
    VALUES (
      v_empresa_id,
      pg_catalog.btrim(p_cliente_nome),
      v_phone,
      NULLIF(pg_catalog.btrim(p_endereco), ''),
      NULLIF(pg_catalog.btrim(p_numero), ''),
      NULLIF(pg_catalog.btrim(p_bairro), ''),
      NULLIF(pg_catalog.btrim(p_cidade), ''),
      NULLIF(pg_catalog.concat_ws(' • ',
        CASE WHEN COALESCE(pg_catalog.btrim(p_ponto_referencia), '') <> '' THEN 'Ref: ' || pg_catalog.btrim(p_ponto_referencia) END,
        NULLIF(pg_catalog.btrim(p_observacao_cliente), '')
      ), ''),
      CASE WHEN p_is_revenda THEN 'revenda' ELSE 'final' END,
      0,
      0,
      v_vendedor_id
    )
    RETURNING id INTO v_cliente_id;
  END IF;

  v_obs := pg_catalog.concat_ws(' • ',
    'Pedido via Loja Virtual (' || CASE WHEN p_is_revenda THEN 'Revenda' ELSE 'Consumidor Final' END || ')',
    CASE WHEN COALESCE(pg_catalog.btrim(p_cidade), '') <> '' THEN 'Cidade/UF: ' || pg_catalog.btrim(p_cidade) || COALESCE(' - ' || NULLIF(pg_catalog.upper(pg_catalog.btrim(p_estado)), ''), '') END,
    CASE WHEN COALESCE(pg_catalog.btrim(p_ponto_referencia), '') <> '' THEN 'Ponto de ref.: ' || pg_catalog.btrim(p_ponto_referencia) END,
    CASE WHEN COALESCE(pg_catalog.btrim(p_observacao_cliente), '') <> '' THEN 'Obs. cliente: ' || pg_catalog.btrim(p_observacao_cliente) END,
    'Pagamento na entrega: ' || v_pay,
    CASE WHEN v_vendedor_nome IS NOT NULL THEN 'Link vendedor: ' || v_vendedor_nome END
  );

  INSERT INTO public.pedidos (
    empresa_id, cliente_id, cliente_nome, vendedor_id, vendedor_nome,
    status, origem, forma_pagamento, status_pagamento,
    valor_produtos, taxa_entrega, valor_total, custo_total_produtos, lucro_estimado,
    observacoes
  )
  VALUES (
    v_empresa_id, v_cliente_id, pg_catalog.btrim(p_cliente_nome), v_vendedor_id, v_vendedor_nome,
    'analise', 'loja_virtual', v_pay, 'aguardando',
    v_valor_produtos, v_taxa, v_valor_total, v_custo_total, (v_valor_produtos - v_custo_total),
    v_obs
  )
  RETURNING id INTO v_pedido_id;

  FOR v_item IN SELECT * FROM pg_catalog.jsonb_array_elements(p_itens) LOOP
    v_qty := GREATEST(1, COALESCE((v_item->>'quantidade')::integer, 1));
    SELECT p.id, p.nome, p.preco_venda, p.preco_custo, p.tipo_produto, p.produto_raiz_id, p.quantidade_por_kit
    INTO v_prod
    FROM public.produtos AS p
    WHERE p.id = (v_item->>'produto_id')::uuid
      AND p.empresa_id = v_empresa_id
    LIMIT 1;

    v_unit_cost := COALESCE(v_prod.preco_custo, 0);
    IF v_unit_cost <= 0 AND v_prod.tipo_produto = 'kit' AND v_prod.produto_raiz_id IS NOT NULL THEN
      SELECT COALESCE(r.preco_custo, 0) * GREATEST(1, COALESCE(v_prod.quantidade_por_kit, 1))
      INTO v_unit_cost
      FROM public.produtos AS r
      WHERE r.id = v_prod.produto_raiz_id
        AND r.empresa_id = v_empresa_id
      LIMIT 1;
    END IF;

    INSERT INTO public.pedido_itens (
      pedido_id, produto_id, produto_nome, quantidade, preco_unitario_venda, preco_unitario_custo
    )
    VALUES (
      v_pedido_id, v_prod.id, v_prod.nome, v_qty, COALESCE(v_prod.preco_venda, 0), COALESCE(v_unit_cost, 0)
    );
  END LOOP;

  RETURN pg_catalog.jsonb_build_object(
    'pedido_id', v_pedido_id,
    'empresa_id', v_empresa_id,
    'valor_produtos', v_valor_produtos,
    'taxa_entrega', v_taxa,
    'valor_total', v_valor_total,
    'telefone_normalizado', v_phone
  );
END;
$$;

REVOKE ALL ON FUNCTION public.criar_pedido_loja_virtual(
  text, text, text, text, text, text, text, text, text, text, text, jsonb, text, boolean, numeric
) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.criar_pedido_loja_virtual(
  text, text, text, text, text, text, text, text, text, text, text, jsonb, text, boolean, numeric
) TO anon, authenticated;

-- Versão multiempresa de criar_pedido_chat_publico exigindo p_empresa_slug
CREATE OR REPLACE FUNCTION public.criar_pedido_chat_publico(
  p_empresa_slug text,
  p_vendedor_slug text,
  p_cliente_nome text,
  p_cliente_telefone text,
  p_endereco text,
  p_bairro text,
  p_produto_id uuid,
  p_quantidade integer,
  p_taxa_entrega numeric,
  p_forma_pagamento text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_res jsonb;
BEGIN
  v_res := public.criar_pedido_loja_virtual(
    p_empresa_slug => p_empresa_slug,
    p_cliente_nome => p_cliente_nome,
    p_cliente_telefone => p_cliente_telefone,
    p_endereco => p_endereco,
    p_numero => '',
    p_bairro => p_bairro,
    p_cidade => '',
    p_estado => NULL,
    p_ponto_referencia => NULL,
    p_observacao_cliente => 'Origem: Chat Público',
    p_forma_pagamento => p_forma_pagamento,
    p_itens => pg_catalog.jsonb_build_array(
      pg_catalog.jsonb_build_object(
        'produto_id', p_produto_id,
        'quantidade', GREATEST(1, COALESCE(p_quantidade, 1))
      )
    ),
    p_vendedor_slug => NULLIF(pg_catalog.btrim(p_vendedor_slug), 'loja'),
    p_is_revenda => false,
    p_taxa_entrega => p_taxa_entrega
  );

  UPDATE public.pedidos
  SET origem = 'chat_ia'
  WHERE id = (v_res->>'pedido_id')::uuid;

  RETURN v_res;
END;
$$;

REVOKE ALL ON FUNCTION public.criar_pedido_chat_publico(
  text, text, text, text, text, text, uuid, integer, numeric, text
) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.criar_pedido_chat_publico(
  text, text, text, text, text, text, uuid, integer, numeric, text
) TO anon, authenticated;

-- ----------------------------------------------------------------------------
-- 5. POLÍTICAS RESTRICTIVE (ISOLAMENTO POR EMPRESA + PERFIL INTERNO)
--    Políticas RESTRICTIVE são aplicadas com AND sobre todas as PERMISSIVE,
--    garantindo que nenhuma política genérica por empresa_id libere acesso
--    indevido entre vendedor e financeiro/admin.
-- ----------------------------------------------------------------------------
DO $$
BEGIN
  -- 5.1 Empresas: super admin vê todas; demais veem somente a própria empresa
  IF to_regclass('public.empresas') IS NOT NULL THEN
    DROP POLICY IF EXISTS "restrictive_empresas_tenant" ON public.empresas;
    CREATE POLICY "restrictive_empresas_tenant"
      ON public.empresas
      AS RESTRICTIVE
      FOR SELECT
      TO authenticated
      USING (public.is_super_admin() OR id = public.current_empresa_id());

    DROP POLICY IF EXISTS "restrictive_empresas_write_super" ON public.empresas;
    CREATE POLICY "restrictive_empresas_write_super"
      ON public.empresas
      AS RESTRICTIVE
      FOR ALL
      TO authenticated
      USING (public.is_super_admin() OR (id = public.current_empresa_id() AND public.is_admin()))
      WITH CHECK (public.is_super_admin() OR (id = public.current_empresa_id() AND public.is_admin()));
  END IF;

  -- 5.2 SaaS Faturas: exclusivo do Super Admin
  IF to_regclass('public.saas_faturas') IS NOT NULL THEN
    ALTER TABLE public.saas_faturas ENABLE ROW LEVEL SECURITY;
    REVOKE ALL ON public.saas_faturas FROM anon;
    DROP POLICY IF EXISTS "restrictive_saas_faturas_super" ON public.saas_faturas;
    CREATE POLICY "restrictive_saas_faturas_super"
      ON public.saas_faturas
      AS RESTRICTIVE
      FOR ALL
      TO authenticated
      USING (public.is_super_admin())
      WITH CHECK (public.is_super_admin());
  END IF;

  -- 5.3 Financeiro: bloqueia vendedor sem ver_financeiro dentro da mesma empresa
  IF to_regclass('public.movimentacoes_financeiras') IS NOT NULL THEN
    DROP POLICY IF EXISTS "restrictive_mov_fin_perfil" ON public.movimentacoes_financeiras;
    CREATE POLICY "restrictive_mov_fin_perfil"
      ON public.movimentacoes_financeiras
      AS RESTRICTIVE
      FOR SELECT
      TO authenticated
      USING (
        public.is_super_admin()
        OR (
          empresa_id = public.current_empresa_id()
          AND (public.is_admin() OR public.has_permission('ver_financeiro'))
        )
      );
  END IF;

  IF to_regclass('public.financeiro_contas_receber') IS NOT NULL THEN
    DROP POLICY IF EXISTS "restrictive_contas_receber_perfil" ON public.financeiro_contas_receber;
    CREATE POLICY "restrictive_contas_receber_perfil"
      ON public.financeiro_contas_receber
      AS RESTRICTIVE
      FOR SELECT
      TO authenticated
      USING (
        public.is_super_admin()
        OR (
          empresa_id = public.current_empresa_id()
          AND (
            public.is_admin()
            OR public.has_permission('ver_financeiro')
            OR public.has_permission('gerenciar_fiado_revenda')
          )
        )
      );
  END IF;

  IF to_regclass('public.financeiro_recebimentos') IS NOT NULL THEN
    DROP POLICY IF EXISTS "restrictive_recebimentos_perfil" ON public.financeiro_recebimentos;
    CREATE POLICY "restrictive_recebimentos_perfil"
      ON public.financeiro_recebimentos
      AS RESTRICTIVE
      FOR SELECT
      TO authenticated
      USING (
        public.is_super_admin()
        OR (
          empresa_id = public.current_empresa_id()
          AND (
            public.is_admin()
            OR public.has_permission('ver_financeiro')
            OR public.has_permission('gerenciar_fiado_revenda')
          )
        )
      );
  END IF;

  -- 5.4 Comissões / fechamentos / anúncios: vendedor vê apenas os próprios registros
  IF to_regclass('public.comissao_pagamentos') IS NOT NULL THEN
    DROP POLICY IF EXISTS "restrictive_comissao_pag_perfil" ON public.comissao_pagamentos;
    CREATE POLICY "restrictive_comissao_pag_perfil"
      ON public.comissao_pagamentos
      AS RESTRICTIVE
      FOR SELECT
      TO authenticated
      USING (
        public.is_super_admin()
        OR (
          empresa_id = public.current_empresa_id()
          AND (
            public.is_admin()
            OR public.has_permission('ver_financeiro')
            OR vendedor_id = public.current_equipe_id()
          )
        )
      );
  END IF;

  IF to_regclass('public.fechamentos_semanais_vendedor') IS NOT NULL THEN
    DROP POLICY IF EXISTS "restrictive_fechamentos_perfil" ON public.fechamentos_semanais_vendedor;
    CREATE POLICY "restrictive_fechamentos_perfil"
      ON public.fechamentos_semanais_vendedor
      AS RESTRICTIVE
      FOR SELECT
      TO authenticated
      USING (
        public.is_super_admin()
        OR (
          empresa_id = public.current_empresa_id()
          AND (
            public.is_admin()
            OR public.has_permission('ver_financeiro')
            OR vendedor_id = public.current_equipe_id()
          )
        )
      );
  END IF;

  IF to_regclass('public.vendedor_anuncios') IS NOT NULL THEN
    DROP POLICY IF EXISTS "restrictive_vendedor_anuncios_perfil" ON public.vendedor_anuncios;
    CREATE POLICY "restrictive_vendedor_anuncios_perfil"
      ON public.vendedor_anuncios
      AS RESTRICTIVE
      FOR SELECT
      TO authenticated
      USING (
        public.is_super_admin()
        OR (
          empresa_id = public.current_empresa_id()
          AND (
            public.is_admin()
            OR public.has_permission('ver_financeiro')
            OR vendedor_id = public.current_equipe_id()
          )
        )
      );
  END IF;

  -- 5.5 Auditoria: apenas admin ou ver_historico_geral da própria empresa
  IF to_regclass('public.historico_auditoria') IS NOT NULL THEN
    DROP POLICY IF EXISTS "restrictive_auditoria_perfil" ON public.historico_auditoria;
    CREATE POLICY "restrictive_auditoria_perfil"
      ON public.historico_auditoria
      AS RESTRICTIVE
      FOR SELECT
      TO authenticated
      USING (
        public.is_super_admin()
        OR (
          empresa_id = public.current_empresa_id()
          AND (public.is_admin() OR public.has_permission('ver_historico_geral'))
        )
      );
  END IF;

  -- 5.6 Pedidos: isola vendedor aos próprios pedidos quando não for admin
  IF to_regclass('public.pedidos') IS NOT NULL THEN
    DROP POLICY IF EXISTS "restrictive_pedidos_perfil" ON public.pedidos;
    CREATE POLICY "restrictive_pedidos_perfil"
      ON public.pedidos
      AS RESTRICTIVE
      FOR SELECT
      TO authenticated
      USING (
        public.is_super_admin()
        OR (
          empresa_id = public.current_empresa_id()
          AND (
            public.is_admin()
            OR public.current_equipe_perfil() = 'entregador'
            OR (
              NOT public.has_permission('apenas_proprios_pedidos')
              AND public.current_equipe_perfil() <> 'vendedor'
            )
            OR vendedor_id = public.current_equipe_id()
          )
        )
      );
  END IF;
END $$;

-- ----------------------------------------------------------------------------
-- 6. PROVISIONAMENTO SAAS SEM CLONAR DADOS ENTRE TENANTS
--    Garante que rpc_criar_empresa_saas só possa ser chamada pelo super admin
--    e crie APENAS a empresa e o admin inicial (sem herdar produtos, clientes,
--    taxas ou textos da Sabor Caipira).
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rpc_criar_empresa_saas(
  p_nome text,
  p_slug text,
  p_whatsapp text DEFAULT NULL,
  p_chave_pix text DEFAULT NULL,
  p_cor_primaria text DEFAULT '#4B0BDB',
  p_cor_secundaria text DEFAULT '#24105F',
  p_seo_titulo text DEFAULT NULL,
  p_seo_descricao text DEFAULT NULL,
  p_valor_mensalidade numeric DEFAULT 0,
  p_dias_teste integer DEFAULT 7,
  p_modulos jsonb DEFAULT '{}'::jsonb,
  p_dono_nome text DEFAULT NULL,
  p_dono_email text DEFAULT NULL,
  p_dono_slug text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_clean_slug text := pg_catalog.lower(pg_catalog.btrim(COALESCE(p_slug, '')));
  v_clean_email text := pg_catalog.lower(pg_catalog.btrim(COALESCE(p_dono_email, '')));
  v_empresa_id uuid;
  v_admin_id uuid;
  v_status text := CASE WHEN COALESCE(p_dias_teste, 0) > 0 THEN 'teste' ELSE 'ativa' END;
  v_venc date := (pg_catalog.now() AT TIME ZONE 'America/Sao_Paulo')::date + GREATEST(0, COALESCE(p_dias_teste, 0));
BEGIN
  IF NOT public.is_super_admin() THEN
    RAISE EXCEPTION 'Apenas o super admin pode criar novas empresas.' USING ERRCODE = '42501';
  END IF;

  IF v_clean_slug = '' OR pg_catalog.btrim(COALESCE(p_nome, '')) = '' THEN
    RAISE EXCEPTION 'Nome e slug da empresa são obrigatórios.' USING ERRCODE = '22023';
  END IF;

  IF v_clean_email = '' THEN
    RAISE EXCEPTION 'E-mail do administrador inicial é obrigatório.' USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.empresas (
    nome, slug, dominio_customizado, whatsapp_oficial, chave_pix, cor_primaria, cor_secundaria,
    seo_titulo, seo_descricao, valor_mensalidade, proximo_vencimento,
    status_assinatura, modulos_ativos
  )
  VALUES (
    pg_catalog.btrim(p_nome),
    v_clean_slug,
    v_clean_slug || '.lojaky.com.br',
    NULLIF(pg_catalog.btrim(p_whatsapp), ''),
    NULLIF(pg_catalog.btrim(p_chave_pix), ''),
    COALESCE(NULLIF(pg_catalog.btrim(p_cor_primaria), ''), '#4B0BDB'),
    COALESCE(NULLIF(pg_catalog.btrim(p_cor_secundaria), ''), '#24105F'),
    COALESCE(NULLIF(pg_catalog.btrim(p_seo_titulo), ''), pg_catalog.btrim(p_nome)),
    NULLIF(pg_catalog.btrim(p_seo_descricao), ''),
    GREATEST(0, COALESCE(p_valor_mensalidade, 0)),
    v_venc,
    v_status,
    COALESCE(p_modulos, '{}'::jsonb)
  )
  RETURNING id INTO v_empresa_id;

  -- Provisiona SOMENTE o admin inicial (is_super_admin = false), sem clonar dados
  INSERT INTO public.usuarios_equipe (
    empresa_id, nome, email, perfil, ativo, is_super_admin,
    slug_loja, trocar_senha_primeiro_acesso,
    ver_dashboard, ver_financeiro, lancar_despesas,
    ver_todos_clientes, cadastrar_clientes, editar_clientes, excluir_clientes,
    gerenciar_fiado_revenda, criar_pedidos, editar_pedidos, excluir_pedidos,
    mudar_status_entrega, ver_historico_geral, ver_produtos, editar_produtos_estoque,
    gerenciar_equipe, acessar_configuracoes, gerenciar_configuracoes
  )
  VALUES (
    v_empresa_id,
    COALESCE(NULLIF(pg_catalog.btrim(p_dono_nome), ''), pg_catalog.btrim(p_nome)),
    v_clean_email,
    'admin',
    true,
    false,
    NULLIF(pg_catalog.lower(pg_catalog.btrim(p_dono_slug)), ''),
    true,
    true, true, true,
    true, true, true, true,
    true, true, true, true,
    true, true, true, true,
    true, true, true
  )
  RETURNING id INTO v_admin_id;

  RETURN pg_catalog.jsonb_build_object(
    'empresa_id', v_empresa_id,
    'admin_id', v_admin_id,
    'slug', v_clean_slug,
    'status_assinatura', v_status,
    'proximo_vencimento', v_venc
  );
END;
$$;

REVOKE ALL ON FUNCTION public.rpc_criar_empresa_saas(
  text, text, text, text, text, text, text, text, numeric, integer, jsonb, text, text, text
) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_criar_empresa_saas(
  text, text, text, text, text, text, text, text, numeric, integer, jsonb, text, text, text
) TO authenticated;

COMMIT;

-- ============================================================================
-- 7. LIMPEZA PÓS-VALIDAÇÃO (DESCOMENTE SOMENTE APÓS VALIDAR A VITRINE VIA RPC)
-- ============================================================================
-- DROP POLICY IF EXISTS vitrine_anon_select_empresas ON public.empresas;
-- DROP POLICY IF EXISTS vitrine_anon_select_produtos ON public.produtos;
-- DROP POLICY IF EXISTS vitrine_anon_select_produto_variacoes ON public.produto_variacoes;
-- DROP POLICY IF EXISTS vitrine_anon_select_variacoes ON public.produto_variacoes;
--
-- REVOKE SELECT ON public.empresas FROM anon;
-- REVOKE SELECT ON public.produtos FROM anon;
-- REVOKE SELECT ON public.produto_variacoes FROM anon;
