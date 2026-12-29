import { config } from '../config.js'
import { ClamAvScanner, type DocumentScanner, type DocumentScanOutcome } from './clamav.js'

export { ClamAvScanner, createClamAvScanner, type DocumentScanner, type DocumentScanOutcome } from './clamav.js'

class LocalDevelopmentScanner implements DocumentScanner {
  async scan(_content: Buffer): Promise<DocumentScanOutcome> { return 'CLEAN' }
}

export const documentScanner: DocumentScanner = !config.documentUploadsEnabled
  ? { scan: async () => 'SCANNER_UNAVAILABLE' }
  : config.documentScanMode === 'remote'
    ? new ClamAvScanner({ host: config.documentScannerHost, port: config.documentScannerPort, timeoutMs: config.documentScannerTimeoutMs, retries: config.documentScannerRetries })
    : new LocalDevelopmentScanner()
