-- =============================================================================
-- Migración 00101 — Estabilización P0 de Caja, Anulaciones y Saldo en Revisión
-- Cooperativa Primero de Mayo · SistemaCooperativa (FIN-001B / FIN-001B.1)
-- -----------------------------------------------------------------------------
-- Objetivo:
--   1. Tabla de control `public.parametros_operativos_caja` con bandera
--      `PERMITIR_COBRO_EXACTO_SALDO_NEGATIVO` desactivada por defecto (`false`).
--   2. Columnas de idempotencia, control de versión y revisión en `public.pagos`:
--      `idempotency_key`, `requiere_revision`, `version_actual`.
--   3. Endurecimiento de `rpc_procesar_pago`:
--      - Deriva el actor desde `auth.uid()` y valida rol (`Administrador`, `Caja`).
--      - Idempotencia por `p_idempotency_key` (anti reintento/doble clic).
--      - Bloqueo en orden canónico: pagador -> deudas ordenadas por `monto_id ASC`.
--      - Guardia contra vista previa obsoleta (`p_expected_saldo`).
--      - Validación de céntimos exactos (sin montos fraccionarios sub-céntimo).
--      - En cuentas con `saldo_a_favor < 0`: bloqueado por defecto; si la variante
--        controlada está activa, solo permite cobro exacto (`monto_total > 0`,
--        `saldo_utilizado = 0`, `total_aplicado = monto_total`), sin modificar el
--        saldo preexistente y marcando `requiere_revision = true`.
--   4. Endurecimiento de `anular_pago`:
--      - Exige `auth.uid()` válido y rol exclusivo `Administrador`.
--      - Exige motivo >= 5 caracteres y graba `app.audit_motivo`.
--      - Mismo orden canónico de bloqueo (`pagador -> pago -> deudas ASC`).
--      - Rechaza pagos migrados sin detalle aplicado y rechaza anulaciones que
--        proyecten `saldo_a_favor < 0` antes de mutar datos.
--      - Si `v_delta = 0` (ej. cobro exacto), no toca `saldo_a_favor` preexistente.
--      - Nunca reabre cargos `Cancelado`; informa si existieran para revisión.
--   5. `rpc_cc_detalle_persona`: expone `updated_at`, `created_at`,
--      `version_actual` y `requiere_revision` para concurrencia y trazabilidad.
-- =============================================================================

BEGIN;

-- -----------------------------------------------------------------------------
-- 1. Parámetros operativos de caja (variantes controladas)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.parametros_operativos_caja (
  id          bigserial   NOT NULL UNIQUE,
  clave       text        PRIMARY KEY,
  habilitado  boolean     NOT NULL DEFAULT false,
  descripcion text        NOT NULL DEFAULT '',
  updated_at  timestamptz NOT NULL DEFAULT now(),
  updated_by  uuid        REFERENCES auth.users(id) ON DELETE SET NULL
);

COMMENT ON TABLE public.parametros_operativos_caja IS
  'Banderas operativas controladas por Administración (desactivadas por defecto).';

INSERT INTO public.parametros_operativos_caja (clave, habilitado, descripcion)
VALUES (
  'PERMITIR_COBRO_EXACTO_SALDO_NEGATIVO',
  false,
  'Variante controlada FIN-001B.1: permite cobro exacto (sin uso ni generación de crédito) en cuentas con saldo en revisión. Desactivada por defecto.'
)
ON CONFLICT (clave) DO NOTHING;

DROP TRIGGER IF EXISTS trg_parametros_operativos_updated_at ON public.parametros_operativos_caja;
CREATE TRIGGER trg_parametros_operativos_updated_at
  BEFORE UPDATE ON public.parametros_operativos_caja
  FOR EACH ROW EXECUTE FUNCTION public.tg_set_updated_at();

DROP TRIGGER IF EXISTS trg_audit_parametros_operativos_caja ON public.parametros_operativos_caja;
CREATE TRIGGER trg_audit_parametros_operativos_caja
  AFTER INSERT OR UPDATE OR DELETE ON public.parametros_operativos_caja
  FOR EACH ROW EXECUTE FUNCTION public.log_audit_action();

ALTER TABLE public.parametros_operativos_caja ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS pol_param_caja_select ON public.parametros_operativos_caja;
CREATE POLICY pol_param_caja_select ON public.parametros_operativos_caja
  FOR SELECT TO authenticated
  USING (true);

DROP POLICY IF EXISTS pol_param_caja_update ON public.parametros_operativos_caja;
CREATE POLICY pol_param_caja_update ON public.parametros_operativos_caja
  FOR UPDATE TO authenticated
  USING (public.get_my_rol() = 'Administrador')
  WITH CHECK (public.get_my_rol() = 'Administrador');

REVOKE ALL ON public.parametros_operativos_caja FROM anon, authenticated;
GRANT SELECT, UPDATE ON public.parametros_operativos_caja TO authenticated;

-- -----------------------------------------------------------------------------
-- 2. Columnas nuevas en public.pagos y public.detalle_pagos
-- -----------------------------------------------------------------------------
ALTER TABLE public.pagos
  ADD COLUMN IF NOT EXISTS idempotency_key             uuid,
  ADD COLUMN IF NOT EXISTS idempotency_hash            text,
  ADD COLUMN IF NOT EXISTS idempotency_actor           uuid,
  ADD COLUMN IF NOT EXISTS es_anticipo_puro            boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS saldo_utilizado_snapshot    numeric(10,2),
  ADD COLUMN IF NOT EXISTS excedente_generado_snapshot numeric(10,2),
  ADD COLUMN IF NOT EXISTS requiere_revision           boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS version_actual              integer NOT NULL DEFAULT 1;

