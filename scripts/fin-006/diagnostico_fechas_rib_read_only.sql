-- =============================================================================
-- FIN-006.C1 — Diagnóstico Agregado de Fechas RIB vs Fecha de Pago (READ ONLY)
-- -----------------------------------------------------------------------------
-- Propósito:
--   Clasificar de forma estrictamente agregada (sin exponer datos personales)
--   las diferencias entre la fecha embebida en `pagos.codigo_transaccion`
--   (RIB-YYYYMMDD-NNNNNN) y `fecha_pago` en zona horaria America/Lima.
-- Seguridad:
--   - Solo lectura (BEGIN TRANSACTION READ ONLY ... ROLLBACK).
--   - No consume secuencias ni modifica registros.
-- =============================================================================

BEGIN TRANSACTION READ ONLY;

WITH base AS (
  SELECT
    p.id,
    p.codigo_transaccion,
    p.deleted_at,
    p.fecha_pago,
    p.created_at,
    CASE
      WHEN p.codigo_transaccion ~ '^RIB-[0-9]{8}-[0-9]+$'
      THEN to_date(substring(p.codigo_transaccion FROM 5 FOR 8), 'YYYYMMDD')
      ELSE NULL
    END AS fecha_rib,
    CASE
      WHEN p.codigo_transaccion ~ '^RIB-[0-9]{8}-[0-9]+$'
      THEN substring(p.codigo_transaccion FROM 14)::bigint
      ELSE NULL
    END AS correlativo_rib,
    (p.fecha_pago AT TIME ZONE 'America/Lima')::date AS fecha_pago_lima,
    (p.fecha_pago AT TIME ZONE 'UTC')::date AS fecha_pago_utc,
    (p.created_at AT TIME ZONE 'America/Lima')::date AS fecha_created_lima,
    extract(hour FROM (p.fecha_pago AT TIME ZONE 'America/Lima'))::int AS hora_pago_lima
  FROM public.pagos p
  WHERE p.codigo_transaccion LIKE 'RIB-2026%'
),
clasificados AS (
  SELECT
    *,
    (fecha_rib - fecha_pago_lima) AS diff_dias,
    CASE
      WHEN fecha_rib IS NULL THEN 'FORMATO_NO_ESTANDAR'
      WHEN fecha_rib = fecha_pago_lima THEN 'COINCIDENTE'
      WHEN fecha_rib = fecha_pago_lima + 1
           AND fecha_rib = fecha_pago_utc
           AND hora_pago_lima >= 19 THEN 'DESFASE_UTC_MEDIANOCHE_LIMA'
      WHEN fecha_pago_lima < fecha_created_lima
           AND fecha_rib = fecha_created_lima
           AND (fecha_created_lima - fecha_pago_lima) BETWEEN 1 AND 7 THEN 'PAGO_RETROFECHADO_CORTO'
      WHEN fecha_pago_lima < fecha_created_lima
           AND fecha_rib = fecha_created_lima
           AND (fecha_created_lima - fecha_pago_lima) > 7 THEN 'DIGITACION_HISTORICA_O_LOTE'
      WHEN abs(fecha_rib - fecha_pago_lima) > 0 THEN 'SIN_EXPLICACION_DOCUMENTAL'
      ELSE 'OTRO'
    END AS categoria_diferencia
  FROM base
)
-- 1. Resumen general 2026
SELECT
  'RESUMEN_GENERAL' AS bloque,
  count(*) AS total_rib_2026,
  count(*) FILTER (WHERE fecha_rib = fecha_pago_lima) AS coincidentes,
  count(*) FILTER (WHERE fecha_rib IS DISTINCT FROM fecha_pago_lima) AS con_diferencia,
  count(*) FILTER (WHERE deleted_at IS NOT NULL) AS anulados,
  max(correlativo_rib) AS ultimo_correlativo_observado
FROM clasificados;

