import { registerScreenOs, technicianManifestAccess } from './screen-os.js'
import { screenUpdateAllowed } from './domain/screen-os.js'
import { playTotals } from './domain/proof-totals.js'
import { byDisplay, latestHeartbeatIds, latestVerifiedProofIds, recentCommandIds } from './domain/latest-per-display.js'
import { registerLiveLayoutRoutes, liveLayoutEnabled, recordIssuedLayout } from './live-layout.js'
import { requireDocumentUploads } from './document-uploads.js'
import { driverBalance, requestPayout } from './domain/payout-balance.js'
import {registerScreenEvents} from './screen-events.js'
import {registerRadius, radiusManifest} from "./radius.js"
import {registerAssignments, revokeDriverAccess} from "./assignments.js"
import { registerSupportCases } from './support-cases.js'
import { registerPulse } from './pulse-routes.js'
import { registerLink } from './link-routes.js'
import { registerLiveTracking } from './live-tracking.js'
import { nearestFix, proofLocation } from './domain/proof-location.js'
/* eslint-disable @typescript-eslint/no-explicit-any */
import Fastify, { type FastifyRequest } from 'fastify'
import { deliverOtp } from './domain/otp-delivery.js'
import { registerNetworkOperations } from './network-operations.js'
import { registerOperations, listedDisplays } from './operations.js'
import { registerAdminManagement } from './admin-management.js'
import { registerAssetRoutes } from './asset-routes.js'
import { registerMoneyRoutes } from './money-routes.js'
import { registerFinanceRoutes } from './finance-routes.js'
import { registerHiringRoutes } from './hiring.js'
import { Prisma } from '@prisma/client'
import cors from '@fastify/cors'
import helmet from '@fastify/helmet'
import { z } from 'zod'
import { createHash, createHmac, randomBytes, randomInt, randomUUID, timingSafeEqual } from 'node:crypto'
import { config } from './config.js'
import { prisma } from './prisma.js'
import { registerPartnerRuntime } from './partner-runtime.js'
import { ApiError, forbidden, notFound, unauthorized } from './errors.js'
import { isPrimaryOwner } from './domain/account-owner.js'
import { requireOwner, requireHiringHr, authenticateDeviceOs, authenticateDisplay, hashSecret, issueTokens, randomSecret, authenticate, requireAuth, requirePermission, requireRoles, response } from './http.js'
import { createDisplayRecoveryCode, decryptDisplayRecoveryCode, encryptDisplayRecoveryCode } from './domain/display-recovery-code.js'
import { assertRideTransition, stateForEvent } from './domain/ride-state.js'
import { verifyRide } from './domain/verification.js'
import { mboxProfile, profileOptions, publicationIssueCodes } from './domain/layout-studio.js'
import { buildDisplayManifest, hasVerifiedAssetMetadata, eligibleV3SponsorEditorOptions, MANIFEST_AUTHORIZATION_LEASE_MS } from './domain/campaign-eligibility.js'

import { campaignPackages } from './domain/campaign-packages.js'
import { guestOrderInput, normalizePhone, verifyWebhookSignature, markOrderPaid, packageFor, createGuestOrder, findGuestOrder, listGuestOrders, markOrderFailed, updateGuestOrder } from './domain/guest-orders.js'
import { sendOrderConfirmation } from './domain/transactional-email.js'
import { receiptPdf } from './domain/receipt.js'
import { boundedLocationLimit, shouldRecordDisplayLocation, validDisplayLocation } from './domain/display-location.js'
import { getDisplayConnectivity, isVerifiedCurrentPlayback } from './domain/display-health.js'
import { pairingStateAfterAdminRecoveryRequest, pairingStateAfterAuthenticatedHeartbeat } from './domain/display-pairing-state.js'
import { issueDisplayRenewal, endPairing } from './domain/display-credential.js'
import { accrueDuty, accrueRide } from './domain/compensation.js'
import { proofKey } from './domain/proof-retention.js'
import { sealPayoutValue, validPayoutValue } from './domain/payout-data.js'
import { cutoffBefore, maxPlaybackAgeDays, playbackRefusal } from './domain/playback-authorization.js'
import { assertCommandCanBeAcknowledged, commandBelongsToDevice, commandExpiresAt, commandStatusFromDeviceAck, DISPLAY_COMMAND_DELIVERY_LEASE_MS, isCommandExpired, safeCommandError, sameIdempotentCommand, DISPLAY_COMMAND_OPEN_STATES, isLateCommandProgress, outcomeAfterClose, auditsCommandOutcome, commandResult, displaySupportsCommand, knownCommandTypes, operatorCommandTypes } from './domain/display-command.js'
import { DEVICEOS_COMMAND_TTL_MS, DEVICEOS_OPEN_STATES, deviceOsAckApplies } from './domain/deviceos-command.js'
import { canonicalProofId, canonicalProofStatus, proofIdentityBelongsToDisplay, proofPlaybackCompleted, proofDurationFitsElapsed } from './domain/proof-policy.js'
import { completeMfaChallenge, mfaFreshMillis, resetAdminMfa, startMfaChallenge, stepUpMfa, unlockEnrollment } from './domain/admin-mfa.js'
import { canAdmin, adminRoles, isAdminRole, requiresMfa, deviceOsDeploymentRoles, deviceOsReleaseRoles, deviceOsWriteRoles } from './domain/admin-auth.js'
import { asDeviceOsJson } from './domain/deviceos-http.js'
import { assertApprovedScreenPlayerRelease, assertHttpsDownloadUrl, assertSigningCertificateContinuity, decodeApkBase64, inspectApk, inspectSigningLineage } from './domain/apk-release.js'
import { issueDeviceRenewal } from './domain/device-credential.js'
import { attributePlays } from './domain/playback-attribution.js'
import { deviceOsStorage, parseDeviceOsRange, sliceDeviceOsContent, verifyLocalDownloadSignature } from './domain/deviceos-storage.js'
import { campaignHealthGate, createDeviceOsCampaign, deploymentTargetingModes, isWithinMaintenanceWindow, pauseDeviceOsCampaign, resumeDeviceOsCampaign } from './domain/deviceos-deployment.js'
import { hasDeviceOwnerInstallCapability, installerCapabilityFingerprint, isHealthyInstallationReportValid, isManagedDeviceReleaseCompatible, isInstallerCapabilityVerified, mergeReportedDeviceCapabilities, retryDelayMs, validateDeviceOsEventTransition } from './domain/deviceos.js'

import { assertAdminUser, consumePasswordToken, findAdminByEmail, issuePasswordReset, normalizeAdminEmail, resetAdminLoginFailures, validateAdminPassword, verifyPassword } from './domain/admin-password-auth.js'
import { MOBILITY_EVENT_TYPES, MOBILITY_PROVIDERS, classifyEvidence, isApprovedNotificationSource } from './domain/mobility-contract.js'
import { getDriverActivationEligibility } from './domain/driver-activation.js'
import { transitionDriverOnboarding } from './domain/driver-onboarding.js'
import { privateDocumentStorage } from './domain/document-storage.js'
import { documentScanner } from './domain/document-scanner.js'
import { assertDocumentReviewable, authorizeGuardDutyUpload, completeGuardDutyDocument } from './domain/document-guardduty.js'
import { driverEmailOtpHash, normalizeDriverEmail, verifyGoogleIdToken } from './domain/driver-auth.js'
import { sendDriverEmailOtp } from './domain/transactional-email.js'
import { normalizeIndianPhone } from './domain/phone.js'
import { layoutDraftSchema, standardV3Draft, validateLayoutDraft, type LayoutDraft } from './domain/layout-studio.js'
import { readTrustedDatabaseTime, trustedServerInstanceId } from './domain/trusted-server-time.js'
import { databaseReady } from './domain/readiness.js'
import { toMinorUnits } from './domain/money.js'
import { clientIp } from './domain/client-ip.js'
import { accountForVerifiedContact, holderInclude, release, squats } from './domain/driver-identity.js'
import { storedDriverPhones, supportedPhone } from './domain/phone-policy.js'
import { registerIdentityChanges } from './identity-changes.js'
import { registerDriverConsent } from './driver-consent.js'
import { dutyUploadBody, storeDutyPoints } from './domain/duty-location-upload.js'
import { keepPointsSince, onPhoneClock, phoneClockBeyondCorrection, lockDriver, missingConsents } from './domain/driver-consent.js'
import { expired } from './domain/driver-activation.js'
import { allowPublicRequest, codeBudgetShare, loginAttempt, takeAll, takeToken } from './domain/rate-limit.js'
import { retryAfterSeconds, uploadSlots } from './domain/upload-backpressure.js'
import { redactUrl } from './domain/log-redaction.js'

const app = Fastify({
  trustProxy: config.trustedProxies.length ? config.trustedProxies : false,
  // Fastify logs whole URLs by default. The fields are its own; only the URL is cleaned.
  logger: { serializers: { req: (request: FastifyRequest) => ({ method: request.method, url: redactUrl(request.url), host: request.host, remoteAddress: request.ip, remotePort: request.socket?.remotePort }) } },
})
// Fastify's own not-found handler writes the URL into the log message.
app.setNotFoundHandler((request, reply) => {
  const route = `Route ${request.method}:${redactUrl(request.url)} not found`
  request.log.info(route)
  return reply.code(404).send({ message: route, error: 'Not Found', statusCode: 404 })
})
const visitorIp = (request: FastifyRequest) => clientIp(request, config.internalProxyKey)
const deviceOsUploadBodyLimit = Math.ceil(config.deviceOsMaxApkBytes * 4 / 3) + 1024 * 1024
app.register(cors, { origin: config.corsOrigins })
app.register(helmet)
app.addHook('onRequest', async (request) => {
  request.log.info({ requestPath: redactUrl(request.raw.url ?? request.url).split('?')[0] }, 'requestPath')
})
app.removeContentTypeParser('application/json')
// The parser's own message quotes the body, which may hold a password or token, so it is dropped here.
app.addContentTypeParser('application/json', { parseAs: 'string' }, (request, body, done) => { try { (request as any).rawBody = body; done(null, JSON.parse(body as string)) } catch { done(new ApiError('INVALID_JSON', 'The request body is not valid JSON.', 400), undefined) } })
// Proof history is the only traffic that may be asked to wait: it is stored on the screen until accepted.
const proofSlots = uploadSlots(Number(process.env.OORO_PROOF_UPLOAD_CONCURRENCY) || 16)
app.addHook('onRequest', async (request, reply) => {
  if (request.method !== 'POST' || request.routeOptions.url !== '/api/device/proof-of-play') return
  const release = proofSlots.take()
  if (release) { reply.raw.once('close', release); return }
  return reply.code(503).header('retry-after', retryAfterSeconds()).send({ data: null, error: { code: 'SERVER_BUSY', message: 'Proof upload is queued. Keep the records and send them again shortly.' }, requestId: request.id })
})
// Permission checks match the registered route pattern. The raw URL may be
// percent-encoded and still reach the same handler.
const routePath = (request: FastifyRequest) => request.routeOptions.url ?? request.url.split('?')[0]
const retiredPaymentRoutes = new Set(['/api/public/campaign-orders/verify'])
app.addHook('preHandler', async (request, reply) => {
  const path = routePath(request)
  if (request.method === 'POST' && retiredPaymentRoutes.has(path)) return reply.code(410).send({ data: null, error: { code: 'PAYMENT_PROCESSING_RETIRED', message: 'Online payment processing is no longer available.' }, requestId: request.id })
})
// Fastify answers HEAD with the GET handler, so read permissions apply to both.
const isRead = (request: FastifyRequest) => request.method === 'GET' || request.method === 'HEAD'
const deviceReadPaths = new Set(['/api/admin/drivers', '/api/admin/vehicles', '/api/admin/displays', '/api/admin/displays/live-map'])
app.addHook('preHandler', async (request) => {
  const path = routePath(request)
  if (isRead(request) && (deviceReadPaths.has(path) || /^\/api\/admin\/displays\/[^/]+\/(live-state|location-history|manifest-debug)$/.test(path))) await requirePermission(request, 'device:read')
})
app.addHook('preHandler', async (request) => {
  if (isRead(request) && routePath(request) === '/api/admin/proof-of-play') await requirePermission(request, 'campaign:read')
})
app.addHook('preHandler', async (request) => {
  const path = routePath(request)
  if (isRead(request) && (path === '/api/admin/orders' || /^\/api\/admin\/orders\/[^/]+$/.test(path))) await requirePermission(request, 'finance:read')
})
app.addHook('preHandler', async (request) => {
  const path = routePath(request)
  if (!isRead(request)) return
  if (path === '/api/admin/rides') await requirePermission(request, 'ride:read')
  else if (path === '/api/admin/verifications') await requirePermission(request, 'verification:read')
  else if (path === '/api/admin/fraud') await requirePermission(request, 'fraud:read')
})
app.addHook('preHandler', async (request) => { if (routePath(request).startsWith('/api/admin/')) await requireRoles(request, adminRoles) })

const ok = (request: any, data: unknown, reply: any) => reply.send(response(request, data))
const sendDeviceOsApk = (request: any, reply: any, content: Buffer, filename?: string) => {
  const range = parseDeviceOsRange(typeof request.headers.range === 'string' ? request.headers.range : undefined, content.length)
  const common = reply.header('content-type', 'application/vnd.android.package-archive').header('accept-ranges', 'bytes').header('content-disposition', filename ? `attachment; filename="${filename.replace(/"/g, '')}"` : 'attachment')
  if (range === null) return common.header('content-length', content.length).send(content)
  if (range === 'INVALID') return reply.code(416).header('content-range', `bytes */${content.length}`).send()
  const { start, end } = range
  return common.code(206).header('content-length', end - start + 1).header('content-range', `bytes ${start}-${end}/${content.length}`).send(sliceDeviceOsContent(content, { start, end }))
}
const bodyOf = <T>(request: any, schema: z.ZodType<T>) => {
  const parsed = schema.safeParse(request.body)
  if (!parsed.success) throw new ApiError('VALIDATION_ERROR', parsed.error.issues.map((issue) => issue.message).join('; '), 422)
  return parsed.data
}
// Capability certification gates validation/publication, not saving work in
// progress. Draft authors must be able to persist an unsupported profile while
// the compatibility review is pending; all structural and binding checks stay
// enforced on every save.
const layoutDraftSaveIssues = (draft: LayoutDraft) =>
  validateLayoutDraft(draft).issues.filter((issue) => !publicationIssueCodes.has(issue.code))
const asJson = (value: unknown): any => JSON.parse(JSON.stringify(value, (_, item) => typeof item === 'bigint' ? item.toString() : item))
const driverFrom = async (auth: { driverId?: string }) => {
  if (!auth.driverId) throw forbidden('Driver account required')
  const driver = await prisma.driver.findUnique({ where: { id: auth.driverId }, include: { user: true } })
  if (!driver) throw notFound('Driver not found')
  if (driver.user.accountStatus === 'SUSPENDED' || driver.user.accountStatus === 'CLOSED') throw forbidden('Driver account is restricted')
  return driver
}
const hashOtp = (phone: string, code: string) => createHash('sha256').update(`${phone}:${code}`).digest('hex')
const driverAuthResponse = (user: { id: string; phone: string | null; email: string | null; name: string | null }, driver: { id: string; onboardingStatus: string }, tokens: { accessToken: string; refreshToken: string }) => ({ ...tokens, user: { id: user.id, phone: user.phone, email: user.email, name: user.name, role: 'DRIVER' }, driver: { id: driver.id, onboardingStatus: driver.onboardingStatus } })
const generatePairingCode = () => { const alphabet = '23456789ABCDEFGHJKMNPQRSTUVWXYZ'; const bytes = randomBytes(6); return Array.from(bytes, (byte) => alphabet[byte % alphabet.length]).join('') }

/** Driver workflows must not reopen or alter an account the owner closed. */
/** Call first in the transaction: it locks the account until the driver change commits. */
async function assertDriverAccountOpen(tx: Prisma.TransactionClient, userId: string) {
  const [user] = await tx.$queryRaw<{ deactivatedAt: Date | null; role: string }[]>`SELECT "deactivatedAt", role::text AS role FROM "User" WHERE id = ${userId}::uuid FOR UPDATE`
  if (user?.deactivatedAt) throw new ApiError('ACCOUNT_DEACTIVATED', 'This account is deactivated. The account owner must restore it first.', 409)
  // A driver profile must not become a way to suspend or reactivate staff.
  if (isPrimaryOwner(userId) || requiresMfa(user?.role)) throw forbidden()
}

async function getOrCreateDisplayRecoveryCode(displayId: string, rotate = false) {
  const existing = await prisma.displayRecoveryCode.findUnique({ where: { displayId } })
  if (existing && !rotate && !existing.revokedAt) return { code: decryptDisplayRecoveryCode(existing.encryptedCode, config.documentStorageKey), row: existing, created: false }
  if (existing?.revokedAt && !rotate) throw new ApiError('RECOVERY_CODE_REVOKED', 'Recovery code was revoked. An authorized admin must explicitly rotate it.', 409)
  const code = createDisplayRecoveryCode()
  const data = { codeHash: hashSecret(code), encryptedCode: encryptDisplayRecoveryCode(code, config.documentStorageKey), codeLast4: code.slice(-4), revokedAt: null, rotatedAt: new Date() }
  if (!existing) {
    try {
      const row = await prisma.displayRecoveryCode.create({ data: { displayId, ...data } })
      return { code, row, created: true }
    } catch (error) {
      const raced = await prisma.displayRecoveryCode.findUnique({ where: { displayId } })
      if (!raced) throw error
      return { code: decryptDisplayRecoveryCode(raced.encryptedCode, config.documentStorageKey), row: raced, created: false }
    }
  }
  const row = await prisma.displayRecoveryCode.update({ where: { displayId }, data })
  return { code, row, created: true }
}

/**
 * Screen pairing is anonymous, so guesses are counted before the code is looked up and returned
 * when it is right. The global ceiling still applies when the caller's address is unknown or rotates.
 */
async function reservePairingAttempt(ip: string | null, deviceId: string) {
  const keys: Array<[string, number]> = [...(ip ? [[`pair:ip:${ip}`, 10] as [string, number]] : []), [`pair:device:${hashSecret(deviceId)}`, 10], ['pair:global', 600]]
  const giveBack = await takeAll(prisma, keys.map(([key, limit]) => ({ key, limit, windowSeconds: 900, blockSeconds: 1800 })))
  if (!giveBack) throw new ApiError('PAIRING_RATE_LIMITED', 'Too many pairing attempts. Wait before trying again.', 429)
  return giveBack
}

async function recordPairingFailure(subject: string) {
  const key = hashSecret(subject)
  const now = new Date()
  const bucket = await prisma.pairingAttemptBucket.findUnique({ where: { key } })
  const reset = !bucket || now.getTime() - bucket.windowStart.getTime() >= 15 * 60_000
  await prisma.pairingAttemptBucket.upsert({ where: { key }, create: { key, attempts: 1, windowStart: now }, update: reset ? { attempts: 1, windowStart: now, blockedUntil: null } : { attempts: { increment: 1 } } })
  const updated = await prisma.pairingAttemptBucket.findUniqueOrThrow({ where: { key } })
  if (updated.attempts >= 10 && !updated.blockedUntil) await prisma.pairingAttemptBucket.update({ where: { key }, data: { blockedUntil: new Date(now.getTime() + 30 * 60_000) } })
}
const authStoreError = (error: unknown) => {
  if (error instanceof ApiError) return error
  if (error instanceof Prisma.PrismaClientInitializationError) return new ApiError('AUTH_STORE_UNAVAILABLE', 'Authentication is temporarily unavailable', 503)
  if (error instanceof Prisma.PrismaClientKnownRequestError && ['P1001', 'P2022'].includes(error.code)) return new ApiError('AUTH_STORE_UNAVAILABLE', 'Authentication is temporarily unavailable', 503)
  return error
}
const deviceRequestId = z.string().uuid()
const consumeDeviceRequest = async (tx: Prisma.TransactionClient, managedDeviceId: string, requestId: string, endpoint: string) => {
  try {
    await tx.deviceRequestReceipt.create({ data: { managedDeviceId, requestId, endpoint } })
    await tx.deviceRequestReceipt.deleteMany({ where: { managedDeviceId, receivedAt: { lt: new Date(Date.now() - Math.max(1, config.deviceOsRequestReceiptRetentionDays) * 24 * 60 * 60 * 1000) } } })
    return true
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') return false
    throw error
  }
}

app.get('/health', async (request, reply) => ok(request, { status: 'ok', service: 'ooro-api', liveness: 'ok' }, reply))
app.get('/health/live', async (request, reply) => ok(request, { status: 'ok', service: 'ooro-api', liveness: 'ok' }, reply))
app.get('/api/health', async (request, reply) => ok(request, { status: 'ok', service: 'ooro-api', liveness: 'ok' }, reply))
app.get('/health/ready', async (request, reply) => {
  if (!await databaseReady()) return reply.code(503).send({ data: null, error: { code: 'DATABASE_UNAVAILABLE', message: 'Database dependency unavailable' } })
  return ok(request, { status: 'ok', service: 'ooro-api', readiness: 'ready' }, reply)
})
app.get('/api/health/db', async (request, reply) => {
  if (!await databaseReady()) return reply.code(503).send({ data: null, error: { code: 'DATABASE_UNAVAILABLE', message: 'Database dependency unavailable' } })
  return ok(request, { status: 'ok', service: 'ooro-api', database: 'ok' }, reply)
})

// Layout Studio V1 persists presentation contracts independently of campaign
// eligibility. Screen delivery/assignment remains opt-in and disabled by default.
app.get('/api/admin/layout-studio', async (request, reply) => {
  await requirePermission(request, 'device:read')
  const layouts = await prisma.layoutTemplate.findMany({ orderBy: { updatedAt: 'desc' }, include: { revisions: { orderBy: { revision: 'desc' }, take: 1, select: { id: true, revision: true, contractHash: true, publishedAt: true } }, _count: { select: { assignments: { where: { state: 'ACTIVE', revokedAt: null } } } } } })
  return ok(request, { templates: [{ key: 'OORO_STANDARD_V3', name: 'OORO Standard V3', mode: 'STANDARD', locked: true, contract: standardV3Draft() }], layouts: asJson(layouts), liveAssignmentEnabled: liveLayoutEnabled(), profiles: profileOptions, mboxProfile }, reply)
})
app.get('/api/admin/layout-studio/content', async (request, reply) => {
  await requirePermission(request, 'campaign:read')
  const [creatives, destinations] = await Promise.all([
    prisma.creative.findMany({ where: { status: 'APPROVED' }, orderBy: [{ campaign: { name: 'asc' } }, { displayOrder: 'asc' }], take: 500, select: { id: true, name: true, type: true, asset: { select: { active: true, url: true, checksum: true, mimeType: true } }, campaign: { select: { id: true, name: true, deliverySlot: true } } } }),
    prisma.campaignTrackingLink.findMany({ where: { active: true, OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }], campaign: { status: 'ACTIVE', commercialFundingStatus: { in: ['INTERNAL_TEST', 'PAID', 'FUNDED'] }, startsAt: { lte: new Date() }, endsAt: { gt: new Date() } }, creative: { status: 'APPROVED', asset: { is: { active: true } } } }, orderBy: { createdAt: 'desc' }, take: 200, select: { id: true, token: true, ctaType: true, destinationUrl: true, campaign: { select: { id: true, name: true, metadata: true } }, creative: { select: { id: true, name: true, brandName: true, promotionalText: true, qrLabel: true, asset: { select: { active: true, url: true, checksum: true } } } } } }),
  ])
  const safeDestinations = destinations.filter(item => hasVerifiedAssetMetadata(item.creative.asset) && (() => { try { const url = new URL(item.destinationUrl); return url.protocol === 'https:' && !['api.theooro.com', 'api-staging.theooro.com', 'staging.theooro.com'].includes(url.hostname.toLowerCase()) } catch { return false } })()).map(item => { const metadata = item.campaign.metadata && typeof item.campaign.metadata === 'object' && !Array.isArray(item.campaign.metadata) ? item.campaign.metadata as Record<string, unknown> : {}; const offer = metadata.offer && typeof metadata.offer === 'object' && !Array.isArray(metadata.offer) ? metadata.offer as Record<string, unknown> : metadata; return { id: item.id, ctaType: item.ctaType, campaign: item.campaign, creative: item.creative, consumerUrl: `https://theooro.com/go/${item.token}`, destinationUrl: item.destinationUrl, brandName: item.creative.brandName ?? offer.brandName ?? offer.brand ?? null, offerTitle: offer.offerTitle ?? offer.title ?? item.creative.promotionalText ?? null, promotionalText: item.creative.promotionalText, offerSubtitle: offer.offerSubtitle ?? null, offerValue: offer.offerValue ?? offer.value ?? null, ctaLabel: item.creative.qrLabel ?? offer.ctaLabel ?? null } })
  return ok(request, { creatives: asJson(creatives.filter(creative => hasVerifiedAssetMetadata(creative.asset)).map(({ asset, ...creative }) => ({ ...creative, previewUrl: asset?.url, mimeType: asset?.mimeType }))), unavailableCreatives: creatives.filter(creative => !hasVerifiedAssetMetadata(creative.asset)).map(creative => ({ id: creative.id, name: creative.name, reason: 'Approved creative lacks an active asset URL and valid SHA-256 checksum.' })), destinations: asJson(safeDestinations), note: 'Approval, active assets, campaign state, screen assignment, and explicit delivery quota are required for selection. Layout binding does not itself authorize delivery.' }, reply)
})
app.post('/api/admin/layout-studio', async (request, reply) => {
  const auth = await requirePermission(request, 'device:write')
  const input = bodyOf(request, z.object({ name: z.string().trim().min(1).max(100), contract: layoutDraftSchema }).strict())
  const issues = layoutDraftSaveIssues(input.contract)
  if (issues.length) throw new ApiError('LAYOUT_VALIDATION_FAILED', issues.map(issue => issue.message).join(' '), 422)
  const created = await prisma.$transaction(async tx => {
    const layout = await tx.layoutTemplate.create({ data: { name: input.name, mode: input.contract.mode, preset: input.contract.preset, profileId: input.contract.profileId, draftContract: input.contract as any, createdBy: auth.userId, updatedBy: auth.userId } })
    await tx.auditLog.create({ data: { actorId: auth.userId, actorRole: auth.role, action: 'LAYOUT_DRAFT_CREATED', entityType: 'LayoutTemplate', entityId: layout.id, after: { mode: layout.mode, preset: layout.preset } as any, requestId: request.id } })
    return layout
  })
  return reply.code(201).send(response(request, asJson(created)))
})
app.get('/api/admin/layout-studio/:layoutId', async (request, reply) => {
  await requirePermission(request, 'device:read')
  const { layoutId } = request.params as { layoutId: string }
  if (!z.string().uuid().safeParse(layoutId).success) throw new ApiError('VALIDATION_ERROR', 'Invalid layout ID', 422)
  const layout = await prisma.layoutTemplate.findUnique({ where: { id: layoutId }, include: { revisions: { orderBy: { revision: 'desc' } } } })
  if (!layout) throw notFound('Layout not found')
  return ok(request, asJson(layout), reply)
})
app.put('/api/admin/layout-studio/:layoutId/draft', async (request, reply) => {
  const auth = await requirePermission(request, 'device:write')
  const { layoutId } = request.params as { layoutId: string }
  if (!z.string().uuid().safeParse(layoutId).success) throw new ApiError('VALIDATION_ERROR', 'Invalid layout ID', 422)
  const input = bodyOf(request, z.object({ expectedRowVersion: z.number().int().positive(), name: z.string().trim().min(1).max(100), contract: layoutDraftSchema }).strict())
  const issues = layoutDraftSaveIssues(input.contract)
  if (issues.length) throw new ApiError('LAYOUT_VALIDATION_FAILED', issues.map(issue => issue.message).join(' '), 422)
  const layout = await prisma.$transaction(async tx => {
    const changed = await tx.layoutTemplate.updateMany({ where: { id: layoutId, rowVersion: input.expectedRowVersion, state: { not: 'ARCHIVED' } }, data: { name: input.name, mode: input.contract.mode, preset: input.contract.preset, profileId: input.contract.profileId, draftContract: input.contract as any, state: 'DRAFT', rowVersion: { increment: 1 }, updatedBy: auth.userId } })
    if (!changed.count) throw new ApiError('LAYOUT_REVISION_CONFLICT', 'This draft changed elsewhere. Reload it before saving.', 409)
    const updated = await tx.layoutTemplate.findUniqueOrThrow({ where: { id: layoutId } })
    await tx.auditLog.create({ data: { actorId: auth.userId, actorRole: auth.role, action: 'LAYOUT_DRAFT_UPDATED', entityType: 'LayoutTemplate', entityId: layoutId, after: { rowVersion: updated.rowVersion } as any, requestId: request.id } })
    return updated
  })
  return ok(request, asJson(layout), reply)
})
app.post('/api/admin/layout-studio/:layoutId/validate', async (request, reply) => {
  const auth = await requirePermission(request, 'device:write')
  const { layoutId } = request.params as { layoutId: string }
  if (!z.string().uuid().safeParse(layoutId).success) throw new ApiError('VALIDATION_ERROR', 'Invalid layout ID', 422)
  const input = bodyOf(request, z.object({ expectedRowVersion: z.number().int().positive() }).strict())
  const layout = await prisma.layoutTemplate.findUnique({ where: { id: layoutId }, select: { draftContract: true, rowVersion: true, state: true } })
  if (!layout) throw notFound('Layout not found')
  if (layout.state === 'PUBLISHED' || layout.state === 'ARCHIVED') throw new ApiError('LAYOUT_REVISION_CONFLICT', 'Published layouts are immutable. Save a new draft revision before validating again.', 409)
  const result = validateLayoutDraft(layout.draftContract)
  const issues = result.issues
  if (layout.rowVersion !== input.expectedRowVersion) throw new ApiError('LAYOUT_REVISION_CONFLICT', 'This draft changed during validation. Reload it before continuing.', 409)
  if (issues.length) return ok(request, { valid: false, issues, rowVersion: layout.rowVersion, warnings: ['Publishing a layout does not approve or authorize advertising media. Live screen assignment is disabled by default.'] }, reply)
  if (layout.state === 'VALIDATED') return ok(request, { valid: true, issues: [], rowVersion: layout.rowVersion, state: layout.state, warnings: ['Publishing a layout does not approve or authorize advertising media. Live screen assignment is disabled by default.'] }, reply)
  const validated = await prisma.$transaction(async tx => {
    const updated = await tx.layoutTemplate.updateMany({ where: { id: layoutId, rowVersion: input.expectedRowVersion, state: { not: 'ARCHIVED' } }, data: { state: 'VALIDATED', rowVersion: { increment: 1 } } })
    if (!updated.count) throw new ApiError('LAYOUT_REVISION_CONFLICT', 'This draft changed during validation. Reload it before continuing.', 409)
    await tx.auditLog.create({ data: { actorId: auth.userId, actorRole: auth.role, action: 'LAYOUT_DRAFT_VALIDATED', entityType: 'LayoutTemplate', entityId: layoutId, after: { rowVersion: input.expectedRowVersion + 1 } as any, requestId: request.id } })
    return tx.layoutTemplate.findUniqueOrThrow({ where: { id: layoutId }, select: { rowVersion: true, state: true } })
  })
  return ok(request, { valid: true, issues: [], rowVersion: validated.rowVersion, state: validated.state, warnings: ['Publishing a layout does not approve or authorize advertising media. Live screen assignment is disabled by default.'] }, reply)
})
app.post('/api/admin/layout-studio/:layoutId/publish', async (request, reply) => {
  const auth = await requireRoles(request, ['SUPER_ADMIN'])
  const { layoutId } = request.params as { layoutId: string }
  if (!z.string().uuid().safeParse(layoutId).success) throw new ApiError('VALIDATION_ERROR', 'Invalid layout ID', 422)
  const input = bodyOf(request, z.object({ expectedRowVersion: z.number().int().positive() }).strict())
  const published = await prisma.$transaction(async tx => {
    const layout = await tx.layoutTemplate.findUnique({ where: { id: layoutId } })
    if (!layout) throw notFound('Layout not found')
    if (layout.rowVersion !== input.expectedRowVersion || layout.state !== 'VALIDATED') throw new ApiError('LAYOUT_REVISION_CONFLICT', 'Validate the current draft before Super Admin approval and publication.', 409)
    const result = validateLayoutDraft(layout.draftContract)
    const issues = result.issues
    if (issues.length) throw new ApiError('LAYOUT_VALIDATION_FAILED', issues.map(issue => issue.message).join(' '), 422)
    const contract = JSON.stringify(layout.draftContract)
    const contractHash = createHash('sha256').update(contract).digest('hex')
    const identical = await tx.layoutRevision.findFirst({ where: { templateId: layoutId, contractHash }, select: { revision: true } })
    if (identical) throw new ApiError('LAYOUT_REVISION_CONFLICT', `This draft is identical to published revision ${identical.revision}. Assign that revision, or change the draft before publishing.`, 409)
    const revision = await tx.layoutRevision.create({ data: { templateId: layoutId, revision: (await tx.layoutRevision.count({ where: { templateId: layoutId } })) + 1, contract: layout.draftContract as any, contractHash, validation: { valid: true, issues: [] }, publishedBy: auth.userId } })
    await tx.layoutTemplate.update({ where: { id: layoutId }, data: { state: 'PUBLISHED', rowVersion: { increment: 1 }, updatedBy: auth.userId } })
    await tx.auditLog.create({ data: { actorId: auth.userId, actorRole: auth.role, action: 'LAYOUT_REVISION_PUBLISHED', entityType: 'LayoutRevision', entityId: revision.id, after: { templateId: layoutId, revision: revision.revision, contractHash } as any, requestId: request.id } })
    return revision
  }, { isolationLevel: 'Serializable' })
  return reply.code(201).send(response(request, asJson(published)))
})
registerLiveLayoutRoutes(app)
app.post('/api/admin/layout-studio/:layoutId/rollback', async (request, reply) => {
  const auth = await requireRoles(request, ['SUPER_ADMIN'])
  const { layoutId } = request.params as { layoutId: string }
  if (!z.string().uuid().safeParse(layoutId).success) throw new ApiError('VALIDATION_ERROR', 'Invalid layout ID', 422)
  const input = bodyOf(request, z.object({ expectedRowVersion: z.number().int().positive(), revisionId: z.string().uuid() }).strict())
  const restored = await prisma.$transaction(async tx => {
    const [layout, revision, activeAssignments] = await Promise.all([
      tx.layoutTemplate.findUnique({ where: { id: layoutId } }),
      tx.layoutRevision.findFirst({ where: { id: input.revisionId, templateId: layoutId } }),
      tx.layoutAssignment.count({ where: { templateId: layoutId, state: 'ACTIVE', revokedAt: null } }),
    ])
    if (!layout || !revision) throw notFound('Layout or published revision not found')
    if (activeAssignments) throw new ApiError('LAYOUT_ROLLBACK_BLOCKED', 'Revoke or replace active assignments through the approved rollout workflow before restoring a draft.', 409)
    const contract = layoutDraftSchema.parse(revision.contract)
    const changed = await tx.layoutTemplate.updateMany({ where: { id: layoutId, rowVersion: input.expectedRowVersion, state: { not: 'ARCHIVED' } }, data: { mode: contract.mode, preset: contract.preset, profileId: contract.profileId, draftContract: contract as any, state: 'DRAFT', rowVersion: { increment: 1 }, updatedBy: auth.userId } })
    if (!changed.count) throw new ApiError('LAYOUT_REVISION_CONFLICT', 'This layout changed elsewhere. Reload it before rollback.', 409)
    await tx.auditLog.create({ data: { actorId: auth.userId, actorRole: auth.role, action: 'LAYOUT_DRAFT_RESTORED', entityType: 'LayoutTemplate', entityId: layoutId, before: { state: layout.state, rowVersion: layout.rowVersion } as any, after: { state: 'DRAFT', restoredFromRevisionId: revision.id, revision: revision.revision } as any, requestId: request.id } })
    return tx.layoutTemplate.findUniqueOrThrow({ where: { id: layoutId } })
  }, { isolationLevel: 'Serializable' })
  return ok(request, asJson(restored), reply)
})
app.post('/api/admin/layout-studio/:layoutId/archive', async (request, reply) => {
  const auth = await requireRoles(request, ['SUPER_ADMIN'])
  const { layoutId } = request.params as { layoutId: string }
  if (!z.string().uuid().safeParse(layoutId).success) throw new ApiError('VALIDATION_ERROR', 'Invalid layout ID', 422)
  const input = bodyOf(request, z.object({ expectedRowVersion: z.number().int().positive() }).strict())
  const archived = await prisma.$transaction(async tx => {
    const layout = await tx.layoutTemplate.findUnique({ where: { id: layoutId } })
    if (!layout) throw notFound('Layout not found')
    const activeAssignments = await tx.layoutAssignment.count({ where: { templateId: layoutId, state: 'ACTIVE', revokedAt: null } })
    if (activeAssignments) throw new ApiError('LAYOUT_ARCHIVE_BLOCKED', 'Active assignments must be revoked before archiving this layout.', 409)
    const changed = await tx.layoutTemplate.updateMany({ where: { id: layoutId, rowVersion: input.expectedRowVersion, state: { not: 'ARCHIVED' } }, data: { state: 'ARCHIVED', rowVersion: { increment: 1 }, updatedBy: auth.userId } })
    if (!changed.count) throw new ApiError('LAYOUT_REVISION_CONFLICT', 'This layout changed elsewhere. Reload it before archiving.', 409)
    await tx.auditLog.create({ data: { actorId: auth.userId, actorRole: auth.role, action: 'LAYOUT_ARCHIVED', entityType: 'LayoutTemplate', entityId: layoutId, before: { state: layout.state }, after: { state: 'ARCHIVED' }, requestId: request.id } })
    return tx.layoutTemplate.findUniqueOrThrow({ where: { id: layoutId } })
  })
  return ok(request, asJson(archived), reply)
})
app.get('/go/:token', async (request, reply) => {
  const token = String((request.params as { token?: string }).token ?? '')
  if (!/^[A-Za-z0-9_-]{32}$/.test(token)) throw notFound('Tracking link not found')
  const link = await prisma.campaignTrackingLink.findUnique({ where: { token } })
  if (!link || !link.active || (link.expiresAt && link.expiresAt <= new Date())) throw notFound('Tracking link not found')
  let destination: URL
  try { destination = new URL(link.destinationUrl) } catch { throw notFound('Tracking link not found') }
  if (destination.protocol !== 'https:' && !(config.nodeEnv === 'development' && ['localhost', '127.0.0.1'].includes(destination.hostname))) throw notFound('Tracking link not found')
  await prisma.qrScan.create({ data: { eventId: randomUUID(), trackingLinkId: link.id, campaignId: link.campaignId, creativeId: link.creativeId, displayId: link.displayId } })
  return reply.code(302).header('Location', destination.toString()).send()
})
const publicOfferSelect = { id: true, name: true, type: true, status: true, brandName: true, promotionalText: true, qrLabel: true, campaignId: true, campaign: { select: { id: true, name: true, status: true, startsAt: true, endsAt: true, commercialFundingStatus: true, metadata: true } }, asset: { select: { active: true, url: true, checksum: true } } } as const
const publicCampaignIsEligible = (campaign: { status: string; startsAt: Date | null; endsAt: Date | null; commercialFundingStatus: string }, now: Date) => campaign.status === 'ACTIVE' && ['INTERNAL_TEST', 'PAID', 'FUNDED'].includes(campaign.commercialFundingStatus) && Boolean(campaign.startsAt && campaign.endsAt && campaign.startsAt <= now && now < campaign.endsAt)
const publicCreativeIsEligible = (creative: { status: string; asset: { active: boolean; url: string; checksum: string | null } | null }) => creative.status === 'APPROVED' && hasVerifiedAssetMetadata(creative.asset)
const publicDestinationIsEligible = (value: string) => { try { const url = new URL(value); const host = url.hostname.toLowerCase(); return url.protocol === 'https:' && !url.username && !url.password && !host.includes(':') && !/^\d{1,3}(?:\.\d{1,3}){3}$/.test(host) && host !== 'localhost' && !host.endsWith('.localhost') && !host.endsWith('.local') && !host.endsWith('.internal') && !['api.theooro.com', 'api-staging.theooro.com', 'staging.theooro.com'].includes(host) } catch { return false } }
const offerMetadata = (campaign: { metadata: unknown }) => { const value = campaign.metadata && typeof campaign.metadata === 'object' && !Array.isArray(campaign.metadata) ? campaign.metadata as Record<string, unknown> : {}; const nested = value.offer && typeof value.offer === 'object' && !Array.isArray(value.offer) ? value.offer as Record<string, unknown> : value; return nested }
app.get('/api/public/qr-offers/:token', async (request, reply) => {
  const token = String((request.params as { token?: string }).token ?? '')
  if (!/^[A-Za-z0-9_-]{32}$/.test(token)) return ok(request, { state: 'UNAVAILABLE', offer: null }, reply)
  const link = await prisma.campaignTrackingLink.findUnique({ where: { token }, include: { campaign: { select: { id: true, name: true, status: true, startsAt: true, endsAt: true, commercialFundingStatus: true, metadata: true } }, creative: { select: publicOfferSelect } } })
  if (!link) return ok(request, { state: 'UNAVAILABLE', offer: null }, reply)
  const now = new Date()
  const expired = Boolean(link.expiresAt && link.expiresAt <= now) || Boolean(link.campaign.endsAt && link.campaign.endsAt <= now)
  const eligible = link.active && !expired && publicCampaignIsEligible(link.campaign, now) && publicCreativeIsEligible(link.creative) && publicDestinationIsEligible(link.destinationUrl)
  const offer = eligible ? (() => { const metadata = offerMetadata(link.campaign); return { id: link.creative.id, campaignId: link.campaign.id, creativeId: link.creative.id, campaignName: link.campaign.name, name: link.creative.name, brandName: link.creative.brandName ?? metadata.brandName ?? metadata.brand ?? null, offerTitle: metadata.offerTitle ?? metadata.title ?? link.creative.promotionalText ?? null, promotionalText: link.creative.promotionalText, offerSubtitle: metadata.offerSubtitle ?? null, offerValue: metadata.offerValue ?? metadata.value ?? null, ctaLabel: link.creative.qrLabel ?? metadata.ctaLabel ?? 'Explore offer', consumerUrl: `https://theooro.com/go/${link.token}`, destinationUrl: link.destinationUrl, state: 'ACTIVE' } })() : null
  return ok(request, { state: eligible ? 'ACTIVE' : expired ? 'EXPIRED' : 'UNAVAILABLE', offer }, reply)
})
app.get('/api/public/offers', async (request, reply) => {
  const now = new Date()
  const creatives = await prisma.creative.findMany({ where: { status: 'APPROVED', campaign: { status: 'ACTIVE', commercialFundingStatus: { in: ['INTERNAL_TEST', 'PAID', 'FUNDED'] }, startsAt: { lte: now }, endsAt: { gt: now } }, asset: { is: { active: true } } }, include: { campaign: { select: { id: true, name: true, metadata: true, status: true, startsAt: true, endsAt: true, commercialFundingStatus: true } }, asset: { select: { active: true, url: true, checksum: true } }, trackingLinks: { where: { active: true, OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] }, orderBy: { createdAt: 'desc' }, take: 1 } }, orderBy: [{ campaign: { priority: 'desc' } }, { displayOrder: 'asc' }], take: 100 })
  const offers = creatives.filter(publicCreativeIsEligible).filter(item => item.trackingLinks.length > 0 && publicDestinationIsEligible(item.trackingLinks[0]!.destinationUrl)).map(item => { const link = item.trackingLinks[0]!; const metadata = offerMetadata(item.campaign); return { id: item.id, campaignId: item.campaign.id, creativeId: item.id, campaignName: item.campaign.name, name: item.name, brandName: item.brandName ?? metadata.brandName ?? metadata.brand ?? null, offerTitle: metadata.offerTitle ?? metadata.title ?? item.promotionalText ?? null, promotionalText: item.promotionalText, offerSubtitle: metadata.offerSubtitle ?? null, offerValue: metadata.offerValue ?? metadata.value ?? null, ctaLabel: item.qrLabel ?? metadata.ctaLabel ?? 'Explore offer', consumerUrl: `https://theooro.com/go/${link.token}`, destinationUrl: link.destinationUrl, state: 'ACTIVE' } })
  return ok(request, { offers }, reply)
})
app.post('/api/public/now-playing', async (request, reply) => {
  const body = bodyOf(request, z.object({ location: z.object({ latitude: z.number().min(-90).max(90), longitude: z.number().min(-180).max(180) }).strict().refine(point => Math.abs(point.latitude * 10 - Math.round(point.latitude * 10)) < 1e-7 && Math.abs(point.longitude * 10 - Math.round(point.longitude * 10)) < 1e-7, 'Location must be rounded to one decimal place.').optional() }).strict())
  const now = new Date()
  const displays = await prisma.display.findMany({ where: { state: { notIn: ['DISABLED', 'BLOCKED', 'MAINTENANCE'] }, pairingStatus: 'PAIRED', deviceTokenHash: { not: null }, currentPlaybackState: 'PLAYING', lastHeartbeatAt: { gte: new Date(now.getTime() - config.heartbeatOnlineSeconds * 1000), lte: new Date(now.getTime() + 30_000) }, currentCampaignId: { not: null }, currentCreativeId: { not: null } }, include: { vehicle: { select: { city: true } } }, take: 500 })
  const items = [] as Array<{ campaignName: string; creativeName: string; brandName: string; city: string | null; area: string | null; lastReportedAt: string }>
  for (const display of displays) {
    const [campaign, creative, proof] = await Promise.all([
      prisma.campaign.findUnique({ where: { id: display.currentCampaignId! }, select: { id: true, name: true, status: true, startsAt: true, endsAt: true, commercialFundingStatus: true } }),
      prisma.creative.findUnique({ where: { id: display.currentCreativeId! }, select: { id: true, name: true, brandName: true, status: true, asset: { select: { active: true, url: true, checksum: true } } } }),
      prisma.proofOfPlay.findFirst({ where: { displayId: display.id, campaignId: display.currentCampaignId!, creativeId: display.currentCreativeId!, playbackCompleted: true, status: 'VALID', playbackStartedAt: { gte: new Date(now.getTime() - 5 * 60_000), lte: new Date(now.getTime() + 30_000) } }, orderBy: { playbackStartedAt: 'desc' }, select: { playbackStartedAt: true } }),
    ])
    if (!campaign || !creative || !proof || !publicCampaignIsEligible(campaign, now) || !publicCreativeIsEligible(creative)) continue
    if (!display.currentPlaybackStartedAt || Math.abs(proof.playbackStartedAt.getTime() - display.currentPlaybackStartedAt.getTime()) > 30_000) continue
    const city = display.vehicle?.city ?? null
    if (body.location) {
      if (display.lastLatitude == null || display.lastLongitude == null || !display.lastLocationAt || now.getTime() - display.lastLocationAt.getTime() > 30 * 60_000 || display.lastLocationAt.getTime() > now.getTime() + 30_000) continue
      const lat = Math.round(body.location.latitude * 10) / 10; const lon = Math.round(body.location.longitude * 10) / 10
      const toRad = (value: number) => value * Math.PI / 180; const dLat = toRad(display.lastLatitude - lat); const dLon = toRad(display.lastLongitude - lon)
      const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat)) * Math.cos(toRad(display.lastLatitude)) * Math.sin(dLon / 2) ** 2
      if (6371 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)) > 20) continue
    }
    items.push({ campaignName: campaign.name, creativeName: creative.name, brandName: creative.brandName ?? 'OORO partner', city: body.location ? city : null, area: null, lastReportedAt: display.lastHeartbeatAt!.toISOString() })
  }
  return ok(request, { items, nearby: Boolean(body.location) }, reply)
})
app.get('/api/admin/campaigns/:campaignId/qr-analytics', async (request, reply) => {
  await requireRoles(request, adminRoles)
  const { campaignId } = request.params as { campaignId: string }
  const [completedPlays, qrScans] = await Promise.all([
    playTotals(prisma, { campaignId, completed: true, status: 'VALID' }).then(total => total.plays),
    prisma.qrScan.count({ where: { campaignId } }),
  ])
  return ok(request, { completedPlays, qrScans, scanRate: completedPlays === 0 ? null : (qrScans / completedPlays) * 100 }, reply)
})
app.get('/api/public/campaign-packages', async (request, reply) => ok(request, campaignPackages.filter((item) => item.active), reply))
app.post('/api/public/campaign-orders', async (request, reply) => { const input = bodyOf(request, guestOrderInput); const selected = packageFor(input.packageId); if (!selected) throw new ApiError('INVALID_PACKAGE', 'This campaign package is unavailable', 422); const phone = normalizePhone(input.phone); const idempotencyKey = request.headers['idempotency-key']; if (idempotencyKey !== undefined && (typeof idempotencyKey !== 'string' || idempotencyKey.length < 8 || idempotencyKey.length > 128)) throw new ApiError('VALIDATION_ERROR', 'Idempotency-Key must contain 8 to 128 characters', 422); if (!await allowPublicRequest(prisma, 'campaign-order', visitorIp(request))) throw new ApiError('RATE_LIMITED', 'Too many requests. Please try again later.', 429); const orderNumber = `OORO-${Date.now().toString(36).toUpperCase()}-${randomSecret(3).toUpperCase()}`; const order = await createGuestOrder({ orderNumber, idempotencyKey: typeof idempotencyKey === 'string' ? idempotencyKey : undefined, name: input.name, email: input.email.toLowerCase(), phone, businessName: input.businessName, gstin: input.gstin, campaignNotes: input.campaignNotes, websiteOrInstagram: input.websiteOrInstagram, packageId: selected.id, city: selected.city, autos: selected.autos, hoursPerDay: selected.hoursPerDay, campaignDurationDays: selected.durationDays, amount: selected.amount, currency: selected.currency }); const amountPaise = BigInt(order.amountMinor); if (amountPaise > BigInt(Number.MAX_SAFE_INTEGER)) throw new ApiError('AMOUNT_OUT_OF_RANGE', 'Campaign amount cannot be represented by the existing API contract', 422); return reply.send(response(request, { orderNumber: order.orderNumber, status: order.status, razorpayOrderId: null, keyId: null, amount: Number(amountPaise), currency: order.currency, name: order.name, email: order.email, phone: order.phone, paymentAvailable: false, message: 'Campaign request received. Our team will contact you to arrange next steps.' })) })
app.post('/api/public/campaign-orders/verify', async () => { throw new ApiError('PAYMENT_PROCESSING_RETIRED', 'Online payment processing is no longer available.', 410) })
app.get('/api/public/campaign-orders/:orderNumber', async (request, reply) => { const { orderNumber } = request.params as { orderNumber: string }; const accessToken = String((request.query as { accessToken?: string }).accessToken ?? request.headers['x-order-access-token'] ?? ''); const order = await findGuestOrder(orderNumber); if (!order || !accessToken || hashSecret(accessToken) !== order.receiptAccessTokenHash) throw unauthorized('Secure order access required'); return ok(request, { orderNumber: order.orderNumber, name: order.name, email: order.email, businessName: order.businessName, packageId: order.packageId, city: order.city, autos: order.autos, hoursPerDay: order.hoursPerDay, campaignDurationDays: order.campaignDurationDays, amount: order.amount, currency: order.currency, status: order.status, paymentCapturedAt: order.paymentCapturedAt, receiptNumber: order.receiptNumber, emailDeliveryStatus: order.emailDeliveryStatus }, reply) })
app.get('/api/public/campaign-orders/:orderNumber/receipt', async (request, reply) => { const { orderNumber } = request.params as { orderNumber: string }; const accessToken = String((request.query as { accessToken?: string }).accessToken ?? request.headers['x-order-access-token'] ?? ''); const order = await findGuestOrder(orderNumber); if (!order || !accessToken || hashSecret(accessToken) !== order.receiptAccessTokenHash) throw unauthorized('Secure receipt access required'); if (order.status !== 'PAID' && order.status !== 'FULFILLED') throw new ApiError('RECEIPT_NOT_READY', 'Receipt is not available', 409); return reply.type('application/pdf').header('Content-Disposition', `attachment; filename="${order.receiptNumber ?? order.orderNumber}.pdf"`).send(receiptPdf(order)) })
app.post('/api/webhooks/razorpay', async (request, reply) => {
  const signature = request.headers['x-razorpay-signature']
  if (typeof signature !== 'string' || !verifyWebhookSignature(String((request as any).rawBody ?? ''), signature)) throw new ApiError('INVALID_WEBHOOK_SIGNATURE', 'Webhook signature could not be verified', 400)
  const payload = request.body as { event?: string; payload?: { payment?: { entity?: { id?: string; order_id?: string; amount?: number; currency?: string } }; order?: { entity?: { id?: string; amount?: number; currency?: string } } } }
  const payment = payload.payload?.payment?.entity
  const providerOrder = payload.payload?.order?.entity
  const orderId = payment?.order_id ?? providerOrder?.id
  const eventId = String(request.headers['x-razorpay-event-id'] ?? `${payload.event}-${payment?.id ?? providerOrder?.id ?? randomSecret(8)}`)
  if (await prisma.razorpayWebhookEvent.findUnique({ where: { eventId } })) return ok(request, { received: true, duplicate: true }, reply)
  let eventType = payload.event ?? 'unknown'
  if ((payload.event === 'payment.captured' || payload.event === 'order.paid') && orderId) {
    const order = await prisma.guestCampaignOrder.findUnique({ where: { razorpayOrderId: orderId } })
    if (order) {
      const paidAmount = payment?.amount ?? providerOrder?.amount
      const paidCurrency = payment?.currency ?? providerOrder?.currency
      let mismatch = !Number.isSafeInteger(paidAmount) || typeof paidCurrency !== 'string'
      if (!mismatch) {
        try { mismatch = BigInt(paidAmount!) !== toMinorUnits(order.total.toString(), order.currency) || paidCurrency!.toUpperCase() !== order.currency.toUpperCase() }
        catch { mismatch = true }
      }
      if (mismatch) {
        eventType = 'PAYMENT_STATUS_MISMATCH'
        await prisma.guestCampaignOrder.updateMany({ where: { id: order.id, status: { notIn: ['PAID', 'FULFILLED'] } }, data: { status: 'PAYMENT_STATUS_MISMATCH', failureReason: 'RAZORPAY_AMOUNT_OR_CURRENCY_MISMATCH', resolutionStatus: 'OPEN' } })
      } else {
        const paid = await markOrderPaid(orderId, payment?.id ?? '')
        if (paid?.order && paid.order.emailDeliveryStatus === 'PENDING') {
          try { await updateGuestOrder(paid.order._id, { emailDeliveryStatus: await sendOrderConfirmation(paid.order) }) }
          catch (error) { await updateGuestOrder(paid.order._id, { emailDeliveryStatus: 'FAILED', emailLastError: error instanceof Error ? error.message : 'Email failed' }) }
        }
      }
    }
  } else if (payload.event === 'payment.failed' && orderId) await markOrderFailed(orderId)
  try {
    await prisma.razorpayWebhookEvent.create({ data: { eventId, eventType, payload: (request.body ?? {}) as Prisma.InputJsonValue, processedAt: new Date() } })
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') return ok(request, { received: true, duplicate: true }, reply)
    throw error
  }
  return ok(request, { received: true, eventId, ...(eventType === 'PAYMENT_STATUS_MISMATCH' ? { reviewRequired: true } : {}) }, reply)
})

app.get('/api/driver/auth/config', async (request, reply) => {
  return ok(request, { emailEnabled: config.driverAuthEmailEnabled, googleEnabled: config.driverAuthGoogleEnabled, phoneEnabled: config.driverAuthPhoneEnabled, googleWebClientId: config.driverAuthGoogleEnabled ? config.googleWebClientId : undefined }, reply)
})

async function takeEmailCode(email: string, ip: string | null) {
  if (!await takeToken(prisma, `email-otp:cooldown:${email}`, { limit: 1, windowSeconds: 30, blockSeconds: 30 })) return false
  const limits: Array<[string, number, number]> = [...(ip ? [[`email-otp:ip:${ip}`, 100, 3600] as [string, number, number]] : []), [`email-otp:hour:${email}`, 5, 3600], ...codeBudgetShare('email-otp', ip, config.otpDailyBudget), ['email-otp:budget', config.otpDailyBudget, 86_400]]
  return Boolean(await takeAll(prisma, limits.map(([key, limit, seconds]) => ({ key, limit, windowSeconds: seconds, blockSeconds: Math.min(seconds, 3600) }))))
}

const genericDriverEmailResponse = { message: 'If this email can be used for OORO Driver, a verification code will be sent.' }
app.post('/api/driver/auth/email/request-otp', async (request, reply) => {
  if (!config.driverAuthEmailEnabled) throw notFound('Email authentication is unavailable')
  const email = normalizeDriverEmail(bodyOf(request, z.object({ email: z.string().email().max(254) })).email)
  const now = new Date()
  const existing = await prisma.user.findUnique({ where: { email }, include: holderInclude })
  const driverId = existing?.authIdentities.find(identity => identity.provider === 'email')?.driverId
  const ip = visitorIp(request)
  const eligible = !existing || Boolean(driverId) || squats(existing, 'email')
  const rateLimited = eligible && !await takeEmailCode(email, ip)
  if (eligible && !rateLimited) {
    await prisma.driverEmailOtpChallenge.updateMany({ where: { email, consumedAt: null }, data: { consumedAt: now } })
    const code = String(randomInt(100000, 1000000))
    const challenge = await prisma.driverEmailOtpChallenge.create({ data: { email, codeHash: driverEmailOtpHash(email, code), expiresAt: new Date(now.getTime() + 5 * 60_000), requestedIp: ip, driverId } })
    try {
      await sendDriverEmailOtp(email, code)
    } catch (error) {
      request.log.error({ err: error, event: 'driver_email_otp_delivery_failed' }, 'driver email OTP delivery failed')
      await prisma.driverEmailOtpChallenge.update({ where: { id: challenge.id }, data: { consumedAt: new Date() } }).catch(() => undefined)
    }
  }
  return reply.code(202).send(response(request, genericDriverEmailResponse))
})

app.post('/api/driver/auth/email/verify-otp', async (request, reply) => {
  if (!config.driverAuthEmailEnabled) throw notFound('Email authentication is unavailable')
  const input = bodyOf(request, z.object({ email: z.string().email().max(254), code: z.string().regex(/^\d{6}$/) }))
  const email = normalizeDriverEmail(input.email)
  const now = new Date()
  const challenge = await prisma.driverEmailOtpChallenge.findFirst({ where: { email, consumedAt: null, expiresAt: { gt: now }, attempts: { lt: 5 } }, orderBy: { createdAt: 'desc' } })
  if (!challenge) throw unauthorized('Invalid or expired verification code')
  const counted = await prisma.driverEmailOtpChallenge.updateMany({ where: { id: challenge.id, consumedAt: null, expiresAt: { gt: now }, attempts: { lt: 5 } }, data: { attempts: { increment: 1 } } })
  if (counted.count !== 1 || driverEmailOtpHash(email, input.code) !== challenge.codeHash) {
    if (challenge.attempts + 1 >= 5) await prisma.driverEmailOtpChallenge.updateMany({ where: { id: challenge.id, consumedAt: null }, data: { consumedAt: now } })
    throw unauthorized('Invalid or expired verification code')
  }
  const consumed = await prisma.driverEmailOtpChallenge.updateMany({ where: { id: challenge.id, consumedAt: null, attempts: { lte: 5 } }, data: { consumedAt: now } })
  if (consumed.count !== 1) throw unauthorized('Invalid or expired verification code')
  let user: Prisma.UserGetPayload<{ include: { driver: true; authIdentities: true } }> | null = await prisma.$transaction(tx => accountForVerifiedContact(tx, 'email', [email]))
  if (user && !user.authIdentities.some(identity => identity.provider === 'email' && identity.subject === email)) throw unauthorized('Invalid or expired verification code')
  if (user && !user.driver) throw unauthorized('Invalid or expired verification code')
  if (!user) {
    user = await prisma.$transaction(async (tx) => {
      const created = await tx.user.create({ data: { phone: null, email, emailVerifiedAt: now, role: 'DRIVER', accountStatus: 'PENDING', driver: { create: {} } }, include: { driver: true, authIdentities: true } })
      if (!created.driver) throw new Error('Driver creation failed')
      await tx.driverAuthIdentity.create({ data: { driverId: created.driver.id, userId: created.id, provider: 'email', subject: email, email, verifiedAt: now } })
      return created
    })
  } else {
    if (user.accountStatus === 'SUSPENDED' || user.accountStatus === 'CLOSED') throw forbidden('Driver account is restricted')
    await prisma.user.update({ where: { id: user.id }, data: { emailVerifiedAt: user.emailVerifiedAt ?? now } })
  }
  const driver = user.driver!
  const tokens = await issueTokens(user.id, user.role, driver.id, { userAgent: request.headers['user-agent'], ipAddress: request.ip })
  return ok(request, driverAuthResponse(user, driver, tokens), reply)
})

app.post('/api/driver/auth/google', async (request, reply) => {
  if (!config.driverAuthGoogleEnabled) throw notFound('Google authentication is unavailable')
  const { idToken } = bodyOf(request, z.object({ idToken: z.string().min(20).max(16_384) }))
  let verified: { subject: string; email: string }
  try { verified = await verifyGoogleIdToken(idToken) } catch (error) { request.log.warn({ event: 'driver_google_token_rejected', reason: error instanceof Error ? error.message : 'verification_failed' }, 'driver Google token rejected'); throw unauthorized('Google authentication could not be verified') }
  let identity = await prisma.driverAuthIdentity.findUnique({ where: { provider_subject: { provider: 'google', subject: verified.subject } }, include: { user: true, driver: true } })
  if (!identity) {
    // Google has proved the address, so an account that only typed it does not keep it.
    await releaseSquatter(verified.email, null)
    const emailOwner = await prisma.user.findUnique({ where: { email: verified.email }, select: { id: true } })
    if (emailOwner) throw new ApiError('GOOGLE_ACCOUNT_LINK_REQUIRED', 'This Google account must be linked from the authenticated driver account', 409)
    try {
      identity = await prisma.$transaction(async (tx) => {
        const user = await tx.user.create({ data: { phone: null, email: verified.email, emailVerifiedAt: new Date(), role: 'DRIVER', accountStatus: 'PENDING', driver: { create: {} } }, include: { driver: true } })
        if (!user.driver) throw new Error('Driver creation failed')
        return tx.driverAuthIdentity.create({ data: { driverId: user.driver.id, userId: user.id, provider: 'google', subject: verified.subject, email: verified.email, verifiedAt: new Date() }, include: { user: true, driver: true } })
      })
    } catch (error) {
      const raced = await prisma.driverAuthIdentity.findUnique({ where: { provider_subject: { provider: 'google', subject: verified.subject } }, include: { user: true, driver: true } })
      if (!raced) throw error
      identity = raced
    }
  }
  if (identity.user.accountStatus === 'SUSPENDED' || identity.user.accountStatus === 'CLOSED') throw forbidden('Driver account is restricted')
  const tokens = await issueTokens(identity.user.id, identity.user.role, identity.driver.id, { userAgent: request.headers['user-agent'], ipAddress: request.ip })
  return ok(request, driverAuthResponse(identity.user, identity.driver, tokens), reply)
})

app.post('/api/driver/auth/google/link', async (request, reply) => {
  if (!config.driverAuthGoogleEnabled) throw notFound('Google authentication is unavailable')
  const auth = await requireAuth(request); const driver = await driverFrom(auth)
  const { idToken } = bodyOf(request, z.object({ idToken: z.string().min(20).max(16_384) }))
  let verified: { subject: string; email: string }
  try { verified = await verifyGoogleIdToken(idToken) } catch { throw unauthorized('Google account could not be verified') }
  const existing = await prisma.driverAuthIdentity.findUnique({ where: { provider_subject: { provider: 'google', subject: verified.subject } }, select: { driverId: true } })
  if (existing && existing.driverId !== driver.id) throw new ApiError('GOOGLE_ACCOUNT_ALREADY_LINKED', 'This Google account is already linked to another driver', 409)
  const proven = driver.user.phoneVerifiedAt || driver.user.emailVerifiedAt
  if (!existing && proven && !(driver.user.emailVerifiedAt && normalizeDriverEmail(driver.user.email ?? '') === normalizeDriverEmail(verified.email))) throw new ApiError('VERIFICATION_REQUIRED', 'First make this your verified e-mail address from your profile security settings, then link Google.', 409)
  const emailOwner = await prisma.user.findUnique({ where: { email: verified.email }, select: { id: true } })
  if (emailOwner && emailOwner.id !== auth.userId) throw new ApiError('GOOGLE_ACCOUNT_LINK_REQUIRED', 'This verified email belongs to another OORO account', 409)
  if (!existing) await prisma.driverAuthIdentity.create({ data: { driverId: driver.id, userId: auth.userId, provider: 'google', subject: verified.subject, email: verified.email, verifiedAt: new Date() } })
  await prisma.user.update({ where: { id: auth.userId }, data: { ...(driver.user.email ? {} : { email: verified.email }), ...(!driver.user.email || normalizeDriverEmail(driver.user.email) === verified.email ? { emailVerifiedAt: new Date() } : {}) } })
  return ok(request, { linked: true, provider: 'google' }, reply)
})

/** After someone proves an address, take it off an unused account that only typed it. */
async function releaseSquatter(email: string, provenBy: string | null) {
  await prisma.$transaction(async tx => {
    const holder = await tx.user.findUnique({ where: { email }, include: holderInclude })
    if (holder && holder.id !== provenBy && squats(holder, 'email')) await release(tx, holder, 'email')
  })
}

app.post('/api/driver/auth/email/link/request-otp', async (request, reply) => {
  if (!config.driverAuthEmailEnabled) throw notFound('Email authentication is unavailable')
  const auth = await requireAuth(request); const driver = await driverFrom(auth)
  const email = normalizeDriverEmail(bodyOf(request, z.object({ email: z.string().email().max(254) })).email)
  const owner = await prisma.user.findUnique({ where: { email }, select: { id: true } })
  if (owner && owner.id !== auth.userId) throw new ApiError('EMAIL_ACCOUNT_LINK_REQUIRED', 'This email belongs to another OORO account', 409)
  if ((driver.user.emailVerifiedAt || driver.user.phoneVerifiedAt) && !(driver.user.emailVerifiedAt && normalizeDriverEmail(driver.user.email ?? '') === email)) throw new ApiError('VERIFICATION_REQUIRED', 'Change your verified e-mail address from your profile security settings.', 409)
  if (!await takeToken(prisma, `email-link:driver:${driver.id}`, { limit: 5, windowSeconds: 3600, blockSeconds: 3600 })) throw new ApiError('OTP_RATE_LIMIT', 'Please wait before requesting another code', 429)
  const now = new Date()
  const latest = await prisma.driverEmailOtpChallenge.findFirst({ where: { email, driverId: driver.id, consumedAt: null }, orderBy: { createdAt: 'desc' }, select: { createdAt: true } })
  if (latest && now.getTime() - latest.createdAt.getTime() < 30_000) throw new ApiError('OTP_RESEND_COOLDOWN', 'Please wait before requesting another code', 429)
  const code = String(randomInt(100000, 1000000))
  await prisma.driverEmailOtpChallenge.updateMany({ where: { email, driverId: driver.id, consumedAt: null }, data: { consumedAt: now } })
  const challenge = await prisma.driverEmailOtpChallenge.create({ data: { email, codeHash: driverEmailOtpHash(email, code), expiresAt: new Date(now.getTime() + 5 * 60_000), requestedIp: visitorIp(request), driverId: driver.id } })
  try { await sendDriverEmailOtp(email, code) } catch (error) { request.log.error({ err: error, event: 'driver_email_link_delivery_failed' }, 'driver email link delivery failed'); await prisma.driverEmailOtpChallenge.update({ where: { id: challenge.id }, data: { consumedAt: new Date() } }).catch(() => undefined) }
  return reply.code(202).send(response(request, { message: 'If this email can be linked to your OORO Driver account, a verification code has been sent.' }))
})

app.post('/api/driver/auth/email/link/verify-otp', async (request, reply) => {
  if (!config.driverAuthEmailEnabled) throw notFound('Email authentication is unavailable')
  const auth = await requireAuth(request); const driver = await driverFrom(auth)
  const input = bodyOf(request, z.object({ email: z.string().email().max(254), code: z.string().regex(/^\d{6}$/) })); const email = normalizeDriverEmail(input.email); const now = new Date()
  const challenge = await prisma.driverEmailOtpChallenge.findFirst({ where: { email, driverId: driver.id, consumedAt: null, expiresAt: { gt: now }, attempts: { lt: 5 } }, orderBy: { createdAt: 'desc' } })
  if (!challenge) throw unauthorized('Invalid or expired verification code')
  const counted = await prisma.driverEmailOtpChallenge.updateMany({ where: { id: challenge.id, consumedAt: null, attempts: { lt: 5 }, expiresAt: { gt: now } }, data: { attempts: { increment: 1 } } })
  if (counted.count !== 1 || driverEmailOtpHash(email, input.code) !== challenge.codeHash) { if (challenge.attempts + 1 >= 5) await prisma.driverEmailOtpChallenge.updateMany({ where: { id: challenge.id, consumedAt: null }, data: { consumedAt: now } }); throw unauthorized('Invalid or expired verification code') }
  const consumed = await prisma.driverEmailOtpChallenge.updateMany({ where: { id: challenge.id, consumedAt: null, attempts: { lte: 5 } }, data: { consumedAt: now } }); if (consumed.count !== 1) throw unauthorized('Invalid or expired verification code')
  if ((driver.user.emailVerifiedAt || driver.user.phoneVerifiedAt) && !(driver.user.emailVerifiedAt && normalizeDriverEmail(driver.user.email ?? '') === email)) throw new ApiError('VERIFICATION_REQUIRED', 'Change your verified e-mail address from your profile security settings.', 409)
  await releaseSquatter(email, auth.userId)
  const owner = await prisma.user.findUnique({ where: { email }, select: { id: true } }); if (owner && owner.id !== auth.userId) throw new ApiError('EMAIL_ACCOUNT_LINK_REQUIRED', 'This email belongs to another OORO account', 409)
  await prisma.$transaction(async (tx) => { await tx.user.update({ where: { id: auth.userId }, data: { email, emailVerifiedAt: now } }); await tx.driverAuthIdentity.upsert({ where: { driverId_provider: { driverId: driver.id, provider: 'email' } }, update: { subject: email, email, verifiedAt: now }, create: { driverId: driver.id, userId: auth.userId, provider: 'email', subject: email, email, verifiedAt: now } }) })
  return ok(request, { linked: true, provider: 'email' }, reply)
})

/** The number a code is kept under. Drivers who already have an account keep signing in wherever they are. */
async function otpPhone(input: string) {
  if (config.stagingOtpTestMode && input === config.stagingOtpTestPhone) return input
  const phone = supportedPhone(input) ?? (await storedDriverPhones(prisma, input, true))[0]
  if (!phone) throw new ApiError('INVALID_PHONE', 'Enter a mobile number from a supported country', 422)
  return phone
}

app.post('/api/auth/request-otp', async (request, reply) => {
  if (!config.driverAuthPhoneEnabled) throw notFound('Phone authentication is unavailable')
  const phone = await otpPhone(bodyOf(request, z.object({ phone: z.string().min(7).max(20) })).phone)
  const ip = visitorIp(request)
  if (!await takeToken(prisma, `otp:cooldown:${phone}`, { limit: 1, windowSeconds: 30, blockSeconds: 30 })) throw new ApiError('OTP_RESEND_COOLDOWN', 'Please wait before requesting another code', 429)
  const limits: Array<[string, number, number]> = [...(ip ? [[`otp:ip:${ip}`, 30, 3600] as [string, number, number]] : []), [`otp:hour:${phone}`, 5, 3600], [`otp:day:${phone}`, 10, 86_400], ...codeBudgetShare('otp', ip, config.otpDailyBudget), ['otp:budget', config.otpDailyBudget, 86_400]]
  if (!await takeAll(prisma, limits.map(([key, limit, seconds]) => ({ key, limit, windowSeconds: seconds, blockSeconds: Math.min(seconds, 3600) })))) throw new ApiError('OTP_RATE_LIMIT', 'Please wait before requesting another code', 429)
  const stagingTestPhone = config.stagingOtpTestMode && phone === config.stagingOtpTestPhone
  const code = stagingTestPhone ? config.stagingOtpTestCode : config.nodeEnv !== 'production' && config.devMockOtpEnabled ? config.devMockOtp : String(randomInt(100000, 1000000))
  const expiresAt = new Date(Date.now() + config.otpTtlSeconds * 1000)
  const challenge = await prisma.otpChallenge.create({ data: { phone, codeHash: hashOtp(phone, code), expiresAt, provider: stagingTestPhone ? 'staging_test' : config.otpProvider } })
  try {
    const delivery = await deliverOtp(phone, code)
    await prisma.otpChallenge.update({ where: { id: challenge.id }, data: { provider: delivery.provider, providerMessageId: delivery.messageId, deliveryStatus: delivery.status, deliveryUpdatedAt: new Date() } })
  } catch (error) {
    await prisma.otpChallenge.update({ where: { id: challenge.id }, data: { deliveryStatus: 'FAILED', deliveryErrorCode: error instanceof ApiError ? error.code : 'OTP_DELIVERY_UNAVAILABLE', deliveryUpdatedAt: new Date() } }).catch(() => undefined)
    throw error
  }
  return ok(request, { expiresAt, ...(config.nodeEnv !== 'production' && config.devMockOtpEnabled ? { devOtp: code } : {}) }, reply)
})

app.post('/api/auth/verify-otp', async (request, reply) => {
  if (!config.driverAuthPhoneEnabled) throw notFound('Phone authentication is unavailable')
  const input = bodyOf(request, z.object({ phone: z.string().min(7).max(20), code: z.string().length(6), name: z.string().min(1).optional() }))
  const { code, name } = input, phone = await otpPhone(input.phone)
  const stored = await storedDriverPhones(prisma, phone)
  const challenge = await prisma.otpChallenge.findFirst({ where: { phone, consumedAt: null, expiresAt: { gt: new Date() } }, orderBy: { createdAt: 'desc' } })
  if(challenge) await prisma.otpChallenge.update({where:{id:challenge.id},data:{attempts:{increment:1}}})
  if (!challenge || challenge.attempts >= 5 || challenge.codeHash !== hashOtp(phone, code)) throw new ApiError('INVALID_OTP', 'Invalid or expired OTP', 401)
  const consumed = await prisma.otpChallenge.updateMany({ where: { id: challenge.id, consumedAt:null, attempts:{lte:5} }, data: { consumedAt: new Date() } }); if(consumed.count!==1) throw unauthorized('Code already used or too many attempts')
  const user = await prisma.$transaction(async tx => {
    // Older records may hold the number without the country code.
    const existing = await accountForVerifiedContact(tx, 'phone', [phone, input.phone, ...stored])
    if (!existing && !supportedPhone(input.phone) && !(config.stagingOtpTestMode && input.phone === config.stagingOtpTestPhone)) throw new ApiError('INVALID_PHONE', 'Enter a mobile number from a supported country', 422)
    if (existing && existing.role !== 'DRIVER') throw unauthorized('Driver authentication not permitted for this account')
    const data = { phone, phoneVerifiedAt: new Date(), ...(name ? { name } : {}) }
    return existing ? tx.user.update({ where: { id: existing.id }, data }) : tx.user.create({ data: { ...data, role: 'DRIVER', accountStatus: 'PENDING' } })
  })
  const driver = await prisma.driver.upsert({ where: { userId: user.id }, update: {}, create: { userId: user.id } })
  const tokens = await issueTokens(user.id, user.role, driver.id)
  return ok(request, { ...tokens, user: { id: user.id, phone: user.phone, role: user.role }, driver: { id: driver.id, onboardingStatus: driver.onboardingStatus } }, reply)
})

app.get('/api/webhooks/whatsapp', async (request, reply) => {
  const query = request.query as { 'hub.mode'?: string; 'hub.verify_token'?: string; 'hub.challenge'?: string }
  if (query['hub.mode'] !== 'subscribe' || !config.whatsappWebhookVerifyToken || query['hub.verify_token'] !== config.whatsappWebhookVerifyToken) throw unauthorized('Webhook verification failed')
  return reply.type('text/plain').send(query['hub.challenge'] ?? '')
})
app.post('/api/webhooks/whatsapp', async (request, reply) => {
  const signature = request.headers['x-hub-signature-256']
  const raw = String((request as any).rawBody ?? '')
  if (!config.whatsappAppSecret || typeof signature !== 'string' || !signature.startsWith('sha256=')) throw unauthorized('Webhook signature required')
  const expected = Buffer.from(`sha256=${createHmac('sha256', config.whatsappAppSecret).update(raw).digest('hex')}`)
  const received = Buffer.from(signature)
  if (expected.length !== received.length || !timingSafeEqual(expected, received)) throw unauthorized('Webhook signature invalid')
  const payload = request.body as any
  const statuses = (payload?.entry ?? []).flatMap((entry: any) => (entry?.changes ?? []).flatMap((change: any) => change?.value?.statuses ?? []))
  for (const status of statuses) {
    const state = status?.status === 'delivered' ? 'DELIVERED' : status?.status === 'read' ? 'READ' : status?.status === 'failed' ? 'FAILED' : status?.status === 'sent' ? 'SENT' : null
    if (!state || typeof status?.id !== 'string') continue
    await prisma.otpChallenge.updateMany({ where: { provider: 'whatsapp_cloud', providerMessageId: status.id }, data: { deliveryStatus: state, deliveryErrorCode: status?.errors?.[0]?.code ? String(status.errors[0].code) : undefined, deliveryUpdatedAt: new Date() } })
  }
  return ok(request, { received: true }, reply)
})

app.post('/api/auth/admin/login', async (request, reply) => {
  try {
    const { email: rawEmail, password } = bodyOf(request, z.object({ email: z.string().email().max(254), password: z.string().min(1).max(128) }))
    const email = normalizeAdminEmail(rawEmail)
    const attempt = await loginAttempt(prisma, email, visitorIp(request))
    const user = await findAdminByEmail(email)
    const validPassword = await verifyPassword(user?.passwordHash, password)
    const locked = Boolean(user?.lockedUntil && user.lockedUntil > new Date())
    if (!user || !validPassword || !assertAdminUser(user) || !user.passwordHash || locked) {
      throw unauthorized('Invalid email or password')
    }
    await Promise.all([resetAdminLoginFailures(user.id), attempt.succeeded()])
    return ok(request, await startMfaChallenge(user), reply)
  } catch (error) {
    // Log only safe Prisma identifiers for this 503; never log credentials,
    // request bodies, SQL text, connection strings, or raw error messages.
    if (error instanceof Prisma.PrismaClientInitializationError) {
      request.log.error({
        authStoreFailure: 'prisma_initialization',
        prismaErrorCode: error.errorCode ?? 'UNKNOWN',
      }, 'admin authentication store unavailable')
    } else if (error instanceof Prisma.PrismaClientKnownRequestError && ['P1001', 'P2022'].includes(error.code)) {
      const meta = error.meta ?? {}
      request.log.error({
        authStoreFailure: 'prisma_known_request',
        prismaCode: error.code,
        modelName: typeof meta.modelName === 'string' ? meta.modelName : undefined,
        column: typeof meta.column === 'string' ? meta.column : undefined,
      }, 'admin authentication store unavailable')
    }
    throw authStoreError(error)
  }
})

app.post('/api/auth/admin/mfa/enroll', async (request, reply) => {
  reply.header('Cache-Control', 'no-store')
  const input = bodyOf(request, z.object({ challengeToken: z.string().min(32).max(128), enrollmentCode: z.string().min(16).max(24) }).strict())
  return ok(request, await unlockEnrollment(input.challengeToken, input.enrollmentCode, request.id), reply)
})

app.post('/api/auth/admin/mfa/verify', async (request, reply) => {
  const input = bodyOf(request, z.object({ challengeToken: z.string().min(32).max(128), code: z.string().min(6).max(16) }).strict())
  const { user, recoveryCodes } = await completeMfaChallenge(input.challengeToken, input.code, request.id)
  if (user.role === 'HR' && !(await prisma.hiringHrGrant.findFirst({ where: { userId: user.id, revokedAt: null }, select: { id: true } }))) throw unauthorized('Invalid email or password')
  const tokens = await issueTokens(user.id, user.role, undefined, { userAgent: request.headers['user-agent'], ipAddress: request.ip, mfaVerifiedAt: new Date() })
  return ok(request, { ...tokens, recoveryCodes, user: { id: user.id, email: user.email, role: user.role, name: user.name } }, reply)
})

app.post('/api/auth/admin/mfa/step-up', async (request, reply) => {
  const auth = await requireAuth(request)
  if (!requiresMfa(auth.role) || !auth.sessionId) throw forbidden()
  const { code } = bodyOf(request, z.object({ code: z.string().length(6) }).strict())
  await stepUpMfa(auth.userId, auth.role, auth.sessionId, code, request.id)
  return ok(request, { verified: true }, reply)
})

app.post('/api/admin/users/:id/mfa-reset', async (request, reply) => {
  const actor = await requireOwner(request)
  const { id } = z.object({ id: z.string().uuid().transform((value) => value.toLowerCase()) }).parse(request.params)
  if (id === actor.userId) throw new ApiError('MFA_SELF_RESET', 'Another Super Admin must reset your MFA, or use a recovery code.', 409)
  const target = await prisma.user.findUnique({ where: { id }, select: { role: true } })
  if (!target || !requiresMfa(target.role)) throw notFound('Administrator not found')
  const { reason } = z.object({ reason: z.string().trim().min(3).max(500) }).strict().parse(request.body)
  reply.header('Cache-Control', 'no-store')
  const result = await resetAdminMfa(id, actor, request.id, reason)
  return ok(request, { reset: true, ...result }, reply)
})

// Screen control, device releases, layout publication, credentials, driver
// identity and payout decisions, and administrator accounts need a second-factor
// check from the last ten minutes. admin-mfa.integration.test.ts classifies every write.
const sensitiveRoute = /^\/api\/(admin\/(finance|earnings|payout-methods|payouts|users|hiring\/hr-access|displays|widget-sources|deviceos|drivers|documents|network|v1\/(brightness|access|radius|location-grants)|partners(?!\/(submissions|webhooks))|layout-studio\/:layoutId\/(assign|publish|rollback|archive))(\/|$)|displays\/(pairing-code$|:displayId\/recovery-code\/))/
app.addHook('preHandler', async (request) => {
  const url = request.routeOptions.url ?? ''
  const deletesApplicant = request.method === 'DELETE' && url === '/api/hr/applications/:id'
  // Reading payout account details is as sensitive as deciding a payout.
  const revealsPayout = url === '/api/admin/payout-methods/:id/value'
  if (!revealsPayout && (['GET', 'HEAD', 'OPTIONS'].includes(request.method) || (!sensitiveRoute.test(url) && !deletesApplicant))) return
  const auth = await authenticate(request).catch(() => null) // the route itself rejects anonymous callers
  if (!auth?.sessionId || !requiresMfa(auth.role)) return
  const session = await prisma.session.findFirst({ where: { id: auth.sessionId }, select: { mfaVerifiedAt: true } })
  if (!session?.mfaVerifiedAt || Date.now() - session.mfaVerifiedAt.getTime() > mfaFreshMillis)
    throw new ApiError('MFA_REAUTH_REQUIRED', 'Enter your authenticator code to continue.', 403)
})

app.post('/api/auth/hr/login', async (request, reply) => {
  try {
    const { email: rawEmail, password } = bodyOf(request, z.object({ email: z.string().email().max(254), password: z.string().min(1).max(128) }))
    const email = normalizeAdminEmail(rawEmail)
    const attempt = await loginAttempt(prisma, email, visitorIp(request))
    const user = await findAdminByEmail(email)
    const validPassword = await verifyPassword(user?.passwordHash, password)
    const grant = user ? await prisma.hiringHrGrant.findFirst({ where: { userId: user.id, revokedAt: null }, select: { id: true } }) : null
    const locked = Boolean(user?.lockedUntil && user.lockedUntil > new Date())
    if (!user || !validPassword || user.role !== 'HR' || !grant || user.accountStatus !== 'ACTIVE' || !user.passwordHash || locked) {
      throw unauthorized('Invalid email or password')
    }
    await Promise.all([resetAdminLoginFailures(user.id), attempt.succeeded()])
    return ok(request, await startMfaChallenge(user), reply)
  } catch (error) { throw authStoreError(error) }
})

app.post('/api/auth/admin/request-password-reset', async (request, reply) => {
  const { email: rawEmail } = bodyOf(request, z.object({ email: z.string().email().max(254) }))
  const email = normalizeAdminEmail(rawEmail)
  const user = await findAdminByEmail(email)
  // The answer is the same either way; only the mail is withheld when one inbox is being flooded.
  const mailAllowed = await takeToken(prisma, `reset-mail:${email}`, { limit: 3, windowSeconds: 3600, blockSeconds: 3600 })
  if (mailAllowed && user && assertAdminUser(user) && user.email) {
    try { await issuePasswordReset(user.id, user.email, user.name) } catch (error) { request.log.error({ err: error }, 'admin password reset email failed') }
  }
  return reply.code(202).send(response(request, { message: 'If the account exists, password reset instructions will be sent.' }))
})

app.post('/api/auth/admin/setup-password', async (request, reply) => {
  const { token, password } = bodyOf(request, z.object({ token: z.string().min(32).max(128), password: z.string().min(1).max(128) }))
  validateAdminPassword(password)
  await consumePasswordToken('setup', token, password)
  return ok(request, { passwordSet: true }, reply)
})

app.post('/api/auth/admin/reset-password', async (request, reply) => {
  const { token, password } = bodyOf(request, z.object({ token: z.string().min(32).max(128), password: z.string().min(1).max(128) }))
  validateAdminPassword(password)
  await consumePasswordToken('reset', token, password)
  return ok(request, { passwordReset: true }, reply)
})

app.post('/api/auth/refresh', async (request, reply) => {
  const { refreshToken } = bodyOf(request, z.object({ refreshToken: z.string().min(20) }))
  const session = await prisma.session.findUnique({ where: { refreshTokenHash: hashSecret(refreshToken) }, include: { user: { include: { driver: true } } } })
  if (!session || session.revokedAt || session.expiresAt <= new Date() || session.user.accountStatus !== 'ACTIVE' || (requiresMfa(session.user.role) && !session.mfaVerifiedAt)) throw new ApiError('INVALID_SESSION', 'Refresh session is invalid', 401)
  const tokens = await prisma.$transaction(async tx => {
    // Account before session, the order deactivation uses, so the two cannot deadlock.
    await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${session.userId}::uuid FOR SHARE`
    const claimed = await tx.session.updateMany({ where: { id: session.id, revokedAt: null, expiresAt: { gt: new Date() } }, data: { revokedAt: new Date() } })
    if (claimed.count !== 1) throw new ApiError('INVALID_SESSION', 'Refresh session is invalid', 401)
    return issueTokens(session.userId, session.user.role, session.user.driver?.id, { mfaVerifiedAt: session.mfaVerifiedAt ?? undefined }, tx)
  })
  return ok(request, tokens, reply)
})
app.post('/api/auth/logout', async (request, reply) => {
  const { refreshToken } = bodyOf(request, z.object({ refreshToken: z.string().min(20) }))
  await prisma.session.updateMany({ where: { refreshTokenHash: hashSecret(refreshToken) }, data: { revokedAt: new Date() } })
  return ok(request, { loggedOut: true }, reply)
})
app.get('/api/auth/session', async (request, reply) => {
  const auth = await requireAuth(request)
  const session = auth.sessionId ? await prisma.session.findUnique({ where: { id: auth.sessionId }, select: { mfaVerifiedAt: true } }) : null
  const factorTime = session?.mfaVerifiedAt?.getTime()
  const mfaFresh = factorTime !== undefined && factorTime <= Date.now() && Date.now() - factorTime <= mfaFreshMillis
  return ok(request, { ...auth, isOwner: isPrimaryOwner(auth.userId) && auth.role === 'SUPER_ADMIN', mfaFresh }, reply)
})
app.get('/api/auth/hr/session', async (request, reply) => { const auth = await requireHiringHr(request); return ok(request, auth, reply) })

app.get('/api/drivers/me', async (request, reply) => { const auth = await requireAuth(request); const driver = await driverFrom(auth); return ok(request, asJson(driver), reply) })
app.patch('/api/drivers/me', async (request, reply) => {
  const auth = await requireAuth(request); const driver = await driverFrom(auth)
  const input = bodyOf(request, z.object({ name: z.string().min(1).optional(), email: z.string().email().nullable().optional(), phone: z.string().min(7).max(20).nullable().optional(), city: z.string().optional(), preferredLanguage: z.string().optional(), dateOfBirth: z.coerce.date().optional(), profilePhotoUrl: z.string().url().optional(), emergencyContact: z.record(z.string(), z.string()).optional() }))
  for (const [field, verified] of [['phone', driver.user.phoneVerifiedAt], ['email', driver.user.emailVerifiedAt]] as const) {
    const current = driver.user[field], next = input[field]
    if (!verified || !current || next === undefined) continue
    const same = next === null || (field === 'phone' ? normalizeIndianPhone(next) === normalizeIndianPhone(current) : normalizeDriverEmail(next) === normalizeDriverEmail(current))
    if (!same) throw new ApiError('VERIFICATION_REQUIRED', `Your verified ${field === 'phone' ? 'mobile number' : 'e-mail address'} signs you in and cannot be changed here. Contact OORO support.`, 409)
    delete input[field]
  }
  // What a driver types is kept for staff to call or write to. It never becomes a way to sign in.
  const contact: { contactPhone?: string | null; contactEmail?: string | null } = {}
  if (input.phone !== undefined) contact.contactPhone = input.phone && (normalizeIndianPhone(input.phone) ?? input.phone)
  if (input.email !== undefined) contact.contactEmail = input.email && normalizeDriverEmail(input.email)
  delete input.phone
  delete input.email
  const updated = await prisma.$transaction(async (tx) => { if (input.name !== undefined) await tx.user.update({ where: { id: driver.userId }, data: { name: input.name } }); return tx.driver.update({ where: { id: driver.id }, data: { ...contact, city: input.city, preferredLanguage: input.preferredLanguage, dateOfBirth: input.dateOfBirth, profilePhotoUrl: input.profilePhotoUrl, emergencyContact: input.emergencyContact as any } }) })
  return ok(request, asJson(updated), reply)
})
app.get('/api/drivers/me/status', async (request, reply) => { const auth = await requireAuth(request); const d = await driverFrom(auth); const docs = await prisma.kycDocument.findMany({ where: { driverId: d.id } }); return ok(request, { onboardingStatus: d.onboardingStatus, accountStatus: d.user.accountStatus, kyc: docs.map((x) => ({ id: x.id, type: x.documentType, status: x.status })) }, reply) })
app.get('/api/driver/dashboard', async (request, reply) => {
  const auth = await requireAuth(request); const d = await driverFrom(auth)
  const [vehicles, duty, dutyHistory, devices, permissions, integrations, rides, earnings, payouts, beneficiaries, consents] = await Promise.all([
    prisma.vehicle.findMany({ where: { driverId: d.id }, select: { id: true, type: true, registrationNumber: true, manufacturer: true, model: true, status: true, displays: { select: { id: true, name: true, state: true, lastHeartbeatAt: true } } }, orderBy: { createdAt: 'asc' } }),
    prisma.dutySession.findFirst({ where: { driverId: d.id, status: 'ACTIVE' }, orderBy: { startedAt: 'desc' } }),
    prisma.dutySession.findMany({ where: { driverId: d.id }, select: { id: true, status: true, startedAt: true, endedAt: true, endReason: true, lastLocationAt: true, lastEventAt: true }, orderBy: { startedAt: 'desc' }, take: 20 }),
    prisma.driverDevice.findMany({ where: { driverId: d.id, revokedAt: null }, select: { installationId: true, notificationState: true, locationState: true, lastSeenAt: true }, orderBy: { lastSeenAt: 'desc' }, take: 3 }),
    prisma.driverPermissionGrant.findMany({ where: { driverId: d.id }, select: { permission: true, granted: true, revokedAt: true, updatedAt: true } }),
    prisma.mobilityIntegration.findMany({ where: { driverId: d.id }, select: { provider: true, enabled: true, status: true, parserVersion: true, lastEventAt: true } }),
    prisma.ride.findMany({ where: { driverId: d.id }, select: { id: true, provider: true, state: true, source: true, createdAt: true, updatedAt: true, startedAt: true, completedAt: true, verificationStatus: true, verification: { select: { status: true, score: true, verifiedAt: true } }, events: { select: { eventType: true, occurredAt: true, confidence: true, source: true }, orderBy: { occurredAt: 'desc' }, take: 20 } }, orderBy: { updatedAt: 'desc' }, take: 30 }),
    prisma.earningEntry.findMany({ where: { driverId: d.id }, select: { id: true, type: true, amountMinor: true, currency: true, status: true, createdAt: true, rideId: true }, orderBy: { createdAt: 'desc' }, take: 100 }),
    prisma.payout.findMany({ where: { driverId: d.id }, select: { id: true, amountMinor: true, currency: true, status: true, providerRef: true, failureReason: true, createdAt: true, updatedAt: true, payoutMethod: { select: { type: true, maskedValue: true } } }, orderBy: { createdAt: 'desc' }, take: 50 }),
    prisma.bankBeneficiary.findMany({ where: { driverId: d.id }, select: { id: true, type: true, maskedAccount: true, verificationStatus: true, rejectionReason: true, verifiedAt: true, updatedAt: true }, orderBy: { createdAt: 'desc' } }),
    prisma.driverConsent.findMany({ where: { driverId: d.id }, select: { agreementVersionId: true, acceptedAt: true, revokedAt: true, agreementVersion: { select: { type: true, version: true, contentHash: true, required: true } } }, orderBy: { acceptedAt: 'desc' } }),
  ])
  // Totals come from the whole ledger; the list below is only its newest entries.
  const [balance, settled] = await Promise.all([prisma.$transaction(tx => driverBalance(tx, d.id)), prisma.earningEntry.aggregate({ where: { driverId: d.id, status: 'SETTLED' }, _sum: { amountMinor: true } })])
  return ok(request, asJson({ profile: { id: d.id, name: d.user.name, phone: d.user.phone ?? d.contactPhone, phoneVerified: Boolean(d.user.phoneVerifiedAt), email: d.user.email ?? d.contactEmail, emailVerified: Boolean(d.user.emailVerifiedAt), city: d.city, preferredLanguage: d.preferredLanguage, profilePhotoUrl: d.profilePhotoUrl, onboardingStatus: d.onboardingStatus, accountStatus: d.user.accountStatus }, vehicles, duty, dutyHistory, devices, permissions, integrations, rides, earnings: { availableMinor: balance.availableBalanceMinor, pendingMinor: balance.pendingBalanceMinor, settledMinor: settled._sum.amountMinor ?? 0n, lifetimeMinor: balance.lifetimeEarningsMinor, currency: 'INR', entries: earnings }, payouts, beneficiaries, consents }), reply)
})
app.get('/api/drivers/me/onboarding', async (request, reply) => {
  const auth = await requireAuth(request); const d = await driverFrom(auth)
  const [documents, vehicles, agreements, integrations] = await Promise.all([
    prisma.kycDocument.findMany({ where: { driverId: d.id }, select: { id: true, documentType: true, status: true, rejectionReason: true, expiresAt: true, submittedAt: true } }),
    prisma.vehicle.findMany({ where: { driverId: d.id }, select: { id: true, registrationNumber: true, status: true, type: true, displays: { select: { id: true, state: true } } } }),
    prisma.driverConsent.findMany({ where: { driverId: d.id }, select: { agreementVersionId: true, acceptedAt: true } }),
    prisma.mobilityIntegration.findMany({ where: { driverId: d.id }, select: { provider: true, enabled: true, status: true, parserVersion: true, lastEventAt: true } }),
  ])
  return ok(request, { driver: { id: d.id, onboardingStatus: d.onboardingStatus, accountStatus: d.user.accountStatus, name: d.user.name, email: d.user.email, city: d.city, profilePhotoUrl: d.profilePhotoUrl }, documents, vehicles, agreements, integrations }, reply)
})
app.post('/api/driver/onboarding/submit', async (request, reply) => {
  const auth = await requireAuth(request); const d = await driverFrom(auth)
  if (['APPROVED', 'SUSPENDED'].includes(d.onboardingStatus)) throw new ApiError('ONBOARDING_NOT_EDITABLE', 'This driver application cannot be submitted in its current state', 409)
  const current = await prisma.driver.findUnique({ where: { id: d.id }, include: { user: true, documents: true, vehicles: true, consents: { include: { agreementVersion: true } }, beneficiaries: true } })
  if (!current) throw notFound('Driver not found')
  const requiredDocuments = ['AADHAAR', 'PAN', 'DRIVING_LICENCE', 'RC']
  const missingDocuments = requiredDocuments.filter((type) => !current.documents.some((doc) => doc.documentType === type && doc.status !== 'REJECTED'))
  const missingAgreements = (await prisma.agreementVersion.findMany({ where: { required: true }, select: { id: true } })).filter((version) => !current.consents.some((consent) => consent.agreementVersionId === version.id && !consent.revokedAt)).map((version) => version.id)
  const reasons = [...(current.user.name?.trim() ? [] : ['PROFILE_NAME_REQUIRED']), ...(current.city ? [] : ['PROFILE_CITY_REQUIRED']), ...(missingDocuments.length ? ['DOCUMENTS_INCOMPLETE'] : []), ...(!current.vehicles.length ? ['VEHICLE_REQUIRED'] : []), ...(missingAgreements.length ? ['AGREEMENTS_INCOMPLETE'] : []), ...(!current.beneficiaries.length ? ['BANK_BENEFICIARY_REQUIRED'] : [])]
  if (reasons.length) throw new ApiError('ONBOARDING_INCOMPLETE', `Application is incomplete: ${reasons.join(', ')}`, 409)
  const next = transitionDriverOnboarding(current.onboardingStatus, 'SUBMITTED')
  const updated = await prisma.$transaction(async (tx) => { const saved = await tx.driver.update({ where: { id: current.id }, data: { onboardingStatus: next } }); await tx.auditLog.create({ data: { actorId: auth.userId, actorRole: auth.role, action: 'DRIVER_APPLICATION_SUBMITTED', entityType: 'Driver', entityId: current.id, before: { onboardingStatus: current.onboardingStatus }, after: { onboardingStatus: next }, requestId: request.id } }); return saved })
  return ok(request, { driverId: updated.id, onboardingStatus: updated.onboardingStatus, submittedAt: updated.updatedAt }, reply)
})
app.get('/api/driver/onboarding/status', async (request, reply) => { const auth = await requireAuth(request); const d = await driverFrom(auth); const [driver, documents, reviews] = await Promise.all([prisma.driver.findUnique({ where: { id: d.id }, select: { onboardingStatus: true, user: { select: { accountStatus: true } } } }), prisma.kycDocument.findMany({ where: { driverId: d.id }, select: { id: true, documentType: true, status: true, rejectionReason: true, submittedAt: true, verifiedAt: true }, orderBy: { submittedAt: 'desc' } }), prisma.driverActivationReview.findMany({ where: { driverId: d.id }, select: { decision: true, reason: true, createdAt: true }, orderBy: { createdAt: 'desc' }, take: 20 })]); return ok(request, { onboardingStatus: driver?.onboardingStatus, accountStatus: driver?.user.accountStatus, documents, reviews }, reply) })
app.get('/api/driver/activation-eligibility', async (request, reply) => { const auth = await requireAuth(request); const driver = await driverFrom(auth); return ok(request, await getDriverActivationEligibility(prisma, driver.id), reply) })
app.post('/api/driver/devices', async (request, reply) => { const auth = await requireAuth(request); const driver = await driverFrom(auth); const input = bodyOf(request, z.object({ installationId: z.string().trim().min(8).max(160), appVersion: z.string().max(80).optional(), androidVersion: z.string().max(80).optional(), manufacturer: z.string().max(120).optional(), model: z.string().max(120).optional() })); const device = await prisma.driverDevice.upsert({ where: { installationId: input.installationId }, update: { driverId: driver.id, appVersion: input.appVersion, androidVersion: input.androidVersion, manufacturer: input.manufacturer, model: input.model, lastSeenAt: new Date(), revokedAt: null }, create: { driverId: driver.id, ...input, lastSeenAt: new Date() } }); return ok(request, { id: device.id, installationId: device.installationId, notificationState: device.notificationState, locationState: device.locationState }, reply) })
app.patch('/api/driver/permissions', async (request, reply) => { const auth = await requireAuth(request); const driver = await driverFrom(auth); const input = bodyOf(request, z.object({ permission: z.enum(['LOCATION', 'NOTIFICATION', 'KYC_PROCESSING', 'DATA_PROCESSING', 'ACTIVITY_RECOGNITION']), granted: z.boolean(), source: z.string().max(40).default('ANDROID') })); const row = await prisma.driverPermissionGrant.upsert({ where: { driverId_permission: { driverId: driver.id, permission: input.permission } }, update: { granted: input.granted, source: input.source, grantedAt: input.granted ? new Date() : undefined, revokedAt: input.granted ? null : new Date() }, create: { driverId: driver.id, permission: input.permission, granted: input.granted, source: input.source, grantedAt: input.granted ? new Date() : undefined } }); await prisma.auditLog.create({ data: { actorId: auth.userId, actorRole: auth.role, action: input.granted ? 'DRIVER_PERMISSION_GRANTED' : 'DRIVER_PERMISSION_REVOKED', entityType: 'DriverPermissionGrant', entityId: row.id, after: { permission: input.permission, granted: input.granted, source: input.source }, requestId: request.id } }); return ok(request, row, reply) })
app.get('/api/driver/permissions', async (request, reply) => { const auth = await requireAuth(request); const driver = await driverFrom(auth); return ok(request, await prisma.driverPermissionGrant.findMany({ where: { driverId: driver.id }, select: { permission: true, granted: true, source: true, grantedAt: true, revokedAt: true } }), reply) })
app.post('/api/driver/beneficiaries', async (request, reply) => { const auth = await requireAuth(request); const driver = await driverFrom(auth); const input = bodyOf(request, z.object({ type: z.enum(['BANK', 'UPI']), value: z.string().trim().min(6).max(256) })); const value = input.value; const beneficiary = await prisma.bankBeneficiary.create({ data: { driverId: driver.id, type: input.type, maskedAccount: `${value.slice(0, 2)}***${value.slice(-4)}`, secretRef: hashSecret(value) } }); return ok(request, { id: beneficiary.id, type: beneficiary.type, maskedAccount: beneficiary.maskedAccount, verificationStatus: beneficiary.verificationStatus }, reply) })
app.get('/api/driver/beneficiaries', async (request, reply) => { const auth = await requireAuth(request); const driver = await driverFrom(auth); return ok(request, await prisma.bankBeneficiary.findMany({ where: { driverId: driver.id }, select: { id: true, type: true, maskedAccount: true, verificationStatus: true, rejectionReason: true, verifiedAt: true, createdAt: true }, orderBy: { createdAt: 'desc' } }), reply) })
app.post('/api/driver/documents/upload-session', async (request, reply) => { const auth = await requireAuth(request); requireDocumentUploads(); const driver = await driverFrom(auth); if (config.documentScanMode === 'guardduty') await authorizeGuardDutyUpload(prisma, driver.id); const input = bodyOf(request, z.object({ documentType: z.enum(['AADHAAR', 'PAN', 'DRIVING_LICENCE', 'RC', 'INSURANCE', 'PERMIT', 'PROFILE_PHOTO']), contentType: z.enum(['image/jpeg', 'image/png', 'application/pdf']), sizeBytes: z.number().int().positive().max(10 * 1024 * 1024), sha256: z.string().regex(/^[a-f0-9]{64}$/i) })); const session = await prisma.documentUploadSession.create({ data: { driverId: driver.id, ...input, objectKey: `drivers/${driver.id}/${randomUUID()}`, expiresAt: new Date(Date.now() + 15 * 60_000) } }); const uploadUrl = config.documentStorageMode === 's3' && privateDocumentStorage.signedUploadUrl ? await privateDocumentStorage.signedUploadUrl(session.objectKey, session.contentType, session.expiresAt, session.sha256) : undefined; return ok(request, { uploadSessionId: session.id, objectKey: session.objectKey, expiresAt: session.expiresAt, uploadMode: config.documentStorageMode === 'local' ? 'LOCAL_DEV_BASE64' : 'PRIVATE_SIGNED_URL', uploadUrl, requiredHeaders: uploadUrl ? { 'Content-Type': session.contentType, 'x-amz-meta-sha256': session.sha256 } : undefined }, reply) })
app.post('/api/driver/documents/:sessionId/complete', async (request, reply) => {
  const auth = await requireAuth(request); requireDocumentUploads(); const driver = await driverFrom(auth); const { sessionId } = request.params as { sessionId: string }
  const session = await prisma.documentUploadSession.findFirst({ where: { id: sessionId, driverId: driver.id, status: 'ISSUED', expiresAt: { gt: new Date() } } }); if (!session) throw notFound('Upload session not found or expired')
  const input = bodyOf(request, z.object({ contentBase64: z.string().max(14 * 1024 * 1024).optional(), maskedDocumentNumber: z.string().max(40).optional(), expiresAt: z.coerce.date().optional() }))
  if (config.documentScanMode === 'guardduty') {
    const document = await completeGuardDutyDocument(prisma, privateDocumentStorage, session, input, request.id)
    return ok(request, { id: document.id, documentType: document.documentType, status: document.status, scanStatus: document.scanStatus, uploadedAt: document.submittedAt }, reply)
  }
  if (config.nodeEnv === 'production' && config.documentScanMode !== 'remote') throw new ApiError('DOCUMENT_SCAN_NOT_CONFIGURED', 'Document malware scanning is not configured', 503)
  let uploadedContent: Buffer | undefined
  if (config.documentStorageMode === 'local') {
    if (!input.contentBase64) throw new ApiError('DOCUMENT_CONTENT_REQUIRED', 'Document content is required in local development', 422)
    uploadedContent = Buffer.from(input.contentBase64, 'base64')
    if (uploadedContent.length !== session.sizeBytes || createHash('sha256').update(uploadedContent).digest('hex') !== session.sha256.toLowerCase()) throw new ApiError('DOCUMENT_CHECKSUM_MISMATCH', 'Document checksum did not match the upload session', 422)
    await privateDocumentStorage.put(session.objectKey, uploadedContent, session.contentType)
  } else {
    if (input.contentBase64 || !privateDocumentStorage.verifyUploadedObject) throw new ApiError('DOCUMENT_UPLOAD_MODE_INVALID', 'Production documents must be uploaded using the signed storage URL', 422)
    await privateDocumentStorage.verifyUploadedObject(session.objectKey, session.sizeBytes, session.sha256)
  }
  try {
    const content = uploadedContent ?? await privateDocumentStorage.get(session.objectKey)
    const actualSha256 = createHash('sha256').update(content).digest('hex')
    if (content.length !== session.sizeBytes || actualSha256 !== session.sha256.toLowerCase()) throw new ApiError('DOCUMENT_CHECKSUM_MISMATCH', 'Uploaded document checksum did not match the upload session', 422)
    const scanOutcome = await documentScanner.scan(content)
    if (scanOutcome !== 'CLEAN') {
      await prisma.documentUploadSession.update({ where: { id: session.id }, data: { status: scanOutcome === 'INFECTED' ? 'REJECTED' : 'SCAN_FAILED', scanOutcome } })
      if (privateDocumentStorage.delete) await privateDocumentStorage.delete(session.objectKey)
      if (scanOutcome === 'INFECTED') throw new ApiError('DOCUMENT_INFECTED', 'Document was rejected by malware scanning', 422)
      if (scanOutcome === 'SCANNER_UNAVAILABLE') throw new ApiError('DOCUMENT_SCANNER_UNAVAILABLE', 'Document malware scanner is unavailable', 503)
      throw new ApiError('DOCUMENT_SCAN_FAILED', 'Document malware scanning failed', 503)
    }
    // The driver's upload URL stays valid for a while, so keep the scanned bytes under a key it cannot write.
    const reviewKey = `reviewed/${driver.id}/${randomUUID()}`
    await privateDocumentStorage.put(reviewKey, content, session.contentType)
    const document = await prisma.$transaction(async (tx) => {
      // A repeated or concurrent completion must not create a second document.
      const claimed = await tx.documentUploadSession.updateMany({ where: { id: session.id, status: 'ISSUED' }, data: { status: 'COMPLETED', completedAt: new Date(), scanOutcome, objectKey: reviewKey } })
      if (claimed.count !== 1) throw new ApiError('UPLOAD_ALREADY_COMPLETED', 'This upload has already been submitted', 409)
      return tx.kycDocument.create({ data: { driverId: driver.id, documentType: session.documentType, storageKey: reviewKey, maskedDocumentNumber: input.maskedDocumentNumber, expiresAt: input.expiresAt, scanStatus: 'CLEAN' } })
    })
    if (privateDocumentStorage.delete) await privateDocumentStorage.delete(session.objectKey).catch(error => request.log.warn({ error }, 'upload original not deleted'))
    return ok(request, { id: document.id, documentType: document.documentType, status: document.status, scanStatus: document.scanStatus, uploadedAt: document.submittedAt }, reply)
  } catch (error) {
    if (privateDocumentStorage.delete && !(error instanceof ApiError && ['DOCUMENT_INFECTED', 'DOCUMENT_SCANNER_UNAVAILABLE', 'DOCUMENT_SCAN_FAILED'].includes(error.code))) await privateDocumentStorage.delete(session.objectKey)
    throw error
  }
})
app.post('/api/driver/duty-sessions', async (request, reply) => { const auth = await requireAuth(request); const driver = await driverFrom(auth); const input = bodyOf(request, z.object({ installationId: z.string().min(8).max(160).optional(), idempotencyKey: z.string().min(8).max(160) })); const eligibility = await getDriverActivationEligibility(prisma, driver.id); if (!eligibility.eligible) throw new ApiError('DRIVER_NOT_ELIGIBLE', eligibility.reasons.includes('CONSENT_REQUIRED') ? 'Review and give consent to start duty. If the app has no consent screen, update the OORO Driver app.' : 'Driver activation requirements are incomplete', 409); const existingKey = await prisma.idempotencyKey.findUnique({ where: { key: `duty-start:${driver.id}:${input.idempotencyKey}` } }); if (existingKey) return ok(request, existingKey.response, reply); const result = await prisma.$transaction(async (tx) => { await lockDriver(tx, driver.id); if ((await missingConsents(tx, driver.id)).length) throw new ApiError('CONSENT_REQUIRED', 'Consent is required to start duty', 403); const active = await tx.dutySession.findFirst({ where: { driverId: driver.id, status: 'ACTIVE' } }); if (active) return { id: active.id, status: active.status, startedAt: active.startedAt, vehicleId: active.vehicleId, displayId: active.displayId, duplicate: true }; const device = input.installationId ? await tx.driverDevice.findFirst({ where: { driverId: driver.id, installationId: input.installationId, revokedAt: null } }) : null; const session = await tx.dutySession.create({ data: { driverId: driver.id, driverDeviceId: device?.id, vehicleId: eligibility.vehicleId, displayId: eligibility.displayId } }); return { id: session.id, status: session.status, startedAt: session.startedAt, vehicleId: session.vehicleId, displayId: session.displayId, duplicate: false }; }); await prisma.idempotencyKey.create({ data: { key: `duty-start:${driver.id}:${input.idempotencyKey}`, scope: 'DRIVER_DUTY_START', response: result, expiresAt: new Date(Date.now() + 24 * 60 * 60_000) } }); return ok(request, result, reply) })
app.post('/api/driver/duty-sessions/:sessionId/stop', async (request, reply) => { const auth = await requireAuth(request); const driver = await driverFrom(auth); const { sessionId } = request.params as { sessionId: string }; const input = bodyOf(request, z.object({ reason: z.string().max(120).default('DRIVER_ENDED'), idempotencyKey: z.string().min(8).max(160) })); const session = await prisma.dutySession.findFirst({ where: { id: sessionId, driverId: driver.id } }); if (!session) throw notFound('Duty session not found'); if (session.status === 'ENDED') return ok(request, { id: session.id, status: session.status, endedAt: session.endedAt }, reply); const ended = await prisma.$transaction(async tx => { const row = await tx.dutySession.update({ where: { id: session.id }, data: { status: 'ENDED', endedAt: new Date(), endReason: input.reason } }); await accrueDuty(tx, row.id); return row }); return ok(request, { id: ended.id, status: ended.status, endedAt: ended.endedAt }, reply) })
app.get('/api/driver/duty-sessions/current', async (request, reply) => { const auth = await requireAuth(request); const driver = await driverFrom(auth); return ok(request, await prisma.dutySession.findFirst({ where: { driverId: driver.id, status: 'ACTIVE' }, orderBy: { startedAt: 'desc' } }), reply) })
app.get('/api/driver/duty-sessions', async (request, reply) => { const auth = await requireAuth(request); const driver = await driverFrom(auth); return ok(request, await prisma.dutySession.findMany({ where: { driverId: driver.id }, orderBy: { startedAt: 'desc' }, take: 100 }), reply) })
app.get('/api/driver/mobility/providers', async (request, reply) => {
  const auth = await requireAuth(request); const d = await driverFrom(auth)
  const rows = await prisma.mobilityIntegration.findMany({ where: { driverId: d.id } })
  return ok(request, MOBILITY_PROVIDERS.map((provider) => ({ provider, enabled: rows.find((row) => row.provider === provider)?.enabled ?? false, status: rows.find((row) => row.provider === provider)?.status ?? 'DISCONNECTED', approved: provider !== 'OORO_NATIVE' })), reply)
})
app.patch('/api/driver/mobility/providers/:provider', async (request, reply) => {
  const auth = await requireAuth(request); const d = await driverFrom(auth)
  const provider = String((request.params as { provider: string }).provider).toUpperCase()
  if (!MOBILITY_PROVIDERS.includes(provider as typeof MOBILITY_PROVIDERS[number]) || provider === 'OORO_NATIVE') throw new ApiError('UNSUPPORTED_MOBILITY_PROVIDER', 'This provider cannot be enabled from the Driver App', 422)
  const input = bodyOf(request, z.object({ enabled: z.boolean(), parserVersion: z.number().int().positive().optional() }))
  const row = await prisma.mobilityIntegration.upsert({ where: { driverId_provider: { driverId: d.id, provider } }, update: { enabled: input.enabled, status: input.enabled ? 'ENABLED' : 'DISCONNECTED', parserVersion: input.parserVersion }, create: { driverId: d.id, provider, enabled: input.enabled, status: input.enabled ? 'ENABLED' : 'DISCONNECTED', parserVersion: input.parserVersion } })
  await prisma.auditLog.create({ data: { actorId: auth.userId, actorRole: auth.role, action: input.enabled ? 'MOBILITY_PROVIDER_ENABLED' : 'MOBILITY_PROVIDER_DISABLED', entityType: 'MobilityIntegration', entityId: row.id, after: { provider, enabled: input.enabled, parserVersion: input.parserVersion }, requestId: request.id } })
  return ok(request, { provider: row.provider, enabled: row.enabled, status: row.status, parserVersion: row.parserVersion }, reply)
})
app.post('/api/fleet/inquiries', async (request, reply) => { const input = bodyOf(request, z.object({ name: z.string(), phone: z.string(), email: z.string().email().optional(), companyName: z.string().optional(), city: z.string().optional(), fleetSize: z.number().int().positive().optional(), vehicleTypes: z.array(z.string()).default([]), message: z.string().optional() })); return ok(request, await prisma.fleetInquiry.create({ data: input }), reply) })

app.get('/api/kyc/documents', async (request, reply) => { const auth = await requireAuth(request); const driver = await driverFrom(auth); return ok(request, await prisma.kycDocument.findMany({ where: { driverId: driver.id }, orderBy: { submittedAt: 'desc' } }), reply) })
app.get('/api/kyc/status', async (request, reply) => { const auth = await requireAuth(request); const driver = await driverFrom(auth); return ok(request, await prisma.kycDocument.groupBy({ by: ['status'], where: { driverId: driver.id }, _count: true }), reply) })

const vehicleSchema = z.object({ type: z.enum(['AUTO', 'CAB']), cabType: z.string().optional(), registrationNumber: z.string().min(3), manufacturer: z.string().min(1), model: z.string().min(1), year: z.number().int().optional(), fuelType: z.string().optional() })
app.post('/api/vehicles', async (request, reply) => { const auth = await requireAuth(request); const d = await driverFrom(auth); const input = bodyOf(request, vehicleSchema); return ok(request, await prisma.vehicle.create({ data: { driverId: d.id, ...input } }), reply) })
app.get('/api/vehicles', async (request, reply) => { const auth = await requireAuth(request); const d = await driverFrom(auth); return ok(request, await prisma.vehicle.findMany({ where: { driverId: d.id }, include: { displays: true } }), reply) })
app.get('/api/vehicles/:vehicleId', async (request, reply) => { const auth = await requireAuth(request); const d = await driverFrom(auth); const { vehicleId } = request.params as { vehicleId: string }; const v = await prisma.vehicle.findFirst({ where: { id: vehicleId, driverId: d.id }, include: { displays: true } }); if (!v) throw notFound('Vehicle not found'); return ok(request, v, reply) })
app.patch('/api/vehicles/:vehicleId', async (request, reply) => { const auth = await requireAuth(request); const d = await driverFrom(auth); const { vehicleId } = request.params as { vehicleId: string }; const v = await prisma.vehicle.findFirst({ where: { id: vehicleId, driverId: d.id } }); if (!v) throw notFound('Vehicle not found')
  const input = bodyOf(request, vehicleSchema.partial())
  // Advertisers, screens and play records know a verified vehicle by these.
  const locked = d.user.accountStatus === 'ACTIVE' || (await prisma.kycDocument.count({ where: { driverId: d.id, documentType: 'RC', status: 'VERIFIED' } })) > 0 || ['VERIFIED', 'ACTIVE'].includes(v.status) || await prisma.display.count({ where: { vehicleId } }) > 0
  if (locked && (['registrationNumber', 'type', 'cabType'] as const).some(field => input[field] !== undefined && input[field] !== v[field])) throw new ApiError('VEHICLE_IDENTITY_LOCKED', 'This vehicle is verified. Contact OORO support to change its registration or type.', 409)
  return ok(request, await prisma.vehicle.update({ where: { id: vehicleId }, data: input }), reply) })

app.get('/api/displays/:displayId/recovery-code', async (request, reply) => {
  const auth = await requirePermission(request, 'device:write')
  const { displayId } = z.object({ displayId: z.string().uuid() }).parse(request.params)
  reply.header('Cache-Control', 'no-store')
  const row = await prisma.displayRecoveryCode.findUnique({ where: { displayId } })
  if (!row) return ok(request, null, reply)
  if (row.revokedAt) return ok(request, { displayId, pairingCode: null, status: 'REVOKED', createdAt: row.createdAt, expiresAt: null }, reply)
  const code = decryptDisplayRecoveryCode(row.encryptedCode, config.documentStorageKey)
  await prisma.auditLog.create({ data: { actorId: auth.userId, actorRole: auth.role, action: 'SCREEN_RECOVERY_CODE_REVEALED', entityType: 'Display', entityId: displayId, after: { codeLast4: row.codeLast4 }, requestId: request.id } })
  return ok(request, { displayId, pairingCode: code, status: 'ACTIVE', createdAt: row.createdAt, expiresAt: null }, reply)
})
app.post('/api/displays/pairing-code', async (request, reply) => {
  reply.header('Cache-Control', 'no-store')
  const auth = await requirePermission(request, 'device:write'); const input = bodyOf(request, z.object({ displayId: z.string().uuid() }))
  const display = await prisma.display.findFirst({ where: { id: input.displayId } })

  if (!display) throw notFound('Display not found')
  const storedRecovery = await prisma.displayRecoveryCode.findUnique({ where: { displayId: display.id } })
  if (storedRecovery?.revokedAt) return ok(request, { displayId: display.id, pairingCode: null, codeLast4: storedRecovery.codeLast4, status: 'REVOKED', createdAt: storedRecovery.createdAt, expiresAt: null }, reply)
  const recovery = await getOrCreateDisplayRecoveryCode(display.id)
  const pairingStatus = pairingStateAfterAdminRecoveryRequest(display.pairingStatus)
  await prisma.display.update({ where: { id: display.id }, data: { pairingStatus, pairedAt: null } })
  await prisma.auditLog.create({ data: { actorId: auth.userId, actorRole: auth.role, action: 'SCREEN_RECOVERY_REQUESTED', entityType: 'Display', entityId: display.id, after: { pairingStatus, codeLast4: recovery.row.codeLast4 }, requestId: request.id } })
  if (recovery.created) await prisma.auditLog.create({ data: { actorId: auth.userId, actorRole: auth.role, action: 'SCREEN_RECOVERY_CODE_ISSUED', entityType: 'Display', entityId: display.id, after: { codeLast4: recovery.row.codeLast4 }, requestId: request.id } })
  await prisma.auditLog.create({ data: { actorId: auth.userId, actorRole: auth.role, action: 'SCREEN_RECOVERY_CODE_REVEALED', entityType: 'Display', entityId: display.id, after: { codeLast4: recovery.row.codeLast4 }, requestId: request.id } })
  return ok(request, { displayId: display.id, pairingCode: recovery.code, codeLast4: recovery.row.codeLast4, status: 'ACTIVE', createdAt: recovery.row.createdAt, expiresAt: null }, reply)
})
app.post('/api/displays/:displayId/recovery-code/rotate', async (request, reply) => {
  const auth = await requirePermission(request, 'device:write'); const { displayId } = request.params as { displayId: string }
  const display = await prisma.display.findUnique({ where: { id: displayId }, select: { id: true } }); if (!display) throw notFound('Display not found')
  const previous = await prisma.displayRecoveryCode.findUnique({ where: { displayId } }); const recovery = await getOrCreateDisplayRecoveryCode(displayId, true)
  await prisma.auditLog.create({ data: { actorId: auth.userId, actorRole: auth.role, action: 'SCREEN_RECOVERY_CODE_ROTATED', entityType: 'Display', entityId: displayId, before: previous ? { codeLast4: previous.codeLast4 } : undefined, after: { codeLast4: recovery.row.codeLast4 }, requestId: request.id } })
  return ok(request, { displayId, pairingCode: recovery.code, codeLast4: recovery.row.codeLast4, status: 'ACTIVE', createdAt: recovery.row.createdAt, expiresAt: null }, reply)
})
app.post('/api/displays/:displayId/recovery-code/revoke', async (request, reply) => {
  const auth = await requirePermission(request, 'device:write'); const { displayId } = request.params as { displayId: string }
  const row = await prisma.displayRecoveryCode.findUnique({ where: { displayId } }); if (!row || row.revokedAt) throw notFound('Active recovery code not found')
  const now = new Date(); await prisma.displayRecoveryCode.update({ where: { displayId }, data: { revokedAt: now } })
  await prisma.auditLog.create({ data: { actorId: auth.userId, actorRole: auth.role, action: 'SCREEN_RECOVERY_CODE_REVOKED', entityType: 'Display', entityId: displayId, before: { codeLast4: row.codeLast4 }, after: { revoked: true }, requestId: request.id } })
  return ok(request, { displayId, status: 'REVOKED', revokedAt: now }, reply)

})
/** A screen player code identifies the screen; this one only lets an approved driver claim it for their vehicle. */
app.post('/api/admin/displays/:displayId/driver-pairing-code', async (request, reply) => {
  reply.header('Cache-Control', 'no-store')
  const auth = await requirePermission(request, 'device:write')
  const { displayId } = request.params as { displayId: string }
  if (!z.string().uuid().safeParse(displayId).success) throw new ApiError('VALIDATION_ERROR', 'A valid screen ID is required', 422)
  const display = await prisma.display.findFirst({ where: { id: displayId, state: { not: 'DELETED' } }, select: { id: true, vehicleId: true } })
  if (!display) throw notFound('OORO screen not found')
  if (!display.vehicleId) throw new ApiError('SCREEN_NOT_ASSIGNED', 'Assign this screen to a vehicle before issuing a driver code.', 409)
  const pairingCode = generatePairingCode()
  const expiresAt = new Date(Date.now() + 10 * 60 * 1000)
  await prisma.$transaction(async (tx) => {
    await tx.displayPairingCode.updateMany({ where: { displayId, purpose: 'DRIVER', consumedAt: null, revokedAt: null }, data: { revokedAt: new Date() } })
    await tx.displayPairingCode.create({ data: { displayId, codeHash: hashSecret(pairingCode), codeLast4: pairingCode.slice(-4), purpose: 'DRIVER', expiresAt } })
    await tx.auditLog.create({ data: { actorId: auth.userId, actorRole: auth.role, action: 'DRIVER_PAIRING_CODE_ISSUED', entityType: 'Display', entityId: displayId, after: { expiresAt: expiresAt.toISOString() }, requestId: request.id } })
  })
  return ok(request, { displayId, pairingCode, expiresAt }, reply)
})
app.post('/api/displays/pair', async (request, reply) => {
  const auth = await requireAuth(request); const d = await driverFrom(auth)
  if (d.onboardingStatus !== 'APPROVED' || d.user.accountStatus !== 'ACTIVE') throw forbidden('Approved driver account required')
  const input = bodyOf(request, z.object({ pairingCode: z.string().trim().min(6).max(32), vehicleId: z.string().uuid(), ownershipType: z.string().optional() }))
  const v = await prisma.vehicle.findFirst({ where: { id: input.vehicleId, driverId: d.id, status: { in: ['VERIFIED', 'ACTIVE'] } } }); if (!v) throw notFound('Verified vehicle not found')
  const attempts = `driver-pair:${d.id}`
  const bucket = await prisma.pairingAttemptBucket.findUnique({ where: { key: hashSecret(attempts) } })
  if (bucket?.blockedUntil && bucket.blockedUntil > new Date()) throw new ApiError('RATE_LIMIT', 'Too many incorrect codes. Try again later.', 429)
  const p = await prisma.displayPairingCode.findFirst({ where: { codeHash: hashSecret(input.pairingCode.toUpperCase()), purpose: 'DRIVER', consumedAt: null, revokedAt: null, expiresAt: { gt: new Date() } }, include: { display: { select: { id: true, vehicleId: true, state: true, deviceTokenHash: true } } } })
  if (!p) { await recordPairingFailure(attempts); throw new ApiError('INVALID_PAIRING_CODE', 'Pairing code is invalid or expired', 400) }
  // Only the vehicle the administrator put the screen on may claim it.
  if (p.display.vehicleId !== v.id) throw forbidden('Display is assigned to another vehicle')
  const display = await prisma.$transaction(async (tx) => {
    const consumed = await tx.displayPairingCode.updateMany({ where: { id: p.id, consumedAt: null, revokedAt: null }, data: { consumedAt: new Date() } })
    if (consumed.count !== 1) throw new ApiError('INVALID_PAIRING_CODE', 'Pairing code is invalid or expired', 400)
    // A screen whose player is already paired keeps its state; only an unclaimed one waits for its player.
    const updated = await tx.display.update({ where: { id: p.displayId }, data: { vehicleId: v.id, ownershipType: input.ownershipType ?? v.type, ...(p.display.deviceTokenHash ? {} : { state: 'PAIRING' as const }) } })
    const grant = { driverId: d.id, vehicleId: v.id, displayId: updated.id }
    if (!(await tx.driverAccess.findFirst({ where: { ...grant, revokedAt: null } }))) await tx.driverAccess.create({ data: grant })
    await tx.auditLog.create({ data: { actorId: auth.userId, actorRole: auth.role, action: 'DISPLAY_PAIRED_BY_DRIVER', entityType: 'Display', entityId: updated.id, before: { vehicleId: p.display.vehicleId, state: p.display.state }, after: { vehicleId: v.id, state: updated.state, accessGranted: true }, requestId: request.id } })
    return updated
  })
  return ok(request, { displayId: display.id, vehicleId: v.id, state: display.state, pairedAt: new Date() }, reply)
})
app.get('/api/displays/:displayId/status', async (request, reply) => { const auth = await requireAuth(request); const { displayId } = request.params as { displayId: string }; const display = await prisma.display.findUnique({ where: { id: displayId }, include: { vehicle: true, heartbeats: { orderBy: { receivedAt: 'desc' }, take: 1 } } }); if (!display) throw notFound('Display not found'); if (display.vehicle && auth.driverId !== display.vehicle.driverId && !['ADMIN','SUPER_ADMIN','OPERATIONS'].includes(auth.role)) throw forbidden(); const hb = display.heartbeats[0]; const state = getDisplayConnectivity(hb?.receivedAt, new Date(), config.heartbeatOnlineSeconds, config.heartbeatDegradedSeconds); const connectivity = state === 'STALE' ? 'DEGRADED' : state; const { deviceTokenHash: _tokenHash, lastLatitude: _latitude, lastLongitude: _longitude, lastLocationAccuracy: _accuracy, lastLocationAt: _locationAt, ...safeDisplay } = display; const safeHeartbeat = hb ? { ...hb, ...(adminRoles.includes(auth.role) ? {} : { latitude: undefined, longitude: undefined, accuracyMeters: undefined, speedMps: undefined, headingDegrees: undefined, locationOccurredAt: undefined }) } : null; return ok(request, { ...asJson({ ...safeDisplay, ...(adminRoles.includes(auth.role) ? { lastLatitude: display.lastLatitude, lastLongitude: display.lastLongitude, lastLocationAccuracy: display.lastLocationAccuracy, lastLocationAt: display.lastLocationAt } : {}) }), connectivity, lastHeartbeat: safeHeartbeat ? asJson(safeHeartbeat) : null }, reply) })

app.post('/api/device/pair', async (request, reply) => {
  const input = bodyOf(request, z.object({ pairingCode: z.string().trim().min(6).max(32), deviceId: z.string().min(1).max(200), deviceName: z.string().optional(), manufacturer: z.string().optional(), model: z.string().optional(), androidVersion: z.string().optional(), appVersion: z.string().optional() }))
  const releaseAttempt = await reservePairingAttempt(visitorIp(request), input.deviceId)
  const submittedCodeHash = hashSecret(input.pairingCode.toUpperCase())
  const recovery = await prisma.displayRecoveryCode.findFirst({ where: { codeHash: submittedCodeHash, revokedAt: null }, select: { displayId: true } })
  const legacy = recovery ? null : await prisma.displayPairingCode.findFirst({ where: { codeHash: submittedCodeHash, purpose: 'SCREEN_PLAYER', consumedAt: null, revokedAt: null, expiresAt: { gt: new Date() } }, select: { id: true, displayId: true } })
  const displayId = recovery?.displayId ?? legacy?.displayId
  if (!displayId) throw new ApiError('INVALID_PAIRING_CODE', 'Pairing code is invalid or revoked', 400)
  await releaseAttempt()
  const token = recovery ? createHmac('sha256', config.documentStorageKey).update(JSON.stringify(['screen-recovery-v1', displayId, submittedCodeHash, input.deviceId])).digest('base64url') : randomSecret()
  const display = await prisma.$transaction(async tx => {
    if (recovery) { const stillActive = await tx.displayRecoveryCode.findFirst({ where: { displayId, codeHash: submittedCodeHash, revokedAt: null }, select: { id: true } }); if (!stillActive) throw new ApiError('INVALID_PAIRING_CODE', 'Pairing code is invalid or revoked', 400) }
    const owner = await tx.display.findUnique({ where: { deviceId: input.deviceId }, select: { id: true, state: true, pairingStatus: true, deviceTokenHash: true } })
    if (owner && owner.id !== displayId) {
      const safelyReleased = owner.state === 'DELETED' && owner.pairingStatus === 'UNPAIRED' && owner.deviceTokenHash === null
      // Admin removal can remain pending forever when the player has already
      // lost its credential and therefore cannot acknowledge UNPAIR. A valid,
      // display-bound recovery code is explicit authorization to repair this
      // screen. In that case, finalize only the prior Admin-requested removal,
      // revoke its stale credential, and preserve the old display/history row.
      const adminRemovalPending = Boolean(recovery) && owner.pairingStatus === 'REMOVAL_PENDING' && ['DISABLED', 'UNPAIRED'].includes(owner.state)
      if (!safelyReleased && !adminRemovalPending) throw new ApiError('DEVICE_ALREADY_PAIRED', 'This device is already registered to another screen', 409)
      await tx.display.update({ where: { id: owner.id }, data: { deviceId: 'deleted:' + owner.id + ':' + randomUUID(), deviceTokenHash: null, state: 'DELETED', pairingStatus: 'UNPAIRED', pairedAt: null } })
      await tx.displayCommand.updateMany({ where: { displayId: owner.id, commandType: 'UNPAIR', status: { in: DISPLAY_COMMAND_OPEN_STATES } }, data: { status: 'CANCELLED', error: 'SUPERSEDED_BY_SCREEN_RECOVERY' } })
      await endPairing(tx, owner.id, request.id)
      await tx.auditLog.create({ data: { actorRole: 'SCREEN_PLAYER', action: safelyReleased ? 'SCREEN_DEVICE_ID_RECLAIMED_FROM_DELETED_RECORD' : 'SCREEN_DEVICE_ID_RECLAIMED_AFTER_ADMIN_REMOVAL', entityType: 'Display', entityId: owner.id, before: { state: owner.state, pairingStatus: owner.pairingStatus, hadDeviceCredential: owner.deviceTokenHash !== null }, after: { state: 'DELETED', pairingStatus: 'UNPAIRED', credentialRevoked: owner.deviceTokenHash !== null, reassignedToDisplayId: displayId }, requestId: request.id } })
    }
    if (legacy) { const consumed = await tx.displayPairingCode.updateMany({ where: { id: legacy.id, consumedAt: null, revokedAt: null, expiresAt: { gt: new Date() } }, data: { consumedAt: new Date() } }); if (consumed.count !== 1) throw new ApiError('INVALID_PAIRING_CODE', 'Pairing code is invalid or revoked', 400) }
    await tx.displayCommand.updateMany({ where: { displayId, commandType: 'UNPAIR', status: { in: DISPLAY_COMMAND_OPEN_STATES } }, data: { status: 'CANCELLED', error: 'SUPERSEDED_BY_SCREEN_REPAIR' } })
    const updated = await tx.display.update({ where: { id: displayId }, data: { deviceId: input.deviceId, deviceTokenHash: hashSecret(token), deviceTokenExpiresAt: null, state: 'READY', pairingStatus: 'PAIRING_PENDING', pairedAt: null, appVersion: input.appVersion, manufacturer: input.manufacturer, model: input.model, androidVersion: input.androidVersion } })
    await tx.auditLog.create({ data: { actorRole: 'SCREEN_PLAYER', action: 'SCREEN_PLAYER_RECOVERY_ACCEPTED', entityType: 'Display', entityId: updated.id, after: { pairingStatus: updated.pairingStatus, appVersion: input.appVersion }, requestId: request.id } })
    return updated
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable })
  return ok(request, { success: true, pairingStatus: 'PAIRING_PENDING', deviceToken: token, screenId: display.id, displayId: display.id, workspaceId: 'default', deviceName: display.name }, reply)
})

app.post('/api/device/rotate-credential', async (request, reply) => {
  const display = await authenticateDisplay(request)
  const token = randomSecret()
  const expiresAt = await prisma.$transaction(tx => issueDisplayRenewal(tx, display, hashSecret(request.headers.authorization!.replace(/^Bearer\s+/i, '')), hashSecret(token)))
  return ok(request, { deviceToken: token, expiresAt }, reply.header('cache-control', 'no-store'))
})
/** The screen's first call with a renewed credential, which puts it in force. */
app.get('/api/device/credential', async (request, reply) => {
  const display = await authenticateDisplay(request)
  return ok(request, { screenId: display.id, expiresAt: display.deviceTokenExpiresAt }, reply)
})

app.post('/api/device/pairing-failed', async (request, reply) => {
  const display = await authenticateDisplay(request)
  const input = bodyOf(request, z.object({ failureStage: z.enum(['REVOCATION_MARKER', 'NETWORK_VALIDATION', 'API_REQUEST', 'CREDENTIAL_PERSISTENCE', 'AUTHORIZATION_RESET']), exceptionClass: z.string().regex(/^[A-Za-z][A-Za-z0-9]{0,79}$/).optional(), sqliteCode: z.number().int().min(0).max(255).optional() }))
  if (!['RECOVERY_REQUESTED', 'PAIRING_PENDING', 'PAIRING_FAILED'].includes(display.pairingStatus)) throw new ApiError('PAIRING_NOT_PENDING', 'No screen recovery is pending', 409)
  const updated = await prisma.display.update({ where: { id: display.id }, data: { pairingStatus: 'PAIRING_FAILED', pairedAt: null } })
  await prisma.auditLog.create({ data: { actorRole: 'SCREEN_PLAYER', action: 'SCREEN_PLAYER_RECOVERY_FAILED', entityType: 'Display', entityId: display.id, after: { pairingStatus: updated.pairingStatus, failureStage: input.failureStage, exceptionClass: input.exceptionClass, sqliteCode: input.sqliteCode }, requestId: request.id } })
  return ok(request, { displayId: display.id, pairingStatus: updated.pairingStatus }, reply)
})


app.post('/api/deviceos/enroll', async (request, reply) => {
  const input = bodyOf(request, z.object({
    pairingCode: z.string().trim().min(6).max(32).optional(),
    agentVersionName: z.string().trim().max(80).optional(),
    agentVersionCode: z.coerce.bigint().nonnegative().optional(),
    androidVersion: z.string().trim().max(80).optional(),
    manufacturer: z.string().trim().max(120).optional(),
    model: z.string().trim().max(120).optional(),
    capabilities: z.record(z.string(), z.unknown()).optional(),
  }))
  const now = new Date()
  const unifiedDisplay = request.headers.authorization ? await authenticateDisplay(request) : null
  if (unifiedDisplay && ['DISABLED', 'BLOCKED', 'UNPAIRED', 'DELETED'].includes(unifiedDisplay.state)) throw forbidden('This screen cannot enroll device management')
  const releaseAttempt = unifiedDisplay ? null : await reservePairingAttempt(visitorIp(request), `deviceos:${hashSecret(input.pairingCode ?? '')}`)
  const pairing = input.pairingCode ? await prisma.displayPairingCode.findFirst({ where: { codeHash: hashSecret(input.pairingCode!.toUpperCase()), purpose: 'DEVICEOS', consumedAt: null, revokedAt: null, expiresAt: { gt: now } }, select: { id: true, displayId: true } }) : null
  const recovery = !pairing && input.pairingCode ? await prisma.displayRecoveryCode.findFirst({ where: { codeHash: hashSecret(input.pairingCode.toUpperCase()), revokedAt: null }, select: { displayId: true } }) : null
  const displayId = unifiedDisplay?.id ?? pairing?.displayId ?? recovery?.displayId
  if (unifiedDisplay && (pairing || recovery) && displayId !== (pairing?.displayId ?? recovery?.displayId)) throw forbidden('Enrollment code belongs to another screen')

  if (!displayId) throw new ApiError('INVALID_PAIRING_CODE', 'Pairing code is invalid or expired', 400)
  const token = randomSecret()
  const credentialId = randomUUID()
  const managedDevice = await prisma.$transaction(async (tx) => {
    const [current] = await tx.$queryRaw<Array<{ deviceTokenHash: string | null; state: string }>>`SELECT "deviceTokenHash", state FROM "Display" WHERE id = ${displayId}::uuid FOR UPDATE`
    if (!current || ['DISABLED', 'BLOCKED', 'DELETED'].includes(current.state) || !pairing && current.state === 'UNPAIRED') throw forbidden('This screen cannot enroll device management')
    if (unifiedDisplay && current.deviceTokenHash !== unifiedDisplay.deviceTokenHash) throw unauthorized('Screen credential changed during enrollment')
    if (recovery && !await tx.displayRecoveryCode.findFirst({ where: { displayId, codeHash: hashSecret(input.pairingCode!.toUpperCase()), revokedAt: null } })) throw new ApiError('INVALID_PAIRING_CODE', 'Recovery code was revoked', 400)
    if (pairing) {
    const consumed = await tx.displayPairingCode.updateMany({ where: { id: pairing.id, purpose: 'DEVICEOS', consumedAt: null, revokedAt: null, expiresAt: { gt: now } }, data: { consumedAt: now } })
    if (consumed.count !== 1) throw new ApiError('PAIRING_CODE_ALREADY_USED', 'Pairing code is no longer available', 409)
    }
    const device = await tx.managedDevice.upsert({
      where: { displayId: displayId },
      create: { displayId: displayId, ...(unifiedDisplay || recovery ? { agentPackageName: 'com.ooro.screenplayer' } : {}), enrollmentStatus: 'ENROLLED', agentVersionName: input.agentVersionName, agentVersionCode: input.agentVersionCode, androidVersion: input.androidVersion, manufacturer: input.manufacturer, model: input.model, capabilities: input.capabilities as any, lastSeenAt: now },
      update: { ...(unifiedDisplay || recovery ? { agentPackageName: 'com.ooro.screenplayer' } : {}), enrollmentStatus: 'ENROLLED', revokedAt: null, agentVersionName: input.agentVersionName, agentVersionCode: input.agentVersionCode, androidVersion: input.androidVersion, manufacturer: input.manufacturer, model: input.model, capabilities: input.capabilities as any, lastSeenAt: now, rowVersion: { increment: 1 } },
    })
    await tx.deviceOsCommand.updateMany({ where: { managedDeviceId: device.id, status: { in: [...DEVICEOS_OPEN_STATES, 'PENDING_USER_ACTION'] } }, data: { status: 'CANCELLED', errorCode: 'DEVICE_REENROLLED', errorMessage: 'Superseded by device enrollment' } })
    await tx.deviceCredential.updateMany({ where: { managedDeviceId: device.id, revokedAt: null }, data: { revokedAt: now } })
    await tx.deviceCredential.create({ data: { managedDeviceId: device.id, credentialId, tokenHash: hashSecret(token) } })
    await tx.deviceOsAuditEvent.create({ data: { managedDeviceId: device.id, action: 'DEVICE_ENROLLED', entityType: 'ManagedDevice', entityId: device.id, after: { displayId: device.displayId, agentVersionName: input.agentVersionName, agentVersionCode: input.agentVersionCode?.toString() } as any, requestId: request.id } })
    return device
  })
  if (releaseAttempt) await releaseAttempt()
  return ok(request, { managedDeviceId: managedDevice.id, displayId: managedDevice.displayId, credentialId, deviceToken: token, enrollmentStatus: managedDevice.enrollmentStatus }, reply)
})

app.get('/api/deviceos/state', async (request, reply) => {
  const device = await authenticateDeviceOs(request)
  const installerVerified = isInstallerCapabilityVerified(device.capabilities, { agentVersionCode: device.agentVersionCode, manufacturer: device.manufacturer, model: device.model })
  // A self-update changes the version that installer verification is bound to. An unverified device is offered
  // nothing to install, but may still confirm a player update it is already running.
  const targets = await prisma.deploymentTarget.findMany({ where: { managedDeviceId: device.id, campaign: { application: { allowed: true }, ...(installerVerified ? {} : { release: { packageName: 'com.ooro.screenplayer', versionCode: device.agentVersionCode ?? -1n } }) }, state: { in: installerVerified ? ['PENDING', 'ASSIGNED', 'DOWNLOADING', 'DOWNLOADED', 'VERIFIED', 'INSTALLING', 'PENDING_USER_ACTION', 'INSTALLED', 'HEALTH_CHECK', 'FAILED', 'RETRY_WAIT'] : ['INSTALLING', 'INSTALLED', 'HEALTH_CHECK'] } }, include: { campaign: { include: { application: { select: { id: true, packageName: true, displayName: true } }, release: { select: { id: true, packageName: true, versionCode: true, versionName: true, minSdk: true, targetSdk: true, sha256: true, certificateSha256: true, sizeBytes: true } } } } }, orderBy: { createdAt: 'asc' }, take: 20 })
const updateControls = await prisma.screenOsConfiguration.findUnique({ where: { displayId: device.displayId } })
  const delivered = (target: typeof targets[number]) => ['INSTALLED', 'HEALTH_CHECK'].includes(target.state)
    || target.state === 'INSTALLING' && target.campaign.release.packageName === 'com.ooro.screenplayer' && target.campaign.release.versionCode === device.agentVersionCode
  const deviceTargets = targets.filter(target => delivered(target) || !updateControls?.updatesPaused && (target.campaign.release.packageName !== 'com.ooro.screenplayer' || screenUpdateAllowed(updateControls, new Date()))).map((target) => ({
    id: target.id,
    state: target.state,
    attemptCount: target.attemptCount,
    nextAttemptAt: target.nextAttemptAt,
    campaign: {
      id: target.campaign.id,
      name: target.campaign.name,
      state: target.campaign.state,
      maintenanceWindowStart: target.campaign.release.packageName === 'com.ooro.screenplayer' && updateControls?.maintenanceWindowStart ? new Date(Math.max(updateControls.maintenanceWindowStart.getTime(), target.campaign.maintenanceWindowStart?.getTime() ?? 0)) : target.campaign.maintenanceWindowStart,
      maintenanceWindowEnd: target.campaign.release.packageName === 'com.ooro.screenplayer' && updateControls?.maintenanceWindowEnd ? new Date(Math.min(updateControls.maintenanceWindowEnd.getTime(), target.campaign.maintenanceWindowEnd?.getTime() ?? Infinity)) : target.campaign.maintenanceWindowEnd,
      application: target.campaign.application,
      release: target.campaign.release,
    },
  }))
  const installerEligible = hasDeviceOwnerInstallCapability(device.capabilities)
  return ok(request, asDeviceOsJson({ managedDeviceId: device.id, displayId: device.displayId, enrollmentStatus: device.enrollmentStatus, desiredStateVersion: device.desiredStateVersion, installerCapability: { eligible: installerEligible, verified: installerVerified, unavailableReason: !installerEligible ? 'DEVICE_OWNER_INSTALLER_REQUIRED' : !installerVerified ? 'STAGING_INSTALL_VERIFICATION_REQUIRED' : undefined }, targets: deviceTargets }), reply)
})

/** Closes timed-out commands, so their status never suggests they are still on the way. */
async function expireDeviceOsCommands(managedDeviceId: string, now: Date) {
  const expired = { managedDeviceId, expiresAt: { lte: now } }
  await prisma.deviceOsCommand.updateMany({ where: { ...expired, status: 'QUEUED' }, data: { status: 'FAILED', failedAt: now, errorCode: 'EXPIRED', errorMessage: 'Command expired before delivery' } })
  await prisma.deviceOsCommand.updateMany({ where: { ...expired, status: { in: DEVICEOS_OPEN_STATES } }, data: { status: 'FAILED', failedAt: now, errorCode: 'EXPIRED_UNACKNOWLEDGED', errorMessage: 'Command expired without a result from the device' } })
}

app.get('/api/deviceos/commands', async (request, reply) => {
  const device = await authenticateDeviceOs(request)
  const now = new Date()
  await expireDeviceOsCommands(device.id, now)
  // Offered on every poll until the device reports an outcome, so a lost response loses nothing.
  // The agent journals command ids and never repeats an action it already holds.
  const commands = await prisma.deviceOsCommand.findMany({ where: { managedDeviceId: device.id, status: { in: DEVICEOS_OPEN_STATES }, OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] }, orderBy: { createdAt: 'asc' }, take: 20 })
  const first = commands.filter((command) => command.status === 'QUEUED').map((command) => command.id)
  if (first.length) await prisma.deviceOsCommand.updateMany({ where: { id: { in: first }, status: 'QUEUED' }, data: { status: 'DELIVERED', deliveredAt: now } })
  return ok(request, asDeviceOsJson(commands.map((command) => ({ id: command.id, commandType: command.commandType, packageName: command.packageName, payload: command.payload, expiresAt: command.expiresAt }))), reply)
})

app.post('/api/deviceos/commands/:commandId/ack', async (request, reply) => {
  const device = await authenticateDeviceOs(request)
  const { commandId } = request.params as { commandId: string }
  const input = bodyOf(request, z.object({ status: z.enum(['RECEIVED', 'PROCESSING', 'SUCCEEDED', 'FAILED', 'PENDING_USER_ACTION', 'UNSUPPORTED']), errorCode: z.string().max(120).optional(), errorMessage: z.string().max(1000).optional(), metadata: z.record(z.string(), z.unknown()).optional() }))
  const command = await prisma.deviceOsCommand.findFirst({ where: { id: commandId, managedDeviceId: device.id } })
  if (!command) throw notFound('DeviceOS command not found')
  // A repeated or stale acknowledgement answers with the current command: refusing it would leave
  // the agent retrying it ahead of every later command.
  // PROCESSING asks to start the command, again if the first answer was lost. An expired one may not.
  if (input.status === 'PROCESSING' && DEVICEOS_OPEN_STATES.includes(command.status) && isCommandExpired(command.expiresAt)) throw new ApiError('COMMAND_EXPIRED', 'Command expired before it was started', 409)
  if (!deviceOsAckApplies(command, input.status)) return ok(request, asDeviceOsJson(command), reply)
  const updated = await prisma.$transaction(async (tx) => {
    const [row] = await tx.deviceOsCommand.updateManyAndReturn({ where: { id: command.id, status: command.status, ...(input.status === 'PROCESSING' ? { OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }] } : {}) }, data: { status: input.status, acknowledgedAt: new Date(), failedAt: input.status === 'FAILED' ? new Date() : null, errorCode: input.errorCode ?? null, errorMessage: input.errorMessage ?? null, payload: input.metadata ? { ...(command.payload as Record<string, unknown> | null ?? {}), result: input.metadata } as any : undefined } })
    if (!row) throw new ApiError('COMMAND_STATE_CONFLICT', 'Command changed while it was being acknowledged; retry', 409)
    await tx.deviceOsAuditEvent.create({ data: { managedDeviceId: device.id, action: 'DEVICE_COMMAND_ACKNOWLEDGED', entityType: 'DeviceOsCommand', entityId: command.id, after: { commandType: command.commandType, packageName: command.packageName, status: input.status } as any, requestId: request.id } })
    return row
  })
  return ok(request, asDeviceOsJson(updated), reply)
})

app.post('/api/deviceos/heartbeat', async (request, reply) => {
  const device = await authenticateDeviceOs(request)
  const input = bodyOf(request, z.object({
    requestId: deviceRequestId,
    agentVersionName: z.string().max(80).optional(),
    agentVersionCode: z.coerce.bigint().nonnegative().optional(),
    androidVersion: z.string().max(80).optional(),
    manufacturer: z.string().max(120).optional(),
    model: z.string().max(120).optional(),
    capabilities: z.record(z.string(), z.unknown()).optional(),
    inventory: z.array(z.object({ packageName: z.string().min(1).max(255), versionCode: z.coerce.bigint().nonnegative(), versionName: z.string().max(255).optional(), certificateSha256: z.string().regex(/^[a-f0-9]{64}$/i).optional(), installSource: z.string().max(80).optional(), metadata: z.record(z.string(), z.unknown()).optional() })).max(500).default([]),
    telemetry: z.record(z.string(), z.unknown()).optional(),
  }))
  const now = new Date()
  const updated = await prisma.$transaction(async (tx) => {
    const isNewRequest = await consumeDeviceRequest(tx, device.id, input.requestId, '/api/deviceos/heartbeat')
    if (!isNewRequest) return { replayed: true, device: { id: device.id, desiredStateVersion: device.desiredStateVersion } }
    const current = await tx.managedDevice.findUnique({ where: { id: device.id } })
    if (!current || current.revokedAt || current.enrollmentStatus === 'REVOKED') throw unauthorized('DeviceOS device is revoked')
    const identity = { agentVersionCode: input.agentVersionCode ?? current.agentVersionCode, manufacturer: input.manufacturer ?? current.manufacturer, model: input.model ?? current.model }
    const reportedCapabilities = { ...(input.capabilities ?? {}), telemetry: input.telemetry ?? {} }
    const result = await tx.managedDevice.update({ where: { id: device.id, rowVersion: current.rowVersion }, data: { lastSeenAt: now, agentVersionName: input.agentVersionName, agentVersionCode: input.agentVersionCode, androidVersion: input.androidVersion, manufacturer: input.manufacturer, model: input.model, capabilities: mergeReportedDeviceCapabilities(current.capabilities, reportedCapabilities, identity) as any, rowVersion: { increment: 1 } } })
    for (const item of input.inventory) {
      const app = await tx.managedApplication.findUnique({ where: { packageName: item.packageName }, select: { id: true, allowed: true, releases: { where: { approvalStatus: 'APPROVED' }, orderBy: { versionCode: 'desc' }, take: 1, select: { versionCode: true, certificateSha256: true } } } })
      const latestRelease = app?.releases[0]
      const isCompliant = Boolean(app?.allowed && latestRelease && item.versionCode >= latestRelease.versionCode && item.certificateSha256?.toLowerCase() === latestRelease.certificateSha256.toLowerCase())
      await tx.deviceApplicationInventory.upsert({ where: { managedDeviceId_packageName: { managedDeviceId: device.id, packageName: item.packageName } }, create: { managedDeviceId: device.id, applicationId: app?.id, packageName: item.packageName, versionCode: item.versionCode, versionName: item.versionName, certificateSha256: item.certificateSha256?.toLowerCase(), installSource: item.installSource, isCompliant, metadata: item.metadata as any }, update: { applicationId: app?.id, versionCode: item.versionCode, versionName: item.versionName, certificateSha256: item.certificateSha256?.toLowerCase(), installSource: item.installSource, isCompliant, metadata: item.metadata as any, lastSeenAt: now } })
    }
    await tx.deviceOsAuditEvent.create({ data: { managedDeviceId: device.id, action: 'DEVICE_HEARTBEAT', entityType: 'ManagedDevice', entityId: device.id, after: { inventoryCount: input.inventory.length, receivedAt: now.toISOString() } as any, requestId: request.id } })
    return { replayed: false, device: result }
  }).catch((error) => { if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2025') throw new ApiError('DEVICE_STATE_CONFLICT', 'Device state changed concurrently; retry heartbeat', 409); throw error })
  return ok(request, asDeviceOsJson({ accepted: true, replayed: updated.replayed, managedDeviceId: updated.device.id, desiredStateVersion: updated.device.desiredStateVersion, serverTime: now }), reply)
})

app.post('/api/deviceos/revoke', async (request, reply) => {
  const device = await authenticateDeviceOs(request)
  const now = new Date()
  await prisma.$transaction(async (tx) => {
    await tx.managedDevice.update({ where: { id: device.id }, data: { enrollmentStatus: 'REVOKED', revokedAt: now, rowVersion: { increment: 1 } } })
    await tx.deviceCredential.updateMany({ where: { managedDeviceId: device.id, revokedAt: null }, data: { revokedAt: now } })
    await tx.deviceOsAuditEvent.create({ data: { managedDeviceId: device.id, action: 'DEVICE_SELF_REVOCATION', entityType: 'ManagedDevice', entityId: device.id, requestId: request.id } })
  })
  return ok(request, { revoked: true }, reply)
})

app.post('/api/deviceos/rotate-credential', async (request, reply) => {
  const device = await authenticateDeviceOs(request)
  const input = bodyOf(request, z.object({ requestId: deviceRequestId }))
  const token = randomSecret()
  const now = new Date()
  const { credentialId, expiresAt } = await prisma.$transaction(async (tx) => {
    const isNewRequest = await consumeDeviceRequest(tx, device.id, input.requestId, '/api/deviceos/rotate-credential')
    if (!isNewRequest) throw new ApiError('DEVICE_REQUEST_REPLAYED', 'Credential rotation request was already processed', 409)
    const issued = await issueDeviceRenewal(tx, device.id, hashSecret(request.headers.authorization!.replace(/^Bearer\s+/i, '')), hashSecret(token), now)
    await tx.deviceOsAuditEvent.create({ data: { managedDeviceId: device.id, action: 'DEVICE_CREDENTIAL_ROTATED', entityType: 'DeviceCredential', entityId: issued.credentialId, after: { credentialId: issued.credentialId, initiatedBy: 'DEVICE', expiresAt: issued.expiresAt } as any, requestId: request.id } })
    return issued
  })
  return ok(request, { managedDeviceId: device.id, displayId: device.displayId, credentialId, deviceToken: token, rotatedAt: now, expiresAt }, reply.header('cache-control', 'no-store'))
})

app.get('/api/deviceos/storage', async (request, reply) => {
  if (config.deviceOsStorageMode === 's3') throw notFound('APK release not found')
  const query = request.query as { key?: string; expires?: string; signature?: string }
  const key = query.key ?? ''
  const expires = Number(query.expires)
  if (!key || !verifyLocalDownloadSignature(key, expires, query.signature ?? '')) throw forbidden('Signed APK URL is invalid or expired')
  const content = await deviceOsStorage().get(key).catch(() => null)
  if (!content) throw notFound('APK release not found')
  return sendDeviceOsApk(request, reply, content)
})

app.get('/api/admin/deviceos/devices', async (request, reply) => {
  await requireRoles(request, adminRoles)
  const devices = await prisma.managedDevice.findMany({ include: { display: { select: { id: true, name: true, deviceId: true, state: true, vehicle: { select: { registrationNumber: true, city: true } } } }, _count: { select: { inventory: true, deploymentTargets: true } } }, orderBy: { updatedAt: 'desc' } })
  return ok(request, asDeviceOsJson(devices), reply)
})

app.post('/api/admin/deviceos/displays/:displayId/enrollment-code', async (request, reply) => {
  const auth = await requireRoles(request, deviceOsWriteRoles)
  const { displayId } = request.params as { displayId: string }
  if (!z.string().uuid().safeParse(displayId).success) throw new ApiError('VALIDATION_ERROR', 'A valid screen ID is required', 422)
  const display = await prisma.display.findFirst({ where: { id: displayId, state: { not: 'DELETED' } }, select: { id: true, name: true } })
  if (!display) throw notFound('OORO screen not found')
  const pairingCode = generatePairingCode()
  const expiresAt = new Date(Date.now() + 10 * 60 * 1000)
  await prisma.$transaction(async (tx) => {
    await tx.displayPairingCode.create({ data: { displayId, codeHash: hashSecret(pairingCode), codeLast4: pairingCode.slice(-4), purpose: 'DEVICEOS', expiresAt } })
    await tx.auditLog.create({ data: { actorId: auth.userId, actorRole: auth.role, action: 'DEVICEOS_ENROLLMENT_CODE_ISSUED', entityType: 'Display', entityId: displayId, after: { expiresAt: expiresAt.toISOString() }, requestId: request.id } })
  })
  return ok(request, { displayId, displayName: display.name, pairingCode, expiresAt }, reply)
})

app.get('/api/admin/deviceos/devices/:managedDeviceId/inventory', async (request, reply) => {
  await requireRoles(request, adminRoles)
  const { managedDeviceId } = request.params as { managedDeviceId: string }
  const device = await prisma.managedDevice.findUnique({ where: { id: managedDeviceId }, select: { id: true } })
  if (!device) throw notFound('Managed DeviceOS device not found')
  const inventory = await prisma.deviceApplicationInventory.findMany({ where: { managedDeviceId }, include: { application: { select: { displayName: true, packageName: true } } }, orderBy: { packageName: 'asc' } })
  return ok(request, asDeviceOsJson(inventory), reply)
})

app.post('/api/admin/deviceos/devices/:managedDeviceId/installer-capability-verification', async (request, reply) => {
  const auth = await requireRoles(request, deviceOsWriteRoles)
  const { managedDeviceId } = request.params as { managedDeviceId: string }
  const input = bodyOf(request, z.object({ verified: z.boolean(), evidence: z.string().trim().min(20).max(2000) }))
  const device = await prisma.managedDevice.findUnique({ where: { id: managedDeviceId } })
  if (!device) throw notFound('Managed DeviceOS device not found')
  if (device.enrollmentStatus !== 'ENROLLED' || device.revokedAt) throw new ApiError('DEVICE_NOT_ENROLLED', 'Only an active enrolled device can be verified', 409)
  if (!device.lastSeenAt || Date.now() - device.lastSeenAt.getTime() > 15 * 60 * 1000) throw new ApiError('DEVICE_HEARTBEAT_STALE', 'A fresh device heartbeat is required before capability verification', 409)
  const fingerprint = installerCapabilityFingerprint(device.capabilities, { agentVersionCode: device.agentVersionCode, manufacturer: device.manufacturer, model: device.model })
  if (input.verified && !fingerprint) throw new ApiError('INSTALLER_CAPABILITY_UNAVAILABLE', 'The device does not currently report Device Owner silent-install eligibility', 409)
  const previous = (device.capabilities && typeof device.capabilities === 'object' && !Array.isArray(device.capabilities) ? device.capabilities : {}) as Record<string, unknown>
  const verification = input.verified ? { verified: true, fingerprint, evidence: input.evidence, verifiedAt: new Date().toISOString(), verifiedBy: auth.userId } : null
  const capabilities = { ...previous, installerCapabilityVerification: verification }
  const now = new Date()
  const updated = await prisma.$transaction(async tx => {
    const row = await tx.managedDevice.update({ where: { id: device.id, rowVersion: device.rowVersion }, data: { capabilities: capabilities as any, rowVersion: { increment: 1 } } })
    await tx.deviceOsAuditEvent.create({ data: { managedDeviceId: device.id, actorId: auth.userId, actorRole: auth.role, action: input.verified ? 'INSTALLER_CAPABILITY_VERIFIED' : 'INSTALLER_CAPABILITY_VERIFICATION_REVOKED', entityType: 'ManagedDevice', entityId: device.id, before: { verified: isInstallerCapabilityVerified(device.capabilities, { agentVersionCode: device.agentVersionCode, manufacturer: device.manufacturer, model: device.model }) } as any, after: { verified: input.verified, fingerprint, evidence: input.evidence, verifiedAt: input.verified ? now.toISOString() : null } as any, requestId: request.id } })
    return row
  })
  return ok(request, asDeviceOsJson(updated), reply)
})

app.get('/api/admin/deviceos/telemetry', async (request, reply) => {
  await requireRoles(request, adminRoles)
  const devices = await prisma.managedDevice.findMany({ select: { id: true, displayId: true, enrollmentStatus: true, lastSeenAt: true, capabilities: true, display: { select: { name: true, deviceId: true } } }, orderBy: { lastSeenAt: 'desc' } })
  return ok(request, asDeviceOsJson(devices.map((device) => ({ ...device, telemetry: (device.capabilities as Record<string, unknown> | null)?.telemetry ?? {} }))), reply)
})

app.get('/api/admin/deviceos/audit-logs', async (request, reply) => {
  await requireRoles(request, adminRoles)
  const query = request.query as { limit?: string }
  const limit = Math.min(Math.max(Number(query.limit ?? 200) || 200, 1), 500)
  const events = await prisma.deviceOsAuditEvent.findMany({ take: limit, orderBy: { createdAt: 'desc' }, include: { managedDevice: { select: { display: { select: { name: true, deviceId: true } } } }, campaign: { select: { name: true } } } })
  return ok(request, asDeviceOsJson(events), reply)
})

app.post('/api/admin/deviceos/devices/:managedDeviceId/revoke', async (request, reply) => {
  const auth = await requireRoles(request, deviceOsWriteRoles)
  const { managedDeviceId } = request.params as { managedDeviceId: string }
  const device = await prisma.managedDevice.findUnique({ where: { id: managedDeviceId } })
  if (!device) throw notFound('Managed DeviceOS device not found')
  const now = new Date()
  const updated = await prisma.$transaction(async (tx) => {
    const row = await tx.managedDevice.update({ where: { id: device.id }, data: { enrollmentStatus: 'REVOKED', revokedAt: now, rowVersion: { increment: 1 } } })
    await tx.deviceCredential.updateMany({ where: { managedDeviceId: device.id, revokedAt: null }, data: { revokedAt: now } })
    await tx.deviceOsAuditEvent.create({ data: { managedDeviceId: device.id, actorId: auth.userId, actorRole: auth.role, action: 'DEVICE_REVOKED', entityType: 'ManagedDevice', entityId: device.id, before: { enrollmentStatus: device.enrollmentStatus } as any, after: { enrollmentStatus: 'REVOKED' } as any, requestId: request.id } })
    return row
  })
  return ok(request, asDeviceOsJson(updated), reply)
})

app.post('/api/admin/deviceos/devices/:managedDeviceId/rotate-credential', async (request, reply) => {
  const auth = await requireRoles(request, deviceOsWriteRoles)
  const { managedDeviceId } = request.params as { managedDeviceId: string }
  const device = await prisma.managedDevice.findUnique({ where: { id: managedDeviceId } })
  if (!device) throw notFound('Managed DeviceOS device not found')
  if (device.revokedAt || device.enrollmentStatus === 'REVOKED') throw new ApiError('DEVICE_REVOKED', 'Revoked DeviceOS credentials cannot be rotated', 409)
  const token = randomSecret()
  const credentialId = randomUUID()
  const now = new Date()
  await prisma.$transaction(async (tx) => {
    await tx.deviceCredential.updateMany({ where: { managedDeviceId: device.id, revokedAt: null }, data: { revokedAt: now } })
    await tx.deviceCredential.create({ data: { managedDeviceId: device.id, credentialId, tokenHash: hashSecret(token) } })
    await tx.deviceOsAuditEvent.create({ data: { managedDeviceId: device.id, actorId: auth.userId, actorRole: auth.role, action: 'DEVICE_CREDENTIAL_ROTATED', entityType: 'DeviceCredential', entityId: credentialId, after: { credentialId } as any, requestId: request.id } })
  })
  return ok(request, { managedDeviceId: device.id, credentialId, deviceToken: token, rotatedAt: now }, reply)
})

app.post('/api/admin/deviceos/devices/:managedDeviceId/commands', async (request, reply) => {
  const auth = await requireRoles(request, deviceOsWriteRoles)
  const { managedDeviceId } = request.params as { managedDeviceId: string }
  const input = bodyOf(request, z.object({ commandType: z.enum(['RESTART_APP', 'UNINSTALL_APP']), packageName: z.string().regex(/^[a-zA-Z][a-zA-Z0-9_]*(?:\.[a-zA-Z0-9_]+)+$/), payload: z.record(z.string(), z.unknown()).optional() }))
  const device = await prisma.managedDevice.findUnique({ where: { id: managedDeviceId }, select: { id: true, enrollmentStatus: true, agentPackageName: true } })
  if (!device) throw notFound('Managed DeviceOS device not found')
  if (device.enrollmentStatus !== 'ENROLLED') throw new ApiError('DEVICE_NOT_ENROLLED', 'Commands require an enrolled device', 409)
  const application = await prisma.managedApplication.findUnique({ where: { packageName: input.packageName }, select: { packageName: true, critical: true, remoteUninstallAllowed: true } })
  if (!application) throw new ApiError('APPLICATION_NOT_REGISTERED', 'The package is not a registered managed application', 422)
  if (input.commandType === 'UNINSTALL_APP' && (application.critical || !application.remoteUninstallAllowed || input.packageName === device.agentPackageName || input.packageName === 'com.ooro.screenplayer')) throw new ApiError('UNINSTALL_NOT_ALLOWED', 'Only explicitly allowlisted noncritical applications may be remotely uninstalled', 422)
  const command = await prisma.$transaction(async (tx) => {
    // Asking again while the same command is still open returns that command: a double click or a
    // retried request must not run the action twice.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`deviceos-command:${managedDeviceId}`}))`
    const open = await tx.deviceOsCommand.findMany({ where: { managedDeviceId, commandType: input.commandType, packageName: input.packageName, status: { in: DEVICEOS_OPEN_STATES }, expiresAt: { gt: new Date() } } })
    const same = open.find((row) => {
      const payload = { ...(row.payload as Record<string, unknown> | null) }
      delete payload.result
      return sameIdempotentCommand({ commandType: row.commandType, payload }, { commandType: input.commandType, payload: input.payload ?? {} })
    })
    if (same) return same
    const created = await tx.deviceOsCommand.create({ data: { managedDeviceId, commandType: input.commandType, packageName: input.packageName, payload: input.payload as any, expiresAt: new Date(Date.now() + DEVICEOS_COMMAND_TTL_MS) } })
    await tx.deviceOsAuditEvent.create({ data: { managedDeviceId, actorId: auth.userId, actorRole: auth.role, action: 'DEVICE_COMMAND_QUEUED', entityType: 'DeviceOsCommand', entityId: created.id, after: { commandType: input.commandType, packageName: input.packageName } as any, requestId: request.id } })
    return created
  })
  return ok(request, asDeviceOsJson(command), reply)
})

app.get('/api/admin/deviceos/devices/:managedDeviceId/commands', async (request, reply) => {
  await requireRoles(request, adminRoles)
  const { managedDeviceId } = request.params as { managedDeviceId: string }
  await expireDeviceOsCommands(managedDeviceId, new Date())
  return ok(request, asDeviceOsJson(await prisma.deviceOsCommand.findMany({ where: { managedDeviceId }, orderBy: { createdAt: 'desc' }, take: 100 })), reply)
})

app.get('/api/admin/deviceos/applications', async (request, reply) => {
  await requireRoles(request, adminRoles)
  return ok(request, asDeviceOsJson(await prisma.managedApplication.findMany({ include: { _count: { select: { releases: true, inventory: true } } }, orderBy: { updatedAt: 'desc' } })), reply)
})

app.post('/api/admin/deviceos/applications', async (request, reply) => {
  const auth = await requireRoles(request, deviceOsReleaseRoles)
  const input = bodyOf(request, z.object({ packageName: z.string().regex(/^[a-zA-Z][a-zA-Z0-9_]*(?:\.[a-zA-Z0-9_]+)+$/), displayName: z.string().trim().min(1).max(160), critical: z.boolean().optional(), remoteUninstallAllowed: z.boolean().optional() }))
  let application
  try {
    application = await prisma.managedApplication.create({ data: input })
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') throw new ApiError('APPLICATION_ALREADY_REGISTERED', 'An application with this package name is already registered', 409)
    throw error
  }
  await prisma.deviceOsAuditEvent.create({ data: { actorId: auth.userId, actorRole: auth.role, action: 'APPLICATION_REGISTERED', entityType: 'ManagedApplication', entityId: application.id, after: input as any, requestId: request.id } })
  return ok(request, application, reply)
})

app.post('/api/admin/deviceos/applications/:applicationId/allowlist', async (request, reply) => {
  const auth = await requireRoles(request, deviceOsReleaseRoles)
  const { applicationId } = request.params as { applicationId: string }
  const input = bodyOf(request, z.object({ allowed: z.boolean() }))
  const application = await prisma.managedApplication.findUnique({ where: { id: applicationId } })
  if (!application) throw notFound('Managed application not found')
  if (application.allowed === input.allowed) return ok(request, application, reply)
  const updated = await prisma.$transaction(async (tx) => {
    const next = await tx.managedApplication.update({ where: { id: applicationId }, data: { allowed: input.allowed } })
    await tx.deviceOsAuditEvent.create({ data: { actorId: auth.userId, actorRole: auth.role, action: input.allowed ? 'APPLICATION_ALLOWLISTED' : 'APPLICATION_BLOCKED', entityType: 'ManagedApplication', entityId: applicationId, before: { allowed: application.allowed } as any, after: { allowed: input.allowed } as any, requestId: request.id } })
    return next
  })
  return ok(request, updated, reply)
})

app.get('/api/admin/deviceos/applications/:applicationId/releases', async (request, reply) => {
  await requireRoles(request, adminRoles)
  const { applicationId } = request.params as { applicationId: string }
  const releases = await prisma.applicationRelease.findMany({ where: { applicationId }, orderBy: { createdAt: 'desc' } })
  return ok(request, asDeviceOsJson(releases), reply)
})

app.post('/api/admin/deviceos/applications/:applicationId/releases', { bodyLimit: deviceOsUploadBodyLimit }, async (request, reply) => {
  const auth = await requireRoles(request, deviceOsReleaseRoles)
  const { applicationId } = request.params as { applicationId: string }
  const application = await prisma.managedApplication.findUnique({ where: { id: applicationId } })
  if (!application) throw notFound('Managed application not found')
  const input = bodyOf(request, z.object({ apkBase64: z.string().min(1), metadata: z.record(z.string(), z.unknown()).optional() }))
  const content = decodeApkBase64(input.apkBase64)
  const metadata = await inspectApk(content)
  if (metadata.packageName !== application.packageName) throw new ApiError('APK_PACKAGE_MISMATCH', `APK package ${metadata.packageName} does not match registered application ${application.packageName}`, 422)
  const duplicate = await prisma.applicationRelease.findFirst({ where: { applicationId, versionCode: metadata.versionCode, sha256: metadata.sha256 } })
  if (duplicate) return ok(request, { duplicate: true, release: asDeviceOsJson(duplicate) }, reply)
  const previousRelease = await prisma.applicationRelease.findFirst({ where: { applicationId }, orderBy: { createdAt: 'desc' }, select: { certificateSha256: true } })
  const rotating = Boolean(previousRelease && previousRelease.certificateSha256.toLowerCase() !== metadata.certificateSha256)
  assertSigningCertificateContinuity(previousRelease?.certificateSha256, metadata.certificateSha256, { lineage: rotating ? await inspectSigningLineage(content) : [], approved: config.deviceOsRotationCertificates })
  const storageKey = `deviceos/${applicationId}/${metadata.versionCode.toString()}-${metadata.sha256}.apk`
  try { await deviceOsStorage().put(storageKey, content) } catch (error) { throw new ApiError('APK_STORAGE_UNAVAILABLE', error instanceof Error && error.message === 'DEVICEOS_S3_NOT_CONFIGURED' ? 'Private DeviceOS storage is not configured' : 'APK could not be stored', 503) }
  let releaseCreated = false
  try {
    const release = await prisma.applicationRelease.create({ data: { applicationId, packageName: metadata.packageName, versionCode: metadata.versionCode, versionName: metadata.versionName, minSdk: metadata.minSdk, targetSdk: metadata.targetSdk, sha256: metadata.sha256, certificateSha256: metadata.certificateSha256, storageKey, sizeBytes: metadata.sizeBytes, metadata: { ...(input.metadata ?? {}), label: metadata.label } as any } })
    releaseCreated = true
    await prisma.deviceOsAuditEvent.create({ data: { actorId: auth.userId, actorRole: auth.role, action: 'RELEASE_REGISTERED', entityType: 'ApplicationRelease', entityId: release.id, after: { applicationId, packageName: metadata.packageName, versionCode: metadata.versionCode.toString(), sha256: metadata.sha256, certificateSha256: metadata.certificateSha256 } as any, requestId: request.id } })
    return ok(request, asDeviceOsJson(release), reply)
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      const existing = await prisma.applicationRelease.findFirst({ where: { applicationId, versionCode: metadata.versionCode, sha256: metadata.sha256 } })
      if (existing) return ok(request, { duplicate: true, release: asDeviceOsJson(existing) }, reply)
      throw new ApiError('DUPLICATE_RELEASE', 'An identical immutable release already exists', 409)
    }
    if (!releaseCreated) await deviceOsStorage().delete(storageKey).catch(() => undefined)
    throw error
  }
})

app.post('/api/admin/deviceos/releases/:releaseId/approve', async (request, reply) => {
  const auth = await requireRoles(request, deviceOsReleaseRoles)
  const { releaseId } = request.params as { releaseId: string }
  const release = await prisma.applicationRelease.findUnique({ where: { id: releaseId } })
  if (!release) throw notFound('Application release not found')
  if (release.approvalStatus === 'APPROVED') return ok(request, asDeviceOsJson(release), reply)
  if (release.approvalStatus !== 'DRAFT') throw new ApiError('RELEASE_NOT_APPROVABLE', `Release is ${release.approvalStatus}`, 409)
  const approved = await prisma.applicationRelease.update({ where: { id: release.id }, data: { approvalStatus: 'APPROVED', approvedBy: auth.userId, approvedAt: new Date() } })
  await prisma.deviceOsAuditEvent.create({ data: { actorId: auth.userId, actorRole: auth.role, action: 'RELEASE_APPROVED', entityType: 'ApplicationRelease', entityId: release.id, before: { approvalStatus: release.approvalStatus } as any, after: { approvalStatus: approved.approvalStatus, approvedBy: auth.userId } as any, requestId: request.id } })
  return ok(request, asDeviceOsJson(approved), reply)
})

app.get('/api/deviceos/releases/:releaseId/download', async (request, reply) => {
  const device = await authenticateDeviceOs(request)
  const { releaseId } = request.params as { releaseId: string }
  const target = await prisma.deploymentTarget.findFirst({ where: { managedDeviceId: device.id, campaign: { releaseId, state: { in: ['ACTIVE', 'PAUSED'] }, application: { allowed: true } }, state: { in: ['ASSIGNED', 'DOWNLOADING', 'RETRY_WAIT'] } }, include: { campaign: { include: { release: true } } } })
  if (!target || target.campaign.release.approvalStatus !== 'APPROVED') throw forbidden('Release is not assigned to this device')
  const updateControls = await prisma.screenOsConfiguration.findUnique({ where: { displayId: device.displayId } })
  if (updateControls?.updatesPaused || (target.campaign.release.packageName === 'com.ooro.screenplayer' && !screenUpdateAllowed(updateControls, new Date()))) throw new ApiError('DEVICE_UPDATES_DEFERRED', 'Device updates are paused or outside its maintenance window', 409)
  if (target.campaign.release.packageName === 'com.ooro.screenplayer' && !isWithinMaintenanceWindow(new Date(), target.campaign.maintenanceWindowStart, target.campaign.maintenanceWindowEnd)) throw new ApiError('MAINTENANCE_WINDOW_CLOSED', 'Screen Player updates are outside the approved maintenance window', 409)
  const content = await deviceOsStorage().get(target.campaign.release.storageKey).catch(() => null)
  if (!content) throw notFound('APK release not found')
  return sendDeviceOsApk(request, reply, content, `${target.campaign.release.packageName}-${target.campaign.release.versionName}.apk`)
})

app.get('/api/deviceos/releases/:releaseId/download-url', async (request, reply) => {
  const device = await authenticateDeviceOs(request)
  const { releaseId } = request.params as { releaseId: string }
  const target = await prisma.deploymentTarget.findFirst({ where: { managedDeviceId: device.id, campaign: { releaseId, state: 'ACTIVE', application: { allowed: true } }, state: { in: ['ASSIGNED', 'DOWNLOADING', 'RETRY_WAIT'] } }, include: { campaign: { include: { release: true } } } })
  if (!target || target.campaign.release.approvalStatus !== 'APPROVED') throw forbidden('Release is not assigned to this device')
  const updateControls = await prisma.screenOsConfiguration.findUnique({ where: { displayId: device.displayId } })
  if (updateControls?.updatesPaused || (target.campaign.release.packageName === 'com.ooro.screenplayer' && !screenUpdateAllowed(updateControls, new Date()))) throw new ApiError('DEVICE_UPDATES_DEFERRED', 'Device updates are paused or outside its maintenance window', 409)
  if (target.campaign.release.packageName === 'com.ooro.screenplayer' && !isWithinMaintenanceWindow(new Date(), target.campaign.maintenanceWindowStart, target.campaign.maintenanceWindowEnd)) throw new ApiError('MAINTENANCE_WINDOW_CLOSED', 'Screen Player updates are outside the approved maintenance window', 409)
  const url = await deviceOsStorage().signedDownloadUrl(target.campaign.release.storageKey, 300)
  assertHttpsDownloadUrl(url)
  return ok(request, { url, expiresInSeconds: 300, releaseId }, reply)
})

app.post('/api/deviceos/targets/:targetId/events', async (request, reply) => {
  const device = await authenticateDeviceOs(request)
  const { targetId } = request.params as { targetId: string }
  const input = bodyOf(request, z.object({ state: z.string(), installerSessionId: z.string().max(120).optional(), bytesDownloaded: z.coerce.bigint().nonnegative().optional(), checksumVerified: z.boolean().optional(), installerStatus: z.string().max(120).optional(), installerMessage: z.string().max(1000).optional(), installedVersionCode: z.coerce.bigint().nonnegative().optional(), installedVersionName: z.string().max(255).optional(), installedCertificateSha256: z.string().regex(/^[a-f0-9]{64}$/i).optional(), healthStatus: z.string().max(80).optional(), errorCode: z.string().max(120).optional(), errorMessage: z.string().max(1000).optional(), idempotencyKey: z.string().min(8).max(200) }))
  const target = await prisma.deploymentTarget.findFirst({ where: { id: targetId, managedDeviceId: device.id }, include: { attempts: { orderBy: { attemptNumber: 'desc' }, take: 1 }, campaign: { include: { release: true } } } })
  if (!target) throw notFound('Deployment target not found')
  if (input.state === 'HEALTHY' && !isHealthyInstallationReportValid({ installedVersionCode: input.installedVersionCode, targetVersionCode: target.campaign.release.versionCode, installedCertificateSha256: input.installedCertificateSha256, releaseCertificateSha256: target.campaign.release.certificateSha256, healthStatus: input.healthStatus })) throw new ApiError('INVALID_HEALTH_REPORT', 'Healthy installation reports must include a compatible version and signing certificate', 422)
  const currentState = target.state
  const now = new Date()
  const updated = await prisma.$transaction(async (tx) => {
    const existingEvent = await tx.deviceOsAuditEvent.findFirst({ where: { managedDeviceId: device.id, idempotencyKey: input.idempotencyKey } })
    if (existingEvent) {
      const previousState = existingEvent.after && typeof existingEvent.after === 'object' && !Array.isArray(existingEvent.after) ? (existingEvent.after as Record<string, unknown>).reportedState : undefined
      validateDeviceOsEventTransition({ currentState, reportedState: input.state, campaignPaused: target.campaign.state === 'PAUSED', existingReportedState: previousState as string | undefined })
      return tx.deploymentTarget.findUniqueOrThrow({ where: { id: target.id } })
    }
    validateDeviceOsEventTransition({ currentState, reportedState: input.state, campaignPaused: target.campaign.state === 'PAUSED' })
    const retryLimit = 3
    const scheduleRetry = input.state === 'FAILED' && target.campaign.state === 'ACTIVE' && target.attemptCount < retryLimit - 1
    const persistedState = scheduleRetry ? 'RETRY_WAIT' : input.state
    const nextAttemptAt = scheduleRetry ? new Date(now.getTime() + retryDelayMs(target.attemptCount)) : undefined
    const row = await tx.deploymentTarget.updateMany({ where: { id: target.id, managedDeviceId: device.id, rowVersion: target.rowVersion }, data: { state: persistedState, rowVersion: { increment: 1 }, ...(scheduleRetry ? { attemptCount: { increment: 1 }, nextAttemptAt } : {}), ...(['HEALTHY', 'CANCELLED', 'QUARANTINED', 'FAILED'].includes(persistedState) ? { completedAt: now } : {}), lastErrorCode: input.errorCode, lastErrorMessage: input.errorMessage } })
    if (row.count !== 1) throw new ApiError('DEPLOYMENT_STATE_CONFLICT', 'Deployment target changed concurrently; retry the event', 409)
    const attempt = target.attempts[0]
    if (attempt) await tx.deploymentAttempt.update({ where: { id: attempt.id }, data: { state: input.state, installerSessionId: input.installerSessionId, bytesDownloaded: input.bytesDownloaded, checksumVerified: input.checksumVerified ?? attempt.checksumVerified, ...(input.state === 'DOWNLOADING' ? { startedAt: now } : {}), ...(['HEALTHY', 'FAILED', 'QUARANTINED', 'CANCELLED'].includes(input.state) ? { completedAt: now } : {}), errorCode: input.errorCode, errorMessage: input.errorMessage } })
    if (scheduleRetry && attempt) await tx.deploymentAttempt.create({ data: { targetId: target.id, managedDeviceId: device.id, attemptNumber: attempt.attemptNumber + 1, state: 'RETRY_WAIT', idempotencyKey: `${target.campaignId}:${device.id}:${attempt.attemptNumber + 1}` } })
    if (input.installerStatus || input.installedVersionCode != null || input.healthStatus) {
      if (!attempt) throw new ApiError('DEPLOYMENT_ATTEMPT_MISSING', 'Deployment attempt is missing', 409)
      await tx.installationResult.upsert({ where: { attemptId: attempt.id }, create: { attemptId: attempt.id, managedDeviceId: device.id, packageName: target.campaign.release.packageName, installedVersionCode: input.installedVersionCode, installedVersionName: input.installedVersionName, installerStatus: input.installerStatus ?? input.state, installerMessage: input.installerMessage, healthStatus: input.healthStatus, healthyAt: input.healthStatus === 'HEALTHY' ? now : undefined }, update: { installedVersionCode: input.installedVersionCode, installedVersionName: input.installedVersionName, installerStatus: input.installerStatus ?? input.state, installerMessage: input.installerMessage, healthStatus: input.healthStatus, healthyAt: input.healthStatus === 'HEALTHY' ? now : undefined, reportedAt: now } })
    }
    const [grouped, healthFailureCount] = await Promise.all([
      tx.deploymentTarget.groupBy({ by: ['state'], where: { campaignId: target.campaignId }, _count: { _all: true } }),
      tx.installationResult.count({ where: { healthStatus: 'FAILED', attempt: { target: { campaignId: target.campaignId } } } }),
    ])
    const snapshot = grouped.reduce((result, row) => {
      result.total += row._count._all
      if (row.state === 'HEALTHY') result.healthy += row._count._all
      if (row.state === 'FAILED') result.failed += row._count._all
      if (row.state === 'QUARANTINED') result.quarantined += row._count._all
      return result
    }, { total: 0, healthy: 0, failed: 0, quarantined: 0, healthFailures: healthFailureCount })
    const gate = campaignHealthGate(snapshot, { maxFailureRatePercent: target.campaign.maxFailureRatePercent, healthGate: target.campaign.healthGate as Record<string, unknown> | null })
    if (gate.pause && target.campaign.state === 'ACTIVE') {
      await tx.deploymentCampaign.update({ where: { id: target.campaignId }, data: { state: 'PAUSED', pausedAt: now, pauseReason: gate.reason } })
      await tx.deploymentTarget.updateMany({ where: { campaignId: target.campaignId, state: { in: ['PENDING', 'ASSIGNED', 'RETRY_WAIT'] } }, data: { state: 'PAUSED', rowVersion: { increment: 1 } } })
      await tx.managedDevice.updateMany({ where: { deploymentTargets: { some: { campaignId: target.campaignId } } }, data: { desiredStateVersion: { increment: 1 } } })
      await tx.deviceOsAuditEvent.create({ data: { managedDeviceId: device.id, campaignId: target.campaignId, action: 'DEPLOYMENT_HEALTH_GATE_PAUSED', entityType: 'DeploymentCampaign', entityId: target.campaignId, after: { reason: gate.reason, snapshot } as any, requestId: request.id } })
    }
    await tx.deviceOsAuditEvent.create({ data: { managedDeviceId: device.id, campaignId: target.campaignId, action: 'DEPLOYMENT_STATE_REPORTED', entityType: 'DeploymentTarget', entityId: target.id, idempotencyKey: input.idempotencyKey, after: { from: currentState, reportedState: input.state, persistedState, retryScheduled: scheduleRetry, installerStatus: input.installerStatus, errorCode: input.errorCode } as any, requestId: request.id } })
    return tx.deploymentTarget.findUniqueOrThrow({ where: { id: target.id } })
  })
  return ok(request, asDeviceOsJson(updated), reply)
})

app.post('/api/admin/deviceos/deployments', async (request, reply) => {
  const auth = await requireRoles(request, deviceOsDeploymentRoles)
  const input = bodyOf(request, z.object({
    name: z.string().trim().min(1).max(160),
    applicationId: z.string({ error: 'Application ID is required' }).uuid({ error: 'Application ID must be a valid UUID' }),
    releaseId: z.string({ error: 'Release ID is required' }).uuid({ error: 'Release ID must be a valid UUID' }),
    targetingMode: z.enum(deploymentTargetingModes),
    deviceIds: z.array(z.string().uuid({ error: 'Device ID must be a valid UUID' })).max(5000).optional(),
    groupId: z.string().uuid({ error: 'Group ID must be a valid UUID' }).optional(),
    city: z.string().trim().max(120).optional(),
    targetPercentage: z.number().int().min(1).max(100).optional(),
    maintenanceWindowStart: z.coerce.date().optional(),
    maintenanceWindowEnd: z.coerce.date().optional(),
    maxFailureRatePercent: z.number().int().min(0).max(100).optional(),
    healthGate: z.record(z.string(), z.unknown()).optional(),
    acknowledgeManualRecovery: z.boolean(),
  }))
  if (!input.acknowledgeManualRecovery) throw new ApiError('MANUAL_RECOVERY_ACK_REQUIRED', 'Automatic post-install rollback is unavailable. Review the same-signer higher-version operator recovery procedure and acknowledge it before scheduling this rollout.', 409)
  const headerKey = request.headers['idempotency-key']
  const idempotencyKey = typeof headerKey === 'string' ? headerKey.trim() : undefined
  if (idempotencyKey && (idempotencyKey.length < 8 || idempotencyKey.length > 200)) throw new ApiError('IDEMPOTENCY_KEY_INVALID', 'Idempotency-Key must be between 8 and 200 characters', 422)
  const result = await createDeviceOsCampaign(prisma, { ...input, idempotencyKey, createdBy: auth.userId })
  return ok(request, asDeviceOsJson({ ...result, recoveryPolicy: { automaticRollbackSupported: false, operatorRecovery: 'Pause rollout and deploy a separately approved same-signer higher-version recovery APK. Confirm installed version, signer, health and Screen Player continuity on the staging device first.' } }), reply)
})

app.get('/api/admin/deviceos/deployments', async (request, reply) => {
  await requireRoles(request, adminRoles)
  const campaigns = await prisma.deploymentCampaign.findMany({ include: { application: true, release: true, _count: { select: { targets: true } }, targets: { select: { state: true } } }, orderBy: { createdAt: 'desc' } })
  const summarized = campaigns.map(({ targets, ...campaign }) => ({ ...campaign, targetSummary: targets.reduce<Record<string, number>>((summary, target) => { summary[target.state] = (summary[target.state] ?? 0) + 1; return summary }, {}) }))
  return ok(request, asDeviceOsJson(summarized), reply)
})

app.get('/api/admin/deviceos/deployments/:campaignId', async (request, reply) => {
  await requireRoles(request, adminRoles)
  const { campaignId } = request.params as { campaignId: string }
  const campaign = await prisma.deploymentCampaign.findUnique({
    where: { id: campaignId },
    include: {
      application: true,
      release: true,
      targets: {
        include: {
          managedDevice: { include: { display: { select: { id: true, name: true, deviceId: true } } } },
          attempts: { include: { installationResult: true }, orderBy: { attemptNumber: 'desc' }, take: 1 },
        },
        orderBy: { createdAt: 'asc' },
      },
    },
  })
  if (!campaign) throw notFound('Deployment campaign not found')
  return ok(request, asDeviceOsJson(campaign), reply)
})

app.post('/api/admin/deviceos/deployments/:campaignId/pause', async (request, reply) => {
  const auth = await requireRoles(request, deviceOsDeploymentRoles)
  const { campaignId } = request.params as { campaignId: string }
  const input = bodyOf(request, z.object({ reason: z.string().trim().min(1).max(500) }))
  return ok(request, asDeviceOsJson(await pauseDeviceOsCampaign(prisma, campaignId, input.reason, auth.userId, auth.role)), reply)
})

app.post('/api/admin/deviceos/deployments/:campaignId/resume', async (request, reply) => {
  const auth = await requireRoles(request, deviceOsDeploymentRoles)
  const { campaignId } = request.params as { campaignId: string }
  return ok(request, asDeviceOsJson(await resumeDeviceOsCampaign(prisma, campaignId, auth.userId, auth.role)), reply)
})
app.post('/api/device/heartbeat', async (request, reply) => {
  const display = await authenticateDisplay(request)
  const coordinate = (value: number | undefined, min: number, max: number) => value === undefined ? undefined : Number.isFinite(value) && value >= min && value <= max ? value : undefined
  const input = bodyOf(request, z.object({ timestamp: z.coerce.date().optional(), appVersion: z.string().optional(), deviceVersion: z.string().optional(), androidVersion: z.string().optional(), manufacturer: z.string().optional(), model: z.string().optional(), storageFree: z.coerce.bigint().optional(), storageTotal: z.coerce.bigint().optional(), networkType: z.string().optional(), networkConnected: z.boolean().optional(), supportsLiveLayout: z.boolean().optional(), supportsSponsoredSlot: z.boolean().optional(), supportsDeliveryQuota: z.boolean().optional(), supportedCommands: z.array(z.string().max(40)).max(60).optional(), manifestVersion: z.number().int().optional(), activeLayout: z.enum(['FULLSCREEN_AD', 'FOUR_ZONE', 'AD_NAV_OFFER', 'SPLIT_50_25_25', 'THREE_ZONE_AD_SPONSOR_QR_V1', 'FULLSCREEN_SERVICE', 'SPECIAL_CAMPAIGN']).optional(), layoutContractVersion: z.number().int().positive().max(100).optional(), currentCampaignId: z.string().optional(), currentCreativeId: z.string().optional(), currentAssetId: z.string().optional(), playbackState: z.enum(['IDLE', 'LOADING', 'PLAYING', 'PAUSED', 'FAILED', 'READY', 'DEGRADED', 'OFFLINE_PLAYBACK']).optional(), screenState: z.string().optional(), playbackStartedAt: z.coerce.date().optional(), playbackPositionMs: z.number().finite().int().nonnegative().optional(), expectedDurationMs: z.number().finite().int().nonnegative().optional(), latitude: z.number().finite().optional(), longitude: z.number().finite().optional(), accuracyMeters: z.number().finite().nonnegative().optional(), speedMps: z.number().finite().nonnegative().optional(), headingDegrees: z.number().finite().optional(), locationOccurredAt: z.coerce.date().optional(), batteryLevel: z.number().int().min(0).max(100).optional(), chargingState: z.string().optional(), temperature: z.number().finite().optional(), widthPx: z.number().int().min(1).max(16384).optional(), heightPx: z.number().int().min(1).max(16384).optional(), densityDpi: z.number().int().min(1).max(2000).optional(), orientation: z.enum(['LANDSCAPE', 'PORTRAIT', 'landscape', 'portrait']).optional() }))
  const latitude = coordinate(input.latitude, -90, 90); const longitude = coordinate(input.longitude, -180, 180)
  const locationCandidate = { latitude, longitude, accuracyMeters: input.accuracyMeters, occurredAt: input.locationOccurredAt ?? input.timestamp ?? new Date() }
  const hasLocation = latitude !== undefined && longitude !== undefined && validDisplayLocation(locationCandidate)
  const occurredAt = input.timestamp ?? new Date(); const locationOccurredAt = hasLocation ? (input.locationOccurredAt ?? occurredAt) : undefined
  const previousLocation = await prisma.displayLocationEvent.findFirst({ where: { displayId: display.id }, orderBy: { occurredAt: 'desc' } })
  const movedEnough = hasLocation && shouldRecordDisplayLocation(previousLocation ? { latitude: previousLocation.latitude, longitude: previousLocation.longitude, accuracyMeters: previousLocation.accuracyMeters, occurredAt: previousLocation.occurredAt } : null, { latitude: latitude!, longitude: longitude!, accuracyMeters: input.accuracyMeters!, occurredAt: locationOccurredAt! })
  const { timestamp: _timestamp, latitude: _lat, longitude: _lng, accuracyMeters: _accuracy, speedMps: _speed, headingDegrees: _heading, locationOccurredAt: _locationAt, supportsLiveLayout, supportsSponsoredSlot, supportsDeliveryQuota, supportedCommands, ...heartbeat } = input
  const authenticatedHeartbeatAt = new Date()
  const nextPairingStatus = pairingStateAfterAuthenticatedHeartbeat(display.pairingStatus, display.state)
  const hb = await prisma.$transaction(async (tx) => {
    const row = await tx.displayHeartbeat.create({ data: { displayId: display.id, occurredAt, receivedAt: authenticatedHeartbeatAt, ...heartbeat, latitude, longitude, accuracyMeters: hasLocation ? input.accuracyMeters : undefined, speedMps: input.speedMps, headingDegrees: input.headingDegrees, locationOccurredAt } as any })
    if (hasLocation && movedEnough) await tx.displayLocationEvent.create({ data: { displayId: display.id, latitude: latitude!, longitude: longitude!, accuracyMeters: input.accuracyMeters!, speedMps: input.speedMps, headingDegrees: input.headingDegrees, occurredAt: locationOccurredAt! } })
    if (input.playbackState && ['PLAYING', 'FAILED'].includes(input.playbackState) && input.playbackState !== display.currentPlaybackState) {
      const playbackLocation = hasLocation ? { latitude, longitude, locationAccuracy: input.accuracyMeters, locationOccurredAt } : previousLocation ? { latitude: previousLocation.latitude, longitude: previousLocation.longitude, locationAccuracy: previousLocation.accuracyMeters, locationOccurredAt: previousLocation.occurredAt } : {}
      await tx.playbackEvent.create({ data: { eventId: randomSecret(16), displayId: display.id, campaignId: input.currentCampaignId, creativeId: input.currentCreativeId, assetId: input.currentAssetId, eventType: input.playbackState === 'PLAYING' ? 'PLAY_STARTED' : 'PLAY_FAILED', occurredAt: input.playbackStartedAt ?? occurredAt, position: input.playbackPositionMs, duration: input.expectedDurationMs, manifestVersion: input.manifestVersion, playerVersion: input.appVersion, errorCode: input.playbackState === 'FAILED' ? 'DEVICE_PLAYBACK_FAILED' : undefined, ...playbackLocation } as any })
    }
      await tx.display.update({ where: { id: display.id }, data: { tags: [...display.tags.filter(tag => tag !== 'cap:live-layout-v1'), ...(supportsLiveLayout === true ? ['cap:live-layout-v1'] : [])], supportedCommands: knownCommandTypes(supportedCommands), appVersion: input.appVersion, manifestVersion: input.manifestVersion, ...(supportsSponsoredSlot !== undefined ? { supportsSponsoredSlot } : {}), ...(supportsDeliveryQuota === true ? { supportsDeliveryQuota: true } : {}), state: ['DISABLED','BLOCKED','MAINTENANCE','UNPAIRED'].includes(display.state) ? display.state : input.screenState ?? input.playbackState ?? 'READY', pairingStatus: nextPairingStatus, pairedAt: nextPairingStatus === 'PAIRED' ? (display.pairedAt ?? authenticatedHeartbeatAt) : null, lastHeartbeatAt: authenticatedHeartbeatAt, ...(hasLocation ? { lastLatitude: latitude, lastLongitude: longitude, lastLocationAccuracy: input.accuracyMeters, lastLocationAt: locationOccurredAt } : {}), currentCampaignId: input.currentCampaignId, currentCreativeId: input.currentCreativeId, currentAssetId: input.currentAssetId, currentPlaybackState: input.playbackState, currentPlaybackStartedAt: input.playbackStartedAt, currentPlaybackPositionMs: input.playbackPositionMs, currentExpectedDurationMs: input.expectedDurationMs, ...(input.playbackState && input.playbackState !== 'PLAYING' ? { currentCampaignId: input.currentCampaignId ?? null, currentCreativeId: input.currentCreativeId ?? null, currentAssetId: input.currentAssetId ?? null, currentPlaybackStartedAt: input.playbackStartedAt ?? null, currentPlaybackPositionMs: input.playbackPositionMs ?? null, currentExpectedDurationMs: input.expectedDurationMs ?? null } : {}), manufacturer: input.manufacturer, model: input.model, androidVersion: input.androidVersion ?? input.deviceVersion, batteryLevel: input.batteryLevel, chargingState: input.chargingState, lastNetworkType: input.networkType } })
    return row
  })
  const latest = await buildDisplayManifest(display.id); if (!['UNPAIRED','DISABLED'].includes(display.state) && latest.manifest.version !== (input.manifestVersion ?? -1)) { try { await prisma.$transaction(async (tx) => { const pending = await tx.displayCommand.findFirst({ where: { displayId: display.id, commandType: { in: ['REFRESH_MANIFEST', 'SYNC_MANIFEST'] }, status: { in: DISPLAY_COMMAND_OPEN_STATES } }, select: { id: true } }); if (!pending) await tx.displayCommand.create({ data: { displayId: display.id, commandType: 'REFRESH_MANIFEST', payload: { manifestVersion: latest.manifest.version }, expiresAt: null } }); }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable }); } catch (error) { if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== 'P2034') throw error } }
  const commands = await prisma.displayCommand.findMany({ where: { displayId: display.id, status: 'QUEUED', OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }] }, orderBy: { createdAt: 'asc' }, take: 20, select: { id: true, commandType: true, payload: true, expiresAt: true } })
  return ok(request, { accepted: true, heartbeatId: hb.id, serverTime: new Date(), currentManifestVersion: latest.manifest.version, manifestUpdateAvailable: latest.manifest.version !== (input.manifestVersion ?? -1), commands: asJson(commands) }, reply)
})
app.get('/api/device/manifest', async (request, reply) => {
  const display = await authenticateDisplay(request)
  // A request may be routed to any API process. Use the shared PostgreSQL
  // clock, not process-local Date.now(), so adjacent responses have one time
  // authority even when container clocks differ slightly.
  const authenticatedServerTime = await readTrustedDatabaseTime(async () => {
    const [timeRow] = await prisma.$queryRaw<Array<{ serverTime: Date }>>(Prisma.sql`SELECT clock_timestamp() AS "serverTime"`)
    return timeRow?.serverTime
  })
  const serverInstanceId = trustedServerInstanceId()
  const { manifest, reasons } = await buildDisplayManifest(display.id, authenticatedServerTime)
  if (manifest.layoutDelivery) await recordIssuedLayout(display.id, manifest.layoutDelivery.assignmentId, manifest.version)
  reply.header('x-server-instance-id', serverInstanceId).header('cache-control', 'private, no-store')
  request.log.info({ requestId: request.id, displayId: display.id, serverInstanceId, authenticatedServerTime: authenticatedServerTime.toISOString(), generatedAt: manifest.generatedAt, reasons, itemCount: manifest.items.length, hasSponsoredItem: Boolean(manifest.sponsoredItem), hasCustomLayout: Boolean(manifest.layoutStudioContract) }, 'display manifest evaluated')
  return ok(request, { ...radiusManifest(display.tags, manifest), version: manifest.version, manifestId: manifest.manifestId, screenId: display.id, generatedAt: manifest.generatedAt, authenticatedServerTime: authenticatedServerTime.toISOString(), serverInstanceId, validUntil: manifest.expiresAt, deliveryReasons: reasons, layoutVersion: manifest.layoutVersion, sponsorSlot: manifest.sponsorSlot, timezone: 'Asia/Kolkata', layout: manifest.layout, ...(manifest.layoutDelivery ? { layoutDelivery: manifest.layoutDelivery } : {}), ...(manifest.layoutStudioContract ? { layoutStudioContract: manifest.layoutStudioContract } : {}), news: manifest.news, items: manifest.items, ...(manifest.sponsoredItem ? { sponsoredItem: manifest.sponsoredItem } : {}), sponsoredSlotDiagnostic: manifest.sponsoredSlotDiagnostic, widgets: manifest.widgets ?? [], technicianAccess: await technicianManifestAccess(display.id) }, reply)
})

app.get('/api/admin/displays/:displayId/manifest-debug', async (request, reply) => { await requireRoles(request, ['ADMIN', 'SUPER_ADMIN', 'OPERATIONS']); const { displayId } = request.params as { displayId: string }; const { manifest, reasons } = await buildDisplayManifest(displayId); return ok(request, { displayId, reasons, selected: manifest.items, manifestVersion: manifest.version }, reply) })
app.get('/api/device/commands', async (request, reply) => {
  const display = await authenticateDisplay(request)
  const now = new Date()
  // Most polls find nothing: answer those with one indexed read, so screens can poll often.
  if (!await prisma.displayCommand.findFirst({ where: { displayId: display.id, status: { in: DISPLAY_COMMAND_OPEN_STATES } }, select: { id: true } })) return ok(request, [], reply)
  await prisma.displayCommand.updateMany({
    where: { displayId: display.id, status: { in: DISPLAY_COMMAND_OPEN_STATES }, expiresAt: { lte: now } },
    data: { status: 'EXPIRED', failedAt: now, error: 'Command expired before acknowledgement' },
  })
  // Re-deliver after a lease timeout. The player persists command execution
  // results so duplicate delivery retries acknowledgement without repeating effects.
  const refreshLeaseExpiredAt = new Date(now.getTime() - DISPLAY_COMMAND_DELIVERY_LEASE_MS)
  await prisma.displayCommand.updateMany({
    where: {
      displayId: display.id,
      status: 'DELIVERED',
      deliveredAt: { lt: refreshLeaseExpiredAt },
      OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
    },
    data: { status: 'QUEUED', deliveredAt: null },
  })
  const commands = await prisma.displayCommand.findMany({
    where: { displayId: display.id, status: 'QUEUED', OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] },
    orderBy: { createdAt: 'asc' },
    take: 20,
  })
  // Work the screen started but never reported on is offered again too, keeping the progress already shown.
  const unreported = await prisma.displayCommand.updateManyAndReturn({
    where: { displayId: display.id, status: { in: ['RECEIVED', 'PROCESSING'] }, deliveredAt: { lt: refreshLeaseExpiredAt }, OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] },
    data: { deliveredAt: now },
  })
  if (!commands.length && !unreported.length) return ok(request, [], reply)
  // A concurrent poll or handover can revoke a command after selection.
  const deliveredAt = new Date()
  const claimed = await prisma.displayCommand.updateManyAndReturn({
    where: { displayId: display.id, id: { in: commands.map(c => c.id) }, status: 'QUEUED',
      OR: [{ expiresAt: null }, { expiresAt: { gt: deliveredAt } }] },
    data: { status: 'DELIVERED', deliveredAt },
  })
  return ok(request, asJson([...claimed, ...unreported].sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())), reply)
})
app.post('/api/device/commands/:commandId/ack', async (request, reply) => {
  const display = await authenticateDisplay(request)
  const { commandId } = request.params as { commandId: string }
  const input = bodyOf(request, z.object({ status: z.enum(['RECEIVED','PROCESSING','SUCCEEDED','FAILED','UNSUPPORTED']), receivedAt: z.coerce.date().optional(), startedAt: z.coerce.date().optional(), completedAt: z.coerce.date().optional(), errorCode: z.string().regex(/^[A-Z0-9_]{1,64}$/).optional().catch(undefined), errorMessage: z.string().optional(), result: z.unknown().optional() }))
  const command = await prisma.displayCommand.findFirst({ where: { id: commandId, displayId: display.id } })
  if (!command || !commandBelongsToDevice(command.displayId, display.id)) throw notFound('Command not found')
  const nextStatus = commandStatusFromDeviceAck(input.status)
  const late = outcomeAfterClose(command, nextStatus)
  if (!late && isCommandExpired(command.expiresAt, new Date()) && command.status !== 'ACKNOWLEDGED' && command.status !== 'FAILED') throw new ApiError('COMMAND_EXPIRED', 'Command expired before acknowledgement', 409)
  const closed = ['CANCELLED', 'EXPIRED'].includes(command.status)
  if (closed && !late) throw new ApiError('COMMAND_CLOSED', 'Command is closed', 409)
  if (isLateCommandProgress(command.status, nextStatus)) return ok(request, command, reply)
  if (!closed) assertCommandCanBeAcknowledged(command.status, nextStatus)

  if (command.status === nextStatus && ['ACKNOWLEDGED', 'FAILED'].includes(nextStatus)) return ok(request, command, reply)
  const updated = await prisma.$transaction(async (tx) => {
    const [acknowledged] = await tx.displayCommand.updateManyAndReturn({ where: { id: commandId, displayId: display.id, status: command.status,
      ...(late ? {} : { OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }] }) }, data: ['ACKNOWLEDGED', 'FAILED'].includes(nextStatus) ? { status: nextStatus, acknowledgedAt: new Date(), failedAt: nextStatus === 'FAILED' ? new Date() : null, error: safeCommandError(input.errorMessage) ?? null, errorCode: nextStatus === 'FAILED' ? input.errorCode ?? (input.status === 'UNSUPPORTED' ? 'UNSUPPORTED_COMMAND' : undefined) : undefined, result: nextStatus === 'ACKNOWLEDGED' ? commandResult(command.commandType, input.result) as Prisma.InputJsonObject | undefined : undefined } : { status: nextStatus, ...(nextStatus === 'PROCESSING' ? { startedAt: new Date() } : {}) } })
    if (!acknowledged) throw new ApiError('COMMAND_STATE_CONFLICT', 'Command changed before acknowledgement', 409)
    if (auditsCommandOutcome(command.commandType) && ['ACKNOWLEDGED', 'FAILED'].includes(nextStatus)) {
      const action = ['TEMPORARY_DIM', 'WINDOW_SCHEDULE'].includes(command.commandType) ? 'BRIGHTNESS' : 'DISPLAY_COMMAND'
      await tx.auditLog.create({ data: { actorId: null, actorRole: 'DEVICE', action: `${action}_${nextStatus}`, entityType: 'Display', entityId: display.id, after: { commandId, commandType: command.commandType, ...(closed ? { closedAs: command.status } : {}), ...(acknowledged.errorCode ? { errorCode: acknowledged.errorCode } : {}) }, requestId: request.id } })
    }
    if (command.commandType === 'UNPAIR' && input.status === 'SUCCEEDED') {
      const deleteAfterUnpair = Boolean(command.payload && typeof command.payload === 'object' && 'deleteAfterUnpair' in command.payload && command.payload.deleteAfterUnpair === true)
      await tx.display.update({ where: { id: display.id }, data: { deviceTokenHash: null, state: deleteAfterUnpair ? 'DELETED' : 'UNPAIRED', pairingStatus: 'UNPAIRED', pairedAt: null } })
      await endPairing(tx, display.id, request.id, commandId)
      await tx.auditLog.create({ data: { actorId: null, actorRole: 'DEVICE', action: deleteAfterUnpair ? 'DISPLAY_DELETED_AFTER_UNPAIR' : 'DISPLAY_UNPAIRED', entityType: 'Display', entityId: display.id, after: { commandId }, requestId: request.id } })
    }
    return acknowledged
  })
  return ok(request, updated, reply)
})
app.post('/api/device/unpair', async (request, reply) => { const display = await authenticateDisplay(request); await prisma.$transaction(async tx => { await tx.display.update({ where: { id: display.id }, data: { deviceTokenHash: null, state: 'UNPAIRED', pairingStatus: 'UNPAIRED', pairedAt: null } }); await endPairing(tx, display.id, request.id) }); return ok(request, { unpaired: true }, reply) })

const eventSchema = z.object({ eventId: z.string().min(4).max(160), provider: z.enum(MOBILITY_PROVIDERS), eventType: z.enum(MOBILITY_EVENT_TYPES), timestamp: z.coerce.date().optional(), occurredAt: z.coerce.date().optional(), confidence: z.number().min(0).max(1).default(1), source: z.string().max(80).optional(), sourcePackage: z.string().max(200).optional(), parserVersion: z.number().int().positive().optional(), dutySessionId: z.string().uuid().optional(), assignmentEpoch: z.string().uuid().optional() })
function processMobilityEvent(driver: any, event: z.infer<typeof eventSchema>, requestId: string, phoneNow: unknown) {
  // One transaction, one event at a time per driver: the ride, its session and its earning change together,
  // so a repeat, a race or a restart can neither earn twice nor record an event that changed nothing.
  return prisma.$transaction(async (db) => {
    await lockDriver(db, driver.id)
    if (event.provider !== 'OORO_NATIVE' && !isApprovedNotificationSource(event.provider, event.sourcePackage)) throw new ApiError('UNAPPROVED_MOBILITY_SOURCE', 'This notification source is not approved', 422)
    const integration = await db.mobilityIntegration.findUnique({ where: { driverId_provider: { driverId: driver.id, provider: event.provider } } })
    if (event.provider !== 'OORO_NATIVE' && !integration?.enabled) throw new ApiError('MOBILITY_PROVIDER_DISABLED', 'Enable this mobility provider before sending events', 409)
    if (!event.dutySessionId || !event.assignmentEpoch) throw new ApiError('LEGACY_ASSIGNMENT_UNKNOWN', 'The captured driver assignment is missing; this event remains quarantined', 409)
    const observedAt = event.occurredAt ?? event.timestamp ?? new Date()
    const correctedAt = new Date(observedAt.getTime() - onPhoneClock(0, phoneNow))
    const startedBy = new Date(correctedAt.getTime() + 60_000)
    const endedAfter = new Date(correctedAt.getTime() - 60_000)
    const [duty, shift] = await Promise.all([
      db.dutySession.findFirst({ where: { id: event.dutySessionId, driverId: driver.id, startedAt: { lte: startedBy }, OR: [{ endedAt: null }, { endedAt: { gte: endedAfter } }] }, select: { id: true } }),
      db.driverShift.findFirst({ where: { id: event.assignmentEpoch, driverId: driver.id, startedAt: { lte: correctedAt }, OR: [{ endedAt: null }, { endedAt: { gte: correctedAt } }] }, select: { id: true, vehicleId: true, displayId: true } }),
    ])
    if (!duty) throw new ApiError('STALE_DUTY_SESSION', 'The captured event is outside its recorded duty session', 409)
    if (!shift) throw new ApiError('STALE_ASSIGNMENT', 'The captured event is outside its recorded driver assignment', 409)
    return applyMobilityEvent(db, driver, event, requestId, shift)
  }, { maxWait: 10_000, timeout: 15_000 })
}
async function applyMobilityEvent(db: Prisma.TransactionClient, driver: any, event: z.infer<typeof eventSchema>, requestId: string, assignment: { id: string; vehicleId: string; displayId: string }) {
  const evidenceClass = classifyEvidence(event.eventType, event.confidence)
  const vehicle = await db.vehicle.findUnique({ where: { id: assignment.vehicleId } })
  const display = await db.display.findUnique({ where: { id: assignment.displayId } })
  const occurredAt = event.occurredAt ?? event.timestamp ?? new Date()
  const recorded = (await db.mobilityEvent.createManyAndReturn({ data: [{ eventId: event.eventId, driverId: driver.id, vehicleId: vehicle?.id, provider: event.provider, eventType: event.eventType, occurredAt, confidence: event.confidence, source: event.source, sourcePackage: event.sourcePackage, evidenceClass, diagnosticCode: evidenceClass === 'UNKNOWN' ? 'UNRECOGNIZED_EVENT' : undefined, parserVersion: event.parserVersion }], skipDuplicates: true }))[0]
  if (!recorded) {
    // Ids are unique across drivers. Only the driver's own event is a resend; anyone else's would be dropped unseen.
    const held = await db.mobilityEvent.findUnique({ where: { eventId: event.eventId }, select: { driverId: true } })
    if (held?.driverId !== driver.id) throw new ApiError('EVENT_ID_CONFLICT', 'This event id is already in use', 409)
    return { duplicate: true }
  }
  let candidate: any = await db.rideCandidate.findFirst({ where: { driverId: driver.id, provider: event.provider, state: { in: event.eventType === 'RIDE_ACCEPTED' || event.eventType === 'RIDE_REQUESTED' ? ['TO_PICKUP','DETECTED','CONVERTED'] : ['TO_PICKUP','DETECTED','CONVERTED','VERIFYING','ENDING'] }, ...(assignment ? { ride: { is: { shiftId: assignment.id } } } : {}) }, orderBy: { lastEventAt: 'desc' }, include: { ride: true } })
  let ride: any = candidate?.ride
  if (event.eventType === 'RIDE_ACCEPTED' || event.eventType === 'RIDE_REQUESTED') {
    if (!candidate) { candidate = await db.rideCandidate.create({ data: { driverId: driver.id, vehicleId: vehicle?.id, displayId: display?.id, provider: event.provider, source: event.source ?? 'MOBILITY', state: 'TO_PICKUP', lastEventAt: occurredAt } }); ride = await db.ride.create({ data: { candidateId: candidate.id, driverId: driver.id, vehicleId: vehicle?.id, displayId: display?.id, shiftId: assignment?.id, provider: event.provider, source: event.source ?? 'MOBILITY', state: 'RIDE_ACCEPTED' } }) } }
  if (!candidate || !ride) return { event: recorded, ignored: true }
  const next = stateForEvent(ride.state, event.eventType)
  if (next) {
    assertRideTransition(ride.state, next)
    if (next === 'ACTIVE_VERIFIED') { /* server verification occurs below */ }
    await db.rideEvent.create({ data: { eventId: `${event.eventId}:ride`, rideId: ride.id, candidateId: candidate.id, provider: event.provider, eventType: event.eventType, occurredAt, confidence: event.confidence, source: event.source } })
    await db.ride.update({ where: { id: ride.id }, data: { state: next === 'ACTIVE_VERIFIED' ? 'VERIFYING' : next, startedAt: undefined } })
    await db.rideCandidate.update({ where: { id: candidate.id }, data: { lastEventAt: occurredAt, state: next === 'ACTIVE_VERIFIED' ? 'VERIFYING' : next } })
    if (next === 'VERIFYING' || next === 'ACTIVE_VERIFIED') await verifyAndStartSession(db, ride.id, driver.id, requestId)
    if (next === 'ENDING') await finishRide(db, ride.id, requestId)
    if (next === 'CANCELLED') await cancelRide(db, ride.id, requestId)
  }
  await db.mobilityIntegration.upsert({ where: { driverId_provider: { driverId: driver.id, provider: event.provider } }, update: { enabled: true, lastEventAt: occurredAt, status: 'ACTIVE' }, create: { driverId: driver.id, provider: event.provider, enabled: true, lastEventAt: occurredAt, status: 'ACTIVE' } })
  return { event: recorded, rideId: ride.id, state: next ?? ride.state }
}
async function queueSessionCommand(db: Prisma.TransactionClient, displayId: string | null, commandType: 'START_SESSION' | 'STOP_SESSION', payload: Prisma.InputJsonObject) {
  if (!displayId) return
  const display = await db.display.findUnique({ where: { id: displayId }, select: { supportedCommands: true } })
  if (!display || !displaySupportsCommand(display.supportedCommands, commandType)) return
  await db.displayCommand.create({ data: { displayId, commandType, payload, expiresAt: new Date(Date.now() + 120_000) } })
}
async function verifyAndStartSession(db: Prisma.TransactionClient, rideId: string, driverId: string, requestId: string) {
  const ride = await db.ride.findUnique({ where: { id: rideId }, include: { events: true, locations: true, display: true } }); if (!ride || ride.state === 'CANCELLED') return
  const heartbeat = ride.displayId ? await db.displayHeartbeat.findFirst({ where: { displayId: ride.displayId }, orderBy: { occurredAt: 'desc' } }) : null
  const result = verifyRide({ source: ride.source, eventTypes: ride.events.map((e) => e.eventType), locationCount: ride.locations.length, displayOnline: !!heartbeat && (Date.now() - heartbeat.occurredAt.getTime()) < config.heartbeatDegradedSeconds * 1000, playbackConfirmed: false, cancellationConflict: ride.events.some((e) => e.eventType === 'RIDE_CANCELLED') })
  await db.rideVerification.upsert({ where: { rideId }, update: { score: result.score, status: result.status, reasons: result.reasons, verifiedAt: result.status === 'VERIFIED' ? new Date() : undefined }, create: { rideId, score: result.score, status: result.status, reasons: result.reasons, verifiedAt: result.status === 'VERIFIED' ? new Date() : undefined } })
  if (result.status !== 'VERIFIED' || ride.state === 'ACTIVE_VERIFIED') return
  await db.ride.update({ where: { id: rideId }, data: { state: 'ACTIVE_VERIFIED', verificationStatus: 'VERIFIED', startedAt: ride.startedAt ?? new Date() } })
  const session = await db.campaignSession.create({ data: { rideId, driverId, vehicleId: ride.vehicleId, displayId: ride.displayId, status: 'STARTING', startedAt: new Date() } })
  await queueSessionCommand(db, ride.displayId, 'START_SESSION', { rideId, campaignSessionId: session.id, issuedAt: new Date().toISOString(), requestId })
}
async function finishRide(db: Prisma.TransactionClient, rideId: string, requestId: string) {
  const ride = await db.ride.findUnique({ where: { id: rideId }, include: { campaignSessions: true } }); if (!ride || ride.completedAt) return
  await queueSessionCommand(db, ride.displayId, 'STOP_SESSION', { rideId, requestId })
  await db.ride.update({ where: { id: rideId }, data: { state: 'COMPLETED', completedAt: new Date(), verificationStatus: ride.verificationStatus } })
  if (ride.campaignSessions[0]) await db.campaignSession.update({ where: { id: ride.campaignSessions[0].id }, data: { status: 'COMPLETED', endedAt: new Date() } })
  // Pay follows the driver's agreed plan; none of it waits on the screen except the advertising incentive.
  await accrueRide(db, rideId)
}
/** A cancelled ride is closed like a finished one, except that nothing is earned for it. */
async function cancelRide(db: Prisma.TransactionClient, rideId: string, requestId: string) {
  const ride = await db.ride.update({ where: { id: rideId }, data: { completedAt: new Date() }, include: { campaignSessions: true } })
  if (!ride.campaignSessions.length) return
  await queueSessionCommand(db, ride.displayId, 'STOP_SESSION', { rideId, requestId })
  await db.campaignSession.updateMany({ where: { rideId, endedAt: null }, data: { status: 'CANCELLED', endedAt: new Date() } })
}
/** Refusals that sending the same event again cannot change. Anything else fails the request, so the phone retries. */
const finalMobilityRefusals = new Set(['UNAPPROVED_MOBILITY_SOURCE', 'MOBILITY_PROVIDER_DISABLED', 'INVALID_RIDE_TRANSITION', 'EVENT_ID_CONFLICT', 'STALE_DUTY_SESSION', 'STALE_ASSIGNMENT', 'LEGACY_ASSIGNMENT_UNKNOWN'])
/** Whether an event uploaded with no duty active was captured while one was running. */
async function capturedOnDuty(driverId: string, event: z.infer<typeof eventSchema>, phoneNow: unknown) {
  // A clock too far out to correct proves nothing either way, so the event is kept.
  if (phoneClockBeyondCorrection(phoneNow)) return true
  const at = (event.occurredAt ?? event.timestamp ?? new Date()).getTime() - onPhoneClock(0, phoneNow)
  return Boolean(await prisma.dutySession.findFirst({ where: { driverId, startedAt: { lte: new Date(at + 60_000) }, endedAt: { gte: new Date(at - 60_000) } }, select: { id: true } }))
}
// Each event is answered on its own, in order. Apps in the field delete the whole batch on any success,
// so a request succeeds only when nothing in it is still waiting to be accepted.
app.post('/api/mobility/events', async (request, reply) => {
  const auth = await requireAuth(request)
  const driver = await driverFrom(auth)
  // Older clients delete their whole local batch after any 2xx reply and do not carry the captured
  // assignment. Fail the request itself so those binaries retain their queue until the Room upgrade
  // can quarantine ownerless rows; a per-event 200 rejection would make them silently discard it.
  if (request.headers['x-ooro-event-ownership'] !== 'snapshot-v1') {
    throw new ApiError('CLIENT_UPGRADE_REQUIRED', 'This app version cannot safely upload queued ride events', 409)
  }
  const input = bodyOf(request, z.object({ events: z.array(z.unknown()).min(1).max(50).optional(), event: z.unknown().optional() }))
  const events: unknown[] = input.events ?? (input.event ? [input.event] : [])
  if (!events.length) throw new ApiError('VALIDATION_ERROR', 'At least one event is required', 422)
  const activeDuty = await prisma.dutySession.findFirst({ where: { driverId: driver.id, status: 'ACTIVE' } })
  if ((await missingConsents(prisma, driver.id, ['DATA_PROCESSING'])).length) throw new ApiError('CONSENT_REQUIRED', 'Data processing consent is required', 403)
  const results: object[] = []
  let waitingForDuty = false
  for (const raw of events) {
    const eventId = typeof (raw as { eventId?: unknown } | null)?.eventId === 'string' ? (raw as { eventId: string }).eventId : null
    const refuse = (code: string, message: string) => results.push({ eventId, rejected: { code, message } })
    const parsed = eventSchema.safeParse(raw)
    if (!parsed.success) { refuse('VALIDATION_ERROR', parsed.error.issues.map((issue) => issue.message).join('; ')); continue }
    const event = parsed.data
    if (event.source === 'NOTIFICATION' && !activeDuty) {
      if (await capturedOnDuty(driver.id, event, request.headers['x-ooro-device-time'])) waitingForDuty = true
      else refuse('DUTY_SESSION_REQUIRED', 'Notification ride events require an active duty session')
      continue
    }
    try { results.push({ eventId, ...await processMobilityEvent(driver, event, request.id, request.headers['x-ooro-device-time']) }) }
    catch (error) {
      if (!(error instanceof ApiError) || !finalMobilityRefusals.has(error.code)) throw error
      refuse(error.code, error.message)
    }
  }
  if (activeDuty) await prisma.dutySession.update({ where: { id: activeDuty.id }, data: { lastEventAt: new Date() } })
  if (waitingForDuty) throw new ApiError('DUTY_SESSION_REQUIRED', 'Notification ride events require an active duty session', 409)
  return ok(request, results, reply)
})
// This app sends no sample ids, so one is derived from the fix itself: a retry then stores nothing twice.
function rideSampleId(point: { timestamp: Date; latitude: number; longitude: number }) {
  const hex = createHash('sha256').update(`${point.timestamp.getTime()}|${point.latitude}|${point.longitude}`).digest('hex')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`
}
app.post('/api/rides/:rideId/locations', async (request, reply) => { const auth = await requireAuth(request); const driver = await driverFrom(auth); const { rideId } = request.params as { rideId: string }; const ride = await prisma.ride.findFirst({ where: { id: rideId, driverId: driver.id } }); if (!ride) throw notFound('Ride not found'); if (ride.shiftId) throw forbidden("Use versioned ride sync"); if ((await missingConsents(prisma, driver.id)).length) throw new ApiError('CONSENT_REQUIRED', 'Consent is required to record location', 403); const since = new Date(onPhoneClock(+(await keepPointsSince(prisma, driver.id)), request.headers['x-ooro-device-time'])); const { points } = bodyOf(request, z.object({ points: z.array(z.object({ timestamp: z.coerce.date(), latitude: z.number().min(-90).max(90), longitude: z.number().min(-180).max(180), accuracy: z.number().nonnegative(), speed: z.number().nonnegative().optional(), bearing: z.number().optional() })).max(500) })); await prisma.rideLocation.createMany({ skipDuplicates: true, data: points.filter((p) => p.timestamp >= since).map((p) => ({ rideId, sampleId: rideSampleId(p), occurredAt: p.timestamp, latitude: p.latitude, longitude: p.longitude, accuracy: p.accuracy, speed: p.speed, bearing: p.bearing })) }); return ok(request, { accepted: points.length }, reply) })
app.post('/api/driver/duty-sessions/:sessionId/locations', async (request, reply) => { const auth = await requireAuth(request)
 const driver = await driverFrom(auth)
 const { sessionId } = request.params as { sessionId: string }
 const session = await prisma.dutySession.findFirst({ where: { id: sessionId, driverId: driver.id } })
 if (!session) throw notFound('Duty session not found')
 // While consent is missing nothing is taken, and the phone keeps what it holds.
 if ((await missingConsents(prisma, driver.id)).length) { await prisma.$transaction(async tx => { await tx.dutySession.updateMany({ where: { id: sessionId, status: 'ACTIVE' }, data: { status: 'ENDED', endedAt: new Date(), endReason: 'CONSENT_REQUIRED' } }); await accrueDuty(tx, sessionId) })
 throw new ApiError('CONSENT_REQUIRED', 'Consent is required to record location', 403) }
 const input = bodyOf(request, dutyUploadBody)
 const result = await storeDutyPoints(prisma, session, input.points, request.headers['x-ooro-device-time'])
 if (session.status === 'ACTIVE') await prisma.dutySession.update({ where: { id: session.id }, data: { lastLocationAt: new Date() } })
 return ok(request, result, reply) })
app.post('/api/device/proof-of-play', async (request, reply) => {
  const display = await authenticateDisplay(request)
  const input = bodyOf(request, z.object({ events: z.array(z.object({ eventId: z.string().optional(), proofId: z.string().optional(), slot: z.enum(['MAIN','SPONSORED','V3_SPONSOR']).optional(), rideId: z.string().uuid().transform(value => value.toLowerCase()).optional(), campaignSessionId: z.string().uuid().transform(value => value.toLowerCase()).optional(), campaignId: z.string().optional(), creativeId: z.string().optional(), assetId: z.string().optional(), deliveryGrantId: z.string().max(160).optional(), deliveryQuotaRevision: z.number().int().positive().optional(), scheduleItemId: z.string().optional(), playbackStartedAt: z.coerce.date().optional(), playbackEndedAt: z.coerce.date().optional(), startedAt: z.coerce.date().optional(), endedAt: z.coerce.date().optional(), expectedDuration: z.number().int().positive().optional(), actualDuration: z.number().int().nonnegative().optional(), manifestVersion: z.number().int().optional(), playerVersion: z.string().optional(), appVersion: z.string().optional(), playbackCompleted: z.boolean().optional(), success: z.boolean().optional(), timingVerified: z.boolean().default(true), failureReason: z.string().optional() })).min(1).max(100) }))

  const auditFault = process.env.OORO_INTEGRATION_TESTS === 'true' && /127\.0\.0\.1:55432\/ooro_audit/.test(process.env.DATABASE_URL ?? '') ? process.env.OORO_TEST_PROOF_FAULT : undefined
  if (auditFault === 'HTTP_500') throw new ApiError('TEST_INJECTED_PROOF_FAILURE', 'Test-only proof failure', 500)
  const partialLimit = auditFault?.match(/^PARTIAL:(\d+)$/)?.[1]
  const maxAccepted = partialLimit === undefined ? undefined : Number(partialLimit)
  let accepted = 0
  const acceptedEventIds: string[] = []
  // In a batch each proof is answered on its own, so one refused proof cannot hold back the rest.
  const rejected: Array<{ eventId: string; code: string }> = []
  // A backlog repeats the same campaigns and creatives, so each is looked up once per request.
  const looked = new Map<string, Promise<unknown>>()
  const once = <T>(key: string, load: () => Promise<T>) => (looked.get(key) ?? looked.set(key, load()).get(key)!) as Promise<T>
  const assignment = (campaignId: string) => once(`assignment:${campaignId}`, () => prisma.displayCampaignAssignment.findUnique({ where: { displayId_campaignId: { displayId: display.id, campaignId } }, select: { id: true, offlineQuotaRevision: true } }))
  const windows = (campaignId: string) => once(`windows:${campaignId}`, () => /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(campaignId)
    ? prisma.deliveryAuthorization.findMany({ where: { displayId: display.id, campaignId }, select: { validFrom: true, validUntil: true, campaignStartsAt: true, campaignEndsAt: true } }) : Promise.resolve([]))
  const ids = input.events.map(e => canonicalProofId(e.proofId, e.eventId)).filter((id): id is string => !!id && !id.includes('\0'))
  const stored = new Map<string, any>((await prisma.proofOfPlay.findMany({ where: { proofId: { in: ids } } })).map(item => [item.proofId, item]))
  // Proofs that were archived and removed are still on record: acknowledged, never stored again.
  const removed = new Set((await prisma.archivedProofKey.findMany({ where: { key: { in: ids.map(proofKey) } }, select: { key: true } })).map(row => row.key))
  // Written together after every proof has been judged; nothing is acknowledged before that commits.
  const fresh = new Map<string, { row: any; timed: boolean }>()
  const playback: any[] = []
  const conflict = () => new ApiError('PROOF_IDEMPOTENCY_CONFLICT', 'Proof could not be accepted because its identity conflicts with another event', 409)
  // A resend is the same proof only if everything the player reported matches what is held.
  const sameProof = (held: any, row: any, timed: boolean) => held.displayId === row.displayId &&
    ['campaignId', 'creativeId', 'scheduleItemId', 'assetId', 'rideId', 'campaignSessionId', 'manifestVersion', 'actualDuration'].every(key => held[key] === (row[key] ?? null)) &&
    ['slot', 'playbackCompleted', 'expectedDuration', 'timingVerified'].every(key => held[key] === row[key]) &&
    (!timed || +held.playbackStartedAt === +row.playbackStartedAt) && held.playbackEndedAt?.getTime() === row.playbackEndedAt?.getTime()
  // Where the screen was at each playback: one read for the batch, unless it spans too long to hold.
  const starts = input.events.map(e => +(e.playbackStartedAt ?? e.startedAt ?? new Date()))
  const from = new Date(Math.min(...starts) - 10 * 60_000), until = new Date(Math.max(...starts) + 2 * 60_000)
  const fixes = +until - +from <= 6 * 3_600_000 ? await prisma.displayLocationEvent.findMany({ where: { displayId: display.id, occurredAt: { gte: from, lte: until } }, orderBy: { occurredAt: 'desc' } }) : null
  const locationAt = async (at: Date) => {
    if (fixes) return nearestFix(fixes, at)
    const [before, after] = await Promise.all([
      prisma.displayLocationEvent.findFirst({ where: { displayId: display.id, occurredAt: { gte: new Date(+at - 10 * 60_000), lte: at } }, orderBy: { occurredAt: 'desc' } }),
      prisma.displayLocationEvent.findFirst({ where: { displayId: display.id, occurredAt: { gt: at, lte: new Date(+at + 2 * 60_000) } }, orderBy: { occurredAt: 'asc' } }),
    ])
    return nearestFix([before, after].filter(fix => fix !== null), at)
  }
  for (const e of input.events) {
    try {
    if (maxAccepted !== undefined && accepted >= maxAccepted) break
    const started = e.playbackStartedAt ?? e.startedAt ?? new Date()
    const ended = e.playbackEndedAt ?? e.endedAt
    const actual = e.actualDuration ?? (ended ? Math.max(0, Math.round((ended.getTime() - started.getTime()) / 1000)) : undefined)
    const expected = e.expectedDuration ?? actual ?? 1
    const succeeded = proofPlaybackCompleted(e.playbackCompleted, e.success, e.failureReason)
    const assetId = e.assetId
    const slot = e.slot ?? 'MAIN'
    let misplaced = false
    if (slot === 'V3_SPONSOR' && (!e.campaignId || !e.creativeId || !assetId || !e.scheduleItemId)) throw new ApiError('V3_SPONSOR_PROOF_IDENTITY_REQUIRED', 'V3 sponsor proof must identify its campaign, creative, asset, and scheduled manifest item', 422)
    const proofId = canonicalProofId(e.proofId, e.eventId)
    if (!proofId) throw new ApiError('PROOF_ID_REQUIRED', 'Proof identity is required', 422)
    if (removed.size && removed.has(proofKey(proofId))) { accepted += 1; acceptedEventIds.push(proofId); continue }
    // The batch is written in one statement, so a value the database would refuse is turned away here.
    if ([e.proofId, e.eventId, e.campaignId, e.creativeId, e.assetId, e.scheduleItemId, e.failureReason, e.playerVersion, e.appVersion].some(value => value?.includes('\0')) || [e.manifestVersion, expected, actual].some(value => value !== undefined && Math.abs(value) > 2_147_483_647)) throw new ApiError('PROOF_INVALID', 'Proof contains a value that cannot be stored', 422)
    if (!proofIdentityBelongsToDisplay(stored.get(proofId)?.displayId, display.id)) throw forbidden('Proof identity belongs to another display')
    if (e.rideId && !(await prisma.ride.findFirst({ where: { id: e.rideId, displayId: display.id }, select: { id: true } }))) throw notFound('Ride not found')
    if (e.campaignSessionId && !(await prisma.campaignSession.findFirst({ where: { id: e.campaignSessionId, displayId: display.id, rideId: e.rideId }, select: { id: true } }))) throw notFound('Session not found')
    if (e.campaignId && !(await assignment(e.campaignId))) throw forbidden('Campaign was not assigned to this display')
    if (e.creativeId) {
      const creative = await once(`creative:${e.creativeId}`, () => prisma.creative.findUnique({ where: { id: e.creativeId }, select: { id: true, campaignId: true, deliverySlot: true, campaign: { select: { deliverySlot: true } } } }))
      if (!creative) throw notFound('Creative not found')
      if (e.campaignId && creative.campaignId !== e.campaignId) throw new ApiError('PROOF_CREATIVE_CAMPAIGN_MISMATCH', 'Creative does not belong to campaign', 422)
      if (slot === 'V3_SPONSOR') {
        const { manifest } = await once('manifest', () => buildDisplayManifest(display.id))
        const reference = manifest.sponsorSlot?.creative
        const eligibleItem = manifest.items.find(item => item.campaignId === creative.campaignId && item.creativeId === creative.id && item.assetId === e.assetId && item.id === e.scheduleItemId)
        if (manifest.layoutVersion !== 3 || !reference || reference.campaignId !== creative.campaignId || reference.creativeId !== creative.id || reference.assetId !== e.assetId || !eligibleItem || !eligibleItem.url.startsWith('https://') || !/^[a-f0-9]{64}$/i.test(eligibleItem.checksum ?? '')) throw new ApiError('PROOF_SLOT_MISMATCH', 'V3 sponsor proof does not match the currently authorized scheduled manifest item', 422)
      } else {
        // Same rule as the manifest, plus an explicit sponsor grant. A mismatch is kept as rejected evidence:
        // refusing the request would make the player resend it for ever, ahead of every later proof.
        const sponsored = creative.deliverySlot === 'SPONSORED' || creative.campaign.deliverySlot === 'SPONSORED'
        // The campaign's own slot stays valid so plays made before a creative was moved are not thrown away.
        misplaced = slot !== (sponsored ? 'SPONSORED' : 'MAIN') && slot !== (creative.campaign.deliverySlot ?? 'MAIN') && !(slot === 'SPONSORED' && await once(`sponsor:${creative.id}`, () => prisma.displaySponsorSlotAuthorization.findFirst({ where: { displayId: display.id, creativeId: creative.id }, select: { id: true } })))
      }
      if (assetId && !(await once(`asset:${assetId}:${e.creativeId}`, () => prisma.asset.findFirst({ where: { id: assetId, creativeId: e.creativeId }, select: { id: true } })))) throw new ApiError('PROOF_ASSET_CREATIVE_MISMATCH', 'Asset does not belong to creative', 422)
    }
    let refusal = e.campaignId ? playbackRefusal(await windows(e.campaignId), started, new Date(), MANIFEST_AUTHORIZATION_LEASE_MS, maxPlaybackAgeDays()) : null
    // A sync that began after the cutoff and succeeded before the play told the screen: that play is not from a
    // cached authorization. A failed or interrupted sync, or one that ran earlier and was only acknowledged late, did not.
    if (refusal === 'AUTHORIZATION_ENDED') {
      const cutoff = cutoffBefore(await windows(e.campaignId!), started.getTime())!
      if (await prisma.displayCommand.findFirst({ where: { displayId: display.id, commandType: 'SYNC_MANIFEST', status: 'ACKNOWLEDGED', acknowledgedAt: { gt: new Date(cutoff), lte: started }, OR: [{ startedAt: { gt: new Date(cutoff) } }, { startedAt: null, deliveredAt: { gt: new Date(cutoff) } }] }, select: { id: true } })) refusal = 'AUTHORIZATION_EXPIRED'
    }
    const location = await locationAt(started)
    const proofData = { proofId, rideId: e.rideId, displayId: display.id, campaignSessionId: e.campaignSessionId, campaignId: e.campaignId, creativeId: e.creativeId, scheduleItemId: e.scheduleItemId, assetId, playbackStartedAt: started, playbackEndedAt: ended, expectedDuration: expected, actualDuration: actual, manifestVersion: e.manifestVersion, playerVersion: e.playerVersion ?? e.appVersion, playbackCompleted: succeeded, timingVerified: e.timingVerified, status: misplaced || refusal ? 'REJECTED' : canonicalProofStatus(succeeded, actual, expected, e.timingVerified), invalidReason: misplaced ? 'PROOF_SLOT_MISMATCH' : refusal ?? (e.timingVerified ? e.failureReason : 'OFFLINE_TIME_UNVERIFIED'), slot, latitude: location?.latitude, longitude: location?.longitude, locationAccuracy: location?.accuracyMeters, locationOccurredAt: location?.occurredAt } as any
    if (e.campaignId) {
      const grant = await assignment(e.campaignId)
      if (!grant && display.supportsDeliveryQuota) throw forbidden('Campaign is not assigned to this device')
      if (grant && display.supportsDeliveryQuota && (e.deliveryGrantId !== `${e.campaignId}:${display.id}` || !e.deliveryQuotaRevision || e.deliveryQuotaRevision > grant.offlineQuotaRevision)) {
        throw forbidden('Proof does not identify an authorized campaign delivery grant')
      }
      // Accepted proofs are idempotent evidence only. They never decrement a
      // per-screen counter or stop cached playback while the device is offline.
    }
    const timed = !!(e.startedAt || e.playbackStartedAt)
    const held = stored.get(proofId) ?? fresh.get(proofId)?.row
    if (held) {
      if (!sameProof({ ...held, ...Object.fromEntries(['campaignId', 'creativeId', 'scheduleItemId', 'assetId', 'rideId', 'campaignSessionId', 'manifestVersion', 'actualDuration'].map(key => [key, held[key] ?? null])) }, proofData, timed)) throw conflict()
      request.log.info({ proofId }, 'proof duplicate acknowledged idempotently')
    }
    if (!proofDurationFitsElapsed(started, ended, actual)) throw new ApiError('PROOF_DURATION_INVALID', 'Reported playback duration exceeds its observed interval', 422)
    if (!held) fresh.set(proofId, { row: proofData, timed })
    const eventId = e.eventId ?? proofId
    if (eventId) playback.push({ proofId, eventId, displayId: display.id, rideId: e.rideId, campaignSessionId: e.campaignSessionId, campaignId: e.campaignId, creativeId: e.creativeId, assetId, eventType: succeeded && e.timingVerified && !misplaced && !refusal ? 'CREATIVE_COMPLETED' : 'CREATIVE_FAILED', occurredAt: ended ?? started, duration: actual, manifestVersion: e.manifestVersion, playerVersion: e.playerVersion ?? e.appVersion, errorCode: !e.timingVerified ? 'OFFLINE_TIME_UNVERIFIED' : succeeded ? undefined : e.failureReason, latitude: location?.latitude, longitude: location?.longitude, locationAccuracy: location?.accuracyMeters, locationOccurredAt: location?.occurredAt })
    accepted += 1
    acceptedEventIds.push(proofId)
    } catch (error) {
      const eventId = canonicalProofId(e.proofId, e.eventId)
      // Without an identity there is nothing to answer for, and it must not hold back the others.
      if (input.events.length > 1 && !eventId) { request.log.warn('proof without an identity ignored'); continue }
      // A lone proof keeps the plain error. Anything that may succeed later fails the request.
      if (input.events.length === 1 || !eventId || !(error instanceof ApiError) || ![403, 404, 409, 422].includes(error.statusCode)) throw error
      rejected.push({ eventId, code: error.code })
      request.log.warn({ proofId: eventId, code: error.code }, 'proof refused')
    }
  }
  if (fresh.size || playback.length) {
    const refused = new Set<string>()
    await prisma.$transaction(async (tx) => {
      // One order for every request, so overlapping batches wait for each other instead of deadlocking.
      // The unique proofId and eventId indexes arbitrate concurrent uploads of the same records.
      const rows = [...fresh.keys()].sort().map(id => fresh.get(id)!.row)
      const written = new Set(rows.length ? (await tx.proofOfPlay.createManyAndReturn({ data: rows, skipDuplicates: true, select: { proofId: true } })).map(row => row.proofId) : [])
      if (written.size < rows.length) {
        // Another request stored some of them first: check those really are the same proofs.
        for (const held of await tx.proofOfPlay.findMany({ where: { proofId: { in: [...fresh.keys()].filter(id => !written.has(id)) } } })) {
          const sent = fresh.get(held.proofId)!
          if (!sameProof(held, sent.row, sent.timed)) refused.add(held.proofId)
        }
        if (refused.size && input.events.length === 1) throw conflict()
      }
      // Only proofs that stand get a playback event.
      const events = playback.filter(item => !refused.has(item.proofId)).map(({ proofId: _, ...item }) => item).sort((a, b) => a.eventId < b.eventId ? -1 : 1)
      if (events.length) await tx.playbackEvent.createMany({ data: events, skipDuplicates: true })
    }, { maxWait: 10_000, timeout: 15_000 })
    for (const eventId of refused) rejected.push({ eventId, code: 'PROOF_IDEMPOTENCY_CONFLICT' })
    if (refused.size) {
      const standing = acceptedEventIds.filter(id => !refused.has(id))
      accepted = standing.length
      acceptedEventIds.splice(0, acceptedEventIds.length, ...standing)
    }
  }
  return ok(request, { accepted, acceptedEventIds, rejected }, reply)
})

app.get('/api/earnings/summary', async (request, reply) => {
  const driver = await driverFrom(await requireAuth(request))
  const balance = await prisma.$transaction(tx => driverBalance(tx, driver.id), { isolationLevel: 'RepeatableRead' })
  return ok(request, asJson(balance), reply)
})
app.get('/api/earnings/ledger', async (request, reply) => { const auth = await requireAuth(request); const d = await driverFrom(auth); return ok(request, asJson(await prisma.earningEntry.findMany({ where: { driverId: d.id }, orderBy: { createdAt: 'desc' } })), reply) })
app.get('/api/wallet', async (request, reply) => {
  const driver = await driverFrom(await requireAuth(request))
  const balance = await prisma.$transaction(tx => driverBalance(tx, driver.id), { isolationLevel: 'RepeatableRead' })
  return ok(request, asJson(balance), reply)
})
app.post('/api/payout-methods', async (request, reply) => { const auth = await requireAuth(request); const d = await driverFrom(auth); const input = bodyOf(request, z.object({ type: z.enum(['UPI','BANK']), value: z.string().trim().min(4).max(200) })); if (!validPayoutValue(input.type, input.value)) throw new ApiError('INVALID_PAYOUT_DETAILS', input.type === 'UPI' ? 'Enter a UPI ID such as name@bank' : 'Enter the account number and IFSC', 422); const created = await prisma.payoutMethod.create({ data: { driverId: d.id, type: input.type, maskedValue: `${input.value.slice(0, 2)}***${input.value.slice(-4)}`, secretRef: sealPayoutValue(input.value) ?? hashSecret(input.value), verified: false } }); return ok(request, { id: created.id, type: created.type, maskedValue: created.maskedValue, verified: false, status: created.status, createdAt: created.createdAt }, reply) })
app.get('/api/payout-methods', async (request, reply) => { const auth = await requireAuth(request); const d = await driverFrom(auth); return ok(request, await prisma.payoutMethod.findMany({ where: { driverId: d.id }, select: { id: true, type: true, maskedValue: true, verified: true, status: true, createdAt: true } }), reply) })
// Installed driver apps know REQUESTED, PROCESSING, COMPLETED, FAILED and REVERSED; `stage` carries the rest.
const driverPayout = <T extends { status: string }>(payout: T) => ({ ...payout, status: ({ UNDER_REVIEW: 'REQUESTED', REJECTED: 'FAILED' } as Record<string, string>)[payout.status] ?? payout.status, stage: payout.status })
app.post('/api/payouts', async (request, reply) => {
  const driver = await driverFrom(await requireAuth(request))
  const input = bodyOf(request, z.object({
    payoutMethodId: z.string().uuid(),
    amountMinor: z.union([z.number().int(), z.string().regex(/^\d{1,19}$/)]).transform(value => BigInt(value)),
    idempotencyKey: z.string().min(8).max(200),
  }))
  const payout = await prisma.$transaction(tx => requestPayout(tx, driver.id, input), { isolationLevel: 'ReadCommitted' })
  return ok(request, asJson(driverPayout(payout)), reply)
})
app.get('/api/payouts', async (request, reply) => { const auth = await requireAuth(request); const d = await driverFrom(auth); return ok(request, asJson((await prisma.payout.findMany({ where: { driverId: d.id }, orderBy: { createdAt: 'desc' } })).map(driverPayout)), reply) })

app.post('/api/safety/incidents', async (request, reply) => { const auth = await requireAuth(request); const d = await driverFrom(auth); const input = bodyOf(request, z.object({ type: z.string(), vehicleId: z.string().uuid().optional(), rideId: z.string().uuid().optional(), latitude: z.number().optional(), longitude: z.number().optional(), notes: z.string().optional() })); return ok(request, await prisma.safetyIncident.create({ data: { driverId: d.id, occurredAt: new Date(), ...input } }), reply) })
app.post('/api/roadside/requests', async (request, reply) => { const auth = await requireAuth(request); const d = await driverFrom(auth); const input = bodyOf(request, z.object({ issueType: z.string(), vehicleId: z.string().uuid().optional(), latitude: z.number().optional(), longitude: z.number().optional() })); return ok(request, await prisma.roadsideRequest.create({ data: { driverId: d.id, ...input, provider: 'MOCK_PROVIDER' } }), reply) })
app.post('/api/support/tickets', async (request, reply) => { const auth = await requireAuth(request); const d = await driverFrom(auth); const input = bodyOf(request, z.object({ category: z.enum(['GENERAL', 'DISPLAY', 'PAYMENT', 'RIDE', 'SAFETY']), description: z.string().trim().min(10).max(2000), rideId: z.string().uuid().optional(), displayId: z.string().uuid().optional(), vehicleId: z.string().uuid().optional() })); const ticket = await prisma.$transaction(async (tx) => { const created = await tx.supportTicket.create({ data: { driverId: d.id, ...input } }); await tx.auditLog.create({ data: { actorId: auth.userId, actorRole: auth.role, action: 'SUPPORT_TICKET_CREATED', entityType: 'SupportTicket', entityId: created.id, after: { category: created.category, rideId: created.rideId, displayId: created.displayId, vehicleId: created.vehicleId }, requestId: request.id } }); return created }); return ok(request, { id: ticket.id, category: ticket.category, status: ticket.status, createdAt: ticket.createdAt }, reply) })
app.get('/api/agreements/required', async (request, reply) => ok(request, await prisma.agreementVersion.findMany({ where: { required: true }, orderBy: { createdAt: 'desc' }, select: { id: true, type: true, version: true, contentUrl: true, contentHash: true, required: true, createdAt: true } }), reply))
app.get('/api/driver/consents', async (request, reply) => { const auth = await requireAuth(request); const d = await driverFrom(auth); return ok(request, await prisma.driverConsent.findMany({ where: { driverId: d.id }, include: { agreementVersion: { select: { id: true, type: true, version: true, contentUrl: true, contentHash: true, required: true } } }, orderBy: { acceptedAt: 'desc' } }), reply) })
app.post('/api/agreements/:versionId/accept', async (request, reply) => { const auth = await requireAuth(request); const d = await driverFrom(auth); const { versionId } = request.params as { versionId: string }; const agreement = await prisma.agreementVersion.findUnique({ where: { id: versionId } }); if (!agreement) throw notFound('Agreement version not found'); const consent = await prisma.driverConsent.upsert({ where: { driverId_agreementVersionId: { driverId: d.id, agreementVersionId: versionId } }, update: { acceptedAt: new Date(), revokedAt: null }, create: { driverId: d.id, agreementVersionId: versionId } }); await prisma.auditLog.create({ data: { actorId: auth.userId, actorRole: auth.role, action: 'DRIVER_AGREEMENT_ACCEPTED', entityType: 'DriverConsent', entityId: consent.id, after: { agreementType: agreement.type, agreementVersion: agreement.version, contentHash: agreement.contentHash, acceptedAt: consent.acceptedAt }, requestId: request.id } }); return ok(request, { id: consent.id, agreementVersionId: consent.agreementVersionId, acceptedAt: consent.acceptedAt, agreementVersion: agreement.version, contentHash: agreement.contentHash }, reply) })
app.post('/api/agreements/:versionId/revoke', async (request, reply) => { const auth = await requireAuth(request); const d = await driverFrom(auth); const { versionId } = request.params as { versionId: string }; const consent = await prisma.driverConsent.findUnique({ where: { driverId_agreementVersionId: { driverId: d.id, agreementVersionId: versionId } } }); if (!consent) throw notFound('Consent record not found'); const updated = await prisma.driverConsent.update({ where: { id: consent.id }, data: { revokedAt: new Date() } }); await prisma.auditLog.create({ data: { actorId: auth.userId, actorRole: auth.role, action: 'DRIVER_AGREEMENT_REVOKED', entityType: 'DriverConsent', entityId: consent.id, after: { agreementVersionId: versionId, revokedAt: updated.revokedAt }, requestId: request.id } }); return ok(request, { id: updated.id, revokedAt: updated.revokedAt }, reply) })

app.post('/api/admin/displays', async (request, reply) => {
  const auth = await requireRoles(request, ['ADMIN', 'SUPER_ADMIN', 'OPERATIONS'])
  const input = bodyOf(request, z.object({
    screenName: z.string().trim().min(1).max(120),
    screenType: z.string().trim().min(1).max(40),
    city: z.string().trim().min(1).max(100),
    area: z.string().trim().max(100).optional(),
    vehicleId: z.string().trim().optional(),
    notes: z.string().trim().max(1000).optional(),
  }))
  const vehicle = input.vehicleId ? await prisma.vehicle.findFirst({ where: { OR: [...(/^[0-9a-f-]{36}$/i.test(input.vehicleId) ? [{ id: input.vehicleId }] : []), { registrationNumber: input.vehicleId }] } }) : null
  const display = await prisma.display.create({ data: { deviceId: `pending-${randomSecret(8)}`, name: input.screenName, ownershipType: input.screenType, vehicleId: vehicle?.id, inventoryConfig: {create:{city:input.city,coverage:{area:input.area??""}}} } })
  const recovery = await getOrCreateDisplayRecoveryCode(display.id)
  await prisma.auditLog.create({ data: { actorId: auth.userId, actorRole: auth.role, action: 'DISPLAY_CREATED', entityType: 'Display', entityId: display.id, after: { city: input.city, area: input.area, notes: input.notes } as any, requestId: request.id } })
  await prisma.auditLog.create({ data: { actorId: auth.userId, actorRole: auth.role, action: 'SCREEN_RECOVERY_CODE_ISSUED', entityType: 'Display', entityId: display.id, after: { codeLast4: recovery.row.codeLast4 }, requestId: request.id } })
  return ok(request, { displayId: display.id, pairingCode: recovery.code, codeLast4: recovery.row.codeLast4, status: 'ACTIVE', expiresAt: null, display }, reply)
})
app.patch('/api/admin/displays/:displayId/assignment', async (request, reply) => {
  const auth = await requirePermission(request, 'device:write')
  const { displayId } = request.params as { displayId: string }
  const input = bodyOf(request, z.object({ vehicleId: z.string().uuid().nullable() }))
  const display = await prisma.display.findUnique({ where: { id: displayId }, select: { id: true, vehicleId: true, state: true } }); if (!display) throw notFound('Display not found')
  const vehicle = input.vehicleId ? await prisma.vehicle.findUnique({ where: { id: input.vehicleId }, include: { driver: { include: { user: true } } } }) : null
  if (input.vehicleId && (!vehicle || vehicle.driver.onboardingStatus !== 'APPROVED' || vehicle.driver.user.accountStatus !== 'ACTIVE')) throw new ApiError('DRIVER_NOT_ELIGIBLE', 'Only an approved active driver vehicle may receive a display', 409)
  const saved = await prisma.$transaction(async (tx) => {
    await tx.displayPairingCode.updateMany({ where: { displayId, consumedAt: null, revokedAt: null }, data: { revokedAt: new Date() } })
    if (input.vehicleId !== display.vehicleId) await revokeDriverAccess(tx, { displayId }, auth, request.id)
    const updated = await tx.display.update({ where: { id: displayId }, data: { vehicleId: input.vehicleId, deviceTokenHash: null, state: 'UNPAIRED', pairingStatus: 'UNPAIRED', pairedAt: null } })
    await endPairing(tx, displayId, request.id)
    await tx.auditLog.create({ data: { actorId: auth.userId, actorRole: auth.role, action: input.vehicleId ? 'DISPLAY_ASSIGNED' : 'DISPLAY_UNASSIGNED', entityType: 'Display', entityId: displayId, before: { vehicleId: display.vehicleId, state: display.state }, after: { vehicleId: input.vehicleId, state: updated.state }, requestId: request.id } })
    return updated
  })
  return ok(request, { displayId: saved.id, vehicleId: saved.vehicleId, state: saved.state }, reply)
})
app.delete('/api/admin/displays/:displayId', async (request, reply) => {
  const auth = await requirePermission(request, 'device:write')
  const { displayId } = request.params as { displayId: string }
  const display = await prisma.display.findUnique({ where: { id: displayId }, select: { id: true, state: true, deviceTokenHash: true } })
  if (!display) throw notFound('Screen not found')
  if (display.state === 'DELETED') return ok(request, { displayId, state: 'DELETED', pendingUnpair: false }, reply)
  const result = await prisma.$transaction(async (tx) => {
    await revokeDriverAccess(tx, { displayId }, auth, request.id)
    const assignments = await tx.displayCampaignAssignment.findMany({ where: { displayId, active: true }, select: { campaignId: true } })
    await tx.displayCampaignAssignment.updateMany({ where: { displayId }, data: { active: false } })
    await tx.inventoryAllocation.updateMany({ where: { screenId: displayId, status: { in: ['RESERVED', 'ACTIVE'] } }, data: { status: 'CANCELLED' } })
    await tx.displayCommand.updateMany({ where: { displayId, commandType: { in: ['REFRESH_MANIFEST', 'SYNC_MANIFEST'] }, status: { in: DISPLAY_COMMAND_OPEN_STATES } }, data: { status: 'CANCELLED', error: 'SUPERSEDED_BY_SCREEN_REMOVAL' } })
    await tx.displayPairingCode.updateMany({ where: { displayId, consumedAt: null, revokedAt: null }, data: { revokedAt: new Date() } })
    let commandId: string | null = null
    const paired = Boolean(display.deviceTokenHash)
    if (paired) {
      const existing = await tx.displayCommand.findFirst({ where: { displayId, commandType: 'UNPAIR', status: { in: DISPLAY_COMMAND_OPEN_STATES } }, orderBy: { createdAt: 'desc' } })
      const command = existing
        ? await tx.displayCommand.update({ where: { id: existing.id }, data: { payload: { deleteAfterUnpair: true }, status: 'QUEUED', deliveredAt: null, acknowledgedAt: null, failedAt: null, error: null, expiresAt: null } })
        : await tx.displayCommand.create({ data: { displayId, commandType: 'UNPAIR', payload: { deleteAfterUnpair: true }, expiresAt: null } })
      commandId = command.id
      await tx.display.update({ where: { id: displayId }, data: { state: 'DISABLED', pairingStatus: 'REMOVAL_PENDING', pairedAt: null } })
    } else {
      await tx.display.update({ where: { id: displayId }, data: { state: 'DELETED', deviceTokenHash: null, pairingStatus: 'UNPAIRED', pairedAt: null } })
      await endPairing(tx, displayId, request.id)
    }
    await tx.auditLog.create({ data: { actorId: auth.userId, actorRole: auth.role, action: 'DISPLAY_DELETE_REQUESTED', entityType: 'Display', entityId: displayId, before: { state: display.state }, after: { state: paired ? 'DISABLED_PENDING_UNPAIR' : 'DELETED', commandId, activeCampaignsRemoved: assignments.length }, requestId: request.id } })
    return { state: paired ? 'DISABLED_PENDING_UNPAIR' : 'DELETED', commandId, pendingUnpair: paired }
  })
  return ok(request, { displayId, ...result }, reply)
})
app.post('/api/admin/displays/:displayId/unpair', async (request, reply) => {
  const auth = await requirePermission(request, 'device:write')
  const { displayId } = request.params as { displayId: string }
  const display = await prisma.display.findUnique({ where: { id: displayId }, select: { id: true, state: true, deviceTokenHash: true } })
  if (!display || display.state === 'DELETED') throw notFound('Screen not found')
  const result = await prisma.$transaction(async (tx) => {
    await revokeDriverAccess(tx, { displayId }, auth, request.id)
    await tx.displayCampaignAssignment.updateMany({ where: { displayId }, data: { active: false } })
    await tx.inventoryAllocation.updateMany({ where: { screenId: displayId, status: { in: ['RESERVED', 'ACTIVE'] } }, data: { status: 'CANCELLED' } })
    await tx.displayCommand.updateMany({ where: { displayId, commandType: { in: ['REFRESH_MANIFEST', 'SYNC_MANIFEST'] }, status: { in: DISPLAY_COMMAND_OPEN_STATES } }, data: { status: 'CANCELLED', error: 'SUPERSEDED_BY_UNPAIR' } })
    await tx.displayPairingCode.updateMany({ where: { displayId, consumedAt: null, revokedAt: null }, data: { revokedAt: new Date() } })
    let command = null
    if (display.deviceTokenHash) {
      const existing = await tx.displayCommand.findFirst({ where: { displayId, commandType: 'UNPAIR', status: { in: DISPLAY_COMMAND_OPEN_STATES } }, orderBy: { createdAt: 'desc' } })
      command = existing
        ? await tx.displayCommand.update({ where: { id: existing.id }, data: { payload: {}, status: 'QUEUED', deliveredAt: null, acknowledgedAt: null, failedAt: null, error: null, expiresAt: null } })
        : await tx.displayCommand.create({ data: { displayId, commandType: 'UNPAIR', payload: {}, expiresAt: null } })
    }
    const pairingStatus = command ? 'REMOVAL_PENDING' : 'UNPAIRED'
    const updated = await tx.display.update({ where: { id: displayId }, data: { state: 'UNPAIRED', pairingStatus, pairedAt: null } })
    await tx.auditLog.create({ data: { actorId: auth.userId, actorRole: auth.role, action: 'DISPLAY_UNPAIR_REQUESTED', entityType: 'Display', entityId: displayId, before: { state: display.state }, after: { state: 'UNPAIRED', pairingStatus, commandId: command?.id ?? null, assignmentsRemoved: true }, requestId: request.id } })
    return { state: updated.state, command, pendingDeviceCleanup: Boolean(command) }
  })
  return ok(request, { displayId, ...result }, reply)
})
// Credential hashes never leave the server.
const responseUser = { omit: { passwordHash: true, passwordSetupTokenHash: true, passwordResetTokenHash: true } } as const
const responseDisplay = { omit: { deviceTokenHash: true } } as const
app.get('/api/admin/drivers', async (request, reply) => { await requirePermission(request, 'driver:read'); return ok(request, asJson(await prisma.driver.findMany({ include: { user: responseUser, vehicles: true, documents: { select: { id: true, documentType: true, status: true, scanStatus: true, rejectionReason: true, submittedAt: true, expiresAt: true } } }, orderBy: { createdAt: 'desc' } })), reply) })
app.post('/api/admin/drivers', async (request, reply) => {
  const actor = await requireRoles(request, ['SUPER_ADMIN'])
  const input = bodyOf(request, z.object({ name: z.string().trim().min(2).max(120), phone: z.string().trim().min(7).max(20), city: z.string().trim().max(120).optional() }))
  const phone = normalizeIndianPhone(input.phone)
  if (!phone) throw new ApiError('INVALID_PHONE', 'Enter a valid 10-digit Indian mobile number', 422)
  const existing = await prisma.user.findUnique({ where: { phone }, include: { driver: true } })
  if (existing && existing.role !== 'DRIVER') throw new ApiError('PHONE_IN_USE', 'This phone number belongs to a non-driver account', 409)
  if (existing?.driver) throw new ApiError('DRIVER_ALREADY_EXISTS', 'A driver profile already exists for this phone number', 409)
  const created = await prisma.$transaction(async tx => {
    const user = existing
      ? await tx.user.update({ where: { id: existing.id }, data: { name: existing.name || input.name } })
      : await tx.user.create({ data: { phone, name: input.name, role: 'DRIVER', accountStatus: 'PENDING' } })
    const driver = await tx.driver.create({ data: { userId: user.id, city: input.city || null, onboardingStatus: 'PROFILE' } })
    await tx.auditLog.create({ data: { actorId: actor.userId, actorRole: actor.role, action: 'DRIVER_PROFILE_CREATED', entityType: 'Driver', entityId: driver.id, after: { onboardingStatus: driver.onboardingStatus, city: driver.city }, requestId: request.id } })
    return { id: driver.id, name: user.name, phone: user.phone, city: driver.city, onboardingStatus: driver.onboardingStatus, accountStatus: user.accountStatus }
  })
  return reply.code(201).send(response(request, created))
})
app.get('/api/admin/drivers/:driverId/review', async (request, reply) => {
  await requirePermission(request, 'driver:read'); const { driverId } = request.params as { driverId: string }
  const driver = await prisma.driver.findUnique({ where: { id: driverId }, include: { user: responseUser, documents: { select: { id: true, documentType: true, status: true, maskedDocumentNumber: true, rejectionReason: true, expiresAt: true, submittedAt: true, verifiedAt: true, verifiedBy: true } }, vehicles: { include: { displays: responseDisplay } }, consents: { include: { agreementVersion: true } }, integrations: true } })
  if (!driver) throw notFound('Driver not found')
  return ok(request, asJson(driver), reply)
})
app.get('/api/admin/otp/provider-health', async (request, reply) => {
  await requirePermission(request, 'admin:read')
  const since = new Date(Date.now() - 24 * 60 * 60_000)
  const [recent, statuses, failures] = await Promise.all([
    prisma.otpChallenge.count({ where: { createdAt: { gte: since } } }),
    prisma.otpChallenge.groupBy({ by: ['deliveryStatus'], where: { createdAt: { gte: since } }, _count: { _all: true } }),
    prisma.otpChallenge.groupBy({ by: ['deliveryErrorCode'], where: { createdAt: { gte: since }, deliveryStatus: 'FAILED', deliveryErrorCode: { not: null } }, _count: { _all: true } }),
  ])
  const completeness = config.otpProvider === 'whatsapp_cloud'
    ? { accessToken: Boolean(config.whatsappAccessToken), phoneNumberId: Boolean(config.whatsappPhoneNumberId), businessAccountId: Boolean(config.whatsappBusinessAccountId), templateName: Boolean(config.whatsappOtpTemplateName), templateLanguage: Boolean(config.whatsappOtpTemplateLanguage), graphApiVersion: /^v\d+\.\d+$/.test(config.whatsappGraphApiVersion) }
    : config.otpProvider === 'msg91'
      ? { authKey: Boolean(config.msg91AuthKey), templateId: Boolean(config.msg91TemplateId) }
      : { deliveryUrl: config.otpDeliveryUrl.startsWith('https://'), deliveryToken: Boolean(config.otpDeliveryToken) }
  return ok(request, { activeProvider: config.otpProvider, configurationComplete: Object.values(completeness).every(Boolean), configuration: completeness, window: '24h', recentRequests: recent, statuses: Object.fromEntries(statuses.map((row) => [row.deliveryStatus, row._count._all])), failureCodes: Object.fromEntries(failures.map((row) => [row.deliveryErrorCode ?? 'UNKNOWN', row._count._all])), rateLimitPolicy: { requestsPerMinute: 3, verificationAttempts: 5, otpTtlSeconds: config.otpTtlSeconds } }, reply)
})
app.get('/api/admin/drivers/:driverId/documents/:documentId/access', async (request, reply) => {
  const auth = await requireRoles(request, ['ADMIN', 'SUPER_ADMIN', 'OPERATIONS']); const { driverId, documentId } = request.params as { driverId: string; documentId: string }
  const document = await prisma.kycDocument.findFirst({ where: { id: documentId, driverId }, select: { id: true, storageKey: true, status: true, documentType: true, scanStatus: true, scanProvider: true, storageBucket: true, storageVersionId: true, formatValidated: true } })
  if (!document) throw notFound('KYC document not found')
  await assertDocumentReviewable(document, privateDocumentStorage)
  const expiresAt = new Date(Date.now() + config.documentStorageReadTtlSeconds * 1000)
  const url = await privateDocumentStorage.signedReadUrl(document.storageKey, expiresAt, document.storageVersionId ?? undefined)
  await prisma.auditLog.create({ data: { actorId: auth.userId, actorRole: auth.role, action: 'KYC_DOCUMENT_ACCESSED', entityType: 'KycDocument', entityId: document.id, after: { documentType: document.documentType, status: document.status, expiresAt }, requestId: request.id } })
  return ok(request, { documentId: document.id, url, expiresAt }, reply)
})
app.post('/api/admin/drivers/:driverId/kyc/:documentId/decision', async (request, reply) => {
  const auth = await requireRoles(request, ['ADMIN', 'SUPER_ADMIN', 'OPERATIONS']); requireDocumentUploads(); const { driverId, documentId } = request.params as { driverId: string; documentId: string }
  const input = bodyOf(request, z.object({ status: z.enum(['VERIFIED', 'REJECTED']), rejectionReason: z.string().trim().max(500).optional() }))
  const document = await prisma.kycDocument.findFirst({ where: { id: documentId, driverId } }); if (!document) throw notFound('KYC document not found')
  // Operations checks personal documents; a vehicle is only ever approved by an administrator.
  if (document.documentType === 'RC' && !['ADMIN', 'SUPER_ADMIN'].includes(auth.role)) throw forbidden('Only an administrator can decide a registration certificate')
  if (input.status === 'REJECTED' && !input.rejectionReason) throw new ApiError('REJECTION_REASON_REQUIRED', 'A rejection reason is required', 422)
  if (input.status === 'VERIFIED') await assertDocumentReviewable(document, privateDocumentStorage)
  if (input.status === 'VERIFIED' && expired(document)) throw new ApiError('DOCUMENT_EXPIRED', 'This document has expired', 409)
  const updated = await prisma.$transaction(async tx => {
    await lockDriver(tx, driverId)
    const current = await tx.kycDocument.findUniqueOrThrow({ where: { id: documentId }, select: { status: true } })
    // Operations makes the first decision only; an administrator can also reverse one.
    if (current.status !== document.status || (current.status !== 'PENDING' && (current.status === input.status || !['ADMIN', 'SUPER_ADMIN'].includes(auth.role)))) throw new ApiError('ALREADY_DECIDED', 'This document has already been decided. Refresh and check.', 409)
    const saved = await tx.kycDocument.update({ where: { id: documentId }, data: { status: input.status, verifiedAt: input.status === 'VERIFIED' ? new Date() : null, verifiedBy: auth.userId, rejectionReason: input.status === 'REJECTED' ? input.rejectionReason : null } })
    await tx.auditLog.create({ data: { actorId: auth.userId, actorRole: auth.role, action: `KYC_DOCUMENT_${input.status}`, entityType: 'KycDocument', entityId: documentId, before: { status: current.status }, after: { status: saved.status, rejectionReason: saved.rejectionReason }, requestId: request.id } })
    if (input.status === 'REJECTED' && document.documentType === 'RC') {
      // A vehicle approved on this certificate is no longer approved.
      // Vehicles approved before certificates were linked depend on any certificate the driver holds.
      const otherCertificate = (await tx.kycDocument.findMany({ where: { driverId, documentType: 'RC', status: 'VERIFIED', NOT: { id: documentId } } })).some(item => !expired(item))
      for (const vehicle of await tx.vehicle.findMany({ where: { OR: [{ rcDocumentId: documentId }, ...(otherCertificate || document.status !== 'VERIFIED' ? [] : [{ driverId, rcDocumentId: null, status: { in: ['VERIFIED', 'ACTIVE'] } }])] }, select: { id: true, status: true } })) {
        await tx.vehicle.update({ where: { id: vehicle.id }, data: { status: 'REJECTED', rcDocumentId: null } })
        await tx.auditLog.create({ data: { actorId: auth.userId, actorRole: auth.role, action: 'VEHICLE_APPROVAL_REVOKED', entityType: 'Vehicle', entityId: vehicle.id, before: { status: vehicle.status }, after: { status: 'REJECTED', rcDocumentId: documentId }, requestId: request.id } })
      }
    }
    return saved
  })
  return ok(request, { id: updated.id, status: updated.status, rejectionReason: updated.rejectionReason }, reply)
})
app.post('/api/admin/drivers/:driverId/approval', async (request, reply) => {
  const auth = await requireRoles(request, ['ADMIN', 'SUPER_ADMIN']); const { driverId } = request.params as { driverId: string }
  const input = bodyOf(request, z.object({ decision: z.enum(['APPROVE', 'REJECT', 'CHANGES_REQUESTED', 'UNDER_REVIEW']), reason: z.string().trim().max(500).optional() }))
  if (['REJECT', 'CHANGES_REQUESTED'].includes(input.decision) && !input.reason) throw new ApiError('REJECTION_REASON_REQUIRED', 'A reason is required', 422)
  const driver = await prisma.driver.findUnique({ where: { id: driverId }, include: { user: true, documents: true } }); if (!driver) throw notFound('Driver not found')
  if (input.decision === 'APPROVE') {
    const requiredTypes = ['AADHAAR', 'PAN', 'DRIVING_LICENCE', 'RC']
    const verified = new Set(driver.documents.filter((doc) => doc.status === 'VERIFIED' && !expired(doc)).map((doc) => doc.documentType))
    const missing = requiredTypes.filter((type) => !verified.has(type))
    if (missing.length) throw new ApiError('ONBOARDING_INCOMPLETE', `Required verified documents missing: ${missing.join(', ')}`, 409)
  }
  const updated = await prisma.$transaction(async (tx) => {
    await assertDriverAccountOpen(tx, driver.userId)
    const nextStatus = input.decision === 'APPROVE' ? 'APPROVED' : input.decision === 'REJECT' ? 'REJECTED' : input.decision
    transitionDriverOnboarding(driver.onboardingStatus, nextStatus as any)
    const accountStatus = input.decision === 'APPROVE' ? 'ACTIVE' : 'PENDING'
    const saved = await tx.driver.update({ where: { id: driverId }, data: { onboardingStatus: nextStatus } })
    await tx.user.update({ where: { id: driver.userId }, data: { accountStatus } })
    await tx.driverActivationReview.create({ data: { driverId, decision: nextStatus, reason: input.reason, actorId: auth.userId } })
    await tx.auditLog.create({ data: { actorId: auth.userId, actorRole: auth.role, action: `DRIVER_${nextStatus}`, entityType: 'Driver', entityId: driverId, before: { onboardingStatus: driver.onboardingStatus, accountStatus: driver.user.accountStatus }, after: { onboardingStatus: nextStatus, accountStatus, reason: input.reason }, requestId: request.id } })
    return saved
  })
  return ok(request, { driverId: updated.id, onboardingStatus: updated.onboardingStatus, accountStatus: input.decision === 'APPROVE' ? 'ACTIVE' : 'PENDING', reason: input.reason }, reply)
})
app.post('/api/admin/drivers/:driverId/vehicles/:vehicleId/decision', async (request, reply) => {
  const auth = await requireRoles(request, ['ADMIN', 'SUPER_ADMIN'])
  const { driverId, vehicleId } = z.object({ driverId: z.string().uuid(), vehicleId: z.string().uuid() }).parse(request.params)
  const input = bodyOf(request, z.object({ decision: z.enum(['VERIFIED', 'REJECTED']), note: z.string().trim().min(5).max(500), registrationNumber: z.string().min(1), rcDocumentId: z.string().uuid().optional() }))
  await prisma.$transaction(async tx => {
    await lockDriver(tx, driverId)
    const vehicle = await tx.vehicle.findFirst({ where: { id: vehicleId, driverId }, select: { status: true, registrationNumber: true } })
    if (!vehicle) throw notFound('Vehicle not found')
    if (vehicle.registrationNumber !== input.registrationNumber) throw new ApiError('VEHICLE_CHANGED', 'The registration changed. Refresh and check again.', 409)
    let rcDocumentId: string | null = null
    if (input.decision === 'VERIFIED') {
      const rc = input.rcDocumentId ? await tx.kycDocument.findFirst({ where: { id: input.rcDocumentId, driverId, documentType: 'RC', status: 'VERIFIED', scanStatus: 'CLEAN' } }) : null
      if (!rc || expired(rc)) throw new ApiError('RC_NOT_VERIFIED', 'Verify this vehicle’s registration certificate first', 409)
      if (await tx.vehicle.count({ where: { rcDocumentId: rc.id, NOT: { id: vehicleId } } })) throw new ApiError('RC_ALREADY_USED', 'That certificate already approved another vehicle', 409)
      rcDocumentId = rc.id
    }
    // Only a vehicle still awaiting a decision: an active or retired one is not reopened from here.
    const decided = await tx.vehicle.updateMany({ where: { id: vehicleId, driverId, status: { in: ['PENDING', 'REJECTED'] } }, data: { status: input.decision, rcDocumentId } })
    if (decided.count !== 1) throw new ApiError('ALREADY_DECIDED', 'This vehicle has already been decided', 409)
    await tx.auditLog.create({ data: { actorId: auth.userId, actorRole: auth.role, action: `VEHICLE_${input.decision}`, entityType: 'Vehicle', entityId: vehicleId, before: { status: vehicle.status, registrationNumber: vehicle.registrationNumber }, after: { status: input.decision, note: input.note, rcDocumentId }, requestId: request.id } })
  })
  return ok(request, { vehicleId, status: input.decision }, reply)
})
app.get('/api/admin/drivers/:driverId/activation-history', async (request, reply) => { await requirePermission(request, 'driver:read'); const { driverId } = request.params as { driverId: string }; return ok(request, await prisma.driverActivationReview.findMany({ where: { driverId }, orderBy: { createdAt: 'desc' } }), reply) })
app.post('/api/admin/drivers/:driverId/beneficiaries/:beneficiaryId/decision', async (request, reply) => { const auth = await requireRoles(request, ['ADMIN', 'SUPER_ADMIN', 'FINANCE']); const { driverId, beneficiaryId } = request.params as { driverId: string; beneficiaryId: string }; const input = bodyOf(request, z.object({ status: z.enum(['VERIFIED', 'REJECTED']), reason: z.string().trim().max(500).optional() })); if (input.status === 'REJECTED' && !input.reason) throw new ApiError('REJECTION_REASON_REQUIRED', 'A rejection reason is required', 422); const beneficiary = await prisma.bankBeneficiary.findFirst({ where: { id: beneficiaryId, driverId } }); if (!beneficiary) throw notFound('Beneficiary not found'); const updated = await prisma.bankBeneficiary.update({ where: { id: beneficiaryId }, data: { verificationStatus: input.status, rejectionReason: input.status === 'REJECTED' ? input.reason : null, verifiedAt: input.status === 'VERIFIED' ? new Date() : null } }); await prisma.auditLog.create({ data: { actorId: auth.userId, actorRole: auth.role, action: `BANK_BENEFICIARY_${input.status}`, entityType: 'BankBeneficiary', entityId: beneficiaryId, before: { verificationStatus: beneficiary.verificationStatus }, after: { verificationStatus: updated.verificationStatus, reason: input.reason }, requestId: request.id } }); return ok(request, { id: updated.id, verificationStatus: updated.verificationStatus, rejectionReason: updated.rejectionReason }, reply) })
app.get('/api/admin/drivers/:driverId/duty-sessions', async (request, reply) => { await requirePermission(request, 'driver:read'); const { driverId } = request.params as { driverId: string }; return ok(request, await prisma.dutySession.findMany({ where: { driverId }, orderBy: { startedAt: 'desc' }, take: 200 }), reply) })
app.post('/api/admin/documents/cleanup', async (request, reply) => {
  const auth = await requireRoles(request, ['ADMIN', 'SUPER_ADMIN', 'OPERATIONS'])
  requireDocumentUploads()
  const expired = await prisma.documentUploadSession.findMany({ where: { status: 'ISSUED', expiresAt: { lt: new Date() } }, select: { id: true, objectKey: true }, take: 500 })
  let deleted = 0
  for (const session of expired) { if (privateDocumentStorage.delete) await privateDocumentStorage.delete(session.objectKey); deleted += 1 }
  if (expired.length) await prisma.documentUploadSession.updateMany({ where: { id: { in: expired.map((session) => session.id) } }, data: { status: 'EXPIRED' } })
  await prisma.auditLog.create({ data: { actorId: auth.userId, actorRole: auth.role, action: 'DOCUMENT_UPLOAD_CLEANUP', entityType: 'DocumentUploadSession', entityId: 'batch', after: { expired: expired.length, deleted }, requestId: request.id } })
  return ok(request, { expired: expired.length, deleted }, reply)
})
app.get('/api/admin/vehicles', async (request, reply) => { await requirePermission(request, 'device:read'); return ok(request, await prisma.vehicle.findMany({ include: { driver: { include: { user: responseUser } }, displays: responseDisplay } }), reply) })
app.get('/api/admin/displays', async (request, reply) => {
  await requirePermission(request, 'device:read')
  const screens = await prisma.display.findMany({
    // Disabled screens are already removed from live fleet operations. Their
    // UNPAIR command can still finish in the background if the player returns.
    where: { state: { notIn: ['DELETED', 'DISABLED'] } },
    select: {
      id: true, deviceId: true, name: true, ownershipType: true, inventoryConfig: { select: { city: true } }, vehicleId: true,
      state: true, pairingStatus: true, pairedAt: true, appVersion: true, manifestVersion: true, lastLatitude: true, lastLongitude: true, lastLocationAccuracy: true,
      lastLocationAt: true, lastHeartbeatAt: true, currentCampaignId: true, currentCreativeId: true, currentAssetId: true,
      currentPlaybackState: true, currentPlaybackStartedAt: true, currentPlaybackPositionMs: true, currentExpectedDurationMs: true,
      vehicle: { select: { registrationNumber: true, city: true, area: true, type: true, routeId: true, depotId: true } },
      zoneConfig: { select: { layoutContractVersion: true } },
      layoutAssignments: { where: { revokedAt: null }, orderBy: { assignedAt: 'desc' }, take: 1, select: { id: true, state: true, template: { select: { name: true } }, revision: { select: { revision: true } } } },
      deviceOsDevice: { select: { enrollmentStatus: true, lastSeenAt: true, capabilities: true, inventory: { where: { packageName: 'com.ooro.screenplayer' }, take: 1, select: { versionName: true, versionCode: true, lastSeenAt: true } } } },
      createdAt: true, updatedAt: true,
    },
  })
  const screenIds = screens.map(item => item.id)
  const [heartbeatIds, proofIds, commandIds] = await Promise.all([latestHeartbeatIds(prisma, screenIds), latestVerifiedProofIds(prisma, screenIds), recentCommandIds(prisma, screenIds, 20)])
  const [heartbeatRows, proofRows, commandRows] = await Promise.all([
    prisma.displayHeartbeat.findMany({ where: { id: { in: heartbeatIds } }, select: { displayId: true, occurredAt: true, receivedAt: true, networkType: true, networkConnected: true, storageFree: true, storageTotal: true, appVersion: true, manifestVersion: true, activeLayout: true, layoutContractVersion: true, playbackState: true, currentCampaignId: true, currentCreativeId: true, playbackStartedAt: true } }),
    prisma.proofOfPlay.findMany({ where: { id: { in: proofIds } }, select: { displayId: true, creativeId: true, campaignId: true, playbackStartedAt: true, playbackCompleted: true, slot: true, status: true } }),
    prisma.displayCommand.findMany({ where: { id: { in: commandIds } }, orderBy: { createdAt: 'desc' }, select: { displayId: true, id: true, commandType: true, status: true, createdAt: true, deliveredAt: true, acknowledgedAt: true, failedAt: true, expiresAt: true, error: true } }),
  ])
  const heartbeats = byDisplay(heartbeatRows), proofs = byDisplay(proofRows), commands = byDisplay(commandRows)
  const without = <T extends { displayId: string }>(items: T[] = []) => items.map(({ displayId: _displayId, ...item }) => item)
  const rows = screens.map(item => ({ ...item, heartbeats: without(heartbeats.get(item.id)), proofs: without(proofs.get(item.id)), commands: without(commands.get(item.id)) }))
  const uuid = (value?: string | null) => Boolean(value && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value))
  const now = new Date()
  const recentVerifiedPlayback = (display: typeof rows[number]) => {
    const heartbeat = display.heartbeats[0]
    return isVerifiedCurrentPlayback({
      lastHeartbeatAt: heartbeat?.receivedAt ?? display.lastHeartbeatAt,
      currentPlaybackState: heartbeat?.playbackState ?? display.currentPlaybackState,
      currentCampaignId: heartbeat?.currentCampaignId ?? display.currentCampaignId,
      currentCreativeId: heartbeat?.currentCreativeId ?? display.currentCreativeId,
      currentPlaybackStartedAt: heartbeat?.playbackStartedAt ?? display.currentPlaybackStartedAt,
      proof: display.proofs[0],
    }, now, config.heartbeatOnlineSeconds * 1000)
  }
  const trustedCreativeIds = [...new Set(rows.filter(recentVerifiedPlayback).map(display => display.proofs[0]?.creativeId).filter((id): id is string => uuid(id)))]
  const creativeIds = [...new Set([...trustedCreativeIds, ...rows.map((display) => display.currentCreativeId).filter((id): id is string => uuid(id))])]
  const [creatives, latestOoroRelease] = await Promise.all([
    creativeIds.length ? prisma.creative.findMany({ where: { id: { in: creativeIds } }, select: { id: true, name: true, campaign: { select: { id: true, name: true } }, asset: { select: { url: true, mimeType: true, fileName: true } } } }) : Promise.resolve([]),
    prisma.applicationRelease.findFirst({ where: { packageName: 'com.ooro.screenplayer', approvalStatus: 'APPROVED', application: { allowed: true } }, orderBy: { versionCode: 'desc' }, select: { versionName: true, versionCode: true, sha256: true, certificateSha256: true, minSdk: true } }),
  ])
  const creativeById = new Map(creatives.map((creative) => [creative.id, creative]))
  const latestForDisplay = (display: typeof rows[number]) => {
    const capabilities = display.deviceOsDevice?.capabilities && typeof display.deviceOsDevice.capabilities === 'object' && !Array.isArray(display.deviceOsDevice.capabilities) ? display.deviceOsDevice.capabilities as Record<string, unknown> : {}
    const deviceSdk = typeof capabilities.androidSdkInt === 'number' && Number.isInteger(capabilities.androidSdkInt) ? capabilities.androidSdkInt : null
    const installed = display.deviceOsDevice?.inventory[0]
    if (!installed || !latestOoroRelease) return 'UNKNOWN'
    if (!display.deviceOsDevice?.lastSeenAt || Date.now() - display.deviceOsDevice.lastSeenAt.getTime() > 24 * 60 * 60_000 || !installed.lastSeenAt || Date.now() - installed.lastSeenAt.getTime() > 24 * 60 * 60_000) return 'UNKNOWN'
    if (installed.versionCode >= latestOoroRelease.versionCode) return 'UP_TO_DATE'
    return deviceSdk !== null && isManagedDeviceReleaseCompatible({ currentVersionCode: installed.versionCode, targetVersionCode: latestOoroRelease.versionCode, minSdk: latestOoroRelease.minSdk, deviceSdk }) ? 'UPDATE_AVAILABLE' : 'UNKNOWN'
  }
  return ok(request, asJson(rows.map((display) => ({
    ...display,
    connectivity: getDisplayConnectivity(display.lastHeartbeatAt ?? display.heartbeats[0]?.receivedAt, new Date(), config.heartbeatOnlineSeconds, config.heartbeatDegradedSeconds),
    currentCreative: recentVerifiedPlayback(display) ? creativeById.get(display.proofs[0]!.creativeId!) ?? null : null,
    currentCreativeTrust: recentVerifiedPlayback(display) ? 'VERIFIED_RECENT_PROOF' : 'UNKNOWN',
    latestProof: display.proofs[0] ?? null,
    lastSuccessfulSync: display.commands.find(command => ['SYNC_MANIFEST', 'REFRESH_MANIFEST'].includes(command.commandType) && command.status === 'ACKNOWLEDGED')?.acknowledgedAt ?? null,
    latestCommand: display.commands[0] ? { ...display.commands[0], error: safeCommandError(display.commands[0].error) ?? null } : null,
    currentLayout: display.heartbeats[0]?.activeLayout ?? null,
    currentLayoutVersion: display.heartbeats[0]?.layoutContractVersion ?? null,
    layoutReportStatus: !display.heartbeats[0]?.activeLayout ? 'UNREPORTED' : getDisplayConnectivity(display.heartbeats[0].receivedAt, new Date(), config.heartbeatOnlineSeconds, config.heartbeatDegradedSeconds) === 'ONLINE' ? 'CURRENT' : 'STALE',
    assignedLayout: display.layoutAssignments[0]?.template.name ?? 'FOUR_ZONE',
    assignedLayoutVersion: display.layoutAssignments[0]?.revision.revision ?? display.zoneConfig?.layoutContractVersion ?? null,
    diagnostics: display.heartbeats[0] ? { networkType: display.heartbeats[0].networkType, networkConnected: display.heartbeats[0].networkConnected, storageFreeBytes: display.heartbeats[0].storageFree, storageTotalBytes: display.heartbeats[0].storageTotal, playerState: display.heartbeats[0].playbackState, manifestVersion: display.heartbeats[0].manifestVersion, activeLayout: display.heartbeats[0].activeLayout, layoutContractVersion: display.heartbeats[0].layoutContractVersion, layoutReportedAt: display.heartbeats[0].receivedAt } : null,
    installedPlayer: display.deviceOsDevice?.inventory[0] ?? null,
    playerUpdateStatus: latestForDisplay(display),
    latestApprovedPlayerRelease: latestOoroRelease,
  }))), reply)
})
app.get('/api/admin/displays/:displayId/live-state', async (request, reply) => {
  await requireRoles(request, adminRoles)
  await requirePermission(request, 'device:read') // see live-map: encoded URLs skip the preHandler
  const { displayId } = request.params as { displayId: string }
  const display = await prisma.display.findUnique({ where: { id: displayId }, include: { vehicle: true, heartbeats: { orderBy: { receivedAt: 'desc' }, take: 1 } } })
  if (!display) throw notFound('Display not found')
  const uuid = (value?: string | null) => value && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value) ? value : null
  const [campaign, creative, recentEvent, recentProof] = await Promise.all([
    uuid(display.currentCampaignId) ? prisma.campaign.findUnique({ where: { id: display.currentCampaignId! }, select: { id: true, name: true } }) : null,
    uuid(display.currentCreativeId) ? prisma.creative.findUnique({ where: { id: display.currentCreativeId! }, include: { campaign: { select: { id: true, name: true } }, asset: { select: { url: true, mimeType: true, fileName: true } } } }) : null,
    prisma.playbackEvent.findFirst({ where: { displayId, eventType: { in: ['CREATIVE_COMPLETED', 'CREATIVE_FAILED'] } }, orderBy: { occurredAt: 'desc' } }),
    prisma.proofOfPlay.findFirst({ where: { displayId }, orderBy: { playbackStartedAt: 'desc' } }),
  ])
  const heartbeat = display.heartbeats[0]
  const connection = getDisplayConnectivity(heartbeat?.receivedAt, new Date(), config.heartbeatOnlineSeconds, config.heartbeatDegradedSeconds)
  const { deviceTokenHash: _tokenHash, ...safeDisplay } = display
  return ok(request, asJson({ ...safeDisplay, connectivity: connection, lastHeartbeat: heartbeat ?? null, currentCampaign: creative?.campaign ?? campaign, currentCreative: creative, lastProof: recentEvent && (!recentProof || recentEvent.occurredAt > recentProof.playbackStartedAt) ? recentEvent : recentProof }), reply)
})
app.get('/api/admin/displays/:displayId/fleet-detail', async (request, reply) => {
  await requirePermission(request, 'device:read')
  const { displayId } = request.params as { displayId: string }
  const display = await prisma.display.findUnique({
    where: { id: displayId },
    select: {
      id: true, deviceId: true, name: true, state: true, supportedCommands: true, ownershipType: true, vehicleId: true, appVersion: true,
      manifestVersion: true, lastHeartbeatAt: true, currentCampaignId: true, currentCreativeId: true,
      currentAssetId: true, currentPlaybackState: true, currentPlaybackStartedAt: true, currentPlaybackPositionMs: true,
      currentExpectedDurationMs: true, manufacturer: true, model: true, androidVersion: true,
      vehicle: { select: { registrationNumber: true, city: true, area: true } },
      zoneConfig: { select: { layoutContractVersion: true, primaryWidthPercent: true, adHeightPercent: true, qrHeightPercent: true, newsScrollSpeed: true } },
      layoutAssignments: { where: { revokedAt: null }, orderBy: { assignedAt: 'desc' }, take: 1, select: { id: true, state: true, assignedAt: true, template: { select: { id: true, name: true } }, revision: { select: { id: true, revision: true, contractHash: true, publishedAt: true } } } },
      heartbeats: { orderBy: { receivedAt: 'desc' }, take: 50, select: { id: true, occurredAt: true, receivedAt: true, appVersion: true, deviceVersion: true, storageFree: true, storageTotal: true, networkType: true, networkConnected: true, manifestVersion: true, activeLayout: true, layoutContractVersion: true, currentCreativeId: true, playbackState: true, screenState: true, temperature: true, playbackStartedAt: true, playbackPositionMs: true, expectedDurationMs: true, manufacturer: true, model: true, androidVersion: true, batteryLevel: true, chargingState: true } },
      proofs: { orderBy: { playbackStartedAt: 'desc' }, take: 50, select: { id: true, campaignId: true, creativeId: true, assetId: true, scheduleItemId: true, slot: true, playbackStartedAt: true, playbackEndedAt: true, expectedDuration: true, actualDuration: true, playbackCompleted: true, status: true, invalidReason: true, manifestVersion: true, playerVersion: true } },
      playbackEvents: { orderBy: { occurredAt: 'desc' }, take: 50, select: { id: true, campaignId: true, creativeId: true, assetId: true, eventType: true, occurredAt: true, receivedAt: true, duration: true, manifestVersion: true, playerVersion: true, errorCode: true } },
      commands: { orderBy: { createdAt: 'desc' }, take: 100, select: { id: true, commandType: true, status: true, createdAt: true, deliveredAt: true, startedAt: true, result: true, errorCode: true, acknowledgedAt: true, failedAt: true, cancelledAt: true, expiresAt: true, error: true } },
      deviceOsDevice: { select: {
        id: true, enrollmentStatus: true, lastSeenAt: true, capabilities: true,
        inventory: { where: { packageName: 'com.ooro.screenplayer' }, orderBy: { lastSeenAt: 'desc' }, take: 1, select: { versionName: true, versionCode: true, certificateSha256: true, lastSeenAt: true } },
        deploymentTargets: { orderBy: { updatedAt: 'desc' }, take: 20, select: {
          id: true, state: true, lastErrorCode: true, lastErrorMessage: true, updatedAt: true,
          campaign: { select: { id: true, name: true, state: true, release: { select: { id: true, packageName: true, versionName: true, versionCode: true, sha256: true, certificateSha256: true, minSdk: true, approvalStatus: true } } } },
          attempts: { orderBy: { attemptNumber: 'desc' }, take: 1, select: { state: true, checksumVerified: true, errorCode: true, completedAt: true } },
        } },
      } },
    },
  })
  if (!display) throw notFound('Display not found')
  const { manifest: desiredManifest } = await buildDisplayManifest(displayId)
  const capabilityData = display.deviceOsDevice?.capabilities && typeof display.deviceOsDevice.capabilities === 'object' && !Array.isArray(display.deviceOsDevice.capabilities) ? display.deviceOsDevice.capabilities as Record<string, unknown> : {}
  const playerManagement = {
    deviceOwner: capabilityData.deviceOwner === true ? 'CONFIRMED' : capabilityData.deviceOwner === false ? 'UNSUPPORTED' : 'UNCONFIRMED',
    silentInstall: capabilityData.silentInstall === true ? 'CONFIRMED' : capabilityData.silentInstall === false ? 'UNSUPPORTED' : 'UNCONFIRMED',
  }
  const commands = display.commands.map(command => ({ ...command, error: safeCommandError(command.error) ?? null }))
  const latestHeartbeat = display.heartbeats[0]
  const cacheIsFresh = Boolean(latestHeartbeat && getDisplayConnectivity(latestHeartbeat.receivedAt, new Date(), config.heartbeatOnlineSeconds, config.heartbeatDegradedSeconds) === 'ONLINE')
  const manifestState = { desiredVersion: desiredManifest.version, validUntil: desiredManifest.expiresAt, primaryItems: desiredManifest.items.length, qrItems: desiredManifest.items.filter(item => item.qrEnabled && item.qrTargetUrl?.startsWith('https://theooro.com/go/')).length, sponsoredItemAvailable: Boolean(desiredManifest.sponsoredItem), sponsoredSlotDiagnostic: desiredManifest.sponsoredSlotDiagnostic, requestedLayout: desiredManifest.layout, deviceCachedVersion: latestHeartbeat?.manifestVersion ?? null, activeLayout: latestHeartbeat?.activeLayout ?? null, layoutContractVersion: latestHeartbeat?.layoutContractVersion ?? null, lastReportedAt: latestHeartbeat?.receivedAt ?? null, layoutReportStatus: !latestHeartbeat?.activeLayout ? 'UNREPORTED' : cacheIsFresh ? 'CURRENT' : 'STALE', cacheMatchesServer: cacheIsFresh ? latestHeartbeat?.manifestVersion === desiredManifest.version : null }
  return ok(request, asJson({ ...display, commands, playerManagement, manifestState, connectivityThresholds: { onlineSeconds: config.heartbeatOnlineSeconds, staleSeconds: config.heartbeatDegradedSeconds } }), reply)
})
app.get('/api/admin/displays/:displayId/player-releases', async (request, reply) => {
  await requirePermission(request, 'device:read')
  const { displayId } = request.params as { displayId: string }
  const managed = await prisma.managedDevice.findUnique({ where: { displayId }, select: { id: true, enrollmentStatus: true, capabilities: true, inventory: { where: { packageName: 'com.ooro.screenplayer' }, select: { versionCode: true, versionName: true }, take: 1 } } })
  if (!managed) return ok(request, { management: 'UNENROLLED', releases: [] }, reply)
  const capabilities = managed.capabilities && typeof managed.capabilities === 'object' && !Array.isArray(managed.capabilities) ? managed.capabilities as Record<string, unknown> : {}
  const deviceSdk = typeof capabilities.androidSdkInt === 'number' && Number.isInteger(capabilities.androidSdkInt) ? capabilities.androidSdkInt : null
  const releases = await prisma.applicationRelease.findMany({ where: { packageName: 'com.ooro.screenplayer', approvalStatus: 'APPROVED', application: { allowed: true } }, orderBy: { versionCode: 'desc' }, take: 25, select: { id: true, applicationId: true, packageName: true, versionCode: true, versionName: true, minSdk: true, sha256: true, certificateSha256: true, approvalStatus: true, application: { select: { allowed: true } } } })
  const compatible = deviceSdk === null ? [] : releases.filter(release => isManagedDeviceReleaseCompatible({ currentVersionCode: managed.inventory[0]?.versionCode, targetVersionCode: release.versionCode, minSdk: release.minSdk, deviceSdk }))
  return ok(request, asDeviceOsJson({ managedDeviceId: managed.id, enrollmentStatus: managed.enrollmentStatus, deviceSdk, compatibility: deviceSdk === null ? 'UNVERIFIED' : 'VERIFIED', silentInstall: capabilities.silentInstall === true ? 'CONFIRMED' : capabilities.silentInstall === false ? 'UNSUPPORTED' : 'UNCONFIRMED', releases: compatible }), reply)
})
app.post('/api/admin/displays/:displayId/player-release', async (request, reply) => {
  const auth = await requireRoles(request, deviceOsDeploymentRoles)
  const { displayId } = request.params as { displayId: string }
  const input = bodyOf(request, z.object({ releaseId: z.string().uuid() }))
  const headerKey = request.headers['idempotency-key']
  if (typeof headerKey !== 'string' || headerKey.trim().length < 8 || headerKey.trim().length > 200) throw new ApiError('IDEMPOTENCY_KEY_INVALID', 'Idempotency-Key must be between 8 and 200 characters', 422)
  const idempotencyKey = headerKey.trim()
  const [display, managed] = await Promise.all([
    prisma.display.findUnique({ where: { id: displayId }, select: { id: true, name: true, state: true } }),
    prisma.managedDevice.findUnique({ where: { displayId }, include: { inventory: { where: { packageName: 'com.ooro.screenplayer' }, take: 1 } } }),
  ])
  if (!display || ['DELETED', 'DISABLED'].includes(display.state)) throw notFound('Screen not found')
  if (!managed || managed.enrollmentStatus !== 'ENROLLED' || managed.revokedAt) throw new ApiError('DEVICEOS_NOT_ENROLLED', 'Screen must have an enrolled DeviceOS agent before an update can be requested', 409)
  const release = await prisma.applicationRelease.findUnique({ where: { id: input.releaseId }, include: { application: true } })
  if (!release) throw notFound('Approved OORO Screen Player release not found')
  const capabilities = managed.capabilities && typeof managed.capabilities === 'object' && !Array.isArray(managed.capabilities) ? managed.capabilities as Record<string, unknown> : {}
  const deviceSdk = typeof capabilities.androidSdkInt === 'number' && Number.isInteger(capabilities.androidSdkInt) ? capabilities.androidSdkInt : null
  if (deviceSdk === null) throw new ApiError('DEVICE_COMPATIBILITY_UNVERIFIED', 'The screen has not reported its Android SDK version; release compatibility cannot be verified', 409)
  assertApprovedScreenPlayerRelease({ packageName: release.packageName, approvalStatus: release.approvalStatus, versionCode: release.versionCode, versionName: release.versionName, sha256: release.sha256, signingIdentity: release.certificateSha256, minSdk: release.minSdk, deviceSdk })
  if (!release.application.allowed || release.applicationId !== release.application.id) throw new ApiError('APPLICATION_NOT_ALLOWED', 'OORO Screen Player application is not allowlisted', 409)
  if (!isManagedDeviceReleaseCompatible({ currentVersionCode: managed.inventory[0]?.versionCode, targetVersionCode: release.versionCode, minSdk: release.minSdk, deviceSdk })) throw new ApiError('RELEASE_DEVICE_INCOMPATIBLE', 'Release is not compatible with this screen or would downgrade it', 409)
  const deployment = await createDeviceOsCampaign(prisma, { name: `Fleet update · ${display.name} · ${release.versionName}`, applicationId: release.applicationId, releaseId: release.id, targetingMode: 'DEVICES', deviceIds: [managed.id], idempotencyKey, createdBy: auth.userId })
  return ok(request, asDeviceOsJson({ ...deployment, silentInstall: capabilities.silentInstall === true ? 'CONFIRMED' : capabilities.silentInstall === false ? 'UNSUPPORTED' : 'UNCONFIRMED' }), reply)
})
app.get('/api/admin/displays/live-map', async (request, reply) => {
  // Checked here as well as in the path-matching preHandler, which percent-encoded URLs skip.
  await requireRoles(request, adminRoles); await requirePermission(request, 'device:read')
  const now = new Date()
  const rows = await prisma.display.findMany({ where: listedDisplays, orderBy: { name: 'asc' }, select: { id: true, name: true, deviceId: true, state: true, pairingStatus: true, vehicleId: true, vehicle: { select: { registrationNumber: true, city: true, area: true, type: true, routeId: true, depotId: true } }, lastLatitude: true, lastLongitude: true, lastLocationAccuracy: true, lastLocationAt: true, lastHeartbeatAt: true, currentCampaignId: true, currentCreativeId: true, currentAssetId: true, currentPlaybackState: true, currentPlaybackStartedAt: true, currentPlaybackPositionMs: true, currentExpectedDurationMs: true, manifestVersion: true } })
  // Devices report campaign ids as free text; only real ids can be looked up.
  const campaignIds = rows.flatMap((row) => z.string().uuid().safeParse(row.currentCampaignId).success ? [row.currentCampaignId!] : [])
  const campaigns = await prisma.campaign.findMany({ where: { id: { in: campaignIds } }, select: { id: true, name: true } })
  const campaignNames = new Map(campaigns.map((campaign) => [campaign.id, campaign.name]))
  return ok(request, asJson(rows.map((display) => ({ ...display, campaignName: campaignNames.get(display.currentCampaignId ?? '') ?? null, connectivity: getDisplayConnectivity(display.lastHeartbeatAt ?? undefined, now, config.heartbeatOnlineSeconds, config.heartbeatDegradedSeconds) }))), reply)
})
app.get('/api/admin/displays/:displayId/location-history', async (request, reply) => { await requireRoles(request, adminRoles); await requirePermission(request, 'device:read'); const { displayId } = request.params as { displayId: string }; const query = request.query as { from?: string; to?: string; limit?: string }; const limit = boundedLocationLimit(query.limit); const from = query.from ? new Date(query.from) : new Date(Date.now() - 24 * 60 * 60 * 1000); const to = query.to ? new Date(query.to) : new Date(); if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime()) || from > to) throw new ApiError('VALIDATION_ERROR', 'Invalid history range', 422); const points = await prisma.displayLocationEvent.findMany({ where: { displayId, occurredAt: { gte: from, lte: to } }, orderBy: { occurredAt: 'desc' }, take: limit }); return ok(request, asJson(points.reverse()), reply) })
app.get('/api/admin/orders', async (request, reply) => { await requireRoles(request, ['ADMIN', 'SUPER_ADMIN', 'OPERATIONS', 'FINANCE']); const query = request.query as { status?: string; search?: string; skip?: string; take?: string }; const orders = await listGuestOrders({ status: query.status, search: query.search?.trim(), skip: Math.min(Number(query.skip ?? 0) || 0, 100000), take: Math.min(Number(query.take ?? 50) || 50, 100) }); return ok(request, orders, reply) })
app.get('/api/admin/orders/:orderNumber', async (request, reply) => { await requireRoles(request, ['ADMIN', 'SUPER_ADMIN', 'OPERATIONS', 'FINANCE']); const { orderNumber } = request.params as { orderNumber: string }; const order = await findGuestOrder(orderNumber); if (!order) throw notFound('Order not found'); return ok(request, order, reply) })
app.post('/api/admin/orders/:orderNumber/create-campaign', async (request, reply) => { const auth = await requireRoles(request, ['ADMIN', 'SUPER_ADMIN', 'OPERATIONS']); const { orderNumber } = request.params as { orderNumber: string }; const order = await findGuestOrder(orderNumber); if (!order) throw notFound('Order not found'); if (order.status !== 'PAID' && order.status !== 'FULFILLED') throw new ApiError('ORDER_NOT_PAID', 'Only paid orders can create campaigns', 409); if (order.campaignId) return ok(request, await prisma.campaign.findUnique({ where: { id: order.campaignId } }), reply); const campaign = await prisma.$transaction(async (tx) => { const created = await tx.campaign.create({ data: { name: `${order.businessName} — Tirupati`, status: 'CREATIVE_REQUIRED', timezone: 'Asia/Kolkata', priority: 0 } }); await updateGuestOrder(order._id.toString(), { campaignId: created.id }); await tx.auditLog.create({ data: { actorId: auth.userId, actorRole: auth.role, action: 'CAMPAIGN_CREATED_FROM_ORDER', entityType: 'Campaign', entityId: created.id, after: { orderNumber } as any, requestId: request.id } }); return created }); return ok(request, campaign, reply) })
app.get('/api/admin/rides', async (request, reply) => { await requireRoles(request, adminRoles); return ok(request, asJson(await prisma.ride.findMany({ orderBy: { createdAt: 'desc' }, take: 500, include: { verification: true, driver: { include: { user: responseUser } } } })), reply) })
app.get('/api/admin/verifications', async (request, reply) => { await requireRoles(request, adminRoles); return ok(request, await prisma.rideVerification.findMany({ orderBy: { rideId: 'desc' }, include: { ride: true } }), reply) })
app.get('/api/admin/fraud', async (request, reply) => { await requireRoles(request, adminRoles); return ok(request, await prisma.fraudSignal.findMany({ orderBy: { createdAt: 'desc' }, take: 500 }), reply) })
app.get('/api/admin/proof-of-play', async (request, reply) => {
 const auth = await requireRoles(request, adminRoles)
 const q = z.object({ campaignId:z.string().optional(),creativeId:z.string().optional(),displayId:z.string().uuid().optional(),vehicleId:z.string().uuid().optional(),routeId:z.string().uuid().optional(),from:z.coerce.date().optional(),to:z.coerce.date().optional(),success:z.enum(['true','false']).optional(),skip:z.coerce.number().int().min(0).max(100000).default(0) }).parse(request.query)
 const where = { campaignId:q.campaignId,creativeId:q.creativeId,displayId:q.displayId,playbackStartedAt:{gte:q.from,lte:q.to},playbackCompleted:q.success===undefined?undefined:q.success==='true',display:{vehicleId:q.vehicleId,...(q.routeId?{vehicle:{routeId:q.routeId}}:{})} }
 const [items,total] = await Promise.all([prisma.proofOfPlay.findMany({where,orderBy:{playbackStartedAt:'desc'},take:50,skip:q.skip,include:{display:{select:{name:true,vehicleId:true}}}}),prisma.proofOfPlay.count({where})])
 // Where a vehicle was, and on which ride, is only for roles that may see the fleet.
 // `attribution` is worked out for reporting; `rideId` is what the screen reported and is what pays.
 const attributed = canAdmin(auth.role,'device:read') && canAdmin(auth.role,'ride:read') ? await attributePlays(prisma, items) : []
 const visible = canAdmin(auth.role,'device:read') ? items.map((item,index)=>attributed[index] ? {...item,attribution:attributed[index]} : item) : items.map(({latitude,longitude,locationAccuracy,locationOccurredAt,rideId,campaignSessionId,...item})=>item)
 return ok(request,{items:visible,total,skip:q.skip,take:50},reply)
})
// Evidence of where one play happened, optionally judged against an area. Reading it changes no status or money.
app.get('/api/admin/proof-of-play/:proofId/location', async (request, reply) => {
  await requireRoles(request, adminRoles); await requirePermission(request, 'device:read')
  const { proofId } = request.params as { proofId: string }
  const area = z.object({ latitude: z.coerce.number().min(-90).max(90), longitude: z.coerce.number().min(-180).max(180), radiusMeters: z.coerce.number().positive().max(500_000) })
  const query = request.query as Record<string, unknown>
  const asked = ['latitude', 'longitude', 'radiusMeters'].some(key => query[key] !== undefined) ? area.safeParse(query) : null
  if (asked && !asked.success) throw new ApiError('VALIDATION_ERROR', 'An area needs a latitude, longitude and radius in metres', 422)
  const proof = await prisma.proofOfPlay.findUnique({ where: { proofId }, select: { proofId: true, playbackStartedAt: true, timingVerified: true, latitude: true, longitude: true, locationAccuracy: true, locationOccurredAt: true } })
  if (!proof) throw notFound('Proof not found')
  const { latitude, longitude, locationAccuracy, locationOccurredAt } = proof
  // Without a trusted play time a position says nothing about where the play was.
  const fix = proof.timingVerified && latitude !== null && longitude !== null && locationAccuracy !== null && locationOccurredAt
    ? { latitude, longitude, accuracyMeters: locationAccuracy, occurredAt: locationOccurredAt } : null
  return ok(request, { proofId, source: 'SCREEN_NATIVE', ...proofLocation(proof.playbackStartedAt, fix, asked?.data) }, reply)
})
app.get('/api/admin/earnings', async (request, reply) => { await requirePermission(request, 'finance:read'); return ok(request, asJson(await prisma.earningEntry.findMany({ orderBy: { createdAt: 'desc' }, take: 500 })), reply) })
app.get('/api/admin/payouts', async (request, reply) => { await requirePermission(request, 'finance:read'); return ok(request, asJson(await prisma.payout.findMany({ orderBy: { createdAt: 'desc' }, take: 500 })), reply) })
app.post('/api/admin/drivers/:driverId/restrict', async (request, reply) => { const auth = await requireRoles(request, ['ADMIN','SUPER_ADMIN']); const { driverId } = request.params as { driverId: string }; const driver = await prisma.driver.findUnique({ where: { id: driverId } }); if (!driver) throw notFound('Driver not found'); await prisma.$transaction(async (tx) => { await assertDriverAccountOpen(tx, driver.userId); await tx.user.update({ where: { id: driver.userId }, data: { accountStatus: 'SUSPENDED' } }); await tx.driver.update({ where: { id: driverId }, data: { onboardingStatus: 'SUSPENDED' } }); await tx.auditLog.create({ data: { actorId: auth.userId, actorRole: auth.role, action: 'DRIVER_SUSPENDED', entityType: 'Driver', entityId: driverId, requestId: request.id } }) }); return ok(request, { suspended: true }, reply) })
app.post('/api/admin/drivers/:driverId/reactivate', async (request, reply) => { const auth = await requireRoles(request, ['ADMIN','SUPER_ADMIN']); const { driverId } = request.params as { driverId: string }; const driver = await prisma.driver.findUnique({ where: { id: driverId } }); if (!driver) throw notFound('Driver not found'); transitionDriverOnboarding(driver.onboardingStatus, 'APPROVED'); await prisma.$transaction(async (tx) => { await assertDriverAccountOpen(tx, driver.userId); await tx.user.update({ where: { id: driver.userId }, data: { accountStatus: 'ACTIVE' } }); await tx.driver.update({ where: { id: driverId }, data: { onboardingStatus: 'APPROVED' } }); await tx.auditLog.create({ data: { actorId: auth.userId, actorRole: auth.role, action: 'DRIVER_REACTIVATED', entityType: 'Driver', entityId: driverId, requestId: request.id } }) }); return ok(request, { reactivated: true }, reply) })
// Screen zones. A write under /api/admin/displays, so it needs a recent authenticator code.
const zoneConfigInput = z.object({ layoutType: z.enum(['V3_SPONSORED', 'FOUR_ZONE', 'AD_NAV_OFFER', 'SPLIT_50_25_25', 'FULLSCREEN_AD', 'FULLSCREEN_SERVICE', 'SPECIAL_CAMPAIGN']).optional(), primaryWidthPercent: z.number().int().min(55).max(80), adHeightPercent: z.number().int().min(70).max(95), qrHeightPercent: z.number().int().min(25).max(70), newsScrollSpeed: z.number().int().min(10).max(120), layoutContractVersion: z.number().int().min(1).max(3).default(2) })
app.put('/api/admin/displays/:displayId/zones', async (request, reply) => {
  const auth = await requirePermission(request, 'device:write')
  const { displayId } = request.params as { displayId: string }
  const parsed = zoneConfigInput.safeParse(request.body)
  if (!parsed.success) throw new ApiError('VALIDATION_ERROR', 'Invalid zone configuration.', 422)
  const data = { ...parsed.data, layoutContractVersion: parsed.data.layoutType ? parsed.data.layoutType === 'V3_SPONSORED' ? 3 : 1 : parsed.data.layoutContractVersion }
  const display = z.uuid().safeParse(displayId).success ? await prisma.display.findUnique({ where: { id: displayId }, select: { supportsSponsoredSlot: true } }) : null
  if (!display) throw notFound('Screen not found.')
  if (data.layoutContractVersion === 3 && !display.supportsSponsoredSlot) throw new ApiError('SPONSORED_SLOT_UNSUPPORTED', 'V3 requires a paired screen heartbeat that confirms sponsored-slot support.', 409)
  const row = await prisma.$transaction(async (tx) => {
    const saved = await tx.displayZoneConfig.upsert({ where: { displayId }, update: data, create: { displayId, ...data } })
    await tx.auditLog.create({ data: { actorId: auth.userId, actorRole: auth.role, action: 'DISPLAY_ZONE_CONFIG_UPDATED', entityType: 'DisplayZoneConfig', entityId: saved.id, after: data, requestId: request.id } })
    return saved
  })
  return ok(request, { ...row, playerSupportsSponsoredSlot: display.supportsSponsoredSlot }, reply)
})
app.get('/api/admin/displays/:displayId/sponsor-slot', async (request, reply) => {
  await requireRoles(request, ['ADMIN', 'SUPER_ADMIN'])
  const { displayId } = request.params as { displayId: string }
  const display = await prisma.display.findUnique({ where: { id: displayId }, select: { id: true, sponsorSlotAuthorization: { select: { campaignId: true, creativeId: true, contractVersion: true, slotId: true } } } })
  if (!display) throw notFound('Display not found')
  const { manifest } = await buildDisplayManifest(displayId, new Date(), { createTrackingLinks: false, includeWithdrawnSponsorCandidates: true })
  const eligibleItems = [...manifest.items, ...(manifest.sponsoredItem ? [manifest.sponsoredItem] : [])]
  const creativeIds = [...new Set(eligibleItems.map(item => item.creativeId))]
  const rows = creativeIds.length ? await prisma.creative.findMany({ where: { id: { in: creativeIds }, status: 'APPROVED', type: { in: ['IMAGE', 'VIDEO'] }, asset: { active: true, url: { startsWith: 'https://' }, checksum: { not: null } } }, select: { id: true, name: true, type: true, status: true, campaignId: true, campaign: { select: { name: true } }, asset: { select: { id: true, url: true, checksum: true, active: true } } } }) : []
  const eligibleCreatives = eligibleV3SponsorEditorOptions(eligibleItems, rows.flatMap(creative => creative.asset ? [{ campaignId: creative.campaignId, campaignName: creative.campaign.name, creativeId: creative.id, creativeName: creative.name, type: creative.type, assetId: creative.asset.id, assetUrl: creative.asset.url, checksum: creative.asset.checksum, approved: creative.status === 'APPROVED', assetActive: creative.asset.active }] : []))
  return ok(request, { displayId, layoutVersion: manifest.layoutVersion, layout: manifest.layout, currentAuthorization: display.sponsorSlotAuthorization, sponsorSlot: manifest.sponsorSlot ?? null, eligibleCreatives }, reply)
})
app.put('/api/admin/displays/:displayId/sponsor-slot', async (request, reply) => {
  const auth = await requireRoles(request, ['ADMIN', 'SUPER_ADMIN'])
  const { displayId } = request.params as { displayId: string }
  const input = bodyOf(request, z.object({ campaignId: z.string().uuid().nullable(), creativeId: z.string().uuid().nullable() }).refine(value => value.campaignId === null ? value.creativeId === null : value.creativeId !== null))
  if (input.campaignId && input.creativeId) {
    const { manifest } = await buildDisplayManifest(displayId, new Date(), { createTrackingLinks: false, includeWithdrawnSponsorCandidates: true })
    const eligible = manifest.layoutVersion === 3 && [...manifest.items, ...(manifest.sponsoredItem ? [manifest.sponsoredItem] : [])].some(item => item.campaignId === input.campaignId && item.creativeId === input.creativeId && item.type.toUpperCase() === 'IMAGE' && item.url.startsWith('https://') && /^[a-f0-9]{64}$/i.test(item.checksum ?? ''))
    if (!eligible) throw new ApiError('SPONSOR_CREATIVE_NOT_ELIGIBLE', 'Sponsor images must be approved, assigned and verifiable for this display', 422)
  }
  const row = await prisma.$transaction(async tx => {
    const screens = await tx.$queryRaw<Array<{ id: string }>>`SELECT id FROM "Display" WHERE id = ${displayId}::uuid FOR UPDATE`
    if (!screens.length) throw notFound('Display not found')
    const existing = await tx.displaySponsorSlotAuthorization.findUnique({ where: { displayId } })
    const row = input.campaignId && input.creativeId ? await tx.displaySponsorSlotAuthorization.upsert({ where: { displayId }, update: { campaignId: input.campaignId, creativeId: input.creativeId, contractVersion: 1, slotId: 'V3_SPONSOR' }, create: { displayId, campaignId: input.campaignId, creativeId: input.creativeId, contractVersion: 1, slotId: 'V3_SPONSOR' } }) : null
    if (!row && existing) await tx.displaySponsorSlotAuthorization.delete({ where: { displayId } })
    await tx.screenOsConfiguration.upsert({ where: { displayId }, create: { displayId, sponsorWithdrawn: !row, revision: 1 }, update: { sponsorWithdrawn: !row, revision: { increment: 1 } } })
    await tx.displayCommand.create({ data: { displayId, commandType: 'SYNC_MANIFEST', payload: { reason: row ? 'SPONSOR_AUTHORIZED' : 'SPONSOR_WITHDRAWN' }, expiresAt: null } })
    await tx.auditLog.create({ data: { actorId: auth.userId, actorRole: auth.role, action: row ? 'V3_SPONSOR_SLOT_AUTHORIZED' : 'V3_SPONSOR_SLOT_REVOKED', entityType: 'DisplaySponsorSlotAuthorization', entityId: row?.id ?? existing?.id ?? displayId, after: { displayId, campaignId: input.campaignId, creativeId: input.creativeId }, requestId: request.id } })
    return row
  })
  return ok(request, row ? { displayId, campaignId: row.campaignId, creativeId: row.creativeId, contractVersion: row.contractVersion, slotId: row.slotId } : { displayId, authorized: false }, reply)
})
app.get('/api/admin/displays/:displayId/commands', async (request, reply) => {
  await requirePermission(request, 'device:read')
  const { displayId } = request.params as { displayId: string }
  const display = await prisma.display.findUnique({ where: { id: displayId }, select: { id: true } })
  if (!display) throw notFound('Screen not found')
  const now = new Date()
  await prisma.displayCommand.updateMany({ where: { displayId, status: { in: DISPLAY_COMMAND_OPEN_STATES }, expiresAt: { lte: now } }, data: { status: 'EXPIRED', failedAt: now, error: 'Command expired before acknowledgement' } })
  const commands = await prisma.displayCommand.findMany({ where: { displayId }, orderBy: { createdAt: 'desc' }, take: 100, select: { id: true, displayId: true, commandType: true, status: true, createdAt: true, deliveredAt: true, startedAt: true, result: true, errorCode: true, acknowledgedAt: true, failedAt: true, cancelledAt: true, expiresAt: true, error: true } })
  return ok(request, asJson(commands.map(command => ({ ...command, error: safeCommandError(command.error) ?? null }))), reply)
})
app.post('/api/admin/displays/:displayId/commands', async (request, reply) => {
  const auth = await requirePermission(request, 'device:write')
  const { displayId } = request.params as { displayId: string }
  const input = bodyOf(request, z.object({ commandType: z.enum(operatorCommandTypes), idempotencyKey: z.string().trim().min(8).max(200) }))
  const display = await prisma.display.findUnique({ where: { id: displayId } })
  if (!display || ['DELETED', 'DISABLED'].includes(display.state)) throw notFound('Screen not found')
  if (!display.deviceTokenHash || display.state === 'UNPAIRED') throw new ApiError('DISPLAY_UNPAIRED', 'Pair this screen before sending device commands', 409)
  const requested = { commandType: input.commandType, payload: null }
  const existing = await prisma.displayCommand.findUnique({ where: { displayId_idempotencyKey: { displayId, idempotencyKey: input.idempotencyKey } } })
  if (existing) {
    if (!sameIdempotentCommand(existing, requested)) throw new ApiError('COMMAND_IDEMPOTENCY_CONFLICT', 'Idempotency key was used for a different command', 409)
    return ok(request, existing, reply)
  }
  if (!displaySupportsCommand(display.supportedCommands, input.commandType)) throw new ApiError('COMMAND_NOT_SUPPORTED', 'This screen has not reported that it can carry out this command', 409)
  try {
    const command = await prisma.$transaction(async tx => {
      const created = await tx.displayCommand.create({ data: { displayId, idempotencyKey: input.idempotencyKey, commandType: input.commandType, expiresAt: commandExpiresAt() } })
      await tx.auditLog.create({ data: { actorId: auth.userId, actorRole: auth.role, action: 'DISPLAY_COMMAND_QUEUED', entityType: 'DisplayCommand', entityId: created.id, after: { commandType: input.commandType, idempotencyKey: input.idempotencyKey, expiresAt: created.expiresAt } as any, requestId: request.id } })
      return created
    })
    return ok(request, command, reply)
  } catch (error: any) {
    if (error?.code !== 'P2002') throw error
    const duplicate = await prisma.displayCommand.findUnique({ where: { displayId_idempotencyKey: { displayId, idempotencyKey: input.idempotencyKey } } })
    if (!duplicate || !sameIdempotentCommand(duplicate, requested)) throw new ApiError('COMMAND_IDEMPOTENCY_CONFLICT', 'Idempotency key was used for a different command', 409)
    return ok(request, duplicate, reply)
  }
})
app.post('/api/admin/displays/:displayId/commands/:commandId/cancel', async (request, reply) => {
  const auth = await requirePermission(request, 'device:write')
  const { displayId, commandId } = request.params as { displayId: string; commandId: string }
  const command = await prisma.displayCommand.findFirst({ where: { id: commandId, displayId } })
  if (!command) throw notFound('Command not found')
  if (command.status !== 'QUEUED') throw new ApiError('COMMAND_STATE_CONFLICT', 'Only commands not yet delivered to the screen can be cancelled', 409)
  const cancelled = await prisma.$transaction(async tx => {
    const updated = await tx.displayCommand.updateMany({ where: { id: commandId, displayId, status: 'QUEUED' }, data: { status: 'CANCELLED', cancelledAt: new Date() } })
    if (updated.count !== 1) throw new ApiError('COMMAND_STATE_CONFLICT', 'Command was delivered before cancellation completed', 409)
    const saved = await tx.displayCommand.findUniqueOrThrow({ where: { id: commandId } })
    await tx.auditLog.create({ data: { actorId: auth.userId, actorRole: auth.role, action: 'DISPLAY_COMMAND_CANCELLED', entityType: 'DisplayCommand', entityId: commandId, before: { status: command.status } as any, after: { status: saved.status, cancelledAt: saved.cancelledAt } as any, requestId: request.id } })
    return saved
  })
  return ok(request, cancelled, reply)
})


registerScreenOs(app)
registerOperations(app)
registerAdminManagement(app)
registerAssetRoutes(app)
registerMoneyRoutes(app)
registerFinanceRoutes(app)
registerHiringRoutes(app, visitorIp)
registerNetworkOperations(app)
app.register(registerPartnerRuntime)
registerAssignments(app)
registerSupportCases(app)
registerScreenEvents(app)
registerRadius(app)
registerIdentityChanges(app)
registerDriverConsent(app)
registerPulse(app)
registerLink(app)
registerLiveTracking(app, { where: listedDisplays })

app.setErrorHandler((error, request, reply) => {
  const prismaCode = error instanceof Prisma.PrismaClientKnownRequestError ? error.code : undefined
  const databaseUnavailable = error instanceof Prisma.PrismaClientInitializationError || ['P1001', 'P1002'].includes(prismaCode ?? '')
  const databaseSchemaDrift = ['P2021', 'P2022'].includes(prismaCode ?? '')
  // Keep full request correlation inside server logs; do not expose raw SQL,
  // connection strings or Prisma's internal error text to browser clients.
  request.log.error({ err: error, prismaCode, requestId: request.id }, 'request failed')
  const status = error instanceof ApiError ? error.statusCode
    : error instanceof z.ZodError ? 422
    : ['P2034', 'P2002'].includes(prismaCode ?? '') || (prismaCode === 'P2010' && (error as { meta?: { code?: string } }).meta?.code === '40001') ? 409
    : databaseUnavailable || databaseSchemaDrift ? 503 : 500
  const code = error instanceof ApiError ? error.code
    : databaseUnavailable ? 'DATABASE_UNAVAILABLE'
    : databaseSchemaDrift ? 'DATABASE_SCHEMA_MISMATCH'
    : 'INTERNAL_ERROR'
  const message = error instanceof ApiError ? error.message
    : databaseUnavailable ? 'Database temporarily unavailable. Contact support with the request ID.'
    : databaseSchemaDrift ? 'Database schema requires operator attention. Contact support with the request ID.'
    : status === 500 ? 'Internal server error'
    : error instanceof Error ? error.message : 'Request failed'
  reply.status(status).send({ data: null, error: { code, message }, requestId: request.id })
})

export { app }
