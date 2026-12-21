-- =============================================================================
-- FIN-002B.1 — RPC de lectura del historial financiero y documental unificado
-- =============================================================================
-- Ubicación deliberadamente fuera de supabase/migrations/00114* para evitar
-- colisiones con los candidatos SEC-001.B-R2 y SEC-001.FAST.
--
-- Características:
--   - Solo lectura (STABLE, sin DML ni efectos financieros).
--   - Autorización autocontenida fail-closed (compatible antes y después de
--     instalar SEC-001.FAST; no depende de helpers FAST aún no publicados).
--   - Sin acceso PUBLIC ni anon. Solo authenticated con:
--       * auth.uid() válido
--       * usuario Auth no anónimo, no eliminado y no bloqueado
--       * perfil activo con rol en ('Administrador', 'Caja', 'Asistente')
--       * sesión vigente en auth.sessions vinculada al session_id del JWT
--   - Separación estricta socio vs inquilino (CA-15).
--   - Incluye recibos históricos con atribucion_estado = 'SIN_PUESTO' por
--     identidad de persona, sin sustituir el puesto por el vigente (CA-03).
--   - No vincula automáticamente recibos históricos con pagos ERP anulados.
-- =============================================================================

CREATE OR REPLACE FUNCTION public.rpc_historial_unificado_persona(
  p_tipo   text,
  p_id     bigint,
  p_origen text    DEFAULT 'todos',
  p_limit  integer DEFAULT 200,
  p_offset integer DEFAULT 0
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, auth, pg_temp
AS $function$
DECLARE
  v_uid         uuid;
  v_sid_text    text;
  v_sid         uuid;
  v_rol         text;
  v_tipo        text;
  v_origen      text;
  v_limit       integer;
  v_offset      integer;
  v_persona     jsonb;
  v_contadores  jsonb;
  v_registros   jsonb;
BEGIN
  -- ---------------------------------------------------------------------------
  -- 1. Autorización autocontenida fail-closed (compatible con y sin FAST)
  -- ---------------------------------------------------------------------------
  v_uid := auth.uid();
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'No autorizado: identidad no autenticada.'
      USING ERRCODE = '42501';
  END IF;

  -- Validar cuenta Auth elegible (no anónima, no eliminada, no bloqueada)
  IF NOT EXISTS (
    SELECT 1
    FROM auth.users u
    WHERE u.id = v_uid
      AND COALESCE(u.is_anonymous, false) IS FALSE
      AND u.deleted_at IS NULL
      AND (u.banned_until IS NULL OR u.banned_until <= now())
  ) THEN
    RAISE EXCEPTION 'No autorizado: cuenta Auth inactiva, anónima o bloqueada.'
      USING ERRCODE = '42501';
  END IF;

  -- Validar sesión vigente vinculada al session_id del JWT
  v_sid_text := NULLIF(btrim(COALESCE(auth.jwt() ->> 'session_id', '')), '');
  IF v_sid_text IS NULL THEN
    RAISE EXCEPTION 'No autorizado: sesión ausente en credencial.'
      USING ERRCODE = '42501';
  END IF;

  BEGIN
    v_sid := v_sid_text::uuid;
  EXCEPTION WHEN invalid_text_representation THEN
    RAISE EXCEPTION 'No autorizado: identificador de sesión inválido.'
      USING ERRCODE = '42501';
  END;

  IF NOT EXISTS (
    SELECT 1
    FROM auth.sessions s
    WHERE s.id = v_sid
      AND s.user_id = v_uid
      AND (s.not_after IS NULL OR s.not_after > now())
  ) THEN
    RAISE EXCEPTION 'No autorizado: sesión revocada o vencida.'
      USING ERRCODE = '42501';
  END IF;

  -- Validar perfil activo y rol autorizado
  SELECT p.rol::text
    INTO v_rol
  FROM public.perfiles p
  WHERE p.id = v_uid
    AND p.activo IS TRUE;

  IF v_rol IS NULL OR v_rol NOT IN ('Administrador', 'Caja', 'Asistente') THEN
    RAISE EXCEPTION 'No autorizado: perfil inactivo o rol sin permiso para consultar historial.'
      USING ERRCODE = '42501';
  END IF;

  -- ---------------------------------------------------------------------------
  -- 2. Validación de parámetros
  -- ---------------------------------------------------------------------------
  v_tipo   := lower(btrim(COALESCE(p_tipo, '')));
  v_origen := lower(btrim(COALESCE(p_origen, 'todos')));

  IF v_tipo NOT IN ('socio', 'inquilino') THEN
    RAISE EXCEPTION 'Parámetro p_tipo inválido: debe ser socio o inquilino.'
      USING ERRCODE = '22023';
  END IF;

  IF p_id IS NULL OR p_id <= 0 THEN
    RAISE EXCEPTION 'Parámetro p_id inválido: debe ser un entero positivo.'
      USING ERRCODE = '22023';
  END IF;

  IF v_origen NOT IN ('todos', 'erp', 'historico') THEN
    RAISE EXCEPTION 'Parámetro p_origen inválido: debe ser todos, erp o historico.'
      USING ERRCODE = '22023';
  END IF;

  v_limit  := GREATEST(1, LEAST(COALESCE(p_limit, 200), 500));
  v_offset := GREATEST(0, COALESCE(p_offset, 0));

  -- ---------------------------------------------------------------------------
  -- 3. Identidad de persona (separación estricta socio vs inquilino)
  -- ---------------------------------------------------------------------------
  IF v_tipo = 'socio' THEN
    SELECT jsonb_build_object(
      'tipo', 'socio',
      'id', s.id,
      'nombre', btrim(concat_ws(' ', s.apellidos, s.nombres)),
      'dni', s.dni
    )
      INTO v_persona
    FROM public.socios s
    WHERE s.id = p_id
      AND s.deleted_at IS NULL;
  ELSE
    SELECT jsonb_build_object(
      'tipo', 'inquilino',
      'id', i.id,
      'nombre', btrim(concat_ws(' ', i.apellidos, i.nombres)),
      'dni', i.dni
    )
      INTO v_persona
    FROM public.inquilinos i
    WHERE i.id = p_id
      AND i.deleted_at IS NULL;
  END IF;

  IF v_persona IS NULL THEN
    RAISE EXCEPTION 'Persona (% id=%) no encontrada.', v_tipo, p_id
      USING ERRCODE = 'P0002';
  END IF;

  -- ---------------------------------------------------------------------------
  -- 4. Contadores diferenciados (independientes del filtro p_origen y paginación)
  -- ---------------------------------------------------------------------------
  WITH erp_stats AS (
    SELECT
      count(*) FILTER (WHERE p.deleted_at IS NULL)::int AS erp_vigentes,
      count(*) FILTER (WHERE p.deleted_at IS NOT NULL)::int AS erp_anulados,
      count(*)::int AS erp_total
    FROM public.pagos p
    WHERE (
      (v_tipo = 'socio' AND p.socio_id = p_id AND p.inquilino_id IS NULL)
      OR
      (v_tipo = 'inquilino' AND p.inquilino_id = p_id AND p.socio_id IS NULL)
    )
  ),
  rh_stats AS (
    SELECT
      count(*)::int AS historicos_total,
      count(*) FILTER (WHERE rh.estado = 'RECONOCIDO_FALTANTE')::int AS historicos_reconocidos,
      count(*) FILTER (WHERE rh.estado = 'CONCILIADO_EXISTENTE')::int AS historicos_conciliados,
      count(*) FILTER (WHERE rh.estado IN ('BORRADOR', 'REGISTRADO_PENDIENTE', 'OBSERVADO'))::int AS historicos_pendientes,
      count(*) FILTER (WHERE rh.estado = 'ANULADO')::int AS historicos_anulados
    FROM public.recibos_historicos rh
    WHERE (
      (v_tipo = 'socio' AND rh.tipo_pagador = 'socio' AND rh.socio_id = p_id AND rh.inquilino_id IS NULL)
      OR
      (v_tipo = 'inquilino' AND rh.tipo_pagador = 'inquilino' AND rh.inquilino_id = p_id AND rh.socio_id IS NULL)
    )
  )
  SELECT jsonb_build_object(
    'erp_vigentes',           e.erp_vigentes,
    'erp_anulados',           e.erp_anulados,
    'erp_total',              e.erp_total,
    'historicos_total',       h.historicos_total,
    'historicos_reconocidos', h.historicos_reconocidos,
    'historicos_conciliados', h.historicos_conciliados,
    'historicos_pendientes',  h.historicos_pendientes,
    'historicos_anulados',    h.historicos_anulados,
    'total',                  e.erp_total + h.historicos_total
  )
    INTO v_contadores
  FROM erp_stats e
  CROSS JOIN rh_stats h;

  -- ---------------------------------------------------------------------------
  -- 5. Conjunto unificado con orden cronológico determinista
  -- ---------------------------------------------------------------------------
  WITH erp_rows AS (
    SELECT
      'ERP:' || p.id::text                                      AS uid,
      'ERP'::text                                               AS origen,
      p.id                                                      AS origen_id,
      (p.fecha_pago AT TIME ZONE 'America/Lima')::date          AS fecha_efectiva,
      p.created_at                                              AS fecha_registro,
      p.codigo_transaccion                                      AS documento_codigo,
      NULL::text                                                AS talonario_codigo,
      COALESCE(p.monto_total, 0)::numeric(12,2)                 AS importe,
      COALESCE(p.saldo_utilizado_snapshot, 0)::numeric(12,2)    AS monto_saldo_favor_aplicado,
      p.metodo_pago                                             AS metodo_pago,
      p.comprobante                                             AS referencia_bancaria,
      CASE WHEN p.deleted_at IS NOT NULL THEN 'ANULADO' ELSE 'VIGENTE' END AS estado,
      (p.deleted_at IS NOT NULL)                                AS anulado,
      p.motivo_anulacion                                        AS motivo_anulacion,
      CASE WHEN p.puesto_id IS NOT NULL THEN 'VERIFICADA' ELSE 'SIN_PUESTO' END AS atribucion_estado,
      p.puesto_id                                               AS puesto_id,
      pu.codigo_puesto                                          AS codigo_puesto,
      NULL::bigint                                              AS pago_erp_vinculado_id,
      NULL::text                                                AS pago_erp_vinculado_codigo,
      p.observacion                                             AS observacion,
      NULL::text                                                AS fuente_documento,
      COALESCE(p.version_actual, 1)                             AS version_actual,
      v_persona ->> 'nombre'                                    AS pagador_nombre,
      v_persona ->> 'dni'                                       AS pagador_dni,
      COALESCE((
        SELECT jsonb_agg(
          jsonb_build_object(
            'concepto', COALESCE(c.nombre, 'Concepto'),
            'periodo_anio', m.periodo_anio,
            'periodo_mes', m.periodo_mes,
            'monto', dp.monto_aplicado,
            'metodo_pago', p.metodo_pago,
            'referencia_bancaria', p.comprobante
          )
          ORDER BY dp.id ASC
        )
        FROM public.detalle_pagos dp
        JOIN public.montos_por_cobrar m ON m.id = dp.monto_id
        LEFT JOIN public.conceptos c ON c.id = m.concepto_id
        WHERE dp.pago_id = p.id
          AND dp.sustituido_por_version IS NULL
          AND (p.deleted_at IS NOT NULL OR dp.deleted_at IS NULL)
      ), '[]'::jsonb)                                           AS conceptos
    FROM public.pagos p
    LEFT JOIN public.puestos pu ON pu.id = p.puesto_id
    WHERE v_origen IN ('todos', 'erp')
      AND (
        (v_tipo = 'socio' AND p.socio_id = p_id AND p.inquilino_id IS NULL)
        OR
        (v_tipo = 'inquilino' AND p.inquilino_id = p_id AND p.socio_id IS NULL)
      )
  ),
  rh_rows AS (
    SELECT
      'HISTORICO:' || rh.id::text                               AS uid,
      'HISTORICO'::text                                         AS origen,
      rh.id                                                     AS origen_id,
      rh.fecha_recibo                                           AS fecha_efectiva,
      rh.digitado_at                                            AS fecha_registro,
      rh.serie_fisica || '-' || rh.numero_fisico                AS documento_codigo,
      t.codigo_talonario                                        AS talonario_codigo,
      COALESCE(rh.total_general, 0)::numeric(12,2)              AS importe,
      0::numeric(12,2)                                          AS monto_saldo_favor_aplicado,
      CASE
        WHEN rh.subtotal_efectivo > 0 AND rh.subtotal_transferencia > 0 THEN 'Mixto'
        WHEN rh.subtotal_transferencia > 0 THEN 'Transferencia'
        ELSE 'Efectivo'
      END                                                       AS metodo_pago,
      (
        SELECT NULLIF(btrim(string_agg(DISTINCT NULLIF(btrim(dref.referencia_bancaria), ''), ' / ')), '')
        FROM public.recibos_historicos_detalle dref
        WHERE dref.recibo_historico_id = rh.id
      )                                                         AS referencia_bancaria,
      rh.estado                                                 AS estado,
      (rh.estado = 'ANULADO')                                   AS anulado,
      rh.motivo_anulacion                                       AS motivo_anulacion,
      rh.atribucion_estado                                      AS atribucion_estado,
      rh.puesto_id                                              AS puesto_id,
      pu.codigo_puesto                                          AS codigo_puesto,
      rh.pago_erp_vinculado_id                                  AS pago_erp_vinculado_id,
      pv.codigo_transaccion                                     AS pago_erp_vinculado_codigo,
      rh.observacion                                            AS observacion,
      rh.fuente_documento                                       AS fuente_documento,
      COALESCE(rh.version_actual, 1)                            AS version_actual,
      v_persona ->> 'nombre'                                    AS pagador_nombre,
      v_persona ->> 'dni'                                       AS pagador_dni,
      COALESCE((
        SELECT jsonb_agg(
          jsonb_build_object(
            'concepto', d.concepto_descripcion,
            'periodo_anio', d.periodo_anio,
            'periodo_mes', d.periodo_mes,
            'monto', d.monto,
            'metodo_pago', d.metodo_pago,
            'referencia_bancaria', d.referencia_bancaria
          )
          ORDER BY d.linea_numero ASC
        )
        FROM public.recibos_historicos_detalle d
        WHERE d.recibo_historico_id = rh.id
      ), '[]'::jsonb)                                           AS conceptos
    FROM public.recibos_historicos rh
    JOIN public.recibos_historicos_talonarios t ON t.id = rh.talonario_id
    LEFT JOIN public.puestos pu ON pu.id = rh.puesto_id
    LEFT JOIN public.pagos pv ON pv.id = rh.pago_erp_vinculado_id
    WHERE v_origen IN ('todos', 'historico')
      AND (
        (v_tipo = 'socio' AND rh.tipo_pagador = 'socio' AND rh.socio_id = p_id AND rh.inquilino_id IS NULL)
        OR
        (v_tipo = 'inquilino' AND rh.tipo_pagador = 'inquilino' AND rh.inquilino_id = p_id AND rh.socio_id IS NULL)
      )
  ),
  unificado AS (
    SELECT * FROM erp_rows
    UNION ALL
    SELECT * FROM rh_rows
    ORDER BY fecha_efectiva DESC, fecha_registro DESC, origen ASC, origen_id DESC
    LIMIT v_limit
    OFFSET v_offset
  )
  SELECT COALESCE(jsonb_agg(to_jsonb(u)), '[]'::jsonb)
    INTO v_registros
  FROM unificado u;

  RETURN jsonb_build_object(
    'persona', v_persona,
    'contadores', v_contadores,
    'registros', v_registros,
    'filtro_origen', v_origen,
    'limit', v_limit,
    'offset', v_offset
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.rpc_historial_unificado_persona(text, bigint, text, integer, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_historial_unificado_persona(text, bigint, text, integer, integer) TO authenticated;

COMMENT ON FUNCTION public.rpc_historial_unificado_persona(text, bigint, text, integer, integer) IS
  'FIN-002B.1: Consulta unificada solo lectura de pagos ERP y recibos físicos históricos por socio/inquilino. Sin acceso anónimo ni efectos financieros.';
