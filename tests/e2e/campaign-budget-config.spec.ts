import { expect, test } from "@playwright/test";
import { PrismaClient } from "@prisma/client";
import { createHash, randomUUID } from "node:crypto";

const enabled = process.env.OORO_FLEET_REQUEST_TESTS === "true" && /@127\.0\.0\.1:55444\/ooro_request_test(?:\?|$)/.test(process.env.DATABASE_URL ?? "");
test.skip(!enabled, "Requires the disposable local test database");

test("self-serve campaign drafts cannot bypass the persisted minimum using metadata", async ({ request }) => {
  const db = new PrismaClient();
  const suffix = randomUUID(), email = `budget-${suffix}@example.invalid`, token = randomUUID();
  await db.webAccount.create({ data: { email, name: "Synthetic", passwordHash: "unused", accountType: "CONSUMER" } });
  await db.webSession.create({ data: { ownerEmail: email, tokenHash: createHash("sha256").update(token).digest("hex"), expiresAt: new Date(Date.now() + 300_000) } });
  await db.forecastSetting.upsert({ where: { key: "DEFAULT" }, create: { key: "DEFAULT", minimumSelfServeBudget: 1000 }, update: { minimumSelfServeBudget: 1000 } });
  const headers = { cookie: `ooro_web_session=${token}`, origin: "http://127.0.0.1:3147" };
  const base = { name: "Synthetic draft", status: "DRAFT", budget: 1200, metadata: { budget: 1 } };
  const created = await request.post("/api/campaigns", { headers, data: base });
  expect(created.status()).toBe(201);
  const id = (await created.json()).data.id as string;
  expect((await db.campaign.findUniqueOrThrow({ where: { id } })).metadata).toMatchObject({ budget: 1200 });
  const rejected = await request.patch(`/api/campaigns/${id}`, { headers, data: { budget: 999 } });
  expect(rejected.status()).toBe(422);
  expect((await rejected.json()).error.code).toBe("MINIMUM_BUDGET");
  const metadataOnly = await request.patch(`/api/campaigns/${id}`, { headers, data: { metadata: { budget: 1 } } });
  expect(metadataOnly.status()).toBe(200);
  expect((await db.campaign.findUniqueOrThrow({ where: { id } })).metadata).toMatchObject({ budget: 1200 });
  await db.forecastSetting.update({ where: { key: "DEFAULT" }, data: { minimumSelfServeBudget: 1300 } });
  const continued = await request.post(`/api/campaigns/${id}/continue`, { headers });
  expect(continued.status()).toBe(422);
  expect((await continued.json()).error.code).toBe("MINIMUM_BUDGET");
  await db.$disconnect();
});
