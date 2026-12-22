/**
 * E2E Real en Chrome autenticado — FIN-002B.1-R2 (CA-R2-01 a CA-R2-10)
 *
 * Levanta PG17 + GoTrue + PostgREST aislados en Docker, aplica 00001..00113 +
 * fin002b_historial_unificado.sql (sin modificar), siembra fixtures sintéticos
 * (incluyendo 205 registros para socio/inquilino 205, inquilino 36, y dos
 * recibos históricos ID 2 y ID 8 compartiendo folio INQ-003165 en distintos
 * talonarios), sirve dist/ng-tailadmin/browser por loopback proxeando en memoria
 * GoTrue/PostgREST (con inyección opcional de latencia para carreras de red),
 * e inicia sesión real con Chrome CDP.
 *
 * Cero dependencias npm externas (usa http, child_process, crypto, fs, WebSocket nativos).
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(__dirname, '../..');
const DIST_DIR = path.join(REPO, 'dist/ng-tailadmin/browser');
const CHROME_PATH = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const PROD_SUPA_URL = 'https://sucnpjawtpattgkatqqn.supabase.co';
const FIN002B_SQL = path.join(REPO, 'scripts/fin-002b1/fin002b_historial_unificado.sql');
const FIN002B_RB_SQL = path.join(REPO, 'scripts/fin-002b1/fin002b_historial_unificado_rollback.sql');
const OUT_JSON = path.join(REPO, 'scripts/fin-002b1/e2e_chrome_r2_results.json');
const SOLO_R4 = process.argv.includes('--r4-only');

const SUFFIX = crypto.randomBytes(4).toString('hex');
const NET = `sigcoop-r2e2e-net-${SUFFIX}`;
const PG_NAME = `sigcoop-r2e2e-pg-${SUFFIX}`;
const AUTH_NAME = `sigcoop-r2e2e-auth-${SUFFIX}`;
const REST_NAME = `sigcoop-r2e2e-rest-${SUFFIX}`;
const PG_PASS = `r2pg${crypto.randomBytes(8).toString('hex')}`;
const JWT_SECRET = `r2jwt${crypto.randomBytes(24).toString('hex')}`;
const ADMIN_EMAIL = 'admin.r2@test.local';
const ADMIN_PASS = 'R2Test#Pass2026!';
const CHROME_PORT = 9300 + (parseInt(SUFFIX.slice(0, 2), 16) % 200);

const DATA_SEED_EXCLUDED = new Set([
  3, 4, 7, 11, 26, 27, 28, 29, 35, 36, 37, 38, 39, 40,
  48, 49, 50, 51, 52, 53, 54, 55, 56, 57, 58, 59, 62, 63,
  64, 66, 67, 68, 69, 70, 71, 73, 74, 75, 76, 77, 78, 83,
  89, 90, 91, 92, 93,
]);

const results = [];
function record(id, ok, detail) {
  results.push({ id, ok, detail });
  console.log(`[${ok ? 'PASS' : 'FAIL'}] ${id}: ${detail}`);
}

function sha256(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

function b64url(buf) {
  return Buffer.from(buf).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function makeJwt(payload) {
  const h = b64url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const p = b64url(JSON.stringify(payload));
  const sig = crypto.createHmac('sha256', JWT_SECRET).update(`${h}.${p}`).digest();
  return `${h}.${p}.${b64url(sig)}`;
}

function run(cmd, args, opts = {}) {
  return execFileSync(cmd, args, { encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'], ...opts });
}

function psql(sql, user = 'supabase_admin') {
  return execFileSync('docker', [
    'exec', '-i', '-e', `PGPASSWORD=${PG_PASS}`, PG_NAME,
    'psql', '-v', 'ON_ERROR_STOP=1', '-U', user, '-d', 'postgres', '-At',
  ], { input: sql, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] });
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitHttp(url, headers = {}) {
  for (let i = 0; i < 45; i++) {
    try {
      const res = await fetch(url, { headers });
      if (res.status < 500) return;
    } catch { /* retry */ }
    await sleep(1000);
  }
  throw new Error(`Timeout waiting for ${url}`);
}

