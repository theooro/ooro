import assert from 'node:assert/strict'
import test from 'node:test'
import { randomInt, randomUUID } from 'node:crypto'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const enabled = process.env.OORO_DELIVERY_TESTS === 'true' && /ooro_test/.test(process.env.DATABASE_URL ?? '')
// The web server names the visitor with this key; it is read when the server is loaded.
process.env.OORO_INTERNAL_PROXY_KEY = 'public-limit-test-key-at-least-32-characters'
process.env.OTP_DAILY_BUDGET = '10'
process.env.DOCUMENT_STORAGE_DIR = mkdtempSync(join(tmpdir(), 'ooro-limit-resumes-'))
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

test('one address cannot flood job applications, and a job that is gone costs nothing', { skip: !enabled }, async () => {
  await prisma.adminLoginAttempt.deleteMany({ where: { key: { startsWith: 'public:careers:' } } })
  const run = randomUUID(), author = randomUUID()
  const job = await prisma.hiringJob.create({ data: { slug: `limit-${run}`, title: 'Synthetic role', location: 'Test', employmentType: 'Test', department: 'Test', summary: 'Synthetic', description: 'Synthetic', status: 'PUBLISHED', publishedAt: new Date(Date.now() - 1000), createdById: author, updatedById: author } })
  const payload = { jobSlug: job.slug, name: 'Test Applicant', email: 'limit@example.test', coverLetter: 'A synthetic cover letter for the limit test.', resumeBase64: Buffer.from('%PDF-1.4 synthetic\n%%EOF').toString('base64') }
  const send = async (ip: string, jobSlug = job.slug) => (await post('/api/public/careers/applications', ip, { ...payload, jobSlug })).statusCode
  const ip = address()
  try {
    for (let index = 0; index < 25; index++) assert.equal(await send(ip, `missing-${run}`), 404)
    for (let index = 0; index < 20; index++) assert.equal(await send(ip), 201)
    assert.equal(await send(ip), 429)
    assert.equal(await send(address()), 201)
  } finally {
    await prisma.hiringApplication.deleteMany({ where: { jobId: job.id } })
    await prisma.hiringJob.delete({ where: { id: job.id } })
  }
})

test('one IPv6 allocation cannot use up the daily code budget', { skip: !enabled }, async () => {
  await prisma.adminLoginAttempt.deleteMany({ where: { OR: [{ key: { startsWith: 'otp:' } }, { key: { startsWith: 'email-otp:' } }] } })
  const block = randomInt(1, 0xffff).toString(16)
  const request = async (ip: string) => (await post('/api/auth/request-otp', ip, { phone: `+919${randomInt(100_000_000, 999_999_999)}` })).statusCode
  const results: number[] = []
  for (let index = 0; index < 12; index++) results.push(await request(`2001:db8:${block}:${index.toString(16)}::1`))
  // A fifth of the budget of 10, however many /64 networks the allocation rotates through.
  assert.equal(results.filter(status => status === 200).length, 2, results.join())
  assert.equal(await request(address()), 200)
})
