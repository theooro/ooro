import { createHash, randomBytes } from 'node:crypto'
import { totpCode } from '../domain/totp.js'
import { app } from '../server.js'
import { prisma } from '../prisma.js'

/** Password sign-in followed by an operator-approved first enrolment; returns the response that carries the session. */
export async function signInWithEnrollment(email: string | null, password: string, path = '/api/auth/admin/login') {
  const first = await app.inject({ method: 'POST', url: path, payload: { email, password } })
  if (first.statusCode !== 200) return first
  const user = await prisma.user.findUniqueOrThrow({ where: { email: email!.trim().toLowerCase() }, select: { id: true } })
  // Written directly: resetAdminMfa would discard this sign-in, and a second one counts against the login limit.
  const enrollmentCode = randomBytes(8).toString('hex').toUpperCase()
  const grant = { codeHash: createHash('sha256').update(enrollmentCode).digest('hex'), expiresAt: new Date(Date.now() + 60_000) }
  await prisma.adminMfaEnrollment.upsert({ where: { userId: user.id }, create: { userId: user.id, ...grant }, update: grant })
  const { challengeToken } = first.json().data
  const { secret } = (await app.inject({ method: 'POST', url: '/api/auth/admin/mfa/enroll', payload: { challengeToken, enrollmentCode } })).json().data
  return app.inject({ method: 'POST', url: '/api/auth/admin/mfa/verify', payload: { challengeToken, code: totpCode(secret, Math.floor(Date.now() / 30_000)) } })
}
