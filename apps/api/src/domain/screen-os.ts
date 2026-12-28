import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes } from 'node:crypto'
import { z } from 'zod'

export * from './screen-os-widgets.js'

/** Wire-compatible with the unified APK; one screen has its own 32-byte secret. */
export function technicianCode(secret: Buffer, unixSeconds: number): string {
  const message = Buffer.alloc(8)
  message.writeBigUInt64BE(BigInt(Math.floor(unixSeconds / 600)))
  const hash = createHmac('sha256', secret).update(message).digest()
  const offset = hash[hash.length - 1]! & 15
  return ((hash.readUInt32BE(offset) & 0x7fffffff) % 100_000_000).toString().padStart(8, '0')
}
export function technicianRecoveryEntry(code: string, salt: string): string {
  return `${salt}:${createHash('sha256').update(salt + code.trim().toUpperCase()).digest('base64')}`
}
export function issueTechnicianGrant() {
  const secret = randomBytes(32)
  const codes = Array.from({ length: 5 }, () => randomBytes(16).toString('hex').toUpperCase())
  return { secret, codes, recovery: codes.map(code => technicianRecoveryEntry(code, randomBytes(16).toString('hex'))) }
}
// Domain separation and authenticated encryption bind provisioning to its display.
export function sealTechnicianSecret(secret: Buffer, keyMaterial: string, displayId: string): string {
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', createHash('sha256').update(`screen-os-technician-v1:${keyMaterial}`).digest(), iv)
  cipher.setAAD(Buffer.from(displayId))
  const ciphertext = Buffer.concat([cipher.update(secret), cipher.final()])
  return [iv, cipher.getAuthTag(), ciphertext].map(value => value.toString('base64')).join('.')
}
export function openTechnicianSecret(value: string, keyMaterial: string, displayId: string): Buffer {
  const [iv, tag, ciphertext] = value.split('.').map(part => Buffer.from(part, 'base64'))
  if (!iv || !tag || !ciphertext) throw new Error('Invalid technician provisioning')
  const cipher = createDecipheriv('aes-256-gcm', createHash('sha256').update(`screen-os-technician-v1:${keyMaterial}`).digest(), iv)
  cipher.setAAD(Buffer.from(displayId)); cipher.setAuthTag(tag)
  return Buffer.concat([cipher.update(ciphertext), cipher.final()])
}

export const screenUpdateControlsSchema = z.object({ updatesPaused: z.boolean(), maintenanceWindowStart: z.iso.datetime({ offset: true }).nullable(), maintenanceWindowEnd: z.iso.datetime({ offset: true }).nullable() }).strict().superRefine((input, ctx) => {
  if (Boolean(input.maintenanceWindowStart) !== Boolean(input.maintenanceWindowEnd) || (input.maintenanceWindowStart && input.maintenanceWindowEnd && Date.parse(input.maintenanceWindowStart) >= Date.parse(input.maintenanceWindowEnd)))
    ctx.addIssue({ code: 'custom', message: 'Maintenance needs both bounds with an end after its start' })
})
export function screenUpdateAllowed(controls: { updatesPaused: boolean; maintenanceWindowStart: Date | null; maintenanceWindowEnd: Date | null } | null, now: Date): boolean {
  return Boolean(controls && !controls.updatesPaused && controls.maintenanceWindowStart && controls.maintenanceWindowEnd && now >= controls.maintenanceWindowStart && now < controls.maintenanceWindowEnd)
}
