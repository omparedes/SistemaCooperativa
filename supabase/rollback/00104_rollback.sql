-- =============================================================================
-- Rollback 00104 — Retira RPCs de recibos conservando historial de versiones
-- =============================================================================
-- Reversión NO destructiva: nunca elimina `public.pagos_historial_versiones`
-- ni altera columnas históricas en `public.pagos` para preservar trazabilidad.
BEGIN;

DROP FUNCTION IF EXISTS public.rpc_redistribuir_pago_conceptos(
  bigint, jsonb, text, timestamptz, uuid, date
);
DROP FUNCTION IF EXISTS public.rpc_corregir_recibo_emitido(
  bigint, timestamptz, text, text, boolean, text, text, timestamptz, uuid, date
);
DROP FUNCTION IF EXISTS public.rpc_registrar_reimpresion_recibo(bigint, text, text);
DROP FUNCTION IF EXISTS public.rpc_obtener_historial_recibo(bigint);
DROP FUNCTION IF EXISTS public.rpc_buscar_recibos(
  text, text, text, date, date, text, text, bigint, text, integer
);
DROP FUNCTION IF EXISTS public.fn_validar_cierre_periodo_servidor(date, date, text);
DROP FUNCTION IF EXISTS public.rpc_configurar_cierre_periodo(date, text);

-- Restaurar rpc_cc_editar_pago de 00086
DROP FUNCTION IF EXISTS public.rpc_cc_editar_pago(bigint, text, timestamptz, text);
CREATE FUNCTION public.rpc_cc_editar_pago(
    p_pago_id     bigint,
    p_comprobante text,
    p_fecha_pago  timestamptz,
    p_motivo      text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_pago record;
BEGIN
    IF public.get_my_rol() NOT IN ('Administrador', 'Caja') THEN
        RAISE EXCEPTION 'Acceso denegado: solo Administrador o Caja puede editar pagos.';
    END IF;
    SELECT * INTO v_pago FROM public.pagos WHERE id = p_pago_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'Pago % no encontrado.', p_pago_id; END IF;
    IF v_pago.deleted_at IS NOT NULL THEN RAISE EXCEPTION 'El pago % está anulado y no puede editarse.', p_pago_id; END IF;
    PERFORM set_config('app.audit_motivo', coalesce(p_motivo, ''), true);
    UPDATE public.pagos
    SET comprobante = CASE WHEN p_comprobante IS NOT NULL THEN nullif(trim(p_comprobante), '') ELSE comprobante END,
        fecha_pago  = coalesce(p_fecha_pago, fecha_pago),
        updated_at  = now()
    WHERE id = p_pago_id;
    RETURN jsonb_build_object('ok', true, 'pago_id', p_pago_id, 'mensaje', 'Pago actualizado correctamente.');
END;
$$;
GRANT EXECUTE ON FUNCTION public.rpc_cc_editar_pago(bigint, text, timestamptz, text) TO authenticated;

REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.pagos_historial_versiones FROM anon, authenticated;
GRANT SELECT ON public.pagos_historial_versiones TO authenticated;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.cierres_periodo_contable FROM anon, authenticated;
GRANT SELECT ON public.cierres_periodo_contable TO authenticated;

COMMIT;
