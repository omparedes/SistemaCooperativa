-- =============================================================================
-- Rollback 00101 — Restaura firmas y comportamiento de 00097
-- =============================================================================
BEGIN;

DROP FUNCTION IF EXISTS public.rpc_procesar_pago(
  bigint, bigint, bigint, numeric, text, text, text, uuid, jsonb, numeric, timestamptz, uuid, numeric
);
DROP FUNCTION IF EXISTS public.rpc_procesar_pago(
  bigint, bigint, bigint, numeric, text, text, text, uuid, jsonb, numeric, timestamptz, uuid, numeric, boolean
);
DROP FUNCTION IF EXISTS public.fn_validar_pertenencia_deuda(bigint, text, bigint);
DROP FUNCTION IF EXISTS public.rpc_capacidades_sistema();
DROP FUNCTION IF EXISTS public.rpc_deudas_ambiguas_pendientes();

-- Restaurar fn_deudas_pagador (00082)
CREATE OR REPLACE FUNCTION public.fn_deudas_pagador(
  p_tipo text,
  p_id   bigint
)
RETURNS TABLE (
  monto_id         bigint,
  concepto         text,
  puesto_id        bigint,
  codigo_puesto    text,
  periodo_anio     int,
  periodo_mes      int,
  monto_original   numeric,
  ya_pagado        numeric,
  saldo_pendiente  numeric,
  estado           text,
  fecha_generacion date,
  observacion      text
)
LANGUAGE sql
STABLE
SET search_path TO 'public'
AS $function$
  SELECT
    mc.id                                   AS monto_id,
    coalesce(c.nombre, 'Sin concepto')      AS concepto,
    mc.puesto_id,
    p.codigo_puesto,
    mc.periodo_anio::int,
    mc.periodo_mes::int,
    mc.monto::numeric                       AS monto_original,
    pag.ya_pagado,
    round(mc.monto - pag.ya_pagado, 2)      AS saldo_pendiente,
    mc.estado::text,
    mc.fecha_generacion::date,
    mc.observacion
  FROM public.montos_por_cobrar mc
  JOIN public.conceptos c ON c.id = mc.concepto_id
  LEFT JOIN public.puestos p ON p.id = mc.puesto_id
  CROSS JOIN LATERAL (
    SELECT coalesce(sum(dp.monto_aplicado), 0)::numeric AS ya_pagado
    FROM   public.detalle_pagos dp
    WHERE  dp.monto_id = mc.id
      AND  dp.deleted_at IS NULL
  ) pag
  WHERE mc.deleted_at IS NULL
    AND mc.estado <> 'Cancelado'
    AND (
      (p_tipo = 'socio' AND (
        mc.socio_id = p_id
        OR mc.puesto_id IN (
          SELECT ht.puesto_id FROM public.historial_titularidad ht
          WHERE  ht.socio_id = p_id AND ht.fecha_fin IS NULL
        )
        OR mc.puesto_id IN (
          SELECT oa.puesto_id FROM public.ocupaciones_almacenes oa
          WHERE  oa.socio_id = p_id AND oa.fecha_fin IS NULL
        )
      ))
      OR
      (p_tipo = 'inquilino' AND (
        mc.puesto_id IN (
          SELECT ha.puesto_id FROM public.historial_arriendos ha
          WHERE  ha.inquilino_id = p_id AND ha.fecha_fin IS NULL
        )
        OR mc.puesto_id IN (
          SELECT oa.puesto_id FROM public.ocupaciones_almacenes oa
          WHERE  oa.inquilino_id = p_id AND oa.fecha_fin IS NULL
        )
      ))
      OR
      (p_tipo = 'puesto' AND mc.puesto_id = p_id)
    )
  ORDER BY mc.periodo_anio, mc.periodo_mes, mc.id;
$function$;
REVOKE EXECUTE ON FUNCTION public.fn_deudas_pagador(text, bigint) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.fn_deudas_pagador(text, bigint) FROM anon;
REVOKE EXECUTE ON FUNCTION public.fn_deudas_pagador(text, bigint) FROM authenticated;

