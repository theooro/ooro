import assert from 'node:assert/strict'
import test from 'node:test'
import { CONSENT_DOCUMENTS, CONSENT_LOCALES, CONSENT_PURPOSES } from './consent-documents.js'
import { consentCollectable, consentHash } from './driver-consent.js'

test('production collects no consent while wording or retention is unapproved', () => {
  for (const purpose of CONSENT_PURPOSES) {
    assert.equal(CONSENT_DOCUMENTS[purpose].status, 'DRAFT')
    assert.equal(consentCollectable(purpose, 'production'), false)
    assert.equal(consentCollectable(purpose, 'test'), true)
  }
})

test('every purpose has wording in every language, and changing it needs a new version', () => {
  const hashes = CONSENT_PURPOSES.flatMap(purpose => CONSENT_LOCALES.map(locale => `${purpose} v${CONSENT_DOCUMENTS[purpose].version} ${locale} ${consentHash(purpose, locale).slice(0, 12)}`))
  assert.deepEqual(hashes, PINNED)
})

const PINNED = ["LOCATION v1 en f332210b6a02","LOCATION v1 kn 56882a5033d6","LOCATION v1 te e7eb5348580a","LOCATION v1 hi 6a4117f066cc","DATA_PROCESSING v1 en d17f0b55a586","DATA_PROCESSING v1 kn e8f90e77081b","DATA_PROCESSING v1 te 977ccef6cc98","DATA_PROCESSING v1 hi 292c68408a64"]
