-- Reactiva FIN-006 únicamente con autorización expresa y al menos una serie ACTIVA.
BEGIN;
SET LOCAL lock_timeout = '5s';
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM fin006_privado.series_config WHERE estado = 'ACTIVA') THEN
    RAISE EXCEPTION 'No existe ninguna serie ACTIVA en fin006_privado.series_config para reactivar FIN-006.';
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
SELECT 'CONTROL', 'REACTIVAR', 'Reactivación autorizada de FIN-006'
FROM cambio;
COMMIT;
