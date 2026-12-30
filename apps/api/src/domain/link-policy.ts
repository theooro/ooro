import { ApiError } from '../errors.js'
import { LINK_LIMITS, LINK_MESSAGE_TYPES, type LinkEnvelope } from './link-protocol.js'

export const linkEnabled = (env: NodeJS.ProcessEnv = process.env) => env.OORO_LINK_ENABLED === 'true'
export function assertLinkEnabled() {
  if (!linkEnabled()) throw new ApiError('LINK_DISABLED', 'Link is not available', 404)
}

/** Assignment and public-key checks are performed against current server rows, never peer claims. */
export function validateLinkTiming(message: LinkEnvelope, grantExpiresAt: Date, now = Date.now()) {
  if (!LINK_MESSAGE_TYPES.includes(message.typ as typeof LINK_MESSAGE_TYPES[number])) throw new ApiError('LINK_TYPE_REFUSED', 'This message type is not permitted', 422)
  if (!message.gid || message.exp <= message.obs || message.exp > +grantExpiresAt
    || message.exp - message.obs > LINK_LIMITS.grantSeconds * 1000) throw new ApiError('LINK_INVALID_LIFETIME', 'The message lifetime is invalid', 422)
  if (message.obs > now + LINK_LIMITS.clockSkewMs) throw new ApiError('LINK_CLOCK_SKEW', 'Synchronize the device clock before retrying', 409)
  if (message.exp <= now || +grantExpiresAt <= now) throw new ApiError('LINK_EXPIRED', 'The message or grant has expired', 409)
}
