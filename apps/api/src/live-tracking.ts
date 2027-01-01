import { createHmac, randomUUID } from 'node:crypto'
import type { FastifyInstance } from 'fastify'
import websocket from '@fastify/websocket'
import { Prisma } from '@prisma/client'
import { jwtVerify, SignJWT } from 'jose'
import type { WebSocket } from 'ws'
import { z } from 'zod'
import { config } from './config.js'
import { canAdmin, requiresMfa } from './domain/admin-auth.js'
import { ApiError, unauthorized } from './errors.js'
import { requirePermission, response } from './http.js'
import { prisma } from './prisma.js'

/**
 * Live screen positions for administrators who may see the fleet.
 *
 * The browser never holds an API token: the web server asks for a ticket on its behalf. A ticket is signed with
 * its own key so it is useless as an access token, lasts 30 seconds, opens one socket, and travels as a
 * subprotocol so it stays out of URLs and logs. The session behind a socket is checked again while it is open.
 */
export const LIVE_PROTOCOL = 'ooro-live-v1'
const TICKET_PREFIX = 'ticket.'
const TICKET_SECONDS = 30
const MAX_SOCKETS = 200
const MAX_BUFFERED_BYTES = 1024 * 1024
const AUDIENCE = 'ooro-live-tracking'
const ticketKey = () => createHmac('sha256', config.jwtSecret).update('ooro-live-tracking-ticket-v1').digest()
const claims = z.object({ sub: z.uuid(), sid: z.uuid(), jti: z.uuid() })

export const liveTrackingEnabled = () => process.env.OORO_LIVE_TRACKING_ENABLED === 'true'
const assertEnabled = () => { if (!liveTrackingEnabled()) throw new ApiError('LIVE_TRACKING_DISABLED', 'Live tracking is not available', 404) }

const positionFields = { id: true, lastLatitude: true, lastLongitude: true, lastLocationAccuracy: true, lastLocationAt: true, lastHeartbeatAt: true } as const
type Position = Prisma.DisplayGetPayload<{ select: typeof positionFields }>
type Viewer = { userId: string; sessionId: string; answered: boolean }

export async function issueLiveTicket(userId: string, sessionId: string) {
  return new SignJWT({ sid: sessionId }).setProtectedHeader({ alg: 'HS256' }).setSubject(userId).setJti(randomUUID())
    .setAudience(AUDIENCE).setIssuedAt().setExpirationTime(`${TICKET_SECONDS}s`).sign(ticketKey())
}

/** The same conditions as an ordinary request: live session, second factor, active account, current role. */
async function mayWatch(userId: string, sessionId: string) {
  const session = await prisma.session.findFirst({
    where: { id: sessionId, userId, revokedAt: null, expiresAt: { gt: new Date() } },
    select: { mfaVerifiedAt: true, user: { select: { role: true, accountStatus: true, deactivatedAt: true } } },
  })
  return !!session && session.user.accountStatus === 'ACTIVE' && !session.user.deactivatedAt
    && canAdmin(session.user.role, 'device:read') && (!requiresMfa(session.user.role) || !!session.mfaVerifiedAt)
}

export async function redeemLiveTicket(ticket: string | undefined): Promise<Viewer> {
  if (!ticket) throw unauthorized('A live tracking ticket is required')
  const parsed = await jwtVerify(ticket, ticketKey(), { algorithms: ['HS256'], audience: AUDIENCE }).then(({ payload }) => claims.safeParse(payload), () => null)
  if (!parsed?.success) throw unauthorized('Invalid or expired live tracking ticket')
  const { sub, sid, jti } = parsed.data
  try {
    // The unique key makes a ticket single use across every API process.
    await prisma.idempotencyKey.create({ data: { key: `live-ticket:${jti}`, scope: 'live-ticket', response: {}, expiresAt: new Date(Date.now() + 2 * TICKET_SECONDS * 1000) } })
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') throw unauthorized('Live tracking ticket was already used')
    throw error
  }
  if (!await mayWatch(sub, sid)) throw unauthorized('Session has expired')
  return { userId: sub, sessionId: sid, answered: true }
}

const offered = (header: string | undefined) => (header ?? '').split(',').map(value => value.trim())

