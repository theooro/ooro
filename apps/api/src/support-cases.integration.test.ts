import assert from 'node:assert/strict'
import test from 'node:test'
import { randomUUID } from 'node:crypto'
import { app } from './server.js'
import { prisma } from './prisma.js'
import { issueTokens } from './http.js'

const enabled = process.env.OORO_SUPPORT_CASE_TESTS === 'true' && /@127\.0\.0\.1:\d+\/(ooro_test|opsafe_)/.test(process.env.DATABASE_URL ?? '')

test('staff see, work and close driver cases; drivers and finance cannot', { skip: !enabled }, async (t) => {
  const suffix = randomUUID()
  const userIds: string[] = []
  const staff = async (role: string) => {
    const user = await prisma.user.create({ data: { name: `Synthetic ${role}`, email: `cases-${role}-${suffix}@example.test`, role, accountStatus: 'ACTIVE' } })
    userIds.push(user.id)
    return { id: user.id, headers: { authorization: `Bearer ${(await issueTokens(user.id, role, undefined, { mfaVerifiedAt: new Date() })).accessToken}` } }
  }
  const admin = await staff('ADMIN'), support = await staff('SUPPORT'), finance = await staff('FINANCE')
  const account = await prisma.user.create({ data: { name: 'Synthetic driver', phone: `case-${suffix}`, role: 'DRIVER', accountStatus: 'ACTIVE' } })
  userIds.push(account.id)
  const driver = await prisma.driver.create({ data: { userId: account.id } })
  const driverHeaders = { authorization: `Bearer ${(await issueTokens(account.id, 'DRIVER', driver.id)).accessToken}` }
  const caseIds: string[] = []
  t.after(async () => {
    await prisma.auditLog.deleteMany({ where: { OR: [{ entityId: { in: caseIds } }, { actorId: { in: userIds } }] } })
    await prisma.supportTicket.deleteMany({ where: { driverId: driver.id } })
    await prisma.safetyIncident.deleteMany({ where: { driverId: driver.id } })
    await prisma.roadsideRequest.deleteMany({ where: { driverId: driver.id } })
    await prisma.driver.delete({ where: { id: driver.id } })
    await prisma.session.deleteMany({ where: { userId: { in: userIds } } })
    await prisma.user.deleteMany({ where: { id: { in: userIds } } })
    await app.close()
  })

  const create = async (url: string, payload: object) => {
    const reply = await app.inject({ method: 'POST', url, headers: driverHeaders, payload })
    assert.equal(reply.statusCode, 200, reply.body)
    caseIds.push(reply.json().data.id)
    return reply.json().data.id as string
  }
  const ids = {
    support: await create('/api/support/tickets', { category: 'DISPLAY', description: 'Screen stays black after start' }),
    safety: await create('/api/safety/incidents', { type: 'ACCIDENT', latitude: 12.97, longitude: 77.59, notes: 'Minor collision' }),
    roadside: await create('/api/roadside/requests', { issueType: 'FLAT_TYRE' }),
  }

  const url = '/api/admin/support/cases'
  const list = (headers: Record<string, string>, query = '') => app.inject({ method: 'GET', url: url + query, headers })
  const move = (headers: Record<string, string>, payload: object) => app.inject({ method: 'POST', url, headers, payload })
  const find = async (kind: string, id: string, headers = admin.headers, query = '') =>
    (await list(headers, `?kind=${kind}${query}`)).json().data.cases.find((row: { id: string }) => row.id === id)

  assert.equal((await app.inject({ method: 'GET', url })).statusCode, 401)
  for (const headers of [driverHeaders, finance.headers]) {
    assert.equal((await list(headers, '?kind=support')).statusCode, 403)
    assert.equal((await move(headers, { kind: 'support', id: ids.support, status: 'ACKNOWLEDGED' })).statusCode, 403)
  }

  for (const [kind, id] of Object.entries(ids)) {
    const row = await find(kind, id)
    assert.equal(row.stage, 'CREATED', kind)
    assert.equal(row.driver.name, 'Synthetic driver')
    assert.equal(row.driver.phone, `case-${suffix}`)
    assert.equal(row.assignee, null)
  }
  // Support staff handle cases but are not given driver contact details they cannot read elsewhere.
  assert.equal((await find('support', ids.support, support.headers)).driver.phone, null)
  const roadside = (await list(admin.headers, '?kind=roadside')).json().data
  assert.equal(roadside.roadsidePartnerConnected, false)
  assert.ok(roadside.staff.some((person: { id: string }) => person.id === support.id))
  assert.ok(!roadside.staff.some((person: { id: string }) => person.id === finance.id))

  for (const [kind, id] of Object.entries(ids)) {
    // No step may be skipped.
    for (const status of ['ASSIGNED', 'RESOLVED']) {
      assert.equal((await move(support.headers, { kind, id, status, assigneeId: support.id })).statusCode, 409, `${kind} ${status}`)
    }
    assert.equal((await move(support.headers, { kind, id, status: 'ACKNOWLEDGED' })).statusCode, 200)
    assert.equal((await move(support.headers, { kind, id, status: 'ACKNOWLEDGED' })).statusCode, 409)
    assert.equal((await move(support.headers, { kind, id, status: 'ASSIGNED' })).statusCode, 422)
    assert.equal((await move(support.headers, { kind, id, status: 'ASSIGNED', assigneeId: finance.id })).statusCode, 422)
    assert.equal((await move(support.headers, { kind, id, status: 'ASSIGNED', assigneeId: support.id })).statusCode, 200)
    assert.equal((await move(admin.headers, { kind, id, status: 'ASSIGNED', assigneeId: admin.id })).statusCode, 200, 'reassignment')
    assert.equal((await find(kind, id)).assignee.id, admin.id)
    assert.equal((await move(admin.headers, { kind, id, status: 'RESOLVED', note: 'Spoke to the driver' })).statusCode, 200)
    assert.equal((await move(admin.headers, { kind, id, status: 'ACKNOWLEDGED' })).statusCode, 409)

    assert.equal(await find(kind, id), undefined, 'resolved cases leave the open queue')
    const closed = await find(kind, id, admin.headers, '&view=resolved')
    assert.equal(closed.stage, 'RESOLVED')
    assert.equal(closed.resolutionNote, 'Spoke to the driver')

    const audit = await prisma.auditLog.findMany({ where: { entityId: id, action: { startsWith: 'CASE_' } }, orderBy: { createdAt: 'asc' } })
    assert.deepEqual(audit.map(entry => entry.action), ['CASE_ACKNOWLEDGED', 'CASE_ASSIGNED', 'CASE_ASSIGNED', 'CASE_RESOLVED'], kind)
    assert.equal(audit[0].actorId, support.id)
    assert.deepEqual(audit[3].before, { status: 'ASSIGNED', assigneeId: admin.id })
  }
  assert.equal((await move(admin.headers, { kind: 'support', id: randomUUID(), status: 'ACKNOWLEDGED' })).statusCode, 404)
})
