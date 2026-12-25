import { PrismaClient } from "@prisma/client";
import { randomUUID } from "node:crypto";
import { rejects } from "node:assert/strict";
import { expect, test } from "@playwright/test";
import { completeAdminMfa, nextAdminCode } from "./admin-mfa";
import { hashPassword } from "../../apps/api/src/domain/admin-password-auth";
import { privateDocumentStorage } from "../../apps/api/src/domain/document-storage";

const enabled = process.env.OORO_HIRING_BROWSER_TESTS === "true";
const prisma = new PrismaClient();
const suffix = randomUUID();
const jobSlug = `browser-hiring-${suffix}`;
const hrEmail = `hr-${suffix}@example.test`;
const adminEmail = `admin-${suffix}@example.test`;
const testPlanName = `Synthetic test plan ${suffix}`;
const password = "synthetic browser password 123";
const resume = Buffer.from("%PDF-1.7\nSynthetic browser-only resume.\n%%EOF");
let jobId: string | undefined;
let hrId: string | undefined;
let grantId: string | undefined;
let superAdminId: string | undefined;
let applicationId: string | undefined;
let managedJobId: string | undefined;
let syntheticPricingPlanId: string | undefined;
let syntheticOrganizationId: string | undefined;
let syntheticOverrideId: string | undefined;
let priorForecastSettings: Awaited<ReturnType<typeof prisma.forecastSetting.findUnique>> = null;
let createdForecastSettings = false;

test.beforeAll(async () => {
  if (!enabled) return;
  priorForecastSettings = await prisma.forecastSetting.findUnique({ where: { key: "DEFAULT" } });
  createdForecastSettings = !priorForecastSettings;
  const superAdmin = await prisma.user.create({ data: { phone: `hire-test-admin-${suffix}`, email: adminEmail, name: "Synthetic Admin", passwordHash: await hashPassword(password), role: "SUPER_ADMIN", accountStatus: "ACTIVE" } });
  superAdminId = superAdmin.id;
  // Login attempts in the disposable DB are shared by local test clients;
  // clear only the loopback rate-limit fixture for deterministic auth checks.
  await prisma.adminLoginAttempt.deleteMany({ where: { key: { in: [`email:${adminEmail}`, "ip:127.0.0.1"] } } });
  const hr = await prisma.user.create({ data: { phone: `hire-test-hr-${suffix}`, email: hrEmail, name: "Synthetic HR Reviewer", passwordHash: await hashPassword(password), role: "HR", accountStatus: "ACTIVE" } });
  hrId = hr.id;
  const grant = await prisma.hiringHrGrant.create({ data: { userId: hr.id, previousRole: "ADMIN", grantedById: superAdmin.id } });
  grantId = grant.id;
  const job = await prisma.hiringJob.create({ data: { slug: jobSlug, title: "Synthetic Browser Test Role", location: "Bengaluru", employmentType: "Test only", department: "Engineering", summary: "A test role visible only in the disposable hiring database.", description: "This role is created for an automated browser test and does not represent an approved opening.", requirements: ["Synthetic test requirement"], responsibilities: ["Synthetic test responsibility"], status: "PUBLISHED", publishedAt: new Date(), createdById: superAdmin.id, updatedById: superAdmin.id } });
  jobId = job.id;
  const testPlan = await prisma.pricingPlan.create({ data: { name: testPlanName, customerType: "SELF_SERVE", impressionRate: 123, isPublic: false, active: true } });
  syntheticPricingPlanId = testPlan.id;
  const testOrganization = await prisma.organization.create({ data: { name: `Synthetic pricing org ${suffix}`, type: "BRAND", verificationStatus: "VERIFIED" } });
  syntheticOrganizationId = testOrganization.id;
});

