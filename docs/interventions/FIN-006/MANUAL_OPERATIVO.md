# Manual Operativo — FIN-006 · Numeración Documental

## 1. Acceso y Roles

- **Configuración (`/configuracion/numeracion`):** exclusiva de **Administrador** activo (`adminGuard` + validación en servidor `rpc_numeracion_documental`).
- **Consulta de documento vinculado:** **Administrador** y **Caja** activos vía `rpc_numeracion_documental('consultar_pago')` y `rpc_buscar_recibos`.
- **Asistente y usuarios inactivos:** sin acceso a configuración ni mutación.

## 2. Operaciones Disponibles en Configuración

1. **Consultar estado y métricas:** estado global (`DESHABILITADA` por defecto), fecha civil `America/Lima`, último correlativo `seq_codigo_transaccion` observado, regla de ejercicio vigente y ejercicios configurados.
2. **Previsualizar formato sin consumir numeración:** la vista previa calcula localmente (y en servidor vía `vista_previa`) el identificador resultante y capacidad máxima (`10^ancho - 1`). **No consume correlativos.**
3. **Crear nueva versión en `BORRADOR`:** todo cambio se guarda como nueva versión (`version + 1`) en estado `BORRADOR` con motivo obligatorio (≥ 5 caracteres).
   - Si la serie **ya tiene emisiones**, el servidor bloquea cambios al formato base (prefijo/separador/incluir ejercicio), reducción del ancho o fijar `correlativo_inicial <= ultimo_correlativo`.
4. **Activar / Inactivar series:** solo puede haber una serie `ACTIVA` por `(ejercicio, serie)` y por `(ejercicio, alcance)`.
5. **Activación / Suspensión global:** exige motivo obligatorio (≥ 5 caracteres) y al menos una serie `ACTIVA` para habilitar.

## 3. Comportamiento en Caja y Gestión de Recibos

- **Con FIN-006 deshabilitado:** Caja y PDF A4/80 mm operan exactamente igual que en 2026 (`codigo_transaccion = RIB-YYYYMMDD-NNNNNN`).
- **Con FIN-006 habilitado y serie vigente:**
  - El cobro genera `RIB-` (referencia interna inmutable) y `documento_visible` (identificador principal en recibo).
  - En PDF A4 y térmico 80 mm se imprime `documento_visible` arriba y `Ref. interna: RIB-...` debajo.
  - En Gestión de Recibos se puede buscar tanto por `RIB-` como por `documento_visible`.
  - **Anulaciones:** cambian el estado documental a `ANULADO` sin liberar ni reutilizar el correlativo.
  - **Reimpresiones:** no consumen correlativos.
  - **Rectificaciones/redistribuciones:** preservan el vínculo y cambian el estado a `RECTIFICADO`.

## 4. Contingencia y Suspensión

- **Suspender inmediatamente:** ejecutar `supabase/rollback/00113_rollback.sql`. Conserva íntegros los documentos emitidos, contadores y configuraciones, y devuelve Caja al modo `RIB-` 2026.
- **Reactivar:** ejecutar `supabase/rollback/00113_reactivar.sql` únicamente con autorización expresa de Administración y Contabilidad.
