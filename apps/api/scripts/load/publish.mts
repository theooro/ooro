/** Campaign publishing through the admin web API, as an operator does it, and what clients then see. */
import { randomUUID } from 'node:crypto'
import { prisma } from '../../src/prisma.js'
import { hashPassword } from '../../src/domain/admin-password-auth.js'
import { totpCode } from '../../src/domain/totp.js'
import { hashSecret } from '../../src/http.js'
import { decidePayment } from '../../src/domain/refunds.js'
import { WEB, check, request, sleep } from './lib.mjs'
import { manifest, type Screen } from './fleet.mjs'

export type Session = (kind: string, path: string, options?: { body?: unknown; method?: string; expect?: number[] }) => ReturnType<typeof request<Record<string, never>>>
function session(): { run: Session; jar: Map<string, string> } {
  const jar = new Map<string, string>()
  const run: Session = async (kind, path, options = {}) => {
    const reply = await request<Record<string, never>>(kind, WEB + path, { ...options, headers: { origin: WEB, cookie: [...jar].map(([name, value]) => `${name}=${value}`).join('; ') } })
    for (const cookie of reply.cookies) { const [pair] = cookie.split(';'); const at = pair!.indexOf('='); jar.set(pair!.slice(0, at), pair!.slice(at + 1)) }
    return reply
  }
  return { run, jar }
}
const password = 'Synthetic platform password 123!'
/** The second person: confirms what the load run recorded, as Finance would after checking the bank. */
export async function confirmPayments(campaignIds: string[]) {
  const user = await prisma.user.create({ data: { role: 'FINANCE', accountStatus: 'ACTIVE' } })
  const pending = await prisma.paymentRequest.findMany({ where: { campaignId: { in: campaignIds }, status: 'PENDING' }, orderBy: { createdAt: 'asc' } })
  for (const request of pending) await prisma.$transaction(tx => decidePayment(tx, request.id, true, { userId: user.id, role: 'FINANCE' }))
}

export async function adminSession(run: string): Promise<Session> {
  const email = `load-${run}-operator@example.test`
  const user = await prisma.user.create({ data: { email, name: 'Load operator', phone: `load-${run}`, role: 'SUPER_ADMIN', accountStatus: 'ACTIVE', passwordHash: await hashPassword(password) } })
  const admin = session().run
  const login = await admin('web login', '/api/auth/admin/login', { body: { email, password } })
  const challengeToken = (login.data as unknown as { challengeToken: string }).challengeToken
  const enrollmentCode = randomUUID().replaceAll('-', '').slice(0, 16).toUpperCase()
  await prisma.adminMfaEnrollment.create({ data: { userId: user.id, codeHash: hashSecret(enrollmentCode), expiresAt: new Date(Date.now() + 60_000) } })
  const enrolled = await admin('web login', '/api/auth/admin/mfa/enroll', { body: { challengeToken, enrollmentCode } })
  const { secret } = enrolled.data as unknown as { secret: string }
  const verified = await admin('web login', '/api/auth/admin/mfa', { body: { challengeToken, code: totpCode(secret, Math.floor(Date.now() / 30_000)) } })
  if (!verified.ok) throw new Error(`Operator sign-in failed: ${verified.status} ${verified.code}`)
  return admin
}
export async function clientSession(run: string, name: string) {
  const email = `load-${run}-${name}@example.test`
  const client = session().run
  const reply = await client('web signup', '/api/auth', { body: { email, password, name: `Load ${name}`, phone: '9876543210', accountType: 'BRAND' } })
  if (!reply.ok) throw new Error(`Client sign-up failed: ${reply.status} ${reply.code}`)
  // Verification is a staff decision; it is seeded here.
  const account = await prisma.webAccount.findUniqueOrThrow({ where: { email } })
  const organization = await prisma.organization.create({ data: { name: `Load ${run} ${name}`, type: 'BRAND', verificationStatus: 'VERIFIED', members: { create: { userId: account.id } } } })
  return { client, email, organizationId: organization.id }
}
const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10)

