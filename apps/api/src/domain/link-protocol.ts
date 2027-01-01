/**
 * OORO Link wire format. The protocol is specified in docs/ARCHITECTURE.md, "OORO Link".
 * Grants, messages and receipts are JWS compact serialisations (ES256); payloads are sealed to the
 * backend as JWE compact serialisations (ECDH-ES, A256GCM). The signed bytes are exactly the
 * ASCII of `base64url(header).base64url(payload)`, so neither side canonicalises JSON.
 */
import { createHash, createPrivateKey, createPublicKey, type KeyObject } from 'node:crypto'
import { CompactEncrypt, CompactSign, calculateJwkThumbprint, compactDecrypt, compactVerify, type JWK } from 'jose'
import { z } from 'zod'

export const LINK_TYP = {
  grant: 'ooro-link-grant+jws',
  message: 'ooro-link-msg+jws',
  receipt: 'ooro-link-receipt+jws',
  key: 'ooro-link-key+jws',
  sealed: 'ooro-link-sealed+jwe',
  peerSealed: 'ooro-link-peer+jwe',
} as const

/** The closed list of message types. Anything else, including documents, media and money, is refused. */
export const LINK_MESSAGE_TYPES = ['HEARTBEAT', 'PULSE_BATCH', 'DRIVER_LOCATION'] as const
export type LinkMessageType = (typeof LINK_MESSAGE_TYPES)[number]

export const LINK_LIMITS = {
  grantSeconds: 3600,
  /** Cached identity grants are long-lived; sensitive driver positioning is separately leased. */
  locationAuthorizationSeconds: 20,
  clockSkewMs: 5 * 60_000,
  maxEventBytes: 32 * 1024,
  maxBatch: 20,
  maxQueueBytes: 1024 * 1024,
  maxGrantMessages: 1000,
  maxGrantBytes: 4 * 1024 * 1024,
  requestsPerMinute: 60,
} as const

const uuid = z.string().uuid()
const count = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER)

export const envelopeSchema = z.object({
  v: z.literal(1),
  eid: uuid,
  typ: z.string().min(1).max(40),
  obs: count,
  exp: count,
  seq: count,
  boot: uuid,
  gid: uuid.nullable(),
  locationExp: count.optional(),
  sealed: z.string().min(1).max(LINK_LIMITS.maxEventBytes),
  peerSealed: z.string().min(1).max(LINK_LIMITS.maxEventBytes).nullable().optional(),
}).strict().superRefine((message, context) => {
  if (message.typ === 'DRIVER_LOCATION' && message.locationExp === undefined) {
    context.addIssue({ code: 'custom', path: ['locationExp'], message: 'Driver location requires a purpose lease' })
  }
  if (message.typ !== 'DRIVER_LOCATION' && message.locationExp !== undefined) {
    context.addIssue({ code: 'custom', path: ['locationExp'], message: 'Location lease is only valid on driver-location messages' })
  }
})
export type LinkEnvelope = z.infer<typeof envelopeSchema>

/** Strict raw phone fix contract; live eligibility is separately derived from accuracy and age. */
export const driverLocationBodySchema = z.object({
  schemaVersion: z.literal(1),
  producer: z.object({ id: z.string().min(8).max(160), type: z.literal('DRIVER_PHONE') }).strict(),
  driverId: uuid,
  installationId: z.string().min(8).max(160),
  displayId: uuid,
  shiftId: uuid,
  assignmentEpoch: uuid,
  observedAt: z.string().datetime({ offset: true }),
  latitude: z.number().finite().min(-90).max(90),
  longitude: z.number().finite().min(-180).max(180),
  accuracyM: z.number().finite().min(0).max(5_000),
  speedMps: z.number().finite().min(0).max(100).optional(),
  bearingDegrees: z.number().finite().min(0).lt(360).optional(),
  source: z.enum(['FUSED_HIGH_ACCURACY', 'ANDROID_GNSS']),
  sourceSequence: count,
}).strict().superRefine((body, context) => {
  if (body.producer.id !== body.installationId) context.addIssue({ code: 'custom', path: ['producer', 'id'], message: 'Producer and installation identities must match' })
})
export type DriverLocationBody = z.infer<typeof driverLocationBodySchema>

/** What the origin seals: repeating eid, key and type stops a relay re-signing the blob as its own. */
export const sealedSchema = z.object({ eid: uuid, kid: uuid, typ: z.string(), body: z.unknown() }).strict()

export const contentDigest = (m: LinkEnvelope) =>
  createHash('sha256').update([m.eid, m.typ, m.obs, m.seq, m.boot, m.sealed, m.peerSealed ?? ''].join('\n')).digest('base64url')

/** A device's registered key: base64 X.509 SubjectPublicKeyInfo, as Android's `PublicKey.encoded`. */
export function parseDeviceKey(spki: string): KeyObject | null {
  try {
    const key = createPublicKey({ key: Buffer.from(spki, 'base64'), format: 'der', type: 'spki' })
    return key.asymmetricKeyType === 'ec' && key.asymmetricKeyDetails?.namedCurve === 'prime256v1' ? key : null
  } catch { return null }
}

export const signJws = (payload: object, key: KeyObject, typ: string, kid: string) =>
  new CompactSign(Buffer.from(JSON.stringify(payload))).setProtectedHeader({ alg: 'ES256', typ, kid }).sign(key)

export async function verifyJws(token: string, key: KeyObject, typ: string): Promise<unknown> {
  const { payload, protectedHeader } = await compactVerify(token, key, { algorithms: ['ES256'] })
  if (protectedHeader.typ !== typ) throw new Error('LINK_WRONG_TYPE')
  return JSON.parse(Buffer.from(payload).toString('utf8'))
}

export const seal = (payload: object, sealingPublicKey: KeyObject, kid: string, typ: string = LINK_TYP.sealed) =>
  new CompactEncrypt(Buffer.from(JSON.stringify(payload)))
    .setProtectedHeader({ alg: 'ECDH-ES', enc: 'A256GCM', typ, kid })
    .encrypt(sealingPublicKey)

export async function unseal(sealed: string, sealingPrivateKey: KeyObject): Promise<unknown> {
  // No zip header is honoured by jose, so a small message cannot expand into a large one.
  const { plaintext } = await compactDecrypt(sealed, sealingPrivateKey, { keyManagementAlgorithms: ['ECDH-ES'], contentEncryptionAlgorithms: ['A256GCM'] })
  return JSON.parse(Buffer.from(plaintext).toString('utf8'))
}

async function serverKey(privateJwk: string) {
  const privateKey = createPrivateKey({ key: JSON.parse(privateJwk), format: 'jwk' })
  if (privateKey.asymmetricKeyType !== 'ec' || privateKey.asymmetricKeyDetails?.namedCurve !== 'prime256v1') throw new Error('OORO Link server keys must be P-256')
  const publicKey = createPublicKey(privateKey)
  return {
    privateKey,
    publicKey,
    kid: await calculateJwkThumbprint(publicKey.export({ format: 'jwk' }) as JWK),
    spki: publicKey.export({ type: 'spki', format: 'der' }).toString('base64'),
  }
}

export async function linkServerKeys(signingJwk: string, sealingJwk: string) {
  const [signing, sealing] = await Promise.all([serverKey(signingJwk), serverKey(sealingJwk)])
  if (signing.kid === sealing.kid) throw new Error('OORO Link signing and sealing keys must differ')
  return { signing, sealing }
}
export type LinkServerKeys = Awaited<ReturnType<typeof linkServerKeys>>
