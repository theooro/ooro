import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { app } from './server.js'
import { prisma } from './prisma.js'
import { issueTokens } from './http.js'
import { privateDocumentStorage } from './domain/document-storage.js'
import { hashPassword } from './domain/admin-password-auth.js'
import { signInWithEnrollment } from './test-support/mfa.js'

const enabled = process.env.OORO_HIRING_INTEGRATION_TESTS === 'true'

test('published job application stores a private resume and redacts audit payloads', { skip: !enabled }, async () => {
  const suffix = randomUUID()
  const user = await prisma.user.create({ data: { phone: `hiring-${suffix}`, role: 'SUPER_ADMIN', accountStatus: 'ACTIVE' } })
  const tokens = await issueTokens(user.id, user.role, undefined, { mfaVerifiedAt: new Date() })
  const headers = { authorization: `Bearer ${tokens.accessToken}` }
  let jobId: string | undefined
  let applicationId: string | undefined
  let objectKey: string | undefined
  try {
    const created = await app.inject({ method: 'POST', url: '/api/admin/hiring/jobs', headers, payload: {
      slug: `synthetic-${suffix}`, title: 'Synthetic hiring test role', location: 'Bengaluru', employmentType: 'Internship', department: 'Engineering',
      summary: 'A synthetic test role used only for the hiring integration test.', description: 'This synthetic role exists only while the disposable integration test is running.',
      requirements: ['Synthetic requirement'], responsibilities: ['Synthetic responsibility'],
    } })
    assert.equal(created.statusCode, 201, created.body)
    jobId = created.json().data.job.id
    const draftList = await app.inject({ method: 'GET', url: '/api/public/careers/jobs' })
    assert.equal(draftList.json().data.jobs.some((job: { slug: string }) => job.slug === `synthetic-${suffix}`), false)
    const edited = await app.inject({ method: 'PATCH', url: `/api/admin/hiring/jobs/${jobId}`, headers, payload: { title: 'Updated synthetic hiring test role' } })
    assert.equal(edited.statusCode, 200, edited.body)
    const published = await app.inject({ method: 'POST', url: `/api/admin/hiring/jobs/${jobId}/publish`, headers })
    assert.equal(published.statusCode, 200, published.body)
    const listed = await app.inject({ method: 'GET', url: '/api/public/careers/jobs' })
    assert.ok(listed.json().data.jobs.some((job: { slug: string }) => job.slug === `synthetic-${suffix}`))

    const resume = Buffer.from('%PDF-1.7\nsynthetic only\n%%EOF')
    const submitted = await app.inject({ method: 'POST', url: '/api/public/careers/applications', payload: {
      jobSlug: `synthetic-${suffix}`, name: 'Synthetic Applicant', email: `synthetic-${suffix}@example.test`, coverLetter: 'This is a synthetic test application and contains no real applicant information.', resumeBase64: resume.toString('base64'),
    } })
    assert.equal(submitted.statusCode, 201, submitted.body)
    applicationId = submitted.json().data.applicationId
    const application = await prisma.hiringApplication.findUniqueOrThrow({ where: { id: applicationId } })
    objectKey = application.resumeObjectKey
    assert.match(objectKey, /^hiring\/resumes\/[0-9a-f-]+\.pdf$/)
    assert.deepEqual(await privateDocumentStorage.get(objectKey), resume)
    const audit = await prisma.auditLog.findFirstOrThrow({ where: { entityType: 'HiringApplication', entityId: applicationId, action: 'HIRING_APPLICATION_SUBMITTED' } })
    assert.deepEqual(audit.after, { jobId, status: 'SUBMITTED' })
    assert.equal(JSON.stringify(audit).includes('Synthetic Applicant'), false)

    const invalid = await app.inject({ method: 'POST', url: '/api/public/careers/applications', payload: {
      jobSlug: `synthetic-${suffix}`, name: 'Synthetic Applicant', email: `synthetic-${suffix}@example.test`, coverLetter: 'This is a synthetic test application and contains no real applicant information.', resumeBase64: Buffer.from('not a PDF document').toString('base64'),
    } })
    assert.equal(invalid.statusCode, 422)
    const closed = await app.inject({ method: 'POST', url: `/api/admin/hiring/jobs/${jobId}/close`, headers })
    assert.equal(closed.statusCode, 200, closed.body)
    const afterClose = await app.inject({ method: 'GET', url: '/api/public/careers/jobs' })
    assert.equal(afterClose.json().data.jobs.some((job: { slug: string }) => job.slug === `synthetic-${suffix}`), false)
    const archived = await app.inject({ method: 'POST', url: `/api/admin/hiring/jobs/${jobId}/archive`, headers })
    assert.equal(archived.statusCode, 200, archived.body)
  } finally {
    if (objectKey && privateDocumentStorage.delete) await privateDocumentStorage.delete(objectKey)
    if (applicationId) await prisma.hiringApplication.deleteMany({ where: { id: applicationId } })
    if (jobId) await prisma.hiringJob.deleteMany({ where: { id: jobId } })
    await prisma.auditLog.deleteMany({ where: { actorId: user.id } })
    await prisma.session.deleteMany({ where: { userId: user.id } })
    await prisma.user.delete({ where: { id: user.id } })
  }
})

