// In-process Fastify + real PostgreSQL, synthetic reconnect bursts. No remote service.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { setTimeout as wait } from 'node:timers/promises'
assert.equal(process.env.OORO_LOCAL_ACCEPTANCE, 'true')
assert.equal(process.env.DOTENV_CONFIG_PATH, '/dev/null')
assert.equal(process.env.DATABASE_URL, 'postgresql://varneeth@127.0.0.1:55438/ooro_burst')
const { app } = await import('../apps/api/src/server.js')
const { prisma: db } = await import('../apps/api/src/prisma.js')
const { hashSecret, issueTokens } = await import('../apps/api/src/http.js')
const concurrency = Number(process.env.FLEET_CONCURRENCY || 12)
const jitter = Number(process.env.FLEET_JITTER_MS || 10)
assert.ok(Number.isInteger(concurrency) && concurrency > 0 && concurrency <= 32)
assert.ok(Number.isFinite(jitter) && jitter >= 0 && jitter <= 90000)
const tokens: string[] = []
const size = async () => Number((await db.$queryRaw<Array<{bytes: bigint}>>`select pg_database_size(current_database()) as bytes`)[0].bytes)
try {
  assert.equal(await db.display.count(), 0)
  const admin = await db.user.create({ data: { role: 'ADMIN', accountStatus: 'ACTIVE' } })
  const auth = (await issueTokens(admin.id, 'ADMIN')).accessToken
  for (const total of [100,500,2000]) {
    const add = Array.from({ length: total - tokens.length }, () => randomUUID())
    await db.display.createMany({ data: add.map(token => ({
      name: 'Local load', deviceId: randomUUID(), deviceTokenHash: hashSecret(token), state: 'READY', pairingStatus: 'PAIRED',
    })) })
    tokens.push(...add)
    const before = await size()
    const times: Record<string,number[]> = {}
    let index = 0, errors = 0
    const start = performance.now()
    await Promise.all(Array.from({ length: concurrency }, async () => {
      while (index < total) {
        const token = tokens[index++]
        await wait(Math.random() * jitter)
        const now = new Date()
        const requests: [string, object?][] = [
          ['heartbeat', { timestamp: now, latitude: 12, longitude: 77, accuracyMeters: 5, locationOccurredAt: now }],
          ['manifest'], ['commands'],
          ['proof-of-play', { events: [{ eventId: randomUUID(), playbackCompleted: false, expectedDuration: 6, actualDuration: 2,
            startedAt: new Date(+now-2000), endedAt: now, failureReason: 'LOCAL_INTERRUPTION' }] }],
        ]
        for (const [path,payload] of requests) {
          const t = performance.now()
          const res = await app.inject({ url: '/api/device/'+path, method: payload ? 'POST' : 'GET', payload,
            headers: { authorization: 'Bearer ' + token } })
          if (res.statusCode !== 200) errors++
          ;(times[path] ??= []).push(performance.now()-t)
        }
      }
    }))
    const seconds = (performance.now()-start)/1000
    const t = performance.now()
    const dashboard = await app.inject({ url: '/api/admin/displays', headers: { authorization: 'Bearer ' + auth } })
    const dashboardMs = Math.round(performance.now()-t)
    const connections = await db.$queryRaw<Array<{n:number}>>`select count(*)::int as n from pg_stat_activity where datname=current_database()`
    console.log('FLEET', JSON.stringify({total, concurrency, jitter, errors, seconds, requestsPerSecond: total*4/seconds,
      p95Ms: Object.fromEntries(Object.entries(times).map(([key,values])=>[key,Math.round(values.sort((a,b)=>a-b)[Math.ceil(total*.95)-1])])),
      dashboardMs, dashboardBytes: dashboard.rawPayload.length, dashboardStatus: dashboard.statusCode, connections: connections[0].n,
      growthBytes: await size()-before, proofs: await db.proofOfPlay.count(), locations: await db.displayLocationEvent.count() }))
    assert.equal(errors, 0)
    assert.equal(dashboard.statusCode, 200)
  }
} finally { await app.close(); await db.$disconnect() }
