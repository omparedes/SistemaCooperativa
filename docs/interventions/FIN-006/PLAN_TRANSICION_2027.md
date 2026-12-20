# Plan de Transición 2026–2027 — FIN-006.R5

| Fase | Ventana | Acciones | Criterio / Contingencia |
| :--- | :--- | :--- | :--- |
| **F0. Auditorías** | 19–20 dic 2026 | `AUD-FIN-006`, `AUD-FIN-006.R` y verificación final sobre `FIN-006.R5` | Sin hallazgos P0; `H-01`, `H-03`, `H-04`, `H-08`, `H-09` cerrados |
| **F1. Decisiones administrativas** | Pre-activación | Aprobar las 10 decisiones de `DECISIONES_ADMINISTRATIVAS.md` | Acta firmada por Administración y Contabilidad |
| **F2. Diagnóstico 2026 (`H-05`)** | Pre-corte 2026 | Ejecutar `diagnostico_fechas_rib_read_only.sql` en respaldo privado autorizado o entorno `READ ONLY` | Distribución agregada archivada |
| **F3. Instalación pasiva** | Pre-2027 | Aplicar `00113` con `habilitado = false`; verificar **68/68 huellas** (`41/41` `public` + `27/27` privadas), `pagos_id_seq` y `seq_codigo_transaccion` | `FIN-004.1` `INSTALADO`, `FIN-005` y `FIN-006` deshabilitados |
| **F4. Preparación 2027** | 30–31 dic 2026 | Aprobar series 2027 en `ACTIVA` manteniendo `habilitado = false` (no se permite activar antes de `vigencia_desde`) | Vista previa validada sin consumo |
| **F5. Activación controlada** | Desde `2027-01-01` (Lima) con cobertura vigente | Ejecutar E2E piloto (`H-06`) en staging/preview y activar `control.habilitado = true` con motivo auditado | Rollback inmediato: `00113_rollback.sql` |
| **F6. Seguimiento** | Primera semana 2027 | Monitorear emisiones, anulaciones, rectificaciones, PDF A4/80 mm y conciliación | Cierre sin discrepancias |