ALTER TABLE public.detalle_pagos
  ADD COLUMN IF NOT EXISTS version_pago            integer NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS sustituido_por_version  integer NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_pagos_idempotency_key
  ON public.pagos (idempotency_key)
  WHERE idempotency_key IS NOT NULL;

-- -----------------------------------------------------------------------------
-- 2b. Validador centralizado de pertenencia de deudas (socio / inquilino / ocupación)
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_validar_pertenencia_deuda(
  p_monto_id     bigint,
  p_tipo_pagador text,
  p_persona_id   bigint
)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_monto        record;
  v_inq_id       bigint;
  v_fecha_ini    date;
  v_fecha_fin    date;
  v_rango        daterange;
  v_cnt_inq      integer := 0;
  v_cnt_soc      integer := 0;
  v_match_inq    boolean := false;
  v_match_soc    boolean := false;
  v_hay_arriendo boolean := false;
  v_cnt_alm      integer := 0;
  v_match_alm    boolean := false;
BEGIN
  IF p_monto_id IS NULL OR p_persona_id IS NULL OR p_tipo_pagador NOT IN ('socio', 'inquilino') THEN
    RETURN false;
  END IF;

  SELECT m.*
  INTO v_monto
  FROM public.montos_por_cobrar m
  WHERE m.id = p_monto_id
    AND m.deleted_at IS NULL;

  IF NOT FOUND THEN
    RETURN false;
  END IF;

  v_inq_id := nullif(to_jsonb(v_monto) ->> 'inquilino_id', '')::bigint;

  -- Contradicción estructural: no puede pertenecer simultáneamente a socio e inquilino explícitos
  IF v_monto.socio_id IS NOT NULL AND v_inq_id IS NOT NULL THEN
    RETURN false;
  END IF;

  -- Prioridad 1: responsable explícito (nunca se invalida ni sustituye por puesto_id)
  IF v_monto.socio_id IS NOT NULL THEN
    RETURN (p_tipo_pagador = 'socio' AND v_monto.socio_id = p_persona_id);
  END IF;

  IF v_inq_id IS NOT NULL THEN
    RETURN (p_tipo_pagador = 'inquilino' AND v_inq_id = p_persona_id);
  END IF;

  -- Prioridad 2: sin responsable directo, evaluar por puesto y regla temporal del servicio
  IF v_monto.puesto_id IS NULL THEN
    RETURN false;
  END IF;

  -- Obligaciones mensuales: rango completo del mes del período (ignora fecha de digitación / now())
  IF v_monto.periodo_anio BETWEEN 1900 AND 2100 AND v_monto.periodo_mes BETWEEN 1 AND 12 THEN
    v_fecha_ini := make_date(v_monto.periodo_anio, v_monto.periodo_mes, 1);
    v_fecha_fin := (v_fecha_ini + interval '1 month - 1 day')::date;
  ELSIF v_monto.fecha_generacion IS NOT NULL THEN
    -- Obligaciones puntuales sin período mensual: fecha real del hecho
    v_fecha_ini := v_monto.fecha_generacion;
    v_fecha_fin := v_monto.fecha_generacion;
  ELSE
    RETURN false;
  END IF;

  v_rango := daterange(v_fecha_ini, v_fecha_fin, '[]');

  -- Si es ocupación de almacén, exigir ocupante único en el rango
  SELECT count(DISTINCT coalesce('S:' || oa.socio_id, 'I:' || oa.inquilino_id)),
         coalesce(bool_or(
           (p_tipo_pagador = 'socio' AND oa.socio_id = p_persona_id)
           OR (p_tipo_pagador = 'inquilino' AND oa.inquilino_id = p_persona_id)
         ), false)
  INTO v_cnt_alm, v_match_alm
  FROM public.ocupaciones_almacenes oa
  WHERE oa.puesto_id = v_monto.puesto_id
    AND daterange(oa.fecha_inicio, coalesce(oa.fecha_fin, 'infinity'::date), '[]') && v_rango;

  IF v_cnt_alm > 0 THEN
    RETURN (v_cnt_alm = 1 AND v_match_alm IS TRUE);
  END IF;

  -- Puesto regular: verificar arriendos e historial de titularidad en el rango completo del período
  SELECT count(DISTINCT ha.inquilino_id),
         coalesce(bool_or(ha.inquilino_id = p_persona_id), false)
  INTO v_cnt_inq, v_match_inq
  FROM public.historial_arriendos ha
  WHERE ha.puesto_id = v_monto.puesto_id
    AND daterange(ha.fecha_inicio, coalesce(ha.fecha_fin, 'infinity'::date), '[]') && v_rango;

  v_hay_arriendo := (v_cnt_inq > 0);

  IF p_tipo_pagador = 'inquilino' THEN
    -- Solo válido si hubo exactamente 1 inquilino en todo el período (traspaso a mitad de mes -> falso por ambigüedad)
    RETURN (v_cnt_inq = 1 AND v_match_inq IS TRUE);
  ELSE
    -- Si hubo arriendo vigente en ese período (o traspaso), no se atribuye automáticamente al socio
    IF v_hay_arriendo THEN
      RETURN false;
    END IF;

    SELECT count(DISTINCT ht.socio_id),
           coalesce(bool_or(ht.socio_id = p_persona_id), false)
    INTO v_cnt_soc, v_match_soc
    FROM public.historial_titularidad ht
    WHERE ht.puesto_id = v_monto.puesto_id
      AND daterange(ht.fecha_inicio, coalesce(ht.fecha_fin, 'infinity'::date), '[]') && v_rango;

    RETURN (v_cnt_soc = 1 AND v_match_soc IS TRUE);
  END IF;
