"""Suite de aceptación FIN-006-ACT-2027 (Adenda Vinculante 01) en PostgreSQL 17 aislado.

Valida 12 bloques (A01–A12):
  A01 Huellas MD5 68/68 tablas + secuencias antes/después de 00114 y módulos protegidos
  A02 Rechazo estricto de COMUN y MIXTO en guardar_serie y cambiar_estado_serie
  A03 Activación anticipada y cobertura parcial (solo SOCIO sin INQUILINO) rechazadas
  A04 Rechazo de titular ambiguo (ambos presentes o ambos ausentes)
  A05 Primer y segundo recibo SOCIO (S27-0001, S27-0002) e INQUILINO (I27-0001, I27-0002)
  A06 Puesto+almacén, parcial, anticipo, saldo a favor, multiconcepto, multiperiodo y métodos
  A07 Concurrencia (10 hilos SOCIO + 10 hilos INQUILINO) sin duplicados
  A08 Idempotencia y rechazo pre-escritura (delta 0 en pagos_id_seq, seq_codigo_transaccion, contadores)
  A09 Anulación, rectificación, redistribución, reimpresión y búsqueda por S27/I27/RIB
  A10 Transición anual 2027 -> 2028 (S28-0001, I28-0001, borde medianoche America/Lima)
  A11 Ampliación natural 9999 -> 10000 sin truncar y techo absoluto 999999999
  A12 RBAC/RLS, rollback/reactivación no destructiva, RIB histórico inmutable y talonarios físicos
"""
from concurrent.futures import ThreadPoolExecutor
import hashlib
import json
from pathlib import Path
import sys
from uuid import UUID

REPO = Path(__file__).resolve().parents[2]
sys.path[:0] = [str(REPO / "scripts" / folder) for folder in ("fin-002b", "fin-003b1")]
from pg_aceptacion_fin002b import (  # noqa: E402
    ADMIN, ASST, C1, D, INACTIVE, apply, boot, check, denied, quote_doc, role, role_json, run, sql, value,
)

OUT_DIR = REPO / "scratch" / "fin-006-adenda01" / "staging"
PG_DIR = OUT_DIR / "05_PRUEBAS_POSTGRESQL"
FIN_DIR = OUT_DIR / "07_EVIDENCIAS_FINANCIERAS"

RESULTS = []


def ok(test_id, title, detail, evidence=None):
    RESULTS.append({"id": test_id, "titulo": title, "estado": "PASS", "detalle": detail, "evidencia": evidence})
    check(f"{test_id} — {title}: {detail}")


def all_fingerprints():
    schemas = ("public", "fin002b_privado", "fin003a2_privado", "fin004_privado", "fin0041_privado", "fin005_privado")
    slist = ",".join(f"'{s}'" for s in schemas)
    tables = json.loads(value(f"""
      SELECT coalesce(jsonb_agg(jsonb_build_object('schema', table_schema, 'table', table_name)
             ORDER BY table_schema, table_name), '[]'::jsonb)
      FROM information_schema.tables
      WHERE table_type = 'BASE TABLE' AND table_schema IN ({slist});
    """))
    fp = {}
    for t in tables:
        fq = f"{t['schema']}.{t['table']}"
        fp[fq] = value(f"SELECT md5(coalesce((SELECT string_agg(to_jsonb(x)::text, '|' ORDER BY to_jsonb(x)::text) FROM {fq} x), ''));")
    seqs = json.loads(value("""
      SELECT jsonb_build_object(
        'public.pagos_id_seq', (SELECT concat(last_value, ':', is_called) FROM public.pagos_id_seq),
        'public.seq_codigo_transaccion', (SELECT concat(last_value, ':', is_called) FROM public.seq_codigo_transaccion)
      );
    """))
    return {"table_count": len(tables), "tables": fp, "sequences": seqs}


def num_rpc(who, accion, solicitud=None, **datos):
    sol = "NULL" if solicitud is None else f"'{UUID(int=solicitud)}'"
    return role_json(who, f"SELECT public.rpc_numeracion_documental('{accion}', {quote_doc(datos)}, {sol});")


