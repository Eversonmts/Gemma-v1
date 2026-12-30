-- Rollback da FASE 5: RPC concluir_troca_senha_primeiro_acesso
BEGIN;
DROP FUNCTION IF EXISTS public.concluir_troca_senha_primeiro_acesso();
COMMIT;
