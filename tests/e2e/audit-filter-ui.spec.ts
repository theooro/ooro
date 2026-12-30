import { test, expect } from "@playwright/test";
import { PrismaClient } from "@prisma/client";
import { createCipheriv, createHash, randomBytes, randomUUID } from "node:crypto";
import { issueTokens } from "../../apps/api/src/http";

const enabled = process.env.OORO_FLEET_REQUEST_TESTS === "true" && /@127\.0\.0\.1:55444\/ooro_request_test(?:\?|$)/.test(process.env.DATABASE_URL ?? "");
test.skip(!enabled, "Requires disposable local database and local auth API");
function seal(tokens: { accessToken: string; refreshToken: string }) {
  const key = createHash("sha256").update("local-only-qa-session-secret-1234567890").digest(), iv = randomBytes(12), cipher = createCipheriv("aes-256-gcm", key, iv);
  const encrypted = Buffer.concat([cipher.update(JSON.stringify(tokens), "utf8"), cipher.final()]);
  return [iv, cipher.getAuthTag(), encrypted].map(value => value.toString("base64url")).join(".");
}
test("audit filters paginate summaries without exposing payloads", async ({ page, context }) => {
  const db = new PrismaClient(), target = randomUUID();
  const actor = await db.user.create({ data: { role: "ADMIN", accountStatus: "ACTIVE" } });
  await db.auditLog.createMany({ data: Array.from({ length: 52 }, (_, index) => ({ actorId: actor.id, actorRole: actor.role, entityType: "AuditSynthetic", entityId: target, action: `SYNTHETIC_${index}`, before: { token: "SECRET_TEST_VALUE", resume: "PRIVATE_TEST_VALUE" }, createdAt: new Date("2026-01-02T12:00:00Z") })) });
  await context.addCookies([{ name: "ooro_session", value: seal(await issueTokens(actor.id, actor.role)), url: "http://127.0.0.1:3147" }]);
  await page.route("**/*", route => ["127.0.0.1", "localhost"].includes(new URL(route.request().url()).hostname) ? route.continue() : route.abort());
  await page.goto("/admin/logs");
  await page.getByLabel("Category (entity type)").fill("AuditSynthetic");
  await page.getByLabel("Target ID").fill(target);
  await page.getByLabel("Actor ID").fill(actor.id);
  await page.getByLabel("From", { exact: true }).fill("2026-01-01T00:00");
  await page.getByLabel("To", { exact: true }).fill("2026-01-03T00:00");
  await page.getByRole("button", { name: "Apply filters" }).click();
  await expect(page.locator("ol li")).toHaveCount(50);
  await expect(page.locator("body")).not.toContainText("SECRET_TEST_VALUE");
  await expect(page.locator("body")).not.toContainText("PRIVATE_TEST_VALUE");
  await page.getByRole("button", { name: "Next", exact: true }).click();
  await expect(page.locator("ol li")).toHaveCount(2);
  await expect(page.getByRole("button", { name: "Next", exact: true })).toBeDisabled();
  await page.getByRole("button", { name: "Previous", exact: true }).click();
  await expect(page.locator("ol li")).toHaveCount(50);
  await db.$disconnect();
});
test("audit endpoint rejects anonymous and non-operations roles", async ({ request }) => {
  const db = new PrismaClient();
  expect((await request.get("/api/admin/audit-log")).status()).toBe(401);
  for (const role of ["FINANCE", "SUPPORT"]) {
    const actor = await db.user.create({ data: { role, accountStatus: "ACTIVE" } });
    const cookie = `ooro_session=${seal(await issueTokens(actor.id, role))}`;
    expect((await request.get("/api/admin/audit-log", { headers: { cookie } })).status()).toBe(403);
  }
  await db.$disconnect();
});
