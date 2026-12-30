import assert from 'node:assert/strict'
import test from 'node:test'
import { randomUUID } from 'node:crypto'
import { storeDutyPoints } from './duty-location-upload.js'

const now = new Date('2026-06-01T12:00:00Z')
const ago = (minutes: number) => new Date(+now - minutes * 60_000)
const session = { id: randomUUID(), driverId: randomUUID(), startedAt: ago(60), endedAt: null }
const point = (at: Date) => ({ id: randomUUID(), timestamp: at.toISOString(), latitude: 12.9, longitude: 77.5, accuracy: 8 })
const both = (action: string, at: Date) => ['LOCATION', 'DATA_PROCESSING'].map(purpose => ({ purpose, action, createdAt: at }))

function database(events: object[], revoked: object[] = []) {
  return { driverConsentEvent: { findMany: async () => events }, driverPermissionGrant: { findMany: async () => revoked }, dutyLocationEvent: { createMany: async ({ data }: { data: unknown[] }) => ({ count: data.length }) } } as never
}

test('a point is judged by the consent in force when it was captured', async () => {
  const db = database([...both('GRANTED', ago(50)), ...both('WITHDRAWN', ago(30)), ...both('GRANTED', ago(10))])
  const [before, first, withdrawn, again] = [ago(55), ago(40), ago(20), ago(5)].map(point)
  const result = await storeDutyPoints(db, session, [before, first, withdrawn, again], undefined, now)
  assert.deepEqual(result.acceptedIds, [first!.id, again!.id])
  assert.deepEqual(result.rejected, [{ id: before!.id, reason: 'NOT_CONSENTED' }, { id: withdrawn!.id, reason: 'NOT_CONSENTED' }])
})

test('a revoked earlier permission stops collection from the moment it was revoked', async () => {
  const previous = process.env.NODE_ENV
  process.env.NODE_ENV = 'production' // consent is not yet mandatory there
  try {
    const db = database([], [{ permission: 'LOCATION', revokedAt: ago(30) }])
    const [kept, refused] = [ago(40), ago(20)].map(point)
    const result = await storeDutyPoints(db, session, [kept, refused], undefined, now)
    assert.deepEqual(result.acceptedIds, [kept!.id])
    assert.deepEqual(result.rejected, [{ id: refused!.id, reason: 'NOT_CONSENTED' }])
  } finally { process.env.NODE_ENV = previous }
})

test('a phone clock too far out to correct gets no final answer', async () => {
  const early = point(ago(90))
  const corrected = await storeDutyPoints(database(both('GRANTED', ago(120))), session, [early], String(+now), now)
  assert.deepEqual(corrected.rejected, [{ id: early.id, reason: 'OUTSIDE_SESSION' }])
  const unsure = await storeDutyPoints(database(both('GRANTED', ago(120))), session, [early], String(+ago(90)), now)
  assert.deepEqual([unsure.acceptedIds, unsure.rejected], [[], []])
})
