import assert from 'node:assert/strict'
import test from 'node:test'
import { randomUUID } from 'node:crypto'
import { performance } from 'node:perf_hooks'
import { prisma } from './prisma.js'
import { app } from './server.js'
import { issueTokens } from './http.js'

const enabled = process.env.OORO_DELIVERY_TESTS === 'true' && /ooro_test/.test(process.env.DATABASE_URL ?? '')

test('the screen list reads each screen\'s latest records, however long the history', { skip: !enabled }, async () => {
  const run = randomUUID().slice(0, 8)
  const screens = Array.from({ length: 50 }, (_, index) => ({ id: randomUUID(), deviceId: `history-${run}-${index}`, name: `History ${index}`, state: 'ONLINE' }))
  const ids: string[] = screens.map(item => item.id)
  const admin = await prisma.user.create({ data: { email: `history-${run}@example.test`, role: 'SUPER_ADMIN', accountStatus: 'ACTIVE' } })
  await prisma.display.createMany({ data: screens })
  // Newest first, so the latest row of each screen carries the newest version.
  await prisma.$executeRaw`INSERT INTO "DisplayHeartbeat" (id, "displayId", "occurredAt", "receivedAt", "manifestVersion") SELECT gen_random_uuid(), d.id, now() - n * interval '90 seconds', now() - n * interval '90 seconds', 2000 - n FROM unnest(${ids}::uuid[]) d(id), generate_series(0, 1999) n`
  try {
    const { accessToken } = await issueTokens(admin.id, 'SUPER_ADMIN', undefined, { mfaVerifiedAt: new Date() })
    const read = async () => { await new Promise(resolve => setTimeout(resolve, 1500)); const [row] = await prisma.$queryRaw<Array<{ rows: number }>>`SELECT (COALESCE(seq_tup_read, 0) + COALESCE(idx_tup_fetch, 0))::int AS rows FROM pg_stat_user_tables WHERE relname = 'DisplayHeartbeat'`; return row!.rows }
    await prisma.$executeRaw`ANALYZE "DisplayHeartbeat"`
    const before = await read()
    const start = performance.now()
    const response = await app.inject({ method: 'GET', url: '/api/admin/displays', headers: { authorization: `Bearer ${accessToken}` } })
    console.log(`# screen list with 100000 heartbeats: ${Math.round(performance.now() - start)} ms`)
    assert.equal(response.statusCode, 200)
    const listed = (response.json().data as Array<{ id: string; heartbeats: Array<{ manifestVersion: number }> }>).filter(item => ids.includes(item.id))
    assert.equal(listed.length, 50)
    assert.ok(listed.every(item => item.heartbeats.length === 1 && item.heartbeats[0]!.manifestVersion === 2000))
    const fetched = await read() - before
    console.log(`# heartbeat rows read: ${fetched}`)
    assert.ok(fetched < 1000, `read ${fetched} heartbeat rows to show 50 screens`)
  } finally {
    await prisma.display.deleteMany({ where: { id: { in: ids } } })
    await prisma.user.delete({ where: { id: admin.id } })
    await app.close()
  }
})
