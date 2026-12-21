import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { app } from './server.js'
import { prisma } from './prisma.js'
import { issueTokens } from './http.js'
import { calculateEarnings } from './domain/earnings.js'
import { config } from './config.js'

const enabled = process.env.OORO_DELIVERY_TESTS === 'true' &&
  /@127\.0\.0\.1:55432\/ooro_test(?:\?|$)/.test(process.env.DATABASE_URL ?? '')

test('verified earnings pay only complete minutes', () => {
  const rates = { baseMinor: 800n, perVerifiedAdMinuteMinor: 100n, peakBonusMinor: 50n }
  assert.deepEqual([-1, 59, 60, 119, 120].map(n => calculateEarnings(n, rates)), [850n, 850n, 950n, 950n, 1050n])
})

test('one available balance funds one concurrent payout, retries recover the receipt', { skip: !enabled }, async () => {
  const driver = await prisma.driver.create({ data: { user: { create: { accountStatus: 'ACTIVE' } } } })
  const driverId = driver.id
  const token = await issueTokens(driver.userId, 'DRIVER', driverId)
  const headers = { authorization: 'Bearer ' + token.accessToken }
  const method = await prisma.payoutMethod.create({ data: {
    driverId, type: 'UPI', verified: true, maskedValue: 'test', secretRef: 'fixture',
  } })
  const amountMinor = config.payoutMinimumMinor
  await prisma.earningEntry.create({ data: { driverId, type: 'AD_EARNING', status: 'AVAILABLE', amountMinor } })
  const request = (idempotencyKey: string, amount = amountMinor) => app.inject({
    method: 'POST', url: '/api/payouts', headers,
    payload: { payoutMethodId: method.id, amountMinor: amount.toString(), idempotencyKey },
  })
  const keys = [randomUUID(), randomUUID()]
  assert.equal((await request(randomUUID(), amountMinor - 1n)).statusCode, 422)
  const attempts = await Promise.all(keys.map(key => request(key)))
  assert.deepEqual(attempts.map(a => a.statusCode).sort(), [200, 422])
  const winner = attempts.findIndex(a => a.statusCode === 200)
  const receipt = attempts[winner].json().data
  assert.equal((await request(keys[winner])).json().data.id, receipt.id)
  assert.equal((await request(keys[winner], amountMinor + 1n)).statusCode, 409)
  const balance = async (url: string) => (await app.inject({ method: 'GET', url, headers })).json().data.availableBalanceMinor
  assert.equal(await balance('/api/wallet'), '0')
  assert.equal(await balance('/api/earnings/summary'), '0')
  await prisma.payout.update({ where: { id: receipt.id }, data: { status: 'FAILED' } })
  assert.equal(await balance('/api/wallet'), amountMinor.toString())
  await app.inject({ method: 'POST', url: '/api/auth/logout', headers, payload: { refreshToken: token.refreshToken } })
  assert.equal((await app.inject({ method: 'GET', url: '/api/wallet', headers })).statusCode, 401)
})
