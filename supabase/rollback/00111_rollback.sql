-- Suspende nuevas entregas de Caja. Conserva custodia, recepciones y contingencias.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='20s';
DO $$
BEGIN
  IF fin0041_privado.fase() IN ('PROTECCION','OPERATIVO') THEN
    PERFORM fin0041_privado.transicionar('SUSPENDIDO','Suspensión controlada mediante procedimiento 00111');
  END IF;
END
$$;
NOTIFY pgrst,'reload schema';
COMMIT;
