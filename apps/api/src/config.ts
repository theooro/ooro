import 'dotenv/config'
import { parseTrustedProxies } from './domain/client-ip.js'

const bool = (value: string | undefined, fallback = false) => value === undefined ? fallback : value === 'true'
const list = (value: string | undefined) => value?.split(',').map((item) => item.trim()).filter(Boolean) ?? []

const defaultCorsOrigins = ['https://theooro.com', 'https://www.theooro.com']
const developmentCorsOrigins = ['http://localhost:3000', 'http://127.0.0.1:3000']
const trackingBaseUrl = (() => {
  const isPublicWebUrl = (value: string | undefined): string | null => {
    if (!value) return null
    try {
      const url = new URL(value)
      if (url.protocol !== 'https:' || /^(localhost|127\.0\.0\.1)$/.test(url.hostname) || /^api(?:[-.]|$)/i.test(url.hostname)) return null
      return url.toString().replace(/\/$/, '')
    } catch { return null }
  }
  const publicBase = isPublicWebUrl(process.env.ADMIN_WEB_BASE_URL) ?? 'https://theooro.com'
  // Keep API hosts out of scanned QR URLs. The public web route proxies the
  // opaque token to this environment's API and returns its safe redirect.
  return isPublicWebUrl(process.env.OORO_TRACKING_PUBLIC_BASE_URL)
    ?? isPublicWebUrl(process.env.TRACKING_BASE_URL)
    ?? publicBase
})()

