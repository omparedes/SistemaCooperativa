BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='30s';

CREATE SCHEMA fin005_privado;
REVOKE ALL ON SCHEMA fin005_privado FROM PUBLIC, anon, authenticated;
GRANT USAGE ON SCHEMA fin005_privado TO authenticated;

CREATE FUNCTION fin005_privado.clave_referencia(p_texto text) RETURNS text
LANGUAGE sql IMMUTABLE STRICT SET search_path='' AS $$
  SELECT lower(regexp_replace(
    btrim(regexp_replace(translate(normalize(p_texto,NFC),U&'\00A0\202F\2010\2011\2012\2013\2014','  -----'),
      '[[:space:]]+',' ','g')),
    ' *([/.:\-]) *',E'\\1','g'))
$$;

CREATE TABLE fin005_privado.control (
  singleton boolean PRIMARY KEY CHECK (singleton),
  habilitado boolean NOT NULL DEFAULT false,
  revision bigint NOT NULL DEFAULT 0
);
INSERT INTO fin005_privado.control(singleton) VALUES(true);

CREATE TABLE fin005_privado.responsables (
  usuario uuid PRIMARY KEY REFERENCES auth.users(id),
  consultar boolean NOT NULL DEFAULT false,
  registrar boolean NOT NULL DEFAULT false,
  aprobar boolean NOT NULL DEFAULT false,
  CHECK (consultar OR NOT (registrar OR aprobar))
);

CREATE TABLE fin005_privado.custodias (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  nombre text NOT NULL CHECK (length(btrim(nombre)) BETWEEN 1 AND 120),
  moneda text NOT NULL CHECK (moneda IN ('PEN','USD')),
  medio text NOT NULL CHECK (medio IN ('EFECTIVO','BANCO','OTRO')),
  UNIQUE (nombre, moneda, medio)
);

CREATE TABLE fin005_privado.origenes (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  nombre text NOT NULL CHECK (length(btrim(nombre)) BETWEEN 1 AND 120)
);
CREATE UNIQUE INDEX fin005_nombre_origen ON fin005_privado.origenes(lower(btrim(nombre)));

CREATE TABLE fin005_privado.recuentos (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  custodia bigint NOT NULL REFERENCES fin005_privado.custodias,
  origen bigint NOT NULL REFERENCES fin005_privado.origenes,
  desde date NOT NULL,
  hasta date NOT NULL CHECK (hasta>=desde AND hasta-desde<=366),
  referencia text NOT NULL,
  responsable uuid NOT NULL REFERENCES auth.users(id),
  creado_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  contado numeric(14,2) NOT NULL CHECK (contado>=0),
  anterior numeric(14,2),
  esperado numeric(14,2),
  reconocido_periodo numeric(14,2) NOT NULL,
  nuevo_declarado numeric(14,2) NOT NULL CHECK (nuevo_declarado>=0 AND nuevo_declarado<=contado),
  diferencia numeric(14,2) GENERATED ALWAYS AS (contado-esperado-nuevo_declarado) STORED,
  observaciones text,
  UNIQUE(custodia, origen, desde, hasta)
);
CREATE UNIQUE INDEX fin005_referencia_recuento ON fin005_privado.recuentos(
  custodia, fin005_privado.clave_referencia(referencia)
);

CREATE TABLE fin005_privado.documentos (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  tipo text NOT NULL CHECK (tipo IN ('APERTURA','DONACION','CONSOLIDADO','EGRESO','COMPENSACION')),
  estado text NOT NULL DEFAULT 'PENDIENTE' CHECK (estado IN ('PENDIENTE','CONFIRMADO','ANULADO')),
  custodia bigint NOT NULL REFERENCES fin005_privado.custodias,
  origen bigint REFERENCES fin005_privado.origenes,
  efectiva date NOT NULL,
  periodo_desde date NOT NULL,
  CHECK (efectiva>=periodo_desde AND efectiva-periodo_desde<=366),
  creado_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  importe numeric(14,2) NOT NULL CHECK (importe>0 OR tipo='APERTURA' AND importe=0),
  signo smallint NOT NULL CHECK (signo IN (-1,1)),
  concepto text NOT NULL,
  referencia text NOT NULL,
  beneficiario text,
  observaciones text,
  responsable uuid NOT NULL REFERENCES auth.users(id),
  aprobador uuid REFERENCES auth.users(id),
  confirmado_at timestamptz,
  recuento bigint REFERENCES fin005_privado.recuentos,
  original bigint REFERENCES fin005_privado.documentos,
  CHECK ((tipo='COMPENSACION')=(original IS NOT NULL)),
  CHECK ((tipo IN ('DONACION','CONSOLIDADO'))=(origen IS NOT NULL)),
  CHECK (recuento IS NULL OR tipo='CONSOLIDADO'),
  CHECK ((estado='CONFIRMADO')=(confirmado_at IS NOT NULL AND aprobador IS NOT NULL)),
  CHECK (aprobador IS NULL OR aprobador<>responsable)
);
CREATE UNIQUE INDEX fin005_referencia_en_origen ON fin005_privado.documentos(
  coalesce(origen,0), (CASE WHEN origen IS NULL THEN custodia ELSE 0 END), fin005_privado.clave_referencia(referencia)
);
CREATE UNIQUE INDEX fin005_apertura_por_custodia ON fin005_privado.documentos(custodia)
  WHERE tipo='APERTURA' AND estado<>'ANULADO';
