import { config } from './config.js'
import { ApiError } from './errors.js'

export function requireDocumentUploads() {
  if (!config.documentUploadsEnabled) {
    throw new ApiError('DOCUMENT_UPLOADS_DISABLED', 'Document uploads and processing are temporarily unavailable. Please try again later.', 503)
  }
}
