import assert from "node:assert/strict";
import test from "node:test";
import { randomUUID } from "node:crypto";

const enabled = process.env.OORO_DELIVERY_TESTS === "true" && /ooro_test/.test(process.env.DATABASE_URL ?? "");
process.env.OORO_CLIENT_IP_HEADER = "cf-connecting-ip";

const call = async (visitor: string, body: Record<string, unknown>) => {
  const { POST } = await import("../../app/api/auth/route");
  return POST(new Request("http://localhost/api/auth", { method: "POST", headers: { "content-type": "application/json", "cf-connecting-ip": visitor }, body: JSON.stringify(body) }));
};

test("advertiser password guessing is limited without locking the owner out", { skip: !enabled }, async () => {
  const email = `web-${randomUUID()}@example.test`, password = "a long enough password";
  assert.equal((await call("203.0.113.40", { email, password, accountType: "BRAND", name: "Test", phone: "9876543210" })).status, 200);
  for (let index = 0; index < 5; index++) assert.equal((await call("203.0.113.41", { email, password: "not the password" })).status, 401);
  assert.equal((await call("203.0.113.41", { email, password: "not the password" })).status, 429);
  assert.equal((await call("203.0.113.42", { email, password })).status, 200);
  // Signing in successfully never uses up the allowance.
  for (let index = 0; index < 12; index++) assert.equal((await call("203.0.113.42", { email, password })).status, 200);
});
