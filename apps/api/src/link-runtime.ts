import { randomUUID } from 'node:crypto'
import type { LinkGrant, LinkProducerKey, Prisma } from '@prisma/client'
import { decodeProtectedHeader } from 'jose'
import { z, ZodError } from 'zod'
import { prisma } from './prisma.js'
import { ApiError, forbidden } from './errors.js'
import { takeToken } from './domain/rate-limit.js'
import { assertLinkEnabled, validateLinkTiming } from './domain/link-policy.js'
import { contentDigest, driverLocationBodySchema, envelopeSchema, LINK_LIMITS, LINK_MESSAGE_TYPES, LINK_TYP, linkServerKeys, parseDeviceKey, sealedSchema, signJws, unseal, verifyJws, type DriverLocationBody, type LinkServerKeys } from './domain/link-protocol.js'
import { ingestPulseBatch } from './pulse-ingest.js'

export type LinkActor = { type: 'DRIVER_PHONE' | 'SCREEN'; ownerId: string; deviceBinding: string; userId?: string }
type Tx = Prisma.TransactionClient
let cachedKeys: { configuration: string; keys: Promise<LinkServerKeys> } | null = null

export function configuredLinkKeys() {
  assertLinkEnabled()
  const signing = process.env.OORO_LINK_SIGNING_PRIVATE_JWK ?? ''
  const sealing = process.env.OORO_LINK_SEALING_PRIVATE_JWK ?? ''
  const configuration = `${signing}\n${sealing}`
  if (!cachedKeys || cachedKeys.configuration !== configuration) cachedKeys = {
    configuration,
    keys: linkServerKeys(signing, sealing).catch(() => { throw new ApiError('LINK_NOT_CONFIGURED', 'Link server keys are not configured', 503) }),
  }
  return cachedKeys.keys
}

export async function linkKeyConfiguration() {
  const keys = await configuredLinkKeys()
  return {
    version: 1,
    signing: { kid: keys.signing.kid, spki: keys.signing.spki },
    sealing: {
      kid: keys.sealing.kid,
      jwk: keys.sealing.publicKey.export({ format: 'jwk' }),
      spki: keys.sealing.spki,
    },
    limits: LINK_LIMITS,
    allowedTypes: LINK_MESSAGE_TYPES,
  }
}

export async function validateActor(tx: Tx, actor: LinkActor) {
  if (actor.type === 'DRIVER_PHONE') {
    const device = await tx.driverDevice.findFirst({ where: { driverId: actor.ownerId, installationId: actor.deviceBinding, revokedAt: null, driver: { userId: actor.userId, user: { accountStatus: 'ACTIVE', role: 'DRIVER', deactivatedAt: null } } }, select: { id: true } })
    if (!device) throw forbidden('The driver installation is not active')
  } else {
    const display = await tx.display.findFirst({ where: { id: actor.ownerId, deviceId: actor.deviceBinding, pairingStatus: 'PAIRED' }, select: { id: true } })
    if (!display) throw forbidden('The screen is not paired')
  }
}

const registration = z.object({ keyId: z.uuid(), publicSpki: z.string().min(32).max(1024), proof: z.string().min(1).max(4096) }).strict()
export async function enrollLinkKey(actor: LinkActor, body: unknown) {
  await configuredLinkKeys()
  const input = registration.parse(body)
  const publicKey = parseDeviceKey(input.publicSpki)
  if (!publicKey) throw new ApiError('LINK_KEY_INVALID', 'A supported device public key is required', 422)
  let proof: unknown
  try {
    if (decodeProtectedHeader(input.proof).kid !== input.keyId) throw new Error('key mismatch')
    proof = await verifyJws(input.proof, publicKey, LINK_TYP.key)
  } catch { throw new ApiError('LINK_KEY_PROOF_REQUIRED', 'The device must prove possession of this key', 403) }
  const expected = z.object({ v: z.literal(1), kid: z.uuid(), deviceBinding: z.string().min(1).max(160) }).strict().parse(proof)
  if (expected.kid !== input.keyId || expected.deviceBinding !== actor.deviceBinding) throw forbidden('This key proof belongs to another installation')
  return prisma.$transaction(async tx => {
    await validateActor(tx, actor)
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`link-owner:${actor.type}:${actor.ownerId}:${actor.deviceBinding}`}, 0))`
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`link-key:${input.keyId}`}, 0))`
    const existing = await tx.linkProducerKey.findUnique({ where: { id: input.keyId } })
    if (existing) {
      if (existing.ownerType !== actor.type || existing.ownerId !== actor.ownerId || existing.deviceBinding !== actor.deviceBinding || existing.publicSpki !== input.publicSpki || existing.revokedAt) throw forbidden('The key id cannot be reused')
      return { keyId: existing.id, createdAt: existing.createdAt }
    }
    if (await tx.linkProducerKey.count({ where: { ownerType: actor.type, ownerId: actor.ownerId, deviceBinding: actor.deviceBinding, revokedAt: null } }) >= 4) throw new ApiError('LINK_KEY_LIMIT', 'Revoke an unused key before enrolling another', 429)
    const key = await tx.linkProducerKey.create({ data: { id: input.keyId, ownerType: actor.type, ownerId: actor.ownerId, deviceBinding: actor.deviceBinding, publicSpki: input.publicSpki } })
    await tx.auditLog.create({ data: { actorId: actor.userId ?? null, actorRole: actor.type === 'SCREEN' ? 'DEVICE' : 'DRIVER', action: 'LINK_KEY_ENROLLED', entityType: 'LinkProducerKey', entityId: key.id, after: { ownerType: actor.type, ownerId: actor.ownerId } } })
    return { keyId: key.id, createdAt: key.createdAt }
  })
}

