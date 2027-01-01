import assert from 'node:assert/strict'
import test from 'node:test'
import { randomUUID } from 'node:crypto'
import { app } from './server.js'
import { prisma } from './prisma.js'
import { hashSecret, issueTokens } from './http.js'

const enabled = process.env.OORO_DELIVERY_TESTS === 'true' && /@127\.0\.0\.1:\d+\/ooro_test/.test(process.env.DATABASE_URL ?? '')

test('a play keeps the nearest recorded fix and is judged against an area without changing the proof', { skip: !enabled }, async () => {
  const suffix = randomUUID(), token = `proof-location-${suffix}`
  const users: string[] = []
  const signIn = async (role: 'OPERATIONS' | 'FINANCE') => {
    const user = await prisma.user.create({ data: { phone: `pl-${role}-${suffix}`, email: `pl-${role}-${suffix}@example.test`, role, accountStatus: 'ACTIVE' } })
    users.push(user.id)
    return (await issueTokens(user.id, role, undefined, { mfaVerifiedAt: new Date() })).accessToken
  }
  const ops = await signIn('OPERATIONS'), finance = await signIn('FINANCE')
  const screen = await prisma.display.create({ data: { deviceId: `pl-${suffix}`, name: 'Synthetic proof location', deviceTokenHash: hashSecret(token), pairingStatus: 'PAIRED', state: 'ONLINE' } })
  const started = new Date(Date.now() - 300_000)
  await prisma.displayLocationEvent.createMany({ data: [
    { displayId: screen.id, latitude: 12.97, longitude: 77.59, accuracyMeters: 10, occurredAt: new Date(+started - 1000) },
    { displayId: screen.id, latitude: 13.2, longitude: 77.59, accuracyMeters: 10, occurredAt: new Date(+started + 110_000) },
  ] })
  const proofId = `pl-${suffix}`
  try {
    const sent = await app.inject({ method: 'POST', url: '/api/device/proof-of-play', headers: { authorization: `Bearer ${token}` }, payload: { events: [{ proofId, playbackStartedAt: started, playbackEndedAt: new Date(+started + 10_000), expectedDuration: 10, actualDuration: 10, playbackCompleted: true }] } })
    assert.equal(sent.statusCode, 200, sent.body)
    const before = await prisma.proofOfPlay.findUniqueOrThrow({ where: { proofId } })
    assert.equal(before.latitude, 12.97, 'not the later position from after the play')
    const ask = (query: string, as = ops) => app.inject({ url: `/api/admin/proof-of-play/${proofId}/location${query}`, headers: { authorization: `Bearer ${as}` } })
    assert.equal((await ask('', finance)).statusCode, 403)
    assert.equal((await ask('')).json().data.result, 'LOCATED')
    assert.equal((await ask('?latitude=12.97&longitude=77.59&radiusMeters=500')).json().data.result, 'INSIDE')
    assert.equal((await ask('?latitude=13.2&longitude=77.59&radiusMeters=500')).json().data.result, 'OUTSIDE')
    assert.equal((await ask('?latitude=12.97')).statusCode, 422)
    assert.deepEqual(await prisma.proofOfPlay.findUniqueOrThrow({ where: { proofId } }), before)
  } finally {
    await prisma.playbackEvent.deleteMany({ where: { displayId: screen.id } })
    await prisma.proofOfPlay.deleteMany({ where: { displayId: screen.id } })
    await prisma.display.delete({ where: { id: screen.id } })
    await prisma.user.deleteMany({ where: { id: { in: users } } })
    await app.close()
  }
})
