"""Suite aislada FIN-002B.1 en Docker (PG17 + GoTrue + PostgREST).

Verifica:
  - CA-09: anon, auth anónimo, sin perfil, perfil inactivo y sesión revocada rechazados;
           Asistente, Caja y Administrador activos permitidos.
  - CA-02/CA-03/CA-04/CA-05/CA-06/CA-07/CA-14/CA-15:
      * Réplica sintética de Inquilino 36: 28 ERP vigentes, 4 ERP anulados
        (incluyendo 002080/002081/002082 sin detalle), 1 histórico INQ-003165
        por S/ 94.90 (Luz 89.90 + Agua 5.00, 2025/11, Transferencia, SIN_PUESTO,
        RECONOCIDO_FALTANTE) => total = 33.
      * Socio con mismo ID 36 no se mezcla con Inquilino 36 (CA-15).
      * Persona sin históricos (CA-14).
      * Histórico CONCILIADO_EXISTENTE con vínculo explícito (CA-06).
  - CA-10: Cero efectos financieros (huellas idénticas antes/después).
  - CA-12: Compatible antes Y después de aplicar scripts/sec-001-fast/sec001_fast_contencion_operativa.sql.
"""
from __future__ import annotations

import base64
import hashlib
import hmac
import json
from pathlib import Path
import re
import subprocess
import time
import urllib.error
import urllib.request
from uuid import uuid4

REPO = Path(__file__).resolve().parents[2]
FIN002B_SQL = REPO / "scripts" / "fin-002b1" / "fin002b_historial_unificado.sql"
DIAG_SQL = REPO / "scripts" / "fin-002b1" / "diagnostico_debt_pay_legacy_001_readonly.sql"
OUT_JSON = REPO / "scripts" / "fin-002b1" / "fin002b1_results.json"

SUFFIX = uuid4().hex[:8]
NET = f"sigcoop-f2b-net-{SUFFIX}"
PG_NAME = f"sigcoop-f2b-pg-{SUFFIX}"
AUTH_NAME = f"sigcoop-f2b-auth-{SUFFIX}"
REST_NAME = f"sigcoop-f2b-rest-{SUFFIX}"
PG_PASS = f"f2b-pg-{uuid4().hex}"
JWT_SECRET = f"f2b-jwt-{uuid4().hex}-{uuid4().hex}"
RESULTS: list[dict] = []

DATA_SEED_EXCLUDED = {
    3, 4, 7, 11, 26, 27, 28, 29, 35, 36, 37, 38, 39, 40,
    48, 49, 50, 51, 52, 53, 54, 55, 56, 57, 58, 59, 62, 63,
    64, 66, 67, 68, 69, 70, 71, 73, 74, 75, 76, 77, 78, 83,
    89, 90, 91, 92, 93,
}


