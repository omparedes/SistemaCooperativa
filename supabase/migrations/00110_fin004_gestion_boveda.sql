BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='30s';

CREATE SCHEMA fin004_privado;
REVOKE ALL ON SCHEMA fin004_privado FROM PUBLIC,anon,authenticated;
GRANT USAGE ON SCHEMA fin004_privado TO authenticated;

CREATE TABLE fin004_privado.aperturas (
  moneda text PRIMARY KEY CHECK (moneda IN ('PEN','USD')),
  importe numeric(14,2) NOT NULL CHECK (importe>=0),
  fecha date NOT NULL,
  evidencia text NOT NULL,
  responsable uuid NOT NULL REFERENCES auth.users,
  registrado_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE TABLE fin004_privado.movimientos (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  origen text NOT NULL CHECK (origen IN ('BOVEDA','BANCO')),
  destino text NOT NULL CHECK (destino IN ('BOVEDA','BANCO')),
  moneda text NOT NULL REFERENCES fin004_privado.aperturas,
  importe numeric(14,2) NOT NULL CHECK (importe>0),
  fecha date NOT NULL,
  estado text NOT NULL DEFAULT 'EN_TRANSITO' CHECK (estado IN ('EN_TRANSITO','RECIBIDO')),
  cuenta_id bigint NOT NULL REFERENCES public.bancos_cuentas,
  banco_movimiento_id bigint UNIQUE REFERENCES public.movimientos_bancarios,
  revierte_id bigint UNIQUE REFERENCES fin004_privado.movimientos,
  responsable uuid NOT NULL REFERENCES auth.users,
  receptor uuid NOT NULL REFERENCES auth.users,
  motivo text NOT NULL,
  observacion text,
  evidencia text NOT NULL,
  registrado_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  recibido_at timestamptz,
  CHECK (origen<>destino AND responsable<>receptor),
  CHECK ((estado='RECIBIDO')=(recibido_at IS NOT NULL)),
  CHECK ((origen='BANCO' OR estado='RECIBIDO')=(banco_movimiento_id IS NOT NULL))
);
CREATE INDEX fin004_movimientos_fecha ON fin004_privado.movimientos(fecha DESC,id DESC);
CREATE INDEX fin004_movimientos_moneda ON fin004_privado.movimientos(moneda);
CREATE UNIQUE INDEX fin004_movimientos_evidencia_unica
  ON fin004_privado.movimientos(cuenta_id,moneda,origen,destino,lower(regexp_replace(btrim(evidencia),'[[:space:]]+',' ','g')));

CREATE TABLE fin004_privado.eventos (
  movimiento_id bigint NOT NULL REFERENCES fin004_privado.movimientos,
  evento text NOT NULL CHECK (evento IN ('ENTREGA','RECEPCION')),
  actor uuid NOT NULL REFERENCES auth.users,
  evidencia text NOT NULL,
  registrado_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  datos jsonb NOT NULL,
  PRIMARY KEY (movimiento_id,evento)
);

CREATE TABLE fin004_privado.arqueos (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  moneda text NOT NULL REFERENCES fin004_privado.aperturas,
  esperado numeric(16,2) NOT NULL CHECK (esperado>=0),
  contado numeric(14,2) NOT NULL CHECK (contado>=0),
  diferencia numeric(16,2) GENERATED ALWAYS AS (contado-esperado) STORED,
  denominaciones jsonb,
  observacion text,
  responsable uuid NOT NULL REFERENCES auth.users,
  registrado_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX fin004_arqueos_moneda ON fin004_privado.arqueos(moneda,id DESC);

CREATE TABLE fin004_privado.justificaciones (
  arqueo_id bigint PRIMARY KEY REFERENCES fin004_privado.arqueos,
  motivo text NOT NULL,
  evidencia text NOT NULL,
  responsable uuid NOT NULL REFERENCES auth.users,
  registrado_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE TABLE fin004_privado.solicitudes (
  id uuid PRIMARY KEY,
  actor uuid NOT NULL REFERENCES auth.users,
  accion text NOT NULL,
  datos jsonb NOT NULL,
  respuesta jsonb NOT NULL
);

CREATE TABLE fin004_privado.control (
  singleton boolean PRIMARY KEY CHECK (singleton),
  habilitado boolean NOT NULL,
  revision bigint NOT NULL DEFAULT 0
);
INSERT INTO fin004_privado.control(singleton,habilitado) VALUES(true,true);

ALTER TABLE fin004_privado.aperturas ENABLE ROW LEVEL SECURITY;
ALTER TABLE fin004_privado.movimientos ENABLE ROW LEVEL SECURITY;
ALTER TABLE fin004_privado.eventos ENABLE ROW LEVEL SECURITY;
ALTER TABLE fin004_privado.arqueos ENABLE ROW LEVEL SECURITY;
ALTER TABLE fin004_privado.justificaciones ENABLE ROW LEVEL SECURITY;
ALTER TABLE fin004_privado.solicitudes ENABLE ROW LEVEL SECURITY;
ALTER TABLE fin004_privado.control ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON ALL TABLES IN SCHEMA fin004_privado FROM PUBLIC,anon,authenticated;

CREATE FUNCTION fin004_privado.habilitado() RETURNS boolean
LANGUAGE sql STABLE SET search_path='' AS $$
  SELECT coalesce((SELECT c.habilitado FROM fin004_privado.control c WHERE c.singleton),false)
$$;

CREATE FUNCTION fin004_privado.es_admin(p_id uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path='' AS $$
  SELECT EXISTS (SELECT 1 FROM public.perfiles p WHERE p.id=p_id AND p.activo AND p.rol::text='Administrador')
$$;

-- El efectivo que sale queda fuera de Bóveda desde la entrega. Solo se abona una vez recibido.
CREATE FUNCTION fin004_privado.saldo(p_moneda text) RETURNS numeric
LANGUAGE sql STABLE SET search_path='' AS $$
  SELECT a.importe + coalesce((
    SELECT sum(CASE WHEN m.origen='BOVEDA' THEN -m.importe
      WHEN m.estado='RECIBIDO' THEN m.importe ELSE 0 END)
    FROM fin004_privado.movimientos m WHERE m.moneda=a.moneda
  ),0)
  FROM fin004_privado.aperturas a WHERE a.moneda=p_moneda
$$;

-- Una fila del libro bancario se coteja una sola vez. Se conserva el efecto del trigger bancario existente.
CREATE FUNCTION fin004_privado.validar_banco(p_id bigint,p_cuenta bigint,p_moneda text,p_tipo text,p_importe numeric,
  p_desde date,p_hasta date,p_registro_minimo timestamptz) RETURNS void
LANGUAGE plpgsql SET search_path='' AS $$
DECLARE
  v_banco record;
  v_referencia text;
BEGIN
  SELECT b.*,c.moneda,c.activo INTO v_banco FROM public.movimientos_bancarios b
  JOIN public.bancos_cuentas c ON c.id=b.cuenta_id WHERE b.id=p_id FOR SHARE OF b,c;

  IF NOT FOUND OR v_banco.deleted_at IS NOT NULL OR NOT v_banco.activo OR v_banco.cuenta_id<>p_cuenta
    OR v_banco.moneda<>p_moneda OR v_banco.tipo<>p_tipo OR v_banco.monto<>p_importe
    OR v_banco.fecha_operacion NOT BETWEEN p_desde AND p_hasta OR v_banco.created_at<p_registro_minimo THEN
    RAISE EXCEPTION 'El movimiento bancario vigente debe coincidir en cuenta, moneda, tipo, importe y fecha.' USING ERRCODE='22023';
  END IF;
  v_referencia := lower(btrim(v_banco.nro_operacion));
  IF coalesce(v_referencia,'')='' THEN
    RAISE EXCEPTION 'Se requiere un número verificable de operación bancaria.' USING ERRCODE='22023';
  END IF;
  IF EXISTS (SELECT 1 FROM public.movimientos_bancarios b
      WHERE b.id<>p_id AND b.cuenta_id=p_cuenta AND b.tipo=p_tipo AND b.deleted_at IS NULL
        AND lower(btrim(b.nro_operacion))=v_referencia)
    OR EXISTS (SELECT 1 FROM fin004_privado.movimientos m WHERE m.banco_movimiento_id=p_id) THEN
    RAISE EXCEPTION 'La referencia bancaria está duplicada o ya se utilizó en Bóveda.' USING ERRCODE='23505';
  END IF;
END
$$;

CREATE FUNCTION fin004_privado.proteger_banco_cotejado() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM fin004_privado.movimientos m WHERE m.banco_movimiento_id=OLD.id) THEN
    IF TG_OP='DELETE' THEN
      RAISE EXCEPTION 'La operación bancaria está vinculada a Bóveda. Registre una compensación auditada.' USING ERRCODE='55000';
    END IF;
    IF ROW(NEW.id,NEW.cuenta_id,NEW.tipo,NEW.monto,NEW.fecha_operacion,NEW.nro_operacion,NEW.deleted_at)
      IS DISTINCT FROM ROW(OLD.id,OLD.cuenta_id,OLD.tipo,OLD.monto,OLD.fecha_operacion,OLD.nro_operacion,OLD.deleted_at) THEN
      RAISE EXCEPTION 'La operación bancaria está vinculada a Bóveda. Registre una compensación auditada.' USING ERRCODE='55000';
    END IF;
  END IF;
  IF TG_OP='DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER trg_fin004_banco_cotejado
BEFORE UPDATE OR DELETE ON public.movimientos_bancarios
FOR EACH ROW EXECUTE FUNCTION fin004_privado.proteger_banco_cotejado();

CREATE FUNCTION fin004_privado.panel() RETURNS jsonb
LANGUAGE sql STABLE SET search_path='' AS $$
  SELECT jsonb_build_object('habilitado',fin004_privado.habilitado(),'caja_habilitada',false,'actor',auth.uid(),
    'saldos',(SELECT jsonb_agg(to_jsonb(s) ORDER BY s.moneda) FROM (
      SELECT c.moneda,a.importe AS inicial,a.fecha AS fecha_apertura,a.evidencia AS evidencia_apertura,
        fin004_privado.saldo(c.moneda) AS saldo,
        coalesce(m.entradas,0) AS entradas,coalesce(m.salidas,0) AS salidas,
        coalesce(m.transito,0) AS transito,coalesce(m.pendientes,0) AS pendientes,
        (SELECT to_jsonb(r) FROM fin004_privado.arqueos r WHERE r.moneda=c.moneda ORDER BY r.id DESC LIMIT 1) AS ultimo_arqueo,
        (SELECT count(*) FROM fin004_privado.arqueos r WHERE r.moneda=c.moneda AND r.diferencia<>0
          AND NOT EXISTS (SELECT 1 FROM fin004_privado.justificaciones j WHERE j.arqueo_id=r.id)) AS diferencias
      FROM (VALUES ('PEN'),('USD')) c(moneda) LEFT JOIN fin004_privado.aperturas a USING (moneda)
      LEFT JOIN LATERAL (
        SELECT sum(m.importe) FILTER (WHERE m.destino='BOVEDA' AND m.estado='RECIBIDO') AS entradas,
          sum(m.importe) FILTER (WHERE m.origen='BOVEDA') AS salidas,
          sum(m.importe) FILTER (WHERE m.estado='EN_TRANSITO') AS transito,
          count(*) FILTER (WHERE m.estado='EN_TRANSITO') AS pendientes
        FROM fin004_privado.movimientos m WHERE m.moneda=c.moneda
      ) m ON true
    ) s),
    'cuentas',coalesce((SELECT jsonb_agg(jsonb_build_object('id',c.id,'nombre',c.nombre_banco||' · '||right(c.numero_cuenta,4),
      'moneda',c.moneda) ORDER BY c.nombre_banco,c.id) FROM public.bancos_cuentas c WHERE c.activo),'[]'),
    'custodios',coalesce((SELECT jsonb_agg(jsonb_build_object('id',p.id,'nombre',coalesce(nullif(trim(p.nombres),''),
      'Administrador')) ORDER BY p.nombres,p.id) FROM public.perfiles p
      WHERE p.activo AND p.rol::text='Administrador' AND p.id<>auth.uid()),'[]'),
    'responsables',coalesce((SELECT jsonb_agg(jsonb_build_object('id',u.id,'nombre',coalesce(p.nombres,'Usuario registrado'))
      ORDER BY p.nombres,u.id)
      FROM (SELECT DISTINCT m.responsable AS id FROM fin004_privado.movimientos m) u
      LEFT JOIN public.perfiles p ON p.id=u.id),'[]'))
$$;

CREATE FUNCTION fin004_privado.atender(p_accion text,p_datos jsonb,p_solicitud uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET lock_timeout='4s' AS $$
DECLARE
  v_actor uuid := auth.uid();
  v_hoy date := (statement_timestamp() AT TIME ZONE 'America/Lima')::date;
  v_moneda text := nullif(p_datos->>'moneda','');
  v_estado text := nullif(p_datos->>'estado','');
  v_origen text := nullif(p_datos->>'origen','');
  v_destino text := nullif(p_datos->>'destino','');
  v_responsable uuid := nullif(p_datos->>'responsable','')::uuid;
  v_desde date;
  v_hasta date;
  v_cursor bigint;
  v_prev fin004_privado.solicitudes%ROWTYPE;
  v_apertura fin004_privado.aperturas%ROWTYPE;
  v_mov fin004_privado.movimientos%ROWTYPE;
  v_original fin004_privado.movimientos%ROWTYPE;
  v_id bigint := (p_datos->>'id')::bigint;
  v_cuenta bigint := (p_datos->>'cuenta_id')::bigint;
  v_banco bigint := (p_datos->>'banco_movimiento_id')::bigint;
  v_receptor uuid := (p_datos->>'receptor')::uuid;
  v_evidencia text := nullif(btrim(p_datos->>'evidencia'),'');
  v_motivo text := nullif(btrim(p_datos->>'motivo'),'');
  v_observacion text := nullif(btrim(p_datos->>'observacion'),'');
  v_importe numeric := (p_datos->>'importe')::numeric;
  v_denominaciones jsonb := nullif(p_datos->'denominaciones','null'::jsonb);
  v_saldo numeric;
  v_resultado jsonb;
BEGIN
  IF NOT fin004_privado.es_admin(v_actor) THEN
    RAISE EXCEPTION 'Acceso reservado a Administración.' USING ERRCODE='42501';
  END IF;
  IF jsonb_typeof(p_datos) IS DISTINCT FROM 'object' OR pg_column_size(p_datos)>12000
     OR v_moneda NOT IN ('PEN','USD') THEN
    RAISE EXCEPTION 'Solicitud inválida.' USING ERRCODE='22023';
  END IF;

  IF p_accion='panel' THEN
    RETURN fin004_privado.panel();
  ELSIF p_accion='movimientos' THEN
    v_desde := coalesce((p_datos->>'desde')::date,v_hoy-30);
    v_hasta := coalesce((p_datos->>'hasta')::date,v_hoy);
    v_cursor := coalesce((p_datos->>'antes_de')::bigint,9223372036854775807);
    IF v_hasta<v_desde OR v_hasta-v_desde>365 THEN
      RAISE EXCEPTION 'Seleccione un intervalo de hasta 366 días.' USING ERRCODE='22023';
    END IF;
    RETURN coalesce((SELECT jsonb_agg(to_jsonb(t) ORDER BY t.id DESC) FROM (
      SELECT m.*,r.nombres AS nombre_responsable,d.nombres AS nombre_receptor,
        c.nombre_banco||' · '||right(c.numero_cuenta,4) AS cuenta,
        b.nro_operacion AS referencia_bancaria,
        (SELECT x.id FROM fin004_privado.movimientos x WHERE x.revierte_id=m.id) AS compensacion_id
      FROM fin004_privado.movimientos m
      JOIN public.bancos_cuentas c ON c.id=m.cuenta_id
      LEFT JOIN public.perfiles r ON r.id=m.responsable LEFT JOIN public.perfiles d ON d.id=m.receptor
      LEFT JOIN public.movimientos_bancarios b ON b.id=m.banco_movimiento_id
      WHERE m.fecha BETWEEN v_desde AND v_hasta AND m.id<v_cursor
        AND (v_moneda IS NULL OR m.moneda=v_moneda)
        AND (v_estado IS NULL OR m.estado=v_estado) AND (v_origen IS NULL OR m.origen=v_origen)
        AND (v_destino IS NULL OR m.destino=v_destino)
        AND (v_responsable IS NULL OR m.responsable=v_responsable)
      ORDER BY m.id DESC LIMIT 51
    ) t),'[]');
  ELSIF p_accion='historial' THEN
    RETURN coalesce((SELECT jsonb_agg(to_jsonb(e) ORDER BY e.registrado_at,e.evento)
      FROM fin004_privado.eventos e WHERE e.movimiento_id=v_id),'[]');
  ELSIF p_accion='diferencias' THEN
    RETURN coalesce((SELECT jsonb_agg(to_jsonb(r) ORDER BY r.id DESC) FROM (
      SELECT a.*,j.motivo AS justificacion,j.evidencia AS evidencia_justificacion
      FROM fin004_privado.arqueos a LEFT JOIN fin004_privado.justificaciones j ON j.arqueo_id=a.id
      WHERE a.diferencia<>0 AND (v_moneda IS NULL OR a.moneda=v_moneda)
        AND a.id<coalesce((p_datos->>'antes_de')::bigint,9223372036854775807)
      ORDER BY a.id DESC LIMIT 26
    ) r),'[]');
  ELSIF p_accion='buscar_banco' THEN
    IF coalesce(length(v_evidencia),0) NOT BETWEEN 2 AND 120 OR v_cuenta IS NULL THEN
      RAISE EXCEPTION 'Seleccione la cuenta e indique el número exacto de operación.' USING ERRCODE='22023';
    END IF;
    RETURN coalesce((SELECT jsonb_agg(to_jsonb(r) ORDER BY r.fecha_operacion DESC,r.id DESC) FROM (
      SELECT b.id,b.tipo,b.fecha_operacion,b.monto,b.nro_operacion,
        EXISTS (SELECT 1 FROM fin004_privado.movimientos m WHERE m.banco_movimiento_id=b.id) AS cotejado
      FROM public.movimientos_bancarios b WHERE b.cuenta_id=v_cuenta AND b.deleted_at IS NULL
        AND lower(btrim(b.nro_operacion))=lower(v_evidencia)
      ORDER BY b.fecha_operacion DESC,b.id DESC LIMIT 20
    ) r),'[]');
  END IF;

  IF NOT fin004_privado.habilitado() THEN
    RAISE EXCEPTION 'Las escrituras de Bóveda están desactivadas.' USING ERRCODE='55000';
  END IF;
  IF p_solicitud IS NULL THEN
    RAISE EXCEPTION 'Falta la clave de solicitud.' USING ERRCODE='22023';
  END IF;
  -- La fila versionada serializa el saldo y la compuerta. Con una instantánea anterior,
  -- los aislamientos superiores a READ COMMITTED abortan en vez de gastar dos veces.
  UPDATE fin004_privado.control SET revision=revision+1 WHERE singleton AND habilitado;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Las escrituras de Bóveda están desactivadas.' USING ERRCODE='55000';
  END IF;
  SELECT * INTO v_prev FROM fin004_privado.solicitudes WHERE id=p_solicitud;
  IF FOUND THEN
    IF v_prev.actor<>v_actor OR v_prev.accion<>p_accion OR v_prev.datos IS DISTINCT FROM p_datos THEN
      RAISE EXCEPTION 'La clave ya corresponde a otra solicitud.' USING ERRCODE='23505';
    END IF;
    RETURN v_prev.respuesta;
  END IF;
  IF v_origen='CAJA' OR v_destino='CAJA' THEN
    RAISE EXCEPTION 'Traslados de Caja bloqueados: no existe saldo operativo transaccional validado.' USING ERRCODE='55000';
  END IF;
  IF length(v_observacion)>2000 OR length(v_motivo)>500 OR length(v_evidencia)>800 THEN
    RAISE EXCEPTION 'El texto excede la longitud permitida.' USING ERRCODE='22023';
  END IF;
  IF p_accion IN ('apertura','entregar','arqueo') AND
    (v_importe IS NULL OR NOT (v_importe>=0 AND v_importe<1000000000000 AND round(v_importe,2)=v_importe)) THEN
    RAISE EXCEPTION 'Ingrese un importe válido de hasta dos decimales.' USING ERRCODE='22023';
  END IF;
  IF p_accion IN ('apertura','entregar','reversar','recibir','justificar')
    AND coalesce(length(v_evidencia),0)<5 THEN
    RAISE EXCEPTION 'Indique la referencia de evidencia.' USING ERRCODE='22023';
  END IF;
  IF p_accion IN ('apertura','entregar','reversar','recibir') THEN
    PERFORM public.fn_validar_cierre_periodo_servidor(v_hoy,NULL,'Custodia de Bóveda');
  END IF;

  IF p_accion='apertura' THEN
    IF v_moneda IS NULL THEN RAISE EXCEPTION 'Indique la moneda.' USING ERRCODE='22023'; END IF;
    INSERT INTO fin004_privado.aperturas(moneda,importe,fecha,evidencia,responsable)
      VALUES(v_moneda,v_importe,v_hoy,v_evidencia,v_actor) RETURNING to_jsonb(aperturas) INTO v_resultado;

  ELSIF p_accion IN ('entregar','reversar') THEN
    IF p_accion='reversar' THEN
      SELECT * INTO v_original FROM fin004_privado.movimientos m WHERE m.id=v_id AND m.estado='RECIBIDO';
      IF NOT FOUND OR v_original.revierte_id IS NOT NULL OR EXISTS (
        SELECT 1 FROM fin004_privado.movimientos m WHERE m.revierte_id=v_id
      ) THEN
        RAISE EXCEPTION 'El movimiento no admite otra reversión.' USING ERRCODE='55000';
      END IF;
      v_origen:=v_original.destino;
      v_destino:=v_original.origen;
      v_moneda:=v_original.moneda;
      v_importe:=v_original.importe;
      v_cuenta:=v_original.cuenta_id;
    END IF;
    IF v_origen IS NULL OR v_destino IS NULL OR v_origen=v_destino
      OR v_origen NOT IN ('BOVEDA','BANCO') OR v_destino NOT IN ('BOVEDA','BANCO')
      OR v_cuenta IS NULL OR v_moneda IS NULL OR v_importe=0 OR coalesce(length(v_motivo),0)<5 THEN
      RAISE EXCEPTION 'Indique origen, destino, cuenta, moneda, importe y motivo.' USING ERRCODE='22023';
    END IF;
    IF v_receptor IS NULL OR v_receptor=v_actor OR NOT fin004_privado.es_admin(v_receptor) THEN
      RAISE EXCEPTION 'El receptor debe ser un Administrador activo distinto de quien entrega.' USING ERRCODE='42501';
    END IF;
    IF EXISTS (SELECT 1 FROM fin004_privado.movimientos m WHERE m.cuenta_id=v_cuenta AND m.moneda=v_moneda
      AND m.origen=v_origen AND m.destino=v_destino
      AND lower(regexp_replace(btrim(m.evidencia),'[[:space:]]+',' ','g'))=
        lower(regexp_replace(v_evidencia,'[[:space:]]+',' ','g'))) THEN
      RAISE EXCEPTION 'La referencia de entrega ya se registró para esta cuenta y trayecto.' USING ERRCODE='23505';
    END IF;
    SELECT * INTO v_apertura FROM fin004_privado.aperturas WHERE moneda=v_moneda;
    IF NOT FOUND THEN RAISE EXCEPTION 'Falta confirmar la apertura de esta moneda.' USING ERRCODE='55000'; END IF;
    PERFORM 1 FROM public.bancos_cuentas c WHERE c.id=v_cuenta AND c.moneda=v_moneda AND c.activo FOR SHARE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Cuenta bancaria inactiva o de otra moneda.' USING ERRCODE='22023'; END IF;
    IF v_origen='BANCO' THEN
      PERFORM fin004_privado.validar_banco(v_banco,v_cuenta,v_moneda,'Egreso',v_importe,
        v_apertura.fecha,v_hoy,v_apertura.registrado_at);
      PERFORM public.fn_validar_cierre_periodo_servidor(
        (SELECT b.fecha_operacion FROM public.movimientos_bancarios b WHERE b.id=v_banco),v_hoy,'Retiro bancario a Bóveda');
    ELSE
      IF v_banco IS NOT NULL THEN
        RAISE EXCEPTION 'Coteje el depósito bancario al confirmar su recepción.' USING ERRCODE='22023';
      END IF;
      IF fin004_privado.saldo(v_moneda)<v_importe THEN
        RAISE EXCEPTION 'Efectivo insuficiente en Bóveda.' USING ERRCODE='55000';
      END IF;
    END IF;
    INSERT INTO fin004_privado.movimientos(origen,destino,moneda,importe,fecha,cuenta_id,banco_movimiento_id,
      revierte_id,responsable,receptor,motivo,observacion,evidencia)
    VALUES(v_origen,v_destino,v_moneda,v_importe,v_hoy,v_cuenta,v_banco,
      CASE WHEN p_accion='reversar' THEN v_id END,v_actor,v_receptor,v_motivo,v_observacion,v_evidencia)
    RETURNING * INTO v_mov;
    INSERT INTO fin004_privado.eventos(movimiento_id,evento,actor,evidencia,datos)
      VALUES(v_mov.id,'ENTREGA',v_actor,v_evidencia,to_jsonb(v_mov));
    v_resultado:=to_jsonb(v_mov);

  ELSIF p_accion='recibir' THEN
    SELECT * INTO v_mov FROM fin004_privado.movimientos WHERE id=v_id FOR UPDATE;
    IF NOT FOUND OR v_mov.estado<>'EN_TRANSITO' THEN
      RAISE EXCEPTION 'El movimiento no está pendiente de recepción.' USING ERRCODE='55000';
    END IF;
    IF v_actor<>v_mov.receptor THEN
      RAISE EXCEPTION 'Solo el receptor designado puede confirmar la recepción.' USING ERRCODE='42501';
    END IF;
    IF v_mov.destino='BANCO' THEN
      PERFORM fin004_privado.validar_banco(v_banco,v_mov.cuenta_id,v_mov.moneda,'Ingreso',v_mov.importe,
        v_mov.fecha,v_hoy,v_mov.registrado_at);
      PERFORM public.fn_validar_cierre_periodo_servidor(
        (SELECT b.fecha_operacion FROM public.movimientos_bancarios b WHERE b.id=v_banco),v_hoy,'Depósito de Bóveda');
    ELSIF v_banco IS NOT NULL AND v_banco<>v_mov.banco_movimiento_id THEN
      RAISE EXCEPTION 'La operación de retiro ya fue cotejada al entregar.' USING ERRCODE='22023';
    END IF;
    UPDATE fin004_privado.movimientos SET estado='RECIBIDO',recibido_at=clock_timestamp(),
      banco_movimiento_id=coalesce(banco_movimiento_id,v_banco) WHERE id=v_id RETURNING * INTO v_mov;
    INSERT INTO fin004_privado.eventos(movimiento_id,evento,actor,evidencia,datos)
      VALUES(v_mov.id,'RECEPCION',v_actor,v_evidencia,to_jsonb(v_mov));
    v_resultado:=to_jsonb(v_mov);

  ELSIF p_accion='arqueo' THEN
    v_saldo:=fin004_privado.saldo(v_moneda);
    IF v_saldo IS NULL THEN RAISE EXCEPTION 'Falta confirmar la apertura de esta moneda.' USING ERRCODE='55000'; END IF;
    IF v_denominaciones IS NOT NULL THEN
      IF jsonb_typeof(v_denominaciones)<>'object' THEN
        RAISE EXCEPTION 'Denominaciones inválidas.' USING ERRCODE='22023';
      END IF;
      IF EXISTS (SELECT 1 FROM jsonb_each(v_denominaciones) d
        WHERE d.key !~ '^[0-9]{1,4}(\.[0-9]{1,2})?$' OR jsonb_typeof(d.value)<>'number'
          OR d.value::text !~ '^[0-9]{1,7}$') THEN
        RAISE EXCEPTION 'Cada denominación requiere un valor y una cantidad entera.' USING ERRCODE='22023';
      END IF;
      IF EXISTS (SELECT 1 FROM jsonb_each(v_denominaciones) d WHERE d.key::numeric<=0)
        OR (SELECT coalesce(sum(d.key::numeric * d.value::text::numeric),0) FROM jsonb_each(v_denominaciones) d)<>v_importe THEN
        RAISE EXCEPTION 'Las denominaciones no coinciden con el importe contado.' USING ERRCODE='22023';
      END IF;
    END IF;
    IF v_saldo<>v_importe AND coalesce(length(v_observacion),0)<5 THEN
      RAISE EXCEPTION 'Describa la diferencia observada.' USING ERRCODE='22023';
    END IF;
    INSERT INTO fin004_privado.arqueos(moneda,esperado,contado,denominaciones,observacion,responsable)
      VALUES(v_moneda,v_saldo,v_importe,v_denominaciones,v_observacion,v_actor)
      RETURNING to_jsonb(arqueos) INTO v_resultado;

  ELSIF p_accion='justificar' THEN
    IF coalesce(length(v_motivo),0)<5 OR NOT EXISTS (SELECT 1 FROM fin004_privado.arqueos
      WHERE id=v_id AND diferencia<>0 AND responsable<>v_actor) THEN
      RAISE EXCEPTION 'Una diferencia requiere justificación de otro Administrador y motivo.' USING ERRCODE='22023';
    END IF;
    INSERT INTO fin004_privado.justificaciones(arqueo_id,motivo,evidencia,responsable)
      VALUES(v_id,v_motivo,v_evidencia,v_actor) RETURNING to_jsonb(justificaciones) INTO v_resultado;
  ELSE
    RAISE EXCEPTION 'Acción inválida.' USING ERRCODE='22023';
  END IF;

  INSERT INTO fin004_privado.solicitudes(id,actor,accion,datos,respuesta)
    VALUES(p_solicitud,v_actor,p_accion,p_datos,v_resultado);
  RETURN v_resultado;
END
$$;

REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA fin004_privado FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION fin004_privado.atender(text,jsonb,uuid) TO authenticated;
CREATE FUNCTION public.rpc_boveda(p_accion text,p_datos jsonb DEFAULT '{}',p_solicitud uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$
  SELECT fin004_privado.atender(p_accion,p_datos,p_solicitud)
$$;
REVOKE ALL ON FUNCTION public.rpc_boveda(text,jsonb,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_boveda(text,jsonb,uuid) TO authenticated;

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
      SELECT 1 FROM public.perfiles p WHERE p.id=auth.uid() AND p.activo AND p.rol::text='Administrador'),
    'boveda',fin004_privado.es_admin(auth.uid())
  );
$function$;

NOTIFY pgrst,'reload schema';
COMMIT;
