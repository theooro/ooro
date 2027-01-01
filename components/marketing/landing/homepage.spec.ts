import { expect, test } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";

for (const width of [320, 360, 390, 430, 768, 1024, 1280, 1440]) {
  test(`landing reflows at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: width < 700 ? 844 : 900 });
    await page.goto("/", { waitUntil: "networkidle" });
    await expect(page.getByRole("heading", { level: 1 })).toContainText("Passenger-screen advertising in Bengaluru.");
    const layout = await page.evaluate(() => ({ width: innerWidth, scrollWidth: document.documentElement.scrollWidth,
      offenders: [...document.querySelectorAll("main *")].filter((node) => node.getBoundingClientRect().right > innerWidth + 2).slice(0, 8).map((node) => ({ class: node.className, right: node.getBoundingClientRect().right })) }));
    expect(layout.scrollWidth, JSON.stringify(layout)).toBeLessThanOrEqual(layout.width);
    await expect(page.locator(".orbit-hero-actions").getByRole("link", { name: /launch campaign/i })).toBeVisible();
    const actions = await page.locator(".orbit-hero-actions").boundingBox();
    expect(actions!.y + actions!.height).toBeLessThan(844);
    // Exercise real lazy-loading before the full-page visual capture.
    await page.locator(".orbit-field-photo").scrollIntoViewIfNeeded();
    await expect.poll(() => page.locator(".orbit-field-photo img").evaluate((node: HTMLImageElement) => node.complete && node.naturalWidth > 0)).toBe(true);
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.screenshot({ path: `/tmp/ooro-review/home-${width}.png`, fullPage: width === 390, animations: "disabled" });
  });
}

test("simulator modes, keyboard dial, brightness, rocker and skip work", async ({ page }) => {
  await page.goto("/");
  const hardware = page.locator("#hardware");
  await hardware.getByRole("button", { name: "03 Reward" }).click();
  await expect(hardware.getByRole("heading", { level: 3 })).toHaveText("Good things. One scan away.");
  const dial = page.getByRole("slider", { name: "Screen experience mode" });
  await dial.focus(); await page.keyboard.press("Home");
  await page.keyboard.press("ArrowRight");
  await expect(dial).toHaveValue("1");
  await expect(hardware.getByRole("heading", { level: 3 })).toHaveText("Hello, Bengaluru.");
  await page.getByLabel("Brightness").focus(); await page.keyboard.press("Home");
  await expect(hardware.locator(".orbit-device-screen")).toHaveCSS("filter", "brightness(0.35)");
  const night = page.getByRole("switch", { name: "Night mode" }); await night.click();
  await expect(night).toHaveAttribute("aria-checked", "true");
  await page.getByRole("button", { name: "Skip to next experience" }).click();
  await expect(dial).toHaveValue("2");
});

test("fleet explorer selection, zoom, panning and reset work", async ({ page }) => {
  await page.goto("/");
  await page.locator(".orbit-route-options").getByRole("button", { name: "Koramangala" }).click();
  await expect(page.locator(".orbit-route-detail h3")).toHaveText("Koramangala");
  await page.getByRole("button", { name: "Zoom in", exact: true }).click();
  await expect(page.locator(".orbit-map-controls")).toContainText("120%");
  await page.getByRole("button", { name: "Pan map right" }).click();
  await expect(page.locator(".orbit-map-world")).not.toHaveCSS("transform", "matrix(1.2, 0, 0, 1.2, 0, 0)");
  await page.getByRole("button", { name: "Reset map view" }).click();
  await expect(page.locator(".orbit-map-world")).toHaveCSS("transform", "matrix(1, 0, 0, 1, 0, 0)");
  await page.locator(".orbit-map").evaluate((node) => node.scrollIntoView({ block: "center", behavior: "instant" }));
  const map = await page.locator(".orbit-map").boundingBox();
  await page.mouse.move(map!.x + 40, map!.y + 150); await page.mouse.down();
  await page.mouse.move(map!.x + 110, map!.y + 190, { steps: 4 }); await page.mouse.up();
  await expect(page.locator(".orbit-map-world")).toHaveCSS("transform", "matrix(1, 0, 0, 1, 70, 40)");
});

test("campaign pagination and load more expose the remaining concepts", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("button", { name: "Previous campaign format" })).toBeDisabled();
  await page.getByRole("button", { name: "Next campaign format" }).click();
  await expect(page.locator(".orbit-format-info h3")).toHaveText("The local discovery");
  await page.getByRole("button", { name: "Load more screen previews" }).click();
  await expect(page.locator(".orbit-creative-grid article")).toHaveCount(6);
  await expect(page.getByRole("button", { name: "All previews loaded" })).toBeDisabled();
});

test("estimator computes screen-days and includes preferences in the enquiry", async ({ page }) => {
  await page.goto("/", { waitUntil: "networkidle" });
  await page.getByLabel("Preferred screens").focus(); await page.keyboard.press("Home");
  for (let step = 0; step < 4; step++) await page.keyboard.press("ArrowRight");
  await page.getByLabel("Campaign length").selectOption("14");
  await expect(page.locator(".orbit-estimate-total output")).toHaveText("350");
  const enquiry = await page.getByRole("link", { name: "Discuss this campaign" }).getAttribute("href");
  expect(enquiry).toMatch(/^mailto:jay@theooro.com/);
  expect(decodeURIComponent(enquiry!)).toContain("Preferred screens: 25");
  expect(decodeURIComponent(enquiry!)).toContain("Campaign length: 14 days");
});

test("mobile navigation manages focus and closes on Escape and selection", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 }); await page.goto("/");
  const open = page.getByRole("button", { name: "Open navigation" }); await open.click();
  const nav = page.getByRole("navigation", { name: "Mobile navigation" });
  await expect(nav.getByRole("link", { name: "How it works", exact: true })).toBeFocused();
  await page.keyboard.press("Escape"); await expect(open).toBeFocused();
  await open.click(); await nav.getByRole("link", { name: "Field work", exact: true }).click();
  await expect(nav).toHaveCount(0); await expect(open).toHaveAttribute("aria-expanded", "false");
});

test("native film dialog retains original video and restores focus", async ({ page }) => {
  await page.goto("/");
  const trigger = page.getByRole("button", { name: /Watch OORO in motion/ }); await trigger.click();
  const dialog = page.getByRole("dialog", { name: "OORO on-ground film" });
  await expect(dialog).toBeVisible();
  await expect(dialog.locator("source")).toHaveAttribute("src", "/field/ooro-installation-01.mp4");
  await page.keyboard.press("Escape"); await expect(dialog).not.toBeVisible(); await expect(trigger).toBeFocused();
});

test("passenger journey uses native horizontal scrolling on desktop and mobile", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Next passenger step" }).click();
  await expect(page.locator(".orbit-journey-navigation")).toContainText("02 / 04");
  await page.setViewportSize({ width: 390, height: 844 });
  const finalStep = page.getByRole("button", { name: "Passenger step 4: JOURNEY TELEMETRY", exact: true });
  await finalStep.focus();
  await page.keyboard.press("Enter");
  await expect(page.locator(".orbit-journey-navigation")).toContainText("04 / 04");
  await expect(page.getByRole("button", { name: "Next passenger step" })).toBeDisabled();
  await expect(finalStep).toHaveAttribute("aria-current", "step");
});

test("reduced motion preserves the hardware fallback and all content", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("ooro-theme", "creative"));
  await page.goto("/", { waitUntil: "networkidle" });
  await expect(page.locator(".orbit-hero canvas.showroom")).toHaveCount(1);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.reload({ waitUntil: "networkidle" });
  const poster = page.locator(".orbit-hero img.product-still");
  await expect(page.locator(".orbit-hero canvas.showroom")).toHaveCount(0);
  await expect(poster).toBeVisible();
  await expect(poster).toHaveAccessibleName("Illustrative OORO auto-rickshaw with a passenger-facing digital screen");
  await expect.poll(() => poster.evaluate((image: HTMLImageElement) => image.complete && image.naturalWidth > 0)).toBe(true);
  await expect(page.locator(".orbit-marquee>div")).toHaveCSS("animation-name", "none");
  await expect(page.locator("#experience")).not.toHaveClass(/is-pinned/);
});

test("homepage has no WCAG A/AA violations, broken anchors or browser errors", async ({ page }) => {
  const errors: string[] = []; page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => { if (message.type() === "error") errors.push(message.text()); });
  await page.goto("/", { waitUntil: "networkidle" });
  const missing = await page.locator('a[href^="#"]').evaluateAll((links) => links.map((link) => link.getAttribute("href")!.slice(1)).filter((id) => !document.getElementById(id)));
  expect(missing).toEqual([]);
  const result = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
  expect(result.violations.map(({ id, nodes }) => ({ id, elements: nodes.map((node) => ({ target: node.target, summary: node.failureSummary })) }))).toEqual([]);
  expect(errors).toEqual([]);
});

test("passenger-facing hardware uses an original cabin still, with no desktop stand", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("img", { name: /passenger-facing display mounted inside an auto-rickshaw/ })).toBeVisible();
  await expect(page.locator(".orbit-cabin-demo img").first()).toHaveAttribute("alt", /secured to the auto-rickshaw partition/);
  await expect(page.locator(".orbit-device-stem, .orbit-device-base, .orbit-webgl")).toHaveCount(0);
  await expect(page.locator(".orbit-device")).toHaveCount(1);
});

test("prior navbar destinations and all four footer groups are restored", async ({ page }) => {
  await page.goto("/");
  const nav = page.getByRole("navigation", { name: "Primary navigation" });
  for (const [name, href] of [["How it works", "#campaign-process"], ["Field work", "#reality"], ["Why OORO", "#features"], ["Coverage", "/coverage"]]) {
    await expect(nav.getByRole("link", { name, exact: true })).toHaveAttribute("href", href);
  }
  const footer = page.getByRole("contentinfo");
  for (const title of ["Advertise", "Explore", "Information", "Company"]) await expect(footer.getByRole("heading", { name: title, exact: true })).toBeVisible();
  for (const [name, href] of [["For brands", "/for-brands"], ["For agencies", "/for-agencies"], ["Digital advertising in Bengaluru", "/digital-advertising-bengaluru"], ["Advertising guides", "/guides"], ["Methodology", "/methodology"], ["Field journal", "/field-journal"], ["Privacy Policy", "/privacy"], ["Terms of Use", "/terms"], ["Sign in", "/login"], ["Careers — 2 internships", "/careers"], ["Contact", "/contact"]]) {
    await expect(footer.getByRole("link", { name, exact: true })).toHaveAttribute("href", href);
  }
  await expect(footer.getByRole("link", { name: "Contact", exact: true })).toHaveAttribute("href", "/contact");
});

test("all restored local footer links resolve successfully", async ({ page, request }) => {
  await page.goto("/");
  const hrefs = await page.locator('footer a[href^="/"]').evaluateAll((links) => [...new Set(links.map((link) => link.getAttribute("href")!))]);
  for (const href of hrefs) expect((await request.get(href)).status(), href).toBe(200);
});

test("map uses published neighborhood examples and persistent demo disclosure", async ({ page }) => {
  await page.goto("/");
  const map = page.locator("#network");
  for (const name of ["Indiranagar", "Koramangala", "Marathahalli", "BTM Layout"]) await expect(map.locator(".orbit-route-options").getByRole("button", { name, exact: true })).toBeVisible();
  await expect(map).toContainText("ILLUSTRATIVE / DEMO");
  await expect(map).toContainText("not live fleet positions");
  await expect(map).not.toContainText(/100 Feet Road|Trinity|27th Main|LIVE FLEET/);
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 844 });
    const bounds = await page.locator(".orbit-map").boundingBox();
    for (const label of await page.locator(".orbit-map-node span").all()) {
      const box = await label.boundingBox();
      expect(box!.x).toBeGreaterThanOrEqual(bounds!.x);
      expect(box!.x + box!.width).toBeLessThanOrEqual(bounds!.x + bounds!.width);
    }
  }
});

test("wheel scrolling advances normally over the journey and map in both directions", async ({ page }) => {
  await page.goto("/", { waitUntil: "networkidle" });
  await expect(page.locator("html")).not.toHaveClass(/lenis/);
  await expect(page.locator(".pin-spacer")).toHaveCount(0);
  for (const selector of ["#experience", ".orbit-journey-track", ".orbit-map"]) {
    await page.locator(selector).scrollIntoViewIfNeeded();
    const box = await page.locator(selector).boundingBox();
    await page.mouse.move(box!.x + box!.width / 2, Math.min(700, Math.max(120, box!.y + box!.height / 2)));
    const before = await page.evaluate(() => window.scrollY);
    const rectBefore = await page.locator("#experience").evaluate((node) => node.getBoundingClientRect().top);
    await page.mouse.wheel(0, 450);
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(before + 250);
    const advanced = await page.evaluate(() => window.scrollY);
    const rectAfter = await page.locator("#experience").evaluate((node) => node.getBoundingClientRect().top);
    expect(rectBefore - rectAfter).toBeGreaterThan(250);
    await page.mouse.wheel(0, -300);
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBeLessThan(advanced - 150);
  }
});

test("mobile menu allows focus to leave, and selection does not pull the page back to the header", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 }); await page.goto("/");
  await page.getByRole("button", { name: "Open navigation" }).click();
  await page.getByRole("navigation", { name: "Mobile navigation" }).getByRole("link", { name: "Log in", exact: true }).focus();
  await page.keyboard.press("Tab");
  await expect(page.getByRole("navigation", { name: "Mobile navigation" })).toHaveCount(0);
  await page.getByRole("button", { name: "Open navigation" }).click();
  await page.getByRole("navigation", { name: "Mobile navigation" }).getByRole("link", { name: "Field work", exact: true }).click();
  await expect(page).toHaveURL(/#reality$/);
  await expect.poll(() => page.locator("#reality").evaluate((node) => Math.abs(node.getBoundingClientRect().top - 100))).toBeLessThan(20);
  expect(await page.evaluate(() => getComputedStyle(document.body).overflow)).not.toBe("hidden");
});

test("mobile section links land on their section at every phone width", async ({ page }) => {
  for (const width of [320, 390, 600, 700]) for (const [name, id] of [["How it works", "campaign-process"], ["Field work", "reality"], ["Why OORO", "features"]] as const) {
    await page.setViewportSize({ width, height: 844 }); await page.goto("/");
    await page.getByRole("button", { name: "Open navigation" }).click();
    await page.getByRole("navigation", { name: "Mobile navigation" }).getByRole("link", { name, exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`#${id}$`));
    // Measured after the sections around the target have been laid out for real.
    await page.waitForTimeout(300);
    expect(await page.locator(`#${id}`).evaluate((node) => Math.abs(node.getBoundingClientRect().top - 100)), `${id} at ${width}px`).toBeLessThan(5);
  }
});

