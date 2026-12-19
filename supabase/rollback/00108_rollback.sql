-- Desactiva exclusivamente escrituras. Conserva consultas, documentos y versiones.
BEGIN;
SET LOCAL lock_timeout = '5s';
CREATE OR REPLACE FUNCTION fin002b_privado.habilitado() RETURNS boolean
LANGUAGE sql STABLE SET search_path = '' AS $$ SELECT false $$;
NOTIFY pgrst, 'reload schema';
COMMIT;
