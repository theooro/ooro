import assert from 'node:assert/strict'
import test from 'node:test'
import { randomInt } from 'node:crypto'
import { app } from './server.js'
import { prisma } from './prisma.js'
import { issueTokens } from './http.js'

const enabled = process.env.OORO_ADMIN_AUTH_INTEGRATION_TESTS === 'true' && /ooro_test/.test(process.env.DATABASE_URL ?? '')

test.after(async () => { await app.close(); await prisma.$disconnect() })

// A newer release closes accounts by status. Rolling back must not let them sign in again.
test('a deactivated or deleted account cannot start a session', { skip: !enabled }, async () => {
  for (const accountStatus of ['DEACTIVATED', 'DELETED']) {
    const user = await prisma.user.create({ data: { phone: `+9196${String(randomInt(0, 100_000_000)).padStart(8, '0')}`, role: 'DRIVER', accountStatus } })
    try {
      await assert.rejects(issueTokens(user.id, 'DRIVER'), /closed/)
      assert.equal(await prisma.session.count({ where: { userId: user.id } }), 0)
    } finally {
      await prisma.session.deleteMany({ where: { userId: user.id } })
      await prisma.user.delete({ where: { id: user.id } })
    }
  }
})
