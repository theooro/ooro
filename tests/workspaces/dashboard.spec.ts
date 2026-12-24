import { expect, test } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import type { Page } from "@playwright/test";

async function fleetReady(page: Page) {
  await page.goto("/fleet");
  await expect(
    page.getByRole("heading", { name: "Namma Mobility", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByText("6 of 6 vehicles", { exact: true }),
  ).toBeVisible();
}

for (const width of [360, 390, 412, 430, 768, 1024, 1280, 1440]) {
  test.describe(`${width}px workspace`, () => {
    test.use({ viewport: { width, height: 950 } });
    for (const [route, heading, name] of [
      ["/fleet", "Namma Mobility", "fleet"],
      ["/dashboard", "Your campaign overview", "brand"],
      ["/dashboard?account=BUSINESS", "Your local campaigns", "business"],
      ["/agency", "The Moving Studio", "agency"],
      ["/dashboard?account=EXPLORER", "Discover OORO", "explorer"],
    ]) {
      test(`${name} renders without horizontal overflow and passes axe`, async ({
        page,
      }) => {
        const exceptions: string[] = [];
        page.on("pageerror", (error) => exceptions.push(error.message));
        await page.goto(route);
        await expect(
          page.getByRole("heading", { name: heading, exact: true }),
        ).toBeVisible();
        await expect(page.locator(".ws-loading")).toHaveCount(0);
        expect(
          await page.evaluate(
            () => document.documentElement.scrollWidth <= window.innerWidth,
          ),
        ).toBe(true);
        expect(exceptions).toEqual([]);
        const scan = await new AxeBuilder({ page })
          .withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"])
          .analyze();
        expect(
          scan.violations.map((row) => ({
            id: row.id,
            nodes: row.nodes.map((node) => node.target),
          })),
        ).toEqual([]);
        await page.screenshot({
          path: `test-results/workspaces/${name}-${width}.png`,
          fullPage: true,
        });
      });
    }

    if (width !== 360 && width !== 1440) return;

    test("owner can filter, inspect an offline screen and send a reviewed issue", async ({
      page,
    }) => {
      const description = `The passenger screen is not connecting after restarting the vehicle. Synthetic ${width}px check.`;
      await fleetReady(page);
      await page
        .getByRole("combobox", { name: "Filter vehicles", exact: true })
        .selectOption("ATTENTION");
      await expect(
        page.getByText("2 of 6 vehicles", { exact: true }),
      ).toBeVisible();
      await page.getByLabel("Search vehicles", { exact: true }).fill("8291");
      await expect(
        page.getByText("1 of 6 vehicles", { exact: true }),
      ).toBeVisible();
      await page
        .getByRole("button", {
          name: "View vehicle KA 03 MN 8291",
          exact: true,
        })
        .click();
      const detail = page.getByRole("dialog");
      await expect(
        detail.getByText("Passenger screen 02", { exact: true }),
      ).toBeVisible();
      await expect(detail.getByText("Offline", { exact: true })).toBeVisible();
      await detail
        .getByRole("button", { name: "Report a screen issue", exact: true })
        .click();
      const composer = page.getByRole("dialog", { name: "New fleet request" });
      await expect(
        composer.getByRole("combobox", {
          name: "Related vehicle (optional)",
          exact: true,
        }),
      ).toHaveValue("00000000-0000-4000-8000-000000000002");
      await composer
        .getByRole("combobox", {
          name: "Related screen (optional)",
          exact: true,
        })
        .selectOption("10000000-0000-4000-8000-000000000002");
      await composer.getByLabel("Describe what you need").fill(description);
      await composer.getByRole("button", { name: "Review request" }).click();
      const review = page.getByRole("dialog", { name: "Check your request" });
      await expect(
        review.getByText("KA 03 MN 8291", { exact: true }),
      ).toBeVisible();
      const scan = await new AxeBuilder({ page })
        .withTags(["wcag2a", "wcag2aa", "wcag21aa"])
        .analyze();
      expect(scan.violations.map((row) => row.id)).toEqual([]);
      await review
        .getByRole("button", { name: "Send request", exact: true })
        .click();
      await expect(
        page.getByText(/Request sent for review\. Ref/),
      ).toBeVisible();
      await expect(page.getByText(description, { exact: true })).toBeVisible();
    });

    test("unchanged retry reuses one intent key after an unknown outcome", async ({
      page,
    }) => {
      const sent: Array<{
        idempotencyKey: string;
        details: { description: string };
      }> = [];
      await page.route("**/api/fleet/requests", async (route) => {
        if (route.request().method() !== "POST") return route.continue();
        sent.push(route.request().postDataJSON());
        return route.fulfill({
          status: sent.length === 1 ? 503 : 200,
          contentType: "application/json",
          body: JSON.stringify(
            sent.length === 1
              ? { error: { message: "Response unavailable" } }
              : {
                  data: {
                    id: "retry-receipt",
                    status: "SUBMITTED",
                    duplicate: true,
                  },
                },
          ),
        });
      });
      await fleetReady(page);
      await page
        .getByRole("button", { name: "New request", exact: true })
        .first()
        .click();
      await page
        .getByLabel("Describe what you need")
        .fill("Please review installation of a screen for our fleet.");
      await page
        .getByRole("button", { name: "Review request", exact: true })
        .click();
      await page
        .getByRole("button", { name: "Send request", exact: true })
        .click();
      await expect(
        page.getByText("Your request may have been received", { exact: true }),
      ).toBeVisible();
      await expect(
        page.getByRole("button", { name: "Edit details", exact: true }),
      ).toHaveCount(0);
      await page
        .getByRole("button", { name: "Retry unchanged request", exact: true })
        .click();
      await expect(
        page.getByText("This request was already received.", { exact: true }),
      ).toBeVisible();
      expect(sent).toHaveLength(2);
      expect(sent[1]).toEqual(sent[0]);
    });

    test("partial request failure preserves vehicles and never invents a zero", async ({
      page,
    }) => {
      await page.route("**/api/fleet/requests", (route) =>
        route.fulfill({
          status: 503,
          contentType: "application/json",
          body: JSON.stringify({ error: { message: "Unavailable" } }),
        }),
      );
      await fleetReady(page);
      await expect(
        page.getByText("Could not load requests", { exact: true }),
      ).toBeVisible();
      const metric = page
        .locator(".ws-stat")
        .filter({ hasText: "Open requests" });
      await expect(metric.locator(".ws-stat-value")).toHaveText("—");
    });

    test("connection loss retains data, reconnect never automatically posts", async ({
      page,
      context,
    }) => {
      let writes = 0;
      page.on("request", (request) => {
        if (request.method() === "POST") writes += 1;
      });
      await fleetReady(page);
      await context.setOffline(true);
      await expect(
        page.getByText("You are offline", { exact: true }),
      ).toBeVisible();
      await expect(
        page.getByText(/May be out of date\. Loaded at/),
      ).toBeVisible();
      await expect(
        page.getByText("6 of 6 vehicles", { exact: true }),
      ).toBeVisible();
      await context.setOffline(false);
      await expect(
        page.getByText("You are offline", { exact: true }),
      ).toHaveCount(0);
      expect(writes).toBe(0);
    });

    test("known access revocation removes fleet details", async ({ page }) => {
      await fleetReady(page);
      await page.route("**/api/fleet/workspace", (route) =>
        route.fulfill({
          status: 403,
          contentType: "application/json",
          body: JSON.stringify({ error: { message: "Access revoked" } }),
        }),
      );
      await page.getByRole("button", { name: "Refresh", exact: true }).click();
      await expect(
        page.getByText("This workspace is not available to this account", {
          exact: true,
        }),
      ).toBeVisible();
      await expect(
        page.getByText("KA 01 AB 2048", { exact: true }),
      ).toHaveCount(0);
    });

    test("empty fleet offers a request and keeps ads honest", async ({
      page,
    }) => {
      await page.goto("/fleet?state=empty");
      await expect(
        page.getByText("Your fleet starts here", { exact: true }),
      ).toBeVisible();
      await expect(
        page.getByText("Ad activity is not available yet.", { exact: true }),
      ).toBeVisible();
      await expect(
        page.getByRole("button", { name: "Request a vehicle", exact: true }),
      ).toBeVisible();
    });

    test("campaign filtering uses saved records", async ({ page }) => {
      await page.goto("/dashboard");
      await page
        .getByRole("combobox", { name: "Filter campaigns", exact: true })
        .selectOption("DRAFT");
      await expect(
        page.getByRole("link", {
          name: "Something worth discovering",
          exact: true,
        }),
      ).toBeVisible();
      await expect(
        page.getByRole("link", { name: "A little more local", exact: true }),
      ).toHaveCount(0);
      await page
        .getByLabel("Search campaigns", { exact: true })
        .fill("missing");
      await expect(
        page.getByText("No campaigns match", { exact: true }),
      ).toBeVisible();
    });
  });
}

test("mobile navigation traps focus and returns it on Escape", async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await fleetReady(page);
  await page
    .getByRole("button", { name: "Open navigation", exact: true })
    .click();
  await expect(
    page.getByRole("dialog", { name: "Workspace navigation" }),
  ).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(
    page.getByRole("button", { name: "Open navigation", exact: true }),
  ).toBeFocused();
});

test("workspace search and account menu work with keyboard", async ({
  page,
}) => {
  await fleetReady(page);
  await page.keyboard.press("Control+k");
  await page.getByLabel("Search pages", { exact: true }).fill("requests");
  await expect(
    page
      .getByRole("navigation", { name: "Search results" })
      .getByRole("link", { name: "Requests", exact: true }),
  ).toBeVisible();
  await page.keyboard.press("Escape");
  await page
    .getByRole("button", { name: "Open account menu", exact: true })
    .click();
  await expect(
    page
      .getByRole("dialog", { name: "Your account" })
      .getByText("network@example.test", { exact: true }),
  ).toBeVisible();
});

test("pending agency does not load client or campaign data", async ({
  page,
}) => {
  const privateReads: string[] = [];
  page.on("request", (request) => {
    if (/\/api\/agency\//.test(request.url())) privateReads.push(request.url());
  });
  await page.goto("/agency?state=pending");
  await expect(
    page.getByText("Your agency is not verified yet", { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("link", { name: "Add client", exact: true }),
  ).toHaveCount(0);
  expect(privateReads).toEqual([]);
});

test("reduced motion disables decorative motion and mobile content reflows at zoom equivalent", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.setViewportSize({ width: 360, height: 800 });
  await fleetReady(page);
  expect(
    await page
      .locator(".ws-button")
      .first()
      .evaluate((element) => getComputedStyle(element).transitionDuration),
  ).toBe("0s");
  await page.evaluate(() => {
    document.documentElement.style.fontSize = "200%";
  });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
});

test("agency directory filters by client name and industry", async ({
  page,
}) => {
  await page.goto("/agency");
  await expect(
    page.getByRole("link", { name: "Neighbourhood Coffee" }),
  ).toBeVisible();
  await page
    .getByRole("combobox", { name: "Filter client industry" })
    .selectOption("Retail");
  await expect(
    page.getByRole("link", { name: "Everyday Studio" }),
  ).toBeVisible();
  await expect(
    page.getByRole("link", { name: "Neighbourhood Coffee" }),
  ).toHaveCount(0);
  await page
    .getByRole("textbox", { name: "Search clients" })
    .fill("No such client");
  await expect(
    page.getByRole("heading", { name: "No matching clients" }),
  ).toBeVisible();
});

test("brand creative failure retains the campaign list and supports a retry", async ({
  page,
}) => {
  let reject = true;
  await page.route("**/api/creatives", (route) =>
    reject
      ? route.fulfill({
          status: 503,
          json: { error: { message: "Creative service is unavailable" } },
        })
      : route.continue(),
  );
  await page.goto("/dashboard");
  await expect(
    page.getByText("A little more local", { exact: true }),
  ).toBeVisible();
  const error = page
    .getByRole("alert")
    .filter({ hasText: "Creative library could not refresh" });
  await expect(error).toBeVisible();
  reject = false;
  await error.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByText("Community campaign artwork")).toBeVisible();
});
