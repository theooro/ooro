import { expect, type Page } from "@playwright/test";
import { totpCode } from "../../apps/api/src/domain/totp";

const accounts = new Map<string, { secret: string; step: number }>();

/** The next unused time step; the API accepts one step either side of now and refuses reuse. */
export function nextAdminCode(email: string, secret?: string) {
  const known = accounts.get(email);
  const step = Math.max(Math.floor(Date.now() / 30_000) - 1, (known?.step ?? 0) + 1);
  const value = secret ?? known!.secret;
  accounts.set(email, { secret: value, step });
  return totpCode(value, step);
}

/** Second sign-in step on /admin/login, enrolling the account the first time. */
export async function completeAdminMfa(page: Page, email: string) {
  const field = page.getByLabel(/Six-digit code/);
  await expect(field).toBeVisible();
  const enrolling = await page.getByAltText("Authenticator setup QR code").isVisible();
  const secret = enrolling ? (await page.locator("form p.font-mono").innerText()).trim() : undefined;
  await field.fill(nextAdminCode(email, secret));
  await page.getByRole("button", { name: "Verify", exact: true }).click();
  if (enrolling) await page.getByRole("button", { name: "I have saved them" }).click();
}
