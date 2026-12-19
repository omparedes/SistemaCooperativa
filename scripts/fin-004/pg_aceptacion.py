"""Aceptación de custodia en PostgreSQL 17 aislado con datos sintéticos."""
from concurrent.futures import ThreadPoolExecutor
import json
from pathlib import Path
import sys
from threading import Barrier
from uuid import UUID

root = Path(__file__).resolve().parents[2]
sys.path[:0] = [str(root / "scripts" / name) for name in ("fin-002b", "fin-003b1")]
from pg_aceptacion_fin002b import (  # noqa: E402
    ADMIN, ASST, C1, C2, D, INACTIVE, apply, boot, check, denied, fingerprint,
    fixtures, quote_doc, role, role_json, run, sql, value,
)


def query(action, number=None, **datos):
    key = "NULL" if number is None else f"'{UUID(int=number)}'"
    return f"SELECT public.rpc_boveda('{action}',{quote_doc(datos)},{key});"


def call(action, number=None, who=ADMIN, **datos):
    return role_json(who, query(action, number, **datos))


def balances():
    return {r["moneda"]: r for r in call("panel")["saldos"]}


def bank_balance():
    return str(value("SELECT saldo_actual FROM public.bancos_cuentas WHERE id=1001"))


def booked(n, kind, amount, ref):
    sql(f"""INSERT INTO public.movimientos_bancarios(id,cuenta_id,fecha_operacion,tipo,monto,nro_operacion,created_by)
      VALUES({n},1001,(now() AT TIME ZONE 'America/Lima')::date,'{kind}',{amount},'{ref}','{ADMIN}');""")


def unrelated():
    data = json.loads(fingerprint())
    for t in ("movimientos_bancarios","bancos_cuentas"):
        del data[t]  # Variaciones conocidas: libro bancario registrado por los fixtures.
    return data, value("""SELECT jsonb_build_object(
      'cierres', (SELECT count(*) FROM public.cierres_periodo_contable),
      'fin002b', (SELECT count(*) FROM fin002b_privado.documentos),
      'fin003a2', (SELECT count(*) FROM fin003a2_privado.expedientes),
      'pagos_versiones', (SELECT count(*) FROM public.pagos_historial_versiones));""")


