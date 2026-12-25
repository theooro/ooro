import { readFile, writeFile } from 'node:fs/promises'
import { Prisma, PrismaClient } from '@prisma/client'
import { fromMinorUnits, toMinorUnits } from '../src/domain/money.js'

type SourceOrder = { _id: string; orderNumber: string; name: string; email: string; phone: string; businessName: string; gstin?: string; campaignNotes?: string; websiteOrInstagram?: string; packageId: string; city: string; autos: number; hoursPerDay: number; campaignDurationDays: number; amount: number; currency?: string; status: string; razorpayOrderId?: string; razorpayPaymentId?: string; paymentCapturedAt?: string; receiptNumber?: string; receiptAccessTokenHash?: string; emailDeliveryStatus?: string; emailLastError?: string; campaignId?: string; createdAt: string; updatedAt: string }
const args = process.argv.slice(2), input = args.find((arg) => !arg.startsWith('--'))
if (!input) throw new Error('Usage: tsx scripts/reconcile-guest-orders.ts <read-only-mongo-export.json> [--report=path] [--execute --authorize-import=CHANGE-ID]')
const execute = args.includes('--execute'), authorization = args.find((arg) => arg.startsWith('--authorize-import='))?.slice('--authorize-import='.length)
if (execute && !authorization) throw new Error('Import requires --execute and --authorize-import=<approved change ID>')
if (authorization !== undefined && (!execute || !/^[A-Za-z0-9._:-]{6,120}$/.test(authorization))) throw new Error('Authorization must accompany --execute and be a 6-120 character change identifier')
const reportPath = args.find((arg) => arg.startsWith('--report='))?.slice('--report='.length)
const raw = JSON.parse(await readFile(input, 'utf8')) as unknown
if (!Array.isArray(raw)) throw new Error('Source export must contain a JSON array')
const statuses = new Set(['CREATED', 'PAYMENT_PENDING', 'PAID', 'PAYMENT_FAILED', 'CANCELLED', 'REFUNDED', 'FULFILLED'])
const validationErrors: Array<{ index: number; legacyId?: string; fields: string[] }> = [], source: SourceOrder[] = []
for (const [index, value] of raw.entries()) {
  const row = value as Record<string, unknown>, fields: string[] = []
  if (!row || typeof row !== 'object' || Array.isArray(row)) { validationErrors.push({ index, fields: ['record'] }); continue }
  for (const key of ['_id', 'orderNumber', 'name', 'email', 'phone', 'businessName', 'packageId', 'city', 'status', 'createdAt', 'updatedAt']) if (typeof row[key] !== 'string' || !String(row[key]).trim()) fields.push(key)
  for (const key of ['autos', 'hoursPerDay', 'campaignDurationDays', 'amount']) if (typeof row[key] !== 'number' || !Number.isFinite(row[key])) fields.push(key)
  if (typeof row.status === 'string' && !statuses.has(row.status)) fields.push('status:not-in-legacy-enum')
  for (const key of ['createdAt', 'updatedAt', 'paymentCapturedAt']) if (row[key] != null && (typeof row[key] !== 'string' || Number.isNaN(Date.parse(row[key])))) fields.push(`${key}:invalid-date`)
  if (typeof row.currency === 'string') { try { toMinorUnits(0, row.currency) } catch { fields.push('currency:invalid-iso-code') } }
  if (fields.length) validationErrors.push({ index, ...(typeof row._id === 'string' ? { legacyId: row._id } : {}), fields })
  else source.push({ ...row, ...(typeof row.currency === 'string' ? { currency: row.currency.toUpperCase() } : {}) } as unknown as SourceOrder)
}
const prisma = new PrismaClient()
try {
  const existing = await prisma.guestCampaignOrder.findMany({ where: { OR: [{ legacyId: { in: source.map((row) => row._id) } }, { publicOrderNumber: { in: source.map((row) => row.orderNumber) } }] } })
  const byLegacy = new Map(existing.filter((row) => row.legacyId).map((row) => [row.legacyId!, row])), byOrder = new Map(existing.map((row) => [row.publicOrderNumber, row]))
  const missing: SourceOrder[] = [], conflicts: Array<{ legacyId: string; reason: string }> = [], duplicateIds: string[] = [], duplicateOrderNumbers: string[] = [], seenIds = new Set<string>(), seenOrders = new Set<string>()
  for (const row of source) {
    if (seenIds.has(row._id)) { duplicateIds.push(row._id); continue }; seenIds.add(row._id)
    if (seenOrders.has(row.orderNumber)) { duplicateOrderNumbers.push(row.orderNumber); conflicts.push({ legacyId: row._id, reason: 'duplicate source order number' }); continue }; seenOrders.add(row.orderNumber)
    let amountMinor: bigint
    try { amountMinor = toMinorUnits(row.amount, row.currency ?? 'INR') } catch (error) { conflicts.push({ legacyId: row._id, reason: error instanceof Error ? error.message : 'invalid currency amount' }); continue }
    const current = byLegacy.get(row._id)
    if (!current && byOrder.has(row.orderNumber)) { conflicts.push({ legacyId: row._id, reason: 'order number exists under a different legacy identifier' }); continue }
    if (!current) { missing.push(row); continue }
    const expected: Record<string, unknown> = { publicOrderNumber: row.orderNumber, customerName: row.name, customerEmail: row.email.toLowerCase(), customerPhone: row.phone, businessName: row.businessName, gstin: row.gstin ?? null, campaignNotes: row.campaignNotes ?? null, websiteOrInstagram: row.websiteOrInstagram ?? null, packageId: row.packageId, city: row.city, autos: row.autos, hoursPerDay: row.hoursPerDay, campaignDurationDays: row.campaignDurationDays, currency: row.currency ?? 'INR', status: row.status, razorpayOrderId: row.razorpayOrderId ?? null, razorpayPaymentId: row.razorpayPaymentId ?? null, paymentCapturedAt: row.paymentCapturedAt ? new Date(row.paymentCapturedAt).toISOString() : null, receiptNumber: row.receiptNumber ?? null, receiptAccessTokenHash: row.receiptAccessTokenHash ?? null, emailDeliveryStatus: row.emailDeliveryStatus ?? 'PENDING', emailLastError: row.emailLastError ?? null, campaignId: row.campaignId ?? null, createdAt: new Date(row.createdAt).toISOString(), updatedAt: new Date(row.updatedAt).toISOString() }
    const different = Object.entries(expected).filter(([key, value]) => { const actual = current[key as keyof typeof current]; if (key === 'createdAt' || key === 'updatedAt' || key === 'paymentCapturedAt') return (actual instanceof Date ? actual.toISOString() : null) !== value; return actual !== value }).map(([key]) => key)
    try { if (toMinorUnits(current.total.toString(), current.currency) !== amountMinor) different.push('total') } catch { different.push('total') }
    try { if (toMinorUnits(current.subtotal.toString(), current.currency) !== amountMinor) different.push('subtotal') } catch { different.push('subtotal') }
    if (different.length) conflicts.push({ legacyId: row._id, reason: `mapped fields differ: ${[...new Set(different)].join(', ')}` })
  }
  const currencies = [...new Set(source.map((row) => row.currency ?? 'INR'))]
  const sumSource = (currency: string) => source.filter((row) => (row.currency ?? 'INR') === currency).reduce((sum, row) => { try { return sum + toMinorUnits(row.amount, currency) } catch { return sum } }, 0n)
  const sumDestination = (currency: string) => existing.filter((row) => row.currency === currency).reduce((sum, row) => { try { return sum + toMinorUnits(row.total.toString(), currency) } catch { return sum } }, 0n)
  const report: Record<string, unknown> = { sourceCount: raw.length, validSourceCount: source.length, sourceValidationErrors: validationErrors, destinationCountForSource: existing.length, missingCount: missing.length, duplicateLegacyIds: duplicateIds, duplicateOrderNumbers, conflicts, sourceFinancialTotalsByCurrency: Object.fromEntries(currencies.map((currency) => [currency, fromMinorUnits(sumSource(currency), currency)])), destinationFinancialTotalsByCurrency: Object.fromEntries(currencies.map((currency) => [currency, fromMinorUnits(sumDestination(currency), currency)])), dryRun: !execute, authorization: authorization ?? null, missingLegacyIds: missing.map((row) => row._id) }
  const saveReport = async () => { const output = JSON.stringify(report, null, 2); if (reportPath) await writeFile(reportPath, `${output}\n`, { flag: 'wx' }); console.log(output) }
  if (execute && (validationErrors.length || conflicts.length || duplicateIds.length)) { report.importStatus = 'BLOCKED_BY_VALIDATION_OR_CONFLICTS'; process.exitCode = 2 }
  if (execute && !validationErrors.length && !conflicts.length && !duplicateIds.length) {
    try {
      await prisma.$transaction(async (tx) => { for (const row of missing) { const exactAmount = new Prisma.Decimal(String(row.amount)); await tx.guestCampaignOrder.create({ data: { legacyId: row._id, publicOrderNumber: row.orderNumber, customerName: row.name, customerEmail: row.email.toLowerCase(), customerPhone: row.phone, businessName: row.businessName, gstin: row.gstin, campaignNotes: row.campaignNotes, websiteOrInstagram: row.websiteOrInstagram, packageId: row.packageId, city: row.city, autos: row.autos, hoursPerDay: row.hoursPerDay, campaignDurationDays: row.campaignDurationDays, subtotal: exactAmount, tax: new Prisma.Decimal(0), total: exactAmount, currency: row.currency ?? 'INR', status: row.status, razorpayOrderId: row.razorpayOrderId, razorpayPaymentId: row.razorpayPaymentId, paymentCapturedAt: row.paymentCapturedAt ? new Date(row.paymentCapturedAt) : undefined, receiptNumber: row.receiptNumber, receiptAccessTokenHash: row.receiptAccessTokenHash, emailDeliveryStatus: row.emailDeliveryStatus ?? 'PENDING', emailLastError: row.emailLastError, campaignId: row.campaignId, createdAt: new Date(row.createdAt), updatedAt: new Date(row.updatedAt) } }) } })
      report.importStatus = 'COMMITTED'
    } catch (error) {
      report.importStatus = 'ROLLED_BACK'
      report.failureCode = error instanceof Prisma.PrismaClientKnownRequestError ? error.code : error instanceof Error ? error.name : 'UNKNOWN'
      process.exitCode = 1
    }
    const refreshed = await prisma.guestCampaignOrder.findMany({ where: { OR: [{ legacyId: { in: source.map((row) => row._id) } }, { publicOrderNumber: { in: source.map((row) => row.orderNumber) } }] } })
    report.destinationCountAfterImport = refreshed.length
    report.destinationFinancialTotalsAfterImportByCurrency = Object.fromEntries(currencies.map((currency) => [currency, fromMinorUnits(refreshed.filter((row) => row.currency === currency).reduce((sum, row) => { try { return sum + toMinorUnits(row.total.toString(), currency) } catch { return sum } }, 0n), currency)]))
  }
  await saveReport()
} finally { await prisma.$disconnect() }
