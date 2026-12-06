import { test, expect } from "@playwright/test";

test("redesigned homepage preserves the existing footer information and destinations", async ({ page }) => {
  await page.goto("/");
  const footer = page.getByRole("contentinfo", { name: "Site footer" });
  await expect(footer).toContainText("Digital advertising inside everyday auto journeys. Built in Bengaluru for businesses ready to show up in the real world.");
  await expect(footer).toContainText("Bengaluru, Karnataka · India");
  const links = [
    ["For brands", "/for-brands"], ["For agencies", "/for-agencies"],
    ["Digital advertising in Bengaluru", "/digital-advertising-bengaluru"], ["Bengaluru coverage", "/coverage"],
    ["How it works", "/how-it-works"], ["Methodology", "/methodology"],
    ["Advertising guides", "/guides"], ["Field journal", "/field-journal"],
    ["Privacy Policy", "/privacy"], ["Terms of Use", "/terms"], ["Contact", "/contact"], ["Sign in", "/login"],
    ["About OORO", "/about"], ["Careers — 2 internships", "/careers"], ["Campaign enquiries", "/advertise"],
  ];
  for (const [name, href] of links) await expect(footer.getByRole("link", { name, exact: true })).toHaveAttribute("href", href);
  await expect(footer.locator('img[src*="ooro-mark.svg"]')).toBeVisible();
});

test("shared font fallback and honest campaign disclosures remain intact", async ({ page }) => {
  await page.goto("/");
  const fallback = await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--font-sans"));
  expect(fallback).toContain("-apple-system"); expect(fallback).toContain("Arial");
  await expect(page.locator("#network")).toContainText("ILLUSTRATIVE / DEMO");
  await expect(page.locator("#network")).toContainText("not live fleet positions");
  await expect(page.locator(".orbit-load-more")).toContainText("not live feeds");
  await expect(page.locator(".orbit-estimator")).toContainText("not a price or reach forecast");
});
