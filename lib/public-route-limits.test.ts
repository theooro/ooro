import assert from "node:assert/strict";
import test from "node:test";
import { randomInt, randomUUID } from "node:crypto";

const enabled = process.env.OORO_DELIVERY_TESTS === "true" && /ooro_test/.test(process.env.DATABASE_URL ?? "");
process.env.OORO_CLIENT_IP_HEADER = "cf-connecting-ip";
delete process.env.WAITLIST_WEBHOOK_URL;
const address = () => `203.${randomInt(1, 250)}.${randomInt(1, 250)}.${randomInt(1, 250)}`;
const realFetch = globalThis.fetch;
let sent: Headers[] = [];
// No test reaches the map provider or the API.
globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => { sent.push(new Headers(init?.headers)); return Response.json([]); }) as typeof fetch;
test.after(() => { globalThis.fetch = realFetch; });

test("one address cannot flood the waitlist", { skip: !enabled }, async () => {
  const { POST } = await import("../app/api/waitlist/route");
  const ip = address();
  const join = (visitor: string) => POST(new Request("http://web.test/api/waitlist", { method: "POST", headers: { "cf-connecting-ip": visitor }, body: JSON.stringify({ name: "Test", email: `${randomUUID()}@example.test`, phone: "9876543210", city: "Bengaluru", userType: "DRIVER" }) }));
  for (let index = 0; index < 20; index++) assert.equal((await join(ip)).status, 201);
  assert.equal((await join(ip)).status, 429);
  assert.equal((await join(address())).status, 201);
});

test("one address cannot flood the map provider through location search", { skip: !enabled }, async () => {
  const { GET } = await import("../app/api/geocode/search/route");
  const ip = address();
  const search = (visitor: string) => GET(new Request("http://web.test/api/geocode/search?q=indiranagar", { headers: { "cf-connecting-ip": visitor } }));
  for (let index = 0; index < 200; index++) assert.notEqual((await search(ip)).status, 429);
  sent = [];
  assert.equal((await search(ip)).status, 429);
  assert.equal(sent.length, 0);
  assert.notEqual((await search(address())).status, 429);
});

test("the careers proxy tells the API who the applicant is", async () => {
  process.env.OORO_INTERNAL_PROXY_KEY = "k".repeat(32);
  process.env.OORO_BACKEND_API_URL = "http://api.test";
  const { POST } = await import("../app/api/public/careers/applications/route");
  sent = [];
  await POST(new Request("http://web.test/api/public/careers/applications", { method: "POST", headers: { "cf-connecting-ip": "203.0.113.90" }, body: "{}" }));
  assert.deepEqual([sent[0]?.get("x-ooro-client-ip"), sent[0]?.get("x-ooro-internal-key")], ["203.0.113.90", "k".repeat(32)]);
});
