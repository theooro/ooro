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
  const campaign = await prisma.campaign.create({ data: { name: `Synthetic placement ${token}`, status: 'ACTIVE', commercialFundingStatus: 'INTERNAL_TEST' } })
  try {
    await prisma.displayCampaignAssignment.create({ data: { campaignId: campaign.id, displayId: display.id } })
    await prisma.$executeRaw`UPDATE "DeliveryAuthorization" SET "validFrom" = "validFrom" - interval '1 hour' WHERE "campaignId" = ${campaign.id}::uuid AND "validFrom" > now() at time zone 'utc' - interval '30 minutes'`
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
  const campaign = await prisma.campaign.create({ data: { name: `Synthetic refusal ${token}`, status: 'ACTIVE', commercialFundingStatus: 'INTERNAL_TEST' } })
  try {
    await prisma.displayCampaignAssignment.create({ data: { campaignId: campaign.id, displayId: display.id } })
    await prisma.$executeRaw`UPDATE "DeliveryAuthorization" SET "validFrom" = "validFrom" - interval '1 hour' WHERE "campaignId" = ${campaign.id}::uuid AND "validFrom" > now() at time zone 'utc' - interval '30 minutes'`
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

async function screen(campaignId: string) {
  const token = randomUUID()
  const display = await prisma.display.create({ data: { deviceId: `proof-${token}`, name: 'Synthetic proof screen', deviceTokenHash: hashSecret(token), supportsDeliveryQuota: true } })
  await prisma.displayCampaignAssignment.create({ data: { campaignId, displayId: display.id, offlinePlaysAuthorized: null, unlimitedOfflineAuthorized: true } })
  await prisma.$executeRaw`UPDATE "DeliveryAuthorization" SET "validFrom" = "validFrom" - interval '1 hour' WHERE "campaignId" = ${campaignId}::uuid AND "validFrom" > now() at time zone 'utc' - interval '30 minutes'`
  return { display, upload: (events: object[]) => app.inject({ method: 'POST', url: '/api/device/proof-of-play', headers: { authorization: `Bearer ${token}` }, payload: { events } }) }
}

test('resent and concurrent uploads store each proof once and never change what earnings are computed from', { skip: !enabled }, async () => {
  const campaign = await prisma.campaign.create({ data: { name: `Synthetic concurrency ${randomUUID()}`, status: 'ACTIVE', commercialFundingStatus: 'INTERNAL_TEST' } })
  const creative = await prisma.creative.create({ data: { campaignId: campaign.id, name: 'main', type: 'IMAGE', status: 'APPROVED' } })
  const first = await screen(campaign.id), second = await screen(campaign.id)
  const displayIds = [first.display.id, second.display.id]
  const startedAt = new Date(Date.now() - 60_000).toISOString(), endedAt = new Date(Date.now() - 54_000).toISOString()
  const event = (displayId: string, seconds = 6) => ({ eventId: randomUUID(), campaignId: campaign.id, creativeId: creative.id, slot: 'MAIN', deliveryGrantId: `${campaign.id}:${displayId}`, deliveryQuotaRevision: 1, startedAt, endedAt, expectedDuration: 6, actualDuration: seconds, playbackCompleted: true })
  const stored = () => prisma.proofOfPlay.findMany({ where: { displayId: { in: displayIds } } })
  const playbacks = () => prisma.playbackEvent.count({ where: { displayId: { in: displayIds } } })
  const money = () => Promise.all([prisma.earningEntry.count(), prisma.selfServePaymentEvent.count()])
  try {
    const before = await money()
    const batch = Array.from({ length: 40 }, () => event(first.display.id))
    // The same batch arrives eight times at once, half of them in the opposite order.
    const replies = await Promise.all(Array.from({ length: 8 }, (_, i) => first.upload(i % 2 ? [...batch].reverse() : batch)))
    for (const reply of replies) {
      assert.equal(reply.statusCode, 200, reply.body)
      assert.deepEqual([...reply.json().data.acceptedEventIds].sort(), batch.map(item => item.eventId).sort())
      assert.deepEqual(reply.json().data.rejected, [])
    }
    assert.equal((await stored()).length, 40)
    assert.equal(await playbacks(), 40)

    // The same identity with a different duration must not be acknowledged or overwrite what is held.
    const fresh = event(first.display.id)
    const altered = await first.upload([{ ...batch[0]!, actualDuration: 60 }, fresh])
    assert.deepEqual(altered.json().data, { accepted: 1, acceptedEventIds: [fresh.eventId], rejected: [{ eventId: batch[0]!.eventId, code: 'PROOF_IDEMPOTENCY_CONFLICT' }] })

    // Two versions of new proofs racing: exactly one version of each stands, and the other is refused.
    const raced = Array.from({ length: 10 }, () => event(first.display.id))
    const [short, long] = await Promise.all([first.upload(raced), first.upload(raced.map(item => ({ ...item, actualDuration: 5 })))])
    for (const item of raced) {
      const winners = [short, long].filter(reply => reply.json().data.acceptedEventIds.includes(item.eventId))
      assert.equal(winners.length, 1, `${item.eventId}: ${short.body} ${long.body}`)
    }

    // Another screen cannot claim a proof, alone or inside a batch.
    const stolen = { ...batch[1]!, deliveryGrantId: `${campaign.id}:${second.display.id}` }
    assert.equal((await second.upload([stolen])).statusCode, 403)
    const own = event(second.display.id)
    const mixed = await second.upload([stolen, own])
    assert.deepEqual(mixed.json().data.acceptedEventIds, [own.eventId])
    assert.equal(mixed.json().data.rejected[0].code, 'FORBIDDEN')

    const rows = await stored()
    assert.equal(rows.length, 40 + 1 + 10 + 1)
    assert.equal(await playbacks(), rows.length, 'one playback event per proof that stands')
    assert.equal(rows.filter(row => row.displayId === first.display.id && batch.some(item => item.eventId === row.proofId)).reduce((sum, row) => sum + row.actualDuration!, 0), 240)
    assert.deepEqual(await money(), before, 'uploading proofs creates no earnings and no charges')
  } finally {
    await prisma.playbackEvent.deleteMany({ where: { displayId: { in: displayIds } } })
    await prisma.proofOfPlay.deleteMany({ where: { displayId: { in: displayIds } } })
    await prisma.campaign.delete({ where: { id: campaign.id } })
    await prisma.display.deleteMany({ where: { id: { in: displayIds } } })
  }
})

test('nothing is acknowledged or half stored when the write fails, and the resend succeeds', { skip: !enabled }, async () => {
  const campaign = await prisma.campaign.create({ data: { name: `Synthetic failure ${randomUUID()}`, status: 'ACTIVE', commercialFundingStatus: 'INTERNAL_TEST' } })
  const creative = await prisma.creative.create({ data: { campaignId: campaign.id, name: 'main', type: 'IMAGE', status: 'APPROVED' } })
  const only = await screen(campaign.id)
  const events = Array.from({ length: 5 }, () => ({ eventId: randomUUID(), campaignId: campaign.id, creativeId: creative.id, slot: 'MAIN', deliveryGrantId: `${campaign.id}:${only.display.id}`, deliveryQuotaRevision: 1, startedAt: new Date(Date.now() - 6000).toISOString(), endedAt: new Date().toISOString(), expectedDuration: 6, actualDuration: 6, playbackCompleted: true }))
  const count = async () => [await prisma.proofOfPlay.count({ where: { displayId: only.display.id } }), await prisma.playbackEvent.count({ where: { displayId: only.display.id } })]
  try {
    // Fail the second statement of the write, after the proofs have been inserted.
    await prisma.$executeRawUnsafe(`CREATE FUNCTION fail_playback() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW."displayId" = '${only.display.id}' THEN RAISE EXCEPTION 'test failure'; END IF; RETURN NEW; END $$`)
    await prisma.$executeRawUnsafe('CREATE TRIGGER fail_playback BEFORE INSERT ON "PlaybackEvent" FOR EACH ROW EXECUTE FUNCTION fail_playback()')
    const failed = await only.upload(events)
    assert.equal(failed.statusCode, 500, failed.body)
    assert.ok(!failed.json().data, failed.body)
    assert.deepEqual(await count(), [0, 0])
    await prisma.$executeRawUnsafe('DROP TRIGGER fail_playback ON "PlaybackEvent"')
    assert.equal((await only.upload(events)).json().data.accepted, 5)
    assert.deepEqual(await count(), [5, 5])
  } finally {
    await prisma.$executeRawUnsafe('DROP TRIGGER IF EXISTS fail_playback ON "PlaybackEvent"')
    await prisma.$executeRawUnsafe('DROP FUNCTION IF EXISTS fail_playback()')
    await prisma.playbackEvent.deleteMany({ where: { displayId: only.display.id } })
    await prisma.proofOfPlay.deleteMany({ where: { displayId: only.display.id } })
    await prisma.campaign.delete({ where: { id: campaign.id } })
    await prisma.display.delete({ where: { id: only.display.id } })
  }
})

test('a proof the database cannot hold, or two versions of one in a batch, do not hold back the rest', { skip: !enabled }, async () => {
  const campaign = await prisma.campaign.create({ data: { name: `Synthetic invalid ${randomUUID()}`, status: 'ACTIVE', commercialFundingStatus: 'INTERNAL_TEST' } })
  const creative = await prisma.creative.create({ data: { campaignId: campaign.id, name: 'main', type: 'IMAGE', status: 'APPROVED' } })
  const only = await screen(campaign.id)
  const event = () => ({ eventId: randomUUID(), campaignId: campaign.id, creativeId: creative.id, slot: 'MAIN', deliveryGrantId: `${campaign.id}:${only.display.id}`, deliveryQuotaRevision: 1, startedAt: new Date(Date.now() - 6000).toISOString(), endedAt: new Date().toISOString(), expectedDuration: 6, actualDuration: 6, playbackCompleted: true })
  try {
    const good = event(), nul = { ...event(), failureReason: 'bad\u0000text' }, huge = { ...event(), manifestVersion: 3_000_000_000 }
    const { eventId: _, ...anonymous } = event()
    const reply = await only.upload([nul, good, huge, anonymous, { ...good, actualDuration: 5 }])
    assert.equal(reply.statusCode, 200, reply.body)
    assert.deepEqual(reply.json().data.acceptedEventIds, [good.eventId])
    assert.deepEqual(reply.json().data.rejected.map((item: { eventId: string; code: string }) => [item.eventId, item.code]), [[nul.eventId, 'PROOF_INVALID'], [huge.eventId, 'PROOF_INVALID'], [good.eventId, 'PROOF_IDEMPOTENCY_CONFLICT']])
    assert.deepEqual((await prisma.proofOfPlay.findMany({ where: { displayId: only.display.id } })).map(row => [row.proofId, row.actualDuration]), [[good.eventId, 6]])
    assert.equal((await only.upload([nul])).statusCode, 422)
  } finally {
    await prisma.playbackEvent.deleteMany({ where: { displayId: only.display.id } })
    await prisma.proofOfPlay.deleteMany({ where: { displayId: only.display.id } })
    await prisma.campaign.delete({ where: { id: campaign.id } })
    await prisma.display.delete({ where: { id: only.display.id } })
  }
})
