-- ============================================================================
-- MIGRAÇÃO FASE 3: CENTRAL DE INTEGRAÇÕES SEGURA + EQUIPE, RBAC & AUDITORIA
-- Plataforma: SaaS LojAky (Multiempresa)
-- ============================================================================
-- REGRAS DE SEGURANÇA E PRESERVAÇÃO:
--   1. NÃO execute este SQL sem revisão e autorização explícita.
--   2. NÃO exclui nem altera clientes, pedidos, produtos ou dados financeiros.
--   3. Preserva compatibilidade total com public.usuarios_equipe.perfil
--      ('admin', 'vendedor', 'entregador') e com políticas RLS existentes.
--   4. Chaves de API (ex.: Gemini) ficam criptografadas com AES-256-GCM em
--      tabela sem NENHUM privilégio para PUBLIC, anon ou authenticated.
--   5. Todas as permissões granulares e alterações de equipe são auditadas
--      em tabela imutável (append-only) isolada por empresa_id.
--   6. Nunca manipula auth.users diretamente (credenciais usam Auth Admin API
--      exclusivamente pelo servidor).
-- ============================================================================

BEGIN;

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- ----------------------------------------------------------------------------
-- FASE 1: TABELA SEGURA DE INTEGRAÇÕES (COFRE POR EMPRESA — AES-256-GCM)
-- ZERO acesso para PUBLIC, anon e authenticated (apenas service_role).
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.empresa_integracoes_seguras (
  id uuid PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid(),
  empresa_id uuid NOT NULL REFERENCES public.empresas(id) ON DELETE CASCADE,
  provider text NOT NULL CHECK (provider IN ('gemini')),
  encrypted_secret text,
  secret_hint text,
  status text NOT NULL DEFAULT 'nao_configurada'
    CHECK (status IN ('nao_configurada', 'configurada', 'funcionando', 'erro')),
  ultimo_teste_em timestamptz,
  ultimo_teste_mensagem text,
  atualizado_por uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT pg_catalog.now(),
  updated_at timestamptz NOT NULL DEFAULT pg_catalog.now(),
  CONSTRAINT uq_empresa_integracao_provider UNIQUE (empresa_id, provider)
);

CREATE INDEX IF NOT EXISTS idx_empresa_integracoes_empresa
  ON public.empresa_integracoes_seguras (empresa_id);

ALTER TABLE public.empresa_integracoes_seguras ENABLE ROW LEVEL SECURITY;
REVOKE ALL PRIVILEGES ON TABLE public.empresa_integracoes_seguras FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.empresa_integracoes_seguras TO service_role;

