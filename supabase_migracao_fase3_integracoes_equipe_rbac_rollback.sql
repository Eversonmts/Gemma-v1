-- ============================================================================
-- ROLLBACK FASE 3: CENTRAL DE INTEGRAÇÕES + EQUIPE, RBAC & AUDITORIA
-- ============================================================================
-- Preserva integralmente clientes, pedidos, produtos, financeiro e equipe.
-- Remove apenas as estruturas novas adicionadas pela Fase 3.
-- NÃO execute sem autorização.
-- ============================================================================

BEGIN;

DROP TRIGGER IF EXISTS trg_equipe_auditoria_no_update ON public.equipe_auditoria;
DROP FUNCTION IF EXISTS public.trg_block_equipe_auditoria_mutation();
DROP FUNCTION IF EXISTS public.equipe_registrar_ultimo_acesso();
DROP FUNCTION IF EXISTS public.has_granular_permission(text);

DROP TABLE IF EXISTS public.equipe_auditoria;
DROP TABLE IF EXISTS public.empresa_integracoes_seguras;

ALTER TABLE public.usuarios_equipe
  DROP CONSTRAINT IF EXISTS chk_usuarios_equipe_status_acesso;

ALTER TABLE public.usuarios_equipe
  DROP COLUMN IF EXISTS perfil_modelo_id,
  DROP COLUMN IF EXISTS permissoes_granulares,
  DROP COLUMN IF EXISTS bloqueado_motivo,
  DROP COLUMN IF EXISTS bloqueado_por,
  DROP COLUMN IF EXISTS bloqueado_em,
  DROP COLUMN IF EXISTS ultimo_acesso_em,
  DROP COLUMN IF EXISTS observacoes_admin,
  DROP COLUMN IF EXISTS status_acesso,
  DROP COLUMN IF EXISTS cargo;

DROP TABLE IF EXISTS public.equipe_perfis_modelo;

COMMIT;
