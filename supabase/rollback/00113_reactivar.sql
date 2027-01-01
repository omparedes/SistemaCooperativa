-- Reactiva FIN-006 bajo lock global exclusivo, exigiendo fecha >= 2027-01-01 (America/Lima),
-- regla FECHA_EMISION_SERVIDOR, cobertura vigente SOCIO+INQUILINO y cero cobros 2027+ sin documento.
BEGIN;
SET LOCAL lock_timeout = '5s';
SELECT pg_advisory_xact_lock(hashtext('fin006_series_global'));
DO $$
DECLARE
  v_fecha date := fin006_privado.fecha_actual_lima();
  v_regla text;
BEGIN
  IF v_fecha < DATE '2027-01-01' THEN
    RAISE EXCEPTION 'No se puede reactivar FIN-006 antes del 01/01/2027 (America/Lima); fecha servidor actual: %.',
      v_fecha USING ERRCODE = '22023';
  END IF;

  SELECT c.regla_ejercicio INTO v_regla
  FROM fin006_privado.control c
  WHERE c.singleton;

  IF v_regla IS DISTINCT FROM 'FECHA_EMISION_SERVIDOR' THEN
    RAISE EXCEPTION 'No se puede reactivar FIN-006 con regla de ejercicio %. Solo se admite FECHA_EMISION_SERVIDOR (H3).',
      coalesce(v_regla, 'NULL') USING ERRCODE = '22023';
  END IF;

  IF NOT fin006_privado.cobertura_vigente(v_fecha) THEN
    RAISE EXCEPTION 'No se puede reactivar FIN-006 en fecha % (America/Lima): faltan series ACTIVAS vigentes SOCIO+INQUILINO con política CONSERVAR_VINCULO.',
      v_fecha USING ERRCODE = '22023';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.pagos p
    LEFT JOIN fin006_privado.documentos_emitidos d ON d.pago_id = p.id
    WHERE p.deleted_at IS NULL
      AND (p.created_at AT TIME ZONE 'America/Lima')::date >= DATE '2027-01-01'
      AND d.id IS NULL
  ) THEN
    RAISE EXCEPTION 'Reactivación detenida: existen cobros del ejercicio 2027 sin numeración documental. Eleve el caso a Dirección Técnica; no renumerar automáticamente.'
      USING ERRCODE = '22023';
  END IF;
END
$$;
WITH cambio AS (
  UPDATE fin006_privado.control
  SET habilitado = true,
      regla_ejercicio = 'FECHA_EMISION_SERVIDOR',
      primera_activacion_at = coalesce(primera_activacion_at, clock_timestamp()),
      revision = revision + 1,
      updated_at = clock_timestamp()
  WHERE singleton AND NOT habilitado
  RETURNING singleton
)
INSERT INTO fin006_privado.eventos (entidad, accion, evidencia)
SELECT 'CONTROL', 'REACTIVAR', 'Reactivación autorizada de FIN-006 con validaciones H2/H3/H4 verificadas'
FROM cambio;
COMMIT;
