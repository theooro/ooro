import assert from "node:assert/strict";
import { createCipheriv, createHash, randomBytes, randomUUID } from "node:crypto";
import { test } from "node:test";
import { PrismaClient } from "@prisma/client";
import { app } from "./server.js";
import { issueTokens } from "./http.js";

const enabled = process.env.OORO_FLEET_REQUEST_TESTS === "true" && /@127\.0\.0\.1:55444\/ooro_request_test(?:\?|$)/.test(process.env.DATABASE_URL ?? "");
const base = "http://127.0.0.1:3147";
const origin = { origin: base, "content-type": "application/json" };
function adminCookie(tokens: { accessToken: string; refreshToken: string }) {
  const key = createHash("sha256").update("local-only-qa-session-secret-1234567890").digest(), iv = randomBytes(12), cipher = createCipheriv("aes-256-gcm", key, iv);
  const encrypted = Buffer.concat([cipher.update(JSON.stringify(tokens), "utf8"), cipher.final()]);
  return `ooro_session=${[iv, cipher.getAuthTag(), encrypted].map(value => value.toString("base64url")).join(".")}`;
}

test("fleet request ownership, deduplication, transitions and audit history", { skip: !enabled }, async () => {
  const db = new PrismaClient(); await app.listen({ host: "127.0.0.1", port: 3146 });
  const suffix = randomUUID();
  async function fleet(index: number, role = "OWNER") { const email = `qa-${index}-${suffix}@example.invalid`, token = randomUUID(); const account = await db.webAccount.create({ data: { email, name: "Test", passwordHash: "unused", accountType: "NETWORK", onboardingData: { role: "FLEET_OPERATOR" } } }); await db.organization.create({ data: { name: `Fleet ${index}`, type: "NETWORK", verificationStatus: "VERIFIED", members: { create: { userId: account.id, role } } } }); await db.webSession.create({ data: { ownerEmail: email, tokenHash: createHash("sha256").update(token).digest("hex"), expiresAt: new Date(Date.now() + 300_000) } }); return `ooro_web_session=${token}`; }
  const first = await fleet(1), second = await fleet(2), member = await fleet(3, "MEMBER");
  const request = (path: string, options: RequestInit = {}) => fetch(`${base}${path}`, options);
  const submit = (cookie?: string) => request("/api/network/fleet/requests", { method: "POST", headers: { ...origin, ...(cookie ? { cookie } : {}) }, body: JSON.stringify({ kind: "INSTALLATION", subject: "Vehicle TEST-1", description: "Please arrange an installation." }) });
  assert.equal((await submit()).status, 401); assert.equal((await submit(member)).status, 403);
  const created = await submit(first); assert.equal(created.status, 201, await created.clone().text()); const id = (await created.json()).data.id;
  assert.equal((await submit(first)).status, 409);
  const other = await request("/api/network/fleet/requests", { headers: { cookie: second } }); assert.equal((await other.json()).data.length, 0);
  const admin = await db.user.create({ data: { role: "OPERATIONS", accountStatus: "ACTIVE" } });
  const finance = await db.user.create({ data: { role: "FINANCE", accountStatus: "ACTIVE" } });
  const adminSession = adminCookie(await issueTokens(admin.id, admin.role)), financeSession = adminCookie(await issueTokens(finance.id, finance.role));
  const update = (cookie: string, status: string) => request(`/api/admin/fleet-requests/${id}`, { method: "PATCH", headers: { ...origin, cookie }, body: JSON.stringify({ status }) });
  assert.equal((await update(financeSession, "UNDER_REVIEW")).status, 403);
  assert.equal((await update(adminSession, "COMPLETED")).status, 409);
  for (const status of ["UNDER_REVIEW", "APPROVED", "SCHEDULED", "COMPLETED"]) assert.equal((await update(adminSession, status)).status, 200);
  const own = await request("/api/network/fleet/requests", { headers: { cookie: first } }); const data = (await own.json()).data;
  assert.equal(data[0].status, "COMPLETED"); assert.deepEqual(data[0].history.map((entry: { toStatus: string }) => entry.toStatus), ["SUBMITTED", "UNDER_REVIEW", "APPROVED", "SCHEDULED", "COMPLETED"]);
  assert.equal(await db.auditLog.count({ where: { entityType: "FleetRequest", entityId: id } }), 4);
  assert.equal((await submit(first)).status, 201);
  await app.close(); await db.$disconnect();
});
