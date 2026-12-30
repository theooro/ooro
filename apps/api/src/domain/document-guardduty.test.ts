import assert from 'node:assert/strict'
import { Readable } from 'node:stream'
import test from 'node:test'
import { S3Client } from '@aws-sdk/client-s3'
import sharp from 'sharp'
import { config } from '../config.js'
import { assertDocumentReviewable, assertGuardDutyConfigured } from './document-guardduty.js'
import { S3PrivateDocumentStorage } from './document-storage.js'
import { validatePrivateDocumentImage } from './document-format.js'

const configured = () => Object.assign(config, { documentGuardDutyEnabled: true, documentScanMode: 'guardduty', documentStorageMode: 's3', documentStorageRegion: 'ap-south-1', documentStorageBucket: 'synthetic-private', documentStorageOwnerAccountId: '123456789012', documentStorageEndpoint: '', documentReviewAccessKeyId: 'synthetic-review', documentReviewSecretAccessKey: 'synthetic-review-secret' })

test('GuardDuty pilot is disabled by default and rejects mismatched ownership/region/custom endpoints', () => {
  const original = { ...config }
  try {
    configured()
    config.documentGuardDutyEnabled = false
    assert.throws(assertGuardDutyConfigured, /unavailable/)
    for (const change of [{ documentStorageRegion: 'auto' }, { documentStorageOwnerAccountId: '' }, { documentStorageEndpoint: 'http://127.0.0.1' }]) {
      configured(); Object.assign(config, change)
      assert.throws(assertGuardDutyConfigured, /unavailable/)
    }
    configured(); assert.doesNotThrow(assertGuardDutyConfigured)
  } finally { Object.assign(config, original) }
})

test('actual decoder rejects corrupt, mismatched, PDF and oversized-dimension content', async () => {
  const png = await sharp({ create: { width: 2, height: 2, channels: 3, background: '#ffffff' } }).png().toBuffer()
  assert.equal(await validatePrivateDocumentImage(png, 'image/png'), true)
  assert.equal(await validatePrivateDocumentImage(png, 'image/jpeg'), false)
  assert.equal(await validatePrivateDocumentImage(png.subarray(0, 36), 'image/png'), false)
  assert.equal(await validatePrivateDocumentImage(Buffer.from('%PDF-1.7\n%%EOF'), 'application/pdf'), false)
  const oversized = Buffer.from(png)
  oversized.writeUInt32BE(20_000, 16); oversized.writeUInt32BE(20_000, 20)
  assert.equal(await validatePrivateDocumentImage(oversized, 'image/png'), false)
})

test('S3 scan polling binds account, key and version, refusing a result for a different version', async () => {
  const original = { ...config }; configured()
  const calls: Array<Record<string, unknown>> = []
  let response = { VersionId: 'v1', TagSet: [{ Key: 'GuardDutyMalwareScanStatus', Value: 'NO_THREATS_FOUND' }] }
  const client = new S3Client({ region: 'ap-south-1' })
  Object.assign(client, { send: async (command: { input: Record<string, unknown> }) => { calls.push(command.input); return response } })
  try {
    const storage = new S3PrivateDocumentStorage(client)
    assert.equal(await storage.versionScanResult('opaque-key', 'v1'), 'NO_THREATS_FOUND')
    assert.deepEqual(calls[0], { Bucket: 'synthetic-private', Key: 'opaque-key', VersionId: 'v1', ExpectedBucketOwner: '123456789012' })
    response = { ...response, VersionId: 'v2' }
    await assert.rejects(storage.versionScanResult('opaque-key', 'v1'), /requested object version/)
  } finally { Object.assign(config, original); client.destroy() }
})

test('unknown content length is bounded while streaming and the requested version cannot change', async () => {
  const original = { ...config }; configured()
  const client = new S3Client({ region: 'ap-south-1' })
  let version = 'v1'
  let input: Record<string, unknown> = {}
  Object.assign(client, { send: async (command: { input: Record<string, unknown> }) => { input = command.input; return { VersionId: version, Body: Readable.from([Buffer.alloc(4), Buffer.alloc(4)]) } } })
  try {
    const storage = new S3PrivateDocumentStorage(client)
    await assert.rejects(storage.get('key', { versionId: 'v1', maxBytes: 5 }), /permitted size/)
    assert.equal(input.VersionId, 'v1')
    version = 'v2'
    await assert.rejects(storage.get('key', { versionId: 'v1', maxBytes: 20 }), /another object version/)
  } finally { Object.assign(config, original); client.destroy() }
})

test('review requires validated format and a fresh exact-version clean result, not a client clean claim', async () => {
  const original = { ...config }; configured()
  let outcome: string | null = null
  const document = { scanStatus: 'CLEAN', scanProvider: 'GUARDDUTY', formatValidated: true, storageBucket: 'synthetic-private', storageKey: 'key', storageVersionId: 'v1' }
  const storage = { get: async () => Buffer.alloc(0), put: async () => ({ sha256: '' }), signedReadUrl: async () => '', versionScanResult: async (_key: string, version: string) => { assert.equal(version, 'v1'); return outcome } }
  try {
    for (const blocked of [null, 'THREATS_FOUND', 'UNSUPPORTED', 'ACCESS_DENIED', 'FAILED', 'unrecognized']) {
      outcome = blocked
      await assert.rejects(assertDocumentReviewable(document, storage), /clean object version/)
    }
    outcome = 'NO_THREATS_FOUND'
    await assertDocumentReviewable(document, storage)
    await assert.rejects(assertDocumentReviewable({ ...document, formatValidated: false }, storage), /clean object version/)
    await assert.rejects(assertDocumentReviewable({ ...document, scanStatus: 'PENDING_SCAN' }, storage), /malware-scanned/)
    await assertDocumentReviewable({ ...document, scanProvider: null }, storage)
  } finally { Object.assign(config, original) }
})

test('review URL uses separate review credentials and contains the immutable object version', async () => {
  const original = { ...config }; configured()
  try {
    const storage = new S3PrivateDocumentStorage()
    const signed = new URL(await storage.signedReadUrl('opaque-key', new Date(Date.now() + 60_000), 'v-original'))
    assert.equal(signed.searchParams.get('versionId'), 'v-original')
    assert.ok(signed.searchParams.get('X-Amz-Credential')?.startsWith('synthetic-review/'))
    assert.equal(signed.searchParams.get('x-amz-expected-bucket-owner'), '123456789012')
  } finally { Object.assign(config, original) }
})
