-- ============================================================================
-- GEMA SAAS — MIGRAÇÃO INCREMENTAL OPCIONAL DE CAMPOS CADASTRAIS E DE PLANO
-- ============================================================================
-- Arquivo: supabase_migracao_saas_incremental_campos_opcional.sql
--
-- QUANDO EXECUTAR:
--   Somente se o painel Gestão SaaS avisar que algum dos campos opcionais
--   abaixo ainda não existe na tabela public.empresas.
--   NÃO é obrigatório para editar: nome, slug, módulos ativos, identidade
--   visual, logo, favicon, cores, SEO, WhatsApp, PIX, métodos de pagamento,
--   domínio ou configurações da loja virtual.
--
-- O QUE ESTE SCRIPT NÃO FAZ (preservação das Fases 1 e 2):
--   - NÃO recria status_operacional, exclusão lógica ou saas_empresa_eventos.
--   - NÃO recria nem altera a função public.gerenciar_empresa_saas.
--   - NÃO cria trigger que sobrescreve status_assinatura automaticamente.
--   - NÃO altera pedidos, clientes, produtos, usuários ou financeiro.
--   - NÃO remove tabelas, registros, chaves estrangeiras ou políticas RLS.
--   - NÃO abre acesso público a dados privados.
--
-- Script 100% idempotente (seguro para executar mais de uma vez).
-- ============================================================================

BEGIN;

DO $$
BEGIN
  IF to_regclass('public.empresas') IS NULL THEN
    RAISE EXCEPTION 'Tabela public.empresas não encontrada.';
  END IF;

  -- Campos cadastrais e fiscais opcionais
  ALTER TABLE public.empresas
    ADD COLUMN IF NOT EXISTS nome_fantasia text,
    ADD COLUMN IF NOT EXISTS razao_social text,
    ADD COLUMN IF NOT EXISTS documento text,
    ADD COLUMN IF NOT EXISTS responsavel_nome text,
    ADD COLUMN IF NOT EXISTS email_contato text,
    ADD COLUMN IF NOT EXISTS endereco_completo text,
    ADD COLUMN IF NOT EXISTS observacoes_admin text;

  -- Campos opcionais de plano e assinatura
  ALTER TABLE public.empresas
    ADD COLUMN IF NOT EXISTS plano_nome text NOT NULL DEFAULT 'Essencial',
    ADD COLUMN IF NOT EXISTS data_inicio date,
    ADD COLUMN IF NOT EXISTS dias_avaliacao integer NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS data_fim_avaliacao date,
    ADD COLUMN IF NOT EXISTS dia_vencimento integer;

  -- Constraints seguras e idempotentes
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'empresas_dia_vencimento_check'
      AND conrelid = 'public.empresas'::regclass
  ) THEN
    ALTER TABLE public.empresas
      ADD CONSTRAINT empresas_dia_vencimento_check
      CHECK (dia_vencimento IS NULL OR (dia_vencimento BETWEEN 1 AND 31));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'empresas_dias_avaliacao_check'
      AND conrelid = 'public.empresas'::regclass
  ) THEN
    ALTER TABLE public.empresas
      ADD CONSTRAINT empresas_dias_avaliacao_check
      CHECK (dias_avaliacao >= 0 AND dias_avaliacao <= 365);
  END IF;
END $$;

COMMIT;

-- Recarrega cache do PostgREST para reconhecer imediatamente novas colunas
NOTIFY pgrst, 'reload schema';