CREATE OR REPLACE FUNCTION public.rpc_procesar_pago(
  p_puesto_id       bigint,
  p_socio_id        bigint,
  p_inquilino_id    bigint,
  p_monto_total     numeric,
  p_metodo_pago     text,
  p_comprobante     text,
  p_observacion     text,
  p_usuario_id      uuid,
  p_distribucion    jsonb,
  p_saldo_utilizado numeric                  DEFAULT 0,
  p_fecha_pago      timestamp with time zone DEFAULT now()
)
RETURNS json
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_pago_id          bigint;
  v_codigo           text;
  v_n                integer;
  v_idx              integer;
  v_linea            jsonb;
  v_monto            record;
  v_monto_id         bigint;
  v_monto_aplicado   numeric;
  v_monto_disponible numeric;
  v_total_aplicado   numeric := 0;
  v_saldo_persona    numeric;
  v_ya_pagado        numeric;
  v_saldo_deuda      numeric;
  v_saldo_restante   numeric;
  v_excedente        numeric;
  v_ids_vistos       bigint[] := '{}'::bigint[];
BEGIN
  IF public.get_my_rol() NOT IN ('Administrador', 'Caja') THEN
    RAISE EXCEPTION 'Acceso denegado: solo Administrador o Caja puede procesar pagos.';
  END IF;
  IF p_usuario_id IS NULL THEN
    RAISE EXCEPTION 'El usuario de auditoría es obligatorio.';
  END IF;
  IF (p_socio_id IS NULL) = (p_inquilino_id IS NULL) THEN
    RAISE EXCEPTION 'Debe especificar exactamente uno de: p_socio_id, p_inquilino_id.';
  END IF;
  IF p_socio_id IS NOT NULL AND p_puesto_id IS NULL THEN
    RAISE EXCEPTION 'Los pagos de socios requieren p_puesto_id.';
  END IF;
  IF p_puesto_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.puestos p WHERE p.id = p_puesto_id AND p.deleted_at IS NULL
  ) THEN
    RAISE EXCEPTION 'Puesto % inexistente o anulado.', p_puesto_id;
  END IF;
  IF p_monto_total IS NULL OR p_monto_total < 0 THEN
    RAISE EXCEPTION 'El monto recibido no puede ser negativo.';
  END IF;
  IF p_metodo_pago NOT IN ('Efectivo', 'Transferencia') THEN
    RAISE EXCEPTION 'Método de pago inválido: %.', p_metodo_pago;
  END IF;
  IF coalesce(p_saldo_utilizado, 0) < 0 THEN
    RAISE EXCEPTION 'El saldo utilizado no puede ser negativo.';
  END IF;
  v_monto_disponible := p_monto_total + coalesce(p_saldo_utilizado, 0);
  IF v_monto_disponible <= 0 THEN
    RAISE EXCEPTION 'El monto disponible (efectivo más saldo a favor) debe ser mayor a cero.';
  END IF;
  IF p_distribucion IS NULL OR jsonb_typeof(p_distribucion) <> 'array' THEN
    RAISE EXCEPTION 'La distribución debe ser un arreglo JSON.';
  END IF;
  IF p_socio_id IS NOT NULL THEN
    SELECT s.saldo_a_favor INTO v_saldo_persona FROM public.socios s WHERE s.id = p_socio_id AND s.deleted_at IS NULL FOR UPDATE;
  ELSE
    SELECT i.saldo_a_favor INTO v_saldo_persona FROM public.inquilinos i WHERE i.id = p_inquilino_id AND i.deleted_at IS NULL FOR UPDATE;
  END IF;
  IF NOT FOUND THEN RAISE EXCEPTION 'El pagador no existe o está anulado.'; END IF;
  IF coalesce(p_saldo_utilizado, 0) > coalesce(v_saldo_persona, 0) THEN
    RAISE EXCEPTION 'Saldo a favor insuficiente: disponible %, solicitado %.', coalesce(v_saldo_persona, 0), coalesce(p_saldo_utilizado, 0);
  END IF;
  v_n := jsonb_array_length(p_distribucion);
  IF v_n > 0 THEN
    FOR v_idx IN 0 .. v_n - 1 LOOP
      v_linea := p_distribucion -> v_idx;
      v_monto_id := nullif(v_linea ->> 'monto_id', '')::bigint;
      v_monto_aplicado := nullif(v_linea ->> 'monto_aplicado', '')::numeric;
      IF v_monto_id IS NULL OR v_monto_aplicado IS NULL OR v_monto_aplicado <= 0 THEN
        RAISE EXCEPTION 'Línea de distribución inválida en posición %.', v_idx;
      END IF;
      IF v_monto_id = ANY(v_ids_vistos) THEN RAISE EXCEPTION 'La deuda % está repetida en la distribución.', v_monto_id; END IF;
      v_ids_vistos := array_append(v_ids_vistos, v_monto_id);
      SELECT m.* INTO v_monto FROM public.montos_por_cobrar m WHERE m.id = v_monto_id AND m.deleted_at IS NULL FOR UPDATE;
      IF NOT FOUND OR v_monto.estado = 'Cancelado' THEN RAISE EXCEPTION 'Deuda % inexistente, anulada o cancelada.', v_monto_id; END IF;
      SELECT coalesce(sum(dp.monto_aplicado), 0) INTO v_ya_pagado FROM public.detalle_pagos dp WHERE dp.monto_id = v_monto_id AND dp.deleted_at IS NULL;
      v_saldo_deuda := round(v_monto.monto - v_ya_pagado, 2);
      IF v_saldo_deuda <= 0 THEN RAISE EXCEPTION 'La deuda % no tiene saldo pendiente.', v_monto_id; END IF;
      IF v_monto_aplicado > v_saldo_deuda THEN RAISE EXCEPTION 'La aplicación % excede el saldo % de la deuda %.', v_monto_aplicado, v_saldo_deuda, v_monto_id; END IF;
      v_total_aplicado := v_total_aplicado + v_monto_aplicado;
    END LOOP;
  END IF;
  IF p_monto_total = 0 AND v_total_aplicado <= 0 THEN
    RAISE EXCEPTION 'Para registrar un pago con saldo a favor debe aplicar el importe al menos a una deuda.';
  END IF;
  IF v_total_aplicado > v_monto_disponible THEN
    RAISE EXCEPTION 'La distribución % excede el monto disponible %.', v_total_aplicado, v_monto_disponible;
  END IF;
  INSERT INTO public.pagos (puesto_id, socio_id, inquilino_id, monto_total, metodo_pago, comprobante, observacion, created_by, fecha_pago)
  VALUES (p_puesto_id, p_socio_id, p_inquilino_id, p_monto_total, p_metodo_pago, nullif(trim(p_comprobante), ''), nullif(trim(p_observacion), ''), p_usuario_id, coalesce(p_fecha_pago, now()))
  RETURNING id, codigo_transaccion INTO v_pago_id, v_codigo;
  IF v_n > 0 THEN
    FOR v_idx IN 0 .. v_n - 1 LOOP
      v_linea := p_distribucion -> v_idx;
      v_monto_id := (v_linea ->> 'monto_id')::bigint;
      v_monto_aplicado := (v_linea ->> 'monto_aplicado')::numeric;
      INSERT INTO public.detalle_pagos (pago_id, monto_id, monto_aplicado, created_by) VALUES (v_pago_id, v_monto_id, v_monto_aplicado, p_usuario_id);
      SELECT round(m.monto - coalesce(sum(dp.monto_aplicado) FILTER (WHERE dp.deleted_at IS NULL), 0), 2)
      INTO v_saldo_restante FROM public.montos_por_cobrar m LEFT JOIN public.detalle_pagos dp ON dp.monto_id = m.id WHERE m.id = v_monto_id GROUP BY m.monto;
      UPDATE public.montos_por_cobrar SET estado = CASE WHEN v_saldo_restante <= 0.005 THEN 'Pagado' ELSE 'Pendiente' END
      WHERE id = v_monto_id AND deleted_at IS NULL;
    END LOOP;
  END IF;
  v_excedente := v_monto_disponible - v_total_aplicado;
  IF p_socio_id IS NOT NULL THEN
    UPDATE public.socios SET saldo_a_favor = saldo_a_favor - coalesce(p_saldo_utilizado, 0) + v_excedente WHERE id = p_socio_id;
  ELSE
    UPDATE public.inquilinos SET saldo_a_favor = saldo_a_favor - coalesce(p_saldo_utilizado, 0) + v_excedente WHERE id = p_inquilino_id;
  END IF;
  RETURN json_build_object('pago_id', v_pago_id, 'codigo_transaccion', v_codigo, 'monto_aplicado', v_total_aplicado, 'excedente', v_excedente);
