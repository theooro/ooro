import { expect, test, type Page } from "@playwright/test";

type OrbitProbe = { draws: number; deletedBuffers: number; hidden: boolean };
declare global { interface Window { orbitProbe: OrbitProbe } }

async function instrument(page: Page, memory = 8, unavailable = false) {
  await page.addInitScript(({ memory, unavailable }) => {
    Object.defineProperty(navigator, "deviceMemory", { configurable: true, value: memory });
    Object.defineProperty(navigator, "hardwareConcurrency", { configurable: true, value: 8 });
    window.orbitProbe = { draws: 0, deletedBuffers: 0, hidden: false };
    if (unavailable) {
      const original = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, id: string, options?: object) {
        if (id === "webgl2" || id === "webgl") return null;
        return Reflect.apply(original, this, [id, options]);
      } as typeof original;
    }
    if (typeof WebGL2RenderingContext !== "undefined") {
      const draw = WebGL2RenderingContext.prototype.drawElements;
      WebGL2RenderingContext.prototype.drawElements = function (...args) { window.orbitProbe.draws++; return Reflect.apply(draw, this, args); };
      const remove = WebGL2RenderingContext.prototype.deleteBuffer;
      WebGL2RenderingContext.prototype.deleteBuffer = function (...args) { window.orbitProbe.deletedBuffers++; return Reflect.apply(remove, this, args); };
    }
  }, { memory, unavailable });
}

async function ready(page: Page) {
  await page.goto("/", { waitUntil: "networkidle" });
  await expect(page.locator(".hero-orbit")).toHaveAttribute("data-state", "ready", { timeout: 15_000 });
}

async function settledDraws(page: Page) {
  const before = await page.evaluate(() => window.orbitProbe.draws);
  // A bounded measurement window verifies that paused renderers do no GPU work.
  await page.waitForTimeout(150);
  expect(await page.evaluate(() => window.orbitProbe.draws)).toBe(before);
}

