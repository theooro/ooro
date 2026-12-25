import type { FastifyRequest } from 'fastify'
import { jwtVerify, SignJWT } from 'jose'
import { createHash, randomBytes } from 'node:crypto'
import { config } from './config.js'
import { prisma } from './prisma.js'
import { ApiError, forbidden, unauthorized } from './errors.js'

const secret = new TextEncoder().encode(config.jwtSecret)
export type AuthContext = { userId: string; role: string; driverId?: string; displayId?: string }

export const hashSecret = (value: string) => createHash('sha256').update(value).digest('hex')
export const randomSecret = (bytes = 32) => randomBytes(bytes).toString('hex')

const adminRoles = ['ADMIN', 'SUPER_ADMIN', 'OPERATIONS', 'SUPPORT', 'FINANCE']
const mfaFreshMillis = 10 * 60_000

/** Administrator tokens come from the main API and are honoured only while their MFA session lives. */
export async function authenticate(request: FastifyRequest): Promise<AuthContext & { mfaVerifiedAt?: Date }> {
  const token = request.headers.authorization?.replace(/^Bearer\s+/i, '')
  if (!token) throw unauthorized()
  try {
    const { payload } = await jwtVerify(token, secret, { algorithms: ['HS256'] })
    if (!payload.sub) throw unauthorized()
    const auth = { userId: String(payload.sub), role: String(payload.role ?? 'DRIVER'), driverId: payload.driverId ? String(payload.driverId) : undefined }
    const privileged = adminRoles.includes(auth.role) || auth.role === 'HR'
    // Every token that names a session dies with it, whatever the role.
    if (!privileged && typeof payload.sid !== 'string') return auth
    const session = typeof payload.sid === 'string'
      ? await prisma.session.findFirst({ where: { id: payload.sid, userId: auth.userId, revokedAt: null, expiresAt: { gt: new Date() } }, select: { mfaVerifiedAt: true } })
      : null
    if (!session) throw unauthorized('Session has expired')
    if (!privileged) return auth
    if (!session.mfaVerifiedAt) throw unauthorized('Administrator session has expired')
    return { ...auth, mfaVerifiedAt: session.mfaVerifiedAt }
  } catch { throw unauthorized('Invalid or expired access token') }
}

async function verifyCurrentUser(request: FastifyRequest, auth: AuthContext & { mfaVerifiedAt?: Date }) {
  const user = await prisma.user.findUnique({ where: { id: auth.userId }, select: { role: true, accountStatus: true } })
  if (!user || user.accountStatus !== 'ACTIVE' || user.role !== auth.role) throw forbidden('Account access has changed')
  // Everything this service changes reaches physical screens, so writes need a recent code.
  if (auth.mfaVerifiedAt && request.method !== 'GET' && request.method !== 'HEAD' && Date.now() - auth.mfaVerifiedAt.getTime() > mfaFreshMillis) {
    throw new ApiError('MFA_REAUTH_REQUIRED', 'Enter your authentication code to continue', 403)
  }
  return auth
}
export async function requireAuth(request: FastifyRequest) {
  const auth = await authenticate(request)
  return adminRoles.includes(auth.role) ? verifyCurrentUser(request, auth) : auth
}
export async function requireRoles(request: FastifyRequest, roles: string[]) {
  const auth = await authenticate(request)
  if (!roles.includes(auth.role)) throw forbidden()
  return verifyCurrentUser(request, auth)
}

export async function authenticateDisplay(request: FastifyRequest) {
  const token = request.headers.authorization?.replace(/^Bearer\s+/i, '')
  if (!token) throw unauthorized('Device authentication required')
  const display = await prisma.display.findFirst({ where: { deviceTokenHash: hashSecret(token) } })
  if (!display) throw unauthorized('Invalid device credentials')
  return display
}

export async function authenticateDeviceOs(request: FastifyRequest) {
  const token = request.headers.authorization?.replace(/^Bearer\s+/i, '')
  if (!token) throw unauthorized('DeviceOS authentication required')
  const credential = await prisma.deviceCredential.findFirst({
    where: {
      tokenHash: hashSecret(token),
      revokedAt: null,
      OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }],
      managedDevice: { revokedAt: null, enrollmentStatus: { not: 'REVOKED' } },
    },
    include: { managedDevice: { include: { display: true } } },
  })
  if (!credential) throw unauthorized('Invalid, expired, or revoked DeviceOS credentials')
  await prisma.deviceCredential.update({ where: { id: credential.id }, data: { lastUsedAt: new Date() } })
  return credential.managedDevice
}

export const response = (request: FastifyRequest, data: unknown) => ({ data, error: null, requestId: request.id })
