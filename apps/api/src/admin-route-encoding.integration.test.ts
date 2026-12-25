import assert from 'node:assert/strict'
import test from 'node:test'
import { randomUUID } from 'node:crypto'
import { app } from './server.js'
import { prisma } from './prisma.js'
import { issueTokens } from './http.js'

const enabled = process.env.OORO_ADMIN_AUTH_INTEGRATION_TESTS === 'true' && /ooro_(test|map)/.test(process.env.DATABASE_URL ?? '')

test('percent-encoding an admin path does not skip its permission check', { skip: !enabled }, async () => {
  const suffix = randomUUID()
  const userIds: string[] = []
  const token = async (role: string) => {
    const user = await prisma.user.create({ data: { phone: `enc-${role}-${suffix}`, email: `enc-${role}-${suffix}@example.test`, role: role as 'SUPPORT', accountStatus: 'ACTIVE' } })
    userIds.push(user.id)
    return (await issueTokens(user.id, role, undefined, { mfaVerifiedAt: new Date() })).accessToken
  }
  try {
    const cases: Array<[string, string[]]> = [
      ['OPERATIONS', ['/api/admin/orders', '/api/admin/%6Frders', '/api/admin/%6Frders/NOPE']],
      ['FINANCE', ['/api/admin/proof-of-play', '/api/admin/proof%2Dof%2Dplay', '/api/admin/%72ides']],
    ]
    for (const [role, urls] of cases) {
      const headers = { authorization: `Bearer ${await token(role)}` }
      for (const url of urls) assert.equal((await app.inject({ method: 'GET', url, headers })).statusCode, 403, `${role} ${url}`)
    }
    // A driver token must not reach an admin route by encoding the prefix.
    const headers = { authorization: `Bearer ${await token('DRIVER')}` }
    for (const url of ['/api/admin/displays', '/api/%61dmin/displays']) assert.equal((await app.inject({ method: 'GET', url, headers })).statusCode, 403, url)
  } finally {
    await prisma.user.deleteMany({ where: { id: { in: userIds } } })
  }
})
