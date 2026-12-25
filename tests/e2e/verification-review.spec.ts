import path from "node:path";
import { build } from "esbuild";
import { expect, test } from "@playwright/test";
import { verificationStatuses, type VerificationStatus } from "../../lib/verification-status";

const origin = "http://verification-review.test";
let bundle: string;
test.beforeAll(async () => {
  // Bundle the actual component. This intercepted browser fixture creates no app route or auth bypass.
  const result = await build({ stdin: { contents: `import {createRoot} from "react-dom/client"; import {VerificationQueue} from "./components/admin/verification-queue"; createRoot(document.getElementById("root")).render(<VerificationQueue canReview={!new URLSearchParams(location.search).has("readonly")}/>);`, resolveDir: path.resolve("."), loader: "tsx" }, bundle: true, write: false, loader: { ".css": "empty" }, platform: "browser", format: "iife", jsx: "automatic", define: { "process.env.NODE_ENV": '"test"' } });
  bundle = result.outputFiles[0].text;
});
test.beforeEach(async ({ page }) => {
  await page.route(`${origin}/**`, async route => {
    if (new URL(route.request().url()).pathname.startsWith("/api/")) throw new Error("Each test must supply its own API response");
    await route.fulfill({ contentType: "text/html", body: `<!doctype html><html lang="en"><head><title>Verification regression fixture</title></head><body><div id="root"></div><script>${bundle.replaceAll("</script", "<\\/script")}</script></body></html>` });
  });
});

function record(status: VerificationStatus) {
  return { id: "review-fixture", status, requestedAt: "2026-01-01T00:00:00Z", metadata: {}, organization: { name: "Review fixture organization", type: "BRAND" } };
}

