BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='30s';

CREATE SCHEMA fin0041_privado;
REVOKE ALL ON SCHEMA fin0041_privado FROM PUBLIC,anon,authenticated;
GRANT USAGE ON SCHEMA fin0041_privado TO authenticated;

CREATE TABLE fin0041_privado.control (
  singleton boolean PRIMARY KEY CHECK (singleton),
  fase text NOT NULL DEFAULT 'INSTALADO'
    CHECK (fase IN ('INSTALADO','OBSERVACION','PROTECCION','OPERATIVO','SUSPENDIDO'))
);
INSERT INTO fin0041_privado.control(singleton) VALUES(true);

CREATE TABLE fin0041_privado.fases_historial (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  anterior text NOT NULL,
  nueva text NOT NULL,
  evidencia text NOT NULL,
  operador text NOT NULL DEFAULT session_user,
  fecha timestamptz NOT NULL DEFAULT statement_timestamp()
);

CREATE TABLE fin0041_privado.contingencias (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  movimiento_id bigint NOT NULL REFERENCES fin004_privado.movimientos,
  tipo text NOT NULL CHECK (tipo IN ('REASIGNAR','DEVOLVER_ORIGEN')),
  receptor_anterior uuid NOT NULL REFERENCES auth.users,
  nuevo_receptor uuid REFERENCES auth.users,
  solicitante uuid NOT NULL REFERENCES auth.users,
  motivo text NOT NULL,
  evidencia text NOT NULL,
  solicitada_at timestamptz NOT NULL,
  confirmante uuid REFERENCES auth.users,
  evidencia_confirmacion text,
  confirmada_at timestamptz,
  rechazante uuid REFERENCES auth.users,
  evidencia_rechazo text,
  rechazada_at timestamptz,
  CHECK ((tipo='REASIGNAR')=(nuevo_receptor IS NOT NULL)),
  CHECK ((confirmante IS NULL)=(confirmada_at IS NULL)),
  CHECK ((rechazante IS NULL)=(rechazada_at IS NULL)),
  CHECK (confirmante IS NULL OR confirmante<>solicitante),
  CHECK (rechazante IS NULL OR rechazante<>solicitante),
  CHECK (confirmada_at IS NULL OR rechazada_at IS NULL)
);
CREATE UNIQUE INDEX fin0041_contingencia_pendiente
  ON fin0041_privado.contingencias(movimiento_id) WHERE confirmada_at IS NULL AND rechazada_at IS NULL;

CREATE TABLE fin0041_privado.aperturas (
  fecha date NOT NULL,
  moneda text NOT NULL CHECK (moneda IN ('PEN','USD')),
  apertura_caja_id bigint UNIQUE REFERENCES public.caja_aperturas,
  importe_usd numeric(14,2) CHECK (importe_usd>=0),
  esperado_anterior numeric,
  actor uuid NOT NULL REFERENCES auth.users,
  evidencia text NOT NULL,
  confirmado_at timestamptz NOT NULL,
  PRIMARY KEY(fecha,moneda),
  CHECK ((moneda='PEN' AND apertura_caja_id IS NOT NULL AND importe_usd IS NULL) OR
    (moneda='USD' AND apertura_caja_id IS NULL AND importe_usd IS NOT NULL))
);

CREATE TABLE fin0041_privado.arqueos (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  fecha date NOT NULL,
  moneda text NOT NULL,
  esperado numeric NOT NULL,
  contado numeric(14,2) NOT NULL CHECK (contado>=0),
  evidencia text NOT NULL,
  actor uuid NOT NULL REFERENCES auth.users,
  registrado_at timestamptz NOT NULL,
  FOREIGN KEY(fecha,moneda) REFERENCES fin0041_privado.aperturas
);

