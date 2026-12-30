import assert from "node:assert/strict";
import { test } from "node:test";
import { POST } from "@/app/api/campaigns/forecast/route";
import { webPrisma } from "@/lib/web-prisma";

const enabled = process.env.OORO_GPS_TESTS === "true" && /@127\.0\.0\.1:55441\/ooro_gps_test(?:\?|$)/.test(process.env.DATABASE_URL ?? "");

test("forecast API rejects a budget below the persisted minimum", { skip: !enabled }, async () => {
  await webPrisma.forecastSetting.upsert({ where: { key: "DEFAULT" }, create: { key: "DEFAULT", minimumSelfServeBudget: 1000 }, update: { minimumSelfServeBudget: 1000 } });
  const response = await POST(new Request("http://localhost/api/campaigns/forecast", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ budget: 999, latitude: 12.97, longitude: 77.59, radiusKm: 2 }) }));
  assert.equal(response.status, 422);
  assert.equal((await response.json()).error.code, "MINIMUM_BUDGET");
  assert.match((await webPrisma.forecastSetting.findUniqueOrThrow({ where: { key: "DEFAULT" } })).minimumSelfServeBudget.toString(), /^1000$/);
  await webPrisma.$disconnect();
});
