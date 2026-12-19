-- FIN-003A.1. Ejecutar fuera del Data API con autorización de lectura.
-- Para psql: BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY; SET LOCAL statement_timeout='45s';
-- ejecutar esta sentencia y terminar con ROLLBACK. Una sentencia tiene una sola instantánea.
-- La salida contiene referencias privadas. No versionar ni publicar sus resultados.
WITH base AS MATERIALIZED (
  SELECT p.*, (p.fecha_pago AT TIME ZONE 'America/Lima')::date AS dia,
    (p.created_at AT TIME ZONE 'America/Lima') AS creado_lima,
    CASE WHEN p.socio_id IS NOT NULL THEN 'SOC:' || p.socio_id
         WHEN p.inquilino_id IS NOT NULL THEN 'INQ:' || p.inquilino_id
         ELSE 'SIN_PERSONA' END AS pagador_ref
  FROM public.pagos p
  WHERE p.deleted_at IS NULL
    AND p.fecha_pago >= TIMESTAMPTZ '2026-01-01 00:00:00-05'
    AND p.fecha_pago < TIMESTAMPTZ '2027-01-01 00:00:00-05'
), grupos AS (
  SELECT dia, pagador_ref, monto_total, metodo_pago, count(*) AS repeticiones, min(id) AS primer_pago
  FROM base
  GROUP BY dia, pagador_ref, monto_total, metodo_pago
  HAVING count(*) > 1
), seleccion AS (
  SELECT p.*, g.repeticiones,
    to_char(g.dia, 'YYYY-MM') || '-' || g.primer_pago::text AS grupo,
    CASE WHEN extract(month FROM g.dia)=6 THEN 1
         WHEN extract(month FROM g.dia)<6 THEN 2 ELSE 3 END AS prioridad_periodo
  FROM grupos g JOIN base p ON p.dia=g.dia AND p.pagador_ref=g.pagador_ref
    AND p.monto_total IS NOT DISTINCT FROM g.monto_total AND p.metodo_pago IS NOT DISTINCT FROM g.metodo_pago
), evidencia AS (
  SELECT p.grupo, p.prioridad_periodo, to_char(p.dia,'YYYY-MM') AS mes, p.repeticiones,
    p.id AS pago_id, p.pagador_ref,
    coalesce(nullif(trim(concat_ws(' ',s.nombres,s.apellidos)),''),
             nullif(trim(concat_ws(' ',i.nombres,i.apellidos)),'')) AS pagador,
    pu.codigo_puesto AS puesto, p.fecha_pago AT TIME ZONE 'America/Lima' AS fecha_efectiva_lima,
    p.creado_lima AS fecha_creacion_lima, p.codigo_transaccion, p.metodo_pago, p.monto_total,
    CASE WHEN p.metodo_pago='Transferencia' THEN nullif(trim(p.comprobante),'') END AS referencia_bancaria,
    CASE WHEN p.metodo_pago IS DISTINCT FROM 'Transferencia' THEN nullif(trim(p.comprobante),'') END AS comprobante_registrado,
    rh.folios AS folios_fisicos_vinculados,
    p.observacion, p.version_actual, p.pago_revertido_id, v.eventos AS versiones,
    rev.reversiones AS pagos_relacionados,
    d.activos AS lineas_activas, d.sustituidos AS lineas_sustituidas, d.anulados AS lineas_anuladas,
    d.aplicado AS monto_aplicado_activo, coalesce(d.parcial,false) AS posible_aplicacion_parcial,
    d.lineas AS conceptos_periodos,
    p.saldo_utilizado_snapshot AS saldo_aplicado_snapshot,
    p.excedente_generado_snapshot AS excedente_snapshot,
    CASE WHEN p.monto_total=0 AND p.saldo_utilizado_snapshot>0 THEN 'APLICACION_SALDO'
         WHEN p.monto_total>0 AND p.saldo_utilizado_snapshot>0 THEN 'MONETARIO_Y_SALDO'
         WHEN p.monto_total>0 AND p.saldo_utilizado_snapshot=0 THEN 'MONETARIO_CON_SNAPSHOT_CERO'
         WHEN p.monto_total>0 AND p.saldo_utilizado_snapshot IS NULL THEN 'MONETARIO_APLICACION_SALDO_INDETERMINADA'
         ELSE 'INDETERMINADO' END AS naturaleza_indiciaria,
    coalesce(p.observacion,'') ~* 'saldo[[:space:]]+inicial|migraci[oó]n'
      OR coalesce(p.codigo_transaccion,'') ~* '^(MIG-|SI-)' AS posible_migracion_o_saldo_inicial,
    CASE WHEN upper(regexp_replace(coalesce(p.comprobante,''),'[^[:alnum:]]','','g')) ~ '^[[:alnum:]]{5,}$'
         THEN upper(regexp_replace(p.comprobante,'[^[:alnum:]]','','g')) END AS referencia_comparable,
    d.firma_aplicacion
  FROM seleccion p
  LEFT JOIN public.socios s ON s.id=p.socio_id
  LEFT JOIN public.inquilinos i ON i.id=p.inquilino_id
  LEFT JOIN public.puestos pu ON pu.id=p.puesto_id
  LEFT JOIN LATERAL (
    SELECT jsonb_agg(jsonb_build_object('talonario',t.codigo_talonario,'serie',r.serie_fisica,
      'folio',r.numero_fisico,'fecha',r.fecha_recibo,'estado',r.estado) ORDER BY r.id) AS folios
    FROM public.recibos_historicos r JOIN public.recibos_historicos_talonarios t ON t.id=r.talonario_id
    WHERE r.pago_erp_vinculado_id=p.id
  ) rh ON true
  LEFT JOIN LATERAL (
    SELECT count(*) FILTER (WHERE dp.deleted_at IS NULL AND dp.sustituido_por_version IS NULL) AS activos,
           count(*) FILTER (WHERE dp.sustituido_por_version IS NOT NULL) AS sustituidos,
           count(*) FILTER (WHERE dp.deleted_at IS NOT NULL) AS anulados,
           sum(dp.monto_aplicado) FILTER (WHERE dp.deleted_at IS NULL AND dp.sustituido_por_version IS NULL) AS aplicado,
           bool_or(dp.monto_aplicado<mc.monto) FILTER (WHERE dp.deleted_at IS NULL AND dp.sustituido_por_version IS NULL) AS parcial,
           jsonb_agg(jsonb_build_object('monto_id',dp.monto_id,'concepto',c.nombre,'anio',mc.periodo_anio,
             'mes',mc.periodo_mes,'importe_aplicado',dp.monto_aplicado,'importe_deuda',mc.monto,
             'detalle_anulado',dp.deleted_at IS NOT NULL,'version_sustituta',dp.sustituido_por_version) ORDER BY dp.id) AS lineas,
           jsonb_agg(jsonb_build_array(dp.monto_id,dp.monto_aplicado) ORDER BY dp.monto_id,dp.monto_aplicado)
             FILTER (WHERE dp.deleted_at IS NULL AND dp.sustituido_por_version IS NULL AND dp.monto_id IS NOT NULL) AS firma_aplicacion
    FROM public.detalle_pagos dp
    LEFT JOIN public.montos_por_cobrar mc ON mc.id=dp.monto_id
    LEFT JOIN public.conceptos c ON c.id=mc.concepto_id WHERE dp.pago_id=p.id
  ) d ON true
  LEFT JOIN LATERAL (
    SELECT jsonb_agg(jsonb_build_object('version',h.version_numero,'tipo',h.tipo_evento,
      'fecha_lima',h.created_at AT TIME ZONE 'America/Lima') ORDER BY h.version_numero,h.id) AS eventos
    FROM public.pagos_historial_versiones h WHERE h.pago_id=p.id
  ) v ON true
  LEFT JOIN LATERAL (
    SELECT jsonb_agg(jsonb_build_object('codigo',q.codigo_transaccion,
      'vigente',q.deleted_at IS NULL,'anulado_lima',q.deleted_at AT TIME ZONE 'America/Lima') ORDER BY q.id) AS reversiones
    FROM public.pagos q WHERE q.pago_revertido_id=p.id OR q.id=p.pago_revertido_id
  ) rev ON true
), clasificacion AS (
  SELECT grupo,
    CASE WHEN bool_or(pagador_ref='SIN_PERSONA') OR bool_and(lineas_activas=0) THEN 'INDETERMINADA'
         WHEN count(referencia_comparable)=count(*) AND count(DISTINCT referencia_comparable)=1
          AND count(firma_aplicacion)=count(*) AND count(DISTINCT firma_aplicacion)=1
          AND NOT bool_or(posible_migracion_o_saldo_inicial OR saldo_aplicado_snapshot IS NULL)
         THEN 'ALTA_PRIORIDAD_DOCUMENTAL'
         WHEN (count(DISTINCT referencia_comparable)=1 AND count(referencia_comparable)>1)
           OR (count(DISTINCT firma_aplicacion)=1 AND count(firma_aplicacion)>1)
         THEN 'MEDIA'
         ELSE 'BAJA' END AS confianza_indiciaria,
    concat_ws('; ',
      CASE WHEN bool_or(pagador_ref='SIN_PERSONA') THEN 'Sin pagador identificado' END,
      CASE WHEN count(referencia_comparable)<count(*) THEN 'Referencia ausente o genérica' END,
      CASE WHEN count(DISTINCT referencia_comparable)>1 THEN 'Referencias distintas' END,
      CASE WHEN bool_or(lineas_activas=0) THEN 'Falta detalle activo' END,
      CASE WHEN count(DISTINCT firma_aplicacion)>1 THEN 'Aplicaciones distintas' END,
      CASE WHEN bool_or(lineas_activas>1 OR posible_aplicacion_parcial) THEN 'Pago agrupado o posible parcial' END,
      CASE WHEN bool_or(posible_migracion_o_saldo_inicial) THEN 'Indicio de migración o saldo inicial' END,
      CASE WHEN bool_or(saldo_aplicado_snapshot IS NULL) THEN 'Aplicación de saldo no determinada' END,
      CASE WHEN bool_or(versiones IS NOT NULL OR pagos_relacionados IS NOT NULL) THEN 'Revisar versiones o reversión' END
    ) AS motivos_revision
  FROM evidencia GROUP BY grupo
)
SELECT current_setting('transaction_read_only') AS solo_lectura, statement_timestamp() AS corte_utc,
       e.grupo,e.prioridad_periodo,e.mes,e.repeticiones,c.confianza_indiciaria,c.motivos_revision,
       to_jsonb(e) - ARRAY['grupo','prioridad_periodo','mes','repeticiones','firma_aplicacion','referencia_comparable'] AS pago
FROM evidencia e JOIN clasificacion c USING (grupo)
ORDER BY e.prioridad_periodo,e.mes,e.grupo,e.fecha_efectiva_lima,e.pago_id;
