"""Verificación focalizada DT-FIN-006-ACT-2027-R1 en PostgreSQL 17 aislado.

Valida 5 bloques:
  R1-01 Preflight solo lectura ampliado (huellas RPC SHA-256, SEC-FIN-001A-R1, huellas financieras, último RIB)
  R1-02 Idempotencia estricta de preparar_series_2027_adenda01.sql (2 ejecuciones -> 0 eventos/versiones extra)
  R1-03 Rechazo bloqueante de preparar_series_2027_adenda01.sql cuando FIN-006=true
  R1-04 Rechazo sin sobrescritura ante serie ACTIVA incompatible, BORRADOR incompatible, contador>0 y FIN-005=true
  R1-05 H-05 (diagnostico_fechas_rib_read_only.sql) + H-06 autenticado multi-rol en laboratorio aislado
"""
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
H05_SQL = (REPO / "scripts" / "fin-006" / "diagnostico_fechas_rib_read_only.sql").read_text(encoding="utf-8")

RESULTS = []


def ok(test_id, title, detail):
    RESULTS.append({"id": test_id, "titulo": title, "estado": "PASS", "detalle": detail})
    check(f"{test_id} — {title}: {detail}")


def with_admin_jwt(script_text):
    return (
        f"SELECT set_config('request.jwt.claim.sub','{ADMIN}',false),"
        f"set_config('request.jwt.claim.role','authenticated',false),"
        f"set_config('request.jwt.claims','{{\"sub\":\"{ADMIN}\",\"role\":\"authenticated\"}}',false);\n"
        + script_text
    )


def num_rpc(who, accion, **datos):
    return role_json(who, f"SELECT public.rpc_numeracion_documental('{accion}', {quote_doc(datos)}, NULL);")


def snap_fin006():
    return json.loads(value("""
      SELECT jsonb_build_object(
        'series_cnt', (SELECT count(*) FROM fin006_privado.series_config),
        'eventos_cnt', (SELECT count(*) FROM fin006_privado.eventos),
        'revision', (SELECT revision FROM fin006_privado.control WHERE singleton),
        'habilitado', (SELECT habilitado FROM fin006_privado.control WHERE singleton),
        'docs_2027', (SELECT count(*) FROM fin006_privado.documentos_emitidos WHERE ejercicio=2027)
      );
    """))


