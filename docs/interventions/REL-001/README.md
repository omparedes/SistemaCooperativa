# REL-001 — Consolidación Técnica SIGCOOP v2.6.0

## Estado general

- **Rama candidata:** `codex/rel-001-consolidacion-v2.6.0`
- **Línea base productiva:** `main` @ `3f6971dca6796efd9f639315deb4b31967dfc255`
- **Versión candidata:** `SIGCOOP v2.6.0` (pendiente de liberación)
- **Última migración aplicada en producción:** `00113_fin006_numeracion_documental.sql` (instalación pasiva)
- **Estado de módulos financieros:**
  - `FIN-004.1`: `INSTALADO` (7 disparadores de integración deshabilitados).
  - `FIN-005` (Fondo Santa Rosa): consulta administrativa; escrituras financieras suspendidas (`habilitado = false`).
  - `FIN-006` (Numeración documental 2027): instalado en modo pasivo (`habilitado = false`).
  - **Numeración operativa vigente:** formato legado `RIB-`.

## Documentos incluidos

| Archivo | Propósito |
|---|---|
| [MANUAL_OPERATIVO_SIGCOOP.md](MANUAL_OPERATIVO_SIGCOOP.md) | Operación diaria de Caja, recibos, cobros, arqueo, anulaciones y reimpresiones. |
| [MANUAL_ADMINISTRATIVO_SIGCOOP.md](MANUAL_ADMINISTRATIVO_SIGCOOP.md) | Gestión de tarifas, facturación, configuración, reportes, auditoría y usuarios. |
| [MANUAL_TECNICO_SIGCOOP.md](MANUAL_TECNICO_SIGCOOP.md) | Arquitectura Angular 22 / PostgreSQL 17, migraciones, seguridad, DR y contingencias. |
| [CHECKLIST_VALIDACION_OPERADOR.md](CHECKLIST_VALIDACION_OPERADOR.md) | Lista de verificación visual autenticada para el operador (`OBS-REL-01`). |
| [ACTA_DECISIONES_ADMINISTRATIVAS_2027.md](ACTA_DECISIONES_ADMINISTRATIVAS_2027.md) | 10 decisiones administrativas pendientes antes de activar FIN-006 en 2027. |
| [PLAN_TRANSICION_2027.md](PLAN_TRANSICION_2027.md) | Hoja de ruta operativa y técnica para el cambio de ejercicio 2026–2027. |
| [PLAN_LIBERACION_FINAL_SIGCOOP.md](PLAN_LIBERACION_FINAL_SIGCOOP.md) | Protocolo de liberación controlada para la versión consolidada v2.6.0. |

## Restricciones vigentes

- No se han modificado migraciones publicadas (`00001`–`00113`) ni se ha creado `00114`.
- No se han activado `FIN-004.1`, `FIN-005` ni `FIN-006`.
- El diagnóstico histórico `H-05` permanece pendiente de autorización expresa para restaurar el respaldo privado `prod_pre_00113.dump` en entorno aislado.
- La deuda técnica `DEBT-RIB-001` (límite de 6 dígitos en el generador RIB legado) permanece documentada y diferida sin cambios de código.
