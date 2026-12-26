import { test, expect, type Page } from "@playwright/test";
import { completeAdminMfa } from "../e2e/admin-mfa";
import { createStaff, password, prisma } from "./fixtures";

async function signIn(page: Page, email: string) {
  await prisma.adminLoginAttempt.deleteMany();
  await page.goto("/admin/login");
  await page.getByLabel("Admin email").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await completeAdminMfa(page, email);
  await expect(page).toHaveURL(/\/admin$/);
}

async function act(page: Page, email: string, action: string) {
  await page.getByRole("list", { name: "Accounts" }).getByRole("listitem").filter({ hasText: email }).getByRole("button", { name: /^Actions for/ }).click();
  await page.getByRole("button", { name: action, exact: true }).click();
  return page.getByRole("dialog");
}

async function search(page: Page, text: string) {
  await page.getByLabel("Search accounts").fill(text);
  await page.getByRole("search").filter({ has: page.getByLabel("Search accounts") }).getByRole("button", { name: "Search", exact: true }).click();
}

test("the owner manages an account end to end", async ({ page }) => {
  const ownerId = process.env.OORO_PRIMARY_OWNER_USER_ID;
  expect(ownerId, "OORO_PRIMARY_OWNER_USER_ID").toBeTruthy();
  const owner = await createStaff("SUPER_ADMIN", ownerId);
  const holder = await createStaff("SUPPORT");
  const target = await createStaff("OPERATIONS");
  await signIn(page, owner.email!);
  await page.goto("/admin/users");
  await search(page, target.email!);

  let dialog = await act(page, target.email!, "View account details");
  await expect(dialog.getByText("Active sessions")).toBeVisible();
  await dialog.getByRole("button", { name: "Close" }).click();

  dialog = await act(page, target.email!, "Edit account");
  await dialog.getByLabel("Full name").fill("Edited In Browser");
  await dialog.getByLabel("Email address").fill(holder.email!);
  await dialog.getByLabel("Mobile number").fill("9812345670");
  await dialog.getByLabel("Reason (recorded in the audit log)").fill("Browser acceptance");
  await dialog.getByRole("button", { name: "Save changes" }).click();
  await expect(dialog.getByText("Already used by")).toBeVisible();
  await dialog.getByLabel("Email address").fill(target.email!);
  await dialog.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByRole("status")).toContainText("Changes saved");

  for (const [action, submit, status] of [["Deactivate account", "Deactivate account", "DEACTIVATED"], ["Restore account", "Restore account", "ACTIVE"], ["Delete account", "Delete account", "DELETED"]] as const) {
    dialog = await act(page, target.email!, action);
    await dialog.getByLabel(/Reason/).fill("Browser acceptance");
    await dialog.getByRole("button", { name: submit, exact: true }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect.poll(async () => (await prisma.user.findUniqueOrThrow({ where: { id: target.id } })).accountStatus).toBe(status);
  }

  dialog = await act(page, target.email!, "Delete permanently");
  await dialog.getByLabel(/to confirm/).fill(target.email!);
  await dialog.getByLabel(/Reason/).fill("Browser acceptance");
  await dialog.getByRole("button", { name: "Delete permanently" }).click();
  await expect.poll(() => prisma.user.count({ where: { id: target.id } })).toBe(0);

  await page.setViewportSize({ width: 390, height: 844 });
  await search(page, owner.email!);
  await page.getByRole("button", { name: /^Actions for/ }).click();
  const edit = page.getByRole("button", { name: "Edit account" });
  await expect(edit).toBeInViewport({ ratio: 1 });
  await expect(page.getByRole("button", { name: "Delete account" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Deactivate account" })).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.screenshot({ path: "test-results/owner-accounts-mobile.png" });
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.screenshot({ path: "test-results/owner-accounts-desktop.png" });
});

test("another Super Admin sees no account controls and is refused by the API", async ({ page }) => {
  const other = await createStaff("SUPER_ADMIN");
  const target = await createStaff("SUPPORT");
  await signIn(page, other.email!);
  await page.goto("/admin/users");
  await expect(page.getByRole("list", { name: "Accounts" })).toContainText(target.email!);
  await expect(page.getByRole("button", { name: /^Actions for/ })).toHaveCount(0);
  const origin = new URL(page.url()).origin;
  const base = `/api/admin/users/${target.id}`;
  expect((await page.request.get(base)).status()).toBe(403);
  expect((await page.request.head(base)).status()).toBe(403);
  for (const [method, url] of [["PATCH", base], ["DELETE", base], ["POST", `${base}/deactivate`], ["POST", `${base}/revoke-sessions`], ["POST", `${base}/mfa-reset`]] as const) {
    const response = await page.request.fetch(url, { method, headers: { origin }, data: { reason: "Bypass attempt" } });
    expect(response.status(), `${method} ${url}: ${await response.text()}`).toBe(403);
  }
  expect((await page.request.put(base, { headers: { origin }, data: {} })).status()).toBe(405);
});
