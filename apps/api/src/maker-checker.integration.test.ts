import assert from 'node:assert/strict'
import test, { after } from 'node:test'
import { randomUUID } from 'node:crypto'
import { app } from './server.js'
import { prisma } from './prisma.js'
import { issueTokens } from './http.js'

const enabled = process.env.OORO_DELIVERY_TESTS === 'true' && /ooro_test/.test(process.env.DATABASE_URL ?? '')

async function as(role: 'SUPER_ADMIN' | 'FINANCE', owner = false) {
  const user = await prisma.user.create({ data: { role, accountStatus: 'ACTIVE' } })
  if (owner) process.env.OORO_PRIMARY_OWNER_USER_ID = user.id
  const token = (await issueTokens(user.id, role, undefined, { mfaVerifiedAt: new Date() })).accessToken
  const send = async (url: string, payload?: object, method: 'GET' | 'POST' = 'POST') => {
    const response = await app.inject({ method, url: `/api/admin/${url}`, headers: { authorization: `Bearer ${token}` }, payload })
    const body = response.json() as { data?: Record<string, string> & { items?: Array<Record<string, string>> }; error?: { code: string } }
    return { status: response.statusCode, data: body.data!, code: body.error?.code }
  }
  return { user, send, get: (url: string) => send(url, undefined, 'GET') }
}
const driverRecord = () => prisma.driver.create({ data: { user: { create: { role: 'DRIVER', accountStatus: 'ACTIVE' } } } })
const rules = { basePaise: 100_00, baseBasis: 'DUTY_SESSION', minDutyMinutes: 0, maxBasePerDay: 1, ridePaise: 0, adPerMinutePaise: 0, compensateCachedPlays: false }

test('whoever enters or verifies an earning cannot release it', { skip: !enabled }, async () => {
  const maker = await as('FINANCE'), checker = await as('FINANCE'), driver = await driverRecord()
  const entry = (await maker.send('finance/earnings', { driverId: driver.id, type: 'BONUS', amountRupees: '10.00', reason: 'Synthetic', reference: `M-${randomUUID()}` })).data
  assert.equal((await maker.send(`earnings/${entry.id}/verify`, {})).code, 'SECOND_PERSON_REQUIRED')
  assert.equal((await checker.send(`earnings/${entry.id}/verify`, {})).status, 200)
  assert.equal((await maker.send(`earnings/${entry.id}/release`, {})).code, 'SECOND_PERSON_REQUIRED')
  assert.equal((await checker.send(`earnings/${entry.id}/release`, {})).code, 'SECOND_PERSON_REQUIRED', 'the verifier releases nothing')
  const third = await as('SUPER_ADMIN')
  assert.equal((await third.send(`earnings/${entry.id}/release`, {})).status, 200)
})

test('a payout is approved by someone other than its reviewer', { skip: !enabled }, async () => {
  const reviewer = await as('FINANCE'), approver = await as('FINANCE'), driver = await driverRecord()
  const method = await prisma.payoutMethod.create({ data: { driverId: driver.id, type: 'UPI', maskedValue: 'x', secretRef: 'x' } })
  const payout = await prisma.payout.create({ data: { driverId: driver.id, payoutMethodId: method.id, amountMinor: 100n, idempotencyKey: randomUUID() } })
  const move = (who: typeof reviewer, to: string) => who.send(`payouts/${payout.id}/transition`, { to })
  assert.equal((await move(reviewer, 'UNDER_REVIEW')).status, 200)
  assert.equal((await move(reviewer, 'PROCESSING')).code, 'SECOND_PERSON_REQUIRED')
  assert.equal((await move(approver, 'PROCESSING')).status, 200)
})

