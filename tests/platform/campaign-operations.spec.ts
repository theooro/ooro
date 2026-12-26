import { expect, test } from "@playwright/test";
import { id, loginStaff, origin, prisma, registerAccount } from "./fixtures";
import { sweepNotifications } from "../../apps/api/src/domain/notifications";

test("staff find a failing screen, retry it, read the alert and open the client; the client sees their own news", async ({ browser }) => {
  const run = id().slice(0, 8);
  const staff = await browser.newContext();
  await loginStaff(staff);
  const client = await browser.newContext();
  const account = await registerAccount(client, "BRAND");
  const organization = await prisma.organization.create({ data: { name: `Delivery Brand ${run}`, type: "BRAND", verificationStatus: "VERIFIED", members: { create: { userId: account.id } } } });
  const campaign = await prisma.campaign.create({ data: { name: `Delivery ${run}`, status: "ACTIVE", userId: account.id, ownerEmail: account.email } });
  const display = await prisma.display.create({ data: { deviceId: `ops-${run}`, name: `Ops screen ${run}`, state: "PLAYING", pairingStatus: "PAIRED", supportsDeliveryQuota: true, lastHeartbeatAt: new Date(Date.now() - 3_600_000) } });
  await prisma.displayCampaignAssignment.create({ data: { displayId: display.id, campaignId: campaign.id } });
  await sweepNotifications(prisma);

  const page = await staff.newPage();
  await page.goto(`${origin}/admin/campaigns/${campaign.id}/delivery`);
  await page.getByRole("button", { name: /Offline/ }).click();
  await expect(page.getByRole("link", { name: `Ops screen ${run}`, exact: true })).toBeVisible();
  await page.getByRole("checkbox", { name: `Select Ops screen ${run}` }).check();
  await page.getByRole("button", { name: "Retry sync on selected (1)" }).click();
  await expect(page.getByRole("status")).toContainText("Sync requested on 1 screen(s).");
  await page.getByRole("button", { name: /Retry all 1 in this view/ }).click();
  await expect(page.getByRole("status")).toContainText("Nothing to request");
  expect(await prisma.displayCommand.count({ where: { displayId: display.id, commandType: "SYNC_MANIFEST" } })).toBe(1);

  await page.getByRole("link", { name: /Notifications/ }).click();
  const alert = page.getByRole("listitem").filter({ hasText: `Delivery ${run}: 1 assigned screen(s)` });
  await expect(alert).toBeVisible();
  await alert.getByRole("button", { name: "Mark read" }).click();
  await expect(alert.getByText("New")).toHaveCount(0);

  await page.goto(`${origin}/admin/campaigns/${campaign.id}`);
  await page.getByRole("link", { name: `Client: ${organization.name}` }).click();
  await expect(page.getByRole("heading", { name: organization.name })).toBeVisible();
  await expect(page.getByRole("link", { name: campaign.name })).toBeVisible();
  await expect(page.getByText(account.email)).toBeVisible();

  const inbox = await client.newPage();
  await inbox.goto(`${origin}/notifications`);
  await expect(inbox.getByRole("listitem").filter({ hasText: `Delivery ${run} is now running.` })).toBeVisible();
  // Operational alerts are for staff only, and the staff endpoints are closed to clients.
  await expect(inbox.getByText("offline or never connected")).toHaveCount(0);
  expect((await client.request.get(`${origin}/api/admin/notifications`)).status()).toBe(401);
  expect((await client.request.get(`${origin}/api/admin/campaigns/${campaign.id}/delivery`)).status()).toBe(401);
});