export function registerLiveTracking(app: FastifyInstance, { where, pollMs = 2000, checkMs = 10_000 }: { where: Prisma.DisplayWhereInput; pollMs?: number; checkMs?: number }) {
  const viewers = new Map<WebSocket, Viewer>()
  let known = new Map<string, string>()
  let pollTimer: NodeJS.Timeout | undefined
  let checkTimer: NodeJS.Timeout | undefined
  let polling = false
  // Joining and polling take turns, so a viewer cannot fall between its snapshot and the next change.
  let turn: Promise<unknown> = Promise.resolve()
  const inTurn = (work: () => Promise<void>) => { const next = turn.then(work); turn = next.catch(() => undefined); return next }
  let checking = false

  const positions = () => prisma.display.findMany({ where, select: positionFields })
  const signatures = (rows: Position[]) => new Map(rows.map(row => [row.id, JSON.stringify(row)]))
  const send = (socket: WebSocket, message: unknown) => {
    if (socket.readyState !== socket.OPEN) return
    // A viewer too slow to keep up is dropped; it reconnects to a fresh snapshot.
    if (socket.bufferedAmount > MAX_BUFFERED_BYTES) socket.terminate()
    else socket.send(JSON.stringify(message))
  }
  const broadcast = (message: unknown) => { for (const socket of viewers.keys()) send(socket, message) }

  // One query per process however many people are watching.
  const poll = async () => {
    if (polling || !viewers.size) return
    polling = true
    try { await inTurn(async () => {
      const rows = await positions()
      const next = signatures(rows)
      const screens = rows.filter(row => known.get(row.id) !== next.get(row.id))
      const removed = [...known.keys()].filter(id => !next.has(id))
      known = next
      if (screens.length || removed.length) broadcast({ type: 'positions', at: new Date(), screens, removed })
    }) } catch (error) { app.log.error({ err: error }, 'Live tracking poll failed') }
    finally { polling = false }
  }
  const check = async () => {
    if (checking) return
    checking = true
    try {
      await Promise.all([...viewers].map(async ([socket, viewer]) => {
        if (!viewer.answered) return socket.terminate()
        // A check that cannot be made counts as a refusal.
        const allowed = liveTrackingEnabled() && await mayWatch(viewer.userId, viewer.sessionId).catch(() => false)
        if (!allowed) return socket.close(4401, 'Session ended')
        viewer.answered = false
        socket.ping()
        send(socket, { type: 'alive', at: new Date() })
      }))
    } finally { checking = false }
  }
  const stopTimers = () => { clearInterval(pollTimer); clearInterval(checkTimer); pollTimer = checkTimer = undefined; known = new Map() }
  const leave = (socket: WebSocket) => { viewers.delete(socket); if (!viewers.size) stopTimers() }

  app.post('/api/admin/live-tracking/ticket', async (request, reply) => {
    assertEnabled()
    const auth = await requirePermission(request, 'device:read')
    if (!auth.sessionId) throw unauthorized()
    await prisma.idempotencyKey.deleteMany({ where: { scope: 'live-ticket', expiresAt: { lt: new Date() } } })
    return reply.header('cache-control', 'no-store').send(response(request, { ticket: await issueLiveTicket(auth.userId, auth.sessionId), protocol: LIVE_PROTOCOL, expiresInSeconds: TICKET_SECONDS }))
  })

  app.register(async scope => {
    await scope.register(websocket, { options: { maxPayload: 1024, handleProtocols: (protocols: Set<string>) => protocols.has(LIVE_PROTOCOL) ? LIVE_PROTOCOL : false } })
    const accepted = new WeakMap<object, Viewer>()
    // Outside /api/admin on purpose: everything there needs a bearer token, which a browser socket cannot send.
    scope.get('/api/live-tracking', {
      websocket: true,
      preValidation: async request => {
        assertEnabled()
        const origin = request.headers.origin
        if (!origin || !config.corsOrigins.includes(origin)) throw new ApiError('ORIGIN_REFUSED', 'Origin was not accepted', 403)
        const protocols = offered(request.headers['sec-websocket-protocol'])
        if (!protocols.includes(LIVE_PROTOCOL)) throw new ApiError('PROTOCOL_REQUIRED', 'Unsupported live tracking protocol', 400)
        if (viewers.size >= MAX_SOCKETS) throw new ApiError('LIVE_TRACKING_BUSY', 'Too many live viewers', 503)
        accepted.set(request, await redeemLiveTicket(protocols.find(value => value.startsWith(TICKET_PREFIX))?.slice(TICKET_PREFIX.length)))
      },
    }, (socket, request) => {
      const viewer = accepted.get(request)
      if (!viewer) return socket.close(4401, 'Session ended')
      // Handlers go on before anything asynchronous, so an early close is not missed.
      socket.on('close', () => leave(socket))
      socket.on('error', () => leave(socket))
      socket.on('pong', () => { viewer.answered = true })
      void inTurn(async () => {
        try {
          const rows = await positions()
          if (socket.readyState !== socket.OPEN) return
          send(socket, { type: 'snapshot', at: new Date(), screens: rows })
          if (!viewers.size) {
            known = signatures(rows)
            pollTimer = setInterval(() => void poll(), pollMs); pollTimer.unref()
            checkTimer = setInterval(() => void check(), checkMs); checkTimer.unref()
          }
          viewers.set(socket, viewer)
        } catch (error) { app.log.error({ err: error }, 'Live tracking snapshot failed'); socket.close(1011, 'Unavailable') }
      })
    })
    scope.addHook('onClose', async () => stopTimers())
  })
}
