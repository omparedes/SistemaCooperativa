-- =============================================================================
-- FIN-006-ACT-2027 (Adenda Vinculante 01) — Preflight Productivo SOLO LECTURA
-- -----------------------------------------------------------------------------
-- Seguro para ejecutar en producción:
--   * Transacción REPEATABLE READ READ ONLY (cero escrituras, cero consumo).
--   * NO expone PII (solo huellas SHA-256, conteos agregados, estados y ACLs).
--   * Verifica migraciones, módulos protegidos, huellas de RPC, protecciones
--     SEC-FIN-001A-R1, huellas financieras reproducibles y último RIB real.
-- =============================================================================

BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL statement_timeout = '30s';
SET LOCAL lock_timeout = '2s';

-- 1. Confirmación de solo lectura y reloj efectivo America/Lima
SELECT
  current_setting('transaction_read_only') AS solo_lectura,
  now() AS server_now_utc,
  (clock_timestamp() AT TIME ZONE 'America/Lima') AS server_now_lima,
  (clock_timestamp() AT TIME ZONE 'America/Lima')::date AS fecha_civil_lima;

-- 2. Últimas migraciones registradas (si existe supabase_migrations.schema_migrations)
SELECT version, name
FROM supabase_migrations.schema_migrations
WHERE version >= '00105'
ORDER BY version ASC;

-- 3. Estado de módulos protegidos: FIN-004.1, FIN-005 y FIN-006
SELECT
  'FIN-004.1' AS modulo,
  (SELECT fase FROM fin0041_privado.control LIMIT 1) AS estado
UNION ALL
SELECT
  'FIN-005' AS modulo,
  (SELECT habilitado::text FROM fin005_privado.control LIMIT 1) AS estado
UNION ALL
SELECT
  'FIN-006' AS modulo,
  (SELECT concat('habilitado=', habilitado, ', regla=', regla_ejercicio, ', rev=', revision,
                 ', primera_activacion_at=', coalesce(primera_activacion_at::text, 'NULL'))
   FROM fin006_privado.control WHERE singleton) AS estado;

-- 4. Huellas SHA-256 de definiciones de RPC relevantes (FIN-006 + SEC-FIN-001A-R1)
WITH rpcs AS (
  SELECT
    p.oid::regprocedure::text AS firma,
    n.nspname AS esquema,
    pg_get_userbyid(p.proowner) AS propietario,
    p.prosecdef AS security_definer,
    p.proacl::text AS acl,
    encode(sha256(convert_to(pg_get_functiondef(p.oid), 'UTF8')), 'hex') AS def_sha256
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE (
    n.nspname = 'public' AND p.proname IN (
      'rpc_procesar_pago', 'rpc_buscar_recibos', 'rpc_numeracion_documental',
      'rpc_capacidades_sistema', 'rpc_editar_recaudacion_abono',
      'rpc_anular_recaudacion_abono', 'rpc_actualizar_con_motivo',
      'rpc_ajustar_saldo_favor', 'anular_pago',
      'rpc_corregir_recibo_emitido', 'rpc_redistribuir_pago_conceptos'
    )
  ) OR (
    n.nspname = 'fin006_privado' AND p.proname IN (
      'determinar_alcance_contexto', 'determinar_alcance_pago',
      'cobertura_vigente', 'formatear_identificador',
      'reservar_correlativo_pago', 'asignar_documento_pago'
    )
  )
)
SELECT esquema, firma, propietario, security_definer, acl, def_sha256
FROM rpcs
ORDER BY esquema, firma;

-- 5. Permisos efectivos y protecciones SEC-FIN-001A-R1 (columnas saldo_a_favor, RPCs y RLS fin006_privado)
SELECT
  'COL_PRIV' AS tipo,
  tbl || '.' || col AS objeto,
  concat('anon_upd=', has_column_privilege('anon', tbl, col, 'UPDATE'),
         ', auth_upd=', has_column_privilege('authenticated', tbl, col, 'UPDATE'),
         ', anon_ins=', has_column_privilege('anon', tbl, col, 'INSERT'),
         ', auth_ins=', has_column_privilege('authenticated', tbl, col, 'INSERT')) AS estado