CREATE TABLE fin0041_privado.clasificaciones (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  tabla text NOT NULL,
  registro bigint NOT NULL,
  anterior jsonb NOT NULL,
  nuevo jsonb NOT NULL,
  actor uuid NOT NULL REFERENCES auth.users,
  registrado_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

ALTER TABLE fin0041_privado.control ENABLE ROW LEVEL SECURITY;
ALTER TABLE fin0041_privado.fases_historial ENABLE ROW LEVEL SECURITY;
ALTER TABLE fin0041_privado.contingencias ENABLE ROW LEVEL SECURITY;
ALTER TABLE fin0041_privado.aperturas ENABLE ROW LEVEL SECURITY;
ALTER TABLE fin0041_privado.arqueos ENABLE ROW LEVEL SECURITY;
ALTER TABLE fin0041_privado.clasificaciones ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON ALL TABLES IN SCHEMA fin0041_privado FROM PUBLIC,anon,authenticated;

ALTER TABLE public.gastos
  ADD COLUMN medio_pago text NOT NULL DEFAULT 'SIN_DETERMINAR' CHECK (medio_pago IN ('EFECTIVO','TRANSFERENCIA','OTRO','SIN_DETERMINAR')),
  ADD COLUMN evidencia_medio_pago text,
  ADD COLUMN banco_movimiento_id bigint UNIQUE REFERENCES public.movimientos_bancarios,
  ADD CHECK (banco_movimiento_id IS NULL OR medio_pago='TRANSFERENCIA');
ALTER TABLE public.recaudacion_abonos
  ADD COLUMN medio_pago text NOT NULL DEFAULT 'SIN_DETERMINAR' CHECK (medio_pago IN ('EFECTIVO','TRANSFERENCIA','OTRO','SIN_DETERMINAR')),
  ADD COLUMN evidencia_medio_pago text,
  ADD COLUMN banco_movimiento_id bigint UNIQUE REFERENCES public.movimientos_bancarios,
  ADD CHECK (medio_pago<>'EFECTIVO' OR coalesce(length(btrim(evidencia_medio_pago)),0)>=5),
  ADD CHECK (banco_movimiento_id IS NULL OR medio_pago='TRANSFERENCIA');

ALTER TABLE fin004_privado.movimientos
  ALTER COLUMN cuenta_id DROP NOT NULL,
  ADD COLUMN devuelto_at timestamptz,
  DROP CONSTRAINT movimientos_origen_check,
  DROP CONSTRAINT movimientos_destino_check,
  DROP CONSTRAINT movimientos_estado_check,
  DROP CONSTRAINT movimientos_check2,
  ADD CHECK (estado IN ('EN_TRANSITO','RECIBIDO','DEVUELTO')),
  ADD CHECK ((estado='DEVUELTO')=(devuelto_at IS NOT NULL)),
  ADD CHECK (estado<>'DEVUELTO' OR origen='CAJA' OR destino='CAJA'),
  ADD CHECK ((origen='BOVEDA' AND destino IN ('BANCO','CAJA')) OR (destino='BOVEDA' AND origen IN ('BANCO','CAJA'))),
  ADD CHECK ((origen='BANCO' OR destino='BANCO')=(cuenta_id IS NOT NULL)),
  ADD CHECK ((origen='BANCO' OR (destino='BANCO' AND estado='RECIBIDO'))=(banco_movimiento_id IS NOT NULL));

CREATE UNIQUE INDEX fin0041_caja_evidencia
  ON fin004_privado.movimientos(moneda,origen,destino,lower(regexp_replace(btrim(evidencia),'[[:space:]]+',' ','g')))
  WHERE cuenta_id IS NULL;

CREATE FUNCTION fin0041_privado.ahora() RETURNS timestamptz
LANGUAGE sql VOLATILE SET search_path='' AS $$ SELECT statement_timestamp() $$;

CREATE FUNCTION fin0041_privado.fase() RETURNS text
LANGUAGE sql STABLE SET search_path='' AS $$
  SELECT coalesce((SELECT c.fase FROM fin0041_privado.control c WHERE singleton),'INSTALADO')
$$;

CREATE FUNCTION fin0041_privado.protegido() RETURNS boolean
LANGUAGE sql STABLE SET search_path='' AS $$
  SELECT fin0041_privado.fase() IN ('PROTECCION','OPERATIVO','SUSPENDIDO')
$$;

CREATE FUNCTION fin0041_privado.autorizado() RETURNS boolean
LANGUAGE sql STABLE SET search_path='' AS $$
  SELECT fin004_privado.habilitado() AND fin0041_privado.fase()='OPERATIVO'
$$;

-- Usa la misma fila que 00110. NOWAIT evita ciclos con las RPC legadas que
-- bloquean deudores o los registros operativos antes de llegar al DML.
CREATE FUNCTION fin0041_privado.bloquear() RETURNS void
LANGUAGE plpgsql VOLATILE SET search_path='' AS $$
BEGIN
  PERFORM 1 FROM fin004_privado.control WHERE singleton FOR UPDATE NOWAIT;
  UPDATE fin004_privado.control SET revision=revision+1 WHERE singleton;
  IF NOT FOUND THEN RAISE EXCEPTION 'Falta la compuerta de custodia.' USING ERRCODE='55000'; END IF;
EXCEPTION WHEN lock_not_available THEN
  RAISE EXCEPTION 'Caja está registrando otra operación. Reintente la misma operación.' USING ERRCODE='55P03';
END
$$;

CREATE FUNCTION fin0041_privado.serie(p_fecha date,p_moneda text)
RETURNS TABLE(cobros numeric,gastos numeric,abonos numeric,ajustes numeric,enviados numeric,recibidos numeric,
  transito numeric,indeterminados bigint,actividad bigint)
LANGUAGE sql STABLE SET search_path='' AS $$
  WITH f AS (
    SELECT p_fecha::timestamp AT TIME ZONE 'America/Lima' desde,
      (p_fecha+1)::timestamp AT TIME ZONE 'America/Lima' hasta
  ), flujos AS (
    SELECT 'COBRO' tipo,p.monto_total importe,p.metodo_pago='Efectivo' efectivo,
      p.metodo_pago NOT IN ('Efectivo','Transferencia') AND p.monto_total<>0 desconocido
    FROM public.pagos p CROSS JOIN f WHERE p_moneda='PEN' AND p.deleted_at IS NULL AND p.monto_total<>0
      AND p.fecha_pago>=f.desde AND p.fecha_pago<f.hasta
    UNION ALL
    SELECT 'COBRO',p.monto,p.metodo_pago='Efectivo',p.metodo_pago NOT IN ('Efectivo','Transferencia')
    FROM public.ingresos_internos p CROSS JOIN f WHERE p_moneda='PEN' AND p.deleted_at IS NULL
      AND p.fecha_ingreso>=f.desde AND p.fecha_ingreso<f.hasta
    UNION ALL
    SELECT 'GASTO',g.monto,g.medio_pago='EFECTIVO',g.medio_pago IN ('SIN_DETERMINAR','OTRO')
    FROM public.gastos g WHERE p_moneda='PEN' AND g.deleted_at IS NULL AND g.fecha=p_fecha
    UNION ALL
    SELECT 'ABONO',a.monto,a.medio_pago='EFECTIVO',a.medio_pago IN ('SIN_DETERMINAR','OTRO')
    FROM public.recaudacion_abonos a CROSS JOIN f WHERE p_moneda='PEN' AND a.deleted_at IS NULL
      AND a.fecha>=f.desde AND a.fecha<f.hasta
    UNION ALL
    SELECT 'AJUSTE',CASE a.tipo WHEN 'FALTANTE' THEN -a.monto ELSE a.monto END,true,false
    FROM public.caja_ajustes a WHERE p_moneda='PEN' AND a.fecha=p_fecha
  ), movimientos AS (
    SELECT coalesce(sum(m.importe) FILTER (WHERE m.fecha=p_fecha AND m.origen='CAJA'),0) enviados,
      coalesce(sum(m.importe) FILTER (WHERE (m.destino='CAJA' AND m.recibido_at>=f.desde AND m.recibido_at<f.hasta)
        OR (m.origen='CAJA' AND m.devuelto_at>=f.desde AND m.devuelto_at<f.hasta)),0) recibidos,
      coalesce(sum(m.importe) FILTER (WHERE coalesce(m.recibido_at,m.devuelto_at) IS NULL
        OR coalesce(m.recibido_at,m.devuelto_at)>=f.hasta),0) transito
    FROM fin004_privado.movimientos m CROSS JOIN f WHERE m.moneda=p_moneda AND m.fecha<=p_fecha
      AND (m.origen='CAJA' OR m.destino='CAJA')
  )
  SELECT coalesce(sum(f.importe) FILTER (WHERE f.tipo='COBRO' AND f.efectivo),0),
    coalesce(sum(f.importe) FILTER (WHERE f.tipo='GASTO' AND f.efectivo),0),
    coalesce(sum(f.importe) FILTER (WHERE f.tipo='ABONO' AND f.efectivo),0),
    coalesce(sum(f.importe) FILTER (WHERE f.tipo='AJUSTE'),0),
    m.enviados,m.recibidos,m.transito,count(*) FILTER (WHERE f.desconocido),count(f.tipo)
  FROM movimientos m LEFT JOIN flujos f ON true GROUP BY m.enviados,m.recibidos,m.transito
$$;

CREATE FUNCTION fin0041_privado.estado(p_fecha date,p_moneda text) RETURNS jsonb
LANGUAGE sql VOLATILE SET search_path='' AS $$
  SELECT jsonb_build_object('fecha',p_fecha,'moneda',p_moneda,
    'fase',fin0041_privado.fase(),'proteccion_activa',fin0041_privado.protegido(),
    'fuente_preparada',a.fecha IS NOT NULL OR p_fecha=(fin0041_privado.ahora() AT TIME ZONE 'America/Lima')::date,
    'traslados_autorizados',fin0041_privado.autorizado(),'apertura_confirmada',a.fecha IS NOT NULL,
    'apertura',coalesce(c.monto_inicial,a.importe_usd),'contado',arqueo.contado,
    'esperado_anterior',a.esperado_anterior,'diferencia_apertura',coalesce(c.monto_inicial,a.importe_usd)-a.esperado_anterior,
    'disponible',CASE WHEN s.indeterminados=0 THEN
      coalesce(c.monto_inicial,a.importe_usd)+s.cobros+s.abonos-s.gastos+s.ajustes-s.enviados+s.recibidos END,
    'cobros_efectivos',s.cobros,'gastos_efectivos',s.gastos,'abonos_efectivos',s.abonos,'ajustes',s.ajustes,
    'traslados_enviados',s.enviados,'traslados_recibidos',s.recibidos,'transito',s.transito,
    'indeterminados',s.indeterminados,'actividad',s.actividad,
    'diferencia_arqueo',arqueo.contado-arqueo.esperado,'salida_confirmable',s.indeterminados=0 AND a.fecha IS NOT NULL)
  FROM fin0041_privado.serie(p_fecha,p_moneda) s
  LEFT JOIN fin0041_privado.aperturas a ON a.fecha=p_fecha AND a.moneda=p_moneda
  LEFT JOIN public.caja_aperturas c ON c.id=a.apertura_caja_id
  LEFT JOIN LATERAL (SELECT a2.contado,a2.esperado FROM fin0041_privado.arqueos a2
    WHERE a2.fecha=p_fecha AND a2.moneda=p_moneda ORDER BY a2.id DESC LIMIT 1) arqueo ON true
$$;

CREATE FUNCTION fin0041_privado.validar_disponible(p_fecha date,p_moneda text,p_importe numeric DEFAULT 0)
RETURNS void LANGUAGE plpgsql VOLATILE SET search_path='' AS $$
DECLARE v jsonb := fin0041_privado.estado(p_fecha,p_moneda);
BEGIN
  IF NOT (v->>'apertura_confirmada')::boolean THEN
    RAISE EXCEPTION 'Caja requiere apertura confirmada para la moneda y fecha.' USING ERRCODE='55000';
  END IF;
  IF v->>'disponible' IS NULL THEN
    RAISE EXCEPTION 'Caja tiene operaciones con medio de pago indeterminado.' USING ERRCODE='55000';
  END IF;
  IF (v->>'disponible')::numeric < p_importe THEN
    RAISE EXCEPTION 'Efectivo insuficiente en Caja.' USING ERRCODE='55000';
  END IF;
END
$$;

-- Disponible solo al propietario de la instalación; cada transición deja evidencia.
CREATE FUNCTION fin0041_privado.transicionar(p_fase text,p_evidencia text) RETURNS text
LANGUAGE plpgsql VOLATILE SET search_path='' AS $$
DECLARE
  v_anterior text;
  v_tabla text;
  v_hoy date := (fin0041_privado.ahora() AT TIME ZONE 'America/Lima')::date;
BEGIN
  IF coalesce(length(btrim(p_evidencia)),0) NOT BETWEEN 5 AND 800 THEN
    RAISE EXCEPTION 'Registre evidencia de autorización de la fase.' USING ERRCODE='22023';
  END IF;
  IF p_fase='PROTECCION' AND fin0041_privado.fase()='OBSERVACION' THEN
    -- La entrada a custodia exige pausa de escritores. El trigger activado
    -- por catálogo obliga a serializar incluso si el escritor conserva una
    -- instantánea anterior de la fase. El cambio de revisión fuerza su aborto.
    LOCK TABLE public.pagos,public.ingresos_internos,public.gastos,public.recaudacion_abonos,
      public.caja_aperturas,public.caja_ajustes,public.movimientos_bancarios IN SHARE ROW EXCLUSIVE MODE NOWAIT;
  END IF;
  PERFORM fin0041_privado.bloquear();
  v_anterior:=fin0041_privado.fase();
  IF p_fase IS NULL OR NOT (
    (v_anterior='INSTALADO' AND p_fase='OBSERVACION')
    OR (v_anterior='OBSERVACION' AND p_fase='PROTECCION')
    OR (v_anterior='PROTECCION' AND p_fase='OPERATIVO')
    OR (v_anterior IN ('OPERATIVO','PROTECCION') AND p_fase='SUSPENDIDO')
    OR (v_anterior='SUSPENDIDO' AND p_fase='PROTECCION')
  ) THEN
    RAISE EXCEPTION 'Transición de custodia no autorizada.' USING ERRCODE='55000';
  END IF;
  IF p_fase='OPERATIVO' AND NOT EXISTS (
    SELECT 1 FROM fin0041_privado.aperturas a WHERE a.fecha=v_hoy
      AND (fin0041_privado.estado(v_hoy,a.moneda)->>'disponible')::numeric>=0
  ) THEN
    RAISE EXCEPTION 'La operación requiere una apertura del día con saldo confirmado.' USING ERRCODE='55000';
  END IF;
  IF v_anterior='OBSERVACION' AND p_fase='PROTECCION' THEN
    FOREACH v_tabla IN ARRAY ARRAY['pagos','ingresos_internos','gastos','recaudacion_abonos',
      'caja_aperturas','caja_ajustes','movimientos_bancarios'] LOOP
      EXECUTE format('ALTER TABLE public.%I ENABLE TRIGGER fin0041_guardar_custodia',v_tabla);
    END LOOP;
  END IF;
  UPDATE fin0041_privado.control SET fase=p_fase WHERE singleton;
  INSERT INTO fin0041_privado.fases_historial(anterior,nueva,evidencia) VALUES(v_anterior,p_fase,btrim(p_evidencia));
  RETURN p_fase;
END
$$;

CREATE FUNCTION fin0041_privado.guarda_sentencia() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' AS $$
BEGIN
  PERFORM fin0041_privado.bloquear();
  RETURN NULL;
END
$$;

CREATE FUNCTION fin0041_privado.guarda_saldo() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' AS $$
DECLARE
  v_hoy date := (fin0041_privado.ahora() AT TIME ZONE 'America/Lima')::date;
  v_apertura numeric;
BEGIN
  IF NOT fin0041_privado.protegido() THEN RETURN NULL; END IF;
  SELECT c.monto_inicial INTO v_apertura FROM fin0041_privado.aperturas a
  JOIN public.caja_aperturas c ON c.id=a.apertura_caja_id WHERE a.fecha=v_hoy AND a.moneda='PEN';
  IF FOUND AND EXISTS (SELECT 1 FROM fin0041_privado.serie(v_hoy,'PEN') s
    WHERE v_apertura+s.cobros+s.abonos-s.gastos+s.ajustes-s.enviados+s.recibidos<0) THEN
    RAISE EXCEPTION 'La operación dejaría el efectivo confirmado de Caja en negativo.' USING ERRCODE='55000';
  END IF;
  RETURN NULL;
END
$$;

CREATE FUNCTION fin0041_privado.fin_fecha(p_tabla text,p_fila jsonb) RETURNS date
LANGUAGE sql STABLE SET search_path='' AS $$
  SELECT CASE p_tabla
    WHEN 'pagos' THEN ((p_fila->>'fecha_pago')::timestamptz AT TIME ZONE 'America/Lima')::date
    WHEN 'ingresos_internos' THEN ((p_fila->>'fecha_ingreso')::timestamptz AT TIME ZONE 'America/Lima')::date
    WHEN 'recaudacion_abonos' THEN ((p_fila->>'fecha')::timestamptz AT TIME ZONE 'America/Lima')::date
    ELSE (p_fila->>'fecha')::date END
$$;

CREATE FUNCTION fin0041_privado.guarda_fila() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' AS $$
DECLARE
  anterior jsonb := CASE WHEN TG_OP<>'INSERT' THEN to_jsonb(OLD) END;
  nuevo jsonb := CASE WHEN TG_OP<>'DELETE' THEN to_jsonb(NEW) END;
  f_anterior date := fin0041_privado.fin_fecha(TG_TABLE_NAME,anterior);
  f_nueva date := fin0041_privado.fin_fecha(TG_TABLE_NAME,nuevo);
  v_hoy date := (fin0041_privado.ahora() AT TIME ZONE 'America/Lima')::date;
  v_material text[] := ARRAY['fecha_pago','fecha_ingreso','fecha','monto','monto_total','monto_inicial','metodo_pago',
    'medio_pago','tipo','banco_movimiento_id','deleted_at'];
  v_banco bigint := (nuevo->>'banco_movimiento_id')::bigint;
  v_grupo text := CASE WHEN TG_TABLE_NAME='gastos' THEN 'Egreso' ELSE 'Ingreso' END;
  v_tipo text;
  v_old_id bigint := (anterior->>'id')::bigint;
  v_new_id bigint := (nuevo->>'id')::bigint;
  v_material_cambio boolean := TG_OP<>'UPDATE' OR EXISTS (
    SELECT 1 FROM unnest(v_material) k WHERE anterior->k IS DISTINCT FROM nuevo->k);
  v_caja_material boolean := TG_TABLE_NAME IN ('caja_ajustes','caja_aperturas')
    OR anterior->>'metodo_pago'='Efectivo' OR nuevo->>'metodo_pago'='Efectivo'
    OR anterior->>'medio_pago' IN ('EFECTIVO','SIN_DETERMINAR','OTRO')
    OR nuevo->>'medio_pago' IN ('EFECTIVO','SIN_DETERMINAR','OTRO');
BEGIN
  IF NOT fin0041_privado.protegido() AND v_banco IS NULL AND anterior->>'banco_movimiento_id' IS NULL THEN
    IF TG_OP='DELETE' THEN RETURN OLD; END IF;
    RETURN NEW;
  END IF;
  IF NOT fin0041_privado.protegido() THEN PERFORM fin0041_privado.bloquear(); END IF;
  IF TG_TABLE_NAME='caja_aperturas' AND TG_OP<>'INSERT' AND EXISTS (
    SELECT 1 FROM fin0041_privado.aperturas a WHERE a.apertura_caja_id=v_old_id
  ) AND (TG_OP='DELETE' OR f_nueva IS DISTINCT FROM f_anterior
    OR nuevo->>'monto_inicial' IS DISTINCT FROM anterior->>'monto_inicial') THEN
    RAISE EXCEPTION 'La apertura confirmada exige revisión administrativa y conserva el recuento original.' USING ERRCODE='55000';
  END IF;
  IF v_material_cambio AND (
    EXISTS (SELECT 1 FROM fin0041_privado.aperturas a WHERE a.moneda='PEN'
      AND a.fecha IN (f_anterior,f_nueva) AND a.fecha<v_hoy)
    OR (v_caja_material AND least(f_anterior,f_nueva)<v_hoy AND
      EXISTS (SELECT 1 FROM fin0041_privado.aperturas a WHERE a.moneda='PEN' AND a.fecha>=least(f_anterior,f_nueva)))
  ) THEN
    RAISE EXCEPTION 'La fecha pertenece a una jornada de Caja confirmada anterior.' USING ERRCODE='55000';
  END IF;
  IF v_material_cambio AND v_caja_material AND greatest(f_anterior,f_nueva)>v_hoy
    AND EXISTS (SELECT 1 FROM fin0041_privado.aperturas a WHERE a.moneda='PEN' AND a.fecha=v_hoy) THEN
    RAISE EXCEPTION 'Una operación de efectivo de Caja confirmada no puede programarse a futuro.' USING ERRCODE='55000';
  END IF;
  IF TG_TABLE_NAME='gastos' AND f_nueva=v_hoy AND nuevo->>'deleted_at' IS NULL
    AND nuevo->>'medio_pago' IN ('SIN_DETERMINAR','OTRO') AND fin0041_privado.autorizado()
    AND EXISTS (SELECT 1 FROM fin0041_privado.aperturas a WHERE a.fecha=v_hoy AND a.moneda='PEN') THEN
    RAISE EXCEPTION 'Indique el medio material del gasto antes de afectar Caja confirmada.' USING ERRCODE='55000';
  END IF;
  IF anterior->>'banco_movimiento_id' IS NOT NULL AND
    anterior->>'banco_movimiento_id' IS DISTINCT FROM nuevo->>'banco_movimiento_id' THEN
    RAISE EXCEPTION 'La referencia de Banco ya fue registrada y requiere una corrección auditada.' USING ERRCODE='55000';
  END IF;
  IF v_banco IS NOT NULL THEN
    SELECT b.tipo INTO v_tipo FROM public.movimientos_bancarios b JOIN public.bancos_cuentas c ON c.id=b.cuenta_id
      WHERE b.id=v_banco AND b.deleted_at IS NULL AND b.tipo=v_grupo AND c.moneda='PEN'
        AND b.monto=(nuevo->>'monto')::numeric AND b.fecha_operacion=f_nueva
        AND length(btrim(b.nro_operacion))>0 FOR SHARE OF b;
    IF v_tipo IS NULL THEN
      RAISE EXCEPTION 'La referencia de Banco debe coincidir en fecha, moneda, importe y tipo.' USING ERRCODE='22023';
    END IF;
    IF EXISTS (SELECT 1 FROM fin004_privado.movimientos m WHERE m.banco_movimiento_id=v_banco)
      OR EXISTS (SELECT 1 FROM public.gastos g WHERE g.banco_movimiento_id=v_banco AND (TG_TABLE_NAME<>'gastos' OR g.id<>v_new_id))
      OR EXISTS (SELECT 1 FROM public.recaudacion_abonos a WHERE a.banco_movimiento_id=v_banco AND
        (TG_TABLE_NAME<>'recaudacion_abonos' OR a.id<>v_new_id)) THEN
      RAISE EXCEPTION 'El movimiento bancario ya fue utilizado.' USING ERRCODE='23505';
    END IF;
  END IF;
  IF TG_OP='DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END
$$;

CREATE FUNCTION fin0041_privado.proteger_banco() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' AS $$
BEGIN
  IF TG_OP<>'INSERT' AND (
    EXISTS (SELECT 1 FROM public.gastos g WHERE g.banco_movimiento_id=OLD.id)
    OR EXISTS (SELECT 1 FROM public.recaudacion_abonos a WHERE a.banco_movimiento_id=OLD.id)
  ) THEN
    IF TG_OP='DELETE' THEN
      RAISE EXCEPTION 'La operación bancaria ya está vinculada a Caja.' USING ERRCODE='55000';
    END IF;
    IF ROW(NEW.id,NEW.cuenta_id,NEW.tipo,NEW.monto,NEW.fecha_operacion,NEW.nro_operacion,NEW.deleted_at)
      IS DISTINCT FROM ROW(OLD.id,OLD.cuenta_id,OLD.tipo,OLD.monto,OLD.fecha_operacion,OLD.nro_operacion,OLD.deleted_at) THEN
      RAISE EXCEPTION 'La operación bancaria ya está vinculada a Caja.' USING ERRCODE='55000';
    END IF;
  END IF;
  IF TG_OP='DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END
$$;

CREATE FUNCTION fin0041_privado.auditar_medio() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' AS $$
BEGIN
  IF auth.uid() IS NOT NULL AND ROW(NEW.medio_pago,NEW.evidencia_medio_pago,NEW.banco_movimiento_id)
    IS DISTINCT FROM ROW(OLD.medio_pago,OLD.evidencia_medio_pago,OLD.banco_movimiento_id) THEN
    INSERT INTO fin0041_privado.clasificaciones(tabla,registro,anterior,nuevo,actor)
    VALUES(TG_TABLE_NAME,NEW.id,
      jsonb_build_object('medio_pago',OLD.medio_pago,'evidencia',OLD.evidencia_medio_pago,'banco_movimiento_id',OLD.banco_movimiento_id),
      jsonb_build_object('medio_pago',NEW.medio_pago,'evidencia',NEW.evidencia_medio_pago,'banco_movimiento_id',NEW.banco_movimiento_id),
      auth.uid());
  END IF;
  RETURN NEW;
END
$$;

-- La RPC antigua conserva su firma y sus omisiones por datos inválidos.
-- La concurrencia se reconoce antes del lote y nunca como omisión parcial.
CREATE OR REPLACE FUNCTION public.rpc_recaudacion_masiva(
  p_abonos jsonb,p_fecha timestamptz,p_user_id uuid
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
  v_actor uuid := auth.uid();
  v_item jsonb;
  v_socio bigint;
  v_monto numeric(10,2);
  v_insertados integer := 0;
  v_omitidos integer := 0;
  v_total numeric(12,2) := 0;
  v_fecha timestamptz := coalesce(p_fecha,fin0041_privado.ahora());
  v_protegido boolean := fin0041_privado.protegido();
  v_lock_timeout text := current_setting('lock_timeout');
BEGIN
  IF v_actor IS NULL OR coalesce(public.get_my_rol()::text,'') NOT IN ('Administrador','Caja')
    OR (v_protegido AND (p_user_id IS DISTINCT FROM v_actor OR NOT EXISTS (
      SELECT 1 FROM public.perfiles p WHERE p.id=v_actor AND p.activo AND p.rol::text IN ('Administrador','Caja')
    ))) THEN
    RAISE EXCEPTION 'Acceso denegado: solo Administrador o Caja puede registrar recaudación.' USING ERRCODE='42501';
  END IF;
  IF jsonb_typeof(p_abonos) IS DISTINCT FROM 'array' OR jsonb_array_length(p_abonos)=0 THEN
    RAISE EXCEPTION 'El listado de abonos no puede estar vacío.' USING ERRCODE='22023';
  END IF;
  IF v_protegido THEN
    PERFORM set_config('lock_timeout','4s',true);
    PERFORM fin0041_privado.bloquear();
  END IF;
  FOR v_item IN SELECT * FROM jsonb_array_elements(p_abonos) LOOP
    BEGIN
      v_socio:=(v_item->>'socio_id')::bigint;
      v_monto:=(v_item->>'monto')::numeric(10,2);
      IF v_monto IS NULL OR v_monto<=0 THEN RAISE EXCEPTION 'Monto inválido.'; END IF;
      IF NOT EXISTS (SELECT 1 FROM public.socios s WHERE s.id=v_socio AND s.deleted_at IS NULL) THEN
        RAISE EXCEPTION 'Socio no disponible.';
      END IF;
      INSERT INTO public.recaudacion_abonos(socio_id,monto,fecha,created_by,medio_pago,evidencia_medio_pago)
      VALUES(v_socio,v_monto,v_fecha,CASE WHEN v_protegido THEN v_actor ELSE p_user_id END,coalesce(v_item->>'medio_pago','SIN_DETERMINAR'),
        nullif(btrim(v_item->>'evidencia_medio_pago'),''));
      UPDATE public.socios SET saldo_a_favor=saldo_a_favor+v_monto
      WHERE id=v_socio AND (NOT v_protegido OR deleted_at IS NULL);
      IF v_protegido AND NOT FOUND THEN RAISE EXCEPTION 'Socio no disponible.'; END IF;
      v_insertados:=v_insertados+1;
      v_total:=v_total+v_monto;
    EXCEPTION WHEN lock_not_available OR serialization_failure OR deadlock_detected THEN
      IF v_protegido THEN RAISE; END IF;
      v_omitidos:=v_omitidos+1;
    WHEN OTHERS THEN
      v_omitidos:=v_omitidos+1;
    END;
  END LOOP;
  IF v_insertados=0 THEN RAISE EXCEPTION 'Ningún abono pudo procesarse. Revisa los datos enviados.'; END IF;
  IF v_protegido THEN PERFORM set_config('lock_timeout',v_lock_timeout,true); END IF;
  RETURN jsonb_build_object('ok',true,'insertados',v_insertados,'omitidos',v_omitidos,
    'total_abonado',v_total,'fecha',v_fecha);
END
$$;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['pagos','ingresos_internos','gastos','recaudacion_abonos','caja_aperturas','caja_ajustes','movimientos_bancarios'] LOOP
    EXECUTE format('CREATE TRIGGER fin0041_guardar_custodia BEFORE INSERT OR UPDATE OR DELETE ON public.%I
      FOR EACH STATEMENT EXECUTE FUNCTION fin0041_privado.guarda_sentencia()',t);
    EXECUTE format('ALTER TABLE public.%I DISABLE TRIGGER fin0041_guardar_custodia',t);
    IF t<>'movimientos_bancarios' THEN
      EXECUTE format('CREATE TRIGGER fin0041_guardar_fila BEFORE INSERT OR UPDATE OR DELETE ON public.%I
        FOR EACH ROW EXECUTE FUNCTION fin0041_privado.guarda_fila()',t);
      EXECUTE format('CREATE TRIGGER fin0041_guardar_saldo AFTER INSERT OR UPDATE OR DELETE ON public.%I
        FOR EACH STATEMENT EXECUTE FUNCTION fin0041_privado.guarda_saldo()',t);
    END IF;
  END LOOP;
END
$$;

CREATE TRIGGER fin0041_proteger_cotejos BEFORE UPDATE OR DELETE ON public.movimientos_bancarios
  FOR EACH ROW EXECUTE FUNCTION fin0041_privado.proteger_banco();
CREATE TRIGGER fin0041_auditar_medio AFTER UPDATE ON public.gastos
  FOR EACH ROW EXECUTE FUNCTION fin0041_privado.auditar_medio();
CREATE TRIGGER fin0041_auditar_medio AFTER UPDATE ON public.recaudacion_abonos
  FOR EACH ROW EXECUTE FUNCTION fin0041_privado.auditar_medio();

CREATE FUNCTION fin0041_privado.atender(p_accion text,p_datos jsonb,p_solicitud uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET lock_timeout='4s' AS $$
DECLARE
  v_actor uuid := auth.uid();
  v_ahora timestamptz := fin0041_privado.ahora();
  v_fecha date := (v_ahora AT TIME ZONE 'America/Lima')::date;
  v_moneda text := coalesce(p_datos->>'moneda','PEN');
  v_evidencia text := nullif(btrim(p_datos->>'evidencia'),'');
  v_importe numeric := (p_datos->>'importe')::numeric;
  v_medio text := p_datos->>'medio_pago';
  v_id bigint := (p_datos->>'id')::bigint;
  v_banco bigint := (p_datos->>'banco_movimiento_id')::bigint;
  v_esperado numeric;
  v_apertura bigint;
  v_importe_previo numeric;
  v_estado jsonb;
  v_respuesta jsonb;
  v_previa fin004_privado.solicitudes%ROWTYPE;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.perfiles p WHERE p.id=v_actor AND p.activo
    AND p.rol::text IN ('Administrador','Caja')) THEN
    RAISE EXCEPTION 'Acceso reservado a Caja y Administración.' USING ERRCODE='42501';
  END IF;
  IF jsonb_typeof(p_datos) IS DISTINCT FROM 'object' OR pg_column_size(p_datos)>10000 OR v_moneda NOT IN ('PEN','USD') THEN
    RAISE EXCEPTION 'Solicitud de Caja inválida.' USING ERRCODE='22023';
  END IF;
  IF p_accion='estado' THEN
    RETURN fin0041_privado.estado(coalesce((p_datos->>'fecha')::date,v_fecha),v_moneda);
  END IF;
  IF NOT fin004_privado.es_admin(v_actor) THEN
    RAISE EXCEPTION 'Escritura reservada a Administración.' USING ERRCODE='42501';
  END IF;
  IF p_solicitud IS NULL OR coalesce(length(v_evidencia),0) NOT BETWEEN 5 AND 800 THEN
    RAISE EXCEPTION 'Indique evidencia verificable y clave de solicitud.' USING ERRCODE='22023';
  END IF;
  IF NOT fin0041_privado.protegido() THEN
    RAISE EXCEPTION 'Las escrituras transaccionales de Caja requieren protección activa.' USING ERRCODE='55000';
  END IF;
  PERFORM fin0041_privado.bloquear();
  SELECT * INTO v_previa FROM fin004_privado.solicitudes WHERE id=p_solicitud;
  IF FOUND THEN
    IF v_previa.actor<>v_actor OR v_previa.accion<>'caja:'||p_accion OR v_previa.datos IS DISTINCT FROM p_datos THEN
      RAISE EXCEPTION 'La clave pertenece a otra solicitud.' USING ERRCODE='23505';
    END IF;
    RETURN v_previa.respuesta;
  END IF;
  IF p_accion IN ('confirmar_apertura','arqueo')
    AND (v_importe IS NULL OR NOT (v_importe BETWEEN 0 AND 999999999999.99 AND round(v_importe,2)=v_importe)) THEN
    RAISE EXCEPTION 'Importe inválido. Use hasta dos decimales.' USING ERRCODE='22023';
  END IF;
  IF p_accion='confirmar_apertura' THEN
    PERFORM public.fn_validar_cierre_periodo_servidor(v_fecha,NULL,'Apertura transaccional de Caja');
    v_estado:=fin0041_privado.estado(v_fecha,v_moneda);
    IF (v_estado->>'apertura_confirmada')::boolean OR (v_estado->>'actividad')::bigint<>0
      OR (v_estado->>'traslados_enviados')::numeric<>0 OR (v_estado->>'traslados_recibidos')::numeric<>0 THEN
      RAISE EXCEPTION 'Confirme la apertura al inicio de una jornada sin operaciones registradas.' USING ERRCODE='55000';
    END IF;
    v_esperado := (fin0041_privado.estado(v_fecha-1,v_moneda)->>'disponible')::numeric;
    IF v_moneda='PEN' THEN
      SELECT c.id,c.monto_inicial INTO v_apertura,v_importe_previo FROM public.caja_aperturas c WHERE c.fecha=v_fecha;
      IF NOT FOUND THEN
        INSERT INTO public.caja_aperturas(fecha,monto_inicial,user_id) VALUES(v_fecha,v_importe,v_actor)
          RETURNING id INTO v_apertura;
      ELSIF v_importe IS DISTINCT FROM v_importe_previo THEN
        RAISE EXCEPTION 'El recuento no coincide con la apertura de Caja existente.' USING ERRCODE='55000';
      END IF;
    END IF;
    INSERT INTO fin0041_privado.aperturas(fecha,moneda,apertura_caja_id,importe_usd,esperado_anterior,actor,evidencia,confirmado_at)
    VALUES(v_fecha,v_moneda,v_apertura,CASE WHEN v_moneda='USD' THEN v_importe END,
      v_esperado,v_actor,v_evidencia,v_ahora);
    v_respuesta:=fin0041_privado.estado(v_fecha,v_moneda);
  ELSIF p_accion='arqueo' THEN
    PERFORM fin0041_privado.validar_disponible(v_fecha,v_moneda);
    v_esperado:=(fin0041_privado.estado(v_fecha,v_moneda)->>'disponible')::numeric;
    INSERT INTO fin0041_privado.arqueos(fecha,moneda,esperado,contado,evidencia,actor,registrado_at)
    VALUES(v_fecha,v_moneda,v_esperado,v_importe,v_evidencia,v_actor,v_ahora)
    RETURNING to_jsonb(arqueos) INTO v_respuesta;
  ELSIF p_accion IN ('clasificar_gasto','clasificar_abono') THEN
    IF v_medio IS NULL OR v_medio NOT IN ('EFECTIVO','TRANSFERENCIA','OTRO','SIN_DETERMINAR') THEN
      RAISE EXCEPTION 'Medio material inválido.' USING ERRCODE='22023';
    END IF;
    IF p_accion='clasificar_gasto' THEN
      UPDATE public.gastos SET medio_pago=v_medio,evidencia_medio_pago=v_evidencia,banco_movimiento_id=v_banco
      WHERE id=v_id AND deleted_at IS NULL AND fecha=v_fecha RETURNING jsonb_build_object('id',id,'medio_pago',medio_pago) INTO v_respuesta;
    ELSE
      UPDATE public.recaudacion_abonos SET medio_pago=v_medio,evidencia_medio_pago=v_evidencia,banco_movimiento_id=v_banco
      WHERE id=v_id AND deleted_at IS NULL AND (fecha AT TIME ZONE 'America/Lima')::date=v_fecha
      RETURNING jsonb_build_object('id',id,'medio_pago',medio_pago) INTO v_respuesta;
    END IF;
    IF v_respuesta IS NULL THEN
      RAISE EXCEPTION 'Solo se clasifica una operación vigente de la jornada actual.' USING ERRCODE='22023';
    END IF;
  ELSE
    RAISE EXCEPTION 'Acción de Caja inválida.' USING ERRCODE='22023';
  END IF;
  INSERT INTO fin004_privado.solicitudes(id,actor,accion,datos,respuesta)
  VALUES(p_solicitud,v_actor,'caja:'||p_accion,p_datos,v_respuesta);
  RETURN v_respuesta;
END
$$;

CREATE FUNCTION public.rpc_caja_boveda(p_accion text,p_datos jsonb DEFAULT '{}',p_solicitud uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$
  SELECT fin0041_privado.atender(p_accion,p_datos,p_solicitud)
$$;

CREATE FUNCTION fin0041_privado.contingencia(p_accion text,p_id bigint,p_datos jsonb,p_actor uuid,p_ahora timestamptz)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SET search_path='' AS $$
DECLARE
  v_mov fin004_privado.movimientos%ROWTYPE;
  v_caso fin0041_privado.contingencias%ROWTYPE;
  v_tipo text := p_datos->>'tipo';
  v_evidencia text := btrim(p_datos->>'evidencia');
  v_motivo text := btrim(p_datos->>'motivo');
  v_nuevo uuid := nullif(p_datos->>'receptor','')::uuid;
  v_hoy date := (p_ahora AT TIME ZONE 'America/Lima')::date;
BEGIN
  IF NOT fin0041_privado.protegido() THEN
    RAISE EXCEPTION 'Las contingencias requieren protección de custodia.' USING ERRCODE='55000';
  END IF;
  PERFORM public.fn_validar_cierre_periodo_servidor(v_hoy,NULL,'Contingencia de custodia');
  IF coalesce(length(v_evidencia),0) NOT BETWEEN 5 AND 800 THEN
    RAISE EXCEPTION 'La contingencia requiere una referencia de evidencia.' USING ERRCODE='22023';
  END IF;
  IF p_accion='solicitar_contingencia' THEN
    SELECT * INTO v_mov FROM fin004_privado.movimientos WHERE id=p_id;
    IF NOT FOUND OR v_mov.estado<>'EN_TRANSITO' THEN
      RAISE EXCEPTION 'La contingencia requiere un traslado en tránsito.' USING ERRCODE='55000';
    END IF;
    IF v_tipo IS NULL OR v_tipo NOT IN ('REASIGNAR','DEVOLVER_ORIGEN')
      OR coalesce(length(v_motivo),0) NOT BETWEEN 5 AND 500 THEN
      RAISE EXCEPTION 'Indique tipo y motivo documentado de la contingencia.' USING ERRCODE='22023';
    END IF;
    IF v_tipo='REASIGNAR' THEN
      IF v_nuevo IS NULL OR v_nuevo IN (v_mov.receptor,v_mov.responsable,p_actor)
        OR NOT fin004_privado.es_admin(v_nuevo) THEN
        RAISE EXCEPTION 'Designe un Administrador activo distinto del receptor anterior, de quien entrega y del solicitante.'
          USING ERRCODE='42501';
      END IF;
    ELSIF v_nuevo IS NOT NULL OR (v_mov.origen<>'CAJA' AND v_mov.destino<>'CAJA') THEN
      RAISE EXCEPTION 'La devolución física solo aplica a traslados de Caja y Bóveda sin receptor sustituto.'
        USING ERRCODE='55000';
    END IF;
    INSERT INTO fin0041_privado.contingencias(movimiento_id,tipo,receptor_anterior,nuevo_receptor,solicitante,
      motivo,evidencia,solicitada_at)
    VALUES(v_mov.id,v_tipo,v_mov.receptor,v_nuevo,p_actor,v_motivo,v_evidencia,p_ahora)
    RETURNING * INTO v_caso;
  ELSE
    SELECT * INTO v_caso FROM fin0041_privado.contingencias WHERE id=p_id FOR UPDATE;
    IF NOT FOUND OR v_caso.confirmada_at IS NOT NULL OR v_caso.rechazada_at IS NOT NULL THEN
      RAISE EXCEPTION 'La contingencia no está pendiente.' USING ERRCODE='55000';
    END IF;
    IF p_actor=v_caso.solicitante OR (p_accion='confirmar_contingencia' AND p_actor=v_caso.nuevo_receptor) THEN
      RAISE EXCEPTION 'Se requiere otro Administrador autorizado.' USING ERRCODE='42501';
    END IF;
    SELECT * INTO v_mov FROM fin004_privado.movimientos WHERE id=v_caso.movimiento_id FOR UPDATE;
    IF NOT FOUND OR v_mov.estado<>'EN_TRANSITO' OR v_mov.receptor<>v_caso.receptor_anterior THEN
      RAISE EXCEPTION 'El traslado dejó de corresponder a la contingencia.' USING ERRCODE='55000';
    END IF;
    IF p_accion='rechazar_contingencia' THEN
      UPDATE fin0041_privado.contingencias SET rechazante=p_actor,evidencia_rechazo=v_evidencia,rechazada_at=p_ahora
      WHERE id=v_caso.id RETURNING * INTO v_caso;
      RETURN to_jsonb(v_caso)||jsonb_build_object('movimiento',to_jsonb(v_mov));
    ELSIF v_caso.tipo='REASIGNAR' THEN
      IF NOT fin004_privado.es_admin(v_caso.nuevo_receptor) THEN
        RAISE EXCEPTION 'El receptor sustituto debe continuar activo.' USING ERRCODE='42501';
      END IF;
      UPDATE fin004_privado.movimientos SET receptor=v_caso.nuevo_receptor WHERE id=v_mov.id RETURNING * INTO v_mov;
    ELSE
      IF v_mov.origen='CAJA' THEN PERFORM fin0041_privado.validar_disponible(v_hoy,v_mov.moneda); END IF;
      UPDATE fin004_privado.movimientos SET estado='DEVUELTO',devuelto_at=p_ahora
      WHERE id=v_mov.id RETURNING * INTO v_mov;
    END IF;
    UPDATE fin0041_privado.contingencias SET confirmante=p_actor,evidencia_confirmacion=v_evidencia,confirmada_at=p_ahora
      WHERE id=v_caso.id RETURNING * INTO v_caso;
  END IF;
  RETURN to_jsonb(v_caso)||jsonb_build_object('movimiento',to_jsonb(v_mov));
END
$$;

REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA fin0041_privado FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION fin0041_privado.atender(text,jsonb,uuid) TO authenticated;
REVOKE ALL ON FUNCTION public.rpc_caja_boveda(text,jsonb,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_caja_boveda(text,jsonb,uuid) TO authenticated;

-- Conserva la RPC de custodia de 00110 y agrega las rutas Caja y validaciones compartidas.
CREATE OR REPLACE FUNCTION fin004_privado.saldo(p_moneda text) RETURNS numeric
LANGUAGE sql STABLE SET search_path='' AS $$
  SELECT a.importe+coalesce((
    SELECT sum(CASE WHEN m.origen='BOVEDA' AND m.estado<>'DEVUELTO' THEN -m.importe
      WHEN m.destino='BOVEDA' AND m.estado='RECIBIDO' THEN m.importe ELSE 0 END)
    FROM fin004_privado.movimientos m WHERE m.moneda=a.moneda
  ),0)
  FROM fin004_privado.aperturas a WHERE a.moneda=p_moneda
$$;

CREATE OR REPLACE FUNCTION fin004_privado.panel() RETURNS jsonb
LANGUAGE sql STABLE SET search_path='' AS $$
  SELECT jsonb_build_object('habilitado',fin004_privado.habilitado(),'caja_habilitada',fin0041_privado.autorizado(),
    'caja_preparada',true,'caja_fase',fin0041_privado.fase(),
    'caja_recepcion_habilitada',fin0041_privado.protegido() AND fin004_privado.habilitado(),'actor',auth.uid(),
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
        SELECT sum(m.importe) FILTER (WHERE (m.destino='BOVEDA' AND m.estado='RECIBIDO')
            OR (m.origen='BOVEDA' AND m.estado='DEVUELTO')) AS entradas,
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

CREATE OR REPLACE FUNCTION fin004_privado.validar_banco(p_id bigint,p_cuenta bigint,p_moneda text,p_tipo text,p_importe numeric,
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
    OR EXISTS (SELECT 1 FROM fin004_privado.movimientos m WHERE m.banco_movimiento_id=p_id)
    OR EXISTS (SELECT 1 FROM public.gastos g WHERE g.banco_movimiento_id=p_id)
    OR EXISTS (SELECT 1 FROM public.recaudacion_abonos a WHERE a.banco_movimiento_id=p_id) THEN
    RAISE EXCEPTION 'La referencia bancaria está duplicada o ya se utilizó en Bóveda.' USING ERRCODE='23505';
  END IF;
END
$$;

CREATE OR REPLACE FUNCTION fin004_privado.atender(p_accion text,p_datos jsonb,p_solicitud uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET lock_timeout='4s' AS $$
DECLARE
  v_actor uuid := auth.uid();
  v_ahora timestamptz := fin0041_privado.ahora();
  v_hoy date := (v_ahora AT TIME ZONE 'America/Lima')::date;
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
        coalesce(c.nombre_banco||' · '||right(c.numero_cuenta,4),'Caja física') AS cuenta,
        b.nro_operacion AS referencia_bancaria,
        (SELECT x.id FROM fin004_privado.movimientos x WHERE x.revierte_id=m.id) AS compensacion_id
      FROM fin004_privado.movimientos m
      LEFT JOIN public.bancos_cuentas c ON c.id=m.cuenta_id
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
  ELSIF p_accion='contingencias' THEN
    RETURN coalesce((SELECT jsonb_agg(to_jsonb(c) ORDER BY c.id DESC) FROM (
      SELECT * FROM fin0041_privado.contingencias c WHERE c.movimiento_id=v_id ORDER BY c.id DESC LIMIT 50
    ) c),'[]');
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
  IF fin0041_privado.protegido() THEN
    PERFORM fin0041_privado.bloquear();
  ELSE
    UPDATE fin004_privado.control SET revision=revision+1 WHERE singleton AND habilitado;
  END IF;
  IF NOT fin004_privado.habilitado() THEN
    RAISE EXCEPTION 'Las escrituras de Bóveda están desactivadas.' USING ERRCODE='55000';
  END IF;
  SELECT * INTO v_prev FROM fin004_privado.solicitudes WHERE id=p_solicitud;
  IF FOUND THEN
    IF v_prev.actor<>v_actor OR v_prev.accion<>p_accion OR v_prev.datos IS DISTINCT FROM p_datos THEN
      RAISE EXCEPTION 'La clave ya corresponde a otra solicitud.' USING ERRCODE='23505';
    END IF;
    RETURN v_prev.respuesta;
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

  IF p_accion IN ('solicitar_contingencia','confirmar_contingencia','rechazar_contingencia') THEN
    v_resultado:=fin0041_privado.contingencia(p_accion,v_id,p_datos,v_actor,v_ahora);

  ELSIF p_accion='apertura' THEN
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
      OR NOT ((v_origen='BOVEDA' AND v_destino IN ('BANCO','CAJA')) OR
              (v_destino='BOVEDA' AND v_origen IN ('BANCO','CAJA')))
      OR v_moneda IS NULL OR v_importe=0 OR coalesce(length(v_motivo),0)<5 THEN
      RAISE EXCEPTION 'Indique origen, destino, cuenta, moneda, importe y motivo.' USING ERRCODE='22023';
    END IF;
    IF v_receptor IS NULL OR v_receptor=v_actor OR NOT fin004_privado.es_admin(v_receptor) THEN
      RAISE EXCEPTION 'El receptor debe ser un Administrador activo distinto de quien entrega.' USING ERRCODE='42501';
    END IF;
    IF EXISTS (SELECT 1 FROM fin004_privado.movimientos m WHERE m.cuenta_id IS NOT DISTINCT FROM v_cuenta AND m.moneda=v_moneda
      AND m.origen=v_origen AND m.destino=v_destino
      AND lower(regexp_replace(btrim(m.evidencia),'[[:space:]]+',' ','g'))=
        lower(regexp_replace(v_evidencia,'[[:space:]]+',' ','g'))) THEN
      RAISE EXCEPTION 'La referencia de entrega ya se registró para esta cuenta y trayecto.' USING ERRCODE='23505';
    END IF;
    SELECT * INTO v_apertura FROM fin004_privado.aperturas WHERE moneda=v_moneda;
    IF NOT FOUND THEN RAISE EXCEPTION 'Falta confirmar la apertura de esta moneda.' USING ERRCODE='55000'; END IF;
    IF v_origen='CAJA' OR v_destino='CAJA' THEN
      IF NOT fin0041_privado.autorizado() THEN
        RAISE EXCEPTION 'Traslados de Caja sin autorización operativa.' USING ERRCODE='55000';
      END IF;
      IF v_cuenta IS NOT NULL OR v_banco IS NOT NULL THEN
        RAISE EXCEPTION 'El traslado de Caja no admite cuenta ni operación bancaria.' USING ERRCODE='22023';
      END IF;
      PERFORM fin0041_privado.validar_disponible(v_hoy,v_moneda,CASE WHEN v_origen='CAJA' THEN v_importe ELSE 0 END);
      IF v_origen='BOVEDA' AND fin004_privado.saldo(v_moneda)<v_importe THEN
        RAISE EXCEPTION 'Efectivo insuficiente en Bóveda.' USING ERRCODE='55000';
      END IF;
    ELSE
      PERFORM 1 FROM public.bancos_cuentas c WHERE c.id=v_cuenta AND c.moneda=v_moneda AND c.activo FOR SHARE;
      IF NOT FOUND THEN RAISE EXCEPTION 'Cuenta bancaria inactiva o de otra moneda.' USING ERRCODE='22023'; END IF;
    END IF;
    IF v_origen='BANCO' THEN
      PERFORM fin004_privado.validar_banco(v_banco,v_cuenta,v_moneda,'Egreso',v_importe,
        v_apertura.fecha,v_hoy,v_apertura.registrado_at);
      PERFORM public.fn_validar_cierre_periodo_servidor(
        (SELECT b.fecha_operacion FROM public.movimientos_bancarios b WHERE b.id=v_banco),v_hoy,'Retiro bancario a Bóveda');
    ELSIF v_destino='BANCO' THEN
      IF v_banco IS NOT NULL THEN
        RAISE EXCEPTION 'Coteje el depósito bancario al confirmar su recepción.' USING ERRCODE='22023';
      END IF;
      IF fin004_privado.saldo(v_moneda)<v_importe THEN
        RAISE EXCEPTION 'Efectivo insuficiente en Bóveda.' USING ERRCODE='55000';
      END IF;
    END IF;
    INSERT INTO fin004_privado.movimientos(origen,destino,moneda,importe,fecha,cuenta_id,banco_movimiento_id,
      revierte_id,responsable,receptor,motivo,observacion,evidencia,registrado_at)
    VALUES(v_origen,v_destino,v_moneda,v_importe,v_hoy,v_cuenta,v_banco,
      CASE WHEN p_accion='reversar' THEN v_id END,v_actor,v_receptor,v_motivo,v_observacion,v_evidencia,v_ahora)
    RETURNING * INTO v_mov;
    INSERT INTO fin004_privado.eventos(movimiento_id,evento,actor,evidencia,datos,registrado_at)
      VALUES(v_mov.id,'ENTREGA',v_actor,v_evidencia,to_jsonb(v_mov),v_ahora);
    v_resultado:=to_jsonb(v_mov);

  ELSIF p_accion='recibir' THEN
    SELECT * INTO v_mov FROM fin004_privado.movimientos WHERE id=v_id FOR UPDATE;
    IF NOT FOUND OR v_mov.estado<>'EN_TRANSITO' THEN
      RAISE EXCEPTION 'El movimiento no está pendiente de recepción.' USING ERRCODE='55000';
    END IF;
    IF v_actor<>v_mov.receptor THEN
      RAISE EXCEPTION 'Solo el receptor designado puede confirmar la recepción.' USING ERRCODE='42501';
    END IF;
    IF EXISTS (SELECT 1 FROM fin0041_privado.contingencias c WHERE c.movimiento_id=v_id
      AND c.confirmada_at IS NULL AND c.rechazada_at IS NULL) THEN
      RAISE EXCEPTION 'El movimiento tiene una contingencia pendiente.' USING ERRCODE='55000';
    END IF;
    IF v_mov.origen='CAJA' OR v_mov.destino='CAJA' THEN
      IF NOT fin0041_privado.protegido() THEN
        RAISE EXCEPTION 'La recepción de Caja requiere custodia protegida.' USING ERRCODE='55000';
      END IF;
      IF v_banco IS NOT NULL THEN
        RAISE EXCEPTION 'El traslado de Caja no admite operación bancaria.' USING ERRCODE='22023';
      END IF;
      IF v_mov.destino='CAJA' THEN
        PERFORM fin0041_privado.validar_disponible(v_hoy,v_mov.moneda);
      END IF;
    ELSIF v_mov.destino='BANCO' THEN
      PERFORM fin004_privado.validar_banco(v_banco,v_mov.cuenta_id,v_mov.moneda,'Ingreso',v_mov.importe,
        v_mov.fecha,v_hoy,v_mov.registrado_at);
      PERFORM public.fn_validar_cierre_periodo_servidor(
        (SELECT b.fecha_operacion FROM public.movimientos_bancarios b WHERE b.id=v_banco),v_hoy,'Depósito de Bóveda');
    ELSIF v_banco IS NOT NULL AND v_banco<>v_mov.banco_movimiento_id THEN
      RAISE EXCEPTION 'La operación de retiro ya fue cotejada al entregar.' USING ERRCODE='22023';
    END IF;
    UPDATE fin004_privado.movimientos SET estado='RECIBIDO',recibido_at=v_ahora,
      banco_movimiento_id=coalesce(banco_movimiento_id,v_banco) WHERE id=v_id RETURNING * INTO v_mov;
    INSERT INTO fin004_privado.eventos(movimiento_id,evento,actor,evidencia,datos,registrado_at)
      VALUES(v_mov.id,'RECEPCION',v_actor,v_evidencia,to_jsonb(v_mov),v_ahora);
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
    'boveda',fin004_privado.es_admin(auth.uid()),
    'caja_transaccional',EXISTS (SELECT 1 FROM public.perfiles p WHERE p.id=auth.uid() AND p.activo AND p.rol::text IN ('Administrador','Caja'))
  );
$function$;

NOTIFY pgrst,'reload schema';
COMMIT;
