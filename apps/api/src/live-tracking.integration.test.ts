import assert from 'node:assert/strict'
import test from 'node:test'
import { randomUUID } from 'node:crypto'
import type { AddressInfo } from 'node:net'
import { WebSocket } from 'ws'
import { app } from './server.js'
import { prisma } from './prisma.js'
import { issueTokens } from './http.js'

const enabled = process.env.OORO_ADMIN_AUTH_INTEGRATION_TESTS === 'true' && /@127\.0\.0\.1:\d+\/ooro_test/.test(process.env.DATABASE_URL ?? '')
const origin = 'http://localhost:3000'
type Message = { type: string; screens?: Array<{ id: string; lastLatitude: number | null }>; removed?: string[] }

test('live tracking admits one socket per ticket, streams changes and ends with the session', { skip: !enabled, timeout: 50_000 }, async () => {
  process.env.OORO_LIVE_TRACKING_ENABLED = 'true'
  const suffix = randomUUID()
  const users: string[] = []
  const signIn = async (role: 'OPERATIONS' | 'FINANCE') => {
    const user = await prisma.user.create({ data: { phone: `live-${role}-${suffix}`, email: `live-${role}-${suffix}@example.test`, role, accountStatus: 'ACTIVE' } })
    users.push(user.id)
    return { user, token: (await issueTokens(user.id, role, undefined, { mfaVerifiedAt: new Date() })).accessToken }
  }
  const ops = await signIn('OPERATIONS'), finance = await signIn('FINANCE')
  const screen = await prisma.display.create({ data: { deviceId: `live-${suffix}`, name: 'Synthetic live', lastLatitude: 12.9, lastLongitude: 77.5, lastLocationAt: new Date() } })
  await app.listen({ port: 0, host: '127.0.0.1' })
  const url = `ws://127.0.0.1:${(app.server.address() as AddressInfo).port}/api/live-tracking`
  const ask = (token: string) => app.inject({ method: 'POST', url: '/api/admin/live-tracking/ticket', headers: { authorization: `Bearer ${token}` } })
  const ticket = async () => { const reply = await ask(ops.token); assert.equal(reply.statusCode, 200, reply.body); return reply.json().data.ticket as string }
  const refused = (protocols: string[], from = origin) => new Promise<number>((resolve, reject) => {
    const socket = new WebSocket(url, protocols, { origin: from })
    socket.on('unexpected-response', (_, reply) => { resolve(reply.statusCode!); socket.terminate() })
    socket.on('open', () => { socket.terminate(); reject(new Error('socket was accepted')) })
    socket.on('error', () => undefined)
  })
  const sockets: WebSocket[] = []
  const open = (value: string) => {
    const socket = new WebSocket(url, ['ooro-live-v1', `ticket.${value}`], { origin })
    socket.on('error', () => undefined)
    sockets.push(socket)
    const inbox: Message[] = []
    let wake = () => {}
    socket.on('message', data => { inbox.push(JSON.parse(String(data))); wake() })
    const closed = new Promise<number>(resolve => socket.on('close', resolve))
    const until = async (match: (message: Message) => boolean) => {
      for (;;) {
        const found = inbox.find(match)
        if (found) return found
        if (socket.readyState === WebSocket.CLOSED) throw new Error('socket closed before the expected message')
        await Promise.race([new Promise<void>(resolve => { wake = resolve }), closed])
      }
    }
    return { socket, closed, until }
  }
  try {
    process.env.OORO_LIVE_TRACKING_ENABLED = 'false'
    assert.equal((await ask(ops.token)).statusCode, 404, 'off unless switched on')
    process.env.OORO_LIVE_TRACKING_ENABLED = 'true'
    assert.equal((await ask(finance.token)).statusCode, 403)
    const used = await ticket()
    assert.equal((await app.inject({ url: '/api/admin/displays/live-map', headers: { authorization: `Bearer ${used}` } })).statusCode, 401, 'a ticket is not an access token')
    assert.equal(await refused(['ooro-live-v1']), 401)
    assert.equal(await refused(['ooro-live-v1', `ticket.${ops.token}`]), 401, 'an access token is not a ticket')
    assert.equal(await refused(['ooro-live-v1', `ticket.${await ticket()}`], 'https://attacker.example'), 403)

    const live = open(used)
    const snapshot = await live.until(message => message.type === 'snapshot')
    assert.equal(live.socket.protocol, 'ooro-live-v1', 'the ticket is not echoed back')
    assert.equal(snapshot.screens!.find(row => row.id === screen.id)?.lastLatitude, 12.9)
    assert.equal(JSON.stringify(snapshot).includes('deviceTokenHash'), false)
    assert.equal(await refused(['ooro-live-v1', `ticket.${used}`]), 401, 'a ticket opens one socket')

    await prisma.display.update({ where: { id: screen.id }, data: { lastLatitude: 12.95 } })
    const change = await live.until(message => message.type === 'positions' && !!message.screens?.some(row => row.id === screen.id))
    assert.equal(change.screens!.find(row => row.id === screen.id)?.lastLatitude, 12.95)
    await prisma.display.update({ where: { id: screen.id }, data: { state: 'DELETED' } })
    await live.until(message => message.type === 'positions' && !!message.removed?.includes(screen.id))

    const pending = await ticket()
    await prisma.session.updateMany({ where: { userId: ops.user.id }, data: { revokedAt: new Date() } })
    assert.equal(await refused(['ooro-live-v1', `ticket.${pending}`]), 401, 'a ticket dies with its session')
    assert.equal(await live.closed, 4401, 'an open socket ends when its session does')
  } finally {
    delete process.env.OORO_LIVE_TRACKING_ENABLED
    for (const socket of sockets) socket.terminate()
    await prisma.display.delete({ where: { id: screen.id } })
    await prisma.user.deleteMany({ where: { id: { in: users } } })
    await app.close()
  }
})
