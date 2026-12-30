import test from 'node:test'
import assert from 'node:assert/strict'
import type { PrismaClient } from '@prisma/client'
import { getDriverActivationEligibility } from './driver-activation.js'
import { consentHash } from './driver-consent.js'

type FakeDriver = {
  id: string
  onboardingStatus: string
  user: { accountStatus: string }
  documents: Array<{ documentType: string; status: string }>
  vehicles: Array<{ id: string; status: string; displays: Array<{ id: string; state: string }> }>
  consents: Array<{ agreementVersionId: string; revokedAt: Date | null }>
  consentEvents: Array<{ purpose: string; version: number; action: string; createdAt: Date; locale: string; contentHash: string }>
  beneficiaries: unknown[]
}

function fakePrisma(overrides: Partial<FakeDriver> = {}): PrismaClient {
  const driver = { id: 'driver-1', onboardingStatus: 'APPROVED', user: { accountStatus: 'ACTIVE' }, documents: [{ documentType: 'AADHAAR', status: 'VERIFIED' }, { documentType: 'PAN', status: 'VERIFIED' }, { documentType: 'DRIVING_LICENCE', status: 'VERIFIED' }, { documentType: 'RC', status: 'VERIFIED' }], vehicles: [{ id: 'vehicle-1', status: 'VERIFIED', displays: [{ id: 'display-1', state: 'READY' }] }], consents: [{ agreementVersionId: 'agreement-1', revokedAt: null }], consentEvents: (['LOCATION', 'DATA_PROCESSING'] as const).map(purpose => ({ purpose, locale: 'en', contentHash: consentHash(purpose, 'en'), version: 1, action: 'GRANTED', createdAt: new Date() })), beneficiaries: [], ...overrides }
  return { driver: { findUnique: async () => driver }, driverConsentEvent: { findMany: async () => driver.consentEvents }, agreementVersion: { findMany: async () => [{ id: 'agreement-1', type: 'DRIVER', version: '1' }] } } as unknown as PrismaClient
}

test('activation is eligible only when approval, documents, consent, permissions and vehicle pass', async () => {
  const result = await getDriverActivationEligibility(fakePrisma(), 'driver-1')
  assert.equal(result.eligible, true)
  assert.equal(result.advertisingEligible, true)
})

test('incomplete KYC blocks activation and exposes safe reason codes', async () => {
  const result = await getDriverActivationEligibility(fakePrisma({ documents: [] }), 'driver-1')
  assert.equal(result.eligible, false)
  assert.deepEqual(result.missingDocuments, ['AADHAAR', 'PAN', 'DRIVING_LICENCE', 'RC'])
  assert.ok(result.reasons.includes('DOCUMENTS_INCOMPLETE'))
})

test('revoked consent and suspended accounts block activation', async () => {
  const consentResult = await getDriverActivationEligibility(fakePrisma({ consents: [{ agreementVersionId: 'agreement-1', revokedAt: new Date() }] }), 'driver-1')
  assert.ok(consentResult.reasons.includes('AGREEMENTS_INCOMPLETE'))
  const suspendedResult = await getDriverActivationEligibility(fakePrisma({ user: { accountStatus: 'SUSPENDED' } }), 'driver-1')
  assert.ok(suspendedResult.reasons.includes('ACCOUNT_NOT_APPROVED'))
})

test('missing, withdrawn and outdated consent each block duty', async () => {
  const event = (purpose: string, action = 'GRANTED', version = 1) => ({ purpose, locale: 'en', contentHash: consentHash(purpose as 'LOCATION' | 'DATA_PROCESSING', 'en'), version, action, createdAt: new Date() })
  for (const consentEvents of [[event('LOCATION')], [event('LOCATION'), event('DATA_PROCESSING', 'WITHDRAWN')], [event('LOCATION'), event('DATA_PROCESSING', 'GRANTED', 0)]]) {
    const result = await getDriverActivationEligibility(fakePrisma({ consentEvents }), 'driver-1')
    assert.deepEqual(result.missingConsents, ['DATA_PROCESSING'])
    assert.ok(result.reasons.includes('CONSENT_REQUIRED'))
  }
})
