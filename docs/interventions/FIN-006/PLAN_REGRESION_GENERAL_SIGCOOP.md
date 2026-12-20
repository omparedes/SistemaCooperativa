# Plan Documental de Regresión General — SIGCOOP (FIN-006.R5)

> Documento de preparación para el cierre integral de SIGCOOP.

1. **Caja y Cobros (`rpc_procesar_pago`, `anular_pago`):** efectivo, transferencia, mixto con saldo a favor, anticipo puro, idempotencia, saldo en revisión y fórmula de gaveta.
2. **Cuenta Corriente y Deudas (`fn_deudas_pagador`):** consistencia exacta en todos los módulos.
3. **Gestión de Recibos (`00104`/`00106`):** búsqueda por `RIB-` y documento visible, reimpresión, corrección y redistribución (`CONSERVAR_VINCULO`).
4. **Recibos Históricos y Talonarios (`00105`–`00108`):** aislamiento de `seq_codigo_transaccion`.
5. **Conciliación Histórica (`00109`):** prefijo `RIB-` y exclusión de `MIG-`/`SI-`.
6. **Bóveda y Caja Transaccional (`00110`–`00111`):** `INSTALADO` con 7 disparadores deshabilitados.
7. **Fondo Santa Rosa (`00112`):** solo consulta administrativa, escrituras suspendidas.
8. **Numeración Documental (`00113`):** `habilitado = false` por defecto, **68/68 huellas** (`41/41` `public` + `27/27` privadas), reserva preventiva `R5A`, orden canónico de bloqueos `R5B` (`H-08` cerrado), `DEBT-RIB-001` diferida (`H-02`).
9. **Reportes y Exportaciones:** Arqueo 2 niveles, Reporte Contable Excel 9 hojas y auditoría narrativa.
10. **Seguridad y Roles (RLS):** matriz `Administrador`, `Caja`, `Asistente`, inactivo y `anon`.
