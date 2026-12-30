import assert from 'node:assert/strict'
import test from 'node:test'
import { clientIp, parseTrustedProxies } from './domain/client-ip.js'

const key = 'k'.repeat(32)

test('only a public address identifies a client', () => {
  assert.equal(clientIp({ ip: '203.0.113.9', headers: {} }, key), '203.0.113.9')
  assert.equal(clientIp({ ip: '::ffff:203.0.113.9', headers: {} }, key), '203.0.113.9')
  // A proxy or the web server, shared by everyone behind it.
  for (const ip of ['127.0.0.1', '10.0.0.4', '172.18.0.3', '192.168.1.2', '100.64.0.1', '::1', 'fd00::2', 'fe80::1', '']) assert.equal(clientIp({ ip, headers: {} }, key), null, ip)
})

test('a forwarded address is believed only from a holder of the internal key', () => {
  const headers = { 'x-ooro-client-ip': '198.51.100.7' }
  assert.equal(clientIp({ ip: '203.0.113.9', headers }, key), '203.0.113.9')
  assert.equal(clientIp({ ip: '203.0.113.9', headers: { ...headers, 'x-ooro-internal-key': 'x'.repeat(32) } }, key), '203.0.113.9')
  assert.equal(clientIp({ ip: '203.0.113.9', headers: { ...headers, 'x-ooro-internal-key': key } }, ''), '203.0.113.9')
  assert.equal(clientIp({ ip: '10.0.0.4', headers: { ...headers, 'x-ooro-internal-key': key } }, key), '198.51.100.7')
  // The web server's own address is never used as the visitor's.
  assert.equal(clientIp({ ip: '203.0.113.9', headers: { 'x-ooro-internal-key': key } }, key), null)
  assert.equal(clientIp({ ip: '10.0.0.4', headers: { 'x-ooro-internal-key': key, 'x-ooro-client-ip': 'not-an-address' } }, key), null)
})

test('the web server\'s already grouped IPv6 network still identifies the visitor', () => {
  const grouped = clientIp({ ip: '10.0.0.2', headers: { 'x-ooro-internal-key': 'k', 'x-ooro-client-ip': '2400:cb00:1:2::1' } }, 'k')
  assert.ok(grouped?.endsWith('/64'))
  assert.equal(clientIp({ ip: '10.0.0.2', headers: { 'x-ooro-internal-key': 'k', 'x-ooro-client-ip': grouped } }, 'k'), grouped)
})

test('proxy trust rejects all-address ranges, aliases and malformed CIDRs', () => {
  assert.deepEqual(parseTrustedProxies(undefined), [])
  assert.deepEqual(parseTrustedProxies(' 172.18.0.0/16, ::1, 2001:db8::/32 '), ['172.18.0.0/16', '::1', '2001:db8::/32'])
  for (const value of ['0.0.0.0/0', '::/0', '::ffff:0.0.0.0/0', 'loopback', 'true', '*', '1.2.3.4/33', '::1/129', '1.2.3.4/-1', '1.2.3.4/1/2', '1.2.3.4/']) {
    assert.throws(() => parseTrustedProxies(value), /OORO_TRUSTED_PROXIES/, value)
  }
})

test('Fastify ignores forged forwarding headers from an untrusted peer and left of the proxy hop', async () => {
  const { default: Fastify } = await import('fastify')
  const app = Fastify({ trustProxy: parseTrustedProxies('10.1.2.3') })
  app.get('/', request => ({ client: clientIp(request, key) }))
  try {
    const spoof = await app.inject({ method: 'GET', url: '/', remoteAddress: '203.0.113.9', headers: { 'x-forwarded-for': '198.51.100.7', 'x-ooro-client-ip': '198.51.100.8', 'x-ooro-internal-key': 'wrong' } })
    assert.equal(spoof.json().client, '203.0.113.9')
    const forwarded = await app.inject({ method: 'GET', url: '/', remoteAddress: '10.1.2.3', headers: { 'x-forwarded-for': '198.51.100.7, 203.0.113.9' } })
    assert.equal(forwarded.json().client, '203.0.113.9')
  } finally { await app.close() }
})
