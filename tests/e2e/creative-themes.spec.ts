import { expect, test, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";

async function choose(page: Page, name: string) {
  const button = page.getByRole("button", { name: /^Theme:/ });
  await button.click();
  if (name === "Light" || name === "Dark") {
    // Light and dark are appearances of OORO Original, not separate editions.
    const original = page.getByRole("radio", { name: "OORO Original" });
    if (!(await original.isChecked())) await original.click();
    await page.getByRole("group", { name: "Original appearance" }).getByRole("button", { name }).click();
    await expect(page.locator("html")).toHaveAttribute("data-theme", name.toLowerCase());
    await expect(button).toHaveAccessibleName("Theme: OORO Original");
    return;
  }
  await page.getByRole("radio", { name, exact: true }).click();
  await expect(button).toHaveAccessibleName("Theme: " + name);
}

test("keyboard selection, page preferences, simulator, area and sample artwork survive theme changes", async ({
  page,
}) => {
  await page.goto("/?creative=demo#top", { waitUntil: "networkidle" });
  const picker = page.getByRole("button", { name: /^Theme:/ });
  await picker.press("Enter");
  await page.keyboard.press("Escape");
  await expect(picker).toBeFocused();
  await picker.press("Space");
  await page.keyboard.press("Home");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await expect(picker).toHaveAccessibleName("Theme: Afterburn");
  await page.locator(".lab select").selectOption("1");
  await page.getByRole("button", { name: /Discover$/ }).click();
  await page.locator("#orbit-days").selectOption("30");
  await page.locator(".orbit-route-options button").nth(1).click();
  await page.waitForTimeout(450);
  const offset = await page
    .locator("#network")
    .evaluate((el) => el.getBoundingClientRect().top);
  for (const theme of ["Light", "Dark", "Supernova", "Afterburn"])
    await choose(page, theme);
  await expect(page.locator("#orbit-days")).toHaveValue("30");
  await expect(page.locator("#orbit-brightness")).toBeVisible();
  await expect(
    page.locator(".orbit-mode-buttons [aria-pressed=true]"),
  ).toContainText("Discover");
  await expect(
    page.locator(".orbit-route-options [aria-pressed=true]"),
  ).toContainText("Koramangala");
  await expect(page.locator(".lab select")).toHaveValue("1");
  await expect(page).toHaveURL(/creative=demo#top$/);
  await expect
    .poll(() =>
      page
        .locator("#network")
        .evaluate(
          (el, previous) => Math.abs(el.getBoundingClientRect().top - previous),
          offset,
        ),
    )
    .toBeLessThanOrEqual(2);
  await page.reload({ waitUntil: "networkidle" });
  await expect(picker).toHaveAccessibleName("Theme: Afterburn");
});

test("private previews, comparison and QR demonstration work without WebGL", async ({
  page,
}) => {
  await page.addInitScript(() => {
    Object.defineProperty(HTMLCanvasElement.prototype, "getContext", {
      value: new Proxy(HTMLCanvasElement.prototype.getContext, {
        apply(fn, el, args) {
          return args[0] === "webgl2" ? null : Reflect.apply(fn, el, args);
        },
      }),
    });
  });
  await page.goto("/", { waitUntil: "networkidle" });
  await choose(page, "Supernova");
  await page.locator(".view-row").getByText("Passenger").click();
  await expect(page.locator(".vehicle-window .angle1")).toBeVisible();
  const input = page.locator(".choose-art input");
  await input.setInputFiles({
    name: "bad.png",
    mimeType: "image/png",
    buffer: Buffer.from("invalid"),
  });
  await expect(page.locator(".lab").getByRole("alert")).toContainText("5 MiB");
  const bytes = await page
    .locator(".lab .storyboard figure canvas").nth(1)
    .evaluate((el) => (el as HTMLCanvasElement).toDataURL().split(",")[1]);
  const sent: string[] = [];
  page.on("request", (req) => {
    if (
      req.postDataBuffer()?.includes(Buffer.from(bytes, "base64")) ||
      req.postData()?.includes(bytes)
    )
      sent.push(req.url());
  });
  await input.setInputFiles({
    name: "test.png",
    mimeType: "image/png",
    buffer: Buffer.from(bytes, "base64"),
  });
  await page.getByRole("button", { name: "Fill", exact: true }).click();
  await choose(page, "Dark");
  await choose(page, "Afterburn");
  await expect(page.locator(".lab select")).toHaveValue("private");
  await page.getByText("Remove creative").click();
  await page.getByRole("button", { name: "Compare", exact: true }).click();
  await page.locator(".comparison button").last().click();
  await expect(page.locator(".comparison button").last()).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await page.getByRole("button", { name: "QR interaction" }).click();
  await page.getByText("Preview interaction").click();
  await expect(
    page.locator(".lab > .phone").getByText(/No redemption/),
  ).toBeVisible();
  expect(sent).toEqual([]);
});

test("campaign planning preserves the target area and fleet size without submitting", async ({
  page,
}) => {
  await page.route("**/api/**", (r) =>
    r.fulfill({ status: 503, json: { error: "Test offline" } }),
  );
  await page.goto("/advertise?budget=50000", { waitUntil: "networkidle" });
  const area = page.getByRole("textbox", { name: /Target area/ });
  const autos = page.getByRole("spinbutton", { name: /Number of autos/ });
  await area.fill("Indiranagar");
  await autos.fill("25");
  for (const theme of ["Afterburn", "Supernova", "Light", "Dark"])
    await choose(page, theme);
  await expect(autos).toHaveValue("25");
  await expect(area).toHaveValue("Indiranagar");
});

for (const theme of ["Afterburn", "Supernova"])
  test(
    theme + " reflows, reduced motion and accessibility",
    async ({ page }) => {
      await page.emulateMedia({ reducedMotion: "reduce" });
      await page.goto("/", { waitUntil: "networkidle" });
      await choose(page, theme);
      await expect(page.locator(".vehicle-window .drawing-box")).toBeVisible();
      await expect(page.locator(".showroom[data-stats]")).toHaveCount(0);
      for (const width of [
        320, 360, 375, 390, 412, 430, 768, 820, 1024, 1280, 1440, 1536, 1920,
      ]) {
        await page.setViewportSize({ width, height: width < 800 ? 844 : 800 });
        const max = await page.evaluate(() =>
          Math.max(
            document.documentElement.scrollWidth,
            ...[
              ...document.querySelectorAll(
                ".orbit-nav .theme-picker>button,.orbit-nav-actions,.lab button,.view-row button,.lab canvas,.lab select",
              ),
            ].map((x) => x.getBoundingClientRect().right),
          ),
        );
        expect(max, "width " + width).toBeLessThanOrEqual(width + 1);
      }
      const result = await new AxeBuilder({ page })
        .withTags(["wcag2a", "wcag2aa", "wcag21aa"])
        .analyze();
      expect(
        result.violations.map((v) => [v.id, v.nodes.map((n) => n.target)]),
      ).toEqual([]);
    },
  );

test("3D renderer follows visibility, motion preference and context loss", async ({
  page,
}) => {
  await page.goto("/", { waitUntil: "networkidle" });
  const supported = await page.evaluate(() => {
    const gl = document
      .createElement("canvas")
      .getContext("webgl2", { failIfMajorPerformanceCaveat: true });
    const ext = gl?.getExtension("WEBGL_lose_context");
    ext?.loseContext();
    return Boolean(ext);
  });
  test.skip(!supported, "Requires WebGL2 and WEBGL_lose_context");
  await choose(page, "Supernova");
  const live = page.locator(".vehicle-window.live .showroom");
  await expect(live).toHaveCount(1);
  await page.getByRole("button", { name: "Passenger", exact: true }).click();
  await expect(page.locator(".vehicle-window .angle1")).toHaveCount(1);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect(page.locator(".showroom")).toHaveCount(0);
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await expect(live).toHaveCount(1);
  await live.evaluate((el) =>
    (el as HTMLCanvasElement)
      .getContext("webgl2")!
      .getExtension("WEBGL_lose_context")!
      .loseContext(),
  );
  await expect(page.locator(".vehicle-window .drawing-box")).toBeVisible();
  await choose(page, "Dark");
  await expect(page.locator(".showroom")).toHaveCount(0);
});

test("format demos and storyboard reflect the planning area and selected creative", async ({
  page,
}) => {
  await page.goto("/", { waitUntil: "networkidle" });
  await choose(page, "Afterburn");
  await page.locator(".lab select").selectOption("3");
  await expect(page.locator(".lab select")).toHaveValue("3");
  await page.locator(".lab").getByText("Motion", { exact: true }).click();
  await page.getByText("Play motion", { exact: true }).click();
  await page.getByText("Pause", { exact: true }).click();
  await page.locator(".lab").getByText("Neighborhood", { exact: true }).click();
  await page.locator(".orbit-route-options button").last().click();
  await expect(page.locator(".lab")).toContainText(
    "Planning example for BTM Layout",
  );
  await expect(page.locator(".lab .pill")).toHaveAttribute(
    "href",
    "/advertise",
  );
});

test("reveals are transient, cancellable and motion sensitive", async ({
  page,
}) => {
  await page.goto("/", { waitUntil: "networkidle" });
  const root = page.locator("html");
  await choose(page, "Afterburn");
  await expect(root).toHaveAttribute("data-theme", "sketch");
  await expect(root).not.toHaveClass(/changing-edition/);
  await choose(page, "Supernova");
  await page.keyboard.press("Escape");
  await expect(root).toHaveAttribute("data-theme", "creative");
  await expect(root).not.toHaveClass(/changing-edition|studio-arrival/);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.evaluate(() => {
    const seen = window as unknown as { revealed: boolean };
    seen.revealed = false;
    new MutationObserver(() => {
      if (document.documentElement.classList.contains("changing-edition")) seen.revealed = true;
    }).observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
  });
  await choose(page, "Afterburn");
  expect(await page.evaluate(() => (window as unknown as { revealed: boolean }).revealed)).toBe(false);
});

test("new visitors get OORO Original and can opt into the 3D edition", async ({
  page,
  request,
}) => {
  const html = await (await request.get("/")).text();
  expect(html).toContain("Preview my ad");
  await page.emulateMedia({ colorScheme: "light" });
  await page.goto("/", { waitUntil: "networkidle" });
  // A new visitor gets OORO Original following the device, with the still vehicle.
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  await expect(page.locator("img.product-still")).toBeVisible();
  await expect(page.locator("canvas.showroom")).toHaveCount(0);
  for (const width of [360, 768, 1440]) {
    await page.setViewportSize({ width, height: 850 });
    await expect(page.locator(".creative-show")).toBeVisible();
  }
  await expect(page.getByRole("link", { name: "Creative Studio" }).first()).toHaveAttribute("href", "/studio");
  await page.getByRole("link", { name: /Preview my ad/ }).click();
  await expect(page.locator(".lab")).toBeInViewport();
  await choose(page, "Supernova");
  await expect(page.locator("canvas.showroom")).toHaveCount(1);
  await choose(page, "Dark");
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await expect(page.getByRole("button", { name: "Theme: OORO Original" })).toBeVisible();
  await expect(page.locator("canvas.showroom")).toHaveCount(0);
});
