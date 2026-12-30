import assert from 'node:assert/strict'
import test from 'node:test'
import { createHash, randomUUID } from 'node:crypto'
import { app } from './server.js'
import { prisma } from './prisma.js'
import { issueTokens } from './http.js'
import { config } from './config.js'

const enabled = process.env.OORO_DELIVERY_TESTS === 'true' && /ooro_test/.test(process.env.DATABASE_URL ?? '')

async function staff(role: string) {
  const user = await prisma.user.create({ data: { email: `verify-${randomUUID()}@example.test`, role, accountStatus: 'ACTIVE' } })
  return { authorization: `Bearer ${(await issueTokens(user.id, role, undefined, { mfaVerifiedAt: new Date() })).accessToken}` }
}

async function applicant() {
  const run = randomUUID().slice(0, 8)
  const user = await prisma.user.create({ data: { email: `applicant-${run}@example.test`, role: 'DRIVER', accountStatus: 'PENDING', driver: { create: { onboardingStatus: 'UNDER_REVIEW' } } }, include: { driver: true } })
  const driverId = user.driver!.id
  const vehicle = (suffix: string) => prisma.vehicle.create({ data: { driverId, type: 'AUTO', registrationNumber: `KA-${suffix}-${run}`, manufacturer: 'Bajaj', model: 'RE' } })
  const document = async (documentType: string, data: { scanStatus?: string; expiresAt?: Date } = {}) => (await prisma.kycDocument.create({ data: { driverId, documentType, storageKey: `test/${run}/${randomUUID()}`, scanStatus: 'CLEAN', ...data } })).id
  return { run, driverId, user, vehicle, document }
}

const decide = (headers: Record<string, string>, driverId: string, documentId: string, status = 'VERIFIED') => app.inject({ method: 'POST', url: `/api/admin/drivers/${driverId}/kyc/${documentId}/decision`, headers, payload: { status, ...(status === 'REJECTED' ? { rejectionReason: 'Unreadable' } : {}) } })
const decideVehicle = (headers: Record<string, string>, driverId: string, vehicle: { id: string; registrationNumber: string }, rcDocumentId?: string, registrationNumber = vehicle.registrationNumber) => app.inject({ method: 'POST', url: `/api/admin/drivers/${driverId}/vehicles/${vehicle.id}/decision`, headers, payload: { decision: 'VERIFIED', note: 'RC and photos checked', registrationNumber, rcDocumentId } })
const statusOf = async (id: string) => (await prisma.vehicle.findUniqueOrThrow({ where: { id } })).status

test('a driver is taken from documents to an approved, assignable vehicle', { skip: !enabled }, async () => {
  const { driverId, vehicle, document } = await applicant()
  const auto = await vehicle('V')
  const operations = await staff('OPERATIONS'), admin = await staff('ADMIN')
  for (const type of ['AADHAAR', 'PAN', 'DRIVING_LICENCE']) assert.equal((await decide(operations, driverId, await document(type))).statusCode, 200)
  const rc = await document('RC')
  assert.equal((await decide(operations, driverId, rc)).statusCode, 403, 'operations cannot approve the registration certificate')
  assert.equal((await decideVehicle(admin, driverId, auto, rc)).statusCode, 409, 'no vehicle approval before its certificate')
  assert.equal((await decide(admin, driverId, rc)).statusCode, 200)
  assert.equal((await decideVehicle(operations, driverId, auto, rc)).statusCode, 403)
  assert.equal((await decideVehicle(admin, driverId, auto, rc, 'KA-EDITED')).statusCode, 409, 'the registration staff saw must still be current')
  assert.equal((await decideVehicle(admin, driverId, auto, rc)).statusCode, 200)
  assert.equal((await decideVehicle(admin, driverId, auto, rc)).statusCode, 409, 'decided once')
  const second = await vehicle('W')
  assert.equal((await decideVehicle(admin, driverId, second, rc)).statusCode, 409, 'one certificate, one vehicle')
  assert.equal(await statusOf(auto.id), 'VERIFIED')
  const approved = await app.inject({ method: 'POST', url: `/api/admin/drivers/${driverId}/approval`, headers: admin, payload: { decision: 'APPROVE' } })
  assert.equal(approved.statusCode, 200, approved.body)
  assert.equal(await prisma.auditLog.count({ where: { entityId: auto.id, action: 'VEHICLE_VERIFIED' } }), 1)

  assert.equal((await decide(operations, driverId, rc, 'REJECTED')).statusCode, 403)
  assert.equal((await decide(admin, driverId, rc, 'REJECTED')).statusCode, 200)
  assert.equal(await statusOf(auto.id), 'REJECTED', 'rejecting the certificate withdraws the approval')
  assert.equal(await prisma.auditLog.count({ where: { entityId: auto.id, action: 'VEHICLE_APPROVAL_REVOKED' } }), 1)
})

test('unscanned, expired, foreign and already decided documents are refused', { skip: !enabled }, async () => {
  const first = await applicant(), other = await applicant()
  const operations = await staff('OPERATIONS'), admin = await staff('ADMIN')
  const unscanned = await first.document('PAN', { scanStatus: 'PENDING' })
  assert.equal((await app.inject({ method: 'GET', url: `/api/admin/drivers/${first.driverId}/documents/${unscanned}/access`, headers: admin })).statusCode, 409)
  assert.equal((await decide(admin, first.driverId, unscanned)).statusCode, 409)
  const old = await first.document('DRIVING_LICENCE', { expiresAt: new Date(Date.now() - 86_400_000) })
  assert.equal((await decide(admin, first.driverId, old)).statusCode, 409)
  const pan = await first.document('PAN')
  assert.equal((await decide(admin, other.driverId, pan)).statusCode, 404)
  assert.equal((await decideVehicle(admin, other.driverId, await first.vehicle('X'), pan)).statusCode, 404)
  assert.equal((await decide(operations, first.driverId, pan, 'REJECTED')).statusCode, 200)
  assert.equal((await decide(operations, first.driverId, pan)).statusCode, 409, 'operations cannot reverse a decision')
  assert.equal((await decide(admin, first.driverId, pan)).statusCode, 200)
})

test('the file staff review is a copy the driver cannot overwrite', { skip: !enabled || !config.documentUploadsEnabled }, async () => {
  const { user, driverId } = await applicant()
  const headers = { authorization: `Bearer ${(await issueTokens(user.id, 'DRIVER', driverId)).accessToken}` }
  const content = Buffer.from(`document ${randomUUID()}`)
  const session = (await app.inject({ method: 'POST', url: '/api/driver/documents/upload-session', headers, payload: { documentType: 'PAN', contentType: 'image/png', sizeBytes: content.length, sha256: createHash('sha256').update(content).digest('hex') } })).json().data
  const done = await app.inject({ method: 'POST', url: `/api/driver/documents/${session.uploadSessionId}/complete`, headers, payload: { contentBase64: content.toString('base64') } })
  assert.equal(done.statusCode, 200, done.body)
  const stored = await prisma.kycDocument.findUniqueOrThrow({ where: { id: done.json().data.id } })
  assert.notEqual(stored.storageKey, session.objectKey)
  assert.ok(stored.storageKey.startsWith(`reviewed/${driverId}/`))
})
