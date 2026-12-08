import { expect, test } from "@playwright/test";

test("auto creative controls accept a grid on each placement", async ({ page }) => {
  test.setTimeout(120000);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/studio");
  await page.getByRole("button", { name: "Open interactive 3D" }).click();
  await expect(page.locator(".studio-viewport")).toHaveAttribute("data-state", "ready", { timeout: 30000 });
  const grid = Buffer.from(await page.evaluate(() => {
    const canvas = document.createElement("canvas"); canvas.width = 512; canvas.height = 256;
    const ctx = canvas.getContext("2d")!; ctx.fillStyle = "white"; ctx.fillRect(0, 0, 512, 256); ctx.strokeStyle = "black"; ctx.lineWidth = 4;
    for (let x = 0; x <= 512; x += 64) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, 256); ctx.stroke(); }
    for (let y = 0; y <= 256; y += 64) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(512, y); ctx.stroke(); }
    ctx.fillStyle = "red"; ctx.font = "bold 32px sans-serif"; ctx.fillText("TOP LEFT", 12, 40);
    return canvas.toDataURL("image/png").split(",")[1];
  }), "base64");
  for (const [value, label] of [["screen", "Passenger screen"], ["rear", "Rear panel"], ["roof", "Roof branding"], ["side", "Side panels"]]) {
    await page.getByLabel("Ad surface", { exact: true }).selectOption(value);
    await page.getByLabel("Upload placement creative").setInputFiles({ name: `${value}-grid.png`, mimeType: "image/png", buffer: grid });
    await expect(page.locator(".studio-controls section:nth-of-type(2) .studio-filename")).toHaveText(`${value}-grid.png`);
    await page.getByLabel("Scale", { exact: true }).fill("1.2");
    await page.getByLabel("Horizontal offset", { exact: true }).fill("0.1");
    await page.getByLabel("Vertical offset", { exact: true }).fill("0.1");
    await page.waitForTimeout(1200);
    await page.locator(".studio-viewport").screenshot({ path: `tmp/bajaj-${value}.png` });
    await expect(page.getByRole("button", { name: label, exact: true })).toHaveAttribute("aria-pressed", "true");
  }
  await expect(page.locator(".studio-error")).toBeEmpty();
});