test("touch swipes starting on the map and journey keep vertical browser scroll", async ({ browser, baseURL }) => {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const page = await context.newPage(); await page.goto(baseURL!, { waitUntil: "networkidle" });
  const cdp = await context.newCDPSession(page);
  for (const selector of [".orbit-map", ".orbit-journey-track"]) {
    await page.locator(selector).scrollIntoViewIfNeeded();
    const before = await page.evaluate(() => window.scrollY);
    const box = await page.locator(selector).boundingBox();
    const x = box!.x + box!.width * .25; const y = Math.min(600, box!.y + box!.height * .65);
    await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] });
    for (let step = 1; step <= 8; step++) await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x, y: y - step * 30 }] });
    await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(before + 100);
  }
  await context.close();
});

test("homepage metadata, canonical, robots and linked structured data describe the actual offering", async ({ page, request }) => {
  await page.goto("/");
  await expect(page).toHaveTitle("Auto-Rickshaw Screen Advertising in Bengaluru | OORO");
  await expect(page.locator("h1")).toHaveCount(1);
  await expect(page.locator('meta[name="description"]')).toHaveAttribute("content", /^Your next customer could be in the next auto\./);
  await expect(page.locator('link[rel="canonical"]')).toHaveAttribute("href", /^https:\/\/theooro\.com\/?$/);
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", /index, follow/);
  await expect(page.locator('meta[property="og:title"]')).toHaveAttribute("content", await page.title());
  await expect(page.locator('meta[name="twitter:title"]')).toHaveAttribute("content", await page.title());
  const schema = await page.locator('script[type="application/ld+json"]').evaluateAll((scripts) => scripts.map((script) => JSON.parse(script.textContent!)));
  const webpage = schema.find((item) => item["@type"] === "WebPage");
  expect(webpage.mainEntity.areaServed.name).toBe("Bengaluru");
  expect(webpage.mainEntity.provider["@id"]).toBe("https://theooro.com/#organization");
  expect(webpage.isPartOf["@id"]).toBe("https://theooro.com/#website");
  expect(webpage.mainEntity).not.toHaveProperty("aggregateRating");
  const robots = await request.get("/robots.txt"); expect(await robots.text()).toContain("Allow: /");
});