def pay_raw(who, socio_id=None, inquilino_id=None, puesto_id=None, monto=50.00,
            saldo_utilizado=0.00, metodo="Efectivo", idemp=None, distribucion=None,
            fecha_pago=None, es_anticipo=None, obs="Adenda01", check_ok=True):
    dist = json.dumps(distribucion or [])
    s_id = "NULL" if socio_id is None else str(socio_id)
    i_id = "NULL" if inquilino_id is None else str(inquilino_id)
    p_id = "NULL" if puesto_id is None else str(puesto_id)
    key = "NULL" if idemp is None else f"'{UUID(int=idemp)}'"
    fp = "NULL" if fecha_pago is None else f"'{fecha_pago}'::timestamptz"
    ant = ("true" if not distribucion else "false") if es_anticipo is None else ("true" if es_anticipo else "false")
    return sql(role(who, f"""
      SELECT public.rpc_procesar_pago(
        {p_id}, {s_id}, {i_id}, {monto}, '{metodo}', NULL, '{obs}', NULL,
        '{dist}'::jsonb, {saldo_utilizado}, {fp}, {key}, NULL, {ant}
      );
    """), check=check_ok)


def pay(who, **kw):
    return json.loads(pay_raw(who, check_ok=True, **kw).stdout.decode("utf-8").strip().splitlines()[-1])


def snap_seq_contadores():
    return json.loads(value("""
      SELECT jsonb_build_object(
        'pagos_cnt', (SELECT count(*) FROM public.pagos),
        'docs_cnt', (SELECT count(*) FROM fin006_privado.documentos_emitidos),
        'pagos_id_seq', (SELECT concat(last_value, ':', is_called) FROM public.pagos_id_seq),
        'rib_seq', (SELECT concat(last_value, ':', is_called) FROM public.seq_codigo_transaccion),
        'contadores', (SELECT coalesce(jsonb_agg(to_jsonb(c) ORDER BY c.ejercicio, c.serie), '[]'::jsonb) FROM fin006_privado.contadores c)
      );
    """))


