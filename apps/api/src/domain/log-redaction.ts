/** Query parameters that carry a credential, such as accessToken or hub.verify_token. */
const SECRET_NAME = /token|secret|password|passwd|code|key|signature|otp/i
/** Routes whose path carries the credential. */
const SECRET_PATH = /^(\/go\/|\/api\/public\/qr-offers\/)./

const decoded = (value: string) => {
  try { return decodeURIComponent(value.replace(/\+/g, ' ')) } catch { return value }
}

/** A request URL that is safe to log: it still names the route, never the credential. */
export function redactUrl(url: string) {
  const at = url.indexOf('?')
  const path = at < 0 ? url : url.slice(0, at)
  // Encoded paths and names are routed like plain ones, so they are judged decoded.
  const secretPath = SECRET_PATH.exec(decoded(path))
  const safePath = secretPath ? `${secretPath[1]}[redacted]` : path
  if (at < 0) return safePath
  const query = url.slice(at + 1).split('&').map((pair) => {
    const equals = pair.indexOf('=')
    return equals >= 0 && SECRET_NAME.test(decoded(pair.slice(0, equals))) ? `${pair.slice(0, equals)}=[redacted]` : pair
  })
  return `${safePath}?${query.join('&')}`
}
