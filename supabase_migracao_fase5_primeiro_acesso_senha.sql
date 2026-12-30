-- =============================================================================
-- LojAky — FASE 5: RPC SEGURA PARA CONCLUIR TROCA OBRIGATÓRIA NO 1º ACESSO
-- =============================================================================
-- Problema resolvido:
--   Funcionários sem permissão administrativa recebiam:
--     "Sem permissão para alterar perfil, permissões ou vínculo."
--   ao tentar atualizar diretamente public.usuarios_equipe.trocar_senha_primeiro_acesso
--   depois de alterar a própria senha via supabase.auth.updateUser({ password }).
--
-- Solução:
--   RPC SECURITY DEFINER específica e mínima que:
--     1. Exige usuário autenticado (auth.uid() IS NOT NULL).
--     2. Localiza EXCLUSIVAMENTE o próprio registro (auth_user_id = auth.uid()).
--     3. Verifica se o funcionário está ativo (ativo = true e status_acesso = 'ativo', se a coluna existir).
--     4. Atualiza SOMENTE o campo trocar_senha_primeiro_acesso = false.
--     5. NÃO permite alterar perfil, cargo, permissões, empresa_id, ativo ou vínculo.
--     6. NÃO permite atualizar o registro de outro funcionário.
--     7. NÃO remove políticas RLS e NÃO libera UPDATE geral em usuarios_equipe.
--
-- IMPORTANTE: Este arquivo NÃO é executado automaticamente pelo app.
--             Revise e aplique manualmente no SQL Editor do Supabase.
-- =============================================================================

BEGIN;

CREATE OR REPLACE FUNCTION public.concluir_troca_senha_primeiro_acesso()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_row record;
  v_status text;
  v_has_status_col boolean;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Sessão não autenticada.' USING ERRCODE = '42501';
  END IF;

  SELECT u.id, u.ativo, u.empresa_id, u.trocar_senha_primeiro_acesso
    INTO v_row
    FROM public.usuarios_equipe u
   WHERE u.auth_user_id = v_uid
   LIMIT 1;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Cadastro de funcionário não encontrado para esta sessão.' USING ERRCODE = '42501';
  END IF;

  IF v_row.ativo IS NOT TRUE THEN
    RAISE EXCEPTION 'Acesso inativo ou bloqueado.' USING ERRCODE = '42501';
  END IF;

  -- Checa status_acesso somente se a coluna da Fase 3 já tiver sido criada
  SELECT EXISTS (
    SELECT 1
      FROM information_schema.columns
     WHERE table_schema = 'public'
       AND table_name = 'usuarios_equipe'
       AND column_name = 'status_acesso'
  ) INTO v_has_status_col;

  IF v_has_status_col THEN
    EXECUTE 'SELECT COALESCE(status_acesso, ''ativo'') FROM public.usuarios_equipe WHERE id = $1'
      INTO v_status
      USING v_row.id;

    IF v_status <> 'ativo' THEN
      RAISE EXCEPTION 'Acesso bloqueado ou inativo.' USING ERRCODE = '42501';
    END IF;
  END IF;

  -- Idempotente: se já estiver false, retorna sucesso sem fazer UPDATE desnecessário
  IF COALESCE(v_row.trocar_senha_primeiro_acesso, false) = false THEN
    RETURN jsonb_build_object('ok', true, 'updated', false);
  END IF;

  -- Sinalizador local da transação para eventual trigger de proteção de perfil em usuarios_equipe
  PERFORM set_config('app.lojaki_first_access_pwd', 'true', true);

  -- Atualiza SOMENTE o indicador de troca obrigatória no próprio registro
  UPDATE public.usuarios_equipe
     SET trocar_senha_primeiro_acesso = false
   WHERE id = v_row.id
     AND auth_user_id = v_uid
     AND empresa_id = v_row.empresa_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Não foi possível concluir a liberação do primeiro acesso.' USING ERRCODE = '42501';
  END IF;

  RETURN jsonb_build_object('ok', true, 'updated', true);
END;
$$;

REVOKE ALL ON FUNCTION public.concluir_troca_senha_primeiro_acesso() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.concluir_troca_senha_primeiro_acesso() TO authenticated, service_role;

COMMIT;

-- =============================================================================
-- NOTA PARA O ADMINISTRADOR (CASO EXISTA TRIGGER BEFORE UPDATE EM usuarios_equipe)
-- =============================================================================
-- Se o seu banco Supabase possuir um trigger que lança:
--   "Sem permissão para alterar perfil, permissões ou vínculo."
-- rode primeiro a consulta de inspeção abaixo para visualizar o nome e o código:
--
--   SELECT tgname, pg_get_functiondef(tgfoid)
--     FROM pg_trigger
--    WHERE tgrelid = 'public.usuarios_equipe'::regclass
--      AND NOT tgisinternal;
--
-- Se o trigger bloquear até mesmo a RPC acima, adicione no INÍCIO do trigger
-- (ANTES da validação de admin) APENAS a exceção estrita para esta operação:
--
--   IF current_setting('app.lojaki_first_access_pwd', true) = 'true'
--      AND NEW.auth_user_id = auth.uid()
--      AND OLD.auth_user_id = auth.uid()
--      AND (to_jsonb(NEW) - 'trocar_senha_primeiro_acesso' - 'updated_at')
--          = (to_jsonb(OLD) - 'trocar_senha_primeiro_acesso' - 'updated_at')
--      AND NEW.trocar_senha_primeiro_acesso = false
--   THEN
--     RETURN NEW;
--   END IF;
--
-- Essa condição garante matematicamente que nenhum outro campo (perfil, cargo,
-- permissões, empresa_id, ativo ou vínculo) pode ser modificado pelo funcionário.
-- =============================================================================
