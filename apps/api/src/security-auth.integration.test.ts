import assert from 'node:assert/strict'
import test from 'node:test'
import { randomInt, randomUUID } from 'node:crypto'

// The topology: one trusted reverse proxy at 172.18.0.2 in front of the API, and a web server
// that signs visitors in on their behalf. Configuration is read when the server is imported.
process.env.OORO_TRUSTED_PROXIES = '172.18.0.2'
process.env.OORO_INTERNAL_PROXY_KEY = 'i'.repeat(32)
process.env.DRIVER_AUTH_EMAIL_ENABLED = 'true'

const enabled = process.env.OORO_DELIVERY_TESTS === 'true' && /ooro_test/.test(process.env.DATABASE_URL ?? '')
const { app } = await import('./server.js')
const { prisma } = await import('./prisma.js')
const { hashPassword } = await import('./domain/admin-password-auth.js')

const address = () => `203.0.${randomInt(1, 250)}.${randomInt(1, 250)}`
const PROXY = '172.18.0.2'
/** A sign-in forwarded by the web server, which names the visitor. */
const webLogin = (visitor: string, email: string, password: string) => app.inject({ method: 'POST', url: '/api/auth/admin/login', remoteAddress: '10.0.0.9', headers: { 'x-ooro-internal-key': 'i'.repeat(32), 'x-ooro-client-ip': visitor }, payload: { email, password } })
const pair = (forwardedFor: string, remoteAddress = PROXY) => app.inject({ method: 'POST', url: '/api/device/pair', remoteAddress, headers: { 'x-forwarded-for': forwardedFor }, payload: { pairingCode: 'ZZZZZZ', deviceId: randomUUID() } })

async function staff() {
  const email = `proxy-${randomUUID()}@example.test`
  await prisma.user.create({ data: { email, passwordHash: await hashPassword('a long enough password'), role: 'ADMIN', accountStatus: 'ACTIVE' } })
  return email
}

test('failed sign-ins from one visitor never stop another', { skip: !enabled }, async () => {
  const email = await staff(), attacker = address()
  for (let index = 0; index < 120; index++) await webLogin(attacker, `nobody-${randomUUID()}@example.test`, 'guess')
  assert.equal((await webLogin(attacker, `nobody-${randomUUID()}@example.test`, 'guess')).statusCode, 429)
  assert.equal((await webLogin(address(), email, 'a long enough password')).statusCode, 200)
})

test('guessing an account\'s password from elsewhere does not lock its owner out', { skip: !enabled }, async () => {
  const email = await staff()
  const attacker = address()
  for (let index = 0; index < 12; index++) await webLogin(attacker, email, 'wrong')
  assert.equal((await webLogin(address(), email, 'a long enough password')).statusCode, 200)
})

test('pairing guesses block only their source, and a forged header changes nothing', { skip: !enabled }, async () => {
  await prisma.adminLoginAttempt.deleteMany({ where: { key: { startsWith: 'pair:' } } })
  const attacker = address()
  // The proxy appends the real address after whatever the caller claimed.
  for (let index = 0; index < 10; index++) assert.equal((await pair(`${address()}, ${attacker}`)).statusCode, 400)
  assert.equal((await pair(`${address()}, ${attacker}`)).statusCode, 429)
  assert.equal((await pair(address())).statusCode, 400)
  // Reaching the API without the proxy, the header is ignored altogether.
  const direct = address()
  for (let index = 0; index < 10; index++) await pair(address(), direct)
  assert.equal((await pair(address(), direct)).statusCode, 429)
})

test('one visitor asking for driver e-mail codes does not stop everyone else\'s', { skip: !enabled }, async () => {
  const ask = async (visitor: string, email: string) => {
    const reply = await app.inject({ method: 'POST', url: '/api/driver/auth/email/request-otp', remoteAddress: PROXY, headers: { 'x-forwarded-for': visitor }, payload: { email } })
    assert.equal(reply.statusCode, 202)
    return prisma.driverEmailOtpChallenge.count({ where: { email } })
  }
  const attacker = address()
  for (let index = 0; index < 100; index++) await ask(attacker, `flood-${randomUUID()}@example.test`)
  assert.equal(await ask(attacker, `flood-last-${randomUUID()}@example.test`), 0, 'the source is capped')
  assert.equal(await ask(address(), `real-${randomUUID()}@example.test`), 1, 'others are not')
})

test('without a trustworthy address, a few wrong guesses do not lock an account', { skip: !enabled }, async () => {
  const email = await staff()
  const login = (password: string) => app.inject({ method: 'POST', url: '/api/auth/admin/login', remoteAddress: '10.0.0.9', payload: { email, password } })
  for (let index = 0; index < 20; index++) await login('wrong')
  assert.equal((await login('a long enough password')).statusCode, 200)
})