END;
$function$;

GRANT EXECUTE ON FUNCTION public.rpc_procesar_pago(
  bigint, bigint, bigint, numeric, text, text, text, uuid, jsonb, numeric, timestamptz
) TO authenticated;

DROP FUNCTION IF EXISTS public.anular_pago(bigint, text, uuid);

CREATE OR REPLACE FUNCTION public.anular_pago(p_pago_id bigint, p_motivo text, p_usuario_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE
  v_pago record; v_detalle record; v_ya_pagado numeric(12,2);
  v_nuevo_estado text; v_sum_aplicado numeric(12,2) := 0;
BEGIN
  IF p_motivo IS NULL OR trim(p_motivo) = '' THEN RAISE EXCEPTION 'El motivo de anulación no puede estar vacío.'; END IF;
  SELECT * INTO v_pago FROM public.pagos WHERE id = p_pago_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Pago % no encontrado.', p_pago_id; END IF;
  IF v_pago.deleted_at IS NOT NULL THEN RAISE EXCEPTION 'El pago % ya está anulado.', p_pago_id; END IF;
  UPDATE public.pagos SET deleted_at = now(), anulado_por = p_usuario_id, motivo_anulacion = p_motivo WHERE id = p_pago_id;
  FOR v_detalle IN SELECT id, monto_id, monto_aplicado FROM public.detalle_pagos WHERE pago_id = p_pago_id AND deleted_at IS NULL LOOP
    UPDATE public.detalle_pagos SET deleted_at = now(), anulado_por = p_usuario_id, motivo_anulacion = p_motivo WHERE id = v_detalle.id;
    v_sum_aplicado := v_sum_aplicado + v_detalle.monto_aplicado;
    SELECT coalesce(sum(dp.monto_aplicado), 0) INTO v_ya_pagado FROM public.detalle_pagos dp WHERE dp.monto_id = v_detalle.monto_id AND dp.deleted_at IS NULL;
    SELECT CASE WHEN v_ya_pagado >= m.monto THEN 'Pagado' ELSE 'Pendiente' END INTO v_nuevo_estado FROM public.montos_por_cobrar m WHERE m.id = v_detalle.monto_id;
    UPDATE public.montos_por_cobrar SET estado = v_nuevo_estado WHERE id = v_detalle.monto_id AND estado != 'Cancelado' AND deleted_at IS NULL;
  END LOOP;
  IF v_pago.socio_id IS NOT NULL THEN
    UPDATE public.socios SET saldo_a_favor = saldo_a_favor + v_sum_aplicado - v_pago.monto_total WHERE id = v_pago.socio_id;
  ELSIF v_pago.inquilino_id IS NOT NULL THEN
    UPDATE public.inquilinos SET saldo_a_favor = saldo_a_favor + v_sum_aplicado - v_pago.monto_total WHERE id = v_pago.inquilino_id;
  END IF;
  RETURN jsonb_build_object('ok', true, 'pago_id', p_pago_id, 'saldo_revertido', v_sum_aplicado - v_pago.monto_total, 'mensaje', 'Pago anulado correctamente. Saldo a favor actualizado.');
END;
$function$;

CREATE OR REPLACE FUNCTION public.rpc_cc_detalle_persona(
  p_tipo text,
  p_id   bigint
)
RETURNS json
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_persona    json;
  v_deudas     json;
  v_pagos      json;
BEGIN
  IF public.get_my_rol() NOT IN ('Administrador', 'Caja') THEN
    RAISE EXCEPTION 'Acceso denegado.';
  END IF;

  IF p_tipo NOT IN ('socio', 'inquilino') THEN
    RAISE EXCEPTION 'Tipo inválido: %. Usar socio o inquilino.', p_tipo;
  END IF;

  IF p_tipo = 'socio' THEN
    SELECT row_to_json(t) INTO v_persona
    FROM (
      SELECT
        'socio'    AS tipo,
        s.id,
        s.apellidos AS nombre,
        s.dni,
        s.estado,
        s.habilitado,
        s.saldo_a_favor,
        p.codigo_puesto,
        p.id       AS puesto_id
      FROM public.socios s
      LEFT JOIN public.historial_titularidad ht
             ON ht.socio_id = s.id AND ht.fecha_fin IS NULL
      LEFT JOIN public.puestos p ON p.id = ht.puesto_id
      WHERE s.id = p_id AND s.deleted_at IS NULL
    ) t;
  ELSE
    SELECT row_to_json(t) INTO v_persona
    FROM (
      SELECT
        'inquilino' AS tipo,
        i.id,
        i.apellidos  AS nombre,
        i.dni,
        'Activo'     AS estado,
        null         AS habilitado,
        i.saldo_a_favor,
        p.codigo_puesto,
        p.id         AS puesto_id
      FROM public.inquilinos i
      LEFT JOIN public.historial_arriendos ha
             ON ha.inquilino_id = i.id AND ha.fecha_fin IS NULL
      LEFT JOIN public.puestos p ON p.id = ha.puesto_id
      WHERE i.id = p_id AND i.deleted_at IS NULL
    ) t;
  END IF;

  SELECT coalesce(
    json_agg(
      json_build_object(
        'id',               d.monto_id,
        'concepto',         d.concepto,
        'codigo_puesto',    d.codigo_puesto,
        'periodo_anio',     d.periodo_anio,
        'periodo_mes',      d.periodo_mes,
        'monto',            d.monto_original,
        'estado',           d.estado,
        'fecha_generacion', d.fecha_generacion,
        'observacion',      d.observacion,
        'ya_pagado',        d.ya_pagado
      )
      ORDER BY d.periodo_anio, d.periodo_mes, d.monto_id
    ),
    '[]'::json
  )
  INTO v_deudas
  FROM public.fn_deudas_pagador(p_tipo, p_id) d;

  DECLARE
    v_col text := CASE p_tipo WHEN 'socio' THEN 'socio_id' ELSE 'inquilino_id' END;
  BEGIN
    EXECUTE format(
      $sql$
      SELECT coalesce(json_agg(pg ORDER BY pg.fecha_pago DESC), '[]'::json)
      FROM (
        SELECT
          p.id,
          p.codigo_transaccion,
          p.fecha_pago,
          p.monto_total,
          p.metodo_pago,
          p.comprobante,
          p.deleted_at IS NOT NULL          AS anulado,
          p.motivo_anulacion,
          coalesce(
            (
              SELECT json_agg(
                json_build_object(
                  'concepto',       coalesce(c2.nombre, '?'),
                  'monto_aplicado', dp2.monto_aplicado
                )
              )
              FROM   public.detalle_pagos dp2
              JOIN   public.montos_por_cobrar mc2 ON mc2.id = dp2.monto_id
              JOIN   public.conceptos c2 ON c2.id = mc2.concepto_id
              WHERE  dp2.pago_id    = p.id
                AND  (p.deleted_at IS NOT NULL OR dp2.deleted_at IS NULL)
            ), '[]'::json
          )                                 AS detalle
        FROM public.pagos p
        WHERE p.%I = $1
      ) pg
      $sql$,
      v_col
    )
    INTO v_pagos
    USING p_id;
  END;

  RETURN json_build_object(
    'persona', v_persona,
    'deudas',  v_deudas,
    'pagos',   v_pagos
  );
END;
$function$;

GRANT EXECUTE ON FUNCTION public.rpc_cc_detalle_persona(text, bigint) TO authenticated;

-- Restaurar fn_resumen_deudas_por_pagador (00099)
CREATE OR REPLACE FUNCTION public.fn_resumen_deudas_por_pagador()
RETURNS TABLE (
  tipo            text,
  persona_id      bigint,
  deuda_pendiente numeric,
  cant_pendientes integer
)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path TO 'public'
AS $function$
  WITH pagos_por_monto AS (
    SELECT dp.monto_id,
           coalesce(sum(dp.monto_aplicado), 0)::numeric AS ya_pagado
    FROM public.detalle_pagos dp
    WHERE dp.deleted_at IS NULL
    GROUP BY dp.monto_id
  ),
  montos_pendientes AS (
    SELECT mc.id AS monto_id,
           mc.socio_id,
           nullif(to_jsonb(mc) ->> 'inquilino_id', '')::bigint AS inquilino_id,
           mc.puesto_id,
           round(mc.monto - coalesce(pm.ya_pagado, 0), 2) AS saldo_pendiente
    FROM public.montos_por_cobrar mc
    JOIN public.conceptos c ON c.id = mc.concepto_id
    LEFT JOIN pagos_por_monto pm ON pm.monto_id = mc.id
    WHERE mc.deleted_at IS NULL
      AND mc.estado <> 'Cancelado'
      AND round(mc.monto - coalesce(pm.ya_pagado, 0), 2) > 0
  ),
  deudas_socio AS (
    SELECT mp.socio_id AS persona_id, mp.monto_id, mp.saldo_pendiente
    FROM montos_pendientes mp
    WHERE mp.socio_id IS NOT NULL
    UNION
    SELECT ht.socio_id, mp.monto_id, mp.saldo_pendiente
    FROM montos_pendientes mp
    JOIN public.historial_titularidad ht
      ON ht.puesto_id = mp.puesto_id AND ht.fecha_fin IS NULL
    UNION
    SELECT oa.socio_id, mp.monto_id, mp.saldo_pendiente
    FROM montos_pendientes mp
    JOIN public.ocupaciones_almacenes oa
      ON oa.puesto_id = mp.puesto_id AND oa.fecha_fin IS NULL
    WHERE oa.socio_id IS NOT NULL
  ),
  deudas_inquilino AS (
    SELECT mp.inquilino_id AS persona_id, mp.monto_id, mp.saldo_pendiente
    FROM montos_pendientes mp
    WHERE mp.inquilino_id IS NOT NULL
    UNION
    SELECT ha.inquilino_id, mp.monto_id, mp.saldo_pendiente
    FROM montos_pendientes mp
    JOIN public.historial_arriendos ha
      ON ha.puesto_id = mp.puesto_id AND ha.fecha_fin IS NULL
    UNION
    SELECT oa.inquilino_id, mp.monto_id, mp.saldo_pendiente
    FROM montos_pendientes mp
    JOIN public.ocupaciones_almacenes oa
      ON oa.puesto_id = mp.puesto_id AND oa.fecha_fin IS NULL
    WHERE oa.inquilino_id IS NOT NULL
  )
  SELECT 'socio'::text, ds.persona_id,
         sum(ds.saldo_pendiente)::numeric, count(*)::integer
  FROM deudas_socio ds
  GROUP BY ds.persona_id
  UNION ALL
  SELECT 'inquilino'::text, di.persona_id,
         sum(di.saldo_pendiente)::numeric, count(*)::integer
  FROM deudas_inquilino di
  GROUP BY di.persona_id;
$function$;

REVOKE ALL ON FUNCTION public.fn_resumen_deudas_por_pagador() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.fn_resumen_deudas_por_pagador() FROM anon;
REVOKE ALL ON FUNCTION public.fn_resumen_deudas_por_pagador() FROM authenticated;
GRANT EXECUTE ON FUNCTION public.fn_resumen_deudas_por_pagador() TO service_role;

-- Restaurar rpc_cc_listar_personas (00099)
CREATE OR REPLACE FUNCTION public.rpc_cc_listar_personas()
RETURNS json
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  result json;
BEGIN
  IF public.get_my_rol() NOT IN ('Administrador', 'Caja') THEN
    RAISE EXCEPTION 'Acceso denegado.';
  END IF;

  WITH resumen AS (
    SELECT r.tipo, r.persona_id, r.deuda_pendiente
    FROM public.fn_resumen_deudas_por_pagador() r
  )
  SELECT coalesce(json_agg(t ORDER BY t.tipo, t.nombre), '[]'::json)
  INTO result
  FROM (
    SELECT
      'socio'::text                   AS tipo,
      s.id,
      s.apellidos                     AS nombre,
      s.dni,
      s.estado,
      s.habilitado,
      s.saldo_a_favor,
      p.codigo_puesto,
      p.id                            AS puesto_id,
      coalesce(r.deuda_pendiente, 0)  AS deuda_pendiente
    FROM public.socios s
    LEFT JOIN public.historial_titularidad ht
           ON ht.socio_id = s.id AND ht.fecha_fin IS NULL
    LEFT JOIN public.puestos p ON p.id = ht.puesto_id
    LEFT JOIN resumen r ON r.tipo = 'socio' AND r.persona_id = s.id
    WHERE s.deleted_at IS NULL

    UNION ALL

    SELECT
      'inquilino'::text               AS tipo,
      i.id,
      i.apellidos                     AS nombre,
      i.dni,
      'Activo'::text                  AS estado,
      NULL::boolean                   AS habilitado,
      i.saldo_a_favor,
      p.codigo_puesto,
      p.id                            AS puesto_id,
      coalesce(r.deuda_pendiente, 0)  AS deuda_pendiente
    FROM public.inquilinos i
    LEFT JOIN public.historial_arriendos ha
           ON ha.inquilino_id = i.id AND ha.fecha_fin IS NULL
    LEFT JOIN public.puestos p ON p.id = ha.puesto_id
    LEFT JOIN resumen r ON r.tipo = 'inquilino' AND r.persona_id = i.id
    WHERE i.deleted_at IS NULL
  ) t;

  RETURN result;
END;
$function$;

GRANT EXECUTE ON FUNCTION public.rpc_cc_listar_personas() TO authenticated;

-- Restaurar rpc_caja_cargar_deudas (00082)
CREATE OR REPLACE FUNCTION public.rpc_caja_cargar_deudas(
  p_puesto_id  bigint,
  p_persona_id bigint DEFAULT NULL,
  p_tipo       text   DEFAULT NULL
)
RETURNS json
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_tipo   text;
  v_id     bigint;
  v_result json;
BEGIN
  IF public.get_my_rol() NOT IN ('Administrador', 'Caja') THEN
    RAISE EXCEPTION 'Acceso denegado: solo Administrador o Caja puede cargar deudas.';
  END IF;

  SELECT o_tipo, o_id INTO v_tipo, v_id
  FROM public.fn_resolver_pagador(p_puesto_id, p_persona_id, p_tipo);

  SELECT coalesce(
    json_agg(
      json_build_object(
        'monto_id',         d.monto_id,
        'concepto',         d.concepto,
        'codigo_puesto',    d.codigo_puesto,
        'periodo_anio',     d.periodo_anio,
        'periodo_mes',      d.periodo_mes,
        'monto_original',   d.monto_original,
        'ya_pagado',        d.ya_pagado,
        'saldo_pendiente',  d.saldo_pendiente,
        'fecha_generacion', d.fecha_generacion
      )
      ORDER BY d.periodo_anio, d.periodo_mes, d.monto_id
    ) FILTER (WHERE d.saldo_pendiente > 0),
    '[]'::json
  )
  INTO v_result
  FROM public.fn_deudas_pagador(v_tipo, v_id) d;

  RETURN v_result;
END;
$function$;

GRANT EXECUTE ON FUNCTION public.rpc_caja_cargar_deudas(bigint, bigint, text) TO authenticated;

-- Reversión NO destructiva: neutraliza la bandera controlada sin borrar
-- columnas ni marcas históricas (idempotency_key, requiere_revision, version_actual).
UPDATE public.parametros_operativos_caja
SET habilitado = false
WHERE clave = 'PERMITIR_COBRO_EXACTO_SALDO_NEGATIVO';

REVOKE UPDATE ON public.parametros_operativos_caja FROM authenticated;

COMMIT;
