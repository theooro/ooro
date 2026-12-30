/** Process control, requests and measurements shared by the load scenarios. */
import { execFile, execFileSync, spawn, type ChildProcess } from 'node:child_process'
import { openSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { prisma } from '../../src/prisma.js'

export const OUT = process.env.OUT!
export const API_PORT = Number(process.env.API_PORT ?? 8091), WEB_PORT = Number(process.env.WEB_PORT ?? 3100)
/** Where callers connect. Through the TLS proxy when one is running. */
export const API = process.env.API_URL ?? `http://127.0.0.1:${API_PORT}`
export const WEB = process.env.WEB_URL ?? `http://localhost:${WEB_PORT}`
export const sleep = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms))

// ---------------------------------------------------------------- processes
type Server = { child: ChildProcess; port: number }
let api: Server | undefined, web: Server | undefined
const listening = (port: number) => execFileSync('ss', ['-ltnpH', `sport = :${port}`]).toString()
const groupOf = (pid: number) => { try { return Number(readFileSync(`/proc/${pid}/stat`, 'utf8').split(') ')[1]!.split(' ')[2]) } catch { return 0 } }

// The servers run in their own groups, so they must be stopped however this process ends.
process.on('exit', () => { for (const server of [api, web]) if (server?.child.pid) try { process.kill(-server.child.pid, 'SIGTERM') } catch { /* already gone */ } })
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) process.on(signal, () => process.exit(1))

/** Start a server in its own process group, and prove the thing now listening is that server. */
async function start(name: string, port: number, command: string, args: string[], cwd: string, env: NodeJS.ProcessEnv, health: string): Promise<Server> {
  if (listening(port)) throw new Error(`Port ${port} is in use: a stale server would be measured`)
  const log = openSync(`${OUT}/${name}.log`, 'a')
  const child = spawn(command, args, { cwd, env: { ...process.env, ...env }, detached: true, stdio: ['ignore', log, log] })
  if (name === 'api') api = { child, port }; else web = { child, port }
  for (let attempt = 0; attempt < 240; attempt++) {
    await sleep(250)
    if (child.exitCode !== null) throw new Error(`${name} exited; see ${OUT}/${name}.log`)
    const owner = /pid=(\d+)/.exec(listening(port))?.[1]
    if (!owner) continue
    if (groupOf(Number(owner)) !== child.pid) throw new Error(`Port ${port} belongs to another process (${owner})`)
    if (await fetch(`http://127.0.0.1:${port}${health}`).then(reply => reply.status < 500, () => false)) return { child, port }
  }
  throw new Error(`${name} did not start; see ${OUT}/${name}.log`)
}
async function stop(server: Server | undefined) {
  if (!server) return
  try { process.kill(-server.child.pid!, 'SIGTERM') } catch { return }
  for (let attempt = 0; attempt < 100 && listening(server.port); attempt++) await sleep(100)
  if (listening(server.port)) process.kill(-server.child.pid!, 'SIGKILL')
}
export async function startApi() {
  const url = `${process.env.DATABASE_URL!.replace('application_name=harness', 'application_name=api')}`
  api = await start('api', API_PORT, 'node', ['--import', 'tsx', 'src/standalone.ts'], process.cwd(), { DATABASE_URL: url, PORT: String(API_PORT) }, '/health')
}
export const stopApi = () => stop(api)
export async function startWeb() {
  const root = `${process.cwd()}/../..`
  web = await start('web', WEB_PORT, `${root}/node_modules/.bin/next`, ['start', '-p', String(WEB_PORT)], root, { NODE_ENV: 'production', ADMIN_WEB_BASE_URL: WEB, OORO_BACKEND_API_URL: `http://127.0.0.1:${API_PORT}`, NEXT_PUBLIC_API_URL: `http://127.0.0.1:${API_PORT}`, DATABASE_URL: process.env.DATABASE_URL!.replace('application_name=harness', 'application_name=web') }, '/')
}
export const stopWeb = () => stop(web)

