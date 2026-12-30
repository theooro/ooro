import { createHash } from 'node:crypto'
import type { DocumentUploadSession, KycDocument, Prisma, PrismaClient } from '@prisma/client'
import { config } from '../config.js'
import { ApiError } from '../errors.js'
import type { PrivateDocumentStorage } from './document-storage.js'
import { validatePrivateDocumentImage } from './document-format.js'

const SCAN_DEADLINE_MS = 15 * 60_000
const MAX_DOCUMENT_BYTES = 10 * 1024 * 1024
const terminalScans = new Map([
  ['NO_THREATS_FOUND', 'CLEAN'], ['THREATS_FOUND', 'INFECTED'],
  ['UNSUPPORTED', 'SCAN_FAILED'], ['ACCESS_DENIED', 'SCAN_FAILED'], ['FAILED', 'SCAN_FAILED'],
])

export function assertGuardDutyConfigured() {
  if (!config.documentGuardDutyEnabled || config.documentScanMode !== 'guardduty' || config.documentStorageMode !== 's3'
    || config.documentStorageRegion !== 'ap-south-1' || !config.documentStorageBucket || config.documentStorageEndpoint
    || !/^\d{12}$/.test(config.documentStorageOwnerAccountId) || !config.documentReviewAccessKeyId || !config.documentReviewSecretAccessKey
    || config.documentReviewAccessKeyId === config.documentStorageAccessKeyId) {
    throw new ApiError('DOCUMENT_SCAN_NOT_CONFIGURED', 'Versioned private document scanning is unavailable', 503)
  }
}

export async function authorizeGuardDutyUpload(db: Pick<PrismaClient, 'driverPermissionGrant'>, driverId: string) {
  assertGuardDutyConfigured()
  const permission = await db.driverPermissionGrant.findUnique({ where: { driverId_permission: { driverId, permission: 'KYC_PROCESSING' } } })
  if (!permission?.granted || permission.revokedAt) throw new ApiError('DOCUMENT_CONSENT_REQUIRED', 'Document processing consent is required', 403)
}

async function blockedAlert(tx: Prisma.TransactionClient, documentId: string, scanStatus: string) {
  await tx.notification.upsert({ where: { dedupeKey: `document-scan:${documentId}` },
    create: { audience: 'STAFF', type: 'DOCUMENT_SCAN_BLOCKED', severity: 'WARNING', title: 'Private document scan blocked', body: `Document ${documentId} requires a safe reupload or storage investigation (${scanStatus}).`, dedupeKey: `document-scan:${documentId}` }, update: {} })
}

export async function completeGuardDutyDocument(db: PrismaClient, storage: PrivateDocumentStorage, session: DocumentUploadSession,
  input: { maskedDocumentNumber?: string; expiresAt?: Date; contentBase64?: string }, requestId?: string) {
  await authorizeGuardDutyUpload(db, session.driverId)
  if (input.contentBase64 || !storage.uploadedVersion || !storage.versionScanResult) throw new ApiError('DOCUMENT_UPLOAD_MODE_INVALID', 'Documents must use versioned private storage', 422)
  const version = await storage.uploadedVersion(session.objectKey)
  if (version.bucket !== config.documentStorageBucket || !version.versionId || version.versionId === 'null') throw new ApiError('DOCUMENT_VERSION_UNAVAILABLE', 'Versioned private storage is required', 503)
  if (version.sizeBytes !== session.sizeBytes || version.sizeBytes > MAX_DOCUMENT_BYTES || version.contentType !== session.contentType) throw new ApiError('DOCUMENT_CHECKSUM_MISMATCH', 'Uploaded object did not match its upload session', 422)
  const content = await storage.get(session.objectKey, { versionId: version.versionId, maxBytes: session.sizeBytes })
  if (content.length !== session.sizeBytes || createHash('sha256').update(content).digest('hex') !== session.sha256.toLowerCase()) throw new ApiError('DOCUMENT_CHECKSUM_MISMATCH', 'Uploaded object did not match its upload session', 422)
  const formatValidated = await validatePrivateDocumentImage(content, session.contentType)
  // Even malformed/unsupported content retains a quarantined version and its metadata; never delete it here.
  return db.$transaction(async tx => {
    // Serialize completion with permission withdrawal, including changes made during download/decode.
    await tx.$queryRaw`SELECT id FROM "DriverPermissionGrant" WHERE "driverId" = ${session.driverId}::uuid AND permission = 'KYC_PROCESSING' FOR UPDATE`
    await authorizeGuardDutyUpload(tx, session.driverId)
    const claimed = await tx.documentUploadSession.updateMany({ where: { id: session.id, driverId: session.driverId, status: 'ISSUED', expiresAt: { gt: new Date() } }, data: { status: 'COMPLETED', completedAt: new Date(), scanOutcome: formatValidated ? 'PENDING_SCAN' : 'UNSUPPORTED_FORMAT' } })
    if (claimed.count !== 1) throw new ApiError('UPLOAD_ALREADY_COMPLETED', 'This upload has already been submitted', 409)
    const doc = await tx.kycDocument.create({ data: { driverId: session.driverId, documentType: session.documentType, storageKey: session.objectKey,
      storageBucket: version.bucket, storageVersionId: version.versionId, contentSha256: session.sha256.toLowerCase(), contentType: session.contentType,
      sizeBytes: session.sizeBytes, scanProvider: 'GUARDDUTY', formatValidated, scanStatus: formatValidated ? 'PENDING_SCAN' : 'UNSUPPORTED_FORMAT',
      maskedDocumentNumber: input.maskedDocumentNumber, expiresAt: input.expiresAt } })
    await tx.auditLog.create({ data: { actorRole: 'SYSTEM', action: 'KYC_DOCUMENT_QUARANTINED', entityType: 'KycDocument', entityId: doc.id, after: { scanStatus: doc.scanStatus, versionId: version.versionId, formatValidated }, requestId } })
    if (!formatValidated) await blockedAlert(tx, doc.id, doc.scanStatus)
    return doc
  })
}

