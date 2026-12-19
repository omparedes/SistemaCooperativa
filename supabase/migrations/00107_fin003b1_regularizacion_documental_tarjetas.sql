BEGIN;
SET LOCAL lock_timeout = '5s';

-- NULL identifica documentos anteriores y recibos individuales. La cabecera y
-- sus claves de folio se comparten; el importe documental no alimenta total_general.
ALTER TABLE public.recibos_historicos
  ADD COLUMN regularizacion_tarjetas jsonb,
  DROP CONSTRAINT chk_rh_total_positivo,
  ADD CONSTRAINT chk_rh_total_positivo CHECK (
    (regularizacion_tarjetas IS NULL AND
      ((estado = 'ANULADO' AND total_general >= 0) OR (estado <> 'ANULADO' AND total_general > 0)))
    OR (regularizacion_tarjetas IS NOT NULL AND total_general = 0)
  ) NOT VALID,
  ADD CONSTRAINT chk_rh_regularizacion_documental CHECK (
    regularizacion_tarjetas IS NULL OR (
      COALESCE(
        jsonb_typeof(regularizacion_tarjetas) = 'object'
        AND jsonb_typeof(regularizacion_tarjetas->'importe_documental') = 'number'
        AND (regularizacion_tarjetas->>'importe_documental')::numeric >= 0
        AND (estado = 'ANULADO' OR (regularizacion_tarjetas->>'importe_documental')::numeric > 0)
        AND regularizacion_tarjetas->>'periodo' ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'
        AND length(regularizacion_tarjetas->>'descripcion') >= 2,
        false
      )
      AND (regularizacion_tarjetas->>'metodo_pago' IS NULL OR (
        regularizacion_tarjetas->>'metodo_pago' IN ('Efectivo','Transferencia','Mixto','Otro')
        AND coalesce(length(regularizacion_tarjetas->>'evidencia'), 0) > 0
      ))
      AND tipo_pagador = 'tercero' AND tercero_nombre = 'Varios'
      AND socio_id IS NULL AND inquilino_id IS NULL AND puesto_id IS NULL
      AND tercero_documento IS NULL AND atribucion_estado = 'TERCERO'
      AND subtotal_efectivo = 0 AND subtotal_transferencia = 0 AND NOT transferencia_sin_referencia
      AND estado IN ('REGISTRADO_PENDIENTE','OBSERVADO','ANULADO')
      AND pago_erp_vinculado_id IS NULL AND NOT saldo_inicial_cubierto
      AND evidencia_conciliacion IS NULL
    )
  ) NOT VALID;

CREATE OR REPLACE FUNCTION public.fn_rh_regularizacion_habilitada()
RETURNS boolean LANGUAGE sql STABLE SET search_path = ''
AS $$ SELECT true $$;
REVOKE ALL ON FUNCTION public.fn_rh_regularizacion_habilitada() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.fn_rh_proteger_regularizacion()
RETURNS trigger LANGUAGE plpgsql SET search_path = ''
AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND (OLD.regularizacion_tarjetas IS NULL) <> (NEW.regularizacion_tarjetas IS NULL) THEN
    RAISE EXCEPTION 'La naturaleza documental de un folio registrado no se puede cambiar.';
  END IF;
  IF NEW.regularizacion_tarjetas IS NOT NULL AND NOT public.fn_rh_regularizacion_habilitada() THEN
    RAISE EXCEPTION 'La escritura de regularizaciones documentales está deshabilitada.';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.fn_rh_proteger_regularizacion() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER trg_rh_proteger_regularizacion
BEFORE INSERT OR UPDATE ON public.recibos_historicos
FOR EACH ROW EXECUTE FUNCTION public.fn_rh_proteger_regularizacion();

CREATE OR REPLACE FUNCTION public.rpc_rh_guardar_regularizacion(
  p_documento jsonb,
  p_recibo_id bigint DEFAULT NULL,
  p_idempotency_key uuid DEFAULT NULL,
  p_expected_updated_at timestamptz DEFAULT NULL,
  p_motivo text DEFAULT NULL
)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_actor uuid := auth.uid();
  v_rol text := public.get_my_rol();
  v_talonario_id bigint := (p_documento->>'talonario_id')::bigint;
  v_numero text := trim(p_documento->>'numero_fisico');
  v_fecha date := (p_documento->>'fecha_recibo')::date;
  v_periodo text := trim(p_documento->>'periodo');
  v_descripcion text := trim(p_documento->>'descripcion');
  v_importe numeric := (p_documento->>'importe_documental')::numeric;
  v_fuente text := trim(p_documento->>'fuente_documento');
  v_evidencia text := nullif(trim(p_documento->>'evidencia'), '');
  v_metodo text := nullif(trim(p_documento->>'metodo_pago'), '');
  v_obs text := nullif(trim(p_documento->>'observacion'), '');
  v_excepcion boolean := coalesce((p_documento->>'excepcion_fecha')::boolean, false);
  v_excepcion_motivo text := nullif(trim(p_documento->>'excepcion_motivo'), '');
  v_estado text := coalesce(p_documento->>'estado_inicial', 'REGISTRADO_PENDIENTE');
  v_motivo_anulacion text := nullif(trim(p_documento->>'motivo_anulacion'), '');
  v_motivo text := nullif(trim(p_motivo), '');
  v_tal record;
  v_old public.recibos_historicos%ROWTYPE;
  v_new public.recibos_historicos%ROWTYPE;
  v_numero_norm text;
  v_folio bigint;
  v_hash text;
  v_doc jsonb;
BEGIN
  IF v_actor IS NULL OR coalesce(v_rol,'') NOT IN ('Administrador','Caja')
     OR NOT EXISTS (SELECT 1 FROM public.perfiles WHERE id = v_actor AND activo IS TRUE) THEN
    RAISE EXCEPTION 'Acceso denegado.' USING ERRCODE = '42501';
  END IF;
  IF NOT public.fn_rh_regularizacion_habilitada() THEN
    RAISE EXCEPTION 'La escritura de regularizaciones documentales está deshabilitada.';
  END IF;
  IF v_periodo IS NULL OR v_periodo !~ '^[0-9]{4}-(0[1-9]|1[0-2])$'
     OR coalesce(length(v_descripcion),0) < 2 OR coalesce(length(v_fuente),0) < 3
     OR v_importe IS NULL OR v_importe < 0 OR v_importe >= 10000000000 OR v_importe <> round(v_importe,2)
     OR v_fecha IS NULL OR v_talonario_id IS NULL
     OR coalesce(public.fn_rh_normalizar_numero(v_numero),'') = '' THEN
    RAISE EXCEPTION 'Indique talonario, folio, fecha, período mensual, descripción, importe y fuente válidos.';
  END IF;
  IF v_metodo IS NOT NULL AND (v_evidencia IS NULL OR v_metodo NOT IN ('Efectivo','Transferencia','Mixto','Otro')) THEN
    RAISE EXCEPTION 'Indique un método válido y su evidencia, o deje el método sin determinar.';
  END IF;
  IF v_excepcion AND (v_rol <> 'Administrador' OR coalesce(length(v_excepcion_motivo),0) < 5) THEN
    RAISE EXCEPTION 'La excepción de fecha requiere autorización y motivo del Administrador.';
  END IF;
  v_doc := jsonb_build_object('periodo',v_periodo,'descripcion',v_descripcion,
    'importe_documental',round(v_importe,2),'metodo_pago',v_metodo,'evidencia',v_evidencia);
  v_numero_norm := public.fn_rh_normalizar_numero(v_numero);
  v_folio := public.fn_rh_extraer_folio_numerico(v_numero);

  IF p_recibo_id IS NOT NULL THEN
    SELECT * INTO v_old FROM public.recibos_historicos WHERE id = p_recibo_id FOR UPDATE;
    IF NOT FOUND OR v_old.regularizacion_tarjetas IS NULL THEN
      RAISE EXCEPTION 'Regularización documental no encontrada.';
    END IF;
    IF v_old.estado = 'ANULADO' OR (v_rol = 'Caja' AND v_old.digitado_por <> v_actor) THEN
      RAISE EXCEPTION 'El rol no puede editar este documento.' USING ERRCODE = '42501';
    END IF;
    IF p_expected_updated_at IS NULL OR p_expected_updated_at IS DISTINCT FROM v_old.updated_at THEN
      RAISE EXCEPTION 'El documento cambió. Cargue nuevamente la versión actual.';
    END IF;
    IF coalesce(length(v_motivo),0) < 5 OR v_importe = 0
       OR v_talonario_id <> v_old.talonario_id OR v_numero <> v_old.numero_fisico THEN
      RAISE EXCEPTION 'Se requiere un motivo y un importe positivo. El folio y talonario son inmutables.';
    END IF;
  ELSE
    IF p_idempotency_key IS NULL OR v_estado NOT IN ('REGISTRADO_PENDIENTE','OBSERVADO','ANULADO')
       OR (v_estado = 'ANULADO' AND coalesce(length(v_motivo_anulacion),0) < 5)
       OR (v_estado <> 'ANULADO' AND v_importe = 0) THEN
      RAISE EXCEPTION 'La clave, el estado inicial, el importe o el motivo de anulación son inválidos.';
    END IF;
    v_hash := md5(jsonb_build_array('REGULARIZACION_CONSOLIDADA_TARJETAS',v_talonario_id,v_numero,v_fecha,
      v_doc,v_fuente,v_obs,v_estado,v_excepcion,v_excepcion_motivo,v_motivo_anulacion)::text);
  END IF;

  -- Mismo orden y espacio de claves que el flujo ordinario de 00106.
  PERFORM 1 FROM public.recibos_historicos_talonarios WHERE id = v_talonario_id FOR SHARE;
  IF p_recibo_id IS NULL THEN
    PERFORM pg_advisory_xact_lock(hashtext('rh_key:' || p_idempotency_key::text));
    SELECT * INTO v_new FROM public.recibos_historicos WHERE idempotency_key = p_idempotency_key;
    IF FOUND THEN
      IF v_new.regularizacion_tarjetas IS NULL OR v_new.idempotency_hash IS DISTINCT FROM v_hash
         OR v_new.idempotency_actor IS DISTINCT FROM v_actor THEN
        RAISE EXCEPTION 'La clave de reintento ya fue utilizada con otro contenido o usuario.';
      END IF;
      RETURN jsonb_build_object('recibo_id',v_new.id,'idempotente',true,'numero_fisico',v_new.numero_fisico,
        'serie_fisica',v_new.serie_fisica,'estado',v_new.estado,'atribucion_estado',v_new.atribucion_estado);
    END IF;
    PERFORM pg_advisory_xact_lock(hashtext('rh:' || v_talonario_id::text || ':' || v_numero_norm));
  END IF;
  v_tal := public.fn_rh_validar_fecha_talonario(v_talonario_id,v_fecha,v_rol,v_excepcion,v_excepcion_motivo);
  IF v_tal.tipo_pagador_objetivo = 'inquilino' OR (p_recibo_id IS NULL AND NOT v_tal.activo) THEN
    RAISE EXCEPTION 'Seleccione un talonario apto para regularizaciones de tarjetas.';
  END IF;
  IF p_recibo_id IS NULL AND v_folio IS NOT NULL THEN
    PERFORM pg_advisory_xact_lock(hashtext('rh_seq:' || upper(trim(v_tal.serie)) || ':' || v_folio::text));
  END IF;
  PERFORM public.fn_rh_validar_folio_en_talonario(v_talonario_id,v_numero,p_recibo_id);

  IF p_recibo_id IS NULL THEN
    v_motivo := coalesce(v_motivo_anulacion, 'Registro documental de regularización de tarjetas');
    PERFORM set_config('app.audit_motivo',v_motivo,true);
    INSERT INTO public.recibos_historicos (
      talonario_id,serie_fisica,numero_fisico,numero_normalizado,fecha_recibo,
      tipo_pagador,tercero_nombre,atribucion_estado,estado,fuente_documento,observacion,
      excepcion_fecha,excepcion_autorizada_por,excepcion_motivo,regularizacion_tarjetas,
      idempotency_key,idempotency_hash,idempotency_actor,digitado_por,anulado_at,anulado_por,motivo_anulacion
    ) VALUES (
      v_talonario_id,v_tal.serie,v_numero,v_numero_norm,v_fecha,'tercero','Varios','TERCERO',v_estado,v_fuente,v_obs,
      v_excepcion,CASE WHEN v_excepcion THEN v_actor END,CASE WHEN v_excepcion THEN v_excepcion_motivo END,v_doc,
      p_idempotency_key,v_hash,v_actor,v_actor,
      CASE WHEN v_estado='ANULADO' THEN now() END,CASE WHEN v_estado='ANULADO' THEN v_actor END,
      CASE WHEN v_estado='ANULADO' THEN v_motivo_anulacion END
    ) RETURNING * INTO v_new;
  ELSE
    PERFORM set_config('app.audit_motivo',v_motivo,true);
    UPDATE public.recibos_historicos SET
      fecha_recibo=v_fecha,fuente_documento=v_fuente,observacion=v_obs,regularizacion_tarjetas=v_doc,
      excepcion_fecha=v_excepcion,excepcion_autorizada_por=CASE WHEN v_excepcion THEN v_actor END,
      excepcion_motivo=CASE WHEN v_excepcion THEN v_excepcion_motivo END,
      version_actual=v_old.version_actual+1,updated_at=clock_timestamp()
    WHERE id=p_recibo_id RETURNING * INTO v_new;
  END IF;

  INSERT INTO public.recibos_historicos_versiones (
    recibo_historico_id,version_numero,tipo_evento,estado_anterior,estado_nuevo,motivo,snapshot_antes,snapshot_despues,actor_id
  ) VALUES (
    v_new.id,v_new.version_actual,CASE WHEN p_recibo_id IS NULL THEN 'CREACION' ELSE 'EDICION' END,
    v_old.estado,v_new.estado,v_motivo,CASE WHEN p_recibo_id IS NOT NULL THEN to_jsonb(v_old) END,to_jsonb(v_new),v_actor
  );
  RETURN jsonb_build_object('recibo_id',v_new.id,'idempotente',false,'numero_fisico',v_new.numero_fisico,
    'serie_fisica',v_new.serie_fisica,'estado',v_new.estado,'atribucion_estado',v_new.atribucion_estado,
    'version_actual',v_new.version_actual,'requiere_nueva_revision',false);
