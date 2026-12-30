import assert from 'node:assert/strict'
import test from 'node:test'
import { createHash, randomUUID } from 'node:crypto'
import sharp from 'sharp'
import { config } from './config.js'
import { prisma } from './prisma.js'
import { assertDocumentReviewable, completeGuardDutyDocument, pollGuardDutyDocuments } from './domain/document-guardduty.js'
import type { PrivateDocumentStorage } from './domain/document-storage.js'

const enabled = process.env.OORO_DOCUMENT_GUARDDUTY_TESTS === 'true' && /^postgresql:\/\/[^@]+@127\.0\.0\.1:56513\/ooro_test_infra(?:\?|$)/.test(process.env.DATABASE_URL ?? '')
const original = { ...config }
test.before(() => { if (enabled) Object.assign(config, { documentGuardDutyEnabled: true, documentScanMode: 'guardduty', documentStorageMode: 's3', documentStorageRegion: 'ap-south-1', documentStorageBucket: 'synthetic-private', documentStorageOwnerAccountId: '123456789012', documentStorageEndpoint: '', documentReviewAccessKeyId: 'synthetic-review', documentReviewSecretAccessKey: 'synthetic-review-secret' }) })
test.after(async () => { Object.assign(config, original); await prisma.$disconnect() })

async function fixture(contentType = 'image/png') {
  const user = await prisma.user.create({ data: { email: `infra-${randomUUID()}@example.test`, role: 'DRIVER', driver: { create: {} } }, include: { driver: true } })
  const driverId = user.driver!.id
  await prisma.driverPermissionGrant.create({ data: { driverId, permission: 'KYC_PROCESSING', granted: true, grantedAt: new Date(), source: 'SYNTHETIC_TEST' } })
  const bytes = contentType === 'image/png' ? await sharp({ create: { width: 3, height: 3, channels: 3, background: '#fff' } }).png().toBuffer() : Buffer.from('%PDF-1.7\n%%EOF')
  const session = await prisma.documentUploadSession.create({ data: { driverId, documentType: 'PAN', objectKey: `drivers/${driverId}/${randomUUID()}`, contentType, sizeBytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex'), expiresAt: new Date(Date.now() + 60_000) } })
  let outcome: string | null = null
  const checkedVersions: string[] = []
  const storage: PrivateDocumentStorage = {
    put: async () => ({ sha256: session.sha256 }),
    get: async (key, options) => { assert.equal(key, session.objectKey); assert.equal(options?.versionId, 'v-original'); assert.equal(options?.maxBytes, bytes.length); return bytes },
    signedReadUrl: async (_key, _expires, version) => `synthetic://${version}`,
    uploadedVersion: async () => ({ bucket: 'synthetic-private', versionId: 'v-original', contentType, sizeBytes: bytes.length }),
    versionScanResult: async (key, version) => { assert.equal(key, session.objectKey); checkedVersions.push(version); return outcome },
  }
  const complete = () => completeGuardDutyDocument(prisma, storage, session, {}, 'synthetic-request')
  const cleanUp = () => prisma.user.delete({ where: { id: user.id } })
  return { driverId, bytes, session, storage, complete, cleanUp, checkedVersions, setOutcome: (value: string | null) => { outcome = value } }
}

test('GuardDuty completion persists exact-version quarantine; concurrent polling records one clean decision', { skip: !enabled }, async () => {
  const f = await fixture()
  try {
    const document = await f.complete()
    assert.equal(document.scanStatus, 'PENDING_SCAN')
    assert.equal(document.storageVersionId, 'v-original')
    assert.equal(document.formatValidated, true)
    await assert.rejects(assertDocumentReviewable(document, f.storage), /malware-scanned/)
    await assert.rejects(f.complete(), /already been submitted/)
    assert.equal(await prisma.kycDocument.count({ where: { driverId: f.driverId } }), 1)
    f.setOutcome('NO_THREATS_FOUND')
    await Promise.all([pollGuardDutyDocuments(prisma, f.storage), pollGuardDutyDocuments(prisma, f.storage)])
    const clean = await prisma.kycDocument.findUniqueOrThrow({ where: { id: document.id } })
    assert.equal(clean.scanStatus, 'CLEAN')
    await assertDocumentReviewable(clean, f.storage)
    assert.ok(f.checkedVersions.every(version => version === 'v-original'))
    assert.equal(await prisma.auditLog.count({ where: { entityId: document.id, action: 'KYC_DOCUMENT_SCAN_RESULT' } }), 1)
    f.setOutcome('THREATS_FOUND')
    await assert.rejects(assertDocumentReviewable(clean, f.storage), /clean object version/)
  } finally { await f.cleanUp() }
})

test('threat, missing tag and timeout stay quarantined; operations alerts deduplicate without document contents', { skip: !enabled }, async () => {
  for (const result of ['THREATS_FOUND', null]) {
    const f = await fixture()
    try {
      const doc = await f.complete()
      f.setOutcome(result)
      if (result === null) {
        await pollGuardDutyDocuments(prisma, f.storage)
        assert.equal((await prisma.kycDocument.findUniqueOrThrow({ where: { id: doc.id } })).scanStatus, 'PENDING_SCAN')
      }
      await pollGuardDutyDocuments(prisma, f.storage, new Date(Date.now() + 16 * 60_000))
      await pollGuardDutyDocuments(prisma, f.storage, new Date(Date.now() + 17 * 60_000))
      const blocked = await prisma.kycDocument.findUniqueOrThrow({ where: { id: doc.id } })
      assert.equal(blocked.scanStatus, result === null ? 'SCAN_FAILED' : 'INFECTED')
      assert.equal(await prisma.notification.count({ where: { dedupeKey: `document-scan:${doc.id}` } }), 1)
      await assert.rejects(assertDocumentReviewable(blocked, f.storage), /malware-scanned/)
    } finally { await f.cleanUp() }
  }
})

test('unsupported PDF is retained but never made reviewable, and withdrawn consent blocks submission', { skip: !enabled }, async () => {
  const f = await fixture('application/pdf')
  try {
    await prisma.driverPermissionGrant.update({ where: { driverId_permission: { driverId: f.driverId, permission: 'KYC_PROCESSING' } }, data: { granted: false, revokedAt: new Date() } })
    await assert.rejects(f.complete(), /consent is required/)
    await prisma.driverPermissionGrant.update({ where: { driverId_permission: { driverId: f.driverId, permission: 'KYC_PROCESSING' } }, data: { granted: true, revokedAt: null } })
    const doc = await f.complete()
    assert.equal(doc.scanStatus, 'UNSUPPORTED_FORMAT')
    assert.equal(doc.storageVersionId, 'v-original')
    f.setOutcome('NO_THREATS_FOUND')
    await pollGuardDutyDocuments(prisma, f.storage)
    assert.equal((await prisma.kycDocument.findUniqueOrThrow({ where: { id: doc.id } })).scanStatus, 'UNSUPPORTED_FORMAT')
    assert.equal(await prisma.notification.count({ where: { dedupeKey: `document-scan:${doc.id}` } }), 1)
  } finally { await f.cleanUp() }
})

test('permission withdrawn during object validation prevents completion without deleting the queued upload', { skip: !enabled }, async () => {
  const f = await fixture()
  const read = f.storage.get
  f.storage.get = async (key, options) => {
    const content = await read(key, options)
    await prisma.driverPermissionGrant.update({ where: { driverId_permission: { driverId: f.driverId, permission: 'KYC_PROCESSING' } }, data: { granted: false, revokedAt: new Date() } })
    return content
  }
  try {
    await assert.rejects(f.complete(), /consent is required/)
    assert.equal(await prisma.kycDocument.count({ where: { driverId: f.driverId } }), 0)
    assert.equal((await prisma.documentUploadSession.findUniqueOrThrow({ where: { id: f.session.id } })).status, 'ISSUED')
  } finally { await f.cleanUp() }
})
