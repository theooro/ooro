import assert from 'node:assert/strict'
import test from 'node:test'
import { SignJWT } from 'jose'

test('document pause rejects writes before storage or processing and keeps health and auth available', async (t) => {
  process.env.DOCUMENT_UPLOADS_ENABLED = 'false'
  const { app } = await import('./server.js')
  t.after(() => app.close())
  const { config } = await import('./config.js')
  const { prisma } = await import('./prisma.js')
  const { documentScanner } = await import('./domain/document-scanner.js')
  assert.equal(await documentScanner.scan(Buffer.from('unscanned')), 'SCANNER_UNAVAILABLE')
  const { session, user } = prisma
  t.after(() => { Object.assign(prisma, { session, user }) })
  Object.assign(prisma, {
    session: { findFirst: async () => ({ id: 'session', mfaVerifiedAt: new Date() }) },
    user: { findUnique: async () => ({ role: 'SUPER_ADMIN', accountStatus: 'ACTIVE' }) },
  })
  const token = (role: string) => new SignJWT({ role, sid: 'session' }).setSubject('test')
    .setProtectedHeader({ alg: 'HS256' }).setExpirationTime('1m').sign(new TextEncoder().encode(config.jwtSecret))
  for (const url of ['/health', '/api/health']) assert.equal((await app.inject({ url })).statusCode, 200)
  const upload = '/api/driver/documents/upload-session'
  assert.equal((await app.inject({ method: 'POST', url: upload })).statusCode, 401)
  for (const url of [
    upload, '/api/driver/documents/session/complete', '/api/kyc/documents',
    '/api/admin/drivers/driver/kyc/doc/decision', '/api/admin/documents/cleanup',
    '/api/admin/assets/ABC/documents/upload-intent', '/api/admin/assets/ABC/documents/complete',
    '/api/public/careers/applications',
  ]) {
    const headers = url.startsWith('/api/public/') ? {} : { authorization: 'Bearer ' + await token(url.startsWith('/api/admin/') ? 'SUPER_ADMIN' : 'DRIVER') }
    const result = await app.inject({ method: 'POST', url, headers, payload: {} })
    assert.equal(result.statusCode, 503, url)
    assert.match(result.body, /DOCUMENT_UPLOADS_DISABLED/)
  }
})
