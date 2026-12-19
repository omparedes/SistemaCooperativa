BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

CREATE SCHEMA fin003a2_privado;
REVOKE ALL ON SCHEMA fin003a2_privado FROM PUBLIC, anon, authenticated;
GRANT USAGE ON SCHEMA fin003a2_privado TO authenticated;
ALTER DEFAULT PRIVILEGES IN SCHEMA fin003a2_privado REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;

-- Cada escritura agrega una versión. Las tablas operativas se consultan únicamente.
CREATE TABLE fin003a2_privado.cierres (
  clave text NOT NULL,
  version integer NOT NULL CHECK (version > 0),
  mes integer NOT NULL CHECK (mes BETWEEN 1 AND 12),
  fuente text NOT NULL,
  moneda text NOT NULL CHECK (moneda IN ('PEN','USD')),
  alcance text NOT NULL,
  completo boolean NOT NULL,
  base_folios text CHECK (base_folios IN ('TODOS_LOS_FOLIOS','SOLO_INDIVIDUALES')),
  documento text NOT NULL,
  importe numeric(16,2) CHECK (importe >= 0),
  esperado integer CHECK (esperado >= 0),
  observacion text,
  evidencia text NOT NULL,
  actor uuid NOT NULL REFERENCES auth.users,
  registrado_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  PRIMARY KEY (clave, version)
);
CREATE TABLE fin003a2_privado.expedientes (
  grupo text NOT NULL,
  version integer NOT NULL CHECK (version > 0),
  ids bigint[] NOT NULL CHECK (cardinality(ids) >= 2),
  ids_activos bigint[] NOT NULL,
  pagos_observados jsonb NOT NULL CHECK (jsonb_typeof(pagos_observados)='array'),
  confianza text NOT NULL,
  estado text NOT NULL CHECK (estado IN ('PENDIENTE','DISTINTAS','COINCIDENCIA','POSIBLE_DUPLICIDAD',
    'CORROBORADA','APLICACION_SALDO','INSUFICIENTE')),
  observacion text NOT NULL,
  evidencia text,
  huella text NOT NULL,
  actor uuid NOT NULL REFERENCES auth.users,
  registrado_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  PRIMARY KEY (grupo, version)
);
ALTER TABLE fin003a2_privado.cierres ENABLE ROW LEVEL SECURITY;
ALTER TABLE fin003a2_privado.expedientes ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON ALL TABLES IN SCHEMA fin003a2_privado FROM PUBLIC, anon, authenticated;

CREATE FUNCTION fin003a2_privado.habilitado() RETURNS boolean
LANGUAGE sql STABLE SET search_path = '' AS $$ SELECT true $$;

CREATE FUNCTION fin003a2_privado.filas(p_mes integer)
RETURNS TABLE(fuente text, origen text, id bigint, fecha date, digitacion date, periodo text,
  estado text, naturaleza text, moneda text, importe numeric, diferencia text, referencia text)
