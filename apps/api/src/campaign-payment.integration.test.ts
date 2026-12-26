import assert from 'node:assert/strict'
import test from 'node:test'
import { randomUUID } from 'node:crypto'
import { prisma } from './prisma.js'
import { CampaignPaymentError, listAwaitingPayment, recordOfflinePayment } from './domain/campaign-payment.js'

const enabled = process.env.OORO_DELIVERY_TESTS === 'true' && /ooro_test/.test(process.env.DATABASE_URL ?? '')

test('a payment is recorded once, by finance, and only for money not already received', { skip: !enabled }, async () => {
  const suffix = randomUUID()
  const make = (funding = 'UNFUNDED', status = 'APPROVED') => prisma.campaign.create({ data: { name: `Synthetic payment ${suffix}`, status, commercialFundingStatus: funding } })
  const [first, second, third, internal, archived] = [await make(), await make(), await make(), await make('INTERNAL_TEST'), await make('UNFUNDED', 'ARCHIVED')]
  const actor = await prisma.user.create({ data: { email: `payment-${suffix}@example.test`, role: 'FINANCE', accountStatus: 'ACTIVE' } })
  const record = (campaignId: string, reference: string, amountPaise = 150_000, actorRole = 'FINANCE') =>
    prisma.$transaction(tx => recordOfflinePayment(tx, { campaignId, reference, amountPaise, actorId: actor.id, actorRole }))
  const rejects = (promise: Promise<unknown>, code: string) => assert.rejects(promise, (error: unknown) => error instanceof CampaignPaymentError && error.code === code)
  const funding = async (id: string) => (await prisma.campaign.findUniqueOrThrow({ where: { id } })).commercialFundingStatus
  try {
    await rejects(record(first.id, `UTR-${suffix}`, 150_000, 'ADMIN'), 'FORBIDDEN')
    for (const amount of [0, -5, 10.5]) await rejects(record(first.id, `UTR-${suffix}`, amount), 'INVALID_PAYMENT')
    await rejects(record(first.id, '  '), 'INVALID_PAYMENT')
    assert.equal(await funding(first.id), 'UNFUNDED')

    assert.deepEqual(await record(first.id, `UTR-${suffix}`), { alreadyRecorded: false })
    assert.equal(await funding(first.id), 'PAID')
    assert.deepEqual(await record(first.id, ` utr-${suffix} `), { alreadyRecorded: true })
    await rejects(record(first.id, `OTHER-${suffix}`), 'ALREADY_FUNDED')
    await rejects(record(first.id, `UTR-${suffix}`, 1), 'REFERENCE_USED')
    await rejects(record(second.id, `UTR-${suffix}`), 'REFERENCE_USED')
    await rejects(record(internal.id, `INT-${suffix}`), 'ALREADY_FUNDED')
    await rejects(record(archived.id, `ARC-${suffix}`), 'CAMPAIGN_CLOSED')
    assert.equal(await funding(second.id), 'UNFUNDED')

    const raced = await Promise.allSettled([record(third.id, `A-${suffix}`), record(third.id, `B-${suffix}`)])
    assert.deepEqual(raced.map(item => item.status).sort(), ['fulfilled', 'rejected'])
    const audit = await prisma.auditLog.findMany({ where: { action: 'CAMPAIGN_PAYMENT_RECORDED', entityId: { in: [first.id, second.id, third.id] } } })
    assert.equal(audit.length, 2)
  } finally {
    const ids = [first, second, third, internal, archived].map(item => item.id)
    await prisma.idempotencyKey.deleteMany({ where: { key: { contains: suffix.toUpperCase() } } })
    await prisma.campaign.deleteMany({ where: { id: { in: ids } } })
    await prisma.auditLog.deleteMany({ where: { actorId: actor.id } })
    await prisma.user.delete({ where: { id: actor.id } })
  }
})

test('finance sees the client campaigns still awaiting money, and nothing else', { skip: !enabled }, async () => {
  const suffix = randomUUID()
  const make = (name: string, data: object) => prisma.campaign.create({ data: { name: `${name} ${suffix}`, metadata: { advertiser: 'Synthetic Co' }, status: 'DRAFT', ownerEmail: 'client@example.test', ...data } })
  const items = [await make('due', {}), await make('paid', { commercialFundingStatus: 'PAID' }), await make('house', { ownerEmail: null }), await make('closed', { status: 'ARCHIVED' })]
  try {
    const { campaigns, total } = await listAwaitingPayment(prisma, { search: suffix })
    assert.deepEqual([total, campaigns.map(item => [item.id, item.advertiser])], [1, [[items[0]!.id, 'Synthetic Co']]])
    assert.deepEqual(Object.keys(campaigns[0]!).sort(), ['advertiser', 'endsAt', 'id', 'name', 'ownerEmail', 'startsAt', 'status'])
  } finally {
    await prisma.campaign.deleteMany({ where: { id: { in: items.map(item => item.id) } } })
  }
})
