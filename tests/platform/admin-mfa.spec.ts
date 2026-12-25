import { test, expect } from "@playwright/test";
import { completeAdminMfa, nextAdminCode } from "../e2e/admin-mfa";
import { createStaff, password, prisma } from "./fixtures";

test("an administrator enrols at sign-in and confirms again before a sensitive action", async ({ page }) => {
  await prisma.adminLoginAttempt.deleteMany();
  const admin = await createStaff("SUPER_ADMIN");
  const other = await createStaff("SUPPORT");
  await page.goto("/admin/login");
  await page.getByLabel("Admin email").fill(admin.email!);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByLabel("Enrolment code")).toBeVisible();
  await expect(page.getByAltText("Authenticator setup QR code")).toHaveCount(0);
  expect((await page.context().cookies()).some((cookie) => cookie.name === "ooro_session")).toBe(false);
  await completeAdminMfa(page, admin.email!);
  await expect(page).toHaveURL(/\/admin$/);

  await prisma.session.updateMany({ where: { userId: admin.id }, data: { mfaVerifiedAt: new Date(Date.now() - 11 * 60_000) } });
  await page.goto("/admin/users");
  page.on("dialog", (dialog) => void dialog.accept());
  await page.getByRole("row").filter({ hasText: other.email! }).getByRole("button", { name: "Revoke sessions" }).click();
  const prompt = page.getByRole("dialog", { name: "Confirm it is you" });
  await expect(prompt).toBeVisible();
  await prompt.getByLabel("Code from your authenticator app").fill(nextAdminCode(admin.email!));
  await prompt.getByRole("button", { name: "Verify" }).click();
  await expect(prompt).toBeHidden();
  await expect.poll(() => prisma.auditLog.count({ where: { actorId: admin.id, action: "ADMIN_MFA_STEP_UP" } })).toBe(1);
  await expect.poll(async () => (await prisma.session.findFirstOrThrow({ where: { userId: admin.id, revokedAt: null } })).mfaVerifiedAt!.getTime()).toBeGreaterThan(Date.now() - 60_000);
});