test.afterAll(async () => {
  if (enabled) {
    const applications = jobId ? await prisma.hiringApplication.findMany({ where: { jobId }, select: { id: true, resumeObjectKey: true } }) : [];
    for (const application of applications) {
      await privateDocumentStorage.delete?.(application.resumeObjectKey);
      await prisma.hiringApplication.deleteMany({ where: { id: application.id } });
    }
    if (applicationId) await prisma.auditLog.deleteMany({ where: { entityType: "HiringApplication", entityId: applicationId } });
    if (jobId) await prisma.auditLog.deleteMany({ where: { entityType: "HiringJob", entityId: jobId } });
    if (managedJobId) await prisma.auditLog.deleteMany({ where: { entityType: "HiringJob", entityId: managedJobId } });
    if (syntheticPricingPlanId) await prisma.auditLog.deleteMany({ where: { entityType: "PricingPlan", entityId: syntheticPricingPlanId } });
    if (syntheticOverrideId) await prisma.auditLog.deleteMany({ where: { entityType: "OrganizationPricingOverride", entityId: syntheticOverrideId } });
    if (grantId) await prisma.hiringHrGrant.deleteMany({ where: { id: grantId } });
    if (hrId) await prisma.session.deleteMany({ where: { userId: hrId } });
    if (jobId) await prisma.hiringApplication.deleteMany({ where: { jobId } });
    if (jobId) await prisma.hiringJob.deleteMany({ where: { id: jobId } });
    if (managedJobId) await prisma.hiringJob.deleteMany({ where: { id: managedJobId } });
    if (syntheticOverrideId) await prisma.organizationPricingOverride.deleteMany({ where: { id: syntheticOverrideId } });
    if (syntheticPricingPlanId) await prisma.pricingPlan.deleteMany({ where: { id: syntheticPricingPlanId } });
    if (syntheticOrganizationId) await prisma.organization.deleteMany({ where: { id: syntheticOrganizationId } });
    if (priorForecastSettings) {
      await prisma.forecastSetting.update({ where: { key: "DEFAULT" }, data: { minimumSelfServeBudget: priorForecastSettings.minimumSelfServeBudget, averageRidesPerDay: priorForecastSettings.averageRidesPerDay, averagePassengersPerRide: priorForecastSettings.averagePassengersPerRide, fallbackActiveAutoFactor: priorForecastSettings.fallbackActiveAutoFactor, forecastTtlMinutes: priorForecastSettings.forecastTtlMinutes, inventoryHoldMinutes: priorForecastSettings.inventoryHoldMinutes, updatedBy: priorForecastSettings.updatedBy } });
    } else if (createdForecastSettings) {
      await prisma.forecastSetting.deleteMany({ where: { key: "DEFAULT" } });
    }
    if (superAdminId) await prisma.auditLog.deleteMany({ where: { actorId: superAdminId, entityType: "ForecastSetting", action: "FORECAST_SETTINGS_UPDATED" } });
    if (hrId) await prisma.user.deleteMany({ where: { id: hrId } });
    if (superAdminId) await prisma.auditLog.deleteMany({ where: { actorId: superAdminId } });
    if (superAdminId) await prisma.user.deleteMany({ where: { id: superAdminId } });
  }
  await prisma.$disconnect();
});

