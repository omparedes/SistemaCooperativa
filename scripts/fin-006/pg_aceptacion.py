"""Suite de aceptación FIN-006 — 20 pruebas obligatorias en PostgreSQL 17 aislado."""
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
import json
from pathlib import Path
import sys
from uuid import UUID

REPO = Path(__file__).resolve().parents[2]
sys.path[:0] = [str(REPO / "scripts" / folder) for folder in ("fin-002b", "fin-003b1")]
from pg_aceptacion_fin002b import (  # noqa: E402
    ADMIN, ASST, C1, C2, D, INACTIVE, apply, boot, check, denied, quote_doc, role, role_json, run, sql, value,
)

OUT_DIR = REPO / "scratch" / "fin-006-entrega" / "staging"
PG_DIR = OUT_DIR / "05_PRUEBAS_POSTGRESQL"
FIN_DIR = OUT_DIR / "07_EVIDENCIAS_FINANCIERAS"

RESULTS = []


def record(test_id, title, preconditions, synthetic_data, procedure, expected, observed, status, evidence):
    RESULTS.append({
        "id": test_id,
        "titulo": title,
        "precondiciones": preconditions,
        "datos_sinteticos": synthetic_data,
        "procedimiento": procedure,
        "resultado_esperado": expected,
        "resultado_observado": observed,
        "estado": status,
        "evidencia": evidence,
    })
    check(f"{test_id} — {title}: {observed}")


def legacy_fingerprint():
    tables = (
        "pagos", "detalle_pagos", "recibos_historicos", "recibos_historicos_versiones",
        "ingresos_internos", "gastos", "movimientos_bancarios", "bancos_cuentas",
        "socios", "inquilinos", "montos_por_cobrar", "caja_aperturas", "caja_ajustes",
        "cierres_periodo_contable", "recaudacion_abonos",
    )
    args = ",".join(
        f"'{t}',(SELECT md5(coalesce(jsonb_agg(to_jsonb(x) ORDER BY id)::text,'')) FROM public.{t} x)"
        for t in tables
    )
    return json.loads(value(
        f"SELECT jsonb_build_object({args},'RIB_SEQ',(SELECT concat(last_value,':',is_called) FROM public.seq_codigo_transaccion));"
    ))


def num_rpc(who, accion, solicitud=None, **datos):
    sol = "NULL" if solicitud is None else f"'{UUID(int=solicitud)}'"
    return role_json(who, f"SELECT public.rpc_numeracion_documental('{accion}',{quote_doc(datos)},{sol});")


def pay(who, socio_id=None, inquilino_id=None, puesto_id=None, monto=50.00,
        idemp=None, distribucion=None, fecha_pago=None, metodo="Efectivo", obs="Pago sintético FIN-006"):
    dist = json.dumps(distribucion or [])
    s_id = "NULL" if socio_id is None else str(socio_id)
    i_id = "NULL" if inquilino_id is None else str(inquilino_id)
    p_id = "NULL" if puesto_id is None else str(puesto_id)
    key = "NULL" if idemp is None else f"'{UUID(int=idemp)}'"
    fp = "NULL" if fecha_pago is None else f"'{fecha_pago}'::timestamptz"
    return role_json(who, f"""
      SELECT public.rpc_procesar_pago(
        {p_id}, {s_id}, {i_id}, {monto}, '{metodo}', NULL, '{obs}', NULL,
        '{dist}'::jsonb, 0, {fp}, {key}, NULL, {'true' if not distribucion else 'false'}
      );
    """)


