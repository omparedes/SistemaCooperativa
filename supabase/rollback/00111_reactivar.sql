-- Restablece aperturas, conteos y clasificación. La autorización de
-- traslados permanece desactivada hasta una decisión operativa independiente.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='20s';
DO $$
DECLARE t text;
BEGIN
  IF to_regprocedure('public.rpc_caja_boveda(text,jsonb,uuid)') IS NULL
    OR to_regclass('fin0041_privado.aperturas') IS NULL THEN
    RAISE EXCEPTION 'FIN-004.1 requiere objetos de apertura y custodia íntegros.';
  END IF;
  FOREACH t IN ARRAY ARRAY['pagos','ingresos_internos','gastos','recaudacion_abonos','caja_aperturas','caja_ajustes','movimientos_bancarios'] LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_trigger
      WHERE tgrelid=to_regclass('public.'||t) AND tgname='fin0041_guardar_custodia' AND tgenabled IN ('O','A')) THEN
      RAISE EXCEPTION 'Falta el control transaccional para %.',t;
    END IF;
  END LOOP;
  IF fin0041_privado.fase()='SUSPENDIDO' THEN
    PERFORM fin0041_privado.transicionar('PROTECCION','Recuperación técnica mediante procedimiento 00111');
  ELSIF fin0041_privado.fase()<>'PROTECCION' THEN
    RAISE EXCEPTION 'La recuperación requiere una custodia suspendida.';
  END IF;
END
$$;
NOTIFY pgrst,'reload schema';
COMMIT;