/** Poll AWS directly using the server's scoped identity. There is deliberately no public scan-result webhook. */
export async function pollGuardDutyDocuments(db: PrismaClient, storage: PrivateDocumentStorage, now = new Date()) {
  assertGuardDutyConfigured()
  if (!storage.versionScanResult) throw new ApiError('DOCUMENT_SCAN_NOT_CONFIGURED', 'Versioned scan polling is unavailable', 503)
  const documents = await db.kycDocument.findMany({ where: { scanProvider: 'GUARDDUTY', scanStatus: 'PENDING_SCAN' }, orderBy: [{ scanCheckedAt: { sort: 'asc', nulls: 'first' } }, { submittedAt: 'asc' }], take: 25 })
  for (const document of documents) {
    let scanStatus = 'PENDING_SCAN'
    if (!document.formatValidated || !document.storageVersionId || document.storageBucket !== config.documentStorageBucket) scanStatus = 'SCAN_FAILED'
    else {
      try {
        const result = await storage.versionScanResult(document.storageKey, document.storageVersionId)
        scanStatus = terminalScans.get(result ?? '') ?? 'PENDING_SCAN'
      } catch { /* Missing tag, denied reads and version mismatch cannot authorize review. */ }
      if (scanStatus === 'PENDING_SCAN' && +now - +document.submittedAt >= SCAN_DEADLINE_MS) scanStatus = 'SCAN_FAILED'
    }
    await db.$transaction(async tx => {
      const changed = await tx.kycDocument.updateMany({ where: { id: document.id, scanStatus: 'PENDING_SCAN' }, data: { scanStatus, scanCheckedAt: now } })
      if (changed.count !== 1 || scanStatus === 'PENDING_SCAN') return
      await tx.auditLog.create({ data: { actorRole: 'SYSTEM', action: 'KYC_DOCUMENT_SCAN_RESULT', entityType: 'KycDocument', entityId: document.id, after: { scanStatus, versionId: document.storageVersionId, source: 'AWS_S3_VERSION_TAG' } } })
      if (scanStatus !== 'CLEAN') await blockedAlert(tx, document.id, scanStatus)
    })
  }
  return documents.length
}

export async function assertDocumentReviewable(document: Pick<KycDocument, 'scanStatus' | 'scanProvider' | 'formatValidated' | 'storageBucket' | 'storageKey' | 'storageVersionId'>, storage: PrivateDocumentStorage) {
  if (document.scanStatus !== 'CLEAN') throw new ApiError('DOCUMENT_NOT_SCANNED', 'Only malware-scanned documents can be opened', 409)
  if (document.scanProvider !== 'GUARDDUTY') return // Existing scanned-copy documents retain their contract.
  assertGuardDutyConfigured()
  if (!document.formatValidated || !document.storageVersionId || document.storageBucket !== config.documentStorageBucket || !storage.versionScanResult
    || await storage.versionScanResult(document.storageKey, document.storageVersionId) !== 'NO_THREATS_FOUND') {
    throw new ApiError('DOCUMENT_NOT_SCANNED', 'Only the validated clean object version can be opened', 409)
  }
}
