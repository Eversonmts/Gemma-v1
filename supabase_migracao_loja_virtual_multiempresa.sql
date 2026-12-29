-- ============================================================================
-- GEMA SAAS — REESTRUTURAÇÃO DA LOJA VIRTUAL MULTIEMPRESA
-- ============================================================================
-- Script idempotente para execução no Supabase SQL Editor.
-- NÃO apaga registros, NÃO altera financeiro/comissões/pedidos/estoque e
-- preserva integralmente o isolamento por empresa_id e as políticas RLS.
--
-- SEGURANÇA:
--   - Nunca armazene chaves privadas/secretas de gateways de pagamento ou
--     tokens de transportadoras nas colunas JSONB públicas abaixo.
--   - As RPCs públicas (loja_empresa_publica e loja_catalogo) filtram
--     explicitamente apenas chaves seguras para exibição na vitrine.
-- ============================================================================

BEGIN;

-- ----------------------------------------------------------------------------
-- 1. NOVAS COLUNAS NA TABELA public.empresas
-- ----------------------------------------------------------------------------
DO $$
BEGIN
  IF to_regclass('public.empresas') IS NOT NULL THEN
    ALTER TABLE public.empresas
      ADD COLUMN IF NOT EXISTS dominio_customizado text;

    ALTER TABLE public.empresas
      ADD COLUMN IF NOT EXISTS loja_descricao text;

    ALTER TABLE public.empresas
      ADD COLUMN IF NOT EXISTS loja_modalidade text NOT NULL DEFAULT 'regional';

    ALTER TABLE public.empresas
      ADD COLUMN IF NOT EXISTS loja_checkout_config jsonb NOT NULL DEFAULT '{}'::jsonb;

    ALTER TABLE public.empresas
      ADD COLUMN IF NOT EXISTS loja_frete_config jsonb NOT NULL DEFAULT '{}'::jsonb;

    ALTER TABLE public.empresas
      ADD COLUMN IF NOT EXISTS loja_aparencia_config jsonb NOT NULL DEFAULT '{}'::jsonb;

    ALTER TABLE public.empresas
      ADD COLUMN IF NOT EXISTS loja_personalizacao_ativa boolean NOT NULL DEFAULT false;

    -- Constraint idempotente para garantir modalidade válida
    IF NOT EXISTS (
      SELECT 1
      FROM pg_constraint
      WHERE conname = 'empresas_loja_modalidade_check'
        AND conrelid = 'public.empresas'::regclass
    ) THEN
      ALTER TABLE public.empresas
        ADD CONSTRAINT empresas_loja_modalidade_check
        CHECK (loja_modalidade IN ('regional', 'nacional'));
    END IF;
  END IF;
END $$;

-- Índice único opcional para slug (somente se não houver duplicados)
DO $$
BEGIN
  IF to_regclass('public.empresas') IS NOT NULL
     AND NOT EXISTS (
       SELECT 1 FROM pg_indexes
       WHERE schemaname = 'public'
         AND tablename = 'empresas'
         AND indexname = 'idx_empresas_slug_lower_unique'
     )
     AND NOT EXISTS (
       SELECT pg_catalog.lower(slug)
       FROM public.empresas
       WHERE slug IS NOT NULL
       GROUP BY pg_catalog.lower(slug)
       HAVING count(*) > 1
     )
  THEN
    CREATE UNIQUE INDEX idx_empresas_slug_lower_unique
      ON public.empresas (pg_catalog.lower(slug));
  END IF;
END $$;

