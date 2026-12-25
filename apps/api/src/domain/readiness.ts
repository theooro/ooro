import { prisma } from '../prisma.js'

export async function databaseReady(check: () => Promise<unknown> = () => prisma.$queryRaw`SELECT 1`) {
  try { await check(); return true } catch { return false }
}
