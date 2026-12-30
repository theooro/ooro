import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { app } from './server.js'
import { prisma } from './prisma.js'
import { issueTokens } from './http.js'

const enabled = process.env.OORO_AUDIT_FILTER_TESTS === 'true' && /@127\.0\.0\.1:55442\/ooro_audit_test(?:\?|$)/.test(process.env.DATABASE_URL ?? '')

test('audit filters, pagination and summary-only access are enforced', { skip: !enabled }, async () => {
  const admin = await prisma.user.create({ data: { role: 'ADMIN', accountStatus: 'ACTIVE' } })
  const driver = await prisma.user.create({ data: { role: 'DRIVER', accountStatus: 'ACTIVE' } })
  const adminToken = (await issueTokens(admin.id, admin.role)).accessToken
  const driverToken = (await issueTokens(driver.id, driver.role)).accessToken
  const target = randomUUID()
  await prisma.auditLog.createMany({ data: Array.from({ length: 52 }, (_, index) => ({ actorId: admin.id, actorRole: admin.role, entityType: 'SyntheticCategory', entityId: target, action: `TEST_${index}`, before: { password: 'DO_NOT_RETURN', resume: 'PRIVATE_RESUME' }, createdAt: new Date('2026-01-01T12:00:00Z') })) })
  const url = `/api/admin/audit-log?category=SyntheticCategory&actorId=${admin.id}&entityId=${target}&from=2026-01-01T00%3A00%3A00Z&to=2026-01-02T00%3A00%3A00Z`
  assert.equal((await app.inject({ method: 'GET', url })).statusCode, 401)
  assert.equal((await app.inject({ method: 'GET', url, headers: { authorization: `Bearer ${driverToken}` } })).statusCode, 403)
  const first = await app.inject({ method: 'GET', url, headers: { authorization: `Bearer ${adminToken}` } })
  assert.equal(first.statusCode, 200, first.body)
  assert.equal(first.json().data.length, 50)
  assert.ok(!first.body.includes('DO_NOT_RETURN') && !first.body.includes('PRIVATE_RESUME'))
  const second = await app.inject({ method: 'GET', url: `${url}&skip=50`, headers: { authorization: `Bearer ${adminToken}` } })
  assert.equal(second.json().data.length, 2)
  assert.equal(new Set([...first.json().data, ...second.json().data].map((row: { id: string }) => row.id)).size, 52)
  const missing = await app.inject({ method: 'GET', url: `/api/admin/audit-log?category=Other&entityId=${target}`, headers: { authorization: `Bearer ${adminToken}` } })
  assert.equal(missing.json().data.length, 0)
  await app.close()
  await prisma.$disconnect()
})
