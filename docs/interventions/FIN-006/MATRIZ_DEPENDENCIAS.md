# Matriz de Dependencias — FIN-006 (`codigo_transaccion`, `RIB-`, `seq_codigo_transaccion`, `pagos.id`, `talonarios`)

Inventario de solo lectura ejecutado sobre el SHA `c9481f38bed7de579a8a3f3bfde556034ee73903`.

## 1. Esquema, Secuencia, Generador y Trigger

| Archivo | Símbolo | Uso | ¿Asume prefijo `RIB-` o 6 dígitos? |
| :--- | :--- | :--- | :--- |
| `supabase/migrations/00005_create_pagos_y_deudas.sql:41` | `public.seq_codigo_transaccion` | Secuencia `bigint` independiente (`start 1`) | N/A |
| `supabase/migrations/00005_create_pagos_y_deudas.sql:43-51` | `public.generar_codigo_transaccion()` | Generador histórico UTC (reemplazado por `00102`) | Sí (obsoleto) |
| `supabase/migrations/00005_create_pagos_y_deudas.sql:296-297` | `public.pagos.codigo_transaccion` | `text NOT NULL UNIQUE DEFAULT generar_codigo_transaccion()` | Sin `CHECK` de formato |
| `supabase/migrations/00102_fin001b_fecha_lima_rib.sql:16-27` | `public.generar_codigo_transaccion()` (vigente) | `'RIB-' \|\| to_char(now() AT TIME ZONE 'America/Lima','YYYYMMDD') \|\| '-' \|\| lpad(nextval('public.seq_codigo_transaccion')::text, 6, '0')` | **Sí: `lpad(..., 6, '0')` trunca por la derecha en `>= 1,000,000`** |
| `supabase/migrations/00102_fin001b_fecha_lima_rib.sql:29-45` | `trg_pagos_codigo_inmutable` | `BEFORE UPDATE ON public.pagos`, impide alterar `codigo_transaccion` | Agnóstico al formato |

> **Hallazgo crítico documentado (límite de 6 dígitos en `00102`):** En PostgreSQL, `lpad('1000000', 6, '0')` retorna **`'100000'`** (trunca desde la derecha). Entre `seq = 1,000,000` y `1,000,009` se produce `'RIB-YYYYMMDD-100000'`, provocando error `UNIQUE (23505)` en `public.pagos`. Con el correlativo histórico `8,238`, no es un riesgo inmediato para `RIB-`, pero `FIN-006` **no utiliza `lpad` sin validación**: `fin006_privado.formatear_identificador()` valida explícitamente `correlativo <= 10^ancho - 1` y lanza `ERRCODE='22023'` ante agotamiento.

## 2. RPCs y Funciones SQL

| Archivo | Símbolo | Uso | Dependencia de formato |
| :--- | :--- | :--- | :--- |
| `00101:355,370,382,628,688` | `public.rpc_procesar_pago` | Usa `DEFAULT` y retorna `codigo_transaccion` | Agnóstico |
| `00084:42` | `public.rpc_public_obtener_historial` | Proyecta `p.codigo_transaccion` | Agnóstico |
| `00101:1010` | `public.rpc_cc_detalle_persona` | Proyecta `p.codigo_transaccion` | Agnóstico |
| `00097:784,853` | `public.rpc_reporte_detalle_concepto` | Proyecta `p.codigo_transaccion` | Agnóstico |
| `00098:312` | `public.rpc_auditoria_timeline` | Lee `d.j->>'codigo_transaccion'` | Agnóstico |
| `00106:67,103,131` | `public.rpc_buscar_recibos` | `ILIKE '%' \|\| v_cod \|\| '%'` y proyección | Agnóstico |
| `00104:476,629,929` | `rpc_registrar_reimpresion_recibo`, `rpc_corregir_recibo_emitido`, `rpc_redistribuir_pago_conceptos` | Snapshots, mensajes y retorno | Agnóstico |
| `00105:699` | `public.rpc_rh_buscar_candidatos_erp` | Proyecta `p.codigo_transaccion` de candidatos ERP | Agnóstico |
| `00108:112,125` | `fin002b_privado.fuentes` | `r.codigo_transaccion LIKE 'RIB-%'` | **Requiere prefijo `RIB-`** |
| `00109:88,90,96,98` | `fin003a2_privado.filas` | `p.codigo_transaccion LIKE 'RIB-%'` | **Requiere prefijo `RIB-`** |
| `00109:228,234,251,276` | `fin003a2_privado.pago` | `LIKE 'RIB-%'` y `~* '^(MIG-\|SI-)'` | **Requiere prefijo `RIB-`** |

**Conclusión de SQL:** Ninguna función ni vista aplica `substring()`, `split_part()` ni regex de 6 dígitos sobre `codigo_transaccion`. Sin embargo, **`00108` y `00109` exigen el prefijo `RIB-`**, por lo que `FIN-006` conserva `pagos.codigo_transaccion` intacto como identificador financiero interno y almacena la numeración documental visible en `fin006_privado.documentos_emitidos`.

## 3. Frontend Angular, PDF y Excel

Ningún archivo TypeScript parsea `codigo_transaccion` con `split`, `slice`, `match`, `startsWith` ni expresiones regulares; se trata como cadena opaca de visualización, filtro `.toLowerCase().includes()` o nombre de archivo PDF.

- **Servicios núcleo:** `pagos.service.ts`, `gestion-recibos.service.ts`, `estados-cuenta.service.ts`, `reporte-contable.service.ts`, `reporte-contable-excel.service.ts` (texto de ayuda en L1152), `reportes.service.ts` (nota: sintetiza `INT-` para `ingresos_internos` y `REC-` para `recaudacion_abonos`, fuera del alcance de `FIN-006`), `pdf-generator.service.ts` (L118, 153, 292 nombre de archivo, 645, 1637, 1960 A4, 2194 ticket 80 mm).
- **Componentes:** `pago-wizard.component.ts`, `gestion-recibos.component.ts`, `recibos-historicos.component.ts`, `recibos-historicos-preview.component.ts`, `cuenta-corriente-detail.component.ts`, `consultas.component.ts`, `socio-detail.component.ts`, `inquilino-detail.component.ts`, `arqueo-caja.component.ts`, `estados-cuenta-reporte.component.ts`, `reportes.component.ts`, `reporte-contable.component.ts`, `auditoria-labels.ts`, `recibos-config.component.ts`.

## 4. Recibos Físicos y Talonarios (`00105` / `00106`)

- **Aislamiento total:** `00105` y `00106` nunca llaman `generar_codigo_transaccion()`, no consumen `seq_codigo_transaccion` ni insertan en `public.pagos`.
- **Vínculo opcional 1:1:** `recibos_historicos.pago_erp_vinculado_id REFERENCES public.pagos(id)` con índice único parcial `uq_rh_pago_erp_conciliado` para conciliados.
- **Implicación para FIN-006:** Al conservar `public.pagos.id` y `codigo_transaccion` intactos, los talonarios físicos y su conciliación histórica mantienen compatibilidad completa.

## 5. CI/CD y Despliegue Automático (Sección 16A)

- No existe directorio `.github/` ni flujos GitHub Actions en el repositorio.
- No existe `wrangler.toml`, `wrangler.json` ni `wrangler.jsonc`. Solo existe directorio local `.wrangler/` (ignorado por Git).
- `package.json` solo contiene scripts estándar Angular (`ng`, `start`, `build`, `watch`, `test`).
- **Verificación externa pendiente antes de push:** Confirmar en el panel de Cloudflare Pages si el repositorio `origin` tiene despliegues automáticos por rama antes de publicar la rama candidata.
