-- =============================================================================
-- Migración 00105 — FIN-002A.1: Recibos Físicos Históricos 2026, Panel y Reporte
-- Cooperativa Primero de Mayo · SistemaCooperativa
-- -----------------------------------------------------------------------------
-- Principios de integridad:
--   1. Separación estricta de la caja digital actual: NO invoca
--      generar_codigo_transaccion(), NO consume seq_codigo_transaccion, NO crea
--      deudas en montos_por_cobrar, NO inserta en pagos ni altera saldos.
--   2. Identidad documental única por (talonario_id, numero_normalizado),
--      conservando ceros a la izquierda y prefijos alfanuméricos en numero_fisico.
--   3. Separación de fechas: fecha_recibo (ingreso físico), periodo_anio/mes
--      por línea de concepto, y digitado_at (hora America/Lima).
--   4. Seguridad: RLS + REVOKE ALL; todas las RPCs son SECURITY DEFINER,
--      validan auth.uid(), perfiles.activo IS TRUE y rol real en servidor,
--      con REVOKE ALL FROM PUBLIC, anon.
-- =============================================================================

BEGIN;

-- -----------------------------------------------------------------------------
-- 1. Catálogo de talonarios físicos históricos
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.recibos_historicos_talonarios (
  id                       bigserial    PRIMARY KEY,
  codigo_talonario         text         NOT NULL UNIQUE CHECK (length(trim(codigo_talonario)) >= 2),
  serie                    text         NOT NULL CHECK (length(trim(serie)) >= 1),
  ambito_numeracion        text         NOT NULL DEFAULT '2026' CHECK (length(trim(ambito_numeracion)) >= 2),
  tipo_pagador_objetivo    text         NOT NULL DEFAULT 'mixto' CHECK (tipo_pagador_objetivo IN ('socio', 'inquilino', 'tercero', 'mixto')),
  fecha_inicio_habilitada  date         NOT NULL DEFAULT DATE '2026-01-01',
  fecha_corte_real         date,
  rango_desde              integer      CHECK (rango_desde IS NULL OR rango_desde > 0),
  rango_hasta              integer      CHECK (rango_hasta IS NULL OR rango_hasta > 0),
  operador_asignado_id     uuid         REFERENCES public.perfiles(id) ON DELETE SET NULL,
  activo                   boolean      NOT NULL DEFAULT true,
  observacion              text,
  created_at               timestamptz  NOT NULL DEFAULT now(),
  updated_at               timestamptz  NOT NULL DEFAULT now(),
  created_by               uuid         REFERENCES auth.users(id) ON DELETE SET NULL,
  CONSTRAINT chk_rh_talonario_rango CHECK (rango_desde IS NULL OR rango_hasta IS NULL OR rango_hasta >= rango_desde),
  CONSTRAINT chk_rh_talonario_fechas CHECK (fecha_corte_real IS NULL OR fecha_corte_real >= fecha_inicio_habilitada)
);

-- -----------------------------------------------------------------------------
-- 2. Metas de avance y montos de cierre de referencia (por período/talonario)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.recibos_historicos_metas (
  id                       bigserial      PRIMARY KEY,
  anio                     smallint       NOT NULL CHECK (anio BETWEEN 2016 AND 2100),
  mes                      smallint       CHECK (mes IS NULL OR mes BETWEEN 1 AND 12),
  talonario_id             bigint         REFERENCES public.recibos_historicos_talonarios(id) ON DELETE RESTRICT,
  cantidad_esperada        integer        NOT NULL CHECK (cantidad_esperada > 0),
  monto_cierre_referencia  numeric(12,2)  CHECK (monto_cierre_referencia IS NULL OR monto_cierre_referencia >= 0),
  fuente_confirmacion      text           NOT NULL CHECK (length(trim(fuente_confirmacion)) >= 3),
  fecha_confirmacion       date           NOT NULL DEFAULT ((now() AT TIME ZONE 'America/Lima')::date),
  confirmado_por           uuid           NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  observacion              text,
  created_at               timestamptz    NOT NULL DEFAULT now(),
  updated_at               timestamptz    NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_rh_metas_scope
  ON public.recibos_historicos_metas (anio, COALESCE(mes, 0), COALESCE(talonario_id, 0));

-- -----------------------------------------------------------------------------
-- 3. Cabecera documental de recibos físicos históricos
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.recibos_historicos (
  id                           bigserial      PRIMARY KEY,
  talonario_id                 bigint         NOT NULL REFERENCES public.recibos_historicos_talonarios(id) ON DELETE RESTRICT,
  serie_fisica                 text           NOT NULL,
  numero_fisico                text           NOT NULL CHECK (length(trim(numero_fisico)) >= 1),
  numero_normalizado           text           NOT NULL CHECK (length(trim(numero_normalizado)) >= 1),
  fecha_recibo                 date           NOT NULL,
  excepcion_fecha              boolean        NOT NULL DEFAULT false,
  excepcion_autorizada_por     uuid           REFERENCES auth.users(id) ON DELETE SET NULL,
  excepcion_motivo             text,
  tipo_pagador                 text           NOT NULL CHECK (tipo_pagador IN ('socio', 'inquilino', 'tercero')),
  socio_id                     bigint         REFERENCES public.socios(id) ON DELETE RESTRICT,
  inquilino_id                 bigint         REFERENCES public.inquilinos(id) ON DELETE RESTRICT,
  tercero_nombre               text,
  tercero_documento            text,
  puesto_id                    bigint         REFERENCES public.puestos(id) ON DELETE RESTRICT,
  atribucion_estado            text           NOT NULL DEFAULT 'VERIFICADA'
                                              CHECK (atribucion_estado IN ('VERIFICADA', 'AMBIGUA', 'SIN_PUESTO', 'TERCERO')),
  estado                       text           NOT NULL DEFAULT 'REGISTRADO_PENDIENTE'
                                              CHECK (estado IN (
                                                'BORRADOR',
                                                'REGISTRADO_PENDIENTE',
                                                'OBSERVADO',
                                                'CONCILIADO_EXISTENTE',
                                                'RECONOCIDO_FALTANTE',
                                                'ANULADO'
                                              )),
  total_general                numeric(12,2)  NOT NULL DEFAULT 0,
  subtotal_efectivo            numeric(12,2)  NOT NULL DEFAULT 0 CHECK (subtotal_efectivo >= 0),
  subtotal_transferencia       numeric(12,2)  NOT NULL DEFAULT 0 CHECK (subtotal_transferencia >= 0),
  transferencia_sin_referencia boolean        NOT NULL DEFAULT false,
  fuente_documento             text           NOT NULL CHECK (length(trim(fuente_documento)) >= 3),
  archivo_caja_fecha           date,
  observacion                  text,
  pago_erp_vinculado_id        bigint         REFERENCES public.pagos(id) ON DELETE RESTRICT,
  evidencia_conciliacion       text,
  saldo_inicial_cubierto       boolean        NOT NULL DEFAULT false,
  version_actual               integer        NOT NULL DEFAULT 1,
  idempotency_key              uuid           NOT NULL UNIQUE,
  idempotency_hash             text           NOT NULL,
  idempotency_actor            uuid           NOT NULL,
  digitado_at                  timestamptz    NOT NULL DEFAULT now(),
  digitado_por                 uuid           NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  revisado_at                  timestamptz,
  revisado_por                 uuid           REFERENCES auth.users(id) ON DELETE RESTRICT,
  anulado_at                   timestamptz,
  anulado_por                  uuid           REFERENCES auth.users(id) ON DELETE RESTRICT,
  motivo_anulacion             text,
  updated_at                   timestamptz    NOT NULL DEFAULT now(),
  CONSTRAINT uq_rh_talonario_numero UNIQUE (talonario_id, numero_normalizado),
  CONSTRAINT chk_rh_total_positivo CHECK (
    (estado = 'ANULADO' AND total_general >= 0)
    OR
    (estado <> 'ANULADO' AND total_general > 0)
  ),
  CONSTRAINT chk_rh_pagador_consistente CHECK (
    (tipo_pagador = 'socio' AND socio_id IS NOT NULL AND inquilino_id IS NULL)
    OR (tipo_pagador = 'inquilino' AND inquilino_id IS NOT NULL AND socio_id IS NULL)
    OR (tipo_pagador = 'tercero' AND socio_id IS NULL AND inquilino_id IS NULL AND length(trim(coalesce(tercero_nombre, ''))) >= 2)
  ),
  CONSTRAINT chk_rh_totales_consistentes CHECK (
    round(subtotal_efectivo + subtotal_transferencia, 2) = round(total_general, 2)
  ),
  CONSTRAINT chk_rh_anulacion_consistente CHECK (
    (estado <> 'ANULADO' AND anulado_at IS NULL AND anulado_por IS NULL AND motivo_anulacion IS NULL)
    OR
    (estado = 'ANULADO' AND anulado_at IS NOT NULL AND anulado_por IS NOT NULL AND length(trim(coalesce(motivo_anulacion, ''))) >= 5)
  )
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_rh_pago_erp_conciliado
  ON public.recibos_historicos (pago_erp_vinculado_id)
  WHERE estado = 'CONCILIADO_EXISTENTE' AND pago_erp_vinculado_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_rh_fecha_recibo ON public.recibos_historicos (fecha_recibo, estado);
CREATE INDEX IF NOT EXISTS idx_rh_digitado_at ON public.recibos_historicos (digitado_at DESC);
CREATE INDEX IF NOT EXISTS idx_rh_socio ON public.recibos_historicos (socio_id) WHERE socio_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_rh_inquilino ON public.recibos_historicos (inquilino_id) WHERE inquilino_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_rh_pago_erp ON public.recibos_historicos (pago_erp_vinculado_id) WHERE pago_erp_vinculado_id IS NOT NULL;

-- -----------------------------------------------------------------------------
-- 4. Detalle por línea de concepto y método de pago
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.recibos_historicos_detalle (
  id                     bigserial      PRIMARY KEY,
  recibo_historico_id    bigint         NOT NULL REFERENCES public.recibos_historicos(id) ON DELETE RESTRICT,
  linea_numero           integer        NOT NULL CHECK (linea_numero > 0),
  concepto_id            bigint         REFERENCES public.conceptos(id) ON DELETE RESTRICT,
  concepto_descripcion   text           NOT NULL CHECK (length(trim(concepto_descripcion)) >= 2),
  periodo_anio           smallint       CHECK (periodo_anio IS NULL OR periodo_anio BETWEEN 2016 AND 2100),
  periodo_mes            smallint       CHECK (periodo_mes IS NULL OR periodo_mes BETWEEN 1 AND 12),
  monto                  numeric(12,2)  NOT NULL CHECK (monto > 0),
  metodo_pago            text           NOT NULL CHECK (metodo_pago IN ('Efectivo', 'Transferencia')),
  referencia_bancaria    text,
  monto_por_cobrar_id    bigint         REFERENCES public.montos_por_cobrar(id) ON DELETE RESTRICT,
  observacion            text,
  created_at             timestamptz    NOT NULL DEFAULT now(),
  CONSTRAINT uq_rh_detalle_linea UNIQUE (recibo_historico_id, linea_numero)
);

CREATE INDEX IF NOT EXISTS idx_rh_detalle_recibo ON public.recibos_historicos_detalle (recibo_historico_id);
CREATE INDEX IF NOT EXISTS idx_rh_detalle_periodo ON public.recibos_historicos_detalle (periodo_anio, periodo_mes);

-- -----------------------------------------------------------------------------
-- 5. Historial append-only de versiones y eventos del recibo histórico
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.recibos_historicos_versiones (
  id                     bigserial    PRIMARY KEY,
  recibo_historico_id    bigint       NOT NULL REFERENCES public.recibos_historicos(id) ON DELETE RESTRICT,
  version_numero         integer      NOT NULL CHECK (version_numero > 0),
  tipo_evento            text         NOT NULL CHECK (tipo_evento IN ('CREACION', 'EDICION', 'REVISION_ESTADO', 'ANULACION', 'REVERSION_ESTADO')),
  estado_anterior        text,
  estado_nuevo           text         NOT NULL,
  motivo                 text,
  snapshot_antes         jsonb,
  snapshot_despues       jsonb        NOT NULL,
  actor_id               uuid         NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  created_at             timestamptz  NOT NULL DEFAULT now(),
  CONSTRAINT uq_rh_version_num UNIQUE (recibo_historico_id, version_numero)
);

-- Auditoría general del ERP
DROP TRIGGER IF EXISTS trg_audit_rh_talonarios ON public.recibos_historicos_talonarios;
CREATE TRIGGER trg_audit_rh_talonarios
  AFTER INSERT OR UPDATE OR DELETE ON public.recibos_historicos_talonarios
  FOR EACH ROW EXECUTE FUNCTION public.log_audit_action();

DROP TRIGGER IF EXISTS trg_audit_rh_metas ON public.recibos_historicos_metas;
CREATE TRIGGER trg_audit_rh_metas
  AFTER INSERT OR UPDATE OR DELETE ON public.recibos_historicos_metas
  FOR EACH ROW EXECUTE FUNCTION public.log_audit_action();

DROP TRIGGER IF EXISTS trg_audit_rh_cabecera ON public.recibos_historicos;
CREATE TRIGGER trg_audit_rh_cabecera
  AFTER INSERT OR UPDATE OR DELETE ON public.recibos_historicos
  FOR EACH ROW EXECUTE FUNCTION public.log_audit_action();

DROP TRIGGER IF EXISTS trg_audit_rh_versiones ON public.recibos_historicos_versiones;
CREATE TRIGGER trg_audit_rh_versiones
  AFTER INSERT OR UPDATE OR DELETE ON public.recibos_historicos_versiones
  FOR EACH ROW EXECUTE FUNCTION public.log_audit_action();

-- RLS estricta: solo lectura directa a roles activos autorizados; escritura 100% vía RPC SECURITY DEFINER
ALTER TABLE public.recibos_historicos_talonarios ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.recibos_historicos_metas ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.recibos_historicos ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.recibos_historicos_detalle ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.recibos_historicos_versiones ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.recibos_historicos_talonarios FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.recibos_historicos_metas FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.recibos_historicos FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.recibos_historicos_detalle FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.recibos_historicos_versiones FROM PUBLIC, anon, authenticated;

GRANT SELECT ON public.recibos_historicos_talonarios TO authenticated;
GRANT SELECT ON public.recibos_historicos_metas TO authenticated;
GRANT SELECT ON public.recibos_historicos TO authenticated;
GRANT SELECT ON public.recibos_historicos_detalle TO authenticated;
GRANT SELECT ON public.recibos_historicos_versiones TO authenticated;

DROP POLICY IF EXISTS pol_rh_talonarios_select ON public.recibos_historicos_talonarios;
CREATE POLICY pol_rh_talonarios_select ON public.recibos_historicos_talonarios
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.perfiles pr
      WHERE pr.id = auth.uid() AND pr.activo IS TRUE
        AND pr.rol::text IN ('Administrador', 'Caja', 'Asistente')
    )
  );

