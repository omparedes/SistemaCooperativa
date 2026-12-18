-- =============================================================================
-- Migración 00103 — Ajustes Administrativos de Saldo a Favor con Trazabilidad
-- Cooperativa Primero de Mayo · SistemaCooperativa (FIN-001B.1 §2)
-- -----------------------------------------------------------------------------
-- Objetivo:
--   1. Tabla append-only `public.ajustes_saldo_favor` (sin políticas INSERT/
--      UPDATE/DELETE directas; lectura Administrador y Caja).
--   2. RPC `rpc_ajustar_saldo_favor`:
--      - Solo `Administrador` autenticado (`auth.uid()`).
--      - Valida saldo objetivo >= 0 en céntimos exactos y diferencia <> 0.
--      - Bloquea persona `FOR UPDATE` y valida concurrencia (`p_expected_updated_at`).
--      - Soporta idempotencia (`p_idempotency_key`) y reversión compensatoria
--        vinculada (`p_ajuste_revertido_id`), sin borrar historial.
--      - No genera cobro, movimiento de efectivo, recibo ni consume correlativo.
--   3. RPC `rpc_listar_ajustes_saldo`: consulta historial por pagador.
-- =============================================================================

BEGIN;

CREATE TABLE IF NOT EXISTS public.ajustes_saldo_favor (
  id                  bigserial     PRIMARY KEY,
  tipo_pagador        text          NOT NULL CHECK (tipo_pagador IN ('socio', 'inquilino')),
  socio_id            bigint        REFERENCES public.socios(id) ON DELETE RESTRICT,
  inquilino_id        bigint        REFERENCES public.inquilinos(id) ON DELETE RESTRICT,
  saldo_anterior      numeric(10,2) NOT NULL,
  diferencia          numeric(10,2) NOT NULL CHECK (diferencia <> 0),
  saldo_resultante    numeric(10,2) NOT NULL,
  motivo              text          NOT NULL CHECK (length(trim(motivo)) >= 5),
  referencia          text,
  pago_vinculado_id   bigint        REFERENCES public.pagos(id) ON DELETE RESTRICT,
  ajuste_revertido_id bigint        REFERENCES public.ajustes_saldo_favor(id) ON DELETE RESTRICT,
  idempotency_key     uuid          NOT NULL UNIQUE,
  idempotency_hash    text,
  idempotency_actor   uuid,
  created_at          timestamptz   NOT NULL DEFAULT now(),
  created_by          uuid          NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  CONSTRAINT chk_ajuste_saldo_resultante_valido CHECK (
    saldo_resultante >= 0 OR ajuste_revertido_id IS NOT NULL
  ),
  CONSTRAINT chk_ajuste_pagador_xor CHECK (
    (tipo_pagador = 'socio' AND socio_id IS NOT NULL AND inquilino_id IS NULL)
    OR
    (tipo_pagador = 'inquilino' AND socio_id IS NULL AND inquilino_id IS NOT NULL)
  )
);

ALTER TABLE public.ajustes_saldo_favor
  ADD COLUMN IF NOT EXISTS idempotency_hash  text,
  ADD COLUMN IF NOT EXISTS idempotency_actor uuid;

-- Compatibilidad para tablas preservadas tras rollback + reinstalación de 00103:
-- reemplaza cualquier CHECK previo `saldo_resultante >= 0` por `chk_ajuste_saldo_resultante_valido`.
DO $$
DECLARE
  v_con record;
BEGIN
  FOR v_con IN
    SELECT c.conname
    FROM pg_constraint c
    WHERE c.conrelid = 'public.ajustes_saldo_favor'::regclass
      AND c.contype = 'c'
      AND pg_get_constraintdef(c.oid) ~* 'saldo_resultante\s*>=\s*0'
      AND pg_get_constraintdef(c.oid) !~* 'ajuste_revertido_id'
  LOOP
    EXECUTE format('ALTER TABLE public.ajustes_saldo_favor DROP CONSTRAINT IF EXISTS %I', v_con.conname);
  END LOOP;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint c
    WHERE c.conrelid = 'public.ajustes_saldo_favor'::regclass
      AND c.conname = 'chk_ajuste_saldo_resultante_valido'
  ) THEN
    ALTER TABLE public.ajustes_saldo_favor
      ADD CONSTRAINT chk_ajuste_saldo_resultante_valido
      CHECK (saldo_resultante >= 0 OR ajuste_revertido_id IS NOT NULL);
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS idx_ajustes_saldo_reversion_unica
  ON public.ajustes_saldo_favor (ajuste_revertido_id)
  WHERE ajuste_revertido_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_ajustes_saldo_socio
  ON public.ajustes_saldo_favor (socio_id, created_at DESC)
  WHERE socio_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_ajustes_saldo_inquilino
  ON public.ajustes_saldo_favor (inquilino_id, created_at DESC)
  WHERE inquilino_id IS NOT NULL;

