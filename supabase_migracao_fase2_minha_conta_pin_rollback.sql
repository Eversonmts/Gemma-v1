-- ============================================================================
-- ROLLBACK FASE 2: AUTENTICAÇÃO "MINHA CONTA" POR TELEFONE + PIN
-- ============================================================================
-- Preserva integralmente public.clientes, public.pedidos, public.produtos,
-- public.cliente_enderecos, public.cliente_contas e tabelas financeiras.
-- Remove apenas as estruturas criadas pela Fase 2.
-- NÃO execute sem autorização.
-- ============================================================================

BEGIN;

DROP FUNCTION IF EXISTS public.cliente_pin_checar_telefone(uuid, text);
DROP FUNCTION IF EXISTS public.cliente_pin_limpar_dados_expirados();
DROP FUNCTION IF EXISTS public.cliente_pin_meus_pedidos(uuid, uuid);
DROP FUNCTION IF EXISTS public.cliente_pin_salvar_preferencias(uuid, uuid, boolean, boolean);
DROP FUNCTION IF EXISTS public.cliente_pin_remover_endereco(uuid, uuid, uuid);
DROP FUNCTION IF EXISTS public.cliente_pin_definir_endereco_principal(uuid, uuid, uuid);
DROP FUNCTION IF EXISTS public.cliente_pin_salvar_endereco(uuid, uuid, uuid, text, text, text, text, text, text, text, text, text, text, boolean);
DROP FUNCTION IF EXISTS public.cliente_pin_atualizar_perfil(uuid, uuid, text, text);
DROP FUNCTION IF EXISTS public.cliente_pin_conta_obter(uuid, uuid);
DROP FUNCTION IF EXISTS public._cliente_pin_assert_conta(uuid, uuid);

DROP TABLE IF EXISTS public.cliente_auth_tentativas;
DROP TABLE IF EXISTS public.cliente_auth_sessoes;
DROP TABLE IF EXISTS public.cliente_pin_credenciais;

ALTER TABLE public.cliente_contas
  DROP CONSTRAINT IF EXISTS chk_cliente_contas_auth_metodo;

ALTER TABLE public.cliente_contas
  DROP COLUMN IF EXISTS pin_verificado_em,
  DROP COLUMN IF EXISTS auth_metodo;

COMMIT;