for (const status of verificationStatuses) {
  test(`${status} actions follow the saved application status`, async ({ page }) => {
    await page.route(`${origin}/api/admin/verifications`, route => route.fulfill({ json: { data: [record(status)] } }));
    await page.goto(origin);
    await expect(page.getByText("Review fixture organization", { exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Approve", exact: true })).toHaveCount(status === "VERIFIED" ? 0 : 1);
    if (status === "VERIFIED") await expect(page.locator(".vq-status").filter({ hasText: /^Verified$/ })).toBeVisible();
    // The existing API permits these reasoned decisions, including reconsideration.
    await expect(page.getByRole("button", { name: "Request information", exact: true })).toBeEnabled();
    await expect(page.getByRole("button", { name: "Reject", exact: true })).toBeEnabled();
  });
}

test("approval disables repeats and uses the saved response immediately, including after navigation", async ({ page }) => {
  let status: VerificationStatus = "PENDING_REVIEW";
  let writes = 0;
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  await page.route(`${origin}/api/admin/verifications`, async route => {
    if (route.request().method() === "GET") return route.fulfill({ json: { data: [record(status)] } });
    writes++;
    expect(route.request().postDataJSON()).toEqual({ id: "review-fixture", status: "VERIFIED" });
    await gate;
    status = "VERIFIED";
    // Actual PATCH returns a request row without the GET-only organization relation.
    return route.fulfill({ json: { data: { id: "review-fixture", status } } });
  });
  await page.goto(origin);
  const approve = page.getByRole("button", { name: "Approve", exact: true });
  await approve.click();
  const approving = page.getByRole("button", { name: "Approving…", exact: true });
  await expect(approving).toBeDisabled();
  await approving.evaluate(button => { (button as HTMLButtonElement).click(); (button as HTMLButtonElement).click(); });
  await expect(page.getByRole("button", { name: "Request information", exact: true })).toBeDisabled();
  await expect(page.getByRole("button", { name: "Reject", exact: true })).toBeDisabled();
  expect(writes).toBe(1);
  release();
  await expect(page.locator(".vq-status").filter({ hasText: /^Verified$/ })).toBeVisible();
  await expect(approve).toHaveCount(0);
  await expect(page.getByText("Review fixture organization", { exact: true })).toBeVisible();
  await page.reload();
  await expect(page.locator(".vq-status").filter({ hasText: /^Verified$/ })).toBeVisible();
  await expect(approve).toHaveCount(0);
  await page.goto(`${origin}/?return=1`);
  await expect(page.locator(".vq-status").filter({ hasText: /^Verified$/ })).toBeVisible();
  await expect(approve).toHaveCount(0);
  expect(writes).toBe(1);
});

test("uses the authoritative response rather than optimistically assuming verification", async ({ page }) => {
  let saved: VerificationStatus="PENDING_REVIEW";
  await page.route(`${origin}/api/admin/verifications`, route => { if(route.request().method()!=="GET")saved="REJECTED";return route.fulfill({json:{data:route.request().method()==="GET"?[record(saved)]:{id:"review-fixture",status:saved}}}); });
  await page.goto(origin);
  await page.getByRole("button", { name: "Approve", exact: true }).click();
  await expect(page.locator(".vq-status").filter({ hasText: /^Rejected$/ })).toBeVisible();
  await expect(page.locator(".vq-status").filter({ hasText: /^Verified$/ })).toHaveCount(0);
});

for (const failure of ["server", "network", "invalid-response"] as const) {
  test(`${failure} approval failure retains the confirmed status and offers recovery`, async ({ page }) => {
    await page.route(`${origin}/api/admin/verifications`, route => {
      if (route.request().method() === "GET") return route.fulfill({ json: { data: [record("PENDING_REVIEW")] } });
      if (failure === "network") return route.abort();
      return route.fulfill(failure === "server" ? { status: 503, json: { error: { message: "Review service is unavailable" } } } : { status: 200, json: { data: null } });
    });
    await page.goto(origin);
    await page.getByRole("button", { name: "Approve", exact: true }).click();
    await expect(page.getByRole("alert")).toBeVisible();
    await expect(page.locator(".vq-status").filter({ hasText: /^Pending review$/ })).toBeVisible();
    await expect(page.locator(".vq-status").filter({ hasText: /^Verified$/ })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Approve", exact: true })).toBeEnabled();
    await page.getByRole("button", { name: "Refresh applications", exact: true }).click();
    await expect(page.getByRole("alert")).toHaveCount(0);
  });
}

test("loading and failed queue reads are not presented as empty or verified", async ({ page }) => {
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  let fail = true;
  await page.route(`${origin}/api/admin/verifications`, async route => {
    await gate;
    return route.fulfill(fail ? { status: 503, json: { error: { message: "Queue unavailable" } } } : { json: { data: [record("VERIFIED")] } });
  });
  await page.goto(origin);
  await expect(page.getByRole("status").filter({hasText:"Loading verification requests…"})).toHaveText("Loading verification requests…");
  await expect(page.getByText("No verification requests.", { exact: true })).toHaveCount(0);
  release();
  await expect(page.getByRole("alert")).toContainText("Queue unavailable");
  await expect(page.getByText("No verification requests.", { exact: true })).toHaveCount(0);
  fail = false;
  await page.getByRole("button", { name: "Refresh applications", exact: true }).click();
  await expect(page.locator(".vq-status").filter({ hasText: /^Verified$/ })).toBeVisible();
});

test("read-only review access exposes no write actions", async ({ page }) => {
  await page.route(`${origin}/api/admin/verifications`, route => route.fulfill({ json: { data: [record("PENDING_REVIEW")] } }));
  await page.goto(`${origin}/?readonly=1`);
  await expect(page.locator(".vq-status").filter({ hasText: /^Pending review$/ })).toBeVisible();
  await expect(page.getByRole("button", { name: /^(Approve|Request information|Reject)$/ })).toHaveCount(0);
});

test("refresh reconciles an approval whose response was lost after the server saved", async ({ page }) => {
  let status: VerificationStatus = "PENDING_REVIEW";
  await page.route(`${origin}/api/admin/verifications`, route => {
    if (route.request().method() === "GET") return route.fulfill({ json: { data: [record(status)] } });
    status = "VERIFIED";
    return route.abort();
  });
  await page.goto(origin);
  await page.getByRole("button", { name: "Approve", exact: true }).click();
  await expect(page.getByRole("alert")).toBeVisible();
  await expect(page.locator(".vq-status").filter({ hasText: /^Pending review$/ })).toBeVisible();
  await page.getByRole("button", { name: "Refresh applications", exact: true }).click();
  await expect(page.locator(".vq-status").filter({ hasText: /^Verified$/ })).toBeVisible();
  await expect(page.getByRole("button", { name: "Approve", exact: true })).toHaveCount(0);
});

test("an invalid queue response is an actionable failure, not an empty queue", async ({ page }) => {
  await page.route(`${origin}/api/admin/verifications`, route => route.fulfill({ json: { data: null } }));
  await page.goto(origin);
  await expect(page.getByRole("alert")).toContainText("The server did not return the verification queue.");
  await expect(page.getByText("No verification requests.", { exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Refresh applications", exact: true })).toBeEnabled();
});

test("information requests and rejections retain the existing required reason", async ({ page }) => {
  const writes: unknown[] = [];let saved:VerificationStatus="VERIFIED";
  await page.route(`${origin}/api/admin/verifications`, route => {
    if (route.request().method() === "GET") return route.fulfill({ json: { data: [record(saved)] } });
    const input = route.request().postDataJSON(); writes.push(input);saved=input.status;
    return route.fulfill({ json: { data: { id: "review-fixture", status: input.status } } });
  });
  await page.goto(origin);
  await page.getByRole("button", { name: "Reject", exact: true }).click();
  await expect(page.getByRole("button",{name:"Confirm rejection",exact:true})).toBeDisabled();
  expect(writes).toHaveLength(0);await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Request information", exact: true }).click();
  await page.getByLabel("Reason or requested information").fill("Please provide the missing document.");
  await page.getByRole("button",{name:"Send information request",exact:true}).click();
  await expect(page.locator(".vq-status").filter({ hasText: /^Needs information$/ })).toBeVisible();
  expect(writes).toEqual([{ id: "review-fixture", status: "NEEDS_INFORMATION", notes: "Please provide the missing document." }]);
});

test("closing verification details with Escape restores focus to its opener", async ({ page }) => {
  await page.route(`${origin}/api/admin/verifications`, route => route.fulfill({ json: { data: [record("PENDING_REVIEW")] } }));
  await page.goto(origin);
  const opener = page.getByRole("button", { name: "Application details", exact: true });
  await opener.click();
  await expect(page.getByRole("dialog", { name: "Application details" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toBeHidden();
  await expect(opener).toBeFocused();
});
