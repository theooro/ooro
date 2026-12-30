import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { app } from './server.js'
import { prisma } from './prisma.js'
import { hashSecret, issueTokens } from './http.js'

const enabled = process.env.OORO_GPS_TESTS === 'true' && /@127\.0\.0\.1:55441\/ooro_gps_test(?:\?|$)/.test(process.env.DATABASE_URL ?? '')

test('authenticated heartbeats keep the newest valid location and map access is restricted', { skip: !enabled }, async () => {
  const id = randomUUID(), token = `test-${randomUUID()}`
  const user = await prisma.user.create({ data: { role: 'ADMIN', accountStatus: 'ACTIVE' } })
  const admin = await issueTokens(user.id, user.role)
  await prisma.display.create({ data: { id, deviceId: `gps-${id}`, name: 'Synthetic screen', state: 'READY', deviceTokenHash: hashSecret(token) } })
  const headers = { authorization: `Bearer ${token}` }
  const now = Date.now()
  const send = (latitude: number, locationOccurredAt: number) => app.inject({ method: 'POST', url: '/api/device/heartbeat', headers, payload: { latitude, longitude: 77.6, accuracyMeters: 10, locationOccurredAt: new Date(locationOccurredAt).toISOString() } })
  assert.equal((await app.inject({ method: 'POST', url: '/api/device/heartbeat', payload: {} })).statusCode, 401)
  assert.equal((await send(12.97, now - 5_000)).statusCode, 200)
  for (const [latitude, timestamp] of [[91, now - 4_000], [13, now + 60_000], [13, now - 11 * 60_000], [13, now - 6_000]]) assert.equal((await send(latitude, timestamp)).statusCode, 200)
  let display = await prisma.display.findUniqueOrThrow({ where: { id } })
  assert.equal(display.lastLatitude, 12.97)
  const rejected = await prisma.displayHeartbeat.findMany({ where: { displayId: id }, orderBy: { receivedAt: 'asc' } })
  assert.equal(rejected.length, 5)
  for (const row of rejected.slice(1)) assert.equal(row.latitude, null)
  assert.equal((await send(12.98, now - 1_000)).statusCode, 200)
  display = await prisma.display.findUniqueOrThrow({ where: { id } })
  assert.equal(display.lastLatitude, 12.98)
  const concurrent = await Promise.all([send(12.981, now - 800), send(12.982, now - 400)])
  assert.ok(concurrent.every(item => item.statusCode === 200))
  display = await prisma.display.findUniqueOrThrow({ where: { id } })
  assert.equal(display.lastLatitude, 12.982)
  assert.equal((await app.inject({ method: 'GET', url: '/api/admin/displays/live-map' })).statusCode, 401)
  const response = await app.inject({ method: 'GET', url: '/api/admin/displays/live-map', headers: { authorization: `Bearer ${admin.accessToken}` } })
  assert.equal(response.statusCode, 200, response.body)
  const marker = response.json().data.find((item: { id: string }) => item.id === id)
  assert.equal(marker.lastLatitude, 12.982)
  assert.equal(marker.lastLocationAccuracy, 10)
  await app.close()
  await prisma.$disconnect()
})
