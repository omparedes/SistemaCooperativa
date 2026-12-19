BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE SCHEMA fin002b_privado;
REVOKE ALL ON SCHEMA fin002b_privado FROM PUBLIC, anon, authenticated;
GRANT USAGE ON SCHEMA fin002b_privado TO authenticated;

CREATE TABLE fin002b_privado.documentos (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  tipo text NOT NULL CHECK (tipo IN ('INGRESO','EGRESO','BANCO')),
  fecha date NOT NULL CHECK (fecha >= DATE '2026-01-01' AND fecha < DATE '2027-01-01'),
  periodo date NOT NULL CHECK (extract(day FROM periodo)=1 AND extract(year FROM periodo)=2026),
  importe numeric(14,2) NOT NULL CHECK (importe>0),
  moneda text NOT NULL CHECK (moneda IN ('PEN','USD')),
  concepto_id bigint REFERENCES public.conceptos,
  categoria_id bigint REFERENCES public.categorias_gasto,
  cuenta_id bigint REFERENCES public.bancos_cuentas,
  cuenta_destino_id bigint REFERENCES public.bancos_cuentas,
  clasificacion text NOT NULL,
  descripcion text NOT NULL CHECK (length(descripcion) BETWEEN 3 AND 280),
  fuente text NOT NULL CHECK (length(fuente) BETWEEN 3 AND 220),
  datos jsonb NOT NULL CHECK (jsonb_typeof(datos)='object'),
  estado text NOT NULL DEFAULT 'PENDIENTE' CHECK (estado IN ('PENDIENTE','OBSERVADO','CONTRASTE','ANULADO')),
  contraste jsonb,
  posible_faltante boolean NOT NULL DEFAULT false,
  version integer NOT NULL DEFAULT 1 CHECK (version>=1),
  digitado_por uuid NOT NULL REFERENCES auth.users,
  digitado_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  actualizado_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  solicitud uuid NOT NULL UNIQUE,
  contenido_inicial jsonb NOT NULL,
  huella bytea NOT NULL UNIQUE,
  CHECK ((estado='CONTRASTE')=(contraste IS NOT NULL)),
  CHECK (NOT posible_faltante OR (estado='OBSERVADO' AND clasificacion NOT IN
    ('TRASLADO_INTERNO','RECAUDACION_DEPOSITADA','YA_REGISTRADA','POR_IDENTIFICAR'))),
  CHECK (cuenta_destino_id IS NULL OR (tipo='BANCO' AND clasificacion='TRASLADO_INTERNO' AND cuenta_destino_id<>cuenta_id)),
  CHECK (CASE tipo WHEN 'INGRESO' THEN categoria_id IS NULL AND cuenta_id IS NULL
    WHEN 'EGRESO' THEN concepto_id IS NULL AND categoria_id IS NOT NULL
    ELSE concepto_id IS NULL AND categoria_id IS NULL AND cuenta_id IS NOT NULL END)
);
-- Una edición puede corregir la identidad, pero nunca libera las ubicaciones ya digitadas.
CREATE TABLE fin002b_privado.identidades (
  huella bytea PRIMARY KEY,
  documento_id bigint NOT NULL REFERENCES fin002b_privado.documentos
);
ALTER TABLE fin002b_privado.identidades ENABLE ROW LEVEL SECURITY;
CREATE INDEX documentos_fecha_idx ON fin002b_privado.documentos(fecha, tipo, id);
CREATE TABLE fin002b_privado.versiones (
  documento_id bigint NOT NULL REFERENCES fin002b_privado.documentos,
  version integer NOT NULL,
  evento text NOT NULL CHECK (evento IN ('ALTA','EDICION','REVISION')),
  motivo text NOT NULL CHECK (length(motivo)>=5),
  actor uuid NOT NULL REFERENCES auth.users,
  registrado_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  antes jsonb,
  despues jsonb NOT NULL,
  PRIMARY KEY(documento_id,version)
);
ALTER TABLE fin002b_privado.documentos ENABLE ROW LEVEL SECURITY;
ALTER TABLE fin002b_privado.versiones ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON ALL TABLES IN SCHEMA fin002b_privado FROM PUBLIC, anon, authenticated;

CREATE FUNCTION fin002b_privado.habilitado() RETURNS boolean
LANGUAGE sql STABLE SET search_path = '' AS $$ SELECT true $$;

CREATE FUNCTION fin002b_privado.rol() RETURNS text
LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT rol::text FROM public.perfiles WHERE id=auth.uid() AND activo IS TRUE
$$;

CREATE FUNCTION fin002b_privado.normalizar(p_texto text) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
  SELECT lower(btrim(regexp_replace(coalesce(p_texto,''), '[[:space:]]+', ' ', 'g')))
$$;

-- Proyección privada de registros ya existentes. Solo lectura; no se llama a RPCs de cobro.
CREATE FUNCTION fin002b_privado.fuentes(p_tipo text,p_desde date,p_hasta date,p_cuenta bigint,p_clase text,
  p_origen text DEFAULT NULL,p_id bigint DEFAULT NULL)
RETURNS TABLE(origen text,id bigint,fecha date,importe numeric,moneda text,referencia text,descripcion text,anulado boolean,
  categoria_referencia text, naturaleza text, saldo_aplicado numeric, huella_origen text, referencia_alterna text)
LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT 'INGRESOS_INTERNOS',i.id,(i.fecha_ingreso AT TIME ZONE 'America/Lima')::date,i.monto,'PEN',
    NULL::text,c.nombre,i.deleted_at IS NOT NULL,'OPERACION_FINANCIERA','Otro ingreso registrado',NULL::numeric,md5(to_jsonb(i)::text),NULL::text
  FROM public.ingresos_internos i JOIN public.conceptos c ON c.id=i.concepto_id
  WHERE (p_tipo='INGRESO' OR (p_tipo='BANCO' AND p_clase IN ('YA_REGISTRADA','RECAUDACION_DEPOSITADA')))
    AND (p_origen IS NULL OR p_origen='INGRESOS_INTERNOS') AND (p_id IS NULL OR i.id=p_id)
    AND i.fecha_ingreso>=p_desde::timestamp AT TIME ZONE 'America/Lima'
    AND i.fecha_ingreso<(p_hasta+1)::timestamp AT TIME ZONE 'America/Lima'
  UNION ALL
  SELECT 'GASTOS',g.id,g.fecha,g.monto,'PEN',g.comprobante_ref,c.nombre,g.deleted_at IS NOT NULL,
    'OPERACION_FINANCIERA','Egreso registrado',NULL::numeric,md5(to_jsonb(g)::text),NULL::text
  FROM public.gastos g JOIN public.categorias_gasto c ON c.id=g.categoria_gasto_id
  WHERE (p_tipo='EGRESO' OR (p_tipo='BANCO' AND p_clase='YA_REGISTRADA')) AND g.fecha BETWEEN p_desde AND p_hasta
    AND (p_origen IS NULL OR p_origen='GASTOS') AND (p_id IS NULL OR g.id=p_id)
  UNION ALL
  SELECT 'BANCO',m.id,m.fecha_operacion,m.monto,b.moneda,m.nro_operacion,m.tipo,m.deleted_at IS NOT NULL,
    CASE WHEN p_clase IN ('TRASLADO_INTERNO','RECAUDACION_DEPOSITADA') THEN p_clase ELSE 'MOVIMIENTO_BANCARIO' END,
    'Movimiento bancario observado',NULL::numeric,md5((jsonb_build_array(to_jsonb(m),b.moneda))::text),NULL::text
  FROM public.movimientos_bancarios m JOIN public.bancos_cuentas b ON b.id=m.cuenta_id
  WHERE p_tipo='BANCO' AND m.fecha_operacion BETWEEN p_desde AND p_hasta AND m.cuenta_id=p_cuenta
    AND (p_origen IS NULL OR p_origen='BANCO') AND (p_id IS NULL OR m.id=p_id)
  UNION ALL
  SELECT 'RECIBOS_HISTORICOS',r.id,r.fecha_recibo,coalesce((r.regularizacion_tarjetas->>'importe_documental')::numeric,r.total_general),
    'PEN',r.numero_fisico,'Folio existente en FIN-002A',r.estado='ANULADO',
    CASE WHEN r.regularizacion_tarjetas IS NULL THEN 'DOCUMENTO_HISTORICO' ELSE 'REGULARIZACION_INFORMATIVA' END,
    'Soporte documental',NULL::numeric,md5(to_jsonb(r)::text),NULL::text
  FROM public.recibos_historicos r
  WHERE p_tipo='INGRESO' AND r.fecha_recibo BETWEEN p_desde AND p_hasta
    AND (p_origen IS NULL OR p_origen='RECIBOS_HISTORICOS') AND (p_id IS NULL OR r.id=p_id)
  UNION ALL
  SELECT 'PAGOS_RIB',r.id,(r.fecha_pago AT TIME ZONE 'America/Lima')::date,r.monto_total,'PEN',
    r.codigo_transaccion,CASE WHEN r.socio_id IS NOT NULL THEN 'Pago individual de socio' ELSE 'Pago individual de inquilino' END,
    r.deleted_at IS NOT NULL,
    CASE WHEN r.monto_total=0 AND r.saldo_utilizado_snapshot>0 THEN 'APLICACION_SALDO'
         WHEN r.monto_total=0 THEN 'SIN_ENTRADA_MONETARIA'
         ELSE 'OPERACION_FINANCIERA' END,
    CASE WHEN r.monto_total=0 THEN 'Sin entrada monetaria'
         WHEN r.saldo_utilizado_snapshot>0 THEN 'Entrada monetaria y aplicación de saldo'
         WHEN r.saldo_utilizado_snapshot IS NULL THEN 'Entrada monetaria; saldo aplicado indeterminado'
         ELSE 'Entrada monetaria' END,
    r.saldo_utilizado_snapshot,md5(to_jsonb(r)::text),r.comprobante
  FROM public.pagos r
  WHERE p_tipo='BANCO' AND fin002b_privado.rol()='Administrador'
    AND p_clase IN ('RECAUDACION_DEPOSITADA','YA_REGISTRADA','INGRESO_TERCERO','POR_IDENTIFICAR')
    AND r.codigo_transaccion LIKE 'RIB-%'
    AND (r.socio_id IS NOT NULL OR r.inquilino_id IS NOT NULL)
    AND (p_origen IS NULL OR p_origen='PAGOS_RIB') AND (p_id IS NULL OR r.id=p_id)
    AND r.fecha_pago>=p_desde::timestamp AT TIME ZONE 'America/Lima'
    AND r.fecha_pago<(p_hasta+1)::timestamp AT TIME ZONE 'America/Lima'
  UNION ALL
  SELECT 'ABONOS_TARJETA',r.id,(r.fecha AT TIME ZONE 'America/Lima')::date,r.monto,'PEN',NULL,'Abono de tarjeta ya registrado',r.deleted_at IS NOT NULL,
    'ABONO_TARJETA','Abono previo al saldo a favor',NULL::numeric,md5(to_jsonb(r)::text),NULL::text
  FROM public.recaudacion_abonos r
  WHERE p_tipo='BANCO' AND fin002b_privado.rol()='Administrador'
    AND p_clase IN ('RECAUDACION_DEPOSITADA','YA_REGISTRADA','INGRESO_TERCERO','POR_IDENTIFICAR')
    AND r.fecha>=p_desde::timestamp AT TIME ZONE 'America/Lima'
    AND r.fecha<(p_hasta+1)::timestamp AT TIME ZONE 'America/Lima'
    AND (p_origen IS NULL OR p_origen='ABONOS_TARJETA') AND (p_id IS NULL OR r.id=p_id)
