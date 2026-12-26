import { consentHash } from './domain/driver-consent.js'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID, createHmac } from 'node:crypto'
import { app } from './server.js'
import { prisma as db } from './prisma.js'
import { hashSecret, issueTokens } from './http.js'
import { config } from './config.js'

const enabled =
  process.env.OORO_DELIVERY_TESTS === 'true' &&
  new URL(process.env.DATABASE_URL!).pathname === '/ooro_test'
test(
  'driver switch, GNSS, captured recharge and single funded playback',
  { skip: !enabled },
  async (t) => {
    const point = { latitude: 12, longitude: 77 }
    process.env.OORO_RADIUS_POLICY = JSON.stringify({
      ...point,
      version: 1, allocation: 'EMPTY_PRIMARY_ONLY', billing: 'COMPLETED_PLAY',
      overlap: 'LEAST_RECENTLY_SERVED', entryMarginMeters: 15, coverageMeters: 3000,
      radii: [500],
      pricePaise: 100,
      maxAgeSeconds: 30,
      maxAccuracyMeters: 20,
    })
    Object.assign(config, {
      razorpayWebhookSecret: 'fixture',
      razorpayMode: 'test',
      razorpayKeyId: 'rzp_test_fixture',
      razorpayKeySecret: 'fixture',
    })
    const order = randomUUID()
    t.mock.method(globalThis, 'fetch', async () =>
      Response.json({ id: order, currency: 'INR', amount: 100 }),
    )
    async function call(
      token: string,
      url: string,
      payload?: object,
      status = 200,
    ) {
      const res = await app.inject({
        url,
        method: payload ? 'POST' : 'GET',
        headers: { authorization: 'Bearer ' + token },
        payload,
      })
      assert.equal(res.statusCode, status, url + ' ' + res.body)
      return res.json().data
    }
    const admin = await db.user.create({
      data: { role: 'ADMIN', accountStatus: 'ACTIVE' },
    })
    const ops = (await issueTokens(admin.id, 'ADMIN', undefined, { mfaVerifiedAt: new Date() })).accessToken
    async function makeDriver() {
      const d = await db.driver.create({
        data: {
          onboardingStatus: 'APPROVED',
          user: { create: { accountStatus: 'ACTIVE' } },
        },
      })
      return {
        driverId: d.id,
        token: (await issueTokens(d.userId, 'DRIVER', d.id)).accessToken,
      }
    }
    const first = await makeDriver(),
      second = await makeDriver()
    async function enroll(d: typeof first) {
      const vehicle = await db.vehicle.create({
        data: {
          driverId: d.driverId,
          type: 'AUTO',
          registrationNumber: randomUUID(),
          manufacturer: 'A',
          model: 'B',
          status: 'ACTIVE',
        },
      })
      const pairingCode = randomUUID().replaceAll('-', '').toUpperCase()
      const screen = await db.display.create({
        data: {
          deviceId: randomUUID(),
          name: 'test',
          state: 'READY',
          pairingCodes: { create: { codeHash: hashSecret(pairingCode), codeLast4: pairingCode.slice(-4), expiresAt: new Date(Date.now()+60000) } },
          supportsDeliveryQuota: true,
          zoneConfig: { create: { layoutContractVersion: 1, layoutType: 'FULLSCREEN_AD' } },
          tags: ['radius-v1', 'dim-floor-40', 'dim-max-85'],
          lastHeartbeatAt: new Date(),
          vehicleId: vehicle.id,
        },
      })
      const pairings = await Promise.all([1,2].map(() => app.inject({
        method:'POST',url:'/api/device/pair',payload:{pairingCode,deviceId:randomUUID()}
      })))
      // A concurrent serializable write can conflict before the losing request sees consumption.
      assert.equal(pairings.filter(r => r.statusCode === 200).length, 1)
      assert.ok(pairings.some(r => r.statusCode === 400 || r.statusCode === 409))
      const replay = await app.inject({ method:'POST', url:'/api/device/pair', payload:{pairingCode, deviceId:randomUUID()} })
      assert.equal(replay.statusCode, 400)
      const device = pairings.find(r=>r.statusCode===200)!.json().data.deviceToken
      const manifest = await call(device, '/api/device/manifest')
      assert.equal(manifest.screenId,screen.id)
      assert.equal(manifest.radius.policyVersion, 1)
      assert.ok(Date.parse(manifest.validUntil)>Date.parse(manifest.generatedAt))
      await call(randomUUID(), '/api/device/manifest',undefined,401)
      const pair = { vehicleId: vehicle.id, displayId: screen.id, grant: true }
      const access = await call(ops, '/api/admin/v1/access', {
        ...pair,
        driverId: d.driverId,
      })
      await db.driverConsentEvent.createMany({ data: (['LOCATION', 'DATA_PROCESSING'] as const).map(purpose => ({ driverId: d.driverId, purpose, version: 1, locale: 'en', contentHash: consentHash(purpose, 'en'), action: 'GRANTED', source: 'TEST' })) })
      const shift = await call(d.token, '/api/v1/driver/switch', {
        accessId: access.id,
        expectedShiftId: null,
      })
      return { device, pair, shift }
    }
    const { device, pair, shift } = await enroll(first)
    const at = () => new Date().toISOString()
    const standardProof = {
      eventId: randomUUID(), startedAt: new Date(Date.now() - 2000).toISOString(), endedAt: at(),
      expectedDuration: 6, actualDuration: 2, playbackCompleted: false, manifestVersion: 47,
    }
    const ingest = '/api/device/proof-of-play'
    for (let attempt = 0; attempt < 2; attempt++) {
      const receipt = await call(device, ingest, { events: [standardProof] })
      assert.deepEqual(receipt.acceptedEventIds, [standardProof.eventId])
    }
    await call(device, ingest, { events: [{ ...standardProof, manifestVersion: 48 }] }, 409)
    await call(device, ingest, { events: [{ ...standardProof, startedAt: new Date(0).toISOString() }] }, 409)
    assert.equal(await db.proofOfPlay.count({ where: { proofId: standardProof.eventId } }), 1)
    const adminGrant = '/api/admin/v1/location-grants'
    const permission = {
      action: 'ISSUE',
      partner: 'test',
      fields: ['accuracyMeters'],
      shiftId: shift.id,
      ttlMinutes: 10,
    }
    await call(ops, adminGrant, permission, 403)
    const root = await db.user.create({
      data: { role: 'SUPER_ADMIN', accountStatus: 'ACTIVE' },
    })
    const superToken = (await issueTokens(root.id, 'SUPER_ADMIN', undefined, { mfaVerifiedAt: new Date() })).accessToken
    const grant = await call(superToken, adminGrant, permission)
    await db.displayLocationEvent.create({
      data: {
        displayId: pair.displayId,
        ...point,
        occurredAt: new Date(),
        accuracyMeters: 5,
      },
    })
    assert.deepEqual(await call(grant.token, '/api/v1/partner/location'), {
      accuracyMeters: 5,
    })
    await call(grant.token, '/api/v1/partner/location', undefined, 429)
    await call(superToken, adminGrant, { action: 'REVOKE', id: grant.id })
    await call(grant.token, '/api/v1/partner/location', undefined, 403)
    const event = {
      eventId: randomUUID(),
      eventType: 'PLAY_STARTED',
      timestamp: at(),
    }
    const ack = await call(device, '/api/playback/events', {
      events: [event, event, {}, { ...event, eventType: 'FAILED' }],
    })
    assert.deepEqual(
      ack.results.map((v: { status: string }) => v.status),
      ['ACCEPTED', 'DUPLICATE', 'INVALID', 'CONFLICT'],
    )
    const lost = await call(device, '/api/v1/device/passenger', {
      action: 'LOST_ITEM',
    })
    const dim = await call(device, '/api/v1/device/passenger', {
      action: 'DIM_REQUEST',
    })
    await call('', '/api/v1/passenger', { token: dim.token })
    assert.equal(
      (await call(first.token, '/api/v1/driver/requests')).requests.length,
      1,
    )
    assert.equal(
      await db.displayCommand.count({ where: { displayId: pair.displayId } }),
      0,
    )
    const consent = (action: string) => db.driverConsentEvent.createMany({
      data: ['LOCATION', 'DATA_PROCESSING'].map((purpose) => ({
        driverId: first.driverId,
        purpose,
        version: 1,
        locale: 'en',
        contentHash: consentHash(purpose as 'LOCATION' | 'DATA_PROCESSING', 'en'),
        action,
        source: 'TEST',
      })),
    })
    await consent('GRANTED')
    const schedule = { displayId: pair.displayId, requestId: randomUUID(), day: 75, night: 45, start: 360, end: 1080 }
    const brightness = '/api/admin/v1/brightness'
    await call(ops, brightness, { ...schedule, night: 39 }, 409)
    await call(ops, brightness, { ...schedule, day: 86 }, 409)
    await call(ops, brightness, { ...schedule, end: 360 }, 409)
    const queued = await call(ops, brightness, schedule)
    assert.equal(queued.status, 'QUEUED')
    assert.equal((await call(ops, brightness, schedule)).id, queued.id)
    await call(ops, brightness, { ...schedule, day: 65 }, 409)
    const dimCommand = await call(first.token, '/api/v1/driver/dim', {
      shiftId: shift.id,
    })
    assert.equal(dimCommand.payload.minimumPercent, 40)
    const dimAudit = await db.auditLog.findFirst({ where: { action: 'TEMPORARY_DIM_QUEUED', entityId: dimCommand.displayId } })
    assert.equal(dimAudit?.actorRole, 'DRIVER')
    assert.equal((dimAudit?.after as { commandId?: string } | null)?.commandId, dimCommand.id)
    const dimDetail = dimAudit?.after as Record<string, unknown>
    assert.equal(dimDetail.vehicleId, shift.vehicleId)
    assert.equal(dimDetail.reductionPercent, 10)
    assert.equal(dimDetail.minimumPercent, 40)
    // Neither an unassigned driver nor a screen credential can dim this screen.
    await call(second.token, '/api/v1/driver/dim', { shiftId: shift.id }, 409)
    await call(device, '/api/v1/driver/dim', { shiftId: shift.id }, 401)
    assert.equal(await db.displayCommand.count({ where: { displayId: dimCommand.displayId, commandType: 'TEMPORARY_DIM' } }), 1)
    await call(first.token, '/api/v1/driver/dim', { shiftId: shift.id }, 429)
    const ride = await call(first.token, '/api/v1/driver/rides', {
      shiftId: shift.id,
      requestId: randomUUID(),
      startedAt: at(),
      provider: 'manual',
    })
    const batch = {
      rideId: ride.id,
      points: [
        { ...point, sampleId: randomUUID(), accuracy: 5, occurredAt: at() },
        {},
      ],
      completedAt: at(),
    }
    for (let n = 0; n < 2; n++)
      assert.deepEqual(
        (await call(first.token, '/api/v1/driver/sync', batch)).results.map(
          (x: { accepted: boolean }) => x.accepted,
        ),
        [true, false],
      )
    const summaryUrl = '/api/admin/v1/shifts?displayId=' + pair.displayId + '&summary=1'
    const summary = await call(ops, summaryUrl)
    assert.equal(summary.phoneGps.status, 'FRESH')
    assert.ok(!JSON.stringify(summary).includes('latitude'))
    assert.ok(!JSON.stringify(summary).includes('driverId'))
    const polls = await Promise.all([1,2].map(() => call(device, '/api/device/commands')))
    assert.equal(polls.flat().filter(c => c.id === dimCommand.id).length, 1)
    for (let n = 0; n < 2; n++)
      await call(device, '/api/device/commands/' + queued.id + '/ack', { status: 'SUCCEEDED' })
    const outcomes = await db.auditLog.findMany({ where: { action: 'BRIGHTNESS_ACKNOWLEDGED', entityId: dimCommand.displayId } })
    assert.equal(outcomes.length, 1)
    assert.deepEqual(outcomes[0]!.after, { commandId: queued.id, commandType: 'WINDOW_SCHEDULE' })
    await consent('WITHDRAWN')
    assert.equal(
      (await call(first.token, '/api/v1/driver/sync', batch)).trackingAllowed,
      false,
    )
    assert.equal((await call(ops, summaryUrl)).phoneGps.status, 'MISSING')
    assert.equal(await db.rideLocation.count({ where: { rideId: ride.id } }), 1)
    await db.driverConsentEvent.createMany({ data: (['LOCATION', 'DATA_PROCESSING'] as const).map(purpose => ({ driverId: second.driverId, purpose, version: 1, locale: 'en', contentHash: consentHash(purpose, 'en'), action: 'GRANTED', source: 'TEST' })) })
    const access = await call(ops, '/api/admin/v1/access', {
      ...pair,
      driverId: second.driverId,
    })
    await call(
      second.token,
      '/api/v1/driver/switch',
      { accessId: access.id, expectedShiftId: null },
      409,
    )
    await call(second.token, '/api/v1/driver/switch', {
      accessId: access.id,
      expectedShiftId: shift.id,
    })
    await call(first.token, '/api/v1/driver/dim', { shiftId: shift.id }, 409)
    await call(device, '/api/device/commands/' + dimCommand.id + '/ack', { status: 'SUCCEEDED' }, 409)
    const reportInput = {
      token: lost.token,
      description: 'bag',
      contact: 'private',
    }
    await call('', '/api/v1/passenger', reportInput)
    await call('', '/api/v1/passenger', reportInput, 404)
    const cases = await call(ops, '/api/admin/v1/passenger')
    assert.equal(
      cases.find((c: { shift: { id: string } }) => c.shift.id === shift.id)
        .shift.driverId,
      first.driverId,
    )
    assert.equal(
      (await call(second.token, '/api/v1/driver/requests')).requests.length,
      0,
    )
    const other = await enroll(first)
    const web = randomUUID(),
      email = web + '@example.test'
    const account = await db.webAccount.create({
      data: {
        name: 'test',
        email,
        passwordHash: 'unused',
        accountType: 'BRAND',
      },
    })
    const org = await db.organization.create({
      data: {
        name: 'test',
        type: 'BRAND',
        verificationStatus: 'VERIFIED',
        members: { create: { userId: account.id } },
      },
    })
    await db.webSession.create({
      data: {
        ownerEmail: email,
        tokenHash: hashSecret(web),
        expiresAt: new Date(Date.now() + 60000),
      },
    })
    const base = '/api/v1/smb/',
      review = '/api/admin/v1/radius'
    await call(web, base + 'application', { business: 'Local' })
    await call(web, base + 'wallet', undefined, 403)
    await call(ops, review, {
      kind: 'business',
      id: account.id,
      status: 'APPROVED',
    })
    const recharge = { rupees: 1, requestId: randomUUID() }
    for (let i = 0; i < 2; i++)
      assert.equal(
        (await call(web, base + 'recharge', recharge)).orderId,
        order,
      )
    await call(web, base + 'recharge', { ...recharge, rupees: 2 }, 409)
    const raw = JSON.stringify({
      event: 'payment.captured',
      payload: {
        payment: {
          entity: {
            id: randomUUID(),
            order_id: order,
            status: 'captured',
            amount: 100,
            currency: 'INR',
          },
        },
      },
    })
    for (const secret of ['bad', 'fixture', 'fixture']) {
      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/webhooks/radius',
        payload: raw,
        headers: {
          'content-type': 'application/json',
          'x-razorpay-signature': createHmac('sha256', secret)
            .update(raw)
            .digest('hex'),
        },
      })
      assert.equal(res.statusCode, secret === 'bad' ? 401 : 200, res.body)
    }
    assert.equal((await call(web, base + 'wallet')).availablePaise, '100')
    const creative = await db.creativeSubmission.create({
      data: {
        organizationId: org.id,
        submitterUserId: account.id,
        submitterEmail: email,
        fileName: 'a.jpg',
        type: 'IMAGE',
        status: 'APPROVED',
        storageKey: 'a',
        url: 'https://example.test/a',
        checksum: 'a'.repeat(64),
        mimeType: 'image/jpeg',
        sizeBytes: 12n,
        durationSeconds: 1,
      },
    })
    const booking = {
      requestId: randomUUID(),
      ...point,
      radiusMeters: 500,
      creativeId: creative.id,
      startsAt: at(),
      endsAt: new Date(Date.now() + 60000).toISOString(),
      budgetPaise: 200,
    }
    await call(web, base + 'bookings', { ...booking, budgetPaise: 99 }, 409)
    await db.creativeSubmission.update({ where: { id: creative.id }, data: { status: 'REJECTED' } })
    await call(web, base + 'bookings', booking, 409)
    await db.creativeSubmission.update({ where: { id: creative.id }, data: { status: 'APPROVED' } })
    const concurrent = await Promise.all([booking, booking].map(payload =>
      app.inject({ method: 'POST', url: base + 'bookings', headers: { authorization: 'Bearer ' + web }, payload })))
    assert.ok(concurrent.some(res => res.statusCode === 200))
    assert.ok(concurrent.every(res => [200, 409].includes(res.statusCode)))
    const b = await call(web, base + 'bookings', booking)
    assert.equal(await db.radiusBooking.count({ where: { accountId: account.id } }), 1)
    await call(ops, review, { kind: 'booking', id: b.id, status: 'LIVE' })
    const gps = () => ({
      ...point,
      source: 'GNSS',
      accuracyMeters: 5,
      occurredAt: at(),
    })
    const permit = '/api/v1/device/radius/permit',
      proof = '/api/v1/device/radius/proof'
    await call(
      device,
      permit,
      {
        requestId: randomUUID(),
        gps: { ...gps(), occurredAt: new Date(0).toISOString() },
      },
      409,
    )
    assert.ok(
      (
        await call(device, permit, {
          requestId: randomUUID(),
          gps: { ...gps(), latitude: 13 },
        })
      ).fallback,
    )
    assert.ok((await call(device, permit, { requestId: randomUUID(), manifestVersion: -1, gps: gps() })).fallback)
    await call(device, permit, { requestId: randomUUID(), policyVersion: 2, gps: gps() }, 409)
    await call(device, permit, { requestId: randomUUID(), gps: { ...gps(), accuracyMeters: 21 } }, 409)
    for (const latitude of [12.0044, 12.0045, 12.0044]) {
      assert.ok((await call(device, permit, { requestId: randomUUID(), gps: { ...gps(), latitude } })).fallback)
    }
    await call(ops, review, { kind: 'business', id: account.id, status: 'SUSPENDED' })
    await call(web, base + 'bookings', booking, 403)
    await call(web, base + 'wallet', undefined, 403)
    await call(ops, review, { kind: 'booking', id: b.id, status: 'LIVE' }, 403)
    await call(ops, review, { kind: 'business', id: account.id, status: 'APPROVED' })
    await call(ops, review, { kind: 'booking', id: b.id, status: 'LIVE' })
    // Isolate schedule and review checks while there is still money and no competing fill.
    const expectFallback = async () => assert.equal(
      (await call(device, permit, { requestId: randomUUID(), gps: gps() })).fallback, true,
    )
    await db.radiusBooking.update({ where: { id: b.id }, data: {
      startsAt: new Date(Date.now() - 60000), endsAt: new Date(Date.now() - 1000),
    } })
    await expectFallback()
    await call(ops, review, { kind: 'booking', id: b.id, status: 'LIVE' }, 409)
    await db.radiusBooking.update({ where: { id: b.id }, data: {
      startsAt: new Date(Date.now() + 30000), endsAt: new Date(booking.endsAt),
    } })
    await expectFallback()
    await db.radiusBooking.update({ where: { id: b.id }, data: { startsAt: new Date(booking.startsAt) } })
    await db.creativeSubmission.update({ where: { id: creative.id }, data: { status: 'REJECTED' } })
    await expectFallback()
    await db.creativeSubmission.update({ where: { id: creative.id }, data: { status: 'APPROVED' } })
    assert.equal(await db.radiusPermit.count({ where: { bookingId: b.id } }), 0)
    const overlapping = await call(web, base + 'bookings', { ...booking, requestId: randomUUID() })
    await call(ops, review, { kind: 'booking', id: overlapping.id, status: 'LIVE' })
    const expired = await call(device, permit, { requestId: randomUUID(), gps: gps() })
    assert.equal(expired.bookingId, b.id)
    assert.equal(expired.policyVersion, 1)
    assert.equal(expired.allocation, 'EMPTY_PRIMARY_ONLY')
    assert.equal((await call(web, base + 'wallet')).availablePaise, '0')
    await db.radiusPermit.update({ where: { id: expired.permitId }, data: { expiresAt: new Date(Date.now() - 1) } })
    assert.equal((await call(web, base + 'wallet')).availablePaise, '100')
    const devices = [device, other.device]
    const attempts = await Promise.all(
      devices.map((token) =>
        app.inject({
          method: 'POST',
          url: permit,
          headers: { authorization: 'Bearer ' + token },
          payload: { requestId: randomUUID(), gps: gps() },
        }),
      ),
    )
    const wins = attempts.filter((a) => a.json().data?.permitId)
    assert.equal(wins.length, 1, attempts.map((a) => a.body).join())
    const winner = devices[attempts.indexOf(wins[0])]
    const { permitId, bookingId, manifestVersion } = wins[0].json().data
    await new Promise((resolve) => setTimeout(resolve, 1050))
    const body = {
      permitId,
      creativeId: creative.id,
      checksum: 'a'.repeat(64),
      zone: 'RADIUS_FILL',
      eventId: randomUUID(),
      durationMs: 1000,
      bookingId, manifestVersion,
      gps: gps(),
      completedAt: at(),
    }
    await call(
      winner,
      proof,
      { ...body, gps: { ...gps(), accuracyMeters: 100 } },
      409,
    )
    await call(device, proof, { ...body, bookingId: expired.bookingId, manifestVersion: expired.manifestVersion, permitId: expired.permitId }, 409)
    const refusal = await app.inject({ method: 'POST', url: proof,
      headers: { authorization: 'Bearer ' + device, 'x-ooro-proof-ack': '1' },
      payload: { ...body, bookingId: expired.bookingId, manifestVersion: expired.manifestVersion, permitId: expired.permitId } })
    assert.deepEqual(refusal.json().data, { rejected: 'PERMIT_EXPIRED', eventId: body.eventId, permitId: expired.permitId })
    await call(winner, proof, { ...body, bookingId: randomUUID() }, 409)
    await call(winner, proof, { ...body, manifestVersion: -1 }, 409)
    await new Promise(resolve => setTimeout(resolve, 10))
    await call(winner, proof, { ...body, gps: gps() }, 409)
    const accepted = await call(winner, proof, body)
    assert.equal(accepted.eventId, body.eventId)
    assert.ok((await call(winner, proof, body)).duplicate)
    await call(winner, proof, { ...body, creativeId: randomUUID() }, 409)
    const deliveries = (await call(ops, review)).deliveries
    assert.equal(deliveries.filter((d: {eventId: string}) => d.eventId === body.eventId).length, 1)
    assert.equal((await call(web, base + 'wallet')).availablePaise, '0')
    assert.ok(
      (await call(winner, permit, { requestId: randomUUID(), gps: gps() }))
        .fallback,
    )
    const report = await call(web, base + 'report?bookingId=' + b.id)
    const stranger = randomUUID()
    const foreign = await db.webAccount.create({
      data: {
        email: stranger + '@example.test',
        name: 'other',
        accountType: 'BRAND',
        passwordHash: 'unused',
      },
    })
    const foreignOrg = await db.organization.create({
      data: {
        name: 'other',
        type: 'BRAND',
        verificationStatus: 'VERIFIED',
        members: { create: { userId: foreign.id } },
      },
    })
    await db.webSession.create({
      data: {
        ownerEmail: foreign.email,
        tokenHash: hashSecret(stranger),
        expiresAt: new Date(Date.now() + 60000),
      },
    })
    await db.smbApplication.create({
      data: {
        accountId: foreign.id,
        organizationId: foreignOrg.id,
        business: 'foreign',
        status: 'APPROVED',
      },
    })
    await call(stranger, base + 'report?bookingId=' + b.id, undefined, 404)
    await db.display.update({
      where: { id: pair.displayId },
      data: { vehicleId: null },
    })
    assert.equal(
      await db.driverShift.count({
        where: { displayId: pair.displayId, endedAt: null },
      }),
      0,
    )
    const ledger = (await call(web, base + 'wallet')).entries
    assert.equal(ledger.length, 2)
    const reconciliation = await call(ops, review + '?wallet=' + account.id)
    assert.equal(reconciliation.differencePaise, '0')
    assert.equal(reconciliation.entries.length, 2)
    assert.equal(reconciliation.orders.length, 0)
    await call(web, review + '?wallet=' + account.id, undefined, 401)
    assert.equal(ledger.reduce((sum: bigint, entry: {amountPaise: string}) => sum + BigInt(entry.amountPaise), 0n), 0n)
    assert.equal(report.length, 1)
    assert.equal(report[0].manifestVersion, manifestVersion)
    assert.equal(report[0].eventId, body.eventId)
    assert.ok(!('latitude' in report[0]))
    await call(ops, review, { kind: 'booking', id: b.id, status: 'PAUSED' })
    await call(ops, review, { kind: 'booking', id: b.id, status: 'LIVE' }, 409)
  },
)
