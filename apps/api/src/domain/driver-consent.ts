import { createHash } from 'node:crypto'
import type { Prisma } from '@prisma/client'
import { CONSENT_DOCUMENTS, CONSENT_PURPOSES, retentionPolicyApproved, type ConsentLocale, type ConsentPurpose } from './consent-documents.js'

export type ConsentState = 'GRANTED' | 'MISSING' | 'WITHDRAWN' | 'OUTDATED'

/** Production collects consent only for legally approved wording and retention. */
export function consentCollectable(purpose: ConsentPurpose, nodeEnv = process.env.NODE_ENV) {
  return nodeEnv !== 'production' || (retentionPolicyApproved && CONSENT_DOCUMENTS[purpose].status === 'APPROVED')
}

export function consentHash(purpose: ConsentPurpose, locale: ConsentLocale) {
  const { version, text } = CONSENT_DOCUMENTS[purpose]
  return createHash('sha256').update(`${purpose}\n${version}\n${locale}\n${text[locale].title}\n${text[locale].body}`).digest('hex')
}

export async function consentStates(db: Prisma.TransactionClient, driverId: string) {
  const events = await db.driverConsentEvent.findMany({ where: { driverId }, orderBy: { sequence: 'desc' }, distinct: ['purpose'] })
  return CONSENT_PURPOSES.map(purpose => {
    const latest = events.find(event => event.purpose === purpose)
    const state: ConsentState = !latest ? 'MISSING' : latest.action === 'WITHDRAWN' ? 'WITHDRAWN'
      : latest.version !== CONSENT_DOCUMENTS[purpose].version || !consentCollectable(purpose) ? 'OUTDATED' : 'GRANTED'
    return { purpose, state, changedAt: latest?.createdAt ?? null }
  })
}

export async function missingConsents(db: Prisma.TransactionClient, driverId: string, required: readonly ConsentPurpose[] = CONSENT_PURPOSES) {
  return (await consentStates(db, driverId)).filter(row => required.includes(row.purpose) && row.state !== 'GRANTED').map(row => row.purpose)
}

/** Since when location may be kept: the later of the two current grants, or null while either is absent. */
export async function trackingConsentedSince(db: Prisma.TransactionClient, driverId: string) {
  const states = await consentStates(db, driverId)
  return states.every(row => row.state === 'GRANTED') ? new Date(Math.max(...states.map(row => +row.changedAt!))) : null
}

/** Serialises consent changes with duty starts for one driver. */
export async function lockDriver(tx: Prisma.TransactionClient, driverId: string) {
  await tx.$queryRaw`SELECT 1 FROM "Driver" WHERE "id" = ${driverId}::uuid FOR UPDATE`
}
