# Matriz de Pruebas — `FIN-006.R1–R4`

| Suite / Prueba | Herramienta / Entorno | Estado | Evidencia |
| :--- | :--- | :---: | :--- |
| `R0-HUELLAS` (41/41 `public` + 27 privadas = **68/68** + 2 secuencias) | PostgreSQL 17 aislado (`--network none`) | **PASS** | `pg_aceptacion_r1_r3.log` / `huellas_68_tablas.json` |
| `R0-PROTECCION` (`FIN-004.1`, `FIN-005`, `FIN-006`) | PostgreSQL 17 aislado | **PASS** | `resultados_r1_r3.json` |
| `R1-H01A` (`SOC` vs `SOCDUP` mismo ejercicio) | PostgreSQL 17 aislado | **PASS** | `resultados_r1_r3.json` |
| `R1-H01B` (`incluir_ejercicio=false` entre 2028/2029) | PostgreSQL 17 aislado | **PASS** | `resultados_r1_r3.json` |
| `R1-H01C` (separador `/` y sin separador `SOC2027`) | PostgreSQL 17 aislado | **PASS** | `resultados_r1_r3.json` |
| `R1-HISTORICO` (colisión contra documento emitido) | PostgreSQL 17 aislado | **PASS** | `resultados_r1_r3.json` |
| `R2-H04A` (bloqueo de activación anticipada y `00113_reactivar.sql`) | PostgreSQL 17 aislado | **PASS** | `resultados_r1_r3.json` |
| `R2-H04B` (activación con cobertura vigente y capacidades consistentes) | PostgreSQL 17 aislado | **PASS** | `resultados_r1_r3.json` |
| `R2-SIN-OMISION` (error `22023` sin serie vigente con FIN-006 activo) | PostgreSQL 17 aislado | **PASS** | `resultados_r1_r3.json` |
| `R2-CONTINGENCIA` (`rollback` / `reactivar` con cobertura) | PostgreSQL 17 aislado | **PASS** | `resultados_r1_r3.json` |
| `R3-H03` (rechazo `REQUIERE_REEMPLAZO_EXPRESO`) | PostgreSQL 17 aislado | **PASS** | `resultados_r1_r3.json` |
| `R3-CICLO` (`rpc_corregir_recibo_emitido` v1→v2 + `rpc_redistribuir_pago_conceptos` v2→v3) | PostgreSQL 17 aislado | **PASS** | `resultados_r1_r3.json` |
| `npm run build` | Angular CLI 22 | **PASS** | `ng_build.log` (0 errores) |
| `ng test --watch=false --browsers=ChromeHeadless` (incluye 6 PDF reales en `PdfGeneratorService` + UI R2/R3) | Chrome Headless 159 / Karma / Jasmine | **PASS (77/77)** | `ng_test.log` |
| E2E en vivo autenticado (Playwright + Supabase local) | No disponible en el host (`supabase` y `playwright` no instalados) | **PENDIENTE** | Limitación explícita (`H-06`) |
| Diagnóstico `READ ONLY` sobre los 4 540 registros RIB 2026 | Sin respaldo privado autorizado en el host | **PENDIENTE** | Limitación explícita (`H-05`) |
