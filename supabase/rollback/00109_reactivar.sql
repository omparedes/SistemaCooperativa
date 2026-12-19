BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '15s';
DO $$
BEGIN
  IF to_regclass('fin003a2_privado.cierres') IS NULL OR to_regclass('fin003a2_privado.expedientes') IS NULL
    OR to_regprocedure('public.rpc_conciliacion_historica(text,jsonb)') IS NULL THEN
    RAISE EXCEPTION 'FIN-003A.2 no se encuentra instalado íntegramente.';
  END IF;
END
$$;
CREATE OR REPLACE FUNCTION fin003a2_privado.habilitado() RETURNS boolean
LANGUAGE sql STABLE SET search_path = '' AS $$ SELECT true $$;
NOTIFY pgrst, 'reload schema';
COMMIT;