LANGUAGE sql STABLE SET search_path = '' AS $$
  WITH limites AS (
    SELECT make_date(2026,coalesce(p_mes,1),1) AS desde,
      CASE WHEN p_mes IS NULL THEN DATE '2027-01-01'
        ELSE (make_date(2026,p_mes,1)+interval '1 month')::date END AS hasta
  ), historicos AS MATERIALIZED (
    SELECT d.id,d.fecha,(d.digitado_at AT TIME ZONE 'America/Lima')::date AS digitacion,
      to_char(d.periodo,'YYYY-MM') AS periodo,d.estado,d.clasificacion,d.moneda,d.importe,
      d.contraste,d.posible_faltante,d.datos->>'referencia' AS referencia,
      CASE WHEN d.clasificacion='TRASLADO_INTERNO' THEN 'TRASLADOS'
        WHEN d.tipo='INGRESO' THEN 'OTROS_INGRESOS' WHEN d.tipo='EGRESO' THEN 'EGRESOS' ELSE 'BANCO' END AS fuente,
      CASE WHEN d.contraste IS NOT NULL THEN fin002b_privado.vigencia(d) END AS vigencia
    FROM fin002b_privado.documentos d CROSS JOIN limites l WHERE d.fecha>=l.desde AND d.fecha<l.hasta
  )
  SELECT CASE WHEN r.regularizacion_tarjetas IS NULL THEN 'FISICOS' ELSE 'REGULARIZACIONES' END,
    'RECIBOS_HISTORICOS',r.id,r.fecha_recibo,(r.digitado_at AT TIME ZONE 'America/Lima')::date,
    r.regularizacion_tarjetas->>'periodo',r.estado,
    CASE WHEN r.regularizacion_tarjetas IS NULL THEN 'DOCUMENTAL' ELSE 'INFORMATIVA' END,'PEN',
    coalesce((r.regularizacion_tarjetas->>'importe_documental')::numeric,r.total_general),
    CASE WHEN r.estado='OBSERVADO' THEN 'OBSERVADO'
      WHEN r.estado='REGISTRADO_PENDIENTE' THEN 'PENDIENTE_REVISION'
      WHEN r.estado='CONCILIADO_EXISTENTE' AND (p.id IS NULL OR p.deleted_at IS NOT NULL) THEN 'VINCULO_PAGO_NO_VIGENTE'
      WHEN r.estado='CONCILIADO_EXISTENTE' AND p.monto_total IS DISTINCT FROM r.total_general
        THEN 'IMPORTE_FISICO_DISTINTO_DEL_PAGO' END,
    concat_ws('-',r.serie_fisica,r.numero_fisico)
  FROM public.recibos_historicos r CROSS JOIN limites l
  LEFT JOIN public.pagos p ON p.id=r.pago_erp_vinculado_id
  WHERE r.fecha_recibo>=l.desde AND r.fecha_recibo<l.hasta
  UNION ALL
  SELECT 'RIB','PAGOS',p.id,(p.fecha_pago AT TIME ZONE 'America/Lima')::date,
    (p.created_at AT TIME ZONE 'America/Lima')::date,NULL,
    CASE WHEN p.deleted_at IS NULL THEN 'VIGENTE' ELSE 'ANULADO' END,
    CASE WHEN p.monto_total=0 THEN 'SIN_ENTRADA_MONETARIA' ELSE 'MONETARIA' END,
    'PEN',p.monto_total,NULL,p.codigo_transaccion
  FROM public.pagos p CROSS JOIN limites l
  WHERE p.codigo_transaccion LIKE 'RIB-%' AND p.fecha_pago>=l.desde::timestamp AT TIME ZONE 'America/Lima'
    AND p.fecha_pago<l.hasta::timestamp AT TIME ZONE 'America/Lima'
  UNION ALL
  SELECT 'RIB','PAGOS',p.id,(p.fecha_pago AT TIME ZONE 'America/Lima')::date,
    (p.created_at AT TIME ZONE 'America/Lima')::date,NULL,
    CASE WHEN p.deleted_at IS NULL THEN 'VIGENTE' ELSE 'ANULADO' END,
    'APLICACION_SALDO','PEN',p.saldo_utilizado_snapshot,NULL,p.codigo_transaccion
  FROM public.pagos p CROSS JOIN limites l
  WHERE p.codigo_transaccion LIKE 'RIB-%' AND p.saldo_utilizado_snapshot>0
    AND p.fecha_pago>=l.desde::timestamp AT TIME ZONE 'America/Lima'
    AND p.fecha_pago<l.hasta::timestamp AT TIME ZONE 'America/Lima'
  UNION ALL
  SELECT 'ABONOS_TARJETA','RECAUDACION_ABONOS',r.id,(r.fecha AT TIME ZONE 'America/Lima')::date,
    NULL,NULL,CASE WHEN r.deleted_at IS NULL THEN 'VIGENTE' ELSE 'ANULADO' END,
    'ABONO_ERP','PEN',r.monto,NULL,NULL
  FROM public.recaudacion_abonos r CROSS JOIN limites l
  WHERE r.fecha>=l.desde::timestamp AT TIME ZONE 'America/Lima'
    AND r.fecha<l.hasta::timestamp AT TIME ZONE 'America/Lima'
  UNION ALL
  SELECT 'OTROS_INGRESOS','INGRESOS_INTERNOS',r.id,(r.fecha_ingreso AT TIME ZONE 'America/Lima')::date,
    NULL,NULL,CASE WHEN r.deleted_at IS NULL THEN 'VIGENTE' ELSE 'ANULADO' END,
    'MONETARIA','PEN',r.monto,NULL,NULL
  FROM public.ingresos_internos r CROSS JOIN limites l
  WHERE r.fecha_ingreso>=l.desde::timestamp AT TIME ZONE 'America/Lima'
    AND r.fecha_ingreso<l.hasta::timestamp AT TIME ZONE 'America/Lima'
  UNION ALL
  SELECT 'EGRESOS','GASTOS',g.id,g.fecha,NULL,NULL,CASE WHEN g.deleted_at IS NULL THEN 'VIGENTE' ELSE 'ANULADO' END,
    'MONETARIA','PEN',g.monto,NULL,g.comprobante_ref
  FROM public.gastos g CROSS JOIN limites l WHERE g.fecha>=l.desde AND g.fecha<l.hasta
  UNION ALL
  SELECT 'BANCO','MOVIMIENTOS_BANCARIOS',m.id,m.fecha_operacion,NULL,NULL,
    CASE WHEN m.deleted_at IS NULL THEN 'VIGENTE' ELSE 'ANULADO' END,
    'MOVIMIENTO_BANCARIO',b.moneda,m.monto,NULL,m.nro_operacion
  FROM public.movimientos_bancarios m JOIN public.bancos_cuentas b ON b.id=m.cuenta_id
  CROSS JOIN limites l WHERE m.fecha_operacion>=l.desde AND m.fecha_operacion<l.hasta
  UNION ALL
  SELECT d.fuente,'FIN002B',d.id,d.fecha,d.digitacion,d.periodo,d.estado,
    CASE WHEN d.clasificacion IN ('TRASLADO_INTERNO','RECAUDACION_DEPOSITADA') THEN d.clasificacion
      ELSE 'DOCUMENTAL' END,d.moneda,d.importe,
    CASE WHEN d.vigencia<>'VIGENTE' THEN 'CONTRASTE_'||d.vigencia
      WHEN d.posible_faltante THEN 'POSIBLE_FALTANTE'
      WHEN d.estado IN ('OBSERVADO','PENDIENTE') THEN d.estado END,
    d.referencia
  FROM historicos d
  UNION ALL
  SELECT d.fuente,'FIN002B',d.id,d.fecha,NULL,NULL,'CONTRASTE_'||d.vigencia,
    'REFERENCIAL',d.contraste->>'moneda',(d.contraste->>'importe')::numeric,NULL,d.contraste->>'referencia'
  FROM historicos d WHERE d.contraste IS NOT NULL
$$;

