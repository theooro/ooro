import { PrismaClient } from "@prisma/client";
import { utcDatabaseUrl } from "@/apps/api/src/domain/database-url";

const globalForPrisma = globalThis as unknown as { webPrisma?: PrismaClient };
export const webPrisma = globalForPrisma.webPrisma ?? new PrismaClient({ datasourceUrl: utcDatabaseUrl(process.env.DATABASE_URL) });
if (process.env.NODE_ENV !== "production") globalForPrisma.webPrisma = webPrisma;
