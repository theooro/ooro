import { requireDocumentUploads } from './document-uploads.js'
import type { FastifyInstance, FastifyRequest } from 'fastify'
import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { prisma } from './prisma.js'
import { requireHiringHr, requirePermission, response } from './http.js'
import { ApiError, notFound } from './errors.js'
import { privateDocumentStorage } from './domain/document-storage.js'
import { documentScanner } from './domain/document-scanner.js'
import { config } from './config.js'
import { allowPublicRequest } from './domain/rate-limit.js'

const resumeLimit = 5 * 1024 * 1024
const publicApplication = z.object({
  jobSlug: z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/).max(100),
  name: z.string().trim().min(2).max(120),
  email: z.email().max(254).transform((value) => value.trim().toLowerCase()),
  coverLetter: z.string().trim().min(20).max(5000),
  resumeBase64: z.string().min(1).max(Math.ceil(resumeLimit * 4 / 3) + 8),
}).strict()
const jobFields = {
  title: z.string().trim().min(3).max(140),
  slug: z.string().trim().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/).max(100),
  location: z.string().trim().min(2).max(120),
  employmentType: z.string().trim().min(2).max(80),
  department: z.string().trim().min(2).max(100),
  summary: z.string().trim().min(20).max(500),
  description: z.string().trim().min(40).max(12000),
  requirements: z.array(z.string().trim().min(2).max(300)).max(30),
  responsibilities: z.array(z.string().trim().min(2).max(300)).max(30),
}

export function validateHiringResume(encoded: string) {
  if (encoded.length > Math.ceil(resumeLimit * 4 / 3) + 8) throw new ApiError('RESUME_INVALID', 'Resume must be a PDF no larger than 5 MiB.', 422)
  if (!/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(encoded)) {
    throw new ApiError('RESUME_INVALID', 'Upload a valid PDF resume.', 422)
  }
  const content = Buffer.from(encoded, 'base64')
  if (content.length < 8 || content.length > resumeLimit || content.subarray(0, 5).toString('ascii') !== '%PDF-') {
    throw new ApiError('RESUME_INVALID', 'Resume must be a PDF no larger than 5 MiB.', 422)
  }
  return content
}

