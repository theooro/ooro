import { test, expect } from "@playwright/test";
import { loginStaff, origin, prisma } from "./fixtures";

test("an operator issues a driver code and grants and removes a relief driver", async ({ page, context }) => {
  const stamp = String(Date.now());
  const driver = await prisma.driver.create({ data: { onboardingStatus: "APPROVED", user: { create: { name: "Relief " + stamp, phone: "relief-" + stamp, accountStatus: "ACTIVE" } } } });
  const vehicle = await prisma.vehicle.create({ data: { driverId: driver.id, type: "AUTO", registrationNumber: "KA01" + stamp, manufacturer: "A", model: "B", status: "ACTIVE" } });
  const screen = await prisma.display.create({ data: { deviceId: "access-" + stamp, name: "Access screen " + stamp, state: "READY", deviceTokenHash: "hash-" + stamp, vehicleId: vehicle.id } });
  await loginStaff(context);
  page.on("dialog", (dialog) => void dialog.accept());
  await page.goto(`${origin}/admin/screens/${screen.id}`);

  await page.getByRole("button", { name: "Issue driver code" }).click();
  await expect(page.getByText(/single use, expires/)).toBeVisible();
  await page.getByLabel("Add a rental or relief driver").selectOption(driver.id);
  await page.getByRole("button", { name: "Grant access" }).click();
  await expect.poll(() => prisma.driverAccess.count({ where: { displayId: screen.id, revokedAt: null } })).toBe(1);
  await page.getByRole("listitem").filter({ hasText: "Relief " + stamp }).getByRole("button", { name: "Remove" }).click();
  await expect.poll(() => prisma.driverAccess.count({ where: { displayId: screen.id, revokedAt: null } })).toBe(0);
});
