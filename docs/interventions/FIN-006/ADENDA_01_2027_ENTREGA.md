# FIN-006-ACT-2027-R1 — Adenda Vinculante 01 · Entrega Final Consolidada

**Fecha:** 31/12/2026 (America/Lima)  
**Rama:** `fin006_adenda_socios_inquilinos`  
**SHA base verificado:** `94117a36bd7b5a31cccd6bf7de79070d3db22eb9` (`main` / `origin/main`)  
**Versión declarada:** SIGCOOP `2.6.3` (`package.json`), Angular `^22.3.0`, Node `v24.19.0`, Supabase CLI `3.8.0`, Docker `29.9.3`, Python `3.13.5`  

## Dictamen Técnico: **A — Candidato listo para auditoría independiente y autorización de instalación pasiva**

Todas las remediaciones exigidas por **DT-FIN-006-ACT-2027-R1** quedaron implementadas y verificadas en PostgreSQL 17 aislado, Karma ChromeHeadless y build productivo definitivo. **Ninguna migración ni escritura productiva fue ejecutada.** `00113_fin006_numeracion_documental.sql` permanece intacta. `FIN-004.1` (`INSTALADO`), `FIN-005` (`false`) y `FIN-006` (`false`) permanecen protegidos.

---

## 1. Remediaciones DT-FIN-006-ACT-2027-R1 Implementadas

### A. [preparar_series_2027_adenda01.sql](file:///C:/Users/PCMYM/.gemini/antigravity/worktrees/SistemaCooperativa/fin006_adenda_socios_inquilinos/scripts/fin-006/preparar_series_2027_adenda01.sql)
- Transacción atómica con `pg_advisory_xact_lock(hashtext('fin006_series_global'))`.
- **Preflight bloqueante** antes de cualquier escritura: exige `fin006_privado.control.habilitado = false`, `fin0041_privado.control.fase = 'INSTALADO'`, `fin005_privado.control.habilitado = false`, `0` documentos emitidos en `2027`, contadores `(2027, 'SOC')` y `(2027, 'INQ')` en `0`, y ausencia de series `ACTIVA` `COMUN`/`MIXTO` en `2027`.
- **Cero sobrescritura automática:** valida los 10 atributos exactos (`serie`, `alcance`, `prefijo`, `separador`, `incluir_ejercicio`, `ancho_correlativo`, `correlativo_inicial`, `vigencia_desde`, `vigencia_hasta`, `politica_rectificacion`). Si existe una serie `ACTIVA` o un `BORRADOR` no referencial incompatible, aborta toda la transacción (`ERRCODE 22023`).
- **Idempotencia estricta:** si la serie objetivo ya está `ACTIVA` y coincide en todos sus atributos, aplica `NO-OP` sin invocar `guardar_serie` ni `cambiar_estado_serie` (cero versiones nuevas, cero eventos de auditoría extra, `revision` intacta).
- **Postflight bloqueante antes del `COMMIT`:** valida exactamente 2 series `ACTIVA` en `2027`, `cobertura_vigente('2027-01-01') = true`, `cobertura_vigente('2027-12-31') = true`, vistas previas `S27-0001`/`I27-0001` sin consumo, `0` documentos 2027, contadores en `0` y módulos protegidos intactos.

### B. [preflight_adenda01_readonly.sql](file:///C:/Users/PCMYM/.gemini/antigravity/worktrees/SistemaCooperativa/fin006_adenda_socios_inquilinos/scripts/fin-006/preflight_adenda01_readonly.sql)
- Transacción `REPEATABLE READ READ ONLY` (sin PII, cero escrituras, cero consumo de secuencias).
- Incorpora: reloj `America/Lima`, migraciones aplicadas, estado `FIN-004.1`/`FIN-005`/`FIN-006`, **huellas SHA-256 de definiciones de RPC** (FIN-006 + `SEC-FIN-001A-R1`), **permisos efectivos y protecciones `SEC-FIN-001A-R1`** (`has_column_privilege` sobre `saldo_a_favor`, `has_function_privilege` y RLS en `fin006_privado.*`), **huellas financieras reproducibles SHA-256** de 17 tablas para comparación postflight, **último RIB real**, secuencias técnicas (`pagos_id_seq`, `seq_codigo_transaccion`), series/contadores documentales y conteos agregados de `public.pagos` por año/titular.

