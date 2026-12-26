import assert from 'node:assert/strict'
import type { LightMyRequestResponse } from 'fastify'
import test from 'node:test'
import { randomInt, randomUUID } from 'node:crypto'
import { app } from './server.js'
import { prisma } from './prisma.js'
import { issueTokens } from './http.js'

// Counts every active Super Admin, so it needs a database (or schema) of its own.
const enabled = process.env.OORO_OWNER_BACKSTOP_TESTS === 'true' && /ooro_test/.test(process.env.DATABASE_URL ?? '')

const superAdmin = () => prisma.user.create({ data: { phone: `+9197${String(randomInt(0, 100_000_000)).padStart(8, '0')}`, email: `backstop-${randomUUID()}@example.test`, name: 'Backstop', role: 'SUPER_ADMIN', accountStatus: 'ACTIVE' } })

test.after(async () => { delete process.env.OORO_PRIMARY_OWNER_USER_ID; await app.close(); await prisma.$disconnect() })

// Owner-only rules normally make this unreachable. It takes a change made after the
// owner check passed, such as two instances configured with different owners.
test('the last active Super Admin survives a change that raced past the owner check', { skip: !enabled }, async () => {
  assert.equal(await prisma.user.count({ where: { role: 'SUPER_ADMIN', accountStatus: 'ACTIVE' } }), 0, 'run against an empty database')
  const owner = await superAdmin()
  const last = await superAdmin()
  process.env.OORO_PRIMARY_OWNER_USER_ID = owner.id
  const { accessToken } = await issueTokens(owner.id, owner.role, undefined, { mfaVerifiedAt: new Date() })

  let reply: Promise<LightMyRequestResponse> | undefined
  await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT 1 AS acquired FROM pg_advisory_xact_lock(847293051)`
    reply = app.inject({ method: 'PATCH', url: `/api/admin/users/${last.id}`, payload: { role: 'ADMIN', reason: 'Backstop test' }, headers: { authorization: `Bearer ${accessToken}` } })
    void reply.then(() => {})
    // Wait until the request is past its owner check and queued on the lock.
    for (let attempt = 0; attempt < 100; attempt++) {
      const [{ waiting }] = await prisma.$queryRaw<{ waiting: bigint }[]>`SELECT count(*) AS waiting FROM pg_locks WHERE locktype = 'advisory' AND NOT granted`
      if (waiting > 0n) break
      await new Promise((resolve) => setTimeout(resolve, 20))
    }
    await tx.user.update({ where: { id: owner.id }, data: { accountStatus: 'SUSPENDED' } })
  })

  const response = await reply!
  assert.equal(response.statusCode, 409, response.body)
  assert.match(response.json().error.message, /last active Super Admin/)
  assert.equal((await prisma.user.findUniqueOrThrow({ where: { id: last.id } })).role, 'SUPER_ADMIN')
})
