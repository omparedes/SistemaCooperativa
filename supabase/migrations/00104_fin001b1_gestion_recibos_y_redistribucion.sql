-- =============================================================================
-- Migración 00104 — Gestión de Recibos Emitidos, Versionado y Redistribución
-- Cooperativa Primero de Mayo · SistemaCooperativa (FIN-001B.1 §3)
-- -----------------------------------------------------------------------------
-- Objetivo:
--   1. Tabla append-only `public.pagos_historial_versiones` para conservar
--      evidencia de versión original, reimpresiones, correcciones y
--      redistribuciones de conceptos sin mutar ni borrar historial.
--   2. `rpc_buscar_recibos`: búsqueda y consulta centralizada exclusivamente
--      sobre `public.pagos` (separada de `ingresos_internos` e históricos).
--   3. `rpc_obtener_historial_recibo` y `rpc_registrar_reimpresion_recibo`.
--   4. `rpc_corregir_recibo_emitido`: corrección controlada (Admin) de fecha
--      efectiva, método (`Efectivo`/`Transferencia`), comprobante (con limpieza
--      explícita) y observación, conservando `codigo_transaccion`, `created_at`,
--      pagador y `monto_total`, con OCC, idempotencia y bloqueo por cierre.
--   5. `rpc_redistribuir_pago_conceptos`: reasigna conceptos de un pago vigente
--      entre deudas elegibles del MISMO pagador en una sola transacción ACID,
--      en orden canónico de bloqueos, conservando importe total, saldo,
--      responsable y correlativo original.
-- =============================================================================

BEGIN;

-- -----------------------------------------------------------------------------
-- 1. Tabla append-only public.pagos_historial_versiones
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.pagos_historial_versiones (
  id              bigserial   PRIMARY KEY,
  pago_id         bigint      NOT NULL REFERENCES public.pagos(id) ON DELETE RESTRICT,
  version_numero  integer     NOT NULL CHECK (version_numero >= 1),
  tipo_evento     text        NOT NULL CHECK (tipo_evento IN ('REIMPRESION', 'CORRECCION_DATOS', 'REDISTRIBUCION')),
  formato         text,
  motivo          text        NOT NULL CHECK (length(trim(motivo)) >= 3),
  snapshot_antes  jsonb,
  snapshot_despues jsonb      NOT NULL,
  idempotency_key uuid        UNIQUE,
  idempotency_hash text,
  idempotency_actor uuid,
  created_at      timestamptz NOT NULL DEFAULT now(),
  created_by      uuid        NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT
);

ALTER TABLE public.pagos_historial_versiones
  ADD COLUMN IF NOT EXISTS idempotency_hash  text,
  ADD COLUMN IF NOT EXISTS idempotency_actor uuid;

CREATE INDEX IF NOT EXISTS idx_pagos_hist_vers_pago
  ON public.pagos_historial_versiones (pago_id, created_at DESC, id DESC);

DROP TRIGGER IF EXISTS trg_audit_pagos_historial_versiones ON public.pagos_historial_versiones;
CREATE TRIGGER trg_audit_pagos_historial_versiones
  AFTER INSERT OR UPDATE OR DELETE ON public.pagos_historial_versiones
  FOR EACH ROW EXECUTE FUNCTION public.log_audit_action();

ALTER TABLE public.pagos_historial_versiones ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS pol_pagos_hist_vers_select ON public.pagos_historial_versiones;
CREATE POLICY pol_pagos_hist_vers_select ON public.pagos_historial_versiones
  FOR SELECT TO authenticated
  USING (public.get_my_rol() IN ('Administrador', 'Caja'));

REVOKE ALL ON public.pagos_historial_versiones FROM anon, authenticated;
GRANT SELECT ON public.pagos_historial_versiones TO authenticated;

-- -----------------------------------------------------------------------------
-- 1b. Política autoritativa de cierre contable en servidor (fail-closed)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.cierres_periodo_contable (
  id                    bigserial   PRIMARY KEY,
  periodo_cerrado_hasta date        NOT NULL,
  verificado            boolean     NOT NULL DEFAULT false,
  motivo                text        NOT NULL CHECK (length(trim(motivo)) >= 5),
  updated_at            timestamptz NOT NULL DEFAULT now(),
  updated_by            uuid        REFERENCES auth.users(id) ON DELETE RESTRICT
);

DROP TRIGGER IF EXISTS trg_audit_cierres_periodo_contable ON public.cierres_periodo_contable;
CREATE TRIGGER trg_audit_cierres_periodo_contable
  AFTER INSERT OR UPDATE OR DELETE ON public.cierres_periodo_contable
  FOR EACH ROW EXECUTE FUNCTION public.log_audit_action();

ALTER TABLE public.cierres_periodo_contable ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS pol_cierres_periodo_select ON public.cierres_periodo_contable;
CREATE POLICY pol_cierres_periodo_select ON public.cierres_periodo_contable
  FOR SELECT TO authenticated
  USING (public.get_my_rol() IN ('Administrador', 'Caja'));

REVOKE ALL ON public.cierres_periodo_contable FROM anon, authenticated;
GRANT SELECT ON public.cierres_periodo_contable TO authenticated;

CREATE OR REPLACE FUNCTION public.rpc_configurar_cierre_periodo(
  p_periodo_cerrado_hasta date,
  p_motivo                text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_actor         uuid := auth.uid();
  v_id            bigint;
  v_cierre_actual date;
BEGIN
  IF v_actor IS NULL OR public.get_my_rol() IS DISTINCT FROM 'Administrador'
     OR NOT EXISTS (SELECT 1 FROM public.perfiles pr WHERE pr.id = v_actor AND pr.activo IS TRUE) THEN
    RAISE EXCEPTION 'Acceso denegado: solo Administrador puede configurar el cierre de período en servidor.';
  END IF;
  IF p_periodo_cerrado_hasta IS NULL THEN
    RAISE EXCEPTION 'Debe indicar la fecha de cierre de período.';
  END IF;
  IF p_motivo IS NULL OR length(trim(p_motivo)) < 5 THEN
    RAISE EXCEPTION 'El motivo del cierre es obligatorio (mínimo 5 caracteres).';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('cierres_periodo_contable'));

  SELECT c.periodo_cerrado_hasta
  INTO v_cierre_actual
  FROM public.cierres_periodo_contable c
  WHERE c.verificado IS TRUE
  ORDER BY c.updated_at DESC, c.id DESC
  LIMIT 1;

  IF v_cierre_actual IS NOT NULL AND p_periodo_cerrado_hasta < v_cierre_actual THEN
    RAISE EXCEPTION 'No se permite retroceder el cierre contable vigente (% -> %) mediante configuración ordinaria. Toda reapertura excepcional requiere un procedimiento autorizado independiente.',
      v_cierre_actual, p_periodo_cerrado_hasta;
  END IF;

  PERFORM set_config('app.audit_motivo', trim(p_motivo), true);

  INSERT INTO public.cierres_periodo_contable (periodo_cerrado_hasta, verificado, motivo, updated_by)
  VALUES (p_periodo_cerrado_hasta, true, trim(p_motivo), v_actor)
  RETURNING id INTO v_id;

  RETURN jsonb_build_object(
    'ok', true,
    'cierre_id', v_id,
    'periodo_cerrado_hasta', p_periodo_cerrado_hasta
  );
