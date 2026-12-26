import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto'
import { config } from '../config.js'
import { prisma } from '../prisma.js'
import { ApiError } from '../errors.js'
import { base32Encode, createTotpSecret, verifyTotp } from './totp.js'
import { requiresMfa } from './admin-auth.js'

const challengeSeconds = 300
const challengeAttempts = 5
const accountAttempts = 5
const enrollmentSeconds = 24 * 60 * 60
/** Sensitive operations need an MFA check no older than this. */
export const mfaFreshMillis = 10 * 60_000

const digest = (value: string) => createHash('sha256').update(value).digest('hex')
const recoveryHash = (code: string) => digest(code.replace(/[\s-]/g, '').toUpperCase())
const rejected = () => new ApiError('MFA_REJECTED', 'That code was not accepted. Start sign-in again if it keeps failing.', 401)

function encryptionKey() {
  const configured = process.env.ADMIN_MFA_ENCRYPTION_KEY?.trim()
  if (process.env.NODE_ENV === 'production' && (!configured || configured.length < 32))
    throw new ApiError('MFA_NOT_CONFIGURED', 'Administrator sign-in is unavailable until MFA is configured.', 503)
  return createHash('sha256').update(configured || config.jwtSecret).digest()
}
function encrypt(value: string) {
  const iv = randomBytes(12), cipher = createCipheriv('aes-256-gcm', encryptionKey(), iv)
  const body = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()])
  return [iv, cipher.getAuthTag(), body].map((part) => part.toString('base64url')).join('.')
}
function decrypt(value: string) {
  const [iv, tag, body] = value.split('.').map((part) => Buffer.from(part, 'base64url'))
  const decipher = createDecipheriv('aes-256-gcm', encryptionKey(), iv!)
  decipher.setAuthTag(tag!)
  return Buffer.concat([decipher.update(body!), decipher.final()]).toString('utf8')
}

const audit = (userId: string, role: string, action: string, requestId: string) =>
  prisma.auditLog.create({ data: { actorId: userId, actorRole: role, action, entityType: 'User', entityId: userId, requestId } })

/** Counts before checking, so parallel guesses cannot slip under the limit. */
async function consumeAttempt(userId: string) {
  const key = `mfa:${userId}`
  await prisma.adminLoginAttempt.updateMany({
    where: { key, windowStartedAt: { lt: new Date(Date.now() - config.adminLoginWindowSeconds * 1000) } },
    data: { attempts: 0, windowStartedAt: new Date() },
  })
  const row = await prisma.adminLoginAttempt.upsert({ where: { key }, create: { key, attempts: 1 }, update: { attempts: { increment: 1 } } })
  if (row.attempts > accountAttempts)
    throw new ApiError('MFA_RATE_LIMITED', 'Too many verification attempts. Please try again later.', 429)
}
const clearAttempts = (userId: string) => prisma.adminLoginAttempt.deleteMany({ where: { key: `mfa:${userId}` } })

/** Called after the password was accepted. No session exists until the code is verified. */
export async function startMfaChallenge(user: { id: string }) {
  encryptionKey()
  const existing = await prisma.adminMfa.findUnique({ where: { userId: user.id } })
  const challengeToken = randomBytes(32).toString('base64url')
  await prisma.adminMfaChallenge.create({ data: { userId: user.id, tokenHash: digest(challengeToken), expiresAt: new Date(Date.now() + challengeSeconds * 1000) } })
  return existing?.enabledAt ? { mfaRequired: true, challengeToken } : { enrollmentRequired: true, challengeToken }
}

/** Charges one guess against the challenge and the account before anything is checked. */
async function openChallenge(challengeToken: string) {
  const challenge = await prisma.adminMfaChallenge.findUnique({ where: { tokenHash: digest(challengeToken) } })
  if (!challenge || challenge.consumedAt || challenge.expiresAt <= new Date()) throw rejected()
  const open = await prisma.adminMfaChallenge.updateMany({ where: { id: challenge.id, consumedAt: null, attempts: { lt: challengeAttempts } }, data: { attempts: { increment: 1 } } })
  if (!open.count) throw rejected()
  const user = await prisma.user.findUnique({ where: { id: challenge.userId }, select: { id: true, email: true, name: true, role: true, accountStatus: true } })
  if (!user || user.accountStatus !== 'ACTIVE' || !requiresMfa(user.role)) throw rejected()
  await consumeAttempt(user.id)
  return { challenge, user }
}

/**
 * The password alone never reveals an authenticator secret: whoever is enrolling
 * also needs a code issued by another Super Admin or by a server operator.
 */
export async function unlockEnrollment(challengeToken: string, enrollmentCode: string, requestId: string) {
  const { challenge, user } = await openChallenge(challengeToken)
  const existing = await prisma.adminMfa.findUnique({ where: { userId: user.id } })
  const secret = createTotpSecret()
  const claimed = existing?.enabledAt ? { count: 0 } : await prisma.adminMfaEnrollment.updateMany({
    where: { userId: user.id, codeHash: recoveryHash(enrollmentCode), expiresAt: { gt: new Date() } },
    data: { challengeHash: challenge.tokenHash },
  })
  if (!claimed.count) {
    await audit(user.id, user.role, 'ADMIN_MFA_FAILED', requestId)
    throw rejected()
  }
  const data = { secretCiphertext: encrypt(secret), lastUsedStep: null }
  await prisma.adminMfa.upsert({ where: { userId: user.id }, create: { userId: user.id, ...data }, update: data })
  await clearAttempts(user.id)
  const otpauthUri = `otpauth://totp/OORO%20Admin:${encodeURIComponent(user.email ?? user.id)}?secret=${secret}&issuer=OORO%20Admin`
  return { secret, otpauthUri }
}