async function currentAssignment(tx: Tx, grant: Pick<LinkGrant, 'shiftId' | 'driverId' | 'displayId' | 'phoneKeyId' | 'screenKeyId'>) {
  await tx.$queryRaw`SELECT id FROM "DriverShift" WHERE id = ${grant.shiftId}::uuid FOR SHARE`
  await tx.$queryRaw`SELECT id FROM "LinkProducerKey" WHERE id IN (${grant.phoneKeyId}::uuid, ${grant.screenKeyId}::uuid) ORDER BY id FOR SHARE`
  const shift = await tx.driverShift.findFirst({ where: { id: grant.shiftId, driverId: grant.driverId, displayId: grant.displayId, endedAt: null } })
  if (!shift) throw forbidden('The Link assignment has ended')
  const [access, display, phone, screen] = await Promise.all([
    tx.driverAccess.findFirst({ where: { id: shift.accessId, driverId: shift.driverId, displayId: shift.displayId, vehicleId: shift.vehicleId, revokedAt: null } }),
    tx.display.findFirst({ where: { id: shift.displayId, vehicleId: shift.vehicleId, pairingStatus: 'PAIRED' }, select: { id: true, deviceId: true } }),
    tx.linkProducerKey.findUnique({ where: { id: grant.phoneKeyId } }),
    tx.linkProducerKey.findUnique({ where: { id: grant.screenKeyId } }),
  ])
  if (!access || !display || !phone || !screen || phone.revokedAt || screen.revokedAt
    || phone.ownerType !== 'DRIVER_PHONE' || phone.ownerId !== shift.driverId
    || screen.ownerType !== 'SCREEN' || screen.ownerId !== shift.displayId || screen.deviceBinding !== display.deviceId) throw forbidden('The Link assignment is no longer authorized')
  const driver = await tx.driver.findFirst({ where: { id: shift.driverId, user: { accountStatus: 'ACTIVE', role: 'DRIVER', deactivatedAt: null } }, select: { userId: true } })
  if (!driver) throw forbidden('The driver is not active')
  await validateActor(tx, { type: 'DRIVER_PHONE', ownerId: shift.driverId, userId: driver.userId, deviceBinding: phone.deviceBinding })
  return { shift, phone, screen, userId: driver.userId }
}

function actorInGrant(actor: LinkActor, phone: LinkProducerKey, screen: LinkProducerKey) {
  const expected = actor.type === 'DRIVER_PHONE' ? phone : screen
  if (expected.ownerType !== actor.type || expected.ownerId !== actor.ownerId || expected.deviceBinding !== actor.deviceBinding) throw forbidden('This Link grant belongs to another peer')
}

