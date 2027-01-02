import type { Display, Prisma, PrismaClient } from '@prisma/client'
import { ApiError, unauthorized } from '../errors.js'
import { DEVICEOS_OPEN_STATES } from './deviceos-command.js'

/** How long a renewed credential lasts. Players renew after 30 days, so one that connects at all never reaches it. */
export const DISPLAY_TOKEN_TTL_MS = 180 * 86_400_000
/** Requests already on their way with the replaced credential are still answered for this long. */
export const DISPLAY_TOKEN_GRACE_MS = 10 * 60_000

const expired = () => new ApiError('DEVICE_AUTH_EXPIRED', 'Device credential has expired; pair this screen again', 401)

/**
 * The screen a credential belongs to. A renewed credential takes over on its first use, never before: until then the
 * screen may not have received it. Unpairing, removal or a new pairing changes the screen's hash, which ends both.
 */
export async function displayForTokenHash(prisma: PrismaClient, hash: string, now = new Date()): Promise<Display> {
  const current = () => prisma.display.findFirst({ where: { deviceTokenHash: hash } })
  const display = await current()
  if (display) {
    // The end date belongs to a renewed credential. An API from before renewals pairs again without clearing it.
    if (display.deviceTokenExpiresAt && display.deviceTokenExpiresAt <= now
      && await prisma.displayTokenRenewal.findFirst({ where: { displayId: display.id, OR: [{ tokenHash: hash }, { replacesHash: hash }] }, select: { displayId: true } })) throw expired()
    return display
  }
  const renewal = await prisma.displayTokenRenewal.findFirst({ where: { OR: [{ tokenHash: hash }, { replacesHash: hash }] }, include: { display: true } })
  if (renewal?.tokenHash === hash && renewal.promotedAt) {
    // Promoted by another request between the two reads above.
    const promoted = await current()
    if (promoted) return promoted
  } else if (renewal?.tokenHash === hash) {
    if (renewal.expiresAt <= now) throw expired()
    await prisma.$transaction(async tx => {
      const { count } = await tx.display.updateMany({ where: { id: renewal.displayId, deviceTokenHash: renewal.replacesHash }, data: { deviceTokenHash: hash, deviceTokenExpiresAt: renewal.expiresAt } })
      if (!count) return
      await tx.displayTokenRenewal.update({ where: { displayId: renewal.displayId }, data: { promotedAt: now } })
      await tx.auditLog.create({ data: { actorRole: 'DEVICE', action: 'SCREEN_CREDENTIAL_RENEWED', entityType: 'Display', entityId: renewal.displayId, after: { expiresAt: renewal.expiresAt } } })
    })
    // Two first uses at once: whichever lost finds the other's result here.
    const promoted = await current()
    if (promoted) return promoted
  } else if (renewal?.promotedAt && renewal.replacesHash === hash && renewal.display.deviceTokenHash === renewal.tokenHash && now.getTime() - renewal.promotedAt.getTime() < DISPLAY_TOKEN_GRACE_MS) {
    return renewal.display
  }
  throw unauthorized('Invalid device credentials')
}

/** Issues the next credential. Asking again replaces one that was never used, so a lost response costs nothing. */
export async function issueDisplayRenewal(tx: Prisma.TransactionClient, display: Display, presentedHash: string, tokenHash: string, now = new Date()) {
  const refused = () => new ApiError('CREDENTIAL_RENEWAL_REFUSED', 'This screen cannot renew its credential now', 409)
  // Locked so that an unpair or removal under way is either seen here or ends what is issued.
  const [row] = await tx.$queryRaw<Array<{ deviceTokenHash: string | null; state: string; pairingStatus: string }>>`SELECT "deviceTokenHash", state, "pairingStatus" FROM "Display" WHERE id = ${display.id}::uuid FOR UPDATE`
  // A credential in its grace period may finish requests, not obtain a new one.
  if (!row || row.deviceTokenHash !== presentedHash || row.pairingStatus !== 'PAIRED' || ['DISABLED', 'BLOCKED', 'DELETED', 'UNPAIRED'].includes(row.state)) throw refused()
  if (await tx.displayCommand.findFirst({ where: { displayId: display.id, commandType: 'UNPAIR', status: { in: ['QUEUED', 'DELIVERED', 'RECEIVED', 'PROCESSING'] } }, select: { id: true } })) throw refused()
  const last = await tx.displayTokenRenewal.findUnique({ where: { displayId: display.id }, select: { tokenHash: true, replacesHash: true } })
  // Presented by a credential from pairing, which has no end date: one still on the row is not its own.
  if (display.deviceTokenExpiresAt && last?.tokenHash !== presentedHash && last?.replacesHash !== presentedHash) await tx.display.update({ where: { id: display.id }, data: { deviceTokenExpiresAt: null } })
  const renewal = { tokenHash, replacesHash: presentedHash, expiresAt: new Date(now.getTime() + DISPLAY_TOKEN_TTL_MS), createdAt: now, promotedAt: null }
  await tx.displayTokenRenewal.upsert({ where: { displayId: display.id }, create: { displayId: display.id, ...renewal }, update: renewal })
  return renewal.expiresAt
}

/**
 * Everything that was given to the device this screen was paired with ends with the pairing: commands not yet carried
 * out, and its device management. A replacement must not run them, and the old device must not go on being managed.
 */
export async function endPairing(tx: Prisma.TransactionClient, displayId: string, requestId: string, exceptCommandId?: string, now = new Date()) {
  await tx.displayCommand.updateMany({ where: { displayId, id: exceptCommandId ? { not: exceptCommandId } : undefined, status: { in: ['QUEUED', 'DELIVERED', 'RECEIVED', 'PROCESSING'] } }, data: { status: 'CANCELLED', cancelledAt: now, error: 'SCREEN_UNPAIRED' } })
  const device = await tx.managedDevice.findUnique({ where: { displayId }, select: { id: true, revokedAt: true } })
  if (!device || device.revokedAt) return
  await tx.managedDevice.update({ where: { id: device.id }, data: { enrollmentStatus: 'REVOKED', revokedAt: now, rowVersion: { increment: 1 } } })
  await tx.deviceCredential.updateMany({ where: { managedDeviceId: device.id, revokedAt: null }, data: { revokedAt: now } })
  await tx.deviceOsCommand.updateMany({ where: { managedDeviceId: device.id, status: { in: [...DEVICEOS_OPEN_STATES, 'PENDING_USER_ACTION'] } }, data: { status: 'CANCELLED', errorCode: 'SCREEN_UNPAIRED', errorMessage: 'The screen was unpaired' } })
  await tx.deviceOsAuditEvent.create({ data: { managedDeviceId: device.id, action: 'DEVICE_REVOKED', entityType: 'ManagedDevice', entityId: device.id, after: { enrollmentStatus: 'REVOKED', reason: 'SCREEN_UNPAIRED' }, requestId } })
}
