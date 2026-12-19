"""Aceptación focalizada en PostgreSQL 17 aislado y sin datos de producción."""
import json
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import sys
from time import perf_counter

root = Path(__file__).resolve().parents[2]
sys.path[:0] = [str(root / "scripts" / name) for name in ("fin-002b", "fin-003b1")]
from pg_aceptacion_fin002b import (  # noqa: E402
    ADMIN, ASST, C1, D, INACTIVE, apply, boot, capture, check, denied, fingerprint,
    fixtures, quote_doc, review, role, role_json, run, save, sql, value,
)


def query(action, **data):
    return f"SELECT public.rpc_conciliacion_historica('{action}',{quote_doc(data)});"


def call(action, **data):
    return role_json(ADMIN, query(action, **data))


def protected():
    return (
        fingerprint(),
        value("""SELECT jsonb_build_array(
          (SELECT jsonb_agg(to_jsonb(d) ORDER BY d.id) FROM fin002b_privado.documentos d),
          (SELECT jsonb_agg(to_jsonb(d) ORDER BY d.id) FROM public.pagos_historial_versiones d),
          (SELECT jsonb_agg(to_jsonb(d) ORDER BY d.id) FROM public.recibos_historicos_metas d),
          pg_get_indexdef('public.uq_rh_pago_erp_conciliado'::regclass));"""),
    )


def sources():
    sql(f"""
      INSERT INTO public.pagos(id,codigo_transaccion,socio_id,puesto_id,fecha_pago,monto_total,metodo_pago,saldo_utilizado_snapshot)
        VALUES(1050,'RIB-TEST-VINCULADO',700,1001,'2026-01-31 18:00:00-05',10,'Efectivo',0);
      INSERT INTO public.recibos_historicos(talonario_id,serie_fisica,numero_fisico,numero_normalizado,fecha_recibo,
        tipo_pagador,socio_id,estado,total_general,subtotal_efectivo,fuente_documento,
        idempotency_key,idempotency_hash,idempotency_actor,digitado_por,anulado_at,anulado_por,motivo_anulacion)
      SELECT 700,'SOC',to_char(n,'FM0000'),n::text,'2026-01-25','socio',700,
        CASE n WHEN 3 THEN 'BORRADOR' WHEN 4 THEN 'ANULADO' ELSE 'REGISTRADO_PENDIENTE' END,
        10,10,'Fixture sintética',gen_random_uuid(),'fixture-'||n,'{ADMIN}','{ADMIN}',
        CASE WHEN n=4 THEN now() END,CASE WHEN n=4 THEN '{ADMIN}'::uuid END,CASE WHEN n=4 THEN 'Anulado sintético' END
      FROM generate_series(3,100) n;
      UPDATE public.recibos_historicos SET estado='CONCILIADO_EXISTENTE',pago_erp_vinculado_id=1050,
        revisado_por='{ADMIN}',revisado_at=now(),evidencia_conciliacion='Cotejo sintético'
      WHERE numero_fisico='0001';
      INSERT INTO public.recibos_historicos_metas(anio,mes,cantidad_esperada,monto_cierre_referencia,
        fuente_confirmacion,confirmado_por) VALUES(2026,1,100,10,'Informe mensual sintético','{ADMIN}');
      INSERT INTO public.recibos_historicos_metas(anio,mes,talonario_id,cantidad_esperada,monto_cierre_referencia,
        fuente_confirmacion,confirmado_por) VALUES
        (2026,1,700,100,10,'Meta paralela del talonario','{ADMIN}'),
        (2026,3,700,100,10,'Meta de talonario sin folios de marzo','{ADMIN}');
      INSERT INTO public.pagos(id,codigo_transaccion,socio_id,puesto_id,fecha_pago,monto_total,metodo_pago,
        saldo_utilizado_snapshot,comprobante) VALUES
        (1101,'RIB-TEST-JUNIO-A',700,1001,'2026-06-15 23:30:00-05',40,'Transferencia',0,'BANCO-A-0001'),
        (1102,'RIB-TEST-JUNIO-B',700,1001,'2026-06-15 23:40:00-05',40,'Transferencia',0,'BANCO-B-0002'),
        (1103,'LEGADO-TEST-JUNIO-C',700,1001,'2026-06-15 23:50:00-05',40,'Transferencia',0,'BANCO-C-0003'),
        (1201,'RIB-TEST-MAYO-A',700,1001,'2026-05-15 08:15:00-05',20,'Efectivo',0,'MAYO-1'),
        (1202,'RIB-TEST-MAYO-B',700,1001,'2026-05-15 08:20:00-05',20,'Efectivo',0,'MAYO-2');
      INSERT INTO public.recaudacion_abonos(id,socio_id,monto,fecha)
        VALUES(1201,700,60,'2026-01-21 20:00:00-05'),(1202,700,69.90,'2026-01-22 20:00:00-05');
      INSERT INTO public.montos_por_cobrar(id,socio_id,concepto_id,periodo_anio,periodo_mes,monto)
        SELECT 1200+m,700,c.id,2026,m,40 FROM public.conceptos c CROSS JOIN generate_series(3,4) m
        WHERE c.nombre='Parqueo';
      INSERT INTO public.detalle_pagos(id,pago_id,monto_id,monto_aplicado) VALUES
        (1301,1101,1203,40),(1302,1102,1204,40);
    """)
    role_json(ADMIN, save(capture("BANCO", "TEST-DEPOSITO", clasificacion="RECAUDACION_DEPOSITADA",
                                 cuenta_destino_id=None, operacion="DEPOSITO"), 41))
    role_json(ADMIN, save(capture("BANCO", "BANC-01"), 42))
    income = role_json(C1, save(capture("INGRESO", "TEST-FALTANTE"), 43))
    role_json(ADMIN, review(income, "OBSERVADO", ",p_posible_faltante=>true"))
    expense = role_json(ADMIN, save(capture("EGRESO", "GASTO-01", importe=20), 44))
    role_json(ADMIN, review(expense, "CONTRASTE", ",'GASTOS',1001"))


