import assert from "node:assert/strict";
import test from "node:test";

// The routes run for real, with only the request cookies, the database and the API replaced.
const cookies = new Map<string, string>();
function replace(specifier: string, exports: unknown) {
  const path = require.resolve(specifier);
  require.cache[path] = { id: path, filename: path, loaded: true, exports } as unknown as NodeJS.Module;
}
replace("next/headers", { cookies: async () => ({ get: (name: string) => cookies.has(name) ? { value: cookies.get(name)! } : undefined, set: (name: string, value: string) => cookies.set(name, value) }) });
// Every query finds an empty table, so an allowed read gets past the permission check without a database.
const empty = (): unknown => new Proxy(function () {}, {
  get: (_, key) => key === "then" ? undefined : empty(),
  apply: () => Object.assign(Promise.resolve([]), {}),
});
replace("./web-prisma", { webPrisma: empty() });

process.env.OORO_BACKEND_API_URL = "http://api.test";
process.env.OORO_SESSION_SECRET = "admin-route-permission-test-secret-32-chars";
const realFetch = globalThis.fetch;
let role = "ADMIN";
let upstream: Array<{ method: string; path: string; body: string }> = [];
let zonesReply = () => Response.json({ data: { saved: true } });
globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const path = new URL(String(input)).pathname;
  if (path === "/api/auth/session") return Response.json({ data: { userId: "staff", role } });
  upstream.push({ method: init?.method ?? "GET", path, body: String(init?.body ?? "") });
  return zonesReply();
}) as typeof fetch;
test.after(() => { globalThis.fetch = realFetch; });

async function signIn(as: string) {
  role = as; upstream = [];
  const { saveBackendSession } = await import("./auth/backend-session");
  await saveBackendSession({ accessToken: "access", refreshToken: "refresh" });
}
const screen = { params: Promise.resolve({ screenId: "3f2b0d52-7c2a-4d7e-9a55-0f5b7a1f2c11" }) };
const allowed = async (reply: Promise<Response>) => ![401, 403].includes((await reply).status);

test("admin reads follow the permission of the page that shows them", async () => {
  const inventory = (await import("../app/api/admin/inventory/route")).GET;
  const pricing = (await import("../app/api/admin/pricing/route")).GET;
  const zones = (await import("../app/api/admin/screens/[screenId]/zones/route")).GET;
  const seen: Record<string, boolean[]> = {};
  for (const staff of ["SUPER_ADMIN", "ADMIN", "OPERATIONS", "SUPPORT", "FINANCE"]) {
    await signIn(staff);
    seen[staff] = [await allowed(inventory(new Request("http://web.test/api/admin/inventory"))), await allowed(pricing()), await allowed(zones(new Request("http://web.test/"), screen))];
  }
  // inventory needs campaign:read, pricing admin:write, screen zones device:read.
  assert.deepEqual(seen, { SUPER_ADMIN: [true, true, true], ADMIN: [true, true, true], OPERATIONS: [true, false, true], SUPPORT: [true, false, false], FINANCE: [false, false, false] });
});

test("a zones write goes to the API, which asks for a fresh authenticator code", async () => {
  const { PUT } = await import("../app/api/admin/screens/[screenId]/zones/route");
  const send = () => PUT(new Request("http://web.test/", { method: "PUT", body: "{\"primaryWidthPercent\":70}" }), screen);

  await signIn("SUPPORT");
  assert.equal((await send()).status, 403);
  assert.deepEqual(upstream, []);

  await signIn("OPERATIONS");
  zonesReply = () => Response.json({ error: { code: "MFA_REAUTH_REQUIRED", message: "Enter your authenticator code to continue." } }, { status: 403 });
  const refused = await send();
  // The admin step-up dialog looks for exactly this status and code.
  assert.deepEqual([refused.status, (await refused.json()).error.code], [403, "MFA_REAUTH_REQUIRED"]);
  assert.deepEqual(upstream, [{ method: "PUT", path: "/api/admin/displays/3f2b0d52-7c2a-4d7e-9a55-0f5b7a1f2c11/zones", body: "{\"primaryWidthPercent\":70}" }]);
});

test("the support queue reaches the API only for a same-origin write", async () => {
  const { GET, POST } = await import("../app/api/admin/support/route");
  await signIn("SUPPORT");
  zonesReply = () => Response.json({ data: { cases: [] } });
  const post = (origin: string) => POST(new Request("http://web.test/api/admin/support", { method: "POST", headers: { origin, host: "web.test" }, body: "{\"status\":\"RESOLVED\"}" }));
  assert.equal((await post("https://elsewhere.example")).status, 403);
  assert.deepEqual(upstream, []);
  assert.equal((await post("https://web.test")).status, 200);
  assert.equal((await GET(new Request("http://web.test/api/admin/support?kind=safety"))).status, 200);
  assert.deepEqual((upstream as Array<{ method: string; path: string; body: string }>).map(call => [call.method, call.path, call.body]), [["POST", "/api/admin/support/cases", "{\"status\":\"RESOLVED\"}"], ["GET", "/api/admin/support/cases", ""]]);
});

test("commercial settings, announcements and QR analytics check the role, not only the sign-in", async () => {
  const agencies = (await import("../app/api/admin/agencies/route")).GET;
  const forecast = (await import("../app/api/admin/forecast-settings/route")).GET;
  const news = (await import("../app/api/admin/news/route")).GET;
  const qr = (await import("../app/api/admin/campaigns/[id]/qr-analytics/route")).GET;
  const campaign = { params: Promise.resolve({ id: "3f2b0d52-7c2a-4d7e-9a55-0f5b7a1f2c11" }) };
  const seen: Record<string, boolean[]> = {};
  for (const staff of ["SUPER_ADMIN", "ADMIN", "OPERATIONS", "SUPPORT", "FINANCE", "HR"]) {
    await signIn(staff);
    seen[staff] = [await allowed(agencies()), await allowed(forecast()), await allowed(news()), await allowed(qr(new Request("http://web.test/"), campaign))];
  }
  // agencies and forecast settings need admin:write, announcements admin:read, QR analytics campaign:read.
  assert.deepEqual(seen, {
    SUPER_ADMIN: [true, true, true, true], ADMIN: [true, true, true, true], OPERATIONS: [false, false, true, true],
    SUPPORT: [false, false, true, true], FINANCE: [false, false, true, false], HR: [false, false, false, false],
  });
});
