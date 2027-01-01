import { PrismaClient } from "@prisma/client";
import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { completeAdminMfa } from "./admin-mfa";
import { hashPassword } from "../../apps/api/src/domain/admin-password-auth";

const enabled = process.env.OORO_ADMIN_UI_BROWSER_TESTS === "true"
  && /127\.0\.0\.1:55432\/ooro_(?:audit|fleet)(?:\?|$)/.test(process.env.DATABASE_URL ?? "");
const prisma = new PrismaClient();
const password = "synthetic layout browser password 123";
const actorIds: string[] = [];
let suffix = "";
let email = "";
let layoutId: string | undefined;

// One account per test: sign-in codes are single use, so tests that share an
// account run out of accepted time steps when they finish quickly.
test.beforeEach(async () => {
  if (!enabled) return;
  suffix = randomUUID();
  email = `layout-map-${suffix}@example.test`;
  const actor = await prisma.user.create({ data: { phone: `layout-map-${suffix}`, email, name: "Synthetic Layout Reviewer", passwordHash: await hashPassword(password), role: "ADMIN", accountStatus: "ACTIVE" } });
  actorIds.push(actor.id);
  await prisma.adminLoginAttempt.deleteMany({ where: { key: { in: [`email:${email}`, "ip:127.0.0.1"] } } });
});

test.afterAll(async () => {
  if (enabled) {
    if (layoutId) {
      await prisma.auditLog.deleteMany({ where: { entityId: layoutId, entityType: "LayoutTemplate" } });
      await prisma.layoutTemplate.deleteMany({ where: { id: layoutId } });
    }
    await prisma.session.deleteMany({ where: { userId: { in: actorIds } } });
    await prisma.auditLog.deleteMany({ where: { actorId: { in: actorIds } } });
    await prisma.user.deleteMany({ where: { id: { in: actorIds } } });
  }
  await prisma.$disconnect();
});

async function signIn(page: Page) {
  await page.goto("/admin/login");
  await page.getByLabel("Admin email").fill(email);
  await page.getByLabel("Password").fill(password);
  const [login] = await Promise.all([
    page.waitForResponse(response => response.url().endsWith("/api/auth/admin/login")),
    page.getByRole("button", { name: "Sign in" }).click(),
  ]);
  expect(login.status()).toBe(200);
  await completeAdminMfa(page, email);
  await expect(page).toHaveURL(/\/admin$/);
  expect((await page.context().cookies()).some(cookie => cookie.name === "ooro_session" && cookie.httpOnly)).toBe(true);
}

test("Layout Studio UI saves a real draft and remains usable by keyboard on mobile", async ({ page }) => {
  test.skip(!enabled, "Set OORO_ADMIN_UI_BROWSER_TESTS=true against a fresh disposable audit database.");
  await page.setViewportSize({ width: 1440, height: 900 });
  await signIn(page);
  await page.goto("/admin/layout-studio");
  await expect(page.getByRole("heading", { name: "Design the screen experience." })).toBeVisible();
  await page.getByRole("button", { name: /OORO Standard/ }).click();
  await expect(page.getByTestId("standard-main-zone")).toBeVisible();
  await expect(page.getByTestId("standard-sponsor-zone")).toBeVisible();
  await page.getByRole("button", { name: "Back to Layout Studio" }).click();
  await page.getByRole("button", { name: /OORO Custom/ }).click();
  await page.getByLabel("Layout name").fill(`Synthetic browser draft ${suffix}`);
  const save = page.waitForResponse(response => response.url().endsWith("/api/admin/layout-studio") && response.request().method() === "POST");
  await page.getByRole("button", { name: "Save draft" }).click();
  const saveResponse = await save;
  expect(saveResponse.status()).toBe(201);
  const saved = await saveResponse.json();
  layoutId = saved.data.id;
  expect(await prisma.layoutTemplate.findUnique({ where: { id: layoutId }, select: { name: true, state: true } })).toMatchObject({ name: `Synthetic browser draft ${suffix}`, state: "DRAFT" });
  await expect(page.getByTestId("layout-studio-message")).toContainText("Draft saved securely.");
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  const back = page.getByRole("button", { name: "Back to Layout Studio" });
  await back.focus();
  await expect(back).toBeFocused();
  await expect(page.getByRole("button", { name: "Save draft" })).toBeVisible();
});

