import assert from 'node:assert/strict'
import test from 'node:test'
import { randomUUID } from 'node:crypto'
import type { Prisma } from '@prisma/client'
import { prisma } from './prisma.js'
import { CampaignPaymentError, campaignAccount, recordOfflinePayment, recordRefund, setAgreedAmount } from './domain/campaign-payment.js'

const enabled = process.env.OORO_DELIVERY_TESTS === 'true' && /ooro_test/.test(process.env.DATABASE_URL ?? '')

async function fixture() {
  const actor = await prisma.user.create({ data: { role: 'FINANCE', accountStatus: 'ACTIVE' } })
  const campaign = await prisma.campaign.create({ data: { name: `Synthetic billing ${randomUUID()}`, status: 'APPROVED' } })
  const run = <T>(work: (tx: Prisma.TransactionClient) => Promise<T>) => prisma.$transaction(work)
  const base = { campaignId: campaign.id, actorId: actor.id, actorRole: 'FINANCE' }
  const pay = (amountPaise: number, extra: object = {}, reference = `UTR-${randomUUID()}`) => run(tx => recordOfflinePayment(tx, { ...base, reference, amountPaise, ...extra }))
  const refund = (amountPaise: number, extra: object = {}, reference = `RF-${randomUUID()}`) => run(tx => recordRefund(tx, { ...base, reference, amountPaise, note: 'synthetic cancellation', ...extra }))
  const agree = (amountPaise: number, actorRole = 'FINANCE') => run(tx => setAgreedAmount(tx, { ...base, actorRole, amountPaise }))
  const state = async () => { const account = await campaignAccount(prisma, campaign.id); return [account.fundingStatus, account.paidPaise, account.refundedPaise, account.outstandingPaise] }
  const rejects = (promise: Promise<unknown>, code: string) => assert.rejects(promise, (error: unknown) => error instanceof CampaignPaymentError && error.code === code, code)
  return { campaign, pay, refund, agree, state, rejects }
}

test('an agreed amount is met by installments, to the paisa, and never silently exceeded', { skip: !enabled }, async () => {
  const f = await fixture()
  await f.agree(1_000_001)
  await f.pay(400_000)
  assert.deepEqual(await f.state(), ['UNFUNDED', 400_000n, 0n, 600_001n])
  await f.rejects(f.pay(600_002), 'OVERPAYMENT')
  await f.rejects(f.pay(600_002, { override: true, note: 'x' }), 'OVERPAYMENT')
  const reference = `UTR-${randomUUID()}`
  const twice = await Promise.all([f.pay(600_001, {}, reference), f.pay(600_001, {}, reference)])
  assert.deepEqual(twice.map(item => item.alreadyRecorded).sort(), [false, true])
  assert.deepEqual(await f.state(), ['PAID', 1_000_001n, 0n, 0n])
  await f.rejects(f.agree(2_000_000), 'ALREADY_FUNDED')
})

test('a Super Admin may accept a different amount, with a reason on record', { skip: !enabled }, async () => {
  const f = await fixture()
  await f.agree(500_00)
  await f.rejects(f.pay(400_00, { override: true, note: 'discount agreed' }), 'FORBIDDEN')
  await f.rejects(f.pay(400_00, { override: true, actorRole: 'SUPER_ADMIN' }), 'INVALID_PAYMENT')
  await f.pay(400_00, { override: true, actorRole: 'SUPER_ADMIN', note: 'discount agreed' })
  assert.equal((await f.state())[0], 'PAID')
})

test('refunds are off until approved, and never exceed what was received', { skip: !enabled }, async (t) => {
  const f = await fixture()
  await f.pay(900_00)
  await f.rejects(f.refund(100_00), 'REFUNDS_DISABLED')
  process.env.OORO_CAMPAIGN_REFUNDS_ENABLED = 'true'
  t.after(() => { delete process.env.OORO_CAMPAIGN_REFUNDS_ENABLED })
  await f.rejects(f.refund(100_00), 'CAMPAIGN_STILL_OPEN')
  await prisma.campaign.update({ where: { id: f.campaign.id }, data: { status: 'STOPPED' } })
  await f.rejects(f.refund(900_01), 'REFUND_TOO_LARGE')
  const both = await Promise.allSettled([f.refund(600_00), f.refund(600_00)])
  assert.deepEqual(both.map(item => item.status).sort(), ['fulfilled', 'rejected'])
  const reference = `RF-${randomUUID()}`
  await f.refund(300_00, {}, reference); await f.refund(300_00, {}, reference)
  assert.deepEqual(await f.state(), ['REFUNDED', 900_00n, 900_00n, 0n])
  await assert.rejects(prisma.campaignLedgerEntry.deleteMany({ where: { campaignId: f.campaign.id } }), /append-only/)
})