DROP POLICY IF EXISTS pol_rh_metas_select ON public.recibos_historicos_metas;
CREATE POLICY pol_rh_metas_select ON public.recibos_historicos_metas
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.perfiles pr
      WHERE pr.id = auth.uid() AND pr.activo IS TRUE
        AND pr.rol::text IN ('Administrador', 'Caja', 'Asistente')
    )
  );

DROP POLICY IF EXISTS pol_rh_cabecera_select ON public.recibos_historicos;
CREATE POLICY pol_rh_cabecera_select ON public.recibos_historicos
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.perfiles pr
      WHERE pr.id = auth.uid() AND pr.activo IS TRUE
        AND pr.rol::text IN ('Administrador', 'Caja', 'Asistente')
    )
  );

DROP POLICY IF EXISTS pol_rh_detalle_select ON public.recibos_historicos_detalle;
CREATE POLICY pol_rh_detalle_select ON public.recibos_historicos_detalle
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.perfiles pr
      WHERE pr.id = auth.uid() AND pr.activo IS TRUE
        AND pr.rol::text IN ('Administrador', 'Caja', 'Asistente')
    )
  );

DROP POLICY IF EXISTS pol_rh_versiones_select ON public.recibos_historicos_versiones;
CREATE POLICY pol_rh_versiones_select ON public.recibos_historicos_versiones
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.perfiles pr
      WHERE pr.id = auth.uid() AND pr.activo IS TRUE
        AND pr.rol::text IN ('Administrador', 'Caja', 'Asistente')
    )
  );

-- -----------------------------------------------------------------------------
-- 6. Funciones auxiliares internas
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_rh_normalizar_numero(p_numero text)
RETURNS text
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT upper(regexp_replace(trim(coalesce(p_numero, '')), '\s+', '', 'g'));
$$;

REVOKE ALL ON FUNCTION public.fn_rh_normalizar_numero(text) FROM PUBLIC, anon;

CREATE OR REPLACE FUNCTION public.fn_rh_atribucion_historica(
  p_puesto_id    bigint,
  p_fecha        date,
  p_tipo_pagador text,
  p_persona_id   bigint
)
RETURNS text
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_cnt_inq   integer := 0;
  v_match_inq boolean := false;
  v_cnt_soc   integer := 0;
  v_match_soc boolean := false;
BEGIN
  IF p_tipo_pagador = 'tercero' THEN
    RETURN 'TERCERO';
  END IF;
  IF p_puesto_id IS NULL THEN
    RETURN 'SIN_PUESTO';
  END IF;

  SELECT
    count(*),
    coalesce(bool_or(ha.inquilino_id = p_persona_id), false)
  INTO v_cnt_inq, v_match_inq
  FROM public.historial_arriendos ha
  WHERE ha.puesto_id = p_puesto_id
    AND ha.fecha_inicio <= p_fecha
    AND (ha.fecha_fin IS NULL OR ha.fecha_fin >= p_fecha);

  SELECT
    count(*),
    coalesce(bool_or(ht.socio_id = p_persona_id), false)
  INTO v_cnt_soc, v_match_soc
  FROM public.historial_titularidad ht
  WHERE ht.puesto_id = p_puesto_id
    AND ht.fecha_inicio <= p_fecha
    AND (ht.fecha_fin IS NULL OR ht.fecha_fin >= p_fecha);

  IF p_tipo_pagador = 'inquilino' THEN
    IF v_cnt_inq = 1 AND v_match_inq THEN
      RETURN 'VERIFICADA';
    END IF;
    RETURN 'AMBIGUA';
  END IF;

  IF v_cnt_soc = 1 AND v_match_soc THEN
    RETURN 'VERIFICADA';
  END IF;

  RETURN 'AMBIGUA';
END;
$$;

-- Función auxiliar estrictamente interna (no expuesta a authenticated/anon)
REVOKE ALL ON FUNCTION public.fn_rh_atribucion_historica(bigint,date,text,bigint) FROM PUBLIC, anon, authenticated;

-- Helper compartido de validación de fecha de recibo contra talonario y fecha Lima (R2 + R3)
CREATE OR REPLACE FUNCTION public.fn_rh_validar_fecha_talonario(
  p_talonario_id    bigint,
  p_fecha_recibo    date,
  p_rol             text,
  p_excepcion_fecha boolean,
  p_excepcion_motivo text
)
RETURNS record
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_tal     record;
  v_hoy     date := (now() AT TIME ZONE 'America/Lima')::date;
  v_lim_sup date;