/** Accepts a TOTP code once. Recovery codes are only offered to enrolled accounts. */
async function claimCode(userId: string, code: string, allowRecovery: boolean) {
  const mfa = await prisma.adminMfa.findUnique({ where: { userId } })
  if (!mfa) return null
  const step = verifyTotp(decrypt(mfa.secretCiphertext), code)
  if (step !== null) {
    const claimed = await prisma.adminMfa.updateMany({ where: { userId, OR: [{ lastUsedStep: null }, { lastUsedStep: { lt: step } }] }, data: { lastUsedStep: step } })
    return claimed.count === 1 ? { recovery: false, mfa } : null
  }
  if (!allowRecovery || !mfa.enabledAt) return null
  const claimed = await prisma.adminRecoveryCode.updateMany({ where: { userId, codeHash: recoveryHash(code), usedAt: null }, data: { usedAt: new Date() } })
  return claimed.count === 1 ? { recovery: true, mfa } : null
}

async function issueRecoveryCodes(userId: string) {
  const codes = Array.from({ length: 10 }, () => base32Encode(randomBytes(7)).slice(0, 10))
  await prisma.$transaction([
    prisma.adminRecoveryCode.deleteMany({ where: { userId } }),
    prisma.adminRecoveryCode.createMany({ data: codes.map((code) => ({ userId, codeHash: recoveryHash(code) })) }),
  ])
  return codes
}

export async function completeMfaChallenge(challengeToken: string, code: string, requestId: string) {
  const { challenge, user } = await openChallenge(challengeToken)
  const enrolled = await prisma.adminMfa.findUnique({ where: { userId: user.id }, select: { enabledAt: true } })
  // A pending secret is only usable by the sign-in that unlocked it.
  if (!enrolled?.enabledAt && !(await prisma.adminMfaEnrollment.findFirst({ where: { userId: user.id, challengeHash: challenge.tokenHash, expiresAt: { gt: new Date() } } }))) throw rejected()
  const used = await claimCode(user.id, code, true)
  if (!used) {
    await audit(user.id, user.role, 'ADMIN_MFA_FAILED', requestId)
    throw rejected()
  }
  const consumed = await prisma.adminMfaChallenge.updateMany({ where: { id: challenge.id, consumedAt: null }, data: { consumedAt: new Date() } })
  if (!consumed.count) throw rejected()
  await clearAttempts(user.id)
  let recoveryCodes: string[] | undefined
  if (!used.mfa.enabledAt) {
    await prisma.adminMfa.update({ where: { userId: user.id }, data: { enabledAt: new Date() } })
    await prisma.adminMfaEnrollment.deleteMany({ where: { userId: user.id } })
    recoveryCodes = await issueRecoveryCodes(user.id)
    await audit(user.id, user.role, 'ADMIN_MFA_ENROLLED', requestId)
  } else {
    await audit(user.id, user.role, used.recovery ? 'ADMIN_MFA_RECOVERY_USED' : 'ADMIN_MFA_VERIFIED', requestId)
  }
  return { user, recoveryCodes }
}

export async function stepUpMfa(userId: string, role: string, sessionId: string, code: string, requestId: string) {
  await consumeAttempt(userId)
  if (!(await claimCode(userId, code, false))) {
    await audit(userId, role, 'ADMIN_MFA_FAILED', requestId)
    throw rejected()
  }
  await clearAttempts(userId)
  await prisma.session.updateMany({ where: { id: sessionId, userId, revokedAt: null }, data: { mfaVerifiedAt: new Date() } })
  await audit(userId, role, 'ADMIN_MFA_STEP_UP', requestId)
}

/**
 * Removes the second factor and every session, then returns the one-time code the
 * account owner needs to enrol again. Also how a new administrator is approved.
 */
export async function resetAdminMfa(userId: string, actor: { userId: string | null; role: string }, requestId: string, reason?: string) {
  const enrollmentCode = base32Encode(randomBytes(10)).slice(0, 16)
  const expiresAt = new Date(Date.now() + enrollmentSeconds * 1000)
  await prisma.$transaction([
    prisma.adminMfa.deleteMany({ where: { userId } }),
    prisma.adminRecoveryCode.deleteMany({ where: { userId } }),
    prisma.adminMfaChallenge.deleteMany({ where: { userId } }),
    prisma.adminLoginAttempt.deleteMany({ where: { key: `mfa:${userId}` } }),
    prisma.session.updateMany({ where: { userId, revokedAt: null }, data: { revokedAt: new Date() } }),
    prisma.adminMfaEnrollment.deleteMany({ where: { userId } }),
    prisma.adminMfaEnrollment.create({ data: { userId, codeHash: recoveryHash(enrollmentCode), expiresAt } }),
    prisma.auditLog.create({ data: { actorId: actor.userId, actorRole: actor.role, action: 'ADMIN_MFA_RESET', entityType: 'User', entityId: userId, after: { enrollmentExpiresAt: expiresAt.toISOString(), ...(reason ? { reason } : {}) }, requestId } }),
  ])
  return { enrollmentCode, expiresAt }
}
