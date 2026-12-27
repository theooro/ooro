import assert from 'node:assert/strict'
import test from 'node:test'
import { earningRule, rideEarning } from './earning-rule.js'

test('earning rules come from configuration and pay no base without a verified play', () => {
  const rule = earningRule({})
  assert.equal(rideEarning(rule, 0), 0n)
  assert.equal(rideEarning(rule, 59), 800n)
  assert.equal(rideEarning(rule, 180), 1100n)
  const custom = earningRule({ OORO_EARNING_RULE: '{"version":"test-2","baseMinor":500,"perMinuteMinor":25}' })
  assert.deepEqual([custom.version, rideEarning(custom, 120)], ['test-2', 550n])
  assert.throws(() => earningRule({ OORO_EARNING_RULE: '{"version":"bad","baseMinor":-1,"perMinuteMinor":1}' }))
  assert.throws(() => earningRule({ OORO_EARNING_RULE: 'nonsense' }))
})