/** Create a campaign the way the console does; its creative is seeded because there is no object storage here. */
export async function draftCampaign(admin: Session, run: string, name: string, client?: { email: string; organizationId: string }) {
  const reply = await admin('web create', '/api/admin/campaigns', { body: { name: `Load ${run} ${name}`, startDate: day(-1), endDate: day(7), campaignType: client ? 'CLIENT' : 'INTERNAL_TEST', ...(client ? { clientEmail: client.email, clientOrganizationId: client.organizationId } : {}) } })
  const id = (reply.data as unknown as { id: string } | undefined)?.id
  if (!id) throw new Error(`Campaign create failed: ${reply.status} ${reply.code}`)
  const creative = await prisma.creative.create({ data: { campaignId: id, name: `${name} creative`, type: 'IMAGE', status: 'APPROVED', asset: { create: { url: `https://media.example.test/${run}/${id}.jpg`, checksum: 'b'.repeat(64), mimeType: 'image/jpeg', sizeBytes: 400_000, width: 1920, height: 1080, durationSeconds: 10 } } } })
  return { id, creativeId: creative.id }
}
export async function setStatus(admin: Session, id: string, status: string, expect?: number[]) {
  const reply = await admin(`web ${status.toLowerCase()}`, `/api/admin/campaigns/${id}`, { method: 'PATCH', body: { status }, expect })
  if (!reply.ok && !expect?.includes(reply.status)) console.log(`  ${status} answered ${reply.status}: ${JSON.stringify(reply.body).slice(0, 300)}`)
  return reply
}
export const setScreens = (admin: Session, id: string, change: { addScreenIds?: string[]; removeScreenIds?: string[] }) => admin('web screens', `/api/admin/campaigns/${id}`, { method: 'PATCH', body: change })
/** Delivery cannot start without a screen, so a campaign starts on one and is then published wider. */
async function activate(admin: Session, id: string, firstScreen: string) {
  return (await setStatus(admin, id, 'APPROVED')).ok && (await setScreens(admin, id, { addScreenIds: [firstScreen] })).ok && (await setStatus(admin, id, 'ACTIVE')).ok
}
async function publishJob(admin: Session, id: string, search: string) {
  const started = Date.now()
  const reply = await admin('web publish', `/api/admin/campaigns/${id}/publish-jobs`, { body: { search } })
  check(reply.ok, `publish job refused: ${reply.status} ${reply.code}`)
  if (!reply.ok) return { seconds: null, screens: 0, refused: 0 }
  for (let attempt = 0; attempt < 600; attempt++) {
    const job = (await admin('web publish poll', `/api/admin/campaigns/${id}/publish-jobs`)).data as unknown as { status: string; total: number; refused: unknown[] } | undefined
    if (job?.status === 'DONE') return { seconds: (Date.now() - started) / 1000, screens: job.total, refused: job.refused.length }
    if (job && !['QUEUED', 'RUNNING'].includes(job.status)) break
    await sleep(1000)
  }
  check(false, `publish job for ${search} did not finish`)
  return { seconds: null, screens: 0, refused: 0 }
}
/** How long until every one of these screens' manifests does, or does not, carry the campaign. */
async function reaches(screens: Screen[], campaignId: string, present: boolean) {
  const started = Date.now()
  let waiting = screens
  for (let attempt = 0; attempt < 20 && waiting.length; attempt++) {
    const still: Screen[] = []
    for (let at = 0; at < waiting.length; at += 20) await Promise.all(waiting.slice(at, at + 20).map(async screen => {
      const reply = await manifest(screen)
      if (!reply.ok || reply.data!.items.some(item => item.campaignId === campaignId) !== present) still.push(screen)
    }))
    waiting = still
    if (waiting.length) await sleep(1000)
  }
  check(!waiting.length, `${waiting.length} manifests never ${present ? 'gained' : 'lost'} campaign ${campaignId}`)
  return (Date.now() - started) / 1000
}

