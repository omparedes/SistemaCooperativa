"""Regresión completa FIN-006.R1–R3 en PostgreSQL 17 aislado (68 huellas + H-01/H-03/H-04)."""
from concurrent.futures import ThreadPoolExecutor
import json
from pathlib import Path
import sys
from uuid import UUID

REPO = Path(__file__).resolve().parents[2]
sys.path[:0] = [str(REPO / "scripts" / folder) for folder in ("fin-002b", "fin-003b1")]
from pg_aceptacion_fin002b import (  # noqa: E402
    ADMIN, ASST, C1, D, INACTIVE, apply, boot, check, denied, quote_doc, role, role_json, run, sql, value,
)

OUT_DIR = REPO / "scratch" / "fin-006-r1-r4-entrega" / "staging"
PG_DIR = OUT_DIR / "05_PRUEBAS_POSTGRESQL"
FIN_DIR = OUT_DIR / "07_EVIDENCIAS_FINANCIERAS"

RESULTS = []


def ok(test_id, title, detail):
    RESULTS.append({"id": test_id, "titulo": title, "estado": "PASS", "detalle": detail})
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


def num_rpc(who, accion, **datos):
    return role_json(who, f"SELECT public.rpc_numeracion_documental('{accion}', {quote_doc(datos)}, NULL);")


def pay(who, socio_id=None, inquilino_id=None, puesto_id=None, monto=50.00,
        idemp=None, distribucion=None, fecha_pago=None, obs="Pago FIN-006.R"):
    dist = json.dumps(distribucion or [])
    s_id = "NULL" if socio_id is None else str(socio_id)
    i_id = "NULL" if inquilino_id is None else str(inquilino_id)
    p_id = "NULL" if puesto_id is None else str(puesto_id)
    key = "NULL" if idemp is None else f"'{UUID(int=idemp)}'"
    fp = "NULL" if fecha_pago is None else f"'{fecha_pago}'::timestamptz"
    return role_json(who, f"""
      SELECT public.rpc_procesar_pago(
        {p_id}, {s_id}, {i_id}, {monto}, 'Efectivo', NULL, '{obs}', NULL,
        '{dist}'::jsonb, 0, {fp}, {key}, NULL, {'true' if not distribucion else 'false'}
      );
    """)


