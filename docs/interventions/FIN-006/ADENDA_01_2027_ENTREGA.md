# FIN-006-ACT-2027-R2 — Adenda Vinculante 01 · Entrega Final Consolidada

**Fecha:** 31/12/2026 (America/Lima)  
**Rama:** `fin006_adenda_socios_inquilinos`  
**SHA base (main / origin/main):** `94117a36bd7b5a31cccd6bf7de79070d3db22eb9`  
**SHA R1 auditado:** `e61de228a87e1c30317821e41b73f1ae11c38ca2`  
**Versión declarada:** SIGCOOP `2.6.3` (`package.json`), Angular `^22.3.0`, Node `v24.19.0`, Supabase CLI `3.8.0`, Docker `29.9.3`, Python `3.13.5`  

## Dictamen Técnico: **A — Listo para revisión independiente diferencial H1–H4 e instalación pasiva autorizada**

Todas las remediaciones de **DT-FIN-006-ACT-2027-R2 (H1–H4)** fueron consolidadas en la migración inédita `supabase/migrations/00114_fin006_adenda01_socios_inquilinos.sql` (nunca aplicada en entornos compartidos), preservando `00113_fin006_numeracion_documental.sql` **100% intacta**. `FIN-004.1` (`INSTALADO`), `FIN-005` (`false`) y `FIN-006` (`false`) permanecen protegidos. **Ninguna escritura ni activación productiva fue ejecutada.**

---

## 1. Matriz de Cierre H1–H5

| Hallazgo | Estado | Implementación | Evidencia |
| :--- | :--- | :--- | :--- |
| **H1** — Proteger reserva de correlativos | **CERRADO** | `REVOKE ALL ON ALL FUNCTIONS IN SCHEMA fin006_privado FROM PUBLIC, anon, authenticated;`, `REVOKE USAGE ON SCHEMA fin006_privado ...` y `ALTER DEFAULT PRIVILEGES` al final de `00114`. Mantiene ejecución legítima desde `rpc_procesar_pago` (`SECURITY DEFINER`). | `R2-01` (Asistente/Caja/Admin denegados, 0 consumo, `S27-0001`/`I27-0001` OK) + `R2-08` (`reservar_auth_exec=f`). |
| **H2** — Continuidad documental (3 estados) | **CERRADO** | Columna `fin006_privado.control.primera_activacion_at`. Nunca activado (`NULL`): sigue `RIB-`. Activo: emite obligatorio. Suspendido post-activación (`habilitado=false` y `primera_activacion_at IS NOT NULL`): rechaza nuevos cobros con mensaje operativo comprensible sin alterar saldos, cargos ni contadores; preserva consultas, búsquedas, reimpresiones e idempotencia previa. UI muestra alerta `SUSPENDIDA — NUEVOS COBROS BLOQUEADOS`. | `R2-02`, `R2-03`, `R2-04`, Angular Karma `8/8`. |
| **H3** — Regla única `FECHA_EMISION_SERVIDOR` | **CERRADO** | Check constraint `control_regla_ejercicio_check` admite solo `FECHA_EMISION_SERVIDOR`. `resolver_ejercicio_lima`, `reservar_correlativo_pago`, `toggle_control` y `00113_reactivar.sql` rechazan `FECHA_PAGO` y cualquier fecha `< 2027-01-01` (America/Lima). Eliminado `FECHA_PAGO` de la UI Angular. Sin mecanismos de manipulación de reloj en producción. | `R2-05`, `R2-06`, `A03`, `A08`, `A10`, Angular Karma `8/8`. |
| **H4** — Validación operativa de series | **CERRADO** | `preparar_series_2027_adenda01.sql` revisa borradores no referenciales incompatibles **incluso con serie `ACTIVA` correcta**, valida `FECHA_EMISION_SERVIDOR` y detecta cobros `2027+` sin documento. `toggle_control` y `00113_reactivar.sql` detienen activación si hay cobros `2027+` sin documento (sin renumerar). `guardar_serie` toma lock global `fin006_series_global`. | `R2-07`, `R1-02`, `R1-04`. |
| **H5** — Evidencia documental | **ACEPTADO / CONDICIONAL C7** | Revisión visual de muestras sintéticas A4/80 mm/Excel aceptada por DT; flujo Angular real autenticado (A4/80 mm/Excel/impresión física) se completa en staging autorizado / C7. | Muestras `%PDF-` y `PK` ya validadas. |

