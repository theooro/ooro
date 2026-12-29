import assert from 'node:assert/strict'
import test from 'node:test'
import { randomUUID } from 'node:crypto'
import { app } from './server.js'
import { prisma } from './prisma.js'
import { issueTokens } from './http.js'
import { CONSENT_DOCUMENTS, CONSENT_PURPOSES } from './domain/consent-documents.js'
import { consentHash } from './domain/driver-consent.js'

const enabled = process.env.OORO_DELIVERY_TESTS === 'true' && /ooro_test/.test(process.env.DATABASE_URL ?? '')

test.after(async () => { await app.close(); await prisma.$disconnect() })

test('a retried ride location upload stores each fix once', { skip: !enabled }, async () => {
  const user = await prisma.user.create({ data: { role: 'DRIVER', accountStatus: 'ACTIVE', driver: { create: { onboardingStatus: 'APPROVED' } } }, include: { driver: true } })
  const driverId = user.driver!.id
  await prisma.driverConsentEvent.createMany({ data: CONSENT_PURPOSES.map(purpose => ({ driverId, purpose, action: 'GRANTED', version: CONSENT_DOCUMENTS[purpose].version, locale: 'en', contentHash: consentHash(purpose, 'en'), source: 'DRIVER_APP' })) })
  const ride = await prisma.ride.create({ data: { driverId, provider: 'OORO_NATIVE', source: 'MOBILITY', state: 'RIDE_ACCEPTED' } })
  const bearer = (await issueTokens(user.id, 'DRIVER', driverId)).accessToken
  const upload = (points: object[]) => app.inject({ method: 'POST', url: `/api/rides/${ride.id}/locations`, headers: { authorization: `Bearer ${bearer}` }, payload: { points } })
  // What the Android app sends: no ids, and no speed or bearing when the fix had none.
  const fix = (offset: number, extra: object = {}) => ({ timestamp: new Date(Date.now() + offset).toISOString(), latitude: 12.9716, longitude: 77.5946, accuracy: 8.5, ...extra })
  const first = [fix(0, { speed: 4.2, bearing: 90 }), fix(1000)]

  assert.equal((await upload(first)).statusCode, 200)
  const retry = await upload(first)
  assert.equal(retry.statusCode, 200, retry.body)
  assert.equal(retry.json().data.accepted, 2)
  assert.equal(await prisma.rideLocation.count({ where: { rideId: ride.id } }), 2)

  // A later batch that overlaps the first adds only what is new, including another place at the same instant.
  assert.equal((await upload([first[1]!, fix(2000), { ...first[1]!, latitude: 12.98 }])).statusCode, 200)
  assert.equal(await prisma.rideLocation.count({ where: { rideId: ride.id } }), 4)
})
