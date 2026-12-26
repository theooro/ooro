import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { PrismaClient } from '@prisma/client'
import { campaignClientOrganization, clientProfile, listClients, setAccountManager } from './domain/client-workspace.js'

const enabled = process.env.OORO_DELIVERY_TESTS === 'true'
const everything = { contacts: true, finance: true, audit: true }

test('a client workspace holds only that client, and shows staff only what their access allows', { skip: !enabled }, async (t) => {
  const db = new PrismaClient()
  const run = randomUUID().slice(0, 8)
  const client = async (name: string) => {
    const account = await db.webAccount.create({ data: { email: `${name}-${run}@example.test`, passwordHash: 'x', name: `${name} ${run}`, accountType: 'BRAND' } })
    const organization = await db.organization.create({ data: { name: `${name} ${run}`, type: 'BRAND', verificationStatus: 'VERIFIED', members: { create: { userId: account.id } } } })
    const campaign = await db.campaign.create({ data: { name: `${name} campaign`, userId: account.id, status: 'ACTIVE' } })
    return { account, organization, campaign }
  }
  const [a, b] = [await client('alpha'), await client('beta')]
  const staff = await db.user.create({ data: { role: 'ADMIN', accountStatus: 'ACTIVE', name: `Manager ${run}` } })
  t.after(async () => {
    await db.auditLog.deleteMany({ where: { entityId: { in: [a.organization.id, b.organization.id] } } })
    await db.campaign.deleteMany({ where: { id: { in: [a.campaign.id, b.campaign.id] } } })
    await db.organization.deleteMany({ where: { id: { in: [a.organization.id, b.organization.id] } } })
    await db.webAccount.deleteMany({ where: { id: { in: [a.account.id, b.account.id] } } })
    await db.user.delete({ where: { id: staff.id } })
    await db.$disconnect()
  })

  assert.equal((await listClients(db, { search: a.account.email })).total, 0, 'person search needs contact access')
  assert.equal((await listClients(db, { search: a.account.email, searchPeople: true })).total, 1)
  const found = await listClients(db, { search: `alpha ${run}` })
  assert.deepEqual(found.clients.map(item => [item.name, item.campaigns, item.active]), [[`alpha ${run}`, 1, 1]])

  const full = (await clientProfile(db, a.organization.id, everything))!
  assert.deepEqual(full.campaigns.map(item => item.id), [a.campaign.id])
  assert.equal(full.members?.[0].email, a.account.email)
  assert.equal(full.finance?.unfunded, 1)

  const limited = (await clientProfile(db, a.organization.id, { contacts: false, finance: false, audit: false }))!
  assert.deepEqual([limited.members, limited.finance, limited.audit, limited.memberCount], [null, null, null, 1])

  assert.equal((await campaignClientOrganization(db, b.campaign.id))?.id, b.organization.id)
  assert.equal(await setAccountManager(db, a.organization.id, a.account.id, { userId: staff.id, role: 'ADMIN' }), 'NOT_STAFF')
  assert.equal(await setAccountManager(db, a.organization.id, staff.id, { userId: staff.id, role: 'ADMIN' }), 'OK')
  assert.deepEqual((await listClients(db, { managerId: staff.id })).clients.map(item => item.manager), [`Manager ${run}`])
})
