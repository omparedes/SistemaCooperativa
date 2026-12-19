from pathlib import Path
import re
import subprocess
import time
from uuid import uuid4
REPO=Path(__file__).resolve().parents[2]
D='sigcoop-fin003b1-'+uuid4().hex[:10]
PSQL=['docker','exec','-i',D,'psql','-X','-U','supabase_admin','-d','fin003b1','-v','ON_ERROR_STOP=1','-qAt']
def run(cmd, data=None, check=True, timeout=30):
    result=subprocess.run(cmd,input=data,stdout=subprocess.PIPE,stderr=subprocess.PIPE,timeout=timeout)
    if check and result.returncode:
        raise RuntimeError(result.stderr.decode('utf-8',errors='replace'))
    return result
def sql(source,check=True):
    data=source if isinstance(source,bytes) else source.encode('utf-8')
    data=b"SET client_encoding='UTF8';\n"+data
    return run(PSQL,data,check)
def boot():
    run(['docker','run','-d','--network','none','--name',D,'-e','POSTGRES_PASSWORD=fin003b1-local-only','public.ecr.aws/supabase/postgres:17.12.0.006'])
    for tries in range(40):
        if run(['docker','exec',D,'pg_isready','-U','supabase_admin'],check=False).returncode==0:
            time.sleep(2)
            if run(['docker','exec',D,'pg_isready','-U','supabase_admin'],check=False).returncode==0: break
        time.sleep(1)
    else: raise RuntimeError('PG17 no disponible en 40 intentos.')
    run(['docker','exec',D,'createdb','-U','supabase_admin','fin003b1'])
    sql("""CREATE SCHEMA IF NOT EXISTS auth;
    CREATE TABLE IF NOT EXISTS auth.users (id uuid PRIMARY KEY,email text,raw_user_meta_data jsonb DEFAULT '{}');
    CREATE OR REPLACE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS
    'SELECT nullif(current_setting(''request.jwt.claim.sub'', true), '''')::uuid';
    GRANT USAGE ON SCHEMA auth TO authenticated, anon;""")
    excluded=set('3 4 7 11 26 27 28 29 35 36 37 38 39 40 48 49 50 51 52 53 54 55 56 57 58 59 62 63 64 66 67 68 69 70 71 72 73 74 75 76 77 78 83 89 90 91 92 93 99'.split())
    for path in sorted((REPO/'supabase/migrations').glob('*.sql')):
        m=re.match(r'^(\d{5})_',path.name)
        if not m or str(int(m[1])) in excluded or int(m[1])>106: continue
        if int(m[1])==42:
            sql("INSERT INTO public.giros(id,nombre) VALUES (-999,'Pre42'); INSERT INTO public.puestos(id,codigo_puesto,giro_id) VALUES(-999,'PRE-01',-999);")
        try: sql(path.read_text('utf-8-sig'))
        except Exception as err: raise RuntimeError(path.name) from err
        if int(m[1])==43:
            sql('DELETE FROM public.puestos WHERE id=-999; DELETE FROM public.giros WHERE id=-999;')
    print('PG17 local, base estructural y migraciones 00105–00106 aplicadas, sin importar datos de producción.',flush=True)
if __name__=='__main__': boot()