BEGIN
  SELECT * INTO v_tal
  FROM public.recibos_historicos_talonarios t
  WHERE t.id = p_talonario_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Talonario #% no encontrado.', p_talonario_id;
  END IF;

  IF p_fecha_recibo IS NULL THEN
    RAISE EXCEPTION 'La fecha real del recibo físico es obligatoria.';
  END IF;

  v_lim_sup := coalesce(v_tal.fecha_corte_real, v_hoy);
  IF p_fecha_recibo < v_tal.fecha_inicio_habilitada OR p_fecha_recibo > v_lim_sup OR p_fecha_recibo > v_hoy THEN
    IF NOT coalesce(p_excepcion_fecha, false) OR p_rol IS DISTINCT FROM 'Administrador'
       OR length(trim(coalesce(p_excepcion_motivo, ''))) < 5 THEN
      RAISE EXCEPTION 'La fecha % está fuera del rango habilitado (% .. %) del talonario %; requiere excepción autorizada por Administrador.',
        p_fecha_recibo, v_tal.fecha_inicio_habilitada, v_lim_sup, v_tal.codigo_talonario;
    END IF;
  END IF;

  RETURN v_tal;
END;
$$;

REVOKE ALL ON FUNCTION public.fn_rh_validar_fecha_talonario(bigint,date,text,boolean,text) FROM PUBLIC, anon, authenticated;

-- -----------------------------------------------------------------------------
-- 7. RPCs de Talonarios y Metas (R3)
-- -----------------------------------------------------------------------------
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

