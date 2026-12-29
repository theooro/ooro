import assert from 'node:assert/strict'
import test from 'node:test'
import { randomUUID } from 'node:crypto'
import { app } from './server.js'
import { prisma } from './prisma.js'
import { issueTokens } from './http.js'

const enabled = process.env.OORO_ADMIN_AUTH_INTEGRATION_TESTS === 'true' && /ooro_test/.test(process.env.DATABASE_URL ?? '')
const zones = { primaryWidthPercent: 70, adHeightPercent: 86, qrHeightPercent: 47, newsScrollSpeed: 42, layoutType: 'AD_NAV_OFFER' }

async function bearer(role: string, mfaVerifiedAt: Date) {
  const user = await prisma.user.create({ data: { role, accountStatus: 'ACTIVE', email: `zones-${randomUUID()}@example.test` } })
  return { id: user.id, token: (await issueTokens(user.id, role, undefined, { mfaVerifiedAt })).accessToken }
}

test.after(async () => { await app.close(); await prisma.$disconnect() })

test('screen zones are written only with device permission and a recent authenticator code', { skip: !enabled }, async () => {
  const display = await prisma.display.create({ data: { deviceId: `zones-${randomUUID()}`, name: 'Synthetic zones screen' } })
  const put = (token: string, payload: object = zones, id = display.id) => app.inject({ method: 'PUT', url: `/api/admin/displays/${id}/zones`, headers: { authorization: `Bearer ${token}` }, payload })

  const stale = await put((await bearer('OPERATIONS', new Date(Date.now() - 11 * 60_000))).token)
  assert.deepEqual([stale.statusCode, stale.json().error?.code], [403, 'MFA_REAUTH_REQUIRED'])
  for (const role of ['SUPPORT', 'FINANCE']) assert.equal((await put((await bearer(role, new Date())).token)).statusCode, 403, role)
  assert.equal(await prisma.displayZoneConfig.count({ where: { displayId: display.id } }), 0)

  const operator = await bearer('OPERATIONS', new Date())
  const saved = await put(operator.token)
  assert.equal(saved.statusCode, 200, saved.body)
  assert.equal(saved.json().data.primaryWidthPercent, 70)
  assert.equal(saved.json().data.layoutContractVersion, 1)
  assert.equal(saved.json().data.playerSupportsSponsoredSlot, false)
  const audit = await prisma.auditLog.findFirstOrThrow({ where: { action: 'DISPLAY_ZONE_CONFIG_UPDATED', actorId: operator.id } })
  assert.equal(audit.entityId, saved.json().data.id)

  assert.equal((await put(operator.token, { ...zones, layoutType: 'V3_SPONSORED' })).statusCode, 409)
  assert.equal((await put(operator.token, { ...zones, primaryWidthPercent: 99 })).statusCode, 422)
  assert.equal((await put(operator.token, zones, randomUUID())).statusCode, 404)
})
