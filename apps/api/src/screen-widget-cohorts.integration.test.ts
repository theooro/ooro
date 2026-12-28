import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { app } from './server.js'
import { prisma } from './prisma.js'
import { issueTokens } from './http.js'
const enabled = process.env.OORO_SCREEN_OS_INTEGRATION_TESTS === 'true' && /^postgres(?:ql)?:\/\/[^@]+@127\.0\.0\.1:\d+\/ooro_test/.test(process.env.DATABASE_URL ?? '')
test.after(async () => { await app.close(); await prisma.$disconnect() })
test('widget cohorts publish exactly reviewed membership atomically and reject stale or unapproved changes', { skip: !enabled }, async () => {
  const actor = await prisma.user.create({ data: { phone: randomUUID(), role: 'SUPER_ADMIN', accountStatus: 'ACTIVE' } })
  const token = (await issueTokens(actor.id, actor.role, undefined, { mfaVerifiedAt: new Date() })).accessToken
  const screens = await prisma.display.createManyAndReturn({ data: [1, 2, 3].map(index => ({ deviceId: randomUUID(), name: `Synthetic cohort screen ${index}`, state: 'READY' })) })
  const group = await prisma.screenGroup.create({ data: { name: `Synthetic widget cohort ${randomUUID()}`, members: { create: screens.slice(0, 2).map(screen => ({ displayId: screen.id })) } } })
  const source = await prisma.widgetSource.create({ data: { name: 'Synthetic editorial source', sourceUrl: 'https://example.com/contract', permittedTypes: ['ANNOUNCEMENT'], approvalEvidence: 'Disposable fixture approval only, never live content.', approvedBy: actor.id } })
  const url = `/api/admin/displays/widget-cohorts/${group.id}`
  const headers = { authorization: `Bearer ${token}` }
  const read = () => app.inject({ method: 'GET', url, headers })
  const publish = (targets: object[], sourceId = source.id) => app.inject({ method: 'PUT', url: url + '/widgets', headers, payload: { targets, widgets: [{ id: 'announcement', type: 'ANNOUNCEMENT', sourceId, title: 'Synthetic editorial test', lines: [] }] } })
  try {
    const list = await app.inject({ method: 'GET', url: '/api/admin/displays/widget-cohorts', headers })
    assert.equal(list.statusCode, 200, list.body)
    assert.ok(list.json().data.some((entry: { id: string }) => entry.id === group.id))
    const preview = await read()
    assert.equal(preview.statusCode, 200, preview.body)
    const targets = preview.json().data.targets.map(({ displayId, revision }: { displayId: string; revision: number }) => ({ displayId, revision }))
    assert.equal(targets.length, 2)
    const unauthorized = await app.inject({ method: 'PUT', url: url + '/widgets', payload: { targets, widgets: [] } })
    assert.equal(unauthorized.statusCode, 401)
    assert.equal((await publish(targets, randomUUID())).statusCode, 422)
    assert.equal(await prisma.screenOsConfiguration.count({ where: { displayId: { in: screens.map(screen => screen.id) } } }), 0)
    const saved = await publish(targets)
    assert.equal(saved.statusCode, 200, saved.body)
    assert.equal(saved.json().data.publishedScreens, 2)
    assert.equal(await prisma.screenOsConfiguration.count({ where: { displayId: { in: screens.map(screen => screen.id) } } }), 2)
    assert.equal(await prisma.displayCommand.count({ where: { displayId: { in: screens.map(screen => screen.id) }, commandType: 'SYNC_MANIFEST' } }), 2)
    const partlyStale = targets.map((target: { displayId: string; revision: number }, index: number) => ({ ...target, revision: index === 0 ? 0 : 1 }))
    assert.equal((await publish(partlyStale)).statusCode, 409)
    assert.ok((await prisma.screenOsConfiguration.findMany({ where: { displayId: { in: screens.slice(0, 2).map(screen => screen.id) } } })).every(row => row.revision === 1))
    assert.equal(await prisma.displayCommand.count({ where: { displayId: { in: screens.map(screen => screen.id) } } }), 2)
    const reviewed = (await read()).json().data.targets.map(({ displayId, revision }: { displayId: string; revision: number }) => ({ displayId, revision }))
    await prisma.screenGroupMember.create({ data: { groupId: group.id, displayId: screens[2]!.id } })
    assert.equal((await publish(reviewed)).statusCode, 409)
    assert.equal(await prisma.screenOsConfiguration.count({ where: { displayId: screens[2]!.id } }), 0)
  } finally {
    await prisma.screenGroup.delete({ where: { id: group.id } })
    await prisma.display.deleteMany({ where: { id: { in: screens.map(screen => screen.id) } } })
    await prisma.widgetSource.delete({ where: { id: source.id } })
    await prisma.user.delete({ where: { id: actor.id } })
  }
})
