-- =============================================================================
-- Migración 00113 — FIN-006 Numeración Documental por Ejercicio y Serie
-- Cooperativa Primero de Mayo · SistemaCooperativa
-- -----------------------------------------------------------------------------
-- Principios:
--   1. NO modifica columnas ni datos de public.pagos, pagos_id_seq ni
--      seq_codigo_transaccion. Conserva intactos todos los códigos RIB-.
--   2. La nueva capacidad documental vive en fin006_privado y permanece
--      DESHABILITADA por defecto (control.habilitado = false).
--   3. Mientras permanezca deshabilitada, rpc_procesar_pago, rpc_buscar_recibos
--      y los demás módulos mantienen el comportamiento productivo vigente.
--   4. No incorpora INT, REC, Bóveda ni Fondo Santa Rosa a las nuevas series.
--   5. Validación explícita de desbordamiento de ancho (nunca trunca con lpad).
-- =============================================================================

BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

-- -----------------------------------------------------------------------------
-- 1. Esquema privado y tablas base
-- -----------------------------------------------------------------------------
CREATE SCHEMA IF NOT EXISTS fin006_privado;
REVOKE ALL ON SCHEMA fin006_privado FROM PUBLIC, anon, authenticated;
GRANT USAGE ON SCHEMA fin006_privado TO authenticated;

CREATE TABLE IF NOT EXISTS fin006_privado.control (
  singleton       boolean PRIMARY KEY CHECK (singleton),
  habilitado      boolean NOT NULL DEFAULT false,
  regla_ejercicio text    NOT NULL DEFAULT 'FECHA_EMISION_SERVIDOR'
    CHECK (regla_ejercicio IN ('FECHA_EMISION_SERVIDOR', 'FECHA_PAGO')),
  revision        bigint  NOT NULL DEFAULT 0,
  updated_at      timestamptz NOT NULL DEFAULT statement_timestamp(),
  updated_by      uuid REFERENCES auth.users(id)
);
INSERT INTO fin006_privado.control (singleton, habilitado)
VALUES (true, false)
ON CONFLICT (singleton) DO NOTHING;

CREATE TABLE IF NOT EXISTS fin006_privado.series_config (
  id                     bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  ejercicio              integer  NOT NULL CHECK (ejercicio BETWEEN 2026 AND 2100),
  serie                  text     NOT NULL CHECK (serie ~ '^[A-Z0-9]{2,12}$'),
  version                integer  NOT NULL DEFAULT 1 CHECK (version >= 1),
  alcance                text     NOT NULL CHECK (alcance IN ('COMUN', 'SOCIO', 'INQUILINO', 'MIXTO')),
  prefijo                text     NOT NULL CHECK (prefijo ~ '^[A-Z0-9]{1,12}$'),
  separador              text     NOT NULL DEFAULT '-' CHECK (separador IN ('-', '/', '')),
  incluir_ejercicio      boolean  NOT NULL DEFAULT true,
  ancho_correlativo      smallint NOT NULL DEFAULT 6 CHECK (ancho_correlativo BETWEEN 4 AND 9),
  correlativo_inicial    bigint   NOT NULL DEFAULT 1 CHECK (correlativo_inicial >= 1),
  vigencia_desde         date     NOT NULL,
  vigencia_hasta         date     CHECK (vigencia_hasta IS NULL OR vigencia_hasta >= vigencia_desde),
  estado                 text     NOT NULL DEFAULT 'BORRADOR'
    CHECK (estado IN ('BORRADOR', 'ACTIVA', 'INACTIVA', 'ARCHIVADA')),
  politica_rectificacion text     NOT NULL DEFAULT 'CONSERVAR_VINCULO'
    CHECK (politica_rectificacion IN ('CONSERVAR_VINCULO')),
  es_propuesta_referencial boolean NOT NULL DEFAULT false,
  motivo                 text     NOT NULL CHECK (length(btrim(motivo)) >= 5),
  created_by             uuid     REFERENCES auth.users(id),
  created_at             timestamptz NOT NULL DEFAULT statement_timestamp(),
  UNIQUE (ejercicio, serie, version)
);

CREATE UNIQUE INDEX IF NOT EXISTS fin006_serie_activa_unica
  ON fin006_privado.series_config (ejercicio, serie)
  WHERE estado = 'ACTIVA';

CREATE UNIQUE INDEX IF NOT EXISTS fin006_alcance_activo_unico
  ON fin006_privado.series_config (ejercicio, alcance)
  WHERE estado = 'ACTIVA';

CREATE TABLE IF NOT EXISTS fin006_privado.contadores (
  ejercicio          integer NOT NULL CHECK (ejercicio BETWEEN 2026 AND 2100),
  serie              text    NOT NULL CHECK (serie ~ '^[A-Z0-9]{2,12}$'),
  ultimo_correlativo bigint  NOT NULL DEFAULT 0 CHECK (ultimo_correlativo >= 0),
  updated_at         timestamptz NOT NULL DEFAULT statement_timestamp(),
  PRIMARY KEY (ejercicio, serie)
);

CREATE TABLE IF NOT EXISTS fin006_privado.documentos_emitidos (
  id                    bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  pago_id               bigint  NOT NULL UNIQUE REFERENCES public.pagos(id) ON DELETE RESTRICT,
  codigo_rib            text    NOT NULL,
  ejercicio             integer NOT NULL CHECK (ejercicio BETWEEN 2026 AND 2100),
  serie                 text    NOT NULL,
  correlativo           bigint  NOT NULL CHECK (correlativo >= 1),
  identificador_visible text    NOT NULL UNIQUE,
  config_id             bigint  NOT NULL REFERENCES fin006_privado.series_config(id) ON DELETE RESTRICT,
  config_version        integer NOT NULL CHECK (config_version >= 1),
  alcance_aplicado      text    NOT NULL CHECK (alcance_aplicado IN ('COMUN', 'SOCIO', 'INQUILINO', 'MIXTO')),
  fecha_pago            timestamptz NOT NULL,
  fecha_emision         timestamptz NOT NULL,
  fecha_registro        timestamptz NOT NULL,
  fecha_inicio_tx       timestamptz NOT NULL,
  ejercicio_regla       text    NOT NULL CHECK (ejercicio_regla IN ('FECHA_EMISION_SERVIDOR', 'FECHA_PAGO')),
  estado                text    NOT NULL DEFAULT 'EMITIDO' CHECK (estado IN ('EMITIDO', 'ANULADO', 'RECTIFICADO')),
  responsable           uuid    NOT NULL REFERENCES auth.users(id),
  motivo_estado         text,
  updated_at            timestamptz NOT NULL DEFAULT statement_timestamp(),
  UNIQUE (ejercicio, serie, correlativo)
);

CREATE INDEX IF NOT EXISTS fin006_doc_ejercicio_serie_idx
  ON fin006_privado.documentos_emitidos (ejercicio, serie, correlativo DESC);

CREATE TABLE IF NOT EXISTS fin006_privado.eventos (
  id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  entidad       text   NOT NULL,
  registro      bigint,
  accion        text   NOT NULL,
  detalle       jsonb  NOT NULL DEFAULT '{}'::jsonb,
  evidencia     text   NOT NULL,
  actor         uuid   REFERENCES auth.users(id),
  registrado_at timestamptz NOT NULL DEFAULT statement_timestamp()
);

CREATE TABLE IF NOT EXISTS fin006_privado.solicitudes (
  id        uuid PRIMARY KEY,
  actor     uuid NOT NULL REFERENCES auth.users(id),
  accion    text NOT NULL,
  datos     jsonb NOT NULL,
  respuesta jsonb NOT NULL,
  creado_at timestamptz NOT NULL DEFAULT statement_timestamp()
);

ALTER TABLE fin006_privado.control ENABLE ROW LEVEL SECURITY;
ALTER TABLE fin006_privado.series_config ENABLE ROW LEVEL SECURITY;
ALTER TABLE fin006_privado.contadores ENABLE ROW LEVEL SECURITY;
ALTER TABLE fin006_privado.documentos_emitidos ENABLE ROW LEVEL SECURITY;
ALTER TABLE fin006_privado.eventos ENABLE ROW LEVEL SECURITY;
ALTER TABLE fin006_privado.solicitudes ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON ALL TABLES IN SCHEMA fin006_privado FROM PUBLIC, anon, authenticated;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA fin006_privado FROM PUBLIC, anon, authenticated;