test("Admin map stays usable with no approved tile provider and does not request external tiles", async ({ page }) => {
  test.skip(!enabled, "Set OORO_ADMIN_UI_BROWSER_TESTS=true against a fresh disposable audit database.");
  const fixture = { id: randomUUID(), name: "Synthetic fallback screen", vehicle: { registrationNumber: "SYNTHETIC-FALLBACK", city: "Synthetic City", type: "AUTO" }, lastLatitude: 12.9716, lastLongitude: 77.5946, lastLocationAt: new Date().toISOString(), lastHeartbeatAt: new Date().toISOString() };
  await page.route("**/api/admin/map", route => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ data: [fixture] }) }));
  await page.route("**/api/admin/map-provider", route => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ data: { configured: false, message: "Synthetic test: approved provider missing." } }) }));
  const tileRequests: string[] = [];
  page.on("request", request => { if (/tile\.openstreetmap\.org|map-tiles/.test(request.url())) tileRequests.push(request.url()); });
  await signIn(page);
  await page.goto("/admin/map");
  await expect(page.getByRole("heading", { name: "Live map" })).toBeVisible();
  await expect(page.getByRole("status")).toContainText("Synthetic test: approved provider missing.");
  await expect(page.getByRole("heading", { name: "Screen records" })).toBeVisible();
  await expect(page.getByRole("button", { name: /Synthetic fallback screen/ })).toBeVisible();
  await expect(page.locator(".leaflet-container")).toHaveCount(0);
  expect(tileRequests).toHaveLength(0);
});

test("live map follows a screen over the authenticated socket without reloading the list", async ({ page }) => {
  test.skip(!enabled || !process.env.OORO_LIVE_TRACKING_PUBLIC_URL, "needs the API with live tracking switched on");
  const now = () => new Date();
  const screen = await prisma.display.create({ data: { deviceId: `live-${suffix}`, name: `Synthetic live ${suffix}`, lastHeartbeatAt: now(), lastLatitude: 12.9716, lastLongitude: 77.5946, lastLocationAt: new Date(Date.now() - 600_000) } });
  try {
    await signIn(page);
    await page.goto("/admin/map");
    await expect(page.getByText("Connected: positions update as screens report them.")).toBeVisible({ timeout: 30_000 });
    // From here only the socket can bring news.
    await page.route("**/api/admin/map", route => route.abort());
    await page.getByRole("button", { name: new RegExp(screen.name) }).first().click();
    await expect(page.getByText("12.99900", { exact: false })).toHaveCount(0);
    await prisma.display.update({ where: { id: screen.id }, data: { lastLatitude: 12.999, lastLocationAt: now(), lastHeartbeatAt: now() } });
    await expect(page.getByText("12.99900", { exact: false }).first()).toBeVisible({ timeout: 10_000 });
    await prisma.display.update({ where: { id: screen.id }, data: { state: "DELETED" } });
    await expect(page.getByText(screen.name)).toHaveCount(0, { timeout: 10_000 });
  } finally { await prisma.display.delete({ where: { id: screen.id } }); }
});

test("MapLibre admin map renders an approved public style and keeps screen records selectable", async ({ page }) => {
  test.skip(!enabled, "Set OORO_ADMIN_UI_BROWSER_TESTS=true against a fresh disposable audit database.");
  const markerId = randomUUID();
  const fixture = {
    id: markerId,
    name: "Synthetic MapLibre screen",
    vehicle: { registrationNumber: "SYNTHETIC-MAPLIBRE", city: "Synthetic City", type: "AUTO" },
    lastLatitude: 12.9716,
    lastLongitude: 77.5946,
    lastLocationAt: new Date().toISOString(),
    lastHeartbeatAt: new Date().toISOString(),
  };
  const styleUrl = "https://tiles.example.test/styles/ooro/style.json";
  const requests: string[] = [];
  page.on("request", request => requests.push(request.url()));
  await page.route("**/api/admin/map", route => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ data: [fixture] }) }));
  await page.route("**/api/admin/map-provider", route => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ data: { configured: true, providerType: "maplibre-gl-js", mapLibreStyleUrl: styleUrl, attribution: "© OpenStreetMap contributors", license: "Open Database License" } }) }));
  await page.route(styleUrl, route => route.fulfill({
    status: 200,
    contentType: "application/json",
    headers: { "access-control-allow-origin": "*" },
    body: JSON.stringify({ version: 8, name: "Synthetic test style", sources: {}, layers: [{ id: "background", type: "background", paint: { "background-color": "#e7eef2" } }] }),
  }));

  await signIn(page);
  await page.goto("/admin/map");
  await expect(page.getByRole("heading", { name: "Live map" })).toBeVisible();
  await expect(page.getByTestId("maplibre-admin-map")).toBeVisible();
  await expect(page.locator(".maplibregl-canvas")).toBeVisible();
  await expect(page.getByText("Attribution: © OpenStreetMap contributors")).toBeVisible();
  await expect(page.getByRole("button", { name: /Synthetic MapLibre screen/ })).toBeVisible();
  await page.getByRole("button", { name: /Synthetic MapLibre screen/ }).click();
  await expect(page.getByRole("heading", { name: "Synthetic MapLibre screen" })).toBeVisible();
  expect(requests.filter(url => /tile\.openstreetmap\.org|map-tiles/.test(url))).toEqual([]);
  expect(requests.filter(url => url.startsWith("https://tiles.example.test/")).every(url => url === styleUrl)).toBe(true);
});

