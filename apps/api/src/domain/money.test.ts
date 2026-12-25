import assert from 'node:assert/strict'
import test from 'node:test'
import { fromMinorUnits, toMinorUnits } from './money.js'

test('currency conversion preserves major and minor units without floating point arithmetic', () => {
  for (const [amount, expected] of [['500.00', 50000n], ['499.99', 49999n], ['500.50', 50050n], ['1234.56', 123456n]] as const) {
    assert.equal(toMinorUnits(amount, 'INR'), expected)
    assert.equal(fromMinorUnits(expected, 'INR'), amount)
  }
  assert.equal(toMinorUnits('500', 'JPY'), 500n)
  assert.equal(fromMinorUnits(500n, 'JPY'), '500')
  assert.equal(toMinorUnits('500.125', 'KWD'), 500125n)
  assert.throws(() => toMinorUnits('499.999', 'INR'), /AMOUNT_PRECISION_EXCEEDED/)
})
