-- Rollback da FASE 4: Consulta segura de pedido por telefone + número do pedido
BEGIN;
DROP FUNCTION IF EXISTS public.rpc_consultar_pedido_cliente(text, text, text);
COMMIT;