CREATE UNIQUE INDEX fin005_recuento_activo ON fin005_privado.documentos(recuento)
  WHERE recuento IS NOT NULL AND estado<>'ANULADO';
CREATE UNIQUE INDEX fin005_compensacion_activa ON fin005_privado.documentos(original)
  WHERE original IS NOT NULL AND estado<>'ANULADO';
CREATE INDEX fin005_origen_periodo ON fin005_privado.documentos(origen, periodo_desde, efectiva);
CREATE INDEX fin005_movimientos_custodia ON fin005_privado.documentos(custodia, efectiva)
  WHERE estado='CONFIRMADO';

CREATE TABLE fin005_privado.referencias_legadas (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  fuente text NOT NULL CHECK (fuente IN ('GASTOS','BANCOS','INGRESOS_INTERNOS','RECIBOS_HISTORICOS','PAGOS','OBLIGACIONES')),
  externo bigint NOT NULL CHECK (externo>0),
  custodia bigint NOT NULL REFERENCES fin005_privado.custodias,
  efectiva date NOT NULL,
  evidencia text NOT NULL,
  responsable uuid NOT NULL REFERENCES auth.users(id),
  creado_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  UNIQUE (fuente, externo)
);

CREATE TABLE fin005_privado.eventos (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  entidad text NOT NULL,
  registro bigint,
  accion text NOT NULL,
  evidencia text NOT NULL,
  actor uuid REFERENCES auth.users(id),
  registrado_at timestamptz NOT NULL DEFAULT statement_timestamp()
);

CREATE TABLE fin005_privado.solicitudes (
  id uuid PRIMARY KEY,
  actor uuid NOT NULL REFERENCES auth.users(id),
  accion text NOT NULL,
  datos jsonb NOT NULL,
  respuesta jsonb NOT NULL
);

ALTER TABLE fin005_privado.control ENABLE ROW LEVEL SECURITY;
ALTER TABLE fin005_privado.responsables ENABLE ROW LEVEL SECURITY;
ALTER TABLE fin005_privado.custodias ENABLE ROW LEVEL SECURITY;
ALTER TABLE fin005_privado.origenes ENABLE ROW LEVEL SECURITY;
ALTER TABLE fin005_privado.recuentos ENABLE ROW LEVEL SECURITY;
ALTER TABLE fin005_privado.documentos ENABLE ROW LEVEL SECURITY;
ALTER TABLE fin005_privado.referencias_legadas ENABLE ROW LEVEL SECURITY;
ALTER TABLE fin005_privado.eventos ENABLE ROW LEVEL SECURITY;
ALTER TABLE fin005_privado.solicitudes ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON ALL TABLES IN SCHEMA fin005_privado FROM PUBLIC, anon, authenticated;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA fin005_privado FROM PUBLIC, anon, authenticated;

CREATE FUNCTION fin005_privado.importe(p_texto text, p_min numeric) RETURNS numeric
LANGUAGE plpgsql IMMUTABLE SET search_path='' AS $$
DECLARE n numeric;
BEGIN
  IF p_texto IS NULL OR p_texto !~ '^[0-9]{1,12}([.][0-9]{1,2})?$' THEN
    RAISE EXCEPTION 'Indique un importe válido con hasta dos decimales.' USING ERRCODE='22023';
  END IF;
  n:=p_texto::numeric;
  IF n<p_min THEN RAISE EXCEPTION 'El importe es inferior al mínimo permitido.' USING ERRCODE='22023'; END IF;
  RETURN n;
END
$$;

CREATE FUNCTION fin005_privado.saldo(p_custodia bigint, p_fecha date) RETURNS numeric
LANGUAGE sql STABLE SET search_path='' AS $$
  SELECT CASE WHEN count(*) FILTER (WHERE tipo='APERTURA')=1 THEN sum(importe*signo) END
  FROM fin005_privado.documentos
  WHERE custodia=p_custodia AND estado='CONFIRMADO' AND efectiva<=p_fecha
$$;

CREATE FUNCTION fin005_privado.libro(p_desde date,p_hasta date,p_moneda text)
RETURNS TABLE(entidad text,id bigint,fecha date,registrado_at timestamptz,moneda text,custodia text,medio text,
  tipo text,estado text,importe numeric,efecto numeric,anterior numeric,reconocido numeric,esperado numeric,
  nuevo numeric,contado numeric,diferencia numeric,origen text,responsable text,aprobador text,
  referencia text,concepto text,beneficiario text,evidencia text,periodo_desde date,vinculo text)