const grantRequest = z.object({ shiftId: z.uuid(), phoneKeyId: z.uuid(), screenKeyId: z.uuid() }).strict()
export async function issueLinkGrant(actor: LinkActor, body: unknown) {
  const keys = await configuredLinkKeys(), input = grantRequest.parse(body)
  return prisma.$transaction(async tx => {
    await validateActor(tx, actor)
    const shift = await tx.driverShift.findFirst({ where: { id: input.shiftId, endedAt: null } })
    if (!shift) throw forbidden('An active shift is required')
    const binding = { ...input, driverId: shift.driverId, displayId: shift.displayId }
    const assignment = await currentAssignment(tx, binding)
    actorInGrant(actor, assignment.phone, assignment.screen)
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`link-grant:${input.shiftId}`}, 0))`
    const now = Date.now()
    const existing = await tx.linkGrant.findFirst({ where: { ...binding, revokedAt: null, expiresAt: { gt: new Date(now + 60_000) } }, orderBy: { createdAt: 'desc' } })
    const grant = existing ?? await tx.linkGrant.create({ data: { ...binding, expiresAt: new Date(now + LINK_LIMITS.grantSeconds * 1000) } })
    let locationExp = grant.locationAuthorizedUntil ? +grant.locationAuthorizedUntil : 0
    if (actor.type === 'DRIVER_PHONE') {
      locationExp = now + LINK_LIMITS.locationAuthorizationSeconds * 1000
      await tx.linkGrant.update({ where: { id: grant.id }, data: { locationAuthorizedUntil: new Date(locationExp) } })
    }
    const payload = { v: 1, gid: grant.id, epoch: shift.id, sid: shift.id, driver: shift.driverId, screen: shift.displayId, phoneKey: { kid: assignment.phone.id, spki: assignment.phone.publicSpki }, screenKey: { kid: assignment.screen.id, spki: assignment.screen.publicSpki }, types: LINK_MESSAGE_TYPES, iat: +grant.createdAt, exp: +grant.expiresAt, locationExp, maxMessages: LINK_LIMITS.maxGrantMessages, maxBytes: LINK_LIMITS.maxGrantBytes }
    return { grant: await signJws(payload, keys.signing.privateKey, LINK_TYP.grant, keys.signing.kid), grantId: grant.id, expiresAt: grant.expiresAt, assignmentEpoch: shift.id }
  })
}

/** Driver bootstrap resolves the assigned Screen key server-side; the phone never guesses a peer id. */
export async function issueCurrentDriverLinkGrant(actor: LinkActor, keyId: string) {
  const keys = await configuredLinkKeys()
  if (actor.type !== 'DRIVER_PHONE') throw forbidden('A driver installation is required')
  const phoneKeyId = z.uuid().parse(keyId)
  return prisma.$transaction(async tx => {
    await validateActor(tx, actor)
    const shift = await tx.driverShift.findFirst({
      where: { driverId: actor.ownerId, endedAt: null },
      orderBy: { startedAt: 'desc' },
    })
    if (!shift) throw forbidden('An active screen shift is required')
    const display = await tx.display.findFirst({
      where: { id: shift.displayId, pairingStatus: 'PAIRED', vehicleId: shift.vehicleId },
      select: { id: true, deviceId: true },
    })
    if (!display) throw forbidden('The assigned screen is no longer paired')
    const phone = await tx.linkProducerKey.findFirst({
      where: { id: phoneKeyId, ownerType: 'DRIVER_PHONE', ownerId: shift.driverId, deviceBinding: actor.deviceBinding, revokedAt: null },
    })
    const screen = await tx.linkProducerKey.findFirst({
      where: { ownerType: 'SCREEN', ownerId: display.id, deviceBinding: display.deviceId, revokedAt: null },
      orderBy: { createdAt: 'desc' },
    })
    if (!phone || !screen) throw new ApiError('LINK_PEER_NOT_ENROLLED', 'Both assigned devices must enroll their Link key first', 409)
    const assignment = await currentAssignment(tx, {
      shiftId: shift.id, driverId: shift.driverId, displayId: shift.displayId,
      phoneKeyId: phone.id, screenKeyId: screen.id,
    })
    actorInGrant(actor, assignment.phone, assignment.screen)
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`link-grant:${shift.id}`}, 0))`
    const now = Date.now()
    const binding = { shiftId: shift.id, driverId: shift.driverId, displayId: shift.displayId, phoneKeyId: phone.id, screenKeyId: screen.id }
    const existing = await tx.linkGrant.findFirst({
      where: { ...binding, revokedAt: null, expiresAt: { gt: new Date(now + 60_000) } },
      orderBy: { createdAt: 'desc' },
    })
    const grant = existing ?? await tx.linkGrant.create({
      data: { ...binding, expiresAt: new Date(now + LINK_LIMITS.grantSeconds * 1000) },
    })
    const locationExp = now + LINK_LIMITS.locationAuthorizationSeconds * 1000
    await tx.linkGrant.update({ where: { id: grant.id }, data: { locationAuthorizedUntil: new Date(locationExp) } })
    const payload = {
      v: 1, gid: grant.id, epoch: shift.id, sid: shift.id, driver: shift.driverId, screen: shift.displayId,
      phoneKey: { kid: assignment.phone.id, spki: assignment.phone.publicSpki },
      screenKey: { kid: assignment.screen.id, spki: assignment.screen.publicSpki },
      types: LINK_MESSAGE_TYPES, iat: +grant.createdAt, exp: +grant.expiresAt,
      locationExp,
      maxMessages: LINK_LIMITS.maxGrantMessages, maxBytes: LINK_LIMITS.maxGrantBytes,
    }
    return {
      grant: await signJws(payload, keys.signing.privateKey, LINK_TYP.grant, keys.signing.kid),
      grantId: grant.id, expiresAt: grant.expiresAt, assignmentEpoch: shift.id,
      serverTime: new Date(now).toISOString(),
    }
  })
}