export const config = {
  nodeEnv: process.env.NODE_ENV ?? 'development',
  deploymentEnvironment: process.env.OORO_DEPLOYMENT_ENV ?? process.env.NODE_ENV ?? 'development',
  port: Number(process.env.PORT ?? process.env.API_PORT ?? 8080),
  trackingBaseUrl,
  databaseUrl: process.env.DATABASE_URL ?? 'postgresql://ooro:ooro@localhost:5432/ooro',
  jwtSecret: process.env.JWT_SECRET ?? 'development-only-change-me',
  accessTtlSeconds: Number(process.env.ACCESS_TOKEN_TTL_SECONDS ?? 900),
  refreshTtlSeconds: Number(process.env.REFRESH_TOKEN_TTL_SECONDS ?? 2592000),
  otpTtlSeconds: Number(process.env.OTP_TTL_SECONDS ?? 300),
  otpProvider: process.env.OTP_PROVIDER?.trim().toLowerCase() ?? 'webhook',
  otpDeliveryUrl: process.env.OORO_OTP_DELIVERY_URL ?? '',
  otpDeliveryToken: process.env.OORO_OTP_DELIVERY_TOKEN ?? '',
  msg91AuthKey: process.env.MSG91_AUTH_KEY ?? '',
  msg91TemplateId: process.env.MSG91_TEMPLATE_ID ?? '',
  msg91SenderId: process.env.MSG91_SENDER_ID ?? '',
  msg91DeliveryUrl: process.env.MSG91_DELIVERY_URL ?? 'https://control.msg91.com/api/v5/otp',
  whatsappAccessToken: process.env.WHATSAPP_ACCESS_TOKEN ?? '',
  whatsappPhoneNumberId: process.env.WHATSAPP_PHONE_NUMBER_ID ?? '',
  whatsappBusinessAccountId: process.env.WHATSAPP_BUSINESS_ACCOUNT_ID ?? '',
  whatsappOtpTemplateName: process.env.WHATSAPP_OTP_TEMPLATE_NAME ?? '',
  whatsappOtpTemplateLanguage: process.env.WHATSAPP_OTP_TEMPLATE_LANGUAGE ?? 'en_US',
  whatsappGraphApiVersion: process.env.WHATSAPP_GRAPH_API_VERSION ?? '',
  whatsappAppSecret: process.env.WHATSAPP_APP_SECRET ?? '',
  whatsappWebhookVerifyToken: process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN ?? '',
  devMockOtpEnabled: bool(process.env.DEV_MOCK_OTP_ENABLED, true),
  devMockOtp: process.env.DEV_MOCK_OTP ?? '000000',
  stagingOtpTestMode: bool(process.env.OORO_STAGING_OTP_TEST_MODE),
  stagingOtpTestPhone: process.env.OORO_STAGING_OTP_TEST_PHONE ?? '',
  stagingOtpTestCode: process.env.OORO_STAGING_OTP_TEST_CODE ?? '',
  heartbeatOnlineSeconds: Number(process.env.HEARTBEAT_ONLINE_SECONDS ?? 90),
  heartbeatDegradedSeconds: Number(process.env.HEARTBEAT_DEGRADED_SECONDS ?? 300),
  payoutMinimumMinor: BigInt(process.env.PAYOUT_MINIMUM_MINOR ?? '1000'),
  razorpayKeyId: process.env.RAZORPAY_KEY_ID ?? '',
  razorpayKeySecret: process.env.RAZORPAY_KEY_SECRET ?? '',
  razorpayWebhookSecret: process.env.RAZORPAY_WEBHOOK_SECRET ?? '',
  razorpayMode: process.env.RAZORPAY_MODE?.trim().toLowerCase() ?? '',
  emailFrom: process.env.EMAIL_FROM ?? 'OORO <hello@ooro.in>',
  emailProviderApiKey: process.env.EMAIL_PROVIDER_API_KEY ?? '',
  adminWebBaseUrl: (process.env.ADMIN_WEB_BASE_URL ?? 'http://localhost:3000').replace(/\/$/, ''),
  driverAuthEmailEnabled: bool(process.env.DRIVER_AUTH_EMAIL_ENABLED, true),
  driverAuthGoogleEnabled: bool(process.env.DRIVER_AUTH_GOOGLE_ENABLED),
  driverAuthPhoneEnabled: bool(process.env.DRIVER_AUTH_PHONE_ENABLED, true),
  googleWebClientId: process.env.GOOGLE_WEB_CLIENT_ID ?? '',
  adminPasswordResetTtlSeconds: Number(process.env.ADMIN_PASSWORD_RESET_TTL_SECONDS ?? 600),
  adminPasswordSetupTtlSeconds: Number(process.env.ADMIN_PASSWORD_SETUP_TTL_SECONDS ?? 86400),
  adminLoginWindowSeconds: Number(process.env.ADMIN_LOGIN_WINDOW_SECONDS ?? 900),
  adminLoginMaxAttempts: Number(process.env.ADMIN_LOGIN_MAX_ATTEMPTS ?? 10),
  adminLoginLockSeconds: Number(process.env.ADMIN_LOGIN_LOCK_SECONDS ?? 900),
  deviceOsMaxApkBytes: Number(process.env.DEVICEOS_MAX_APK_BYTES ?? 134217728),
  deviceOsAapt2Path: process.env.DEVICEOS_AAPT2_PATH ?? 'aapt2',
  deviceOsApksignerPath: process.env.DEVICEOS_APKSIGNER_PATH ?? 'apksigner',
  // Certificates a release may rotate to, proven by the APK's signing lineage. Empty refuses every change.
  deviceOsRotationCertificates: (process.env.DEVICEOS_ROTATION_APPROVED_CERT_SHA256 ?? '').split(',').map(value => value.trim().toLowerCase()).filter(value => /^[a-f0-9]{64}$/.test(value)),
  deviceOsStorageMode: process.env.DEVICEOS_STORAGE_MODE?.trim().toLowerCase() ?? 'local',
  deviceOsStorageDir: process.env.DEVICEOS_STORAGE_DIR ?? '/var/lib/ooro/deviceos-releases',
  deviceOsS3Bucket: process.env.DEVICEOS_S3_BUCKET ?? '',
  deviceOsS3Region: process.env.DEVICEOS_S3_REGION ?? 'auto',
  deviceOsS3Endpoint: process.env.DEVICEOS_S3_ENDPOINT ?? '',
  deviceOsS3AccessKeyId: process.env.DEVICEOS_S3_ACCESS_KEY_ID ?? '',
  deviceOsS3SecretAccessKey: process.env.DEVICEOS_S3_SECRET_ACCESS_KEY ?? '',
  deviceOsDownloadBaseUrl: (process.env.DEVICEOS_DOWNLOAD_BASE_URL ?? '').replace(/\/$/, ''),
  deviceOsRequestReceiptRetentionDays: Number.isFinite(Number(process.env.DEVICEOS_REQUEST_RECEIPT_RETENTION_DAYS ?? 7)) ? Math.max(1, Math.floor(Number(process.env.DEVICEOS_REQUEST_RECEIPT_RETENTION_DAYS ?? 7))) : 7,
  // Proxies whose X-Forwarded-For may be believed, as addresses or CIDR ranges. Empty trusts none.
  trustedProxies: parseTrustedProxies(process.env.OORO_TRUSTED_PROXIES),
  // Shared with the web server so it can name the visitor it is signing in.
  internalProxyKey: process.env.OORO_INTERNAL_PROXY_KEY ?? '',
  otpDailyBudget: Number(process.env.OTP_DAILY_BUDGET ?? 5000),
  documentStorageMode: process.env.DOCUMENT_STORAGE_MODE?.trim().toLowerCase() ?? 'local',
  documentStorageDir: process.env.DOCUMENT_STORAGE_DIR ?? '/var/lib/ooro/private-documents',
  documentStorageKey: process.env.DOCUMENT_STORAGE_KEY ?? 'development-only-document-key-change-me',
  documentStorageBucket: process.env.DOCUMENT_STORAGE_BUCKET ?? '',
  documentStorageRegion: process.env.DOCUMENT_STORAGE_REGION ?? 'auto',
  documentStorageEndpoint: process.env.DOCUMENT_STORAGE_ENDPOINT ?? '',
  documentStorageAccessKeyId: process.env.DOCUMENT_STORAGE_ACCESS_KEY_ID ?? '',
  documentStorageSecretAccessKey: process.env.DOCUMENT_STORAGE_SECRET_ACCESS_KEY ?? '',
  documentStorageUploadTtlSeconds: Math.min(900, Math.max(60, Number(process.env.DOCUMENT_STORAGE_UPLOAD_TTL_SECONDS ?? 600))),
  documentStorageReadTtlSeconds: Math.min(300, Math.max(30, Number(process.env.DOCUMENT_STORAGE_READ_TTL_SECONDS ?? 120))),
  documentUploadsEnabled: process.env.DOCUMENT_UPLOADS_ENABLED?.trim().toLowerCase() !== 'false',
  documentScanMode: process.env.DOCUMENT_SCAN_MODE?.trim().toLowerCase() ?? 'local-dev',
  documentGuardDutyEnabled: process.env.DOCUMENT_GUARDDUTY_ENABLED === 'true',
  documentStorageOwnerAccountId: process.env.DOCUMENT_STORAGE_OWNER_ACCOUNT_ID?.trim() ?? '',
  documentReviewAccessKeyId: process.env.DOCUMENT_REVIEW_ACCESS_KEY_ID ?? '',
  documentReviewSecretAccessKey: process.env.DOCUMENT_REVIEW_SECRET_ACCESS_KEY ?? '',
  documentScannerHost: process.env.DOCUMENT_SCANNER_HOST?.trim() ?? '',
  documentScannerPort: Number(process.env.DOCUMENT_SCANNER_PORT ?? 3310),
  documentScannerTimeoutMs: Math.min(30_000, Math.max(1_000, Number(process.env.DOCUMENT_SCANNER_TIMEOUT_MS ?? 10_000))),
  documentScannerRetries: Math.min(2, Math.max(0, Number(process.env.DOCUMENT_SCANNER_RETRIES ?? 1))),
  corsOrigins: process.env.NODE_ENV === 'production'
    ? [...defaultCorsOrigins, ...list(process.env.CORS_ORIGINS)]
    : [...developmentCorsOrigins, ...list(process.env.CORS_ORIGINS)],
}