-- ----------------------------------------------------------------------------
-- FASE 2: MODELOS DE PERFIS / CARGOS E PERMISSÕES GRANULARES (RBAC)
-- empresa_id NULL = modelo padrão do SaaS (visível a todas as empresas).
-- empresa_id preenchido = perfil personalizado daquela empresa.
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.equipe_perfis_modelo (
  id uuid PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid(),
  empresa_id uuid REFERENCES public.empresas(id) ON DELETE CASCADE,
  codigo text NOT NULL,
  nome text NOT NULL,
  descricao text,
  perfil_base text NOT NULL DEFAULT 'vendedor'
    CHECK (perfil_base IN ('admin', 'vendedor', 'entregador')),
  sistema boolean NOT NULL DEFAULT false,
  permissoes jsonb NOT NULL DEFAULT '{}'::jsonb,
  ativo boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT pg_catalog.now(),
  updated_at timestamptz NOT NULL DEFAULT pg_catalog.now()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_equipe_perfis_sistema_codigo
  ON public.equipe_perfis_modelo (codigo)
  WHERE empresa_id IS NULL;

CREATE UNIQUE INDEX IF NOT EXISTS uq_equipe_perfis_empresa_codigo
  ON public.equipe_perfis_modelo (empresa_id, codigo)
  WHERE empresa_id IS NOT NULL;

ALTER TABLE public.equipe_perfis_modelo ENABLE ROW LEVEL SECURITY;
REVOKE ALL PRIVILEGES ON TABLE public.equipe_perfis_modelo FROM PUBLIC, anon;
GRANT SELECT ON TABLE public.equipe_perfis_modelo TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.equipe_perfis_modelo TO service_role;

DROP POLICY IF EXISTS "equipe_perfis_modelo_select_tenant" ON public.equipe_perfis_modelo;
CREATE POLICY "equipe_perfis_modelo_select_tenant"
  ON public.equipe_perfis_modelo
  FOR SELECT
  TO authenticated
  USING (
    empresa_id IS NULL
    OR COALESCE(public.is_super_admin(), false)
    OR (
      public.current_empresa_id() IS NOT NULL
      AND empresa_id = public.current_empresa_id()
    )
  );

-- Seed idempotente dos 5 perfis iniciais padrão do SaaS
INSERT INTO public.equipe_perfis_modelo (empresa_id, codigo, nome, descricao, perfil_base, sistema, permissoes)
VALUES
  (
    NULL,
    'administrador',
    'Administrador',
    'Acesso administrativo completo à empresa, equipe, financeiro e configurações.',
    'admin',
    true,
    '{
      "dashboard.indicadores": true, "dashboard.relatorios": true,
      "clientes.visualizar": true, "clientes.cadastrar": true, "clientes.editar": true, "clientes.excluir": true, "clientes.historico": true,
      "pedidos.visualizar": true, "pedidos.criar": true, "pedidos.editar": true, "pedidos.cancelar": true, "pedidos.alterar_status": true, "pedidos.confirmar_pagamento": true,
      "produtos.visualizar": true, "produtos.cadastrar": true, "produtos.editar": true, "produtos.alterar_precos": true, "produtos.gerenciar_estoque": true, "produtos.excluir": true,
      "entregas.visualizar": true, "entregas.criar": true, "entregas.atribuir_entregador": true, "entregas.alterar_status": true, "entregas.confirmar_entrega": true, "entregas.ver_dados_execucao": true,
      "financeiro.visualizar": true, "financeiro.registrar_receitas": true, "financeiro.registrar_despesas": true, "financeiro.consultar_movimentacoes": true, "financeiro.contas_receber": true, "financeiro.relatorios": true, "financeiro.editar_lancamentos": true, "financeiro.estornar_lancamentos": true,
      "equipe.visualizar": true, "equipe.cadastrar": true, "equipe.editar": true, "equipe.permissoes": true, "equipe.bloquear": true, "equipe.redefinir_credenciais": true,
      "configuracoes.visualizar": true, "configuracoes.editar_empresa": true, "configuracoes.integracoes": true, "configuracoes.aparencia": true
    }'::jsonb
  ),
  (
    NULL,
    'gestor',
    'Gestor',
    'Gestão operacional, comercial, estoque, entregas e relatórios financeiros da loja.',
    'admin',
    true,
    '{
      "dashboard.indicadores": true, "dashboard.relatorios": true,
      "clientes.visualizar": true, "clientes.cadastrar": true, "clientes.editar": true, "clientes.excluir": false, "clientes.historico": true,
      "pedidos.visualizar": true, "pedidos.criar": true, "pedidos.editar": true, "pedidos.cancelar": true, "pedidos.alterar_status": true, "pedidos.confirmar_pagamento": true,
      "produtos.visualizar": true, "produtos.cadastrar": true, "produtos.editar": true, "produtos.alterar_precos": true, "produtos.gerenciar_estoque": true, "produtos.excluir": false,
      "entregas.visualizar": true, "entregas.criar": true, "entregas.atribuir_entregador": true, "entregas.alterar_status": true, "entregas.confirmar_entrega": true, "entregas.ver_dados_execucao": true,
      "financeiro.visualizar": true, "financeiro.registrar_receitas": true, "financeiro.registrar_despesas": true, "financeiro.consultar_movimentacoes": true, "financeiro.contas_receber": true, "financeiro.relatorios": true, "financeiro.editar_lancamentos": false, "financeiro.estornar_lancamentos": false,
      "equipe.visualizar": true, "equipe.cadastrar": false, "equipe.editar": false, "equipe.permissoes": false, "equipe.bloquear": false, "equipe.redefinir_credenciais": false,
      "configuracoes.visualizar": true, "configuracoes.editar_empresa": false, "configuracoes.integracoes": false, "configuracoes.aparencia": true
    }'::jsonb
  ),
  (
    NULL,
    'administrativo',
    'Administrativo',
    'Rotinas de cadastro, faturamento, contas a receber e suporte operacional.',
    'vendedor',
    true,
    '{
      "dashboard.indicadores": true, "dashboard.relatorios": true,
      "clientes.visualizar": true, "clientes.cadastrar": true, "clientes.editar": true, "clientes.excluir": false, "clientes.historico": true,
      "pedidos.visualizar": true, "pedidos.criar": true, "pedidos.editar": true, "pedidos.cancelar": false, "pedidos.alterar_status": true, "pedidos.confirmar_pagamento": true,
      "produtos.visualizar": true, "produtos.cadastrar": true, "produtos.editar": true, "produtos.alterar_precos": false, "produtos.gerenciar_estoque": true, "produtos.excluir": false,
      "entregas.visualizar": true, "entregas.criar": true, "entregas.atribuir_entregador": true, "entregas.alterar_status": false, "entregas.confirmar_entrega": false, "entregas.ver_dados_execucao": true,
      "financeiro.visualizar": true, "financeiro.registrar_receitas": true, "financeiro.registrar_despesas": true, "financeiro.consultar_movimentacoes": true, "financeiro.contas_receber": true, "financeiro.relatorios": true, "financeiro.editar_lancamentos": false, "financeiro.estornar_lancamentos": false,
      "equipe.visualizar": false, "equipe.cadastrar": false, "equipe.editar": false, "equipe.permissoes": false, "equipe.bloquear": false, "equipe.redefinir_credenciais": false,
      "configuracoes.visualizar": false, "configuracoes.editar_empresa": false, "configuracoes.integracoes": false, "configuracoes.aparencia": false
    }'::jsonb
  ),
  (
    NULL,
    'vendedor',
    'Vendedor',
    'Atendimento comercial, cadastro de clientes e criação de pedidos.',
    'vendedor',
    true,
    '{
      "dashboard.indicadores": true, "dashboard.relatorios": false,
      "clientes.visualizar": true, "clientes.cadastrar": true, "clientes.editar": true, "clientes.excluir": false, "clientes.historico": true,
      "pedidos.visualizar": true, "pedidos.criar": true, "pedidos.editar": true, "pedidos.cancelar": false, "pedidos.alterar_status": false, "pedidos.confirmar_pagamento": false,
      "produtos.visualizar": true, "produtos.cadastrar": false, "produtos.editar": false, "produtos.alterar_precos": false, "produtos.gerenciar_estoque": false, "produtos.excluir": false,
      "entregas.visualizar": true, "entregas.criar": false, "entregas.atribuir_entregador": false, "entregas.alterar_status": false, "entregas.confirmar_entrega": false, "entregas.ver_dados_execucao": false,
      "financeiro.visualizar": false, "financeiro.registrar_receitas": false, "financeiro.registrar_despesas": false, "financeiro.consultar_movimentacoes": false, "financeiro.contas_receber": false, "financeiro.relatorios": false, "financeiro.editar_lancamentos": false, "financeiro.estornar_lancamentos": false,
      "equipe.visualizar": false, "equipe.cadastrar": false, "equipe.editar": false, "equipe.permissoes": false, "equipe.bloquear": false, "equipe.redefinir_credenciais": false,
      "configuracoes.visualizar": false, "configuracoes.editar_empresa": false, "configuracoes.integracoes": false, "configuracoes.aparencia": false
    }'::jsonb
  ),
  (
    NULL,
    'entregador',
    'Entregador',
    'Acesso focado nas entregas atribuídas, rota e confirmação de entrega.',
    'entregador',
    true,
    '{
      "dashboard.indicadores": false, "dashboard.relatorios": false,
      "clientes.visualizar": false, "clientes.cadastrar": false, "clientes.editar": false, "clientes.excluir": false, "clientes.historico": false,
      "pedidos.visualizar": true, "pedidos.criar": false, "pedidos.editar": false, "pedidos.cancelar": false, "pedidos.alterar_status": false, "pedidos.confirmar_pagamento": false,
      "produtos.visualizar": false, "produtos.cadastrar": false, "produtos.editar": false, "produtos.alterar_precos": false, "produtos.gerenciar_estoque": false, "produtos.excluir": false,
      "entregas.visualizar": true, "entregas.criar": false, "entregas.atribuir_entregador": false, "entregas.alterar_status": true, "entregas.confirmar_entrega": true, "entregas.ver_dados_execucao": true,
      "financeiro.visualizar": false, "financeiro.registrar_receitas": false, "financeiro.registrar_despesas": false, "financeiro.consultar_movimentacoes": false, "financeiro.contas_receber": false, "financeiro.relatorios": false, "financeiro.editar_lancamentos": false, "financeiro.estornar_lancamentos": false,
      "equipe.visualizar": false, "equipe.cadastrar": false, "equipe.editar": false, "equipe.permissoes": false, "equipe.bloquear": false, "equipe.redefinir_credenciais": false,
      "configuracoes.visualizar": false, "configuracoes.editar_empresa": false, "configuracoes.integracoes": false, "configuracoes.aparencia": false
    }'::jsonb
  )
