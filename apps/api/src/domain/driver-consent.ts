import { createHash } from 'node:crypto'
import type { Prisma } from '@prisma/client'
import { CONSENT_DOCUMENTS, CONSENT_PURPOSES, consentEnforcedFrom, retentionPolicyApproved, type ConsentLocale, type ConsentPurpose } from './consent-documents.js'

export type ConsentState = 'GRANTED' | 'MISSING' | 'WITHDRAWN' | 'OUTDATED'

/** Production collects consent only for legally approved wording and retention. */
export function consentCollectable(purpose: ConsentPurpose, nodeEnv = process.env.NODE_ENV) {
  return nodeEnv !== 'production' || (retentionPolicyApproved && CONSENT_DOCUMENTS[purpose].status === 'APPROVED')
}

export function consentHash(purpose: ConsentPurpose, locale: ConsentLocale) {
  const { version, text } = CONSENT_DOCUMENTS[purpose]
  return createHash('sha256').update(`${purpose}\n${version}\n${locale}\n${text[locale].title}\n${text[locale].body}`).digest('hex')
}

/** Whether versioned consent is mandatory yet. Always outside production. */
export function consentEnforced(nodeEnv = process.env.NODE_ENV, now = new Date(), from: string | null = consentEnforcedFrom) {
  if (nodeEnv !== 'production') return true
  return from !== null && now >= new Date(from) && CONSENT_PURPOSES.every(purpose => consentCollectable(purpose, nodeEnv))
}

export async function consentStates(db: Prisma.TransactionClient, driverId: string) {
  const events = await db.driverConsentEvent.findMany({ where: { driverId }, orderBy: { sequence: 'desc' }, distinct: ['purpose'] })
  return CONSENT_PURPOSES.map(purpose => {
    const latest = events.find(event => event.purpose === purpose)
    // The hash is checked too, so approved wording that replaces a draft has to be agreed again.
    const current = latest && latest.version === CONSENT_DOCUMENTS[purpose].version && latest.locale in CONSENT_DOCUMENTS[purpose].text && latest.contentHash === consentHash(purpose, latest.locale as ConsentLocale)
    const state: ConsentState = !latest ? 'MISSING' : latest.action === 'WITHDRAWN' ? 'WITHDRAWN'
      : !current || !consentCollectable(purpose) ? 'OUTDATED' : 'GRANTED'
    return { purpose, state, changedAt: latest?.createdAt ?? null }
  })
}

/** Purposes that stop the driver: any not currently granted once enforced, before that only a withdrawal. */
export async function missingConsents(db: Prisma.TransactionClient, driverId: string, required: readonly ConsentPurpose[] = CONSENT_PURPOSES) {
  const enforced = consentEnforced()
  return (await consentStates(db, driverId)).filter(row => required.includes(row.purpose) && (enforced ? row.state !== 'GRANTED' : row.state === 'WITHDRAWN')).map(row => row.purpose)
}

/** The permission rule in force before consent is enforced: the earlier grant time of both, or null. */
export async function permissionsGrantedSince(db: Prisma.TransactionClient, driverId: string) {
  const grants = await db.driverPermissionGrant.findMany({ where: { driverId, permission: { in: [...CONSENT_PURPOSES] }, granted: true, revokedAt: null } })
  return new Set(grants.map(grant => grant.permission)).size === CONSENT_PURPOSES.length ? new Date(Math.max(...grants.map(grant => +(grant.grantedAt ?? grant.updatedAt)))) : null
}

/** Since when location may be kept and shown, or null when it may not be. */
export async function trackingConsentedSince(db: Prisma.TransactionClient, driverId: string) {
  const states = await consentStates(db, driverId)
  const granted = states.every(row => row.state === 'GRANTED') ? new Date(Math.max(...states.map(row => +row.changedAt!))) : null
  if (consentEnforced()) return granted
  if (states.some(row => row.state === 'WITHDRAWN')) return null
  return granted ?? permissionsGrantedSince(db, driverId)
}

/** Points recorded before this were captured without consent and are not kept, even if it was given later. */
export async function keepPointsSince(db: Prisma.TransactionClient, driverId: string) {
  const granted = (await consentStates(db, driverId)).filter(row => row.state === 'GRANTED')
  return new Date(Math.max(0, ...granted.map(row => +row.changedAt!)))
}

/** Whether consent allowed collecting at a past moment, from the history, so earlier captures survive later changes. */
export async function captureAllowed(db: Prisma.TransactionClient, driverId: string) {
  const events = await db.driverConsentEvent.findMany({ where: { driverId }, orderBy: { sequence: 'asc' }, select: { purpose: true, action: true, createdAt: true } })
  const revoked = await db.driverPermissionGrant.findMany({ where: { driverId, permission: { in: [...CONSENT_PURPOSES] }, revokedAt: { not: null } }, select: { permission: true, revokedAt: true } })
  return (at: Date) => CONSENT_PURPOSES.every(purpose => {
    const latest = events.filter(event => event.purpose === purpose && event.createdAt <= at).at(-1)
    // Nothing recorded yet counts only while consent was not mandatory: the earlier permission rule applied.
    return latest ? latest.action === 'GRANTED' : !consentEnforced(process.env.NODE_ENV, at) && !revoked.some(grant => grant.permission === purpose && grant.revokedAt! <= at)
  })
}

/**
 * Point times come from the phone and consent times from the server. The app sends its clock with each
 * request, so a cutoff can be moved onto that clock before the two are compared. Without the header
 * (older apps) the cutoff is used as it is.
 */
export const PHONE_CLOCK_LIMIT_MS = 10 * 60_000
export const phoneClockBeyondCorrection = (phoneNow: unknown, now = Date.now()) => Number(phoneNow) > 0 && Math.abs(now - Number(phoneNow)) > PHONE_CLOCK_LIMIT_MS
export function onPhoneClock(serverMs: number, phoneNow: unknown, now = Date.now()) {
  const sent = Number(phoneNow)
  if (!Number.isFinite(sent) || sent <= 0) return serverMs
  return serverMs - Math.max(-PHONE_CLOCK_LIMIT_MS, Math.min(PHONE_CLOCK_LIMIT_MS, now - sent))
}

/**
 * Serialises consent changes with duty and shift starts for one driver. It writes the row, so a
 * serializable transaction that read before a withdrawal committed fails instead of carrying on.
 */
export async function lockDriver(tx: Prisma.TransactionClient, driverId: string) {
  await tx.$executeRaw`UPDATE "Driver" SET "id" = "id" WHERE "id" = ${driverId}::uuid`
  // Share the advisory lock used by compensation with mobility events and payout checks.
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${driverId}))`
}
