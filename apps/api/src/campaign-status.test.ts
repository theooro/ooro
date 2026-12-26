import assert from 'node:assert/strict'
import test from 'node:test'
import { canBecome } from './domain/campaign-status.js'

test('only a delivering campaign can be paused, so pausing cannot stand in for approval', () => {
  assert.equal(canBecome('ACTIVE', 'PAUSED'), true)
  assert.equal(canBecome('PAUSED', 'PAUSED'), true)
  for (const from of ['DRAFT', 'PENDING_REVIEW', 'REJECTED', 'APPROVED', 'STOPPED', 'COMPLETED']) assert.equal(canBecome(from, 'PAUSED'), false, from)
})

test('delivery starts only from an approved or paused campaign', () => {
  for (const from of ['APPROVED', 'PAUSED', 'ACTIVE']) assert.equal(canBecome(from, 'ACTIVE'), true, from)
  for (const from of ['DRAFT', 'REJECTED', 'STOPPED', 'COMPLETED']) assert.equal(canBecome(from, 'ACTIVE'), false, from)
})