class CDP {
  constructor(wsUrl) {
    this.ws = new WebSocket(wsUrl);
    this.id = 0;
    this.pending = new Map();
  }
  async connect() {
    await new Promise((res, rej) => {
      this.ws.addEventListener('open', res, { once: true });
      this.ws.addEventListener('error', rej, { once: true });
    });
    this.ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.id && this.pending.has(msg.id)) {
        const { res, rej } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) rej(new Error(JSON.stringify(msg.error)));
        else res(msg.result);
      }
    });
  }
  send(method, params = {}) {
    const id = ++this.id;
    return new Promise((res, rej) => {
      this.pending.set(id, { res, rej });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  async eval(expression) {
    const r = await this.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.text || 'JS eval error');
    return r.result?.value;
  }
  async waitForText(substr, timeoutMs = 15000) {
    const t0 = Date.now();
    while (Date.now() - t0 < timeoutMs) {
      const ok = await this.eval(`document.body?.innerText.includes(${JSON.stringify(substr)})`);
      if (ok) return true;
      await sleep(150);
    }
    return false;
  }
  async clickText(selector, text) {
    return this.eval(`(() => {
      const els = [...document.querySelectorAll(${JSON.stringify(selector)})];
      const el = els.find(e => (e.innerText || '').trim().includes(${JSON.stringify(text)}) && !e.disabled);
      if (!el) return false;
      el.click();
      return true;
    })()`);
  }
  async close() {
    try { this.ws.close(); } catch { /* ignore */ }
  }
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
};

async function comprobarCicloPadron({ cdp, appOrigin, spaNav, reqLog, record, retener }) {
  const panel = 'app-historial-unificado-panel';
  const wait = async (expression) => {
    for (let i = 0; i < 80; i++) {
      try { if (await cdp.eval(expression)) return true; } catch { /* DOM durante transición */ }
      await sleep(100);
    }
    return false;
  };
  const profile = (type, dni) => wait(`document.querySelector('app-${type}-detail aside')?.innerText.includes('${dni}')`);
  const navigate = (route) => cdp.send('Page.navigate', { url: appOrigin + route });
  const run = async (id, test) => {
    try { await test(); } catch (error) { record(id, false, error.message); }
  };
  const requireState = (ok, detail) => { if (!ok) throw new Error(detail); };
  const adminSwitch = `[...document.querySelectorAll('app-socio-detail p')]
    .find(p => p.textContent.trim() === 'Gastos Administrativos')?.parentElement?.parentElement?.querySelector('button')`;
  await run('CA-R4-01', async () => {
    await navigate('/socios/205');
    requireState(await profile('socio', '90000205'), 'No se cargó el socio 205');
    requireState(await cdp.clickText('[role=tab]', 'Configuración'), 'Falta Configuración');
    const held = retener('/rpc/toggle_cargo_socio');
    try {
      await cdp.eval(`(${adminSwitch}).click()`);
      const entry = await held.arribo();
      await spaNav('/socios/36');
      requireState(await profile('socio', '90000036'), 'No se cargó el socio 36');
      await cdp.clickText('[role=tab]', 'Configuración');
      const independent = await cdp.eval(`!!(${adminSwitch}) && !(${adminSwitch}).disabled`);
      const status = await held.liberar();
      const enabled = await wait(`!!(${adminSwitch}) && !(${adminSwitch}).disabled`);
      const source = JSON.parse(entry.body).p_socio_id;
      record('CA-R4-01', source === 205 && status === 200 && independent && enabled,
        JSON.stringify({ origen: source, http: status, nuevaFichaOperativa: independent, habilitadoAlFinal: enabled }));
    } finally { await held.liberar(); }
  });

  await run('CA-R4-02', async () => {
    await navigate('/socios/205');
    requireState(await profile('socio', '90000205'), 'No se cargó el socio 205');
    const held = retener('/rpc/rpc_caja_cargar_deudas');
    try {
      await cdp.clickText('[role=tab]', 'Deudas');
      await held.arribo();
      await spaNav('/socios/36');
      requireState(await profile('socio', '90000036'), 'No se cargó el socio 36');
      const start = reqLog.length;
      await cdp.clickText('[role=tab]', 'Deudas');
      const loaded = await wait(`document.querySelector('app-socio-detail')?.innerText.includes('Deuda exclusiva R4')`);
      const status = await held.liberar();
      await sleep(180);
      const retained = await cdp.eval(`document.querySelector('app-socio-detail')?.innerText.includes('Deuda exclusiva R4')`);
      const calls = reqLog.slice(start).filter(e => e.path === '/rpc/rpc_caja_cargar_deudas');
      record('CA-R4-02', status === 200 && loaded && retained && calls.length === 1
        && calls[0].status === 200 && JSON.parse(calls[0].body).p_persona_id === 36,
        JSON.stringify({ httpAnterior: status, consultasNuevaFicha: calls.length, datos36: loaded, datosTrasLiberar: retained }));
    } finally { await held.liberar(); }
  });

  const dialog = `[...document.querySelectorAll('h3')].find(h => h.textContent.trim() === 'Anular Recibo')?.closest('.overflow-hidden')`;
  const confirm = `[...(${dialog})?.querySelectorAll('button') || []].find(b => b.innerText.includes('Confirmar Anulación'))`;
  const open = async () => {
    requireState(await wait(`Array.from(document.querySelectorAll('${panel} tbody button')).some(b => b.innerText.trim()==='Anular')`), 'Falta pago anulable');
    requireState(await cdp.clickText(`${panel} tbody button`, 'Anular'), 'Falta acción Anular');
    requireState(await wait(`!!(${dialog})`), 'Falta modal de anulación');
    await cdp.clickText('button', 'Monto incorrecto');
  };
  for (const [id, type, segment, dni] of [
    ['CA-R4-03', 'socio', 'socios', '90000036'],
    ['CA-R4-04', 'inquilino', 'inquilinos', '00000036'],
  ]) {
    await run(id, async () => {
      await navigate(`/${segment}/205`);
      requireState(await profile(type, type === 'socio' ? '90000205' : '00000205'), 'No se cargó la ficha 205');
      await open();
      const held = retener('/rpc/anular_pago', { status: 500, code: 'XX000', message: 'Rechazo sintético R4 de la primera visita' });
      try {
        await cdp.eval(`(${confirm}).click()`);
        const previous = await held.arribo();
        const start = reqLog.length;
        await spaNav(`/${segment}/36`);
        requireState(await profile(type, dni), 'No se cargó la ficha 36');
        if (type === 'socio') {
          await spaNav('/socios/205');
          requireState(await profile(type, '90000205'), 'No se volvió a la ficha 205');
        }
        await open();
        const blocked = await cdp.eval(`!(${confirm}) || (${confirm}).disabled`);
        if (type === 'socio') await cdp.eval(`(${confirm})?.click()`);
        const status = await held.liberar();
        const enabled = await wait(`!!(${confirm}) && !(${confirm}).disabled`);
        const staleError = await cdp.eval(`(${dialog})?.innerText.includes('Rechazo sintético R4')`);
        const duplicate = reqLog.slice(start).some(e => e.path === '/rpc/anular_pago');
        record(id, status === 500 && enabled && !staleError && !duplicate && (type === 'socio' ? blocked : !blocked),
          JSON.stringify({ pago: JSON.parse(previous.body).p_pago_id, http: status,
            bloqueoDurante: blocked, habilitadoAlFinal: enabled, errorObsoleto: staleError, duplicado: duplicate }));
      } finally { await held.liberar(); }
    });
  }
}


async function main() {
  let server = null;
  let chromeProc = null;
  let cdp = null;
  const userDataDir = path.join(REPO, `.tmp-chrome-r2-${SUFFIX}`);
  const reqLog = [];
  let delayRule = null; // { match(url, bodyText), ms }
  let pendingDelayed = [];
  let respuestaRetenida;

  try {
    // 0. CA-R2-10: Exact SQL hashes (LF normalized from git blob)
    const instLf = execFileSync('git', ['show', 'HEAD:scripts/fin-002b1/fin002b_historial_unificado.sql']);
    const rbLf = execFileSync('git', ['show', 'HEAD:scripts/fin-002b1/fin002b_historial_unificado_rollback.sql']);
    const hInst = sha256(instLf);
    const hRb = sha256(rbLf);
    record(
      'CA-R2-10',
      hInst === '5c1b754b76253bbbe18c7a17b4c59b71219dd59d3c77e22d2788d00a7bc6d3f1' &&
        hRb === '01547ecd28b769ed512058d364a302a62fbe1ed2e891f2e712ecbc4723887ec8',
      `install=${hInst.slice(0, 12)}... rollback=${hRb.slice(0, 12)}...`,
    );

    // 1. Start Docker PG17 + GoTrue + PostgREST
    run('docker', ['network', 'create', NET]);
    run('docker', [
      'run', '-d', '--name', PG_NAME, '--network', NET,
      '-e', `POSTGRES_PASSWORD=${PG_PASS}`, '-e', 'POSTGRES_DB=postgres',
      'public.ecr.aws/supabase/postgres:17.12.0.006',
    ]);
    for (let i = 0; i < 45; i++) {
      try { run('docker', ['exec', PG_NAME, 'pg_isready', '-U', 'supabase_admin']); break; } catch { await sleep(1000); }
    }
    await sleep(3000);
    psql(`ALTER USER supabase_auth_admin WITH PASSWORD '${PG_PASS}'; ALTER USER authenticator WITH PASSWORD '${PG_PASS}';`);

    run('docker', [
      'run', '-d', '--name', AUTH_NAME, '--network', NET, '-p', '127.0.0.1::9999',
      '-e', 'GOTRUE_API_HOST=0.0.0.0', '-e', 'GOTRUE_API_PORT=9999',
      '-e', 'API_EXTERNAL_URL=http://127.0.0.1:9999', '-e', 'GOTRUE_SITE_URL=http://127.0.0.1:4200',
      '-e', 'GOTRUE_DB_DRIVER=postgres',
      '-e', `GOTRUE_DB_DATABASE_URL=postgres://supabase_auth_admin:${PG_PASS}@${PG_NAME}:5432/postgres?sslmode=disable`,
      '-e', 'GOTRUE_JWT_ADMIN_ROLES=service_role', '-e', 'GOTRUE_JWT_AUD=authenticated',
      '-e', 'GOTRUE_JWT_DEFAULT_GROUP_NAME=authenticated', '-e', 'GOTRUE_JWT_EXP=3600',
      '-e', `GOTRUE_JWT_SECRET=${JWT_SECRET}`,
      '-e', 'GOTRUE_DISABLE_SIGNUP=false', '-e', 'GOTRUE_EXTERNAL_EMAIL_ENABLED=true',
      '-e', 'GOTRUE_MAILER_AUTOCONFIRM=true',
      'public.ecr.aws/supabase/gotrue:v2.199.0',
    ]);
    const authPort = run('docker', ['port', AUTH_NAME, '9999/tcp']).trim().split(':').pop();
    const authUrl = `http://127.0.0.1:${authPort}`;
    await waitHttp(`${authUrl}/health`);

    // Apply migrations 00001..00113 skipping pure prod data seeds
    const migDir = path.join(REPO, 'supabase/migrations');
    for (const f of fs.readdirSync(migDir).sort()) {
      if (!f.endsWith('.sql')) continue;
      const m = f.match(/^(\d+)/);
      if (!m) continue;
      const num = parseInt(m[1], 10);
      if (DATA_SEED_EXCLUDED.has(num) || num > 113) continue;
      let sql = fs.readFileSync(path.join(migDir, f), 'utf8');
      if (num === 42) {
        try {
          psql("INSERT INTO public.giros (id, nombre) VALUES (-999, 'TEMP_GIRO') ON CONFLICT DO NOTHING; INSERT INTO public.puestos (id, codigo_puesto, giro_id) VALUES (-999, 'TEMP-999', -999) ON CONFLICT DO NOTHING;");
        } catch { /* ignore */ }
      }
      if (num === 99) {
        psql('ALTER TABLE public.montos_por_cobrar ADD COLUMN IF NOT EXISTS inquilino_id bigint REFERENCES public.inquilinos(id) ON DELETE RESTRICT;');
        sql = sql.replace(/DO \$pre\$[\s\S]*?\$pre\$;/g, '').replace(/DO \$post\$[\s\S]*?\$post\$;/g, '');
      }
      try { psql(sql); } catch (e) { if (num !== 43) throw new Error(`Migration ${f} failed: ${e.stderr || e.message}`); }
      if (num === 43) {
        try { psql('DELETE FROM public.puestos WHERE id=-999; DELETE FROM public.giros WHERE id=-999;'); } catch { /* ignore */ }
      }
    }

    // Apply exact unchanged FIN-002B.1 RPC
    psql(instLf.toString('utf8'));

    // Start PostgREST
    run('docker', [
      'run', '-d', '--name', REST_NAME, '--network', NET, '-p', '127.0.0.1::3000',
      '-e', `PGRST_DB_URI=postgres://authenticator:${PG_PASS}@${PG_NAME}:5432/postgres?sslmode=disable`,
      '-e', 'PGRST_DB_SCHEMAS=public', '-e', 'PGRST_DB_ANON_ROLE=anon',
      '-e', `PGRST_JWT_SECRET=${JWT_SECRET}`,
      'public.ecr.aws/supabase/postgrest:v16.6',
    ]);
    const restPort = run('docker', ['port', REST_NAME, '3000/tcp']).trim().split(':').pop();
    const restUrl = `http://127.0.0.1:${restPort}`;
    await waitHttp(`${restUrl}/`);
    psql("NOTIFY pgrst, 'reload schema';");

    // Create real Admin user via GoTrue signup API (auto-confirmed)
    const now = Math.floor(Date.now() / 1000);
    const anonJwt = makeJwt({ aud: 'anon', role: 'anon', iat: now, exp: now + 7200 });
    const suRes = await fetch(`${authUrl}/signup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', apikey: anonJwt },
      body: JSON.stringify({ email: ADMIN_EMAIL, password: ADMIN_PASS }),
    });
    const suJson = await suRes.json();
    const adminId = suJson.user?.id || suJson.id;
    if (!adminId) throw new Error(`GoTrue signup failed: ${JSON.stringify(suJson)}`);

    // Promote to Administrador + seed fixtures
    psql(`
      INSERT INTO public.perfiles (id, email, rol, nombres, activo)
      VALUES ('${adminId}', '${ADMIN_EMAIL}', 'Administrador', 'Admin R2 E2E', true)
      ON CONFLICT (id) DO UPDATE SET rol = 'Administrador', activo = true;

      INSERT INTO public.giros (id, nombre) VALUES (1, 'Abarrotes') ON CONFLICT DO NOTHING;
      INSERT INTO public.puestos (id, codigo_puesto, giro_id) VALUES (157, '61-E', 1), (158, '62-E', 1) ON CONFLICT DO NOTHING;
      INSERT INTO public.conceptos (id, nombre, tipo) VALUES (1, 'Luz', 'Variable'), (2, 'Agua', 'Variable'), (3, 'Alquiler', 'Fijo') ON CONFLICT DO NOTHING;

      -- Inquilino 36 (28 vigentes + 4 anulados + 1 histórico ID 2 INQ-003165 SIN_PUESTO)
      INSERT INTO public.inquilinos (id, dni, nombres, apellidos, saldo_a_favor)
      VALUES (36, '00000036', 'MARGARITA LILIANA', 'LA ROSA LOPEZ', -644.90);
      INSERT INTO public.pagos (codigo_transaccion, inquilino_id, puesto_id, fecha_pago, monto_total, metodo_pago, created_by)
      SELECT 'RIB-36-VIG-' || lpad(g::text, 3, '0'), 36, 157, ('2026-01-10 10:00:00-05'::timestamptz + (g || ' hours')::interval), 50.00, 'Efectivo', '${adminId}'
      FROM generate_series(1, 28) g;
      INSERT INTO public.pagos (codigo_transaccion, inquilino_id, puesto_id, fecha_pago, monto_total, metodo_pago, created_by, deleted_at, anulado_por, motivo_anulacion) VALUES
        ('RIB-36-ANU-001', 36, 157, '2026-01-03 09:00:00-05', 89.90, 'Transferencia', '${adminId}', '2026-12-17 12:00:00-05', '${adminId}', 'Prueba'),
        ('RIB-36-ANU-002', 36, 157, '2026-01-03 09:01:00-05', 5.00, 'Transferencia', '${adminId}', '2026-12-17 12:00:00-05', '${adminId}', 'Prueba'),
        ('RIB-36-ANU-003', 36, 157, '2026-01-03 09:02:00-05', 550.00, 'Transferencia', '${adminId}', '2026-12-17 12:00:00-05', '${adminId}', 'Prueba'),
        ('RIB-36-ANU-004', 36, 157, '2026-12-02 09:00:00-05', 7.00, 'Efectivo', '${adminId}', '2026-12-02 10:00:00-05', '${adminId}', 'Prueba');

      -- Inquilino 205 (205 pagos) & Socio 205 (205 pagos)
      INSERT INTO public.inquilinos (id, dni, nombres, apellidos, saldo_a_favor)
      VALUES (205, '00000205', 'INQ PAGINACION', 'DOSCIENTOS CINCO', 0.00);
      INSERT INTO public.pagos (codigo_transaccion, inquilino_id, puesto_id, fecha_pago, monto_total, metodo_pago, created_by)
      SELECT 'RIB-INQ205-' || lpad(g::text, 3, '0'), 205, 157, ('2026-01-01 08:00:00-05'::timestamptz + (g || ' hours')::interval), 10.00, 'Efectivo', '${adminId}'
      FROM generate_series(1, 205) g;

      INSERT INTO public.socios (id, dni, nombres, apellidos, fecha_ingreso, saldo_a_favor)
      VALUES (205, '90000205', 'SOC PAGINACION', 'DOSCIENTOS CINCO', '2020-01-01', 0.00);
      INSERT INTO public.pagos (codigo_transaccion, socio_id, puesto_id, fecha_pago, monto_total, metodo_pago, created_by)
      SELECT 'RIB-SOC205-' || lpad(g::text, 3, '0'), 205, 158, ('2026-01-01 08:00:00-05'::timestamptz + (g || ' hours')::interval), 15.00, 'Efectivo', '${adminId}'
      FROM generate_series(1, 205) g;

      -- Socio 36 (para recibo ID 3)
      INSERT INTO public.socios (id, dni, nombres, apellidos, fecha_ingreso, saldo_a_favor)
      VALUES (36, '90000036', 'SOCIO TRES SEIS', 'PRUEBA DOC', '2020-01-01', 0.00);

      -- Dos talonarios y recibos históricos: ID 2 y ID 8 comparten folio INQ-003165
      INSERT INTO public.recibos_historicos_talonarios (id, codigo_talonario, serie, tipo_pagador_objetivo, created_by) VALUES
        (1, 'INQ-ENERO-2026', 'INQ', 'inquilino', '${adminId}'),
        (2, 'INQ-FEBRERO-2026', 'INQ', 'inquilino', '${adminId}');

      INSERT INTO public.recibos_historicos (
        id, talonario_id, serie_fisica, numero_fisico, numero_normalizado, fecha_recibo,
        tipo_pagador, inquilino_id, puesto_id, atribucion_estado, estado,
        total_general, subtotal_efectivo, subtotal_transferencia,
        fuente_documento, idempotency_key, idempotency_hash, idempotency_actor, digitado_por
      ) VALUES
        (2, 1, 'INQ', '003165', '3165', '2026-01-03', 'inquilino', 36, NULL, 'SIN_PUESTO', 'RECONOCIDO_FALTANTE', 94.90, 0.00, 94.90, 'Talonario 1', gen_random_uuid(), 'h-2', '${adminId}', '${adminId}'),
        (8, 2, 'INQ', '003165', '3165', '2026-02-03', 'inquilino', 36, NULL, 'SIN_PUESTO', 'REGISTRADO_PENDIENTE', 40.00, 40.00, 0.00, 'Talonario 2', gen_random_uuid(), 'h-8', '${adminId}', '${adminId}');

      INSERT INTO public.recibos_historicos (
        id, talonario_id, serie_fisica, numero_fisico, numero_normalizado, fecha_recibo,
        tipo_pagador, socio_id, puesto_id, atribucion_estado, estado,
        total_general, subtotal_efectivo, subtotal_transferencia,
        fuente_documento, idempotency_key, idempotency_hash, idempotency_actor, digitado_por
      ) VALUES
        (3, 1, 'INQ', '000099', '99', '2026-01-05', 'socio', 36, 158, 'VERIFICADA', 'RECONOCIDO_FALTANTE', 120.00, 120.00, 0.00, 'Talonario 1 Socio', gen_random_uuid(), 'h-3', '${adminId}', '${adminId}');

      INSERT INTO public.recibos_historicos_detalle (recibo_historico_id, linea_numero, concepto_id, concepto_descripcion, periodo_anio, periodo_mes, monto, metodo_pago) VALUES
        (2, 1, 1, 'Luz', 2025, 11, 89.90, 'Transferencia'),
        (2, 2, 2, 'Agua', 2025, 11, 5.00, 'Transferencia'),
        (3, 1, 3, 'Alquiler', 2026, 1, 120.00, 'Efectivo'),
        (8, 1, 2, 'Agua', 2026, 2, 40.00, 'Efectivo');

      SELECT setval('public.recibos_historicos_id_seq', GREATEST((SELECT COALESCE(max(id), 1) FROM public.recibos_historicos), 10));
    `);

    psql(`INSERT INTO public.conceptos(id,nombre,tipo) VALUES (810,'Deuda exclusiva R4','Fijo');
      INSERT INTO public.montos_por_cobrar (socio_id, concepto_id, periodo_anio, periodo_mes, monto, estado, created_by)
      VALUES (36,810,2026,3,22,'Pendiente','${adminId}');`);
    // 2. Start loopback HTTP server serving dist + in-memory proxy to local GoTrue/PostgREST
    let appOrigin = '';
    server = http.createServer(async (req, res) => {
      try {
        const url = new URL(req.url, appOrigin || 'http://127.0.0.1');
        if (url.pathname.startsWith('/auth/v1/') || url.pathname.startsWith('/rest/v1/')) {
          const isAuth = url.pathname.startsWith('/auth/v1/');
          const targetBase = isAuth ? authUrl : restUrl;
          const targetPath = url.pathname.replace(/^\/(auth|rest)\/v1/, '') + url.search;
          const chunks = [];
          for await (const ch of req) chunks.push(ch);
          const bodyBuf = Buffer.concat(chunks);
          const bodyStr = bodyBuf.toString('utf8');
          const entry = { ts: Date.now(), method: req.method, path: targetPath, body: bodyStr };
          reqLog.push(entry);

          if (delayRule && delayRule.match(targetPath, bodyStr)) {
            await new Promise((r) => {
              const t = setTimeout(r, delayRule.ms);
              pendingDelayed.push(() => { clearTimeout(t); r(); });
            });
          }

          const hdrs = { ...req.headers };
          delete hdrs.host;
          delete hdrs['content-length'];
          hdrs.apikey = anonJwt;
          const retenida = respuestaRetenida?.path === targetPath ? respuestaRetenida : undefined;
          if (retenida) respuestaRetenida = undefined;
          const rechazo = retenida?.rechazo;
          const upRes = rechazo ? null : await fetch(`${targetBase}${targetPath}`, {
            method: req.method,
            headers: hdrs,
            body: ['GET', 'HEAD'].includes(req.method) ? undefined : bodyBuf,
          });
          const outBuf = upRes ? Buffer.from(await upRes.arrayBuffer()) : Buffer.from(JSON.stringify(rechazo));
          entry.status = upRes?.status ?? rechazo.status;
          const outHdrs = {
            'Content-Type': upRes?.headers.get('content-type') || 'application/json',
            'Cache-Control': 'no-store',
          };
          if (retenida) {
            retenida.registrar(entry);
            await retenida.pausa;
          }
          res.writeHead(entry.status, outHdrs);
          res.end(outBuf);
          return;
        }

        // Static SPA files
        let filePath = path.join(DIST_DIR, url.pathname === '/' ? 'index.html' : url.pathname);
        if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
          filePath = path.join(DIST_DIR, 'index.html');
        }
        const ext = path.extname(filePath);
        let content = fs.readFileSync(filePath);
        if (ext === '.js') {
          const txt = content.toString('utf8');
          if (txt.includes(PROD_SUPA_URL)) {
            content = Buffer.from(txt.replaceAll(PROD_SUPA_URL, appOrigin), 'utf8');
          }
        }
        res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
        res.end(content);
      } catch (e) {
        res.writeHead(500, { 'Content-Type': 'text/plain' });
        res.end(String(e));
      }
    });
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    appOrigin = `http://127.0.0.1:${server.address().port}`;

    // 3. Launch headless Chrome with CDP
    fs.mkdirSync(userDataDir, { recursive: true });
    chromeProc = spawn(CHROME_PATH, [
      '--headless=new',
      `--remote-debugging-port=${CHROME_PORT}`,
      `--user-data-dir=${userDataDir}`,
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-gpu',
      '--window-size=1440,900',
      `${appOrigin}/signin`,
    ], { stdio: 'ignore' });
    await waitHttp(`http://127.0.0.1:${CHROME_PORT}/json/version`);
    const targets = await (await fetch(`http://127.0.0.1:${CHROME_PORT}/json/list`)).json();
    const pageTarget = targets.find((t) => t.type === 'page');
    cdp = new CDP(pageTarget.webSocketDebuggerUrl);
    await cdp.connect();
    await cdp.send('Page.enable');
    await cdp.send('Runtime.enable');
    await cdp.send('Network.enable');
    await cdp.send('Network.setCacheDisabled', { cacheDisabled: true });

    // 4. Sign in via real GoTrue session and inject into localStorage
    const loginRes = await fetch(`${authUrl}/token?grant_type=password`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', apikey: anonJwt },
      body: JSON.stringify({ email: ADMIN_EMAIL, password: ADMIN_PASS }),
    });
    const session = await loginRes.json();
    if (!session.access_token) throw new Error(`GoTrue login failed: ${JSON.stringify(session)}`);
    const lsKey = 'sb-127-auth-token';
    await cdp.send('Page.navigate', { url: `${appOrigin}/` });
    await sleep(800);
    await cdp.eval(`localStorage.setItem(${JSON.stringify(lsKey)}, ${JSON.stringify(JSON.stringify(session))});`);
    await cdp.send('Page.navigate', { url: `${appOrigin}/inquilinos/205` });
    const loadedInq205 = await cdp.waitForText('de 205 registros', 15000);
    if (!loadedInq205) throw new Error('Failed to load authenticated /inquilinos/205');

    // Helper: navigate via Angular router without full page reload
    const spaNav = async (routePath) => {
      await cdp.eval(`(() => {
        window.history.pushState({}, '', ${JSON.stringify(routePath)});
        window.dispatchEvent(new PopStateEvent('popstate'));
      })()`);
    };

    // Helper: collect all codes on current page
    const getRowCodes = () => cdp.eval(`[...document.querySelectorAll('app-historial-unificado-panel tbody tr')].map(tr => tr.innerText.split('\\t')[2] || tr.innerText.match(/RIB-[A-Z0-9-]+|INQ-\\d+/)?.[0] || '')`);

    const probarR4 = () => comprobarCicloPadron({
      cdp, appOrigin, spaNav, reqLog, record,
      retener(path, rechazo) {
        let registrar;
        let liberar;
        const llegada = new Promise(resolve => { registrar = resolve; });
        const pausa = new Promise(resolve => { liberar = resolve; });
        const prueba = { path, rechazo, registrar, pausa };
        respuestaRetenida = prueba;
        return {
          async arribo() {
            let timeout;
            try {
              return await Promise.race([llegada, new Promise((_, reject) => {
                timeout = setTimeout(() => reject(new Error(`No llegó ${path}`)), 7000);
              })]);
            } finally { clearTimeout(timeout); }
          },
          async liberar() {
            if (respuestaRetenida === prueba) {
              respuestaRetenida = undefined;
              registrar(null);
            }
            liberar();
            return (await llegada)?.status;
          },
        };
      },
    });

    const informarResultados = () => {
      fs.writeFileSync(OUT_JSON, JSON.stringify(results, null, 2));
      const failed = results.filter((r) => !r.ok);
      console.log(`\nE2E TOTAL: ${results.length} | PASS: ${results.length - failed.length} | FAIL: ${failed.length}`);
      if (failed.length > 0) process.exitCode = 1;
    };
    if (SOLO_R4) {
      await probarR4();
      informarResultados();
      return;
    }

    // 5. CA-R2-01 & CA-R2-02: Traverse 205 records (50+50+50+50+5) on ALL 4 surfaces
    const surfaces = [
      { label: 'inquilino-detail', path: '/inquilinos/205', prefix: 'RIB-INQ205-' },
      { label: 'socio-detail', path: '/socios/205', prefix: 'RIB-SOC205-' },
      { label: 'cc-inquilino', path: '/cuenta-corriente/inquilino/205', prefix: 'RIB-INQ205-' },
      { label: 'cc-socio', path: '/cuenta-corriente/socio/205', prefix: 'RIB-SOC205-' },
    ];
    let allFourOk = true;
    const surfaceSummary = [];
    let noResetOnPage2 = true;
    for (const s of surfaces) {
      reqLog.length = 0;
      await cdp.send('Page.navigate', { url: `${appOrigin}${s.path}` });
      await cdp.waitForText('de 205 registros', 15000);
      if (s.label.startsWith('cc-')) {
        await cdp.clickText('button', 'Historial');
        await cdp.waitForText('Página 1 de 5', 10000);
      }
      const seen = new Set();
      const pageSizes = [];
      for (let p = 1; p <= 5; p++) {
        await cdp.waitForText(`Página ${p} de 5`, 10000);
        await sleep(300);
        const codes = await getRowCodes();
        pageSizes.push(codes.length);
        for (const c of codes) seen.add(c);
        if (p === 2) {
          // Verify no unwanted offset=0 reset occurred after clicking Siguiente
          const histCalls = reqLog.filter((r) => r.path.includes('rpc_historial_unificado_persona'));
          const offsets = histCalls.map((r) => { try { return JSON.parse(r.body).p_offset; } catch { return -1; } });
          if (offsets.slice(-1)[0] !== 50 || offsets.filter((o) => o === 0).length > 1) {
            noResetOnPage2 = false;
          }
        }
        if (p < 5) await cdp.clickText('button', 'Siguiente');
      }
      const ok = pageSizes.join(',') === '50,50,50,50,5' && seen.size === 205;
      if (!ok) allFourOk = false;
      surfaceSummary.push(`${s.label}:${pageSizes.join('+')} (unique=${seen.size})`);
    }
    record('CA-R2-01', allFourOk, surfaceSummary.join(' | '));
    record('CA-R2-02', noResetOnPage2, noResetOnPage2 ? 'No offset=0 reset on Siguiente' : 'Detected offset=0 reset');

    // 6. CA-R2-06: On Padrón inquilino 205 page 3 (rows >100), check A4, Ticket, Anular; and CC Editar
    await cdp.send('Page.navigate', { url: `${appOrigin}/inquilinos/205` });
    await cdp.waitForText('Página 1 de 5', 15000);
    await cdp.clickText('button', 'Siguiente');
    await cdp.waitForText('Página 2 de 5', 10000);
    await cdp.clickText('button', 'Siguiente');
    await cdp.waitForText('Página 3 de 5', 10000);
    await sleep(300);
    const hasA4 = await cdp.clickText('app-historial-unificado-panel tbody tr button', 'A4');
    await sleep(400);
    const hasTicket = await cdp.clickText('app-historial-unificado-panel tbody tr button', 'Ticket');
    await sleep(400);
    const rowCodeP3 = (await getRowCodes())[0];
    await cdp.clickText('app-historial-unificado-panel tbody tr button', 'Anular');
    const modalOpenedP3 = await cdp.waitForText(rowCodeP3, 5000);
    await cdp.clickText('button', 'Cancelar');
    record('CA-R2-06', Boolean(hasA4 && hasTicket && modalOpenedP3), `page3_row=${rowCodeP3} A4=${hasA4} Ticket=${hasTicket} AnularModal=${modalOpenedP3}`);

    // 7. CA-R2-05: Slow obtenerPagoPorId on inquilino 205 -> navigate to inquilino 36 -> modal MUST NOT open
    delayRule = { match: (p) => p.includes('/pagos?select=') && p.includes('id=eq.'), ms: 1800 };
    await cdp.clickText('app-historial-unificado-panel tbody tr button', 'Anular');
    await sleep(150);
    await spaNav('/inquilinos/36');
    await cdp.waitForText('LA ROSA LOPEZ', 15000);
    await sleep(2200);
    delayRule = null;
    const modalVisibleOn36 = await cdp.eval(`document.body.innerText.includes('Confirmar Anulación')`);
    record('CA-R2-05', !modalVisibleOn36, modalVisibleOn36 ? 'FAIL: late modal opened on 36' : 'No late modal opened on inquilino 36');

    // 8. CA-R2-03: Slow ERP filter -> switch to Históricos -> Históricos & INQ-003165 stay selected
    reqLog.length = 0;
    delayRule = { match: (p, b) => p.includes('rpc_historial_unificado_persona') && b.includes('"p_origen":"erp"'), ms: 1800 };
    await cdp.clickText('app-historial-unificado-panel button', 'Pagos ERP');
    await sleep(150);
    await cdp.clickText('app-historial-unificado-panel button', 'Históricos');
    await cdp.waitForText('INQ-003165', 10000);
    await sleep(2200);
    delayRule = null;
    const histRowCount = await cdp.eval(`document.querySelectorAll('app-historial-unificado-panel tbody tr').length`);
    const histText = await cdp.eval(`document.querySelector('app-historial-unificado-panel tbody')?.innerText || ''`);
    const origens = reqLog.filter((r) => r.path.includes('rpc_historial_unificado_persona')).map((r) => JSON.parse(r.body).p_origen);
    record(
      'CA-R2-03',
      histRowCount === 2 && histText.includes('INQ-003165') && !origens.includes('todos'),
      `rows=${histRowCount} origens=${JSON.stringify(origens)}`,
    );

    // 9. CA-R2-04: In CC detail, change route 205 -> 36 within same component
    await cdp.send('Page.navigate', { url: `${appOrigin}/cuenta-corriente/inquilino/205` });
    await cdp.waitForText('Pagos ERP Vigentes', 15000);
    await cdp.clickText('button', 'Historial');
    const saw205 = await cdp.waitForText('de 205 registros', 15000);
    reqLog.length = 0;
    await spaNav('/cuenta-corriente/inquilino/36');
    const updatedTo36 = await cdp.waitForText('de 34 registros', 15000);
    const ccRpcs = reqLog.filter((r) => r.path.includes('rpc_historial_unificado_persona')).map((r) => r.body);
    record('CA-R2-04', Boolean(saw205 && updatedTo36), `saw205=${saw205} updated34=${updatedTo36} rpcs=${JSON.stringify(ccRpcs)}`);

    // 10. CA-R2-07: Successive reciboId navigation 2 -> 3 -> 8 inside /pagos/recibos-historicos
    await cdp.send('Page.navigate', { url: `${appOrigin}/pagos/recibos-historicos?reciboId=2` });
    const d2 = await cdp.waitForText('Talonario 1', 15000);
    await spaNav('/pagos/recibos-historicos?reciboId=3');
    const d3 = await cdp.waitForText('000099', 15000);
    await spaNav('/pagos/recibos-historicos?reciboId=8');
    const d8 = await cdp.waitForText('Talonario 2', 15000);
    record('CA-R2-07', Boolean(d2 && d3 && d8), `id2=${d2} id3=${d3} id8(homonimo)=${d8}`);

    // 11. CA-R2-08: Legitimate revision (simulated v2 OBSERVADO in lab) + Actualizar button reflects new state
    psql("UPDATE public.recibos_historicos SET estado = 'OBSERVADO', version_actual = 2 WHERE id = 2;");
    await cdp.send('Page.navigate', { url: `${appOrigin}/inquilinos/36` });
    await cdp.waitForText('INQ-003165', 15000);
    const hasObs = await cdp.waitForText('Observado', 10000);
    await cdp.clickText('button', 'Actualizar');
    await sleep(400);
    const hasObsAfter = await cdp.eval(`document.body.innerText.includes('Observado')`);
    record('CA-R2-08', Boolean(hasObs && hasObsAfter), `before=${hasObs} afterActualizar=${hasObsAfter}`);

    // 12. CA-R2-09: Rapid filter/page changes keep consistent final state
    await cdp.clickText('app-historial-unificado-panel button', 'Pagos ERP');
    await cdp.clickText('app-historial-unificado-panel button', 'Históricos');
    await cdp.clickText('app-historial-unificado-panel button', 'Todos');
    await sleep(600);
    const finalTodos = await cdp.waitForText('de 34 registros', 10000);
    record('CA-R2-09', finalTodos, `finalTodos34=${finalTodos}`);

    // 13. CA-R3-01: Padrón de socios 36 -> 205 (GET perfil demorado 2.2s) -> 36
    await cdp.send('Page.navigate', { url: `${appOrigin}/socios/36` });
    await cdp.waitForText('SOCIO TRES SEIS', 15000);
    delayRule = { match: (p) => p.includes('/socios?') && p.includes('id=eq.205'), ms: 2200 };
    await spaNav('/socios/205');
    await sleep(250);
    await spaNav('/socios/36');
    await cdp.waitForText('SOCIO TRES SEIS', 15000);
    await sleep(2600);
    delayRule = null;
    const socUrl = await cdp.eval('location.pathname');
    const socHeader = await cdp.eval('(document.querySelector("app-socio-detail aside")?.innerText || "").toUpperCase()');
    const socOk = socUrl === '/socios/36' && socHeader.includes('SOCIO TRES SEIS') && !socHeader.includes('DOSCIENTOS CINCO');
    record('CA-R3-01', socOk, `url=${socUrl} has36=${socHeader.includes('SOCIO TRES SEIS')} has205=${socHeader.includes('DOSCIENTOS CINCO')}`);

    // 14. CA-R3-02: Padrón de inquilinos 36 -> 205 (GET perfil demorado 2.2s) -> 36
    await cdp.send('Page.navigate', { url: `${appOrigin}/inquilinos/36` });
    await cdp.waitForText('LA ROSA LOPEZ', 15000);
    delayRule = { match: (p) => p.includes('/inquilinos?') && p.includes('id=eq.205'), ms: 2200 };
    await spaNav('/inquilinos/205');
    await sleep(250);
    await spaNav('/inquilinos/36');
    await cdp.waitForText('LA ROSA LOPEZ', 15000);
    await sleep(2600);
    delayRule = null;
    const inqUrl = await cdp.eval('location.pathname');
    const inqHeader = await cdp.eval('(document.querySelector("app-inquilino-detail aside")?.innerText || "").toUpperCase()');
    const inqOk = inqUrl === '/inquilinos/36' && inqHeader.includes('LA ROSA LOPEZ') && !inqHeader.includes('DOSCIENTOS CINCO');
    record('CA-R3-02', inqOk, `url=${inqUrl} has36=${inqHeader.includes('LA ROSA LOPEZ')} has205=${inqHeader.includes('DOSCIENTOS CINCO')}`);

    // 15. CA-R3-03: Secuencia A -> B -> A (primera visita a 36 lenta, luego 205, luego 36 rápida)
    let delayedOnce = false;
    delayRule = {
      match: (p) => {
        if (!delayedOnce && p.includes('/inquilinos?') && p.includes('id=eq.36')) {
          delayedOnce = true;
          return true;
        }
        return false;
      },
      ms: 2200,
    };
    await spaNav('/inquilinos/205');
    await sleep(100);
    await spaNav('/inquilinos/36'); // visita 1 (lenta)
    await sleep(150);
    await spaNav('/inquilinos/205');
    await sleep(100);
    await spaNav('/inquilinos/36'); // visita 2 (rápida)
    await cdp.waitForText('LA ROSA LOPEZ', 15000);
    await sleep(2500);
    delayRule = null;
    const abaUrl = await cdp.eval('location.pathname');
    const abaHeader = await cdp.eval('(document.querySelector("app-inquilino-detail aside")?.innerText || "").toUpperCase()');
    const abaOk = abaUrl === '/inquilinos/36' && abaHeader.includes('LA ROSA LOPEZ') && !abaHeader.includes('DOSCIENTOS CINCO');
    record('CA-R3-03', abaOk, `url=${abaUrl} has36=${abaHeader.includes('LA ROSA LOPEZ')} has205=${abaHeader.includes('DOSCIENTOS CINCO')} delayedFirst=${delayedOnce}`);

    await probarR4();
    informarResultados();
  } finally {
    for (const fn of pendingDelayed) fn();
    if (cdp) await cdp.close();
    if (chromeProc) try { chromeProc.kill(); } catch { /* ignore */ }
    if (server) try { server.close(); } catch { /* ignore */ }
    try { fs.rmSync(userDataDir, { recursive: true, force: true }); } catch { /* ignore */ }
    for (const name of [REST_NAME, AUTH_NAME, PG_NAME]) {
      try { run('docker', ['rm', '-f', name]); } catch { /* ignore */ }
    }
    try { run('docker', ['network', 'rm', NET]); } catch { /* ignore */ }
  }
}

main().catch((e) => {
  console.error('E2E FATAL:', e);
  process.exit(1);
});