-- Borradores referenciales 2027 (NO activos, pendientes de decisión administrativa)
INSERT INTO fin006_privado.series_config (
  ejercicio, serie, version, alcance, prefijo, separador, incluir_ejercicio,
  ancho_correlativo, correlativo_inicial, vigencia_desde, estado,
  politica_rectificacion, es_propuesta_referencial, motivo
) VALUES
  (
    2027, 'SOC', 1, 'SOCIO', 'SOC', '-', true, 6, 1, DATE '2027-01-01', 'BORRADOR',
    'CONSERVAR_VINCULO', true,
    'Propuesta referencial inicial SOC-2027-000001 pendiente de aprobación administrativa.'
  ),
  (
    2027, 'INQ', 1, 'INQUILINO', 'INQ', '-', true, 6, 1, DATE '2027-01-01', 'BORRADOR',
    'CONSERVAR_VINCULO', true,
    'Propuesta referencial inicial INQ-2027-000001 pendiente de aprobación administrativa.'
  )
ON CONFLICT (ejercicio, serie, version) DO NOTHING;

-- -----------------------------------------------------------------------------
-- 2. Funciones auxiliares internas
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION fin006_privado.es_admin_activo(p_uid uuid)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT p_uid IS NOT NULL AND EXISTS (
    SELECT 1 FROM public.perfiles p
    WHERE p.id = p_uid AND p.activo IS TRUE AND p.rol::text = 'Administrador'
  );
$$;

CREATE OR REPLACE FUNCTION fin006_privado.es_operador_activo(p_uid uuid)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT p_uid IS NOT NULL AND EXISTS (
    SELECT 1 FROM public.perfiles p
    WHERE p.id = p_uid AND p.activo IS TRUE AND p.rol::text IN ('Administrador', 'Caja')
  );
$$;

CREATE OR REPLACE FUNCTION fin006_privado.habilitado()
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT coalesce((SELECT c.habilitado FROM fin006_privado.control c WHERE c.singleton), false);
$$;

CREATE OR REPLACE FUNCTION fin006_privado.fecha_actual_lima()
RETURNS date
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT (clock_timestamp() AT TIME ZONE 'America/Lima')::date;
$$;

CREATE OR REPLACE FUNCTION fin006_privado.encabezado_visible(
  p_prefijo           text,
  p_separador         text,
  p_incluir_ejercicio boolean,
  p_ejercicio         integer
)
RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
  SELECT CASE
    WHEN p_incluir_ejercicio THEN p_prefijo || p_separador || p_ejercicio::text || p_separador
    ELSE p_prefijo || p_separador
  END;
$$;

CREATE OR REPLACE FUNCTION fin006_privado.cobertura_vigente(p_fecha date)
RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_ejercicio integer := extract(year FROM p_fecha)::integer;
  v_comun     boolean;
  v_socio     boolean;
  v_inq       boolean;
  v_mixto     boolean;
BEGIN
  IF EXISTS (
    SELECT 1 FROM fin006_privado.series_config sc
    WHERE sc.ejercicio = v_ejercicio
      AND sc.estado = 'ACTIVA'
      AND sc.vigencia_desde <= p_fecha
      AND (sc.vigencia_hasta IS NULL OR sc.vigencia_hasta >= p_fecha)
      AND sc.politica_rectificacion <> 'CONSERVAR_VINCULO'
  ) THEN
    RETURN false;
  END IF;

  SELECT
    coalesce(bool_or(sc.alcance = 'COMUN'), false),
    coalesce(bool_or(sc.alcance = 'SOCIO'), false),
    coalesce(bool_or(sc.alcance = 'INQUILINO'), false),
    coalesce(bool_or(sc.alcance = 'MIXTO'), false)
  INTO v_comun, v_socio, v_inq, v_mixto
  FROM fin006_privado.series_config sc
  WHERE sc.ejercicio = v_ejercicio
    AND sc.estado = 'ACTIVA'
    AND sc.vigencia_desde <= p_fecha
    AND (sc.vigencia_hasta IS NULL OR sc.vigencia_hasta >= p_fecha)
    AND sc.politica_rectificacion = 'CONSERVAR_VINCULO';

  RETURN v_comun OR (v_socio AND v_inq AND v_mixto);
END;
$$;

-- Valida compatibilidad de espacios de numeración para impedir colisiones y ambigüedades (R1 / H-01)
CREATE OR REPLACE FUNCTION fin006_privado.validar_compatibilidad_serie(
  p_id                bigint,
  p_ejercicio         integer,
  p_serie             text,
  p_prefijo           text,
  p_separador         text,
  p_incluir_ejercicio boolean,
  p_ancho             smallint,
  p_correlativo_ini   bigint
)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_cabeza      text;
  v_cabeza_norm text;
  v_conflicto   record;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('fin006_series_global'));

  v_cabeza := fin006_privado.encabezado_visible(p_prefijo, p_separador, p_incluir_ejercicio, p_ejercicio);
  v_cabeza_norm := regexp_replace(v_cabeza, '[-/]', '', 'g');

  SELECT sc.id, sc.ejercicio, sc.serie, sc.version, sc.prefijo, sc.separador, sc.incluir_ejercicio, sc.estado
  INTO v_conflicto
  FROM fin006_privado.series_config sc
  WHERE sc.estado <> 'ARCHIVADA'
    AND (p_id IS NULL OR sc.id <> p_id)
    AND (sc.ejercicio <> p_ejercicio OR sc.serie <> p_serie)
    AND (
      -- Mismo encabezado exacto (cubre prefijos duplicados en mismo ejercicio o sin año)
      fin006_privado.encabezado_visible(sc.prefijo, sc.separador, sc.incluir_ejercicio, sc.ejercicio) = v_cabeza
      -- Mismo prefijo cuando alguna serie omite el ejercicio (ambigüedad interanual)
      OR (sc.prefijo = p_prefijo AND (NOT p_incluir_ejercicio OR NOT sc.incluir_ejercicio))
      -- Colisión normalizada (ej. separadores distintos o sin separador)
      OR regexp_replace(
           fin006_privado.encabezado_visible(sc.prefijo, sc.separador, sc.incluir_ejercicio, sc.ejercicio),
           '[-/]', '', 'g'
         ) = v_cabeza_norm
      -- Solapamiento sin separador (ej. SOC2027 vs SOC + 2027)
      OR (
        (p_separador = '' OR sc.separador = '')
        AND (
          fin006_privado.encabezado_visible(sc.prefijo, sc.separador, sc.incluir_ejercicio, sc.ejercicio) LIKE v_cabeza || '%'
          OR v_cabeza LIKE fin006_privado.encabezado_visible(sc.prefijo, sc.separador, sc.incluir_ejercicio, sc.ejercicio) || '%'
        )
      )
    )
  LIMIT 1;

  IF FOUND THEN
    RAISE EXCEPTION 'Conflicto de numeración documental: la serie %-% (prefijo "%") colisiona con %-% v% (estado %, prefijo "%").',
      p_serie, p_ejercicio, v_cabeza,
      v_conflicto.serie, v_conflicto.ejercicio, v_conflicto.version, v_conflicto.estado,
      fin006_privado.encabezado_visible(v_conflicto.prefijo, v_conflicto.separador, v_conflicto.incluir_ejercicio, v_conflicto.ejercicio)
      USING ERRCODE = '22023';
  END IF;

  -- Validar contra documentos históricos ya emitidos de otra (ejercicio, serie)
  IF EXISTS (
    SELECT 1
    FROM fin006_privado.documentos_emitidos d
    WHERE (d.ejercicio <> p_ejercicio OR d.serie <> p_serie)
      AND d.identificador_visible LIKE v_cabeza || '%'
  ) THEN
    RAISE EXCEPTION 'Conflicto con documentos históricos emitidos: el encabezado "%" ya existe en otra serie.', v_cabeza
      USING ERRCODE = '22023';
  END IF;
END;
$$;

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
  v_max bigint;
  v_num text;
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

  v_max := (power(10::numeric, p_ancho) - 1)::bigint;
  IF p_correlativo > v_max THEN
    RAISE EXCEPTION 'Agotamiento de ancho documental: el correlativo % excede el máximo % para ancho %.',
      p_correlativo, v_max, p_ancho USING ERRCODE = '22023';
  END IF;

  v_num := lpad(p_correlativo::text, p_ancho, '0');
  IF p_incluir_ejercicio THEN
    RETURN p_prefijo || p_separador || p_ejercicio::text || p_separador || v_num;
  END IF;
  RETURN p_prefijo || p_separador || v_num;
END;
$$;

CREATE OR REPLACE FUNCTION fin006_privado.resolver_ejercicio_lima(
  p_emision    timestamptz,
  p_fecha_pago timestamptz,
  p_regla      text
)
RETURNS integer
LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
  SELECT extract(year FROM (
    CASE WHEN p_regla = 'FECHA_PAGO' THEN p_fecha_pago ELSE p_emision END
  ) AT TIME ZONE 'America/Lima')::integer;
