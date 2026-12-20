# Intervención FIN-006 · Numeración Documental y Transición del Ejercicio 2027

Documentación técnica consolidada del candidato local **FIN-006** sobre la rama `codex/fin-006-numeracion-ejercicio-2027` (base productiva `c9481f38bed7de579a8a3f3bfde556034ee73903`, última migración productiva `00112`).

## Estado del Candidato

- **Migración reservada:** [00113_fin006_numeracion_documental.sql](../../../supabase/migrations/00113_fin006_numeracion_documental.sql) *(NO aplicada en producción)*
- **Contingencias no destructivas:** [00113_rollback.sql](../../../supabase/rollback/00113_rollback.sql) y [00113_reactivar.sql](../../../supabase/rollback/00113_reactivar.sql)
- **Estado inicial al instalar:** `fin006_privado.control.habilitado = false` (conserva intacto el comportamiento `RIB-` 2026)
- **Decisiones administrativas:** Todas pendientes de aprobación expresa (ver [DECISIONES_ADMINISTRATIVAS.md](DECISIONES_ADMINISTRATIVAS.md))

## Documentos de la Intervención

- [CONTINUIDAD.md](CONTINUIDAD.md) — Estado de checkpoints `HANDOFF-001` y `FIN-006.C1`–`C5`
- [MATRIZ_DEPENDENCIAS.md](MATRIZ_DEPENDENCIAS.md) — Inventario SQL/RPC/Angular/PDF/Excel/talonarios y hallazgo de 6 dígitos
- [DIAGNOSTICO_COMPLEMENTARIO.md](DIAGNOSTICO_COMPLEMENTARIO.md) — Antecedentes 2026 y script `READ ONLY`
- [ARQUITECTURA_DOCUMENTAL.md](ARQUITECTURA_DOCUMENTAL.md) — Separación en 3 niveles, esquema `fin006_privado` y reglas de emisión
- [DECISIONES_ADMINISTRATIVAS.md](DECISIONES_ADMINISTRATIVAS.md) — 10 decisiones pendientes de aprobación
- [MANUAL_OPERATIVO.md](MANUAL_OPERATIVO.md) — Operación de `/configuracion/numeracion`, Caja, Gestión de Recibos y contingencias
- [PLAN_TRANSICION_2027.md](PLAN_TRANSICION_2027.md) — Secuencia controlada de transición 2026–2027
- [PLAN_REGRESION_GENERAL_SIGCOOP.md](PLAN_REGRESION_GENERAL_SIGCOOP.md) — Plan documental de regresión integral del ERP

## Restricciones Vigentes

No aplicar `00113` en producción, no publicar en `main`, no desplegar en Cloudflare, no reiniciar secuencias (`pagos_id_seq`, `seq_codigo_transaccion`) y no activar `FIN-004.1`, `FIN-005` ni `FIN-006`.
