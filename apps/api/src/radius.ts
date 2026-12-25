import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto'
import type { FastifyInstance, FastifyRequest } from 'fastify'
import type { Prisma, RadiusBooking } from '@prisma/client'
import { z } from 'zod'
import { config } from './config.js'
import { prisma } from './prisma.js'
import { forbidden, notFound, unauthorized, ApiError } from './errors.js'
import {
  authenticateDisplay,
  hashSecret,
  requirePermission,
  response,
} from './http.js'
import { createRazorpayOrder } from './domain/guest-orders.js'
import { buildDisplayManifest, type DisplayManifest } from './domain/campaign-eligibility.js'
import { validShift } from './assignments.js'

type Tx = Prisma.TransactionClient
const uuid = z.string().uuid()
const time = z.iso.datetime({ offset: true }).transform((s) => new Date(s))
const coords = z.object({
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
})
const fix = coords.extend({
  occurredAt: time,
  accuracyMeters: z.number().positive(),
  source: z.literal('GNSS'),
})
const policySchema = coords.extend({
  version: z.number().int().positive(),
  allocation: z.literal('EMPTY_PRIMARY_ONLY'),
  billing: z.literal('COMPLETED_PLAY'),
  overlap: z.enum(['OLDEST_FIRST', 'LEAST_RECENTLY_SERVED']),
  entryMarginMeters: z.number().nonnegative(),
  coverageMeters: z.number().int().positive().max(500000),
  radii: z.array(z.number().int().positive()).nonempty(),
  pricePaise: z.number().int().positive().max(10000000),
  maxAgeSeconds: z.number().int().positive().max(120),
  maxAccuracyMeters: z.number().positive(),
})
function policy() {
  try {
    return policySchema.parse(JSON.parse(process.env.OORO_RADIUS_POLICY ?? ''))
  } catch {
    throw new ApiError('RADIUS_DISABLED', 'Radius policy unavailable', 503)
  }
}
function emptySlot(m: DisplayManifest) {
  return !m.items.length && !m.sponsoredItem && !m.layoutStudioContract &&
    (typeof m.layout === 'string' ? m.layout : m.layout.type) === 'FULLSCREEN_AD'
}
export function radiusManifest(tags: string[], manifest: DisplayManifest) {
  if (!emptySlot(manifest)) return {}
  if (!tags.includes('radius-v1')) return {}
  try {
    const p = policy()
    return { radius: { version: 1, policyVersion: p.version, allocation: p.allocation, onlineOnly: true } }
  } catch { return {} }
}
const conflict = (msg: string) => new ApiError('NOT_ELIGIBLE', msg, 409)
const reply = (r: FastifyRequest, value: unknown) =>
  response(
    r,
    JSON.parse(
      JSON.stringify(value, (_, v) => (typeof v === 'bigint' ? String(v) : v)),
    ),
  )
