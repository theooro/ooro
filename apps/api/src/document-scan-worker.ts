import { config } from './config.js'
import { prisma } from './prisma.js'
import { privateDocumentStorage } from './domain/document-storage.js'
import { pollGuardDutyDocuments } from './domain/document-guardduty.js'

export function startDocumentScanWorker(background: () => boolean, failed: () => void) {
  if (!config.documentGuardDutyEnabled || config.documentScanMode !== 'guardduty') return () => {}
  let running = false
  const timer = setInterval(() => {
    if (running || !background()) return
    running = true
    void pollGuardDutyDocuments(prisma, privateDocumentStorage).catch(failed).finally(() => { running = false })
  }, 15_000)
  timer.unref()
  return () => clearInterval(timer)
}