const productionDatabaseUrl = process.env.DATABASE_URL
if (config.nodeEnv === 'production' && (!productionDatabaseUrl || /(?:^|[@:/])(?:localhost|127\.0\.0\.1)(?::\d+)?(?:\/|$)/i.test(productionDatabaseUrl))) {
  console.warn(JSON.stringify({
    event: 'startupDiagnostics',
    databaseUrlConfigured: Boolean(productionDatabaseUrl),
    databaseUrlLooksLocal: Boolean(productionDatabaseUrl && /(?:^|[@:/])(?:localhost|127\.0\.0\.1)(?::\d+)?(?:\/|$)/i.test(productionDatabaseUrl)),
  }))
}

// Staging may run without payment credentials. Reject mixed or live configurations before listening.
if (config.deploymentEnvironment.trim().toLowerCase() === 'staging') {
  const paymentConfigured = config.razorpayMode || config.razorpayKeyId || config.razorpayKeySecret || config.razorpayWebhookSecret
  if (paymentConfigured && (config.razorpayMode !== 'test' || !config.razorpayKeyId.startsWith('rzp_test_') ||
    !config.razorpayKeySecret.trim() || !config.razorpayWebhookSecret.trim())) {
    throw new Error('Staging requires a complete Razorpay test configuration or payments disabled')
  }
}

