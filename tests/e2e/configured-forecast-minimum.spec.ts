import { PrismaClient } from "@prisma/client";
import { createHash, randomUUID } from "node:crypto";
import { expect, request as playwrightRequest, test } from "@playwright/test";

const enabled = process.env.OORO_CONFIGURED_FORECAST_TESTS === "true";
const prisma = new PrismaClient();
const testMinimum = 1_901;
let prior: Awaited<ReturnType<typeof prisma.forecastSetting.findUnique>> = null;
let createdSetting = false;

test.beforeAll(async () => {
  if (!enabled) return;
  prior = await prisma.forecastSetting.findUnique({ where: { key: "DEFAULT" } });
  if (!prior) createdSetting = true;
  await prisma.forecastSetting.upsert({
    where: { key: "DEFAULT" },
    update: { minimumSelfServeBudget: testMinimum },
    create: { key: "DEFAULT", averageRidesPerDay: 12, averagePassengersPerRide: 2, fallbackActiveAutoFactor: 0.6, minimumSelfServeBudget: testMinimum, forecastTtlMinutes: 15, inventoryHoldMinutes: 15 },
  });
});

test.afterAll(async () => {
  if (enabled) {
    if (prior) {
      await prisma.forecastSetting.update({ where: { key: "DEFAULT" }, data: { minimumSelfServeBudget: prior.minimumSelfServeBudget } });
    } else if (createdSetting) {
      await prisma.forecastSetting.deleteMany({ where: { key: "DEFAULT" } });
    }
  }
  await prisma.$disconnect();
});

test("forecast API enforces the currently persisted minimum budget", async ({ request }) => {
  test.skip(!enabled, "Run against a fresh disposable DB with OORO_CONFIGURED_FORECAST_TESTS=true.");
  const body = { latitude: 12.9716, longitude: 77.5946, radiusKm: 2, deliveryTier: "STANDARD" };
  const below = await request.post("/api/campaigns/forecast", { data: { ...body, budget: testMinimum - 1 } });
  expect(below.status()).toBe(422);
  await expect(below.json()).resolves.toMatchObject({ error: { code: "MINIMUM_BUDGET", minimumBudget: testMinimum, message: `Minimum OORO campaign budget is ₹${testMinimum}.` } });

  const atMinimum = await request.post("/api/campaigns/forecast", { data: { ...body, budget: testMinimum } });
  expect(atMinimum.status()).toBe(200);
});