CREATE FUNCTION fin003a2_privado.panel()
RETURNS jsonb LANGUAGE sql STABLE SET search_path = '' AS $$
  WITH filas AS MATERIALIZED (SELECT * FROM fin003a2_privado.filas(NULL)),
  agregados AS (
    SELECT extract(month FROM f.fecha)::int AS mes,f.fuente,f.origen,f.naturaleza,f.estado,f.moneda,
      count(*) AS cantidad,sum(f.importe) AS importe,count(f.diferencia) AS diferencias
    FROM filas f GROUP BY 1,2,3,4,5,6
  ), fechas AS (
    SELECT f.fuente,f.origen,f.estado,date_trunc('month',f.fecha)::date AS mes_efectivo,
      date_trunc('month',f.digitacion)::date AS mes_digitacion,f.periodo,count(*) AS cantidad
    FROM filas f WHERE f.naturaleza<>'APLICACION_SALDO' AND (f.digitacion IS NOT NULL OR f.periodo IS NOT NULL)
    GROUP BY 1,2,3,4,5,6
  ), vigentes AS (
    SELECT DISTINCT ON (c.clave) c.* FROM fin003a2_privado.cierres c ORDER BY c.clave,c.version DESC
  ), metas AS MATERIALIZED (
    SELECT m.mes,m.talonario_id,t.codigo_talonario,m.cantidad_esperada,m.monto_cierre_referencia,
      m.fuente_confirmacion,m.confirmado_por,m.fecha_confirmacion,m.observacion
    FROM public.recibos_historicos_metas m
    LEFT JOIN public.recibos_historicos_talonarios t ON t.id=m.talonario_id
    WHERE m.anio=2026 AND m.mes IS NOT NULL
  ), por_talonario AS (
    SELECT extract(month FROM r.fecha_recibo)::int AS mes,r.talonario_id,count(*) AS folios
    FROM public.recibos_historicos r
    WHERE r.fecha_recibo>=DATE '2026-01-01' AND r.fecha_recibo<DATE '2027-01-01'
    GROUP BY 1,2
  ), metas_talonario AS (
    SELECT m.mes,count(*) AS talonarios,sum(m.cantidad_esperada) AS esperado,coalesce(sum(t.folios),0) AS folios
    FROM metas m LEFT JOIN por_talonario t USING (mes,talonario_id)
    WHERE m.talonario_id IS NOT NULL GROUP BY m.mes
  ), folios AS (
    SELECT extract(month FROM f.fecha)::int AS mes,
      count(*) AS total_folios,
      count(*) FILTER (WHERE f.fuente='FISICOS') AS folios_individuales,
      count(*) FILTER (WHERE f.fuente='REGULARIZACIONES') AS folios_regularizacion,
      count(*) FILTER (WHERE f.estado='BORRADOR') AS borradores,
      count(*) FILTER (WHERE f.estado='ANULADO') AS anulados,
      count(*) FILTER (WHERE f.estado NOT IN ('BORRADOR','ANULADO')) AS vigentes,
      count(*) FILTER (WHERE f.estado='CONCILIADO_EXISTENTE' AND f.diferencia IS NULL) AS conciliados_vigentes,
      count(*) FILTER (WHERE f.estado='RECONOCIDO_FALTANTE' OR
        (f.estado='CONCILIADO_EXISTENTE' AND f.diferencia IS NULL)) AS revisados_vigentes,
      count(*) FILTER (WHERE f.estado='CONCILIADO_EXISTENTE' AND f.diferencia IS NOT NULL) AS revisiones_desactualizadas,
      count(*) FILTER (WHERE f.estado IN ('REGISTRADO_PENDIENTE','OBSERVADO')) AS pendientes,
      sum(f.importe) FILTER (WHERE f.fuente='FISICOS' AND f.estado NOT IN ('ANULADO','BORRADOR')) AS importe_individual
    FROM filas f WHERE f.fuente IN ('FISICOS','REGULARIZACIONES') GROUP BY 1
  ), comparables AS (
    SELECT n.mes,coalesce(f.total_folios,0) AS total_folios,coalesce(f.folios_individuales,0) AS folios_individuales,
      coalesce(f.folios_regularizacion,0) AS folios_regularizacion,coalesce(f.borradores,0) AS borradores,
      coalesce(f.anulados,0) AS anulados,coalesce(f.vigentes,0) AS vigentes,coalesce(f.pendientes,0) AS pendientes,
      coalesce(f.conciliados_vigentes,0) AS conciliados_vigentes,coalesce(f.revisados_vigentes,0) AS revisados_vigentes,
      coalesce(f.revisiones_desactualizadas,0) AS revisiones_desactualizadas,
      coalesce(m.cantidad_esperada,g.esperado,i.esperado,t.esperado) AS esperado,
      CASE WHEN m.cantidad_esperada IS NOT NULL OR g.esperado IS NOT NULL THEN coalesce(f.total_folios,0)
        WHEN i.esperado IS NOT NULL THEN coalesce(f.folios_individuales,0) ELSE t.folios END AS folios_comparados,
      CASE WHEN m.cantidad_esperada IS NOT NULL THEN 'META_GLOBAL_TODOS'
        WHEN g.esperado IS NOT NULL THEN 'REFERENCIA_TODOS'
        WHEN i.esperado IS NOT NULL THEN 'REFERENCIA_INDIVIDUALES'
        WHEN t.esperado IS NOT NULL THEN 'TALONARIOS_CON_META' END AS meta_ambito,
      CASE WHEN m.cantidad_esperada IS NULL AND g.esperado IS NULL AND i.esperado IS NULL
        THEN t.talonarios END AS talonarios_meta,
      i.importe AS importe_cierre,
      CASE WHEN i.importe IS NOT NULL THEN i.importe-coalesce(f.importe_individual,0) END AS diferencia_importe,
      m.monto_cierre_referencia AS importe_legado_alcance_desconocido
    FROM generate_series(1,12) n(mes) LEFT JOIN folios f USING (mes)
    LEFT JOIN metas m ON m.mes=n.mes AND m.talonario_id IS NULL
    LEFT JOIN metas_talonario t ON t.mes=n.mes
    LEFT JOIN vigentes g ON g.mes=n.mes AND g.fuente='FISICOS' AND g.moneda='PEN'
      AND g.completo AND g.base_folios='TODOS_LOS_FOLIOS'
    LEFT JOIN vigentes i ON i.mes=n.mes AND i.fuente='FISICOS' AND i.moneda='PEN'
      AND i.completo AND i.base_folios='SOLO_INDIVIDUALES'
  ), meses AS (
    SELECT c.*,c.esperado-c.folios_comparados AS diferencia_cantidad,
      CASE WHEN c.esperado>0 THEN round(100.0*c.folios_comparados/c.esperado,1) END AS avance_digitacion,
      CASE WHEN c.vigentes>0 THEN round(100.0*c.revisados_vigentes/c.vigentes,1) END AS avance_revision
    FROM comparables c
  )
  SELECT jsonb_build_object('meses',(SELECT jsonb_agg(to_jsonb(m) ORDER BY m.mes) FROM meses m),
    'fuentes',coalesce((SELECT jsonb_agg(to_jsonb(a) ORDER BY a.mes,a.fuente,a.origen,a.estado) FROM agregados a),'[]'),
    'fechas',coalesce((SELECT jsonb_agg(to_jsonb(f) ORDER BY f.mes_efectivo,f.fuente,f.mes_digitacion) FROM fechas f),'[]'),
    'metas',coalesce((SELECT jsonb_agg(to_jsonb(m) ORDER BY m.mes) FROM metas m),'[]'),
    'referencias',coalesce((SELECT jsonb_agg(
      jsonb_build_object('mes',c.mes,'fuente',c.fuente,'moneda',c.moneda,'alcance',c.alcance,
        'documento',c.documento,'importe',c.importe,'esperado',c.esperado,'version',c.version,'base_folios',c.base_folios)
      ORDER BY c.mes,c.fuente,c.moneda) FROM vigentes c WHERE c.completo),'[]'))