// ---------------------------------------------------------------- requests
let timings = new Map<string, number[]>(), counts = new Map<string, number>()
export const count = (name: string, by = 1) => counts.set(name, (counts.get(name) ?? 0) + by)
/** Set while the API is deliberately down or starting: failures then are the point, not a defect. */
export const outage = { until: 0 }
export type Reply<T> = { ok: boolean; status: number; data?: T; code?: string; retryAfter?: number; cookies: string[]; body?: Record<string, unknown> }
type Options = { body?: unknown; method?: string; headers?: Record<string, string>; abortAfter?: number; expect?: number[] }
export async function request<T = Record<string, unknown>>(kind: string, url: string, options: Options = {}): Promise<Reply<T>> {
  const started = performance.now()
  const limit = options.abortAfter ? Math.ceil(options.abortAfter) : kind.startsWith('admin') || kind.startsWith('web') ? 30_000 : 15_000
  try {
    const response = await fetch(url, { method: options.method ?? (options.body !== undefined ? 'POST' : 'GET'), headers: { ...(options.body !== undefined ? { 'content-type': 'application/json' } : {}), ...options.headers }, body: options.body === undefined ? undefined : typeof options.body === 'string' ? options.body : JSON.stringify(options.body), signal: AbortSignal.timeout(limit) })
    const text = await response.text()
    ;(timings.get(kind) ?? timings.set(kind, []).get(kind)!).push(performance.now() - started)
    const body = text.startsWith('{') ? JSON.parse(text) as { data?: T; error?: { code?: string } } : undefined
    const reply: Reply<T> = { body: body as Record<string, unknown> | undefined, ok: response.ok, status: response.status, data: body?.data, code: body?.error?.code, retryAfter: Number(response.headers.get('retry-after')) || undefined, cookies: response.headers.getSetCookie() }
    if (!response.ok) {
      if (response.status === 503 && reply.code === 'SERVER_BUSY') count('busy (asked to wait)')
      else if (options.expect?.includes(response.status)) count('refused as expected')
      else if (Date.now() < outage.until) count('failed while the API was down')
      else count(`ERROR ${kind} ${response.status} ${text.slice(0, 140)}`)
    }
    return reply
  } catch (error) {
    if (options.abortAfter) count('aborted on purpose')
    else if (Date.now() < outage.until) count('failed while the API was down')
    else count(`ERROR ${kind} ${(error as Error).name} ${(error as { cause?: { code?: string } }).cause?.code ?? ''}`)
    return { ok: false, status: 0, cookies: [] }
  }
}
export const call = async <T = Record<string, unknown>,>(kind: string, path: string, token: string, options: Options = {}) =>
  request<T>(kind, API + path, { ...options, headers: { authorization: `Bearer ${token}`, ...options.headers } })

