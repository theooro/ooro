import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { test } from "node:test";
import { PrismaClient } from "@prisma/client";

const enabled = process.env.OORO_FLEET_TESTS === "true" && /@127\.0\.0\.1:55443\/ooro_fleet_test(?:\?|$)/.test(process.env.DATABASE_URL ?? "");

test("fleet API denies anonymous and non-owner access and isolates verified owners", { skip: !enabled }, async () => {
  const db = new PrismaClient();
  const suffix = randomUUID();
  async function owner(index: number, role = "OWNER") {
    const email = `fleet-${index}-${suffix}@example.invalid`, token = randomUUID();
    const account = await db.webAccount.create({ data: { email, name: "Synthetic owner", passwordHash: "unused", accountType: "NETWORK", onboardingData: { role: "FLEET_OPERATOR" } } });
    const organization = await db.organization.create({ data: { name: `Synthetic fleet ${index}`, type: "NETWORK", verificationStatus: "VERIFIED", members: { create: { userId: account.id, role } } } });
    await db.webSession.create({ data: { ownerEmail: email, tokenHash: createHash("sha256").update(token).digest("hex"), expiresAt: new Date(Date.now() + 60_000) } });
    return { organization, cookie: `ooro_web_session=${token}` };
  }
  const first = await owner(1), second = await owner(2), member = await owner(3, "MEMBER");
  const user = await db.user.create({ data: { role: "DRIVER", accountStatus: "ACTIVE" } });
  const driver = await db.driver.create({ data: { userId: user.id } });
  const vehicle = await db.vehicle.create({ data: { driverId: driver.id, registrationNumber: `TEST-${suffix}`, type: "AUTO", manufacturer: "Test", model: "Test" } });
  await db.fleetVehicle.create({ data: { organizationId: first.organization.id, vehicleId: vehicle.id } });
  await assert.rejects(db.fleetVehicle.create({ data: { organizationId: second.organization.id, vehicleId: vehicle.id } }));
  const get = (cookie?: string) => fetch("http://127.0.0.1:3145/api/network/fleet", { headers: cookie ? { cookie } : {} });
  assert.equal((await get()).status, 401);
  assert.equal((await get(member.cookie)).status, 403);
  const own = await get(first.cookie), other = await get(second.cookie);
  assert.equal(own.status, 200); assert.equal(other.status, 200);
  const ownData = (await own.json()).data, otherData = (await other.json()).data;
  assert.equal(ownData.vehicles.length, 1); assert.equal(ownData.vehicles[0].id, vehicle.id);
  assert.equal(otherData.vehicles.length, 0);
  assert.ok(!JSON.stringify(otherData).includes(vehicle.registrationNumber));
  await db.$disconnect();
});
