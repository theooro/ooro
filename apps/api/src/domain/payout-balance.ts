import type { Prisma } from '@prisma/client'
import { config } from '../config.js'
import { ApiError, notFound } from '../errors.js'
import { lockDriver } from './driver-consent.js'
import { heldAvailableEarningAmount } from './earning-reconciliation.js'
import { RELEASING_PAYOUT_STATES } from './money-constants.js'

// Earnings remain gross ledger entries. A withdrawal consumes availability
// until finance confirms a failure, cancellation or reversal.
export async function driverBalance(tx: Prisma.TransactionClient, driverId: string) {
  const earnings = await tx.earningEntry.groupBy({
    by: ['status'], where: { driverId }, _sum: { amountMinor: true },
  })
  // Keep original ledger rows untouched; only available money is held from payout use.
  const held = await heldAvailableEarningAmount(tx, driverId)
  const used = await tx.payout.aggregate({
    where: { driverId, status: { notIn: RELEASING_PAYOUT_STATES } },
    _sum: { amountMinor: true },
  })
  const sum = (status?: string) => earnings.reduce((total, row) =>
    !status || row.status === status ? total + (row._sum.amountMinor ?? 0n) : total, 0n)
  return {
    availableBalanceMinor: sum('AVAILABLE') - held - (used._sum.amountMinor ?? 0n),
    heldForReconciliationMinor: held,
    pendingBalanceMinor: sum('PENDING') + sum('VERIFIED'),
    lifetimeEarningsMinor: sum() - sum('REVERSED'),
    currency: 'INR',
  }
}

export async function requestPayout(tx: Prisma.TransactionClient, driverId: string,
  input: { payoutMethodId: string; amountMinor: bigint; idempotencyKey: string }) {
  // Use the same lock as ride events/cancellation, so a payout cannot cross a committed cancel.
  await lockDriver(tx, driverId)
  // Also serialize this driver's requests before reading the balance or retry key.
  await tx.$queryRaw`SELECT id FROM "Driver" WHERE id = ${driverId}::uuid FOR UPDATE`
  const prior = await tx.payout.findUnique({ where: { idempotencyKey: input.idempotencyKey } })
  if (prior) {
    if (prior.driverId !== driverId || prior.amountMinor !== input.amountMinor || prior.payoutMethodId !== input.payoutMethodId)
      throw new ApiError('PAYOUT_CONFLICT', 'Payout key already used', 409)
    return prior
  }
  const method = await tx.payoutMethod.findFirst({
    where: { id: input.payoutMethodId, driverId, verified: true },
  })
  if (!method) throw notFound('Verified payout method not found')
  const balance = await driverBalance(tx, driverId)
  if (input.amountMinor <= 0n || input.amountMinor < config.payoutMinimumMinor || input.amountMinor > balance.availableBalanceMinor)
    throw new ApiError('INVALID_PAYOUT_AMOUNT', 'Payout amount is not available', 422)
  const payout = await tx.payout.create({ data: { ...input, driverId, status: 'REQUESTED' } })
  await tx.auditLog.create({ data: { actorRole: 'DRIVER', action: 'PAYOUT_REQUESTED', entityType: 'Payout', entityId: payout.id, after: { amountMinor: payout.amountMinor.toString() } } })
  return payout
}
