import { Prisma, type PrismaClient } from '@prisma/client'
import { ApiError } from '../errors.js'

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
 * Reserve a password attempt before checking the password; call `succeeded` to give it back.
 * The tight limit is per account and address together, so guessing from one place does not lock
 * the account's owner out elsewhere. The wider ones stop distributed guessing and spraying.
 */
export async function loginAttempt(db: PrismaClient, account: string, ip: string | null) {
  const pair = `login:pair:${account}|${ip ?? '-'}`
  const limits: Array<[string, number]> = [...(ip ? [[`login:ip:${ip}`, 100] as [string, number]] : []), [pair, 5], [`login:account:${account}`, 30]]
  const taken: string[] = []
  for (const [key, limit] of limits) {
    if (!await takeToken(db, key, { limit, ...WINDOW })) {
      // A refused attempt never reached the password check, so it costs the other counters nothing.
      for (const earlier of taken) await returnToken(db, earlier)
      throw new ApiError('LOGIN_RATE_LIMITED', 'Too many sign-in attempts. Please try again later.', 429)
    }
    taken.push(key)
  }
  return {
    async succeeded() {
      await db.adminLoginAttempt.deleteMany({ where: { key: { in: [pair, `login:account:${account}`] } } })
      if (ip) await returnToken(db, `login:ip:${ip}`)
    },
  }
}
