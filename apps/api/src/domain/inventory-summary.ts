import { Prisma, type PrismaClient } from '@prisma/client'

const DAYS = 30
const DEFAULT_CONFIG = { totalSlots: 28, commercialSlots: 28, premiumSlots: 0, houseSlots: 0, blockedSlots: 0 }

/**
 * Slot use over the next 30 days for every screen in scope. Totals are computed by the database
 * over all allocations; only the per-screen listing is paged.
 */
export async function inventorySummary(db: PrismaClient, query: { city?: string; from?: Date; skip?: number }) {
  const from = query.from ?? new Date(new Date().toISOString().slice(0, 10))
  const until = new Date(from); until.setUTCDate(until.getUTCDate() + DAYS)
  const where: Prisma.DisplayWhereInput = { state: { notIn: ['DISABLED', 'DELETED'] }, ...(query.city ? { vehicle: { is: { driver: { is: { city: query.city } } } } } : {}) }
  const [activeScreens, configured, page] = await Promise.all([
    db.display.count({ where }),
    db.screenInventoryConfig.aggregate({ where: { screen: where }, _count: { _all: true }, _sum: { totalSlots: true, commercialSlots: true } }),
    db.display.findMany({ where, select: { id: true, name: true, inventoryConfig: true }, orderBy: [{ name: 'asc' }, { id: 'asc' }], skip: query.skip ?? 0, take: 100 }),
  ])
  const unconfigured = activeScreens - configured._count._all
  const totalSlots = (configured._sum.totalSlots ?? 0) + unconfigured * DEFAULT_CONFIG.totalSlots
  const commercialSlots = (configured._sum.commercialSlots ?? 0) + unconfigured * DEFAULT_CONFIG.commercialSlots

  // The screen ids travel as one array, so the fleet can outgrow the bound-parameter limit.
  const ids = (await db.display.findMany({ where, select: { id: true } })).map(item => item.id)
  const [[totals], perScreen] = await Promise.all([
    db.$queryRaw<Array<{ paid: number; reserved: number; premium: number; revenue: number }>>(Prisma.sql`
      SELECT count(rate)::int AS paid, count(*) FILTER (WHERE status = 'RESERVED')::int AS reserved,
        count(*) FILTER (WHERE "pricingSource" = 'PREMIUM_PLUS')::int AS premium, COALESCE(sum(rate), 0)::float8 AS revenue
      FROM "InventoryAllocation" WHERE date >= ${from} AND date < ${until} AND status IN ('HELD', 'RESERVED', 'ACTIVE') AND "screenId" = ANY(${ids}::uuid[])`),
    db.inventoryAllocation.groupBy({ by: ['screenId'], where: { date: { gte: from, lt: until }, status: { in: ['HELD', 'RESERVED', 'ACTIVE'] }, screenId: { in: page.map(item => item.id) } }, _count: { _all: true } }),
  ])
  const { paid: paidSlots, reserved: reservedSlots, premium: premiumSlots, revenue } = totals!
  const commercialCapacity = commercialSlots * DAYS
  const used = new Map(perScreen.map(item => [item.screenId, item._count._all]))
  return {
    activeScreens, totalSlots, commercialSlots, commercialCapacity, paidSlots, reservedSlots, premiumSlots,
    availableCommercialSlots: Math.max(0, commercialCapacity - paidSlots),
    fillRate: commercialCapacity > 0 ? paidSlots / commercialCapacity : 0,
    revenuePerActiveScreenDay: activeScreens ? revenue / (activeScreens * DAYS) : 0,
    revenuePerPaidSlotDay: paidSlots ? revenue / paidSlots : 0,
    screens: page.map(item => ({ id: item.id, name: item.name, config: item.inventoryConfig ?? DEFAULT_CONFIG, allocations: used.get(item.id) ?? 0 })),
  }
}
