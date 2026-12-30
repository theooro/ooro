import { test, expect } from "@playwright/test";
import { PrismaClient } from "@prisma/client";
import { createCipheriv, createHash, randomBytes } from "node:crypto";
import { issueTokens } from "../../apps/api/src/http";
const enabled = process.env.OORO_FLEET_REQUEST_TESTS === "true" && /@127\.0\.0\.1:55444\/ooro_request_test(?:\?|$)/.test(process.env.DATABASE_URL ?? "");
test.skip(!enabled, "Requires disposable local database and local auth API");
function seal(tokens: { accessToken: string; refreshToken: string }) { const key = createHash("sha256").update("local-only-qa-session-secret-1234567890").digest(), iv = randomBytes(12), cipher = createCipheriv("aes-256-gcm", key, iv), encrypted = Buffer.concat([cipher.update(JSON.stringify(tokens), "utf8"), cipher.final()]); return [iv, cipher.getAuthTag(), encrypted].map(value => value.toString("base64url")).join("."); }
test("map rejects stale fixes, filters markers and reports tile failures", async ({ page, context }) => {
 const db = new PrismaClient(); const actor = await db.user.create({ data: { role: "ADMIN", accountStatus: "ACTIVE" } });
 await context.addCookies([{ name: "ooro_session", value: seal(await issueTokens(actor.id, actor.role)), url: "http://127.0.0.1:3147" }]);
 const now = Date.now(); const marker = { id: "synthetic-screen", name: "Synthetic screen", lastLatitude: 12.97, lastLongitude: 77.59, lastLocationAccuracy: 8, lastLocationAt: new Date(now).toISOString(), lastHeartbeatAt: new Date(now).toISOString(), currentCampaignId: "campaign-test", vehicle: { city: "Bengaluru", type: "AUTO", routeId: "route-test", depotId: "depot-test" } };
 await page.route("**/*", route => { const url = new URL(route.request().url()); if (url.pathname === "/api/admin/map") return route.fulfill({ json: { data: [marker, { ...marker, id: "stale", lastLocationAt: new Date(now - 700_000).toISOString() }, { ...marker, id: "future", lastLocationAt: new Date(now + 30_000).toISOString() }] } }); return ["127.0.0.1", "localhost"].includes(url.hostname) ? route.continue() : route.abort(); });
 await page.goto("/admin/map");
 await expect(page.getByText("Map tiles could not be loaded", { exact: false })).toBeVisible();
 await expect(page.getByText("OpenStreetMap contributors")).toBeVisible();
 await page.getByRole("button", { name: "Zoom in" }).click();
 await page.getByRole("button", { name: "Zoom out" }).click();
 await expect(page.locator(".leaflet-interactive")).toHaveCount(1);
 for (const [label, value] of [["city", "Bengaluru"], ["status", "ONLINE"], ["vehicleType", "AUTO"], ["campaign", "campaign-test"], ["route", "route-test"], ["depot", "depot-test"]]) await page.getByLabel(label, { exact: true }).fill(value);
 await expect(page.locator(".leaflet-interactive")).toHaveCount(1);
 await page.locator(".leaflet-interactive").click();
 await expect(page.getByText("Synthetic screen").first()).toBeVisible();
 await page.getByLabel("city", { exact: true }).fill("Other");
 await expect(page.getByText(/No recent valid GPS fixes match/)).toBeVisible();
 await expect(page.getByText("Select a screen")).toBeVisible();
 await db.$disconnect();
});
