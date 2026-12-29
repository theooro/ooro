import assert from 'node:assert/strict'
import test from 'node:test'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

// The real server is run in a child process so that its own log output can be read.
// Every request below is answered before the database is needed.
const script = `
const { app } = await import('./src/server.ts')
const get = (url) => app.inject({ method: 'GET', url })
await get('/api/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=SECRET-verify&hub.challenge=1')
await get('/api/webhooks/whatsapp?hub%2Everify_token=SECRET-encoded-key')
await get('/health?accessToken=SECRET-access&status=ACTIVE')
await get('/api/public/campaign-orders-typo/OORO-1?accessToken=SECRET-missing-route')
await get('/go/nowhere/SECRET-go-path')
await get('/%67o/nowhere/SECRET-go-encoded')
await get('/api/public/qr-offers/SECRET-offer-path/extra')
const missing = await get('/no-such-route?token=SECRET-404-body')
process.stdout.write('\\nMISSING ' + missing.statusCode + ' ' + missing.json().error + '\\n')
await app.close()
`

test('request logs never carry access tokens, verify tokens or token path segments', () => {
  const child = spawnSync(process.execPath, ['--import', 'tsx', '--input-type=module', '-e', script], {
    cwd: fileURLToPath(new URL('..', import.meta.url)), encoding: 'utf8', timeout: 60_000,
    env: { ...process.env, NODE_ENV: 'test', DOTENV_CONFIG_PATH: '/dev/null', JWT_SECRET: 'log-redaction-test-secret-at-least-32-characters', DATABASE_URL: 'postgresql://nobody:nothing@127.0.0.1:1/none' },
  })
  assert.equal(child.status, 0, child.stderr)
  const output = child.stdout
  assert.match(output, /"url":"\/health\?accessToken=\[redacted\]&status=ACTIVE"/)
  // The log still says which route was called.
  assert.match(output, /\/api\/webhooks\/whatsapp\?hub\.mode=subscribe&hub\.verify_token=\[redacted\]/)
  assert.match(output, /\/go\/\[redacted\]/)
  assert.match(output, /MISSING 404 Not Found/)
  assert.deepEqual(output.split('\n').filter(line => line.includes('SECRET-')), [])
})
