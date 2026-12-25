import { expect, test } from "@playwright/test";
import { applications, origin, password, prisma, registerAccount } from "./fixtures";
for (const kind of ["BRAND", "BUSINESS", "AGENCY", "NETWORK", "EXPLORER"]) {
  test(kind + " registers, submits once under concurrent retry, and follows its authorized welcome route", async ({ context, page }) => {
    const account = await registerAccount(context, kind);
    await page.goto("/welcome");
    await expect(page).toHaveURL(new RegExp("/onboarding/" + kind.toLowerCase()));
    const url = origin + "/api/onboarding/" + kind.toLowerCase();
    const result = await Promise.all([1, 2].map(() => context.request.post(url, { headers: { origin }, data: applications[kind] })));
    for (const response of result) expect(response.ok(), await response.text()).toBe(true);
    const saved = await prisma.webAccount.findUniqueOrThrow({ where: { id: account.id } });
    expect(saved.onboardingStatus).toBe("COMPLETED"); expect(saved.name).toBe(account.name);
    const memberships = await prisma.organizationMember.findMany({ where: { userId: account.id }, include: { organization: { include: { verificationRequests: { include: { history: true } } } } } });
    expect(memberships).toHaveLength(kind === "EXPLORER" ? 0 : 1);
    if (memberships.length) {
      expect(memberships[0].organization.type).toBe(kind);
      expect(memberships[0].organization.verificationStatus).toBe("PENDING_REVIEW");
      expect(memberships[0].organization.verificationRequests).toHaveLength(1);
      expect(memberships[0].organization.verificationRequests[0].history).toHaveLength(1);
    }
    if (kind === "NETWORK") {
      const membership = await prisma.fleetMembership.findUniqueOrThrow({ where: { accountId: account.id }, include: { organization: true } });
      expect(membership.status).toBe("PENDING_REVIEW"); expect(membership.organization.type).toBe("FLEET");
      expect(await prisma.fleetMembership.count({ where: { accountId: account.id } })).toBe(1);
      expect((await context.request.get(origin + "/api/fleet/workspace")).status()).toBe(403);
    }
    await page.goto("/welcome");
    await expect(page).toHaveURL(new RegExp(kind === "EXPLORER" ? "/dashboard$" : kind === "NETWORK" ? "/network/status$" : kind === "AGENCY" ? "/agency$" : "/verification$"));
    const forbiddenKind = kind === "BRAND" ? "agency" : "brand";
    const denied = await context.request.post(origin + "/api/onboarding/" + forbiddenKind, { headers: { origin }, data: applications[forbiddenKind.toUpperCase()] });
    expect(denied.status()).toBe(403);
  });
}
test("client credentials rotate on login, reject cross-origin requests, expire and revoke", async ({ page, context }) => {
  const account = await registerAccount(context, "EXPLORER");
  const before = (await context.cookies()).find(cookie => cookie.name === "ooro_web_session")!;
  const forged = await context.request.post(origin + "/api/auth", { headers: { origin: "https://untrusted.example" }, data: { email: account.email, password } });
  expect(forged.status()).toBe(403);
  const login = await context.request.post(origin + "/api/auth", { headers: { origin }, data: { email: account.email, password } });
  expect(login.status()).toBe(200);
  const after = (await context.cookies()).find(cookie => cookie.name === "ooro_web_session")!;
  expect(after.value).not.toBe(before.value); expect(after.httpOnly).toBe(true); expect(after.sameSite).toBe("Lax");
  expect(await prisma.webSession.count({ where: { ownerEmail: account.email } })).toBe(1);
  const logout = await context.request.delete(origin + "/api/auth", { headers: { origin } }); expect(logout.ok()).toBe(true);
  await context.addCookies([{ ...before, expires: -1 }]);
  expect((await context.request.get(origin + "/api/account")).status()).toBe(401);
  const signin = await context.request.post(origin + "/api/auth", { headers: { origin }, data: { email: account.email, password } }); expect(signin.ok()).toBe(true);
  await prisma.webSession.updateMany({ where: { ownerEmail: account.email }, data: { expiresAt: new Date(0) } });
  await page.goto("/welcome"); await expect(page).toHaveURL(/\/login/);
});
