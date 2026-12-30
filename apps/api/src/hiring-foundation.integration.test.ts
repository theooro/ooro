import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { PrismaClient } from '@prisma/client'
const enabled = process.env.OORO_HIRING_TESTS === 'true' && /@127\.0\.0\.1:55445\/ooro_hiring_test(?:\?|$)/.test(process.env.DATABASE_URL ?? '')
test('hiring records persist privately in a disposable database', { skip: !enabled }, async () => {
 const prisma = new PrismaClient()
 try {
  const job = await prisma.hiringJob.create({ data: { slug: `synthetic-${randomUUID()}`, title: 'Synthetic', description: 'Test', requirements: 'Test', location: 'Test', employmentType: 'Test' } })
  assert.equal(job.status, 'DRAFT')
  const application = await prisma.hiringApplication.create({ data: { jobId: job.id, applicantName: 'Synthetic', email: `${randomUUID()}@example.invalid`, resumeKey: `hiring/${randomUUID()}`, resumeSha256: '0'.repeat(64), resumeSize: 100 } })
  assert.equal((await prisma.hiringJob.findUniqueOrThrow({ where: { id: job.id }, include: { applications: true } })).applications[0].id, application.id)
  await prisma.hiringApplication.delete({ where: { id: application.id } })
  await prisma.hiringJob.delete({ where: { id: job.id } })
 } finally { await prisma.$disconnect() }
})
