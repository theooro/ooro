import cluster from 'node:cluster'
import { app } from './app.js'
import { config } from './config.js'
import { deliverDuePartnerWebhooks } from './partner-runtime.js'
import { ownerConfigProblem } from './domain/account-owner.js'
import { prisma } from './prisma.js'
import { runPublishJobs } from './domain/campaign-publish-job.js'
import { sweepNotifications } from './domain/notifications.js'

// With several processes only one of them runs the timers below.
const background = !cluster.isWorker || process.env.OORO_BACKGROUND_WORKERS === '1'

// Node queues only 511 pending connections by default. A fleet returning after an outage overflows that,
// and the dropped connections stall for seconds. The kernel still caps this at net.core.somaxconn.
const address = await app.listen({ port: config.port, host: '0.0.0.0', backlog: 4096 })
app.log.info(`OORO API listening at ${address}`)
if (config.nodeEnv === 'production' && (!config.trustedProxies.length || !config.internalProxyKey)) app.log.warn('OORO_TRUSTED_PROXIES or OORO_INTERNAL_PROXY_KEY is not set: per-address sign-in limits are off.')
// Logged rather than fatal, so a configuration slip cannot take the whole API down.
void ownerConfigProblem(prisma)
  .then((problem) => { if (problem) app.log.error(problem) })
  .catch(() => app.log.error('Could not check the primary owner configuration'))

const partnerOutboxTimer = setInterval(() => {
  if (!background) return
  void deliverDuePartnerWebhooks().catch(() => app.log.error('Partner webhook outbox worker failed'))
}, 5000)
partnerOutboxTimer.unref()

// Bulk campaign publishing. Each batch is claimed with a row lock, so several API processes can run this.
let publishing = false
const publishTimer = setInterval(() => {
  if (publishing || !background) return
  publishing = true
  void runPublishJobs(prisma).catch((error) => app.log.error({ err: error }, 'Campaign publish worker failed')).finally(() => { publishing = false })
}, 2000)
publishTimer.unref()

// Alerts are derived from current state, so a missed or repeated run is harmless.
// OORO_LOW_BALANCE_PAISE sets when a radius wallet is warned about; by default only when it is empty.
let notifying = false
const lowBalancePaise = /^\d+$/.test(process.env.OORO_LOW_BALANCE_PAISE ?? '') ? BigInt(process.env.OORO_LOW_BALANCE_PAISE!) : BigInt(0)
const notificationTimer = setInterval(() => {
  if (notifying || !background) return
  notifying = true
  void sweepNotifications(prisma, { lowBalancePaise }).catch((error) => app.log.error({ err: error }, 'Notification sweep failed')).finally(() => { notifying = false })
}, 60_000)
notificationTimer.unref()

const shutdown = async () => {
  clearInterval(notificationTimer)
  clearInterval(publishTimer)
  clearInterval(partnerOutboxTimer)
  await app.close()
  process.exit(0)
}

process.on('SIGINT', shutdown)
process.on('SIGTERM', shutdown)