test("Admin live map renders configured attribution, handles blocked tiles, filters and selects only provided test fixtures", async ({ page }) => {
  test.skip(!enabled, "Set OORO_ADMIN_UI_BROWSER_TESTS=true against a fresh disposable audit database.");
  let failApi = false;
  const markerId = randomUUID();
  const fixture = {
    id: markerId,
    name: "Synthetic QA location (test only)",
    vehicle: { registrationNumber: "SYNTHETIC-ONLY", city: "Synthetic City", area: "QA", type: "AUTO", routeId: "synthetic-route", depotId: "synthetic-depot" },
    // Synthetic fixture coordinates are served only by this local browser test.
    lastLatitude: 12.9716,
    lastLongitude: 77.5946,
    lastLocationAccuracy: 18,
    lastLocationAt: new Date().toISOString(),
    lastHeartbeatAt: new Date(Date.now() - 10 * 60_000).toISOString(),
    currentCampaignId: "synthetic-campaign",
    currentCreativeId: "synthetic-creative",
    currentPlaybackState: "READY",
  };
  await page.route("**/api/admin/map", async route => {
    if (failApi) return route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ error: { message: "Synthetic map API failure" } }) });
    return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ data: [fixture] }) });
  });
  await page.route("**/api/admin/map-provider", route => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ data: { configured: true, tileUrlTemplate: "/api/admin/map-tiles/{z}/{x}/{y}", attribution: "Synthetic approved tile provider (test only)", license: "Synthetic test license" } }) }));
  let failTiles = true;
  const tileRequests: string[] = [];
  page.on("request", request => { if (/\/api\/admin\/map-tiles\//.test(request.url())) tileRequests.push(request.url()); });
  await page.route("**/api/admin/map-tiles/**", route => failTiles
    ? route.fulfill({ status: 502, contentType: "application/json", body: JSON.stringify({ error: { message: "Synthetic blocked provider tile" } }) })
    : route.fulfill({ status: 200, contentType: "image/png", body: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=", "base64") }));
  await signIn(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/admin/map");
  await expect(page.getByRole("heading", { name: "Live map" })).toBeVisible();
  await expect(page.getByText("Attribution: Synthetic approved tile provider (test only)")).toBeVisible();
  await expect(page.getByText("Provider license: Synthetic test license")).toBeVisible();
  await expect(page.getByRole("status").filter({ hasText: "Map tiles are unavailable" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Screen records" })).toBeVisible();
  await expect(page.getByRole("button", { name: /Synthetic QA location \(test only\)/ })).toBeVisible();
  const marker = page.locator(".leaflet-overlay-pane path.leaflet-interactive").first();
  await expect(marker).toBeVisible();
  await marker.click({ force: true });
  await expect(page.getByRole("heading", { name: "Synthetic QA location (test only)" })).toBeVisible();
  await expect(page.getByText("Offline", { exact: true })).toBeVisible();
  await expect(page.getByText(/±18m/)).toBeVisible();
  expect(tileRequests.length).toBeGreaterThan(0);
  expect(tileRequests.every(url => !url.includes("synthetic-provider-key"))).toBe(true);

  for (const [field, value] of [["City", "Synthetic City"], ["Connection status", "OFFLINE"], ["Vehicle type", "AUTO"], ["Vehicle", "SYNTHETIC-ONLY"], ["Campaign", "synthetic-campaign"]]) {
    await page.getByLabel(field, { exact: true }).selectOption(value);
    await expect(page.locator(".leaflet-overlay-pane path.leaflet-interactive")).toHaveCount(1);
  }
  await page.getByLabel("Search screens").fill("no-match");
  await expect(page.getByText("No screens match the current search and filters.")).toBeVisible();
  await page.getByLabel("Search screens").fill("");
  await page.getByRole("button", { name: "Zoom in" }).click();
  await page.mouse.move(600, 380);
  await page.mouse.down();
  await page.mouse.move(660, 420, { steps: 4 });
  await page.mouse.up();
  expect(tileRequests.length).toBeGreaterThan(1);

  failTiles = false;
  await page.reload();
  await expect(page.locator(".leaflet-tile-loaded").first()).toBeVisible();
  await expect(page.getByRole("status").filter({ hasText: "Map tiles are unavailable" })).toHaveCount(0);

  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  failApi = true;
  await page.reload();
  await expect(page.getByRole("alert").filter({ hasText: "Synthetic map API failure" })).toBeVisible();
});

test("Google Maps JavaScript load failure keeps OORO screen records and marker data available", async ({ page }) => {
  test.skip(!enabled, "Set OORO_ADMIN_UI_BROWSER_TESTS=true against a fresh disposable audit database.");
  const fixture = { id: randomUUID(), name: "Synthetic Google fallback screen", vehicle: { registrationNumber: "SYNTHETIC-GOOGLE", city: "Synthetic City", type: "AUTO" }, lastLatitude: 12.9716, lastLongitude: 77.5946, lastLocationAt: new Date().toISOString(), lastHeartbeatAt: new Date().toISOString() };
  await page.route("**/api/admin/map", route => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ data: [fixture] }) }));
  await page.route("**/api/admin/map-provider", route => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ data: { configured: true, providerType: "google-maps-js", googleBrowserKey: "synthetic-browser-key", googleMapId: "synthetic-map-id" } }) }));
  const googleRequests: string[] = [];
  page.on("request", request => { if (request.url().startsWith("https://maps.googleapis.com/maps/api/js")) googleRequests.push(request.url()); });
  await page.route("https://maps.googleapis.com/maps/api/js**", route => route.abort());
  await signIn(page);
  await page.goto("/admin/map");
  await expect(page.getByRole("heading", { name: "Live map" })).toBeVisible();
  await expect(page.getByRole("status")).toContainText("Google Maps could not be loaded");
  await expect(page.getByRole("heading", { name: "Screen records" })).toBeVisible();
  await expect(page.getByRole("button", { name: /Synthetic Google fallback screen/ })).toBeVisible();
  expect(googleRequests).toHaveLength(1);
  expect(googleRequests[0]).toContain("auth_referrer_policy=origin");
  expect(googleRequests[0]).toContain("synthetic-browser-key");
  expect(googleRequests[0]).not.toContain("server-secret");
});

