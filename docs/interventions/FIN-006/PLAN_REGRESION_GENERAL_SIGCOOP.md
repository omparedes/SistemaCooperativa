# Plan Documental de Regresión General — SIGCOOP (Sección 14)

> Documento de preparación para el cierre integral de SIGCOOP. **No introduce cambios adicionales al candidato FIN-006.**

## 1. Objetivo

Establecer una matriz de regresión transversal para validar todos los módulos financieros y operativos antes de cualquier activación conjunta (`FIN-004.1`, `FIN-005`, `FIN-006`).

## 2. Dominios a Verificar

1. **Caja y Cobros (`rpc_procesar_pago`, `anular_pago`):** cobro efectivo, transferencia, mixto con saldo a favor, anticipo puro, idempotencia ante doble clic/timeout, bloqueo de saldo en revisión y fórmula física de gaveta.
2. **Cuenta Corriente y Deudas (`fn_deudas_pagador`):** consistencia exacta entre Caja, Cuenta Corriente, Padrón, Asambleas, Estados de Cuenta y Portal Público (`/consultas`).
3. **Gestión de Recibos y Versionado (`00104`/`00106`):** búsqueda por `RIB-` y documento visible, reimpresión sin consumo, corrección de datos, redistribución de conceptos y bloqueos por cierre contable.
4. **Recibos Históricos y Talonarios (`00105`–`00108`):** registro sin consumir `seq_codigo_transaccion`, control de rangos/folios y vínculo 1:1 opcional `pago_erp_vinculado_id`.
5. **Conciliación Histórica (`00109`):** clasificación por prefijo `RIB-` y exclusión de `MIG-`/`SI-`.
6. **Bóveda y Caja Transaccional (`00110`–`00111`):** estado `INSTALADO` con 7 disparadores deshabilitados hasta autorización expresa.
7. **Fondo Santa Rosa (`00112`):** solo consulta administrativa, escrituras suspendidas, saldos PEN/USD pendientes de confirmar.
8. **Numeración Documental (`00113`):** `habilitado = false` por defecto, conservación de 41 huellas financieras y transición controlada 2026–2027.
9. **Reportes y Exportaciones:** Arqueo diario 2 niveles (PDF), Reporte Contable (Excel 9 hojas + muestra anonimizada), Movimientos Bancarios y Auditoría narrativa (`audit_logs`).
10. **Seguridad y Roles (RLS):** matriz `Administrador`, `Caja`, `Asistente`, usuario inactivo y `anon`.

## 3. Meta Operativa

- Cierre técnico objetivo: **Lunes 21 de diciembre de 2026, 08:00 America/Lima** (ventana de contingencia hasta 10:00).
- Criterio prevalente: la **seguridad financiera y continuidad de Caja** prevalecen sobre el plazo.
