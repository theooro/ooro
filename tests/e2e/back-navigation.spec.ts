import { expect, test } from "@playwright/test";

for (const viewport of [
  { name: "mobile", width: 390, height: 844 },
  { name: "desktop", width: 1440, height: 900 },
]) {
  test(`network onboarding offers a way back on ${viewport.name}`, async ({ page, context, baseURL }) => {
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    // The page reads the signed-in account, so a signed-out visitor is sent to log in.
    await context.addCookies([{ name: "ooro_web_session", value: "navigation-test", url: baseURL! }]);
    await page.goto("/onboarding/network");
    await expect(page).toHaveURL(/\/login$/);

    await context.clearCookies();
    const email = `back-${viewport.name}-${Date.now()}@example.test`;
    const registered = await context.request.post(`${baseURL}/api/auth`, { headers: { origin: baseURL! }, data: { email, password: "Synthetic navigation password 123!", name: "Navigation test", phone: "9876543210", accountType: "network" } });
    expect(registered.status(), await registered.text()).toBe(200);
    await page.goto("/onboarding/network");

    const back = page.getByRole("link", { name: "← OORO" });
    await expect(back).toBeVisible();
    const dimensions = await page.evaluate(() => ({
      viewport: document.documentElement.clientWidth,
      content: document.documentElement.scrollWidth,
    }));
    expect(dimensions.content).toBeLessThanOrEqual(dimensions.viewport);
    await back.click();
    await expect(page).toHaveURL(new URL("/", baseURL).href);
  });
}

test("verification resubmission remains recoverable after a network failure", async ({ page, context, baseURL }) => {
  await context.addCookies([{ name: "ooro_web_session", value: "navigation-test", url: baseURL! }]);
  let postAttempts = 0;
  let getAttempts = 0;
  await page.route("**/api/verification", async route => {
    if (route.request().method() === "POST") {
      postAttempts += 1;
      if (postAttempts === 1) return route.abort("timedout");
      return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ data: { status: "PENDING_REVIEW" } }) });
    }
    getAttempts += 1;
    const status = getAttempts > 1 ? "PENDING_REVIEW" : "NEEDS_INFORMATION";
    return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ data: { organization: { name: "Sample Business", type: "BUSINESS", verificationStatus: status }, request: { status, notes: status === "NEEDS_INFORMATION" ? "Please provide a business document." : null, history: [] } } }) });
  });

  await page.goto("/verification");
  const response = page.getByLabel("Your response");
  await response.fill("I have added the requested business document.");
  await page.getByRole("button", { name: "Resubmit for review" }).click();
  await expect(page.locator('[role="alert"]').filter({ hasText: "Check your connection" })).toBeVisible();
  await expect(response).toHaveValue("I have added the requested business document.");
  await page.getByRole("button", { name: "Resubmit for review" }).click();
  await expect(page.getByRole("heading", { name: "Application received" })).toBeVisible();
  expect(postAttempts).toBe(2);
});