test("campaign draft edits enforce the current minimum after the draft was created", async () => {
  test.skip(!enabled, "Run against a fresh disposable DB with OORO_CONFIGURED_FORECAST_TESTS=true.");
  const suffix = randomUUID();
  const email = `budget-${suffix}@example.test`;
  const sessionToken = randomUUID();
  const webAccount = await prisma.webAccount.create({ data: { email, name: "Synthetic Budget Test", passwordHash: "not-used-by-this-session-fixture", accountType: "CONSUMER" } });
  const testPlan = await prisma.pricingPlan.create({ data: { name: `Synthetic rate refresh ${suffix}`, customerType: "SELF_SERVE", impressionRate: 321, isPublic: true, active: true } });
  let campaignId: string | undefined;
  let sessionId: string | undefined;
  const authed = await playwrightRequest.newContext({
    baseURL: process.env.PLAYWRIGHT_BASE_URL ?? "http://127.0.0.1:3137",
    extraHTTPHeaders: { cookie: `ooro_web_session=${sessionToken}`, origin: new URL(process.env.PLAYWRIGHT_BASE_URL ?? "http://127.0.0.1:3137").origin },
  });
  try {
    const session = await prisma.webSession.create({ data: { tokenHash: createHash("sha256").update(sessionToken).digest("hex"), ownerEmail: email, expiresAt: new Date(Date.now() + 60_000) } });
    sessionId = session.id;
    const incompleteDraft = await authed.post("/api/campaigns", { data: { name: "Synthetic draft without budget", status: "DRAFT" } });
    expect(incompleteDraft.status()).toBe(422);
    await expect(incompleteDraft.json()).resolves.toMatchObject({ error: { code: "MINIMUM_BUDGET", minimumBudget: testMinimum } });
    const belowMinimumDraft = await authed.post("/api/campaigns", { data: {
      name: "Synthetic below-minimum draft", status: "DRAFT", budget: testMinimum - 1,
    } });
    expect(belowMinimumDraft.status()).toBe(422);
    await expect(belowMinimumDraft.json()).resolves.toMatchObject({ error: { code: "MINIMUM_BUDGET", minimumBudget: testMinimum } });
    const created = await authed.post("/api/campaigns", { data: {
      name: "Synthetic minimum budget draft", description: "Disposable integration test only", goal: "Test", audience: "Synthetic", city: "Bengaluru", area: "Synthetic",
      media: "OORO Auto Screens", budget: testMinimum, currency: "INR", status: "DRAFT", pricingPlanId: testPlan.id,
    } });
    expect(created.status(), await created.text()).toBe(201);
    const createdCampaign = (await created.json()).data;
    campaignId = createdCampaign.id as string;
    expect(createdCampaign.effectiveRate).toBe(321);

    await prisma.campaign.update({ where: { id: campaignId }, data: { metadata: { goal: "Test", area: "Synthetic" } } });
    const missingStoredBudget = await authed.patch(`/api/campaigns/${campaignId}`, { data: { name: "Synthetic draft missing its budget" } });
    expect(missingStoredBudget.status()).toBe(422);
    await expect(missingStoredBudget.json()).resolves.toMatchObject({ error: { code: "MINIMUM_BUDGET", minimumBudget: testMinimum } });

    const raisedMinimum = testMinimum + 100;
    await prisma.forecastSetting.update({ where: { key: "DEFAULT" }, data: { minimumSelfServeBudget: raisedMinimum } });
    const below = await authed.patch(`/api/campaigns/${campaignId}`, { data: { budget: raisedMinimum - 1 } });
    expect(below.status()).toBe(422);
    await expect(below.json()).resolves.toMatchObject({ error: { code: "MINIMUM_BUDGET", minimumBudget: raisedMinimum, message: `Minimum OORO campaign budget is ₹${raisedMinimum}.` } });

    const staleBudgetHold = await authed.post(`/api/campaigns/${campaignId}/hold`);
    expect(staleBudgetHold.status()).toBe(410);
    await expect(staleBudgetHold.json()).resolves.toMatchObject({ error: { code: "DATE_BASED_DELIVERY_RETIRED" } });

    const nestedBelow = await authed.patch(`/api/campaigns/${campaignId}`, { data: { metadata: { budget: raisedMinimum - 1 } } });
    expect(nestedBelow.status()).toBe(422);
    await expect(nestedBelow.json()).resolves.toMatchObject({ error: { code: "MINIMUM_BUDGET", minimumBudget: raisedMinimum } });

    const staleDraft = await authed.patch(`/api/campaigns/${campaignId}`, { data: { name: "Attempt to save a stale below-minimum draft" } });
    expect(staleDraft.status()).toBe(422);
    await expect(staleDraft.json()).resolves.toMatchObject({ error: { code: "MINIMUM_BUDGET", minimumBudget: raisedMinimum } });

    const unauthorizedSchedule = await authed.patch(`/api/campaigns/${campaignId}`, { data: { status: "SCHEDULED" } });
    expect(unauthorizedSchedule.status()).toBe(422);
    await expect(unauthorizedSchedule.json()).resolves.toMatchObject({ error: { code: "CAMPAIGN_APPROVAL_REQUIRED" } });

    const valid = await authed.patch(`/api/campaigns/${campaignId}`, { data: { budget: raisedMinimum } });
    expect(valid.status(), await valid.text()).toBe(200);
    await prisma.pricingPlan.update({ where: { id: testPlan.id }, data: { impressionRate: 654 } });
    const staleHold = await authed.post(`/api/campaigns/${campaignId}/hold`);
    expect(staleHold.status()).toBe(410);
    await expect(staleHold.json()).resolves.toMatchObject({ error: { code: "DATE_BASED_DELIVERY_RETIRED" } });
    const refreshedDraft = await authed.patch(`/api/campaigns/${campaignId}`, { data: { name: "Synthetic draft refreshed against current rate" } });
    expect(refreshedDraft.status(), await refreshedDraft.text()).toBe(200);
    const saved = await prisma.campaign.findUniqueOrThrow({ where: { id: campaignId } });
    expect(saved.metadata).toMatchObject({ budget: raisedMinimum, goal: "Test", area: "Synthetic" });
    expect(saved.effectiveRate).toBe(654);
    expect(saved.pricingSnapshot).toMatchObject({ impressionRate: 654, baseRate: 654, effectiveRate: 654 });
    const continued = await authed.post(`/api/campaigns/${campaignId}/continue`);
    expect(continued.status()).toBe(409);
    await expect(continued.json()).resolves.toMatchObject({ error: { code: "OPERATIONAL_APPROVAL_REQUIRED" } });
  } finally {
    await authed.dispose();
    if (campaignId) await prisma.campaign.deleteMany({ where: { id: campaignId } });
    await prisma.pricingPlan.deleteMany({ where: { id: testPlan.id } });
    if (sessionId) await prisma.webSession.deleteMany({ where: { id: sessionId } });
    await prisma.webAccount.deleteMany({ where: { id: webAccount.id } });
  }
});