export function registerHiringRoutes(app: FastifyInstance, visitorIp: (request: FastifyRequest) => string | null) {
  app.get('/api/public/careers/jobs', async (request, reply) => {
    const jobs = await prisma.hiringJob.findMany({
      where: { status: 'PUBLISHED', publishedAt: { not: null, lte: new Date() } },
      select: { slug: true, title: true, location: true, employmentType: true, department: true, summary: true, description: true, requirements: true, responsibilities: true, publishedAt: true },
      orderBy: { publishedAt: 'desc' },
    })
    return reply.send(response(request, { jobs }))
  })

  app.get('/api/public/careers/jobs/:slug', async (request, reply) => {
    const slug = z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/).max(100).parse((request.params as { slug: string }).slug)
    const job = await prisma.hiringJob.findFirst({
      where: { slug, status: 'PUBLISHED', publishedAt: { not: null, lte: new Date() } },
      select: { slug: true, title: true, location: true, employmentType: true, department: true, summary: true, description: true, requirements: true, responsibilities: true, publishedAt: true },
    })
    if (!job) throw notFound('Job not found')
    return reply.send(response(request, { job }))
  })

  app.post('/api/public/careers/applications', { bodyLimit: 8 * 1024 * 1024 }, async (request, reply) => {
    requireDocumentUploads()
    if (config.nodeEnv === 'production' && config.documentScanMode !== 'remote') throw new ApiError('DOCUMENT_SCAN_NOT_CONFIGURED', 'Resume malware scanning is not configured.', 503)
    const parsed = publicApplication.safeParse(request.body)
    if (!parsed.success) throw new ApiError('VALIDATION_ERROR', parsed.error.issues.map((issue) => issue.message).join('; '), 422)
    const input = parsed.data
    const content = validateHiringResume(input.resumeBase64)
    const job = await prisma.hiringJob.findFirst({ where: { slug: input.jobSlug, status: 'PUBLISHED', publishedAt: { not: null, lte: new Date() } }, select: { id: true } })
    if (!job) throw notFound('This role is no longer accepting applications.')
    // Only an application that could be accepted is counted, before the malware scan and the storage write.
    if (!await allowPublicRequest(prisma, 'careers', visitorIp(request))) throw new ApiError('RATE_LIMITED', 'Too many applications. Please try again later.', 429)
    const scan = await documentScanner.scan(content)
    if (scan === 'INFECTED') throw new ApiError('RESUME_REJECTED', 'The uploaded resume did not pass the security scan.', 422)
    if (scan !== 'CLEAN') throw new ApiError('RESUME_SCAN_UNAVAILABLE', 'Resume security scanning is temporarily unavailable.', 503)

    const objectKey = `hiring/resumes/${randomUUID()}.pdf`
    let stored = false
    try {
      const { sha256 } = await privateDocumentStorage.put(objectKey, content, 'application/pdf')
      stored = true
      const application = await prisma.$transaction(async (tx) => {
        const created = await tx.hiringApplication.create({
          data: { jobId: job.id, applicantName: input.name, applicantEmail: input.email, coverLetter: input.coverLetter, resumeObjectKey: objectKey, resumeSha256: sha256, resumeSizeBytes: content.length },
          select: { id: true, status: true, createdAt: true },
        })
        await tx.auditLog.create({ data: { actorRole: 'PUBLIC', action: 'HIRING_APPLICATION_SUBMITTED', entityType: 'HiringApplication', entityId: created.id, after: { jobId: job.id, status: created.status }, requestId: request.id } })
        return created
      })
      return reply.code(201).send(response(request, { applicationId: application.id, status: application.status, receivedAt: application.createdAt }))
    } catch (error) {
      if (stored && privateDocumentStorage.delete) await privateDocumentStorage.delete(objectKey).catch(() => undefined)
      throw error
    }
  })

  app.get('/api/hr/applications', async (request, reply) => {
    const actor = await requireHiringHr(request)
    const query = z.object({ skip: z.coerce.number().int().min(0).max(10000).default(0), take: z.coerce.number().int().min(1).max(50).default(25), status: z.enum(['SUBMITTED', 'IN_REVIEW', 'REJECTED', 'HIRED']).optional() }).parse(request.query)
    const where = query.status ? { status: query.status } : {}
    const [applications, total] = await Promise.all([
      prisma.hiringApplication.findMany({ where, orderBy: { createdAt: 'desc' }, skip: query.skip, take: query.take, select: { id: true, applicantName: true, applicantEmail: true, coverLetter: true, status: true, resumeSizeBytes: true, createdAt: true, updatedAt: true, job: { select: { id: true, slug: true, title: true, department: true } } } }),
      prisma.hiringApplication.count({ where }),
    ])
    await prisma.auditLog.createMany({ data: applications.map((application) => ({ actorId: actor.userId, actorRole: actor.role, action: 'HIRING_APPLICATION_VIEWED', entityType: 'HiringApplication', entityId: application.id, after: { view: 'LIST' }, requestId: request.id })) })
    return reply.send(response(request, { applications, total, skip: query.skip, take: query.take }))
  })

  app.patch('/api/hr/applications/:id', async (request, reply) => {
    const actor = await requireHiringHr(request)
    const id = z.uuid().parse((request.params as { id: string }).id)
    const { status } = z.object({ status: z.enum(['IN_REVIEW', 'REJECTED', 'HIRED']) }).strict().parse(request.body)
    const current = await prisma.hiringApplication.findUnique({ where: { id }, select: { status: true } })
    if (!current) throw notFound('Application not found')
    const result = await prisma.$transaction(async (tx) => {
      const updated = await tx.hiringApplication.update({ where: { id }, data: { status }, select: { id: true, status: true, updatedAt: true } })
      await tx.auditLog.create({ data: { actorId: actor.userId, actorRole: actor.role, action: 'HIRING_APPLICATION_STATUS_CHANGED', entityType: 'HiringApplication', entityId: id, before: { status: current.status }, after: { status }, requestId: request.id } })
      return updated
    })
    return reply.send(response(request, { application: result }))
  })

  app.get('/api/hr/applications/:id/resume', async (request, reply) => {
    const actor = await requireHiringHr(request)
    const id = z.uuid().parse((request.params as { id: string }).id)
    const application = await prisma.hiringApplication.findUnique({ where: { id }, select: { id: true, resumeObjectKey: true } })
    if (!application) throw notFound('Application not found')
    const content = await privateDocumentStorage.get(application.resumeObjectKey)
    await prisma.auditLog.create({ data: { actorId: actor.userId, actorRole: actor.role, action: 'HIRING_RESUME_DOWNLOADED', entityType: 'HiringApplication', entityId: id, after: { fileType: 'PDF' }, requestId: request.id } })
    return reply.header('content-type', 'application/pdf').header('content-disposition', 'attachment; filename="resume.pdf"').header('cache-control', 'private, no-store').send(content)
  })

  app.delete('/api/hr/applications/:id', async (request, reply) => {
    const actor = await requireHiringHr(request)
    const id = z.uuid().parse((request.params as { id: string }).id)
    const application = await prisma.hiringApplication.findUnique({ where: { id }, select: { id: true, resumeObjectKey: true } })
    if (!application) throw notFound('Application not found')
    const resume = await privateDocumentStorage.get(application.resumeObjectKey)
    await privateDocumentStorage.delete?.(application.resumeObjectKey)
    try {
      await prisma.$transaction(async (tx) => {
        await tx.hiringApplication.delete({ where: { id } })
        await tx.auditLog.create({ data: { actorId: actor.userId, actorRole: actor.role, action: 'HIRING_APPLICATION_DELETED', entityType: 'HiringApplication', entityId: id, after: { resumeDeleted: true }, requestId: request.id } })
      })
    } catch (error) {
      await privateDocumentStorage.put(application.resumeObjectKey, resume, 'application/pdf').catch(() => undefined)
      throw error
    }
    return reply.send(response(request, { deleted: true }))
  })

  app.get('/api/admin/hiring/jobs', async (request, reply) => {
    await requirePermission(request, 'admin:read')
    const jobs = await prisma.hiringJob.findMany({ orderBy: { updatedAt: 'desc' }, select: { id: true, slug: true, title: true, location: true, employmentType: true, department: true, status: true, publishedAt: true, createdAt: true, updatedAt: true, _count: { select: { applications: true } } } })
    return reply.send(response(request, { jobs }))
  })

  app.get('/api/admin/hiring/jobs/:id', async (request, reply) => {
    await requirePermission(request, 'admin:read')
    const id = z.uuid().parse((request.params as { id: string }).id)
    const job = await prisma.hiringJob.findUnique({ where: { id }, select: { id: true, slug: true, title: true, location: true, employmentType: true, department: true, summary: true, description: true, requirements: true, responsibilities: true, status: true, publishedAt: true } })
    if (!job) throw notFound('Job not found')
    return reply.send(response(request, { job }))
  })

  app.post('/api/admin/hiring/jobs', async (request, reply) => {
    const actor = await requirePermission(request, 'admin:write')
    const input = z.object(jobFields).strict().parse(request.body)
    const job = await prisma.$transaction(async (tx) => {
      const created = await tx.hiringJob.create({ data: { ...input, createdById: actor.userId, updatedById: actor.userId }, select: { id: true, slug: true, title: true, status: true } })
      await tx.auditLog.create({ data: { actorId: actor.userId, actorRole: actor.role, action: 'HIRING_JOB_CREATED', entityType: 'HiringJob', entityId: created.id, after: { changedFields: Object.keys(input), status: 'DRAFT' }, requestId: request.id } })
      return created
    })
    return reply.code(201).send(response(request, { job }))
  })

  app.patch('/api/admin/hiring/jobs/:id', async (request, reply) => {
    const actor = await requirePermission(request, 'admin:write')
    const id = z.uuid().parse((request.params as { id: string }).id)
    const input = z.object(jobFields).partial().strict().refine((value) => Object.keys(value).length > 0).parse(request.body)
    const current = await prisma.hiringJob.findUnique({ where: { id }, select: { status: true } })
    if (!current) throw notFound('Job not found')
    if (current.status === 'ARCHIVED') throw new ApiError('HIRING_JOB_ARCHIVED', 'Archived jobs cannot be edited.', 409)
    const updated = await prisma.$transaction(async (tx) => {
      const job = await tx.hiringJob.update({ where: { id }, data: { ...input, updatedById: actor.userId }, select: { id: true, slug: true, title: true, status: true } })
      await tx.auditLog.create({ data: { actorId: actor.userId, actorRole: actor.role, action: 'HIRING_JOB_UPDATED', entityType: 'HiringJob', entityId: id, before: { changedFields: Object.keys(input) }, after: { changedFields: Object.keys(input), status: job.status }, requestId: request.id } })
      return job
    })
    return reply.send(response(request, { job: updated }))
  })

  app.post('/api/admin/hiring/jobs/:id/:action', async (request, reply) => {
    const actor = await requirePermission(request, 'admin:write')
    const id = z.uuid().parse((request.params as { id: string }).id)
    const action = z.enum(['publish', 'close', 'archive']).parse((request.params as { action: string }).action)
    const current = await prisma.hiringJob.findUnique({ where: { id }, select: { status: true, publishedAt: true } })
    if (!current) throw notFound('Job not found')
    const next = action === 'publish' ? 'PUBLISHED' : action === 'close' ? 'CLOSED' : 'ARCHIVED'
    if (action === 'publish' && current.status === 'ARCHIVED') throw new ApiError('HIRING_JOB_ARCHIVED', 'Archived jobs cannot be published.', 409)
    if (action === 'close' && current.status !== 'PUBLISHED') throw new ApiError('HIRING_JOB_NOT_PUBLISHED', 'Only published jobs can be closed.', 409)
    const job = await prisma.$transaction(async (tx) => {
      const changed = await tx.hiringJob.update({ where: { id }, data: { status: next, publishedAt: next === 'PUBLISHED' ? current.publishedAt ?? new Date() : current.publishedAt, updatedById: actor.userId }, select: { id: true, slug: true, title: true, status: true, publishedAt: true } })
      const auditAction = action === 'publish' ? 'HIRING_JOB_PUBLISHED' : action === 'close' ? 'HIRING_JOB_CLOSED' : 'HIRING_JOB_ARCHIVED'
      await tx.auditLog.create({ data: { actorId: actor.userId, actorRole: actor.role, action: auditAction, entityType: 'HiringJob', entityId: id, before: { status: current.status }, after: { status: next }, requestId: request.id } })
      return changed
    })
    return reply.send(response(request, { job }))
  })
}
