import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readFileSync, readdirSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { fileURLToPath } from 'node:url'

const enabled = process.env.OORO_CODEX_FINANCE_TESTS === 'true' && /^postgresql:\/\/[^@]+@127\.0\.0\.1:56483\/codex_finance_ooro_test(?:\?|$)/.test(process.env.DATABASE_URL ?? '')
const api = fileURLToPath(new URL('..', import.meta.url))
const migrations = `${api}/prisma/migrations`
const boundary = '20261231091100_money_workflow'
const server = ['-h', '127.0.0.1', '-p', '56483', '-U', 'varneeth']
const sql = (database: string, input: string, transaction = true) => spawnSync('psql', [...server, '-d', database, '-XAt', '-v', 'ON_ERROR_STOP=1', ...(transaction ? ['--single-transaction'] : [])], { input, encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 })
const ok = (database: string, input: string, transaction = true) => { const r = sql(database, input, transaction); assert.equal(r.status, 0, r.stderr); return r.stdout }

test('independent migration replay: duplicates survive recovery and old writers remain quarantined', { skip: !enabled, timeout: 120_000 }, () => {
  const name = `codex_migration_ooro_test_${randomUUID().replaceAll('-', '')}`
  ok('postgres', `CREATE DATABASE ${name}`, false)
  try {
    const versions = readdirSync(migrations).filter(n => n !== 'migration_lock.toml').sort()
    for (const version of versions.filter(n => n < boundary)) ok(name, readFileSync(`${migrations}/${version}/migration.sql`, 'utf8'), false)
    const driver = randomUUID(), ride = randomUUID(), method = randomUUID()
    ok(name, `INSERT INTO "User" (id,"updatedAt") VALUES ('${driver}',now());
      INSERT INTO "Driver" (id,"userId","updatedAt") VALUES ('${driver}','${driver}',now());
      INSERT INTO "Ride" (id,"driverId",provider,source,"updatedAt") VALUES ('${ride}','${driver}','OORO_NATIVE','SYNTHETIC',now());
      INSERT INTO "PayoutMethod" (id,"driverId",type,"maskedValue","secretRef") VALUES ('${method}','${driver}','UPI','synthetic','synthetic');
      INSERT INTO "EarningEntry" (id,"driverId","rideId",type,"amountMinor",status) VALUES
        (gen_random_uuid(),'${driver}','${ride}','AD_EARNING',701,'PENDING'),
        (gen_random_uuid(),'${driver}','${ride}','AD_EARNING',902,'AVAILABLE');
      INSERT INTO "Payout" (id,"driverId","payoutMethodId","amountMinor",status,"providerRef","idempotencyKey","updatedAt") VALUES (gen_random_uuid(),'${driver}','${method}',902,'COMPLETED','SYNTHETIC-PAID','SYNTHETIC-KEY',now());`)
    const before = ok(name, `SELECT id,"amountMinor",status FROM "EarningEntry" ORDER BY id`)
    const preflight = ok(name, readFileSync(`${api}/scripts/preflight-money-workflow.sql`, 'utf8'), false)
    assert.match(preflight, new RegExp(`${ride}\\|2\\|1603`))
    assert.equal(ok(name, `SELECT id,"amountMinor",status FROM "EarningEntry" ORDER BY id`), before)
    assert.notEqual(sql(name, readFileSync(`${migrations}/${boundary}/migration.sql`, 'utf8')).status, 0)
    assert.equal(ok(name, `SELECT count(*) FROM information_schema.columns WHERE table_name='PayoutMethod' AND column_name='status'`).trim(), '0')
    ok(name, readFileSync(`${api}/scripts/recover-money-workflow.sql`, 'utf8'), false)
    assert.equal(ok(name, `SELECT id,"amountMinor",status FROM "EarningEntry" ORDER BY id`), before)
    assert.notEqual(sql(name, `INSERT INTO "EarningEntry" (id,"driverId","rideId",type,"amountMinor") VALUES (gen_random_uuid(),'${driver}','${ride}','AD_EARNING',1)`).status, 0)
    for (const version of versions.filter(n => n > boundary)) ok(name, readFileSync(`${migrations}/${version}/migration.sql`, 'utf8'), false)
    assert.equal(ok(name, `SELECT "amountMinor",status FROM "EarningEntry" ORDER BY "amountMinor"`).trim(), '701|HELD\n902|AVAILABLE')
    ok(name, `INSERT INTO "EarningEntry" (id,"driverId","rideId",type,"amountMinor",status) VALUES (gen_random_uuid(),'${driver}','${ride}','AD_EARNING',333,'AVAILABLE')`)
    assert.equal(ok(name, `SELECT type,status,"amountMinor" FROM "EarningEntry" WHERE metadata->>'legacyAmountMinor'='333'`).trim(), 'LEGACY_HELD|HELD|0')
  } finally { ok('postgres', `DROP DATABASE ${name} WITH (FORCE)`, false) }
})