ON CONFLICT DO NOTHING;

-- ----------------------------------------------------------------------------
-- FASE 2B: COLUNAS ADITIVAS EM public.usuarios_equipe (100% COMPATÍVEL)
-- ----------------------------------------------------------------------------
ALTER TABLE public.usuarios_equipe
  ADD COLUMN IF NOT EXISTS cargo text,
  ADD COLUMN IF NOT EXISTS status_acesso text NOT NULL DEFAULT 'ativo',
  ADD COLUMN IF NOT EXISTS observacoes_admin text,
  ADD COLUMN IF NOT EXISTS ultimo_acesso_em timestamptz,
  ADD COLUMN IF NOT EXISTS bloqueado_em timestamptz,
  ADD COLUMN IF NOT EXISTS bloqueado_por uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS bloqueado_motivo text,
  ADD COLUMN IF NOT EXISTS permissoes_granulares jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS perfil_modelo_id uuid REFERENCES public.equipe_perfis_modelo(id) ON DELETE SET NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_catalog.pg_constraint
    WHERE conname = 'chk_usuarios_equipe_status_acesso'
      AND conrelid = 'public.usuarios_equipe'::regclass
  ) THEN
    ALTER TABLE public.usuarios_equipe
      ADD CONSTRAINT chk_usuarios_equipe_status_acesso
      CHECK (status_acesso IN ('ativo', 'inativo', 'bloqueado'));
  END IF;
