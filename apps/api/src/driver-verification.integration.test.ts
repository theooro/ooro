import assert from 'node:assert/strict'
import test from 'node:test'
import { randomUUID } from 'node:crypto'
import { app } from './server.js'
import { prisma } from './prisma.js'
import { issueTokens } from './http.js'

const enabled = process.env.OORO_DELIVERY_TESTS === 'true' && /ooro_test/.test(process.env.DATABASE_URL ?? '')

async function staff(role: string) {
  const user = await prisma.user.create({ data: { email: `verify-${randomUUID()}@example.test`, role, accountStatus: 'ACTIVE' } })
  return { authorization: `Bearer ${(await issueTokens(user.id, role, undefined, { mfaVerifiedAt: new Date() })).accessToken}` }
}

test('a driver is taken from documents to an approved, assignable vehicle', { skip: !enabled }, async () => {
  const run = randomUUID().slice(0, 8)
  const user = await prisma.user.create({ data: { email: `applicant-${run}@example.test`, role: 'DRIVER', accountStatus: 'PENDING', driver: { create: { onboardingStatus: 'UNDER_REVIEW' } } }, include: { driver: true } })
  const driverId = user.driver!.id
  const vehicle = await prisma.vehicle.create({ data: { driverId, type: 'AUTO', registrationNumber: `KA-V-${run}`, manufacturer: 'Bajaj', model: 'RE' } })
  const documents = new Map<string, string>()
  for (const documentType of ['AADHAAR', 'PAN', 'DRIVING_LICENCE', 'RC']) {
    documents.set(documentType, (await prisma.kycDocument.create({ data: { driverId, documentType, storageKey: `test/${run}/${documentType}`, scanStatus: 'CLEAN' } })).id)
  }
  const operations = await staff('OPERATIONS'), admin = await staff('ADMIN')
  const decide = (headers: Record<string, string>, type: string) => app.inject({ method: 'POST', url: `/api/admin/drivers/${driverId}/kyc/${documents.get(type)}/decision`, headers, payload: { status: 'VERIFIED' } })
  const vehicleDecision = (headers: Record<string, string>) => app.inject({ method: 'POST', url: `/api/admin/drivers/${driverId}/vehicles/${vehicle.id}/decision`, headers, payload: { decision: 'VERIFIED', note: 'RC and photos checked' } })

  for (const type of ['AADHAAR', 'PAN', 'DRIVING_LICENCE']) assert.equal((await decide(operations, type)).statusCode, 200)
  assert.equal((await decide(operations, 'RC')).statusCode, 403, 'operations cannot approve the registration certificate')
  assert.equal((await vehicleDecision(admin)).statusCode, 409, 'no vehicle approval before its certificate')
  assert.equal((await decide(admin, 'RC')).statusCode, 200)
  assert.equal((await vehicleDecision(operations)).statusCode, 403)
  assert.equal((await vehicleDecision(admin)).statusCode, 200)
  assert.equal((await vehicleDecision(admin)).statusCode, 409, 'decided once')
  assert.equal((await prisma.vehicle.findUniqueOrThrow({ where: { id: vehicle.id } })).status, 'VERIFIED')
  const approved = await app.inject({ method: 'POST', url: `/api/admin/drivers/${driverId}/approval`, headers: admin, payload: { decision: 'APPROVE' } })
  assert.equal(approved.statusCode, 200, approved.body)
  assert.equal(await prisma.auditLog.count({ where: { entityId: vehicle.id, action: 'VEHICLE_VERIFIED' } }), 1)
})
