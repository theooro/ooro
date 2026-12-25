import assert from 'node:assert/strict'
import { subscribe } from 'node:diagnostics_channel'
import { request as httpRequest } from 'node:http'
import type { AddressInfo } from 'node:net'
import test from 'node:test'
import { randomUUID } from 'node:crypto'
import type { FastifyInstance } from 'fastify'

const enabled = process.env.OORO_ADMIN_AUTH_INTEGRATION_TESTS === 'true' && /ooro_(test|map)/.test(process.env.DATABASE_URL ?? '')

// Hooks must be attached before server.ts registers its routes, so that the list
// of routes under test is the server's own and a new route is covered unasked.
const routes: Array<{ method: string; url: string }> = []
subscribe('fastify.initialization', (message) => {
  const { fastify } = message as { fastify: FastifyInstance }
  fastify.addHook('onRoute', (route) => { for (const method of [route.method].flat()) routes.push({ method, url: route.url }) })
  fastify.addHook('onSend', async (request, reply) => { reply.header('x-matched-route', request.routeOptions.url ?? '') })
})
const { app } = await import('./server.js')
const { prisma } = await import('./prisma.js')
const { issueTokens } = await import('./http.js')

const encodeChar = (char: string) => `%${char.charCodeAt(0).toString(16).toUpperCase().padStart(2, '0')}`
const encodeFirst = (text: string) => text && encodeChar(text[0]!) + text.slice(1)
const encodeAll = (text: string) => [...text].map(encodeChar).join('')

/** Spellings of one path that a router, a proxy or a hand-written check could read differently. */
function variants(path: string) {
  const parts = path.slice(1).split('/')
  const join = (items: string[]) => `/${items.join('/')}`
  const each = (change: (part: string) => string) => parts.map((_, index) => join(parts.map((part, at) => at === index ? change(part) : part)))
  const boundary = (separator: string) => parts.slice(1).map((_, index) => `${join(parts.slice(0, index + 1))}${separator}${join(parts.slice(index + 1)).slice(1)}`)
  const last = parts.at(-1)!
  return [...new Set([
    path,
    ...each(encodeFirst), ...each(encodeAll), join(parts.map(encodeFirst)), join(parts.map(encodeAll)),
    ...each((part) => part.toUpperCase()), path.toUpperCase(),
    ...boundary('//'), `/${path}`, `${path}//`, `${path}/`, `${path}%2F`,
    ...boundary('%2F'), ...boundary('%2f'), ...boundary('%252F'), ...boundary('\\'), ...boundary('%5C'),
    ...each((part) => `${part};x=1`), `${path};jsessionid=1`, `${path}%3Bx=1`,
    `/api/.${path.slice(4)}`, `/api/x/..${path.slice(4)}`, `/api/health/../..${path}`, `/api/%2e%2e${path}`, `${path}/.`, `${path}/x/..`,
    `${path}?x=1`, `${path}?next=/api/health`, `${path}#x`, `${path}%3Fx=1`, `${path}%23`, `${path}%00`, `${path}%20`,
    `${path}/x`, `${path}/${encodeAll(last)}`,
  ])]
}