-- ----------------------------------------------------------------------------
-- 2. HELPER DE SANITIZAÇÃO PARA CONFIGURAÇÕES PÚBLICAS DA LOJA
--    Remove qualquer chave que pareça segredo, token, webhook ou credencial.
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public._sanitize_loja_public_json(p_input jsonb)
RETURNS jsonb
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
  SELECT CASE
    WHEN p_input IS NULL OR pg_catalog.jsonb_typeof(p_input) <> 'object'
      THEN '{}'::jsonb
    ELSE COALESCE(
      (
        SELECT pg_catalog.jsonb_object_agg(k, v)
        FROM pg_catalog.jsonb_each(p_input) AS t(k, v)
        WHERE pg_catalog.lower(k) !~ '(secret|token|apikey|api_key|private|password|senha|webhook_secret|access_key|client_secret|service_role)'
      ),
      '{}'::jsonb
    )
  END;
$$;

REVOKE ALL ON FUNCTION public._sanitize_loja_public_json(jsonb) FROM PUBLIC, anon;

-- ----------------------------------------------------------------------------
-- 3. ATUALIZA RPC PÚBLICA: public.loja_empresa_publica(p_slug)
--    Resolve por dominio_customizado OU slug, sem expor dados internos de SaaS
--    (valor_mensalidade, proximo_vencimento) nem credenciais privadas.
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
    'metodos_pagamento', public._sanitize_loja_public_json(e.metodos_pagamento),
    'modulos_ativos', e.modulos_ativos,
    'status_assinatura', e.status_assinatura,
    'dominio_customizado', e.dominio_customizado,
    'loja_descricao', e.loja_descricao,
    'loja_modalidade', COALESCE(NULLIF(e.loja_modalidade, ''), 'regional'),
    'loja_checkout_config', public._sanitize_loja_public_json(e.loja_checkout_config),
    'loja_frete_config', public._sanitize_loja_public_json(e.loja_frete_config),
    'loja_aparencia_config', public._sanitize_loja_public_json(e.loja_aparencia_config),
    'loja_personalizacao_ativa', COALESCE(e.loja_personalizacao_ativa, false)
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
-- 4. ATUALIZA RPC PÚBLICA: public.loja_catalogo(p_slug)
--    Retorna os novos campos públicos da empresa + produtos (SEM preco_custo)
--    + variacoes (mantendo produto_variacoes.foto_url) + taxas + vendedores.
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
      'metodos_pagamento', public._sanitize_loja_public_json(e.metodos_pagamento),
      'modulos_ativos', e.modulos_ativos,
      'status_assinatura', e.status_assinatura,
      'dominio_customizado', e.dominio_customizado,
      'loja_descricao', e.loja_descricao,
      'loja_modalidade', COALESCE(NULLIF(e.loja_modalidade, ''), 'regional'),
      'loja_checkout_config', public._sanitize_loja_public_json(e.loja_checkout_config),
      'loja_frete_config', public._sanitize_loja_public_json(e.loja_frete_config),
      'loja_aparencia_config', public._sanitize_loja_public_json(e.loja_aparencia_config),
      'loja_personalizacao_ativa', COALESCE(e.loja_personalizacao_ativa, false)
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

  -- Configuração pública (exclui prompt interno de IA)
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

  -- Produtos públicos (EXCLUI explicitamente preco_custo e foto_url inexistente)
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

  -- Variações ativas da própria empresa (mantém produto_variacoes.foto_url)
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
-- 5. CHECKLIST MANUAL RECOMENDADO NO SUPABASE
-- ----------------------------------------------------------------------------
-- [ ] Confirmar bucket público 'loja-virtual' no Supabase Storage com política
--     de leitura pública e upload autenticado restrito ao prefixo <empresa_id>/...
-- [ ] Após validar as RPCs acima, remover vitrine_anon_select_* antigas se ainda
--     estiverem ativas (vide bloco 7 de supabase_migracao_multiempresa_pendencias.sql).
-- [ ] Para a Modalidade Nacional (e-commerce completo), armazenar credenciais
--     de gateway de pagamento (Mercado Pago, Asaas, Pagar.me, Stripe) e de
--     transportadoras (Correios / Melhor Envio) APENAS em variáveis de ambiente
--     do servidor ou Supabase Vault/Edge Functions — nunca em empresas.loja_*_config.

COMMIT;
