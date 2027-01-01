-- =============================================================================
-- Migración 00114 — FIN-006-ACT-2027 Adenda Vinculante 01
-- Exclusividad de series SOCIO (S27) e INQUILINO (I27) en recaudación
-- Cooperativa Primero de Mayo · SistemaCooperativa
-- -----------------------------------------------------------------------------
-- Principios:
--   1. Migración incremental: NO modifica la migración 00113 ni filas existentes.
--   2. NO altera fin006_privado.control.habilitado (permanece false por defecto).
--   3. NO modifica rpc_procesar_pago, rpc_buscar_recibos ni rpc_capacidades_sistema.
--   4. Determina la serie documental EXCLUSIVAMENTE por identidad del titular:
--      socio_id válido -> SOCIO; inquilino_id válido -> INQUILINO;
--      ambos presentes o ambos ausentes -> rechazo explícito (ERRCODE 22023).
--   5. No autoriza MIXTO ni COMUN en recaudación ni como fallback.
--   6. Permite ampliación natural del correlativo más allá de 9999 (sin truncar
--      ni reiniciar) hasta el techo absoluto de seguridad de 9 dígitos (999999999).
--   7. Remediación R2 (H1–H4):
--      * H1: REVOKE EXECUTE/USAGE directo en fin006_privado a PUBLIC/anon/authenticated.
--      * H2: primera_activacion_at distingue instalación pasiva, activa y suspendida
--        post-activación (bloquea nuevos cobros indocumentados tras suspender).
--      * H3: regla única FECHA_EMISION_SERVIDOR (America/Lima) y fecha mínima 2027-01-01.
--      * H4: detecta cobros 2027+ sin documento antes de activar y serializa guardar_serie.
-- =============================================================================

BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

-- -----------------------------------------------------------------------------
-- 0. Estado persistente (H2) y regla única de ejercicio (H3)
-- -----------------------------------------------------------------------------
ALTER TABLE fin006_privado.control
  ADD COLUMN IF NOT EXISTS primera_activacion_at timestamptz;

UPDATE fin006_privado.control
SET regla_ejercicio = 'FECHA_EMISION_SERVIDOR'
WHERE singleton AND regla_ejercicio <> 'FECHA_EMISION_SERVIDOR';

DO $$
DECLARE
  v_con text;
BEGIN
  FOR v_con IN
    SELECT con.conname
    FROM pg_constraint con
    WHERE con.conrelid = 'fin006_privado.control'::regclass
      AND con.contype = 'c'
      AND pg_get_constraintdef(con.oid) LIKE '%regla_ejercicio%'
  LOOP
    EXECUTE format('ALTER TABLE fin006_privado.control DROP CONSTRAINT %I', v_con);
  END LOOP;
END
$$;

ALTER TABLE fin006_privado.control
  ADD CONSTRAINT control_regla_ejercicio_check
  CHECK (regla_ejercicio = 'FECHA_EMISION_SERVIDOR');

-- -----------------------------------------------------------------------------
-- 0b. Regla única FECHA_EMISION_SERVIDOR en resolver_ejercicio_lima (H3)
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION fin006_privado.resolver_ejercicio_lima(
  p_emision    timestamptz,
  p_fecha_pago timestamptz,
  p_regla      text
)
RETURNS integer
LANGUAGE plpgsql IMMUTABLE SET search_path = '' AS $$
BEGIN
  IF p_regla IS DISTINCT FROM 'FECHA_EMISION_SERVIDOR' THEN
    RAISE EXCEPTION 'Regla de ejercicio no permitida: %. Solo se admite FECHA_EMISION_SERVIDOR (H3).',
      coalesce(p_regla, 'NULL') USING ERRCODE = '22023';
  END IF;
  RETURN extract(year FROM (p_emision AT TIME ZONE 'America/Lima'))::integer;
END;
$$;

-- -----------------------------------------------------------------------------
-- 1. Alcance exclusivo por identidad del titular (ignora p_ids_montos)
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION fin006_privado.determinar_alcance_contexto(
  p_socio_id     bigint,
  p_inquilino_id bigint,
  p_ids_montos   bigint[]
)
RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF (p_socio_id IS NULL) = (p_inquilino_id IS NULL) THEN
    RAISE EXCEPTION 'Titular inválido para numeración documental: debe especificar exactamente uno de socio_id o inquilino_id.'
      USING ERRCODE = '22023';
  END IF;

  IF p_socio_id IS NOT NULL THEN
    RETURN 'SOCIO';
  END IF;

  RETURN 'INQUILINO';
END;
$$;

