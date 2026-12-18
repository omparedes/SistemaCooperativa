-- =============================================================================
-- ROLLBACK NO DESTRUCTIVO DE 00106_fin002a2_buscador_y_control_talonarios.sql
-- Preserva todos los recibos, talonarios y pagos existentes.
-- =============================================================================

DROP FUNCTION IF EXISTS public.fn_rh_validar_folio_en_talonario(bigint, text, bigint);
DROP FUNCTION IF EXISTS public.fn_rh_extraer_folio_numerico(text);
-- Nota R3: No se eliminan índices sobre public.pagos en rollback para preservar índices preexistentes o creados con CONCURRENTLY.

-- Restaurar rpc_buscar_recibos de 00104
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

GRANT EXECUTE ON FUNCTION public.rpc_buscar_recibos(text,text,text,date,date,text,text,bigint,text,integer) TO authenticated;

-- Restaurar rpc_rh_guardar_talonario de 00105
CREATE OR REPLACE FUNCTION public.rpc_rh_guardar_talonario(
  p_codigo_talonario        text,
  p_serie                   text,
  p_ambito_numeracion       text    DEFAULT '2026',
  p_tipo_pagador_objetivo   text    DEFAULT 'mixto',
  p_fecha_inicio_habilitada date    DEFAULT DATE '2026-01-01',
  p_fecha_corte_real        date    DEFAULT NULL,
  p_rango_desde             integer DEFAULT NULL,
  p_rango_hasta             integer DEFAULT NULL,
  p_operador_asignado_id    uuid    DEFAULT NULL,
  p_activo                  boolean DEFAULT true,
  p_observacion             text    DEFAULT NULL,
  p_id                      bigint  DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_actor uuid := auth.uid();
  v_rol   text := public.get_my_rol();
  v_id    bigint;
  v_prev  record;
BEGIN
  IF v_actor IS NULL OR v_rol IS DISTINCT FROM 'Administrador'
     OR NOT EXISTS (SELECT 1 FROM public.perfiles pr WHERE pr.id = v_actor AND pr.activo IS TRUE) THEN
    RAISE EXCEPTION 'Acceso denegado: solo Administrador puede configurar talonarios históricos.';
  END IF;

  IF p_codigo_talonario IS NULL OR length(trim(p_codigo_talonario)) < 2 THEN
    RAISE EXCEPTION 'El código de talonario es obligatorio.';
  END IF;
  IF p_serie IS NULL OR length(trim(p_serie)) < 1 THEN
    RAISE EXCEPTION 'La serie física es obligatoria.';
  END IF;
  IF coalesce(p_tipo_pagador_objetivo, 'mixto') NOT IN ('socio', 'inquilino', 'tercero', 'mixto') THEN
    RAISE EXCEPTION 'Tipo de pagador objetivo inválido.';
  END IF;
  IF p_rango_desde IS NOT NULL AND p_rango_hasta IS NOT NULL AND p_rango_hasta < p_rango_desde THEN
    RAISE EXCEPTION 'El rango final no puede ser menor que el inicial.';
  END IF;

  PERFORM set_config('app.audit_motivo', coalesce(nullif(trim(p_observacion), ''), 'Configuración talonario histórico FIN-002A'), true);

  IF p_id IS NULL THEN
    INSERT INTO public.recibos_historicos_talonarios (
      codigo_talonario, serie, ambito_numeracion, tipo_pagador_objetivo,
      fecha_inicio_habilitada, fecha_corte_real, rango_desde, rango_hasta,
      operador_asignado_id, activo, observacion, created_by
    ) VALUES (
      upper(trim(p_codigo_talonario)), upper(trim(p_serie)), upper(trim(coalesce(nullif(trim(p_ambito_numeracion), ''), '2026'))),
      coalesce(p_tipo_pagador_objetivo, 'mixto'), coalesce(p_fecha_inicio_habilitada, DATE '2026-01-01'),
      p_fecha_corte_real, p_rango_desde, p_rango_hasta, p_operador_asignado_id, coalesce(p_activo, true),
      nullif(trim(p_observacion), ''), v_actor
    )
    RETURNING id INTO v_id;
  ELSE
    SELECT * INTO v_prev
    FROM public.recibos_historicos_talonarios t
    WHERE t.id = p_id
    FOR UPDATE;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Talonario #% no encontrado.', p_id;
    END IF;

    IF EXISTS (SELECT 1 FROM public.recibos_historicos rh WHERE rh.talonario_id = p_id) THEN
      IF upper(trim(p_serie)) IS DISTINCT FROM v_prev.serie
         OR upper(trim(coalesce(nullif(trim(p_ambito_numeracion), ''), '2026'))) IS DISTINCT FROM v_prev.ambito_numeracion THEN
        RAISE EXCEPTION 'No se puede cambiar serie ni ámbito de un talonario que ya tiene recibos capturados.';
      END IF;
    END IF;

    UPDATE public.recibos_historicos_talonarios
    SET codigo_talonario        = upper(trim(p_codigo_talonario)),
        serie                   = upper(trim(p_serie)),
        ambito_numeracion       = upper(trim(coalesce(nullif(trim(p_ambito_numeracion), ''), '2026'))),
        tipo_pagador_objetivo   = coalesce(p_tipo_pagador_objetivo, 'mixto'),
        fecha_inicio_habilitada = coalesce(p_fecha_inicio_habilitada, DATE '2026-01-01'),
        fecha_corte_real        = p_fecha_corte_real,
        rango_desde             = p_rango_desde,
        rango_hasta             = p_rango_hasta,
        operador_asignado_id    = p_operador_asignado_id,
        activo                  = coalesce(p_activo, true),
        observacion             = nullif(trim(p_observacion), ''),
        updated_at              = now()
    WHERE id = p_id
    RETURNING id INTO v_id;
  END IF;

  RETURN jsonb_build_object('ok', true, 'talonario_id', v_id);
END;
$$;

REVOKE ALL ON FUNCTION public.rpc_rh_guardar_talonario(text,text,text,text,date,date,integer,integer,uuid,boolean,text,bigint) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_rh_guardar_talonario(text,text,text,text,date,date,integer,integer,uuid,boolean,text,bigint) TO authenticated;

-- Restaurar rpc_rh_listar_talonarios de 00105
CREATE OR REPLACE FUNCTION public.rpc_rh_listar_talonarios()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_actor uuid := auth.uid();
  v_res   jsonb;
BEGIN
  IF v_actor IS NULL
     OR NOT EXISTS (
       SELECT 1 FROM public.perfiles pr
       WHERE pr.id = v_actor AND pr.activo IS TRUE
         AND pr.rol::text IN ('Administrador', 'Caja', 'Asistente')
     ) THEN
    RAISE EXCEPTION 'Acceso denegado.';
  END IF;

  SELECT coalesce(jsonb_agg(row_to_json(t) ORDER BY t.activo DESC, t.codigo_talonario), '[]'::jsonb)
  INTO v_res
  FROM (
    SELECT
      tl.id,
      tl.codigo_talonario,
      tl.serie,
      tl.ambito_numeracion,
      tl.tipo_pagador_objetivo,
      tl.fecha_inicio_habilitada,
      tl.fecha_corte_real,
      tl.rango_desde,
      tl.rango_hasta,
      tl.operador_asignado_id,
      op.nombres AS operador_asignado_nombre,
      tl.activo,
      tl.observacion,
      (
        SELECT count(*) FROM public.recibos_historicos rh
        WHERE rh.talonario_id = tl.id
      ) AS total_registrados,
      (
        SELECT rh.numero_fisico
        FROM public.recibos_historicos rh
        WHERE rh.talonario_id = tl.id
        ORDER BY rh.id DESC
        LIMIT 1
      ) AS ultimo_numero_fisico
    FROM public.recibos_historicos_talonarios tl
    LEFT JOIN public.perfiles op ON op.id = tl.operador_asignado_id
  ) t;

  RETURN v_res;
END;
$$;

REVOKE ALL ON FUNCTION public.rpc_rh_listar_talonarios() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_rh_listar_talonarios() TO authenticated;

-- Restaurar rpc_rh_registrar_recibo de 00105
CREATE OR REPLACE FUNCTION public.rpc_rh_registrar_recibo(
  p_talonario_id            bigint,
  p_numero_fisico           text,
  p_fecha_recibo            date,
  p_tipo_pagador            text,
  p_socio_id                bigint  DEFAULT NULL,
  p_inquilino_id            bigint  DEFAULT NULL,
  p_tercero_nombre          text    DEFAULT NULL,
  p_tercero_documento       text    DEFAULT NULL,
  p_puesto_id               bigint  DEFAULT NULL,
  p_lineas                  jsonb   DEFAULT '[]'::jsonb,
  p_fuente_documento        text    DEFAULT 'Talonario físico',
  p_archivo_caja_fecha      date    DEFAULT NULL,
  p_observacion             text    DEFAULT NULL,
  p_estado_inicial          text    DEFAULT 'REGISTRADO_PENDIENTE',
  p_excepcion_fecha         boolean DEFAULT false,
  p_excepcion_motivo        text    DEFAULT NULL,
  p_motivo_anulacion        text    DEFAULT NULL,
  p_idempotency_key         uuid    DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_actor             uuid := auth.uid();
  v_rol               text := public.get_my_rol();
  v_talonario         record;
  v_num_norm          text;
  v_idemp_key         uuid := coalesce(p_idempotency_key, gen_random_uuid());
  v_idemp_hash        text;
  v_existente         record;
  v_linea             jsonb;
  v_idx               integer := 0;
  v_monto_linea       numeric(12,2);
  v_metodo            text;
  v_ref               text;
  v_concepto_id       bigint;
  v_concepto_desc     text;
  v_per_anio          smallint;
  v_per_mes           smallint;
  v_sub_ef            numeric(12,2) := 0;
  v_sub_tr            numeric(12,2) := 0;
  v_total             numeric(12,2) := 0;
  v_tr_sin_ref        boolean := false;
  v_persona_id        bigint;
  v_atribucion        text;
  v_estado_final      text;
  v_recibo_id         bigint;
  v_snap              jsonb;
BEGIN
  IF v_actor IS NULL OR v_rol IS NULL OR v_rol NOT IN ('Administrador', 'Caja')
     OR NOT EXISTS (SELECT 1 FROM public.perfiles pr WHERE pr.id = v_actor AND pr.activo IS TRUE) THEN
    RAISE EXCEPTION 'Acceso denegado: solo Administrador o Caja activos pueden registrar recibos históricos.';
  END IF;

  IF p_talonario_id IS NULL THEN
    RAISE EXCEPTION 'Debe seleccionar un talonario físico.';
  END IF;

  IF p_numero_fisico IS NULL OR length(trim(p_numero_fisico)) = 0 THEN
    RAISE EXCEPTION 'El número físico del recibo es obligatorio.';
  END IF;
  v_num_norm := public.fn_rh_normalizar_numero(p_numero_fisico);

  v_talonario := public.fn_rh_validar_fecha_talonario(p_talonario_id, p_fecha_recibo, v_rol, p_excepcion_fecha, p_excepcion_motivo);
  IF NOT v_talonario.activo THEN
    RAISE EXCEPTION 'El talonario % está inactivo.', v_talonario.codigo_talonario;
  END IF;

  IF p_tipo_pagador NOT IN ('socio', 'inquilino', 'tercero') THEN
    RAISE EXCEPTION 'Tipo de pagador inválido: %.', p_tipo_pagador;
  END IF;
  IF v_talonario.tipo_pagador_objetivo <> 'mixto' AND v_talonario.tipo_pagador_objetivo <> p_tipo_pagador THEN
    RAISE EXCEPTION 'El talonario % corresponde solo a pagadores de tipo % (recibido %).',
      v_talonario.codigo_talonario, v_talonario.tipo_pagador_objetivo, p_tipo_pagador;
  END IF;

  IF p_tipo_pagador = 'socio' AND (p_socio_id IS NULL OR p_inquilino_id IS NOT NULL) THEN
    RAISE EXCEPTION 'Debe indicar socio_id válido.';
  END IF;
  IF p_tipo_pagador = 'inquilino' AND (p_inquilino_id IS NULL OR p_socio_id IS NOT NULL) THEN
    RAISE EXCEPTION 'Debe indicar inquilino_id válido.';
  END IF;
  IF p_tipo_pagador = 'tercero' AND length(trim(coalesce(p_tercero_nombre, ''))) < 2 THEN
    RAISE EXCEPTION 'Debe indicar el nombre del tercero pagador.';
  END IF;

  v_estado_final := coalesce(nullif(trim(p_estado_inicial), ''), 'REGISTRADO_PENDIENTE');
  IF v_estado_final NOT IN ('BORRADOR', 'REGISTRADO_PENDIENTE', 'OBSERVADO', 'ANULADO') THEN
    RAISE EXCEPTION 'Estado inicial no permitido en captura: %. Use revisión administrativa para conciliar/reconocer.', v_estado_final;
  END IF;
  IF v_estado_final = 'ANULADO' AND length(trim(coalesce(p_motivo_anulacion, ''))) < 5 THEN
    RAISE EXCEPTION 'Para registrar un recibo físico anulado debe indicar el motivo (mínimo 5 caracteres).';
  END IF;

  IF p_lineas IS NULL OR jsonb_typeof(p_lineas) <> 'array' THEN
    RAISE EXCEPTION 'Formato inválido de líneas de detalle.';
  END IF;
  IF v_estado_final <> 'ANULADO' AND jsonb_array_length(p_lineas) = 0 THEN
    RAISE EXCEPTION 'Debe registrar al menos una línea de concepto.';
  END IF;

  v_idemp_hash := md5(jsonb_build_object(
    'talonario_id', p_talonario_id,
    'numero_fisico', trim(p_numero_fisico),
    'numero_norm', v_num_norm,
    'fecha_recibo', p_fecha_recibo,
    'tipo_pagador', p_tipo_pagador,
    'socio_id', p_socio_id,
    'inquilino_id', p_inquilino_id,
    'tercero_nombre', trim(coalesce(p_tercero_nombre, '')),
    'tercero_documento', trim(coalesce(p_tercero_documento, '')),
    'puesto_id', p_puesto_id,
    'lineas', p_lineas,
    'fuente_documento', coalesce(nullif(trim(p_fuente_documento), ''), 'Talonario físico'),
    'archivo_caja_fecha', p_archivo_caja_fecha,
    'observacion', trim(coalesce(p_observacion, '')),
    'estado_inicial', v_estado_final,
    'excepcion_fecha', coalesce(p_excepcion_fecha, false),
    'excepcion_motivo', trim(coalesce(p_excepcion_motivo, '')),
    'motivo_anulacion', trim(coalesce(p_motivo_anulacion, ''))
  )::text);

  PERFORM pg_advisory_xact_lock(hashtext('rh_key:' || v_idemp_key::text));
  PERFORM pg_advisory_xact_lock(hashtext('rh:' || p_talonario_id::text || ':' || v_num_norm));

  SELECT rh.* INTO v_existente
  FROM public.recibos_historicos rh
  WHERE rh.idempotency_key = v_idemp_key;

  IF FOUND THEN
    IF v_existente.idempotency_hash IS DISTINCT FROM v_idemp_hash OR v_existente.idempotency_actor IS DISTINCT FROM v_actor THEN
      RAISE EXCEPTION 'Conflicto de idempotencia: la clave % ya fue utilizada con distinto contenido o usuario.', v_idemp_key;
    END IF;
    RETURN jsonb_build_object(
      'ok', true,
      'idempotente', true,
      'recibo_id', v_existente.id,
      'serie_fisica', v_existente.serie_fisica,
      'numero_fisico', v_existente.numero_fisico,
      'total_general', v_existente.total_general,
      'subtotal_efectivo', v_existente.subtotal_efectivo,
      'subtotal_transferencia', v_existente.subtotal_transferencia,
      'estado', v_existente.estado,
      'atribucion_estado', v_existente.atribucion_estado
    );
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.recibos_historicos rh
    WHERE rh.talonario_id = p_talonario_id AND rh.numero_normalizado = v_num_norm
  ) THEN
    RAISE EXCEPTION 'Duplicado documental: el recibo "%" ya existe en el talonario %.', trim(p_numero_fisico), v_talonario.codigo_talonario;
  END IF;

  FOR v_linea IN SELECT * FROM jsonb_array_elements(p_lineas)
  LOOP
    v_idx := v_idx + 1;
    v_monto_linea := round(coalesce((v_linea ->> 'monto')::numeric, 0), 2);
    IF v_monto_linea <= 0 THEN
      RAISE EXCEPTION 'La línea % debe tener un importe mayor a 0.', v_idx;
    END IF;
    v_metodo := trim(coalesce(v_linea ->> 'metodo_pago', ''));
    IF v_metodo NOT IN ('Efectivo', 'Transferencia') THEN
      RAISE EXCEPTION 'La línea % tiene método de pago inválido (%). Use Efectivo o Transferencia.', v_idx, v_metodo;
    END IF;
    v_ref := nullif(trim(coalesce(v_linea ->> 'referencia_bancaria', '')), '');
    IF v_metodo = 'Transferencia' AND v_ref IS NULL THEN
      v_tr_sin_ref := true;
    END IF;
    IF v_metodo = 'Efectivo' THEN
      v_sub_ef := round(v_sub_ef + v_monto_linea, 2);
    ELSE
      v_sub_tr := round(v_sub_tr + v_monto_linea, 2);
    END IF;
    v_total := round(v_total + v_monto_linea, 2);
  END LOOP;

  v_persona_id := CASE
    WHEN p_tipo_pagador = 'socio' THEN p_socio_id
    WHEN p_tipo_pagador = 'inquilino' THEN p_inquilino_id
    ELSE NULL
  END;
  v_atribucion := public.fn_rh_atribucion_historica(p_puesto_id, p_fecha_recibo, p_tipo_pagador, v_persona_id);

  PERFORM set_config('app.audit_motivo', coalesce(nullif(trim(p_observacion), ''), 'Registro histórico FIN-002A'), true);

  INSERT INTO public.recibos_historicos (
    talonario_id, serie_fisica, numero_fisico, numero_normalizado, fecha_recibo,
    excepcion_fecha, excepcion_autorizada_por, excepcion_motivo,
    tipo_pagador, socio_id, inquilino_id, tercero_nombre, tercero_documento, puesto_id,
    atribucion_estado, estado, total_general, subtotal_efectivo, subtotal_transferencia,
    transferencia_sin_referencia, fuente_documento, archivo_caja_fecha, observacion,
    version_actual, idempotency_key, idempotency_hash, idempotency_actor,
    digitado_por, anulado_at, anulado_por, motivo_anulacion
  ) VALUES (
    p_talonario_id, v_talonario.serie, trim(p_numero_fisico), v_num_norm, p_fecha_recibo,
    coalesce(p_excepcion_fecha, false),
    CASE WHEN coalesce(p_excepcion_fecha, false) THEN v_actor ELSE NULL END,
    CASE WHEN coalesce(p_excepcion_fecha, false) THEN trim(p_excepcion_motivo) ELSE NULL END,
    p_tipo_pagador, p_socio_id, p_inquilino_id,
    CASE WHEN p_tipo_pagador = 'tercero' THEN trim(p_tercero_nombre) ELSE NULL END,
    nullif(trim(p_tercero_documento), ''), p_puesto_id,
    v_atribucion, v_estado_final, v_total, v_sub_ef, v_sub_tr,
    v_tr_sin_ref, coalesce(nullif(trim(p_fuente_documento), ''), 'Talonario físico'),
    p_archivo_caja_fecha, nullif(trim(p_observacion), ''),
    1, v_idemp_key, v_idemp_hash, v_actor,
    v_actor,
    CASE WHEN v_estado_final = 'ANULADO' THEN now() ELSE NULL END,
    CASE WHEN v_estado_final = 'ANULADO' THEN v_actor ELSE NULL END,
    CASE WHEN v_estado_final = 'ANULADO' THEN trim(p_motivo_anulacion) ELSE NULL END
  )
  RETURNING id INTO v_recibo_id;

  v_idx := 0;
  FOR v_linea IN SELECT * FROM jsonb_array_elements(p_lineas)
  LOOP
    v_idx := v_idx + 1;
    v_concepto_id := NULLIF(trim(coalesce(v_linea ->> 'concepto_id', '')), '')::bigint;
    v_concepto_desc := nullif(trim(coalesce(v_linea ->> 'concepto_descripcion', '')), '');
    IF v_concepto_desc IS NULL AND v_concepto_id IS NOT NULL THEN
      SELECT c.nombre INTO v_concepto_desc FROM public.conceptos c WHERE c.id = v_concepto_id;
    END IF;
    IF v_concepto_desc IS NULL THEN
      RAISE EXCEPTION 'La línea % requiere concepto_id o descripción válida.', v_idx;
    END IF;

    v_per_anio := NULLIF(trim(coalesce(v_linea ->> 'periodo_anio', '')), '')::smallint;
    v_per_mes  := NULLIF(trim(coalesce(v_linea ->> 'periodo_mes', '')), '')::smallint;

    INSERT INTO public.recibos_historicos_detalle (
      recibo_historico_id, linea_numero, concepto_id, concepto_descripcion,
      periodo_anio, periodo_mes, monto, metodo_pago, referencia_bancaria, observacion
    ) VALUES (
      v_recibo_id, v_idx, v_concepto_id, v_concepto_desc,
      v_per_anio, v_per_mes,
      round((v_linea ->> 'monto')::numeric, 2),
      trim(v_linea ->> 'metodo_pago'),
      nullif(trim(coalesce(v_linea ->> 'referencia_bancaria', '')), ''),
      nullif(trim(coalesce(v_linea ->> 'observacion', '')), '')
    );
  END LOOP;

  v_snap := jsonb_build_object(
    'talonario_id', p_talonario_id,
    'serie_fisica', v_talonario.serie,
    'numero_fisico', trim(p_numero_fisico),
    'fecha_recibo', p_fecha_recibo,
    'tipo_pagador', p_tipo_pagador,
    'atribucion_estado', v_atribucion,
    'estado', v_estado_final,
    'total_general', v_total,
    'subtotal_efectivo', v_sub_ef,
    'subtotal_transferencia', v_sub_tr,
    'transferencia_sin_referencia', v_tr_sin_ref,
    'lineas', p_lineas
  );

  INSERT INTO public.recibos_historicos_versiones (
    recibo_historico_id, version_numero, tipo_evento, estado_anterior, estado_nuevo,
    motivo, snapshot_antes, snapshot_despues, actor_id
  ) VALUES (
    v_recibo_id, 1,
    CASE WHEN v_estado_final = 'ANULADO' THEN 'ANULACION' ELSE 'CREACION' END,
    NULL, v_estado_final,
    coalesce(nullif(trim(p_motivo_anulacion), ''), nullif(trim(p_observacion), ''), 'Captura inicial'),
    NULL, v_snap, v_actor
  );

  RETURN jsonb_build_object(
    'ok', true,
    'idempotente', false,
    'recibo_id', v_recibo_id,
    'serie_fisica', v_talonario.serie,
    'numero_fisico', trim(p_numero_fisico),
    'total_general', v_total,
    'subtotal_efectivo', v_sub_ef,
    'subtotal_transferencia', v_sub_tr,
    'transferencia_sin_referencia', v_tr_sin_ref,
    'estado', v_estado_final,
    'atribucion_estado', v_atribucion
  );
END;
$$;

REVOKE ALL ON FUNCTION public.rpc_rh_registrar_recibo(bigint,text,date,text,bigint,bigint,text,text,bigint,jsonb,text,date,text,text,boolean,text,text,uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_rh_registrar_recibo(bigint,text,date,text,bigint,bigint,text,text,bigint,jsonb,text,date,text,text,boolean,text,text,uuid) TO authenticated;

-- Restaurar rpc_rh_editar_recibo de 00105
CREATE OR REPLACE FUNCTION public.rpc_rh_editar_recibo(
  p_recibo_id           bigint,
  p_fecha_recibo        date,
  p_tipo_pagador        text,
  p_socio_id            bigint      DEFAULT NULL,
  p_inquilino_id        bigint      DEFAULT NULL,
  p_tercero_nombre      text        DEFAULT NULL,
  p_tercero_documento   text        DEFAULT NULL,
  p_puesto_id           bigint      DEFAULT NULL,
  p_lineas              jsonb       DEFAULT '[]'::jsonb,
  p_fuente_documento    text        DEFAULT NULL,
  p_archivo_caja_fecha  date        DEFAULT NULL,
  p_observacion         text        DEFAULT NULL,
  p_motivo              text        DEFAULT NULL,
  p_expected_updated_at timestamptz DEFAULT NULL,
  p_excepcion_fecha     boolean     DEFAULT false,
  p_excepcion_motivo    text        DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_actor         uuid := auth.uid();
  v_rol           text := public.get_my_rol();
  v_rec           record;
  v_talonario     record;
  v_snap_antes    jsonb;
  v_snap_desp     jsonb;
  v_linea         jsonb;
  v_idx           integer := 0;
  v_monto_linea   numeric(12,2);
  v_metodo        text;
  v_ref           text;
  v_concepto_id   bigint;
  v_concepto_desc text;
  v_sub_ef        numeric(12,2) := 0;
  v_sub_tr        numeric(12,2) := 0;
  v_total         numeric(12,2) := 0;
  v_tr_sin_ref    boolean := false;
  v_atribucion    text;
  v_nueva_ver     integer;
  v_estado_nuevo  text;
  v_invalida_rev  boolean := false;
BEGIN
  IF v_actor IS NULL OR v_rol IS NULL OR v_rol NOT IN ('Administrador', 'Caja')
     OR NOT EXISTS (SELECT 1 FROM public.perfiles pr WHERE pr.id = v_actor AND pr.activo IS TRUE) THEN
    RAISE EXCEPTION 'Acceso denegado.';
  END IF;

  IF p_motivo IS NULL OR length(trim(p_motivo)) < 5 THEN
    RAISE EXCEPTION 'El motivo de edición es obligatorio (mínimo 5 caracteres).';
  END IF;

  SELECT * INTO v_rec
  FROM public.recibos_historicos rh
  WHERE rh.id = p_recibo_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Recibo histórico #% no encontrado.', p_recibo_id;
  END IF;

  IF p_expected_updated_at IS NOT NULL AND v_rec.updated_at IS DISTINCT FROM p_expected_updated_at THEN
    RAISE EXCEPTION 'Conflicto de concurrencia: el recibo #% fue modificado por otro usuario.', p_recibo_id;
  END IF;

  IF v_rec.estado = 'ANULADO' THEN
    RAISE EXCEPTION 'No se puede editar un recibo histórico anulado.';
  END IF;

  IF v_rol = 'Caja' THEN
    IF v_rec.digitado_por IS DISTINCT FROM v_actor OR v_rec.estado NOT IN ('BORRADOR', 'REGISTRADO_PENDIENTE', 'OBSERVADO') THEN
      RAISE EXCEPTION 'Acceso denegado: Caja solo puede editar borradores o pendientes propios.';
    END IF;
  END IF;

  v_talonario := public.fn_rh_validar_fecha_talonario(v_rec.talonario_id, p_fecha_recibo, v_rol, p_excepcion_fecha, p_excepcion_motivo);
  IF p_tipo_pagador NOT IN ('socio', 'inquilino', 'tercero') THEN
    RAISE EXCEPTION 'Tipo de pagador inválido: %.', p_tipo_pagador;
  END IF;
  IF v_talonario.tipo_pagador_objetivo <> 'mixto' AND v_talonario.tipo_pagador_objetivo <> p_tipo_pagador THEN
    RAISE EXCEPTION 'El talonario % corresponde solo a pagadores de tipo %.', v_talonario.codigo_talonario, v_talonario.tipo_pagador_objetivo;
  END IF;

  IF p_lineas IS NULL OR jsonb_typeof(p_lineas) <> 'array' OR jsonb_array_length(p_lineas) = 0 THEN
    RAISE EXCEPTION 'Debe indicar al menos una línea de detalle.';
  END IF;

  SELECT jsonb_build_object(
    'fecha_recibo', v_rec.fecha_recibo,
    'tipo_pagador', v_rec.tipo_pagador,
    'socio_id', v_rec.socio_id,
    'inquilino_id', v_rec.inquilino_id,
    'puesto_id', v_rec.puesto_id,
    'total_general', v_rec.total_general,
    'estado', v_rec.estado,
    'pago_erp_vinculado_id', v_rec.pago_erp_vinculado_id,
    'saldo_inicial_cubierto', v_rec.saldo_inicial_cubierto,
    'evidencia_conciliacion', v_rec.evidencia_conciliacion,
    'lineas', (
      SELECT coalesce(jsonb_agg(row_to_json(d) ORDER BY d.linea_numero), '[]'::jsonb)
      FROM public.recibos_historicos_detalle d
      WHERE d.recibo_historico_id = p_recibo_id
    )
  ) INTO v_snap_antes;

  FOR v_linea IN SELECT * FROM jsonb_array_elements(p_lineas)
  LOOP
    v_idx := v_idx + 1;
    v_monto_linea := round(coalesce((v_linea ->> 'monto')::numeric, 0), 2);
    IF v_monto_linea <= 0 THEN
      RAISE EXCEPTION 'La línea % debe tener importe > 0.', v_idx;
    END IF;
    v_metodo := trim(coalesce(v_linea ->> 'metodo_pago', ''));
    IF v_metodo NOT IN ('Efectivo', 'Transferencia') THEN
      RAISE EXCEPTION 'Método de pago inválido en línea %.', v_idx;
    END IF;
    v_ref := nullif(trim(coalesce(v_linea ->> 'referencia_bancaria', '')), '');
    IF v_metodo = 'Transferencia' AND v_ref IS NULL THEN
      v_tr_sin_ref := true;
    END IF;
    IF v_metodo = 'Efectivo' THEN
      v_sub_ef := round(v_sub_ef + v_monto_linea, 2);
    ELSE
      v_sub_tr := round(v_sub_tr + v_monto_linea, 2);
    END IF;
    v_total := round(v_total + v_monto_linea, 2);
  END LOOP;

  v_atribucion := public.fn_rh_atribucion_historica(
    p_puesto_id, p_fecha_recibo, p_tipo_pagador,
    CASE WHEN p_tipo_pagador = 'socio' THEN p_socio_id WHEN p_tipo_pagador = 'inquilino' THEN p_inquilino_id ELSE NULL END
  );
  v_nueva_ver := v_rec.version_actual + 1;

  v_invalida_rev := v_rec.estado IN ('CONCILIADO_EXISTENTE', 'RECONOCIDO_FALTANTE');
  v_estado_nuevo := CASE WHEN v_invalida_rev THEN 'REGISTRADO_PENDIENTE' ELSE v_rec.estado END;

  PERFORM set_config('app.audit_motivo', trim(p_motivo), true);

  UPDATE public.recibos_historicos
  SET fecha_recibo                 = p_fecha_recibo,
      excepcion_fecha              = coalesce(p_excepcion_fecha, v_rec.excepcion_fecha),
      excepcion_autorizada_por     = CASE WHEN coalesce(p_excepcion_fecha, false) THEN v_actor ELSE v_rec.excepcion_autorizada_por END,
      excepcion_motivo             = CASE WHEN coalesce(p_excepcion_fecha, false) THEN trim(p_excepcion_motivo) ELSE v_rec.excepcion_motivo END,
      tipo_pagador                 = p_tipo_pagador,
      socio_id                     = p_socio_id,
      inquilino_id                 = p_inquilino_id,
      tercero_nombre               = CASE WHEN p_tipo_pagador = 'tercero' THEN trim(p_tercero_nombre) ELSE NULL END,
      tercero_documento            = nullif(trim(p_tercero_documento), ''),
      puesto_id                    = p_puesto_id,
      atribucion_estado            = v_atribucion,
      estado                       = v_estado_nuevo,
      pago_erp_vinculado_id        = CASE WHEN v_invalida_rev THEN NULL ELSE v_rec.pago_erp_vinculado_id END,
      saldo_inicial_cubierto       = CASE WHEN v_invalida_rev THEN false ELSE v_rec.saldo_inicial_cubierto END,
      evidencia_conciliacion       = CASE WHEN v_invalida_rev THEN NULL ELSE v_rec.evidencia_conciliacion END,
      revisado_at                  = CASE WHEN v_invalida_rev THEN NULL ELSE v_rec.revisado_at END,
      revisado_por                 = CASE WHEN v_invalida_rev THEN NULL ELSE v_rec.revisado_por END,
      total_general                = v_total,
      subtotal_efectivo            = v_sub_ef,
      subtotal_transferencia       = v_sub_tr,
      transferencia_sin_referencia = v_tr_sin_ref,
      fuente_documento             = coalesce(nullif(trim(p_fuente_documento), ''), v_rec.fuente_documento),
      archivo_caja_fecha           = p_archivo_caja_fecha,
      observacion                  = nullif(trim(p_observacion), ''),
      version_actual               = v_nueva_ver,
      updated_at                   = now()
  WHERE id = p_recibo_id;

  DELETE FROM public.recibos_historicos_detalle WHERE recibo_historico_id = p_recibo_id;

  v_idx := 0;
  FOR v_linea IN SELECT * FROM jsonb_array_elements(p_lineas)
  LOOP
    v_idx := v_idx + 1;
    v_concepto_id := NULLIF(trim(coalesce(v_linea ->> 'concepto_id', '')), '')::bigint;
    v_concepto_desc := nullif(trim(coalesce(v_linea ->> 'concepto_descripcion', '')), '');
    IF v_concepto_desc IS NULL AND v_concepto_id IS NOT NULL THEN
      SELECT c.nombre INTO v_concepto_desc FROM public.conceptos c WHERE c.id = v_concepto_id;
    END IF;
    INSERT INTO public.recibos_historicos_detalle (
      recibo_historico_id, linea_numero, concepto_id, concepto_descripcion,
      periodo_anio, periodo_mes, monto, metodo_pago, referencia_bancaria, observacion
    ) VALUES (
      p_recibo_id, v_idx, v_concepto_id, v_concepto_desc,
      NULLIF(trim(coalesce(v_linea ->> 'periodo_anio', '')), '')::smallint,
      NULLIF(trim(coalesce(v_linea ->> 'periodo_mes', '')), '')::smallint,
      round((v_linea ->> 'monto')::numeric, 2),
      trim(v_linea ->> 'metodo_pago'),
      nullif(trim(coalesce(v_linea ->> 'referencia_bancaria', '')), ''),
      nullif(trim(coalesce(v_linea ->> 'observacion', '')), '')
    );
  END LOOP;

  v_snap_desp := jsonb_build_object(
    'fecha_recibo', p_fecha_recibo,
    'tipo_pagador', p_tipo_pagador,
    'atribucion_estado', v_atribucion,
    'estado', v_estado_nuevo,
    'total_general', v_total,
    'subtotal_efectivo', v_sub_ef,
    'subtotal_transferencia', v_sub_tr,
    'lineas', p_lineas
  );

  INSERT INTO public.recibos_historicos_versiones (
    recibo_historico_id, version_numero, tipo_evento, estado_anterior, estado_nuevo,
    motivo, snapshot_antes, snapshot_despues, actor_id
  ) VALUES (
    p_recibo_id, v_nueva_ver,
    CASE WHEN v_invalida_rev THEN 'REVERSION_ESTADO' ELSE 'EDICION' END,
    v_rec.estado, v_estado_nuevo,
    trim(p_motivo), v_snap_antes, v_snap_desp, v_actor
  );

  RETURN jsonb_build_object(
    'ok', true,
    'recibo_id', p_recibo_id,
    'version_actual', v_nueva_ver,
    'estado', v_estado_nuevo,
    'total_general', v_total,
    'requiere_nueva_revision', v_invalida_rev
  );
END;
$$;

REVOKE ALL ON FUNCTION public.rpc_rh_editar_recibo(bigint,date,text,bigint,bigint,text,text,bigint,jsonb,text,date,text,text,timestamptz,boolean,text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_rh_editar_recibo(bigint,date,text,bigint,bigint,text,text,bigint,jsonb,text,date,text,text,timestamptz,boolean,text) TO authenticated;
