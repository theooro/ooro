import cluster, { type Worker } from 'node:cluster'

/** How many API processes to run. One Node process uses one core for request handling. */
export const processCount = (value = process.env.OORO_API_PROCESSES) => Math.min(Math.max(Math.trunc(Number(value)) || 1, 1), 32)

/**
 * Keep `count` API processes on the one listening port, replacing any that dies. The first is the only
 * one that runs the background timers, and its replacement takes that role over.
 */
export function superviseWorkers(count: number) {
  let stopping = false
  const start = (background: boolean) => {
    const worker: Worker = cluster.fork({ OORO_BACKGROUND_WORKERS: background ? '1' : '0' })
    worker.on('exit', (code, signal) => {
      if (stopping) { if (!Object.keys(cluster.workers ?? {}).length) process.exit(0); return }
      console.error(JSON.stringify({ level: 50, msg: 'API process exited; starting another', code, signal }))
      setTimeout(() => start(background), 1000)
    })
  }
  for (let index = 0; index < count; index++) start(index === 0)
  const stop = () => {
    stopping = true
    for (const worker of Object.values(cluster.workers ?? {})) worker?.process.kill('SIGTERM')
  }
  process.on('SIGINT', stop)
  process.on('SIGTERM', stop)
}
