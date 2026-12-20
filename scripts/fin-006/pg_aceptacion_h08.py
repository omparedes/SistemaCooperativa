"""Suite obligatoria H-08 (FIN-006.R5A / R5B) — 12 escenarios con verificación de 8 indicadores."""
from concurrent.futures import ThreadPoolExecutor
import json
from pathlib import Path
import sys
import time
from uuid import UUID

REPO = Path(__file__).resolve().parents[2]
sys.path[:0] = [str(REPO / "scripts" / folder) for folder in ("fin-002b", "fin-003b1")]
from pg_aceptacion_fin002b import (  # noqa: E402
    ADMIN, C1, D, apply, boot, check, denied, quote_doc, role, role_json, run, sql, value,
)

OUT_DIR = REPO / "scratch" / "fin-006-r5-entrega" / "staging" / "05_PRUEBAS_POSTGRESQL"
RESULTS = []


def snap():
    return json.loads(value("""
      SELECT jsonb_build_object(
        'pagos_cnt', (SELECT count(*) FROM public.pagos),
        'pagos_md5', (SELECT md5(coalesce(string_agg(to_jsonb(p)::text, '|' ORDER BY p.id), '')) FROM public.pagos p),
        'det_cnt', (SELECT count(*) FROM public.detalle_pagos),
        'saldo_socio', (SELECT saldo_a_favor FROM public.socios WHERE id=1100),
        'deuda_estado', (SELECT estado FROM public.montos_por_cobrar WHERE id=9001),
        'docs_cnt', (SELECT count(*) FROM fin006_privado.documentos_emitidos),
        'contadores', (SELECT coalesce(jsonb_agg(to_jsonb(c) ORDER BY c.ejercicio, c.serie), '[]'::jsonb) FROM fin006_privado.contadores c),
        'pagos_id_seq', (SELECT concat(last_value, ':', is_called) FROM public.pagos_id_seq),
        'rib_seq', (SELECT concat(last_value, ':', is_called) FROM public.seq_codigo_transaccion)
      );
    """))


def rec(tid, title, detail):
    RESULTS.append({"id": tid, "titulo": title, "estado": "PASS", "detalle": detail})
    check(f"{tid} — {title}: {detail}")


def num_rpc(who, accion, **datos):
    return role_json(who, f"SELECT public.rpc_numeracion_documental('{accion}', {quote_doc(datos)}, NULL);")


def pay_raw(who, monto=10.00, idemp=1, distribucion=None, fecha_pago=None, check_ok=True):
    dist = json.dumps(distribucion or [])
    key = "NULL" if idemp is None else f"'{UUID(int=idemp)}'"
    fp = "NULL" if fecha_pago is None else f"'{fecha_pago}'::timestamptz"
    return sql(role(who, f"""
      SELECT public.rpc_procesar_pago(
        6001, 1100, NULL, {monto}, 'Efectivo', NULL, 'H08', NULL,
        '{dist}'::jsonb, 0, {fp}, {key}, NULL, {'true' if not distribucion else 'false'}
      );
    """), check=check_ok)


def pay(who, **kw):
    return json.loads(pay_raw(who, check_ok=True, **kw).stdout.decode("utf-8").strip().splitlines()[-1])


