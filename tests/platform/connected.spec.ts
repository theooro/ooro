import { test, expect, type Page } from "@playwright/test";
import { applications, id, loginStaff, origin, password, prisma } from "./fixtures";
const choices: Record<string, string> = { BRAND: "I work for a brand", BUSINESS: "I run a local business", AGENCY: "I manage ads for clients", NETWORK: "I own vehicles", EXPLORER: "I am here to explore" };
async function signup(page: Page, kind: string) {
  const email = "journey-" + id() + "@example.test";
  await page.goto("/signup?type=" + kind);
  await page.getByRole("button", { name: new RegExp(choices[kind]) }).click();
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  await page.getByLabel("Your name", { exact: true }).fill("Synthetic " + kind + " contact");
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  await page.getByLabel("Email", { exact: true }).fill(email); await page.getByLabel("Phone", { exact: true }).fill("9876543210");
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Create account", exact: true }).click();
  await expect(page).toHaveURL(new RegExp("/onboarding/" + kind.toLowerCase()));
  return email;
}
async function onboard(page: Page, kind: string, uniqueName: string) {
  for (let step = 0; step < 6; step++) {
    const submit = page.getByRole("button", { name: kind === "EXPLORER" ? "Finish setup" : "Send for review", exact: true });
    if (await submit.count()) { await submit.click(); return; }
    for (const input of await page.locator("form input:not([type=checkbox])").all()) {
      const key = (await input.getAttribute("name"))!;
      const type = await input.getAttribute("type");
      const value = ["companyName", "agencyName", "businessName", "name"].includes(key) ? uniqueName : key === "website" ? "https://example.test" : type === "email" ? "contact@example.test" : key === "phone" ? "9876543210" : type === "number" ? "2" : String(applications[kind][key] || "Synthetic test details");
      await input.fill(value);
    }
    const checkbox = page.locator("form input[type=checkbox]").first(); if (await checkbox.count()) await checkbox.check();
    await page.getByRole("button", { name: "Continue", exact: true }).click();
  }
  throw new Error("Onboarding did not reach its review step.");
}
for (const kind of ["BRAND", "BUSINESS", "AGENCY", "NETWORK", "EXPLORER"]) {
  test("connected " + kind + " journey uses real signup, onboarding, review and dashboard routes", async ({ page, browser }) => {
    const email = await signup(page, kind); const uniqueName = "Synthetic " + kind + " " + id().slice(0, 8);
    await onboard(page, kind, uniqueName);
    if (kind === "EXPLORER") {
      await expect(page.getByRole("heading", { name: "Your account is ready." })).toBeVisible();
      await page.getByRole("link", { name: "Open your Explorer workspace" }).click();
      await expect(page).toHaveURL(/\/dashboard$/);
      await expect(page.getByRole("link", { name: /Plan campaign/i })).toHaveCount(0);
      return;
    }
    await expect(page).toHaveURL(origin + (kind === "NETWORK" ? "/network/status" : kind === "AGENCY" ? "/agency" : "/verification"));
    const account = await prisma.webAccount.findUniqueOrThrow({ where: { email } });
    const member = await prisma.organizationMember.findFirstOrThrow({ where: { userId: account.id }, include: { organization: { include: { verificationRequests: true } } } });
    const adminContext = await browser.newContext(); await loginStaff(adminContext);
    const adminPage = await adminContext.newPage(); await adminPage.goto(origin + "/admin/verifications");
    await adminPage.getByLabel("Search applications").fill(uniqueName);
    const primary = adminPage.getByRole("article", { name: uniqueName }).filter({ hasText: kind === "NETWORK" ? "Network application" : kind + " application" });
    await primary.getByRole("button", { name: "Approve", exact: true }).click();
    await expect(primary.locator(".vq-status")).toHaveText("Verified");
    expect((await prisma.verificationRequest.findUniqueOrThrow({ where: { id: member.organization.verificationRequests[0].id } })).status).toBe("VERIFIED");
    if (kind === "NETWORK") {
      await page.goto("/welcome"); await expect(page).toHaveURL(/\/network\/status$/);
      const fleetCard = adminPage.getByRole("article", { name: uniqueName }).filter({ hasText: "Fleet access eligibility" });
      await fleetCard.getByRole("button", { name: "Approve", exact: true }).click(); await expect(fleetCard.locator(".vq-status")).toHaveText("Verified");
      await page.goto("/welcome"); await expect(page).toHaveURL(/\/fleet$/);
      await expect(page.getByText("Ad activity is not available yet.", { exact: true }).first()).toBeVisible();
    } else {
      await page.goto("/welcome"); await expect(page).toHaveURL(origin + (kind === "AGENCY" ? "/agency" : "/dashboard"));
    }
    await adminContext.close();
  });
}