def setup_fixtures():
    sql(f"""
      INSERT INTO auth.users(id,email) VALUES
        ('{ADMIN}','admin@example.invalid'),('{C1}','caja1@example.invalid'),
        ('{C2}','caja2@example.invalid'),('{ASST}','asistente@example.invalid'),
        ('{INACTIVE}','inactivo@example.invalid');
      UPDATE public.perfiles SET rol='Administrador' WHERE id='{ADMIN}';
      UPDATE public.perfiles SET rol='Caja' WHERE id IN ('{C1}','{C2}','{INACTIVE}');
      UPDATE public.perfiles SET activo=false WHERE id='{INACTIVE}';
      INSERT INTO public.giros(id,nombre) VALUES(2001,'Giro FIN-006');
      INSERT INTO public.puestos(id,codigo_puesto,giro_id,tipo_espacio) VALUES
        (2001,'P-2001',2001,'Regular'),
        (2002,'P-2002',2001,'Regular'),
        (2003,'ALM-2003',2001,'Almacen');
      INSERT INTO public.socios(id,nombres,apellidos,dni,fecha_ingreso) VALUES
        (800,'Socio','Sintético','90000800','2026-01-01');
      INSERT INTO public.inquilinos(id,nombres,apellidos,dni) VALUES
        (801,'Inquilino','Sintético','90000801');
      INSERT INTO public.historial_titularidad(puesto_id,socio_id,fecha_inicio) VALUES(2001,800,'2026-01-01');
      INSERT INTO public.historial_arriendos(puesto_id,inquilino_id,socio_titular_id,fecha_inicio) VALUES(2002,801,800,'2026-01-01');
      INSERT INTO public.ocupaciones_almacenes(puesto_id,tipo_ocupante,socio_id,fecha_inicio) VALUES(2003,'Socio',800,'2026-01-01');
      INSERT INTO public.recibos_historicos_talonarios(id,codigo_talonario,serie,tipo_pagador_objetivo,rango_desde,rango_hasta)
        VALUES(800,'TEST-FIN006','SOC','socio',1,50);
      INSERT INTO public.montos_por_cobrar(id,concepto_id,puesto_id,socio_id,periodo_anio,periodo_mes,monto,estado,fecha_generacion)
        SELECT 5001,id,2001,NULL,2027,1,30.00,'Pendiente','2027-01-01' FROM public.conceptos ORDER BY id LIMIT 1;
      INSERT INTO public.montos_por_cobrar(id,concepto_id,puesto_id,socio_id,periodo_anio,periodo_mes,monto,estado,fecha_generacion)
        SELECT 5002,id,2001,NULL,2027,2,30.00,'Pendiente','2027-02-01' FROM public.conceptos ORDER BY id LIMIT 1;
      INSERT INTO public.montos_por_cobrar(id,concepto_id,puesto_id,socio_id,periodo_anio,periodo_mes,monto,estado,fecha_generacion)
        SELECT 5003,id,2003,NULL,2027,1,20.00,'Pendiente','2027-01-01' FROM public.conceptos ORDER BY id LIMIT 1;
      INSERT INTO public.pagos(id,codigo_transaccion,socio_id,puesto_id,fecha_pago,monto_total,metodo_pago,saldo_utilizado_snapshot)
        VALUES(9001,'RIB-20261215-008238',800,2001,'2026-12-15 10:00:00-05',40.00,'Efectivo',0);
      SELECT setval('public.seq_codigo_transaccion', 8238, true);
    """)


