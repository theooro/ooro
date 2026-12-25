import assert from 'node:assert/strict'
import test from 'node:test'
import { creativeTypeMatchesWidget, keyboardMoveLayoutZoneGeometry, moveLayoutZoneGeometry, normalizedPixelRect, pointerDeltaToLayoutUnits, resizeLayoutZoneGeometry, standardPixelGeometry, standardV3Draft, validateLayoutDraft } from './layout-studio.js'
import { canAdmin } from './admin-auth.js'

test('layout mutation authorization excludes read-only support and finance roles', () => {
  assert.equal(canAdmin('ADMIN', 'device:write'), true)
  assert.equal(canAdmin('OPERATIONS', 'device:write'), true)
  assert.equal(canAdmin('SUPPORT', 'device:write'), false)
  assert.equal(canAdmin('FINANCE', 'device:write'), false)
})

test('Standard V3 resolves to the documented 1280x720 pixel geometry', () => {
  assert.deepEqual(standardPixelGeometry(1280, 720), {
    mainAd: { x: 0, y: 0, width: 1024, height: 612 },
    sponsoredAd: { x: 0, y: 612, width: 1024, height: 108 },
    qrOffer: { x: 1024, y: 0, width: 256, height: 360 },
    navigation: { x: 1024, y: 360, width: 256, height: 360 },
  })
})

test('normalized custom zone edge rounding matches native renderer golden vectors', () => {
  assert.deepEqual(normalizedPixelRect({ x: 0, y: 0, width: .8, height: .85 }, 854, 480), { x: 0, y: 0, width: 683, height: 408 })
  assert.deepEqual(normalizedPixelRect({ x: .8, y: .5, width: .2, height: .5 }, 1920, 1080), { x: 1536, y: 540, width: 384, height: 540 })
})

test('pointer movement stays normalized across CSS zoom levels', () => {
  for (const zoom of [0.65, 1, 1.25]) {
    const renderedWidth = 1000 * zoom
    const renderedHeight = 562.5 * zoom
    const delta = pointerDeltaToLayoutUnits(100 * zoom, 56.25 * zoom, renderedWidth, renderedHeight)
    assert.ok(Math.abs(delta.x - 0.1) < 1e-9)
    assert.ok(Math.abs(delta.y - 0.1) < 1e-9)
  }
})

test('drag geometry snaps and clamps to the canvas after snapping', () => {
  const moved = moveLayoutZoneGeometry({ x: 0.8, y: 0.7, width: 0.2, height: 0.3 }, 0.5, 0.5)
  assert.deepEqual(moved, { x: 0.8, y: 0.7, width: 0.2, height: 0.3 })
  const snapped = moveLayoutZoneGeometry({ x: 0.123, y: 0.234, width: 0.2, height: 0.3 }, 0.012, 0.017)
  assert.deepEqual(snapped, { x: 0.14, y: 0.25, width: 0.2, height: 0.3 })
})

test('resize geometry respects minimum size and canvas boundaries', () => {
  const bounded = resizeLayoutZoneGeometry({ x: 0.9, y: 0.9, width: 0.1, height: 0.1 }, 0.5, 0.5)
  assert.ok(Math.abs(bounded.width - 0.1) < 1e-9)
  assert.ok(Math.abs(bounded.height - 0.1) < 1e-9)
  assert.deepEqual(resizeLayoutZoneGeometry({ x: 0.2, y: 0.3, width: 0.2, height: 0.2 }, -0.5, -0.5), { x: 0.2, y: 0.3, width: 0.05, height: 0.05 })
})

test('keyboard movement uses documented normal and shifted increments and clamps', () => {
  const initial = { x: 0.1, y: 0.2, width: 0.5, height: 0.5 }
  assert.ok(Math.abs(keyboardMoveLayoutZoneGeometry(initial, 'ArrowRight').x - 0.105) < 1e-9)
  assert.ok(Math.abs(keyboardMoveLayoutZoneGeometry(initial, 'ArrowRight', true).x - 0.12) < 1e-9)
  assert.equal(keyboardMoveLayoutZoneGeometry({ ...initial, x: 0.5 }, 'ArrowRight', true).x, 0.5)
  assert.ok(Math.abs(keyboardMoveLayoutZoneGeometry(initial, 'ArrowDown').y - 0.205) < 1e-9)
})

