# Intervención FIN-006 · Numeración Documental y Transición del Ejercicio 2027

Documentación técnica consolidada del candidato local **FIN-006.R5** sobre la rama `codex/fin-006-numeracion-ejercicio-2027` (base productiva `c9481f38bed7de579a8a3f3bfde556034ee73903`, última migración productiva `00112`).

## Estado del Candidato

- **Migración candidata:** [00113_fin006_numeracion_documental.sql](../../../supabase/migrations/00113_fin006_numeracion_documental.sql) *(NO aplicada en producción)*
- **Contingencias no destructivas:** [00113_rollback.sql](../../../supabase/rollback/00113_rollback.sql) y [00113_reactivar.sql](../../../supabase/rollback/00113_reactivar.sql)
- **Estado inicial al instalar (instalación pasiva):** `fin006_privado.control.habilitado = false` (**68/68** huellas financieras — `41/41` `public` + `27/27` privadas — y ambas secuencias técnicas intactas).
- **Política de rectificación operativa:** únicamente `CONSERVAR_VINCULO` (la sustitución documental es capacidad futura pendiente).
- **Deuda técnica legada:** [DEBT-RIB-001.md](DEBT-RIB-001.md) (`H-02`, no modifica `00102`).
- **Decisiones administrativas:** las 10 decisiones siguen pendientes de aprobación expresa (ver [DECISIONES_ADMINISTRATIVAS.md](DECISIONES_ADMINISTRATIVAS.md)).

## Documentos de la Intervención

- [CONTINUIDAD.md](CONTINUIDAD.md) — Trazabilidad de checkpoints (`HANDOFF-001` → `FIN-006.R5`)
- [ARQUITECTURA_DOCUMENTAL.md](ARQUITECTURA_DOCUMENTAL.md) — Separación en 3 niveles, validación preventiva `R5A` y protocolo de bloqueos `R5B`
- [MANUAL_OPERATIVO.md](MANUAL_OPERATIVO.md) — Operación de `/configuracion/numeracion`, Caja, Gestión de Recibos y contingencias
- [PLAN_TRANSICION_2027.md](PLAN_TRANSICION_2027.md) — Instalación pasiva vs. activación operativa 2027
- [DECISIONES_ADMINISTRATIVAS.md](DECISIONES_ADMINISTRATIVAS.md) — 10 decisiones pendientes
- [MATRIZ_DEPENDENCIAS.md](MATRIZ_DEPENDENCIAS.md) — Inventario SQL/RPC/Angular/PDF/Excel/talonarios
- [DIAGNOSTICO_COMPLEMENTARIO.md](DIAGNOSTICO_COMPLEMENTARIO.md) — Antecedentes 2026 y consulta `READ ONLY` (`H-05`)
- [DEBT-RIB-001.md](DEBT-RIB-001.md) — Deuda técnica legada `lpad` 6 dígitos en `00102`
- [MATRIZ_REMEDIACION_AUD-FIN-006.md](MATRIZ_REMEDIACION_AUD-FIN-006.md) — Trazabilidad `H-01`–`H-07`
- [MATRIZ_PRUEBAS_FIN-006_R.md](MATRIZ_PRUEBAS_FIN-006_R.md) — Cobertura R1–R4
- [PLAN_REGRESION_GENERAL_SIGCOOP.md](PLAN_REGRESION_GENERAL_SIGCOOP.md) — Plan documental de regresión integral del ERP
