import cluster from 'node:cluster'
import { app } from './app.js'
import { config } from './config.js'
import { acceptsUnscanned } from './domain/clamav.js'
import { proxyConfigurationProblem } from './domain/client-ip.js'
import { deliverDuePartnerWebhooks } from './partner-runtime.js'
import { ownerConfigProblem } from './domain/account-owner.js'
import { prisma } from './prisma.js'
import { runPublishJobs } from './domain/campaign-publish-job.js'
import { sweepNotifications } from './domain/notifications.js'
import { startPulseWorkers } from './pulse-routes.js'
import { startLinkWorkers } from './link-routes.js'
import { startDocumentScanWorker } from './document-scan-worker.js'

// With several processes only one of them runs the timers below.
const background = !cluster.isWorker || process.env.OORO_BACKGROUND_WORKERS === '1'

// Node queues only 511 pending connections by default. A fleet returning after an outage overflows that,
// and the dropped connections stall for seconds. The kernel still caps this at net.core.somaxconn.
const address = await app.listen({ port: config.port, host: '0.0.0.0', backlog: 4096 })
app.log.info(`OORO API listening at ${address}`)
const proxyProblem = proxyConfigurationProblem(config)
if (proxyProblem) app.log.error(proxyProblem)
if (config.documentUploadsEnabled && !['remote', 'guardduty'].includes(config.documentScanMode) && !acceptsUnscanned()) app.log.error('MISCONFIGURED: uploads are refused. Configure the remote scanner or the accepted GuardDuty pilot, or use NODE_ENV=development on a developer machine.')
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

const stopPulse = startPulseWorkers(() => background, error => app.log.error({ err: error }, 'Pulse worker failed'))
const stopLink = startLinkWorkers(() => background, error => app.log.error({ err: error }, 'Link location lease cleanup failed'))
const stopDocumentScan = startDocumentScanWorker(() => background, () => app.log.error('Private document scan worker failed'))

const shutdown = async () => {
  stopPulse()
  stopLink()
  stopDocumentScan()
  clearInterval(notificationTimer)
  clearInterval(publishTimer)
  clearInterval(partnerOutboxTimer)
  await app.close()
  process.exit(0)
}

process.on('SIGINT', shutdown)
process.on('SIGTERM', shutdown)