-- Delega en determinar_alcance_contexto para conservar regla única
CREATE OR REPLACE FUNCTION fin006_privado.determinar_alcance_pago(p_pago_id bigint)
RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_pago record;
BEGIN
  SELECT p.id, p.socio_id, p.inquilino_id
  INTO v_pago
  FROM public.pagos p
  WHERE p.id = p_pago_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Pago % no encontrado para determinar alcance documental.', p_pago_id
      USING ERRCODE = '22023';
  END IF;

  RETURN fin006_privado.determinar_alcance_contexto(v_pago.socio_id, v_pago.inquilino_id, NULL);
END;
$$;

-- -----------------------------------------------------------------------------
-- 2. Cobertura vigente: exclusivamente SOCIO e INQUILINO (sin COMUN ni MIXTO)
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION fin006_privado.cobertura_vigente(p_fecha date)
RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_ejercicio integer := extract(year FROM p_fecha)::integer;
  v_socio     boolean;
  v_inq       boolean;
BEGIN
  IF EXISTS (
    SELECT 1 FROM fin006_privado.series_config sc
    WHERE sc.ejercicio = v_ejercicio
      AND sc.estado = 'ACTIVA'
      AND sc.vigencia_desde <= p_fecha
      AND (sc.vigencia_hasta IS NULL OR sc.vigencia_hasta >= p_fecha)
      AND (
        sc.politica_rectificacion <> 'CONSERVAR_VINCULO'
        OR sc.alcance NOT IN ('SOCIO', 'INQUILINO')
      )
  ) THEN
    RETURN false;
  END IF;

  SELECT
    coalesce(bool_or(sc.alcance = 'SOCIO'), false),
    coalesce(bool_or(sc.alcance = 'INQUILINO'), false)
  INTO v_socio, v_inq
  FROM fin006_privado.series_config sc
  WHERE sc.ejercicio = v_ejercicio
    AND sc.estado = 'ACTIVA'
    AND sc.vigencia_desde <= p_fecha
    AND (sc.vigencia_hasta IS NULL OR sc.vigencia_hasta >= p_fecha)
    AND sc.politica_rectificacion = 'CONSERVAR_VINCULO';

  RETURN v_socio AND v_inq;
END;
$$;

-- -----------------------------------------------------------------------------
-- 3. Formateador con ampliación natural sobre el ancho base (hasta 9 dígitos)
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION fin006_privado.formatear_identificador(
  p_prefijo           text,
  p_separador         text,
  p_incluir_ejercicio boolean,
  p_ejercicio         integer,
  p_ancho             smallint,
  p_correlativo       bigint
)
RETURNS text
LANGUAGE plpgsql IMMUTABLE SET search_path = '' AS $$
DECLARE
  v_max_abs CONSTANT bigint := 999999999;
  v_num     text;
BEGIN
  IF p_prefijo IS NULL OR p_prefijo !~ '^[A-Z0-9]{1,12}$' THEN
    RAISE EXCEPTION 'Prefijo documental inválido: %.', p_prefijo USING ERRCODE = '22023';
  END IF;
  IF p_separador NOT IN ('-', '/', '') THEN
    RAISE EXCEPTION 'Separador documental inválido: %.', p_separador USING ERRCODE = '22023';
  END IF;
  IF p_ancho IS NULL OR p_ancho NOT BETWEEN 4 AND 9 THEN
    RAISE EXCEPTION 'Ancho de correlativo fuera de rango (4-9): %.', p_ancho USING ERRCODE = '22023';
  END IF;
  IF p_correlativo IS NULL OR p_correlativo < 1 THEN
    RAISE EXCEPTION 'Correlativo inválido: %.', p_correlativo USING ERRCODE = '22023';
  END IF;

  IF p_correlativo > v_max_abs THEN
    RAISE EXCEPTION 'Agotamiento de ancho documental: el correlativo % excede el máximo absoluto %.',
      p_correlativo, v_max_abs USING ERRCODE = '22023';
  END IF;

  -- Ampliación natural sin truncar ni reiniciar (ej. ancho 4: 9999 -> 10000)
  v_num := CASE
    WHEN length(p_correlativo::text) >= p_ancho THEN p_correlativo::text
    ELSE lpad(p_correlativo::text, p_ancho, '0')
  END;

  IF p_incluir_ejercicio THEN
    RETURN p_prefijo || p_separador || p_ejercicio::text || p_separador || v_num;
  END IF;
  RETURN p_prefijo || p_separador || v_num;
END;
$$;

