import { approveEnrollment } from "../e2e/admin-mfa";
import { PrismaClient } from "@prisma/client";
import { randomUUID } from "node:crypto";
import { hashPassword } from "../../apps/api/src/domain/admin-password-auth";
import { totpCode } from "../../apps/api/src/domain/totp";
import { expect, type BrowserContext } from "@playwright/test";
const database = process.env.OORO_PLATFORM_TEST_DATABASE;
if (!database) throw new Error("Set the explicitly isolated platform database.");
const parsed = new URL(database);
if (!["127.0.0.1", "localhost"].includes(parsed.hostname) || !(parsed.pathname.startsWith("/ooro_test_platform") || parsed.pathname === "/ooro_dashboard")) throw new Error("Refusing a database outside the disposable platform test namespace.");
export const prisma = new PrismaClient({ datasources: { db: { url: database } } });
export const origin = process.env.OORO_PLATFORM_TEST_URL!;
if (!origin || !["127.0.0.1", "localhost"].includes(new URL(origin).hostname)) throw new Error("Platform acceptance is loopback-only.");
export const password = "Synthetic platform password 123!";
export const id = () => randomUUID();
export async function registerAccount(context: BrowserContext, accountType: string) {
  const email = "platform-" + id() + "@example.test";
  const name = "Synthetic " + accountType + " owner";
  const response = await context.request.post(origin + "/api/auth", { headers: { origin }, data: { email, password, name, phone: "9876543210", accountType } });
  expect(response.status(), await response.text()).toBe(200);
  const account = await prisma.webAccount.findUniqueOrThrow({ where: { email } });
  return { ...account, password };
}
export async function createStaff(role: string, fixedId?: string) {
  if (fixedId) {
    // Authenticator rows have no foreign key, so clear them with the account.
    const byUser = { where: { userId: fixedId } };
    await prisma.$transaction([prisma.adminMfa.deleteMany(byUser), prisma.adminRecoveryCode.deleteMany(byUser), prisma.adminMfaChallenge.deleteMany(byUser), prisma.adminMfaEnrollment.deleteMany(byUser), prisma.user.deleteMany({ where: { id: fixedId } })]);
  }
  return prisma.user.create({ data: { id: fixedId, email: "staff-" + id() + "@example.test", name: "Synthetic " + role, phone: "test-" + id(), role, accountStatus: "ACTIVE", passwordHash: await hashPassword(password) } });
}
export async function loginStaff(context: BrowserContext, role = "SUPER_ADMIN", userId?: string) {
  // Each synthetic staff fixture starts with a clean loopback counter in the
  // explicitly guarded disposable database. API auth tests verify rate limiting.
  await prisma.adminLoginAttempt.deleteMany({ where: { key: { in: ["ip:127.0.0.1", "ip:::ffff:127.0.0.1"] } } });
  const user = await createStaff(role, userId);
  if (role === "HR") {
    const actor = await createStaff("SUPER_ADMIN");
    await prisma.hiringHrGrant.create({ data: { userId: user.id, grantedById: actor.id, previousRole: "SUPPORT" } });
  }
  const response = await context.request.post(origin + (role === "HR" ? "/api/auth/hr/login" : "/api/auth/admin/login"), { headers: { origin }, data: { email: user.email, password } });
  expect(response.status(), await response.text()).toBe(200);
  const { challengeToken } = (await response.json()).data;
  const unlocked = await context.request.post(origin + "/api/auth/admin/mfa/enroll", { headers: { origin }, data: { challengeToken, enrollmentCode: await approveEnrollment(user.email!) } });
  expect(unlocked.status(), await unlocked.text()).toBe(200);
  const { secret } = (await unlocked.json()).data;
  const verified = await context.request.post(origin + "/api/auth/admin/mfa", { headers: { origin }, data: { challengeToken, code: totpCode(secret, Math.floor(Date.now() / 30_000)) } });
  expect(verified.status(), await verified.text()).toBe(200);
  return user;
}
export const applications: Record<string, Record<string, unknown>> = {
  BRAND: { companyName: "Synthetic Brand", website: "https://example.test", role: "Marketing", phone: "9876543210", industry: "Retail", objective: "Awareness" },
  BUSINESS: { businessName: "Synthetic Local Shop", category: "Retail", city: "Bengaluru", address: "Synthetic test area", goals: ["Increase awareness"] },
  AGENCY: { agencyName: "Synthetic Agency", website: "https://example.test", phone: "9876543210", clientCount: "2" },
  NETWORK: { name: "Synthetic Fleet", fleetSize: "2", vehicleType: "Auto", city: "Bengaluru", operatingAreas: "Synthetic test corridor", phone: "9876543210", role: "FLEET_OPERATOR", registration: "" },
  EXPLORER: { city: "Bengaluru", interests: ["OORO updates"] },
};
