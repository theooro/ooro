import assert from 'node:assert/strict'
import test from 'node:test'
import { randomUUID } from 'node:crypto'

process.env.OORO_PAYOUT_DATA_KEY = 'synthetic-payout-data-key-at-least-32-characters'
const enabled = process.env.OORO_DELIVERY_TESTS === 'true' && /ooro_test/.test(process.env.DATABASE_URL ?? '')

async function fixture() {
  const [{ app }, { prisma }, { issueTokens }] = await Promise.all([import('./server.js'), import('./prisma.js'), import('./http.js')])
  const staff = async (role: 'FINANCE' | 'SUPER_ADMIN' | 'OPERATIONS') => {
    const user = await prisma.user.create({ data: { role, accountStatus: 'ACTIVE' } })
    return (await issueTokens(user.id, role, undefined, { mfaVerifiedAt: new Date() })).accessToken
  }
  const driver = await prisma.driver.create({ data: { user: { create: { role: 'DRIVER', accountStatus: 'ACTIVE' } } } })
  const token = (await issueTokens(driver.userId, 'DRIVER', driver.id)).accessToken
  const call = async (bearer: string, method: 'GET' | 'POST', url: string, payload?: object) => {
    const response = await app.inject({ method, url, headers: { authorization: `Bearer ${bearer}` }, payload })
    return { status: response.statusCode, data: response.json().data, code: response.json().error?.code as string | undefined }
  }
  return { prisma, driver, token, call, finance: await staff('FINANCE'), second: await staff('FINANCE'), operations: await staff('OPERATIONS') }
}

test('money moves only through staff verification, release, approval and an external reference', { skip: !enabled }, async () => {
  const { prisma, driver, token, call, finance, second: approver, operations } = await fixture()
  const entry = await prisma.earningEntry.create({ data: { driverId: driver.id, type: 'ADJUSTMENT', amountMinor: 5_000_00n } })
  const earn = (action: string, who = finance) => call(who, 'POST', `/api/admin/earnings/${entry.id}/${action}`)

  assert.equal((await earn('verify', operations)).status, 403)
  assert.equal((await earn('release')).status, 409, 'unverified earnings cannot be released')
  assert.equal((await earn('verify')).data.status, 'VERIFIED')
  assert.equal((await call(token, 'GET', '/api/wallet')).data.availableBalanceMinor, '0')
  assert.equal((await call(token, 'GET', '/api/wallet')).data.pendingBalanceMinor, '500000')
  assert.equal((await earn('release', approver)).data.status, 'AVAILABLE')
  assert.equal((await earn('release', approver)).data.status, 'AVAILABLE', 'a repeat changes nothing')

  assert.equal((await call(token, 'POST', '/api/payout-methods', { type: 'UPI', value: 'not a upi id' })).status, 422)
  const method = (await call(token, 'POST', '/api/payout-methods', { type: 'UPI', value: 'synthetic.driver@okbank' })).data
  const stored = await prisma.payoutMethod.findUniqueOrThrow({ where: { id: method.id } })
  assert.ok(!stored.secretRef.includes('synthetic') && stored.secretRef.startsWith('enc1:'))
  const request = () => call(token, 'POST', '/api/payouts', { payoutMethodId: method.id, amountMinor: 2_000_00, idempotencyKey: randomUUID() })
  assert.equal((await request()).status, 404, 'an unverified method cannot be paid')
  assert.equal((await call(finance, 'GET', `/api/admin/payout-methods/${method.id}/value`)).data.value, 'synthetic.driver@okbank')
  assert.equal((await call(operations, 'GET', `/api/admin/payout-methods/${method.id}/value`)).status, 403)
  assert.equal((await call(finance, 'POST', `/api/admin/payout-methods/${method.id}/verify`)).data.status, 'VERIFIED')

  const created = await request()
  assert.equal(created.data.status, 'REQUESTED')
  const move = (id: string, to: string, extra: object = {}) => call(to === 'PROCESSING' || to === 'COMPLETED' ? approver : finance, 'POST', `/api/admin/payouts/${id}/transition`, { to, ...extra })
  assert.equal((await move(created.data.id, 'COMPLETED', { reference: 'UTR-1' })).status, 409, 'no skipping review')
  assert.equal((await move(created.data.id, 'UNDER_REVIEW', { reference: 'NOTE-1' })).status, 200)
  assert.equal((await move(created.data.id, 'UNDER_REVIEW', { reference: 'NOTE-1' })).status, 200, 'a repeated step succeeds')
  assert.equal((await move(created.data.id, 'PROCESSING')).status, 200)
  assert.equal((await move(created.data.id, 'COMPLETED')).status, 422, 'paid needs the transfer reference')
  const reference = `UTR-${randomUUID()}`
  const both = await Promise.all([move(created.data.id, 'COMPLETED', { reference }), move(created.data.id, 'COMPLETED', { reference })])
  assert.deepEqual(both.map(reply => reply.status), [200, 200])
  assert.equal((await move(created.data.id, 'FAILED', { reason: 'late' })).status, 409)

  const second = (await request()).data
  await move(second.id, 'UNDER_REVIEW'); await move(second.id, 'PROCESSING')
  assert.equal((await move(second.id, 'COMPLETED', { reference })).status, 409, 'one transfer cannot pay two payouts')
  assert.equal((await move(second.id, 'FAILED', { reason: 'bank returned it' })).status, 200)
  const third = (await request()).data
  assert.equal((await move(third.id, 'REJECTED', { reason: 'details do not match' })).status, 200)
  const listed = (await call(token, 'GET', '/api/payouts')).data as Array<{ id: string; status: string; stage: string }>
  assert.deepEqual([second.id, third.id].map(id => listed.find(item => item.id === id)).map(item => [item!.status, item!.stage]), [['FAILED', 'FAILED'], ['FAILED', 'REJECTED']], 'old driver apps know FAILED but not REJECTED')

  // A session whose authenticator code is old cannot read account details.
  await prisma.session.updateMany({ where: { user: { role: 'FINANCE' } }, data: { mfaVerifiedAt: new Date(Date.now() - 11 * 60_000) } })
  assert.equal((await call(finance, 'GET', `/api/admin/payout-methods/${method.id}/value`)).code, 'MFA_REAUTH_REQUIRED')
  await prisma.session.updateMany({ where: { user: { role: 'FINANCE' } }, data: { mfaVerifiedAt: new Date() } })
  const books = (await call(finance, 'GET', `/api/admin/drivers/${driver.id}/reconciliation`)).data
  assert.deepEqual([books.released, books.paid, books.reserved, books.available, books.balanced], ['500000', '200000', '0', '300000', true])
  assert.ok(await prisma.auditLog.count({ where: { entityId: created.data.id } }) >= 4)
})

test('one source of pay is recorded once', { skip: !enabled }, async () => {
  const { prisma, driver } = await fixture()
  const ride = await prisma.ride.create({ data: { driverId: driver.id, provider: 'OORO_NATIVE', source: 'SYNTHETIC', state: 'COMPLETED' } })
  const add = () => prisma.earningEntry.create({ data: { driverId: driver.id, rideId: ride.id, type: 'BASE_COMPENSATION', amountMinor: 1n, sourceKey: `ride:${ride.id}:BASE_COMPENSATION` } })
  await add()
  await assert.rejects(add(), /Unique/)
})