$$;

CREATE FUNCTION fin002b_privado.vigencia(d fin002b_privado.documentos)
RETURNS text LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT CASE WHEN d.contraste IS NULL THEN NULL ELSE coalesce((
    SELECT CASE WHEN f.anulado THEN 'ANULADA'
      WHEN f.huella_origen IS DISTINCT FROM d.contraste->>'huella_origen' THEN 'MODIFICADA'
      ELSE 'VIGENTE' END
    FROM fin002b_privado.fuentes(d.tipo,DATE '1900-01-01',DATE '2100-12-31',d.cuenta_id,d.clasificacion,
      d.contraste->>'origen',(d.contraste->>'id')::bigint) f
  ), 'NO_DISPONIBLE') END
$$;

CREATE FUNCTION fin002b_privado.indicios(p_tipo text,p_fecha date,p_importe numeric,p_moneda text,p_ref text,p_cuenta bigint,p_clase text)
RETURNS jsonb LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT coalesce(jsonb_agg(to_jsonb(q) ORDER BY q.coincidencia,q.anulado,q.fecha,q.id),'[]')
  FROM (
    SELECT f.*,
      CASE WHEN fin002b_privado.normalizar(p_ref)<>'' AND
        (fin002b_privado.normalizar(f.referencia)=fin002b_privado.normalizar(p_ref)
          OR fin002b_privado.normalizar(f.referencia_alterna)=fin002b_privado.normalizar(p_ref)
          OR (f.origen='RECIBOS_HISTORICOS' AND public.fn_rh_extraer_folio_numerico(p_ref) IS NOT NULL
             AND public.fn_rh_extraer_folio_numerico(f.referencia)=public.fn_rh_extraer_folio_numerico(p_ref)))
      THEN CASE WHEN f.fecha=p_fecha AND f.importe=p_importe
                 THEN 'REFERENCIA_FECHA_IMPORTE' ELSE 'REFERENCIA' END
      ELSE 'FECHA_E_IMPORTE' END AS coincidencia
    FROM fin002b_privado.fuentes(p_tipo,p_fecha-7,p_fecha+7,p_cuenta,p_clase) f
    WHERE f.moneda=p_moneda AND (
      (f.fecha=p_fecha AND f.importe=p_importe)
      OR (fin002b_privado.normalizar(p_ref)<>'' AND
          (fin002b_privado.normalizar(f.referencia)=fin002b_privado.normalizar(p_ref)
          OR fin002b_privado.normalizar(f.referencia_alterna)=fin002b_privado.normalizar(p_ref)
           OR (f.origen='RECIBOS_HISTORICOS' AND public.fn_rh_extraer_folio_numerico(p_ref) IS NOT NULL
            AND public.fn_rh_extraer_folio_numerico(f.referencia)=public.fn_rh_extraer_folio_numerico(p_ref)))))
    ORDER BY (f.fecha=p_fecha AND f.importe=p_importe) DESC,f.anulado,f.fecha,f.id
    LIMIT 40
  ) q
$$;

CREATE FUNCTION fin002b_privado.visible(d fin002b_privado.documentos) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT (to_jsonb(d)-ARRAY['huella','solicitud','contenido_inicial'])
    || jsonb_build_object('operador',coalesce(p.nombres, 'Operador sin nombre'), 'vigencia_contraste',fin002b_privado.vigencia(d),
       'concepto',c.nombre,'categoria',g.nombre,
       'cuenta',CASE WHEN b.id IS NOT NULL THEN b.nombre_banco || ' · ' || right(b.numero_cuenta,4) END,
       'cuenta_destino',CASE WHEN bd.id IS NOT NULL THEN bd.nombre_banco || ' · ' || right(bd.numero_cuenta,4) END)
  FROM (SELECT 1) AS x
  LEFT JOIN public.perfiles p ON p.id=d.digitado_por
  LEFT JOIN public.conceptos c ON c.id=d.concepto_id
  LEFT JOIN public.categorias_gasto g ON g.id=d.categoria_id
  LEFT JOIN public.bancos_cuentas b ON b.id=d.cuenta_id
  LEFT JOIN public.bancos_cuentas bd ON bd.id=d.cuenta_destino_id
$$;

