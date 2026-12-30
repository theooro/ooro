import { test, expect } from "@playwright/test";
import { PrismaClient } from "@prisma/client";
import { createCipheriv, createHash, randomBytes, randomUUID } from "node:crypto";
import { issueTokens } from "../../apps/api/src/http";

const enabled = process.env.OORO_FLEET_REQUEST_TESTS === "true" && /@127\.0\.0\.1:55444\/ooro_request_test(?:\?|$)/.test(process.env.DATABASE_URL ?? "");
test.skip(!enabled, "Requires disposable fleet database and local auth API");
function seal(tokens: { accessToken: string; refreshToken: string }) { const key = createHash("sha256").update("local-only-qa-session-secret-1234567890").digest(), iv = randomBytes(12), cipher = createCipheriv("aes-256-gcm", key, iv), encrypted = Buffer.concat([cipher.update(JSON.stringify(tokens), "utf8"), cipher.final()]); return [iv, cipher.getAuthTag(), encrypted].map(value => value.toString("base64url")).join("."); }
for (const width of [390, 1440]) test(`authorized review and status filter at ${width}px`, async ({ page, context }) => {
 const db = new PrismaClient(), suffix = randomUUID();
 const actor = await db.user.create({ data: { role: width === 390 ? "OPERATIONS" : "ADMIN", accountStatus: "ACTIVE" } });
 const org = await db.organization.create({ data: { name: `Test fleet ${suffix}`, type: "NETWORK", verificationStatus: "VERIFIED" } });
 const item = await db.fleetRequest.create({ data: { organizationId: org.id, submittedById: randomUUID(), kind: "INSTALLATION", subject: `Test request ${suffix}`, subjectKey: suffix, description: "Synthetic review details", history: { create: { actorId: randomUUID(), actorRole: "FLEET_OWNER", toStatus: "SUBMITTED" } } } });
 await context.addCookies([{ name: "ooro_session", value: seal(await issueTokens(actor.id, actor.role)), url: "http://127.0.0.1:3147" }]);
 await page.setViewportSize({ width, height: 844 });
 await page.route("**/*", route => ["127.0.0.1", "localhost"].includes(new URL(route.request().url()).hostname) ? route.continue() : route.abort());
 await page.goto("/admin/fleet-requests");
 const card = page.locator("li").filter({ has: page.getByRole("heading", { name: `Test request ${suffix}` }) });
 await expect(card.getByText("Synthetic review details")).toBeVisible();
 await page.getByLabel("Filter by status").selectOption("SUBMITTED");
 await expect(card).toBeVisible();
 await card.getByText("Status history").focus(); await page.keyboard.press("Enter");
 await expect(card.getByText(/FLEET_OWNER/)).toBeVisible();
 for (const status of ["UNDER REVIEW", "APPROVED", "SCHEDULED", "COMPLETED"]) { await page.getByLabel("Filter by status").selectOption(""); await card.getByRole("button", { name: status, exact: true }).click(); }
 await expect(card.getByText(/COMPLETED/).first()).toBeVisible();
 await expect.poll(() => db.auditLog.count({ where: { entityType: "FleetRequest", entityId: item.id } })).toBe(4);
 expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
 await page.goto("/admin/logs");
 await page.getByLabel("Category (entity type)").fill("FleetRequest");
 await page.getByLabel("Target ID").fill(item.id);
 await page.getByLabel("Actor ID").fill(actor.id);
 await page.getByRole("button", { name: "Apply filters" }).click();
 await expect(page.getByText("FLEET_REQUEST_STATUS_CHANGED")).toHaveCount(4);
 await expect(page.locator("body")).not.toContainText("Synthetic review details");
 await db.$disconnect();
});
test("finance role cannot access review API", async ({ request }) => {
 const db = new PrismaClient(); const actor = await db.user.create({ data: { role: "FINANCE", accountStatus: "ACTIVE" } });
 const response = await request.get("/api/admin/fleet-requests", { headers: { cookie: `ooro_session=${seal(await issueTokens(actor.id, actor.role))}` } });
 expect(response.status()).toBe(403); await db.$disconnect();
});
test("review errors are visible and rejection is recorded", async ({ page, context }) => {
 const db = new PrismaClient(), suffix = randomUUID();
 const actor = await db.user.create({ data: { role: "OPERATIONS", accountStatus: "ACTIVE" } });
 const org = await db.organization.create({ data: { name: `Test fleet ${suffix}`, type: "NETWORK", verificationStatus: "VERIFIED" } });
 const item = await db.fleetRequest.create({ data: { organizationId: org.id, submittedById: randomUUID(), kind: "ISSUE", subject: `Issue ${suffix}`, subjectKey: suffix, description: "Synthetic device issue", status: "UNDER_REVIEW", history: { create: { actorId: randomUUID(), actorRole: "FLEET_OWNER", toStatus: "UNDER_REVIEW" } } } });
 await context.addCookies([{ name: "ooro_session", value: seal(await issueTokens(actor.id, actor.role)), url: "http://127.0.0.1:3147" }]);
 await page.goto("/admin/fleet-requests");
 const card = page.locator("li").filter({ has: page.getByRole("heading", { name: `Issue ${suffix}` }) });
 await page.route(`**/api/admin/fleet-requests/${item.id}`, route => route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ error: { message: "Synthetic failure" } }) }));
 await card.getByRole("button", { name: "REJECTED" }).click();
 await expect(page.locator("p[role=alert]")).toContainText("Synthetic failure");
 await page.unroute(`**/api/admin/fleet-requests/${item.id}`);
 await card.getByRole("button", { name: "REJECTED" }).click();
 await expect.poll(async () => (await db.fleetRequest.findUniqueOrThrow({ where: { id: item.id } })).status).toBe("REJECTED");
 expect(await db.auditLog.count({ where: { entityType: "FleetRequest", entityId: item.id } })).toBe(1);
 await db.$disconnect();
});
