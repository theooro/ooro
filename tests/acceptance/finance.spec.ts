import { test, expect, type Page } from "@playwright/test";
import { id, loginStaff, prisma } from "../platform/fixtures";
import { sealPayoutValue } from "../../apps/api/src/domain/payout-data";

test("pay is agreed, earned, verified, released and paid from the Finance workspace", async ({ browser }) => {
  const run = id().slice(0, 8);
  const name = `Driver ${run}`, planName = `Plan ${run}`;
  const driver = await prisma.driver.create({ data: { user: { create: { name, phone: `finance-${run}`, role: "DRIVER" } } } });
  await prisma.dutySession.create({ data: { driverId: driver.id, status: "ENDED", startedAt: new Date(Date.now() - 2 * 3_600_000), endedAt: new Date(Date.now() - 60_000) } });
  const method = await prisma.payoutMethod.create({ data: { driverId: driver.id, type: "UPI", maskedValue: "d***@synthetic", secretRef: sealPayoutValue(`driver.${run}@synthetic`)! } });

  const open = async (role: string, userId?: string) => { const context = await browser.newContext(); await loginStaff(context, role, userId); const page = await context.newPage(); await page.goto("/admin/finance"); return page; };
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
  await section(finance, "Payouts");
  await payout.getByRole("button", { name: "Record payment" }).click();
  await finance.getByRole("form").getByLabel("Bank or UPI reference").fill(`UTR-${run}`);
  await expect(payout).toContainText("processing");
  await confirm(finance, "Record payment");
  await expect(payout).toContainText("completed");

  await section(finance, "Reconciliation");
  await finance.getByLabel("Search by name or phone").fill(name);
  await row(finance, "Drivers to reconcile", name).getByRole("button", { name: "Reconcile" }).click();
  await expect(finance.getByRole("status")).toContainText("paid ₹250.00, available ₹0.00. Balanced.");
  await section(finance, "History");
  await expect(finance.getByRole("table", { name: "Financial audit history" })).toContainText("payout method verified", { ignoreCase: true });
  await section(finance, "Overview");
  await expect(finance.getByRole("button", { name: /Total driver earnings/ })).toBeVisible();

  const operations = await browser.newContext();
  await loginStaff(operations, "OPERATIONS");
  expect((await operations.request.get("/api/admin/finance/summary")).status()).toBe(403);
});
