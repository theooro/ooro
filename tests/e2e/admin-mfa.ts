import { expect, type Page } from "@playwright/test";
import { createHash, randomBytes } from "node:crypto";
import { PrismaClient } from "@prisma/client";
import { totpCode } from "../../apps/api/src/domain/totp";

const accounts = new Map<string, { secret: string; step: number }>();

/** The next unused time step; the API accepts one step either side of now and refuses reuse. */
export function nextAdminCode(email: string, secret?: string) {
  const known = accounts.get(email);
  // A previous-step code sent just before a boundary would arrive two steps old.
  const earliest = Math.floor(Date.now() / 30_000) - (Date.now() % 30_000 > 25_000 ? 0 : 1);
  const step = Math.max(earliest, (known?.step ?? 0) + 1);
  const value = secret ?? known!.secret;
  accounts.set(email, { secret: value, step });
  return totpCode(value, step);
}

/** Stands in for a Super Admin or operator issuing an enrolment code. */
export async function approveEnrollment(email: string) {
  const url = process.env.OORO_PLATFORM_TEST_DATABASE ?? process.env.DATABASE_URL;
  const prisma = new PrismaClient({ datasources: { db: { url } } });
  try {
    const { id } = await prisma.user.findUniqueOrThrow({ where: { email }, select: { id: true } });
    const code = randomBytes(8).toString("hex").toUpperCase();
    const data = { codeHash: createHash("sha256").update(code).digest("hex"), challengeHash: null, expiresAt: new Date(Date.now() + 60_000) };
    await prisma.adminMfaEnrollment.upsert({ where: { userId: id }, create: { userId: id, ...data }, update: data });
    return code;
  } finally { await prisma.$disconnect(); }
}

/** Second sign-in step on a staff login page, enrolling the account the first time. */
export async function completeAdminMfa(page: Page, email: string) {
  const approval = page.getByLabel("Enrolment code");
  const field = page.getByLabel(/Six-digit code/);
  await expect(approval.or(field)).toBeVisible();
  if (await approval.isVisible()) {
    await approval.fill(await approveEnrollment(email));
    await page.getByRole("button", { name: "Continue" }).click();
  }
  await expect(field).toBeVisible();
  const enrolling = await page.getByAltText("Authenticator setup QR code").isVisible();
  const secret = enrolling ? (await page.locator("form p.font-mono").innerText()).trim() : undefined;
  await field.fill(nextAdminCode(email, secret));
  await page.getByRole("button", { name: "Verify", exact: true }).click();
  if (enrolling) await page.getByRole("button", { name: "I have saved them" }).click();
}
