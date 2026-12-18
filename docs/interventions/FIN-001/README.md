# Intervención FIN-001 · Estabilización Financiera, Caja, Ajustes y Gestión de Recibos

Documentación técnica consolidada de la intervención local **FIN-001** (fases **FIN-001B**, **FIN-001B.1**, **FIN-001B.2** y **FIN-001B.4**) sobre la rama `fix/fin-001b-estabilizacion-financiera` (base `main` @ `c64636d`).

---

## 1. Alcance y Requerimientos Cubiertos

| Bloque | Alcance | Estado |
| :--- | :--- | :--- |
| **B1.1** | Prevención de saldos a favor negativos, bloqueo canónico de concurrencia en cobros y anulaciones, protección de cargos `Cancelado`, validación de actor en servidor y corrección del cierre de modal/recarga de saldos. | Implementado y validado en entorno aislado |
| **FIN-001B.1 §1** | Manejo controlado de cuentas con **Saldo en revisión** (`saldo_a_favor < 0`): bloqueo por defecto, variante acotada `PERMITIR_COBRO_EXACTO_SALDO_NEGATIVO` (desactivada por defecto) para cobro exacto sin compensar ni agravar el saldo negativo. | Implementado y validado en entorno aislado |
| **B1.2** | Fecha civil `America/Lima` en generación `RIB-YYYYMMDD-NNNNNN` y formularios de recaudación/cuenta corriente/recibos PDF, e inmutabilidad de `pagos.codigo_transaccion`. | Implementado y validado en entorno aislado |
| **FIN-001B.1 §2** | Ajustes administrativos auditados de `saldo_a_favor` en Cuenta Corriente mediante libro inmutable `ajustes_saldo_favor` con control de concurrencia optimista e idempotencia. | Implementado y validado en entorno aislado |
| **FIN-001B.1 §3** | Módulo centralizado de **Gestión de Recibos Emitidos** (`public.pagos`): búsqueda consolidada, historial de versiones, reimpresión controlada de copias (A4/80 mm), corrección de fecha/método/referencia/observación y redistribución atómica de conceptos del mismo pagador sin alterar el ingreso total. | Implementado y validado en entorno aislado |
| **H1 (Fase 1)** | Clasificador y vista previa **de solo lectura y en memoria** para captura histórica de recibos físicos desde `2026-01-01`, desacoplada de la aprobación de series 2027 y cortes reales por talonario. | Implementado y validado en memoria (0 escrituras BD) |

---

## 2. Decisiones Técnicas y Matriz de Permisos

### 2.1. Políticas de Roles (`Administrador`, `Caja`, `Asistente`)

| Operación / RPC | Rol Autorizado | Validaciones Clave en Servidor |
| :--- | :--- | :--- |
| `rpc_procesar_pago` | `Administrador`, `Caja` (`auth.uid()` obligatorio) | Bloqueo `pagador -> deudas ASC`; pertenencia centralizada (`fn_validar_pertenencia_deuda`); idempotencia ligada a operación + actor + payload normalizado (`idempotency_hash`/`idempotency_actor` con `pg_advisory_xact_lock`); `p_expected_saldo`; céntimos exactos; `es_anticipo_puro` estructurado; rechaza `saldo_a_favor < 0` salvo bandera `PERMITIR_COBRO_EXACTO_SALDO_NEGATIVO = true` con cobro exacto. |
| `anular_pago` | **Solo `Administrador`** (`auth.uid()` obligatorio) | Mismo orden canónico de bloqueo; exige motivo `>= 5` caracteres; solo anula detalles vigentes (`sustituido_por_version IS NULL`); exige procedencia estructural `es_anticipo_puro` en pagos sin detalle (nunca texto libre en `observacion`); impide proyecciones de saldo `< 0`; nunca reabre cargos `'Cancelado'`. |
| `rpc_ajustar_saldo_favor` / `rpc_listar_ajustes_saldo` | Ajuste: **Solo `Administrador`**<br>Consulta: `Administrador`, `Caja` | `expected_updated_at` obligatorio; idempotencia ligada a payload + actor; saldo objetivo `>= 0`; reversión vinculada única 1:1 (`idx_ajustes_saldo_reversion_unica`) con delta inverso exacto y bloqueo si el saldo fue consumido; registro inmutable en `ajustes_saldo_favor`. |
| `rpc_buscar_recibos` / `rpc_obtener_historial_recibo` / `rpc_registrar_reimpresion_recibo` | `Administrador`, `Caja` | Muestra exclusivamente la última distribución válida (`sustituido_por_version IS NULL`), expone `ingreso_vigente` (`0` si anulado), `excedente_generado`, `tiene_snapshot_emision` y `trazabilidad_detalle`; reimpresión histórica preserva valores de emisión sin usar el saldo actual posterior. |
| `rpc_corregir_recibo_emitido` / `rpc_redistribuir_pago_conceptos` / `rpc_cc_editar_pago` | **Solo `Administrador`** | Ruta unificada (incluyendo `rpc_cc_editar_pago`); conserva `codigo_transaccion`, `created_at` e importe cobrado; exige política de cierre verificada en servidor (`cierres_periodo_contable` fail-closed) y bloquea fechas con `caja_ajustes`; marca `sustituido_por_version` al redistribuir. |