$$;

-- Lógica única de alcance operativo (reutilizada antes y después de insertar public.pagos)
CREATE OR REPLACE FUNCTION fin006_privado.determinar_alcance_contexto(
  p_socio_id     bigint,
  p_inquilino_id bigint,
  p_ids_montos   bigint[]
)
RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_cnt_socio integer := 0;
  v_cnt_inq   integer := 0;
  v_cnt_alm   integer := 0;
BEGIN
  IF p_ids_montos IS NOT NULL AND array_length(p_ids_montos, 1) > 0 THEN
    SELECT
      count(*) FILTER (WHERE m.socio_id IS NOT NULL AND nullif(to_jsonb(m) ->> 'inquilino_id', '') IS NULL),
      count(*) FILTER (WHERE nullif(to_jsonb(m) ->> 'inquilino_id', '') IS NOT NULL AND m.socio_id IS NULL),
      count(*) FILTER (WHERE pu.tipo_espacio = 'Almacen')
    INTO v_cnt_socio, v_cnt_inq, v_cnt_alm
    FROM public.montos_por_cobrar m
    LEFT JOIN public.puestos pu ON pu.id = m.puesto_id
    WHERE m.id = ANY(p_ids_montos);
  END IF;

  IF (v_cnt_socio > 0 AND v_cnt_inq > 0) OR (p_socio_id IS NOT NULL AND v_cnt_inq > 0)
     OR (p_inquilino_id IS NOT NULL AND v_cnt_socio > 0) THEN
    RETURN 'MIXTO';
  END IF;

  IF p_socio_id IS NOT NULL AND v_cnt_alm > 0 AND p_ids_montos IS NOT NULL THEN
    IF EXISTS (
      SELECT 1
      FROM public.montos_por_cobrar m
      LEFT JOIN public.puestos pu ON pu.id = m.puesto_id
      WHERE m.id = ANY(p_ids_montos)
        AND coalesce(pu.tipo_espacio, '') <> 'Almacen'
    ) THEN
      RETURN 'MIXTO';
    END IF;
  END IF;

  IF p_socio_id IS NOT NULL THEN
    RETURN 'SOCIO';
  END IF;
  IF p_inquilino_id IS NOT NULL THEN
    RETURN 'INQUILINO';
  END IF;
  RETURN 'COMUN';
END;
$$;

-- Delega en determinar_alcance_contexto para no duplicar reglas de negocio
CREATE OR REPLACE FUNCTION fin006_privado.determinar_alcance_pago(p_pago_id bigint)
RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_pago record;
  v_ids  bigint[];
BEGIN
  SELECT p.id, p.socio_id, p.inquilino_id
  INTO v_pago
  FROM public.pagos p
  WHERE p.id = p_pago_id;

  IF NOT FOUND THEN
    RETURN 'COMUN';
  END IF;

  SELECT coalesce(array_agg(dp.monto_id ORDER BY dp.monto_id ASC), '{}'::bigint[])
  INTO v_ids
  FROM public.detalle_pagos dp
  WHERE dp.pago_id = p_pago_id
    AND dp.deleted_at IS NULL
    AND dp.sustituido_por_version IS NULL;

  RETURN fin006_privado.determinar_alcance_contexto(v_pago.socio_id, v_pago.inquilino_id, v_ids);
END;
$$;

-- Trigger de inmutabilidad en documentos_emitidos
CREATE OR REPLACE FUNCTION fin006_privado.tg_documentos_inmutables()
RETURNS trigger
LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF NEW.pago_id IS DISTINCT FROM OLD.pago_id
     OR NEW.codigo_rib IS DISTINCT FROM OLD.codigo_rib
     OR NEW.ejercicio IS DISTINCT FROM OLD.ejercicio
     OR NEW.serie IS DISTINCT FROM OLD.serie
     OR NEW.correlativo IS DISTINCT FROM OLD.correlativo
     OR NEW.identificador_visible IS DISTINCT FROM OLD.identificador_visible
     OR NEW.fecha_emision IS DISTINCT FROM OLD.fecha_emision
     OR NEW.config_id IS DISTINCT FROM OLD.config_id
     OR NEW.config_version IS DISTINCT FROM OLD.config_version THEN
    RAISE EXCEPTION 'Los datos de identidad documental (%) son inmutables.', OLD.identificador_visible
      USING ERRCODE = '22023';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_fin006_documentos_inmutables ON fin006_privado.documentos_emitidos;
CREATE TRIGGER trg_fin006_documentos_inmutables
  BEFORE UPDATE ON fin006_privado.documentos_emitidos
  FOR EACH ROW EXECUTE FUNCTION fin006_privado.tg_documentos_inmutables();

-- R5A: Reserva preventiva y atómica ANTES de INSERT INTO public.pagos (evita consumir pagos_id_seq / seq_codigo_transaccion en rechazos previsibles)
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

  SELECT c.habilitado, c.regla_ejercicio
  INTO v_ctrl
  FROM fin006_privado.control c
  WHERE c.singleton;

  IF NOT coalesce(v_ctrl.habilitado, false) THEN
    RETURN NULL;
  END IF;

  v_ejercicio := fin006_privado.resolver_ejercicio_lima(p_emision_at, p_fecha_pago, v_ctrl.regla_ejercicio);
  v_fecha_lima := (
    CASE WHEN v_ctrl.regla_ejercicio = 'FECHA_PAGO' THEN p_fecha_pago ELSE p_emision_at END
  AT TIME ZONE 'America/Lima')::date;

  v_alcance := fin006_privado.determinar_alcance_contexto(p_socio_id, p_inquilino_id, p_ids_montos);

  SELECT sc.*
  INTO v_cfg
  FROM fin006_privado.series_config sc
  WHERE sc.ejercicio = v_ejercicio
    AND sc.estado = 'ACTIVA'
    AND sc.vigencia_desde <= v_fecha_lima
    AND (sc.vigencia_hasta IS NULL OR sc.vigencia_hasta >= v_fecha_lima)
    AND sc.alcance IN (v_alcance, 'COMUN')
    AND sc.politica_rectificacion = 'CONSERVAR_VINCULO'
  ORDER BY CASE WHEN sc.alcance = v_alcance THEN 0 ELSE 1 END, sc.version DESC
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

CREATE OR REPLACE FUNCTION fin006_privado.registrar_documento_reservado(
  p_pago_id    bigint,
  p_codigo_rib text,
  p_fecha_pago timestamptz,
  p_created_at timestamptz,
  p_actor      uuid,
  p_reserva    jsonb
)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_nuevo_id bigint;
BEGIN
  IF p_reserva IS NULL THEN
    RETURN NULL;
  END IF;

  INSERT INTO fin006_privado.documentos_emitidos (
    pago_id, codigo_rib, ejercicio, serie, correlativo, identificador_visible,
    config_id, config_version, alcance_aplicado,
    fecha_pago, fecha_emision, fecha_registro, fecha_inicio_tx,
    ejercicio_regla, estado, responsable
  ) VALUES (
    p_pago_id, p_codigo_rib,
    (p_reserva ->> 'ejercicio_documental')::integer,
    p_reserva ->> 'serie_documental',
    (p_reserva ->> 'correlativo')::bigint,
    p_reserva ->> 'documento_visible',
    (p_reserva ->> 'config_id')::bigint,
    (p_reserva ->> 'config_version')::integer,
    p_reserva ->> 'alcance_aplicado',
    p_fecha_pago,
    (p_reserva ->> 'fecha_emision')::timestamptz,
    p_created_at,
    transaction_timestamp(),
    p_reserva ->> 'ejercicio_regla',
    'EMITIDO',
    p_actor
  )
  RETURNING id INTO v_nuevo_id;

  INSERT INTO fin006_privado.eventos (entidad, registro, accion, detalle, evidencia, actor)
  VALUES (
    'DOCUMENTO', v_nuevo_id, 'EMITIR',
    jsonb_build_object(
      'pago_id', p_pago_id,
      'codigo_rib', p_codigo_rib,
      'identificador_visible', p_reserva ->> 'documento_visible',
      'ejercicio', (p_reserva ->> 'ejercicio_documental')::integer,
      'serie', p_reserva ->> 'serie_documental',
      'correlativo', (p_reserva ->> 'correlativo')::bigint,
      'alcance', p_reserva ->> 'alcance_aplicado',
      'config_version', (p_reserva ->> 'config_version')::integer
    ),
    'Emisión documental automática para pago ' || p_codigo_rib,
    p_actor
  );

  RETURN jsonb_build_object(
    'documento_visible', p_reserva ->> 'documento_visible',
    'ejercicio_documental', (p_reserva ->> 'ejercicio_documental')::integer,
    'serie_documental', p_reserva ->> 'serie_documental',
    'correlativo', (p_reserva ->> 'correlativo')::bigint,
    'estado_documental', 'EMITIDO',
    'reutilizado', false
  );
