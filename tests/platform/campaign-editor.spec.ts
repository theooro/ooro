import { expect, test } from "@playwright/test";
import { loginStaff, origin } from "./fixtures";

test("retrying a partly failed upload sends only the files that did not arrive", async ({ browser }) => {
  const staff = await browser.newContext();
  await loginStaff(staff);
  const page = await staff.newPage();
  // Storage is not available to the test stack, so only the upload itself is stubbed.
  await page.route("**/api/admin/creative-storage/status", route => route.fulfill({ json: { data: { ready: true } } }));
  const sent: string[] = [];
  await page.route("**/api/admin/campaigns/*/creative", async route => {
    const name = /filename="([^"]+)"/.exec(route.request().postDataBuffer()!.toString("latin1"))![1];
    sent.push(name);
    if (name === "second.png" && sent.filter(item => item === name).length === 1) await route.fulfill({ status: 503, json: { error: { message: "Storage is busy" } } });
    else await route.fulfill({ status: 201, json: { data: {} } });
  });
  await page.goto(`${origin}/admin/campaigns/new`);
  await page.getByLabel("Campaign name").fill("Upload retry");
  await page.getByLabel("Start date").fill("2030-01-01");
  await page.getByLabel("End date").fill("2030-01-31");
  const png = Buffer.from("89504e470d0a1a0a", "hex");
  await page.locator('input[type="file"]').first().setInputFiles(["first.png", "second.png"].map(name => ({ name, mimeType: "image/png", buffer: png })));
  const save = page.getByRole("button", { name: "SAVE CAMPAIGN" });
  await save.click();
  await expect(page.getByText("Storage is busy")).toBeVisible();
  expect(sent).toEqual(["first.png", "second.png"]);
  await save.click();
  await expect.poll(() => sent.length).toBe(3);
  expect(sent[2]).toBe("second.png");
});
