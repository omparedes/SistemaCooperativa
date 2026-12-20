# Arquitectura Documental — FIN-006.R5 · Tres Niveles, Reserva Preventiva y Bloqueos

## 1. Principio de Separación en Tres Niveles

| Nivel | Campo / Estructura | Responsabilidad | Mutabilidad |
| :--- | :--- | :--- | :--- |
| **1. Identidad técnica** | `public.pagos.id` (`pagos_id_seq`) | Llave primaria interna e integridad referencial | Inmutable |
| **2. Identificador financiero interno** | `public.pagos.codigo_transaccion` (`RIB-YYYYMMDD-NNNNNN`, `seq_codigo_transaccion`) | Trazabilidad histórica y conciliación `00108`/`00109` | Inmutable (`trg_pagos_codigo_inmutable`) |
| **3. Identificador documental visible** | `fin006_privado.documentos_emitidos.identificador_visible` | Numeración configurable por ejercicio y serie | Inmutable una vez emitido |

`public.pagos` **no recibe nuevas columnas**, preservando las **68/68 huellas** (`41/41` `public` + `27/27` privadas).

## 2. Reserva Preventiva (`FIN-006.R5A` / `H-08`)

Para evitar consumir valores evitables de `pagos_id_seq` y `seq_codigo_transaccion` ante rechazos documentales previsibles:

1. `fin006_privado.determinar_alcance_contexto(socio_id, inquilino_id, ids_montos)` es la **única fuente de verdad** para clasificar `SOCIO`, `INQUILINO`, `MIXTO` o `COMUN` (delegada también por `determinar_alcance_pago`).
2. `rpc_procesar_pago` invoca `fin006_privado.reservar_correlativo_pago(...)` **antes** de `INSERT INTO public.pagos` (tras validar idempotencia y bloquear/validar pagador y obligaciones).
3. Si falta serie vigente o se agota el ancho documental, lanza `ERRCODE='22023'` **con delta `0`** en `pagos_id_seq` y `seq_codigo_transaccion`.
4. Tras el `INSERT INTO public.pagos`, `registrar_documento_reservado(...)` inserta `documentos_emitidos` y `eventos` en la misma transacción.
5. `asignar_documento_pago(...)` reutiliza exactamente las mismas funciones para invocaciones directas.

*Nota:* No se prometen secuencias técnicas sin saltos absolutos; PostgreSQL puede seguir consumiendo valores ante errores legítimos posteriores al `INSERT`.

## 3. Protocolo Uniforme de Bloqueos (`FIN-006.R5B` / `H-08`)

Orden canónico estricto para prevenir interbloqueos:

1. **Bloqueos financieros:** `pago_idemp` → `socios/inquilinos FOR UPDATE` → `montos_por_cobrar ORDER BY id ASC FOR UPDATE`.
2. **Lock consultivo global (`hashtext('fin006_series_global')`):**
   - **EXCLUSIVO (`pg_advisory_xact_lock`)** al inicio de `guardar_serie`, `cambiar_estado_serie`, `toggle_control`, `00113_rollback.sql` y `00113_reactivar.sql`.
   - **COMPARTIDO (`pg_advisory_xact_lock_shared`)** en `reservar_correlativo_pago` / `asignar_documento_pago`.
3. **Bloqueos de fila:** `series_config FOR UPDATE` bajo lock global exclusivo; `contadores FOR UPDATE` bajo lock global compartido.

Además, `cambiar_estado_serie` **impide desactivar o archivar** la última serie vigente si `FIN-006` permanece habilitado (exige suspender `FIN-006` primero).

## 4. Vigencia, Cambio de Ejercicio y Rectificaciones

- **Activación efectiva (`H-04`):** `toggle_control` y `00113_reactivar.sql` exigen `cobertura_vigente(fecha_actual_lima())` (`COMUN` o `SOCIO`+`INQUILINO`+`MIXTO` vigentes hoy en `America/Lima`). No existe activación automática al llegar una fecha.
- **Instante de determinación del ejercicio:** la regla propuesta `FECHA_EMISION_SERVIDOR` evalúa `p_emision_at` obtenido con `clock_timestamp()` del servidor antes del `COMMIT` final (no se equipara al instante real de `COMMIT`).
- **Política de rectificación (`H-03`):** únicamente `CONSERVAR_VINCULO` está soportada y permitida por `CHECK` SQL, RPC y UI. La sustitución documental es capacidad futura pendiente de decisión administrativa.
- **Compatibilidad (`H-01`):** `validar_compatibilidad_serie()` rechaza prefijos duplicados en el mismo ejercicio, series sin año con prefijo repetido entre ejercicios, colisiones por separador/sin separador y colisiones con documentos emitidos.