test("Google map adapter renders OORO backend markers and selection using the Maps JS contract", async ({ page }) => {
  test.skip(!enabled, "Set OORO_ADMIN_UI_BROWSER_TESTS=true against a fresh disposable audit database.");
  const fixture = { id: randomUUID(), name: "Synthetic Google marker", vehicle: { registrationNumber: "SYNTHETIC-GOOGLE-MARKER", city: "Synthetic City", type: "AUTO" }, lastLatitude: 12.9716, lastLongitude: 77.5946, lastLocationAt: new Date().toISOString(), lastHeartbeatAt: new Date().toISOString() };
  await page.addInitScript(() => {
    class MapStub {
      element: HTMLElement; listeners = new Map<string, () => void>();
      constructor(element: HTMLElement) { this.element = element; element.dataset.googleMapStub = "ready"; }
      addListener(event: string, callback: () => void) { this.listeners.set(event, callback); setTimeout(callback, 0); return { remove: () => this.listeners.delete(event) }; }
      setCenter() {} setZoom() {} fitBounds() {}
    }
    class MarkerStub {
      button: HTMLButtonElement; listeners = new Map<string, () => void>();
      constructor(options: { map: MapStub; title: string }) { this.button = document.createElement("button"); this.button.type = "button"; this.button.textContent = options.title; this.button.setAttribute("aria-label", options.title); options.map.element.append(this.button); }
      addListener(event: string, callback: () => void) { this.button.addEventListener(event === "click" ? "click" : event, callback); return { remove: () => this.button.removeEventListener(event, callback) }; }
      setMap(map: MapStub | null) { if (!map) this.button.remove(); }
    }
    const target = window as unknown as { google?: unknown };
    target.google = { maps: { Map: MapStub, Marker: MarkerStub, LatLngBounds: class { extend() {} }, SymbolPath: { CIRCLE: 0 } } };
  });
  await page.route("**/api/admin/map", route => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ data: [fixture] }) }));
  await page.route("**/api/admin/map-provider", route => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ data: { configured: true, providerType: "google-maps-js", googleBrowserKey: "synthetic-browser-key" } }) }));
  await signIn(page);
  await page.goto("/admin/map");
  await expect(page.locator("[data-google-map-stub='ready']")).toBeVisible();
  await page.getByRole("button", { name: "Synthetic Google marker" }).first().click();
  await expect(page.getByTestId("screen-details").getByText("SYNTHETIC-GOOGLE-MARKER")).toBeVisible();
  await expect(page.getByText("12.971600, 77.594600")).toBeVisible();
  await expect(page.getByText("Google Maps branding and copyright attribution are rendered by the Maps JavaScript API within the map.")).toBeVisible();
});
