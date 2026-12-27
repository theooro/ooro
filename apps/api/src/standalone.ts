import cluster from 'node:cluster'
import { processCount, superviseWorkers } from './process-supervisor.js'

// OORO_API_PROCESSES=1 (the default) serves from this process. Give DATABASE_URL a connection_limit
// that leaves room for every process: each one opens its own pool.
if (cluster.isPrimary && processCount() > 1) superviseWorkers(processCount())
else await import('./serve.js')