type Point = z.infer<typeof coords>
export function distance(a: Point, b: Point) {
  const rad = Math.PI / 180
  const h =
    Math.sin(((a.latitude - b.latitude) * rad) / 2) ** 2 +
    Math.cos(a.latitude * rad) *
      Math.cos(b.latitude * rad) *
      Math.sin(((a.longitude - b.longitude) * rad) / 2) ** 2
  return 12742000 * Math.asin(Math.sqrt(Math.min(1, h)))
}
function covered(p: Point & { radiusMeters: number }) {
  const region = policy()
  if (
    !region.radii.includes(p.radiusMeters) ||
    !(distance(region, p) + p.radiusMeters <= region.coverageMeters)
  )
    throw conflict('Outside approved coverage')
}
async function approved(tx: Tx, accountId: string, organizationId: string) {
  const membership = await tx.organizationMember.findFirst({
    where: {
      userId: accountId,
      organizationId,
      organization: { type: 'BRAND', verificationStatus: 'VERIFIED' },
    },
  })
  const application = await tx.smbApplication.findFirst({
    where: { accountId, organizationId, status: 'APPROVED' },
  })
  if (!membership || !application)
    throw forbidden('Approved local business required')
}
async function web(r: FastifyRequest, check = true) {
  const token = r.headers.authorization?.match(/^Bearer (\S+)$/i)?.[1]
  if (!token) throw unauthorized()
  const session = await prisma.webSession.findFirst({
    where: { tokenHash: hashSecret(token), expiresAt: { gt: new Date() } },
  })
  if (!session) throw unauthorized()
  const account = await prisma.webAccount.findUnique({
    where: { email: session.ownerEmail },
  })
  if (account?.accountType !== 'BRAND') throw forbidden()
  const m = await prisma.organizationMember.findFirst({
    where: { userId: account.id },
    orderBy: { createdAt: 'asc' },
    include: { organization: true },
  })
  if (
    !m ||
    m.organization.type !== 'BRAND' ||
    m.organization.verificationStatus !== 'VERIFIED'
  )
    throw forbidden()
  if (check) await approved(prisma, account.id, m.organizationId)
  return { accountId: account.id, organizationId: m.organizationId }
}
async function asset(
  tx: Tx,
  b: { creativeId: string; organizationId: string },
) {
  const a = await tx.creativeSubmission.findFirst({
    where: {
      id: b.creativeId,
      organizationId: b.organizationId,
      status: 'APPROVED',
    },
  })
  if (
    !a?.durationSeconds || a.type !== 'IMAGE' ||
    !/^[0-9a-f]{64}$/i.test(a.checksum) ||
    !a.url.startsWith('https://') || a.sizeBytes <= 0n || a.sizeBytes > 16777216n ||
    a.durationSeconds < 1 ||
    a.durationSeconds > 120 ||
    !a.checksum ||
    !a.url
  )
    throw conflict('Approved asset required')
  return { ...a, durationSeconds: a.durationSeconds }
}
async function available(tx: Tx, accountId: string, now: Date) {
  const wallet = await tx.adBalanceAccount.findUnique({ where: { accountId } })
  const holds = await tx.radiusPermit.aggregate({
    where: { accountId, expiresAt: { gt: now }, eventId: null },
    _sum: { pricePaise: true },
  })
  return (wallet?.cachedBalancePaise ?? 0n) - BigInt(holds._sum.pricePaise ?? 0)
}
async function eligible(
  tx: Tx,
  b: RadiusBooking,
  displayId: string,
  g: z.infer<typeof fix>,
  now: Date,
) {
  const p = policy()
  covered(b)
  if (
    b.status !== 'LIVE' ||
    b.startsAt > now ||
    b.endsAt <= now ||
    b.pricePaise !== p.pricePaise
  )
    throw conflict('Inactive campaign')
  await approved(tx, b.accountId, b.organizationId)
  const shift = await validShift(
    tx,
    await tx.driverShift.findFirst({ where: { displayId, endedAt: null } }),
  )
  const screen = await tx.display.findFirst({
    where: {
      id: displayId,
      tags: { has: 'radius-v1' },
      lastHeartbeatAt: { gte: new Date(+now - 90000) },
    },
  })
  if (
    !screen ||
    g.occurredAt < shift.startedAt ||
    g.occurredAt > now ||
    +now - +g.occurredAt > p.maxAgeSeconds * 1000 ||
    g.accuracyMeters > p.maxAccuracyMeters ||
    !(distance(g, b) + g.accuracyMeters < b.radiusMeters)
  )
    throw conflict('Screen or GNSS ineligible')
  const { source, ...location } = g
  const point = await tx.displayLocationEvent.create({
    data: { displayId, ...location },
  })
  return { shift, point, creative: await asset(tx, b) }
}
const serial = { isolationLevel: 'Serializable' as const }
// Read-only additions for the admin dashboard. Totals are aggregated in the database
// because the booking and permit lists are capped at the latest 100 records.
async function overview(bookings: RadiusBooking[]) {
  const now = new Date()
  const current = { gt: now }
  const ids = bookings.map((b) => b.id)
  const count = (where: Prisma.RadiusBookingWhereInput) => prisma.radiusBooking.count({ where })
  const [active, scheduled, paused, completed, pending, expired, rejected, total, money,
    applications, pendingApplications, played, held, organizations, creatives, radiusCapable, online] = await Promise.all([
    count({ status: 'LIVE', startsAt: { lte: now }, endsAt: current }),
    count({ status: 'LIVE', startsAt: current, endsAt: current }),
    count({ status: 'PAUSED', endsAt: current }),
    count({ status: { in: ['LIVE', 'PAUSED'] }, endsAt: { lte: now } }),
    count({ status: 'PENDING', endsAt: current }),
    count({ status: 'PENDING', endsAt: { lte: now } }),
    count({ status: 'REJECTED' }),
    count({}),
    prisma.radiusBooking.aggregate({ where: { status: { in: ['LIVE', 'PAUSED'] } }, _sum: { budgetPaise: true, spentPaise: true } }),
    prisma.smbApplication.count(),
    prisma.smbApplication.count({ where: { status: 'PENDING' } }),
    prisma.radiusPermit.groupBy({
      by: ['bookingId', 'displayId'], where: { bookingId: { in: ids }, completedAt: { not: null } },
      _count: { _all: true }, _sum: { pricePaise: true }, _max: { completedAt: true },
    }),
    prisma.radiusPermit.groupBy({
      by: ['bookingId'], where: { bookingId: { in: ids }, eventId: null, expiresAt: current }, _sum: { pricePaise: true },
    }),
    prisma.organization.findMany({
      where: { id: { in: [...new Set(bookings.map((b) => b.organizationId))] } }, select: { id: true, name: true },
    }),
    prisma.creativeSubmission.findMany({
      where: { id: { in: [...new Set(bookings.map((b) => b.creativeId))] } },
      select: { id: true, fileName: true, status: true, durationSeconds: true },
    }),
    prisma.display.count({ where: { tags: { has: 'radius-v1' } } }),
    prisma.display.count({ where: { tags: { has: 'radius-v1' }, lastHeartbeatAt: { gte: new Date(+now - 90000) } } }),
  ])
  const proof = ids.flatMap((bookingId) => {
    const rows = played.filter((row) => row.bookingId === bookingId)
    const reservedPaise = BigInt(held.find((row) => row.bookingId === bookingId)?._sum.pricePaise ?? 0)
    if (!rows.length && !reservedPaise) return []
    return [{
      bookingId,
      plays: rows.reduce((sum, row) => sum + row._count._all, 0),
      chargedPaise: rows.reduce((sum, row) => sum + BigInt(row._sum.pricePaise ?? 0), 0n),
      screens: rows.length,
      lastCompletedAt: rows.reduce<Date | null>((last, row) =>
        row._max.completedAt && (!last || row._max.completedAt > last) ? row._max.completedAt : last, null),
      reservedPaise,
    }]
  })
  let rules = null
  try {
    const { version, latitude, longitude, coverageMeters, radii, pricePaise } = policy()
    rules = { version, latitude, longitude, coverageMeters, radii, pricePaise }
  } catch {
    // Reported to the reviewer as radius delivery being disabled.
  }
  return {
    policy: rules,
    counts: { active, scheduled, paused, completed, pending, expired, rejected },
    totals: {
      bookings: total, applications, pendingApplications,
      budgetPaise: money._sum.budgetPaise ?? 0n, spentPaise: money._sum.spentPaise ?? 0n,
    },
    screens: { radiusCapable, online },
    proof, organizations, creatives,
  }
}
export function registerRadius(app: FastifyInstance) {
  const base = '/api/v1/smb'
  app.post(base + '/application', async (r) => {
    const owner = await web(r, false)
    const { business } = z
      .object({ business: z.string().trim().min(2).max(500) })
      .parse(r.body)
    const application = await prisma.smbApplication.upsert({
      where: { accountId: owner.accountId }, create: { ...owner, business }, update: {},
    })
    if (application.organizationId !== owner.organizationId || application.business !== business)
      throw conflict('Application already exists')
    return reply(r, application)
  })
  app.get(base + '/application', async (r) =>
    reply(
      r,
      await prisma.smbApplication.findFirst({ where: await web(r, false) }),
    ),
  )
  app.get('/api/admin/v1/radius', async (r) => {
    await requirePermission(r, 'campaign:approve')
    const { wallet } = z.object({ wallet: uuid.optional() }).parse(r.query)
    if (wallet) {
      await requirePermission(r, 'finance:read')
      return reply(r, await prisma.$transaction(async tx => {
        const business = await tx.smbApplication.findUnique({ where: { accountId: wallet } })
        if (!business) throw notFound()
        const account = await tx.adBalanceAccount.findUnique({ where: { accountId: wallet } })
        const total = account ? await tx.adBalanceLedgerEntry.aggregate({
          where: { accountId: account.id }, _sum: { amountPaise: true },
        }) : null
        const entries = account ? await tx.adBalanceLedgerEntry.findMany({
          where: { accountId: account.id, type: { in: ['RADIUS_PLAY', 'RADIUS_CREDIT'] } },
          select: { id: true, campaignId: true, type: true, amountPaise: true, createdAt: true },
          orderBy: { createdAt: 'desc' }, take: 100,
        }) : []
        const orders = await tx.adBalanceRechargeOrder.findMany({
          where: { accountId: wallet, status: 'RADIUS_PENDING' },
          select: { id: true, amountPaise: true, createdAt: true },
          orderBy: { createdAt: 'desc' }, take: 100,
        })
        return { accountId: wallet, availablePaise: await available(tx, wallet, new Date()),
          differencePaise: (account?.cachedBalancePaise ?? 0n) - (total?._sum.amountPaise ?? 0n), entries, orders }
      }, { isolationLevel: 'RepeatableRead' }))
    }
    const bookings = await prisma.radiusBooking.findMany({
      orderBy: { createdAt: 'desc' },
      take: 100,
    })
    return reply(r, {
      deliveries: await prisma.radiusPermit.findMany({
        select: { bookingId: true, manifestVersion: true, displayId: true, eventId: true, issuedAt: true, expiresAt: true, completedAt: true, receivedAt: true, pricePaise: true },
        orderBy: { issuedAt: 'desc' }, take: 100,
      }),
      applications: await prisma.smbApplication.findMany({
        orderBy: { updatedAt: 'desc' },
        take: 100,
      }),
      bookings,
      ...await overview(bookings),
    })
  })
  app.post('/api/admin/v1/radius', async (r) => {
    const a = await requirePermission(r, 'campaign:approve')
    const p = z
      .discriminatedUnion('kind', [
        z.object({
          kind: z.literal('business'),
          id: uuid,
          status: z.enum(['APPROVED', 'REJECTED', 'SUSPENDED']),
        }),
        z.object({
          kind: z.literal('booking'),
          id: uuid,
          status: z.enum(['LIVE', 'PAUSED', 'REJECTED']),
        }),
      ])
      .parse(r.body)
    return reply(
      r,
      await prisma.$transaction(async (tx) => {
        if (p.kind === 'business') {
          const b = await tx.smbApplication.findUnique({
            where: { accountId: p.id },
          })
          if (!b) throw notFound()
          await tx.smbApplication.update({
            where: { accountId: p.id },
            data: { status: p.status },
          })
          if (p.status !== 'APPROVED')
            await tx.radiusBooking.updateMany({
              where: { accountId: p.id, status: 'LIVE' },
              data: { status: 'PAUSED' },
            })
        } else {
          const b = await tx.radiusBooking.findUnique({ where: { id: p.id } })
          if (!b) throw notFound()
          if (p.status === 'LIVE') {
            covered(b)
            await approved(tx, b.accountId, b.organizationId)
            await asset(tx, b)
            if (b.endsAt <= new Date() || b.pricePaise !== policy().pricePaise ||
                b.budgetPaise - b.spentPaise < b.pricePaise ||
                await available(tx, b.accountId, new Date()) < b.pricePaise)
              throw conflict('Expired campaign, changed rate or insufficient funds')
          }
          await tx.radiusBooking.update({
            where: { id: p.id },
            data: { status: p.status },
          })
        }
        await tx.auditLog.create({
          data: {
            actorId: a.userId,
            actorRole: a.role,
            action: 'RADIUS_REVIEW',
            entityType:
              p.kind === 'business' ? 'SmbApplication' : 'RadiusBooking',
            entityId: p.id,
            after: p,
            requestId: r.id,
          },
        })
        return p
      }, serial),
    )
  })
  app.get(base + '/creatives', async (r) => {
    const { organizationId } = await web(r)
    return reply(r, await prisma.creativeSubmission.findMany({
      where: { organizationId, status: 'APPROVED', type: 'IMAGE', durationSeconds: { gt: 0, lte: 120 } },
      select: { id: true, fileName: true, durationSeconds: true }, take: 100,
    }))
  })
  app.get(base + '/wallet', async (r) => {
    const { accountId } = await web(r)
    const account = await prisma.adBalanceAccount.findUnique({
      where: { accountId },
      include: { entries: { orderBy: { createdAt: 'desc' }, take: 100 } },
    })
    return reply(r, {
      policy: policy(),
      availablePaise: await available(prisma, accountId, new Date()),
      entries: account?.entries ?? [],
    })
  })
  app.post(base + '/recharge', async (r) => {
    const { accountId } = await web(r)
    policy()
    if (config.razorpayMode !== 'test' || !config.razorpayKeyId.startsWith('rzp_test_') || !config.razorpayWebhookSecret)
      throw new ApiError(
        'PAYMENT_DISABLED',
        'Webhook configuration required',
        503,
      )
    const { rupees, requestId } = z
      .object({
        requestId: uuid,
        rupees: z.number().int().positive().max(100000),
      })
      .parse(r.body)
    const key = 'radius-order:' + accountId + ':' + requestId
    const cached = await prisma.idempotencyKey.findUnique({ where: { key } })
    if (cached) {
      const result = z
        .object({
          amountPaise: z.number(),
          orderId: z.string(),
          keyId: z.string(),
        })
        .parse(cached.response)
      if (result.amountPaise !== rupees * 100)
        throw conflict('Request already used for a different amount')
      return reply(r, result)
    }
    const order = await createRazorpayOrder(randomUUID(), rupees, {
      packageId: 'SMB_RADIUS',
    })
    if (order.amount !== rupees * 100 || order.currency !== 'INR')
      throw conflict('Invalid provider order')
    const result = {
      orderId: order.id,
      amountPaise: order.amount,
      keyId: config.razorpayKeyId,
    }
    await prisma.$transaction([
      prisma.idempotencyKey.create({
        data: {
          key,
          scope: 'radius-order',
          response: result,
          expiresAt: new Date(Date.now() + 86400000),
        },
      }),
      prisma.adBalanceRechargeOrder.create({
        data: {
          accountId,
          razorpayOrderId: order.id,
          amountPaise: order.amount,
          status: 'RADIUS_PENDING',
        },
      }),
    ])
    return reply(r, result)
  })
  app.post('/api/v1/webhooks/radius', async (r) => {
    const sig = r.headers['x-razorpay-signature'],
      raw = (r as FastifyRequest & { rawBody?: string }).rawBody
    if (
      !config.razorpayWebhookSecret ||
      !raw ||
      typeof sig !== 'string' ||
      !/^[a-f0-9]{64}$/i.test(sig) ||
      !timingSafeEqual(
        Buffer.from(sig, 'hex'),
        createHmac('sha256', config.razorpayWebhookSecret).update(raw).digest(),
      )
    )
      throw unauthorized()
    const {
      payload: {
        payment: { entity: e },
      },
    } = z
      .object({
        event: z.literal('payment.captured'),
        payload: z.object({
          payment: z.object({
            entity: z.object({
              id: z.string().min(1),
              order_id: z.string().min(1),
              amount: z.number().int().positive(),
              currency: z.literal('INR'),
              status: z.literal('captured'),
            }),
          }),
        }),
      })
      .parse(r.body)
    return reply(
      r,
      await prisma.$transaction(async (tx) => {
        const o = await tx.adBalanceRechargeOrder.findUnique({
          where: { razorpayOrderId: e.order_id },
        })
        if (!o || o.amountPaise !== BigInt(e.amount))
          throw conflict('Unknown order or amount')
        if (o.status === 'RADIUS_PAID' && o.razorpayPaymentId === e.id)
          return { duplicate: true }
        if (o.status !== 'RADIUS_PENDING') throw conflict('Order unavailable')
        const business = await tx.smbApplication.findUnique({
          where: { accountId: o.accountId },
        })
        if (!business) throw forbidden()
        await approved(tx, o.accountId, business.organizationId)
        await tx.adBalanceRechargeOrder.update({
          where: { id: o.id, status: 'RADIUS_PENDING' },
          data: { status: 'RADIUS_PAID', razorpayPaymentId: e.id },
        })
        const w = await tx.adBalanceAccount.upsert({
          where: { accountId: o.accountId },
          create: { accountId: o.accountId, cachedBalancePaise: o.amountPaise },
          update: { cachedBalancePaise: { increment: o.amountPaise } },
        })
        await tx.adBalanceLedgerEntry.create({
          data: {
            accountId: w.id,
            type: 'RADIUS_CREDIT',
            amountPaise: o.amountPaise,
            idempotencyKey: 'radius-credit:' + e.id,
            razorpayOrderId: e.order_id,
            razorpayPaymentId: e.id,
          },
        })
        return { credited: true }
      }, serial),
    )
  })
  app.post(base + '/bookings', async (r) => {
    const owner = await web(r)
    const { requestId, ...p } = coords
      .extend({
        requestId: uuid,
        creativeId: uuid,
        radiusMeters: z.number().int().positive(),
        startsAt: time,
        endsAt: time,
        budgetPaise: z.number().int().positive(),
      })
      .parse(r.body)
    const key = 'radius-booking:' + owner.accountId + ':' + requestId
    const signature = hashSecret(JSON.stringify(p))
    const cached = await prisma.idempotencyKey.findUnique({ where: { key } })
    if (cached) {
      const prior = z
        .object({ id: uuid, signature: z.string() })
        .parse(cached.response)
      if (prior.signature !== signature)
        throw conflict('Request already used for another booking')
      return reply(
        r,
        await prisma.radiusBooking.findFirst({
          where: { ...owner, id: prior.id },
        }),
      )
    }
    covered(p)
    const { pricePaise } = policy()
    if (
      p.startsAt >= p.endsAt ||
      p.endsAt <= new Date() ||
      p.budgetPaise < pricePaise ||
      (await available(prisma, owner.accountId, new Date())) < pricePaise
    )
      throw conflict('Invalid dates or insufficient funds')
    await asset(prisma, { ...owner, ...p })
    return reply(
      r,
      await prisma.$transaction(async (tx) => {
        const booking = await tx.radiusBooking.create({
          data: { ...owner, ...p, pricePaise },
        })
        await tx.idempotencyKey.create({
          data: {
            key,
            scope: 'radius-booking',
            response: { id: booking.id, signature },
            expiresAt: new Date(Date.now() + 86400000),
          },
        })
        return booking
      }),
    )
  })
  app.get(base + '/bookings', async (r) =>
    reply(
      r,
      await prisma.radiusBooking.findMany({
        where: await web(r),
        orderBy: { createdAt: 'desc' },
        take: 100,
      }),
    ),
  )
  app.get(base + '/report', async (r) => {
    const owner = await web(r)
    const { bookingId, cursor } = z
      .object({ bookingId: uuid, cursor: uuid.optional() })
      .parse(r.query)
    if (
      !(await prisma.radiusBooking.findFirst({
        where: { ...owner, id: bookingId },
      }))
    )
      throw notFound()
    return reply(
      r,
      await prisma.radiusPermit.findMany({
        where: {
          accountId: owner.accountId,
          bookingId,
          completedAt: { not: null },
          id: { gt: cursor },
        },
        orderBy: { id: 'asc' },
        take: 100,
        select: {
          id: true,
          displayId: true,
          manifestVersion: true,
          completedAt: true,
          receivedAt: true,
          pricePaise: true,
          eventId: true,
        },
      }),
    )
  })
  app.post('/api/v1/device/radius/permit', async (r) => {
    const display = await authenticateDisplay(r)
    const displayId = display.id
    if (!display.tags.includes('radius-v1')) throw forbidden()
    const { requestId, gps, policyVersion, manifestVersion } = z
      .object({ requestId: uuid, gps: fix, policyVersion: z.number().int().optional(), manifestVersion: z.number().int().optional() })
      .parse(r.body)
    const { manifest } = await buildDisplayManifest(displayId, new Date(), { createTrackingLinks: false })
    if (!emptySlot(manifest) || (manifestVersion !== undefined && manifestVersion !== manifest.version)) return reply(r, { fallback: true })
    return reply(
      r,
      await prisma.$transaction(async (tx) => {
        const now = new Date()
        const prior = await tx.radiusPermit.findUnique({
          where: { displayId_requestId: { displayId, requestId } },
        })
        if (prior && prior.manifestVersion !== manifest.version) throw conflict('Changed manifest')
        if (prior && (prior.eventId || prior.expiresAt <= now))
          throw conflict('Spent or expired permit')
        if (
          !prior &&
          (await tx.radiusPermit.findFirst({
            where: { displayId, eventId: null, expiresAt: { gt: now } },
          }))
        )
          throw conflict('Outstanding permit')
        const rules = policy()
        const policyHash = hashSecret(JSON.stringify(rules))
        if ((policyVersion !== undefined && policyVersion !== rules.version) ||
            (prior && prior.policyHash !== policyHash)) throw conflict('Refresh radius policy')
        const options = await tx.radiusBooking.findMany({
          where: {
            id: prior?.bookingId,
            status: 'LIVE',
            startsAt: { lte: now },
            endsAt: { gt: now },
          },
          orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        })
        if (rules.overlap === 'LEAST_RECENTLY_SERVED' && options.length > 1) {
          const served = await tx.radiusPermit.groupBy({
            by: ['bookingId'], where: { displayId, bookingId: { in: options.map(b => b.id) }, completedAt: { not: null } },
            _max: { completedAt: true },
          })
          const last = new Map(served.map(row => [row.bookingId, row._max.completedAt?.getTime() ?? 0]))
          options.sort((a, b) => (last.get(a.id) ?? 0) - (last.get(b.id) ?? 0))
        }
        for (const b of options) {
          if (distance(b, gps) + gps.accuracyMeters + rules.entryMarginMeters >= b.radiusMeters) continue
          const { accountId, pricePaise } = b
          if (!prior) {
            const reserved = await tx.radiusPermit.aggregate({
              where: { bookingId: b.id, eventId: null, expiresAt: { gt: now } },
              _sum: { pricePaise: true },
            })
            if (
              b.budgetPaise -
                b.spentPaise -
                BigInt(reserved._sum.pricePaise ?? 0) <
                pricePaise ||
              (await available(tx, accountId, now)) < pricePaise
            )
              continue
          }
          // An outdated booking must not starve other businesses in the same area.
          if (!prior) {
            try {
              covered(b)
              await approved(tx, b.accountId, b.organizationId)
              const candidate = await asset(tx, b)
              if (candidate.type !== 'IMAGE' || b.pricePaise !== rules.pricePaise) continue
            } catch (error) {
              if (error instanceof ApiError && [403, 409].includes(error.statusCode)) continue
              throw error
            }
          }
          const { shift, point, creative } = await eligible(
            tx,
            b,
            displayId,
            gps,
            now,
          )
          const { durationSeconds, checksum, url, type } = creative
          const expiresAt = new Date(
            Math.min(+b.endsAt, +now + (durationSeconds + 15) * 1000),
          )
          if (
            prior &&
            (prior.shiftId !== shift.id || prior.checksum !== checksum)
          )
            throw conflict('Changed assignment or asset')
          if (!prior && +expiresAt - +now < durationSeconds * 1000) continue
          const permit =
            prior ??
            (await tx.radiusPermit.create({
              data: {
                requestId,
                displayId,
                accountId,
                bookingId: b.id,
                pricePaise,
                shiftId: shift.id,
                manifestVersion: manifest.version,
                policyHash,
                fixId: point.id,
                durationSeconds,
                checksum,
                issuedAt: now,
                expiresAt,
              },
            }))
          return {
            version: 1,
            manifestVersion: manifest.version, policyVersion: rules.version,
            allocation: rules.allocation,
            overlap: rules.overlap,
            entryMarginMeters: rules.entryMarginMeters,
            startsAt: b.startsAt, endsAt: b.endsAt, timezone: 'Asia/Kolkata',
            displayId, issuedAt: permit.issuedAt, pricePaise, serverTime: now,
            permitId: permit.id,
            expiresAt: permit.expiresAt,
            bookingId: b.id,
            creativeId: b.creativeId,
            checksum,
            url,
            type,
            durationSeconds,
            latitude: b.latitude,
            longitude: b.longitude,
            radiusMeters: b.radiusMeters,
            maxAgeSeconds: policy().maxAgeSeconds,
            maxAccuracyMeters: policy().maxAccuracyMeters,
            zone: 'RADIUS_FILL',
          }
        }
        return { fallback: true }
      }, serial),
    )
  })
  app.post('/api/v1/device/radius/proof', async (r) => {
    const { id: displayId } = await authenticateDisplay(r)
    const p = z
      .object({
        bookingId: uuid.optional(),
        manifestVersion: z.number().int().optional(),
        permitId: uuid,
        eventId: uuid,
        creativeId: uuid,
        checksum: z.string(),
        completedAt: time,
        durationMs: z.number().int().positive(),
        zone: z.literal('RADIUS_FILL'),
        gps: fix,
      })
      .parse(r.body)
    return reply(
      r,
      await prisma.$transaction(async (tx) => {
        const permit = await tx.radiusPermit.findFirst({
          where: { id: p.permitId, displayId },
        })
        if (!permit) throw notFound()
        // Keep the original digest for retries of proofs accepted before this migration.
        const { bookingId, manifestVersion, ...evidence } = p
        if ((bookingId !== undefined && bookingId !== permit.bookingId) ||
            (permit.manifestVersion !== null && manifestVersion !== undefined && manifestVersion !== permit.manifestVersion))
          throw conflict('Proof does not match permit')
        const proofHash = hashSecret(JSON.stringify(evidence))
        if (permit.eventId === p.eventId) {
          if (permit.proofHash && permit.proofHash !== proofHash) throw conflict('Conflicting proof replay')
          if (
            permit.checksum !== p.checksum ||
            permit.completedAt?.getTime() !== +p.completedAt
          )
            throw conflict('Conflicting proof replay')
          return { duplicate: true, eventId: p.eventId, permitId: permit.id }
        }
        const now = new Date()
        // A caller that understands terminal per-event results can release its local
        // queue after an explicit refusal. Never acknowledge a competing proof.
        if (!permit.eventId && permit.expiresAt <= now && r.headers['x-ooro-proof-ack'] === '1') {
          return { rejected: 'PERMIT_EXPIRED', eventId: p.eventId, permitId: permit.id }
        }
        if (
          permit.policyHash !== hashSecret(JSON.stringify(policy())) ||
          permit.eventId ||
          permit.expiresAt <= now ||
          p.completedAt > now ||
          +p.completedAt - +permit.issuedAt < permit.durationSeconds * 1000 ||
          p.durationMs < permit.durationSeconds * 1000 ||
          p.durationMs > +p.completedAt - +permit.issuedAt ||
          p.checksum !== permit.checksum ||
          p.gps.occurredAt > p.completedAt ||
          p.gps.occurredAt < permit.issuedAt
        )
          throw conflict('Invalid proof')
        const b = await tx.radiusBooking.findUnique({
          where: { id: permit.bookingId },
        })
        if (
          !b ||
          b.creativeId !== p.creativeId ||
          b.spentPaise + BigInt(permit.pricePaise) > b.budgetPaise
        )
          throw conflict('Invalid booking')
        const { shift, point, creative } = await eligible(
          tx,
          b,
          displayId,
          p.gps,
          now,
        )
        if (
          shift.id !== permit.shiftId ||
          creative.checksum !== permit.checksum ||
          creative.durationSeconds !== permit.durationSeconds
        )
          throw conflict('Changed assignment or creative')
        const amount = BigInt(permit.pricePaise)
        const w = await tx.adBalanceAccount.findFirst({
          where: {
            accountId: b.accountId,
            cachedBalancePaise: { gte: amount },
          },
        })
        if (!w) throw conflict('Insufficient funds')
        await tx.adBalanceAccount.update({
          where: { id: w.id },
          data: { cachedBalancePaise: { decrement: amount } },
        })
        await tx.radiusBooking.update({
          where: { id: b.id },
          data: { spentPaise: { increment: amount } },
        })
        await tx.radiusPermit.update({
          where: { id: permit.id },
          data: {
            proofHash,
            eventId: p.eventId,
            completedAt: p.completedAt,
            receivedAt: now,
            completionFixId: point.id,
          },
        })
        await tx.adBalanceLedgerEntry.create({
          data: {
            accountId: w.id,
            type: 'RADIUS_PLAY',
            campaignId: b.id,
            amountPaise: -amount,
            idempotencyKey: 'radius-play:' + permit.id,
            metadata: { eventId: p.eventId },
          },
        })
        return { chargedPaise: amount, eventId: p.eventId, permitId: permit.id }
      }, serial),
    )
  })
}
