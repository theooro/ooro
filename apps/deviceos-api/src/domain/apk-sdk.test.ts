import assert from 'node:assert/strict'
import test from 'node:test'
import { parseApkSdkLevels } from './apk-release.js'

test('APK SDK metadata accepts aapt and aapt2 labels and requires both fields', () => {
  for (const label of ['sdkVersion', 'minSdkVersion']) {
    assert.deepEqual(parseApkSdkLevels(`${label}:'26'\ntargetSdkVersion:'35'\n`), { minSdk: 26, targetSdk: 35 })
  }
  assert.throws(() => parseApkSdkLevels("targetSdkVersion:'35'\n"))
})
