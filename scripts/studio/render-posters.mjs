import { chromium } from "@playwright/test";
import { createRequire } from "node:module";
import { access, mkdir, readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";

const require = createRequire(import.meta.url);
const nextRequire = createRequire(require.resolve("next/package.json"));
const sharp = nextRequire("sharp");
const baseURL = process.env.STUDIO_RENDER_URL ?? "http://127.0.0.1:3141";
const output = resolve("public/studio/posters");

// Fail before launching anything. Never generate a "production" poster from fallback geometry.
for (const vehicle of ["auto", "cab"]) {
  const path = resolve(`public/models/${vehicle}.glb`);
  await access(path);
  const bytes = await readFile(path);
  if (bytes.length < 12 || bytes.readUInt32LE(0) !== 0x46546c67 || bytes.readUInt32LE(4) !== 2) throw new Error(`Invalid GLB: ${path}`);
}

const browser = await chromium.launch({ headless: true });
try {
  const rendered = [];
  for (const vehicle of ["auto", "cab"]) for (const lighting of ["day", "night"]) {
    const page = await browser.newPage({ viewport: { width: 2000, height: 1300 }, deviceScaleFactor: 1, reducedMotion: "reduce" });
    await page.goto(`${baseURL}/studio`, { waitUntil: "networkidle" });
    await page.getByRole("button", { name: vehicle === "auto" ? "Auto-rickshaw" : "City cab", exact: true }).click();
    await page.getByText("Use a production vehicle model", { exact: true }).click();
    await page.getByLabel("Production vehicle GLB").setInputFiles(resolve(`public/models/${vehicle}.glb`));
    await page.getByRole("button", { name: "Open interactive 3D" }).click();
    await page.locator('.studio-viewport[data-model-state="ready"]').waitFor({ timeout: 60000 });
    await page.getByLabel("Lighting", { exact: true }).selectOption(lighting);
    await page.getByRole("button", { name: "Overview", exact: true }).click();
    await page.addStyleTag({ content: ".studio-workspace{grid-template-columns:1600px 320px!important}.studio-viewport{width:1600px!important;height:900px!important}" });
    await page.locator(".studio-viewport").scrollIntoViewIfNeeded();
    await page.waitForLoadState("networkidle");
    // Let ResizeObserver, the one-shot environment and contact-shadow captures settle.
    await page.waitForTimeout(800);
    const error = await page.locator(".studio-error").textContent();
    if (error?.trim()) throw new Error(`${vehicle}/${lighting}: ${error}`);
    await page.getByLabel("Transparent PNG").check();
    const pending = page.waitForEvent("download");
    await page.getByRole("button", { name: "Save PNG", exact: true }).click();
    const download = await pending;
    const temporary = await download.path();
    if (!temporary) throw new Error("PNG capture produced no local file.");
    const png = await sharp(temporary).resize(1600, 900, { fit: "fill" }).png().toBuffer();
    const metadata = await sharp(png).metadata();
    if (!metadata.hasAlpha || metadata.width !== 1600 || metadata.height !== 900) throw new Error("Poster failed dimensions/alpha validation.");
    rendered.push({ name: `${vehicle}-${lighting}.png`, png });
    await page.close();
  }
  // Publish only a complete, verified set, after all real-model renders have succeeded.
  await mkdir(output, { recursive: true });
  for (const { name, png } of rendered) await writeFile(resolve(output, name), png);
  process.stdout.write(`Rendered ${rendered.length} real-model posters to ${output}. Rebuild Next.js to discover them.\n`);
} finally { await browser.close(); }
