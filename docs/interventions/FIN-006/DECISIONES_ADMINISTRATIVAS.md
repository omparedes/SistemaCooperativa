# Matriz de Decisiones Administrativas Pendientes — FIN-006.R5

> **Estado general:** Las 10 decisiones permanecen **PENDIENTES DE APROBACIÓN ADMINISTRATIVA**.

| # | Decisión | Propuesta / Estado técnico actual | Estado |
| :---: | :--- | :--- | :---: |
| 1 | Formato documental definitivo | Borradores inactivos `SOC-2027-000001` e `INQ-2027-000001` (ancho 6) | **PENDIENTE** |
| 2 | Serie común o series independientes | Arquitectura soporta `COMUN` o `SOCIO`+`INQUILINO`+`MIXTO` con validación `H-01` | **PENDIENTE** |
| 3 | Tratamiento de pagos mixtos | Clasificación operativa `MIXTO` con fallback a `COMUN` | **PENDIENTE** |
| 4 | Fecha determinante del ejercicio | `FECHA_EMISION_SERVIDOR` (`clock_timestamp()` Lima) vs `FECHA_PAGO` | **PENDIENTE** |
| 5 | Inicio del correlativo 2027 | Configurable por serie (`1` en borradores) | **PENDIENTE** |
| 6 | Procedimiento ante anulaciones | Conservar correlativo con estado `ANULADO` sin reutilizar | **PENDIENTE** |
| 7 | Procedimiento ante rectificaciones | **Única política operativa hoy: `CONSERVAR_VINCULO`**; sustitución documental bloqueada en servidor como capacidad futura | **PENDIENTE** |
| 8 | Tratamiento de talonarios físicos | Separado en `recibos_historicos` (vínculo 1:1 opcional) | **PENDIENTE** |
| 9 | Fecha efectiva de activación | `toggle_control` bloquea activación antes de `vigencia_desde` en Lima | **PENDIENTE** |
| 10 | Responsables y autorización | Solo `Administrador` activo vía RPC con motivo auditado | **PENDIENTE** |