-- 2. Clasificación causal de diferencias
WITH base AS (
  SELECT
    p.deleted_at,
    p.fecha_pago,
    p.created_at,
    CASE
      WHEN p.codigo_transaccion ~ '^RIB-[0-9]{8}-[0-9]+$'
      THEN to_date(substring(p.codigo_transaccion FROM 5 FOR 8), 'YYYYMMDD')
      ELSE NULL
    END AS fecha_rib,
    (p.fecha_pago AT TIME ZONE 'America/Lima')::date AS fecha_pago_lima,
    (p.fecha_pago AT TIME ZONE 'UTC')::date AS fecha_pago_utc,
    (p.created_at AT TIME ZONE 'America/Lima')::date AS fecha_created_lima,
    extract(hour FROM (p.fecha_pago AT TIME ZONE 'America/Lima'))::int AS hora_pago_lima
  FROM public.pagos p
  WHERE p.codigo_transaccion LIKE 'RIB-2026%'
),
clasificados AS (
  SELECT
    *,
    CASE
      WHEN fecha_rib IS NULL THEN 'FORMATO_NO_ESTANDAR'
      WHEN fecha_rib = fecha_pago_lima THEN 'COINCIDENTE'
      WHEN fecha_rib = fecha_pago_lima + 1
           AND fecha_rib = fecha_pago_utc
           AND hora_pago_lima >= 19 THEN 'DESFASE_UTC_MEDIANOCHE_LIMA'
      WHEN fecha_pago_lima < fecha_created_lima
           AND fecha_rib = fecha_created_lima
           AND (fecha_created_lima - fecha_pago_lima) BETWEEN 1 AND 7 THEN 'PAGO_RETROFECHADO_CORTO'
      WHEN fecha_pago_lima < fecha_created_lima
           AND fecha_rib = fecha_created_lima
           AND (fecha_created_lima - fecha_pago_lima) > 7 THEN 'DIGITACION_HISTORICA_O_LOTE'
      ELSE 'SIN_EXPLICACION_DOCUMENTAL'
    END AS categoria_diferencia
  FROM base
)
SELECT
  categoria_diferencia,
  count(*) AS cantidad,
  count(*) FILTER (WHERE deleted_at IS NOT NULL) AS anulados,
  min(fecha_rib - fecha_pago_lima) AS diff_min_dias,
  max(fecha_rib - fecha_pago_lima) AS diff_max_dias
FROM clasificados
GROUP BY categoria_diferencia
ORDER BY cantidad DESC;

-- 3. Distribución de diferencias en días (buckets)
WITH base AS (
  SELECT
    CASE
      WHEN p.codigo_transaccion ~ '^RIB-[0-9]{8}-[0-9]+$'
      THEN to_date(substring(p.codigo_transaccion FROM 5 FOR 8), 'YYYYMMDD')
           - (p.fecha_pago AT TIME ZONE 'America/Lima')::date
      ELSE NULL
    END AS diff_dias
  FROM public.pagos p
  WHERE p.codigo_transaccion LIKE 'RIB-2026%'
)
SELECT
  CASE
    WHEN diff_dias IS NULL THEN 'NO_ESTANDAR'
    WHEN diff_dias < -30 THEN '< -30'
    WHEN diff_dias BETWEEN -30 AND -8 THEN '-30 a -8'
    WHEN diff_dias BETWEEN -7 AND -2 THEN '-7 a -2'
    WHEN diff_dias = -1 THEN '-1'
    WHEN diff_dias = 0 THEN '0'
    WHEN diff_dias = 1 THEN '+1'
    WHEN diff_dias BETWEEN 2 AND 7 THEN '+2 a +7'
    WHEN diff_dias BETWEEN 8 AND 30 THEN '+8 a +30'
    WHEN diff_dias > 30 THEN '> +30'
  END AS rango_dias,
  count(*) AS cantidad
FROM base
GROUP BY rango_dias
ORDER BY min(coalesce(diff_dias, -99999));

ROLLBACK;