FROM (VALUES ('public.socios', 'saldo_a_favor'), ('public.inquilinos', 'saldo_a_favor')) AS c(tbl, col)
UNION ALL
SELECT
  'FUNC_PRIV' AS tipo,
  fn.firma AS objeto,
  CASE WHEN to_regprocedure(fn.firma) IS NULL THEN 'NO_EXISTE'
       ELSE concat('anon_exec=', has_function_privilege('anon', fn.firma, 'EXECUTE'),
                   ', auth_exec=', has_function_privilege('authenticated', fn.firma, 'EXECUTE'))
  END AS estado
FROM (VALUES
  ('public.rpc_procesar_pago(bigint,bigint,bigint,numeric,text,text,text,uuid,jsonb,numeric,timestamp with time zone,uuid,numeric,boolean)'),
  ('public.rpc_buscar_recibos(text,text,text,date,date,text,text,bigint,text,integer)'),
  ('public.rpc_numeracion_documental(text,jsonb,uuid)'),
  ('public.rpc_editar_recaudacion_abono(bigint,timestamp with time zone,numeric,text,timestamp with time zone)'),
  ('public.rpc_anular_recaudacion_abono(bigint,text,timestamp with time zone)'),
  ('public.rpc_actualizar_con_motivo(text,bigint,jsonb,text)')
) AS fn(firma)
UNION ALL
SELECT
  'FIN006_PRIV' AS tipo,
  'fin006_privado' AS objeto,
  concat('schema_anon_usage=', has_schema_privilege('anon', 'fin006_privado', 'USAGE'),
         ', schema_auth_usage=', has_schema_privilege('authenticated', 'fin006_privado', 'USAGE'),
         ', reservar_anon_exec=', has_function_privilege('anon', 'fin006_privado.reservar_correlativo_pago(bigint,bigint,bigint[],timestamp with time zone,timestamp with time zone)', 'EXECUTE'),
         ', reservar_auth_exec=', has_function_privilege('authenticated', 'fin006_privado.reservar_correlativo_pago(bigint,bigint,bigint[],timestamp with time zone,timestamp with time zone)', 'EXECUTE')) AS estado
UNION ALL
SELECT
  'PAGOS_2027_SIN_DOC' AS tipo,
  'public.pagos' AS objeto,
  (SELECT count(*)::text
   FROM public.pagos p
   LEFT JOIN fin006_privado.documentos_emitidos d ON d.pago_id = p.id
   WHERE p.deleted_at IS NULL
     AND (p.created_at AT TIME ZONE 'America/Lima')::date >= DATE '2027-01-01'
     AND d.id IS NULL) AS estado
UNION ALL
SELECT
  'RLS_PRIV' AS tipo,
  n.nspname || '.' || c.relname AS objeto,
  concat('rls=', c.relrowsecurity,
         ', anon_sel=', has_table_privilege('anon', c.oid, 'SELECT'),
         ', auth_sel=', has_table_privilege('authenticated', c.oid, 'SELECT'),
         ', auth_upd=', has_table_privilege('authenticated', c.oid, 'UPDATE')) AS estado
FROM pg_class c
JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'fin006_privado' AND c.relkind = 'r'
ORDER BY tipo, objeto;