test("applicant submits privately and authorized HR reviews, downloads, and deletes", async ({ page }) => {
  test.skip(!enabled, "Set OORO_HIRING_BROWSER_TESTS=true with the disposable hiring database and private document test settings.");
  const captured: string[] = [];
  page.on("response", async (response) => {
    if (response.url().includes("/api/public/careers/applications")) {
      const body = await response.json().catch(() => null);
      if (typeof body?.data?.applicationId === "string") { const id = body.data.applicationId as string; applicationId = id; captured.push(id); }
    }
  });

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/careers/${jobSlug}`);
  await expect(page.getByRole("heading", { level: 1, name: "Synthetic Browser Test Role" })).toBeVisible();
  const applicationSummary = page.locator("summary").getByText("Apply for this role", { exact: true });
  await applicationSummary.focus(); await page.keyboard.press("Enter");
  await page.getByLabel("Full name").fill("Synthetic Applicant");
  await page.getByLabel("Email address").fill(`applicant-${suffix}@example.test`);
  await page.getByLabel(/Why are you interested/).fill("This applicant and response exist only for an automated test on disposable infrastructure.");
  await page.getByLabel(/Resume/).setInputFiles({ name: "synthetic-resume.pdf", mimeType: "application/pdf", buffer: resume });
  await page.getByRole("button", { name: "Submit application" }).click();
  await expect(page.getByRole("status")).toContainText("Application received");
  expect(captured).toHaveLength(1);

  await page.goto("/hr/login");
  await page.getByLabel("Work email").fill(hrEmail);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Sign in to hiring" }).click();
  await completeAdminMfa(page, hrEmail);
  await expect(page).toHaveURL(/\/hr$/);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await expect(page.getByText("Synthetic Applicant")).toBeVisible();
  await expect(page.getByText("resumeObjectKey")).toHaveCount(0);
  const denied = await page.request.get("/api/admin/hiring/jobs");
  expect(denied.status()).toBe(403);
  await page.setViewportSize({ width: 1440, height: 900 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("link", { name: /Download private resume/ }).click()]);
  expect(download.suggestedFilename()).toBe("resume.pdf");
  const resumeObjectKey = (await prisma.hiringApplication.findUniqueOrThrow({ where: { id: applicationId! }, select: { resumeObjectKey: true } })).resumeObjectKey;
  page.once("dialog", (dialog) => void dialog.accept());
  await page.getByRole("button", { name: "Delete application" }).click();
  await expect(page.getByText("No applications have been received.")).toBeVisible();
  const persisted = await prisma.hiringApplication.findUnique({ where: { id: applicationId! } });
  expect(persisted).toBeNull();
  const deletionAudit = await prisma.auditLog.findFirst({ where: { entityType: "HiringApplication", entityId: applicationId, action: "HIRING_APPLICATION_DELETED" } });
  expect(deletionAudit).not.toBeNull();
  expect(JSON.stringify(deletionAudit?.after)).not.toContain("Synthetic Applicant");
  expect(await prisma.hiringApplication.findUnique({ where: { id: applicationId! } })).toBeNull();
  await rejects(() => privateDocumentStorage.get(resumeObjectKey));

});

test("Admin job manager requires a real session and supports job lifecycle on mobile and desktop", async ({ page }) => {
  test.skip(!enabled, "Run against a fresh disposable DB with OORO_HIRING_BROWSER_TESTS=true.");
  test.setTimeout(60_000);
  const managedSlug = `managed-${suffix}`;
  let jobCookieSent = false;
  let pricingCookieSent = false;
  page.on("request", async (request) => {
    const pathname = new URL(request.url()).pathname;
    if (pathname.startsWith("/api/admin/hiring/jobs")) {
      const cookieHeader = (await request.allHeaders()).cookie ?? "";
      jobCookieSent = cookieHeader.split(";").some((cookie) => cookie.trim().startsWith("ooro_session="));
    }
    if (pathname === "/api/admin/pricing") {
      const cookieHeader = (await request.allHeaders()).cookie ?? "";
      pricingCookieSent = cookieHeader.split(";").some((cookie) => cookie.trim().startsWith("ooro_session="));
    }
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/admin/login");
  await page.getByLabel("Admin email").fill(adminEmail);
  await page.getByLabel("Password").fill(password);
  const [loginResponse] = await Promise.all([
    page.waitForResponse((response) => response.url().endsWith("/api/auth/admin/login")),
    page.getByRole("button", { name: "Sign in" }).click(),
  ]);
  expect(loginResponse.status()).toBe(200);
  await completeAdminMfa(page, adminEmail);
  expect((await prisma.user.findUniqueOrThrow({ where: { id: superAdminId! }, select: { role: true } })).role).toBe("SUPER_ADMIN");
  const sessionCookies = await page.context().cookies();
  expect(sessionCookies.some((cookie) => cookie.name === "ooro_session" && cookie.httpOnly)).toBe(true);

  // Wait for the form's post-login navigation to finish before opening the
  // protected editor. The API response arrives before window.location.assign.
  await expect(page).toHaveURL(/\/admin$/);
  await page.goto("/admin/hiring");
  await expect(page.getByRole("heading", { name: "Hiring" })).toBeVisible();
  await page.getByRole("tab", { name: "Job openings" }).click();
  await expect(page.getByRole("heading", { name: "Roles" })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

  await page.getByLabel("Title", { exact: true }).fill("Synthetic Admin-managed role");
  await page.getByLabel("URL slug").fill(managedSlug);
  await page.getByLabel("Location").fill("Bengaluru (test only)");
  await page.getByLabel("Employment type").fill("Synthetic test role");
  await page.getByLabel("Department").fill("Testing");
  await page.getByLabel("Summary").fill("A synthetic summary to verify role creation through the Admin interface.");
  await page.getByLabel("Description").fill("A synthetic description to verify create and edit in the authorized Admin workspace.");
  await page.getByLabel("Requirements (one per line)").fill("Synthetic requirement");
  await page.getByLabel("Responsibilities (one per line)").fill("Synthetic responsibility");
  await page.getByLabel("Title", { exact: true }).fill("");
  await page.getByRole("button", { name: "Save as draft" }).click();
  await expect(page.getByLabel("Title", { exact: true })).toHaveJSProperty("validity.valid", false);
  await page.getByLabel("Title", { exact: true }).fill("Synthetic Admin-managed role");
  await page.getByRole("button", { name: "Save as draft" }).click();
  const managedCard = page.locator("article").filter({ has: page.getByRole("heading", { name: "Synthetic Admin-managed role" }) });
  await expect(managedCard).toContainText("Draft");
  const createdJob = await prisma.hiringJob.findUniqueOrThrow({ where: { slug: managedSlug } });
  managedJobId = createdJob.id;
  await expect.poll(() => jobCookieSent).toBe(true);

  await managedCard.getByRole("button", { name: "Edit" }).click();
  await expect(page.getByRole("heading", { name: "Edit role details" })).toBeVisible();
  await page.getByLabel("Summary").fill("Edited synthetic summary saved from the full Admin job editor.");
  await page.getByLabel("Requirements (one per line)").fill("Edited synthetic requirement");
  expect(await page.getByLabel("Summary").inputValue()).toBe("Edited synthetic summary saved from the full Admin job editor.");
  expect(await page.getByLabel("Requirements (one per line)").inputValue()).toBe("Edited synthetic requirement");
  const submittedFormValues = await page.locator("form", { has: page.getByLabel("Summary") }).evaluate((form) => {
    if (!(form instanceof HTMLFormElement)) throw new Error("Hiring role form is unavailable.");
    return Object.fromEntries(new FormData(form).entries());
  });
  expect(submittedFormValues).toMatchObject({ summary: "Edited synthetic summary saved from the full Admin job editor.", requirements: "Edited synthetic requirement" });
  const [updateRequest] = await Promise.all([
    page.waitForRequest((request) => request.method() === "PATCH" && request.url().includes(`/api/admin/hiring/jobs/${createdJob.id}`)),
    page.getByRole("button", { name: "Save role changes" }).click(),
  ]);
  expect(updateRequest.postDataJSON()).toMatchObject({ summary: "Edited synthetic summary saved from the full Admin job editor.", requirements: ["Edited synthetic requirement"] });
  await expect(page.getByRole("status")).toContainText("Role details updated.");
  const editedJob = await prisma.hiringJob.findUniqueOrThrow({ where: { slug: managedSlug } });
  expect(editedJob.summary).toBe("Edited synthetic summary saved from the full Admin job editor.");
  expect(editedJob.requirements).toEqual(["Edited synthetic requirement"]);

  await managedCard.getByRole("button", { name: "Publish" }).click();
  await expect(managedCard).toContainText("Published");
  await managedCard.getByRole("button", { name: "Close" }).click();
  await expect(managedCard).toContainText("Closed");
  page.once("dialog", (dialog) => void dialog.accept());
  await managedCard.getByRole("button", { name: "Archive" }).click();
  await expect(managedCard).toContainText("Archived");

  await page.setViewportSize({ width: 1440, height: 900 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

  const pricingRead = page.waitForResponse((response) => response.url().endsWith("/api/admin/pricing"));
  await page.goto("/admin/pricing");
  await expect(page.getByRole("heading", { name: "Pricing" })).toBeVisible();
  const pricingResponse = await pricingRead;
  const pricingBody = await pricingResponse.json().catch(() => null);
  await expect.poll(() => pricingCookieSent).toBe(true);
  expect(jobCookieSent, "Successful Admin job requests should carry the same session cookie.").toBe(true);
  expect(pricingCookieSent, "Pricing request should carry the same HttpOnly session cookie used by Admin job routes.").toBe(true);
  expect(pricingResponse.status(), JSON.stringify({ status: pricingResponse.status(), code: pricingBody?.error?.code, cookieSent: pricingCookieSent })).toBe(200);
  const planRow = page.getByText(testPlanName, { exact: true }).locator("xpath=..");
  await planRow.getByRole("button", { name: "Edit" }).click();
  await page.getByLabel("Plan name").fill("Synthetic public plan after edit");
  await page.getByLabel("Impression rate (₹)").fill("321");
  await page.getByLabel("Available publicly").check();
  await page.getByRole("button", { name: "Save pricing" }).click();
  await expect(page.getByRole("status")).toContainText("Pricing plan saved and audited.");
  const editedPlan = await prisma.pricingPlan.findUniqueOrThrow({ where: { id: syntheticPricingPlanId! } });
  expect(editedPlan.impressionRate).toBe(321);
  expect(editedPlan.isPublic).toBe(true);
  const pricingAudit = await prisma.auditLog.findFirstOrThrow({ where: { actorId: superAdminId, entityType: "PricingPlan", entityId: syntheticPricingPlanId, action: "PRICING_PLAN_UPDATED" } });
  expect(pricingAudit.before).toMatchObject({ changedFields: ["name", "autoDayRate", "impressionRate", "isPublic"] });
  const publicPlansResponse = await page.request.get("/api/plans");
  expect(publicPlansResponse.status()).toBe(200);
  expect((await publicPlansResponse.json()).data).toEqual(expect.arrayContaining([expect.objectContaining({ id: syntheticPricingPlanId, name: "Synthetic public plan after edit", access: "PUBLIC" })]));

  const currentSettings = await prisma.forecastSetting.findUnique({ where: { key: "DEFAULT" } });
  const updatedMinimum = (currentSettings?.minimumSelfServeBudget ?? 500) + 100;
  const settingsResponse = await page.request.patch("/api/admin/forecast-settings", { headers: { Origin: new URL(process.env.PLAYWRIGHT_BASE_URL ?? "http://127.0.0.1:3137").origin }, data: {
    averageRidesPerDay: currentSettings?.averageRidesPerDay ?? 12,
    averagePassengersPerRide: currentSettings?.averagePassengersPerRide ?? 2,
    fallbackActiveAutoFactor: currentSettings?.fallbackActiveAutoFactor ?? 0.6,
    minimumSelfServeBudget: updatedMinimum,
    forecastTtlMinutes: currentSettings?.forecastTtlMinutes ?? 15,
    inventoryHoldMinutes: currentSettings?.inventoryHoldMinutes ?? 15,
  } });
  expect(settingsResponse.status(), await settingsResponse.text()).toBe(200);
  expect((await settingsResponse.json()).data).toMatchObject({ minimumSelfServeBudget: updatedMinimum, updatedBy: superAdminId });
  const settingsAudit = await prisma.auditLog.findFirstOrThrow({ where: { actorId: superAdminId, entityType: "ForecastSetting", action: "FORECAST_SETTINGS_UPDATED" } });
  expect(settingsAudit.after).toMatchObject({ changedFields: ["minimumSelfServeBudget"], values: { minimumSelfServeBudget: updatedMinimum } });

  const overrideResponse = await page.request.post("/api/admin/pricing", { headers: { Origin: new URL(process.env.PLAYWRIGHT_BASE_URL ?? "http://127.0.0.1:3137").origin }, data: {
    organizationId: syntheticOrganizationId,
    pricingPlanId: syntheticPricingPlanId,
    customRate: 444,
    effectiveFrom: new Date(Date.now() - 60_000).toISOString(),
    effectiveUntil: new Date(Date.now() + 60_000).toISOString(),
  } });
  expect(overrideResponse.status(), await overrideResponse.text()).toBe(201);
  const override = (await overrideResponse.json()).data;
  syntheticOverrideId = override.id;
  expect(override.customRate).toBe(444);
  const overrideAudit = await prisma.auditLog.findFirstOrThrow({ where: { actorId: superAdminId, entityType: "OrganizationPricingOverride", entityId: syntheticOverrideId, action: "ORGANIZATION_PRICING_OVERRIDE_CREATED" } });
  expect(overrideAudit.after).toMatchObject({ changedFields: ["organizationId", "pricingPlanId", "customRate", "effectiveFrom", "effectiveUntil"], values: { customRate: 444 } });
});

test("Admin pricing rejects missing, non-admin, and revoked sessions", async ({ page }) => {
  test.skip(!enabled, "Run against a fresh disposable DB with OORO_HIRING_BROWSER_TESTS=true.");
  const missing = await page.request.get("/api/admin/pricing");
  expect(missing.status()).toBe(401);
  expect(await missing.json()).toMatchObject({ error: { code: "ADMIN_AUTH_REQUIRED" } });

  const origin = new URL(process.env.PLAYWRIGHT_BASE_URL ?? "http://127.0.0.1:3137").origin;
  const signIn = async (path: string, email: string) => {
    const login = await page.request.post(path, { headers: { origin }, data: { email, password } });
    expect(login.status()).toBe(200);
    const { challengeToken } = (await login.json()).data;
    const verified = await page.request.post("/api/auth/admin/mfa", { headers: { origin }, data: { challengeToken, code: nextAdminCode(email) } });
    expect(verified.status()).toBe(200);
  };
  await signIn("/api/auth/hr/login", hrEmail);
  const hrDenied = await page.request.get("/api/admin/pricing");
  expect(hrDenied.status()).toBe(403);
  expect(await hrDenied.json()).toMatchObject({ error: { code: "ADMIN_ACCESS_DENIED" } });

  await signIn("/api/auth/admin/login", adminEmail);
  await prisma.session.updateMany({ where: { userId: superAdminId, revokedAt: null }, data: { revokedAt: new Date() } });
  const revoked = await page.request.get("/api/admin/pricing");
  expect(revoked.status()).toBe(401);
  expect(await revoked.json()).toMatchObject({ error: { code: "SESSION_EXPIRED" } });
});

