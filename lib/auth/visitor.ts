import { publicAddress } from "@/apps/api/src/domain/client-ip";

/**
 * The visitor's address as reported by the proxy in front of this web server. Which header to
 * believe depends on that proxy, so nothing is read until it is named:
 * OORO_CLIENT_IP_HEADER=cf-connecting-ip, or x-forwarded-for with OORO_CLIENT_IP_HOPS (the number
 * of proxies that append to it).
 */
export function visitorAddress(headers: Headers): string | null {
  const name = process.env.OORO_CLIENT_IP_HEADER?.trim().toLowerCase();
  if (!name) return null;
  const parts = (headers.get(name) ?? "").split(",").map(part => part.trim()).filter(Boolean);
  // Entries to the left are whatever the visitor chose to send.
  const hops = Math.max(1, Math.floor(Number(process.env.OORO_CLIENT_IP_HOPS) || 1));
  const value = parts[parts.length - hops];
  // A proxy or private address is shared by many people and is not a visitor.
  return publicAddress(value);
}

/** Headers telling the API whom this server is calling on behalf of. */
export function visitorHeaders(headers: Headers): Record<string, string> {
  const key = process.env.OORO_INTERNAL_PROXY_KEY;
  if (!key) return {};
  const address = visitorAddress(headers);
  return { "x-ooro-internal-key": key, ...(address ? { "x-ooro-client-ip": address } : {}) };
}