END;
$$;

-- Asignación atómica, concurrentemente segura e idempotente (reutiliza reservar + registrar)
CREATE OR REPLACE FUNCTION fin006_privado.asignar_documento_pago(
  p_pago_id    bigint,
  p_actor      uuid,
  p_emision_at timestamptz DEFAULT clock_timestamp()
)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_doc     record;
  v_pago    record;
  v_ids     bigint[];
  v_reserva jsonb;
BEGIN
  -- Idempotencia primero
  SELECT d.*
  INTO v_doc
  FROM fin006_privado.documentos_emitidos d
  WHERE d.pago_id = p_pago_id;

  IF FOUND THEN
    RETURN jsonb_build_object(
      'documento_visible', v_doc.identificador_visible,
      'ejercicio_documental', v_doc.ejercicio,
      'serie_documental', v_doc.serie,
      'correlativo', v_doc.correlativo,
      'estado_documental', v_doc.estado,
      'reutilizado', true
    );
  END IF;

  SELECT p.id, p.codigo_transaccion, p.socio_id, p.inquilino_id, p.fecha_pago, p.created_at
  INTO v_pago
  FROM public.pagos p
  WHERE p.id = p_pago_id;

  IF NOT FOUND THEN
    RETURN NULL;
  END IF;

  SELECT coalesce(array_agg(dp.monto_id ORDER BY dp.monto_id ASC), '{}'::bigint[])
  INTO v_ids
  FROM public.detalle_pagos dp
  WHERE dp.pago_id = p_pago_id
    AND dp.deleted_at IS NULL
    AND dp.sustituido_por_version IS NULL;

  v_reserva := fin006_privado.reservar_correlativo_pago(
    v_pago.socio_id, v_pago.inquilino_id, v_ids, v_pago.fecha_pago, p_emision_at
  );
  IF v_reserva IS NULL THEN
    RETURN NULL;
  END IF;

  RETURN fin006_privado.registrar_documento_reservado(
    v_pago.id, v_pago.codigo_transaccion, v_pago.fecha_pago, v_pago.created_at, p_actor, v_reserva
  );
END;
$$;

-- Trigger de sincronización de estado ante anulación / rectificación (nunca libera ni consume correlativo)
CREATE OR REPLACE FUNCTION fin006_privado.tg_sync_pago_estado()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_doc record;
BEGIN
  IF OLD.deleted_at IS NULL AND NEW.deleted_at IS NOT NULL THEN
    SELECT d.id, d.identificador_visible, d.estado
    INTO v_doc
    FROM fin006_privado.documentos_emitidos d
    WHERE d.pago_id = NEW.id
    FOR UPDATE;

    IF FOUND AND v_doc.estado <> 'ANULADO' THEN
      UPDATE fin006_privado.documentos_emitidos
      SET estado = 'ANULADO',
          motivo_estado = coalesce(nullif(btrim(NEW.motivo_anulacion), ''), 'Pago anulado'),
          updated_at = clock_timestamp()
      WHERE id = v_doc.id;

      INSERT INTO fin006_privado.eventos (entidad, registro, accion, detalle, evidencia, actor)
      VALUES (
        'DOCUMENTO', v_doc.id, 'ANULAR',
        jsonb_build_object('pago_id', NEW.id, 'identificador_visible', v_doc.identificador_visible),
        coalesce(nullif(btrim(NEW.motivo_anulacion), ''), 'Sincronización de anulación sin liberar correlativo'),
        auth.uid()
      );
    END IF;
  ELSIF NEW.version_actual IS DISTINCT FROM OLD.version_actual
        AND coalesce(NEW.version_actual, 1) > coalesce(OLD.version_actual, 1)
        AND NEW.deleted_at IS NULL THEN
    SELECT d.id, d.identificador_visible, d.estado
    INTO v_doc
    FROM fin006_privado.documentos_emitidos d
    WHERE d.pago_id = NEW.id
    FOR UPDATE;

    IF FOUND THEN
      UPDATE fin006_privado.documentos_emitidos
      SET estado = 'RECTIFICADO',
          motivo_estado = 'Pago actualizado a versión ' || NEW.version_actual,
          updated_at = clock_timestamp()
      WHERE id = v_doc.id;

      INSERT INTO fin006_privado.eventos (entidad, registro, accion, detalle, evidencia, actor)
      VALUES (
        'DOCUMENTO', v_doc.id, 'RECTIFICAR',
        jsonb_build_object(
          'pago_id', NEW.id,
          'identificador_visible', v_doc.identificador_visible,
          'version_actual', NEW.version_actual
        ),
        'Rectificación/redistribución vinculada al mismo documento v' || NEW.version_actual,
        auth.uid()
      );
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_fin006_sync_pago_estado ON public.pagos;
CREATE TRIGGER trg_fin006_sync_pago_estado
  AFTER UPDATE OF deleted_at, version_actual ON public.pagos
  FOR EACH ROW EXECUTE FUNCTION fin006_privado.tg_sync_pago_estado();

-- -----------------------------------------------------------------------------
-- 3. Integración con public.rpc_procesar_pago (misma firma de 14 parámetros)
-- -----------------------------------------------------------------------------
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
  p_fecha_pago      timestamp with time zone DEFAULT NULL,
  p_idempotency_key uuid                     DEFAULT NULL,
  p_expected_saldo  numeric                  DEFAULT NULL,
  p_es_anticipo_puro boolean                 DEFAULT false
)
RETURNS json
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_actor             uuid;
  v_rol               text;
  v_pago_existente    record;
  v_pago_id           bigint;
  v_codigo            text;
  v_fecha_guardada    timestamptz;
  v_created_at        timestamptz;
  v_n                 integer;
  v_idx               integer;
  v_linea             jsonb;
  v_monto             record;
  v_monto_id          bigint;
  v_monto_aplicado    numeric;
  v_monto_disponible  numeric;
  v_total_aplicado    numeric := 0;
  v_saldo_persona     numeric;
  v_ya_pagado         numeric;
  v_saldo_deuda       numeric;
  v_saldo_restante    numeric;
  v_excedente         numeric := 0;
  v_ids_vistos        bigint[] := '{}'::bigint[];
  v_cant_bloqueadas   integer := 0;
  v_permitir_exacto   boolean := false;
  v_requiere_revision boolean := false;
  v_dist_norm         jsonb := '[]'::jsonb;
  v_idemp_hash        text;
  v_tipo_pagador      text;
  v_persona_id        bigint;
  v_fecha_eff         timestamptz;
  v_puesto_pago       bigint := p_puesto_id;
  v_doc_info          jsonb;
