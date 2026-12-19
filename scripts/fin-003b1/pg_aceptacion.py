from concurrent.futures import ThreadPoolExecutor
import json
from uuid import UUID
from pg_local import REPO, sql, run, D, boot
ADMIN='11111111-1111-4111-8111-111111111111'
C1='22222222-2222-4222-8222-222222222222'
C2='33333333-3333-4333-8333-333333333333'
ASST='44444444-4444-4444-8444-444444444444'
INACTIVE='55555555-5555-4555-8555-555555555555'
def value(query):
    return sql(query).stdout.decode('utf-8').strip().splitlines()[-1]
def role(uid,query):
    return f"SET ROLE authenticated; SET request.jwt.claim.sub='{uid}';\n"+query
def role_json(uid,query):
    return json.loads(value(role(uid,query)))
def fails(uid,query,reason):
    r=sql(role(uid,query),check=False)
    assert r.returncode and reason in r.stderr.decode('utf-8'),r.stderr.decode('utf-8')
def key(n): return str(UUID(int=n))
def payload(data): return "'"+json.dumps(data,ensure_ascii=False).replace("'","''")+"'::jsonb"
def doc(num,method=None,evidence=None):
    return dict(talonario_id=700,numero_fisico=num,fecha_recibo='2026-01-31',periodo='2026-01',
        descripcion='Regularización de cobranza',importe_documental=129.90,fuente_documento='Talonario físico',
        metodo_pago=method,evidencia=evidence)
def create(num,n,method=None,evidence=None):
    return f"SELECT public.rpc_rh_guardar_regularizacion({payload(doc(num,method,evidence))},p_idempotency_key=>'{key(n)}');"
def ordinary(num,n):
    return f"""SELECT public.rpc_rh_registrar_recibo(700,'{num}','2026-01-31','socio',700,NULL,NULL,NULL,NULL,
      '[{{"concepto_descripcion":"Prueba sintética","metodo_pago":"Efectivo","monto":10,"periodo_anio":2026,"periodo_mes":1}}]'::jsonb,
      p_idempotency_key=>'{key(n)}');"""
def report(uid):
    return role_json(uid,"SELECT public.rpc_rh_reporte_ingresos('2026-01-01','2026-01-31',700);")
def fingerprint():
    tables=['pagos','socios','inquilinos','montos_por_cobrar','detalle_pagos','caja_aperturas','caja_ajustes','cierres_periodo_contable','movimientos_bancarios','recaudacion_abonos']
    return value('SELECT jsonb_build_object('+','.join(f"'{t}',(SELECT md5(coalesce(jsonb_agg(to_jsonb(x) ORDER BY id)::text,'')) FROM public.{t} x)" for t in tables)
                 +",'RIB',(SELECT concat(last_value,':',is_called) FROM public.seq_codigo_transaccion));")
