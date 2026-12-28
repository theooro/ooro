import assert from 'node:assert/strict'
import test from 'node:test'
import { randomUUID } from 'node:crypto'
import { app } from './server.js'
import { prisma as db } from './prisma.js'
import { hashSecret, issueTokens } from './http.js'
import { standardV3Draft } from './domain/layout-studio.js'

const enabled = process.env.OORO_LIVE_LAYOUT_TESTS === 'true' && /@127\.0\.0\.1:55432\/ooro_test\?schema=p0_/.test(process.env.DATABASE_URL ?? '')
test('published layout assignment, scoped acknowledgement, group targeting and rollback retain applied history', { skip: !enabled }, async () => {
  process.env.OORO_LIVE_LAYOUTS_ENABLED = 'true'
  const superAdmin = await db.user.create({ data: { role: 'SUPER_ADMIN', accountStatus: 'ACTIVE' } })
  const admin = await db.user.create({ data: { role: 'ADMIN', accountStatus: 'ACTIVE' } })
  const auth = (await issueTokens(superAdmin.id, superAdmin.role, undefined, { mfaVerifiedAt: new Date() })).accessToken
  const restricted = (await issueTokens(admin.id, admin.role, undefined, { mfaVerifiedAt: new Date() })).accessToken
  const token = randomUUID()
  const screen = await db.display.create({ data: { deviceId: randomUUID(), name: 'Layout acceptance', tags: ['cap:live-layout-v1'], state: 'READY', pairingStatus: 'PAIRED', deviceTokenHash: hashSecret(token), supportsDeliveryQuota: true, supportsSponsoredSlot: true, appVersion: '0.3.5-rc.2', lastHeartbeatAt: new Date() } })
  await db.managedDevice.create({ data: { displayId: screen.id, enrollmentStatus: 'ENROLLED', capabilities: { display: { widthPx: 1280, heightPx: 720, densityDpi: 160 } }, lastSeenAt: new Date() } })
  async function call(url: string, payload?: object, bearer = auth, expected = 200) {
    const r = await app.inject({ url, method: payload ? 'POST' : 'GET', payload, headers: { authorization: 'Bearer '+bearer } })
    assert.equal(r.statusCode, expected, r.body)
    return r.json().data
  }
  try {
    const created = await call('/api/admin/layout-studio', { name: 'Published standard', contract: standardV3Draft() }, auth, 201)
    const validated = await call(`/api/admin/layout-studio/${created.id}/validate`, { expectedRowVersion: created.rowVersion })
    const revision = await call(`/api/admin/layout-studio/${created.id}/publish`, { expectedRowVersion: validated.rowVersion }, auth, 201)
    // Re-publishing an unchanged draft is refused with a readable conflict, not a unique-key failure.
    const resaved = await app.inject({ method: 'PUT', url: `/api/admin/layout-studio/${created.id}/draft`, headers: { authorization: 'Bearer '+auth }, payload: { expectedRowVersion: validated.rowVersion + 1, name: 'Published standard', contract: standardV3Draft() } })
    const revalidated = await call(`/api/admin/layout-studio/${created.id}/validate`, { expectedRowVersion: resaved.json().data.rowVersion })
    await call(`/api/admin/layout-studio/${created.id}/publish`, { expectedRowVersion: revalidated.rowVersion }, auth, 409)
    const assign = `/api/admin/layout-studio/${created.id}/assign`
    await call(assign, { revisionId: revision.id, displayIds: [screen.id] }, restricted, 403)
    // The list is paged and searched on the server: no screen is out of reach however many there are.
    const page = await call('/api/admin/layout-studio/screens')
    assert.ok(page.screens.length <= page.pageSize && page.total >= page.screens.length)
    const listed = await call(`/api/admin/layout-studio/screens?search=${encodeURIComponent(screen.name)}&skip=0`)
    assert.deepEqual(listed.screens.find((s: {id:string}) => s.id === screen.id).unmet, [])
    const old = await db.display.create({ data: { deviceId: randomUUID(), name: 'Old player', state: 'READY', pairingStatus: 'PAIRED', appVersion: '0.3.4' } })
    assert.deepEqual((await call('/api/admin/layout-studio/screens?search=Old%20player')).screens.find((s: {id:string}) => s.id === old.id).unmet.map((u: {code:string}) => u.code), ['PLAYER_VERSION', 'LIVE_LAYOUT_CAPABILITY', 'SPONSORED_SLOT', 'DELIVERY_QUOTA', 'SCREEN_RESOLUTION'])
    await call(assign, { revisionId: revision.id, displayIds: [screen.id, old.id] }, auth, 409)
    assert.equal((await call('/api/admin/layout-studio')).layouts.find((l: {id:string}) => l.id === created.id)._count.assignments, 0)
    const vehicle = await db.vehicle.create({ data: { type: 'AUTO', status: 'ACTIVE', registrationNumber: randomUUID(), manufacturer: 'Test', model: 'Test', driver: { create: { onboardingStatus: 'APPROVED', user: { create: { accountStatus: 'ACTIVE' } } } } } })
    await db.display.update({ where: { id: screen.id }, data: { vehicleId: vehicle.id } })
    const first = (await call(assign, { revisionId: revision.id, displayIds: [screen.id] })).assignments[0]
    const manifest = await call('/api/device/manifest', undefined, token)
    assert.equal(manifest.layoutDelivery.assignmentId, first.id)
    assert.equal(manifest.layout.type, 'FOUR_ZONE')
    assert.equal(manifest.layout.contractVersion, 3)
    const ack = { assignmentId: first.id, revisionId: revision.id, contractHash: manifest.layoutDelivery.contractHash, manifestVersion: manifest.version, status: 'APPLIED' }
    const stranger = randomUUID()
    await db.display.create({ data: { deviceId: randomUUID(), name: 'Other screen', state: 'READY', pairingStatus: 'PAIRED', deviceTokenHash: hashSecret(stranger) } })
    await call('/api/device/layout/ack', ack, stranger, 404)
    await call('/api/device/layout/ack', { ...ack, contractHash: '0'.repeat(64) }, token, 409)
    await call('/api/device/layout/ack', ack, token)
    await call('/api/device/layout/ack', ack, token)
    const status = await call(`/api/admin/layout-studio/${created.id}/assignments`)
    assert.equal(status.assignments[0].compatibility.status, 'APPLIED')
    const next = (await call(assign, { revisionId: revision.id, vehicleIds: [vehicle.id] })).assignments[0]
    await call('/api/device/layout/ack', ack, token, 409)
    const nextManifest = await call('/api/device/manifest', undefined, token)
    await call('/api/device/layout/ack', { ...ack, assignmentId: next.id, manifestVersion: nextManifest.version, status: 'FAILED', errorCode: 'ASSET_UNAVAILABLE' }, token)
    assert.equal((await call(`/api/admin/layout-studio/${created.id}/assignments?displayIds=${old.id}`)).assignments.length, 0)
    const history = await call(`/api/admin/layout-studio/${created.id}/assignments?displayIds=${screen.id},${old.id}`)
    assert.equal(history.assignments.find((a: {id:string})=>a.id===first.id).compatibility.status, 'APPLIED')
    assert.equal(history.assignments.find((a: {id:string})=>a.id===next.id).compatibility.status, 'FAILED')
    const restored = (await call(assign, { revisionId: revision.id, displayIds: [screen.id] })).assignments[0]
    const rollback = await call('/api/device/manifest', undefined, token)
    await call('/api/device/layout/ack', { ...ack, assignmentId: restored.id, manifestVersion: rollback.version }, token)
    assert.equal((await call(`/api/admin/layout-studio/${created.id}/assignments`)).assignments[0].compatibility.status, 'APPLIED')
    assert.ok(await db.auditLog.count({ where: { action: 'LAYOUT_ASSIGNED' } }) >= 3)
    await call(assign, { revisionId: randomUUID(), displayIds: [screen.id] }, auth, 404)
    await call(assign, { revisionId: revision.id, displayIds: [screen.id], vehicleIds: [randomUUID()] }, auth, 422)
  } finally { await app.close(); await db.$disconnect() }
})