$$;

CREATE FUNCTION fin003a2_privado.pago(p_id bigint)
RETURNS jsonb LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT jsonb_build_object(
    'id',p.id,'codigo',p.codigo_transaccion,
    'pagador',coalesce(nullif(trim(concat_ws(' ',s.nombres,s.apellidos)),''),
      nullif(trim(concat_ws(' ',i.nombres,i.apellidos)),'')),
    'identidad',CASE WHEN p.socio_id IS NOT NULL THEN 'SOC:'||p.socio_id
      WHEN p.inquilino_id IS NOT NULL THEN 'INQ:'||p.inquilino_id ELSE 'SIN_PERSONA' END,
    'puesto',pu.codigo_puesto,'metodo',p.metodo_pago,
    'origen',CASE WHEN p.codigo_transaccion LIKE 'RIB-%' THEN 'RIB'
      WHEN ind.migracion THEN 'MIGRACION_O_SALDO_INICIAL' ELSE 'OTRO' END,
    'fecha_efectiva',p.fecha_pago AT TIME ZONE 'America/Lima',
    'fecha_creacion',p.created_at AT TIME ZONE 'America/Lima',
    'anulado',p.deleted_at AT TIME ZONE 'America/Lima',
    'importe',p.monto_total,'saldo_aplicado',p.saldo_utilizado_snapshot,'excedente',p.excedente_generado_snapshot,
    'moneda','PEN','referencia',p.comprobante,'observacion',p.observacion,
    'referencia_comparable',CASE WHEN ind.referencia ~ '^[[:alnum:]]{5,}$' THEN ind.referencia END,
    'version_actual',p.version_actual,'migracion',ind.migracion,'folios',rh.folios,'lineas',d.lineas,
    'firma_aplicacion',d.firma,'versiones',v.eventos,'reversiones',rev.relaciones,
    'huella_pago',md5(to_jsonb(p)::text))
  FROM public.pagos p
  LEFT JOIN public.socios s ON s.id=p.socio_id
  LEFT JOIN public.inquilinos i ON i.id=p.inquilino_id
  LEFT JOIN public.puestos pu ON pu.id=p.puesto_id
  CROSS JOIN LATERAL (
    SELECT coalesce(p.observacion,'') ~* 'saldo[[:space:]]+inicial|migraci[oó]n'
        OR coalesce(p.codigo_transaccion,'') ~* '^(MIG-|SI-)' AS migracion,
      upper(regexp_replace(coalesce(p.comprobante,''),'[^[:alnum:]]','','g')) AS referencia
  ) ind
  LEFT JOIN LATERAL (
    SELECT jsonb_agg(jsonb_build_object('talonario',t.codigo_talonario,'serie',r.serie_fisica,
      'folio',r.numero_fisico,'fecha',r.fecha_recibo,'estado',r.estado,'version',r.version_actual) ORDER BY r.id) AS folios
    FROM public.recibos_historicos r JOIN public.recibos_historicos_talonarios t ON t.id=r.talonario_id
    WHERE r.pago_erp_vinculado_id=p.id
  ) rh ON true
  LEFT JOIN LATERAL (
    SELECT jsonb_agg(jsonb_build_object('id',dp.id,'monto_id',dp.monto_id,'concepto',c.nombre,
      'anio',mc.periodo_anio,'mes',mc.periodo_mes,'importe_aplicado',dp.monto_aplicado,
      'importe_deuda',mc.monto,'anulado',dp.deleted_at AT TIME ZONE 'America/Lima',
      'version_sustituta',dp.sustituido_por_version) ORDER BY dp.id) AS lineas,
      jsonb_agg(jsonb_build_array(dp.monto_id,dp.monto_aplicado) ORDER BY dp.monto_id,dp.monto_aplicado)
        FILTER (WHERE dp.deleted_at IS NULL AND dp.sustituido_por_version IS NULL AND dp.monto_id IS NOT NULL) AS firma
    FROM public.detalle_pagos dp LEFT JOIN public.montos_por_cobrar mc ON mc.id=dp.monto_id
    LEFT JOIN public.conceptos c ON c.id=mc.concepto_id WHERE dp.pago_id=p.id
  ) d ON true
  LEFT JOIN LATERAL (
    SELECT jsonb_agg(jsonb_build_object('version',h.version_numero,'evento',h.tipo_evento,
      'fecha',h.created_at AT TIME ZONE 'America/Lima') ORDER BY h.version_numero,h.id) AS eventos
    FROM public.pagos_historial_versiones h WHERE h.pago_id=p.id
  ) v ON true
  LEFT JOIN LATERAL (
    SELECT jsonb_agg(jsonb_build_object('codigo',q.codigo_transaccion,
      'anulado',q.deleted_at AT TIME ZONE 'America/Lima') ORDER BY q.id) AS relaciones
    FROM public.pagos q WHERE q.pago_revertido_id=p.id OR q.id=p.pago_revertido_id
  ) rev ON true
  WHERE p.id=p_id
