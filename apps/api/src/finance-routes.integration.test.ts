import assert from 'node:assert/strict'
import test, { after } from 'node:test'
import { randomUUID } from 'node:crypto'
import { app } from './server.js'
import { prisma } from './prisma.js'
import { issueTokens } from './http.js'

type Item = Record<string, string>
type Payload = { id: string; items: Item[]; earnings: Record<string, string> } & Record<string, unknown>
const enabled = process.env.OORO_DELIVERY_TESTS === 'true' && /ooro_test/.test(process.env.DATABASE_URL ?? '')

async function as(role: 'SUPER_ADMIN' | 'ADMIN' | 'FINANCE' | 'SUPPORT', mfaMinutesAgo = 0) {
  const user = await prisma.user.create({ data: { role, accountStatus: 'ACTIVE' } })
  const token = (await issueTokens(user.id, role, undefined, { mfaVerifiedAt: new Date(Date.now() - mfaMinutesAgo * 60_000) })).accessToken
  const call = async (method: 'GET' | 'POST', url: string, payload?: object) => {
    const response = await app.inject({ method, url: `/api/admin/finance/${url}`, headers: { authorization: `Bearer ${token}` }, payload })
    return { status: response.statusCode, ...response.json() as { data: Payload; error?: { code: string } } }
  }
  return { user, call }
}
const rules = { basePaise: 100_00, baseBasis: 'DUTY_SESSION', minDutyMinutes: 30, maxBasePerDay: 1, ridePaise: 0, adPerMinutePaise: 0, compensateCachedPlays: false }

test('Finance drafts pay rates, a Super Admin approves, and worked duty becomes pay awaiting verification', { skip: !enabled }, async () => {
  const finance = await as('FINANCE'), owner = await as('SUPER_ADMIN')
  process.env.OORO_PRIMARY_OWNER_USER_ID = owner.user.id
  const driver = await prisma.driver.create({ data: { user: { create: { role: 'DRIVER', accountStatus: 'ACTIVE', name: `Synthetic ${randomUUID()}` } } }, include: { user: true } })
  await prisma.dutySession.create({ data: { driverId: driver.id, status: 'ENDED', startedAt: new Date(Date.now() - 3_600_000), endedAt: new Date() } })
  const plan = (await finance.call('POST', 'compensation/plans', { name: 'Synthetic plan', rules })).data
  assert.equal((await finance.call('POST', `compensation/plans/${plan.id}/approve`)).status, 403)
  assert.equal((await owner.call('POST', `compensation/plans/${plan.id}/approve`)).status, 200)
  const assignment = (await finance.call('POST', 'compensation/assignments', { planId: plan.id, driverId: driver.id, effectiveFrom: new Date(Date.now() - 86_400_000).toISOString() })).data
  assert.equal((await owner.call('POST', `compensation/assignments/${assignment.id}/approve`)).status, 200)
  assert.equal((await finance.call('POST', 'accrue', { driverId: driver.id })).status, 200)
  assert.equal((await finance.call('POST', 'accrue', { driverId: driver.id })).status, 200)
  const manual = { driverId: driver.id, type: 'BONUS', amountRupees: '50.00', reason: 'Synthetic bonus', reference: `B-${randomUUID()}` }
  assert.equal((await finance.call('POST', 'earnings', manual)).status, 200)
  const rows = (await finance.call('GET', `earnings?driverId=${driver.id}`)).data.items
  assert.deepEqual(rows.map((row: Item) => [row.type, row.amountMinor, row.status, row.driverName]).sort(), [['BASE_COMPENSATION', '10000', 'PENDING', driver.user.name], ['BONUS', '5000', 'PENDING', driver.user.name]])
  const summary = (await finance.call('GET', `summary`)).data
  assert.ok(BigInt(summary.earnings.PENDING) >= 15000n)
  for (const key of ['available', 'payouts', 'payoutMethodsPending', 'advertisers']) assert.ok(key in summary, key)
  const history = (await finance.call('GET', 'history')).data.items.map((item: Item) => item.action)
  for (const action of ['COMPENSATION_PLAN_APPROVED', 'COMPENSATION_APPROVED', 'EARNING_BONUS_ENTERED']) assert.ok(history.includes(action), action)
})

test('advertiser money is recorded with a fresh code, and shows as outstanding and refunded', { skip: !enabled }, async () => {
  const finance = await as('FINANCE'), stale = await as('FINANCE', 30)
  const campaign = await prisma.campaign.create({ data: { name: `Synthetic billing ${randomUUID()}`, ownerEmail: 'billing@synthetic.invalid', commercialFundingStatus: 'UNFUNDED' } })
  const url = `campaigns/${campaign.id}/payment`
  assert.equal((await stale.call('POST', url, { action: 'AGREE', reference: 'PO-1', amountRupees: '100.00' })).error?.code, 'MFA_REAUTH_REQUIRED')
  assert.equal((await finance.call('POST', url, { action: 'AGREE', reference: 'PO-1', amountRupees: '100.00' })).status, 200)
  const recorded = await finance.call('POST', url, { reference: `R-${randomUUID()}`, amountRupees: '40.00' })
  assert.equal(recorded.status, 200)
  const reconciler = await as('FINANCE')
  assert.equal((await reconciler.call('POST', `payments/${(recorded.data as unknown as { requestId: string }).requestId}/confirm`, {})).status, 200)
  const row = (await finance.call('GET', `campaigns?search=${encodeURIComponent(campaign.name)}`)).data.items[0]
  assert.deepEqual([row.agreedPaise, row.paidPaise, row.outstandingPaise, row.refundedPaise], ['10000', '4000', '6000', '0'])
  assert.equal((await finance.call('GET', `ledger?campaignId=${campaign.id}`)).data.items.length, 1)
})

test('only Finance and Super Admin reach the workspace', { skip: !enabled }, async () => {
  for (const role of ['ADMIN', 'SUPPORT'] as const) for (const url of ['summary', 'earnings', 'payouts', 'campaigns', 'history']) assert.equal((await (await as(role)).call('GET', url)).status, 403, `${role} ${url}`)
})

after(async () => { if (enabled) await app.close() })