test('no spelling of a protected path gets round its permission check', { skip: !enabled, timeout: 600_000 }, async (t) => {
  const suffix = randomUUID()
  const userIds: string[] = []
  const account = async (role: string, session: { mfaVerifiedAt?: Date | null; revokedAt?: Date; expiresAt?: Date } = {}) => {
    const id = `${suffix}-${userIds.length}`
    const user = await prisma.user.create({ data: { phone: `enc-${id}`, email: `enc-${id}@example.test`, role: role as 'SUPPORT', accountStatus: 'ACTIVE' } })
    userIds.push(user.id)
    const { accessToken } = await issueTokens(user.id, role, undefined, { mfaVerifiedAt: new Date() })
    if (Object.keys(session).length) await prisma.session.updateMany({ where: { userId: user.id }, data: session })
    return accessToken
  }
  app.log.level = 'silent'
  await app.listen({ port: 0, host: '127.0.0.1' })
  const { port } = app.server.address() as AddressInfo
  // A real socket: app.inject would normalise dot segments before the server saw them.
  const send = (method: string, path: string, token?: string) => new Promise<{ status: number; route: string; code?: string; body: string }>((resolve, reject) => {
    const write = !['GET', 'HEAD'].includes(method)
    const req = httpRequest({ host: '127.0.0.1', port, method, path, headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(write ? { 'content-type': 'application/json', 'content-length': '2' } : {}) } }, (res) => {
      let body = ''
      res.on('data', (chunk) => { body += chunk })
      res.on('end', () => {
        let code: string | undefined
        try { code = JSON.parse(body).error?.code } catch { /* HEAD or non-JSON */ }
        resolve({ status: res.statusCode!, route: String(res.headers['x-matched-route'] ?? ''), code, body })
      })
    })
    req.on('error', reject)
    req.end(write ? '{}' : undefined)
  })
  const concrete = (url: string) => url.replace(/:[A-Za-z]+/g, randomUUID()).replace(/\*/g, 'x')
  const key = (method: string, url: string) => `${method === 'HEAD' ? 'GET' : method} ${url}`

  const leaks: string[] = []
  /**
   * For every route that refuses this caller when spelled plainly, no other
   * spelling may reach its handler. `denied` collects those routes.
   */
  async function sweep(label: string, token: string | undefined, targets: Array<{ method: string; url: string }>, expected?: number[]) {
    const denied = new Map<string, number>()
    for (const { method, url } of targets) {
      const plain = await send(method, concrete(url), token)
      if (plain.status === 401 || plain.status === 403) denied.set(key(method, url), plain.status)
      else if (expected) leaks.push(`${label} ${method} ${url} -> ${plain.status}, expected ${expected.join('/')}`)
    }
    for (const { method, url } of targets) {
      if (!denied.has(key(method, url))) continue
      const spellings = variants(concrete(url))
      for (let from = 0; from < spellings.length; from += 8) {
        await Promise.all(spellings.slice(from, from + 8).map(async (path) => {
          for (const verb of method === 'GET' ? ['GET', 'HEAD'] : [method]) {
            const reply = await send(verb, path, token)
            const reached = denied.has(key(verb, reply.route))
            // Unmatched paths must simply fail; a matched protected route must still refuse.
            const refused = [401, 403].includes(reply.status) || (!reached && reply.status >= 400 && reply.status < 500)
            const harmless = !reached && reply.route !== '' && reply.status < 500 && !denied.has(key(verb, url))
            if (!refused && !harmless) leaks.push(`${label} ${verb} ${path} -> ${reply.status} (${reply.route || 'no route'})`)
          }
        }))
      }
    }
    return denied
  }

  try {
    await app.ready()
    const admin = routes.filter((route) => route.url.startsWith('/api/admin/') && !['HEAD', 'OPTIONS'].includes(route.method))
    const reads = admin.filter((route) => route.method === 'GET')
    const writes = admin.filter((route) => route.method !== 'GET')
    assert.ok(reads.length >= 40 && writes.length >= 60, `route discovery found ${reads.length} reads, ${writes.length} writes`)

    await t.test('anonymous and driver callers, every admin route', async () => {
      await sweep('anonymous', undefined, admin, [401])
      await sweep('DRIVER', await account('DRIVER'), admin, [403])
      await sweep('HR', await account('HR'), admin, [403])
    })

    await t.test('admin roles on the reads their role does not allow', async () => {
      const fleet = ['drivers', 'vehicles', 'displays', 'displays/live-map', 'displays/:displayId/live-state', 'displays/:displayId/location-history', 'displays/:displayId/manifest-debug', 'rides', 'verifications', 'fraud']
      const mustDeny: Record<string, string[]> = {
        SUPPORT: [...fleet, 'orders', 'orders/:orderNumber'],
        FINANCE: [...fleet, 'proof-of-play'],
        OPERATIONS: ['orders', 'orders/:orderNumber', 'users'],
        ADMIN: ['users'],
      }
      for (const [role, paths] of Object.entries(mustDeny)) {
        const denied = await sweep(role, await account(role), reads)
        for (const path of paths) {
          const pattern = new RegExp(`^GET /api/admin/${path.replace(/:[A-Za-z]+/g, ':[A-Za-z]+')}$`)
          assert.ok([...denied.keys()].some((entry) => pattern.test(entry)), `${role} must be refused ${path}`)
        }
      }
    })

    await t.test('revoked, expired and non-MFA sessions, every admin route', async () => {
      const broken = { revoked: { revokedAt: new Date() }, expired: { expiresAt: new Date(Date.now() - 1) }, 'no-mfa': { mfaVerifiedAt: null } }
      for (const [name, session] of Object.entries(broken)) await sweep(name, await account('SUPER_ADMIN', session), admin, [401])
    })

    await t.test('the step-up check holds for every spelling of a sensitive write', async () => {
      const token = await account('SUPER_ADMIN', { mfaVerifiedAt: new Date(Date.now() - 60 * 60_000) })
      // One per branch of the sensitive route pattern; admin-mfa.integration.test.ts classifies them all.
      const sensitive = [
        'POST /api/admin/users/invitations', 'POST /api/admin/hiring/hr-access/:userId', 'DELETE /api/admin/displays/:displayId',
        'POST /api/admin/deviceos/displays/:displayId/enrollment-code', 'POST /api/admin/drivers/:driverId/approval', 'POST /api/admin/documents/cleanup',
        'POST /api/admin/network', 'POST /api/admin/v1/radius', 'POST /api/admin/partners', 'POST /api/admin/layout-studio/:layoutId/publish',
        'POST /api/displays/pairing-code', 'POST /api/displays/:displayId/recovery-code/rotate',
      ].map((entry) => { const [method, url] = entry.split(' '); return { method: method!, url: url! } })
      for (const { method, url } of sensitive) assert.equal((await send(method, concrete(url), token)).code, 'MFA_REAUTH_REQUIRED', `${method} ${url}`)
      await sweep('stale-mfa', token, sensitive, [403])
    })

    await t.test('partner runtime routes without a partner token', async () => {
      const partner = routes.filter((route) => route.url.startsWith('/partner/v1/') && !['HEAD', 'OPTIONS'].includes(route.method))
      assert.ok(partner.length >= 8)
      await sweep('no-partner-token', undefined, partner, [401])
      await sweep('admin-token', await account('SUPER_ADMIN'), partner, [401])
    })

    assert.deepEqual(leaks.slice(0, 40), [], `${leaks.length} spellings were not refused`)
  } finally {
    await prisma.user.deleteMany({ where: { id: { in: userIds } } })
    await app.close()
    await prisma.$disconnect()
  }
})