def yes(message): print('PASS '+message,flush=True)
def main():
    sql(f"""INSERT INTO auth.users(id,email) VALUES
      ('{ADMIN}','admin@example.invalid'),('{C1}','caja1@example.invalid'),('{C2}','caja2@example.invalid'),
      ('{ASST}','asistente@example.invalid'),('{INACTIVE}','inactivo@example.invalid') ON CONFLICT DO NOTHING;
      UPDATE public.perfiles SET rol='Administrador' WHERE id='{ADMIN}';
      UPDATE public.perfiles SET rol='Caja' WHERE id IN ('{C1}','{C2}','{INACTIVE}');
      UPDATE public.perfiles SET activo=false WHERE id='{INACTIVE}';
      INSERT INTO public.socios(id,nombres,apellidos,dni,fecha_ingreso) VALUES (700,'Socio','Sintético','90000700','2026-01-01') ON CONFLICT DO NOTHING;
      INSERT INTO public.recibos_historicos_talonarios(id,codigo_talonario,serie,tipo_pagador_objetivo,rango_desde,rango_hasta)
      VALUES (700,'TEST-SOC','SOC','socio',1,100) ON CONFLICT DO NOTHING;""")
    before=fingerprint()
    assert value("SELECT current_setting('server_encoding');")=='UTF8'
    legacy=role_json(C1,ordinary('0001',1))
    legacy_id=legacy['recibo_id']
    prior=value(f"SELECT to_jsonb(r)::text FROM public.recibos_historicos r WHERE id={legacy_id};")
    migration=next((REPO/'supabase/migrations').glob('00107_*.sql'))
    raw=migration.read_bytes()
    assert raw.decode('utf-8',errors='strict').encode('utf-8')==raw and not raw.startswith(b'\xef\xbb\xbf')
    sql(raw)
    assert value("SELECT public.fn_rh_regularizacion_habilitada();")=='t'
    assert value(f"SELECT (to_jsonb(r)-'regularizacion_tarjetas')::text FROM public.recibos_historicos r WHERE id={legacy_id};")==prior
    yes('00107 conserva íntegra una captura de 00106 y habilita la capacidad')
    one=role_json(C1,create('0002',2))
    role_json(C2,create('0003',3,'Transferencia','Archivo sintético'))
    assert legacy['total_general']==10 and one['numero_fisico']=='0002'
    cab=role_json(C1,f"SELECT public.rpc_rh_obtener_detalle({one['recibo_id']});")['cabecera']
    assert cab['socio_id'] is None and cab['puesto_id'] is None and cab['total_general']==0
    assert cab['regularizacion_tarjetas']['metodo_pago'] is None
    assert cab['regularizacion_tarjetas']['descripcion']=='Regularización de cobranza'
    yes('registro individual y consolidado en talonario SOC, ceros, UTF-8, importe separado y método desconocido')
    fails(C1,create('4',4,'Efectivo'),'evidencia')
    fails(C1,create('0001',5),'Duplicado')
    fails(C1,ordinary('2',6),'Duplicado')
    fails(C1,create('0000',7),'fuera')
    assert role_json(C1,create('0002',2))['idempotente']
    fails(C2,create('0002',2),'otro contenido o usuario')
    fails(C1,create('0007',2),'otro contenido o usuario')
    yes('duplicados cruzados, rango e idempotencia con actor y contenido')
    with ThreadPoolExecutor(max_workers=2) as pool:
        calls=[pool.submit(sql, role(uid,query),False)
               for uid,query in [(C1,ordinary('0005',9)),(C2,create('5',10))]]
        results=[call.result() for call in calls]
    assert sorted(r.returncode for r in results)==[0,3]
    assert any(b'Duplicado' in r.stderr for r in results)
    with ThreadPoolExecutor(max_workers=2) as pool:
        calls=[pool.submit(role_json,C1,create('0006',11)) for _ in range(2)]
        done=[call.result() for call in calls]
    assert done[0]['recibo_id']==done[1]['recibo_id'] and sorted(t['idempotente'] for t in done)==[False,True]
    yes('dos sesiones PostgreSQL reales: colisión cruzada y reenvío simultáneo de la misma solicitud')
    rid=one['recibo_id']
    edit_doc=doc('0002','Efectivo','Archivo sintético')
    edit_doc.update(descripcion='Edición auditada',importe_documental=150.15)
    edit=f"""SELECT public.rpc_rh_guardar_regularizacion({payload(edit_doc)},
      p_recibo_id=>{rid},p_expected_updated_at=>'{cab['updated_at']}',p_motivo=>'Corrección de evidencia');"""
    fails(C2,edit,'no puede editar')
    assert role_json(C1,edit)['version_actual']==2
    fails(C1,edit,'documento cambió')
    detail=role_json(ASST,f"SELECT public.rpc_rh_obtener_detalle({rid});")
    assert detail['detalle']==[] and detail['versiones'][0]['motivo']=='Corrección de evidencia'
    assert detail['versiones'][0]['snapshot_despues']['regularizacion_tarjetas']['importe_documental']==150.15
    assert value(f"SELECT count(*) FROM public.audit_logs WHERE table_name='recibos_historicos' AND record_id='{rid}' AND motivo='Corrección de evidencia';")=='1'
    fails(ASST,create('0010',12),'Acceso denegado')
    fails(INACTIVE,create('0010',12),'Acceso denegado')
    anon=sql("SET ROLE anon; "+create('0010',12),False)
    assert anon.returncode and b'permission denied' in anon.stderr
    assert not value("SELECT has_table_privilege('authenticated','public.recibos_historicos','UPDATE');")=='t'
    yes('edición propia con OCC, versiones y auditoría; permisos de Caja ajena, Asistente, inactivo y anónimo')
    rev=lambda state: f"SELECT public.rpc_rh_revisar_estado_recibo({rid},'{state}','Revisión sintética');"
    fails(C1,rev('ANULADO'),'Acceso denegado')
    fails(ADMIN,rev('RECONOCIDO_FALTANTE'),'solo admite revisión')
    fails(ADMIN,rev('CONCILIADO_EXISTENTE'),'solo admite revisión')
    assert role_json(ADMIN,rev('OBSERVADO'))['estado']=='OBSERVADO'
    assert role_json(ADMIN,rev('ANULADO'))['estado']=='ANULADO'
    assert role_json(ADMIN,rev('REGISTRADO_PENDIENTE'))['estado']=='REGISTRADO_PENDIENTE'
    yes('revisión, anulación y reversión documentales; rechazo del reconocimiento y conciliación')
    find=role_json(C1,"SELECT public.rpc_rh_listar_recibos(p_texto=>'Edición auditada',p_metodo_pago=>'Efectivo',p_tipo_pagador=>'regularizacion_tarjetas');")
    assert find['total_count']==1 and find['items'][0]['id']==rid
    panel=role_json(C1,"SELECT public.rpc_rh_panel_avance(p_talonario_id=>700,p_mes_meta=>1);")
    assert panel['regularizaciones_tarjetas']>=3 and panel['recibos_individuales']>=1
    assert panel['total_documentos']==panel['regularizaciones_tarjetas']+panel['recibos_individuales']
    assert 2 not in panel['faltantes_numeracion'] and 3 not in panel['faltantes_numeracion']
    rep=report(C1)
    assert rep['historico_reconocido_faltante']['total']==0 and rep['historico_conciliado_sin_duplicar']['total']==0
    assert any(x['importe_documental']==150.15 for x in rep['regularizaciones_tarjetas'])
    assert rep['historico_provisional_pendiente']['total']==panel['recibos_individuales']*10
    assert fingerprint()==before
    yes('búsqueda, avance/folio, reporte separado y huella financiera y RIB idénticas')
    sql((REPO/'supabase/rollback/00107_rollback.sql').read_text(encoding='utf-8'))
    assert value("SELECT public.fn_rh_regularizacion_habilitada();")=='f'
    fails(C1,create('0010',12),'permission denied')
    fails(ADMIN,rev('ANULADO'),'deshabilitada')
    assert report(C1)==rep
    assert role_json(C1,ordinary('0010',15))['total_general']==10
    assert fingerprint()==before
    yes('rollback preserva documentos, folios, reporte y flujo ordinario')
if __name__ == '__main__':
    try:
        boot()
        main()
    finally:
        run(['docker','rm','-f',D],check=False)
