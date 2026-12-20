-- Reactiva FIN-006 bajo lock global exclusivo, únicamente con autorización expresa y cobertura vigente en America/Lima.
BEGIN;
SET LOCAL lock_timeout = '5s';
SELECT pg_advisory_xact_lock(hashtext('fin006_series_global'));
DO $$
BEGIN
  IF NOT fin006_privado.cobertura_vigente(fin006_privado.fecha_actual_lima()) THEN
    RAISE EXCEPTION 'No se puede reactivar FIN-006 en fecha % (America/Lima): faltan series ACTIVAS vigentes con cobertura completa y política CONSERVAR_VINCULO.',
      fin006_privado.fecha_actual_lima();
  END IF;
END
$$;
WITH cambio AS (
  UPDATE fin006_privado.control
  SET habilitado = true, revision = revision + 1, updated_at = clock_timestamp()
  WHERE singleton AND NOT habilitado
  RETURNING singleton
)
INSERT INTO fin006_privado.eventos (entidad, accion, evidencia)
SELECT 'CONTROL', 'REACTIVAR', 'Reactivación autorizada de FIN-006 con cobertura vigente verificada'
FROM cambio;
COMMIT;
