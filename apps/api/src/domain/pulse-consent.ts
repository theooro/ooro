import { createHash } from 'node:crypto'
import type { Prisma } from '@prisma/client'
import { retentionPolicyApproved } from './consent-documents.js'
import type { PulseConfig } from './pulse.js'

/**
 * Pulse consent is its own purpose in the versioned consent history, deliberately outside
 * CONSENT_PURPOSES: refusing or withdrawing it never stops duty, playback or connectivity.
 *
 * DRAFT wording, English only, not legally reviewed. As with the other consent documents, production
 * cannot collect it until the wording and the retention policy are marked approved in source.
 */
export const PULSE_PURPOSE = 'PULSE'
export const PULSE_CONSENT_VERSION = 1
const PULSE_CONSENT_STATUS: 'DRAFT' | 'APPROVED' = 'DRAFT'

/** The periods are part of the wording, so changing them asks every driver again. */
export function pulseDocument(config: PulseConfig) {
  return {
    title: 'Pulse trip insights (optional)',
    body: 'If you agree, OORO records your phone’s location and speed while you are on duty and turns it into a private summary of each trip: distance, duration, speed and how much of the trip could be measured. '
      + 'You see your own summaries, and authorised OORO operations staff see the figures for each trip. Advertisers never see them. They do not change your pay and are not used to penalise you. '
      + `Location points are deleted after ${config.sampleRetentionDays} days and trip summaries after ${config.summaryRetentionDays} days. `
      + `You can withdraw at any time${config.deleteOnWithdrawal ? ', which also deletes your Pulse data' : ''}. You can stay on duty without agreeing.`,
  }
}

export function pulseConsentHash(config: PulseConfig) {
  const { title, body } = pulseDocument(config)
  return createHash('sha256').update(`${PULSE_PURPOSE}\n${PULSE_CONSENT_VERSION}\nen\n${title}\n${body}`).digest('hex')
}

export const pulseConsentCollectable = (nodeEnv = process.env.NODE_ENV) =>
  nodeEnv !== 'production' || (retentionPolicyApproved && (PULSE_CONSENT_STATUS as string) === 'APPROVED')

export async function pulseConsent(db: Prisma.TransactionClient, driverId: string, config: PulseConfig) {
  const latest = await db.driverConsentEvent.findFirst({ where: { driverId, purpose: PULSE_PURPOSE }, orderBy: { sequence: 'desc' } })
  const state = !latest ? 'MISSING' as const : latest.action === 'WITHDRAWN' ? 'WITHDRAWN' as const
    : latest.contentHash === pulseConsentHash(config) && pulseConsentCollectable() ? 'GRANTED' as const : 'OUTDATED' as const
  return { state, latest }
}