---

## 2. Resultados Reales Ejecutados

- **`python -B scripts/fin-006/pg_aceptacion_r2.py`:** **8/8 PASS** (`R2-01`–`R2-08`)
- **`python -B scripts/fin-006/pg_aceptacion_r1.py`:** **5/5 PASS** (`R1-01`–`R1-05`)
- **`python -B scripts/fin-006/pg_aceptacion_adenda01.py`:** **12/12 PASS** (`A01`–`A12`)
- **`npx ng test --watch=false --browsers=ChromeHeadless --include=src/app/pages/config/numeracion-documental/*.spec.ts`:** **`TOTAL: 8 SUCCESS`**
- **`npm run build`:** exitoso en `14.752s`, **0 errores** (solo warnings CommonJS preexistentes de `pdfmake`/`vfs_fonts`).

---

## 3. Procedimiento de Instalación Pasiva, Activación 2027 y Contingencia

1. **Instalación pasiva (requiere autorización expresa):**
   - Ejecutar `scripts/fin-006/preflight_adenda01_readonly.sql` (línea base `READ ONLY`, sin PII).
   - Aplicar `supabase/migrations/00114_fin006_adenda01_socios_inquilinos.sql` (`habilitado = false`, `primera_activacion_at = NULL`, `FIN-004.1 = INSTALADO`, `FIN-005 = false`).
   - Ejecutar `scripts/fin-006/preparar_series_2027_adenda01.sql` con JWT de `Administrador` activo (idempotente; deja `S27-0001` e `I27-0001` en `ACTIVA` con `habilitado = false`).
   - Re-ejecutar `preflight_adenda01_readonly.sql` y confirmar huellas financieras idénticas, `reservar_auth_exec=f` y `PAGOS_2027_SIN_DOC=0`.
2. **Activación desde `2027-01-01 00:00:00 America/Lima`:**
   - Con autorización expresa y antes del primer cobro de 2027, ejecutar `public.rpc_numeracion_documental('toggle_control', '{"habilitado":true,"regla_ejercicio":"FECHA_EMISION_SERVIDOR","motivo":"..."}'::jsonb)`.
   - **Prohibido emitir pagos ficticios en producción.**
   - Verificar que el primer cobro real de socio emita `S27-0001` y el primero de inquilino `I27-0001` conservando `RIB-`.
3. **Contingencia no destructiva (H2):**
   - Ejecutar `supabase/rollback/00113_rollback.sql` (`habilitado = false`, conserva `primera_activacion_at`, documentos y contadores).
   - Tras la primera activación, **ningún nuevo cobro puede registrarse sin número documental** hasta ejecutar `supabase/rollback/00113_reactivar.sql` (que exige fecha `>= 2027-01-01`, regla `FECHA_EMISION_SERVIDOR`, cobertura vigente y `0` cobros `2027+` sin documento).

---

## 4. Deuda Técnica No Bloqueante y Pendientes

- **Deuda técnica registrada:**
  - Automatización preventiva de alerta al llegar al correlativo `9000` (la ampliación natural `9999 -> 10000` ya está garantizada hasta `999999999`).
  - Inventario/estandarización futura de otras series no recaudatorias (`INT`, `REC`, egresos) fuera de FIN-006.
  - Automatización anual de preparación de series `2028+` (plantilla manual `S28`/`I28` incluida).
- **Pendientes fuera de este entorno (NO ejecutados):**
  - Revisión independiente diferencial focalizada en **H1–H4**.
  - Ejecución de `preflight_adenda01_readonly.sql` y `H-05` sobre entorno/respaldo autorizado.
  - Verificación `H-06` / `H5` con sesiones reales e impresión física en `C7`.
  - Push, merge a `main`, tag, migración productiva y activación `FIN-006` (requieren autorización expresa).
