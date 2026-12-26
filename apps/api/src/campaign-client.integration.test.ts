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
    const names = async (query: Parameters<typeof findCampaignClients>[1]) => (await findCampaignClients(prisma, query)).clients.map(item => item.organization)
    assert.deepEqual(await names({ search: suffix }), [`brand org ${suffix}`, `shop org ${suffix}`])
    const found = await findCampaignClients(prisma, { email: ` BRAND-${suffix}@EXAMPLE.TEST ` })
    assert.deepEqual(found.clients, [{ userId: brand.id, organizationId: organizations[0], email: brand.email, name: brand.name, organization: `brand org ${suffix}`, type: 'BRAND' }])
    assert.deepEqual(await names({ email: `pending-${suffix}@example.test` }), [])
    assert.deepEqual(await names({ email: `brand-${suffix}` }), [])

    // More clients than one page holds: every one is reachable, once.
    for (let index = 0; index < 70; index++) await make(`many${String(index).padStart(2, '0')}`, 'BUSINESS', 'VERIFIED')
    const first = await findCampaignClients(prisma, { search: 'many', take: 50 })
    const second = await findCampaignClients(prisma, { search: 'many', skip: 50, take: 50 })
    assert.deepEqual([first.total, first.clients.length, second.clients.length], [70, 50, 20])
    assert.equal(new Set([...first.clients, ...second.clients].map(item => item.organizationId)).size, 70)
    assert.deepEqual(await names({ search: `many69 org ${suffix}` }), [`many69 org ${suffix}`])

    // One person in two verified organisations: the chosen organisation is the one used.
    const extra = await prisma.organization.create({ data: { name: `zeta org ${suffix}`, type: 'BUSINESS', verificationStatus: 'VERIFIED', members: { create: { userId: brand.id } } } })
    organizations.push(extra.id)
    assert.deepEqual(await names({ email: brand.email, organizationId: extra.id }), [`zeta org ${suffix}`])
    assert.deepEqual(await names({ email: brand.email, organizationId: organizations[1] }), [])
  } finally {
    await prisma.organization.deleteMany({ where: { id: { in: organizations } } })
    await prisma.webAccount.deleteMany({ where: { id: { in: accounts } } })
  }
})
