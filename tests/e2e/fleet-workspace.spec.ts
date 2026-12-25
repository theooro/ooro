import { createHash, randomUUID } from "node:crypto";
import { PrismaClient } from "@prisma/client";
import { expect, test, type Page } from "@playwright/test";
import { completeAdminMfa } from "./admin-mfa";
import { hashPassword } from "../../apps/api/src/domain/admin-password-auth";

const enabled = process.env.OORO_FLEET_BROWSER_TESTS === "true" && /127\.0\.0\.1:55432\/ooro_fleet(?:\?|$)/.test(process.env.DATABASE_URL ?? "");
const prisma = new PrismaClient();
const suffix = randomUUID();
const owner = { email: `fleet-owner-${suffix}@example.test`, name: `Synthetic fleet ${suffix.slice(0, 6)}`, token: randomUUID() };
const otherOwner = { email: `other-fleet-${suffix}@example.test`, name: `Other fleet ${suffix.slice(0, 6)}`, token: randomUUID() };
const unrelated = { email: `advertiser-${suffix}@example.test`, name: "Synthetic advertiser", token: randomUUID() };
const pendingFleet = { email: `pending-fleet-${suffix}@example.test`, name: `Pending fleet ${suffix.slice(0, 6)}`, token: randomUUID() };
const admin = { email: `ops-${suffix}@example.test`, password: "synthetic operations password 123", id: "" };
const finance = { email: `finance-${suffix}@example.test`, password: "synthetic finance password 123", id: "" };
let ownerId = ""; let otherOwnerId = ""; let unrelatedId = ""; let pendingFleetId = ""; let pendingOrgId = ""; let pendingVerificationId = ""; let orgId = ""; let otherOrgId = ""; let vehicleId = ""; let otherVehicleId = ""; let unassignedVehicleId = ""; let displayId = ""; let healthDisplayIds: string[] = []; let requestId = ""; let adminId = ""; let financeId = "";

async function account(email: string, name: string, accountType = "NETWORK") {
  const value = await prisma.webAccount.create({ data: { email, passwordHash: "synthetic-browser-session-only", name, accountType, onboardingStatus: "COMPLETED" } });
  return value.id;
}
async function webSession(email: string, rawToken: string) {
  await prisma.webSession.create({ data: { tokenHash: createHash("sha256").update(rawToken).digest("hex"), ownerEmail: email, expiresAt: new Date(Date.now() + 60 * 60_000) } });
}
async function setWebCookie(page: Page, token: string) {
  await page.context().addCookies([{ name: "ooro_web_session", value: token, url: "http://127.0.0.1:3137", httpOnly: true, sameSite: "Lax" }]);
}
async function loginAdmin(page: Page, email: string, password: string) {
  await page.goto("/admin/login");
  await page.getByLabel("Admin email").fill(email);
  await page.getByLabel("Password").fill(password);
  const [response] = await Promise.all([page.waitForResponse(item => item.url().endsWith("/api/auth/admin/login")), page.getByRole("button", { name: "Sign in" }).click()]);
  expect(response.status()).toBe(200);
  await completeAdminMfa(page, email);
  await expect(page).toHaveURL(/\/admin$/);
}

