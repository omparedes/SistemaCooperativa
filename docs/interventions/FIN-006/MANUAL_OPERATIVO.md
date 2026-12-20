# Manual Operativo — FIN-006.R5 · Numeración Documental

## 1. Instalación Pasiva vs. Activación Operativa

- **Instalación pasiva (`00113` con `habilitado = false`):** no activa emisión nueva ni altera `RIB-` 2026. Mantiene intactas **68/68 huellas** (`41/41` `public` + `27/27` privadas).
- **Activación operativa (`habilitado = true`):** requiere autorización expresa, motivo (≥ 5 caracteres) y **cobertura vigente hoy en `America/Lima`** (`COMUN` o `SOCIO`+`INQUILINO`+`MIXTO`). El sistema **no** se activa automáticamente al llegar una fecha.

## 2. Configuración (`/configuracion/numeracion`, solo `Administrador` activo)

1. **Estados diferenciados:** el panel distingue **Instalada**, **Preparada** (series 2027 en `ACTIVA`), **Vigente hoy** (cobertura en la fecha civil actual de Lima) y **Habilitada efectiva**.
2. **Vista previa sin consumo:** calcula el identificador y capacidad máxima sin consumir correlativos.
3. **Validación preventiva (`H-01`):** rechaza prefijos duplicados en el mismo ejercicio, series sin año con prefijo coincidente entre ejercicios, formatos colisionantes por separador/sin separador y conflictos con documentos ya emitidos.
4. **Política de rectificación (`H-03`):** únicamente **`CONSERVAR_VINCULO`** está operativa. La sustitución documental es capacidad futura no habilitada.
5. **Protección de continuidad (`R5B`):** no es posible desactivar o archivar la última serie vigente mientras `FIN-006` esté habilitado; primero debe suspenderse `FIN-006`.

## 3. Contingencias No Destructivas

- **Suspender:** ejecutar `supabase/rollback/00113_rollback.sql` (toma lock global exclusivo, pone `habilitado = false`, conserva documentos, contadores y configuraciones, y devuelve Caja al modo `RIB-` 2026).
- **Reactivar:** ejecutar `supabase/rollback/00113_reactivar.sql` (toma lock global exclusivo y exige cobertura vigente hoy en `America/Lima` con política `CONSERVAR_VINCULO`).
