import { test, expect } from "@playwright/test";
import { PrismaClient } from "@prisma/client";
import { randomUUID } from "node:crypto";
const enabled = process.env.OORO_HIRING_TESTS === "true" && /@127\.0\.0\.1:55445\/ooro_hiring_test(?:\?|$)/.test(process.env.DATABASE_URL ?? "");
test.skip(!enabled, "Requires disposable hiring test database");
for (const width of [390, 1440]) test(`unpublished roles remain private at ${width}px`, async ({ page }) => {
 const db = new PrismaClient(), slug = `draft-${randomUUID()}`;
 const job = await db.hiringJob.create({ data: { slug, title: "Synthetic hidden role", description: "Private draft", requirements: "Synthetic", location: "Synthetic", employmentType: "Synthetic" } });
 try {
  await page.setViewportSize({ width, height: 844 });
  await page.route("**/*", route => ["127.0.0.1", "localhost"].includes(new URL(route.request().url()).hostname) ? route.continue() : route.abort());
  await page.goto("/careers");
  await expect(page.getByRole("heading", { name: "Open roles" })).toBeVisible();
  await expect(page.getByText("Synthetic hidden role")).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.goto(`/careers/${slug}`);
  await expect(page.getByText("Synthetic hidden role")).toHaveCount(0);
  await expect(page.getByText("ERROR 404 / NO ROUTE FOUND")).toBeVisible();
 } finally { await db.hiringJob.delete({ where: { id: job.id } }); await db.$disconnect(); }
});
