import { expect, test } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { hasVerifiedPlayback } from "../../lib/admin/command-center";
import type { Screen } from "../../lib/admin/types";

import { loginStaff } from "../platform/fixtures";
const preview = "/admin";
test.beforeEach(async ({ page, context }) => {
  await loginStaff(context);
  const now=Date.now(),areas=["Koramangala","Indiranagar","Whitefield","Jayanagar"];
  const screens=Array.from({length:14},(_,i)=>({screenId:"sample-screen-"+(i+1),deviceId:"sample-device-"+(i+1),screenName:"OORO "+String(i+1).padStart(3,"0"),vehicleIdentifier:"KA 01 "+(i%2?"CAB":"AUTO")+" "+(2041+i),screenType:i%2?"CAB_SCREEN":"AUTO_SCREEN",city:"Bengaluru",area:areas[i%4],createdAt:new Date(now-86400000*14).toISOString(),pairingStatus:i===13?"UNPAIRED":"PAIRED",connectivity:i===13?"NEVER_CONNECTED":i===3||i===7?"OFFLINE":i===9?"STALE":"ONLINE",lastHeartbeatAt:i===13?undefined:new Date(now-(i===3||i===7?3600000:i===9?240000:15000)).toISOString(),playbackState:i===13?null:i===3?"OFFLINE_PLAYBACK":i===7?"ERROR":"PLAYING",currentCreativeTrust:[3,7,9,13].includes(i)?"UNKNOWN":"VERIFIED_RECENT_PROOF",currentCampaignName:i===13?null:"Synthetic campaign",currentCreativeName:i===13?null:"Synthetic creative"}));
  await page.route("**/api/admin/screens",route=>route.fulfill({json:{data:page.url().includes("empty=1")?[]:screens}}));
  await page.route("**/api/admin/overview",route=>route.fulfill({json:{data:{total:page.url().includes("empty=1")?0:14,online:10,offline:4,playing:10,idle:0,errors:1,activeCampaigns:8,legacyScheduledCampaigns:0,pendingCampaigns:2,pendingCreatives:3,playsToday:18432,manifestFailures:1}}}));
});

test("verified playback excludes stale, future, unpaired, offline, and untrusted reports", () => {
  const now = Date.now();
  const screen: Screen = { screenId: "s", deviceId: "d", screenName: "S", screenType: "AUTO_SCREEN", city: "Bengaluru", area: "Indiranagar", createdAt: new Date(now).toISOString(), pairingStatus: "PAIRED", connectivity: "ONLINE", playbackState: "PLAYING", currentCreativeTrust: "VERIFIED_RECENT_PROOF", lastHeartbeatAt: new Date(now - 15000).toISOString() };
  expect(hasVerifiedPlayback(screen, now)).toBe(true);
  for (const patch of [{ lastHeartbeatAt: new Date(now - 120001).toISOString() }, { lastHeartbeatAt: new Date(now + 30001).toISOString() }, { lastHeartbeatAt: "invalid" }, { pairingStatus: "UNPAIRED" as const }, { connectivity: "OFFLINE" as const }, { currentCreativeTrust: "UNKNOWN" as const }, { playbackState: "OFFLINE_PLAYBACK" }]) {
    expect(hasVerifiedPlayback({ ...screen, ...patch }, now)).toBe(false);
  }
});

