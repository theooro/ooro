import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { build } from "esbuild";
import postcss from "postcss";
import tailwindcss from "tailwindcss";

// A loopback-only test server for the real production client components.
// Fixture data and mock writes never enter Next routes, Prisma, or live systems.
const bundle = await build({
  entryPoints: ["tests/fixtures/workspace-entry.tsx"],
  bundle: true,
  write: false,
  format: "iife",
  loader: { ".css": "empty" },
  platform: "browser",
  jsx: "automatic",
  alias: {
    "@": ".",
    "next/link": "./tests/fixtures/workspace-next.tsx",
    "next/navigation": "./tests/fixtures/workspace-next.tsx",
    "next/image": "./tests/fixtures/workspace-image.tsx",
  },
  define: { "process.env.NODE_ENV": '"development"' },
});
const css = (
  await postcss([
    tailwindcss({
      content: [
        "components/app/**/*.tsx",
        "components/agency/**/*.tsx",
        "components/brand.tsx",
        "tests/fixtures/workspace-entry.tsx",
      ],
    }),
  ]).process(
    (await readFile("app/globals.css", "utf8")) +
      "\n" +
      (await readFile("components/app/workspace.css", "utf8")),
    { from: undefined },
  )
).css;
const minute = 60_000;
const now = Date.now();
const vehicles = Array.from({ length: 6 }, (_, i) => ({
  id: `00000000-0000-4000-8000-${String(i + 1).padStart(12, "0")}`,
  registrationNumber: [
    "KA 01 AB 2048",
    "KA 03 MN 8291",
    "KA 05 CD 4417",
    "KA 01 EF 7630",
    "KA 04 GH 1052",
    "KA 02 JK 6385",
  ][i],
  type: i % 3 === 1 ? "CAB" : "AUTO",
  city: "Bengaluru",
  status: "ACTIVE",
}));
const screens = vehicles.slice(0, 5).map((vehicle, i) => ({
  id: `10000000-0000-4000-8000-${String(i + 1).padStart(12, "0")}`,
  name: `Passenger screen ${String(i + 1).padStart(2, "0")}`,
  state: "READY",
  vehicle: {
    id: vehicle.id,
    registrationNumber: vehicle.registrationNumber,
    type: vehicle.type,
  },
  connectivity: ["ONLINE", "OFFLINE", "ONLINE", "STALE", "NEVER_CONNECTED"][i],
  lastSeenAt:
    i === 4 ? null : new Date(now - [1, 45, 1, 3][i] * minute).toISOString(),
  connectionMessage: null,
  gps: {
    state: i === 1 ? "STALE" : i === 4 ? "NOT_REPORTED" : "RECENT",
    fixTime:
      i === 4
        ? null
        : new Date(now - (i === 1 ? 1500 : 1) * minute).toISOString(),
    accuracyMeters: i === 4 ? null : 18,
    message:
      i === 1
        ? "The last location fix is older than 24 hours."
        : i === 4
          ? "No location fix has been reported."
          : null,
  },
}));
const requests = [
  {
    id: "a0000000-0000-4000-8000-000000000001",
    requestType: "SCREEN_INSTALLATION",
    status: "UNDER_REVIEW",
    details: {
      description: "Install a passenger screen in the newly assigned vehicle.",
      vehicleId: vehicles[5].id,
    },
    reviewNotes: "The operations team is reviewing this request.",
    scheduledFor: null,
    createdAt: new Date(now - 80 * minute).toISOString(),
    history: [
      {
        fromStatus: null,
        toStatus: "SUBMITTED",
        note: null,
        actorType: "FLEET_ACCOUNT",
        createdAt: new Date(now - 80 * minute).toISOString(),
      },
      {
        fromStatus: "SUBMITTED",
        toStatus: "UNDER_REVIEW",
        note: "Request received for review.",
        actorType: "OPERATIONS",
        createdAt: new Date(now - 30 * minute).toISOString(),
      },
    ],
  },
  {
    id: "a0000000-0000-4000-8000-000000000002",
    requestType: "DEVICE_ISSUE",
    status: "COMPLETED",
    details: {
      description: "The screen mounting bracket needed a check.",
      vehicleId: vehicles[0].id,
    },
    reviewNotes: "Mounting check completed.",
    scheduledFor: null,
    createdAt: new Date(now - 3000 * minute).toISOString(),
    history: [
      {
        fromStatus: "SCHEDULED",
        toStatus: "COMPLETED",
        note: "Check complete.",
        actorType: "OPERATIONS",
        createdAt: new Date(now - 1800 * minute).toISOString(),
      },
    ],
  },
];
const campaigns = [
  {
    id: "preview-campaign-1",
    name: "A little more local",
    status: "ACTIVE",
    city: "Bengaluru",
    updatedAt: new Date(now - 35 * minute).toISOString(),
    metadata: { city: "Bengaluru", goal: "Awareness" },
  },
  {
    id: "preview-campaign-2",
    name: "The neighbourhood launch",
    status: "PENDING_REVIEW",
    city: "Bengaluru",
    updatedAt: new Date(now - 140 * minute).toISOString(),
    metadata: { city: "Bengaluru" },
  },
  {
    id: "preview-campaign-3",
    name: "Something worth discovering",
    status: "DRAFT",
    city: "Bengaluru",
    updatedAt: new Date(now - 400 * minute).toISOString(),
    metadata: { city: "Bengaluru" },
  },
];
const clients = [
  {
    id: "preview-client-1",
    clientName: "Neighbourhood Coffee",
    industry: "Food & beverage",
    status: "ACTIVE",
    contactEmail: "hello@example.test",
  },
  {
    id: "preview-client-2",
    clientName: "Everyday Studio",
    industry: "Retail",
    status: "ACTIVE",
    contactEmail: "team@example.test",
  },
];
const keys = new Map();
function json(res, status, data) {
  res.writeHead(status, {
    "content-type": "application/json",
    "cache-control": "no-store",
  });
  res.end(JSON.stringify(data));
}
async function body(req) {
  let text = "";
  for await (const chunk of req) {
    text += chunk;
    if (text.length > 20_000) throw new Error("Too large");
  }
  return JSON.parse(text);
}
const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url, "http://127.0.0.1");
    const referer = new URL(req.headers.referer ?? "/", "http://127.0.0.1");
    const accountType =
      referer.searchParams.get("account") ||
      (referer.pathname.startsWith("/fleet")
        ? "NETWORK"
        : referer.pathname.startsWith("/agency")
          ? "AGENCY"
          : "BRAND");
    const empty = referer.searchParams.get("state") === "empty";
    if (url.pathname === "/bundle.js") {
      res.setHeader("content-type", "application/javascript");
      return res.end(bundle.outputFiles[0].contents);
    }
    if (url.pathname === "/workspace.css") {
      res.setHeader("content-type", "text/css");
      return res.end(css);
    }
    if (url.pathname === "/ooro-logo.png") {
      res.setHeader("content-type", "image/png");
      return res.end(await readFile("public/ooro-logo.png"));
    }
    if (url.pathname === "/api/account")
      return json(res, 200, {
        data: {
          email: `${accountType.toLowerCase()}@example.test`,
          name: "Preview account",
          accountType,
          onboardingStatus: "COMPLETED",
          organization: {
            id: "preview-organisation",
            name:
              accountType === "NETWORK"
                ? "Namma Mobility"
                : accountType === "AGENCY"
                  ? "The Moving Studio"
                  : "Preview organisation",
            verificationStatus:
              referer.searchParams.get("state") === "pending"
                ? "PENDING_REVIEW"
                : "VERIFIED",
          },
        },
      });
    if (url.pathname === "/api/fleet/workspace")
      return json(res, 200, {
        data: {
          fleet: { id: "preview-fleet", name: "Namma Mobility" },
          counts: {
            vehicles: empty ? 0 : vehicles.length,
            drivers: empty ? 0 : 4,
            screens: empty ? 0 : screens.length,
          },
          vehicles: empty ? [] : vehicles,
          screens: empty ? [] : screens,
          locationPolicy: {
            coordinatesAvailable: false,
            message:
              "Precise fleet locations are withheld until a fleet-specific consent and active-duty policy is established.",
          },
        },
      });
    if (url.pathname === "/api/fleet/requests" && req.method === "GET")
      return json(res, 200, { data: empty ? [] : requests });
    if (url.pathname === "/api/fleet/requests" && req.method === "POST") {
      const input = await body(req);
      if (
        ![
          "VEHICLE_ONBOARDING",
          "SCREEN_INSTALLATION",
          "DEVICE_ISSUE",
          "DRIVER_ONBOARDING",
        ].includes(input.requestType) ||
        typeof input.details?.description !== "string" ||
        input.details.description.trim().length < 10 ||
        input.details.description.length > 1000 ||
        !/^[0-9a-f-]{36}$/i.test(input.idempotencyKey ?? "")
      )
        return json(res, 422, {
          error: {
            message:
              "Provide a valid request type, description, and idempotency key.",
          },
        });
      if (
        input.details.vehicleId &&
        !vehicles.some((vehicle) => vehicle.id === input.details.vehicleId)
      )
        return json(res, 404, {
          error: { message: "This vehicle is not assigned to this fleet." },
        });
      if (
        input.details.displayId &&
        !screens.some((screen) => screen.id === input.details.displayId)
      )
        return json(res, 404, {
          error: { message: "This screen is not assigned to this fleet." },
        });
      if (keys.has(input.idempotencyKey))
        return json(res, 200, {
          data: { ...keys.get(input.idempotencyKey), duplicate: true },
        });
      const id = randomUUID();
      const createdAt = new Date().toISOString();
      const record = { id, status: "SUBMITTED" };
      keys.set(input.idempotencyKey, record);
      requests.unshift({
        ...record,
        requestType: input.requestType,
        details: input.details,
        reviewNotes: null,
        scheduledFor: null,
        createdAt,
        history: [
          {
            fromStatus: null,
            toStatus: "SUBMITTED",
            note: null,
            actorType: "FLEET_ACCOUNT",
            createdAt,
          },
        ],
      });
      return json(res, 201, { data: { ...record, duplicate: false } });
    }
    if (
      ["/api/campaigns", "/api/agency/campaigns"].includes(url.pathname) &&
      req.method === "GET"
    )
      return json(res, 200, { data: empty ? [] : campaigns });
    if (url.pathname === "/api/creatives" && req.method === "GET") {
      return json(res, 200, {
        data: empty
          ? []
          : [
              {
                creativeId: "preview-creative",
                name: "Community campaign artwork",
                status: "PENDING_REVIEW",
                submission: true,
              },
            ],
      });
    }
    if (url.pathname === "/api/agency/clients" && req.method === "GET")
      return json(res, 200, { data: empty ? [] : clients });
    if (url.pathname === "/api/agency/clients" && req.method === "POST") {
      const input = await body(req);
      if (String(input.clientName ?? "").trim().length < 2)
        return json(res, 422, {
          error: { message: "Client name is required" },
        });
      const client = { ...input, id: randomUUID(), status: "ACTIVE" };
      clients.unshift(client);
      return json(res, 201, { data: client });
    }
    if (url.pathname === "/api/settings")
      return json(res, 200, {
        data:
          req.method === "PUT"
            ? await body(req)
            : {
                workspaceName: "Preview workspace",
                workspaceType: "Brand / Company",
              },
      });
    if (url.pathname === "/api/auth" && req.method === "DELETE")
      return json(res, 200, { ok: true });
    if (url.pathname.startsWith("/api/"))
      return json(res, 503, {
        error: {
          message:
            "This endpoint requires the full Next.js app and its configured services. This preview only supplies dashboard fixture APIs.",
        },
      });
    res.writeHead(200, {
      "content-type": "text/html",
      "cache-control": "no-store",
    });
    res.end(
      '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow"><title>OORO — Local dashboard preview</title><link rel="stylesheet" href="/workspace.css"></head><body><div id="root"></div><script src="/bundle.js"></script></body></html>',
    );
  } catch (error) {
    console.error(error);
    json(res, 500, { error: { message: "Local preview error" } });
  }
});
const port = Number(process.env.OORO_PREVIEW_PORT ?? 3140);
server.listen(port, "127.0.0.1", () =>
  console.log(`OORO dashboard preview: http://127.0.0.1:${port}/fleet`),
);
for (const signal of ["SIGTERM", "SIGINT"])
  process.on(signal, () => server.close(() => process.exit(0)));