> **Nota operativa:** En Cuenta Corriente ([cuenta-corriente-detail.component.ts](file:///c:/Github/SistemaCooperativa/src/app/pages/cuenta-corriente/cuenta-corriente-detail.component.ts)), el perfil `Caja` conserva disponible la acción ordinaria **Nuevo Abono** (respaldada por `rpc_procesar_pago`), mientras que las acciones administrativas (`Nuevo Cargo`, `Ajustar Saldo`, `Modificar`, `Anular` cargo/pago, `Editar` pago) se muestran exclusivamente para `Administrador`.

---

## 3. Migraciones y Dependencias

Las migraciones son estrictamente aditivas sobre `00001`–`00100` (sin editar migraciones publicadas previas), conservando compatibilidad retroactiva de firmas para clientes anteriores (`rpc_procesar_pago` acepta 10 u 11 parámetros mediante valores `DEFAULT NULL` para `p_idempotency_key` y `p_expected_saldo`; `anular_pago` mantiene firma de 3 parámetros con `p_usuario_id DEFAULT NULL`; y `rpc_cc_detalle_persona` añade campos no disruptivos):

1. **[00101_fin001b_prevencion_caja_y_saldo_revision.sql](file:///c:/Github/SistemaCooperativa/supabase/migrations/00101_fin001b_prevencion_caja_y_saldo_revision.sql)** *(Base requerida)*:
   - Crea `public.parametros_operativos_caja` (con columna `id bigserial UNIQUE` compatible con `log_audit_action()`) e inserta `PERMITIR_COBRO_EXACTO_SALDO_NEGATIVO = false`. Este parámetro tiene alcance global sobre caja ordinaria y permanece apagado hasta aprobación expresa tras diagnóstico.
   - Agrega `idempotency_key`, `requiere_revision` y `version_actual` en `public.pagos`.
   - Actualiza `rpc_procesar_pago`, `anular_pago` y `rpc_cc_detalle_persona`.
2. **[00102_fin001b_fecha_lima_rib.sql](file:///c:/Github/SistemaCooperativa/supabase/migrations/00102_fin001b_fecha_lima_rib.sql)** *(Independiente de `00101`, recomendada conjunta)*:
   - Actualiza `generar_codigo_transaccion()` para usar `now() AT TIME ZONE 'America/Lima'` sin reiniciar `seq_codigo_transaccion`.
   - Crea trigger `trg_pagos_codigo_inmutable` (`BEFORE UPDATE` en `public.pagos`).
3. **[00103_fin001b1_ajustes_saldo_a_favor.sql](file:///c:/Github/SistemaCooperativa/supabase/migrations/00103_fin001b1_ajustes_saldo_a_favor.sql)** *(Depende de columnas `socios`/`inquilinos.updated_at`)*:
   - Crea `public.ajustes_saldo_favor` con RLS de solo lectura (`Administrador`, `Caja`) y auditoría `log_audit_action()`.
   - Crea `rpc_ajustar_saldo_favor` y `rpc_listar_ajustes_saldo`.
4. **[00104_fin001b1_gestion_recibos_y_redistribucion.sql](file:///c:/Github/SistemaCooperativa/supabase/migrations/00104_fin001b1_gestion_recibos_y_redistribucion.sql)** *(Depende de `pagos.version_actual` y `pagos.requiere_revision` introducidas en `00101`)*:
   - Crea `public.pagos_historial_versiones` con RLS de solo lectura (`Administrador`, `Caja`).
   - Crea `rpc_buscar_recibos`, `rpc_obtener_historial_recibo`, `rpc_registrar_reimpresion_recibo`, `rpc_corregir_recibo_emitido` y `rpc_redistribuir_pago_conceptos`. En servidor, las operaciones de corrección y redistribución bloquean automáticamente fechas origen y destino que registren movimientos en `caja_ajustes`, además de admitir el límite explícito `p_periodo_cerrado_hasta` (dado que el esquema `00001`–`00100` no incorpora aún una tabla dedicada de cierre contable mensual).

---

## 4. Componentes Afectados en Frontend

- **Utilidades y servicios núcleo:**
  - `src/app/shared/utils/fecha-lima.util.ts` y `fecha-lima.util.spec.ts`
  - `src/app/core/services/pagos.service.ts`
  - `src/app/core/services/pdf-generator.service.ts`
  - `src/app/core/services/gestion-recibos.service.ts`
  - `src/app/core/services/recibos-historicos-preview.service.ts` y `recibos-historicos-preview.spec.ts`
- **Páginas y navegación:**
  - `src/app/pages/pagos/pago-wizard.component.ts` y `pago-wizard-saldo.spec.ts`
  - `src/app/pages/pagos/gestion-recibos/gestion-recibos.component.ts`
  - `src/app/pages/pagos/historico-preview/recibos-historicos-preview.component.ts`
  - `src/app/pages/cuenta-corriente/cuenta-corriente.model.ts`, `cuenta-corriente.service.ts`, `cuenta-corriente-detail.component.ts`
  - `src/app/pages/recaudacion/recaudacion.component.ts`, `recaudacion.service.ts`
  - `src/app/pages/socios/socio-detail.component.ts`, `inquilino-detail.component.ts`
  - `src/app/app.routes.ts`, `src/app/shared/layout/app-sidebar/app-sidebar.component.ts`

---

## 5. Estrategia de Reversión No Destructiva

Los scripts en `supabase/rollback/` (`00104_rollback.sql` → `00101_rollback.sql`) implementan una reversión **segura y no destructiva**:

- **Conservación íntegra del historial:** Ningún script ejecuta `DROP TABLE` sobre `ajustes_saldo_favor` ni `pagos_historial_versiones`, ni elimina columnas de trazabilidad (`idempotency_key`, `requiere_revision`, `version_actual`) en `public.pagos`.
- **Bloqueo de escrituras al revertir:** Se retiran las RPCs nuevas, se revocan permisos de mutación (`INSERT`, `UPDATE`, `DELETE`, `TRUNCATE`) conservando `SELECT` para auditoría, se neutraliza `PERMITIR_COBRO_EXACTO_SALDO_NEGATIVO = false` revocando `UPDATE` sobre `parametros_operativos_caja`, y se restauran exactamente las definiciones previas de `rpc_procesar_pago`, `anular_pago`, `rpc_cc_detalle_persona` (`00097`) y `generar_codigo_transaccion` (`00005`).

---

## 6. Criterios de Aceptación y Limitaciones Conocidas

### Criterios verificados en entorno aislado (datos sintéticos)
- Compilación de producción Angular (`ng build`) sin errores.
- Suite unitaria Karma/Jasmine (`ng test --watch=false --browsers=ChromeHeadless`) ejecutada con 100 % de casos aprobados.
- Instalación completa, reversión no destructiva (con preservación verificada de registros históricos) y reinstalación idempotente de `00101`–`00104` en contenedor PostgreSQL 17 aislado.
- Pruebas funcionales, de permisos por rol (`Administrador`, `Caja`, `Asistente`, JWT nulo) y de concurrencia real en dos sesiones paralelas sin deadlocks ni saldos negativos sobrevenidos.

### Limitaciones conocidas y alcance reservado
- La activación de `PERMITIR_COBRO_EXACTO_SALDO_NEGATIVO` permanece deshabilitada (`false`) y exige diagnóstico previo y aprobación expresa antes de habilitarse temporalmente en producción.
- El módulo `H1` implementado corresponde únicamente a la **Fase 1 (vista previa y clasificación en memoria)**; no persiste en base de datos ni reemplaza la definición futura de series 2027 ni cortes reales por talonario.
- Los frentes funcionales complementarios (`C1a`/`C1b` fecha en caja wizard, `C2`/`C3` facturación luz/agua y cargos faltantes, `C5`/`C6` reportes contable/matricial, `C7` series 2027 y `H1` Fase 2 transaccional) se mantienen desacoplados para su intervención correspondiente tras cierre de revisión contable.
