import { expect, test } from "@playwright/test";
import { clientDestination } from "../../lib/client-destination";

test("return destinations stay within the right client workspace", () => {
  expect(clientDestination("/fleet#requests", "/fleet", "NETWORK")).toBe(
    "/fleet#requests",
  );
  expect(
    clientDestination("/campaigns/another-account", "/fleet", "NETWORK"),
  ).toBe("/fleet");
  expect(
    clientDestination("https://evil.example/", "/dashboard", "BRAND"),
  ).toBe("/dashboard");
  expect(clientDestination("//evil.example/", "/dashboard", "BRAND")).toBe(
    "/dashboard",
  );
  expect(clientDestination("/admin/users", "/agency", "AGENCY")).toBe(
    "/agency",
  );
  expect(clientDestination("/api/fleet/workspace", "/fleet", "NETWORK")).toBe(
    "/fleet",
  );
  expect(clientDestination("/login?next=/welcome", "/dashboard", "BRAND")).toBe(
    "/dashboard",
  );
  expect(
    clientDestination("/agency/clients?search=test", "/agency", "AGENCY"),
  ).toBe("/agency/clients?search=test");
  expect(clientDestination(undefined, "/", "EXPLORER")).toBe("/");
});

test("real Next.js routes protect unauthenticated dashboard and fleet reads", async ({
  page,
  request,
}) => {
  test.skip(
    process.env.OORO_TEST_NEXT !== "true",
    "Enable only while the real Next.js app runs at localhost:3000.",
  );
  const origin = process.env.OORO_WORKSPACE_TEST_URL ?? "http://127.0.0.1:3000";
  for (const path of ["/dashboard", "/fleet"]) {
    await page.goto(origin + path);
    await expect(page).toHaveURL(/\/login/);
    await expect(
      page.getByRole("heading", { name: "Log in to OORO.", exact: true }),
    ).toBeVisible();
  }
  for (const path of [
    "/api/fleet/workspace",
    "/api/fleet/requests",
    "/api/campaigns",
  ]) {
    const response = await request.get(origin + path);
    expect(response.status()).toBe(401);
  }
});
