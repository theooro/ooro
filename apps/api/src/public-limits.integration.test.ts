import assert from 'node:assert/strict'
import test from 'node:test'
import { randomInt, randomUUID } from 'node:crypto'

const enabled = process.env.OORO_DELIVERY_TESTS === 'true' && /ooro_test/.test(process.env.DATABASE_URL ?? '')
// The web server names the visitor with this key; it is read when the server is loaded.
process.env.OORO_INTERNAL_PROXY_KEY = 'public-limit-test-key-at-least-32-characters'
const { app } = await import('./server.js')
const { prisma } = await import('./prisma.js')

// A fresh address each run, so earlier runs cannot have used its allowance.
const address = () => `203.${randomInt(1, 250)}.${randomInt(1, 250)}.${randomInt(1, 250)}`
const post = (url: string, ip: string, payload: object) => app.inject({ method: 'POST', url, payload, headers: { 'x-ooro-internal-key': process.env.OORO_INTERNAL_PROXY_KEY!, 'x-ooro-client-ip': ip } })

test.after(async () => { await app.close(); await prisma.$disconnect() })

test('one address cannot flood campaign requests, and others are unaffected', { skip: !enabled }, async () => {
  const payload = { packageId: 'TPT_30D_4H_5', name: 'Test Customer', email: `limit-${randomUUID()}@example.test`, phone: '9876543210', businessName: 'Test Business', campaignNotes: 'Synthetic test only' }
  const ip = address()
  // Mistakes in the form cost nothing.
  for (let index = 0; index < 25; index++) assert.equal((await post('/api/public/campaign-orders', ip, { ...payload, email: 'nope' })).statusCode, 422)
  for (let index = 0; index < 20; index++) assert.equal((await post('/api/public/campaign-orders', ip, payload)).statusCode, 200)
  const refused = await post('/api/public/campaign-orders', ip, payload)
  assert.deepEqual([refused.statusCode, refused.json().error.code], [429, 'RATE_LIMITED'])
  assert.equal((await post('/api/public/campaign-orders', address(), payload)).statusCode, 200)
})

test('one address cannot flood job applications', { skip: !enabled }, async () => {
  const payload = { jobSlug: `missing-${randomUUID()}`, name: 'Test Applicant', email: 'limit@example.test', coverLetter: 'A synthetic cover letter for the limit test.', resumeBase64: Buffer.from('%PDF-1.4 synthetic').toString('base64') }
  const ip = address()
  for (let index = 0; index < 20; index++) assert.equal((await post('/api/public/careers/applications', ip, payload)).statusCode, 404)
  assert.equal((await post('/api/public/careers/applications', ip, payload)).statusCode, 429)
  assert.equal((await post('/api/public/careers/applications', address(), payload)).statusCode, 404)
})
