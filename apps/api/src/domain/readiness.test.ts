import assert from 'node:assert/strict'
import test from 'node:test'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { databaseReady } from './readiness.js'

test('database readiness reports outage and recovers when PostgreSQL responds again', async () => {
  let available = false
  const check = async () => { if (!available) throw new Error('synthetic database outage'); return 1 }
  assert.equal(await databaseReady(check), false)
  available = true
  assert.equal(await databaseReady(check), true)
})

test('liveness stays healthy while the HTTP readiness endpoint safely reports PostgreSQL outage', () => {
  const script = `const { app } = await import('./src/server.js'); const { prisma } = await import('./src/prisma.js'); const live = await app.inject({ url: '/health/live' }); const ready = await app.inject({ url: '/health/ready' }); const guest = await app.inject({ method: 'POST', url: '/api/public/campaign-orders', payload: { packageId: 'TPT_30D_4H_5', name: 'Outage Test', email: 'outage@example.test', phone: '9876543210', businessName: 'Outage Test' } }); console.log('READY_RESULT='+JSON.stringify({ live: live.statusCode, ready: ready.statusCode, guest: guest.statusCode, body: ready.body, guestBody: guest.body })); await app.close(); await prisma.$disconnect()`
  const result = spawnSync(process.execPath, ['--import', 'tsx', '--input-type=module', '-e', script], { cwd: fileURLToPath(new URL('../../', import.meta.url)), encoding: 'utf8', timeout: 15000, env: { ...process.env, DATABASE_URL: 'postgresql://unavailable:unavailable@127.0.0.1:55559/unavailable', MONGODB_URI: '' } })
  assert.equal(result.status, 0, result.stderr)
  const output = result.stdout.split('\n').find((line) => line.startsWith('READY_RESULT='))?.slice('READY_RESULT='.length)
  assert.ok(output)
  const health = JSON.parse(output)
  assert.equal(health.live, 200)
  assert.equal(health.ready, 503)
  assert.equal(health.guest, 503)
  assert.match(health.body, /Database dependency unavailable/)
  assert.equal(health.body.includes('unavailable:unavailable'), false)
  assert.equal(health.guestBody.includes('unavailable:unavailable'), false)
})
