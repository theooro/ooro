import assert from 'node:assert/strict'
import test from 'node:test'
import Fastify from 'fastify'
import { clientIp } from './domain/client-ip.js'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

test('independent: untrusted direct peers cannot select an address through either forwarding header', async () => {
  const app = Fastify({ trustProxy: ['10.20.0.0/16'] })
  app.get('/', request => ({ ip: clientIp(request, 'independent-internal-key') }))
  try {
    for (const remoteAddress of ['198.51.100.23', '2001:db8:abc:123::7']) {
      for (const headers of [
        { 'x-forwarded-for': '203.0.113.11', 'x-ooro-client-ip': '203.0.113.12' },
        { 'x-forwarded-for': '203.0.113.11', 'x-ooro-client-ip': '203.0.113.12', 'x-ooro-internal-key': 'bad' },
      ]) {
        const response = await app.inject({ url: '/', remoteAddress, headers })
        assert.equal(response.json().ip, remoteAddress.includes(':') ? '2001:db8:abc:123::/64' : remoteAddress)
      }
    }
    const forwarded = await app.inject({ url: '/', remoteAddress: '10.20.1.1', headers: { 'x-forwarded-for': '203.0.113.99, 198.51.100.44' } })
    assert.equal(forwarded.json().ip, '198.51.100.44')
  } finally { await app.close() }
})

test('independent: malformed secret-bearing bodies never enter either service log', () => {
  for (const entry of ['./src/server.ts', '../../apps/deviceos-api/src/server.ts']) {
    const script = `const { app } = await import(${JSON.stringify(entry)}); for (const payload of ['{"password":"INDEPENDENT_SECRET_abc",}', '{"refreshToken":INDEPENDENT_SECRET_abc}', 'INDEPENDENT_SECRET_abc', '{"nested":{"token":"INDEPENDENT_SECRET_abc"}']) { const r = await app.inject({method:'POST',url:'/nonexistent',headers:{'content-type':'application/json'},payload}); if(r.statusCode!==400 || r.body.includes('INDEPENDENT_SECRET')) throw Error('unsafe response '+r.statusCode); } await app.close()`
    const child = spawnSync(process.execPath, ['--import', 'tsx', '--input-type=module', '-e', script], {
      cwd: fileURLToPath(new URL('..', import.meta.url)), encoding: 'utf8', timeout: 60000,
      env: { ...process.env, NODE_ENV: 'test', DOTENV_CONFIG_PATH: '/dev/null', JWT_SECRET: 'independent-test-only-secret-at-least-32-characters', DATABASE_URL: 'postgresql://nobody:nothing@127.0.0.1:1/independent_test' },
    })
    assert.equal(child.status, 0, child.stderr)
    assert.doesNotMatch(child.stdout + child.stderr, /INDEPENDENT_SECRET/)
  }
})
