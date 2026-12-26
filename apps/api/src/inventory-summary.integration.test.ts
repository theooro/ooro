import assert from 'node:assert/strict'
import test from 'node:test'
import { randomUUID } from 'node:crypto'
import { prisma } from './prisma.js'
import { inventorySummary } from './domain/inventory-summary.js'

const enabled = process.env.OORO_DELIVERY_TESTS === 'true' && /ooro_test/.test(process.env.DATABASE_URL ?? '')

test('inventory totals count every allocation of the screens shown', { skip: !enabled }, async () => {
  const run = randomUUID().slice(0, 8)
  const screens = Array.from({ length: 250 }, (_, index) => ({ id: randomUUID(), deviceId: `inventory-${run}-${index}`, name: `Inventory ${run} ${String(index).padStart(3, '0')}`, vehicleId: randomUUID() }))
  const ids: string[] = screens.map(item => item.id)
  const from = new Date('2099-05-01T00:00:00Z')
  // A city of their own, so screens left by test files sharing the database are not counted.
  const city = `Inventory city ${run}`
  const user = await prisma.user.create({ data: { name: 'Inventory driver', email: `inventory-${run}@example.test`, driver: { create: { city } } }, include: { driver: true } })
  await prisma.vehicle.createMany({ data: screens.map((screen, index) => ({ id: screen.vehicleId, driverId: user.driver!.id, type: 'AUTO', registrationNumber: `INV-${run}-${index}`, manufacturer: 'Test', model: 'Test' })) })
  await prisma.display.createMany({ data: screens })
  // 250 screens × 30 slots = 7,500 allocations, more than any single page.
  await prisma.inventoryAllocation.createMany({ data: ids.flatMap(screenId => Array.from({ length: 30 }, (_, slot) => ({ campaignId: randomUUID(), screenId, date: from, slot, rate: slot < 20 ? 10 : null, status: slot < 5 ? 'HELD' : 'RESERVED', pricingSource: slot === 0 ? 'PREMIUM_PLUS' : null }))) })
  try {
    const summary = await inventorySummary(prisma, { from, city })
    assert.deepEqual([summary.activeScreens, summary.paidSlots, summary.reservedSlots, summary.premiumSlots], [250, 5000, 6250, 250])
    assert.equal(summary.commercialCapacity, 250 * 28 * 30)
    assert.equal(summary.revenuePerPaidSlotDay, 10)
    assert.equal(summary.revenuePerActiveScreenDay, 50_000 / (250 * 30))
    assert.deepEqual([summary.screens.length, summary.screens[0]!.allocations], [100, 30])
  } finally {
    await prisma.inventoryAllocation.deleteMany({ where: { screenId: { in: ids } } })
    await prisma.display.deleteMany({ where: { id: { in: ids } } })
    await prisma.vehicle.deleteMany({ where: { driverId: user.driver!.id } })
    await prisma.user.delete({ where: { id: user.id } })
  }
})