BEGIN
  v_actor := auth.uid();
  v_rol := public.get_my_rol();

  IF v_actor IS NULL OR v_rol IS NULL OR v_rol NOT IN ('Administrador', 'Caja')
     OR NOT EXISTS (SELECT 1 FROM public.perfiles pr WHERE pr.id = v_actor AND pr.activo IS TRUE) THEN
    RAISE EXCEPTION 'Acceso denegado: sesión autenticada activa con rol Administrador o Caja requerida.';
  END IF;

  IF p_usuario_id IS NOT NULL AND p_usuario_id <> v_actor THEN
    RAISE EXCEPTION 'Identidad inválida: el usuario de auditoría no coincide con la sesión autenticada.';
  END IF;

  IF (p_socio_id IS NULL) = (p_inquilino_id IS NULL) THEN
    RAISE EXCEPTION 'Debe especificar exactamente uno de: p_socio_id, p_inquilino_id.';
  END IF;

  v_tipo_pagador := CASE WHEN p_socio_id IS NOT NULL THEN 'socio' ELSE 'inquilino' END;
  v_persona_id := coalesce(p_socio_id, p_inquilino_id);
  v_fecha_eff := coalesce(p_fecha_pago, now());

  IF p_distribucion IS NOT NULL AND jsonb_typeof(p_distribucion) = 'array' THEN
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
    FROM jsonb_array_elements(p_distribucion) elem;
  END IF;

  v_idemp_hash := md5(
    jsonb_build_object(
      'op', 'rpc_procesar_pago',
      'puesto_id', p_puesto_id,
      'tipo_pagador', v_tipo_pagador,
      'persona_id', v_persona_id,
      'monto_total', round(coalesce(p_monto_total, 0), 2),
      'metodo_pago', coalesce(p_metodo_pago, ''),
      'comprobante', nullif(trim(coalesce(p_comprobante, '')), ''),
      'observacion', nullif(trim(coalesce(p_observacion, '')), ''),
      'saldo_utilizado', round(coalesce(p_saldo_utilizado, 0), 2),
      'fecha_pago_modo', CASE WHEN p_fecha_pago IS NULL THEN 'AUTO' ELSE 'EXPLICITA' END,
      'fecha_pago_explicita', CASE
        WHEN p_fecha_pago IS NULL THEN NULL
        ELSE to_char(p_fecha_pago AT TIME ZONE 'America/Lima', 'YYYY-MM-DD HH24:MI:SS')
      END,
      'es_anticipo_puro', coalesce(p_es_anticipo_puro, false),
      'distribucion', v_dist_norm
    )::text
  );

  -- Idempotencia vinculada a operación + actor + payload normalizado
  IF p_idempotency_key IS NOT NULL THEN
    PERFORM pg_advisory_xact_lock(hashtext('pago_idemp:' || p_idempotency_key::text));

    SELECT p.id, p.codigo_transaccion, p.monto_total, p.fecha_pago, p.created_at,
           p.deleted_at, p.requiere_revision, p.idempotency_hash, p.idempotency_actor,
           p.saldo_utilizado_snapshot, p.excedente_generado_snapshot
    INTO v_pago_existente
    FROM public.pagos p
    WHERE p.idempotency_key = p_idempotency_key;

    IF FOUND THEN
      IF v_pago_existente.idempotency_hash IS DISTINCT FROM v_idemp_hash
         OR v_pago_existente.idempotency_actor IS DISTINCT FROM v_actor THEN
        RAISE EXCEPTION 'Conflicto de idempotencia: la clave % ya fue utilizada con otro contenido o usuario.', p_idempotency_key;
      END IF;

      IF v_pago_existente.deleted_at IS NOT NULL THEN
        RAISE EXCEPTION 'El pago % asociado a la clave de idempotencia % ya fue anulado y no puede devolverse como vigente.',
          v_pago_existente.codigo_transaccion, p_idempotency_key;
      END IF;

      SELECT coalesce(sum(dp.monto_aplicado), 0)
      INTO v_total_aplicado
      FROM public.detalle_pagos dp
      WHERE dp.pago_id = v_pago_existente.id
        AND dp.deleted_at IS NULL
        AND dp.sustituido_por_version IS NULL;

      SELECT jsonb_build_object(
        'documento_visible', d.identificador_visible,
        'ejercicio_documental', d.ejercicio,
        'serie_documental', d.serie
      )
      INTO v_doc_info
      FROM fin006_privado.documentos_emitidos d
      WHERE d.pago_id = v_pago_existente.id;

      RETURN json_build_object(
        'pago_id',              v_pago_existente.id,
        'codigo_transaccion',   v_pago_existente.codigo_transaccion,
        'monto_aplicado',       v_total_aplicado,
        'excedente',            coalesce(v_pago_existente.excedente_generado_snapshot, greatest(0, v_pago_existente.monto_total - v_total_aplicado)),
        'fecha_pago',           v_pago_existente.fecha_pago,
        'created_at',           v_pago_existente.created_at,
        'requiere_revision',    v_pago_existente.requiere_revision,
        'documento_visible',    v_doc_info ->> 'documento_visible',
        'ejercicio_documental', (v_doc_info ->> 'ejercicio_documental')::integer,
        'serie_documental',     v_doc_info ->> 'serie_documental',
        'idempotente',          true
      );
    END IF;
  END IF;

  IF p_socio_id IS NOT NULL AND p_puesto_id IS NULL THEN
    RAISE EXCEPTION 'Los pagos de socios requieren p_puesto_id.';
  END IF;

  IF p_puesto_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.puestos p WHERE p.id = p_puesto_id AND p.deleted_at IS NULL
  ) THEN
    RAISE EXCEPTION 'Puesto % inexistente o anulado.', p_puesto_id;
  END IF;

  IF p_monto_total IS NULL OR p_monto_total < 0 OR round(p_monto_total, 2) <> p_monto_total THEN
    RAISE EXCEPTION 'El monto recibido debe ser mayor o igual a cero en céntimos exactos.';
  END IF;

  IF p_metodo_pago NOT IN ('Efectivo', 'Transferencia') THEN
    RAISE EXCEPTION 'Método de pago inválido: %.', p_metodo_pago;
  END IF;

  IF coalesce(p_saldo_utilizado, 0) < 0 OR round(coalesce(p_saldo_utilizado, 0), 2) <> coalesce(p_saldo_utilizado, 0) THEN
    RAISE EXCEPTION 'El saldo utilizado debe ser positivo o cero en céntimos exactos.';
  END IF;

  v_monto_disponible := round(p_monto_total + coalesce(p_saldo_utilizado, 0), 2);
  IF v_monto_disponible <= 0 THEN
    RAISE EXCEPTION 'El monto disponible (ingreso más saldo a favor) debe ser mayor a cero.';
  END IF;

  IF p_distribucion IS NULL OR jsonb_typeof(p_distribucion) <> 'array' THEN
    RAISE EXCEPTION 'La distribución debe ser un arreglo JSON.';
  END IF;

  IF p_socio_id IS NOT NULL THEN
    SELECT s.saldo_a_favor INTO v_saldo_persona
    FROM public.socios s WHERE s.id = p_socio_id AND s.deleted_at IS NULL FOR UPDATE;
  ELSE
    SELECT i.saldo_a_favor INTO v_saldo_persona
    FROM public.inquilinos i WHERE i.id = p_inquilino_id AND i.deleted_at IS NULL FOR UPDATE;
  END IF;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'El pagador no existe o está anulado.';
  END IF;

  v_saldo_persona := coalesce(v_saldo_persona, 0);

  IF p_expected_saldo IS NOT NULL AND round(v_saldo_persona, 2) <> round(p_expected_saldo, 2) THEN
    RAISE EXCEPTION 'El saldo del pagador cambió desde la vista previa (esperado %, actual %). Actualice la consulta e intente nuevamente.',
      to_char(round(p_expected_saldo, 2), 'FM999999990.00'),
      to_char(round(v_saldo_persona, 2), 'FM999999990.00');
  END IF;

  v_n := jsonb_array_length(p_distribucion);
  IF v_n > 0 THEN
    FOR v_idx IN 0 .. v_n - 1 LOOP
      v_linea := p_distribucion -> v_idx;
      v_monto_id := nullif(v_linea ->> 'monto_id', '')::bigint;
      v_monto_aplicado := nullif(v_linea ->> 'monto_aplicado', '')::numeric;

      IF v_monto_id IS NULL OR v_monto_aplicado IS NULL OR v_monto_aplicado <= 0
         OR round(v_monto_aplicado, 2) <> v_monto_aplicado THEN
        RAISE EXCEPTION 'Línea de distribución inválida en posición % (importe positivo en céntimos exactos requerido).', v_idx;
      END IF;

      IF v_monto_id = ANY(v_ids_vistos) THEN
        RAISE EXCEPTION 'La deuda % está repetida en la distribución.', v_monto_id;
      END IF;
      v_ids_vistos := array_append(v_ids_vistos, v_monto_id);
      v_total_aplicado := round(v_total_aplicado + v_monto_aplicado, 2);
    END LOOP;
  END IF;

  IF array_length(v_ids_vistos, 1) IS NOT NULL THEN
    PERFORM 1 FROM public.montos_por_cobrar m
    WHERE m.id = ANY(v_ids_vistos) ORDER BY m.id ASC FOR UPDATE;

    GET DIAGNOSTICS v_cant_bloqueadas = ROW_COUNT;
    IF v_cant_bloqueadas <> array_length(v_ids_vistos, 1) THEN
      RAISE EXCEPTION 'Una o más deudas seleccionadas no existen.';
    END IF;

    FOR v_idx IN 0 .. v_n - 1 LOOP
      v_linea := p_distribucion -> v_idx;
      v_monto_id := (v_linea ->> 'monto_id')::bigint;
      v_monto_aplicado := (v_linea ->> 'monto_aplicado')::numeric;

      SELECT m.* INTO v_monto
      FROM public.montos_por_cobrar m
      WHERE m.id = v_monto_id AND m.deleted_at IS NULL;

      IF NOT FOUND OR v_monto.estado = 'Cancelado' THEN
        RAISE EXCEPTION 'Deuda % inexistente, anulada o cancelada.', v_monto_id;
      END IF;

      IF public.fn_validar_pertenencia_deuda(v_monto_id, v_tipo_pagador, v_persona_id) IS NOT TRUE THEN
        RAISE EXCEPTION 'La deuda % no pertenece al % seleccionado ni cuenta con ocupación inequívoca.',
          v_monto_id, v_tipo_pagador;
      END IF;

      SELECT coalesce(sum(dp.monto_aplicado), 0) INTO v_ya_pagado
      FROM public.detalle_pagos dp
      WHERE dp.monto_id = v_monto_id AND dp.deleted_at IS NULL;

      v_saldo_deuda := round(v_monto.monto - v_ya_pagado, 2);
      IF v_saldo_deuda <= 0 THEN
        RAISE EXCEPTION 'La deuda % no tiene saldo pendiente.', v_monto_id;
      END IF;

      IF v_monto_aplicado > v_saldo_deuda THEN
        RAISE EXCEPTION 'La aplicación % excede el saldo % de la deuda %.',
          v_monto_aplicado, v_saldo_deuda, v_monto_id;
      END IF;
    END LOOP;
  END IF;

  IF coalesce(p_es_anticipo_puro, false) IS TRUE THEN
    IF v_n > 0 THEN
      RAISE EXCEPTION 'Un anticipo puro no puede incluir distribución aplicada a deudas.';
    END IF;
    IF p_monto_total <= 0 OR coalesce(p_saldo_utilizado, 0) <> 0 THEN
      RAISE EXCEPTION 'Un anticipo puro requiere ingreso recibido positivo y cero saldo a favor utilizado.';
    END IF;
  END IF;

  IF p_monto_total = 0 AND v_total_aplicado <= 0 THEN
    RAISE EXCEPTION 'Para registrar un pago con saldo a favor debe aplicar el importe al menos a una deuda.';
  END IF;

  IF v_total_aplicado > v_monto_disponible THEN
    RAISE EXCEPTION 'La distribución % excede el monto disponible %.', v_total_aplicado, v_monto_disponible;
  END IF;

  IF v_saldo_persona < 0 THEN
    SELECT coalesce(po.habilitado, false) INTO v_permitir_exacto
    FROM public.parametros_operativos_caja po
    WHERE po.clave = 'PERMITIR_COBRO_EXACTO_SALDO_NEGATIVO';

    IF NOT coalesce(v_permitir_exacto, false) THEN
      RAISE EXCEPTION 'Cuenta con saldo en revisión (S/ %): cobro bloqueado hasta revisión administrativa.',
        to_char(round(v_saldo_persona, 2), 'FM999999990.00');
    END IF;

    IF coalesce(p_saldo_utilizado, 0) <> 0 THEN
      RAISE EXCEPTION 'No se permite usar saldo a favor mientras la cuenta mantiene saldo en revisión (S/ %).',
        to_char(round(v_saldo_persona, 2), 'FM999999990.00');
    END IF;

    IF p_monto_total <= 0 OR v_n = 0 OR round(v_total_aplicado, 2) <> round(p_monto_total, 2) THEN
      RAISE EXCEPTION 'Con saldo en revisión solo se permite cobro exacto sin excedente ni vuelto (ingreso recibido S/ % debe igualar lo aplicado S/ %).',
        to_char(round(p_monto_total, 2), 'FM999999990.00'),
        to_char(round(v_total_aplicado, 2), 'FM999999990.00');
    END IF;

    v_requiere_revision := true;
    v_excedente := 0;
    PERFORM set_config(
      'app.audit_motivo',
      'Cobro exacto con saldo en revisión (S/ ' || to_char(round(v_saldo_persona, 2), 'FM999999990.00') || ')',
      true
    );
  ELSE
    IF coalesce(p_saldo_utilizado, 0) > v_saldo_persona THEN
      RAISE EXCEPTION 'Saldo a favor insuficiente: disponible %, solicitado %.',
        v_saldo_persona, coalesce(p_saldo_utilizado, 0);
    END IF;
    v_excedente := round(v_monto_disponible - v_total_aplicado, 2);
  END IF;

  IF v_puesto_pago IS NULL AND v_n > 0 THEN
    SELECT min(m.puesto_id) INTO v_puesto_pago
    FROM public.montos_por_cobrar m
    WHERE m.id = ANY(v_ids_vistos) AND m.puesto_id IS NOT NULL
    HAVING count(DISTINCT m.puesto_id) = 1;
  END IF;

  -- R5A: Validar y reservar correlativo documental ANTES de INSERT INTO public.pagos
  -- Evita consumir pagos_id_seq y seq_codigo_transaccion ante rechazos documentales previsibles.
  v_doc_info := fin006_privado.reservar_correlativo_pago(
    p_socio_id, p_inquilino_id, v_ids_vistos, v_fecha_eff, clock_timestamp()
  );

  INSERT INTO public.pagos (
    puesto_id, socio_id, inquilino_id, monto_total, metodo_pago, comprobante, observacion,
    created_by, fecha_pago, idempotency_key, idempotency_hash, idempotency_actor,
    es_anticipo_puro, saldo_utilizado_snapshot, excedente_generado_snapshot, requiere_revision
  ) VALUES (
    v_puesto_pago, p_socio_id, p_inquilino_id, p_monto_total, p_metodo_pago,
    nullif(trim(p_comprobante), ''), nullif(trim(p_observacion), ''),
    v_actor, v_fecha_eff, p_idempotency_key, v_idemp_hash, v_actor,
    coalesce(p_es_anticipo_puro, false),
    round(coalesce(p_saldo_utilizado, 0), 2),
    round(coalesce(v_excedente, 0), 2),
    v_requiere_revision
  )
  RETURNING id, codigo_transaccion, fecha_pago, created_at
  INTO v_pago_id, v_codigo, v_fecha_guardada, v_created_at;

  IF v_n > 0 THEN
    FOR v_idx IN 0 .. v_n - 1 LOOP
      v_linea := p_distribucion -> v_idx;
      v_monto_id := (v_linea ->> 'monto_id')::bigint;
      v_monto_aplicado := (v_linea ->> 'monto_aplicado')::numeric;

      INSERT INTO public.detalle_pagos (
        pago_id, monto_id, monto_aplicado, created_by, version_pago, sustituido_por_version
      ) VALUES (
        v_pago_id, v_monto_id, v_monto_aplicado, v_actor, 1, NULL
      );

      SELECT round(
        m.monto - coalesce(sum(dp.monto_aplicado) FILTER (WHERE dp.deleted_at IS NULL), 0), 2
      )
      INTO v_saldo_restante
      FROM public.montos_por_cobrar m
      LEFT JOIN public.detalle_pagos dp ON dp.monto_id = m.id
      WHERE m.id = v_monto_id
      GROUP BY m.monto;

      UPDATE public.montos_por_cobrar
      SET estado = CASE WHEN v_saldo_restante <= 0.005 THEN 'Pagado' ELSE 'Pendiente' END
      WHERE id = v_monto_id AND deleted_at IS NULL;
    END LOOP;
  END IF;

  IF NOT v_requiere_revision THEN
    IF p_socio_id IS NOT NULL THEN
      UPDATE public.socios
      SET saldo_a_favor = round(saldo_a_favor - coalesce(p_saldo_utilizado, 0) + v_excedente, 2)
      WHERE id = p_socio_id;
    ELSE
      UPDATE public.inquilinos
      SET saldo_a_favor = round(saldo_a_favor - coalesce(p_saldo_utilizado, 0) + v_excedente, 2)
      WHERE id = p_inquilino_id;
    END IF;
  END IF;

  -- R5A: Registrar documento previamente reservado (si FIN-006 estaba habilitado)
  IF v_doc_info IS NOT NULL THEN
    v_doc_info := fin006_privado.registrar_documento_reservado(
      v_pago_id, v_codigo, v_fecha_guardada, v_created_at, v_actor, v_doc_info
    );
  END IF;

  RETURN json_build_object(
    'pago_id',              v_pago_id,
    'codigo_transaccion',   v_codigo,
    'monto_aplicado',       v_total_aplicado,
    'excedente',            v_excedente,
    'fecha_pago',           v_fecha_guardada,
    'created_at',           v_created_at,
    'requiere_revision',    v_requiere_revision,
    'documento_visible',    v_doc_info ->> 'documento_visible',
    'ejercicio_documental', (v_doc_info ->> 'ejercicio_documental')::integer,
    'serie_documental',     v_doc_info ->> 'serie_documental',
    'idempotente',          false
  );