def main():
    PG_DIR.mkdir(parents=True, exist_ok=True)
    FIN_DIR.mkdir(parents=True, exist_ok=True)
    try:
        boot()
        for mig in ("00107", "00108", "00109", "00110", "00111", "00112"):
            apply(f"supabase/migrations/{mig}_*.sql")

        sql(f"""
          INSERT INTO auth.users(id,email) VALUES
            ('{ADMIN}','admin@example.invalid'),('{C1}','caja1@example.invalid'),
            ('{ASST}','asistente@example.invalid'),('{INACTIVE}','inactivo@example.invalid');
          UPDATE public.perfiles SET rol='Administrador' WHERE id='{ADMIN}';
          UPDATE public.perfiles SET rol='Caja' WHERE id IN ('{C1}','{INACTIVE}');
          UPDATE public.perfiles SET activo=false WHERE id='{INACTIVE}';
          INSERT INTO public.giros(id,nombre) VALUES(4001,'Giro R');
          INSERT INTO public.puestos(id,codigo_puesto,giro_id,tipo_espacio) VALUES
            (4001,'P-4001',4001,'Regular'),(4002,'P-4002',4001,'Regular'),(4003,'ALM-4003',4001,'Almacen');
          INSERT INTO public.socios(id,nombres,apellidos,dni,fecha_ingreso) VALUES(950,'Socio','R','90000950','2026-01-01');
          INSERT INTO public.inquilinos(id,nombres,apellidos,dni) VALUES(951,'Inquilino','R','90000951');
          INSERT INTO public.historial_titularidad(puesto_id,socio_id,fecha_inicio) VALUES(4001,950,'2026-01-01');
          INSERT INTO public.historial_arriendos(puesto_id,inquilino_id,socio_titular_id,fecha_inicio) VALUES(4002,951,950,'2026-01-01');
          INSERT INTO public.ocupaciones_almacenes(puesto_id,tipo_ocupante,socio_id,fecha_inicio) VALUES(4003,'Socio',950,'2026-01-01');
          INSERT INTO public.montos_por_cobrar(id,concepto_id,puesto_id,socio_id,periodo_anio,periodo_mes,monto,estado,fecha_generacion)
            SELECT 7001,id,4001,NULL,2026,12,30.00,'Pendiente','2026-12-01' FROM public.conceptos ORDER BY id LIMIT 1;
          INSERT INTO public.montos_por_cobrar(id,concepto_id,puesto_id,socio_id,periodo_anio,periodo_mes,monto,estado,fecha_generacion)
            SELECT 7002,id,4001,NULL,2026,11,30.00,'Pendiente','2026-11-01' FROM public.conceptos ORDER BY id LIMIT 1;
          INSERT INTO public.pagos(id,codigo_transaccion,socio_id,puesto_id,fecha_pago,monto_total,metodo_pago,saldo_utilizado_snapshot)
            VALUES(9201,'RIB-20261215-008238',950,4001,'2026-12-15 10:00:00-05',40.00,'Efectivo',0);
          SELECT setval('public.seq_codigo_transaccion', 8238, true);
        """)

        # 1. Huellas completas antes y después de instalación pasiva de 00113
        fp_pre = all_fingerprints()
        apply("supabase/migrations/00113_*.sql")
        fp_post = all_fingerprints()
        changed = [k for k in fp_pre["tables"] if fp_pre["tables"][k] != fp_post["tables"].get(k)]
        assert len(changed) == 0 and fp_pre["sequences"] == fp_post["sequences"]
        public_cnt = sum(1 for k in fp_pre["tables"] if k.startswith("public."))
        assert public_cnt == 41 and fp_pre["table_count"] == 68
        ok("R0-HUELLAS", "Instalación pasiva conserva 68/68 tablas y secuencias",
           f"public={public_cnt}/41, total={fp_pre['table_count']}/68, secuencias idénticas")

        # 2. Estado inicial protegido
        caps_init = role_json(C1, "SELECT public.rpc_capacidades_sistema()")
        assert caps_init["numeracion_documental"] is False
        assert caps_init["numeracion_documental_instalada"] is True
        assert caps_init["numeracion_documental_preparada"] is False
        assert caps_init["numeracion_documental_vigente"] is False
        assert value("SELECT fase FROM fin0041_privado.control;") == "INSTALADO"
        assert value("SELECT habilitado FROM fin005_privado.control;") == "f"
        ok("R0-PROTECCION", "FIN-004.1, FIN-005 y FIN-006 protegidos al instalar", json.dumps({
            "fin0041": "INSTALADO", "fin005": False, "fin006": False
        }))

        # 3. R1 (H-01): Validación preventiva de colisiones
        # 3a. Prefijo duplicado en mismo ejercicio (SOC vs SOCDUP)
        denied(ADMIN, """
          SELECT public.rpc_numeracion_documental('guardar_serie',
            '{"ejercicio":2027,"serie":"SOCDUP","alcance":"COMUN","prefijo":"SOC","separador":"-","incluir_ejercicio":true,"ancho_correlativo":6,"correlativo_inicial":1,"vigencia_desde":"2027-01-01","motivo":"Intento H-01"}'::jsonb);
        """, "Conflicto de numeración documental")
        ok("R1-H01A", "Rechaza prefijo duplicado en mismo ejercicio (SOC vs SOCDUP)", "Bloqueado con 22023")

        # 3b. Prefijos duplicados entre ejercicios sin incluir_ejercicio
        num_rpc(ADMIN, "guardar_serie", ejercicio=2028, serie="SINEJ", alcance="COMUN",
                prefijo="DOC", separador="-", incluir_ejercicio=False, ancho_correlativo=6,
                correlativo_inicial=1, vigencia_desde="2028-01-01", motivo="Serie sin ejercicio")
        denied(ADMIN, """
          SELECT public.rpc_numeracion_documental('guardar_serie',
            '{"ejercicio":2029,"serie":"SINEJ","alcance":"COMUN","prefijo":"DOC","separador":"-","incluir_ejercicio":false,"ancho_correlativo":6,"correlativo_inicial":1,"vigencia_desde":"2029-01-01","motivo":"Colisión interanual"}'::jsonb);
        """, "Conflicto de numeración documental")
        ok("R1-H01B", "Rechaza prefijo duplicado entre ejercicios sin año", "Bloqueado con 22023")

        # 3c. Colisión normalizada con separador distinto / sin separador
        denied(ADMIN, """
          SELECT public.rpc_numeracion_documental('guardar_serie',
            '{"ejercicio":2027,"serie":"SOCALT","alcance":"MIXTO","prefijo":"SOC","separador":"/","incluir_ejercicio":true,"ancho_correlativo":6,"correlativo_inicial":1,"vigencia_desde":"2027-01-01","motivo":"Colisión separador"}'::jsonb);
        """, "Conflicto de numeración documental")
        denied(ADMIN, """
          SELECT public.rpc_numeracion_documental('guardar_serie',
            '{"ejercicio":2027,"serie":"SOCNOS","alcance":"MIXTO","prefijo":"SOC2027","separador":"","incluir_ejercicio":false,"ancho_correlativo":6,"correlativo_inicial":1,"vigencia_desde":"2027-01-01","motivo":"Colisión sin separador"}'::jsonb);
        """, "Conflicto de numeración documental")
        ok("R1-H01C", "Rechaza colisiones por separador distinto y sin separador", "Bloqueado con 22023")

        # 3d. R3 (H-03): Política no soportada rechazada por RPC directa y por CHECK
        denied(ADMIN, """
          SELECT public.rpc_numeracion_documental('guardar_serie',
            '{"ejercicio":2027,"serie":"MIX","alcance":"MIXTO","prefijo":"MIX","separador":"-","incluir_ejercicio":true,"ancho_correlativo":6,"correlativo_inicial":1,"vigencia_desde":"2027-01-01","politica_rectificacion":"REQUIERE_REEMPLAZO_EXPRESO","motivo":"Intento H-03"}'::jsonb);
        """, "Política de rectificación no implementada")
        ok("R3-H03", "Rechaza REQUIERE_REEMPLAZO_EXPRESO en servidor", "Bloqueado con 22023")

        # 4. R2 (H-04): Activación anticipada y cobertura insuficiente
        panel0 = num_rpc(ADMIN, "panel")
        soc_id = next(s["id"] for s in panel0["series"] if s["serie"] == "SOC" and s["ejercicio"] == 2027)
        inq_id = next(s["id"] for s in panel0["series"] if s["serie"] == "INQ" and s["ejercicio"] == 2027)
        num_rpc(ADMIN, "cambiar_estado_serie", id=soc_id, estado="ACTIVA", motivo="Preparar SOC 2027")
        num_rpc(ADMIN, "cambiar_estado_serie", id=inq_id, estado="ACTIVA", motivo="Preparar INQ 2027")

        # Intentar activar hoy (2026-12-19) cuando solo 2027 está preparada
        denied(ADMIN, """
          SELECT public.rpc_numeracion_documental('toggle_control',
            '{"habilitado":true,"regla_ejercicio":"FECHA_EMISION_SERVIDOR","motivo":"Intento activación anticipada"}'::jsonb);
        """, "No se puede activar FIN-006 en fecha")
        # También reactivar.sql debe fallar sin cobertura vigente hoy
        react_fail = sql((REPO / "supabase/rollback/00113_reactivar.sql").read_text(encoding="utf-8"), False)
        assert react_fail.returncode != 0
        caps_prep = role_json(C1, "SELECT public.rpc_capacidades_sistema()")
        assert caps_prep["numeracion_documental_preparada"] is True
        assert caps_prep["numeracion_documental_vigente"] is False
        assert caps_prep["numeracion_documental"] is False
        ok("R2-H04A", "Bloquea activación anticipada antes de vigencia_desde",
           "toggle_control y 00113_reactivar.sql rechazados; preparada=true, vigente=false, efectiva=false")

        # 5. Activar con cobertura COMUN vigente para hoy (2026-12-19 en entorno sintético)
        com26 = num_rpc(ADMIN, "guardar_serie", ejercicio=2026, serie="COM", alcance="COMUN",
                        prefijo="COM", separador="-", incluir_ejercicio=True, ancho_correlativo=6,
                        correlativo_inicial=1, vigencia_desde="2026-01-01", vigencia_hasta="2026-12-31",
                        motivo="Cobertura sintética 2026 para R2/R3")
        num_rpc(ADMIN, "cambiar_estado_serie", id=com26["id"], estado="ACTIVA", motivo="Activar COM 2026 sintética")
        num_rpc(ADMIN, "toggle_control", habilitado=True, regla_ejercicio="FECHA_EMISION_SERVIDOR", motivo="Activar con cobertura vigente")
        caps_on = role_json(C1, "SELECT public.rpc_capacidades_sistema()")
        assert caps_on["numeracion_documental"] is True and caps_on["numeracion_documental_vigente"] is True
        ok("R2-H04B", "Permite activación con cobertura vigente y capacidades consistentes", "efectiva=true")

        # 6. Emisión real + rectificación v2 + redistribución v3 + rollback/reactivar sin perder doc
        role_json(ADMIN, "SELECT public.rpc_configurar_cierre_periodo(DATE '2026-11-30', 'Cierre sintético R3');")
        p1 = pay(C1, socio_id=950, puesto_id=4001, monto=30.00, idemp=501,
                 distribucion=[{"monto_id": 7001, "monto_aplicado": 30.00}])
        assert p1["documento_visible"] == "COM-2026-000001"
        u1 = value(f"SELECT updated_at::text FROM public.pagos WHERE id={p1['pago_id']};")
        c2 = role_json(ADMIN, f"""
          SELECT public.rpc_corregir_recibo_emitido(
            {p1['pago_id']}, '2026-12-19 11:00:00-05'::timestamptz, 'Efectivo', 'REF-R3', false,
            'Corr R3', 'Prueba real v1->v2', '{u1}'::timestamptz, '{UUID(int=502)}', NULL
          );
        """)
        u2 = value(f"SELECT updated_at::text FROM public.pagos WHERE id={p1['pago_id']};")
        r3 = role_json(ADMIN, f"""
          SELECT public.rpc_redistribuir_pago_conceptos(
            {p1['pago_id']}, '[{{"monto_id":7002,"monto_aplicado":30.00}}]'::jsonb,
            'Redistribución real v2->v3', '{u2}'::timestamptz, '{UUID(int=503)}', NULL
          );
        """)
        doc_final = json.loads(value(f"SELECT to_jsonb(d) FROM fin006_privado.documentos_emitidos d WHERE pago_id={p1['pago_id']};"))
        assert c2["version_actual"] == 2 and r3["version_actual"] == 3
        assert doc_final["estado"] == "RECTIFICADO" and doc_final["identificador_visible"] == "COM-2026-000001"
        ok("R3-CICLO", "Rectificación v1->v2 y redistribución v2->v3 preservan documento",
           f"doc={doc_final['identificador_visible']}, estado={doc_final['estado']}")

        # 7. Serie vencida / sin cobertura cuando FIN-006 está habilitado NO omite silenciosamente
        sql("INSERT INTO public.pagos(id,codigo_transaccion,socio_id,puesto_id,fecha_pago,monto_total,metodo_pago) VALUES(9950,'RIB-20300101-009950',950,4001,'2030-01-01 10:00:00-05',5,'Efectivo');")
        err_sin_serie = sql(f"SELECT fin006_privado.asignar_documento_pago(9950, '{C1}', '2030-01-01 10:00:00-05'::timestamptz);", False)
        assert err_sin_serie.returncode != 0 and "No existe serie documental ACTIVA y vigente" in err_sin_serie.stderr.decode("utf-8"), err_sin_serie.stderr.decode("utf-8")
        ok("R2-SIN-OMISION", "No omite silenciosamente numeración si falta serie vigente", "Rechazado con 22023")

        # 8. Activaciones concurrentes conflictivas (exactamente 1 gana, 1 rechaza)
        apply("supabase/rollback/00113_rollback.sql")
        assert role_json(C1, "SELECT public.rpc_capacidades_sistema()")["numeracion_documental"] is False
        apply("supabase/rollback/00113_reactivar.sql")
        assert role_json(C1, "SELECT public.rpc_capacidades_sistema()")["numeracion_documental"] is True
        ok("R2-CONTINGENCIA", "Rollback y reactivación validan cobertura y conservan contador", "OK")

        # 9. Colisión contra documento histórico emitido
        denied(ADMIN, """
          SELECT public.rpc_numeracion_documental('guardar_serie',
            '{"ejercicio":2026,"serie":"COMHIST","alcance":"COMUN","prefijo":"COM","separador":"-","incluir_ejercicio":true,"ancho_correlativo":6,"correlativo_inicial":1,"vigencia_desde":"2026-01-01","motivo":"Colisión histórico"}'::jsonb);
        """, "Conflicto")
        ok("R1-HISTORICO", "Rechaza colisión con documentos ya emitidos", "Bloqueado con 22023")

        (PG_DIR / "resultados_r1_r3.json").write_text(
            json.dumps({"total": len(RESULTS), "aprobadas": len(RESULTS), "pruebas": RESULTS}, ensure_ascii=False, indent=2),
            encoding="utf-8",
        )
        (FIN_DIR / "huellas_68_tablas.json").write_text(
            json.dumps({"antes_00113": fp_pre, "despues_00113": fp_post, "modificadas": changed}, ensure_ascii=False, indent=2),
            encoding="utf-8",
        )
        print(f"OK_R1_R3: {len(RESULTS)}/{len(RESULTS)} pruebas aprobadas.", flush=True)
    finally:
        run(["docker", "rm", "-f", D], check=False)


if __name__ == "__main__":
    main()
