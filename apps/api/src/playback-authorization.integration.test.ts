import assert from 'node:assert/strict'
import test from 'node:test'
import { randomUUID } from 'node:crypto'
import { app } from './server.js'
import { prisma } from './prisma.js'
import { hashSecret } from './http.js'

const enabled = process.env.OORO_DELIVERY_TESTS === 'true' && /ooro_test/.test(process.env.DATABASE_URL ?? '')
const tick = () => new Promise(resolve => setTimeout(resolve, 60))

async function screenFixture(status = 'ACTIVE') {
  const token = randomUUID()
  const display = await prisma.display.create({ data: { deviceId: `auth-${token}`, name: 'Synthetic authorization screen', deviceTokenHash: hashSecret(token) } })
  const campaign = await prisma.campaign.create({ data: { name: `Synthetic authorization ${token}`, status, commercialFundingStatus: 'INTERNAL_TEST' } })
  const creative = await prisma.creative.create({ data: { campaignId: campaign.id, name: 'main', type: 'IMAGE', status: 'APPROVED', durationSeconds: 10 } })
  await prisma.displayCampaignAssignment.create({ data: { campaignId: campaign.id, displayId: display.id } })
  const proof = (startedAt = new Date(), eventId = randomUUID()) => ({ eventId, campaignId: campaign.id, creativeId: creative.id, startedAt: startedAt.toISOString(), endedAt: new Date(startedAt.getTime() + 10_000).toISOString(), expectedDuration: 10, actualDuration: 10, playbackCompleted: true })
  const upload = async (...events: ReturnType<typeof proof>[]) => {
    const response = await app.inject({ method: 'POST', url: '/api/device/proof-of-play', headers: { authorization: `Bearer ${token}` }, payload: { events } })
    assert.equal(response.statusCode, 200, response.body)
    return prisma.proofOfPlay.findMany({ where: { proofId: { in: events.map(event => event.eventId) } } })
  }
  const judged = async (event: ReturnType<typeof proof>) => { const [row] = await upload(event); return row!.invalidReason ?? row!.status }
  const setStatus = (next: string) => prisma.campaign.update({ where: { id: campaign.id }, data: { status: next } })
  const assign = (active: boolean) => prisma.displayCampaignAssignment.updateMany({ where: { displayId: display.id, campaignId: campaign.id }, data: { active } })
  return { token, display, campaign, proof, upload, judged, setStatus, assign }
}

test('playback counts only for the time the screen was authorized, however late it is uploaded', { skip: !enabled }, async () => {
  const screen = await screenFixture()
  await tick()
  const before = screen.proof()
  await tick()
  await screen.assign(false)
  await tick()
  assert.equal(await screen.judged(before), 'VALID', 'played while assigned, uploaded after removal')
  assert.equal(await screen.judged(screen.proof()), 'AUTHORIZATION_ENDED', 'played after removal, inside the 15 minute lease')
  assert.equal(await screen.judged(screen.proof(new Date(Date.now() + 16 * 60_000))), 'PLAYBACK_IN_FUTURE')
  // Move the whole history back an hour to see a play long after the lease ran out.
  await prisma.$executeRaw`UPDATE "DeliveryAuthorization" SET "validFrom" = "validFrom" - interval '1 hour', "validUntil" = "validUntil" - interval '1 hour' WHERE "displayId" = ${screen.display.id}::uuid`
  assert.equal(await screen.judged(screen.proof()), 'AUTHORIZATION_EXPIRED')
})

test('a paused campaign earns nothing for the pause and counts again after it resumes', { skip: !enabled }, async () => {
  const screen = await screenFixture('APPROVED')
  assert.equal(await screen.judged(screen.proof()), 'NOT_AUTHORIZED_AT_PLAYBACK', 'approved is not yet delivering')
  await screen.setStatus('ACTIVE'); await tick()
  const running = screen.proof()
  await tick(); await screen.setStatus('PAUSED'); await tick()
  const paused = screen.proof()
  await new Promise(resolve => setTimeout(resolve, 2500))
  await screen.setStatus('ACTIVE'); await tick()
  assert.equal(await screen.judged(running), 'VALID')
  assert.equal(await screen.judged(paused), 'AUTHORIZATION_ENDED')
  assert.equal(await screen.judged(screen.proof()), 'VALID')
})

test('a refused play is kept, acknowledged once and never turns valid on resend', { skip: !enabled }, async () => {
  const screen = await screenFixture()
  await screen.assign(false); await tick()
  const late = screen.proof()
  await screen.upload(late)
  await screen.assign(true)
  const rows = await screen.upload(late, late)
  assert.equal(rows.length, 1)
  assert.equal(rows[0]!.status, 'REJECTED')
})