END;
$function$;

-- -----------------------------------------------------------------------------
-- 4. Integración con public.rpc_buscar_recibos (misma firma de 10 parámetros)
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
  v_rol    text;
  v_ts_ini timestamptz;
  v_ts_fin timestamptz;
  v_lim    integer := least(greatest(coalesce(p_limit, 100), 1), 300);
  v_cod    text := nullif(trim(p_codigo), '');
  v_pag    text := nullif(trim(p_pagador), '');
  v_pue    text := nullif(trim(p_puesto), '');
  v_result jsonb;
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
  IF p_fecha_desde IS NOT NULL AND p_fecha_hasta IS NOT NULL AND p_fecha_hasta < p_fecha_desde THEN
    RAISE EXCEPTION 'La fecha final no puede ser menor que la fecha inicial.';
  END IF;

  IF p_fecha_desde IS NOT NULL THEN
    v_ts_ini := p_fecha_desde::timestamp AT TIME ZONE 'America/Lima';
  END IF;
  IF p_fecha_hasta IS NOT NULL THEN
    v_ts_fin := (p_fecha_hasta + 1)::timestamp AT TIME ZONE 'America/Lima';
  END IF;

  WITH pagos_filtrados AS (
    SELECT
      p.id, p.codigo_transaccion, p.version_actual, p.requiere_revision,
      p.fecha_pago, p.created_at, p.updated_at, p.deleted_at, p.motivo_anulacion,
      p.monto_total, p.metodo_pago, p.comprobante, p.observacion,
      p.socio_id, p.inquilino_id, p.puesto_id, p.created_by,
      p.saldo_utilizado_snapshot, p.excedente_generado_snapshot,
      s.apellidos AS s_apellidos, s.nombres AS s_nombres, s.dni AS s_dni, s.saldo_a_favor AS s_saldo_a_favor,
      i.tipo_inquilino AS i_tipo_inquilino, i.apellidos AS i_apellidos, i.nombres AS i_nombres, i.dni AS i_dni, i.saldo_a_favor AS i_saldo_a_favor,
      pu.codigo_puesto AS pu_codigo_puesto,
      d6.identificador_visible AS doc_visible,
      d6.ejercicio AS doc_ejercicio,
      d6.serie AS doc_serie,
      d6.estado AS doc_estado
    FROM public.pagos p
    LEFT JOIN public.socios s ON s.id = p.socio_id
    LEFT JOIN public.inquilinos i ON i.id = p.inquilino_id
    LEFT JOIN public.puestos pu ON pu.id = p.puesto_id
    LEFT JOIN fin006_privado.documentos_emitidos d6 ON d6.pago_id = p.id
    WHERE (p_estado = 'todos'
           OR (p_estado = 'vigentes' AND p.deleted_at IS NULL)
           OR (p_estado = 'anulados' AND p.deleted_at IS NOT NULL))
      AND (p_metodo IS NULL OR trim(p_metodo) = '' OR p.metodo_pago = p_metodo)
      AND (v_cod IS NULL
           OR p.codigo_transaccion ILIKE '%' || v_cod || '%'
           OR coalesce(p.comprobante, '') ILIKE '%' || v_cod || '%'
           OR coalesce(d6.identificador_visible, '') ILIKE '%' || v_cod || '%')
      AND (v_pue IS NULL OR coalesce(pu.codigo_puesto, '') ILIKE '%' || v_pue || '%')
      AND (v_pag IS NULL
           OR coalesce(s.apellidos, '') || ' ' || coalesce(s.nombres, '') || ' ' || coalesce(s.dni, '') ILIKE '%' || v_pag || '%'
           OR coalesce(i.apellidos, '') || ' ' || coalesce(i.nombres, '') || ' ' || coalesce(i.dni, '') ILIKE '%' || v_pag || '%')
      AND (v_ts_ini IS NULL OR (CASE WHEN p_tipo_fecha = 'pago' THEN p.fecha_pago >= v_ts_ini ELSE p.created_at >= v_ts_ini END))
      AND (v_ts_fin IS NULL OR (CASE WHEN p_tipo_fecha = 'pago' THEN p.fecha_pago < v_ts_fin ELSE p.created_at < v_ts_fin END))
      AND (p_concepto_id IS NULL OR EXISTS (
        SELECT 1
        FROM public.detalle_pagos dp_f
        JOIN public.montos_por_cobrar mc_f ON mc_f.id = dp_f.monto_id
        WHERE dp_f.pago_id = p.id AND mc_f.concepto_id = p_concepto_id
          AND dp_f.sustituido_por_version IS NULL
          AND (p.deleted_at IS NOT NULL OR dp_f.deleted_at IS NULL)
      ))
    ORDER BY p.fecha_pago DESC, p.id DESC
    LIMIT v_lim
  )
  SELECT coalesce(jsonb_agg(row_obj ORDER BY row_obj.fecha_pago DESC, row_obj.id DESC), '[]'::jsonb)
  INTO v_result
  FROM (
    SELECT
      p.id, p.codigo_transaccion, p.version_actual, p.requiere_revision,
      p.doc_visible AS documento_visible,
      p.doc_ejercicio AS ejercicio_documental,
      p.doc_serie AS serie_documental,
      p.doc_estado AS estado_documental,
      p.fecha_pago, p.created_at, p.updated_at, p.deleted_at,
      (p.deleted_at IS NOT NULL) AS anulado,
      p.motivo_anulacion, p.monto_total, p.metodo_pago, p.comprobante, p.observacion,
      CASE WHEN p.socio_id IS NOT NULL THEN 'socio' ELSE 'inquilino' END AS tipo_pagador,
      CASE WHEN p.socio_id IS NOT NULL THEN 'Socio titular' ELSE coalesce(p.i_tipo_inquilino, 'Inquilino') END AS tipo_pagador_label,
      coalesce(p.socio_id, p.inquilino_id) AS persona_id,
      coalesce(
        nullif(trim(coalesce(p.s_apellidos, '') || CASE WHEN coalesce(p.s_nombres, '') <> '' THEN ', ' || p.s_nombres ELSE '' END), ''),
        nullif(trim(coalesce(p.i_apellidos, '') || CASE WHEN coalesce(p.i_nombres, '') <> '' THEN ', ' || p.i_nombres ELSE '' END), ''),
        '—'
      ) AS nombre_pagador,
      coalesce(p.s_dni, p.i_dni, '') AS dni_pagador,
      coalesce(p.s_saldo_a_favor, p.i_saldo_a_favor, 0) AS saldo_actual_pagador,
      p.puesto_id,
      coalesce(p.pu_codigo_puesto, '—') AS codigo_puesto,
      coalesce(pf.nombres, pf.email, 'Sistema de Recaudación') AS cajero,
      EXISTS (SELECT 1 FROM public.caja_ajustes cj WHERE cj.fecha = (p.fecha_pago AT TIME ZONE 'America/Lima')::date) AS tiene_ajuste_caja,
      CASE
        WHEN p.deleted_at IS NOT NULL
         AND NOT EXISTS (SELECT 1 FROM public.detalle_pagos dp_s WHERE dp_s.pago_id = p.id AND dp_s.sustituido_por_version IS NOT NULL)
         AND ((SELECT count(DISTINCT dp_t.deleted_at) FROM public.detalle_pagos dp_t WHERE dp_t.pago_id = p.id AND dp_t.deleted_at IS NOT NULL) > 1
              OR (coalesce(det.total_aplicado, 0) > p.monto_total AND p.saldo_utilizado_snapshot IS NULL))
          THEN NULL::numeric
        ELSE coalesce(det.total_aplicado, 0)
      END AS total_aplicado,
      CASE
        WHEN p.deleted_at IS NOT NULL
         AND NOT EXISTS (SELECT 1 FROM public.detalle_pagos dp_s WHERE dp_s.pago_id = p.id AND dp_s.sustituido_por_version IS NOT NULL)
         AND ((SELECT count(DISTINCT dp_t.deleted_at) FROM public.detalle_pagos dp_t WHERE dp_t.pago_id = p.id AND dp_t.deleted_at IS NOT NULL) > 1
              OR (coalesce(det.total_aplicado, 0) > p.monto_total AND p.saldo_utilizado_snapshot IS NULL))
          THEN NULL::numeric
        ELSE coalesce(p.saldo_utilizado_snapshot, greatest(0, round(coalesce(det.total_aplicado, 0) - p.monto_total, 2)))
      END AS saldo_utilizado,
      CASE
        WHEN p.deleted_at IS NOT NULL
         AND NOT EXISTS (SELECT 1 FROM public.detalle_pagos dp_s WHERE dp_s.pago_id = p.id AND dp_s.sustituido_por_version IS NOT NULL)
         AND ((SELECT count(DISTINCT dp_t.deleted_at) FROM public.detalle_pagos dp_t WHERE dp_t.pago_id = p.id AND dp_t.deleted_at IS NOT NULL) > 1
              OR (coalesce(det.total_aplicado, 0) > p.monto_total AND p.saldo_utilizado_snapshot IS NULL))
          THEN NULL::numeric
        ELSE coalesce(p.excedente_generado_snapshot, greatest(0, round(p.monto_total - coalesce(det.total_aplicado, 0), 2)))
      END AS excedente_generado,
      CASE WHEN p.deleted_at IS NULL THEN p.monto_total ELSE 0::numeric END AS ingreso_vigente,
      (p.saldo_utilizado_snapshot IS NOT NULL OR p.excedente_generado_snapshot IS NOT NULL) AS tiene_snapshot_emision,
      CASE
        WHEN p.deleted_at IS NOT NULL
         AND NOT EXISTS (SELECT 1 FROM public.detalle_pagos dp_s WHERE dp_s.pago_id = p.id AND dp_s.sustituido_por_version IS NOT NULL)
         AND ((SELECT count(DISTINCT dp_t.deleted_at) FROM public.detalle_pagos dp_t WHERE dp_t.pago_id = p.id AND dp_t.deleted_at IS NOT NULL) > 1
              OR (coalesce(det.total_aplicado, 0) > p.monto_total AND p.saldo_utilizado_snapshot IS NULL))
          THEN 'INDETERMINADA'
        ELSE 'VERIFICADA'
      END AS trazabilidad_detalle,
      coalesce(det.detalle_json, '[]'::jsonb) AS detalle
    FROM pagos_filtrados p
    LEFT JOIN public.perfiles pf ON pf.id = p.created_by
    LEFT JOIN LATERAL (
      SELECT
        round(coalesce(sum(dp.monto_aplicado), 0), 2) AS total_aplicado,
        jsonb_agg(jsonb_build_object(
          'detalle_id', dp.id, 'monto_id', dp.monto_id, 'concepto_id', mc.concepto_id,
          'concepto', coalesce(c.nombre, '?'), 'codigo_puesto', pu_d.codigo_puesto,
          'periodo_anio', mc.periodo_anio, 'periodo_mes', mc.periodo_mes,
          'monto_original', mc.monto, 'monto_aplicado', dp.monto_aplicado
        ) ORDER BY dp.id ASC) AS detalle_json
      FROM public.detalle_pagos dp
      JOIN public.montos_por_cobrar mc ON mc.id = dp.monto_id
      JOIN public.conceptos c ON c.id = mc.concepto_id
      LEFT JOIN public.puestos pu_d ON pu_d.id = mc.puesto_id
      WHERE dp.pago_id = p.id AND dp.sustituido_por_version IS NULL
        AND (p.deleted_at IS NOT NULL OR dp.deleted_at IS NULL)
    ) det ON true
  ) row_obj;

  RETURN v_result;