$$;

-- FIN-003A.1 conserva su identificador mes-mínimo y su regla de agrupación.
CREATE FUNCTION fin003a2_privado.grupos(p_mes integer, p_grupo text DEFAULT NULL, p_pagina integer DEFAULT NULL)
RETURNS TABLE(grupo text, ids bigint[], confianza text, estado text, version integer, desactualizado boolean,
  huella text, pagos jsonb, motivo text, ids_activos bigint[], relacionados jsonb)
LANGUAGE sql STABLE SET search_path = '' AS $$
  WITH base AS (
    SELECT p.id,(p.fecha_pago AT TIME ZONE 'America/Lima')::date AS dia,p.monto_total,p.metodo_pago,
      CASE WHEN p.socio_id IS NOT NULL THEN 'SOC:'||p.socio_id
        WHEN p.inquilino_id IS NOT NULL THEN 'INQ:'||p.inquilino_id ELSE 'SIN_PERSONA' END AS pagador
    FROM public.pagos p WHERE p.deleted_at IS NULL
      AND p.fecha_pago>=TIMESTAMPTZ '2026-01-01 00:00:00-05'
      AND p.fecha_pago<TIMESTAMPTZ '2027-01-01 00:00:00-05'
  ), actuales AS MATERIALIZED (
    SELECT to_char(b.dia,'YYYY-MM')||'-'||min(b.id) AS grupo,array_agg(b.id ORDER BY b.id) AS ids
    FROM base b GROUP BY b.dia,b.pagador,b.monto_total,b.metodo_pago HAVING count(*)>1
  ), guardados AS MATERIALIZED (
    SELECT DISTINCT ON (e.grupo) e.grupo,e.ids,e.version,e.estado,e.huella,e.confianza
    FROM fin003a2_privado.expedientes e
    ORDER BY e.grupo,e.version DESC
  ), miembros AS MATERIALIZED (
    SELECT coalesce(a.grupo,g.grupo) AS grupo,
      ARRAY(SELECT DISTINCT u.id FROM unnest(coalesce(a.ids,'{}')||coalesce(g.ids,'{}')) u(id) ORDER BY u.id) AS ids,
      a.ids AS activos,g.version,g.estado,g.huella AS huella_anterior,g.confianza AS confianza_anterior
    FROM actuales a FULL JOIN guardados g USING (grupo)
    WHERE (p_grupo IS NULL OR coalesce(a.grupo,g.grupo)=p_grupo)
      AND (p_mes IS NULL OR substring(coalesce(a.grupo,g.grupo),6,2)::int=p_mes)
    ORDER BY CASE WHEN substring(coalesce(a.grupo,g.grupo),6,2)='06' THEN 0 ELSE 1 END,coalesce(a.grupo,g.grupo)
    LIMIT CASE WHEN p_pagina IS NOT NULL THEN 26 END OFFSET coalesce(p_pagina,0)
  ), detalles AS MATERIALIZED (
    SELECT m.grupo,j.id,j.id=ANY(m.activos) AS actual,
      coalesce(fin003a2_privado.pago(j.id),jsonb_build_object('id',j.id,'ausente',true)) AS pago
    FROM miembros m CROSS JOIN LATERAL unnest(m.ids) j(id)
  ), calificacion AS (
    SELECT d.grupo,jsonb_agg(d.pago ORDER BY d.id) AS pagos,
      count(*) FILTER (WHERE d.actual) AS vigentes,
      count(d.pago->>'referencia_comparable') FILTER (WHERE d.actual) AS con_ref,
      count(DISTINCT d.pago->>'referencia_comparable') FILTER (WHERE d.actual) AS refs,
      count(d.pago->>'firma_aplicacion') FILTER (WHERE d.actual) AS con_detalle,
      count(DISTINCT d.pago->>'firma_aplicacion') FILTER (WHERE d.actual) AS firmas,
      bool_or(d.pago->>'identidad'='SIN_PERSONA') FILTER (WHERE d.actual) AS sin_persona,
      bool_or((d.pago->>'migracion')::boolean OR d.pago->>'saldo_aplicado' IS NULL)
        FILTER (WHERE d.actual) AS cautela
    FROM detalles d GROUP BY d.grupo
  ), resultado AS (
    SELECT m.grupo,m.ids,coalesce(m.activos,ARRAY[]::bigint[]) AS ids_activos,
      m.version,coalesce(m.estado,'PENDIENTE') AS estado,c.pagos,
      md5(jsonb_build_array(m.activos,c.pagos)::text) AS huella,m.huella_anterior,
      CASE WHEN c.vigentes=0 THEN m.confianza_anterior
        WHEN c.sin_persona OR c.con_detalle=0 THEN 'INDETERMINADA'
        WHEN c.con_ref=c.vigentes AND c.refs=1 AND c.con_detalle=c.vigentes AND c.firmas=1
          AND NOT c.cautela THEN 'ALTA_PRIORIDAD_DOCUMENTAL'
        WHEN (c.refs=1 AND c.con_ref>1) OR (c.firmas=1 AND c.con_detalle>1) THEN 'MEDIA'
        ELSE 'BAJA' END AS confianza,
      concat_ws(' · ', CASE WHEN c.vigentes=0 THEN 'La agrupación original ya no está vigente' END,
        CASE WHEN c.sin_persona THEN 'Pagador indeterminado' END,
        CASE WHEN c.con_ref<c.vigentes THEN 'Referencia ausente o genérica' END,
        CASE WHEN c.refs>1 THEN 'Referencias distintas' END,
        CASE WHEN c.con_detalle<c.vigentes THEN 'Sin aplicación identificable en uno o más pagos' END,
        CASE WHEN c.firmas>1 THEN 'Obligaciones distintas' END,
        CASE WHEN c.cautela THEN 'Migración o saldo aplicado no determinado en uno o más pagos' END) AS motivo
    FROM miembros m JOIN calificacion c USING (grupo)
  )
  SELECT r.grupo,r.ids,r.confianza,r.estado,coalesce(r.version,0),
    r.version IS NOT NULL AND r.huella IS DISTINCT FROM r.huella_anterior,r.huella,r.pagos,r.motivo,r.ids_activos,
    coalesce((
      SELECT jsonb_agg(jsonb_build_object('grupo',x.grupo,'vigente',x.vigente,
        'version',x.version,'pagos_compartidos',x.compartidos) ORDER BY x.grupo)
      FROM (
        SELECT coalesce(a.grupo,g.grupo) AS grupo,a.grupo IS NOT NULL AS vigente,coalesce(g.version,0) AS version,
          ARRAY(SELECT j.id FROM unnest(r.ids) j(id) WHERE j.id=ANY(coalesce(a.ids,'{}')||coalesce(g.ids,'{}'))) AS compartidos
        FROM actuales a FULL JOIN guardados g USING (grupo)
        WHERE coalesce(a.grupo,g.grupo)<>r.grupo AND (
          (g.ids IS NOT NULL AND r.ids && g.ids) OR (r.version IS NOT NULL AND r.ids && a.ids)
        )
      ) x
    ),'[]')
  FROM resultado r