// ---------------------------------------------------------------- resources
type Sample = { apiCpu: number; busiestThread: number; apiRssMb: number; webRssMb: number; dbActive: number; dbOpen: number; dbCpu: number; load: number }
let samples: Sample[] = [], dbCpu = 0, sampling = false
/** Every process of a server's group: cpu ticks, the busiest main thread's ticks, resident memory. */
function group(server: Server | undefined) {
  const found: Array<{ pid: number; ticks: number; main: number; rss: number }> = []
  if (!server?.child.pid) return found
  for (const name of readdirSync('/proc')) {
    if (!/^\d+$/.test(name) || groupOf(Number(name)) !== server.child.pid) continue
    try {
      const ticks = (file: string) => { const fields = readFileSync(file, 'utf8').split(') ')[1]!.split(' '); return Number(fields[11]) + Number(fields[12]) }
      found.push({ pid: Number(name), ticks: ticks(`/proc/${name}/stat`), main: ticks(`/proc/${name}/task/${name}/stat`), rss: Number(/VmRSS:\s+(\d+)/.exec(readFileSync(`/proc/${name}/status`, 'utf8'))?.[1] ?? 0) / 1024 })
    } catch { /* it exited between listing and reading */ }
  }
  return found
}
export function startSampling() {
  sampling = true
  let before = group(api), at = performance.now()
  void (async () => {
    while (sampling) {
      await sleep(2000)
      const now = group(api), time = performance.now(), seconds = (time - at) / 1000
      // Linux counts 100 ticks a second, so ticks per second is percent of one core.
      const delta = (key: 'ticks' | 'main') => now.map(item => Math.max(0, item[key] - (before.find(old => old.pid === item.pid)?.[key] ?? item[key])) / seconds)
      const [db] = await prisma.$queryRaw<Array<{ active: number; total: number }>>`SELECT count(*) FILTER (WHERE state = 'active')::int AS active, count(*)::int AS total FROM pg_stat_activity WHERE datname = current_database() AND application_name IN ('api', 'web')`.catch(() => [{ active: 0, total: 0 }])
      samples.push({ apiCpu: delta('ticks').reduce((a, b) => a + b, 0), busiestThread: Math.max(0, ...delta('main')), apiRssMb: now.reduce((sum, item) => sum + item.rss, 0), webRssMb: group(web).reduce((sum, item) => sum + item.rss, 0), dbActive: db!.active, dbOpen: db!.total, dbCpu, load: Number(readFileSync('/proc/loadavg', 'utf8').split(' ')[0]) })
      before = now; at = time
    }
  })()
  void (async () => {
    while (sampling) {
      await new Promise<void>(resolve => execFile('docker', ['stats', '--no-stream', '--format', '{{.CPUPerc}}', process.env.PG_CONTAINER!], (_error, out) => { dbCpu = Number.parseFloat(out) || 0; resolve() }))
      await sleep(3000)
    }
  })()
}
export const stopSampling = () => { sampling = false }

// ---------------------------------------------------------------- reports
export const results: { [key: string]: unknown; phases: Record<string, unknown>; problems: string[] } = { phases: {}, problems: [] }
export const save = () => writeFileSync(`${OUT}/results.json`, JSON.stringify(results, null, 2))
export const problem = (text: string) => { results.problems.push(text); console.log(`  PROBLEM: ${text}`); save() }
export const check = (ok: boolean, text: string) => { if (!ok) problem(text) }
export async function report(phase: string, seconds: number, extra: Record<string, unknown> = {}) {
  const at = (values: number[], share: number) => Math.round(values[Math.min(values.length - 1, Math.floor(values.length * share))]!)
  const latency = Object.fromEntries([...timings].sort().map(([kind, values]) => { values.sort((a, b) => a - b); return [kind, { n: values.length, rps: +(values.length / seconds).toFixed(1), p50: at(values, 0.5), p95: at(values, 0.95), p99: at(values, 0.99), max: at(values, 1) }] }))
  const stat = (key: keyof Sample) => samples.length ? { avg: Math.round(samples.reduce((sum, item) => sum + item[key], 0) / samples.length), max: Math.round(Math.max(...samples.map(item => item[key]))) } : undefined
  const [size] = await prisma.$queryRaw<Array<{ mb: number }>>`SELECT (pg_database_size(current_database()) / 1048576)::int AS mb`
  const resources = { apiCpuPercent: stat('apiCpu'), busiestMainThreadPercent: stat('busiestThread'), apiRssMb: stat('apiRssMb'), webRssMb: stat('webRssMb'), dbConnectionsActive: stat('dbActive'), dbConnectionsOpen: stat('dbOpen'), postgresCpuPercent: stat('dbCpu'), machineLoad: stat('load'), databaseMb: size!.mb }
  results.phases[phase] = { seconds: Math.round(seconds), latency, counts: Object.fromEntries(counts), resources, ...extra }
  console.log(`\n== ${phase} (${Math.round(seconds)}s) ${JSON.stringify(extra)}`)
  for (const [kind, value] of Object.entries(latency)) console.log(`  ${kind.padEnd(16)} n=${value.n} rps=${value.rps} p50=${value.p50} p95=${value.p95} p99=${value.p99} max=${value.max}`)
  console.log(`  ${JSON.stringify(resources)}`)
  for (const [name, value] of counts) console.log(`  x${value} ${name}`)
  timings = new Map(); counts = new Map(); samples = []
  save()
}