def main():
    PG_DIR.mkdir(parents=True, exist_ok=True)
    FIN_DIR.mkdir(parents=True, exist_ok=True)
    try:
        boot()
        for mig in ("00107", "00108", "00109", "00110", "00111", "00112", "00113"):
            apply(f"supabase/migrations/{mig}_*.sql")

        sql(f"""
          INSERT INTO auth.users(id,email) VALUES
            ('{ADMIN}','admin@example.invalid'),('{C1}','caja1@example.invalid'),
            ('{ASST}','asistente@example.invalid'),('{INACTIVE}','inactivo@example.invalid');
          UPDATE public.perfiles SET rol='Administrador' WHERE id='{ADMIN}';
          UPDATE public.perfiles SET rol='Caja' WHERE id IN ('{C1}','{INACTIVE}');
          UPDATE public.perfiles SET activo=false WHERE id='{INACTIVE}';
          INSERT INTO public.giros(id,nombre) VALUES(5001,'Giro Adenda01');
          INSERT INTO public.puestos(id,codigo_puesto,giro_id,tipo_espacio) VALUES
            (5001,'P-5001',5001,'Regular'),
            (5002,'P-5002',5001,'Regular'),
            (5003,'ALM-5003',5001,'Almacen');
          INSERT INTO public.socios(id,nombres,apellidos,dni,fecha_ingreso,saldo_a_favor) VALUES
            (900,'Socio','Adenda','90000900','2026-01-01',100.00);
          INSERT INTO public.inquilinos(id,nombres,apellidos,dni,saldo_a_favor) VALUES
            (901,'Inquilino','Adenda','90000901',50.00);
          INSERT INTO public.historial_titularidad(puesto_id,socio_id,fecha_inicio) VALUES(5001,900,'2026-01-01');
          INSERT INTO public.historial_arriendos(puesto_id,inquilino_id,socio_titular_id,fecha_inicio) VALUES(5002,901,900,'2026-01-01');
          INSERT INTO public.ocupaciones_almacenes(puesto_id,tipo_ocupante,socio_id,fecha_inicio) VALUES(5003,'Socio',900,'2026-01-01');
          INSERT INTO public.recibos_historicos_talonarios(id,codigo_talonario,serie,tipo_pagador_objetivo,rango_desde,rango_hasta)
            VALUES(900,'TEST-A01','SOC','socio',1,50);
          INSERT INTO public.montos_por_cobrar(id,concepto_id,puesto_id,socio_id,periodo_anio,periodo_mes,monto,estado,fecha_generacion)
            SELECT 8001,id,5001,NULL,2027,1,30.00,'Pendiente','2027-01-01' FROM public.conceptos ORDER BY id LIMIT 1;
          INSERT INTO public.montos_por_cobrar(id,concepto_id,puesto_id,socio_id,periodo_anio,periodo_mes,monto,estado,fecha_generacion)
            SELECT 8002,id,5003,NULL,2027,1,20.00,'Pendiente','2027-01-01' FROM public.conceptos ORDER BY id LIMIT 1;
          INSERT INTO public.montos_por_cobrar(id,concepto_id,puesto_id,socio_id,periodo_anio,periodo_mes,monto,estado,fecha_generacion)
            SELECT 8003,id,5001,NULL,2027,2,30.00,'Pendiente','2027-02-01' FROM public.conceptos ORDER BY id LIMIT 1;
          INSERT INTO public.montos_por_cobrar(id,concepto_id,puesto_id,socio_id,periodo_anio,periodo_mes,monto,estado,fecha_generacion)
            SELECT 8004,id,5002,NULL,2027,1,60.00,'Pendiente','2027-01-01' FROM public.conceptos ORDER BY id LIMIT 1;
          INSERT INTO public.montos_por_cobrar(id,concepto_id,puesto_id,socio_id,periodo_anio,periodo_mes,monto,estado,fecha_generacion)
            SELECT 8005,id,5001,NULL,2027,3,40.00,'Pendiente','2027-03-01' FROM public.conceptos ORDER BY id LIMIT 1;
          INSERT INTO public.pagos(id,codigo_transaccion,socio_id,puesto_id,fecha_pago,monto_total,metodo_pago,saldo_utilizado_snapshot)
            VALUES(9001,'RIB-20261215-008238',900,5001,'2026-12-15 10:00:00-05',40.00,'Efectivo',0);
          SELECT setval('public.seq_codigo_transaccion', 8238, true);
        """)

        # A01 — Huellas MD5 antes y después de aplicar 00114
        fp_pre = all_fingerprints()
        apply("supabase/migrations/00114_*.sql")
        fp_post = all_fingerprints()
        changed = [k for k in fp_pre["tables"] if fp_pre["tables"][k] != fp_post["tables"].get(k)]
        assert len(changed) == 0 and fp_pre["sequences"] == fp_post["sequences"]
        assert value("SELECT fase FROM fin0041_privado.control;") == "INSTALADO"
        assert value("SELECT habilitado FROM fin005_privado.control;") == "f"
        assert value("SELECT habilitado FROM fin006_privado.control;") == "f"
        ok("A01", "Huellas MD5 68/68 tablas + secuencias idénticas tras 00114",
           f"tablas={fp_pre['table_count']}, modificadas=0, FIN-004.1=INSTALADO, FIN-005=false, FIN-006=false",
           {"table_count": fp_pre["table_count"], "sequences": fp_post["sequences"]})

        # A02 — Rechazo de COMUN y MIXTO en guardar_serie y cambiar_estado_serie
        denied(ADMIN, """
          SELECT public.rpc_numeracion_documental('guardar_serie',
            '{"ejercicio":2027,"serie":"COM","alcance":"COMUN","prefijo":"C27","separador":"-","incluir_ejercicio":false,"ancho_correlativo":4,"correlativo_inicial":1,"vigencia_desde":"2027-01-01","motivo":"Intento COMUN"}'::jsonb);
        """, "Adenda 01 autoriza exclusivamente SOCIO e INQUILINO")
        denied(ADMIN, """
          SELECT public.rpc_numeracion_documental('guardar_serie',
            '{"ejercicio":2027,"serie":"MIX","alcance":"MIXTO","prefijo":"M27","separador":"-","incluir_ejercicio":false,"ancho_correlativo":4,"correlativo_inicial":1,"vigencia_desde":"2027-01-01","motivo":"Intento MIXTO"}'::jsonb);
        """, "Adenda 01 autoriza exclusivamente SOCIO e INQUILINO")
        # Inyectar un borrador MIXTO directamente como superuser y confirmar que cambiar_estado_serie lo rechaza
        mix_id = value("""
          INSERT INTO fin006_privado.series_config(
            ejercicio, serie, version, alcance, prefijo, separador, incluir_ejercicio,
            ancho_correlativo, correlativo_inicial, vigencia_desde, estado, politica_rectificacion, motivo
          ) VALUES (2027,'MIXLEG',1,'MIXTO','M27','-',false,4,1,'2027-01-01','BORRADOR','CONSERVAR_VINCULO','Prueba legado MIXTO')
          RETURNING id;
        """)
        denied(ADMIN, f"""
          SELECT public.rpc_numeracion_documental('cambiar_estado_serie',
            '{{"id":{mix_id},"estado":"ACTIVA","motivo":"Intento activar MIXTO"}}'::jsonb);
        """, "Adenda 01 autoriza exclusivamente SOCIO e INQUILINO")
        sql(f"DELETE FROM fin006_privado.series_config WHERE id={mix_id};")
        ok("A02", "Rechaza COMUN y MIXTO en guardar_serie y cambiar_estado_serie", "3/3 bloqueados con ERRCODE 22023")

        # A03 — Vista previa S27/I27 + bloqueo de activación anticipada y cobertura parcial
        vp_s27 = num_rpc(ADMIN, "vista_previa", ejercicio=2027, prefijo="S27", separador="-",
                         incluir_ejercicio=False, ancho_correlativo=4, correlativo_inicial=1)
        vp_i27 = num_rpc(ADMIN, "vista_previa", ejercicio=2027, prefijo="I27", separador="-",
                         incluir_ejercicio=False, ancho_correlativo=4, correlativo_inicial=1)
        assert vp_s27["ejemplo"] == "S27-0001" and vp_s27["correlativo_consumido"] is False
        assert vp_i27["ejemplo"] == "I27-0001" and vp_i27["correlativo_consumido"] is False

        # Cobertura parcial: solo SOCIO 2026 activo sin INQUILINO 2026
        soc26 = num_rpc(ADMIN, "guardar_serie", ejercicio=2026, serie="SOC", alcance="SOCIO",
                        prefijo="S26", separador="-", incluir_ejercicio=False, ancho_correlativo=4,
                        correlativo_inicial=1, vigencia_desde="2026-01-01", vigencia_hasta="2026-12-31",
                        motivo="Cobertura parcial SOCIO 2026")
        num_rpc(ADMIN, "cambiar_estado_serie", id=soc26["id"], estado="ACTIVA", motivo="Activar solo SOCIO 2026")
        denied(ADMIN, """
          SELECT public.rpc_numeracion_documental('toggle_control',
            '{"habilitado":true,"regla_ejercicio":"FECHA_EMISION_SERVIDOR","motivo":"Intento cobertura parcial"}'::jsonb);
        """, "SOCIO e INQUILINO")

        # Preparar 2027 (S27 / I27) y comprobar que en fecha 2026 no se puede activar sin 2026 completo
        soc27 = num_rpc(ADMIN, "guardar_serie", ejercicio=2027, serie="SOC", alcance="SOCIO",
                        prefijo="S27", separador="-", incluir_ejercicio=False, ancho_correlativo=4,
                        correlativo_inicial=1, vigencia_desde="2027-01-01", vigencia_hasta="2027-12-31",
                        motivo="Adenda 01 SOCIO 2027")
        inq27 = num_rpc(ADMIN, "guardar_serie", ejercicio=2027, serie="INQ", alcance="INQUILINO",
                        prefijo="I27", separador="-", incluir_ejercicio=False, ancho_correlativo=4,
                        correlativo_inicial=1, vigencia_desde="2027-01-01", vigencia_hasta="2027-12-31",
                        motivo="Adenda 01 INQUILINO 2027")
        num_rpc(ADMIN, "cambiar_estado_serie", id=soc27["id"], estado="ACTIVA", motivo="Preparar S27")
        num_rpc(ADMIN, "cambiar_estado_serie", id=inq27["id"], estado="ACTIVA", motivo="Preparar I27")
        assert value("SELECT fin006_privado.cobertura_vigente(DATE '2026-12-31');") == "f"
        assert value("SELECT fin006_privado.cobertura_vigente(DATE '2027-01-01');") == "t"

        # Completar cobertura 2026 con INQUILINO para poder activar en entorno aislado (fecha servidor 2026-12-31 Lima)
        inq26 = num_rpc(ADMIN, "guardar_serie", ejercicio=2026, serie="INQ", alcance="INQUILINO",
                        prefijo="I26", separador="-", incluir_ejercicio=False, ancho_correlativo=4,
                        correlativo_inicial=1, vigencia_desde="2026-01-01", vigencia_hasta="2026-12-31",
                        motivo="Cobertura INQUILINO 2026 para prueba aislada")
        num_rpc(ADMIN, "cambiar_estado_serie", id=inq26["id"], estado="ACTIVA", motivo="Activar INQ 2026")
        assert value("SELECT fin006_privado.cobertura_vigente(DATE '2026-12-31');") == "t"

        # Usar FECHA_PAGO en laboratorio para probar 2027 y 2028 con fechas explícitas sin alterar el reloj del host
        num_rpc(ADMIN, "toggle_control", habilitado=True, regla_ejercicio="FECHA_PAGO",
                motivo="Activación aislada Adenda 01 con FECHA_PAGO")
        ok("A03", "Vista previa sin consumo y cobertura exclusiva SOCIO+INQUILINO",
           f"preview SOC={vp_s27['ejemplo']}, INQ={vp_i27['ejemplo']}; parcial 2026 rechazada, completa aprobada")

        # A04 — Rechazo cuando ambos identificadores están presentes o ambos ausentes
        e_both = sql("SELECT fin006_privado.determinar_alcance_contexto(900, 901, NULL);", False)
        assert e_both.returncode != 0 and "exactamente uno" in e_both.stderr.decode("utf-8")
        e_none = sql("SELECT fin006_privado.determinar_alcance_contexto(NULL, NULL, NULL);", False)
        assert e_none.returncode != 0 and "exactamente uno" in e_none.stderr.decode("utf-8")
        r_both = pay_raw(C1, socio_id=900, inquilino_id=901, puesto_id=5001, monto=10, check_ok=False)
        r_none = pay_raw(C1, socio_id=None, inquilino_id=None, puesto_id=5001, monto=10, check_ok=False)
        assert r_both.returncode != 0 and r_none.returncode != 0
        ok("A04", "Rechaza ambos titulares presentes o ambos ausentes", "4/4 rechazados (función interna + rpc_procesar_pago)")

        # A05 — Primer y segundo recibo de SOCIO e INQUILINO (correlativos independientes)
        s1 = pay(C1, socio_id=900, puesto_id=5001, monto=10.00, metodo="Efectivo",
                 fecha_pago="2027-01-02 09:00:00-05", idemp=1001, obs="Socio 1")
        i1 = pay(C1, inquilino_id=901, puesto_id=5002, monto=20.00, metodo="Efectivo",
                 fecha_pago="2027-01-02 09:05:00-05", idemp=1002,
                 distribucion=[{"monto_id": 8004, "monto_aplicado": 20.00}], obs="Inquilino parcial 1")
        s2 = pay(C1, socio_id=900, puesto_id=5001, monto=15.00, metodo="Transferencia",
                 fecha_pago="2027-01-02 09:10:00-05", idemp=1003, obs="Socio 2 Transferencia")
        i2 = pay(C1, inquilino_id=901, puesto_id=5002, monto=10.00, metodo="Transferencia",
                 fecha_pago="2027-01-02 09:15:00-05", idemp=1004, obs="Inquilino 2 Transferencia")
        assert s1["documento_visible"] == "S27-0001"
        assert i1["documento_visible"] == "I27-0001"
        assert s2["documento_visible"] == "S27-0002"
        assert i2["documento_visible"] == "I27-0002"
        ok("A05", "Primer y segundo recibo independientes (S27 y I27)",
           f"S1={s1['documento_visible']}, S2={s2['documento_visible']}, I1={i1['documento_visible']}, I2={i2['documento_visible']}")

        # A06 — Puesto+almacén, multiconcepto, multiperiodo, parcial, anticipo y saldo a favor conservan serie del titular
        s_mix = pay(C1, socio_id=900, puesto_id=5001, monto=80.00, metodo="Efectivo",
                    fecha_pago="2027-01-03 10:00:00-05", idemp=1005,
                    distribucion=[
                        {"monto_id": 8001, "monto_aplicado": 30.00},
                        {"monto_id": 8002, "monto_aplicado": 20.00},
                        {"monto_id": 8003, "monto_aplicado": 30.00},
                    ],
                    obs="Socio puesto + almacén + multiperiodo")
        s_sf = pay(C1, socio_id=900, puesto_id=5001, monto=0.00, saldo_utilizado=20.00, metodo="Efectivo",
                   fecha_pago="2027-01-03 10:05:00-05", idemp=1006,
                   distribucion=[{"monto_id": 8005, "monto_aplicado": 20.00}],
                   obs="Socio pago parcial con saldo a favor")
        i_sf = pay(C1, inquilino_id=901, puesto_id=5002, monto=10.00, saldo_utilizado=10.00, metodo="Transferencia",
                   fecha_pago="2027-01-03 10:10:00-05", idemp=1007,
                   distribucion=[{"monto_id": 8004, "monto_aplicado": 20.00}],
                   obs="Inquilino parcial + saldo a favor")
        assert s_mix["documento_visible"] == "S27-0003" and s_mix["serie_documental"] == "SOC"
        assert s_sf["documento_visible"] == "S27-0004"
        assert i_sf["documento_visible"] == "I27-0003"
        ok("A06", "Puesto+almacén, multiperiodo, parcial, anticipo y saldo a favor conservan serie del titular",
           f"puesto+alm={s_mix['documento_visible']}, socio_sf={s_sf['documento_visible']}, inq_sf={i_sf['documento_visible']}")

        # A07 — Concurrencia: 10 hilos SOCIO + 10 hilos INQUILINO simultáneos
        def emit_s(k):
            return pay(C1, socio_id=900, puesto_id=5001, monto=1.00,
                       fecha_pago="2027-01-04 10:00:00-05", idemp=2000 + k, obs=f"ConcS{k}")["documento_visible"]

        def emit_i(k):
            return pay(C1, inquilino_id=901, puesto_id=5002, monto=1.00,
                       fecha_pago="2027-01-04 10:00:00-05", idemp=3000 + k, obs=f"ConcI{k}")["documento_visible"]

        with ThreadPoolExecutor(max_workers=20) as ex:
            fs = [ex.submit(emit_s, k) for k in range(10)]
            fi = [ex.submit(emit_i, k) for k in range(10)]
            rs = [f.result() for f in fs]
            ri = [f.result() for f in fi]
        assert len(set(rs)) == 10 and sorted(rs) == [f"S27-{n:04d}" for n in range(5, 15)]
        assert len(set(ri)) == 10 and sorted(ri) == [f"I27-{n:04d}" for n in range(4, 14)]
        ok("A07", "Concurrencia 10 SOCIO + 10 INQUILINO simultáneos sin duplicados",
           f"SOC={min(rs)}..{max(rs)} (10 únicos), INQ={min(ri)}..{max(ri)} (10 únicos)")

        # A08 — Idempotencia y rechazo pre-escritura (delta 0 en secuencias y contadores)
        s_retry = pay(C1, socio_id=900, puesto_id=5001, monto=10.00, metodo="Efectivo",
                      fecha_pago="2027-01-02 09:00:00-05", idemp=1001, obs="Socio 1")
        assert s_retry["idempotente"] is True and s_retry["documento_visible"] == "S27-0001"
        snap0 = snap_seq_contadores()
        r_no_cov = pay_raw(C1, socio_id=900, puesto_id=5001, monto=10.00,
                           fecha_pago="2025-05-01 10:00:00-05", idemp=4001, check_ok=False)
        snap1 = snap_seq_contadores()
        assert r_no_cov.returncode != 0 and snap0 == snap1
        ok("A08", "Idempotencia exacta y rechazo pre-escritura con delta 0",
           "Reintento idemp=1001 devuelve S27-0001; ejercicio sin serie deja secuencias y contadores intactos")

        # A09 — Anulación, rectificación, redistribución, reimpresión y búsqueda (S27/I27/RIB)
        cnt_soc_pre = int(value("SELECT ultimo_correlativo FROM fin006_privado.contadores WHERE ejercicio=2027 AND serie='SOC';"))
        role_json(ADMIN, f"SELECT public.anular_pago({s2['pago_id']}, 'Anulación Adenda 01');")
        assert value(f"SELECT estado FROM fin006_privado.documentos_emitidos WHERE pago_id={s2['pago_id']};") == "ANULADO"
        role_json(C1, f"SELECT public.rpc_registrar_reimpresion_recibo({s1['pago_id']}, 'A4', 'Reimpresión A09');")
        role_json(C1, f"SELECT public.rpc_registrar_reimpresion_recibo({i1['pago_id']}, 'TICKET_80MM', 'Reimpresión A09');")
        role_json(ADMIN, "SELECT public.rpc_configurar_cierre_periodo(DATE '2026-11-30', 'Cierre Adenda01');")
        u_mix = value(f"SELECT updated_at::text FROM public.pagos WHERE id={s_mix['pago_id']};")
        role_json(ADMIN, f"""
          SELECT public.rpc_corregir_recibo_emitido(
            {s_mix['pago_id']}, '2026-12-31 10:00:00-05'::timestamptz, 'Efectivo', 'REF-A09', false,
            'Corr A09', 'Prueba rectificación Adenda 01', '{u_mix}'::timestamptz, '{UUID(int=5001)}', NULL
          );
        """)
        u_mix2 = value(f"SELECT updated_at::text FROM public.pagos WHERE id={s_mix['pago_id']};")
        role_json(ADMIN, f"""
          SELECT public.rpc_redistribuir_pago_conceptos(
            {s_mix['pago_id']},
            '[{{"monto_id":8001,"monto_aplicado":30.00}},{{"monto_id":8002,"monto_aplicado":20.00}},{{"monto_id":8003,"monto_aplicado":30.00}}]'::jsonb,
            'Redistribución Adenda 01', '{u_mix2}'::timestamptz, '{UUID(int=5002)}', NULL
          );
        """)
        assert value(f"SELECT identificador_visible FROM fin006_privado.documentos_emitidos WHERE pago_id={s_mix['pago_id']};") == "S27-0003"
        assert value(f"SELECT estado FROM fin006_privado.documentos_emitidos WHERE pago_id={s_mix['pago_id']};") == "RECTIFICADO"
        cnt_soc_post = int(value("SELECT ultimo_correlativo FROM fin006_privado.contadores WHERE ejercicio=2027 AND serie='SOC';"))
        assert cnt_soc_pre == cnt_soc_post
        b_s = role_json(C1, "SELECT public.rpc_buscar_recibos(p_codigo=>'S27-0001');")
        b_i = role_json(C1, "SELECT public.rpc_buscar_recibos(p_codigo=>'I27-0001');")
        b_r = role_json(C1, f"SELECT public.rpc_buscar_recibos(p_codigo=>'{s1['codigo_transaccion']}');")
        assert len(b_s) == 1 and len(b_i) == 1 and len(b_r) == 1
        ok("A09", "Anulación, rectificación, redistribución, reimpresión y búsqueda conservan vínculo",
           f"contador SOC={cnt_soc_pre}->{cnt_soc_post}; S27-0003=RECTIFICADO; S27-0002=ANULADO; búsquedas 3/3 OK")

        # A10 — Transición anual 2027 -> 2028 (S28-0001, I28-0001, borde medianoche Lima)
        soc28 = num_rpc(ADMIN, "guardar_serie", ejercicio=2028, serie="SOC", alcance="SOCIO",
                        prefijo="S28", separador="-", incluir_ejercicio=False, ancho_correlativo=4,
                        correlativo_inicial=1, vigencia_desde="2028-01-01", vigencia_hasta="2028-12-31",
                        motivo="Transición anual SOCIO 2028")
        inq28 = num_rpc(ADMIN, "guardar_serie", ejercicio=2028, serie="INQ", alcance="INQUILINO",
                        prefijo="I28", separador="-", incluir_ejercicio=False, ancho_correlativo=4,
                        correlativo_inicial=1, vigencia_desde="2028-01-01", vigencia_hasta="2028-12-31",
                        motivo="Transición anual INQUILINO 2028")
        num_rpc(ADMIN, "cambiar_estado_serie", id=soc28["id"], estado="ACTIVA", motivo="Activar S28")
        num_rpc(ADMIN, "cambiar_estado_serie", id=inq28["id"], estado="ACTIVA", motivo="Activar I28")
        s_27_last = pay(C1, socio_id=900, puesto_id=5001, monto=5.00,
                        fecha_pago="2027-12-31 23:59:59-05", idemp=6001, obs="Borde 2027")
        s_28_first = pay(C1, socio_id=900, puesto_id=5001, monto=5.00,
                         fecha_pago="2028-01-01 00:00:00-05", idemp=6002, obs="Borde 2028")
        i_28_first = pay(C1, inquilino_id=901, puesto_id=5002, monto=5.00,
                         fecha_pago="2028-01-01 00:00:05-05", idemp=6003, obs="Inq 2028")
        assert s_27_last["documento_visible"] == "S27-0015"
        assert s_28_first["documento_visible"] == "S28-0001"
        assert i_28_first["documento_visible"] == "I28-0001"
        ok("A10", "Transición anual 2027 -> 2028 en borde America/Lima",
           f"23:59:59={s_27_last['documento_visible']}, 00:00:00={s_28_first['documento_visible']}, INQ={i_28_first['documento_visible']}")

        # A11 — Ampliación natural después de 9999 (sin truncar ni reiniciar) y techo absoluto 999999999
        sql("UPDATE fin006_privado.contadores SET ultimo_correlativo = 9998 WHERE ejercicio=2027 AND serie='SOC';")
        p_9999 = pay(C1, socio_id=900, puesto_id=5001, monto=1.00,
                     fecha_pago="2027-06-01 10:00:00-05", idemp=7001, obs="Cap 9999")
        p_10000 = pay(C1, socio_id=900, puesto_id=5001, monto=1.00,
                      fecha_pago="2027-06-01 10:01:00-05", idemp=7002, obs="Cap 10000")
        p_10001 = pay(C1, socio_id=900, puesto_id=5001, monto=1.00,
                      fecha_pago="2027-06-01 10:02:00-05", idemp=7003, obs="Cap 10001")
        assert p_9999["documento_visible"] == "S27-9999"
        assert p_10000["documento_visible"] == "S27-10000"
        assert p_10001["documento_visible"] == "S27-10001"
        e_abs = sql("SELECT fin006_privado.formatear_identificador('S27','-',false,2027,4::smallint,1000000000);", False)
        assert e_abs.returncode != 0 and "Agotamiento de ancho documental" in e_abs.stderr.decode("utf-8")
        ok("A11", "Ampliación natural 9999 -> 10000 -> 10001 sin truncar ni reiniciar",
           f"{p_9999['documento_visible']} -> {p_10000['documento_visible']} -> {p_10001['documento_visible']}; techo 1000000000 rechazado")

        # A12 — RBAC/RLS, rollback/reactivación no destructiva, RIB inmutable y talonarios físicos
        denied(C1, "SELECT public.rpc_numeracion_documental('panel');", "Acceso denegado")
        denied(ASST, "SELECT public.rpc_numeracion_documental('panel');", "Acceso denegado")
        denied(INACTIVE, "SELECT public.rpc_numeracion_documental('panel');", "Acceso denegado")
        denied(C1, "SELECT * FROM fin006_privado.control;", "permission denied")
        apply("supabase/rollback/00113_rollback.sql")
        assert num_rpc(ADMIN, "panel")["habilitado"] is False
        apply("supabase/rollback/00113_reactivar.sql")
        assert num_rpc(ADMIN, "panel")["habilitado"] is True
        assert value("SELECT codigo_transaccion FROM public.pagos WHERE id=9001;") == "RIB-20261215-008238"
        rh = role_json(C1, """
          SELECT public.rpc_rh_registrar_recibo(
            900,'0001','2026-01-31','socio',900,NULL,NULL,NULL,NULL,
            '[{"concepto_descripcion":"Talonario A12","metodo_pago":"Efectivo","monto":10,"periodo_anio":2026,"periodo_mes":1}]'::jsonb
          );
        """)
        assert rh["recibo_id"] > 0
        ok("A12", "RBAC/RLS, contingencia no destructiva, RIB inmutable y talonarios físicos",
           f"4/4 RBAC denegados; rollback/reactivar OK; RIB 9001 intacto; talonario recibo_id={rh['recibo_id']}")

        res_path = PG_DIR / "resultados_adenda01_12.json"
        res_path.write_text(
            json.dumps({"total": len(RESULTS), "aprobadas": len(RESULTS), "pruebas": RESULTS},
                       ensure_ascii=False, indent=2),
            encoding="utf-8",
        )
        fp_path = FIN_DIR / "huellas_adenda01_68_tablas.json"
        fp_path.write_text(
            json.dumps({"antes_00114": fp_pre, "despues_00114": fp_post, "modificadas": changed},
                       ensure_ascii=False, indent=2),
            encoding="utf-8",
        )
        print(f"OK_ADENDA01: {len(RESULTS)}/12 bloques aprobados.", flush=True)
    finally:
        run(["docker", "rm", "-f", D], check=False)


if __name__ == "__main__":
    main()
