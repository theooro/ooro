import { createHash, randomUUID, scryptSync } from "node:crypto";
import AxeBuilder from "@axe-core/playwright";
import { PrismaClient } from "@prisma/client";
import { expect, test } from "@playwright/test";

const origin = process.env.OORO_WORKSPACE_TEST_URL;
const database = process.env.OORO_WORKSPACE_TEST_DATABASE;
test.skip(
  !origin || !database,
  "Requires a local production build and a disposable database",
);

test("real account sessions, dashboard routes and tenant boundaries", async ({
  browser,
}) => {
  test.setTimeout(120_000);
  if (!origin || !database) return;
  if (
    new URL(origin).hostname !== "127.0.0.1" ||
    new URL(database).hostname !== "127.0.0.1" ||
    new URL(database).pathname !== "/ooro_dashboard"
  )
    throw new Error("Use the disposable loopback dashboard database");
  const prisma = new PrismaClient({ datasourceUrl: database });
  const run = randomUUID();
  const password = randomUUID();
  const salt = randomUUID();
  const passwordHash = `${salt}:${scryptSync(password, salt, 64).toString("hex")}`;
  const evidence = process.env.OORO_WORKSPACE_SCREENSHOTS;
  const baseline = process.env.OORO_WORKSPACE_BASELINE_URL;
  const cases = [
    ["BRAND", "VERIFIED"],
    ["BUSINESS", "VERIFIED"],
    ["BRAND", "PENDING_REVIEW"],
    ["BUSINESS", "PENDING_REVIEW"],
    ["AGENCY", "VERIFIED"],
    ["AGENCY", "PENDING_REVIEW"],
    ["NETWORK", "VERIFIED"],
    ["NETWORK", "PENDING_REVIEW"],
    ["EXPLORER", "UNVERIFIED"],
    ["AGENCY", "VERIFIED"],
    ["AGENCY", "VERIFIED"],
    ["NETWORK", "VERIFIED"],
  ] as const;
  const seeded: Array<{
    email: string;
    token: string;
    org: string;
    campaign?: string;
    client?: string;
    vehicle?: string;
  }> = [];

  try {
    for (const [index, [type, verificationStatus]] of cases.entries()) {
      const email = `${run}-${index}@example.test`;
      const token = randomUUID();
      const account = await prisma.webAccount.create({
        data: {
          email,
          accountType: type,
          name: `Test ${type} ${index}`,
          passwordHash,
          onboardingStatus: "COMPLETED",
        },
      });
      const organization = await prisma.organization.create({
        data: {
          type:
            type === "NETWORK" && verificationStatus === "VERIFIED"
              ? "FLEET"
              : type,
          name: `Test ${type} ${index}`,
          verificationStatus,
          members: { create: { userId: account.id } },
        },
      });
      await prisma.webSession.create({
        data: {
          tokenHash: createHash("sha256").update(token).digest("hex"),
          ownerEmail: email,
          expiresAt: new Date(Date.now() + 86400_000),
        },
      });
      const entry: (typeof seeded)[number] = {
        email,
        token,
        org: organization.id,
      };
      seeded.push(entry);
      if (type === "AGENCY") {
        await prisma.agencyProfile.create({
          data: {
            organizationId: organization.id,
            applicationStatus:
              index === 10 || verificationStatus !== "VERIFIED"
                ? "APPLICATION_RECEIVED"
                : "APPROVED",
          },
        });
        const client = await prisma.agencyClient.create({
          data: {
            agencyOrganizationId: organization.id,
            clientName: `Client ${index}`,
            industry: "Retail",
          },
        });
        entry.client = client.id;
      }
      if (["BRAND", "BUSINESS", "AGENCY"].includes(type)) {
        const campaign = await prisma.campaign.create({
          data: {
            name: `Campaign ${index}`,
            ownerEmail: email,
            userId: account.id,
            agencyOrganizationId:
              type === "AGENCY" ? organization.id : undefined,
            agencyClientId: entry.client,
            metadata: {
              city: "Bengaluru",
              area: "Indiranagar",
              currency: "INR",
              budget: 3000,
            },
          },
        });
        entry.campaign = campaign.id;
      }
      if (type === "NETWORK" && verificationStatus === "VERIFIED") {
        await prisma.fleetMembership.create({
          data: { accountId: account.id, organizationId: organization.id },
        });
        const user = await prisma.user.create({ data: { email } });
        const driver = await prisma.driver.create({
          data: { userId: user.id },
        });
        const vehicle = await prisma.vehicle.create({
          data: {
            driverId: driver.id,
            fleetOrganizationId: organization.id,
            registrationNumber: `KA TEST ${run.slice(0, 6)} ${index}`,
            manufacturer: "Test",
            model: "Auto",
            type: "AUTO",
            city: "Bengaluru",
          },
        });
        entry.vehicle = vehicle.id;
        await prisma.display.create({
          data: {
            vehicleId: vehicle.id,
            deviceId: `test-${run}-${index}`,
            name: "Passenger screen",
            lastHeartbeatAt: new Date(),
          },
        });
      }
    }

    for (const [index, [type, state]] of cases.slice(0, 9).entries()) {
      const expected =
        index === 2 || index === 3
          ? "/verification"
          : type === "AGENCY"
            ? "/agency"
            : index === 6
              ? "/fleet"
              : index === 7
                ? "/network/status"
                : "/dashboard";
      const context = await browser.newContext();
      await context.addCookies([
        { name: "ooro_web_session", value: seeded[index].token, url: origin },
      ]);
      const page = await context.newPage();
      await page.goto(origin + "/welcome");
      await expect.poll(() => new URL(page.url()).pathname).toBe(expected);
      if (index === 0 || index === 1) {
        await expect(
          page.getByText(`Campaign ${index}`, { exact: true }),
        ).toBeVisible();
        const rows = (
          await (await context.request.get(origin + "/api/campaigns")).json()
        ).data;
        expect(rows.map((row: { id: string }) => row.id)).toEqual([
          seeded[index].campaign,
        ]);
      }
      if (index === 2 || index === 3)
        expect(
          (await context.request.get(origin + "/api/campaigns")).status(),
        ).toBe(403);
      if (index === 4) {
        await expect(
          page.getByRole("link", { name: "Client 4", exact: true }),
        ).toBeVisible();
        await page.getByRole("link", { name: "Client 4", exact: true }).click();
        await expect(
          page.getByRole("heading", { name: "Client 4" }),
        ).toBeVisible();
        expect(
          (
            await context.request.get(
              origin + "/api/agency/clients/" + seeded[9].client,
            )
          ).status(),
        ).toBe(404);
        const addClient = await context.request.post(
          origin + "/api/agency/clients",
          {
            headers: { origin },
            data: { clientName: "New local client", industry: "Retail" },
          },
        );
        expect(addClient.status()).toBe(201);
        const rows = (
          await (
            await context.request.get(origin + "/api/agency/campaigns")
          ).json()
        ).data;
        expect(rows.map((row: { id: string }) => row.id)).toEqual([
          seeded[4].campaign,
        ]);
      }
      if (index === 5) {
        expect(
          (await context.request.get(origin + "/api/agency/clients")).status(),
        ).toBe(403);
        expect(
          (
            await context.request.get(origin + "/api/agency/campaigns")
          ).status(),
        ).toBe(403);
        await page.goto(origin + "/agency/clients");
        await expect.poll(() => new URL(page.url()).pathname).toBe("/agency");
      }
      if (index === 6) {
        const rows = (
          await (
            await context.request.get(origin + "/api/fleet/workspace")
          ).json()
        ).data;
        expect(rows.vehicles.map((row: { id: string }) => row.id)).toEqual([
          seeded[6].vehicle,
        ]);
        expect(JSON.stringify(rows)).not.toMatch(/latitude|longitude/i);
        const reply = await context.request.post(
          origin + "/api/fleet/requests",
          {
            headers: { origin },
            data: {
              requestType: "DEVICE_ISSUE",
              idempotencyKey: randomUUID(),
              details: {
                vehicleId: seeded[11].vehicle,
                description: "Cross-tenant request test",
              },
            },
          },
        );
        expect(reply.status()).toBe(404);
        const data = {
          requestType: "DEVICE_ISSUE",
          idempotencyKey: randomUUID(),
          details: {
            vehicleId: seeded[6].vehicle,
            description: "Disposable fleet request acceptance",
          },
        };
        const created = await context.request.post(
          origin + "/api/fleet/requests",
          { headers: { origin }, data },
        );
        expect(created.status()).toBe(201);
        const receipt = (await created.json()).data;
        const duplicate = await context.request.post(
          origin + "/api/fleet/requests",
          { headers: { origin }, data },
        );
        expect(duplicate.status()).toBe(200);
        expect((await duplicate.json()).data).toMatchObject({
          id: receipt.id,
          duplicate: true,
        });
        const rowsResponse = await context.request.get(
          origin + "/api/fleet/requests",
        );
        expect((await rowsResponse.json()).data).toHaveLength(1);
      }
      if (index === 7)
        expect(
          (await context.request.get(origin + "/api/fleet/workspace")).status(),
        ).toBe(403);
      if (index === 8) {
        await expect(
          page.getByRole("heading", { name: "Discover OORO" }),
        ).toBeVisible();
        await expect(
          page.getByRole("link", { name: "Plan a campaign" }),
        ).toHaveCount(0);
        expect(
          (await context.request.get(origin + "/api/campaigns")).status(),
        ).toBe(403);
      }
      if (evidence && (state === "VERIFIED" || type === "EXPLORER")) {
        for (const width of [390, 1440]) {
          await page.setViewportSize({ width, height: 950 });
          await page.goto(origin + expected, { waitUntil: "networkidle" });
          await expect(page.locator(".ws-loading")).toHaveCount(0);
          expect(
            await page.evaluate(
              () => document.documentElement.scrollWidth <= innerWidth,
            ),
          ).toBe(true);
          const axe = await new AxeBuilder({ page })
            .withTags(["wcag2a", "wcag2aa", "wcag21aa"])
            .analyze();
          expect(
            axe.violations.map((row) => ({
              id: row.id,
              nodes: row.nodes.map((node) => node.target),
            })),
          ).toEqual([]);
          await page.screenshot({
            path: `${evidence}/after-${type}-${width}.png`,
            fullPage: true,
            animations: "disabled",
          });
          if (baseline && new URL(baseline).hostname === "127.0.0.1") {
            await context.addCookies([
              {
                name: "ooro_web_session",
                value: seeded[index].token,
                url: baseline,
              },
            ]);
            await page.goto(baseline + expected, { waitUntil: "networkidle" });
            await page.screenshot({
              path: `${evidence}/before-${type}-${width}.png`,
              fullPage: true,
              animations: "disabled",
            });
          }
        }
      }
      await context.close();
    }

    const login = await browser.newContext();
    const invalid = await login.request.post(origin + "/api/auth", {
      headers: { origin },
      data: { email: seeded[0].email, password: "incorrect-password" },
    });
    expect(invalid.status()).toBe(401);
    const signedIn = await login.request.post(origin + "/api/auth", {
      headers: { origin },
      data: { email: seeded[0].email, password },
    });
    expect(signedIn.status()).toBe(200);
    expect((await login.request.get(origin + "/api/account")).status()).toBe(
      200,
    );
    expect((await login.request.delete(origin + "/api/auth", { headers: { origin } })).status()).toBe(
      200,
    );
    expect((await login.request.get(origin + "/api/account")).status()).toBe(
      401,
    );
    await login.close();

    const expired = await browser.newContext();
    await prisma.webSession.updateMany({
      where: { ownerEmail: seeded[0].email },
      data: { expiresAt: new Date(0) },
    });
    await expired.addCookies([
      { name: "ooro_web_session", value: seeded[0].token, url: origin },
    ]);
    expect(
      (await expired.request.get(origin + "/api/campaigns")).status(),
    ).toBe(401);
    const page = await expired.newPage();
    await page.goto(origin + "/dashboard");
    await expect(page).toHaveURL(/\/login/);
    await expired.close();

    const profilePending = await browser.newContext();
    await profilePending.addCookies([
      { name: "ooro_web_session", value: seeded[10].token, url: origin },
    ]);
    const pendingPage = await profilePending.newPage();
    const requests: string[] = [];
    pendingPage.on("request", (request) => {
      if (request.url().includes("/api/agency/")) requests.push(request.url());
    });
    await pendingPage.goto(origin + "/agency");
    await expect(
      pendingPage.getByRole("heading", { name: "Your application status" }),
    ).toBeVisible();
    expect(requests).toEqual([]);
    await profilePending.close();
  } finally {
    const emails = seeded.map((row) => row.email);
    const organizations = seeded.map((row) => row.org);
    await prisma.display.deleteMany({
      where: { deviceId: { startsWith: `test-${run}-` } },
    });
    await prisma.vehicle.deleteMany({
      where: { fleetOrganizationId: { in: organizations } },
    });
    await prisma.driver.deleteMany({
      where: { user: { email: { in: emails } } },
    });
    await prisma.user.deleteMany({ where: { email: { in: emails } } });
    await prisma.campaign.deleteMany({ where: { ownerEmail: { in: emails } } });
    await prisma.fleetRequest.deleteMany({
      where: { organizationId: { in: organizations } },
    });
    await prisma.fleetMembership.deleteMany({
      where: { organizationId: { in: organizations } },
    });
    await prisma.organization.deleteMany({
      where: { id: { in: organizations } },
    });
    await prisma.webSession.deleteMany({
      where: { ownerEmail: { in: emails } },
    });
    await prisma.webAccount.deleteMany({ where: { email: { in: emails } } });
    await prisma.$disconnect();
  }
});
