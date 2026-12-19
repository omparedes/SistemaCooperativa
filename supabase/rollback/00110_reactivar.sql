BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='15s';
DO $$
BEGIN
  IF to_regprocedure('public.rpc_boveda(text,jsonb,uuid)') IS NULL OR
     to_regclass('fin004_privado.movimientos') IS NULL OR
     to_regclass('fin004_privado.eventos') IS NULL OR
     NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid='public.movimientos_bancarios'::regclass
       AND tgname='trg_fin004_banco_cotejado' AND tgenabled IN ('O','A')) THEN
    RAISE EXCEPTION 'FIN-004 requiere objetos y protección bancaria íntegros.';
  END IF;
  UPDATE fin004_privado.control SET habilitado=true WHERE singleton;
  IF NOT FOUND THEN RAISE EXCEPTION 'Falta la compuerta de FIN-004.'; END IF;
END
$$;
NOTIFY pgrst,'reload schema';
COMMIT;