test('playback older than the upload window is refused', { skip: !enabled }, async () => {
  const screen = await screenFixture()
  await prisma.$executeRaw`UPDATE "DeliveryAuthorization" SET "validFrom" = "validFrom" - interval '90 days' WHERE "displayId" = ${screen.display.id}::uuid`
  assert.equal(await screen.judged(screen.proof(new Date(Date.now() - 31 * 86_400_000))), 'PLAYBACK_TOO_OLD')
  assert.equal(await screen.judged(screen.proof(new Date(Date.now() - 29 * 86_400_000))), 'VALID')
})

test('concurrent assignment and status changes leave exactly the current authorization open', { skip: !enabled }, async () => {
  const screen = await screenFixture()
  for (let round = 0; round < 10; round++) await Promise.allSettled([screen.assign(round % 2 === 0), screen.setStatus(round % 3 === 0 ? 'PAUSED' : 'ACTIVE'), screen.assign(round % 2 === 1), screen.setStatus('ACTIVE')])
  for (const [status, active, open] of [['ACTIVE', true, 1], ['PAUSED', true, 0], ['ACTIVE', false, 0], ['ACTIVE', true, 1]] as const) {
    await screen.setStatus(status); await screen.assign(active)
    assert.equal(await prisma.deliveryAuthorization.count({ where: { displayId: screen.display.id, validUntil: null } }), open, `${status} ${active}`)
  }
  await prisma.displayCampaignAssignment.deleteMany({ where: { displayId: screen.display.id } })
  assert.equal(await prisma.deliveryAuthorization.count({ where: { displayId: screen.display.id, validUntil: null } }), 0)
})

test('a screen that had already heard of the removal is not playing from cache', { skip: !enabled }, async () => {
  const screen = await screenFixture()
  await screen.assign(false); await tick()
  const unaware = screen.proof()
  await tick()
  await prisma.displayCommand.create({ data: { displayId: screen.display.id, commandType: 'SYNC_MANIFEST', status: 'ACKNOWLEDGED', deliveredAt: new Date(), acknowledgedAt: new Date() } })
  await tick()
  assert.equal(await screen.judged(unaware), 'AUTHORIZATION_ENDED', 'played before the screen heard')
  assert.equal(await screen.judged(screen.proof()), 'AUTHORIZATION_EXPIRED', 'played after it acknowledged the change')
})

test('only a sync that began after the cutoff and succeeded shows the screen had heard', { skip: !enabled }, async () => {
  const sync = async (report: (command: string, post: (status: string) => Promise<unknown>, cutOff: () => Promise<void>) => Promise<void>) => {
    const screen = await screenFixture()
    await tick()
    const command = await prisma.displayCommand.create({ data: { displayId: screen.display.id, commandType: 'SYNC_MANIFEST' } })
    const headers = { authorization: `Bearer ${screen.token}` }
    const post = async (status: string) => assert.equal((await app.inject({ method: 'POST', url: `/api/device/commands/${command.id}/ack`, headers, payload: { status } })).statusCode, 200)
    const cutOff = async () => { await tick(); await screen.assign(false); await tick() }
    const poll = () => app.inject({ url: '/api/device/commands', headers })
    await report(command.id, async status => { if (status === 'POLL') await poll(); else await post(status) }, cutOff)
    await tick()
    return screen.judged(screen.proof())
  }
  assert.equal(await sync(async (_, post, cut) => { await cut(); await post('POLL'); await post('PROCESSING'); await post('SUCCEEDED') }), 'AUTHORIZATION_EXPIRED', 'successful')
  assert.equal(await sync(async (_, post, cut) => { await cut(); await post('POLL'); await post('SUCCEEDED') }), 'AUTHORIZATION_EXPIRED', 'successful on a player that reports no progress')
  assert.equal(await sync(async (_, post, cut) => { await cut(); await post('POLL'); await post('PROCESSING'); await post('FAILED') }), 'AUTHORIZATION_ENDED', 'failed')
  assert.equal(await sync(async (_, post, cut) => { await cut(); await post('POLL'); await post('PROCESSING') }), 'AUTHORIZATION_ENDED', 'interrupted')
  assert.equal(await sync(async (_, post, cut) => { await post('POLL'); await post('PROCESSING'); await cut(); await post('SUCCEEDED') }), 'AUTHORIZATION_ENDED', 'ran before the cutoff, acknowledged after it')
})

test('the campaign end date cuts delivery off, and changing it later reaches back to nothing', { skip: !enabled }, async () => {
  const screen = await screenFixture()
  await tick()
  const authorized = screen.proof()
  await tick()
  await prisma.campaign.update({ where: { id: screen.campaign.id }, data: { endsAt: new Date() } })
  await tick()
  assert.equal(await screen.judged(authorized), 'VALID', 'played before the date was changed')
  assert.equal(await screen.judged(screen.proof()), 'AUTHORIZATION_ENDED', 'played after the new end')
})