---

## 2. Evidencias de Verificación Reales

### A. Suite de remediación R1 (`python -B scripts/fin-006/pg_aceptacion_r1.py`) — **5/5 PASS**
- **R1-01:** `preflight_adenda01_readonly.sql` ejecutado en modo `READ ONLY`; huellas RPC SHA-256, `SEC-FIN-001A-R1`, huellas financieras y último RIB=`RIB-20261220-008240`; delta de secuencias = `0`.
- **R1-02:** `preparar_series_2027_adenda01.sql` ejecutado 2 veces consecutivas; 2.ª ejecución `NO-OP` estricto (`series=4`, `eventos=4`, `revision=0`, `habilitado=false`).
- **R1-03:** con `FIN-006=true`, el script aborta con `ERRCODE 22023` y cero escrituras.
- **R1-04:** 4/4 rechazos bloqueantes sin sobrescritura (serie `ACTIVA` incompatible, `BORRADOR` no referencial incompatible, contador 2027 > 0, `FIN-005=true`).
- **R1-05:** `H-05` (`diagnostico_fechas_rib_read_only.sql`) clasificó correctamente 3 categorías sintéticas 2026 en modo `READ ONLY`; `H-06` multi-rol autenticado emitió `S27-0001` e `I27-0001` con 3/3 accesos RBAC no autorizados denegados.

### B. Trazabilidad Aceptación Adenda 01 (`A01`–`A12`) — **12/12 PASS**
- `A01`: 68/68 tablas y secuencias con huella MD5 idéntica tras aplicar `00114`; `FIN-004.1=INSTALADO`, `FIN-005=false`, `FIN-006=false`.
- `A02`: rechazo `COMUN`/`MIXTO` en `guardar_serie` y `cambiar_estado_serie`.
- `A03`: vista previa `S27-0001`/`I27-0001` sin consumo; cobertura parcial y activación anticipada rechazadas.
- `A04`: ambos titulares presentes o ausentes rechazados.
- `A05`: `S27-0001`/`S27-0002` e `I27-0001`/`I27-0002` independientes.
- `A06`: puesto+almacén (`S27-0003`), parciales, anticipos, saldo a favor, multiconcepto, multiperiodo y métodos conservan la serie del titular.
- `A07`: concurrencia 10 `SOCIO` + 10 `INQUILINO` sin duplicados.
- `A08`: idempotencia exacta y rechazo pre-escritura con delta `0`.
- `A09`: anulación, rectificación, redistribución, reimpresión y búsqueda (`S27`/`I27`/`RIB`) conservan vínculo sin consumir ni liberar correlativos.
- `A10`: transición anual `2027 -> 2028` borde `America/Lima` (`S27-0015 -> S28-0001`, `I28-0001`).
- `A11`: ampliación natural sin truncamiento (`S27-9999 -> S27-10000 -> S27-10001`) y rechazo sobre `999999999`.
- `A12`: RBAC/RLS, rollback/reactivación no destructiva, `RIB-` histórico inmutable y talonarios físicos.

### C. Muestras PDF A4 / Ticket 80 mm / Excel, Pruebas Angular y Build Productivo
- **PDFs verificados (`%PDF-`):** `recibo_2027_S27-0001_A4.pdf` (27,328 bytes), `recibo_2027_S27-0001_80mm.pdf` (17,795 bytes), `recibo_2027_I27-0001_A4.pdf` (27,257 bytes), `recibo_2027_I27-0001_80mm.pdf` (17,717 bytes).
- **Excel verificado (`PK`):** `reporte_adenda01_muestra_sintetica.xlsx` (17,872 bytes).
- **Angular Karma (`ChromeHeadless`):** `TOTAL: 7 SUCCESS` en `src/app/pages/config/numeracion-documental/*.spec.ts`.
- **Build productivo (`npm run build`):** exitoso sin errores (solo warnings CommonJS preexistentes de `pdfmake`/`vfs_fonts`).

