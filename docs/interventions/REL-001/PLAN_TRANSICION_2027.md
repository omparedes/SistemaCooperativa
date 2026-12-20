# Plan de Transición Documental 2026–2027 (`FIN-006`)

## 1. Principios inmutables

- Conservar `pagos.id`, `pagos_id_seq`, `seq_codigo_transaccion` y todos los códigos `RIB-` emitidos en 2026.
- No renumerar ni modificar documentos, saldos, obligaciones ni cierres históricos.
- No activar `FIN-006` automáticamente por calendario: toda habilitación requiere decisión administrativa expresa y motivo auditado.

## 2. Fases de transición

| Fase | Ventana sugerida | Requisitos de entrada | Acciones clave | Criterio de salida |
|---|---|---|---|---|
| **T0 — Consolidación pasiva** | Actual (`REL-FIN-006` / `REL-001`) | `00113` instalado en producción | Mantener `FIN-006` deshabilitado; continuar operando en modo `RIB-`. | Versión `v2.6.0` consolidada y validada. |
| **T1 — Decisiones y diagnóstico** | Previo a 2027 | Revisión directiva | Firmar `ACTA_DECISIONES_ADMINISTRATIVAS_2027.md`; autorizar y ejecutar `H-05` sobre respaldo privado aislado. | Decisiones `DA-01`..`DA-10` firmadas. |
| **T2 — Cierre de E2E (`H-06`)** | Previo a activación | Entorno Supabase local + Playwright/CDP | Validar los 5 perfiles autenticados, PDF A4, 80 mm y Excel reales contra backend aislado. | `H-06` aprobado sin bloqueadores P0/P1. |
| **T3 — Preparación de series 2027** | Última semana de dic 2026 | `DA-01`..`DA-04` firmadas | Cargar series 2027 en `/configuracion/numeracion` con `vigencia_desde = 2027-01-01`, `incluir_ejercicio = true`, vista previa validada y estado **preparado** (`FIN-006` aún `false`). | Cobertura validada sin colisiones (`H-01`). |
| **T4 — Ventana de activación** | 01/01/2027 (`America/Lima`) | Caja cerrada, respaldo privado previo verificado | Ejecutar `toggle_control` (`habilitado = true`) con autorización y motivo; validar primer cobro real 2027 con operador. | Primer documento emitido + `RIB-` conservado. |
| **T5 — Monitoreo y contingencia** | Primeros 15 días de ene 2027 | Operación normal | Supervisar correlativos, reimpresiones, anulaciones, arqueos y alertas de cobertura. Mantener `00113_rollback.sql` listo. | Cierre quincenal sin incidencias. |

## 3. Reglas de contingencia ante incidentes

- **Suspensión inmediata sin pérdida de datos:** ejecutar `supabase/rollback/00113_rollback.sql` (`habilitado = false`). Los documentos ya emitidos y los contadores se conservan intactos; Caja vuelve inmediatamente al modo legado `RIB-`.
- **Cobros durante suspensión:** continúan emitiendo `RIB-` sin asignar numeración retroactiva automática salvo procedimiento administrativo posterior.
- **Vencimiento o agotamiento de ancho:** configurar nueva serie/versión compatible antes de alcanzar el límite. Nunca reiniciar correlativos utilizados ni usar `setval()`.
