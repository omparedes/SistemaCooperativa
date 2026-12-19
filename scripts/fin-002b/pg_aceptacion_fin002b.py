"""Pruebas con datos sintéticos en un contenedor PostgreSQL 17 sin red."""
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from uuid import UUID
import json
import sys
from time import perf_counter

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


def referencia_total(importe):
    return {"moneda":"PEN","importe_erp":importe,"operaciones_erp":1,
            "categoria_referencia":"OPERACION_FINANCIERA","vigencia":"VIGENTE"}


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
      INSERT INTO public.giros(id,nombre) VALUES(1001,'Giro sintético FIN002B');
      INSERT INTO public.puestos(id,codigo_puesto,giro_id) VALUES(1001,'PUESTO-FIN002B',1001);
      INSERT INTO public.inquilinos(id,nombres,apellidos,dni) VALUES(701,'Inquilino','Sintético','90000701');
      INSERT INTO public.pagos(id,codigo_transaccion,socio_id,inquilino_id,puesto_id,fecha_pago,monto_total,metodo_pago,saldo_utilizado_snapshot)
        VALUES (1001,'RIB-20260204-000101',700,NULL,1001,'2026-02-04 21:00:00-05',50.25,'Efectivo',10),
          (1002,'RIB-20260204-000102',NULL,701,1001,'2026-02-04 22:00:00-05',50.25,'Efectivo',0),
          (1003,'RIB-20260204-000103',700,NULL,1001,'2026-02-04 23:00:00-05',0,'Efectivo',15);
      UPDATE public.pagos SET comprobante='OPERACION-RIB-A' WHERE id=1001;
      INSERT INTO public.recaudacion_abonos(id,socio_id,monto,fecha)
        VALUES(1001,700,50.25,'2026-02-04 21:00:00-05');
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
    assert combined["total"]==5 and combined["erp"]==[referencia_total(20)]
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
    changed=role_json(ADMIN,f"SELECT public.rpc_hd_detalle({expense['id']});")['documento']
    assert changed['vigencia_contraste']=='MODIFICADA' and changed['contraste']['importe']==20
    nuevo_corte = fingerprint()
    another = role_json(ADMIN,save(capture("EGRESO","GASTO-02",importe=22),17))
    role_json(ADMIN,review(another,"CONTRASTE",",'GASTOS',1001"))
    final = role_json(ADMIN,"SELECT public.rpc_hd_consultar('2026-01-01','2026-12-31');")
    assert final["erp"]==[referencia_total(22)]
    assert fingerprint()==nuevo_corte
    check("Una referencia ERP se cuenta una sola vez incluso si su importe cambió entre contrastes.")

    documental = role_json(ADMIN,save(capture("INGRESO","DOC-RH",fecha="2026-01-31"),20))
    rh = role_json(ADMIN,"SELECT (public.rpc_rh_listar_recibos(p_numero=>'0002')->'items'->0->>'id')::int")
    con_doc = role_json(ADMIN,review(documental,"CONTRASTE",f",'RECIBOS_HISTORICOS',{rh}"))
    assert con_doc['contraste']['categoria_referencia']=='REGULARIZACION_INFORMATIVA'
    solo_doc=role_json(ADMIN,"SELECT public.rpc_hd_consultar('2026-01-01','2026-01-31');")
    assert len(solo_doc['erp'])==1 and solo_doc['erp'][0]['categoria_referencia']=='REGULARIZACION_INFORMATIVA'
    sql(f"UPDATE public.gastos SET deleted_at=now(), anulado_por='{ADMIN}', motivo_anulacion='Anulación sintética' WHERE id=1001;")
    cancelled=role_json(ADMIN,f"SELECT public.rpc_hd_detalle({expense['id']});")['documento']
    assert cancelled['vigencia_contraste']=='ANULADA' and cancelled['contraste']['importe']==20
    check("R1: separación de naturaleza y alerta de modificaciones/anulaciones sin cambiar el snapshot.")

    loc = capture("INGRESO", "MISMO", referencia=None, ubicacion_fuente="Página 2, fila 11")
    sibling = dict(loc, ubicacion_fuente="Página 2, fila 12")
    rec = role_json(C1,save(loc,21))
    assert role_json(C1,save(sibling,22))['id']!=rec['id']
    assert role_json(C1,save(loc,21))['idempotente']
    denied(C1,save(dict(loc,ubicacion_fuente=None),23),"ubicación real")
    rec = role_json(ADMIN,review(rec,"ANULADO"))
    denied(C1,save(dict(loc,descripcion="Corrección de transcripción",importe=70),24),"misma identidad")
    denied(C1,save(dict(loc,ubicacion_fuente="  PÁGINA 2,  FILA 11 "),25),"misma identidad")
    edit_loc=dict(sibling,ubicacion_fuente='Página 2, fila 14')
    own=role_json(C1,save(sibling,22))
    role_json(C1,f"SELECT public.rpc_hd_guardar({quote_doc(edit_loc)},p_id=>{own['id']},p_version=>{own['version']},p_motivo=>'Corregir ubicación');")
    denied(C1,save(sibling,29),"misma identidad")
    check("R2: admite filas contiguas de igual importe y conserva la identidad al anular.")

    bank = role_json(ADMIN,save(capture("BANCO","OPERACION-RIB-A",clasificacion="RECAUDACION_DEPOSITADA",
      operacion="DEPOSITO",cuenta_destino_id=None),26))
    bank_detail = role_json(ADMIN,f"SELECT public.rpc_hd_detalle({bank['id']});")
    assert {r['origen'] for r in bank_detail['indicios']} >= {'PAGOS_RIB','ABONOS_TARJETA'}
    rib = [r for r in bank_detail['indicios'] if r['origen']=='PAGOS_RIB']
    assert {r['id'] for r in rib}>={1001,1002} and any(r['saldo_aplicado']==10 and r['coincidencia']=='REFERENCIA_FECHA_IMPORTE' for r in rib)
    pure = role_json(ADMIN,review(bank,"CONTRASTE",",'PAGOS_RIB',1003"))
    assert pure['contraste']['categoria_referencia']=='APLICACION_SALDO' and pure['contraste']['importe']==0
    denied(C1,f"SELECT public.rpc_hd_detalle({bank['id']});","no disponible")
    check("R3: RIB de socio e inquilino, abono anterior de tarjeta y aplicación de saldo sin ingreso.")

    sample_before=fingerprint()
    sql(role(ADMIN,'''SELECT public.rpc_hd_guardar(jsonb_build_object(
      'tipo','BANCO','fecha',DATE '2026-02-04','periodo',DATE '2026-02-01','importe',50.25,
      'moneda','PEN','cuenta_id',1001,'operacion','DEPOSITO','clasificacion','RECAUDACION_DEPOSITADA',
      'descripcion','Lote de rendimiento sintético','fuente','Archivo sintético masivo',
      'ubicacion_fuente','Fila '||g), p_solicitud=>gen_random_uuid()) FROM generate_series(1,1000) g;'''))
    start = perf_counter()
    first = role_json(ADMIN,"SELECT public.rpc_hd_consultar('2026-02-04','2026-02-04',p_tipo=>'BANCO',p_limite=>50);")
    search_ms = (perf_counter()-start)*1000
    start = perf_counter()
    exported = role_json(ADMIN,"SELECT public.rpc_hd_consultar('2026-02-04','2026-02-04',p_tipo=>'BANCO',p_limite=>1000);")
    export_ms = (perf_counter()-start)*1000
    assert len(first['items'])==50 and len(exported['items'])==1000 and exported['total']>=1000
    assert search_ms<3000 and export_ms<15000
    assert fingerprint()==sample_before
    check(f"Rendimiento {exported['total']} documentos: búsqueda 50 filas {search_ms:.0f} ms; exportación 1000 filas {export_ms:.0f} ms.")

if __name__ == "__main__":
    try:
        main()
    finally:
        run(["docker","rm","-f",D],check=False)