LANGUAGE sql STABLE SET search_path='' AS $$
  SELECT 'MOVIMIENTO',d.id,d.efectiva,d.creado_at,c.moneda,c.nombre,c.medio,d.tipo,
    CASE WHEN x.id IS NOT NULL THEN 'COMPENSADO' ELSE d.estado END,d.importe,
    CASE WHEN d.estado='CONFIRMADO' THEN d.signo*d.importe END,
    NULL::numeric,NULL::numeric,NULL::numeric,NULL::numeric,NULL::numeric,NULL::numeric,
    o.nombre,coalesce(p.nombres,d.responsable::text),coalesce(a.nombres,d.aprobador::text),
    d.referencia,d.concepto,d.beneficiario,d.observaciones,d.periodo_desde,
    coalesce('Movimiento '||d.original,'Recuento '||d.recuento)
  FROM fin005_privado.documentos d JOIN fin005_privado.custodias c ON c.id=d.custodia
  LEFT JOIN fin005_privado.origenes o ON o.id=d.origen
  LEFT JOIN public.perfiles p ON p.id=d.responsable LEFT JOIN public.perfiles a ON a.id=d.aprobador
  LEFT JOIN fin005_privado.documentos x ON x.original=d.id AND x.estado='CONFIRMADO'
  WHERE d.efectiva BETWEEN p_desde AND p_hasta AND (p_moneda IS NULL OR c.moneda=p_moneda)
  UNION ALL
  SELECT 'RECUENTO',r.id,r.hasta,r.creado_at,c.moneda,c.nombre,c.medio,'RECUENTO','DOCUMENTADO',NULL,NULL,
    r.anterior,r.reconocido_periodo,r.esperado,r.nuevo_declarado,r.contado,r.diferencia,
    o.nombre,coalesce(p.nombres,r.responsable::text),NULL,
    r.referencia,'Recuento físico',NULL,r.observaciones,r.desde,'Movimiento '||d.id
  FROM fin005_privado.recuentos r JOIN fin005_privado.custodias c ON c.id=r.custodia
  JOIN fin005_privado.origenes o ON o.id=r.origen LEFT JOIN public.perfiles p ON p.id=r.responsable
  LEFT JOIN fin005_privado.documentos d ON d.recuento=r.id AND d.estado<>'ANULADO'
  WHERE r.hasta BETWEEN p_desde AND p_hasta AND (p_moneda IS NULL OR c.moneda=p_moneda)
  UNION ALL
  SELECT 'REFERENCIA',l.id,l.efectiva,l.creado_at,c.moneda,c.nombre,c.medio,l.fuente,'DOCUMENTADO',NULL,NULL,
    NULL,NULL,NULL,NULL,NULL,NULL,NULL,coalesce(p.nombres,l.responsable::text),NULL,
    l.externo::text,'Referencia legada',NULL,l.evidencia,l.efectiva,NULL
  FROM fin005_privado.referencias_legadas l JOIN fin005_privado.custodias c ON c.id=l.custodia
  LEFT JOIN public.perfiles p ON p.id=l.responsable
  WHERE l.efectiva BETWEEN p_desde AND p_hasta AND (p_moneda IS NULL OR c.moneda=p_moneda)
$$;

CREATE FUNCTION fin005_privado.saldos_fecha(p_fecha date) RETURNS jsonb
LANGUAGE sql STABLE SET search_path='' AS $$
  SELECT jsonb_agg(to_jsonb(s) ORDER BY s.moneda) FROM (
    SELECT m.moneda,count(c.id) custodias,count(x.saldo) confirmadas,
      CASE WHEN count(c.id)>0 AND count(c.id)=count(x.saldo) THEN sum(x.saldo) END saldo,
      (SELECT count(*) FROM fin005_privado.documentos d JOIN fin005_privado.custodias k ON k.id=d.custodia
       WHERE k.moneda=m.moneda AND d.tipo<>'APERTURA' AND d.estado='CONFIRMADO' AND d.efectiva<=p_fecha) movimientos
    FROM (VALUES ('PEN'),('USD')) m(moneda) LEFT JOIN fin005_privado.custodias c ON c.moneda=m.moneda
    LEFT JOIN LATERAL (SELECT fin005_privado.saldo(c.id,p_fecha) saldo) x ON true GROUP BY m.moneda
  ) s
$$;

