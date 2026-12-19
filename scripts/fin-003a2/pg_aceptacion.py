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
      UPDATE public.recibos_historicos SET estado='CONCILIADO_EXISTENTE',pago_erp_vinculado_id=1001,
        revisado_por='{ADMIN}',revisado_at=now(),evidencia_conciliacion='Cotejo sintético'
      WHERE numero_fisico='0001';
      INSERT INTO public.recibos_historicos_metas(anio,mes,cantidad_esperada,monto_cierre_referencia,
        fuente_confirmacion,confirmado_por) VALUES(2026,1,2,10,'Informe mensual sintético','{ADMIN}');
      INSERT INTO public.pagos(id,codigo_transaccion,socio_id,puesto_id,fecha_pago,monto_total,metodo_pago,
        saldo_utilizado_snapshot,comprobante) VALUES
        (1101,'RIB-TEST-JUNIO-A',700,1001,'2026-06-15 23:30:00-05',40,'Transferencia',0,'BANCO-A-0001'),
        (1102,'RIB-TEST-JUNIO-B',700,1001,'2026-06-15 23:40:00-05',40,'Transferencia',0,'BANCO-B-0002'),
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
    assert enero["esperado"] == 2 and enero["avance_digitacion"] == 50 and enero["avance_revision"] == 100
    assert febrero["esperado"] is None and febrero["diferencia_importe"] is None
    filas = {(f["mes"], f["fuente"], f["estado"], f["naturaleza"]): f for f in panel["fuentes"]}
    assert filas[1, "FISICOS", "CONCILIADO_EXISTENTE", "DOCUMENTAL"]["importe"] == 10
    assert filas[2, "RIB", "VIGENTE", "MONETARIA"]["importe"] == 100.50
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
    check("Folio ya representado por RIB, saldo puro, consolidado de dos abonos, depósito, traslado y cierre indeterminado.")

    for user in (C1, ASST, INACTIVE, "99999999-9999-4999-8999-999999999999"):
        denied(user, query("panel"), "Acceso reservado")
        assert not role_json(user, "SELECT public.rpc_capacidades_sistema();")["conciliacion_historica"]
    assert sql("SET ROLE anon; " + query("panel"), False).returncode
    for stmt in ("SELECT * FROM fin003a2_privado.cierres",
                 "SELECT * FROM fin003a2_privado.expedientes",
                 "SELECT fin003a2_privado.pago(1101)"):
        denied(ADMIN, stmt, "permission denied")
    check("RPC, acceso privado y RLS verificados con Administrador, Caja, Asistente, inactivo y anónimo.")

    cierre = dict(mes=2, fuente="FISICOS", moneda="PEN", alcance="Todos los recibos físicos",
                  completo=True, documento="Informe original febrero", evidencia="Archivo F-2026, página 4",
                  importe=0, esperado=0, version=0)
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
    call("guardar_cierre", **dict(cierre, completo=False, alcance="Solo una sección", version=0, importe=None, esperado=None))
    assert call("panel")["meses"][1]["esperado"] == 3
    check("Cierres versionados, cobertura parcial, cero explícito, autor, evidencia y concurrencia de dos sesiones.")

    grupos = call("grupos")
    assert [g["grupo"] for g in grupos[:2]] == ["2026-06-1101", "2026-05-1201"]
    filtros = dict(mes=6, pagador="Sintético", puesto="FIN002B", metodo="transferencia",
                   origen="RIB", confianza="BAJA")
    assert len(call("grupos", **filtros)) == 1 and call("grupos", **dict(filtros, puesto="otro")) == []
    detalle = call("expediente", grupo=grupos[0]["grupo"])
    assert [p["referencia"] for p in detalle["pagos"]] == ["BANCO-A-0001", "BANCO-B-0002"]
    assert [p["lineas"][0]["mes"] for p in detalle["pagos"]] == [3, 4]
    assert all(p["fecha_efectiva"].startswith("2026-06-15T23:") for p in detalle["pagos"])
    datos = dict(grupo=detalle["grupo"], huella=detalle["huella"], version=0, estado="DISTINTAS",
                 observacion="Dos operaciones legítimas", evidencia="Referencias bancarias diferentes")
    denied(ADMIN, query("guardar_expediente", **dict(datos, estado="CORROBORADA", evidencia="")), "indique la evidencia")
    guardado = call("guardar_expediente", **datos)
    assert guardado["estado"] == "DISTINTAS" and guardado["historial"][0]["version"] == 1
    denied(ADMIN, query("guardar_expediente", **datos), "cambiaron")
    assert protected() == initial
    check("Agrupación y filtros FIN-003A.1, expediente de pagos legítimos y conservación de huellas financieras y RIB.")

    # Mutaciones deliberadas de fixtures para simular cambios externos al panel.
    sql("UPDATE public.pagos SET comprobante='BANCO-CORREGIDO' WHERE id=1102;")
    cambiado = call("expediente", grupo=detalle["grupo"])
    assert cambiado["desactualizado"] and cambiado["huella"] != guardado["huella"]
    sql(f"""UPDATE public.pagos SET deleted_at=now(),anulado_por='{ADMIN}',motivo_anulacion='Anulación sintética'
      WHERE id=1101; UPDATE public.gastos SET monto=21 WHERE id=1001;""")
    cambiado = call("expediente", grupo=detalle["grupo"])
    assert cambiado["desactualizado"] and cambiado["pagos"][0]["anulado"]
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
    assert len(primera) == 26 and len(segunda) == 26 and primera[-1]["grupo"] == segunda[0]["grupo"]
    assert len({g["grupo"] for g in primera[:25] + segunda[:25]}) == 50
    check(f"Paginación de 400 grupos sintéticos. Dos páginas de 25 más testigo en {elapsed:.2f} s.")


if __name__ == "__main__":
    try:
        main()
    finally:
        run(["docker", "rm", "-f", D], check=False)