test("mobile menu and map retain WCAG A/AA contrast and control semantics", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 }); await page.goto("/");
  await page.getByRole("button", { name: "Open navigation" }).click();
  const result = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
  expect(result.violations.map(({ id, nodes }) => ({ id, targets: nodes.map((node) => node.target) }))).toEqual([]);
});

test("ambient motion pauses offscreen and mobile navigation closes on desktop resize", async ({ page }) => {
  await page.goto("/");
  await page.locator(".orbit-marquee-band").scrollIntoViewIfNeeded();
  await expect(page.locator(".orbit-marquee>div")).toHaveCSS("animation-play-state", "running");
  await page.getByRole("button", { name: "Pause ambient motion" }).click();
  await expect(page.locator(".orbit-marquee>div")).toHaveCSS("animation-play-state", "paused");
  await page.getByRole("button", { name: "Resume ambient motion" }).click();
  await page.locator("#plan").scrollIntoViewIfNeeded();
  await expect(page.locator(".orbit-marquee>div")).toHaveCSS("animation-play-state", "paused");
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole("button", { name: "Open navigation" }).click();
  await page.setViewportSize({ width: 1440, height: 900 });
  await expect(page.getByRole("navigation", { name: "Mobile navigation" })).toHaveCount(0);
});

test("PageDown, End and Home retain native document navigation", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/", { waitUntil: "networkidle" });
  await page.locator("body").click({ position: { x: 5, y: 500 } });
  await page.evaluate(() => {
    document.body.tabIndex = -1;
    document.body.focus({ preventScroll: true });
  });
  const waitForStableScroll = () => page.evaluate(() => new Promise<void>(resolve => {
    let previous = scrollY, stable = 0;
    const settle = () => {
      stable = scrollY === previous ? stable + 1 : 0; previous = scrollY;
      if (stable >= 6) resolve(); else requestAnimationFrame(settle);
    };
    requestAnimationFrame(settle);
  }));
  await page.keyboard.press("PageDown");
  await expect.poll(() => page.evaluate(() => scrollY)).toBeGreaterThan(400);
  // Let PageDown finish before sending the opposite native scroll command;
  // Chromium can ignore a new key while its previous compositor scroll is active.
  await waitForStableScroll();
  // A locator press scrolls the full-page body into view before dispatching End,
  // which can move the page and make the native navigation assertion lie.
  await expect.poll(() => page.evaluate(() => document.activeElement === document.body)).toBe(true);
  await page.keyboard.press("End");
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollHeight - innerHeight - scrollY)).toBeLessThan(10);
  await waitForStableScroll();
  await page.keyboard.press("Home");
  await expect.poll(() => page.evaluate(() => scrollY)).toBeLessThan(10);
});
