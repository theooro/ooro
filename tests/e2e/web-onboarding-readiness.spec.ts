import { expect, test } from "@playwright/test";

test("campaign planner presents the current no-date 30-day scenario clearly", async ({ page }) => {
  await page.goto("/advertise");
  await expect(page.getByRole("heading", { name: "Plan your campaign" })).toBeVisible();
  await expect(page.getByText(/30-day figure is a planning estimate, not a campaign delivery window/i)).toBeVisible();
  await expect(page.locator('input[type="date"]')).toHaveCount(0);
});

test("campaign forecast validates request fields before requiring inventory data", async ({ request }) => {
  const response = await request.post("/api/campaigns/forecast", {
    data: {
      budget: 100,
      latitude: 12.9716,
      longitude: 77.5946,
      radiusKm: 3,
      deliveryTier: "STANDARD",
    },
  });
  expect(response.status()).toBe(422);
  expect((await response.json()).error).toMatchObject({ code: "MINIMUM_BUDGET" });
});

test("customer login cannot navigate to an external next URL even after login", async ({ page }) => {
  await page.route("**/api/auth", route => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ok: true }) }));
  await page.goto("/login?next=https%3A%2F%2Fevil.example%2F");
  await page.getByLabel("Email").fill("test@example.com");
  await page.getByLabel("Password", { exact: true }).fill("example-password-123");
  await page.getByRole("button", { name: "Log in", exact: true }).click();
  await expect(page).toHaveURL(/\/dashboard|\/login/);
  expect(new URL(page.url()).hostname).not.toBe("evil.example");
});