-- -----------------------------------------------------------------------------
-- 4. Reserva preventiva sin fallback COMUN (mantiene orden de bloqueos R5B)
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION fin006_privado.reservar_correlativo_pago(
  p_socio_id     bigint,
  p_inquilino_id bigint,
  p_ids_montos   bigint[],
  p_fecha_pago   timestamptz,
  p_emision_at   timestamptz DEFAULT clock_timestamp()
)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_ctrl       record;
  v_alcance    text;
  v_ejercicio  integer;
  v_fecha_lima date;
  v_cfg        record;
  v_ultimo     bigint;
  v_siguiente  bigint;
  v_visible    text;
BEGIN
  -- Orden canónico R5B: lock global compartido ANTES de contadores
  PERFORM pg_advisory_xact_lock_shared(hashtext('fin006_series_global'));

  SELECT c.habilitado, c.regla_ejercicio, c.primera_activacion_at
  INTO v_ctrl
  FROM fin006_privado.control c
  WHERE c.singleton;

  IF NOT coalesce(v_ctrl.habilitado, false) THEN
    IF v_ctrl.primera_activacion_at IS NULL THEN
      RETURN NULL;
    END IF;
    RAISE EXCEPTION 'Recaudación temporalmente suspendida: la numeración documental FIN-006 se encuentra suspendida tras su activación. No se permiten nuevos cobros sin número documental hasta su reactivación autorizada.'
      USING ERRCODE = '22023';
  END IF;

  IF v_ctrl.regla_ejercicio IS DISTINCT FROM 'FECHA_EMISION_SERVIDOR' THEN
    RAISE EXCEPTION 'Regla de ejercicio no permitida: %. Solo se admite FECHA_EMISION_SERVIDOR.',
      coalesce(v_ctrl.regla_ejercicio, 'NULL') USING ERRCODE = '22023';
  END IF;

  v_ejercicio := fin006_privado.resolver_ejercicio_lima(p_emision_at, p_fecha_pago, v_ctrl.regla_ejercicio);
  v_fecha_lima := (p_emision_at AT TIME ZONE 'America/Lima')::date;

  IF v_fecha_lima < DATE '2027-01-01' THEN
    RAISE EXCEPTION 'La numeración documental FIN-006 solo rige desde el 01/01/2027 (America/Lima); fecha de emisión actual: %.',
      v_fecha_lima USING ERRCODE = '22023';
  END IF;

  v_alcance := fin006_privado.determinar_alcance_contexto(p_socio_id, p_inquilino_id, p_ids_montos);

  SELECT sc.*
  INTO v_cfg
  FROM fin006_privado.series_config sc
  WHERE sc.ejercicio = v_ejercicio
    AND sc.estado = 'ACTIVA'
    AND sc.vigencia_desde <= v_fecha_lima
    AND (sc.vigencia_hasta IS NULL OR sc.vigencia_hasta >= v_fecha_lima)
    AND sc.alcance = v_alcance
    AND sc.politica_rectificacion = 'CONSERVAR_VINCULO'
  ORDER BY sc.version DESC
  LIMIT 1;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'No existe serie documental ACTIVA y vigente para ejercicio %, alcance % en fecha %.',
      v_ejercicio, v_alcance, v_fecha_lima USING ERRCODE = '22023';
  END IF;

  INSERT INTO fin006_privado.contadores (ejercicio, serie, ultimo_correlativo, updated_at)
  VALUES (v_cfg.ejercicio, v_cfg.serie, 0, clock_timestamp())
  ON CONFLICT (ejercicio, serie) DO NOTHING;

  SELECT ct.ultimo_correlativo
  INTO v_ultimo
  FROM fin006_privado.contadores ct
  WHERE ct.ejercicio = v_cfg.ejercicio AND ct.serie = v_cfg.serie
  FOR UPDATE;

  v_siguiente := greatest(v_ultimo + 1, v_cfg.correlativo_inicial);
  v_visible := fin006_privado.formatear_identificador(
    v_cfg.prefijo, v_cfg.separador, v_cfg.incluir_ejercicio,
    v_cfg.ejercicio, v_cfg.ancho_correlativo, v_siguiente
  );

  UPDATE fin006_privado.contadores
  SET ultimo_correlativo = v_siguiente, updated_at = clock_timestamp()
  WHERE ejercicio = v_cfg.ejercicio AND serie = v_cfg.serie;

  RETURN jsonb_build_object(
    'documento_visible', v_visible,
    'ejercicio_documental', v_cfg.ejercicio,
    'serie_documental', v_cfg.serie,
    'correlativo', v_siguiente,
    'config_id', v_cfg.id,
    'config_version', v_cfg.version,
    'alcance_aplicado', v_alcance,
    'fecha_emision', p_emision_at,
    'ejercicio_regla', v_ctrl.regla_ejercicio
  );
