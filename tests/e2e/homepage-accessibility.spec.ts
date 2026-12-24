import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

for (const width of [412, 1440]) {
  test(`homepage WCAG A/AA scan at ${width}px`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 900 });
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto("/");
    const result = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
    const findings = result.violations.map(({ id, nodes }) => ({ id, targets: nodes.flatMap(node => node.target) }));
    await testInfo.attach("axe findings", { body: JSON.stringify(findings, null, 2), contentType: "application/json" });
    expect(findings).toEqual([]);
  });
}