CREATE FUNCTION fin002b_privado.guardado(p_doc jsonb,p_id bigint,p_solicitud uuid,p_version integer,p_motivo text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_actor uuid := auth.uid();
  v_rol text := fin002b_privado.rol();
  v_tipo text := p_doc->>'tipo';
  v_clase text := p_doc->>'clasificacion';
  v_fecha date := (p_doc->>'fecha')::date;
  v_periodo date := (p_doc->>'periodo')::date;
  v_importe numeric := (p_doc->>'importe')::numeric;
  v_moneda text := coalesce(p_doc->>'moneda','PEN');
  v_concepto bigint := (p_doc->>'concepto_id')::bigint;
  v_categoria bigint := (p_doc->>'categoria_id')::bigint;
  v_cuenta bigint := (p_doc->>'cuenta_id')::bigint;
  v_destino bigint := (p_doc->>'cuenta_destino_id')::bigint;
  v_desc text := trim(p_doc->>'descripcion');
  v_fuente text := trim(p_doc->>'fuente');
  v_ref text := CASE WHEN fin002b_privado.normalizar(p_doc->>'referencia')<>'' THEN trim(p_doc->>'referencia') END;
  v_medio text := nullif(trim(p_doc->>'medio'),'');
  v_ubicacion text := nullif(trim(p_doc->>'ubicacion_fuente'),'');
  v_motivo text := CASE WHEN p_id IS NULL THEN 'Digitación documental' ELSE trim(p_motivo) END;
  v_datos jsonb;
  v_contenido jsonb;
  v_huella bytea;
  v_antes fin002b_privado.documentos;
  v_despues fin002b_privado.documentos;
BEGIN
  IF v_rol IS NULL OR (v_rol<>'Administrador' AND NOT (v_rol='Caja' AND v_tipo='INGRESO')) THEN
    RAISE EXCEPTION 'Acceso denegado para este tipo documental.' USING ERRCODE='42501';
  END IF;
  IF NOT fin002b_privado.habilitado() THEN RAISE EXCEPTION 'Captura histórica desactivada.'; END IF;
  IF v_tipo IS NULL OR v_tipo NOT IN ('INGRESO','EGRESO','BANCO')
    OR v_fecha IS NULL OR v_fecha NOT BETWEEN DATE '2026-01-01' AND DATE '2026-12-31'
    OR v_periodo IS NULL OR extract(year FROM v_periodo)<>2026 OR extract(day FROM v_periodo)<>1
    OR v_importe IS NULL OR v_importe<=0 OR v_importe>=1000000000000 OR v_importe<>round(v_importe,2)
    OR coalesce(length(v_desc),0) NOT BETWEEN 3 AND 280 OR coalesce(length(v_fuente),0) NOT BETWEEN 3 AND 220
    OR v_moneda NOT IN ('PEN','USD') OR (v_medio IS NOT NULL AND v_medio NOT IN ('Efectivo','Transferencia','Otro'))
    OR (v_medio IS NOT NULL AND coalesce(length(trim(p_doc->>'evidencia')),0)=0)
    OR coalesce(length(v_motivo),0)<5 OR octet_length(p_doc::text)>12000 OR length(v_motivo)>500 THEN
    RAISE EXCEPTION 'Revise fecha, período, importe, descripción, fuente, evidencia y motivo.';
  END IF;
  IF v_tipo='INGRESO' AND (
    v_clase IS NULL OR v_clase NOT IN ('PARQUEO','SSHH','ESPACIOS','PUBLICIDAD','OTRO_AUTORIZADO')
    OR v_categoria IS NOT NULL OR v_cuenta IS NOT NULL OR v_destino IS NOT NULL OR v_moneda<>'PEN'
    OR (v_concepto IS NOT NULL AND NOT EXISTS (
      SELECT FROM public.conceptos c WHERE c.id=v_concepto AND c.activo AND c.deleted_at IS NULL AND
      (c.nombre IN ('Parqueo','Alquiler','Espacio') OR (c.grupo='OTROS' AND c.nombre !~* 'donaci|dep[oó]sito'))))) THEN
    RAISE EXCEPTION 'Seleccione una categoría o concepto autorizado para otros ingresos.';
  END IF;
  IF v_tipo='EGRESO' THEN
    v_clase := 'GASTO_DOCUMENTAL';
    IF v_concepto IS NOT NULL OR v_destino IS NOT NULL OR v_categoria IS NULL OR
      NOT EXISTS (SELECT FROM public.categorias_gasto WHERE id=v_categoria AND activo) THEN
      RAISE EXCEPTION 'Seleccione una categoría de gasto vigente.';
    END IF;
  END IF;
  IF v_tipo='BANCO' AND (v_cuenta IS NULL OR v_concepto IS NOT NULL OR v_categoria IS NOT NULL
    OR v_clase IS NULL OR v_clase NOT IN ('INGRESO_TERCERO','EGRESO_REAL','TRASLADO_INTERNO','YA_REGISTRADA','RECAUDACION_DEPOSITADA','POR_IDENTIFICAR')
    OR coalesce(p_doc->>'operacion','') NOT IN ('DEPOSITO','RETIRO','TRANSFERENCIA','COMISION','ABONO','PAGO_DIRECTO')
    OR (v_destino IS NOT NULL AND (v_destino=v_cuenta OR v_clase<>'TRASLADO_INTERNO'
      OR NOT EXISTS(SELECT FROM public.bancos_cuentas WHERE id=v_destino)))) THEN
    RAISE EXCEPTION 'Revise la cuenta, naturaleza y operación bancaria. Un traslado usa cuentas propias distintas.';
  END IF;
  IF v_cuenta IS NOT NULL AND NOT EXISTS (SELECT FROM public.bancos_cuentas WHERE id=v_cuenta AND moneda=v_moneda) THEN
    RAISE EXCEPTION 'La moneda debe coincidir con la cuenta bancaria.';
  END IF;

  IF v_ref IS NULL AND length(fin002b_privado.normalizar(v_ubicacion)) NOT BETWEEN 3 AND 180 THEN
    RAISE EXCEPTION 'Sin comprobante, indique la ubicación real en la fuente original (página, fila o turno).';
  END IF;
  IF length(v_ubicacion)>180 THEN RAISE EXCEPTION 'La ubicación en la fuente admite hasta 180 caracteres.'; END IF;
  v_datos := jsonb_build_object('referencia',v_ref,'ubicacion_fuente',v_ubicacion,'medio',v_medio,'evidencia',nullif(trim(p_doc->>'evidencia'),''),
    'observaciones',nullif(trim(p_doc->>'observaciones'),''),'subcategoria',nullif(trim(p_doc->>'subcategoria'),''),
    'beneficiario',nullif(trim(p_doc->>'beneficiario'),''),'tipo_respaldo',nullif(trim(p_doc->>'tipo_respaldo'),''),
    'procedencia',nullif(trim(p_doc->>'procedencia'),''),'referencia_bancaria',nullif(trim(p_doc->>'referencia_bancaria'),''),
    'operacion',nullif(trim(p_doc->>'operacion'),''));
  v_contenido := jsonb_build_array(v_tipo,v_fecha,v_periodo,v_importe,v_moneda,v_concepto,v_categoria,
    v_cuenta,v_destino,v_clase,v_desc,v_fuente,v_datos);
  v_huella := sha256(convert_to((CASE WHEN v_ref IS NULL THEN
    jsonb_build_array('UBICACION',v_tipo,fin002b_privado.normalizar(v_fuente),fin002b_privado.normalizar(v_ubicacion))
    ELSE jsonb_build_array('REFERENCIA',v_tipo,v_fecha,v_moneda,round(v_importe,2),v_cuenta,v_destino,
      fin002b_privado.normalizar(v_ref), CASE WHEN v_tipo<>'BANCO' THEN fin002b_privado.normalizar(v_datos->>'beneficiario') END)
    END)::text,'UTF8'));

  IF p_id IS NULL THEN
    IF p_solicitud IS NULL THEN RAISE EXCEPTION 'Se requiere una clave de solicitud.'; END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended('fin002b:'||p_solicitud::text,0));
    SELECT * INTO v_antes FROM fin002b_privado.documentos WHERE solicitud=p_solicitud;
    IF FOUND THEN
      IF v_antes.digitado_por<>v_actor OR v_antes.contenido_inicial IS DISTINCT FROM v_contenido THEN
        RAISE EXCEPTION 'La clave se utilizó para otro contenido o usuario.' USING ERRCODE='23505';
      END IF;
      RETURN fin002b_privado.visible(v_antes)||jsonb_build_object('idempotente',true);
    END IF;
  END IF;
  IF v_tipo='INGRESO' AND (coalesce((p_doc->>'folio_fisico')::boolean,false) OR EXISTS (
    SELECT FROM fin002b_privado.fuentes('INGRESO',v_fecha,v_fecha,NULL,NULL) f
    WHERE f.origen='RECIBOS_HISTORICOS' AND v_ref IS NOT NULL AND f.importe=v_importe AND (
      fin002b_privado.normalizar(f.referencia)=fin002b_privado.normalizar(v_ref)
      OR (public.fn_rh_extraer_folio_numerico(v_ref) IS NOT NULL
         AND public.fn_rh_extraer_folio_numerico(v_ref)=public.fn_rh_extraer_folio_numerico(f.referencia))))) THEN
    RAISE EXCEPTION 'Este folio corresponde al circuito de Recibos Históricos (FIN-002A). Use ese registro.';
  END IF;

  IF p_id IS NULL THEN
    INSERT INTO fin002b_privado.documentos(tipo,fecha,periodo,importe,moneda,concepto_id,categoria_id,cuenta_id,
      cuenta_destino_id,clasificacion,descripcion,fuente,datos,digitado_por,solicitud,contenido_inicial,huella)
    VALUES(v_tipo,v_fecha,v_periodo,v_importe,v_moneda,v_concepto,v_categoria,v_cuenta,v_destino,v_clase,v_desc,
      v_fuente,v_datos,v_actor,p_solicitud,v_contenido,v_huella) RETURNING * INTO v_despues;
  ELSE
    SELECT * INTO v_antes FROM fin002b_privado.documentos WHERE id=p_id FOR UPDATE;
    IF NOT FOUND OR v_tipo<>v_antes.tipo OR
      (v_rol<>'Administrador' AND (v_antes.digitado_por<>v_actor OR v_antes.estado='CONTRASTE')) THEN
      RAISE EXCEPTION 'Acceso denegado o naturaleza documental distinta.' USING ERRCODE='42501';
    END IF;
    IF p_version IS DISTINCT FROM v_antes.version OR v_antes.estado='ANULADO' THEN
      RAISE EXCEPTION 'La versión cambió o el documento está anulado; vuelva a consultar.';
    END IF;
    UPDATE fin002b_privado.documentos SET fecha=v_fecha,periodo=v_periodo,importe=v_importe,moneda=v_moneda,
      concepto_id=v_concepto,categoria_id=v_categoria,cuenta_id=v_cuenta,cuenta_destino_id=v_destino,clasificacion=v_clase,
      descripcion=v_desc,fuente=v_fuente,datos=v_datos,huella=v_huella,estado='PENDIENTE',contraste=NULL,posible_faltante=false,
      version=v_antes.version+1,actualizado_at=clock_timestamp()
    WHERE id=p_id RETURNING * INTO v_despues;
  END IF;
  INSERT INTO fin002b_privado.identidades(huella,documento_id) VALUES(v_huella,v_despues.id)
    ON CONFLICT (huella) DO NOTHING;
  IF NOT EXISTS (SELECT FROM fin002b_privado.identidades WHERE huella=v_huella AND documento_id=v_despues.id) THEN
    RAISE unique_violation;
  END IF;
  INSERT INTO fin002b_privado.versiones(documento_id,version,evento,motivo,actor,antes,despues)
    VALUES(v_despues.id,v_despues.version,CASE WHEN p_id IS NULL THEN 'ALTA' ELSE 'EDICION' END,v_motivo,v_actor,
      CASE WHEN p_id IS NOT NULL THEN fin002b_privado.visible(v_antes) END,fin002b_privado.visible(v_despues));
  RETURN fin002b_privado.visible(v_despues)||jsonb_build_object('idempotente',false);
