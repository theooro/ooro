import { test, expect } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { applications, id, loginStaff, origin, registerAccount } from "./fixtures";

test("real verification queue, detail and reason dialogs work across all target widths", async ({ page, browser, context }) => {
  const applicant = await browser.newContext();
  await registerAccount(applicant, "BRAND");
  const name = "Synthetic visual review " + id().slice(0, 8);
  expect((await applicant.request.post(origin + "/api/onboarding/brand", { headers: { origin }, data: { ...applications.BRAND, companyName: name } })).status()).toBe(201);
  await loginStaff(context);
  for (const width of [360, 390, 412, 430, 768, 1024, 1280, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/admin/verifications");
    await page.getByLabel("Search applications").fill(name);
    const card = page.getByRole("article", { name });
    await expect(card).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    expect((await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa"]).analyze()).violations).toEqual([]);
    await page.screenshot({ path: `/home/varneeth/Documents/ooro-platform-evidence-20261224/screenshots/verification-${width}.png`, fullPage: true });
    const detail = card.getByRole("button", { name: /details/i });
    await detail.click();
    await expect(page.getByRole("dialog")).toBeVisible();
    expect((await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa"]).analyze()).violations).toEqual([]);
    await page.keyboard.press("Escape"); await expect(detail).toBeFocused();
    const reason = card.getByRole("button", { name: /request information/i });
    await reason.click(); await expect(page.getByRole("dialog")).toBeVisible();
    expect((await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa"]).analyze()).violations).toEqual([]);
    await page.keyboard.press("Escape"); await expect(reason).toBeFocused();
  }
  await applicant.close();
});
