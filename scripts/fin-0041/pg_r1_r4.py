"""Aceptación incremental R1–R3 con sesiones reales de PostgreSQL 17 aislado."""
import importlib.util
import json
import re
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from threading import Barrier
from time import perf_counter
from uuid import UUID

spec = importlib.util.spec_from_file_location("fin0041_fixtures", Path(__file__).with_name("pg_aceptacion.py"))
assert spec and spec.loader
f = importlib.util.module_from_spec(spec)
spec.loader.exec_module(f)

FECHA = "2026-12-19"
ADMIN2 = "77777777-7777-4777-8777-777777777777"
ADMIN3 = "88888888-8888-4888-8888-888888888888"
VERBOSE = "\\set VERBOSITY verbose\n"


def sqlstate(stmt, state):
    result = f.sql(VERBOSE + stmt, check=False)
    assert result.returncode and tiene_estado(result, state), result.stderr.decode("utf-8")


def tiene_estado(result, state):
    return re.search(rb"ERROR:\s+" + state.encode() + b":", result.stderr) is not None


def rol(stmt, actor=f.ADMIN):
    return f.role(actor, stmt)


def cobro(numero, importe, socio=700, fecha=FECHA):
    return f"""SELECT public.rpc_procesar_pago(
      1001,{socio},NULL,{importe},'Efectivo',NULL,'Cobro de aceptación aislada','{f.ADMIN}',
      '[]'::jsonb,0,TIMESTAMPTZ '{fecha} 10:10:00-05','{UUID(int=numero)}',NULL,true);"""


def fase(nueva):
    f.sql(f"SELECT fin0041_privado.transicionar('{nueva}','Acta sintética de prueba R1/R2');")


def setup():
    f.boot()
    f.apply("supabase/migrations/00107_*.sql")
    f.fixtures()
    for n in (108,109,110,111):
        f.apply(f"supabase/migrations/{n:05d}_*.sql")
    f.sql(f"""
      INSERT INTO auth.users(id,email) VALUES('{ADMIN2}','administrador-fin0041@example.invalid'),
        ('{ADMIN3}','revisor-fin0041@example.invalid');
      UPDATE public.perfiles SET rol='Administrador' WHERE id IN ('{f.C2}','{ADMIN2}','{ADMIN3}');
      INSERT INTO public.socios(id,nombres,apellidos,dni,fecha_ingreso)
        VALUES(702,'Segundo','Sintético','90000702',DATE '2025-01-01');
      INSERT INTO public.cierres_periodo_contable(periodo_cerrado_hasta,verificado,motivo,updated_by)
        VALUES(DATE '2026-10-31',true,'Cierre sintético preservado','{f.ADMIN}');
      INSERT INTO public.pagos(id,codigo_transaccion,socio_id,puesto_id,fecha_pago,monto_total,metodo_pago)
        SELECT 10000+g,'RIB-ESCALA-R3-'||g,700,1001,(DATE '{FECHA}'-(1+g%45))::timestamp AT TIME ZONE 'America/Lima',10,'Efectivo'
        FROM generate_series(1,9000) g;
    """)
    f.reloj(FECHA)


def revision():
    return f.value("SELECT revision FROM fin004_privado.control WHERE singleton;")


def bloqueado(tag):
    return f.value(f"""SELECT EXISTS (SELECT 1 FROM pg_stat_activity
      WHERE application_name='{tag}' AND wait_event='PgSleep');""") == "t"


def retener(tag, stmt, rollback=False):
    cierre = "ROLLBACK;" if rollback else "COMMIT;"
    return f.sql(VERBOSE + f"SET application_name='{tag}'; BEGIN; " + stmt + " SELECT pg_sleep(2.0); " + cierre, False)


def concurrente(tag, primero, segundo, estado="55P03"):
    with ThreadPoolExecutor(max_workers=2) as pool:
        worker = pool.submit(retener, tag, primero)
        f.esperar_bloqueo(lambda: bloqueado(tag))
        inicio = perf_counter()
        sqlstate(segundo, estado)
        elapsed = round((perf_counter()-inicio)*1000,1)
        assert worker.result(timeout=8).returncode == 0
    return elapsed


