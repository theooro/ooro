import { test, expect, type Page } from "@playwright/test";
import { id, loginStaff, origin, prisma } from "./fixtures";

async function applicant() {
  const run = id().slice(0, 8);
  const name = `Synthetic applicant ${run}`;
  const user = await prisma.user.create({ data: { email: `applicant-${run}@example.test`, name, role: "DRIVER", accountStatus: "PENDING", driver: { create: { onboardingStatus: "UNDER_REVIEW" } } }, include: { driver: true } });
  const driverId = user.driver!.id;
  const vehicle = await prisma.vehicle.create({ data: { driverId, type: "AUTO", registrationNumber: `KA-B-${run}`, manufacturer: "Bajaj", model: "RE" } });
  for (const documentType of ["AADHAAR", "PAN", "DRIVING_LICENCE", "RC", "INSURANCE"]) {
    await prisma.kycDocument.create({ data: { driverId, documentType, storageKey: `test/${run}/${documentType}`, scanStatus: "CLEAN" } });
  }
  return { name, driverId, vehicle };
}

async function review(page: Page, name: string) {
  await page.goto("/admin/drivers");
  const row = page.locator("div.grid").filter({ has: page.getByText(name, { exact: true }) }).filter({ has: page.getByRole("button", { name: "Review" }) }).last();
  await row.getByRole("button", { name: "Review" }).click();
  return row;
}
const card = (page: Page, type: string) => page.getByRole("listitem", { name: new RegExp(`^${type} `) });
const answer = (page: Page, text: string) => page.once("dialog", dialog => void dialog.accept(text));

test("an administrator reviews documents and a vehicle, and the screen stays current", async ({ page }) => {
  const driver = await applicant();
  await loginStaff(page.context(), "ADMIN");
  const row = await review(page, driver.name);
  const vehicle = page.getByRole("group", { name: `Vehicle ${driver.vehicle.registrationNumber}` });

  for (const type of ["AADHAAR", "PAN", "DRIVING_LICENCE"]) {
    await card(page, type).getByRole("button", { name: "Verify" }).click();
    await expect(card(page, type)).toContainText("VERIFIED");
  }
  answer(page, "The photo is cut off");
  await card(page, "INSURANCE").getByRole("button", { name: "Reject" }).click();
  await expect(card(page, "INSURANCE")).toContainText("REJECTED · The photo is cut off");

  answer(page, "Checked the RC and photos");
  await vehicle.getByRole("button", { name: "Verify vehicle" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "registration certificate first" })).toBeVisible();

  await card(page, "RC").getByRole("button", { name: "Verify" }).click();
  await expect(card(page, "RC")).toContainText("VERIFIED");
  answer(page, "Checked the RC and photos");
  await vehicle.getByRole("button", { name: "Verify vehicle" }).click();
  await expect(vehicle).toContainText("VERIFIED");
  await row.getByRole("button", { name: "Approve" }).click();
  await expect(row).toContainText("APPROVED");

  await row.getByRole("button", { name: "Review" }).click();
  answer(page, "Certificate belongs to another vehicle");
  await card(page, "RC").getByRole("button", { name: "Reject" }).click();
  await expect(vehicle).toContainText("REJECTED");
  expect((await prisma.vehicle.findUniqueOrThrow({ where: { id: driver.vehicle.id } })).status).toBe("REJECTED");
});

test("operations checks personal documents only, and a stale screen reloads", async ({ page }) => {
  const driver = await applicant();
  await loginStaff(page.context(), "OPERATIONS");
  const row = await review(page, driver.name);
  await expect(card(page, "RC").getByRole("button", { name: "View" })).toBeVisible();
  await expect(card(page, "RC").getByRole("button", { name: "Verify" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Verify vehicle" })).toHaveCount(0);
  await expect(row.getByRole("button", { name: "Approve" })).toHaveCount(0);

  const rc = await prisma.kycDocument.findFirstOrThrow({ where: { driverId: driver.driverId, documentType: "RC" } });
  const post = (path: string, data: object) => page.request.post(`${origin}/api/admin/drivers/${driver.driverId}${path}`, { headers: { origin }, data });
  expect((await post(`/documents/${rc.id}/decision`, { status: "VERIFIED" })).status()).toBe(403);
  expect((await post(`/vehicles/${driver.vehicle.id}/decision`, { decision: "VERIFIED", note: "Not permitted", registrationNumber: driver.vehicle.registrationNumber, rcDocumentId: rc.id })).status()).toBe(403);
  expect((await post("/approval", { decision: "APPROVE" })).status()).toBe(403);

  // Someone else decides while this screen is open.
  await prisma.kycDocument.updateMany({ where: { driverId: driver.driverId, documentType: "PAN" }, data: { status: "REJECTED", rejectionReason: "Decided elsewhere" } });
  await card(page, "PAN").getByRole("button", { name: "Verify" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "already been decided" })).toBeVisible();
  await expect(card(page, "PAN")).toContainText("Decided elsewhere");
});