test('HR access is explicitly provisioned, isolated from Admin APIs, and revocable', { skip: !enabled }, async () => {
  const suffix = randomUUID()
  const superAdmin = await prisma.user.create({ data: { phone: `hiring-super-${suffix}`, role: 'SUPER_ADMIN', accountStatus: 'ACTIVE' } })
  const admin = await prisma.user.create({ data: { phone: `hiring-admin-${suffix}`, role: 'ADMIN', accountStatus: 'ACTIVE' } })
  const hrCandidate = await prisma.user.create({ data: { phone: `hiring-hr-${suffix}`, email: `hr-${suffix}@example.test`, passwordHash: await hashPassword('synthetic test password 123'), role: 'ADMIN', accountStatus: 'ACTIVE' } })
  process.env.OORO_PRIMARY_OWNER_USER_ID = superAdmin.id
  const superTokens = await issueTokens(superAdmin.id, superAdmin.role, undefined, { mfaVerifiedAt: new Date() })
  const adminTokens = await issueTokens(admin.id, admin.role, undefined, { mfaVerifiedAt: new Date() })
  const hrTokens = await issueTokens(hrCandidate.id, hrCandidate.role, undefined, { mfaVerifiedAt: new Date() })
  try {
    const anonymous = await app.inject({ method: 'GET', url: '/api/hr/applications' })
    assert.equal(anonymous.statusCode, 401)
    const ungranted = await app.inject({ method: 'GET', url: '/api/hr/applications', headers: { authorization: `Bearer ${hrTokens.accessToken}` } })
    assert.equal(ungranted.statusCode, 403)
    const cannotProvision = await app.inject({ method: 'POST', url: `/api/admin/hiring/hr-access/${hrCandidate.id}`, headers: { authorization: `Bearer ${adminTokens.accessToken}` } })
    assert.equal(cannotProvision.statusCode, 403)

    // Neither the acting account nor any other Super Admin can be converted to HR.
    const otherSuper = await prisma.user.create({ data: { phone: `hiring-super2-${suffix}`, email: `super2-${suffix}@example.test`, passwordHash: 'synthetic-not-a-login', role: 'SUPER_ADMIN', accountStatus: 'ACTIVE' } })
    try {
      for (const id of [superAdmin.id, otherSuper.id]) {
        const refused = await app.inject({ method: 'POST', url: `/api/admin/hiring/hr-access/${id}`, headers: { authorization: `Bearer ${superTokens.accessToken}` } })
        assert.equal(refused.statusCode, 422, refused.body)
        assert.equal((await prisma.user.findUniqueOrThrow({ where: { id } })).role, 'SUPER_ADMIN')
      }
      assert.equal(await prisma.hiringHrGrant.count({ where: { userId: { in: [superAdmin.id, otherSuper.id] } } }), 0)
    } finally { await prisma.user.delete({ where: { id: otherSuper.id } }) }

    const granted = await app.inject({ method: 'POST', url: `/api/admin/hiring/hr-access/${hrCandidate.id}`, headers: { authorization: `Bearer ${superTokens.accessToken}` } })
    assert.equal(granted.statusCode, 201, granted.body)
    const login = await signInWithEnrollment(hrCandidate.email, 'synthetic test password 123', '/api/auth/hr/login')
    assert.equal(login.statusCode, 200, login.body)
    const hrSession = await app.inject({ method: 'GET', url: '/api/auth/hr/session', headers: { authorization: `Bearer ${login.json().data.accessToken}` } })
    assert.equal(hrSession.statusCode, 200)
    const adminDenied = await app.inject({ method: 'GET', url: '/api/admin/hiring/jobs', headers: { authorization: `Bearer ${login.json().data.accessToken}` } })
    assert.equal(adminDenied.statusCode, 403)
    const hrAccess = await app.inject({ method: 'GET', url: '/api/hr/applications', headers: { authorization: `Bearer ${login.json().data.accessToken}` } })
    assert.equal(hrAccess.statusCode, 200, hrAccess.body)
    assert.equal(JSON.stringify(hrAccess.json().data).includes('resumeObjectKey'), false)

    const revoked = await app.inject({ method: 'DELETE', url: `/api/admin/hiring/hr-access/${hrCandidate.id}`, headers: { authorization: `Bearer ${superTokens.accessToken}` } })
    assert.equal(revoked.statusCode, 200, revoked.body)
    const deniedAfterRevoke = await app.inject({ method: 'GET', url: '/api/hr/applications', headers: { authorization: `Bearer ${login.json().data.accessToken}` } })
    assert.equal(deniedAfterRevoke.statusCode, 401)
    const sessionDeniedAfterRevoke = await app.inject({ method: 'GET', url: '/api/auth/hr/session', headers: { authorization: `Bearer ${login.json().data.accessToken}` } })
    assert.equal(sessionDeniedAfterRevoke.statusCode, 401)
    assert.equal(await prisma.auditLog.count({ where: { actorId: superAdmin.id, action: { in: ['HIRING_HR_ACCESS_GRANTED', 'HIRING_HR_ACCESS_REVOKED'] } } }), 2)
  } finally {
    await prisma.auditLog.deleteMany({ where: { actorId: { in: [superAdmin.id, admin.id, hrCandidate.id] } } })
    await prisma.session.deleteMany({ where: { userId: { in: [superAdmin.id, admin.id, hrCandidate.id] } } })
    await prisma.hiringHrGrant.deleteMany({ where: { userId: hrCandidate.id } })
    await prisma.user.deleteMany({ where: { id: { in: [superAdmin.id, admin.id, hrCandidate.id] } } })
  }
})