test("filters, searches, paginates, exports and inspects the actual dashboard", async ({ page }) => {
  await page.goto(preview);
  await expect(page.getByRole("heading", { name: "Network command center." })).toBeVisible();
  await expect(page.getByText("1–6 of 14 screens")).toBeVisible();
  await page.getByRole("button", { name: "Next page" }).click();
  await expect(page.getByText("7–12 of 14 screens")).toBeVisible();
  await page.getByRole("button", { name: "Needs attention 3", exact: true }).click();
  await expect(page.getByText("1–3 of 3 screens")).toBeVisible();
  await page.getByRole("button", { name: "Inspect OORO 004", exact: true }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await expect(page.getByText("Cached content may continue playing while offline.")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).not.toBeVisible();
  await expect(page.getByRole("button", { name: "Inspect OORO 004", exact: true })).toBeFocused();
  await page.getByRole("button", { name: "All screens 14", exact: true }).click();
  await page.getByRole("textbox", { name: "Search fleet" }).fill("KA 01 AUTO 2041");
  await expect(page.getByText("1–1 of 1 screens")).toBeVisible();
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export CSV" }).click();
  expect((await download).suggestedFilename()).toBe("ooro-fleet.csv");
  await page.getByRole("textbox", { name: "Search fleet" }).fill("no-such-screen");
  await expect(page.getByRole("heading", { name: "No matching screens" })).toBeVisible();
  await page.getByRole("button", { name: "Clear filters" }).click();
  await page.getByRole("combobox", { name: "Filter by area" }).selectOption("Whitefield");
  await expect(page.getByText("1–3 of 3 screens")).toBeVisible();
});

test("empty and restricted role states stay useful", async ({ page, context }) => {
  await page.goto(`${preview}?empty=1`);
  await expect(page.getByRole("heading", { name: "Your network starts here" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Add a screen" })).toHaveAttribute("href", "/admin/screens/new");
  await loginStaff(context,"FINANCE");
  await page.goto(preview);
  await expect(page.getByRole("heading", { name: "Fleet access is restricted" })).toBeVisible();
  await expect(page.getByRole("textbox", { name: "Search fleet" })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "New campaign" })).toHaveCount(0);
});

test("live API failures preserve fleet, retry recovers, and failed refresh retains data", async ({ page }) => {
  let failOverview = true;
  let failFleet = false;
  const now = new Date().toISOString();
  await page.route("**/api/admin/overview", route => route.fulfill({ status: failOverview ? 503 : 200, json: failOverview ? { error: { message: "Overview temporarily unavailable" } } : { data: { total: 1, online: 1, offline: 0, playing: 1, idle: 0, errors: 0, activeCampaigns: 2, legacyScheduledCampaigns: 0, pendingCampaigns: 0, pendingCreatives: 0, playsToday: 100, manifestFailures: 0 } } }));
  await page.route("**/api/admin/screens", route => route.fulfill({ status: failFleet ? 503 : 200, json: failFleet ? { error: { message: "Fleet temporarily unavailable" } } : { data: [{ screenId: "test-screen", deviceId: "test-device", screenName: "API screen", screenType: "AUTO_SCREEN", city: "Bengaluru", area: "Indiranagar", pairingStatus: "PAIRED", createdAt: now, lastHeartbeatAt: now, connectivity: "ONLINE", playbackState: "PLAYING", currentCreativeTrust: "VERIFIED_RECENT_PROOF" }] } }));
  await page.goto(`${preview}?source=live`);
  await expect(page.locator(".cc-error")).toContainText("Overview temporarily unavailable");
  await expect(page.getByText("API screen", { exact: true })).toBeVisible();
  failOverview = false;
  await page.getByRole("button", { name: "Retry", exact: true }).click();
  await expect(page.locator(".cc-error")).toHaveCount(0);
  await expect(page.getByText("100", { exact: true })).toBeVisible();
  failFleet = true;
  await page.getByRole("button", { name: "Refresh", exact: true }).click();
  await expect(page.locator(".cc-error")).toContainText("Last successful data stays visible");
  await expect(page.getByText("API screen", { exact: true })).toBeVisible();
});

test("desktop and mobile accessibility and responsive navigation", async ({ page }) => {
  for (const width of [360, 390, 412, 430, 768, 1024, 1280, 1440]) {
    await page.setViewportSize({ width, height: 1000 });
    await page.goto(preview);
    await expect(page.getByText("1–6 of 14 screens")).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    const scan = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa"]).analyze();
    expect(scan.violations).toEqual([]);
    await page.screenshot({ path: `test-results/internal-dashboard-${width}.png`, fullPage: true });
    if (width === 360) {
      await page.getByRole("button", { name: "Open navigation" }).click();
      await expect(page.getByRole("link", { name: "Overview", exact: true })).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(page.getByRole("button", { name: "Open navigation" })).toBeFocused();
    }
    await page.getByRole("button", { name: /Inspect OORO/ }).first().click();
    await expect(page.getByRole("dialog")).toBeVisible();
    const detailScan = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa"]).analyze();
    expect(detailScan.violations).toEqual([]);
    await page.keyboard.press("Escape");
  }
});