def main():
    boot()
    apply("supabase/migrations/00107_*.sql")
    fixtures()
    apply("supabase/migrations/00108_*.sql")
    sources()
    initial = protected()
    apply("supabase/migrations/00109_*.sql")
    assert protected() == initial
    assert value("SELECT current_setting('server_encoding')||'/'||current_setting('client_encoding');") == "UTF8/UTF8"
    caps = role_json(ADMIN, "SELECT public.rpc_capacidades_sistema();")
    assert all(caps[k] for k in ("conciliacion_historica", "operaciones_historicas",
                                "regularizacion_tarjetas", "recibos_historicos"))
    check("Instalación 00109 en UTF-8 y compatibilidad con módulos y objetos preexistentes.")

    panel = call("panel")
    enero, febrero = panel["meses"][:2]
    assert len(panel["meses"]) == 12
    assert enero["esperado"] == enero["total_folios"] == enero["folios_comparados"] == 100
    assert enero["folios_individuales"] == 99 and enero["folios_regularizacion"] == 1
    assert enero["borradores"] == enero["anulados"] == 1 and enero["vigentes"] == 98
    assert enero["avance_digitacion"] == 100 and enero["meta_ambito"] == "META_GLOBAL_TODOS"
    assert enero["importe_legado_alcance_desconocido"] == 10 and enero["diferencia_importe"] is None
    assert enero["revisados_vigentes"] == enero["conciliados_vigentes"] == 1 and enero["revisiones_desactualizadas"] == 0
    marzo = panel["meses"][2]
    assert marzo["meta_ambito"] == "TALONARIOS_CON_META" and marzo["folios_comparados"] == 0 and marzo["avance_digitacion"] == 0
    heredado = role_json(ADMIN, "SELECT public.rpc_rh_panel_avance(p_talonario_id=>700,p_mes_meta=>1);")
    assert [heredado[k] for k in ("total_documentos", "recibos_individuales", "regularizaciones_tarjetas")] == [100,99,1]
    assert febrero["esperado"] is None and febrero["diferencia_importe"] is None
    filas = {(f["mes"], f["fuente"], f["estado"], f["naturaleza"]): f for f in panel["fuentes"]}
    assert filas[1, "FISICOS", "CONCILIADO_EXISTENTE", "DOCUMENTAL"]["importe"] == 10
    assert filas[2, "RIB", "VIGENTE", "MONETARIA"]["importe"] == 100.50
    assert filas[6, "RIB", "VIGENTE", "MONETARIA"]["cantidad"] == 2
    assert filas[2, "RIB", "VIGENTE", "SIN_ENTRADA_MONETARIA"]["importe"] == 0
    assert filas[2, "RIB", "VIGENTE", "APLICACION_SALDO"]["importe"] == 25
    assert filas[1, "REGULARIZACIONES", "REGISTRADO_PENDIENTE", "INFORMATIVA"]["importe"] == 129.90
    assert filas[1, "ABONOS_TARJETA", "VIGENTE", "ABONO_ERP"]["cantidad"] == 2
    assert filas[2, "BANCO", "PENDIENTE", "RECAUDACION_DEPOSITADA"]["importe"] == 50.25
    assert filas[2, "TRASLADOS", "PENDIENTE", "TRASLADO_INTERNO"]["importe"] == 50.25
    assert filas[2, "EGRESOS", "CONTRASTE_VIGENTE", "REFERENCIAL"]["importe"] == 20
    assert any(f["mes_efectivo"] == "2026-01-01" and f["mes_digitacion"] != f["mes_efectivo"]
               and f["periodo"] == "2026-01" for f in panel["fechas"])
    assert call("diferencias", mes=2, fuente="OTROS_INGRESOS", estado="OBSERVADO")[0]["diferencia"] == "POSIBLE_FALTANTE"
    check("R1: talonario 99+1, meta global sin doble conteo, cobertura por talonarios, borradores y anulados. RIB separado.")

    for user in (C1, ASST, INACTIVE, "99999999-9999-4999-8999-999999999999"):
        denied(user, query("panel"), "Acceso reservado")
        assert not role_json(user, "SELECT public.rpc_capacidades_sistema();")["conciliacion_historica"]
    assert sql("SET ROLE anon; " + query("panel"), False).returncode
    for stmt in ("SELECT * FROM fin003a2_privado.cierres",
                 "SELECT * FROM fin003a2_privado.expedientes",
                 "SELECT fin003a2_privado.pago(1101)"):
        denied(ADMIN, stmt, "permission denied")
    check("RPC, acceso privado y RLS verificados con Administrador, Caja, Asistente, inactivo y anónimo.")

    cierre = dict(mes=2, fuente="FISICOS", moneda="PEN", alcance="Recibos individuales vigentes para importe",
                  completo=True, documento="Informe original febrero", evidencia="Archivo F-2026, página 4",
                  importe=0, esperado=0, version=0, base_folios="SOLO_INDIVIDUALES")
    call("guardar_cierre", **dict(cierre, base_folios="TODOS_LOS_FOLIOS", importe=500, esperado=None))
    call("guardar_cierre", **dict(cierre, moneda="USD", importe=999, esperado=777))
    call("guardar_cierre", **dict(cierre, completo=False, alcance="Solo una sección", base_folios=None, importe=333, esperado=666))
    febrero_incompatible = call("panel")["meses"][1]
    assert febrero_incompatible["diferencia_importe"] is None and febrero_incompatible["esperado"] is None
    primero = call("guardar_cierre", **cierre)
    assert primero["version"] == 1 and primero["actor"] == ADMIN
    with ThreadPoolExecutor(max_workers=2) as pool:
        edit = dict(cierre, clave=primero["clave"], version=1, importe=15, esperado=3)
        results = list(pool.map(lambda _: sql(role(ADMIN, query("guardar_cierre", **edit)), False), range(2)))
    assert sorted(r.returncode for r in results) == [0, 3]
    assert any(b"cambi" in r.stderr for r in results if r.returncode)
    versiones = call("historial_cierre", clave=primero["clave"])
    assert [x["importe"] for x in versiones] == [15, 0]
    assert call("panel")["meses"][1]["diferencia_importe"] == 15
    assert call("panel")["meses"][1]["esperado"] == 3
    check("R1: importe comparable individual. Importes por todos los folios, cobertura parcial o USD quedan separados.")

    grupos = call("grupos")
    assert [g["grupo"] for g in grupos[:2]] == ["2026-06-1101", "2026-05-1201"]
    filtros = dict(mes=6, pagador="Sintético", puesto="FIN002B", metodo="transferencia",
                   origen="RIB", confianza="BAJA")
    assert len(call("grupos", **filtros)) == 1 and call("grupos", **dict(filtros, puesto="otro")) == []
    detalle = call("expediente", grupo=grupos[0]["grupo"])
    assert [p["referencia"] for p in detalle["pagos"]] == ["BANCO-A-0001", "BANCO-B-0002", "BANCO-C-0003"]
    assert [p["lineas"][0]["mes"] for p in detalle["pagos"] if p["lineas"]] == [3, 4]
    assert detalle["ids_activos"] == [1101, 1102, 1103] and detalle["pagos"][2]["origen"] == "OTRO"
    assert call("grupos", mes=6, origen="OTRO")[0]["grupo"] == detalle["grupo"]
    assert all(p["fecha_efectiva"].startswith("2026-06-15T23:") for p in detalle["pagos"])
    datos = dict(grupo=detalle["grupo"], huella=detalle["huella"], version=0, estado="DISTINTAS",
                 observacion="Dos operaciones legítimas", evidencia="Referencias bancarias diferentes")
    denied(ADMIN, query("guardar_expediente", **dict(datos, estado="CORROBORADA", evidencia="")), "indique la evidencia")
    guardado = call("guardar_expediente", **datos)
    assert guardado["estado"] == "DISTINTAS" and guardado["historial"][0]["version"] == 1
    assert guardado["historial"][0]["pagos_observados"] == detalle["pagos"]
    denied(ADMIN, query("guardar_expediente", **datos), "cambiaron")
    assert protected() == initial
    check("Agrupación y filtros FIN-003A.1, expediente de pagos legítimos y conservación de huellas financieras y RIB.")

    # Mutaciones deliberadas de fixtures para simular cambios externos al panel.
    sql("UPDATE public.pagos SET comprobante='BANCO-CORREGIDO' WHERE id=1102;")
    cambiado = call("expediente", grupo=detalle["grupo"])
    assert cambiado["desactualizado"] and cambiado["huella"] != guardado["huella"]
    sql("UPDATE public.pagos SET monto_total=41 WHERE id=1101; UPDATE public.pagos SET monto_total=9 WHERE id=1050;")
    desglose = call("expediente", grupo="2026-06-1102")
    assert desglose["ids_activos"] == [1102,1103] and desglose["estado"] == "PENDIENTE" and desglose["version"] == 0
    assert desglose["relacionados"] == [{"grupo": "2026-06-1101", "version": 1, "vigente": False, "pagos_compartidos": [1102,1103]}]
    desacuerdo = call("panel")["meses"][0]
    assert desacuerdo["revisiones_desactualizadas"] == 1 and desacuerdo["conciliados_vigentes"] == 0
    assert call("diferencias", mes=1, estado="CONCILIADO_EXISTENTE")[0]["diferencia"] == "IMPORTE_FISICO_DISTINTO_DEL_PAGO"
    sql(f"""UPDATE public.pagos SET deleted_at=now(),anulado_por='{ADMIN}',motivo_anulacion='Anulación sintética'
      WHERE id IN (1050,1101); UPDATE public.gastos SET monto=21 WHERE id=1001;""")
    cambiado = call("expediente", grupo=detalle["grupo"])
    assert cambiado["desactualizado"] and cambiado["pagos"][0]["anulado"] and not cambiado["agrupacion_vigente"]
    assert cambiado["historial"][0]["ids_activos"] == [1101,1102,1103]
    assert cambiado["historial"][0]["pagos_observados"][0]["anulado"] is None
    assert cambiado["historial"][0]["pagos_observados"][1]["referencia"] == "BANCO-B-0002"
    assert cambiado["relacionados"][0]["grupo"] == "2026-06-1102" and cambiado["relacionados"][0]["vigente"]
    assert call("diferencias", mes=1, estado="CONCILIADO_EXISTENTE")[0]["diferencia"] == "VINCULO_PAGO_NO_VIGENTE"
    assert value("SELECT estado FROM public.recibos_historicos WHERE pago_erp_vinculado_id=1050;") == "CONCILIADO_EXISTENTE"
    check("R2/R3: vinculado rectificado y anulado sin alterar folio. Grupo de tres pasa a dos con vínculo e instantánea inmutable.")
    assert call("grupos", mes=6)[0]["desactualizado"]
    assert "CONTRASTE_MODIFICADA" in {d["diferencia"] for d in call("diferencias", mes=2, fuente="EGRESOS")}
    assert any(r["importe"] == 20 and r["naturaleza"] == "REFERENCIAL" and r["estado"] == "CONTRASTE_MODIFICADA"
               for r in call("panel")["fuentes"])
    previo = protected()
    apply("supabase/rollback/00109_rollback.sql")
    assert not role_json(ADMIN, "SELECT public.rpc_capacidades_sistema();")["conciliacion_historica"]
    denied(ADMIN, query("expediente", grupo=detalle["grupo"]), "no disponible")
    apply("supabase/rollback/00109_reactivar.sql")
    posterior = call("expediente", grupo=detalle["grupo"])
    assert posterior == cambiado and call("historial_cierre", clave=primero["clave"]) == versiones
    call("guardar_expediente", **dict(datos, huella=posterior["huella"], version=1, estado="INSUFICIENTE"))
    assert protected() == previo
    check("Modificación y anulación posteriores, contraste FIN-002B alterado y desactivación/reactivación sin pérdida.")

    sql("""INSERT INTO public.pagos(id,codigo_transaccion,socio_id,puesto_id,fecha_pago,monto_total,metodo_pago)
      SELECT 10000+n, 'RIB-PRUEBA-'||n,700,1001,TIMESTAMPTZ '2026-06-01 00:30:00-05',
        (n/2)::numeric+100,'Efectivo' FROM generate_series(0,799) n;""")
    start = perf_counter()
    primera, segunda = call("grupos", mes=6), call("grupos", mes=6, offset=25)
    elapsed = perf_counter()-start
    start = perf_counter()
    assert len(call("panel")["meses"]) == 12
    panel_elapsed = perf_counter()-start
    assert len(primera) == 26 and len(segunda) == 26 and primera[-1]["grupo"] == segunda[0]["grupo"]
    assert len({g["grupo"] for g in primera[:25] + segunda[:25]}) == 50
    check(f"Paginación de 400 grupos sintéticos. Dos páginas en {elapsed:.2f} s. Panel anual en {panel_elapsed:.2f} s.")


if __name__ == "__main__":
    try:
        main()
    finally:
        run(["docker", "rm", "-f", D], check=False)
