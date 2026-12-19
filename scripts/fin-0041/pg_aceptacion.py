"""Aceptación de Caja/Bóveda con transacciones reales y datos sintéticos en PostgreSQL 17."""
from concurrent.futures import ThreadPoolExecutor
from decimal import Decimal
import json
from pathlib import Path
import sys
from time import perf_counter, sleep
from uuid import UUID

root = Path(__file__).resolve().parents[2]
sys.path[:0] = [str(root / "scripts" / folder) for folder in ("fin-002b", "fin-003b1", "fin-004")]
from pg_aceptacion_fin002b import (  # noqa: E402
    ADMIN, ASST, C1, C2, D, INACTIVE, apply, boot, check, denied, fingerprint, fixtures,
    quote_doc, role, role_json, run, sql, value,
)


def stmt(rpc, accion, request=None, **datos):
    ident = "NULL" if request is None else f"'{UUID(int=request)}'"
    return f"SELECT public.{rpc}('{accion}',{quote_doc(datos)},{ident});"


def caja(accion, request=None, who=ADMIN, **datos):
    return role_json(who, stmt("rpc_caja_boveda", accion, request, **datos))


def boveda(accion, request=None, who=ADMIN, **datos):
    return role_json(who, stmt("rpc_boveda", accion, request, **datos))


def estado(moneda="PEN", **datos):
    return caja("estado", moneda=moneda, **datos)


def saldo_boveda(moneda="PEN"):
    return next(s["saldo"] for s in boveda("panel")["saldos"] if s["moneda"] == moneda)


def conservar(faltante=0):
    cab = estado()
    assert Decimal(str(cab["disponible"])) + Decimal(str(saldo_boveda())) + Decimal(str(cab["transito"])) == 35000 - faltante


def entregar(request, importe, referencia, origen="CAJA", moneda="PEN", **extras):
    return boveda("entregar", request, moneda=moneda, importe=importe, origen=origen,
                  destino="BOVEDA" if origen == "CAJA" else "CAJA", receptor=C2,
                  motivo="Traslado de custodia sintético", evidencia=referencia, **extras)


def traslado_stmt(request, importe, referencia):
    return stmt("rpc_boveda","entregar",request,origen="CAJA",destino="BOVEDA",moneda="PEN",
                receptor=C2,importe=importe,motivo="Prueba sintética",evidencia=referencia)


def recibir(request, mov):
    return boveda("recibir", request, who=C2, id=mov["id"], evidencia="Recepción física sintética")


def reloj(day):
    sql(f"""CREATE OR REPLACE FUNCTION fin0041_privado.ahora() RETURNS timestamptz
      LANGUAGE sql STABLE SET search_path='' AS $$ SELECT TIMESTAMPTZ '{day} 12:00:00-05' $$;""")


def gasto(id_, amount, medio="EFECTIVO", banco="NULL"):
    return f"""INSERT INTO public.gastos(id,categoria_gasto_id,fecha,monto,descripcion,medio_pago,evidencia_medio_pago,banco_movimiento_id)
      VALUES({id_},1001,(fin0041_privado.ahora() AT TIME ZONE 'America/Lima')::date,{amount},
        'Gasto sintético {id_}','{medio}','Comprobante sintético de egreso {id_}',{banco});"""


def lote_abonos(amount, medio="EFECTIVO"):
    items=quote_doc([dict(socio_id=700,monto=amount,medio_pago=medio,
                          evidencia_medio_pago="Acta sintética del lote")])
    return f"SELECT public.rpc_recaudacion_masiva({items},TIMESTAMPTZ '2026-12-19 12:15:00-05','{ADMIN}');"


def protect():
    raw = json.loads(fingerprint())
    changed_in_fixture = {"caja_aperturas", "pagos", "gastos", "recaudacion_abonos", "bancos_cuentas", "movimientos_bancarios"}
    return {k: v for k, v in raw.items() if k not in changed_in_fixture}


def esperar_bloqueo(locked):
    until = perf_counter() + 8
    while perf_counter() < until:
        if locked():
            return
        sleep(0.08)
    raise AssertionError("La otra sesión no adquirió el bloqueo esperado.")


