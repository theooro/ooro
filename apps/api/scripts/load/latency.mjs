// A TCP relay that holds every chunk for a while, in both directions: distance, without root.
//   node latency.mjs <delay-ms> <listen>:<forward> [<listen>:<forward> ...]
import net from 'node:net'
const [delay, ...routes] = process.argv.slice(2)
const relay = (from, to) => {
  // Equal timers fire in the order they were set, so bytes stay in order. Jitter would reorder them.
  from.on('data', chunk => setTimeout(() => to.writable && to.write(chunk), Number(delay)))
  from.on('end', () => setTimeout(() => to.end(), Number(delay)))
  from.on('error', () => to.destroy())
}
for (const route of routes) {
  const [listen, forward] = route.split(':').map(Number)
  net.createServer(client => { const server = net.connect(forward, '127.0.0.1'); relay(client, server); relay(server, client) }).listen({ port: listen, host: '127.0.0.1', backlog: 4096 })
}
