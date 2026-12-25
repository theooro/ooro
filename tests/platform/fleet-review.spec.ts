import { test, expect } from "@playwright/test";
import { applications, id, loginStaff, origin, prisma, registerAccount } from "./fixtures";

test("fleet follow-up, separate eligibility and retry receipts use authoritative APIs", async ({ page, browser }) => {
  const account = await registerAccount(page.context(), "NETWORK");
  const submit = () => page.request.post("/api/onboarding/network", { headers: { origin }, data: applications.NETWORK });
  expect((await submit()).status()).toBe(200);
  const membership = await prisma.fleetMembership.findUniqueOrThrow({ where: { accountId: account.id } });
  const review = await prisma.verificationRequest.findFirstOrThrow({ where: { organizationId: membership.organizationId } });
  const staff = await browser.newContext();
  const admin = await loginStaff(staff);
  const update = (status: string, notes?: string) => staff.request.patch(origin + "/api/admin/verifications", { headers: { origin }, data: { id: review.id, status, notes } });
  expect((await update("NEEDS_INFORMATION")).status()).toBe(422);
  expect((await update("NEEDS_INFORMATION", "Please confirm your operating hours.")).status()).toBe(200);
  await page.goto("/network/status");
  await expect(page.getByText("Please confirm your operating hours.")).toBeVisible();
  await expect(page.getByRole("link", { name: "Update application" })).toHaveAttribute("href", "/onboarding/network");
  expect((await page.request.get("/api/fleet/requests")).status()).toBe(403);
  expect((await submit()).status()).toBe(200);
  expect((await prisma.verificationRequest.findUniqueOrThrow({ where: { id: review.id } })).status).toBe("PENDING_REVIEW");
  const results = await Promise.all([update("VERIFIED"), update("VERIFIED")]);
  expect(results.map(result => result.status())).toEqual([200, 200]);
  expect(await prisma.verificationHistory.count({ where: { verificationRequestId: review.id, toStatus: "VERIFIED" } })).toBe(1);
  expect(await prisma.auditLog.count({ where: { actorId: admin.id, entityId: membership.organizationId, action: "FLEET_ORGANIZATION_VERIFICATION_CHANGED" } })).toBe(2);
  for (const requestType of ["SCREEN_REPAIR", "VEHICLE_ISSUE", "GENERAL_REQUEST"]) {
    const payload = { requestType, idempotencyKey: id(), details: { description: "Synthetic operational request for acceptance" } };
    const send = (data = payload) => page.request.post("/api/fleet/requests", { headers: { origin }, data });
    const receipts = await Promise.all([send(), send()]);
    expect(receipts.map(response => response.status()).sort()).toEqual([200, 201]);
    const records = await Promise.all(receipts.map(response => response.json()));
    expect(records[0].data.id).toBe(records[1].data.id);
    expect((await send({ ...payload, details: { description: "A different request must use a new retry key" } })).status()).toBe(409);
    expect(await prisma.fleetRequestHistory.count({ where: { requestId: records[0].data.id } })).toBe(1);
  }
  const outsider = await browser.newContext();
  await registerAccount(outsider, "EXPLORER");
  expect((await outsider.request.get(origin + "/api/fleet/requests")).status()).toBe(403);
  const operations = await browser.newContext(); await loginStaff(operations, "OPERATIONS");
  expect((await operations.request.get(origin + "/api/admin/verifications")).status()).toBe(200);
  expect((await operations.request.patch(origin + "/api/admin/verifications", { headers: { origin }, data: { id: review.id, status: "REJECTED", notes: "Unauthorized review" } })).status()).toBe(403);
  await prisma.fleetMembership.update({ where: { id: membership.id }, data: { status: "PENDING_REVIEW" } });
  expect((await page.request.get("/api/fleet/requests")).status()).toBe(403);
  await Promise.all([staff.close(), outsider.close(), operations.close()]);
});

test("customer review responses retry safely and cannot demote an approved organization", async ({ page, browser }) => {
  const account = await registerAccount(page.context(), "BRAND");
  expect((await page.request.post("/api/onboarding/brand", { headers: { origin }, data: applications.BRAND })).status()).toBe(201);
  const member = await prisma.organizationMember.findFirstOrThrow({ where: { userId: account.id } });
  const review = await prisma.verificationRequest.findFirstOrThrow({ where: { organizationId: member.organizationId } });
  const staff = await browser.newContext(); await loginStaff(staff);
  const update = (status: string, notes?: string) => staff.request.patch(origin + "/api/admin/verifications", { headers: { origin }, data: { id: review.id, status, notes } });
  expect((await update("NEEDS_INFORMATION", "Please describe your advertising objective.")).status()).toBe(200);
  const respond = () => page.request.post("/api/verification", { headers: { origin }, data: { response: "We would like to introduce our local business." } });
  expect((await Promise.all([respond(), respond()])).map(response => response.status())).toEqual([200, 200]);
  expect(await prisma.verificationHistory.count({ where: { verificationRequestId: review.id, fromStatus: "NEEDS_INFORMATION", toStatus: "PENDING_REVIEW" } })).toBe(1);
  expect((await update("VERIFIED")).status()).toBe(200);
  expect((await respond()).status()).toBe(409);
  expect((await page.request.post("/api/onboarding/brand", { headers: { origin }, data: applications.BRAND })).status()).toBe(409);
  expect((await prisma.organization.findUniqueOrThrow({ where: { id: member.organizationId } })).verificationStatus).toBe("VERIFIED");
  await staff.close();
});
