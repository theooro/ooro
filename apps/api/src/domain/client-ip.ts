import { timingSafeEqual } from 'node:crypto'
import { BlockList, isIP } from 'node:net'

// Addresses of proxies, containers and private networks. Many visitors can share one, so
// none of them may ever identify (or get blocked as) a single client.
const internal = new BlockList()
for (const [net, prefix] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.168.0.0', 16]] as const) internal.addSubnet(net, prefix, 'ipv4')
for (const [net, prefix] of [['::', 128], ['::1', 128], ['fc00::', 7], ['fe80::', 10]] as const) internal.addSubnet(net, prefix, 'ipv6')

function publicAddress(value: unknown) {
  if (typeof value !== 'string') return null
  const address = value.trim().replace(/^::ffff:(?=\d+\.)/i, '')
  const family = isIP(address)
  return family && !internal.check(address, family === 4 ? 'ipv4' : 'ipv6') ? address : null
}

function sameSecret(value: unknown, secret: string) {
  if (!secret || typeof value !== 'string') return false
  const a = Buffer.from(value), b = Buffer.from(secret)
  return a.length === b.length && timingSafeEqual(a, b)
}

/**
 * The visitor's address, or null when it cannot be known. `request.ip` already accounts for the
 * proxies listed in OORO_TRUSTED_PROXIES. The web server calls this API on a visitor's behalf and
 * names their address, which is believed only with the shared internal key.
 */
export function clientIp(request: { ip: string; headers: Record<string, unknown> }, internalKey: string) {
  if (sameSecret(request.headers['x-ooro-internal-key'], internalKey)) return publicAddress(request.headers['x-ooro-client-ip'])
  return publicAddress(request.ip)
}