def main():
    boot()
    apply("supabase/migrations/00107_*.sql")
    fixtures()
    apply("supabase/migrations/00108_*.sql")
    apply("supabase/migrations/00109_*.sql")
    sql(f"""UPDATE public.perfiles SET rol='Administrador' WHERE id='{C2}';
      UPDATE public.bancos_cuentas SET saldo_actual=20000 WHERE id=1001;
      INSERT INTO public.bancos_cuentas(id,nombre_banco,numero_cuenta,moneda) VALUES(1003,'Banco USD','TEST-USD','USD');
      INSERT INTO public.cierres_periodo_contable(periodo_cerrado_hasta,verificado,motivo,updated_by)
        VALUES(DATE '2026-10-31',true,'Cierre sintético preservado','{ADMIN}');""")
    inicial = fingerprint(), unrelated()
    apply("supabase/migrations/00110_*.sql")
    assert inicial == (fingerprint(), unrelated())
    assert value("SELECT current_setting('server_encoding')||'/'||current_setting('client_encoding');") == "UTF8/UTF8"
    caps = role_json(ADMIN,"SELECT public.rpc_capacidades_sistema();")
    assert caps["boveda"] and caps["conciliacion_historica"] and caps["recibos_historicos"]
    for user in (C1,ASST,INACTIVE):
        denied(user,query("panel"),"Acceso reservado")
        assert not role_json(user,"SELECT public.rpc_capacidades_sistema();")["boveda"]
    denied(ADMIN, "SELECT * FROM fin004_privado.movimientos;", "permission denied")
    assert sql("SET ROLE anon; "+query("panel"),False).returncode
    assert balances()["PEN"]["saldo"] is None
    check("00110 UTF-8, capacidades coexistentes, RLS y permisos Admin/Caja/Asistente/inactivo/anónimo.")

    opening = {"moneda":"PEN","importe":12000,"evidencia":"Acta inicial y recuento físico"}
    assert call("apertura",1,**opening)["importe"]==12000
    assert call("apertura",1,**opening)["responsable"]==ADMIN
    denied(ADMIN,query("apertura",1,**dict(opening,importe=13000)),"otra solicitud")
    assert call("apertura",2,moneda="USD",importe=0,evidencia="Recuento USD sin efectivo")["importe"]==0
    debit = dict(origen="BOVEDA",destino="BANCO",moneda="PEN",importe=10000,cuenta_id=1001,
                 receptor=C2,motivo="Traslado físico acordado",evidencia="Guía de entrega BV")
    denied(ADMIN,query("entregar",3,**dict(debit,origen="CAJA",destino="BOVEDA")),
           "no existe saldo operativo transaccional")
    denied(ADMIN,query("entregar",4,**dict(debit,destino="CAJA")),"no existe saldo operativo transaccional")
    assert balances()["PEN"]["saldo"]==12000
    denied(ADMIN,query("entregar",5,**dict(debit,importe=12000.001)),"dos decimales")
    denied(ADMIN,query("entregar",6,**dict(debit,importe=12001)),"Efectivo insuficiente")
    denied(ADMIN,query("entregar",7,**dict(debit,receptor=ADMIN)),"distinto de quien entrega")
    denied(ADMIN,query("entregar",8,**dict(debit,cuenta_id=1003)),"otra moneda")
    check("Saldo inicial con evidencia y monedas separadas. S/ 10.000 desde Caja y retorno bloqueados en servidor.")

    outbound = call("entregar",9,**debit)
    assert call("entregar",9,**debit)==outbound
    denied(ADMIN,query("entregar",60,**dict(debit,evidencia=" guía  de entrega bv ")),"ya se registró")
    funds = balances()["PEN"]
    assert funds["saldo"]==2000 and funds["transito"]==10000 and funds["saldo"]+funds["transito"]==12000
    assert bank_balance()=="20000.00"
    denied(ADMIN,query("recibir",10,id=outbound["id"],evidencia="Constancia de depósito"),"receptor designado")
    denied(C2,query("recibir",11,id=outbound["id"],evidencia="Constancia de depósito"),"movimiento bancario vigente")
    booked(2001,"Ingreso",10000,"DEP-PRUEBA-01")
    before_receipt=fingerprint()
    deposit=call("recibir",12,who=C2,id=outbound["id"],evidencia="Constancia DEP-PRUEBA-01",banco_movimiento_id=2001)
    assert deposit["estado"]=="RECIBIDO" and deposit["banco_movimiento_id"]==2001
    assert before_receipt==fingerprint() and bank_balance()=="30000.00"
    assert balances()["PEN"]["transito"]==0 and balances()["PEN"]["saldo"]==2000
    assert call("recibir",12,who=C2,id=outbound["id"],evidencia="Constancia DEP-PRUEBA-01",banco_movimiento_id=2001)==deposit
    denied(C2,query("recibir",13,id=outbound["id"],evidencia="Nueva confirmación",banco_movimiento_id=2001),
           "no está pendiente")
    assert [e["evento"] for e in call("historial",id=outbound["id"])]==["ENTREGA","RECEPCION"]
    assert sql("UPDATE public.movimientos_bancarios SET monto=10001 WHERE id=2001;",False).returncode
    assert sql("DELETE FROM public.movimientos_bancarios WHERE id=2001;",False).returncode
    assert call("buscar_banco",cuenta_id=1001,evidencia="dep-prueba-01")[0]["cotejado"]
    check("Depósito de S/ 10.000 enlazado una vez. En tránsito sin doble saldo, reintento y doble recepción rechazados según clave.")

    booked(2002,"Egreso",1250,"RET-PRUEBA-01")
    credit = dict(debit,origen="BANCO",destino="BOVEDA",importe=1250,banco_movimiento_id=2002)
    entrada=call("entregar",14,**credit)
    denied(ADMIN,query("entregar",15,**dict(credit,evidencia="Otra constancia de retiro")),"ya se utilizó")
    assert credit["importe"]+balances()["PEN"]["saldo"]==3250 and bank_balance()=="28750.00"
    balance_before=fingerprint()
    recibido=call("recibir",16,who=C2,id=entrada["id"],evidencia="Recepción física de retiro")
    assert recibido["estado"]=="RECIBIDO" and balances()["PEN"]["saldo"]==3250
    assert balance_before==fingerprint()
    rev=dict(id=entrada["id"],receptor=C2,evidencia="Orden de compensación",motivo="Devolución acordada")
    compensacion=call("reversar",17,**rev)
    denied(ADMIN,query("reversar",18,**rev),"no admite otra reversión")
    assert compensacion["revierte_id"]==entrada["id"] and balances()["PEN"]["saldo"]==2000
    booked(2003,"Ingreso",1250,"REVERSION-PRUEBA")
    call("recibir",19,who=C2,id=compensacion["id"],evidencia="Comprobante de devolución",banco_movimiento_id=2003)
    assert bank_balance()=="30000.00"
    m=call("movimientos",moneda="PEN",origen="BANCO",responsable=ADMIN)
    assert len(m)==1 and m[0]["estado"]=="RECIBIDO" and m[0]["compensacion_id"]==compensacion["id"]
    check("Recepción de retiro existente, conservación del original y compensación con un comprobante propio.")

    recuento=call("arqueo",20,moneda="PEN",importe=1990,denominaciones={"100":19,"50":1,"20":2},
                  observacion="Diferencia física observada")
    assert recuento["esperado"]==2000 and recuento["diferencia"]==-10
    assert balances()["PEN"]["diferencias"]==1 and balances()["PEN"]["saldo"]==2000
    denied(ADMIN,query("justificar",21,id=recuento["id"],motivo="Explicación",evidencia="Acta de verificación"),"otro Administrador")
    call("justificar",22,who=C2,id=recuento["id"],motivo="Justificación documentada",evidencia="Acta de verificación")
    assert balances()["PEN"]["diferencias"]==0 and balances()["PEN"]["saldo"]==2000
    denied(ADMIN,query("arqueo",23,moneda="PEN",importe=1990,denominaciones={"100":1}),"no coinciden")
    check("Arqueo con diferencia, denominaciones y justificación por segundo administrador, sin ajustar el saldo.")

    for level, amount, first in (("READ COMMITTED",1400,30),("REPEATABLE READ",400,40)):
        barrier=Barrier(2)
        def submit(number):
            barrier.wait(timeout=10)
            return sql(role(ADMIN,f"BEGIN ISOLATION LEVEL {level}; "+query(
                "entregar",number,**dict(debit,importe=amount,evidencia=f"Guía de entrega {number}"))+" COMMIT;"),False)
        with ThreadPoolExecutor(max_workers=2) as pool:
            results=list(pool.map(submit,(first,first+1)))
        assert sorted(r.returncode for r in results)==[0,3]
        errors=b"\n".join(r.stderr for r in results if r.returncode)
        assert b"Efectivo insuficiente" in errors or b"could not serialize" in errors, errors
    assert balances()["PEN"]["saldo"]==200 and balances()["USD"]["saldo"]==0
    assert unrelated()==inicial[1]
    check("Dos sesiones concurrentes en READ COMMITTED y REPEATABLE READ. Saldos, cierres históricos y RIB preservados.")

    previous=call("movimientos"),balances(),fingerprint()
    apply("supabase/rollback/00110_rollback.sql")
    assert not call("panel")["habilitado"]
    assert call("movimientos")==previous[0]
    denied(ADMIN,query("arqueo",50,moneda="PEN",importe=200),"desactivadas")
    assert sql("UPDATE public.movimientos_bancarios SET monto=199 WHERE id=2001;",False).returncode
    apply("supabase/rollback/00110_reactivar.sql")
    assert call("panel")["habilitado"] and previous==(call("movimientos"),balances(),fingerprint())
    assert call("arqueo",51,moneda="PEN",importe=200)["diferencia"]==0
    check("Desactivación y reactivación sin perder entregas, cotejos, saldos ni auditoría.")


if __name__ == "__main__":
    try:
        main()
    finally:
        run(["docker","rm","-f",D],check=False)
