import assert from 'node:assert/strict'
import test from 'node:test'
import { randomUUID } from 'node:crypto'
import { app } from './server.js'
import { prisma } from './prisma.js'
import { issueTokens } from './http.js'

const enabled = process.env.OORO_DELIVERY_TESTS === 'true' && /ooro_test/.test(process.env.DATABASE_URL ?? '')
const base = '/api/admin/finance/reconciliation-flags'

async function staff(role: 'FINANCE' | 'SUPER_ADMIN' | 'OPERATIONS') {
  const user = await prisma.user.create({ data: { role, accountStatus: 'ACTIVE' } })
  const headers = { authorization: `Bearer ${(await issueTokens(user.id, role, undefined, { mfaVerifiedAt: new Date() })).accessToken}` }
  return { id: user.id, get: (url: string) => app.inject({ method: 'GET', url, headers }), post: (url: string, payload: object = {}) => app.inject({ method: 'POST', url, headers, payload }) }
}

/** A driver on a ride-basis plan, rides of ten minutes and plays of one. */
async function fixture() {
  const user = await prisma.user.create({ data: { role: 'DRIVER', accountStatus: 'ACTIVE', driver: { create: {} } }, include: { driver: true } })
  const driverId = user.driver!.id
  const plan = await prisma.compensationPlan.create({ data: { name: `Synthetic ${randomUUID()}`, createdBy: user.id, approvedBy: user.id, approvedAt: new Date(), rules: { basePaise: 800, baseBasis: 'RIDE', minDutyMinutes: 0, maxBasePerDay: 1, ridePaise: 50, adPerMinutePaise: 100, compensateCachedPlays: false } } })
  const display = await prisma.display.create({ data: { deviceId: `recon-${randomUUID()}`, name: 'Synthetic' } })
  const campaign = await prisma.campaign.create({ data: { name: `Synthetic recon ${randomUUID()}` } })
  const creative = await prisma.creative.create({ data: { campaignId: campaign.id, name: 'c', type: 'IMAGE', durationSeconds: 60 } })
  const at = new Date('2026-06-15T06:00:00Z')
  const ride = (state = 'COMPLETED') => prisma.ride.create({ data: { driverId, provider: 'OORO_NATIVE', source: 'SYNTHETIC', state, startedAt: new Date(+at - 600_000), completedAt: at } })
  const play = (rideId: string, secondsIn = 0) => prisma.proofOfPlay.create({ data: { proofId: randomUUID(), rideId, displayId: display.id, campaignId: campaign.id, creativeId: creative.id, playbackStartedAt: new Date(+at - 600_000 + secondsIn * 1000), expectedDuration: 60, actualDuration: 60, playbackCompleted: true, status: 'VALID' } })
  const earn = (rideId: string | null, type: string, amount: number, extra: { status?: string; createdAt?: Date; dutySessionId?: string } = {}) => prisma.earningEntry.create({ data: { driverId, rideId, type, amountMinor: BigInt(amount), planId: plan.id, workedAt: at, ...extra } })
  const ledger = () => prisma.earningEntry.findMany({ where: { driverId }, orderBy: { id: 'asc' } })
  return { driverId, ride, play, earn, ledger }
}
const flagsFor = async (driverId: string) => (await prisma.earningReconciliationFlag.findMany({ where: { driverId }, orderBy: [{ reason: 'asc' }, { recordedAmountMinor: 'asc' }] }))

test('a scan flags each kind of wrong earning once and leaves the ledger as it was', { skip: !enabled }, async () => {
  const f = await fixture()
  const cancelled = await f.ride('CANCELLED'), legacyCancel = await f.ride(), over = await f.ride(), doubled = await f.ride()
  await prisma.rideEvent.create({ data: { eventId: randomUUID(), rideId: legacyCancel.id, provider: 'OORO_NATIVE', eventType: 'RIDE_CANCELLED', occurredAt: new Date(), confidence: 1 } })
  await f.earn(cancelled.id, 'RIDE_EARNING', 41, { status: 'AVAILABLE' })
  await f.earn(legacyCancel.id, 'BASE_COMPENSATION', 800, { createdAt: new Date('2026-06-15T01:00:00Z') })
  // Two plays over the same minute are one minute: 100, not 200.
  await f.play(over.id); await f.play(over.id)
  await f.earn(over.id, 'AD_INCENTIVE', 200)
  await f.earn(over.id, 'BASE_COMPENSATION', 800, { createdAt: new Date('2026-06-15T02:00:00Z') })
  await f.earn(doubled.id, 'BASE_COMPENSATION', 801, { createdAt: new Date('2026-06-15T03:00:00Z') })
  await f.earn(doubled.id, 'RIDE_EARNING', 50, { createdAt: new Date('2026-06-15T03:00:00Z') })
  await f.earn(doubled.id, 'RIDE_EARNING', 51, { createdAt: new Date('2026-06-15T04:00:00Z') })
  // Correct pay, duty pay and what is already reversed are left alone.
  await f.earn(doubled.id, 'AD_INCENTIVE', 0)
  await f.earn(null, 'BASE_COMPENSATION', 802, { dutySessionId: randomUUID(), createdAt: new Date('2026-06-15T05:00:00Z') })
  await f.earn(cancelled.id, 'AD_INCENTIVE', 100, { status: 'REVERSED' })
  const before = await f.ledger()
  const finance = await staff('FINANCE')
  const scans = await Promise.all([finance.post(`${base}/scan`), finance.post(`${base}/scan`)])
  for (const scan of scans) assert.equal(scan.statusCode, 200, scan.body)
  assert.equal((await finance.post(`${base}/scan`)).json().data.flagged, 0)
  assert.deepEqual((await flagsFor(f.driverId)).map(flag => [flag.reason, flag.recordedAmountMinor, flag.expectedAmountMinor, flag.status]), [
    ['AD_INCENTIVE_OVER_BOUND', 200n, 100n, 'OPEN'],
    ['BASE_OVER_DAILY_CAP', 801n, 0n, 'OPEN'],
    ['CANCELLED_RIDE', 41n, 0n, 'OPEN'],
    ['CANCELLED_RIDE', 800n, 0n, 'OPEN'],
    ['DUPLICATE_RIDE_EARNING', 51n, 0n, 'OPEN'],
  ])
  assert.deepEqual(await f.ledger(), before)
  const audits = await prisma.auditLog.findMany({ where: { action: 'EARNING_FLAGGED', entityId: { in: before.map(entry => entry.id) } } })
  assert.equal(audits.length, 5)
})

