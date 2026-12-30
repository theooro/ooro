import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { test, expect, type APIResponse, type BrowserContext } from "@playwright/test";
import { id, loginStaff, origin, prisma, registerAccount } from "../platform/fixtures";

const api = process.env.OORO_BACKEND_API_URL!;
const headers = { origin };
const day = (offset: number) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date(Date.now() + offset * 86_400_000));
const data = async <T = Record<string, string>>(response: APIResponse, status = 200): Promise<T> => {
  expect(response.status(), `${response.url()} ${await response.text()}`).toBe(status);
  return (await response.json()).data;
};

async function verifiedClient(context: BrowserContext, type: "BRAND" | "BUSINESS", name: string) {
  const account = await registerAccount(context, type);
  const organization = await prisma.organization.create({ data: { name, type, verificationStatus: "VERIFIED", members: { create: { userId: account.id } } } });
  return { context, account, organization };
}

test("three overlapping campaigns over 100 vehicles, from upload to proof of play", async ({ browser }) => {
  const run = id().slice(0, 8);
  const admin = await browser.newContext();
  await loginStaff(admin);
  const [brandA, brandB, shopC] = [
    await verifiedClient(await browser.newContext(), "BRAND", `Brand A ${run}`),
    await verifiedClient(await browser.newContext(), "BRAND", `Brand B ${run}`),
    await verifiedClient(await browser.newContext(), "BUSINESS", `Shop C ${run}`),
  ];

  // 100 vehicles, each with a paired screen that can authenticate as a device.
  const driver = await prisma.driver.create({ data: { user: { create: { phone: `acceptance-${run}`, role: "DRIVER" } } } });
  const fleet: Array<{ id: string; token: string; registration: string }> = [];
  for (let index = 0; index < 100; index++) {
    const registration = `KA-${run}-${String(index).padStart(3, "0")}`;
    const token = `device-${run}-${index}`;
    const vehicle = await prisma.vehicle.create({ data: { driverId: driver.id, type: "AUTO", registrationNumber: registration, manufacturer: "Synthetic", model: "Auto" } });
    const screen = await prisma.display.create({ data: { deviceId: `acceptance-${run}-${index}`, name: `Acceptance ${index}`, vehicleId: vehicle.id, state: "ONLINE", pairingStatus: "PAIRED", supportsDeliveryQuota: true, appVersion: "1.4.0", lastHeartbeatAt: new Date(), deviceTokenHash: createHash("sha256").update(token).digest("hex") } });
    fleet.push({ id: screen.id, token, registration });
  }
  const image = await readFile("public/apple-touch-icon.png");

  const createCampaign = async (name: string, client: { account: { email: string }; organization: { id: string } }) => (await data(await admin.request.post("/api/admin/campaigns", { headers, data: { name, campaignType: "CLIENT", clientEmail: client.account.email, clientOrganizationId: client.organization.id, startDate: day(0), endDate: day(7) } }), 201)).id as string;
  const patch = (campaignId: string, body: object) => admin.request.patch(`/api/admin/campaigns/${campaignId}`, { headers, data: body });
  const activate = async (campaignId: string, screens: typeof fleet) => {
    await data(await patch(campaignId, { screenIds: screens.map(item => item.id), status: "APPROVED" }));
    await data(await patch(campaignId, { status: "ACTIVE", expected: { status: "APPROVED" } }));
  };
  const assigned = async (campaignId: string) => (await prisma.displayCampaignAssignment.findMany({ where: { campaignId, active: true }, select: { displayId: true } })).map(item => item.displayId).sort();
  const manifest = async (screen: (typeof fleet)[number]) => data<{ items: Array<{ campaignId: string; creativeId: string; assetId: string; id: string; checksum: string }>; version: number }>(await admin.request.get(`${api}/api/device/manifest`, { headers: { authorization: `Bearer ${screen.token}` } }));
  const playing = async (screen: (typeof fleet)[number]) => [...new Set((await manifest(screen)).items.map(item => item.campaignId))].sort();

  // 1. Upload directly inside the campaign, then approve that asset.
  const [a, b, c] = [await createCampaign(`A ${run}`, brandA), await createCampaign(`B ${run}`, brandB), await createCampaign(`C ${run}`, shopC)];
  const uploaded = await data(await admin.request.post(`/api/admin/campaigns/${a}/creative`, { headers, multipart: { file: { name: "offer.png", mimeType: "image/png", buffer: image }, durationSeconds: "10", deliverySlot: "MAIN" } }), 201);
  expect((await patch(a, { screenIds: [fleet[0]!.id], status: "APPROVED" })).status()).toBe(200);
  expect((await patch(a, { status: "ACTIVE" })).status(), "an unreviewed creative must not go live").toBe(409);
  await data(await admin.request.patch("/api/admin/creatives", { headers, data: { creativeId: uploaded.creativeId, status: "APPROVED" } }));
  expect((await patch(a, { status: "ACTIVE" })).status(), "an unpaid campaign must not go live").toBe(409);
  // Somebody other than whoever recorded it checks the money arrived.
  const reconciliation = await browser.newContext();
  await loginStaff(reconciliation, "FINANCE");
  const confirmPayments = async (campaignIds: string[]) => {
    const listed = await data<{ items: Array<{ id: string; campaignId: string }> }>(await reconciliation.request.get("/api/admin/finance/payments"));
    for (const item of listed.items.filter(item => campaignIds.includes(item.campaignId))) await data(await reconciliation.request.post(`/api/admin/finance/payments/${item.id}/confirm`, { headers, data: {} }));
  };
  const pay = (campaignId: string, reference: string) => admin.request.post(`/api/admin/campaigns/${campaignId}/payment`, { headers, data: { reference, amountRupees: "1500.00" } });
  await data(await pay(a, `UTR-A-${run}`));
  expect((await pay(b, `UTR-A-${run}`)).status(), "one payment cannot fund two campaigns").toBe(409);
  await data(await pay(b, `UTR-B-${run}`));
  await data(await pay(c, `UTR-C-${run}`));
  expect((await patch(a, { status: "ACTIVE" })).status(), "a recorded but unconfirmed payment funds nothing").toBe(409);
  await confirmPayments([a, b, c]);

  // 2. Reuse from the Creative Library: house assets go anywhere, a client's own assets stay theirs.
  const house = (await data(await admin.request.post("/api/admin/campaigns", { headers, data: { name: `House ${run}`, startDate: day(0), endDate: day(7) } }), 201)).id as string;
  const shared = await data(await admin.request.post(`/api/admin/campaigns/${house}/creative`, { headers, multipart: { file: { name: "house.png", mimeType: "image/png", buffer: await readFile("public/favicon-32.png") }, durationSeconds: "10", deliverySlot: "MAIN" } }), 201);
  await data(await admin.request.patch("/api/admin/creatives", { headers, data: { creativeId: shared.creativeId, status: "APPROVED" } }));
  const attach = (campaignId: string, creativeId: string) => admin.request.post(`/api/admin/campaigns/${campaignId}/creatives`, { headers, data: { creativeIds: [creativeId] } });
  for (const campaignId of [b, c]) await data(await attach(campaignId, shared.creativeId), 201);
  for (const campaignId of [b, house]) {
    const response = await attach(campaignId, uploaded.creativeId);
    expect([response.status(), (await response.json()).error.code], "a client's asset stays theirs").toEqual([422, "CREATIVE_BELONGS_TO_ANOTHER_CLIENT"]);
  }

  // A client's own upload is processed for the player and capped before anyone can schedule it.
  const video = (seconds: number) => { const file = test.info().outputPath(`${seconds}.mp4`); execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-f", "lavfi", "-i", `color=c=blue:s=320x240:d=${seconds}`, "-c:v", "mpeg4", file]); return readFile(file); };
  const submit = async (seconds: number) => brandA.context.request.post("/api/creative-submissions", { headers, multipart: { file: { name: `${seconds}s.mp4`, mimeType: "video/mp4", buffer: await video(seconds) } } });
  expect((await submit(50)).status(), "over the 45 second cap").toBe(422);
  const submitted = await data(await submit(3), 201);
  const storedSubmission = await prisma.creativeSubmission.findUniqueOrThrow({ where: { id: submitted.id } });
  expect(execFileSync("ffprobe", ["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=codec_name", "-of", "csv=p=0", `public${storedSubmission.url.replace(/^https?:\/\/[^/]+/, "")}`]).toString().trim()).toBe("h264");

  // A sponsored ad is refused on screens that have no sponsored slot.
  const sponsor = (await data(await admin.request.post("/api/admin/campaigns", { headers, data: { name: `Sponsor ${run}`, startDate: day(0), endDate: day(7) } }), 201)).id as string;
  await data(await attach(sponsor, shared.creativeId), 201);
  await data(await patch(sponsor, { deliverySlot: "SPONSORED", screenIds: [fleet[0]!.id], status: "APPROVED" }));
  const refused = await patch(sponsor, { status: "ACTIVE" });
  expect([refused.status(), (await refused.json()).error.message]).toEqual([422, expect.stringContaining("SPONSORED_SLOT_UNSUPPORTED")]);

  // 3. Exactly 20, all 100, and an overlapping 50.
  await activate(a, fleet.slice(0, 20));
  const onlyCreative = await admin.request.delete("/api/admin/creatives", { headers, data: { creativeId: uploaded.creativeId } });
  expect([onlyCreative.status(), (await onlyCreative.json()).error.code], "a live campaign keeps a creative").toEqual([409, "ACTIVE_CAMPAIGN_REQUIRES_CREATIVE"]);
  await activate(b, fleet);
  await activate(c, fleet.slice(10, 60));
  const moved = await admin.request.patch(`/api/admin/campaigns/${a}/creative/${uploaded.creativeId}`, { headers, data: { deliverySlot: "SPONSORED" } });
  expect([moved.status(), (await moved.json()).error?.code], "a running ad cannot be moved where it would never play").toEqual([422, "DISPLAY_NOT_ELIGIBLE"]);
  expect(await assigned(a)).toEqual(fleet.slice(0, 20).map(item => item.id).sort());
  expect((await assigned(b)).length).toBe(100);
  expect((await assigned(c)).length).toBe(50);
  expect(await playing(fleet[0]!)).toEqual([a, b].sort());
  expect(await playing(fleet[15]!)).toEqual([a, b, c].sort());
  expect(await playing(fleet[40]!)).toEqual([b, c].sort());
  expect(await playing(fleet[99]!)).toEqual([b]);

  // 4. Each client sees only its own campaign and vehicles, with no location or driver data.
  const own = await data<Array<{ id: string }>>(await brandA.context.request.get("/api/campaigns"));
  expect(own.map(item => item.id)).toEqual([a]);
  for (const other of [b, c]) {
    expect([403, 404]).toContain((await brandA.context.request.get(`/api/campaigns/${other}`)).status());
    expect((await brandA.context.request.get(`/api/campaigns/${other}/delivery`)).status()).toBe(404);
  }
  expect((await brandA.context.request.get(`/api/admin/campaigns/${a}`)).status()).toBeGreaterThanOrEqual(401);
  const delivery = async () => (await brandA.context.request.get(`/api/campaigns/${a}/delivery`)).json();
  const before = await delivery();
  expect(before.fleet.booked).toBe(20);
  expect(before.fleet.screens.map((item: { vehicle: string }) => item.vehicle)).toEqual(fleet.slice(0, 20).map(item => item.registration));
  expect(JSON.stringify(before)).not.toMatch(/latitude|longitude|driver|deviceId|Acceptance \d/i);
  expect((await brandA.context.request.patch(`/api/campaigns/${a}`, { headers, data: { name: "Changed", status: "DRAFT" } })).status()).toBe(409);
  const page = await brandA.context.newPage();
  await page.goto(`/campaigns/${a}`);
  await expect(page.getByText("20 booked")).toBeVisible();
  await expect(page.getByRole("cell", { name: fleet[19]!.registration })).toBeVisible();
  await expect(page.getByText(fleet[20]!.registration)).toHaveCount(0);

  // 5. Proof of play counts once, for this campaign only.
  const screen = fleet[0]!;
  const item = (await manifest(screen)).items.find(entry => entry.campaignId === a)!;
  const revision = (await prisma.displayCampaignAssignment.findUniqueOrThrow({ where: { displayId_campaignId: { displayId: screen.id, campaignId: a } } })).offlineQuotaRevision;
  const proof = { eventId: id(), campaignId: a, creativeId: item.creativeId, assetId: item.assetId, scheduleItemId: item.id, deliveryGrantId: `${a}:${screen.id}`, deliveryQuotaRevision: revision, startedAt: new Date().toISOString(), endedAt: new Date(Date.now() + 10_000).toISOString(), expectedDuration: 10, actualDuration: 10, playbackCompleted: true };
  for (let attempt = 0; attempt < 2; attempt++) await data(await admin.request.post(`${api}/api/device/proof-of-play`, { headers: { authorization: `Bearer ${screen.token}` }, data: { events: [proof] } }));
  const after = await delivery();
  expect(after.summary.verifiedPlays).toBe(1);
  expect(after.fleet.screens[0].validPlays).toBe(1);
  const analytics = await data<{ summary: { campaigns: number; verifiedPlays: number } }>(await brandA.context.request.get("/api/analytics"));
  expect([analytics.summary.campaigns, analytics.summary.verifiedPlays]).toEqual([1, 1]);

  // Once paid, what was bought cannot be changed by the advertiser.
  const paid = await createCampaign(`Paid ${run}`, brandA);
  await data(await brandA.context.request.patch(`/api/campaigns/${paid}`, { headers, data: { name: `Draft rename ${run}` } }));
  // Finance records it from their own page, with no access to the campaign workspace.
  const finance = await browser.newContext();
  await loginStaff(finance, "FINANCE");
  expect((await finance.request.get(`/api/admin/campaigns/${paid}`)).status()).toBe(403);
  const desk = await finance.newPage();
  await desk.goto("/admin/payments");
  await desk.getByLabel("Search campaign or client").fill(`Draft rename ${run}`);
  const due = desk.getByRole("list", { name: "Campaigns awaiting payment" }).getByRole("listitem");
  await expect(due).toHaveCount(1);
  await due.getByRole("button", { name: "Record payment" }).click();
  await due.getByLabel("Bank or UPI reference").fill(`UTR-PAID-${run}`);
  await due.getByLabel("Amount received (₹)").fill("1500.00");
  await due.getByRole("button", { name: "Continue" }).click();
  await due.getByRole("button", { name: "Confirm ₹1500.00 received" }).click();
  await expect(desk.getByRole("status")).toContainText("Payment recorded");
  await confirmPayments([paid]);
  expect((await brandA.context.request.patch(`/api/campaigns/${paid}`, { headers, data: { name: "Changed after payment" } })).status()).toBe(409);

  // 6. Pause, resume and cancel, with pages loaded before each change refused.
  const loadedActive = { status: "ACTIVE", screenIds: await assigned(a) };
  await data(await patch(a, { status: "PAUSED", expected: loadedActive }));
  expect(await playing(screen)).toEqual([b]);
  expect((await patch(a, { status: "ACTIVE", expected: loadedActive })).status(), "stale page cannot resume").toBe(409);
  const loadedPaused = { status: "PAUSED", screenIds: await assigned(a) };
  await data(await patch(a, { status: "ACTIVE", expected: loadedPaused }));
  expect(await playing(screen)).toEqual([a, b].sort());
  expect((await patch(a, { screenIds: [screen.id], expected: loadedPaused })).status(), "stale page cannot retarget").toBe(409);
  const current = { status: "ACTIVE", screenIds: await assigned(a) };
  const concurrent = await Promise.all([patch(a, { screenIds: fleet.slice(0, 10).map(entry => entry.id), expected: current }), patch(a, { screenIds: fleet.slice(10, 30).map(entry => entry.id), expected: current })]);
  expect(concurrent.map(response => response.status()).sort()).toEqual([200, 409]);
  expect([10, 20]).toContain((await assigned(a)).length);
  const beforeStop = { status: "ACTIVE", screenIds: await assigned(a) };
  await data(await patch(a, { status: "STOPPED" }));
  expect((await patch(a, { status: "ACTIVE", expected: beforeStop })).status(), "stale page cannot undo a cancellation").toBe(409);
  expect((await patch(a, { status: "ACTIVE" })).status(), "a stopped campaign needs approval again").toBe(409);
  expect(await playing(screen)).toEqual([b]);

  // Bulk publishing: the whole fleet is added in the background from one confirmed action.
  const bulk = await createCampaign(`Bulk ${run}`, brandB);
  await data(await attach(bulk, shared.creativeId), 201);
  const editor = await admin.newPage();
  await editor.goto(`/admin/campaigns/${bulk}`);
  await editor.getByRole("button", { name: "Add all matching screens (any number)" }).click();
  await editor.getByRole("button", { name: "Add them" }).click();
  await expect(editor.getByText("Last bulk publish: done, 100 added of 100.")).toBeVisible();
  expect((await assigned(bulk)).length).toBe(100);
  await data(await pay(bulk, `UTR-BULK-${run}`));
  await confirmPayments([bulk]);
  await data(await patch(bulk, { status: "APPROVED" }));
  await data(await patch(bulk, { status: "ACTIVE", expected: { status: "APPROVED" } }));
  expect(await playing(fleet[99]!)).toContain(bulk);
  await data(await patch(bulk, { status: "STOPPED" }));

  // 7. Expiry: once the dates are past, screens stop playing it.
  await data(await patch(b, { startDate: day(-3), endDate: day(-1) }));
  expect(await playing(fleet[99]!)).toEqual([]);
  expect(await playing(fleet[40]!)).toEqual([c]);
  expect((await data<{ assignments: unknown[] }>(await admin.request.get(`/api/admin/campaigns/${c}`))).assignments.length).toBe(50);

  // A rename made in the editor is saved.
  const renaming = await admin.newPage();
  await renaming.goto(`/admin/campaigns/${c}`);
  const nameField = renaming.getByLabel("Campaign name");
  await expect(nameField).toHaveValue(`C ${run}`);
  await nameField.fill(`C ${run} renamed`);
  await renaming.getByRole("button", { name: "SAVE CAMPAIGN" }).click();
  await expect.poll(async () => (await prisma.campaign.findUniqueOrThrow({ where: { id: c } })).name).toBe(`C ${run} renamed`);
  await renaming.close();

  // 8. Archived campaigns stay read-only.
  await data(await admin.request.delete(`/api/admin/campaigns/${c}`, { headers }));
  expect((await patch(c, { status: "ACTIVE" })).status()).toBe(409);
  expect(await playing(fleet[40]!)).toEqual([]);
});
