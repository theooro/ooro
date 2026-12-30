#!/usr/bin/env python3
"""Run opt-in API suites in fresh schemas on the documented LOCAL QA cluster.
No remote DB is accepted. Existing schemas and roles are never removed.
Evidence and synthetic credentials stay outside the repository.
"""
import json, os, pathlib, secrets, subprocess, sys, time
ROOT = pathlib.Path(__file__).resolve().parents[2]
OUT = ROOT.parent / ('p0-integration-' + str(time.time_ns()))
OUT.mkdir(mode=0o700)
SOCKET = str(ROOT.parent / 'screenQA')
ROLE = 'p0_' + secrets.token_hex(6)
PASSWORD = secrets.token_hex(24)
def sql(database, statement):
    return subprocess.run(['psql', '-X', '-v', 'ON_ERROR_STOP=1', '-h', SOCKET, '-p', '55432', '-U', 'varneeth', '-d', database], input=statement, text=True, capture_output=True, check=True)
sql('postgres', f"CREATE ROLE {ROLE} LOGIN PASSWORD '{PASSWORD}';")
flags = ['ADMIN_AUTH', 'DEVICEOS', 'DEVICEOS_APPLICATIONS', 'DEVICEOS_RELEASE', 'LAYOUT_STUDIO', 'HIRING', 'DRIVER_AUTH', 'DISPLAY_SPONSOR', 'AUDIT_FILTER']
suites = {
 'ooro_test': ['admin-auth', 'admin-management', 'deviceos', 'deviceos-applications', 'deviceos-release', 'layout-studio', 'hiring', 'driver-auth', 'display-sponsor-slot', 'delivery', 'payout', 'partner-runtime', 'partner-webhook-transport', 'deviceos-service-applications', 'live-layout'],
 'ooro_audit': ['audit-log', 'creative-submission-scheduling', 'operations', 'three-zone-layout'],
}
results = []
for database, names in suites.items():
    sql(database, f'GRANT CREATE ON DATABASE {database} TO {ROLE};')
    for name in names:
        if len(sys.argv) > 1 and name not in sys.argv[1:]: continue
        schema = 'p0_' + secrets.token_hex(8)
        sql(database, f'CREATE SCHEMA {schema} AUTHORIZATION {ROLE};')
        env = dict(os.environ, NODE_ENV='test', DOTENV_CONFIG_PATH='/dev/null', DATABASE_URL=f'postgresql://{ROLE}:{PASSWORD}@127.0.0.1:55432/{database}?schema={schema}',
          OORO_LIVE_LAYOUT_TESTS='true', OORO_DELIVERY_TESTS='true', OORO_INTEGRATION_TESTS='true', OORO_PARTNER_RUNTIME_TESTS='true',
          OORO_DEVICEOS_ALLOW_DISPOSABLE_TCP_DB='true', DEVICEOS_TEST_APK_PATH=str(ROOT/'apps/screen-android/app/build/outputs/apk/debug/app-debug.apk'),
          DEVICEOS_AAPT2_PATH='/home/varneeth/Android/Sdk/build-tools/35.0.0/aapt2', DEVICEOS_APKSIGNER_PATH='/home/varneeth/Android/Sdk/build-tools/35.0.0/apksigner',
          DOCUMENT_STORAGE_DIR=str(OUT/'documents'), DEVICEOS_STORAGE_DIR=str(OUT/'apks'), EMAIL_PROVIDER_API_KEY='')
        for flag in flags: env['OORO_'+flag+'_INTEGRATION_TESTS']='true'
        with (OUT/(name+'-migration.log')).open('w') as log:
            migration = subprocess.run(['pnpm','exec','prisma','migrate','deploy'],cwd=ROOT/'apps/api',env=env,stdout=log,stderr=subprocess.STDOUT)
        if migration.returncode: results.append(dict(suite=name,migration=migration.returncode)); continue
        with (OUT/(name+'.log')).open('w') as log:
            service = ROOT / ('apps/deviceos-api' if name == 'deviceos-service-applications' else 'apps/api')
            filename = 'applications' if name == 'deviceos-service-applications' else name
            suffix = '.test.ts' if name == 'partner-webhook-transport' else '.integration.test.ts'
            test = subprocess.run(['node','--test','--import','tsx','src/'+filename+suffix],cwd=service,env=env,stdout=log,stderr=subprocess.STDOUT)
        results.append(dict(suite=name,exit=test.returncode))
        print(name, test.returncode, flush=True)
        (OUT/'results.json').write_text(json.dumps(results,indent=2))
print('EVIDENCE', OUT, flush=True)
sys.exit(int(any(r.get('exit',1) for r in results)))