def b64url(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode("ascii")


def make_jwt(payload: dict) -> str:
    header = {"alg": "HS256", "typ": "JWT"}
    h = b64url(json.dumps(header, separators=(",", ":")).encode())
    p = b64url(json.dumps(payload, separators=(",", ":")).encode())
    sig = hmac.new(JWT_SECRET.encode(), f"{h}.{p}".encode(), hashlib.sha256).digest()
    return f"{h}.{p}.{b64url(sig)}"


def run(cmd: list[str], input_text: str | None = None, check: bool = True) -> subprocess.CompletedProcess:
    return subprocess.run(
        cmd,
        input=input_text,
        text=True,
        encoding="utf-8",
        errors="replace",
        capture_output=True,
        check=check,
    )


def psql(sql: str, db: str = "postgres", user: str = "supabase_admin", check: bool = True) -> subprocess.CompletedProcess:
    cmd = [
        "docker", "exec", "-i",
        "-e", f"PGPASSWORD={PG_PASS}",
        PG_NAME,
        "psql", "-v", "ON_ERROR_STOP=1", "-U", user, "-d", db, "-At",
    ]
    res = run(cmd, input_text=sql, check=False)
    if check and res.returncode != 0:
        raise RuntimeError(f"psql failed ({res.returncode}): {res.stderr[:800]}")
    return res


def http_req(url: str, method: str = "GET", body: dict | None = None, headers: dict | None = None) -> tuple[int, dict | list | str]:
    data = json.dumps(body).encode("utf-8") if body is not None else None
    hdrs = {"Content-Type": "application/json"}
    if headers:
        hdrs.update(headers)
    req = urllib.request.Request(url, data=data, headers=hdrs, method=method)
    try:
        with urllib.request.urlopen(req, timeout=15) as resp:
            raw = resp.read().decode("utf-8", errors="replace")
            try:
                return resp.status, json.loads(raw)
            except Exception:
                return resp.status, raw
    except urllib.error.HTTPError as e:
        raw = e.read().decode("utf-8", errors="replace")
        try:
            return e.code, json.loads(raw)
        except Exception:
            return e.code, raw


def record(name: str, ok: bool, detail: object) -> None:
    RESULTS.append({"test": name, "ok": ok, "detail": detail})
    status = "PASS" if ok else "FAIL"
    print(f"[{status}] {name}: {detail}")


def wait_pg() -> None:
    for _ in range(45):
        r = run(["docker", "exec", PG_NAME, "pg_isready", "-U", "supabase_admin"], check=False)
        if r.returncode == 0:
            time.sleep(3)
            return
        time.sleep(1)
    raise RuntimeError("PG17 did not become ready")


def wait_http(url: str, headers: dict | None = None) -> None:
    for _ in range(45):
        try:
            code, _ = http_req(url, headers=headers)
            if code < 500:
                return
        except Exception:
            pass
        time.sleep(1)
    raise RuntimeError(f"Service did not become ready: {url}")


def apply_migrations() -> None:
    # Ensure basic roles/schemas expected by migrations
    psql("""
    DO $$ BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='anon') THEN CREATE ROLE anon NOLOGIN; END IF;
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='service_role') THEN CREATE ROLE service_role NOLOGIN BYPASSRLS; END IF;
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='authenticator') THEN CREATE ROLE authenticator NOINHERIT LOGIN PASSWORD '""" + PG_PASS + """'; END IF;
    END $$;
    GRANT anon, authenticated, service_role TO authenticator;
    CREATE SCHEMA IF NOT EXISTS auth;
    GRANT USAGE ON SCHEMA auth TO anon, authenticated, service_role;
    """)

    psql(f"ALTER USER supabase_auth_admin WITH PASSWORD '{PG_PASS}';")
    # Start GoTrue briefly to initialize auth schema/tables cleanly
    run([
        "docker", "run", "-d", "--name", AUTH_NAME, "--network", NET,
        "-p", "0:9999",
        "-e", "GOTRUE_API_HOST=0.0.0.0",
        "-e", "GOTRUE_API_PORT=9999",
        "-e", "API_EXTERNAL_URL=http://127.0.0.1:9999",
        "-e", "GOTRUE_SITE_URL=http://127.0.0.1:4200",
        "-e", "GOTRUE_DB_DRIVER=postgres",
        "-e", f"GOTRUE_DB_DATABASE_URL=postgres://supabase_auth_admin:{PG_PASS}@{PG_NAME}:5432/postgres?sslmode=disable",
        "-e", "GOTRUE_JWT_ADMIN_ROLES=service_role",
        "-e", "GOTRUE_JWT_AUD=authenticated",
        "-e", "GOTRUE_JWT_DEFAULT_GROUP_NAME=authenticated",
        "-e", "GOTRUE_JWT_EXP=3600",
        "-e", f"GOTRUE_JWT_SECRET={JWT_SECRET}",
        "-e", "GOTRUE_DISABLE_SIGNUP=true",
        "-e", "GOTRUE_EXTERNAL_ANONYMOUS_USERS_ENABLED=false",
        "-e", "GOTRUE_EXTERNAL_EMAIL_ENABLED=true",
        "-e", "GOTRUE_MAILER_AUTOCONFIRM=false",
        "public.ecr.aws/supabase/gotrue:v2.199.0",
    ])
    auth_port = run(["docker", "port", AUTH_NAME, "9999/tcp"]).stdout.strip().splitlines()[0].rsplit(":", 1)[1]
    wait_http(f"http://127.0.0.1:{auth_port}/health")

    # Apply supabase/migrations/00001..00113 skipping pure prod data seeds
    mig_dir = REPO / "supabase" / "migrations"
    files = sorted(mig_dir.glob("*.sql"))
    for f in files:
        m = re.match(r"^(\d+)", f.name)
        if not m:
            continue
        num = int(m.group(1))
        if num in DATA_SEED_EXCLUDED or num > 113:
            continue
        sql = f.read_text(encoding="utf-8", errors="replace")
        if num == 42:
            psql("""
            INSERT INTO public.giros (id, nombre) VALUES (-999, 'TEMP_GIRO') ON CONFLICT DO NOTHING;
            INSERT INTO public.puestos (id, codigo_puesto, giro_id) VALUES (-999, 'TEMP-999', -999) ON CONFLICT DO NOTHING;
            """, check=False)
        if num == 99:
            psql("ALTER TABLE public.montos_por_cobrar ADD COLUMN IF NOT EXISTS inquilino_id bigint REFERENCES public.inquilinos(id) ON DELETE RESTRICT;")
            sql = re.sub(r"DO \$pre\$.*?\$pre\$;", "", sql, flags=re.S)
            sql = re.sub(r"DO \$post\$.*?\$post\$;", "", sql, flags=re.S)
        r = psql(sql, check=False)
        if r.returncode != 0:
            # Log non-fatal warnings only for known legacy seed assumptions
            if num in (43,):
                pass
            else:
                raise RuntimeError(f"Migration {f.name} failed: {r.stderr[:400]}")
        if num == 43:
            psql("DELETE FROM public.puestos WHERE id=-999; DELETE FROM public.giros WHERE id=-999;", check=False)

    return auth_port


def seed_fixtures() -> dict:
    admin_id = str(uuid4())
    caja_id = str(uuid4())
    asist_id = str(uuid4())
    inact_id = str(uuid4())
    sinp_id = str(uuid4())
    anon_id = str(uuid4())
    revoked_id = str(uuid4())

    admin_sid = str(uuid4())
    caja_sid = str(uuid4())
    asist_sid = str(uuid4())
    inact_sid = str(uuid4())
    sinp_sid = str(uuid4())
    anon_sid = str(uuid4())
    revoked_sid = str(uuid4())

    def insert_user(uid: str, email: str, is_anon: bool, sid: str, expired: bool = False) -> str:
        not_after = "now() - interval '1 hour'" if expired else "now() + interval '2 hour'"
        em = email if email else f"anon-{uid[:8]}@anon.invalid"
        return f"""
        INSERT INTO auth.users (id, instance_id, aud, role, email, is_anonymous, created_at, updated_at)
        VALUES ('{uid}', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
                '{em}', {'true' if is_anon else 'false'}, now(), now());
        INSERT INTO auth.sessions (id, user_id, created_at, updated_at, not_after)
        VALUES ('{sid}', '{uid}', now(), now(), {not_after});
        """

    sql = (
        insert_user(admin_id, "admin@test.local", False, admin_sid)
        + insert_user(caja_id, "caja@test.local", False, caja_sid)
        + insert_user(asist_id, "asist@test.local", False, asist_sid)
        + insert_user(inact_id, "inact@test.local", False, inact_sid)
        + insert_user(sinp_id, "sinp@test.local", False, sinp_sid)
        + insert_user(anon_id, "", True, anon_sid)
        + insert_user(revoked_id, "revoked@test.local", False, revoked_sid, expired=True)
        + f"""
        DELETE FROM public.perfiles WHERE id IN ('{sinp_id}', '{anon_id}');
        INSERT INTO public.perfiles (id, email, rol, nombres, activo) VALUES
          ('{admin_id}', 'admin@test.local', 'Administrador', 'Admin Test', true),
          ('{caja_id}', 'caja@test.local', 'Caja', 'Caja Test', true),
          ('{asist_id}', 'asist@test.local', 'Asistente', 'Asist Test', true),
          ('{inact_id}', 'inact@test.local', 'Administrador', 'Inactivo Test', false),
          ('{revoked_id}', 'revoked@test.local', 'Administrador', 'Revoked Test', true)
        ON CONFLICT (id) DO UPDATE SET
          rol = EXCLUDED.rol,
          nombres = EXCLUDED.nombres,
          activo = EXCLUDED.activo;

        -- Giros / Puesto / Conceptos
        INSERT INTO public.giros (id, nombre) VALUES (1, 'Abarrotes') ON CONFLICT DO NOTHING;
        INSERT INTO public.puestos (id, codigo_puesto, giro_id) VALUES (157, '61-E', 1) ON CONFLICT DO NOTHING;
        INSERT INTO public.conceptos (id, nombre, tipo) VALUES
          (1, 'Luz', 'Variable'),
          (2, 'Agua', 'Variable'),
          (3, 'Alquiler', 'Fijo')
        ON CONFLICT DO NOTHING;

        -- Inquilino 36 (réplica sintética del caso real)
        INSERT INTO public.inquilinos (id, dni, nombres, apellidos, saldo_a_favor)
        VALUES (36, '00000036', 'MARGARITA LILIANA', 'LA ROSA LOPEZ', -644.90);

        -- Socio con MISMO ID 36 (CA-15: no debe mezclarse)
        INSERT INTO public.socios (id, dni, nombres, apellidos, fecha_ingreso, saldo_a_favor)
        VALUES (36, '90000036', 'SOCIO HOMONIMO ID', 'PRUEBA SEPARACION', '2020-01-01', 0.00);

        -- Socio 99 sin históricos (CA-14)
        INSERT INTO public.socios (id, dni, nombres, apellidos, fecha_ingreso, saldo_a_favor)
        VALUES (99, '90000099', 'SOCIO SIN HIST', 'PRUEBA CA14', '2020-01-01', 0.00);

        -- Inquilino 205 (FIN-A1-01: 205 registros para probar paginación 50x4 + 5)
        INSERT INTO public.inquilinos (id, dni, nombres, apellidos, saldo_a_favor)
        VALUES (205, '00000205', 'PAGINACION', 'PRUEBA A101', 0.00);

        INSERT INTO public.pagos (codigo_transaccion, inquilino_id, puesto_id, fecha_pago, monto_total, metodo_pago, created_by)
        SELECT
          'RIB-PAG-205-' || lpad(g::text, 3, '0'),
          205, 157,
          ('2026-01-01 08:00:00-05'::timestamptz + (g || ' hours')::interval),
          10.00, 'Efectivo', '{admin_id}'
        FROM generate_series(1, 205) g;

        -- Inquilino 206 (FIN-A1-02: pago vigente con detalle activo + anulado + sustituido, y pago anulado con detalle histórico)
        INSERT INTO public.inquilinos (id, dni, nombres, apellidos, saldo_a_favor)
        VALUES (206, '00000206', 'DETALLES', 'PRUEBA A102', 0.00);

        INSERT INTO public.montos_por_cobrar (id, puesto_id, concepto_id, periodo_anio, periodo_mes, monto, estado, created_by) VALUES
          (9001, 157, 1, 2026, 1, 50.00, 'Pagado', '{admin_id}'),
          (9002, 157, 2, 2026, 1, 20.00, 'Pendiente', '{admin_id}'),
          (9003, 157, 3, 2026, 1, 30.00, 'Pendiente', '{admin_id}')
        ON CONFLICT (id) DO NOTHING;

        INSERT INTO public.pagos (id, codigo_transaccion, inquilino_id, puesto_id, fecha_pago, monto_total, metodo_pago, created_by)
        VALUES (9101, 'RIB-A102-VIG', 206, 157, '2026-01-15 10:00:00-05', 50.00, 'Efectivo', '{admin_id}');

        INSERT INTO public.detalle_pagos (pago_id, monto_id, monto_aplicado, created_by, deleted_at, anulado_por, motivo_anulacion, version_pago, sustituido_por_version) VALUES
          (9101, 9001, 50.00, '{admin_id}', NULL, NULL, NULL, 2, NULL),
          (9101, 9002, 20.00, '{admin_id}', '2026-01-16 10:00:00-05', '{admin_id}', 'Detalle anulado en vigente', 2, NULL),
          (9101, 9003, 30.00, '{admin_id}', NULL, NULL, NULL, 1, 2);

        INSERT INTO public.pagos (id, codigo_transaccion, inquilino_id, puesto_id, fecha_pago, monto_total, metodo_pago, created_by, deleted_at, anulado_por, motivo_anulacion)
        VALUES (9102, 'RIB-A102-ANU', 206, 157, '2026-01-14 10:00:00-05', 20.00, 'Efectivo', '{admin_id}', '2026-01-15 09:00:00-05', '{admin_id}', 'Pago anulado');

        INSERT INTO public.detalle_pagos (pago_id, monto_id, monto_aplicado, created_by, deleted_at, anulado_por, motivo_anulacion, version_pago, sustituido_por_version) VALUES
          (9102, 9002, 20.00, '{admin_id}', '2026-01-15 09:00:00-05', '{admin_id}', 'Pago anulado', 1, NULL);

        -- 28 pagos ERP vigentes para Inquilino 36
        INSERT INTO public.pagos (codigo_transaccion, inquilino_id, puesto_id, fecha_pago, monto_total, metodo_pago, created_by)
        SELECT
          'RIB-SYN-VIG-' || lpad(g::text, 3, '0'),
          36, 157,
          ('2026-01-10 10:00:00-05'::timestamptz + (g || ' hours')::interval),
          50.00, 'Efectivo', '{admin_id}'
        FROM generate_series(1, 28) g;

        -- 4 pagos ERP anulados para Inquilino 36 (3 sin detalle tipo DEBT-PAY-LEGACY-001)
        INSERT INTO public.pagos (codigo_transaccion, inquilino_id, puesto_id, fecha_pago, monto_total, metodo_pago, comprobante, created_by, deleted_at, anulado_por, motivo_anulacion) VALUES
          ('RIB-20260605-002080', 36, 157, '2026-01-03 09:00:00-05', 89.90, 'Transferencia', 'RII 3165', '{admin_id}', '2026-12-17 12:00:00-05', '{admin_id}', 'Prueba'),
          ('RIB-20260605-002081', 36, 157, '2026-01-03 09:01:00-05', 5.00, 'Transferencia', 'RII 3165', '{admin_id}', '2026-12-17 12:00:00-05', '{admin_id}', 'Prueba'),
          ('RIB-20260605-002082', 36, 157, '2026-01-03 09:02:00-05', 550.00, 'Transferencia', 'EB01-6604', '{admin_id}', '2026-12-17 12:00:00-05', '{admin_id}', 'Prueba'),
          ('RIB-20261202-007776', 36, 157, '2026-12-02 09:00:00-05', 7.00, 'Efectivo', NULL, '{admin_id}', '2026-12-02 10:00:00-05', '{admin_id}', 'Prueba');

        -- 1 pago ERP vigente para Socio 36 (NO debe aparecer en Inquilino 36)
        INSERT INTO public.pagos (codigo_transaccion, socio_id, puesto_id, fecha_pago, monto_total, metodo_pago, created_by)
        VALUES ('RIB-SOCIO-36-001', 36, 157, '2026-02-01 10:00:00-05', 120.00, 'Efectivo', '{admin_id}');

        -- Talonario y Recibo Histórico INQ-003165 (SIN_PUESTO, RECONOCIDO_FALTANTE, 94.90)
        INSERT INTO public.recibos_historicos_talonarios (id, codigo_talonario, serie, tipo_pagador_objetivo, created_by)
        VALUES (1, 'INQ-ENERO-2026', 'INQ', 'inquilino', '{admin_id}');

        INSERT INTO public.recibos_historicos (
          id, talonario_id, serie_fisica, numero_fisico, numero_normalizado, fecha_recibo,
          tipo_pagador, inquilino_id, puesto_id, atribucion_estado, estado,
          total_general, subtotal_efectivo, subtotal_transferencia,
          fuente_documento, idempotency_key, idempotency_hash, idempotency_actor, digitado_por
        ) VALUES (
          2, 1, 'INQ', '003165', '3165', '2026-01-03',
          'inquilino', 36, NULL, 'SIN_PUESTO', 'RECONOCIDO_FALTANTE',
          94.90, 0.00, 94.90,
          'Talonario físico enero 2026', gen_random_uuid(), 'hash-inq-3165', '{admin_id}', '{admin_id}'
        );

        INSERT INTO public.recibos_historicos_detalle (recibo_historico_id, linea_numero, concepto_id, concepto_descripcion, periodo_anio, periodo_mes, monto, metodo_pago) VALUES
          (2, 1, 1, 'Luz', 2025, 11, 89.90, 'Transferencia'),
          (2, 2, 2, 'Agua', 2025, 11, 5.00, 'Transferencia');

        -- Recibo histórico CONCILIADO_EXISTENTE para Socio 36 (CA-06 / CA-15)
        INSERT INTO public.recibos_historicos (
          id, talonario_id, serie_fisica, numero_fisico, numero_normalizado, fecha_recibo,
          tipo_pagador, socio_id, puesto_id, atribucion_estado, estado,
          total_general, subtotal_efectivo, subtotal_transferencia,
          pago_erp_vinculado_id, evidencia_conciliacion,
          fuente_documento, idempotency_key, idempotency_hash, idempotency_actor, digitado_por
        ) VALUES (
          3, 1, 'SOC', '000010', '10', '2026-02-01',
          'socio', 36, 157, 'VERIFICADA', 'CONCILIADO_EXISTENTE',
          120.00, 120.00, 0.00,
          (SELECT id FROM public.pagos WHERE codigo_transaccion = 'RIB-SOCIO-36-001'), 'Vínculo verificado',
          'Talonario físico', gen_random_uuid(), 'hash-soc-10', '{admin_id}', '{admin_id}'
        );
        INSERT INTO public.recibos_historicos_detalle (recibo_historico_id, linea_numero, concepto_id, concepto_descripcion, periodo_anio, periodo_mes, monto, metodo_pago) VALUES
          (3, 1, 3, 'Alquiler', 2026, 2, 120.00, 'Efectivo');
        """
    )
    psql(sql)

    now = int(time.time())
    exp = now + 3600
    def tok(uid: str, role: str, sid: str, is_anon: bool = False) -> str:
        return make_jwt({
            "aud": "authenticated",
            "role": role,
            "sub": uid,
            "session_id": sid,
            "is_anonymous": is_anon,
            "iat": now,
            "exp": exp,
        })

    return {
        "anon": make_jwt({"aud": "anon", "role": "anon", "iat": now, "exp": exp}),
        "auth_anon": tok(anon_id, "authenticated", anon_sid, True),
        "sin_perfil": tok(sinp_id, "authenticated", sinp_sid),
        "inactivo": tok(inact_id, "authenticated", inact_sid),
        "revocado": tok(revoked_id, "authenticated", revoked_sid),
        "asistente": tok(asist_id, "authenticated", asist_sid),
        "caja": tok(caja_id, "authenticated", caja_sid),
        "admin": tok(admin_id, "authenticated", admin_sid),
    }


def fingerprint() -> str:
    return psql("""
    SELECT md5(
      (SELECT count(*) || ':' || COALESCE(sum(monto_total),0) FROM public.pagos) || '|' ||
      (SELECT count(*) FROM public.montos_por_cobrar) || '|' ||
      (SELECT count(*) || ':' || COALESCE(sum(total_general),0) FROM public.recibos_historicos) || '|' ||
      (SELECT count(*) FROM public.recibos_historicos_detalle) || '|' ||
      (SELECT saldo_a_favor FROM public.inquilinos WHERE id=36)
    );
    """).stdout.strip()


def run_suite(rest_url: str, tokens: dict, label: str) -> None:
    def call_rpc(tok: str, body: dict):
        return http_req(
            f"{rest_url}/rpc/rpc_historial_unificado_persona",
            method="POST",
            body=body,
            headers={"Authorization": f"Bearer {tok}", "apikey": tokens["anon"]},
        )

    # Negativos (CA-09)
    for denied in ("anon", "auth_anon", "sin_perfil", "inactivo", "revocado"):
        code, data = call_rpc(tokens[denied], {"p_tipo": "inquilino", "p_id": 36})
        record(f"{label} CA-09 denied {denied}", code in (401, 403), f"HTTP {code}")

    # Positivos (CA-09)
    for allowed in ("asistente", "caja", "admin"):
        code, data = call_rpc(tokens[allowed], {"p_tipo": "inquilino", "p_id": 36})
        ok = code == 200 and isinstance(data, dict) and data["contadores"]["total"] == 33
        record(f"{label} CA-09 allowed {allowed}", ok, f"HTTP {code} total={data.get('contadores', {}).get('total') if isinstance(data, dict) else data}")

    # Inquilino 36 detalle exacto (CA-02, CA-03, CA-04, CA-05)
    code, data = call_rpc(tokens["admin"], {"p_tipo": "inquilino", "p_id": 36, "p_origen": "todos"})
    cnt = data["contadores"]
    hist = [r for r in data["registros"] if r["origen"] == "HISTORICO"]
    ok_36 = (
        code == 200
        and cnt["erp_vigentes"] == 28
        and cnt["erp_anulados"] == 4
        and cnt["historicos_total"] == 1
        and cnt["total"] == 33
        and len(hist) == 1
        and hist[0]["documento_codigo"] == "INQ-003165"
        and hist[0]["talonario_codigo"] == "INQ-ENERO-2026"
        and float(hist[0]["importe"]) == 94.90
        and hist[0]["atribucion_estado"] == "SIN_PUESTO"
        and hist[0]["puesto_id"] is None
        and hist[0]["codigo_puesto"] is None
        and hist[0]["pago_erp_vinculado_id"] is None
        and len(hist[0]["conceptos"]) == 2
    )
    record(f"{label} Inquilino 36 28/4/1=33 & SIN_PUESTO", ok_36, f"cnt={cnt}, hist_len={len(hist)}")

    # Filtro historico (CA-07)
    code, df = call_rpc(tokens["admin"], {"p_tipo": "inquilino", "p_id": 36, "p_origen": "historico"})
    record(
        f"{label} CA-07 filtro historico",
        code == 200 and len(df["registros"]) == 1 and df["registros"][0]["documento_codigo"] == "INQ-003165",
        f"len={len(df.get('registros', []))}",
    )

    # Socio 36 vs Inquilino 36 (CA-15 & CA-06)
    code, ds = call_rpc(tokens["admin"], {"p_tipo": "socio", "p_id": 36, "p_origen": "todos"})
    sc = ds["contadores"]
    shist = [r for r in ds["registros"] if r["origen"] == "HISTORICO"]
    record(
        f"{label} CA-15/CA-06 Socio 36 separado & vinculado",
        code == 200 and sc["erp_vigentes"] == 1 and sc["historicos_total"] == 1
        and shist[0]["pago_erp_vinculado_codigo"] == "RIB-SOCIO-36-001",
        f"sc={sc}",
    )

    # Persona sin históricos (CA-14)
    code, d99 = call_rpc(tokens["admin"], {"p_tipo": "socio", "p_id": 99, "p_origen": "todos"})
    record(
        f"{label} CA-14 persona sin historicos",
        code == 200 and d99["contadores"]["total"] == 0 and d99["registros"] == [],
        f"cnt={d99['contadores']}",
    )

    # FIN-A1-01: Paginación completa de 205 registros (50x4 + 5) sin huecos ni duplicados
    uids_vistos: list[str] = []
    sizes: list[int] = []
    total_reportado = -1
    for off in (0, 50, 100, 150, 200):
        c_p, d_p = call_rpc(tokens["admin"], {"p_tipo": "inquilino", "p_id": 205, "p_origen": "todos", "p_limit": 50, "p_offset": off})
        assert c_p == 200
        total_reportado = d_p["contadores"]["total"]
        regs = d_p["registros"]
        sizes.append(len(regs))
        uids_vistos.extend([r["uid"] for r in regs])
    record(
        f"{label} FIN-A1-01 paginacion 205 sin huecos ni duplicados",
        total_reportado == 205 and sizes == [50, 50, 50, 50, 5] and len(set(uids_vistos)) == 205,
        f"total={total_reportado}, sizes={sizes}, unique={len(set(uids_vistos))}",
    )

    # FIN-A1-02: Detalle exacto de pagos vigentes vs anulados y sustituidos
    c_d, d_d = call_rpc(tokens["admin"], {"p_tipo": "inquilino", "p_id": 206, "p_origen": "erp"})
    por_cod = {r["documento_codigo"]: r for r in d_d["registros"]} if c_d == 200 else {}
    vig = por_cod.get("RIB-A102-VIG", {})
    anu = por_cod.get("RIB-A102-ANU", {})
    vig_conc = [c["concepto"] for c in vig.get("conceptos", [])]
    anu_conc = [c["concepto"] for c in anu.get("conceptos", [])]
    record(
        f"{label} FIN-A1-02 conceptos ERP vigente vs anulado",
        c_d == 200 and vig_conc == ["Luz"] and anu_conc == ["Agua"],
        f"vig={vig_conc}, anu={anu_conc}",
    )


def main() -> None:
    try:
        run(["docker", "network", "create", NET])
        run([
            "docker", "run", "-d", "--name", PG_NAME, "--network", NET,
            "-e", f"POSTGRES_PASSWORD={PG_PASS}",
            "-e", "POSTGRES_DB=postgres",
            "public.ecr.aws/supabase/postgres:17.12.0.006",
        ])
        wait_pg()
        apply_migrations()
        tokens = seed_fixtures()

        # Apply FIN-002B.1 RPC
        psql(FIN002B_SQL.read_text(encoding="utf-8"))

        # Start PostgREST
        psql(f"ALTER USER authenticator WITH PASSWORD '{PG_PASS}';")
        run([
            "docker", "run", "-d", "--name", REST_NAME, "--network", NET,
            "-p", "127.0.0.1::3000",
            "-e", f"PGRST_DB_URI=postgres://authenticator:{PG_PASS}@{PG_NAME}:5432/postgres?sslmode=disable",
            "-e", "PGRST_DB_SCHEMAS=public",
            "-e", "PGRST_DB_ANON_ROLE=anon",
            "-e", f"PGRST_JWT_SECRET={JWT_SECRET}",
            "public.ecr.aws/supabase/postgrest:v16.6",
        ])
        rest_port = run(["docker", "port", REST_NAME, "3000/tcp"]).stdout.strip().splitlines()[0].rsplit(":", 1)[1]
        rest_url = f"http://127.0.0.1:{rest_port}"
        wait_http(f"{rest_url}/", headers={"Authorization": f"Bearer {tokens['anon']}"})

        fp_before = fingerprint()
        run_suite(rest_url, tokens, "PRE-FAST")
        fp_after_pre = fingerprint()
        record("CA-10 zero financial side effects PRE-FAST", fp_before == fp_after_pre, f"{fp_before} == {fp_after_pre}")

        # Diagnostic query DEBT-PAY-LEGACY-001 (read-only)
        diag_out = psql(DIAG_SQL.read_text(encoding="utf-8")).stdout.strip()
        record("DEBT-PAY-LEGACY-001 readonly query detects inquilino 36", "inquilino|36|" in diag_out and "-644.90" in diag_out, diag_out.splitlines()[0] if diag_out else "EMPTY")

        # CA-12: Apply SEC-001.FAST script from branch (without modifying branch) and re-run!
        fast_sql = run(["git", "show", "fix/sec-001-fast-contencion-operativa:scripts/sec-001-fast/sec001_fast_contencion_operativa.sql"]).stdout
        r_fast = psql(fast_sql, check=False)
        if r_fast.returncode == 0:
            psql("NOTIFY pgrst, 'reload schema';")
            time.sleep(1)
            run_suite(rest_url, tokens, "POST-FAST")
            fp_after_post = fingerprint()
            record("CA-10 zero financial side effects POST-FAST", fp_before == fp_after_post, f"{fp_before} == {fp_after_post}")
        else:
            record("CA-12 apply SEC-001.FAST in lab", False, r_fast.stderr[:300])

        OUT_JSON.write_text(json.dumps(RESULTS, indent=2, ensure_ascii=False), encoding="utf-8")
        failed = [r for r in RESULTS if not r["ok"]]
        print(f"\nTOTAL: {len(RESULTS)} | PASS: {len(RESULTS) - len(failed)} | FAIL: {len(failed)}")
        if failed:
            raise SystemExit(1)
    finally:
        for name in (REST_NAME, AUTH_NAME, PG_NAME):
            run(["docker", "rm", "-f", name], check=False)
        run(["docker", "network", "rm", NET], check=False)


if __name__ == "__main__":
    main()
