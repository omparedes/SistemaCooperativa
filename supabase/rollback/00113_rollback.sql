-- Suspende exclusivamente FIN-006 bajo lock global exclusivo y conserva íntegros documentos, contadores y configuraciones.
BEGIN;
SET LOCAL lock_timeout = '5s';
SELECT pg_advisory_xact_lock(hashtext('fin006_series_global'));
WITH cambio AS (
  UPDATE fin006_privado.control
  SET habilitado = false, revision = revision + 1, updated_at = clock_timestamp()
  WHERE singleton AND habilitado
  RETURNING singleton
)
INSERT INTO fin006_privado.eventos (entidad, accion, evidencia)
SELECT 'CONTROL', 'SUSPENDER', 'Suspensión controlada no destructiva de FIN-006'
FROM cambio;
COMMIT;
