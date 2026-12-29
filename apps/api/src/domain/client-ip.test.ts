import assert from 'node:assert/strict'
import test from 'node:test'
import { allocation, proxyConfigurationProblem, publicAddress } from './client-ip.js'

test('IPv6 networks of one allocation share its /48; IPv4 has none', () => {
  assert.equal(allocation(publicAddress('2001:db8:aa:1::5')!), '2001:db8:aa::/48')
  assert.equal(allocation(publicAddress('2001:db8:aa:ffff::5')!), '2001:db8:aa::/48')
  assert.equal(allocation(publicAddress('2001:db8::5')!), '2001:db8:0::/48')
  assert.equal(allocation('198.51.100.1'), null)
})

test('a production API without its proxy settings is reported', () => {
  const set = { nodeEnv: 'production', trustedProxies: ['10.0.0.0/8'], internalProxyKey: 'k'.repeat(32) }
  assert.equal(proxyConfigurationProblem(set), null)
  assert.match(proxyConfigurationProblem({ ...set, internalProxyKey: '' })!, /MISCONFIGURED/)
  assert.match(proxyConfigurationProblem({ ...set, trustedProxies: [] })!, /MISCONFIGURED/)
  assert.equal(proxyConfigurationProblem({ ...set, nodeEnv: 'development', trustedProxies: [] }), null)
})