test('pruned proofs leave an incentive unjudged, not flagged', { skip: !enabled }, async () => {
  const f = await fixture()
  const ride = await f.ride()
  // A day of its own, so the archive row touches no other test.
  await prisma.ride.update({ where: { id: ride.id }, data: { startedAt: new Date('2025-03-02T06:00:00Z'), completedAt: new Date('2025-03-02T06:10:00Z') } })
  await f.earn(ride.id, 'AD_INCENTIVE', 100)
  await prisma.proofArchive.create({ data: { day: new Date('2025-03-02T00:00:00Z'), revision: 1, part: 0, objectKey: `synthetic/${randomUUID()}`, sha256: 'x', bytes: 1, proofCount: 1, eventCount: 0, actualSeconds: 60n, proofsPruned: 1 } })
  const scan = await (await staff('FINANCE')).post(`${base}/scan`)
  assert.ok(scan.json().data.unverifiable >= 1, scan.body)
  assert.deepEqual(await flagsFor(f.driverId), [])
})

test('reviewing a flag records a decision once, for Finance only, and changes no earning', { skip: !enabled }, async () => {
  const f = await fixture()
  const ride = await f.ride('CANCELLED')
  const entry = await f.earn(ride.id, 'RIDE_EARNING', 50, { status: 'AVAILABLE' })
  const finance = await staff('FINANCE'), owner = await staff('SUPER_ADMIN'), operations = await staff('OPERATIONS')
  for (const reply of [await operations.post(`${base}/scan`), await operations.get(base), await app.inject({ method: 'GET', url: base })]) assert.ok([401, 403].includes(reply.statusCode), reply.body)
  await finance.post(`${base}/scan`)
  const [flag] = await flagsFor(f.driverId)
  const listed = (await finance.get(`${base}?status=OPEN&driverId=${f.driverId}`)).json().data
  assert.deepEqual([listed.total, listed.items[0].id, listed.items[0].recordedAmountMinor, listed.items[0].entryStatus], [1, flag!.id, '50', 'AVAILABLE'])
  assert.equal((await operations.post(`${base}/${flag!.id}/review`, { note: 'Recover later' })).statusCode, 403)
  assert.equal((await finance.post(`${base}/${flag!.id}/review`, { note: ' ' })).statusCode, 422)
  const before = await f.ledger()
  const reviewed = await finance.post(`${base}/${flag!.id}/review`, { note: 'Recover from the next payout' })
  assert.deepEqual([reviewed.json().data?.status, reviewed.json().data?.reviewedBy, reviewed.json().data?.decisionNote], ['REVIEWED', finance.id, 'Recover from the next payout'], reviewed.body)
  assert.equal((await owner.post(`${base}/${flag!.id}/review`, { note: 'Changed my mind' })).json().error?.code, 'FLAG_ALREADY_REVIEWED')
  assert.equal((await finance.post(`${base}/scan`)).statusCode, 200)
  assert.equal((await flagsFor(f.driverId)).length, 1)
  assert.deepEqual(await f.ledger(), before)
  // The history cannot be rewritten, in the database itself.
  await assert.rejects(prisma.earningReconciliationFlag.update({ where: { id: flag!.id }, data: { decisionNote: 'edited' } }), /append-only|reviewed once/)
  await assert.rejects(prisma.earningReconciliationFlag.delete({ where: { id: flag!.id } }), /append-only|reviewed once/)
  const audit = await prisma.auditLog.findFirstOrThrow({ where: { action: 'EARNING_FLAG_REVIEWED', entityId: entry.id } })
  await assert.rejects(prisma.auditLog.delete({ where: { id: audit.id } }), /append-only/)
  const history = (await finance.get('/api/admin/finance/history')).json().data.items
  assert.ok(history.some((item: { action: string }) => item.action === 'EARNING_FLAG_REVIEWED'))
})