-- 6. Huellas financieras reproducibles SHA-256 (sin PII, para comparación postflight)
SELECT jsonb_build_object(
  'solo_lectura', current_setting('transaction_read_only'),
  'socios', (SELECT jsonb_build_object('filas', count(*), 'sha256',
    encode(sha256(convert_to(coalesce(string_agg(encode(sha256(convert_to(to_jsonb(r)::text, 'UTF8')), 'hex'), '' ORDER BY r.id), ''), 'UTF8')), 'hex')) FROM public.socios r),
  'inquilinos', (SELECT jsonb_build_object('filas', count(*), 'sha256',
    encode(sha256(convert_to(coalesce(string_agg(encode(sha256(convert_to(to_jsonb(r)::text, 'UTF8')), 'hex'), '' ORDER BY r.id), ''), 'UTF8')), 'hex')) FROM public.inquilinos r),
  'pagos', (SELECT jsonb_build_object('filas', count(*), 'sha256',
    encode(sha256(convert_to(coalesce(string_agg(encode(sha256(convert_to(to_jsonb(r)::text, 'UTF8')), 'hex'), '' ORDER BY r.id), ''), 'UTF8')), 'hex')) FROM public.pagos r),
  'detalle_pagos', (SELECT jsonb_build_object('filas', count(*), 'sha256',
    encode(sha256(convert_to(coalesce(string_agg(encode(sha256(convert_to(to_jsonb(r)::text, 'UTF8')), 'hex'), '' ORDER BY r.id), ''), 'UTF8')), 'hex')) FROM public.detalle_pagos r),
  'montos_por_cobrar', (SELECT jsonb_build_object('filas', count(*), 'sha256',
    encode(sha256(convert_to(coalesce(string_agg(encode(sha256(convert_to(to_jsonb(r)::text, 'UTF8')), 'hex'), '' ORDER BY r.id), ''), 'UTF8')), 'hex')) FROM public.montos_por_cobrar r),
  'ajustes_saldo_favor', (SELECT jsonb_build_object('filas', count(*), 'sha256',
    encode(sha256(convert_to(coalesce(string_agg(encode(sha256(convert_to(to_jsonb(r)::text, 'UTF8')), 'hex'), '' ORDER BY r.id), ''), 'UTF8')), 'hex')) FROM public.ajustes_saldo_favor r),
  'recibos_historicos', (SELECT jsonb_build_object('filas', count(*), 'sha256',
    encode(sha256(convert_to(coalesce(string_agg(encode(sha256(convert_to(to_jsonb(r)::text, 'UTF8')), 'hex'), '' ORDER BY r.id), ''), 'UTF8')), 'hex')) FROM public.recibos_historicos r),
  'ingresos_internos', (SELECT jsonb_build_object('filas', count(*), 'sha256',
    encode(sha256(convert_to(coalesce(string_agg(encode(sha256(convert_to(to_jsonb(r)::text, 'UTF8')), 'hex'), '' ORDER BY r.id), ''), 'UTF8')), 'hex')) FROM public.ingresos_internos r),
  'gastos', (SELECT jsonb_build_object('filas', count(*), 'sha256',
    encode(sha256(convert_to(coalesce(string_agg(encode(sha256(convert_to(to_jsonb(r)::text, 'UTF8')), 'hex'), '' ORDER BY r.id), ''), 'UTF8')), 'hex')) FROM public.gastos r),
  'movimientos_bancarios', (SELECT jsonb_build_object('filas', count(*), 'sha256',
    encode(sha256(convert_to(coalesce(string_agg(encode(sha256(convert_to(to_jsonb(r)::text, 'UTF8')), 'hex'), '' ORDER BY r.id), ''), 'UTF8')), 'hex')) FROM public.movimientos_bancarios r),
  'bancos_cuentas', (SELECT jsonb_build_object('filas', count(*), 'sha256',
    encode(sha256(convert_to(coalesce(string_agg(encode(sha256(convert_to(to_jsonb(r)::text, 'UTF8')), 'hex'), '' ORDER BY r.id), ''), 'UTF8')), 'hex')) FROM public.bancos_cuentas r),
  'caja_aperturas', (SELECT jsonb_build_object('filas', count(*), 'sha256',
    encode(sha256(convert_to(coalesce(string_agg(encode(sha256(convert_to(to_jsonb(r)::text, 'UTF8')), 'hex'), '' ORDER BY r.id), ''), 'UTF8')), 'hex')) FROM public.caja_aperturas r),
  'caja_ajustes', (SELECT jsonb_build_object('filas', count(*), 'sha256',
    encode(sha256(convert_to(coalesce(string_agg(encode(sha256(convert_to(to_jsonb(r)::text, 'UTF8')), 'hex'), '' ORDER BY r.id), ''), 'UTF8')), 'hex')) FROM public.caja_ajustes r),
  'recaudacion_abonos', (SELECT jsonb_build_object('filas', count(*), 'sha256',
    encode(sha256(convert_to(coalesce(string_agg(encode(sha256(convert_to(to_jsonb(r)::text, 'UTF8')), 'hex'), '' ORDER BY r.id), ''), 'UTF8')), 'hex')) FROM public.recaudacion_abonos r),
  'fin006_series_config', (SELECT jsonb_build_object('filas', count(*), 'sha256',
    encode(sha256(convert_to(coalesce(string_agg(encode(sha256(convert_to(to_jsonb(r)::text, 'UTF8')), 'hex'), '' ORDER BY r.id), ''), 'UTF8')), 'hex')) FROM fin006_privado.series_config r),
  'fin006_contadores', (SELECT jsonb_build_object('filas', count(*), 'sha256',
    encode(sha256(convert_to(coalesce(string_agg(encode(sha256(convert_to(to_jsonb(r)::text, 'UTF8')), 'hex'), '' ORDER BY r.ejercicio, r.serie), ''), 'UTF8')), 'hex')) FROM fin006_privado.contadores r),
  'fin006_documentos_emitidos', (SELECT jsonb_build_object('filas', count(*), 'sha256',
    encode(sha256(convert_to(coalesce(string_agg(encode(sha256(convert_to(to_jsonb(r)::text, 'UTF8')), 'hex'), '' ORDER BY r.id), ''), 'UTF8')), 'hex')) FROM fin006_privado.documentos_emitidos r)
) AS huellas_control;