CREATE FUNCTION fin005_privado.leer(p_accion text,p_datos jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path='' AS $$
DECLARE
  hoy date := (statement_timestamp() AT TIME ZONE 'America/Lima')::date;
  hasta date := coalesce((p_datos->>'hasta')::date,hoy);
  desde date := coalesce((p_datos->>'desde')::date,hasta-30);
  v_moneda text := p_datos->>'moneda';
  v_entidad text := p_datos->>'entidad';
  antes bigint := coalesce((p_datos->>'antes')::bigint,9223372036854775807);
BEGIN
  IF hasta<desde OR hasta-desde>366 OR v_moneda IS NOT NULL AND v_moneda NOT IN ('PEN','USD')
    OR v_entidad IS NOT NULL AND v_entidad NOT IN ('MOVIMIENTO','RECUENTO','REFERENCIA') THEN
    RAISE EXCEPTION 'Seleccione un periodo de hasta 367 días y filtros válidos.' USING ERRCODE='22023';
  END IF;
  IF p_accion='panel' THEN
    RETURN jsonb_build_object(
      'fecha_lima',hoy,
      'revision',(SELECT revision::text FROM fin005_privado.control WHERE singleton),
      'custodias',coalesce((SELECT jsonb_agg(to_jsonb(c) || jsonb_build_object('saldo',fin005_privado.saldo(c.id,hoy)) ORDER BY c.moneda,c.nombre)
        FROM fin005_privado.custodias c),'[]'),
      'saldos', fin005_privado.saldos_fecha(hoy),
      'origenes',coalesce((SELECT jsonb_agg(to_jsonb(o) ORDER BY nombre) FROM fin005_privado.origenes o),'[]'));
  ELSIF p_accion='saldo_corte' THEN
    RETURN fin005_privado.saldos_fecha(least(hasta,hoy));
  ELSIF p_accion='listado' THEN
    IF v_entidad IS NULL THEN RAISE EXCEPTION 'Seleccione una clase de documento.' USING ERRCODE='22023'; END IF;
    RETURN coalesce((SELECT jsonb_agg(to_jsonb(r) ORDER BY r.id DESC) FROM (
      SELECT x.* FROM fin005_privado.libro(desde,hasta,v_moneda) x
      WHERE x.entidad=v_entidad AND x.id<antes ORDER BY x.id DESC LIMIT 101
    ) r),'[]');
  ELSIF p_accion='auditoria' THEN
    RETURN coalesce((SELECT jsonb_agg(to_jsonb(r) ORDER BY r.id DESC) FROM (
      SELECT e.id,e.entidad,e.registro,e.accion,e.evidencia,e.registrado_at,coalesce(p.nombres,e.actor::text) responsable
      FROM fin005_privado.eventos e LEFT JOIN public.perfiles p ON p.id=e.actor
      WHERE (e.registrado_at AT TIME ZONE 'America/Lima')::date BETWEEN desde AND hasta AND e.id<antes
      ORDER BY e.id DESC LIMIT 101
    ) r),'[]');
  ELSIF p_accion='reportes' THEN
    RETURN coalesce((SELECT jsonb_agg(to_jsonb(r) ORDER BY r.periodo,r.moneda) FROM (
      SELECT date_trunc(g.corte,x.fecha::timestamp)::date periodo,g.corte,x.moneda,
        sum(x.efecto) FILTER (WHERE tipo='APERTURA') aperturas,
        sum(x.efecto) FILTER (WHERE tipo IN ('DONACION','CONSOLIDADO')) recaudacion,
        sum(-x.efecto) FILTER (WHERE tipo='EGRESO') egresos,
        sum(x.efecto) FILTER (WHERE tipo='COMPENSACION') compensacion_neta,
        count(*) FILTER (WHERE tipo='RECUENTO') recuentos,
        count(*) FILTER (WHERE tipo='RECUENTO' AND diferencia<>0) diferencias,
        count(*) FILTER (WHERE tipo='RECUENTO' AND diferencia IS NULL) diferencias_indeterminadas,
        count(*) FILTER (WHERE x.entidad='REFERENCIA') referencias,
        count(*) FILTER (WHERE x.estado='PENDIENTE') pendientes
      FROM fin005_privado.libro(desde,hasta,v_moneda) x
      CROSS JOIN (VALUES ('week'),('month'),('year')) g(corte)
      GROUP BY 1,2,3
    ) r),'[]');
  END IF;
  RAISE EXCEPTION 'Consulta del fondo desconocida.' USING ERRCODE='22023';
END
$$;

CREATE FUNCTION fin005_privado.registrar_documento(p_tipo text,p_datos jsonb,p_actor uuid) RETURNS bigint
LANGUAGE plpgsql VOLATILE SET search_path='' AS $$
DECLARE
  v_id bigint;
  v_custodia bigint := (p_datos->>'custodia')::bigint;
  v_origen bigint := (p_datos->>'origen')::bigint;
  v_efectiva date := (p_datos->>'efectiva')::date;
  v_desde date;
  v_referencia text := p_datos->>'referencia';
  v_concepto text := btrim(p_datos->>'concepto');
  v_beneficiario text := nullif(btrim(p_datos->>'beneficiario'),'');
  v_observaciones text := nullif(btrim(p_datos->>'observaciones'),'');
  v_moneda text;
  v_importe numeric;
  v_recuento fin005_privado.recuentos%ROWTYPE;
  v_original fin005_privado.documentos%ROWTYPE;
  v_signo smallint := 1;
BEGIN
  IF p_tipo='CONSOLIDADO' AND p_datos ? 'recuento' THEN
    SELECT * INTO STRICT v_recuento FROM fin005_privado.recuentos WHERE id=(p_datos->>'recuento')::bigint;
    v_importe:=v_recuento.nuevo_declarado;
    IF v_importe<=0 OR v_recuento.esperado IS NULL OR v_recuento.diferencia<>0 THEN
      RAISE EXCEPTION 'La recaudación nueva exige un recuento cuadrado y una apertura confirmada.' USING ERRCODE='55000';
    END IF;
    v_custodia:=v_recuento.custodia;
    v_origen:=v_recuento.origen;
    v_efectiva:=v_recuento.hasta;
    v_desde:=v_recuento.desde;
  ELSIF p_tipo='COMPENSACION' THEN
    SELECT * INTO STRICT v_original FROM fin005_privado.documentos WHERE id=(p_datos->>'original')::bigint;
    IF v_original.estado<>'CONFIRMADO' OR v_original.tipo IN ('APERTURA','COMPENSACION') THEN
      RAISE EXCEPTION 'El documento no admite compensación.' USING ERRCODE='55000';
    END IF;
    v_custodia:=v_original.custodia;
    v_importe:=v_original.importe;
    v_signo:=-v_original.signo;
  ELSE
    v_importe:=fin005_privado.importe(p_datos->>'importe',CASE WHEN p_tipo='APERTURA' THEN 0 ELSE 0.01 END);
    v_signo:=CASE WHEN p_tipo='EGRESO' THEN -1 ELSE 1 END;
  END IF;
  v_desde:=coalesce(v_desde,(p_datos->>'desde')::date,v_efectiva);
  IF v_efectiva IS NULL OR v_efectiva>(statement_timestamp() AT TIME ZONE 'America/Lima')::date
    OR v_desde>v_efectiva OR v_efectiva-v_desde>366 OR p_tipo<>'CONSOLIDADO' AND v_desde<>v_efectiva
    OR coalesce(length(v_referencia),0) NOT BETWEEN 2 AND 160
    OR length(fin005_privado.clave_referencia(v_referencia))<2
    OR coalesce(length(v_concepto),0) NOT BETWEEN 3 AND 200
    OR length(v_beneficiario)>200 OR length(v_observaciones)>1000 THEN
    RAISE EXCEPTION 'Revise las fechas y los campos documentales.' USING ERRCODE='22023';
  END IF;
  SELECT moneda INTO STRICT v_moneda FROM fin005_privado.custodias WHERE id=v_custodia;
  IF p_tipo IN ('DONACION','CONSOLIDADO') THEN
    IF NOT EXISTS (SELECT 1 FROM fin005_privado.origenes WHERE id=v_origen) THEN
      RAISE EXCEPTION 'Seleccione un origen documental aprobado para el fondo.' USING ERRCODE='22023';
    END IF;
    IF EXISTS (
      SELECT 1 FROM fin005_privado.documentos d JOIN fin005_privado.custodias c ON c.id=d.custodia
      WHERE d.origen=v_origen AND c.moneda=v_moneda AND d.efectiva>=v_desde AND d.periodo_desde<=v_efectiva
        AND (d.tipo='CONSOLIDADO' OR p_tipo='CONSOLIDADO' AND
          (v_recuento.id IS NULL OR d.estado='PENDIENTE' OR d.confirmado_at>v_recuento.creado_at))
    ) THEN
      RAISE EXCEPTION 'Ya hay documentos que cubren este origen y período.' USING ERRCODE='23505';
    END IF;
  ELSE
    v_origen:=NULL;
  END IF;
  IF p_tipo='EGRESO' AND (p_datos ? 'fuente_legada' OR p_datos ? 'externo') THEN
    RAISE EXCEPTION 'Use la consulta de referencias para un egreso registrado en otro módulo.' USING ERRCODE='22023';
  END IF;
  INSERT INTO fin005_privado.documentos(tipo,custodia,origen,efectiva,periodo_desde,importe,signo,concepto,
    referencia,beneficiario,observaciones,responsable,recuento,original)
  VALUES (p_tipo,v_custodia,v_origen,v_efectiva,v_desde,v_importe,v_signo,v_concepto,
    v_referencia,v_beneficiario,v_observaciones,p_actor,v_recuento.id,v_original.id)
  RETURNING id INTO v_id;
  RETURN v_id;
END
$$;

CREATE FUNCTION fin005_privado.registrar_recuento(p_datos jsonb,p_actor uuid) RETURNS bigint
LANGUAGE plpgsql VOLATILE SET search_path='' AS $$
DECLARE
  v_id bigint;
  v_custodia bigint := (p_datos->>'custodia')::bigint;
  v_origen bigint := (p_datos->>'origen')::bigint;
  v_desde date := (p_datos->>'desde')::date;
  v_hasta date := (p_datos->>'efectiva')::date;
  v_referencia text := p_datos->>'referencia';
  v_observaciones text := nullif(btrim(p_datos->>'observaciones'),'');
  v_nuevo numeric := fin005_privado.importe(coalesce(p_datos->>'nuevo','0'),0);
  v_contado numeric := fin005_privado.importe(p_datos->>'contado',0);
BEGIN
  IF v_desde IS NULL OR v_hasta IS NULL OR v_hasta<v_desde OR v_hasta-v_desde>366
    OR v_hasta>(statement_timestamp() AT TIME ZONE 'America/Lima')::date
    OR v_nuevo>v_contado OR coalesce(length(v_referencia),0) NOT BETWEEN 2 AND 160
    OR length(fin005_privado.clave_referencia(v_referencia))<2
    OR length(v_observaciones)>1000
    OR NOT EXISTS (SELECT 1 FROM fin005_privado.custodias WHERE id=v_custodia AND medio='EFECTIVO') THEN
    RAISE EXCEPTION 'Indique la custodia de efectivo, un período válido y la evidencia del recuento.' USING ERRCODE='22023';
  END IF;
  INSERT INTO fin005_privado.recuentos(custodia,origen,desde,hasta,referencia,responsable,contado,
    anterior,esperado,reconocido_periodo,nuevo_declarado,observaciones)
  SELECT v_custodia,v_origen,v_desde,v_hasta,v_referencia,p_actor,v_contado,
    fin005_privado.saldo(v_custodia,v_desde-1),fin005_privado.saldo(v_custodia,v_hasta),
    coalesce(sum(d.importe),0),v_nuevo,v_observaciones
  FROM fin005_privado.documentos d WHERE d.custodia=v_custodia AND d.origen=v_origen
    AND d.estado='CONFIRMADO' AND d.efectiva BETWEEN v_desde AND v_hasta
    AND d.tipo IN ('DONACION','CONSOLIDADO')
  RETURNING id INTO v_id;
  RETURN v_id;
END
$$;

CREATE FUNCTION fin005_privado.confirmar(p_id bigint,p_actor uuid) RETURNS void
LANGUAGE plpgsql VOLATILE SET search_path='' AS $$
DECLARE
  d fin005_privado.documentos%ROWTYPE;
  r fin005_privado.recuentos%ROWTYPE;
  saldo numeric;
BEGIN
  SELECT * INTO STRICT d FROM fin005_privado.documentos WHERE id=p_id FOR UPDATE;
  IF d.estado<>'PENDIENTE' OR d.responsable=p_actor THEN
    RAISE EXCEPTION 'La solicitud debe estar pendiente y requiere otro responsable autorizado.' USING ERRCODE='55000';
  END IF;
  IF EXISTS (SELECT 1 FROM fin005_privado.documentos x WHERE x.custodia=d.custodia
    AND x.estado='CONFIRMADO' AND x.efectiva>d.efectiva) THEN
    RAISE EXCEPTION 'La fecha antecede a movimientos confirmados de esta custodia.' USING ERRCODE='55000';
  END IF;
  IF d.tipo<>'APERTURA' THEN
    saldo:=fin005_privado.saldo(d.custodia,d.efectiva);
    IF saldo IS NULL OR saldo+d.importe*d.signo<0 THEN
      RAISE EXCEPTION 'Se requiere apertura confirmada y saldo suficiente en esta custodia.' USING ERRCODE='55000';
    END IF;
  END IF;
  IF d.recuento IS NOT NULL THEN
    SELECT * INTO STRICT r FROM fin005_privado.recuentos WHERE id=d.recuento;
    IF saldo IS DISTINCT FROM r.esperado OR EXISTS (
      SELECT 1 FROM fin005_privado.documentos x WHERE x.custodia=d.custodia AND x.estado='CONFIRMADO'
        AND x.efectiva<=r.hasta AND x.confirmado_at>r.creado_at
    ) THEN
      RAISE EXCEPTION 'Cambió el saldo observado. Revise el recuento antes de reconocer la recaudación.' USING ERRCODE='55000';
    END IF;
  END IF;
  UPDATE fin005_privado.documentos SET estado='CONFIRMADO',aprobador=p_actor,confirmado_at=statement_timestamp() WHERE id=p_id;
END
$$;

CREATE FUNCTION fin005_privado.registrar_referencia(p_datos jsonb,p_actor uuid) RETURNS bigint
LANGUAGE plpgsql VOLATILE SET search_path='' AS $$
DECLARE
  v_id bigint;
  v_externo bigint := (p_datos->>'externo')::bigint;
  v_fuente text := p_datos->>'fuente';
  v_confirmado boolean;
BEGIN
  CASE v_fuente
    WHEN 'PAGOS' THEN SELECT EXISTS (SELECT 1 FROM public.pagos WHERE id=v_externo) INTO v_confirmado;
    WHEN 'OBLIGACIONES' THEN SELECT EXISTS (SELECT 1 FROM public.montos_por_cobrar WHERE id=v_externo) INTO v_confirmado;
    WHEN 'GASTOS' THEN SELECT EXISTS (SELECT 1 FROM public.gastos WHERE id=v_externo) INTO v_confirmado;
    WHEN 'BANCOS' THEN SELECT EXISTS (SELECT 1 FROM public.movimientos_bancarios WHERE id=v_externo) INTO v_confirmado;
    WHEN 'INGRESOS_INTERNOS' THEN SELECT EXISTS (SELECT 1 FROM public.ingresos_internos WHERE id=v_externo) INTO v_confirmado;
    WHEN 'RECIBOS_HISTORICOS' THEN SELECT EXISTS (SELECT 1 FROM public.recibos_historicos WHERE id=v_externo) INTO v_confirmado;
    ELSE v_confirmado:=false;
  END CASE;
  IF NOT v_confirmado OR (p_datos->>'efectiva')::date>(statement_timestamp() AT TIME ZONE 'America/Lima')::date THEN
    RAISE EXCEPTION 'La referencia legada o su fecha no están disponibles.' USING ERRCODE='22023';
  END IF;
  INSERT INTO fin005_privado.referencias_legadas(fuente,externo,custodia,efectiva,evidencia,responsable)
  VALUES(v_fuente,v_externo,(p_datos->>'custodia')::bigint,(p_datos->>'efectiva')::date,btrim(p_datos->>'evidencia'),p_actor)
  RETURNING id INTO v_id;
  RETURN v_id;
END
$$;

CREATE FUNCTION fin005_privado.atender(p_accion text,p_datos jsonb,p_solicitud uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' SET lock_timeout='4s' AS $$
DECLARE
  v_actor uuid := auth.uid();
  v_permiso fin005_privado.responsables%ROWTYPE;
  v_previa fin005_privado.solicitudes%ROWTYPE;
  v_habilitado boolean;
  v_revision bigint;
  v_consulta_instalacion boolean := false;
  v_id bigint;
  v_entidad text := 'MOVIMIENTO';
  v_evidencia text;
  v_respuesta jsonb;
BEGIN
  IF v_actor IS NOT NULL THEN
    SELECT r.* INTO v_permiso FROM fin005_privado.responsables r
    JOIN public.perfiles p ON p.id=r.usuario AND p.activo WHERE r.usuario=v_actor;
  END IF;
  SELECT habilitado,revision INTO STRICT v_habilitado,v_revision FROM fin005_privado.control WHERE singleton;
  IF v_permiso.consultar IS DISTINCT FROM true AND NOT v_habilitado AND v_revision=0 THEN
    SELECT EXISTS (SELECT 1 FROM public.perfiles p WHERE p.id=v_actor AND p.activo AND p.rol::text='Administrador')
      AND NOT EXISTS (SELECT 1 FROM fin005_privado.responsables)
      AND NOT EXISTS (SELECT 1 FROM fin005_privado.custodias)
      AND NOT EXISTS (SELECT 1 FROM fin005_privado.origenes)
    INTO v_consulta_instalacion;
  END IF;
  IF p_accion='acceso' THEN
    RETURN jsonb_build_object('consultar',v_consulta_instalacion OR coalesce(v_permiso.consultar,false),
      'registrar',coalesce(v_permiso.registrar,false),'aprobar',coalesce(v_permiso.aprobar,false),
      'habilitado',v_habilitado AND coalesce(v_permiso.consultar,false));
  END IF;
  IF v_permiso.consultar IS DISTINCT FROM true AND NOT v_consulta_instalacion THEN
    RAISE EXCEPTION 'El Fondo Santa Rosa requiere un permiso independiente.' USING ERRCODE='42501';
  END IF;
  IF jsonb_typeof(p_datos) IS DISTINCT FROM 'object' OR pg_column_size(p_datos)>9000 THEN
    RAISE EXCEPTION 'Datos incorrectos para el Fondo Santa Rosa.' USING ERRCODE='22023';
  END IF;
  IF v_consulta_instalacion THEN
    -- La verificación de instalación no consulta ni expone datos operativos del fondo.
    IF p_accion IN ('panel','saldo_corte') THEN
      v_respuesta:='[{"moneda":"PEN","saldo":null,"custodias":0,"confirmadas":0,"movimientos":0},
                     {"moneda":"USD","saldo":null,"custodias":0,"confirmadas":0,"movimientos":0}]'::jsonb;
      IF p_accion='saldo_corte' THEN RETURN v_respuesta; END IF;
      RETURN jsonb_build_object('fecha_lima',(statement_timestamp() AT TIME ZONE 'America/Lima')::date,
        'revision',v_revision::text,'custodias','[]'::jsonb,'origenes','[]'::jsonb,'saldos',v_respuesta);
    ELSIF p_accion IN ('listado','reportes','auditoria') THEN
      RETURN '[]'::jsonb;
    END IF;
    RAISE EXCEPTION 'La verificación de instalación solo permite consultar el estado vacío.' USING ERRCODE='42501';
  END IF;
  IF p_accion IN ('panel','listado','reportes','auditoria','saldo_corte') THEN
    RETURN fin005_privado.leer(p_accion,p_datos);
  END IF;
  IF (p_accion='confirmar' AND NOT v_permiso.aprobar) OR (p_accion<>'confirmar' AND NOT v_permiso.registrar) THEN
    RAISE EXCEPTION 'No tiene permiso para esta operación del fondo.' USING ERRCODE='42501';
  END IF;
  IF p_solicitud IS NULL THEN RAISE EXCEPTION 'Se requiere la clave original de solicitud.' USING ERRCODE='22023'; END IF;
  SELECT habilitado INTO STRICT v_habilitado FROM fin005_privado.control WHERE singleton FOR UPDATE;
  SELECT * INTO v_previa FROM fin005_privado.solicitudes WHERE id=p_solicitud;
  IF FOUND THEN
    IF v_previa.actor IS DISTINCT FROM v_actor OR v_previa.accion IS DISTINCT FROM p_accion OR v_previa.datos IS DISTINCT FROM p_datos THEN
      RAISE EXCEPTION 'La clave corresponde a otra solicitud.' USING ERRCODE='23505';
    END IF;
    RETURN v_previa.respuesta;
  END IF;
  IF NOT v_habilitado THEN RAISE EXCEPTION 'Las escrituras del Fondo Santa Rosa están suspendidas.' USING ERRCODE='55000'; END IF;
  UPDATE fin005_privado.control SET revision=revision+1 WHERE singleton;
  v_evidencia:=btrim(coalesce(p_datos->>'evidencia',p_datos->>'referencia',''));
  IF length(v_evidencia) NOT BETWEEN 3 AND 600 THEN
    RAISE EXCEPTION 'Indique evidencia documental de 3 a 600 caracteres.' USING ERRCODE='22023';
  END IF;
  CASE
    WHEN p_accion IN ('apertura','donacion','consolidado','egreso','compensacion') THEN
      v_id:=fin005_privado.registrar_documento(upper(p_accion),p_datos,v_actor);
    WHEN p_accion='recuento' THEN
      v_entidad:='RECUENTO';
      v_id:=fin005_privado.registrar_recuento(p_datos,v_actor);
    WHEN p_accion='vincular' THEN
      v_entidad:='REFERENCIA';
      v_id:=fin005_privado.registrar_referencia(p_datos,p_actor=>v_actor);
    WHEN p_accion='confirmar' THEN
      v_id:=(p_datos->>'id')::bigint;
      PERFORM fin005_privado.confirmar(v_id,v_actor);
    WHEN p_accion='anular' THEN
      UPDATE fin005_privado.documentos SET estado='ANULADO'
      WHERE id=(p_datos->>'id')::bigint AND estado='PENDIENTE' AND responsable=v_actor RETURNING id INTO v_id;
      IF NOT FOUND THEN RAISE EXCEPTION 'Solo el responsable puede anular su solicitud pendiente.' USING ERRCODE='55000'; END IF;
    ELSE
      RAISE EXCEPTION 'Operación del fondo desconocida.' USING ERRCODE='22023';
  END CASE;
  INSERT INTO fin005_privado.eventos(entidad,registro,accion,evidencia,actor)
  VALUES(v_entidad,v_id,p_accion,v_evidencia,v_actor);
  v_respuesta:=jsonb_build_object('id',v_id,'entidad',v_entidad);
  INSERT INTO fin005_privado.solicitudes(id,actor,accion,datos,respuesta)
  VALUES(p_solicitud,v_actor,p_accion,p_datos,v_respuesta);
  RETURN v_respuesta;
EXCEPTION WHEN no_data_found THEN
  RAISE EXCEPTION 'El documento seleccionado no está disponible.' USING ERRCODE='22023';
END
$$;

CREATE FUNCTION public.rpc_fondo_santa_rosa(p_accion text,p_datos jsonb DEFAULT '{}',p_solicitud uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE sql VOLATILE SECURITY INVOKER SET search_path='' AS $$
  SELECT fin005_privado.atender(p_accion,p_datos,p_solicitud)
$$;

REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA fin005_privado FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION fin005_privado.atender(text,jsonb,uuid) TO authenticated;
REVOKE EXECUTE ON FUNCTION public.rpc_fondo_santa_rosa(text,jsonb,uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_fondo_santa_rosa(text,jsonb,uuid) TO authenticated;
NOTIFY pgrst,'reload schema';
COMMIT;
