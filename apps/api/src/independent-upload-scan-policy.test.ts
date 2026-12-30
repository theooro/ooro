import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import test from 'node:test'

test('independent: local scanner or startup refuses unsafe environment configurations', () => {
  for (const environment of [undefined, '', 'staging', 'preview', 'Production', 'production', 'development', 'test']) {
    const env: NodeJS.ProcessEnv = { ...process.env, DOCUMENT_UPLOADS_ENABLED: 'true', DOCUMENT_SCAN_MODE: 'local-dev' }
    delete env.NODE_ENV
    if (environment !== undefined) env.NODE_ENV = environment
    // Production intentionally has no database/storage credentials. Its startup refusal is the
    // expected boundary; the other environments reach and exercise the actual scanner.
    delete env.DATABASE_URL
    const result = spawnSync(process.execPath, ['--import', 'tsx', '--input-type=module', '-e',
      'const {documentScanner} = await import("./src/domain/document-scanner.ts"); process.stdout.write(await documentScanner.scan(Buffer.from("synthetic-document")))',
    ], { env, encoding: 'utf8' })
    if (environment === 'production') {
      assert.equal(result.status, 1)
      assert.match(result.stderr, /DATABASE_URL must be configured in production/)
      assert.ok(!result.stdout.includes('CLEAN'))
    } else {
      assert.equal(result.status, 0, result.stderr)
      assert.equal(result.stdout, environment === 'development' || environment === 'test' ? 'CLEAN' : 'SCANNER_UNAVAILABLE', `environment=${String(environment)}`)
    }
  }
})
