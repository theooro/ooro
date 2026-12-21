import test from 'node:test'
import assert from 'node:assert/strict'
import { validateHiringResume } from './hiring.js'
import { ApiError } from './errors.js'

test('hiring resume validation accepts a bounded PDF signature', () => {
  const content = Buffer.from('%PDF-1.7\nsynthetic test resume\n%%EOF')
  assert.deepEqual(validateHiringResume(content.toString('base64')), content)
})

test('hiring resume validation rejects non-base64 data and non-PDF content', () => {
  assert.throws(() => validateHiringResume('not base64!'), (error) => error instanceof ApiError && error.code === 'RESUME_INVALID')
  assert.throws(() => validateHiringResume(Buffer.from('plain text').toString('base64')), (error) => error instanceof ApiError && error.code === 'RESUME_INVALID')
})

test('hiring resume validation rejects files larger than 5 MiB', () => {
  const oversized = Buffer.concat([Buffer.from('%PDF-1.7\n'), Buffer.alloc(5 * 1024 * 1024)])
  assert.throws(() => validateHiringResume(oversized.toString('base64')), (error) => error instanceof ApiError && error.code === 'RESUME_INVALID')
})
