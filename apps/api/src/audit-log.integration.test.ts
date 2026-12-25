import assert from 'node:assert/strict'
import test from 'node:test'
import { randomUUID } from 'node:crypto'
import { app } from './server.js'
import { prisma } from './prisma.js'
import { issueTokens } from './http.js'

// This suite is deliberately restricted to the documented disposable local DB.
const enabled = process.env.OORO_AUDIT_FILTER_INTEGRATION_TESTS === 'true'
  && /127\.0\.0\.1:55432\/ooro_audit(?:\?|$)/.test(process.env.DATABASE_URL ?? '')

test('audit summaries support validated category, date, actor and target filters with stable safe pagination', { skip: !enabled }, async () => {
  const suffix = randomUUID()
  const admin = await prisma.user.create({ data: { phone: `audit-filter-${suffix}`, role: 'ADMIN', accountStatus: 'ACTIVE' } })
  const otherActor = await prisma.user.create({ data: { phone: `audit-filter-other-${suffix}`, role: 'OPERATIONS', accountStatus: 'ACTIVE' } })
  const adminToken = (await issueTokens(admin.id, admin.role, undefined, { mfaVerifiedAt: new Date() })).accessToken
  const adminHeaders = { authorization: `Bearer ${adminToken}` }
  const targetId = randomUUID()
  const from = new Date(Date.now() - 60_000)
  const to = new Date(Date.now() + 60_000)
  const pageTarget = randomUUID()
  let financeId: string | undefined
  const rows = [
    { actorId: admin.id, actorRole: admin.role, action: 'FILTER_CAMPAIGN', entityType: 'Campaign', entityId: targetId, createdAt: new Date(from.getTime() + 1000), before: { password: 'must-never-leave-storage' }, after: { resume: 'synthetic-private-content' }, requestId: 'private-request-reference' },
    { actorId: admin.id, actorRole: admin.role, action: 'FILTER_HIRING_ADMIN', entityType: 'HiringJob', entityId: targetId, createdAt: new Date(from.getTime() + 2000) },
    { actorId: otherActor.id, actorRole: otherActor.role, action: 'FILTER_HIRING_OTHER_ACTOR', entityType: 'HiringApplication', entityId: targetId, createdAt: new Date(from.getTime() + 3000) },
    { actorId: admin.id, actorRole: admin.role, action: 'FILTER_OTHER', entityType: 'SyntheticUnclassifiedEntity', entityId: randomUUID(), createdAt: new Date(from.getTime() + 4000) },
  ]
  const created = await prisma.auditLog.createMany({ data: rows })
  assert.equal(created.count, rows.length)
  const call = (url: string, headers: Record<string, string> = adminHeaders) => app.inject({ method: 'GET', url, headers })

  try {
    assert.equal((await app.inject({ method: 'GET', url: '/api/admin/audit-log' })).statusCode, 401)
    const category = await call(`/api/admin/audit-log?category=HIRING&entityId=${targetId}`)
    assert.equal(category.statusCode, 200, category.body)
    assert.deepEqual(category.json().data.map((item: { action: string }) => item.action).sort(), ['FILTER_HIRING_ADMIN', 'FILTER_HIRING_OTHER_ACTOR'])

    const actor = await call(`/api/admin/audit-log?actorId=${admin.id}&entityId=${targetId}`)
    assert.deepEqual(actor.json().data.map((item: { action: string }) => item.action).sort(), ['FILTER_CAMPAIGN', 'FILTER_HIRING_ADMIN'])

    const dateRange = await call(`/api/admin/audit-log?from=${encodeURIComponent(from.toISOString())}&to=${encodeURIComponent(new Date(from.getTime() + 2500).toISOString())}&entityId=${targetId}`)
    assert.deepEqual(dateRange.json().data.map((item: { action: string }) => item.action).sort(), ['FILTER_CAMPAIGN', 'FILTER_HIRING_ADMIN'])

    const combined = await call(`/api/admin/audit-log?category=HIRING&actorId=${admin.id}&entityId=${targetId}&from=${encodeURIComponent(from.toISOString())}&to=${encodeURIComponent(to.toISOString())}`)
    assert.equal(combined.statusCode, 200, combined.body)
    assert.deepEqual(combined.json().data.map((item: { action: string }) => item.action), ['FILTER_HIRING_ADMIN'])

    const other = await call(`/api/admin/audit-log?category=OTHER&actorId=${admin.id}`)
    assert.ok(other.json().data.some((item: { action: string }) => item.action === 'FILTER_OTHER'))

    const safeSummary = (await call(`/api/admin/audit-log?entityId=${targetId}`)).json().data.find((item: { action: string }) => item.action === 'FILTER_CAMPAIGN')
    assert.deepEqual(Object.keys(safeSummary).sort(), ['action', 'actorId', 'actorName', 'actorRole', 'createdAt', 'entityId', 'entityName', 'entityType', 'id', 'label'])
    assert.equal(JSON.stringify(safeSummary).includes('must-never-leave-storage'), false)
    assert.equal(JSON.stringify(safeSummary).includes('synthetic-private-content'), false)
    assert.equal(JSON.stringify(safeSummary).includes('private-request-reference'), false)

    // Readable search, human names, redacted detail; records stay unchanged.
    await prisma.user.update({ where: { id: admin.id }, data: { name: 'Synthetic Auditor' } })
    const job = await prisma.hiringJob.create({ data: { id: targetId, slug: `audit-${suffix}`, title: `Synthetic Role ${suffix}`, location: 'Test', employmentType: 'Test', department: 'Test', summary: 'Synthetic', description: 'Synthetic', createdById: admin.id, updatedById: admin.id } })
    try {
      const searched = (await call(`/api/admin/audit-log?entityId=${targetId}&search=${encodeURIComponent('filter hiring admin')}`)).json().data
      assert.deepEqual(searched.map((item: { label: string }) => item.label), ['Filter hiring admin'])
      assert.equal(searched[0].actorName, 'Synthetic Auditor')
      assert.equal(searched[0].entityName, job.title)
      assert.deepEqual((await call('/api/admin/audit-log?search=zzzz-no-such-event')).json().data, [])

      const outsider = await prisma.user.create({ data: { phone: `audit-driver-${suffix}`, name: 'Synthetic Driver Actor', role: 'DRIVER', accountStatus: 'ACTIVE' } })
      await prisma.auditLog.create({ data: { actorId: outsider.id, actorRole: 'DRIVER', action: 'DRIVER_SHIFT_STARTED', entityType: 'Display', entityId: randomUUID() } })
      const options = (await call(`/api/admin/audit-log/options?entity=${suffix}`)).json().data
      assert.ok(options.actors.some((actor: { id: string; name: string }) => actor.id === admin.id && actor.name === 'Synthetic Auditor'))
      assert.equal(options.actors.some((actor: { id: string }) => actor.id === outsider.id), false, 'only staff are offered as actors')
      assert.deepEqual(options.entities.filter((entity: { id: string }) => entity.id === targetId), [{ id: targetId, type: 'HiringJob', name: job.title }])

      const source = await prisma.auditLog.findFirstOrThrow({ where: { action: 'FILTER_CAMPAIGN', entityId: targetId } })
      const detail = await call(`/api/admin/audit-log/${source.id}`)
      assert.equal(detail.statusCode, 200, detail.body)
      assert.equal(detail.json().data.action, 'FILTER_CAMPAIGN')
      assert.equal(detail.json().data.before.password, '[redacted]')
      for (const secret of ['must-never-leave-storage', 'synthetic-private-content', 'private-request-reference']) assert.equal(detail.body.includes(secret), false)
      assert.deepEqual((await prisma.auditLog.findUniqueOrThrow({ where: { id: source.id } })).before, { password: 'must-never-leave-storage' })
      for (const url of ['/api/admin/audit-log/options', `/api/admin/audit-log/${source.id}`]) assert.equal((await app.inject({ method: 'GET', url })).statusCode, 401)
      assert.equal((await call(`/api/admin/audit-log/${randomUUID()}`)).statusCode, 404)
    } finally { await prisma.hiringJob.delete({ where: { id: job.id } }) }

    for (const query of [
      '?category=NOT_A_CATEGORY',
      '?from=not-a-date',
      `?from=${encodeURIComponent(to.toISOString())}&to=${encodeURIComponent(from.toISOString())}`,
      '?actorId=not-a-uuid',
      '?entityId=',
      '?skip=-1',
      '?skip=100001',
    ]) assert.equal((await call(`/api/admin/audit-log${query}`)).statusCode, 422, query)

    const pageTimestamp = new Date(Date.now() - 5000)
    await prisma.auditLog.createMany({ data: Array.from({ length: 51 }, (_, index) => ({ actorId: admin.id, actorRole: admin.role, action: `FILTER_PAGE_${index}`, entityType: 'SyntheticUnclassifiedEntity', entityId: pageTarget, createdAt: pageTimestamp })) })
    const pageOne = await call(`/api/admin/audit-log?entityId=${pageTarget}`)
    const pageTwo = await call(`/api/admin/audit-log?entityId=${pageTarget}&skip=50`)
    assert.equal(pageOne.json().data.length, 50)
    assert.equal(pageTwo.json().data.length, 1)
    const pageIds = [...pageOne.json().data, ...pageTwo.json().data].map((item: { id: string }) => item.id)
    const expectedIds = (await prisma.auditLog.findMany({ where: { entityId: pageTarget }, select: { id: true }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }] })).map(({ id }) => id)
    assert.deepEqual(pageIds, expectedIds, 'equal timestamps use a stable descending id tie-breaker')
    assert.equal(new Set(pageIds).size, 51)

    const finance = await prisma.user.create({ data: { phone: `audit-filter-finance-${suffix}`, role: 'FINANCE', accountStatus: 'ACTIVE' } })
    financeId = finance.id
    const financeToken = (await issueTokens(finance.id, finance.role, undefined, { mfaVerifiedAt: new Date() })).accessToken
    for (const url of [`/api/admin/audit-log?category=HIRING&actorId=${admin.id}`, '/api/admin/audit-log/options', `/api/admin/audit-log/${randomUUID()}`]) assert.equal((await call(url, { authorization: `Bearer ${financeToken}` })).statusCode, 403)
    const unauthenticated = await call(`/api/admin/audit-log?category=HIRING&actorId=${admin.id}`, {})
    assert.equal(unauthenticated.statusCode, 401)
  } finally {
    await prisma.auditLog.deleteMany({ where: { entityId: { in: [targetId, pageTarget, rows[3].entityId] } } })
    await prisma.session.deleteMany({ where: { userId: { in: [admin.id, otherActor.id, ...(financeId ? [financeId] : [])] } } })
    await prisma.user.deleteMany({ where: { id: { in: [admin.id, otherActor.id, ...(financeId ? [financeId] : [])] } } })
    await app.close()
    await prisma.$disconnect()
  }
})
