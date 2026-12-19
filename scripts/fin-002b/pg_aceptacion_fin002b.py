"""Pruebas con datos sintéticos en un contenedor PostgreSQL 17 sin red."""
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from uuid import UUID
import json
import sys

REPO = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPO / "scripts/fin-003b1"))
from pg_local import D, boot, run, sql
from pg_aceptacion import ADMIN, ASST, C1, C2, INACTIVE, create, ordinary, role, role_json, value


def check(message):
    print("PASS " + message, flush=True)


def denied(who, statement, marker):
    result = sql(role(who, statement), False)
    assert result.returncode != 0 and marker in result.stderr.decode("utf-8"), result.stderr.decode("utf-8")


def quote_doc(data):
    return "'" + json.dumps(data, ensure_ascii=False).replace("'", "''") + "'::jsonb"


def capture(tipo, suffix, **overrides):
    data = dict(
        tipo=tipo, fecha="2026-02-04", periodo="2026-02-01", importe=50.25, moneda="PEN",
        descripcion="Cotejo sintético " + suffix, fuente="Archivo sintético 2026", referencia=suffix,
        clasificacion={"INGRESO": "PARQUEO", "EGRESO": "GASTO_DOCUMENTAL", "BANCO": "TRASLADO_INTERNO"}[tipo],
    )
    if tipo == "EGRESO":
        data.update(categoria_id=1001, beneficiario="Proveedor sintético", subcategoria="Insumos")
    elif tipo == "BANCO":
        data.update(cuenta_id=1001, cuenta_destino_id=1002, operacion="TRANSFERENCIA")
    data.update(overrides)
    return data


def save(data, key):
    return f"SELECT public.rpc_hd_guardar({quote_doc(data)}, p_solicitud=>'{UUID(int=key)}');"


def review(doc, state, extra=""):
    return f"SELECT public.rpc_hd_revisar({doc['id']},{doc['version']},'{state}','Cotejo documental sintético'{extra});"


def apply(relative):
    path = next(REPO.glob(relative))
    raw = path.read_bytes()
    assert not raw.startswith(b"\xef\xbb\xbf")
    assert "\ufffd" not in raw.decode("utf-8")
    sql(raw)


def fingerprint():
    sources = (
        "pagos", "detalle_pagos", "recibos_historicos", "recibos_historicos_versiones", "ingresos_internos", "gastos",
        "movimientos_bancarios", "bancos_cuentas", "socios", "inquilinos", "montos_por_cobrar", "caja_aperturas",
        "caja_ajustes", "cierres_periodo_contable", "recaudacion_abonos",
    )
    args = ",".join(
        f"'{table}',(SELECT md5(coalesce(jsonb_agg(to_jsonb(t) ORDER BY id)::text,'')) FROM public.{table} t)"
        for table in sources
    )
    return value(f"""SELECT jsonb_build_object({args},
       'RIB',(SELECT concat(last_value,':',is_called) FROM public.seq_codigo_transaccion));""")


def fixtures():
    sql(f"""
      INSERT INTO auth.users(id,email) VALUES
        ('{ADMIN}','admin@example.invalid'),('{C1}','caja1@example.invalid'),('{C2}','caja2@example.invalid'),
        ('{ASST}','asistente@example.invalid'),('{INACTIVE}','inactivo@example.invalid');
      UPDATE public.perfiles SET rol='Administrador' WHERE id='{ADMIN}';
      UPDATE public.perfiles SET rol='Caja' WHERE id IN ('{C1}','{C2}','{INACTIVE}');
      UPDATE public.perfiles SET activo=false WHERE id='{INACTIVE}';
      INSERT INTO public.socios(id,nombres,apellidos,dni,fecha_ingreso) VALUES(700,'Socio','Sintético','90000700','2026-01-01');
      INSERT INTO public.recibos_historicos_talonarios(id,codigo_talonario,serie,tipo_pagador_objetivo,rango_desde,rango_hasta)
        VALUES(700,'TEST-SOC','SOC','socio',1,100);
      INSERT INTO public.categorias_gasto(id,nombre) VALUES(1001,'Categoría sintética');
      INSERT INTO public.bancos_cuentas(id,nombre_banco,numero_cuenta) VALUES
        (1001,'Banco sintético','TEST-0001'),(1002,'Banco sintético','TEST-0002');
      INSERT INTO public.ingresos_internos(id,concepto_id,monto,metodo_pago,fecha_ingreso)
        SELECT 1001,id,50.25,'Efectivo','2026-02-04 08:00:00-05' FROM public.conceptos WHERE nombre='Parqueo';
      INSERT INTO public.gastos(id,categoria_gasto_id,fecha,monto,descripcion,comprobante_ref)
        VALUES(1001,1001,'2026-02-04',20,'Gasto sintético','GASTO-01');
      INSERT INTO public.movimientos_bancarios(id,cuenta_id,fecha_operacion,tipo,monto,nro_operacion)
        VALUES(1001,1001,'2026-02-04','Egreso',50.25,'BANC-01');
    """)
    role_json(C1, ordinary("0001",1))
    role_json(C1, create("0002",2))


