-- Suspende escrituras y conserva consultas, saldos, auditoría y protección de cotejos.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='15s';
UPDATE fin004_privado.control SET habilitado=false WHERE singleton;
NOTIFY pgrst,'reload schema';
COMMIT;
