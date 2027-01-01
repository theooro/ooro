import { expect, test, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
import AxeBuilder from "@axe-core/playwright";
import { studioModelFixture } from "./fixtures/studio-model";

async function assertPngHasImageContent(page: Page, png: Buffer, transparent = false) {
  const content = await page.evaluate(async (base64) => {
    const response = await fetch(`data:image/png;base64,${base64}`);
    const bitmap = await createImageBitmap(await response.blob());
    const canvas = document.createElement("canvas");
    canvas.width = 64;
    canvas.height = 64;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("2D image inspection context is unavailable");
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data;
    const colors = new Set<string>();
    let opaque = 0;
    let visible = 0;
    for (let index = 0; index < pixels.length; index += 4) {
      colors.add(`${pixels[index]},${pixels[index + 1]},${pixels[index + 2]}`);
      if (pixels[index + 3] === 255) opaque += 1;
      if (pixels[index + 3] > 0) visible += 1;
    }
    bitmap.close();
    return { distinctColors: colors.size, opaqueSamples: opaque, visibleSamples: visible };
  }, png.toString("base64"));
  expect(content.distinctColors).toBeGreaterThan(24);
  if (transparent) {
    expect(content.visibleSamples).toBeGreaterThan(300);
    expect(content.opaqueSamples).toBeLessThan(2500);
  } else {
    expect(content.opaqueSamples).toBeGreaterThan(3000);
  }
}

test("studio ships semantic content, canonical and fallback without JavaScript", async ({ browser, baseURL }) => {
  const context = await browser.newContext({ javaScriptEnabled: false });
  const page = await context.newPage();
  await page.goto(`${baseURL}/studio`);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Your brand.In the real world.");
  await expect(page.locator('link[rel="canonical"]')).toHaveAttribute("href", "https://theooro.com/studio");
  await expect(page.getByRole("heading", { name: "From concept to campaign." })).toBeVisible();
  await expect(page.getByText(/This tool does not quote prices, calculate reach or reserve inventory/)).toBeVisible();
  expect(await page.content()).toContain("prepare a campaign brief");
  await expect(page.locator(".studio-viewport canvas")).toHaveCount(0);
  const graph = await page.locator('script[type="application/ld+json"]').last().textContent();
  expect(JSON.parse(graph!)["@graph"]).toBeDefined();
  await context.close();
});

for (const width of [390, 768, 1440]) test(`studio is responsive and light before 3D activation at ${width}px`, async ({ page }) => {
  await page.setViewportSize({ width, height: 1000 });
  const requests: string[] = [];
  page.on("request", request => requests.push(request.url()));
  await page.goto("/studio", { waitUntil: "networkidle" });
  await expect(page.locator(".studio-viewport canvas")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Open interactive 3D" })).toBeVisible();
  expect(requests.filter(url => /studio-scene|vehicle-models/.test(url))).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: `tmp/studio-checks/studio-static-${width}.png`, fullPage: true });
});

test("fallback configuration hands exact validated placements to the existing brief", async ({ page }) => {
  await page.goto("/studio");
  await page.getByRole("button", { name: "City cab", exact: true }).click();
  await page.getByLabel("Ad surface", { exact: true }).selectOption("rear");
  await page.getByLabel("Include rear panel").check();
  await page.getByLabel("Finish", { exact: true }).selectOption("metallic");
  await page.getByLabel("Lighting", { exact: true }).selectOption("day");
  const briefDownload = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download brief", exact: true }).click();
  const brief = await briefDownload;
  expect(await (await brief.createReadStream()).toArray().then(chunks => Buffer.concat(chunks).toString())).toContain("lighting: day");
  await page.getByRole("link", { name: "Continue to campaign brief" }).click();
  await expect(page).toHaveURL(/vehicle=cab/);
  await expect(page.getByRole("textbox", { name: "Delivery notes (optional)", exact: true })).toHaveValue(/City cab/);
  await expect(page.getByRole("textbox", { name: "Delivery notes (optional)", exact: true })).toHaveValue(/Passenger screen, Rear panel/);
  await expect(page.getByRole("textbox", { name: "Delivery notes (optional)", exact: true })).toHaveValue(/Lighting day/);
});

