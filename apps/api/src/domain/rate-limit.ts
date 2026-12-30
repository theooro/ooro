import { Prisma, type PrismaClient } from '@prisma/client'
import { ApiError } from '../errors.js'
import { allocation } from './client-ip.js'

type Limit = { limit: number; windowSeconds: number; blockSeconds: number }

/**
 * Count one use of `key` and say whether it is within the limit. One statement, so the count is
 * exact however many processes are running.
 */
export async function takeToken(db: PrismaClient, key: string, { limit, windowSeconds, blockSeconds }: Limit) {
  const now = new Date()
  const windowStart = new Date(now.getTime() - windowSeconds * 1000)
  const blockedUntil = new Date(now.getTime() + blockSeconds * 1000)
  const blocked = Prisma.sql`t."blockedUntil" > ${now}`
  const expired = Prisma.sql`t."windowStartedAt" <= ${windowStart}`
  const [row] = await db.$queryRaw<Array<{ allowed: boolean }>>(Prisma.sql`
    INSERT INTO "AdminLoginAttempt" AS t (id, key, attempts, "windowStartedAt", "createdAt", "updatedAt")
    VALUES (gen_random_uuid(), ${key}, 1, ${now}, ${now}, ${now})
    ON CONFLICT (key) DO UPDATE SET
      attempts = CASE WHEN ${blocked} THEN t.attempts WHEN ${expired} THEN 1 ELSE t.attempts + 1 END,
      "windowStartedAt" = CASE WHEN ${expired} AND NOT COALESCE(${blocked}, false) THEN ${now} ELSE t."windowStartedAt" END,
      "blockedUntil" = CASE WHEN ${blocked} THEN t."blockedUntil" WHEN NOT ${expired} AND t.attempts >= ${limit} THEN ${blockedUntil}::timestamp ELSE NULL END,
      "updatedAt" = ${now}
    RETURNING ("blockedUntil" IS NULL) AS allowed`)
  return row!.allowed
}

export async function returnToken(db: PrismaClient, key: string) {
  await db.$executeRaw`UPDATE "AdminLoginAttempt" SET attempts = GREATEST(attempts - 1, 0) WHERE key = ${key}`
}

const WINDOW = { windowSeconds: 900, blockSeconds: 900 }

/**
 * Count one use against each limit, or none of them: a refused request costs the others nothing.
 * List the caller's own limits first, so a blocked caller cannot spend someone else's allowance.
 */
export async function takeAll(db: PrismaClient, limits: Array<Limit & { key: string }>) {
  const taken: string[] = []
  const release = async () => { for (const key of taken) await returnToken(db, key) }
  for (const { key, ...limit } of limits) {
    if (!await takeToken(db, key, limit)) { await release(); return null }
    taken.push(key)
  }
  return release
}

/**
 * Reserve a password attempt before checking the password; call `succeeded` to give it back.
 * The tight limit is per account and address together, so guessing from one place does not lock
 * the account's owner out elsewhere. The wider ones stop distributed guessing and spraying.
 * Without a trustworthy address only the account ceiling applies: a shared bucket would let a few
 * wrong guesses lock the owner out.
 */
export async function loginAttempt(db: PrismaClient, account: string, ip: string | null) {
  const pair = ip ? `login:pair:${account}|${ip}` : null
  const total = `login:account:${account}`
  const limits: Array<[string, number]> = [...(ip ? [[`login:ip:${ip}`, 100], [pair!, 5]] as Array<[string, number]> : []), [total, 100]]
  const release = await takeAll(db, limits.map(([key, limit]) => ({ key, limit, ...WINDOW })))
  if (!release) throw new ApiError('LOGIN_RATE_LIMITED', 'Too many sign-in attempts. Please try again later.', 429)
  return {
    async succeeded() {
      await db.adminLoginAttempt.deleteMany({ where: { key: { in: [...(pair ? [pair] : []), total] } } })
      if (ip) await returnToken(db, `login:ip:${ip}`)
    },
  }
}

/**
 * Ceilings per 15 minutes for endpoints anyone may call without signing in: far above real use, so
 * only floods reach them. `total` covers all addresses together and callers whose address is unknown.
 * `perAllocation` covers one IPv6 /48, so that rotating its /64 networks cannot reach `total`.
 */
const PUBLIC_LIMITS = {
  waitlist: { perAddress: 20, perAllocation: 100, total: 1000 },
  careers: { perAddress: 20, perAllocation: 60, total: 300 },
  'campaign-order': { perAddress: 20, perAllocation: 100, total: 500 },
  geocode: { perAddress: 200, perAllocation: 600, total: 2000 },
}

export async function allowPublicRequest(db: PrismaClient, name: keyof typeof PUBLIC_LIMITS, ip: string | null) {
  const { perAddress, perAllocation, total } = PUBLIC_LIMITS[name]
  const net = ip && allocation(ip)
  const limits = [
    ...(ip ? [{ key: `public:${name}:ip:${ip}`, limit: perAddress, ...WINDOW }] : []),
    ...(net ? [{ key: `public:${name}:net:${net}`, limit: perAllocation, ...WINDOW }] : []),
    { key: `public:${name}:all`, limit: total, ...WINDOW },
  ]
  return Boolean(await takeAll(db, limits))
}

/** One IPv6 /48's share of a daily code budget: a fifth. Empty for IPv4 and unknown addresses. */
export function codeBudgetShare(budget: 'otp' | 'email-otp', ip: string | null, dailyBudget: number): Array<[string, number, number]> {
  const net = ip && allocation(ip)
  return net ? [[`${budget}:net:${net}`, Math.max(1, Math.floor(dailyBudget / 5)), 86_400]] : []
}
