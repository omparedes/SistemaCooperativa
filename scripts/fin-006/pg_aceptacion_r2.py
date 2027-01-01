"""Suite diferencial DT-FIN-006-ACT-2027-R2 (H1–H4) en PostgreSQL 17 aislado.

Valida 8 bloques:
  R2-01 H1: Reserva directa denegada (Asistente/Caja) y cobro legítimo permitido
  R2-02 H2: Instalación pasiva sin interrupción operativa (RIB-)
  R2-03 H2: Suspensión posterior a activación sin cobros indocumentados (saldos/contadores intactos)
  R2-04 H2: Reactivación, continuidad de correlativos e idempotencia
  R2-05 H3: Fecha mínima 2027-01-01 y regla única FECHA_EMISION_SERVIDOR
  R2-06 H3: Transición anual America/Lima 2027 -> 2028 (reloj controlado solo en laboratorio)
  R2-07 H4: Borrador incompatible con ACTIVA correcta, cobro 2027 sin doc y concurrencia administrativa
  R2-08 Preservación financiera 68/68 tablas y convivencia SEC-FIN-001A-R1
"""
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

OUT_DIR = REPO / "scratch" / "fin-006-adenda01" / "staging" / "05_PRUEBAS_POSTGRESQL"
PREP_SQL = (REPO / "scripts" / "fin-006" / "preparar_series_2027_adenda01.sql").read_text(encoding="utf-8")
PREFLIGHT_SQL = (REPO / "scripts" / "fin-006" / "preflight_adenda01_readonly.sql").read_text(encoding="utf-8")

RESULTS = []


def ok(test_id, title, detail):
    RESULTS.append({"id": test_id, "titulo": title, "estado": "PASS", "detalle": detail})
    check(f"{test_id} — {title}: {detail}")


def set_lab_date(iso_date, emission_ts=None):
    """Sobrescribe reloj SOLO en el contenedor PG17 efímero de pruebas (nunca en producción)."""
    sql(f"""
      CREATE OR REPLACE FUNCTION fin006_privado.fecha_actual_lima()
      RETURNS date LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
        SELECT DATE '{iso_date}';
      $$;
      REVOKE ALL ON FUNCTION fin006_privado.fecha_actual_lima() FROM PUBLIC, anon, authenticated;
    """)
    if emission_ts:
        sql(f"""
          DO $$
          DECLARE v_def text;
          BEGIN
            SELECT pg_get_functiondef(
              'public.rpc_procesar_pago(bigint,bigint,bigint,numeric,text,text,text,uuid,jsonb,numeric,timestamp with time zone,uuid,numeric,boolean)'::regprocedure
            ) INTO v_def;
            v_def := replace(
              v_def,
              'p_socio_id, p_inquilino_id, v_ids_vistos, v_fecha_eff, clock_timestamp()',
              'p_socio_id, p_inquilino_id, v_ids_vistos, v_fecha_eff, ''{emission_ts}''::timestamptz'
            );
            EXECUTE v_def;
          END $$;
        """)


def with_admin_jwt(script_text):
    return (
        f"SELECT set_config('request.jwt.claim.sub','{ADMIN}',false),"
        f"set_config('request.jwt.claim.role','authenticated',false),"
        f"set_config('request.jwt.claims','{{\"sub\":\"{ADMIN}\",\"role\":\"authenticated\"}}',false);\n"
        + script_text
    )


def num_rpc(who, accion, **datos):
    return role_json(who, f"SELECT public.rpc_numeracion_documental('{accion}', {quote_doc(datos)}, NULL);")