END;
$$;

-- Sincroniza status_acesso inicial com o campo ativo existente (sem apagar dados)
UPDATE public.usuarios_equipe
SET status_acesso = CASE WHEN ativo IS TRUE THEN 'ativo' ELSE 'inativo' END
WHERE status_acesso = 'ativo' AND ativo IS FALSE;

-- Preenche cargo padrão apenas onde ainda estiver NULL
UPDATE public.usuarios_equipe
SET cargo = CASE
  WHEN perfil = 'admin' THEN 'Administrador'
  WHEN perfil = 'entregador' THEN 'Entregador'
  ELSE 'Vendedor'
END
WHERE cargo IS NULL;

-- ----------------------------------------------------------------------------
-- FASE 2C: FUNÇÕES DE VERIFICAÇÃO RBAC GRANULAR (COMPATÍVEIS COM FASE 0/1)
-- Bloqueio imediato quando status_acesso <> 'ativo' ou ativo IS FALSE.
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.has_granular_permission(p_perm text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT COALESCE(
    (
      SELECT CASE
        WHEN COALESCE(u.is_super_admin, false) IS TRUE THEN true
        WHEN u.perfil = 'admin' AND COALESCE(u.permissoes_granulares ->> pg_catalog.lower(pg_catalog.btrim(COALESCE(p_perm, ''))), '') = '' THEN true
        WHEN pg_catalog.jsonb_typeof(u.permissoes_granulares -> pg_catalog.lower(pg_catalog.btrim(COALESCE(p_perm, '')))) = 'boolean'
          THEN (u.permissoes_granulares ->> pg_catalog.lower(pg_catalog.btrim(COALESCE(p_perm, ''))))::boolean
        -- Fallback seguro para colunas booleanas legadas
        WHEN pg_catalog.lower(pg_catalog.btrim(COALESCE(p_perm, ''))) IN ('dashboard.indicadores', 'dashboard.relatorios')
          THEN COALESCE(u.ver_dashboard, false)
        WHEN pg_catalog.lower(pg_catalog.btrim(COALESCE(p_perm, ''))) IN ('clientes.visualizar', 'clientes.historico')
          THEN COALESCE(u.ver_todos_clientes, false)
        WHEN pg_catalog.lower(pg_catalog.btrim(COALESCE(p_perm, ''))) = 'clientes.cadastrar'
          THEN COALESCE(u.cadastrar_clientes, false)
        WHEN pg_catalog.lower(pg_catalog.btrim(COALESCE(p_perm, ''))) = 'clientes.editar'
          THEN COALESCE(u.editar_clientes, false)
        WHEN pg_catalog.lower(pg_catalog.btrim(COALESCE(p_perm, ''))) = 'clientes.excluir'
          THEN COALESCE(u.excluir_clientes, false)
        WHEN pg_catalog.lower(pg_catalog.btrim(COALESCE(p_perm, ''))) = 'pedidos.criar'
          THEN COALESCE(u.criar_pedidos, false)
        WHEN pg_catalog.lower(pg_catalog.btrim(COALESCE(p_perm, ''))) = 'pedidos.editar'
          THEN COALESCE(u.editar_pedidos, false)
        WHEN pg_catalog.lower(pg_catalog.btrim(COALESCE(p_perm, ''))) = 'pedidos.cancelar'
          THEN COALESCE(u.excluir_pedidos, false) OR COALESCE(u.excluir_pedido_finalizado, false)
        WHEN pg_catalog.lower(pg_catalog.btrim(COALESCE(p_perm, ''))) IN ('pedidos.alterar_status', 'entregas.alterar_status', 'entregas.confirmar_entrega')
          THEN COALESCE(u.mudar_status_entrega, false) OR COALESCE(u.alterar_status_pedido, false)
        WHEN pg_catalog.lower(pg_catalog.btrim(COALESCE(p_perm, ''))) = 'produtos.visualizar'
          THEN COALESCE(u.ver_produtos, false)
        WHEN pg_catalog.lower(pg_catalog.btrim(COALESCE(p_perm, ''))) IN ('produtos.cadastrar', 'produtos.editar', 'produtos.gerenciar_estoque')
          THEN COALESCE(u.editar_produtos_estoque, false) OR COALESCE(u.gerenciar_produtos, false)
        WHEN pg_catalog.lower(pg_catalog.btrim(COALESCE(p_perm, ''))) IN ('financeiro.visualizar', 'financeiro.consultar_movimentacoes', 'financeiro.contas_receber', 'financeiro.relatorios')
          THEN COALESCE(u.ver_financeiro, false)
        WHEN pg_catalog.lower(pg_catalog.btrim(COALESCE(p_perm, ''))) = 'financeiro.registrar_despesas'
          THEN COALESCE(u.lancar_despesas, false)
        WHEN pg_catalog.lower(pg_catalog.btrim(COALESCE(p_perm, ''))) IN ('equipe.visualizar', 'equipe.cadastrar', 'equipe.editar', 'equipe.permissoes', 'equipe.bloquear', 'equipe.redefinir_credenciais')
          THEN COALESCE(u.gerenciar_equipe, false)
        WHEN pg_catalog.lower(pg_catalog.btrim(COALESCE(p_perm, ''))) = 'configuracoes.visualizar'
          THEN COALESCE(u.acessar_configuracoes, false)
        WHEN pg_catalog.lower(pg_catalog.btrim(COALESCE(p_perm, ''))) IN ('configuracoes.editar_empresa', 'configuracoes.integracoes', 'configuracoes.aparencia')
          THEN COALESCE(u.gerenciar_configuracoes, false)
        ELSE false
      END
      FROM public.usuarios_equipe AS u
      WHERE auth.uid() IS NOT NULL
        AND u.auth_user_id = auth.uid()
        AND u.ativo IS TRUE
        AND COALESCE(u.status_acesso, 'ativo') = 'ativo'
      LIMIT 1
    ),
    false
  );
$$;

REVOKE ALL ON FUNCTION public.has_granular_permission(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.has_granular_permission(text) TO authenticated, service_role;

-- Atualiza apenas o filtro de status_acesso na função existente public.has_permission
CREATE OR REPLACE FUNCTION public.has_permission(perm text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT COALESCE(
    (
      SELECT CASE pg_catalog.lower(pg_catalog.btrim(COALESCE(perm, '')))
        WHEN 'ver_dashboard' THEN COALESCE(u.ver_dashboard, false)
        WHEN 'ver_financeiro' THEN COALESCE(u.ver_financeiro, false)
        WHEN 'lancar_despesas' THEN COALESCE(u.lancar_despesas, false)
        WHEN 'ver_todos_clientes' THEN COALESCE(u.ver_todos_clientes, false)
        WHEN 'cadastrar_clientes' THEN COALESCE(u.cadastrar_clientes, false)
        WHEN 'editar_clientes' THEN COALESCE(u.editar_clientes, false)
        WHEN 'excluir_clientes' THEN COALESCE(u.excluir_clientes, false)
        WHEN 'gerenciar_fiado_revenda' THEN COALESCE(u.gerenciar_fiado_revenda, false)
        WHEN 'criar_pedidos' THEN COALESCE(u.criar_pedidos, false)
        WHEN 'editar_pedidos' THEN COALESCE(u.editar_pedidos, false)
        WHEN 'excluir_pedidos' THEN COALESCE(u.excluir_pedidos, false)
        WHEN 'mudar_status_entrega' THEN COALESCE(u.mudar_status_entrega, false)
        WHEN 'ver_historico_geral' THEN COALESCE(u.ver_historico_geral, false)
        WHEN 'ver_produtos' THEN COALESCE(u.ver_produtos, false)
        WHEN 'editar_produtos_estoque' THEN COALESCE(u.editar_produtos_estoque, false)
        WHEN 'gerenciar_equipe' THEN COALESCE(u.gerenciar_equipe, false)
        WHEN 'apenas_proprios_pedidos' THEN COALESCE(u.apenas_proprios_pedidos, false)
        WHEN 'excluir_pedido' THEN COALESCE(u.excluir_pedido, false) OR COALESCE(u.excluir_pedidos, false)
        WHEN 'excluir_pedido_finalizado' THEN COALESCE(u.excluir_pedido_finalizado, false)
        WHEN 'ver_custo_produto' THEN COALESCE(u.ver_custo_produto, false)
        WHEN 'ver_lucro' THEN COALESCE(u.ver_lucro, false)
        WHEN 'gerenciar_produtos' THEN COALESCE(u.gerenciar_produtos, false) OR COALESCE(u.editar_produtos_estoque, false)
        WHEN 'gerenciar_clientes' THEN COALESCE(u.gerenciar_clientes, false) OR COALESCE(u.editar_clientes, false)
        WHEN 'gerenciar_pedidos' THEN COALESCE(u.gerenciar_pedidos, false) OR COALESCE(u.editar_pedidos, false)
        WHEN 'alterar_status_pedido' THEN COALESCE(u.alterar_status_pedido, false) OR COALESCE(u.mudar_status_entrega, false)
        WHEN 'acessar_configuracoes' THEN COALESCE(u.acessar_configuracoes, false)
        WHEN 'gerenciar_configuracoes' THEN COALESCE(u.gerenciar_configuracoes, false)
        WHEN 'aplicar_desconto' THEN COALESCE(u.aplicar_desconto, false)
        ELSE false
      END
      FROM public.usuarios_equipe AS u
      WHERE auth.uid() IS NOT NULL
        AND u.auth_user_id = auth.uid()
        AND u.ativo IS TRUE
        AND COALESCE(u.status_acesso, 'ativo') = 'ativo'
      LIMIT 1
    ),
    false
  );
$$;

REVOKE ALL ON FUNCTION public.has_permission(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.has_permission(text) TO authenticated, service_role;

-- Registro seguro do próprio último acesso pelo usuário autenticado
CREATE OR REPLACE FUNCTION public.equipe_registrar_ultimo_acesso()
RETURNS void
LANGUAGE sql
SECURITY DEFINER
SET search_path = ''
AS $$
  UPDATE public.usuarios_equipe
  SET ultimo_acesso_em = pg_catalog.now()
  WHERE auth.uid() IS NOT NULL
    AND auth_user_id = auth.uid()
    AND ativo IS TRUE;
$$;

REVOKE ALL ON FUNCTION public.equipe_registrar_ultimo_acesso() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.equipe_registrar_ultimo_acesso() TO authenticated;

-- ----------------------------------------------------------------------------
-- FASE 5: TABELA DE AUDITORIA IMUTÁVEL DA EQUIPE E INTEGRAÇÕES
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.equipe_auditoria (
  id uuid PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid(),
  empresa_id uuid NOT NULL REFERENCES public.empresas(id) ON DELETE CASCADE,
  usuario_alvo_id uuid,
  usuario_alvo_nome text,
  autor_id uuid,
  autor_nome text NOT NULL,
  acao text NOT NULL,
  resumo text NOT NULL,
  detalhes jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT pg_catalog.now()
);

CREATE INDEX IF NOT EXISTS idx_equipe_auditoria_empresa_created
  ON public.equipe_auditoria (empresa_id, created_at DESC);

CREATE OR REPLACE FUNCTION public.trg_block_equipe_auditoria_mutation()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  RAISE EXCEPTION 'Registros de auditoria da equipe são imutáveis.' USING ERRCODE = '42501';
END;
$$;

DROP TRIGGER IF EXISTS trg_equipe_auditoria_no_update ON public.equipe_auditoria;
CREATE TRIGGER trg_equipe_auditoria_no_update
  BEFORE UPDATE OR DELETE ON public.equipe_auditoria
  FOR EACH ROW
  EXECUTE FUNCTION public.trg_block_equipe_auditoria_mutation();

ALTER TABLE public.equipe_auditoria ENABLE ROW LEVEL SECURITY;
REVOKE ALL PRIVILEGES ON TABLE public.equipe_auditoria FROM PUBLIC, anon;
GRANT SELECT ON TABLE public.equipe_auditoria TO authenticated;
GRANT SELECT, INSERT ON TABLE public.equipe_auditoria TO service_role;

DROP POLICY IF EXISTS "equipe_auditoria_select_admin" ON public.equipe_auditoria;
CREATE POLICY "equipe_auditoria_select_admin"
  ON public.equipe_auditoria
  FOR SELECT
  TO authenticated
  USING (
    COALESCE(public.is_super_admin(), false)
    OR (
      public.current_empresa_id() IS NOT NULL
      AND empresa_id = public.current_empresa_id()
      AND (
        COALESCE(public.is_admin(), false)
        OR COALESCE(public.has_granular_permission('equipe.visualizar'), false)
        OR COALESCE(public.has_permission('gerenciar_equipe'), false)
      )
    )
  );

COMMIT;

-- ============================================================================
-- CONSULTAS DE VERIFICAÇÃO (SOMENTE LEITURA — execute após aplicar a migração)
-- ============================================================================
-- SELECT codigo, nome, perfil_base, sistema FROM public.equipe_perfis_modelo ORDER BY codigo;
-- SELECT tablename, rowsecurity FROM pg_tables
-- WHERE schemaname = 'public'
--   AND tablename IN ('empresa_integracoes_seguras', 'equipe_perfis_modelo', 'equipe_auditoria');
