-- =============================================================================
-- Rollback 00103 — Retira RPCs de ajustes conservando el historial en tabla
-- =============================================================================
-- Reversión NO destructiva: nunca elimina `public.ajustes_saldo_favor` para
-- preservar íntegramente el historial y evidencia contable generados.
BEGIN;

DROP FUNCTION IF EXISTS public.rpc_listar_ajustes_saldo(text, bigint);
DROP FUNCTION IF EXISTS public.rpc_ajustar_saldo_favor(
  text, bigint, numeric, text, text, bigint, bigint, timestamptz, uuid
);

REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.ajustes_saldo_favor FROM anon, authenticated;
GRANT SELECT ON public.ajustes_saldo_favor TO authenticated;

COMMIT;