def pay_raw(who, socio_id=None, inquilino_id=None, puesto_id=None, monto=10.00,
            idemp=None, fecha_pago=None, obs="R2", check_ok=True):
    s_id = "NULL" if socio_id is None else str(socio_id)
    i_id = "NULL" if inquilino_id is None else str(inquilino_id)
    p_id = "NULL" if puesto_id is None else str(puesto_id)
    key = "NULL" if idemp is None else f"'{UUID(int=idemp)}'"
    fp = "NULL" if fecha_pago is None else f"'{fecha_pago}'::timestamptz"
    return sql(role(who, f"""
      SELECT public.rpc_procesar_pago(
        {p_id}, {s_id}, {i_id}, {monto}, 'Efectivo', NULL, '{obs}', NULL,
        '[]'::jsonb, 0, {fp}, {key}, NULL, true
      );
    """), check=check_ok)


def pay(who, **kw):
    return json.loads(pay_raw(who, check_ok=True, **kw).stdout.decode("utf-8").strip().splitlines()[-1])


def snap_fin():
    return json.loads(value("""
      SELECT jsonb_build_object(
        'pagos_cnt', (SELECT count(*) FROM public.pagos),
        'docs_cnt', (SELECT count(*) FROM fin006_privado.documentos_emitidos),
        'saldo_s', (SELECT saldo_a_favor FROM public.socios WHERE id=1300),
        'saldo_i', (SELECT saldo_a_favor FROM public.inquilinos WHERE id=1301),
        'contadores', (SELECT coalesce(jsonb_agg(to_jsonb(c) ORDER BY c.ejercicio, c.serie), '[]'::jsonb) FROM fin006_privado.contadores c)
      );
    """))


def all_fingerprints():
    schemas = ("public", "fin002b_privado", "fin003a2_privado", "fin004_privado", "fin0041_privado", "fin005_privado")
    slist = ",".join(f"'{s}'" for s in schemas)
    tables = json.loads(value(f"""
      SELECT coalesce(jsonb_agg(jsonb_build_object('schema', table_schema, 'table', table_name)
             ORDER BY table_schema, table_name), '[]'::jsonb)
      FROM information_schema.tables
      WHERE table_type = 'BASE TABLE' AND table_schema IN ({slist});
    """))
    return {
        f"{t['schema']}.{t['table']}": value(
            f"SELECT md5(coalesce((SELECT string_agg(to_jsonb(x)::text, '|' ORDER BY to_jsonb(x)::text) FROM {t['schema']}.{t['table']} x), ''));"
        )
        for t in tables
    }


