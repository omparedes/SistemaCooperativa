-- =============================================================================
-- Rollback NO DESTRUCTIVO — 00105 (FIN-002A.1 Recibos Físicos Históricos)
-- -----------------------------------------------------------------------------
-- Preserva íntegramente las tablas public.recibos_historicos* y todos los
-- recibos, detalles, talonarios, metas y versiones ya capturados.
-- Elimina únicamente las RPCs nuevas y restaura rpc_capacidades_sistema() a RC2.
-- =============================================================================

BEGIN;

DROP FUNCTION IF EXISTS public.rpc_rh_reporte_ingresos(date,date,bigint);
DROP FUNCTION IF EXISTS public.rpc_rh_panel_avance(date,date,text,bigint,text,uuid,integer,integer);
DROP FUNCTION IF EXISTS public.rpc_rh_obtener_detalle(bigint);
DROP FUNCTION IF EXISTS public.rpc_rh_listar_recibos(date,date,bigint,text,text,text,uuid,text,text,integer,integer);
DROP FUNCTION IF EXISTS public.rpc_rh_revisar_estado_recibo(bigint,text,text,bigint,boolean,text,timestamptz);
DROP FUNCTION IF EXISTS public.rpc_rh_editar_recibo(bigint,date,text,bigint,bigint,text,text,bigint,jsonb,text,date,text,text,timestamptz,boolean,text);
DROP FUNCTION IF EXISTS public.rpc_rh_registrar_recibo(bigint,text,date,text,bigint,bigint,text,text,bigint,jsonb,text,date,text,text,boolean,text,text,uuid);
DROP FUNCTION IF EXISTS public.rpc_rh_buscar_candidatos_erp(bigint,text,date,text,bigint,bigint,numeric,text);
DROP FUNCTION IF EXISTS public.rpc_rh_guardar_meta_avance(integer,integer,bigint,integer,numeric,text,date,text);
DROP FUNCTION IF EXISTS public.rpc_rh_listar_talonarios();
DROP FUNCTION IF EXISTS public.rpc_rh_guardar_talonario(text,text,text,text,date,date,integer,integer,uuid,boolean,text,bigint);
DROP FUNCTION IF EXISTS public.fn_rh_validar_fecha_talonario(bigint,date,text,boolean,text);
DROP FUNCTION IF EXISTS public.fn_rh_atribucion_historica(bigint,date,text,bigint);
DROP FUNCTION IF EXISTS public.fn_rh_normalizar_numero(text);

CREATE OR REPLACE FUNCTION public.rpc_capacidades_sistema()
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
  SELECT jsonb_build_object(
    'caja_estabilizada', (to_regprocedure('public.rpc_procesar_pago(bigint,bigint,bigint,numeric,text,text,text,uuid,jsonb,numeric,timestamptz,uuid,numeric,boolean)') IS NOT NULL),
    'ajustes_saldo',     (to_regprocedure('public.rpc_listar_ajustes_saldo(text,bigint)') IS NOT NULL AND to_regprocedure('public.rpc_ajustar_saldo_favor(text,bigint,numeric,text,text,bigint,bigint,timestamptz,uuid)') IS NOT NULL),
    'gestion_recibos',   (to_regprocedure('public.rpc_buscar_recibos(text,text,text,date,date,text,text,bigint,text,integer)') IS NOT NULL AND to_regprocedure('public.rpc_corregir_recibo_emitido(bigint,timestamptz,text,text,boolean,text,text,timestamptz,uuid,date)') IS NOT NULL)
  );
$function$;

GRANT EXECUTE ON FUNCTION public.rpc_capacidades_sistema() TO authenticated;

COMMIT;
