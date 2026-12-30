import assert from 'node:assert/strict'
import test from 'node:test'
import type { Prisma } from '@prisma/client'
import { moveEarning } from './money-workflow.js'

function fixture(options: { status?: string; cancelled?: boolean; state?: string; eligibleProofs?: number; duty?: boolean } = {}) {
  const entry = { id: 'entry', driverId: 'driver', rideId: options.duty ? null : 'ride', dutySessionId: options.duty ? 'duty' : null, type: 'AD_INCENTIVE', amountMinor: 100n, status: options.status ?? 'PENDING', createdBy: 'maker', verifiedBy: 'checker' }
  let writes = 0
  let proofQuery: unknown
  const tx = {
    $queryRaw: async () => [],
    earningEntry: {
      findUnique: async () => ({ ...entry }),
      update: async ({ data }: { data: object }) => { writes++; return { ...entry, ...data } },
    },
    ride: { findUnique: async () => ({ driverId: 'driver', state: options.state ?? 'COMPLETED', events: options.cancelled ? [{ id: 'cancellation' }] : [] }) },
    dutySession: { findUnique: async () => ({ driverId: 'driver', endedAt: new Date() }) },
    proofOfPlay: { count: async (query: unknown) => { proofQuery = query; return options.eligibleProofs ?? 1 } },
    auditLog: { create: async () => { writes++ } },
  } as unknown as Prisma.TransactionClient
  return { tx, entry, writes: () => writes, query: () => proofQuery }
}

for (const step of ['verify', 'release'] as const) {
  for (const historical of [false, true]) {
    test(`${step} refuses ${historical ? 'historically completed' : 'cancelled'} ride without changing its ledger`, async () => {
      const f = fixture({ status: step === 'verify' ? 'PENDING' : 'VERIFIED', cancelled: true, state: historical ? 'COMPLETED' : 'CANCELLED' })
      await assert.rejects(moveEarning(f.tx, 'entry', step, { userId: 'independent', role: 'FINANCE' }), { code: 'RIDE_NOT_VERIFIED' })
      assert.equal(f.writes(), 0)
    })
  }
  test(`${step} checks eligible playback and preserves an unsupported incentive`, async () => {
    const f = fixture({ status: step === 'verify' ? 'PENDING' : 'VERIFIED', eligibleProofs: 0 })
    await assert.rejects(moveEarning(f.tx, 'entry', step, { userId: 'independent', role: 'FINANCE' }), { code: 'PLAYBACK_NOT_VERIFIED' })
    assert.deepEqual(f.query(), { where: { rideId: 'ride', playbackCompleted: true, timingVerified: true, campaignId: { not: null }, creativeId: { not: null }, status: 'VALID' } })
    assert.equal(f.writes(), 0)
  })
}

test('approved duty earnings are independent of ride cancellation', async () => {
  const f = fixture({ duty: true })
  const result = await moveEarning(f.tx, 'entry', 'verify', { userId: 'independent', role: 'FINANCE' })
  assert.equal(result.status, 'VERIFIED')
  assert.equal(f.query(), undefined)
  assert.equal(f.writes(), 2)
})
