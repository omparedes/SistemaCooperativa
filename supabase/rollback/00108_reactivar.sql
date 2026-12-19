BEGIN;
SET LOCAL lock_timeout = '5s';
DO $$
BEGIN
  IF to_regclass('fin002b_privado.documentos') IS NULL
     OR to_regclass('fin002b_privado.versiones') IS NULL
     OR to_regclass('fin002b_privado.identidades') IS NULL
     OR to_regprocedure('public.rpc_hd_guardar(jsonb,bigint,uuid,integer,text)') IS NULL
     OR to_regprocedure('fin002b_privado.habilitado()') IS NULL THEN
    RAISE EXCEPTION 'Reactivación cancelada: instalación 00108 incompleta.';
  END IF;
END $$;
CREATE OR REPLACE FUNCTION fin002b_privado.habilitado() RETURNS boolean
LANGUAGE sql STABLE SET search_path = '' AS $$ SELECT true $$;
NOTIFY pgrst, 'reload schema';
COMMIT;
