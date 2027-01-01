-- =============================================================================
-- FIN-006-ACT-2027 (Adenda Vinculante 01) — Preparación Idempotente Series 2027
-- -----------------------------------------------------------------------------
-- IMPORTANTE:
--   * NO ejecutar en producción sin autorización expresa del propietario.
--   * Ejecutar en sesión de administración con JWT válido de Administrador
--     activo (para auditoría en rpc_numeracion_documental).
--   * Garantiza:
--       1. Preflight bloqueante: FIN-006=false, FIN-004.1=INSTALADO,
--          FIN-005=false, 0 documentos 2027 emitidos, contadores 2027 en 0.
--       2. No sobrescribe configuraciones incompatibles (ACTIVA o BORRADOR no
--          referencial); aborta toda la transacción ante cualquier desvío.
--       3. Idempotencia estricta: si la serie ya está ACTIVA y coincide en
--          todos sus atributos, NO crea versiones ni registros de auditoría.
--       4. Postflight bloqueante antes del COMMIT.
-- =============================================================================

BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

DO $$
DECLARE
  v_fin006_hab boolean;
  v_fin006_reg text;
  v_fin0041    text;
  v_fin005_hab boolean;
  v_docs_2027  bigint;
  v_pagos_sin_doc bigint;
  v_cnt_soc    bigint;
  v_cnt_inq    bigint;
  v_obj        record;
  v_activa     record;
  v_borr_id    bigint;
  v_res        jsonb;
  v_activas_ok integer;
  v_vp_soc     jsonb;
  v_vp_inq     jsonb;