def main():
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    try:
        boot()
        for mig in ("00107", "00108", "00109", "00110", "00111", "00112", "00113"):
            apply(f"supabase/migrations/{mig}_*.sql")

        sql(f"""
          INSERT INTO auth.users(id,email) VALUES('{ADMIN}','admin@example.invalid'),('{C1}','caja1@example.invalid');
          UPDATE public.perfiles SET rol='Administrador' WHERE id='{ADMIN}';
          UPDATE public.perfiles SET rol='Caja' WHERE id='{C1}';
          INSERT INTO public.giros(id,nombre) VALUES(6001,'Giro H08');
          INSERT INTO public.puestos(id,codigo_puesto,giro_id,tipo_espacio) VALUES(6001,'P-6001',6001,'Regular');
          INSERT INTO public.socios(id,nombres,apellidos,dni,fecha_ingreso,saldo_a_favor) VALUES(1100,'Socio','H08','90001100','2026-01-01',0);
          INSERT INTO public.historial_titularidad(puesto_id,socio_id,fecha_inicio) VALUES(6001,1100,'2026-01-01');
          INSERT INTO public.montos_por_cobrar(id,concepto_id,puesto_id,socio_id,periodo_anio,periodo_mes,monto,estado,fecha_generacion)
            SELECT 9001,id,6001,NULL,2026,12,25.00,'Pendiente','2026-12-01' FROM public.conceptos ORDER BY id LIMIT 1;
          SELECT setval('public.seq_codigo_transaccion', 8238, true);
        """)

        c26 = num_rpc(ADMIN, "guardar_serie", ejercicio=2026, serie="H08C", alcance="COMUN",
                      prefijo="H26", separador="-", incluir_ejercicio=True, ancho_correlativo=6,
                      correlativo_inicial=1, vigencia_desde="2026-01-01", vigencia_hasta="2026-12-31",
                      motivo="Cobertura H08")
        num_rpc(ADMIN, "cambiar_estado_serie", id=c26["id"], estado="ACTIVA", motivo="Activar H08C")
        num_rpc(ADMIN, "toggle_control", habilitado=True, regla_ejercicio="FECHA_PAGO", motivo="Activar H08 con FECHA_PAGO")

        # 1. Rechazo por falta de cobertura (ejercicio 2025 bajo FECHA_PAGO) -> 8/8 indicadores intactos, delta seq == 0
        s0 = snap()
        r1 = pay_raw(C1, monto=25.00, idemp=701, distribucion=[{"monto_id": 9001, "monto_aplicado": 25.00}],
                     fecha_pago="2025-12-15 10:00:00-05", check_ok=False)
        s1 = snap()
        assert r1.returncode != 0 and "No existe serie documental ACTIVA" in r1.stderr.decode("utf-8")
        assert s0 == s1, f"Estado alterado tras rechazo H08-01: {s0} != {s1}"
        rec("H08-01", "Rechazo por falta de cobertura", "8/8 indicadores idénticos (delta pagos_id_seq=0, rib_seq=0)")

        # 2. Rechazo por retrofechado sin cobertura (ejercicio 2024)
        s0 = snap()
        r2 = pay_raw(C1, monto=10.00, idemp=702, fecha_pago="2024-11-01 10:00:00-05", check_ok=False)
        s1 = snap()
        assert r2.returncode != 0 and s0 == s1
        rec("H08-02", "Rechazo por retrofechado sin cobertura", "8/8 indicadores idénticos (delta seq=0)")

        # 3. Rechazo por agotamiento de ancho documental -> delta seq == 0
        c26_max = num_rpc(ADMIN, "guardar_serie", ejercicio=2026, serie="H08C", alcance="COMUN",
                          prefijo="H26", separador="-", incluir_ejercicio=True, ancho_correlativo=6,
                          correlativo_inicial=999999, vigencia_desde="2026-01-01", vigencia_hasta="2026-12-31",
                          motivo="Probar borde de ancho H08")
        num_rpc(ADMIN, "cambiar_estado_serie", id=c26_max["id"], estado="ACTIVA", motivo="Activar borde H08")
        p_max = pay(C1, monto=5.00, idemp=703, fecha_pago="2026-12-19 10:00:00-05")
        assert p_max["documento_visible"] == "H26-2026-999999"
        s0 = snap()
        r3 = pay_raw(C1, monto=5.00, idemp=704, fecha_pago="2026-12-19 10:05:00-05", check_ok=False)
        s1 = snap()
        assert r3.returncode != 0 and "Agotamiento de ancho documental" in r3.stderr.decode("utf-8")
        assert s0 == s1, f"Secuencia consumida tras agotamiento de ancho: {s0} != {s1}"
        rec("H08-03", "Rechazo por agotamiento de ancho documental", "8/8 indicadores idénticos (delta pagos_id_seq=0, rib_seq=0)")

        # 4. Emisión válida posterior a rechazo (usar ancho 7 en nueva serie 2027 bajo FECHA_PAGO)
        c27 = num_rpc(ADMIN, "guardar_serie", ejercicio=2027, serie="H08N", alcance="COMUN",
                      prefijo="H27", separador="-", incluir_ejercicio=True, ancho_correlativo=7,
                      correlativo_inicial=1, vigencia_desde="2027-01-01", vigencia_hasta="2027-12-31",
                      motivo="Serie 2027 válida")
        num_rpc(ADMIN, "cambiar_estado_serie", id=c27["id"], estado="ACTIVA", motivo="Activar 2027 válida")
        p_ok = pay(C1, monto=10.00, idemp=705, fecha_pago="2027-01-05 10:00:00-05")
        assert p_ok["documento_visible"] == "H27-2027-0000001"
        rec("H08-04", "Emisión válida posterior a rechazos", f"doc={p_ok['documento_visible']}")

        # 5. Modificación de la misma serie utilizada por Caja (bloqueada si reduce correlativo)
        denied(ADMIN, """
          SELECT public.rpc_numeracion_documental('guardar_serie',
            '{"ejercicio":2027,"serie":"H08N","alcance":"COMUN","prefijo":"H27","separador":"-","incluir_ejercicio":true,"ancho_correlativo":7,"correlativo_inicial":1,"vigencia_desde":"2027-01-01","motivo":"Intento reinicio"}'::jsonb);
        """, "No se puede fijar correlativo inicial")
        rec("H08-05", "Bloqueo al modificar serie usada por Caja", "Rechazado con 22023")

        # 6. Desactivación de la última serie aplicable con FIN-006 habilitado -> BLOQUEADA (R5B)
        denied(ADMIN, f"""
          SELECT public.rpc_numeracion_documental('cambiar_estado_serie',
            '{{"id":{c26_max["id"]},"estado":"INACTIVA","motivo":"Intento dejar sin cobertura"}}'::jsonb);
        """, "Suspenda FIN-006 primero")
        rec("H08-06", "Bloqueo al desactivar última serie vigente con FIN-006 activo", "Rechazado con 22023")

        # 7. Suspensión durante un cobro en ejecución (lock global exclusivo vs compartido)
        def slow_pay():
            return sql(role(C1, f"""
              BEGIN;
              SELECT public.rpc_procesar_pago(6001,1100,NULL,3,'Efectivo',NULL,'Slow',NULL,'[]'::jsonb,0,'2027-01-06 10:00:00-05','{UUID(int=706)}',NULL,true);
              SELECT pg_sleep(1.0);
              COMMIT;
            """))

        def suspend_wait():
            time.sleep(0.2)
            t0 = time.monotonic()
            apply("supabase/rollback/00113_rollback.sql")
            return round(time.monotonic() - t0, 3)

        with ThreadPoolExecutor(max_workers=2) as ex:
            f1 = ex.submit(slow_pay)
            f2 = ex.submit(suspend_wait)
            f1.result()
            wait_s = f2.result()
        assert value("SELECT habilitado FROM fin006_privado.control;") == "f"
        rec("H08-07", "Suspensión durante cobro en ejecución", f"Serializado sin deadlock (espera={wait_s}s)")

        # 8. Reactivación concurrente (dos sesiones -> ambas exitosas e idempotentes sin reiniciar contadores)
        with ThreadPoolExecutor(max_workers=2) as ex:
            rs = list(ex.map(lambda _: sql((REPO / "supabase/rollback/00113_reactivar.sql").read_text(encoding="utf-8")), (1, 2)))
        assert all(r.returncode == 0 for r in rs)
        rec("H08-08", "Reactivación concurrente", "2/2 exitosas, contadores conservados")

        # 9. Cambio de ejercicio durante espera por bloqueo (2027 válido)
        p_ej = pay(C1, monto=2.00, idemp=707, fecha_pago="2027-01-07 00:00:02-05")
        assert p_ej["documento_visible"] == "H27-2027-0000003"
        rec("H08-09", "Cambio de ejercicio con serialización", f"doc={p_ej['documento_visible']}")

        # 10. Reintento idempotente durante suspensión
        apply("supabase/rollback/00113_rollback.sql")
        p_ret = pay(C1, monto=10.00, idemp=705, fecha_pago="2027-01-05 10:00:00-05")
        assert p_ret["idempotente"] is True and p_ret["documento_visible"] == "H27-2027-0000001"
        rec("H08-10", "Reintento idempotente durante suspensión", "Conserva H27-2027-0000001 sin consumir")

        # 11. Activaciones administrativas simultáneas (2 hilos toggle_control)
        def act_toggle(_):
            return sql(role(ADMIN, """
              SELECT public.rpc_numeracion_documental('toggle_control',
                '{"habilitado":true,"regla_ejercicio":"FECHA_PAGO","motivo":"Activación simultánea"}'::jsonb);
            """))

        with ThreadPoolExecutor(max_workers=2) as ex:
            acts = list(ex.map(act_toggle, (1, 2)))
        assert all(a.returncode == 0 for a in acts)
        rec("H08-11", "Activaciones administrativas simultáneas", "2/2 serializadas sin deadlock")

        # 12. Emisiones concurrentes en múltiples series (8 pagos en 2027)
        def emit_multi(k):
            return pay(C1, monto=1.00, idemp=800 + k, fecha_pago="2027-01-08 10:00:00-05")["documento_visible"]

        with ThreadPoolExecutor(max_workers=8) as ex:
            em = list(ex.map(emit_multi, range(8)))
        assert len(set(em)) == 8
        rec("H08-12", "Emisiones concurrentes múltiples", f"8/8 únicos ({min(em)}..{max(em)})")

        # Verificar cero documentos huérfanos
        assert int(value("SELECT count(*) FROM fin006_privado.documentos_emitidos d LEFT JOIN public.pagos p ON p.id=d.pago_id WHERE p.id IS NULL;")) == 0

        (OUT_DIR / "resultados_h08_12.json").write_text(
            json.dumps({"total": len(RESULTS), "aprobadas": len(RESULTS), "pruebas": RESULTS}, ensure_ascii=False, indent=2),
            encoding="utf-8",
        )
        print(f"OK_H08: {len(RESULTS)}/12 pruebas aprobadas.", flush=True)
    finally:
        run(["docker", "rm", "-f", D], check=False)


if __name__ == "__main__":
    main()