-- 7. Secuencias técnicas y último RIB real observado (sin PII)
SELECT
  (SELECT concat(last_value, ':', is_called) FROM public.pagos_id_seq) AS pagos_id_seq,
  (SELECT concat(last_value, ':', is_called) FROM public.seq_codigo_transaccion) AS seq_codigo_transaccion,
  (SELECT p.id FROM public.pagos p ORDER BY p.id DESC LIMIT 1) AS ultimo_pago_id,
  (SELECT p.codigo_transaccion FROM public.pagos p ORDER BY p.id DESC LIMIT 1) AS ultimo_codigo_rib;

-- 8. Series y contadores documentales FIN-006
SELECT
  sc.id, sc.ejercicio, sc.serie, sc.version, sc.alcance,
  sc.prefijo, sc.separador, sc.incluir_ejercicio,
  sc.ancho_correlativo, sc.correlativo_inicial,
  sc.vigencia_desde, sc.vigencia_hasta,
  sc.estado, sc.politica_rectificacion, sc.es_propuesta_referencial,
  coalesce(ct.ultimo_correlativo, 0) AS ultimo_correlativo
FROM fin006_privado.series_config sc
LEFT JOIN fin006_privado.contadores ct
  ON ct.ejercicio = sc.ejercicio AND ct.serie = sc.serie
ORDER BY sc.ejercicio DESC, sc.serie ASC, sc.version DESC;

-- 9. Conteo agregado de documentos emitidos en FIN-006
SELECT
  ejercicio, serie, alcance_aplicado, estado,
  count(*) AS total_documentos,
  min(correlativo) AS min_correlativo,
  max(correlativo) AS max_correlativo
FROM fin006_privado.documentos_emitidos
GROUP BY ejercicio, serie, alcance_aplicado, estado
ORDER BY ejercicio DESC, serie ASC, estado ASC;

-- 10. Conteo agregado de pagos por año y tipo de titular (SIN PII)
SELECT
  extract(year FROM (p.fecha_pago AT TIME ZONE 'America/Lima'))::integer AS anio_lima,
  CASE
    WHEN p.socio_id IS NOT NULL AND p.inquilino_id IS NULL THEN 'SOCIO'
    WHEN p.inquilino_id IS NOT NULL AND p.socio_id IS NULL THEN 'INQUILINO'
    WHEN p.socio_id IS NOT NULL AND p.inquilino_id IS NOT NULL THEN 'AMBOS_ANOMALO'
    ELSE 'NINGUNO_ANOMALO'
  END AS tipo_titular,
  count(*) FILTER (WHERE p.deleted_at IS NULL) AS vigentes,
  count(*) FILTER (WHERE p.deleted_at IS NOT NULL) AS anulados
FROM public.pagos p
GROUP BY 1, 2
ORDER BY 1 DESC, 2 ASC;

ROLLBACK;
