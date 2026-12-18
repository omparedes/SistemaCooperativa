-- =============================================================================
-- Rollback 00102 — Restaura generar_codigo_transaccion de 00005 y retira trigger
-- =============================================================================
BEGIN;

DROP TRIGGER IF EXISTS trg_pagos_codigo_inmutable ON public.pagos;
DROP FUNCTION IF EXISTS public.tg_pagos_codigo_inmutable();

CREATE OR REPLACE FUNCTION public.generar_codigo_transaccion()
RETURNS text
LANGUAGE plpgsql
AS $$
BEGIN
  RETURN 'RIB-' || to_char(now(), 'YYYYMMDD') || '-' ||
         lpad(nextval('public.seq_codigo_transaccion')::text, 6, '0');
END;
$$;

COMMIT;
