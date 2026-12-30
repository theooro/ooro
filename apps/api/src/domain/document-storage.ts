import { createCipheriv, createHash, randomBytes } from 'node:crypto'
import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { GetObjectCommand, GetObjectTaggingCommand, HeadObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3'
import { getSignedUrl } from '@aws-sdk/s3-request-presigner'
import { config } from '../config.js'
import { ApiError } from '../errors.js'

export type PrivateDocumentStorage = {
  put(objectKey: string, content: Buffer, contentType?: string): Promise<{ sha256: string }>
  get(objectKey: string, options?: { versionId?: string; maxBytes?: number }): Promise<Buffer>
  delete?(objectKey: string): Promise<void>
  signedReadUrl(objectKey: string, expiresAt: Date, versionId?: string): Promise<string>
  signedUploadUrl?(objectKey: string, contentType: string, expiresAt: Date, sha256: string): Promise<string>
  verifyUploadedObject?(objectKey: string, expectedSize: number, expectedSha256: string): Promise<void>
  uploadedVersion?(objectKey: string): Promise<{ bucket: string; versionId: string; sizeBytes: number; contentType: string }>
  versionScanResult?(objectKey: string, versionId: string): Promise<string | null>
}

const key = () => createHash('sha256').update(config.documentStorageKey).digest()

class LocalEncryptedDocumentStorage implements PrivateDocumentStorage {
  async put(objectKey: string, content: Buffer) {
    if (config.nodeEnv === 'production' || config.documentStorageMode !== 'local') throw new ApiError('DOCUMENT_STORAGE_NOT_CONFIGURED', 'Private document storage is not configured', 503)
    const iv = randomBytes(12); const cipher = createCipheriv('aes-256-gcm', key(), iv); const encrypted = Buffer.concat([cipher.update(content), cipher.final()]); const tag = cipher.getAuthTag()
    const file = path.join(config.documentStorageDir, objectKey.replaceAll('/', path.sep)); await mkdir(path.dirname(file), { recursive: true }); await writeFile(file, Buffer.concat([iv, tag, encrypted]), { flag: 'wx' })
    return { sha256: createHash('sha256').update(content).digest('hex') }
  }
  async signedReadUrl(_objectKey: string, _expiresAt: Date): Promise<string> { throw new ApiError('DOCUMENT_READ_NOT_AVAILABLE', 'Local private documents are not externally readable', 501) }
  async get(objectKey: string, options?: { maxBytes?: number }) {
    const { readFile, stat } = await import('node:fs/promises')
    const file = path.join(config.documentStorageDir, objectKey.replaceAll('/', path.sep))
    if ((await stat(file)).size > (options?.maxBytes ?? 10 * 1024 * 1024) + 28) throw new ApiError('DOCUMENT_TOO_LARGE', 'Document exceeds the permitted size', 422)
    const encrypted = await readFile(file)
    const iv = encrypted.subarray(0, 12); const tag = encrypted.subarray(12, 28); const body = encrypted.subarray(28)
    const decipher = (await import('node:crypto')).createDecipheriv('aes-256-gcm', key(), iv); decipher.setAuthTag(tag)
    return Buffer.concat([decipher.update(body), decipher.final()])
  }
  async delete(objectKey: string) { const { rm } = await import('node:fs/promises'); await rm(path.join(config.documentStorageDir, objectKey.replaceAll('/', path.sep)), { force: true }) }
}

export class S3PrivateDocumentStorage implements PrivateDocumentStorage {
  private readonly client = new S3Client({
    region: config.documentStorageRegion,
    requestChecksumCalculation: 'WHEN_REQUIRED',
    endpoint: config.documentStorageEndpoint || undefined,
    forcePathStyle: Boolean(config.documentStorageEndpoint),
    credentials: { accessKeyId: config.documentStorageAccessKeyId, secretAccessKey: config.documentStorageSecretAccessKey },
  })
  private readonly reviewClient = new S3Client({ region: config.documentStorageRegion,
    credentials: { accessKeyId: config.documentReviewAccessKeyId, secretAccessKey: config.documentReviewSecretAccessKey } })
  constructor(client?: S3Client) { if (client) this.client = client }

  async put(objectKey: string, content: Buffer, contentType = 'application/octet-stream') {
    const sha256 = createHash('sha256').update(content).digest('hex')
    await this.client.send(new PutObjectCommand({ Bucket: config.documentStorageBucket, Key: objectKey, Body: content, ContentType: contentType, Metadata: { sha256 } }))
    return { sha256 }
  }

  async signedUploadUrl(objectKey: string, contentType: string, expiresAt: Date, sha256: string) {
    const seconds = Math.max(1, Math.min(config.documentStorageUploadTtlSeconds, Math.floor((expiresAt.getTime() - Date.now()) / 1000)))
    return getSignedUrl(this.client, new PutObjectCommand({ Bucket: config.documentStorageBucket, Key: objectKey, ContentType: contentType, Metadata: { sha256: sha256.toLowerCase() } }), { expiresIn: seconds })
  }

  async verifyUploadedObject(objectKey: string, expectedSize: number, expectedSha256: string) {
    const head = await this.client.send(new HeadObjectCommand({ Bucket: config.documentStorageBucket, Key: objectKey }))
    const actualSha256 = head.Metadata?.sha256?.toLowerCase()
    if (head.ContentLength !== expectedSize || (actualSha256 && actualSha256 !== expectedSha256.toLowerCase())) throw new ApiError('DOCUMENT_CHECKSUM_MISMATCH', 'Uploaded document metadata did not match the upload session', 422)
    if (!actualSha256) throw new ApiError('DOCUMENT_CHECKSUM_UNAVAILABLE', 'Storage provider did not return a document checksum', 422)
  }

  async uploadedVersion(objectKey: string) {
    const result = await this.client.send(new HeadObjectCommand({ Bucket: config.documentStorageBucket, Key: objectKey, ExpectedBucketOwner: config.documentStorageOwnerAccountId }))
    if (!result.VersionId || result.VersionId === 'null' || !Number.isSafeInteger(result.ContentLength)) throw new ApiError('DOCUMENT_VERSION_UNAVAILABLE', 'Versioned private storage is required', 503)
    return { bucket: config.documentStorageBucket, versionId: result.VersionId, sizeBytes: result.ContentLength!, contentType: result.ContentType ?? '' }
  }

  async versionScanResult(objectKey: string, versionId: string) {
    const result = await this.client.send(new GetObjectTaggingCommand({ Bucket: config.documentStorageBucket, Key: objectKey, VersionId: versionId, ExpectedBucketOwner: config.documentStorageOwnerAccountId }))
    if (result.VersionId !== versionId) throw new ApiError('DOCUMENT_SCAN_VERSION_MISMATCH', 'Scan result did not identify the requested object version', 503)
    const tags = result.TagSet?.filter(tag => tag.Key === 'GuardDutyMalwareScanStatus') ?? []
    if (tags.length !== 1) return null
    return tags[0]!.Value ?? null
  }

  async get(objectKey: string, options?: { versionId?: string; maxBytes?: number }) {
    const maxBytes = options?.maxBytes ?? 10 * 1024 * 1024
    const result = await this.client.send(new GetObjectCommand({ Bucket: config.documentStorageBucket, Key: objectKey, VersionId: options?.versionId, ExpectedBucketOwner: config.documentStorageOwnerAccountId || undefined }))
    const close = () => { if (result.Body && 'destroy' in result.Body) result.Body.destroy() }
    if (options?.versionId && result.VersionId !== options.versionId) { close(); throw new ApiError('DOCUMENT_VERSION_MISMATCH', 'Storage returned another object version', 422) }
    if (!result.Body) throw new ApiError('DOCUMENT_OBJECT_UNAVAILABLE', 'Uploaded document could not be read', 422)
    if (result.ContentLength !== undefined && result.ContentLength > maxBytes) { close(); throw new ApiError('DOCUMENT_TOO_LARGE', 'Document exceeds the permitted size', 422) }
    if (!(Symbol.asyncIterator in result.Body)) { close(); throw new ApiError('DOCUMENT_OBJECT_UNAVAILABLE', 'Storage did not return a bounded stream', 503) }
    const chunks: Buffer[] = []
    let size = 0
    for await (const chunk of result.Body as AsyncIterable<Uint8Array>) {
      size += chunk.length
      if (size > maxBytes) { close(); throw new ApiError('DOCUMENT_TOO_LARGE', 'Document exceeds the permitted size', 422) }
      chunks.push(Buffer.from(chunk))
    }
    return Buffer.concat(chunks, size)
  }

  async signedReadUrl(objectKey: string, expiresAt: Date, versionId?: string) {
    const seconds = Math.max(1, Math.min(config.documentStorageReadTtlSeconds, Math.floor((expiresAt.getTime() - Date.now()) / 1000)))
    return getSignedUrl(versionId ? this.reviewClient : this.client, new GetObjectCommand({ Bucket: config.documentStorageBucket, Key: objectKey, VersionId: versionId, ExpectedBucketOwner: config.documentStorageOwnerAccountId || undefined }), { expiresIn: seconds })
  }
  async delete(objectKey: string) { const { DeleteObjectCommand } = await import('@aws-sdk/client-s3'); await this.client.send(new DeleteObjectCommand({ Bucket: config.documentStorageBucket, Key: objectKey })) }
}

export const privateDocumentStorage: PrivateDocumentStorage = config.documentStorageMode === 's3'
  ? new S3PrivateDocumentStorage()
  : new LocalEncryptedDocumentStorage()
