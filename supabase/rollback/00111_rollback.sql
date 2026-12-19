-- Suspende nuevas escrituras y traslados de Caja. Conserva recuentos,
-- cotejos, controles de saldo, historial y consultas.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='20s';
DO $$ BEGIN PERFORM fin0041_privado.bloquear(); END $$;
UPDATE fin0041_privado.control SET escrituras_habilitadas=false,traslados_autorizados=false WHERE singleton;
NOTIFY pgrst,'reload schema';
COMMIT;
