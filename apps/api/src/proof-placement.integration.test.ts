import assert from 'node:assert/strict'
import test from 'node:test'
import { randomUUID } from 'node:crypto'
import { app } from './server.js'
import { prisma } from './prisma.js'
import { hashSecret } from './http.js'

const enabled = process.env.OORO_DELIVERY_TESTS === 'true' && /ooro_test/.test(process.env.DATABASE_URL ?? '')

test('one misplaced proof cannot block the rest of a screen upload', { skip: !enabled }, async () => {
  const token = randomUUID()
  const display = await prisma.display.create({ data: { deviceId: `proof-${token}`, name: 'Synthetic proof screen', deviceTokenHash: hashSecret(token) } })
  const campaign = await prisma.campaign.create({ data: { name: `Synthetic placement ${token}`, status: 'ACTIVE' } })
  try {
    await prisma.displayCampaignAssignment.create({ data: { campaignId: campaign.id, displayId: display.id } })
    const main = await prisma.creative.create({ data: { campaignId: campaign.id, name: 'main', type: 'IMAGE', status: 'APPROVED' } })
    const sponsor = await prisma.creative.create({ data: { campaignId: campaign.id, name: 'sponsor', type: 'IMAGE', status: 'APPROVED', deliverySlot: 'SPONSORED' } })
    const event = (creativeId: string, slot: string) => ({ eventId: randomUUID(), campaignId: campaign.id, creativeId, slot, startedAt: new Date(Date.now() - 6000).toISOString(), endedAt: new Date().toISOString(), expectedDuration: 6, actualDuration: 6, playbackCompleted: true })
    const events = [event(main.id, 'SPONSORED'), event(sponsor.id, 'SPONSORED'), event(main.id, 'MAIN'), event(sponsor.id, 'MAIN')]
    for (const attempt of [1, 2]) {
      const response = await app.inject({ method: 'POST', url: '/api/device/proof-of-play', headers: { authorization: `Bearer ${token}` }, payload: { events } })
      assert.equal(response.statusCode, 200, `attempt ${attempt} ${response.body}`)
      assert.deepEqual(response.json().data.acceptedEventIds, events.map(item => item.eventId))
    }
    const stored = new Map((await prisma.proofOfPlay.findMany({ where: { displayId: display.id } })).map(item => [item.proofId, item]))
    assert.equal(stored.size, 4)
    assert.deepEqual(events.map(item => stored.get(item.eventId)!.status), ['REJECTED', 'VALID', 'VALID', 'VALID'])
    assert.equal(stored.get(events[0]!.eventId)!.invalidReason, 'PROOF_SLOT_MISMATCH')
  } finally {
    await prisma.playbackEvent.deleteMany({ where: { displayId: display.id } })
    await prisma.proofOfPlay.deleteMany({ where: { displayId: display.id } })
    await prisma.campaign.delete({ where: { id: campaign.id } })
    await prisma.display.delete({ where: { id: display.id } })
  }
})

test('a refused proof is named in the answer and does not hold back the rest of the batch', { skip: !enabled }, async () => {
  const token = randomUUID()
  const display = await prisma.display.create({ data: { deviceId: `proof-${token}`, name: 'Synthetic proof screen', deviceTokenHash: hashSecret(token) } })
  const campaign = await prisma.campaign.create({ data: { name: `Synthetic refusal ${token}`, status: 'ACTIVE' } })
  try {
    await prisma.displayCampaignAssignment.create({ data: { campaignId: campaign.id, displayId: display.id } })
    const creative = await prisma.creative.create({ data: { campaignId: campaign.id, name: 'main', type: 'IMAGE', status: 'APPROVED' } })
    const event = (creativeId: string) => ({ eventId: randomUUID(), campaignId: campaign.id, creativeId, slot: 'MAIN', startedAt: new Date(Date.now() - 6000).toISOString(), endedAt: new Date().toISOString(), expectedDuration: 6, actualDuration: 6, playbackCompleted: true })
    const upload = (events: object[]) => app.inject({ method: 'POST', url: '/api/device/proof-of-play', headers: { authorization: `Bearer ${token}` }, payload: { events } })
    const bad = event(randomUUID())
    const good = event(creative.id)

    const alone = await upload([bad])
    assert.equal(alone.statusCode, 404, alone.body)

    const mixed = await upload([bad, good])
    assert.equal(mixed.statusCode, 200, mixed.body)
    assert.deepEqual(mixed.json().data.acceptedEventIds, [good.eventId])
    assert.deepEqual(mixed.json().data.rejected, [{ eventId: bad.eventId, code: 'NOT_FOUND' }])
    assert.equal(await prisma.proofOfPlay.count({ where: { displayId: display.id } }), 1)
  } finally {
    await prisma.playbackEvent.deleteMany({ where: { displayId: display.id } })
    await prisma.proofOfPlay.deleteMany({ where: { displayId: display.id } })
    await prisma.campaign.delete({ where: { id: campaign.id } })
    await prisma.display.delete({ where: { id: display.id } })
  }
})