test.beforeAll(async () => {
  if (!enabled) return;
  ownerId = await account(owner.email, owner.name);
  otherOwnerId = await account(otherOwner.email, otherOwner.name);
  unrelatedId = await account(unrelated.email, unrelated.name, "BRAND");
  pendingFleetId = await account(pendingFleet.email, pendingFleet.name);
  await webSession(owner.email, owner.token); await webSession(otherOwner.email, otherOwner.token); await webSession(unrelated.email, unrelated.token); await webSession(pendingFleet.email, pendingFleet.token);
  const createOrg = async (name: string, accountId: string) => prisma.organization.create({ data: { name, type: "FLEET", verificationStatus: "VERIFIED", members: { create: { userId: accountId, role: "OWNER" } }, fleetMemberships: { create: { accountId, role: "OWNER", status: "ACTIVE" } } } });
  const org = await createOrg(owner.name, ownerId); orgId = org.id;
  const otherOrg = await createOrg(otherOwner.name, otherOwnerId); otherOrgId = otherOrg.id;
  const driverUser = await prisma.user.create({ data: { phone: `fleet-${suffix}`, name: "Synthetic Driver", role: "DRIVER", accountStatus: "ACTIVE" } });
  const driver = await prisma.driver.create({ data: { userId: driverUser.id, onboardingStatus: "APPROVED" } });
  const vehicle = await prisma.vehicle.create({ data: { driverId: driver.id, type: "AUTO", registrationNumber: `QA-${suffix.slice(0, 8)}`, city: "Synthetic City", manufacturer: "Test", model: "Test", status: "ACTIVE", fleetOrganizationId: orgId } }); vehicleId = vehicle.id;
  const otherVehicle = await prisma.vehicle.create({ data: { driverId: driver.id, type: "CAB", registrationNumber: `QB-${suffix.slice(0, 8)}`, city: "Other City", manufacturer: "Test", model: "Test", status: "ACTIVE", fleetOrganizationId: otherOrgId } }); otherVehicleId = otherVehicle.id;
  const unassignedVehicle = await prisma.vehicle.create({ data: { driverId: driver.id, type: "AUTO", registrationNumber: `QC-${suffix.slice(0, 8)}`, city: "Synthetic City", manufacturer: "Test", model: "Test", status: "ACTIVE" } }); unassignedVehicleId = unassignedVehicle.id;
  const display = await prisma.display.create({ data: { deviceId: `fleet-device-${suffix}`, name: "Synthetic fleet screen", vehicleId, state: "READY", lastHeartbeatAt: new Date(Date.now() - 120_000), lastLatitude: 12.9716, lastLongitude: 77.5946, lastLocationAccuracy: 18, lastLocationAt: new Date() } }); displayId = display.id;
  const freshnessFixtures = await Promise.all([{ name: "Synthetic stale GPS", lastLocationAt: new Date(Date.now() - 26 * 60 * 60_000), lastLocationAccuracy: 55 }, { name: "Synthetic future GPS", lastLocationAt: new Date(Date.now() + 5 * 60_000), lastLocationAccuracy: 10 }, { name: "Synthetic no GPS", lastLocationAt: null, lastLocationAccuracy: null }].map((fixture, index) => prisma.display.create({ data: { deviceId: `fleet-health-${index}-${suffix}`, name: fixture.name, vehicleId, state: "READY", lastLocationAt: fixture.lastLocationAt, lastLocationAccuracy: fixture.lastLocationAccuracy } }))); healthDisplayIds = freshnessFixtures.map(row => row.id);
  const ops = await prisma.user.create({ data: { email: admin.email, name: "Synthetic Operations", role: "ADMIN", accountStatus: "ACTIVE", passwordHash: await hashPassword(admin.password) } }); admin.id = ops.id; adminId = ops.id;
  const financeUser = await prisma.user.create({ data: { email: finance.email, name: "Synthetic Finance", role: "FINANCE", accountStatus: "ACTIVE", passwordHash: await hashPassword(finance.password) } }); finance.id = financeUser.id; financeId = financeUser.id;
  await prisma.adminLoginAttempt.deleteMany({ where: { key: { in: [`email:${admin.email}`, `email:${finance.email}`, "ip:127.0.0.1"] } } });
});

test.afterAll(async () => {
  if (enabled) {
    if (requestId) { await prisma.auditLog.deleteMany({ where: { entityType: "FleetRequest", entityId: requestId } }); await prisma.fleetRequest.deleteMany({ where: { id: requestId } }); }
    if (displayId || healthDisplayIds.length) await prisma.display.deleteMany({ where: { id: { in: [displayId, ...healthDisplayIds].filter(Boolean) } } });
    if (vehicleId || otherVehicleId) await prisma.vehicle.deleteMany({ where: { id: { in: [vehicleId, otherVehicleId, unassignedVehicleId].filter(Boolean) } } });
    if (adminId) await prisma.auditLog.deleteMany({ where: { actorId: adminId } });
    if (ownerId || otherOwnerId) await prisma.driver.deleteMany({ where: { user: { phone: `fleet-${suffix}` } } });
    await prisma.user.deleteMany({ where: { id: { in: [adminId, financeId].filter(Boolean) } } });
    await prisma.webSession.deleteMany({ where: { ownerEmail: { in: [owner.email, otherOwner.email, unrelated.email, pendingFleet.email] } } });
    await prisma.webAccount.deleteMany({ where: { id: { in: [ownerId, otherOwnerId, unrelatedId, pendingFleetId].filter(Boolean) } } });
    await prisma.organization.deleteMany({ where: { id: { in: [orgId, otherOrgId, pendingOrgId].filter(Boolean) } } });
  }
  await prisma.$disconnect();
});