CREATE OR REPLACE FUNCTION public.rpc_rh_guardar_meta_avance(
  p_anio                     integer,
  p_mes                      integer  DEFAULT NULL,
  p_talonario_id             bigint   DEFAULT NULL,
  p_cantidad_esperada        integer  DEFAULT 1,
  p_monto_cierre_referencia  numeric  DEFAULT NULL,
  p_fuente_confirmacion      text     DEFAULT NULL,
  p_fecha_confirmacion       date     DEFAULT NULL,
  p_observacion              text     DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_actor uuid := auth.uid();
  v_id    bigint;
BEGIN
  IF v_actor IS NULL OR public.get_my_rol() IS DISTINCT FROM 'Administrador'
     OR NOT EXISTS (SELECT 1 FROM public.perfiles pr WHERE pr.id = v_actor AND pr.activo IS TRUE) THEN
    RAISE EXCEPTION 'Acceso denegado: solo Administrador puede confirmar metas históricas.';
  END IF;

  IF p_cantidad_esperada IS NULL OR p_cantidad_esperada <= 0 THEN
    RAISE EXCEPTION 'La cantidad esperada debe ser mayor a 0.';
  END IF;
  IF p_fuente_confirmacion IS NULL OR length(trim(p_fuente_confirmacion)) < 3 THEN
    RAISE EXCEPTION 'Debe indicar la fuente de confirmación de la meta.';
  END IF;

  PERFORM set_config('app.audit_motivo', trim(p_fuente_confirmacion), true);

  INSERT INTO public.recibos_historicos_metas (
    anio, mes, talonario_id, cantidad_esperada, monto_cierre_referencia,
    fuente_confirmacion, fecha_confirmacion, confirmado_por, observacion
  ) VALUES (
    p_anio::smallint, p_mes::smallint, p_talonario_id, p_cantidad_esperada, p_monto_cierre_referencia,
    trim(p_fuente_confirmacion), coalesce(p_fecha_confirmacion, (now() AT TIME ZONE 'America/Lima')::date),
    v_actor, nullif(trim(p_observacion), '')
  )
  ON CONFLICT (anio, COALESCE(mes, 0), COALESCE(talonario_id, 0))
  DO UPDATE SET
    cantidad_esperada       = EXCLUDED.cantidad_esperada,
    monto_cierre_referencia = EXCLUDED.monto_cierre_referencia,
    fuente_confirmacion     = EXCLUDED.fuente_confirmacion,
    fecha_confirmacion      = EXCLUDED.fecha_confirmacion,
    confirmado_por          = v_actor,
    observacion             = EXCLUDED.observacion,
    updated_at              = now()
  RETURNING id INTO v_id;

  RETURN jsonb_build_object('ok', true, 'meta_id', v_id);
END;
$$;

REVOKE ALL ON FUNCTION public.rpc_rh_guardar_meta_avance(integer,integer,bigint,integer,numeric,text,date,text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_rh_guardar_meta_avance(integer,integer,bigint,integer,numeric,text,date,text) TO authenticated;

-- -----------------------------------------------------------------------------
-- 8. Búsqueda de candidatos duplicados en ERP y en recibos históricos
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rpc_rh_buscar_candidatos_erp(
  p_talonario_id        bigint  DEFAULT NULL,
  p_numero_fisico       text    DEFAULT NULL,
  p_fecha_recibo        date    DEFAULT NULL,
  p_tipo_pagador        text    DEFAULT NULL,
  p_persona_id          bigint  DEFAULT NULL,
  p_puesto_id           bigint  DEFAULT NULL,
  p_monto_total         numeric DEFAULT NULL,
  p_referencia_bancaria text    DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_actor    uuid := auth.uid();
  v_num_norm text := public.fn_rh_normalizar_numero(p_numero_fisico);
  v_ref_norm text := upper(nullif(trim(coalesce(p_referencia_bancaria, '')), ''));
  v_hist     jsonb;
  v_pagos    jsonb;
BEGIN
  IF v_actor IS NULL
     OR NOT EXISTS (
       SELECT 1 FROM public.perfiles pr
       WHERE pr.id = v_actor AND pr.activo IS TRUE
         AND pr.rol::text IN ('Administrador', 'Caja', 'Asistente')
     ) THEN
    RAISE EXCEPTION 'Acceso denegado.';
  END IF;

  SELECT coalesce(jsonb_agg(row_to_json(h)), '[]'::jsonb)
  INTO v_hist
  FROM (
    SELECT
      rh.id,
      rh.talonario_id,
      rh.serie_fisica,
      rh.numero_fisico,
      rh.fecha_recibo,
      rh.tipo_pagador,
      rh.total_general,
      rh.estado,
      CASE
        WHEN p_talonario_id IS NOT NULL AND rh.talonario_id = p_talonario_id AND v_num_norm <> '' AND rh.numero_normalizado = v_num_norm
          THEN 'DUPLICADO_EXACTO_TALONARIO'
        WHEN v_num_norm <> '' AND rh.numero_normalizado = v_num_norm
          THEN 'MISMO_NUMERO_OTRA_SERIE'
        ELSE 'COINCIDENCIA_PARCIAL'
      END AS tipo_coincidencia
    FROM public.recibos_historicos rh
    WHERE (
      (v_num_norm <> '' AND rh.numero_normalizado = v_num_norm)
      OR (
        p_fecha_recibo IS NOT NULL
        AND rh.fecha_recibo BETWEEN (p_fecha_recibo - 3) AND (p_fecha_recibo + 3)
        AND (
          (p_tipo_pagador = 'socio' AND p_persona_id IS NOT NULL AND rh.socio_id = p_persona_id)
          OR (p_tipo_pagador = 'inquilino' AND p_persona_id IS NOT NULL AND rh.inquilino_id = p_persona_id)
          OR (p_puesto_id IS NOT NULL AND rh.puesto_id = p_puesto_id)
        )
        AND (p_monto_total IS NULL OR abs(rh.total_general - p_monto_total) <= 1.00)
      )
    )
    ORDER BY rh.id DESC
    LIMIT 10
  ) h;

  SELECT coalesce(jsonb_agg(row_to_json(pg)), '[]'::jsonb)
  INTO v_pagos
  FROM (
    SELECT
      p.id AS pago_id,
      p.codigo_transaccion,
      (p.fecha_pago AT TIME ZONE 'America/Lima')::date AS fecha_lima,
      p.monto_total,
      p.metodo_pago,
      p.comprobante,
      p.observacion,
      p.puesto_id,
      p.socio_id,
      p.inquilino_id,
      (p.deleted_at IS NOT NULL) AS anulado,
      EXISTS (
        SELECT 1 FROM public.recibos_historicos rh2
        WHERE rh2.pago_erp_vinculado_id = p.id AND rh2.estado = 'CONCILIADO_EXISTENTE'
      ) AS ya_vinculado,
      CASE
        WHEN p.deleted_at IS NOT NULL THEN 'ANULADO_NO_ELEGIBLE'
        WHEN v_ref_norm IS NOT NULL AND upper(trim(coalesce(p.comprobante, ''))) = v_ref_norm
          AND p_monto_total IS NOT NULL AND round(p.monto_total, 2) = round(p_monto_total, 2)
          THEN 'PROBABLE_REFERENCIA_Y_MONTO'
        WHEN v_num_norm <> '' AND (
          upper(coalesce(p.observacion, '')) LIKE '%' || v_num_norm || '%'
          OR upper(coalesce(p.comprobante, '')) LIKE '%' || v_num_norm || '%'
        ) AND (p_monto_total IS NULL OR round(p.monto_total, 2) = round(p_monto_total, 2))
          THEN 'PROBABLE_NUMERO_Y_MONTO'
        ELSE 'DUDOSA_REQUIERE_REVISION'
      END AS confianza
    FROM public.pagos p
    WHERE (
      (v_ref_norm IS NOT NULL AND upper(trim(coalesce(p.comprobante, ''))) = v_ref_norm)
      OR (
        v_num_norm <> '' AND (
          upper(coalesce(p.observacion, '')) LIKE '%' || v_num_norm || '%'
          OR upper(coalesce(p.comprobante, '')) LIKE '%' || v_num_norm || '%'
        )
      )
      OR (
        p_fecha_recibo IS NOT NULL
        AND (p.fecha_pago AT TIME ZONE 'America/Lima')::date BETWEEN (p_fecha_recibo - 7) AND (p_fecha_recibo + 7)
        AND (
          (p_tipo_pagador = 'socio' AND p_persona_id IS NOT NULL AND p.socio_id = p_persona_id)
          OR (p_tipo_pagador = 'inquilino' AND p_persona_id IS NOT NULL AND p.inquilino_id = p_persona_id)
          OR (p_puesto_id IS NOT NULL AND p.puesto_id = p_puesto_id)
        )
        AND (p_monto_total IS NULL OR abs(p.monto_total - p_monto_total) <= 5.00)
      )
    )
    ORDER BY p.fecha_pago DESC
    LIMIT 15
  ) pg;

  RETURN jsonb_build_object(
    'duplicados_historicos', v_hist,
    'candidatos_erp', v_pagos
  );
END;
$$;

REVOKE ALL ON FUNCTION public.rpc_rh_buscar_candidatos_erp(bigint,text,date,text,bigint,bigint,numeric,text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_rh_buscar_candidatos_erp(bigint,text,date,text,bigint,bigint,numeric,text) TO authenticated;

-- -----------------------------------------------------------------------------
-- 9. RPC: Registrar recibo físico histórico (idempotente y concurrent-safe, R2+R5)
-- -----------------------------------------------------------------------------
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

  -- R5: hash completo de todos los campos materiales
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

  -- R5: Adquirir lock de idempotencia y número ANTES de insertar, y verificar dentro del lock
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

  -- Recalcular totales en servidor desde líneas (permite 0 líneas solo si ANULADO sin importe legible)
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

-- -----------------------------------------------------------------------------
-- 10. RPC: Editar recibo histórico (revalida fecha/talonario y vuelve verificados a revisión, R2)
-- -----------------------------------------------------------------------------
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

  -- R2: Revalidar fecha contra talonario y tipo de pagador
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

  -- R2: Si estaba verificado (CONCILIADO_EXISTENTE o RECONOCIDO_FALTANTE), volver a REGISTRADO_PENDIENTE e invalidar vínculo/evidencia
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

-- -----------------------------------------------------------------------------
-- 11. RPC: Revisar / conciliar / anular recibo histórico (solo Administrador, R2)
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rpc_rh_revisar_estado_recibo(
  p_recibo_id               bigint,
  p_nuevo_estado            text,
  p_motivo                  text,
  p_pago_erp_vinculado_id   bigint      DEFAULT NULL,
  p_saldo_inicial_cubierto  boolean     DEFAULT false,
  p_evidencia_conciliacion  text        DEFAULT NULL,
  p_expected_updated_at     timestamptz DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_actor       uuid := auth.uid();
  v_rec         record;
  v_pago        record;
  v_nueva_ver   integer;
  v_tipo_evento text;
  v_evid        text := trim(coalesce(p_evidencia_conciliacion, ''));
BEGIN
  IF v_actor IS NULL OR public.get_my_rol() IS DISTINCT FROM 'Administrador'
     OR NOT EXISTS (SELECT 1 FROM public.perfiles pr WHERE pr.id = v_actor AND pr.activo IS TRUE) THEN
    RAISE EXCEPTION 'Acceso denegado: solo Administrador puede aprobar conciliaciones o cambiar estados de revisión.';
  END IF;

  IF p_nuevo_estado NOT IN ('REGISTRADO_PENDIENTE', 'OBSERVADO', 'CONCILIADO_EXISTENTE', 'RECONOCIDO_FALTANTE', 'ANULADO') THEN
    RAISE EXCEPTION 'Estado de revisión inválido: %.', p_nuevo_estado;
  END IF;
  IF p_motivo IS NULL OR length(trim(p_motivo)) < 5 THEN
    RAISE EXCEPTION 'El motivo de revisión es obligatorio (mínimo 5 caracteres).';
  END IF;

  SELECT * INTO v_rec
  FROM public.recibos_historicos rh
  WHERE rh.id = p_recibo_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Recibo histórico #% no encontrado.', p_recibo_id;
  END IF;

  IF p_expected_updated_at IS NOT NULL AND v_rec.updated_at IS DISTINCT FROM p_expected_updated_at THEN
    RAISE EXCEPTION 'Conflicto de concurrencia: el recibo #% fue actualizado por otro usuario.', p_recibo_id;
  END IF;

  IF p_nuevo_estado = 'CONCILIADO_EXISTENTE' THEN
    IF p_pago_erp_vinculado_id IS NULL AND NOT coalesce(p_saldo_inicial_cubierto, false) THEN
      RAISE EXCEPTION 'Para marcar CONCILIADO_EXISTENTE debe vincular un pago ERP vigente o confirmar saldo_inicial_cubierto.';
    END IF;
    IF p_pago_erp_vinculado_id IS NOT NULL AND coalesce(p_saldo_inicial_cubierto, false) THEN
      RAISE EXCEPTION 'Indique vínculo a pago ERP o saldo_inicial_cubierto, no ambos.';
    END IF;
    IF length(v_evid) < 5 THEN
      RAISE EXCEPTION 'Debe documentar la evidencia de conciliación (mínimo 5 caracteres).';
    END IF;

    IF p_pago_erp_vinculado_id IS NOT NULL THEN
      SELECT * INTO v_pago
      FROM public.pagos p
      WHERE p.id = p_pago_erp_vinculado_id
      FOR SHARE;

      IF NOT FOUND THEN
        RAISE EXCEPTION 'El pago ERP vinculado #% no existe.', p_pago_erp_vinculado_id;
      END IF;
      IF v_pago.deleted_at IS NOT NULL THEN
        RAISE EXCEPTION 'No se puede conciliar contra el pago #% porque está ANULADO.', p_pago_erp_vinculado_id;
      END IF;
      IF (v_rec.tipo_pagador = 'socio' AND v_pago.socio_id IS DISTINCT FROM v_rec.socio_id)
         OR (v_rec.tipo_pagador = 'inquilino' AND v_pago.inquilino_id IS DISTINCT FROM v_rec.inquilino_id) THEN
        RAISE EXCEPTION 'El pago ERP #% pertenece a otro pagador; no es elegible para este recibo.', p_pago_erp_vinculado_id;
      END IF;
      IF round(v_pago.monto_total, 2) <> round(v_rec.total_general, 2) THEN
        RAISE EXCEPTION 'El monto del pago ERP #% (S/ %) no coincide exactamente con el recibo (S/ %); derive coincidencias parciales a OBSERVADO.',
          p_pago_erp_vinculado_id, v_pago.monto_total, v_rec.total_general;
      END IF;
      IF EXISTS (
        SELECT 1 FROM public.recibos_historicos rh2
        WHERE rh2.pago_erp_vinculado_id = p_pago_erp_vinculado_id
          AND rh2.estado = 'CONCILIADO_EXISTENTE'
          AND rh2.id <> p_recibo_id
      ) THEN
        RAISE EXCEPTION 'El pago ERP #% ya está conciliado con otro recibo histórico.', p_pago_erp_vinculado_id;
      END IF;
    ELSE
      IF length(v_evid) < 10 THEN
        RAISE EXCEPTION 'La conciliación por saldo inicial cubierto requiere evidencia detallada (mínimo 10 caracteres).';
      END IF;
    END IF;
  END IF;

  IF p_nuevo_estado = 'RECONOCIDO_FALTANTE' THEN
    IF v_rec.total_general <= 0 THEN
      RAISE EXCEPTION 'No se puede reconocer como ingreso faltante un recibo sin importe > 0.';
    END IF;
    IF length(v_evid) < 5 THEN
      RAISE EXCEPTION 'Todo reconocimiento como ingreso faltante requiere evidencia documental explícita (mínimo 5 caracteres).';
    END IF;
    IF v_rec.atribucion_estado = 'AMBIGUA' THEN
      RAISE EXCEPTION 'El recibo tiene atribución AMBIGUA: resuelva primero el pagador/puesto o manténgalo en OBSERVADO.';
    END IF;
    IF v_rec.transferencia_sin_referencia IS TRUE AND length(v_evid) < 10 THEN
      RAISE EXCEPTION 'Recibo con transferencia sin referencia bancaria: requiere confirmación documental detallada (mínimo 10 caracteres) para reconocerlo.';
    END IF;
  END IF;

  v_nueva_ver := v_rec.version_actual + 1;
  v_tipo_evento := CASE
    WHEN p_nuevo_estado = 'ANULADO' THEN 'ANULACION'
    WHEN v_rec.estado IN ('CONCILIADO_EXISTENTE', 'RECONOCIDO_FALTANTE', 'ANULADO') AND p_nuevo_estado IN ('REGISTRADO_PENDIENTE', 'OBSERVADO') THEN 'REVERSION_ESTADO'
    ELSE 'REVISION_ESTADO'
  END;

  PERFORM set_config('app.audit_motivo', trim(p_motivo), true);

  UPDATE public.recibos_historicos
  SET estado                 = p_nuevo_estado,
      pago_erp_vinculado_id  = CASE WHEN p_nuevo_estado = 'CONCILIADO_EXISTENTE' THEN p_pago_erp_vinculado_id ELSE NULL END,
      saldo_inicial_cubierto = CASE WHEN p_nuevo_estado = 'CONCILIADO_EXISTENTE' THEN coalesce(p_saldo_inicial_cubierto, false) ELSE false END,
      evidencia_conciliacion = coalesce(nullif(v_evid, ''), v_rec.evidencia_conciliacion),
      revisado_at            = now(),
      revisado_por           = v_actor,
      anulado_at             = CASE WHEN p_nuevo_estado = 'ANULADO' THEN now() ELSE NULL END,
      anulado_por            = CASE WHEN p_nuevo_estado = 'ANULADO' THEN v_actor ELSE NULL END,
      motivo_anulacion       = CASE WHEN p_nuevo_estado = 'ANULADO' THEN trim(p_motivo) ELSE NULL END,
      version_actual         = v_nueva_ver,
      updated_at             = now()
  WHERE id = p_recibo_id;

  INSERT INTO public.recibos_historicos_versiones (
    recibo_historico_id, version_numero, tipo_evento, estado_anterior, estado_nuevo,
    motivo, snapshot_antes, snapshot_despues, actor_id
  ) VALUES (
    p_recibo_id, v_nueva_ver, v_tipo_evento, v_rec.estado, p_nuevo_estado, trim(p_motivo),
    jsonb_build_object('estado', v_rec.estado, 'pago_erp_vinculado_id', v_rec.pago_erp_vinculado_id, 'saldo_inicial_cubierto', v_rec.saldo_inicial_cubierto),
    jsonb_build_object('estado', p_nuevo_estado, 'pago_erp_vinculado_id', p_pago_erp_vinculado_id, 'saldo_inicial_cubierto', p_saldo_inicial_cubierto, 'evidencia', v_evid),
    v_actor
  );

  RETURN jsonb_build_object('ok', true, 'recibo_id', p_recibo_id, 'estado', p_nuevo_estado, 'version_actual', v_nueva_ver);
END;
$$;

REVOKE ALL ON FUNCTION public.rpc_rh_revisar_estado_recibo(bigint,text,text,bigint,boolean,text,timestamptz) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_rh_revisar_estado_recibo(bigint,text,text,bigint,boolean,text,timestamptz) TO authenticated;

-- -----------------------------------------------------------------------------
-- 12. RPCs: Listado paginado, Detalle (codigo_puesto), Panel de Avance y Reporte
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rpc_rh_listar_recibos(
  p_fecha_desde   date    DEFAULT NULL,
  p_fecha_hasta   date    DEFAULT NULL,
  p_talonario_id  bigint  DEFAULT NULL,
  p_numero        text    DEFAULT NULL,
  p_estado        text    DEFAULT NULL,
  p_tipo_pagador  text    DEFAULT NULL,
  p_operador_id   uuid    DEFAULT NULL,
  p_metodo_pago   text    DEFAULT NULL,
  p_texto         text    DEFAULT NULL,
  p_limit         integer DEFAULT 50,
  p_offset        integer DEFAULT 0
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_actor uuid := auth.uid();
  v_num   text := public.fn_rh_normalizar_numero(p_numero);
  v_txt   text := nullif(trim(coalesce(p_texto, '')), '');
  v_total integer;
  v_items jsonb;
BEGIN
  IF v_actor IS NULL
     OR NOT EXISTS (
       SELECT 1 FROM public.perfiles pr
       WHERE pr.id = v_actor AND pr.activo IS TRUE
         AND pr.rol::text IN ('Administrador', 'Caja', 'Asistente')
     ) THEN
    RAISE EXCEPTION 'Acceso denegado.';
  END IF;

  SELECT count(*)::integer
  INTO v_total
  FROM public.recibos_historicos rh
  LEFT JOIN public.socios s ON s.id = rh.socio_id
  LEFT JOIN public.inquilinos i ON i.id = rh.inquilino_id
  LEFT JOIN public.puestos pu ON pu.id = rh.puesto_id
  WHERE (p_fecha_desde IS NULL OR rh.fecha_recibo >= p_fecha_desde)
    AND (p_fecha_hasta IS NULL OR rh.fecha_recibo <= p_fecha_hasta)
    AND (p_talonario_id IS NULL OR rh.talonario_id = p_talonario_id)
    AND (v_num = '' OR rh.numero_normalizado LIKE '%' || v_num || '%')
    AND (p_estado IS NULL OR p_estado = '' OR rh.estado = p_estado)
    AND (p_tipo_pagador IS NULL OR p_tipo_pagador = '' OR rh.tipo_pagador = p_tipo_pagador)
    AND (p_operador_id IS NULL OR rh.digitado_por = p_operador_id)
    AND (
      p_metodo_pago IS NULL OR p_metodo_pago = ''
      OR (p_metodo_pago = 'Efectivo' AND rh.subtotal_efectivo > 0)
      OR (p_metodo_pago = 'Transferencia' AND rh.subtotal_transferencia > 0)
    )
    AND (
      v_txt IS NULL
      OR rh.numero_fisico ILIKE '%' || v_txt || '%'
      OR coalesce(s.nombres || ' ' || s.apellidos, i.nombres || ' ' || i.apellidos, rh.tercero_nombre, '') ILIKE '%' || v_txt || '%'
      OR coalesce(pu.codigo_puesto, '') ILIKE '%' || v_txt || '%'
      OR EXISTS (
        SELECT 1 FROM public.recibos_historicos_detalle d
        WHERE d.recibo_historico_id = rh.id AND d.concepto_descripcion ILIKE '%' || v_txt || '%'
      )
    );

  SELECT coalesce(jsonb_agg(row_to_json(q) ORDER BY q.fecha_recibo DESC, q.id DESC), '[]'::jsonb)
  INTO v_items
  FROM (
    SELECT
      rh.id,
      rh.talonario_id,
      tl.codigo_talonario,
      rh.serie_fisica,
      rh.numero_fisico,
      rh.fecha_recibo,
      (rh.digitado_at AT TIME ZONE 'America/Lima')::date AS fecha_digitacion,
      rh.digitado_at,
      rh.digitado_por,
      op.nombres AS operador_nombre,
      rh.tipo_pagador,
      rh.socio_id,
      rh.inquilino_id,
      CASE
        WHEN rh.tipo_pagador = 'socio' THEN s.nombres || ' ' || s.apellidos
        WHEN rh.tipo_pagador = 'inquilino' THEN i.nombres || ' ' || i.apellidos
        ELSE rh.tercero_nombre
      END AS pagador_nombre,
      pu.codigo_puesto AS numero_puesto,
      rh.atribucion_estado,
      rh.estado,
      rh.total_general,
      rh.subtotal_efectivo,
      rh.subtotal_transferencia,
      rh.transferencia_sin_referencia,
      rh.pago_erp_vinculado_id,
      rh.saldo_inicial_cubierto,
      (
        rh.estado = 'CONCILIADO_EXISTENTE'
        AND rh.pago_erp_vinculado_id IS NOT NULL
        AND EXISTS (
          SELECT 1 FROM public.pagos p
          WHERE p.id = rh.pago_erp_vinculado_id
            AND (p.deleted_at IS NOT NULL OR round(p.monto_total, 2) <> round(rh.total_general, 2))
        )
      ) AS enlace_erp_invalido,
      rh.version_actual,
      rh.updated_at
    FROM public.recibos_historicos rh
    JOIN public.recibos_historicos_talonarios tl ON tl.id = rh.talonario_id
    LEFT JOIN public.perfiles op ON op.id = rh.digitado_por
    LEFT JOIN public.socios s ON s.id = rh.socio_id
    LEFT JOIN public.inquilinos i ON i.id = rh.inquilino_id
    LEFT JOIN public.puestos pu ON pu.id = rh.puesto_id
    WHERE (p_fecha_desde IS NULL OR rh.fecha_recibo >= p_fecha_desde)
      AND (p_fecha_hasta IS NULL OR rh.fecha_recibo <= p_fecha_hasta)
      AND (p_talonario_id IS NULL OR rh.talonario_id = p_talonario_id)
      AND (v_num = '' OR rh.numero_normalizado LIKE '%' || v_num || '%')
      AND (p_estado IS NULL OR p_estado = '' OR rh.estado = p_estado)
      AND (p_tipo_pagador IS NULL OR p_tipo_pagador = '' OR rh.tipo_pagador = p_tipo_pagador)
      AND (p_operador_id IS NULL OR rh.digitado_por = p_operador_id)
      AND (
        p_metodo_pago IS NULL OR p_metodo_pago = ''
        OR (p_metodo_pago = 'Efectivo' AND rh.subtotal_efectivo > 0)
        OR (p_metodo_pago = 'Transferencia' AND rh.subtotal_transferencia > 0)
      )
      AND (
        v_txt IS NULL
        OR rh.numero_fisico ILIKE '%' || v_txt || '%'
        OR coalesce(s.nombres || ' ' || s.apellidos, i.nombres || ' ' || i.apellidos, rh.tercero_nombre, '') ILIKE '%' || v_txt || '%'
        OR coalesce(pu.codigo_puesto, '') ILIKE '%' || v_txt || '%'
        OR EXISTS (
          SELECT 1 FROM public.recibos_historicos_detalle d
          WHERE d.recibo_historico_id = rh.id AND d.concepto_descripcion ILIKE '%' || v_txt || '%'
        )
      )
    ORDER BY rh.fecha_recibo DESC, rh.id DESC
    LIMIT greatest(1, least(coalesce(p_limit, 50), 200))
    OFFSET greatest(0, coalesce(p_offset, 0))
  ) q;

  RETURN jsonb_build_object('items', v_items, 'total_count', v_total);
END;
$$;

REVOKE ALL ON FUNCTION public.rpc_rh_listar_recibos(date,date,bigint,text,text,text,uuid,text,text,integer,integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_rh_listar_recibos(date,date,bigint,text,text,text,uuid,text,text,integer,integer) TO authenticated;

CREATE OR REPLACE FUNCTION public.rpc_rh_obtener_detalle(p_recibo_id bigint)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_actor uuid := auth.uid();
  v_cab   jsonb;
  v_det   jsonb;
  v_vers  jsonb;
BEGIN
  IF v_actor IS NULL
     OR NOT EXISTS (
       SELECT 1 FROM public.perfiles pr
       WHERE pr.id = v_actor AND pr.activo IS TRUE
         AND pr.rol::text IN ('Administrador', 'Caja', 'Asistente')
     ) THEN
    RAISE EXCEPTION 'Acceso denegado.';
  END IF;

  SELECT row_to_json(c)::jsonb INTO v_cab
  FROM (
    SELECT
      rh.*,
      tl.codigo_talonario,
      op.nombres AS operador_nombre,
      rev.nombres AS revisor_nombre,
      CASE
        WHEN rh.tipo_pagador = 'socio' THEN s.nombres || ' ' || s.apellidos
        WHEN rh.tipo_pagador = 'inquilino' THEN i.nombres || ' ' || i.apellidos
        ELSE rh.tercero_nombre
      END AS pagador_nombre,
      pu.codigo_puesto AS numero_puesto,
      (
        rh.estado = 'CONCILIADO_EXISTENTE'
        AND rh.pago_erp_vinculado_id IS NOT NULL
        AND EXISTS (
          SELECT 1 FROM public.pagos p
          WHERE p.id = rh.pago_erp_vinculado_id
            AND (p.deleted_at IS NOT NULL OR round(p.monto_total, 2) <> round(rh.total_general, 2))
        )
      ) AS enlace_erp_invalido
    FROM public.recibos_historicos rh
    JOIN public.recibos_historicos_talonarios tl ON tl.id = rh.talonario_id
    LEFT JOIN public.perfiles op ON op.id = rh.digitado_por
    LEFT JOIN public.perfiles rev ON rev.id = rh.revisado_por
    LEFT JOIN public.socios s ON s.id = rh.socio_id
    LEFT JOIN public.inquilinos i ON i.id = rh.inquilino_id
    LEFT JOIN public.puestos pu ON pu.id = rh.puesto_id
    WHERE rh.id = p_recibo_id
  ) c;

  IF v_cab IS NULL THEN
    RAISE EXCEPTION 'Recibo histórico #% no encontrado.', p_recibo_id;
  END IF;

  SELECT coalesce(jsonb_agg(row_to_json(d) ORDER BY d.linea_numero), '[]'::jsonb)
  INTO v_det
  FROM public.recibos_historicos_detalle d
  WHERE d.recibo_historico_id = p_recibo_id;

  SELECT coalesce(jsonb_agg(row_to_json(v) ORDER BY v.version_numero DESC), '[]'::jsonb)
  INTO v_vers
  FROM (
    SELECT hv.*, pr.nombres AS actor_nombre
    FROM public.recibos_historicos_versiones hv
    LEFT JOIN public.perfiles pr ON pr.id = hv.actor_id
    WHERE hv.recibo_historico_id = p_recibo_id
  ) v;

  RETURN jsonb_build_object('cabecera', v_cab, 'detalle', v_det, 'versiones', v_vers);
END;
$$;

REVOKE ALL ON FUNCTION public.rpc_rh_obtener_detalle(bigint) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_rh_obtener_detalle(bigint) TO authenticated;

CREATE OR REPLACE FUNCTION public.rpc_rh_panel_avance(
  p_fecha_desde   date    DEFAULT NULL,
  p_fecha_hasta   date    DEFAULT NULL,
  p_modo_fecha    text    DEFAULT 'original',
  p_talonario_id  bigint  DEFAULT NULL,
  p_tipo_pagador  text    DEFAULT NULL,
  p_operador_id   uuid    DEFAULT NULL,
  p_anio_meta     integer DEFAULT 2026,
  p_mes_meta      integer DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_actor           uuid := auth.uid();
  v_desde_ef        date := p_fecha_desde;
  v_hasta_ef        date := p_fecha_hasta;
  v_meta_elegible   boolean := false;
  v_totales         record;
  v_esperado        integer;
  v_monto_cierre    numeric(12,2);
  v_cobertura_meta  text := 'SIN_META';
  v_pct             numeric(6,2);
  v_por_estado      jsonb;
  v_por_op          jsonb;
  v_por_tal         jsonb;
  v_faltantes       jsonb := '[]'::jsonb;
  v_falt_estado     text := 'SIN_TALONARIO';
  v_tal_rec         record;
  v_cnt_no_num      integer := 0;
BEGIN
  IF v_actor IS NULL
     OR NOT EXISTS (
       SELECT 1 FROM public.perfiles pr
       WHERE pr.id = v_actor AND pr.activo IS TRUE
         AND pr.rol::text IN ('Administrador', 'Caja', 'Asistente')
     ) THEN
    RAISE EXCEPTION 'Acceso denegado.';
  END IF;

  -- R3: Alinear exactamente el ámbito del numerador y del denominador (meta)
  IF coalesce(p_modo_fecha, 'original') = 'original' AND p_operador_id IS NULL AND (p_tipo_pagador IS NULL OR p_tipo_pagador = '') THEN
    IF p_fecha_desde IS NULL AND p_fecha_hasta IS NULL AND p_anio_meta IS NOT NULL THEN
      IF p_mes_meta IS NOT NULL THEN
        v_desde_ef := make_date(p_anio_meta, p_mes_meta, 1);
        v_hasta_ef := (v_desde_ef + INTERVAL '1 month - 1 day')::date;
      ELSE
        v_desde_ef := make_date(p_anio_meta, 1, 1);
        v_hasta_ef := make_date(p_anio_meta, 12, 31);
      END IF;
      v_meta_elegible := true;
    ELSIF p_fecha_desde IS NOT NULL AND p_fecha_hasta IS NOT NULL AND p_anio_meta IS NOT NULL THEN
      IF p_mes_meta IS NOT NULL
         AND p_fecha_desde = make_date(p_anio_meta, p_mes_meta, 1)
         AND p_fecha_hasta = (make_date(p_anio_meta, p_mes_meta, 1) + INTERVAL '1 month - 1 day')::date THEN
        v_meta_elegible := true;
      ELSIF p_mes_meta IS NULL
         AND p_fecha_desde = make_date(p_anio_meta, 1, 1)
         AND p_fecha_hasta = make_date(p_anio_meta, 12, 31) THEN
        v_meta_elegible := true;
      END IF;
    END IF;
  END IF;

  SELECT
    count(DISTINCT rh.id) AS total_documentos,
    count(DISTINCT rh.id) FILTER (WHERE rh.estado = 'CONCILIADO_EXISTENTE') AS conciliados,
    count(DISTINCT rh.id) FILTER (WHERE rh.estado = 'RECONOCIDO_FALTANTE') AS reconocidos_faltantes,
    count(DISTINCT rh.id) FILTER (WHERE rh.estado IN ('BORRADOR', 'REGISTRADO_PENDIENTE')) AS pendientes_revision,
    count(DISTINCT rh.id) FILTER (WHERE rh.estado = 'OBSERVADO') AS observados,
    count(DISTINCT rh.id) FILTER (WHERE rh.estado = 'ANULADO') AS anulados,
    coalesce(sum(rh.total_general) FILTER (WHERE rh.estado = 'RECONOCIDO_FALTANTE'), 0) AS monto_reconocido_faltante,
    coalesce(sum(rh.total_general) FILTER (WHERE rh.estado IN ('BORRADOR', 'REGISTRADO_PENDIENTE')), 0) AS monto_provisional_pendiente,
    coalesce(sum(rh.total_general) FILTER (WHERE rh.estado = 'CONCILIADO_EXISTENTE'), 0) AS monto_conciliado_existente
  INTO v_totales
  FROM public.recibos_historicos rh
  WHERE (
      v_desde_ef IS NULL
      OR (CASE WHEN p_modo_fecha = 'digitacion' THEN (rh.digitado_at AT TIME ZONE 'America/Lima')::date ELSE rh.fecha_recibo END) >= v_desde_ef
    )
    AND (
      v_hasta_ef IS NULL
      OR (CASE WHEN p_modo_fecha = 'digitacion' THEN (rh.digitado_at AT TIME ZONE 'America/Lima')::date ELSE rh.fecha_recibo END) <= v_hasta_ef
    )
    AND (p_talonario_id IS NULL OR rh.talonario_id = p_talonario_id)
    AND (p_tipo_pagador IS NULL OR p_tipo_pagador = '' OR rh.tipo_pagador = p_tipo_pagador)
    AND (p_operador_id IS NULL OR rh.digitado_por = p_operador_id);

  -- R3: Política anti-doble-suma: prioridad meta exacta del mismo ámbito; sino suma por talonarios del mismo mes/año
  IF v_meta_elegible THEN
    SELECT m.cantidad_esperada, m.monto_cierre_referencia
    INTO v_esperado, v_monto_cierre
    FROM public.recibos_historicos_metas m
    WHERE m.anio = p_anio_meta::smallint
      AND m.mes IS NOT DISTINCT FROM p_mes_meta::smallint
      AND m.talonario_id IS NOT DISTINCT FROM p_talonario_id
    LIMIT 1;

    IF FOUND THEN
      v_cobertura_meta := 'EXACTA';
    ELSIF p_talonario_id IS NULL THEN
      SELECT sum(m.cantidad_esperada)::integer, sum(m.monto_cierre_referencia)
      INTO v_esperado, v_monto_cierre
      FROM public.recibos_historicos_metas m
      WHERE m.anio = p_anio_meta::smallint
        AND m.mes IS NOT DISTINCT FROM p_mes_meta::smallint
        AND m.talonario_id IS NOT NULL;
      IF v_esperado IS NOT NULL THEN
        v_cobertura_meta := 'SUMA_TALONARIOS';
      END IF;
    END IF;
  END IF;

  IF v_esperado IS NOT NULL AND v_esperado > 0 THEN
    v_pct := round((v_totales.total_documentos::numeric / v_esperado::numeric) * 100.0, 2);
  ELSE
    v_pct := NULL;
  END IF;

  SELECT coalesce(jsonb_agg(row_to_json(e)), '[]'::jsonb)
  INTO v_por_estado
  FROM (
    SELECT rh.estado, count(DISTINCT rh.id) AS cantidad, coalesce(sum(rh.total_general), 0) AS monto
    FROM public.recibos_historicos rh
    WHERE (p_talonario_id IS NULL OR rh.talonario_id = p_talonario_id)
      AND (p_tipo_pagador IS NULL OR p_tipo_pagador = '' OR rh.tipo_pagador = p_tipo_pagador)
      AND (p_operador_id IS NULL OR rh.digitado_por = p_operador_id)
      AND (v_desde_ef IS NULL OR (CASE WHEN p_modo_fecha = 'digitacion' THEN (rh.digitado_at AT TIME ZONE 'America/Lima')::date ELSE rh.fecha_recibo END) >= v_desde_ef)
      AND (v_hasta_ef IS NULL OR (CASE WHEN p_modo_fecha = 'digitacion' THEN (rh.digitado_at AT TIME ZONE 'America/Lima')::date ELSE rh.fecha_recibo END) <= v_hasta_ef)
    GROUP BY rh.estado
    ORDER BY rh.estado
  ) e;

  SELECT coalesce(jsonb_agg(row_to_json(o)), '[]'::jsonb)
  INTO v_por_op
  FROM (
    SELECT rh.digitado_por, coalesce(pr.nombres, 'Operador') AS operador_nombre, count(DISTINCT rh.id) AS cantidad
    FROM public.recibos_historicos rh
    LEFT JOIN public.perfiles pr ON pr.id = rh.digitado_por
    WHERE (p_talonario_id IS NULL OR rh.talonario_id = p_talonario_id)
      AND (p_tipo_pagador IS NULL OR p_tipo_pagador = '' OR rh.tipo_pagador = p_tipo_pagador)
      AND (p_operador_id IS NULL OR rh.digitado_por = p_operador_id)
      AND (v_desde_ef IS NULL OR (CASE WHEN p_modo_fecha = 'digitacion' THEN (rh.digitado_at AT TIME ZONE 'America/Lima')::date ELSE rh.fecha_recibo END) >= v_desde_ef)
      AND (v_hasta_ef IS NULL OR (CASE WHEN p_modo_fecha = 'digitacion' THEN (rh.digitado_at AT TIME ZONE 'America/Lima')::date ELSE rh.fecha_recibo END) <= v_hasta_ef)
    GROUP BY rh.digitado_por, pr.nombres
    ORDER BY cantidad DESC
  ) o;

  SELECT coalesce(jsonb_agg(row_to_json(tl)), '[]'::jsonb)
  INTO v_por_tal
  FROM (
    SELECT t.id AS talonario_id, t.codigo_talonario, t.serie, count(DISTINCT rh.id) AS cantidad
    FROM public.recibos_historicos rh
    JOIN public.recibos_historicos_talonarios t ON t.id = rh.talonario_id
    WHERE (p_talonario_id IS NULL OR rh.talonario_id = p_talonario_id)
      AND (p_tipo_pagador IS NULL OR p_tipo_pagador = '' OR rh.tipo_pagador = p_tipo_pagador)
      AND (p_operador_id IS NULL OR rh.digitado_por = p_operador_id)
      AND (v_desde_ef IS NULL OR (CASE WHEN p_modo_fecha = 'digitacion' THEN (rh.digitado_at AT TIME ZONE 'America/Lima')::date ELSE rh.fecha_recibo END) >= v_desde_ef)
      AND (v_hasta_ef IS NULL OR (CASE WHEN p_modo_fecha = 'digitacion' THEN (rh.digitado_at AT TIME ZONE 'America/Lima')::date ELSE rh.fecha_recibo END) <= v_hasta_ef)
    GROUP BY t.id, t.codigo_talonario, t.serie
    ORDER BY t.codigo_talonario
  ) tl;

  IF p_talonario_id IS NOT NULL THEN
    SELECT * INTO v_tal_rec FROM public.recibos_historicos_talonarios WHERE id = p_talonario_id;
    IF v_tal_rec.rango_desde IS NULL OR v_tal_rec.rango_hasta IS NULL THEN
      v_falt_estado := 'SIN_RANGO';
    ELSE
      SELECT count(*)::integer INTO v_cnt_no_num
      FROM public.recibos_historicos rh
      WHERE rh.talonario_id = p_talonario_id AND rh.numero_normalizado !~ '^[0-9]+$';

      IF v_cnt_no_num > 0 THEN
        v_falt_estado := 'NO_DETERMINADO_ALFANUMERICO';
        v_faltantes := '[]'::jsonb;
      ELSE
        v_falt_estado := 'CALCULADO';
        SELECT coalesce(jsonb_agg(gs.num ORDER BY gs.num), '[]'::jsonb)
        INTO v_faltantes
        FROM generate_series(v_tal_rec.rango_desde, least(v_tal_rec.rango_hasta, v_tal_rec.rango_desde + 1999)) AS gs(num)
        WHERE NOT EXISTS (
          SELECT 1 FROM public.recibos_historicos rh
          WHERE rh.talonario_id = p_talonario_id
            AND rh.numero_normalizado ~ '^[0-9]+$'
            AND rh.numero_normalizado::bigint = gs.num
        );
      END IF;
    END IF;
  END IF;

  RETURN jsonb_build_object(
    'fecha_desde_efectiva', v_desde_ef,
    'fecha_hasta_efectiva', v_hasta_ef,
    'cobertura_meta', v_cobertura_meta,
    'total_documentos', v_totales.total_documentos,
    'conciliados', v_totales.conciliados,
    'reconocidos_faltantes', v_totales.reconocidos_faltantes,
    'pendientes_revision', v_totales.pendientes_revision,
    'observados', v_totales.observados,
    'anulados', v_totales.anulados,
    'cantidad_esperada', v_esperado,
    'faltantes_para_meta', CASE WHEN v_esperado IS NOT NULL THEN greatest(0, v_esperado - v_totales.total_documentos) ELSE NULL END,
    'porcentaje_captura', v_pct,
    'excede_esperado', (v_esperado IS NOT NULL AND v_totales.total_documentos > v_esperado),
    'monto_reconocido_faltante', v_totales.monto_reconocido_faltante,
    'monto_provisional_pendiente', v_totales.monto_provisional_pendiente,
    'monto_conciliado_existente', v_totales.monto_conciliado_existente,
    'monto_cierre_referencia', v_monto_cierre,
    'por_estado', v_por_estado,
    'por_operador', v_por_op,
    'por_talonario', v_por_tal,
    'faltantes_estado', v_falt_estado,
    'faltantes_numeracion', v_faltantes
  );
END;
$$;

REVOKE ALL ON FUNCTION public.rpc_rh_panel_avance(date,date,text,bigint,text,uuid,integer,integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_rh_panel_avance(date,date,text,bigint,text,uuid,integer,integer) TO authenticated;

CREATE OR REPLACE FUNCTION public.rpc_rh_reporte_ingresos(
  p_desde        date,
  p_hasta        date,
  p_talonario_id bigint DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_actor          uuid := auth.uid();
  v_ts_ini         timestamptz := p_desde::timestamp AT TIME ZONE 'America/Lima';
  v_ts_fin         timestamptz := (p_hasta + 1)::timestamp AT TIME ZONE 'America/Lima';
  v_dig_total      numeric(12,2) := 0;
  v_dig_ef         numeric(12,2) := 0;
  v_dig_tr         numeric(12,2) := 0;
  v_dig_cant       integer := 0;
  v_dig_sf         integer := 0;
  v_hist           record;
  v_cierre_ref     numeric(12,2);
  v_alcance_meta   boolean := false;
  v_anio_desde     integer := EXTRACT(YEAR FROM p_desde)::integer;
  v_mes_desde      integer := EXTRACT(MONTH FROM p_desde)::integer;
  v_por_fecha      jsonb;
  v_por_concepto   jsonb;
  v_enlaces_inv    integer := 0;
BEGIN
  IF v_actor IS NULL
     OR NOT EXISTS (
       SELECT 1 FROM public.perfiles pr
       WHERE pr.id = v_actor AND pr.activo IS TRUE
         AND pr.rol::text IN ('Administrador', 'Caja', 'Asistente')
     ) THEN
    RAISE EXCEPTION 'Acceso denegado.';
  END IF;

  -- R4: En consolidado global (p_talonario_id IS NULL) incluir pagos monetarios activos (monto_total > 0, alineado con rpc_reporte_resumen)
  IF p_talonario_id IS NULL THEN
    SELECT
      coalesce(sum(p.monto_total), 0) AS total,
      coalesce(sum(p.monto_total) FILTER (WHERE p.metodo_pago = 'Efectivo'), 0) AS efectivo,
      coalesce(sum(p.monto_total) FILTER (WHERE p.metodo_pago <> 'Efectivo'), 0) AS transferencia,
      count(*) FILTER (WHERE p.monto_total > 0) AS cantidad,
      count(*) FILTER (WHERE p.monto_total = 0) AS solo_saldo_favor_cnt
    INTO v_dig_total, v_dig_ef, v_dig_tr, v_dig_cant, v_dig_sf
    FROM public.pagos p
    WHERE p.deleted_at IS NULL
      AND p.fecha_pago >= v_ts_ini
      AND p.fecha_pago < v_ts_fin;
  END IF;

  SELECT
    coalesce(sum(rh.total_general) FILTER (WHERE rh.estado = 'RECONOCIDO_FALTANTE'), 0) AS rec_total,
    coalesce(sum(rh.subtotal_efectivo) FILTER (WHERE rh.estado = 'RECONOCIDO_FALTANTE'), 0) AS rec_ef,
    coalesce(sum(rh.subtotal_transferencia) FILTER (WHERE rh.estado = 'RECONOCIDO_FALTANTE'), 0) AS rec_tr,
    count(*) FILTER (WHERE rh.estado = 'RECONOCIDO_FALTANTE') AS rec_cant,
    coalesce(sum(rh.total_general) FILTER (WHERE rh.estado IN ('BORRADOR', 'REGISTRADO_PENDIENTE')), 0) AS prov_total,
    count(*) FILTER (WHERE rh.estado IN ('BORRADOR', 'REGISTRADO_PENDIENTE')) AS prov_cant,
    coalesce(sum(rh.total_general) FILTER (WHERE rh.estado = 'OBSERVADO'), 0) AS obs_total,
    count(*) FILTER (WHERE rh.estado = 'OBSERVADO') AS obs_cant,
    coalesce(sum(rh.total_general) FILTER (WHERE rh.estado = 'CONCILIADO_EXISTENTE'), 0) AS conc_total,
    count(*) FILTER (WHERE rh.estado = 'CONCILIADO_EXISTENTE') AS conc_cant
  INTO v_hist
  FROM public.recibos_historicos rh
  WHERE rh.fecha_recibo BETWEEN p_desde AND p_hasta
    AND (p_talonario_id IS NULL OR rh.talonario_id = p_talonario_id);

  SELECT count(*)::integer INTO v_enlaces_inv
  FROM public.recibos_historicos rh
  JOIN public.pagos p ON p.id = rh.pago_erp_vinculado_id
  WHERE rh.fecha_recibo BETWEEN p_desde AND p_hasta
    AND (p_talonario_id IS NULL OR rh.talonario_id = p_talonario_id)
    AND rh.estado = 'CONCILIADO_EXISTENTE'
    AND (p.deleted_at IS NOT NULL OR round(p.monto_total, 2) <> round(rh.total_general, 2));

  -- Comparar contra cierre de referencia SOLO si [p_desde..p_hasta] coincide exactamente con mes completo o año completo
  IF p_desde = make_date(v_anio_desde, v_mes_desde, 1)
     AND p_hasta = (make_date(v_anio_desde, v_mes_desde, 1) + INTERVAL '1 month - 1 day')::date THEN
    v_alcance_meta := true;
    SELECT m.monto_cierre_referencia INTO v_cierre_ref
    FROM public.recibos_historicos_metas m
    WHERE m.anio = v_anio_desde::smallint AND m.mes = v_mes_desde::smallint
      AND m.talonario_id IS NOT DISTINCT FROM p_talonario_id
    LIMIT 1;
  ELSIF p_desde = make_date(v_anio_desde, 1, 1) AND p_hasta = make_date(v_anio_desde, 12, 31) THEN
    v_alcance_meta := true;
    SELECT m.monto_cierre_referencia INTO v_cierre_ref
    FROM public.recibos_historicos_metas m
    WHERE m.anio = v_anio_desde::smallint AND m.mes IS NULL
      AND m.talonario_id IS NOT DISTINCT FROM p_talonario_id
    LIMIT 1;
  END IF;

  SELECT coalesce(jsonb_agg(row_to_json(f) ORDER BY f.fecha), '[]'::jsonb)
  INTO v_por_fecha
  FROM (
    SELECT
      d.fecha,
      CASE WHEN p_talonario_id IS NULL THEN coalesce(dig.total, 0) ELSE NULL END AS digital_erp,
      coalesce(hr.reconocido, 0) AS historico_reconocido_faltante,
      coalesce(hr.provisional, 0) AS historico_provisional_pendiente,
      CASE WHEN p_talonario_id IS NULL THEN round(coalesce(dig.total, 0) + coalesce(hr.reconocido, 0), 2) ELSE NULL END AS consolidado_verificado
    FROM (
      SELECT DISTINCT (p.fecha_pago AT TIME ZONE 'America/Lima')::date AS fecha
      FROM public.pagos p
      WHERE p_talonario_id IS NULL AND p.deleted_at IS NULL AND p.monto_total > 0 AND p.fecha_pago >= v_ts_ini AND p.fecha_pago < v_ts_fin
      UNION
      SELECT DISTINCT rh.fecha_recibo AS fecha
      FROM public.recibos_historicos rh
      WHERE rh.fecha_recibo BETWEEN p_desde AND p_hasta AND (p_talonario_id IS NULL OR rh.talonario_id = p_talonario_id)
    ) d
    LEFT JOIN (
      SELECT (p.fecha_pago AT TIME ZONE 'America/Lima')::date AS fecha, sum(p.monto_total) AS total
      FROM public.pagos p
      WHERE p.deleted_at IS NULL AND p.monto_total > 0 AND p.fecha_pago >= v_ts_ini AND p.fecha_pago < v_ts_fin
      GROUP BY 1
    ) dig ON dig.fecha = d.fecha AND p_talonario_id IS NULL
    LEFT JOIN (
      SELECT
        rh.fecha_recibo AS fecha,
        sum(rh.total_general) FILTER (WHERE rh.estado = 'RECONOCIDO_FALTANTE') AS reconocido,
        sum(rh.total_general) FILTER (WHERE rh.estado IN ('BORRADOR', 'REGISTRADO_PENDIENTE')) AS provisional
      FROM public.recibos_historicos rh
      WHERE rh.fecha_recibo BETWEEN p_desde AND p_hasta AND (p_talonario_id IS NULL OR rh.talonario_id = p_talonario_id)
      GROUP BY 1
    ) hr ON hr.fecha = d.fecha
  ) f;

  SELECT coalesce(jsonb_agg(row_to_json(c) ORDER BY c.monto_reconocido DESC), '[]'::jsonb)
  INTO v_por_concepto
  FROM (
    SELECT
      d.concepto_descripcion AS concepto,
      d.metodo_pago,
      coalesce(sum(d.monto) FILTER (WHERE rh.estado = 'RECONOCIDO_FALTANTE'), 0) AS monto_reconocido,
      coalesce(sum(d.monto) FILTER (WHERE rh.estado IN ('BORRADOR', 'REGISTRADO_PENDIENTE')), 0) AS monto_provisional
    FROM public.recibos_historicos_detalle d
    JOIN public.recibos_historicos rh ON rh.id = d.recibo_historico_id
    WHERE rh.fecha_recibo BETWEEN p_desde AND p_hasta
      AND (p_talonario_id IS NULL OR rh.talonario_id = p_talonario_id)
    GROUP BY d.concepto_descripcion, d.metodo_pago
  ) c;

  RETURN jsonb_build_object(
    'alcance', CASE WHEN p_talonario_id IS NULL THEN 'CONSOLIDADO_GLOBAL' ELSE 'TALONARIO_FISICO' END,
    'desde', p_desde,
    'hasta', p_hasta,
    'digital_erp', CASE WHEN p_talonario_id IS NULL THEN jsonb_build_object(
      'total', v_dig_total, 'efectivo', v_dig_ef, 'transferencia', v_dig_tr,
      'cantidad', v_dig_cant, 'solo_saldo_favor_cnt', v_dig_sf
    ) ELSE NULL END,
    'historico_reconocido_faltante', jsonb_build_object('total', v_hist.rec_total, 'efectivo', v_hist.rec_ef, 'transferencia', v_hist.rec_tr, 'cantidad', v_hist.rec_cant),
    'historico_provisional_pendiente', jsonb_build_object('total', v_hist.prov_total, 'cantidad', v_hist.prov_cant),
    'historico_observado', jsonb_build_object('total', v_hist.obs_total, 'cantidad', v_hist.obs_cant),
    'historico_conciliado_sin_duplicar', jsonb_build_object('total', v_hist.conc_total, 'cantidad', v_hist.conc_cant),
    'conciliados_con_enlace_invalido', v_enlaces_inv,
    'consolidado_verificado', CASE WHEN p_talonario_id IS NULL THEN round(v_dig_total + v_hist.rec_total, 2) ELSE NULL END,
    'alcance_cierre_comparable', v_alcance_meta,
    'monto_cierre_referencia', v_cierre_ref,
    'diferencia_vs_cierre', CASE
      WHEN p_talonario_id IS NULL AND v_cierre_ref IS NOT NULL THEN round((v_dig_total + v_hist.rec_total) - v_cierre_ref, 2)
      WHEN p_talonario_id IS NOT NULL AND v_cierre_ref IS NOT NULL THEN round(v_hist.rec_total - v_cierre_ref, 2)
      ELSE NULL
    END,
    'por_fecha', v_por_fecha,
    'por_concepto', v_por_concepto
  );
END;
$$;

REVOKE ALL ON FUNCTION public.rpc_rh_reporte_ingresos(date,date,bigint) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_rh_reporte_ingresos(date,date,bigint) TO authenticated;

-- -----------------------------------------------------------------------------
-- 13. Extender rpc_capacidades_sistema() conservando RC1 y RC2
-- -----------------------------------------------------------------------------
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
    'gestion_recibos',   (to_regprocedure('public.rpc_buscar_recibos(text,text,text,date,date,text,text,bigint,text,integer)') IS NOT NULL AND to_regprocedure('public.rpc_corregir_recibo_emitido(bigint,timestamptz,text,text,boolean,text,text,timestamptz,uuid,date)') IS NOT NULL),
    'recibos_historicos',(to_regprocedure('public.rpc_rh_registrar_recibo(bigint,text,date,text,bigint,bigint,text,text,bigint,jsonb,text,date,text,text,boolean,text,text,uuid)') IS NOT NULL)
  );
$function$;

GRANT EXECUTE ON FUNCTION public.rpc_capacidades_sistema() TO authenticated;

COMMIT;