### D. Separación transparente: Laboratorio vs. Producción
- **Validados en laboratorio PG17 aislado:** `A01`–`A12`, `R1-01`–`R1-05`, `H-05` (datos sintéticos), `H-06` (roles autenticados simulados con JWT local).
- **Pendientes en entorno autorizado (NO ejecutados):** ejecución de `preflight_adenda01_readonly.sql` y `diagnostico_fechas_rib_read_only.sql` sobre producción / respaldo privado real, `H-06` sobre preview/staging con sesiones reales de `Administrador` y `Caja`, instalación pasiva de `00114`, preparación de series `S27`/`I27` (`habilitado = false`) y activación controlada desde `2027-01-01` Lima.

---

## 3. Procedimiento de Instalación Pasiva, Activación 2027 y Contingencia

1. **Instalación pasiva (requiere autorización expresa):**
   - Ejecutar `scripts/fin-006/preflight_adenda01_readonly.sql` y archivar JSON/salida como línea base.
   - Aplicar `supabase/migrations/00114_fin006_adenda01_socios_inquilinos.sql` (no activa emisión ni modifica filas históricas).
   - Ejecutar `scripts/fin-006/preparar_series_2027_adenda01.sql` con JWT de `Administrador` activo (crea/activa `S27-0001` e `I27-0001`, verifica postflight y deja `control.habilitado = false`).
   - Repetir `preflight_adenda01_readonly.sql` (postflight) y confirmar huellas financieras idénticas, `FIN-004.1 = INSTALADO`, `FIN-005 = false`, `FIN-006 = false`.
2. **Activación desde 2027 (`>= 2027-01-01 00:00:00 America/Lima`):**
   - Con autorización expresa del propietario y antes del primer cobro de 2027, invocar `public.rpc_numeracion_documental('toggle_control', '{"habilitado":true,"regla_ejercicio":"FECHA_EMISION_SERVIDOR","motivo":"..."}'::jsonb)`.
   - **Prohibido emitir pagos ficticios en producción.**
   - Verificar en los primeros cobros reales que socio emita `S27-0001` e inquilino `I27-0001` conservando `RIB-`.
3. **Contingencia no destructiva:**
   - Ejecutar `supabase/rollback/00113_rollback.sql` (`habilitado = false` bajo lock global exclusivo).
   - Conserva íntegros todos los documentos emitidos, contadores y configuraciones. Nunca borra ni renumera recibos existentes.

---

## 4. Checklist para Auditoría Independiente (9 Ejes)

- [ ] **Integridad financiera:** huellas MD5 68/68 tablas y secuencias pre/post `00114` (`A01`) y script `preflight_adenda01_readonly.sql` (`R1-01`).
- [ ] **Resolución exclusiva por titular:** `determinar_alcance_contexto` y `determinar_alcance_pago` ignoran `p_ids_montos` y rechazan ambos presentes/ausentes (`A04`, `A06`).
- [ ] **Concurrencia e idempotencia:** lock global R5B + `FOR UPDATE` en `contadores`; 10+10 hilos sin duplicados (`A07`), reintento idempotente y delta 0 en rechazo (`A08`).
- [ ] **Seguridad RBAC/RLS:** `REVOKE ALL` en `fin006_privado` y en `rpc_numeracion_documental` para `PUBLIC`/`anon`; validación de `Administrador` activo en escritura (`A12`, `R1-05`).
- [ ] **Convivencia con `SEC-FIN-001A-R1`:** sin solapamiento de funciones ni relajación de privilegios en `saldo_a_favor` (`preflight_adenda01_readonly.sql` bloque 5).
- [ ] **Transición anual y capacidad:** `2027 -> 2028` borde Lima (`A10`), plantilla `S28`/`I28` y ampliación natural `9999 -> 10000` hasta `999999999` (`A11`).
- [ ] **Conservación de recibos y RIB históricos:** `00113` intacta, `codigo_transaccion` inmutable, talonarios físicos compatibles (`A09`, `A12`).
- [ ] **Compatibilidad frontend/backend:** `numeracion-documental` restringe a `SOCIO`/`INQUILINO`, valores por defecto `S27-0001`, Karma `7/7` y build productivo limpio.
- [ ] **Activación y contingencia:** `preparar_series_2027_adenda01.sql` idempotente y bloqueante (`R1-02`–`R1-04`), activación solo `>= 2027-01-01` Lima y rollback no destructivo (`00113_rollback.sql`).

**Estado final:** a la espera de auditoría independiente y autorización expresa del propietario para la instalación pasiva.