END;
$$;
REVOKE ALL ON FUNCTION public.rpc_rh_guardar_regularizacion(jsonb,bigint,uuid,timestamptz,text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_rh_guardar_regularizacion(jsonb,bigint,uuid,timestamptz,text) TO authenticated;

CREATE OR REPLACE FUNCTION public.rpc_rh_guardar_talonario(
  p_codigo_talonario        text,
  p_serie                   text,
  p_ambito_numeracion       text    DEFAULT '2026',
  p_tipo_pagador_objetivo   text    DEFAULT 'mixto',
  p_fecha_inicio_habilitada date    DEFAULT DATE '2026-01-01',
  p_fecha_corte_real        date    DEFAULT NULL,
  p_rango_desde             integer DEFAULT NULL,
  p_rango_hasta             integer DEFAULT NULL,
  p_operador_asignado_id    uuid    DEFAULT NULL,
  p_activo                  boolean DEFAULT true,
  p_observacion             text    DEFAULT NULL,
  p_id                      bigint  DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_actor      uuid := auth.uid();
  v_rol        text := public.get_my_rol();
  v_id         bigint;
  v_prev       record;
  v_serie_norm text;
  v_ambito     text;
  v_tipo_obj   text;
  v_fecha_ini  date;
  v_solapado   record;
  v_fuera      record;
BEGIN
  IF v_actor IS NULL OR v_rol IS DISTINCT FROM 'Administrador'
     OR NOT EXISTS (SELECT 1 FROM public.perfiles pr WHERE pr.id = v_actor AND pr.activo IS TRUE) THEN
    RAISE EXCEPTION 'Acceso denegado: solo Administrador puede configurar talonarios históricos.';
  END IF;

  IF p_codigo_talonario IS NULL OR length(trim(p_codigo_talonario)) < 2 THEN
    RAISE EXCEPTION 'El código de talonario es obligatorio.';
  END IF;
  IF p_serie IS NULL OR length(trim(p_serie)) < 1 THEN
    RAISE EXCEPTION 'La serie física es obligatoria.';
  END IF;

  v_serie_norm := upper(trim(p_serie));
  v_ambito     := upper(trim(coalesce(nullif(trim(p_ambito_numeracion), ''), '2026')));
  v_tipo_obj   := coalesce(nullif(trim(p_tipo_pagador_objetivo), ''), 'mixto');
  v_fecha_ini  := coalesce(p_fecha_inicio_habilitada, DATE '2026-01-01');

  IF v_tipo_obj NOT IN ('socio', 'inquilino', 'tercero', 'mixto') THEN
    RAISE EXCEPTION 'Tipo de pagador objetivo inválido.';
  END IF;
  IF p_fecha_corte_real IS NOT NULL AND p_fecha_corte_real < v_fecha_ini THEN
    RAISE EXCEPTION 'La fecha de corte real no puede ser anterior al inicio de emisión habilitada.';
  END IF;
  IF (p_rango_desde IS NOT NULL AND p_rango_desde < 1) OR (p_rango_hasta IS NOT NULL AND p_rango_hasta < 1) THEN
    RAISE EXCEPTION 'El rango de folios debe ser mayor o igual a 1.';
  END IF;
  IF p_rango_desde IS NOT NULL AND p_rango_hasta IS NOT NULL AND p_rango_hasta < p_rango_desde THEN
    RAISE EXCEPTION 'El rango final no puede ser menor que el inicial.';
  END IF;

  -- Serializar configuraciones concurrentes sobre la misma serie documental
  PERFORM pg_advisory_xact_lock(hashtext('rh_tal_serie:' || v_serie_norm));

  IF p_id IS NOT NULL THEN
    SELECT * INTO v_prev
    FROM public.recibos_historicos_talonarios t
    WHERE t.id = p_id
    FOR UPDATE;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Talonario #% no encontrado.', p_id;
    END IF;
  END IF;

  -- Validar superposición de rangos en la misma secuencia documental (serie + tipo pagador compatible)
  IF coalesce(p_activo, true) IS TRUE AND p_rango_desde IS NOT NULL AND p_rango_hasta IS NOT NULL THEN
    SELECT t.id, t.codigo_talonario, t.rango_desde, t.rango_hasta
    INTO v_solapado
    FROM public.recibos_historicos_talonarios t
    WHERE t.activo IS TRUE
      AND (p_id IS NULL OR t.id <> p_id)
      AND upper(trim(t.serie)) = v_serie_norm
      AND (
        t.tipo_pagador_objetivo = v_tipo_obj
        OR t.tipo_pagador_objetivo = 'mixto'
        OR v_tipo_obj = 'mixto'
      )
      AND t.rango_desde IS NOT NULL
      AND t.rango_hasta IS NOT NULL
      AND t.rango_desde <= p_rango_hasta
      AND t.rango_hasta >= p_rango_desde
    LIMIT 1;

    IF FOUND THEN
      RAISE EXCEPTION 'Rango superpuesto: los folios %–% de serie % se cruzan con el talonario activo % (%–%).',
        p_rango_desde, p_rango_hasta, v_serie_norm, v_solapado.codigo_talonario, v_solapado.rango_desde, v_solapado.rango_hasta;
    END IF;
  END IF;

  PERFORM set_config('app.audit_motivo', coalesce(nullif(trim(p_observacion), ''), 'Configuración talonario histórico FIN-002A.2'), true);

  IF p_id IS NULL THEN
    INSERT INTO public.recibos_historicos_talonarios (
      codigo_talonario, serie, ambito_numeracion, tipo_pagador_objetivo,
      fecha_inicio_habilitada, fecha_corte_real, rango_desde, rango_hasta,
      operador_asignado_id, activo, observacion, created_by
    ) VALUES (
      upper(trim(p_codigo_talonario)), v_serie_norm, v_ambito,
      v_tipo_obj, v_fecha_ini,
      p_fecha_corte_real, p_rango_desde, p_rango_hasta, p_operador_asignado_id, coalesce(p_activo, true),
      nullif(trim(p_observacion), ''), v_actor
    )
    RETURNING id INTO v_id;
  ELSE
    IF EXISTS (SELECT 1 FROM public.recibos_historicos rh WHERE rh.talonario_id = p_id) THEN
      IF v_serie_norm IS DISTINCT FROM v_prev.serie
         OR v_ambito IS DISTINCT FROM v_prev.ambito_numeracion THEN
        RAISE EXCEPTION 'No se puede cambiar serie ni ámbito de un talonario que ya tiene recibos capturados.';
      END IF;

      -- Impedir cambio de tipo de pagador si existen recibos capturados incompatibles
      IF v_tipo_obj <> 'mixto' AND EXISTS (
        SELECT 1 FROM public.recibos_historicos rh
        WHERE rh.talonario_id = p_id
          AND CASE WHEN rh.regularizacion_tarjetas IS NOT NULL THEN v_tipo_obj = 'inquilino'
                   ELSE rh.tipo_pagador <> v_tipo_obj END
      ) THEN
        RAISE EXCEPTION 'No se puede cambiar el tipo objetivo a % porque el talonario ya tiene recibos de otro tipo de pagador.', v_tipo_obj;
      END IF;

      -- Impedir cambio de fechas habilitadas si deja fuera recibos sin excepción autorizada (preserva excepciones auditadas)
      SELECT rh.numero_fisico, rh.fecha_recibo
      INTO v_fuera
      FROM public.recibos_historicos rh
      WHERE rh.talonario_id = p_id
        AND coalesce(rh.excepcion_fecha, false) IS FALSE
        AND (
          rh.fecha_recibo < v_fecha_ini
          OR (p_fecha_corte_real IS NOT NULL AND rh.fecha_recibo > p_fecha_corte_real)
        )
      LIMIT 1;

      IF FOUND THEN
        RAISE EXCEPTION 'No se puede ajustar el período del talonario: el recibo "%" (%) sin excepción de fecha quedaría fuera de % – %.',
          v_fuera.numero_fisico, v_fuera.fecha_recibo, v_fecha_ini, coalesce(p_fecha_corte_real::text, 'sin corte');
      END IF;

      -- No permitir achicar el rango dejando recibos capturados fuera
      SELECT rh.numero_fisico, public.fn_rh_extraer_folio_numerico(rh.numero_fisico) AS folio_num
      INTO v_fuera
      FROM public.recibos_historicos rh
      WHERE rh.talonario_id = p_id
        AND public.fn_rh_extraer_folio_numerico(rh.numero_fisico) IS NOT NULL
        AND (
          (p_rango_desde IS NOT NULL AND public.fn_rh_extraer_folio_numerico(rh.numero_fisico) < p_rango_desde)
          OR (p_rango_hasta IS NOT NULL AND public.fn_rh_extraer_folio_numerico(rh.numero_fisico) > p_rango_hasta)
        )
      LIMIT 1;

      IF FOUND THEN
        RAISE EXCEPTION 'No se puede ajustar el rango: el recibo ya capturado "%" (%) quedaría fuera de %–%.',
          v_fuera.numero_fisico, v_fuera.folio_num, coalesce(p_rango_desde::text, 'sin mínimo'), coalesce(p_rango_hasta::text, 'sin máximo');
      END IF;
    END IF;

    UPDATE public.recibos_historicos_talonarios
    SET codigo_talonario        = upper(trim(p_codigo_talonario)),
        serie                   = v_serie_norm,
        ambito_numeracion       = v_ambito,
        tipo_pagador_objetivo   = v_tipo_obj,
        fecha_inicio_habilitada = v_fecha_ini,
        fecha_corte_real        = p_fecha_corte_real,
        rango_desde             = p_rango_desde,
        rango_hasta             = p_rango_hasta,
        operador_asignado_id    = p_operador_asignado_id,
        activo                  = coalesce(p_activo, true),
        observacion             = nullif(trim(p_observacion), ''),
        updated_at              = now()
    WHERE id = p_id
    RETURNING id INTO v_id;
  END IF;

  RETURN jsonb_build_object('ok', true, 'talonario_id', v_id);
END;
$$;

CREATE OR REPLACE FUNCTION public.rpc_rh_editar_recibo(
  p_recibo_id           bigint,
  p_fecha_recibo        date,
  p_tipo_pagador        text,
  p_socio_id            bigint      DEFAULT NULL,
  p_inquilino_id        bigint      DEFAULT NULL,
  p_tercero_nombre      text        DEFAULT NULL,
  p_tercero_documento   text        DEFAULT NULL,
  p_puesto_id           bigint      DEFAULT NULL,
  p_lineas              jsonb       DEFAULT '[]'::jsonb,
  p_fuente_documento    text        DEFAULT NULL,
  p_archivo_caja_fecha  date        DEFAULT NULL,
  p_observacion         text        DEFAULT NULL,
  p_motivo              text        DEFAULT NULL,
  p_expected_updated_at timestamptz DEFAULT NULL,
  p_excepcion_fecha     boolean     DEFAULT false,
  p_excepcion_motivo    text        DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_actor         uuid := auth.uid();
  v_rol           text := public.get_my_rol();
  v_rec           record;
  v_talonario     record;
  v_snap_antes    jsonb;
  v_snap_desp     jsonb;
  v_linea         jsonb;
  v_idx           integer := 0;
  v_monto_linea   numeric(12,2);
  v_metodo        text;
  v_ref           text;
  v_concepto_id   bigint;
  v_concepto_desc text;
  v_sub_ef        numeric(12,2) := 0;
  v_sub_tr        numeric(12,2) := 0;
  v_total         numeric(12,2) := 0;
  v_tr_sin_ref    boolean := false;
  v_atribucion    text;
  v_nueva_ver     integer;
  v_estado_nuevo  text;
  v_invalida_rev  boolean := false;
BEGIN
  IF v_actor IS NULL OR v_rol IS NULL OR v_rol NOT IN ('Administrador', 'Caja')
     OR NOT EXISTS (SELECT 1 FROM public.perfiles pr WHERE pr.id = v_actor AND pr.activo IS TRUE) THEN
    RAISE EXCEPTION 'Acceso denegado.';
  END IF;

  IF p_motivo IS NULL OR length(trim(p_motivo)) < 5 THEN
    RAISE EXCEPTION 'El motivo de edición es obligatorio (mínimo 5 caracteres).';
  END IF;

  SELECT * INTO v_rec
  FROM public.recibos_historicos rh
  WHERE rh.id = p_recibo_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Recibo histórico #% no encontrado.', p_recibo_id;
  END IF;

  IF p_expected_updated_at IS NOT NULL AND v_rec.updated_at IS DISTINCT FROM p_expected_updated_at THEN
    RAISE EXCEPTION 'Conflicto de concurrencia: el recibo #% fue modificado por otro usuario.', p_recibo_id;
  END IF;

  IF v_rec.regularizacion_tarjetas IS NOT NULL THEN
    RAISE EXCEPTION 'Use la edición documental de regularizaciones de tarjetas.';
  END IF;

  IF v_rec.estado = 'ANULADO' THEN
    RAISE EXCEPTION 'No se puede editar un recibo histórico anulado.';
  END IF;

  IF v_rol = 'Caja' THEN
    IF v_rec.digitado_por IS DISTINCT FROM v_actor OR v_rec.estado NOT IN ('BORRADOR', 'REGISTRADO_PENDIENTE', 'OBSERVADO') THEN
      RAISE EXCEPTION 'Acceso denegado: Caja solo puede editar borradores o pendientes propios.';
    END IF;
  END IF;

  PERFORM 1 FROM public.recibos_historicos_talonarios t WHERE t.id = v_rec.talonario_id FOR SHARE;

  v_talonario := public.fn_rh_validar_fecha_talonario(v_rec.talonario_id, p_fecha_recibo, v_rol, p_excepcion_fecha, p_excepcion_motivo);
  IF p_tipo_pagador NOT IN ('socio', 'inquilino', 'tercero') THEN
    RAISE EXCEPTION 'Tipo de pagador inválido: %.', p_tipo_pagador;
  END IF;
  IF v_talonario.tipo_pagador_objetivo <> 'mixto' AND v_talonario.tipo_pagador_objetivo <> p_tipo_pagador THEN
    RAISE EXCEPTION 'El talonario % corresponde solo a pagadores de tipo %.', v_talonario.codigo_talonario, v_talonario.tipo_pagador_objetivo;
  END IF;

  -- FIN-002A.2: Validar integridad de pagador y folio en edición
  IF p_tipo_pagador = 'socio' AND (p_socio_id IS NULL OR p_inquilino_id IS NOT NULL) THEN
    RAISE EXCEPTION 'Debe indicar socio_id válido.';
  END IF;
  IF p_tipo_pagador = 'inquilino' AND (p_inquilino_id IS NULL OR p_socio_id IS NOT NULL) THEN
    RAISE EXCEPTION 'Debe indicar inquilino_id válido.';
  END IF;
  IF p_tipo_pagador = 'tercero' AND length(trim(coalesce(p_tercero_nombre, ''))) < 2 THEN
    RAISE EXCEPTION 'Debe indicar el nombre del tercero pagador.';
  END IF;

  PERFORM public.fn_rh_validar_folio_en_talonario(v_rec.talonario_id, v_rec.numero_fisico, v_rec.id);

  IF p_lineas IS NULL OR jsonb_typeof(p_lineas) <> 'array' OR jsonb_array_length(p_lineas) = 0 THEN
    RAISE EXCEPTION 'Debe indicar al menos una línea de detalle.';
  END IF;

  SELECT jsonb_build_object(
    'fecha_recibo', v_rec.fecha_recibo,
    'tipo_pagador', v_rec.tipo_pagador,
    'socio_id', v_rec.socio_id,
    'inquilino_id', v_rec.inquilino_id,
    'puesto_id', v_rec.puesto_id,
    'total_general', v_rec.total_general,
    'estado', v_rec.estado,
    'pago_erp_vinculado_id', v_rec.pago_erp_vinculado_id,
    'saldo_inicial_cubierto', v_rec.saldo_inicial_cubierto,
    'evidencia_conciliacion', v_rec.evidencia_conciliacion,
    'lineas', (
      SELECT coalesce(jsonb_agg(row_to_json(d) ORDER BY d.linea_numero), '[]'::jsonb)
      FROM public.recibos_historicos_detalle d
      WHERE d.recibo_historico_id = p_recibo_id
    )
  ) INTO v_snap_antes;

  FOR v_linea IN SELECT * FROM jsonb_array_elements(p_lineas)
  LOOP
    v_idx := v_idx + 1;
    v_monto_linea := round(coalesce((v_linea ->> 'monto')::numeric, 0), 2);
    IF v_monto_linea <= 0 THEN
      RAISE EXCEPTION 'La línea % debe tener importe > 0.', v_idx;
    END IF;
    v_metodo := trim(coalesce(v_linea ->> 'metodo_pago', ''));
    IF v_metodo NOT IN ('Efectivo', 'Transferencia') THEN
      RAISE EXCEPTION 'Método de pago inválido en línea %.', v_idx;
    END IF;
    v_ref := nullif(trim(coalesce(v_linea ->> 'referencia_bancaria', '')), '');
    IF v_metodo = 'Transferencia' AND v_ref IS NULL THEN
      v_tr_sin_ref := true;
    END IF;
    IF v_metodo = 'Efectivo' THEN
      v_sub_ef := round(v_sub_ef + v_monto_linea, 2);
    ELSE
      v_sub_tr := round(v_sub_tr + v_monto_linea, 2);
    END IF;
    v_total := round(v_total + v_monto_linea, 2);
  END LOOP;

  v_atribucion := public.fn_rh_atribucion_historica(
    p_puesto_id, p_fecha_recibo, p_tipo_pagador,
    CASE WHEN p_tipo_pagador = 'socio' THEN p_socio_id WHEN p_tipo_pagador = 'inquilino' THEN p_inquilino_id ELSE NULL END
  );
  v_nueva_ver := v_rec.version_actual + 1;

  v_invalida_rev := v_rec.estado IN ('CONCILIADO_EXISTENTE', 'RECONOCIDO_FALTANTE');
  v_estado_nuevo := CASE WHEN v_invalida_rev THEN 'REGISTRADO_PENDIENTE' ELSE v_rec.estado END;

  PERFORM set_config('app.audit_motivo', trim(p_motivo), true);

  UPDATE public.recibos_historicos
  SET fecha_recibo                 = p_fecha_recibo,
      excepcion_fecha              = coalesce(p_excepcion_fecha, v_rec.excepcion_fecha),
      excepcion_autorizada_por     = CASE WHEN coalesce(p_excepcion_fecha, false) THEN v_actor ELSE v_rec.excepcion_autorizada_por END,
      excepcion_motivo             = CASE WHEN coalesce(p_excepcion_fecha, false) THEN trim(p_excepcion_motivo) ELSE v_rec.excepcion_motivo END,
      tipo_pagador                 = p_tipo_pagador,
      socio_id                     = p_socio_id,
      inquilino_id                 = p_inquilino_id,
      tercero_nombre               = CASE WHEN p_tipo_pagador = 'tercero' THEN trim(p_tercero_nombre) ELSE NULL END,
      tercero_documento            = nullif(trim(p_tercero_documento), ''),
      puesto_id                    = p_puesto_id,
      atribucion_estado            = v_atribucion,
      estado                       = v_estado_nuevo,
      pago_erp_vinculado_id        = CASE WHEN v_invalida_rev THEN NULL ELSE v_rec.pago_erp_vinculado_id END,
      saldo_inicial_cubierto       = CASE WHEN v_invalida_rev THEN false ELSE v_rec.saldo_inicial_cubierto END,
      evidencia_conciliacion       = CASE WHEN v_invalida_rev THEN NULL ELSE v_rec.evidencia_conciliacion END,
      revisado_at                  = CASE WHEN v_invalida_rev THEN NULL ELSE v_rec.revisado_at END,
      revisado_por                 = CASE WHEN v_invalida_rev THEN NULL ELSE v_rec.revisado_por END,
      total_general                = v_total,
      subtotal_efectivo            = v_sub_ef,
      subtotal_transferencia       = v_sub_tr,
      transferencia_sin_referencia = v_tr_sin_ref,
      fuente_documento             = coalesce(nullif(trim(p_fuente_documento), ''), v_rec.fuente_documento),
      archivo_caja_fecha           = p_archivo_caja_fecha,
      observacion                  = nullif(trim(p_observacion), ''),
      version_actual               = v_nueva_ver,
      updated_at                   = now()
  WHERE id = p_recibo_id;

  DELETE FROM public.recibos_historicos_detalle WHERE recibo_historico_id = p_recibo_id;

  v_idx := 0;
  FOR v_linea IN SELECT * FROM jsonb_array_elements(p_lineas)
  LOOP
    v_idx := v_idx + 1;
    v_concepto_id := NULLIF(trim(coalesce(v_linea ->> 'concepto_id', '')), '')::bigint;
    v_concepto_desc := nullif(trim(coalesce(v_linea ->> 'concepto_descripcion', '')), '');
    IF v_concepto_desc IS NULL AND v_concepto_id IS NOT NULL THEN
      SELECT c.nombre INTO v_concepto_desc FROM public.conceptos c WHERE c.id = v_concepto_id;
    END IF;
    INSERT INTO public.recibos_historicos_detalle (
      recibo_historico_id, linea_numero, concepto_id, concepto_descripcion,
      periodo_anio, periodo_mes, monto, metodo_pago, referencia_bancaria, observacion
    ) VALUES (
      p_recibo_id, v_idx, v_concepto_id, v_concepto_desc,
      NULLIF(trim(coalesce(v_linea ->> 'periodo_anio', '')), '')::smallint,
      NULLIF(trim(coalesce(v_linea ->> 'periodo_mes', '')), '')::smallint,
      round((v_linea ->> 'monto')::numeric, 2),
      trim(v_linea ->> 'metodo_pago'),
      nullif(trim(coalesce(v_linea ->> 'referencia_bancaria', '')), ''),
      nullif(trim(coalesce(v_linea ->> 'observacion', '')), '')
    );
  END LOOP;

  v_snap_desp := jsonb_build_object(
    'fecha_recibo', p_fecha_recibo,
    'tipo_pagador', p_tipo_pagador,
    'atribucion_estado', v_atribucion,
    'estado', v_estado_nuevo,
    'total_general', v_total,
    'subtotal_efectivo', v_sub_ef,
    'subtotal_transferencia', v_sub_tr,
    'lineas', p_lineas
  );

  INSERT INTO public.recibos_historicos_versiones (
    recibo_historico_id, version_numero, tipo_evento, estado_anterior, estado_nuevo,
    motivo, snapshot_antes, snapshot_despues, actor_id
  ) VALUES (
    p_recibo_id, v_nueva_ver,
    CASE WHEN v_invalida_rev THEN 'REVERSION_ESTADO' ELSE 'EDICION' END,
    v_rec.estado, v_estado_nuevo,
    trim(p_motivo), v_snap_antes, v_snap_desp, v_actor
  );

  RETURN jsonb_build_object(
    'ok', true,
    'recibo_id', p_recibo_id,
    'version_actual', v_nueva_ver,
    'estado', v_estado_nuevo,
    'total_general', v_total,
    'requiere_nueva_revision', v_invalida_rev
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.rpc_rh_revisar_estado_recibo(
  p_recibo_id               bigint,
  p_nuevo_estado            text,
  p_motivo                  text,
  p_pago_erp_vinculado_id   bigint      DEFAULT NULL,
  p_saldo_inicial_cubierto  boolean     DEFAULT false,
  p_evidencia_conciliacion  text        DEFAULT NULL,
  p_expected_updated_at     timestamptz DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_actor       uuid := auth.uid();
  v_rec         record;
  v_pago        record;
  v_nueva_ver   integer;
  v_tipo_evento text;
  v_evid        text := trim(coalesce(p_evidencia_conciliacion, ''));
BEGIN
  IF v_actor IS NULL OR public.get_my_rol() IS DISTINCT FROM 'Administrador'
     OR NOT EXISTS (SELECT 1 FROM public.perfiles pr WHERE pr.id = v_actor AND pr.activo IS TRUE) THEN
    RAISE EXCEPTION 'Acceso denegado: solo Administrador puede aprobar conciliaciones o cambiar estados de revisión.';
  END IF;

  IF p_nuevo_estado NOT IN ('REGISTRADO_PENDIENTE', 'OBSERVADO', 'CONCILIADO_EXISTENTE', 'RECONOCIDO_FALTANTE', 'ANULADO') THEN
    RAISE EXCEPTION 'Estado de revisión inválido: %.', p_nuevo_estado;
  END IF;
  IF p_motivo IS NULL OR length(trim(p_motivo)) < 5 THEN
    RAISE EXCEPTION 'El motivo de revisión es obligatorio (mínimo 5 caracteres).';
  END IF;

  SELECT * INTO v_rec
  FROM public.recibos_historicos rh
  WHERE rh.id = p_recibo_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Recibo histórico #% no encontrado.', p_recibo_id;
  END IF;

  IF p_expected_updated_at IS NOT NULL AND v_rec.updated_at IS DISTINCT FROM p_expected_updated_at THEN
    RAISE EXCEPTION 'Conflicto de concurrencia: el recibo #% fue actualizado por otro usuario.', p_recibo_id;
  END IF;

  IF v_rec.regularizacion_tarjetas IS NOT NULL AND (
    p_nuevo_estado NOT IN ('REGISTRADO_PENDIENTE','OBSERVADO','ANULADO')
    OR p_pago_erp_vinculado_id IS NOT NULL OR coalesce(p_saldo_inicial_cubierto,false)
    OR v_evid <> ''
  ) THEN
    RAISE EXCEPTION 'La regularización de tarjetas solo admite revisión o anulación documental.';
  END IF;

  IF p_nuevo_estado = 'CONCILIADO_EXISTENTE' THEN
    IF p_pago_erp_vinculado_id IS NULL AND NOT coalesce(p_saldo_inicial_cubierto, false) THEN
      RAISE EXCEPTION 'Para marcar CONCILIADO_EXISTENTE debe vincular un pago ERP vigente o confirmar saldo_inicial_cubierto.';
    END IF;
    IF p_pago_erp_vinculado_id IS NOT NULL AND coalesce(p_saldo_inicial_cubierto, false) THEN
      RAISE EXCEPTION 'Indique vínculo a pago ERP o saldo_inicial_cubierto, no ambos.';
    END IF;
    IF length(v_evid) < 5 THEN
      RAISE EXCEPTION 'Debe documentar la evidencia de conciliación (mínimo 5 caracteres).';
    END IF;

    IF p_pago_erp_vinculado_id IS NOT NULL THEN
      SELECT * INTO v_pago
      FROM public.pagos p
      WHERE p.id = p_pago_erp_vinculado_id
      FOR SHARE;

      IF NOT FOUND THEN
        RAISE EXCEPTION 'El pago ERP vinculado #% no existe.', p_pago_erp_vinculado_id;
      END IF;
      IF v_pago.deleted_at IS NOT NULL THEN
        RAISE EXCEPTION 'No se puede conciliar contra el pago #% porque está ANULADO.', p_pago_erp_vinculado_id;
      END IF;
      IF (v_rec.tipo_pagador = 'socio' AND v_pago.socio_id IS DISTINCT FROM v_rec.socio_id)
         OR (v_rec.tipo_pagador = 'inquilino' AND v_pago.inquilino_id IS DISTINCT FROM v_rec.inquilino_id) THEN
        RAISE EXCEPTION 'El pago ERP #% pertenece a otro pagador; no es elegible para este recibo.', p_pago_erp_vinculado_id;
      END IF;
      IF round(v_pago.monto_total, 2) <> round(v_rec.total_general, 2) THEN
        RAISE EXCEPTION 'El monto del pago ERP #% (S/ %) no coincide exactamente con el recibo (S/ %); derive coincidencias parciales a OBSERVADO.',
          p_pago_erp_vinculado_id, v_pago.monto_total, v_rec.total_general;
      END IF;
      IF EXISTS (
        SELECT 1 FROM public.recibos_historicos rh2
        WHERE rh2.pago_erp_vinculado_id = p_pago_erp_vinculado_id
          AND rh2.estado = 'CONCILIADO_EXISTENTE'
          AND rh2.id <> p_recibo_id
      ) THEN
        RAISE EXCEPTION 'El pago ERP #% ya está conciliado con otro recibo histórico.', p_pago_erp_vinculado_id;
      END IF;
    ELSE
      IF length(v_evid) < 10 THEN
        RAISE EXCEPTION 'La conciliación por saldo inicial cubierto requiere evidencia detallada (mínimo 10 caracteres).';
      END IF;
    END IF;
  END IF;

  IF p_nuevo_estado = 'RECONOCIDO_FALTANTE' THEN
    IF v_rec.total_general <= 0 THEN
      RAISE EXCEPTION 'No se puede reconocer como ingreso faltante un recibo sin importe > 0.';
    END IF;
    IF length(v_evid) < 5 THEN
      RAISE EXCEPTION 'Todo reconocimiento como ingreso faltante requiere evidencia documental explícita (mínimo 5 caracteres).';
    END IF;
    IF v_rec.atribucion_estado = 'AMBIGUA' THEN
      RAISE EXCEPTION 'El recibo tiene atribución AMBIGUA: resuelva primero el pagador/puesto o manténgalo en OBSERVADO.';
    END IF;
    IF v_rec.transferencia_sin_referencia IS TRUE AND length(v_evid) < 10 THEN
      RAISE EXCEPTION 'Recibo con transferencia sin referencia bancaria: requiere confirmación documental detallada (mínimo 10 caracteres) para reconocerlo.';
    END IF;
  END IF;

  v_nueva_ver := v_rec.version_actual + 1;
  v_tipo_evento := CASE
    WHEN p_nuevo_estado = 'ANULADO' THEN 'ANULACION'
    WHEN v_rec.estado IN ('CONCILIADO_EXISTENTE', 'RECONOCIDO_FALTANTE', 'ANULADO') AND p_nuevo_estado IN ('REGISTRADO_PENDIENTE', 'OBSERVADO') THEN 'REVERSION_ESTADO'
    ELSE 'REVISION_ESTADO'
  END;

  PERFORM set_config('app.audit_motivo', trim(p_motivo), true);

  UPDATE public.recibos_historicos
  SET estado                 = p_nuevo_estado,
      pago_erp_vinculado_id  = CASE WHEN p_nuevo_estado = 'CONCILIADO_EXISTENTE' THEN p_pago_erp_vinculado_id ELSE NULL END,
      saldo_inicial_cubierto = CASE WHEN p_nuevo_estado = 'CONCILIADO_EXISTENTE' THEN coalesce(p_saldo_inicial_cubierto, false) ELSE false END,
      evidencia_conciliacion = coalesce(nullif(v_evid, ''), v_rec.evidencia_conciliacion),
      revisado_at            = now(),
      revisado_por           = v_actor,
      anulado_at             = CASE WHEN p_nuevo_estado = 'ANULADO' THEN now() ELSE NULL END,
      anulado_por            = CASE WHEN p_nuevo_estado = 'ANULADO' THEN v_actor ELSE NULL END,
      motivo_anulacion       = CASE WHEN p_nuevo_estado = 'ANULADO' THEN trim(p_motivo) ELSE NULL END,
      version_actual         = v_nueva_ver,
      updated_at             = now()
  WHERE id = p_recibo_id;

  INSERT INTO public.recibos_historicos_versiones (
    recibo_historico_id, version_numero, tipo_evento, estado_anterior, estado_nuevo,
    motivo, snapshot_antes, snapshot_despues, actor_id
  ) VALUES (
    p_recibo_id, v_nueva_ver, v_tipo_evento, v_rec.estado, p_nuevo_estado, trim(p_motivo),
    jsonb_build_object('estado', v_rec.estado, 'pago_erp_vinculado_id', v_rec.pago_erp_vinculado_id, 'saldo_inicial_cubierto', v_rec.saldo_inicial_cubierto),
    jsonb_build_object('estado', p_nuevo_estado, 'pago_erp_vinculado_id', p_pago_erp_vinculado_id, 'saldo_inicial_cubierto', p_saldo_inicial_cubierto, 'evidencia', v_evid),
    v_actor
  );

  RETURN jsonb_build_object('ok', true, 'recibo_id', p_recibo_id, 'estado', p_nuevo_estado, 'version_actual', v_nueva_ver);
END;
$$;

CREATE OR REPLACE FUNCTION public.rpc_rh_listar_recibos(
  p_fecha_desde   date    DEFAULT NULL,
  p_fecha_hasta   date    DEFAULT NULL,
  p_talonario_id  bigint  DEFAULT NULL,
  p_numero        text    DEFAULT NULL,
  p_estado        text    DEFAULT NULL,
  p_tipo_pagador  text    DEFAULT NULL,
  p_operador_id   uuid    DEFAULT NULL,
  p_metodo_pago   text    DEFAULT NULL,
  p_texto         text    DEFAULT NULL,
  p_limit         integer DEFAULT 50,
  p_offset        integer DEFAULT 0
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_actor uuid := auth.uid();
  v_num   text := public.fn_rh_normalizar_numero(p_numero);
  v_txt   text := nullif(trim(coalesce(p_texto, '')), '');
  v_total integer;
  v_items jsonb;
BEGIN
  IF v_actor IS NULL
     OR NOT EXISTS (
       SELECT 1 FROM public.perfiles pr
       WHERE pr.id = v_actor AND pr.activo IS TRUE
         AND pr.rol::text IN ('Administrador', 'Caja', 'Asistente')
     ) THEN
    RAISE EXCEPTION 'Acceso denegado.';
  END IF;

  SELECT count(*)::integer
  INTO v_total
  FROM public.recibos_historicos rh
  LEFT JOIN public.socios s ON s.id = rh.socio_id
  LEFT JOIN public.inquilinos i ON i.id = rh.inquilino_id
  LEFT JOIN public.puestos pu ON pu.id = rh.puesto_id
  WHERE (p_fecha_desde IS NULL OR rh.fecha_recibo >= p_fecha_desde)
    AND (p_fecha_hasta IS NULL OR rh.fecha_recibo <= p_fecha_hasta)
    AND (p_talonario_id IS NULL OR rh.talonario_id = p_talonario_id)
    AND (v_num = '' OR rh.numero_normalizado LIKE '%' || v_num || '%')
    AND (p_estado IS NULL OR p_estado = '' OR rh.estado = p_estado)
    AND (p_tipo_pagador IS NULL OR p_tipo_pagador = ''
      OR (p_tipo_pagador = 'regularizacion_tarjetas' AND rh.regularizacion_tarjetas IS NOT NULL)
      OR (rh.regularizacion_tarjetas IS NULL AND rh.tipo_pagador = p_tipo_pagador))
    AND (p_operador_id IS NULL OR rh.digitado_por = p_operador_id)
    AND (
      p_metodo_pago IS NULL OR p_metodo_pago = ''
      OR (p_metodo_pago = 'Efectivo' AND rh.subtotal_efectivo > 0)
      OR (p_metodo_pago = 'Transferencia' AND rh.subtotal_transferencia > 0)
      OR (rh.regularizacion_tarjetas->>'metodo_pago' = p_metodo_pago)
    )
    AND (
      v_txt IS NULL
      OR rh.numero_fisico ILIKE '%' || v_txt || '%'
      OR rh.regularizacion_tarjetas->>'descripcion' ILIKE '%' || v_txt || '%'
      OR rh.regularizacion_tarjetas->>'periodo' ILIKE '%' || v_txt || '%'
      OR coalesce(s.nombres || ' ' || s.apellidos, i.nombres || ' ' || i.apellidos, rh.tercero_nombre, '') ILIKE '%' || v_txt || '%'
      OR coalesce(pu.codigo_puesto, '') ILIKE '%' || v_txt || '%'
      OR EXISTS (
        SELECT 1 FROM public.recibos_historicos_detalle d
        WHERE d.recibo_historico_id = rh.id AND d.concepto_descripcion ILIKE '%' || v_txt || '%'
      )
    );

  SELECT coalesce(jsonb_agg(row_to_json(q) ORDER BY q.fecha_recibo DESC, q.id DESC), '[]'::jsonb)
  INTO v_items
  FROM (
    SELECT
      rh.id,
      rh.talonario_id,
      tl.codigo_talonario,
      rh.serie_fisica,
      rh.numero_fisico,
      rh.fecha_recibo,
      (rh.digitado_at AT TIME ZONE 'America/Lima')::date AS fecha_digitacion,
      rh.digitado_at,
      rh.digitado_por,
      op.nombres AS operador_nombre,
      rh.tipo_pagador,
      rh.socio_id,
      rh.inquilino_id,
      CASE
        WHEN rh.tipo_pagador = 'socio' THEN s.nombres || ' ' || s.apellidos
        WHEN rh.tipo_pagador = 'inquilino' THEN i.nombres || ' ' || i.apellidos
        ELSE rh.tercero_nombre
      END AS pagador_nombre,
      pu.codigo_puesto AS numero_puesto,
      rh.atribucion_estado,
      rh.estado,
      rh.total_general,
      rh.regularizacion_tarjetas,
      rh.subtotal_efectivo,
      rh.subtotal_transferencia,
      rh.transferencia_sin_referencia,
      rh.pago_erp_vinculado_id,
      rh.saldo_inicial_cubierto,
      (
        rh.estado = 'CONCILIADO_EXISTENTE'
        AND rh.pago_erp_vinculado_id IS NOT NULL
        AND EXISTS (
          SELECT 1 FROM public.pagos p
          WHERE p.id = rh.pago_erp_vinculado_id
            AND (p.deleted_at IS NOT NULL OR round(p.monto_total, 2) <> round(rh.total_general, 2))
        )
      ) AS enlace_erp_invalido,
      rh.version_actual,
      rh.updated_at
    FROM public.recibos_historicos rh
    JOIN public.recibos_historicos_talonarios tl ON tl.id = rh.talonario_id
    LEFT JOIN public.perfiles op ON op.id = rh.digitado_por
    LEFT JOIN public.socios s ON s.id = rh.socio_id
    LEFT JOIN public.inquilinos i ON i.id = rh.inquilino_id
    LEFT JOIN public.puestos pu ON pu.id = rh.puesto_id
    WHERE (p_fecha_desde IS NULL OR rh.fecha_recibo >= p_fecha_desde)
      AND (p_fecha_hasta IS NULL OR rh.fecha_recibo <= p_fecha_hasta)
      AND (p_talonario_id IS NULL OR rh.talonario_id = p_talonario_id)
      AND (v_num = '' OR rh.numero_normalizado LIKE '%' || v_num || '%')
      AND (p_estado IS NULL OR p_estado = '' OR rh.estado = p_estado)
      AND (p_tipo_pagador IS NULL OR p_tipo_pagador = ''
      OR (p_tipo_pagador = 'regularizacion_tarjetas' AND rh.regularizacion_tarjetas IS NOT NULL)
      OR (rh.regularizacion_tarjetas IS NULL AND rh.tipo_pagador = p_tipo_pagador))
      AND (p_operador_id IS NULL OR rh.digitado_por = p_operador_id)
      AND (
        p_metodo_pago IS NULL OR p_metodo_pago = ''
        OR (p_metodo_pago = 'Efectivo' AND rh.subtotal_efectivo > 0)
        OR (p_metodo_pago = 'Transferencia' AND rh.subtotal_transferencia > 0)
      OR (rh.regularizacion_tarjetas->>'metodo_pago' = p_metodo_pago)
      )
      AND (
        v_txt IS NULL
        OR rh.numero_fisico ILIKE '%' || v_txt || '%'
      OR rh.regularizacion_tarjetas->>'descripcion' ILIKE '%' || v_txt || '%'
      OR rh.regularizacion_tarjetas->>'periodo' ILIKE '%' || v_txt || '%'
        OR coalesce(s.nombres || ' ' || s.apellidos, i.nombres || ' ' || i.apellidos, rh.tercero_nombre, '') ILIKE '%' || v_txt || '%'
        OR coalesce(pu.codigo_puesto, '') ILIKE '%' || v_txt || '%'
        OR EXISTS (
          SELECT 1 FROM public.recibos_historicos_detalle d
          WHERE d.recibo_historico_id = rh.id AND d.concepto_descripcion ILIKE '%' || v_txt || '%'
        )
      )
    ORDER BY rh.fecha_recibo DESC, rh.id DESC
    LIMIT greatest(1, least(coalesce(p_limit, 50), 200))
    OFFSET greatest(0, coalesce(p_offset, 0))
  ) q;

  RETURN jsonb_build_object('items', v_items, 'total_count', v_total);
END;
$$;

CREATE OR REPLACE FUNCTION public.rpc_rh_panel_avance(
  p_fecha_desde   date    DEFAULT NULL,
  p_fecha_hasta   date    DEFAULT NULL,
  p_modo_fecha    text    DEFAULT 'original',
  p_talonario_id  bigint  DEFAULT NULL,
  p_tipo_pagador  text    DEFAULT NULL,
  p_operador_id   uuid    DEFAULT NULL,
  p_anio_meta     integer DEFAULT 2026,
  p_mes_meta      integer DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_actor           uuid := auth.uid();
  v_desde_ef        date := p_fecha_desde;
  v_hasta_ef        date := p_fecha_hasta;
  v_meta_elegible   boolean := false;
  v_totales         record;
  v_esperado        integer;
  v_monto_cierre    numeric(12,2);
  v_cobertura_meta  text := 'SIN_META';
  v_pct             numeric(6,2);
  v_por_estado      jsonb;
  v_por_op          jsonb;
  v_por_tal         jsonb;
  v_faltantes       jsonb := '[]'::jsonb;
  v_falt_estado     text := 'SIN_TALONARIO';
  v_tal_rec         record;
  v_cnt_no_num      integer := 0;
BEGIN
  IF v_actor IS NULL
     OR NOT EXISTS (
       SELECT 1 FROM public.perfiles pr
       WHERE pr.id = v_actor AND pr.activo IS TRUE
         AND pr.rol::text IN ('Administrador', 'Caja', 'Asistente')
     ) THEN
    RAISE EXCEPTION 'Acceso denegado.';
  END IF;

  -- R3: Alinear exactamente el ámbito del numerador y del denominador (meta)
  IF coalesce(p_modo_fecha, 'original') = 'original' AND p_operador_id IS NULL AND (p_tipo_pagador IS NULL OR p_tipo_pagador = '') THEN
    IF p_fecha_desde IS NULL AND p_fecha_hasta IS NULL AND p_anio_meta IS NOT NULL THEN
      IF p_mes_meta IS NOT NULL THEN
        v_desde_ef := make_date(p_anio_meta, p_mes_meta, 1);
        v_hasta_ef := (v_desde_ef + INTERVAL '1 month - 1 day')::date;
      ELSE
        v_desde_ef := make_date(p_anio_meta, 1, 1);
        v_hasta_ef := make_date(p_anio_meta, 12, 31);
      END IF;
      v_meta_elegible := true;
    ELSIF p_fecha_desde IS NOT NULL AND p_fecha_hasta IS NOT NULL AND p_anio_meta IS NOT NULL THEN
      IF p_mes_meta IS NOT NULL
         AND p_fecha_desde = make_date(p_anio_meta, p_mes_meta, 1)
         AND p_fecha_hasta = (make_date(p_anio_meta, p_mes_meta, 1) + INTERVAL '1 month - 1 day')::date THEN
        v_meta_elegible := true;
      ELSIF p_mes_meta IS NULL
         AND p_fecha_desde = make_date(p_anio_meta, 1, 1)
         AND p_fecha_hasta = make_date(p_anio_meta, 12, 31) THEN
        v_meta_elegible := true;
      END IF;
    END IF;
  END IF;

  SELECT
    count(DISTINCT rh.id) AS total_documentos,
    count(*) FILTER (WHERE rh.regularizacion_tarjetas IS NOT NULL) AS regularizaciones_tarjetas,
    count(DISTINCT rh.id) FILTER (WHERE rh.estado = 'CONCILIADO_EXISTENTE') AS conciliados,
    count(DISTINCT rh.id) FILTER (WHERE rh.estado = 'RECONOCIDO_FALTANTE') AS reconocidos_faltantes,
    count(DISTINCT rh.id) FILTER (WHERE rh.estado IN ('BORRADOR', 'REGISTRADO_PENDIENTE')) AS pendientes_revision,
    count(DISTINCT rh.id) FILTER (WHERE rh.estado = 'OBSERVADO') AS observados,
    count(DISTINCT rh.id) FILTER (WHERE rh.estado = 'ANULADO') AS anulados,
    coalesce(sum(rh.total_general) FILTER (WHERE rh.estado = 'RECONOCIDO_FALTANTE'), 0) AS monto_reconocido_faltante,
    coalesce(sum(rh.total_general) FILTER (WHERE rh.estado IN ('BORRADOR', 'REGISTRADO_PENDIENTE')), 0) AS monto_provisional_pendiente,
    coalesce(sum(rh.total_general) FILTER (WHERE rh.estado = 'CONCILIADO_EXISTENTE'), 0) AS monto_conciliado_existente
  INTO v_totales
  FROM public.recibos_historicos rh
  WHERE (
      v_desde_ef IS NULL
      OR (CASE WHEN p_modo_fecha = 'digitacion' THEN (rh.digitado_at AT TIME ZONE 'America/Lima')::date ELSE rh.fecha_recibo END) >= v_desde_ef
    )
    AND (
      v_hasta_ef IS NULL
      OR (CASE WHEN p_modo_fecha = 'digitacion' THEN (rh.digitado_at AT TIME ZONE 'America/Lima')::date ELSE rh.fecha_recibo END) <= v_hasta_ef
    )
    AND (p_talonario_id IS NULL OR rh.talonario_id = p_talonario_id)
    AND (p_tipo_pagador IS NULL OR p_tipo_pagador = '' OR rh.tipo_pagador = p_tipo_pagador)
    AND (p_operador_id IS NULL OR rh.digitado_por = p_operador_id);

  -- R3: Política anti-doble-suma: prioridad meta exacta del mismo ámbito; sino suma por talonarios del mismo mes/año
  IF v_meta_elegible THEN
    SELECT m.cantidad_esperada, m.monto_cierre_referencia
    INTO v_esperado, v_monto_cierre
    FROM public.recibos_historicos_metas m
    WHERE m.anio = p_anio_meta::smallint
      AND m.mes IS NOT DISTINCT FROM p_mes_meta::smallint
      AND m.talonario_id IS NOT DISTINCT FROM p_talonario_id
    LIMIT 1;

    IF FOUND THEN
      v_cobertura_meta := 'EXACTA';
    ELSIF p_talonario_id IS NULL THEN
      SELECT sum(m.cantidad_esperada)::integer, sum(m.monto_cierre_referencia)
      INTO v_esperado, v_monto_cierre
      FROM public.recibos_historicos_metas m
      WHERE m.anio = p_anio_meta::smallint
        AND m.mes IS NOT DISTINCT FROM p_mes_meta::smallint
        AND m.talonario_id IS NOT NULL;
      IF v_esperado IS NOT NULL THEN
        v_cobertura_meta := 'SUMA_TALONARIOS';
      END IF;
    END IF;
  END IF;

  IF v_esperado IS NOT NULL AND v_esperado > 0 THEN
    v_pct := round((v_totales.total_documentos::numeric / v_esperado::numeric) * 100.0, 2);
  ELSE
    v_pct := NULL;
  END IF;

  SELECT coalesce(jsonb_agg(row_to_json(e)), '[]'::jsonb)
  INTO v_por_estado
  FROM (
    SELECT rh.estado, count(DISTINCT rh.id) AS cantidad, coalesce(sum(rh.total_general), 0) AS monto
    FROM public.recibos_historicos rh
    WHERE (p_talonario_id IS NULL OR rh.talonario_id = p_talonario_id)
      AND (p_tipo_pagador IS NULL OR p_tipo_pagador = '' OR rh.tipo_pagador = p_tipo_pagador)
      AND (p_operador_id IS NULL OR rh.digitado_por = p_operador_id)
      AND (v_desde_ef IS NULL OR (CASE WHEN p_modo_fecha = 'digitacion' THEN (rh.digitado_at AT TIME ZONE 'America/Lima')::date ELSE rh.fecha_recibo END) >= v_desde_ef)
      AND (v_hasta_ef IS NULL OR (CASE WHEN p_modo_fecha = 'digitacion' THEN (rh.digitado_at AT TIME ZONE 'America/Lima')::date ELSE rh.fecha_recibo END) <= v_hasta_ef)
    GROUP BY rh.estado
    ORDER BY rh.estado
  ) e;

  SELECT coalesce(jsonb_agg(row_to_json(o)), '[]'::jsonb)
  INTO v_por_op
  FROM (
    SELECT rh.digitado_por, coalesce(pr.nombres, 'Operador') AS operador_nombre, count(DISTINCT rh.id) AS cantidad
    FROM public.recibos_historicos rh
    LEFT JOIN public.perfiles pr ON pr.id = rh.digitado_por
    WHERE (p_talonario_id IS NULL OR rh.talonario_id = p_talonario_id)
      AND (p_tipo_pagador IS NULL OR p_tipo_pagador = '' OR rh.tipo_pagador = p_tipo_pagador)
      AND (p_operador_id IS NULL OR rh.digitado_por = p_operador_id)
      AND (v_desde_ef IS NULL OR (CASE WHEN p_modo_fecha = 'digitacion' THEN (rh.digitado_at AT TIME ZONE 'America/Lima')::date ELSE rh.fecha_recibo END) >= v_desde_ef)
      AND (v_hasta_ef IS NULL OR (CASE WHEN p_modo_fecha = 'digitacion' THEN (rh.digitado_at AT TIME ZONE 'America/Lima')::date ELSE rh.fecha_recibo END) <= v_hasta_ef)
    GROUP BY rh.digitado_por, pr.nombres
    ORDER BY cantidad DESC
  ) o;

  SELECT coalesce(jsonb_agg(row_to_json(tl)), '[]'::jsonb)
  INTO v_por_tal
  FROM (
    SELECT t.id AS talonario_id, t.codigo_talonario, t.serie, count(DISTINCT rh.id) AS cantidad
    FROM public.recibos_historicos rh
    JOIN public.recibos_historicos_talonarios t ON t.id = rh.talonario_id
    WHERE (p_talonario_id IS NULL OR rh.talonario_id = p_talonario_id)
      AND (p_tipo_pagador IS NULL OR p_tipo_pagador = '' OR rh.tipo_pagador = p_tipo_pagador)
      AND (p_operador_id IS NULL OR rh.digitado_por = p_operador_id)
      AND (v_desde_ef IS NULL OR (CASE WHEN p_modo_fecha = 'digitacion' THEN (rh.digitado_at AT TIME ZONE 'America/Lima')::date ELSE rh.fecha_recibo END) >= v_desde_ef)
      AND (v_hasta_ef IS NULL OR (CASE WHEN p_modo_fecha = 'digitacion' THEN (rh.digitado_at AT TIME ZONE 'America/Lima')::date ELSE rh.fecha_recibo END) <= v_hasta_ef)
    GROUP BY t.id, t.codigo_talonario, t.serie
    ORDER BY t.codigo_talonario
  ) tl;

  IF p_talonario_id IS NOT NULL THEN
    SELECT * INTO v_tal_rec FROM public.recibos_historicos_talonarios WHERE id = p_talonario_id;
    IF v_tal_rec.rango_desde IS NULL OR v_tal_rec.rango_hasta IS NULL THEN
      v_falt_estado := 'SIN_RANGO';
    ELSE
      SELECT count(*)::integer INTO v_cnt_no_num
      FROM public.recibos_historicos rh
      WHERE rh.talonario_id = p_talonario_id AND rh.numero_normalizado !~ '^[0-9]+$';

      IF v_cnt_no_num > 0 THEN
        v_falt_estado := 'NO_DETERMINADO_ALFANUMERICO';
        v_faltantes := '[]'::jsonb;
      ELSE
        v_falt_estado := 'CALCULADO';
        SELECT coalesce(jsonb_agg(gs.num ORDER BY gs.num), '[]'::jsonb)
        INTO v_faltantes
        FROM generate_series(v_tal_rec.rango_desde, least(v_tal_rec.rango_hasta, v_tal_rec.rango_desde + 1999)) AS gs(num)
        WHERE NOT EXISTS (
          SELECT 1 FROM public.recibos_historicos rh
          WHERE rh.talonario_id = p_talonario_id
            AND rh.numero_normalizado ~ '^[0-9]+$'
            AND rh.numero_normalizado::bigint = gs.num
        );
      END IF;
    END IF;
  END IF;

  RETURN jsonb_build_object(
    'fecha_desde_efectiva', v_desde_ef,
    'fecha_hasta_efectiva', v_hasta_ef,
    'cobertura_meta', v_cobertura_meta,
    'total_documentos', v_totales.total_documentos,
    'regularizaciones_tarjetas', v_totales.regularizaciones_tarjetas,
    'recibos_individuales', v_totales.total_documentos - v_totales.regularizaciones_tarjetas,
    'conciliados', v_totales.conciliados,
    'reconocidos_faltantes', v_totales.reconocidos_faltantes,
    'pendientes_revision', v_totales.pendientes_revision,
    'observados', v_totales.observados,
    'anulados', v_totales.anulados,
    'cantidad_esperada', v_esperado,
    'faltantes_para_meta', CASE WHEN v_esperado IS NOT NULL THEN greatest(0, v_esperado - v_totales.total_documentos) ELSE NULL END,
    'porcentaje_captura', v_pct,
    'excede_esperado', (v_esperado IS NOT NULL AND v_totales.total_documentos > v_esperado),
    'monto_reconocido_faltante', v_totales.monto_reconocido_faltante,
    'monto_provisional_pendiente', v_totales.monto_provisional_pendiente,
    'monto_conciliado_existente', v_totales.monto_conciliado_existente,
    'monto_cierre_referencia', v_monto_cierre,
    'por_estado', v_por_estado,
    'por_operador', v_por_op,
    'por_talonario', v_por_tal,
    'faltantes_estado', v_falt_estado,
    'faltantes_numeracion', v_faltantes
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.rpc_rh_reporte_ingresos(
  p_desde        date,
  p_hasta        date,
  p_talonario_id bigint DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_actor          uuid := auth.uid();
  v_ts_ini         timestamptz := p_desde::timestamp AT TIME ZONE 'America/Lima';
  v_ts_fin         timestamptz := (p_hasta + 1)::timestamp AT TIME ZONE 'America/Lima';
  v_dig_total      numeric(12,2) := 0;
  v_dig_ef         numeric(12,2) := 0;
  v_dig_tr         numeric(12,2) := 0;
  v_dig_cant       integer := 0;
  v_dig_sf         integer := 0;
  v_hist           record;
  v_cierre_ref     numeric(12,2);
  v_alcance_meta   boolean := false;
  v_anio_desde     integer := EXTRACT(YEAR FROM p_desde)::integer;
  v_mes_desde      integer := EXTRACT(MONTH FROM p_desde)::integer;
  v_por_fecha      jsonb;
  v_por_concepto   jsonb;
  v_enlaces_inv    integer := 0;
  v_regularizaciones jsonb;
BEGIN
  IF v_actor IS NULL
     OR NOT EXISTS (
       SELECT 1 FROM public.perfiles pr
       WHERE pr.id = v_actor AND pr.activo IS TRUE
         AND pr.rol::text IN ('Administrador', 'Caja', 'Asistente')
     ) THEN
    RAISE EXCEPTION 'Acceso denegado.';
  END IF;

  -- R4: En consolidado global (p_talonario_id IS NULL) incluir pagos monetarios activos (monto_total > 0, alineado con rpc_reporte_resumen)
  IF p_talonario_id IS NULL THEN
    SELECT
      coalesce(sum(p.monto_total), 0) AS total,
      coalesce(sum(p.monto_total) FILTER (WHERE p.metodo_pago = 'Efectivo'), 0) AS efectivo,
      coalesce(sum(p.monto_total) FILTER (WHERE p.metodo_pago <> 'Efectivo'), 0) AS transferencia,
      count(*) FILTER (WHERE p.monto_total > 0) AS cantidad,
      count(*) FILTER (WHERE p.monto_total = 0) AS solo_saldo_favor_cnt
    INTO v_dig_total, v_dig_ef, v_dig_tr, v_dig_cant, v_dig_sf
    FROM public.pagos p
    WHERE p.deleted_at IS NULL
      AND p.fecha_pago >= v_ts_ini
      AND p.fecha_pago < v_ts_fin;
  END IF;

  SELECT
    coalesce(sum(rh.total_general) FILTER (WHERE rh.estado = 'RECONOCIDO_FALTANTE'), 0) AS rec_total,
    coalesce(sum(rh.subtotal_efectivo) FILTER (WHERE rh.estado = 'RECONOCIDO_FALTANTE'), 0) AS rec_ef,
    coalesce(sum(rh.subtotal_transferencia) FILTER (WHERE rh.estado = 'RECONOCIDO_FALTANTE'), 0) AS rec_tr,
    count(*) FILTER (WHERE rh.estado = 'RECONOCIDO_FALTANTE') AS rec_cant,
    coalesce(sum(rh.total_general) FILTER (WHERE rh.estado IN ('BORRADOR', 'REGISTRADO_PENDIENTE')), 0) AS prov_total,
    count(*) FILTER (WHERE rh.regularizacion_tarjetas IS NULL AND rh.estado IN ('BORRADOR', 'REGISTRADO_PENDIENTE')) AS prov_cant,
    coalesce(sum(rh.total_general) FILTER (WHERE rh.estado = 'OBSERVADO'), 0) AS obs_total,
    count(*) FILTER (WHERE rh.regularizacion_tarjetas IS NULL AND rh.estado = 'OBSERVADO') AS obs_cant,
    coalesce(sum(rh.total_general) FILTER (WHERE rh.estado = 'CONCILIADO_EXISTENTE'), 0) AS conc_total,
    count(*) FILTER (WHERE rh.estado = 'CONCILIADO_EXISTENTE') AS conc_cant
  INTO v_hist
  FROM public.recibos_historicos rh
  WHERE rh.fecha_recibo BETWEEN p_desde AND p_hasta
    AND (p_talonario_id IS NULL OR rh.talonario_id = p_talonario_id);

  SELECT count(*)::integer INTO v_enlaces_inv
  FROM public.recibos_historicos rh
  JOIN public.pagos p ON p.id = rh.pago_erp_vinculado_id
  WHERE rh.fecha_recibo BETWEEN p_desde AND p_hasta
    AND (p_talonario_id IS NULL OR rh.talonario_id = p_talonario_id)
    AND rh.estado = 'CONCILIADO_EXISTENTE'
    AND (p.deleted_at IS NOT NULL OR round(p.monto_total, 2) <> round(rh.total_general, 2));

  -- Comparar contra cierre de referencia SOLO si [p_desde..p_hasta] coincide exactamente con mes completo o año completo
  IF p_desde = make_date(v_anio_desde, v_mes_desde, 1)
     AND p_hasta = (make_date(v_anio_desde, v_mes_desde, 1) + INTERVAL '1 month - 1 day')::date THEN
    v_alcance_meta := true;
    SELECT m.monto_cierre_referencia INTO v_cierre_ref
    FROM public.recibos_historicos_metas m
    WHERE m.anio = v_anio_desde::smallint AND m.mes = v_mes_desde::smallint
      AND m.talonario_id IS NOT DISTINCT FROM p_talonario_id
    LIMIT 1;
  ELSIF p_desde = make_date(v_anio_desde, 1, 1) AND p_hasta = make_date(v_anio_desde, 12, 31) THEN
    v_alcance_meta := true;
    SELECT m.monto_cierre_referencia INTO v_cierre_ref
    FROM public.recibos_historicos_metas m
    WHERE m.anio = v_anio_desde::smallint AND m.mes IS NULL
      AND m.talonario_id IS NOT DISTINCT FROM p_talonario_id
    LIMIT 1;
  END IF;

  SELECT coalesce(jsonb_agg(row_to_json(f) ORDER BY f.fecha), '[]'::jsonb)
  INTO v_por_fecha
  FROM (
    SELECT
      d.fecha,
      CASE WHEN p_talonario_id IS NULL THEN coalesce(dig.total, 0) ELSE NULL END AS digital_erp,
      coalesce(hr.reconocido, 0) AS historico_reconocido_faltante,
      coalesce(hr.provisional, 0) AS historico_provisional_pendiente,
      CASE WHEN p_talonario_id IS NULL THEN round(coalesce(dig.total, 0) + coalesce(hr.reconocido, 0), 2) ELSE NULL END AS consolidado_verificado
    FROM (
      SELECT DISTINCT (p.fecha_pago AT TIME ZONE 'America/Lima')::date AS fecha
      FROM public.pagos p
      WHERE p_talonario_id IS NULL AND p.deleted_at IS NULL AND p.monto_total > 0 AND p.fecha_pago >= v_ts_ini AND p.fecha_pago < v_ts_fin
      UNION
      SELECT DISTINCT rh.fecha_recibo AS fecha
      FROM public.recibos_historicos rh
      WHERE rh.fecha_recibo BETWEEN p_desde AND p_hasta AND (p_talonario_id IS NULL OR rh.talonario_id = p_talonario_id)
    ) d
    LEFT JOIN (
      SELECT (p.fecha_pago AT TIME ZONE 'America/Lima')::date AS fecha, sum(p.monto_total) AS total
      FROM public.pagos p
      WHERE p.deleted_at IS NULL AND p.monto_total > 0 AND p.fecha_pago >= v_ts_ini AND p.fecha_pago < v_ts_fin
      GROUP BY 1
    ) dig ON dig.fecha = d.fecha AND p_talonario_id IS NULL
    LEFT JOIN (
      SELECT
        rh.fecha_recibo AS fecha,
        sum(rh.total_general) FILTER (WHERE rh.estado = 'RECONOCIDO_FALTANTE') AS reconocido,
        sum(rh.total_general) FILTER (WHERE rh.estado IN ('BORRADOR', 'REGISTRADO_PENDIENTE')) AS provisional
      FROM public.recibos_historicos rh
      WHERE rh.fecha_recibo BETWEEN p_desde AND p_hasta AND (p_talonario_id IS NULL OR rh.talonario_id = p_talonario_id)
      GROUP BY 1
    ) hr ON hr.fecha = d.fecha
  ) f;

  SELECT coalesce(jsonb_agg(row_to_json(c) ORDER BY c.monto_reconocido DESC), '[]'::jsonb)
  INTO v_por_concepto
  FROM (
    SELECT
      d.concepto_descripcion AS concepto,
      d.metodo_pago,
      coalesce(sum(d.monto) FILTER (WHERE rh.estado = 'RECONOCIDO_FALTANTE'), 0) AS monto_reconocido,
      coalesce(sum(d.monto) FILTER (WHERE rh.estado IN ('BORRADOR', 'REGISTRADO_PENDIENTE')), 0) AS monto_provisional
    FROM public.recibos_historicos_detalle d
    JOIN public.recibos_historicos rh ON rh.id = d.recibo_historico_id
    WHERE rh.fecha_recibo BETWEEN p_desde AND p_hasta
      AND (p_talonario_id IS NULL OR rh.talonario_id = p_talonario_id)
    GROUP BY d.concepto_descripcion, d.metodo_pago
  ) c;

  SELECT coalesce(jsonb_agg(to_jsonb(d) ORDER BY d.periodo, d.fecha_recibo, d.talonario, d.numero_fisico), '[]'::jsonb)
  INTO v_regularizaciones
  FROM (
    SELECT rh.regularizacion_tarjetas->>'periodo' AS periodo, rh.fecha_recibo, t.codigo_talonario AS talonario,
      rh.numero_fisico, rh.estado, rh.regularizacion_tarjetas->>'descripcion' AS descripcion,
      (rh.regularizacion_tarjetas->>'importe_documental')::numeric AS importe_documental,
      rh.regularizacion_tarjetas->>'metodo_pago' AS metodo_pago
    FROM public.recibos_historicos rh
    JOIN public.recibos_historicos_talonarios t ON t.id = rh.talonario_id
    WHERE rh.regularizacion_tarjetas IS NOT NULL AND rh.fecha_recibo BETWEEN p_desde AND p_hasta
      AND (p_talonario_id IS NULL OR rh.talonario_id = p_talonario_id)
  ) d;

  RETURN jsonb_build_object(
    'alcance', CASE WHEN p_talonario_id IS NULL THEN 'CONSOLIDADO_GLOBAL' ELSE 'TALONARIO_FISICO' END,
    'desde', p_desde,
    'hasta', p_hasta,
    'digital_erp', CASE WHEN p_talonario_id IS NULL THEN jsonb_build_object(
      'total', v_dig_total, 'efectivo', v_dig_ef, 'transferencia', v_dig_tr,
      'cantidad', v_dig_cant, 'solo_saldo_favor_cnt', v_dig_sf
    ) ELSE NULL END,
    'historico_reconocido_faltante', jsonb_build_object('total', v_hist.rec_total, 'efectivo', v_hist.rec_ef, 'transferencia', v_hist.rec_tr, 'cantidad', v_hist.rec_cant),
    'historico_provisional_pendiente', jsonb_build_object('total', v_hist.prov_total, 'cantidad', v_hist.prov_cant),
    'historico_observado', jsonb_build_object('total', v_hist.obs_total, 'cantidad', v_hist.obs_cant),
    'historico_conciliado_sin_duplicar', jsonb_build_object('total', v_hist.conc_total, 'cantidad', v_hist.conc_cant),
    'conciliados_con_enlace_invalido', v_enlaces_inv,
    'consolidado_verificado', CASE WHEN p_talonario_id IS NULL THEN round(v_dig_total + v_hist.rec_total, 2) ELSE NULL END,
    'alcance_cierre_comparable', v_alcance_meta,
    'monto_cierre_referencia', v_cierre_ref,
    'diferencia_vs_cierre', CASE
      WHEN p_talonario_id IS NULL AND v_cierre_ref IS NOT NULL THEN round((v_dig_total + v_hist.rec_total) - v_cierre_ref, 2)
      WHEN p_talonario_id IS NOT NULL AND v_cierre_ref IS NOT NULL THEN round(v_hist.rec_total - v_cierre_ref, 2)
      ELSE NULL
    END,
    'regularizaciones_tarjetas', v_regularizaciones,
    'por_fecha', v_por_fecha,
    'por_concepto', v_por_concepto
  );
END;
$$;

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
    'regularizacion_tarjetas', public.fn_rh_regularizacion_habilitada(),
    'recibos_historicos',(to_regprocedure('public.rpc_rh_registrar_recibo(bigint,text,date,text,bigint,bigint,text,text,bigint,jsonb,text,date,text,text,boolean,text,text,uuid)') IS NOT NULL)
  );
$function$;

NOTIFY pgrst, 'reload schema';
COMMIT;
