import assert from 'node:assert/strict'
import test from 'node:test'
import { randomUUID } from 'node:crypto'
import net from 'node:net'

const enabled = process.env.OORO_ASSET_STORAGE_TESTS === 'true' && /@127\.0\.0\.1:\d+\/ooro_test(?:\?|$)/.test(process.env.DATABASE_URL ?? '')
process.env.ASSET_S3_BUCKET = 'synthetic-asset-bucket'
process.env.ASSET_S3_REGION = 'auto'
process.env.ASSET_S3_ENDPOINT = 'https://synthetic-account.r2.cloudflarestorage.com'
process.env.ASSET_S3_ACCESS_KEY_ID = 'synthetic-access-key'
process.env.ASSET_S3_SECRET_ACCESS_KEY = 'synthetic-secret-key-not-for-production'

test('R2-compatible asset routes authorize uploads, scope objects, validate files, and sign downloads', { skip: !enabled }, async (t) => {
  // A stand-in ClamAV, so the route's verdict handling runs over the real client.
  let verdict = 'stream: OK\0'
  const clamd = net.createServer(socket => socket.on('data', (data: Buffer) => { if (data.subarray(-4).equals(Buffer.alloc(4))) socket.end(verdict) }))
  await new Promise<void>(resolve => clamd.listen(0, '127.0.0.1', resolve))
  Object.assign(process.env, { DOCUMENT_SCAN_MODE: 'remote', DOCUMENT_SCANNER_HOST: '127.0.0.1', DOCUMENT_SCANNER_PORT: String((clamd.address() as net.AddressInfo).port), DOCUMENT_SCANNER_RETRIES: '0' })
  const [{ app }, { prisma }, { issueTokens }, { S3Client }] = await Promise.all([
    import('./server.js'), import('./prisma.js'), import('./http.js'), import('@aws-sdk/client-s3'),
  ])
  const originalSend = S3Client.prototype.send
  let head = { ContentLength: 1024, ContentType: 'application/pdf' }
  const calls: Array<{ name: string; key: string }> = []
  // What the object holds when it is read, which need not be what HEAD saw, and how much each read took.
  let swapped = 0
  const served: number[] = []
  S3Client.prototype.send = (async (command: { constructor: { name: string }; input: { Key: string; Range?: string } }) => {
    calls.push({ name: command.constructor.name, key: command.input.Key })
    const last = /^bytes=0-(\d+)$/.exec(command.input.Range ?? '')?.[1]
    const length = Math.min(swapped || head.ContentLength, last ? Number(last) + 1 : Infinity)
    return { ...head, Body: { transformToByteArray: async () => { served.push(length); return new Uint8Array(length) } } }
  }) as unknown as typeof S3Client.prototype.send
  const suffix = randomUUID(), user = await prisma.user.create({ data: { phone: `r2-test-${suffix}`, role: 'SUPER_ADMIN', accountStatus: 'ACTIVE' } })
  const asset = await prisma.companyAsset.create({ data: { assetCode: `R2-${suffix.slice(0, 8).toUpperCase()}`, title: 'Synthetic R2 test asset' } })
  const otherAsset = await prisma.companyAsset.create({ data: { assetCode: `R2-${randomUUID().slice(0, 8).toUpperCase()}`, title: 'Synthetic second asset' } })
  const token = (await issueTokens(user.id, user.role, undefined, { mfaVerifiedAt: new Date() })).accessToken
  const auth = { authorization: `Bearer ${token}` }
  t.after(async () => {
    S3Client.prototype.send = originalSend
    await prisma.companyAsset.deleteMany({ where: { id: { in: [asset.id, otherAsset.id] } } })
    await prisma.session.deleteMany({ where: { userId: user.id } })
    await prisma.user.delete({ where: { id: user.id } })
    await app.close()
    clamd.close()
  })

  const path = `/api/admin/assets/${asset.assetCode}/documents/upload-intent`
  assert.equal((await app.inject({ method: 'POST', url: path, payload: { filename: 'receipt.pdf', type: 'INVOICE', contentType: 'application/pdf', sizeBytes: 1024 } })).statusCode, 401)
  const invalid = await app.inject({ method: 'POST', url: path, headers: auth, payload: { filename: 'receipt.pdf', type: 'INVOICE', contentType: 'text/html', sizeBytes: 1024 } })
  assert.equal(invalid.statusCode, 422)
  const intent = await app.inject({ method: 'POST', url: path, headers: auth, payload: { filename: 'receipt.pdf', type: 'INVOICE', contentType: 'application/pdf', sizeBytes: 1024 } })
  assert.equal(intent.statusCode, 200, intent.body)
  const upload = intent.json().data
  assert.match(upload.key, new RegExp(`^asset-documents/${asset.id}/`))
  assert.equal(new URL(upload.uploadUrl).hostname, 'synthetic-account.r2.cloudflarestorage.com')
  assert.equal(new URL(upload.uploadUrl).searchParams.get('X-Amz-Expires'), '300')

  const completePath = `/api/admin/assets/${asset.assetCode}/documents/complete`
  const complete = (key: string) => app.inject({ method: 'POST', url: completePath, headers: auth, payload: { key, filename: 'receipt.pdf', type: 'INVOICE', contentType: 'application/pdf' } })
  const crossAsset = await complete(`asset-documents/${otherAsset.id}/${randomUUID()}`)
  assert.equal(crossAsset.statusCode, 403)
  head = { ContentLength: 10_000_001, ContentType: 'application/pdf' }
  assert.equal((await complete(upload.key)).statusCode, 422)
  head = { ContentLength: 1024, ContentType: 'application/pdf' }

  // Swapped for a huge object after the size check: only just past the limit is ever read.
  swapped = 50_000_000
  assert.equal((await complete(upload.key)).statusCode, 422)
  assert.deepEqual(served, [10_000_001])
  swapped = 0

  // Nothing is recorded or downloadable until the scanner calls the bytes clean.
  const recorded = () => prisma.assetDocument.count({ where: { assetId: asset.id } })
  verdict = 'INSTREAM size limit exceeded. ERROR\0'
  const unscanned = await complete(upload.key)
  assert.equal(unscanned.statusCode, 503, unscanned.body)
  assert.equal(await recorded(), 0)
  assert.ok(!calls.some(call => call.name === 'DeleteObjectCommand'), 'an unscanned upload is kept for retry')
  verdict = 'stream: Eicar-Test-Signature FOUND\0'
  const infected = await complete(upload.key)
  assert.equal(infected.statusCode, 422, infected.body)
  assert.equal(await recorded(), 0)
  assert.deepEqual(calls.at(-1), { name: 'DeleteObjectCommand', key: upload.key })
  assert.ok(!calls.some(call => call.name === 'PutObjectCommand'))

  verdict = 'stream: OK\0'
  calls.length = 0
  assert.equal((await complete(upload.key)).statusCode, 201)
  const saved = await prisma.assetDocument.findFirstOrThrow({ where: { assetId: asset.id } })
  // The scanned bytes are served from a key the upload URL cannot overwrite.
  assert.match(saved.objectKey, new RegExp(`^asset-documents-reviewed/${asset.id}/`))
  assert.deepEqual(calls.filter(call => call.name === 'PutObjectCommand'), [{ name: 'PutObjectCommand', key: saved.objectKey }])

  const documents = await app.inject({ method: 'GET', url: `/api/admin/assets/${asset.assetCode}/documents`, headers: auth })
  assert.equal(documents.statusCode, 200)
  assert.equal(documents.json().data.length, 1)
  assert.equal((await app.inject({ method: 'GET', url: `/api/admin/assets/${otherAsset.assetCode}/documents`, headers: auth })).json().data.length, 0)
  const docId = documents.json().data[0].id
  assert.equal((await app.inject({ method: 'GET', url: `/api/admin/assets/${asset.assetCode}/documents/${docId}/download` })).statusCode, 401)
  const download = await app.inject({ method: 'GET', url: `/api/admin/assets/${asset.assetCode}/documents/${docId}/download`, headers: auth })
  assert.equal(download.statusCode, 200, download.body)
  assert.equal(new URL(download.json().data.downloadUrl).hostname, 'synthetic-account.r2.cloudflarestorage.com')
  assert.equal(new URL(download.json().data.downloadUrl).searchParams.get('X-Amz-Expires'), '60')
})
