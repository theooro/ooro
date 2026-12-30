import { GetObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3'
import type { ArchiveStore } from './domain/proof-retention.js'

/** A private bucket of its own: history must not share credentials or a bucket with served media. */
export function s3ArchiveStore(env: Record<string, string | undefined>): ArchiveStore {
  const need = (name: string) => { const value = env[`OORO_ARCHIVE_S3_${name}`]; if (!value) throw new Error(`OORO_ARCHIVE_S3_${name} is required`); return value }
  const Bucket = need('BUCKET')
  const shared = Object.entries(env).find(([name, value]) => value === Bucket && /BUCKET/.test(name) && !name.startsWith('OORO_ARCHIVE_'))
  if (shared) throw new Error(`The archive bucket must not be the one in ${shared[0]}`)
  const client = new S3Client({ region: env.OORO_ARCHIVE_S3_REGION ?? 'auto', endpoint: need('ENDPOINT'), forcePathStyle: true, credentials: { accessKeyId: need('ACCESS_KEY_ID'), secretAccessKey: need('SECRET_ACCESS_KEY') } })
  return {
    async put(Key, Body) { await client.send(new PutObjectCommand({ Bucket, Key, Body, ContentType: 'application/gzip' })) },
    async get(Key) { const result = await client.send(new GetObjectCommand({ Bucket, Key })); return Buffer.from(await result.Body!.transformToByteArray()) },
  }
}
