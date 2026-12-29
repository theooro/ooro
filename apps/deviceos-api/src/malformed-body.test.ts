import assert from 'node:assert/strict'
import test from 'node:test'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

// The real server is run in a child process so that its own log output can be read.
const script = `
const { app } = await import('./src/server.ts')
const probe = await app.inject({ method: 'POST', url: '/api/deviceos/enroll', payload: '{"credential":"SECRET-device" x}', headers: { 'content-type': 'application/json' } })
process.stdout.write('\\nREPLY ' + probe.statusCode + ' ' + probe.json().error.code + ' ' + probe.json().error.message + '\\n')
await app.close()
`

test('a malformed JSON body is a 400 and none of it reaches the logs or the reply', () => {
  const child = spawnSync(process.execPath, ['--import', 'tsx', '--input-type=module', '-e', script], {
    cwd: fileURLToPath(new URL('..', import.meta.url)), encoding: 'utf8', timeout: 60_000,
    env: { ...process.env, NODE_ENV: 'test', DOTENV_CONFIG_PATH: '/dev/null', JWT_SECRET: 'malformed-body-test-secret-at-least-32-characters', DATABASE_URL: 'postgresql://nobody:nothing@127.0.0.1:1/none' },
  })
  assert.equal(child.status, 0, child.stderr)
  assert.match(child.stdout, /^REPLY 400 INVALID_JSON The request body is not valid JSON\.$/m)
  assert.doesNotMatch(child.stdout + child.stderr, /SECRET|Unexpected token/)
})
