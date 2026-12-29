import assert from 'node:assert/strict'
import test from 'node:test'
import { execFile } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { cp, mkdtemp, readdir, rm } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'

const enabled = process.env.OORO_DELIVERY_TESTS === 'true' && /ooro_test/.test(process.env.DATABASE_URL ?? '')
const run = promisify(execFile)
const prismaCli = createRequire(import.meta.url).resolve('prisma/build/index.js')
const api = fileURLToPath(new URL('..', import.meta.url))
const migration = '20261231091100_money_workflow'

/** A database migrated to just before the money workflow, on the disposable test server. */
async function rehearsal() {
  const name = `revfin_ooro_test_mig_${randomBytes(4).toString('hex')}`
  const target = new URL(process.env.DATABASE_URL!); target.pathname = `/${name}`
  const server = new URL(process.env.DATABASE_URL!); server.search = ''
  const plain = new URL(server); plain.pathname = `/${name}`
  const psql = async (url: URL, ...args: string[]) => (await run('psql', [url.href, '-X', '-At', '-v', 'ON_ERROR_STOP=1', ...args])).stdout.trim()
  const directory = await mkdtemp(join(tmpdir(), 'ooro-preflight-'))
  const migrations = join(api, 'prisma/migrations')
  const add = async (wanted: (entry: string) => boolean) => { for (const entry of await readdir(migrations)) if (wanted(entry)) await cp(join(migrations, entry), join(directory, 'migrations', entry), { recursive: true }) }
  const prisma = (...args: string[]) => run(process.execPath, [prismaCli, 'migrate', ...args, '--schema', join(directory, 'schema.prisma')], { cwd: directory, env: { ...process.env, DATABASE_URL: target.href } })
    .then(result => result.stdout, (error: { stdout: string; stderr: string }) => { throw new Error(`${error.stdout}\n${error.stderr}`) })
  await psql(server, '-c', `CREATE DATABASE ${name}`)
  await cp(join(api, 'prisma/schema.prisma'), join(directory, 'schema.prisma'))
  await add(entry => entry < migration || entry === 'migration_lock.toml')
  await prisma('deploy')
  return {
    sql: (statement: string) => psql(plain, '-c', statement),
    script: (file: string) => psql(plain, '-f', join(api, 'scripts', file)),
    prisma, addRest: () => add(entry => entry >= migration),
    drop: async () => { await psql(server, '-c', `DROP DATABASE ${name} WITH (FORCE)`); await rm(directory, { recursive: true, force: true }) },
  }
}

const driver = '00000000-0000-4000-8000-000000000001', ride = '00000000-0000-4000-8000-000000000002'
const earning = (rideId: string, amount: number, type = 'AD_EARNING') => `INSERT INTO "EarningEntry" (id, "driverId", "rideId", type, "amountMinor") VALUES (gen_random_uuid(), '${driver}', '${rideId}', '${type}', ${amount})`
const ledger = `SELECT coalesce(string_agg(row_to_json(e)::text, '|' ORDER BY id), '') FROM "EarningEntry" e`
const payouts = `SELECT string_agg(concat_ws(',', id, "providerRef", "amountMinor", status), '|' ORDER BY id) FROM "Payout"`

test('duplicate ride earnings are listed, and the documented recovery migrates without touching a ledger row', { skip: !enabled, timeout: 300_000 }, async () => {
  const db = await rehearsal()
  try {
    await db.sql(`INSERT INTO "User" (id, "updatedAt") VALUES ('${driver}', now());
      INSERT INTO "Driver" (id, "userId", "updatedAt") VALUES ('${driver}', '${driver}', now());
      INSERT INTO "Ride" (id, "driverId", provider, source, "updatedAt") VALUES ('${ride}', '${driver}', 'OORO_NATIVE', 'SYNTHETIC', now());
      INSERT INTO "PayoutMethod" (id, "driverId", type, "maskedValue", "secretRef") VALUES ('${driver}', '${driver}', 'UPI', 'x***', 'synthetic');
      INSERT INTO "Payout" (id, "driverId", "payoutMethodId", "amountMinor", "providerRef", "idempotencyKey", "updatedAt") SELECT gen_random_uuid(), '${driver}', '${driver}', 500, 'REF-1', 'key-' || n, now() FROM generate_series(1, 2) n;
      ${earning(ride, 700)}; ${earning(ride, 700)}; ${earning(ride, 900)}`)
    const before = await db.sql(ledger), paid = await db.sql(payouts)

    await db.addRest()
    await assert.rejects(db.prisma('deploy'), /23505/)
    await assert.rejects(db.prisma('deploy'), /P3009/)
    assert.equal(await db.sql(`SELECT count(*) FROM information_schema.columns WHERE table_name = 'PayoutMethod' AND column_name = 'status'`), '0', 'the failed migration must leave nothing behind')

    const listed = await db.script('preflight-money-workflow.sql')
    assert.match(listed, new RegExp(`${ride}\\|3\\|2300`))
    assert.match(listed, /REF-1\|2\|1000/)
    assert.equal(await db.sql(ledger), before)

    await db.script('recover-money-workflow.sql')
    assert.equal(await db.sql(ledger), before)
    assert.equal(await db.sql(payouts), paid)
    // The guard still stands for the ride with history and for every ride after it.
    await assert.rejects(db.sql(earning(ride, 1)), /EarningEntry_ride_ad_earning_key/)
    const next = '00000000-0000-4000-8000-000000000003'
    await db.sql(`INSERT INTO "Ride" (id, "driverId", provider, source, "updatedAt") VALUES ('${next}', '${driver}', 'OORO_NATIVE', 'SYNTHETIC', now()); ${earning(next, 100)}`)
    await assert.rejects(db.sql(earning(next, 100)), /EarningEntry_ride_ad_earning_key/)
    await assert.rejects(db.sql(`INSERT INTO "Payout" (id, "driverId", "payoutMethodId", "amountMinor", "providerRef", "idempotencyKey", "updatedAt") VALUES (gen_random_uuid(), '${driver}', '${driver}', 1, 'REF-1', 'key-3', now())`), /Payout_providerRef_key/)

    await db.prisma('resolve', '--applied', migration)
    await db.prisma('deploy')
    assert.match(await db.prisma('status'), /up to date/i)
    // Every row is still there with its amount; the later migration holds the unpaid ones for Finance.
    assert.equal(await db.sql(`SELECT string_agg(concat_ws(',', "amountMinor", status), '|' ORDER BY "amountMinor") FROM "EarningEntry" WHERE "rideId" = '${ride}'`), '700,HELD|700,HELD|900,HELD')
  } finally {
    await db.drop()
  }
})