END;
$$;

-- -----------------------------------------------------------------------------
-- 5. RPC administrativa: restringe guardar/activar a SOCIO e INQUILINO y
--    expone el techo absoluto de 9 dígitos con ampliación natural
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rpc_numeracion_documental(
  p_accion    text,
  p_datos     jsonb DEFAULT '{}'::jsonb,
  p_solicitud uuid  DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_actor      uuid := auth.uid();
  v_resp       jsonb;
  v_ctrl       record;
  v_ejercicio  integer;
  v_serie      text;
  v_alcance    text;
  v_prefijo    text;
  v_separador  text;
  v_inc_ej     boolean;
  v_ancho      smallint;
  v_inicial    bigint;
  v_vig_desde  date;
  v_vig_hasta  date;
  v_politica   text;
  v_motivo     text;
  v_ultimo     bigint;
  v_next_ver   integer;
  v_cfg_id     bigint;
  v_cfg        record;
  v_estado     text;
  v_habilitar  boolean;
  v_regla      text;
  v_pago_id    bigint;
  v_doc        record;
  v_preview    text;
  v_seq_rib    bigint;
  v_max_abs    CONSTANT bigint := 999999999;
BEGIN
  IF p_accion = 'consultar_pago' THEN
    IF NOT fin006_privado.es_operador_activo(v_actor) THEN
      RAISE EXCEPTION 'Acceso denegado: se requiere Administrador o Caja activo.' USING ERRCODE = '42501';
    END IF;
    v_pago_id := nullif(p_datos ->> 'pago_id', '')::bigint;
    IF v_pago_id IS NULL THEN
      RAISE EXCEPTION 'Debe indicar pago_id.' USING ERRCODE = '22023';
    END IF;
    SELECT d.pago_id, d.codigo_rib, d.ejercicio, d.serie, d.correlativo,
           d.identificador_visible, d.alcance_aplicado, d.fecha_pago,
           d.fecha_emision, d.estado, d.config_version
    INTO v_doc
    FROM fin006_privado.documentos_emitidos d
    WHERE d.pago_id = v_pago_id;
    IF NOT FOUND THEN
      RETURN jsonb_build_object('encontrado', false);
    END IF;
    RETURN jsonb_build_object('encontrado', true, 'documento', to_jsonb(v_doc));
  END IF;

  IF NOT fin006_privado.es_admin_activo(v_actor) THEN
    RAISE EXCEPTION 'Acceso denegado: acción exclusiva de Administrador activo.' USING ERRCODE = '42501';
  END IF;

  IF p_solicitud IS NOT NULL THEN
    PERFORM pg_advisory_xact_lock(hashtext('fin006_sol:' || p_solicitud::text));
    SELECT s.respuesta INTO v_resp
    FROM fin006_privado.solicitudes s
    WHERE s.id = p_solicitud AND s.actor = v_actor AND s.accion = p_accion;
    IF FOUND THEN
      RETURN v_resp;
    END IF;
  END IF;

  IF p_accion = 'panel' THEN
    SELECT c.* INTO v_ctrl FROM fin006_privado.control c WHERE c.singleton;
    SELECT last_value INTO v_seq_rib FROM public.seq_codigo_transaccion;
    RETURN jsonb_build_object(
      'habilitado', v_ctrl.habilitado,
      'instalada', true,
      'primera_activacion_at', v_ctrl.primera_activacion_at,
      'suspendida_post_activacion', (NOT v_ctrl.habilitado AND v_ctrl.primera_activacion_at IS NOT NULL),
      'preparada', EXISTS (SELECT 1 FROM fin006_privado.series_config sc WHERE sc.estado = 'ACTIVA'),
      'vigente_hoy', fin006_privado.cobertura_vigente(fin006_privado.fecha_actual_lima()),
      'habilitada_efectiva', v_ctrl.habilitado AND fin006_privado.cobertura_vigente(fin006_privado.fecha_actual_lima()),
      'regla_ejercicio', v_ctrl.regla_ejercicio,
      'revision', v_ctrl.revision,
      'updated_at', v_ctrl.updated_at,
      'fecha_lima', fin006_privado.fecha_actual_lima(),
      'ultimo_rib_seq_observado', v_seq_rib,
      'ejercicios', coalesce((
        SELECT jsonb_agg(DISTINCT sc.ejercicio ORDER BY sc.ejercicio DESC)
        FROM fin006_privado.series_config sc
      ), '[]'::jsonb),
      'series', coalesce((
        SELECT jsonb_agg(
          jsonb_build_object(
            'id', sc.id,
            'ejercicio', sc.ejercicio,
            'serie', sc.serie,
            'version', sc.version,
            'alcance', sc.alcance,
            'prefijo', sc.prefijo,
            'separador', sc.separador,
            'incluir_ejercicio', sc.incluir_ejercicio,
            'ancho_correlativo', sc.ancho_correlativo,
            'correlativo_inicial', sc.correlativo_inicial,
            'vigencia_desde', sc.vigencia_desde,
            'vigencia_hasta', sc.vigencia_hasta,
            'estado', sc.estado,
            'politica_rectificacion', sc.politica_rectificacion,
            'es_propuesta_referencial', sc.es_propuesta_referencial,
            'motivo', sc.motivo,
            'ultimo_correlativo', coalesce(ct.ultimo_correlativo, 0),
            'proximo_correlativo', greatest(coalesce(ct.ultimo_correlativo, 0) + 1, sc.correlativo_inicial),
            'ejemplo_proximo', CASE
              WHEN greatest(coalesce(ct.ultimo_correlativo, 0) + 1, sc.correlativo_inicial) <= v_max_abs
              THEN fin006_privado.formatear_identificador(
                sc.prefijo, sc.separador, sc.incluir_ejercicio, sc.ejercicio, sc.ancho_correlativo,
                greatest(coalesce(ct.ultimo_correlativo, 0) + 1, sc.correlativo_inicial)
              )
              ELSE 'ANCHO_AGOTADO'
            END,
            'tiene_emisiones', (coalesce(ct.ultimo_correlativo, 0) > 0),
            'created_at', sc.created_at
          ) ORDER BY sc.ejercicio DESC, sc.serie ASC, sc.version DESC
        )
        FROM fin006_privado.series_config sc
        LEFT JOIN fin006_privado.contadores ct
          ON ct.ejercicio = sc.ejercicio AND ct.serie = sc.serie
      ), '[]'::jsonb),
      'eventos', coalesce((
        SELECT jsonb_agg(to_jsonb(ev) ORDER BY ev.id DESC)
        FROM (SELECT e.id, e.entidad, e.registro, e.accion, e.detalle, e.evidencia, e.registrado_at
              FROM fin006_privado.eventos e ORDER BY e.id DESC LIMIT 30) ev
      ), '[]'::jsonb)
    );

  ELSIF p_accion = 'vista_previa' THEN
    v_ejercicio := coalesce(nullif(p_datos ->> 'ejercicio', '')::integer, 2027);
    v_prefijo := upper(btrim(coalesce(p_datos ->> 'prefijo', '')));
    v_separador := coalesce(p_datos ->> 'separador', '-');
    v_inc_ej := coalesce((p_datos ->> 'incluir_ejercicio')::boolean, true);
    v_ancho := coalesce(nullif(p_datos ->> 'ancho_correlativo', '')::smallint, 4);
    v_inicial := coalesce(nullif(p_datos ->> 'correlativo_inicial', '')::bigint, 1);
    v_preview := fin006_privado.formatear_identificador(
      v_prefijo, v_separador, v_inc_ej, v_ejercicio, v_ancho, v_inicial
    );
    RETURN jsonb_build_object(
      'ejemplo', v_preview,
      'correlativo_consumido', false,
      'maximo_correlativo', v_max_abs,
      'maximo_ancho_base', (power(10::numeric, v_ancho) - 1)::bigint
    );

  ELSIF p_accion = 'guardar_serie' THEN
    -- H4: Serializar guardado con cambios de estado y activación mediante lock global
    PERFORM pg_advisory_xact_lock(hashtext('fin006_series_global'));

    v_ejercicio := nullif(p_datos ->> 'ejercicio', '')::integer;
    v_serie := upper(btrim(coalesce(p_datos ->> 'serie', '')));
    v_alcance := upper(btrim(coalesce(p_datos ->> 'alcance', '')));
    v_prefijo := upper(btrim(coalesce(p_datos ->> 'prefijo', v_serie)));
    v_separador := coalesce(p_datos ->> 'separador', '-');
    v_inc_ej := coalesce((p_datos ->> 'incluir_ejercicio')::boolean, true);
    v_ancho := coalesce(nullif(p_datos ->> 'ancho_correlativo', '')::smallint, 4);
    v_inicial := coalesce(nullif(p_datos ->> 'correlativo_inicial', '')::bigint, 1);
    v_vig_desde := nullif(p_datos ->> 'vigencia_desde', '')::date;
    v_vig_hasta := nullif(p_datos ->> 'vigencia_hasta', '')::date;
    v_politica := upper(btrim(coalesce(p_datos ->> 'politica_rectificacion', 'CONSERVAR_VINCULO')));
    v_motivo := btrim(coalesce(p_datos ->> 'motivo', ''));

    IF v_ejercicio IS NULL OR v_ejercicio NOT BETWEEN 2026 AND 2100 THEN
      RAISE EXCEPTION 'Ejercicio inválido.' USING ERRCODE = '22023';
    END IF;
    IF v_serie !~ '^[A-Z0-9]{2,12}$' THEN
      RAISE EXCEPTION 'Serie inválida (solo A-Z y 0-9, 2 a 12 caracteres).' USING ERRCODE = '22023';
    END IF;
    IF v_alcance NOT IN ('SOCIO', 'INQUILINO') THEN
      RAISE EXCEPTION 'Alcance documental no autorizado en recaudación: %. Adenda 01 autoriza exclusivamente SOCIO e INQUILINO.',
        coalesce(nullif(v_alcance, ''), '(vacío)') USING ERRCODE = '22023';
    END IF;
    IF v_vig_desde IS NULL THEN
      RAISE EXCEPTION 'Debe indicar la fecha de inicio de vigencia.' USING ERRCODE = '22023';
    END IF;
    IF length(v_motivo) < 5 THEN
      RAISE EXCEPTION 'Debe indicar un motivo de al menos 5 caracteres.' USING ERRCODE = '22023';
    END IF;
    IF v_politica <> 'CONSERVAR_VINCULO' THEN
      RAISE EXCEPTION 'Política de rectificación no implementada: %. Solo se admite CONSERVAR_VINCULO.', v_politica
        USING ERRCODE = '22023';
    END IF;

    PERFORM fin006_privado.formatear_identificador(
      v_prefijo, v_separador, v_inc_ej, v_ejercicio, v_ancho, v_inicial
    );

    PERFORM fin006_privado.validar_compatibilidad_serie(
      NULL, v_ejercicio, v_serie, v_prefijo, v_separador, v_inc_ej, v_ancho, v_inicial
    );

    PERFORM pg_advisory_xact_lock(hashtext('fin006_cfg:' || v_ejercicio::text || ':' || v_serie));

    SELECT coalesce(ct.ultimo_correlativo, 0) INTO v_ultimo
    FROM fin006_privado.contadores ct
    WHERE ct.ejercicio = v_ejercicio AND ct.serie = v_serie;
    v_ultimo := coalesce(v_ultimo, 0);

    IF v_ultimo > 0 THEN
      SELECT sc.* INTO v_cfg
      FROM fin006_privado.series_config sc
      WHERE sc.ejercicio = v_ejercicio AND sc.serie = v_serie
      ORDER BY sc.version DESC LIMIT 1;

      IF v_inicial <= v_ultimo THEN
        RAISE EXCEPTION 'No se puede fijar correlativo inicial % porque ya se emitió hasta % en la serie %-%.' ,
          v_inicial, v_ultimo, v_serie, v_ejercicio USING ERRCODE = '22023';
      END IF;
      IF v_prefijo IS DISTINCT FROM v_cfg.prefijo
         OR v_separador IS DISTINCT FROM v_cfg.separador
         OR v_inc_ej IS DISTINCT FROM v_cfg.incluir_ejercicio THEN
        RAISE EXCEPTION 'No se puede alterar el formato base de una serie que ya tiene correlativos emitidos (%-%).' ,
          v_serie, v_ejercicio USING ERRCODE = '22023';
      END IF;
      IF v_ancho < v_cfg.ancho_correlativo THEN
        RAISE EXCEPTION 'No se puede reducir el ancho de correlativo de una serie ya utilizada.' USING ERRCODE = '22023';
      END IF;
    END IF;

    SELECT coalesce(max(sc.version), 0) + 1 INTO v_next_ver
    FROM fin006_privado.series_config sc
    WHERE sc.ejercicio = v_ejercicio AND sc.serie = v_serie;

    INSERT INTO fin006_privado.series_config (
      ejercicio, serie, version, alcance, prefijo, separador, incluir_ejercicio,
      ancho_correlativo, correlativo_inicial, vigencia_desde, vigencia_hasta,
      estado, politica_rectificacion, es_propuesta_referencial, motivo, created_by
    ) VALUES (
      v_ejercicio, v_serie, v_next_ver, v_alcance, v_prefijo, v_separador, v_inc_ej,
      v_ancho, v_inicial, v_vig_desde, v_vig_hasta,
      'BORRADOR', v_politica, false, v_motivo, v_actor
    )
    RETURNING id INTO v_cfg_id;

    INSERT INTO fin006_privado.eventos (entidad, registro, accion, detalle, evidencia, actor)
    VALUES (
      'SERIE_CONFIG', v_cfg_id, 'CREAR_VERSION',
      jsonb_build_object('ejercicio', v_ejercicio, 'serie', v_serie, 'version', v_next_ver, 'alcance', v_alcance),
      v_motivo, v_actor
    );

    v_resp := jsonb_build_object('id', v_cfg_id, 'ejercicio', v_ejercicio, 'serie', v_serie, 'version', v_next_ver, 'estado', 'BORRADOR');

  ELSIF p_accion = 'cambiar_estado_serie' THEN
    v_cfg_id := nullif(p_datos ->> 'id', '')::bigint;
    v_estado := upper(btrim(coalesce(p_datos ->> 'estado', '')));
    v_motivo := btrim(coalesce(p_datos ->> 'motivo', ''));

    IF v_cfg_id IS NULL OR v_estado NOT IN ('ACTIVA', 'INACTIVA', 'ARCHIVADA') THEN
      RAISE EXCEPTION 'Parámetros inválidos para cambio de estado.' USING ERRCODE = '22023';
    END IF;
    IF length(v_motivo) < 5 THEN
      RAISE EXCEPTION 'Debe indicar un motivo de al menos 5 caracteres.' USING ERRCODE = '22023';
    END IF;

    -- R5B: Orden canónico de bloqueos: lock global EXCLUSIVO ANTES de bloqueos de fila
    PERFORM pg_advisory_xact_lock(hashtext('fin006_series_global'));

    SELECT sc.* INTO v_cfg FROM fin006_privado.series_config sc WHERE sc.id = v_cfg_id FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Configuración de serie no encontrada.' USING ERRCODE = '22023';
    END IF;

    IF v_estado = 'ACTIVA' THEN
      IF v_cfg.alcance NOT IN ('SOCIO', 'INQUILINO') THEN
        RAISE EXCEPTION 'No se puede activar una serie con alcance %; Adenda 01 autoriza exclusivamente SOCIO e INQUILINO.',
          v_cfg.alcance USING ERRCODE = '22023';
      END IF;
      IF v_cfg.politica_rectificacion <> 'CONSERVAR_VINCULO' THEN
        RAISE EXCEPTION 'No se puede activar una serie con política de rectificación no implementada (%).',
          v_cfg.politica_rectificacion USING ERRCODE = '22023';
      END IF;
      PERFORM fin006_privado.validar_compatibilidad_serie(
        v_cfg.id, v_cfg.ejercicio, v_cfg.serie, v_cfg.prefijo,
        v_cfg.separador, v_cfg.incluir_ejercicio, v_cfg.ancho_correlativo, v_cfg.correlativo_inicial
      );
      UPDATE fin006_privado.series_config
      SET estado = 'INACTIVA'
      WHERE ejercicio = v_cfg.ejercicio
        AND (serie = v_cfg.serie OR alcance = v_cfg.alcance)
        AND estado = 'ACTIVA'
        AND id <> v_cfg.id;
    END IF;

    UPDATE fin006_privado.series_config SET estado = v_estado WHERE id = v_cfg.id;

    -- R5B: Impedir que una desactivación/archivo deje FIN-006 habilitado sin cobertura vigente
    IF v_estado IN ('INACTIVA', 'ARCHIVADA') AND fin006_privado.habilitado() THEN
      IF NOT fin006_privado.cobertura_vigente(fin006_privado.fecha_actual_lima()) THEN
        RAISE EXCEPTION 'No se puede pasar la serie %-% a % mientras FIN-006 está habilitado sin cobertura vigente alternativa. Suspenda FIN-006 primero.',
          v_cfg.serie, v_cfg.ejercicio, v_estado USING ERRCODE = '22023';
      END IF;
    END IF;

    INSERT INTO fin006_privado.eventos (entidad, registro, accion, detalle, evidencia, actor)
    VALUES (
      'SERIE_CONFIG', v_cfg.id, 'CAMBIAR_ESTADO',
      jsonb_build_object('ejercicio', v_cfg.ejercicio, 'serie', v_cfg.serie, 'version', v_cfg.version, 'anterior', v_cfg.estado, 'nuevo', v_estado),
      v_motivo, v_actor
    );

    v_resp := jsonb_build_object('id', v_cfg.id, 'estado', v_estado);

  ELSIF p_accion = 'toggle_control' THEN
    v_habilitar := (p_datos ->> 'habilitado')::boolean;
    v_regla := coalesce(nullif(upper(btrim(coalesce(p_datos ->> 'regla_ejercicio', ''))), ''), 'FECHA_EMISION_SERVIDOR');
    v_motivo := btrim(coalesce(p_datos ->> 'motivo', ''));

    IF v_habilitar IS NULL OR length(v_motivo) < 5 THEN
      RAISE EXCEPTION 'Debe indicar estado y motivo (mínimo 5 caracteres).' USING ERRCODE = '22023';
    END IF;
    IF v_regla <> 'FECHA_EMISION_SERVIDOR' THEN
      RAISE EXCEPTION 'Regla de ejercicio no permitida: %. Solo se admite FECHA_EMISION_SERVIDOR (H3).', v_regla
        USING ERRCODE = '22023';
    END IF;
    -- R5B: Lock global EXCLUSIVO antes de evaluar cobertura y actualizar control
    PERFORM pg_advisory_xact_lock(hashtext('fin006_series_global'));

    IF v_habilitar IS TRUE THEN
      IF fin006_privado.fecha_actual_lima() < DATE '2027-01-01' THEN
        RAISE EXCEPTION 'No se puede activar FIN-006 antes del 01/01/2027 (America/Lima); fecha servidor actual: %.',
          fin006_privado.fecha_actual_lima() USING ERRCODE = '22023';
      END IF;
      IF NOT fin006_privado.cobertura_vigente(fin006_privado.fecha_actual_lima()) THEN
        RAISE EXCEPTION 'No se puede activar FIN-006 en fecha % (America/Lima): se requieren series ACTIVAS vigentes para SOCIO e INQUILINO con política CONSERVAR_VINCULO (Adenda 01).',
          fin006_privado.fecha_actual_lima() USING ERRCODE = '22023';
      END IF;
      IF EXISTS (
        SELECT 1
        FROM public.pagos p
        LEFT JOIN fin006_privado.documentos_emitidos d ON d.pago_id = p.id
        WHERE p.deleted_at IS NULL
          AND (p.created_at AT TIME ZONE 'America/Lima')::date >= DATE '2027-01-01'
          AND d.id IS NULL
      ) THEN
        RAISE EXCEPTION 'Activación detenida: existen cobros del ejercicio 2027 sin numeración documental. Eleve el caso a Dirección Técnica; no renumerar automáticamente.'
          USING ERRCODE = '22023';
      END IF;
    END IF;

    UPDATE fin006_privado.control
    SET habilitado = v_habilitar,
        regla_ejercicio = 'FECHA_EMISION_SERVIDOR',
        primera_activacion_at = CASE WHEN v_habilitar IS TRUE THEN coalesce(primera_activacion_at, clock_timestamp()) ELSE primera_activacion_at END,
        revision = revision + 1,
        updated_at = clock_timestamp(),
        updated_by = v_actor
    WHERE singleton;

    INSERT INTO fin006_privado.eventos (entidad, accion, detalle, evidencia, actor)
    VALUES (
      'CONTROL', CASE WHEN v_habilitar THEN 'ACTIVAR' ELSE 'DESACTIVAR' END,
      jsonb_build_object('habilitado', v_habilitar, 'regla_ejercicio', v_regla),
      v_motivo, v_actor
    );

    v_resp := jsonb_build_object('habilitado', v_habilitar, 'regla_ejercicio', v_regla);

  ELSE
    RAISE EXCEPTION 'Acción desconocida: %.', p_accion USING ERRCODE = '22023';
  END IF;

  IF p_solicitud IS NOT NULL THEN
    INSERT INTO fin006_privado.solicitudes (id, actor, accion, datos, respuesta)
    VALUES (p_solicitud, v_actor, p_accion, coalesce(p_datos, '{}'::jsonb), v_resp)
    ON CONFLICT (id) DO NOTHING;
  END IF;

  RETURN v_resp;
END;
$$;

REVOKE ALL ON FUNCTION public.rpc_numeracion_documental(text, jsonb, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_numeracion_documental(text, jsonb, uuid) TO authenticated;

-- H1: Restringir ejecución directa y USAGE en el esquema interno fin006_privado
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA fin006_privado FROM PUBLIC, anon, authenticated;
REVOKE USAGE ON SCHEMA fin006_privado FROM PUBLIC, anon, authenticated;
ALTER DEFAULT PRIVILEGES IN SCHEMA fin006_privado REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC, anon, authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;
