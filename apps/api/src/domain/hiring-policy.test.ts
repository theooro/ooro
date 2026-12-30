import test from 'node:test'
import assert from 'node:assert/strict'
import { canAccessApplicants, canManageJobs, canTransitionJob, HIRING_RESUME_LIMIT, validResume } from './hiring-policy.js'

test('hiring permissions do not grant applicant access to general administrators', () => {
  assert.equal(canManageJobs('ADMIN'), true); assert.equal(canManageJobs('HR'), false)
  assert.equal(canAccessApplicants('HR'), true)
  for (const role of ['ADMIN', 'SUPER_ADMIN', 'OPERATIONS', 'FINANCE', 'SUPPORT', 'DRIVER', '']) assert.equal(canAccessApplicants(role), false)
})
test('job transitions and PDF content limits are enforced', () => {
  assert.equal(canTransitionJob('DRAFT', 'PUBLISHED'), true); assert.equal(canTransitionJob('ARCHIVED', 'PUBLISHED'), false)
  assert.equal(validResume(Buffer.from('%PDF-1.4\n%%EOF'), 'application/pdf'), true)
  assert.equal(validResume(Buffer.from('not a pdf'), 'application/pdf'), false)
  assert.equal(validResume(Buffer.from('%PDF-1.4\n%%EOF'), 'image/png'), false)
  assert.equal(validResume(Buffer.alloc(HIRING_RESUME_LIMIT + 1), 'application/pdf'), false)
})
