import type { Prisma } from '@prisma/client'
import { ApiError } from '../errors.js'
import { normalizeIndianPhone } from './phone.js'

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

/**
 * The one account that may manage other people's accounts. It is named by user ID
 * in server configuration, so no API call or role change can grant it. Unset or
 * malformed configuration means nobody is the owner.
 */
export function primaryOwnerId(): string | null {
  const value = process.env.OORO_PRIMARY_OWNER_USER_ID?.trim().toLowerCase()
  return value && uuid.test(value) ? value : null
}
export const isPrimaryOwner = (userId: string) => userId === primaryOwnerId()

/** A message for the startup log when nobody can manage accounts, else null. */
export async function ownerConfigProblem(db: Prisma.TransactionClient): Promise<string | null> {
  const id = primaryOwnerId()
  if (!id) return 'OORO_PRIMARY_OWNER_USER_ID is unset or not a user ID: nobody can manage accounts.'
  const owner = await db.user.findUnique({ where: { id }, select: { role: true, accountStatus: true } })
  return owner?.role === 'SUPER_ADMIN' && owner.accountStatus === 'ACTIVE' ? null : 'OORO_PRIMARY_OWNER_USER_ID does not name an active Super Admin: nobody can manage accounts.'
}

export const ownerOnly = () => new ApiError('OWNER_ONLY', 'Only the primary account owner can manage accounts.', 403)

export type AccountSummary = { id: string; name: string | null; email: string | null; phone: string | null; role: string; accountStatus: string }
export const summaryFields = { id: true, name: true, email: true, phone: true, role: true, accountStatus: true } as const

/**
 * Accounts already holding an email or mobile number. Older rows were stored as
 * typed, so both sides are normalised before comparing.
 */
export async function findAccountConflicts(
  db: Prisma.TransactionClient,
  input: { email?: string | null; phone?: string | null; excludeId?: string },
): Promise<AccountSummary[]> {
  const email = input.email?.trim().toLowerCase() || null
  const phone = input.phone ? normalizeIndianPhone(input.phone) : null
  const ids = new Set<string>()
  if (email) {
    const rows = await db.$queryRaw<{ id: string }[]>`SELECT id FROM "User" WHERE lower(btrim(email)) = ${email}`
    rows.forEach((row) => ids.add(row.id))
  }
  if (phone) {
    const rows = await db.$queryRaw<{ id: string; phone: string }[]>`
      SELECT id, phone FROM "User" WHERE right(regexp_replace(phone, '[^0-9]', '', 'g'), 10) = ${phone.slice(3)}`
    rows.filter((row) => normalizeIndianPhone(row.phone) === phone).forEach((row) => ids.add(row.id))
  }
  if (input.excludeId) ids.delete(input.excludeId)
  return ids.size ? db.user.findMany({ where: { id: { in: [...ids] } }, select: summaryFields }) : []
}
