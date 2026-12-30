import assert from 'node:assert/strict'
import test from 'node:test'
import { randomUUID } from 'node:crypto'
import { PrismaClient } from '@prisma/client'
import { utcDatabaseUrl } from './domain/database-url.js'
import { prisma } from './prisma.js'
import { allowPublicRequest, loginAttempt } from './domain/rate-limit.js'

const enabled = process.env.OORO_DELIVERY_TESTS === 'true' && /ooro_test/.test(process.env.DATABASE_URL ?? '')

test('the limit holds across API instances and concurrent requests', { skip: !enabled }, async () => {
  const other = new PrismaClient({ datasourceUrl: utcDatabaseUrl(process.env.DATABASE_URL) })
  const email = `limit-${randomUUID()}@example.test`
  try {
    const results = await Promise.allSettled(Array.from({ length: 20 }, (_, index) => loginAttempt(index % 2 ? prisma : other, email, '203.0.113.20')))
    assert.equal(results.filter(result => result.status === 'fulfilled').length, 5)
  } finally { await other.$disconnect() }
})

test('one client cannot lock others out, and successful sign-ins cost nothing', { skip: !enabled }, async () => {
  const run = randomUUID()
  const ip = '203.0.113.21'
  // Staff behind one office or carrier address.
  for (let index = 0; index < 150; index++) await (await loginAttempt(prisma, `ok-${run}@example.test`, ip)).succeeded()
  const victim = `victim-${run}@example.test`
  for (let index = 0; index < 5; index++) await loginAttempt(prisma, victim, '203.0.113.66')
  await assert.rejects(loginAttempt(prisma, victim, '203.0.113.66'), /Too many/)
  await loginAttempt(prisma, victim, '198.51.100.1')
})

test('spraying many accounts from one address is stopped, without affecting other addresses', { skip: !enabled }, async () => {
  const run = randomUUID()
  const ip = '203.0.113.22'
  for (let index = 0; index < 100; index++) await loginAttempt(prisma, `spray-${index}-${run}@example.test`, ip)
  await assert.rejects(loginAttempt(prisma, `spray-last-${run}@example.test`, ip), /Too many/)
  await loginAttempt(prisma, `spray-last-${run}@example.test`, '198.51.100.2')
  // Without a trustworthy address there is no shared bucket to fill.
  for (let index = 0; index < 150; index++) await loginAttempt(prisma, `unknown-${index}-${run}@example.test`, null)
})

test('one IPv6 allocation cannot use up a public ceiling', { skip: !enabled }, async () => {
  await prisma.adminLoginAttempt.deleteMany({ where: { key: { startsWith: 'public:' } } })
  const block = randomUUID().slice(0, 4)
  let allowed = 0
  // 320 requests, each from its own /64 of one /48: more than the whole careers ceiling of 300.
  for (let index = 0; index < 320; index++) if (await allowPublicRequest(prisma, 'careers', `2001:db8:${block}:${index.toString(16)}::/64`)) allowed += 1
  assert.equal(allowed, 60)
  assert.equal(await allowPublicRequest(prisma, 'careers', '2001:db8:ffff:1::/64'), true)
  assert.equal(await allowPublicRequest(prisma, 'careers', '198.51.100.77'), true)
})