if (config.nodeEnv === 'production') {
  if (!process.env.DATABASE_URL?.trim()) throw new Error('DATABASE_URL must be configured in production')
  if (config.jwtSecret === 'development-only-change-me' || config.jwtSecret.length < 32) throw new Error('JWT_SECRET must be configured in production')
  if (config.devMockOtpEnabled) throw new Error('DEV_MOCK_OTP_ENABLED must be false in production')
  if (config.driverAuthPhoneEnabled) {
    if (!['msg91', 'webhook', 'whatsapp_cloud'].includes(config.otpProvider)) throw new Error('OTP_PROVIDER must be msg91, webhook, or whatsapp_cloud')
    if (config.otpProvider === 'msg91' && (!config.msg91AuthKey || !config.msg91TemplateId)) throw new Error('MSG91_AUTH_KEY and MSG91_TEMPLATE_ID must be configured in production')
    if (config.otpProvider === 'webhook' && (!config.otpDeliveryUrl.startsWith('https://') || !config.otpDeliveryToken)) throw new Error('OORO_OTP_DELIVERY_URL and OORO_OTP_DELIVERY_TOKEN must be configured in production')
    if (config.otpProvider === 'whatsapp_cloud' && (!config.whatsappAccessToken || !config.whatsappPhoneNumberId || !config.whatsappBusinessAccountId || !config.whatsappOtpTemplateName || !config.whatsappOtpTemplateLanguage || !/^v\d+\.\d+$/.test(config.whatsappGraphApiVersion))) throw new Error('WhatsApp Cloud OTP configuration is incomplete')
  }
  if (!config.emailProviderApiKey) throw new Error('EMAIL_PROVIDER_API_KEY must be configured in production')
  if (config.driverAuthGoogleEnabled && !config.googleWebClientId) throw new Error('GOOGLE_WEB_CLIENT_ID must be configured when Google driver authentication is enabled')
  if (!config.adminWebBaseUrl.startsWith('https://')) throw new Error('ADMIN_WEB_BASE_URL must use HTTPS in production')
  if (config.documentStorageMode !== 's3') throw new Error('DOCUMENT_STORAGE_MODE must be s3 in production')
  if (config.documentStorageKey === 'development-only-document-key-change-me' || config.documentStorageKey.length < 32) throw new Error('DOCUMENT_STORAGE_KEY must be configured in production')
  if (!config.documentStorageBucket || !config.documentStorageAccessKeyId || !config.documentStorageSecretAccessKey) throw new Error('Private document S3 credentials must be configured in production')
  if (config.documentUploadsEnabled) {
    if (config.documentScanMode === 'guardduty') {
      if (!config.documentGuardDutyEnabled || !/^\d{12}$/.test(config.documentStorageOwnerAccountId) || config.documentStorageRegion !== 'ap-south-1' || config.documentStorageEndpoint || !config.documentReviewAccessKeyId || !config.documentReviewSecretAccessKey || config.documentReviewAccessKeyId === config.documentStorageAccessKeyId) throw new Error('GuardDuty uploads require the pilot flag, AWS owner account, Mumbai region, native AWS endpoint and separate review credentials')
    } else {
      if (!config.documentScannerHost.trim() || !Number.isInteger(config.documentScannerPort) || config.documentScannerPort < 1 || config.documentScannerPort > 65535) throw new Error('DOCUMENT_SCANNER_HOST and valid DOCUMENT_SCANNER_PORT required in production')
      if (config.documentScanMode !== 'remote') throw new Error('DOCUMENT_SCAN_MODE must be remote in production')
    }
  }
}

if (config.stagingOtpTestMode) {
  if (config.nodeEnv !== 'production' || config.deploymentEnvironment !== 'staging') throw new Error('Staging OTP test mode requires NODE_ENV=production and OORO_DEPLOYMENT_ENV=staging')
  if (!/^\+?[0-9]{7,20}$/.test(config.stagingOtpTestPhone)) throw new Error('OORO_STAGING_OTP_TEST_PHONE must be a valid dedicated test phone')
  if (!/^\d{6}$/.test(config.stagingOtpTestCode)) throw new Error('OORO_STAGING_OTP_TEST_CODE must be a six-digit secret')
}
