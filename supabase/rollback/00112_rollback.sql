-- Suspende exclusivamente FIN-005 y conserva todos sus documentos y permisos.
BEGIN;
SET LOCAL lock_timeout='5s';
WITH cambio AS (
  UPDATE fin005_privado.control SET habilitado=false,revision=revision+1
  WHERE singleton AND habilitado RETURNING singleton
)
INSERT INTO fin005_privado.eventos(entidad,accion,evidencia)
SELECT 'FONDO','suspender','Suspensión controlada de FIN-005' FROM cambio;
COMMIT;