test("verified agency pricing uses the current persisted plan and override for campaign drafts", async () => {
  test.skip(!enabled, "Run against a fresh disposable DB with OORO_CONFIGURED_FORECAST_TESTS=true.");
  const suffix = randomUUID();
  const email = `agency-pricing-${suffix}@example.test`;
  const token = randomUUID();
  const account = await prisma.webAccount.create({ data: { email, passwordHash: "not-used-by-this-session-fixture", name: "Synthetic Agency Pricing", accountType: "AGENCY" } });
  const organization = await prisma.organization.create({ data: { name: `Synthetic agency ${suffix}`, type: "AGENCY", verificationStatus: "VERIFIED", verifiedAt: new Date() } });
  await prisma.organizationMember.create({ data: { organizationId: organization.id, userId: account.id, role: "OWNER" } });
  await prisma.agencyProfile.create({ data: { organizationId: organization.id, applicationStatus: "APPROVED" } });
  const client = await prisma.agencyClient.create({ data: { agencyOrganizationId: organization.id, clientName: "Synthetic agency client" } });
  const plan = await prisma.pricingPlan.create({ data: { name: `Synthetic agency plan ${suffix}`, customerType: "AGENCY", commitmentMonths: 3, autoDayRate: 400, active: true } });
  const publicPlan = await prisma.pricingPlan.create({ data: { name: `Synthetic public plan ${suffix}`, customerType: "SELF_SERVE", impressionRate: 999, isPublic: true, active: true } });
  const override = await prisma.organizationPricingOverride.create({ data: { organizationId: organization.id, pricingPlanId: plan.id, customRate: 250, effectiveFrom: new Date(Date.now() - 60_000) } });
  const anonymous = await playwrightRequest.newContext({ baseURL: process.env.PLAYWRIGHT_BASE_URL ?? "http://127.0.0.1:3137" });
  const authed = await playwrightRequest.newContext({
    baseURL: process.env.PLAYWRIGHT_BASE_URL ?? "http://127.0.0.1:3137",
    extraHTTPHeaders: { cookie: `ooro_web_session=${token}`, origin: new URL(process.env.PLAYWRIGHT_BASE_URL ?? "http://127.0.0.1:3137").origin },
  });
  let sessionId: string | undefined;
  let campaignId: string | undefined;
  let quoteId: string | undefined;
  try {
    const session = await prisma.webSession.create({ data: { tokenHash: createHash("sha256").update(token).digest("hex"), ownerEmail: email, expiresAt: new Date(Date.now() + 60_000) } });
    sessionId = session.id;

    const publicPlans = await anonymous.get("/api/plans");
    expect(publicPlans.status()).toBe(200);
    const publicPlanResult = (await publicPlans.json()).data.find((item: Record<string, unknown>) => item.id === publicPlan.id);
    expect(publicPlanResult).toMatchObject({ id: publicPlan.id, name: publicPlan.name, access: "PUBLIC" });
    expect(publicPlanResult).not.toHaveProperty("impressionRate");
    expect(publicPlanResult).not.toHaveProperty("autoDayRate");

    const listed = await authed.get("/api/plans");
    expect(listed.status()).toBe(200);
    await expect(listed.json()).resolves.toMatchObject({ data: expect.arrayContaining([expect.objectContaining({ id: plan.id, autoDayRate: 250, access: "VERIFIED" })]) });

    const quoted = await authed.post("/api/quotes", { data: { title: "Synthetic campaign request", details: "Requesting a confirmed rate for this synthetic test only." } });
    expect(quoted.status()).toBe(201);
    quoteId = (await quoted.json()).data.id;

    const shortTerm = await authed.post("/api/agency/campaigns", { data: { agencyClientId: client.id, name: "Synthetic agency campaign", pricingPlanId: plan.id, city: "Bengaluru", autos: 3, days: 89 } });
    expect(shortTerm.status()).toBe(422);
    const created = await authed.post("/api/agency/campaigns", { data: { agencyClientId: client.id, name: "Synthetic agency campaign", pricingPlanId: plan.id, city: "Bengaluru", autos: 3, days: 90 } });
    expect(created.status(), await created.text()).toBe(201);
    const campaign = (await created.json()).data;
    campaignId = campaign.id;
    expect(campaign.effectiveRate).toBe(250);
    expect(campaign.pricingSnapshot).toMatchObject({ baseRate: 400, effectiveRate: 250, units: 3, days: 90, total: 67500 });
    expect(campaign.metadata).toMatchObject({ budget: 67500, autos: 3, days: 90 });

    await prisma.organizationPricingOverride.update({ where: { id: override.id }, data: { customRate: 325 } });
    const staleContinue = await authed.post(`/api/campaigns/${campaignId}/continue`);
    expect(staleContinue.status()).toBe(409);
    await expect(staleContinue.json()).resolves.toMatchObject({ error: { code: "PRICING_CHANGED" } });
    const edited = await authed.patch(`/api/campaigns/${campaignId}`, { data: { name: "Synthetic agency campaign refreshed" } });
    expect(edited.status(), await edited.text()).toBe(200);
    const refreshed = (await edited.json()).data;
    expect(refreshed.effectiveRate).toBe(325);
    expect(refreshed.pricingSnapshot).toMatchObject({ baseRate: 400, effectiveRate: 325, units: 3, days: 90, total: 87750 });
    expect(refreshed.metadata).toMatchObject({ budget: 87750, autos: 3, days: 90 });
  } finally {
    await anonymous.dispose();
    await authed.dispose();
    if (campaignId) await prisma.campaign.deleteMany({ where: { id: campaignId } });
    if (quoteId) await prisma.quoteRequest.deleteMany({ where: { id: quoteId } });
    if (sessionId) await prisma.webSession.deleteMany({ where: { id: sessionId } });
    await prisma.organization.deleteMany({ where: { id: organization.id } });
    await prisma.webAccount.deleteMany({ where: { id: account.id } });
    await prisma.pricingPlan.deleteMany({ where: { id: plan.id } });
    await prisma.pricingPlan.deleteMany({ where: { id: publicPlan.id } });
  }
});
