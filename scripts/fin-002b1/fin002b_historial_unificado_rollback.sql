-- =============================================================================
-- FIN-002B.1 — Reversión segura (solo lectura, sin impacto en datos)
-- =============================================================================
DROP FUNCTION IF EXISTS public.rpc_historial_unificado_persona(text, bigint, text, integer, integer);
