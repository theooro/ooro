import { test, expect } from "@playwright/test";
import { loginStaff, origin, password, prisma } from "./fixtures";

for (const role of ["SUPER_ADMIN", "OPERATIONS", "FINANCE", "HR"]) {
  test(`${role} login, role isolation, safe return and confirmed logout`, async ({ page, context }) => {
    const staff = await loginStaff(context, role);
    await page.goto(role === "HR" ? "/hr" : "/admin");
    await expect(page).toHaveURL(origin + (role === "HR" ? "/hr" : "/admin"));
    if (role === "HR") {
      expect((await page.request.get("/api/admin/verifications")).status()).toBe(403);
      expect((await page.request.post("/api/hr/applications", { headers: { origin: "https://example.test" }, data: {} })).status()).toBe(403);
    } else {
      const queue = await page.request.get("/api/admin/verifications");
      expect(queue.status()).toBe(role === "FINANCE" ? 403 : 200);
      await page.goto("/admin/login?next=https://example.test/redirect");
      await expect(page).toHaveURL(origin + "/admin");
    }
    const cookie = (await context.cookies()).find(item => item.name === "ooro_session");
    expect(cookie?.httpOnly).toBe(true);
    expect(cookie?.sameSite).toBe("Lax");
    expect((await page.request.post("/api/auth/admin/logout", { headers: { origin } })).status()).toBe(200);
    await page.goto(role === "HR" ? "/hr" : "/admin");
    await expect(page).toHaveURL(new RegExp(role === "HR" ? "/hr/login" : "/admin/login"));
    const invalid = await page.request.post(role === "HR" ? "/api/auth/hr/login" : "/api/auth/admin/login", { headers: { origin }, data: { email: staff.email, password: password + "-wrong" } });
    expect(invalid.status()).toBe(401);
  });
}

test("staff session revocation is enforced on the next protected request", async ({ context, page }) => {
  const staff = await loginStaff(context);
  await prisma.user.update({ where: { id: staff.id }, data: { accountStatus: "DISABLED" } });
  expect((await page.request.get("/api/admin/verifications")).status()).toBe(401);
  await page.goto("/admin");
  await expect(page).toHaveURL(origin + "/unauthorized");
});
