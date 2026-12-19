-- Ejecutar solo con autorización independiente de Administración y Contabilidad.
-- Las designaciones, custodias documentadas y orígenes se cargan mediante un procedimiento autorizado.
BEGIN;
SET LOCAL lock_timeout='5s';
LOCK TABLE fin005_privado.responsables, fin005_privado.custodias, fin005_privado.origenes IN SHARE MODE;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM fin005_privado.responsables r JOIN public.perfiles p ON p.id=r.usuario AND p.activo WHERE r.registrar)
    OR NOT EXISTS (SELECT 1 FROM fin005_privado.responsables a JOIN public.perfiles pa ON pa.id=a.usuario AND pa.activo
      JOIN fin005_privado.responsables r ON r.usuario<>a.usuario AND r.registrar
      JOIN public.perfiles pr ON pr.id=r.usuario AND pr.activo WHERE a.aprobar)
    OR NOT EXISTS (SELECT 1 FROM fin005_privado.custodias)
    OR NOT EXISTS (SELECT 1 FROM fin005_privado.origenes) THEN
    RAISE EXCEPTION 'Faltan custodias, orígenes o responsables independientes y activos.';
  END IF;
END
$$;
WITH cambio AS (
  UPDATE fin005_privado.control SET habilitado=true,revision=revision+1
  WHERE singleton AND NOT habilitado RETURNING singleton
)
INSERT INTO fin005_privado.eventos(entidad,accion,evidencia)
SELECT 'FONDO','reactivar','Reactivación autorizada de FIN-005' FROM cambio;
COMMIT;
