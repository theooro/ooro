import assert from 'node:assert/strict'
import test from 'node:test'
import { randomUUID } from 'node:crypto'

const enabled = process.env.OORO_ASSET_STORAGE_TESTS === 'true' && /@127\.0\.0\.1:\d+\/ooro_test(?:\?|$)/.test(process.env.DATABASE_URL ?? '')
process.env.ASSET_S3_BUCKET = 'synthetic-asset-bucket'
process.env.ASSET_S3_REGION = 'auto'
process.env.ASSET_S3_ENDPOINT = 'https://synthetic-account.r2.cloudflarestorage.com'
process.env.ASSET_S3_ACCESS_KEY_ID = 'synthetic-access-key'
process.env.ASSET_S3_SECRET_ACCESS_KEY = 'synthetic-secret-key-not-for-production'

test('R2-compatible asset routes authorize uploads, scope objects, validate files, and sign downloads', { skip: !enabled }, async (t) => {
  const [{ app }, { prisma }, { issueTokens }, { S3Client }] = await Promise.all([
    import('./server.js'), import('./prisma.js'), import('./http.js'), import('@aws-sdk/client-s3'),
  ])
  const originalSend = S3Client.prototype.send
  let head = { ContentLength: 1024, ContentType: 'application/pdf' }
  S3Client.prototype.send = (async () => head) as typeof S3Client.prototype.send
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
  assert.equal((await complete(upload.key)).statusCode, 201)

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
