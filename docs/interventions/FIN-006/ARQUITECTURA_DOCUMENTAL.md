# Arquitectura Documental — FIN-006 · Tres Niveles de Identificación

## 1. Principio de Separación en Tres Niveles

| Nivel | Campo / Estructura | Responsabilidad | Mutabilidad |
| :--- | :--- | :--- | :--- |
| **1. Identidad técnica** | `public.pagos.id` (`pagos_id_seq`) | Llave primaria interna, integridad referencial (`detalle_pagos`, `recibos_historicos.pago_erp_vinculado_id`) | Inmutable |
| **2. Identificador financiero interno** | `public.pagos.codigo_transaccion` (`RIB-YYYYMMDD-NNNNNN`, `seq_codigo_transaccion`) | Trazabilidad histórica, conciliación `00108`/`00109`, compatibilidad con todas las RPCs existentes | Inmutable (`trg_pagos_codigo_inmutable`) |
| **3. Identificador documental visible** | `fin006_privado.documentos_emitidos.identificador_visible` | Numeración configurable por ejercicio y serie (`SOC-2027-000001`, `INQ-2027-000001`, `COM-2027-000001`, etc.) | Inmutable una vez emitido |

**Ventaja clave:** `public.pagos` **no recibe nuevas columnas**, preservando intactas las 41 huellas de tablas financieras legadas y evitando cualquier impacto mientras `fin006_privado.control.habilitado = false`.

## 2. Esquema Privado `fin006_privado`

Acceso directo revocado a `PUBLIC`, `anon` y `authenticated`; RLS habilitado en todas las tablas. Toda lectura o escritura pasa por RPCs `SECURITY DEFINER` con `SET search_path = ''`.

- `control`: singleton con `habilitado` (`false` por defecto), `regla_ejercicio` (`FECHA_EMISION_SERVIDOR` por defecto; alternativa `FECHA_PAGO`), `revision`, `updated_at`, `updated_by`.
- `series_config`: configuración versionada por `(ejercicio, serie, version)`, `alcance` (`COMUN | SOCIO | INQUILINO | MIXTO`), `prefijo`, `separador`, `incluir_ejercicio`, `ancho_correlativo` (`4..9`), `correlativo_inicial` (`>= 1`), `vigencia_desde`, `vigencia_hasta`, `estado` (`BORRADOR | ACTIVA | INACTIVA | ARCHIVADA`), `politica_rectificacion`. Máximo una `ACTIVA` por `(ejercicio, serie)` y por `(ejercicio, alcance)`.
- `contadores`: `(ejercicio, serie)` con `ultimo_correlativo` bloqueado mediante `SELECT ... FOR UPDATE`.
- `documentos_emitidos`: vínculo `1:1` único con `public.pagos(id)` (`ON DELETE RESTRICT`), guarda las 4 marcas temporales (`fecha_pago`, `fecha_emision`, `fecha_registro`, `fecha_inicio_tx`) más `ejercicio_regla`, `estado` (`EMITIDO | ANULADO | RECTIFICADO`), `responsable`, `config_id` y `config_version`.
- `eventos`: bitácora append-only de configuración, emisión, anulación, rectificación, activación y suspensión.
- `solicitudes`: tabla de idempotencia para acciones administrativas.

## 3. Reglas de Serie Común vs Independientes y Pagos Mixtos

La función `fin006_privado.determinar_alcance_pago(p_pago_id)` evalúa el **contexto operativo** del pago y no solo la identidad del pagador:

- Si las líneas de `detalle_pagos` involucran ocupaciones/obligaciones heterogéneas (p. ej. almacén arrendado o titularidad + arriendo en un mismo cobro), clasifica como `MIXTO`.
- Si todas las obligaciones pertenecen al contexto `socio` (sin mezcla de arriendos/terceros), clasifica como `SOCIO`.
- Si pertenecen al contexto `inquilino`, clasifica como `INQUILINO`.
- Al resolver la serie `ACTIVA` vigente, busca primero por el alcance específico (`SOCIO`, `INQUILINO` o `MIXTO`) y, si no existe, aplica fallback a la serie `COMUN`. Así el sistema soporta tanto **serie común** como **series independientes** sin reescribir código.

## 4. Reglas de Emisión, Concurrencia y Ciclo de Vida

1. **Atomicidad e idempotencia:** Se asigna dentro de la misma transacción que `rpc_procesar_pago`. Un reintento con la misma `p_idempotency_key` devuelve el mismo `codigo_transaccion` y el mismo `documento_visible` sin consumir correlativo.
2. **Concurrencia:** `INSERT ... ON CONFLICT DO NOTHING` + `SELECT ... FOR UPDATE` en `fin006_privado.contadores`. Sin duplicados bajo carga paralela.
3. **Desbordamiento de ancho:** `fin006_privado.formatear_identificador()` rechaza correlativos `> 10^ancho - 1` con `ERRCODE='22023'` (jamás trunca como `lpad`).
4. **Cambio de ejercicio en `America/Lima`:** La regla propuesta usa `p_emision_at` obtenido con `clock_timestamp()` del servidor al emitir (antes del `COMMIT` final; **no** se equipara `clock_timestamp()` al instante real de `COMMIT`). Se diferencia explícitamente de `transaction_timestamp()` (inicio de transacción) y de `fecha_pago` (fecha efectiva). Una transacción iniciada a las `23:59:58-05` del 31/12/2026 y emitida a las `00:00:02-05` del 01/01/2027 recibe ejercicio **2027** si la regla vigente es `FECHA_EMISION_SERVIDOR`.
5. **Anulaciones:** El trigger `trg_fin006_sync_pago_estado` marca `estado = 'ANULADO'` sin liberar ni decrementar el correlativo.
6. **Reimpresiones:** No insertan ni modifican `documentos_emitidos` ni consumen correlativos.
7. **Rectificaciones / redistribuciones:** Cuando `pagos.version_actual` se incrementa, el trigger marca `estado = 'RECTIFICADO'` y preserva el vínculo, `codigo_rib` e `identificador_visible`. El reemplazo por un documento nuevo queda modelado como política configurable pendiente de decisión administrativa (`politica_rectificacion`).
8. **Huecos de numeración:** Debido a posibles rollbacks de transacciones tras incrementar secuencias o bloqueos/anulaciones, **no se garantiza numeración sin huecos** salvo que Administración defina un procedimiento expreso de sustitución/archivo físico.
9. **Módulos excluidos:** `INT-` (`ingresos_internos`), `REC-` (`recaudacion_abonos`), Bóveda (`FIN-004`/`FIN-004.1`) y Fondo Santa Rosa (`FIN-005`) **no** se incorporan automáticamente.