test("fleet data is ownership scoped, location coordinates stay withheld, and requests receive audited operations review", async ({ page, browser }) => {
  test.skip(!enabled, "Use a fresh disposable ooro_fleet PostgreSQL database and enable OORO_FLEET_BROWSER_TESTS.");
  const anonymous = await page.request.get("/api/fleet/workspace");
  expect(anonymous.status()).toBe(401);
  expect((await page.request.get("/api/admin/map-provider")).status()).toBe(401);
  expect((await page.request.get("/api/admin/map-tiles/0/0/0")).status()).toBe(401);
  await page.goto("/fleet");
  await expect(page).toHaveURL(/\/login/);

  await setWebCookie(page, owner.token);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/fleet");
  await expect(page.getByRole("heading", { name: owner.name })).toBeVisible();
  await expect(page.getByText(/Precise fleet locations are withheld/)).toBeVisible();
  // Screen details live in the vehicle drawer.
  await page.getByRole("button", { name: `View vehicle QA-${suffix.slice(0, 8)}` }).click();
  const drawer = page.getByRole("dialog");
  await expect(drawer.getByText("Synthetic fleet screen")).toBeVisible();
  await expect(drawer.getByText(/GPS: Recent/)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(drawer).toBeHidden();
  const ownerData = await (await page.request.get("/api/fleet/workspace")).json();
  expect(ownerData.data.counts).toEqual({ vehicles: 1, drivers: 1, screens: 4 });
  const currentScreen = ownerData.data.screens.find((screen: { id: string }) => screen.id === displayId);
  expect(currentScreen).toMatchObject({ connectivity: "STALE", gps: { state: "RECENT", accuracyMeters: 18 } });
  expect(ownerData.data.screens.find((screen: { name: string }) => screen.name === "Synthetic stale GPS").gps.state).toBe("STALE");
  expect(ownerData.data.screens.find((screen: { name: string }) => screen.name === "Synthetic future GPS").gps.state).toBe("INVALID_TIMESTAMP");
  expect(ownerData.data.screens.find((screen: { name: string }) => screen.name === "Synthetic no GPS").gps.state).toBe("NOT_REPORTED");
  expect(ownerData.data.screens[0]).not.toHaveProperty("lastLatitude");
  expect(JSON.stringify(ownerData)).not.toContain("12.9716");
  expect(ownerData.data.locationPolicy.coordinatesAvailable).toBe(false);

  const idempotencyKey = randomUUID();
  const sameOrigin = { headers: { origin: new URL(process.env.PLAYWRIGHT_BASE_URL ?? "http://127.0.0.1:3137").origin } };
  const submitRequest = () => page.request.post("/api/fleet/requests", { ...sameOrigin, data: { requestType: "DEVICE_ISSUE", idempotencyKey, details: { description: "Synthetic screen mounting issue for browser testing." } } });
  const createdResponse = await submitRequest(); expect(createdResponse.status()).toBe(201); requestId = (await createdResponse.json()).data.id;
  const duplicateResponse = await submitRequest(); expect(duplicateResponse.status()).toBe(200); expect((await duplicateResponse.json()).data).toMatchObject({ id: requestId, duplicate: true });
  expect(await prisma.fleetRequestHistory.count({ where: { requestId } })).toBe(1);

  const other = await browser.newPage({ viewport: { width: 390, height: 844 } });
  await other.context().addCookies([{ name: "ooro_web_session", value: otherOwner.token, url: "http://127.0.0.1:3137", httpOnly: true, sameSite: "Lax" }]);
  const otherData = await (await other.request.get("http://127.0.0.1:3137/api/fleet/workspace")).json();
  expect(otherData.data.fleet.id).toBe(otherOrgId); expect(otherData.data.counts.vehicles).toBe(1); expect(otherData.data.counts.screens).toBe(0);
  const crossVehicleRequest = await other.request.post("http://127.0.0.1:3137/api/fleet/requests", { ...sameOrigin, data: { requestType: "VEHICLE_ONBOARDING", idempotencyKey: randomUUID(), details: { description: "Attempt to reference another fleet vehicle.", vehicleId } } });
  expect(crossVehicleRequest.status()).toBe(404);
  await other.goto("http://127.0.0.1:3137/fleet"); expect(await other.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  const brand = await browser.newPage(); await brand.context().addCookies([{ name: "ooro_web_session", value: unrelated.token, url: "http://127.0.0.1:3137", httpOnly: true, sameSite: "Lax" }]);
  expect((await brand.request.get("http://127.0.0.1:3137/api/fleet/workspace")).status()).toBe(403);

  const pending = await browser.newPage(); await pending.context().addCookies([{ name: "ooro_web_session", value: pendingFleet.token, url: "http://127.0.0.1:3137", httpOnly: true, sameSite: "Lax" }]);
  const application = await pending.request.post("http://127.0.0.1:3137/api/onboarding/network", { ...sameOrigin, data: { role: "FLEET_OPERATOR", fleetSize: "3", vehicleType: "AUTO", city: "Synthetic City", operatingAreas: "Synthetic corridor", phone: "+919876543210", name: pendingFleet.name } });
  expect(application.status()).toBe(200);
  const pendingMembership = await prisma.fleetMembership.findUnique({ where: { accountId: pendingFleetId }, include: { organization: { include: { verificationRequests: true } } } });
  expect(pendingMembership).toMatchObject({ role: "OWNER", status: "PENDING_REVIEW", organization: { type: "FLEET", verificationStatus: "PENDING_REVIEW" } });
  pendingOrgId = pendingMembership!.organizationId; pendingVerificationId = pendingMembership!.organization.verificationRequests[0].id;
  expect((await pending.request.get("http://127.0.0.1:3137/api/fleet/workspace")).status()).toBe(403);

  const financePage = await browser.newPage();
  await loginAdmin(financePage, finance.email, finance.password);
  expect((await financePage.request.get("/api/admin/fleet-requests")).status()).toBe(403);
  expect((await financePage.request.get("/api/admin/verifications")).status()).toBe(403);
  expect((await financePage.request.get("/api/admin/map-provider")).status()).toBe(403);
  expect((await financePage.request.get("/api/admin/map-tiles/0/0/0")).status()).toBe(403);
  await financePage.close();
  const adminPage = await browser.newPage();
  await loginAdmin(adminPage, admin.email, admin.password);
  const providerResponse = await adminPage.request.get("/api/admin/map-provider");
  expect(providerResponse.status()).toBe(200);
  const providerPayload = await providerResponse.json();
  if (process.env.OORO_ADMIN_MAP_PROVIDER_TYPE === "google-maps-js") {
    expect(providerPayload.data).toMatchObject({ configured: true, providerType: "google-maps-js", googleBrowserKey: process.env.OORO_ADMIN_MAP_GOOGLE_BROWSER_KEY });
    expect(JSON.stringify(providerPayload)).not.toContain(process.env.OORO_ADMIN_MAP_TILE_AUTH_HEADER_VALUE ?? "never-match-private-secret");
  } else {
    expect(providerPayload.data).toMatchObject({ configured: false });
    expect(JSON.stringify(providerPayload)).not.toContain("synthetic-provider-key");
  }
  expect((await adminPage.request.get("/api/admin/map-tiles/0/0/0")).status()).toBe(502);
  expect((await adminPage.request.get("/api/admin/verifications")).status()).toBe(200);
  await adminPage.goto("/admin/network");
  await adminPage.getByRole("button", { name: `Edit QC-${suffix.slice(0, 8)}` }).click();
  await adminPage.getByLabel("Verified fleet").selectOption(orgId);
  const assignment = adminPage.waitForResponse(response => response.url().endsWith("/api/admin/network") && response.request().method() === "POST");
  await adminPage.getByRole("button", { name: "Save record" }).click();
  expect((await assignment).status()).toBe(200);
  expect(await prisma.vehicle.findUnique({ where: { id: unassignedVehicleId }, select: { fleetOrganizationId: true } })).toMatchObject({ fleetOrganizationId: orgId });
  const verification = await adminPage.request.patch("/api/admin/verifications", { headers: { Origin: new URL(process.env.PLAYWRIGHT_BASE_URL ?? "http://127.0.0.1:3137").origin }, data: { id: pendingVerificationId, status: "VERIFIED" } });
  expect(verification.status()).toBe(200);
  expect(await prisma.fleetMembership.findUnique({ where: { accountId: pendingFleetId }, select: { status: true } })).toMatchObject({ status: "ACTIVE" });
  expect((await pending.request.get("http://127.0.0.1:3137/api/fleet/workspace")).status()).toBe(200);
  await pending.close();
  await adminPage.setViewportSize({ width: 1440, height: 900 }); await adminPage.goto("/admin/fleet-requests");
  await expect(adminPage.getByRole("heading", { name: "Fleet requests" })).toBeVisible();
  const card = adminPage.locator("section").filter({ hasText: "Synthetic screen mounting issue" }).first();
  await expect(card).toBeVisible();
  const transition = async (status: string) => {
    const update = adminPage.waitForResponse(response => response.url().endsWith("/api/admin/fleet-requests") && response.request().method() === "PATCH");
    await card.getByRole("button", { name: status, exact: true }).click();
    expect((await update).status()).toBe(200);
    await expect(card).toContainText(status);
  };
  await transition("Under Review");
  await transition("Approved");
  await card.getByLabel("Schedule date").fill(new Date(Date.now() + 2 * 86400000).toISOString().slice(0, 16));
  await transition("Scheduled");
  await transition("Completed");
  expect(await prisma.fleetRequest.findUnique({ where: { id: requestId }, select: { status: true, completedAt: true } })).toMatchObject({ status: "COMPLETED" });
  expect(await prisma.fleetRequestHistory.count({ where: { requestId } })).toBe(5);
  expect(await prisma.auditLog.count({ where: { actorId: adminId, action: "FLEET_REQUEST_STATUS_CHANGED", entityId: requestId } })).toBe(4);
  await adminPage.setViewportSize({ width: 390, height: 844 }); await adminPage.reload(); await expect(card).toBeVisible();
  expect(await adminPage.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  const filter = adminPage.getByLabel("Filter by status"); await filter.focus(); await expect(filter).toBeFocused();
  await adminPage.close();
});
