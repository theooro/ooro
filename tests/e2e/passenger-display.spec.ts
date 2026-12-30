import { test, expect } from "@playwright/test";

test("campaign stays inside the mounted passenger display", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  const picker = page.getByRole("button", { name: /^Theme:/ });
  await picker.click();
  await page.getByRole("radio", { name: "Afterburn" }).click();
  await expect(page.locator(".vehicle-window .angle0 canvas")).toHaveCount(0);
  await page.locator(".ad-proof").click();
  await expect(page.locator(".vehicle-window .angle1 .passenger-still canvas")).toBeVisible();
  const campaign = page.locator(".lab select").first();
  await campaign.selectOption({ index: 1 });
  const selected = await campaign.inputValue();
  await picker.click();
  await page.getByRole("radio", { name: "Supernova" }).click();
  await expect(campaign).toHaveValue(selected);
  await expect(page.locator(".vehicle-window .angle1")).toBeVisible();
  await expect(page.locator("canvas.showroom")).toHaveCount(0);
  await page.locator(".view-row button").nth(3).click();
  await expect(page.locator(".vehicle-window .cabin-detail canvas")).toBeVisible();
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "creative");
});