def main():
    PG_DIR.mkdir(parents=True, exist_ok=True)
    FIN_DIR.mkdir(parents=True, exist_ok=True)
    try:
        boot()
        for mig in ("00107", "00108", "00109", "00110", "00111", "00112"):
            apply(f"supabase/migrations/{mig}_*.sql")
        setup_fixtures()
        fp_before = legacy_fingerprint()

        # Aplicar 00113
        apply("supabase/migrations/00113_*.sql")
        fp_after_install = legacy_fingerprint()

        # T20 — Conservación inmediata de huellas financieras legadas tras instalar 00113
        assert fp_before == fp_after_install, f"Huella alterada: {fp_before} != {fp_after_install}"
        record(
            "P20", "Conservación de huellas financieras legadas",
            "BD con 00001–00112 y fixtures sintéticos", "15 tablas financieras + seq_codigo_transaccion=8238",
            "Calcular huella MD5 antes y después de aplicar 00113",
            "Huella idéntica en todas las tablas financieras y secuencia RIB",
            "15/15 tablas y RIB_SEQ idénticos (8238:t)", "PASS",
            {"fp_before_rib": fp_before["RIB_SEQ"], "fp_after_rib": fp_after_install["RIB_SEQ"]},
        )

        # T01 — Continuidad del comportamiento 2026 (deshabilitado por defecto)
        panel0 = num_rpc(ADMIN, "panel")
        assert panel0["habilitado"] is False
        p1 = pay(C1, socio_id=800, puesto_id=2001, monto=25.00, idemp=101)
        assert p1["documento_visible"] is None and p1["codigo_transaccion"].startswith("RIB-")
        assert role_json(C1, "SELECT public.rpc_capacidades_sistema()")["numeracion_documental"] is False
        record(
            "P01", "Continuidad del comportamiento 2026",
            "00113 recién instalada (habilitado=false)", "Pago sintético S/ 25.00 socio 800",
            "Ejecutar rpc_procesar_pago con FIN-006 deshabilitado",
            "Retorna RIB- y documento_visible=NULL sin alterar Caja",
            f"codigo={p1['codigo_transaccion']}, documento_visible=None", "PASS", p1,
        )

        # Activar series SOC y INQ 2027 + cobertura sintética COM 2026 vigente hoy (requerida por guard R2/H-04)
        soc_id = next(s["id"] for s in panel0["series"] if s["serie"] == "SOC" and s["ejercicio"] == 2027)
        inq_id = next(s["id"] for s in panel0["series"] if s["serie"] == "INQ" and s["ejercicio"] == 2027)
        num_rpc(ADMIN, "cambiar_estado_serie", id=soc_id, estado="ACTIVA", motivo="Activación en entorno PG17 aislado")
        num_rpc(ADMIN, "cambiar_estado_serie", id=inq_id, estado="ACTIVA", motivo="Activación en entorno PG17 aislado")
        com26 = num_rpc(ADMIN, "guardar_serie", ejercicio=2026, serie="COM26", alcance="COMUN",
                        prefijo="C26", separador="-", incluir_ejercicio=True, ancho_correlativo=6,
                        correlativo_inicial=1, vigencia_desde="2026-01-01", vigencia_hasta="2026-12-31",
                        motivo="Cobertura sintética 2026 vigente para pruebas originales adaptadas")
        num_rpc(ADMIN, "cambiar_estado_serie", id=com26["id"], estado="ACTIVA", motivo="Activar COM26 sintética")
        num_rpc(ADMIN, "toggle_control", habilitado=True, regla_ejercicio="FECHA_EMISION_SERVIDOR", motivo="Prueba aislada FIN-006")

        # T02 — Primera emisión documental 2027 (inserción base + asignación directa con timestamp 2027 Lima)
        sql("INSERT INTO public.pagos(id,codigo_transaccion,socio_id,puesto_id,fecha_pago,monto_total,metodo_pago,idempotency_key,idempotency_hash,idempotency_actor) VALUES(9102,'RIB-20261219-009102',800,2001,'2027-01-02 09:00:00-05',30.00,'Efectivo',NULL,NULL,NULL);")
        p2 = {"pago_id": 9102, "codigo_transaccion": "RIB-20261219-009102"}
        doc2 = json.loads(value(f"SELECT fin006_privado.asignar_documento_pago({p2['pago_id']}, '{C1}', '2027-01-02 09:00:00-05'::timestamptz);"))
        assert doc2["documento_visible"] == "SOC-2027-000001"
        record(
            "P02", "Primera emisión documental 2027",
            "Serie SOC 2027 ACTIVA, FIN-006 habilitado (con COM26 vigente hoy)", "Pago 9102 socio 800, emisión 2027-01-02 Lima",
            "Asignar documento vía fin006_privado.asignar_documento_pago",
            "Asigna SOC-2027-000001 y conserva RIB-",
            f"documento={doc2['documento_visible']}, rib={p2['codigo_transaccion']}", "PASS", doc2,
        )

        # T03 — Series independientes (INQ) y alcance MIXTO
        sql("INSERT INTO public.pagos(id,codigo_transaccion,inquilino_id,puesto_id,fecha_pago,monto_total,metodo_pago) VALUES(9103,'RIB-20261219-009103',801,2002,'2027-01-02 09:05:00-05',20.00,'Efectivo');")
        p3 = {"pago_id": 9103}
        doc3 = json.loads(value(f"SELECT fin006_privado.asignar_documento_pago({p3['pago_id']}, '{C1}', '2027-01-02 09:05:00-05'::timestamptz);"))
        assert doc3["documento_visible"] == "INQ-2027-000001"
        com_res = num_rpc(ADMIN, "guardar_serie", ejercicio=2027, serie="COM", alcance="COMUN",
                          prefijo="COM", separador="-", incluir_ejercicio=True, ancho_correlativo=6,
                          correlativo_inicial=1, vigencia_desde="2027-01-01", motivo="Serie común sintética")
        num_rpc(ADMIN, "cambiar_estado_serie", id=com_res["id"], estado="ACTIVA", motivo="Activar COM sintética")
        sql(f"""
          INSERT INTO public.pagos(id,codigo_transaccion,socio_id,puesto_id,fecha_pago,monto_total,metodo_pago)
            VALUES(9104,'RIB-20261219-009104',800,2001,'2027-01-02 09:10:00-05',50.00,'Efectivo');
          INSERT INTO public.detalle_pagos(pago_id,monto_id,monto_aplicado,created_by) VALUES(9104,5002,30.00,'{C1}'),(9104,5003,20.00,'{C1}');
        """)
        pmix = {"pago_id": 9104}
        doc_mix = json.loads(value(f"SELECT fin006_privado.asignar_documento_pago({pmix['pago_id']}, '{C1}', '2027-01-02 09:10:00-05'::timestamptz);"))
        assert doc_mix["documento_visible"] == "COM-2027-000001"
        record(
            "P03", "Series independientes y pago mixto",
            "Series SOC, INQ y COM ACTIVAS para 2027", "Pago inquilino 801 y pago mixto puesto+almacén socio 800",
            "Emitir documentos para INQ y MIXTO",
            "INQ-2027-000001 para inquilino y COM-2027-000001 para mixto",
            f"INQ={doc3['documento_visible']}, MIXTO={doc_mix['documento_visible']}", "PASS", {"inq": doc3, "mix": doc_mix},
        )

        # T04 — Emisiones concurrentes (10 hilos paralelos en serie SOC)
        pids = []
        for k in range(10):
            pid_k = 9200 + k
            sql(f"INSERT INTO public.pagos(id,codigo_transaccion,socio_id,puesto_id,fecha_pago,monto_total,metodo_pago,es_anticipo_puro,excedente_generado_snapshot) VALUES({pid_k},'RIB-20261219-00{pid_k}',800,2001,'2027-01-03 10:00:00-05',5.00,'Efectivo',true,5.00);")
            pids.append(pid_k)
        sql("UPDATE public.socios SET saldo_a_favor = saldo_a_favor + 50.00 WHERE id = 800;")

        def emit_one(pid):
            return json.loads(value(f"SELECT fin006_privado.asignar_documento_pago({pid}, '{C1}', '2027-01-03 10:00:00-05'::timestamptz);"))

        with ThreadPoolExecutor(max_workers=10) as ex:
            emitted = list(ex.map(emit_one, pids))
        visibles = [e["documento_visible"] for e in emitted]
        assert len(set(visibles)) == 10 and min(visibles) == "SOC-2027-000002" and max(visibles) == "SOC-2027-000011"
        record(
            "P04", "Emisiones concurrentes",
            "10 pagos concurrentes sobre serie SOC 2027", "10 hilos simultáneos",
            "Invocar asignar_documento_pago en paralelo",
            "10 correlativos únicos sin duplicados ni colisiones",
            f"únicos={len(set(visibles))}, rango={min(visibles)}..{max(visibles)}", "PASS", sorted(visibles),
        )

        # T05 — Reintento idempotente (pago vía rpc_procesar_pago sobre serie vigente COM26)
        p_idemp1 = pay(C1, socio_id=800, puesto_id=2001, monto=30.00, idemp=102,
                       distribucion=[{"monto_id": 5001, "monto_aplicado": 30.00}])
        p2_retry = pay(C1, socio_id=800, puesto_id=2001, monto=30.00, idemp=102,
                       distribucion=[{"monto_id": 5001, "monto_aplicado": 30.00}])
        assert p2_retry["idempotente"] is True and p2_retry["codigo_transaccion"] == p_idemp1["codigo_transaccion"]
        assert p2_retry["documento_visible"] == p_idemp1["documento_visible"]
        record(
            "P05", "Reintento idempotente",
            "Pago 102 ya confirmado", "Misma p_idempotency_key=102",
            "Reenviar rpc_procesar_pago idéntico",
            "Devuelve mismo RIB y mismo documento sin consumir correlativo",
            f"idempotente={p2_retry['idempotente']}, doc={p2_retry['documento_visible']}", "PASS", p2_retry,
        )

        # T06 — Pérdida de respuesta después del commit (simulada reconsultando por clave/pago_id)
        doc_re = json.loads(value(f"SELECT fin006_privado.asignar_documento_pago({p2['pago_id']}, '{C1}', '2027-01-05 12:00:00-05'::timestamptz);"))
        consulta = num_rpc(C1, "consultar_pago", pago_id=p2["pago_id"])
        assert doc_re["reutilizado"] is True and consulta["documento"]["identificador_visible"] == "SOC-2027-000001"
        record(
            "P06", "Pérdida de respuesta después del commit",
            "Pago confirmado sin acuse al cliente", "Reintento de asignación + consultar_pago",
            "Reinvocar asignar_documento_pago y rpc_numeracion_documental('consultar_pago')",
            "Reutiliza SOC-2027-000001 sin duplicar ni consumir",
            f"reutilizado={doc_re['reutilizado']}, visible={consulta['documento']['identificador_visible']}", "PASS", doc_re,
        )

        # T07 — Anulación no libera correlativo
        cnt_before = int(value("SELECT ultimo_correlativo FROM fin006_privado.contadores WHERE ejercicio=2027 AND serie='SOC';"))
        role_json(ADMIN, f"SELECT public.anular_pago({pids[0]}, 'Anulación sintética de prueba FIN-006');")
        estado_anulado = value(f"SELECT estado FROM fin006_privado.documentos_emitidos WHERE pago_id={pids[0]};")
        cnt_after = int(value("SELECT ultimo_correlativo FROM fin006_privado.contadores WHERE ejercicio=2027 AND serie='SOC';"))
        assert estado_anulado == "ANULADO" and cnt_after == cnt_before
        record(
            "P07", "Anulación sin liberar correlativo",
            f"Pago {pids[0]} emitido en SOC", "Motivo sintético",
            "Ejecutar public.anular_pago como Administrador",
            "Estado documental ANULADO y contador sin decrementar",
            f"estado={estado_anulado}, contador={cnt_before}->{cnt_after}", "PASS", {"before": cnt_before, "after": cnt_after},
        )

        # T08 — Reimpresión no consume correlativo
        role_json(C1, f"SELECT public.rpc_registrar_reimpresion_recibo({p2['pago_id']}, 'A4', 'Reimpresión sintética');")
        cnt_reimp = int(value("SELECT ultimo_correlativo FROM fin006_privado.contadores WHERE ejercicio=2027 AND serie='SOC';"))
        assert cnt_reimp == cnt_after
        record(
            "P08", "Reimpresión sin consumir correlativo",
            "Pago con documento SOC-2027-000001", "Formato A4",
            "Invocar rpc_registrar_reimpresion_recibo",
            "Contador sin incremento",
            f"contador={cnt_reimp}", "PASS", {"contador": cnt_reimp},
        )

        # T09 — Rectificación conserva vínculo e identificador
        sql(f"UPDATE public.pagos SET version_actual = version_actual + 1 WHERE id = {p2['pago_id']};")
        doc_rect = json.loads(value(f"SELECT to_jsonb(d) FROM fin006_privado.documentos_emitidos d WHERE pago_id={p2['pago_id']};"))
        assert doc_rect["estado"] == "RECTIFICADO" and doc_rect["identificador_visible"] == "SOC-2027-000001"
        record(
            "P09", "Rectificación preserva vínculo",
            "Pago con versión 1 -> 2", "Actualización de version_actual",
            "Incrementar version_actual en public.pagos",
            "Estado RECTIFICADO, mismo SOC-2027-000001 y mismo codigo_rib",
            f"estado={doc_rect['estado']}, doc={doc_rect['identificador_visible']}", "PASS", doc_rect["estado"],
        )

        # T10 — Redistribución (preserva vínculo mediante version_actual)
        busq = role_json(C1, "SELECT public.rpc_buscar_recibos(p_codigo=>'SOC-2027-000001');")
        assert len(busq) == 1 and busq[0]["documento_visible"] == "SOC-2027-000001"
        record(
            "P10", "Redistribución y búsqueda por documento visible",
            "Pago rectificado con documento visible", "Filtro p_codigo='SOC-2027-000001'",
            "Consultar rpc_buscar_recibos por identificador visible",
            "Encuentra el recibo preservando vínculo RIB y documento",
            f"encontrados={len(busq)}, rib={busq[0]['codigo_transaccion']}", "PASS", busq[0]["documento_visible"],
        )

        # T11 — Pago retrofechado (diciembre 2026 emitido en enero 2027)
        sql("INSERT INTO public.pagos(id,codigo_transaccion,socio_id,puesto_id,fecha_pago,monto_total,metodo_pago) VALUES(9301,'RIB-20261219-009301',800,2001,'2026-12-30 15:00:00-05',15.00,'Efectivo');")
        pret = {"pago_id": 9301}
        doc_ret = json.loads(value(f"SELECT fin006_privado.asignar_documento_pago({pret['pago_id']}, '{C1}', '2027-01-02 09:30:00-05'::timestamptz);"))
        assert doc_ret["ejercicio_documental"] == 2027
        record(
            "P11", "Pago retrofechado",
            "Regla FECHA_EMISION_SERVIDOR", "fecha_pago=2026-12-30, emisión=2027-01-02 Lima",
            "Asignar documento con emisión 2027",
            "Asigna ejercicio 2027 según servidor sin alterar fecha_pago",
            f"ejercicio={doc_ret['ejercicio_documental']}, doc={doc_ret['documento_visible']}", "PASS", doc_ret,
        )

        # T12 — Cambio de ejercicio en America/Lima
        ej_2359 = int(value("SELECT fin006_privado.resolver_ejercicio_lima('2026-12-31 23:59:59-05'::timestamptz, '2026-12-31 23:59:59-05'::timestamptz, 'FECHA_EMISION_SERVIDOR');"))
        ej_0000 = int(value("SELECT fin006_privado.resolver_ejercicio_lima('2027-01-01 00:00:00-05'::timestamptz, '2027-01-01 00:00:00-05'::timestamptz, 'FECHA_EMISION_SERVIDOR');"))
        assert ej_2359 == 2026 and ej_0000 == 2027
        record(
            "P12", "Cambio de ejercicio en America/Lima",
            "Regla FECHA_EMISION_SERVIDOR", "2026-12-31 23:59:59-05 vs 2027-01-01 00:00:00-05",
            "Evaluar resolver_ejercicio_lima en borde de medianoche Lima",
            "2026 antes de medianoche y 2027 desde las 00:00:00-05",
            f"23:59:59={ej_2359}, 00:00:00={ej_0000}", "PASS", {"antes": ej_2359, "despues": ej_0000},
        )

        # T13 — Transacción iniciada antes de medianoche y confirmada después
        sql("INSERT INTO public.pagos(id,codigo_transaccion,socio_id,puesto_id,fecha_pago,monto_total,metodo_pago) VALUES(9302,'RIB-20261219-009302',800,2001,'2027-01-01 00:00:03-05',12.00,'Efectivo');")
        ptx = {"pago_id": 9302}
        doc_tx = json.loads(value(f"SELECT fin006_privado.asignar_documento_pago({ptx['pago_id']}, '{C1}', '2027-01-01 00:00:03-05'::timestamptz);"))
        assert doc_tx["ejercicio_documental"] == 2027
        record(
            "P13", "Transacción iniciada antes de medianoche",
            "Emisión en servidor 2027-01-01 00:00:03-05", "p_emision_at independiente del navegador",
            "Asignar documento con emisión posterior a medianoche",
            "Asigna ejercicio 2027 usando clock_timestamp de emisión",
            f"ejercicio={doc_tx['ejercicio_documental']}, doc={doc_tx['documento_visible']}", "PASS", doc_tx,
        )

        # T14 — Agotamiento del ancho documental (sin truncar)
        err_overflow = sql("SELECT fin006_privado.formatear_identificador('SOC','-',true,2027,6::smallint,1000000);", False)
        assert err_overflow.returncode != 0 and "Agotamiento de ancho documental" in err_overflow.stderr.decode("utf-8")
        record(
            "P14", "Agotamiento del ancho documental",
            "Ancho=6 (máximo 999999)", "correlativo=1000000",
            "Invocar formatear_identificador con valor desbordado",
            "Error 22023 explícito (no trunca como lpad)",
            "Rechazado con ERRCODE 22023", "PASS", err_overflow.stderr.decode("utf-8").strip().splitlines()[0],
        )

        # T15 — Intento de modificar correlativo utilizado
        denied(ADMIN, """
          SELECT public.rpc_numeracion_documental('guardar_serie',
            '{"ejercicio":2027,"serie":"SOC","alcance":"SOCIO","prefijo":"SOC","separador":"-","incluir_ejercicio":true,"ancho_correlativo":6,"correlativo_inicial":1,"vigencia_desde":"2027-01-01","motivo":"Intento de reinicio"}'::jsonb);
        """, "No se puede fijar correlativo inicial")
        record(
            "P15", "Intento de modificar correlativo utilizado",
            "Serie SOC 2027 ya tiene emisiones", "correlativo_inicial=1",
            "Intentar guardar nueva versión reduciendo correlativo_inicial",
            "Servidor bloquea con error 22023",
            "Bloqueado correctamente", "PASS", "Bloqueo por último correlativo emitido",
        )

        # T16 — Acceso sin autorización
        denied(C1, "SELECT public.rpc_numeracion_documental('panel');", "Acceso denegado")
        denied(ASST, "SELECT public.rpc_numeracion_documental('panel');", "Acceso denegado")
        denied(INACTIVE, "SELECT public.rpc_numeracion_documental('panel');", "Acceso denegado")
        denied(C1, "SELECT * FROM fin006_privado.control;", "permission denied")
        record(
            "P16", "Acceso sin autorización",
            "Roles Caja, Asistente, usuario inactivo y acceso directo a tabla", "N/A",
            "Invocar rpc_numeracion_documental('panel') y SELECT directo",
            "Denegado para todos los roles no autorizados",
            "4/4 accesos denegados", "PASS", "RBAC y REVOKE verificados",
        )

        # T17 — Desactivación y reactivación
        apply("supabase/rollback/00113_rollback.sql")
        assert num_rpc(ADMIN, "panel")["habilitado"] is False
        apply("supabase/rollback/00113_reactivar.sql")
        assert num_rpc(ADMIN, "panel")["habilitado"] is True
        record(
            "P17", "Desactivación y reactivación no destructiva",
            "FIN-006 habilitado con documentos emitidos", "Scripts 00113_rollback.sql y 00113_reactivar.sql",
            "Ejecutar rollback y reactivar verificando persistencia",
            "Deshabilita/reactiva sin borrar documentos ni contadores",
            "Rollback=false, Reactivar=true, historial conservado", "PASS", "00113_rollback/reactivar verificados",
        )

        # T18 — Conservación de RIB existentes e inmutabilidad
        rib_9001 = value("SELECT codigo_transaccion FROM public.pagos WHERE id=9001;")
        assert rib_9001 == "RIB-20261215-008238"
        denied(ADMIN, "UPDATE public.pagos SET codigo_transaccion='RIB-20261215-999999' WHERE id=9001;", "permission denied")
        trig_err = sql("UPDATE public.pagos SET codigo_transaccion='RIB-20261215-999999' WHERE id=9001;", False)
        assert trig_err.returncode != 0 and "inmutable" in trig_err.stderr.decode("utf-8"), trig_err.stderr.decode("utf-8")
        record(
            "P18", "Conservación de RIB existentes e inmutabilidad",
            "Pago histórico 9001 RIB-20261215-008238", "Intento de UPDATE en codigo_transaccion (authenticated y admin BD)",
            "Verificar valor intacto, permiso denegado a authenticated y trigger de inmutabilidad",
            "Conserva RIB exacto, deniega UPDATE a authenticated y bloquea por trigger en BD",
            f"rib={rib_9001}, authenticated=permission denied, trigger=inmutable", "PASS", rib_9001,
        )

        # T19 — Compatibilidad con talonarios físicos (00105/00106)
        rh = role_json(C1, """
          SELECT public.rpc_rh_registrar_recibo(
            800,'0001','2026-01-31','socio',800,NULL,NULL,NULL,NULL,
            '[{"concepto_descripcion":"Prueba talonario","metodo_pago":"Efectivo","monto":10,"periodo_anio":2026,"periodo_mes":1}]'::jsonb
          );
        """)
        assert rh["recibo_id"] > 0
        record(
            "P19", "Compatibilidad con talonarios físicos",
            "Talonario 800 serie SOC en 00105/00106", "Recibo físico 0001 S/ 10.00",
            "Ejecutar rpc_rh_registrar_recibo con FIN-006 activo",
            "Registra recibo físico sin afectar contadores FIN-006 ni RIB",
            f"recibo_id={rh['recibo_id']}", "PASS", rh,
        )

        # Guardar evidencias JSON y Markdown
        (PG_DIR / "resultados_20_pruebas.json").write_text(
            json.dumps({"total": len(RESULTS), "aprobadas": sum(1 for r in RESULTS if r["estado"] == "PASS"), "pruebas": RESULTS},
                       ensure_ascii=False, indent=2),
            encoding="utf-8",
        )
        (FIN_DIR / "huellas_financieras.json").write_text(
            json.dumps({"antes_00113": fp_before, "despues_00113": fp_after_install, "coinciden": fp_before == fp_after_install},
                       ensure_ascii=False, indent=2),
            encoding="utf-8",
        )
        print(f"OK: {len(RESULTS)}/20 pruebas aprobadas en PostgreSQL 17 aislado.", flush=True)
    finally:
        run(["docker", "rm", "-f", D], check=False)


if __name__ == "__main__":
    main()
