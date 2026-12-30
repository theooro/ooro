import assert from 'node:assert/strict'
import test from 'node:test'
import { spawnSync } from 'node:child_process'
import { chmod, mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { randomBytes } from 'node:crypto'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const url = /@127\.0\.0\.1:\d+\/(ooro_test|opsafe_)/.test(process.env.DATABASE_URL ?? '') ? new URL(process.env.DATABASE_URL!) : null
const enabled = process.env.OORO_BACKUP_TESTS === 'true' && url !== null
const script = (name: string) => fileURLToPath(new URL(`../../../scripts/backup/${name}`, import.meta.url))

test('encrypted backup restores only into an empty disposable database and is verified', { skip: !enabled }, async (t) => {
  const work = await mkdtemp(path.join(tmpdir(), 'ooro-backup-test-'))
  const id = randomBytes(4).toString('hex')
  const [source, target, plain, live] = [`opsafe_source_${id}`, `opsafe_restore_${id}`, `opsafe_other_${id}`, `opsafe_restore_prod_${id}`]
  const passphrase = randomBytes(24).toString('hex')
  const passphraseFile = path.join(work, 'passphrase')
  await writeFile(passphraseFile, `${passphrase}\n`, { mode: 0o600 })
  const env = (database: string, extra: Record<string, string> = {}) => ({
    ...process.env, PGHOST: url!.hostname, PGPORT: url!.port, PGUSER: url!.username, PGPASSWORD: url!.password,
    PGDATABASE: database, BACKUP_PASSPHRASE_FILE: passphraseFile, ...extra,
  })
  const run = (command: string, args: string[], database: string, extra?: Record<string, string>) => {
    const result = spawnSync(command, args, { env: env(database, extra), encoding: 'utf8', timeout: 120_000 })
    const output = `${result.stdout}${result.stderr}`
    assert.ok(!output.includes(passphrase), 'the passphrase must never be printed')
    return { status: result.status, output }
  }
  const sql = (database: string, statement: string) => {
    const result = run('psql', ['-XqAt', '-v', 'ON_ERROR_STOP=1', '-c', statement], database)
    assert.equal(result.status, 0, result.output)
    return result.output.trim()
  }
  const tables = (database: string) => sql(database, "SELECT count(*) FROM pg_tables WHERE schemaname = 'public'")
  t.after(async () => {
    for (const database of [source, target, plain, live]) sql('postgres', `DROP DATABASE IF EXISTS ${database}`)
    await rm(work, { recursive: true, force: true })
  })
  for (const database of [source, target, plain, live]) sql('postgres', `CREATE DATABASE ${database}`)
  sql(source, `CREATE TABLE "CampaignLedger" (id int PRIMARY KEY, "amountMinor" bigint NOT NULL, note text);
    INSERT INTO "CampaignLedger" VALUES (1, 1500, 'synthetic-plaintext-marker'), (2, -250, 'second')`)

  const help = run(script('backup.sh'), ['--help'], source)
  assert.equal(help.status, 0)
  assert.match(help.output, /not .*point-in-time/i)

  const out = path.join(work, 'out')
  await chmod(passphraseFile, 0o644)
  assert.notEqual(run(script('backup.sh'), [out], source).status, 0, 'a readable passphrase file is refused')
  await chmod(passphraseFile, 0o600)
  assert.notEqual(run(script('backup.sh'), [out], source, { BACKUP_PASSPHRASE_FILE: path.join(work, 'absent') }).status, 0)

  const backup = run(script('backup.sh'), [out], source)
  assert.equal(backup.status, 0, backup.output)
  const files = (await readdir(out)).sort()
  assert.equal(files.length, 2, files.join())
  const dump = path.join(out, files.find(name => name.endsWith('.dump.gpg'))!)
  const manifest = dump.replace(/\.dump\.gpg$/, '.manifest.gpg')
  for (const file of [dump, manifest]) assert.equal((await stat(file)).mode & 0o077, 0, file)
  assert.ok(!(await readFile(dump)).includes('synthetic-plaintext-marker'))

  const restore = (database: string, extra?: Record<string, string>) => run(script('restore-verify.sh'), [dump], database, extra)
  for (const database of [plain, live, `host=127.0.0.1 dbname=${target}`]) {
    const refused = restore(database)
    assert.notEqual(refused.status, 0, database)
    assert.match(refused.output, /refus/i)
  }
  assert.equal(tables(plain), '0')
  assert.equal(tables(live), '0')

  const wrong = path.join(work, 'wrong')
  await writeFile(wrong, `${'x'.repeat(32)}\n`, { mode: 0o600 })
  assert.notEqual(restore(target, { BACKUP_PASSPHRASE_FILE: wrong }).status, 0)
  assert.equal(tables(target), '0')

  const restored = restore(target)
  assert.equal(restored.status, 0, restored.output)
  assert.match(restored.output, /verified/i)
  assert.equal(sql(target, 'SELECT sum("amountMinor") FROM "CampaignLedger"'), '1250')

  const again = restore(target)
  assert.notEqual(again.status, 0)
  assert.match(again.output, /not empty/i)
  assert.equal(sql(target, 'SELECT count(*) FROM "CampaignLedger"'), '2')

  // A backup whose recorded totals differ from what restores must fail verification.
  const gpg = ['--batch', '--quiet', '--no-symkey-cache', '--pinentry-mode', 'loopback', '--passphrase-file', passphraseFile, '--homedir', work]
  const text = run('gpg', [...gpg, '--decrypt', manifest], source)
  assert.match(text.output, /sum public\.CampaignLedger\.amountMinor = 1250/)
  const altered = path.join(work, 'altered')
  await writeFile(altered, text.output.replace('amountMinor = 1250', 'amountMinor = 1251'))
  assert.equal(run('gpg', [...gpg, '--yes', '--symmetric', '--output', manifest, altered], source).status, 0)
  spawnSync('gpgconf', ['--homedir', work, '--kill', 'all'])
  sql('postgres', `DROP DATABASE ${target}`)
  sql('postgres', `CREATE DATABASE ${target}`)
  const mismatch = restore(target)
  assert.notEqual(mismatch.status, 0)
  assert.match(mismatch.output, /does not match/i)
})