/** A paired screen can bootstrap grants for registered phone keys on its current driver's active installation set.
 * The grant itself remains assignment-bound and names exactly one phone key; the phone still fetches its own grant
 * over driver-authenticated HTTPS. This lets an offline screen cache the matching signed grant before BLE loss.
 */
export async function issueCurrentScreenLinkGrants(actor: LinkActor, screenKeyId: string) {
  const keys = await configuredLinkKeys()
  if (actor.type !== 'SCREEN') throw forbidden('A paired screen is required')
  const requestedScreenKeyId = z.uuid().parse(screenKeyId)
  return prisma.$transaction(async tx => {
    await validateActor(tx, actor)
    const shift = await tx.driverShift.findFirst({
      where: { displayId: actor.ownerId, endedAt: null },
      orderBy: { startedAt: 'desc' },
    })
    if (!shift) throw forbidden('The screen has no active driver assignment')
    const display = await tx.display.findFirst({
      where: { id: actor.ownerId, deviceId: actor.deviceBinding, pairingStatus: 'PAIRED', vehicleId: shift.vehicleId },
      select: { id: true, deviceId: true },
    })
    if (!display) throw forbidden('The assigned screen is no longer paired')
    const screen = await tx.linkProducerKey.findFirst({
      where: { id: requestedScreenKeyId, ownerType: 'SCREEN', ownerId: display.id, deviceBinding: display.deviceId, revokedAt: null },
    })
    if (!screen) throw forbidden('This screen Link key is not enrolled')
    const installations = await tx.driverDevice.findMany({
      where: { driverId: shift.driverId, revokedAt: null, driver: { user: { accountStatus: 'ACTIVE', role: 'DRIVER', deactivatedAt: null } } },
      select: { installationId: true },
    })
    const phones = await tx.linkProducerKey.findMany({
      where: { ownerType: 'DRIVER_PHONE', ownerId: shift.driverId, deviceBinding: { in: installations.map(row => row.installationId) }, revokedAt: null },
      orderBy: { createdAt: 'desc' },
      take: 4,
    })
    if (phones.length === 0) throw new ApiError('LINK_PEER_NOT_ENROLLED', 'The assigned driver phone must enroll a Link key first', 409)
    const grants = []
    for (const phone of phones) {
      const assignment = await currentAssignment(tx, {
        shiftId: shift.id, driverId: shift.driverId, displayId: display.id,
        phoneKeyId: phone.id, screenKeyId: screen.id,
      })
      actorInGrant(actor, assignment.phone, assignment.screen)
      const lock = `link-grant:${shift.id}`
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${lock}, 0))`
      const now = Date.now()
      const binding = { shiftId: shift.id, driverId: shift.driverId, displayId: display.id, phoneKeyId: phone.id, screenKeyId: screen.id }
      const existing = await tx.linkGrant.findFirst({
        where: { ...binding, revokedAt: null, expiresAt: { gt: new Date(now + 60_000) } },
        orderBy: { createdAt: 'desc' },
      })
      const grant = existing ?? await tx.linkGrant.create({
        data: { ...binding, expiresAt: new Date(now + LINK_LIMITS.grantSeconds * 1000) },
      })
      // The screen endpoint is itself authenticated to the paired device and checks the
      // current assignment above. It can therefore relay a fresh, backend-signed short
      // location purpose lease to its phone peer when that phone has no HTTPS route.
      const locationExp = now + LINK_LIMITS.locationAuthorizationSeconds * 1000
      await tx.linkGrant.update({ where: { id: grant.id }, data: { locationAuthorizedUntil: new Date(locationExp) } })
      const payload = {
        v: 1, gid: grant.id, epoch: shift.id, sid: shift.id, driver: shift.driverId, screen: display.id,
        phoneKey: { kid: assignment.phone.id, spki: assignment.phone.publicSpki },
        screenKey: { kid: assignment.screen.id, spki: assignment.screen.publicSpki },
        types: LINK_MESSAGE_TYPES, iat: +grant.createdAt, exp: +grant.expiresAt,
        locationExp,
        maxMessages: LINK_LIMITS.maxGrantMessages, maxBytes: LINK_LIMITS.maxGrantBytes,
      }
      grants.push({
        phoneKeyId: phone.id,
        grant: await signJws(payload, keys.signing.privateKey, LINK_TYP.grant, keys.signing.kid),
        grantId: grant.id,
        expiresAt: grant.expiresAt,
        assignmentEpoch: shift.id,
      })
    }
    return { grants, serverTime: new Date().toISOString() }
  })
}

export async function revokeLinkKey(actor: LinkActor, keyId: string) {
  assertLinkEnabled()
  z.uuid().parse(keyId)
  return prisma.$transaction(async tx => {
    await validateActor(tx, actor)
    const key = await tx.linkProducerKey.findFirst({ where: { id: keyId, ownerType: actor.type, ownerId: actor.ownerId, deviceBinding: actor.deviceBinding } })
    if (!key) throw forbidden()
    const now = new Date()
    await tx.linkProducerKey.update({ where: { id: keyId }, data: { revokedAt: key.revokedAt ?? now } })
    await tx.linkGrant.updateMany({ where: { revokedAt: null, OR: [{ phoneKeyId: keyId }, { screenKeyId: keyId }] }, data: { revokedAt: now } })
    await tx.linkLocationLease.deleteMany({ where: { producerKeyId: keyId } })
    await tx.auditLog.create({ data: { actorId: actor.userId ?? null, actorRole: actor.type === 'SCREEN' ? 'DEVICE' : 'DRIVER', action: 'LINK_KEY_REVOKED', entityType: 'LinkProducerKey', entityId: keyId } })
    return { keyId, revoked: true }
  })
}

/** Screen-only HTTPS recovery for the one current, still-live position lease. */
export async function latestLinkLocation(actor: LinkActor) {
  if (actor.type !== 'SCREEN') throw forbidden('A paired screen is required')
  return prisma.$transaction(async tx => {
    await validateActor(tx, actor)
    const shift = await tx.driverShift.findFirst({ where: { displayId: actor.ownerId, endedAt: null }, orderBy: { startedAt: 'desc' } })
    if (!shift) return { state: 'UNAVAILABLE' as const, reason: 'NO_ACTIVE_ASSIGNMENT' }
    const grant = await tx.linkGrant.findFirst({ where: { shiftId: shift.id, displayId: actor.ownerId, revokedAt: null, expiresAt: { gt: new Date() } }, orderBy: { createdAt: 'desc' } })
    if (!grant) return { state: 'UNAVAILABLE' as const, reason: 'NO_ACTIVE_LINK_GRANT' }
    const assignment = await currentAssignment(tx, grant)
    actorInGrant(actor, assignment.phone, assignment.screen)
    const lease = await tx.linkLocationLease.findUnique({ where: { displayId: actor.ownerId } })
    if (!lease || lease.expiresAt <= new Date() || lease.shiftId !== shift.id || lease.assignmentEpoch !== shift.id
      || lease.driverId !== shift.driverId || lease.producerKeyId !== assignment.phone.id) {
      return { state: 'UNAVAILABLE' as const, reason: 'NO_FRESH_AUTHORIZED_LOCATION' }
    }
    return {
      state: 'AVAILABLE' as const,
      location: {
        eventId: lease.eventId, driverId: lease.driverId, installationId: assignment.phone.deviceBinding,
        displayId: lease.displayId, vehicleId: shift.vehicleId, shiftId: lease.shiftId,
        assignmentEpoch: lease.assignmentEpoch, observedAt: lease.observedAt,
        latitude: lease.latitude, longitude: lease.longitude, accuracyM: lease.accuracyM,
        speedMps: lease.speedMps, bearingDegrees: lease.bearingDegrees,
        source: lease.source, sourceSequence: Number(lease.sourceSequence), expiresAt: lease.expiresAt,
      },
    }
  })
}

export async function purgeExpiredLinkLocations(now = new Date()) {
  return prisma.linkLocationLease.deleteMany({ where: { expiresAt: { lte: now } } })
}

const heartbeat = z.object({ schemaVersion: z.literal(1), network: z.enum(['WIFI', 'CELLULAR', 'ETHERNET', 'OFFLINE', 'UNKNOWN']), appVersion: z.string().max(40).optional() }).strict()
const signedReceipt = (keys: LinkServerKeys, source: string, event: string, digest: string, result: 'ACCEPTED' | 'REJECTED' | 'RETRY', code: string | null) =>
  signJws({ v: 1, eid: event, src: source, dig: digest, res: result, code, iat: Date.now() }, keys.signing.privateKey, LINK_TYP.receipt, keys.signing.kid)

export async function deliverLinkMessage(actor: LinkActor, token: string) {
  const keys = await configuredLinkKeys()
  if (Buffer.byteLength(token) > LINK_LIMITS.maxEventBytes) throw new ApiError('LINK_MESSAGE_TOO_LARGE', 'This message is too large', 413)
  let keyId: string
  try { keyId = z.uuid().parse(decodeProtectedHeader(token).kid) } catch { throw forbidden('Invalid producer key') }
  const source = await prisma.linkProducerKey.findUnique({ where: { id: keyId } })
  const publicKey = source && !source.revokedAt ? parseDeviceKey(source.publicSpki) : null
  if (!source || !publicKey) throw forbidden('The producer key is not active')
  let input: z.infer<typeof envelopeSchema>
  try { input = envelopeSchema.parse(await verifyJws(token, publicKey, LINK_TYP.message)) } catch { throw new ApiError('LINK_MESSAGE_INVALID', 'Invalid signed Link message', 422) }
  const digest = contentDigest(input)
  const digestLock = `link-event:${source.id}:${input.eid}`
  const admission = await prisma.$transaction(async tx => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${digestLock}, 0))`
    await validateActor(tx, actor)
    const grant = input.gid ? await tx.linkGrant.findUnique({ where: { id: input.gid } }) : null
    if (!grant || grant.revokedAt) throw forbidden('A current Link grant is required')
    const assignment = await currentAssignment(tx, grant)
    actorInGrant(actor, assignment.phone, assignment.screen)
    if (source.id !== assignment.phone.id && source.id !== assignment.screen.id) throw forbidden('The origin is outside this assignment')
    validateLinkTiming(input, grant.expiresAt)
    if (input.obs < +assignment.shift.startedAt - LINK_LIMITS.clockSkewMs) throw new ApiError('LINK_OUTSIDE_ASSIGNMENT', 'The observation predates this assignment', 409)
    const existing = await tx.linkDelivery.findUnique({ where: { producerKeyId_eventId: { producerKeyId: source.id, eventId: input.eid } } })
    if (existing?.digest !== undefined && existing.digest !== digest) throw new ApiError('LINK_EVENT_CONFLICT', 'This event id belongs to different content', 409)
    if (existing?.receipt && existing.status !== 'RETRY') return { receipt: existing.receipt }
    if (existing?.leaseUntil && +existing.leaseUntil > Date.now()) return { receipt: await signedReceipt(keys, source.id, input.eid, digest, 'RETRY', 'IN_PROGRESS') }
    if (!existing) {
      const sequence = await tx.linkDelivery.findUnique({ where: { producerKeyId_bootId_sequence: { producerKeyId: source.id, bootId: input.boot, sequence: BigInt(input.seq) } } })
      if (sequence) throw new ApiError('LINK_SEQUENCE_CONFLICT', 'This producer sequence was already used', 409)
      const admitted = await tx.linkGrant.updateMany({ where: { id: grant.id, messageCount: { lt: LINK_LIMITS.maxGrantMessages }, byteCount: { lte: LINK_LIMITS.maxGrantBytes - Buffer.byteLength(token) } }, data: { messageCount: { increment: 1 }, byteCount: { increment: Buffer.byteLength(token) } } })
      if (!admitted.count) throw new ApiError('LINK_GRANT_FULL', 'This grant has reached its traffic allowance', 429)
    }
    const leaseUntil = new Date(Date.now() + 60_000)
    const leaseToken = randomUUID()
    const row = existing ? await tx.linkDelivery.update({ where: { id: existing.id }, data: { leaseUntil, leaseToken, status: 'PROCESSING' } })
      : await tx.linkDelivery.create({ data: { producerKeyId: source.id, eventId: input.eid, digest, grantId: grant.id, bootId: input.boot, sequence: BigInt(input.seq), status: 'PROCESSING', leaseUntil, leaseToken } })
    return { id: row.id, leaseToken, assignment }
  })
  if ('receipt' in admission) return { eventId: input.eid, receipt: admission.receipt }
  let status: 'ACCEPTED' | 'REJECTED' | 'RETRY' = 'ACCEPTED', code: string | null = null
  let result: Prisma.InputJsonValue | undefined
  let location: DriverLocationBody | undefined
  let locationLiveEligible = false
  try {
    const locationGrant = input.typ === 'DRIVER_LOCATION'
      ? await prisma.linkGrant.findUnique({ where: { id: input.gid! }, select: { locationAuthorizedUntil: true } })
      : null
    if (input.typ === 'DRIVER_LOCATION' && (!locationGrant?.locationAuthorizedUntil
      || +locationGrant.locationAuthorizedUntil <= Date.now()
      || input.locationExp !== +locationGrant.locationAuthorizedUntil
      || input.exp > input.locationExp)) {
      throw new ApiError('LINK_LOCATION_AUTHORIZATION_EXPIRED', 'Refresh the location-sharing authorization before sending phone positioning', 409)
    }
    const sealed = sealedSchema.parse(await unseal(input.sealed, keys.sealing.privateKey))
    if (sealed.eid !== input.eid || sealed.kid !== source.id || sealed.typ !== input.typ) throw new ApiError('LINK_ORIGIN_MISMATCH', 'The sealed content does not match its origin', 422)
    if (input.typ === 'HEARTBEAT') result = heartbeat.parse(sealed.body)
    else if (input.typ === 'PULSE_BATCH') {
      const body = z.object({
        batchId: z.uuid(), producer: z.object({ id: z.string().min(8).max(160), type: z.enum(['DRIVER_PHONE', 'SCREEN_NATIVE']) }),
        shiftId: z.uuid(),
      }).passthrough().parse(sealed.body)
      const phoneOrigin = source.ownerType === 'DRIVER_PHONE' && body.producer.type === 'DRIVER_PHONE'
        && body.producer.id === source.deviceBinding
      const screenOrigin = source.ownerType === 'SCREEN' && body.producer.type === 'SCREEN_NATIVE'
        && body.producer.id === admission.assignment.screen.deviceBinding
        && source.ownerId === admission.assignment.shift.displayId
      if (body.batchId !== input.eid || body.shiftId !== admission.assignment.shift.id || (!phoneOrigin && !screenOrigin)) {
        throw new ApiError('LINK_ORIGIN_MISMATCH', 'Pulse origin or assignment does not match the grant', 422)
      }
      const receipt = await ingestPulseBatch({
        driverId: admission.assignment.shift.driverId,
        userId: admission.assignment.userId,
        ...(screenOrigin ? { displayId: admission.assignment.shift.displayId } : {}),
        via: actor.type === source.ownerType && actor.ownerId === source.ownerId ? 'DIRECT' : 'RELAY',
      }, sealed.body)
      result = receipt as unknown as Prisma.InputJsonValue
      if (receipt.counts.retry) { status = 'RETRY'; code = 'PULSE_RETRY' }
      else if (receipt.counts.rejected) {
        status = 'REJECTED'
        code = receipt.results.find(item => item.status === 'REJECTED')?.reason ?? 'PULSE_REJECTED'
      }
    } else if (input.typ === 'DRIVER_LOCATION') {
      if (source.ownerType !== 'DRIVER_PHONE' || !input.peerSealed) throw new ApiError('LINK_LOCATION_PEER_CIPHERTEXT_REQUIRED', 'Driver location must be encrypted for the assigned screen', 422)
      const peerHeader = (() => {
        try { return decodeProtectedHeader(input.peerSealed!) }
        catch { throw new ApiError('LINK_LOCATION_PEER_CIPHERTEXT_INVALID', 'Driver location uses an invalid screen ciphertext', 422) }
      })()
      if (input.peerSealed.split('.').length !== 5 || peerHeader.alg !== 'ECDH-ES' || peerHeader.enc !== 'A256GCM' || peerHeader.typ !== 'ooro-link-peer+jwe' || peerHeader.kid !== admission.assignment.screen.id) {
        throw new ApiError('LINK_LOCATION_PEER_CIPHERTEXT_INVALID', 'Driver location is not encrypted for the assigned screen', 422)
      }
      const body = driverLocationBodySchema.parse(sealed.body)
      const observedAt = new Date(body.observedAt)
      if (body.producer.id !== source.deviceBinding || body.installationId !== source.deviceBinding
        || body.driverId !== admission.assignment.shift.driverId
        || body.displayId !== admission.assignment.shift.displayId
        || body.shiftId !== admission.assignment.shift.id || body.assignmentEpoch !== admission.assignment.shift.id
        || +observedAt !== input.obs || +observedAt < +admission.assignment.shift.startedAt - LINK_LIMITS.clockSkewMs) {
        throw new ApiError('LINK_LOCATION_ASSIGNMENT_MISMATCH', 'The location does not belong to this active phone and assignment', 409)
      }
      const ageMs = Date.now() - +observedAt
      location = body
      locationLiveEligible = ageMs >= 0 && ageMs <= 15_000 && body.accuracyM <= 100
      result = {
        type: 'DRIVER_LOCATION', schemaVersion: 1, eventId: input.eid,
        driverId: body.driverId, installationId: body.installationId, displayId: body.displayId,
        shiftId: body.shiftId, assignmentEpoch: body.assignmentEpoch, observedAt: body.observedAt,
        source: body.source, sourceSequence: body.sourceSequence, liveEligible: locationLiveEligible,
      }
    }
  } catch (error) {
    // A retry never authorizes origin deletion; configuration/availability errors remain retryable.
    if (error instanceof ApiError) { status = error.statusCode >= 500 || error.statusCode === 429 || error.code === 'PULSE_DISABLED' ? 'RETRY' : 'REJECTED'; code = error.code }
    else if (error instanceof ZodError) { status = 'REJECTED'; code = 'LINK_PAYLOAD_INVALID' }
    else { status = 'RETRY'; code = 'LINK_PROCESSING_UNAVAILABLE' }
  }
  const receipt = await prisma.$transaction(async tx => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${digestLock}, 0))`
    const row = await tx.linkDelivery.findUniqueOrThrow({ where: { id: admission.id } })
    // Another lease can only finish after this one expires. Never replace terminal acceptance.
    if (row.status === 'ACCEPTED' || row.status === 'REJECTED') return row.receipt!
    if (row.leaseToken !== admission.leaseToken) return signedReceipt(keys, source.id, input.eid, digest, 'RETRY', 'IN_PROGRESS')
    try {
      const grant = await tx.linkGrant.findUniqueOrThrow({ where: { id: row.grantId } })
      if (grant.revokedAt || grant.expiresAt <= new Date()) throw forbidden()
      await validateActor(tx, actor)
      const assignment = await currentAssignment(tx, grant)
      if (status === 'ACCEPTED' && location && locationLiveEligible) {
        const observedAt = new Date(location.observedAt)
        const expiresAt = new Date(+observedAt + 15_000)
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`link-location:${location.displayId}`}, 0))`
        const prior = await tx.linkLocationLease.findUnique({ where: { displayId: location.displayId } })
        // A delayed callback from the same assignment cannot replace a newer fix.
        if (!prior || prior.shiftId !== assignment.shift.id || prior.observedAt < observedAt) {
          await tx.linkLocationLease.upsert({
            where: { displayId: location.displayId },
            create: {
              displayId: assignment.shift.displayId, driverId: assignment.shift.driverId,
              shiftId: assignment.shift.id, assignmentEpoch: assignment.shift.id,
              producerKeyId: source.id, eventId: input.eid, observedAt,
              latitude: location.latitude, longitude: location.longitude, accuracyM: location.accuracyM,
              speedMps: location.speedMps, bearingDegrees: location.bearingDegrees,
              source: location.source, sourceSequence: BigInt(location.sourceSequence), expiresAt,
            },
            update: {
              driverId: assignment.shift.driverId, shiftId: assignment.shift.id, assignmentEpoch: assignment.shift.id,
              producerKeyId: source.id, eventId: input.eid, observedAt,
              latitude: location.latitude, longitude: location.longitude, accuracyM: location.accuracyM,
              speedMps: location.speedMps, bearingDegrees: location.bearingDegrees,
              source: location.source, sourceSequence: BigInt(location.sourceSequence), expiresAt,
            },
          })
        } else {
          code = 'LINK_LOCATION_OUT_OF_ORDER'
        }
      }
    } catch { status = 'REJECTED'; code = 'LINK_ASSIGNMENT_ENDED' }
    const signed = await signedReceipt(keys, source.id, input.eid, digest, status, code)
    await tx.linkDelivery.update({ where: { id: row.id }, data: { status, code, receipt: signed, result, leaseUntil: null, leaseToken: null } })
    return signed
  })
  return { eventId: input.eid, receipt }
}

export async function rateLimitLink(actor: LinkActor) {
  if (!await takeToken(prisma, `link:${actor.type}:${actor.ownerId}:${actor.deviceBinding}`, { limit: LINK_LIMITS.requestsPerMinute, windowSeconds: 60, blockSeconds: 30 })) throw new ApiError('LINK_RATE_LIMITED', 'Too many Link requests', 429)
}

