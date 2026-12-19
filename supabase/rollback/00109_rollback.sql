-- Desactiva el acceso al módulo y conserva íntegramente sus versiones.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '15s';
CREATE OR REPLACE FUNCTION fin003a2_privado.habilitado() RETURNS boolean
LANGUAGE sql STABLE SET search_path = '' AS $$ SELECT false $$;
NOTIFY pgrst, 'reload schema';
COMMIT;