END;
$function$;

GRANT EXECUTE ON FUNCTION public.rpc_configurar_cierre_periodo(date, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.fn_validar_cierre_periodo_servidor(
  p_fecha_origen  date,
  p_fecha_destino date,
  p_operacion     text
)
RETURNS void
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_cierre date;
BEGIN
  SELECT c.periodo_cerrado_hasta
  INTO v_cierre
  FROM public.cierres_periodo_contable c
  WHERE c.verificado IS TRUE
  ORDER BY c.updated_at DESC, c.id DESC
  LIMIT 1;

  IF NOT FOUND OR v_cierre IS NULL THEN
    RAISE EXCEPTION 'Política de cierre contable no configurada o no verificada en servidor: % ordinaria bloqueada hasta configurar cierre (rpc_configurar_cierre_periodo).',
      coalesce(p_operacion, 'operación');
  END IF;

  IF (p_fecha_origen IS NOT NULL AND p_fecha_origen <= v_cierre)
     OR (p_fecha_destino IS NOT NULL AND p_fecha_destino <= v_cierre) THEN
    RAISE EXCEPTION 'El recibo pertenece o apunta a un período cerrado en servidor (<= %): % ordinaria bloqueada; derivar a revisión administrativa.',
      v_cierre, coalesce(p_operacion, 'operación');
  END IF;
END;
$function$;

GRANT EXECUTE ON FUNCTION public.fn_validar_cierre_periodo_servidor(date, date, text) TO authenticated;

-- -----------------------------------------------------------------------------
-- 2. RPC: public.rpc_buscar_recibos (exclusivo sobre public.pagos)
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rpc_buscar_recibos(
  p_codigo      text    DEFAULT NULL,
  p_pagador     text    DEFAULT NULL,
  p_puesto      text    DEFAULT NULL,
  p_fecha_desde date    DEFAULT NULL,
  p_fecha_hasta date    DEFAULT NULL,
  p_tipo_fecha  text    DEFAULT 'pago',
  p_metodo      text    DEFAULT NULL,
  p_concepto_id bigint  DEFAULT NULL,
  p_estado      text    DEFAULT 'todos',
  p_limit       integer DEFAULT 100
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_rol       text;
  v_ts_ini    timestamptz;
  v_ts_fin    timestamptz;
  v_lim       integer := least(greatest(coalesce(p_limit, 100), 1), 300);
  v_cod       text := nullif(trim(p_codigo), '');
  v_pag       text := nullif(trim(p_pagador), '');
  v_pue       text := nullif(trim(p_puesto), '');
  v_result    jsonb;
BEGIN
  v_rol := public.get_my_rol();
  IF auth.uid() IS NULL OR coalesce(v_rol, '') NOT IN ('Administrador', 'Caja')
     OR NOT EXISTS (SELECT 1 FROM public.perfiles pr WHERE pr.id = auth.uid() AND pr.activo IS TRUE) THEN
    RAISE EXCEPTION 'Acceso denegado.';
  END IF;

  IF p_tipo_fecha NOT IN ('pago', 'emision') THEN
    RAISE EXCEPTION 'p_tipo_fecha inválido: %. Usar pago o emision.', p_tipo_fecha;
  END IF;

  IF p_estado NOT IN ('todos', 'vigentes', 'anulados') THEN
    RAISE EXCEPTION 'p_estado inválido: %. Usar todos, vigentes o anulados.', p_estado;
  END IF;

  IF p_fecha_desde IS NOT NULL THEN
    v_ts_ini := p_fecha_desde::timestamp AT TIME ZONE 'America/Lima';
  END IF;
  IF p_fecha_hasta IS NOT NULL THEN
    v_ts_fin := (p_fecha_hasta + 1)::timestamp AT TIME ZONE 'America/Lima';
  END IF;

  SELECT coalesce(jsonb_agg(row_obj ORDER BY row_obj.fecha_pago DESC, row_obj.id DESC), '[]'::jsonb)
  INTO v_result
  FROM (
    SELECT
      p.id,
      p.codigo_transaccion,
      p.version_actual,
      p.requiere_revision,
      p.fecha_pago,
      p.created_at,
      p.updated_at,
      p.deleted_at,
      (p.deleted_at IS NOT NULL) AS anulado,
      p.motivo_anulacion,
      p.monto_total,
      p.metodo_pago,
      p.comprobante,
      p.observacion,
      CASE WHEN p.socio_id IS NOT NULL THEN 'socio' ELSE 'inquilino' END AS tipo_pagador,
      CASE
        WHEN p.socio_id IS NOT NULL THEN 'Socio titular'
        ELSE coalesce(i.tipo_inquilino, 'Inquilino')
      END AS tipo_pagador_label,
      coalesce(p.socio_id, p.inquilino_id) AS persona_id,
      coalesce(
        nullif(trim(coalesce(s.apellidos, '') || CASE WHEN coalesce(s.nombres, '') <> '' THEN ', ' || s.nombres ELSE '' END), ''),
        nullif(trim(coalesce(i.apellidos, '') || CASE WHEN coalesce(i.nombres, '') <> '' THEN ', ' || i.nombres ELSE '' END), ''),
        '—'
      ) AS nombre_pagador,
      coalesce(s.dni, i.dni, '') AS dni_pagador,
      coalesce(s.saldo_a_favor, i.saldo_a_favor, 0) AS saldo_actual_pagador,
      p.puesto_id,
      coalesce(pu.codigo_puesto, '—') AS codigo_puesto,
      coalesce(pf.nombres, pf.email, 'Sistema de Recaudación') AS cajero,
      EXISTS (
        SELECT 1 FROM public.caja_ajustes cj
        WHERE cj.fecha = (p.fecha_pago AT TIME ZONE 'America/Lima')::date
      ) AS tiene_ajuste_caja,
      CASE
        WHEN p.deleted_at IS NOT NULL
         AND NOT EXISTS (
           SELECT 1 FROM public.detalle_pagos dp_s
           WHERE dp_s.pago_id = p.id AND dp_s.sustituido_por_version IS NOT NULL
         )
         AND (
           (
             SELECT count(DISTINCT dp_t.deleted_at)
             FROM public.detalle_pagos dp_t
             WHERE dp_t.pago_id = p.id AND dp_t.deleted_at IS NOT NULL
           ) > 1
           OR (coalesce(det.total_aplicado, 0) > p.monto_total AND p.saldo_utilizado_snapshot IS NULL)
         )
          THEN NULL::numeric
        ELSE coalesce(det.total_aplicado, 0)
      END AS total_aplicado,
      CASE
        WHEN p.deleted_at IS NOT NULL
         AND NOT EXISTS (
           SELECT 1 FROM public.detalle_pagos dp_s
           WHERE dp_s.pago_id = p.id AND dp_s.sustituido_por_version IS NOT NULL
         )
         AND (
           (
             SELECT count(DISTINCT dp_t.deleted_at)
             FROM public.detalle_pagos dp_t
             WHERE dp_t.pago_id = p.id AND dp_t.deleted_at IS NOT NULL
           ) > 1
           OR (coalesce(det.total_aplicado, 0) > p.monto_total AND p.saldo_utilizado_snapshot IS NULL)
         )
          THEN NULL::numeric
        ELSE coalesce(p.saldo_utilizado_snapshot, greatest(0, round(coalesce(det.total_aplicado, 0) - p.monto_total, 2)))
      END AS saldo_utilizado,
      CASE
        WHEN p.deleted_at IS NOT NULL
         AND NOT EXISTS (
           SELECT 1 FROM public.detalle_pagos dp_s
           WHERE dp_s.pago_id = p.id AND dp_s.sustituido_por_version IS NOT NULL
         )
         AND (
           (
             SELECT count(DISTINCT dp_t.deleted_at)
             FROM public.detalle_pagos dp_t
             WHERE dp_t.pago_id = p.id AND dp_t.deleted_at IS NOT NULL
           ) > 1
           OR (coalesce(det.total_aplicado, 0) > p.monto_total AND p.saldo_utilizado_snapshot IS NULL)
         )
          THEN NULL::numeric
        ELSE coalesce(p.excedente_generado_snapshot, greatest(0, round(p.monto_total - coalesce(det.total_aplicado, 0), 2)))
      END AS excedente_generado,
      CASE WHEN p.deleted_at IS NULL THEN p.monto_total ELSE 0::numeric END AS ingreso_vigente,
      (p.saldo_utilizado_snapshot IS NOT NULL OR p.excedente_generado_snapshot IS NOT NULL) AS tiene_snapshot_emision,
      CASE
        WHEN p.deleted_at IS NOT NULL
         AND NOT EXISTS (
           SELECT 1 FROM public.detalle_pagos dp_s
           WHERE dp_s.pago_id = p.id AND dp_s.sustituido_por_version IS NOT NULL
         )
         AND (
           (
             SELECT count(DISTINCT dp_t.deleted_at)
             FROM public.detalle_pagos dp_t
             WHERE dp_t.pago_id = p.id AND dp_t.deleted_at IS NOT NULL
           ) > 1
           OR (coalesce(det.total_aplicado, 0) > p.monto_total AND p.saldo_utilizado_snapshot IS NULL)
         )
          THEN 'INDETERMINADA'
        ELSE 'VERIFICADA'
      END AS trazabilidad_detalle,
      coalesce(det.detalle_json, '[]'::jsonb) AS detalle
    FROM public.pagos p
    LEFT JOIN public.socios s ON s.id = p.socio_id
    LEFT JOIN public.inquilinos i ON i.id = p.inquilino_id
    LEFT JOIN public.puestos pu ON pu.id = p.puesto_id
    LEFT JOIN public.perfiles pf ON pf.id = p.created_by
    LEFT JOIN LATERAL (
      SELECT
        round(coalesce(sum(dp.monto_aplicado), 0), 2) AS total_aplicado,
        jsonb_agg(jsonb_build_object(
          'detalle_id',     dp.id,
          'monto_id',       dp.monto_id,
          'concepto_id',    mc.concepto_id,
          'concepto',       coalesce(c.nombre, '?'),
          'codigo_puesto',  pu_d.codigo_puesto,
          'periodo_anio',   mc.periodo_anio,
          'periodo_mes',    mc.periodo_mes,
          'monto_original', mc.monto,
          'monto_aplicado', dp.monto_aplicado
        ) ORDER BY dp.id ASC) AS detalle_json
      FROM public.detalle_pagos dp
      JOIN public.montos_por_cobrar mc ON mc.id = dp.monto_id
      JOIN public.conceptos c ON c.id = mc.concepto_id
      LEFT JOIN public.puestos pu_d ON pu_d.id = mc.puesto_id
      WHERE dp.pago_id = p.id
        AND dp.sustituido_por_version IS NULL
        AND (p.deleted_at IS NOT NULL OR dp.deleted_at IS NULL)
    ) det ON true
    WHERE (p_estado = 'todos'
           OR (p_estado = 'vigentes' AND p.deleted_at IS NULL)
           OR (p_estado = 'anulados' AND p.deleted_at IS NOT NULL))
      AND (p_metodo IS NULL OR trim(p_metodo) = '' OR p.metodo_pago = p_metodo)
      AND (v_cod IS NULL OR p.codigo_transaccion ILIKE '%' || v_cod || '%' OR coalesce(p.comprobante, '') ILIKE '%' || v_cod || '%')
      AND (v_pue IS NULL OR coalesce(pu.codigo_puesto, '') ILIKE '%' || v_pue || '%')
      AND (v_pag IS NULL
           OR coalesce(s.apellidos, '') || ' ' || coalesce(s.nombres, '') || ' ' || coalesce(s.dni, '') ILIKE '%' || v_pag || '%'
           OR coalesce(i.apellidos, '') || ' ' || coalesce(i.nombres, '') || ' ' || coalesce(i.dni, '') ILIKE '%' || v_pag || '%')
      AND (v_ts_ini IS NULL OR (
           CASE WHEN p_tipo_fecha = 'pago' THEN p.fecha_pago >= v_ts_ini ELSE p.created_at >= v_ts_ini END
      ))
      AND (v_ts_fin IS NULL OR (
           CASE WHEN p_tipo_fecha = 'pago' THEN p.fecha_pago < v_ts_fin ELSE p.created_at < v_ts_fin END
      ))
      AND (p_concepto_id IS NULL OR EXISTS (
        SELECT 1
        FROM public.detalle_pagos dp_f
        JOIN public.montos_por_cobrar mc_f ON mc_f.id = dp_f.monto_id
        WHERE dp_f.pago_id = p.id
          AND mc_f.concepto_id = p_concepto_id
          AND dp_f.sustituido_por_version IS NULL
          AND (p.deleted_at IS NOT NULL OR dp_f.deleted_at IS NULL)
      ))
    ORDER BY p.fecha_pago DESC, p.id DESC
    LIMIT v_lim
  ) row_obj;

  RETURN v_result;
END;
$function$;

GRANT EXECUTE ON FUNCTION public.rpc_buscar_recibos(
  text, text, text, date, date, text, text, bigint, text, integer
) TO authenticated;

-- -----------------------------------------------------------------------------
-- 3. RPC: public.rpc_obtener_historial_recibo
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rpc_obtener_historial_recibo(p_pago_id bigint)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_result jsonb;
BEGIN
  IF auth.uid() IS NULL OR coalesce(public.get_my_rol(), '') NOT IN ('Administrador', 'Caja')
     OR NOT EXISTS (SELECT 1 FROM public.perfiles pr WHERE pr.id = auth.uid() AND pr.activo IS TRUE) THEN
    RAISE EXCEPTION 'Acceso denegado.';
  END IF;

  SELECT coalesce(jsonb_agg(jsonb_build_object(
    'id',               h.id,
    'version_numero',   h.version_numero,
    'tipo_evento',      h.tipo_evento,
    'formato',          h.formato,
    'motivo',           h.motivo,
    'snapshot_antes',   h.snapshot_antes,
    'snapshot_despues', h.snapshot_despues,
    'created_at',       h.created_at,
    'actor',            coalesce(pf.nombres, pf.email, 'Sistema')
  ) ORDER BY h.created_at DESC, h.id DESC), '[]'::jsonb)
  INTO v_result
  FROM public.pagos_historial_versiones h
  LEFT JOIN public.perfiles pf ON pf.id = h.created_by
  WHERE h.pago_id = p_pago_id;

  RETURN v_result;
END;
$function$;

GRANT EXECUTE ON FUNCTION public.rpc_obtener_historial_recibo(bigint) TO authenticated;

-- -----------------------------------------------------------------------------
-- 4. RPC: public.rpc_registrar_reimpresion_recibo (solo copia, sin ingreso nuevo)
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rpc_registrar_reimpresion_recibo(
  p_pago_id bigint,
  p_formato text DEFAULT 'A4',
  p_motivo  text DEFAULT 'Reimpresión de copia solicitada en caja'
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_actor  uuid;
  v_rol    text;
  v_pago   record;
  v_hist   bigint;
BEGIN
  v_actor := auth.uid();
  v_rol := public.get_my_rol();

  IF v_actor IS NULL OR coalesce(v_rol, '') NOT IN ('Administrador', 'Caja')
     OR NOT EXISTS (SELECT 1 FROM public.perfiles pr WHERE pr.id = v_actor AND pr.activo IS TRUE) THEN
    RAISE EXCEPTION 'Acceso denegado.';
  END IF;

  IF p_formato NOT IN ('A4', 'TICKET_80MM') THEN
    RAISE EXCEPTION 'Formato inválido: %.', p_formato;
  END IF;

  SELECT id, codigo_transaccion, version_actual, fecha_pago, metodo_pago, monto_total, deleted_at
  INTO v_pago
  FROM public.pagos
  WHERE id = p_pago_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Recibo % no encontrado.', p_pago_id;
  END IF;

  IF v_pago.deleted_at IS NOT NULL THEN
    RAISE EXCEPTION 'No se puede reimprimir como vigente un recibo anulado (%).', v_pago.codigo_transaccion;
  END IF;

  PERFORM set_config('app.audit_motivo', coalesce(nullif(trim(p_motivo), ''), 'Reimpresión de copia'), true);

  INSERT INTO public.pagos_historial_versiones (
    pago_id,
    version_numero,
    tipo_evento,
    formato,
    motivo,
    snapshot_antes,
    snapshot_despues,
    created_by
  ) VALUES (
    p_pago_id,
    v_pago.version_actual,
    'REIMPRESION',
    p_formato,
    coalesce(nullif(trim(p_motivo), ''), 'Reimpresión de copia solicitada en caja'),
    NULL,
    jsonb_build_object(
      'codigo_transaccion', v_pago.codigo_transaccion,
      'version_actual',     v_pago.version_actual,
      'formato',            p_formato,
      'monto_total',        v_pago.monto_total,
      'metodo_pago',        v_pago.metodo_pago,
      'fecha_pago',         v_pago.fecha_pago
    ),
    v_actor
  )
  RETURNING id INTO v_hist;

  RETURN jsonb_build_object(
    'ok',                 true,
    'historial_id',       v_hist,
    'codigo_transaccion', v_pago.codigo_transaccion,
    'version_actual',     v_pago.version_actual
  );
END;
$function$;

GRANT EXECUTE ON FUNCTION public.rpc_registrar_reimpresion_recibo(bigint, text, text) TO authenticated;

-- -----------------------------------------------------------------------------
-- 5. RPC: public.rpc_corregir_recibo_emitido
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rpc_corregir_recibo_emitido(
  p_pago_id              bigint,
  p_fecha_pago           timestamptz,
  p_metodo_pago          text,
  p_comprobante          text,
  p_limpiar_comprobante  boolean DEFAULT false,
  p_observacion          text    DEFAULT NULL,
  p_motivo               text    DEFAULT NULL,
  p_expected_updated_at  timestamptz DEFAULT NULL,
  p_idempotency_key      uuid    DEFAULT NULL,
  p_periodo_cerrado_hasta date   DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_actor         uuid;
  v_rol           text;
  v_hist_exist    record;
  v_pago          record;
  v_nuevo_metodo  text;
  v_nueva_fecha   timestamptz;
  v_nuevo_comp    text;
  v_nueva_obs     text;
  v_nueva_version integer;
  v_updated_at    timestamptz;
  v_antes         jsonb;
  v_despues       jsonb;
  v_idemp_hash    text;
BEGIN
  v_actor := auth.uid();
  v_rol := public.get_my_rol();

  IF v_actor IS NULL OR v_rol IS DISTINCT FROM 'Administrador'
     OR NOT EXISTS (SELECT 1 FROM public.perfiles pr WHERE pr.id = v_actor AND pr.activo IS TRUE) THEN
    RAISE EXCEPTION 'Acceso denegado: solo Administrador autenticado puede corregir recibos emitidos.';
  END IF;

  IF p_idempotency_key IS NULL THEN
    RAISE EXCEPTION 'La clave de idempotencia es obligatoria.';
  END IF;

  v_idemp_hash := md5(
    jsonb_build_object(
      'op', 'CORRECCION_DATOS',
      'pago_id', p_pago_id,
      'fecha_pago', p_fecha_pago,
      'metodo_pago', nullif(trim(coalesce(p_metodo_pago, '')), ''),
      'comprobante', nullif(trim(coalesce(p_comprobante, '')), ''),
      'limpiar_comprobante', coalesce(p_limpiar_comprobante, false),
      'observacion', nullif(trim(coalesce(p_observacion, '')), ''),
      'motivo', trim(coalesce(p_motivo, ''))
    )::text
  );

  PERFORM pg_advisory_xact_lock(hashtext('recibo_idemp:' || p_idempotency_key::text));

  SELECT * INTO v_hist_exist
  FROM public.pagos_historial_versiones h
  WHERE h.idempotency_key = p_idempotency_key;

  IF FOUND THEN
    IF v_hist_exist.tipo_evento IS DISTINCT FROM 'CORRECCION_DATOS'
       OR v_hist_exist.idempotency_hash IS DISTINCT FROM v_idemp_hash
       OR v_hist_exist.idempotency_actor IS DISTINCT FROM v_actor THEN
      RAISE EXCEPTION 'Conflicto de idempotencia: la clave % ya fue utilizada con otra operación, contenido o actor.', p_idempotency_key;
    END IF;

    RETURN jsonb_build_object(
      'ok',             true,
      'idempotente',    true,
      'pago_id',        v_hist_exist.pago_id,
      'version_actual', v_hist_exist.version_numero
    );
  END IF;

  IF p_expected_updated_at IS NULL THEN
    RAISE EXCEPTION 'La marca updated_at es obligatoria para control de concurrencia.';
  END IF;

  IF p_motivo IS NULL OR length(trim(p_motivo)) < 5 THEN
    RAISE EXCEPTION 'El motivo de corrección es obligatorio (mínimo 5 caracteres).';
  END IF;

  SELECT * INTO v_pago
  FROM public.pagos
  WHERE id = p_pago_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Recibo % no encontrado.', p_pago_id;
  END IF;

  IF v_pago.deleted_at IS NOT NULL THEN
    RAISE EXCEPTION 'El recibo % está anulado y no puede editarse.', v_pago.codigo_transaccion;
  END IF;

  IF v_pago.updated_at <> p_expected_updated_at THEN
    RAISE EXCEPTION 'El recibo % fue modificado por otro usuario. Actualice la consulta antes de guardar.', v_pago.codigo_transaccion;
  END IF;

  v_nuevo_metodo := coalesce(nullif(trim(p_metodo_pago), ''), v_pago.metodo_pago);
  v_nueva_fecha  := coalesce(p_fecha_pago, v_pago.fecha_pago);

  IF v_nuevo_metodo NOT IN ('Efectivo', 'Transferencia') THEN
    RAISE EXCEPTION 'Método de pago inválido: %.', v_nuevo_metodo;
  END IF;

  IF v_pago.monto_total = 0 AND v_nuevo_metodo IS DISTINCT FROM v_pago.metodo_pago THEN
    RAISE EXCEPTION 'Los recibos cubiertos 100%% con saldo a favor (S/ 0.00) no admiten cambio de método de pago.';
  END IF;

  IF (v_nueva_fecha AT TIME ZONE 'America/Lima')::date > (now() AT TIME ZONE 'America/Lima')::date THEN
    RAISE EXCEPTION 'La fecha efectiva de pago no puede ser futura respecto al día actual en Lima.';
  END IF;

  -- Guardia autoritativa de cierre contable en servidor (fail-closed)
  PERFORM public.fn_validar_cierre_periodo_servidor(
    (v_pago.fecha_pago AT TIME ZONE 'America/Lima')::date,
    (v_nueva_fecha AT TIME ZONE 'America/Lima')::date,
    'corrección de recibo'
  );

  -- Guardia opcional adicional si el caller envía un corte más estricto
  IF p_periodo_cerrado_hasta IS NOT NULL AND (
       (v_pago.fecha_pago AT TIME ZONE 'America/Lima')::date <= p_periodo_cerrado_hasta
    OR (v_nueva_fecha AT TIME ZONE 'America/Lima')::date <= p_periodo_cerrado_hasta
  ) THEN
    RAISE EXCEPTION 'El recibo pertenece o apunta a un período cerrado (<= %): edición ordinaria bloqueada; derivar a revisión administrativa.', p_periodo_cerrado_hasta;
  END IF;

  IF (
    v_nuevo_metodo IS DISTINCT FROM v_pago.metodo_pago
    OR (v_nueva_fecha AT TIME ZONE 'America/Lima')::date IS DISTINCT FROM (v_pago.fecha_pago AT TIME ZONE 'America/Lima')::date
  ) AND EXISTS (
    SELECT 1 FROM public.caja_ajustes cj
    WHERE cj.fecha IN (
      (v_pago.fecha_pago AT TIME ZONE 'America/Lima')::date,
      (v_nueva_fecha AT TIME ZONE 'America/Lima')::date
    )
  ) THEN
    RAISE EXCEPTION 'La fecha origen (%) o destino (%) tiene ajustes de arqueo de caja registrados: la modificación ordinaria de fecha o método está bloqueada y debe derivarse a revisión.',
      to_char((v_pago.fecha_pago AT TIME ZONE 'America/Lima')::date, 'YYYY-MM-DD'),
      to_char((v_nueva_fecha AT TIME ZONE 'America/Lima')::date, 'YYYY-MM-DD');
  END IF;

  IF p_limpiar_comprobante THEN
    v_nuevo_comp := NULL;
  ELSIF p_comprobante IS NOT NULL THEN
    v_nuevo_comp := nullif(trim(p_comprobante), '');
  ELSE
    v_nuevo_comp := v_pago.comprobante;
  END IF;

  IF v_nuevo_metodo = 'Transferencia' AND nullif(trim(coalesce(v_nuevo_comp, '')), '') IS NULL THEN
    RAISE EXCEPTION 'Las transferencias requieren indicar el número de operación o referencia bancaria.';
  END IF;

  v_nueva_obs := CASE
    WHEN p_observacion IS NOT NULL THEN nullif(trim(p_observacion), '')
    ELSE v_pago.observacion
  END;

  IF v_nueva_fecha IS NOT DISTINCT FROM v_pago.fecha_pago
     AND v_nuevo_metodo IS NOT DISTINCT FROM v_pago.metodo_pago
     AND v_nuevo_comp IS NOT DISTINCT FROM v_pago.comprobante
     AND v_nueva_obs IS NOT DISTINCT FROM v_pago.observacion THEN
    RAISE EXCEPTION 'No se detectaron cambios respecto a la versión actual del recibo.';
  END IF;

  v_nueva_version := v_pago.version_actual + 1;

  v_antes := jsonb_build_object(
    'codigo_transaccion', v_pago.codigo_transaccion,
    'version_actual',     v_pago.version_actual,
    'fecha_pago',         v_pago.fecha_pago,
    'metodo_pago',        v_pago.metodo_pago,
    'comprobante',        v_pago.comprobante,
    'observacion',        v_pago.observacion,
    'monto_total',        v_pago.monto_total
  );

  PERFORM set_config('app.audit_motivo', trim(p_motivo), true);

  UPDATE public.pagos
  SET
    fecha_pago     = v_nueva_fecha,
    metodo_pago    = v_nuevo_metodo,
    comprobante    = v_nuevo_comp,
    observacion    = v_nueva_obs,
    version_actual = v_nueva_version,
    updated_at     = now()
  WHERE id = p_pago_id
  RETURNING updated_at INTO v_updated_at;

  v_despues := jsonb_build_object(
    'codigo_transaccion', v_pago.codigo_transaccion,
    'version_actual',     v_nueva_version,
    'fecha_pago',         v_nueva_fecha,
    'metodo_pago',        v_nuevo_metodo,
    'comprobante',        v_nuevo_comp,
    'observacion',        v_nueva_obs,
    'monto_total',        v_pago.monto_total
  );

  INSERT INTO public.pagos_historial_versiones (
    pago_id,
    version_numero,
    tipo_evento,
    motivo,
    snapshot_antes,
    snapshot_despues,
    idempotency_key,
    idempotency_hash,
    idempotency_actor,
    created_by
  ) VALUES (
    p_pago_id,
    v_nueva_version,
    'CORRECCION_DATOS',
    trim(p_motivo),
    v_antes,
    v_despues,
    p_idempotency_key,
    v_idemp_hash,
    v_actor,
    v_actor
  );

  RETURN jsonb_build_object(
    'ok',                 true,
    'idempotente',        false,
    'pago_id',            p_pago_id,
    'codigo_transaccion', v_pago.codigo_transaccion,
    'version_actual',     v_nueva_version,
    'updated_at',         v_updated_at
  );
END;
$function$;

GRANT EXECUTE ON FUNCTION public.rpc_corregir_recibo_emitido(
  bigint, timestamptz, text, text, boolean, text, text, timestamptz, uuid, date
) TO authenticated;

-- -----------------------------------------------------------------------------
-- 6. RPC: public.rpc_redistribuir_pago_conceptos
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rpc_redistribuir_pago_conceptos(
  p_pago_id              bigint,
  p_nueva_distribucion   jsonb,
  p_motivo               text,
  p_expected_updated_at  timestamptz,
  p_idempotency_key      uuid,
  p_periodo_cerrado_hasta date DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_actor             uuid;
  v_rol               text;
  v_hist_exist        record;
  v_pre_socio_id      bigint;
  v_pre_inquilino_id  bigint;
  v_pago              record;
  v_n                 integer;
  v_idx               integer;
  v_linea             jsonb;
  v_monto_id          bigint;
  v_monto_aplicado    numeric;
  v_nuevos_ids        bigint[] := '{}'::bigint[];
  v_viejos_ids        bigint[] := '{}'::bigint[];
  v_todos_ids         bigint[] := '{}'::bigint[];
  v_suma_actual       numeric(12,2) := 0;
  v_suma_nueva        numeric(12,2) := 0;
  v_cant_bloqueadas   integer := 0;
  v_monto             record;
  v_monto_inq_id      bigint;
  v_pagado_otros      numeric(12,2);
  v_disponible_deuda  numeric(12,2);
  v_ya_pagado_total   numeric(12,2);
  v_nuevo_estado      text;
  v_antes_detalle     jsonb;
  v_despues_detalle   jsonb;
  v_nueva_version     integer;
  v_updated_at        timestamptz;
  v_dist_norm         jsonb := '[]'::jsonb;
  v_idemp_hash        text;
  v_tipo_pagador      text;
  v_persona_id        bigint;
BEGIN
  v_actor := auth.uid();
  v_rol := public.get_my_rol();

  IF v_actor IS NULL OR v_rol IS DISTINCT FROM 'Administrador'
     OR NOT EXISTS (SELECT 1 FROM public.perfiles pr WHERE pr.id = v_actor AND pr.activo IS TRUE) THEN
    RAISE EXCEPTION 'Acceso denegado: solo Administrador autenticado puede redistribuir conceptos de pagos.';
  END IF;

  IF p_idempotency_key IS NULL THEN
    RAISE EXCEPTION 'La clave de idempotencia es obligatoria.';
  END IF;

  IF p_nueva_distribucion IS NOT NULL AND jsonb_typeof(p_nueva_distribucion) = 'array' THEN
    SELECT coalesce(
      jsonb_agg(
        jsonb_build_object(
          'monto_id', nullif(elem ->> 'monto_id', '')::bigint,
          'monto_aplicado', round(coalesce(nullif(elem ->> 'monto_aplicado', '')::numeric, 0), 2)
        )
        ORDER BY nullif(elem ->> 'monto_id', '')::bigint ASC NULLS LAST
      ),
      '[]'::jsonb
    )
    INTO v_dist_norm
    FROM jsonb_array_elements(p_nueva_distribucion) elem;
  END IF;

  v_idemp_hash := md5(
    jsonb_build_object(
      'op', 'REDISTRIBUCION',
      'pago_id', p_pago_id,
      'motivo', trim(coalesce(p_motivo, '')),
      'distribucion', v_dist_norm
    )::text
  );

  PERFORM pg_advisory_xact_lock(hashtext('recibo_idemp:' || p_idempotency_key::text));

  SELECT * INTO v_hist_exist
  FROM public.pagos_historial_versiones h
  WHERE h.idempotency_key = p_idempotency_key;

  IF FOUND THEN
    IF v_hist_exist.tipo_evento IS DISTINCT FROM 'REDISTRIBUCION'
       OR v_hist_exist.idempotency_hash IS DISTINCT FROM v_idemp_hash
       OR v_hist_exist.idempotency_actor IS DISTINCT FROM v_actor THEN
      RAISE EXCEPTION 'Conflicto de idempotencia: la clave % ya fue utilizada con otra operación, contenido o actor.', p_idempotency_key;
    END IF;

    RETURN jsonb_build_object(
      'ok',             true,
      'idempotente',    true,
      'pago_id',        v_hist_exist.pago_id,
      'version_actual', v_hist_exist.version_numero
    );
  END IF;

  IF p_expected_updated_at IS NULL THEN
    RAISE EXCEPTION 'La marca updated_at es obligatoria para control de concurrencia.';
  END IF;

  IF p_motivo IS NULL OR length(trim(p_motivo)) < 5 THEN
    RAISE EXCEPTION 'El motivo de redistribución es obligatorio (mínimo 5 caracteres).';
  END IF;

  IF p_nueva_distribucion IS NULL OR jsonb_typeof(p_nueva_distribucion) <> 'array' THEN
    RAISE EXCEPTION 'La nueva distribución debe ser un arreglo JSON.';
  END IF;

  v_n := jsonb_array_length(p_nueva_distribucion);
  IF v_n <= 0 THEN
    RAISE EXCEPTION 'Debe indicar al menos una deuda de destino.';
  END IF;

  -- Identificar pagador antes de bloquear en orden canónico
  SELECT p.socio_id, p.inquilino_id
  INTO v_pre_socio_id, v_pre_inquilino_id
  FROM public.pagos p
  WHERE p.id = p_pago_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Recibo % no encontrado.', p_pago_id;
  END IF;

  -- 1. Lock pagador
  IF v_pre_socio_id IS NOT NULL THEN
    PERFORM 1 FROM public.socios s WHERE s.id = v_pre_socio_id AND s.deleted_at IS NULL FOR UPDATE;
  ELSE
    PERFORM 1 FROM public.inquilinos i WHERE i.id = v_pre_inquilino_id AND i.deleted_at IS NULL FOR UPDATE;
  END IF;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'El pagador del recibo % no existe o está anulado.', p_pago_id;
  END IF;

  -- 2. Lock pago y revalidar
  SELECT * INTO v_pago
  FROM public.pagos
  WHERE id = p_pago_id
  FOR UPDATE;

  IF v_pago.deleted_at IS NOT NULL THEN
    RAISE EXCEPTION 'El recibo % está anulado y no admite redistribución.', v_pago.codigo_transaccion;
  END IF;

  IF v_pago.socio_id IS DISTINCT FROM v_pre_socio_id OR v_pago.inquilino_id IS DISTINCT FROM v_pre_inquilino_id THEN
    RAISE EXCEPTION 'Inconsistencia concurrente en el responsable del recibo %.', v_pago.codigo_transaccion;
  END IF;

  IF v_pago.updated_at <> p_expected_updated_at THEN
    RAISE EXCEPTION 'El recibo % fue modificado por otra operación. Actualice la vista antes de redistribuir.', v_pago.codigo_transaccion;
  END IF;

  -- Guardia autoritativa de cierre contable en servidor (fail-closed)
  PERFORM public.fn_validar_cierre_periodo_servidor(
    (v_pago.fecha_pago AT TIME ZONE 'America/Lima')::date,
    NULL,
    'redistribución de conceptos'
  );

  -- Guardia opcional adicional de cierre / arqueo ajustado
  IF p_periodo_cerrado_hasta IS NOT NULL
     AND (v_pago.fecha_pago AT TIME ZONE 'America/Lima')::date <= p_periodo_cerrado_hasta THEN
    RAISE EXCEPTION 'El recibo % pertenece a un período cerrado (<= %): redistribución ordinaria bloqueada.', v_pago.codigo_transaccion, p_periodo_cerrado_hasta;
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.caja_ajustes cj
    WHERE cj.fecha = (v_pago.fecha_pago AT TIME ZONE 'America/Lima')::date
  ) THEN
    RAISE EXCEPTION 'La fecha del recibo (%) tiene ajustes de arqueo registrados: redistribución ordinaria bloqueada; derivar a revisión.',
      to_char((v_pago.fecha_pago AT TIME ZONE 'America/Lima')::date, 'YYYY-MM-DD');
  END IF;

  -- Capturar distribución actual y validar conservación exacta
  SELECT coalesce(array_agg(DISTINCT dp.monto_id ORDER BY dp.monto_id ASC), '{}'::bigint[]),
         round(coalesce(sum(dp.monto_aplicado), 0), 2),
         coalesce(jsonb_agg(jsonb_build_object(
           'monto_id',       dp.monto_id,
           'concepto',       c.nombre,
           'periodo',        mc.periodo_anio || '/' || lpad(mc.periodo_mes::text, 2, '0'),
           'monto_aplicado', dp.monto_aplicado
         ) ORDER BY dp.id ASC), '[]'::jsonb)
  INTO v_viejos_ids, v_suma_actual, v_antes_detalle
  FROM public.detalle_pagos dp
  JOIN public.montos_por_cobrar mc ON mc.id = dp.monto_id
  JOIN public.conceptos c ON c.id = mc.concepto_id
  WHERE dp.pago_id = p_pago_id
    AND dp.deleted_at IS NULL
    AND dp.sustituido_por_version IS NULL;

  IF v_suma_actual <= 0 THEN
    RAISE EXCEPTION 'El recibo % no tiene aplicaciones activas para redistribuir; derivar a regularización.', v_pago.codigo_transaccion;
  END IF;

  FOR v_idx IN 0 .. v_n - 1 LOOP
    v_linea := p_nueva_distribucion -> v_idx;
    v_monto_id := nullif(v_linea ->> 'monto_id', '')::bigint;
    v_monto_aplicado := nullif(v_linea ->> 'monto_aplicado', '')::numeric;

    IF v_monto_id IS NULL OR v_monto_aplicado IS NULL OR v_monto_aplicado <= 0 OR round(v_monto_aplicado, 2) <> v_monto_aplicado THEN
      RAISE EXCEPTION 'Línea de redistribución inválida en posición % (importe positivo en céntimos exactos requerido).', v_idx;
    END IF;

    IF v_monto_id = ANY(v_nuevos_ids) THEN
      RAISE EXCEPTION 'La deuda % está repetida en la nueva distribución.', v_monto_id;
    END IF;
    v_nuevos_ids := array_append(v_nuevos_ids, v_monto_id);
    v_suma_nueva := round(v_suma_nueva + v_monto_aplicado, 2);
  END LOOP;

  IF v_suma_nueva <> v_suma_actual THEN
    RAISE EXCEPTION 'La suma redistribuida (S/ %) debe coincidir exactamente con el total aplicado vigente del recibo (S/ %). No se permite alterar el importe cobrado.',
      to_char(v_suma_nueva, 'FM999999990.00'),
      to_char(v_suma_actual, 'FM999999990.00');
  END IF;

  -- 3. Lock deudas viejas y nuevas en orden ASC único
  SELECT coalesce(array_agg(DISTINCT id_u ORDER BY id_u ASC), '{}'::bigint[])
  INTO v_todos_ids
  FROM unnest(coalesce(v_viejos_ids, '{}'::bigint[]) || v_nuevos_ids) AS id_u;

  PERFORM 1
  FROM public.montos_por_cobrar m
  WHERE m.id = ANY(v_todos_ids)
  ORDER BY m.id ASC
  FOR UPDATE;

  GET DIAGNOSTICS v_cant_bloqueadas = ROW_COUNT;
  IF v_cant_bloqueadas <> array_length(v_todos_ids, 1) THEN
    RAISE EXCEPTION 'Una o más deudas origen o destino no existen.';
  END IF;

  -- Validar cada deuda de destino bajo candado
  FOR v_idx IN 0 .. v_n - 1 LOOP
    v_linea := p_nueva_distribucion -> v_idx;
    v_monto_id := (v_linea ->> 'monto_id')::bigint;
    v_monto_aplicado := (v_linea ->> 'monto_aplicado')::numeric;

    SELECT m.* INTO v_monto
    FROM public.montos_por_cobrar m
    WHERE m.id = v_monto_id AND m.deleted_at IS NULL;

    IF NOT FOUND OR v_monto.estado = 'Cancelado' THEN
      RAISE EXCEPTION 'La deuda destino % no existe, está anulada o cancelada.', v_monto_id;
    END IF;

    v_tipo_pagador := CASE WHEN v_pago.socio_id IS NOT NULL THEN 'socio' ELSE 'inquilino' END;
    v_persona_id := coalesce(v_pago.socio_id, v_pago.inquilino_id);

    IF public.fn_validar_pertenencia_deuda(v_monto_id, v_tipo_pagador, v_persona_id) IS NOT TRUE THEN
      RAISE EXCEPTION 'La deuda destino % no pertenece al % responsable del recibo ni cuenta con ocupación inequívoca.',
        v_monto_id, v_tipo_pagador;
    END IF;

    -- Descontar aplicaciones vigentes de OTROS pagos distintos a este recibo
    SELECT coalesce(sum(dp.monto_aplicado), 0)
    INTO v_pagado_otros
    FROM public.detalle_pagos dp
    WHERE dp.monto_id = v_monto_id
      AND dp.deleted_at IS NULL
      AND dp.pago_id <> p_pago_id;

    v_disponible_deuda := round(v_monto.monto - v_pagado_otros, 2);
    IF v_monto_aplicado > v_disponible_deuda THEN
      RAISE EXCEPTION 'La deuda destino % solo admite S/ % pendiente (solicitado S/ %).',
        v_monto_id,
        to_char(greatest(0, v_disponible_deuda), 'FM999999990.00'),
        to_char(v_monto_aplicado, 'FM999999990.00');
    END IF;
  END LOOP;

  -- Auditoría transaccional
  PERFORM set_config('app.audit_motivo', trim(p_motivo), true);

  v_nueva_version := v_pago.version_actual + 1;

  -- 4. Soft-delete de detalles anteriores del pago marcando su sustitución estructurada
  UPDATE public.detalle_pagos
  SET
    deleted_at             = now(),
    anulado_por            = v_actor,
    motivo_anulacion       = 'Redistribución de conceptos: ' || trim(p_motivo),
    sustituido_por_version = v_nueva_version
  WHERE pago_id = p_pago_id
    AND deleted_at IS NULL
    AND sustituido_por_version IS NULL;

  -- 5. Insertar nuevas aplicaciones de la nueva versión
  FOR v_idx IN 0 .. v_n - 1 LOOP
    v_linea := p_nueva_distribucion -> v_idx;
    v_monto_id := (v_linea ->> 'monto_id')::bigint;
    v_monto_aplicado := (v_linea ->> 'monto_aplicado')::numeric;

    INSERT INTO public.detalle_pagos (
      pago_id,
      monto_id,
      monto_aplicado,
      fecha_aplicacion,
      created_by,
      version_pago,
      sustituido_por_version
    ) VALUES (
      p_pago_id,
      v_monto_id,
      v_monto_aplicado,
      v_pago.fecha_pago,
      v_actor,
      v_nueva_version,
      NULL
    );
  END LOOP;

  -- 6. Recalcular estado de TODAS las deudas afectadas (antiguas ∪ nuevas)
  FOREACH v_monto_id IN ARRAY v_todos_ids LOOP
    SELECT coalesce(sum(dp.monto_aplicado), 0)
    INTO v_ya_pagado_total
    FROM public.detalle_pagos dp
    WHERE dp.monto_id = v_monto_id AND dp.deleted_at IS NULL;

    SELECT CASE WHEN v_ya_pagado_total >= m.monto - 0.005 THEN 'Pagado' ELSE 'Pendiente' END
    INTO v_nuevo_estado
    FROM public.montos_por_cobrar m
    WHERE m.id = v_monto_id;

    UPDATE public.montos_por_cobrar
    SET estado = v_nuevo_estado
    WHERE id = v_monto_id
      AND estado <> 'Cancelado'
      AND deleted_at IS NULL;
  END LOOP;

  -- 7. Incrementar versión en pagos y registrar snapshot antes/después
  UPDATE public.pagos
  SET
    version_actual = v_nueva_version,
    updated_at     = now()
  WHERE id = p_pago_id
  RETURNING updated_at INTO v_updated_at;

  SELECT coalesce(jsonb_agg(jsonb_build_object(
    'monto_id',       dp.monto_id,
    'concepto',       c.nombre,
    'periodo',        mc.periodo_anio || '/' || lpad(mc.periodo_mes::text, 2, '0'),
    'monto_aplicado', dp.monto_aplicado
  ) ORDER BY dp.id ASC), '[]'::jsonb)
  INTO v_despues_detalle
  FROM public.detalle_pagos dp
  JOIN public.montos_por_cobrar mc ON mc.id = dp.monto_id
  JOIN public.conceptos c ON c.id = mc.concepto_id
  WHERE dp.pago_id = p_pago_id
    AND dp.deleted_at IS NULL
    AND dp.sustituido_por_version IS NULL;

  INSERT INTO public.pagos_historial_versiones (
    pago_id,
    version_numero,
    tipo_evento,
    motivo,
    snapshot_antes,
    snapshot_despues,
    idempotency_key,
    idempotency_hash,
    idempotency_actor,
    created_by
  ) VALUES (
    p_pago_id,
    v_nueva_version,
    'REDISTRIBUCION',
    trim(p_motivo),
    jsonb_build_object('codigo_transaccion', v_pago.codigo_transaccion, 'detalle', v_antes_detalle),
    jsonb_build_object('codigo_transaccion', v_pago.codigo_transaccion, 'detalle', v_despues_detalle),
    p_idempotency_key,
    v_idemp_hash,
    v_actor,
    v_actor
  );

  RETURN jsonb_build_object(
    'ok',                 true,
    'idempotente',        false,
    'pago_id',            p_pago_id,
    'codigo_transaccion', v_pago.codigo_transaccion,
    'version_actual',     v_nueva_version,
    'updated_at',         v_updated_at,
    'total_aplicado',     v_suma_nueva
  );
END;
$function$;

GRANT EXECUTE ON FUNCTION public.rpc_redistribuir_pago_conceptos(
  bigint, jsonb, text, timestamptz, uuid, date
) TO authenticated;

-- -----------------------------------------------------------------------------
-- 7. Unificación de rpc_cc_editar_pago sobre rpc_corregir_recibo_emitido
-- -----------------------------------------------------------------------------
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
SET search_path TO 'public'
AS $function$
DECLARE
  v_pago record;
  v_res  jsonb;
BEGIN
  IF auth.uid() IS NULL OR public.get_my_rol() IS DISTINCT FROM 'Administrador'
     OR NOT EXISTS (SELECT 1 FROM public.perfiles pr WHERE pr.id = auth.uid() AND pr.activo IS TRUE) THEN
    RAISE EXCEPTION 'Acceso denegado: solo Administrador puede editar pagos; la ruta ordinaria debe pasar por Gestión de Recibos.';
  END IF;

  IF p_motivo IS NULL OR length(trim(p_motivo)) < 5 THEN
    RAISE EXCEPTION 'El motivo de modificación es obligatorio (mínimo 5 caracteres).';
  END IF;

  SELECT id, updated_at, metodo_pago, comprobante, observacion
  INTO v_pago
  FROM public.pagos
  WHERE id = p_pago_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Pago % no encontrado.', p_pago_id;
  END IF;

  v_res := public.rpc_corregir_recibo_emitido(
    p_pago_id               => p_pago_id,
    p_fecha_pago            => p_fecha_pago,
    p_metodo_pago           => v_pago.metodo_pago,
    p_comprobante           => p_comprobante,
    p_limpiar_comprobante   => (p_comprobante IS NOT NULL AND trim(p_comprobante) = ''),
    p_observacion           => v_pago.observacion,
    p_motivo                => trim(p_motivo),
    p_expected_updated_at   => v_pago.updated_at,
    p_idempotency_key       => gen_random_uuid(),
    p_periodo_cerrado_hasta => NULL
  );

  RETURN jsonb_build_object(
    'ok',             true,
    'pago_id',        p_pago_id,
    'version_actual', v_res ->> 'version_actual',
    'mensaje',        'Pago actualizado vía flujo unificado de corrección.'
  );
END;
$function$;

GRANT EXECUTE ON FUNCTION public.rpc_cc_editar_pago(bigint, text, timestamptz, text) TO authenticated;

COMMIT;
