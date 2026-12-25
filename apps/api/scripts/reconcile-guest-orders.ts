import { readFile, writeFile } from 'node:fs/promises'
import { PrismaClient, Prisma } from '@prisma/client'

type SourceOrder = { _id: string; orderNumber: string; name: string; email: string; phone: string; businessName: string; gstin?: string; campaignNotes?: string; websiteOrInstagram?: string; packageId: string; city: string; autos: number; hoursPerDay: number; campaignDurationDays: number; amount: number; currency?: string; status: string; razorpayOrderId?: string; razorpayPaymentId?: string; paymentCapturedAt?: string; receiptNumber?: string; receiptAccessTokenHash?: string; emailDeliveryStatus?: string; emailLastError?: string; campaignId?: string; createdAt: string; updatedAt: string }
const args = process.argv.slice(2), input = args.find((arg) => !arg.startsWith('--'))
if (!input) throw new Error('Usage: tsx scripts/reconcile-guest-orders.ts <read-only-mongo-export.json> [--report=path] [--execute --authorize-import=CHANGE-ID]')
const execute = args.includes('--execute'), authorization = args.find((arg) => arg.startsWith('--authorize-import='))?.split('=')[1]
if (execute && !authorization) throw new Error('Import requires --execute and --authorize-import=<approved change ID>')
const source = JSON.parse(await readFile(input, 'utf8')) as SourceOrder[]
const prisma = new PrismaClient()
try {
  const existing = await prisma.guestCampaignOrder.findMany({ where: { OR: [{ legacyId: { in: source.map((row) => row._id) } }, { publicOrderNumber: { in: source.map((row) => row.orderNumber) } }] } })
  const byLegacy = new Map(existing.filter((row) => row.legacyId).map((row) => [row.legacyId!, row])), byOrderNumber = new Map(existing.map((row) => [row.publicOrderNumber, row])), missing: SourceOrder[] = [], conflicts: Array<{ legacyId: string; reason: string }> = [], duplicates: string[] = [], duplicateOrderNumbers: string[] = [], seen = new Set<string>(), seenOrders = new Set<string>()
  for (const row of source) {
    if (seen.has(row._id)) { duplicates.push(row._id); continue }; seen.add(row._id)
    if (seenOrders.has(row.orderNumber)) { duplicateOrderNumbers.push(row.orderNumber); conflicts.push({ legacyId: row._id, reason: 'duplicate source order number' }); continue }; seenOrders.add(row.orderNumber)
    const current = byLegacy.get(row._id)
    if (!current && byOrderNumber.has(row.orderNumber)) conflicts.push({ legacyId: row._id, reason: 'order number already exists under a different legacy identifier' })
    else if (!Number.isInteger(row.amount)) conflicts.push({ legacyId: row._id, reason: `fractional amount ${row.amount} cannot be represented by PostgreSQL integer monetary columns` })
    else if (!current) missing.push(row)
    else {
      const expected: Record<string, unknown> = { publicOrderNumber: row.orderNumber, customerName: row.name, customerEmail: row.email.toLowerCase(), customerPhone: row.phone, businessName: row.businessName, gstin: row.gstin ?? null, campaignNotes: row.campaignNotes ?? null, websiteOrInstagram: row.websiteOrInstagram ?? null, packageId: row.packageId, city: row.city, autos: row.autos, hoursPerDay: row.hoursPerDay, campaignDurationDays: row.campaignDurationDays, subtotal: row.amount, total: row.amount, currency: row.currency ?? 'INR', status: row.status, razorpayOrderId: row.razorpayOrderId ?? null, razorpayPaymentId: row.razorpayPaymentId ?? null, paymentCapturedAt: row.paymentCapturedAt ? new Date(row.paymentCapturedAt).toISOString() : null, receiptNumber: row.receiptNumber ?? null, receiptAccessTokenHash: row.receiptAccessTokenHash ?? null, emailDeliveryStatus: row.emailDeliveryStatus ?? 'PENDING', emailLastError: row.emailLastError ?? null, campaignId: row.campaignId ?? null, createdAt: new Date(row.createdAt).toISOString(), updatedAt: new Date(row.updatedAt).toISOString() }
      const different = Object.entries(expected).filter(([key, value]) => { const actual = current[key as keyof typeof current]; return key === 'createdAt' || key === 'updatedAt' || key === 'paymentCapturedAt' ? (actual instanceof Date ? actual.toISOString() : null) !== value : actual !== value }).map(([key]) => key)
      if (different.length) conflicts.push({ legacyId: row._id, reason: `mapped fields differ: ${different.join(', ')}` })
    }
  }
  const totals = (rows: SourceOrder[]) => Object.fromEntries([...new Set(rows.map((row) => row.currency ?? 'INR'))].map((currency) => [currency, rows.filter((row) => (row.currency ?? 'INR') === currency).reduce((sum, row) => sum + row.amount, 0)]))
  const report = { sourceCount: source.length, destinationCountForSource: existing.length, missingCount: missing.length, duplicateLegacyIds: duplicates, duplicateOrderNumbers, conflicts, sourceFinancialTotalsByCurrency: totals(source), destinationFinancialTotalsByCurrency: Object.fromEntries([...new Set(source.map((row) => row.currency ?? 'INR'))].map((currency) => [currency, existing.filter((row) => row.currency === currency).reduce((sum, row) => sum + row.total, 0)])), dryRun: !execute, authorization: authorization ?? null, missingLegacyIds: missing.map((row) => row._id) }
  if (execute) {
    if (conflicts.length || duplicates.length) throw new Error('Conflicts or duplicate source identifiers must be resolved before import')
    await prisma.$transaction(async (tx) => { for (const row of missing) await tx.guestCampaignOrder.create({ data: { legacyId: row._id, publicOrderNumber: row.orderNumber, customerName: row.name, customerEmail: row.email.toLowerCase(), customerPhone: row.phone, businessName: row.businessName, gstin: row.gstin, campaignNotes: row.campaignNotes, websiteOrInstagram: row.websiteOrInstagram, packageId: row.packageId, city: row.city, autos: row.autos, hoursPerDay: row.hoursPerDay, campaignDurationDays: row.campaignDurationDays, subtotal: row.amount, total: row.amount, currency: row.currency ?? 'INR', status: row.status, razorpayOrderId: row.razorpayOrderId, razorpayPaymentId: row.razorpayPaymentId, paymentCapturedAt: row.paymentCapturedAt ? new Date(row.paymentCapturedAt) : undefined, receiptNumber: row.receiptNumber, receiptAccessTokenHash: row.receiptAccessTokenHash, emailDeliveryStatus: row.emailDeliveryStatus ?? 'PENDING', emailLastError: row.emailLastError, campaignId: row.campaignId, createdAt: new Date(row.createdAt), updatedAt: new Date(row.updatedAt) } }) })
  }
  const reportPath = args.find((arg) => arg.startsWith('--report='))?.slice('--report='.length)
  const output = JSON.stringify(report, null, 2); if (reportPath) await writeFile(reportPath, `${output}\n`, { flag: 'wx' }); console.log(output)
} finally { await prisma.$disconnect() }
