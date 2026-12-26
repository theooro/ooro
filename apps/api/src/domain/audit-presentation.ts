// Presentation only: stored audit records are never modified.
const labels: Record<string, string> = {
  ADMIN_MFA_ENROLLED: 'Administrator enabled MFA',
  ADMIN_MFA_VERIFIED: 'Administrator passed MFA check',
  ADMIN_MFA_FAILED: 'Administrator MFA check failed',
  ADMIN_MFA_STEP_UP: 'Administrator re-verified for a sensitive action',
  ADMIN_MFA_RECOVERY_USED: 'Administrator used an MFA recovery code',
  ADMIN_MFA_RESET: 'Administrator MFA reset',
  ADMIN_INVITED: 'Administrator invited',
  ADMIN_INVITATION_ACCEPTED: 'Administrator invitation accepted',
  ADMIN_INVITATION_REVOKED: 'Administrator invitation revoked',
  ADMIN_INVITATION_DELIVERY_FAILED: 'Administrator invitation email failed',
  ADMIN_ACCOUNT_UPDATED: 'Administrator account updated',
  ADMIN_SESSIONS_REVOKED: 'Administrator signed out everywhere',
  ACCOUNT_UPDATED: 'Account details edited by owner',
  ACCOUNT_DEACTIVATED: 'Account deactivated',
  ACCOUNT_RESTORED: 'Account restored',
  ACCOUNT_DELETED: 'Account deleted',
  ACCOUNT_PURGED: 'Account permanently deleted',
  ACCOUNT_PASSWORD_RESET_REQUESTED: 'Password reset link requested',
  ACCOUNT_PASSWORD_RESET_SENT: 'Password reset link sent',
  DEVICEOS_ENROLLMENT_CODE_ISSUED: 'Device enrollment code issued',
  DISPLAY_ZONE_CONFIG_UPDATED: 'Screen layout settings updated',
  V3_SPONSOR_SLOT_AUTHORIZED: 'Sponsored placement assigned',
  V3_SPONSOR_SLOT_REVOKED: 'Sponsored placement cleared',
  RADIUS_REVIEW: 'Radius booking reviewed',
  SCREENS_ASSIGNED: 'Screens assigned to campaign',
  CAMPAIGN_PAYMENT_RECORDED: 'Campaign payment recorded',
  DIM_REQUEST: 'Screen dim requested',
  GRANT: 'Access granted',
  REVOKE: 'Access revoked',
}
const acronyms: Record<string, string> = { MFA: 'MFA', HR: 'HR', QR: 'QR', KYC: 'KYC', ID: 'ID', OS: 'OS', V3: 'V3', DEVICEOS: 'DeviceOS', WHATSAPP: 'WhatsApp' }

export function auditActionLabel(action: string) {
  if (Object.hasOwn(labels, action)) return labels[action]!
  // HIRING_HR_* reads better without the module prefix.
  const words = action.replace(/^HIRING_(?=HR_)/, '').split(/[_\s]+/).filter(Boolean).map((word) => acronyms[word.toUpperCase()] ?? word.toLowerCase())
  if (!words.length) return 'Unknown event'
  const text = words.join(' ')
  return text[0]!.toUpperCase() + text.slice(1)
}

const sensitiveKey = /pass|secret|token|code|otp|mfa|totp|recovery|hash|checksum|signature|key|credential|cookie|authorization|email|phone|resume|cover|document|account|ifsc|aadhaar|upi|^pan|^pin|latitude|longitude|address|url|ssid|payload|certificate/i
// Free text is withheld unless it sits under a key known to hold a fixed vocabulary.
const textKey = /^(status|state|role|type|mode|preset|decision|view|fileType|platform|category|commandType|layoutType|deliverySlot|changedFields|version|fundingStatus|accountStatus)$/
const identifier = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const isoDate = /^\d{4}-\d{2}-\d{2}(T[\d:.]+(Z|[+-]\d{2}:\d{2}))?$/

export function redactAuditPayload(value: unknown, key = '', depth = 0): unknown {
  if (value === null || value === undefined) return null
  if (sensitiveKey.test(key) || depth > 6) return '[redacted]'
  if (typeof value === 'boolean' || typeof value === 'number') return value
  if (typeof value === 'string') {
    const known = identifier.test(value) || isoDate.test(value) || (textKey.test(key) && value.length <= 80 && !value.includes('@'))
    return known ? value : '[redacted]'
  }
  if (Array.isArray(value)) return value.slice(0, 100).map((item) => redactAuditPayload(item, key, depth + 1))
  if (typeof value !== 'object') return '[redacted]'
  return Object.fromEntries(Object.entries(value).map(([name, item]) => [name, redactAuditPayload(item, name, depth + 1)]))
}
