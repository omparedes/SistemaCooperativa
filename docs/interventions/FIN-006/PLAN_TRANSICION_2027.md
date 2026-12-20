# Plan de Transición 2026–2027 — FIN-006

## 1. Principios de Seguridad

- **Cero interrupción en Caja:** la migración `00113` se instala en estado deshabilitado (`habilitado = false`).
- **Cero renumeración histórica:** todos los recibos 2026 conservan su `pagos.id` y su `RIB-`.
- **Cero reinicio de secuencias:** `pagos_id_seq` y `seq_codigo_transaccion` continúan su numeración monótona.

## 2. Fases de Transición

| Fase | Ventana sugerida | Acciones | Criterio de paso / rollback |
| :--- | :--- | :--- | :--- |
| **F0. Auditoría independiente** | 19–20 dic 2026 | Revisión `AUD-FIN-006` del candidato, `FIN-006_Candidato_Privado.zip` y SHA-256 | Dictamen Conforme o Conforme condicionado resuelto |
| **F1. Decisiones administrativas** | Pre-instalación | Aprobar las 10 decisiones de `DECISIONES_ADMINISTRATIVAS.md` (formato, series, pagos mixtos, fecha determinante, correlativo inicial, anulaciones, rectificaciones, talonarios, fecha activación, responsables) | Acta firmada por Administración y Contabilidad |
| **F2. Diagnóstico 2026 (`READ ONLY`)** | Pre-corte 2026 | Ejecutar `scripts/fin-006/diagnostico_fechas_rib_read_only.sql` en entorno autorizado y archivar distribución agregada | Sin anomalías P0 abiertas |
| **F3. Instalación pasiva** | Pre-2027 | Aplicar `00113` con `habilitado = false`; verificar 41/41 huellas financieras y `rpc_capacidades_sistema()` | Si falla: no habilitar; Caja sigue intacta |
| **F4. Configuración 2027** | 30–31 dic 2026 | Crear/aprobar series 2027 según acta y dejar en `ACTIVA` manteniendo `control.habilitado = false` hasta la fecha efectiva | Vista previa validada sin consumir correlativos |
| **F5. Activación controlada** | Fecha autorizada (ej. `2027-01-01 00:00` Lima) | Activar `control.habilitado = true` con `regla_ejercicio` aprobada; ejecutar prueba piloto supervisada | Contingencia inmediata: `00113_rollback.sql` |
| **F6. Seguimiento** | Primera semana operativa 2027 | Monitorear emisiones, anulaciones, PDF A4/80 mm, búsqueda en Gestión de Recibos y conciliación diaria | Cierre de transición sin discrepancias |

## 3. Criterios de Contingencia (Rollback Inmediato)

Ejecutar `supabase/rollback/00113_rollback.sql` ante cualquiera de los siguientes eventos:
- Duplicidad o error inesperado en asignación documental.
- Desacuerdo entre serie asignada y regla aprobada por Administración.
- Degradación de latencia o bloqueos en `rpc_procesar_pago`.
- Error en impresión PDF A4/80 mm que impida entregar comprobante al socio/inquilino.
