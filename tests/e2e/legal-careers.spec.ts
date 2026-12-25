import { expect, test } from "@playwright/test";

test("careers exposes only backend-published roles and does not send resumes by email", async ({ page }) => {
  await page.goto("/careers");
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Build things");
  await expect(page.getByRole("heading", { name: "Current openings" })).toBeVisible();
  await expect(page.getByText("Only roles explicitly published by OORO appear here.")).toBeVisible();
  await expect(page.locator('a[href^="mailto:"]')).toHaveCount(0);
  await expect(page.locator("#open-roles")).toContainText(/temporarily unavailable|no published openings|View role and apply/);
});

test("contact, policy and terms routes render substantive content, with legal drafts not indexed", async ({ page }) => {
  await page.goto("/contact");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await expect(page.getByRole("button", { name: /email varneeth at theooro\.com/i })).toBeVisible();
  for (const route of ["/privacy", "/terms"]) {
    await page.goto(route);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", /noindex/);
    await expect(page.getByText("Publication review:", { exact: false })).toBeVisible();
  }
});

test("passenger journey navigation updates its active step", async ({ page }) => {
  await page.goto("/", { waitUntil: "domcontentloaded" });
  await page.getByRole("button", { name: "Next passenger step" }).click();
  await expect(page.locator(".orbit-journey-navigation")).toContainText("02 / 04");
  await page.getByRole("button", { name: /Passenger step 4:/ }).click();
  await expect(page.locator(".orbit-journey-navigation")).toContainText("04 / 04");
});

test("footer surfaces careers, contact and legal policies", async ({ page }) => {
  await page.goto("/");
  const footer = page.getByRole("contentinfo", { name: "Site footer" });
  for (const route of ["/careers", "/contact", "/privacy", "/terms"]) {
    await expect(footer.locator(`a[href="${route}"]`)).toHaveCount(1);
  }
});


test("policy layouts keep navbar and footer readable on desktop and mobile", async ({ page }) => {
  const relativeLuminance = (rgb: string) => {
    // Chromium reports translucent surfaces as color(srgb 0-1 ...) rather than rgb(0-255 ...).
    const scale = rgb.startsWith("color(srgb") ? 255 : 1;
    const values = rgb.match(/[\d.]+/g)?.slice(0, 3).map(value => Number(value) * scale) ?? [];
    if (values.length !== 3) throw new Error(`Unsupported color: ${rgb}`);
    const linear = values.map(channel => {
      const n = channel / 255;
      return n <= 0.04045 ? n / 12.92 : ((n + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2];
  };
  const contrastBetween = (foreground: string, background: string) => {
    const a = relativeLuminance(foreground);
    const b = relativeLuminance(background);
    return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
  };

  // Measure against the surface actually painted: policy pages follow the visitor theme.
  const painted = (element: Element) => {
    let node: Element | null = element;
    while (node && getComputedStyle(node).backgroundColor === "rgba(0, 0, 0, 0)") node = node.parentElement;
    return { fg: getComputedStyle(element).color, bg: node ? getComputedStyle(node).backgroundColor : "rgb(255, 255, 255)" };
  };

  for (const colorScheme of ["light", "dark"] as const) for (const route of ["/privacy", "/terms"]) {
    await page.emulateMedia({ colorScheme });
    for (const width of [390, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      await page.goto(route);
      const footerLink = page.getByRole("contentinfo", { name: "Site footer" }).getByRole("link", { name: "Privacy Policy" });
      const footer = await footerLink.evaluate(painted);
      expect(contrastBetween(footer.fg, footer.bg), `${route} ${colorScheme} footer contrast at ${width}px`).toBeGreaterThanOrEqual(4.5);

      if (width === 1440) {
        const nav = await page.getByRole("navigation", { name: "Primary navigation" }).getByRole("link", { name: "How it works" }).evaluate(painted);
        expect(contrastBetween(nav.fg, nav.bg), `${route} ${colorScheme} navbar contrast`).toBeGreaterThanOrEqual(4.5);
      } else {
        await page.getByRole("button", { name: "Open navigation" }).click();
        const menu = await page.getByRole("navigation", { name: "Mobile navigation" }).getByRole("link", { name: "How it works" }).evaluate(painted);
        expect(contrastBetween(menu.fg, menu.bg), `${route} ${colorScheme} mobile menu contrast`).toBeGreaterThanOrEqual(4.5);
      }
    }
  }
});