test('Standard V3 is valid and rejects geometry edits', () => {
  const standard = standardV3Draft()
  assert.deepEqual(validateLayoutDraft(standard).issues, [])
  standard.zones[0].geometry.width = .7
  assert.ok(validateLayoutDraft(standard).issues.some(issue => issue.code === 'STANDARD_LOCKED'))
})

test('Standard V3 cannot hide or crop a zone or target portrait dimensions', () => {
  const hidden = standardV3Draft()
  hidden.zones[0]!.visible = false
  assert.ok(validateLayoutDraft(hidden).issues.some(issue => issue.code === 'STANDARD_LOCKED'))

  const cropped = standardV3Draft()
  cropped.zones[0]!.fit = 'CENTER_CROP'
  assert.ok(validateLayoutDraft(cropped).issues.some(issue => issue.code === 'STANDARD_LOCKED'))

  const portrait = standardV3Draft()
  portrait.target = { width: 720, height: 1280 }
  assert.ok(validateLayoutDraft(portrait).issues.some(issue => issue.code === 'STANDARD_LOCKED'))
})

test('custom zone geometry is normalized and creative references stay Scheduler-owned', () => {
  const draft = standardV3Draft()
  draft.mode = 'CUSTOM'
  draft.preset = 'CUSTOM_CANVAS'
  draft.zones = [{ ...draft.zones[0], geometry: { x: .8, y: 0, width: .3, height: 1 }, contentBinding: { kind: 'APPROVED_CREATIVE' } }]
  const issues = validateLayoutDraft(draft).issues
  assert.ok(issues.some(issue => issue.code === 'ZONE_OUT_OF_BOUNDS'))
  assert.ok(issues.some(issue => issue.code === 'SCHEDULER_OWNS_SLOT_CONTENT'))
})

test('Layout Studio rejects creative rotation references and does not alter Standard V3', () => {
  const standard = standardV3Draft()
  const unchanged = structuredClone(standard)
  const custom = structuredClone(standard)
  custom.mode = 'CUSTOM'; custom.preset = 'CUSTOM_CANVAS'; custom.profileId = 'OORO_PREMIUM'
  custom.zones = [{ ...custom.zones[0]!, id: 'rotating-image', type: 'IMAGE', contentBinding: { kind: 'NONE' }, rotation: { version: 1, mode: 'SEQUENTIAL', items: [
    { referenceId: '00000000-0000-4000-8000-000000000001', durationSeconds: 3 },
    { referenceId: '00000000-0000-4000-8000-000000000002', durationSeconds: 3600 },
  ] } }]
  const valid = validateLayoutDraft(custom)
  assert.ok(valid.draft)
  assert.ok(valid.issues.some(issue => issue.code === 'SCHEDULER_OWNS_SLOT_CONTENT'))
  const invalidDuration = structuredClone(custom)
  invalidDuration.zones[0]!.rotation!.items[0]!.durationSeconds = 2
  assert.ok(validateLayoutDraft(invalidDuration).issues.some(issue => issue.code === 'SCHEMA_INVALID'))
  const unsupported = structuredClone(custom)
  unsupported.zones[0]!.type = 'VIDEO'
  assert.ok(validateLayoutDraft(unsupported).issues.some(issue => issue.code === 'ROTATION_UNSUPPORTED_ZONE'))
  assert.deepEqual(validateLayoutDraft(standard).issues, [])
  assert.deepEqual(standard, unchanged)
})

test('custom publishing is blocked until the target runtime profile is certified', () => {
  const draft = standardV3Draft()
  draft.mode = 'CUSTOM'
  draft.preset = 'GRID'
  draft.zones = ['VIDEO', 'NAVIGATION_MAP', 'WEATHER'].map((type, index) => ({
    id: `zone-${index}`, type: type as 'VIDEO' | 'NAVIGATION_MAP' | 'WEATHER', label: type, schemaVersion: 1,
    geometry: { x: 0, y: index / 3, width: 1, height: 1 / 3 }, zIndex: index, fit: 'FIT', contentBinding: { kind: 'NONE' }, visible: true,
  }))
  assert.ok(validateLayoutDraft(draft).issues.some(issue => issue.code === 'CAPABILITY_PROFILE_UNVERIFIED'))
})