def main():
    boot()
    apply("supabase/migrations/00107_*.sql")
    fixtures()
    prior = fingerprint()
    apply("supabase/migrations/00108_*.sql")
    assert fingerprint() == prior
    assert role_json(C1, "SELECT public.rpc_capacidades_sistema()")["operaciones_historicas"]
    check("00108 conserva capturas FIN-002A/FIN-003B.1 y habilita la pantalla.")

    income_payload = capture("INGRESO","CJA-01")
    income = role_json(C1, save(income_payload,1))
    expense = role_json(ADMIN,save(capture("EGRESO","GASTO-01",importe=20),2))
    transfer = role_json(ADMIN,save(capture("BANCO","BANC-01"),3))
    assert income["datos"]["medio"] is None and expense["datos"]["beneficiario"]=="Proveedor sintético"
    assert transfer["clasificacion"]=="TRASLADO_INTERNO"
    assert fingerprint() == prior
    check("Altas de ingreso, egreso y traslado documental; sin cambios en saldos ni correlativos.")
    denied(C1,save(capture("EGRESO","DEN-01"),4),"Acceso denegado")
    denied(C1,save(capture("BANCO","DEN-02"),5),"Acceso denegado")
    denied(ASST,save(capture("INGRESO","DEN-03"),6),"Acceso denegado")
    denied(INACTIVE,save(capture("INGRESO","DEN-04"),7),"Acceso denegado")
    denied(C2,f"SELECT public.rpc_hd_detalle({income['id']});","no disponible")
    assert sql("SET ROLE anon; SELECT public.rpc_hd_catalogos();",False).returncode
    assert sql("SET ROLE authenticated; SELECT * FROM fin002b_privado.documentos;",False).returncode
    check("RLS y RPC: Caja solo ingresos propios, Administrador los tres tipos; Asistente, anónimo e inactivo sin acceso.")

    assert role_json(C1,save(income_payload,1))["idempotente"]
    denied(C1,save(capture("INGRESO","CJA-02"),1),"misma identidad o clave")
    denied(C1,save(capture("INGRESO","  cja-01 "),8),"misma identidad o clave")
    denied(C1,save(capture("INGRESO","1",fecha="2026-01-31",importe=10),9),"FIN-002A")
    denied(C1,save(capture("INGRESO","DESCONOCIDO",folio_fisico=True),10),"FIN-002A")
    denied(C1,save(capture("INGRESO","MEDIO-01",medio="Efectivo"),11),"evidencia")
    with ThreadPoolExecutor(max_workers=2) as workers:
        tasks = [workers.submit(sql,role(who,save(capture("INGRESO","PARALELO"),key)),False)
                 for who,key in [(C1,12),(C2,13)]]
        results = [task.result() for task in tasks]
    assert sorted(r.returncode for r in results)==[0,3]
    assert any(b'misma identidad' in r.stderr for r in results)
    with ThreadPoolExecutor(max_workers=2) as workers:
        tasks = [workers.submit(role_json,C1,save(capture("INGRESO","REINTENTO"),14)) for _ in range(2)]
        repeated = [task.result() for task in tasks]
    assert repeated[0]["id"]==repeated[1]["id"] and {x["idempotente"] for x in repeated}=={False,True}
    check("Identidad exacta, folios de FIN-002A, medio con evidencia y dos sesiones concurrentes.")

    for doc, origin in [(income,"INGRESOS_INTERNOS"),(expense,"GASTOS"),(transfer,"BANCO")]:
        detail=role_json(ADMIN,f"SELECT public.rpc_hd_detalle({doc['id']});")
        assert any(r["origen"]==origin and r["id"]==1001 for r in detail["indicios"])
    denied(C1,review(income,"CONTRASTE",",'INGRESOS_INTERNOS',1001"),"Solo Administrador")
    denied(ADMIN,review(transfer,"OBSERVADO",",p_posible_faltante=>true"),"operación económica observada")
    denied(ADMIN,review(expense,"CONTRASTE",",'BANCO',1001"),"referencia debe existir")
    income=role_json(ADMIN,review(income,"OBSERVADO",",p_posible_faltante=>true"))
    assert income["posible_faltante"]
    expense=role_json(ADMIN,review(expense,"CONTRASTE",",'GASTOS',1001"))
    assert expense["contraste"]["importe"]==20
    edit=capture("INGRESO","CJA-01",descripcion="Edición sintética",importe=51)
    stmt=f"SELECT public.rpc_hd_guardar({quote_doc(edit)},p_id=>{income['id']},p_version=>{income['version']},p_motivo=>'Cotejo de importe');"
    updated=role_json(C1,stmt)
    assert updated["version"]==3 and not updated["posible_faltante"]
    denied(C1,stmt,"versión cambió")
    detail=role_json(ADMIN,f"SELECT public.rpc_hd_detalle({income['id']});")
    assert len(detail["versiones"])==3 and detail["versiones"][0]["motivo"]=="Cotejo de importe"
    transfer=role_json(ADMIN,review(transfer,"ANULADO"))
    assert transfer["estado"]=="ANULADO"
    transfer=role_json(ADMIN,review(transfer,"PENDIENTE"))
    assert transfer["version"]==3
    assert fingerprint()==prior
    check("Indicios, contraste verificable, faltante manual, OCC, edición, anulación/reapertura y versiones.")

    combined=role_json(ADMIN,"SELECT public.rpc_hd_consultar('2026-01-01','2026-12-31');")
    assert combined["total"]==5 and combined["erp"]==[{"moneda":"PEN","importe_erp":20,"operaciones_erp":1}]
    assert all({'estado','moneda','por_revisar','posibles_faltantes','contrastes_con_diferencia'}<=g.keys() for g in combined["resumen"])
    assert sum(g["cantidad"] for g in combined["avance"])==5
    apply("supabase/rollback/00108_rollback.sql")
    assert role_json(ADMIN,"SELECT public.rpc_hd_catalogos()")["habilitado"] is False
    denied(C1,save(capture("INGRESO","PAUSA"),15),"desactivada")
    denied(ADMIN,review(transfer,"ANULADO"),"desactivada")
    assert role_json(ADMIN,"SELECT public.rpc_hd_consultar('2026-01-01','2026-12-31');")==combined
    apply("supabase/rollback/00108_reactivar.sql")
    role_json(C1,save(capture("INGRESO","ACTIVO"),16))
    assert fingerprint()==prior
    check("Panel y reporte separados, desactivación y reactivación conservan archivo e invariantes.")

    # Simula una rectificación posterior del ERP en el contenedor. Dos instantáneas
    # del mismo registro no deben volver aditivo el importe de referencia del panel.
    sql("UPDATE public.gastos SET monto=22 WHERE id=1001;")
    nuevo_corte = fingerprint()
    another = role_json(ADMIN,save(capture("EGRESO","GASTO-02",importe=22),17))
    role_json(ADMIN,review(another,"CONTRASTE",",'GASTOS',1001"))
    final = role_json(ADMIN,"SELECT public.rpc_hd_consultar('2026-01-01','2026-12-31');")
    assert final["erp"]==[{"moneda":"PEN","importe_erp":22,"operaciones_erp":1}]
    assert fingerprint()==nuevo_corte
    check("Una referencia ERP se cuenta una sola vez incluso si su importe cambió entre contrastes.")

if __name__ == "__main__":
    try:
        main()
    finally:
        run(["docker","rm","-f",D],check=False)