def tiempos_estado(muestras=7):
    mediciones = []
    for _ in range(muestras):
        timed = f.sql(rol("""EXPLAIN (ANALYZE, FORMAT JSON)
          SELECT public.rpc_caja_boveda('estado','{"moneda":"PEN"}');""")).stdout.decode()
        mediciones.append(round(json.loads(timed)[0]["Execution Time"],3))
    return {"mediana_ms":sorted(mediciones)[muestras//2],"maximo_ms":max(mediciones),"muestras_ms":mediciones}


def tiempos_cobro():
    m=[]
    for i in range(5):
        consulta="EXPLAIN (ANALYZE, FORMAT JSON) "+cobro(450+i,15,fecha="2026-12-20")
        resultado=f.sql("BEGIN; "+rol(consulta)+" ROLLBACK;").stdout.decode()
        m.append(round(json.loads(resultado)[0]["Execution Time"],3))
    return {"mediana_ms":sorted(m)[2],"maximo_ms":max(m),"muestras_ms":m}


def forzar_deadlock_sintetico():
    f.sql("CREATE TABLE public.prueba_r3_bloqueos(id integer PRIMARY KEY); INSERT INTO public.prueba_r3_bloqueos VALUES(1),(2);")
    barrier = Barrier(2)
    def entrar(primera):
        barrier.wait(timeout=5)
        return f.sql(VERBOSE + f"""BEGIN; SET LOCAL deadlock_timeout='100ms';
          SELECT id FROM public.prueba_r3_bloqueos WHERE id={primera} FOR UPDATE;
          SELECT pg_sleep(0.7);
          SELECT id FROM public.prueba_r3_bloqueos WHERE id={3-primera} FOR UPDATE; ROLLBACK;""",False)
    with ThreadPoolExecutor(max_workers=2) as pool:
        resultados = list(pool.map(entrar,(1,2)))
    assert sorted(r.returncode for r in resultados)==[0,3]
    assert any(tiene_estado(r,"40P01") for r in resultados)


def escritores_activos():
    contencion = {}
    contencion["cobro_cobro"]=concurrente("fin41r_cobro",rol(cobro(101,100)),rol(cobro(102,110,702)))
    assert f.estado()["cobros_efectivos"]==100
    anterior=f.value(f"SELECT codigo_transaccion FROM public.pagos WHERE idempotency_key='{UUID(int=101)}';")
    rib=f.value("SELECT last_value FROM public.seq_codigo_transaccion;")
    confirmada=f.role_json(f.ADMIN,cobro(101,100))
    assert anterior in json.dumps(confirmada) and f.value("SELECT last_value FROM public.seq_codigo_transaccion;")==rib
    assert f.estado()["cobros_efectivos"]==100
    contencion["cobro_gasto"]=concurrente("fin41r_cobro_gasto",rol(cobro(103,50,702)),f.gasto(4100,10))
    contencion["gasto_traslado"]=concurrente("fin41r_gasto",f.gasto(4101,90),rol(f.traslado_stmt(104,15000,"Traslado concurrente de prueba")))
    assert f.estado()["disponible"]==15060
    f.role_json(f.ADMIN,cobro(105,400))
    pago=f.value(f"SELECT id FROM public.pagos WHERE idempotency_key='{UUID(int=105)}';")
    contencion["anulacion_traslado"]=concurrente(
        "fin41r_anula",rol(f"SELECT public.anular_pago({pago},'Anulación sintética','{f.ADMIN}');"),
        rol(f.traslado_stmt(106,15200,"Solicita efectivo de cobro cancelado")))
    sqlstate(rol(f.traslado_stmt(107,15200,"Liquidez después del cobro cancelado")),"55000")
    contencion["masivo_gasto"]=concurrente("fin41r_masivo",rol(f.lote_abonos(30)),f.gasto(4102,10))
    assert f.estado()["abonos_efectivos"]==30
    f.check("R3 RPC reales: cobro contra cobro y gasto, gasto/anulación contra traslado, lote contra gasto y replay del RIB.")

    with ThreadPoolExecutor(max_workers=2) as pool:
        old=pool.submit(f.sql, VERBOSE+"""SET application_name='fin41r_obsoleta';
          BEGIN ISOLATION LEVEL REPEATABLE READ; SELECT revision FROM fin004_privado.control; SELECT pg_sleep(2);
          """+rol(f.traslado_stmt(108,5,"Prueba con instantánea obsoleta"))+" COMMIT;",False)
        f.esperar_bloqueo(lambda: bloqueado("fin41r_obsoleta"))
        f.sql(f.gasto(4103,5))
        outcome=old.result(timeout=8)
        assert tiene_estado(outcome,"40001"), outcome.stderr.decode("utf-8")
    with ThreadPoolExecutor(max_workers=2) as pool:
        lock=pool.submit(retener,"fin41r_bloquea_socio","SELECT id FROM public.socios WHERE id=702 FOR UPDATE;",True)
        f.esperar_bloqueo(lambda: bloqueado("fin41r_bloquea_socio"))
        sqlstate("SET statement_timeout='150ms'; "+rol(cobro(109,5,702)),"57014")
        assert lock.result(timeout=8).returncode==0
    forzar_deadlock_sintetico()
    f.check("R3 55P03 por custodia ocupada, 40001 por instantánea vieja, 57014 en RPC de cobro y 40P01 en un ciclo aislado.")
    return contencion


def probar_pasivo(nombre):
    assert f.value("SELECT fase FROM fin0041_privado.control;")==nombre
    assert f.value("SELECT count(*) FROM pg_trigger WHERE tgname='fin0041_guardar_custodia' AND tgenabled='D';")=="7"
    assert f.estado()["disponible"] is None and not f.estado()["traslados_autorizados"]
    antes=revision()
    with ThreadPoolExecutor(max_workers=2) as pool:
        lock=pool.submit(retener,"fin41r_guarda_pasiva",
                         "SELECT revision FROM fin004_privado.control WHERE singleton FOR UPDATE;",True)
        f.esperar_bloqueo(lambda: bloqueado("fin41r_guarda_pasiva"))
        pago=f.sql("BEGIN; "+rol(cobro(90,40))+" ROLLBACK;",False)
        assert pago.returncode==0 and not lock.done(), pago.stderr.decode()
        assert lock.result(timeout=6).returncode==0
    assert revision()==antes and f.estado()["cobros_efectivos"]==0


def total():
    c=f.estado()
    return c["disponible"]+c["transito"]+f.saldo_boveda()


def recibir(numero, mov, quien=f.C2):
    return f.boveda("recibir",numero,who=quien,id=mov["id"],evidencia="Recepción física de las pruebas R2")


def probar_contingencia():
    inicial=total()
    a=f.entregar(201,500,"Entrega suspensión ordinaria")
    b=f.entregar(202,300,"Entrega con receptor indisponible")
    c=f.entregar(203,200,"Entrega cancelada físicamente")
    d=f.entregar(204,100,"Retorno pendiente al cierre",origen="BOVEDA")
    assert total()==inicial and f.estado()["transito"]==1100

    f.apply("supabase/rollback/00111_rollback.sql")
    assert f.value("SELECT fase FROM fin0041_privado.control;")=="SUSPENDIDO"
    sqlstate(rol(f.traslado_stmt(205,50,"Nueva entrega durante suspensión")),"55000")
    desistida=f.boveda("solicitar_contingencia",219,id=a["id"],tipo="DEVOLVER_ORIGEN",
                      motivo="Solicitud materialmente improcedente",evidencia="Acta sintética para revisar")
    peticion_rechazo=f.stmt("rpc_boveda","rechazar_contingencia",220,id=desistida["id"],evidencia="No ocurrió devolución física")
    sqlstate(rol(peticion_rechazo),"42501")
    rejected=f.boveda("rechazar_contingencia",220,who=ADMIN3,id=desistida["id"],evidencia="No ocurrió devolución física")
    assert rejected["rechazada_at"] and total()==inicial
    assert recibir(206,a)["estado"]=="RECIBIDO" and total()==inicial
    assert recibir(206,a)["estado"]=="RECIBIDO"
    sqlstate(rol(f.stmt("rpc_boveda","recibir",207,id=a["id"],evidencia="Duplicación de recepción de prueba"),f.C2),"55000")

    f.sql(f"UPDATE public.perfiles SET activo=false WHERE id='{f.C2}';")
    reasignacion=f.boveda("solicitar_contingencia",208,id=b["id"],tipo="REASIGNAR",receptor=ADMIN2,
                        motivo="El receptor quedó inactivo",evidencia="Acta sintética de custodia")
    probar_conf=f.stmt("rpc_boveda","confirmar_contingencia",209,id=reasignacion["id"],evidencia="Acta segunda firma")
    sqlstate(rol(probar_conf),"42501")
    sqlstate(rol(probar_conf,ADMIN2),"42501")
    f.boveda("confirmar_contingencia",209,who=ADMIN3,id=reasignacion["id"],evidencia="Acta segunda firma")
    assert recibir(210,b,ADMIN2)["estado"]=="RECIBIDO" and total()==inicial

    devolucion=f.boveda("solicitar_contingencia",211,id=c["id"],tipo="DEVOLVER_ORIGEN",
                       motivo="El efectivo regresó físicamente",evidencia="Acta de devolución pendiente de verificar")
    f.sql(f"UPDATE public.perfiles SET activo=true WHERE id='{f.C2}';")
    sqlstate(rol(f.stmt("rpc_boveda","recibir",212,id=c["id"],evidencia="Recepción mientras está en contingencia"),f.C2),"55000")
    saldo_al_cierre=f.estado()["disponible"]
    assert f.estado()["transito"]==300
    f.reloj("2026-12-20")
    sqlstate(rol(f.stmt("rpc_boveda","confirmar_contingencia",213,id=devolucion["id"],evidencia="Constancia del día siguiente"),ADMIN3),"55000")
    f.caja("confirmar_apertura",214,moneda="PEN",importe=saldo_al_cierre,evidencia="Recuento cuando cambió la jornada")
    dev=f.boveda("confirmar_contingencia",213,who=ADMIN3,id=devolucion["id"],evidencia="Constancia del día siguiente")
    assert dev["movimiento"]["estado"]=="DEVUELTO"
    assert f.boveda("confirmar_contingencia",213,who=ADMIN3,id=devolucion["id"],evidencia="Constancia del día siguiente")==dev
    assert recibir(215,d)["estado"]=="RECIBIDO"
    assert total()==inicial and f.estado(fecha=FECHA)["transito"]==300
    assert f.estado()["transito"]==0
    f.check("R2 suspensión con tránsito, admisión de recepción, reasignación a tercero y retorno físico con doble autorización y medianoche.")

    f.role_json(f.ADMIN,cobro(216,40,fecha="2026-12-20"))
    assert total()==inicial+40
    f.apply("supabase/rollback/00111_reactivar.sql")
    assert f.value("SELECT fase FROM fin0041_privado.control;")=="PROTECCION" and not f.estado()["traslados_autorizados"]
    assert total()==inicial+40
    fase("OPERATIVO")
    compensacion=f.boveda("reversar",217,id=a["id"],receptor=f.C2,
                          motivo="Compensación de entrega confirmada",evidencia="Acta de compensación R2")
    assert recibir(218,compensacion)["estado"]=="RECIBIDO" and total()==inicial+40
    f.check("R1/R2 reanudación en protección, cobro vigente durante suspensión y compensación auditada al autorizar entregas.")


def main():
    setup()
    probar_pasivo("INSTALADO")
    f.apply("supabase/rollback/00111_rollback.sql")
    probar_pasivo("INSTALADO")
    fase("OBSERVACION")
    probar_pasivo("OBSERVACION")
    lat_pasivo=tiempos_estado()
    f.check("R1 instalación, observación y suspensión pasiva conservan el cobro legado sin una espera de la fila de custodia.")
    fase("PROTECCION")
    assert f.value("SELECT count(*) FROM pg_trigger WHERE tgname='fin0041_guardar_custodia' AND tgenabled='O';")=="7"
    f.boveda("apertura",100,moneda="PEN",importe=20000,evidencia="Acta de efectivo en Bóveda")
    f.caja("confirmar_apertura",1000,moneda="PEN",importe=15000,evidencia="Acta de efectivo en Caja")
    fase("OPERATIVO")
    tiempos=escritores_activos()
    probar_contingencia()
    f.sql("""INSERT INTO public.pagos(id,codigo_transaccion,socio_id,puesto_id,fecha_pago,monto_total,metodo_pago)
      SELECT 20000+g,'RIB-ESCALA-DIA-R3-'||g,700,1001,TIMESTAMPTZ '2026-12-20 11:00:00-05',2,'Efectivo'
      FROM generate_series(1,450) g;""")
    lat_activo=tiempos_estado()
    print("METRICAS "+json.dumps({"base_sintetica":9000,"pagos_dia_adicionales":450,
          "lectura_en_observacion":lat_pasivo,"lectura_operativa":lat_activo,"cobro_operativo":tiempos_cobro(),
          "rechazo_con_ruido_cliente_ms":tiempos},ensure_ascii=False),flush=True)


if __name__=="__main__":
    try:
        main()
    finally:
        f.run(["docker","rm","-f",f.D],check=False)