test('custom layout limits video decoders and billable ad slots', () => {
  const draft = standardV3Draft()
  draft.mode = 'CUSTOM'; draft.preset = 'GRID'; draft.profileId = 'OORO_PREMIUM'
  draft.zones = [
    { ...draft.zones[0]!, id: 'video-1', type: 'VIDEO', geometry: { x: 0, y: 0, width: .5, height: 1 } },
    { ...draft.zones[0]!, id: 'video-2', type: 'VIDEO', geometry: { x: .5, y: 0, width: .5, height: 1 } },
  ]
  const issues = validateLayoutDraft(draft).issues
  assert.ok(issues.some(issue => issue.code === 'VIDEO_DECODER_BUDGET_EXCEEDED'))
  draft.zones = [
    { ...draft.zones[0]!, id: 'main-1', type: 'MAIN_AD', geometry: { x: 0, y: 0, width: .5, height: 1 } },
    { ...draft.zones[1]!, id: 'main-2', type: 'MAIN_AD', geometry: { x: .5, y: 0, width: .5, height: 1 } },
  ]
  assert.ok(validateLayoutDraft(draft).issues.some(issue => issue.code === 'MULTIPLE_MAIN_AD_ZONES'))
})

test('creative media type must match the custom widget and sponsor remains image-only', () => {
  assert.equal(creativeTypeMatchesWidget('MAIN_AD', 'VIDEO'), true)
  assert.equal(creativeTypeMatchesWidget('IMAGE', 'IMAGE'), true)
  assert.equal(creativeTypeMatchesWidget('VIDEO', 'IMAGE'), false)
  assert.equal(creativeTypeMatchesWidget('LOGO', 'VIDEO'), false)
  assert.equal(creativeTypeMatchesWidget('SPONSORED_AD', 'IMAGE'), true)
  assert.equal(creativeTypeMatchesWidget('SPONSORED_AD', 'VIDEO'), false)
  assert.equal(creativeTypeMatchesWidget('TEXT', 'IMAGE'), false)
})

test('custom layout bounds map, ticker, QR and weather widget instances', () => {
  const draft = standardV3Draft()
  draft.mode = 'CUSTOM'; draft.preset = 'GRID'; draft.profileId = 'OORO_PREMIUM'
  draft.zones = ['NAVIGATION_MAP', 'NAVIGATION_MAP'].map((type, index) => ({
    id: `map-${index}`, type: type as 'NAVIGATION_MAP', label: type, schemaVersion: 1,
    geometry: { x: index * .5, y: 0, width: .5, height: 1 }, zIndex: index, fit: 'FIT' as const,
    contentBinding: { kind: 'NONE' as const }, visible: true,
  }))
  assert.ok(validateLayoutDraft(draft).issues.some(issue => issue.code === 'WIDGET_BUDGET_EXCEEDED'))
})

test('overlapping active zones are rejected while intentional text overlays remain valid', () => {
  const draft = standardV3Draft()
  draft.mode = 'CUSTOM'; draft.preset = 'CUSTOM_CANVAS'; draft.profileId = 'OORO_PREMIUM'
  draft.zones = [
    { ...draft.zones[0]!, id: 'media', geometry: { x: 0, y: 0, width: .7, height: .7 } },
    { ...draft.zones[1]!, id: 'other-media', geometry: { x: .6, y: .6, width: .3, height: .3 } },
    { ...draft.zones[2]!, id: 'label', type: 'TEXT', geometry: { x: .1, y: .1, width: .2, height: .1 } },
  ]
  assert.ok(validateLayoutDraft(draft).issues.some(issue => issue.code === 'ZONE_OVERLAP'))
  draft.zones.splice(1, 1)
  assert.equal(validateLayoutDraft(draft).issues.some(issue => issue.code === 'ZONE_OVERLAP'), false)
})

test('Standard V3 publishes only at the player resolution', () => {
  const draft = standardV3Draft()
  const issues = validateLayoutDraft({ ...draft, target: { ...draft.target, width: 1920, height: 1080 } }).issues
  assert.ok(issues.some(issue => issue.code === 'STANDARD_LOCKED'))
})
