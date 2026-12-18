export type DeliveryCommandStatus = 'PENDING_SYNC' | 'QUEUED' | 'DELIVERED' | 'RECEIVED' | 'PROCESSING' | 'SUCCEEDED' | 'FAILED' | 'UNSUPPORTED' | 'EXPIRED' | string
export type DisplayDeliveryState = 'PENDING' | 'COMMAND_SENT' | 'READY' | 'OFFLINE' | 'FAILED' | 'UNSUPPORTED' | 'EXPIRED'

export function deriveDisplayDeliveryState(input: { online: boolean; commandStatus: DeliveryCommandStatus }): DisplayDeliveryState {
  if (input.commandStatus === 'FAILED') return 'FAILED'
  if (input.commandStatus === 'UNSUPPORTED') return 'UNSUPPORTED'
  if (input.commandStatus === 'EXPIRED') return 'EXPIRED'
  if (!input.online) return 'OFFLINE'
  if (input.commandStatus === 'SUCCEEDED') return 'READY'
  if (['DELIVERED', 'RECEIVED', 'PROCESSING'].includes(input.commandStatus)) return 'COMMAND_SENT'
  return 'PENDING'
}
