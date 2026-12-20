# Diagnóstico Complementario — FIN-006 · Fechas RIB y Límites de Numeración

## 1. Antecedentes Reportados (Línea Base Documentada)

Los siguientes valores provienen del diagnóstico preliminar comunicado en la directiva `FIN-006`. **No corresponden a una nueva consulta ejecutada sobre producción:**

- Registros RIB del ejercicio 2026: **5 872**
- Registros con diferencia entre fecha embebida en RIB y fecha de pago en Lima: **4 540**
- Registros con fechas coincidentes: **1 332**
- Registros anulados o dados de baja: **188**
- Último correlativo global observado en postflight de FIN-005: **8 238**

## 2. Limitación de Acceso Productivo (Sin Datos Inventados)

En el entorno local de esta ejecución **no existe conexión de solo lectura autorizada ni respaldo aislado 2026 montado**. Por mandato estricto de seguridad:

- No se realizaron consultas de escritura ni de lectura contra producción.
- No se inventaron distribuciones por días ni clasificaciones sobre los 4 540 registros.
- Se entregó la consulta agregada `READ ONLY` reproducible en [diagnostico_fechas_rib_read_only.sql](../../../scripts/fin-006/diagnostico_fechas_rib_read_only.sql) para ejecutarse exclusivamente cuando el operador autorizado proporcione acceso de solo lectura o una copia aislada.

## 3. Qué Clasifica la Consulta `READ ONLY`

El script `scripts/fin-006/diagnostico_fechas_rib_read_only.sql` devuelve únicamente métricas agregadas (sin datos personales):

1. **Resumen general 2026:** total RIB, coincidentes, con diferencia, anulados y correlativo máximo.
2. **Distribución por diferencia en días:** `fecha_rib_date - fecha_pago_lima` (`< -30`, `-30..-8`, `-7..-2`, `-1`, `0`, `+1`, `+2..+7`, `+8..+30`, `> +30`).
3. **Diferencias atribuibles a zona horaria / medianoche UTC (19:00–23:59 Lima):** pagos anteriores a `00102` donde `fecha_rib_date = (fecha_pago AT TIME ZONE 'UTC')::date` y `fecha_rib_date = fecha_pago_lima + 1`.
4. **Digitaciones históricas identificables:** diferencia `> 7` días donde `created_at` está próximo a la fecha RIB (posible carga retroactiva de archivo físico).
5. **Pagos retrofechados:** `fecha_pago_lima < fecha_created_lima` con `fecha_rib_date = fecha_created_lima`.
6. **Diferencias sin explicación documental automática:** casos residuales para revisión contable dirigida.

## 4. Verificación del Límite de 6 Dígitos (`00102`)

Verificado directamente en [00102_fin001b_fecha_lima_rib.sql](../../../supabase/migrations/00102_fin001b_fecha_lima_rib.sql):

- `lpad(nextval('public.seq_codigo_transaccion')::text, 6, '0')` en PostgreSQL **trunca por la derecha** al superar `999 999`.
- `lpad('1000000', 6, '0')` produce `'100000'`, colisionando en `pagos.codigo_transaccion` (`UNIQUE`, código `23505`).
- `FIN-006` evita este defecto en la nueva numeración documental mediante validación explícita de ancho (`correlativo <= 10^ancho - 1`, error `22023` sin truncar).
- Para la evidencia externa faltante: se solicita ejecutar `diagnostico_fechas_rib_read_only.sql` en un entorno `READ ONLY` autorizado si Administración requiere la distribución exacta de los 4 540 registros antes de decidir la fecha determinante del ejercicio 2027.
