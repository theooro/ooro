import assert from 'node:assert/strict'
import test from 'node:test'
import { readdir, readFile } from 'node:fs/promises'
import { attribute, type Records } from './playback-attribution.js'

const at = (minute: number) => new Date(Date.UTC(2027, 0, 2, 9, minute))
const play = (minute: number, more = {}) => ({ displayId: 'screen', playbackStartedAt: at(minute), status: 'VALID', playbackCompleted: true, timingVerified: true, ...more })
const period = (id: string, driverId: string, from: number, to: number | null) => ({ id, driverId, displayId: 'screen', startedAt: at(from), endedAt: to === null ? null : at(to) })
const ride = (id: string, driverId: string, from: number, to: number | null, cancelled = false) => ({ ...period(id, driverId, from, to), cancelled })
const records = (more: Partial<Records> = {}): Records => ({ shifts: [period('shift-a', 'a', 0, 30), period('shift-b', 'b', 30, null)], duties: [period('duty-a', 'a', 0, 30), period('duty-b', 'b', 30, null)], rides: [ride('ride-a', 'a', 5, 20), ride('ride-b', 'b', 35, null)], ...more })
const found = (minute: number, held = records(), more = {}) => { const { driverId, dutySessionId, rideId, reason } = attribute(play(minute, more), held); return [driverId, dutySessionId, rideId, reason] }

test('a play belongs to the ride, driver and duty session at the time it began', () => {
  assert.deepEqual(found(5), ['a', 'duty-a', 'ride-a', 'RIDE'])
  assert.deepEqual(found(20), ['a', 'duty-a', null, 'NO_RIDE'], 'the ride had just ended')
  assert.deepEqual(found(40), ['b', 'duty-b', 'ride-b', 'RIDE'])
})
test('a driver change never carries a ride over', () => {
  const forgotten = records({ rides: [ride('ride-a', 'a', 5, null)] })
  assert.deepEqual(found(29, forgotten), ['a', 'duty-a', 'ride-a', 'RIDE'])
  assert.deepEqual(found(30, forgotten), ['b', 'duty-b', null, 'NO_RIDE'])
})
test('a cancelled ride has no plays, but its driver does', () => {
  assert.deepEqual(found(10, records({ rides: [ride('ride-a', 'a', 5, 20, true)] })), ['a', 'duty-a', null, 'RIDE_CANCELLED'])
  assert.deepEqual(found(10, records({ rides: [ride('ride-a', 'a', 5, 20, true), ride('next', 'a', 8, 20)] })), ['a', 'duty-a', 'next', 'RIDE'])
})
test('overlapping records are reported as ambiguous, not guessed', () => {
  assert.deepEqual(found(10, records({ rides: [ride('one', 'a', 5, 20), ride('two', 'a', 8, 20)] })), ['a', 'duty-a', null, 'RIDE_AMBIGUOUS'])
  assert.deepEqual(found(10, records({ duties: [period('one', 'a', 0, 30), period('two', 'a', 5, null)] })), ['a', null, 'ride-a', 'RIDE'])
  assert.deepEqual(found(10, records({ shifts: [period('one', 'a', 0, 30), period('two', 'b', 5, null)] })), [null, null, null, 'DRIVER_AMBIGUOUS'])
})
test('after logout, on another screen or without a verified play nothing is claimed', () => {
  const loggedOut = records({ shifts: [period('shift-a', 'a', 0, 12)], rides: [ride('ride-a', 'a', 5, null)] })
  assert.deepEqual(found(12, loggedOut), [null, null, null, 'NO_DRIVER'])
  assert.deepEqual(found(10, records(), { displayId: 'other' }), [null, null, null, 'NO_DRIVER'])
  for (const more of [{ status: 'REJECTED' }, { playbackCompleted: false }, { timingVerified: false }]) assert.deepEqual(found(10, records(), more), [null, null, null, 'PLAY_NOT_VERIFIED'])
  assert.deepEqual(found(10, records({ duties: [] })), ['a', null, 'ride-a', 'RIDE'], 'duty ended early: no session is invented')
})
test('pay does not depend on attribution', async () => {
  const folder = new URL('.', import.meta.url)
  const readers = (await readdir(folder)).filter(name => /compensation|earning|payout|driver-balance/.test(name) && !name.includes('.test.'))
  assert.ok(readers.includes('compensation.ts'))
  for (const name of readers) assert.equal((await readFile(new URL(name, folder), 'utf8')).includes('playback-attribution'), false, name)
})
