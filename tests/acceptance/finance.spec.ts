import { test, expect, type Page } from "@playwright/test";
import { id, loginStaff, prisma } from "../platform/fixtures";
import { sealPayoutValue } from "../../apps/api/src/domain/payout-data";
import { nextAdminCode } from "../e2e/admin-mfa";

test("pay is agreed, earned, verified, released and paid from the Finance workspace", async ({ browser }) => {
  const run = id().slice(0, 8);
  const name = `Driver ${run}`, planName = `Plan ${run}`;
  const driver = await prisma.driver.create({ data: { user: { create: { name, phone: `finance-${run}`, role: "DRIVER" } } } });
  await prisma.dutySession.create({ data: { driverId: driver.id, status: "ENDED", startedAt: new Date(Date.now() - 2 * 3_600_000), endedAt: new Date(Date.now() - 60_000) } });
  const method = await prisma.payoutMethod.create({ data: { driverId: driver.id, type: "UPI", maskedValue: "d***@synthetic", secretRef: sealPayoutValue(`driver.${run}@synthetic`)! } });

  const open = async (role: string, userId?: string) => {
    const context = await browser.newContext();
    const staff = await loginStaff(context, role, userId);
    const page = await context.newPage();
    const stepUp = page.getByRole("dialog", { name: "Confirm it is you" });
    await page.addLocatorHandler(stepUp, async () => {
      await stepUp.getByLabel("Code from your authenticator app").fill(nextAdminCode(staff.email!));
      await stepUp.getByRole("button", { name: "Verify" }).click();
    });
    await page.goto("/admin/finance");
    return page;
  };
  // The API runs with this user configured as the primary owner; a second Finance user checks the first.
  const owner = await open("SUPER_ADMIN", process.env.OORO_PRIMARY_OWNER_USER_ID), finance = await open("FINANCE"), checker = await open("FINANCE");
  const section = (page: Page, label: string) => page.getByRole("navigation", { name: "Finance sections" }).getByRole("button", { name: label, exact: true }).click();
  const row = (page: Page, table: string, text: string) => page.getByRole("table", { name: table }).getByRole("row").filter({ hasText: text });
  const confirm = async (page: Page, button: string) => { await page.getByRole("form").getByRole("button", { name: button }).click(); await expect(page.getByRole("status")).toBeVisible(); };

  // Finance drafts; only a Super Admin can approve.
  await section(finance, "Compensation");
  await finance.getByRole("button", { name: "Draft a plan" }).click();
  const form = finance.getByRole("form");
  await form.getByLabel("Plan name").fill(planName);
  for (const [label, value] of [["Base pay (₹)", "250"], ["Shortest duty that earns base (minutes)", "60"], ["Base payments per day, at most", "1"], ["Extra per completed ride (₹)", "0"], ["Advertising incentive per verified minute (₹)", "0"]]) await form.getByLabel(label).fill(value);
  await confirm(finance, "Save draft");
  await section(owner, "Compensation");
  await row(owner, "Compensation plans", planName).getByRole("button", { name: "Approve" }).click();
  await confirm(owner, `Approve the rates in ${planName}`);

  await section(finance, "Compensation");
  await finance.getByLabel("Search by name or phone").fill(name);
  const driverRow = row(finance, "Drivers", name);
  await driverRow.getByRole("button", { name: "Propose plan" }).click();
  await finance.getByRole("form").getByLabel("Approved plan").selectOption({ label: planName });
  await finance.getByRole("form").getByLabel("In force from").fill(new Date(Date.now() - 3 * 86_400_000).toISOString().slice(0, 10));
  await confirm(finance, "Send to the owner");
  await section(owner, "Compensation");
  await row(owner, "Pay changes awaiting the owner", name).getByRole("button", { name: "Approve" }).click();
  await confirm(owner, `Approve ${planName} for ${name}`);
  await section(finance, "Compensation");
  await finance.getByLabel("Search by name or phone").fill(name);
  await driverRow.getByRole("button", { name: "Calculate pay" }).click();
  await confirm(finance, `Calculate pay for ${name}'s completed work`);

  await section(finance, "Earnings");
  const earning = row(finance, "Driver earnings", name);
  await expect(earning).toContainText("₹250.00");
  await earning.getByRole("button", { name: "Verify" }).click();
  await confirm(finance, `Verify ₹250.00 for ${name}`);
  // Whoever verified may not release.
  await earning.getByRole("button", { name: "Release" }).click();
  await finance.getByRole("form").getByRole("button", { name: `Release ₹250.00 to ${name}` }).click();
  await expect(finance.getByRole("alert").filter({ hasText: "Someone else must approve" })).toBeVisible();
  await section(checker, "Earnings");
  const checked = row(checker, "Driver earnings", name);
  await checked.getByRole("button", { name: "Release" }).click();
  await confirm(checker, `Release ₹250.00 to ${name}`);
  await expect(checked).toContainText("available");

  await section(finance, "Payout methods");
  const account = row(finance, "Payout methods to verify", name);
  await account.getByRole("button", { name: "Show details" }).click();
  await expect(finance.getByRole("status")).toContainText(`driver.${run}@synthetic`);
  await account.getByRole("button", { name: "Verify", exact: true }).click();
  await confirm(finance, `Verify ${name}'s UPI account`);

  await prisma.payout.create({ data: { driverId: driver.id, amountMinor: BigInt(25000), payoutMethodId: method.id, idempotencyKey: `finance-${run}`, status: "REQUESTED" } });
  await section(finance, "Payouts");
  const payout = row(finance, "Payout requests", name);
  await payout.getByRole("button", { name: "Start review" }).click();
  await confirm(finance, "Start review");
  await section(checker, "Payouts");
  await row(checker, "Payout requests", name).getByRole("button", { name: "Approve" }).click();
  await confirm(checker, "Approve");
  // Whoever verified the account may not record the money leaving for it.
  await section(finance, "Payouts");
  await payout.getByRole("button", { name: "Record payment" }).click();
  await finance.getByRole("form").getByLabel("Bank or UPI reference").fill(`UTR-${run}`);
  await finance.getByRole("form").getByRole("button", { name: "Record payment" }).click();
  await expect(finance.getByRole("alert").filter({ hasText: "Someone else must approve" })).toBeVisible();
  await expect(payout).toContainText("processing");
  await section(checker, "Payouts");
  const paying = row(checker, "Payout requests", name);
  await paying.getByRole("button", { name: "Record payment" }).click();
  await checker.getByRole("form").getByLabel("Bank or UPI reference").fill(`UTR-${run}`);
  await confirm(checker, "Record payment");
  await expect(paying).toContainText("completed");

  await section(finance, "Reconciliation");
  await finance.getByLabel("Search by name or phone").fill(name);
  await row(finance, "Drivers to reconcile", name).getByRole("button", { name: "Reconcile" }).click();
  await expect(finance.getByRole("status")).toContainText("paid ₹250.00, available ₹0.00. Balanced.");
  await section(finance, "History");
  await expect(finance.getByRole("table", { name: "Financial audit history" })).toContainText("payout method verified", { ignoreCase: true });
  await section(finance, "Overview");
  await expect(finance.getByRole("button", { name: /Total driver earnings/ })).toBeVisible();
  // The admin theme once repainted white text on the dark selected tab as olive, about 2:1.
  await expect(finance.getByRole("navigation", { name: "Finance sections" }).getByRole("button", { name: "Overview", exact: true })).toHaveCSS("color", "rgb(255, 255, 255)");

  // An advertiser payment funds nothing until a second person confirms it.
  const campaign = await prisma.campaign.create({ data: { name: `Billing ${run}`, ownerEmail: `billing-${run}@synthetic.invalid`, commercialFundingStatus: "UNFUNDED" } });
  const funding = async () => (await prisma.campaign.findUniqueOrThrow({ where: { id: campaign.id } })).commercialFundingStatus;
  const confirmTitle = `Confirm the ₹900.00 payment for ${campaign.name}`;
  await section(finance, "Advertisers");
  await finance.getByLabel("Search campaign").fill(campaign.name);
  await row(finance, "Campaign billing", campaign.name).getByRole("button", { name: "Record installment" }).click();
  await finance.getByRole("form").getByLabel("Bank or UPI reference").fill(`ADV-${run}`);
  await finance.getByRole("form").getByLabel("Amount (₹)").fill("900.00");
  await confirm(finance, "Record installment");
  await expect(finance.getByRole("status")).toContainText("waiting for a second person");
  const waiting = row(finance, "Payments awaiting confirmation", campaign.name);
  await waiting.getByRole("button", { name: "Confirm" }).click();
  await finance.getByRole("form").getByRole("button", { name: confirmTitle }).click();
  await expect(finance.getByRole("alert").filter({ hasText: "Someone else must approve" })).toBeVisible();
  expect(await funding()).toBe("UNFUNDED");

  // Neither an outsider nor another staff role can read or decide any of it.
  const request = await prisma.paymentRequest.findFirstOrThrow({ where: { campaignId: campaign.id } });
  const operations = await browser.newContext(), stranger = await browser.newContext();
  await loginStaff(operations, "OPERATIONS");
  const origin = process.env.OORO_PLATFORM_TEST_URL!;
  for (const [context, status] of [[operations, 403], [stranger, 401]] as const) {
    for (const path of ["summary", "payments", "refunds", "payout-methods", "compensation/assignments"]) expect((await context.request.get(`/api/admin/finance/${path}`)).status(), path).toBe(status);
    for (const path of [`payments/${request.id}/confirm`, `earnings/${request.id}/release`, `payouts/${request.id}/transition`]) {
      expect((await context.request.post(`/api/admin/finance/${path}`, { headers: { origin }, data: { to: "PROCESSING" } })).status(), path).toBe(status);
    }
  }
  const outsider = await stranger.newPage();
  await outsider.goto("/admin/finance");
  await expect(outsider).toHaveURL(/\/admin\/login/);
  expect(await funding()).toBe("UNFUNDED");

  // The same screens on a phone: nothing runs off the page, and a payment can be confirmed there.
  await checker.setViewportSize({ width: 375, height: 740 });
  await checker.goto("/admin/finance");
  for (const label of ["Overview", "Earnings", "Payouts", "Payout methods", "Compensation", "Advertisers", "Reconciliation", "History"]) {
    await section(checker, label);
    await expect(checker.getByText("Loading…")).toHaveCount(0);
    expect(await checker.evaluate(() => document.documentElement.scrollWidth - window.innerWidth), `${label} is wider than the phone`).toBeLessThanOrEqual(0);
    await checker.screenshot({ path: `test-results/acceptance/mobile-${label.replace(" ", "-")}.png`, fullPage: true });
  }
  await section(checker, "Advertisers");
  await row(checker, "Payments awaiting confirmation", campaign.name).getByRole("button", { name: "Confirm" }).click();
  await confirm(checker, confirmTitle);
  expect(await funding()).toBe("PAID");
});