$$;

CREATE FUNCTION fin003a2_privado.atender(p_accion text, p_datos jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
SET timezone = 'UTC' AS $$
DECLARE
  v_mes integer;
  v_offset integer;
  v_fuente text;
  v_estado text;
  v_grupo text;
  v_clave text;
  v_version integer;
  v_pagina_grupos integer;
  v_esperado integer;
  v_importe numeric;
  v_moneda text;
  v_alcance text;
  v_completo boolean;
  v_base_folios text;
  v_documento text;
  v_evidencia text;
  v_observacion text;
  v_datos record;
  v_resultado jsonb;
BEGIN
  IF auth.uid() IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.perfiles p WHERE p.id=auth.uid() AND p.activo AND p.rol::text='Administrador'
  ) THEN
    RAISE EXCEPTION 'Acceso reservado a Administración.' USING ERRCODE='42501';
  END IF;
  IF NOT fin003a2_privado.habilitado() THEN
    RAISE EXCEPTION 'Conciliación Histórica no disponible.' USING ERRCODE='55000';
  END IF;
  IF jsonb_typeof(p_datos) IS DISTINCT FROM 'object' OR pg_column_size(p_datos)>16000 THEN
    RAISE EXCEPTION 'Solicitud inválida.' USING ERRCODE='22023';
  END IF;
  v_mes := (p_datos->>'mes')::integer;
  v_offset := coalesce((p_datos->>'offset')::integer,0);
  v_fuente := nullif(btrim(p_datos->>'fuente'),'');
  v_estado := nullif(btrim(p_datos->>'estado'),'');
  v_grupo := p_datos->>'grupo';
  v_clave := p_datos->>'clave';
  v_observacion := nullif(btrim(p_datos->>'observacion'),'');
  v_evidencia := nullif(btrim(p_datos->>'evidencia'),'');
  IF v_mes NOT BETWEEN 1 AND 12 OR v_offset NOT BETWEEN 0 AND 100000 OR
     length(v_evidencia)>1000 OR length(v_observacion)>2000 THEN
    RAISE EXCEPTION 'Mes, página o longitud de texto fuera del rango permitido.' USING ERRCODE='22023';
  END IF;

  CASE p_accion
  WHEN 'panel' THEN
    RETURN fin003a2_privado.panel();
  WHEN 'diferencias' THEN
    SELECT coalesce(jsonb_agg(to_jsonb(q) ORDER BY q.fecha,q.origen,q.id),'[]') INTO v_resultado
    FROM (
      SELECT f.* FROM fin003a2_privado.filas(v_mes) f
      WHERE f.diferencia IS NOT NULL AND (v_fuente IS NULL OR f.fuente=v_fuente)
        AND (v_estado IS NULL OR f.estado=v_estado)
      ORDER BY f.fecha,f.origen,f.id LIMIT 26 OFFSET v_offset
    ) q;
  WHEN 'cierres' THEN
    SELECT coalesce(jsonb_agg(to_jsonb(q) ORDER BY q.mes,q.fuente,q.clave),'[]') INTO v_resultado
    FROM (
      SELECT DISTINCT ON (c.mes,c.fuente,c.clave) c.*
      FROM fin003a2_privado.cierres c
      WHERE (v_mes IS NULL OR c.mes=v_mes) AND (v_fuente IS NULL OR c.fuente=v_fuente)
      ORDER BY c.mes,c.fuente,c.clave,c.version DESC LIMIT 26 OFFSET v_offset
    ) q;
  WHEN 'historial_cierre' THEN
    SELECT coalesce(jsonb_agg(to_jsonb(q) ORDER BY q.version DESC),'[]') INTO v_resultado
    FROM (SELECT * FROM fin003a2_privado.cierres c WHERE c.clave=v_clave
      ORDER BY c.version DESC LIMIT 26 OFFSET v_offset) q;
  WHEN 'guardar_cierre' THEN
    v_moneda := p_datos->>'moneda';
    v_alcance := nullif(btrim(p_datos->>'alcance'),'');
    v_documento := nullif(btrim(p_datos->>'documento'),'');
    v_completo := (p_datos->>'completo')::boolean;
    v_base_folios := nullif(p_datos->>'base_folios','');
    v_importe := (p_datos->>'importe')::numeric;
    v_esperado := (p_datos->>'esperado')::integer;
    IF v_mes IS NULL OR v_fuente IS NULL OR v_fuente NOT IN
      ('FISICOS','RIB','ABONOS_TARJETA','REGULARIZACIONES','OTROS_INGRESOS','EGRESOS','BANCO','TRASLADOS')
      OR v_moneda IS NULL OR v_moneda NOT IN ('PEN','USD') OR v_completo IS NULL
      OR coalesce(length(v_alcance),0) NOT BETWEEN 3 AND 160
      OR coalesce(length(v_documento),0) NOT BETWEEN 3 AND 220
      OR coalesce(length(v_evidencia),0)<3
      OR (v_importe IS NOT NULL AND (v_importe<0 OR v_importe>=100000000000000 OR round(v_importe,2)<>v_importe))
      OR v_esperado<0
      OR (v_base_folios IS NOT NULL AND (v_base_folios NOT IN ('TODOS_LOS_FOLIOS','SOLO_INDIVIDUALES')
        OR v_fuente<>'FISICOS' OR NOT v_completo)) THEN
      RAISE EXCEPTION 'Complete el alcance, la fuente y la evidencia. Los valores conocidos deben ser válidos.'
        USING ERRCODE='22023';
    END IF;
    v_clave := jsonb_build_array(v_mes,v_fuente,v_moneda,v_completo,v_base_folios,
      CASE WHEN NOT v_completo THEN fin002b_privado.normalizar(v_alcance) END)::text;
    IF p_datos->>'clave' IS NOT NULL AND p_datos->>'clave'<>v_clave THEN
      RAISE EXCEPTION 'El período, la fuente, la moneda y la identidad del alcance son fijos por referencia.' USING ERRCODE='22023';
    END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended('fin003a2:cierre:'||v_clave,0));
    SELECT coalesce(max(c.version),0) INTO v_version FROM fin003a2_privado.cierres c WHERE c.clave=v_clave;
    IF v_version IS DISTINCT FROM (p_datos->>'version')::integer THEN
      RAISE EXCEPTION 'La referencia ya existe o cambió. Vuelva a cargarla.' USING ERRCODE='40001';
    END IF;
    INSERT INTO fin003a2_privado.cierres (clave,version,mes,fuente,moneda,alcance,completo,base_folios,documento,importe,
      esperado,observacion,evidencia,actor)
    VALUES (v_clave,v_version+1,v_mes,v_fuente,v_moneda,v_alcance,v_completo,v_base_folios,v_documento,v_importe,
      v_esperado,v_observacion,v_evidencia,auth.uid())
    RETURNING to_jsonb(cierres) INTO v_resultado;
  WHEN 'grupos' THEN
    IF v_estado IS NULL AND nullif(p_datos->>'confianza','') IS NULL AND nullif(btrim(p_datos->>'pagador'),'') IS NULL
      AND nullif(btrim(p_datos->>'puesto'),'') IS NULL AND nullif(btrim(p_datos->>'metodo'),'') IS NULL
      AND nullif(p_datos->>'origen','') IS NULL THEN
      v_pagina_grupos := v_offset;
    END IF;
    SELECT coalesce(jsonb_agg(to_jsonb(q) ORDER BY q.prioridad,q.grupo),'[]') INTO v_resultado
    FROM (
      SELECT g.grupo,g.confianza,g.estado,g.version,g.desactualizado,cardinality(g.ids) AS cantidad,g.motivo,
        cardinality(g.ids_activos)>0 AS agrupacion_vigente,g.relacionados,
        CASE WHEN substring(g.grupo,6,2)='06' THEN 0 ELSE 1 END AS prioridad
      FROM fin003a2_privado.grupos(v_mes,NULL,v_pagina_grupos) g
      WHERE (v_estado IS NULL OR g.estado=v_estado)
        AND (nullif(p_datos->>'confianza','') IS NULL OR g.confianza=p_datos->>'confianza')
        AND EXISTS (
          SELECT 1 FROM jsonb_array_elements(g.pagos) p
          WHERE (nullif(btrim(p_datos->>'pagador'),'') IS NULL OR
            strpos(lower(coalesce(p->>'pagador','')),lower(btrim(p_datos->>'pagador')))>0)
            AND (nullif(btrim(p_datos->>'puesto'),'') IS NULL OR
              strpos(lower(coalesce(p->>'puesto','')),lower(btrim(p_datos->>'puesto')))>0)
            AND (nullif(btrim(p_datos->>'metodo'),'') IS NULL OR lower(p->>'metodo')=lower(btrim(p_datos->>'metodo')))
            AND (nullif(p_datos->>'origen','') IS NULL OR p->>'origen'=p_datos->>'origen')
        )
      ORDER BY prioridad,g.grupo LIMIT 26 OFFSET CASE WHEN v_pagina_grupos IS NULL THEN v_offset ELSE 0 END
    ) q;
  WHEN 'expediente', 'guardar_expediente' THEN
    IF v_grupo IS NULL OR v_grupo !~ '^2026-(0[1-9]|1[0-2])-[0-9]+$' THEN
      RAISE EXCEPTION 'Expediente inválido.' USING ERRCODE='22023';
    END IF;
    IF p_accion='guardar_expediente' THEN
      IF v_estado IS NULL OR v_estado NOT IN ('PENDIENTE','DISTINTAS','COINCIDENCIA','POSIBLE_DUPLICIDAD',
        'CORROBORADA','APLICACION_SALDO','INSUFICIENTE') OR coalesce(length(v_observacion),0)<5
        OR (v_estado='CORROBORADA' AND coalesce(length(v_evidencia),0)<5) THEN
        RAISE EXCEPTION 'Indique el resultado y la observación. Para corroborar, indique la evidencia.'
          USING ERRCODE='22023';
      END IF;
      PERFORM pg_advisory_xact_lock(hashtextextended('fin003a2:expediente:'||v_grupo,0));
    END IF;
    SELECT * INTO v_datos FROM fin003a2_privado.grupos(substring(v_grupo,6,2)::int,v_grupo);
    IF NOT FOUND THEN
      RAISE EXCEPTION 'El expediente ya no está disponible. Actualice la lista.' USING ERRCODE='P0002';
    END IF;
    IF p_accion='guardar_expediente' THEN
      IF v_datos.version IS DISTINCT FROM (p_datos->>'version')::integer OR
        v_datos.huella IS DISTINCT FROM p_datos->>'huella' THEN
        RAISE EXCEPTION 'El expediente o sus pagos cambiaron. Vuelva a abrirlo.' USING ERRCODE='40001';
      END IF;
      INSERT INTO fin003a2_privado.expedientes (grupo,version,ids,ids_activos,pagos_observados,
        confianza,estado,observacion,evidencia,huella,actor)
      VALUES (v_grupo,v_datos.version+1,v_datos.ids,v_datos.ids_activos,v_datos.pagos,v_datos.confianza,v_estado,v_observacion,
        v_evidencia,v_datos.huella,auth.uid());
      v_datos.version := v_datos.version+1;
      v_datos.estado := v_estado;
      v_datos.desactualizado := false;
    END IF;
    SELECT to_jsonb(v_datos)||jsonb_build_object('agrupacion_vigente',cardinality(v_datos.ids_activos)>0,'historial',
      coalesce(jsonb_agg(to_jsonb(h)-ARRAY['huella','grupo'] ORDER BY h.version DESC),'[]'))
    INTO v_resultado FROM (
      SELECT * FROM fin003a2_privado.expedientes e WHERE e.grupo=v_grupo ORDER BY e.version DESC LIMIT 26 OFFSET v_offset
    ) h;
  ELSE
    RAISE EXCEPTION 'Acción inválida.' USING ERRCODE='22023';
  END CASE;
  RETURN v_resultado;
