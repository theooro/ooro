import type { Prisma } from '@prisma/client'
import { ApiError } from '../errors.js'

type Kind = 'phone' | 'email'
export const holderInclude = { driver: { include: { _count: { select: { vehicles: true, documents: true, rides: true } } } }, authIdentities: true } satisfies Prisma.UserInclude
type Holder = Prisma.UserGetPayload<{ include: typeof holderInclude }>

/** Whether this account's holder has shown that the contact is theirs. */
export const proven = (user: Holder, kind: Kind) => Boolean(kind === 'phone' ? user.phoneVerifiedAt : user.emailVerifiedAt) || user.authIdentities.some(identity => identity.subject === user[kind])
/** Whether the account can be signed into without this contact. */
const hasOtherWayIn = (user: Holder, kind: Kind) => user.authIdentities.length > 0 || Boolean(user.passwordHash) || Boolean(kind === 'phone' ? user.emailVerifiedAt : user.phoneVerifiedAt)
/** Nothing a person would miss: safe to take an unproven contact off it. */
const unused = (user: Holder) => user.role === 'DRIVER' && user.accountStatus === 'PENDING' && !Object.values(user.driver?._count ?? {}).some(Boolean)

/** An account that merely typed this contact in, and can lose it without losing anything. */
export const squats = (user: Holder, kind: Kind) => !proven(user, kind) && hasOtherWayIn(user, kind) && unused(user)

export async function release(tx: Prisma.TransactionClient, user: Holder, kind: Kind) {
  await tx.user.update({ where: { id: user.id }, data: { [kind]: null } })
  await tx.auditLog.create({ data: { actorId: user.id, actorRole: user.role, action: 'UNVERIFIED_CONTACT_RELEASED', entityType: 'User', entityId: user.id, after: { kind } } })
}

/**
 * The account that should be signed in by someone who has just proved this contact, or null to
 * create one. `values` lists the spellings on record, the canonical one first.
 *
 * A contact typed into a profile proves nothing: it is taken off unused accounts that only typed
 * it. An account with real records is never split or changed here; its holder is told how to sign in.
 */
export async function accountForVerifiedContact(tx: Prisma.TransactionClient, kind: Kind, values: string[]) {
  const holders = await tx.user.findMany({ where: { [kind]: { in: values } }, include: holderInclude })
  holders.sort((a, b) => values.indexOf(a[kind]!) - values.indexOf(b[kind]!))
  // Staff and other accounts keep what they have; the caller refuses them.
  const staff = holders.find(user => user.role !== 'DRIVER')
  if (staff) return staff
  const owner = holders.find(user => proven(user, kind)) ?? holders.find(user => !hasOtherWayIn(user, kind))
  for (const other of holders) if (other !== owner && squats(other, kind)) await release(tx, other, kind)
  if (owner) {
    // Whoever was signed in before this first proof may not be the owner.
    if (!proven(owner, kind)) await tx.session.updateMany({ where: { userId: owner.id, revokedAt: null }, data: { revokedAt: new Date() } })
    return owner
  }
  if (holders.some(user => !squats(user, kind))) throw new ApiError('SIGN_IN_ANOTHER_WAY', `This ${kind === 'phone' ? 'number' : 'e-mail address'} is on an account that signs in differently. Use that method, then verify it in your profile, or contact OORO support.`, 409)
  return null
}
