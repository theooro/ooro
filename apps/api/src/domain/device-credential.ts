import { randomUUID } from 'node:crypto'
import type { Prisma, PrismaClient } from '@prisma/client'
import { ApiError, unauthorized } from '../errors.js'

// Device management credentials. The same file serves apps/api and apps/deviceos-api; a test keeps the copies equal.

/** How long a renewed credential lasts. Players renew after 30 days, so one that connects at all never reaches it. */
export const DEVICE_TOKEN_TTL_MS = 180 * 86_400_000
/** Requests already on their way with the replaced credential are still answered for this long. */
export const DEVICE_TOKEN_GRACE_MS = 10 * 60_000

// NO KEY: inserting a request receipt already shares the device's key, and upgrading past that deadlocks.
const lockDevice = (tx: Prisma.TransactionClient, id: string) => tx.$queryRaw`SELECT id FROM "ManagedDevice" WHERE id = ${id}::uuid FOR NO KEY UPDATE`
/** The credentials a device was already using before `id` took over. */
const endOthers = (tx: Prisma.TransactionClient, managedDeviceId: string, id: string, now: Date) => {
  const end = new Date(now.getTime() + DEVICE_TOKEN_GRACE_MS)
  return tx.deviceCredential.updateMany({ where: { managedDeviceId, id: { not: id }, revokedAt: null, OR: [{ expiresAt: null }, { expiresAt: { gt: end } }] }, data: { expiresAt: end } })
}

/**
 * The managed device a credential belongs to. A renewed credential takes over on its first use, never before: until
 * then the device may not have received it. Revoking, unpairing or enrolling again ends every credential at once.
 */
export async function deviceForTokenHash(prisma: PrismaClient, tokenHash: string, now = new Date()) {
  const find = () => prisma.deviceCredential.findFirst({
    where: { tokenHash, revokedAt: null, OR: [{ expiresAt: null }, { expiresAt: { gt: now } }], managedDevice: { revokedAt: null, enrollmentStatus: { not: 'REVOKED' } } },
    include: { managedDevice: { include: { display: true } } },
  })
  const credential = await find()
  if (!credential) throw unauthorized('Invalid, expired, or revoked DeviceOS credentials')
  if (credential.lastUsedAt) {
    await prisma.deviceCredential.update({ where: { id: credential.id }, data: { lastUsedAt: now } })
    return credential.managedDevice
  }
  await prisma.$transaction(async tx => {
    await lockDevice(tx, credential.managedDeviceId)
    // A newer renewal or a revocation may have ended it while this request waited for the lock.
    const { count } = await tx.deviceCredential.updateMany({ where: { id: credential.id, revokedAt: null }, data: { lastUsedAt: now } })
    if (!count) throw unauthorized('Invalid, expired, or revoked DeviceOS credentials')
    await endOthers(tx, credential.managedDeviceId, credential.id, now)
  })
  return credential.managedDevice
}

/** Issues the next credential. Asking again replaces one that was never used, so a lost response costs nothing. */
export async function issueDeviceRenewal(tx: Prisma.TransactionClient, managedDeviceId: string, presentedHash: string, tokenHash: string, now = new Date()) {
  await lockDevice(tx, managedDeviceId)
  const held = await tx.deviceCredential.findMany({ where: { managedDeviceId, revokedAt: null, managedDevice: { revokedAt: null } }, orderBy: [{ issuedAt: 'desc' }, { createdAt: 'desc' }] })
  // The newest one the device has used is in force. An older one may finish requests, not obtain a new one.
  const current = held.find(credential => credential.lastUsedAt)
  if (current?.tokenHash !== presentedHash) throw new ApiError('CREDENTIAL_RENEWAL_REFUSED', 'This device cannot renew its credential now', 409)
  await tx.deviceCredential.updateMany({ where: { managedDeviceId, revokedAt: null, lastUsedAt: null }, data: { revokedAt: now } })
  const credentialId = randomUUID(), expiresAt = new Date(now.getTime() + DEVICE_TOKEN_TTL_MS)
  await tx.deviceCredential.create({ data: { managedDeviceId, credentialId, tokenHash, issuedAt: now, expiresAt } })
  return { credentialId, expiresAt }
}
