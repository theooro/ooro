import assert from 'node:assert/strict'
import test from 'node:test'
import type { Prisma } from '@prisma/client'
import { accrueRide } from './compensation.js'

test('reaccrual flags differing earnings once without rewriting recorded money or status', async () => {
  const held = { id: 'old-earning', sourceKey: 'ride:ride:BASE_COMPENSATION', amountMinor: 999n, status: 'PENDING' }
  const audits: unknown[] = []
  const tx = {
    $executeRaw: async () => 1,
    ride: { findUnique: async () => ({ driverId: 'driver', state: 'COMPLETED', startedAt: new Date(0), completedAt: new Date(60_000), events: [] }) },
    earningEntry: {
      findFirst: async () => null,
      findUnique: async ({ where }: { where: { sourceKey: string } }) => where.sourceKey === held.sourceKey ? held : null,
      create: async () => { assert.fail('zero incentive must not create another earning') },
      update: async () => { assert.fail('existing money must never be modified by accrual') },
    },
    driverCompensation: { findFirst: async () => ({ planId: 'plan' }) },
    compensationPlan: { findUnique: async () => ({ id: 'plan', approvedAt: new Date(), rules: { basePaise: 800, baseBasis: 'RIDE', minDutyMinutes: 0, maxBasePerDay: 1, ridePaise: 0, adPerMinutePaise: 100, compensateCachedPlays: false } }) },
    proofOfPlay: { findMany: async () => [] },
    creative: { findMany: async () => [] },
    auditLog: { findFirst: async () => audits[0] ?? null, create: async (entry: unknown) => { audits.push(entry) } },
  } as unknown as Prisma.TransactionClient
  await accrueRide(tx, 'ride')
  await accrueRide(tx, 'ride')
  assert.equal(held.amountMinor, 999n)
  assert.equal(held.status, 'PENDING')
  assert.deepEqual(audits, [{ data: { actorRole: 'SYSTEM', action: 'EARNING_RECONCILIATION_REQUIRED', entityType: 'EarningEntry', entityId: 'old-earning', before: { amountMinor: '999', status: 'PENDING' }, after: { proposedAmountMinor: '800', reason: 'ACCRUAL_DIFFERS_FROM_RECORDED_EARNING' } } }])
})