test('a refund reaches the ledger only when a second person approves it', { skip: !enabled }, async () => {
  process.env.OORO_CAMPAIGN_REFUNDS_ENABLED = 'true'
  const maker = await as('FINANCE'), checker = await as('FINANCE')
  const campaign = await prisma.campaign.create({ data: { name: `Synthetic refund ${randomUUID()}`, ownerEmail: 'r@synthetic.invalid', commercialFundingStatus: 'UNFUNDED' } })
  const url = `finance/campaigns/${campaign.id}/payment`
  assert.equal((await maker.send(url, { reference: `P-${randomUUID()}`, amountRupees: '50.00' })).status, 200)
  await prisma.campaign.update({ where: { id: campaign.id }, data: { status: 'STOPPED' } })
  const refunds = () => prisma.campaignLedgerEntry.count({ where: { campaignId: campaign.id, type: 'REFUND' } })
  assert.equal((await maker.send(url, { action: 'REFUND', reference: `R-${campaign.id}`, amountRupees: '60.00', note: 'Synthetic' })).code, 'REFUND_TOO_LARGE')
  assert.equal((await maker.send(url, { action: 'REFUND', reference: `R-${campaign.id}`, amountRupees: '50.00', note: 'Synthetic' })).status, 200)
  assert.equal(await refunds(), 0)
  const request = (await checker.get('finance/refunds')).data.items!.find(item => item.campaignId === campaign.id)!
  assert.equal((await maker.send(`finance/refunds/${request.id}/approve`)).code, 'SECOND_PERSON_REQUIRED')
  assert.equal((await checker.send(`finance/refunds/${request.id}/approve`)).status, 200)
  assert.equal((await checker.send(`finance/refunds/${request.id}/approve`)).status, 200)
  assert.equal(await refunds(), 1)
})

test('only the owner approves plans and assignments, and never their own', { skip: !enabled }, async () => {
  const finance = await as('FINANCE'), superAdmin = await as('SUPER_ADMIN'), owner = await as('SUPER_ADMIN', true), driver = await driverRecord()
  assert.equal((await owner.send('finance/compensation/plans', { name: 'Owner draft', rules })).code, 'SECOND_PERSON_REQUIRED')
  const plan = (await finance.send('finance/compensation/plans', { name: 'Synthetic maker', rules })).data
  assert.equal((await superAdmin.send(`finance/compensation/plans/${plan.id}/approve`)).status, 403)
  assert.equal((await owner.send(`finance/compensation/plans/${plan.id}/approve`)).status, 200)
  const assignment = (await finance.send('finance/compensation/assignments', { planId: plan.id, driverId: driver.id, effectiveFrom: new Date(Date.now() - 86_400_000).toISOString() })).data
  const session = await prisma.dutySession.create({ data: { driverId: driver.id, status: 'ENDED', startedAt: new Date(Date.now() - 3_600_000), endedAt: new Date() } })
  const accrued = async () => { await finance.send('finance/accrue', { driverId: driver.id }); return prisma.earningEntry.count({ where: { dutySessionId: session.id } }) }
  assert.equal(await accrued(), 0, 'a proposed assignment pays nothing')
  assert.equal((await finance.send(`finance/compensation/assignments/${assignment.id}/approve`)).status, 403)
  assert.equal((await owner.send(`finance/compensation/assignments/${assignment.id}/approve`)).status, 200)
  assert.equal(await accrued(), 1)
})

test('financial audit records cannot be changed or removed', { skip: !enabled }, async () => {
  const finance = await as('FINANCE'), driver = await driverRecord()
  const entry = (await finance.send('finance/earnings', { driverId: driver.id, type: 'BONUS', amountRupees: '1.00', reason: 'Synthetic', reference: `A-${randomUUID()}` })).data
  const where = { entityId: entry.id }
  await assert.rejects(prisma.auditLog.deleteMany({ where }), /append-only/)
  await assert.rejects(prisma.auditLog.updateMany({ where, data: { action: 'NOTHING' } }), /append-only/)
  assert.equal(await prisma.auditLog.count({ where }), 1)
})

after(async () => { delete process.env.OORO_PRIMARY_OWNER_USER_ID; if (enabled) await app.close() })
