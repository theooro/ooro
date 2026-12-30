import assert from 'node:assert/strict'
import test from 'node:test'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

test('storage signatures and malformed-body credentials never reach logs or replies', () => {
  const script = `
    const { app } = await import('./src/server.ts')
    for (const url of ['/api/deviceos/storage?key=missing&expires=0&signature=SECRET-storage', '/no-such-route?signature=SECRET-missing']) {
      const reply = await app.inject({ method: 'GET', url })
      process.stdout.write('REPLY ' + reply.statusCode + ' ' + reply.body + '\\n')
    }
    const reply = await app.inject({ method: 'POST', url: '/api/deviceos/enroll', headers: { 'content-type': 'application/json' }, payload: '{"token":"SECRET-body" x}' })
    process.stdout.write('MALFORMED ' + reply.statusCode + ' ' + reply.body + '\\n')
    await app.close()
  `
  const child = spawnSync(process.execPath, ['--import', 'tsx', '--input-type=module', '-e', script], {
    cwd: fileURLToPath(new URL('..', import.meta.url)), encoding: 'utf8', timeout: 60_000,
    env: { ...process.env, NODE_ENV: 'test', DOTENV_CONFIG_PATH: '/dev/null', JWT_SECRET: 'log-privacy-test-secret-at-least-32-characters', DATABASE_URL: 'postgresql://nobody:nothing@127.0.0.1:1/none' },
  })
  assert.equal(child.status, 0, child.stderr)
  assert.match(child.stdout, /MALFORMED 400/)
  assert.match(child.stdout, /\"url\":\"\/api\/deviceos\/storage\"/)
  assert.doesNotMatch(child.stdout + child.stderr, /SECRET-|Unexpected token/)
})