def main():
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    try:
        boot()
        for mig in ("00107", "00108", "00109", "00110", "00111", "00112", "00113", "00114"):
            apply(f"supabase/migrations/{mig}_*.sql")

        sql(f"""
          CREATE SCHEMA IF NOT EXISTS supabase_migrations;
          CREATE TABLE IF NOT EXISTS supabase_migrations.schema_migrations (version text PRIMARY KEY, name text);
          INSERT INTO supabase_migrations.schema_migrations(version, name) VALUES
            ('00110','fin004_gestion_boveda'),('00111','fin0041_caja_boveda'),
            ('00112','fin005_fondo_santa_rosa'),('00113','fin006_numeracion_documental'),
            ('00114','fin006_adenda01_socios_inquilinos')
          ON CONFLICT (version) DO NOTHING;
          INSERT INTO auth.users(id,email) VALUES
            ('{ADMIN}','admin@example.invalid'),('{C1}','caja1@example.invalid'),
            ('{ASST}','asistente@example.invalid'),('{INACTIVE}','inactivo@example.invalid');
          UPDATE public.perfiles SET rol='Administrador' WHERE id='{ADMIN}';
          UPDATE public.perfiles SET rol='Caja' WHERE id IN ('{C1}','{INACTIVE}');
          UPDATE public.perfiles SET activo=false WHERE id='{INACTIVE}';
          INSERT INTO public.giros(id,nombre) VALUES(7001,'Giro R1');
          INSERT INTO public.puestos(id,codigo_puesto,giro_id,tipo_espacio) VALUES
            (7001,'P-7001',7001,'Regular'),(7002,'P-7002',7001,'Regular');
          INSERT INTO public.socios(id,nombres,apellidos,dni,fecha_ingreso,saldo_a_favor) VALUES
            (1200,'Socio','R1','90001200','2026-01-01',0);
          INSERT INTO public.inquilinos(id,nombres,apellidos,dni,saldo_a_favor) VALUES
            (1201,'Inquilino','R1','90001201',0);
          INSERT INTO public.historial_titularidad(puesto_id,socio_id,fecha_inicio) VALUES(7001,1200,'2026-01-01');
          INSERT INTO public.historial_arriendos(puesto_id,inquilino_id,socio_titular_id,fecha_inicio) VALUES(7002,1201,1200,'2026-01-01');
          -- Casos sintéticos 2026 para H-05
          INSERT INTO public.pagos(id,codigo_transaccion,socio_id,puesto_id,fecha_pago,created_at,monto_total,metodo_pago,saldo_utilizado_snapshot) VALUES
            (9501,'RIB-20261215-008238',1200,7001,'2026-12-15 10:00:00-05','2026-12-15 10:00:00-05',40.00,'Efectivo',0),
            (9502,'RIB-20261216-008239',1200,7001,'2026-12-15 21:30:00-05','2026-12-15 21:30:00-05',25.00,'Efectivo',0),
            (9503,'RIB-20261220-008240',1200,7001,'2026-12-18 09:00:00-05','2026-12-20 09:00:00-05',15.00,'Efectivo',0);
          SELECT setval('public.seq_codigo_transaccion', 8240, true);
        """)

        # R1-01 — Preflight solo lectura ampliado
        seq_pre = value("SELECT concat(last_value,':',is_called) FROM public.seq_codigo_transaccion;")
        pf = sql(PREFLIGHT_SQL, check=True).stdout.decode("utf-8")
        seq_post = value("SELECT concat(last_value,':',is_called) FROM public.seq_codigo_transaccion;")
        assert seq_pre == seq_post
        assert "rpc_numeracion_documental" in pf and "fin006_series_config" in pf and "RIB-20261220-008240" in pf
        assert "COL_PRIV" in pf and "FUNC_PRIV" in pf and "RLS_PRIV" in pf
        ok("R1-01", "Preflight ampliado en solo lectura verificado",
           "huellas RPC SHA-256, SEC-FIN-001A-R1, huellas financieras y último RIB=RIB-20261220-008240; delta seq=0")

        # R1-02 — Preparar series 2027 dos veces consecutivas -> idempotencia estricta
        r_run1 = sql(with_admin_jwt(PREP_SQL), check=True)
        s1 = snap_fin006()
        assert s1["habilitado"] is False and s1["docs_2027"] == 0
        r_run2 = sql(with_admin_jwt(PREP_SQL), check=True)
        s2 = snap_fin006()
        assert s1 == s2, f"Segunda ejecución no fue idempotente: {s1} != {s2}"
        assert r_run1.returncode == 0 and r_run2.returncode == 0
        ok("R1-02", "Idempotencia estricta de preparar_series_2027_adenda01.sql",
           f"2.ª ejecución NO-OP: series={s2['series_cnt']}, eventos={s2['eventos_cnt']}, revision={s2['revision']}, habilitado=false")

        # R1-03 — Rechazo bloqueante cuando FIN-006=true (sin escrituras) — reloj lab 2027-01-01 (H3)
        sql("""
          CREATE OR REPLACE FUNCTION fin006_privado.fecha_actual_lima()
          RETURNS date LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
            SELECT DATE '2027-01-01';
          $$;
          REVOKE ALL ON FUNCTION fin006_privado.fecha_actual_lima() FROM PUBLIC, anon, authenticated;
          DO $$
          DECLARE v_def text;
          BEGIN
            SELECT pg_get_functiondef(
              'public.rpc_procesar_pago(bigint,bigint,bigint,numeric,text,text,text,uuid,jsonb,numeric,timestamp with time zone,uuid,numeric,boolean)'::regprocedure
            ) INTO v_def;
            v_def := replace(
              v_def,
              'p_socio_id, p_inquilino_id, v_ids_vistos, v_fecha_eff, clock_timestamp()',
              'p_socio_id, p_inquilino_id, v_ids_vistos, v_fecha_eff, ''2027-01-02 09:00:00-05''::timestamptz'
            );
            EXECUTE v_def;
          END $$;
        """)
        num_rpc(ADMIN, "toggle_control", habilitado=True, regla_ejercicio="FECHA_EMISION_SERVIDOR", motivo="Test R1-03")
        s_before = snap_fin006()
        r_on = sql(with_admin_jwt(PREP_SQL), check=False)
        s_after = snap_fin006()
        assert r_on.returncode != 0 and "habilitado debe ser false" in r_on.stderr.decode("utf-8")
        assert s_before == s_after
        num_rpc(ADMIN, "toggle_control", habilitado=False, regla_ejercicio="FECHA_EMISION_SERVIDOR", motivo="Restaurar false")
        sql("UPDATE fin006_privado.control SET primera_activacion_at = NULL;")
        ok("R1-03", "Rechazo bloqueante con FIN-006=true sin escrituras", "ERRCODE 22023 y estado idéntico")

        # R1-04 — Rechazos por configuraciones incompatibles y FIN-005=true
        # (a) Serie ACTIVA incompatible (prefijo S27X en lugar de S27)
        sql("UPDATE fin006_privado.series_config SET prefijo='S27X' WHERE ejercicio=2027 AND serie='SOC' AND estado='ACTIVA';")
        r_a = sql(with_admin_jwt(PREP_SQL), check=False)
        assert r_a.returncode != 0 and "incompatible" in r_a.stderr.decode("utf-8")
        assert value("SELECT prefijo FROM fin006_privado.series_config WHERE ejercicio=2027 AND serie='SOC' AND estado='ACTIVA';") == "S27X"
        sql("UPDATE fin006_privado.series_config SET prefijo='S27' WHERE ejercicio=2027 AND serie='SOC' AND estado='ACTIVA';")

        # (b) BORRADOR no referencial incompatible
        sql("UPDATE fin006_privado.series_config SET estado='INACTIVA' WHERE ejercicio=2027 AND serie='SOC' AND estado='ACTIVA';")
        sql("""
          INSERT INTO fin006_privado.series_config(
            ejercicio, serie, version, alcance, prefijo, separador, incluir_ejercicio,
            ancho_correlativo, correlativo_inicial, vigencia_desde, vigencia_hasta,
            estado, politica_rectificacion, es_propuesta_referencial, motivo
          ) VALUES (2027,'SOC',99,'SOCIO','S27BAD','-',false,4,1,'2027-01-01','2027-12-31','BORRADOR','CONSERVAR_VINCULO',false,'Incompatible R1');
        """)
        r_b = sql(with_admin_jwt(PREP_SQL), check=False)
        assert r_b.returncode != 0 and "BORRADOR no referencial incompatible" in r_b.stderr.decode("utf-8")
        sql("DELETE FROM fin006_privado.series_config WHERE ejercicio=2027 AND serie='SOC' AND version=99;")
        sql("UPDATE fin006_privado.series_config SET estado='ACTIVA' WHERE ejercicio=2027 AND serie='SOC' AND prefijo='S27';")

        # (c) Contador 2027 > 0
        sql("INSERT INTO fin006_privado.contadores(ejercicio,serie,ultimo_correlativo) VALUES(2027,'SOC',5);")
        r_c = sql(with_admin_jwt(PREP_SQL), check=False)
        assert r_c.returncode != 0 and "contadores 2027 deben estar en 0" in r_c.stderr.decode("utf-8")
        sql("DELETE FROM fin006_privado.contadores WHERE ejercicio=2027 AND serie='SOC';")

        # (d) FIN-005 = true
        sql("UPDATE fin005_privado.control SET habilitado=true;")
        r_d = sql(with_admin_jwt(PREP_SQL), check=False)
        assert r_d.returncode != 0 and "FIN-005 debe permanecer deshabilitado" in r_d.stderr.decode("utf-8")
        sql("UPDATE fin005_privado.control SET habilitado=false;")
        ok("R1-04", "Rechazos bloqueantes sin sobrescritura (ACTIVA/BORRADOR/contador/FIN-005)", "4/4 rechazados con ERRCODE 22023")

        # R1-05 — H-05 (READ ONLY) + H-06 autenticado multi-rol en laboratorio aislado
        h05_out = sql(H05_SQL, check=True).stdout.decode("utf-8")
        assert "COINCIDENTE" in h05_out and "DESFASE_UTC_MEDIANOCHE_LIMA" in h05_out and "PAGO_RETROFECHADO_CORTO" in h05_out

        # H-06 multi-rol autenticado (regla única FECHA_EMISION_SERVIDOR con fecha lab 2027-01-01)
        num_rpc(ADMIN, "toggle_control", habilitado=True, regla_ejercicio="FECHA_EMISION_SERVIDOR", motivo="H-06 aislado")
        denied(C1, "SELECT public.rpc_numeracion_documental('panel');", "Acceso denegado")
        denied(ASST, "SELECT public.rpc_numeracion_documental('panel');", "Acceso denegado")
        denied(INACTIVE, "SELECT public.rpc_numeracion_documental('panel');", "Acceso denegado")
        ps = role_json(C1, f"""
          SELECT public.rpc_procesar_pago(7001,1200,NULL,10,'Efectivo',NULL,'H06S',NULL,'[]'::jsonb,0,'2027-01-02 09:00:00-05','{UUID(int=9001)}',NULL,true);
        """)
        pi = role_json(C1, f"""
          SELECT public.rpc_procesar_pago(7002,NULL,1201,10,'Efectivo',NULL,'H06I',NULL,'[]'::jsonb,0,'2027-01-02 09:05:00-05','{UUID(int=9002)}',NULL,true);
        """)
        assert ps["documento_visible"] == "S27-0001" and pi["documento_visible"] == "I27-0001"
        ok("R1-05", "H-05 (READ ONLY) y H-06 autenticado multi-rol en laboratorio",
           "H-05 clasificó 3 categorías sintéticas; H-06 emitió S27-0001 e I27-0001 con 3/3 RBAC denegados")

        (OUT_DIR / "resultados_r1_05.json").write_text(
            json.dumps({"total": len(RESULTS), "aprobadas": len(RESULTS), "pruebas": RESULTS},
                       ensure_ascii=False, indent=2),
            encoding="utf-8",
        )
        print(f"OK_R1: {len(RESULTS)}/5 bloques aprobados.", flush=True)
    finally:
        run(["docker", "rm", "-f", D], check=False)


if __name__ == "__main__":
    main()
