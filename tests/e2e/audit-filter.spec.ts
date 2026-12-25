import { PrismaClient } from "@prisma/client";
import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import { completeAdminMfa } from "./admin-mfa";
import { hashPassword } from "../../apps/api/src/domain/admin-password-auth";

const enabled = process.env.OORO_AUDIT_FILTER_BROWSER_TESTS === "true"
  && /127\.0\.0\.1:55432\/ooro_audit(?:\?|$)/.test(process.env.DATABASE_URL ?? "");
const prisma = new PrismaClient();
const suffix = randomUUID();
const email = `audit-browser-${suffix}@example.test`;
const password = "synthetic audit browser password 123";
const matchTarget = randomUUID();
const pageTarget = randomUUID();
let actorId: string | undefined;
let pageTwoAction: string | undefined;

test.beforeAll(async () => {
  if (!enabled) return;
  const actor = await prisma.user.create({ data: { phone: `audit-browser-${suffix}`, email, name: "Synthetic Audit Reviewer", passwordHash: await hashPassword(password), role: "SUPER_ADMIN", accountStatus: "ACTIVE" } });
  actorId = actor.id;
  await prisma.adminLoginAttempt.deleteMany({ where: { key: { in: [`email:${email}`, "ip:127.0.0.1"] } } });
  const now = Date.now();
  await prisma.auditLog.createMany({ data: [
    { actorId: actor.id, actorRole: actor.role, action: `AUDIT_BROWSER_MATCH_${suffix}`, entityType: "HiringJob", entityId: matchTarget, createdAt: new Date(now), before: { email: "private-audit-fixture@example.test" }, after: { resume: "private-resume-payload" }, requestId: "synthetic-private-request" },
    ...Array.from({ length: 51 }, (_, index) => ({ actorId: actor.id, actorRole: actor.role, action: `AUDIT_BROWSER_PAGE_${suffix}_${index}`, entityType: "HiringJob", entityId: pageTarget, createdAt: new Date(now - 1000) })),
  ] });
  const lastPageItem = await prisma.auditLog.findFirstOrThrow({ where: { entityId: pageTarget }, orderBy: [{ createdAt: "desc" }, { id: "asc" }], select: { action: true } });
  pageTwoAction = lastPageItem.action;
});

test.afterAll(async () => {
  if (enabled) {
    await prisma.auditLog.deleteMany({ where: { entityId: { in: [matchTarget, pageTarget] } } });
    if (actorId) {
      await prisma.session.deleteMany({ where: { userId: actorId } });
      await prisma.auditLog.deleteMany({ where: { actorId } });
      await prisma.user.deleteMany({ where: { id: actorId } });
    }
  }
  await prisma.$disconnect();
});

test("audit filters are keyboard accessible, responsive, redacted, and paginated", async ({ page, request }) => {
  test.skip(!enabled, "Set OORO_AUDIT_FILTER_BROWSER_TESTS=true with a fresh disposable audit database.");
  test.setTimeout(60_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/admin/login");
  await page.getByLabel("Admin email").fill(email);
  await page.getByLabel("Password").fill(password);
  const [login] = await Promise.all([
    page.waitForResponse(response => response.url().endsWith("/api/auth/admin/login")),
    page.getByRole("button", { name: "Sign in" }).click(),
  ]);
  expect(login.status()).toBe(200);
  await completeAdminMfa(page, email);
  expect((await page.context().cookies()).some(cookie => cookie.name === "ooro_session" && cookie.httpOnly)).toBe(true);
  await expect(page).toHaveURL(/\/admin$/);
  await page.goto("/admin/logs");
  await expect(page.getByRole("heading", { name: "Audit log" })).toBeVisible();

  const localDateTime = (date: Date) => new Date(date.getTime() + 330 * 60_000).toISOString().slice(0, 16); // inputs are IST
  await page.getByLabel("Audit category").selectOption("HIRING");
  await page.getByLabel("Audit date from").fill(localDateTime(new Date(Date.now() - 2 * 60_000)));
  await page.getByLabel("Audit date to").fill(localDateTime(new Date(Date.now() + 60_000)));
  await page.getByLabel("Audit actor", { exact: true }).selectOption(actorId!);
  await page.getByText("Filter by record ID").click();
  await page.getByLabel("Audit target entity ID").fill(matchTarget);
  const matchResponse = page.waitForResponse(response => response.url().includes("/api/admin/audit-log?") && response.status() === 200);
  await page.getByRole("button", { name: "Apply filters" }).focus();
  await page.keyboard.press("Enter");
  const filtered = await matchResponse;
  const safeBody = await filtered.json();
  expect(safeBody.data).toHaveLength(1);
  expect(Object.keys(safeBody.data[0]).sort()).toEqual(["action", "actorId", "actorName", "actorRole", "createdAt", "entityId", "entityName", "entityType", "id", "label"]);
  expect(JSON.stringify(safeBody)).not.toContain("private-audit-fixture@example.test");
  expect(JSON.stringify(safeBody)).not.toContain("private-resume-payload");
  expect(JSON.stringify(safeBody)).not.toContain("synthetic-private-request");
  await page.getByRole("button", { name: /^Details: Audit browser match/ }).click();
  await expect(page.getByRole("dialog").getByText(`AUDIT_BROWSER_MATCH_${suffix}`)).toBeVisible();
  await expect(page.getByRole("dialog")).toContainText("[redacted]");
  await expect(page.getByRole("dialog")).not.toContainText("private-resume-payload");
  await page.getByRole("button", { name: "Close" }).click();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

  await page.getByLabel("Audit date from").fill("");
  await page.getByLabel("Audit date to").fill("");
  await page.getByLabel("Audit actor", { exact: true }).selectOption("");
  await page.getByLabel("Audit target entity ID").fill(pageTarget);
  const firstPageResponse = page.waitForResponse(response => response.url().includes("/api/admin/audit-log?") && response.status() === 200);
  await page.getByRole("button", { name: "Apply filters" }).click();
  await firstPageResponse;
  await expect(page.getByText("Page 1 · 50 events shown")).toBeVisible();
  await page.getByRole("button", { name: "Next", exact: true }).click();
  await expect(page.getByText("Page 2 · 1 events shown")).toBeVisible();
  await page.getByRole("button", { name: /^Details: / }).click();
  await expect(page.getByRole("dialog").getByText(pageTwoAction!)).toBeVisible();
  await page.getByRole("button", { name: "Close" }).click();

  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByRole("heading", { name: "Audit log" })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  expect(await page.getByLabel("Audit category").evaluate(element => element.getBoundingClientRect().height)).toBeGreaterThanOrEqual(44);
  expect(await page.getByRole("button", { name: "Apply filters" }).evaluate(element => element.getBoundingClientRect().height)).toBeGreaterThanOrEqual(44);
  expect((await request.get("/api/admin/audit-log")).status()).toBe(401);
});
