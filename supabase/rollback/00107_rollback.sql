-- Reversión funcional: conserva los folios, versiones, visibilidad y barreras contables.
BEGIN;
SET LOCAL lock_timeout = '5s';
CREATE OR REPLACE FUNCTION public.fn_rh_regularizacion_habilitada()
RETURNS boolean LANGUAGE sql STABLE SET search_path = ''
AS $$ SELECT false $$;
REVOKE EXECUTE ON FUNCTION public.rpc_rh_guardar_regularizacion(jsonb,bigint,uuid,timestamptz,text) FROM authenticated;
NOTIFY pgrst, 'reload schema';
COMMIT;