export async function publishing(run: string, admin: Session, screens: Screen[]) {
  const outcome: Record<string, unknown> = {}
  const chosen = screens.filter((_, index) => index % Math.max(1, Math.floor(screens.length / 20)) === 0).slice(0, 20)
  const alpha = await clientSession(run, 'alpha'), beta = await clientSession(run, 'beta')

  // A client campaign on 20 chosen screens: funded, approved, activated, then published.
  const selected = await draftCampaign(admin, run, 'selected', alpha)
  check((await admin('web payment', `/api/admin/campaigns/${selected.id}/payment`, { body: { reference: `LOAD-${run}-A`, amountRupees: '1500.50' } })).ok, 'payment refused')
  await confirmPayments([selected.id])
  check((await setStatus(admin, selected.id, 'APPROVED')).ok, 'approval refused')
  check((await setScreens(admin, selected.id, { addScreenIds: chosen.map(screen => screen.id) })).ok, 'selected publish refused')
  check((await setStatus(admin, selected.id, 'ACTIVE')).ok, 'activation refused')
  const others = screens.filter(screen => !chosen.includes(screen))
  outcome.selected = { screens: chosen.length, secondsToManifests: await reaches(chosen, selected.id, true) }
  if (others.length) await reaches(others.slice(0, 200), selected.id, false)

  // What each client can see: the owner the booked vehicles of this campaign, anyone else nothing.
  const fleetOf = async () => { const reply = await alpha.client('web client', `/api/campaigns/${selected.id}/delivery`); check(reply.ok, `the client cannot see their own campaign: ${reply.status}`); return reply.body?.fleet as { booked: number; screens: Array<{ reference: string }> } | undefined }
  const fleet = await fleetOf()
  check(fleet?.booked === chosen.length && fleet.screens.every(item => chosen.some(screen => screen.id.startsWith(item.reference))), `client sees ${fleet?.booked} screens, expected exactly the ${chosen.length} selected`)
  check((await beta.client('web client', `/api/campaigns/${selected.id}/delivery`, { expect: [404] })).status === 404, 'another client can read the campaign delivery')
  check((await beta.client('web client', `/api/campaigns/${selected.id}`, { expect: [403, 404] })).status >= 400, 'another client can open the campaign')
  check((await fetch(`${WEB}/api/campaigns/${selected.id}/delivery`)).status === 401, 'delivery without a session was not refused')
  outcome.clientFleetScreens = fleet?.booked

  // Replace half of the chosen screens, pause, resume.
  const incoming = others.slice(0, 10), outgoing = chosen.slice(0, 10)
  if (incoming.length === 10) {
    check((await setScreens(admin, selected.id, { addScreenIds: incoming.map(screen => screen.id), removeScreenIds: outgoing.map(screen => screen.id) })).ok, 'replacement refused')
    outcome.replacement = { addedSeconds: await reaches(incoming, selected.id, true), removedSeconds: await reaches(outgoing, selected.id, false) }
  }
  const current = incoming.length === 10 ? [...chosen.slice(10), ...incoming] : chosen
  const after = await fleetOf()
  check(after?.booked === current.length && after.screens.every(item => current.some(screen => screen.id.startsWith(item.reference))), `after replacement the client sees ${after?.booked} screens, expected ${current.length}`)
  check((await setStatus(admin, selected.id, 'PAUSED')).ok, 'pause refused')
  const paused = await reaches(current, selected.id, false)
  check((await setStatus(admin, selected.id, 'ACTIVE')).ok, 'resume refused')
  outcome.pauseResume = { pausedSeconds: paused, resumedSeconds: await reaches(current, selected.id, true) }

  // Whole groups through the publish job.
  for (const size of [100, 500, 1000].filter(size => size <= screens.length)) {
    const campaign = await draftCampaign(admin, run, `group${size}`)
    check(await activate(admin, campaign.id, screens[0]!.id), 'group campaign not activated')
    const job = await publishJob(admin, campaign.id, `${size === 1000 ? 'all' : size === 500 ? 'g500' : 'g100'}-${run}`)
    const stored = await prisma.displayCampaignAssignment.count({ where: { campaignId: campaign.id, active: true } })
    check(stored === Math.min(size, screens.length), `publish to ${size} assigned ${stored}`)
    outcome[`publish${size}`] = { ...job, assigned: stored, sampleManifestSeconds: await reaches(screens.slice(0, size).filter((_, index) => index % Math.ceil(size / 50) === 0), campaign.id, true) }
    // Bulk update: take 100 off again.
    check((await setScreens(admin, campaign.id, { removeScreenIds: screens.slice(0, 100).map(screen => screen.id) })).ok, 'bulk removal refused')
  }

  // Five campaigns published at once to the whole fleet.
  const many = await Promise.all(Array.from({ length: 5 }, (_, index) => draftCampaign(admin, run, `concurrent${index}`)))
  for (const campaign of many) check(await activate(admin, campaign.id, screens[0]!.id), 'concurrent campaign not activated')
  const started = Date.now()
  const jobs = await Promise.all(many.map(campaign => publishJob(admin, campaign.id, `all-${run}`)))
  const assigned = await prisma.displayCampaignAssignment.count({ where: { campaignId: { in: many.map(campaign => campaign.id) }, active: true } })
  check(assigned === 5 * screens.length, `concurrent publishing assigned ${assigned} of ${5 * screens.length}`)
  outcome.concurrent = { campaigns: 5, seconds: (Date.now() - started) / 1000, assigned, refused: jobs.reduce((sum, job) => sum + job.refused, 0) }
  for (const campaign of [...many]) await setStatus(admin, campaign.id, 'PAUSED')

  const commandCounts = await prisma.displayCommand.groupBy({ by: ['status'], where: { commandType: 'SYNC_MANIFEST' }, _count: { _all: true } })
  outcome.syncCommands = Object.fromEntries(commandCounts.map(item => [item.status, item._count._all]))
  return outcome
}
