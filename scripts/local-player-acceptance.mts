// Local-only. Start after installing the matching APKs on a fresh disposable emulator.
import assert from 'node:assert/strict'
import { randomUUID, createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { createServer } from 'node:https'
import { readFileSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { PrismaClient } from '@prisma/client'
import { chromium } from '@playwright/test'
import { hashPassword } from '../apps/api/src/domain/admin-password-auth.js'
import { fileURLToPath } from 'node:url'

// Resolve test assets from the checkout even when invoked through pnpm --filter.
process.chdir(fileURLToPath(new URL('../', import.meta.url)))

assert.equal(new URL(process.env.DATABASE_URL!).host, '127.0.0.1:55438')
assert.match(new URL(process.env.DATABASE_URL!).pathname, /^\/ooro_player[0-9]*$/)
assert.equal(process.env.OORO_LOCAL_ACCEPTANCE, 'true')
assert.equal(process.env.DOTENV_CONFIG_PATH, '/dev/null')
const serial = process.env.ANDROID_SERIAL!
assert.match(serial, /^emulator-\d+$/)
const adb = (args: string[], input?: string) => execFileSync('adb', ['-s', serial, ...args], { input, encoding: 'utf8' })
assert.equal(adb(['shell','getprop','ro.kernel.qemu']).trim(), '1')
assert.equal(adb(['emu','avd','name']).split(/\s/)[0], 'OoroAcceptance29')
const privateFile = (name: string, data: string) => {
  adb(['shell', 'run-as', 'com.ooro.screenplayer', 'mkdir', '-p', 'cache'])
  adb(['shell','-T','run-as','com.ooro.screenplayer','sh','-c','"cat > cache/' + name + '"'], data)
}
const dir = mkdtempSync(join(tmpdir(), 'ooro-tls-'))
const key = join(dir, 'key')
const pem = join(dir, 'cert')
execFileSync('openssl', ['req','-x509','-newkey','rsa:2048','-nodes','-days','1','-keyout',key,
  '-out',pem,'-subj','/CN=10.0.2.2','-addext','subjectAltName=IP:10.0.2.2'], { stdio: 'ignore' })
const cert = readFileSync(pem, 'utf8')
const files = new Map([
  ['/main.png', readFileSync('apps/screen-android/app/src/debug/assets/render-test/landscape.png')],
  ['/video.mp4', readFileSync('public/studio/ooro-sample-ad.mp4')],
])
const downloads = new Set<string>()
const https = createServer({ cert, key: readFileSync(key) }, (req, res) => {
  const file = files.get(req.url!)
  if (!file) return res.writeHead(404).end()
  downloads.add(req.url!)
  res.writeHead(200, { 'content-length': file.length, 'content-type': req.url!.endsWith('png') ? 'image/png' : 'video/mp4' })
  res.end(file)
})
rmSync(dir, { recursive: true })
const db = new PrismaClient()
const { app } = await import('../apps/api/src/server.js')
const { issueTokens } = await import('../apps/api/src/http.js')
const liveLayouts = process.env.OORO_LAYOUT_CONNECTED_ACCEPTANCE === 'true'
const browser = liveLayouts ? await chromium.launch() : null
let layoutPage: import('@playwright/test').Page | null = null
let connectedLayoutId = ''
let layoutAssignments = 0
await app.listen({ host: '127.0.0.1', port: 18337 })
https.listen(18443,'127.0.0.1')
try {
  const password = randomUUID()
  const admin = await db.user.create({ data: { email: randomUUID()+'@example.test', passwordHash: await hashPassword(password), accountStatus: 'ACTIVE', role: 'SUPER_ADMIN' } })
  const token = (await issueTokens(admin.id,'ADMIN')).accessToken
  async function post(url: string, payload: object, bearer = token) {
    const res = await app.inject({ method: 'POST', url, payload, headers: { authorization: 'Bearer ' + bearer } })
    assert.equal(res.statusCode, 200, url + ' ' + res.statusCode)
    return res.json().data
  }
  const vehicle = await db.vehicle.create({ data: { type: 'AUTO', status: 'ACTIVE', registrationNumber: randomUUID(),
    manufacturer: 'Test', model: 'Test', driver: { create: { onboardingStatus: 'APPROVED', user: { create: { accountStatus: 'ACTIVE' } } } } } })
  const { displayId, pairingCode } = await post('/api/admin/displays', {
    vehicleId: vehicle.id, screenType: 'OORO', screenName: 'API 29 local', city: 'Test',
  })
  assert.ok(pairingCode)
  const display = await db.display.update({ where: { id: displayId }, data: {
    tags: ['dim-floor-40','dim-max-85'], supportsDeliveryQuota: true,
    zoneConfig: { create: { layoutContractVersion: 1, layoutType: 'FULLSCREEN_AD' } },
  } })
  assert.equal(display.vehicleId, vehicle.id)
  assert.equal(display.deviceTokenHash, null)
  // Commercial and creative approval are fixtures, never writes to live inventory.
  const campaign = await db.campaign.create({ data: {
    name: 'Synthetic standard loop', status: 'ACTIVE', commercialFundingStatus: 'PAID', deliverySlot: 'MAIN',
    startsAt: new Date(Date.now()-60000), endsAt: new Date(Date.now()+300000),
    creatives: { create: Array.from(files, ([file, body]) => ({
      name: file, type: file.endsWith('png') ? 'IMAGE' : 'VIDEO', status: 'APPROVED', deliverySlot: 'MAIN',
      durationSeconds: 6, asset: { create: { fileName: file.slice(1), storageKey: randomUUID(),
        url: 'https://10.0.2.2:18443' + file, checksum: createHash('sha256').update(body).digest('hex'),
        mimeType: file.endsWith('png') ? 'image/png' : 'video/mp4', active: true } },
    })) },
  }, include: { creatives: true } })
  await db.displayCampaignAssignment.create({ data: { displayId, campaignId: campaign.id, active: true, offlinePlaysAuthorized: 20 } })
  if (browser) {
    layoutPage = await browser.newPage({ baseURL: 'http://127.0.0.1:3137', viewport: { width: 1440, height: 1000 } })
    layoutPage.on('dialog', dialog => dialog.accept())
    await layoutPage.goto('/admin/login')
    await layoutPage.getByLabel('Admin email').fill(admin.email!)
    await layoutPage.getByLabel('Password', { exact: true }).fill(password)
    await Promise.all([layoutPage.waitForURL(/\/admin$/), layoutPage.getByRole('button', { name: 'Sign in', exact: true }).click()])
    await layoutPage.goto('/admin/layout-studio')
    await layoutPage.getByRole('button', { name: /OORO Standard/ }).click()
    await layoutPage.getByLabel('Layout name').fill('Connected native standard')
    const savedResponse = layoutPage.waitForResponse(r => r.url().endsWith('/api/admin/layout-studio') && r.request().method() === 'POST')
    await layoutPage.getByRole('button', { name: 'Save draft', exact: true }).click()
    const saved = await savedResponse; assert.equal(saved.status(), 201)
    connectedLayoutId = (await saved.json()).data.id
    await layoutPage.getByRole('button', { name: 'Validate', exact: true }).click()
    await layoutPage.getByRole('button', { name: 'Publish', exact: true }).click()
    await layoutPage.getByLabel('Layout target IDs').waitFor()
    await layoutPage.getByLabel('Layout target IDs').fill(displayId)
    console.log('PASS browser draft and immutable publication', connectedLayoutId)
  }
  privateFile('standard-fixture', JSON.stringify({ code: pairingCode, cert, displayId, requiresLayout: liveLayouts }))
  console.log('READY for instrumentation')
  let commandId = ''
  let dimId = ''
  let confirmed = false
  for (let i = 0; i < 240; i++) {
    await sleep(500)
    const row = await db.display.findUniqueOrThrow({ where: { id: displayId } })
    if (layoutPage && row.tags.includes('cap:live-layout-v1')) {
      if (layoutAssignments === 0) {
        await layoutPage.getByRole('button', { name: 'Apply selected revision / rollback', exact: true }).click()
        layoutAssignments++
      } else if (layoutAssignments === 1) {
        const applied = await db.layoutAssignment.findFirst({ where: { displayId, state: 'ACTIVE' } })
        if ((applied?.compatibility as { status?: string })?.status === 'APPLIED') {
          await layoutPage.screenshot({ path: process.env.OORO_LAYOUT_BROWSER_SCREENSHOT || '/tmp/ooro-layout-browser.png', fullPage: true })
          // Reapply an immutable published revision using the same rollback path.
          await layoutPage.getByRole('button', { name: 'Apply selected revision / rollback', exact: true }).click()
          layoutAssignments++
        }
      }
    }
    if (!commandId && row.deviceTokenHash && row.lastHeartbeatAt) {
      commandId = (await post('/api/admin/v1/brightness', {
        displayId, requestId: randomUUID(), start: 360, end: 1080, day: 65, night: 65,
      })).id
    }
    if (!commandId) continue
    const command = await db.displayCommand.findUniqueOrThrow({ where: { id: commandId } })
    let observedSchedule = false
    try {
      adb(['shell', 'run-as', 'com.ooro.screenplayer', 'ls', 'cache/schedule-observed'])
      observedSchedule = true
    } catch { /* Wait until instrumentation has observed the applied schedule. */ }
    if (!dimId && command.status === 'ACKNOWLEDGED' && observedSchedule) {
      const driver = await db.driver.findUniqueOrThrow({ where: { id: vehicle.driverId } })
      const session = (await issueTokens(driver.userId, 'DRIVER', driver.id)).accessToken
      const access = await post('/api/admin/v1/access', { driverId: driver.id, vehicleId: vehicle.id, displayId, grant: true })
      const shift = await post('/api/v1/driver/switch', { accessId: access.id, expectedShiftId: null }, session)
      dimId = (await post('/api/v1/driver/dim', { shiftId: shift.id }, session)).id
    }
    const proof = await db.proofOfPlay.findMany({ where: { displayId, campaignId: campaign.id, playbackCompleted: true, timingVerified: true } })
    if (i % 10 === 0) console.log('CHECK', downloads.size, command.status, proof.length)
    if (downloads.size !== 2 || command.status !== 'ACKNOWLEDGED' ||
        !campaign.creatives.every(c => proof.some(p => p.creativeId === c.id))) continue
    if (!dimId || (await db.displayCommand.findUniqueOrThrow({ where: { id: dimId } })).status !== 'ACKNOWLEDGED') continue
    assert.ok(proof.every(p => p.status === 'VALID' && p.manifestVersion != null && p.manifestVersion === row.manifestVersion))
    if (liveLayouts) {
      const history = await db.layoutAssignment.findMany({ where: { displayId }, orderBy: { assignedAt: 'desc' } })
      if (layoutAssignments < 2 || history.length !== 2 || !history.every(a => (a.compatibility as {status?:string}).status === 'APPLIED')) continue
      assert.equal(history[1].state, 'REVOKED')
      console.log('PASS browser publication, assignment, native apply, acknowledgement and published-revision reapplication', history.map(a=>a.id))
    }
    confirmed = true
    assert.equal(new Set(proof.map(p => p.proofId)).size, proof.length)
    privateFile('proof-confirmed','yes')
    console.log('PASS paired vehicle, HTTPS image/video, acknowledged schedule and driver dim, manifest-bound proof', proof.length)
    await sleep(1500)
    break
  }
  assert.ok(confirmed, 'Player did not confirm the complete journey')
  assert.equal(adb(['shell','run-as','com.ooro.screenplayer','ls','files/main-image.png']).trim(), 'files/main-image.png')
  assert.equal(downloads.size, 2)
  assert.ok(commandId && (await db.displayCommand.findUnique({ where: { id: commandId } }))?.status === 'ACKNOWLEDGED')
  assert.equal((await db.proofOfPlay.groupBy({ by: ['creativeId'], where: { displayId, playbackCompleted: true, timingVerified: true } })).length, 2)
} finally {
  await browser?.close()
  https.close()
  await app.close()
  await db.$disconnect()
}