test("unsupported WebGL and reduced-motion policy preserve the complete planner", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.addInitScript(() => {
    const original = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function(this: HTMLCanvasElement, type: string, ...args: unknown[]) {
      if (type.startsWith("webgl")) return null;
      return Reflect.apply(original, this, [type, ...args]);
    } as typeof original;
  });
  await page.goto("/studio");
  await expect(page.getByText("Reduced motion enabled. Camera changes will be instant.")).toBeVisible();
  await page.getByRole("button", { name: "Open interactive 3D" }).click();
  await expect(page.locator(".studio-error")).toContainText("WebGL is unavailable");
  await expect(page.locator(".studio-viewport canvas")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Download brief" })).toBeEnabled();
});

test("3D switches vehicles, inspects cabin, maps artwork and exports transparent PNG", async ({ page }) => {
  test.setTimeout(90000);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.setViewportSize({ width: 1440, height: 1000 });
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  page.on("console", message => { if (message.type() === "error") errors.push(message.text()); });
  await page.goto("/studio");
  await page.getByRole("button", { name: "Open interactive 3D" }).click();
  await expect(page.locator(".studio-viewport")).toHaveAttribute("data-state", "ready", { timeout: 30000 });
  await expect(page.locator(".studio-viewport canvas")).toBeVisible();
  await page.locator(".studio-viewport").screenshot({ path: "tmp/studio-checks/auto-3d.png" });
  await page.getByRole("button", { name: "Passenger screen", exact: true }).click();
  await expect(page.getByLabel("Ad surface", { exact: true })).toHaveValue("screen");
  await page.waitForTimeout(1000);
  await page.screenshot({ path: "tmp/studio-checks/interior-3d.png" });
  const png = Buffer.from(await page.evaluate(() => { const canvas = document.createElement("canvas"); canvas.width = 200; canvas.height = 100; const ctx = canvas.getContext("2d")!; ctx.fillStyle = "#b5d42d"; ctx.fillRect(0, 0, 200, 100); return canvas.toDataURL("image/png").split(",")[1]; }), "base64");
  await page.getByLabel("Upload placement creative").setInputFiles({ name: "brand.png", mimeType: "image/png", buffer: png });
  await expect(page.locator(".studio-controls section:nth-of-type(2) .studio-filename")).toHaveText("brand.png");
  await page.getByLabel("Rotation", { exact: true }).fill("30");
  await page.getByRole("button", { name: "City cab", exact: true }).click();
  await expect(page.locator(".studio-viewport")).toHaveAttribute("data-model-state", "ready", { timeout: 30000 });
  await page.getByLabel("Lighting", { exact: true }).selectOption("day");
  await page.waitForTimeout(1000);
  await page.locator(".studio-viewport").screenshot({ path: "tmp/studio-checks/cab-3d.png" });
  await page.getByLabel("Transparent PNG").check();
  await page.getByLabel("PNG resolution").selectOption("standard");
  const downloaded = page.waitForEvent("download");
  await page.getByRole("button", { name: "Save PNG", exact: true }).click();
  const file = await downloaded;
  await expect(page.getByRole("status").filter({ hasText: "PNG export ready." })).toBeVisible();
  expect(file.suggestedFilename()).toBe("ooro-cab-concept.png");
  const exportedPath = "tmp/studio-checks/cab-transparent.png";
  await file.saveAs(exportedPath);
  const exportedPng = await readFile(exportedPath);
  expect(exportedPng.subarray(0, 8)).toEqual(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
  expect(Math.max(exportedPng.readUInt32BE(16), exportedPng.readUInt32BE(20))).toBe(1024);
  expect(exportedPng.byteLength).toBeGreaterThan(10_000);
  await assertPngHasImageContent(page, exportedPng, true);
  await page.getByRole("button", { name: "Exit 3D" }).click();
  await expect(page.locator(".studio-viewport canvas")).toHaveCount(0);
  await expect(page.locator(".studio-viewport .studio-poster img")).toBeVisible();
  await expect(page.getByRole("button", { name: "Open interactive 3D" })).toBeVisible();
  await expect(page.locator(".studio-controls section:nth-of-type(2) .studio-filename")).toHaveText("brand.png");
  expect(errors).toEqual([]);
});

test("PNG export recovers after an encoder failure without losing the vehicle selection", async ({ page }) => {
  test.setTimeout(90000);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto("/studio");
  await page.getByRole("button", { name: "Open interactive 3D" }).click();
  await expect(page.locator(".studio-viewport")).toHaveAttribute("data-state", "ready", { timeout: 30000 });
  await page.getByRole("button", { name: "City cab", exact: true }).click();
  await expect(page.locator(".studio-viewport")).toHaveAttribute("data-model-state", "ready", { timeout: 30000 });
  await page.getByLabel("Transparent PNG").check();
  await expect(page.getByRole("button", { name: "Save PNG", exact: true })).toBeEnabled();
  await page.getByLabel("PNG resolution").selectOption("maximum");
  await page.evaluate(() => {
    const nativeToBlob = HTMLCanvasElement.prototype.toBlob;
    let failOnce = true;
    HTMLCanvasElement.prototype.toBlob = function(callback, type, quality) {
      if (failOnce) {
        failOnce = false;
        queueMicrotask(() => callback.call(this, null));
        return;
      }
      nativeToBlob.call(this, callback, type, quality);
    };
  });

  const fallbackDownload = page.waitForEvent("download");
  await page.getByRole("button", { name: "Save PNG", exact: true }).click();
  const fallbackFile = await fallbackDownload;
  expect(fallbackFile.suggestedFilename()).toBe("ooro-cab-concept.png");
  const fallbackPath = "tmp/studio-checks/cab-resource-fallback.png";
  await fallbackFile.saveAs(fallbackPath);
  const fallbackPng = await readFile(fallbackPath);
  expect(fallbackPng.subarray(0, 8)).toEqual(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
  expect(Math.max(fallbackPng.readUInt32BE(16), fallbackPng.readUInt32BE(20))).toBe(1024);
  expect(fallbackPng.byteLength).toBeGreaterThan(10_000);
  await expect(page.locator(".studio-notice")).toContainText("Selected 4096 px; exported at 1024 ×");
  await expect(page.locator(".studio-notice")).toContainText("after retrying at Standard because the selected resolution could not be completed");
  await expect(page.getByRole("button", { name: "Save PNG", exact: true })).toBeEnabled();
  await expect(page.getByRole("button", { name: "City cab", exact: true })).toHaveAttribute("aria-pressed", "true");
});

test("PNG export completes when animation frames are suspended", async ({ page }) => {
  test.setTimeout(90000);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto("/studio");
  await page.getByRole("button", { name: "Open interactive 3D" }).click();
  await expect(page.locator(".studio-viewport")).toHaveAttribute("data-state", "ready", { timeout: 30000 });
  await page.getByRole("button", { name: "City cab", exact: true }).click();
  await expect(page.locator(".studio-viewport")).toHaveAttribute("data-model-state", "ready", { timeout: 30000 });
  await page.getByLabel("PNG resolution").selectOption("high");
  await page.evaluate(() => { window.requestAnimationFrame = (() => 1) as typeof window.requestAnimationFrame; });

  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Save PNG", exact: true }).click();
  const file = await download;
  expect(file.suggestedFilename()).toBe("ooro-cab-concept.png");
  await expect(page.getByRole("status").filter({ hasText: "PNG export ready." })).toBeVisible();
  const exportedPath = "tmp/studio-checks/cab-high-resolution.png";
  await file.saveAs(exportedPath);
  const exportedPng = await readFile(exportedPath);
  expect(exportedPng.subarray(0, 8)).toEqual(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
  expect(Math.max(exportedPng.readUInt32BE(16), exportedPng.readUInt32BE(20))).toBe(2048);
  expect(exportedPng.byteLength).toBeGreaterThan(20_000);
  await assertPngHasImageContent(page, exportedPng);
  await expect(page.getByRole("button", { name: "Save PNG", exact: true })).toBeEnabled();
});

test("wheel and mobile vertical touch remain native over an active canvas", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/studio");
  await page.getByRole("button", { name: "Open interactive 3D" }).click();
  const canvas = page.locator(".studio-viewport canvas");
  await expect(canvas).toBeVisible({ timeout: 30000 });
  await expect(canvas).toHaveCSS("touch-action", "pan-y");
  // Hover an unoccluded part of the canvas; overlayed placement pins are controls.
  await canvas.hover({ position: { x: 8, y: 8 } });
  const start = await page.evaluate(() => scrollY);
  await page.mouse.wheel(0, 400);
  await expect.poll(() => page.evaluate(() => scrollY)).toBeGreaterThan(start + 200);
  expect(await page.evaluate(() => document.documentElement.style.overflow)).not.toBe("hidden");
});

test("local upload validation and text export work without loading WebGL", async ({ page }) => {
  await page.goto("/studio");
  // Wait for a real client-side interaction before uploading to the SSR input.
  const cab = page.getByRole("button", { name: "City cab", exact: true });
  await expect(async () => { await cab.click(); await expect(cab).toHaveAttribute("aria-pressed", "true", { timeout: 1000 }); }).toPass({ timeout: 10000 });
  await page.getByLabel("Upload placement creative").setInputFiles({ name: "bad.svg", mimeType: "image/svg+xml", buffer: Buffer.from("<svg/>") });
  await expect(page.locator(".studio-error")).toHaveText("Choose a PNG, JPEG or MP4 file.");
  const downloaded = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download brief", exact: true }).click();
  expect((await downloaded).suggestedFilename()).toBe("ooro-configuration-brief.txt");
  await expect(page.locator(".studio-viewport canvas")).toHaveCount(0);
});

test("licensed local GLBs load by mesh contract and invalid models fail without breaking the planner", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.goto("/studio");
  await page.getByRole("button", { name: "Open interactive 3D" }).click();
  await expect(page.locator(".studio-viewport")).toHaveAttribute("data-state", "ready", { timeout: 30000 });
  await page.getByText("Use a production vehicle model", { exact: true }).click();
  await page.getByLabel("Production vehicle GLB").setInputFiles({ name: "approved-auto.glb", mimeType: "model/gltf-binary", buffer: studioModelFixture() });
  await expect(page.locator(".studio-model-import .studio-filename")).toHaveText("approved-auto.glb");
  await page.waitForTimeout(1000);
  await expect(page.locator(".studio-error")).toBeEmpty();
  await page.getByLabel("Production vehicle GLB").setInputFiles({ name: "missing-surfaces.glb", mimeType: "model/gltf-binary", buffer: studioModelFixture(false) });
  await expect(page.locator(".studio-error")).toContainText("missing placement meshes");
  await expect(page.getByRole("button", { name: "Download brief" })).toBeEnabled();
  expect(errors).toEqual([]);
});

test("video plays on the selected screen and can be paused without rebuilding the page", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  page.on("console", message => { if (message.type() === "error") errors.push(message.text()); });
  await page.goto("/studio");
  await page.getByRole("button", { name: "Open interactive 3D" }).click();
  await expect(page.locator(".studio-viewport canvas")).toBeVisible({ timeout: 30000 });
  await page.getByRole("button", { name: "Field-film demo", exact: true }).click();
  await expect(page.getByRole("button", { name: "Pause creative", exact: true })).toBeEnabled();
  await page.waitForTimeout(500);
  await page.getByRole("button", { name: "Pause creative", exact: true }).click();
  await expect(page.getByRole("button", { name: "Play creative", exact: true })).toHaveAttribute("aria-pressed", "false");
  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect(page.getByRole("button", { name: "Play creative", exact: true })).toBeDisabled();
  await page.locator(".studio-viewport canvas").dispatchEvent("webglcontextlost", { cancelable: true });
  await expect(page.locator(".studio-viewport canvas")).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Continue to campaign brief" })).toBeVisible();
  expect(errors).toEqual([]);
});

test("studio controls meet WCAG A/AA and remain keyboard accessible", async ({ page }) => {
  await page.goto("/studio");
  const result = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa"]).analyze();
  expect(result.violations.map(({ id, nodes }) => ({ id, targets: nodes.map(node => node.target) }))).toEqual([]);
  await page.getByRole("button", { name: "City cab", exact: true }).focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("button", { name: "City cab", exact: true })).toHaveAttribute("aria-pressed", "true");
});
