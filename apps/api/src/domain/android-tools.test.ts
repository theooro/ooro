import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { androidToolCommand, runAndroidTool } from './android-tools.js'

const windows = (files: string[], env: NodeJS.ProcessEnv = {}) => ({ platform: 'win32' as const, env, isFile: (file: string) => files.includes(file) })
const sdk = 'C:\\Android SDK\\build-tools\\35.0.0'
const hostile = ['verify', '--print-certs', 'C:\\temp\\a & calc.exe %PATH% "x".apk']
const refused = (code: string) => (error: unknown) => (error as { code?: string }).code === code

test('Linux and macOS run the configured command unchanged', () => {
  for (const platform of ['linux', 'darwin'] as const) {
    assert.deepEqual(androidToolCommand('/opt/sdk/apksigner', hostile, { platform, env: {}, isFile: () => false }), { file: '/opt/sdk/apksigner', args: hostile })
  }
})

test('on Windows the batch launcher is replaced by Java and its jar, with arguments untouched', () => {
  const host = windows([`${sdk}\\apksigner.bat`, `${sdk}\\lib\\apksigner.jar`, 'C:\\Java 17\\bin\\java.exe'], { JAVA_HOME: 'C:\\Java 17', Path: `relative;"${sdk}"` })
  const expected = { file: 'C:\\Java 17\\bin\\java.exe', args: ['-Xmx1024M', '-Xss1m', '-jar', `${sdk}\\lib\\apksigner.jar`, ...hostile] }
  for (const command of ['apksigner', 'apksigner.bat', `${sdk}\\apksigner`, `${sdk}\\apksigner.bat`.replaceAll('\\', '/')]) assert.deepEqual(androidToolCommand(command, hostile, host), expected)
})

test('on Windows an exe is started directly, and Java is found on the path without JAVA_HOME', () => {
  assert.deepEqual(androidToolCommand('aapt2', ['version'], windows([`${sdk}\\aapt2.exe`], { Path: sdk })), { file: `${sdk}\\aapt2.exe`, args: ['version'] })
  const java = androidToolCommand('apksigner', [], windows([`${sdk}\\apksigner.bat`, `${sdk}\\apksigner.jar`, 'D:\\jre\\java.exe'], { PATH: `${sdk};D:\\jre` }))
  assert.equal(java.file, 'D:\\jre\\java.exe')
})

test('a missing tool, jar or Java is a server fault and never looks in the current folder', () => {
  const bat = `${sdk}\\apksigner.bat`, jar = `${sdk}\\lib\\apksigner.jar`
  for (const host of [windows([], { Path: sdk }), windows([bat], { Path: sdk }), windows([bat, jar], { Path: sdk }), windows([bat, jar], { Path: sdk, JAVA_HOME: 'C:\\gone' }), windows(['.\\apksigner.bat', 'apksigner.bat'], { Path: '.;' })]) {
    assert.throws(() => androidToolCommand('apksigner', [], host), refused('APK_METADATA_UNAVAILABLE'))
  }
})

test('running reports a missing tool, a hang and a refusal differently', async () => {
  await assert.rejects(runAndroidTool('/no/such/apksigner', []), refused('APK_METADATA_UNAVAILABLE'))
  await assert.rejects(runAndroidTool(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], 500), refused('APK_TOOL_TIMEOUT'))
  await assert.rejects(runAndroidTool(process.execPath, ['-e', 'process.exit(1)']), (error: { code?: unknown }) => error.code === 1)
  assert.equal(await runAndroidTool(process.execPath, ['-e', 'process.stdout.write(process.argv[1])', 'a & b %PATH% "c"']), 'a & b %PATH% "c"')
})

test('both services start the tools the same way', async () => {
  const [api, deviceOs] = await Promise.all(['./android-tools.ts', '../../../deviceos-api/src/domain/android-tools.ts'].map(file => readFile(new URL(file, import.meta.url), 'utf8')))
  assert.equal(deviceOs!.replaceAll('\r\n', '\n'), api!.replaceAll('\r\n', '\n'))
})
