/**
 * Time columns are `timestamp without time zone` holding UTC. Raw queries bind dates as
 * `timestamptz`, so PostgreSQL reads the column in the session time zone: a server set to
 * anything but UTC shifts every comparison. Pin the session instead of trusting the server.
 */
export function utcDatabaseUrl(url: string | undefined) {
  if (!url || !URL.canParse(url)) return url
  const parsed = new URL(url)
  const others = (parsed.searchParams.get('options') ?? '').replace(/-c\s*timezone=\S+/gi, '').trim()
  parsed.searchParams.set('options', `${others} -c TimeZone=UTC`.trim())
  // URLSearchParams writes a space as "+", which the database driver would pass on literally.
  parsed.search = parsed.search.replace(/\+/g, '%20')
  return parsed.toString()
}