for (const width of [390, 1440]) {
  test(`hero orbit preserves approved layout and never covers content at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await instrument(page);
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto("/", { waitUntil: "networkidle" });
    const layout = async () => page.evaluate(async () => {
      await document.fonts.ready;
      const selectors = [".orbit-header", ".orbit-hero h1", ".orbit-hero-actions", ".orbit-passenger-photo", ".orbit-cabin-stamp", ".orbit-hero-bottom", "#hardware", "#features", "#experience", "#network", "#campaigns", "#reality", "#campaign-process", "#plan", ".orbit-footer-preserved"];
      return { text: document.querySelector(".orbit-site")!.textContent, boxes: selectors.map((selector) => {
        const box = document.querySelector(selector)!.getBoundingClientRect();
        return { selector, x: box.x, y: box.y + scrollY, width: box.width, height: box.height };
      }) };
    });
    const before = await layout();
    await expect(page.locator(".hero-orbit canvas")).toHaveCount(0);
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await expect(page.locator(".hero-orbit")).toHaveAttribute("data-state", "ready", { timeout: 15_000 });
    const after = await layout();
    expect(after.text).toBe(before.text);
    for (let index = 0; index < before.boxes.length; index++) for (const key of ["x", "y", "width", "height"] as const) {
      expect(Math.abs(after.boxes[index][key] - before.boxes[index][key]), `${before.boxes[index].selector} ${key}`).toBeLessThan(1);
    }
    const canvas = page.locator(".hero-orbit canvas");
    const size = await canvas.boundingBox(); const figure = await page.locator(".orbit-passenger-view").boundingBox();
    expect(size!.x).toBeGreaterThanOrEqual(figure!.x - 1);
    expect(size!.y).toBeGreaterThanOrEqual(figure!.y - 1);
    expect(size!.x + size!.width).toBeLessThanOrEqual(figure!.x + figure!.width + 1);
    expect(size!.y + size!.height).toBeLessThanOrEqual(figure!.y + figure!.height + 1);
    expect(size!.width * size!.height).toBeLessThan(width * 900 * .75);
    await expect(canvas).toHaveCSS("pointer-events", "none");
    await expect(page.locator(".hero-orbit")).toHaveAttribute("aria-hidden", "true");
    expect(await canvas.evaluate((node: HTMLCanvasElement) => node.width / node.getBoundingClientRect().width)).toBeLessThanOrEqual(1.51);
    const primary = page.locator(".orbit-hero-actions a").first();
    await expect(primary).toBeVisible();
    for (const selector of [".orbit-hero h1", ".orbit-hero-actions a", ".orbit-passenger-photo", ".orbit-header a"]) {
      expect(await page.locator(selector).first().evaluate((node) => {
        const rect = node.getBoundingClientRect(); const top = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2);
        return !!top && (node.contains(top) || top === node);
      }), `${selector} is not obscured`).toBe(true);
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.screenshot({ path: `/tmp/ooro-orbit/hero-${width}.png`, animations: "disabled" });
  });
}

test("reduced motion, low-power devices and unavailable WebGL keep a static fallback", async ({ browser, baseURL }) => {
  for (const policy of ["reduced", "low-power", "no-webgl"] as const) {
    const context = await browser.newContext({ reducedMotion: policy === "reduced" ? "reduce" : "no-preference" });
    const page = await context.newPage(); const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    page.on("console", (message) => { if (message.type() === "error") errors.push(message.text()); });
    await instrument(page, policy === "low-power" ? 1 : 8, policy === "no-webgl");
    await page.goto(baseURL!, { waitUntil: "networkidle" });
    await expect(page.locator(".hero-orbit")).toHaveAttribute("data-state", "fallback");
    await expect(page.locator(".hero-orbit-fallback")).toHaveCSS("opacity", "1");
    await expect(page.locator(".hero-orbit canvas")).toHaveCount(0);
    await expect(page.locator(".orbit-hero h1")).toBeVisible();
    await expect(page.locator(".orbit-passenger-photo img")).toBeVisible();
    await expect(page.locator(".orbit-hero-actions a").first()).toBeVisible();
    expect(errors, policy).toEqual([]);
    await context.close();
  }
});

test("offscreen, ambient-pause and tab visibility suspend rendering, then resume", async ({ page }) => {
  await instrument(page); await ready(page);
  await page.getByRole("button", { name: "Pause ambient motion" }).click();
  await expect(page.locator(".hero-orbit")).toHaveAttribute("data-state", "paused"); await settledDraws(page);
  await page.getByRole("button", { name: "Resume ambient motion" }).click();
  await page.evaluate(() => window.scrollTo(0, 0));
  await expect(page.locator(".hero-orbit")).toHaveAttribute("data-state", "ready");
  await page.locator("#network").scrollIntoViewIfNeeded();
  await expect(page.locator(".hero-orbit")).toHaveAttribute("data-state", "paused"); await settledDraws(page);
  await page.evaluate(() => window.scrollTo(0, 0));
  await expect(page.locator(".hero-orbit")).toHaveAttribute("data-state", "ready");
  await page.evaluate(() => {
    Object.defineProperty(document, "hidden", { configurable: true, get: () => window.orbitProbe.hidden });
    window.orbitProbe.hidden = true; document.dispatchEvent(new Event("visibilitychange"));
  });
  await expect(page.locator(".hero-orbit")).toHaveAttribute("data-state", "paused"); await settledDraws(page);
  const before = await page.evaluate(() => window.orbitProbe.draws);
  await page.evaluate(() => { window.orbitProbe.hidden = false; document.dispatchEvent(new Event("visibilitychange")); });
  await expect(page.locator(".hero-orbit")).toHaveAttribute("data-state", "ready");
  await expect.poll(() => page.evaluate(() => window.orbitProbe.draws)).toBeGreaterThan(before);
});

test("runtime reduced motion and context loss dispose the scene into its fallback", async ({ page }) => {
  await instrument(page); await ready(page);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect(page.locator(".hero-orbit canvas")).toHaveCount(0);
  await expect(page.locator(".hero-orbit-fallback")).toHaveCSS("opacity", "1");
  await expect.poll(() => page.evaluate(() => window.orbitProbe.deletedBuffers)).toBeGreaterThan(0);
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await expect(page.locator(".hero-orbit")).toHaveAttribute("data-state", "ready", { timeout: 15_000 });
  await page.locator(".hero-orbit canvas").dispatchEvent("webglcontextlost", { cancelable: true });
  await expect(page.locator(".hero-orbit")).toHaveAttribute("data-state", "fallback");
  await expect(page.locator(".hero-orbit canvas")).toHaveCount(0);
});

test("navigation releases GPU buffers and leaves no rendering loop or console errors", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => { if (message.type() === "error") errors.push(message.text()); });
  await instrument(page); await ready(page);
  await page.getByRole("contentinfo").getByRole("link", { name: "About OORO", exact: true }).click();
  await expect(page).toHaveURL(/\/about$/);
  await expect(page.locator(".hero-orbit canvas")).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => window.orbitProbe.deletedBuffers)).toBeGreaterThan(0);
  await settledDraws(page);
  expect(errors).toEqual([]);
});

test("wheel input over the active orbit/media retains native page scrolling", async ({ page }) => {
  await instrument(page); await ready(page);
  const photo = await page.locator(".orbit-passenger-photo").boundingBox();
  await page.mouse.move(photo!.x + photo!.width / 2, photo!.y + photo!.height / 2);
  const before = await page.locator(".orbit-passenger-photo").evaluate((node) => node.getBoundingClientRect().top);
  await page.mouse.wheel(0, 400);
  await expect.poll(() => page.evaluate(() => scrollY)).toBeGreaterThan(300);
  const after = await page.locator(".orbit-passenger-photo").evaluate((node) => node.getBoundingClientRect().top);
  expect(before - after).toBeGreaterThan(300);
  await page.mouse.wheel(0, -400);
  await expect.poll(() => page.evaluate(() => scrollY)).toBeLessThan(10);
  await expect(page.locator(".pin-spacer")).toHaveCount(0);
});
