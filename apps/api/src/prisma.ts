import { PrismaClient } from '@prisma/client'
import { utcDatabaseUrl } from './domain/database-url.js'

export const prisma = new PrismaClient({ datasourceUrl: utcDatabaseUrl(process.env.DATABASE_URL) })
// Prisma opens its database connection lazily on first query. Keeping this
// explicit lets the serverless startup diagnostic distinguish client loading
// from an actual database connection.
export const prismaInitialized = true
