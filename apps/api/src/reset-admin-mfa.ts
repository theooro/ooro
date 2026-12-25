// Operator recovery when no other Super Admin can reset MFA. Needs database access.
// Usage: node dist/reset-admin-mfa.js admin@example.com
import { prisma } from './prisma.js'
import { resetAdminMfa } from './domain/admin-mfa.js'
import { isAdminRole } from './domain/admin-auth.js'

const email = process.argv[2]?.trim().toLowerCase()
if (!email) throw new Error('Usage: reset-admin-mfa <administrator email>')
const user = await prisma.user.findUnique({ where: { email }, select: { id: true, role: true } })
if (!user || !isAdminRole(user.role)) throw new Error('No administrator with that email')
await resetAdminMfa(user.id, { userId: null, role: 'OPERATOR_CLI' }, 'cli')
console.log('MFA reset. All sessions were revoked; the administrator enrols at next sign-in.')
await prisma.$disconnect()
