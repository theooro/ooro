import type { Prisma } from '@prisma/client'

/**
 * A phone or e-mail typed into a profile proves nothing. When its real owner then signs in with a
 * code, an account that has some other way in merely typed it: take it off that account. An account
 * with no other way in (created by staff, or from before verification was recorded) is the owner's.
 */
export async function accountForVerifiedContact(tx: Prisma.TransactionClient, kind: 'phone' | 'email', values: string[]) {
  const user = await tx.user.findFirst({ where: { [kind]: { in: values } }, include: { driver: true, authIdentities: true } })
  if (!user) return null
  const [contact, verifiedAt] = kind === 'phone' ? [user.phone!, user.phoneVerifiedAt] : [user.email!, user.emailVerifiedAt]
  if (verifiedAt || user.authIdentities.some(identity => identity.subject === contact)) return user
  const otherWayIn = user.authIdentities.length > 0 || user.passwordHash || (kind === 'phone' ? user.emailVerifiedAt : user.phoneVerifiedAt)
  if (!otherWayIn) {
    // Whoever was signed in before this proof may not be the owner.
    await tx.session.updateMany({ where: { userId: user.id, revokedAt: null }, data: { revokedAt: new Date() } })
    return user
  }
  await tx.user.update({ where: { id: user.id }, data: { [kind]: null } })
  await tx.auditLog.create({ data: { actorId: user.id, actorRole: user.role, action: 'UNVERIFIED_CONTACT_RELEASED', entityType: 'User', entityId: user.id, after: { kind } } })
  return null
}