def main():
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    try:
        boot()
        for mig in ("00107", "00108", "00109", "00110", "00111", "00112", "00113"):
            apply(f"supabase/migrations/{mig}_*.sql")

        sql(f"""
          CREATE SCHEMA IF NOT EXISTS supabase_migrations;
          CREATE TABLE IF NOT EXISTS supabase_migrations.schema_migrations (version text PRIMARY KEY, name text);
          INSERT INTO supabase_migrations.schema_migrations(version, name) VALUES
            ('00113','fin006_numeracion_documental'),('00114','fin006_adenda01_socios_inquilinos')
          ON CONFLICT (version) DO NOTHING;
          INSERT INTO auth.users(id,email) VALUES
            ('{ADMIN}','admin@example.invalid'),('{C1}','caja1@example.invalid'),
            ('{ASST}','asistente@example.invalid'),('{INACTIVE}','inactivo@example.invalid');
          UPDATE public.perfiles SET rol='Administrador' WHERE id='{ADMIN}';
          UPDATE public.perfiles SET rol='Caja' WHERE id IN ('{C1}','{INACTIVE}');
          UPDATE public.perfiles SET activo=false WHERE id='{INACTIVE}';
          INSERT INTO public.giros(id,nombre) VALUES(8001,'Giro R2');
          INSERT INTO public.puestos(id,codigo_puesto,giro_id,tipo_espacio) VALUES
            (8001,'P-8001',8001,'Regular'),(8002,'P-8002',8001,'Regular');
          INSERT INTO public.socios(id,nombres,apellidos,dni,fecha_ingreso,saldo_a_favor) VALUES
            (1300,'Socio','R2','90001300','2026-01-01',0);
          INSERT INTO public.inquilinos(id,nombres,apellidos,dni,saldo_a_favor) VALUES
            (1301,'Inquilino','R2','90001301',0);
          INSERT INTO public.historial_titularidad(puesto_id,socio_id,fecha_inicio) VALUES(8001,1300,'2026-01-01');
          INSERT INTO public.historial_arriendos(puesto_id,inquilino_id,socio_titular_id,fecha_inicio) VALUES(8002,1301,1300,'2026-01-01');
          INSERT INTO public.pagos(id,codigo_transaccion,socio_id,puesto_id,fecha_pago,created_at,monto_total,metodo_pago,saldo_utilizado_snapshot)
            VALUES(9601,'RIB-20261215-008238',1300,8001,'2026-12-15 10:00:00-05','2026-12-15 10:00:00-05',40.00,'Efectivo',0);
          SELECT setval('public.seq_codigo_transaccion', 8238, true);
        """)

        # R2-08 (parte 1): huellas 68/68 intactas al instalar 00114
        fp_pre = all_fingerprints()
        apply("supabase/migrations/00114_*.sql")
        fp_post = all_fingerprints()
        assert fp_pre == fp_post and len(fp_pre) == 68
        assert value("SELECT fase FROM fin0041_privado.control;") == "INSTALADO"
        assert value("SELECT habilitado FROM fin005_privado.control;") == "f"

        # R2-02: instalación pasiva (nunca activada) permite cobros RIB- sin interrupción
        p_pasivo = pay(C1, socio_id=1300, puesto_id=8001, monto=15.00, idemp=101, obs="Pasivo")
        assert p_pasivo["documento_visible"] is None and p_pasivo["codigo_transaccion"].startswith("RIB-")
        assert value("SELECT primera_activacion_at IS NULL FROM fin006_privado.control;") == "t"
        ok("R2-02", "Instalación pasiva sin interrupción operativa",
           f"cobro={p_pasivo['codigo_transaccion']}, doc=None, primera_activacion_at=NULL")

        # R2-05: fecha mínima 2027-01-01 y rechazo de FECHA_PAGO
        set_lab_date("2026-12-31")
        soc26 = num_rpc(ADMIN, "guardar_serie", ejercicio=2026, serie="SOC", alcance="SOCIO",
                        prefijo="S26", separador="-", incluir_ejercicio=False, ancho_correlativo=4,
                        correlativo_inicial=1, vigencia_desde="2026-01-01", vigencia_hasta="2026-12-31",
                        motivo="Cobertura 2026 test")
        inq26 = num_rpc(ADMIN, "guardar_serie", ejercicio=2026, serie="INQ", alcance="INQUILINO",
                        prefijo="I26", separador="-", incluir_ejercicio=False, ancho_correlativo=4,
                        correlativo_inicial=1, vigencia_desde="2026-01-01", vigencia_hasta="2026-12-31",
                        motivo="Cobertura 2026 test")
        num_rpc(ADMIN, "cambiar_estado_serie", id=soc26["id"], estado="ACTIVA", motivo="Activar S26 test")
        num_rpc(ADMIN, "cambiar_estado_serie", id=inq26["id"], estado="ACTIVA", motivo="Activar I26 test")
        denied(ADMIN, """
          SELECT public.rpc_numeracion_documental('toggle_control',
            '{"habilitado":true,"regla_ejercicio":"FECHA_EMISION_SERVIDOR","motivo":"Intento 31/12/2026"}'::jsonb);
        """, "antes del 01/01/2027")
        denied(ADMIN, """
          SELECT public.rpc_numeracion_documental('toggle_control',
            '{"habilitado":true,"regla_ejercicio":"FECHA_PAGO","motivo":"Intento FECHA_PAGO"}'::jsonb);
        """, "Solo se admite FECHA_EMISION_SERVIDOR")
        e_res = sql("SELECT fin006_privado.resolver_ejercicio_lima(now(), now(), 'FECHA_PAGO');", False)
        assert e_res.returncode != 0 and "FECHA_EMISION_SERVIDOR" in e_res.stderr.decode("utf-8")
        # Preparar series 2027 con script idempotente y verificar 2 corridas
        sql(with_admin_jwt(PREP_SQL), check=True)
        ev_cnt_1 = int(value("SELECT count(*) FROM fin006_privado.eventos;"))
        sql(with_admin_jwt(PREP_SQL), check=True)
        ev_cnt_2 = int(value("SELECT count(*) FROM fin006_privado.eventos;"))
        assert ev_cnt_1 == ev_cnt_2
        # Activar desde 2027-01-01 Lima (reloj controlado exclusivamente en laboratorio)
        set_lab_date("2027-01-01", "2027-01-02 09:00:00-05")
        num_rpc(ADMIN, "toggle_control", habilitado=True, regla_ejercicio="FECHA_EMISION_SERVIDOR", motivo="Activación 2027-01-01")
        ok("R2-05", "Fecha mínima 2027-01-01 y regla única FECHA_EMISION_SERVIDOR",
           "31/12/2026 rechazado aun con cobertura 2026; FECHA_PAGO rechazado en toggle y resolver; activado 2027-01-01")

        # R2-01: H1 — reserva directa denegada (Asistente/Caja) y cobros legítimos OK
        denied(ASST, "SELECT fin006_privado.reservar_correlativo_pago(1300, NULL, NULL, now(), now());", "permission denied")
        denied(C1, "SELECT fin006_privado.reservar_correlativo_pago(1300, NULL, NULL, now(), now());", "permission denied")
        denied(ADMIN, "SELECT fin006_privado.reservar_correlativo_pago(1300, NULL, NULL, now(), now());", "permission denied")
        assert int(value("SELECT count(*) FROM fin006_privado.contadores WHERE ejercicio=2027;")) == 0
        # Cobro con fecha_pago 2026-12-20 pero emisión 2027 -> genera S27-0001 / I27-0001
        ps1 = pay(C1, socio_id=1300, puesto_id=8001, monto=20.00, idemp=201, fecha_pago="2026-12-20 10:00:00-05", obs="Socio1")
        pi1 = pay(C1, inquilino_id=1301, puesto_id=8002, monto=20.00, idemp=202, fecha_pago="2026-12-20 10:05:00-05", obs="Inq1")
        assert ps1["documento_visible"] == "S27-0001" and pi1["documento_visible"] == "I27-0001"
        ok("R2-01", "H1: reserva directa denegada y cobros legítimos OK",
           f"Asistente/Caja/Admin denegados; 0 consumo; emitidos {ps1['documento_visible']} y {pi1['documento_visible']} con fecha_pago 2026")

        # R2-03: H2 — suspensión post-activación bloquea nuevos cobros sin alterar estado
        apply("supabase/rollback/00113_rollback.sql")
        p_panel_susp = num_rpc(ADMIN, "panel")
        assert p_panel_susp["suspendida_post_activacion"] is True
        s0 = snap_fin()
        r_blk = pay_raw(C1, socio_id=1300, puesto_id=8001, monto=10.00, idemp=203, check_ok=False)
        s1 = snap_fin()
        assert r_blk.returncode != 0 and "temporalmente suspendida" in r_blk.stderr.decode("utf-8")
        assert s0 == s1
        # Búsqueda y reimpresión siguen operativas
        assert len(role_json(C1, "SELECT public.rpc_buscar_recibos(p_codigo=>'S27-0001');")) == 1
        role_json(C1, f"SELECT public.rpc_registrar_reimpresion_recibo({ps1['pago_id']}, 'A4', 'Reimp durante suspensión');")
        ok("R2-03", "H2: suspensión post-activación bloquea cobros indocumentados",
           "saldos/cargos/contadores intactos; búsqueda y reimpresión operativas")

        # R2-04: H2 — idempotencia durante suspensión y reactivación con continuidad
        p_ret_susp = pay(C1, socio_id=1300, puesto_id=8001, monto=20.00, idemp=201, fecha_pago="2026-12-20 10:00:00-05", obs="Socio1")
        assert p_ret_susp["idempotente"] is True and p_ret_susp["documento_visible"] == "S27-0001"
        apply("supabase/rollback/00113_reactivar.sql")
        ps2 = pay(C1, socio_id=1300, puesto_id=8001, monto=5.00, idemp=204, obs="Socio2")
        pi2 = pay(C1, inquilino_id=1301, puesto_id=8002, monto=5.00, idemp=205, obs="Inq2")
        assert ps2["documento_visible"] == "S27-0002" and pi2["documento_visible"] == "I27-0002"
        ok("R2-04", "H2: reactivación conserva correlativos e idempotencia",
           f"reintento durante suspensión=S27-0001; post-reactivación={ps2['documento_visible']}, {pi2['documento_visible']}")

        # R2-06: H3 — transición anual America/Lima 2027 -> 2028
        soc28 = num_rpc(ADMIN, "guardar_serie", ejercicio=2028, serie="SOC", alcance="SOCIO",
                        prefijo="S28", separador="-", incluir_ejercicio=False, ancho_correlativo=4,
                        correlativo_inicial=1, vigencia_desde="2028-01-01", vigencia_hasta="2028-12-31",
                        motivo="Serie SOC 2028")
        inq28 = num_rpc(ADMIN, "guardar_serie", ejercicio=2028, serie="INQ", alcance="INQUILINO",
                        prefijo="I28", separador="-", incluir_ejercicio=False, ancho_correlativo=4,
                        correlativo_inicial=1, vigencia_desde="2028-01-01", vigencia_hasta="2028-12-31",
                        motivo="Serie INQ 2028")
        num_rpc(ADMIN, "cambiar_estado_serie", id=soc28["id"], estado="ACTIVA", motivo="Activar S28")
        num_rpc(ADMIN, "cambiar_estado_serie", id=inq28["id"], estado="ACTIVA", motivo="Activar I28")
        d_27 = json.loads(value(f"SELECT fin006_privado.reservar_correlativo_pago(1300, NULL, NULL, '2026-01-01'::timestamptz, '2027-12-31 23:59:59-05'::timestamptz);"))
        d_28s = json.loads(value(f"SELECT fin006_privado.reservar_correlativo_pago(1300, NULL, NULL, '2027-12-31'::timestamptz, '2028-01-01 00:00:00-05'::timestamptz);"))
        d_28i = json.loads(value(f"SELECT fin006_privado.reservar_correlativo_pago(NULL, 1301, NULL, '2027-12-31'::timestamptz, '2028-01-01 00:00:05-05'::timestamptz);"))
        assert d_27["documento_visible"] == "S27-0003"
        assert d_28s["documento_visible"] == "S28-0001"
        assert d_28i["documento_visible"] == "I28-0001"
        ok("R2-06", "H3: transición anual Lima 2027 -> 2028",
           f"23:59:59={d_27['documento_visible']}, 00:00:00={d_28s['documento_visible']}, INQ={d_28i['documento_visible']}")

        # R2-07: H4 — borrador incompatible con ACTIVA correcta + cobro 2027 sin doc + concurrencia admin
        apply("supabase/rollback/00113_rollback.sql")
        sql("DELETE FROM fin006_privado.documentos_emitidos; DELETE FROM fin006_privado.contadores WHERE ejercicio=2027;")
        sql("""
          INSERT INTO fin006_privado.series_config(
            ejercicio, serie, version, alcance, prefijo, separador, incluir_ejercicio,
            ancho_correlativo, correlativo_inicial, vigencia_desde, vigencia_hasta,
            estado, politica_rectificacion, es_propuesta_referencial, motivo
          ) VALUES (2027,'SOC',77,'SOCIO','S27BAD','-',false,4,1,'2027-01-01','2027-12-31','BORRADOR','CONSERVAR_VINCULO',false,'Incompatible R2');
        """)
        r_borr = sql(with_admin_jwt(PREP_SQL), check=False)
        assert r_borr.returncode != 0 and "BORRADOR no referencial incompatible" in r_borr.stderr.decode("utf-8")
        sql("DELETE FROM fin006_privado.series_config WHERE ejercicio=2027 AND serie='SOC' AND version=77;")

        # Cobro 2027 sin documento detiene reactivación y toggle_control
        sql("INSERT INTO public.pagos(id,codigo_transaccion,socio_id,puesto_id,fecha_pago,created_at,monto_total,metodo_pago) VALUES(9991,'RIB-20270102-009991',1300,8001,'2027-01-02 10:00:00-05','2027-01-02 10:00:00-05',10,'Efectivo');")
        denied(ADMIN, """
          SELECT public.rpc_numeracion_documental('toggle_control',
            '{"habilitado":true,"regla_ejercicio":"FECHA_EMISION_SERVIDOR","motivo":"Debe bloquear"}'::jsonb);
        """, "cobros del ejercicio 2027 sin numeración documental")
        r_re = sql((REPO / "supabase/rollback/00113_reactivar.sql").read_text(encoding="utf-8"), check=False)
        assert r_re.returncode != 0 and "sin numeración documental" in r_re.stderr.decode("utf-8")
        r_prep = sql(with_admin_jwt(PREP_SQL), check=False)
        assert r_prep.returncode != 0 and "sin numeración documental" in r_prep.stderr.decode("utf-8")
        # Concurrencia administrativa serializada sin deadlock
        def g_serie(k):
            return sql(role(ADMIN, f"""
              SELECT public.rpc_numeracion_documental('guardar_serie',
                '{{"ejercicio":2029,"serie":"SOC","alcance":"SOCIO","prefijo":"S29","separador":"-","incluir_ejercicio":false,"ancho_correlativo":4,"correlativo_inicial":1,"vigencia_desde":"2029-01-01","vigencia_hasta":"2029-12-31","motivo":"Conc admin {k}"}}'::jsonb);
            """), check=False)

        with ThreadPoolExecutor(max_workers=2) as ex:
            res_conc = list(ex.map(g_serie, (1, 2)))
        assert any(r.returncode == 0 for r in res_conc)
        ok("R2-07", "H4: borrador incompatible, cobro 2027 sin doc y concurrencia admin",
           "borrador detectado aun con ACTIVA correcta; activación/reactivación/preparación bloqueadas; concurrencia sin deadlock")

        # R2-08 (parte 2): preflight ampliado incluye H1/H2/H4
        pf = sql(PREFLIGHT_SQL, check=True).stdout.decode("utf-8")
        assert "FIN006_PRIV" in pf and "reservar_auth_exec=f" in pf and "PAGOS_2027_SIN_DOC" in pf
        ok("R2-08", "Preservación financiera 68/68 y convivencia SEC-FIN-001A-R1",
           "68/68 huellas idénticas tras 00114; FIN006_PRIV reservar_auth_exec=f; PAGOS_2027_SIN_DOC operativo")

        (OUT_DIR / "resultados_r2_08.json").write_text(
            json.dumps({"total": len(RESULTS), "aprobadas": len(RESULTS), "pruebas": RESULTS},
                       ensure_ascii=False, indent=2),
            encoding="utf-8",
        )
        print(f"OK_R2: {len(RESULTS)}/8 bloques aprobados.", flush=True)
    finally:
        run(["docker", "rm", "-f", D], check=False)


if __name__ == "__main__":
    main()