EXCEPTION WHEN unique_violation THEN
  RAISE EXCEPTION 'Ya existe una captura documental con la misma identidad o clave. Revise el registro antes de continuar.' USING ERRCODE='23505';
END
$$;

CREATE FUNCTION fin002b_privado.revision(p_id bigint,p_version integer,p_estado text,p_motivo text,p_origen text,p_erp_id bigint,p_posible_faltante boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_antes fin002b_privado.documentos;
  v_despues fin002b_privado.documentos;
  v_contraste jsonb;
BEGIN
  IF fin002b_privado.rol() IS DISTINCT FROM 'Administrador' THEN
    RAISE EXCEPTION 'Solo Administrador puede revisar o anular.' USING ERRCODE='42501';
  END IF;
  IF NOT fin002b_privado.habilitado() THEN RAISE EXCEPTION 'Revisión histórica desactivada.'; END IF;
  IF p_estado IS NULL OR p_estado NOT IN ('PENDIENTE','OBSERVADO','CONTRASTE','ANULADO')
    OR coalesce(length(trim(p_motivo)),0) NOT BETWEEN 5 AND 500 THEN
    RAISE EXCEPTION 'Indique un estado documental y un motivo de revisión.';
  END IF;
  SELECT * INTO v_antes FROM fin002b_privado.documentos WHERE id=p_id FOR UPDATE;
  IF NOT FOUND OR p_version IS DISTINCT FROM v_antes.version THEN RAISE EXCEPTION 'La versión cambió; vuelva a consultar.'; END IF;
  IF v_antes.estado='ANULADO' AND p_estado<>'PENDIENTE' THEN RAISE EXCEPTION 'Reabra el documento como pendiente antes de continuar.'; END IF;
  IF coalesce(p_posible_faltante,false) AND (p_estado<>'OBSERVADO' OR v_antes.clasificacion IN
    ('TRASLADO_INTERNO','RECAUDACION_DEPOSITADA','YA_REGISTRADA','POR_IDENTIFICAR')) THEN
    RAISE EXCEPTION 'Solo una operación económica observada puede marcarse como posible faltante.';
  END IF;
  IF p_estado='CONTRASTE' THEN
    SELECT to_jsonb(f) INTO v_contraste
    FROM fin002b_privado.fuentes(v_antes.tipo,DATE '2026-01-01',DATE '2026-12-31',v_antes.cuenta_id,v_antes.clasificacion,p_origen,p_erp_id) f
    WHERE f.origen=p_origen AND f.id=p_erp_id AND NOT f.anulado AND f.moneda=v_antes.moneda;
    IF v_contraste IS NULL THEN RAISE EXCEPTION 'La referencia debe existir, estar vigente y ser compatible.'; END IF;
  END IF;
  UPDATE fin002b_privado.documentos SET estado=p_estado,contraste=v_contraste,posible_faltante=coalesce(p_posible_faltante,false),
    version=v_antes.version+1,actualizado_at=clock_timestamp() WHERE id=p_id RETURNING * INTO v_despues;
  INSERT INTO fin002b_privado.versiones(documento_id,version,evento,motivo,actor,antes,despues)
    VALUES(p_id,v_despues.version,'REVISION',trim(p_motivo),auth.uid(),fin002b_privado.visible(v_antes),
      fin002b_privado.visible(v_despues));
  RETURN fin002b_privado.visible(v_despues);
END
$$;


CREATE FUNCTION fin002b_privado.catalogos() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_rol text := fin002b_privado.rol();
BEGIN
  IF coalesce(v_rol,'') NOT IN ('Administrador','Caja') THEN RAISE EXCEPTION 'Acceso denegado.' USING ERRCODE='42501'; END IF;
  RETURN jsonb_build_object('habilitado',fin002b_privado.habilitado(),'rol',v_rol,
    'conceptos',coalesce((SELECT jsonb_agg(jsonb_build_object('id',id,'nombre',nombre) ORDER BY nombre)
      FROM public.conceptos WHERE activo AND deleted_at IS NULL
        AND (nombre IN ('Parqueo','Alquiler','Espacio') OR (grupo='OTROS' AND nombre !~* 'donaci|dep[oó]sito'))),'[]'),
    'categorias',coalesce((SELECT jsonb_agg(jsonb_build_object('id',id,'nombre',nombre) ORDER BY nombre)
      FROM public.categorias_gasto WHERE activo AND v_rol='Administrador'),'[]'),
    'cuentas',coalesce((SELECT jsonb_agg(jsonb_build_object('id',id,'nombre',nombre_banco||' · '||right(numero_cuenta,4),
      'moneda',moneda) ORDER BY nombre_banco,id) FROM public.bancos_cuentas WHERE v_rol='Administrador'),'[]'));
END
$$;

CREATE FUNCTION fin002b_privado.detalle(p_id bigint) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_rol text := fin002b_privado.rol();
DECLARE d fin002b_privado.documentos;
BEGIN
  SELECT * INTO d FROM fin002b_privado.documentos WHERE id=p_id;
  IF NOT FOUND OR v_rol IS NULL OR (v_rol<>'Administrador' AND NOT (
    v_rol='Caja' AND d.tipo='INGRESO' AND d.digitado_por=auth.uid())) THEN
    RAISE EXCEPTION 'Documento no disponible para este perfil.' USING ERRCODE='42501';
  END IF;
  RETURN jsonb_build_object('documento',fin002b_privado.visible(d),
    'indicios',fin002b_privado.indicios(d.tipo,d.fecha,d.importe,d.moneda,d.datos->>'referencia',d.cuenta_id,d.clasificacion),
    'versiones',coalesce((SELECT jsonb_agg(to_jsonb(v)-'actor'||jsonb_build_object('operador',p.nombres) ORDER BY v.version DESC)
      FROM fin002b_privado.versiones v LEFT JOIN public.perfiles p ON p.id=v.actor WHERE v.documento_id=d.id),'[]'));
END
$$;

CREATE FUNCTION fin002b_privado.consultar(p_desde date,p_hasta date,p_tipo text,p_estado text,p_busqueda text,p_limite int,p_offset int)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_rol text := fin002b_privado.rol();
DECLARE v_resultado jsonb;
BEGIN
  IF coalesce(v_rol,'') NOT IN ('Administrador','Caja') THEN RAISE EXCEPTION 'Acceso denegado.' USING ERRCODE='42501'; END IF;
  IF p_desde IS NULL OR p_hasta IS NULL OR p_desde>p_hasta OR p_desde<DATE '2026-01-01' OR p_hasta>DATE '2026-12-31'
    OR p_limite IS NULL OR p_limite NOT BETWEEN 1 AND 1000 OR p_offset IS NULL OR p_offset NOT BETWEEN 0 AND 1000000 THEN
    RAISE EXCEPTION 'Indique un rango de 2026 y una página válida.';
  END IF;
  WITH base AS MATERIALIZED (
    SELECT d.* FROM fin002b_privado.documentos d WHERE d.fecha BETWEEN p_desde AND p_hasta
      AND (v_rol='Administrador' OR (d.tipo='INGRESO' AND d.digitado_por=auth.uid()))
      AND (p_tipo IS NULL OR d.tipo=p_tipo) AND (p_estado IS NULL OR d.estado=p_estado)
      AND (nullif(trim(p_busqueda),'') IS NULL OR strpos(lower(d.descripcion),lower(trim(p_busqueda)))>0
        OR strpos(lower(d.datos->>'referencia'),lower(trim(p_busqueda)))>0
        OR strpos(lower(d.datos->>'ubicacion_fuente'),lower(trim(p_busqueda)))>0 OR d.id::text=trim(p_busqueda))
  ), grupos AS (
    SELECT tipo,clasificacion,moneda,estado,count(*) AS cantidad,sum(importe) AS importe_documental,
      coalesce(sum(importe) FILTER(WHERE estado IN ('PENDIENTE','OBSERVADO')),0) AS por_revisar,
      coalesce(sum(importe) FILTER(WHERE posible_faltante),0) AS posibles_faltantes,
      count(*) FILTER(WHERE contraste IS NOT NULL AND importe<>(contraste->>'importe')::numeric) AS contrastes_con_diferencia,
      coalesce(sum(importe) FILTER(WHERE estado='CONTRASTE'),0) AS documental_contrastado
    FROM base GROUP BY tipo,clasificacion,moneda,estado
  ), referencias_erp AS (
    SELECT DISTINCT ON (b.contraste->>'origen', b.contraste->>'id', b.contraste->>'categoria_referencia')
      b.moneda,b.contraste->>'categoria_referencia' AS categoria_referencia,
      fin002b_privado.vigencia(b) AS vigencia,
      (b.contraste->>'importe')::numeric AS importe
    FROM base b WHERE b.contraste IS NOT NULL
    ORDER BY b.contraste->>'origen', b.contraste->>'id', b.contraste->>'categoria_referencia', b.actualizado_at DESC, b.id DESC
  ), avance AS (
    SELECT (b.digitado_at AT TIME ZONE 'America/Lima')::date AS dia,
      to_char(b.digitado_at AT TIME ZONE 'America/Lima','YYYY-MM') AS mes,
      b.digitado_por AS operador_id,coalesce(p.nombres,'Operador sin nombre') AS operador,
      b.tipo,b.estado,count(*) AS cantidad
    FROM base b LEFT JOIN public.perfiles p ON p.id=b.digitado_por GROUP BY 1,2,3,4,5,6
  ), pagina AS (
    SELECT * FROM base ORDER BY fecha DESC,id DESC LIMIT p_limite OFFSET p_offset
  )
  SELECT jsonb_build_object('total',(SELECT count(*) FROM base),
    'resumen',coalesce((SELECT jsonb_agg(to_jsonb(g) ORDER BY tipo,clasificacion,moneda,estado) FROM grupos g),'[]'),
    'erp',coalesce((SELECT jsonb_agg(to_jsonb(z) ORDER BY z.moneda,z.categoria_referencia,z.vigencia) FROM (
      SELECT moneda,categoria_referencia,vigencia,count(*) AS operaciones_erp,sum(importe) AS importe_erp
      FROM referencias_erp GROUP BY moneda,categoria_referencia,vigencia) z),'[]'),
    'avance',coalesce((SELECT jsonb_agg(to_jsonb(a) ORDER BY a.dia,a.operador,a.operador_id,a.tipo,a.estado) FROM avance a),'[]'),
    'items',coalesce((SELECT jsonb_agg(fin002b_privado.visible(p)||jsonb_build_object('coincidencias',
      jsonb_array_length(fin002b_privado.indicios(p.tipo,p.fecha,p.importe,p.moneda,p.datos->>'referencia',p.cuenta_id,p.clasificacion)))
      ORDER BY p.fecha DESC,p.id DESC) FROM pagina p),'[]')) INTO v_resultado;
  RETURN v_resultado;
END
$$;

-- Los envoltorios del Data API son SECURITY INVOKER. Solo los puntos de entrada
-- autorizados tienen EXECUTE en el esquema privado.
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA fin002b_privado FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION fin002b_privado.guardado(jsonb,bigint,uuid,integer,text),
  fin002b_privado.revision(bigint,integer,text,text,text,bigint,boolean),fin002b_privado.catalogos(),
  fin002b_privado.detalle(bigint),fin002b_privado.consultar(date,date,text,text,text,int,int) TO authenticated;

CREATE FUNCTION public.rpc_hd_catalogos() RETURNS jsonb
LANGUAGE sql STABLE SET search_path = '' AS $$ SELECT fin002b_privado.catalogos() $$;
CREATE FUNCTION public.rpc_hd_guardar(p_doc jsonb,p_id bigint DEFAULT NULL,p_solicitud uuid DEFAULT NULL,
  p_version int DEFAULT NULL,p_motivo text DEFAULT NULL) RETURNS jsonb
LANGUAGE sql SET search_path = '' AS $$ SELECT fin002b_privado.guardado(p_doc,p_id,p_solicitud,p_version,p_motivo) $$;
CREATE FUNCTION public.rpc_hd_revisar(p_id bigint,p_version int,p_estado text,p_motivo text,
  p_origen text DEFAULT NULL,p_erp_id bigint DEFAULT NULL,p_posible_faltante boolean DEFAULT false) RETURNS jsonb
LANGUAGE sql SET search_path = '' AS $$ SELECT fin002b_privado.revision(p_id,p_version,p_estado,p_motivo,p_origen,p_erp_id,p_posible_faltante) $$;
CREATE FUNCTION public.rpc_hd_detalle(p_id bigint) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = '' AS $$ SELECT fin002b_privado.detalle(p_id) $$;
CREATE FUNCTION public.rpc_hd_consultar(p_desde date,p_hasta date,p_tipo text DEFAULT NULL,p_estado text DEFAULT NULL,
 p_busqueda text DEFAULT NULL,p_limite int DEFAULT 100,p_offset int DEFAULT 0) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT fin002b_privado.consultar(p_desde,p_hasta,p_tipo,p_estado,p_busqueda,p_limite,p_offset)
$$;
REVOKE ALL ON FUNCTION public.rpc_hd_catalogos(),public.rpc_hd_guardar(jsonb,bigint,uuid,int,text),
 public.rpc_hd_revisar(bigint,int,text,text,text,bigint,boolean),public.rpc_hd_detalle(bigint),
 public.rpc_hd_consultar(date,date,text,text,text,int,int) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_hd_catalogos(),public.rpc_hd_guardar(jsonb,bigint,uuid,int,text),
 public.rpc_hd_revisar(bigint,int,text,text,text,bigint,boolean),public.rpc_hd_detalle(bigint),
 public.rpc_hd_consultar(date,date,text,text,text,int,int) TO authenticated;

CREATE OR REPLACE FUNCTION public.rpc_capacidades_sistema()
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
  SELECT jsonb_build_object(
    'caja_estabilizada', (to_regprocedure('public.rpc_procesar_pago(bigint,bigint,bigint,numeric,text,text,text,uuid,jsonb,numeric,timestamptz,uuid,numeric,boolean)') IS NOT NULL),
    'ajustes_saldo',     (to_regprocedure('public.rpc_listar_ajustes_saldo(text,bigint)') IS NOT NULL AND to_regprocedure('public.rpc_ajustar_saldo_favor(text,bigint,numeric,text,text,bigint,bigint,timestamptz,uuid)') IS NOT NULL),
    'gestion_recibos',   (to_regprocedure('public.rpc_buscar_recibos(text,text,text,date,date,text,text,bigint,text,integer)') IS NOT NULL AND to_regprocedure('public.rpc_corregir_recibo_emitido(bigint,timestamptz,text,text,boolean,text,text,timestamptz,uuid,date)') IS NOT NULL),
    'operaciones_historicas', to_regprocedure('public.rpc_hd_catalogos()') IS NOT NULL,
    'regularizacion_tarjetas', public.fn_rh_regularizacion_habilitada(),
    'recibos_historicos',(to_regprocedure('public.rpc_rh_registrar_recibo(bigint,text,date,text,bigint,bigint,text,text,bigint,jsonb,text,date,text,text,boolean,text,text,uuid)') IS NOT NULL)
  );
$function$;

NOTIFY pgrst, 'reload schema';
COMMIT;