END
$$;

REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA fin003a2_privado FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION fin003a2_privado.atender(text,jsonb) TO authenticated;

CREATE FUNCTION public.rpc_conciliacion_historica(p_accion text,p_datos jsonb DEFAULT '{}')
RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path = '' AS $$
  SELECT fin003a2_privado.atender(p_accion,p_datos)
$$;
REVOKE ALL ON FUNCTION public.rpc_conciliacion_historica(text,jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_conciliacion_historica(text,jsonb) TO authenticated;

CREATE OR REPLACE FUNCTION public.rpc_capacidades_sistema()
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $function$
  SELECT jsonb_build_object(
    'caja_estabilizada', (to_regprocedure('public.rpc_procesar_pago(bigint,bigint,bigint,numeric,text,text,text,uuid,jsonb,numeric,timestamptz,uuid,numeric,boolean)') IS NOT NULL),
    'ajustes_saldo',     (to_regprocedure('public.rpc_listar_ajustes_saldo(text,bigint)') IS NOT NULL AND to_regprocedure('public.rpc_ajustar_saldo_favor(text,bigint,numeric,text,text,bigint,bigint,timestamptz,uuid)') IS NOT NULL),
    'gestion_recibos',   (to_regprocedure('public.rpc_buscar_recibos(text,text,text,date,date,text,text,bigint,text,integer)') IS NOT NULL AND to_regprocedure('public.rpc_corregir_recibo_emitido(bigint,timestamptz,text,text,boolean,text,text,timestamptz,uuid,date)') IS NOT NULL),
    'operaciones_historicas', to_regprocedure('public.rpc_hd_catalogos()') IS NOT NULL,
    'regularizacion_tarjetas', public.fn_rh_regularizacion_habilitada(),
    'recibos_historicos',(to_regprocedure('public.rpc_rh_registrar_recibo(bigint,text,date,text,bigint,bigint,text,text,bigint,jsonb,text,date,text,text,boolean,text,text,uuid)') IS NOT NULL),
    'conciliacion_historica', fin003a2_privado.habilitado() AND EXISTS (
      SELECT 1 FROM public.perfiles p WHERE p.id=auth.uid() AND p.activo AND p.rol::text='Administrador')
  );
$function$;

NOTIFY pgrst, 'reload schema';
COMMIT;
