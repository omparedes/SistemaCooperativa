# Matriz de Decisiones Administrativas Pendientes — FIN-006

> **Estado general:** Todas las decisiones listadas a continuación permanecen **PENDIENTES DE APROBACIÓN ADMINISTRATIVA**. Ninguna propuesta técnica implementada como borrador o valor por defecto constituye una decisión aprobada.

| # | Decisión | Opciones evaluadas | Propuesta técnica inicial (no definitiva) | Estado |
| :---: | :--- | :--- | :--- | :--- |
| 1 | **Formato documental definitivo** | `SOC-2027-000001`, `INQ-2027-000001`, `COM-2027-000001`, separador `-`/`/`, ancho 6–7 dígitos | Borradores inactivos `SOC-2027-000001` e `INQ-2027-000001` (ancho 6) | **PENDIENTE** |
| 2 | **Serie común o series independientes** | Una serie `COMUN` vs. series separadas por alcance (`SOCIO`, `INQUILINO`, `MIXTO`) | Arquitectura soporta ambos modelos sin cambio de código | **PENDIENTE** |
| 3 | **Tratamiento de pagos mixtos** | Serie dedicada `MIXTO`, fallback a `COMUN`, o prohibir mezclar obligaciones | Clasificación operativa `MIXTO` con fallback a `COMUN` | **PENDIENTE** |
| 4 | **Fecha determinante del ejercicio documental** | `FECHA_EMISION_SERVIDOR` (hora Lima al confirmar) vs. `FECHA_PAGO` (fecha efectiva) | `FECHA_EMISION_SERVIDOR` | **PENDIENTE** |
| 5 | **Inicio del correlativo 2027** | Iniciar en `1` por serie vs. continuar correlativo global histórico | Configurable por serie (`correlativo_inicial = 1` en borradores) | **PENDIENTE** |
| 6 | **Procedimiento ante anulaciones** | Conservar correlativo con estado `ANULADO` (sin reutilizar) + política de huecos | No liberar ni reutilizar correlativos anulados | **PENDIENTE** |
| 7 | **Procedimiento ante rectificaciones** | Conservar mismo documento (`RECTIFICADO` v2) vs. emitir documento sustitutivo | Conservar vínculo y versión (`CONSERVAR_VINCULO`) | **PENDIENTE** |
| 8 | **Tratamiento de talonarios físicos** | Mantener `recibos_historicos` separado vs. mapear series físicas 2027 | Mantener separado y vinculado solo por `pago_erp_vinculado_id` | **PENDIENTE** |
| 9 | **Fecha efectiva de activación** | `2027-01-01 00:00 America/Lima` u otra fecha autorizada | Permanece `habilitado = false` tras instalar `00113` | **PENDIENTE** |
| 10 | **Responsables y procedimiento de autorización** | Roles, doble firma Administración/Contabilidad, acta de apertura 2027 | Solo `Administrador` activo puede configurar y activar vía RPC | **PENDIENTE** |
