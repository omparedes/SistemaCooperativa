# Manual Operativo — SIGCOOP v2.6.0

## 1. Alcance y estado operativo vigente

Este manual describe la operación diaria del ERP **SIGCOOP** de la Cooperativa de Servicios Especiales Mercado Primero de Mayo en su línea consolidada **v2.6.0**.

- **Numeración vigente:** Todos los recibos emitidos continúan utilizando el identificador interno **`RIB-AAAAMMDD-NNNNNN`**.
- **Módulos en modo pasivo:** `FIN-006` (numeración por ejercicio 2027), `FIN-005` (Fondo Santa Rosa, escrituras suspendidas) y `FIN-004.1` (tesorería integrada) no están activos para escritura operativa.

## 2. Operación de Caja y cobros (`/pagos/registrar`)

1. Seleccionar **Socio** o **Inquilino** (o puesto/almacén correspondiente).
2. Seleccionar los conceptos pendientes o monto a abonar. El sistema admite pagos parciales y pagos cubiertos 100% con **Saldo a Favor** (`S/ 0.00` de efectivo).
3. Elegir método de pago (`Efectivo`, `Depósito`, `Transferencia`, `Yape/Plin`, `Saldo a Favor`).
4. Confirmar el cobro. El servidor procesa el pago de forma atómica e idempotente (`rpc_procesar_pago`), devolviendo el código `RIB-` y evitando cobros duplicados ante reintentos de red.
5. Si aparece un error de conexión tras confirmar, **reintentar desde la misma pantalla** no genera un segundo cobro: el sistema devuelve el mismo recibo.

## 3. Impresión y reimpresión de recibos

- **Formato A4 y Ticket Térmico 80 mm:** Calibrados para impresora térmica Epson TM-T20IV-L (escala 100%, márgenes ajustados y logo monocromo).
- **Reimpresión:** No consume un nuevo correlativo ni altera el registro original.

## 4. Anulación, rectificación y redistribución (`/pagos/gestion-recibos`)

- **Anulación:** Requiere motivo obligatorio. No libera ni reutiliza el correlativo del recibo anulado.
- **Rectificación / Redistribución:** Preserva el vínculo con el pago original, el código `RIB-` y el historial de versiones (`CONSERVAR_VINCULO`). La emisión de un documento sustitutivo independiente no forma parte de la política operativa vigente.

## 5. Recaudación diaria, Caja Rápida y Tarjeta

- **Recaudación diaria (`/pagos/recaudacion-diaria`):** Consulta de cobros del día y exportación.
- **Ingresos internos / Caja Rápida (`/pagos/ingresos-internos`, `/cuenta-corriente/gestion-ingresos`):** Servicios menores sin recibo oficial con anulación auditada.
- **Recaudación por tarjeta (`/recaudacion`, `/cuenta-corriente/gestion-tarjeta`):** Registro semanal con edición/anulación auditada y ajuste automático de `saldo_a_favor`.

## 6. Arqueo de Caja Diario (`/reportes/arqueo-diario`)

- Organizado en **3 bloques independientes:** Efectivo, Tarjeta y Depósitos Bancarios.
- Excluye automáticamente comprobantes anulados tanto en pantalla como en el PDF de 2 niveles (resumen gerencial y detalle transaccional).

## 7. Contingencias básicas para operadores

- Ante `ChunkLoadError` tras una actualización del sistema, usar el botón de recarga del banner no destructivo.
- Si una sesión queda inactiva o sin permiso, cerrar sesión y volver a ingresar. No compartir credenciales.
- Ante cualquier discrepancia de importes o duplicado aparente, detener el reingreso manual y reportar el código `RIB-` a Administración.
