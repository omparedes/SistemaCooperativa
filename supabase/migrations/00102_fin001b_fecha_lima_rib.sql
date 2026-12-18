-- =============================================================================
-- Migración 00102 — Fecha Civil America/Lima en RIB e Inmutabilidad de Código
-- Cooperativa Primero de Mayo · SistemaCooperativa (FIN-001B B1.2)
-- -----------------------------------------------------------------------------
-- Objetivo:
--   1. Corregir `public.generar_codigo_transaccion()` para formatear la fecha
--      civil usando `now() AT TIME ZONE 'America/Lima'` (evita salto a mañana
--      entre 19:00 y 23:59 hora Lima), sin reiniciar `seq_codigo_transaccion`
--      ni cambiar códigos ya emitidos.
--   2. Proteger `pagos.codigo_transaccion` con trigger BEFORE UPDATE para
--      garantizar inmutabilidad real una vez emitido.
-- =============================================================================

BEGIN;

CREATE OR REPLACE FUNCTION public.generar_codigo_transaccion()
RETURNS text
LANGUAGE plpgsql
AS $$
BEGIN
  RETURN 'RIB-' || to_char(now() AT TIME ZONE 'America/Lima', 'YYYYMMDD') || '-' ||
         lpad(nextval('public.seq_codigo_transaccion')::text, 6, '0');
END;
$$;

COMMENT ON FUNCTION public.generar_codigo_transaccion() IS
  'Genera códigos de transacción RIB-YYYYMMDD-000001 en fecha civil America/Lima. (00102)';

CREATE OR REPLACE FUNCTION public.tg_pagos_codigo_inmutable()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.codigo_transaccion IS DISTINCT FROM OLD.codigo_transaccion THEN
    RAISE EXCEPTION 'El código de transacción (%) es inmutable y no puede modificarse.', OLD.codigo_transaccion;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_pagos_codigo_inmutable ON public.pagos;
CREATE TRIGGER trg_pagos_codigo_inmutable
  BEFORE UPDATE ON public.pagos
  FOR EACH ROW
  EXECUTE FUNCTION public.tg_pagos_codigo_inmutable();

COMMIT;
