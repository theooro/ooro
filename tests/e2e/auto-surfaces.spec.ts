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
    // Exercise the native keyboard contract once per surface. PageUp on a
    // range advances ten percent of its span, so this lands on .75 from .5.
    const scale = page.getByLabel("Scale", { exact: true });
    await scale.scrollIntoViewIfNeeded();
    await scale.focus();
    await page.keyboard.press("Home");
    await page.keyboard.press("PageUp");
    await expect(scale).toHaveValue("0.75");
    for (const label of ["Horizontal offset", "Vertical offset"]) {
      const offset = page.getByLabel(label, { exact: true });
      await offset.focus();
      await page.keyboard.press("Home");
      await page.keyboard.press("ArrowRight");
      await expect(offset).toHaveValue("-0.49");
    }
    await expect(page.locator(".studio-controls section:nth-of-type(2) .studio-slider output").nth(0)).toHaveText("0.75");
    await page.waitForTimeout(1200);
    await page.locator(".studio-viewport").screenshot({ path: `tmp/bajaj-${value}.png` });
    await expect(page.getByRole("button", { name: label, exact: true })).toHaveAttribute("aria-pressed", "true");
  }
  await expect(page.locator(".studio-error")).toBeEmpty();
});

test("cab placements accept image creatives across all surfaces and video on the passenger screen", async ({ page }) => {
  test.setTimeout(360000);
  await page.setViewportSize({ width: 1024, height: 768 });
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  page.on("console", message => { if (message.type() === "error") errors.push(message.text()); });
  await page.goto("/studio");
  await page.getByRole("button", { name: "City cab", exact: true }).click();
  await page.getByRole("button", { name: "Open interactive 3D" }).click();
  await expect(page.locator(".studio-viewport")).toHaveAttribute("data-state", "ready", { timeout: 30000 });

  const jpeg = Buffer.from(await page.evaluate(() => {
    const canvas = document.createElement("canvas"); canvas.width = 320; canvas.height = 180;
    const context = canvas.getContext("2d")!; context.fillStyle = "#f6f0df"; context.fillRect(0, 0, 320, 180);
    context.fillStyle = "#24312b"; context.fillRect(0, 0, 160, 180); context.fillStyle = "#f0c84a"; context.fillRect(160, 0, 160, 180);
    context.fillStyle = "#fff"; context.font = "bold 24px sans-serif"; context.fillText("OORO TEST", 22, 100);
    return canvas.toDataURL("image/jpeg", 0.92).split(",")[1];
  }), "base64");
  const png = Buffer.from(await page.evaluate(() => {
    const canvas = document.createElement("canvas"); canvas.width = 320; canvas.height = 180;
    const context = canvas.getContext("2d")!; context.fillStyle = "#f0c84a"; context.fillRect(0, 0, 320, 180);
    context.fillStyle = "#151515"; context.font = "bold 26px sans-serif"; context.fillText("PNG SCREEN TEST", 18, 100);
    return canvas.toDataURL("image/png").split(",")[1];
  }), "base64");

  for (const [surface, preset, asset] of [
    ["screen", "Passenger screen", { name: "cab-passenger.png", mimeType: "image/png", buffer: png }],
    ["rear", "Rear panel", { name: "cab-rear.jpg", mimeType: "image/jpeg", buffer: jpeg }],
    ["roof", "Roof branding", { name: "cab-roof.png", mimeType: "image/png", buffer: png }],
    ["side", "Side panels", { name: "cab-side.jpg", mimeType: "image/jpeg", buffer: jpeg }],
  ] as const) {
    await page.getByRole("button", { name: preset, exact: true }).click();
    await page.getByLabel("Ad surface", { exact: true }).selectOption(surface);
    await expect(page.getByLabel("Ad surface", { exact: true })).toHaveValue(surface);
    await page.getByLabel("Upload placement creative").setInputFiles(asset);
    await expect(page.locator(".studio-controls section:nth-of-type(2) .studio-filename").last()).toHaveText(asset.name);
    await expect(page.locator(".studio-error")).toBeEmpty();
    await page.waitForTimeout(400);
    await page.locator(".studio-viewport").screenshot({ path: `tmp/cab-${surface}-creative-qa.png`, animations: "disabled" });
  }

  await page.getByRole("button", { name: "Passenger screen", exact: true }).click();
  await page.getByLabel("Ad surface", { exact: true }).selectOption("screen");
  await page.getByRole("button", { name: "Field-film demo", exact: true }).click();
  await expect(page.getByRole("button", { name: "Pause creative", exact: true })).toBeEnabled();
  await page.waitForTimeout(700);
  await expect(page.locator(".studio-error")).toBeEmpty();
  expect(errors).toEqual([]);
});
