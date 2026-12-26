import assert from 'node:assert/strict'
import test from 'node:test'
import { randomUUID } from 'node:crypto'
import { prisma } from './prisma.js'
import { findCampaignClients } from './domain/campaign-client.js'

const enabled = process.env.OORO_DELIVERY_TESTS === 'true' && /ooro_test/.test(process.env.DATABASE_URL ?? '')

test('staff can only create campaigns for verified brand and business accounts', { skip: !enabled }, async () => {
  const suffix = randomUUID().slice(0, 12)
  const accounts: string[] = []
  const organizations: string[] = []
  const make = async (key: string, type: string, verificationStatus: string) => {
    const account = await prisma.webAccount.create({ data: { email: `${key}-${suffix}@example.test`, passwordHash: 'x', name: `${key} person ${suffix}`, accountType: type } })
    const organization = await prisma.organization.create({ data: { name: `${key} org ${suffix}`, type, verificationStatus, members: { create: { userId: account.id } } } })
    accounts.push(account.id); organizations.push(organization.id)
    return account
  }
  try {
    const brand = await make('brand', 'BRAND', 'VERIFIED')
    await make('shop', 'BUSINESS', 'VERIFIED')
    await make('pending', 'BRAND', 'PENDING')
    await make('agency', 'AGENCY', 'VERIFIED')
    assert.deepEqual((await findCampaignClients(prisma, { search: suffix })).map(item => item.organization), [`brand org ${suffix}`, `shop org ${suffix}`])
    assert.deepEqual(await findCampaignClients(prisma, { email: ` BRAND-${suffix}@EXAMPLE.TEST ` }), [{ userId: brand.id, email: brand.email, name: brand.name, organization: `brand org ${suffix}`, type: 'BRAND' }])
    assert.deepEqual(await findCampaignClients(prisma, { email: `pending-${suffix}@example.test` }), [])
    assert.deepEqual(await findCampaignClients(prisma, { email: `brand-${suffix}` }), [])
  } finally {
    await prisma.organization.deleteMany({ where: { id: { in: organizations } } })
    await prisma.webAccount.deleteMany({ where: { id: { in: accounts } } })
  }
})