END;
$function$;

GRANT EXECUTE ON FUNCTION public.fn_validar_pertenencia_deuda(bigint, text, bigint) TO authenticated;

-- -----------------------------------------------------------------------------
-- 3. RPC public.rpc_procesar_pago (orden canónico + idempotencia + variante)
-- -----------------------------------------------------------------------------
DROP FUNCTION IF EXISTS public.rpc_procesar_pago(
  bigint, bigint, bigint, numeric, text, text, text, uuid, jsonb, numeric, timestamptz
);
DROP FUNCTION IF EXISTS public.rpc_procesar_pago(
  bigint, bigint, bigint, numeric, text, text, text, uuid, jsonb, numeric, timestamptz, uuid, numeric
);
DROP FUNCTION IF EXISTS public.rpc_procesar_pago(
  bigint, bigint, bigint, numeric, text, text, text, uuid, jsonb, numeric, timestamptz, uuid, numeric, boolean
);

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

  -- Idempotencia vinculada a operación + actor + payload normalizado (con lock transaccional)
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

      RETURN json_build_object(
        'pago_id',            v_pago_existente.id,
        'codigo_transaccion', v_pago_existente.codigo_transaccion,
        'monto_aplicado',     v_total_aplicado,
        'excedente',          coalesce(v_pago_existente.excedente_generado_snapshot, greatest(0, v_pago_existente.monto_total - v_total_aplicado)),
        'fecha_pago',         v_pago_existente.fecha_pago,
        'created_at',         v_pago_existente.created_at,
        'requiere_revision',  v_pago_existente.requiere_revision,
        'idempotente',        true
      );
    END IF;
  END IF;

  IF p_socio_id IS NOT NULL AND p_puesto_id IS NULL THEN
    RAISE EXCEPTION 'Los pagos de socios requieren p_puesto_id.';
  END IF;

  IF p_puesto_id IS NOT NULL AND NOT EXISTS (
    SELECT 1
    FROM public.puestos p
    WHERE p.id = p_puesto_id AND p.deleted_at IS NULL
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

  -- 1. Bloqueo canónico del pagador PRIMERO
  IF p_socio_id IS NOT NULL THEN
    SELECT s.saldo_a_favor
    INTO v_saldo_persona
    FROM public.socios s
    WHERE s.id = p_socio_id AND s.deleted_at IS NULL
    FOR UPDATE;
  ELSE
    SELECT i.saldo_a_favor
    INTO v_saldo_persona
    FROM public.inquilinos i
    WHERE i.id = p_inquilino_id AND i.deleted_at IS NULL
    FOR UPDATE;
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

  -- 2. Validar estructura de p_distribucion y recolectar monto_id sin duplicados
  v_n := jsonb_array_length(p_distribucion);
  IF v_n > 0 THEN
    FOR v_idx IN 0 .. v_n - 1 LOOP
      v_linea := p_distribucion -> v_idx;
      v_monto_id := nullif(v_linea ->> 'monto_id', '')::bigint;
      v_monto_aplicado := nullif(v_linea ->> 'monto_aplicado', '')::numeric;

      IF v_monto_id IS NULL
         OR v_monto_aplicado IS NULL
         OR v_monto_aplicado <= 0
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

  -- 3. Bloqueo canónico de todas las deudas en orden ASC por ID (evita deadlocks)
  IF array_length(v_ids_vistos, 1) IS NOT NULL THEN
    PERFORM 1
    FROM public.montos_por_cobrar m
    WHERE m.id = ANY(v_ids_vistos)
    ORDER BY m.id ASC
    FOR UPDATE;

    GET DIAGNOSTICS v_cant_bloqueadas = ROW_COUNT;
    IF v_cant_bloqueadas <> array_length(v_ids_vistos, 1) THEN
      RAISE EXCEPTION 'Una o más deudas seleccionadas no existen.';
    END IF;

    -- Validar elegibilidad, pertenencia y saldo pendiente bajo bloqueo
    FOR v_idx IN 0 .. v_n - 1 LOOP
      v_linea := p_distribucion -> v_idx;
      v_monto_id := (v_linea ->> 'monto_id')::bigint;
      v_monto_aplicado := (v_linea ->> 'monto_aplicado')::numeric;

      SELECT m.*
      INTO v_monto
      FROM public.montos_por_cobrar m
      WHERE m.id = v_monto_id AND m.deleted_at IS NULL;

      IF NOT FOUND OR v_monto.estado = 'Cancelado' THEN
        RAISE EXCEPTION 'Deuda % inexistente, anulada o cancelada.', v_monto_id;
      END IF;

      IF public.fn_validar_pertenencia_deuda(v_monto_id, v_tipo_pagador, v_persona_id) IS NOT TRUE THEN
        RAISE EXCEPTION 'La deuda % no pertenece al % seleccionado ni cuenta con ocupación inequívoca.',
          v_monto_id, v_tipo_pagador;
      END IF;

      SELECT coalesce(sum(dp.monto_aplicado), 0)
      INTO v_ya_pagado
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
    RAISE EXCEPTION 'La distribución % excede el monto disponible %.',
      v_total_aplicado, v_monto_disponible;
  END IF;

  -- 4. Reglas diferenciadas según saldo del pagador
  IF v_saldo_persona < 0 THEN
    SELECT coalesce(po.habilitado, false)
    INTO v_permitir_exacto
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

  -- Si p_puesto_id vino NULL (ej. inquilino histórico sin contrato vigente), derivar el puesto único de la distribución
  IF v_puesto_pago IS NULL AND v_n > 0 THEN
    SELECT min(m.puesto_id)
    INTO v_puesto_pago
    FROM public.montos_por_cobrar m
    WHERE m.id = ANY(v_ids_vistos)
      AND m.puesto_id IS NOT NULL
    HAVING count(DISTINCT m.puesto_id) = 1;
  END IF;

  -- 5. Insertar cabecera de pago
  INSERT INTO public.pagos (
    puesto_id,
    socio_id,
    inquilino_id,
    monto_total,
    metodo_pago,
    comprobante,
    observacion,
    created_by,
    fecha_pago,
    idempotency_key,
    idempotency_hash,
    idempotency_actor,
    es_anticipo_puro,
    saldo_utilizado_snapshot,
    excedente_generado_snapshot,
    requiere_revision
  ) VALUES (
    v_puesto_pago,
    p_socio_id,
    p_inquilino_id,
    p_monto_total,
    p_metodo_pago,
    nullif(trim(p_comprobante), ''),
    nullif(trim(p_observacion), ''),
    v_actor,
    v_fecha_eff,
    p_idempotency_key,
    v_idemp_hash,
    v_actor,
    coalesce(p_es_anticipo_puro, false),
    round(coalesce(p_saldo_utilizado, 0), 2),
    round(coalesce(v_excedente, 0), 2),
    v_requiere_revision
  )
  RETURNING id, codigo_transaccion, fecha_pago, created_at
  INTO v_pago_id, v_codigo, v_fecha_guardada, v_created_at;

  -- 6. Insertar detalles y actualizar deudas
  IF v_n > 0 THEN
    FOR v_idx IN 0 .. v_n - 1 LOOP
      v_linea := p_distribucion -> v_idx;
      v_monto_id := (v_linea ->> 'monto_id')::bigint;
      v_monto_aplicado := (v_linea ->> 'monto_aplicado')::numeric;

      INSERT INTO public.detalle_pagos (
        pago_id,
        monto_id,
        monto_aplicado,
        created_by,
        version_pago,
        sustituido_por_version
      ) VALUES (
        v_pago_id,
        v_monto_id,
        v_monto_aplicado,
        v_actor,
        1,
        NULL
      );

      SELECT round(
        m.monto - coalesce(sum(dp.monto_aplicado) FILTER (WHERE dp.deleted_at IS NULL), 0),
        2
      )
      INTO v_saldo_restante
      FROM public.montos_por_cobrar m
      LEFT JOIN public.detalle_pagos dp ON dp.monto_id = m.id
      WHERE m.id = v_monto_id
      GROUP BY m.monto;

      UPDATE public.montos_por_cobrar
      SET estado = CASE
        WHEN v_saldo_restante <= 0.005 THEN 'Pagado'
        ELSE 'Pendiente'
      END
      WHERE id = v_monto_id AND deleted_at IS NULL;
    END LOOP;
  END IF;

  -- 7. Actualizar saldo_a_favor únicamente en cuentas sanas (saldo >= 0)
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

  RETURN json_build_object(
    'pago_id',            v_pago_id,
    'codigo_transaccion', v_codigo,
    'monto_aplicado',     v_total_aplicado,
    'excedente',          v_excedente,
    'fecha_pago',         v_fecha_guardada,
    'created_at',         v_created_at,
    'requiere_revision',  v_requiere_revision,
    'idempotente',        false
  );
END;
$function$;

GRANT EXECUTE ON FUNCTION public.rpc_procesar_pago(
  bigint, bigint, bigint, numeric, text, text, text, uuid, jsonb, numeric, timestamptz, uuid, numeric, boolean
) TO authenticated;

-- -----------------------------------------------------------------------------
-- 4. RPC public.anular_pago (solo Administrador, orden canónico, sin saldos < 0)
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.anular_pago(
  p_pago_id    bigint,
  p_motivo     text,
  p_usuario_id uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_actor             uuid;
  v_rol               text;
  v_pre_socio_id      bigint;
  v_pre_inquilino_id  bigint;
  v_pago              record;
  v_detalle           record;
  v_ya_pagado         numeric(12,2);
  v_nuevo_estado      text;
  v_sum_aplicado      numeric(12,2) := 0;
  v_saldo_persona     numeric(12,2) := 0;
  v_delta             numeric(12,2) := 0;
  v_saldo_proyectado  numeric(12,2) := 0;
  v_deudas_ids        bigint[];
  v_det_total         integer := 0;
  v_det_activos       integer := 0;
  v_det_anulados      integer := 0;
  v_cancelado_omit    integer := 0;
BEGIN
  v_actor := auth.uid();
  v_rol := public.get_my_rol();

  IF v_actor IS NULL OR v_rol IS DISTINCT FROM 'Administrador'
     OR NOT EXISTS (SELECT 1 FROM public.perfiles pr WHERE pr.id = v_actor AND pr.activo IS TRUE) THEN
    RAISE EXCEPTION 'Acceso denegado: solo el rol Administrador autenticado puede anular pagos.';
  END IF;

  IF p_usuario_id IS NOT NULL AND p_usuario_id <> v_actor THEN
    RAISE EXCEPTION 'Identidad inválida: el usuario de anulación no coincide con la sesión autenticada.';
  END IF;

  IF p_motivo IS NULL OR length(trim(p_motivo)) < 5 THEN
    RAISE EXCEPTION 'El motivo de anulación es obligatorio (mínimo 5 caracteres).';
  END IF;

  -- Identificar pagador sin lock para adquirir el candado en el mismo orden canónico
  SELECT p.socio_id, p.inquilino_id
  INTO v_pre_socio_id, v_pre_inquilino_id
  FROM public.pagos p
  WHERE p.id = p_pago_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Pago % no encontrado.', p_pago_id;
  END IF;

  -- 1. Lock pagador PRIMERO
  IF v_pre_socio_id IS NOT NULL THEN
    SELECT coalesce(s.saldo_a_favor, 0)
    INTO v_saldo_persona
    FROM public.socios s
    WHERE s.id = v_pre_socio_id AND s.deleted_at IS NULL
    FOR UPDATE;
  ELSIF v_pre_inquilino_id IS NOT NULL THEN
    SELECT coalesce(i.saldo_a_favor, 0)
    INTO v_saldo_persona
    FROM public.inquilinos i
    WHERE i.id = v_pre_inquilino_id AND i.deleted_at IS NULL
    FOR UPDATE;
  END IF;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'El pagador del pago % no existe o fue dado de baja.', p_pago_id;
  END IF;

  -- 2. Lock pago y revalidar estado/titular bajo candado
  SELECT * INTO v_pago
  FROM public.pagos
  WHERE id = p_pago_id
  FOR UPDATE;

  IF v_pago.deleted_at IS NOT NULL THEN
    RAISE EXCEPTION 'El pago % ya está anulado.', p_pago_id;
  END IF;

  IF v_pago.socio_id IS DISTINCT FROM v_pre_socio_id
     OR v_pago.inquilino_id IS DISTINCT FROM v_pre_inquilino_id THEN
    RAISE EXCEPTION 'Inconsistencia concurrente en el titular del pago %.', p_pago_id;
  END IF;

  -- 3. Lock deudas afectadas en orden ASC por monto_id + conteo de líneas vigentes/anuladas
  SELECT count(*),
         count(*) FILTER (WHERE dp.deleted_at IS NULL AND dp.sustituido_por_version IS NULL),
         count(*) FILTER (WHERE dp.deleted_at IS NOT NULL),
         coalesce(array_agg(DISTINCT dp.monto_id ORDER BY dp.monto_id ASC) FILTER (WHERE dp.deleted_at IS NULL AND dp.sustituido_por_version IS NULL), '{}'::bigint[]),
         coalesce(sum(dp.monto_aplicado) FILTER (WHERE dp.deleted_at IS NULL AND dp.sustituido_por_version IS NULL), 0)
  INTO v_det_total, v_det_activos, v_det_anulados, v_deudas_ids, v_sum_aplicado
  FROM public.detalle_pagos dp
  WHERE dp.pago_id = p_pago_id;

  IF array_length(v_deudas_ids, 1) IS NOT NULL THEN
    PERFORM 1
    FROM public.montos_por_cobrar m
    WHERE m.id = ANY(v_deudas_ids)
    ORDER BY m.id ASC
    FOR UPDATE;
  END IF;

  -- 4. Validar procedencia estructurada y saldo proyectado ANTES de mutar datos
  v_delta := round(v_sum_aplicado - v_pago.monto_total, 2);
  v_saldo_proyectado := round(v_saldo_persona + v_delta, 2);

  IF v_sum_aplicado = 0 AND v_pago.monto_total > 0 THEN
    IF v_det_anulados > 0 THEN
      RAISE EXCEPTION 'El pago % no tiene aplicaciones activas (posee % líneas anuladas previamente). Requiere revisión administrativa.',
        p_pago_id, v_det_anulados;
    ELSIF coalesce(v_pago.es_anticipo_puro, false) IS NOT TRUE THEN
      RAISE EXCEPTION 'El pago % (S/ %) no posee detalle aplicado ni procedencia estructural de anticipo puro; requiere revisión administrativa antes de anular.',
        p_pago_id, to_char(v_pago.monto_total, 'FM999999990.00');
    END IF;
  END IF;

  IF v_delta < 0 AND v_saldo_proyectado < 0 THEN
    RAISE EXCEPTION 'No se puede anular el pago %: la reversión de S/ % dejaría saldo negativo (actual S/ %, proyectado S/ %). Regularice consumos posteriores o registre un ajuste autorizado.',
      p_pago_id,
      to_char(abs(v_delta), 'FM999999990.00'),
      to_char(v_saldo_persona, 'FM999999990.00'),
      to_char(v_saldo_proyectado, 'FM999999990.00');
  END IF;

  -- 5. Auditoría transaccional
  PERFORM set_config('app.audit_motivo', trim(p_motivo), true);

  -- 6. Soft-delete de cabecera y detalles
  UPDATE public.pagos
  SET
    deleted_at       = now(),
    anulado_por      = v_actor,
    motivo_anulacion = trim(p_motivo)
  WHERE id = p_pago_id;

  FOR v_detalle IN
    SELECT id, monto_id
    FROM public.detalle_pagos
    WHERE pago_id = p_pago_id
      AND deleted_at IS NULL
      AND sustituido_por_version IS NULL
    ORDER BY monto_id ASC, id ASC
  LOOP
    UPDATE public.detalle_pagos
    SET
      deleted_at       = now(),
      anulado_por      = v_actor,
      motivo_anulacion = trim(p_motivo)
    WHERE id = v_detalle.id;

    SELECT coalesce(sum(dp.monto_aplicado), 0)
    INTO v_ya_pagado
    FROM public.detalle_pagos dp
    WHERE dp.monto_id = v_detalle.monto_id AND dp.deleted_at IS NULL;

    SELECT CASE WHEN v_ya_pagado >= m.monto - 0.005 THEN 'Pagado' ELSE 'Pendiente' END
    INTO v_nuevo_estado
    FROM public.montos_por_cobrar m
    WHERE m.id = v_detalle.monto_id;

    -- Nunca reabrir indiscriminadamente cargos marcados Cancelado
    UPDATE public.montos_por_cobrar
    SET estado = v_nuevo_estado
    WHERE id = v_detalle.monto_id
      AND estado <> 'Cancelado'
      AND deleted_at IS NULL;

    IF NOT FOUND THEN
      v_cancelado_omit := v_cancelado_omit + 1;
    END IF;
  END LOOP;

  -- 7. Revertir saldo_a_favor únicamente cuando hay variación real (v_delta <> 0)
  IF v_delta <> 0 THEN
    IF v_pago.socio_id IS NOT NULL THEN
      UPDATE public.socios
      SET saldo_a_favor = v_saldo_proyectado
      WHERE id = v_pago.socio_id;
    ELSIF v_pago.inquilino_id IS NOT NULL THEN
      UPDATE public.inquilinos
      SET saldo_a_favor = v_saldo_proyectado
      WHERE id = v_pago.inquilino_id;
    END IF;
  END IF;

  RETURN jsonb_build_object(
    'ok',                        true,
    'pago_id',                   p_pago_id,
    'saldo_revertido',           v_delta,
    'saldo_resultante',          CASE WHEN v_delta <> 0 THEN v_saldo_proyectado ELSE v_saldo_persona END,
    'requiere_revision_previa',  (v_saldo_persona < 0),
    'deudas_cancelado_omitidas', v_cancelado_omit,
    'mensaje',                   'Pago anulado correctamente.'
  );
END;
$function$;

GRANT EXECUTE ON FUNCTION public.anular_pago(bigint, text, uuid) TO authenticated;

-- -----------------------------------------------------------------------------
-- 5. RPC public.rpc_cc_detalle_persona: incluir timestamps y versión para OCC
-- -----------------------------------------------------------------------------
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
  IF auth.uid() IS NULL OR coalesce(public.get_my_rol(), '') NOT IN ('Administrador', 'Caja')
     OR NOT EXISTS (SELECT 1 FROM public.perfiles pr WHERE pr.id = auth.uid() AND pr.activo IS TRUE) THEN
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
        s.updated_at,
        string_agg(p.codigo_puesto, ', ' ORDER BY p.codigo_puesto) AS codigo_puesto,
        min(p.id) AS puesto_id
      FROM public.socios s
      LEFT JOIN public.historial_titularidad ht
             ON ht.socio_id = s.id AND ht.fecha_fin IS NULL
      LEFT JOIN public.puestos p ON p.id = ht.puesto_id
      WHERE s.id = p_id AND s.deleted_at IS NULL
      GROUP BY s.id, s.apellidos, s.dni, s.estado, s.habilitado, s.saldo_a_favor, s.updated_at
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
        i.updated_at,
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
        'puesto_id',        d.puesto_id,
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
      SELECT coalesce(json_agg(pg ORDER BY pg.fecha_pago DESC, pg.id DESC), '[]'::json)
      FROM (
        SELECT
          p.id,
          p.codigo_transaccion,
          p.fecha_pago,
          p.created_at,
          p.updated_at,
          p.version_actual,
          p.requiere_revision,
          p.monto_total,
          p.metodo_pago,
          p.comprobante,
          p.deleted_at IS NOT NULL          AS anulado,
          p.motivo_anulacion,
          CASE
            WHEN p.deleted_at IS NOT NULL
             AND NOT EXISTS (
               SELECT 1 FROM public.detalle_pagos dp_s
               WHERE dp_s.pago_id = p.id AND dp_s.sustituido_por_version IS NOT NULL
             )
             AND (
               SELECT count(DISTINCT dp_t.deleted_at)
               FROM public.detalle_pagos dp_t
               WHERE dp_t.pago_id = p.id AND dp_t.deleted_at IS NOT NULL
             ) > 1
              THEN 'INDETERMINADA'
            ELSE 'VERIFICADA'
          END                               AS trazabilidad_detalle,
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
                AND  dp2.sustituido_por_version IS NULL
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

-- -----------------------------------------------------------------------------
-- 6. RPC: public.rpc_capacidades_sistema (para independencia real de frontend)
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
    'gestion_recibos',   (to_regprocedure('public.rpc_buscar_recibos(text,text,text,date,date,text,text,bigint,text,integer)') IS NOT NULL AND to_regprocedure('public.rpc_corregir_recibo_emitido(bigint,timestamptz,text,text,boolean,text,text,timestamptz,uuid,date)') IS NOT NULL)
  );
$function$;

GRANT EXECUTE ON FUNCTION public.rpc_capacidades_sistema() TO authenticated;

-- -----------------------------------------------------------------------------
-- 7. Alineación temporal canónica: fn_deudas_pagador, fn_resumen_deudas_por_pagador,
--    rpc_caja_cargar_deudas, rpc_cc_listar_personas y rpc_deudas_ambiguas_pendientes
-- -----------------------------------------------------------------------------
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
  WITH candidatos AS (
    SELECT DISTINCT mc.id
    FROM public.montos_por_cobrar mc
    WHERE mc.deleted_at IS NULL
      AND mc.estado <> 'Cancelado'
      AND (
        (p_tipo = 'socio' AND (
          mc.socio_id = p_id
          OR mc.puesto_id IN (
            SELECT ht.puesto_id FROM public.historial_titularidad ht WHERE ht.socio_id = p_id
          )
          OR mc.puesto_id IN (
            SELECT oa.puesto_id FROM public.ocupaciones_almacenes oa WHERE oa.socio_id = p_id
          )
        ))
        OR
        (p_tipo = 'inquilino' AND (
          nullif(to_jsonb(mc) ->> 'inquilino_id', '')::bigint = p_id
          OR mc.puesto_id IN (
            SELECT ha.puesto_id FROM public.historial_arriendos ha WHERE ha.inquilino_id = p_id
          )
          OR mc.puesto_id IN (
            SELECT oa.puesto_id FROM public.ocupaciones_almacenes oa WHERE oa.inquilino_id = p_id
          )
        ))
        OR
        (p_tipo = 'puesto' AND mc.puesto_id = p_id)
      )
      AND (
        p_tipo = 'puesto'
        OR public.fn_validar_pertenencia_deuda(mc.id, p_tipo, p_id) IS TRUE
      )
  )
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
  FROM candidatos cand
  JOIN public.montos_por_cobrar mc ON mc.id = cand.id
  JOIN public.conceptos c ON c.id = mc.concepto_id
  LEFT JOIN public.puestos p ON p.id = mc.puesto_id
  CROSS JOIN LATERAL (
    SELECT coalesce(sum(dp.monto_aplicado), 0)::numeric AS ya_pagado
    FROM public.detalle_pagos dp
    WHERE dp.monto_id = mc.id
      AND dp.deleted_at IS NULL
  ) pag
  ORDER BY mc.periodo_anio, mc.periodo_mes, mc.id;
$function$;

REVOKE EXECUTE ON FUNCTION public.fn_deudas_pagador(text, bigint) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.fn_deudas_pagador(text, bigint) FROM anon;
REVOKE EXECUTE ON FUNCTION public.fn_deudas_pagador(text, bigint) FROM authenticated;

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
  deudas_socio_cand AS (
    SELECT DISTINCT s.s_id AS persona_id, mp.monto_id, mp.saldo_pendiente
    FROM montos_pendientes mp
    CROSS JOIN LATERAL (
      SELECT mp.socio_id AS s_id WHERE mp.socio_id IS NOT NULL
      UNION
      SELECT ht.socio_id AS s_id FROM public.historial_titularidad ht WHERE ht.puesto_id = mp.puesto_id
      UNION
      SELECT oa.socio_id AS s_id FROM public.ocupaciones_almacenes oa WHERE oa.puesto_id = mp.puesto_id AND oa.socio_id IS NOT NULL
    ) s
    WHERE public.fn_validar_pertenencia_deuda(mp.monto_id, 'socio', s.s_id) IS TRUE
  ),
  deudas_inquilino_cand AS (
    SELECT DISTINCT i.i_id AS persona_id, mp.monto_id, mp.saldo_pendiente
    FROM montos_pendientes mp
    CROSS JOIN LATERAL (
      SELECT mp.inquilino_id AS i_id WHERE mp.inquilino_id IS NOT NULL
      UNION
      SELECT ha.inquilino_id AS i_id FROM public.historial_arriendos ha WHERE ha.puesto_id = mp.puesto_id
      UNION
      SELECT oa.inquilino_id AS i_id FROM public.ocupaciones_almacenes oa WHERE oa.puesto_id = mp.puesto_id AND oa.inquilino_id IS NOT NULL
    ) i
    WHERE public.fn_validar_pertenencia_deuda(mp.monto_id, 'inquilino', i.i_id) IS TRUE
  )
  SELECT 'socio'::text, ds.persona_id,
         sum(ds.saldo_pendiente)::numeric, count(*)::integer
  FROM deudas_socio_cand ds
  GROUP BY ds.persona_id
  UNION ALL
  SELECT 'inquilino'::text, di.persona_id,
         sum(di.saldo_pendiente)::numeric, count(*)::integer
  FROM deudas_inquilino_cand di
  GROUP BY di.persona_id;
$function$;

REVOKE ALL ON FUNCTION public.fn_resumen_deudas_por_pagador() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.fn_resumen_deudas_por_pagador() FROM anon;
REVOKE ALL ON FUNCTION public.fn_resumen_deudas_por_pagador() FROM authenticated;
GRANT EXECUTE ON FUNCTION public.fn_resumen_deudas_por_pagador() TO service_role;

CREATE OR REPLACE FUNCTION public.rpc_cc_listar_personas()
RETURNS json
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  result json;
BEGIN
  IF auth.uid() IS NULL OR coalesce(public.get_my_rol(), '') NOT IN ('Administrador', 'Caja')
     OR NOT EXISTS (SELECT 1 FROM public.perfiles pr WHERE pr.id = auth.uid() AND pr.activo IS TRUE) THEN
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
      string_agg(p.codigo_puesto, ', ' ORDER BY p.codigo_puesto) AS codigo_puesto,
      min(p.id)                       AS puesto_id,
      coalesce(r.deuda_pendiente, 0)  AS deuda_pendiente
    FROM public.socios s
    LEFT JOIN public.historial_titularidad ht
           ON ht.socio_id = s.id AND ht.fecha_fin IS NULL
    LEFT JOIN public.puestos p ON p.id = ht.puesto_id
    LEFT JOIN resumen r ON r.tipo = 'socio' AND r.persona_id = s.id
    WHERE s.deleted_at IS NULL
    GROUP BY s.id, s.apellidos, s.dni, s.estado, s.habilitado, s.saldo_a_favor, r.deuda_pendiente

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
  IF auth.uid() IS NULL OR coalesce(public.get_my_rol(), '') NOT IN ('Administrador', 'Caja')
     OR NOT EXISTS (SELECT 1 FROM public.perfiles pr WHERE pr.id = auth.uid() AND pr.activo IS TRUE) THEN
    RAISE EXCEPTION 'Acceso denegado: solo Administrador o Caja puede cargar deudas.';
  END IF;

  SELECT o_tipo, o_id INTO v_tipo, v_id
  FROM public.fn_resolver_pagador(p_puesto_id, p_persona_id, p_tipo);

  SELECT coalesce(
    json_agg(
      json_build_object(
        'monto_id',         d.monto_id,
        'puesto_id',        d.puesto_id,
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

CREATE OR REPLACE FUNCTION public.rpc_deudas_ambiguas_pendientes()
RETURNS json
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_result json;
BEGIN
  IF auth.uid() IS NULL OR coalesce(public.get_my_rol(), '') NOT IN ('Administrador', 'Caja')
     OR NOT EXISTS (SELECT 1 FROM public.perfiles pr WHERE pr.id = auth.uid() AND pr.activo IS TRUE) THEN
    RAISE EXCEPTION 'Acceso denegado.';
  END IF;

  WITH pagos_por_monto AS (
    SELECT dp.monto_id,
           coalesce(sum(dp.monto_aplicado), 0)::numeric AS ya_pagado
    FROM public.detalle_pagos dp
    WHERE dp.deleted_at IS NULL
    GROUP BY dp.monto_id
  ),
  pendientes AS (
    SELECT
      mc.id AS monto_id,
      mc.puesto_id,
      p.codigo_puesto,
      coalesce(c.nombre, 'Sin concepto') AS concepto,
      mc.periodo_anio,
      mc.periodo_mes,
      mc.fecha_generacion,
      mc.monto::numeric AS monto_original,
      round(mc.monto - coalesce(pm.ya_pagado, 0), 2) AS saldo_pendiente,
      mc.socio_id,
      nullif(to_jsonb(mc) ->> 'inquilino_id', '')::bigint AS inquilino_id
    FROM public.montos_por_cobrar mc
    JOIN public.conceptos c ON c.id = mc.concepto_id
    LEFT JOIN public.puestos p ON p.id = mc.puesto_id
    LEFT JOIN pagos_por_monto pm ON pm.monto_id = mc.id
    WHERE mc.deleted_at IS NULL
      AND mc.estado <> 'Cancelado'
      AND round(mc.monto - coalesce(pm.ya_pagado, 0), 2) > 0
      AND mc.socio_id IS NULL
      AND nullif(to_jsonb(mc) ->> 'inquilino_id', '')::bigint IS NULL
      AND mc.puesto_id IS NOT NULL
  ),
  con_asignacion AS (
    SELECT
      pe.*,
      EXISTS (
        SELECT 1 FROM public.historial_titularidad ht
        WHERE ht.puesto_id = pe.puesto_id
          AND public.fn_validar_pertenencia_deuda(pe.monto_id, 'socio', ht.socio_id) IS TRUE
      ) OR EXISTS (
        SELECT 1 FROM public.historial_arriendos ha
        WHERE ha.puesto_id = pe.puesto_id
          AND public.fn_validar_pertenencia_deuda(pe.monto_id, 'inquilino', ha.inquilino_id) IS TRUE
      ) OR EXISTS (
        SELECT 1 FROM public.ocupaciones_almacenes oa
        WHERE oa.puesto_id = pe.puesto_id
          AND (
            (oa.socio_id IS NOT NULL AND public.fn_validar_pertenencia_deuda(pe.monto_id, 'socio', oa.socio_id) IS TRUE)
            OR (oa.inquilino_id IS NOT NULL AND public.fn_validar_pertenencia_deuda(pe.monto_id, 'inquilino', oa.inquilino_id) IS TRUE)
          )
      ) AS tiene_pagador_unico
    FROM pendientes pe
  )
  SELECT coalesce(
    json_agg(
      json_build_object(
        'monto_id',         ca.monto_id,
        'puesto_id',        ca.puesto_id,
        'codigo_puesto',    ca.codigo_puesto,
        'concepto',         ca.concepto,
        'periodo_anio',     ca.periodo_anio,
        'periodo_mes',      ca.periodo_mes,
        'fecha_generacion', ca.fecha_generacion,
        'monto_original',   ca.monto_original,
        'saldo_pendiente',  ca.saldo_pendiente,
        'motivo_exclusion', 'ATRIBUCION_AMBIGUA_O_SIN_OCUPANTE'
      )
      ORDER BY ca.periodo_anio, ca.periodo_mes, ca.monto_id
    ),
    '[]'::json
  )
  INTO v_result
  FROM con_asignacion ca
  WHERE NOT ca.tiene_pagador_unico;

  RETURN v_result;
END;
$function$;

GRANT EXECUTE ON FUNCTION public.rpc_deudas_ambiguas_pendientes() TO authenticated;

COMMIT;