DROP TRIGGER IF EXISTS trg_audit_ajustes_saldo_favor ON public.ajustes_saldo_favor;
CREATE TRIGGER trg_audit_ajustes_saldo_favor
  AFTER INSERT OR UPDATE OR DELETE ON public.ajustes_saldo_favor
  FOR EACH ROW EXECUTE FUNCTION public.log_audit_action();

ALTER TABLE public.ajustes_saldo_favor ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS pol_ajustes_saldo_select ON public.ajustes_saldo_favor;
CREATE POLICY pol_ajustes_saldo_select ON public.ajustes_saldo_favor
  FOR SELECT TO authenticated
  USING (public.get_my_rol() IN ('Administrador', 'Caja'));

REVOKE ALL ON public.ajustes_saldo_favor FROM anon, authenticated;
GRANT SELECT ON public.ajustes_saldo_favor TO authenticated;

-- -----------------------------------------------------------------------------
-- RPC: public.rpc_ajustar_saldo_favor
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rpc_ajustar_saldo_favor(
  p_tipo                text,
  p_persona_id          bigint,
  p_saldo_objetivo      numeric,
  p_motivo              text,
  p_referencia          text        DEFAULT NULL,
  p_pago_vinculado_id   bigint      DEFAULT NULL,
  p_ajuste_revertido_id bigint      DEFAULT NULL,
  p_expected_updated_at timestamptz DEFAULT NULL,
  p_idempotency_key     uuid        DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_actor             uuid;
  v_rol               text;
  v_existente         record;
  v_saldo_actual      numeric(10,2);
  v_updated_at        timestamptz;
  v_diferencia        numeric(10,2);
  v_pago_chk          record;
  v_ajuste_rev        record;
  v_ajuste_id         bigint;
  v_nuevo_updated_at  timestamptz;
  v_idemp_hash        text;
  v_objetivo_inverso  numeric(10,2);
  v_piso_permitido    numeric(10,2);
BEGIN
  v_actor := auth.uid();
  v_rol := public.get_my_rol();

  IF v_actor IS NULL OR v_rol IS DISTINCT FROM 'Administrador'
     OR NOT EXISTS (SELECT 1 FROM public.perfiles pr WHERE pr.id = v_actor AND pr.activo IS TRUE) THEN
    RAISE EXCEPTION 'Acceso denegado: solo el rol Administrador autenticado puede ajustar saldos a favor.';
  END IF;

  IF p_tipo NOT IN ('socio', 'inquilino') THEN
    RAISE EXCEPTION 'Tipo de pagador inválido: %.', p_tipo;
  END IF;

  IF p_persona_id IS NULL OR p_persona_id <= 0 THEN
    RAISE EXCEPTION 'Identificador de persona inválido.';
  END IF;

  IF p_idempotency_key IS NULL THEN
    RAISE EXCEPTION 'La clave de idempotencia es obligatoria para registrar un ajuste.';
  END IF;

  v_idemp_hash := md5(
    jsonb_build_object(
      'op', 'rpc_ajustar_saldo_favor',
      'tipo', p_tipo,
      'persona_id', p_persona_id,
      'saldo_objetivo', round(coalesce(p_saldo_objetivo, -1), 2),
      'motivo', trim(coalesce(p_motivo, '')),
      'referencia', nullif(trim(coalesce(p_referencia, '')), ''),
      'pago_vinculado_id', p_pago_vinculado_id,
      'ajuste_revertido_id', p_ajuste_revertido_id
    )::text
  );

  -- Idempotencia vinculada a operación + actor + payload (con lock transaccional)
  PERFORM pg_advisory_xact_lock(hashtext('ajuste_idemp:' || p_idempotency_key::text));

  SELECT * INTO v_existente
  FROM public.ajustes_saldo_favor a
  WHERE a.idempotency_key = p_idempotency_key;

  IF FOUND THEN
    IF v_existente.idempotency_hash IS DISTINCT FROM v_idemp_hash
       OR v_existente.idempotency_actor IS DISTINCT FROM v_actor THEN
      RAISE EXCEPTION 'Conflicto de idempotencia: la clave % ya fue utilizada en otro ajuste o por otro usuario.', p_idempotency_key;
    END IF;

    RETURN jsonb_build_object(
      'ok',               true,
      'idempotente',      true,
      'ajuste_id',        v_existente.id,
      'saldo_anterior',   v_existente.saldo_anterior,
      'diferencia',       v_existente.diferencia,
      'saldo_resultante', v_existente.saldo_resultante
    );
  END IF;

  IF p_expected_updated_at IS NULL THEN
    RAISE EXCEPTION 'La versión del registro (expected_updated_at) es obligatoria.';
  END IF;

  IF p_saldo_objetivo IS NULL OR round(p_saldo_objetivo, 2) <> p_saldo_objetivo
     OR (p_ajuste_revertido_id IS NULL AND p_saldo_objetivo < 0) THEN
    RAISE EXCEPTION 'El saldo objetivo debe ser mayor o igual a cero en céntimos exactos (salvo reversión vinculada).';
  END IF;

  IF p_motivo IS NULL OR length(trim(p_motivo)) < 5 THEN
    RAISE EXCEPTION 'El motivo del ajuste es obligatorio (mínimo 5 caracteres).';
  END IF;

  -- Bloqueo pesimista de persona
  IF p_tipo = 'socio' THEN
    SELECT coalesce(s.saldo_a_favor, 0), s.updated_at
    INTO v_saldo_actual, v_updated_at
    FROM public.socios s
    WHERE s.id = p_persona_id AND s.deleted_at IS NULL
    FOR UPDATE;
  ELSE
    SELECT coalesce(i.saldo_a_favor, 0), i.updated_at
    INTO v_saldo_actual, v_updated_at
    FROM public.inquilinos i
    WHERE i.id = p_persona_id AND i.deleted_at IS NULL
    FOR UPDATE;
  END IF;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'La persona solicitada no existe o está dada de baja.';
  END IF;

  IF v_updated_at <> p_expected_updated_at THEN
    RAISE EXCEPTION 'El saldo de la cuenta fue modificado por otra operación. Actualice la ficha antes de confirmar.';
  END IF;

  v_diferencia := round(p_saldo_objetivo - v_saldo_actual, 2);
  IF v_diferencia = 0 THEN
    RAISE EXCEPTION 'El saldo objetivo (S/ %) coincide con el saldo actual: no hay diferencia a ajustar.',
      to_char(p_saldo_objetivo, 'FM999999990.00');
  END IF;

  -- Validar pago vinculado (opcional)
  IF p_pago_vinculado_id IS NOT NULL THEN
    SELECT p.id, p.socio_id, p.inquilino_id
    INTO v_pago_chk
    FROM public.pagos p
    WHERE p.id = p_pago_vinculado_id;

    IF NOT FOUND OR (
      (p_tipo = 'socio' AND v_pago_chk.socio_id IS DISTINCT FROM p_persona_id) OR
      (p_tipo = 'inquilino' AND v_pago_chk.inquilino_id IS DISTINCT FROM p_persona_id)
    ) THEN
      RAISE EXCEPTION 'El pago vinculado #% no pertenece al responsable seleccionado.', p_pago_vinculado_id;
    END IF;
  END IF;

  -- Validar ajuste revertido (reversión compensatoria 1:1 con delta inverso exacto)
  IF p_ajuste_revertido_id IS NOT NULL THEN
    SELECT a.*
    INTO v_ajuste_rev
    FROM public.ajustes_saldo_favor a
    WHERE a.id = p_ajuste_revertido_id
    FOR UPDATE;

    IF NOT FOUND OR v_ajuste_rev.tipo_pagador <> p_tipo OR (
      (p_tipo = 'socio' AND v_ajuste_rev.socio_id IS DISTINCT FROM p_persona_id) OR
      (p_tipo = 'inquilino' AND v_ajuste_rev.inquilino_id IS DISTINCT FROM p_persona_id)
    ) THEN
      RAISE EXCEPTION 'El ajuste previo #% a compensar no pertenece al responsable seleccionado.', p_ajuste_revertido_id;
    END IF;

    IF EXISTS (
      SELECT 1 FROM public.ajustes_saldo_favor r
      WHERE r.ajuste_revertido_id = p_ajuste_revertido_id
    ) THEN
      RAISE EXCEPTION 'El ajuste #% ya fue revertido anteriormente. No se permite doble reversión.', p_ajuste_revertido_id;
    END IF;

    v_objetivo_inverso := round(v_saldo_actual - v_ajuste_rev.diferencia, 2);
    -- Permitir resultado negativo únicamente cuando se restaura un saldo negativo previo
    -- sin agravar esa posición por consumo posterior de crédito.
    v_piso_permitido := LEAST(0::numeric(10,2), v_ajuste_rev.saldo_anterior);
    IF v_objetivo_inverso < v_piso_permitido THEN
      RAISE EXCEPTION 'No se puede revertir el ajuste #%: el crédito fue consumido posteriormente y la reversión agravaría el saldo negativo (proyectado S/ %, mínimo permitido S/ %). Derivar a revisión.',
        p_ajuste_revertido_id,
        to_char(v_objetivo_inverso, 'FM999999990.00'),
        to_char(v_piso_permitido, 'FM999999990.00');
    END IF;

    IF round(p_saldo_objetivo, 2) <> v_objetivo_inverso THEN
      RAISE EXCEPTION 'La reversión del ajuste #% exige un saldo objetivo inverso exacto de S/ % (recibido S/ %).',
        p_ajuste_revertido_id,
        to_char(v_objetivo_inverso, 'FM999999990.00'),
        to_char(round(p_saldo_objetivo, 2), 'FM999999990.00');
    END IF;
  END IF;

  PERFORM set_config('app.audit_motivo', trim(p_motivo), true);

  IF p_tipo = 'socio' THEN
    UPDATE public.socios
    SET saldo_a_favor = p_saldo_objetivo
    WHERE id = p_persona_id
    RETURNING updated_at INTO v_nuevo_updated_at;
  ELSE
    UPDATE public.inquilinos
    SET saldo_a_favor = p_saldo_objetivo
    WHERE id = p_persona_id
    RETURNING updated_at INTO v_nuevo_updated_at;
  END IF;

  INSERT INTO public.ajustes_saldo_favor (
    tipo_pagador,
    socio_id,
    inquilino_id,
    saldo_anterior,
    diferencia,
    saldo_resultante,
    motivo,
    referencia,
    pago_vinculado_id,
    ajuste_revertido_id,
    idempotency_key,
    idempotency_hash,
    idempotency_actor,
    created_by
  ) VALUES (
    p_tipo,
    CASE WHEN p_tipo = 'socio' THEN p_persona_id ELSE NULL END,
    CASE WHEN p_tipo = 'inquilino' THEN p_persona_id ELSE NULL END,
    v_saldo_actual,
    v_diferencia,
    p_saldo_objetivo,
    trim(p_motivo),
    nullif(trim(p_referencia), ''),
    p_pago_vinculado_id,
    p_ajuste_revertido_id,
    p_idempotency_key,
    v_idemp_hash,
    v_actor,
    v_actor
  )
  RETURNING id INTO v_ajuste_id;

  RETURN jsonb_build_object(
    'ok',               true,
    'idempotente',      false,
    'ajuste_id',        v_ajuste_id,
    'saldo_anterior',   v_saldo_actual,
    'diferencia',       v_diferencia,
    'saldo_resultante', p_saldo_objetivo,
    'updated_at',       v_nuevo_updated_at
  );
END;
$function$;

GRANT EXECUTE ON FUNCTION public.rpc_ajustar_saldo_favor(
  text, bigint, numeric, text, text, bigint, bigint, timestamptz, uuid
) TO authenticated;

-- -----------------------------------------------------------------------------
-- RPC: public.rpc_listar_ajustes_saldo
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rpc_listar_ajustes_saldo(
  p_tipo       text,
  p_persona_id bigint
)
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

  IF p_tipo NOT IN ('socio', 'inquilino') OR p_persona_id IS NULL OR p_persona_id <= 0 THEN
    RAISE EXCEPTION 'Parámetros inválidos.';
  END IF;

  SELECT coalesce(jsonb_agg(jsonb_build_object(
    'id',                  a.id,
    'tipo_pagador',        a.tipo_pagador,
    'saldo_anterior',      a.saldo_anterior,
    'diferencia',          a.diferencia,
    'saldo_resultante',    a.saldo_resultante,
    'motivo',              a.motivo,
    'referencia',          a.referencia,
    'pago_vinculado_id',   a.pago_vinculado_id,
    'ajuste_revertido_id', a.ajuste_revertido_id,
    'ya_revertido',        EXISTS (
      SELECT 1 FROM public.ajustes_saldo_favor r WHERE r.ajuste_revertido_id = a.id
    ),
    'created_at',          a.created_at,
    'actor',               coalesce(pf.nombres, pf.email, 'Administrador')
  ) ORDER BY a.created_at DESC, a.id DESC), '[]'::jsonb)
  INTO v_result
  FROM public.ajustes_saldo_favor a
  LEFT JOIN public.perfiles pf ON pf.id = a.created_by
  WHERE a.tipo_pagador = p_tipo
    AND (
      (p_tipo = 'socio' AND a.socio_id = p_persona_id) OR
      (p_tipo = 'inquilino' AND a.inquilino_id = p_persona_id)
    );

  RETURN v_result;
END;
$function$;

GRANT EXECUTE ON FUNCTION public.rpc_listar_ajustes_saldo(text, bigint) TO authenticated;

COMMIT;
