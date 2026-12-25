// Operator procedure for approving an authenticator enrolment: the first Super
// Admin, or recovery when no other Super Admin can help. Needs server access.
// Usage: node dist/reset-admin-mfa.js admin@example.com
import { prisma } from './prisma.js'
import { resetAdminMfa } from './domain/admin-mfa.js'
import { requiresMfa } from './domain/admin-auth.js'

const email = process.argv[2]?.trim().toLowerCase()
if (!email) throw new Error('Usage: reset-admin-mfa <account email>')
const user = await prisma.user.findUnique({ where: { email }, select: { id: true, role: true, accountStatus: true } })
if (!user || !requiresMfa(user.role) || user.accountStatus !== 'ACTIVE') throw new Error('No active administrator or HR account with that email')
const { enrollmentCode, expiresAt } = await resetAdminMfa(user.id, { userId: null, role: 'OPERATOR_CLI' }, 'cli')
console.log(`All sessions for this account were revoked.\nOne-time enrolment code (expires ${expiresAt.toISOString()}): ${enrollmentCode}\nHand it to the account owner directly, not by email alongside anything password related.`)
await prisma.$disconnect()
