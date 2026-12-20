import { expect, test, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";

async function choose(page: Page, name: string) {
  const button = page.getByRole("button", { name: /^Theme:/ });
  await button.click();
  await page.getByRole("menuitemradio", { name, exact: true }).click();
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
  await expect(picker).toHaveAccessibleName("Theme: 2D Sketch");
  await page.locator(".creative-show select").selectOption("1");
  await page.getByRole("button", { name: /Discover$/ }).click();
  await page.locator("#orbit-days").selectOption("30");
  await page.locator(".orbit-route-options button").nth(1).click();
  await page.waitForTimeout(450);
  const offset = await page
    .locator("#network")
    .evaluate((el) => el.getBoundingClientRect().top);
  for (const theme of ["Light", "Dark", "3D Creative", "2D Sketch"])
    await choose(page, theme);
  await expect(page.locator("#orbit-days")).toHaveValue("30");
  await expect(page.locator("#orbit-brightness")).toBeVisible();
  await expect(
    page.locator(".orbit-mode-buttons [aria-pressed=true]"),
  ).toContainText("Discover");
  await expect(
    page.locator(".orbit-route-options [aria-pressed=true]"),
  ).toContainText("Koramangala");
  await expect(page.locator(".creative-show select")).toHaveValue("1");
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
  await expect(picker).toHaveAccessibleName("Theme: 2D Sketch");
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
  await choose(page, "3D Creative");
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
    .locator(".enlarge canvas")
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
  await choose(page, "2D Sketch");
  await expect(page.locator(".creative-show select")).toHaveValue("private");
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
  for (const theme of ["2D Sketch", "3D Creative", "Light", "Dark"])
    await choose(page, theme);
  await expect(autos).toHaveValue("25");
  await expect(area).toHaveValue("Indiranagar");
});

for (const theme of ["2D Sketch", "3D Creative"])
  test(
    theme + " reflows, reduced motion and accessibility",
    async ({ page }) => {
      await page.emulateMedia({ reducedMotion: "reduce" });
      await page.goto("/", { waitUntil: "networkidle" });
      await choose(page, theme);
      await expect(page.locator(".vehicle-window .drawing")).toBeVisible();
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
                ".orbit-nav .theme-picker>button,.orbit-nav-actions,.lab button,.view-row button,.lab canvas,.creative-show select",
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
  await choose(page, "3D Creative");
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
  await expect(page.locator(".vehicle-window .drawing")).toBeVisible();
  await choose(page, "Dark");
  await expect(page.locator(".showroom")).toHaveCount(0);
});

test("format demos and storyboard reflect the planning area and selected creative", async ({
  page,
}) => {
  await page.goto("/", { waitUntil: "networkidle" });
  await choose(page, "2D Sketch");
  await page.locator(".lab select").selectOption("3");
  await expect(page.locator(".creative-show select")).toHaveValue("3");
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
  const overlay = page.locator("canvas[data-reveal]");
  await choose(page, "2D Sketch");
  await expect(overlay).toHaveAttribute("data-reveal", "sketch");
  await expect(overlay).toHaveCSS("pointer-events", "none");
  await choose(page, "3D Creative");
  await expect(overlay).toHaveAttribute("data-reveal", "creative");
  await page.keyboard.press("Escape");
  await expect(overlay).toHaveCount(0);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await choose(page, "2D Sketch");
  await expect(overlay).toHaveCount(0);
});

test("new visitors get the interactive homepage and can opt into the classic vehicle", async ({
  page,
  request,
}) => {
  const html = await (await request.get("/")).text();
  expect(html).toContain('data-theme="creative"');
  expect(html).toContain("Preview my ad");
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  await expect(
    page.getByRole("button", { name: "Theme: 3D Creative" }),
  ).toBeVisible();
  await expect(page.locator(".flagship-product")).toHaveCount(0);
  for (const width of [360, 768, 1440]) {
    await page.setViewportSize({ width, height: 850 });
    await page.screenshot({
      path: `tmp/creative-home-${width}.png`,
      animations: "disabled",
    });
    const stage = await page
      .locator(".orbit-hero-visual-chapter")
      .boundingBox();
    const controls = await page.locator(".creative-show").boundingBox();
    expect(stage!.height).toBeCloseTo(controls!.height, 0);
    await expect(
      page.getByRole("link", { name: /Open branding studio/ }).first(),
    ).toHaveAttribute("href", "/studio");
  }
  await page.getByRole("link", { name: /Preview my ad/ }).click();
  await expect(page.locator(".lab")).toBeInViewport();
  await choose(page, "Dark");
  await page.reload();
  await expect(page.getByRole("button", { name: "Theme: Dark" })).toBeVisible();
  await expect(page.locator(".flagship-product")).toBeVisible();
  await expect(page.locator(".lab")).toHaveCount(0);
});