BEGIN
  -- Lock global exclusivo para impedir carreras con activación o cambios de serie
  PERFORM pg_advisory_xact_lock(hashtext('fin006_series_global'));

  -- 1. Aserciones bloqueantes de preflight (antes de cualquier escritura)
  SELECT c.habilitado, c.regla_ejercicio INTO v_fin006_hab, v_fin006_reg
  FROM fin006_privado.control c
  WHERE c.singleton;

  IF v_fin006_hab IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'ABORTADO: fin006_privado.control.habilitado debe ser false para preparar series 2027 (actual: %).',
      coalesce(v_fin006_hab::text, 'NULL') USING ERRCODE = '22023';
  END IF;

  IF v_fin006_reg IS DISTINCT FROM 'FECHA_EMISION_SERVIDOR' THEN
    RAISE EXCEPTION 'ABORTADO: regla_ejercicio debe ser FECHA_EMISION_SERVIDOR (actual: %).',
      coalesce(v_fin006_reg, 'NULL') USING ERRCODE = '22023';
  END IF;

  SELECT count(*) INTO v_pagos_sin_doc
  FROM public.pagos p
  LEFT JOIN fin006_privado.documentos_emitidos d ON d.pago_id = p.id
  WHERE p.deleted_at IS NULL
    AND (p.created_at AT TIME ZONE 'America/Lima')::date >= DATE '2027-01-01'
    AND d.id IS NULL;

  IF v_pagos_sin_doc > 0 THEN
    RAISE EXCEPTION 'ABORTADO: existen % cobros vigentes de 2027 sin numeración documental. Eleve a Dirección Técnica; no renumerar automáticamente.',
      v_pagos_sin_doc USING ERRCODE = '22023';
  END IF;

  SELECT c.fase INTO v_fin0041
  FROM fin0041_privado.control c
  LIMIT 1;

  IF v_fin0041 IS DISTINCT FROM 'INSTALADO' THEN
    RAISE EXCEPTION 'ABORTADO: FIN-004.1 debe permanecer en fase INSTALADO (actual: %).',
      coalesce(v_fin0041, 'NULL') USING ERRCODE = '22023';
  END IF;

  SELECT c.habilitado INTO v_fin005_hab
  FROM fin005_privado.control c
  LIMIT 1;

  IF v_fin005_hab IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'ABORTADO: FIN-005 debe permanecer deshabilitado (actual: %).',
      coalesce(v_fin005_hab::text, 'NULL') USING ERRCODE = '22023';
  END IF;

  SELECT count(*) INTO v_docs_2027
  FROM fin006_privado.documentos_emitidos d
  WHERE d.ejercicio = 2027;

  IF v_docs_2027 <> 0 THEN
    RAISE EXCEPTION 'ABORTADO: ya existen % documentos emitidos para el ejercicio 2027.', v_docs_2027
      USING ERRCODE = '22023';
  END IF;

  SELECT coalesce((SELECT ct.ultimo_correlativo FROM fin006_privado.contadores ct WHERE ct.ejercicio = 2027 AND ct.serie = 'SOC'), 0),
         coalesce((SELECT ct.ultimo_correlativo FROM fin006_privado.contadores ct WHERE ct.ejercicio = 2027 AND ct.serie = 'INQ'), 0)
  INTO v_cnt_soc, v_cnt_inq;

  IF v_cnt_soc <> 0 OR v_cnt_inq <> 0 THEN
    RAISE EXCEPTION 'ABORTADO: contadores 2027 deben estar en 0 para iniciar en 0001 (SOC=%, INQ=%).',
      v_cnt_soc, v_cnt_inq USING ERRCODE = '22023';
  END IF;

  IF EXISTS (
    SELECT 1 FROM fin006_privado.series_config sc
    WHERE sc.ejercicio = 2027
      AND sc.estado = 'ACTIVA'
      AND sc.alcance NOT IN ('SOCIO', 'INQUILINO')
  ) THEN
    RAISE EXCEPTION 'ABORTADO: existe una serie ACTIVA no autorizada (COMUN/MIXTO) para el ejercicio 2027.'
      USING ERRCODE = '22023';
  END IF;

  -- 2. Preparación idempotente y sin sobrescritura de series objetivo
  FOR v_obj IN
    SELECT * FROM (VALUES
      ('SOC', 'SOCIO',     'S27', '-', false, 4::smallint, 1::bigint, DATE '2027-01-01', DATE '2027-12-31', 'CONSERVAR_VINCULO',
       'FIN-006-ACT-2027 Adenda 01: serie exclusiva SOCIO S27-0001'),
      ('INQ', 'INQUILINO', 'I27', '-', false, 4::smallint, 1::bigint, DATE '2027-01-01', DATE '2027-12-31', 'CONSERVAR_VINCULO',
       'FIN-006-ACT-2027 Adenda 01: serie exclusiva INQUILINO I27-0001')
    ) AS t(serie, alcance, prefijo, separador, incluir_ejercicio, ancho_correlativo, correlativo_inicial,
           vigencia_desde, vigencia_hasta, politica_rectificacion, motivo)
  LOOP
    -- H4: Comprobar borradores NO referenciales incompatibles INCLUSO si ya existe una serie ACTIVA correcta
    IF EXISTS (
      SELECT 1 FROM fin006_privado.series_config sc
      WHERE sc.ejercicio = 2027
        AND sc.estado = 'BORRADOR'
        AND sc.es_propuesta_referencial = false
        AND (sc.serie = v_obj.serie OR sc.alcance = v_obj.alcance)
        AND NOT (
          sc.serie = v_obj.serie
          AND sc.alcance = v_obj.alcance
          AND sc.prefijo = v_obj.prefijo
          AND sc.separador = v_obj.separador
          AND sc.incluir_ejercicio = v_obj.incluir_ejercicio
          AND sc.ancho_correlativo = v_obj.ancho_correlativo
          AND sc.correlativo_inicial = v_obj.correlativo_inicial
          AND sc.vigencia_desde = v_obj.vigencia_desde
          AND sc.vigencia_hasta IS NOT DISTINCT FROM v_obj.vigencia_hasta
          AND sc.politica_rectificacion = v_obj.politica_rectificacion
        )
    ) THEN
      RAISE EXCEPTION 'ABORTADO: existe un BORRADOR no referencial incompatible para 2027 %/%. Revise manualmente antes de preparar.',
        v_obj.serie, v_obj.alcance USING ERRCODE = '22023';
    END IF;

    SELECT sc.* INTO v_activa
    FROM fin006_privado.series_config sc
    WHERE sc.ejercicio = 2027
      AND sc.estado = 'ACTIVA'
      AND (sc.serie = v_obj.serie OR sc.alcance = v_obj.alcance)
    ORDER BY sc.version DESC
    LIMIT 1;

    IF FOUND THEN
      IF v_activa.serie = v_obj.serie
         AND v_activa.alcance = v_obj.alcance
         AND v_activa.prefijo = v_obj.prefijo
         AND v_activa.separador = v_obj.separador
         AND v_activa.incluir_ejercicio = v_obj.incluir_ejercicio
         AND v_activa.ancho_correlativo = v_obj.ancho_correlativo
         AND v_activa.correlativo_inicial = v_obj.correlativo_inicial
         AND v_activa.vigencia_desde = v_obj.vigencia_desde
         AND v_activa.vigencia_hasta IS NOT DISTINCT FROM v_obj.vigencia_hasta
         AND v_activa.politica_rectificacion = v_obj.politica_rectificacion THEN
        -- NO-OP estricto: ya se encuentra correctamente ACTIVA (cero eventos, cero revisiones)
        CONTINUE;
      ELSE
        RAISE EXCEPTION 'ABORTADO: existe serie ACTIVA incompatible para 2027 %/% (id=%, prefijo=%, ancho=%, inicial=%, vigencia=%..%, politica=%). No se sobrescribe automáticamente.',
          v_obj.serie, v_obj.alcance, v_activa.id, v_activa.prefijo, v_activa.ancho_correlativo,
          v_activa.correlativo_inicial, v_activa.vigencia_desde, v_activa.vigencia_hasta, v_activa.politica_rectificacion
          USING ERRCODE = '22023';
      END IF;
    END IF;

    -- Buscar borrador exactamente compatible (si ya existe)
    SELECT sc.id INTO v_borr_id
    FROM fin006_privado.series_config sc
    WHERE sc.ejercicio = 2027
      AND sc.estado = 'BORRADOR'
      AND sc.serie = v_obj.serie
      AND sc.alcance = v_obj.alcance
      AND sc.prefijo = v_obj.prefijo
      AND sc.separador = v_obj.separador
      AND sc.incluir_ejercicio = v_obj.incluir_ejercicio
      AND sc.ancho_correlativo = v_obj.ancho_correlativo
      AND sc.correlativo_inicial = v_obj.correlativo_inicial
      AND sc.vigencia_desde = v_obj.vigencia_desde
      AND sc.vigencia_hasta IS NOT DISTINCT FROM v_obj.vigencia_hasta
      AND sc.politica_rectificacion = v_obj.politica_rectificacion
    ORDER BY sc.version DESC
    LIMIT 1;

    IF v_borr_id IS NULL THEN
      v_res := public.rpc_numeracion_documental(
        'guardar_serie',
        jsonb_build_object(
          'ejercicio', 2027,
          'serie', v_obj.serie,
          'alcance', v_obj.alcance,
          'prefijo', v_obj.prefijo,
          'separador', v_obj.separador,
          'incluir_ejercicio', v_obj.incluir_ejercicio,
          'ancho_correlativo', v_obj.ancho_correlativo,
          'correlativo_inicial', v_obj.correlativo_inicial,
          'vigencia_desde', v_obj.vigencia_desde::text,
          'vigencia_hasta', v_obj.vigencia_hasta::text,
          'politica_rectificacion', v_obj.politica_rectificacion,
          'motivo', v_obj.motivo
        )
      );
      v_borr_id := (v_res ->> 'id')::bigint;
    END IF;

    PERFORM public.rpc_numeracion_documental(
      'cambiar_estado_serie',
      jsonb_build_object(
        'id', v_borr_id,
        'estado', 'ACTIVA',
        'motivo', v_obj.motivo || ' (activación preparatoria, control global en false)'
      )
    );
  END LOOP;

  -- 3. Postflight bloqueante antes del COMMIT
  SELECT count(*) INTO v_activas_ok
  FROM fin006_privado.series_config sc
  WHERE sc.ejercicio = 2027
    AND sc.estado = 'ACTIVA';

  IF v_activas_ok <> 2 THEN
    RAISE EXCEPTION 'POSTFLIGHT FALLIDO: se esperaban exactamente 2 series ACTIVAS en 2027 (actual: %).', v_activas_ok
      USING ERRCODE = '22023';
  END IF;

  IF NOT fin006_privado.cobertura_vigente(DATE '2027-01-01')
     OR NOT fin006_privado.cobertura_vigente(DATE '2027-12-31') THEN
    RAISE EXCEPTION 'POSTFLIGHT FALLIDO: cobertura_vigente(2027-01-01 / 2027-12-31) no resultó true.'
      USING ERRCODE = '22023';
  END IF;

  v_vp_soc := public.rpc_numeracion_documental(
    'vista_previa',
    '{"ejercicio":2027,"prefijo":"S27","separador":"-","incluir_ejercicio":false,"ancho_correlativo":4,"correlativo_inicial":1}'::jsonb
  );
  v_vp_inq := public.rpc_numeracion_documental(
    'vista_previa',
    '{"ejercicio":2027,"prefijo":"I27","separador":"-","incluir_ejercicio":false,"ancho_correlativo":4,"correlativo_inicial":1}'::jsonb
  );

  IF (v_vp_soc ->> 'ejemplo') IS DISTINCT FROM 'S27-0001'
     OR (v_vp_soc ->> 'correlativo_consumido')::boolean IS DISTINCT FROM false
     OR (v_vp_inq ->> 'ejemplo') IS DISTINCT FROM 'I27-0001'
     OR (v_vp_inq ->> 'correlativo_consumido')::boolean IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'POSTFLIGHT FALLIDO: vistas previas inesperadas (SOC=%, INQ=%).', v_vp_soc, v_vp_inq
      USING ERRCODE = '22023';
  END IF;

  IF (SELECT count(*) FROM fin006_privado.documentos_emitidos WHERE ejercicio = 2027) <> 0 THEN
    RAISE EXCEPTION 'POSTFLIGHT FALLIDO: existen documentos emitidos en 2027 tras la preparación.'
      USING ERRCODE = '22023';
  END IF;

  IF coalesce((SELECT ct.ultimo_correlativo FROM fin006_privado.contadores ct WHERE ct.ejercicio = 2027 AND ct.serie = 'SOC'), 0) <> 0
     OR coalesce((SELECT ct.ultimo_correlativo FROM fin006_privado.contadores ct WHERE ct.ejercicio = 2027 AND ct.serie = 'INQ'), 0) <> 0 THEN
    RAISE EXCEPTION 'POSTFLIGHT FALLIDO: los contadores 2027 no permanecen en 0.'
      USING ERRCODE = '22023';
  END IF;

  IF (SELECT c.habilitado FROM fin006_privado.control c WHERE c.singleton) IS DISTINCT FROM false
     OR (SELECT c.fase FROM fin0041_privado.control c LIMIT 1) IS DISTINCT FROM 'INSTALADO'
     OR (SELECT c.habilitado FROM fin005_privado.control c LIMIT 1) IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'POSTFLIGHT FALLIDO: los módulos protegidos (FIN-004.1/FIN-005/FIN-006) cambiaron de estado.'
      USING ERRCODE = '22023';
  END IF;