END;
$function$;

REVOKE ALL ON FUNCTION public.rpc_buscar_recibos(text,text,text,date,date,text,text,bigint,text,integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_buscar_recibos(text,text,text,date,date,text,text,bigint,text,integer) TO authenticated;

-- -----------------------------------------------------------------------------
-- 5. RPC administrativa de numeración documental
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
              WHEN greatest(coalesce(ct.ultimo_correlativo, 0) + 1, sc.correlativo_inicial)
                   <= (power(10::numeric, sc.ancho_correlativo) - 1)::bigint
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
    v_ancho := coalesce(nullif(p_datos ->> 'ancho_correlativo', '')::smallint, 6);
    v_inicial := coalesce(nullif(p_datos ->> 'correlativo_inicial', '')::bigint, 1);
    v_preview := fin006_privado.formatear_identificador(
      v_prefijo, v_separador, v_inc_ej, v_ejercicio, v_ancho, v_inicial
    );
    RETURN jsonb_build_object(
      'ejemplo', v_preview,
      'correlativo_consumido', false,
      'maximo_correlativo', (power(10::numeric, v_ancho) - 1)::bigint
    );

  ELSIF p_accion = 'guardar_serie' THEN
    v_ejercicio := nullif(p_datos ->> 'ejercicio', '')::integer;
    v_serie := upper(btrim(coalesce(p_datos ->> 'serie', '')));
    v_alcance := upper(btrim(coalesce(p_datos ->> 'alcance', 'COMUN')));
    v_prefijo := upper(btrim(coalesce(p_datos ->> 'prefijo', v_serie)));
    v_separador := coalesce(p_datos ->> 'separador', '-');
    v_inc_ej := coalesce((p_datos ->> 'incluir_ejercicio')::boolean, true);
    v_ancho := coalesce(nullif(p_datos ->> 'ancho_correlativo', '')::smallint, 6);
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
    IF v_regla NOT IN ('FECHA_EMISION_SERVIDOR', 'FECHA_PAGO') THEN
      RAISE EXCEPTION 'Regla de ejercicio inválida: %.', v_regla USING ERRCODE = '22023';
    END IF;
    -- R5B: Lock global EXCLUSIVO antes de evaluar cobertura y actualizar control
    PERFORM pg_advisory_xact_lock(hashtext('fin006_series_global'));

    IF v_habilitar IS TRUE THEN
      IF NOT fin006_privado.cobertura_vigente(fin006_privado.fecha_actual_lima()) THEN
        RAISE EXCEPTION 'No se puede activar FIN-006 en fecha % (America/Lima): se requieren series ACTIVAS vigentes con cobertura completa (COMUN o SOCIO+INQUILINO+MIXTO) y política CONSERVAR_VINCULO.',
          fin006_privado.fecha_actual_lima() USING ERRCODE = '22023';
      END IF;
    END IF;

    UPDATE fin006_privado.control
    SET habilitado = v_habilitar,
        regla_ejercicio = v_regla,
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

-- -----------------------------------------------------------------------------
-- 6. Capacidades del sistema
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rpc_capacidades_sistema()
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $function$
  SELECT jsonb_build_object(
    'caja_estabilizada', (to_regprocedure('public.rpc_procesar_pago(bigint,bigint,bigint,numeric,text,text,text,uuid,jsonb,numeric,timestamptz,uuid,numeric,boolean)') IS NOT NULL),
    'ajustes_saldo',     (to_regprocedure('public.rpc_listar_ajustes_saldo(text,bigint)') IS NOT NULL AND to_regprocedure('public.rpc_ajustar_saldo_favor(text,bigint,numeric,text,text,bigint,bigint,timestamptz,uuid)') IS NOT NULL),
    'gestion_recibos',   (to_regprocedure('public.rpc_buscar_recibos(text,text,text,date,date,text,text,bigint,text,integer)') IS NOT NULL AND to_regprocedure('public.rpc_corregir_recibo_emitido(bigint,timestamptz,text,text,boolean,text,text,timestamptz,uuid,date)') IS NOT NULL),
    'operaciones_historicas', to_regprocedure('public.rpc_hd_catalogos()') IS NOT NULL,
    'regularizacion_tarjetas', public.fn_rh_regularizacion_habilitada(),
    'recibos_historicos',(to_regprocedure('public.rpc_rh_registrar_recibo(bigint,text,date,text,bigint,bigint,text,text,bigint,jsonb,text,date,text,text,boolean,text,text,uuid)') IS NOT NULL),
    'conciliacion_historica', fin003a2_privado.habilitado() AND EXISTS (
      SELECT 1 FROM public.perfiles p WHERE p.id=auth.uid() AND p.activo AND p.rol::text='Administrador'),
    'boveda',fin004_privado.es_admin(auth.uid()),
    'caja_transaccional',EXISTS (SELECT 1 FROM public.perfiles p WHERE p.id=auth.uid() AND p.activo AND p.rol::text IN ('Administrador','Caja')),
    'numeracion_documental', fin006_privado.habilitado() AND fin006_privado.cobertura_vigente(fin006_privado.fecha_actual_lima()) AND fin006_privado.es_operador_activo(auth.uid()),
    'numeracion_documental_instalada', true,
    'numeracion_documental_preparada', EXISTS (SELECT 1 FROM fin006_privado.series_config sc WHERE sc.estado = 'ACTIVA'),
    'numeracion_documental_vigente', fin006_privado.cobertura_vigente(fin006_privado.fecha_actual_lima()),
    'numeracion_documental_admin', fin006_privado.es_admin_activo(auth.uid())
  );
$function$;

NOTIFY pgrst, 'reload schema';
COMMIT;