def main():
    boot()
    apply("supabase/migrations/00107_*.sql")
    fixtures()
    for n in (108, 109, 110):
        apply(f"supabase/migrations/{n:05d}_*.sql")
    sql(f"""UPDATE public.perfiles SET rol='Administrador' WHERE id='{C2}';
      INSERT INTO public.cierres_periodo_contable(periodo_cerrado_hasta,verificado,motivo,updated_by)
      VALUES(DATE '2026-10-31',true,'Cierre sintético preservado','{ADMIN}');
      INSERT INTO public.ingresos_internos(id,concepto_id,monto,metodo_pago,fecha_ingreso)
      SELECT 3099,id,40,'Efectivo','2026-12-18 09:00:00-05' FROM public.conceptos WHERE nombre='Parqueo';""")
    base = protect()
    anteriores = value("""SELECT jsonb_build_array(
      (SELECT to_jsonb(g) FROM public.gastos g WHERE g.id=1001),
      (SELECT to_jsonb(a) FROM public.recaudacion_abonos a WHERE a.id=1001));""")
    apply("supabase/migrations/00111_*.sql")
    assert base == protect()
    tras_instalar = value("""SELECT jsonb_build_array(
      (SELECT to_jsonb(g)-ARRAY['medio_pago','evidencia_medio_pago','banco_movimiento_id'] FROM public.gastos g WHERE g.id=1001),
      (SELECT to_jsonb(a)-ARRAY['medio_pago','evidencia_medio_pago','banco_movimiento_id'] FROM public.recaudacion_abonos a WHERE a.id=1001));""")
    assert anteriores == tras_instalar
    assert value("SELECT current_setting('server_encoding')||'/'||current_setting('client_encoding');") == "UTF8/UTF8"
    sql("SELECT fin0041_privado.transicionar('OBSERVACION','Acta sintética de observación');")
    sql("SELECT fin0041_privado.transicionar('PROTECCION','Acta sintética de protección');")
    reloj("2026-12-18")
    denied(ADMIN,stmt("rpc_caja_boveda","confirmar_apertura",999,moneda="PEN",importe=15040,
                      evidencia="Intento de recuento posterior al cobro"),"jornada sin operaciones")
    assert value("SELECT monto FROM public.ingresos_internos WHERE id=3099;")=="40.00"
    reloj("2026-12-19")
    caps = role_json(ADMIN,"SELECT public.rpc_capacidades_sistema();")
    assert caps["boveda"] and caps["conciliacion_historica"] and caps["caja_transaccional"]
    assert estado()["fuente_preparada"] and estado()["disponible"] is None and not estado()["apertura_confirmada"]
    assert not estado()["traslados_autorizados"]
    for who, motivo in ((C1,"Escritura reservada"), (ASST,"Acceso reservado"), (INACTIVE,"Acceso reservado")):
        denied(who,stmt("rpc_caja_boveda","confirmar_apertura",700,moneda="PEN",importe=15000,
                        evidencia="Acta fuera de rol"),motivo)
    assert sql("SET ROLE anon; "+stmt("rpc_caja_boveda","estado"),False).returncode
    check("00111 UTF-8, coexistencia con FIN-003A.2 y FIN-004, permisos, apertura ausente y compuerta en modo seguro.")

    boveda("apertura",1,moneda="PEN",importe=20000,evidencia="Acta sintética de Bóveda")
    caja("confirmar_apertura",2,moneda="PEN",importe=15000,evidencia="Acta de recuento de Caja")
    assert estado()["disponible"] == 15000
    denied(ADMIN,traslado_stmt(3,10000,"Guía de entrega sin activar"),"sin autorización operativa")
    sql("SELECT fin0041_privado.transicionar('OPERATIVO','Acta sintética de autorización');")
    denied(ADMIN,traslado_stmt(4,15001,"Guía de efectivo insuficiente"),"Efectivo insuficiente en Caja")
    entrega = entregar(5,10000,"Acta de entrega 10000")
    assert estado()["disponible"]==5000 and estado()["transito"]==10000 and saldo_boveda()==20000
    conservar()
    assert entregar(5,10000,"Acta de entrega 10000")==entrega
    denied(ADMIN,traslado_stmt(5,1000,"Alteración de la misma solicitud"),"otra solicitud")
    denied(ADMIN,stmt("rpc_boveda","recibir",80,id=entrega["id"],evidencia="Entrega sin segundo custodio"),"receptor designado")
    assert recibir(6,entrega)["estado"]=="RECIBIDO"
    assert recibir(6,entrega)["estado"]=="RECIBIDO"
    denied(C2,stmt("rpc_boveda","recibir",7,id=entrega["id"],evidencia="Nuevo intento de recepción"),"no está pendiente")
    assert estado()["disponible"]==5000 and saldo_boveda()==30000
    conservar()
    retorno=entregar(8,3000,"Acta de retorno parcial",origen="BOVEDA")
    conservar()
    recibir(9,retorno)
    assert estado()["disponible"]==8000 and saldo_boveda()==27000
    conservar()
    check("Flujo S/ 15.000 + S/ 20.000, entrega S/ 10.000, retorno S/ 3.000 y conservación de S/ 35.000 por etapa.")

    sql(gasto(3101,900))
    assert estado()["disponible"]==7100 and estado()["gastos_efectivos"]==900
    sql("""INSERT INTO public.movimientos_bancarios(id,cuenta_id,fecha_operacion,tipo,monto,nro_operacion)
      VALUES(3102,1001,DATE '2026-12-19','Egreso',1000,'EG-FIN0041-PRUEBA');""")
    sql(gasto(3102,1000,"TRANSFERENCIA","3102"))
    assert estado()["disponible"]==7100 and estado()["gastos_efectivos"]==900
    assert sql(gasto(3103,1000,"TRANSFERENCIA","3102"),False).returncode
    denied(ADMIN,stmt("rpc_boveda","entregar",81,origen="BANCO",destino="BOVEDA",moneda="PEN",
                      importe=1000,cuenta_id=1001,banco_movimiento_id=3102,receptor=C2,
                      motivo="Comprobante bancario ya usado",evidencia="Cotejo de un comprobante repetido"),"")
    assert sql(gasto(3104,120,"SIN_DETERMINAR"),False).returncode
    sql(f"""INSERT INTO public.recaudacion_abonos(id,socio_id,monto,fecha,medio_pago)
      VALUES(3201,700,75,'2026-12-19 13:00:00-05','SIN_DETERMINAR');""")
    assert estado()["disponible"] is None and estado()["indeterminados"]>0
    denied(ADMIN,traslado_stmt(10,50,"Guía sin disponible determinado"),"")
    caja("clasificar_abono",11,id=3201,medio_pago="EFECTIVO",evidencia="Acta de cobro semanal en efectivo")
    assert estado()["abonos_efectivos"]==75 and estado()["disponible"]==7175
    sql("""INSERT INTO public.pagos(id,codigo_transaccion,socio_id,puesto_id,fecha_pago,monto_total,metodo_pago,saldo_utilizado_snapshot)
      VALUES(3202,'RIB-FIN0041-SIN-NUEVO-EFECTIVO',700,1001,'2026-12-19 13:15:00-05',0,'Efectivo',75);""")
    assert estado()["disponible"]==7175 and estado()["cobros_efectivos"]==0
    sql("UPDATE public.gastos SET monto=1000 WHERE id=3101;")
    assert estado()["disponible"]==7075
    sql(f"""UPDATE public.gastos SET deleted_at=fin0041_privado.ahora(),anulado_por='{ADMIN}',
      motivo_anulacion='Anulación sintética' WHERE id=3101;""")
    assert estado()["disponible"]==8075
    probe = sql("BEGIN; "+role(ADMIN,lote_abonos(25)+stmt("rpc_caja_boveda","estado",moneda="PEN"))+" ROLLBACK;")
    batch, after_batch = [json.loads(line) for line in probe.stdout.decode("utf-8").splitlines()]
    assert batch["insertados"]==1 and batch["omitidos"]==0 and after_batch["abonos_efectivos"]==100
    assert after_batch["disponible"]==8100 and estado()["disponible"]==8075
    check("Gastos efectivos, Banco de uso único, medio indeterminado, abono explícito y aplicación de saldo sin doble recuento.")

    def tocar_esperar(statement, tag):
        return sql(f"SET application_name='{tag}'; BEGIN; "+statement+" SELECT pg_sleep(2.5); COMMIT;",False)

    def bloqueado(tag):
        return value(f"""SELECT EXISTS(SELECT 1 FROM pg_stat_activity
          WHERE application_name='{tag}' AND wait_event='PgSleep');""")=="t"

    with ThreadPoolExecutor(max_workers=2) as pool:
        gasto_en_curso=pool.submit(tocar_esperar,gasto(3301,5000),"fin0041_gasto_previo")
        esperar_bloqueo(lambda: bloqueado("fin0041_gasto_previo"))
        retirado=sql(role(ADMIN,traslado_stmt(12,5000,"Entrega concurrente con gasto")),False)
        assert retirado.returncode and b"deadlock detected" not in retirado.stderr
        masivo=sql(role(ADMIN,lote_abonos(12)),False)
        assert masivo.returncode and b"omitiendo item" not in masivo.stderr and b"Reintente" in masivo.stderr
        assert gasto_en_curso.result(timeout=10).returncode==0
    assert estado()["disponible"]==3075
    denied(ADMIN,traslado_stmt(13,5000,"Entrega posterior al gasto"),"")

    with ThreadPoolExecutor(max_workers=2) as pool:
        primer_traslado=pool.submit(tocar_esperar,role(ADMIN,traslado_stmt(14,2000,"Entrega concurrente número uno")),
                                    "fin0041_traslado_previo")
        esperar_bloqueo(lambda: bloqueado("fin0041_traslado_previo"))
        segundo=sql(role(ADMIN,traslado_stmt(15,2000,"Entrega concurrente número dos")),False)
        assert segundo.returncode and b"deadlock detected" not in segundo.stderr
        assert primer_traslado.result(timeout=10).returncode==0
    assert estado()["disponible"]==1075
    denied(ADMIN,traslado_stmt(16,2000,"Entrega repetida tras concurrencia"),"")
    assert sql(gasto(3302,1500),False).returncode
    assert estado()["disponible"]==1075
    check("Dos conexiones reales, gasto antes de traslado, dos entregas simultáneas y gasto que sobregiraría después de una entrega.")

    entregar_noche=entregar(17,1000,"Acta de entrega pendiente de recepción")
    dia1=estado()
    assert dia1["disponible"]==75 and dia1["transito"]>=1000
    reloj("2026-12-20")
    assert not estado()["apertura_confirmada"] and estado()["disponible"] is None
    sql(f"""INSERT INTO public.caja_aperturas(fecha,monto_inicial,user_id)
      VALUES(DATE '2026-12-20',75,'{ADMIN}');""")
    previa=value("SELECT id FROM public.caja_aperturas WHERE fecha=DATE '2026-12-20';")
    caja("confirmar_apertura",18,moneda="PEN",importe=75,evidencia="Recuento confirmado al abrir el segundo día")
    assert value("SELECT id FROM public.caja_aperturas WHERE fecha=DATE '2026-12-20';")==previa
    recibir(19,entregar_noche)
    assert estado()["disponible"]==75
    anterior = estado(fecha="2026-12-19")
    assert anterior["disponible"]==75 and anterior["transito"]==dia1["transito"]
    caja("confirmar_apertura",20,moneda="USD",importe=300,evidencia="Recuento separado de Caja USD")
    assert estado("USD")["disponible"]==300 and estado()["disponible"]==75
    check("Cruce de medianoche America/Lima, apertura nueva de Caja, Bóveda continua y separación PEN/USD.")

    compensacion=boveda("reversar",30,id=entregar_noche["id"],receptor=C2,
                        evidencia="Acta de devolución compensatoria",motivo="Devolución física documentada")
    assert compensacion["revierte_id"]==entregar_noche["id"]
    denied(ADMIN,stmt("rpc_boveda","reversar",31,id=entregar_noche["id"],receptor=C2,
                      evidencia="Otro intento de devolución",motivo="Intento sintético de duplicación"),"")
    recibir(32,compensacion)
    assert estado()["disponible"]==1075
    recuento=caja("arqueo",33,moneda="PEN",importe=1070,evidencia="Acta de arqueo con divergencia")
    assert recuento["esperado"]==1075 and recuento["contado"]==1070
    assert estado()["diferencia_arqueo"]==-5 and estado()["disponible"]==1075
    assert sql("UPDATE public.gastos SET monto=2000 WHERE id=3301;",False).returncode
    check("Compensación inversa conserva el original, doble compensación rechazada y arqueo no modifica el saldo.")

    banco=boveda("entregar",34,moneda="PEN",importe=100,origen="BOVEDA",destino="BANCO",cuenta_id=1001,
                 receptor=C2,motivo="Depósito de regresión",evidencia="Guía de Bóveda hacia Banco")
    sql("""INSERT INTO public.movimientos_bancarios(id,cuenta_id,fecha_operacion,tipo,monto,nro_operacion,created_at)
      VALUES(3399,1001,DATE '2026-12-20','Ingreso',100,'DEP-FIN0041-PRUEBA','2026-12-20 12:00:01-05');""")
    huella_banco=fingerprint()
    assert boveda("recibir",35,who=C2,id=banco["id"],evidencia="Depósito bancario cotejado",banco_movimiento_id=3399)["estado"]=="RECIBIDO"
    assert fingerprint()==huella_banco and estado()["disponible"]==1075
    check("Regresión FIN-004: Banco se coteja una sola vez y conserva el libro y el saldo de Caja.")

    extract = """SELECT fin0041_privado.estado(DATE '2026-12-20','PEN')->>'disponible';"""
    pago = """INSERT INTO public.pagos(id,codigo_transaccion,socio_id,puesto_id,fecha_pago,monto_total,metodo_pago)
      VALUES(3400,'RIB-FIN0041-EFECTIVO',700,1001,'2026-12-20 12:40:00-05',124,'Efectivo');"""
    anular_pago = f"""UPDATE public.pagos SET deleted_at=fin0041_privado.ahora(),anulado_por='{ADMIN}',
      motivo_anulacion='Anulación sintética' WHERE id=3400;"""
    prueba = sql("BEGIN; "+pago+extract+"""
      UPDATE public.pagos SET metodo_pago='Transferencia' WHERE id=3400;
      """+extract+"""UPDATE public.pagos SET metodo_pago='Efectivo' WHERE id=3400;
      """+anular_pago+extract+"""
      INSERT INTO public.ingresos_internos(id,concepto_id,monto,metodo_pago,fecha_ingreso)
      SELECT 3401,id,30,'Efectivo','2026-12-20 12:40:00-05' FROM public.conceptos WHERE nombre='Parqueo';
      """+extract+"""INSERT INTO public.caja_ajustes(fecha,tipo,monto,descripcion)
      VALUES(DATE '2026-12-20','FALTANTE',20,'Ajuste autorizado de prueba');
      """+extract+" ROLLBACK;")
    assert [Decimal(x) for x in prueba.stdout.decode().splitlines()] == [1199,1075,1075,1105,1085]
    invalid = sql("BEGIN; "+pago+role(ADMIN,traslado_stmt(36,1100,"Entrega respaldada por recibo en prueba"))+
                  " RESET ROLE; "+anular_pago+" COMMIT;",False)
    assert invalid.returncode and b"en negativo" in invalid.stderr and estado()["disponible"]==1075
    check("Cabecera de pagos, Caja Rápida y ajustes derivados en servidor. Se rechaza una anulación que causaría descubierto.")

    previo=estado(),saldo_boveda(),protect()
    apply("supabase/rollback/00111_rollback.sql")
    assert not estado()["traslados_autorizados"]
    denied(ADMIN,traslado_stmt(21,20,"Prueba de desactivación"),"")
    apply("supabase/rollback/00111_reactivar.sql")
    assert estado()["disponible"]==previo[0]["disponible"] and saldo_boveda()==previo[1] and protect()==previo[2]
    assert not estado()["traslados_autorizados"] and protect()==base
    check("Desactivación y reactivación conservan cifras, cierres, obligaciones, recibos históricos y secuencia RIB.")


if __name__=="__main__":
    try:
        main()
    finally:
        run(["docker","rm","-f",D],check=False)