END
$$;

SELECT public.rpc_numeracion_documental('panel') AS postflight_panel;

COMMIT;

-- =============================================================================
-- ACTIVACIÓN CONTROLADA (NO EJECUTAR HASTA 01/01/2027 LIMA Y APROBACIÓN EXPRESA)
-- =============================================================================
-- SELECT public.rpc_numeracion_documental(
--   'toggle_control',
--   jsonb_build_object(
--     'habilitado', true,
--     'regla_ejercicio', 'FECHA_EMISION_SERVIDOR',
--     'motivo', 'Activación autorizada por propietario — primer cobro ejercicio 2027'
--   )
-- );

-- =============================================================================
-- PLANTILLA TRANSICIÓN ANUAL 2028 (PREPARAR EN DICIEMBRE 2027)
-- =============================================================================
-- SOCIO 2028:     ejercicio=2028, serie='SOC', alcance='SOCIO',     prefijo='S28', separador='-', incluir_ejercicio=false, ancho=4, correlativo_inicial=1, vigencia_desde='2028-01-01', vigencia_hasta='2028-12-31' -> S28-0001
-- INQUILINO 2028: ejercicio=2028, serie='INQ', alcance='INQUILINO', prefijo='I28', separador='-', incluir_ejercicio=false, ancho=4, correlativo_inicial=1, vigencia_desde='2028-01-01', vigencia_hasta='2028-12-31' -> I28-0001
