import type { PrismaClient } from '@prisma/client'
import { normalizeIndianPhone } from './phone.js'

/**
 * Countries new phone sign-ins are accepted from, as dialling codes: OORO_PHONE_COUNTRIES=+91,+971.
 * India also accepts the local spellings; other countries need the full international form.
 */
export function supportedPhone(input: string, countries = process.env.OORO_PHONE_COUNTRIES ?? '+91'): string | null {
  const allowed = countries.split(',').map(code => code.trim()).filter(code => /^\+\d{1,4}$/.test(code))
  const international = input.replace(/[\s\-()]/g, '')
  if (/^\+\d{8,15}$/.test(international) && !international.startsWith('+91')) return allowed.some(code => international.startsWith(code)) ? international : null
  return allowed.includes('+91') ? normalizeIndianPhone(input) : null
}

/** Every stored spelling of this number on a driver account, so older records are still found. */
export async function storedDriverPhones(db: PrismaClient, input: string, ownersOnly = false): Promise<string[]> {
  const indian = normalizeIndianPhone(input)
  const local = indian?.slice(3)
  const digits = local ? [local, `0${local}`, `91${local}`, `091${local}`, `0091${local}`] : [input.replace(/\D/g, '')]
  if (digits.some(value => value.length < 7)) return []
  const rows = await db.$queryRaw<Array<{ phone: string }>>`SELECT u.phone FROM "User" u WHERE u.role = 'DRIVER' AND regexp_replace(u.phone, '[^0-9]', '', 'g') = ANY(${digits})
    AND (NOT ${ownersOnly} OR u."phoneVerifiedAt" IS NOT NULL OR (u."passwordHash" IS NULL AND u."emailVerifiedAt" IS NULL AND NOT EXISTS (SELECT 1 FROM "DriverAuthIdentity" i WHERE i."userId" = u.id)))
    ORDER BY u."phoneVerifiedAt" DESC NULLS LAST`
  return rows.map(row => row.phone)
}
